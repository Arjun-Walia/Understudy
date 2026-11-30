import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(import.meta.dirname, '..');
const iconDirectory = resolve(root, 'apps/extension/public/icon');
const landingAssets = resolve(root, 'apps/landing/assets');
await mkdir(iconDirectory, { recursive: true });
await mkdir(landingAssets, { recursive: true });

const mark = await readFile(resolve(root, 'apps/landing/brand/mark.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const icon = await browser.newPage({ deviceScaleFactor: 1 });
  await icon.setContent(`<style>
    body { margin: 0; width: 100vw; height: 100vh; display: grid; place-items: center; }
    svg { width: 95vw; height: 95vh; }
  </style>${mark}`);
  for (const size of [16, 32, 48, 128]) {
    await icon.setViewportSize({ width: size, height: size });
    await icon.screenshot({ path: resolve(iconDirectory, `${size}.png`), omitBackground: true });
  }
  const social = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await social.goto(pathToFileURL(resolve(import.meta.dirname, 'source/social.html')).href);
  await social.evaluate(() => document.fonts.ready);
  await social.screenshot({ path: resolve(landingAssets, 'social.png') });
} finally {
  await browser.close();
}

if (process.argv.includes('--panel')) {
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(resolve(temp, 'understudy-assets-'));
  const extensionPath = resolve(root, 'apps/extension/.output/chrome-mv3');
  try {
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      viewport: { width: 400, height: 660 },
      reducedMotion: 'reduce',
      args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
    });
    try {
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
      const panel = await context.newPage();
      await panel.goto(new URL('sidepanel.html', worker.url()).href);
      await panel.getByLabel('Task').fill('Fill this sample verification form from my profile card.');
      await panel.evaluate(() => document.fonts.ready);
      await panel.screenshot({ path: resolve(landingAssets, 'side-panel.png') });
    } finally {
      await context.close();
    }
  } finally {
    if (dirname(profile) === temp) {
      await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
