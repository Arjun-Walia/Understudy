import type { ActResult, Action, LedgerEvent, Observation } from '@understudy/core';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMsg, LlmClient, LlmReply } from './llm';
import { runAgent } from './loop';

const observation = (text: string, extra: Partial<Observation> = {}): Observation => ({
  text,
  elements: [{ id: 'e1', role: 'textbox', label: 'Aadhaar number' }],
  verified: true,
  ...extra,
});

const call = (name: string, input: unknown, id = `c-${name}`): LlmReply => ({
  text: '',
  toolCalls: [{ id, name, input }],
  stop: 'tools',
});
const done = call('done', { summary: 'finished' });

/** A model that replies from a script and keeps a deep copy of everything it was sent. */
function scripted(replies: LlmReply[]) {
  const requests: { system: string; messages: ChatMsg[] }[] = [];
  const llm: LlmClient = {
    complete: vi.fn(async (req) => {
      requests.push(structuredClone({ system: req.system, messages: [...req.messages] }));
      const reply = replies[requests.length - 1];
      if (!reply) throw new Error('script ran out');
      return reply;
    }),
  };
  return { llm, requests };
}

async function run(
  llm: LlmClient,
  opts: {
    observe?: () => Promise<Observation>;
    act?: (a: Action) => Promise<ActResult>;
    maxSteps?: number;
  } = {},
): Promise<LedgerEvent[]> {
  const events: LedgerEvent[] = [];
  const deps = {
    llm,
    observe: opts.observe ?? (async () => observation('page')),
    act: opts.act ?? (async () => ({ ok: true }) as const),
    check: async () => ({ ok: false, reason: 'error' }) as const,
    maxSteps: opts.maxSteps ?? 8,
  };
  for await (const event of runAgent('fill the form', deps)) events.push(event);
  return events;
}

const kinds = (events: LedgerEvent[]) => events.map((e) => e.kind);

describe('fail closed', () => {
  it('never calls the model when observe throws', async () => {
    const { llm } = scripted([done]);
    const events = await run(llm, { observe: async () => Promise.reject(new Error('scan failed')) });
    expect(llm.complete).not.toHaveBeenCalled();
    expect(events).toMatchObject([{ kind: 'leak_blocked', detail: { reason: 'scan failed' } }]);
  });

  it('never calls the model with an unverified observation', async () => {
    const { llm } = scripted([done]);
    const events = await run(llm, { observe: async () => observation('raw', { verified: false }) });
    expect(llm.complete).not.toHaveBeenCalled();
    expect(kinds(events)).toEqual(['leak_blocked']);
  });

  it('stops mid-run as soon as an observation fails', async () => {
    const { llm } = scripted([call('click', { id: 'e1' }), done]);
    const observe = vi
      .fn<() => Promise<Observation>>()
      .mockResolvedValueOnce(observation('page'))
      .mockRejectedValue(new Error('gone'));
    const events = await run(llm, { observe });
    expect(llm.complete).toHaveBeenCalledTimes(1);
    expect(kinds(events)).toEqual(['egress', 'leak_blocked']);
  });

  it('ends the run with an event when the model call fails', async () => {
    const llm: LlmClient = { complete: async () => Promise.reject(new Error('429')) };
    expect(await run(llm)).toMatchObject([{ kind: 'dropped', detail: { reason: 'llm_error', message: '429' } }]);
  });
});

