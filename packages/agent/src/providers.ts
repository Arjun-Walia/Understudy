import { z, type Provider } from '@understudy/core';
import type { ChatMsg, LlmClient, LlmReply, LlmRequest, ToolCall, ToolResult } from './llm';

/** Sends a request body to the provider and returns its answer. The background worker implements this. */
export type Post = (body: string) => Promise<{ status: number; body: string }>;

const MAX_TOKENS = 16_000;

/** Default model per provider. The Gemini model is part of the URL, so the worker needs it too. */
export const MODELS: Record<Provider, string> = {
  anthropic: 'claude-opus-5-5',
  gemini: 'gemini-flash-latest',
  deepseek: 'deepseek-flash',
  ollama: 'qwen3:8b',
};

interface Adapter {
  encode(req: LlmRequest, model: string): unknown;
  decode(raw: unknown): LlmReply;
}

export function createClient(provider: Provider, post: Post, model: string = MODELS[provider]): LlmClient {
  const adapter = ADAPTERS[provider];
  return {
    async complete(req) {
      if (req.image) throw new Error('This build does not send images yet');
      const response = await post(JSON.stringify(adapter.encode(req, model)));
      const parsed = parseJson(response.body);
      if (response.status < 200 || response.status >= 300) {
        const detail = provider === 'deepseek' ? deepseekError(response.status) : errorMessage(parsed);
        throw new Error(`${provider} answered ${response.status}: ${detail}`);
      }
      return adapter.decode(parsed);
    },
  };
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

const errorSchema = z.object({ error: z.union([z.string(), z.object({ message: z.string() })]) });

function errorMessage(raw: unknown): string {
  const parsed = errorSchema.safeParse(raw);
  if (!parsed.success) return 'no details';
  return typeof parsed.data.error === 'string' ? parsed.data.error : parsed.data.error.message;
}

function deepseekError(status: number): string {
  if (status === 401 || status === 403) return 'Check your DeepSeek API key in Settings';
  if (status === 402) return 'Check your DeepSeek account balance';
  if (status === 429) return 'DeepSeek rate limit reached';
  return 'DeepSeek could not complete the request';
}

// ---- Anthropic -------------------------------------------------------------------------------

const anthropicReply = z.object({
  content: z.array(z.looseObject({ type: z.string() })),
  stop_reason: z.string(),
});
const anthropicText = z.object({ type: z.literal('text'), text: z.string() });
const anthropicToolUse = z.object({ type: z.literal('tool_use'), id: z.string(), name: z.string(), input: z.unknown() });

const anthropic: Adapter = {
  encode: (req, model) => ({
    model,
    max_tokens: MAX_TOKENS,
    system: req.system,
    tools: req.tools.map(({ name, description, schema }) => ({ name, description, input_schema: schema })),
    messages: req.messages.map(anthropicMessage),
    cache_control: { type: 'ephemeral' },
    // If a safety classifier declines, the API retries on another model in the same call.
    fallbacks: 'default',
  }),
  decode(raw) {
    const { content, stop_reason } = anthropicReply.parse(raw);
    const toolCalls = content
      .map((block) => anthropicToolUse.safeParse(block))
      .flatMap(({ data }): ToolCall[] => (data ? [{ id: data.id, name: data.name, input: data.input }] : []));
    const text = content
      .map((block) => anthropicText.safeParse(block))
      .flatMap(({ data }) => (data ? [data.text] : []))
      .join('\n');
    return { text, toolCalls, stop: anthropicStop(stop_reason, toolCalls), raw: content };
  },
};

function anthropicStop(reason: string, toolCalls: readonly ToolCall[]): LlmReply['stop'] {
  if (reason === 'refusal') return 'refusal';
  if (reason === 'max_tokens' || reason === 'model_context_window_exceeded') return 'length';
  return toolCalls.length > 0 ? 'tools' : 'done';
}

function anthropicMessage(msg: ChatMsg): unknown {
  if (msg.role === 'user') return { role: 'user', content: msg.text };
  if (msg.role === 'assistant') return { role: 'assistant', content: msg.reply.raw };
  const results = msg.results.map(({ id, content, isError }) => ({
    type: 'tool_result',
    tool_use_id: id,
    content,
    is_error: isError,
  }));
  return { role: 'user', content: [...results, { type: 'text', text: msg.text }] };
}

// ---- Gemini ----------------------------------------------------------------------------------

const geminiReply = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ parts: z.array(z.looseObject({})).default([]) }).default({ parts: [] }),
        finishReason: z.string().optional(),
      }),
    )
    .default([]),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
});
const geminiText = z.object({ text: z.string(), thought: z.literal(false).optional() });
const geminiCall = z.object({ functionCall: z.object({ name: z.string(), args: z.unknown() }) });
const GEMINI_REFUSALS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION']);

const gemini: Adapter = {
  encode: (req) => ({
    systemInstruction: { parts: [{ text: req.system }] },
    tools: [
      {
        functionDeclarations: req.tools.map(({ name, description, schema }) => ({
          name,
          description,
          parametersJsonSchema: schema,
        })),
      },
    ],
    contents: req.messages.map(geminiMessage),
    generationConfig: { maxOutputTokens: MAX_TOKENS },
  }),
  decode(raw) {
    const reply = geminiReply.parse(raw);
    const candidate = reply.candidates[0];
    if (!candidate) {
      if (!reply.promptFeedback?.blockReason) throw new Error('gemini returned no answer');
      return { text: '', toolCalls: [], stop: 'refusal' };
    }
    const { parts } = candidate.content;
    const toolCalls = parts.flatMap((part, i): ToolCall[] => {
      const { data } = geminiCall.safeParse(part);
      return data ? [{ id: `call_${i}`, name: data.functionCall.name, input: data.functionCall.args }] : [];
    });
    const text = parts.flatMap((part) => geminiText.safeParse(part).data?.text ?? []).join('\n');
    return { text, toolCalls, stop: geminiStop(candidate.finishReason, toolCalls), raw: parts };
  },
};

