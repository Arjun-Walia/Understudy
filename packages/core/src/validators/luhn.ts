import { stripSeparators } from './normalize';

/** Luhn check used by payment cards. Spaces and dashes are accepted. */
export function luhn(s: string): boolean {
  const digits = stripSeparators(s);
  if (!/^[0-9]+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[digits.length - 1 - i]);
    const doubled = i % 2 === 1 ? digit * 2 : digit;
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return sum % 10 === 0;
}
