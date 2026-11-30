import { beforeEach, describe, expect, it } from 'vitest';
import { detectText } from './detect/text';
import { createScrubber } from './vault/scrub';
import { redactText, rehydrate, TokenVault } from './vault/vault';

/**
 * Replacing a known value answers the question "is this the value?". A page that lists candidates must
 * not get that answer. Each test here reproduced a leak before it was fixed. Do not weaken them.
 */

const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';
const SHOP = 'https://shop.test';

let vault: TokenVault;
beforeEach(() => {
  vault = new TokenVault();
});

const asSeenByAgent = (text: string, origin: string): string =>
  createScrubber(vault, [text], origin)(redactText(text, detectText(text, 'dom'), vault, origin));

const ASHA = {
  type: 'AADHAAR_CARD',
  fields: { name: 'Asha Verma', birth_date: '04/02/1994', number: '2341 2341 2346' },
} as const;

describe('values of another site', () => {
  it.each([
    ['a password', 'PASSWORD', 'Tr0ub4dor-three', 'Tr0ub4dor-three'],
    ['a phone number in a spelling the detector does not know', 'PHONE', '9876543210', '98-7-65-43-21-0'],
    ['an Aadhaar number glued to digits', 'AADHAAR', '2341 2341 2346', '7234123412346'],
  ] as const)('%s is not replaced, the whole text is refused', (_name, kind, value, shown) => {
    vault.tokenFor(kind, value, BANK);
    expect(() => createScrubber(vault, [shown], EVIL)(shown)).toThrow(/survived/);
    expect(createScrubber(vault, [shown], EVIL).finds(shown)).toBe(true);
  });

  it('mints nothing while refusing', () => {
    vault.tokenFor('PASSWORD', 'Tr0ub4dor-three', BANK);
    expect(() => asSeenByAgent('Tr0ub4dor-three', EVIL)).toThrow();
    expect(vault.size).toBe(1);
  });

  it('is replaced on a site that the user let it be typed on', () => {
    const token = vault.tokenFor('PASSWORD', 'Tr0ub4dor-three', BANK);
    vault.recordRelease(token, SHOP);
    expect(asSeenByAgent('you typed Tr0ub4dor-three', SHOP)).toBe('you typed [[PASSWORD_2]]');
  });

  it('is replaced when this site holds the same value itself', () => {
    vault.tokenFor('PASSWORD', 'Tr0ub4dor-three', BANK);
    vault.tokenFor('PASSWORD', 'Tr0ub4dor-three', SHOP);
    expect(asSeenByAgent('Tr0ub4dor-three', SHOP)).toBe('[[PASSWORD_2]]');
  });

  it('remembers across a restart where a value was released', () => {
    const token = vault.tokenFor('PASSWORD', 'Tr0ub4dor-three', BANK);
    vault.recordRelease(token, SHOP);
    vault = TokenVault.fromSnapshot(JSON.parse(JSON.stringify(vault.snapshot())));
    expect(asSeenByAgent('Tr0ub4dor-three', SHOP)).toBe('[[PASSWORD_2]]');
  });
});

