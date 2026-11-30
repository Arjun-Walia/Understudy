import type { LedgerEvent } from '@understudy/core';
import { useRef, useState } from 'react';
import { startRun } from './run';
import { useUnderstudy } from './store';

export interface ConsentRequest {
  token: string;
  origin: string;
  answer(isAllowed: boolean): void;
}

export interface AgentView {
  steps: readonly LedgerEvent[];
  status: string;
  isRunning: boolean;
  consent: ConsentRequest | null;
  run(goal: string): Promise<void>;
  stop(): void;
}

export function useAgent(): AgentView {
  const provider = useUnderstudy((state) => state.settings.provider);
  const [steps, setSteps] = useState<readonly LedgerEvent[]>([]);
  const [status, setStatus] = useState('');
  const [isRunning, setRunning] = useState(false);
  const [consent, setConsent] = useState<ConsentRequest | null>(null);
  const abort = useRef<AbortController | null>(null);

  const askConsent = (token: string, origin: string): Promise<boolean> =>
    new Promise((done) => {
      const answer = (isAllowed: boolean): void => {
        setConsent(null);
        done(isAllowed);
      };
      abort.current?.signal.addEventListener('abort', () => answer(false), { once: true });
      setConsent({ token, origin, answer });
    });

  const run = async (goal: string): Promise<void> => {
    const controller = new AbortController();
    abort.current = controller;
    setSteps([]);
    setRunning(true);
    useUnderstudy.getState().setAgentRunning(true);
    setStatus('Working');
    try {
      const tabId = await targetTab();
      const options = { goal, tabId, provider, signal: controller.signal, askConsent };
      let stopped = false;
      for await (const event of startRun(options)) {
        setSteps((all) => [...all, event]);
        if (event.kind === 'leak_blocked' || event.kind === 'dropped') stopped = true;
      }
      setStatus(stopped || controller.signal.aborted ? 'Stopped' : 'Finished');
    } catch (error) {
      setStatus(`Stopped: ${error instanceof Error ? error.message : 'unexpected error'}`);
    } finally {
      setRunning(false);
      useUnderstudy.getState().setAgentRunning(false);
    }
  };

  return { steps, status, isRunning, consent, run, stop: () => abort.current?.abort() };
}

/** The tab to work on: the one named in the address (used by tests), or the active one. */
export async function targetTab(): Promise<number> {
  const pinned = new URLSearchParams(location.search).get('tab');
  if (pinned !== null) return Number(pinned);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error('Open the page you want the agent to work on');
  return tab.id;
}
