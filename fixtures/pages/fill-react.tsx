import { useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';

type Values = Record<string, string>;

/** Controlled inputs: a value that React was not told about is gone at the next render. */
function Registration() {
  const [values, setValues] = useState<Values>({});
  const set = (key: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues((all) => ({ ...all, [key]: e.target.value }));
  const bind = (key: string) => ({ id: key, value: values[key] ?? '', onChange: set(key) });

  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <label>Full name <input {...bind('name')} /></label>
      <label>Date of birth <input type="date" {...bind('born')} /></label>
      <label>
        Gender
        <select {...bind('gender')}>
          <option value="">Select</option>
          <option value="M">Male</option>
          <option value="F">Female</option>
        </select>
      </label>
      <fieldset>
        <legend>Sex as in Aadhaar</legend>
        {['Male', 'Female'].map((text) => (
          <label key={text}>
            <input type="radio" name="sex" value={text} checked={values.sex === text} onChange={set('sex')} /> {text}
          </label>
        ))}
      </fieldset>
      <label>Aadhaar number <input {...bind('aadhaar')} /></label>
      <output id="state">{JSON.stringify(values)}</output>
    </form>
  );
}

createRoot(document.getElementById('app')!).render(<Registration />);
