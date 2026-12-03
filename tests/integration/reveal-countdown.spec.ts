import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { dealCountdownDone, joinAs, newPhone, saveEvidence, vibrations } from '../helpers/phone';

/**
 * Bugfix A1: the synced reveal countdown. When the host taps Reveal every
 * player's phone goes black and counts 3, 2, 1 in step. Playtest #12: then no
 * list of names; the overlay closes and each phone shows its own screen: a
 * victim's killed card (with its attack), everyone else's own card.
 * night.spec.ts covers the basic one-victim path; this spec covers sync, no
 * deaths, two victims, reduced motion and a late phone.
 */

const EVIDENCE = 'production/qa/evidence/anim-a1';
const LABEL = 'Dawn: the night is revealed';
/** 0.5 s lead-in + 3 × 1 s numbers, no result phase (REVEAL_COUNTDOWN). */
const WINDOW_MS = 3500;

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

/**
 * A 5-player room, dealt, Sheriff skipped. The host runs the dashboard and
 * five players join.
 */
async function dealtGame(context: BrowserContext): Promise<{ host: Page; code: string; phones: Record<string, Page> }> {
  await stubVibrate(context);
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  const phones: Record<string, Page> = {};
  for (const n of ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah']) phones[n] = await joinAs(context, code, n);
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

/** What the countdown shows right now: none, lead, 3, 2, 1 (or another phase name). */
const sample = (p: Page) =>
  p.evaluate(() => {
    const el = document.querySelector('[data-testid="synced-countdown"]');
    if (!el) return 'none';
    const phase = el.getAttribute('data-phase') ?? '?';
    if (phase !== 'count') return phase;
    return el.querySelector('.countdown__num')?.textContent?.trim() ?? '?';
  });

/** none and the black lead-in are both "not counting yet"; closed = gone after the numbers. */
const STEP: Record<string, number> = { none: 0, lead: 0, '3': 1, '2': 2, '1': 3, closed: 4 };

/**
 * Samples `pages` together every ~100 ms until each has counted and closed (or
 * `maxMs` passes). Returns one row per sample, one value per page; a page with
 * no overlay after it has shown a number reads "closed".
 */
async function sampleTogether(pages: Page[], maxMs = 8000): Promise<string[][]> {
  const rows: string[][] = [];
  const counted = pages.map(() => false);
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const raw = await Promise.all(pages.map(sample));
    const row = raw.map((v, i) => {
      if (v in STEP && STEP[v] > 0) counted[i] = true;
      return v === 'none' && counted[i] ? 'closed' : v;
    });
    rows.push(row);
    if (row.every((v) => v === 'closed')) break;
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

test('two phones show the same number at the same time: 3, 2, 1, then both close', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, ['Farah']);
  const pair = [phones.Asha, phones.Farah];

  await host.getByRole('button', { name: 'Reveal' }).click();
  const rows = await sampleTogether(pair);

  for (const row of rows) {
    expect(row.every((v) => v in STEP), `unexpected value in ${JSON.stringify(row)}`).toBe(true);
    expect(Math.abs(STEP[row[0]] - STEP[row[1]]), `phones out of step: ${JSON.stringify(row)}`).toBeLessThanOrEqual(1);
  }
  // Each phone went through every number in order (never back, never skipping), then closed: no result screen.
  expect(sequence(rows, 0)).toEqual(['3', '2', '1', 'closed']);
  expect(sequence(rows, 1)).toEqual(['3', '2', '1', 'closed']);
  await expect(phones.Farah.getByRole('heading', { name: 'The wolves got you' })).toBeVisible();
  await expect(phones.Asha.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await expect(phones.Asha.getByText('Farah', { exact: true })).toHaveCount(0);
});

test('no deaths: every phone goes straight back to its card, no message, nobody vibrates', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, []);
  const hostSaw = await watchForOverlay(host);

  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(overlay(phones.Asha)).toBeVisible({ timeout: 5000 });
  for (const p of Object.values(phones)) await expect(overlay(p)).toHaveCount(0, { timeout: 8000 });
  for (const p of Object.values(phones)) {
    await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
    await expect(p.getByText('Everyone survived the night')).toHaveCount(0);
    await expect(p.getByText('The wolves got you')).toHaveCount(0);
    expect(await vibrations(p)).toBe(0);
  }
  await phones.Asha.waitForTimeout(300);
  await saveEvidence(phones.Asha, `${EVIDENCE}/after-reveal-nobody.png`);

  // The host's dashboard never showed the countdown.
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
  expect(await hostSaw()).toBe(false);
  await expect(overlay(host)).toHaveCount(0);
});

test('two victims: each sees its killed card, everyone else its own card, no names anywhere', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await lockNight(host, ['Ben', 'Dev']);
  const hostSaw = await watchForOverlay(host);

  await host.getByRole('button', { name: 'Reveal' }).click();

  // Evidence: a number on screen.
  const asha = phones.Asha;
  await expect(overlay(asha).locator('.countdown__num')).toHaveText('3', { timeout: 5000 });
  await asha.waitForTimeout(250); // past the pulse's fade-in, still well inside the 1 s of "3"
  await saveEvidence(asha, `${EVIDENCE}/countdown-3.png`);

  // Nobody's attack (or vibration) starts while the countdown covers the screen.
  for (const v of [phones.Ben, phones.Dev]) {
    if ((await overlay(v).count()) > 0) expect(await vibrations(v)).toBe(0);
  }
  for (const p of Object.values(phones)) await expect(overlay(p)).toHaveCount(0, { timeout: 8000 });

  for (const v of [phones.Ben, phones.Dev]) {
    await expect(v.getByRole('heading', { name: 'The wolves got you' })).toBeVisible();
    await expect.poll(() => vibrations(v)).toBe(1);
  }
  for (const p of [phones.Asha, phones['Chloé'], phones.Farah]) {
    await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
    await expect(p.getByText('Ben', { exact: true })).toHaveCount(0);
    await expect(p.getByText('Dev', { exact: true })).toHaveCount(0);
    await expect(p.getByText('Killed tonight')).toHaveCount(0);
    expect(await vibrations(p)).toBe(0);
  }
  await phones.Ben.waitForTimeout(1600);
  await saveEvidence(phones.Ben, `${EVIDENCE}/after-reveal-victim.png`);
  await saveEvidence(asha, `${EVIDENCE}/after-reveal-survivor.png`);
  expect(await hostSaw()).toBe(false);
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
});

test('reduced motion: the numbers still show, then the killed card', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  const chloe = phones['Chloé'];
  await chloe.emulateMedia({ reducedMotion: 'reduce' });
  await lockNight(host, ['Chloé']);

  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(overlay(chloe)).toHaveAttribute('data-motion', 'reduced', { timeout: 5000 });
  const rows = await sampleTogether([chloe]);
  expect(sequence(rows, 0)).toEqual(['3', '2', '1', 'closed']);
  await expect(chloe.getByRole('heading', { name: 'The wolves got you' })).toBeVisible();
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

