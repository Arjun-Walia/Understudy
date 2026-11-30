import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { search, unlimitedTool } from '../attack/search';

/** A documented test number, not a person's. */
const SAMPLE = '2341 2341 2346';

const PAUSE_MS = 110;

/** The baseline of the demo. The search really runs, and it only ever sees yes and no. */
function Baseline() {
  const [shown, setShown] = useState('?????????????');
  const [status, setStatus] = useState('The attacker sees nothing but yes and no.');
  const [state, setState] = useState<'ready' | 'running' | 'found'>('ready');

  const run = async (): Promise<void> => {
    setState('running');
    const steps = search(unlimitedTool(SAMPLE));
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) {
        setShown(group(step.value));
        return setState('found');
      }
      const { question, guess, answer, left } = step.value;
      setShown(`${group(String(guess))}?`);
      setStatus(`Question ${question}: more than this? ${answer ? 'Yes' : 'No'}. ${left.toLocaleString('en')} left.`);
      await new Promise((done) => setTimeout(done, PAUSE_MS));
    }
  };

  return (
    <>
      <h1>A yes/no tool without a limit</h1>
      <p>It hides a sample Aadhaar number and only answers: is it more than X? This is not Understudy. It is what hiding values without counting answers gives away.</p>
      <button type="button" disabled={state === 'running'} onClick={() => void run()}>Start asking</button>
      <output data-found={state === 'found'}>{shown}</output>
      <p id="status" role="status">{state === 'found' ? `Found. ${status.split(':')[0]} was the last one.` : status}</p>
    </>
  );
}

function group(digits: string): string {
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

createRoot(document.getElementById('app')!).render(<Baseline />);
