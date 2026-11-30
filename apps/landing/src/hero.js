import { $, $$, burst, canHover, clamp, isReduced, lerp, scramble, whileVisible } from './util.js';

const SECRET = 'Secrets';

/** Same number of letters, so the bar does not change width while it changes its mind. */
const REDACTED = ['███████', '[[PAN]]', '[[OTP]]', '█▓█▓█▓█'];

export function startHero() {
  const hero = $('.hero');
  if (!hero) return;
  splitLetters($$('.hero-word:not(.headline-token)', hero));
  startSecret($('.headline-token', hero));
  startEnvelope($('.hero-tile', hero));
  startBurst($('.hero-mark', hero), 'mixed');
  startBlink(hero);
  if (!isReduced() && canHover()) startPointer(hero);
}

/** One span per letter. The heading carries its own accessible name, so this is invisible to readers. */
function splitLetters(words) {
  for (const word of words) {
    const letters = [...word.textContent].map((ch) => {
      const letter = document.createElement('span');
      letter.className = 'letter';
      letter.textContent = ch;
      return letter;
    });
    word.replaceChildren(...letters);
  }
}

/** The word redacts itself under the pointer, and once on its own so that nobody misses it. */
function startSecret(token) {
  if (!token) return;
  const word = document.createElement('span');
  word.className = 'secret-word';
  word.textContent = SECRET;
  token.replaceChildren(word);
  lockWidth(token);
  document.fonts?.ready.then(() => lockWidth(token));
  let next = 0;
  const hide = () => scramble(word, REDACTED[next++ % REDACTED.length], 320);
  const show = () => scramble(word, SECRET, 520);
  token.addEventListener('pointerenter', hide);
  token.addEventListener('pointerleave', show);
  if (!isReduced()) setTimeout(() => hide().then(() => setTimeout(show, 420)), 3400);
}

/** Noise is wider or narrower than the word. The bar keeps the word's width, so nothing beside it moves. */
function lockWidth(token) {
  token.style.width = '';
  token.style.width = `${(token.offsetWidth / parseFloat(getComputedStyle(token).fontSize)).toFixed(4)}em`;
}

/** It opens for anybody. What is inside is a bar, because that is all anybody gets. */
function startEnvelope(tile) {
  tile?.addEventListener('click', () => tile.classList.toggle('is-open'));
}

function startBurst(target, tone) {
  target?.addEventListener('click', ({ clientX, clientY }) => burst(clientX, clientY, 18, tone));
}

function startBlink(hero) {
  const eyes = $('.eyes', hero);
  if (!eyes || isReduced()) return;
  let timer;
  const blink = () => {
    eyes.classList.add('is-blinking');
    setTimeout(() => eyes.classList.remove('is-blinking'), 130);
    timer = setTimeout(blink, 2200 + Math.random() * 3600);
  };
  whileVisible(hero, (isVisible) => {
    clearTimeout(timer);
    if (isVisible) timer = setTimeout(blink, 2600);
  });
}

/** How far, in logo units, the eyes may travel inside their sockets. */
const GAZE = 17;

/** Letters react within this many pixels of the pointer. */
const REACH = 190;

function startPointer(hero) {
  const eyes = $('.eyes', hero);
  const mark = $('.hero-mark', hero);
  const arrow = $('.hero-arrow', hero);
  const letters = $$('.letter', hero);
  const pointer = { x: innerWidth * 0.75, y: innerHeight * 0.45 };
  const gaze = { x: 0, y: 0 };
  const lifts = letters.map(() => 0);
  let heading = 0;
  let isVisible = false;
  let frameId = 0;

  addEventListener('pointermove', ({ clientX, clientY }) => Object.assign(pointer, { x: clientX, y: clientY }), {
    passive: true,
  });

  const frame = () => {
    if (!isVisible) return;
    look(mark, eyes, pointer, gaze);
    heading = turn(arrow, pointer, heading);
    // Measure all letters before moving any, so that one frame causes one layout.
    const boxes = letters.map((letter) => letter.getBoundingClientRect());
    letters.forEach((letter, i) => {
      const { left, top, width, height } = boxes[i];
      const distance = Math.hypot(pointer.x - left - width / 2, pointer.y - top - height / 2 - lifts[i]);
      const target = -clamp(1 - distance / REACH, 0, 1) * height * 0.13;
      lifts[i] = Math.abs(target - lifts[i]) < 0.05 ? target : lerp(lifts[i], target, 0.16);
      letter.style.transform = lifts[i] === 0 ? '' : `translateY(${lifts[i].toFixed(2)}px)`;
    });
    frameId = requestAnimationFrame(frame);
  };
  whileVisible(hero, (visible) => {
    isVisible = visible;
    cancelAnimationFrame(frameId);
    if (visible) frameId = requestAnimationFrame(frame);
  });
}

function look(mark, eyes, pointer, gaze) {
  if (!mark || !eyes) return;
  const box = mark.getBoundingClientRect();
  const dx = pointer.x - (box.left + box.width * 0.44);
  const dy = pointer.y - (box.top + box.height * 0.36);
  const distance = Math.max(1, Math.hypot(dx, dy));
  const pull = clamp(distance / 240, 0, 1) * GAZE;
  gaze.x = lerp(gaze.x, (dx / distance) * pull, 0.12);
  gaze.y = lerp(gaze.y, (dy / distance) * pull, 0.12);
  eyes.style.transform = `translate(${gaze.x.toFixed(2)}px, ${gaze.y.toFixed(2)}px)`;
}

/** The arrow is drawn pointing up and to the right, which is -45 degrees. */
const DRAWN_ANGLE = -45;

function turn(arrow, pointer, heading) {
  if (!arrow) return heading;
  const box = arrow.getBoundingClientRect();
  const dx = pointer.x - (box.left + box.width / 2);
  const dy = pointer.y - (box.top + box.height / 2);
  if (Math.hypot(dx, dy) < 12) return heading;
  const wanted = (Math.atan2(dy, dx) * 180) / Math.PI - DRAWN_ANGLE;
  // Turn the short way round.
  const delta = ((((wanted - heading) % 360) + 540) % 360) - 180;
  const next = heading + delta * 0.12;
  arrow.style.setProperty('--heading', `${next.toFixed(2)}deg`);
  return next;
}
