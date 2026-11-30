import { isElement, isField, SKIPPED } from './walk';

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

/** The name a page gives an element on purpose. Empty when it only stands next to some text. */
export function explicitLabel(el: Element): string {
  const own = el.getAttribute('aria-label')?.trim();
  const referenced = own ? [] : labelledBy(el);
  const attached = isField(el) ? [...((el as HTMLInputElement).labels ?? [])].flatMap(textPieces) : [];
  const legend = el.tagName === 'FIELDSET' ? textPieces(el.querySelector(':scope > legend') ?? el) : [];
  const pieces = [own ? [own] : [], referenced, attached, legend].find((list) => list.some((text) => text.trim() !== ''));
  return (pieces ?? []).map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ');
}

/** "otpCode" and "user_password" become separate words. */
export function toWords(name: string | null): string {
  return (name ?? '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .toLowerCase();
}

/** The accessible name, simplified: enough for a person or a model to tell the controls apart. */
export function labelOf(el: Element): string {
  return labelPieces(el).join(' ');
}

/** The name in pieces, one per text node. Gluing them would hide a number behind its neighbour's digits. */
export function labelPieces(el: Element): string[] {
  const candidates: (() => (string | null)[])[] = [
    () => [el.getAttribute('aria-label')],
    () => labelledBy(el),
    () => (isField(el) ? [...((el as HTMLInputElement).labels ?? [])].flatMap(textPieces) : []),
    () => [isField(el) && ['submit', 'reset', 'button'].includes(el.type) ? el.value : null],
    () => (isField(el) ? [] : textPieces(el)),
    () => [el.getAttribute('placeholder')],
    () => [el.getAttribute('title')],
    () => [el.getAttribute('alt')],
    () => [el.getAttribute('name')],
  ];
  for (const candidate of candidates) {
    const pieces = candidate().flatMap((text) => text?.replace(/\s+/g, ' ').trim() || []);
    if (pieces.length > 0) return pieces;
  }
  return [];
}

function labelledBy(el: Element): string[] {
  const ids = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) ?? [];
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids.flatMap((id) => {
    const source = root.getElementById?.(id);
    return source ? textPieces(source) : [];
  });
}

/** The text nodes under `node`, leaving out fields nested in it and anything that is not shown as text. */
function textPieces(node: Node): string[] {
  if (node.nodeType === Node.TEXT_NODE) return [(node as Text).data];
  if (isElement(node) && (isField(node) || SKIPPED.has(node.tagName))) return [];
  return [...node.childNodes].flatMap(textPieces);
}
