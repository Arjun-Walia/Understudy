import { describe, expect, it } from 'vitest';
import type { ChatMsg, LlmReply } from './llm';
import { createClient, type Post } from './providers';
import { SYSTEM_PROMPT, TOOLS } from './tools';

type Json = Record<string, any>;

/** Runs one completion against a canned response and returns what was sent and what came back. */
async function exchange(
  provider: 'anthropic' | 'gemini' | 'ollama' | 'deepseek',
  messages: ChatMsg[],
  response: Json,
  status = 200,
): Promise<{ sent: Json; reply: LlmReply }> {
  let sent: Json = {};
  const post: Post = async (body) => {
    sent = JSON.parse(body);
    return { status, body: JSON.stringify(response) };
  };
  const reply = await createClient(provider, post).complete({ system: SYSTEM_PROMPT, messages, tools: TOOLS });
  return { sent, reply };
}

const user: ChatMsg = { role: 'user', text: 'goal' };
const clickTurn = (reply: LlmReply): ChatMsg[] => [
  user,
  { role: 'assistant', reply },
  { role: 'tool', results: [{ id: reply.toolCalls[0]!.id, name: 'click', content: 'ok', isError: false }], text: 'page 2' },
];

describe('anthropic', () => {
  const content = [
    { type: 'thinking', thinking: '', signature: 'sig' },
    { type: 'text', text: 'Clicking.' },
    { type: 'tool_use', id: 'tu_1', name: 'click', input: { id: 'e1' } },
  ];

  it('sends the model, prompt and tools without options the model rejects', async () => {
    const { sent } = await exchange('anthropic', [user], { content, stop_reason: 'tool_use' });
    expect(sent).toMatchObject({ model: 'claude-opus-5-5', system: SYSTEM_PROMPT, fallbacks: 'default' });
    expect(sent.max_tokens).toBeGreaterThanOrEqual(16_000);
    expect(sent.tools[0]).toHaveProperty('input_schema');
    for (const key of ['temperature', 'tool_choice', 'thinking']) expect(sent).not.toHaveProperty(key);
  });

  it('parses text and tool calls', async () => {
    const { reply } = await exchange('anthropic', [user], { content, stop_reason: 'tool_use' });
    expect(reply).toMatchObject({
      text: 'Clicking.',
      stop: 'tools',
      toolCalls: [{ id: 'tu_1', name: 'click', input: { id: 'e1' } }],
    });
  });

  it('replays the assistant turn unchanged, thinking blocks included', async () => {
    const first = await exchange('anthropic', [user], { content, stop_reason: 'tool_use' });
    const { sent } = await exchange('anthropic', clickTurn(first.reply), { content: [], stop_reason: 'end_turn' });
    expect(sent.messages[1]).toEqual({ role: 'assistant', content });
    expect(sent.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'tu_1', content: 'ok', is_error: false },
        { type: 'text', text: 'page 2' },
      ],
    });
  });

  it.each([
    ['refusal', 'refusal'],
    ['max_tokens', 'length'],
    ['end_turn', 'done'],
  ])('maps stop reason %s to %s', async (stop_reason, expected) => {
    expect((await exchange('anthropic', [user], { content: [], stop_reason })).reply.stop).toBe(expected);
  });
});

describe('gemini', () => {
  const parts = [{ text: 'Clicking.' }, { functionCall: { name: 'click', args: { id: 'e1' } }, thoughtSignature: 's' }];
  const response = { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] };

  it('sends declarations and parses calls', async () => {
    const { sent, reply } = await exchange('gemini', [user], response);
    expect(sent.systemInstruction.parts[0].text).toBe(SYSTEM_PROMPT);
    expect(sent.tools[0].functionDeclarations.map((d: Json) => d.name)).toEqual(TOOLS.map((t) => t.name));
    expect(reply).toMatchObject({ text: 'Clicking.', stop: 'tools', toolCalls: [{ name: 'click', input: { id: 'e1' } }] });
  });

  it('replays the model turn unchanged and answers by function name', async () => {
    const first = await exchange('gemini', [user], response);
    const { sent } = await exchange('gemini', clickTurn(first.reply), response);
    expect(sent.contents[1]).toEqual({ role: 'model', parts });
    expect(sent.contents[2].parts[0].functionResponse).toMatchObject({ name: 'click', response: { result: 'ok' } });
    expect(sent.contents[2].parts[1]).toEqual({ text: 'page 2' });
  });

  it('treats a blocked prompt as a refusal', async () => {
    expect((await exchange('gemini', [user], { promptFeedback: { blockReason: 'SAFETY' } })).reply.stop).toBe('refusal');
  });
});

