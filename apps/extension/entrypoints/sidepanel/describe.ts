import type { LedgerEvent } from '@understudy/core';

const REFUSALS: Record<string, string> = {
  origin_mismatch: 'Refused: wrong site',
  needs_consent: 'Held for your approval',
  wrong_field: 'Refused: this box does not ask for it',
};

const DROPPED: Record<string, string> = {
  llm_error: 'The model could not be reached',
  max_steps: 'Stopped after the maximum number of steps',
  refusal: 'The model declined to continue',
  length: 'The model ran out of room',
};

const CHECK_REFUSALS: Record<string, string> = {
  limit_reached: 'Not answered: the limit is reached',
  not_a_document_value: 'Not answered: not a value of a card added for this site',
  error: 'Not answered: the question failed',
};

/** Refusals that stopped something. Waiting for the user's own approval is not one of them. */
export function isAlarm({ kind, detail }: LedgerEvent): boolean {
  return kind === 'leak_blocked' || kind === 'check_refused' || (kind === 'refused' && detail.reason !== 'needs_consent');
}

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
      return `Entered ${tokensIn(detail).join(', ') || 'a stored value'}`;
    case 'refused':
      return REFUSALS[String(detail.reason)] ?? 'Refused';
    case 'egress':
      return `Sent ${detail.chars} characters to the model`;
    case 'leak_blocked':
      return `Blocked: ${detail.reason}`;
    case 'document_added':
      return `Added card ${detail.id}: ${tokensIn(detail).join(', ')}`;
    case 'document_removed':
      return `Removed card ${detail.id}`;
    case 'checked':
      return [describeQuestion(detail), detail.answer].filter(Boolean).join(': ');
    case 'check_refused':
      return `${CHECK_REFUSALS[String(detail.reason)] ?? 'Not answered'}. ${describeQuestion(detail)}`;
    case 'dropped':
      return [DROPPED[String(detail.reason)] ?? 'Ignored a message', detail.message].filter(Boolean).join(': ');
  }
}

function describeQuestion({ question, tokens, years }: LedgerEvent['detail']): string {
  const [a = '', b = ''] = Array.isArray(tokens) ? tokens.map(String) : [];
  if (question === 'same_name') return `Same name ${a} ${b}`;
  if (question === 'same_birth_date') return `Same birth date ${a} ${b}`;
  return years === undefined ? `Age of ${a}` : `At least ${years}, ${a}`;
}

/** The worker lists the tokens. The agent loop reports what it typed, which may hold other words. */
function tokensIn({ tokens, text }: LedgerEvent['detail']): string[] {
  if (Array.isArray(tokens)) return tokens.map(String);
  return typeof text === 'string' ? (text.match(/\[\[[A-Z_]+_[0-9]+\]\]/g) ?? []) : [];
}

export function timeOf({ ts }: Pick<LedgerEvent, 'ts'>): string {
  return new Date(ts).toLocaleTimeString('en-GB');
}
