import { detectText, type LedgerEvent, type Msg } from '@understudy/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, type RouterDeps, type Sender } from './router';

const EXTENSION = 'chrome-extension://abc';
const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';
const AADHAAR = '2341 2341 2346';

const panel: Sender = { id: 'abc', origin: EXTENSION, url: `${EXTENSION}/sidepanel.html` };
const content = (origin: string, tabId = 1): Sender => ({ id: 'abc', origin, url: `${origin}/kyc`, tabId });

let deps: RouterDeps;
let stored: { state: unknown; payloads: unknown };
let broadcasts: Msg[];
let tabReply: (msg: Msg, tabId: number) => Promise<unknown>;

beforeEach(() => {
  stored = { state: undefined, payloads: undefined };
  broadcasts = [];
  tabReply = async () => ({ type: 'act_result', result: { ok: true } });
  let counter = 0;
  deps = {
    extensionId: 'abc',
    extensionOrigin: EXTENSION,
    load: async () => stored,
    save: async (state) => void (stored = { ...stored, state: JSON.parse(JSON.stringify(state)) }),
    savePayloads: async (payloads) => void (stored = { ...stored, payloads: JSON.parse(JSON.stringify(payloads)) }),
    allowlist: async () => [],
    sendToTab: vi.fn(async (tabId, msg) => tabReply(msg, tabId)),
    activeTab: async () => ({ id: 1, url: `${BANK}/kyc` }),
    tab: async (id) => ({ id, url: `${BANK}/kyc` }),
    settled: vi.fn(async () => undefined),
    broadcast: (msg) => void broadcasts.push(msg),
    send: vi.fn(async () => ({ status: 200, body: '{"ok":1}' })),
    endpoint: async (provider) => ({ url: `https://${provider}.test/v1`, headers: { 'x-api-key': 'k' } }),
    now: () => 1000,
    newId: () => `id${counter++}`,
  };
});

const router = () => createRouter(deps);
const ledger = (): LedgerEvent[] => broadcasts.flatMap((m) => (m.type === 'ledger' ? [m.event] : []));
const kinds = () => ledger().map((e) => e.kind);
const segment = (text: string) => ({ text, spans: detectText(text, 'dom') });
const tokenize = (text: string): Msg => ({ type: 'tokenize', segments: [segment(text)] });

describe('message validation', () => {
  it.each([
    ['an unknown type', { type: 'steal' }],
    ['garbage', 'hello'],
  ])('drops %s and records it without echoing the content', async (_name, raw) => {
    expect(await router().handle(raw, panel)).toBeUndefined();
    expect(ledger()).toMatchObject([{ kind: 'dropped', detail: { reason: 'invalid' } }]);
    expect(JSON.stringify(ledger())).not.toContain('steal');
  });

  it('drops messages from another extension', async () => {
    expect(await router().handle({ type: 'state_request' }, { ...panel, id: 'other' })).toBeUndefined();
    expect(kinds()).toEqual(['dropped']);
  });

  it.each<[string, Msg]>([
    ['grant itself consent', { type: 'consent', token: '[[PASSWORD_1]]', origin: BANK }],
    ['call the model', { type: 'llm_fetch', provider: 'anthropic', body: '{}' }],
    ['read the ledger', { type: 'state_request' }],
    ['observe a tab', { type: 'observe', tabId: 2 }],
    ['act on a tab', { type: 'act', tabId: 2, action: { type: 'click', id: 'e1' } }],
    ['forge a refusal', { type: 'ledger', event: { id: 'x', ts: 1, kind: 'refused', detail: {} } }],
  ])('does not let a content script %s', async (_name, msg) => {
    expect(await router().handle(msg, content(BANK))).toBeUndefined();
    expect(ledger()).toMatchObject([{ kind: 'dropped', detail: { reason: 'forbidden', type: msg.type } }]);
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.sendToTab).not.toHaveBeenCalled();
  });

  it('does not let a web page in the panel URL impersonate the panel', async () => {
    const fake: Sender = { id: 'abc', origin: EVIL, url: `${EVIL}/${EXTENSION}/sidepanel.html`, tabId: 3 };
    expect(await router().handle({ type: 'state_request' }, fake)).toBeUndefined();
  });

  it('drops tokenize and rehydrate from a sender with no origin', async () => {
    const r = router();
    expect(await r.handle(tokenize(AADHAAR), { id: 'abc', tabId: 1 })).toBeUndefined();
    expect(await r.handle({ type: 'rehydrate', text: '[[AADHAAR_1]]' }, { id: 'abc', tabId: 1 })).toBeUndefined();
  });

  it('keeps only known detection fields and stamps the real origin', async () => {
    await router().handle(
      {
        type: 'ledger',
        event: { id: 'x', ts: 1, kind: 'detected', detail: { kind: 'PAN', confidence: 0.99, origin: EVIL, value: 'ABCPE1234F' } },
      },
      content(BANK),
    );
    expect(ledger()[0]).toMatchObject({ kind: 'detected', detail: { kind: 'PAN', confidence: 0.99, origin: BANK } });
    expect(JSON.stringify(ledger())).not.toContain('ABCPE1234F');
  });
});

