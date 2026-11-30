import { project, TOKEN_SHAPE, type TokenVault } from '@understudy/core';

/** Same-length filler, so offsets hold. It matches no pattern and no keyword. */
const FILLER = '￼';

/** Looks like the brackets it replaces, has the same length, and is not a token. */
const INERT_BRACKETS = '⟦⟦';

/** Hides our own tokens from the detector. Otherwise the name in [[AADHAAR_1]] counts as an Aadhaar keyword. */
export function maskTokens(text: string, vault: TokenVault): string {
  return text.replace(new RegExp(TOKEN_SHAPE, 'g'), (token) =>
    vault.resolve(token) ? FILLER.repeat(token.length) : token,
  );
}

/** Disarms token-shaped text supplied by a page, so it can neither hide a value nor pose as a real token. */
export function disarmTokens(text: string): string {
  return text.replace(new RegExp(TOKEN_SHAPE, 'g'), (token) => INERT_BRACKETS + token.slice(INERT_BRACKETS.length));
}

/**
 * True when every known token is set apart from letters, digits and other tokens. Otherwise the typed
 * text could merge a value with something else, and its echo on the page would no longer be recognised.
 */
export function tokensStandAlone(text: string, vault: TokenVault): boolean {
  const visible = project(text).text;
  return [...visible.matchAll(new RegExp(TOKEN_SHAPE, 'g'))].every(({ 0: token, index }) => {
    if (!vault.resolve(token)) return true;
    const neighbours = visible.slice(Math.max(0, index - 1), index) + visible.charAt(index + token.length);
    return !/[\p{L}\p{N}[\]]/u.test(neighbours);
  });
}
