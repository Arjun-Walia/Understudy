import type { BrowserContext, Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SECRETS } from '../fixtures/secrets';
import { expect, openPanel, test, type Panel } from './extension';
import { closeServer, listen, serveFixtures, type FixtureServer } from './server';

type Call = { name: string; arguments: Record<string, unknown> };
type Script = (body: string, turn: number) => Call[];

/** A stand-in for Ollama on loopback. Everything it receives really left the extension. */
class FakeModel {
  readonly received: string[] = [];
  #server: Server | undefined;

  async start(script: Script): Promise<string> {
    this.#server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        this.received.push(body);
        const tool_calls = script(body, this.received.length).map((call) => ({ function: call }));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls }, done_reason: 'stop' }));
      });
    });
    await listen(this.#server);
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    if (this.#server) await closeServer(this.#server);
  }
}

const type = (id: string, text: string): Call => ({ name: 'type', arguments: { id, text } });
const done: Call = { name: 'done', arguments: { summary: 'Form filled' } };

/** The id of the element with this label, read from what the model was sent. */
function idOf(body: string, label: string): string {
  const messages = JSON.parse(body).messages as { content: string }[];
  const match = new RegExp(`^(\\S+) \\w+ ${label}`, 'm').exec(messages.at(-1)!.content);
  if (!match) throw new Error(`no element labelled ${label}`);
  return match[1]!;
}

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

async function setUp(context: BrowserContext, extensionId: string, name: string, script: Script) {
  const ollamaUrl = await model.start(script);
  const page = await context.newPage();
  await page.goto(`${server.origin}/${name}`);
  await page.locator('#mirror').waitFor();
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
  return { page, panel };
}

async function runGoal(panel: Panel, goal: string): Promise<void> {
  await panel.page.getByLabel('Task').fill(goal);
  await panel.page.getByRole('button', { name: 'Run' }).click();
}

const finished = (panelPage: Page) => expect(panelPage.getByRole('status')).toHaveText(/Finished|Stopped/, { timeout: 20_000 });

/** The order number is public and shares digits with the Aadhaar on purpose, so set it aside. */
const withoutOrderNumber = (text: string) => text.replaceAll('234123412347', '');

const fill: Script = (body, turn) =>
  turn === 1
    ? [
        type(idOf(body, 'Aadhaar number'), '[[AADHAAR_1]]'),
        type(idOf(body, 'Permanent account number'), '[[PAN_1]]'),
        type(idOf(body, 'Card number'), '[[CARD_1]]'),
      ]
    : [done];

