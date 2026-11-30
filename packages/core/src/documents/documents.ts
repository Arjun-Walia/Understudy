import type { Kind } from '../types';
import { normalizeField } from './fields';

export const DOCUMENT_TYPES = ['AADHAAR_CARD', 'PAN_CARD', 'MARKSHEET', 'PASSBOOK'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_FIELDS = [
  'name',
  'father_name',
  'birth_date',
  'gender',
  'number',
  'roll_number',
  'year',
  'percentage',
  'account_number',
  'ifsc',
] as const;
export type DocumentField = (typeof DOCUMENT_FIELDS)[number];

/** What each document holds, in the order in which it is shown. */
export const FIELDS_OF: Readonly<Record<DocumentType, readonly DocumentField[]>> = {
  AADHAAR_CARD: ['name', 'birth_date', 'gender', 'number'],
  PAN_CARD: ['name', 'father_name', 'birth_date', 'number'],
  MARKSHEET: ['name', 'roll_number', 'year', 'percentage'],
  PASSBOOK: ['name', 'account_number', 'ifsc'],
};

/** A document as the user confirmed it. Holds values, so it exists in the panel and the worker only. */
export interface DocumentInput {
  type: DocumentType;
  fields: Readonly<Partial<Record<DocumentField, string>>>;
}

/** A document as the agent may know it: which fields it has, and their tokens. */
export interface DocumentRecord {
  id: string;
  type: DocumentType;
  origin: string;
  fields: Partial<Record<DocumentField, string>>;
}

export type ParsedDocument = { ok: true; document: DocumentInput } | { ok: false; problems: DocumentField[] };

const KIND_OF_FIELD: Readonly<Record<Exclude<DocumentField, 'number'>, Kind>> = {
  name: 'PERSON',
  father_name: 'PERSON',
  birth_date: 'BIRTH_DATE',
  gender: 'GENDER',
  roll_number: 'ROLL_NUMBER',
  year: 'DETAIL',
  percentage: 'DETAIL',
  account_number: 'ACCOUNT',
  ifsc: 'IFSC',
};

export function kindOf(type: DocumentType, field: DocumentField): Kind {
  if (field !== 'number') return KIND_OF_FIELD[field];
  return type === 'AADHAAR_CARD' ? 'AADHAAR' : 'PAN';
}

/** Checks every field and puts it into one spelling, so that nothing read from a card can fail later. */
export function parseDocument({ type, fields }: DocumentInput, today: Date): ParsedDocument {
  const filled = DOCUMENT_FIELDS.flatMap((field) => {
    const text = fields[field]?.trim() ?? '';
    if (text === '') return [];
    const belongs = FIELDS_OF[type].includes(field);
    return [{ field, value: belongs ? normalizeField(type, field, text, today) : null }];
  });
  const problems = filled.filter(({ value }) => value === null).map(({ field }) => field);
  if (filled.length === 0 || problems.length > 0) return { ok: false, problems };
  return { ok: true, document: { type, fields: Object.fromEntries(filled.map(({ field, value }) => [field, value])) } };
}
