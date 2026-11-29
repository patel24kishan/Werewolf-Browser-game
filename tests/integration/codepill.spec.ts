import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const EVIDENCE = 'production/qa/evidence/ux-e2';
const LOBBY_CAPTION = 'Point a phone camera at this code to join.';
const AFTER_DEAL_CAPTION = 'New players can join when the next game is set up.';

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

/** Creates a session and returns the host page and its code (still on the setup step). */
async function createSession(context: BrowserContext): Promise<{ host: Page; code: string }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  return { host, code };
}

/** Walks the host through setup (5 players, Moderating) to the lobby. */
async function toLobby(host: Page): Promise<void> {
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
}

async function joinAs(context: BrowserContext, code: string, name: string, ready = true): Promise<Page> {
  const page = await newPhone(context);
  await page.goto(`/join?code=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join the village' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  if (ready) await page.getByRole('button', { name: "I'm ready" }).click();
  return page;
}

const pillOf = (p: Page, code: string) => p.getByRole('button', { name: `Game code ${code}. Show QR code` });

/** Opens the QR view from the pill and checks the code, the QR svg and the caption. */
async function openQr(p: Page, code: string, caption: string) {
  await pillOf(p, code).click();
  const dialog = p.getByRole('dialog', { name: 'Scan to join' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.code-big')).toHaveText(code);
  await expect(dialog.locator('.qr svg')).toBeVisible();
  await expect(dialog.getByText(caption)).toBeVisible();
  return dialog;
}

test('host lobby: the pill opens the QR view; Escape closes it and focus returns to the pill', async ({ context }) => {
  const { host, code } = await createSession(context);
  await toLobby(host);

  const dialog = await openQr(host, code, LOBBY_CAPTION);
  await expect(dialog.getByText(AFTER_DEAL_CAPTION)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Close' }).first()).toBeFocused();
  await host.waitForTimeout(300);
  await host.screenshot({ path: `${EVIDENCE}/qr-lobby.png` });

  await host.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(pillOf(host, code)).toBeFocused();

  // The top-right icon button closes it too.
  await pillOf(host, code).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await expect(dialog).toBeHidden();
  await expect(pillOf(host, code)).toBeFocused();
});

test('player Name step and Player lobby: the pill opens the QR view; the bottom Close button closes it', async ({ context }) => {
  const { host, code } = await createSession(context);
  await toLobby(host);

  const phone = await newPhone(context);
  await phone.goto(`/join?code=${code}`);
  await expect(phone.getByLabel('Your name')).toBeVisible();
  let dialog = await openQr(phone, code, LOBBY_CAPTION);
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toBeHidden();
  await expect(pillOf(phone, code)).toBeFocused();

  await phone.getByLabel('Your name').fill('Asha');
  await phone.getByRole('button', { name: 'Join the village' }).click();
  await expect(phone.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  dialog = await openQr(phone, code, LOBBY_CAPTION);
  await dialog.getByRole('button', { name: 'Close' }).last().click();
  await expect(dialog).toBeHidden();
  await expect(pillOf(phone, code)).toBeFocused();
});

test('after the deal: the Card screen pill shows the after-deal caption', async ({ context }) => {
  const { host, code } = await createSession(context);
  await toLobby(host);
  const phones: Page[] = [];
  for (const n of ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah']) phones.push(await joinAs(context, code, n));
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  await host.getByRole('button', { name: /^Start/ }).click();
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();

  const asha = phones[0];
  await expect(asha.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await dealCountdownDone(asha);
  const dialog = await openQr(asha, code, AFTER_DEAL_CAPTION);
  await expect(dialog.getByText(LOBBY_CAPTION)).toHaveCount(0);
  await asha.waitForTimeout(300);
  await asha.screenshot({ path: `${EVIDENCE}/qr-after-deal.png` });
  await asha.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(pillOf(asha, code)).toBeFocused();
});

test('the join link behind the QR works: a new phone at /join?code=<code> reaches the name step', async ({ context }) => {
  const { host, code } = await createSession(context);
  await toLobby(host);
  await openQr(host, code, LOBBY_CAPTION);

  const latecomer = await newPhone(context);
  await latecomer.goto(`/join?code=${code}`);
  await expect(latecomer.getByLabel('Your name')).toBeVisible();
  await expect(pillOf(latecomer, code)).toBeVisible();
  await latecomer.getByLabel('Your name').fill('Late');
  await latecomer.getByRole('button', { name: 'Join the village' }).click();
  await expect(latecomer).toHaveURL(new RegExp(`/play\\?code=${code}`));
  await expect(host.getByRole('listitem').filter({ hasText: 'Late' })).toBeVisible();
});
