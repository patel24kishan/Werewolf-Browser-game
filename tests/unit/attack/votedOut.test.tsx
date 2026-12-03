// @vitest-environment jsdom
/**
 * Playtest #7: a voted-out phone goes black with "You were voted out", then the
 * black fades away to show the card: no claws, and once per vote.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AttackOverlay } from '@/play/AttackOverlay';
import { ATTACK_VIBRATION } from '@/play/attackEffects';
import { CardScreen } from '@/play/CardScreen';
import { VOTE_BLACKOUT_MS, VOTE_FADE_MS } from '@/play/useAttackPlayback';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const props = { name: 'Ben', code: 'K7QX', playerId: 'p2', role: 'werewolf' };
const blackout = (c: HTMLElement) => c.querySelector('[data-testid="vote-blackout"]');

function mockMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  sessionStorage.clear();
  mockMotion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'vibrate');
});

describe('the voted-out screen (playtest #7)', () => {
  it('goes black with "You were voted out", vibrates and announces it', () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
    const { container } = render(<AttackOverlay {...props} killedAt={5000} votedOut />);
    expect(blackout(container)?.textContent).toBe('You were voted out');
    expect(vibrate).toHaveBeenCalledWith([...ATTACK_VIBRATION]);
    expect(container.querySelector('.attack-flash')).not.toBeNull();
    expect(container.querySelector('[aria-live="assertive"]')?.textContent).toBe('You were voted out.');
  });

  it('then shows the card, marked voted out, with no claw marks', () => {
    vi.useFakeTimers();
    const { container } = render(<AttackOverlay {...props} killedAt={5000} votedOut />);
    act(() => {
      vi.advanceTimersByTime(VOTE_BLACKOUT_MS + VOTE_FADE_MS - 1);
    });
    expect(blackout(container)).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(blackout(container)).toBeNull();
    expect(screen.getByRole('heading', { name: 'The village voted you out' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Your card: Werewolf' })).toBeTruthy();
    expect(screen.getByText('You were voted out.')).toBeTruthy();
    expect(screen.queryByTestId('claws')).toBeNull();
    expect(screen.queryByText('The wolves got you')).toBeNull();
    expect(container.querySelector('.dead')?.getAttribute('data-playing')).toBe('false'); // no shake
  });

  it('plays once: after a reload the card shows straight away', () => {
    render(<AttackOverlay {...props} killedAt={5000} votedOut />);
    cleanup();
    const { container } = render(<AttackOverlay {...props} killedAt={5000} votedOut />);
    expect(blackout(container)).toBeNull();
    expect(screen.getByRole('heading', { name: 'The village voted you out' })).toBeTruthy();
  });

  it('keeps the black screen under reduced motion (no fade, no flash)', () => {
    mockMotion(true);
    const { container } = render(<AttackOverlay {...props} killedAt={5000} votedOut />);
    expect(blackout(container)).not.toBeNull();
    expect(container.querySelector('.attack-flash')).toBeNull();
  });

  it('leaves the night attack as it was', () => {
    const { container } = render(<AttackOverlay {...props} killedAt={5000} />);
    expect(blackout(container)).toBeNull();
    expect(screen.getByRole('heading', { name: 'The wolves got you' })).toBeTruthy();
    expect(screen.getByTestId('claws')).toBeTruthy();
  });

  it('is what the card screen shows for a voted-out player', () => {
    const { container } = render(<CardScreen {...props} alive={false} killedAt={5000} votedOut />);
    expect(blackout(container)).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'The village voted you out' })).toBeTruthy();
  });
});
