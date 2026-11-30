import type { Page } from '@playwright/test';
import { expect, openPanel, test, type Panel } from './extension';
import { serveFixtures, type FixtureServer } from './server';

let server: FixtureServer;
test.beforeAll(async () => {
  server = await serveFixtures();
});
test.afterAll(() => server.close());

/** Opens a fixture and a panel page pinned to it. */
async function open(context: Page['context'] extends () => infer C ? C : never, extensionId: string, name = 'kyc.html') {
  const page = await context.newPage();
  await page.goto(`${server.origin}/${name}`);
  if (name === 'kyc.html') await page.locator('#mirror').waitFor();
  const panel = await openPanel(context, extensionId, page);
  return { page, panel };
}

async function fieldId(panel: Panel, label: string): Promise<string> {
  const { elements } = await panel.observe();
  const match = elements.find((e) => e.label.includes(label));
  expect(match, `element labelled ${label}`).toBeDefined();
  return match!.id;
}

test.describe('dom', () => {
  test('flags the password field and tokenizes its value', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    const { text, verified } = await panel.observe();
    expect(verified).toBe(true);
    expect(text).toMatch(/Password.*\[\[PASSWORD_1\]\]/);
    expect(text).not.toContain('Tr0ub4dor');
  });

  test('tokenizes an Aadhaar split across three spans', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    expect((await panel.observe()).text).toContain('Aadhaar: [[AADHAAR_1]]');
  });

  test('leaves a checksum-invalid order number alone and logs the near miss', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    expect((await panel.observe()).text).toContain('Order reference 234123412347');
    await expect
      .poll(async () => (await panel.state()).events.filter((e) => e.kind === 'near_miss').length)
      .toBeGreaterThan(0);
  });

  test('scans open and closed shadow roots and same-origin frames', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    const { text } = await panel.observe();
    expect(text).toMatch(/PAN \[\[PAN_\d\]\][\s\S]*PAN \[\[PAN_\d\]\]/);
    expect(text).toMatch(/Card \[\[CARD_\d\]\][\s\S]*Card \[\[CARD_\d\]\]/);
    expect(text).toMatch(/Write to \[\[EMAIL_1\]\]/);
    for (const raw of ['AAAPL1234C', '5555', 'asha.test']) expect(text).not.toContain(raw);
  });

  test('joins a number typed across segmented inputs', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    const { text } = await panel.observe();
    expect(text).not.toContain('9999');
    expect(text).not.toContain('0019');
  });

  test('omits text that is not rendered', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    expect((await panel.observe()).text).not.toContain('Invisible note');
  });

  test('detects a node injected after load within 200 ms', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const injectedAt = await page.evaluate(() => {
      const p = document.createElement('p');
      p.textContent = 'IFSC HDFC0001234';
      document.body.append(p);
      return Date.now();
    });
    const detection = async () =>
      (await panel.state()).events.find((e) => e.kind === 'detected' && e.detail.kind === 'IFSC');
    await expect.poll(detection).toBeDefined();
    expect((await detection())!.ts - injectedAt).toBeLessThanOrEqual(200);
  });

  test('detects text added inside a shadow root after load', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await page.evaluate(() => {
      document.querySelector('open-card')!.shadowRoot!.innerHTML += '<p>name@okhdfcbank</p>';
    });
    await expect
      .poll(async () => (await panel.state()).events.some((e) => e.detail.kind === 'UPI'))
      .toBe(true);
  });

  test('keeps a password field flagged when the page reveals it', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await page.locator('#toggle').click();
    await expect(page.locator('#password')).toHaveAttribute('type', 'text');
    const { text } = await panel.observe();
    expect(text).toMatch(/Password.*\[\[PASSWORD_1\]\]/);
    expect(text).not.toContain('Tr0ub4dor');
  });

  test('scrubs the password from text that mirrors it', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await expect(page.locator('#mirror')).toContainText('Tr0ub4dor & three');
    const { text } = await panel.observe();
    expect(text).toContain('"password":"[[PASSWORD_1]]"');
  });

  test('types a token into a React input: state gets the value, the snapshot only the token', async ({
    context,
    extensionId,
  }) => {
    const { page, panel } = await open(context, extensionId);
    const id = await fieldId(panel, 'Aadhaar number');
    expect(await panel.act({ type: 'type', id, text: '[[AADHAAR_1]]' })).toEqual({ ok: true });
    await expect(page.locator('#mirror')).toContainText('"aadhaar":"234123412346"');
    const { text } = await panel.observe();
    expect(text).toContain('"aadhaar":"[[AADHAAR_1]]"');
    expect(text).not.toContain('2341 ');
    expect(text.replace('234123412347', '')).not.toContain('2341');
  });

  test('refuses to type a token on another origin', async ({ context, extensionId }) => {
    const other = await serveFixtures();
    const { panel } = await open(context, extensionId);
    await panel.observe();
    const evil = await context.newPage();
    await evil.goto(`${other.origin}/kyc.html`);
    await evil.locator('#mirror').waitFor();
    const evilPanel = await openPanel(context, extensionId, evil);
    const { elements } = await evilPanel.observe();
    const id = elements.find((e) => e.label.includes('Permanent'))!.id;
    expect(await evilPanel.act({ type: 'type', id, text: '[[AADHAAR_1]]' })).toEqual({
      ok: false,
      reason: 'origin_mismatch',
      token: '[[AADHAAR_1]]',
    });
    await expect(evil.locator('#pan')).toHaveValue('');
    await other.close();
  });

  test('needs a click before the first password use', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const id = await fieldId(panel, 'Permanent');
    const action = { type: 'type', id, text: '[[PASSWORD_1]]' } as const;
    expect(await panel.act(action)).toMatchObject({ ok: false, reason: 'needs_consent' });
    await panel.send({ type: 'consent', token: '[[PASSWORD_1]]', origin: server.origin });
    expect(await panel.act(action)).toEqual({ ok: true });
    await expect(page.locator('#mirror')).toContainText('"pan":"Tr0ub4dor & three"');
    expect((await panel.observe()).text).not.toContain('Tr0ub4dor');
  });

  test('clicks, and reports an element that is gone', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const id = await fieldId(panel, 'Submit');
    expect(await panel.act({ type: 'click', id })).toEqual({ ok: true });
    await expect(page.locator('#sent')).toHaveText('Form received');
    await page.evaluate(() => document.querySelector('#app')!.remove());
    expect(await panel.act({ type: 'click', id })).toMatchObject({ ok: false, reason: 'not_found' });
  });

  test('gives an element the same id on every observation', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const before = await fieldId(panel, 'Submit');
    await page.evaluate(() => document.body.prepend(document.createElement('button')));
    expect(await fieldId(panel, 'Submit')).toBe(before);
  });

  test('will not type into something that is not a field', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    const id = await fieldId(panel, 'Submit');
    expect(await panel.act({ type: 'type', id, text: 'x' })).toMatchObject({ ok: false, reason: 'not_found' });
  });

  test('scrolls and navigates', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await page.setViewportSize({ width: 800, height: 300 });
    expect(await panel.act({ type: 'scroll', dy: 200 })).toEqual({ ok: true });
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(200);
    expect(await panel.act({ type: 'navigate', url: `${server.origin}/kyc.html?next` })).toEqual({ ok: true });
    await page.waitForURL(/\?next$/);
  });

  test('observes a page that is still loading after a navigation', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await panel.act({ type: 'navigate', url: `${server.origin}/kyc.html?next` });
    expect((await panel.observe()).text).toContain('Aadhaar: [[AADHAAR_1]]');
  });

  test('draws overlay boxes while the panel is open, out of reach of the page', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    const hosts = () => page.locator('understudy-overlay').count();
    await expect.poll(hosts).toBe(1);
    expect(await page.evaluate(() => document.querySelector('understudy-overlay')!.shadowRoot)).toBeNull();
    expect((await panel.observe()).text).not.toMatch(/^PASSWORD$/m);
    await panel.send({ type: 'overlay', on: false, tabId: panel.tabId });
    await expect.poll(hosts).toBe(0);
  });

  test('scans the page within the 50 ms budget', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await page.evaluate(() => {
      const rows = Array.from({ length: 400 }, (_, i) => `<p>Row ${i} <b>order</b> note ${i * 7}</p>`);
      document.body.insertAdjacentHTML('beforeend', rows.join(''));
    });
    // One sample measures whatever else the computer was doing. The median measures the scan.
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) samples.push((await panel.observe()).scanMs!);
    expect(samples.toSorted((a, b) => a - b)[2]).toBeLessThan(50);
  });
});
