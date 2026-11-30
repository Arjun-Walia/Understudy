import type { LedgerEvent } from '@understudy/core';

const REFUSALS: Record<string, string> = {
  origin_mismatch: 'Refused: wrong site',
  needs_consent: 'Refused: needs your approval',
};

const DROPPED: Record<string, string> = {
  llm_error: 'The model could not be reached',
  max_steps: 'Stopped after the maximum number of steps',
  refusal: 'The model declined to continue',
  length: 'The model ran out of room',
};

/** One line for the ledger. Built from kinds, tokens and origins only, never from values. */
export function describeEvent({ kind, detail }: LedgerEvent): string {
  switch (kind) {
    case 'detected':
      return `Found ${detail.kind}`;
    case 'near_miss':
      return `Left alone: looks like ${detail.kind}, checksum fails`;
    case 'tokenized':
      return `Replaced with ${detail.token}`;
    case 'rehydrated':
      return Array.isArray(detail.tokens) ? `Entered ${detail.tokens.join(', ')}` : 'Entered a stored value';
    case 'refused':
      return REFUSALS[String(detail.reason)] ?? 'Refused';
    case 'egress':
      return `Sent ${detail.chars} characters to the model`;
    case 'leak_blocked':
      return `Blocked: ${detail.reason}`;
    case 'dropped':
      return [DROPPED[String(detail.reason)] ?? 'Ignored a message', detail.message].filter(Boolean).join(': ');
  }
}

export function timeOf({ ts }: Pick<LedgerEvent, 'ts'>): string {
  return new Date(ts).toLocaleTimeString('en-GB');
}
