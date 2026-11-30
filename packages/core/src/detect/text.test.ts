import { describe, expect, it } from 'vitest';
import type { Kind, Span } from '../types';
import { detectText, REDACTION_THRESHOLD } from './text';

const found = (text: string, kind?: Kind) =>
  detectText(text, 'dom')
    .filter((s) => kind === undefined || s.kind === kind)
    .map((s) => ({ kind: s.kind, value: text.slice(s.start, s.end), confidence: s.confidence }));

const redacted = (text: string) => found(text).filter((s) => s.confidence >= REDACTION_THRESHOLD);

describe('Aadhaar', () => {
  it('finds a labelled number with exact offsets', () => {
    const text = 'Aadhaar: 2341 2341 2346';
    const spans = detectText(text, 'dom');
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ kind: 'AADHAAR', source: 'dom' });
    expect(spans[0]!.confidence).toBeGreaterThanOrEqual(0.95);
    expect(text.slice(spans[0]!.start, spans[0]!.end)).toBe('2341 2341 2346');
  });

  it.each([
    ['unspaced', '234123412346'],
    ['dashed', '2341-2341-2346'],
    ['non-breaking space', '2341 2341 2346'],
    ['en dash', '2341–2341–2346'],
    ['zero-width space', '2341​2341​2346'],
    ['double space', '2341  2341  2346'],
    ['Devanagari digits', '२३४१ २३४१ २३४६'],
    ['fullwidth digits', '２３４１ ２３４１ ２３４６'],
  ])('matches the %s form', (_name, value) => {
    expect(found(`id ${value}.`, 'AADHAAR')).toEqual([{ kind: 'AADHAAR', value, confidence: 0.99 }]);
  });

  it('records a bad checksum without a keyword as one 0.35 near miss', () => {
    expect(found('Order #234123412347')).toEqual([
      { kind: 'AADHAAR', value: '234123412347', confidence: 0.35 },
    ]);
  });

  it.each(['UID 234123412347', '234123412347 (Aadhaar no)', 'aadhar: 2341 2341 2347', 'आधार 234123412347'])(
    'raises a bad checksum next to a keyword to 0.70: %s',
    (text) => expect(found(text, 'AADHAAR').map((s) => s.confidence)).toEqual([0.7]),
  );

  it('ignores a keyword outside the window', () => {
    const text = `Aadhaar ${'x '.repeat(30)}234123412347`;
    expect(found(text, 'AADHAAR')[0]!.confidence).toBe(0.35);
    expect(detectText(text, 'dom', { keywordWindow: 80 })[0]!.confidence).toBe(0.7);
  });

  it('does not treat "fluid" or "uuid" as the keyword uid', () => {
    expect(found('fluid uuid 234123412347')[0]!.confidence).toBe(0.35);
  });

  it.each(['1990 2341 2341 2346', '2024 2341 2341 2346', '2341 2341 2346 12/05/1990', '2341 2341 2346 5'])(
    'is not hidden by neighbouring digit groups: %s',
    (text) => expect(redacted(text)).toContainEqual({ kind: 'AADHAAR', value: '2341 2341 2346', confidence: 0.99 }),
  );

  it('does not match inside a longer digit run', () => {
    expect(found('9992341234123469999999', 'AADHAAR')).toEqual([]);
  });

  it('finds every occurrence', () => {
    expect(found('2341 2341 2346, 9999 9999 0019', 'AADHAAR')).toHaveLength(2);
  });
});

describe('Aadhaar virtual ID', () => {
  it('reports a Verhoeff-valid 16-digit number with no nested Aadhaar', () => {
    const digits = withVerhoeff('234123412341234');
    expect(found(digits)).toEqual([{ kind: 'AADHAAR_VID', value: digits, confidence: 0.99 }]);
  });

  it('matches the spaced form as one span', () => {
    const d = withVerhoeff('234123412341234');
    const text = `${d.slice(0, 4)} ${d.slice(4, 8)} ${d.slice(8, 12)} ${d.slice(12)}`;
    expect(redacted(text)).toEqual([{ kind: 'AADHAAR_VID', value: text, confidence: 0.99 }]);
  });
});

describe('cards', () => {
  it.each([
    ['4242424242424242'],
    ['4242 4242 4242 4242'],
    ['4242-4242-4242-4242'],
    ['5555555555554444'],
    ['378282246310005'],
    ['3782 822463 10005'],
    ['6521 1111 1111 1110'],
  ])('finds %s', (value) => {
    expect(found(`pay ${value} now`)).toEqual([{ kind: 'CARD', value, confidence: 0.99 }]);
  });

  it('finds a card followed by an expiry or CVV', () => {
    expect(redacted('4242 4242 4242 4242 123')).toEqual([
      { kind: 'CARD', value: '4242 4242 4242 4242', confidence: 0.99 },
    ]);
  });

  it.each(['4242424242424241', '1700000000000'])('ignores %s', (value) =>
    expect(found(value, 'CARD')).toEqual([]));
});

