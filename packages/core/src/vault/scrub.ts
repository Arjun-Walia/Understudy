import type { Kind } from '../types';
import { digitsOf, project, SEPARATOR_CLASS } from '../validators/normalize';
import { canonical, LOWERCASE_KINDS, NUMERIC_KINDS, TOKEN_SHAPE, UPPERCASE_KINDS } from './kinds';
import { caseless, escape } from './patterns';
import { datePattern, isDate, namePattern, wordsOf } from './personal';
import type { TokenVault, VaultEntry } from './vault';

/** Shorter values would match ordinary text everywhere. */
const MIN_LENGTH = 3;

/** Text values shorter than this are replaced only as whole words. */
const WHOLE_WORD_BELOW = 6;

/** Numbers this long are never a coincidence, so digits glued to them do not matter. */
const LONG_NUMBER = 10;

/** Kinds whose value can be any word, so a hostile page could choose one to garble other sites. */
const FREE_FORM_KINDS: ReadonlySet<Kind> = new Set(['PASSWORD', 'OTP', 'CVV']);

/** Kinds that detection does not find in text. Away from the sites that hold them, they are ordinary text. */
const PERSONAL_KINDS: ReadonlySet<Kind> = new Set(['PERSON', 'BIRTH_DATE', 'ROLL_NUMBER']);

/** Words and short numbers that mean anything. They are kept from the model by not sending the page at all. */
const ORDINARY_KINDS: ReadonlySet<Kind> = new Set(['GENDER', 'DETAIL']);

const JOINERS = new RegExp(`[${SEPARATOR_CLASS}()]`, 'g');

export interface Scrubber {
  /**
   * Replaces every value that the scrubber's origin holds with its token. Throws when `text` holds a value
   * of another site: replacing it would tell the reader of a list of guesses which one is right.
   */
  (text: string): string;
  /** True when a known value is present. Mints nothing. */
  finds(text: string): boolean;
}

interface Known extends VaultEntry {
  isForeign: boolean;
}

/**
 * Prepares to remove known values from a batch of texts shown on `origin`. Detection works on shape,
 * so this is what stops a page from echoing a password as plain text. Without an origin, only values
 * distinctive enough to be meaningful anywhere are looked for.
 */
export function createScrubber(vault: TokenVault, texts: readonly string[], origin?: string): Scrubber {
  const entries = present(vault, texts, origin);
  const tokens = ownTokens(vault, texts);
  const pattern =
    entries.length === 0
      ? null
      : new RegExp([...tokens.map(escape), ...entries.map((e) => `(${valuePattern(e)})`)].join('|'), 'gu');

  const hits = function* (text: string): Generator<{ entry: Known; start: number; end: number }> {
    if (!pattern) return;
    const projected = project(text);
    for (const match of projected.text.matchAll(pattern)) {
      const entry = entries[match.findIndex((group, i) => i > 0 && group !== undefined) - 1];
      // No entry: the match is one of our own tokens, consumed so that nothing inside it matches.
      if (entry) yield { entry, ...projected.toOriginal(match.index, match.index + match[0].length) };
    }
  };

  const scrub = (text: string): string => {
    const out: string[] = [];
    let last = 0;
    const found = [...hits(text)];
    if (origin !== undefined && found.some(({ entry }) => entry.isForeign)) {
      throw new Error('A private value survived tokenization');
    }
    for (const { entry, start, end } of found) {
      out.push(text.slice(last, start), vault.tokenFor(entry.kind, entry.value, origin ?? entry.origin));
      last = end;
    }
    return out.join('') + text.slice(last);
  };
  return Object.assign(scrub, { finds: (text: string) => !hits(text).next().done });
}

export function scrubKnownValues(text: string, vault: TokenVault, origin: string): string {
  return createScrubber(vault, [text], origin)(text);
}

/** The entries that occur in the batch, longest first. A plain substring test keeps the regex small. */
function present(vault: TokenVault, texts: readonly string[], origin: string | undefined): Known[] {
  const all = project(texts.join('\n')).text;
  const digits = all.replace(JOINERS, '');
  const letters = squash(all);
  const unique = new Map<string, Known>();
  for (const [token, entry] of vault.entries()) {
    const isHeld = origin !== undefined && vault.isHeldBy(token, origin);
    if (!applies(entry, isHeld)) continue;
    const key = canonical(entry.kind, entry.value);
    const id = `${entry.kind}:${key}`;
    const occurs = mayOccur(entry, key, digits, letters);
    if (occurs && (isHeld || !unique.has(id))) unique.set(id, { ...entry, isForeign: !isHeld });
  }
  return [...unique.values()].sort((a, b) => b.value.length - a.value.length);
}

/** A cheap test, so that the pattern holds only what has a chance of matching. */
function mayOccur({ kind, value }: VaultEntry, key: string, digits: string, letters: string): boolean {
  if (isDate(kind, value)) return digits.includes(value.slice(-2));
  if (kind === 'PERSON') return wordsOf(value).some((word) => letters.includes(squash(project(word).text)));
  return NUMERIC_KINDS.has(kind) ? digits.includes(key) : letters.includes(squash(project(key).text));
}

function applies({ kind, value }: VaultEntry, isHeld: boolean): boolean {
  if (value.length < MIN_LENGTH || ORDINARY_KINDS.has(kind)) return false;
  if (isHeld) return true;
  if (PERSONAL_KINDS.has(kind)) return false;
  if (FREE_FORM_KINDS.has(kind)) return isDistinctive(value);
  return !NUMERIC_KINDS.has(kind) || digitsOf(value).length >= LONG_NUMBER;
}

/** Long, and not just a word: unlikely to appear on an unrelated site by chance or by design. */
function isDistinctive(value: string): boolean {
  return value.length >= 8 && /[A-Za-z]/.test(value) && /[^A-Za-z\s]/.test(value);
}

/** Tokens in the batch that this vault minted. Token-shaped text it did not mint is ordinary text. */
function ownTokens(vault: TokenVault, texts: readonly string[]): string[] {
  const found = texts.flatMap((text) => text.match(new RegExp(TOKEN_SHAPE, 'g')) ?? []);
  return [...new Set(found)].filter((token) => vault.resolve(token) !== undefined);
}

function valuePattern({ kind, value }: VaultEntry): string {
  if (isDate(kind, value)) return datePattern(value);
  if (kind === 'PERSON') return namePattern(value);
  if (NUMERIC_KINDS.has(kind)) {
    const digits = canonical(kind, value);
    const body = [...digits].join(`[${SEPARATOR_CLASS}()]{0,3}`);
    return digits.length >= LONG_NUMBER ? body : `(?<![0-9])${body}(?![0-9])`;
  }
  const isCaseless = UPPERCASE_KINDS.has(kind) || LOWERCASE_KINDS.has(kind);
  const projected = project(value).text;
  const body = projected
    .split(/(\s+)/)
    .map((part, i) => (i % 2 === 1 ? '\\s+' : isCaseless ? caseless(part) : escape(part)))
    .join('');
  return projected.length < WHOLE_WORD_BELOW ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
}

function squash(text: string): string {
  return text.replace(/\s+/g, '').toLowerCase();
}
