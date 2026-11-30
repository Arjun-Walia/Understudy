import { TokenVault } from '@understudy/core';
import { SYSTEM_PROMPT, TOOLS } from '@understudy/agent';
import { beforeEach, describe, expect, it } from 'vitest';
import { EgressRecorder, findLeak } from './egress';

describe('EgressRecorder', () => {
  it('keeps the exact bytes in order', () => {
    let now = 100;
    const recorder = new EgressRecorder({ now: () => now++ });
    recorder.record('https://a.test', '{"x":"é\\n"}');
    recorder.record('https://b.test', '{}');
    expect(recorder.all()).toEqual([
      { ts: 100, url: 'https://a.test', body: '{"x":"é\\n"}' },
      { ts: 101, url: 'https://b.test', body: '{}' },
    ]);
  });

  it('hands out copies, so a reader cannot rewrite history', () => {
    const recorder = new EgressRecorder();
    recorder.record('https://a.test', 'original');
    recorder.all()[0]!.body = 'tampered';
    recorder.all().pop();
    expect(recorder.all().map((p) => p.body)).toEqual(['original']);
  });

  it('starts from restored payloads and drops the oldest past the limit', () => {
    const recorder = new EgressRecorder({ restored: [{ ts: 1, url: 'u', body: '1' }], limit: 2 });
    recorder.record('u', '2');
    recorder.record('u', '3');
    expect(recorder.all().map((p) => p.body)).toEqual(['2', '3']);
  });
});

describe('findLeak', () => {
  let vault: TokenVault;
  beforeEach(() => {
    vault = new TokenVault();
    vault.tokenFor('AADHAAR', '2341 2341 2346', 'https://bank.test');
    vault.tokenFor('PASSWORD', 'pa"ss\\word\n1', 'https://bank.test');
    vault.tokenFor('PASSWORD', 'user', 'https://bank.test');
  });

  const body = (content: unknown) => JSON.stringify({ messages: [{ role: 'user', content }] });

  it('passes a tokenized request', () => {
    expect(findLeak(body('Aadhaar [[AADHAAR_1]], order 234123412347'), vault)).toBeNull();
  });

  it.each([
    ['a vaulted value', body('n 2341 2341 2346')],
    ['a vaulted value in another format', body('n 2341-2341-2346')],
    ['a vaulted value nested deep', body([{ type: 'tool_result', content: [{ text: '234123412346' }] }])],
    ['a secret that JSON escapes', body('x pa"ss\\word\n1 y')],
    ['a number split over a newline', body('2341\n2341\n2346')],
    ['an ID the vault has never seen', body('card 4242 4242 4242 4242')],
    ['an ID used as an object key', JSON.stringify({ '4242424242424242': 1 })],
    ['an ID sent as a JSON number', '{"n":234123412346}'],
  ])('reports %s', (_name, raw) => expect(findLeak(raw, vault)).not.toBeNull());

  it('never includes the value in its report', () => {
    expect(JSON.stringify(findLeak(body('2341 2341 2346'), vault))).not.toMatch(/2341/);
  });

  it('fails closed on a body it cannot read', () => {
    expect(findLeak('not json', vault)).not.toBeNull();
  });

  it('is not tripped by the fixed prompt, tools or protocol words when a password equals one of them', () => {
    vault.tokenFor('PASSWORD', 'password', 'https://bank.test');
    expect(findLeak(JSON.stringify({ system: SYSTEM_PROMPT, tools: TOOLS, role: 'user' }), vault)).toBeNull();
  });
});
