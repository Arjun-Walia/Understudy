import type { Kind } from '../types';
import { project, SEPARATOR_CLASS } from '../validators/normalize';
import { caseless, escape } from './patterns';

/** How a site that was given a name or a birth date may write it back. */

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
] as const;

/** Parts of a name shorter than this are also words, letters and abbreviations. */
const MIN_NAME_PART = 3;

const BETWEEN = `[${SEPARATOR_CLASS},]{1,3}`;

export function isDate(kind: Kind, value: string): boolean {
  return kind === 'BIRTH_DATE' && /^\d{2}\/\d{2}\/\d{4}$/.test(value);
}

/** A stored date is DD/MM/YYYY. Sites also write the year or the month first, or the month as a word. */
export function datePattern(value: string): string {
  const [day = '', month = '', year = ''] = value.split('/');
  const name = MONTHS[Number(month) - 1] ?? '';
  const d = `${optionalZero(day)}(?:${['st', 'nd', 'rd', 'th'].map(caseless).join('|')})?`;
  const word = `(?:${caseless(name)}|${caseless(name.slice(0, 3))})`;
  const orders = [
    [optionalZero(day), optionalZero(month), year],
    [optionalZero(month), optionalZero(day), year],
    [year, optionalZero(month), optionalZero(day)],
    [d, word, year],
    [word, d, year],
    [year, word, d],
  ];
  return `(?<![0-9A-Za-z])(?:${orders.map((order) => order.join(BETWEEN)).join('|')})(?![0-9])`;
}

/** The whole name, or any part of it long enough not to be an ordinary abbreviation. */
export function namePattern(value: string): string {
  const full = project(value).text.trim().split(/\s+/).map(caseless).join('\\s+');
  const parts = wordsOf(value).map((word) => caseless(project(word).text));
  return `(?<![\\p{L}\\p{N}])(?:${[full, ...parts].join('|')})(?![\\p{L}\\p{N}])`;
}

/** Parts of a name that are looked for on their own. A short name is only looked for whole. */
export function wordsOf(value: string): string[] {
  const parts = value.match(/[\p{L}\p{M}]+/gu)?.filter((word) => word.length >= MIN_NAME_PART) ?? [];
  return parts.length > 0 ? parts : [value];
}

function optionalZero(part: string): string {
  return escape(part).replace(/^0/, '0?');
}
