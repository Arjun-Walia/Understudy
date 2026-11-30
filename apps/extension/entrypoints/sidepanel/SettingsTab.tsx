import { PROVIDERS, type Provider } from '@understudy/core';
import { useEffect, useState, type FormEvent } from 'react';
import { PROVIDER_STORAGE_KEY, providerConfigSchema, type ProviderConfig } from '../../src/providers';
import { useUnderstudy } from './store';

const PROVIDER_NAMES: Record<Provider, string> = {
  anthropic: 'Anthropic',
  gemini: 'Gemini',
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
  ollama: [
    { key: 'ollamaUrl', label: 'Address', type: 'text' },
    { key: 'ollamaModel', label: 'Model', type: 'text' },
  ],
};

export function SettingsTab() {
  return (
    <div className="flex flex-col gap-8">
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
    <section className="flex flex-col gap-4">
      <label className="flex flex-col gap-2 text-sm font-medium text-white">
        Model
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
          <label key={key} className="flex flex-col gap-2 text-sm font-medium text-white">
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
    <section className="flex flex-col gap-4">
      <form onSubmit={(e) => void add(e)} className="flex flex-col gap-2">
        <label className="flex flex-col gap-2 text-sm font-medium text-white">
          Allowed sites
          <input
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            placeholder="https://bank.example"
            className="field"
          />
        </label>
        <p className="text-sm">Any stored value may be entered on these sites. Leave empty to keep values on the site they came from.</p>
        {error && (
          <p role="alert" className="text-sm text-lime">
            {error}
          </p>
        )}
        <button type="submit" disabled={entry.trim() === ''} className="button-quiet self-start">
          Allow site
        </button>
      </form>
      <ul className="flex flex-col gap-2">
        {allowlist.map((origin) => (
          <li key={origin} className="flex items-center justify-between gap-4 text-sm text-white">
            {origin}
            <button
              className="text-gray underline hover:text-lime"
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
