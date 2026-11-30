import type { CheckResult, LedgerEvent, Observation, Question } from '@understudy/core';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMsg, LlmClient, LlmReply } from './llm';
import { runAgent } from './loop';
import { TOOLS } from './tools';

const observation: Observation = {
  text: 'A page',
  elements: [],
  verified: true,
  documents: [
    { id: 'D1', type: 'AADHAAR_CARD', fields: { name: '[[PERSON_1]]', birth_date: '[[BIRTH_DATE_1]]', number: '[[AADHAAR_1]]' } },
    { id: 'D2', type: 'PAN_CARD', fields: { name: '[[PERSON_2]]' } },
  ],
};
const call = (name: string, input: unknown): LlmReply => ({ text: '', toolCalls: [{ id: 'c1', name, input }], stop: 'tools' });
const done = call('done', { summary: 'finished' });

async function run(reply: LlmReply, check: (q: Question) => Promise<CheckResult>, seen = observation) {
  const requests: ChatMsg[][] = [];
  const replies = [reply, done];
  const llm: LlmClient = {
    complete: async ({ messages }) => {
      requests.push(structuredClone([...messages]));
      return replies[requests.length - 1]!;
    },
  };
  const act = vi.fn(async () => ({ ok: true }) as const);
  const events: LedgerEvent[] = [];
  for await (const e of runAgent('check them', { llm, observe: async () => seen, act, check, maxSteps: 4 })) events.push(e);
  const last = requests[1]?.at(-1);
  return { first: requests[0]?.[0], result: last?.role === 'tool' ? last.results[0] : undefined, events, act };
}

const yes = async (): Promise<CheckResult> => ({ ok: true, answer: 'yes' });

describe('documents', () => {
  it('are listed before the page and outside it, as tokens', async () => {
    const { first } = await run(done, yes);
    const text = first?.role === 'user' ? first.text : '';
    const list = text.slice(0, text.indexOf('<page>'));
    expect(list).toContain('D1 AADHAAR_CARD name [[PERSON_1]] birth_date [[BIRTH_DATE_1]] number [[AADHAAR_1]]');
    expect(list).toContain('D2 PAN_CARD name [[PERSON_2]]');
  });

  it('are not mentioned when there are none', async () => {
    const { first } = await run(done, yes, { ...observation, documents: [] });
    expect(first?.role === 'user' && first.text).not.toContain('Documents');
  });
});

describe('questions', () => {
  it('are offered as tools, and no other comparison is', () => {
    expect(TOOLS.map(({ name }) => name)).toEqual([
      'click', 'type', 'scroll', 'navigate', 'same_name', 'same_birth_date', 'age_at_least', 'done',
    ]);
  });

  it('go to the checker, and the model gets the answer only', async () => {
    const check = vi.fn(yes);
    const { result, events, act } = await run(call('age_at_least', { a: '[[BIRTH_DATE_1]]', years: 18 }), check);
    expect(check).toHaveBeenCalledWith({ name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years: 18 });
    expect(result).toMatchObject({ content: 'yes', isError: false });
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'checked',
        detail: { step: 1, question: 'age_at_least', tokens: ['[[BIRTH_DATE_1]]'], years: 18, answer: 'yes' },
      }),
    );
    expect(act).not.toHaveBeenCalled();
  });

  it('that are refused tell the model why', async () => {
    const { result, events } = await run(call('same_name', { a: '[[PERSON_1]]', b: '[[PERSON_2]]' }), async () => ({
      ok: false,
      reason: 'limit_reached',
    }));
    expect(result).toMatchObject({ content: 'Failed: limit_reached', isError: true });
    expect(events).toContainEqual(expect.objectContaining({ kind: 'check_refused' }));
  });

  it.each([
    ['a value instead of a token', 'age_at_least', { a: '04/02/1994', years: 18 }],
    ['no years', 'age_at_least', { a: '[[BIRTH_DATE_1]]' }],
    ['another question hidden in the input', 'same_name', { name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years: 18 }],
  ])('with %s never reach the checker', async (_name, name, input) => {
    const check = vi.fn(yes);
    const { result } = await run(call(name, input), check);
    expect(check).not.toHaveBeenCalled();
    expect(result).toMatchObject({ content: `Invalid call to ${name}`, isError: true });
  });

  it('that crash the checker count as failed', async () => {
    const { result } = await run(call('age_at_least', { a: '[[BIRTH_DATE_1]]', years: 18 }), async () => {
      throw new Error('gone');
    });
    expect(result).toMatchObject({ content: 'Failed: error', isError: true });
  });
});
