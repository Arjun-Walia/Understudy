/** A UPI virtual payment address: name@handle, where the handle has no dot. */
export function isValidUPI(s: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}@[A-Za-z][A-Za-z0-9]{1,63}$/.test(s);
}
