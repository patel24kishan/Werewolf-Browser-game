// @vitest-environment jsdom
/**
 * Bugfix B3: the Thief's first-night turn on its own phone, and the host's view of the swap.
 * Playtest #6: the host opens the turn from the dashboard, and the Thief's card does not
 * hide itself while the turn is open. Playtest 6a: no "Keep my card".
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newRoomState, type RoomState, type ThiefPick } from '@/game';
import { HostGame } from '@/host/dashboard/HostGame';
import type { Room } from '@/net';
import { CARD_AUTO_HIDE_MS } from '@/play/CardScreen';
import { PlayerView } from '@/play/PlayerView';
import { thiefTurnFor, type ThiefTurnProps } from '@/play/ThiefTurn';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function stateWith(opts: {
  status?: 'dealt' | 'night' | 'day';
  spares?: string[];
  open?: boolean;
  done?: boolean;
  by?: string | null;
  thiefCard?: boolean;
}): RoomState {
  const base = newRoomState('host', 1);
  if (!base.ok) throw new Error('state');
  const mk = (name: string) => ({ name, ready: true, connected: true, alive: true });
  return {
    ...base.state,
    meta: { ...base.state.meta, status: opts.status ?? 'night' },
    deck: { playerCount: 5, specialRoles: ['thief'], werewolves: 1 },
    players: { a: mk('Asha'), b: mk('Ben'), c: mk('Chloe'), d: mk('Dev'), e: mk('Eli') },
    cards: {
      a: { role: opts.thiefCard === false ? 'villager' : 'thief' },
      b: { role: 'werewolf' },
      c: { role: 'seer' },
      d: { role: 'villager' },
      e: { role: 'villager' },
    },
    spares: opts.spares ?? ['werewolf', 'cupid'],
    thief: { open: opts.open ?? true, done: opts.done ?? false, by: opts.by ?? null },
  } as RoomState;
}

function card(role: string, thiefTurn?: ThiefTurnProps) {
  return <PlayerView name="Asha" code="K7QX" role={role} playerId="a" alive isSheriff={false} thiefTurn={thiefTurn} />;
}

function turn(spares: string[], onPick = vi.fn<(pick: ThiefPick) => Promise<boolean>>(async () => true)): ThiefTurnProps & { onPick: typeof onPick } {
  return { spares, onPick };
}

const faceDown = () => screen.queryByRole('button', { name: 'Your card, face down. Tap to reveal.' });
const faceUp = (name: string) => screen.queryByRole('button', { name: `Your card: ${name}. Tap to hide.` });

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('thiefTurnFor (which phone gets the panel)', () => {
  const room = { dispatch: vi.fn(async () => ({ ok: true as const, state: stateWith({}) })) };

  it('gives the panel to the Thief only, at night, once the host opened the turn, until it is over', () => {
    const s = stateWith({});
    expect(thiefTurnFor(s, 'a', room)).toMatchObject({ spares: ['werewolf', 'cupid'] });
    for (const id of ['b', 'c', 'host']) expect(thiefTurnFor(s, id, room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ open: false }), 'a', room)).toBeUndefined(); // the host has not called the Thief (#6)
    expect(thiefTurnFor(stateWith({ status: 'dealt' }), 'a', room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ status: 'day' }), 'a', room)).toBeUndefined();
    expect(thiefTurnFor(stateWith({ done: true }), 'a', room)).toBeUndefined();
  });

  it('sends the pick as a thiefSwap from this phone', async () => {
    const t = thiefTurnFor(stateWith({}), 'a', room)!;
    expect(await t.onPick(1)).toBe(true);
    expect(room.dispatch).toHaveBeenCalledWith({ type: 'thiefSwap', pick: 1 });
  });
});

describe("the Thief's panel on the card screen", () => {
  it('is absent for a player who is not the Thief, or before the host opens the turn', () => {
    render(card('seer'));
    expect(screen.queryByText('Your turn: the 2 spare cards')).toBeNull();
    cleanup();
    render(card('thief')); // the Thief at night, not called yet: thiefTurnFor gave nothing
    expect(screen.queryByText('Your turn: the 2 spare cards')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show the spare cards' })).toBeNull();
  });

  it('keeps the spares hidden until "Show the spare cards" is tapped, and offers no "Keep my card" (6a)', () => {
    render(card('thief', turn(['seer', 'cupid'])));
    expect(screen.getByRole('heading', { name: 'Your turn: the 2 spare cards' })).toBeTruthy();
    expect(screen.getByText(/Take one of the 2 spare cards/)).toBeTruthy();
    expect(screen.queryByText('Cupid')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Take this card' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    expect(screen.getByRole('img', { name: 'Seer' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Cupid' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Take this card' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Keep my card' })).toBeNull();
    expect(screen.queryByText(/Keep my card/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Hide the spare cards' }));
    expect(screen.queryByText('Cupid')).toBeNull();
  });

  it('offers the same two choices when both spares are Werewolves', () => {
    render(card('thief', turn(['werewolf', 'werewolf'])));
    fireEvent.click(screen.getByRole('button', { name: 'Show the spare cards' }));
    expect(screen.getAllByRole('button', { name: 'Take this card' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Keep my card' })).toBeNull();
  });

  it('takes the chosen card, then shows the new card face up, names it once, and hides it after 3 s', async () => {
    vi.useFakeTimers();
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
    expect(faceUp('Cupid')).not.toBeNull();
    wait(CARD_AUTO_HIDE_MS - 1);
    expect(faceUp('Cupid')).not.toBeNull();
    wait(1);
    expect(faceDown()).not.toBeNull();
  });

  it("keeps the Thief's card face up while the turn is open, then the 3 s auto-hide is back (#6)", () => {
    vi.useFakeTimers();
    const view = render(card('thief', turn(['seer', 'villager'])));
    fireEvent.click(faceDown()!);
    expect(screen.getByText('Tap the card to hide it')).toBeTruthy();
    wait(CARD_AUTO_HIDE_MS * 5);
    expect(faceUp('Thief')).not.toBeNull();
    fireEvent.click(faceUp('Thief')!); // a tap still hides it
    expect(faceDown()).not.toBeNull();
    fireEvent.click(faceDown()!);

    // The host reveals the night: the turn closes without a choice, and the card hides itself again.
    view.rerender(card('thief'));
    expect(screen.getByText('Hides by itself in 3 seconds. Tap to hide it now.')).toBeTruthy();
    wait(CARD_AUTO_HIDE_MS);
    expect(faceDown()).not.toBeNull();
  });

  it('turns face down when a new card arrives that this phone did not take (a new deal)', () => {
    const view = render(card('thief', turn(['seer', 'villager'])));
    fireEvent.click(faceDown()!);
    expect(faceUp('Thief')).not.toBeNull();
    view.rerender(card('seer'));
    expect(faceDown()).not.toBeNull();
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

describe("the host's Thief control (playtest #6)", () => {
  function host(state: RoomState) {
    const dispatch = vi.fn(async () => ({ ok: true as const, state }));
    render(<HostGame room={{ dispatch } as unknown as Room} state={state} />);
    return dispatch;
  }
  const thiefBlock = () => screen.queryByRole('region', { name: 'Thief' });

  it("offers \"Open the Thief's turn\" on the first night, and sends openThiefTurn", async () => {
    const dispatch = host(stateWith({ open: false }));
    const block = thiefBlock()!;
    expect(within(block).getByText(/Call the Thief, then open their turn/)).toBeTruthy();
    await act(async () => fireEvent.click(within(block).getByRole('button', { name: "Open the Thief's turn" })));
    expect(dispatch).toHaveBeenCalledWith({ type: 'openThiefTurn' });
  });

  it('says it is waiting once the turn is open, with no button', () => {
    host(stateWith({ open: true }));
    const block = thiefBlock()!;
    expect(within(block).getByRole('status').textContent).toBe("The Thief's phone shows the spare cards. Waiting for them to take one.");
    expect(within(block).queryByRole('button')).toBeNull();
  });

  it('says which card the Thief took', () => {
    const s = stateWith({ done: true, by: 'a' });
    host({ ...s, cards: { ...s.cards, a: { role: 'cupid' } } });
    expect(within(thiefBlock()!).getByRole('status').textContent).toBe('The Thief took the Cupid.');
  });

  it('says nobody plays the Thief when its card was left among the spares', () => {
    host(stateWith({ open: false, thiefCard: false, spares: ['thief', 'villager'] }));
    expect(within(thiefBlock()!).getByRole('status').textContent).toMatch(/nobody plays the Thief/);
    expect(screen.queryByRole('button', { name: "Open the Thief's turn" })).toBeNull();
  });

  it('is hidden before the night, after the first reveal, and without the Thief in the deck', () => {
    host(stateWith({ status: 'dealt', open: false }));
    expect(thiefBlock()).toBeNull();
    cleanup();
    host({ ...stateWith({ open: true, done: true }), reveal: { at: 5, victims: [] } });
    expect(thiefBlock()).toBeNull();
    cleanup();
    const plain = stateWith({ open: false, thiefCard: false });
    host({ ...plain, deck: { ...plain.deck, specialRoles: [] } });
    expect(thiefBlock()).toBeNull();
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
