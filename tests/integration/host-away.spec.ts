import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * B1: players see "Host disconnected" while the host's phone is away.
 *
 * The host keeps `meta/hostOnline` true with an onDisconnect that writes false
 * (src/net/room.ts). In the memory backend a tab's onDisconnect writes run when
 * its member lock is released (the tab closed, reloaded or crashed); the leader
 * tab applies them, and when the host tab itself was the leader the next tab
 * takes over first and then fires them. The players' tabs keep the in-memory
 * database alive, so no separate keeper tab is needed.
 *
 * Players' /play wraps the screen in HostAwayOverlay: the overlay shows once
 * the flag has read false for HOST_AWAY_DELAY_MS (3000 ms), and goes away as
 * soon as it reads true again. The screen underneath stays mounted.
 *
 * "Host returns" opens a NEW tab with the closed tab's guest id: the memory
 * backend keeps the guest id per tab in sessionStorage (`werewolf.guestId`), so
 * the test copies it into the new tab before the app loads. That is what a
 * real host's phone does on Firebase (its anonymous identity survives a closed
 * tab). A separate test covers a quick host reload, which must never flash it.
 */

const EVIDENCE = 'production/qa/evidence/bug-b1';
const GUEST_ID_KEY = 'werewolf.guestId';
const HOST_AWAY_DELAY_MS = 3000;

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

/** A moderating host in the lobby of a 5-player room. */
async function lobby(context: BrowserContext): Promise<{ host: Page; code: string }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await expect(host.getByRole('img', { name: `QR code to join game ${code}` })).toBeVisible();
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  return { host, code };
}

