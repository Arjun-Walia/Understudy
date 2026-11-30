import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from './extension';
import { closeServer, listen } from './server';

const landing = pathToFileURL(resolve(import.meta.dirname, '../apps/landing/index.html')).href;

test('public install guide links to a prebuilt download and explains unpacked installation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(landing);
  await page.getByRole('link', { name: 'Install Understudy', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Install Understudy', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download extension ZIP', exact: true }))
    .toHaveAttribute('href', 'downloads/understudy-chromium.zip');
  await expect(page.getByText('Load unpacked', { exact: true })).toBeVisible();
});

test('public install control stays put when the pointer moves nearby', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(landing);
  await page.keyboard.press('Shift');
  await expect(page.locator('.intro')).toHaveCount(0);
  const section = page.locator('#install');
  const link = section.locator('.install-action .pill');
  await section.scrollIntoViewIfNeeded();
  const bounds = (await section.boundingBox())!;
  await page.mouse.move(bounds.x + 90, bounds.y + bounds.height / 2);
  const left = (await link.boundingBox())!.x;
  await page.mouse.move(bounds.x + bounds.width - 90, bounds.y + bounds.height / 2);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(link).toHaveCSS('transform', 'none');
  expect((await link.boundingBox())!.x).toBe(left);
});

test('public site plays its entrance and drifts on scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(landing);
  await expect(page.getByRole('heading', { name: 'Agents act. Secrets stay.' })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => [...document.fonts].some((font) =>
    font.family === 'League Gothic' && font.status === 'loaded',
  ))).toBe(true);
  await page.keyboard.press('Shift');
  await expect(page.locator('.hero-word').first()).toHaveCSS('animation-name', 'headline-rise');

  const firstLine = page.locator('.hero-line').first();
  const initialLeft = (await firstLine.boundingBox())!.x;
  await page.evaluate(() => window.scrollTo({ top: 310, behavior: 'instant' }));
  await expect.poll(async () => (await firstLine.boundingBox())!.x).toBeGreaterThan(initialLeft + 12);

  await page.locator('.feature-scan').focus();
  await expect(page.locator('.feature-scan')).toBeFocused();
  await expect.poll(() => page.locator('.feature-scan .feature-description').evaluate(
    (element) => getComputedStyle(element).opacity,
  )).toBe('1');

});

test('public site disables scroll motion with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(landing);
  const line = page.locator('.hero-line').first();
  await page.evaluate(() => window.scrollTo({ top: 310, behavior: 'instant' }));
  expect(await line.evaluate((element) => getComputedStyle(element).transform)).toBe('none');
});

test('public assets are available and the landing page fits a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(landing);
  await expect(page.getByRole('heading', { name: 'Agents act. Secrets stay.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Try it on this page' })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBe(320);
  const cropped = await page.locator('.hero-line > *').evaluateAll((parts) =>
    parts.some((part) => {
      const { left, right } = part.getBoundingClientRect();
      return left < 0 || right > window.innerWidth;
    }),
  );
  expect(cropped).toBe(false);

  await page.keyboard.press('Shift');
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  const navigation = page.getByRole('dialog');
  await expect(navigation.getByRole('link', { name: 'Fill a form' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(menu).toBeFocused();
  await expect(page.getByText('The full page benchmark is pending.')).toBeVisible();
  await page.getByRole('link', { name: 'Privacy', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible();

  const sharePath = resolve(import.meta.dirname, '../apps/landing/assets/social.png');
  const share = await readFile(sharePath);
  expect([share.readUInt32BE(16), share.readUInt32BE(20)]).toEqual([1200, 630]);
});

test('public install icons use the supplied mark at Chrome sizes', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const icons = await page.evaluate(() => (globalThis as unknown as {
    chrome: { runtime: { getManifest(): { icons: Record<string, string> } } };
  }).chrome.runtime.getManifest().icons);
  for (const size of [16, 32, 48, 128]) {
    expect(icons[String(size)]).toBe(`icon/${size}.png`);
    const response = await page.goto(`chrome-extension://${extensionId}/${icons[String(size)]}`);
    const image = await response!.body();
    expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([size, size]);
  }
});

test('public panel keeps its tab views mounted and supports arrow-key navigation', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 320, height: 500 });
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const agent = page.getByRole('tab', { name: 'Agent' });
  await agent.focus();
  await page.getByLabel('Task').fill('Check the form');
  await page.keyboard.press('Shift+Tab');
  await expect(agent).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Cards' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const ledger = page.getByRole('tab', { name: 'Ledger' });
  await expect(ledger).toBeFocused();
  await expect(ledger).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Ledger' })).toBeVisible();
  await expect(page.locator('[role="tabpanel"]')).toHaveCount(5);
  await page.keyboard.press('Home');
  await expect(page.getByLabel('Task')).toHaveValue('Check the form');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('public panel lets users enter a masked DeepSeek key and retains the provider', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  const settings = page.getByRole('tab', { name: 'Settings' });
  await settings.click();
  await page.getByLabel('Provider').selectOption('deepseek');
  const key = page.getByLabel('DeepSeek API key');
  await expect(key).toHaveAttribute('type', 'password');
  await key.fill('fixture-key');
  await page.reload();
  await settings.click();
  await expect(key).toHaveValue('fixture-key');
});

test('public site works under its deployed security headers, which forbid every outgoing connection', async ({ page }) => {
  const root = resolve(import.meta.dirname, '..');
  const { headers } = JSON.parse(await readFile(resolve(root, 'vercel.json'), 'utf8')) as {
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
  const deployed = headers.find(({ source }) => source === '/(.*)')!.headers;
  const types: Record<string, string> = {
    html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2',
  };
  const server = createServer((req, res) => {
    const name = new URL(req.url ?? '/', 'http://x').pathname.slice(1) || 'index.html';
    if (!/^[\w/-]+\.\w+$/.test(name)) return void res.writeHead(404).end();
    readFile(resolve(root, 'apps/landing', name)).then(
      (body) => {
        for (const { key, value } of deployed) res.setHeader(key, value);
        res.setHeader('content-type', types[name.split('.').pop()!] ?? 'application/octet-stream');
        res.end(body);
      },
      () => res.writeHead(404).end(),
    );
  });
  await listen(server);
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const problems: string[] = [];
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  page.on('pageerror', (error) => problems.push(String(error)));
  for (const path of ['privacy.html', 'install.html', 'index.html']) {
    await page.goto(`${origin}/${path}`);
    await page.keyboard.press('Shift');
  }
  await page.locator('#play-input').fill('Aadhaar 2341 2341 2346');
  await expect(page.locator('#play-output')).toHaveText('Aadhaar [[AADHAAR_1]]');
  expect(problems).toEqual([]);
  const isBlocked = await page.evaluate(() => fetch('/index.html').then(() => false, () => true));
  expect(isBlocked).toBe(true);
  await closeServer(server);
});
