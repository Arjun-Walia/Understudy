/** Makes text literal inside a regular expression. */
export function escape(literal: string): string {
  // A hyphen may not be escaped outside a class, and unescaped it would be a range inside one.
  return literal.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replaceAll('-', '\\x2d');
}

/** Matches text in any case, without making the whole expression case-insensitive. */
export function caseless(text: string): string {
  return [...text].map(anyCase).join('');
}

function anyCase(ch: string): string {
  const [upper, lower] = [ch.toUpperCase(), ch.toLowerCase()];
  return upper !== lower && upper.length === 1 && lower.length === 1 ? `[${upper}${lower}]` : escape(ch);
}