describe('tokenize', () => {
  it('returns tokens, logs each new one, and stores the vault before replying', async () => {
    const reply = await router().handle(tokenize(`A ${AADHAAR}`), content(BANK));
    expect(reply).toEqual({ type: 'tokenize_result', texts: ['A [[AADHAAR_1]]'], verified: true });
    expect(ledger()).toMatchObject([
      { kind: 'tokenized', detail: { kind: 'AADHAAR', token: '[[AADHAAR_1]]', origin: BANK } },
    ]);
    expect(JSON.stringify(stored)).toContain(AADHAAR);
    expect(JSON.stringify(broadcasts)).not.toContain('2341');
  });

  it('does not reply until the vault is stored, so a suspended worker cannot lose a token', async () => {
    let isStored = false;
    deps.save = async () => {
      await new Promise((done) => setTimeout(done, 20));
      isStored = true;
    };
    await router().handle(tokenize(AADHAAR), content(BANK));
    expect(isStored).toBe(true);
  });

  it('logs a repeated value only once', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    await r.handle(tokenize(AADHAAR), content(BANK));
    expect(kinds()).toEqual(['tokenized']);
  });

  it('catches what the sender missed: no spans, split lines, echoed passwords', async () => {
    const r = router();
    await r.handle(
      { type: 'tokenize', segments: [{ text: 'hunter2!', spans: [{ kind: 'PASSWORD', source: 'dom', confidence: 1, start: 0, end: 8 }] }] },
      content(BANK),
    );
    const reply = await r.handle(
      { type: 'tokenize', segments: [{ text: '2341\n2341\n2346', spans: [] }, { text: 'you typed hunter2!', spans: [] }] },
      content(BANK),
    );
    expect(reply).toMatchObject({ texts: ['[[AADHAAR_1]]', 'you typed [[PASSWORD_1]]'], verified: true });
  });

  it('does not let a token name act as an Aadhaar keyword for a nearby order number', async () => {
    const reply = await router().handle(tokenize(`${AADHAAR} order 234123412347`), content(BANK));
    expect(reply).toMatchObject({ texts: ['[[AADHAAR_1]] order 234123412347'] });
  });

  it('answers unverified with no text when a span is malformed', async () => {
    const reply = await router().handle(
      { type: 'tokenize', segments: [{ text: 'ab', spans: [{ kind: 'PAN', source: 'dom', confidence: 1, start: 0, end: 50 }] }] },
      content(BANK),
    );
    expect(reply).toEqual({ type: 'tokenize_result', texts: [], verified: false });
    expect(kinds()).toContain('leak_blocked');
  });

  it('binds text typed in the panel to the origin of the tab it is about', async () => {
    const r = router();
    const reply = await r.handle({ ...tokenize(`use ${AADHAAR}`), tabId: 1 } as Msg, panel);
    expect(reply).toMatchObject({ texts: ['use [[AADHAAR_1]]'] });
    expect(ledger()[0]).toMatchObject({ detail: { origin: BANK } });
  });

  it('survives a worker restart', async () => {
    await router().handle(tokenize(AADHAAR), content(BANK));
    const reply = await router().handle(tokenize('9999 9999 0019'), content(BANK));
    expect(reply).toMatchObject({ texts: ['[[AADHAAR_2]]'] });
  });

  it('refuses to run on a corrupt vault instead of starting an empty one', async () => {
    stored = { ...stored, state: { vault: { entries: 'bad' } } };
    await expect(router().handle(tokenize(AADHAAR), content(BANK))).rejects.toThrow(/vault snapshot/i);
  });
});

