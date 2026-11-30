import { isValidAadhaar } from '../validators/aadhaar';
import { isValidIFSC } from '../validators/ifsc';
import { project, stripSeparators } from '../validators/normalize';
import { isValidPAN } from '../validators/pan';
import { formatDate, parseBirthDate } from './dates';
import type { DocumentField, DocumentType } from './documents';
import { genderOf } from './words';

/** Letters of any script, and what appears between them in names. No digits and no brackets. */
const NAME = /^\p{L}[\p{L}\p{M} .'’-]*[\p{L}\p{M}.]$/u;
const MAX_NAME = 100;

/** Indic scripts need these two to write a letter, so they alone may be invisible in a name. */
const JOINERS = /[\u200C\u200D]/g;

const FIRST_YEAR = 1950;

type Normalizer = (text: string, today: Date) => string | null;

const NORMALIZERS: Readonly<Record<Exclude<DocumentField, 'number'>, Normalizer>> = {
  name: normalizeName,
  father_name: normalizeName,
  birth_date(text, today) {
    const date = parseBirthDate(text, today);
    return date && formatDate(date);
  },
  gender: genderOf,
  roll_number(text) {
    const roll = text.replace(/\s+/g, '').toUpperCase();
    return /^(?=.*\d)[A-Z0-9/-]{4,20}$/.test(roll) ? roll : null;
  },
  year(text, today) {
    const year = /^\d{4}$/.test(text) ? Number(text) : 0;
    return year >= FIRST_YEAR && year <= today.getFullYear() ? text : null;
  },
  percentage(text) {
    const percent = text.replace(/\s*%$/, '');
    return /^\d{1,3}(?:\.\d{1,2})?$/.test(percent) && Number(percent) <= 100 ? percent : null;
  },
  account_number(text) {
    const account = stripSeparators(text);
    return /^\d{9,18}$/.test(account) ? account : null;
  },
  ifsc(text) {
    const ifsc = text.toUpperCase();
    return isValidIFSC(ifsc) ? ifsc : null;
  },
};

/** The one spelling in which a field is kept, or null when it is not what the field should hold. */
export function normalizeField(type: DocumentType, field: DocumentField, text: string, today: Date): string | null {
  if (field !== 'number') return NORMALIZERS[field](text, today);
  return type === 'AADHAAR_CARD' ? normalizeAadhaar(text) : normalizePAN(text);
}

function normalizeName(text: string): string | null {
  const name = text.normalize('NFC').replace(/\s+/g, ' ');
  // What cannot be seen cannot be compared with what the card shows, nor looked for in a page.
  const letters = name.replace(JOINERS, '');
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
