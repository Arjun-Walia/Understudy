import { clamp, isReduced } from './util.js';

/** How far the pointer moves before a press becomes a drag. */
const DRAG_START = 5;

/** How long a chip takes to fly back to its place. */
const RETURN_MS = 480;

/** Marks one chip as held, or none. Pressing a chip and then a target does what dragging does. */
export function select(game, chip) {
  game.selected = chip;
  for (const other of game.chips) other.setAttribute('aria-pressed', String(other === chip));
  game.board.classList.toggle('is-armed', chip !== null);
}

/** Lets a chip be pressed or dragged onto one of `game.targets`, by mouse, touch or keyboard. */
export function makeDraggable(game, chip, drop) {
  let origin = null;
  let isDragging = false;
  let last = { x: 0, tilt: 0 };

  chip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || chip.disabled) return;
    origin = { x: event.clientX, y: event.clientY };
    last = { x: event.clientX, tilt: 0 };
    chip.setPointerCapture(event.pointerId);
  });

  chip.addEventListener('pointermove', (event) => {
    if (!origin) return;
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    if (!isDragging && Math.hypot(dx, dy) < DRAG_START) return;
    if (!isDragging) {
      isDragging = true;
      select(game, chip);
      chip.classList.add('is-dragging');
      game.board.classList.add('is-dragging');
    }
    const tilt = clamp(last.tilt * 0.7 + (event.clientX - last.x) * 0.6, -14, 14);
    last = { x: event.clientX, tilt };
    chip.style.transform = `translate(${dx}px, ${dy}px) rotate(${(isReduced() ? 0 : tilt).toFixed(1)}deg)`;
    const over = targetAt(game, event);
    for (const target of game.targets) target.classList.toggle('is-over', target === over);
  });

  const release = (event, isCancelled) => {
    if (!origin) return;
    origin = null;
    if (!isDragging) return;
    isDragging = false;
    chip.classList.remove('is-dragging');
    game.board.classList.remove('is-dragging');
    for (const target of game.targets) target.classList.remove('is-over');
    const target = isCancelled ? null : targetAt(game, event);
    chip.classList.add('is-returning');
    chip.style.transform = '';
    setTimeout(() => chip.classList.remove('is-returning'), RETURN_MS);
    // The click that follows a drag must not toggle the selection.
    chip.dataset.dragged = '1';
    setTimeout(() => delete chip.dataset.dragged, 0);
    if (target) drop(chip, target);
    else select(game, null);
  };
  chip.addEventListener('pointerup', (event) => release(event, false));
  chip.addEventListener('pointercancel', (event) => release(event, true));

  chip.addEventListener('click', () => {
    if (chip.dataset.dragged) return;
    select(game, game.selected === chip ? null : chip);
  });
}

function targetAt(game, { clientX, clientY }) {
  return game.targets.find((target) => {
    const { left, right, top, bottom } = target.getBoundingClientRect();
    return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
  });
}
