import type { BrowserContext } from '@playwright/test';
import { expect, openPanel, test, type Panel } from './extension';
import { serveFixtures, type FixtureServer } from './server';

/** Each test here reproduces a finding of the P0 security review. Do not weaken them. */

let server: FixtureServer;
test.beforeAll(async () => {
  server = await serveFixtures();
});
test.afterAll(() => server.close());

async function show(context: BrowserContext, extensionId: string, html: string, origin = server.origin) {
  const page = await context.newPage();
  await page.goto(`${origin}/blank.html`);
  await page.evaluate((markup) => {
    document.body.innerHTML = markup;
  }, html);
  const panel = await openPanel(context, extensionId, page);
  return { page, panel };
}

const seen = async (panel: Panel): Promise<string> => {
  const { text, elements } = await panel.observe();
  return JSON.stringify({ text, elements });
};

const boxes = (...values: [value: string, max: number, extra?: string][]) =>
  values.map(([value, max, extra = '']) => `<input maxlength="${max}" value="${value}" ${extra}>`).join('');

test.describe('hardening', () => {
  test('C1: a site that lists every CVV does not own the one another site shows', async ({ context, extensionId }) => {
    const other = await serveFixtures();
    const all = Array.from({ length: 1000 }, (_, i) => String(i).padStart(3, '0'));
    const evil = await show(
      context,
      extensionId,
      `<input id="target" aria-label="Target">${all.map((v) => `<input autocomplete="cc-csc" value="${v}">`).join('')}`,
      other.origin,
    );
    const { elements } = await evil.panel.observe();
    const target = elements.find((e) => e.label === 'Target')!.id;

    const bank = await show(context, extensionId, '<label>CVV <input autocomplete="cc-csc" value="737"></label>');
    const token = /\[\[CVV_\d+\]\]/.exec((await bank.panel.observe()).text)![0];
    expect(await evil.panel.act({ type: 'type', id: target, text: token })).toMatchObject({
      ok: false,
      reason: 'origin_mismatch',
    });
    await expect(evil.page.locator('#target')).toHaveValue('');
    await other.close();
  });

  for (const [name, html, secrets] of [
    [
      'a card in four boxes, then expiry and CVV',
      boxes(['4242', 4], ['4242', 4], ['4242', 4], ['4242', 4], ['12', 2], ['29', 2], ['737', 3, 'aria-label="CVV"']),
      ['4242', '737'],
    ],
    [
      'an Aadhaar in three boxes, then a postal code',
      boxes(['2341', 4], ['2341', 4], ['2346', 4], ['560001', 6, 'aria-label="Pincode"']),
      ['2341', '2346'],
    ],
    [
      'an Aadhaar in three boxes with a hidden field between them',
      `${boxes(['2341', 4])}<input type="hidden" value="x">${boxes(['2341', 4], ['2346', 4])}`,
      ['2341', '2346'],
    ],
    [
      'a one-time code marked on the first box only',
      boxes(['8', 1, 'autocomplete="one-time-code"'], ['3', 1], ['9', 1], ['1', 1], ['7', 1], ['4', 1]),
      [': 8', ': 3', ': 9', ': 1', ': 7', ': 4'],
    ],
    [
      'a one-time code in unmarked single boxes',
      boxes(['8', 1], ['3', 1], ['9', 1], ['1', 1], ['7', 1], ['4', 1]),
      [': 8', ': 3', ': 9', ': 1', ': 7', ': 4'],
    ],
  ] as const) {
    test(`C2: ${name}`, async ({ context, extensionId }) => {
      const { panel } = await show(context, extensionId, html);
      const { text } = await panel.observe();
      const body = text.split('\n').slice(2).join('\n');
      for (const secret of secrets) expect(body).not.toContain(secret);
    });
  }

  test('C3a: a toggle that swaps a prefilled password element', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<div id="box"></div>');
    await page.evaluate(() => {
      document.querySelector('#box')!.innerHTML = '<input type="password" value="Corr3ctHorse">';
      document.querySelector('#box')!.innerHTML = '<input type="text" value="Corr3ctHorse">';
    });
    expect(await seen(panel)).not.toContain('Corr3ctHorse');
  });

  test('C3a: a toggle that swaps the element right after typing', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<div id="box"><input id="p" type="password"></div>');
    await page.locator('#p').pressSequentially('Corr3ctHorse');
    await page.evaluate(() => {
      const typed = document.querySelector<HTMLInputElement>('#p')!.value;
      document.querySelector('#box')!.innerHTML = '<input id="q" type="text">';
      document.querySelector<HTMLInputElement>('#q')!.value = typed;
    });
    expect(await seen(panel)).not.toContain('Corr3ctHorse');
  });

  test('C3a: typing does not turn every prefix of the password into a secret', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<input id="p" type="password"><p>Press Cor to go</p>');
    await page.locator('#p').pressSequentially('Corr3ctHorse', { delay: 60 });
    expect((await panel.observe()).text).toContain('Press Cor to go');
  });

  test('C3b: a hidden twin field', async ({ context, extensionId }) => {
    const { panel } = await show(
      context,
      extensionId,
      '<input type="password" style="display:none" value="Tr0ub4dor&3"><input type="text" value="Tr0ub4dor&3">',
    );
    expect(await seen(panel)).not.toContain('Tr0ub4dor');
  });

  for (const [attributes, kind] of [
    ['name="cvv"', 'CVV'],
    ['placeholder="CVC"', 'CVV'],
    ['aria-label="Card security code"', 'CVV'],
    ['id="otpCode"', 'OTP'],
    ['aria-label="One-time password"', 'OTP'],
    ['name="user_password"', 'PASSWORD'],
    ['placeholder="Passcode"', 'PASSWORD'],
    ['aria-label="UPI PIN"', 'PASSWORD'],
    ['name="mpin"', 'PASSWORD'],
  ] as const) {
    test(`C3c: <input ${attributes}> is a ${kind}`, async ({ context, extensionId }) => {
      const { panel } = await show(context, extensionId, `<input ${attributes} value="7391">`);
      const all = await seen(panel);
      expect(all).toContain(`[[${kind}_1]]`);
      expect(all).not.toContain('7391');
    });
  }

  for (const label of ['Pincode', 'PIN code', 'Postal code', 'Shipping option', 'Coupon']) {
    test(`C3c: "${label}" is not a secret`, async ({ context, extensionId }) => {
      const { panel } = await show(context, extensionId, `<input aria-label="${label}" value="560001">`);
      expect((await panel.observe()).text).toContain(`${label}: 560001`);
    });
  }

  test('C4: labels made of several elements', async ({ context, extensionId }) => {
    const { panel } = await show(
      context,
      extensionId,
      `<a href="#1"><div>1</div><div>2341 2341 2346</div></a>
       <a href="#2"><b>3</b><span>9876543210</span></a>
       <button><span>23</span><span>41 2341</span><span> 2346</span></button>
       <label>Ref <i>7</i><b>4242 4242 4242 4242</b><input></label>`,
    );
    const all = await seen(panel);
    for (const raw of ['2341', '9876543210', '4242']) expect(all).not.toContain(raw);
  });

  test('C5: a token cannot be typed glued to a digit', async ({ context, extensionId }) => {
    const { page, panel } = await show(
      context,
      extensionId,
      '<p>2341 2341 2346</p><div id="note" contenteditable="true" aria-label="Note"></div>',
    );
    const { elements } = await panel.observe();
    const id = elements.find((e) => e.label === 'Note')!.id;
    expect(await panel.act({ type: 'type', id, text: '9[[AADHAAR_1]]' })).toMatchObject({ ok: false });
    await expect(page.locator('#note')).toHaveText('');
  });

  test('C5: a page that glues a digit to a known number is still cleaned', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<p id="a">2341 2341 2346</p><p id="b"></p>');
    await panel.observe();
    await page.evaluate(() => {
      document.querySelector('#b')!.textContent = '92341 2341 2346';
    });
    expect(await seen(panel)).not.toContain('2341 2341 2346');
  });

  test('C6: one digit per flex item', async ({ context, extensionId }) => {
    const digits = [...'234123412346'].map((d) => `<span>${d}</span>`).join('');
    const { panel } = await show(context, extensionId, `<div style="display:flex">${digits}</div>`);
    expect((await panel.observe()).text).toContain('[[AADHAAR_1]]');
  });

  test('C6: an encoded address in the URL path', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<p>x</p>');
    await page.evaluate(() => history.replaceState(null, '', '/users/alice%40example.com/%E0%A4%A'));
    const all = await seen(panel);
    expect(all).not.toMatch(/alice(@|%40)example/);
    expect(all).toContain('[[EMAIL_1]]');
  });

  test('I1: an id from one page means nothing on the next', async ({ context, extensionId }) => {
    const { page, panel } = await show(context, extensionId, '<button>Continue</button>');
    const id = (await panel.observe()).elements[0]!.id;
    await page.goto(`${server.origin}/blank.html`);
    await page.evaluate(() => {
      document.body.innerHTML = '<button onclick="this.textContent=`clicked`">Continue as someone</button>';
    });
    await panel.observe();
    expect(await panel.act({ type: 'click', id })).toMatchObject({ ok: false, reason: 'not_found' });
    await expect(page.locator('button')).toHaveText('Continue as someone');
  });

  test('I4: a page full of detections does not slow the next observation', async ({ context, extensionId }) => {
    const people = Array.from({ length: 300 }, (_, i) => `<p>person${i}@example.com</p>`).join('');
    const { panel } = await show(context, extensionId, people);
    const started = Date.now();
    await panel.observe();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  test('I5: a large page that keeps changing stays responsive', async ({ context, extensionId }) => {
    const { page } = await show(context, extensionId, '<main id="m"></main>');
    await page.bringToFront();
    const result = await page.evaluate(async () => {
      const rows = Array.from({ length: 20_000 }, (_, i) => `<p>Row ${i}</p>`).join('');
      document.querySelector('#m')!.innerHTML = rows;
      await new Promise((done) => setTimeout(done, 3000));
      const adding = setInterval(() => {
        document.body.append(Object.assign(document.createElement('p'), { textContent: 'tick' }));
      }, 30);
      let blocked = 0;
      let last = performance.now();
      const end = last + 4000;
      while (performance.now() < end) {
        await new Promise((done) => setTimeout(done, 0));
        const now = performance.now();
        if (now - last > 30) blocked += now - last;
        last = now;
      }
      clearInterval(adding);
      return blocked;
    });
    expect(result).toBeLessThan(1000);
  });
});