describe('ollama', () => {
  const message = { role: 'assistant', content: '', tool_calls: [{ function: { name: 'click', arguments: { id: 'e1' } } }] };

  it('sends a non-streaming chat and parses calls', async () => {
    const { sent, reply } = await exchange('ollama', [user], { message, done_reason: 'stop' });
    expect(sent.stream).toBe(false);
    expect(sent.messages[0]).toEqual({ role: 'system', content: SYSTEM_PROMPT });
    expect(reply).toMatchObject({ stop: 'tools', toolCalls: [{ name: 'click', input: { id: 'e1' } }] });
  });

  it('answers with tool messages, then the next page', async () => {
    const first = await exchange('ollama', [user], { message, done_reason: 'stop' });
    const { sent } = await exchange('ollama', clickTurn(first.reply), { message, done_reason: 'stop' });
    expect(sent.messages.slice(2)).toEqual([
      message,
      { role: 'tool', tool_name: 'click', content: 'ok' },
      { role: 'user', content: 'page 2' },
    ]);
  });
});

describe('deepseek', () => {
  const message = {
    role: 'assistant',
    content: null,
    tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'click', arguments: '{"id":"e1"}' } }],
  };
  const response = { choices: [{ message, finish_reason: 'tool_calls' }] };

  it('encodes the registered functions and decodes a tool call', async () => {
    const { sent, reply } = await exchange('deepseek', [user], response);
    expect(sent).toMatchObject({ model: 'deepseek-flash', stream: false, thinking: { type: 'disabled' } });
    expect(sent.tools[0]).toMatchObject({ type: 'function', function: { name: 'click', parameters: TOOLS[0]?.schema } });
    expect(reply).toMatchObject({
      text: '', stop: 'tools', toolCalls: [{ id: 'call_1', name: 'click', input: { id: 'e1' } }],
    });
  });

  it('replays the assistant tool call and answers using the original ID', async () => {
    const first = await exchange('deepseek', [user], response);
    const { sent } = await exchange('deepseek', clickTurn(first.reply), response);
    expect(sent.messages).toEqual([
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: 'goal' },
      message,
      { role: 'tool', tool_call_id: 'call_1', content: 'ok' },
      { role: 'user', content: 'page 2' },
    ]);
  });

  it('rejects malformed arguments and stops on filtered output', async () => {
    const tool_calls = [{ ...message.tool_calls[0], function: { name: 'click', arguments: '{' } }];
    await expect(exchange('deepseek', [user], {
      choices: [{ message: { ...message, tool_calls }, finish_reason: 'tool_calls' }],
    })).rejects.toThrow();
    expect((await exchange('deepseek', [user], {
      choices: [{ message: { role: 'assistant', content: null }, finish_reason: 'content_filter' }],
    })).reply.stop).toBe('refusal');
  });

  it('reports authentication failures without displaying upstream error text', async () => {
    await expect(exchange('deepseek', [user], {
      error: { message: 'upstream error text' },
    }, 401)).rejects.toThrow(/^deepseek answered 401: Check your DeepSeek API key in Settings$/);
  });
});

describe.each(['anthropic', 'gemini', 'ollama', 'deepseek'] as const)('%s errors', (provider) => {
  it('throws on an HTTP error, with the status', async () => {
    await expect(exchange(provider, [user], { error: { message: 'bad key' } }, 401)).rejects.toThrow(/401/);
  });

  it('throws on a body it does not understand', async () => {
    await expect(exchange(provider, [user], { unexpected: true, content: 5, message: 5 })).rejects.toThrow();
  });

  it('refuses images it cannot verify yet', async () => {
    const client = createClient(provider, async () => ({ status: 200, body: '{}' }));
    await expect(
      client.complete({ system: '', messages: [user], tools: [], image: new Blob(['x']) }),
    ).rejects.toThrow(/image/i);
  });
});
