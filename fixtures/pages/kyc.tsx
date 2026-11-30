import { useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';

const FIELDS = [
  { key: 'aadhaar', label: 'Aadhaar number', props: {} },
  { key: 'pan', label: 'Permanent account number', props: {} },
  { key: 'card', label: 'Card number', props: { autoComplete: 'cc-number' } },
  { key: 'cvv', label: 'Security code', props: { autoComplete: 'cc-csc' } },
] as const;

type Values = Record<string, string>;

function KycForm() {
  const [values, setValues] = useState<Values>({ password: 'Tr0ub4dor & three' });
  const [isShown, setShown] = useState(false);
  const [isSent, setSent] = useState(false);
  const bind = (key: string) => ({
    id: key,
    value: values[key] ?? '',
    onChange: (e: ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [key]: e.target.value })),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setSent(true);
      }}
    >
      {FIELDS.map(({ key, label, props }) => (
        <label key={key}>
          {label}
          <input {...bind(key)} {...props} />
        </label>
      ))}
      <label>
        Password
        <input {...bind('password')} type={isShown ? 'text' : 'password'} />
      </label>
      <button type="button" id="toggle" onClick={() => setShown(!isShown)}>
        Show password
      </button>
      <button type="submit">Submit</button>
      <output id="mirror">{JSON.stringify(values)}</output>
      <p id="sent">{isSent ? 'Form received' : ''}</p>
    </form>
  );
}

createRoot(document.getElementById('app')!).render(<KycForm />);

customElements.define(
  'open-card',
  class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: 'open' }).innerHTML = '<p>PAN AAAPL1234C</p>';
    }
  },
);

customElements.define(
  'closed-card',
  class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: 'closed' }).innerHTML = '<p>Card 5555 5555 5555 4444</p>';
    }
  },
);
