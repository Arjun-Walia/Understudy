import { MAX_BOXES, parseMsgResult, type FormBox, type Kind, type MsgOf } from '@understudy/core';
import { questionOf } from './asks';
import { idOf } from './ids';
import { isSeen } from './seen';
import { sensitiveKind } from './secrets';
import { isField, walk, type Field } from './walk';

const TYPES: Readonly<Record<string, FormBox['type']>> = {
  text: 'text',
  tel: 'text',
  email: 'text',
  number: 'text',
  date: 'date',
  radio: 'radio',
  'select-one': 'list',
};

/** Never filled, and not even mentioned: a password or a card is not a field of a document. */
const PRIVATE: ReadonlySet<Kind> = new Set(['PASSWORD', 'OTP', 'CVV', 'CARD']);

/** Asks the worker to make labels safe. It fails when it cannot. */
export type Clean = (labels: string[]) => Promise<string[]>;

/** The questions of the form on this page. Nothing that is in it, nothing there is to choose, no other text. */
export async function readForm(clean: Clean = cleanInWorker): Promise<MsgOf<'form_result'>> {
  const all = fillable(document);
  // Such a form is not mentioned at all. A search box in the header must not stop the form below it.
  const fields = all.filter((el) => !sendsElsewhere(el));
  if (fields.length === 0 && all.length > 0) return { type: 'form_result', ok: false, reason: 'foreign_form' };
  const labels = await clean(fields.map(questionOf));
  if (labels.length !== fields.length) throw new Error('The form could not be read safely');
  const boxes = fields.map((el, i) => ({ id: idOf(el), type: typeOf(el)!, label: labels[i]! }));
  return { type: 'form_result', ok: true, boxes, documents: [] };
}

export function fillable(root: Node): Field[] {
  const groups = new Set<string>();
  return walk(root)
    .elements.filter(isField)
    .filter((el) => isFillable(el) && isSeen(el) && isFirstOfGroup(el, groups))
    .slice(0, MAX_BOXES);
}

/** A single line, a list or a choice that is open, empty, and not a secret. */
export function isFillable(el: Field): boolean {
  const isOpen = !el.disabled && !(el as HTMLInputElement).readOnly;
  const isSearch = el.getAttribute('role') === 'searchbox' || /search/i.test(el.closest('[role="search"]')?.role ?? '');
  if (!typeOf(el) || !isOpen || isSearch) return false;
  const kind = sensitiveKind(el);
  return isEmpty(el) && !(kind && PRIVATE.has(kind));
}

export function typeOf(el: Field): FormBox['type'] | undefined {
  return Object.hasOwn(TYPES, el.type) ? TYPES[el.type] : undefined;
}

/** What the user already answered stays as it is. */
export function isEmpty(el: Field): boolean {
  if (el.type === 'radio') return !radios(el as HTMLInputElement).some(({ checked }) => checked);
  // The first choice of a list is where every list starts. It is no answer, whatever its value is.
  if (el.tagName === 'SELECT') return (el as HTMLSelectElement).selectedIndex <= 0;
  return el.value === '';
}

export function radios(el: HTMLInputElement): HTMLInputElement[] {
  if (el.name === '') return [el];
  const root = el.form ?? (el.getRootNode() as Document | ShadowRoot);
  return [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(
    ({ name, form }) => name === el.name && form === el.form,
  );
}

/** Whether what is typed here would be posted to another site. */
export function sendsElsewhere(el: Field): boolean {
  const { form } = el;
  if (!form) return false;
  // Through attributes: a box named "action" would otherwise stand in for the form's own property.
  const buttons = [...form.elements].filter((button) => button.hasAttribute('formaction'));
  const targets = [form.getAttribute('action'), ...buttons.map((button) => button.getAttribute('formaction'))];
  return targets.some((target) => target !== null && target.trim() !== '' && !staysHere(target, el));
}

function staysHere(target: string, { ownerDocument }: Element): boolean {
  if (!URL.canParse(target, ownerDocument.baseURI)) return false;
  const { protocol, origin } = new URL(target, ownerDocument.baseURI);
  return protocol === 'javascript:' || origin === window.origin;
}

function isFirstOfGroup(el: Field, seen: Set<string>): boolean {
  if (el.type !== 'radio') return true;
  const key = idOf(radios(el as HTMLInputElement)[0] ?? el);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

async function cleanInWorker(labels: string[]): Promise<string[]> {
  const segments = labels.map((text) => ({ text, spans: [] }));
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'tokenize', segments });
  const { texts, verified } = parseMsgResult(reply, 'tokenize_result');
  if (!verified) throw new Error('The form could not be read safely');
  return texts;
}
