import { canHover, el, isReduced, lerp } from './util.js';

const INTERACTIVE = 'a, button, textarea, [tabindex="0"], .hero-tile, .hero-mark, .headline-token';

/** An asterisk that trails the pointer and opens up over anything that responds. The real cursor stays. */
export function startCursor() {
  if (isReduced() || !canHover()) return;
  const cursor = el('div', 'cursor');
  cursor.setAttribute('aria-hidden', 'true');
  cursor.innerHTML = '<svg><use href="#asterisk"/></svg>';
  document.body.append(cursor);

  const target = { x: -100, y: -100 };
  const at = { x: -100, y: -100, angle: 0 };
  let isRunning = false;

  const frame = () => {
    const dx = target.x - at.x;
    const dy = target.y - at.y;
    at.x = lerp(at.x, target.x, 0.2);
    at.y = lerp(at.y, target.y, 0.2);
    at.angle += dx * 0.9;
    cursor.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    cursor.firstChild.style.rotate = `${at.angle.toFixed(1)}deg`;
    // Sleep once it has caught up, rather than run a frame loop on a still page.
    isRunning = Math.hypot(dx, dy) > 0.2;
    if (isRunning) requestAnimationFrame(frame);
  };

  addEventListener(
    'pointermove',
    ({ clientX, clientY, target: under, pointerType }) => {
      if (pointerType !== 'mouse') return;
      target.x = clientX;
      target.y = clientY;
      const isNode = under instanceof Element;
      cursor.classList.add('is-shown');
      cursor.classList.toggle('is-open', isNode && under.closest(INTERACTIVE) !== null);
      cursor.classList.toggle('is-text', isNode && under.closest('textarea') !== null);
      if (!isRunning) {
        isRunning = true;
        requestAnimationFrame(frame);
      }
    },
    { passive: true },
  );
  document.addEventListener('pointerleave', () => cursor.classList.remove('is-shown'));
  addEventListener('pointerdown', () => cursor.classList.add('is-down'));
  addEventListener('pointerup', () => cursor.classList.remove('is-down'));
}
