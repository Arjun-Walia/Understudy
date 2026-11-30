import { describe, expect, it } from 'vitest';
import { isValidAadhaar } from './aadhaar';
import { isValidIFSC } from './ifsc';
import { luhn } from './luhn';
import { isValidPAN } from './pan';
import { isValidUPI } from './upi';
import { verhoeff } from './verhoeff';

describe('verhoeff', () => {
  it.each([
    ['2363', true], // the textbook example: 236 with check digit 3
    ['2364', false],
    ['', false],
    ['23a3', false],
  ])('%s -> %s', (value, expected) => expect(verhoeff(value)).toBe(expected));

  it('catches every single-digit error', () => {
    const valid = '234123412346';
    for (let i = 0; i < valid.length; i++) {
      for (let d = 0; d <= 9; d++) {
        if (String(d) === valid[i]) continue;
        expect(verhoeff(valid.slice(0, i) + d + valid.slice(i + 1))).toBe(false);
      }
    }
  });

  it('catches every adjacent transposition of different digits', () => {
    const valid = '234123412346';
    for (let i = 0; i < valid.length - 1; i++) {
      const a = valid[i]!;
      const b = valid[i + 1]!;
      if (a === b) continue;
      expect(verhoeff(valid.slice(0, i) + b + a + valid.slice(i + 2))).toBe(false);
    }
  });
});

describe('isValidAadhaar', () => {
  it.each([
    ['234123412346', true], // python-stdnum documented example
    ['2341 2341 2346', true],
    ['2341-2341-2346', true],
    ['999999990019', true], // UIDAI sandbox number, listed by @prashanttiw/pramana
    ['123456789012', false], // leading 1
    ['034123412346', false], // leading 0
    ['234123412347', false], // bad check digit
    ['23412341234', false],
    ['2341234123461', false],
    ['2341x2341x2346', false],
    ['', false],
  ])('%s -> %s', (value, expected) => expect(isValidAadhaar(value)).toBe(expected));
});

describe('isValidPAN', () => {
  it.each([
    ['ABCPE1234F', true],
    ['ABCXE1234F', false], // X is not an entity letter
    ['ABCP1234EF', false],
    ['ABCPE1234', false],
    ['abcpe1234f', false],
    [' ABCPE1234F', false],
  ])('%s -> %s', (value, expected) => expect(isValidPAN(value)).toBe(expected));

  it.each([...'PCHFATBLJG'])('accepts entity letter %s', (letter) =>
    expect(isValidPAN(`ABC${letter}E1234F`)).toBe(true));
});

describe('luhn', () => {
  it.each([
    ['4242424242424242', true],
    ['4242 4242 4242 4242', true],
    ['378282246310005', true],
    ['4242424242424241', false],
    ['', false],
    ['4242a', false],
  ])('%s -> %s', (value, expected) => expect(luhn(value)).toBe(expected));
});

describe('isValidIFSC', () => {
  it.each([
    ['HDFC0001234', true],
    ['SBIN0ABC123', true],
    ['HDFC1001234', false], // fifth character must be zero
    ['HDF00001234', false],
    ['HDFC000123', false],
  ])('%s -> %s', (value, expected) => expect(isValidIFSC(value)).toBe(expected));
});

describe('isValidUPI', () => {
  it.each([
    ['name@okhdfcbank', true],
    ['9876543210@ybl', true],
    ['first.last-1@oksbi', true],
    ['user@example.com', false], // an email, not a VPA
    ['@okhdfcbank', false],
    ['name@', false],
    ['na me@ybl', false],
  ])('%s -> %s', (value, expected) => expect(isValidUPI(value)).toBe(expected));
});
