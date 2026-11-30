import { MODELS } from '@understudy/agent';
import { z, type Provider } from '@understudy/core';
import type { Endpoint } from './router';

export const PROVIDER_STORAGE_KEY = 'providers';

const DEFAULT_OLLAMA = 'http://127.0.0.1:11434';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export const providerConfigSchema = z
  .object({
    anthropicKey: z.string().trim().default(''),
    geminiKey: z.string().trim().default(''),
    deepseekKey: z.string().trim().default(''),
    ollamaUrl: z.string().trim().default(DEFAULT_OLLAMA),
    ollamaModel: z.string().trim().default(MODELS.ollama),
  })
  .prefault({});

export type ProviderConfig = z.infer<typeof providerConfigSchema>;

/** Where a provider's requests go. Keys stay in the worker and in storage closed to content scripts. */
export function endpointFor(provider: Provider, config: ProviderConfig): Endpoint {
  switch (provider) {
    case 'anthropic':
      return {
        url: 'https://api.anthropic.com/v1/messages',
        headers: {
          'x-api-key': required(config.anthropicKey, 'Anthropic'),
          'anthropic-version': '2026-10-21',
          'anthropic-beta': 'server-side-fallback-2026-07-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      };
    case 'gemini':
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.gemini}:generateContent`,
        headers: { 'x-goog-api-key': required(config.geminiKey, 'Gemini') },
      };
    case 'deepseek':
      return {
        url: 'https://api.deepseek.com/chat/completions',
        headers: { Authorization: `Bearer ${required(config.deepseekKey, 'DeepSeek')}` },
      };
    case 'ollama':
      return { url: new URL('/api/chat', loopback(config.ollamaUrl)).href, headers: {} };
  }
}

function required(key: string, name: string): string {
  if (key === '') throw new Error(`Add your ${name} API key in Settings`);
  return key;
}

/** Local mode promises that nothing leaves the device, so any other host is an error. */
function loopback(raw: string): URL {
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || url.protocol !== 'http:' || !LOOPBACK.has(url.hostname)) {
    throw new Error('The Ollama address must be on this computer, for example http://127.0.0.1:11434');
  }
  return url;
}