describe('values of a document', () => {
  it('get tokens that no page can obtain by showing the same value', () => {
    const { fields } = vault.addDocument(ASHA, BANK);
    expect(asSeenByAgent('2341 2341 2346', BANK)).not.toContain(fields.number);
  });

  it('get different tokens in two documents', () => {
    const a = vault.addDocument(ASHA, BANK);
    const b = vault.addDocument({ type: 'PAN_CARD', fields: { name: 'Asha Verma' } }, BANK);
    expect(a.fields.name).not.toBe(b.fields.name);
  });

  it('refuse a page that shows an unreleased number in a spelling the detector does not know', () => {
    vault.addDocument(ASHA, BANK);
    expect(() => asSeenByAgent('7234123412346', BANK)).toThrow(/survived/);
  });

  it.each(['Asha Verma', 'ASHA VERMA', '04/02/1994', '1994-02-04'])(
    'are not compared with the page before release: %s',
    (text) => {
      vault.addDocument(ASHA, BANK);
      expect(asSeenByAgent(`Candidate ${text}`, BANK)).toBe(`Candidate ${text}`);
      expect(createScrubber(vault, [text]).finds(text)).toBe(false);
    },
  );

  it.each(['Asha Verma', 'ASHA  VERMA', '04/02/1994', '04-02-1994', '1994-02-04'])(
    'are replaced on the site they were released to, and only there: %s',
    (text) => {
      const { fields } = vault.addDocument(ASHA, BANK);
      vault.recordRelease(fields.name!, BANK);
      vault.recordRelease(fields.birth_date!, BANK);
      expect(asSeenByAgent(`Hello ${text}`, BANK)).toMatch(/^Hello \[\[(PERSON|BIRTH_DATE)_2\]\]$/);
      expect(asSeenByAgent(`Hello ${text}`, SHOP)).toBe(`Hello ${text}`);
    },
  );
});

describe('documents in the vault', () => {
  it('are bound to the site they were added for', () => {
    const { fields } = vault.addDocument(ASHA, BANK);
    expect(rehydrate(fields.name!, vault, { origin: EVIL, allow: [] })).toMatchObject({ reason: 'origin_mismatch' });
    expect(rehydrate(fields.name!, vault, { origin: BANK, allow: [] })).toEqual({ ok: true, text: 'Asha Verma' });
  });

  it('are listed per site, with tokens and no values', () => {
    vault.addDocument(ASHA, BANK);
    expect(vault.documents(EVIL)).toEqual([]);
    expect(vault.documents(BANK)).toEqual([
      {
        id: 'D1',
        type: 'AADHAAR_CARD',
        origin: BANK,
        fields: { name: '[[PERSON_1]]', birth_date: '[[BIRTH_DATE_1]]', number: '[[AADHAAR_1]]' },
      },
    ]);
  });

  it('survive a restart', () => {
    vault.addDocument(ASHA, BANK);
    const revived = TokenVault.fromSnapshot(JSON.parse(JSON.stringify(vault.snapshot())));
    expect(revived.documents(BANK)).toEqual(vault.documents(BANK));
    expect(revived.documentOf('[[PERSON_1]]')).toBe('D1');
  });

  it('are forgotten when removed, and their tokens and ids are never reused, even after a restart', () => {
    const first = vault.addDocument(ASHA, BANK);
    vault.removeDocument(first.id);
    expect(vault.resolve(first.fields.name!)).toBeUndefined();
    expect(vault.values()).toEqual([]);
    const revived = TokenVault.fromSnapshot(JSON.parse(JSON.stringify(vault.snapshot())));
    const second = revived.addDocument(ASHA, BANK);
    expect(second.id).not.toBe(first.id);
    expect(second.fields.name).not.toBe(first.fields.name);
  });

  it('stay hidden, after removal, on the site they were typed on', () => {
    const { id, fields } = vault.addDocument(ASHA, BANK);
    vault.recordRelease(fields.name!, BANK);
    vault.removeDocument(id);
    expect(asSeenByAgent('Hello Asha Verma', BANK)).toBe('Hello [[PERSON_2]]');
  });

  it('are removed completely or not at all', () => {
    vault = new TokenVault({ maxPerOrigin: 3 });
    const { id, fields } = vault.addDocument(ASHA, BANK);
    vault.recordRelease(fields.name!, BANK);
    expect(() => vault.removeDocument(id)).toThrow(/too many/i);
    expect(vault.documents(BANK)).toHaveLength(1);
    expect(vault.resolve(fields.name!)).toBeDefined();
  });

  it('are limited in number', () => {
    for (let i = 0; i < 5; i++) vault.addDocument(ASHA, BANK);
    expect(() => vault.addDocument(ASHA, BANK)).toThrow(/five documents/i);
  });

  it('a page token belongs to no document', () => {
    expect(vault.documentOf(vault.tokenFor('PERSON', 'Asha Verma', BANK))).toBeUndefined();
  });
});
