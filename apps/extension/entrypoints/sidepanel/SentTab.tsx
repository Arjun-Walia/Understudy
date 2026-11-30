import { timeOf } from './describe';
import { useUnderstudy } from './store';

/** Renders the egress record itself, byte for byte, not a reconstruction of it. */
export function SentTab() {
  const payloads = useUnderstudy((state) => state.payloads);

  if (payloads.length === 0) return <p className="text-sm">Nothing has been sent to a model.</p>;
  return (
    <ol className="flex flex-col gap-5">
      {payloads.toReversed().map(({ ts, url, body }, i) => (
        <li key={`${ts}-${i}`} className="flex flex-col gap-2">
          <p className="flex justify-between gap-4 text-sm">
            <span className="truncate text-white">{new URL(url).host}</span>
            <time className="font-mono text-xs leading-5">{timeOf({ ts })}</time>
          </p>
          <pre data-testid="payload" className="max-h-80 overflow-auto rounded-lg bg-white/10 p-3 font-mono text-xs break-all whitespace-pre-wrap text-white">
            {body}
          </pre>
        </li>
      ))}
    </ol>
  );
}
