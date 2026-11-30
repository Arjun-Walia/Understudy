import { REDACTION_THRESHOLD } from '@understudy/core';
import { idOf } from './ids';
import { OVERLAY_TAG } from './overlay';
import { scan, type DomSpan } from './scan';
import { remember } from './secrets';
import { blockOf, innerRoots, isElement, isField, type Field } from './walk';

/** Long enough to batch a burst of changes, short enough to react well within 200 ms. */
const THROTTLE_MS = 30;

/** Scanning may take at most about this share of the time, however fast the page changes. */
const MAX_LOAD = 1 / 8;

/** More changed blocks than this and one full scan is cheaper. */
const MAX_BLOCKS = 400;

/** Attaching a shadow root or loading a frame causes no mutation, so those are looked for on a timer. */
const ADOPT_MS = 400;
const ADOPT_LOAD = 1 / 20;

/** A page that keeps generating matches must not flood the ledger. */
const MAX_REPORTS = 300;

const OBSERVED: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['type', 'autocomplete', 'value', 'alt'],
};

export interface Detection {
  kind: DomSpan['kind'];
  confidence: number;
  source: DomSpan['source'];
  domId: string;
  isNearMiss: boolean;
}

export interface Watcher {
  /** Every live detection, for the overlay. */
  spans(): readonly DomSpan[];
  stop(): void;
}

/** Scans the document, then rescans whatever changes, reporting each new detection once. */
export function watch(report: (detection: Detection) => void, onScan: () => void): Watcher {
  const seen = new WeakMap<Element, Set<string>>();
  const observed = new WeakSet<Node>();
  const dirty = new Set<Node>();
  let live: readonly DomSpan[] = [];
  let reports = 0;
  let scanMs = 0;
  let adopting: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const observer = new MutationObserver((records) => {
    for (const { target, type, addedNodes, removedNodes } of records) {
      const touched = [...addedNodes, ...removedNodes];
      const isOwn = type === 'childList' && touched.length > 0 && touched.every(isOverlay);
      if (isOwn) continue;
      for (const node of removedNodes) rememberRemoved(node);
      // Rescan what was added, not the parent it was added to: that may be the whole page.
      if (type === 'childList') addedNodes.forEach(mark);
      else mark(target);
    }
  });

  const mark = (node: Node): void => {
    dirty.add(node);
    timer ??= setTimeout(flush, Math.max(THROTTLE_MS, scanMs / MAX_LOAD));
  };

  const flush = (): void => {
    timer = undefined;
    const started = performance.now();
    const blocks = new Set([...dirty].map((node) => (node.isConnected ? (blockOf(node) ?? document) : document)));
    dirty.clear();
    if (blocks.size > MAX_BLOCKS || blocks.has(document)) rescan(document);
    else for (const block of blocks) rescan(block);
    onScan();
    scanMs = performance.now() - started;
  };

  const rescan = (root: Node): void => {
    const { items, roots } = scan(root);
    for (const inner of roots) observe(inner);
    const spans = items.flatMap((item) => item.spans);
    const kept = live.filter(({ el }) => el.isConnected && !composedContains(root, el));
    live = root === document ? spans : [...kept, ...spans];
    for (const span of spans) reportOnce(span);
  };

  const reportOnce = (span: DomSpan): void => {
    // An empty password field is worth a box, but not a ledger entry on every rescan.
    const key = `${span.kind} ${span.confidence} ${span.start ?? ''} ${span.end ?? ''}`;
    const keys = seen.get(span.el) ?? new Set();
    if (keys.has(key) || reports >= MAX_REPORTS) return;
    seen.set(span.el, keys.add(key));
    reports++;
    const { kind, confidence, source, el } = span;
    report({ kind, confidence, source, domId: idOf(el), isNearMiss: confidence < REDACTION_THRESHOLD });
  };

  const observe = (root: Node): void => {
    if (observed.has(root)) return;
    observed.add(root);
    observer.observe(root, OBSERVED);
    root.addEventListener('input', onInput, { capture: true, passive: true });
  };

  /** Typing changes a field's value without a mutation. */
  const onInput = (event: Event): void => {
    const [target] = event.composedPath();
    if (!target || !isElement(target as Node)) return;
    // At once, not after the throttle: the page may swap the field in response to this very event.
    if (isField(target as Element)) remember(target as Field);
    mark(target as Node);
  };

  const adopt = (): void => {
    const started = performance.now();
    for (const el of document.querySelectorAll('*')) {
      const inner = innerRoots(el).some((root) => !observed.has(root));
      if (inner) mark(el);
    }
    adopting = setTimeout(adopt, Math.max(ADOPT_MS, (performance.now() - started) / ADOPT_LOAD));
  };

  observe(document);
  rescan(document);
  adopting = setTimeout(adopt, ADOPT_MS);
  return {
    spans: () => live.filter(({ el }) => el.isConnected),
    stop: () => {
      clearTimeout(timer);
      clearTimeout(adopting);
      observer.disconnect();
    },
  };
}

/** A password field that a page replaces keeps its value after removal. This is the last chance to note it. */
function rememberRemoved(node: Node): void {
  if (!isElement(node)) return;
  if (isField(node)) remember(node);
  for (const el of node.querySelectorAll('input, textarea')) remember(el as Field);
}

function isOverlay(node: Node): boolean {
  return isElement(node) && node.localName === OVERLAY_TAG;
}

/** Like contains(), but through shadow roots and frames. */
function composedContains(root: Node, el: Element): boolean {
  let node: Node | null = el;
  while (node) {
    if (node === root) return true;
    node = parentAcross(node);
  }
  return false;
}

function parentAcross(node: Node): Node | null {
  if (node.parentNode) return node.parentNode;
  if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) return (node as ShadowRoot).host ?? null;
  if (node.nodeType === Node.DOCUMENT_NODE) return (node as Document).defaultView?.frameElement ?? null;
  return null;
}
