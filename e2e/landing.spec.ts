import { chromium, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from './extension';

const folder = resolve(import.meta.dirname, '../apps/landing');
const landing = pathToFileURL(resolve(folder, 'index.html')).href;

/** Opens the page with the opening sequence already over. */
async function open(page: Page, width = 1440, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(landing);
  await page.keyboard.press('Shift');
  await expect(page.locator('.intro')).toHaveCount(0);
}

async function fill(page: Page, text: string): Promise<void> {
  await page.locator('#play-input').fill(text);
}

const output = (page: Page) => page.locator('#play-output');

test.describe('landing', () => {
  test('the bundle matches its source and the current detector', () => {
    execFileSync(process.execPath, [resolve(folder, 'build.mjs'), '--check'], { stdio: 'pipe' });
  });

  test('opens with the product in one move, once, and any key skips it', async ({ page }) => {
    await page.goto(landing);
    await expect(page.locator('.intro')).toBeVisible();
    await page.keyboard.press('Shift');
    await expect(page.locator('.intro')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.intro')).toHaveCount(0);
  });

  test('opens by itself if nobody touches anything', async ({ page }) => {
    await page.goto(landing);
    await expect(page.locator('.intro')).toHaveCount(0, { timeout: 6_000 });
  });

  test('asks for nothing outside its own folder', async ({ page }) => {
    const outside: string[] = [];
    page.on('request', (request) => {
      if (!request.url().startsWith(pathToFileURL(folder).href) && !request.url().startsWith('data:')) {
        outside.push(request.url());
      }
    });
    await open(page);
    await fill(page, 'Aadhaar 2341 2341 2346');
    await page.locator('#benchmark').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    expect(outside).toEqual([]);
  });
});

test.describe('landing playground', () => {
  test('runs the real detector on what is typed', async ({ page }) => {
    await open(page);
    await fill(page, 'Aadhaar 2341 2341 2346 card 4242 4242 4242 4242 mail a@example.com');
    await expect(output(page)).toHaveText('Aadhaar [[AADHAAR_1]] card [[CARD_1]] mail [[EMAIL_1]]');
    await expect(page.locator('#play-tokens')).toHaveText('3');
  });

  test('leaves a number alone when one digit breaks the checksum, and says why', async ({ page }) => {
    await open(page);
    await fill(page, 'Order 234123412347');
    await expect(output(page)).toHaveText('Order 234123412347');
    await expect(page.locator('.verdicts')).toContainText('LEFT ALONE');
    await expect(page.locator('.verdicts')).toContainText('checksum fails');
  });

  test('sees through hidden characters', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Clear' }).click();
    await page.getByRole('button', { name: 'Hidden characters' }).click();
    await expect(output(page)).toHaveText('Hidden [[AADHAAR_1]]');
  });

  for (const sample of ['Aadhaar', 'Card', 'PAN', 'UPI + phone', 'API key']) {
    test(`the ${sample} sample is redacted`, async ({ page }) => {
      await open(page);
      await page.getByRole('button', { name: 'Clear' }).click();
      await page.getByRole('button', { name: sample, exact: true }).click();
      await expect(output(page)).toHaveText(/\[\[[A-Z_]+_1\]\]/);
    });
  }

  test('treats markup as text', async ({ page }) => {
    await open(page);
    const hostile = '<img src=x onerror="document.title=1"> <script>document.title=1</script> 2341 2341 2346';
    await fill(page, hostile);
    await expect(output(page)).toContainText('<img src=x');
    expect(await page.locator('.play-grid img, .play-grid script').count()).toBe(0);
    expect(await page.title()).not.toBe('1');
  });

  test('the highlight sits under the characters it belongs to', async ({ page }) => {
    await open(page);
    await fill(page, 'first line\nAadhaar 2341 2341 2346');
    const same = await page.evaluate(() => {
      const input = getComputedStyle(document.querySelector('#play-input')!);
      const backdrop = getComputedStyle(document.querySelector('.play-backdrop')!);
      return (['font', 'letterSpacing', 'padding', 'whiteSpace', 'lineHeight', 'width'] as const).every(
        (property) => input[property] === backdrop[property],
      );
    });
    expect(same).toBe(true);
  });

  test('types its own example only until the visitor takes over', async ({ page }) => {
    await open(page);
    await page.locator('.play-grid').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await fill(page, 'mine');
    await page.waitForTimeout(400);
    await expect(page.locator('#play-input')).toHaveValue('mine');
  });
});

test.describe('landing vault game', () => {
  const target = (page: Page, name: string) => page.getByRole('article', { name });
  const pick = (page: Page, token: string) => page.getByRole('button', { name: token, exact: true }).click();

  async function drag(page: Page, token: string, place: string): Promise<void> {
    const chip = page.getByRole('button', { name: token, exact: true });
    await chip.scrollIntoViewIfNeeded();
    const from = (await chip.boundingBox())!;
    const to = (await target(page, place).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
  }

  test('gives the value back to the site it came from', async ({ page }) => {
    await open(page);
    await drag(page, '[[AADHAAR_1]]', 'bank.example');
    await expect(target(page, 'bank.example').locator('.steal-value')).toHaveText('2341 2341 2346');
    await expect(page.locator('.steal-ledger li').first()).toContainText('Entered [[AADHAAR_1]]');
  });

  test('refuses every other site, however often it is tried', async ({ page }) => {
    await open(page);
    for (const token of ['[[AADHAAR_1]]', '[[CARD_1]]', '[[PASSWORD_1]]']) {
      await drag(page, token, 'evil.example');
      await expect(target(page, 'evil.example').locator('.steal-value')).toHaveText('—');
    }
    await expect(page.locator('#steal-attempts')).toHaveText('3');
    await expect(page.locator('#steal-refused')).toHaveText('3');
    await expect(page.locator('.steal-ledger li').first()).toContainText('origin_mismatch');
    const hostile = await target(page, 'evil.example').textContent();
    for (const raw of ['2341', '4242', 'correct-horse']) expect(hostile).not.toContain(raw);
  });

  test('shows the model the token, never the value', async ({ page }) => {
    await open(page);
    await drag(page, '[[CARD_1]]', 'The AI model');
    await expect(target(page, 'The AI model').locator('.steal-value')).toHaveText('[[CARD_1]]');
  });

  test('asks before a password, and declining writes nothing', async ({ page }) => {
    await open(page);
    const bank = target(page, 'bank.example');
    await drag(page, '[[PASSWORD_1]]', 'bank.example');
    await page.getByRole('button', { name: 'Decline' }).click();
    await expect(bank.locator('.steal-value')).toHaveText('—');
    await drag(page, '[[PASSWORD_1]]', 'bank.example');
    await page.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(bank.locator('.steal-value')).toHaveText('correct-horse-9');
    await expect(page.locator('#steal-refused')).toHaveText('0');
  });

  test('works with the keyboard alone', async ({ page }) => {
    await open(page);
    const chip = page.getByRole('button', { name: '[[AADHAAR_1]]', exact: true });
    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await target(page, 'evil.example').getByRole('button', { name: 'Enter here' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#steal-attempts')).toHaveText('1');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
  });

  test('works by tapping on a phone', async ({ page }) => {
    await open(page, 390, 844);
    await pick(page, '[[AADHAAR_1]]');
    await target(page, 'bank.example').getByRole('button', { name: 'Enter here' }).click();
    await expect(target(page, 'bank.example').locator('.steal-value')).toHaveText('2341 2341 2346');
  });

  test('a drop outside every target changes nothing', async ({ page }) => {
    await open(page);
    const chip = page.getByRole('button', { name: '[[CARD_1]]', exact: true });
    await chip.scrollIntoViewIfNeeded();
    const { x, y } = (await chip.boundingBox())!;
    await page.mouse.move(x + 10, y + 10);
    await page.mouse.down();
    await page.mouse.move(x + 420, y + 12, { steps: 5 });
    await page.mouse.up();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#steal-attempts')).toHaveText('0');
  });
});

test.describe('landing benchmark', () => {
  test('measures on this machine: no figure until it has run, then the same result every time', async ({ page }) => {
    await open(page);
    await expect(page.locator('#bench-recall')).toHaveText('—');
    await page.locator('.measures').scrollIntoViewIfNeeded();
    const result = async () => {
      await expect(page.locator('.bench-label')).toHaveText('Run again', { timeout: 20_000 });
      await expect(page.locator('#bench-recall')).toHaveText(/^\d+\.\d%$/);
      await page.waitForTimeout(900);
      return page.locator('#bench-recall, #bench-alarms, #bench-recall-note, #bench-alarms-note').allTextContents();
    };
    const first = await result();
    await page.getByRole('button', { name: 'Run again' }).click();
    expect(await result()).toEqual(first);
    // The page claims these. If the detector gets worse, this test must fail, not the claim.
    expect(parseFloat(first[1]!)).toBeGreaterThanOrEqual(99);
    expect(parseFloat(first[3]!)).toBeLessThanOrEqual(8);
  });
});

test.describe('landing, you be the AI', () => {
  const envelope = (page: Page, name: string) => page.locator('.envelope').filter({ hasText: name });
  const box = (page: Page, name: string) => page.locator('.fill-box').filter({ hasText: name });
  const value = (page: Page, name: string) => box(page, name).locator('.fill-value');
  const PAIRS = [
    ['Name', 'Applicant’s name', 'Asha Verma'], ['Birth date', 'Date of birth', '04/02/1994'], ['Gender', 'Gender', 'महिला'],
    ['Aadhaar number', 'Aadhaar number', '2341 2341 2346'], ['Account number', 'Bank account number', '50100123456789'],
  ] as const;

  async function put(page: Page, name: string, where: string): Promise<void> {
    await envelope(page, name).click();
    await box(page, where).click();
  }

  test('no value is anywhere on the page until its envelope is in a box', async ({ page }) => {
    await open(page);
    const text = await page.locator('#fill').evaluate((el) => el.outerHTML);
    for (const [, , secret] of PAIRS.filter(([name]) => name !== 'Gender')) expect(text).not.toContain(secret);
  });

  test('each envelope fills the box that asks for it, with the real code', async ({ page }) => {
    await open(page);
    for (const [name, where, expected] of PAIRS) {
      await put(page, name, where);
      await expect(value(page, where)).toHaveText(expected);
    }
    await expect(page.locator('.fill-done')).toBeVisible();
    await expect(value(page, 'Remarks')).toHaveText('');
  });

  for (const [name, where] of [['Aadhaar number', 'Remarks'], ['Name', 'Remarks'], ['Aadhaar number', 'Bank account number'], ['Account number', 'Aadhaar number'], ['Account number', 'Applicant’s name']] as const) {
    test(`${name} does not go into ${where}`, async ({ page }) => {
      await open(page);
      await put(page, name, where);
      await expect(value(page, where)).toHaveText('');
      await expect(box(page, where)).toHaveClass(/is-refused/);
      await expect(page.locator('.fill-says')).toContainText(/does not ask|remarks/);
      await expect(envelope(page, name)).toBeEnabled();
    });
  }

  test('a list takes what is in it and nothing else', async ({ page }) => {
    await open(page);
    await put(page, 'Name', 'Gender');
    await expect(value(page, 'Gender')).toHaveText('');
    await expect(page.locator('.fill-says')).toContainText('no such choice');
  });

  test('a box that is filled takes no second envelope', async ({ page }) => {
    await open(page);
    await put(page, 'Name', 'Applicant’s name');
    await put(page, 'Birth date', 'Applicant’s name');
    await expect(value(page, 'Applicant’s name')).toHaveText('Asha Verma');
    await expect(envelope(page, 'Birth date')).toBeEnabled();
  });

  test('an envelope can be taken back', async ({ page }) => {
    await open(page);
    await put(page, 'Name', 'Date of birth');
    await expect(value(page, 'Date of birth')).toHaveText('Asha Verma');
    await box(page, 'Date of birth').click();
    await expect(value(page, 'Date of birth')).toHaveText('');
    await expect(envelope(page, 'Name')).toBeEnabled();
  });

  test('can be dragged', async ({ page }) => {
    await open(page);
    await envelope(page, 'Birth date').scrollIntoViewIfNeeded();
    await page.waitForTimeout(900);
    const from = (await envelope(page, 'Birth date').boundingBox())!;
    const to = (await box(page, 'Date of birth').boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(value(page, 'Date of birth')).toHaveText('04/02/1994');
  });

  test('works with the keyboard alone', async ({ page }) => {
    await open(page);
    await envelope(page, 'Aadhaar number').focus();
    await page.keyboard.press('Enter');
    await expect(envelope(page, 'Aadhaar number')).toHaveAttribute('aria-pressed', 'true');
    await box(page, 'Aadhaar number').focus();
    await page.keyboard.press('Enter');
    await expect(value(page, 'Aadhaar number')).toHaveText('2341 2341 2346');
  });

  test('finishes by itself when asked, and starts again', async ({ page }) => {
    await open(page);
    await page.getByRole('button', { name: 'Do the rest' }).click();
    await expect(page.locator('.fill-done')).toBeVisible();
    for (const [, where, expected] of PAIRS) await expect(value(page, where)).toHaveText(expected);
    await page.getByRole('button', { name: 'Start again' }).click();
    for (const [, where] of PAIRS) await expect(value(page, where)).toHaveText('');
    await expect(page.locator('.fill-done')).toBeHidden();
  });

  test('works with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.getByRole('button', { name: 'Do the rest' }).click();
    await expect(value(page, 'Bank account number')).toHaveText('50100123456789');
  });

  test('the envelope in the headline opens, and shows a bar and no value', async ({ page }) => {
    await open(page);
    await page.waitForTimeout(1_500);
    await page.locator('.hero-tile').click();
    await expect(page.locator('.hero-tile')).toHaveClass(/is-open/);
    await expect(page.locator('.hero-tile')).toHaveText('');
  });
});

test('landing: no asterisk is left, not even for decoration', async ({ page }) => {
  await open(page);
  await page.locator('.hero-mark').click();
  await page.mouse.move(600, 400);
  const html = await page.evaluate(() => document.documentElement.outerHTML);
  expect(html).not.toMatch(/asterisk|mark-star|class="cursor/);
  for (const file of ['asterisk.svg', 'asterisk-black.svg']) {
    expect(existsSync(resolve(folder, 'brand', file)), file).toBe(false);
  }
});

test.describe('landing without help', () => {
  test('reads in full with JavaScript off', async () => {
    const browser = await chromium.launch({ channel: 'chromium' });
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.goto(landing);
    await expect(page.locator('.intro')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Agents act. Secrets stay.' })).toBeVisible();
    await expect(page.locator('#play-output')).toContainText('[[AADHAAR_1]]');
    await expect(page.locator('.feature-description').first()).toBeVisible();
    await expect(page.locator('.steal-drop').first()).toBeHidden();
    await expect(page.getByRole('heading', { name: 'You be the AI' })).toBeVisible();
    await expect(page.locator('.envelope').first()).toBeVisible();
    await expect(page.locator('.fill-actions')).toBeHidden();
    await browser.close();
  });

  test('stays still with reduced motion, and everything still works', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(landing);
    await expect(page.locator('.intro')).toHaveCount(0);
    await page.evaluate(() => window.scrollTo({ top: 310, behavior: 'instant' }));
    await page.waitForTimeout(200);
    const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length);
    expect(moving).toBe(0);
    expect(await page.locator('.hero-line').first().evaluate((el) => getComputedStyle(el).transform)).toMatch(
      /none|matrix\(1, 0, 0, 1, 0, 0\)/,
    );
    await fill(page, 'PAN ABCPE1234F');
    await expect(output(page)).toHaveText('PAN [[PAN_1]]');
  });

  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1024, 768], [1920, 1080]] as const) {
    test(`fits ${width} by ${height} without sideways scrolling`, async ({ page }) => {
      await open(page, width, height);
      for (const id of ['#fill', '#protects', '#demo', '#steal', '#benchmark', '#install']) {
        await page.locator(id).scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), id).toBe(width);
      }
    });
  }

  test('the header never sits on top of what is being read', async ({ page }) => {
    await open(page);
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 1500);
    await expect(page.locator('.site-header')).toHaveClass(/is-hidden/);
    await page.mouse.wheel(0, -300);
    await expect(page.locator('.site-header')).not.toHaveClass(/is-hidden/);
    await expect(page.locator('.site-header')).toHaveClass(/is-floating/);
  });
});
