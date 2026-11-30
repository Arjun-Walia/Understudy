import { detectText, REDACTION_THRESHOLD } from '../../../packages/core/src/detect/text.ts';
import { generateCorpus } from './corpus.js';
import { $, countUp, onceVisible, replay } from './util.js';

const SEED = 2026;
const SAMPLES = 4_000;

/** Timers in browsers are coarse, so samples are timed in groups. */
const BATCH = 50;

/** Measures the real detector on the visitor's machine. No figure on this page is typed by hand. */
export function startBench() {
  const button = $('.bench-run');
  if (!button) return;
  $('#bench-corpus').textContent = `${SAMPLES.toLocaleString('en')} generated lines. Half contain sample private values and half contain lookalikes. Measured on your machine.`;
  button.hidden = false;
  const run = async () => {
    if (button.disabled) return;
    button.disabled = true;
    const label = $('.bench-label', button);
    const section = $('#benchmark');
    section.classList.add('is-measuring');
    label.textContent = 'Measuring';
    const result = await measure((share) => section.style.setProperty('--measured', share.toFixed(3)));
    section.classList.remove('is-measuring');
    show(result);
    label.textContent = 'Run again';
    button.disabled = false;
  };
  button.addEventListener('click', run);
  onceVisible($('.measures'), run, 0.5);
}

async function measure(onProgress) {
  const corpus = generateCorpus(SEED, SAMPLES);
  detectText(corpus.map(({ text }) => text).join('\n'), 'dom');
  const times = [];
  const tally = { found: 0, private: 0, alarms: 0, alarmsWithoutChecks: 0, ordinary: 0 };
  for (let i = 0; i < corpus.length; i += BATCH) {
    const batch = corpus.slice(i, i + BATCH);
    const started = performance.now();
    const spans = batch.map(({ text }) => detectText(text, 'dom'));
    times.push((performance.now() - started) / batch.length);
    batch.forEach((sample, j) => score(sample, spans[j], tally));
    onProgress((i + BATCH) / corpus.length);
    // Let the page paint, so the bar moves and nothing freezes.
    await new Promise(requestAnimationFrame);
  }
  times.sort((a, b) => a - b);
  return { ...tally, median: times[Math.floor(times.length / 2)] };
}

function score(sample, spans, tally) {
  const redacted = spans.filter((span) => span.confidence >= REDACTION_THRESHOLD);
  if (sample.kind === null) {
    tally.ordinary += 1;
    if (redacted.length > 0) tally.alarms += 1;
    if (spans.length > 0) tally.alarmsWithoutChecks += 1;
    return;
  }
  tally.private += 1;
  const isExact = redacted.some(
    ({ kind, start, end }) => kind === sample.kind && start === sample.start && end === sample.end,
  );
  if (isExact) tally.found += 1;
}

const percent = (value) => `${value.toFixed(1)}%`;

function show({ found, private: total, alarms, alarmsWithoutChecks, ordinary, median }) {
  countUp($('#bench-recall'), (found / total) * 100, percent);
  countUp($('#bench-alarms'), (alarms / ordinary) * 100, percent);
  countUp($('#bench-time'), median * 1000, (value) => `${Math.round(value)}µs`);
  $('#bench-recall-note').textContent = `${found.toLocaleString('en')} of ${total.toLocaleString('en')} private values, exact offsets`;
  $('#bench-alarms-note').textContent =
    `${percent((alarmsWithoutChecks / ordinary) * 100)} if checksums were off, same ${ordinary.toLocaleString('en')} lines`;
  $('#bench-time-note').textContent = `per line, ${(found + (total - found) + ordinary).toLocaleString('en')} lines, this machine, just now`;
  for (const id of ['#bench-recall', '#bench-alarms', '#bench-time']) replay($(id), 'is-measured');
}
