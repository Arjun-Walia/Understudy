import { createClient, MODELS, runAgent, type LlmClient, type Post } from '@understudy/agent';
import {
  parseMsgResult,
  type Action,
  type ActResult,
  type CheckResult,
  type LedgerEvent,
  type Msg,
  type Observation,
  type Provider,
  type Question,
} from '@understudy/core';
import { PROVIDER_STORAGE_KEY, providerConfigSchema } from '../../src/providers';

const MAX_STEPS = 12;

export interface RunOptions {
  goal: string;
  tabId: number;
  provider: Provider;
  signal: AbortSignal;
  /** Shown to the user before a password is used for the first time on a site. */
  askConsent: (token: string, origin: string) => Promise<boolean>;
}

/** Runs the demo agent against one tab. Every page read, action and model request goes through the worker. */
export async function* startRun(options: RunOptions): AsyncIterable<LedgerEvent> {
  const { tabId, provider, signal } = options;
  const goal = await tokenizeGoal(options.goal, tabId);
  const events = runAgent(goal, {
    llm: await clientFor(provider),
    observe: () => observe(tabId),
    act: (action) => act(action, options),
    check: (question) => check(question, options),
    maxSteps: MAX_STEPS,
  });
  for await (const event of events) {
    yield event;
    if (signal.aborted) return;
  }
}

/** A model whose every request goes through the worker, which checks and records it. */
export async function clientFor(provider: Provider): Promise<LlmClient> {
  const config = providerConfigSchema.parse((await chrome.storage.local.get(PROVIDER_STORAGE_KEY))[PROVIDER_STORAGE_KEY]);
  return createClient(provider, post(provider), provider === 'ollama' ? config.ollamaModel : MODELS[provider]);
}

export async function send(msg: Msg): Promise<unknown> {
  return chrome.runtime.sendMessage(msg);
}

/** The task itself may contain an ID the user typed. */
async function tokenizeGoal(goal: string, tabId: number): Promise<string> {
  const reply = await send({ type: 'tokenize', segments: [{ text: goal, spans: [] }], tabId });
  const { texts, verified } = parseMsgResult(reply, 'tokenize_result');
  const [text] = texts;
  if (!verified || text === undefined) throw new Error('The task could not be made safe to send');
  return text;
}

const post =
  (provider: Provider): Post =>
  async (body) => {
    const reply = parseMsgResult(await send({ type: 'llm_fetch', provider, body }), 'llm_fetch_result');
    if (!reply.ok) throw new Error(reply.error);
    return { status: reply.status, body: reply.body };
  };

async function observe(tabId: number): Promise<Observation> {
  const reply = parseMsgResult(await send({ type: 'observe', tabId }), 'observe_result');
  if (!reply.ok) throw new Error(reply.error);
  return reply.observation;
}

async function act(action: Action, { tabId, signal, askConsent }: RunOptions): Promise<ActResult> {
  if (signal.aborted) return { ok: false, reason: 'error' };
  const result = await perform(action, tabId);
  if (result.ok || result.reason !== 'needs_consent' || !result.token) return result;

  const { url } = await chrome.tabs.get(tabId);
  const { origin } = new URL(url ?? '');
  if (!(await askConsent(result.token, origin))) return result;
  await send({ type: 'consent', token: result.token, origin });
  return perform(action, tabId);
}

async function check(question: Question, { tabId, signal }: RunOptions): Promise<CheckResult> {
  if (signal.aborted) return { ok: false, reason: 'error' };
  return parseMsgResult(await send({ type: 'check', tabId, question }), 'check_result').result;
}

async function perform(action: Action, tabId: number): Promise<ActResult> {
  return parseMsgResult(await send({ type: 'act', tabId, action }), 'act_result').result;
}
