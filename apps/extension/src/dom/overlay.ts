import { REDACTION_THRESHOLD, type Action, type ActResult, type Box } from '@understudy/core';
import { elementById, idOf } from './ids';
import { OVERLAY_STYLE } from './overlay-style';
import type { DomSpan } from './scan';

export const OVERLAY_TAG = 'understudy-overlay';

/** New boxes arrive one after another, so that a page full of them reads as a sweep. */
const STAGGER_S = 0.045;
const MAX_STAGGER_S = 0.6;

const FLASH_MS = 1_100;
const REFUSAL_MS = 2_600;
const SCAN_MS = 750;
const LEAVE_MS = 320;

const TOKEN = /\[\[[A-Z_]+_[0-9]+\]\]/;

/**
 * What a person sees on the page while the agent works: boxes around detections, and what became of
 * each action. Lives in a closed shadow root, ignores the pointer, is never scanned, and holds kinds
 * and tokens only.
 */
export class Overlay {
  #host: HTMLElement | null = null;
  #layer: HTMLElement | null = null;
  #effects: HTMLElement | null = null;
  #boxes = new Map<string, HTMLElement>();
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
    if (this.#host || !document.documentElement) return;
    this.#host = document.createElement(OVERLAY_TAG);
    this.#host.setAttribute('aria-hidden', 'true');
    const shadow = this.#host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_STYLE;
    this.#layer = document.createElement('div');
    this.#effects = document.createElement('div');
    shadow.append(style, this.#layer, this.#effects);
    document.documentElement.append(this.#host);
    addEventListener('scroll', this.#refresh, { capture: true, passive: true });
    addEventListener('resize', this.#refresh, { passive: true });
    this.#draw();
  }

  hide(): void {
    removeEventListener('scroll', this.#refresh, { capture: true });
    removeEventListener('resize', this.#refresh);
    cancelAnimationFrame(this.#frame);
    this.#host?.remove();
    this.#host = null;
    this.#layer = null;
    this.#effects = null;
    this.#boxes = new Map();
  }

  refresh(): void {
    if (this.#host) this.#refresh();
  }

  /** The agent is about to read the page. */
  reading(): void {
    this.#play(make('div', 'scan'), SCAN_MS);
  }

  /** The agent acted. Shows what Understudy made of it. */
  acted(action: Action, result: ActResult): void {
    if (!this.#host || (action.type !== 'type' && action.type !== 'click')) return;
    const el = elementById(action.id);
    const box = el && boxOfElement(el);
    if (!result.ok && result.reason === 'origin_mismatch') return this.#refused(`${result.token ?? ''} belongs to another site`, box);
    if (!result.ok && result.reason === 'wrong_field') return this.#refused(`This box does not ask for ${result.token ?? ''}`, box);
    if (!box) return;
    if (!result.ok) {
      if (result.reason === 'needs_consent') this.#around(box, 'flash wait', 'WAITING FOR YOU', REFUSAL_MS);
      return;
    }
    if (action.type === 'click') return this.#clicked(box);
    const token = TOKEN.exec(action.text)?.[0];
    this.#around(box, 'flash', token ? `ENTERED ${token}` : 'TYPED', FLASH_MS);
  }

  #refused(why: string, box: Box | null): void {
    const stamp = make('div', 'stamp', 'Refused');
    stamp.append(make('small', '', why));
    Object.assign(stamp.style, {
      left: `${Math.max(24, (box?.x ?? innerWidth / 4) - 10)}px`,
      top: `${Math.min(Math.max(40, (box?.y ?? innerHeight / 3) + 24), Math.max(40, innerHeight - 260))}px`,
    });
    this.#play(make('div', 'frame'), REFUSAL_MS);
    this.#play(stamp, REFUSAL_MS);
  }

  #around(box: Box, className: string, text: string, ms: number): void {
    const el = make('div', className);
    place(el, box, 3);
    el.append(make('span', 'label', text));
    this.#play(el, ms);
  }

  #clicked({ x, y, w, h }: Box): void {
    const el = make('div', 'ripple');
    Object.assign(el.style, { left: `${x + w / 2}px`, top: `${y + h / 2}px` });
    this.#play(el, LEAVE_MS * 2);
  }

  #play(el: HTMLElement, ms: number): void {
    if (!this.#effects) return;
    this.#effects.append(el);
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), LEAVE_MS);
    }, ms);
  }

  /** Keeps the boxes that are still valid and moves them, so that only new ones are animated. */
  #draw(): void {
    if (!this.#layer) return;
    const next = new Map<string, HTMLElement>();
    let added = 0;
    for (const span of this.findSpans()) {
      const key = `${idOf(span.el)} ${span.kind} ${span.confidence} ${span.start ?? ''} ${span.end ?? ''}`;
      const box = next.has(key) ? null : boxOf(span);
      if (!box) continue;
      const known = this.#boxes.get(key);
      const el = known ?? makeBox(span, Math.min(added++ * STAGGER_S, MAX_STAGGER_S));
      place(el, box, 2);
      next.set(key, el);
      if (!known) this.#layer.append(el);
    }
    for (const [key, el] of this.#boxes) if (!next.has(key)) el.remove();
    this.#boxes = next;
  }
}

function make(tag: string, className: string, text = ''): HTMLElement {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function makeBox({ kind, confidence }: DomSpan, wait: number): HTMLElement {
  const isMiss = confidence < REDACTION_THRESHOLD;
  const el = make('div', isMiss ? 'box miss new' : 'box new');
  el.style.setProperty('--wait', `${wait.toFixed(3)}s`);
  el.append(make('span', 'bar'), make('span', 'tag', isMiss ? 'CHECKSUM FAILED' : kind));
  return el;
}

function place(el: HTMLElement, { x, y, w, h }: Box, margin: number): void {
  Object.assign(el.style, {
    left: `${x - margin}px`,
    top: `${y - margin}px`,
    width: `${w + margin * 2}px`,
    height: `${h + margin * 2}px`,
  });
}

/** Where a detection sits in the top viewport, or null when nothing of it is rendered. */
export function boxOf({ range, el }: DomSpan): Box | null {
  return inTopViewport((range ?? el).getBoundingClientRect(), el);
}

function boxOfElement(el: Element): Box | null {
  return inTopViewport(el.getBoundingClientRect(), el);
}

function inTopViewport(rect: DOMRect, el: Element): Box | null {
  if (rect.width === 0 || rect.height === 0) return null;
  let { x, y } = rect;
  let frame = el.ownerDocument.defaultView?.frameElement;
  while (frame) {
    const outer = frame.getBoundingClientRect();
    x += outer.x + frame.clientLeft;
    y += outer.y + frame.clientTop;
    frame = frame.ownerDocument.defaultView?.frameElement;
  }
  return { x, y, w: rect.width, h: rect.height };
}
