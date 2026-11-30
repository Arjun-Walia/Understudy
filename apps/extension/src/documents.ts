import {
  answerQuestion,
  costOf,
  parseDocument,
  tokensOf,
  type CheckResult,
  type LedgerEvent,
  type Msg,
  type MsgOf,
  type Observation,
} from '@understudy/core';
import type { State, StateStore } from './state';

interface DeskDeps {
  store: StateStore;
  now(): number;
  log(s: State, kind: LedgerEvent['kind'], detail: Record<string, unknown>): void;
}

export interface DocumentDesk {
  add(msg: MsgOf<'document_add'>, origin: string): Promise<Msg>;
  remove(msg: MsgOf<'document_remove'>): Promise<Msg>;
  check(msg: MsgOf<'check'>, origin: string): Promise<Msg>;
}

const FAILED: Msg = { type: 'document_result', ok: false, problems: [] };

/** Documents the user added, and the questions that may be asked about them. */
export function createDocumentDesk({ store, now, log }: DeskDeps): DocumentDesk {
  async function add({ document, origin: shown }: MsgOf<'document_add'>, origin: string): Promise<Msg> {
    if (shown !== origin) return FAILED;
    const s = await store.get();
    // The panel checked it too, but nothing about a message is taken on trust.
    const parsed = parseDocument(document, new Date(now()));
    if (!parsed.ok) return { type: 'document_result', ok: false, problems: parsed.problems };
    try {
      const { id, type, fields } = s.vault.addDocument(parsed.document, origin);
      await store.save().catch((error: unknown) => {
        s.vault.removeDocument(id);
        throw error;
      });
      log(s, 'document_added', { id, type, tokens: Object.values(fields), origin });
      store.saveSoon();
      return { type: 'document_result', ok: true, id };
    } catch {
      return FAILED;
    }
  }

  async function remove({ id }: MsgOf<'document_remove'>): Promise<Msg> {
    const s = await store.get();
    try {
      s.vault.removeDocument(id);
      log(s, 'document_removed', { id });
      await store.save();
      return { type: 'document_result', ok: true, id };
    } catch {
      return FAILED;
    }
  }

  async function check({ question }: MsgOf<'check'>, origin: string): Promise<Msg> {
    const s = await store.get();
    const result = answerQuestion(question, { vault: s.vault, budget: s.leaks, origin, today: new Date(now()) });
    const { kind } = costOf(question);
    const detail = { question: question.name, tokens: tokensOf(question), kind, revealed: s.leaks.revealed()[kind] ?? 1, origin };
    if (result.ok) log(s, 'checked', detail);
    else log(s, 'check_refused', { ...detail, reason: result.reason });
    try {
      // An answer whose cost is not stored could be asked for again after a restart.
      await store.save();
      return { type: 'check_result', result };
    } catch {
      const failed: CheckResult = { ok: false, reason: 'error' };
      return { type: 'check_result', result: failed };
    }
  }

  return { add, remove, check };
}

/** The documents the agent may know about on this site. Replaces whatever the page claimed. */
export function withDocuments(observation: Observation, s: State, origin: string): Observation {
  const documents = s.vault.documents(origin).map(({ id, type, fields }) => ({ id, type, fields }));
  return { ...observation, documents };
}
