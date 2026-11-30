import { useEffect, useRef, useState } from 'react';

const isReduced = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A number that rolls up to its value. The first value is shown at once. */
export function useCountUp(value: number, duration = 520): number {
  const [shown, setShown] = useState(value);
  const from = useRef(value);

  useEffect(() => {
    if (from.current === value) return;
    if (isReduced()) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = from.current;
    const started = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - started) / duration);
      const next = Math.round(start + (value - start) * (1 - (1 - t) ** 3));
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  return shown;
}

const STAR =
  'polygon(42% 0,58% 0,58% 30%,79% 9%,91% 21%,70% 42%,100% 42%,100% 58%,70% 58%,91% 79%,79% 91%,58% 70%,58% 100%,42% 100%,42% 70%,21% 91%,9% 79%,30% 58%,0 58%,0 42%,30% 42%,9% 21%,21% 9%,42% 30%)';

/** Throws asterisks out of an element. Decoration only, and never in the way. */
export function burstFrom(origin: Element, count = 14): void {
  if (isReduced()) return;
  const { left, top, width, height } = origin.getBoundingClientRect();
  if (width === 0) return;
  const layer = document.createElement('div');
  layer.className = 'burst';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) {
    const star = document.createElement('i');
    const angle = (i / count) * Math.PI * 2;
    const reach = 60 + Math.random() * 120;
    const size = 10 + Math.random() * 22;
    const at = (share: number): string =>
      `translate(${Math.cos(angle) * reach * share}px, ${Math.sin(angle) * reach * share}px)`;
    Object.assign(star.style, {
      left: `${left + width / 2}px`,
      top: `${top + height / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
      background: i % 2 ? '#000' : '#fff',
      clipPath: STAR,
    });
    star.animate(
      [
        { transform: `${at(0)} scale(.4)` },
        { transform: `${at(0.8)} rotate(160deg) scale(1)`, offset: 0.45 },
        { transform: `${at(1)} rotate(280deg) scale(0)` },
      ],
      { duration: 700 + Math.random() * 350, easing: 'cubic-bezier(.22,.9,.4,1)', fill: 'forwards' },
    );
    layer.append(star);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1_100);
}
