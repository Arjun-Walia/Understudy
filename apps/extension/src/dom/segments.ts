import { detectText, REDACTION_THRESHOLD, type Kind } from '@understudy/core';
import { sensitiveKind } from './secrets';
import type { Field } from './walk';

/** Longest box that can be one part of a value entered in pieces. */
const MAX_BOX = 6;

/** Digits in the shortest and longest number worth looking for across boxes. */
const MIN_NUMBER = 10;
const MAX_NUMBER = 19;

/** This many one-character boxes in a row can only be a code. */
const MIN_CODE_BOXES = 4;

/** Finds values entered across several short boxes, such as the 4-4-4 boxes of many Aadhaar forms. */
export function segmentedFields(fields: readonly Field[]): Map<Field, Kind> {
  const found = new Map<Field, Kind>();
  const flag = (el: Field, kind: Kind): void => {
    if (!found.has(el)) found.set(el, kind);
  };
  for (const group of groupsOf(fields)) {
    flagNumbers(group, flag);
    flagNeighbours(group, flag);
    flagCodes(group, flag);
  }
  return found;
}

type Flag = (el: Field, kind: Kind) => void;

const boxLength = (el: Field): number => (el.tagName === 'INPUT' ? (el as HTMLInputElement).maxLength : -1);

/** Runs of short boxes. Hidden fields between them do not break a run: the user does not see them. */
function groupsOf(fields: readonly Field[]): Field[][] {
  const groups: Field[][] = [[]];
  for (const field of fields) {
    if (field.type === 'hidden') continue;
    const length = boxLength(field);
    if (length >= 1 && length <= MAX_BOX) groups.at(-1)!.push(field);
    else groups.push([]);
  }
  return groups.filter((group) => group.length > 1);
}

/** Other short boxes (expiry, CVV, postal code) often follow, so every stretch of the run is tried. */
function flagNumbers(group: readonly Field[], flag: Flag): void {
  for (let from = 0; from < group.length; from++) {
    let joined = '';
    for (let to = from; to < group.length && joined.length <= MAX_NUMBER; to++) {
      joined += group[to]!.value.trim();
      if (joined.length < MIN_NUMBER || joined.length > MAX_NUMBER) continue;
      const match = detectText(joined, 'dom').find(
        ({ start, end, confidence }) =>
          start === 0 && end === joined.length && confidence >= REDACTION_THRESHOLD,
      );
      if (match) for (const el of group.slice(from, to + 1)) flag(el, match.kind);
    }
  }
}

/** Pages often mark only the first box of a code, so the mark spreads to boxes of the same size. */
function flagNeighbours(group: readonly Field[], flag: Flag): void {
  for (const [i, el] of group.entries()) {
    const kind = sensitiveKind(el);
    if (!kind) continue;
    const isSame = (other: Field | undefined): other is Field =>
      other !== undefined && boxLength(other) === boxLength(el);
    for (let j = i + 1; isSame(group[j]); j++) flag(group[j]!, kind);
    for (let j = i - 1; isSame(group[j]); j--) flag(group[j]!, kind);
  }
}

function flagCodes(group: readonly Field[], flag: Flag): void {
  let run: Field[] = [];
  for (const el of [...group, undefined]) {
    if (el && boxLength(el) === 1) {
      run.push(el);
      continue;
    }
    if (run.length >= MIN_CODE_BOXES) for (const box of run) flag(box, 'OTP');
    run = [];
  }
}
