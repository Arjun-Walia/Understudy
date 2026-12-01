import type { Field } from './walk';

/** The buttons that answer one question together, in the order of the page. */
export function radios(el: HTMLInputElement): HTMLInputElement[] {
  if (el.name === '') return [el];
  const root = el.form ?? (el.getRootNode() as Document | ShadowRoot);
  return [...root.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter(
    ({ name, form }) => name === el.name && form === el.form,
  );
}

/** An element that stands for the whole question. One that holds other questions too says nothing about this one. */
export function radioGroup(el: HTMLInputElement): Element | null {
  const container = el.closest('fieldset, [role="radiogroup"]');
  if (!container) return null;
  const own = radios(el);
  const fields = [...container.querySelectorAll<Field>('input:not([type="hidden"]), select, textarea')];
  return fields.every((field) => own.includes(field as HTMLInputElement)) ? container : null;
}
