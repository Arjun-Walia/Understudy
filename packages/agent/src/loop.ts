import {
  actionSchema,
  questionSchema,
  tokensOf,
  type Action,
  type ActResult,
  type CheckResult,
  type LedgerEvent,
  type Observation,
  type Question,
} from '@understudy/core';
import type { ChatMsg, LlmClient, LlmReply, ToolCall, ToolResult } from './llm';
import { SYSTEM_PROMPT, TOOLS } from './tools';

export interface AgentDeps {
  llm: LlmClient;
  observe: () => Promise<Observation>;
  act: (a: Action) => Promise<ActResult>;
  check: (q: Question) => Promise<CheckResult>;
  maxSteps: number;
}

/** Observe, ask the model, act, repeat. Yields one event per step for the side panel. */
export async function* runAgent(goal: string, deps: AgentDeps): AsyncIterable<LedgerEvent> {
  let messages: readonly ChatMsg[] = [];
  let results: readonly ToolResult[] = [];

  for (let step = 1; step <= deps.maxSteps; step++) {
    const seen = await attempt(() => observeVerified(deps));
    if (!seen.ok) {
      yield event('leak_blocked', { step, reason: seen.reason });
      return;
    }
    messages = [...messages, pageMessage(goal, seen.value, results)];

    const request = { system: SYSTEM_PROMPT, messages, tools: TOOLS, image: seen.value.screenshot };
    const asked = await attempt(() => deps.llm.complete(request));
    if (!asked.ok) {
      yield event('dropped', { step, reason: 'llm_error', message: asked.reason });
      return;
    }
    const reply = asked.value;
    messages = [...messages, { role: 'assistant', reply }];

    const summary = finalSummary(reply);
    const calls = reply.toolCalls.map(({ name, input }) => ({ name, input }));
    yield event('egress', { step, text: reply.text, calls, ...(summary !== null && { done: summary }) });
    if (reply.stop === 'refusal' || reply.stop === 'length') {
      yield event('dropped', { step, reason: reply.stop });
      return;
    }
    if (summary !== null) return;

    results = [];
    for (const call of reply.toolCalls) {
      const outcome = await execute(call, deps);
      results = [...results, outcome.result];
      if (outcome.event) yield event(outcome.event.kind, { step, ...outcome.event.detail });
    }
  }
  yield event('dropped', { reason: 'max_steps', maxSteps: deps.maxSteps });
}

type Attempt<T> = { ok: true; value: T } | { ok: false; reason: string };

async function attempt<T>(task: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await task() };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : 'Unexpected error' };
  }
}

async function observeVerified(deps: AgentDeps): Promise<Observation> {
  const observation = await deps.observe();
  if (!observation.verified) throw new Error('unverified observation');
  return observation;
}

function pageMessage(goal: string, observation: Observation, results: readonly ToolResult[]): ChatMsg {
  const elements = observation.elements.map(({ id, role, label }) => [id, role, label].join(' '));
  const page = ['<page>', observation.text, '', 'Elements:', ...elements, '</page>'].join('\n');
  // Outside the page tags, because the user added them and the page did not.
  const text = [...documentLines(observation), page].join('\n');
  return results.length === 0
    ? { role: 'user', text: `Task: ${goal}\n\n${text}` }
    : { role: 'tool', results: [...results], text };
}

function documentLines({ documents = [] }: Observation): string[] {
  if (documents.length === 0) return [];
  const lines = documents.map(({ id, type, fields }) => [id, type, ...Object.entries(fields).flat()].join(' '));
  return ['Documents the user added:', ...lines, ''];
}

/** The closing text when the turn ends the run, or null when there are tools to execute. */
function finalSummary(reply: LlmReply): string | null {
  const done = reply.toolCalls.find((call) => call.name === 'done');
  if (done) {
    const { summary } = (done.input ?? {}) as { summary?: unknown };
    return typeof summary === 'string' ? summary : reply.text;
  }
  return reply.toolCalls.length === 0 ? reply.text : null;
}

interface Outcome {
  result: ToolResult;
  event?: { kind: LedgerEvent['kind']; detail: Record<string, unknown> };
}

async function execute(call: ToolCall, deps: AgentDeps): Promise<Outcome> {
  const answer = (content: string, isError: boolean): ToolResult => ({
    id: call.id,
    name: call.name,
    content,
    isError,
  });
  const input = typeof call.input === 'object' && call.input !== null ? call.input : {};
  const question = questionSchema.safeParse({ ...input, name: call.name });
  if (question.success) return checkDocuments(question.data, answer, deps);

  const parsed = actionSchema.safeParse({ ...input, type: call.name });
  if (!parsed.success) return { result: answer(`Invalid call to ${call.name}`, true) };

  const action = parsed.data;
  const attempted = await attempt(() => deps.act(action));
  const outcome: ActResult = attempted.ok ? attempted.value : { ok: false, reason: 'error' };
  if (!outcome.ok) {
    const result = answer(`Failed: ${outcome.reason}`, true);
    const isRefusal = ['origin_mismatch', 'needs_consent', 'wrong_field'].includes(outcome.reason);
    if (!isRefusal) return { result };
    return { result, event: { kind: 'refused', detail: { reason: outcome.reason, token: outcome.token } } };
  }
  const result = answer('ok', false);
  const usesToken = action.type === 'type' && /\[\[[A-Z_]+_[0-9]+\]\]/.test(action.text);
  if (!usesToken) return { result };
  return { result, event: { kind: 'rehydrated', detail: { id: action.id, text: action.text } } };
}

async function checkDocuments(
  question: Question,
  answer: (content: string, isError: boolean) => ToolResult,
  deps: AgentDeps,
): Promise<Outcome> {
  const attempted = await attempt(() => deps.check(question));
  const outcome: CheckResult = attempted.ok ? attempted.value : { ok: false, reason: 'error' };
  const asked = {
    question: question.name,
    tokens: tokensOf(question),
    ...(question.name === 'age_at_least' && { years: question.years }),
  };
  return outcome.ok
    ? { result: answer(outcome.answer, false), event: { kind: 'checked', detail: { ...asked, answer: outcome.answer } } }
    : {
        result: answer(`Failed: ${outcome.reason}`, true),
        event: { kind: 'check_refused', detail: { ...asked, reason: outcome.reason } },
      };
}

function event(kind: LedgerEvent['kind'], detail: Record<string, unknown>): LedgerEvent {
  return { id: crypto.randomUUID(), ts: Date.now(), kind, detail };
}
