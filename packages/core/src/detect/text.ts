import type { Kind, Span } from '../types';
import { isValidAadhaar } from '../validators/aadhaar';
import { isValidIFSC } from '../validators/ifsc';
import { luhn } from '../validators/luhn';
import { project, SEPARATOR_CLASS, stripSeparators } from '../validators/normalize';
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

/** `count` digits with the same separator between every two, as when each digit has its own box. */
const spaced = (count: number, first = '[0-9]'): RegExp =>
  digits(String.raw`${first}([${SEPARATOR_CLASS}])[0-9](?:\2[0-9]){${count - 2}}`);

const AADHAAR_SHAPES = [GROUPED_12, spaced(12)];
const VID_SHAPES = [GROUPED_16, spaced(16)];
const CARD_SHAPES = [
  GROUPED_16,
  digits('[0-9]{13,19}'),
  digits(`[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{4}${GAP}[0-9]{1,3}`),
  digits(`[0-9]{4}${GAP}[0-9]{6}${GAP}[0-9]{4,5}`),
  spaced(15),
  spaced(16),
];
const PHONE_GAP = `[${SEPARATOR_CLASS}()]{0,3}`;
const PHONE_SHAPES = [
  ...[
    ['[6-9][0-9]{4}', '[0-9]{5}'],
    ['[6-9][0-9]{2}', '[0-9]{3}', '[0-9]{4}'],
    ['[6-9][0-9]{3}', '[0-9]{3}', '[0-9]{3}'],
  ].map(
    (groups) =>
      new RegExp(String.raw`(?<![0-9])((?:(?:\+|00)?91${PHONE_GAP}|0|\()?${groups.join(PHONE_GAP)})(?![0-9])`, 'g'),
  ),
  spaced(10, '[6-9]'),
];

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
  /(?<![A-Za-z0-9_-])(eyJ[A-Za-z0-9_-]{8,4000}\.eyJ[A-Za-z0-9_-]{8,8000}\.[A-Za-z0-9_-]{8,4000})/g,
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
  const projection = project(text);
  const visible = projection.text;
  const candidates = [
    ...cards(visible),
    ...virtualIds(visible),
    ...aadhaars(visible, opts.keywordWindow ?? DEFAULT_KEYWORD_WINDOW),
    ...matches(visible, PAN_SHAPE, 'PAN', CHECKSUM, (v) => isValidPAN(v.toUpperCase())),
    ...API_KEY_SHAPES.flatMap((shape) => matches(visible, shape, 'API_KEY', API_KEY)),
    ...matches(visible, EMAIL_SHAPE, 'EMAIL', FORMAT),
    ...matches(visible, UPI_SHAPE, 'UPI', FORMAT, isValidUPI),
    ...matches(visible, IFSC_SHAPE, 'IFSC', FORMAT, isValidIFSC),
    ...PHONE_SHAPES.flatMap((shape) => matches(visible, shape, 'PHONE', FORMAT)),
  ];
  return resolveOverlaps(candidates, visible.length).map(({ kind, confidence, start, end }) => ({
    kind,
    source,
    confidence,
    ...projection.toOriginal(start, end),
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
  const isVirtualId = (value: string) => {
    const id = stripSeparators(value);
    return /^[2-9]/.test(id) && verhoeff(id);
  };
  return VID_SHAPES.flatMap((shape) => matches(text, shape, 'AADHAAR_VID', CHECKSUM, isVirtualId));
}

function aadhaars(text: string, keywordWindow: number): Candidate[] {
  return AADHAAR_SHAPES.flatMap((shape) => matches(text, shape, 'AADHAAR', CHECKSUM)).map((candidate) => {
    if (isValidAadhaar(text.slice(candidate.start, candidate.end))) return candidate;
    const before = text.slice(Math.max(0, candidate.start - keywordWindow), candidate.start);
    const after = text.slice(candidate.end, candidate.end + keywordWindow);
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
