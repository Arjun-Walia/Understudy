import { SECRETS } from '../fixtures/secrets';
import { expect, openPanel, test } from './extension';
import { serveFixtures } from './server';

const url = process.env.UNDERSTUDY_LIVE_OLLAMA_URL;

test('live Ollama fills a synthetic form from a token and records sanitized requests', async ({ context, extensionId }) => {
  test.skip(!url, 'Set UNDERSTUDY_LIVE_OLLAMA_URL to use an installed qwen3:8b model.');
  test.setTimeout(240_000);
  const server = await serveFixtures();
  try {
    const page = await context.newPage();
    await page.goto(`${server.origin}/kyc.html`);
    await page.locator('#mirror').waitFor();
    const panel = await openPanel(context, extensionId, page);
    await panel.page.evaluate((ollamaUrl) => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
      };
      return chrome.storage.local.set({
        providers: { ollamaUrl, ollamaModel: 'qwen3:8b' },
        settings: { mode: 'token', allowlist: [], provider: 'ollama' },
      });
    }, url);
    await panel.page.reload();
    await panel.page.getByLabel('Task').fill(
      'Enter the PAN from the profile near the top of this page in the Permanent account number field. Do not submit. Then finish.',
    );
    await panel.page.getByRole('button', { name: 'Run' }).click();
    await expect(panel.page.getByRole('status')).toHaveText('Finished', { timeout: 225_000 });
    await expect(page.getByLabel('Permanent account number')).toHaveValue('ABCPE1234F');
    await expect(page.locator('#sent')).toBeEmpty();
    const { payloads } = await panel.state();
    expect(payloads.length).toBeGreaterThanOrEqual(2);
    for (const { body } of payloads) {
      expect(body).toContain('[[PAN_1]]');
      const sent = body.replaceAll('234123412347', '');
      for (const secret of SECRETS['kyc.html']) expect(sent).not.toContain(secret);
    }
  } finally {
    await server.close();
  }
});
