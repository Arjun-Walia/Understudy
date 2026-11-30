import {
  createScrubber,
  detectText,
  isLocked,
  KINDS,
  parseMsg,
  parseMsgResult,
  partOf,
  REDACTION_THRESHOLD,
  redactText,
  rehydrate,
  z,
  type Action,
  type ActResult,
  type LedgerEvent,
  type Msg,
  type MsgOf,
  type Observation,
  type Part,
  type Payload,
  type Provider,
  type RehydrateResult,
  type TokenVault,
} from '@understudy/core';
import { createDocumentDesk, withDocuments } from './documents';
import { findLeak } from './egress';
import { createFormDesk } from './fill';
import { disarmTokens, maskTokens, tokensStandAlone } from './mask';
import { createQueue } from './queue';
import { StateStore, type State, type StateStorage } from './state';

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

/** What a tab is being asked to type right now. */
export interface Pending {
  text: string;
  part: Part;
  /** The user pointed at this box, so the lock does not apply. */
  confirmed: boolean;
}

export interface RouterDeps extends StateStorage {
  extensionId: string;
  extensionOrigin: string;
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
  'document_add',
  'document_remove',
  'check',
  'form_read',
  'fill_box',
]);
const CONTENT_TYPES: ReadonlySet<Msg['type']> = new Set<Msg['type']>(['tokenize', 'rehydrate', 'ledger']);

/** What a content script may report about a detection. Values are deliberately not among them. */
const detectionSchema = z.object({
  kind: z.enum(KINDS),
  confidence: z.number().min(0).max(1),
  source: z.enum(['dom', 'ocr', 'face', 'ner']).optional(),
  domId: z.string().max(200).optional(),
  page: z.string().max(200).optional(),
});

