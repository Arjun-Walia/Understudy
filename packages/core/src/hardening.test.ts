import { beforeEach, describe, expect, it } from 'vitest';
import { detectText, REDACTION_THRESHOLD } from './detect/text';
import { redactText, rehydrate, TokenVault } from './vault/vault';
import { createScrubber, scrubKnownValues } from './vault/scrub';

/** Each test here reproduces a finding of the P0 security review. Do not weaken them. */

const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';

let vault: TokenVault;
beforeEach(() => {
  vault = new TokenVault();
});

const redactable = (text: string) =>
  detectText(text, 'dom')
    .filter((s) => s.confidence >= REDACTION_THRESHOLD)
    .map((s) => ({ kind: s.kind, value: text.slice(s.start, s.end) }));

describe('C1: tokens belong to the origin that showed the value', () => {
  it('a hostile page cannot own a value by showing it first', () => {
    for (let i = 0; i < 1000; i++) vault.tokenFor('CVV', String(i).padStart(3, '0'), EVIL);
    const token = vault.tokenFor('CVV', '737', BANK);
    expect(vault.resolve(token)).toMatchObject({ value: '737', origin: BANK });
    expect(rehydrate(token, vault, { origin: EVIL, allow: [] })).toMatchObject({ reason: 'origin_mismatch' });
  });

  it('the same value keeps one token per origin, and each works on its own site', () => {
    const a = vault.tokenFor('EMAIL', 'a@example.com', EVIL);
    const b = vault.tokenFor('EMAIL', 'A@example.com', BANK);
    expect(b).not.toBe(a);
    expect(vault.tokenFor('EMAIL', 'a@example.com', BANK)).toBe(b);
    expect(rehydrate(b, vault, { origin: BANK, allow: [] })).toMatchObject({ ok: true });
  });

  it('scrubbing mints a token for the page it cleans, never reusing a foreign one', () => {
    vault.recordRelease(vault.tokenFor('PASSWORD', 'correct-horse-9', EVIL), BANK);
    const out = scrubKnownValues('typed correct-horse-9', vault, BANK);
    const token = /\[\[PASSWORD_\d+\]\]/.exec(out)![0];
    expect(vault.resolve(token)).toMatchObject({ origin: BANK });
  });

  it('keeps numbering unique after a restart', () => {
    vault.tokenFor('PAN', 'ABCPE1234F', EVIL);
    vault.tokenFor('PAN', 'ABCPE1234F', BANK);
    const revived = TokenVault.fromSnapshot(JSON.parse(JSON.stringify(vault.snapshot())));
    expect(revived.tokenFor('PAN', 'AAAPL1234C', BANK)).toBe('[[PAN_3]]');
  });
});

describe('C4 and C5: digits glued to a known number do not hide it', () => {
  it.each([
    ['a digit before', '92341 2341 2346'],
    ['a digit after', '2341 2341 23467'],
    ['another value after', '234123412346234123412346'],
  ])('%s', (_name, text) => {
    vault.tokenFor('AADHAAR', '2341 2341 2346', BANK);
    expect(scrubKnownValues(text, vault, BANK)).not.toMatch(/2341\s?2341\s?2346/);
  });

  it('still needs boundaries for the short parts of a segmented number', () => {
    vault.tokenFor('AADHAAR', '9999', BANK);
    expect(scrubKnownValues('order 199990', vault, BANK)).toBe('order 199990');
    expect(scrubKnownValues('part 9999', vault, BANK)).toBe('part [[AADHAAR_1]]');
  });
});

