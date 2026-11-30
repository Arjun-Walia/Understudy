import { stripSeparators } from './normalize';
import { verhoeff } from './verhoeff';

/** 12 digits, first digit 2 to 9, Verhoeff check digit. Spaces and dashes are accepted. */
export function isValidAadhaar(s: string): boolean {
  const digits = stripSeparators(s);
  return /^[2-9][0-9]{11}$/.test(digits) && verhoeff(digits);
}
