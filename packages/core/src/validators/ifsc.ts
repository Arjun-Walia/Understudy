/** Four bank letters, a reserved zero, then a six-character branch code. */
export function isValidIFSC(s: string): boolean {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(s);
}
