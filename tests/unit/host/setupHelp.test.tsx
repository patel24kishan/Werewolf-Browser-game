// @vitest-environment jsdom
// Bugfix E7: the Setup help dropdown on Players & roles and Review deck.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRole } from '@/game';
import cardMix from '@/game/data/card-mix.json';
import { ReviewStep } from '@/host/steps/ReviewStep';
import { RolesStep } from '@/host/steps/RolesStep';
import { SetupHelp } from '@/host/steps/SetupHelp';

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));

afterEach(cleanup);

const head = () => screen.getByRole('button', { name: /Setup help/ });
const topic = (name: string | RegExp) => screen.getByRole('button', { name });
const noop = () => {};

describe('SetupHelp', () => {
  it('is closed by default and shows the closed sub line', () => {
    render(<SetupHelp playerCount={9} />);
    expect(head().getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Roles, card mix, the Thief, the Sheriff')).toBeTruthy();
    expect(screen.queryByText('What each role does')).toBeNull();
  });

  it('opens the topics in place', () => {
    render(<SetupHelp playerCount={9} />);
    fireEvent.click(head());
    expect(head().getAttribute('aria-expanded')).toBe('true');
    for (const name of ['What each role does', 'How many Werewolves?', 'Why the Thief adds 2 cards', 'Sheriff: dealt or voted?', 'Open full guide']) {
      expect(topic(name)).toBeTruthy();
    }
  });

  it('keeps one topic open at a time', () => {
    render(<SetupHelp playerCount={9} />);
    fireEvent.click(head());
    fireEvent.click(topic('Why the Thief adds 2 cards'));
    expect(screen.getByText(/2 extra Villager cards/)).toBeTruthy();
    fireEvent.click(topic('Sheriff: dealt or voted?'));
    expect(screen.queryByText(/2 extra Villager cards/)).toBeNull();
    expect(screen.getByText(/never dealt/)).toBeTruthy();
    expect(topic('Why the Thief adds 2 cards').getAttribute('aria-expanded')).toBe('false');
    expect(topic('Sheriff: dealt or voted?').getAttribute('aria-expanded')).toBe('true');
  });

  it('builds the Werewolf table from card-mix.json and marks the current count', () => {
    render(<SetupHelp playerCount={9} />);
    fireEvent.click(head());
    fireEvent.click(topic('How many Werewolves?'));
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    const current = rows.filter((r) => r.getAttribute('aria-current') === 'true');
    expect(current).toHaveLength(1);
    const cells = within(current[0]).getAllByRole('cell').map((c) => c.textContent);
    const mix = (cardMix as Record<string, { werewolves: number; seer: number }>)['9'];
    expect(cells).toEqual(['9', String(mix.werewolves), String(mix.seer)]);
    for (const r of rows) {
      const [p, w, s] = within(r).getAllByRole('cell').map((c) => c.textContent as string);
      const m = (cardMix as Record<string, { werewolves: number; seer: number }>)[p];
      expect([w, s]).toEqual([String(m.werewolves), String(m.seer)]);
    }
  });

  it('lists every dealt role from roles.json by default', () => {
    render(<SetupHelp playerCount={9} />);
    fireEvent.click(head());
    fireEvent.click(topic('What each role does'));
    const list = screen.getByRole('list', { name: 'Roles' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);
    expect(within(list).getByText(getRole('seer').power)).toBeTruthy();
    expect(within(list).queryByText('Sheriff')).toBeNull();
  });

  it('opens the full guide and returns focus to Open full guide on close', () => {
    render(<SetupHelp playerCount={9} />);
    fireEvent.click(head());
    const open = topic('Open full guide');
    fireEvent.click(open);
    expect(screen.getByRole('dialog', { name: 'How to play' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close guide' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(topic('Open full guide'));
  });
});

describe('SetupHelp placement', () => {
  it('is on Players & roles', () => {
    render(
      <RolesStep
        code="K7QX"
        playerCount={9}
        specialRoles={['witch']}
        werewolves={2}
        sheriffOn={false}
        error={null}
        busy={false}
        onPlayerCount={noop}
        onToggleRole={noop}
        onWerewolves={noop}
        onSheriff={noop}
        onNext={noop}
        onBack={noop}
      />,
    );
    expect(head()).toBeTruthy();
  });

  it('is on Review deck and lists only the deck roles', () => {
    render(<ReviewStep playerCount={9} specialRoles={['witch']} onEdit={noop} onConfirm={noop} />);
    fireEvent.click(head());
    fireEvent.click(topic('What each role does'));
    const items = within(screen.getByRole('list', { name: 'Roles' })).getAllByRole('listitem');
    const names = items.map((li) => within(li).getByText(/./, { selector: 'b' }).textContent);
    expect(names).toEqual([getRole('werewolf').name, getRole('villager').name, getRole('seer').name, getRole('witch').name]);
  });
});