describe('act and rehydrate', () => {
  const typeToken = (text: string, tabId = 1): Msg => ({ type: 'act', tabId, action: { type: 'type', id: 'e1', text } });

  /** Plays the content script: asks for the value while the act is in flight. */
  const actOn = async (r: ReturnType<typeof router>, origin: string, text: string, ask = text) => {
    let answer: Msg | undefined;
    tabReply = async (_msg, tabId) => {
      answer = await r.handle({ type: 'rehydrate', text: ask, fits: true }, content(origin, tabId));
      const result =
        answer?.type !== 'rehydrate_result'
          ? { ok: false, reason: 'error' }
          : answer.ok
            ? { ok: true }
            : { ok: false, reason: answer.reason, token: answer.token };
      return { type: 'act_result', result };
    };
    const reply = await r.handle(typeToken(text), panel);
    return { answer, reply };
  };

  it('gives the value back on the capture origin and logs it without the value', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    const { answer, reply } = await actOn(r, BANK, '[[AADHAAR_1]]');
    expect(answer).toEqual({ type: 'rehydrate_result', ok: true, text: AADHAAR });
    expect(reply).toEqual({ type: 'act_result', result: { ok: true } });
    expect(ledger().at(-1)).toMatchObject({ kind: 'rehydrated', detail: { tokens: ['[[AADHAAR_1]]'], origin: BANK } });
    expect(JSON.stringify(broadcasts)).not.toContain('2341');
  });

  it('refuses another origin, taking the origin from the browser and not the message', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    const { answer, reply } = await actOn(r, EVIL, '[[AADHAAR_1]]');
    expect(answer).toEqual({ type: 'rehydrate_result', ok: false, reason: 'origin_mismatch', token: '[[AADHAAR_1]]' });
    expect(reply).toMatchObject({ result: { ok: false, reason: 'origin_mismatch', token: '[[AADHAAR_1]]' } });
    expect(ledger().at(-1)).toMatchObject({ kind: 'refused', detail: { reason: 'origin_mismatch', origin: EVIL } });
  });

  it('honours the allowlist', async () => {
    deps.allowlist = async () => [EVIL];
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    expect((await actOn(r, EVIL, '[[AADHAAR_1]]')).answer).toMatchObject({ ok: true });
  });

  it('never reveals a value when no action is in flight', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    expect(await r.handle({ type: 'rehydrate', text: '[[AADHAAR_1]]' }, content(BANK))).toBeUndefined();
    expect(ledger().at(-1)).toMatchObject({ kind: 'dropped', detail: { reason: 'no_action_in_flight' } });
  });

  it('never reveals a token other than the one the agent asked to type', async () => {
    const r = router();
    await r.handle(tokenize(`${AADHAAR} ABCPE1234F`), content(BANK));
    expect((await actOn(r, BANK, '[[AADHAAR_1]]', '[[PAN_1]]')).answer).toBeUndefined();
  });

  it('closes the window once the action has finished, even after an error', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    tabReply = async () => {
      throw new Error('tab closed');
    };
    expect(await r.handle(typeToken('[[AADHAAR_1]]'), panel)).toMatchObject({ result: { ok: false, reason: 'error' } });
    expect(await r.handle({ type: 'rehydrate', text: '[[AADHAAR_1]]' }, content(BANK))).toBeUndefined();
  });

  it('asks for a click before the first password use, then allows it', async () => {
    const r = router();
    await r.handle(
      { type: 'tokenize', segments: [{ text: 'hunter2!', spans: [{ kind: 'PASSWORD', source: 'dom', confidence: 1, start: 0, end: 8 }] }] },
      content(BANK),
    );
    expect((await actOn(r, BANK, '[[PASSWORD_1]]')).reply).toMatchObject({ result: { reason: 'needs_consent' } });
    await r.handle({ type: 'consent', token: '[[PASSWORD_1]]', origin: BANK }, panel);
    expect((await actOn(r, BANK, '[[PASSWORD_1]]')).answer).toMatchObject({ ok: true, text: 'hunter2!' });
  });

  it('answers only once the page has settled, so the next observation cannot read the old page', async () => {
    let isSettled = false;
    vi.mocked(deps.settled).mockImplementation(async () => {
      await new Promise((done) => setTimeout(done, 20));
      isSettled = true;
    });
    const action = { type: 'navigate', url: `${EVIL}/` } as const;
    await router().handle({ type: 'act', tabId: 1, action }, panel);
    expect(isSettled).toBe(true);
    expect(deps.settled).toHaveBeenCalledWith({ id: 1, url: `${BANK}/kyc` }, action);
  });

  it('reports the result even if the page never settles', async () => {
    vi.mocked(deps.settled).mockRejectedValue(new Error('tab closed'));
    expect(await router().handle(typeToken('hi'), panel)).toEqual({ type: 'act_result', result: { ok: true } });
  });

  it('turns a malformed reply into an error result', async () => {
    tabReply = async () => ({ type: 'act_result', result: { ok: true, reason: 'x' }, extra: 1 });
    expect(await router().handle(typeToken('hi'), panel)).toEqual({ type: 'act_result', result: { ok: true } });
    tabReply = async () => 'nonsense';
    expect(await router().handle(typeToken('hi'), panel)).toMatchObject({ result: { ok: false, reason: 'error' } });
  });
});

