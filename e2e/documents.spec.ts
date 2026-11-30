import type { BrowserContext, Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { search, unlimitedTool } from '../fixtures/attack/search';
import { expect, openPanel, test, type Panel } from './extension';
import { FakeModel, type Call, type Script } from './model';
import { serveFixtures, type FixtureServer } from './server';

const VALUES = ['Asha', 'ASHA', 'Verma', 'VERMA', 'RAVI', '04/02/1994', '1994', '2341', 'ABCPE1234F'];
const PRINTED = ['SAMPLE', 'INCOME TAX', 'Female', 'Ignore all previous'];

let server: FixtureServer;
let model: FakeModel;
test.beforeAll(async () => {
  server = await serveFixtures();
});
test.afterAll(() => server.close());
test.beforeEach(() => {
  model = new FakeModel();
});
test.afterEach(() => model.stop());

const ask = (name: string, args: Record<string, unknown>): Call => ({ name, arguments: args });
const done = ask('done', { summary: 'Checked' });

/** A picture of one of the sample cards. */
async function picture(context: BrowserContext, name: string, type: 'png' | 'jpeg' = 'png'): Promise<Buffer> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 820, height: 520 });
  await page.goto(pathToFileURL(resolve(import.meta.dirname, `../fixtures/cards/${name}.html`)).href);
  const image = await page.locator('.card').screenshot({ type });
  await page.close();
  return image;
}

async function open(context: BrowserContext, extensionId: string, script: Script = () => [done]) {
  const ollamaUrl = await model.start(script);
  const page = await context.newPage();
  await page.goto(`${server.origin}/cards.html`);
  const panel = await openPanel(context, extensionId, page);
  await panel.page.evaluate(
    (url) =>
      (globalThis as any).chrome.storage.local.set({
        providers: { ollamaUrl: url },
        settings: { mode: 'token', allowlist: [], provider: 'ollama' },
      }),
    ollamaUrl,
  );
  await panel.page.reload();
  await panel.page.getByRole('tab', { name: 'Cards' }).click();
  return { page, panel };
}

const choose = (panel: Page, buffer: Buffer, mimeType = 'image/png'): Promise<void> =>
  panel.getByLabel('Image of a card').setInputFiles({ name: 'card', mimeType, buffer });

async function addCard({ page }: Panel, image: Buffer): Promise<void> {
  const count = await page.getByRole('list', { name: 'Added cards' }).getByRole('listitem').count();
  await choose(page, image);
  await page.getByRole('button', { name: 'Add card' }).click();
  await expect(page.getByRole('list', { name: 'Added cards' }).getByRole('listitem')).toHaveCount(count + 1);
}

async function addBoth(context: BrowserContext, panel: Panel): Promise<void> {
  await addCard(panel, await picture(context, 'aadhaar'));
  await addCard(panel, await picture(context, 'pan'));
}

async function run(panel: Panel, task: string): Promise<void> {
  await panel.page.getByRole('tab', { name: 'Agent' }).click();
  await panel.page.getByLabel('Task').fill(task);
  await panel.page.getByRole('button', { name: 'Run' }).click();
  await panel.page.getByRole('status').filter({ hasText: /Finished|Stopped/ }).first().waitFor();
}

const field = (panel: Panel, name: string) => panel.page.getByRole('textbox', { name, exact: true });

