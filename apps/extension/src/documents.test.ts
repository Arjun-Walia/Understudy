import { detectText, parseMsg, type LedgerEvent, type Msg, type MsgOf, type Question } from '@understudy/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, type Router, type RouterDeps, type Sender } from './router';

const EXTENSION = 'chrome-extension://abc';
const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';
const NAME = 'Asha Verma';
const BORN = '04/02/1994';
const NUMBER = '2341 2341 2346';

const panel: Sender = { id: 'abc', origin: EXTENSION, url: `${EXTENSION}/sidepanel.html` };
const content = (origin: string, tabId = 1): Sender => ({ id: 'abc', origin, url: `${origin}/kyc`, tabId });

let deps: RouterDeps;
let saved: { state: unknown; payloads: unknown };
let events: LedgerEvent[];
let url: string;
let tabReply: (msg: Msg) => Promise<unknown>;
let router: Router;

const page = { text: 'A form', elements: [], verified: true };

beforeEach(() => {
  saved = { state: undefined, payloads: undefined };
  events = [];
  url = `${BANK}/kyc`;
  tabReply = async () => ({ type: 'observe_result', ok: true, observation: page });
  let counter = 0;
  deps = {
    extensionId: 'abc',
    extensionOrigin: EXTENSION,
    load: async () => saved,
    save: vi.fn(async (state) => void (saved = { ...saved, state: JSON.parse(JSON.stringify(state)) })),
    savePayloads: async () => undefined,
    allowlist: async () => [],
    sendToTab: async (_tab, msg) => tabReply(msg),
    activeTab: async () => ({ id: 1, url }),
    tab: async (id) => ({ id, url }),
    settled: async () => undefined,
    broadcast: (msg) => void (msg.type === 'ledger' && events.push(msg.event)),
    send: vi.fn(async () => ({ status: 200, body: '{}' })),
    endpoint: async (provider) => ({ url: `https://${provider}.test/v1`, headers: {} }),
    now: () => new Date(2026, 10, 30).getTime(),
    newId: () => `id${counter++}`,
  };
  router = createRouter(deps);
});

const ask = async <T extends Msg['type']>(msg: unknown, type: T, sender = panel): Promise<MsgOf<T>> => {
  const reply = await router.handle(msg, sender);
  expect(reply?.type).toBe(type);
  return reply as MsgOf<T>;
};
const add = (fields: Record<string, string> = { name: NAME, birth_date: BORN, number: NUMBER }, type = 'AADHAAR_CARD') =>
  ask({ type: 'document_add', tabId: 1, origin: BANK, document: { type, fields } }, 'document_result');
const addBoth = async (): Promise<void> => {
  await add();
  await add({ name: 'ASHA VERMA', birth_date: BORN, number: 'ABCPE1234F' }, 'PAN_CARD');
};
const check = async (question: Question) => (await ask({ type: 'check', tabId: 1, question }, 'check_result')).result;
const age = (years: number): Question => ({ name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years });
const observe = () => ask({ type: 'observe', tabId: 1 }, 'observe_result');

describe('adding a document', () => {
  it('gives the agent tokens, and no value or text of the card', async () => {
    expect(await add()).toEqual({ type: 'document_result', ok: true, id: 'D1' });
    const reply = await observe();
    expect(reply).toMatchObject({
      observation: {
        documents: [
          {
            id: 'D1',
            type: 'AADHAAR_CARD',
            fields: { name: '[[PERSON_1]]', birth_date: '[[BIRTH_DATE_1]]', number: '[[AADHAAR_1]]' },
          },
        ],
      },
    });
    for (const value of [NAME, BORN, '2341']) expect(JSON.stringify(reply)).not.toContain(value);
  });

  it('is checked again by the worker, and names the bad fields without their values', async () => {
    expect(await add({ name: 'Asha [[PAN_1]]', birth_date: '31/02/1994', number: NUMBER })).toEqual({
      type: 'document_result',
      ok: false,
      problems: ['name', 'birth_date'],
    });
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
  });

  it.each([
    ['an unknown field', { type: 'PAN_CARD', fields: { address: 'x' } }],
    ['an unknown type', { type: 'PASSPORT', fields: { name: NAME } }],
    ['a very long field', { type: 'PAN_CARD', fields: { name: 'x'.repeat(300) } }],
  ])('drops %s', async (_name, document) => {
    expect(await router.handle({ type: 'document_add', tabId: 1, origin: BANK, document }, panel)).toBeUndefined();
  });

  it('puts no value into the ledger, the stored events or a broadcast', async () => {
    await add();
    await check(age(18));
    const stored = saved.state as { events: unknown };
    for (const value of [NAME, BORN, '2341']) {
      expect(JSON.stringify(events) + JSON.stringify(stored.events)).not.toContain(value);
    }
  });

  it('reports failure when it cannot be stored', async () => {
    deps.save = vi.fn(async () => Promise.reject(new Error('full')));
    expect(await add()).toEqual({ type: 'document_result', ok: false, problems: [] });
    // Nor is it kept in memory: the user was told that it was not added.
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
  });

  it('is for one site: another site gets neither the list nor answers', async () => {
    await add();
    url = `${EVIL}/kyc`;
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
    expect(await check(age(18))).toEqual({ ok: false, reason: 'not_a_document_value' });
  });

  it('is not added to the site a tab moved to while the user was pressing Add', async () => {
    url = `${EVIL}/kyc`;
    expect(await add()).toEqual({ type: 'document_result', ok: false, problems: [] });
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
  });

  it('says so when it could not be removed', async () => {
    await add();
    deps.save = vi.fn(async () => Promise.reject(new Error('full')));
    expect(await router.handle({ type: 'document_remove', id: 'D1' }, panel)).toMatchObject({ ok: false });
  });

  it('a page cannot list documents of its own', async () => {
    const forged = [{ id: 'D9', type: 'PAN_CARD', fields: { name: '[[PERSON_9]]' } }];
    tabReply = async () => ({ type: 'observe_result', ok: true, observation: { ...page, documents: forged } });
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
  });

  it('survives a restart of the worker, and can be removed', async () => {
    await add();
    router = createRouter(deps);
    expect(await observe()).toMatchObject({ observation: { documents: [{ id: 'D1' }] } });
    await router.handle({ type: 'document_remove', id: 'D1' }, panel);
    expect(await observe()).toMatchObject({ observation: { documents: [] } });
    expect(JSON.stringify(saved.state)).not.toContain(NAME);
  });
});