function geminiStop(reason: string | undefined, toolCalls: readonly ToolCall[]): LlmReply['stop'] {
  if (reason !== undefined && GEMINI_REFUSALS.has(reason)) return 'refusal';
  if (reason === 'MAX_TOKENS') return 'length';
  return toolCalls.length > 0 ? 'tools' : 'done';
}

function geminiMessage(msg: ChatMsg): unknown {
  if (msg.role === 'user') return { role: 'user', parts: [{ text: msg.text }] };
  if (msg.role === 'assistant') return { role: 'model', parts: msg.reply.raw };
  const results = msg.results.map(({ name, content }) => ({
    functionResponse: { name, response: { result: content } },
  }));
  return { role: 'user', parts: [...results, { text: msg.text }] };
}

// ---- Ollama ----------------------------------------------------------------------------------

const ollamaReply = z.object({
  message: z.looseObject({
    content: z.string().default(''),
    tool_calls: z
      .array(z.object({ function: z.object({ name: z.string(), arguments: z.unknown() }) }))
      .default([]),
  }),
  done_reason: z.string().optional(),
});

const ollama: Adapter = {
  encode: (req, model) => ({
    model,
    stream: false,
    tools: functionTools(req.tools),
    messages: [{ role: 'system', content: req.system }, ...req.messages.flatMap(ollamaMessages)],
  }),
  decode(raw) {
    const { message, done_reason } = ollamaReply.parse(raw);
    const toolCalls = message.tool_calls.map(
      (call, i): ToolCall => ({ id: `call_${i}`, name: call.function.name, input: call.function.arguments }),
    );
    const stop = done_reason === 'length' ? 'length' : toolCalls.length > 0 ? 'tools' : 'done';
    return { text: message.content, toolCalls, stop, raw: (raw as { message: unknown }).message };
  },
};

function ollamaMessages(msg: ChatMsg): unknown[] {
  if (msg.role === 'user') return [{ role: 'user', content: msg.text }];
  if (msg.role === 'assistant') return [msg.reply.raw];
  const results = msg.results.map((r: ToolResult) => ({ role: 'tool', tool_name: r.name, content: r.content }));
  return [...results, { role: 'user', content: msg.text }];
}

function functionTools(tools: LlmRequest['tools']) {
  return tools.map(({ name, description, schema }) => ({
    type: 'function',
    function: { name, description, parameters: schema },
  }));
}

const deepseekCall = z.object({
  id: z.string().min(1),
  type: z.literal('function'),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

const deepseekReply = z.object({
  choices: z.array(z.object({
    finish_reason: z.enum(['stop', 'length', 'content_filter', 'tool_calls', 'insufficient_system_resource', 'aborted']),
    message: z.object({
      role: z.literal('assistant'),
      content: z.string().nullable(),
      tool_calls: z.array(deepseekCall).nullish(),
    }),
  })).min(1),
});

const deepseek: Adapter = {
  encode: (req, model) => ({
    model,
    stream: false,
    thinking: { type: 'disabled' },
    tools: functionTools(req.tools),
    messages: [{ role: 'system', content: req.system }, ...req.messages.flatMap(deepseekMessages)],
  }),
  decode(raw) {
    const reply = deepseekReply.safeParse(raw);
    const choice = reply.data?.choices[0];
    if (!choice) throw new Error('DeepSeek returned an invalid completion');
    const { message, finish_reason } = choice;
    if (finish_reason === 'aborted' || finish_reason === 'insufficient_system_resource') {
      throw new Error('DeepSeek interrupted the completion');
    }
    const text = message.content ?? '';
    if (finish_reason === 'content_filter') return { text: '', toolCalls: [], stop: 'refusal' };
    if (finish_reason === 'length') return { text, toolCalls: [], stop: 'length' };
    const calls = message.tool_calls ?? [];
    const inputs = calls.map(({ function: call }) => parseJson(call.arguments));
    if (inputs.some((input) => input === null || typeof input !== 'object' || Array.isArray(input))) {
      throw new Error('DeepSeek returned invalid tool arguments');
    }
    if ((finish_reason === 'tool_calls') !== (calls.length > 0)) {
      throw new Error('DeepSeek returned an incomplete tool call');
    }
    const toolCalls = calls.map((call, i) => ({ id: call.id, name: call.function.name, input: inputs[i] }));
    // Normalize the argument JSON so the worker can scan the same text the action will use.
    const rawCalls = calls.map((call, i) => ({
      ...call,
      function: { ...call.function, arguments: JSON.stringify(inputs[i]) },
    }));
    const assistant = { role: 'assistant', content: message.content, ...(calls.length && { tool_calls: rawCalls }) };
    return { text, toolCalls, stop: calls.length ? 'tools' : 'done', raw: assistant };
  },
};

function deepseekMessages(msg: ChatMsg): unknown[] {
  if (msg.role === 'user') return [{ role: 'user', content: msg.text }];
  if (msg.role === 'assistant') return [msg.reply.raw];
  const results = msg.results.map(({ id, content }) => ({ role: 'tool', tool_call_id: id, content }));
  return [...results, { role: 'user', content: msg.text }];
}

const ADAPTERS: Record<Provider, Adapter> = { anthropic, gemini, ollama, deepseek };
