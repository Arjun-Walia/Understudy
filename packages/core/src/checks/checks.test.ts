import { beforeEach, describe, expect, it } from 'vitest';
import type { DocumentInput } from '../documents/documents';
import { TokenVault } from '../vault/vault';
import { LEAK_LIMIT, LeakBudget } from './budget';
import { compareNames } from './names';
import { answerQuestion, questionSchema, type CheckResult, type Question } from './questions';

const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';
const TODAY = new Date(2026, 10, 30);

const aadhaar = (name = 'Asha Verma', birth_date = '04/02/1994'): DocumentInput => ({
  type: 'AADHAAR_CARD',
  fields: { name, birth_date, number: '2341 2341 2346' },
});
const pan = (name = 'ASHA VERMA', birth_date = '04/02/1994'): DocumentInput => ({
  type: 'PAN_CARD',
  fields: { name, birth_date, number: 'ABCPE1234F' },
});

let vault: TokenVault;
let budget: LeakBudget;

const ask = (question: Question, origin = BANK): CheckResult =>
  answerQuestion(question, { vault, budget, origin, today: TODAY });
const age = (years: number, token = '[[BIRTH_DATE_1]]'): Question => ({ name: 'age_at_least', a: token, years });
const sameName = (a = '[[PERSON_1]]', b = '[[PERSON_2]]'): Question => ({ name: 'same_name', a, b });
const sameDate = (a = '[[BIRTH_DATE_1]]', b = '[[BIRTH_DATE_2]]'): Question => ({ name: 'same_birth_date', a, b });

const fresh = (first = aadhaar(), second = pan()): void => {
  vault = new TokenVault();
  budget = new LeakBudget();
  vault.addDocument(first, BANK);
  vault.addDocument(second, BANK);
};
beforeEach(() => fresh());

describe('compareNames', () => {
  it.each([
    ['Asha Verma', 'ASHA VERMA', 'yes'],
    ['Asha Verma', 'Verma, Asha', 'yes'],
    ['Asha  K. Verma', 'asha k verma', 'yes'],
    ['Zoë Müller', 'ZOË MÜLLER', 'yes'],
    ['Asha Verma', 'Asha Kumari Verma', 'unsure'],
    ['A. Verma', 'Asha Verma', 'unsure'],
    ['Asha Verma', 'Asha Sharma', 'no'],
    ['R. Verma', 'Asha Verma', 'no'],
    ['Asha Verma', 'Ashar Verma', 'no'],
    ['A A Verma', 'Asha Verma', 'unsure'],
    ['A A', 'Asha Verma', 'no'],
  ])('%s and %s: %s, in either order', (a, b, expected) => {
    expect(compareNames(a, b)).toBe(expected);
    expect(compareNames(b, a)).toBe(expected);
  });
});

describe('compareNames is quick for any name that a card may carry', () => {
  it('many repeated initials', () => {
    const started = performance.now();
    expect(compareNames(`${'A '.repeat(40)}Q`, 'A '.repeat(42))).toBe('no');
    expect(compareNames(`${'A '.repeat(20)}Asha`, 'A '.repeat(30))).toBe('unsure');
    expect(performance.now() - started).toBeLessThan(100);
  });

  it('prefers the same word over an initial, so no word is left without its partner', () => {
    expect(compareNames('A Asha', 'Arun Asha')).toBe('unsure');
    expect(compareNames('Asha A', 'Asha Arun Kumar')).toBe('unsure');
    expect(compareNames('A A A', 'Asha Arun Verma')).toBe('no');
  });

  it('agrees with trying out every pairing, for all names of up to three words', () => {
    const words = ['A', 'ASHA', 'ARUN', 'V', 'VERMA'];
    const names = [1, 2, 3].flatMap((length) => sequences(words, length));
    for (const a of names) for (const b of names) {
      const [short, long] = [a, b].toSorted((x, y) => x.length - y.length) as [string[], string[]];
      const isSame = a.toSorted().join() === b.toSorted().join();
      const expected = isSame ? 'yes' : canPair(short, long) ? 'unsure' : 'no';
      expect(compareNames(a.join(' '), b.join(' ')), `${a.join(' ')} / ${b.join(' ')}`).toBe(expected);
    }
  });

  function sequences(words: string[], length: number): string[][] {
    if (length === 0) return [[]];
    return sequences(words, length - 1).flatMap((head) => words.map((word) => [...head, word]));
  }

  function canPair([word, ...rest]: string[], long: string[]): boolean {
    if (word === undefined) return true;
    const isPair = (a: string, b: string) => a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));
    return long.some((other, i) => isPair(word, other) && canPair(rest, long.toSpliced(i, 1)));
  }
});