/** The background worker's brain: owns the vault and the egress recorder, and decides who may ask for what. */
export function createRouter(deps: RouterDeps): Router {
  const store = new StateStore(deps, deps.now);
  /** The text each tab is currently being asked to type. A value is only released into this window. */
  const typing = new Map<number, Pending>();

  /** One action per tab at a time, so that none can take the place of another that is in flight. */
  const inTurn = createQueue<number>();

  const log = (s: State, kind: LedgerEvent['kind'], detail: Record<string, unknown>): void => {
    const event: LedgerEvent = { id: deps.newId(), ts: deps.now(), kind, detail };
    s.events = [...s.events, event].slice(-MAX_EVENTS);
    deps.broadcast({ type: 'ledger', event });
  };

  const desk = createDocumentDesk({ store, now: deps.now, log });

  const forms = createFormDesk({
    store,
    tab: deps.tab,
    sendToTab: deps.sendToTab,
    log,
    assertNothingLeft: (texts, s, origin) => assertNothingLeft(texts, s.vault, origin),
    typing,
  });

  const drop = async (detail: Record<string, unknown>): Promise<undefined> => {
    log(await store.get(), 'dropped', detail);
    store.saveSoon();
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
        return tab ? tokenize(msg, new URL(tab.url).origin, sanitizeTask) : drop({ reason: 'no_tab' });
      }
      case 'document_add':
      case 'check':
      case 'form_read':
      case 'fill_box': {
        // Read from the browser at the time of asking: a tab that moved on is another site.
        const tab = await deps.tab(msg.tabId);
        if (!tab) return drop({ reason: 'no_tab' });
        const { origin } = new URL(tab.url);
        if (msg.type === 'form_read') return forms.read(tab);
        if (msg.type === 'fill_box') return inTurn(tab.id, () => forms.fill(msg, tab));
        return msg.type === 'check' ? desk.check(msg, origin) : desk.add(msg, origin);
      }
      case 'document_remove':
        return desk.remove(msg);
      case 'consent':
        return consent(msg);
      case 'llm_fetch':
        return fetchModel(msg);
      case 'overlay':
        return overlay(msg);
      case 'state_request': {
        const s = await store.get();
        return {
          type: 'state_result',
          events: [...s.events],
          payloads: s.recorder.all(),
          documents: s.vault.documents(),
          revealed: s.leaks.revealed(),
        };
      }
      default:
        return undefined;
    }
  }

  async function fromContent(msg: Msg, sender: Sender): Promise<Msg | undefined> {
    const { origin, tabId } = sender;
    if (origin === undefined || tabId === undefined) return drop({ reason: 'no_origin', type: msg.type });
    if (msg.type === 'tokenize') return tokenize(msg, origin, sanitizePage);
    if (msg.type === 'rehydrate') return release(msg, origin, tabId);
    if (msg.type === 'ledger') return recordDetection(msg, origin);
    return undefined;
  }

  const target = (tabId: number | undefined): Promise<Tab | undefined> =>
    tabId === undefined ? deps.activeTab() : deps.tab(tabId);

  async function tokenize(msg: MsgOf<'tokenize'>, origin: string, sanitize: Sanitize): Promise<Msg> {
    const s = await store.get();
    const before = s.vault.size;
    try {
      const texts = sanitize(msg.segments, s.vault, origin);
      for (const [token, { kind }] of s.vault.since(before)) log(s, 'tokenized', { kind, token, origin });
      // A token the agent is about to see must survive a restart of this worker.
      await store.save();
      return { type: 'tokenize_result', texts, verified: true };
    } catch (error) {
      log(s, 'leak_blocked', { origin, reason: messageOf(error) });
      store.saveSoon();
      return { type: 'tokenize_result', texts: [], verified: false };
    }
  }

  async function release(msg: MsgOf<'rehydrate'>, origin: string, tabId: number): Promise<Msg | undefined> {
    const pending = typing.get(tabId);
    if (pending?.text !== msg.text || pending.part !== (msg.part ?? NO_PART)) {
      return drop({ reason: 'no_action_in_flight', origin });
    }
    const s = await store.get();
    if (!tokensStandAlone(msg.text, s.vault)) return drop({ reason: 'token_not_alone', origin });
    const tokens = (msg.text.match(/\[\[[A-Z_]+_[0-9]+\]\]/g) ?? []).filter((token) => s.vault.resolve(token));
    const allowed = rehydrate(msg.text, s.vault, { origin, allow: await deps.allowlist() });
    const result = allowed.ok ? unlock(allowed, tokens, msg, pending, s.vault) : allowed;
    if (result.ok) {
      // From here on this site may echo the value.
      for (const token of tokens) s.vault.recordRelease(token, origin);
      if (tokens.length > 0) log(s, 'rehydrated', { tokens, origin });
    } else {
      log(s, 'refused', { token: result.token, reason: result.reason, origin });
    }
    await store.save();
    return { type: 'rehydrate_result', ...result };
  }

  async function recordDetection(msg: MsgOf<'ledger'>, origin: string): Promise<undefined> {
    const detail = detectionSchema.safeParse(msg.event.detail);
    if (!detail.success) return drop({ reason: 'invalid', type: 'ledger' });
    const s = await store.get();
    log(s, msg.event.kind, { ...detail.data, origin });
    store.saveSoon();
    return undefined;
  }

  async function consent(msg: MsgOf<'consent'>): Promise<undefined> {
    const s = await store.get();
    s.vault.grantConsent(msg.token, msg.origin);
    await store.save();
    return undefined;
  }

  async function observe(msg: MsgOf<'observe'>): Promise<Msg> {
    const s = await store.get();
    try {
      const tab = await target(msg.tabId);
      if (!tab) throw new Error('There is no page to observe');
      const reply = parseMsgResult(await deps.sendToTab(tab.id, { type: 'observe' }), 'observe_result');
      if (!reply.ok) throw new Error(reply.error);
      const { origin } = new URL(tab.url);
      assertClean(reply.observation, s.vault, origin);
      return { ...reply, observation: withDocuments(reply.observation, s, origin) };
    } catch (error) {
      const reason = messageOf(error);
      log(s, 'leak_blocked', { reason });
      store.saveSoon();
      return { type: 'observe_result', ok: false, error: reason.slice(0, 1_000) };
    }
  }

  async function act(msg: MsgOf<'act'>): Promise<Msg> {
    const tab = await target(msg.tabId).catch(() => undefined);
    if (!tab) return { type: 'act_result', result: { ok: false, reason: 'not_found' } };
    return inTurn(tab.id, () => perform(msg, tab));
  }

  async function perform(msg: MsgOf<'act'>, tab: Tab): Promise<Msg> {
    if (msg.action.type === 'type') typing.set(tab.id, { text: msg.action.text, part: NO_PART, confirmed: false });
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
    const s = await store.get();
    try {
      const endpoint = await deps.endpoint(msg.provider);
      const leak = findLeak(msg.body, s.vault);
      if (leak) {
        log(s, 'leak_blocked', { ...leak, url: endpoint.url });
        store.saveSoon();
        return { type: 'llm_fetch_result', ok: false, error: 'Blocked: the request contained a private value' };
      }
      s.recorder.record(endpoint.url, msg.body);
      // Recorded before it is sent. If the record cannot be kept, nothing is sent.
      await store.savePayloads().catch((error: unknown) => {
        s.recorder.dropNewest();
        throw error;
      });
      log(s, 'egress', { url: endpoint.url, chars: msg.body.length });
      await store.save();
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

  return { handle, payloads: () => store.current?.recorder.all() ?? [] };
}

/** The agent types whole texts. Parts exist for filling forms only. */
const NO_PART: Part = 'full';

/** The last two conditions: a locked kind goes only where it is asked for, and only the part that was planned. */
function unlock(
  allowed: { ok: true; text: string },
  tokens: readonly string[],
  { text, fits }: MsgOf<'rehydrate'>,
  { part, confirmed }: Pending,
  vault: TokenVault,
): RehydrateResult {
  const locked = tokens.find((token) => isLocked(vault.resolve(token)!.kind));
  if (locked && !confirmed && fits !== true) return { ok: false, reason: 'wrong_field', token: locked };
  if (part === NO_PART) return allowed;
  const entry = vault.resolve(text);
  const value = entry && partOf(entry.kind, entry.value, part);
  return value == null ? { ok: false, reason: 'wrong_field', token: text } : { ok: true, text: value };
}

type Sanitize = (segments: MsgOf<'tokenize'>['segments'], vault: TokenVault, origin: string) => string[];

/** Tokenizes text, then searches the result again, because the sender may have missed something. */
const sanitizeTask: Sanitize = (segments, vault, origin) => {
  const first = segments.map(({ text, spans }) => redactText(text, spans, vault, origin));
  const second = first.map((text) => redactText(text, detectText(maskTokens(text, vault), 'dom'), vault, origin));
  // Last, once every value of this batch is known, remove echoes of any of them.
  const scrub = createScrubber(vault, second, origin);
  const texts = second.map((text) => scrub(text));
  assertNothingLeft(texts, vault, origin);
  return texts;
};

/** Text from a page: token-shaped text in it is the page's own and means nothing. */
const sanitizePage: Sanitize = (segments, vault, origin) => {
  const disarmed = segments.map((segment) => ({ ...segment, text: disarmTokens(segment.text) }));
  return sanitizeTask(disarmed, vault, origin);
};

function assertNothingLeft(texts: readonly string[], vault: TokenVault, origin: string): void {
  const known = createScrubber(vault, texts, origin);
  const isDirty = (text: string): boolean =>
    known.finds(text) ||
    detectText(maskTokens(text, vault), 'dom').some((span) => span.confidence >= REDACTION_THRESHOLD);
  if (texts.some(isDirty)) throw new Error('A private value survived tokenization');
}

function assertClean({ text, elements, verified }: Observation, vault: TokenVault, origin: string): void {
  if (!verified) throw new Error('The page could not be verified as clean');
  assertNothingLeft([text, ...elements.map((element) => element.label)], vault, origin);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unexpected error';
}
