export type NameAnswer = 'yes' | 'no' | 'unsure';

/** Compares two printed names. Case, punctuation and word order do not count. */
export function compareNames(a: string, b: string): NameAnswer {
  const [short, long] = [wordsOf(a), wordsOf(b)].toSorted((x, y) => x.length - y.length) as [string[], string[]];
  if (short.length === 0) return 'no';
  if (short.join(' ') === long.join(' ')) return 'yes';
  return pairsUp(short, long) ? 'unsure' : 'no';
}

/**
 * True when every word finds a partner of its own: the same word, or one of the two is its initial.
 * Bipartite matching by augmenting paths. Trying out every pairing would take hours on a name that
 * somebody made of twelve equal initials, and this runs in the worker that guards everything else.
 */
function pairsUp(short: readonly string[], long: readonly string[]): boolean {
  const partnerOf = new Map<number, number>();

  const seat = (word: number, tried: Set<number>): boolean =>
    long.some((other, seatIndex) => {
      if (tried.has(seatIndex) || !isPair(short[word]!, other)) return false;
      tried.add(seatIndex);
      const sitting = partnerOf.get(seatIndex);
      if (sitting !== undefined && !seat(sitting, tried)) return false;
      partnerOf.set(seatIndex, word);
      return true;
    });

  return short.every((_, word) => seat(word, new Set()));
}

function isPair(a: string, b: string): boolean {
  return a === b || (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b));
}

function wordsOf(name: string): string[] {
  const words = name.normalize('NFC').toUpperCase().replace(/['’]/g, '').match(/[\p{L}\p{M}]+/gu) ?? [];
  return words.toSorted();
}