describe('steps', () => {
  it('sends the goal, page text and elements, then runs the tool', async () => {
    const { llm, requests } = scripted([call('type', { id: 'e1', text: '[[AADHAAR_1]]' }), done]);
    const act = vi.fn(async () => ({ ok: true }) as const);
    const events = await run(llm, { act, observe: async () => observation('Aadhaar [[AADHAAR_1]]') });
    expect(JSON.stringify(requests[0])).toContain('fill the form');
    expect(JSON.stringify(requests[0])).toContain('Aadhaar [[AADHAAR_1]]');
    expect(JSON.stringify(requests[0])).toContain('e1');
    expect(act).toHaveBeenCalledWith({ type: 'type', id: 'e1', text: '[[AADHAAR_1]]' });
    expect(kinds(events)).toEqual(['egress', 'rehydrated', 'egress']);
    expect(events.at(-1)!.detail).toMatchObject({ done: 'finished' });
  });

  it('only appends to the conversation, so earlier turns stay byte-identical', async () => {
    const { llm, requests } = scripted([call('click', { id: 'e1' }), call('scroll', { dy: 100 }), done]);
    await run(llm);
    for (const [i, request] of requests.slice(1).entries()) {
      const before = requests[i]!.messages;
      expect(request.messages.slice(0, before.length)).toEqual(before);
    }
  });

  it('answers every tool call of a turn in one message, in order', async () => {
    const reply: LlmReply = {
      text: '',
      stop: 'tools',
      toolCalls: [
        { id: 'a', name: 'click', input: { id: 'e1' } },
        { id: 'b', name: 'bogus', input: {} },
        { id: 'c', name: 'type', input: { id: 'e1' } },
      ],
    };
    const { llm, requests } = scripted([reply, done]);
    await run(llm);
    expect(requests[1]!.messages.at(-1)).toMatchObject({
      role: 'tool',
      results: [
        { id: 'a', isError: false },
        { id: 'b', isError: true },
        { id: 'c', isError: true },
      ],
    });
  });

  it('does not run actions after done in the same turn, but still answers nothing further', async () => {
    const act = vi.fn(async () => ({ ok: true }) as const);
    const reply: LlmReply = {
      text: '',
      stop: 'tools',
      toolCalls: [
        { id: 'a', name: 'done', input: { summary: 's' } },
        { id: 'b', name: 'click', input: { id: 'e1' } },
      ],
    };
    const { llm } = scripted([reply]);
    await run(llm, { act });
    expect(act).not.toHaveBeenCalled();
    expect(llm.complete).toHaveBeenCalledTimes(1);
  });

  it('rejects a script URL before it reaches the executor', async () => {
    const act = vi.fn(async () => ({ ok: true }) as const);
    const { llm } = scripted([call('navigate', { url: 'javascript:alert(1)' }), done]);
    await run(llm, { act });
    expect(act).not.toHaveBeenCalled();
  });

  it.each(['origin_mismatch', 'needs_consent'] as const)('reports a %s refusal to the model and the ledger', async (reason) => {
    const { llm, requests } = scripted([call('type', { id: 'e1', text: '[[AADHAAR_1]]' }), done]);
    const events = await run(llm, { act: async () => ({ ok: false, reason, token: '[[AADHAAR_1]]' }) });
    expect(events[1]).toMatchObject({ kind: 'refused', detail: { reason, token: '[[AADHAAR_1]]' } });
    expect(JSON.stringify(requests[1]!.messages.at(-1))).toContain(reason);
  });

  it('treats an executor crash as a failed tool call', async () => {
    const { llm, requests } = scripted([call('click', { id: 'e1' }), done]);
    await run(llm, { act: async () => Promise.reject(new Error('boom')) });
    expect(requests[1]!.messages.at(-1)).toMatchObject({ results: [{ isError: true }] });
  });

  it('does not log a rehydration for plain text', async () => {
    const { llm } = scripted([call('type', { id: 'e1', text: 'hello' }), done]);
    expect(kinds(await run(llm))).toEqual(['egress', 'egress']);
  });

  it('stops when the model answers without a tool', async () => {
    const { llm } = scripted([{ text: 'All set.', toolCalls: [], stop: 'done' }]);
    expect(await run(llm)).toMatchObject([{ kind: 'egress', detail: { done: 'All set.' } }]);
  });

  it.each(['refusal', 'length'] as const)('runs no tools from a reply that stopped early (%s)', async (stop) => {
    const act = vi.fn(async () => ({ ok: true }) as const);
    const { llm } = scripted([{ ...call('click', { id: 'e1' }), stop }]);
    const events = await run(llm, { act });
    expect(act).not.toHaveBeenCalled();
    expect(events.at(-1)).toMatchObject({ kind: 'dropped', detail: { reason: stop } });
  });

  it('stops at maxSteps', async () => {
    const { llm } = scripted(Array.from({ length: 10 }, () => call('scroll', { dy: 1 })));
    const events = await run(llm, { maxSteps: 3 });
    expect(llm.complete).toHaveBeenCalledTimes(3);
    expect(events.at(-1)).toMatchObject({ kind: 'dropped', detail: { reason: 'max_steps' } });
  });
});
