import { genderOf, MONTHS, plain, wordsIn } from '../documents/words';
import type { Kind } from '../types';
import { project } from '../validators/normalize';
import type { Part } from './plan';

export interface Option {
  text: string;
  value: string;
}

/**
 * The place of the one option that means `value`, or -1. Runs on this device: the model never learns what
 * there is to choose from, nor what was chosen. Two candidates count as none.
 */
export function pickOption(kind: Kind, part: Part, value: string, options: readonly Option[]): number {
  const means = meaningOf(kind, part, value);
  const byText = indices(options, ({ text }) => means(text));
  if (byText.length > 0) return byText.length === 1 ? byText[0]! : -1;
  // Values are codes more often than words: a month's value may count from zero. Only then, and only if unique.
  const byValue = indices(options, ({ value: code }) => means(code));
  return byValue.length === 1 ? byValue[0]! : -1;
}

function meaningOf(kind: Kind, part: Part, value: string): (text: string) => boolean {
  if (kind === 'GENDER') return (text) => genderOf(text) === value;
  if (kind === 'BIRTH_DATE' && part === 'month') return (text) => monthOf(text) === Number(value);
  if (kind === 'BIRTH_DATE' && part !== 'full') return (text) => numberOf(text) === Number(value);
  return (text) => plain(text) === plain(value);
}

function monthOf(text: string): number | null {
  const words = wordsIn(text);
  const named = MONTHS.findIndex((names) => names.some((name) => words.includes(plain(name))));
  return named >= 0 ? named + 1 : numberOf(text);
}

/** The number a text consists of, in any script's digits. */
function numberOf(text: string): number | null {
  const digits = project(text).text.trim();
  return /^\d{1,4}$/.test(digits) ? Number(digits) : null;
}

function indices(options: readonly Option[], matches: (option: Option) => boolean): number[] {
  return options.flatMap((option, i) => (matches(option) ? [i] : []));
}
