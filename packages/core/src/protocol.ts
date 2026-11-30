import { z } from './zod';
import { KINDS, SOURCES } from './types';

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
    reason: z.enum(['origin_mismatch', 'needs_consent', 'not_found', 'error']),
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
});

export const ledgerEventSchema = z.object({
  id,
  ts: z.number(),
  kind: z.enum(['detected', 'tokenized', 'rehydrated', 'refused', 'egress', 'leak_blocked', 'near_miss', 'dropped']),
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
  z.object({ type: z.literal('rehydrate'), text }),
  z.discriminatedUnion('ok', [
    z.object({ type: z.literal('rehydrate_result'), ok: z.literal(true), text }),
    z.object({
      type: z.literal('rehydrate_result'),
      ok: z.literal(false),
      reason: z.enum(['origin_mismatch', 'needs_consent']),
      token,
    }),
  ]),
  z.object({ type: z.literal('consent'), token, origin: z.string().max(2_000) }),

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
  }),
  z.object({ type: z.literal('overlay'), on: z.boolean(), tabId }),

  // Offscreen OCR host (Task 9).
  z.object({ type: z.literal('ocr_request'), requestId: id, image: z.string().max(MAX_BODY) }),
  z.object({
    type: z.literal('ocr_result'),
    requestId: id,
    words: z.array(z.object({ text, box: boxSchema, conf: z.number().min(0).max(1) })),
  }),
]);

export type Msg = z.infer<typeof msgSchema>;
export type MsgOf<T extends Msg['type']> = Extract<Msg, { type: T }>;
export type Action = z.infer<typeof actionSchema>;
export type ActResult = z.infer<typeof actResultSchema>;
export type Observation = z.infer<typeof observationSchema>;
export type LedgerEvent = z.infer<typeof ledgerEventSchema>;
export type Payload = z.infer<typeof payloadSchema>;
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
