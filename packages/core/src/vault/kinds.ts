import type { Kind } from '../types';
import { digitsOf } from '../validators/normalize';

export const TOKEN_SHAPE = String.raw`\[\[[A-Z_]+_[0-9]+\]\]`;

export const NUMERIC_KINDS: ReadonlySet<Kind> = new Set(['AADHAAR', 'AADHAAR_VID', 'CARD', 'PHONE', 'ACCOUNT']);
export const UPPERCASE_KINDS: ReadonlySet<Kind> = new Set(['PAN', 'IFSC', 'PERSON', 'ROLL_NUMBER']);
export const LOWERCASE_KINDS: ReadonlySet<Kind> = new Set(['EMAIL', 'UPI']);

const NATIONAL_PHONE_LENGTH = 10;

/** The spelling-independent form of a value: two captures that agree on it are the same value. */
export function canonical(kind: Kind, value: string): string {
  if (kind === 'PHONE') return digitsOf(value).slice(-NATIONAL_PHONE_LENGTH);
  if (NUMERIC_KINDS.has(kind)) return digitsOf(value);
  if (UPPERCASE_KINDS.has(kind)) return value.toUpperCase();
  if (LOWERCASE_KINDS.has(kind)) return value.toLowerCase();
  return value;
}