describe('observe', () => {
  const observation = { text: 'Aadhaar [[AADHAAR_1]]', elements: [], verified: true };

  it('returns a verified observation from the active tab', async () => {
    tabReply = async () => ({ type: 'observe_result', ok: true, observation });
    expect(await router().handle({ type: 'observe' }, panel)).toEqual({
      type: 'observe_result',
      ok: true,
      observation: { ...observation, documents: [] },
    });
    expect(deps.sendToTab).toHaveBeenCalledWith(1, { type: 'observe' });
  });

  it.each([
    ['the content script is missing', async () => Promise.reject(new Error('no receiver'))],
    ['the reply is malformed', async () => ({ type: 'observe_result' })],
    ['the page reports an error', async () => ({ type: 'observe_result', ok: false, error: 'x' })],
    ['the text is unverified', async () => ({ type: 'observe_result', ok: true, observation: { ...observation, verified: false } })],
    [
      'the text still holds an ID',
      async () => ({ type: 'observe_result', ok: true, observation: { ...observation, text: AADHAAR } }),
    ],
    [
      'a label still holds an ID',
      async () => ({
        type: 'observe_result',
        ok: true,
        observation: { ...observation, elements: [{ id: 'e1', role: 'textbox', label: 'ABCPE1234F' }] },
      }),
    ],
  ])('fails closed when %s', async (_name, reply) => {
    tabReply = reply;
    const result = await router().handle({ type: 'observe' }, panel);
    expect(result).toMatchObject({ type: 'observe_result', ok: false });
    expect(JSON.stringify(result)).not.toContain('2341');
    expect(kinds()).toEqual(['leak_blocked']);
  });

  it('fails closed when there is no tab', async () => {
    deps.activeTab = async () => undefined;
    expect(await router().handle({ type: 'observe' }, panel)).toMatchObject({ ok: false });
  });
});

describe('llm_fetch', () => {
  const request = (body: string): Msg => ({ type: 'llm_fetch', provider: 'anthropic', body });

  it('records the exact body, then sends it', async () => {
    const body = JSON.stringify({ messages: [{ role: 'user', content: '[[AADHAAR_1]]' }] });
    const r = router();
    vi.mocked(deps.send).mockImplementation(async () => {
      expect(r.payloads()).toHaveLength(1);
      return { status: 200, body: '{}' };
    });
    expect(await r.handle(request(body), panel)).toEqual({ type: 'llm_fetch_result', ok: true, status: 200, body: '{}' });
    expect(deps.send).toHaveBeenCalledWith({ url: 'https://anthropic.test/v1', headers: { 'x-api-key': 'k' } }, body);
    expect(r.payloads()).toEqual([{ ts: 1000, url: 'https://anthropic.test/v1', body }]);
    expect(kinds()).toEqual(['egress']);
  });

  it('blocks a body that contains a raw value: nothing is sent or recorded as sent', async () => {
    const r = router();
    await r.handle(tokenize(AADHAAR), content(BANK));
    const reply = await r.handle(request(JSON.stringify({ content: '234123412346' })), panel);
    expect(reply).toMatchObject({ type: 'llm_fetch_result', ok: false });
    expect(deps.send).not.toHaveBeenCalled();
    expect(r.payloads()).toEqual([]);
    expect(kinds()).toEqual(['tokenized', 'leak_blocked']);
  });

  it('reports a network failure without throwing', async () => {
    vi.mocked(deps.send).mockRejectedValue(new Error('offline'));
    expect(await router().handle(request('{}'), panel)).toEqual({
      type: 'llm_fetch_result',
      ok: false,
      error: 'offline',
    });
  });

  it('reports a missing key as an error', async () => {
    deps.endpoint = async () => Promise.reject(new Error('Add an API key in Settings'));
    expect(await router().handle(request('{}'), panel)).toMatchObject({ ok: false, error: 'Add an API key in Settings' });
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe('state', () => {
  it('replays events and payloads to a newly opened panel, after a restart too', async () => {
    const first = router();
    await first.handle(tokenize(AADHAAR), content(BANK));
    await first.handle({ type: 'llm_fetch', provider: 'anthropic', body: '{}' }, panel);
    const reply = await router().handle({ type: 'state_request' }, panel);
    expect(reply).toMatchObject({
      type: 'state_result',
      events: [{ kind: 'tokenized' }, { kind: 'egress' }],
      payloads: [{ body: '{}' }],
    });
  });

  it('keeps every token when several frames tokenize at the same moment', async () => {
    const r = router();
    await Promise.all([AADHAAR, 'ABCPE1234F', '4242 4242 4242 4242'].map((v) => r.handle(tokenize(v), content(BANK))));
    const revived = router();
    const replies = await Promise.all(
      [AADHAAR, 'ABCPE1234F', '4242 4242 4242 4242'].map((v) => revived.handle(tokenize(v), content(BANK))),
    );
    expect(replies.map((m) => (m?.type === 'tokenize_result' ? m.texts[0] : m))).toEqual([
      '[[AADHAAR_1]]',
      '[[PAN_1]]',
      '[[CARD_1]]',
    ]);
  });
});
