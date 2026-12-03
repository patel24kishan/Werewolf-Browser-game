// @vitest-environment jsdom
/** Playtest #7: the host records the table's vote on the day dashboard, then confirms it. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRoomState, type RoomState } from '@/game';
import { Dashboard, type DashboardProps } from '@/host/dashboard/Dashboard';
import { HostGame } from '@/host/dashboard/HostGame';
import type { DashPlayer } from '@/host/dashboard/types';
import type { Room } from '@/net';

afterEach(cleanup);

const players: DashPlayer[] = [
  { id: 'a', name: 'Asha', role: 'seer', alive: true, killed: false },
  { id: 'b', name: 'Ben', role: 'werewolf', alive: true, killed: false },
  { id: 'f', name: 'Farah', role: 'villager', alive: false, killed: false },
];

function setup(over: Partial<DashboardProps> = {}) {
  const props: DashboardProps = {
    status: 'day',
    players,
    busy: false,
    error: null,
    onToggleKilled: vi.fn(),
    onNightFalls: vi.fn(),
    onLockIn: vi.fn(),
    onVoteOut: vi.fn(),
    ...over,
  };
  render(<Dashboard {...props} />);
  return props;
}

const votedOut = (name: string) => screen.queryByRole('button', { name: `Voted out: ${name}` });

describe('the day vote on the host dashboard', () => {
  it('offers "Voted out" for each living player in the day, none for the dead', () => {
    setup();
    expect(votedOut('Asha')).not.toBeNull();
    expect(votedOut('Ben')).not.toBeNull();
    expect(votedOut('Farah')).toBeNull();
    expect(screen.getByText(/A tie\? Tap Night falls\./)).toBeTruthy();
  });

  it('offers no vote at night, before the first night, or without the handler', () => {
    setup({ status: 'night' });
    expect(votedOut('Asha')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Killed: Asha' })).toBeTruthy();
    cleanup();
    setup({ status: 'dealt' });
    expect(votedOut('Asha')).toBeNull();
    cleanup();
    setup({ onVoteOut: undefined });
    expect(votedOut('Asha')).toBeNull();
  });

  it('picks one player at a time: another tap moves it, a second tap clears it', () => {
    setup();
    expect(screen.getByRole('button', { name: 'Night falls' })).toBeTruthy();
    fireEvent.click(votedOut('Ben')!);
    expect(votedOut('Ben')!.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Confirm: Ben is voted out' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Night falls' })).toBeNull();
    fireEvent.click(votedOut('Asha')!);
    expect(votedOut('Ben')!.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Confirm: Asha is voted out' })).toBeTruthy();
    fireEvent.click(votedOut('Asha')!);
    expect(screen.getByRole('button', { name: 'Night falls' })).toBeTruthy();
  });

  it('sends nothing until confirmed; Go back changes nothing', () => {
    const p = setup();
    fireEvent.click(votedOut('Ben')!);
    expect(p.onVoteOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Ben is voted out' }));
    const sheet = screen.getByRole('dialog', { name: 'Vote out Ben?' });
    expect(within(sheet).getByText('Werewolf · voted out by the village')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Go back' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onVoteOut).not.toHaveBeenCalled();
    expect(votedOut('Ben')!.getAttribute('aria-pressed')).toBe('true');
  });

  it('confirming sends the vote once and clears the pick', () => {
    const p = setup();
    fireEvent.click(votedOut('Ben')!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Ben is voted out' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vote out' }));
    expect(p.onVoteOut).toHaveBeenCalledTimes(1);
    expect(p.onVoteOut).toHaveBeenCalledWith('b');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Night falls' })).toBeTruthy();
  });
});

describe('HostGame sends the vote', () => {
  it('dispatches voteOut for the confirmed player', async () => {
    const base = newRoomState('host', 1);
    if (!base.ok) throw new Error('state');
    const mk = (name: string, alive = true) => ({ name, ready: true, connected: true, alive });
    const state = {
      ...base.state,
      meta: { ...base.state.meta, status: 'day' },
      deck: { playerCount: 5, specialRoles: [], werewolves: 1 },
      players: { a: mk('Asha'), b: mk('Ben'), c: mk('Chloe'), d: mk('Dev'), e: mk('Eli', false) },
      cards: { a: { role: 'seer' }, b: { role: 'werewolf' }, c: { role: 'villager' }, d: { role: 'villager' }, e: { role: 'villager' } },
    } as RoomState;
    const dispatch = vi.fn(async () => ({ ok: true as const, state }));
    render(<HostGame room={{ dispatch } as unknown as Room} state={state} />);
    fireEvent.click(votedOut('Dev')!);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm: Dev is voted out' }));
    await act(async () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vote out' })));
    expect(dispatch).toHaveBeenCalledWith({ type: 'voteOut', playerId: 'd' });
  });
});
