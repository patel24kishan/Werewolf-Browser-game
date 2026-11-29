// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RoomState, SpecialRoleId } from '@/game';
import { Dashboard, type DashboardProps } from '@/host/dashboard/Dashboard';
import { HostGame } from '@/host/dashboard/HostGame';
import type { DashPlayer } from '@/host/dashboard/types';
import type { Room } from '@/net';

afterEach(cleanup);

const players: DashPlayer[] = [
  { id: 'a', name: 'Asha', role: 'witch', alive: true, killed: false },
  { id: 'b', name: 'Ben', role: 'werewolf', alive: true, killed: false },
];

function setup(over: Partial<DashboardProps> = {}) {
  const props: DashboardProps = {
    status: 'night',
    players,
    busy: false,
    error: null,
    onToggleKilled: vi.fn(),
    onNightFalls: vi.fn(),
    onLockIn: vi.fn(),
    ...over,
  };
  render(<Dashboard {...props} />);
  return props;
}

const heal = () => screen.getByRole('button', { name: /^Heal potion/ });
const poison = () => screen.getByRole('button', { name: /^Poison potion/ });

describe('Dashboard potion block', () => {
  it('is hidden when the Witch is not in the deck', () => {
    setup();
    expect(screen.queryByText('Witch potions')).toBeNull();
    expect(screen.queryByRole('button', { name: /potion/i })).toBeNull();
  });

  it.each(['dealt', 'night', 'day'] as const)('shows both potions in %s', (status) => {
    setup({ status, potions: { healUsed: false, poisonUsed: false }, onTogglePotion: vi.fn() });
    const block = screen.getByRole('region', { name: 'Witch potions' });
    expect(within(block).getAllByRole('button')).toHaveLength(2);
    expect(heal().tagName).toBe('BUTTON');
    expect(poison().tagName).toBe('BUTTON');
  });

  it('reflects used and available in aria-pressed and in text', () => {
    setup({ potions: { healUsed: true, poisonUsed: false }, onTogglePotion: vi.fn() });
    expect(heal().getAttribute('aria-pressed')).toBe('true');
    expect(poison().getAttribute('aria-pressed')).toBe('false');
    expect(within(heal()).getByText('Used')).toBeTruthy();
    expect(within(poison()).getByText('Available')).toBeTruthy();
    expect(heal().className).toContain('potion--used');
    expect(poison().className).not.toContain('potion--used');
    // Icons are inline SVG, hidden from assistive tech.
    expect(heal().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('toggles: an available potion is marked used, a used one is marked available again', () => {
    const onTogglePotion = vi.fn();
    setup({ potions: { healUsed: false, poisonUsed: true }, onTogglePotion });
    fireEvent.click(heal());
    expect(onTogglePotion).toHaveBeenLastCalledWith('heal', true);
    fireEvent.click(poison());
    expect(onTogglePotion).toHaveBeenLastCalledWith('poison', false);
  });
});

function gameState(specialRoles: SpecialRoleId[], witch = { healUsed: false, poisonUsed: false }): RoomState {
  const player = (name: string) => ({ name, ready: true, connected: true, alive: true });
  return {
    meta: { hostId: 'host', hostMode: 'moderating', status: 'night', sheriffOn: false, createdAt: 1 },
    deck: { playerCount: 5, specialRoles },
    players: { a: player('Asha'), b: player('Ben'), c: player('Chloe'), d: player('Dev'), f: player('Farah') },
    cards: { a: { role: 'werewolf' }, b: { role: 'seer' }, c: { role: 'witch' }, d: { role: 'villager' }, f: { role: 'villager' } },
    spares: [],
    sheriff: null,
    night: { killed: {}, locked: false },
    events: {},
    witch,
    thief: { done: false, by: null },
    reveal: null,
    deal: null,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('HostGame potion wiring', () => {
  it('hides the block when the deck has no Witch', () => {
    const room = { dispatch: vi.fn() } as unknown as Room;
    render(<HostGame room={room} state={gameState([])} />);
    expect(screen.queryByRole('region', { name: 'Witch potions' })).toBeNull();
  });

  it('dispatches setPotionUsed for the potion tapped', async () => {
    const dispatch = vi.fn(async () => ({ ok: true as const, state: {} as RoomState }));
    const room = { dispatch } as unknown as Room;
    render(<HostGame room={room} state={gameState(['witch'], { healUsed: true, poisonUsed: false })} />);
    expect(heal().getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(heal());
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'setPotionUsed', potion: 'heal', used: false }));
  });

  it('sends both potions when Heal then Poison are tapped quickly', async () => {
    const write = deferred();
    const dispatch = vi.fn(async () => {
      await write.promise;
      return { ok: true as const, state: {} as RoomState };
    });
    const room = { dispatch } as unknown as Room;
    render(<HostGame room={room} state={gameState(['witch'])} />);
    fireEvent.click(heal());
    fireEvent.click(poison()); // while the heal write is still in flight
    expect(dispatch).toHaveBeenCalledWith({ type: 'setPotionUsed', potion: 'heal', used: true });
    expect(dispatch).toHaveBeenCalledWith({ type: 'setPotionUsed', potion: 'poison', used: true });
    expect(dispatch).toHaveBeenCalledTimes(2);
    // A potion write in flight does not put the primary button into its busy state.
    expect(screen.getByRole('button', { name: 'Lock in — no kills tonight' })).toBeTruthy();
    write.resolve();
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(2));
  });
});
