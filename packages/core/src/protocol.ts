import { LEAK_LIMIT } from './checks/budget';
import { checkResultSchema, questionSchema } from './checks/questions';
import { DOCUMENT_FIELDS, DOCUMENT_TYPES } from './documents/documents';
import { MAX_BOXES, pairSchema, PARTS } from './fill/plan';
import { KINDS, SOURCES } from './types';
import { z } from './zod';

/** Upper bound for any single text field, so a hostile page cannot flood the worker. */
const MAX_TEXT = 2_000_000;
/** Screenshots and their model requests are base64, so they need more room. */
const MAX_BODY = 20_000_000;

const text = z.string().max(MAX_TEXT);
const id = z.string().min(1).max(200);
const token = z.string().regex(/^\[\[[A-Z_]+_[0-9]+\]\]$/);
const tabId = z.number().int().nonnegative().optional();

const boxSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
});

const spanSchema = z.object({
  kind: z.enum(KINDS),
  source: z.enum(SOURCES),
  confidence: z.number().min(0).max(1),
  start: z.number().int().nonnegative().optional(),
  end: z.number().int().nonnegative().optional(),
  box: boxSchema.optional(),
  domId: id.optional(),
});

const documentInputSchema = z.strictObject({
  type: z.enum(DOCUMENT_TYPES),
  fields: z.strictObject(
    Object.fromEntries(DOCUMENT_FIELDS.map((field) => [field, z.string().max(200).optional()])) as Record<
      (typeof DOCUMENT_FIELDS)[number],
      z.ZodOptional<z.ZodString>
    >,
  ),
});

/** What anyone but the worker may know of a document: that it exists, and tokens. */
const documentSchema = z.object({
  id,
  type: z.enum(DOCUMENT_TYPES),
  fields: z.partialRecord(z.enum(DOCUMENT_FIELDS), token),
});

export const BOX_TYPES = ['text', 'date', 'list', 'radio'] as const;

/** A box of a form as a model may know it: what it asks, never what is in it or what there is to choose. */
const formBoxSchema = z.object({ id, type: z.enum(BOX_TYPES), label: z.string().max(4_000) });

/** Why a box was not filled. Says nothing about the value. */
export const FILL_RESULTS = [
  'filled',
  'needs_click',
  'not_found',
  'not_seen',
  'not_empty',
  'no_match',
  'free_text',
  'foreign_form',
  'refused',
  'error',
] as const;

function isWebUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('click'), id }),
  z.object({ type: z.literal('type'), id, text }),
  z.object({ type: z.literal('scroll'), dy: z.number().finite() }),
  z.object({ type: z.literal('navigate'), url: z.string().max(8_000).refine(isWebUrl) }),
]);

export const actResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['origin_mismatch', 'needs_consent', 'wrong_field', 'not_found', 'error']),
    /** The refused token, so the side panel can ask for consent. Never a value. */
    token: token.optional(),
  }),
]);

export const observationSchema = z.object({
  text,
  elements: z.array(z.object({ id, role: z.string().max(100), label: text })),
  screenshot: z.instanceof(Blob).optional(),
  /** Time spent reading the page, for the latency budget. */
  scanMs: z.number().nonnegative().optional(),
  verified: z.boolean(),
  /** Set by the worker. Documents of this site, whatever a page says. */
  documents: z.array(documentSchema).max(20).optional(),
});

export const ledgerEventSchema = z.object({
  id,
  ts: z.number(),
  kind: z.enum([
    'detected',
    'tokenized',
    'rehydrated',
    'refused',
    'egress',
    'leak_blocked',
    'near_miss',
    'dropped',
    'document_added',
    'document_removed',
    'checked',
    'check_refused',
  ]),
  detail: z.record(z.string(), z.unknown()),
});

export const payloadSchema = z.object({ ts: z.number(), url: z.string(), body: z.string() });

export const PROVIDERS = ['anthropic', 'gemini', 'ollama', 'deepseek'] as const;

