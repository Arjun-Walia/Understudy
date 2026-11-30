import { $, $$, clamp, isCompact, isReduced, throttleToFrame } from './util.js';

/** Reveals on entry, and everything that is scrubbed to the scroll position. */
export function startScroll() {
  startReveals();
  startDrift();
}

function startReveals() {
  if (isReduced() || !('IntersectionObserver' in window)) return;
  const reveal = (target) => {
    target.classList.add('is-revealed');
    observer.unobserve(target);
  };
  const observer = new IntersectionObserver(
    (entries) => entries.filter((entry) => entry.isIntersecting).forEach((entry) => reveal(entry.target)),
    { threshold: 0.16 },
  );
  for (const target of $$('[data-reveal]')) {
    target.classList.add('reveal-ready');
    observer.observe(target);
    target.addEventListener('focusin', () => reveal(target), { once: true });
  }
}

function startDrift() {
  const hero = $('.hero');
  const curtain = $('#protects');
  const install = $('.install');
  if (!hero || !curtain || !install) return;
  const heroLines = $$('.hero-line');
  const installLines = $$('.install h2 span');
  const tile = $('.hero-tile');
  let lastY = scrollY;
  let spin = 0;

  const drift = (lines, distance, directions) =>
    lines.forEach((line, i) => line.style.setProperty('--drift', `${(distance * directions[i]).toFixed(1)}px`));

  const update = throttleToFrame(() => {
    if (isReduced()) return;
    const covered = clamp((innerHeight - curtain.getBoundingClientRect().top) / Math.max(1, hero.clientHeight), 0, 1);
    drift(heroLines, innerWidth * (isCompact() ? 0.025 : 0.06) * covered, [1, -1, 0.74]);
    const end = install.getBoundingClientRect();
    const journey = clamp((innerHeight - end.top) / (end.height + innerHeight), 0, 1);
    drift(installLines, innerWidth * (journey - 0.5) * 0.3, [1, -1, 0.83]);
    spin += (scrollY - lastY) * 0.25;
    lastY = scrollY;
    tile?.style.setProperty('--spin', `${spin.toFixed(1)}deg`);
  });
  addEventListener('scroll', update, { passive: true });
  addEventListener('resize', update);
  update();
}
