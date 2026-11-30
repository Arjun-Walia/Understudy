import type { Kind, Span } from '../types';
import { isValidAadhaar } from '../validators/aadhaar';
import { isValidIFSC } from '../validators/ifsc';
import { luhn } from '../validators/luhn';
import { SEPARATOR_CLASS, stripSeparators, toAsciiDigits } from '../validators/normalize';
import { isValidPAN } from '../validators/pan';
import { isValidUPI } from '../validators/upi';
import { verhoeff } from '../validators/verhoeff';

/** Spans at or above this confidence are replaced; anything lower is only logged. */
export const REDACTION_THRESHOLD = 0.6;

/** Confidence of a 12-digit number whose checksum fails and that has no keyword nearby. */
export const NEAR_MISS_CONFIDENCE = 0.35;

const CHECKSUM = 0.99;
const API_KEY = 0.95;
const FORMAT = 0.9;
const KEYWORD = 0.7;
const DEFAULT_KEYWORD_WINDOW = 40;

/** Up to three separators between digit groups. */
const GAP = `[${SEPARATOR_CLASS}]{0,3}`;

/**
 * Matches `body` at every start that is not preceded by a digit, including starts that overlap an
 * earlier match. A plain global regex would let "1990 2341 2341" swallow the start of an Aadhaar.
 */
const digits = (body: string): RegExp => new RegExp(`(?<![0-9])(?=(${body})(?![0-9]))`, 'g');

const GROUPED_12 = digits(`[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}`);
const GROUPED_16 = digits(`[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}`);
const CARD_SHAPES = [
  GROUPED_16,
  digits('[0-9]{13,19}'),
  digits(`[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{1,3}`),
  digits(`[0-9]{4}${GAP}[0-9]{6}${GAP}[0-9]{4,5}`),
];
const PHONE_SHAPES = [
  ['[6-9][0-9]{4}', '[0-9]{5}'],
  ['[6-9][0-9]{2}', '[0-9]{3}', '[0-9]{4}'],
  ['[6-9][0-9]{3}', '[0-9]{3}', '[0-9]{3}'],
].map(
  (groups) =>
    new RegExp(`(?<![0-9])((?:(?:\\+|00)?91${GAP}|0)?${groups.join(`[${SEPARATOR_CLASS}]{0,2}`)})(?![0-9])`, 'g'),
);

/** First digits of the card networks, so a Luhn-valid timestamp is not taken for a card. */
const CARD_PREFIX = /^(?:4|5[0-8]|2[2-7]|3[04-9]|6|8[12])/;

