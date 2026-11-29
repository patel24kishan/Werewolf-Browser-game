// @vitest-environment jsdom
/**
 * Bugfix A2 on /play: when the host deals, every player's screen goes black
 * and counts 3, 2, 1 in step (the same synced countdown as A1), then the card
 * is there face down, ready to tap. A phone that opens after the countdown
 * goes straight to its card. The "arrived live" signal (for A3's card
 * arrival) is true only on a phone that watched the countdown finish.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '@/game';
import { DEAL_TITLE, dealCountdownStart, useDealArrival } from '@/play/DealCountdown';
import type { UseRoomResult } from '@/ui/useRoom';
import { DEAL_COUNTDOWN, countdownLengthMs } from '@/ui/useSyncedCountdown';
import { HOST, ctx, lobby, step } from '../game/helpers';

let current: UseRoomResult = { room: null, view: null, error: null };
vi.mock('@/ui/useRoom', () => ({ useRoom: () => current }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('code=K7QX'),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const { PlayScreen } = await import('@/play/PlayScreen');

/** Server time of the deal. */
const AT = 1_700_000_000_000;
const { leadInMs: LEAD, stepMs: STEP } = DEAL_COUNTDOWN;

/** A game dealt at `AT` (no Sheriff, so everyone sees their role card). */
function dealt(): RoomState {
  return step(lobby({ players: 5, sheriffOn: false }), { type: 'deal', actorId: HOST }, ctx(7, AT));
}

/** Points the mocked `useRoom` at `state` as seen by `me`. */
function show(state: RoomState, me: string, serverTimeOffset = 0): void {
  const view = { code: 'K7QX', myId: me, loaded: true, exists: true, isHost: false, hostOnline: true, serverTimeOffset, state };
  const room = { dispatch: vi.fn().mockResolvedValue({ ok: true, state }), getView: () => view } as unknown as UseRoomResult['room'];
  current = { room, view: view as unknown as UseRoomResult['view'], error: null };
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function mockMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const overlay = () => screen.queryByTestId('synced-countdown');
const number = () => overlay()?.querySelector('.countdown__num')?.textContent ?? null;
const cardScreen = (container: HTMLElement) => container.querySelector('.cardscreen') as HTMLElement;
const announced = (container: HTMLElement) => container.querySelector('.sr-only[aria-live="polite"]')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  mockMotion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  current = { room: null, view: null, error: null };
});

