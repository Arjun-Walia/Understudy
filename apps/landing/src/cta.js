import { $, burst } from './util.js';

/** The decoration reacts to the pointer without shifting the link. */
export function startCta() {
  const pill = $('.install-action .pill');
  if (!pill) return;
  pill.addEventListener('pointerenter', ({ pointerType }) => {
    if (pointerType !== 'mouse') return;
    const { left, top, width, height } = pill.getBoundingClientRect();
    burst(left + width / 2, top + height / 2, 12, '#eaff72');
  });
}
