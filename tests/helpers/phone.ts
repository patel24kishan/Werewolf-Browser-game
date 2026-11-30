/**
 * Shared Playwright helpers for the browser specs in tests/integration: one
 * phone per page (the memory backend keeps a guest id per tab), joining,
 * the deal countdown, the card locators and QA screenshots.
 *
 * Only helpers that were identical in every spec live here. A spec that needs
 * a different version (another `joinAs`, `createSession` or `dealtGame`)
 * keeps its own.
 */
import { expect, type BrowserContext, type Page, type PageScreenshotOptions } from '@playwright/test';

/**
 * True when the run should save QA screenshots to production/qa/evidence.
 * Off by default, so a normal test run leaves the committed screenshots alone.
 * PowerShell: `$env:EVIDENCE='1'; npm run test:integration`
 */
export const SAVE_EVIDENCE = process.env.EVIDENCE === '1';

/** Saves a QA screenshot of `page` to `path`, only when `SAVE_EVIDENCE` is on. */
export async function saveEvidence(page: Page, path: string, options: Omit<PageScreenshotOptions, 'path'> = {}): Promise<void> {
  if (SAVE_EVIDENCE) await page.screenshot({ ...options, path });
}

/** A new tab sized like a phone (390 × 844). Each tab is its own guest. */
export async function newPhone(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  return page;
}

/**
 * A2: after the deal every phone (players and host) shows the "Dealing the cards"
 * countdown (3, 2, 1; 3.5 s) over its screen. Call once the dealt screen is there
 * (it renders underneath straight away); waits until the countdown is gone.
 */
export async function dealCountdownDone(p: Page): Promise<void> {
  await expect(p.getByRole('dialog', { name: 'Dealing the cards' })).toHaveCount(0, { timeout: 10_000 });
}

/** A new phone that joins room `code` as `name` and taps I'm ready. */
export async function joinAs(context: BrowserContext, code: string, name: string): Promise<Page> {
  const page = await newPhone(context);
  await page.goto(`/join?code=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join the village' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  await page.getByRole('button', { name: "I'm ready" }).click();
  return page;
}

/** A new phone that creates a session and waits for its code and QR. */
export async function createSession(context: BrowserContext): Promise<{ host: Page; code: string }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await expect(host.getByRole('img', { name: `QR code to join game ${code}` })).toBeVisible();
  return { host, code };
}

/**
 * A 5-player room in the lobby, everyone ready, Start enabled (not dealt yet).
 * Moderating: five players join. Playing (`hostName`): the host plays and four join.
 */
export async function readyLobby(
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

/** The player's own card, face down. */
export const faceDown = (p: Page) => p.getByRole('button', { name: 'Your card, face down. Tap to reveal.' });
/** The player's own card, face up. */
export const faceUp = (p: Page) => p.getByRole('button', { name: /^Your card: .+\. Tap to hide\.$/ });

/** How many `navigator.vibrate` calls the page recorded (the spec stubs vibrate into `window.__vibrations`). */
export const vibrations = (p: Page) => p.evaluate(() => (window as unknown as { __vibrations: number[][] }).__vibrations.length);
