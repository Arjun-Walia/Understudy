import { beforeEach, describe, expect, it } from 'vitest';
import { detectText } from '../detect/text';
import { scrubKnownValues } from './scrub';
import { redactText, rehydrate, TokenVault } from './vault';

const BANK = 'https://bank.test';
const EVIL = 'https://evil.test';
const AADHAAR = '2341 2341 2346';
const OTHER_AADHAAR = '9999 9999 0019';

let vault: TokenVault;
beforeEach(() => {
  vault = new TokenVault();
});

describe('TokenVault.tokenFor', () => {
  it('gives the same value the same token', () => {
    expect(vault.tokenFor('AADHAAR', AADHAAR, BANK)).toBe('[[AADHAAR_1]]');
    expect(vault.tokenFor('AADHAAR', AADHAAR, BANK)).toBe('[[AADHAAR_1]]');
  });

  it('numbers a different value separately, per kind', () => {
    vault.tokenFor('AADHAAR', AADHAAR, BANK);
    expect(vault.tokenFor('AADHAAR', OTHER_AADHAAR, BANK)).toBe('[[AADHAAR_2]]');
    expect(vault.tokenFor('PAN', 'ABCPE1234F', BANK)).toBe('[[PAN_1]]');
  });

  it.each([
    ['AADHAAR', '2341 2341 2346', '2341-2341-2346'],
    ['AADHAAR', '2341 2341 2346', '२३४१२३४१२३४६'],
    ['CARD', '4242424242424242', '4242 4242 4242 4242'],
    ['PAN', 'ABCPE1234F', 'abcpe1234f'],
    ['EMAIL', 'A@Example.com', 'a@example.com'],
    ['PHONE', '98765 43210', '+91 98765-43210'],
  ] as const)('treats two spellings of one %s as the same value', (kind, a, b) => {
    expect(vault.tokenFor(kind, b, BANK)).toBe(vault.tokenFor(kind, a, BANK));
  });

  it('keeps passwords case-sensitive', () => {
    expect(vault.tokenFor('PASSWORD', 'Hunter2!', BANK)).not.toBe(vault.tokenFor('PASSWORD', 'hunter2!', BANK));
  });

  it('is not rebound when another site shows the same value', () => {
    const token = vault.tokenFor('AADHAAR', AADHAAR, BANK);
    vault.tokenFor('AADHAAR', AADHAAR, EVIL);
    expect(vault.resolve(token)).toEqual({ value: AADHAAR, kind: 'AADHAAR', origin: BANK });
  });

  it('is not confused by object prototype keys', () => {
    expect(vault.resolve('__proto__')).toBeUndefined();
    expect(vault.resolve('constructor')).toBeUndefined();
  });

  it('forgets everything on clear, including consent', () => {
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    vault.grantConsent(token);
    vault.clear();
    expect(vault.resolve(token)).toBeUndefined();
    vault.tokenFor('PASSWORD', 'other-pass', BANK);
    expect(rehydrate(token, vault, { origin: BANK, allow: [] })).toMatchObject({ reason: 'needs_consent' });
  });
});

describe('TokenVault snapshots', () => {
  it('survives a service worker restart with numbering and consent intact', () => {
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    vault.grantConsent(token);
    const revived = TokenVault.fromSnapshot(JSON.parse(JSON.stringify(vault.snapshot())));
    expect(rehydrate(token, revived, { origin: BANK, allow: [] })).toEqual({ ok: true, text: 'hunter2!' });
    expect(revived.tokenFor('PASSWORD', 'next-pass', BANK)).toBe('[[PASSWORD_2]]');
  });

  it.each([undefined, null, 'x', { entries: 'bad' }, { entries: [{ token: 1 }] }])(
    'rejects a malformed snapshot: %j',
    (raw) => expect(() => TokenVault.fromSnapshot(raw)).toThrow(/vault snapshot/i),
  );
});

describe('redactText', () => {
  it('replaces spans without shifting later offsets', () => {
    const text = `A ${AADHAAR}, P ABCPE1234F, A ${OTHER_AADHAAR}`;
    expect(redactText(text, detectText(text, 'dom'), vault, BANK)).toBe(
      'A [[AADHAAR_1]], P [[PAN_1]], A [[AADHAAR_2]]',
    );
  });

  it('leaves near misses below the threshold alone', () => {
    const text = 'Order #234123412347';
    expect(redactText(text, detectText(text, 'dom'), vault, BANK)).toBe(text);
  });

  it('ignores spans without text offsets and rejects offsets outside the text', () => {
    expect(redactText('abc', [{ kind: 'FACE', source: 'face', confidence: 1 }], vault, BANK)).toBe('abc');
    expect(() =>
      redactText('abc', [{ kind: 'PAN', source: 'dom', confidence: 1, start: 0, end: 9 }], vault, BANK),
    ).toThrow(RangeError);
  });

  it('redacts the union when spans overlap, leaving no tail behind', () => {
    const spans = [
      { kind: 'PASSWORD', source: 'dom', confidence: 1, start: 0, end: 6 },
      { kind: 'AADHAAR', source: 'dom', confidence: 0.99, start: 4, end: 10 },
    ] as const;
    const out = redactText('0123456789 ok', [...spans], vault, BANK);
    expect(out).toBe('[[PASSWORD_1]] ok');
    expect(vault.resolve('[[PASSWORD_1]]')?.value).toBe('0123456789');
  });
});

