// @vitest-environment jsdom
/** Bugfix B3: the Thief's first-night turn on its own phone, and the host's view of the swap. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRoomState, type RoomState, type ThiefPick } from '@/game';
import { HostGame } from '@/host/dashboard/HostGame';
import type { Room } from '@/net';
import { PlayerView } from '@/play/PlayerView';
import { thiefTurnFor, type ThiefTurnProps } from '@/play/ThiefTurn';

afterEach(cleanup);

function stateWith(opts: { status?: 'dealt' | 'night' | 'day'; spares?: string[]; done?: boolean; by?: string | null }): RoomState {
  const base = newRoomState('host', 1);
  if (!base.ok) throw new Error('state');
  const mk = (name: string) => ({ name, ready: true, connected: true, alive: true });
  return {
    ...base.state,
    meta: { ...base.state.meta, status: opts.status ?? 'night' },
    deck: { playerCount: 5, specialRoles: ['thief'], werewolves: 1 },
    players: { a: mk('Asha'), b: mk('Ben'), c: mk('Chloe'), d: mk('Dev'), e: mk('Eli') },
    cards: { a: { role: 'thief' }, b: { role: 'werewolf' }, c: { role: 'seer' }, d: { role: 'villager' }, e: { role: 'villager' } },
    spares: opts.spares ?? ['werewolf', 'cupid'],
    thief: { done: opts.done ?? false, by: opts.by ?? null },
  } as RoomState;
}

function card(role: string, thiefTurn?: ThiefTurnProps) {
  return (
    <PlayerView name="Asha" code="K7QX" role={role} playerId="a" alive isSheriff={false} thiefTurn={thiefTurn} />
  );
}

function turn(spares: string[], onPick = vi.fn<(pick: ThiefPick) => Promise<boolean>>(async () => true)): ThiefTurnProps & { onPick: typeof onPick } {
  return { spares, mustTake: spares[0] === 'werewolf' && spares[1] === 'werewolf', onPick };
}

describe('thiefTurnFor (which phone gets the panel)', () => {
  const room = { dispatch: vi.fn(async () => ({ ok: true as const, state: stateWith({}) })) };

  it('gives the panel to the Thief only, at night, while the turn is open', () => {
    const s = stateWith({});
    expect(thiefTurnFor(s, 'a', room)).toMatchObject({ spares: ['werewolf', 'cupid'], mustTake: false });
    for (const id of ['b', 'c', 'host']) expect(thiefTurnFor(s, id, room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ status: 'dealt' }), 'a', room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ status: 'day' }), 'a', room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ done: true }), 'a', room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ spares: ['werewolf', 'werewolf'] }), 'a', room)?.mustTake).toBe(true);
  });

  it('sends the pick as a thiefSwap from this phone', async () => {
    const t = thiefTurnFor(stateWith({}), 'a', room)!;
    expect(await t.onPick(1)).toBe(true);
    expect(room.dispatch).toHaveBeenCalledWith({ type: 'thiefSwap', pick: 1 });
  });
});

describe("the Thief's panel on the card screen", () => {
  it('is absent for a player who is not the Thief (or whose turn is over)', () => {
    render(card('seer'));
    expect(screen.queryByText('Your turn: the 2 spare cards')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show the spare cards' })).toBeNull();
  });

  it('keeps the spares hidden until "Show the spare cards" is tapped', () => {
    render(card('thief', turn(['werewolf', 'cupid'])));
    expect(screen.getByRole('heading', { name: 'Your turn: the 2 spare cards' })).toBeTruthy();
    expect(screen.queryByText('Cupid')).toBeNull();
    expect(screen.queryByRole('img', { name: 'Werewolf' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take this card' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    expect(screen.getByRole('img', { name: 'Werewolf' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Cupid' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Take this card' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Keep my card' })).toBeTruthy();
    expect(screen.queryByText(/you must take one/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hide the spare cards' }));
    expect(screen.queryByText('Cupid')).toBeNull();
  });

  it('has no "Keep my card" when both spares are Werewolves, and says why', () => {
    render(card('thief', turn(['werewolf', 'werewolf'])));
    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    expect(screen.queryByRole('button', { name: 'Keep my card' })).toBeNull();
    expect(screen.getByText('Both are Werewolves — you must take one.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Take this card' })).toHaveLength(2);
  });

  it('takes the chosen card, then shows the new card face down and names it once', async () => {
    const t = turn(['werewolf', 'cupid']);
    const view = render(card('thief', t));
    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    const cupid = screen.getAllByRole('button', { name: 'Take this card' })[1];
    expect(cupid.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(cupid.getAttribute('aria-describedby')!)?.textContent).toBe('Cupid');
    await act(async () => fireEvent.click(cupid));
    expect(t.onPick).toHaveBeenCalledWith(1);

    // The room view now has the new card and the turn is over.
    view.rerender(card('cupid'));
    expect(screen.queryByText('Your turn: the 2 spare cards')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('You are now the Cupid.');
    expect(screen.getByRole('button', { name: 'Your card, face down. Tap to reveal.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Your card, face down. Tap to reveal.' }));
    expect(screen.getByRole('button', { name: 'Your card: Cupid. Tap to hide.' })).toBeTruthy();
  });

  it('turns the card face down again when the swap lands while it is face up', () => {
    const view = render(card('thief', turn(['seer', 'villager'])));
    fireEvent.click(screen.getByRole('button', { name: 'Your card, face down. Tap to reveal.' }));
    expect(screen.getByRole('button', { name: 'Your card: Thief. Tap to hide.' })).toBeTruthy();
    view.rerender(card('seer'));
    expect(screen.getByRole('button', { name: 'Your card, face down. Tap to reveal.' })).toBeTruthy();
  });

  it('keeps the Thief card on "Keep my card"', async () => {
    const t = turn(['seer', 'villager']);
    const view = render(card('thief', t));
    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Keep my card' })));
    expect(t.onPick).toHaveBeenCalledWith('keep');
    view.rerender(card('thief'));
    expect(screen.queryByText('Your turn: the 2 spare cards')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('You kept the Thief card.');
  });

  it('says so when the choice was not written, and lets the Thief try again', async () => {
    const t = turn(['seer', 'villager'], vi.fn(async () => false));
    render(card('thief', t));
    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    await act(async () => fireEvent.click(screen.getAllByRole('button', { name: 'Take this card' })[0]));
    expect(screen.getByRole('alert').textContent).toBe("That didn't go through. Try again.");
    expect(screen.getAllByRole('button', { name: 'Take this card' })[0].hasAttribute('disabled')).toBe(false);
  });

  it('waits for the spares before offering anything', () => {
    render(card('thief', turn([])));
    expect(screen.getByText('Getting the spare cards…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show the spare cards' })).toBeNull();
  });
});

describe("the host's dashboard after the swap", () => {
  it('shows the new role, noting it was swapped from the Thief', () => {
    const s = stateWith({ done: true, by: 'a' });
    const swapped = { ...s, cards: { ...s.cards, a: { role: 'werewolf' as const } } };
    const room = { dispatch: vi.fn() } as unknown as Room;
    render(<HostGame room={room} state={swapped} />);
    fireEvent.click(screen.getByRole('button', { name: 'Asha' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Werewolf' })).toBeTruthy();
    expect(within(dialog).getByText('Swapped from the Thief')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close card' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ben' }));
    expect(within(screen.getByRole('dialog')).queryByText('Swapped from the Thief')).toBeNull();
  });
});
