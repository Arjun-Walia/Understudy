import { isFreeText, KINDS, parseMsgResult, pickOption, type FillResult, type Kind, type MsgOf, type Pair } from '@understudy/core';
import { asksFor, choiceOf, questionOf } from './asks';
import { isEmpty, isFillable, sendsElsewhere, typeOf } from './form';
import { elementById } from './ids';
import { radios } from './radio';
import { flagField } from './secrets';
import { isSeen, isUncovered } from './seen';
import { isField, type Field } from './walk';
import { announce, forField, leave, setNativeValue } from './write';

/** Asks the worker for the planned part of one value. Only answered while this tab is filling that box. */
export type Release = (pair: Pair, fits: boolean) => Promise<MsgOf<'rehydrate_result'>>;

/** Puts one field of a document into one box, if the box is still what it was and asks for it. */
export async function fillBox(pair: Pair, confirmed: boolean, release: Release = releaseFromWorker): Promise<FillResult> {
  const el = elementById(pair.box);
  const kind = kindOf(pair.token);
  if (!el || !kind || !isField(el)) return 'not_found';
  const refusal = whyNot(el, kind, confirmed);
  if (refusal) return refusal;

  const released = await release(pair, asksFor(el, kind));
  if (!released.ok) return released.reason === 'wrong_field' ? 'needs_click' : 'refused';
  // The page had time to change under our hands.
  const change = whyNot(el, kind, confirmed);
  if (change) return change;
  flagField(el, kind);
  return put(el, kind, pair, released.text) ? 'filled' : 'no_match';
}

function whyNot(el: Field, kind: Kind, confirmed: boolean): FillResult | null {
  if (!el.isConnected) return 'not_found';
  if (el.tagName === 'TEXTAREA') return 'free_text';
  if (!typeOf(el)) return 'not_found';
  if (!isEmpty(el)) return 'not_empty';
  if (!isFillable(el)) return 'refused';
  if (sendsElsewhere(el)) return 'foreign_form';
  if (!isSeen(el) || !isUncovered(el)) return 'not_seen';
  // The user may point at a box whose question is unclear. A box for remarks is not unclear.
  if (isFreeText(questionOf(el))) return 'free_text';
  return confirmed || asksFor(el, kind) ? null : 'needs_click';
}

function put(el: Field, kind: Kind, pair: Pair, value: string): boolean {
  if (el.type === 'radio') return choose(el as HTMLInputElement, kind, pair, value);
  if (el.tagName === 'SELECT') return select(el as HTMLSelectElement, kind, pair, value);
  const text = shaped(el as HTMLInputElement, kind, pair, value);
  if (text === null) return false;
  setNativeValue(el, text);
  announce(el);
  const isKept = el.value !== '';
  leave(el);
  return isKept;
}

function select(el: HTMLSelectElement, kind: Kind, { part }: Pair, value: string): boolean {
  const options = [...el.options].filter(({ disabled }) => !disabled);
  const chosen = options[pickOption(kind, part, value, options.map(({ text, value: code }) => ({ text, value: code })))];
  if (!chosen) return false;
  // Not by value: options may share one.
  chosen.selected = true;
  announce(el);
  leave(el);
  return true;
}

function choose(el: HTMLInputElement, kind: Kind, { part }: Pair, value: string): boolean {
  const group = radios(el).filter(({ disabled }) => !disabled);
  const chosen = group[pickOption(kind, part, value, group.map((radio) => ({ text: choiceOf(radio), value: radio.value })))];
  if (!chosen) return false;
  chosen.click();
  return chosen.checked;
}

/** The value as this box takes it, or null when it cannot hold all of it: half a number is a wrong number. */
function shaped(el: HTMLInputElement, kind: Kind, { part }: Pair, released: string): string | null {
  const isDate = kind === 'BIRTH_DATE' && part === 'full';
  if (el.type === 'date' && !isDate) return null;
  const value = isDate ? forField(el, released) : released;
  const fitsIn = (text: string): boolean => el.maxLength < 0 || text.length <= el.maxLength;
  const compact = kind === 'AADHAAR' ? value.replace(/\s/g, '') : value;
  if (el.type === 'number' || !fitsIn(value)) return fitsIn(compact) ? compact : null;
  return value;
}

function kindOf(token: string): Kind | undefined {
  const name = /^\[\[([A-Z_]+)_\d+\]\]$/.exec(token)?.[1];
  return KINDS.find((kind) => kind === name);
}

async function releaseFromWorker({ token, part }: Pair, fits: boolean): Promise<MsgOf<'rehydrate_result'>> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'rehydrate', text: token, part, fits });
  return parseMsgResult(reply, 'rehydrate_result');
}
