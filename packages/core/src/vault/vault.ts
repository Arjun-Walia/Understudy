import { REDACTION_THRESHOLD } from '../detect/text';
import { KINDS, type Kind, type Span } from '../types';
import { z } from '../zod';
import { canonical, TOKEN_SHAPE } from './kinds';

export interface VaultEntry {
  value: string;
  kind: Kind;
  /** Origin of the page the value was captured on. The only place it may return to by default. */
  origin: string;
}

export type RehydrateResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'origin_mismatch' | 'needs_consent'; token: string };

export interface RehydrateContext {
  origin: string;
  /** Origins the user has allowed in addition to the capture origin. */
  allow: readonly string[];
}

export interface VaultOptions {
  /** A page may not make the vault grow without bound. */
  maxPerOrigin?: number;
}

const DEFAULT_MAX_PER_ORIGIN = 5_000;

/** Origin of sandboxed and data: documents. Every such document shares it, so it proves nothing. */
const OPAQUE_ORIGIN = 'null';

const snapshotSchema = z.object({
  entries: z.array(
    z.object({
      token: z.string().regex(new RegExp(`^${TOKEN_SHAPE}$`)),
      kind: z.enum(KINDS),
      value: z.string(),
      origin: z.string(),
    }),
  ),
  consents: z.array(z.string()),
});

export type VaultSnapshot = z.infer<typeof snapshotSchema>;

/**
 * Maps tokens to real values. Lives in the background worker and never leaves the extension.
 * Tokens are per origin: a site that shows a value first must not become its owner everywhere.
 */
export class TokenVault {
  readonly #entries = new Map<string, VaultEntry>();
  readonly #tokens = new Map<string, string>();
  readonly #kindCounts = new Map<Kind, number>();
  readonly #originCounts = new Map<string, number>();
  readonly #consents = new Set<string>();
  readonly #maxPerOrigin: number;

  constructor({ maxPerOrigin = DEFAULT_MAX_PER_ORIGIN }: VaultOptions = {}) {
    this.#maxPerOrigin = maxPerOrigin;
  }

  static fromSnapshot(raw: unknown, options?: VaultOptions): TokenVault {
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid vault snapshot');
    const vault = new TokenVault(options);
    for (const { token, ...entry } of parsed.data.entries) vault.#add(token, entry);
    for (const consent of parsed.data.consents) vault.#consents.add(consent);
    return vault;
  }

  snapshot(): VaultSnapshot {
    return {
      entries: this.entries().map(([token, entry]) => ({ token, ...entry })),
      consents: [...this.#consents],
    };
  }

  get size(): number {
    return this.#entries.size;
  }

  /** Returns the token for `value` on `origin`, minting one on first sight. */
  tokenFor(kind: Kind, value: string, origin: string): string {
    const known = this.#tokens.get(identity({ kind, value, origin }));
    if (known !== undefined) return known;
    if ((this.#originCounts.get(origin) ?? 0) >= this.#maxPerOrigin) {
      throw new Error('This site shows too many private values');
    }
    const token = `[[${kind}_${(this.#kindCounts.get(kind) ?? 0) + 1}]]`;
    this.#add(token, { value, kind, origin });
    return token;
  }

  resolve(token: string): VaultEntry | undefined {
    const entry = this.#entries.get(token);
    return entry && { ...entry };
  }

  /** Records the user's click allowing `token` on `origin`, by default the one it was captured on. */
  grantConsent(token: string, origin?: string): void {
    const entry = this.#entries.get(token);
    if (entry) this.#consents.add(consentKey(token, origin ?? entry.origin));
  }

  hasConsent(token: string, origin: string): boolean {
    return this.#consents.has(consentKey(token, origin));
  }

  entries(): [string, VaultEntry][] {
    return [...this.#entries].map(([token, entry]) => [token, { ...entry }]);
  }

  values(): VaultEntry[] {
    return [...this.#entries.values()].map((entry) => ({ ...entry }));
  }

  /** Entries minted after the vault held `size` of them, in order. */
  since(size: number): [string, VaultEntry][] {
    return [...this.#entries].slice(size).map(([token, entry]) => [token, { ...entry }]);
  }

  clear(): void {
    this.#entries.clear();
    this.#tokens.clear();
    this.#kindCounts.clear();
    this.#originCounts.clear();
    this.#consents.clear();
  }

  #add(token: string, entry: VaultEntry): void {
    this.#entries.set(token, entry);
    this.#tokens.set(identity(entry), token);
    this.#kindCounts.set(entry.kind, (this.#kindCounts.get(entry.kind) ?? 0) + 1);
    this.#originCounts.set(entry.origin, (this.#originCounts.get(entry.origin) ?? 0) + 1);
  }
}

/** Replaces every span at or above the redaction threshold with its token. */
export function redactText(text: string, spans: readonly Span[], vault: TokenVault, origin: string): string {
  const ranges = mergeOverlaps(
    spans.flatMap(({ kind, confidence, start, end }) =>
      start === undefined || end === undefined || confidence < REDACTION_THRESHOLD
        ? []
        : [{ kind, confidence, start, end }],
    ),
  );
  const out: string[] = [];
  let last = 0;
  for (const { kind, start, end } of ranges) {
    if (start < 0 || end > text.length || start >= end) throw new RangeError('Span lies outside the text');
    out.push(text.slice(last, start), vault.tokenFor(kind, text.slice(start, end), origin));
    last = end;
  }
  return out.join('') + text.slice(last);
}

/** Puts real values back, if every known token in `text` may be used on `ctx.origin`. */
export function rehydrate(text: string, vault: TokenVault, ctx: RehydrateContext): RehydrateResult {
  const known = [...text.matchAll(new RegExp(TOKEN_SHAPE, 'g'))].flatMap(([token]) => {
    const entry = vault.resolve(token);
    return entry ? [{ token, entry }] : [];
  });
  for (const { token, entry } of known) {
    const isBound = ctx.origin === entry.origin || ctx.allow.includes(ctx.origin);
    if (!isBound || ctx.origin === OPAQUE_ORIGIN) return { ok: false, reason: 'origin_mismatch', token };
  }
  for (const { token, entry } of known) {
    if (entry.kind === 'PASSWORD' && !vault.hasConsent(token, ctx.origin)) {
      return { ok: false, reason: 'needs_consent', token };
    }
  }
  return {
    ok: true,
    text: text.replace(new RegExp(TOKEN_SHAPE, 'g'), (token) => vault.resolve(token)?.value ?? token),
  };
}

function identity({ kind, value, origin }: VaultEntry): string {
  return JSON.stringify([origin, kind, canonical(kind, value)]);
}

function consentKey(token: string, origin: string): string {
  return `${token} ${origin}`;
}

interface Range {
  kind: Kind;
  confidence: number;
  start: number;
  end: number;
}

/** Joins overlapping ranges so that no part of either value is left behind. */
function mergeOverlaps(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of ranges.toSorted((a, b) => a.start - b.start)) {
    const last = merged.at(-1);
    if (last === undefined || range.start >= last.end) {
      merged.push(range);
      continue;
    }
    const { kind, confidence } = range.confidence > last.confidence ? range : last;
    merged[merged.length - 1] = { kind, confidence, start: last.start, end: Math.max(last.end, range.end) };
  }
  return merged;
}
