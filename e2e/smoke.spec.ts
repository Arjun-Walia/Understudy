import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test } from './extension';

test.describe('smoke', () => {
  test('service worker starts from the extension origin', async ({ context, extensionId }) => {
    const urls = context.serviceWorkers().map((w) => w.url());
    expect(urls).toEqual([expect.stringMatching(new RegExp(`^chrome-extension://${extensionId}/`))]);
  });

  test('side panel page loads', async ({ context, extensionId }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
    await expect(page.getByRole('heading', { name: 'Understudy' })).toBeVisible();
  });

  test('the card reader is inside the package', async ({ context, extensionId }) => {
    const page = await context.newPage();
    for (const file of ['worker.min.js', 'core.wasm.js']) {
      const res = await page.goto(`chrome-extension://${extensionId}/ocr/${file}`);
      expect(res?.ok()).toBe(true);
    }
  });

  test('manifest carries the planned permissions and CSP', async () => {
    const path = resolve(import.meta.dirname, '../apps/extension/.output/chrome-mv3/manifest.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    expect(manifest.manifest_version).toBe(3);
    expect([...manifest.permissions].sort()).toEqual(
      ['activeTab', 'scripting', 'sidePanel', 'storage', 'tabs'],
    );
    expect(manifest.host_permissions).toEqual(['<all_urls>']);
    expect(manifest.content_security_policy.extension_pages).toBe(
      "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'",
    );
  });
});