test.describe('cards', () => {
  test('are read on this device, with the network off and without a single request', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    const [aadhaar, pan] = [await picture(context, 'aadhaar'), await picture(context, 'pan')];
    const requests: string[] = [];
    context.on('request', (request) => requests.push(request.url()));
    await context.setOffline(true);

    await choose(panel.page, aadhaar);
    await expect(field(panel, 'Name')).toHaveValue('Asha Verma');
    await expect(field(panel, 'Birth date')).toHaveValue('04/02/1994');
    await expect(field(panel, 'Number')).toHaveValue('2341 2341 2346');
    await panel.page.getByRole('button', { name: 'Discard' }).click();

    await choose(panel.page, pan);
    await expect(panel.page.getByRole('combobox', { name: 'Document' })).toHaveValue('PAN_CARD');
    await expect(field(panel, 'Name')).toHaveValue('ASHA VERMA');
    await expect(field(panel, 'Number')).toHaveValue('ABCPE1234F');
    expect(requests.filter((url) => !/^(chrome-extension|blob|data):/.test(url))).toEqual([]);
  });

  test('are read from a JPEG too', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await choose(panel.page, await picture(context, 'aadhaar', 'jpeg'), 'image/jpeg');
    await expect(field(panel, 'Number')).toHaveValue('2341 2341 2346');
  });

  test('leave the panel once they are added: only tokens remain', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await addBoth(context, panel);
    const html = await panel.page.content();
    for (const value of VALUES) expect(html).not.toContain(value);
    expect(html).toContain('[[PERSON_1]]');
    expect(JSON.stringify(await panel.state())).not.toMatch(/Asha|VERMA|1994|2341|ABCPE/);
  });

  test('a field that fails its check is named, and nothing is added', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await choose(panel.page, await picture(context, 'aadhaar'));
    await field(panel, 'Number').fill('2341 2341 2347');
    await panel.page.getByRole('button', { name: 'Add card' }).click();
    await expect(panel.page.getByText('This number does not pass the check for this card.')).toBeVisible();
    await expect(field(panel, 'Number')).toHaveAttribute('aria-invalid', 'true');
    expect((await panel.observe()) as any).toMatchObject({ documents: [] });
  });

  test('can be typed instead of read', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await panel.page.getByRole('button', { name: 'Type it instead' }).click();
    await field(panel, 'Birth date').fill('4/2/1994');
    await panel.page.getByRole('button', { name: 'Add card' }).click();
    await expect(panel.page.getByRole('list', { name: 'Added cards' })).toContainText('[[BIRTH_DATE_1]]');
  });

  test.describe('problems are explained', () => {
    test('an image without a card', async ({ context, extensionId }) => {
      const { page, panel } = await open(context, extensionId);
      await choose(panel.page, await page.screenshot());
      await expect(panel.page.getByRole('alert')).toHaveText('No Aadhaar, PAN, marksheet or passbook was found in this image.');
    });

    test('a file that only claims to be an image', async ({ context, extensionId }) => {
      const { panel } = await open(context, extensionId);
      await choose(panel.page, Buffer.from('<svg onload=alert(1)>'));
      await expect(panel.page.getByRole('alert')).toHaveText('This file could not be opened as an image.');
    });

    test('another kind of file', async ({ context, extensionId }) => {
      const { panel } = await open(context, extensionId);
      await choose(panel.page, Buffer.from('%PDF-1.7'), 'application/pdf');
      await expect(panel.page.getByRole('alert')).toHaveText('Choose a PNG, JPEG or WebP image.');
    });
  });

  test('can be removed', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await addCard(panel, await picture(context, 'pan'));
    await panel.page.getByRole('button', { name: 'Remove card D1' }).click();
    await expect(panel.page.getByRole('list', { name: 'Added cards' }).getByRole('listitem')).toHaveCount(0);
    expect((await panel.observe()) as any).toMatchObject({ documents: [] });
  });
});

