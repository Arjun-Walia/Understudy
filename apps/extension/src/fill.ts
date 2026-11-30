import { hasPart, hideDocumentValues, parseMsgResult, partOf, type LedgerEvent, type Msg, type MsgOf } from '@understudy/core';
import type { Pending, Tab } from './router';
import type { State, StateStore } from './state';

interface FillDeps {
  store: StateStore;
  tab(id: number): Promise<Tab | undefined>;
  sendToTab(tabId: number, msg: Msg): Promise<unknown>;
  log(s: State, kind: LedgerEvent['kind'], detail: Record<string, unknown>): void;
  /** Throws when a text still holds a private value. */
  assertNothingLeft(texts: readonly string[], s: State, origin: string): void;
  /** What each tab is being asked to type. A value is only released into this window. */
  typing: Map<number, Pending>;
}

export interface FormDesk {
  read(tab: Tab): Promise<Msg>;
  fill(msg: MsgOf<'fill_box'>, tab: Tab): Promise<Msg>;
}

/** Enough for any question. Cut only once it is clean: half a value would no longer be recognised. */
const MAX_LABEL = 300;

/** Reads the questions of a form, and fills its boxes one by one with fields of documents. */
export function createFormDesk({ store, tab: lookUp, sendToTab, log, assertNothingLeft, typing }: FillDeps): FormDesk {
  async function read(tab: Tab): Promise<Msg> {
    const s = await store.get();
    const { origin } = new URL(tab.url);
    const reply = await ask(tab);
    if (!reply) {
      log(s, 'dropped', { origin, reason: 'form_unreadable' });
      store.saveSoon();
      return { type: 'form_result', ok: false, reason: 'unreadable' };
    }
    if (!reply.ok) return reply;
    try {
      const now = await lookUp(tab.id);
      if (!now || new URL(now.url).origin !== origin) throw new Error('The tab moved to another site');
      const labels = hideDocumentValues(reply.boxes.map(({ label }) => label), s.vault, origin);
      assertNothingLeft(labels, s, origin);
      const documents = s.vault.documents(origin).map(({ id, type, fields }) => ({ id, type, fields }));
      return { ...reply, boxes: reply.boxes.map((box, i) => ({ ...box, label: labels[i]!.slice(0, MAX_LABEL) })), documents };
    } catch (error) {
      log(s, 'leak_blocked', { origin, reason: error instanceof Error ? error.message.slice(0, 200) : 'Unexpected error' });
      store.saveSoon();
      return { type: 'form_result', ok: false, reason: 'unreadable' };
    }
  }

  async function ask(tab: Tab): Promise<MsgOf<'form_result'> | null> {
    try {
      return parseMsgResult(await sendToTab(tab.id, { type: 'form_read', tabId: tab.id }), 'form_result');
    } catch {
      return null;
    }
  }

  async function fill({ pair, confirmed }: MsgOf<'fill_box'>, tab: Tab): Promise<Msg> {
    const s = await store.get();
    const entry = s.vault.resolve(pair.token);
    const isOwn = entry?.document !== undefined && entry.origin === new URL(tab.url).origin;
    // A value without this part, such as a last name that is missing, leaves its box empty.
    if (!entry || !isOwn || !hasPart(entry.kind, pair.part) || partOf(entry.kind, entry.value, pair.part) === null) {
      return { type: 'fill_box_result', result: 'refused' };
    }
    typing.set(tab.id, { text: pair.token, part: pair.part, confirmed });
    try {
      return parseMsgResult(await sendToTab(tab.id, { type: 'fill_box', tabId: tab.id, pair, confirmed }), 'fill_box_result');
    } catch {
      return { type: 'fill_box_result', result: 'error' };
    } finally {
      typing.delete(tab.id);
    }
  }

  return { read, fill };
}
