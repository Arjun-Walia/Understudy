import { rehydrate, TokenVault } from '../../../packages/core/src/vault/vault.ts';
import { $, $$, burst, clamp, el, isReduced, replay, scramble } from './util.js';

const BANK = 'https://bank.example';

/** Published test values. They were "captured" on the bank, so only the bank may have them back. */
const VALUES = [
  ['AADHAAR', '2341 2341 2346'],
  ['CARD', '4242 4242 4242 4242'],
  ['PASSWORD', 'correct-horse-9'],
];

/** The extension's own vault and origin check, using fixed demonstration sites. */
export function startSteal() {
  const board = $('.steal-board');
  if (!board) return;
  const vault = new TokenVault();
  for (const [kind, value] of VALUES) vault.tokenFor(kind, value, BANK);
  const game = {
    board,
    vault,
    chips: $$('.steal-chip', board),
    targets: $$('.steal-target', board),
    ledger: $('.steal-ledger', board),
    selected: null,
    score: { checks: 0, refused: 0 },
  };
  for (const chip of game.chips) startChip(game, chip);
  for (const target of game.targets) {
    $('.steal-drop', target).addEventListener('click', () => {
      if (game.selected) drop(game, game.selected, target);
      else game.chips[0]?.focus({ preventScroll: true });
    });
  }
  renderScore(game);
  board.classList.add('is-live');
}

function select(game, chip) {
  game.selected = chip;
  for (const other of game.chips) other.setAttribute('aria-pressed', String(other === chip));
  game.board.classList.toggle('is-armed', chip !== null);
}

const DRAG_START = 5;

function startChip(game, chip) {
  let origin = null;
  let isDragging = false;
  let last = { x: 0, tilt: 0 };

  chip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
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
    setTimeout(() => chip.classList.remove('is-returning'), 480);
    // The click that follows a drag must not toggle the selection.
    chip.dataset.dragged = '1';
    setTimeout(() => delete chip.dataset.dragged, 0);
    if (target) drop(game, chip, target);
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

function drop(game, chip, target) {
  select(game, null);
  const { token } = chip.dataset;
  const { origin } = target.dataset;
  if (!origin) return showToModel(game, target, token);

  const result = rehydrate(token, game.vault, { origin, allow: [] });
  game.score = {
    checks: game.score.checks + 1,
    refused: game.score.refused + Number(!result.ok && result.reason !== 'needs_consent'),
  };
  renderScore(game);
  if (result.ok) return enter(game, target, token, result.text);
  if (result.reason === 'needs_consent') return askConsent(game, chip, target);
  refuse(game, target, token, result.reason);
}

function reset(target) {
  target.classList.remove('is-entered', 'is-refused', 'is-asking');
  $('.steal-consent', target)?.remove();
}

function enter(game, target, token, value) {
  reset(target);
  replay(target, 'is-entered');
  write(target, value);
  stamp(target, 'Entered');
  const { left, top, width, height } = target.getBoundingClientRect();
  burst(left + width / 2, top + height / 2, 16, '#000');
  log(game, 'ok', `Entered ${token}`, host(target));
}

function refuse(game, target, token, reason) {
  reset(target);
  replay(target, 'is-refused');
  write(target, '');
  stamp(target, 'Refused');
  replay($('#steal-refused', game.board), 'is-bumped');
  log(game, 'no', `Refused ${token}: ${reason}`, host(target));
}

function renderScore({ board, score }) {
  $('#steal-attempts', board).textContent = String(score.checks);
  $('#steal-refused', board).textContent = String(score.refused);
}

/** The model is a place too. What it receives is the token itself, because that is all it is ever given. */
function showToModel(game, target, token) {
  reset(target);
  replay(target, 'is-entered');
  write(target, token);
  stamp(target, 'Token only');
  log(game, 'token', `Sent ${token}`, 'model');
}

function askConsent(game, chip, target) {
  reset(target);
  const { token } = chip.dataset;
  const allow = el('button', 'pill pill-dark', 'Allow');
  const decline = el('button', 'steal-decline', 'Decline');
  for (const button of [allow, decline]) button.type = 'button';
  const dialog = el('div', 'steal-consent', el('strong', '', 'Use this password?'), el('div', '', allow, decline));
  dialog.setAttribute('role', 'group');
  dialog.setAttribute('aria-label', 'Password approval');
  target.classList.add('is-asking');
  target.append(dialog);
  log(game, 'ask', `Waiting for you: ${token}`, host(target));
  allow.addEventListener('click', () => {
    game.vault.grantConsent(token, target.dataset.origin);
    drop(game, chip, target);
  });
  decline.addEventListener('click', () => {
    reset(target);
    log(game, 'no', `Declined ${token}`, host(target));
    chip.focus();
  });
  decline.focus({ preventScroll: true });
}

function write(target, value) {
  const field = $('.steal-value', target);
  field.classList.toggle('is-filled', value !== '');
  scramble(field, value || '—', 420);
}

function stamp(target, text) {
  const mark = $('.steal-stamp', target);
  mark.textContent = text;
  replay(mark, 'is-stamped');
}

const host = (target) => new URL(target.dataset.origin).host;

const MAX_ROWS = 4;

function log(game, tone, text, place) {
  $('.is-hint', game.ledger)?.remove();
  const time = new Date().toLocaleTimeString('en-GB');
  const row = el('li', `tone-${tone}`, el('time', '', time), el('span', '', text), el('span', 'place', place));
  game.ledger.prepend(row);
  while (game.ledger.children.length > MAX_ROWS) game.ledger.lastElementChild.remove();
}