describe('deal countdown on /play (A2)', () => {
  it('times 3, 2, 1 one second each after a short lead-in, with no result phase', () => {
    expect(DEAL_COUNTDOWN).toEqual({ leadInMs: 500, stepMs: 1000, from: 3, resultMs: 0 });
    expect(countdownLengthMs(DEAL_COUNTDOWN)).toBe(3500);
  });

  it('counts 3, 2, 1 over the card, then the card is there face down, ready to flip', () => {
    vi.setSystemTime(AT + 150); // the record arrived 150 ms after the deal
    show(dealt(), 'p01');
    const { container } = render(<PlayScreen />);
    expect(screen.getByRole('dialog', { name: DEAL_TITLE })).toBeTruthy();
    expect(number()).toBeNull(); // lead-in: just black
    // The card is already underneath, unreachable and not announced yet.
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(true);
    expect(announced(container)).toBe('');
    expect(cardScreen(container).dataset.arrivedLive).toBe('false');
    wait(LEAD - 150);
    expect(number()).toBe('3');
    wait(STEP);
    expect(number()).toBe('2');
    wait(STEP);
    expect(number()).toBe('1');
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    wait(STEP);
    expect(overlay()).toBeNull();
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(false);
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    expect(container.querySelector('.rcard')!.getAttribute('data-face')).toBe('down');
    expect(announced(container)).toBe('Your card has arrived');
    // A3's signal: this phone watched the countdown finish.
    expect(cardScreen(container).dataset.arrivedLive).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /face down/i }));
    expect(container.querySelector('.rcard')!.getAttribute('data-face')).toBe('up');
  });

  it('times the countdown with the server clock offset', () => {
    // This phone's clock is 4 s slow; the server offset makes up for it.
    vi.setSystemTime(AT + LEAD - 4000);
    show(dealt(), 'p01', 4000);
    render(<PlayScreen />);
    expect(number()).toBe('3');
    wait(2 * STEP);
    expect(number()).toBe('1');
  });

  it('goes straight to the card on a phone that loads after the countdown (no arrival)', () => {
    vi.setSystemTime(AT + countdownLengthMs(DEAL_COUNTDOWN) + 2000);
    show(dealt(), 'p02');
    const { container } = render(<PlayScreen />);
    expect(overlay()).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
    expect(cardScreen(container).dataset.arrivedLive).toBe('false');
    wait(10_000);
    expect(overlay()).toBeNull();
    expect(cardScreen(container).dataset.arrivedLive).toBe('false');
  });

  it('counts the rest on a phone that loads half way, and then its card arrives live', () => {
    vi.setSystemTime(AT + LEAD + STEP + 300);
    show(dealt(), 'p03');
    const { container } = render(<PlayScreen />);
    expect(number()).toBe('2');
    wait(STEP + 700);
    expect(overlay()).toBeNull();
    expect(cardScreen(container).dataset.arrivedLive).toBe('true');
  });

  it('gives reduced-motion users the numbers without the motion', () => {
    mockMotion(true);
    vi.setSystemTime(AT + LEAD);
    show(dealt(), 'p01');
    render(<PlayScreen />);
    expect(overlay()!.getAttribute('data-motion')).toBe('reduced');
    expect(number()).toBe('3');
    wait(STEP);
    expect(number()).toBe('2');
  });

  it('never shows with the reveal countdown: a reveal after the deal wins', () => {
    let s = step(dealt(), { type: 'startNight', actorId: HOST });
    s = step(s, { type: 'confirmKills', actorId: HOST });
    s = step(s, { type: 'reveal', actorId: HOST }, ctx(1, AT + 1000));
    expect(dealCountdownStart(s)).toBeNull();
    expect(dealCountdownStart(dealt())).toBe(AT);
    vi.setSystemTime(AT + LEAD + 1000);
    show(s, 'p01');
    render(<PlayScreen />);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: /night is revealed/i })).toBeTruthy();
  });

  it('shows nothing for a game with no deal record (e.g. dealt before A2)', () => {
    vi.setSystemTime(AT);
    show({ ...dealt(), deal: null }, 'p01');
    render(<PlayScreen />);
    expect(overlay()).toBeNull();
    expect(screen.getByText('Your card has arrived', { selector: 'h1' })).toBeTruthy();
  });
});

describe('useDealArrival (the signal A3 uses)', () => {
  function Probe({ covered, dealAt }: { covered: boolean; dealAt: number | null }) {
    return <span data-testid="arrived">{String(useDealArrival(covered, dealAt))}</span>;
  }
  const arrived = () => screen.getByTestId('arrived').textContent;

  it('is true only once a countdown this phone saw covering the screen has finished', () => {
    const { rerender } = render(<Probe covered={false} dealAt={AT} />);
    expect(arrived()).toBe('false'); // loaded after the countdown
    rerender(<Probe covered dealAt={AT} />);
    expect(arrived()).toBe('false'); // still counting
    rerender(<Probe covered={false} dealAt={AT} />);
    expect(arrived()).toBe('true'); // finished live
    rerender(<Probe covered={false} dealAt={AT} />);
    expect(arrived()).toBe('true'); // stays true for this deal
  });

  it('starts again for a new deal, and is false with no deal', () => {
    const { rerender } = render(<Probe covered dealAt={AT} />);
    rerender(<Probe covered={false} dealAt={AT} />);
    expect(arrived()).toBe('true');
    rerender(<Probe covered={false} dealAt={AT + 60_000} />);
    expect(arrived()).toBe('false'); // a new deal this phone did not watch
    rerender(<Probe covered={false} dealAt={null} />);
    expect(arrived()).toBe('false');
  });

  it('survives the deal time being corrected while the countdown covers the screen', () => {
    // Firebase first reports its local estimate of the server time, then the server's own value.
    const { rerender } = render(<Probe covered dealAt={AT} />);
    rerender(<Probe covered dealAt={AT + 40} />);
    rerender(<Probe covered={false} dealAt={AT + 40} />);
    expect(arrived()).toBe('true');
  });
});
