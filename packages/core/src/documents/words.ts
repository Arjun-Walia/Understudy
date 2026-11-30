/** Words that documents and forms use for the same thing, in English and Hindi. Lower case. */

export const GENDERS = ['Female', 'Male', 'Other'] as const;
export type Gender = (typeof GENDERS)[number];

export const GENDER_WORDS: Readonly<Record<Gender, readonly string[]>> = {
  Female: ['female', 'woman', 'girl', 'महिला', 'स्त्री'],
  Male: ['male', 'man', 'boy', 'पुरुष'],
  Other: ['other', 'others', 'transgender', 'अन्य', 'ट्रांसजेंडर'],
};

/** Single letters mean a gender only when there is nothing else. */
export const GENDER_LETTERS: Readonly<Record<Gender, readonly string[]>> = {
  Female: ['f'],
  Male: ['m'],
  Other: ['o', 't', 'x'],
};

export const MONTHS = [
  ['january', 'jan', 'जनवरी'],
  ['february', 'feb', 'फरवरी'],
  ['march', 'mar', 'मार्च'],
  ['april', 'apr', 'अप्रैल'],
  ['may', 'मई'],
  ['june', 'jun', 'जून'],
  ['july', 'jul', 'जुलाई'],
  ['august', 'aug', 'अगस्त'],
  ['september', 'sep', 'sept', 'सितंबर', 'सितम्बर'],
  ['october', 'oct', 'अक्टूबर', 'अक्तूबर'],
  ['november', 'nov', 'नवंबर', 'नवम्बर'],
  ['december', 'dec', 'दिसंबर', 'दिसम्बर'],
] as const;

/** The dot below a Devanagari letter is often left out, and it can be written in two ways. */
const NUKTA = /\u093C/g;

/** Text as compared here: one form of every letter, lower case, without the dot. */
export function plain(text: string): string {
  return text.normalize('NFD').replace(NUKTA, '').normalize('NFC').toLowerCase().trim();
}

export function wordsIn(text: string): string[] {
  return plain(text).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

export function genderOf(text: string): Gender | null {
  const words = wordsIn(text);
  const found = GENDERS.filter(
    (gender) =>
      words.some((word) => GENDER_WORDS[gender].some((known) => plain(known) === word)) ||
      (words.length === 1 && GENDER_LETTERS[gender].includes(words[0]!)),
  );
  return found.length === 1 ? found[0]! : null;
}
