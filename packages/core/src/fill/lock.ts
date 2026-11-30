import type { Kind } from '../types';
import { plain } from '../documents/words';

/** Kinds that go only into a box that asks for them by name, unless the user points at the box. */
export const LOCKED_KINDS = ['AADHAAR', 'PAN', 'ACCOUNT', 'IFSC', 'ROLL_NUMBER'] as const satisfies readonly Kind[];
export type LockedKind = (typeof LOCKED_KINDS)[number];

/** Not a letter or digit of any script. \b knows Latin letters only. */
const START = '(?<![\\p{L}\\p{M}\\p{N}])';
const END = '(?![\\p{L}\\p{M}\\p{N}])';
const NUMBER = '(?: ?(?:number|no|num|nos)\\b| ?#)';
const HINDI_NUMBER = '(?:संख्या|क्रमांक|नंबर|नम्बर|सं)';

const word = (body: string): RegExp => new RegExp(`${START}(?:${body})${END}`, 'u');

const NAMES: Readonly<Record<LockedKind, RegExp>> = {
  AADHAAR: word('aa?dh?aa?r|uid(?:ai)?|आधार'),
  PAN: word('pan(?= (?:card|no|number|num|of)\\b| *$| ?\\)?$)|permanent account number|पैन|स्थायी (?:खाता|लेखा) संख्या'),
  ACCOUNT: new RegExp(
    `${START}(?:(?:bank )?account${NUMBER}|a ?c${NUMBER}|(?:बैंक )?खाता ${HINDI_NUMBER}${END})`,
    'u',
  ),
  IFSC: word('ifsc?|ifsc code|आई ?एफ ?एस ?सी|आईएफएससी'),
  ROLL_NUMBER: new RegExp(`${START}(?:roll${NUMBER}|अनुक्रमांक${END}|रोल ${HINDI_NUMBER}${END})`, 'u'),
};

/** "Permanent account number" is a tax number and contains the name of a bank account number. */
const TAX_NUMBER = /permanent account number|स्थायी (?:खाता|लेखा) संख्या/gu;

/** A box for free text can mention anything, so what it mentions is no reason to put it there. */
const FREE_TEXT = word('comments?|remarks?|messages?|notes?|feedback|reviews?|suggestions?|टिप्पणी|संदेश|सुझाव|अभ्युक्ति|प्रतिक्रिया');

/** Characters that take no space. They split a word for a program and not for a person. */
const UNSEEN = /[\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\uFE00-\uFE0F]/gu;

/** A word of two alphabets that look alike is a disguise. Such a label asks for nothing. */
function isMixed(text: string): boolean {
  return /[a-z][\p{Script=Cyrillic}\p{Script=Greek}]|[\p{Script=Cyrillic}\p{Script=Greek}][a-z]/u.test(text);
}

export function isFreeText(label: string): boolean {
  return FREE_TEXT.test(flat(label));
}

/** The locked kinds that a label asks for. */
export function kindsNamed(label: string): LockedKind[] {
  const text = flat(label);
  if (FREE_TEXT.test(text) || isMixed(text)) return [];
  const withoutTax = text.replace(TAX_NUMBER, ' ');
  return LOCKED_KINDS.filter((kind) => NAMES[kind].test(kind === 'ACCOUNT' ? withoutTax : text));
}

/** Words only, one space apart. "A/C No." and "a c no" ask the same. */
function flat(label: string): string {
  const visible = label.normalize('NFKC').replace(UNSEEN, '');
  return plain(visible).replace(/[.\-_/:()*]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** True when a value of this kind may go into a box with this label without asking. */
export function fits(kind: Kind, label: string): boolean {
  if (!isLocked(kind)) return true;
  const named = kindsNamed(label);
  // A label that names two kinds does not say which one it wants.
  return named.length === 1 && named[0] === kind;
}

export function isLocked(kind: Kind): kind is LockedKind {
  return LOCKED_KINDS.some((locked) => locked === kind);
}
