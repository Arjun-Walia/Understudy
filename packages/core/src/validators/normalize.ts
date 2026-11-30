/** Code points of the digit zero in scripts likely to appear on Indian pages. */
const ZEROES = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0xff10] as const;

const FOREIGN_DIGIT = new RegExp(
  `[${ZEROES.map((zero) => `${String.fromCharCode(zero)}-${String.fromCharCode(zero + 9)}`).join('')}]`,
  'g',
);

/** Maps Indic and fullwidth digits to ASCII one for one, so text offsets do not move. */
export function toAsciiDigits(s: string): string {
  return s.replace(FOREIGN_DIGIT, (ch) => {
    const code = ch.charCodeAt(0);
    const zero = ZEROES.find((z) => code >= z && code <= z + 9) ?? code;
    return String(code - zero);
  });
}

/** Body of a character class for what may separate digit groups: spaces, zero-width marks and dashes. */
export const SEPARATOR_CLASS = String.raw`\s­​-‍⁠﻿\-‐-―`;

const SEPARATORS = new RegExp(`[${SEPARATOR_CLASS}]`, 'g');

/** Removes group separators and converts digits to ASCII. */
export function stripSeparators(s: string): string {
  return toAsciiDigits(s).replace(SEPARATORS, '');
}
