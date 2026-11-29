// @vitest-environment jsdom
/**
 * Bugfix A2 on /host: a playing host sees the deal countdown like every
 * player, then its card; a moderating host sees it before the Sheriff step
 * or the dashboard opens. After the countdown window, both go straight on.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@/game';
import { DEAL_TITLE } from '@/play/DealCountdown';
import type { UseRoomResult } from '@/ui/useRoom';
import { DEAL_COUNTDOWN, countdownLengthMs } from '@/ui/useSyncedCountdown';
import { HOST, ctx, lobby, step } from '../game/helpers';

vi.mock('qrcode.react', () => ({ QRCodeSVG: () => <svg /> }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));

const { HostScreen } = await import('@/host/HostScreen');

const AT = 1_700_000_000_000;
const { leadInMs: LEAD, stepMs: STEP } = DEAL_COUNTDOWN;

function dealt(opts: { playing: boolean; sheriffOn: boolean }): RoomState {
  const base = opts.playing
    ? lobby({ players: 4, playerCount: 5, hostMode: 'playing', hostJoins: true, sheriffOn: opts.sheriffOn })
    : lobby({ players: 5, sheriffOn: opts.sheriffOn });
  return step(base, { type: 'deal', actorId: HOST }, ctx(7, AT));
}

function show(state: RoomState, serverTimeOffset = 0): void {
  const view = { code: 'K7QX', myId: HOST, loaded: true, exists: true, isHost: true, hostOnline: true, serverTimeOffset, state };
  const room = { dispatch: vi.fn().mockResolvedValue({ ok: true, state }), getView: () => view } as unknown as UseRoomResult['room'];
  current = { room, view: view as unknown as UseRoomResult['view'], error: null };
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

const number = () => screen.queryByTestId('synced-countdown')?.querySelector('.countdown__num')?.textContent ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  current = { room: null, view: null, error: null };
});

describe('deal countdown on /host (A2)', () => {
  it('shows a playing host the countdown, then its card face down (arrived live)', () => {
    vi.setSystemTime(AT + LEAD);
    show(dealt({ playing: true, sheriffOn: false }));
    const { container } = render(<HostScreen />);
    expect(screen.getByRole('dialog', { name: DEAL_TITLE })).toBeTruthy();
    expect(number()).toBe('3');
    wait(3 * STEP);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    expect(container.querySelector('.rcard')!.getAttribute('data-face')).toBe('down');
    expect((container.querySelector('.cardscreen') as HTMLElement).dataset.arrivedLive).toBe('true');
  });

  it('shows a moderating host the countdown before the dashboard opens', () => {
    vi.setSystemTime(AT + 100);
    show(dealt({ playing: false, sheriffOn: false }));
    const { container } = render(<HostScreen />);
    expect(screen.getByRole('dialog', { name: DEAL_TITLE })).toBeTruthy();
    // The dashboard waits underneath, out of reach.
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(true);
    wait(LEAD - 100);
    expect(number()).toBe('3');
    wait(3 * STEP);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(false);
    expect(screen.getByRole('heading', { name: 'Cards dealt', level: 1 })).toBeTruthy();
  });

  it('shows a moderating host the countdown before the Sheriff step', () => {
    vi.setSystemTime(AT + LEAD + STEP);
    show(dealt({ playing: false, sheriffOn: true }));
    render(<HostScreen />);
    expect(number()).toBe('2');
    wait(2 * STEP);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect(screen.getByRole('heading', { name: "Who's the Sheriff?", level: 1 })).toBeTruthy();
  });

  it('goes straight to the dashboard or card after the countdown window', () => {
    vi.setSystemTime(AT + countdownLengthMs(DEAL_COUNTDOWN) + 1);
    show(dealt({ playing: false, sheriffOn: false }));
    const first = render(<HostScreen />);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cards dealt', level: 1 })).toBeTruthy();
    first.unmount();
    show(dealt({ playing: true, sheriffOn: false }));
    const { container } = render(<HostScreen />);
    expect(screen.queryByTestId('synced-countdown')).toBeNull();
    expect((container.querySelector('.cardscreen') as HTMLElement).dataset.arrivedLive).toBe('false');
  });
});
