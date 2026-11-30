import type { Kind } from '../types';
import { TOKEN_SHAPE } from '../vault/kinds';
import { z } from '../zod';

export const PARTS = ['full', 'first_name', 'last_name', 'day', 'month', 'year'] as const;
export type Part = (typeof PARTS)[number];

/** All that a model can say about a form: which token belongs in which box. There is no room for text. */
export const pairSchema = z.object({
  box: z.string().min(1).max(200),
  token: z.string().regex(new RegExp(`^${TOKEN_SHAPE}$`)),
  part: z.enum(PARTS),
});

export type Pair = z.infer<typeof pairSchema>;

/** More boxes than a form has. What a model sends beyond this is not looked at. */
export const MAX_BOXES = 80;

/** Keeps what is possible of a model's plan, in the order of the form. Everything else is dropped. */
export function acceptPairs(raw: unknown, boxes: readonly string[], tokens: readonly string[]): Pair[] {
  const pairs = (Array.isArray(raw) ? raw.slice(0, MAX_BOXES * 2) : []).flatMap((entry): Pair[] => {
    const { data } = pairSchema.safeParse(entry);
    return data && tokens.includes(data.token) && hasPart(kindOfToken(data.token), data.part) ? [data] : [];
  });
  return boxes.flatMap((box) => {
    const matches = pairs.filter((pair) => pair.box === box);
    // Two tokens for one box: at least one is wrong, and nothing says which.
    return matches.length === 1 ? matches : [];
  });
}

/** The part of a value that a box asks for, or null when the value has no such part. */
export function partOf(kind: Kind, value: string, part: Part): string | null {
  if (!hasPart(kind, part)) return null;
  if (part === 'full') return value;
  if (kind === 'PERSON') {
    const words = value.split(/\s+/);
    if (part === 'last_name') return words.length > 1 ? words.at(-1)! : null;
    return words.slice(0, Math.max(1, words.length - 1)).join(' ');
  }
  const [day, month, year] = value.split('/');
  return { day, month, year }[part as 'day' | 'month' | 'year'] ?? null;
}

/** Only names and dates have parts. Four digits of an identity number would be a way to leak it in pieces. */
export function hasPart(kind: string, part: Part): boolean {
  if (part === 'full') return true;
  if (kind === 'PERSON') return part === 'first_name' || part === 'last_name';
  return kind === 'BIRTH_DATE' && (part === 'day' || part === 'month' || part === 'year');
}

function kindOfToken(token: string): string {
  return /^\[\[([A-Z_]+)_\d+\]\]$/.exec(token)?.[1] ?? '';
}
