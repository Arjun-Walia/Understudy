/** Code points of the digit zero in scripts likely to appear on Indian pages. */
const ZEROES = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66] as const;

/** Characters that take no space on screen, so a value split by them still reads as one. */
const INVISIBLE =
  /[­͏؜ᅟᅠ឴឵᠋-᠎​-‏‪-‮⁠-⁤⁦-⁯︀-️﻿]/;

const FULLWIDTH_FIRST = 0xff01;
const FULLWIDTH_LAST = 0xff5e;
const FULLWIDTH_OFFSET = 0xfee0;

/** Text as a reader sees it, and where each of its characters sits in the original. */
export interface Projection {
  text: string;
  /** Maps a range of `text` back to the range of the original it came from. */
  toOriginal(start: number, end: number): { start: number; end: number };
}

/** Drops invisible characters and maps foreign digits and fullwidth forms to ASCII. */
export function project(original: string): Projection {
  // Nearly all text is plain ASCII and needs no work.
  if (!/[^\x00-\x7f]/.test(original)) return { text: original, toOriginal: (start, end) => ({ start, end }) };
  const chars: string[] = [];
  const positions: number[] = [];
  for (let i = 0; i < original.length; i++) {
    const ch = original[i]!;
    if (ch > '\x7f' && INVISIBLE.test(ch)) continue;
    chars.push(ch > '\x7f' ? toAscii(ch) : ch);
    positions.push(i);
  }
  return {
    text: chars.join(''),
    toOriginal: (start, end) => ({ start: positions[start] ?? original.length, end: (positions[end - 1] ?? -1) + 1 }),
  };
}

function toAscii(ch: string): string {
  const code = ch.charCodeAt(0);
  if (code >= FULLWIDTH_FIRST && code <= FULLWIDTH_LAST) return String.fromCharCode(code - FULLWIDTH_OFFSET);
  const zero = ZEROES.find((z) => code >= z && code <= z + 9);
  return zero === undefined ? ch : String(code - zero);
}

/** Body of a character class for what may separate digit groups: spaces, dashes, dots, slashes. */
export const SEPARATOR_CLASS = String.raw`\s\-‐-―−._/·•‧∙`;

const SEPARATORS = new RegExp(`[${SEPARATOR_CLASS}]`, 'g');

/** Removes group separators and converts digits to ASCII. */
export function stripSeparators(s: string): string {
  return project(s).text.replace(SEPARATORS, '');
}

/** Only the digits of a value, whatever it is formatted with. */
export function digitsOf(s: string): string {
  return project(s).text.replace(/[^0-9]/g, '');
}