const msgSchema = z.discriminatedUnion('type', [
  // Agent loop: the panel asks the worker, which asks the content script.
  z.object({ type: z.literal('observe'), tabId }),
  z.discriminatedUnion('ok', [
    z.object({ type: z.literal('observe_result'), ok: z.literal(true), observation: observationSchema }),
    z.object({ type: z.literal('observe_result'), ok: z.literal(false), error: z.string().max(1_000) }),
  ]),
  z.object({ type: z.literal('act'), tabId, action: actionSchema }),
  z.object({ type: z.literal('act_result'), result: actResultSchema }),

  // Vault access: only the worker holds values.
  z.object({
    type: z.literal('tokenize'),
    segments: z.array(z.object({ text, spans: z.array(spanSchema).max(5_000) })).max(20_000),
    /** Set by the panel for text the user typed; the worker binds it to that tab's origin. */
    tabId,
  }),
  z.object({ type: z.literal('tokenize_result'), texts: z.array(text), verified: z.boolean() }),
  z.object({
    type: z.literal('rehydrate'),
    text,
    part: z.enum(PARTS).optional(),
    /** Whether the box asks for what is about to be typed. Absent counts as no. */
    fits: z.boolean().optional(),
  }),
  z.discriminatedUnion('ok', [
    z.object({ type: z.literal('rehydrate_result'), ok: z.literal(true), text }),
    z.object({
      type: z.literal('rehydrate_result'),
      ok: z.literal(false),
      reason: z.enum(['origin_mismatch', 'needs_consent', 'wrong_field']),
      token,
    }),
  ]),
  z.object({ type: z.literal('consent'), token, origin: z.string().max(2_000) }),

  // Documents: the panel brings a card the user confirmed, and questions about it.
  z.object({
    type: z.literal('document_add'),
    tabId: z.number().int().nonnegative(),
    /** The site the user was shown. The worker reads the real one and refuses when they differ. */
    origin: z.string().max(2_000),
    document: documentInputSchema,
  }),
  z.discriminatedUnion('ok', [
    z.object({ type: z.literal('document_result'), ok: z.literal(true), id }),
    z.object({
      type: z.literal('document_result'),
      ok: z.literal(false),
      /** Fields to correct. Empty when the document could not be stored. */
      problems: z.array(z.enum(DOCUMENT_FIELDS)),
    }),
  ]),
  z.object({ type: z.literal('document_remove'), id }),
  z.object({ type: z.literal('check'), tabId: z.number().int().nonnegative(), question: questionSchema }),
  z.object({ type: z.literal('check_result'), result: checkResultSchema }),

  // Filling a form: the panel asks for its questions, then has one box filled after the other.
  z.object({ type: z.literal('form_read'), tabId: z.number().int().nonnegative() }),
  z.discriminatedUnion('ok', [
    z.object({
      type: z.literal('form_result'),
      ok: z.literal(true),
      boxes: z.array(formBoxSchema).max(MAX_BOXES),
      /** Set by the worker, whatever a page says. */
      documents: z.array(documentSchema).max(20),
    }),
    z.object({
      type: z.literal('form_result'),
      ok: z.literal(false),
      reason: z.enum(['unreadable', 'foreign_form']),
    }),
  ]),
  z.object({
    type: z.literal('fill_box'),
    tabId: z.number().int().nonnegative(),
    pair: pairSchema,
    /** The user pointed at this box for this value. */
    confirmed: z.boolean(),
  }),
  z.object({ type: z.literal('fill_box_result'), result: z.enum(FILL_RESULTS) }),

  // Model traffic: only the worker may reach the network.
  z.object({ type: z.literal('llm_fetch'), provider: z.enum(PROVIDERS), body: z.string().max(MAX_BODY) }),
  z.discriminatedUnion('ok', [
    z.object({
      type: z.literal('llm_fetch_result'),
      ok: z.literal(true),
      status: z.number().int(),
      body: z.string().max(MAX_BODY),
    }),
    z.object({ type: z.literal('llm_fetch_result'), ok: z.literal(false), error: z.string().max(1_000) }),
  ]),

  // Side-panel state.
  z.object({ type: z.literal('ledger'), event: ledgerEventSchema }),
  z.object({ type: z.literal('state_request') }),
  z.object({
    type: z.literal('state_result'),
    events: z.array(ledgerEventSchema),
    payloads: z.array(payloadSchema),
    documents: z.array(documentSchema.extend({ origin: z.string() })),
    /** Per kind, how many people the answers so far can tell apart. */
    revealed: z.partialRecord(z.enum(KINDS), z.number().int().min(1).max(LEAK_LIMIT)),
  }),
  z.object({ type: z.literal('overlay'), on: z.boolean(), tabId }),
]);

export type Msg = z.infer<typeof msgSchema>;
export type MsgOf<T extends Msg['type']> = Extract<Msg, { type: T }>;
export type Action = z.infer<typeof actionSchema>;
export type ActResult = z.infer<typeof actResultSchema>;
export type Observation = z.infer<typeof observationSchema>;
export type LedgerEvent = z.infer<typeof ledgerEventSchema>;
export type Payload = z.infer<typeof payloadSchema>;
export type FormBox = z.infer<typeof formBoxSchema>;
export type SiteDocument = z.infer<typeof documentSchema>;
export type FillResult = (typeof FILL_RESULTS)[number];
export type Provider = (typeof PROVIDERS)[number];

/** Validates anything received from another context. Unknown fields are stripped, bad messages become null. */
export function parseMsg(raw: unknown): Msg | null {
  try {
    const parsed = msgSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    // A hostile getter threw while being read.
    return null;
  }
}

/** Validates a reply and insists on its type. */
export function parseMsgResult<T extends Msg['type']>(raw: unknown, type: T): MsgOf<T> {
  const msg = parseMsg(raw);
  if (msg?.type !== type) throw new Error(`Expected a ${type} message`);
  return msg as MsgOf<T>;
}
