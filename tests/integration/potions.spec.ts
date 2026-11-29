import { expect, test, type BrowserContext, type Page } from '@playwright/test';

const EVIDENCE = 'production/qa/evidence/ux-e1';
/** Text from the host-only potion tracker; none of it may reach a player's phone (case-sensitive). */
const POTION_TEXT = /Heal potion|Poison potion|Witch potions/;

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

/** Moderating host, 5 players (with the Witch when `witch`), dealt, Sheriff skipped. */
async function dealtGame(context: BrowserContext, witch: boolean): Promise<{ host: Page; phones: Page[] }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await expect(host.getByTestId('player-count')).toHaveText('5');
  if (witch) {
    await host.getByRole('button', { name: 'Witch' }).click();
    await expect(host.getByRole('button', { name: 'Witch' })).toHaveAttribute('aria-pressed', 'true');
  }
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  const phones: Page[] = [];
  for (const n of ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah']) phones.push(await joinAs(context, code, n));
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  await host.getByRole('button', { name: /^Start/ }).click();
  await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();
  for (const p of phones) await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  for (const p of phones) await dealCountdownDone(p);
  return { host, phones };
}

const heal = (p: Page) => p.getByRole('button', { name: 'Heal potion used', exact: true });
const poison = (p: Page) => p.getByRole('button', { name: 'Poison potion used', exact: true });

async function expectPotion(button: ReturnType<typeof heal>, used: boolean): Promise<void> {
  await expect(button).toHaveAttribute('aria-pressed', used ? 'true' : 'false');
  await expect(button).toContainText(used ? 'Used' : 'Available');
}

/** No player phone shows any potion tracker text or control. */
async function expectNoPotionsOnPlayers(phones: Page[]): Promise<void> {
  for (const p of phones) {
    expect(await p.locator('body').innerText(), 'potion tracker text leaked to a player').not.toMatch(POTION_TEXT);
    await expect(p.getByRole('heading', { name: 'Witch potions' })).toHaveCount(0);
    await expect(p.getByRole('button', { name: /potion used/ })).toHaveCount(0);
  }
}

test('witch in the deck: potion tracker toggles, persists over reload, survives the night; players never see it', async ({ context }) => {
  const { host, phones } = await dealtGame(context, true);

  // 1. Both potions start available.
  await expect(host.getByRole('heading', { name: 'Witch potions' })).toBeVisible();
  await expectPotion(heal(host), false);
  await expectPotion(poison(host), false);
  await expectNoPotionsOnPlayers(phones);
  await host.waitForTimeout(300);
  await host.screenshot({ path: `${EVIDENCE}/dashboard-potions-available.png` });

  // 2. Heal used; the state lives in the room, so a reload keeps it.
  await heal(host).click();
  await expectPotion(heal(host), true);
  await expectPotion(poison(host), false);
  await host.waitForTimeout(300);
  await host.screenshot({ path: `${EVIDENCE}/dashboard-potions-heal-used.png` });
  await host.reload();
  await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();
  await expectPotion(heal(host), true);
  await expectPotion(poison(host), false);
  await expectNoPotionsOnPlayers(phones);

  // 3. Poison used too, then undo the heal.
  await poison(host).click();
  await expectPotion(heal(host), true);
  await expectPotion(poison(host), true);
  await heal(host).click();
  await expectPotion(heal(host), false);
  await expectPotion(poison(host), true);

  // 4. Night → lock in → reveal still works with the block present.
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
  await expectPotion(poison(host), true);
  await host.getByRole('checkbox', { name: 'Killed: Farah' }).check();
  await host.getByRole('button', { name: 'Lock in 1 kill' }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Lock in', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Dawn' })).toBeVisible();
  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
  await expect(host.locator('li.drow--dead', { hasText: 'Farah' })).toHaveCount(1);
  await expectPotion(heal(host), false);
  await expectPotion(poison(host), true);
  await expect(phones[4].getByRole('heading', { name: 'The wolves got you' })).toBeVisible();

  // 5. Still nothing on any player phone, including after a reload.
  await expectNoPotionsOnPlayers(phones);
  await phones[0].reload();
  await expect(phones[0].getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await expectNoPotionsOnPlayers(phones);
});

test('no witch in the deck: the dashboard shows no potion block', async ({ context }) => {
  const { host, phones } = await dealtGame(context, false);
  await expect(host.getByRole('heading', { name: 'Witch potions' })).toHaveCount(0);
  await expect(heal(host)).toHaveCount(0);
  await expect(poison(host)).toHaveCount(0);
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Witch potions' })).toHaveCount(0);
  await expectNoPotionsOnPlayers(phones);
});
