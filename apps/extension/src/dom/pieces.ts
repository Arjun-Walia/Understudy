import { detectText, REDACTION_THRESHOLD, type Span } from '@understudy/core';

/**
 * Detects in text made of several adjacent nodes, read both ways. "2341" "2341" "2346" only match when
 * run together; "Qty 3" "2341 2341 2346" only match when kept apart. Offsets refer to the pieces
 * concatenated ('joined') or separated by one space ('separated').
 */
export function detectPieces(pieces: readonly string[], output: 'joined' | 'separated'): Span[] {
  const joined = detectText(pieces.join(''), 'dom');
  const separated = pieces.length > 1 ? detectText(pieces.join(' '), 'dom') : [];
  const spans =
    output === 'joined'
      ? [...joined, ...separated.map((span) => move(span, toJoined(pieces)))]
      : [...separated, ...joined.map((span) => move(span, toSeparated(pieces)))];
  const unique = new Map(spans.map((span) => [`${span.kind} ${span.start} ${span.end}`, span]));
  return withoutShadowedNearMisses([...unique.values()]);
}

type Mapper = (offset: number) => number;

function move(span: Span, map: Mapper): Span {
  return { ...span, start: map(span.start ?? 0), end: map((span.end ?? 1) - 1) + 1 };
}

/** Every piece but the first is one character further along when pieces are separated. */
function toSeparated(pieces: readonly string[]): Mapper {
  const starts = startsOf(pieces, 0);
  return (offset) => offset + starts.filter((start, i) => i > 0 && start <= offset).length;
}

function toJoined(pieces: readonly string[]): Mapper {
  const starts = startsOf(pieces, 1);
  return (offset) => offset - starts.filter((start, i) => i > 0 && start <= offset).length;
}

function startsOf(pieces: readonly string[], gap: number): number[] {
  let offset = 0;
  return pieces.map((piece) => {
    const start = offset;
    offset += piece.length + gap;
    return start;
  });
}

/** A near miss that is part of a real detection is an artefact of reading it the other way. */
function withoutShadowedNearMisses(spans: readonly Span[]): Span[] {
  const real = spans.filter((span) => span.confidence >= REDACTION_THRESHOLD);
  return spans.filter(
    (span) =>
      span.confidence >= REDACTION_THRESHOLD ||
      !real.some((r) => (r.start ?? 0) < (span.end ?? 0) && (span.start ?? 0) < (r.end ?? 0)),
  );
}
