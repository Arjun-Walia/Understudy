import { ageOn, OLDEST_AGE, parseBirthDate, type CalendarDate } from '../documents/documents';
import type { Kind } from '../types';
import { TOKEN_SHAPE } from '../vault/kinds';
import type { TokenVault, VaultEntry } from '../vault/vault';
import { z } from '../zod';
import type { LeakBudget } from './budget';
import { compareNames } from './names';

const token = z.string().regex(new RegExp(`^${TOKEN_SHAPE}$`));

/** Everything that can be asked about a value without seeing it. There is nothing else. */
export const questionSchema = z.discriminatedUnion('name', [
  z.object({ name: z.literal('same_name'), a: token, b: token }),
  z.object({ name: z.literal('same_birth_date'), a: token, b: token }),
  z.object({ name: z.literal('age_at_least'), a: token, years: z.number().int().min(1).max(OLDEST_AGE) }),
]);

export const checkResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), answer: z.enum(['yes', 'no', 'unsure']) }),
  z.object({ ok: z.literal(false), reason: z.enum(['not_a_document_value', 'limit_reached', 'error']) }),
]);

export type Question = z.infer<typeof questionSchema>;
export type CheckResult = z.infer<typeof checkResultSchema>;
type Answer = 'yes' | 'no' | 'unsure';

export interface CheckContext {
  vault: TokenVault;
  budget: LeakBudget;
  /** Site the question is asked on. Documents of other sites do not exist for it. */
  origin: string;
  today: Date;
}

interface Rule {
  kind: Kind;
  /** How many different answers there are, which is what the question costs. */
  outcomes: number;
  compute(values: readonly string[], today: Date): Answer;
}

/** Answers a question about documents, if its operands are allowed and the budget has room. */
export function answerQuestion(question: Question, { vault, budget, origin, today }: CheckContext): CheckResult {
  const rule = ruleFor(question);
  const operands = tokensOf(question);
  const entries = operands.map((operand) => documentValue(vault, operand, rule.kind, origin));
  const values = entries.flatMap((entry) => (entry ? [entry.value] : []));
  const isDistinct = new Set(entries.map((entry) => entry?.document)).size === operands.length;
  if (values.length !== operands.length || !isDistinct) return { ok: false, reason: 'not_a_document_value' };

  const key = keyOf(question);
  const decision = budget.decide(key, rule.kind, rule.outcomes);
  if (decision === 'refused') return { ok: false, reason: 'limit_reached' };
  if (decision !== 'ask') return known(decision.known);
  try {
    const answer = rule.compute(values, today);
    budget.settle(key, answer);
    return { ok: true, answer };
  } catch {
    return { ok: false, reason: 'error' };
  }
}

/** Kind and cost of a question, for the ledger and the meter. */
export function costOf(question: Question): { kind: Kind; outcomes: number } {
  const { kind, outcomes } = ruleFor(question);
  return { kind, outcomes };
}

export function tokensOf(question: Question): string[] {
  return question.name === 'age_at_least' ? [question.a] : [question.a, question.b];
}

function ruleFor(question: Question): Rule {
  switch (question.name) {
    case 'same_name':
      return { kind: 'PERSON', outcomes: 3, compute: ([a = '', b = '']) => compareNames(a, b) };
    case 'same_birth_date':
      return {
        kind: 'BIRTH_DATE',
        outcomes: 2,
        compute: ([a = '', b = ''], today) => yesNo(sameDay(dateOf(a, today), dateOf(b, today))),
      };
    case 'age_at_least':
      return {
        kind: 'BIRTH_DATE',
        outcomes: 2,
        compute: ([a = ''], today) => yesNo(ageOn(dateOf(a, today), today) >= question.years),
      };
  }
}

/**
 * Values of documents only. A value shown by a page was chosen by the page, and comparing a secret with
 * a chosen value is a guess.
 */
function documentValue(vault: TokenVault, operand: string, kind: Kind, origin: string): VaultEntry | undefined {
  const entry = vault.resolve(operand);
  const isUsable = entry?.document !== undefined && entry.kind === kind && entry.origin === origin;
  return isUsable ? entry : undefined;
}

/** Operands in a fixed order: asking the other way round is the same question. */
function keyOf(question: Question): string {
  const years = question.name === 'age_at_least' ? question.years : null;
  return JSON.stringify([question.name, ...tokensOf(question).toSorted(), years]);
}

function known(answer: string | null): CheckResult {
  const parsed = checkResultSchema.safeParse({ ok: true, answer });
  return parsed.success ? parsed.data : { ok: false, reason: 'error' };
}

function dateOf(value: string, today: Date): CalendarDate {
  const date = parseBirthDate(value, today);
  if (!date) throw new Error('Unreadable date');
  return date;
}

function sameDay(a: CalendarDate, b: CalendarDate): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day;
}

function yesNo(isTrue: boolean): Answer {
  return isTrue ? 'yes' : 'no';
}