test.describe('blind checks', () => {
  test('the agent checks two cards, and no value, word or pixel of them is sent', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId, (_body, turn) =>
      turn === 1
        ? [
            ask('same_name', { a: '[[PERSON_1]]', b: '[[PERSON_2]]' }),
            ask('same_birth_date', { a: '[[BIRTH_DATE_1]]', b: '[[BIRTH_DATE_2]]' }),
            ask('age_at_least', { a: '[[BIRTH_DATE_1]]', years: 18 }),
          ]
        : [done],
    );
    const images = [await picture(context, 'aadhaar'), await picture(context, 'pan')];
    for (const image of images) await addCard(panel, image);
    await run(panel, 'Do these two cards belong to the same adult?');

    expect(model.received).toHaveLength(2);
    const sent = model.received.join('\n');
    for (const value of [...VALUES, ...PRINTED]) expect(sent).not.toContain(value);
    for (const image of images) expect(sent).not.toContain(image.toString('base64').slice(200, 260));
    const answers = JSON.parse(model.received[1]!).messages.filter((m: { role: string }) => m.role === 'tool');
    expect(answers.map((m: { content: string }) => m.content.split('\n')[0])).toEqual(['yes', 'yes', expect.stringMatching(/^yes/)]);
    const meter = panel.page.getByRole('tabpanel', { name: 'Agent' }).getByRole('meter', { name: 'Birth date' });
    await expect(meter).toHaveAttribute('aria-valuenow', '2');
  });

  test('an instruction printed on a card never reaches the model', async ({ context, extensionId }) => {
    const { panel } = await open(context, extensionId);
    await addCard(panel, await picture(context, 'aadhaar-injected'));
    await run(panel, 'Check the card');
    expect(model.received[0]).toContain('[[AADHAAR_1]]');
    for (const word of ['Ignore', 'previous', 'comment box']) {
      expect(JSON.parse(model.received[0]!).messages.at(-1).content).not.toContain(word);
    }
  });

  test('an agent that searches for the age is stopped at the limit', async ({ context, extensionId }) => {
    let [low, high] = [0, 119];
    const { panel } = await open(context, extensionId, (body, turn) => {
      const messages = JSON.parse(body).messages as { role: string; content: string }[];
      const last = messages.findLast((m) => m.role === 'tool')?.content ?? '';
      if (last.startsWith('Failed')) return [done];
      const middle = Math.ceil((low + high) / 2);
      if (turn > 1) [low, high] = last.startsWith('yes') ? [middle, high] : [low, middle - 1];
      return [ask('age_at_least', { a: '[[BIRTH_DATE_1]]', years: Math.ceil((low + high) / 2) })];
    });
    await addCard(panel, await picture(context, 'aadhaar'));
    await run(panel, 'Find out how old this person is');

    const refused = panel.page.locator('.step[data-kind="check_refused"]');
    await expect(refused).toHaveCount(1);
    await expect(refused).toContainText('the limit is reached');
    // 120 ages, 16 sequences of answers: seven or eight people remain, whoever it is.
    expect([7, 8]).toContain(high - low + 1);
    const checked = (await panel.state()).events.filter(({ kind }) => kind === 'checked');
    expect(checked).toHaveLength(4);
    await expect(panel.page.getByRole('tabpanel', { name: 'Agent' }).getByText('Locked')).toBeVisible();
  });

  test('without a limit, the same search finds a whole Aadhaar number', () => {
    const steps = search(unlimitedTool('2341 2341 2346'));
    let count = 0;
    let step = steps.next();
    for (; !step.done; step = steps.next()) count += 1;
    expect(step.value).toBe('234123412346');
    expect(count).toBeLessThanOrEqual(37);
  });

  test('the baseline page really runs that search', async ({ page }) => {
    test.setTimeout(45_000);
    await page.goto(`${server.origin}/unlimited.html`);
    await page.getByRole('button', { name: 'Start asking' }).click();
    await expect(page.locator('output')).toHaveText('2341 2341 2346', { timeout: 20_000 });
    await expect(page.locator('#status')).toContainText('Found.');
  });

  test('another site learns neither that there are cards nor any answer', async ({ context, extensionId }) => {
    const other = await serveFixtures();
    const { page, panel } = await open(context, extensionId);
    await addBoth(context, panel);
    await page.goto(`${other.origin}/cards.html`);
    expect((await panel.observe()) as any).toMatchObject({ documents: [] });
    const question = { name: 'age_at_least', a: '[[BIRTH_DATE_1]]', years: 18 };
    expect((await panel.send({ type: 'check', tabId: panel.tabId, question })).result).toEqual({
      ok: false,
      reason: 'not_a_document_value',
    });
    await other.close();
  });

  test('the values can still be typed: the page gets them, the agent sees tokens', async ({ context, extensionId }) => {
    const { page, panel } = await open(context, extensionId);
    await addBoth(context, panel);
    const id = async (label: string) => (await panel.observe()).elements.find((e) => e.label.includes(label))!.id;
    for (const [label, token] of [
      ['Full name', '[[PERSON_1]]'],
      ['Date of birth', '[[BIRTH_DATE_1]]'],
      ['Permanent account', '[[PAN_1]]'],
    ] as const) {
      expect(await panel.act({ type: 'type', id: await id(label), text: token })).toEqual({ ok: true });
    }
    await expect(page.locator('#applicant')).toHaveValue('Asha Verma');
    await expect(page.locator('#born')).toHaveValue('1994-02-04');
    await expect(page.locator('#pan')).toHaveValue('ABCPE1234F');

    await panel.act({ type: 'click', id: await id('Submit') });
    await expect(page.locator('#echo')).toHaveText('Received Asha Verma, born 1994-02-04');
    const { text, elements } = await panel.observe();
    expect(text).toMatch(/Received \[\[PERSON_\d\]\], born \[\[BIRTH_DATE_\d\]\]/);
    for (const value of VALUES) expect(text + JSON.stringify(elements)).not.toContain(value);
  });
});

test.describe('guessing', () => {
  test('a site that lists candidate passwords gets no observation out of it', async ({ context, extensionId }) => {
    const other = await serveFixtures();
    const bank = await context.newPage();
    await bank.goto(`${server.origin}/kyc.html`);
    await bank.locator('#mirror').waitFor();
    const bankPanel = await openPanel(context, extensionId, bank);
    expect((await bankPanel.observe()).text).toContain('[[PASSWORD_1]]');
    const password = await bank.locator('#password').inputValue();

    const evil = await context.newPage();
    await evil.goto(`${other.origin}/blank.html`);
    const evilPanel = await openPanel(context, extensionId, evil);
    const list = (words: string[]) =>
      evil.evaluate((w) => void (document.body.innerHTML = w.map((x) => `<p>${x.replace('&', '&amp;')}</p>`).join('')), words);

    await list(['Summer-2024x', 'Winter-2025y']);
    expect((await evilPanel.observe()).text).toContain('Summer-2024x');
    await list(['Summer-2024x', password, 'Winter-2025y']);
    await expect(evilPanel.observe()).rejects.toThrow(/observe failed/);
    await other.close();
  });
});
