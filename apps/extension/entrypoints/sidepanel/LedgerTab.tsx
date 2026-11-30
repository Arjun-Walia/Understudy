import { describeEvent, isAlarm, timeOf } from './describe';
import { Tokens } from './glyphs';
import { useCountUp } from './motion';
import { countsByKind, useUnderstudy } from './store';

export function LedgerTab() {
  const events = useUnderstudy((state) => state.events);
  const counts = Object.entries(countsByKind({ events })).filter(([, count]) => count > 0);

  if (events.length === 0) return (
    <div className="empty stack">
      <h2 className="display section-title">Nothing<br />found yet.</h2>
      <p>Open a page with a form to see detections here.</p>
    </div>
  );
  return (
    <>
      {counts.length > 0 && <dl aria-label="Redactions by kind" className="counts">
        {counts.map(([kind, count]) => (
          <div key={kind} className="count">
            <dt>{kind}</dt>
            <Count value={count} />
          </div>
        ))}
      </dl>}
      <ol className="ledger">
        {events.toReversed().map((event) => (
          <li key={event.id} data-kind={event.kind === 'refused' && !isAlarm(event) ? 'held' : event.kind}>
            <time dateTime={new Date(event.ts).toISOString()}>{timeOf(event)}</time>
            <span><Tokens text={describeEvent(event)} /></span>
          </li>
        ))}
      </ol>
    </>
  );
}

function Count({ value }: { value: number }) {
  return <dd className="display">{useCountUp(value)}</dd>;
}
