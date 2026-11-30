import { isElement, isField } from './walk';

const ROLES: Record<string, string> = {
  A: 'link',
  BUTTON: 'button',
  SELECT: 'combobox',
  SUMMARY: 'button',
  TEXTAREA: 'textbox',
};
const INPUT_ROLES: Record<string, string> = {
  button: 'button',
  checkbox: 'checkbox',
  image: 'button',
  radio: 'radio',
  reset: 'button',
  submit: 'button',
};
const INTERACTIVE_ROLES = new Set(
  'button checkbox combobox link menuitem option radio searchbox slider switch tab textbox'.split(' '),
);

/** The role to show the agent, or null when the element is not something to act on. */
export function roleOf(el: Element): string | null {
  const explicit = el.getAttribute('role');
  if (explicit && INTERACTIVE_ROLES.has(explicit)) return explicit;
  if (el.tagName === 'INPUT') {
    const { type } = el as HTMLInputElement;
    return type === 'hidden' ? null : (INPUT_ROLES[type] ?? 'textbox');
  }
  if (el.tagName === 'A' && !el.hasAttribute('href')) return null;
  if (isEditable(el)) return 'textbox';
  return ROLES[el.tagName] ?? null;
}

/** True for the element that carries contenteditable, not for everything inside it. */
export function isEditable(el: Element): boolean {
  const value = el.getAttribute('contenteditable');
  return value !== null && value.toLowerCase() !== 'false';
}

/** The accessible name, simplified: enough for a person or a model to tell the controls apart. */
export function labelOf(el: Element): string {
  const candidates = [
    el.getAttribute('aria-label'),
    labelledBy(el),
    isField(el) ? labelText(el) : null,
    isField(el) && ['submit', 'reset', 'button'].includes(el.type) ? el.value : null,
    isField(el) ? null : el.textContent,
    el.getAttribute('placeholder'),
    el.getAttribute('title'),
    el.getAttribute('alt'),
    el.getAttribute('name'),
  ];
  return candidates.map((text) => text?.replace(/\s+/g, ' ').trim()).find((text) => text) ?? '';
}

function labelledBy(el: Element): string | null {
  const ids = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? [];
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids.map((id) => root.getElementById?.(id)?.textContent ?? '').join(' ');
}

/** Text of the labels, leaving out fields nested in them. */
function labelText(el: Element): string {
  const { labels } = el as HTMLInputElement;
  return [...(labels ?? [])].map(textWithoutFields).join(' ');
}

function textWithoutFields(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data;
  if (isElement(node) && isField(node)) return '';
  return [...node.childNodes].map(textWithoutFields).join('');
}
