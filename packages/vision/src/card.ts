import {
  DOCUMENT_FIELDS,
  isValidAadhaar,
  parseDocument,
  type Box,
  type DocumentField,
  type DocumentInput,
  type DocumentType,
} from '@understudy/core';

export interface Word {
  text: string;
  /** 0 to 1. */
  confidence: number;
  box: Box;
}

interface Line {
  text: string;
  confidence: number;
  box: Box;
}

type Candidates = Partial<Record<DocumentField, Line>>;

/** A field read with less than this is left for the user to type. */
const MIN_CONFIDENCE = 0.6;

const AADHAAR_NUMBER = /(?<!\d)\d{4}\s?\d{4}\s?\d{4}(?!\d)/;
const PAN_NUMBER = /(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/;
const DATE = /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?!\d)/;

const AADHAAR_TITLE = /aadhaar|unique identification/i;
const PAN_TITLE = /income tax|permanent account/i;
const BIRTH_LABEL = /\bDOB\b|date of birth/i;
const NAME_LABEL = /(?:^|[^a-z])name$/i;
const OTHER_PERSON = /father|mother|husband|spouse/i;

/**
 * Finds the fields of a card among the words read from an image. Everything that is not a field is
 * dropped here, so no other text of the image, such as an instruction printed on it, goes any further.
 */
export function readCard(words: readonly Word[], today: Date): DocumentInput | null {
  const lines = linesOf(words);
  const type = typeOf(lines);
  if (!type) return null;
  const candidates = type === 'AADHAAR_CARD' ? readAadhaar(lines) : readPAN(lines);
  const fields = DOCUMENT_FIELDS.flatMap((field): [DocumentField, string][] => {
    const candidate = candidates[field];
    if (!candidate || candidate.confidence < MIN_CONFIDENCE) return [];
    const parsed = parseDocument({ type, fields: { [field]: candidate.text } }, today);
    const value = parsed.ok ? parsed.document.fields[field] : undefined;
    return value === undefined ? [] : [[field, value]];
  });
  // A title and a name are not a card yet: forms that ask for one show both.
  const isCard = fields.some(([field]) => field !== 'name');
  return isCard ? { type, fields: Object.fromEntries(fields) } : null;
}

function typeOf(lines: readonly Line[]): DocumentType | null {
  const has = (pattern: RegExp): boolean => lines.some(({ text }) => pattern.test(text));
  if (has(PAN_TITLE)) return 'PAN_CARD';
  const hasValidNumber = lines.some(({ text }) => isValidAadhaar(AADHAAR_NUMBER.exec(text)?.[0] ?? ''));
  return has(AADHAAR_TITLE) || hasValidNumber ? 'AADHAAR_CARD' : null;
}

/** The name has no label on this card. It stands directly above the birth date. */
function readAadhaar(lines: readonly Line[]): Candidates {
  const born = lines.findIndex(({ text }) => BIRTH_LABEL.test(text));
  return {
    name: born > 0 ? above(lines, born) : undefined,
    birth_date: labelled(lines, BIRTH_LABEL, DATE),
    number: first(lines, AADHAAR_NUMBER),
  };
}

function readPAN(lines: readonly Line[]): Candidates {
  const label = lines.findIndex(({ text }) => NAME_LABEL.test(text) && !OTHER_PERSON.test(text));
  const name = label >= 0 ? lines[label + 1] : undefined;
  return {
    name: name && !isLabel(name) ? name : undefined,
    birth_date: labelled(lines, BIRTH_LABEL, DATE),
    number: first(lines, PAN_NUMBER),
  };
}

function isLabel({ text }: Line): boolean {
  return NAME_LABEL.test(text) || BIRTH_LABEL.test(text) || PAN_TITLE.test(text);
}

/** The nearest line above that shares the left edge, so a title or a stamp is not taken for a name. */
function above(lines: readonly Line[], index: number): Line | undefined {
  const { box } = lines[index]!;
  const line = lines.slice(0, index).findLast((other) => Math.abs(other.box.x - box.x) <= box.h * 2);
  return line && box.y - line.box.y <= box.h * 4 ? line : undefined;
}

/** What `pattern` finds in the labelled line or the one after it. */
function labelled(lines: readonly Line[], label: RegExp, pattern: RegExp): Line | undefined {
  const index = lines.findIndex(({ text }) => label.test(text));
  return index < 0 ? undefined : first(lines.slice(index, index + 2), pattern);
}

function first(lines: readonly Line[], pattern: RegExp): Line | undefined {
  for (const line of lines) {
    const match = pattern.exec(line.text);
    if (match) return { ...line, text: match[0] };
  }
  return undefined;
}

/** Groups words whose middles lie on one line, top to bottom and left to right. */
function linesOf(words: readonly Word[]): Line[] {
  const rows = words
    .toSorted((a, b) => middle(a.box) - middle(b.box))
    .reduce<Word[][]>((groups, word) => {
      const row = groups.at(-1);
      const isSameRow = row && Math.abs(middle(row[0]!.box) - middle(word.box)) < Math.min(row[0]!.box.h, word.box.h) / 2;
      return isSameRow ? [...groups.slice(0, -1), [...row, word]] : [...groups, [word]];
    }, []);
  return rows.flatMap((row) => split(row.toSorted((a, b) => a.box.x - b.box.x)).map(lineOf));
}

/** A wide gap separates columns that only happen to be at the same height. */
function split(row: readonly Word[]): Word[][] {
  return row.reduce<Word[][]>((parts, word) => {
    const last = parts.at(-1)?.at(-1);
    const isNear = last && word.box.x - (last.box.x + last.box.w) < Math.max(last.box.h, word.box.h) * 3;
    return isNear ? [...parts.slice(0, -1), [...parts.at(-1)!, word]] : [...parts, [word]];
  }, []);
}

function lineOf(words: readonly Word[]): Line {
  return {
    text: words.map(({ text }) => text).join(' '),
    confidence: Math.min(...words.map(({ confidence }) => confidence)),
    box: words[0]!.box,
  };
}

function middle({ y, h }: Box): number {
  return y + h / 2;
}
