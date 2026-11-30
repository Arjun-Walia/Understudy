import { REDACTION_THRESHOLD } from '../detect/text';
import {
  DOCUMENT_FIELDS,
  DOCUMENT_TYPES,
  kindOf,
  type DocumentField,
  type DocumentInput,
  type DocumentRecord,
} from '../documents/documents';
import { KINDS, type Kind, type Span } from '../types';
import { z } from '../zod';
import { canonical, TOKEN_SHAPE } from './kinds';

export interface VaultEntry {
  value: string;
  kind: Kind;
  /** Origin of the page the value was captured on. The only place it may return to by default. */
  origin: string;
  /** The document it was read from, if any. Such a value is no page's, whatever a page shows. */
  document?: string | undefined;
}

export type RehydrateResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'origin_mismatch' | 'needs_consent' | 'wrong_field'; token: string };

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

export const MAX_DOCUMENTS = 5;

/** Origin of sandboxed and data: documents. Every such document shares it, so it proves nothing. */
const OPAQUE_ORIGIN = 'null';

const token = z.string().regex(new RegExp(`^${TOKEN_SHAPE}$`));

const snapshotSchema = z.object({
  entries: z.array(
    z.object({ token, kind: z.enum(KINDS), value: z.string(), origin: z.string(), document: z.string().optional() }),
  ),
  consents: z.array(z.string()),
  releases: z.array(z.string()),
  documents: z.array(
    z.object({
      id: z.string(),
      type: z.enum(DOCUMENT_TYPES),
      origin: z.string(),
      fields: z.partialRecord(z.enum(DOCUMENT_FIELDS), token),
    }),
  ),
  /** Highest number used per kind, and for documents. Numbers of removed values are never given out again. */
  used: z.object({ tokens: z.partialRecord(z.enum(KINDS), z.number()), documents: z.number() }),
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
  /** Where a value was typed. From then on that site may show it. */
  readonly #releases = new Set<string>();
  readonly #documents = new Map<string, DocumentRecord>();
  #documentCount = 0;
  readonly #maxPerOrigin: number;

  constructor({ maxPerOrigin = DEFAULT_MAX_PER_ORIGIN }: VaultOptions = {}) {
    this.#maxPerOrigin = maxPerOrigin;
  }

  static fromSnapshot(raw: unknown, options?: VaultOptions): TokenVault {
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid vault snapshot');
    const vault = new TokenVault(options);
    const { entries, consents, releases, documents, used } = parsed.data;
    for (const { token, ...entry } of entries) vault.#add(token, entry);
    for (const consent of consents) vault.#consents.add(consent);
    for (const release of releases) vault.#releases.add(release);
    for (const document of documents) vault.#documents.set(document.id, document);
    for (const kind of KINDS) vault.#kindCounts.set(kind, Math.max(vault.#kindCounts.get(kind) ?? 0, used.tokens[kind] ?? 0));
    vault.#documentCount = used.documents;
    return vault;
  }

  snapshot(): VaultSnapshot {
    return {
      entries: this.entries().map(([token, entry]) => ({ token, ...entry })),
      consents: [...this.#consents],
      releases: [...this.#releases],
      documents: this.documents(),
      used: { tokens: Object.fromEntries(this.#kindCounts), documents: this.#documentCount },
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
    return this.#mint({ value, kind, origin });
  }

  /** Stores a card the user confirmed, for use on `origin`. Each field gets a token of its own. */
  addDocument({ type, fields }: DocumentInput, origin: string): DocumentRecord {
    if (this.#documents.size >= MAX_DOCUMENTS) throw new Error('At most five documents can be added');
    this.#documentCount += 1;
    const id = `D${this.#documentCount}`;
    const tokens = DOCUMENT_FIELDS.flatMap((field): [DocumentField, string][] => {
      const value = fields[field];
      return value === undefined ? [] : [[field, this.#mint({ value, kind: kindOf(type, field), origin, document: id })]];
    });
    const record: DocumentRecord = { id, type, origin, fields: Object.fromEntries(tokens) };
    this.#documents.set(id, record);
    return copyOf(record);
  }

  /** Forgets a document. A site its values were typed on still knows them, so there they stay hidden. */
  removeDocument(id: string): void {
    const own = this.entries().filter(([, entry]) => entry.document === id);
    // First, because it may fail. Then nothing has been removed yet.
    for (const [token, entry] of own) {
      for (const origin of this.#releasedTo(token)) this.tokenFor(entry.kind, entry.value, origin);
    }
    for (const [token, entry] of own) {
      this.#entries.delete(token);
      this.#tokens.delete(identity(entry));
      for (const origin of this.#releasedTo(token)) this.#releases.delete(siteKey(token, origin));
    }
    this.#documents.delete(id);
  }

  /** Documents for use on `origin`, or all of them. Tokens only. */
  documents(origin?: string): DocumentRecord[] {
    return [...this.#documents.values()].filter((d) => origin === undefined || d.origin === origin).map(copyOf);
  }

  documentOf(token: string): string | undefined {
    return this.#entries.get(token)?.document;
  }

  /** Notes that the value behind `token` was typed on `origin`. */
  recordRelease(token: string, origin: string): void {
    const entry = this.#entries.get(token);
    if (entry && !this.isHeldBy(token, origin)) this.#releases.add(siteKey(token, origin));
  }

  /** True when the site showed this value itself, or it was typed there. Only then can it be echoing it. */
  isHeldBy(token: string, origin: string): boolean {
    const entry = this.#entries.get(token);
    if (!entry) return false;
    return (entry.document === undefined && entry.origin === origin) || this.#releases.has(siteKey(token, origin));
  }

  resolve(token: string): VaultEntry | undefined {
    const entry = this.#entries.get(token);
    return entry && { ...entry };
  }

  /** Records the user's click allowing `token` on `origin`, by default the one it was captured on. */
  grantConsent(token: string, origin?: string): void {
    const entry = this.#entries.get(token);
    if (entry) this.#consents.add(siteKey(token, origin ?? entry.origin));
  }

  hasConsent(token: string, origin: string): boolean {
    return this.#consents.has(siteKey(token, origin));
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
    this.#releases.clear();
    this.#documents.clear();
    this.#documentCount = 0;
  }

  #releasedTo(token: string): string[] {
    return [...this.#releases].filter((key) => key.startsWith(`${token} `)).map((key) => key.slice(token.length + 1));
  }

  #mint(entry: VaultEntry): string {
    const token = `[[${entry.kind}_${(this.#kindCounts.get(entry.kind) ?? 0) + 1}]]`;
    this.#add(token, entry);
    return token;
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

/** A document is part of the identity: no page and no other document can obtain its token. */
function identity({ kind, value, origin, document }: VaultEntry): string {
  return JSON.stringify([origin, kind, canonical(kind, value), document ?? null]);
}

function copyOf(record: DocumentRecord): DocumentRecord {
  return { ...record, fields: { ...record.fields } };
}

function siteKey(token: string, origin: string): string {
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
