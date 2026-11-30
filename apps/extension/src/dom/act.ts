import { parseMsgResult, type Action, type ActResult, type MsgOf } from '@understudy/core';
import { elementById } from './ids';
import { isEditable } from './label';
import { flagField } from './secrets';
import { isField, type Field } from './walk';

const TOKEN = /\[\[([A-Z_]+)_[0-9]+\]\]/;
const UNTYPABLE = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/** Asks the worker for the text with real values. Only answered while this tab is executing that action. */
export type Rehydrate = (text: string) => Promise<MsgOf<'rehydrate_result'>>;

export async function act(action: Action, rehydrate: Rehydrate = rehydrateInWorker): Promise<ActResult> {
  switch (action.type) {
    case 'click':
      return click(action.id);
    case 'type':
      return type(action.id, action.text, rehydrate);
    case 'scroll':
      window.scrollBy({ top: action.dy, behavior: 'instant' });
      return { ok: true };
    case 'navigate':
      // Tokens in an address are never rehydrated. Wait a tick so this reply is sent first.
      setTimeout(() => location.assign(action.url), 0);
      return { ok: true };
  }
}

function click(id: string): ActResult {
  const el = elementById(id) as HTMLElement | null;
  if (!el) return { ok: false, reason: 'not_found' };
  el.scrollIntoView({ block: 'center', behavior: 'instant' });
  el.focus?.();
  el.click();
  return { ok: true };
}

async function type(id: string, text: string, rehydrate: Rehydrate): Promise<ActResult> {
  const el = elementById(id);
  if (!el || !isTypable(el)) return { ok: false, reason: 'not_found' };

  const token = TOKEN.exec(text);
  let value = text;
  if (token) {
    const released = await rehydrate(text);
    if (!released.ok) return { ok: false, reason: released.reason, token: released.token };
    value = released.text;
    if (value !== text) flagField(el, token[1]!);
  }
  if (!el.isConnected) return { ok: false, reason: 'not_found' };
  return write(el, value) ? { ok: true } : { ok: false, reason: 'not_found' };
}

function isTypable(el: Element): boolean {
  if (!isField(el)) return isEditable(el);
  if (el.disabled) return false;
  return el.tagName === 'SELECT' || (!UNTYPABLE.has(el.type) && !(el as HTMLInputElement).readOnly);
}

function write(el: Element, value: string): boolean {
  (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'instant' });
  (el as HTMLElement).focus();
  if (!isField(el)) {
    el.textContent = value;
    announce(el);
    return true;
  }
  const chosen = el.tagName === 'SELECT' ? optionValue(el as HTMLSelectElement, value) : forField(el, value);
  if (chosen === undefined) return false;
  setNativeValue(el, chosen);
  announce(el);
  return true;
}

/** React and Vue shadow `value` on the element itself, so the prototype's setter must be used. */
function setNativeValue(el: Field, value: string): void {
  const view = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const { prototype } = {
    INPUT: view.HTMLInputElement,
    TEXTAREA: view.HTMLTextAreaElement,
    SELECT: view.HTMLSelectElement,
  }[el.tagName as 'INPUT' | 'TEXTAREA' | 'SELECT'];
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(el, value);
}

/** A date field accepts year-month-day only, whatever it shows. */
function forField(el: Field, value: string): string {
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return el.type === 'date' && date ? `${date[3]}-${date[2]}-${date[1]}` : value;
}

function optionValue(el: HTMLSelectElement, wanted: string): string | undefined {
  return [...el.options].find((option) => option.value === wanted || option.text.trim() === wanted.trim())?.value;
}

function announce(el: Element): void {
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

async function rehydrateInWorker(text: string): Promise<MsgOf<'rehydrate_result'>> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'rehydrate', text });
  return parseMsgResult(reply, 'rehydrate_result');
}
