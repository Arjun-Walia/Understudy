import {
  detectText,
  KINDS,
  ledgerEventSchema,
  parseMsg,
  parseMsgResult,
  payloadSchema,
  REDACTION_THRESHOLD,
  redactText,
  rehydrate,
  scrubKnownValues,
  TokenVault,
  z,
  type Action,
  type ActResult,
  type LedgerEvent,
  type Msg,
  type MsgOf,
  type Observation,
  type Payload,
  type Provider,
} from '@understudy/core';
import { EgressRecorder, findLeak } from './egress';
import { maskTokens } from './mask';

/** Who sent a message, as reported by the browser. Nothing here comes from the message itself. */
export interface Sender {
  id?: string | undefined;
  origin?: string | undefined;
  url?: string | undefined;
  tabId?: number | undefined;
}

export interface Endpoint {
  url: string;
  headers: Record<string, string>;
}

export interface Tab {
  id: number;
  url: string;
}

export interface RouterDeps {
  extensionId: string;
  extensionOrigin: string;
  load(): Promise<unknown>;
  save(state: unknown): Promise<void>;
  allowlist(): Promise<readonly string[]>;
  sendToTab(tabId: number, msg: Msg): Promise<unknown>;
  activeTab(): Promise<Tab | undefined>;
  tab(id: number): Promise<Tab | undefined>;
  /** Resolves once whatever `action` set off in `tab` has finished loading. */
  settled(tab: Tab, action: Action): Promise<void>;
  broadcast(msg: Msg): void;
  endpoint(provider: Provider): Promise<Endpoint>;
  send(endpoint: Endpoint, body: string): Promise<{ status: number; body: string }>;
  now(): number;
  newId(): string;
}

export interface Router {
  /** Handles one message. Resolves to the reply, or undefined when the message was dropped. */
  handle(raw: unknown, sender: Sender): Promise<Msg | undefined>;
  payloads(): Payload[];
}

const MAX_EVENTS = 500;

const PANEL_TYPES: ReadonlySet<Msg['type']> = new Set<Msg['type']>([
  'observe',
  'act',
  'tokenize',
  'consent',
  'llm_fetch',
  'state_request',
  'overlay',
]);
const CONTENT_TYPES: ReadonlySet<Msg['type']> = new Set<Msg['type']>(['tokenize', 'rehydrate', 'ledger']);

const stateSchema = z.object({
  vault: z.unknown(),
  events: z.array(ledgerEventSchema).default([]),
  payloads: z.array(payloadSchema).default([]),
});

/** What a content script may report about a detection. Values are deliberately not among them. */
const detectionSchema = z.object({
  kind: z.enum(KINDS),
  confidence: z.number().min(0).max(1),
  source: z.enum(['dom', 'ocr', 'face', 'ner']).optional(),
  domId: z.string().max(200).optional(),
  page: z.string().max(200).optional(),
});

interface State {
  readonly vault: TokenVault;
  readonly recorder: EgressRecorder;
  events: readonly LedgerEvent[];
}

