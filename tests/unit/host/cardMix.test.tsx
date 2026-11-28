// @vitest-environment jsdom
// Bugfix E6: the host chooses the Werewolf count in the Card mix box.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpecialRoleId } from '@/game';
import { CardMixBox } from '@/host/steps/CardMixBox';
import type { UseRoomResult } from '@/ui/useRoom';
import { HOST, freshRoom } from '../game/helpers';

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));

const { HostScreen } = await import('@/host/HostScreen');

afterEach(() => {
  cleanup();
  current = { room: null, view: null, error: null };
});

const wolves = () => screen.getByTestId('werewolf-count').textContent;
const villagers = () => screen.getByTestId('villager-line').textContent;
const more = () => screen.getByRole('button', { name: 'More Werewolves' }) as HTMLButtonElement;
const fewer = () => screen.getByRole('button', { name: 'Fewer Werewolves' }) as HTMLButtonElement;

/** The box with its own state, like HostScreen's draft. */
function Box({ playerCount, specialRoles = [], start }: { playerCount: number; specialRoles?: SpecialRoleId[]; start: number }) {
  const [werewolves, setWerewolves] = useState(start);
  return <CardMixBox playerCount={playerCount} specialRoles={specialRoles} werewolves={werewolves} onWerewolves={setWerewolves} />;
}

describe('CardMixBox', () => {
  it('shows the suggested count, the Seer and the Villagers that fill the rest', () => {
    render(<Box playerCount={9} specialRoles={['witch', 'thief']} start={2} />);
    expect(screen.getByRole('heading', { name: 'Card mix' })).toBeTruthy();
    expect(wolves()).toBe('2');
    expect(screen.getByText('Suggested for 9: 2')).toBeTruthy();
    expect(screen.getByTestId('seer-count').textContent).toBe('1');
    expect(screen.getByText('Always 1')).toBeTruthy();
    expect(villagers()).toBe('Villagers fill the rest: 6 Villagers in this deck.');
  });

  it('+ and − change the count and the Villagers line follows (mockup: 3 Werewolves, 5 Villagers)', () => {
    render(<Box playerCount={9} specialRoles={['witch', 'thief']} start={2} />);
    fireEvent.click(more());
    expect(wolves()).toBe('3');
    expect(screen.getByText('Suggested for 9: 2')).toBeTruthy();
    expect(villagers()).toBe('Villagers fill the rest: 5 Villagers in this deck.');
    fireEvent.click(fewer());
    fireEvent.click(fewer());
    expect(wolves()).toBe('1');
    expect(villagers()).toBe('Villagers fill the rest: 7 Villagers in this deck.');
  });

  it('stops + at 4 Werewolves for 9 players and − at 1', () => {
    render(<Box playerCount={9} start={2} />);
    fireEvent.click(more());
    fireEvent.click(more());
    expect(wolves()).toBe('4');
    expect(more().disabled).toBe(true);
    expect(fewer().disabled).toBe(false);
    fireEvent.click(more());
    expect(wolves()).toBe('4');
    for (let i = 0; i < 3; i++) fireEvent.click(fewer());
    expect(wolves()).toBe('1');
    expect(fewer().disabled).toBe(true);
    expect(more().disabled).toBe(false);
  });

  it('stops + when the special roles leave no Villager', () => {
    render(<Box playerCount={5} specialRoles={['witch', 'hunter']} start={2} />);
    expect(more().disabled).toBe(true);
    expect(villagers()).toBe('Villagers fill the rest: 0 Villagers in this deck.');
  });

  it('uses the singular for one Villager', () => {
    render(<Box playerCount={5} specialRoles={['witch']} start={2} />);
    expect(villagers()).toBe('Villagers fill the rest: 1 Villager in this deck.');
  });
});

describe('HostScreen card mix', () => {
  function mount() {
    const view = { code: 'K7QX', myId: HOST, loaded: true, exists: true, isHost: true, state: freshRoom() };
    const dispatch = vi.fn().mockResolvedValue({ ok: true, state: view.state });
    const room = { dispatch, whenLoaded: () => Promise.resolve(), getView: () => view } as unknown as UseRoomResult['room'];
    current = { room, view: view as unknown as UseRoomResult['view'], error: null };
    render(<HostScreen />);
    return dispatch;
  }

  async function toRoles() {
    fireEvent.click(screen.getByRole('button', { name: 'Next: choose players & cards' }));
    await screen.findByText('Step 1–2 of 3');
  }

  it('resets the Werewolves to the suggested count when the player count changes', async () => {
    mount();
    await toRoles();
    expect(screen.getByTestId('player-count').textContent).toBe('8');
    expect(wolves()).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'More players' }));
    fireEvent.click(more());
    fireEvent.click(more());
    expect(wolves()).toBe('4');
    expect(more().disabled).toBe(true);
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'More players' }));
    expect(screen.getByTestId('player-count').textContent).toBe('12');
    expect(wolves()).toBe('3');
    expect(screen.getByText('Suggested for 12: 3')).toBeTruthy();
  });

  it('keeps the count when specials change, lowering it only when Villagers would run out', async () => {
    mount();
    await toRoles();
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Fewer players' }));
    expect(wolves()).toBe('1');
    fireEvent.click(more());
    expect(wolves()).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Witch' }));
    expect(wolves()).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'Hunter' }));
    expect(wolves()).toBe('2');
    expect(villagers()).toBe('Villagers fill the rest: 0 Villagers in this deck.');
    fireEvent.click(screen.getByRole('button', { name: 'Cupid' }));
    expect(wolves()).toBe('1');
    expect(villagers()).toBe('Villagers fill the rest: 0 Villagers in this deck.');
  });

  it('saves the chosen count with the deck', async () => {
    const dispatch = mount();
    await toRoles();
    fireEvent.click(screen.getByRole('button', { name: 'More players' }));
    fireEvent.click(screen.getByRole('button', { name: 'Witch' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thief' }));
    fireEvent.click(more());
    fireEvent.click(screen.getByRole('button', { name: 'Next: review deck' }));
    await screen.findByRole('heading', { name: 'Review the deck' });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'configureDeck',
      playerCount: 9,
      specialRoles: ['witch', 'thief'],
      werewolves: 3,
      sheriffOn: true,
    });
  });
});
