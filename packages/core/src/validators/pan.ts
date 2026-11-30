/** AAAAA9999A, where the fourth letter names the holder type. */
export function isValidPAN(s: string): boolean {
  return /^[A-Z]{3}[PCHFATBLJG][A-Z][0-9]{4}[A-Z]$/.test(s);
}
