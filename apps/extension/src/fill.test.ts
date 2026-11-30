import type { LedgerEvent, Msg, MsgOf } from '@understudy/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, type Router, type RouterDeps, type Sender } from './router';

const EXTENSION = 'chrome-extension://abc';
const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';

const panel: Sender = { id: 'abc', origin: EXTENSION, url: `${EXTENSION}/sidepanel.html` };
const content = (origin: string, tabId = 1): Sender => ({ id: 'abc', origin, url: `${origin}/form`, tabId });

let deps: RouterDeps;
let saved: { state: unknown; payloads: unknown };
let events: LedgerEvent[];
let url: string;
let router: Router;
/** Plays the content script. */
let page: (msg: Msg) => Promise<unknown>;

beforeEach(async () => {
  saved = { state: undefined, payloads: undefined };
  events = [];
  url = `${BANK}/form`;
  page = async () => undefined;
  let counter = 0;
  deps = {
    extensionId: 'abc',
    extensionOrigin: EXTENSION,
    load: async () => saved,
    save: vi.fn(async (state) => void (saved = { ...saved, state: JSON.parse(JSON.stringify(state)) })),
    savePayloads: async () => undefined,
    allowlist: async () => [],
    sendToTab: vi.fn(async (_tab, msg) => page(msg)),
    activeTab: async () => ({ id: 1, url }),
    tab: async (id) => ({ id, url }),
    settled: async () => undefined,
    broadcast: (msg) => void (msg.type === 'ledger' && events.push(msg.event)),
    send: vi.fn(async () => ({ status: 200, body: '{}' })),
    endpoint: async () => ({ url: 'https://model.test', headers: {} }),
    now: () => new Date(2026, 10, 30).getTime(),
    newId: () => `id${counter++}`,
  };
  router = createRouter(deps);
  const fields = { name: 'Asha Verma', birth_date: '04/02/1994', gender: 'Female', number: '2341 2341 2346' };
  await router.handle({ type: 'document_add', tabId: 1, origin: BANK, document: { type: 'AADHAAR_CARD', fields } }, panel);
});

const ask = async <T extends Msg['type']>(msg: unknown, type: T): Promise<MsgOf<T>> => {
  const reply = await router.handle(msg, panel);
  expect(reply?.type).toBe(type);
  return reply as MsgOf<T>;
};

describe('reading a form', () => {
  const read = () => ask({ type: 'form_read', tabId: 1 }, 'form_result');
  const box = (label: string, id = 'p-1') => ({ id, type: 'text', label });
  const shows = (boxes: unknown, extra = {}) => {
    page = async () => ({ type: 'form_result', ok: true, boxes, documents: [], ...extra });
  };

  it('gives the panel the labels, and the documents of this site', async () => {
    shows([box('आधार संख्या')]);
    expect(await read()).toEqual({
      type: 'form_result',
      ok: true,
      boxes: [box('आधार संख्या')],
      documents: [
        {
          id: 'D1',
          type: 'AADHAAR_CARD',
          fields: { name: '[[PERSON_1]]', birth_date: '[[BIRTH_DATE_1]]', gender: '[[GENDER_1]]', number: '[[AADHAAR_1]]' },
        },
      ],
    });
  });

  it('hides the names and dates of the documents from the labels', async () => {
    shows([box('Asha Verma, enter your PAN'), box('Born 4 Feb 1994?', 'p-2')]);
    expect(await read()).toMatchObject({ boxes: [{ label: '[hidden], enter your PAN' }, { label: 'Born [hidden]?' }] });
  });

  it('cuts a long label only after it is clean, so no half of a value is left over', async () => {
    const filler = 'x '.repeat(145);
    shows([box(`${filler}Asha Verma and more`)]);
    const reply = await read();
    const [first] = reply.ok ? reply.boxes : [];
    expect(first!.label.length).toBeLessThanOrEqual(300);
    expect(first!.label).not.toMatch(/Ash|Ver/);
  });

  it('says that a page could not be read without calling it a leak', async () => {
    page = async () => Promise.reject(new Error('no content script'));
    await read();
    expect(events.at(-1)).toMatchObject({ kind: 'dropped' });
  });

  it('keeps no list of documents that a page made up', async () => {
    shows([box('Name')], { documents: [{ id: 'D9', type: 'PAN_CARD', fields: { number: '[[PAN_9]]' } }] });
    expect((await read()) as unknown).toMatchObject({ documents: [{ id: 'D1' }] });
  });

  it.each([
    ['a label with an ID in it', [box('PAN AAAPL1234C')]],
    ['a label with an ID the detector cannot see alone', [box('7234123412346')]],
    ['a label that is far too long', [box('x'.repeat(5_000))]],
    ['too many boxes', Array.from({ length: 81 }, (_, i) => box('x', `p-${i}`))],
    ['something that is not a form', 'x'],
  ])('fails closed on %s', async (_name, boxes) => {
    shows(boxes);
    expect(await read()).toMatchObject({ ok: false });
  });

  it('fails closed when the page does not answer', async () => {
    page = async () => Promise.reject(new Error('gone'));
    expect(await read()).toMatchObject({ ok: false, reason: 'unreadable' });
  });

  it('passes on why a form is not filled', async () => {
    page = async () => ({ type: 'form_result', ok: false, reason: 'foreign_form' });
    expect(await read()).toEqual({ type: 'form_result', ok: false, reason: 'foreign_form' });
  });

  it('has no documents on another site', async () => {
    url = `${EVIL}/form`;
    shows([box('Name')]);
    expect(await read()).toMatchObject({ documents: [] });
  });

  it('does not answer when the tab moved to another site while it was read', async () => {
    page = async () => {
      url = `${EVIL}/form`;
      return { type: 'form_result', ok: true, boxes: [box('Name')], documents: [] };
    };
    expect(await read()).toMatchObject({ ok: false });
  });
});

