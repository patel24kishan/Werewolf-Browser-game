// @vitest-environment jsdom
/**
 * Bugfix A3: dealer-style card arrival. The card wrapper gets `card-arrive`
 * once per deal, only on a phone that watched the deal countdown finish live.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardScreen } from '@/play/CardScreen';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

function mockMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

const base = { name: 'Ana', code: 'K7QX', role: 'seer', playerId: 'p1' };
const wrap = (c: HTMLElement) => c.querySelector('.cardscreen > div') as HTMLElement;

beforeEach(() => mockMotion(false));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('A3 card arrival', () => {
  it('is not applied when the card did not arrive live (refresh)', () => {
    const { container } = render(<CardScreen {...base} arrivedLive={false} dealAt={5} />);
    expect(container.querySelector('.card-arrive')).toBeNull();
  });

  it('is applied once arrivedLive turns true, and not replayed by re-renders', () => {
    const { container, rerender } = render(<CardScreen {...base} arrivedLive={false} dealAt={5} />);
    rerender(<CardScreen {...base} arrivedLive dealAt={5} />);
    const el = container.querySelector('.card-arrive') as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.dataset.arrive).toBe('full');
    rerender(<CardScreen {...base} arrivedLive dealAt={5} name="Ana B" />);
    // Same element (not remounted), so the CSS animation does not restart.
    expect(container.querySelector('.card-arrive')).toBe(el);
  });

  it('replays for a new deal', () => {
    const { container, rerender } = render(<CardScreen {...base} arrivedLive dealAt={5} />);
    const first = container.querySelector('.card-arrive');
    rerender(<CardScreen {...base} arrivedLive dealAt={9} />);
    const second = container.querySelector('.card-arrive');
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it('uses the reduced-motion variant when the OS asks for it', () => {
    mockMotion(true);
    const { container } = render(<CardScreen {...base} arrivedLive dealAt={5} />);
    expect(wrap(container).dataset.arrive).toBe('reduced');
  });

  it('still flips while and after the class is present', () => {
    render(<CardScreen {...base} arrivedLive dealAt={5} />);
    const btn = screen.getByRole('button', { name: /face down/i });
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: /Tap to hide/i }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.card-arrive')).not.toBeNull();
  });
});

describe('A3 CSS', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  const frames = (name: string) => {
    const m = new RegExp(String.raw`@keyframes ${name} \{([\s\S]*?)\r?\n\}\r?\n`).exec(css);
    expect(m).not.toBeNull();
    return m![1];
  };
  it.each(['card-arrive', 'card-arrive-shadow', 'card-arrive-fade'])('%s animates only transform and opacity', (name) => {
    const props = [...frames(name).matchAll(/^\s+([a-z-]+):/gm)].map((m) => m[1]);
    expect(props.length).toBeGreaterThan(0);
    for (const p of props) expect(['transform', 'opacity']).toContain(p);
  });
});
