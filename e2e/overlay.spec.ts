import type { Page } from '@playwright/test';
import { expect, openPanel, test, type Panel } from './extension';
import { serveFixtures, type FixtureServer } from './server';

// The overlay lives in a closed shadow root that no page script, and no test, can read. So these tests
// look at what a person would see: the pixels.

let server: FixtureServer;
let other: FixtureServer;
test.beforeAll(async () => {
  [server, other] = await Promise.all([serveFixtures(), serveFixtures()]);
});
test.afterAll(() => Promise.all([server.close(), other.close()]));

type Rgb = [number, number, number];
const ALARM: Rgb = [179, 0, 27];
const LIME: Rgb = [234, 255, 114];

/** Share of sampled pixels in a region that have this colour. */
async function share(page: Page, colour: Rgb, clip: { x: number; y: number; width: number; height: number }) {
  const png = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(
    async ([data, [r, g, b]]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
      let hits = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        const distance = Math.abs(pixels[i]! - r) + Math.abs(pixels[i + 1]! - g) + Math.abs(pixels[i + 2]! - b);
        if (distance < 24) hits++;
      }
      return hits / (pixels.length / 4);
    },
    [png, colour] as const,
  );
}

const edge = (page: Page) => {
  const { width, height } = page.viewportSize()!;
  return { x: 0, y: Math.round(height / 2) - 40, width: Math.min(8, width), height: 80 };
};

async function open(context: Parameters<typeof openPanel>[0], extensionId: string) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto(`${server.origin}/kyc.html`);
  await page.locator('#mirror').waitFor();
  const panel = await openPanel(context, extensionId, page);
  await page.bringToFront();
  return { page, panel };
}

const idOf = async (panel: Panel, label: string) =>
  (await panel.observe()).elements.find((e) => e.label.includes(label))!.id;

test.describe('overlay', () => {
  test('comes back after the tab navigates', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await expect(page.locator('understudy-overlay')).toHaveCount(1);
    await panel.act({ type: 'navigate', url: `${other.origin}/blank.html` });
    await page.waitForURL(/blank/);
    await expect(page.locator('understudy-overlay')).toHaveCount(1);
  });

  test('ignores navigation updates from a tab the panel is not observing', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const unrelated = await context.newPage();
    await unrelated.goto(`${other.origin}/blank.html`);
    await panel.send({ type: 'overlay', on: false, tabId: panel.tabId });
    await expect(page.locator('understudy-overlay')).toHaveCount(0);
    await unrelated.reload();
    await panel.observe();
    await expect(page.locator('understudy-overlay')).toHaveCount(0);
  });

  test('frames the page in red when a value is refused', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await panel.observe();
    await panel.act({ type: 'navigate', url: `${other.origin}/blank.html` });
    await expect(page.locator('understudy-overlay')).toHaveCount(1);
    const id = await idOf(panel, 'Your ID');
    expect(await share(page, ALARM, edge(page))).toBe(0);
    expect(await panel.act({ type: 'type', id, text: '[[AADHAAR_1]]' })).toMatchObject({ reason: 'origin_mismatch' });
    await expect.poll(() => share(page, ALARM, edge(page)), { intervals: [100] }).toBeGreaterThan(0.9);
    await expect(page.getByLabel('Your ID')).toHaveValue('');
    // It is a moment, not a mode: the frame leaves on its own.
    await expect.poll(() => share(page, ALARM, edge(page)), { timeout: 8_000 }).toBe(0);
  });

  test('flashes lime on the field when a value is entered', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const id = await idOf(panel, 'Permanent');
    const box = (await page.locator('input#pan').boundingBox())!;
    const around = { x: box.x, y: box.y, width: box.width, height: box.height };
    const acting = panel.act({ type: 'type', id, text: '[[PAN_1]]' });
    await expect.poll(() => share(page, LIME, around), { intervals: [40] }).toBeGreaterThan(0.25);
    expect(await acting).toEqual({ ok: true });
  });

  test('shows nothing when the panel is closed', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const id = await idOf(panel, 'Permanent');
    await panel.send({ type: 'overlay', on: false, tabId: panel.tabId });
    await panel.act({ type: 'type', id, text: '[[PAN_1]]' });
    await page.waitForTimeout(300);
    await expect(page.locator('understudy-overlay')).toHaveCount(0);
  });

  test('stays still when the visitor asks for reduced motion, but still says what happened', async ({
    context,
    extensionId,
  }) => {
    const { page, panel } = await open(context, extensionId);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await panel.observe();
    await panel.act({ type: 'navigate', url: `${other.origin}/blank.html` });
    await expect(page.locator('understudy-overlay')).toHaveCount(1);
    const id = await idOf(panel, 'Your ID');
    await panel.act({ type: 'type', id, text: '[[AADHAAR_1]]' });
    await expect.poll(() => share(page, ALARM, edge(page)), { intervals: [100] }).toBeGreaterThan(0.9);
  });
});
