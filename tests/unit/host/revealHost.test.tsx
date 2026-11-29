// @vitest-environment jsdom
/**
 * Bugfix A1 on /host: a playing host is a player, so it sees the reveal
 * countdown like everyone; a moderating host's dashboard is unchanged.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@/game';
import type { UseRoomResult } from '@/ui/useRoom';
import { REVEAL_COUNTDOWN } from '@/ui/useSyncedCountdown';
import { HOST, ctx, dealtGame, step } from '../game/helpers';

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));

const { HostScreen } = await import('@/host/HostScreen');

const AT = 1_700_000_000_000;

function revealed(playing: boolean): RoomState {
  const base = playing
    ? dealtGame({ players: 4, playerCount: 5, hostMode: 'playing', hostJoins: true, sheriffOn: false })
    : dealtGame({ players: 5, sheriffOn: false });
  let s = step(base, { type: 'startNight', actorId: HOST });
  s = step(s, { type: 'toggleKilled', actorId: HOST, playerId: 'p02' });
  s = step(s, { type: 'confirmKills', actorId: HOST });
  return step(s, { type: 'reveal', actorId: HOST }, ctx(1, AT));
}

function show(state: RoomState): void {
  const view = { code: 'K7QX', myId: HOST, loaded: true, exists: true, isHost: true, hostOnline: true, serverTimeOffset: 0, state };
  const room = { dispatch: vi.fn().mockResolvedValue({ ok: true, state }), getView: () => view } as unknown as UseRoomResult['room'];
  current = { room, view: view as unknown as UseRoomResult['view'], error: null };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(AT + REVEAL_COUNTDOWN.leadInMs);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  current = { room: null, view: null, error: null };
});

describe('reveal countdown on /host (A1)', () => {
  it('shows a playing host the countdown like every player', () => {
    show(revealed(true));
    render(<HostScreen />);
    const dialog = screen.getByTestId('synced-countdown');
    expect(dialog.querySelector('.countdown__num')!.textContent).toBe('3');
  });

  it("leaves a moderating host's dashboard as it was", () => {
    show(revealed(false));
    render(<HostScreen />);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Day', level: 1 })).toBeTruthy();
  });
});
