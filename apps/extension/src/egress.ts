import { FILL_PROMPT, FILL_TOOL, MODELS, SYSTEM_PROMPT, TOOLS } from '@understudy/agent';
import { createScrubber, detectText, type Kind, type Payload, type TokenVault } from '@understudy/core';
import { maskTokens } from './mask';

const DEFAULT_LIMIT = 40;

/** Session storage holds 10 MB in total, and the vault and ledger need their share. */
const DEFAULT_MAX_CHARS = 3_000_000;

/** At this confidence a match carries a checksum or an unmistakable prefix, so it is not a coincidence. */
const CERTAIN = 0.95;

interface EgressOptions {
  now?: () => number;
  restored?: readonly Payload[];
  limit?: number;
  maxChars?: number;
}

/** The exact bytes of every request sent to a model. The payload inspector renders this record. */
export class EgressRecorder {
  readonly #now: () => number;
  readonly #limit: number;
  readonly #maxChars: number;
  #payloads: readonly Payload[];

  constructor({ now = Date.now, restored = [], limit = DEFAULT_LIMIT, maxChars = DEFAULT_MAX_CHARS }: EgressOptions = {}) {
    this.#now = now;
    this.#limit = limit;
    this.#maxChars = maxChars;
    this.#payloads = restored.map((payload) => ({ ...payload }));
  }

  record(url: string, body: string): void {
    this.#payloads = [...this.#payloads, { ts: this.#now(), url, body }].slice(-this.#limit);
    while (this.#payloads.length > 1 && this.#chars() > this.#maxChars) this.dropOldest();
  }

  dropOldest(): void {
    this.#payloads = this.#payloads.slice(1);
  }

  /** Takes back the latest record, when its request was not sent after all. */
  dropNewest(): void {
    this.#payloads = this.#payloads.slice(0, -1);
  }

  all(): Payload[] {
    return this.#payloads.map((payload) => ({ ...payload }));
  }

  #chars(): number {
    return this.#payloads.reduce((sum, { body }) => sum + body.length, 0);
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
  const checked = [...leaves(parsed)].filter(({ text }) => !FIXED_TEXT.has(text));
  const known = createScrubber(
    vault,
    checked.map(({ text }) => text),
  );
  for (const { text, isKey } of checked) {
    const certain = detectText(maskTokens(text, vault), 'dom').find((span) => span.confidence >= CERTAIN);
    if (certain) return { reason: 'detected', kind: certain.kind };
    if (!isKey && known.finds(text)) return { reason: 'known_value' };
  }
  return null;
}

interface Leaf {
  text: string;
  isKey: boolean;
}

function* leaves(value: unknown): Generator<Leaf> {
  if (typeof value === 'string') {
    yield { text: value, isKey: false };
    // Some providers carry tool arguments as JSON in a string, where escapes would hide a value.
    const inner = parseNested(value);
    if (inner !== undefined) yield* leaves(inner);
  } else if (typeof value === 'number') yield { text: String(value), isKey: false };
  else if (Array.isArray(value)) for (const item of value) yield* leaves(item);
  else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      yield { text: key, isKey: true };
      yield* leaves(item);
    }
  }
}

function parseNested(text: string): unknown {
  if (!/^\s*[[{"]/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Text we wrote ourselves. A weak password such as "user" may equal it without being leaked by it. */
const FIXED_TEXT: ReadonlySet<string> = new Set([
  SYSTEM_PROMPT,
  FILL_PROMPT,
  ...[...leaves([...TOOLS, FILL_TOOL])].map((leaf) => leaf.text),
  ...Object.values(MODELS),
  ...['user', 'assistant', 'system', 'tool', 'model', 'function', 'text', 'ephemeral', 'default', 'ok'],
  ...['yes', 'no', 'unsure', 'Failed: limit_reached', 'Failed: not_a_document_value', 'Failed: wrong_field'],
  ...['tool_use', 'tool_result', 'thinking', 'redacted_thinking', 'Failed: not_found', 'Failed: error'],
]);
