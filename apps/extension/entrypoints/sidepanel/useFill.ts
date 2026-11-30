import { planFill } from '@understudy/agent';
import { parseMsgResult, type FillResult, type FormBox, type Pair } from '@understudy/core';
import { useState } from 'react';
import { clientFor, send } from './run';
import { useUnderstudy } from './store';
import { targetTab } from './useAgent';

/** Time between two boxes, so that a person can follow. Without motion they fill at once. */
const PACE_MS = 120;

/** A model that has not answered by then will not, and the user should not be left waiting. */
const PATIENCE_MS = 45_000;

export interface FillRow {
  pair: Pair;
  label: string;
  result: FillResult | 'waiting';
}

export type FillPhase = 'idle' | 'reading' | 'asking' | 'filling' | 'done';

export interface FillView {
  phase: FillPhase;
  rows: readonly FillRow[];
  /** Boxes that no document has anything for. */
  unmatched: number;
  problem: string;
  fill(): Promise<void>;
  /** Fills one box that the user pointed at. */
  confirm(row: FillRow): Promise<void>;
}

/** Why nothing was filled, in words that can be shown as they are. */
class FillProblem extends Error {}

/** Reads the questions of the form, has them matched once, and fills box after box. Never submits. */
export function useFill(): FillView {
  const provider = useUnderstudy((state) => state.settings.provider);
  const [phase, setPhase] = useState<FillPhase>('idle');
  const [rows, setRows] = useState<readonly FillRow[]>([]);
  const [unmatched, setUnmatched] = useState(0);
  const [problem, setProblem] = useState('');
  const [tabId, setTabId] = useState(0);

  const settle = (box: string, result: FillResult): void =>
    setRows((all) => all.map((row) => (row.pair.box === box ? { ...row, result } : row)));

  const run = async (): Promise<void> => {
    const tab = await targetTab();
    setTabId(tab);
    setPhase('reading');
    const form = await readForm(tab);
    setPhase('asking');
    const pairs = await inTime(planFill(await clientFor(provider), form.boxes, form.documents));
    setRows(pairs.map((pair) => ({ pair, label: labelOf(form.boxes, pair), result: 'waiting' })));
    setUnmatched(form.boxes.length - pairs.length);
    setPhase('filling');
    for (const [i, pair] of pairs.entries()) {
      if (i > 0) await pause();
      settle(pair.box, await fillOne(tab, pair, false));
    }
  };

  const fill = async (): Promise<void> => {
    setProblem('');
    setRows([]);
    setUnmatched(0);
    try {
      await run();
    } catch (error) {
      const isOurs = error instanceof FillProblem || error instanceof Error;
      setProblem(isOurs ? error.message : 'The form could not be filled.');
    } finally {
      setPhase('done');
    }
  };

  const confirm = async ({ pair }: FillRow): Promise<void> => settle(pair.box, await fillOne(tabId, pair, true));

  return { phase, rows, unmatched, problem, fill, confirm };
}

async function inTime<T>(task: Promise<T>): Promise<T> {
  let timer = 0;
  const late = new Promise<never>((_, fail) => {
    timer = window.setTimeout(() => fail(new FillProblem('The AI took too long. Nothing was filled.')), PATIENCE_MS);
  });
  return Promise.race([task, late]).finally(() => clearTimeout(timer));
}

async function readForm(tabId: number) {
  const form = parseMsgResult(await send({ type: 'form_read', tabId }), 'form_result');
  if (!form.ok) {
    throw new FillProblem(
      form.reason === 'foreign_form'
        ? 'This form sends what you enter to another site. Nothing was filled.'
        : 'This form could not be read safely. Nothing was sent.',
    );
  }
  if (form.documents.length === 0) throw new FillProblem('Add a document for this site first.');
  if (form.boxes.length === 0) throw new FillProblem('There is no empty box on this page that can be filled.');
  return form;
}

async function fillOne(tabId: number, pair: Pair, confirmed: boolean): Promise<FillResult> {
  const reply = await send({ type: 'fill_box', tabId, pair, confirmed }).catch(() => undefined);
  try {
    return parseMsgResult(reply, 'fill_box_result').result;
  } catch {
    return 'error';
  }
}

function labelOf(boxes: readonly FormBox[], { box }: Pair): string {
  return boxes.find(({ id }) => id === box)?.label ?? '';
}

function pause(): Promise<void> {
  const isStill = matchMedia('(prefers-reduced-motion: reduce)').matches;
  return new Promise((done) => setTimeout(done, isStill ? 0 : PACE_MS));
}
