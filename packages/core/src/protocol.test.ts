import { describe, expect, it } from 'vitest';
import { parseMsg, parseMsgResult, type Msg } from './protocol';

const event = { id: 'e1', ts: 1, kind: 'detected', detail: { origin: 'https://bank.test' } };
const observation = { text: 'hi', elements: [{ id: 'e1', role: 'textbox', label: 'PAN' }], verified: true };

const valid: Msg[] = [
  { type: 'observe' },
  { type: 'observe', tabId: 7 },
  { type: 'observe_result', ok: true, observation },
  { type: 'observe_result', ok: false, error: 'no content script' },
  { type: 'act', action: { type: 'click', id: 'e1' } },
  { type: 'act', tabId: 7, action: { type: 'type', id: 'e1', text: '[[PAN_1]]' } },
  { type: 'act', action: { type: 'scroll', dy: -200 } },
  { type: 'act', action: { type: 'navigate', url: 'https://bank.test/kyc' } },
  { type: 'act_result', result: { ok: true } },
  { type: 'act_result', result: { ok: false, reason: 'origin_mismatch', token: '[[PAN_1]]' } },
  { type: 'ledger', event: event as never },
  { type: 'document_add', tabId: 1, origin: 'https://bank.test', document: { type: 'PAN_CARD', fields: { name: 'Asha Verma' } } },
  { type: 'document_result', ok: true, id: 'D1' },
  { type: 'document_result', ok: false, problems: ['name'] },
  { type: 'document_remove', id: 'D1' },
  { type: 'check', tabId: 1, question: { name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years: 18 } },
  { type: 'check_result', result: { ok: true, answer: 'yes' } },
  { type: 'form_read', tabId: 1 },
  { type: 'form_result', ok: true, boxes: [{ id: 'x-1', type: 'text', label: 'Name' }], documents: [] },
  { type: 'form_result', ok: false, reason: 'foreign_form' },
  { type: 'fill_box', tabId: 1, pair: { box: 'x-1', token: '[[PERSON_1]]', part: 'full' }, confirmed: false },
  { type: 'fill_box_result', result: 'needs_click' },
  {
    type: 'tokenize',
    segments: [{ text: 'abc', spans: [{ kind: 'PAN', source: 'dom', confidence: 1, start: 0, end: 3 }] }],
  },
  { type: 'tokenize_result', texts: ['[[PAN_1]]'], verified: true },
  { type: 'rehydrate', text: '[[PAN_1]]' },
  { type: 'rehydrate_result', ok: true, text: 'ABCPE1234F' },
  { type: 'rehydrate_result', ok: false, reason: 'needs_consent', token: '[[PASSWORD_1]]' },
  { type: 'consent', token: '[[PASSWORD_1]]', origin: 'https://bank.test' },
  { type: 'llm_fetch', provider: 'anthropic', body: '{}' },
  { type: 'llm_fetch_result', ok: true, status: 200, body: '{}' },
  { type: 'llm_fetch_result', ok: false, error: 'blocked' },
  { type: 'state_request' },
  { type: 'state_result', events: [event as never], documents: [],
    revealed: { BIRTH_DATE: 2 },
    payloads: [{ ts: 1, url: 'https://x.test', body: '{}' }] },
  { type: 'overlay', on: true },
];

describe('parseMsg', () => {
  it.each(valid.map((m) => [m.type, m] as const))('accepts a valid %s message', (_type, msg) => {
    expect(parseMsg(msg)).toEqual(msg);
  });

  it.each([
    ['an unknown type', { type: 'steal', value: 1 }],
    ['no type', { action: { type: 'click', id: 'e1' } }],
    ['null', null],
    ['a string', 'observe'],
    ['an array', [{ type: 'observe' }]],
    ['an unknown action', { type: 'act', action: { type: 'eval', code: '1' } }],
    ['a script URL', { type: 'act', action: { type: 'navigate', url: 'javascript:alert(1)' } }],
    ['a data URL', { type: 'act', action: { type: 'navigate', url: 'data:text/html,x' } }],
    ['a relative URL', { type: 'act', action: { type: 'navigate', url: '/x' } }],
    ['a non-finite scroll', { type: 'act', action: { type: 'scroll', dy: Infinity } }],
    ['an unknown kind', { type: 'tokenize', segments: [{ text: 'a', spans: [{ kind: 'X', source: 'dom', confidence: 1 }] }] }],
    ['confidence above 1', { type: 'tokenize', segments: [{ text: 'a', spans: [{ kind: 'PAN', source: 'dom', confidence: 2 }] }] }],
    ['a negative offset', { type: 'tokenize', segments: [{ text: 'a', spans: [{ kind: 'PAN', source: 'dom', confidence: 1, start: -1, end: 1 }] }] }],
    ['an unknown provider', { type: 'llm_fetch', provider: 'evil', body: '{}' }],
    ['a malformed consent token', { type: 'consent', token: 'PASSWORD_1', origin: 'https://bank.test' }],
    ['a success refusal reason mix', { type: 'act_result', result: { ok: false } }],
  ])('returns null for %s', (_name, raw) => expect(parseMsg(raw)).toBeNull());

  it('strips unexpected fields at every level', () => {
    expect(
      parseMsg({ type: 'act', secret: 'x', action: { type: 'click', id: 'e1', raw: 'x' } }),
    ).toEqual({ type: 'act', action: { type: 'click', id: 'e1' } });
  });

  it('drops a value smuggled onto a span', () => {
    const parsed = parseMsg({
      type: 'tokenize',
      segments: [{ text: 'a', spans: [{ kind: 'PAN', source: 'dom', confidence: 1, value: 'ABCPE1234F' }] }],
    });
    expect(JSON.stringify(parsed)).not.toContain('ABCPE1234F');
  });

  it('never throws on hostile getters', () => {
    const hostile = Object.defineProperty({}, 'type', {
      enumerable: true,
      get() {
        throw new Error('boom');
      },
    });
    expect(parseMsg(hostile)).toBeNull();
  });
});

describe('parseMsgResult', () => {
  it('returns the reply when the type matches', () => {
    expect(parseMsgResult({ type: 'act_result', result: { ok: true } }, 'act_result').result).toEqual({ ok: true });
  });

  it.each([undefined, null, { type: 'observe' }, { type: 'act_result' }])('throws on %j', (raw) =>
    expect(() => parseMsgResult(raw, 'act_result')).toThrow(/act_result/));
});
