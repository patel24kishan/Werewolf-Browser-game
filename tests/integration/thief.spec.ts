import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { dealCountdownDone, joinAs, newPhone, saveEvidence } from '../helpers/phone';

const EVIDENCE = 'production/qa/evidence/bug-b3';
const NAMES = ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah'] as const;
/** Any text from the Thief's panel; none of it may show on another phone (case-insensitive). */
const PANEL_TEXT = /spare cards|Take this card|Keep my card/i;
const PANEL_TITLE = 'Your turn: the 2 spare cards';
/**
 * Attempts at a deal that gives the Thief card to a player (it lands among the
 * 2 spares with probability 2/7). The deal is random and the app has no seed,
 * so a deal that hides the Thief is thrown away and a new room is made.
 */
const MAX_DEALS = 10;

/** The role name the host's card overlay shows for `name`, plus its note ("Swapped from the Thief"). */
async function overlay(host: Page, name: string): Promise<{ role: string; swapped: boolean }> {
  await host.getByRole('list', { name: 'Players' }).getByRole('button', { name, exact: true }).click();
  const dialog = host.getByRole('dialog', { name: `${name}'s card` });
  await expect(dialog).toBeVisible();
  const role = (await dialog.getByRole('heading', { level: 2 }).innerText()).trim();
  const swapped = (await dialog.getByText('Swapped from the Thief').count()) > 0;
  await host.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  return { role, swapped };
}

interface ThiefGame {
  host: Page;
  phones: Record<string, Page>;
  /** Role name per player, read from the host's card overlay after the deal. */
  roles: Record<string, string>;
  thief: string;
  /** The 2 spare role names (sorted), worked out from the deck minus the dealt cards. */
  spares: string[];
}

// Each deal now includes A2's 3.5 s deal countdown, and thiefGame re-deals when the
// Thief lands among the spares (about 2 deals in 7), so three deals can pass the
// default 30 s. A longer limit for this file only; no assertion changes.
test.describe.configure({ timeout: 120_000 });

/**
 * Moderating host, 5 players, Thief selected (deck 7 = 5 + 2 spares), dealt,
 * Sheriff skipped, retried until a player holds the Thief.
 */
async function thiefGame(context: BrowserContext, werewolves: 1 | 2 = 1): Promise<ThiefGame> {
  for (let attempt = 1; attempt <= MAX_DEALS; attempt++) {
    const host = await newPhone(context);
    await host.goto('/');
    await host.getByRole('button', { name: 'Create session' }).click();
    await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
    const code = new URL(host.url()).searchParams.get('code')!;
    await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
    for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
    await expect(host.getByTestId('player-count')).toHaveText('5');
    if (werewolves === 2) await host.getByRole('button', { name: 'More Werewolves' }).click();
    await expect(host.getByTestId('werewolf-count')).toHaveText(String(werewolves));
    await host.getByRole('button', { name: 'Thief' }).click();
    await expect(host.getByRole('button', { name: 'Thief' })).toHaveAttribute('aria-pressed', 'true');
    await host.getByRole('button', { name: 'Next: review deck' }).click();
    await expect(host.getByText('7 cards: 5 players + 2 spare for the Thief')).toBeVisible();
    await host.getByRole('button', { name: 'Looks good' }).click();
    await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
    const phones: Record<string, Page> = {};
    for (const n of NAMES) phones[n] = await joinAs(context, code, n);
    await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
    await host.getByRole('button', { name: /^Start/ }).click();
    await expect(host.getByRole('heading', { name: "Who's the Sheriff?" })).toBeVisible();
    await dealCountdownDone(host);
    await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
    await expect(host.getByRole('heading', { name: 'Cards dealt' })).toBeVisible();
    for (const p of Object.values(phones)) await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
    for (const p of Object.values(phones)) await dealCountdownDone(p);

    const roles: Record<string, string> = {};
    for (const n of NAMES) {
      const seen = await overlay(host, n);
      expect(seen.swapped, `${n} shows "Swapped" before any swap`).toBe(false);
      roles[n] = seen.role;
    }
    const thieves = NAMES.filter((n) => roles[n] === 'Thief');
    expect(thieves.length).toBeLessThanOrEqual(1);
    if (thieves.length === 1) {
      // The deck as built: W×w, Seer, Thief, Simple Villager×(4 − (w − 1)). Spares = deck − dealt.
      const deck = [...Array<string>(werewolves).fill('Werewolf'), 'Seer', 'Thief', ...Array<string>(5 - werewolves).fill('Simple Villager')];
      for (const n of NAMES) {
        const i = deck.indexOf(roles[n]);
        expect(i, `${n}'s ${roles[n]} is not in the deck`).toBeGreaterThanOrEqual(0);
        deck.splice(i, 1);
      }
      expect(deck).toHaveLength(2);
      test.info().annotations.push({ type: 'deals', description: String(attempt) });
      return { host, phones, roles, thief: thieves[0], spares: deck.sort() };
    }
    // The Thief is a spare: nobody gets a turn. Throw this room away and deal again.
    for (const p of [host, ...Object.values(phones)]) await p.close();
  }
  throw new Error(`The Thief card was a spare in ${MAX_DEALS} deals in a row.`);
}

