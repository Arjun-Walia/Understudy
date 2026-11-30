/** Same-length filler, so offsets hold. It matches no pattern and no keyword. */
const FILLER = '￼';

/** Hides tokens from the detector. Otherwise the name in [[AADHAAR_1]] counts as an Aadhaar keyword. */
export function maskTokens(text: string): string {
  return text.replace(/\[\[[A-Z_]+_[0-9]+\]\]/g, (token) => FILLER.repeat(token.length));
}
