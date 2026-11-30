import { startBench } from './bench.js';
import { startCta } from './cta.js';
import { startCursor } from './cursor.js';
import { startHeader } from './header.js';
import { startHero } from './hero.js';
import { startIntro } from './intro.js';
import { startPlayground } from './playground.js';
import { startScroll } from './scroll.js';
import { startSteal } from './steal.js';

document.documentElement.classList.add('js');

// Each part is independent and the page reads without any of them, so one failing must not stop the rest.
for (const start of [
  startIntro,
  startHeader,
  startScroll,
  startHero,
  startPlayground,
  startSteal,
  startBench,
  startCta,
  startCursor,
]) {
  try {
    start();
  } catch (error) {
    reportError(error);
  }
}
