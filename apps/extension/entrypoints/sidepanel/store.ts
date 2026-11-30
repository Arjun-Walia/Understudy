import {
  KINDS,
  PROVIDERS,
  SOURCES,
  z,
  type DocumentRecord,
  type Kind,
  type LedgerEvent,
  type Payload,
  type Span,
} from '@understudy/core';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';

const SETTINGS_KEY = 'settings';
const MAX_EVENTS = 500;

const settingsSchema = z.object({
  mode: z.enum(['blur', 'solid', 'token']),
  allowlist: z.array(z.string().transform(toOrigin)).transform((origins) => [...new Set(origins)]),
  provider: z.enum(PROVIDERS),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = { mode: 'token', allowlist: [], provider: 'anthropic' };

const detectionSchema = z.object({
  kind: z.enum(KINDS),
  source: z.enum(SOURCES).default('dom'),
  confidence: z.number(),
  domId: z.string().optional(),
  page: z.string().optional(),
});

interface History {
  events: readonly LedgerEvent[];
  payloads: readonly Payload[];
}

/** What the worker knows of the cards: tokens, and how much the answers about them have revealed. */
interface Cards {
  documents: readonly DocumentRecord[];
  revealed: Partial<Record<Kind, number>>;
}

export interface UnderstudyState extends History, Cards {
  liveDetections: readonly Span[];
  /** The page the live detections belong to. */
  livePage: string | undefined;
  settings: Settings;
  /** The agent acts on the page. Filling at the same time would only confuse both. */
  isAgentRunning: boolean;
  setAgentRunning(isAgentRunning: boolean): void;
  append(event: LedgerEvent): void;
  restore(history: History & Cards): void;
  loadSettings(): Promise<void>;
  updateSettings(change: Partial<Settings>): Promise<void>;
}

export function createUnderstudyStore(): StoreApi<UnderstudyState> {
  return createStore<UnderstudyState>()((set, get) => ({
    events: [],
    payloads: [],
    documents: [],
    revealed: {},
    liveDetections: [],
    livePage: undefined,
    settings: DEFAULT_SETTINGS,
    isAgentRunning: false,
    setAgentRunning: (isAgentRunning) => set({ isAgentRunning }),

    append: (event) => set((state) => withEvent(state, event)),

    restore: ({ events, payloads, documents, revealed }) =>
      set((state) => {
        const replayed = events.reduce<Feed>(withEvent, { events: [], liveDetections: [], livePage: undefined });
        return { ...state.events.reduce<Feed>(withEvent, replayed), payloads, documents, revealed };
      }),

    async loadSettings() {
      const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
      set({ settings: readSettings(stored) });
    },

    async updateSettings(change) {
      const settings = settingsSchema.parse({ ...get().settings, ...change });
      await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
      set({ settings });
    },
  }));
}

/** Detections per kind. Near misses are kept in the ledger but were not redacted, so they do not count. */
export function countsByKind({ events }: Pick<History, 'events'>): Record<Kind, number> {
  const zero = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<Kind, number>;
  return events.reduce((counts, { kind, detail }) => {
    const found = KINDS.find((k) => k === detail.kind);
    return kind === 'detected' && found ? { ...counts, [found]: counts[found] + 1 } : counts;
  }, zero);
}

/** The exact bytes sent to the model, as recorded by the background worker. */
export function egressPayloads({ payloads }: Pick<History, 'payloads'>): readonly Payload[] {
  return payloads;
}

type Feed = Pick<UnderstudyState, 'events' | 'liveDetections' | 'livePage'>;

function withEvent(state: Feed, event: LedgerEvent): Feed {
  if (state.events.some(({ id }) => id === event.id)) return state;
  const events = [...state.events, event].slice(-MAX_EVENTS);
  const detection = event.kind === 'detected' ? detectionSchema.safeParse(event.detail) : undefined;
  if (!detection?.success) return { ...state, events };
  const { page, ...span } = detection.data;
  const kept = page === state.livePage ? state.liveDetections : [];
  return { ...state, events, liveDetections: [...kept, span], livePage: page };
}

function readSettings(stored: unknown): Settings {
  try {
    return settingsSchema.parse(stored);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Only an http or https origin can be allowed. "null" would cover every sandboxed document. */
function toOrigin(entry: string): string {
  const url = URL.canParse(entry.trim()) ? new URL(entry.trim()) : null;
  if (!url || !/^https?:$/.test(url.protocol) || !/^[\w.-]+$|^\[[\da-f:]+\]$/i.test(url.hostname)) {
    throw new Error('Enter a full site address, for example https://bank.example');
  }
  return url.origin;
}

const store = createUnderstudyStore();

export function useUnderstudy<T>(selector: (state: UnderstudyState) => T): T {
  return useStore(store, selector);
}

useUnderstudy.getState = store.getState;