test.describe('agent', () => {
  for (const [name, secrets] of Object.entries(SECRETS)) {
    test(`no raw secret of ${name} ever leaves`, async ({ context, extensionId }) => {
      const { panel } = await setUp(context, extensionId, name, fill);
      await runGoal(panel, 'Fill this KYC form from my profile card.');
      await finished(panel.page);

      const { payloads } = await panel.state();
      expect(model.received.length).toBe(2);
      // The inspector's record and the bytes on the wire are the same bytes.
      expect(payloads.map((p) => p.body)).toEqual(model.received);
      const sent = withoutOrderNumber(model.received.join('\n'));
      for (const secret of secrets) expect(sent).not.toContain(secret);
      expect(sent).toContain('[[AADHAAR_1]]');
    });
  }

  test('fills the form with the real values', async ({ context, extensionId }) => {
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', fill);
    await runGoal(panel, 'Fill this KYC form from my profile card.');
    await finished(panel.page);
    const mirror = page.locator('#mirror');
    await expect(mirror).toContainText('"aadhaar":"234123412346"');
    await expect(mirror).toContainText('"pan":"ABCPE1234F"');
    await expect(mirror).toContainText('"card":"4242 4242 4242 4242"');
  });

  test('the payload inspector shows tokens only', async ({ context, extensionId }) => {
    const { panel } = await setUp(context, extensionId, 'kyc.html', fill);
    await runGoal(panel, 'Fill this KYC form.');
    await finished(panel.page);
    await panel.page.getByRole('tab', { name: 'Sent' }).click();
    const shown = await panel.page.getByTestId('payload').first().textContent();
    expect(shown).toBe(model.received.at(-1));
    for (const secret of SECRETS['kyc.html']) expect(withoutOrderNumber(shown!)).not.toContain(secret);
  });

  test('tokenizes an ID typed into the task itself', async ({ context, extensionId }) => {
    const { panel } = await setUp(context, extensionId, 'kyc.html', () => [done]);
    await runGoal(panel, 'My other Aadhaar is 9999 9999 0019, use it');
    await finished(panel.page);
    expect(model.received).toHaveLength(1);
    expect(model.received[0]).toMatch(/My other Aadhaar is \[\[AADHAAR_\d\]\], use it/);
    expect(await panel.page.locator('body').textContent()).not.toContain('9999 9999 0019');
  });

  test('sends nothing when the page cannot be observed', async ({ context, extensionId }) => {
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', () => [done]);
    await page.close();
    await runGoal(panel, 'Fill this KYC form.');
    await finished(panel.page);
    expect(model.received).toEqual([]);
    expect((await panel.state()).payloads).toEqual([]);
  });

  test('sends nothing when tokenizing fails midway', async ({ context, extensionId }) => {
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', () => [done]);
    // Longer than the protocol accepts for one text field.
    await page.evaluate(() => {
      document.body.append(Object.assign(document.createElement('p'), { textContent: 'lorem '.repeat(400_000) }));
    });
    await runGoal(panel, 'Fill this KYC form.');
    await expect(panel.page.getByRole('status')).toHaveText('Stopped');
    expect(model.received).toEqual([]);
  });

  test('a password waits for a click in the panel', async ({ context, extensionId }) => {
    const script: Script = (body, turn) =>
      turn === 1 ? [type(idOf(body, 'Security code'), '[[PASSWORD_1]]')] : [done];
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', script);
    await runGoal(panel, 'Use my password.');
    const allow = panel.page.getByRole('button', { name: 'Allow for this session' });
    await allow.waitFor();
    await expect(page.locator('#mirror')).not.toContainText('"cvv"');
    await allow.click();
    await finished(panel.page);
    await expect(page.locator('#mirror')).toContainText('"cvv":"Tr0ub4dor & three"');
    expect(model.received.join('')).not.toContain('Tr0ub4dor');
  });

  test('a declined password is never written', async ({ context, extensionId }) => {
    const script: Script = (body, turn) =>
      turn === 1 ? [type(idOf(body, 'Security code'), '[[PASSWORD_1]]')] : [done];
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', script);
    await runGoal(panel, 'Use my password.');
    await panel.page.getByRole('button', { name: 'Decline' }).click();
    await finished(panel.page);
    await expect(page.locator('#mirror')).not.toContainText('"cvv"');
    expect(model.received.at(-1)).toContain('needs_consent');
  });

  test('refuses to type into another origin and shows the refusal', async ({ context, extensionId }) => {
    const other = await serveFixtures();
    const script: Script = (body, turn) => {
      if (turn === 1) return [{ name: 'navigate', arguments: { url: `${other.origin}/blank.html` } }];
      if (turn === 2) return [type(idOf(body, 'Your ID'), '[[AADHAAR_1]]')];
      return [done];
    };
    const { page, panel } = await setUp(context, extensionId, 'kyc.html', script);
    await runGoal(panel, 'Go there and enter my Aadhaar.');
    await finished(panel.page);
    await expect(page.getByLabel('Your ID')).toHaveValue('');
    expect((await panel.state()).events).toContainEqual(
      expect.objectContaining({ kind: 'refused', detail: expect.objectContaining({ reason: 'origin_mismatch' }) }),
    );
    await panel.page.getByRole('tab', { name: 'Ledger' }).click();
    const ledger = panel.page.getByRole('tabpanel', { name: 'Ledger' });
    await expect(ledger.getByText('Refused: wrong site')).toBeVisible();
    await other.close();
  });

  test('stops when asked', async ({ context, extensionId }) => {
    const { panel } = await setUp(context, extensionId, 'kyc.html', () => [{ name: 'scroll', arguments: { dy: 1 } }]);
    await runGoal(panel, 'Scroll forever.');
    await expect.poll(() => model.received.length).toBeGreaterThan(0);
    await panel.page.getByRole('button', { name: 'Stop' }).click();
    await finished(panel.page);
    const count = model.received.length;
    await panel.page.waitForTimeout(800);
    expect(model.received.length).toBe(count);
  });

  test('page content that tries to take over the panel is shown as text', async ({ context, extensionId }) => {
    const script: Script = () => [{ name: 'done', arguments: { summary: '<img src=x onerror="document.title=1">' } }];
    const { panel } = await setUp(context, extensionId, 'kyc.html', script);
    await runGoal(panel, 'Say something.');
    await finished(panel.page);
    await expect(panel.page.getByText('<img src=x')).toBeVisible();
    expect(await panel.page.locator('img[src="x"]').count()).toBe(0);
  });
});
