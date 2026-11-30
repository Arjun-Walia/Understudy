import { fits, isFreeText } from '../../../packages/core/src/fill/lock.ts';
import { pickOption } from '../../../packages/core/src/fill/options.ts';
import { acceptPairs, partOf } from '../../../packages/core/src/fill/plan.ts';
import { rehydrate, TokenVault } from '../../../packages/core/src/vault/vault.ts';
import { makeDraggable, select } from './drag.js';
import { $, $$, isReduced, replay, scramble, wait } from './util.js';

/** The form's own site. The extension binds documents to the site they were added for. */
const SITE = 'https://scholarship.example';

/** Published test values and made-up ones. They stay in the vault until an envelope is in a box. */
const DOCUMENTS = [
  { type: 'AADHAAR_CARD', fields: { name: 'Asha Verma', birth_date: '04/02/1994', gender: 'Female', number: '2341 2341 2346' } },
  { type: 'PASSBOOK', fields: { account_number: '50100123456789' } },
];

const GENDERS = ['पुरुष', 'महिला', 'अन्य'].map((text, i) => ({ text, value: String(i + 1) }));

/** Between two envelopes when the page plays the part of the AI. */
const PACE_MS = 420;

/** The visitor plays the AI: sees the questions and the envelopes, and no value until it is in its box. */
export function startFill() {
  const board = $('.fill-board');
  if (!board) return;
  const vault = new TokenVault();
  for (const document of DOCUMENTS) vault.addDocument(document, SITE);
  const game = {
    board,
    vault,
    chips: $$('.envelope', board),
    targets: $$('.fill-box', board),
    says: $('.fill-says', board),
    selected: null,
    isPlaying: false,
  };
  for (const chip of game.chips) makeDraggable(game, chip, (held, box) => put(game, held, box));
  for (const box of game.targets) box.addEventListener('click', () => press(game, box));
  $('.fill-rest', board).addEventListener('click', () => void doTheRest(game));
  $('.fill-again', board).addEventListener('click', () => startAgain(game));
  render(game);
}

function press(game, box) {
  if (game.isPlaying) return;
  if (game.selected) return put(game, game.selected, box);
  if (box.dataset.token) takeBack(game, box);
  else game.chips.find((chip) => !chip.disabled)?.focus({ preventScroll: true });
}

/** The same steps as in the extension, in the same order. The sentence says which one ended it. */
function put(game, chip, box) {
  select(game, null);
  const { token } = chip.dataset;
  const label = $('.fill-question', box).textContent;
  const name = chip.dataset.name;
  if (box.dataset.token) return say(game, box, 'This box is filled. Press it to take the envelope back.', 'no');

  // What an AI may say: a box, a token and a part. Anything else is dropped.
  const tokens = game.chips.map(({ dataset }) => dataset.token);
  const [pair] = acceptPairs([{ box: box.id, token, part: 'full' }], game.targets.map(({ id }) => id), tokens);
  const entry = pair && game.vault.resolve(token);
  if (!entry) return refuse(game, box, 'Refused.');
  if (isFreeText(label)) return refuse(game, box, `Refused. Nothing goes into a box for remarks, whatever its label asks for.`);
  if (!fits(entry.kind, label)) return refuse(game, box, `Refused. This box does not ask for the ${name.toLowerCase()}.`);

  const released = rehydrate(token, game.vault, { origin: SITE, allow: [] });
  const value = released.ok ? partOf(entry.kind, released.text, pair.part) : null;
  if (value === null) return refuse(game, box, 'Refused.');
  const shown = box.dataset.type === 'list' ? GENDERS[pickOption(entry.kind, pair.part, value, GENDERS)]?.text : value;
  if (!shown) return refuse(game, box, 'Left empty: the list has no such choice.');

  box.dataset.token = token;
  box.classList.remove('is-refused');
  replay(box, 'is-filled');
  chip.disabled = true;
  void scramble($('.fill-value', box), shown, 380);
  say(game, box, `${name}: opened on this computer, inside the box.`, 'ok');
  render(game);
}

function refuse(game, box, text) {
  box.classList.remove('is-filled');
  replay(box, 'is-refused');
  say(game, box, text, 'no');
}

function say({ says }, _box, text, tone) {
  says.textContent = text;
  says.dataset.tone = tone;
}

function takeBack(game, box) {
  const chip = game.chips.find(({ dataset }) => dataset.token === box.dataset.token);
  empty(box);
  if (chip) {
    chip.disabled = false;
    chip.focus({ preventScroll: true });
  }
  say(game, box, 'Taken back, sealed again.', 'ok');
  render(game);
}

function empty(box) {
  delete box.dataset.token;
  box.classList.remove('is-filled', 'is-refused');
  void scramble($('.fill-value', box), '', 0);
  $('.fill-value', box).textContent = '';
}

/** Shows where the rest belongs. These matches are written into this page; in the extension they come from the model. */
async function doTheRest(game) {
  if (game.isPlaying) return;
  game.isPlaying = true;
  render(game);
  for (const chip of game.chips) {
    const box = game.targets.find(({ id }) => id === chip.dataset.box);
    if (box.dataset.token === chip.dataset.token) continue;
    if (box.dataset.token) takeBack(game, box);
    const elsewhere = game.targets.find(({ dataset }) => dataset.token === chip.dataset.token);
    if (elsewhere) takeBack(game, elsewhere);
    put(game, chip, box);
    if (!isReduced()) await wait(PACE_MS);
  }
  game.isPlaying = false;
  render(game);
}

function startAgain(game) {
  if (game.isPlaying) return;
  for (const box of game.targets) empty(box);
  for (const chip of game.chips) chip.disabled = false;
  select(game, null);
  say(game, null, '', '');
  render(game);
  game.chips[0]?.focus({ preventScroll: true });
}

function render({ board, chips, targets, isPlaying }) {
  const filled = targets.filter(({ dataset }) => dataset.token).length;
  const isRight = chips.every(({ dataset: { token, box } }) =>
    targets.some(({ id, dataset }) => id === box && dataset.token === token),
  );
  $('.fill-count', board).textContent = `${filled} of ${chips.length}`;
  $('.fill-done', board).hidden = !isRight;
  $('.fill-rest', board).disabled = isPlaying || isRight;
  $('.fill-again', board).disabled = isPlaying || filled === 0;
}
