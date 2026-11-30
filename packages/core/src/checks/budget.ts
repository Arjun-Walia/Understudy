import { KINDS, type Kind } from '../types';
import { z } from '../zod';

/** Most people that the answers about one kind of value may tell apart: 4 bits. */
export const LEAK_LIMIT = 16;

/** Only these kinds can be asked about at all. */
export const ASKABLE_KINDS = ['PERSON', 'BIRTH_DATE'] as const satisfies readonly Kind[];

/** How long a list of asked questions may be. Far more than the limit allows, so only tampering reaches it. */
const MAX_ANSWERS = 64;

export type Decision = 'ask' | 'refused' | { known: string | null };

const snapshotSchema = z.object({
  revealed: z.partialRecord(z.enum(KINDS), z.number().int().min(1).max(LEAK_LIMIT)),
  /** In order of asking. A null answer is a question that was paid for and failed. */
  answers: z.array(z.tuple([z.string(), z.string().nullable()])).max(MAX_ANSWERS),
});

export type LeakSnapshot = z.infer<typeof snapshotSchema>;

/**
 * Limits what yes and no can add up to. For every kind it keeps the number of different sequences of
 * answers that were possible so far: 2 after one yes/no question, 4 after two. That product never
 * exceeds the limit, so an attacker cannot tell more people apart than that, however it asks.
 *
 * The budget belongs to the kind and to the session, not to a document: the same birth date on a second
 * card would otherwise be a second budget for the same secret.
 */
export class LeakBudget {
  readonly #revealed = new Map<Kind, number>();
  readonly #answers = new Map<string, string | null>();

  static fromSnapshot(raw: unknown): LeakBudget {
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid leak budget');
    const budget = new LeakBudget();
    for (const kind of KINDS) {
      const value = parsed.data.revealed[kind];
      if (value !== undefined) budget.#revealed.set(kind, value);
    }
    for (const [key, answer] of parsed.data.answers) budget.#answers.set(key, answer);
    return budget;
  }

  snapshot(): LeakSnapshot {
    return { revealed: this.revealed(), answers: [...this.#answers] };
  }

  /** Per kind, how many sequences of answers were possible. Its logarithm is the number of bits. */
  revealed(): Partial<Record<Kind, number>> {
    return Object.fromEntries(this.#revealed);
  }

  /**
   * Decides from earlier questions alone, never from a value: otherwise a refusal would itself be an
   * answer. A question that may be asked is paid for here, before its answer exists.
   */
  decide(key: string, kind: Kind, outcomes: number): Decision {
    const known = this.#answers.get(key);
    if (known !== undefined) return { known };
    if (!ASKABLE_KINDS.some((askable) => askable === kind)) return 'refused';
    const after = (this.#revealed.get(kind) ?? 1) * outcomes;
    if (after > LEAK_LIMIT) return 'refused';
    this.#revealed.set(kind, after);
    this.#answers.set(key, null);
    return 'ask';
  }

  /** Remembers the answer. From now on the question is free, and its answer cannot change. */
  settle(key: string, answer: string): void {
    if (this.#answers.get(key) === null) this.#answers.set(key, answer);
  }
}
