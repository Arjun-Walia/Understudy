import type { Span } from '@understudy/core';
import { useUnderstudy } from './store';

/** What is being protected on the page right now. Each kind arrives as it is found, and ticks when more are. */
export function LiveBar() {
  const detections = useUnderstudy((state) => state.liveDetections);
  const counts = countKinds(detections);

  return (
    <div className="live" data-empty={counts.length === 0}>
      <span className="live-state">
        <i aria-hidden="true" />
        {counts.length === 0 ? 'Watching this page' : 'Protecting'}
      </span>
      <ul>
        {counts.map(([kind, count]) => (
          <li key={kind}>
            {kind}
            <b key={count}>{count}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Places on the page per kind. One element that changed several times is still one place. */
function countKinds(detections: readonly Span[]): [string, number][] {
  const places = new Map<string, Set<string>>();
  for (const { kind, domId = '' } of detections) {
    places.set(kind, (places.get(kind) ?? new Set()).add(domId));
  }
  return [...places].map(([kind, ids]) => [kind, ids.size]);
}
