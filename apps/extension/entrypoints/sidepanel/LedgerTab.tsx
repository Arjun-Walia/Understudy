import { describeEvent, timeOf } from './describe';
import { countsByKind, useUnderstudy } from './store';

const ALARMS = new Set(['refused', 'leak_blocked']);

export function LedgerTab() {
  const events = useUnderstudy((state) => state.events);
  const counts = Object.entries(countsByKind({ events })).filter(([, count]) => count > 0);

  if (events.length === 0) return <p className="text-sm">Nothing found yet. Open a page with a form to see it here.</p>;
  return (
    <div className="flex flex-col gap-5">
      <dl className="flex flex-wrap gap-x-6 gap-y-3">
        {counts.map(([kind, count]) => (
          <div key={kind} className="flex flex-col-reverse">
            <dt className="font-mono text-xs">{kind}</dt>
            <dd className="font-display text-3xl leading-none text-lime">{count}</dd>
          </div>
        ))}
      </dl>
      <ol className="flex flex-col">
        {events.toReversed().map((event) => (
          <li
            key={event.id}
            className={`flex justify-between gap-4 border-b border-white/15 py-2 text-sm ${
              ALARMS.has(event.kind) ? 'bg-alarm px-2 font-semibold text-white' : ''
            }`}
          >
            <span>{describeEvent(event)}</span>
            <time className="shrink-0 font-mono text-xs leading-5">{timeOf(event)}</time>
          </li>
        ))}
      </ol>
    </div>
  );
}
