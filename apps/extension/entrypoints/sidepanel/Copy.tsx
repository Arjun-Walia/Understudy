import { useEffect, useState } from 'react';
import { Glyph } from './glyphs';

const SHOWN_MS = 1_400;

/** Copies text that is already visible in the panel, and says whether that worked. */
export function Copy({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = (): void => {
    navigator.clipboard.writeText(text).then(
      () => setState('done'),
      () => setState('failed'),
    );
  };

  return (
    <button type="button" className="copy" data-state={state} onClick={copy}>
      {state === 'done' && <Glyph name="check" />}
      {{ idle: 'Copy', done: 'Copied', failed: 'Could not copy' }[state]}
    </button>
  );
}