const panel = (p: Page) => p.getByRole('heading', { name: PANEL_TITLE });

/** No panel text on this phone, now (and the page is a card screen). */
async function expectNoPanel(p: Page, who: string): Promise<void> {
  await expect(panel(p)).toHaveCount(0);
  expect(await p.locator('body').innerText(), `the Thief's panel showed on ${who}'s phone`).not.toMatch(PANEL_TEXT);
}

async function nightFalls(host: Page): Promise<void> {
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
}

/** The host's Thief block on the dashboard (playtest #6). */
const thiefBlock = (host: Page) => host.getByRole('region', { name: 'Thief' });

/** The host calls the Thief: taps "Open the Thief's turn" and sees it is waiting. */
async function openThiefTurn(host: Page): Promise<void> {
  await thiefBlock(host).getByRole('button', { name: "Open the Thief's turn" }).click();
  await expect(thiefBlock(host).getByRole('status')).toHaveText("The Thief's phone shows the spare cards. Waiting for them to take one.");
}

/** The card is face up showing `role`, then flips face down by itself (playtest #4). */
async function showsThenHides(p: Page, role: string): Promise<void> {
  await expect(p.getByRole('button', { name: `Your card: ${role}. Tap to hide.` })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Your card, face down. Tap to reveal.' })).toBeVisible({ timeout: 5000 });
}

/** Lock in a night with no kills and reveal it. */
async function revealQuietNight(host: Page): Promise<void> {
  await host.getByRole('button', { name: 'Lock in — no kills tonight' }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Lock in', exact: true }).click();
  await expect(host.getByRole('heading', { name: 'Dawn' })).toBeVisible();
  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
}

/** Flips the phone's card face up and returns the role name it shows. */
async function flippedRole(p: Page): Promise<string> {
  await p.getByRole('button', { name: 'Your card, face down. Tap to reveal.' }).click();
  const up = p.getByRole('button', { name: /^Your card: .+\. Tap to hide\.$/ });
  await expect(up).toBeVisible();
  const label = (await up.getAttribute('aria-label'))!;
  const role = /^Your card: (.+)\. Tap to hide\.$/.exec(label)![1];
  await expect(p.getByRole('heading', { level: 1, name: role, exact: true })).toBeVisible();
  return role;
}

/** Opens the Thief's panel and checks the 2 spare cards it shows against the dashboard's. */
async function showSpares(p: Page, spares: string[]): Promise<string[]> {
  await expect(p.getByRole('button', { name: 'Take this card' })).toHaveCount(0);
  await p.getByRole('button', { name: 'Show the spare cards' }).click();
  await expect(p.getByRole('button', { name: 'Take this card' })).toHaveCount(2);
  const shown = (await p.locator('.thief__name').allInnerTexts()).map((s) => s.trim());
  expect([...shown].sort()).toEqual(spares);
  return shown;
}

test("the Thief panel shows only on the Thief's phone, and only once the host opens the turn at night (#6)", async ({ context }) => {
  const { host, phones, thief } = await thiefGame(context);
  const others = NAMES.filter((n) => n !== thief);

  // Cards dealt, before night: nobody has the panel, the Thief included, and the host has no Thief block.
  for (const n of NAMES) await expectNoPanel(phones[n], n);
  await expect(thiefBlock(host)).toHaveCount(0);

  // Night falls, but the host has not called the Thief: still no panel anywhere.
  await nightFalls(host);
  await expect(thiefBlock(host).getByText('Call the Thief, then open their turn. Their phone shows the 2 spare cards.')).toBeVisible();
  await phones[thief].waitForTimeout(1000);
  for (const n of NAMES) await expectNoPanel(phones[n], n);
  await saveEvidence(host, `${EVIDENCE}/host-thief-closed.png`);

  await openThiefTurn(host);
  await expect(panel(phones[thief])).toBeVisible();
  await expect(thiefBlock(host).getByRole('button')).toHaveCount(0);
  await expect(phones[thief].getByRole('button', { name: 'Show the spare cards' })).toBeVisible();
  // Spares stay hidden until asked for.
  await expect(phones[thief].getByRole('button', { name: 'Take this card' })).toHaveCount(0);
  await expect(phones[thief].locator('.thief__card')).toHaveCount(0);
  for (const n of others) await expectNoPanel(phones[n], n);
  // A reload during the night changes nothing for the others.
  await phones[others[0]].reload();
  await expect(phones[others[0]].getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await phones[others[0]].waitForTimeout(500);
  for (const n of others) await expectNoPanel(phones[n], n);
  await expect(panel(phones[thief])).toBeVisible();
});

test('the Thief takes a spare: new role on the phone and on the host overlay; the panel does not come back', async ({ context }) => {
  const { host, phones, roles, thief, spares } = await thiefGame(context);
  const p = phones[thief];
  await nightFalls(host);
  await openThiefTurn(host);

  await expect(panel(p)).toBeVisible();
  await p.waitForTimeout(300);
  await saveEvidence(p, `${EVIDENCE}/thief-panel-hidden.png`);

  const shown = await showSpares(p, spares);
  await expect(p.locator('.thief__card')).toHaveCount(2);
  // 6a: the Thief must take one, there is no "Keep my card".
  await expect(p.getByRole('button', { name: 'Keep my card' })).toHaveCount(0);
  // Bring the panel to the top so the spares and their buttons are in the shot.
  await panel(p).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await p.waitForTimeout(300);
  await saveEvidence(p, `${EVIDENCE}/thief-spares-shown.png`);

  // Take the second spare.
  const taken = shown[1];
  await p.getByRole('button', { name: 'Take this card' }).nth(1).click();
  await expect(p.getByRole('status').filter({ hasText: `You are now the ${taken}.` })).toBeVisible();
  await expect(panel(p)).toHaveCount(0);
  await expectNoPanel(p, thief);
  // The new card shows face up (#6), then hides itself after 3 s like any card.
  await expect(p.getByRole('button', { name: `Your card: ${taken}. Tap to hide.` })).toBeVisible();
  await p.waitForTimeout(900); // past the flip animation, well inside the 3 s
  await saveEvidence(p, `${EVIDENCE}/thief-after-swap.png`);
  await showsThenHides(p, taken);
  expect(await flippedRole(p)).toBe(taken);
  await expect(thiefBlock(host).getByRole('status')).toHaveText(`The Thief took the ${taken}.`);

  // Host: the overlay shows the new role and the swap note, nobody else has the note.
  await host.getByRole('list', { name: 'Players' }).getByRole('button', { name: thief, exact: true }).click();
  const dialog = host.getByRole('dialog', { name: `${thief}'s card` });
  await expect(dialog.getByRole('heading', { level: 2, name: taken, exact: true })).toBeVisible();
  await expect(dialog.getByText('Swapped from the Thief')).toBeVisible();
  await host.waitForTimeout(300);
  await saveEvidence(host, `${EVIDENCE}/host-overlay-swapped.png`);
  await host.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  for (const n of NAMES.filter((x) => x !== thief)) expect(await overlay(host, n)).toEqual({ role: roles[n], swapped: false });

  // Reload: still the new role, and the panel stays gone for the rest of the night.
  await p.reload();
  await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await p.waitForTimeout(800);
  await expectNoPanel(p, thief);
  expect(await flippedRole(p)).toBe(taken);
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
});

test("the Thief's card stays face up while the turn is open; the Thief must take a card (#6, 6a)", async ({ context }) => {
  // Two Werewolves in the deck, so both spares can be Werewolves: the choice is the same either way.
  const { host, phones, thief, spares } = await thiefGame(context, 2);
  const p = phones[thief];
  await nightFalls(host);
  await openThiefTurn(host);
  await expect(panel(p)).toBeVisible();

  // The card does not hide itself during the turn, so the Thief can compare it with the spares.
  expect(await flippedRole(p)).toBe('Thief');
  await expect(p.getByText('Tap the card to hide it')).toBeVisible();
  await p.waitForTimeout(4500);
  await expect(p.getByRole('button', { name: 'Your card: Thief. Tap to hide.' })).toBeVisible();

  const shown = await showSpares(p, spares);
  await expect(p.getByRole('button', { name: 'Keep my card' })).toHaveCount(0);
  await expect(p.getByText(/you must take one/i)).toHaveCount(0);
  await p.getByRole('button', { name: 'Take this card' }).first().click();
  await expect(p.getByRole('status').filter({ hasText: `You are now the ${shown[0]}.` })).toBeVisible();
  await expectNoPanel(p, thief);
  await showsThenHides(p, shown[0]);
  expect(await overlay(host, thief)).toEqual({ role: shown[0], swapped: true });
});

test('after the host reveals the first night, the Thief panel never comes back, even on night 2', async ({ context }) => {
  const { host, phones, thief } = await thiefGame(context);
  const p = phones[thief];
  await nightFalls(host);
  await openThiefTurn(host);
  await expect(panel(p)).toBeVisible();

  // The Thief does nothing; the host's reveal closes the turn, and they stay the Thief.
  await revealQuietNight(host);
  await expect(panel(p)).toHaveCount(0);
  await expect(thiefBlock(host)).toHaveCount(0);
  await expectNoPanel(p, thief);
  expect(await overlay(host, thief)).toEqual({ role: 'Thief', swapped: false });

  // Night 2: no panel, live or after a reload, and no Thief block for the host.
  await nightFalls(host);
  await expect(thiefBlock(host)).toHaveCount(0);
  await p.waitForTimeout(1500);
  await expectNoPanel(p, thief);
  await p.reload();
  await expect(p.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await p.waitForTimeout(1500);
  await expectNoPanel(p, thief);
  expect(await flippedRole(p)).toBe('Thief');
  for (const n of NAMES) await expectNoPanel(phones[n], n);
  expect(await overlay(host, thief)).toEqual({ role: 'Thief', swapped: false });
});
