import type { LedgerEvent } from '@understudy/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { describeEvent } from './describe';
import { ArrowSlot, Glyph, Tokens } from './glyphs';
import { Meter } from './Meter';
import { burstFrom } from './motion';
import { useAgent, type ConsentRequest } from './useAgent';

/** One press fills in a sentence that works on the demo form. */
const IDEAS = ['Fill this form from my profile card', 'Enter my PAN', 'Sign in with my password'];

export function AgentTab() {
  const [goal, setGoal] = useState('');
  const agent = useAgent();
  const stepsEnd = useRef<HTMLDivElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const stepCount = agent.steps.length;

  useEffect(() => {
    const marker = stepsEnd.current;
    if (stepCount && marker?.getClientRects().length) marker.scrollIntoView({ block: 'nearest' });
  }, [stepCount]);

  useEffect(() => {
    if (agent.status === 'Finished' && outcome.current) burstFrom(outcome.current);
  }, [agent.status]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (goal.trim() === '' || agent.isRunning) return;
    // Cleared at once: the task may hold an ID, and the panel should not keep showing it.
    setGoal('');
    void agent.run(goal.trim());
  };

  return (
    <div className="agent" data-running={agent.isRunning}>
      <form onSubmit={submit} className="prompt stack" hidden={agent.isRunning}>
        <h2 className="display prompt-title">What should<br />it do?</h2>
        <label className="stack label">
          Task
          <textarea
            ref={field}
            rows={3}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="Fill this KYC form from my profile card"
            className="field"
          />
        </label>
        <div className="ideas">
          {IDEAS.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => {
                setGoal(idea);
                field.current?.focus();
              }}
            >
              {idea}
            </button>
          ))}
        </div>
        <button type="submit" disabled={agent.isRunning || goal.trim() === ''} className="button button-dark">
          Run <ArrowSlot />
        </button>
      </form>
      <div ref={outcome} className="run-state" data-active={Boolean(agent.status)}>
        {agent.status && !agent.isRunning && <Glyph name={agent.status === 'Finished' ? 'check' : 'stop'} />}
        <p role="status" className="display">{agent.status}</p>
        {agent.isRunning && (
          <button type="button" onClick={agent.stop} className="button button-dark">
            Stop <Glyph name="stop" />
          </button>
        )}
      </div>
      {agent.consent && <Consent request={agent.consent} />}
      <Meter />
      {!agent.status && (
        <ul className="principles">
          <li><Glyph name="token" /> The model sees tokens in place of detected values.</li>
          <li><Glyph name="arrow" /> Stored values return to their origin or an allowed site.</li>
          <li><Glyph name="lock" /> Passwords require your approval.</li>
        </ul>
      )}
      <ol className="steps">
        {agent.steps.map((step, index) => (
          <Step key={step.id} step={step} ordinal={index + 1} />
        ))}
      </ol>
      <div ref={stepsEnd} />
    </div>
  );
}

function Consent({ request }: { request: ConsentRequest }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  return (
    <div role="alertdialog" aria-labelledby="consent-title" aria-describedby="consent-description" className="consent stack">
      <Glyph name="lock" />
      <h2 id="consent-title" ref={title} tabIndex={-1} className="display section-title">Use this<br />password?</h2>
      <p id="consent-description">
        The agent wants to enter <Tokens text={request.token} /> on <strong>{request.origin}</strong>.
      </p>
      <p>
        Approval applies to this password on this site until the browser session ends.
      </p>
      <button type="button" className="button button-lime" onClick={() => request.answer(true)}>
        Allow for this session <ArrowSlot />
      </button>
      <button type="button" className="button button-outline" onClick={() => request.answer(false)}>
        Decline <Glyph name="stop" />
      </button>
    </div>
  );
}

function Step({ step, ordinal }: { step: LedgerEvent; ordinal: number }) {
  const { done, text, calls } = step.detail as { done?: string; text?: string; calls?: { name: string; input: unknown }[] };
  const alarm = step.kind === 'refused' || step.kind === 'leak_blocked' || step.kind === 'check_refused';
  return (
    <li className="step" data-kind={step.kind}>
      <span aria-hidden="true" className="display ordinal">{ordinal}</span>
      <div className="step-body">
        {alarm && <p className="display section-title">{step.kind === 'leak_blocked' ? 'Blocked' : 'Refused'}</p>}
        {step.kind !== 'egress' && <p><Tokens text={describeEvent(step)} /></p>}
        {alarm && typeof step.detail.token === 'string' && <p><Tokens text={step.detail.token} /></p>}
        {step.kind === 'egress' && text && text !== done && <p><Tokens text={text} /></p>}
        {step.kind === 'egress' && calls?.filter(({ name }) => name !== 'done').map(({ name, input }, i) => (
          <code key={i} className="tool-call"><Tokens text={formatCall(name, input)} /></code>
        ))}
        {step.kind === 'egress' && done && <p className="summary"><Tokens text={done} /></p>}
      </div>
    </li>
  );
}

function formatCall(name: string, input: unknown): string {
  const values = typeof input === 'object' && input !== null ? Object.values(input) : [input];
  return [name, ...values.map((value) => typeof value === 'string' ? value : JSON.stringify(value))].join(' ');
}