/** The background worker's brain: owns the vault and the egress recorder, and decides who may ask for what. */
export function createRouter(deps: RouterDeps): Router {
  let loading: Promise<State> | undefined;
  let current: State | undefined;
  let saving: Promise<void> = Promise.resolve();
  /** The text each tab is currently being asked to type. A value is only released into this window. */
  const typing = new Map<number, string>();

  const state = async (): Promise<State> => {
    loading ??= deps.load().then((raw) => restore(raw, deps.now));
    current = await loading;
    return current;
  };

  const save = async (s: State): Promise<void> => {
    const write = () =>
      deps.save({ vault: s.vault.snapshot(), events: s.events, payloads: s.recorder.all() });
    saving = saving.then(write, write);
    await saving;
  };

  const log = (s: State, kind: LedgerEvent['kind'], detail: Record<string, unknown>): void => {
    const event: LedgerEvent = { id: deps.newId(), ts: deps.now(), kind, detail };
    s.events = [...s.events, event].slice(-MAX_EVENTS);
    deps.broadcast({ type: 'ledger', event });
  };

  const drop = async (detail: Record<string, unknown>): Promise<undefined> => {
    const s = await state();
    log(s, 'dropped', detail);
    await save(s);
    return undefined;
  };

  async function handle(raw: unknown, sender: Sender): Promise<Msg | undefined> {
    if (sender.id !== deps.extensionId) return drop({ reason: 'foreign_sender' });
    const msg = parseMsg(raw);
    if (!msg) return drop({ reason: 'invalid' });

    const isPanel = sender.origin === deps.extensionOrigin;
    const allowed = isPanel ? PANEL_TYPES : CONTENT_TYPES;
    const isForbiddenEvent =
      msg.type === 'ledger' && msg.event.kind !== 'detected' && msg.event.kind !== 'near_miss';
    if (!allowed.has(msg.type) || isForbiddenEvent) return drop({ reason: 'forbidden', type: msg.type });

    return isPanel ? fromPanel(msg) : fromContent(msg, sender);
  }

  async function fromPanel(msg: Msg): Promise<Msg | undefined> {
    switch (msg.type) {
      case 'observe':
        return observe(msg);
      case 'act':
        return act(msg);
      case 'tokenize': {
        const tab = await target(msg.tabId);
        return tab ? tokenize(msg, new URL(tab.url).origin) : drop({ reason: 'no_tab' });
      }
      case 'consent':
        return consent(msg);
      case 'llm_fetch':
        return fetchModel(msg);
      case 'overlay':
        return overlay(msg);
      case 'state_request': {
        const s = await state();
        return { type: 'state_result', events: [...s.events], payloads: s.recorder.all() };
      }
      default:
        return undefined;
    }
  }

  async function fromContent(msg: Msg, sender: Sender): Promise<Msg | undefined> {
    const { origin, tabId } = sender;
    if (origin === undefined || tabId === undefined) return drop({ reason: 'no_origin', type: msg.type });
    if (msg.type === 'tokenize') return tokenize(msg, origin);
    if (msg.type === 'rehydrate') return release(msg, origin, tabId);
    if (msg.type === 'ledger') return recordDetection(msg, origin);
    return undefined;
  }

  const target = (tabId: number | undefined): Promise<Tab | undefined> =>
    tabId === undefined ? deps.activeTab() : deps.tab(tabId);

  async function tokenize(msg: MsgOf<'tokenize'>, origin: string): Promise<Msg> {
    const s = await state();
    const before = new Set(s.vault.entries().map(([token]) => token));
    try {
      const texts = sanitize(msg.segments, s.vault, origin);
      for (const [token, { kind }] of s.vault.entries()) {
        if (!before.has(token)) log(s, 'tokenized', { kind, token, origin });
      }
      await save(s);
      return { type: 'tokenize_result', texts, verified: true };
    } catch (error) {
      log(s, 'leak_blocked', { origin, reason: messageOf(error) });
      await save(s);
      return { type: 'tokenize_result', texts: [], verified: false };
    }
  }

  async function release(msg: MsgOf<'rehydrate'>, origin: string, tabId: number): Promise<Msg | undefined> {
    if (typing.get(tabId) !== msg.text) return drop({ reason: 'no_action_in_flight', origin });
    const s = await state();
    const result = rehydrate(msg.text, s.vault, { origin, allow: await deps.allowlist() });
    if (result.ok) {
      const tokens = (msg.text.match(/\[\[[A-Z_]+_[0-9]+\]\]/g) ?? []).filter((token) => s.vault.resolve(token));
      if (tokens.length > 0) log(s, 'rehydrated', { tokens, origin });
    } else {
      log(s, 'refused', { token: result.token, reason: result.reason, origin });
    }
    await save(s);
    return { type: 'rehydrate_result', ...result };
  }

  async function recordDetection(msg: MsgOf<'ledger'>, origin: string): Promise<undefined> {
    const detail = detectionSchema.safeParse(msg.event.detail);
    if (!detail.success) return drop({ reason: 'invalid', type: 'ledger' });
    const s = await state();
    log(s, msg.event.kind, { ...detail.data, origin });
    await save(s);
    return undefined;
  }

  async function consent(msg: MsgOf<'consent'>): Promise<undefined> {
    const s = await state();
    s.vault.grantConsent(msg.token, msg.origin);
    await save(s);
    return undefined;
  }

  async function observe(msg: MsgOf<'observe'>): Promise<Msg> {
    const s = await state();
    try {
      const tab = await target(msg.tabId);
      if (!tab) throw new Error('There is no page to observe');
      const reply = parseMsgResult(await deps.sendToTab(tab.id, { type: 'observe' }), 'observe_result');
      if (!reply.ok) throw new Error(reply.error);
      assertClean(reply.observation, s.vault);
      return reply;
    } catch (error) {
      const reason = messageOf(error);
      log(s, 'leak_blocked', { reason });
      await save(s);
      return { type: 'observe_result', ok: false, error: reason.slice(0, 1_000) };
    }
  }

  async function act(msg: MsgOf<'act'>): Promise<Msg> {
    const tab = await target(msg.tabId).catch(() => undefined);
    if (!tab) return { type: 'act_result', result: { ok: false, reason: 'not_found' } };
    if (msg.action.type === 'type') typing.set(tab.id, msg.action.text);
    try {
      const reply = parseMsgResult(await deps.sendToTab(tab.id, { type: 'act', action: msg.action }), 'act_result');
      // A tab that closed or never finished loading will fail its next observation, which is the right place.
      if (reply.result.ok) await deps.settled(tab, msg.action).catch(() => undefined);
      return reply;
    } catch {
      const result: ActResult = { ok: false, reason: 'error' };
      return { type: 'act_result', result };
    } finally {
      typing.delete(tab.id);
    }
  }

  async function fetchModel(msg: MsgOf<'llm_fetch'>): Promise<Msg> {
    const s = await state();
    try {
      const endpoint = await deps.endpoint(msg.provider);
      const leak = findLeak(msg.body, s.vault);
      if (leak) {
        log(s, 'leak_blocked', { ...leak, url: endpoint.url });
        await save(s);
        return { type: 'llm_fetch_result', ok: false, error: 'Blocked: the request contained a private value' };
      }
      s.recorder.record(endpoint.url, msg.body);
      log(s, 'egress', { url: endpoint.url, chars: msg.body.length });
      await save(s);
      const response = await deps.send(endpoint, msg.body);
      return { type: 'llm_fetch_result', ok: true, ...response };
    } catch (error) {
      return { type: 'llm_fetch_result', ok: false, error: messageOf(error).slice(0, 1_000) };
    }
  }

  async function overlay(msg: MsgOf<'overlay'>): Promise<undefined> {
    const tab = await target(msg.tabId);
    // A tab without our content script (a browser page, say) has nothing to draw on.
    if (tab) await deps.sendToTab(tab.id, msg).catch(() => undefined);
    return undefined;
  }

  return { handle, payloads: () => current?.recorder.all() ?? [] };
}

