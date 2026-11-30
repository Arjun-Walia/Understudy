import { beforeEach, describe, expect, it } from 'vitest';
import { scrubKnownValues } from './vault/scrub';
import { TokenVault } from './vault/vault';

const BANK = 'https://bank.test';

let vault: TokenVault;
beforeEach(() => {
  vault = new TokenVault();
  const { fields } = vault.addDocument(
    { type: 'AADHAAR_CARD', fields: { name: 'Asha K. Verma', birth_date: '04/02/1994' } },
    BANK,
  );
  vault.recordRelease(fields.name!, BANK);
  vault.recordRelease(fields.birth_date!, BANK);
});

const shown = (text: string): string => scrubKnownValues(text, vault, BANK);

describe('a site that was given a birth date writes it in its own way', () => {
  it.each([
    'Born 4 February 1994.',
    'Born 04 Feb 1994.',
    'Born 4th February, 1994.',
    'Born February 4, 1994.',
    'Born Feb 4th 1994.',
    'Born 4-Feb-1994.',
    'Born 4 फरवरी 1994.',
    'Born 04/02/94.',
    'Born 04.02.1994.',
    'Born 1994/02/04.',
  ])('%s', (text) => expect(shown(text)).toMatch(/^Born \[\[BIRTH_DATE_2\]\]\.$/));

  it.each(['14 February 1994', '4 March 1994', '4 February 19945'])('leaves %s alone', (text) =>
    expect(shown(text)).toBe(text),
  );
});

describe('a site that was given a name writes part of it', () => {
  it.each(['Welcome Asha!', 'Welcome ASHA!', 'Welcome Verma!', 'Welcome Asha K. Verma!'])('%s', (text) =>
    expect(shown(text)).toMatch(/^Welcome \[\[PERSON_2\]\]!$/),
  );

  it.each(['Ashaway', 'Plan K', 'Overmantel'])('leaves %s alone', (text) => expect(shown(text)).toBe(text));
});