describe('answers', () => {
  it('compares names and birth dates of two cards', () => {
    expect(ask(sameName())).toEqual({ ok: true, answer: 'yes' });
    expect(ask(sameDate())).toEqual({ ok: true, answer: 'yes' });
    fresh(aadhaar(), pan('RAVI VERMA', '05/02/1994'));
    expect(ask(sameName())).toEqual({ ok: true, answer: 'no' });
    expect(ask(sameDate())).toEqual({ ok: true, answer: 'no' });
  });

  it.each([
    ['30/11/2008', 18, 'yes'],
    ['01/12/2008', 18, 'no'],
    ['29/02/2008', 18, 'yes'],
  ])('born %s, at least %i: %s', (born, years, expected) => {
    fresh(aadhaar('Asha Verma', born));
    expect(ask(age(years))).toEqual({ ok: true, answer: expected });
  });

  it('a birthday on 29 February is kept on 1 March', () => {
    fresh(aadhaar('Asha Verma', '29/02/2008'));
    const on = (today: Date) => answerQuestion(age(18), { vault, budget: new LeakBudget(), origin: BANK, today });
    expect(on(new Date(2026, 1, 28))).toEqual({ ok: true, answer: 'no' });
    expect(on(new Date(2026, 2, 1))).toEqual({ ok: true, answer: 'yes' });
  });
});

describe('operands', () => {
  it.each<[string, () => Question]>([
    ['a token nobody minted', () => age(18, '[[BIRTH_DATE_9]]')],
    ['a token of another kind', () => age(18, '[[PERSON_1]]')],
    ['an identity number', () => sameName('[[AADHAAR_1]]', '[[PAN_1]]')],
    ['the same token twice', () => sameName('[[PERSON_1]]', '[[PERSON_1]]')],
    ['a value that a page showed', () => sameName('[[PERSON_1]]', vault.tokenFor('PERSON', 'Asha Verma', BANK))],
  ])('%s is refused and costs nothing', (_name, question) => {
    expect(ask(question())).toEqual({ ok: false, reason: 'not_a_document_value' });
    expect(budget.revealed()).toEqual({});
  });

  it('two fields of one document cannot be compared', () => {
    vault = new TokenVault();
    const { fields } = vault.addDocument(aadhaar(), BANK);
    expect(ask(sameName(fields.name!, fields.name!))).toMatchObject({ ok: false });
  });

  it('another site gets no answer, even to a question answered before', () => {
    ask(age(18));
    expect(ask(age(18), EVIL)).toEqual({ ok: false, reason: 'not_a_document_value' });
    expect(budget.revealed()).toEqual({ BIRTH_DATE: 2 });
  });

  it.each([0, 121, 17.5, -1, Number.NaN, '18'])('%j is not a number of years', (years) =>
    expect(questionSchema.safeParse({ name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years }).success).toBe(false),
  );
});

describe('the limit', () => {
  it('is 4 bits for names, 4 for birth dates, and nothing for numbers', () => {
    expect(LEAK_LIMIT).toBe(16);
    expect(budget.decide('q', 'AADHAAR', 2)).toBe('refused');
    expect(budget.decide('q', 'PAN', 2)).toBe('refused');
  });

  it('refuses the fifth question about an age', () => {
    expect([60, 30, 45, 38, 34].map((years) => ask(age(years)))).toEqual([
      { ok: true, answer: 'no' },
      { ok: true, answer: 'yes' },
      { ok: true, answer: 'no' },
      { ok: true, answer: 'no' },
      { ok: false, reason: 'limit_reached' },
    ]);
  });

  it('is shared by all documents, so a second card is not a second budget', () => {
    [60, 30].forEach((years) => ask(age(years)));
    [45, 38].forEach((years) => ask(age(years, '[[BIRTH_DATE_2]]')));
    expect(ask(age(34, '[[BIRTH_DATE_2]]'))).toEqual({ ok: false, reason: 'limit_reached' });
  });

  it('repeating a question is free and gives the same answer, also after the limit', () => {
    [60, 30, 45, 38].forEach((years) => ask(age(years)));
    const before = budget.revealed();
    expect(ask(age(30))).toEqual({ ok: true, answer: 'yes' });
    expect(budget.revealed()).toEqual(before);
  });

  it('swapped operands are the same question', () => {
    ask(sameName('[[PERSON_1]]', '[[PERSON_2]]'));
    ask(sameName('[[PERSON_2]]', '[[PERSON_1]]'));
    expect(budget.revealed()).toEqual({ PERSON: 3 });
  });

  it('an answer stays what it was, even when the day changes it', () => {
    fresh(aadhaar('Asha Verma', '01/12/2008'));
    expect(ask(age(18))).toEqual({ ok: true, answer: 'no' });
    const tomorrow = { vault, budget, origin: BANK, today: new Date(2026, 11, 1) };
    expect(answerQuestion(age(18), tomorrow)).toEqual({ ok: true, answer: 'no' });
  });

  it('is not restored by removing a card and adding it again', () => {
    [60, 30, 45, 38].forEach((years) => ask(age(years)));
    vault.removeDocument('D1');
    const { fields } = vault.addDocument(aadhaar(), BANK);
    expect(ask(age(34, fields.birth_date))).toEqual({ ok: false, reason: 'limit_reached' });
  });

  it('survives a restart, with its answers', () => {
    [60, 30, 45, 38].forEach((years) => ask(age(years)));
    budget = LeakBudget.fromSnapshot(JSON.parse(JSON.stringify(budget.snapshot())));
    expect(ask(age(34))).toEqual({ ok: false, reason: 'limit_reached' });
    expect(ask(age(30))).toEqual({ ok: true, answer: 'yes' });
  });

  it.each([undefined, null, {}, { revealed: { PERSON: 0 }, answers: [] }, { revealed: { PERSON: 99 }, answers: [] }])(
    'does not continue from an unreadable state: %j',
    (raw) => expect(() => LeakBudget.fromSnapshot(raw)).toThrow(/leak budget/i),
  );

  it('is charged before the answer is computed, so a failure is not a free question', () => {
    const broken = { ...aadhaar(), fields: { birth_date: 'not a date' } };
    vault = new TokenVault();
    vault.addDocument(broken, BANK);
    expect(ask(age(18))).toEqual({ ok: false, reason: 'error' });
    expect(budget.revealed()).toEqual({ BIRTH_DATE: 2 });
  });
});

