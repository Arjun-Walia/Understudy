import { REDACTION_THRESHOLD, type Box } from '@understudy/core';
import type { DomSpan } from './scan';

export const OVERLAY_TAG = 'understudy-overlay';

const STYLE = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; }
  .box { position: fixed; box-sizing: border-box; border: 2px solid #000; outline: 2px solid #e5ff66; border-radius: 4px; }
  .miss { border-style: dashed; outline-color: #d9d9d9; }
  .tag { position: absolute; right: -2px; bottom: 100%; padding: 1px 6px; background: #000; color: #e5ff66;
    font: 500 11px/16px "JetBrains Mono", ui-monospace, monospace; white-space: nowrap; }
`;

/** Boxes around detections. Lives in a closed shadow root, ignores the pointer, and is never scanned. */
export class Overlay {
  #host: HTMLElement | null = null;
  #layer: HTMLElement | null = null;
  #frame = 0;
  readonly #refresh = (): void => {
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(() => this.#draw());
  };

  constructor(private readonly findSpans: () => readonly DomSpan[]) {}

  get isOn(): boolean {
    return this.#host !== null;
  }

  show(): void {
    if (this.#host) return;
    this.#host = document.createElement(OVERLAY_TAG);
    this.#host.setAttribute('aria-hidden', 'true');
    const shadow = this.#host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    this.#layer = document.createElement('div');
    shadow.append(style, this.#layer);
    document.documentElement.append(this.#host);
    addEventListener('scroll', this.#refresh, { capture: true, passive: true });
    addEventListener('resize', this.#refresh, { passive: true });
    this.#draw();
  }

  hide(): void {
    removeEventListener('scroll', this.#refresh, { capture: true });
    removeEventListener('resize', this.#refresh);
    this.#host?.remove();
    this.#host = null;
    this.#layer = null;
  }

  refresh(): void {
    if (this.#host) this.#refresh();
  }

  #draw(): void {
    this.#layer?.replaceChildren(
      ...this.findSpans().flatMap((span) => {
        const box = boxOf(span);
        return box ? [drawBox(span, box)] : [];
      }),
    );
  }
}

function drawBox({ kind, confidence }: DomSpan, { x, y, w, h }: Box): HTMLElement {
  const isMiss = confidence < REDACTION_THRESHOLD;
  const el = document.createElement('div');
  el.className = isMiss ? 'box miss' : 'box';
  Object.assign(el.style, { left: `${x - 2}px`, top: `${y - 2}px`, width: `${w + 4}px`, height: `${h + 4}px` });
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = isMiss ? 'CHECKSUM FAILED' : kind;
  el.append(tag);
  return el;
}

/** Where a detection sits in the top viewport, or null when nothing of it is rendered. */
export function boxOf(span: DomSpan): Box | null {
  const rect = (span.range ?? span.el).getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  let { x, y } = rect;
  let frame = span.el.ownerDocument.defaultView?.frameElement;
  while (frame) {
    const outer = frame.getBoundingClientRect();
    x += outer.x + frame.clientLeft;
    y += outer.y + frame.clientTop;
    frame = frame.ownerDocument.defaultView?.frameElement;
  }
  return { x, y, w: rect.width, h: rect.height };
}