describe('rehydrate', () => {
  const redact = (text: string, origin = BANK) => redactText(text, detectText(text, 'dom'), vault, origin);

  it('round-trips on the same origin', () => {
    const text = `A ${AADHAAR}, card 4242 4242 4242 4242, A ${OTHER_AADHAAR}`;
    expect(rehydrate(redact(text), vault, { origin: BANK, allow: [] })).toEqual({ ok: true, text });
  });

  it('refuses a different origin and reveals nothing', () => {
    const result = rehydrate(redact(AADHAAR), vault, { origin: EVIL, allow: [] });
    expect(result).toEqual({ ok: false, reason: 'origin_mismatch', token: '[[AADHAAR_1]]' });
    expect(JSON.stringify(result)).not.toContain('2341');
  });

  it.each([
    'http://bank.test',
    'https://bank.test:8443',
    'https://bank.test.evil.test',
    'https://sub.bank.test',
    'null',
    '',
  ])('compares origins exactly: %s is refused', (origin) => {
    expect(rehydrate(redact(AADHAAR), vault, { origin, allow: [] })).toMatchObject({ reason: 'origin_mismatch' });
  });

  it('never matches the opaque origin, even against itself or the allowlist', () => {
    const tokenized = redact(AADHAAR, 'null');
    expect(rehydrate(tokenized, vault, { origin: 'null', allow: ['null'] })).toMatchObject({
      ok: false,
      reason: 'origin_mismatch',
    });
  });

  it('accepts an allowlisted origin', () => {
    expect(rehydrate(redact(AADHAAR), vault, { origin: EVIL, allow: [EVIL] })).toEqual({ ok: true, text: AADHAAR });
  });

  it('leaves an unknown token unchanged', () => {
    expect(rehydrate('x [[AADHAAR_9]] y', vault, { origin: BANK, allow: [] })).toEqual({
      ok: true,
      text: 'x [[AADHAAR_9]] y',
    });
  });

  it('refuses the whole text when any one token fails', () => {
    vault.tokenFor('PAN', 'ABCPE1234F', EVIL);
    expect(rehydrate(`${redact(AADHAAR)} [[PAN_1]]`, vault, { origin: BANK, allow: [] })).toEqual({
      ok: false,
      reason: 'origin_mismatch',
      token: '[[PAN_1]]',
    });
  });

  it('asks for consent before the first password use', () => {
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    expect(rehydrate(token, vault, { origin: BANK, allow: [] })).toEqual({ ok: false, reason: 'needs_consent', token });
    vault.grantConsent(token);
    expect(rehydrate(token, vault, { origin: BANK, allow: [] })).toEqual({ ok: true, text: 'hunter2!' });
  });

  it('reports the origin refusal first, so consent is never requested for the wrong site', () => {
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    expect(rehydrate(token, vault, { origin: EVIL, allow: [] })).toMatchObject({ reason: 'origin_mismatch' });
  });

  it('asks again when a consented password is used on another allowed origin', () => {
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    vault.grantConsent(token);
    expect(rehydrate(token, vault, { origin: EVIL, allow: [EVIL] })).toMatchObject({ reason: 'needs_consent' });
    vault.grantConsent(token, EVIL);
    expect(rehydrate(token, vault, { origin: EVIL, allow: [EVIL] })).toMatchObject({ ok: true });
  });

  it('ignores consent for an unknown token', () => {
    vault.grantConsent('[[PASSWORD_1]]');
    const token = vault.tokenFor('PASSWORD', 'hunter2!', BANK);
    expect(rehydrate(token, vault, { origin: BANK, allow: [] })).toMatchObject({ reason: 'needs_consent' });
  });

  it('does not expand tokens hidden inside a value or treat $ patterns specially', () => {
    vault.tokenFor('PASSWORD', "a$&$1[[PAN_1]]", BANK);
    vault.tokenFor('PAN', 'ABCPE1234F', BANK);
    vault.grantConsent('[[PASSWORD_1]]');
    expect(rehydrate('[[PASSWORD_1]]', vault, { origin: BANK, allow: [] })).toEqual({
      ok: true,
      text: "a$&$1[[PAN_1]]",
    });
  });
});

describe('scrubKnownValues', () => {
  it('tokenizes a password that a page mirrors as plain text', () => {
    vault.tokenFor('PASSWORD', 'correct horse', BANK);
    expect(scrubKnownValues('You typed: correct horse!', vault, BANK)).toBe('You typed: [[PASSWORD_1]]!');
  });

  it('catches another formatting of a known number', () => {
    vault.tokenFor('AADHAAR', AADHAAR, BANK);
    expect(scrubKnownValues('n=234123412346', vault, BANK)).toBe('n=[[AADHAAR_1]]');
    expect(scrubKnownValues('n=2341.2341.2346', vault, BANK)).toBe('n=[[AADHAAR_1]]');
  });

  it('replaces short secrets only as whole words', () => {
    vault.tokenFor('CVV', '123', BANK);
    expect(scrubKnownValues('cvv 123, order 91234', vault, BANK)).toBe('cvv [[CVV_1]], order 91234');
  });

  it('prefers the longest value and never rewrites inside a token', () => {
    vault.tokenFor('PASSWORD', 'PASSWORD', BANK);
    vault.tokenFor('PASSWORD', 'PASSWORD-long', BANK);
    expect(scrubKnownValues('[[PASSWORD_2]] PASSWORD-long PASSWORD', vault, BANK)).toBe(
      '[[PASSWORD_2]] [[PASSWORD_2]] [[PASSWORD_1]]',
    );
  });

  it('treats regex characters in a secret literally', () => {
    vault.tokenFor('PASSWORD', 'p.*(x)+[a]$&', BANK);
    expect(scrubKnownValues('= p.*(x)+[a]$& =', vault, BANK)).toBe('= [[PASSWORD_1]] =');
    expect(scrubKnownValues('paaax', vault, BANK)).toBe('paaax');
  });
});
