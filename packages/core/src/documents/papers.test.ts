import { describe, expect, it } from 'vitest';
import { scrubKnownValues } from '../vault/scrub';
import { TokenVault } from '../vault/vault';
import { FIELDS_OF, parseDocument, type DocumentType } from './documents';

const TODAY = new Date(2026, 10, 30);
const BANK = 'https://bank.test';
const SHOP = 'https://shop.test';

const parse = (type: DocumentType, fields: Record<string, string>) => parseDocument({ type, fields }, TODAY);
const value = (type: DocumentType, field: string, text: string) => {
  const parsed = parse(type, { [field]: text });
  return parsed.ok ? (parsed.document.fields as Record<string, string>)[field] : null;
};

describe('every document has its own fields', () => {
  it('and no other', () => {
    expect(FIELDS_OF).toEqual({
      AADHAAR_CARD: ['name', 'birth_date', 'gender', 'number'],
      PAN_CARD: ['name', 'father_name', 'birth_date', 'number'],
      MARKSHEET: ['name', 'roll_number', 'year', 'percentage'],
      PASSBOOK: ['name', 'account_number', 'ifsc'],
    });
  });

  it('a field of another document is refused, not stored under a wrong name', () => {
    expect(parse('PASSBOOK', { name: 'Asha Verma', gender: 'Female' })).toEqual({ ok: false, problems: ['gender'] });
    expect(parse('MARKSHEET', { account_number: '123456789' })).toEqual({ ok: false, problems: ['account_number'] });
  });
});

describe('fields', () => {
  it.each([
    ['female', 'Female'], ['F', 'Female'], ['महिला', 'Female'], ['स्त्री', 'Female'],
    ['MALE', 'Male'], ['m', 'Male'], ['पुरुष', 'Male'],
    ['Transgender', 'Other'], ['अन्य', 'Other'],
    ['yes', null], ['Femal3', null],
  ])('gender %s: %s', (text, expected) => expect(value('AADHAAR_CARD', 'gender', text)).toBe(expected));

  it.each([
    ['2481 1042', '24811042'], ['ab/2024-118', 'AB/2024-118'], ['12', null], ['roll number', null], ['x'.repeat(30), null],
  ])('roll number %s: %s', (text, expected) => expect(value('MARKSHEET', 'roll_number', text)).toBe(expected));

  it.each([['2012', '2012'], ['1949', null], ['2027', null], ['12', null]])('year %s: %s', (text, expected) =>
    expect(value('MARKSHEET', 'year', text)).toBe(expected),
  );

  it.each([['86.40', '86.40'], ['86.4%', '86.4'], ['100', '100'], ['100.01', null], ['86.404', null], ['A+', null]])(
    'percentage %s: %s',
    (text, expected) => expect(value('MARKSHEET', 'percentage', text)).toBe(expected),
  );

  it.each([['5010 0123 4567 89', '50100123456789'], ['12345678', null], ['1'.repeat(19), null], ['12345678X', null]])(
    'account %s: %s',
    (text, expected) => expect(value('PASSBOOK', 'account_number', text)).toBe(expected),
  );

  it.each([['hdfc0001234', 'HDFC0001234'], ['HDFC1001234', null]])('IFSC %s: %s', (text, expected) =>
    expect(value('PASSBOOK', 'ifsc', text)).toBe(expected),
  );

  it("a father's name follows the rules of a name", () => {
    expect(value('PAN_CARD', 'father_name', 'RAVI  VERMA')).toBe('RAVI VERMA');
    expect(value('PAN_CARD', 'father_name', 'R4VI')).toBeNull();
  });
});

describe('their values on a page', () => {
  const setUp = () => {
    const vault = new TokenVault();
    const aadhaar = vault.addDocument({ type: 'AADHAAR_CARD', fields: { gender: 'Female' } }, BANK);
    const marks = vault.addDocument({ type: 'MARKSHEET', fields: { roll_number: '24811042', year: '2012', percentage: '86.40' } }, BANK);
    const book = vault.addDocument({ type: 'PASSBOOK', fields: { account_number: '50100123456789', ifsc: 'HDFC0001234' } }, BANK);
    return { vault, tokens: [aadhaar, marks, book].flatMap(({ fields }) => Object.values(fields)) };
  };

  it('are tokens of their own kind', () => {
    expect(setUp().tokens).toEqual([
      '[[GENDER_1]]', '[[ROLL_NUMBER_1]]', '[[DETAIL_1]]', '[[DETAIL_2]]', '[[ACCOUNT_1]]', '[[IFSC_1]]',
    ]);
  });

  it('are hidden where they were typed, except words and short numbers that mean anything', () => {
    const { vault, tokens } = setUp();
    for (const token of tokens) vault.recordRelease(token, BANK);
    const seen = scrubKnownValues('Roll 24811042, account 5010-0123-4567-89, Female, 2012, 86.40', vault, BANK);
    expect(seen).toBe('Roll [[ROLL_NUMBER_2]], account [[ACCOUNT_2]], Female, 2012, 86.40');
  });

  it('never stop another site, unless an account number appears there', () => {
    const { vault } = setUp();
    const harmless = 'Roll 24811042, Female, 2012, 86.40';
    expect(scrubKnownValues(harmless, vault, SHOP)).toBe(harmless);
    expect(() => scrubKnownValues('account 5010-0123-4567-89', vault, SHOP)).toThrow(/survived/);
  });
});
