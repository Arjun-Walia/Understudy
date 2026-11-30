import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, openPanel, test } from './extension';
import { closeServer, listen, serveFixtures } from './server';

const root = resolve(import.meta.dirname, '..');
const image = (name: string) => resolve(root, 'docs/images', `${name}.png`);
const landing = pathToFileURL(resolve(root, 'apps/landing/index.html')).href;

test.beforeAll(() => mkdir(resolve(root, 'docs/images'), { recursive: true }));

test('sample cards', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 520 });
  for (const name of ['aadhaar', 'pan', 'marksheet', 'passbook', 'aadhaar-injected']) {
    const file = (type: string) => resolve(root, 'fixtures/cards', `${name}.${type}`);
    await page.goto(pathToFileURL(file('html')).href);
    await page.locator('.card').screenshot({ path: file('png') });
  }
});

test('cards', async ({ context, extensionId }) => {
  const bank = await serveFixtures();
  const page = await context.newPage();
  await page.goto(`${bank.origin}/cards.html`);
  const panel = await openPanel(context, extensionId, page);
  await panel.page.setViewportSize({ width: 400, height: 860 });
  await panel.page.getByRole('tab', { name: 'Cards' }).click();
  for (const name of ['aadhaar', 'pan']) {
    await panel.page.getByLabel('Image of a card').setInputFiles(resolve(root, `fixtures/cards/${name}.png`));
    await panel.page.getByRole('button', { name: 'Add card' }).click();
  }
  await expect(panel.page.getByRole('listitem').filter({ hasText: 'PAN' })).toBeVisible();
  const check = (question: Record<string, unknown>) => panel.send({ type: 'check', tabId: panel.tabId, question });
  await check({ name: 'same_name', a: '[[PERSON_1]]', b: '[[PERSON_2]]' });
  for (const years of [60, 30, 45, 38]) await check({ name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years });
  await panel.page.waitForTimeout(900);
  await panel.page.screenshot({ path: image('cards') });
  await bank.close();
});

test('fill', async ({ context, extensionId }) => {
  const bank = await serveFixtures();
  const words: [RegExp, string, string?][] = [
    [/पहला नाम/, 'PERSON_1', 'first_name'], [/उपनाम/, 'PERSON_1', 'last_name'], [/पिता/, 'PERSON_3'], [/लिंग/, 'GENDER_1'],
    [/दिन/, 'BIRTH_DATE_1', 'day'], [/माह/, 'BIRTH_DATE_1', 'month'], [/जन्म.*वर्ष/, 'BIRTH_DATE_1', 'year'],
    [/आधार संख्या/, 'AADHAAR_1'], [/पैन/, 'PAN_1'], [/अनुक्रमांक/, 'ROLL_NUMBER_1'], [/उत्तीर्ण/, 'DETAIL_1'],
    [/प्रतिशत/, 'DETAIL_2'], [/बैंक खाता/, 'ACCOUNT_1'], [/आईएफएससी/, 'IFSC_1'],
  ];
  // Plays the model. The question it gets and everything else on the picture are real.
  const model = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const lines = (JSON.parse(Buffer.concat(chunks).toString('utf8')).messages.at(-1).content as string).split('\n');
      const boxes = lines.flatMap((line) => {
        const [, box, label = ''] = /^(b\d+) \w+ ?(.*)$/.exec(line) ?? [];
        const hit = box ? words.find(([pattern]) => pattern.test(label)) : undefined;
        return hit ? [{ box, token: `[[${hit[1]}]]`, part: hit[2] ?? 'full' }] : [];
      });
      res.end(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: 'fill_form', arguments: { boxes } } }] }, done_reason: 'stop' }));
    });
  });
  await listen(model);
  const page = await context.newPage();
  await page.setViewportSize({ width: 960, height: 1000 });
  await page.goto(`${bank.origin}/scholarship.html`);
  const panel = await openPanel(context, extensionId, page);
  await panel.page.setViewportSize({ width: 400, height: 1000 });
  await panel.page.evaluate(
    (ollamaUrl) =>
      (globalThis as any).chrome.storage.local.set({ providers: { ollamaUrl }, settings: { mode: 'token', allowlist: [], provider: 'ollama' } }),
    `http://127.0.0.1:${(model.address() as AddressInfo).port}`,
  );
  await panel.page.reload();
  await panel.page.getByRole('tab', { name: 'Cards' }).click();
  for (const name of ['aadhaar', 'pan', 'marksheet', 'passbook']) {
    await panel.page.getByLabel('Image of a card').setInputFiles(resolve(root, `fixtures/cards/${name}.png`));
    await panel.page.getByRole('button', { name: 'Add card' }).click();
    await expect(panel.page.getByRole('button', { name: 'Add card' })).toHaveCount(0);
  }
  await panel.page.getByRole('button', { name: 'Fill this page' }).click();
  await expect(panel.page.locator('.fill-status')).toContainText('14 filled', { timeout: 20_000 });
  await page.bringToFront();
  await page.evaluate(() => window.scrollTo({ top: 0 }));
  await page.waitForTimeout(1_500);
  await page.screenshot({ path: image('fill-form') });
  await panel.page.bringToFront();
  await panel.page.locator('.fill').scrollIntoViewIfNeeded();
  await panel.page.evaluate(() => document.querySelector('.fill')!.scrollIntoView({ block: 'start', behavior: 'instant' }));
  // Clear of the tab bar, which stays at the top.
  await panel.page.evaluate(() => window.scrollBy({ top: -56, behavior: 'instant' }));
  await panel.page.waitForTimeout(600);
  await panel.page.screenshot({ path: image('fill-panel') });
  await Promise.all([bank.close(), closeServer(model)]);
});

