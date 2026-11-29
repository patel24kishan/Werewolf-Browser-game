import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Bugfix A2: the synced deal countdown. When the host deals, every phone (the
 * players, a playing host, and a moderating host before the Sheriff step or
 * the dashboard) goes black and counts 3, 2, 1 in step (0.5 s lead-in + 1 s per
 * number = 3.5 s from the server deal time, no result phase), then shows its
 * normal screen. The screen underneath stays mounted but inert. A phone that
 * loads after the window goes straight to its card, with `data-arrived-live`
 * "false" on `.cardscreen` ("true" after a live countdown).
 */

const EVIDENCE = 'production/qa/evidence/anim-a2';
const DEAL = 'Dealing the cards';
const REVEAL = 'Dawn: the night is revealed';
/** 0.5 s lead-in + 3 × 1 s numbers (DEAL_COUNTDOWN). */
const WINDOW_MS = 3500;

async function newPhone(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  return page;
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

/**
 * A 5-player room in the lobby, everyone ready, Start enabled (not dealt yet).
 * Moderating: five players join. Playing (`hostName`): the host plays and four join.
 */
async function readyLobby(
  context: BrowserContext,
  hostName?: string,
): Promise<{ host: Page; code: string; phones: Record<string, Page> }> {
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
  return { host, code, phones };
}

const start = (host: Page) => host.getByRole('button', { name: /^Start/ }).click();
const dealDialog = (p: Page) => p.getByRole('dialog', { name: DEAL });
const faceDown = (p: Page) => p.getByRole('button', { name: 'Your card, face down. Tap to reveal.' });
/** The card area by CSS, so it is found while the screen underneath is `inert`. */
const cardArea = (p: Page) => p.locator('.cardscreen');

/** What the deal countdown shows right now: none, lead, 3, 2, 1 (and the motion mode, if showing). */
const sample = (p: Page) =>
  p.evaluate((label) => {
    const el = document.querySelector(`[data-testid="synced-countdown"][aria-label="${label}"]`);
    if (!el) return { value: 'none', motion: null as string | null };
    const motion = el.getAttribute('data-motion');
    const phase = el.getAttribute('data-phase') ?? '?';
    if (phase !== 'count') return { value: phase, motion };
    return { value: el.querySelector('.countdown__num')?.textContent?.trim() ?? '?', motion };
  }, DEAL);

/** "Not counting yet" (none before the deal, the black lead-in) is 0; after the numbers it is 4. */
const STEP: Record<string, number> = { lead: 0, '3': 1, '2': 2, '1': 3 };

/**
 * Samples `pages` together every ~100 ms until each has counted down and the
 * countdown is gone (or `maxMs` passes). One row per sample, one value per page.
 */
async function sampleTogether(pages: Page[], maxMs = 8000): Promise<{ value: string; motion: string | null }[][]> {
  const rows: { value: string; motion: string | null }[][] = [];
  const seenCount = pages.map(() => false);
  const t = Date.now();
  while (Date.now() - t < maxMs) {
    const row = await Promise.all(pages.map(sample));
    rows.push(row);
    row.forEach((s, i) => {
      if (s.value in STEP && s.value !== 'lead') seenCount[i] = true;
    });
    if (row.every((s, i) => seenCount[i] && s.value === 'none')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return rows;
}

/** The numbers a page went through, in order, without repeats (lead-in and none left out). */
function sequence(rows: { value: string }[][], i: number): string[] {
  const out: string[] = [];
  for (const row of rows) {
    const v = row[i].value;
    if (v === 'none' || v === 'lead') continue;
    if (out[out.length - 1] !== v) out.push(v);
  }
  return out;
}

/** Each row's step on page i: 0 before counting, 1..3 for 3..1, 4 once gone after counting. */
function steps(rows: { value: string }[][], i: number): number[] {
  let counted = false;
  return rows.map((row) => {
    const v = row[i].value;
    if (v === '3' || v === '2' || v === '1') counted = true;
    if (v === 'none') return counted ? 4 : 0;
    return STEP[v] ?? -1;
  });
}

function expectInStep(rows: { value: string }[][], a: number, b: number, what: string): void {
  const sa = steps(rows, a);
  const sb = steps(rows, b);
  for (let k = 0; k < rows.length; k++) {
    expect(sa[k], `unexpected value on ${what} [${a}]: ${JSON.stringify(rows[k])}`).toBeGreaterThanOrEqual(0);
    expect(sb[k], `unexpected value on ${what} [${b}]: ${JSON.stringify(rows[k])}`).toBeGreaterThanOrEqual(0);
    expect(Math.abs(sa[k] - sb[k]), `${what} out of step: ${JSON.stringify(rows[k])}`).toBeLessThanOrEqual(1);
  }
}

/** From the very next load of `p` on, records whether the deal countdown ever appears. */
async function watchFromLoad(p: Page): Promise<void> {
  await p.addInitScript((label) => {
    const w = window as unknown as { __dealSeen: boolean };
    w.__dealSeen = false;
    new MutationObserver(() => {
      if (document.querySelector(`[data-testid="synced-countdown"][aria-label="${label}"]`)) w.__dealSeen = true;
    }).observe(document, { childList: true, subtree: true });
  }, DEAL);
}

test('two players and the moderating host count 3, 2, 1 in step, then the card face down and the Sheriff step', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const pages = [phones.Asha, phones.Ben, host];

  await start(host);
  const rows = await sampleTogether(pages);

  for (let i = 0; i < pages.length; i++) expect(sequence(rows, i), `sequence on page ${i}`).toEqual(['3', '2', '1']);
  expectInStep(rows, 0, 1, 'the two players');
  expectInStep(rows, 0, 2, 'player and host');

  for (const p of [phones.Asha, phones.Ben]) {
    await expect(dealDialog(p)).toHaveCount(0);
    await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
    await expect(faceDown(p)).toHaveAttribute('aria-pressed', 'false');
  }
  await expect(dealDialog(host)).toHaveCount(0);
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  // Every other player is past it too.
  for (const n of ['Chloé', 'Dev', 'Farah']) await expect(dealDialog(phones[n])).toHaveCount(0);
});

test('data-arrived-live is "true" after a live countdown and "false" after a reload past the window', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const asha = phones.Asha;
  const ben = phones.Ben;

  const dealtAt = Date.now();
  await start(host);
  const dialog = dealDialog(asha);
  await expect(dialog).toBeVisible();
  // Covered: the card is mounted underneath, inert, and has not "arrived live" yet.
  await expect(asha.locator('.countdown-under').first()).toHaveAttribute('inert', '');
  await expect(cardArea(asha)).toHaveAttribute('data-arrived-live', 'false');

  // Evidence: a number on screen.
  await expect(dialog.locator('.countdown__num')).toHaveText('2', { timeout: 5000 });
  await asha.waitForTimeout(250); // past the pulse's fade-in, still well inside the 1 s of "2"
  await asha.screenshot({ path: `${EVIDENCE}/deal-countdown-2.png` });

  await expect(dialog).toHaveCount(0, { timeout: 5000 });
  await expect(cardArea(asha)).toHaveAttribute('data-arrived-live', 'true');
  await expect(asha.locator('.countdown-under').first()).not.toHaveAttribute('inert', /.*/);
  await expect(faceDown(asha)).toBeVisible();
  await asha.waitForTimeout(600);
  await asha.screenshot({ path: `${EVIDENCE}/card-after-deal.png` });

  // A reload well past the window: no countdown at all, straight to the card, not "live".
  await expect(dealDialog(ben)).toHaveCount(0);
  await ben.waitForTimeout(Math.max(0, WINDOW_MS + 1000 - (Date.now() - dealtAt)));
  await watchFromLoad(ben);
  await ben.reload();
  await expect(faceDown(ben)).toBeVisible();
  await expect(cardArea(ben)).toHaveAttribute('data-arrived-live', 'false');
  await ben.waitForTimeout(1000);
  await expect(dealDialog(ben)).toHaveCount(0);
  expect(await ben.evaluate(() => (window as unknown as { __dealSeen: boolean }).__dealSeen)).toBe(false);
  await expect(cardArea(ben)).toHaveAttribute('data-arrived-live', 'false');
});

test('a playing host sees the countdown on /host and then their own card', async ({ context }) => {
  const { host, phones } = await readyLobby(context, 'Hosta');

  await start(host);
  const rows = await sampleTogether([host, phones.Asha]);
  expect(sequence(rows, 0)).toEqual(['3', '2', '1']);
  expect(sequence(rows, 1)).toEqual(['3', '2', '1']);
  expectInStep(rows, 0, 1, 'playing host and player');

  await expect(dealDialog(host)).toHaveCount(0);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await expect(host.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await expect(host.getByText('Hosta', { exact: true })).toBeVisible();
  await expect(faceDown(host)).toHaveAttribute('aria-pressed', 'false');
  await expect(cardArea(host)).toHaveAttribute('data-arrived-live', 'true');
  await expect(dealDialog(host)).toHaveCount(0);
});

test('reduced motion: the numbers still show', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const chloe = phones['Chloé'];
  await chloe.emulateMedia({ reducedMotion: 'reduce' });

  await start(host);
  const rows = await sampleTogether([chloe]);
  expect(sequence(rows, 0)).toEqual(['3', '2', '1']);
  const motions = new Set(rows.map((r) => r[0].motion).filter((m) => m !== null));
  expect([...motions]).toEqual(['reduced']);
  await expect(dealDialog(chloe)).toHaveCount(0);
  await expect(faceDown(chloe)).toBeVisible();
});

test('the reveal countdown and the deal countdown never show together', async ({ context }) => {
  const { host, code, phones } = await readyLobby(context);
  const players = Object.values(phones);
  // On every player's page: record whether each countdown appeared, and whether both were ever up at once.
  for (const p of players) {
    await p.evaluate(
      ([deal, reveal]) => {
        const w = window as unknown as { __cd: { deal: boolean; reveal: boolean; both: boolean } };
        w.__cd = { deal: false, reveal: false, both: false };
        const check = () => {
          const labels = [...document.querySelectorAll('[data-testid="synced-countdown"]')].map((el) => el.getAttribute('aria-label'));
          const d = labels.includes(deal);
          const r = labels.includes(reveal);
          if (d) w.__cd.deal = true;
          if (r) w.__cd.reveal = true;
          if (d && r) w.__cd.both = true;
        };
        check();
        new MutationObserver(check).observe(document.body, { childList: true, subtree: true, attributes: true });
      },
      [DEAL, REVEAL] as const,
    );
  }
  const record = (p: Page) => p.evaluate(() => (window as unknown as { __cd: { deal: boolean; reveal: boolean; both: boolean } }).__cd);
  const resetSeen = async (p: Page) => p.evaluate(() => Object.assign((window as unknown as { __cd: object }).__cd, { deal: false, reveal: false }));

  // 1. The normal order: deal countdown, then a night, then the reveal countdown.
  await start(host);
  for (const p of players) await expect(dealDialog(p)).toHaveCount(0, { timeout: 10_000 });
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
  await host.getByRole('button', { name: 'Lock in — no kills tonight' }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Lock in', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Dawn' })).toBeVisible();
  for (const p of players) {
    const seen = await record(p);
    expect(seen.deal).toBe(true);
    expect(seen.reveal).toBe(false);
    await resetSeen(p);
  }
  await host.getByRole('button', { name: 'Reveal' }).click();
  for (const p of players) {
    await expect(p.getByRole('dialog', { name: REVEAL }).getByText('Everyone survived the night')).toBeVisible({ timeout: 8000 });
    await expect(dealDialog(p)).toHaveCount(0);
  }
  for (const p of players) {
    const seen = await record(p);
    expect(seen.reveal, 'the reveal countdown showed').toBe(true);
    expect(seen.deal, 'the deal countdown came back with the reveal').toBe(false);
    expect(seen.both, 'both countdowns at once').toBe(false);
  }

  // 2. Even a reveal record landing during a deal countdown replaces it rather than stacking.
  //    End the game and deal again (Keep me), then write a reveal while the new deal counts down.
  await host.getByRole('button', { name: 'End game' }).click();
  await host.getByRole('dialog', { name: 'End this game?' }).getByRole('button', { name: 'End game' }).click();
  await expect(host.getByRole('heading', { name: 'Another round?' })).toBeVisible();
  await host.getByRole('radio', { name: 'Keep me' }).check();
  await host.getByRole('button', { name: 'Set up next game' }).click();
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  for (const p of players) await p.getByRole('button', { name: "I'm ready" }).click();
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  for (const p of players) await resetSeen(p);

  await start(host);
  await expect(dealDialog(phones.Asha)).toBeVisible();
  // Write the shared reveal record (nobody died, server time) through the memory backend's channel.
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
  for (const p of players) {
    await expect(p.getByRole('dialog', { name: REVEAL })).toBeVisible({ timeout: 8000 });
    await expect(dealDialog(p)).toHaveCount(0);
  }
  for (const p of players) {
    const seen = await record(p);
    expect(seen.reveal).toBe(true);
    expect(seen.both, 'both countdowns at once').toBe(false);
  }
});
