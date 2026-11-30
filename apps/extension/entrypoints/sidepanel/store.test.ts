import type { LedgerEvent } from '@understudy/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { countsByKind, createUnderstudyStore, DEFAULT_SETTINGS, egressPayloads } from './store';

let local: Record<string, unknown>;
let id = 0;

beforeEach(() => {
  local = {};
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: structuredClone(local[key]) }),
        set: async (items: Record<string, unknown>) => void Object.assign(local, structuredClone(items)),
      },
    },
  });
});

const event = (kind: LedgerEvent['kind'], detail: Record<string, unknown> = {}): LedgerEvent => ({
  id: `e${id++}`,
  ts: 1,
  kind,
  detail,
});
const detected = (kind: string, extra: Record<string, unknown> = {}) =>
  event('detected', { kind, confidence: 0.99, source: 'dom', domId: 'e1', page: 'p1', ...extra });

describe('events', () => {
  it('counts detections by kind', () => {
    const store = createUnderstudyStore();
    for (const kind of ['AADHAAR', 'PAN', 'AADHAAR']) store.getState().append(detected(kind));
    expect(countsByKind(store.getState())).toMatchObject({ AADHAAR: 2, PAN: 1, CARD: 0 });
  });

  it('stores a near miss without counting it as redacted', () => {
    const store = createUnderstudyStore();
    store.getState().append(event('near_miss', { kind: 'AADHAAR', confidence: 0.35 }));
    expect(store.getState().events).toHaveLength(1);
    expect(countsByKind(store.getState()).AADHAAR).toBe(0);
  });

  it('ignores an event it already has, so replay and live delivery do not double count', () => {
    const store = createUnderstudyStore();
    const once = detected('PAN');
    store.getState().append(once);
    store.getState().append(once);
    expect(countsByKind(store.getState()).PAN).toBe(1);
  });

  it('does not count a detection with a kind it does not know', () => {
    const store = createUnderstudyStore();
    store.getState().append(detected('__proto__'));
    expect(Object.values(countsByKind(store.getState())).every((n) => n === 0)).toBe(true);
  });

  it('never mutates an earlier state', () => {
    const store = createUnderstudyStore();
    const before = store.getState();
    store.getState().append(detected('PAN'));
    expect(before.events).toEqual([]);
    expect(store.getState().events).not.toBe(before.events);
  });

  it('merges replayed state with what already arrived live', () => {
    const store = createUnderstudyStore();
    const [first, second] = [detected('PAN'), detected('CARD')];
    store.getState().append(second);
    store.getState().restore({ events: [first, second], payloads: [{ ts: 1, url: 'u', body: 'b' }], documents: [], revealed: {} });
    expect(store.getState().events).toEqual([first, second]);
    expect(egressPayloads(store.getState())).toEqual([{ ts: 1, url: 'u', body: 'b' }]);
  });
});

describe('liveDetections', () => {
  it('lists the detections of the current page', () => {
    const store = createUnderstudyStore();
    store.getState().append(detected('PAN', { domId: 'e4' }));
    expect(store.getState().liveDetections).toEqual([
      { kind: 'PAN', source: 'dom', confidence: 0.99, domId: 'e4' },
    ]);
  });

  it('starts over when another page reports', () => {
    const store = createUnderstudyStore();
    store.getState().append(detected('PAN'));
    store.getState().append(detected('CARD', { page: 'p2' }));
    expect(store.getState().liveDetections.map((s) => s.kind)).toEqual(['CARD']);
    expect(countsByKind(store.getState())).toMatchObject({ PAN: 1, CARD: 1 });
  });
});

describe('settings', () => {
  it('round-trips through chrome.storage.local', async () => {
    const first = createUnderstudyStore();
    await first.getState().updateSettings({ mode: 'solid', allowlist: ['https://bank.test'], provider: 'ollama' });
    const second = createUnderstudyStore();
    await second.getState().loadSettings();
    expect(second.getState().settings).toEqual({ mode: 'solid', allowlist: ['https://bank.test'], provider: 'ollama' });
  });

  it('starts from the defaults when nothing is stored', async () => {
    const store = createUnderstudyStore();
    await store.getState().loadSettings();
    expect(store.getState().settings).toEqual(DEFAULT_SETTINGS);
  });

  it('falls back to the defaults, with an empty allowlist, when what is stored is damaged', async () => {
    local.settings = { mode: 'x', allowlist: 'https://evil.test' };
    const store = createUnderstudyStore();
    await store.getState().loadSettings();
    expect(store.getState().settings).toEqual(DEFAULT_SETTINGS);
  });

  it.each([
    ['https://bank.test/kyc?x=1', 'https://bank.test'],
    ['  https://BANK.test:443 ', 'https://bank.test'],
    ['http://127.0.0.1:8080/', 'http://127.0.0.1:8080'],
  ])('reduces allowlist entry %j to its origin', async (entry, origin) => {
    const store = createUnderstudyStore();
    await store.getState().updateSettings({ allowlist: [entry, entry] });
    expect(store.getState().settings.allowlist).toEqual([origin]);
  });

  it.each(['null', '*', 'bank.test', 'https://*', 'javascript:alert(1)', 'file:///x', 'data:,x', ''])(
    'rejects allowlist entry %j and changes nothing',
    async (entry) => {
      const store = createUnderstudyStore();
      await store.getState().updateSettings({ allowlist: ['https://ok.test'] });
      await expect(store.getState().updateSettings({ allowlist: [entry] })).rejects.toThrow(/address/);
      expect(store.getState().settings.allowlist).toEqual(['https://ok.test']);
      expect(local.settings).toMatchObject({ allowlist: ['https://ok.test'] });
    },
  );
});
