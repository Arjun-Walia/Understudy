import type { FillResult } from '@understudy/core';
import { ArrowSlot, Glyph, Tokens } from './glyphs';
import { useUnderstudy } from './store';
import { useFill, type FillPhase, type FillRow } from './useFill';

const STATUS: Record<FillPhase, string> = {
  idle: '',
  reading: 'Reading the questions',
  asking: 'Asking which token goes where',
  filling: 'Filling on this device',
  done: '',
};

const REASONS: Record<FillResult, string> = {
  filled: '',
  needs_click: 'Is this the right box?',
  not_found: 'The box is gone',
  not_seen: 'Not filled: the box is hidden or covered',
  not_empty: 'Left as you filled it',
  no_match: 'No choice in the list matches',
  free_text: 'Not filled: a box for remarks',
  foreign_form: 'Not filled: the form sends to another site',
  refused: 'Not filled',
  error: 'The page did not answer',
};

/** One press: the model matches tokens to questions, this device fills in the values. */
export function FillPanel() {
  const { phase, rows, unmatched, problem, fill, confirm } = useFill();
  const isAgentRunning = useUnderstudy((state) => state.isAgentRunning);
  const isBusy = phase !== 'idle' && phase !== 'done';
  const filled = rows.filter(({ result }) => result === 'filled').length;
  const open = rows.filter(({ result }) => result !== 'filled' && result !== 'waiting');

  return (
    <section className="fill stack" aria-label="Fill" data-busy={isBusy}>
      <button type="button" className="button button-lime" disabled={isBusy || isAgentRunning} onClick={() => void fill()}>
        Fill this page <ArrowSlot />
      </button>
      <p role="status" className="fill-status">
        {STATUS[phase]}
        {phase === 'done' && !problem && `${filled} filled. Check them, then submit the form yourself.`}
      </p>
      {problem && <p role="alert" className="setting-error">{problem}</p>}
      {rows.length > 0 && (
        <ol className="fill-rows" aria-label="Boxes">
          {rows.map((row) => (
            <li key={row.pair.box} data-result={row.result}>
              <span className="fill-label">{row.label || 'A box without a question'}</span>
              <Tokens text={row.pair.token} />
              {row.result === 'filled' && <Glyph name="check" />}
            </li>
          ))}
        </ol>
      )}
      {open.map((row) => <OpenRow key={row.pair.box} row={row} isBusy={isBusy} onConfirm={() => void confirm(row)} />)}
      {phase === 'done' && unmatched > 0 && (
        <p className="supporting">{unmatched} left empty: no document has what {unmatched === 1 ? 'it asks' : 'they ask'} for.</p>
      )}
    </section>
  );
}

interface OpenRowProps {
  row: FillRow;
  isBusy: boolean;
  onConfirm: () => void;
}

function OpenRow({ row: { pair, label, result }, isBusy, onConfirm }: OpenRowProps) {
  const reason = result === 'waiting' ? '' : REASONS[result];
  return (
    <div className="fill-open">
      <p>
        <strong>{reason}</strong> <Tokens text={pair.token} /> <span aria-hidden="true">→</span> {label || 'a box without a question'}
      </p>
      {result === 'needs_click' && (
        <button type="button" className="button button-outline" disabled={isBusy} onClick={onConfirm}>
          Yes, fill it <Glyph name="check" />
        </button>
      )}
    </div>
  );
}
