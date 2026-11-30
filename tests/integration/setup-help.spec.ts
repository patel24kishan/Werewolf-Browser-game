import { expect, test, type Page } from '@playwright/test';
import { saveEvidence } from '../helpers/phone';

const EVIDENCE = 'production/qa/evidence/ux-e7';
const TOPICS = ['What each role does', 'How many Werewolves?', 'Why the Thief adds 2 cards', 'Sheriff: dealt or voted?'];

/** Creates a session as host and goes on to the Players & roles step. */
async function openRolesStep(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Create session' }).click();
  await expect(page).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  await page.getByRole('button', { name: 'Next: choose players & cards' }).click();
  await expect(page.getByText('Step 1–2 of 3')).toBeVisible();
}

const helpHead = (page: Page) => page.getByRole('button', { name: /Setup help/ });
const topic = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const currentRow = (page: Page) => page.locator('.shelp__table tbody tr[aria-current="true"]');

test('setup help on Players & roles opens topics one at a time and tracks the player count', async ({ page }) => {
  await openRolesStep(page);
  await expect(page.getByTestId('player-count')).toHaveText('8');

  // Starts closed, below the Sheriff switch.
  const head = helpHead(page);
  await expect(head).toBeVisible();
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  for (const name of TOPICS) await expect(topic(page, name)).toHaveCount(0);
  const sheriffBox = await page.getByRole('switch', { name: /Elect a Sheriff/ }).boundingBox();
  const headBox = await head.boundingBox();
  expect(headBox!.y).toBeGreaterThan(sheriffBox!.y);
  await saveEvidence(page, `${EVIDENCE}/roles-help-closed.png`, { fullPage: true, animations: 'disabled' });

  // Opening shows every topic, all closed, plus the full-guide link.
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  for (const name of TOPICS) await expect(topic(page, name)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: 'Open full guide' })).toBeVisible();

  // How many Werewolves? shows the card-mix table with the current count marked.
  await topic(page, 'How many Werewolves?').click();
  await expect(topic(page, 'How many Werewolves?')).toHaveAttribute('aria-expanded', 'true');
  const table = page.locator('.shelp__table');
  await expect(table).toBeVisible();
  await expect(table.locator('thead th')).toHaveText(['Players', 'Werewolves', 'Seer']);
  await expect(table.locator('tbody tr')).toHaveCount(5);
  await expect(currentRow(page)).toHaveCount(1);
  await expect(currentRow(page).locator('td')).toHaveText(['8', '2', '1']);
  await saveEvidence(page, `${EVIDENCE}/roles-help-werewolves-open.png`, { fullPage: true, animations: 'disabled' });

  // More players while the topic is open moves the highlighted row.
  await page.getByRole('button', { name: 'More players' }).click();
  await expect(page.getByTestId('player-count')).toHaveText('9');
  await expect(currentRow(page)).toHaveCount(1);
  await expect(currentRow(page).locator('td')).toHaveText(['9', '2', '1']);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'More players' }).click();
  await expect(page.getByTestId('player-count')).toHaveText('12');
  await expect(currentRow(page).locator('td')).toHaveText(['12', '3', '1']);

  // Opening another topic closes the first.
  await topic(page, 'Why the Thief adds 2 cards').click();
  await expect(topic(page, 'Why the Thief adds 2 cards')).toHaveAttribute('aria-expanded', 'true');
  await expect(topic(page, 'How many Werewolves?')).toHaveAttribute('aria-expanded', 'false');
  await expect(table).toHaveCount(0);
  await expect(page.getByText('extra Villager cards go into the deck')).toBeVisible();

  await topic(page, 'Sheriff: dealt or voted?').click();
  await expect(topic(page, 'Why the Thief adds 2 cards')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('The Sheriff card is never dealt.')).toBeVisible();

  // Reopening the table after another count change still marks the right row.
  await page.getByRole('button', { name: 'Fewer players' }).click();
  await expect(page.getByTestId('player-count')).toHaveText('11');
  await topic(page, 'How many Werewolves?').click();
  await expect(currentRow(page).locator('td')).toHaveText(['11', '2', '1']);
  await expect(page.getByText('The Sheriff card is never dealt.')).toHaveCount(0);

  // The page never scrolls sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Open full guide shows the Guide and closing it returns to the same step and settings', async ({ page }) => {
  await openRolesStep(page);
  await page.getByRole('button', { name: 'Fewer players' }).click();
  await page.getByRole('button', { name: 'Witch' }).click();
  await page.getByRole('switch', { name: /Elect a Sheriff/ }).click();
  const sheriffBefore = await page.getByRole('switch', { name: /Elect a Sheriff/ }).getAttribute('aria-checked');
  const wolvesBefore = await page.getByTestId('werewolf-count').textContent();

  await helpHead(page).click();
  const guideBtn = page.getByRole('button', { name: 'Open full guide' });
  await expect(guideBtn).toHaveAttribute('aria-haspopup', 'dialog');
  await guideBtn.click();
  const dialog = page.getByRole('dialog', { name: 'How to play' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Card mix' })).toBeVisible();

  await dialog.getByRole('button', { name: 'Close guide' }).click();
  await expect(dialog).toBeHidden();
  await expect(guideBtn).toBeFocused();

  // Still on Players & roles with nothing changed.
  await expect(page.getByText('Step 1–2 of 3')).toBeVisible();
  await expect(page.getByTestId('player-count')).toHaveText('7');
  await expect(page.getByTestId('werewolf-count')).toHaveText(wolvesBefore!);
  await expect(page.getByRole('button', { name: 'Witch' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Hunter' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('switch', { name: /Elect a Sheriff/ })).toHaveAttribute('aria-checked', sheriffBefore!);
  await expect(helpHead(page)).toHaveAttribute('aria-expanded', 'true');
});

test('setup help on Review deck lists only the roles in the deck', async ({ page }) => {
  await openRolesStep(page);
  await page.getByRole('button', { name: 'Witch' }).click();
  await page.getByRole('button', { name: 'Next: review deck' }).click();
  await expect(page.getByRole('heading', { name: 'Review the deck' })).toBeVisible();

  // The dropdown sits under the summary, closed.
  const head = helpHead(page);
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  const summaryBox = await page.locator('p.summary').boundingBox();
  const headBox = await head.boundingBox();
  expect(headBox!.y).toBeGreaterThan(summaryBox!.y);

  await head.click();
  await topic(page, 'What each role does').click();
  const roles = page.getByRole('list', { name: 'Roles' });
  await expect(roles).toBeVisible();
  await expect(roles.getByText('Witch', { exact: true })).toBeVisible();
  await expect(roles.getByText('Werewolf', { exact: true })).toBeVisible();
  await expect(roles.getByText('Seer', { exact: true })).toBeVisible();
  for (const absent of ['Hunter', 'Cupid', 'Little Girl', 'Thief']) {
    await expect(roles.getByText(absent, { exact: true })).toHaveCount(0);
  }
  // One entry per distinct role in the deck.
  const deckRows = await page.getByRole('list', { name: 'Deck' }).getByRole('listitem').count();
  await expect(roles.getByRole('listitem')).toHaveCount(deckRows);
  await saveEvidence(page, `${EVIDENCE}/review-help-roles-open.png`, { fullPage: true, animations: 'disabled' });
});