const PAN_SHAPE = /(?<![A-Za-z0-9])([A-Za-z]{5}[0-9]{4}[A-Za-z])(?![A-Za-z0-9])/g;
const IFSC_SHAPE = /(?<![A-Za-z0-9])([A-Z]{4}0[A-Z0-9]{6})(?![A-Za-z0-9])/g;
const EMAIL_SHAPE = /([A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@(?:[A-Za-z0-9-]{1,63}\.){1,8}[A-Za-z]{2,24})/g;
const UPI_SHAPE = /([A-Za-z0-9][A-Za-z0-9._-]{0,63}@[A-Za-z][A-Za-z0-9]{1,63})(?![A-Za-z0-9]|[.-][A-Za-z0-9])/g;
const API_KEY_SHAPES = [
  /(?<![A-Za-z0-9])(sk-[A-Za-z0-9_-]{20,250})/g,
  /(?<![A-Za-z0-9])((?:sk|rk|pk|rzp)_(?:live|test)_[A-Za-z0-9]{14,250})/g,
  /(?<![A-Za-z0-9])((?:AKIA|ASIA)[A-Z0-9]{16})(?![A-Za-z0-9])/g,
  /(?<![A-Za-z0-9])(gh[pousr]_[A-Za-z0-9]{36,250})/g,
  /(?<![A-Za-z0-9])(github_pat_[A-Za-z0-9_]{22,250})/g,
  /(?<![A-Za-z0-9])(AIza[A-Za-z0-9_-]{35})/g,
  /(?<![A-Za-z0-9])(xox[abeprs]-[A-Za-z0-9-]{10,250})/g,
  /(?<![A-Za-z0-9])(eyJ[A-Za-z0-9_-]{8,4000}\.eyJ[A-Za-z0-9_-]{8,8000}\.[A-Za-z0-9_-]{8,4000})/g,
];

const AADHAAR_KEYWORD = /a{1,2}dha{1,2}r|(?<![a-z])uid(?:ai)?(?![a-z])|आधार/i;

interface Candidate {
  kind: Kind;
  confidence: number;
  start: number;
  end: number;
}

export interface DetectOptions {
  /** How far from a 12-digit number an Aadhaar keyword may be, in characters. */
  keywordWindow?: number;
}

/** Finds identifiers in `text`: one pattern per kind, validated, with overlaps resolved by confidence. */
export function detectText(text: string, source: Span['source'], opts: DetectOptions = {}): Span[] {
  const normalized = toAsciiDigits(text);
  const keywordWindow = opts.keywordWindow ?? DEFAULT_KEYWORD_WINDOW;
  const candidates = [
    ...cards(normalized),
    ...virtualIds(normalized),
    ...aadhaars(normalized, text, keywordWindow),
    ...matches(normalized, PAN_SHAPE, 'PAN', CHECKSUM, (v) => isValidPAN(v.toUpperCase())),
    ...API_KEY_SHAPES.flatMap((shape) => matches(normalized, shape, 'API_KEY', API_KEY)),
    ...matches(normalized, EMAIL_SHAPE, 'EMAIL', FORMAT),
    ...matches(normalized, UPI_SHAPE, 'UPI', FORMAT, isValidUPI),
    ...matches(normalized, IFSC_SHAPE, 'IFSC', FORMAT, isValidIFSC),
    ...PHONE_SHAPES.flatMap((shape) => matches(normalized, shape, 'PHONE', FORMAT)),
  ];
  return resolveOverlaps(candidates, text.length).map(({ kind, confidence, start, end }) => ({
    kind,
    source,
    confidence,
    start,
    end,
  }));
}

function matches(
  text: string,
  shape: RegExp,
  kind: Kind,
  confidence: number,
  isValid: (value: string) => boolean = () => true,
): Candidate[] {
  const found: Candidate[] = [];
  for (const match of text.matchAll(shape)) {
    const value = match[1] ?? '';
    if (!isValid(value)) continue;
    found.push({ kind, confidence, start: match.index, end: match.index + value.length });
  }
  return found;
}

function cards(text: string): Candidate[] {
  const isCard = (value: string) => CARD_PREFIX.test(stripSeparators(value)) && luhn(value);
  return CARD_SHAPES.flatMap((shape) => matches(text, shape, 'CARD', CHECKSUM, isCard));
}

function virtualIds(text: string): Candidate[] {
  return matches(text, GROUPED_16, 'AADHAAR_VID', CHECKSUM, (value) => {
    const id = stripSeparators(value);
    return /^[2-9]/.test(id) && verhoeff(id);
  });
}

function aadhaars(normalized: string, original: string, keywordWindow: number): Candidate[] {
  return matches(normalized, GROUPED_12, 'AADHAAR', CHECKSUM).map((candidate) => {
    if (isValidAadhaar(normalized.slice(candidate.start, candidate.end))) return candidate;
    const before = original.slice(Math.max(0, candidate.start - keywordWindow), candidate.start);
    const after = original.slice(candidate.end, candidate.end + keywordWindow);
    const hasKeyword = AADHAAR_KEYWORD.test(before) || AADHAAR_KEYWORD.test(after);
    return { ...candidate, confidence: hasKeyword ? KEYWORD : NEAR_MISS_CONFIDENCE };
  });
}

/** Keeps the most confident candidate of every overlapping group, then the longest, then the first listed. */
function resolveOverlaps(candidates: readonly Candidate[], length: number): Candidate[] {
  const ranked = candidates.toSorted(
    (a, b) => b.confidence - a.confidence || b.end - b.start - (a.end - a.start),
  );
  const taken = new Uint8Array(length);
  const kept = ranked.filter(({ start, end }) => {
    if (taken.subarray(start, end).includes(1)) return false;
    taken.fill(1, start, end);
    return true;
  });
  return kept.toSorted((a, b) => a.start - b.start);
}