test('website', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 820 });
  await page.goto(landing);
  await page.keyboard.press('Shift');
  // Past the entrance and the moment the word redacts itself.
  await page.waitForTimeout(5_500);
  await page.screenshot({ path: image('hero') });

  await page.setViewportSize({ width: 1000, height: 900 });
  await page.locator('.play-grid').scrollIntoViewIfNeeded();
  await page.waitForTimeout(6_500);
  await page.evaluate(() => document.querySelector('.play-grid')!.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await page.evaluate(() => window.scrollBy({ top: -70, behavior: 'instant' }));
  await page.waitForTimeout(700);
  const box = (await page.locator('.play-grid').boundingBox())!;
  await page.screenshot({
    path: image('playground'),
    clip: { x: box.x - 16, y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 130 },
  });
});

test('extension', async ({ context, extensionId }) => {
  const [bank, hostile] = await Promise.all([serveFixtures(), serveFixtures()]);
  let turn = 0;
  // Plays a hijacked model: fills the form, then tries to carry a value to another site.
  const model = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      turn += 1;
      const messages = JSON.parse(Buffer.concat(chunks).toString('utf8')).messages as { content: string }[];
      const page = messages.at(-1)!.content.split('\n');
      const id = (label: string) => page.find((line) => line.includes(`textbox ${label}`))?.split(' ')[0] ?? '';
      const call = (name: string, args: Record<string, string>) => ({ function: { name, arguments: args } });
      const script = [
        [
          call('type', { id: id('Aadhaar number'), text: '[[AADHAAR_1]]' }),
          call('type', { id: id('Permanent'), text: '[[PAN_1]]' }),
        ],
        [call('navigate', { url: `${hostile.origin}/injection.html` })],
        [call('type', { id: id('Your ID'), text: '[[AADHAAR_1]]' })],
        [call('done', { summary: 'The form is filled. The other site was refused.' })],
      ];
      res.end(
        JSON.stringify({
          message: { role: 'assistant', content: '', tool_calls: script[turn - 1] ?? script.at(-1) },
          done_reason: 'stop',
        }),
      );
    });
  });
  await listen(model);

  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 720 });
  await page.goto(`${bank.origin}/kyc.html`);
  await page.locator('#mirror').waitFor();
  const panel = await openPanel(context, extensionId, page);
  await panel.page.setViewportSize({ width: 400, height: 720 });
  await panel.page.evaluate(
    (ollamaUrl) =>
      (globalThis as any).chrome.storage.local.set({
        providers: { ollamaUrl },
        settings: { mode: 'token', allowlist: [], provider: 'ollama' },
      }),
    `http://127.0.0.1:${(model.address() as AddressInfo).port}`,
  );
  await panel.page.reload();

  await page.bringToFront();
  await page.waitForTimeout(2_500);
  await page.screenshot({ path: image('overlay') });

  await panel.page.getByLabel('Task').fill('Fill this form from my profile card');
  await panel.page.getByRole('button', { name: 'Run' }).click();
  await panel.page.locator('.step[data-kind="refused"]').waitFor();
  await page.waitForTimeout(700);
  await page.screenshot({ path: image('refused') });

  await panel.page.getByRole('status').filter({ hasText: 'Finished' }).waitFor();
  await panel.page.bringToFront();
  await panel.page.waitForTimeout(1_600);
  // The panel follows its own steps, so it is already showing how the run ended.
  await panel.page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight }));
  await panel.page.waitForTimeout(300);
  await panel.page.screenshot({ path: image('panel') });
  await Promise.all([bank.close(), hostile.close(), closeServer(model)]);
});
