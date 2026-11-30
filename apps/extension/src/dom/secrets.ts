import { KINDS, type Kind } from '@understudy/core';
import { labelOf } from './label';
import type { Field } from './walk';

const AUTOCOMPLETE_KINDS: Record<string, Kind> = {
  'current-password': 'PASSWORD',
  'new-password': 'PASSWORD',
  'cc-number': 'CARD',
  'cc-csc': 'CVV',
  'one-time-code': 'OTP',
};

/**
 * Names that give a secret away when a page sets no autocomplete. Order matters: a card's security
 * code and a one-time password are not login passwords. "PIN code" is an Indian postal code.
 */
const NAME_KINDS: readonly (readonly [RegExp, Kind])[] = [
  [/\b(?:cvv2?|cvc2?|csc|cvn)\b|security code|card verification|verification value/, 'CVV'],
  [/\botp\b|one time|verification code|auth(?:entication)? code|\b[2m]fa\b/, 'OTP'],
  [/\b(?:password|passwd|passcode|passphrase|pwd|mpin)\b|\bpin\b(?! ?code)/, 'PASSWORD'],
];

const TEXT_TYPES = new Set(['', 'text', 'tel', 'number', 'search']);

/** Enough for any real form. A page cannot make the content script hold more than this. */
const MAX_REMEMBERED = 300;

/** Shorter values cannot be looked for in text without hitting everything. */
const MIN_LENGTH = 3;

/** Fields once seen to be sensitive. A show-password toggle must not clear the flag. */
const flagged = new WeakMap<Element, Kind>();

/**
 * The last value of each sensitive field, kept after the field is gone. Some pages reveal a password
 * by swapping the element, and the new one carries no sign of what it holds.
 */
const remembered = new Map<Element, { kind: Kind; value: string }>();

export function flagField(el: Element, kind: string): void {
  const known = KINDS.find((k) => k === kind);
  if (known && !flagged.has(el)) flagged.set(el, known);
}

/** The kind a field is known to hold, from what it says now or said at any earlier time. */
export function sensitiveKind(el: Field): Kind | undefined {
  const kind = flagged.get(el) ?? kindFromAttributes(el) ?? kindFromName(el);
  if (kind) flagField(el, kind);
  return kind;
}

/** Notes the current value of a sensitive field. Replaces the previous one, so typing leaves no prefixes. */
export function remember(el: Field, kind: Kind | undefined = sensitiveKind(el)): void {
  if (!kind || el.value.length < MIN_LENGTH || el.tagName === 'SELECT') return;
  remembered.delete(el);
  remembered.set(el, { kind, value: el.value });
  const [oldest] = remembered.keys();
  if (remembered.size > MAX_REMEMBERED && oldest) remembered.delete(oldest);
}

/** Every secret this document has held, whether or not it is on screen now. */
export function secrets(): { kind: Kind; value: string }[] {
  return [...remembered.values()];
}

function kindFromAttributes(el: Field): Kind | undefined {
  if (el.getAttribute('type')?.trim().toLowerCase() === 'password') return 'PASSWORD';
  const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  return tokens.map((token) => AUTOCOMPLETE_KINDS[token]).find((kind) => kind !== undefined);
}

function kindFromName(el: Field): Kind | undefined {
  if (el.tagName !== 'INPUT' || !TEXT_TYPES.has(el.type)) return undefined;
  const names = [el.name, el.id, el.getAttribute('placeholder'), el.getAttribute('title'), labelOf(el)];
  const words = names.map(toWords).join(' | ');
  return NAME_KINDS.find(([pattern]) => pattern.test(words))?.[1];
}

/** "otpCode" and "user_password" become separate words. */
function toWords(name: string | null): string {
  return (name ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .toLowerCase();
}
