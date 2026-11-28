import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * E4: the visits counter pill on the Start screen.
 *
 * The memory backend keeps its data only while at least one tab of the browser
 * context is open (tabs share it through BroadcastChannel), and every test gets
 * a fresh context, so each test starts with no count at all. Tests that reload
 * keep a second Start tab open so the total survives the reload.
 */

const EVIDENCE = 'production/qa/evidence/ux-e4';
const VISIT_DAY_KEY = 'ww-visit-day';
const GUEST_ID_KEY = 'werewolf.guestId';

async function newPhone(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  return page;
}

const pillOf = (p: Page) => p.getByRole('note');
const helpOf = (p: Page) => p.getByRole('button', { name: 'How to play' });

/** Expects the pill to show exactly `n` visits, by its accessible name and its text. */
async function expectCount(p: Page, n: number) {
  const label = `${n.toLocaleString('en-US')} ${n === 1 ? 'visit' : 'visits'}`;
  const pill = pillOf(p);
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAttribute('aria-label', label);
  await expect(pill).toHaveText(new RegExp(`^\\s*${n.toLocaleString('en-US')}\\s*${n === 1 ? 'visit' : 'visits'}\\s*$`));
}

/** The browser's local day key (YYYY-MM-DD), `offsetDays` from today. */
function dayKey(p: Page, offsetDays = 0): Promise<string> {
  return p.evaluate((offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }, offsetDays);
}

const storedDay = (p: Page) => p.evaluate((key) => localStorage.getItem(key), VISIT_DAY_KEY);

test('first visit in a fresh browser shows "1 visit", records today and does not sign in', async ({ context }) => {
  const start = await newPhone(context);
  await start.goto('/');
  await expectCount(start, 1);
  expect(await storedDay(start)).toBe(await dayKey(start));
  // Showing the count must not create a guest identity.
  expect(await start.evaluate((key) => sessionStorage.getItem(key), GUEST_ID_KEY)).toBeNull();

  await start.waitForTimeout(300);
  await start.screenshot({ path: `${EVIDENCE}/start-visits.png` });
});

test('same day: a reload and a second tab in the same browser do not count again', async ({ context }) => {
  const first = await newPhone(context);
  await first.goto('/');
  await expectCount(first, 1);

  // Same browser = same localStorage: already counted today.
  const second = await newPhone(context);
  await second.goto('/');
  await expectCount(second, 1);

  await first.reload();
  await expectCount(first, 1);
  await second.reload();
  await expectCount(second, 1);
  expect(await storedDay(first)).toBe(await dayKey(first));
});

test('another day: a browser that last counted yesterday counts exactly one more visit', async ({ context }) => {
  const keeper = await newPhone(context); // holds the in-memory total across the reload below
  await keeper.goto('/');
  await expectCount(keeper, 1);

  const start = await newPhone(context);
  await start.goto('/');
  await expectCount(start, 1);

  const yesterday = await dayKey(start, -1);
  await start.evaluate(([key, day]) => localStorage.setItem(key, day), [VISIT_DAY_KEY, yesterday] as const);
  await start.reload();
  await expectCount(start, 2);
  expect(await storedDay(start)).toBe(await dayKey(start));

  // The other tab sees the new total and, being on today again, adds nothing.
  await keeper.reload();
  await expectCount(keeper, 2);
  await start.reload();
  await expectCount(start, 2);
});

test('the pill leaves the "?" help button in place, and Create session / Join game still work', async ({ browser, context }) => {
  // Baseline: a browser already counted today with no total yet, so the pill stays hidden.
  const plainContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const plain = await plainContext.newPage();
    await plain.addInitScript(
      ([key]) => {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        localStorage.setItem(key, `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
      },
      [VISIT_DAY_KEY],
    );
    await plain.goto('/');
    await expect(helpOf(plain)).toBeVisible();
    await plain.waitForTimeout(500);
    await expect(pillOf(plain)).toHaveCount(0);
    const baseline = (await helpOf(plain).boundingBox())!;

    const start = await newPhone(context);
    await start.goto('/');
    await expectCount(start, 1);
    // Holds the in-memory total while `start` navigates away and back.
    const keeper = await newPhone(context);
    await keeper.goto('/');
    await expectCount(keeper, 1);
    const help =(await helpOf(start).boundingBox())!;
    const pill = (await pillOf(start).boundingBox())!;

    expect(help.x).toBeCloseTo(baseline.x, 0);
    expect(help.y).toBeCloseTo(baseline.y, 0);
    expect(help.width).toBeCloseTo(baseline.width, 0);
    expect(help.height).toBeCloseTo(baseline.height, 0);
    // Pill on the left, entirely before the help button, on the same row.
    expect(pill.x + pill.width).toBeLessThan(help.x);
    expect(pill.x).toBeLessThan(390 / 2);
    expect(pill.y + pill.height / 2).toBeCloseTo(help.y + help.height / 2, -1);

    // The help button still opens the guide.
    await helpOf(start).click();
    await expect(start.getByRole('dialog')).toBeVisible();
    await start.keyboard.press('Escape');
    await expect(start.getByRole('dialog')).toBeHidden();

    await start.getByRole('button', { name: 'Join game' }).click();
    await expect(start).toHaveURL(/\/join/);
    await start.goto('/');
    await expectCount(start, 1);
    await start.getByRole('button', { name: 'Create session' }).click();
    await expect(start).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  } finally {
    await plainContext.close();
  }
});
