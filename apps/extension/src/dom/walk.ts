import { OVERLAY_TAG } from './overlay';

export type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** A stretch of text with no block boundary inside it, which a reader sees as one line or paragraph. */
export interface TextRun {
  type: 'text';
  nodes: readonly Text[];
  el: Element;
}

export interface FieldItem {
  type: 'field';
  el: Field;
}

/** Text that is not in a text node: alternative text of an image. */
export interface LabelItem {
  type: 'label';
  el: Element;
  text: string;
}

export type Item = TextRun | FieldItem | LabelItem;

export interface Walked {
  items: Item[];
  elements: Element[];
  /** Documents and shadow roots that were entered. Each needs its own mutation observer. */
  roots: Node[];
}

export const SKIPPED: ReadonlySet<string> = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', OVERLAY_TAG.toUpperCase()]);
const FIELDS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

// Realm-independent checks: an iframe has its own Element and Text constructors.
export const isElement = (node: Node | null): node is Element => node?.nodeType === Node.ELEMENT_NODE;
const isText = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;
export const isField = (el: Element): el is Field => FIELDS.has(el.tagName);

/** Walks `root` in reading order, through shadow roots and same-origin frames. */
export function walk(root: Node): Walked {
  const items: Item[] = [];
  const elements: Element[] = [];
  const roots: Node[] = root.nodeType === Node.DOCUMENT_NODE ? [root] : [];
  let run: Text[] = [];

  const flush = (): void => {
    const el = run[0]?.parentElement ?? (run[0]?.getRootNode() as ShadowRoot | undefined)?.host;
    if (el && run.some((node) => node.data.trim() !== '')) items.push({ type: 'text', nodes: run, el });
    run = [];
  };

  const enter = (inner: Node): void => {
    flush();
    roots.push(inner);
    for (const child of inner.childNodes) visit(child);
    flush();
  };

  const visit = (node: Node): void => {
    if (isText(node)) {
      run.push(node);
      return;
    }
    if (!isElement(node) || SKIPPED.has(node.tagName)) return;
    elements.push(node);
    if (isField(node)) {
      flush();
      items.push({ type: 'field', el: node });
      return;
    }
    const isBlock = !isInline(node);
    if (isBlock) flush();
    const alt = node.tagName === 'IMG' ? node.getAttribute('alt')?.trim() : '';
    if (alt) items.push({ type: 'label', el: node, text: alt });
    for (const inner of innerRoots(node)) enter(inner);
    for (const child of node.childNodes) visit(child);
    if (isBlock) flush();
  };

  if (isElement(root)) visit(root);
  else for (const child of root.childNodes) visit(child);
  flush();
  return { items, elements, roots };
}

/** The nearest ancestor that starts a new line, so a rescan sees a split number whole. */
export function blockOf(node: Node): Element | null {
  let el = isElement(node) ? node : node.parentElement;
  while (el?.parentElement && isInline(el)) el = el.parentElement;
  if (el) return el;
  const root = node.getRootNode();
  return root.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? (root as ShadowRoot).host : null;
}

function isInline(el: Element): boolean {
  if (el.tagName === 'BR') return false;
  const display = el.ownerDocument.defaultView?.getComputedStyle(el).display ?? 'block';
  return display.startsWith('inline') || display === 'contents';
}

/** The trees nested in an element: its shadow root, or the document of a same-origin frame. */
export function innerRoots(el: Element): Node[] {
  return [shadowRootOf(el), frameDocument(el)].filter((root) => root !== null);
}

/** Content scripts may open closed shadow roots too; pages use them, so we must look inside. */
function shadowRootOf(el: Element): ShadowRoot | null {
  if (el.shadowRoot) return el.shadowRoot;
  const canHost = el.localName.includes('-') || CLOSED_HOSTS.has(el.localName);
  if (!canHost) return null;
  return chrome.dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? null;
}

/** Built-in elements that may host a shadow root, per the DOM standard. */
const CLOSED_HOSTS = new Set(
  'article aside blockquote body div footer h1 h2 h3 h4 h5 h6 header main nav p section span'.split(' '),
);

function frameDocument(el: Element): Document | null {
  if (el.tagName !== 'IFRAME') return null;
  try {
    const inner = (el as HTMLIFrameElement).contentDocument;
    if (!inner) return null;
    const origin = inner.defaultView?.origin;
    return origin === window.origin ? inner : null;
  } catch {
    // Cross-origin: covered by the pixel path (Task 11).
    return null;
  }
}
