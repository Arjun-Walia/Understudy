import { z, type Action, type Msg } from '@understudy/core';
import { defineBackground } from 'wxt/utils/define-background';
import { endpointFor, PROVIDER_STORAGE_KEY, providerConfigSchema } from '../src/providers';
import { createRouter, type Endpoint, type Tab } from '../src/router';

const STATE_KEY = 'state';
const PAYLOADS_KEY = 'payloads';
const SETTINGS_KEY = 'settings';
const CONTENT_SCRIPT = 'content-scripts/content.js';

/** How long to wait for a page that is still loading to start its content script. */
const CONNECT_ATTEMPTS = 40;
const CONNECT_DELAY_MS = 75;

/** How long an action may take to start loading a page, and how long that page may take. */
const START_MS = { click: 120, type: 0, scroll: 0, navigate: 3_000 } as const;
const LOAD_MS = 10_000;
const POLL_MS = 25;

const settingsSchema = z.object({ allowlist: z.array(z.string()).default([]) }).prefault({});

export default defineBackground(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  // Content scripts can read local storage by default. Keys and the allowlist are not for them.
  const isLocked = Promise.all([
    chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
    chrome.storage.session.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }),
  ]);

  const router = createRouter({
    extensionId: chrome.runtime.id,
    extensionOrigin: new URL(chrome.runtime.getURL('/')).origin,
    load: async () => {
      await isLocked;
      return chrome.storage.session.get([STATE_KEY, PAYLOADS_KEY]);
    },
    save: (state) => chrome.storage.session.set({ [STATE_KEY]: state }),
    savePayloads: (payloads) => chrome.storage.session.set({ [PAYLOADS_KEY]: payloads }),
    allowlist: async () => settingsSchema.parse(await readLocal(SETTINGS_KEY)).allowlist,
    sendToTab,
    activeTab: async () => toTab((await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]),
    tab: async (id) => toTab(await chrome.tabs.get(id)),
    settled,
    // Rejects when no panel is open, which is normal.
    broadcast: (msg) => void chrome.runtime.sendMessage(msg).catch(() => undefined),
    endpoint: async (provider) =>
      endpointFor(provider, providerConfigSchema.parse(await readLocal(PROVIDER_STORAGE_KEY))),
    send,
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
  });

  chrome.runtime.onMessage.addListener((raw: unknown, sender, reply) => {
    router
      .handle(raw, { id: sender.id, origin: sender.origin, url: sender.url, tabId: sender.tab?.id })
      // No reply means no data: every caller treats an absent or unparsable reply as a failure.
      .then(reply, () => reply());
    return true;
  });
});

async function readLocal(key: string): Promise<unknown> {
  return (await chrome.storage.local.get(key))[key];
}

/** Only web pages can be observed. Browser pages and other extensions are out of bounds. */
function toTab(tab: chrome.tabs.Tab | undefined): Tab | undefined {
  // The page shown now, not the one it may be on its way to: that decides which origin owns a value.
  const url = tab?.url || tab?.pendingUrl;
  if (tab?.id === undefined || !url || !/^https?:/.test(url)) return undefined;
  return { id: tab.id, url };
}

async function sendToTab(tabId: number, msg: Msg): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
    } catch (error) {
      // Only this error proves the message was not delivered, so only this one is safe to retry.
      const isUnconnected = error instanceof Error && error.message.includes('Receiving end does not exist');
      if (!isUnconnected || attempt >= CONNECT_ATTEMPTS) throw error;
      const { status } = await chrome.tabs.get(tabId);
      // A complete page without our script was open before the extension was installed.
      if (status === 'complete') await chrome.scripting.executeScript({ target: { tabId }, files: [CONTENT_SCRIPT] });
      await new Promise((done) => setTimeout(done, CONNECT_DELAY_MS));
    }
  }
}

async function settled(tab: Tab, { type }: Action): Promise<void> {
  const hasStarted = async (): Promise<boolean> => {
    const { status, url } = await chrome.tabs.get(tab.id);
    return status === 'loading' || (type === 'navigate' && url !== tab.url);
  };
  await until(hasStarted, START_MS[type]);
  await until(async () => (await chrome.tabs.get(tab.id)).status === 'complete', LOAD_MS);
}

async function until(condition: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition()) && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, POLL_MS));
  }
}

async function send({ url, headers }: Endpoint, body: string): Promise<{ status: number; body: string }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body,
    credentials: 'omit',
    // A redirect would carry the body to an address that was never recorded.
    redirect: 'error',
    cache: 'no-store',
  });
  return { status: response.status, body: await response.text() };
}
