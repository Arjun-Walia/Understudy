import {
  FIELDS_OF,
  DOCUMENT_TYPES,
  parseDocument,
  parseMsgResult,
  type DocumentField,
  type DocumentInput,
  type DocumentType,
} from '@understudy/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowSlot, Glyph } from './glyphs';
import { send } from './run';

export const CARD_NAMES: Record<DocumentType, string> = {
  AADHAAR_CARD: 'Aadhaar',
  PAN_CARD: 'PAN',
  MARKSHEET: 'Marksheet',
  PASSBOOK: 'Passbook',
};

const LABELS: Record<DocumentField, string> = {
  name: 'Name',
  father_name: "Father's name",
  birth_date: 'Birth date',
  gender: 'Gender',
  number: 'Number',
  roll_number: 'Roll number',
  year: 'Year',
  percentage: 'Percentage',
  account_number: 'Account number',
  ifsc: 'IFSC',
};

const PROBLEMS: Record<DocumentField, string> = {
  name: 'Use letters only, as printed on the card.',
  father_name: 'Use letters only, as printed on the card.',
  birth_date: 'Write it as DD/MM/YYYY.',
  number: 'This number does not pass the check for this card.',
  gender: 'Write Female, Male or Other.',
  roll_number: 'Use the digits and letters printed on the marksheet.',
  year: 'Write a year with four digits.',
  percentage: 'Write a number up to 100, with at most two decimals.',
  account_number: 'Use 9 to 18 digits.',
  ifsc: 'An IFSC looks like HDFC0001234.',
};

interface CardFormProps {
  card: DocumentInput;
  origin: string;
  tabId: number;
  note: string;
  onClose: () => void;
}

/** What was read from the card, for the user to check. Pressing Add is the permission to use it on this site. */
export function CardForm({ card, origin, tabId, note, onClose }: CardFormProps) {
  const [type, setType] = useState(card.type);
  const [fields, setFields] = useState(card.fields);
  const [problems, setProblems] = useState<readonly DocumentField[]>([]);
  const [failure, setFailure] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setFailure('');
    const own = Object.fromEntries(FIELDS_OF[type].map((field) => [field, fields[field] ?? '']));
    const parsed = parseDocument({ type, fields: own }, new Date());
    setProblems(parsed.ok ? [] : parsed.problems);
    if (!parsed.ok) return setFailure(parsed.problems.length === 0 ? 'Fill in at least one field.' : '');
    try {
      const reply = parseMsgResult(await send({ type: 'document_add', tabId, origin, document: { type, fields: own } }), 'document_result');
      if (reply.ok) return onClose();
      setProblems(reply.problems);
      setFailure(reply.problems.length === 0 ? 'Not added. Is the tab still on this site, and are there fewer than five cards?' : '');
    } catch {
      setFailure('The card could not be added.');
    }
  };

  return (
    <form className="card-form stack" onSubmit={(event) => void submit(event)} noValidate>
      <h2 ref={title} tabIndex={-1} className="display section-title">Is this<br />right?</h2>
      {note && <p>{note}</p>}
      <label className="stack label">
        Document
        <select className="field" value={type} onChange={(event) => setType(event.target.value as DocumentType)}>
          {DOCUMENT_TYPES.map((option) => <option key={option} value={option}>{CARD_NAMES[option]}</option>)}
        </select>
      </label>
      {FIELDS_OF[type].map((field) => {
        const isWrong = problems.includes(field);
        return (
          <div key={field} className="stack label">
            <label htmlFor={`card-${field}`}>{LABELS[field]}</label>
            <input
              id={`card-${field}`}
              className="field"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              value={fields[field] ?? ''}
              aria-invalid={isWrong}
              aria-describedby={isWrong ? `card-${field}-problem` : undefined}
              onChange={(event) => setFields({ ...fields, [field]: event.target.value })}
            />
            {isWrong && <p id={`card-${field}-problem`} className="setting-error">{PROBLEMS[field]}</p>}
          </div>
        );
      })}
      <p>The agent may use these on <strong>{origin}</strong> until the browser session ends. It sees tokens only.</p>
      {failure && <p role="alert" className="setting-error">{failure}</p>}
      <button type="submit" className="button button-dark">Add card <ArrowSlot /></button>
      <button type="button" className="button button-outline" onClick={onClose}>Discard <Glyph name="stop" /></button>
    </form>
  );
}
