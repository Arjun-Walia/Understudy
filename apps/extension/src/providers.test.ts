import { describe, expect, it } from 'vitest';
import { endpointFor, providerConfigSchema } from './providers';

const config = providerConfigSchema.parse({ anthropicKey: 'a-key', geminiKey: 'g-key', deepseekKey: 'd-key' });

describe('endpointFor', () => {
  it.each([
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'x-api-key', 'a-key'],
    ['gemini', /^https:\/\/generativelanguage\.googleapis\.com\//, 'x-goog-api-key', 'g-key'],
    ['deepseek', 'https://api.deepseek.com/chat/completions', 'Authorization', 'Bearer d-key'],
  ] as const)('%s sends the key in a header, never in the address', (provider, url, header, key) => {
    const endpoint = endpointFor(provider, config);
    expect(endpoint.url).toMatch(url);
    expect(endpoint.url).not.toContain(key);
    expect(endpoint.headers[header]).toBe(key);
  });

  it.each(['anthropic', 'gemini', 'deepseek'] as const)('asks for a missing %s key', (provider) => {
    expect(() => endpointFor(provider, providerConfigSchema.parse(undefined))).toThrow(/API key/);
  });

  it('uses the local Ollama by default', () => {
    expect(endpointFor('ollama', config)).toEqual({ url: 'http://127.0.0.1:11434/api/chat', headers: {} });
  });

  it.each(['http://localhost:9999', 'http://[::1]:11434'])('accepts loopback address %s', (ollamaUrl) => {
    expect(endpointFor('ollama', { ...config, ollamaUrl }).url).toBe(`${ollamaUrl}/api/chat`);
  });

  it.each([
    'http://evil.test',
    'http://127.0.0.1.evil.test',
    'http://127.0.0.1@evil.test',
    'http://10.0.0.5:11434',
    'https://127.0.0.1',
    'file:///etc',
    'nonsense',
    '',
  ])('refuses %j, because local mode must stay on this computer', (ollamaUrl) => {
    expect(() => endpointFor('ollama', { ...config, ollamaUrl })).toThrow(/this computer/);
  });
});
