const ids = new WeakMap<Element, string>();
const elements = new Map<string, WeakRef<Element>>();
let next = 1;

/** A short id that stays with the element for as long as it exists. */
export function idOf(el: Element): string {
  const known = ids.get(el);
  if (known !== undefined) return known;
  const id = `e${next++}`;
  ids.set(el, id);
  elements.set(id, new WeakRef(el));
  return id;
}

export function elementById(id: string): Element | null {
  const el = elements.get(id)?.deref();
  if (el?.isConnected) return el;
  elements.delete(id);
  return null;
}
