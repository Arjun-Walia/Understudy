const reducedQuery = matchMedia('(prefers-reduced-motion: reduce)');
const hoverQuery = matchMedia('(hover: hover) and (pointer: fine)');
const compactQuery = matchMedia('(max-width: 767px)');

export const isReduced = () => reducedQuery.matches;
export const canHover = () => hoverQuery.matches;
export const isCompact = () => compactQuery.matches;
export const onCompactChange = (listener) => compactQuery.addEventListener('change', listener);

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (from, to, t) => from + (to - from) * t;
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** Creates an element. Strings become text nodes, so nothing a visitor types is ever parsed as HTML. */
export function el(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

/** Runs `frame` at most once per animation frame, however often it is asked to. */
export function throttleToFrame(frame) {
  let isPending = false;
  return () => {
    if (isPending) return;
    isPending = true;
    requestAnimationFrame(() => {
      isPending = false;
      frame();
    });
  };
}

/** Calls `enter` the first time `target` is on screen. */
export function onceVisible(target, enter, threshold = 0.35) {
  if (!('IntersectionObserver' in window)) return enter();
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      enter();
    },
    { threshold },
  );
  observer.observe(target);
}

/** Calls `change` whenever `target` enters or leaves the screen. */
export function whileVisible(target, change) {
  new IntersectionObserver((entries) => change(entries.at(-1).isIntersecting)).observe(target);
}

const NOISE = '█▓▒/\\[]#*_0123456789';
const running = new WeakMap();

/**
 * Settles an element's text from left to right out of redaction noise. The final text is set at once for
 * assistive technology through aria-label on the caller's side; a newer call cancels an older one.
 */
export function scramble(node, text, duration = 420) {
  const run = Symbol('scramble');
  running.set(node, run);
  if (isReduced()) {
    node.textContent = text;
    return Promise.resolve();
  }
  const started = performance.now();
  return new Promise((done) => {
    const frame = (now) => {
      if (running.get(node) !== run) return done();
      const progress = clamp((now - started) / duration, 0, 1);
      const settled = Math.floor(progress * text.length);
      const noise = [...text.slice(settled)]
        .map((ch) => (ch === ' ' || ch === '\n' ? ch : NOISE[Math.floor(Math.random() * NOISE.length)]))
        .join('');
      node.textContent = text.slice(0, settled) + noise;
      if (progress < 1) return requestAnimationFrame(frame);
      node.textContent = text;
      done();
    };
    requestAnimationFrame(frame);
  });
}

/** Rolls a number up to its value. */
export function countUp(node, to, format, duration = 700) {
  const run = Symbol('count');
  running.set(node, run);
  if (isReduced()) {
    node.textContent = format(to);
    return;
  }
  const started = performance.now();
  const frame = (now) => {
    if (running.get(node) !== run) return;
    const t = clamp((now - started) / duration, 0, 1);
    node.textContent = format(to * (1 - (1 - t) ** 4));
    if (t < 1) requestAnimationFrame(frame);
    else node.textContent = format(to);
  };
  requestAnimationFrame(frame);
}

/** Plays a CSS animation class from the start, even if it is already there. */
export function replay(node, className) {
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

const SVG = 'http://www.w3.org/2000/svg';

/** Throws asterisks out of a point. Decoration only. */
export function burst(x, y, count = 14, tone = 'mixed') {
  if (isReduced()) return;
  const layer = el('div', 'burst');
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    const star = document.createElementNS(SVG, 'svg');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', '#asterisk');
    star.append(use);
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
    const reach = 90 + Math.random() * 190;
    const size = 18 + Math.random() * 40;
    Object.assign(star.style, { left: `${x}px`, top: `${y}px`, width: `${size}px`, height: `${size}px` });
    star.style.color = tone === 'mixed' ? ['#000', '#fff', '#eaff72'][i % 3] : tone;
    const flight = (share) =>
      `translate(calc(-50% + ${Math.cos(angle) * reach * share}px), calc(-50% + ${Math.sin(angle) * reach * share + share * share * 40}px))`;
    const turn = 220 + Math.random() * 300;
    star.animate(
      [
        { transform: `${flight(0)} rotate(0deg) scale(.4)` },
        { transform: `${flight(0.8)} rotate(${turn * 0.7}deg) scale(1)`, offset: 0.45 },
        { transform: `${flight(1)} rotate(${turn}deg) scale(0)` },
      ],
      { duration: 750 + Math.random() * 450, easing: 'cubic-bezier(.22,.9,.4,1)', fill: 'forwards' },
    );
    layer.append(star);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1300);
}
