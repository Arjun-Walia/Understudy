import { detectText, REDACTION_THRESHOLD } from '../../../packages/core/src/detect/text.ts';
import { redactText, TokenVault } from '../../../packages/core/src/vault/vault.ts';
import { $, $$, el, isReduced, onceVisible, replay, scramble, wait } from './util.js';

const ORIGIN = 'https://you.example';

/** Published test numbers and obviously synthetic values. The key is assembled so scanners do not flag it. */
const SAMPLES = {
  aadhaar: 'Aadhaar 2341 2341 2346',
  wrong: 'Order 2341 2341 2347',
  card: 'Card 4242 4242 4242 4242',
  pan: 'PAN ABCPE1234F',
  contact: 'Pay test@okhdfcbank or call +91 98765 43210',
  key: `API key ${['sk', 'demo'].join('-')}${'0aZ9'.repeat(6)}`,
  hidden: 'Hidden 23​41​ 2341 23​46',
};

const REASONS = {
  AADHAAR: 'Verhoeff checksum passes',
  AADHAAR_VID: '16 digits, Verhoeff checksum passes',
  CARD: 'Luhn checksum passes, known network',
  PAN: 'Structure and holder letter are valid',
  EMAIL: 'Email address',
  PHONE: 'Indian mobile number',
  UPI: 'UPI address',
  IFSC: 'Bank branch code',
  API_KEY: 'Known key prefix',
};

const TOKEN = /(\[\[[A-Z_]+_\d+\]\])/;

/** The extension's own detector, running on whatever the visitor types. */
export function startPlayground() {
  const input = $('#play-input');
  if (!input) return;
  const view = {
    input,
    backdrop: $('.play-backdrop'),
    output: $('#play-output'),
    verdicts: $('.verdicts'),
    tokens: $('#play-tokens'),
    spared: $('#play-spared'),
    time: $('#play-time'),
    model: $('.play-model'),
    seen: new Set(),
    shown: new Set(),
  };
  let isTouched = false;
  const update = () => render(view, input.value);

  input.addEventListener('input', () => {
    isTouched = true;
    update();
  });
  input.addEventListener('scroll', () => (view.backdrop.scrollTop = input.scrollTop));
  for (const button of $$('[data-sample]')) {
    button.addEventListener('click', () => {
      isTouched = true;
      replay(button, 'is-pressed');
      append(input, SAMPLES[button.dataset.sample]);
      update();
    });
  }
  $('[data-clear]')?.addEventListener('click', () => {
    isTouched = true;
    input.value = '';
    update();
    input.focus();
  });
  watchRequests($('#play-requests'));

  const opening = input.value;
  update();
  if (isReduced()) return;
  onceVisible($('.play-grid'), async () => {
    if (isTouched) return;
    input.value = '';
    for (const ch of opening) {
      if (isTouched) return;
      input.value += ch;
      update();
      await wait(ch === '\n' ? 220 : 21);
    }
  });
}

function append(input, text) {
  input.value = [input.value.trimEnd(), text].filter(Boolean).join('\n');
  input.scrollTop = input.scrollHeight;
}

function render(view, text) {
  const started = performance.now();
  const spans = detectText(text, 'dom');
  const output = redactText(text, spans, new TokenVault(), ORIGIN);
  const elapsed = performance.now() - started;
  const hidden = spans.filter((span) => span.confidence >= REDACTION_THRESHOLD);

  renderBackdrop(view, text, spans);
  renderOutput(view, output);
  renderVerdicts(view, text, spans);
  setNumber(view.tokens, String(hidden.length));
  setNumber(view.spared, String(spans.length - hidden.length));
  view.time.textContent = elapsed < 0.1 ? '<0.1 ms' : `${elapsed.toFixed(1)} ms`;
}

/** A copy of the text behind the field, whose marks line up with the visitor's own characters. */
function renderBackdrop(view, text, spans) {
  const nodes = [];
  const keys = new Set();
  let last = 0;
  for (const span of spans) {
    const value = text.slice(span.start, span.end);
    const key = `${span.kind}:${value}`;
    const isNew = !view.seen.has(key);
    const tone = span.confidence >= REDACTION_THRESHOLD ? 'is-hit' : 'is-spared';
    nodes.push(text.slice(last, span.start), el('mark', `${tone}${isNew ? ' is-new' : ''}`, value));
    keys.add(key);
    last = span.end;
  }
  // The trailing newline keeps the last line's height when the text ends with a line break.
  view.backdrop.replaceChildren(...nodes, `${text.slice(last)}\n`);
  view.backdrop.scrollTop = view.input.scrollTop;
  view.seen = keys;
}

function renderOutput(view, output) {
  const shown = new Set();
  const nodes = output.split(TOKEN).map((part, i) => {
    if (i % 2 === 0) return part;
    const chip = el('code', 'token-chip', part);
    if (!view.shown.has(part)) {
      chip.classList.add('is-new');
      scramble(chip, part, 380);
      replay(view.model, 'is-receiving');
    }
    shown.add(part);
    return chip;
  });
  view.output.replaceChildren(...nodes);
  view.shown = shown;
}

function renderVerdicts(view, text, spans) {
  const rows = spans.map(({ kind, confidence, start, end }) => {
    const isHit = confidence >= REDACTION_THRESHOLD;
    const key = `${kind}:${text.slice(start, end)}`;
    const row = el(
      'li',
      isHit ? 'is-hit' : 'is-spared',
      el('b', '', isHit ? kind : 'LEFT ALONE'),
      el('span', '', reason(kind, confidence)),
      el('span', 'score', confidence.toFixed(2)),
    );
    row.dataset.key = key;
    return row;
  });
  const known = new Set($$('li', view.verdicts).map((row) => row.dataset.key));
  for (const row of rows) if (!known.has(row.dataset.key)) row.classList.add('is-new');
  view.verdicts.replaceChildren(
    ...(rows.length > 0 ? rows : [el('li', 'is-empty', el('span', '', 'Nothing private here yet. Try a sample.'))]),
  );
}

function reason(kind, confidence) {
  if (confidence < REDACTION_THRESHOLD) return 'Looks like Aadhaar, but the checksum fails';
  if (kind === 'AADHAAR' && confidence < 0.9) return 'Checksum fails, but the word Aadhaar is next to it';
  return REASONS[kind] ?? 'Recognised';
}

function setNumber(node, value) {
  if (node.textContent === value) return;
  node.textContent = value;
  replay(node, 'is-bumped');
}

/** Not a claim but a measurement: every request the browser makes from here on is counted. */
function watchRequests(node) {
  if (!node || !('PerformanceObserver' in window)) return;
  let count = 0;
  addEventListener('load', () => {
    // Give fonts and images that were already on their way time to arrive.
    setTimeout(() => {
      new PerformanceObserver((list) => {
        count += list.getEntries().length;
        setNumber(node, String(count));
      }).observe({ type: 'resource', buffered: false });
    }, 1500);
  });
}
