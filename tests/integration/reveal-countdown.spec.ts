import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import roles from '../../src/game/data/roles.json';

/**
 * Bugfix A1: the synced reveal countdown. When the host taps Reveal every
 * player's phone goes black, counts 3, 2, 1 in step, then shows who was killed
 * (names only) or "Everyone survived the night". night.spec.ts covers the basic
 * one-victim path (Continue, then the victim's attack); this spec covers sync,
 * no deaths, two victims, reduced motion, a late phone and the host modes.
 */

const EVIDENCE = 'production/qa/evidence/anim-a1';
const ROLE_NAMES = [...Object.values(roles).map((r) => r.name), 'Villager'];
const LABEL = 'Dawn: the night is revealed';
/** 0.5 s lead-in + 3 × 1 s numbers + 6 s result (REVEAL_COUNTDOWN). */
const WINDOW_MS = 9500;

async function newPhone(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  return page;
}

/**
 * A2: after the deal every phone (players and host) shows the "Dealing the cards"
 * countdown (3, 2, 1; 3.5 s) over its screen. Call once the dealt screen is there
 * (it renders underneath straight away); waits until the countdown is gone.
 */
async function dealCountdownDone(p: Page): Promise<void> {
  await expect(p.getByRole('dialog', { name: 'Dealing the cards' })).toHaveCount(0, { timeout: 10_000 });
}

