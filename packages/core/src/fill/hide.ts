import type { Kind } from '../types';
import { project, SEPARATOR_CLASS } from '../validators/normalize';
import { caseless } from '../vault/patterns';
import { datePattern, isDate, namePattern } from '../vault/personal';
import type { TokenVault } from '../vault/vault';

const HIDDEN = '[hidden]';

/** Words of a form, not of a person: hiding "Female" would hide half of a question about gender. */
const ORDINARY: ReadonlySet<Kind> = new Set(['GENDER']);

/** Years stand on forms of their own accord, and a label without its year asks for something else. */
const YEAR = /^\d{4}$/;

/**
 * Removes the values of this site's documents from the questions of a form, so that a form that greets
 * its user by name does not tell the model who that is. Unlike everywhere else this happens before a value
 * was typed there: the reader of the result can answer with tokens only.
 */
export function hideDocumentValues(texts: readonly string[], vault: TokenVault, origin: string): string[] {
  const patterns = vault.entries().flatMap(([, { kind, value, origin: owner, document }]) => {
    const isRelevant = document !== undefined && owner === origin && !ORDINARY.has(kind);
    return !isRelevant || (kind === 'DETAIL' && YEAR.test(value)) ? [] : [patternOf(kind, value)];
  });
  if (patterns.length === 0) return [...texts];
  const pattern = new RegExp(patterns.join('|'), 'gu');
  return texts.map((text) => replaceVisible(text, pattern));
}

function patternOf(kind: Kind, value: string): string {
  if (isDate(kind, value)) return datePattern(value);
  if (kind === 'PERSON') return namePattern(value);
  // However it is spaced and whatever the case: a form may write a number in its own way.
  const body = [...project(value).text.replace(/\s/g, '')].map(caseless).join(`[${SEPARATOR_CLASS}]{0,3}`);
  return `(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`;
}

function replaceVisible(text: string, pattern: RegExp): string {
  const projected = project(text);
  const out: string[] = [];
  let last = 0;
  for (const match of projected.text.matchAll(pattern)) {
    const { start, end } = projected.toOriginal(match.index, match.index + match[0].length);
    out.push(text.slice(last, start), HIDDEN);
    last = end;
  }
  return out.join('') + text.slice(last);
}
