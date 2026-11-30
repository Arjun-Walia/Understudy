import { describe, expect, it } from 'vitest';
import { detectPieces } from './pieces';

const values = (pieces: string[], output: 'joined' | 'separated') => {
  const text = pieces.join(output === 'joined' ? '' : ' ');
  return detectPieces(pieces, output)
    .filter((s) => s.confidence >= 0.6)
    .map((s) => text.slice(s.start, s.end));
};

describe('detectPieces', () => {
  it.each([
    [['2341', '2341', '2346'], '234123412346', '2341 2341 2346'],
    [['23', '41 2341', ' 2346'], '2341 2341 2346', '23 41 2341  2346'],
    [['Qty 3', '2341 2341 2346'], '2341 2341 2346', '2341 2341 2346'],
    [['a', 'b', 'x 2341 2341 2346 y', 'c'], '2341 2341 2346', '2341 2341 2346'],
    [['', '2341 2341 2346', ''], '2341 2341 2346', '2341 2341 2346'],
  ])('%j', (pieces, joined, separated) => {
    expect(values(pieces, 'joined')).toContain(joined);
    expect(values(pieces, 'separated')).toContain(separated);
  });

  it('keeps offsets inside the text for every reading', () => {
    const pieces = ['1', '9876543210', '2', 'a@example.com', '3'];
    for (const output of ['joined', 'separated'] as const) {
      const length = pieces.join(output === 'joined' ? '' : ' ').length;
      for (const { start, end } of detectPieces(pieces, output)) {
        expect(start!).toBeGreaterThanOrEqual(0);
        expect(end!).toBeLessThanOrEqual(length);
        expect(start!).toBeLessThan(end!);
      }
    }
  });

  it('drops a near miss that only exists because real digits were run together', () => {
    const spans = detectPieces(['2341 2341 2346'], 'joined');
    expect(spans).toHaveLength(1);
  });
});
