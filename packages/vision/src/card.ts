import {
  FIELDS_OF,
  isValidAadhaar,
  parseDocument,
  type DocumentField,
  type DocumentInput,
  type DocumentType,
} from '@understudy/core';
import { above, first, labelled, linesOf, type Line, type Word } from './lines';

export type { Word } from './lines';

type Candidates = Partial<Record<DocumentField, Line | undefined>>;

/** A field read with less than this is left for the user to type. */
const MIN_CONFIDENCE = 0.6;

const AADHAAR_NUMBER = /(?<!\d)\d{4}\s?\d{4}\s?\d{4}(?!\d)/;
const PAN_NUMBER = /(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/;
const DATE = /(?<!\d)\d{1,2}[/.-]\d{1,2}[/.-]\d{4}(?!\d)/;
const GENDER = /\b(female|male|transgender)\b/i;
const REST = /^[\s:.-]*(\S.*)$/;

const BIRTH_LABEL = /\bDOB\b|date of birth/i;
const NAME_LABEL = /(?:^|[^a-z])name\b(?: of (?:the )?(?:candidate|student|account holder|holder))?/i;
const OTHER_PERSON = /father|mother|husband|spouse|guardian|school|branch|bank name/i;
const FATHER_LABEL = /father.{0,3}s? name/i;
const ROLL_LABEL = /roll\s*(?:no|number|num)\b/i;
const YEAR_LABEL = /\byear\b/i;
const PERCENT_LABEL = /percent(?:age)?\b/i;
const ACCOUNT_LABEL = /(?:account|a\/c)\s*(?:no|number)\b/i;
const IFSC_LABEL = /\bIFSC?\b(?: code)?/i;

const TITLES: readonly (readonly [DocumentType, RegExp])[] = [
  ['PAN_CARD', /income tax|permanent account/i],
  ['MARKSHEET', /mark\s?sheet|statement of marks/i],
  ['PASSBOOK', /pass\s?book/i],
  ['AADHAAR_CARD', /aadhaar|unique identification/i],
];

const ANY_LABEL = [NAME_LABEL, BIRTH_LABEL, ROLL_LABEL, YEAR_LABEL, PERCENT_LABEL, ACCOUNT_LABEL, IFSC_LABEL];

/**
 * Finds the fields of a document among the words read from an image. Everything that is not a field is
 * dropped here, so no other text of the image, such as an instruction printed on it, goes any further.
 */
export function readCard(words: readonly Word[], today: Date): DocumentInput | null {
  const lines = linesOf(words);
  const type = typeOf(lines);
  if (!type) return null;
  const candidates = READERS[type](lines);
  const fields = FIELDS_OF[type].flatMap((field): [DocumentField, string][] => {
    const candidate = candidates[field];
    if (!candidate || candidate.confidence < MIN_CONFIDENCE) return [];
    const parsed = parseDocument({ type, fields: { [field]: candidate.text } }, today);
    const value = parsed.ok ? parsed.document.fields[field] : undefined;
    return value === undefined ? [] : [[field, value]];
  });
  // A title and a name are not a document yet: forms that ask for one show both.
  const isDocument = fields.some(([field]) => field !== 'name' && field !== 'father_name');
  return isDocument ? { type, fields: Object.fromEntries(fields) } : null;
}

function typeOf(lines: readonly Line[]): DocumentType | null {
  const titled = TITLES.find(([, title]) => lines.some(({ text }) => title.test(text)));
  const hasValidNumber = lines.some(({ text }) => isValidAadhaar(AADHAAR_NUMBER.exec(text)?.[0] ?? ''));
  return titled?.[0] ?? (hasValidNumber ? 'AADHAAR_CARD' : null);
}

const READERS: Readonly<Record<DocumentType, (lines: readonly Line[]) => Candidates>> = {
  /** The name has no label on this card. It stands directly above the birth date. */
  AADHAAR_CARD(lines) {
    const born = lines.findIndex(({ text }) => BIRTH_LABEL.test(text));
    return {
      name: born > 0 ? above(lines, born) : undefined,
      birth_date: labelled(lines, BIRTH_LABEL, DATE),
      gender: first(lines, GENDER),
      number: first(lines, AADHAAR_NUMBER),
    };
  },
  PAN_CARD: (lines) => ({
    name: holder(lines),
    father_name: named(lines, FATHER_LABEL),
    birth_date: labelled(lines, BIRTH_LABEL, DATE),
    number: first(lines, PAN_NUMBER),
  }),
  MARKSHEET: (lines) => ({
    name: holder(lines),
    roll_number: labelled(lines, ROLL_LABEL, /[A-Z0-9][A-Z0-9/-]{3,19}/i),
    year: labelled(lines, YEAR_LABEL, /(?<!\d)\d{4}(?!\d)/),
    percentage: labelled(lines, PERCENT_LABEL, /(?<![\d.])\d{1,3}(?:\.\d{1,2})?(?![\d.])/),
  }),
  PASSBOOK: (lines) => ({
    name: holder(lines),
    account_number: labelled(lines, ACCOUNT_LABEL, /(?<!\d)\d{9,18}(?!\d)/),
    ifsc: labelled(lines, IFSC_LABEL, /(?<![A-Z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Z0-9])/),
  }),
};

function holder(lines: readonly Line[]): Line | undefined {
  const own = lines.map((line) => (OTHER_PERSON.test(line.text) ? { ...line, text: '' } : line));
  return named(own, NAME_LABEL, lines);
}

/** A name after its label, or on the line below. A label is never a name. */
function named(lines: readonly Line[], label: RegExp, all: readonly Line[] = lines): Line | undefined {
  const index = lines.findIndex(({ text }) => label.test(text));
  if (index < 0) return undefined;
  const line = lines[index]!;
  const match = label.exec(line.text)!;
  const rest = REST.exec(line.text.slice(match.index + match[0].length))?.[1];
  if (rest) return { ...line, text: rest };
  const next = all[index + 1];
  const isLabel = next && (ANY_LABEL.some((other) => other.test(next.text)) || TITLES.some(([, title]) => title.test(next.text)));
  return isLabel ? undefined : next;
}
