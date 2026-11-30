import { parseMsg, parseMsgResult } from '@understudy/core';
import { useEffect, useState } from 'react';
import { AgentTab } from './AgentTab';
import { LedgerTab } from './LedgerTab';
import { send } from './run';
import { SentTab } from './SentTab';
import { SettingsTab } from './SettingsTab';
import { useUnderstudy } from './store';
import { targetTab } from './useAgent';

const TABS = { Agent: AgentTab, Ledger: LedgerTab, Sent: SentTab, Settings: SettingsTab };
type TabName = keyof typeof TABS;

export function App() {
  const [open, setOpen] = useState<TabName>('Agent');
  useWorkerState();

  return (
    <main className="flex min-h-screen flex-col bg-black font-sans text-gray">
      <header className="px-5 pt-5">
        <h1 className="font-display text-4xl leading-none text-white uppercase">
          Under<span className="text-lime">study</span>
        </h1>
      </header>
      <nav role="tablist" aria-label="Views" className="flex gap-5 border-b border-white/20 px-5 pt-4">
        {Object.keys(TABS).map((name) => (
          <button
            key={name}
            role="tab"
            aria-selected={open === name}
            onClick={() => setOpen(name as TabName)}
            className="-mb-px border-b-2 border-transparent py-2 text-sm font-medium aria-selected:border-lime aria-selected:text-white hover:text-lime"
          >
            {name}
          </button>
        ))}
      </nav>
      {/* Every view stays mounted, so a running agent survives switching views. */}
      {Object.entries(TABS).map(([name, View]) => (
        <section key={name} role="tabpanel" aria-label={name} hidden={open !== name} className="flex-1 p-5">
          <View />
        </section>
      ))}
    </main>
  );
}

/** Loads what the worker recorded so far, then follows live. */
function useWorkerState(): void {
  useEffect(() => {
    const { append, restore, loadSettings } = useUnderstudy.getState();
    const refresh = async (): Promise<void> => restore(parseMsgResult(await send({ type: 'state_request' }), 'state_result'));

    const onMessage = (raw: unknown, sender: chrome.runtime.MessageSender): void => {
      const msg = parseMsg(raw);
      // Only the worker broadcasts, and it has no tab. Content scripts also reach this listener.
      if (sender.id !== chrome.runtime.id || sender.tab || msg?.type !== 'ledger') return;
      append(msg.event);
      if (msg.event.kind === 'egress') void refresh();
    };

    const setOverlay = async (on: boolean): Promise<void> => {
      await send({ type: 'overlay', on, tabId: await targetTab() });
    };
    const showOverlay = (): void => void setOverlay(true).catch(() => undefined);
    const hideOverlay = (): void => void setOverlay(false).catch(() => undefined);

    chrome.runtime.onMessage.addListener(onMessage);
    chrome.tabs.onActivated.addListener(showOverlay);
    addEventListener('pagehide', hideOverlay);
    void loadSettings();
    void refresh();
    showOverlay();
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      chrome.tabs.onActivated.removeListener(showOverlay);
      removeEventListener('pagehide', hideOverlay);
    };
  }, []);
}