/** A moderating host plus five dealt players, every card face down. */
async function dealtGame(context: BrowserContext): Promise<{ host: Page; code: string; phones: Page[] }> {
  const { host, code } = await lobby(context);
  const phones: Page[] = [];
  for (const n of ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah']) phones.push(await joinAs(context, code, n));
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  await host.getByRole('button', { name: /^Start/ }).click();
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();
  for (const p of phones) await expect(faceDown(p)).toBeVisible();
  for (const p of phones) await dealCountdownDone(p);
  return { host, code, phones };
}

const faceDown = (p: Page) => p.getByRole('button', { name: 'Your card, face down. Tap to reveal.' });
const faceUp = (p: Page) => p.getByRole('button', { name: /^Your card: .+\. Tap to hide\.$/ });
/** The card by CSS, so it is found even while the screen underneath is `inert`. */
const cardUnder = (p: Page) => p.locator('.host-away-under [aria-label^="Your card"]');

const overlay = (p: Page) => p.getByTestId('host-away');

async function expectOverlay(p: Page, timeout = 7000) {
  const o = overlay(p);
  await expect(o).toBeVisible({ timeout });
  await expect(o).toHaveAttribute('role', 'status');
  await expect(o.getByRole('heading', { name: 'Host disconnected' })).toBeVisible();
  await expect(o).toContainText('Waiting for the host to rejoin. Keep this screen open — your card is safe.');
}

const guestIdOf = (p: Page) => p.evaluate((key) => sessionStorage.getItem(key), GUEST_ID_KEY);

/** Opens a new tab with `guestId` as its per-tab identity (set before any app script runs). */
async function phoneWithIdentity(context: BrowserContext, guestId: string): Promise<Page> {
  const page = await newPhone(context);
  await page.addInitScript(
    ([key, id]) => {
      if (sessionStorage.getItem(key) === null) sessionStorage.setItem(key, id);
    },
    [GUEST_ID_KEY, guestId] as const,
  );
  return page;
}

test('dealt game: host tab closes, every player sees "Host disconnected" over their card; host returns and it goes away', async ({ context }) => {
  const { host, code, phones } = await dealtGame(context);

  // Two players have their card face up when the host leaves.
  await faceDown(phones[0]).click();
  await expect(faceUp(phones[0])).toHaveAttribute('aria-pressed', 'true');
  const shownRole = await faceUp(phones[0]).getAttribute('aria-label');
  await faceDown(phones[3]).click();
  await expect(faceUp(phones[3])).toBeVisible();
  for (const p of phones) await expect(overlay(p)).toHaveCount(0);

  const hostId = await guestIdOf(host);
  expect(hostId).toBeTruthy();

  const closedAt = Date.now();
  await host.close();

  await expectOverlay(phones[0]);
  const shownAfter = Date.now() - closedAt;
  // The flag only turns false after the close, and the overlay waits HOST_AWAY_DELAY_MS on top.
  expect(shownAfter).toBeGreaterThanOrEqual(HOST_AWAY_DELAY_MS - 100);
  expect(shownAfter).toBeLessThan(7000);
  for (const p of phones) await expectOverlay(p, 3000);

  // The card is still there underneath, unchanged, and the screen is inert.
  for (const p of phones) {
    await expect(cardUnder(p)).toHaveCount(1);
    await expect(p.locator('.host-away-under')).toHaveAttribute('inert', '');
  }
  await expect(cardUnder(phones[0])).toHaveAttribute('aria-pressed', 'true');
  await expect(cardUnder(phones[0])).toHaveAttribute('aria-label', shownRole!);
  await expect(cardUnder(phones[3])).toHaveAttribute('aria-pressed', 'true');
  await expect(cardUnder(phones[1])).toHaveAttribute('aria-pressed', 'false');

  await phones[0].waitForTimeout(400);
  await phones[0].screenshot({ path: `${EVIDENCE}/player-host-away.png` });

  // The host comes back in a new tab with the same guest identity.
  const back = await phoneWithIdentity(context, hostId!);
  await back.goto(`/host?code=${code}`);
  // The "skipped the Sheriff" choice is kept per tab (sessionStorage, src/host/sheriff/sheriffStep.ts),
  // so a brand-new tab asks again; either way this is the host's dealt-game view.
  await expect(back.getByRole('heading', { name: /^(Cards dealt|Who's the Sheriff\?)$/ })).toBeVisible();
  expect(await guestIdOf(back)).toBe(hostId);
  await expect(overlay(back)).toHaveCount(0);

  for (const p of phones) await expect(overlay(p)).toHaveCount(0, { timeout: 5000 });
  // Same card state as before the host left, and the screen is usable again.
  await expect(faceUp(phones[0])).toHaveAttribute('aria-label', shownRole!);
  await expect(faceUp(phones[3])).toHaveAttribute('aria-pressed', 'true');
  for (const i of [1, 2, 4]) await expect(faceDown(phones[i])).toHaveAttribute('aria-pressed', 'false');
  await expect(phones[0].locator('.host-away-under')).not.toHaveAttribute('inert', /.*/);

  await phones[0].waitForTimeout(400);
  await phones[0].screenshot({ path: `${EVIDENCE}/player-host-back.png` });

  // Tapping works again once the host is back.
  await faceUp(phones[3]).click();
  await expect(faceDown(phones[3])).toHaveAttribute('aria-pressed', 'false');
});

test('a quick host reload never shows the overlay to players', async ({ context }) => {
  const { host, phones } = await dealtGame(context);
  await faceDown(phones[0]).click();
  await expect(faceUp(phones[0])).toBeVisible();

  // Watch every player's page for the overlay appearing at any moment.
  for (const p of phones) {
    await p.evaluate(() => {
      const w = window as unknown as { __hostAwaySeen: boolean };
      w.__hostAwaySeen = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="host-away"]')) w.__hostAwaySeen = true;
      }).observe(document.body, { childList: true, subtree: true });
    });
  }
  // Listen to the memory backend's commits on one player's page, to prove the flag really
  // went false during the reload (so it is the 3 s delay that keeps the overlay away).
  await phones[1].evaluate(() => {
    const w = window as unknown as { __hostOnlineWrites: unknown[] };
    w.__hostOnlineWrites = [];
    const ch = new BroadcastChannel('werewolf-companion-memory');
    ch.onmessage = (e: MessageEvent) => {
      const commit = (e.data as { type?: string; commit?: { writes?: Array<[string, unknown]> } })?.commit;
      if ((e.data as { type?: string })?.type !== 'commit' || !commit?.writes) return;
      for (const [path, value] of commit.writes) if (path.endsWith('/meta/hostOnline')) w.__hostOnlineWrites.push(value);
    };
  });
  const hostOnlineWrites = () => phones[1].evaluate(() => (window as unknown as { __hostOnlineWrites: unknown[] }).__hostOnlineWrites);

  const startedAt = Date.now();
  await host.reload();
  await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();
  const reloadMs = Date.now() - startedAt;
  expect(reloadMs, 'the reload itself must be quick for this check to mean anything').toBeLessThan(HOST_AWAY_DELAY_MS - 500);

  // The reload flipped the flag off, then the reloaded host turned it back on.
  // (The host may write `true` more than once while it re-registers, so only the order is checked.)
  await expect
    .poll(async () => {
      const writes = await hostOnlineWrites();
      const firstFalse = writes.indexOf(false);
      return firstFalse >= 0 && writes.length > firstFalse + 1 && writes[writes.length - 1] === true;
    })
    .toBe(true);

  // Well past the delay: had the flag stayed false, the overlay would be up by now.
  await phones[0].waitForTimeout(HOST_AWAY_DELAY_MS + 1500);
  for (const p of phones) {
    await expect(overlay(p)).toHaveCount(0);
    expect(await p.evaluate(() => (window as unknown as { __hostAwaySeen: boolean }).__hostAwaySeen)).toBe(false);
  }
  await expect(faceUp(phones[0])).toHaveAttribute('aria-pressed', 'true');
});

test('lobby: players waiting in the lobby see the overlay when the host tab closes', async ({ context }) => {
  const { host, code } = await lobby(context);
  const players: Page[] = [];
  for (const n of ['Asha', 'Ben']) players.push(await joinAs(context, code, n));
  for (const p of players) {
    await expect(p.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
    await expect(overlay(p)).toHaveCount(0);
  }

  await host.close();
  for (const p of players) await expectOverlay(p);
  // The lobby is still there underneath.
  for (const p of players) {
    await expect(p.locator('.host-away-under').getByRole('heading', { name: 'Waiting for the village', includeHidden: true })).toHaveCount(1);
  }
});
