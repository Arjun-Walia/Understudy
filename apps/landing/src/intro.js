import { $, isReduced, scramble, wait } from './util.js';

const SEEN = 'understudy-intro';

/**
 * The product in a second and a half: a number, a redaction bar, a token, and the curtain lifts.
 * Shown once per visit, and any input skips it.
 */
export async function startIntro() {
  const intro = $('.intro');
  if (!intro) return;
  if (isReduced() || wasSeen()) return finish(intro);

  const skip = () => finish(intro);
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
    addEventListener(type, skip, { once: true, passive: true });
  }
  const value = $('.intro-value', intro);
  intro.classList.add('is-playing');
  await wait(380);
  intro.classList.add('is-barred');
  await wait(300);
  await scramble(value, '[[AADHAAR_1]]', 360);
  await wait(230);
  finish(intro);
}

function finish(intro) {
  if (intro.classList.contains('is-done')) return;
  remember();
  document.documentElement.classList.add('is-open');
  intro.classList.add('is-done');
  setTimeout(() => intro.remove(), 900);
}

// Storage throws where a visitor has blocked it. The only cost is seeing the opening again.
function wasSeen() {
  try {
    return sessionStorage.getItem(SEEN) !== null;
  } catch {
    return false;
  }
}

function remember() {
  try {
    sessionStorage.setItem(SEEN, '1');
  } catch {
    return;
  }
}
