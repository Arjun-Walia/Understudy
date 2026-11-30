import { parseMsg, type Msg } from '@understudy/core';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { act } from '../src/dom/act';
import { fillBox } from '../src/dom/fill';
import { readForm } from '../src/dom/form';
import { Overlay } from '../src/dom/overlay';
import { snapshot } from '../src/dom/snapshot';
import { watch, type Detection } from '../src/dom/watch';

/** Time for a framework to render the result of an action before the page is read. */
const SETTLE_MS = 80;

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  main() {
    const scope = globalThis as { understudyLoaded?: boolean };
    if (scope.understudyLoaded) return;
    scope.understudyLoaded = true;

    const page = crypto.randomUUID();
    const watcher = watch(
      (detection) => report(detection, page),
      () => overlay.refresh(),
    );
    const overlay = new Overlay(() => watcher.spans());

    chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
      if (sender.id !== chrome.runtime.id) return;
      const msg = parseMsg(raw);
      if (msg?.type === 'overlay') {
        if (msg.on) overlay.show();
        else overlay.hide();
        reply();
        return;
      }
      if (msg?.type === 'form_read' || msg?.type === 'fill_box') {
        void answerForm(msg, overlay).then(reply);
        return true;
      }
      if (msg?.type !== 'observe' && msg?.type !== 'act') return;
      void answer(msg, overlay).then(reply);
      return true;
    });
  },
});

async function answer(msg: Extract<Msg, { type: 'observe' | 'act' }>, overlay: Overlay): Promise<Msg> {
  try {
    if (msg.type === 'act') {
      const result = await act(msg.action);
      decorate(() => overlay.acted(msg.action, result));
      return { type: 'act_result', result };
    }
    await domReady();
    decorate(() => overlay.reading());
    await delay(SETTLE_MS);
    return { type: 'observe_result', ok: true, observation: await snapshot() };
  } catch (error) {
    if (msg.type === 'act') return { type: 'act_result', result: { ok: false, reason: 'error' } };
    const reason = error instanceof Error ? error.message : 'Unexpected error';
    return { type: 'observe_result', ok: false, error: reason.slice(0, 1_000) };
  }
}

async function answerForm(msg: Extract<Msg, { type: 'form_read' | 'fill_box' }>, overlay: Overlay): Promise<Msg> {
  try {
    if (msg.type === 'form_read') {
      await domReady();
      decorate(() => overlay.reading());
      return await readForm();
    }
    const { box, token } = msg.pair;
    const result = await fillBox(msg.pair, msg.confirmed);
    if (result === 'filled') decorate(() => overlay.acted({ type: 'type', id: box, text: token }, { ok: true }));
    return { type: 'fill_box_result', result };
  } catch {
    if (msg.type === 'fill_box') return { type: 'fill_box_result', result: 'error' };
    return { type: 'form_result', ok: false, reason: 'unreadable' };
  }
}

/** Drawing may fail on an unusual page. That must not turn an action that happened into an error. */
function decorate(draw: () => void): void {
  try {
    draw();
  } catch {
    return;
  }
}

function report({ isNearMiss, ...detail }: Detection, page: string): void {
  const event = { id: crypto.randomUUID(), ts: Date.now(), kind: isNearMiss ? 'near_miss' : 'detected' };
  // Rejects when the extension was reloaded under this page. The detection is only lost for display.
  chrome.runtime
    .sendMessage({ type: 'ledger', event: { ...event, detail: { ...detail, page } } })
    .catch(() => undefined);
}

function domReady(): Promise<void> {
  if (document.readyState !== 'loading') return Promise.resolve();
  return new Promise((done) => document.addEventListener('DOMContentLoaded', () => done(), { once: true }));
}

function delay(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}
