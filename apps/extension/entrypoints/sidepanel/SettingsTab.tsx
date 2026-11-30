import { PROVIDERS, type Provider } from '@understudy/core';
import { useEffect, useState, type FormEvent } from 'react';
import { PROVIDER_STORAGE_KEY, providerConfigSchema, type ProviderConfig } from '../../src/providers';
import { Glyph } from './glyphs';
import { useUnderstudy } from './store';

const PROVIDER_NAMES: Record<Provider, string> = {
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
  ollama: 'Ollama, on this computer',
};

interface FieldSpec {
  key: keyof ProviderConfig;
  label: string;
  type: 'password' | 'text';
}

const PROVIDER_FIELDS: Record<Provider, FieldSpec[]> = {
  anthropic: [{ key: 'anthropicKey', label: 'Anthropic API key', type: 'password' }],
  gemini: [{ key: 'geminiKey', label: 'Gemini API key', type: 'password' }],
  deepseek: [{ key: 'deepseekKey', label: 'DeepSeek API key', type: 'password' }],
  ollama: [
    { key: 'ollamaUrl', label: 'Address', type: 'text' },
    { key: 'ollamaModel', label: 'Model', type: 'text' },
  ],
};

export function SettingsTab() {
  return (
    <div className="settings">
      <ProviderSettings />
      <Allowlist />
    </div>
  );
}

function ProviderSettings() {
  const provider = useUnderstudy((state) => state.settings.provider);
  const updateSettings = useUnderstudy((state) => state.updateSettings);
  const [config, setConfig] = useState<ProviderConfig | null>(null);

  useEffect(() => {
    void chrome.storage.local
      .get(PROVIDER_STORAGE_KEY)
      .then((stored) => setConfig(providerConfigSchema.parse(stored[PROVIDER_STORAGE_KEY])));
  }, []);

  const change = (key: keyof ProviderConfig, value: string): void => {
    if (!config) return;
    const next = { ...config, [key]: value };
    setConfig(next);
    void chrome.storage.local.set({ [PROVIDER_STORAGE_KEY]: next });
  };

  return (
    <section className="settings-section stack">
      <h2 className="display section-title">Model</h2>
      <label className="stack label">
        Provider
        <select
          value={provider}
          onChange={(e) => void updateSettings({ provider: e.target.value as Provider })}
          className="field"
        >
          {PROVIDERS.map((name) => (
            <option key={name} value={name}>
              {PROVIDER_NAMES[name]}
            </option>
          ))}
        </select>
      </label>
      {config &&
        PROVIDER_FIELDS[provider].map(({ key, label, type }) => (
          <label key={key} className="stack label">
            {label}
            <input
              type={type}
              autoComplete="off"
              spellCheck={false}
              value={config[key]}
              onChange={(e) => change(key, e.target.value)}
              className="field"
            />
          </label>
        ))}
      {provider === 'ollama' && <p className="local-note"><Glyph name="check" /> Model requests go to Ollama on this computer.</p>}
    </section>
  );
}

function Allowlist() {
  const allowlist = useUnderstudy((state) => state.settings.allowlist);
  const updateSettings = useUnderstudy((state) => state.updateSettings);
  const [entry, setEntry] = useState('');
  const [error, setError] = useState('');

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    try {
      await updateSettings({ allowlist: [...allowlist, entry] });
      setEntry('');
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'That address could not be added');
    }
  };

  return (
    <section className="settings-section stack">
      <h2 className="display section-title">Allowed sites</h2>
      <form onSubmit={(e) => void add(e)} className="stack">
        <label className="stack label">
          Site origin
          <input
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            placeholder="https://bank.example"
            className="field"
          />
        </label>
        <p className="supporting">Any stored value may be entered on these sites. Leave this list empty to restrict values to their original site.</p>
        {error && (
          <p role="alert" className="setting-error">
            {error}
          </p>
        )}
        <button type="submit" disabled={entry.trim() === ''} className="button button-dark">
          Allow site <Glyph name="arrow" />
        </button>
      </form>
      <ul className="allowlist">
        {allowlist.map((origin) => (
          <li key={origin}>
            {origin}
            <button
              type="button"
              aria-label={`Remove ${origin}`}
              onClick={() => void updateSettings({ allowlist: allowlist.filter((o) => o !== origin) })}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
