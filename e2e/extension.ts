import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXTENSION_PATH = resolve(import.meta.dirname, '../apps/extension/.output/chrome-mv3');

/** Playwright fixtures that load the built extension in a throwaway profile. */
export const test = base.extend<{ context: BrowserContext; extensionId: string }>({
  context: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), 'understudy-e2e-'));
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    await use(context);
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(new URL(worker.url()).host);
  },
});

export const expect = test.expect;

type Act = { type: 'click'; id: string } | { type: 'type'; id: string; text: string } | { type: 'scroll'; dy: number } | { type: 'navigate'; url: string };

interface Seen {
  text: string;
  elements: { id: string; role: string; label: string }[];
  verified: boolean;
  scanMs?: number;
}

interface LedgerEntry {
  id: string;
  ts: number;
  kind: string;
  detail: Record<string, unknown>;
}

export interface Panel {
  page: Page;
  tabId: number;
  send(msg: Record<string, unknown>): Promise<any>;
  observe(): Promise<Seen>;
  act(action: Act): Promise<unknown>;
  state(): Promise<{ events: LedgerEntry[]; payloads: { ts: number; url: string; body: string }[] }>;
}

/** Opens the side panel page in a tab of its own, pinned to the tab showing `target`. */
export async function openPanel(context: BrowserContext, extensionId: string, target: Page): Promise<Panel> {
  const url = target.url();
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const tabId = await page.evaluate(
    async (u) => (await (globalThis as any).chrome.tabs.query({})).find((t: { url: string }) => t.url === u).id,
    url,
  );
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html?tab=${tabId}`);
  const send = (msg: Record<string, unknown>) =>
    page.evaluate((m) => (globalThis as any).chrome.runtime.sendMessage(m), msg);
  return {
    page,
    tabId,
    send,
    async observe() {
      const reply = await send({ type: 'observe', tabId });
      if (!reply.ok) throw new Error(`observe failed: ${reply.error}`);
      return reply.observation;
    },
    act: async (action) => (await send({ type: 'act', tabId, action })).result,
    state: () => send({ type: 'state_request' }),
  };
}
