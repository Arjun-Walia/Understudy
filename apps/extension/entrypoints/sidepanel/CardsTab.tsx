import { FIELDS_OF, parseMsgResult, type DocumentInput, type DocumentRecord } from '@understudy/core';
import { useState, type DragEvent } from 'react';
import { CARD_NAMES, CardForm } from './CardForm';
import { FillPanel } from './FillPanel';
import { Glyph, Tokens } from './glyphs';
import { Meter } from './Meter';
import { ACCEPTED_IMAGES, ImageProblem, readImage } from './readImage';
import { send } from './run';
import { useUnderstudy } from './store';
import { targetTab } from './useAgent';

const EMPTY: DocumentInput = { type: 'AADHAAR_CARD', fields: {} };

interface Draft {
  /** Values read from a card. They live in this component only, until the user adds or discards them. */
  card: DocumentInput;
  origin: string;
  tabId: number;
  note: string;
}

export function CardsTab() {
  const documents = useUnderstudy((state) => state.documents);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isReading, setReading] = useState(false);
  const [problem, setProblem] = useState('');

  const open = async (card: DocumentInput, note: string): Promise<void> => {
    const { tabId, origin } = await targetSite();
    setDraft({ card, origin, tabId, note });
  };

  const attempt = async (task: () => Promise<void>): Promise<void> => {
    setProblem('');
    try {
      await task();
    } catch (error) {
      setProblem(error instanceof ImageProblem ? error.message : 'The card could not be read. Try a clearer image.');
    }
  };

  const read = (file: File | undefined): Promise<void> =>
    attempt(async () => {
      if (!file || isReading) return;
      setReading(true);
      try {
        const card = await readImage(file);
        const isComplete = card && Object.keys(card.fields).length === FIELDS_OF[card.type].length;
        if (!card) throw new ImageProblem('No Aadhaar, PAN, marksheet or passbook was found in this image.');
        await open(card, isComplete ? 'Check what was read.' : 'Some fields could not be read. Fill them in, or leave them empty.');
      } finally {
        setReading(false);
      }
    });

  return (
    <div className="cards">
      {draft ? (
        <CardForm
          {...draft}
          onClose={() => setDraft(null)}
        />
      ) : (
        <div className="prompt stack">
          <h2 className="display prompt-title">Drop your<br />documents.</h2>
          <p>They are read on this device. The AI gets sealed tokens, fills forms with them, and never sees a value.</p>
          <DropZone isReading={isReading} onFile={(file) => void read(file)} />
          <button type="button" className="button button-outline" disabled={isReading} onClick={() => void attempt(() => open(EMPTY, ''))}>
            Type it instead <Glyph name="token" />
          </button>
          {problem && <p role="alert" className="setting-error">{problem}</p>}
        </div>
      )}
      {documents.length > 0 && !draft && <FillPanel />}
      <Meter />
      <ul className="card-list" aria-label="Added cards">
        {documents.map((document) => <Card key={document.id} document={document} />)}
      </ul>
    </div>
  );
}

function DropZone({ isReading, onFile }: { isReading: boolean; onFile: (file: File | undefined) => void }) {
  const [isOver, setOver] = useState(false);
  const drop = (event: DragEvent): void => {
    event.preventDefault();
    setOver(false);
    onFile(event.dataTransfer.files[0]);
  };

  return (
    <label
      className="drop"
      data-over={isOver}
      data-reading={isReading}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <input
        type="file"
        accept={ACCEPTED_IMAGES}
        aria-label="Image of a card"
        disabled={isReading}
        onChange={(event) => {
          onFile(event.target.files?.[0]);
          // Otherwise choosing the same file again would not count as a change.
          event.target.value = '';
        }}
      />
      <strong role="status">{isReading ? 'Reading on this device' : 'Choose or drop an image'}</strong>
      <span>Aadhaar, PAN, marksheet or passbook. Read here, sent nowhere.</span>
      <i aria-hidden="true" />
    </label>
  );
}

function Card({ document: { id, type, origin, fields } }: { document: DocumentRecord }) {
  const [failed, setFailed] = useState(false);
  const remove = (): void => {
    send({ type: 'document_remove', id }).then(
      (reply) => setFailed(!parseMsgResult(reply, 'document_result').ok),
    ).catch(() => setFailed(true));
  };
  return (
    <li>
      <p className="card-title">
        <span className="display">{CARD_NAMES[type]}</span>
        <button type="button" aria-label={`Remove card ${id}`} onClick={remove}>Remove</button>
      </p>
      <p className="card-tokens"><Tokens text={Object.values(fields).join(' ')} /></p>
      <p className="supporting">Usable on {origin}</p>
      {failed && <p role="alert" className="setting-error">The card could not be removed.</p>}
    </li>
  );
}

/** A card is for the site that is open when it is added, and no other. */
async function targetSite(): Promise<{ tabId: number; origin: string }> {
  const problem = new ImageProblem('Open the website you want to use the card on first.');
  const tabId = await targetTab().catch(() => { throw problem; });
  const { url = '' } = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(url)) throw problem;
  return { tabId, origin: new URL(url).origin };
}
