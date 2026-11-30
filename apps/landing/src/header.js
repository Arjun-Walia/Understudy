import { $, $$, isCompact, onCompactChange, throttleToFrame } from './util.js';

/** Ignore the small scroll jitter of trackpads and address bars. */
const HIDE_AFTER = 6;

export function startHeader() {
  const header = $('.site-header');
  if (!header) return;
  startMenu();

  let lastY = scrollY;
  const update = throttleToFrame(() => {
    const y = Math.max(0, scrollY);
    const isFocused = header.contains(document.activeElement) && document.activeElement.matches(':focus-visible');
    if (Math.abs(y - lastY) > HIDE_AFTER) {
      header.classList.toggle('is-hidden', y > lastY && y > 120 && !isFocused);
      lastY = y;
    }
    header.classList.toggle('is-floating', y > 40);
    header.dataset.tone = toneUnder(header);
    const range = document.documentElement.scrollHeight - innerHeight;
    document.documentElement.style.setProperty('--progress', range > 0 ? (y / range).toFixed(4) : '0');
  });
  addEventListener('scroll', update, { passive: true });
  addEventListener('resize', update);
  header.addEventListener('focusin', () => header.classList.remove('is-hidden'));
  update();
}

/** The colour of whatever is behind the header, so that it always reads. */
function toneUnder(header) {
  const under = document
    .elementsFromPoint(innerWidth / 2, header.offsetHeight - 1)
    .filter((node) => !header.contains(node))
    .map((node) => node.closest('[data-tone]'))
    .find((node) => node && node !== header);
  return under?.dataset.tone ?? 'gray';
}

function startMenu() {
  const button = $('.menu-button');
  const menu = $('.menu');
  if (!button || !menu) return;
  button.hidden = false;
  button.addEventListener('click', () => {
    menu.returnValue = '';
    menu.showModal();
    button.setAttribute('aria-expanded', 'true');
  });
  $('.menu-close', menu).addEventListener('click', () => menu.close());
  for (const link of $$('a', menu)) link.addEventListener('click', () => menu.close('follow-link'));
  menu.addEventListener('close', () => {
    button.setAttribute('aria-expanded', 'false');
    if (isCompact() && menu.returnValue !== 'follow-link') button.focus({ preventScroll: true });
  });
  onCompactChange(({ matches }) => {
    if (!matches && menu.open) menu.close();
  });
}
