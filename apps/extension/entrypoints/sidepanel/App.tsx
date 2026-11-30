import { parseMsg, parseMsgResult } from '@understudy/core';
import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { AgentTab } from './AgentTab';
import { CardsTab } from './CardsTab';
import { isAlarm } from './describe';
import { LedgerTab } from './LedgerTab';
import { LiveBar } from './LiveBar';
import { send } from './run';
import { SentTab } from './SentTab';
import { SettingsTab } from './SettingsTab';
import { useUnderstudy } from './store';
import { targetTab } from './useAgent';

const TABS = { Agent: AgentTab, Cards: CardsTab, Ledger: LedgerTab, Sent: SentTab, Settings: SettingsTab };
/** Events after which the payloads, the cards or the meter are no longer what they were. */
const REFRESH_ON: readonly string[] = ['egress', 'document_added', 'document_removed', 'checked'];
type TabName = keyof typeof TABS;
const TAB_NAMES = Object.keys(TABS) as TabName[];

export function App() {
  const [open, setOpen] = useState<TabName>('Agent');
  const [direction, setDirection] = useState<'back' | 'forward' | undefined>();
  const events = useUnderstudy((state) => state.events);
  const [seen, setSeen] = useState(0);
  useWorkerState();

  const unseen = open === 'Ledger' ? [] : events.slice(Math.min(seen, events.length));
  const hasAlarm = unseen.some(isAlarm);

  function select(name: TabName): void {
    setDirection(TAB_NAMES.indexOf(name) < TAB_NAMES.indexOf(open) ? 'back' : 'forward');
    // Arriving at the ledger and leaving it both mean that what is in it now has been seen.
    if (name === 'Ledger' || open === 'Ledger') setSeen(events.length);
    setOpen(name);
    // The tab bar is sticky, so a view opened from far down would otherwise start in its middle.
    window.scrollTo({ top: 0 });
  }

  function moveTab(event: KeyboardEvent<HTMLElement>): void {
    const index = TAB_NAMES.indexOf(open);
    const last = TAB_NAMES.length - 1;
    const target = {
      ArrowRight: TAB_NAMES[(index + 1) % TAB_NAMES.length],
      ArrowLeft: TAB_NAMES[(index + last) % TAB_NAMES.length],
      Home: TAB_NAMES[0],
      End: TAB_NAMES[last],
    }[event.key];
    if (!target) return;
    event.preventDefault();
    select(target);
    document.getElementById(`tab-${target}`)?.focus();
  }

  return (
    <main className="panel" data-direction={direction} style={{ '--events': events.length } as CSSProperties}>
      <header className="masthead">
        <h1><img src="/brand/wordmark-black.svg" alt="Understudy" /></h1>
        <img className="masthead-symbol" src="/brand/envelope-black.svg" alt="" />
      </header>
      <LiveBar />
      <nav role="tablist" aria-label="Views" className="tabs" onKeyDown={moveTab}>
        {TAB_NAMES.map((name) => (
          <button
            key={name}
            id={`tab-${name}`}
            type="button"
            role="tab"
            aria-selected={open === name}
            aria-controls={`view-${name}`}
            tabIndex={open === name ? 0 : -1}
            onClick={() => select(name)}
          >
            {name}
            {name === 'Ledger' && unseen.length > 0 && (
              <span key={unseen.length} className="tab-badge" data-alarm={hasAlarm} aria-hidden="true">
                {unseen.length > 99 ? '99+' : unseen.length}
              </span>
            )}
          </button>
        ))}
      </nav>
      {/* Every view stays mounted, so a running agent survives switching views. */}
      {Object.entries(TABS).map(([name, View]) => (
        <section key={name} id={`view-${name}`} role="tabpanel" aria-label={name} hidden={open !== name}>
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
      if (REFRESH_ON.includes(msg.event.kind)) void refresh();
    };

    const stopOverlay = followOverlay();

    chrome.runtime.onMessage.addListener(onMessage);
    void loadSettings();
    void refresh();
    return () => {
      chrome.runtime.onMessage.removeListener(onMessage);
      stopOverlay();
    };
  }, []);
}

function followOverlay(): () => void {
  let drawnOn: number | undefined;
  let closed = false;
  let pending = Promise.resolve();
  const draw = (tabId: number, on: boolean) =>
    send({ type: 'overlay', on, tabId }).catch(() => undefined);

  function sync(updatedTab?: number): void {
    pending = pending.then(async () => {
      if (closed) return;
      const tabId = await targetTab().catch(() => undefined);
      if (closed || (updatedTab !== undefined && updatedTab !== tabId)) return;
      if (drawnOn !== undefined && drawnOn !== tabId) await draw(drawnOn, false);
      if (closed) return;
      drawnOn = tabId;
      if (tabId !== undefined) await draw(tabId, true);
    });
  }

  const onActivated = (): void => sync();
  const onUpdated = (tabId: number, { status }: { status?: string }): void => {
    if (status === 'complete') sync(tabId);
  };
  const close = (): void => {
    if (closed) return;
    closed = true;
    chrome.tabs.onActivated.removeListener(onActivated);
    chrome.tabs.onUpdated.removeListener(onUpdated);
    removeEventListener('pagehide', close);
    if (drawnOn !== undefined) void draw(drawnOn, false);
  };

  chrome.tabs.onActivated.addListener(onActivated);
  chrome.tabs.onUpdated.addListener(onUpdated);
  addEventListener('pagehide', close);
  sync();
  return close;
}