describe('filling a box', () => {
  const pair = (token: string, part = 'full') => ({ box: 'p-1', token, part });
  const fill = (p: unknown, confirmed = false) => ask({ type: 'fill_box', tabId: 1, pair: p, confirmed }, 'fill_box_result');

  /** A content script that asks for the value as it should, and reports what it got. */
  let got: unknown;
  const honest = (fits: boolean, origin = BANK, change: Partial<MsgOf<'rehydrate'>> = {}): void => {
    page = async (msg) => {
      if (msg.type !== 'fill_box') return undefined;
      const request = { type: 'rehydrate', text: msg.pair.token, part: msg.pair.part, fits, ...change };
      got = await router.handle(request, content(origin));
      return { type: 'fill_box_result', result: 'filled' };
    };
  };
  beforeEach(() => void (got = undefined));

  it.each([
    ['[[PERSON_1]]', 'full', 'Asha Verma'],
    ['[[PERSON_1]]', 'last_name', 'Verma'],
    ['[[BIRTH_DATE_1]]', 'month', '02'],
    ['[[GENDER_1]]', 'full', 'Female'],
  ])('releases %s, %s', async (token, part, text) => {
    honest(true);
    expect(await fill(pair(token, part))).toEqual({ type: 'fill_box_result', result: 'filled' });
    expect(got).toEqual({ type: 'rehydrate_result', ok: true, text });
  });

  it('puts no value into the ledger', async () => {
    honest(true);
    await fill(pair('[[PERSON_1]]', 'last_name'));
    expect(events.at(-1)).toMatchObject({ kind: 'rehydrated', detail: { tokens: ['[[PERSON_1]]'] } });
    expect(JSON.stringify(events)).not.toMatch(/Asha|Verma|1994|2341/);
  });

  it.each([
    ['a token nobody minted', pair('[[PAN_9]]')],
    ['a part that the value does not have', pair('[[AADHAAR_1]]', 'year')],
    ['a part that this value lacks', pair('[[GENDER_1]]', 'first_name')],
  ])('refuses %s before the page hears of it', async (_name, p) => {
    expect(await fill(p)).toMatchObject({ result: 'refused' });
    expect(deps.sendToTab).not.toHaveBeenCalled();
  });

  it('refuses a token that a page showed: Fill types documents only', async () => {
    const spans = [{ kind: 'PERSON', source: 'dom', confidence: 1, start: 0, end: 4 }];
    await router.handle({ type: 'tokenize', segments: [{ text: 'Ravi', spans }] }, content(BANK));
    expect(await fill(pair('[[PERSON_2]]'))).toMatchObject({ result: 'refused' });
  });

  it('refuses on another site', async () => {
    url = `${EVIL}/form`;
    expect(await fill(pair('[[PERSON_1]]'))).toMatchObject({ result: 'refused' });
    expect(deps.sendToTab).not.toHaveBeenCalled();
  });

  describe('the lock', () => {
    it('keeps an identity number out of a box that does not ask for it', async () => {
      honest(false);
      await fill(pair('[[AADHAAR_1]]'));
      expect(got).toEqual({ type: 'rehydrate_result', ok: false, reason: 'wrong_field', token: '[[AADHAAR_1]]' });
      expect(events.at(-1)).toMatchObject({ kind: 'refused', detail: { reason: 'wrong_field' } });
    });

    it('holds when the page says nothing about the box', async () => {
      honest(true, BANK, { fits: undefined });
      await fill(pair('[[AADHAAR_1]]'));
      expect(got).toMatchObject({ ok: false, reason: 'wrong_field' });
    });

    it('opens for the one box the user pointed at', async () => {
      honest(false);
      await fill(pair('[[AADHAAR_1]]'), true);
      expect(got).toEqual({ type: 'rehydrate_result', ok: true, text: '2341 2341 2346' });
      await fill(pair('[[AADHAAR_1]]'));
      expect(got).toMatchObject({ ok: false, reason: 'wrong_field' });
    });

    it('also holds for what the agent types', async () => {
      page = async (msg) => {
        if (msg.type !== 'act' || msg.action.type !== 'type') return undefined;
        got = await router.handle({ type: 'rehydrate', text: msg.action.text, fits: false }, content(BANK));
        return { type: 'act_result', result: { ok: false, reason: 'wrong_field', token: '[[AADHAAR_1]]' } };
      };
      const action = { type: 'type', id: 'p-1', text: 'Her number is [[AADHAAR_1]]' };
      expect(await router.handle({ type: 'act', tabId: 1, action }, panel)).toMatchObject({ result: { reason: 'wrong_field' } });
      expect(got).toMatchObject({ ok: false, reason: 'wrong_field' });
    });
  });

  it.each<[string, Partial<MsgOf<'rehydrate'>>]>([
    ['more than it was told to type', { text: '[[PERSON_1]] [[AADHAAR_1]]' }],
    ['another token', { text: '[[AADHAAR_1]]' }],
    ['another part', { part: 'full' }],
    ['no part', { part: undefined }],
  ])('a content script that asks for %s gets nothing', async (_name, change) => {
    honest(true, BANK, change);
    await fill(pair('[[PERSON_1]]', 'last_name'));
    expect(got).toBeUndefined();
  });

  it('gives nothing to another site, to another tab, or afterwards', async () => {
    honest(true, EVIL);
    await fill(pair('[[PERSON_1]]'));
    expect(got).toMatchObject({ ok: false, reason: 'origin_mismatch' });
    const request = { type: 'rehydrate', text: '[[PERSON_1]]', part: 'full', fits: true };
    page = async () => {
      got = await router.handle(request, content(BANK, 2));
      return { type: 'fill_box_result', result: 'filled' };
    };
    await fill(pair('[[PERSON_1]]'));
    expect(got).toBeUndefined();
    expect(await router.handle(request, content(BANK))).toBeUndefined();
  });

  it('one tab does one thing at a time, so nothing can take the place of what is in flight', async () => {
    const order: string[] = [];
    page = async (msg) => {
      if (msg.type !== 'fill_box') return undefined;
      const { token, part } = msg.pair;
      order.push(`start ${token}`);
      await new Promise((done) => setTimeout(done, 20));
      got = await router.handle({ type: 'rehydrate', text: token, part, fits: true }, content(BANK));
      order.push(`end ${token} ${(got as { ok?: boolean })?.ok}`);
      return { type: 'fill_box_result', result: 'filled' };
    };
    await Promise.all([fill(pair('[[PERSON_1]]')), fill(pair('[[GENDER_1]]')), fill(pair('[[AADHAAR_1]]'), true)]);
    expect(order).toEqual([
      'start [[PERSON_1]]', 'end [[PERSON_1]] true', 'start [[GENDER_1]]', 'end [[GENDER_1]] true',
      'start [[AADHAAR_1]]', 'end [[AADHAAR_1]] true',
    ]);
  });

  it('a page that fails does not block the next box', async () => {
    page = async () => Promise.reject(new Error('gone'));
    const first = fill(pair('[[PERSON_1]]'));
    honest(true);
    expect(await first).toBeDefined();
    expect(await fill(pair('[[GENDER_1]]'))).toMatchObject({ result: 'filled' });
  });

  it('is an error when the page does not answer, and the window closes', async () => {
    page = async () => Promise.reject(new Error('gone'));
    expect(await fill(pair('[[PERSON_1]]'))).toMatchObject({ result: 'error' });
    expect(await router.handle({ type: 'rehydrate', text: '[[PERSON_1]]', part: 'full' }, content(BANK))).toBeUndefined();
  });

  it.each<[string, Msg]>([
    ['read a form', { type: 'form_read', tabId: 1 }],
    ['fill a box', { type: 'fill_box', tabId: 1, pair: { box: 'p', token: '[[PERSON_1]]', part: 'full' }, confirmed: true }],
  ])('a content script may not %s', async (_name, msg) => {
    expect(await router.handle(msg, content(BANK))).toBeUndefined();
    expect(events.at(-1)).toMatchObject({ kind: 'dropped', detail: { reason: 'forbidden' } });
  });
});
