import { detectText, KINDS, REDACTION_THRESHOLD, type Kind, type Span } from '@understudy/core';
import { labelOf } from './label';
import { walk, type Field, type Item, type TextRun, type Walked } from './walk';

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

const AUTOCOMPLETE_KINDS: Record<string, Kind> = {
  'current-password': 'PASSWORD',
  'new-password': 'PASSWORD',
  'cc-number': 'CARD',
  'cc-csc': 'CVV',
  'one-time-code': 'OTP',
};

/** Longest box that can be one part of a number entered in pieces. */
const MAX_SEGMENT_LENGTH = 6;

/** Fields once seen to be sensitive. A show-password toggle must not clear the flag. */
const flagged = new WeakMap<Element, Kind>();

export function flagField(el: Element, kind: string): void {
  const known = KINDS.find((k) => k === kind);
  if (known && !flagged.has(el)) flagged.set(el, known);
}

/** The kind a field is known to hold, from its attributes now or at any earlier time. */
export function sensitiveKind(el: Field): Kind | undefined {
  const kind = kindFromAttributes(el);
  if (kind) flagField(el, kind);
  return flagged.get(el);
}

function kindFromAttributes(el: Field): Kind | undefined {
  if (el.getAttribute('type')?.trim().toLowerCase() === 'password') return 'PASSWORD';
  const tokens = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  return tokens.map((token) => AUTOCOMPLETE_KINDS[token]).find((kind) => kind !== undefined);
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

function scanField(item: Item & { type: 'field' }, segmentKind: Kind | undefined): ScannedItem {
  const { el } = item;
  const text = valueOf(el);
  const kind = sensitiveKind(el) ?? segmentKind;
  if (kind) {
    const box = { start: 0, end: text.length };
    return { item, text, spans: [{ kind, source: 'dom', confidence: 1, el, ...(text !== '' && box) }] };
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
  const type = (el as HTMLInputElement).type;
  return ['checkbox', 'radio', 'hidden', 'file', 'image'].includes(type) ? '' : el.value;
}

/** Finds numbers entered in several short boxes, such as the 4-4-4 boxes many Aadhaar forms use. */
function segmentedFields(fields: readonly Field[]): Map<Field, Kind> {
  const found = new Map<Field, Kind>();
  let group: Field[] = [];
  const close = (): void => {
    const joined = group.map((el) => el.value).join('');
    const span = group.length > 1 ? detectText(joined, 'dom').find((s) => s.confidence >= REDACTION_THRESHOLD) : undefined;
    if (span) for (const el of group) if (el.value !== '') found.set(el, span.kind);
    group = [];
  };
  for (const field of fields) {
    const max = field.tagName === 'INPUT' ? (field as HTMLInputElement).maxLength : -1;
    if (max < 1 || max > MAX_SEGMENT_LENGTH) close();
    else group.push(field);
  }
  close();
  return found;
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
    let text = '';
    const positions: number[] = [];
    for (let i = 0; i < node.data.length; i++) {
      const ch = node.data[i]!;
      const isSpace = /[ \t\n\r\f]/.test(ch);
      if (isSpace && endsWithSpace) continue;
      text += isSpace ? ' ' : ch;
      positions.push(i);
      endsWithSpace = isSpace;
    }
    return { node, text, positions };
  });
}

function scanRun(item: TextRun): ScannedItem {
  const pieces = collapse(item.nodes);
  const text = pieces.map((piece) => piece.text).join('');
  // "2341" "2341" "2346" only match when joined; "Qty 3" "2341 2341 2346" only when kept apart.
  const spans = [...joinedSpans(text), ...(pieces.length > 1 ? separatedSpans(pieces) : [])];
  const unique = new Map(spans.map((span) => [`${span.kind} ${span.start} ${span.end}`, span]));
  return {
    item,
    text,
    spans: withoutShadowedNearMisses([...unique.values()]).map((span) => ({
      ...span,
      el: item.el,
      range: rangeOf(pieces, span.start ?? 0, span.end ?? 0),
    })),
  };
}

const joinedSpans = (text: string): Span[] => detectText(text, 'dom');

function separatedSpans(pieces: readonly Piece[]): Span[] {
  const separated = pieces.map((piece) => piece.text).join(' ');
  // Offsets in `separated` are ahead by one for every node boundary before them.
  const boundaries: number[] = [];
  let end = 0;
  for (const piece of pieces) {
    end += piece.text.length + 1;
    boundaries.push(end);
  }
  const toJoined = (offset: number): number => offset - boundaries.filter((boundary) => boundary <= offset).length;
  return detectText(separated, 'dom').map((span) => ({
    ...span,
    start: toJoined(span.start ?? 0),
    end: toJoined((span.end ?? 0) - 1) + 1,
  }));
}

/** A near miss that is part of a real detection is an artefact of joining, not evidence. */
function withoutShadowedNearMisses(spans: readonly Span[]): Span[] {
  const real = spans.filter((span) => span.confidence >= REDACTION_THRESHOLD);
  return spans.filter(
    (span) =>
      span.confidence >= REDACTION_THRESHOLD ||
      !real.some((r) => (r.start ?? 0) < (span.end ?? 0) && (span.start ?? 0) < (r.end ?? 0)),
  );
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
