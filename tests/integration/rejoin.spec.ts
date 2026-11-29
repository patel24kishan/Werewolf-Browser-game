import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * B2: "Rejoin game XXXX" on Start for the phone that hosts a room.
 *
 * The host's room code is kept in localStorage (`ww-last-host-room`); Start shows
 * the button only when that room still exists and its `meta.hostId` is this tab's
 * guest id. It clears the key silently once the room is gone, and only hides the
 * button when another guest is the host (src/ui/useRejoinableRoom.ts).
 *
 * The memory backend keeps the database in the open tabs' memory, so tests that
 * reload or navigate the host page keep a "keeper" tab open on Start to hold it.
 * The keeper never signs in, so it has no guest id and leaves the key alone.
 */

const EVIDENCE = 'production/qa/evidence/bug-b2';
const KEY = 'ww-last-host-room';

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

/** A tab on Start that holds the in-memory database across the host's navigations. */
async function keeper(context: BrowserContext): Promise<Page> {
  const page = await newPhone(context);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create session' })).toBeVisible();
  return page;
}

async function createSession(context: BrowserContext): Promise<{ host: Page; code: string }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await expect(host.getByRole('img', { name: `QR code to join game ${code}` })).toBeVisible();
  return { host, code };
}

async function joinAs(context: BrowserContext, code: string, name: string): Promise<Page> {
  const page = await newPhone(context);
  await page.goto(`/join?code=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join the village' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  return page;
}

function savedCode(page: Page): Promise<string | null> {
  return page.evaluate((key) => window.localStorage.getItem(key), KEY);
}

const rejoinButton = (page: Page) => page.getByRole('button', { name: /^Rejoin game/ });

test('host returns to Start: Rejoin game XXXX sits above Create session and leads back to the host view', async ({ context }) => {
  await keeper(context);
  const { host, code } = await createSession(context);
  await expect.poll(() => savedCode(host)).toBe(code);

  await host.goto('/');
  const rejoin = host.getByRole('button', { name: `Rejoin game ${code}` });
  await expect(rejoin).toBeVisible();
  const create = host.getByRole('button', { name: 'Create session' });
  const join = host.getByRole('button', { name: 'Join game', exact: true });
  await expect(create).toBeVisible();
  await expect(join).toBeVisible();
  const rejoinBox = (await rejoin.boundingBox())!;
  const createBox = (await create.boundingBox())!;
  expect(rejoinBox.y + rejoinBox.height).toBeLessThanOrEqual(createBox.y);
  await host.waitForTimeout(300);
  await host.screenshot({ path: `${EVIDENCE}/start-rejoin.png` });

  await rejoin.click();
  await expect(host).toHaveURL(new RegExp(`/host\\?code=${code}$`));
  await expect(host.getByRole('img', { name: `QR code to join game ${code}` })).toBeVisible();
  await expect(host.getByText('Players join with this code')).toBeVisible();
  await host.waitForTimeout(500);
  await expect(host).not.toHaveURL(/\/play/);
});

test('another tab in the same browser never sees Rejoin for a room it does not host', async ({ context }) => {
  // localStorage is shared by every tab of a context, the guest id is per tab.
  const fresh = await keeper(context); // opened before the host saves the key; no guest id
  const { host, code } = await createSession(context);
  await expect.poll(() => savedCode(host)).toBe(code);

  // (a) A tab with no guest id: no button, and the key is kept (the hook stops before reading the room).
  await fresh.reload();
  await expect(fresh.getByRole('button', { name: 'Create session' })).toBeVisible();
  await fresh.waitForTimeout(500);
  await expect(rejoinButton(fresh)).toHaveCount(0);
  expect(await savedCode(fresh)).toBe(code);

  // (b) A tab with its own guest id (a player who joined): no button, because hostId does not match
  // that tab's guest id, but the shared key is KEPT so the real host does not lose Rejoin.
  const player = await joinAs(context, code, 'Asha');
  await player.goto('/');
  await expect(player.getByRole('button', { name: 'Create session' })).toBeVisible();
  await player.waitForTimeout(500);
  await expect(rejoinButton(player)).toHaveCount(0);
  expect(await savedCode(player)).toBe(code);

  // The real host's Start still offers Rejoin.
  await host.goto('/');
  await expect(host.getByRole('button', { name: `Rejoin game ${code}` })).toBeVisible();
});

test('after End session, Start shows no Rejoin and the key is gone', async ({ context }) => {
  const { host, code } = await createSession(context);
  await expect.poll(() => savedCode(host)).toBe(code);
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  const phones: Page[] = [];
  for (const n of ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah']) {
    const p = await joinAs(context, code, n);
    await p.getByRole('button', { name: "I'm ready" }).click();
    phones.push(p);
  }
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  await host.getByRole('button', { name: /^Start/ }).click();
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();

  await host.getByRole('button', { name: 'End game' }).click();
  await host.getByRole('dialog', { name: 'End this game?' }).getByRole('button', { name: 'End game' }).click();
  await expect(host.getByRole('heading', { name: 'Another round?' })).toBeVisible();
  await host.getByRole('button', { name: 'End session' }).click();
  await host.getByRole('dialog', { name: 'End the session for everyone?' }).getByRole('button', { name: 'End session' }).click();

  await expect(host).toHaveURL(/\/$/);
  await expect(host.getByRole('button', { name: 'Create session' })).toBeVisible();
  expect(await savedCode(host)).toBeNull();
  await host.waitForTimeout(500);
  await expect(rejoinButton(host)).toHaveCount(0);

  // Still nothing after a reload (the players' tabs keep the database alive).
  await host.reload();
  await expect(host.getByRole('button', { name: 'Create session' })).toBeVisible();
  await host.waitForTimeout(500);
  await expect(rejoinButton(host)).toHaveCount(0);
  expect(await savedCode(host)).toBeNull();
});

test('a room lost from the database (no tab kept it) clears the saved code silently on Start', async ({ context }) => {
  // Only the host tab holds the in-memory database, so navigating away loses the room.
  const { host, code } = await createSession(context);
  await expect.poll(() => savedCode(host)).toBe(code);

  await host.goto('/');
  await expect(host.getByRole('button', { name: 'Create session' })).toBeVisible();
  await expect.poll(() => savedCode(host)).toBeNull();
  await expect(rejoinButton(host)).toHaveCount(0);
  await expect(host.locator('.notice')).toHaveCount(0); // no error shown (the empty role=alert is Next's route announcer)
});