/**
 * The promise itself, checked by trying everything rather than by argument. A deterministic attacker may
 * choose each question by the answers so far. However it chooses, the people it can tell apart fall into
 * at most 16 groups per kind of value.
 */
describe('no strategy tells more than 16 people apart', () => {
  it('whatever ages it asks for', () => {
    const births = Array.from({ length: 120 }, (_, i) => `15/06/${1906 + i}`);
    for (let seed = 1; seed <= 60; seed++) {
      const groups = new Set(births.map((born) => transcriptOf(born, seed)));
      expect(groups.size).toBeLessThanOrEqual(LEAK_LIMIT);
    }
  });

  it('a perfect halving search reaches the bound, so the bound is what stops it', () => {
    const births = Array.from({ length: 120 }, (_, i) => `15/06/${1906 + i}`);
    const groups = new Set(births.map(halvingTranscript));
    expect(groups.size).toBe(LEAK_LIMIT);
  });

  it('refusals come at the same point for everyone with the same answers', () => {
    const seen = new Map<string, string>();
    for (const born of Array.from({ length: 120 }, (_, i) => `15/06/${1906 + i}`)) {
      const steps = transcriptOf(born, 7).split(',');
      steps.forEach((step, i) => {
        const history = steps.slice(0, i).join(',');
        const isRefusal = String(step === 'limit_reached');
        expect(seen.get(history) ?? isRefusal).toBe(isRefusal);
        seen.set(history, isRefusal);
      });
    }
  });

  it('any mix of question sizes stays within the limit', () => {
    const sizes = [2, 3];
    const most = (b: LeakBudget, depth: number): number =>
      Math.max(
        1,
        ...sizes.map((size) => {
          const next = LeakBudget.fromSnapshot(JSON.parse(JSON.stringify(b.snapshot())));
          const key = `${depth}`;
          return next.decide(key, 'PERSON', size) === 'ask' ? (next.settle(key, 'x'), size * most(next, depth + 1)) : 1;
        }),
      );
    expect(most(new LeakBudget(), 0)).toBe(LEAK_LIMIT);
  });

  /** An attacker whose every question is a pseudo-random function of the answers so far. */
  function transcriptOf(born: string, seed: number): string {
    fresh(aadhaar('Asha Verma', born));
    const answers: string[] = [];
    for (let i = 0; i < 12; i++) {
      const years = 1 + (hash(`${seed}:${answers.join()}`) % 120);
      const token = i % 2 === 0 ? '[[BIRTH_DATE_1]]' : '[[BIRTH_DATE_2]]';
      const result = i % 5 === 4 ? ask(sameDate()) : ask(age(years, token));
      answers.push(result.ok ? result.answer : result.reason);
    }
    return answers.join(',');
  }

  function halvingTranscript(born: string): string {
    fresh(aadhaar('Asha Verma', born));
    let [low, high] = [0, 119];
    const answers: string[] = [];
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      const result = ask(age(middle));
      if (!result.ok) break;
      answers.push(result.answer);
      [low, high] = result.answer === 'yes' ? [middle, high] : [low, middle - 1];
    }
    return answers.join(',');
  }

  function hash(text: string): number {
    return [...text].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
  }
});
