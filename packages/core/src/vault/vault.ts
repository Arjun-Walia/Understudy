import { z } from '../zod';
import { REDACTION_THRESHOLD } from '../detect/text';
import { KINDS, type Kind, type Span } from '../types';
import { SEPARATOR_CLASS, stripSeparators, toAsciiDigits } from '../validators/normalize';

export interface VaultEntry {
  value: string;
  kind: Kind;
  /** Origin of the page the value was first captured on. */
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

const TOKEN_SHAPE = String.raw`\[\[[A-Z_]+_[0-9]+\]\]`;

/** Origin of sandboxed and data: documents. Every such document shares it, so it proves nothing. */
const OPAQUE_ORIGIN = 'null';

const NUMERIC_KINDS: ReadonlySet<Kind> = new Set(['AADHAAR', 'AADHAAR_VID', 'CARD', 'PHONE']);
const UPPERCASE_KINDS: ReadonlySet<Kind> = new Set(['PAN', 'IFSC']);
const LOWERCASE_KINDS: ReadonlySet<Kind> = new Set(['EMAIL', 'UPI']);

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

/** Maps tokens to real values. Lives in the background worker and never leaves the extension. */
export class TokenVault {
  readonly #entries = new Map<string, VaultEntry>();
  readonly #tokens = new Map<string, string>();
  readonly #counts = new Map<Kind, number>();
  readonly #consents = new Set<string>();

  static fromSnapshot(raw: unknown): TokenVault {
    const parsed = snapshotSchema.safeParse(raw);
    if (!parsed.success) throw new Error('Invalid vault snapshot');
    const vault = new TokenVault();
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

  /** Returns the token for `value`, minting one on first sight. The same value keeps the same token. */
  tokenFor(kind: Kind, value: string, origin: string): string {
    const known = this.#tokens.get(identity(kind, value));
    if (known !== undefined) return known;
    const token = `[[${kind}_${(this.#counts.get(kind) ?? 0) + 1}]]`;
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

  clear(): void {
    this.#entries.clear();
    this.#tokens.clear();
    this.#counts.clear();
    this.#consents.clear();
  }

  #add(token: string, entry: VaultEntry): void {
    this.#entries.set(token, entry);
    this.#tokens.set(identity(entry.kind, entry.value), token);
    this.#counts.set(entry.kind, (this.#counts.get(entry.kind) ?? 0) + 1);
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
  for (const { start, end } of ranges) {
    if (start < 0 || end > text.length || start >= end) throw new RangeError('Span lies outside the text');
  }
  // Mint left to right so numbering follows reading order, then splice right to left so offsets hold.
  const tokens = ranges.map(({ kind, start, end }) => vault.tokenFor(kind, text.slice(start, end), origin));
  return ranges.reduceRight(
    (out, { start, end }, i) => out.slice(0, start) + tokens[i] + out.slice(end),
    text,
  );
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

/** Shorter values would match ordinary text everywhere. */
const MIN_SCRUB_LENGTH = 3;

/** Values shorter than this are replaced only as whole words. */
const WHOLE_WORD_BELOW = 6;

/**
 * Replaces any vaulted value that still appears in `text`, whatever its formatting. Detection works
 * on shape, so this is what stops a page from echoing a password as plain text.
 */
export function scrubKnownValues(text: string, vault: TokenVault): string {
  const known = vault
    .entries()
    .filter(([, { value }]) => value.length >= MIN_SCRUB_LENGTH)
    .toSorted(([, a], [, b]) => b.value.length - a.value.length);
  if (known.length === 0) return text;

  const alternatives = [TOKEN_SHAPE, ...known.map(([, entry]) => valuePattern(entry))];
  const pattern = new RegExp(alternatives.map((source) => `(${source})`).join('|'), 'g');
  const normalized = toAsciiDigits(text);
  let out = '';
  let last = 0;
  for (const match of normalized.matchAll(pattern)) {
    // Group 1 is an existing token, left as it is; group i + 2 belongs to known[i].
    const index = match.findIndex((group, i) => i > 1 && group !== undefined) - 2;
    const token = known[index]?.[0];
    if (token === undefined) continue;
    out += text.slice(last, match.index) + token;
    last = match.index + match[0].length;
  }
  return out + text.slice(last);
}

function valuePattern({ kind, value }: VaultEntry): string {
  if (NUMERIC_KINDS.has(kind)) {
    const number = [...canonical(kind, value)].map(escape).join(`[${SEPARATOR_CLASS}./]{0,3}`);
    return `(?<![0-9])${number}(?![0-9])`;
  }
  const isCaseless = UPPERCASE_KINDS.has(kind) || LOWERCASE_KINDS.has(kind);
  const body = toAsciiDigits(value)
    .split(/(\s+)/)
    .map((part, i) => (i % 2 === 1 ? '\\s+' : isCaseless ? [...part].map(anyCase).join('') : escape(part)))
    .join('');
  return value.length < WHOLE_WORD_BELOW ? `(?<![A-Za-z0-9])${body}(?![A-Za-z0-9])` : body;
}

function escape(literal: string): string {
  return literal.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
}

function anyCase(ch: string): string {
  return /[A-Za-z]/.test(ch) ? `[${ch.toUpperCase()}${ch.toLowerCase()}]` : escape(ch);
}

/** The spelling-independent form of a value: two captures with the same identity share a token. */
function canonical(kind: Kind, value: string): string {
  if (kind === 'PHONE') return stripSeparators(value).slice(-10);
  if (NUMERIC_KINDS.has(kind)) return stripSeparators(value);
  if (UPPERCASE_KINDS.has(kind)) return value.toUpperCase();
  if (LOWERCASE_KINDS.has(kind)) return value.toLowerCase();
  return value;
}

function identity(kind: Kind, value: string): string {
  return `${kind}:${canonical(kind, value)}`;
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
  return ranges
    .toSorted((a, b) => a.start - b.start)
    .reduce<Range[]>((merged, range) => {
      const last = merged.at(-1);
      if (last === undefined || range.start >= last.end) return [...merged, range];
      const stronger = range.confidence > last.confidence ? range : last;
      return [
        ...merged.slice(0, -1),
        { kind: stronger.kind, confidence: stronger.confidence, start: last.start, end: Math.max(last.end, range.end) },
      ];
    }, []);
}
