import { parseMsgResult, type Observation, type Span } from '@understudy/core';
import { idOf } from './ids';
import { labelOf, labelPieces, roleOf } from './label';
import { detectPieces } from './pieces';
import { scan, type ScannedItem } from './scan';
import { secrets } from './secrets';

const MAX_LABEL = 200;

export interface Segment {
  text: string;
  spans: Span[];
}

/** Sends raw segments to the worker and gets tokenized text back. */
export type Tokenize = (segments: Segment[]) => Promise<{ texts: string[]; verified: boolean }>;

/** What the agent sees of this page. Text leaves this function only after the worker has tokenized it. */
export async function snapshot(tokenize: Tokenize = tokenizeInWorker): Promise<Observation> {
  const started = performance.now();
  const { items, elements } = scan(document);
  const body = join([
    { text: `Title: ${document.title}`, spans: [] },
    // The query and fragment often carry identifiers, and the agent does not need them.
    { text: `URL: ${location.origin}${decodePath(location.pathname)}`, spans: [] },
    ...items.filter(isRendered).map(line),
  ]);
  const controls = elements.flatMap((el) => {
    const role = roleOf(el);
    return role && isVisible(el) ? [{ id: idOf(el), role, label: labelSegment(el) }] : [];
  });
  // Sent first, so that every secret this page has held is known when its echoes are removed.
  const known = secrets().map(wholeSegment);
  const scanMs = performance.now() - started;

  const { texts, verified } = await tokenize([...known, body, ...controls.map(({ label }) => label)]);
  const [text, ...labels] = texts.slice(known.length);
  if (!verified || text === undefined || labels.length !== controls.length) {
    throw new Error('The page could not be tokenized safely');
  }
  return {
    text,
    // Cut only after tokenizing: half an ID would no longer be recognised.
    elements: controls.map(({ id, role }, i) => ({ id, role, label: labels[i]!.slice(0, MAX_LABEL) })),
    verified,
    scanMs,
  };
}

async function tokenizeInWorker(segments: Segment[]): Promise<{ texts: string[]; verified: boolean }> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'tokenize', segments });
  return parseMsgResult(reply, 'tokenize_result');
}

function wholeSegment({ kind, value }: ReturnType<typeof secrets>[number]): Segment {
  return { text: value, spans: [{ kind, source: 'dom', confidence: 1, start: 0, end: value.length }] };
}

function labelSegment(el: Element): Segment {
  const pieces = labelPieces(el);
  return { text: pieces.join(' '), spans: detectPieces(pieces, 'separated') };
}

function line({ item, text, spans }: ScannedItem): Segment {
  const plain = spans.map(({ kind, source, confidence, start, end }) => ({ kind, source, confidence, start, end }));
  if (item.type !== 'field') return { text, spans: plain };
  const prefix = `[${idOf(item.el)}] ${labelOf(item.el)}: `;
  return { text: prefix + text, spans: shift(plain, prefix.length) };
}

function join(lines: readonly Segment[]): Segment {
  const parts: string[] = [];
  const spans: Span[] = [];
  let offset = 0;
  for (const entry of lines) {
    parts.push(entry.text);
    spans.push(...shift(entry.spans, offset));
    offset += entry.text.length + 1;
  }
  return { text: parts.join('\n'), spans };
}

/** Field spans without a value have no offsets and stay that way. */
function shift(spans: readonly Span[], by: number): Span[] {
  return spans.map((span) =>
    span.start === undefined || span.end === undefined ? span : { ...span, start: span.start + by, end: span.end + by },
  );
}

function isRendered({ item }: ScannedItem): boolean {
  return item.type === 'field' && item.el.type === 'hidden' ? false : isVisible(item.el);
}

function isVisible(el: Element): boolean {
  return el.checkVisibility({ checkVisibilityCSS: true });
}

/** Decodes what can be decoded. One malformed escape must not leave the rest of the path encoded. */
function decodePath(path: string): string {
  return path.replace(/(?:%[0-9a-f]{2})+/gi, (escaped) => {
    try {
      return decodeURIComponent(escaped);
    } catch {
      return escaped;
    }
  });
}