/** An absent state is a new session. A present but unreadable one is an error: never continue without the vault. */
function restore(raw: unknown, now: () => number): State {
  if (raw === undefined || raw === null) return { vault: new TokenVault(), recorder: new EgressRecorder({ now }), events: [] };
  const { vault, events, payloads } = stateSchema.parse(raw);
  return {
    vault: TokenVault.fromSnapshot(vault),
    recorder: new EgressRecorder({ now, restored: payloads }),
    events,
  };
}

/** Tokenizes text, then searches the result again, because the sender may have missed something. */
function sanitize(segments: MsgOf<'tokenize'>['segments'], vault: TokenVault, origin: string): string[] {
  const first = segments.map(({ text, spans }) => redactText(text, spans, vault, origin));
  const second = first.map((text) => redactText(text, detectText(maskTokens(text), 'dom'), vault, origin));
  // Last, once every value of this batch is known, remove echoes of any of them.
  const texts = second.map((text) => scrubKnownValues(text, vault));
  if (texts.some((text) => isDirty(text, vault))) throw new Error('A private value survived tokenization');
  return texts;
}

function isDirty(text: string, vault: TokenVault): boolean {
  const survives = detectText(maskTokens(text), 'dom').some((span) => span.confidence >= REDACTION_THRESHOLD);
  return survives || scrubKnownValues(text, vault) !== text;
}

function assertClean({ text, elements, verified }: Observation, vault: TokenVault): void {
  if (!verified) throw new Error('The page could not be verified as clean');
  if ([text, ...elements.map((element) => element.label)].some((part) => isDirty(part, vault))) {
    throw new Error('A private value survived tokenization');
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}