async function joinAs(context: BrowserContext, code: string, name: string): Promise<Page> {
  const page = await newPhone(context);
  await page.goto(`/join?code=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join the village' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  await page.getByRole('button', { name: "I'm ready" }).click();
  return page;
}

/** Every page records navigator.vibrate calls instead of buzzing (as in night.spec.ts). */
async function stubVibrate(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const calls: number[][] = [];
    (window as unknown as { __vibrations: number[][] }).__vibrations = calls;
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: (pattern: number[]) => {
        calls.push(pattern);
        return true;
      },
    });
  });
}

const vibrations = (p: Page) => p.evaluate(() => (window as unknown as { __vibrations: number[][] }).__vibrations.length);

/**
 * A 5-player room, dealt, Sheriff skipped. Moderating: the host runs the
 * dashboard and five players join. Playing (`hostName`): the host is dealt a
 * card and four players join.
 */
async function dealtGame(
  context: BrowserContext,
  hostName?: string,
): Promise<{ host: Page; code: string; phones: Record<string, Page> }> {
  await stubVibrate(context);
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  if (hostName) {
    await host.getByRole('radio', { name: /Playing/ }).check();
    await host.getByLabel('Your name').fill(hostName);
  }
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  const names = hostName ? ['Asha', 'Ben', 'Chloé', 'Dev'] : ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah'];
  const phones: Record<string, Page> = {};
  for (const n of names) phones[n] = await joinAs(context, code, n);
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  await host.getByRole('button', { name: /^Start/ }).click();
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  for (const p of Object.values(phones)) await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  for (const p of Object.values(phones)) await dealCountdownDone(p);
  return { host, code, phones };
}

/** Moderating host: Night falls, mark `victims` Killed, lock in. Leaves the host on Dawn, before Reveal. */
async function lockNight(host: Page, victims: string[]): Promise<void> {
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
  for (const v of victims) await host.getByRole('checkbox', { name: `Killed: ${v}` }).check();
  const lock = victims.length === 0 ? 'Lock in — no kills tonight' : `Lock in ${victims.length} ${victims.length === 1 ? 'kill' : 'kills'}`;
  await host.getByRole('button', { name: lock }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Lock in', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Dawn' })).toBeVisible();
}

const overlay = (p: Page) => p.getByRole('dialog', { name: LABEL });

/** What the countdown shows right now: none, lead, 3, 2, 1, result or done. */
const sample = (p: Page) =>
  p.evaluate(() => {
    const el = document.querySelector('[data-testid="synced-countdown"]');
    if (!el) return 'none';
    const phase = el.getAttribute('data-phase') ?? '?';
    if (phase !== 'count') return phase;
    return el.querySelector('.countdown__num')?.textContent?.trim() ?? '?';
  });

/** none and the black lead-in are both "not counting yet". */
const STEP: Record<string, number> = { none: 0, lead: 0, '3': 1, '2': 2, '1': 3, result: 4 };

/**
 * Samples `pages` together every ~100 ms until each shows the result (or
 * `maxMs` passes). Returns one row per sample, one value per page.
 */
async function sampleTogether(pages: Page[], maxMs = 8000): Promise<string[][]> {
  const rows: string[][] = [];
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const row = await Promise.all(pages.map(sample));
    rows.push(row);
    if (row.every((v) => v === 'result')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return rows;
}

/** The distinct values a page went through, without the "not counting yet" ones. */
function sequence(rows: string[][], i: number): string[] {
  const out: string[] = [];
  for (const row of rows) {
    const v = row[i];
    if (v === 'none' || v === 'lead') continue;
    if (out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

/** Records whether the countdown overlay ever appears on `p` from now on. */
async function watchForOverlay(p: Page): Promise<() => Promise<boolean>> {
  await p.evaluate(() => {
    const w = window as unknown as { __countdownSeen: boolean };
    w.__countdownSeen = !!document.querySelector('[data-testid="synced-countdown"]');
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="synced-countdown"]')) w.__countdownSeen = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => p.evaluate(() => (window as unknown as { __countdownSeen: boolean }).__countdownSeen);
}

test('two phones show the same number at the same time: 3, 2, 1, then the result', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, ['Farah']);
  const pair = [phones.Asha, phones.Farah];

  await host.getByRole('button', { name: 'Reveal' }).click();
  const rows = await sampleTogether(pair);

  for (const row of rows) {
    expect(row.every((v) => v in STEP), `unexpected value in ${JSON.stringify(row)}`).toBe(true);
    expect(Math.abs(STEP[row[0]] - STEP[row[1]]), `phones out of step: ${JSON.stringify(row)}`).toBeLessThanOrEqual(1);
  }
  // Each phone went through every number in order (never back, never skipping), then the result.
  expect(sequence(rows, 0)).toEqual(['3', '2', '1', 'result']);
  expect(sequence(rows, 1)).toEqual(['3', '2', '1', 'result']);
  for (const p of pair) await expect(overlay(p).getByText('Farah')).toBeVisible();
});

test('no deaths: every phone shows "Everyone survived the night" and nobody vibrates', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, []);
  const hostSaw = await watchForOverlay(host);

  await host.getByRole('button', { name: 'Reveal' }).click();
  for (const p of Object.values(phones)) {
    await expect(overlay(p).getByText('Everyone survived the night')).toBeVisible({ timeout: 8000 });
    await expect(overlay(p).getByText('Killed tonight')).toHaveCount(0);
  }
  await phones.Asha.waitForTimeout(300); // let the result fade in
  await phones.Asha.screenshot({ path: `${EVIDENCE}/result-nobody.png` });

  // Close it (Continue on one phone, Escape on another, the rest time out) and check nobody buzzed.
  await overlay(phones.Asha).getByRole('button', { name: 'Continue' }).click();
  await overlay(phones.Ben).press('Escape');
  for (const p of [phones.Asha, phones.Ben]) await expect(overlay(p)).toHaveCount(0);
  for (const p of Object.values(phones)) await expect(overlay(p)).toHaveCount(0, { timeout: 8000 });
  await phones.Asha.waitForTimeout(1500);
  for (const p of Object.values(phones)) {
    await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
    await expect(p.getByText('The wolves got you')).toHaveCount(0);
    expect(await vibrations(p)).toBe(0);
  }

  // The moderating host's dashboard never showed the countdown.
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
  expect(await hostSaw()).toBe(false);
  await expect(overlay(host)).toHaveCount(0);
});

test('two victims: both names on every phone, never a role', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, ['Ben', 'Dev']);
  const hostSaw = await watchForOverlay(host);

  await host.getByRole('button', { name: 'Reveal' }).click();

  // Evidence: a number on screen.
  const asha = phones.Asha;
  await expect(overlay(asha).locator('.countdown__num')).toHaveText('3', { timeout: 5000 });
  await asha.waitForTimeout(250); // past the pulse's fade-in, still well inside the 1 s of "3"
  await asha.screenshot({ path: `${EVIDENCE}/countdown-3.png` });

  for (const p of Object.values(phones)) {
    const dialog = overlay(p);
    await expect(dialog.getByText('Killed tonight')).toBeVisible({ timeout: 8000 });
    await expect(dialog.getByText('Ben', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Dev', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    const text = await dialog.innerText();
    for (const role of ROLE_NAMES) expect(text, `role "${role}" in the overlay`).not.toContain(role);
    // Nobody's attack (or vibration) starts while the countdown covers the screen.
    expect(await vibrations(p)).toBe(0);
  }
  await asha.waitForTimeout(300);
  await asha.screenshot({ path: `${EVIDENCE}/result-killed.png` });

  // The victims' attacks start once they close it.
  for (const v of [phones.Ben, phones.Dev]) {
    await overlay(v).getByRole('button', { name: 'Continue' }).click();
    await expect(v.getByRole('heading', { name: 'The wolves got you' })).toBeVisible();
    await expect.poll(() => vibrations(v)).toBe(1);
  }
  expect(await hostSaw()).toBe(false);
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
});

test('reduced motion: the numbers and the result still show', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  const chloe = phones['Chloé'];
  await chloe.emulateMedia({ reducedMotion: 'reduce' });
  await lockNight(host, ['Asha']);

  await host.getByRole('button', { name: 'Reveal' }).click();
  const rows = await sampleTogether([chloe]);
  expect(sequence(rows, 0)).toEqual(['3', '2', '1', 'result']);
  const dialog = overlay(chloe);
  await expect(dialog).toHaveAttribute('data-motion', 'reduced');
  await expect(dialog.getByText('Killed tonight')).toBeVisible();
  await expect(dialog.getByText('Asha', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Continue' })).toBeVisible();
});

test('a phone that loads after the countdown sees no overlay, only its normal screen', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, ['Farah']);
  const late = { victim: phones.Farah, bystander: phones.Asha };
  // From the very start of each reload, record whether the overlay ever appears.
  for (const p of Object.values(late)) {
    await p.addInitScript(() => {
      const w = window as unknown as { __countdownSeen: boolean };
      w.__countdownSeen = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="synced-countdown"]')) w.__countdownSeen = true;
      }).observe(document, { childList: true, subtree: true });
    });
  }

  const revealedAt = Date.now();
  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
  await host.waitForTimeout(Math.max(0, WINDOW_MS + 1000 - (Date.now() - revealedAt)));

  for (const p of Object.values(late)) await p.reload();
  await expect(late.victim.getByRole('heading', { name: 'The wolves got you' })).toBeVisible();
  await expect(late.bystander.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await late.victim.waitForTimeout(1000);
  for (const p of Object.values(late)) {
    await expect(overlay(p)).toHaveCount(0);
    expect(await p.evaluate(() => (window as unknown as { __countdownSeen: boolean }).__countdownSeen)).toBe(false);
  }
});

test('a playing host sees the countdown on /host', async ({ context }) => {
  const { host, code, phones } = await dealtGame(context, 'Hosta');
  await expect(host.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();

  // A playing host has no dashboard, so there is no Reveal button to tap: write the
  // shared reveal record the reducer's `reveal` would write (nobody died, server time),
  // through the memory backend's channel, as one more tab would.
  await phones.Asha.evaluate((roomCode) => {
    const ch = new BroadcastChannel('werewolf-companion-memory');
    ch.postMessage({
      type: 'request',
      from: crypto.randomUUID(),
      reqId: crypto.randomUUID(),
      op: { kind: 'update', writes: { [`rooms/${roomCode}/reveal`]: { at: { '.sv': 'timestamp' } } } },
    });
    setTimeout(() => ch.close(), 1000);
  }, code);

  const rows = await sampleTogether([host, phones.Asha]);
  for (const row of rows) {
    expect(Math.abs(STEP[row[0]] - STEP[row[1]]), `host and player out of step: ${JSON.stringify(row)}`).toBeLessThanOrEqual(1);
  }
  expect(sequence(rows, 0)).toEqual(['3', '2', '1', 'result']);
  await expect(overlay(host).getByText('Everyone survived the night')).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible(); // still mounted underneath

  await overlay(host).press('Escape');
  await expect(overlay(host)).toHaveCount(0);
  await expect(host.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await expect(host.getByRole('button', { name: 'Your card, face down. Tap to reveal.' })).toBeVisible();
});
