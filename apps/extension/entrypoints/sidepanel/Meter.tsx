import { ASKABLE_KINDS, LEAK_LIMIT } from '@understudy/core';
import type { CSSProperties } from 'react';
import { useUnderstudy } from './store';

const LABELS: Record<(typeof ASKABLE_KINDS)[number], string> = { PERSON: 'Name', BIRTH_DATE: 'Birth date' };
const LIMIT_BITS = Math.log2(LEAK_LIMIT);

/** How much the answers about cards have revealed so far. Hidden until there is a card to ask about. */
export function Meter() {
  const documents = useUnderstudy((state) => state.documents);
  const revealed = useUnderstudy((state) => state.revealed);
  const isInUse = documents.length > 0 || Object.keys(revealed).length > 0;
  if (!isInUse) return null;

  return (
    <section className="meter" aria-label="Revealed by answers">
      <h3>Revealed by answers</h3>
      {ASKABLE_KINDS.map((kind) => {
        const bits = Math.log2(revealed[kind] ?? 1);
        const isFull = LIMIT_BITS - bits < 1;
        const amount = bits.toFixed(1);
        return (
          <div key={kind} className="meter-row" data-full={isFull}>
            <span>{LABELS[kind]}</span>
            <div
              role="meter"
              aria-label={LABELS[kind]}
              aria-valuemin={0}
              aria-valuemax={LIMIT_BITS}
              aria-valuenow={Number(amount)}
              aria-valuetext={`${amount} of ${LIMIT_BITS} bits${isFull ? ', limit reached' : ''}`}
              className="meter-bar"
              style={{ '--level': bits / LIMIT_BITS } as CSSProperties}
            >
              <i />
            </div>
            <b key={amount}>{isFull ? 'Locked' : `${amount} / ${LIMIT_BITS} bits`}</b>
          </div>
        );
      })}
      <div className="meter-row">
        <span>Numbers</span>
        <p>No question exists</p>
      </div>
    </section>
  );
}
