import { luhn } from '../../../packages/core/src/validators/luhn.ts';
import { verhoeff } from '../../../packages/core/src/validators/verhoeff.ts';

/** Small seeded generator, so every run on every machine measures the same samples. */
function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const HOLDERS = 'PCHFATBLJG';

/** Synthetic lines with and without private values. Nothing in here belongs to anyone. */
export function generateCorpus(seed, count) {
  const next = random(seed);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const digits = (n, first = '0123456789') =>
    pick(first) + Array.from({ length: n - 1 }, () => pick('0123456789')).join('');
  const withCheck = (base, isValid) => base + [...'0123456789'].find((d) => isValid(base + d));
  const group = (value, sep) => value.replace(/(.{4})(?=.)/g, `$1${sep}`);
  const separator = () => pick([' ', '-', '', '.']);

  const values = {
    AADHAAR: () => group(withCheck(digits(11, '23456789'), verhoeff), separator()),
    CARD: () => group(withCheck(`4${digits(14)}`, luhn), pick([' ', '-', ''])),
    PAN: () => `${pick(LETTERS)}${pick(LETTERS)}${pick(LETTERS)}${pick(HOLDERS)}${pick(LETTERS)}${digits(4)}${pick(LETTERS)}`,
    PHONE: () => `${pick(['+91 ', '', '0'])}${digits(5, '6789')}${pick([' ', '', '-'])}${digits(5)}`,
    EMAIL: () => `user${digits(4)}@example.${pick(['com', 'in', 'co.in'])}`,
    UPI: () => `user${digits(4)}@${pick(['okhdfcbank', 'ybl', 'oksbi'])}`,
    IFSC: () => `${pick(['HDFC', 'SBIN', 'ICIC'])}0${digits(6)}`,
  };
  const sentences = [(v) => `Please use ${v} for this request.`, (v) => `Reference: ${v}`, (v) => `${v} was entered.`];

  // Ordinary numbers that look like IDs. They are not filtered, so chance matches count against us.
  const ordinary = [
    () => `Order ${digits(12, '123456789')} has shipped`,
    () => `Logged at 2026${digits(2, '01')}${digits(2, '012')}${digits(4, '012')}`,
    () => `Tracking ${group(digits(12, '123456789'), ' ')}`,
    () => `Invoice ${digits(10, '12345')} is due`,
    () => `Amount 1,${digits(2)},${digits(3)}.00 on 12/05/2026`,
    () => `Build 4.1.${digits(3)} finished in ${digits(3)} ms`,
  ];

  return Array.from({ length: count }, (_, i) => {
    if (i % 2 === 1) return { text: pick(ordinary)(), kind: null };
    const kind = pick(Object.keys(values));
    const value = values[kind]();
    const text = pick(sentences)(value);
    const start = text.indexOf(value);
    return { text, kind, start, end: start + value.length };
  });
}