describe('PAN', () => {
  it.each(['ABCPE1234F', 'abcpe1234f'])('finds %s', (value) =>
    expect(found(`PAN ${value}`)).toEqual([{ kind: 'PAN', value, confidence: 0.99 }]));

  it.each(['ABCXE1234F', 'XABCPE1234F', 'ABCPE1234F9'])('ignores %s', (value) =>
    expect(found(value, 'PAN')).toEqual([]));
});

describe('contact and bank identifiers', () => {
  it.each<[Kind, string]>([
    ['EMAIL', 'asha.test+kyc@example.co.in'],
    ['PHONE', '+91 98765 43210'],
    ['PHONE', '9876543210'],
    ['PHONE', '+91-9876543210'],
    ['PHONE', '09876543210'],
    ['PHONE', '98765-43210'],
    ['UPI', 'name@okhdfcbank'],
    ['IFSC', 'HDFC0001234'],
  ])('%s: %s at 0.90', (kind, value) => {
    expect(found(`Use ${value}, please`)).toEqual([{ kind, value, confidence: 0.9 }]);
  });

  it('drops a sentence-ending full stop', () => {
    expect(found('Mail a@example.com.', 'EMAIL')[0]!.value).toBe('a@example.com');
    expect(found('Pay name@ybl.', 'UPI')[0]!.value).toBe('name@ybl');
  });

  it('prefers the phone reading of 91XXXXXXXXXX over an Aadhaar near miss', () => {
    expect(found('919876543210').map((s) => s.kind)).toEqual(['PHONE']);
  });

  it.each(['5876543210', '98765432101234567', 'Order 1234567890'])('is not a phone: %s', (text) =>
    expect(found(text, 'PHONE')).toEqual([]));
});

describe('API keys', () => {
  // Assembled at runtime so secret scanners do not flag the repository.
  const body = 'abcdefGHIJKL0123456789mnopQRST4567';
  it.each([
    ['sk-', `ant-api03-${body}`],
    ['sk-', `proj-${body}`],
    ['AKIA', 'ABCDEFGHIJKLMNOP'],
    ['ghp_', `${body}uv`],
    ['AIza', `${body}x`],
    ['xoxb-', `1234567890-${body}`],
    ['sk_live_', body],
    ['eyJ', `${body}.eyJ${body}.${body}`],
  ])('finds a %s key', (prefix, rest) => {
    const key = prefix + rest;
    expect(found(`key=${key} end`)).toEqual([{ kind: 'API_KEY', value: key, confidence: 0.95 }]);
  });
});

describe('general behaviour', () => {
  it('returns nothing for ordinary prose', () => {
    expect(found('The quick brown fox jumps over 13 lazy dogs in 2026.')).toEqual([]);
    expect(found('')).toEqual([]);
  });

  it('returns ordered spans without overlaps and keeps the source', () => {
    const text = 'PAN ABCPE1234F card 4242 4242 4242 4242 aadhaar 2341 2341 2346 mail a@example.com';
    const spans: Span[] = detectText(text, 'ocr');
    expect(spans.map((s) => s.kind)).toEqual(['PAN', 'CARD', 'AADHAAR', 'EMAIL']);
    let previousEnd = 0;
    for (const span of spans) {
      expect(span.start!).toBeGreaterThanOrEqual(previousEnd);
      expect(span.source).toBe('ocr');
      previousEnd = span.end!;
    }
  });

  it.each([
    ['spaced digits', '1 '.repeat(40_000)],
    ['letters then @', `${'a'.repeat(60_000)}@`],
    ['one digit run', '9'.repeat(60_000)],
    ['dotted labels', `${'a.'.repeat(30_000)}@`],
    ['email without a TLD', `a@${'a.'.repeat(30_000)}`],
    ['separators', `2341${' '.repeat(60_000)}`],
  ])('stays fast on hostile input: %s', (_name, text) => {
    const started = performance.now();
    detectText(text, 'dom');
    expect(performance.now() - started).toBeLessThan(500);
  });
});

/** Local brute force, so the fixture does not depend on the implementation's tables. */
function withVerhoeff(base: string): string {
  const match = Array.from({ length: 10 }, (_, d) => `${base}${d}`).filter(referenceVerhoeff);
  if (match.length !== 1) throw new Error('expected exactly one check digit');
  return match[0]!;
}

/** Verhoeff from the definition of the dihedral group D5 rather than lookup tables. */
function referenceVerhoeff(n: string): boolean {
  const multiply = (a: number, b: number): number => {
    if (a < 5) return b < 5 ? (a + b) % 5 : ((a + b) % 5) + 5;
    return b < 5 ? ((a - b + 5) % 5) + 5 : (a - b + 5) % 5;
  };
  const sigma = [1, 5, 7, 6, 2, 8, 3, 0, 9, 4];
  const permute = (times: number, digit: number) => {
    let result = digit;
    for (let i = 0; i < times; i++) result = sigma[result]!;
    return result;
  };
  return [...n].reverse().reduce((c, ch, i) => multiply(c, permute(i % 8, Number(ch))), 0) === 0;
}
