import type { Field } from './walk';

/** React and Vue shadow `value` on the element itself, so the prototype's setter must be used. */
export function setNativeValue(el: Field, value: string): void {
  const view = (el.ownerDocument.defaultView ?? window) as Window & typeof globalThis;
  const { prototype } = {
    INPUT: view.HTMLInputElement,
    TEXTAREA: view.HTMLTextAreaElement,
    SELECT: view.HTMLSelectElement,
  }[el.tagName as 'INPUT' | 'TEXTAREA' | 'SELECT'];
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(el, value);
}

/** A date as this box takes it. A date field accepts year-month-day only, whatever it shows. */
export function forField(el: Field, value: string): string {
  const date = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!date) return value;
  const [, day, month, year] = date;
  if (el.type === 'date') return [year, month, day].join('-');
  // Other boxes say in their placeholder which order they expect. Without one it is the order used in India.
  const hint = /([dmy])\1+([^dmy\s]?\s?)([dmy])\3+\2([dmy])\4+/i.exec(el.getAttribute('placeholder') ?? '');
  const parts: Record<string, string | undefined> = { d: day, m: month, y: year };
  const order = hint ? [hint[1], hint[3], hint[4]].map((letter) => letter!.toLowerCase()) : [];
  return new Set(order).size === 3 ? order.map((letter) => parts[letter]).join(hint![2]) : value;
}

/**
 * Tells the page that the box was left, which is when many check or mask what is in it. The box is never
 * entered: that would open the site's calendar on top of the next box, and take the keyboard from the user.
 */
export function leave(el: Element): void {
  el.dispatchEvent(new FocusEvent('blur', { composed: true }));
  el.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
}

export function announce(el: Element): void {
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
