import { Copy } from './Copy';
import { timeOf } from './describe';
import { Tokens } from './glyphs';
import { useUnderstudy } from './store';

/** Renders the egress record itself, byte for byte, not a reconstruction of it. */
export function SentTab() {
  const payloads = useUnderstudy((state) => state.payloads);

  return (
    <div className="sent">
      <header className="stack">
        <h2 className="display section-title">What the<br />model saw</h2>
        <p>Inspect the exact model request body.</p>
      </header>
      {payloads.length === 0 ? <p className="empty">Nothing has been sent to a model.</p> : (
        <ol className="payloads">
          {payloads.toReversed().map(({ ts, url, body }, i) => (
            <li key={`${ts}-${i}`} className="stack">
              <p className="payload-heading">
                <strong>{new URL(url).host}</strong>
                <time dateTime={new Date(ts).toISOString()}>{timeOf({ ts })}</time>
              </p>
              <div className="payload-tools">
                <p className="payload-size">{body.length.toLocaleString()} characters</p>
                <Copy text={body} />
              </div>
              <pre data-testid="payload" tabIndex={0} aria-label="Model request body"><Tokens text={body} /></pre>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
