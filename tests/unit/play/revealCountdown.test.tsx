// @vitest-environment jsdom
/**
 * Bugfix A1 on /play: when the host reveals, every player's screen goes black
 * and counts 3, 2, 1. Playtest #12: then no list of names; each phone goes
 * straight to its own screen: the victim's killed card (its attack plays only
 * after the countdown is closed), everyone else's own card.
 * A phone that opens after the countdown window shows nothing extra.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@/game';
import type { UseRoomResult } from '@/ui/useRoom';
import { seenKey } from '@/play/attackEffects';
import { REVEAL_COUNTDOWN, countdownLengthMs } from '@/ui/useSyncedCountdown';
import { HOST, ctx, dealtGame, step } from '../game/helpers';

let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const { PlayScreen } = await import('@/play/PlayScreen');

/** Server time of the reveal. */
const AT = 1_700_000_000_000;
const { leadInMs: LEAD, stepMs: STEP } = REVEAL_COUNTDOWN;
const COUNT_END = LEAD + 3 * STEP;

/** A dealt game revealed at `AT` with `kills` dead (no Sheriff, so everyone sees their role card). */
function revealed(kills: string[]): RoomState {
  let s = step(dealtGame({ players: 5, sheriffOn: false }), { type: 'startNight', actorId: HOST });
  for (const id of kills) s = step(s, { type: 'toggleKilled', actorId: HOST, playerId: id });
  s = step(s, { type: 'confirmKills', actorId: HOST });
  return step(s, { type: 'reveal', actorId: HOST }, ctx(1, AT));
}

/** Points the mocked `useRoom` at `state` as seen by `me`. */
function show(state: RoomState, me: string, serverTimeOffset?: number): void {
  const view: Record<string, unknown> = { code: 'K7QX', myId: me, loaded: true, exists: true, isHost: false, hostOnline: true, state };
  if (serverTimeOffset !== undefined) view.serverTimeOffset = serverTimeOffset;
  const room = { dispatch: vi.fn().mockResolvedValue({ ok: true, state }), getView: () => view } as unknown as UseRoomResult['room'];
  current = { room, view: view as unknown as UseRoomResult['view'], error: null };
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const overlay = () => screen.queryByTestId('synced-countdown');
const number = () => overlay()?.querySelector('.countdown__num')?.textContent ?? null;
let vibrate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  vibrate = vi.fn(() => true);
  Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'vibrate');
  current = { room: null, view: null, error: null };
});

describe('reveal countdown on /play (A1)', () => {
  it('shows a non-victim the countdown, then straight back to their own card: no names', () => {
    const state = revealed(['p02', 'p04']);
    vi.setSystemTime(AT + 150); // the record arrived 150 ms after the reveal
    show(state, 'p01', 0);
    render(<PlayScreen />);
    expect(screen.getByRole('dialog', { name: /night is revealed/i })).toBeTruthy();
    expect(number()).toBeNull(); // lead-in: just black
    wait(LEAD - 150);
    expect(number()).toBe('3');
    wait(STEP);
    expect(number()).toBe('2');
    wait(STEP);
    expect(number()).toBe('1');
    wait(STEP);
    expect(overlay()).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    // No list of who was killed anywhere on a survivor's phone.
    expect(screen.queryByText('Name p02')).toBeNull();
    expect(screen.queryByText('Name p04')).toBeNull();
    expect(screen.queryByText('Killed tonight')).toBeNull();
    expect(vibrate).not.toHaveBeenCalled(); // not a victim
  });

  it('goes straight back to the card when nobody died, with no message', () => {
    vi.setSystemTime(AT + COUNT_END);
    show(revealed([]), 'p01', 0);
    render(<PlayScreen />);
    expect(overlay()).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    expect(screen.queryByText('Everyone survived the night')).toBeNull();
  });

  it("shows the victim its killed card as the countdown ends, never during or before it", () => {
    vi.setSystemTime(AT + 100);
    show(revealed(['p01']), 'p01', 0);
    const { container } = render(<PlayScreen />);
    // The dead screen is already underneath, but the attack waits.
    // Every 100 ms from the lead-in to 1 ms before the numbers end: no attack yet.
    for (let t = 100; t < COUNT_END - 1; ) {
      expect(vibrate, `at +${t}`).not.toHaveBeenCalled();
      expect(container.querySelector('.attack-flash'), `at +${t}`).toBeNull();
      const next = Math.min(t + 100, COUNT_END - 1);
      wait(next - t);
      t = next;
    }
    expect(overlay()).not.toBeNull();
    expect(vibrate).not.toHaveBeenCalled();
    wait(1); // the numbers end
    expect(overlay()).toBeNull();
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.attack-flash')).not.toBeNull();
    expect(screen.getByText('The wolves got you')).toBeTruthy();
  });

  it('times the countdown with the server clock offset', () => {
    // This phone's clock is 4 s slow; the server offset makes up for it.
    vi.setSystemTime(AT + LEAD - 4000);
    show(revealed(['p02']), 'p01', 4000);
    render(<PlayScreen />);
    expect(number()).toBe('3');
  });

  it('shows nothing extra after the window: straight to the normal view (and no replayed attack)', () => {
    const state = revealed(['p01']);
    vi.setSystemTime(AT + countdownLengthMs(REVEAL_COUNTDOWN) + 2000);
    // A survivor refreshing later.
    show(state, 'p02', 0);
    const first = render(<PlayScreen />);
    expect(overlay()).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    first.unmount();
    // The victim refreshing later, having already seen its attack.
    sessionStorage.setItem(seenKey('K7QX', 'p01'), String(state.events.p01.killedAt));
    show(state, 'p01', 0);
    const { container } = render(<PlayScreen />);
    expect(overlay()).toBeNull();
    expect(screen.getByText('The wolves got you')).toBeTruthy();
    expect(vibrate).not.toHaveBeenCalled();
    expect(container.querySelector('.attack-flash')).toBeNull();
  });

  it('works for a view with no offset field (counts as 0)', () => {
    vi.setSystemTime(AT + LEAD);
    show(revealed(['p02']), 'p01');
    render(<PlayScreen />);
    expect(number()).toBe('3');
  });
});
