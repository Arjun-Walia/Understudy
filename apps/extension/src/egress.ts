import { MODELS, SYSTEM_PROMPT, TOOLS } from '@understudy/agent';
import { detectText, scrubKnownValues, type Kind, type Payload, type TokenVault } from '@understudy/core';
import { maskTokens } from './mask';

const DEFAULT_LIMIT = 40;

/** At this confidence a match carries a checksum or an unmistakable prefix, so it is not a coincidence. */
const CERTAIN = 0.95;

interface EgressOptions {
  now?: () => number;
  restored?: readonly Payload[];
  limit?: number;
}

/** The exact bytes of every request sent to a model. The payload inspector renders this record. */
export class EgressRecorder {
  readonly #now: () => number;
  readonly #limit: number;
  #payloads: readonly Payload[];

  constructor({ now = Date.now, restored = [], limit = DEFAULT_LIMIT }: EgressOptions = {}) {
    this.#now = now;
    this.#limit = limit;
    this.#payloads = restored.map((payload) => ({ ...payload }));
  }

  record(url: string, body: string): void {
    this.#payloads = [...this.#payloads, { ts: this.#now(), url, body }].slice(-this.#limit);
  }

  all(): Payload[] {
    return this.#payloads.map((payload) => ({ ...payload }));
  }
}

/** Why a request body was blocked. Names the kind, never the value. */
export type Leak = { reason: 'unreadable' } | { reason: 'known_value' } | { reason: 'detected'; kind: Kind };

/** Last check before the network: looks for anything that should have been tokenized. */
export function findLeak(body: string, vault: TokenVault): Leak | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { reason: 'unreadable' };
  }
  for (const { text, isKey } of leaves(parsed)) {
    if (FIXED_TEXT.has(text)) continue;
    const certain = detectText(maskTokens(text), 'dom').find((span) => span.confidence >= CERTAIN);
    if (certain) return { reason: 'detected', kind: certain.kind };
    if (!isKey && scrubKnownValues(text, vault) !== text) return { reason: 'known_value' };
  }
  return null;
}

interface Leaf {
  text: string;
  isKey: boolean;
}

function* leaves(value: unknown): Generator<Leaf> {
  if (typeof value === 'string') yield { text: value, isKey: false };
  else if (typeof value === 'number') yield { text: String(value), isKey: false };
  else if (Array.isArray(value)) for (const item of value) yield* leaves(item);
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      yield { text: key, isKey: true };
      yield* leaves(item);
    }
  }
}

/** Text we wrote ourselves. A weak password such as "user" may equal it without being leaked by it. */
const FIXED_TEXT: ReadonlySet<string> = new Set([
  SYSTEM_PROMPT,
  ...[...leaves(TOOLS)].map((leaf) => leaf.text),
  ...Object.values(MODELS),
  ...['user', 'assistant', 'system', 'tool', 'model', 'function', 'text', 'ephemeral', 'default', 'ok'],
  ...['tool_use', 'tool_result', 'thinking', 'redacted_thinking', 'Failed: not_found', 'Failed: error'],
]);
