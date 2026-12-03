// @vitest-environment jsdom
/**
 * Playtest #4: a face-up card flips back face down by itself 3 seconds after
 * it was turned over, so a phone left on the table never shows its role.
 * A tap still hides it at once, and turning it over again starts a new 3 s.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_AUTO_HIDE_MS, CardScreen } from '@/play/CardScreen';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const base = { name: 'Ana', code: 'K7QX', role: 'seer', playerId: 'p1' };
const faceDown = () => screen.queryByRole('button', { name: 'Your card, face down. Tap to reveal.' });
const faceUp = () => screen.queryByRole('button', { name: /^Your card: .+\. Tap to hide\.$/ });

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('card auto-hide (playtest #4)', () => {
  it('waits 3 seconds', () => {
    expect(CARD_AUTO_HIDE_MS).toBe(3000);
  });

  it('flips the card back face down 3 s after it was turned over', () => {
    render(<CardScreen {...base} />);
    fireEvent.click(faceDown()!);
    expect(faceUp()).not.toBeNull();
    wait(CARD_AUTO_HIDE_MS - 1);
    expect(faceUp()).not.toBeNull();
    wait(1);
    expect(faceUp()).toBeNull();
    expect(faceDown()).not.toBeNull();
    expect(screen.getByText('Tap the card to flip it')).toBeTruthy();
  });

  it('says on screen that the card hides by itself', () => {
    render(<CardScreen {...base} />);
    fireEvent.click(faceDown()!);
    expect(screen.getByText('Hides by itself in 3 seconds. Tap to hide it now.')).toBeTruthy();
  });

  it('still hides at once on a tap, and a new flip starts a fresh 3 s', () => {
    render(<CardScreen {...base} />);
    fireEvent.click(faceDown()!);
    wait(2000);
    fireEvent.click(faceUp()!); // hidden by hand
    expect(faceDown()).not.toBeNull();
    wait(500);
    fireEvent.click(faceDown()!); // turned over again
    wait(CARD_AUTO_HIDE_MS - 1); // the first flip's timer must not cut this one short
    expect(faceUp()).not.toBeNull();
    wait(1);
    expect(faceDown()).not.toBeNull();
  });

  it('never flips over on its own while face down', () => {
    render(<CardScreen {...base} />);
    wait(CARD_AUTO_HIDE_MS * 3);
    expect(faceDown()).not.toBeNull();
  });
});
