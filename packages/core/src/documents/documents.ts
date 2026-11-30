import type { Kind } from '../types';
import { isValidAadhaar } from '../validators/aadhaar';
import { project, stripSeparators } from '../validators/normalize';
import { isValidPAN } from '../validators/pan';

export const DOCUMENT_TYPES = ['AADHAAR_CARD', 'PAN_CARD'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_FIELDS = ['name', 'birth_date', 'number'] as const;
export type DocumentField = (typeof DOCUMENT_FIELDS)[number];

/** A card as the user confirmed it. Holds values, so it exists in the panel and the worker only. */
export interface DocumentInput {
  type: DocumentType;
  fields: Readonly<Partial<Record<DocumentField, string>>>;
}

/** A card as the agent may know it: which fields it has, and their tokens. */
export interface DocumentRecord {
  id: string;
  type: DocumentType;
  origin: string;
  fields: Partial<Record<DocumentField, string>>;
}

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export type ParsedDocument = { ok: true; document: DocumentInput } | { ok: false; problems: DocumentField[] };

export const OLDEST_AGE = 120;

/** Letters of any script, and what appears between them in names. No digits and no brackets. */
const NAME = /^\p{L}[\p{L}\p{M} .'’-]*[\p{L}\p{M}.]$/u;
const MAX_NAME = 100;

const DAY_FIRST = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/;
const YEAR_FIRST = /^(\d{4})-(\d{2})-(\d{2})$/;

export function kindOf(type: DocumentType, field: DocumentField): Kind {
  if (field === 'name') return 'PERSON';
  if (field === 'birth_date') return 'BIRTH_DATE';
  return type === 'AADHAAR_CARD' ? 'AADHAAR' : 'PAN';
}

/** Checks every field and puts it into one spelling, so that nothing read from a card can fail later. */
export function parseDocument({ type, fields }: DocumentInput, today: Date): ParsedDocument {
  const filled = DOCUMENT_FIELDS.flatMap((field) => {
    const text = fields[field]?.trim() ?? '';
    return text === '' ? [] : [{ field, value: normalize(type, field, text, today) }];
  });
  const problems = filled.filter(({ value }) => value === null).map(({ field }) => field);
  if (filled.length === 0 || problems.length > 0) return { ok: false, problems };
  return { ok: true, document: { type, fields: Object.fromEntries(filled.map(({ field, value }) => [field, value])) } };
}

function normalize(type: DocumentType, field: DocumentField, text: string, today: Date): string | null {
  if (field === 'name') return normalizeName(text);
  if (field === 'birth_date') {
    const date = parseBirthDate(text, today);
    return date && [pad(date.day, 2), pad(date.month, 2), pad(date.year, 4)].join('/');
  }
  return type === 'AADHAAR_CARD' ? normalizeAadhaar(text) : normalizePAN(text);
}

function normalizeName(text: string): string | null {
  const name = text.normalize('NFC').replace(/\s+/g, ' ');
  // What cannot be seen cannot be compared with what the card shows, nor looked for in a page.
  // The joiners are an exception: Indic scripts need them to write a letter.
  const letters = name.replace(/[‌‍]/g, '');
  const isVisible = project(letters).text === letters;
  return name.length <= MAX_NAME && isVisible && NAME.test(letters) ? name : null;
}

function normalizeAadhaar(text: string): string | null {
  return isValidAadhaar(text) ? stripSeparators(text).replace(/(\d{4})(?=\d)/g, '$1 ') : null;
}

function normalizePAN(text: string): string | null {
  const pan = stripSeparators(text).toUpperCase();
  return isValidPAN(pan) ? pan : null;
}

/** A day that exists, is not in the future and at most 120 years ago. Day first, as printed in India. */
export function parseBirthDate(text: string, today: Date): CalendarDate | null {
  const dayFirst = DAY_FIRST.exec(text.trim());
  const yearFirst = YEAR_FIRST.exec(text.trim());
  const [day, month, year] = dayFirst
    ? [dayFirst[1], dayFirst[2], dayFirst[3]].map(Number)
    : yearFirst
      ? [yearFirst[3], yearFirst[2], yearFirst[1]].map(Number)
      : [];
  if (day === undefined || month === undefined || year === undefined) return null;
  const date = { year, month, day };
  const age = exists(date) ? ageOn(date, today) : -1;
  return age >= 0 && age <= OLDEST_AGE ? date : null;
}

/** Full years on `today`, by the device's calendar. Born on 29 February: a year older on 1 March. */
export function ageOn({ year, month, day }: CalendarDate, today: Date): number {
  const monthNow = today.getMonth() + 1;
  const hadBirthday = monthNow > month || (monthNow === month && today.getDate() >= day);
  return today.getFullYear() - year - (hadBirthday ? 0 : 1);
}

function exists({ year, month, day }: CalendarDate): boolean {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}