describe('C6: realistic formatting', () => {
  const ZW = '​';
  it.each([
    ['EMAIL', `alice${ZW}@example${ZW}.com`],
    ['PAN', `ABC${ZW}PE12${ZW}34F`],
    ['AADHAAR', `23${ZW}41 2341 2346`],
    ['CARD', `42${'‍'}42424242424242`],
    ['EMAIL', 'alice@exa­mple.com'],
    ['PHONE', '(987) 654-3210'],
    ['PHONE', '+91 (98765) 43210'],
    ['PHONE', '987.654.3210'],
    ['AADHAAR', '2341.2341.2346'],
    ['AADHAAR', '2341/2341/2346'],
    ['AADHAAR', '2341·2341·2346'],
    ['AADHAAR', '2341_2341_2346'],
    ['AADHAAR', '2 3 4 1 2 3 4 1 2 3 4 6'],
    ['AADHAAR', '2\n3\n4\n1\n2\n3\n4\n1\n2\n3\n4\n6'],
    ['AADHAAR', '2-3-4-1-2-3-4-1-2-3-4-6'],
    ['CARD', '4 2 4 2 4 2 4 2 4 2 4 2 4 2 4 2'],
    ['PHONE', '9 8 7 6 5 4 3 2 1 0'],
    ['AADHAAR', '٢٣٤١ ٢٣٤١ ٢٣٤٦'],
    ['AADHAAR', '۲۳۴۱ ۲۳۴۱ ۲۳۴۶'],
    ['EMAIL', 'ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｃｏｍ'],
  ])('finds %s in %j as one exact span', (kind, value) => {
    const text = `x: ${value} !`;
    expect(redactable(text)).toEqual([{ kind, value }]);
  });

  it.each([
    'Due 12/05/2026, 10:30, 1,200 units, rev 4.1.2',
    'Scores 1 2 3 4 5 6 7 8 9 10 11 12',
    'Version 1.2.3.4 build 2026.11.30',
  ])('does not invent identifiers in %j', (text) => expect(redactable(text)).toEqual([]));

  it('scrubs a known value that a page splits with zero-width characters', () => {
    vault.tokenFor('PASSWORD', 'correct-horse-9', BANK);
    expect(scrubKnownValues(`is cor${ZW}rect-horse-9!`, vault, BANK)).toBe('is [[PASSWORD_1]]!');
  });

  it('redacts text that contains invisible characters without shifting offsets', () => {
    const text = `${ZW}${ZW}a ABCPE1234F b ${ZW}2341 2341 2346 c`;
    expect(redactText(text, detectText(text, 'dom'), vault, BANK)).toBe(
      `${ZW}${ZW}a [[PAN_1]] b ${ZW}[[AADHAAR_1]] c`,
    );
  });
});

describe('I2: a page cannot hide a value inside a fake token', () => {
  it('scrubs inside token-shaped text the vault did not mint', () => {
    vault.tokenFor('AADHAAR', '234123412346', BANK);
    expect(scrubKnownValues('[[ID_234123412346]]', vault, BANK)).not.toContain('234123412346');
  });
});

describe('I6: cost', () => {
  const timed = (task: () => void): number => {
    const started = performance.now();
    task();
    return performance.now() - started;
  };

  it('cleans many segments against many known values quickly', () => {
    for (let i = 0; i < 1000; i++) vault.tokenFor('EMAIL', `user${i}@example.com`, BANK);
    const texts = Array.from({ length: 1000 }, (_, i) => `row ${i} of the table`);
    expect(
      timed(() => {
        const scrub = createScrubber(vault, texts, BANK);
        texts.forEach((text) => scrub(text));
      }),
    ).toBeLessThan(300);
  });

  it('redacts 20 000 spans quickly', () => {
    const roomy = new TokenVault({ maxPerOrigin: 30_000 });
    const text = Array.from({ length: 20_000 }, (_, i) => `u${i}@example.com`).join(' ');
    const spans = detectText(text, 'dom');
    expect(timed(() => redactText(text, spans, roomy, BANK))).toBeLessThan(1500);
  });

  it('is not slowed by repeated JWT prefixes', () => {
    expect(timed(() => detectText('eyJ-'.repeat(125_000), 'dom'))).toBeLessThan(600);
  });

  it('refuses to grow without bound for one origin, and other origins keep working', () => {
    const small = new TokenVault({ maxPerOrigin: 3 });
    for (let i = 0; i < 3; i++) small.tokenFor('EMAIL', `${i}@example.com`, EVIL);
    expect(() => small.tokenFor('EMAIL', '4@example.com', EVIL)).toThrow(/too many/i);
    expect(small.tokenFor('EMAIL', '0@example.com', EVIL)).toBe('[[EMAIL_1]]');
    expect(small.tokenFor('EMAIL', 'me@example.com', BANK)).toBe('[[EMAIL_4]]');
  });
});

describe('M1: one site cannot poison the text of another', () => {
  it.each(['127', 'the', 'password', 'continue'])('leaves the ordinary word %j alone on another site', (word) => {
    vault.tokenFor('PASSWORD', word, EVIL);
    expect(scrubKnownValues(`Press ${word} now`, vault, BANK)).toBe(`Press ${word} now`);
  });

  it('still scrubs a short or ordinary secret on the site it belongs to', () => {
    vault.tokenFor('PASSWORD', 'password', BANK);
    expect(scrubKnownValues('you typed password', vault, BANK)).toBe('you typed [[PASSWORD_1]]');
  });

  it('lets no other site show a distinctive secret', () => {
    vault.tokenFor('PASSWORD', 'Tr0ub4dor&3', BANK);
    expect(() => scrubKnownValues('x Tr0ub4dor&3', vault, EVIL)).toThrow(/survived/);
  });
});
