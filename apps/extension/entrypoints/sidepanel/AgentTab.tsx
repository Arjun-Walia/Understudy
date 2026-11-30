import type { LedgerEvent } from '@understudy/core';
import { useState, type FormEvent } from 'react';
import { describeEvent } from './describe';
import { useAgent, type ConsentRequest } from './useAgent';

export function AgentTab() {
  const [goal, setGoal] = useState('');
  const agent = useAgent();

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (goal.trim() === '' || agent.isRunning) return;
    // Cleared at once: the task may hold an ID, and the panel should not keep showing it.
    setGoal('');
    void agent.run(goal.trim());
  };

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <label className="flex flex-col gap-2 text-sm font-medium text-white">
          Task
          <textarea
            rows={3}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Fill this KYC form from my profile card"
            className="field"
          />
        </label>
        <div className="flex gap-3">
          <button type="submit" disabled={agent.isRunning || goal.trim() === ''} className="button-primary">
            Run
          </button>
          {agent.isRunning && (
            <button type="button" onClick={agent.stop} className="button-quiet">
              Stop
            </button>
          )}
        </div>
      </form>
      {agent.consent && <Consent request={agent.consent} />}
      <p role="status" className="text-sm">
        {agent.status}
      </p>
      <ol className="flex flex-col gap-3">
        {agent.steps.map((step) => (
          <Step key={step.id} step={step} />
        ))}
      </ol>
    </div>
  );
}

function Consent({ request }: { request: ConsentRequest }) {
  return (
    <div role="alertdialog" aria-label="Password use" className="flex flex-col gap-3 rounded-lg bg-white p-4 text-black">
      <p>
        The agent wants to enter <code className="chip">{request.token}</code> on <strong>{request.origin}</strong>.
      </p>
      <div className="flex gap-3">
        <button className="button-primary" onClick={() => request.answer(true)}>
          Allow once for this site
        </button>
        <button className="button-quiet text-black!" onClick={() => request.answer(false)}>
          Decline
        </button>
      </div>
    </div>
  );
}

function Step({ step }: { step: LedgerEvent }) {
  const { done, text, calls } = step.detail as { done?: string; text?: string; calls?: { name: string; input: unknown }[] };
  if (step.kind !== 'egress') return <li className="text-sm text-white">{describeEvent(step)}</li>;
  return (
    <li className="flex flex-col gap-1 text-sm">
      {text && <p>{text}</p>}
      {calls
        ?.filter(({ name }) => name !== 'done')
        .map(({ name, input }, i) => (
          <code key={i} className="font-mono text-xs break-all text-lime">
            {name} {JSON.stringify(input)}
          </code>
        ))}
      {done && <p className="text-white">{done}</p>}
    </li>
  );
}
