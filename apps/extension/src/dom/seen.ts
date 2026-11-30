/** Smaller than this, nobody reads a box or means to fill it. */
const MIN_SIDE = 8;

/** Fainter than this, all ancestors counted, a box is there for a program and not for a person. */
const MIN_OPACITY = 0.2;

/**
 * Whether a person can see this box. Filling boxes that nobody sees is a known way to steal more than the
 * user meant to give. Deciding it exactly is impossible, so this leans towards no.
 */
export function isSeen(box: Element): boolean {
  const el = faceOf(box);
  if (!el.isConnected || !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
  if (width < MIN_SIDE || height < MIN_SIDE) return false;
  const view = el.ownerDocument.defaultView;
  const page = el.ownerDocument.documentElement;
  if (!view || right + view.scrollX <= 0 || bottom + view.scrollY <= 0) return false;
  if (left + view.scrollX >= page.scrollWidth || top + view.scrollY >= page.scrollHeight) return false;
  if (opacityOf(el, view) < MIN_OPACITY || isColourless(el, view)) return false;
  // A box in a frame is seen when its frame is.
  return view.frameElement === null || isSeen(view.frameElement);
}

/** Whether nothing lies on top of the box's middle. Scrolls it into view, because only there it can be asked. */
export function isUncovered(box: Element): boolean {
  const el = faceOf(box);
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  const { left, top, width, height } = el.getBoundingClientRect();
  const root = el.getRootNode() as Document | ShadowRoot;
  const hit = root.elementFromPoint?.(left + width / 2, top + height / 2) ?? null;
  if (!hit) return false;
  const labels = [...((box as HTMLInputElement).labels ?? [])];
  return hit === el || el.contains(hit) || labels.some((label) => label === hit || label.contains(hit));
}

/** Radio buttons are often made invisible and drawn by their label, so the label is what a person sees. */
function faceOf(el: Element): Element {
  const { type, labels } = el as HTMLInputElement;
  return (type === 'radio' && labels?.[0]) || el;
}

/** Text, background and border without colour: nothing is left to see. */
function isColourless(el: Element, view: Window): boolean {
  const { color, backgroundColor, backgroundImage, borderTopWidth, borderTopColor } = view.getComputedStyle(el);
  const hasBorder = borderTopWidth !== '0px' && !isClear(borderTopColor);
  return isClear(color) && isClear(backgroundColor) && backgroundImage === 'none' && !hasBorder;
}

function isClear(color: string): boolean {
  // Four parts, the last of them none. Plain black, rgb(0, 0, 0), ends the same way.
  return color === 'transparent' || /^rgba\(.*,\s*0(?:\.0+)?\)$/.test(color);
}

function opacityOf(el: Element, view: Window): number {
  let opacity = 1;
  for (let node: Element | null = el; node; node = parentOf(node)) opacity *= Number(view.getComputedStyle(node).opacity);
  return opacity;
}

function parentOf(el: Element): Element | null {
  return el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
}
