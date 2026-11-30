import type { Box } from '@understudy/core';

export interface Word {
  text: string;
  /** 0 to 1. */
  confidence: number;
  box: Box;
}

export interface Line {
  text: string;
  confidence: number;
  box: Box;
}

/** Groups words whose middles lie on one line, top to bottom and left to right. */
export function linesOf(words: readonly Word[]): Line[] {
  const rows = words
    .toSorted((a, b) => middle(a.box) - middle(b.box))
    .reduce<Word[][]>((groups, word) => {
      const row = groups.at(-1);
      const isSameRow = row && Math.abs(middle(row[0]!.box) - middle(word.box)) < Math.min(row[0]!.box.h, word.box.h) / 2;
      return isSameRow ? [...groups.slice(0, -1), [...row, word]] : [...groups, [word]];
    }, []);
  return rows.flatMap((row) => split(row.toSorted((a, b) => a.box.x - b.box.x)).map(lineOf));
}

/** The first thing that `pattern` finds, as a line of its own. */
export function first(lines: readonly Line[], pattern: RegExp): Line | undefined {
  for (const line of lines) {
    const match = pattern.exec(line.text);
    if (match) return { ...line, text: match[1] ?? match[0] };
  }
  return undefined;
}

/** What `pattern` finds after the label on its line, or on the next one. */
export function labelled(lines: readonly Line[], label: RegExp, pattern: RegExp): Line | undefined {
  const index = lines.findIndex(({ text }) => label.test(text));
  if (index < 0) return undefined;
  const line = lines[index]!;
  const match = label.exec(line.text)!;
  const rest = { ...line, text: line.text.slice(match.index + match[0].length) };
  return first([rest, ...lines.slice(index + 1, index + 2)], pattern);
}

/** The nearest line above that shares the left edge, so a title or a stamp is not taken for a name. */
export function above(lines: readonly Line[], index: number): Line | undefined {
  const { box } = lines[index]!;
  const line = lines.slice(0, index).findLast((other) => Math.abs(other.box.x - box.x) <= box.h * 2);
  return line && box.y - line.box.y <= box.h * 4 ? line : undefined;
}

/** A wide gap separates columns that only happen to be at the same height. */
function split(row: readonly Word[]): Word[][] {
  return row.reduce<Word[][]>((parts, word) => {
    const last = parts.at(-1)?.at(-1);
    const isNear = last && word.box.x - (last.box.x + last.box.w) < Math.max(last.box.h, word.box.h) * 3;
    return isNear ? [...parts.slice(0, -1), [...parts.at(-1)!, word]] : [...parts, [word]];
  }, []);
}

function lineOf(words: readonly Word[]): Line {
  return {
    text: words.map(({ text }) => text).join(' '),
    confidence: Math.min(...words.map(({ confidence }) => confidence)),
    box: words[0]!.box,
  };
}

function middle({ y, h }: Box): number {
  return y + h / 2;
}
