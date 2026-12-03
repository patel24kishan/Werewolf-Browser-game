/**
 * Playtest #7: the table votes out loud; the host marks the voted-out player
 * on the day dashboard and confirms. Only that phone goes black ("You were
 * voted out"), then shows its card; every other phone stays as it was.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { dealCountdownDone, faceDown, joinAs, newPhone, saveEvidence, vibrations } from '../helpers/phone';

const EVIDENCE = 'production/qa/evidence/playtest-7';
const NAMES = ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah'] as const;

/** A moderating host and five dealt players, Sheriff skipped, through a quiet first night to day 1. */
async function firstDay(context: BrowserContext): Promise<{ host: Page; phones: Record<string, Page> }> {
  // Every page records navigator.vibrate calls instead of buzzing.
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
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  const phones: Record<string, Page> = {};
  for (const n of NAMES) phones[n] = await joinAs(context, code, n);
  await host.getByRole('button', { name: /^Start/ }).click();
  await dealCountdownDone(host);
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  for (const p of Object.values(phones)) await dealCountdownDone(p);

  await host.getByRole('button', { name: 'Night falls' }).click();
  await host.getByRole('button', { name: 'Lock in — no kills tonight' }).click();
  await host.getByRole('dialog').getByRole('button', { name: 'Lock in', exact: true }).click();
  await host.getByRole('button', { name: 'Reveal' }).click();
  await expect(host.getByRole('heading', { name: 'Day', exact: true })).toBeVisible();
  // Let the dawn countdown finish on every phone before the vote.
  for (const p of Object.values(phones)) await expect(faceDown(p)).toBeVisible({ timeout: 8000 });
  return { host, phones };
}

const votedOut = (host: Page, name: string) => host.getByRole('button', { name: `Voted out: ${name}` });
const blackout = (p: Page) => p.getByTestId('vote-blackout');

test('the host votes a player out: only that phone goes black, then shows the card', async ({ context }) => {
  const { host, phones } = await firstDay(context);
  const ben = phones.Ben;
  const others = NAMES.filter((n) => n !== 'Ben');

  // Pick, change the pick, pick again: nothing is sent yet.
  await votedOut(host, 'Asha').click();
  await votedOut(host, 'Ben').click();
  await expect(votedOut(host, 'Asha')).toHaveAttribute('aria-pressed', 'false');
  await expect(votedOut(host, 'Ben')).toHaveAttribute('aria-pressed', 'true');
  await host.waitForTimeout(200);
  await saveEvidence(host, `${EVIDENCE}/host-day-picked.png`);
  await expect(faceDown(ben)).toBeVisible();

  await host.getByRole('button', { name: 'Confirm: Ben is voted out' }).click();
  const sheet = host.getByRole('dialog', { name: 'Vote out Ben?' });
  await expect(sheet).toBeVisible();
  await host.waitForTimeout(200);
  await saveEvidence(host, `${EVIDENCE}/host-confirm-sheet.png`);
  const vibrationsBefore = await vibrations(ben);
  await sheet.getByRole('button', { name: 'Vote out' }).click();

  // Ben's phone: black with one line, vibrates, then the card voted out.
  await expect(blackout(ben)).toBeVisible();
  await expect(blackout(ben)).toHaveText('You were voted out');
  expect(await vibrations(ben)).toBe(vibrationsBefore + 1);
  await saveEvidence(ben, `${EVIDENCE}/ben-blackout.png`);
  await expect(blackout(ben)).toBeHidden({ timeout: 5000 });
  await expect(ben.getByRole('heading', { name: 'The village voted you out' })).toBeVisible();
  await expect(ben.getByRole('img', { name: /^Your card: / })).toBeVisible();
  await expect(ben.getByTestId('claws')).toHaveCount(0);
  await expect(ben.getByText('Dead', { exact: true })).toBeVisible();
  await saveEvidence(ben, `${EVIDENCE}/ben-voted-out.png`);

  // Everyone else: no blackout, no countdown, no change: still their own card, face down.
  for (const n of others) {
    await expect(blackout(phones[n])).toHaveCount(0);
    await expect(phones[n].getByRole('dialog')).toHaveCount(0);
    await expect(phones[n].getByText('The village voted you out')).toHaveCount(0);
    await expect(phones[n].getByText('Dead', { exact: true })).toHaveCount(0);
    await expect(faceDown(phones[n])).toBeVisible();
  }

  // Host: Ben is dead on the list and can't be voted out again; the button is back to Night falls.
  const benRow = host.getByRole('list', { name: 'Players' }).getByRole('listitem').filter({ hasText: 'Ben' });
  await expect(benRow.getByText('Dead')).toBeVisible();
  await expect(votedOut(host, 'Ben')).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Night falls' })).toBeVisible();
  await saveEvidence(host, `${EVIDENCE}/host-after-vote.png`);

  // A reload of Ben's phone: the card straight away, the black screen does not come back.
  await ben.reload();
  await expect(ben.getByRole('heading', { name: 'The village voted you out' })).toBeVisible();
  await ben.waitForTimeout(500);
  await expect(blackout(ben)).toHaveCount(0);
});

test('a second elimination the same day, and the next night goes on without the voted-out players', async ({ context }) => {
  const { host, phones } = await firstDay(context);
  for (const name of ['Dev', 'Farah']) {
    await votedOut(host, name).click();
    await host.getByRole('button', { name: `Confirm: ${name} is voted out` }).click();
    await host.getByRole('dialog').getByRole('button', { name: 'Vote out' }).click();
    await expect(phones[name].getByRole('heading', { name: 'The village voted you out' })).toBeVisible({ timeout: 5000 });
  }
  await host.getByRole('button', { name: 'Night falls' }).click();
  await expect(host.getByRole('heading', { name: 'Night', exact: true })).toBeVisible();
  await expect(host.getByRole('checkbox', { name: 'Killed: Dev' })).toBeDisabled();
  await expect(host.getByRole('checkbox', { name: 'Killed: Farah' })).toBeDisabled();
  await expect(host.getByRole('checkbox', { name: 'Killed: Asha' })).toBeEnabled();
  await expect(votedOut(host, 'Asha')).toHaveCount(0);
});