describe('who may use it', () => {
  it.each<[string, unknown]>([
    ['add a document', { type: 'document_add', tabId: 1, origin: BANK, document: { type: 'PAN_CARD', fields: { name: NAME } } }],
    ['remove one', { type: 'document_remove', id: 'D1' }],
    ['ask a question', { type: 'check', tabId: 1, question: age(18) }],
  ])('a content script may not %s', async (_name, msg) => {
    await add();
    expect(await router.handle(msg, content(BANK))).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ kind: 'dropped', detail: { reason: 'forbidden' } });
    expect((await observe()) as unknown).toMatchObject({ observation: { documents: [{ id: 'D1' }] } });
  });

  it.each([
    { name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years: 0 },
    { name: 'age_at_least', a: NAME, years: 18 },
    { name: 'greater_than', a: '[[AADHAAR_1]]', value: 5 },
  ])('a question that is not one of the three is dropped: %j', (question) => {
    expect(parseMsg({ type: 'check', tabId: 1, question })).toBeNull();
  });
});

describe('asking', () => {
  beforeEach(addBoth);

  it('answers and records the question, its cost and the tokens', async () => {
    expect(await check({ name: 'same_name', a: '[[PERSON_1]]', b: '[[PERSON_2]]' })).toEqual({ ok: true, answer: 'yes' });
    expect(events.at(-1)).toMatchObject({
      kind: 'checked',
      detail: { question: 'same_name', tokens: ['[[PERSON_1]]', '[[PERSON_2]]'], kind: 'PERSON', revealed: 3 },
    });
  });

  it('refuses at the limit and says so', async () => {
    for (const years of [60, 30, 45, 38]) expect(await check(age(years))).toMatchObject({ ok: true });
    expect(await check(age(34))).toEqual({ ok: false, reason: 'limit_reached' });
    expect(events.at(-1)).toMatchObject({ kind: 'check_refused', detail: { reason: 'limit_reached' } });
  });

  it('keeps the limit over a restart of the worker', async () => {
    for (const years of [60, 30, 45, 38]) await check(age(years));
    router = createRouter(deps);
    expect(await check(age(34))).toEqual({ ok: false, reason: 'limit_reached' });
  });

  it('gives no answer that it could not record first', async () => {
    deps.save = vi.fn(async () => Promise.reject(new Error('full')));
    expect(await check(age(18))).toEqual({ ok: false, reason: 'error' });
  });

  it('does not start with a new budget when the stored one is unreadable', async () => {
    await check(age(18));
    const { leaks: _, ...rest } = saved.state as Record<string, unknown>;
    saved = { ...saved, state: rest };
    router = createRouter(deps);
    await expect(router.handle({ type: 'check', tabId: 1, question: age(18) }, panel)).rejects.toThrow(/leak budget/i);
  });

  it('reports what was revealed to the panel', async () => {
    await check(age(18));
    expect(await ask({ type: 'state_request' }, 'state_result')).toMatchObject({
      revealed: { BIRTH_DATE: 2 },
      documents: [{ id: 'D1', origin: BANK }, { id: 'D2' }],
    });
  });
});

describe('guessing', () => {
  const tokenize = (text: string, origin: string) =>
    ask({ type: 'tokenize', segments: [{ text, spans: detectText(text, 'dom') }] }, 'tokenize_result', content(origin));

  it('a site that lists candidates of a password learns nothing', async () => {
    await ask(
      { type: 'tokenize', segments: [{ text: 'Tr0ub4dor-three', spans: [{ kind: 'PASSWORD', source: 'dom', confidence: 1, start: 0, end: 15 }] }] },
      'tokenize_result',
      content(BANK),
    );
    expect(await tokenize('Summer-2024x Tr0ub4dor-three Winter-2025y', EVIL)).toEqual({
      type: 'tokenize_result',
      texts: [],
      verified: false,
    });
  });

  it('a value is recognised on a site it was typed on', async () => {
    await add();
    tabReply = async (msg) => {
      if (msg.type !== 'act' || msg.action.type !== 'type') return undefined;
      await router.handle({ type: 'rehydrate', text: msg.action.text }, content(BANK));
      return { type: 'act_result', result: { ok: true } };
    };
    expect(await tokenize(`Hello ${NAME}`, BANK)).toMatchObject({ texts: [`Hello ${NAME}`] });
    await router.handle({ type: 'act', tabId: 1, action: { type: 'type', id: 'e1', text: '[[PERSON_1]]' } }, panel);
    expect(await tokenize(`Hello ${NAME}`, BANK)).toMatchObject({ texts: ['Hello [[PERSON_2]]'] });
  });
});
