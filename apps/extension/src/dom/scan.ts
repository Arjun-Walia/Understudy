import { detectText, type Kind, type Span } from '@understudy/core';
import { labelOf } from './label';
import { detectPieces } from './pieces';
import { remember, sensitiveKind } from './secrets';
import { segmentedFields } from './segments';
import { walk, type Field, type FieldItem, type Item, type TextRun, type Walked } from './walk';

export type DomSpan = Span & { el: Element; range?: Range };

export interface ScannedItem {
  item: Item;
  /** The text of the item as a reader sees it, with whitespace collapsed. */
  text: string;
  spans: DomSpan[];
}

export interface Scan extends Pick<Walked, 'elements' | 'roots'> {
  items: ScannedItem[];
}

/** Every detection under `root`, near misses included. */
export function scanDom(root: ParentNode): DomSpan[] {
  return scan(root).items.flatMap((item) => item.spans);
}

export function scan(root: Node): Scan {
  const { items, elements, roots } = walk(root);
  const segmented = segmentedFields(items.flatMap((item) => (item.type === 'field' ? [item.el] : [])));
  const scanned = items.map((item): ScannedItem => {
    if (item.type === 'field') return scanField(item, segmented.get(item.el));
    if (item.type === 'text') return scanRun(item);
    const spans = detectText(item.text, 'dom').map((span) => ({ ...span, el: item.el }));
    return { item, text: item.text, spans };
  });
  return { items: scanned, elements, roots };
}

function scanField(item: FieldItem, segmentKind: Kind | undefined): ScannedItem {
  const { el } = item;
  const text = valueOf(el);
  const kind = sensitiveKind(el);
  if (kind) remember(el, kind);
  if (kind ?? segmentKind) {
    const whole = text === '' ? {} : { start: 0, end: text.length };
    return { item, text, spans: [{ kind: (kind ?? segmentKind)!, source: 'dom', confidence: 1, el, ...whole }] };
  }
  // The label sits next to the value, so let it act as context for a number whose checksum fails.
  const prefix = `${labelOf(el)}: `;
  const spans = detectText(prefix + text, 'dom').flatMap((span): DomSpan[] => {
    const start = (span.start ?? 0) - prefix.length;
    const end = (span.end ?? 0) - prefix.length;
    return end <= 0 ? [] : [{ ...span, start: Math.max(0, start), end, el }];
  });
  return { item, text, spans };
}

export function valueOf(el: Field): string {
  if (el.tagName === 'SELECT') {
    return [...(el as HTMLSelectElement).selectedOptions].map((option) => option.text).join(', ');
  }
  return ['checkbox', 'radio', 'hidden', 'file', 'image'].includes(el.type) ? '' : el.value;
}

/** Collapsed text of one node, and where each kept character sits in the node's data. */
interface Piece {
  node: Text;
  text: string;
  positions: number[];
}

function collapse(nodes: readonly Text[]): Piece[] {
  let endsWithSpace = true;
  return nodes.map((node) => {
    const chars: string[] = [];
    const positions: number[] = [];
    for (let i = 0; i < node.data.length; i++) {
      const ch = node.data[i]!;
      const isSpace = /[ \t\n\r\f]/.test(ch);
      if (isSpace && endsWithSpace) continue;
      chars.push(isSpace ? ' ' : ch);
      positions.push(i);
      endsWithSpace = isSpace;
    }
    return { node, text: chars.join(''), positions };
  });
}

function scanRun(item: TextRun): ScannedItem {
  const pieces = collapse(item.nodes).filter(({ text }) => text !== '');
  const texts = pieces.map(({ text }) => text);
  const spans = detectPieces(texts, 'joined').map((span) => ({
    ...span,
    el: item.el,
    range: rangeOf(pieces, span.start ?? 0, span.end ?? 0),
  }));
  return { item, text: texts.join(''), spans };
}

function rangeOf(pieces: readonly Piece[], start: number, end: number): Range {
  const range = new Range();
  let offset = 0;
  for (const { node, text, positions } of pieces) {
    const from = start - offset;
    const to = end - 1 - offset;
    if (from >= 0 && from < text.length) range.setStart(node, positions[from]!);
    if (to >= 0 && to < text.length) range.setEnd(node, positions[to]! + 1);
    offset += text.length;
  }
  return range;
}
