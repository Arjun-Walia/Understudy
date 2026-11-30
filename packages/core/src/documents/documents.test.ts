import { describe, expect, it } from 'vitest';
import { parseBirthDate } from './dates';
import { parseDocument } from './documents';

const TODAY = new Date(2026, 10, 30);
const aadhaar = { name: 'Asha Verma', birth_date: '04/02/1994', number: '234123412346' };
const pan = { name: 'ASHA VERMA', birth_date: '04/02/1994', number: 'ABCPE1234F' };

const problemsOf = (type: 'AADHAAR_CARD' | 'PAN_CARD', fields: Record<string, string>) => {
  const parsed = parseDocument({ type, fields }, TODAY);
  return parsed.ok ? [] : parsed.problems;
};

describe('parseDocument', () => {
  it('accepts a complete card and puts its fields into one spelling', () => {
    expect(parseDocument({ type: 'AADHAAR_CARD', fields: { ...aadhaar, name: '  Asha   Verma ' } }, TODAY)).toEqual({
      ok: true,
      document: {
        type: 'AADHAAR_CARD',
        fields: { name: 'Asha Verma', birth_date: '04/02/1994', number: '2341 2341 2346' },
      },
    });
    expect(parseDocument({ type: 'PAN_CARD', fields: { ...pan, number: 'abcpe1234f' } }, TODAY)).toMatchObject({
      ok: true,
      document: { fields: { number: 'ABCPE1234F' } },
    });
  });

  it('accepts a card with some fields left empty, and leaves them out', () => {
    expect(parseDocument({ type: 'PAN_CARD', fields: { name: '', birth_date: ' ', number: 'ABCPE1234F' } }, TODAY)).toEqual({
      ok: true,
      document: { type: 'PAN_CARD', fields: { number: 'ABCPE1234F' } },
    });
  });

  it('rejects a card with no field at all', () => {
    expect(parseDocument({ type: 'PAN_CARD', fields: {} }, TODAY)).toMatchObject({ ok: false });
  });

  it.each([
    ['234123412347', 'number'],
    ['1234', 'number'],
    ['ABCPE1234F', 'number'],
  ])('rejects %s as an Aadhaar number', (number, field) => {
    expect(problemsOf('AADHAAR_CARD', { ...aadhaar, number })).toEqual([field]);
  });

  it('rejects an Aadhaar number on a PAN card', () => {
    expect(problemsOf('PAN_CARD', { ...pan, number: '234123412346' })).toEqual(['number']);
  });

  it.each(['A', '4sha', 'Asha [[PAN_1]]', 'Asha\nVerma 1', 'x'.repeat(101), '---', '<b>Asha</b>'])(
    'rejects %j as a name',
    (name) => expect(problemsOf('PAN_CARD', { ...pan, name })).toEqual(['name']),
  );

  it('accepts the joiners that Indic scripts need', () => {
    expect(problemsOf('PAN_CARD', { ...pan, name: '\u0915\u094D\u200D\u0937\u092E\u093E' })).toEqual([]);
  });

  it.each([
    '\u115F\u1160\u1160',
    'A\u034F\u034F',
    'A\u200D',
    '\u202EAsha Verma',
    'Asha\u200BVerma',
  ])('rejects a name with parts nobody can see: %j', (name) =>
    expect(problemsOf('PAN_CARD', { ...pan, name })).toEqual(['name']),
  );

  it.each(["Asha O'Neil", 'A. K. Verma', 'Jean-Luc Picard', 'Zoë Müller', 'आशा वर्मा'])('accepts %s as a name', (name) =>
    expect(problemsOf('PAN_CARD', { ...pan, name })).toEqual([]),
  );

  it.each(['31/02/1994', '29/02/1995', '00/01/1994', '01/13/1994', '01/12/2026', '30/11/1905', '1994', 'abc'])(
    'rejects %s as a birth date',
    (birth_date) => expect(problemsOf('PAN_CARD', { ...pan, birth_date })).toEqual(['birth_date']),
  );

  it('names every problem at once', () => {
    expect(problemsOf('PAN_CARD', { name: '1', birth_date: '1', number: '1' })).toEqual(['name', 'birth_date', 'number']);
  });
});

describe('parseBirthDate', () => {
  it.each(['04/02/1994', '4/2/1994', '04-02-1994', '04.02.1994', '1994-02-04'])('reads %s', (text) =>
    expect(parseBirthDate(text, TODAY)).toEqual({ year: 1994, month: 2, day: 4 }),
  );

  it('accepts today and 29 February of a leap year', () => {
    expect(parseBirthDate('30/11/2026', TODAY)).not.toBeNull();
    expect(parseBirthDate('29/02/1996', TODAY)).not.toBeNull();
  });
});
