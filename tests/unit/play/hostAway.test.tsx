// @vitest-environment jsdom
/**
 * B1: players see "Host disconnected" on top of their screen while
 * `meta/hostOnline` reads false for more than `HOST_AWAY_DELAY_MS`, and it goes
 * away by itself when the host is back. The screen underneath is never replaced.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@/game';
import type { UseRoomResult } from '@/ui/useRoom';
import { HostAwayOverlay, HOST_AWAY_DELAY_MS } from '@/play/HostAwayOverlay';
import { dealtGame, lobby } from '../game/helpers';

let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const { PlayScreen } = await import('@/play/PlayScreen');

const ME = 'p01';
const TITLE = 'Host disconnected';
const BODY = 'Waiting for the host to rejoin. Keep this screen open — your card is safe.';

/** Points the mocked `useRoom` at `state` as seen by player `ME`, with the given flag (`'missing'`: no field at all). */
function show(state: RoomState, hostOnline: boolean | null | 'missing'): void {
  const view: Record<string, unknown> = { code: 'K7QX', myId: ME, loaded: true, exists: true, isHost: false, state };
  if (hostOnline !== 'missing') view.hostOnline = hostOnline;
  const room = { dispatch: vi.fn().mockResolvedValue({ ok: true, state }), getView: () => view } as unknown as UseRoomResult['room'];
  current = { room, view: view as unknown as UseRoomResult['view'], error: null };
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const notice = () => screen.queryByText(TITLE);

/** A dealt game whose living, non-Sheriff player `ME` sees the role card. */
function dealt(): RoomState {
  const state = dealtGame({ players: 5, sheriffOn: false });
  return { ...state, sheriff: null };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  current = { room: null, view: null, error: null };
});

describe('Host disconnected overlay on /play', () => {
  it('stays hidden while the host is online, and for a room with no flag (old rooms)', () => {
    const state = dealt();
    for (const flag of [true, null, 'missing'] as const) {
      show(state, flag);
      const { unmount } = render(<PlayScreen />);
      wait(HOST_AWAY_DELAY_MS * 4);
      expect(notice(), String(flag)).toBeNull();
      expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
      unmount();
    }
  });

  it('appears only after the host has been away for the delay, as a polite status', () => {
    show(dealt(), false);
    render(<PlayScreen />);
    wait(HOST_AWAY_DELAY_MS - 1);
    expect(notice()).toBeNull();
    wait(1);
    const status = screen.getByTestId('host-away');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain(TITLE);
    expect(status.textContent).toContain(BODY);
    // The indicator is decorative; the screen underneath is still there, just inert.
    expect(status.querySelector('.host-away__dots')?.getAttribute('aria-hidden')).toBe('true');
    const under = document.querySelector('.host-away-under')!;
    expect(under.hasAttribute('inert')).toBe(true);
    expect(under.textContent).toContain('Your card has arrived');
  });

  it('never flashes for a quick refresh, and restarts the delay for the next outage', () => {
    const state = dealt();
    show(state, false);
    const { rerender } = render(<PlayScreen />);
    wait(HOST_AWAY_DELAY_MS - 500);
    show(state, true); // back within the delay
    rerender(<PlayScreen />);
    wait(HOST_AWAY_DELAY_MS);
    expect(notice()).toBeNull();
    show(state, false);
    rerender(<PlayScreen />);
    wait(HOST_AWAY_DELAY_MS - 1);
    expect(notice()).toBeNull();
    wait(1);
    expect(notice()).not.toBeNull();
  });

  it('goes away by itself when the host is back, leaving the card exactly as it was', () => {
    const state = dealt();
    show(state, true);
    const { rerender } = render(<PlayScreen />);
    const card = screen.getByRole('button', { name: 'Your card, face down. Tap to reveal.' });

    show(state, false);
    rerender(<PlayScreen />);
    // Turn the card over 1 s before the notice, well inside its 3 s auto-hide (playtest #4).
    wait(HOST_AWAY_DELAY_MS - 1000);
    fireEvent.click(card);
    expect(card.getAttribute('aria-pressed')).toBe('true');
    wait(1000);
    expect(notice()).not.toBeNull();
    expect(card.getAttribute('aria-pressed')).toBe('true'); // still face up underneath

    show(state, true);
    rerender(<PlayScreen />);
    expect(notice()).toBeNull();
    expect(document.querySelector('.host-away-under')!.hasAttribute('inert')).toBe(false);
    expect(card.isConnected).toBe(true); // the same element: never remounted
    expect(card.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows in the lobby too, over the player list', () => {
    show(lobby({ players: 3, playerCount: 5, ready: false }), false);
    render(<PlayScreen />);
    wait(HOST_AWAY_DELAY_MS);
    expect(notice()).not.toBeNull();
    expect(document.querySelector('.host-away-under')!.textContent).toContain('Name p01');
  });
});

describe('HostAwayOverlay', () => {
  it("never shows on the host's own phone", () => {
    render(
      <HostAwayOverlay hostOnline={false} isHost>
        <p>Host dashboard</p>
      </HostAwayOverlay>,
    );
    wait(HOST_AWAY_DELAY_MS * 4);
    expect(notice()).toBeNull();
    expect(screen.getByText('Host dashboard')).toBeTruthy();
  });
});
