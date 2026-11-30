import {
  LeakBudget,
  ledgerEventSchema,
  payloadSchema,
  TokenVault,
  z,
  type LedgerEvent,
  type Payload,
} from '@understudy/core';
import { EgressRecorder } from './egress';

export interface StateStorage {
  load(): Promise<unknown>;
  save(state: unknown): Promise<void>;
  /** Kept apart from the rest: payloads are large and change rarely. */
  savePayloads(payloads: readonly Payload[]): Promise<void>;
}

export interface State {
  readonly vault: TokenVault;
  readonly recorder: EgressRecorder;
  /** What answers about documents have revealed. */
  readonly leaks: LeakBudget;
  events: readonly LedgerEvent[];
}

const storedSchema = z.object({
  state: z
    .object({ vault: z.unknown(), leaks: z.unknown().optional(), events: z.array(ledgerEventSchema).default([]) })
    .nullish(),
  payloads: z.array(payloadSchema).nullish(),
});

/** Loads the worker's state once and writes it back, merging writes that arrive while one is running. */
export class StateStore {
  #loading: Promise<State> | undefined;
  #state: State | undefined;
  #running: Promise<void> = Promise.resolve();
  #queued: Promise<void> | undefined;

  constructor(
    private readonly storage: StateStorage,
    private readonly now: () => number,
  ) {}

  /** The state if it has been loaded. */
  get current(): State | undefined {
    return this.#state;
  }

  async get(): Promise<State> {
    this.#loading ??= this.#load();
    return this.#loading;
  }

  /** Resolves once everything known at the time of the call is stored. */
  save(): Promise<void> {
    this.#queued ??= this.#running
      .catch(() => undefined)
      .then(async () => {
        // From here on a new call must queue a new write, because this one takes its picture now.
        this.#queued = undefined;
        const s = await this.get();
        this.#running = this.storage.save({ vault: s.vault.snapshot(), leaks: s.leaks.snapshot(), events: s.events });
        await this.#running;
      });
    return this.#queued;
  }

  /** For the ledger: worth keeping, but not worth waiting for. A failed write is retried by the next one. */
  saveSoon(): void {
    this.save().catch(() => undefined);
  }

  /** Stores the egress record. When storage is full, gives up the oldest payloads, never the newest. */
  async savePayloads(): Promise<void> {
    const { recorder } = await this.get();
    for (;;) {
      try {
        return await this.storage.savePayloads(recorder.all());
      } catch (error) {
        if (recorder.all().length <= 1) throw error;
        recorder.dropOldest();
      }
    }
  }

  async #load(): Promise<State> {
    try {
      this.#state = restore(await this.storage.load(), this.now);
      return this.#state;
    } catch (error) {
      // Try again on the next message: the failure may have been momentary.
      this.#loading = undefined;
      throw error;
    }
  }
}

/** An absent state is a new session. A present but unreadable one is an error: never continue without the vault. */
function restore(raw: unknown, now: () => number): State {
  const { state, payloads } = storedSchema.parse(raw ?? {});
  return {
    vault: state ? TokenVault.fromSnapshot(state.vault) : new TokenVault(),
    leaks: state ? LeakBudget.fromSnapshot(state.leaks) : new LeakBudget(),
    recorder: new EgressRecorder({ now, restored: payloads ?? [] }),
    events: state?.events ?? [],
  };
}
