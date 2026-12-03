// @vitest-environment jsdom
/**
 * The reusable synced countdown (bugfix A1, reused by A2): the pure timeline,
 * the hook's timing on the server clock, and the overlay component.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SyncedCountdown } from '@/ui/SyncedCountdown';
import {
  MAX_START_AHEAD_MS,
  countdownAt,
  countdownLengthMs,
  useSyncedCountdown,
  type CountdownPhase,
  type CountdownTiming,
  type SyncedCountdownOptions,
} from '@/ui/useSyncedCountdown';

/** The server time of the reveal. */
const AT = 1_700_000_000_000;
/** A countdown with a result phase, to test that part of the component on its own. */
const TIMING: CountdownTiming = { leadInMs: 500, stepMs: 1000, from: 3, resultMs: 6000 };
const { leadInMs: LEAD, stepMs: STEP, resultMs: RESULT } = TIMING;

function label(phase: CountdownPhase): string {
  return phase.kind === 'count' ? String(phase.value) : phase.kind;
}

function mockMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduced && query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

function wait(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Renders the hook's phase as text, so a test can read it. */
function Probe({ startAt, testId, ...options }: SyncedCountdownOptions & { startAt: number | null; testId: string }) {
  return <span data-testid={testId}>{label(useSyncedCountdown(startAt, { timing: TIMING, ...options }))}</span>;
}
const shown = (testId: string) => screen.getByTestId(testId).textContent;

beforeEach(() => {
  vi.useFakeTimers();
  mockMotion(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('countdownAt (the timeline)', () => {
  it('runs lead-in, 3, 2, 1, result, done at the right server times', () => {
    const at = (ms: number) => label(countdownAt(AT + ms, AT, TIMING).phase);
    expect(at(0)).toBe('lead');
    expect(at(LEAD - 1)).toBe('lead');
    expect(at(LEAD)).toBe('3');
    expect(at(LEAD + STEP - 1)).toBe('3');
    expect(at(LEAD + STEP)).toBe('2');
    expect(at(LEAD + 2 * STEP)).toBe('1');
    expect(at(LEAD + 3 * STEP)).toBe('result');
    expect(at(LEAD + 3 * STEP + RESULT - 1)).toBe('result');
    expect(at(LEAD + 3 * STEP + RESULT)).toBe('done');
    expect(countdownLengthMs(TIMING)).toBe(LEAD + 3 * STEP + RESULT);
  });

  it('names the next change, and none once done', () => {
    expect(countdownAt(AT + LEAD + 10, AT, TIMING).nextAt).toBe(AT + LEAD + STEP);
    expect(countdownAt(AT + 99_999, AT, TIMING).nextAt).toBeNull();
  });

  it('waits through a short wait before the start, but ignores a start far ahead or a broken time', () => {
    expect(label(countdownAt(AT - 1000, AT, TIMING).phase)).toBe('lead');
    expect(label(countdownAt(AT - MAX_START_AHEAD_MS - 1, AT, TIMING).phase)).toBe('idle');
    expect(label(countdownAt(Number.NaN, AT, TIMING).phase)).toBe('idle');
  });
});

describe('useSyncedCountdown', () => {
  it('switches 3 → 2 → 1 → result → done at the right times on the server clock', () => {
    vi.setSystemTime(AT + 120); // the record arrived 120 ms after the server stamped it
    render(<Probe testId="a" startAt={AT} />);
    expect(shown('a')).toBe('lead');
    wait(LEAD - 120 - 1);
    expect(shown('a')).toBe('lead');
    wait(1);
    expect(shown('a')).toBe('3');
    wait(STEP);
    expect(shown('a')).toBe('2');
    wait(STEP);
    expect(shown('a')).toBe('1');
    wait(STEP);
    expect(shown('a')).toBe('result');
    wait(RESULT);
    expect(shown('a')).toBe('done');
  });

  it('keeps two phones with different clocks in step when their offsets are right', () => {
    vi.setSystemTime(AT + 200);
    // Phone A's clock runs 5 s fast, phone B's 3 s slow; each knows its offset to the server.
    const fast = () => Date.now() + 5000;
    const slow = () => Date.now() - 3000;
    render(
      <>
        <Probe testId="fast" startAt={AT} now={fast} offsetMs={-5000} />
        <Probe testId="slow" startAt={AT} now={slow} offsetMs={3000} />
      </>,
    );
    const both = () => [shown('fast'), shown('slow')];
    expect(both()).toEqual(['lead', 'lead']);
    // At 1 ms before and at every boundary, both phones show the same thing and switch together.
    const boundaries = [LEAD, LEAD + STEP, LEAD + 2 * STEP, LEAD + 3 * STEP, LEAD + 3 * STEP + RESULT];
    const expected = ['3', '2', '1', 'result', 'done'];
    let t = 200;
    boundaries.forEach((b, i) => {
      wait(b - 1 - t);
      const before = both();
      expect(before[0], `1 ms before +${b}`).toBe(before[1]);
      expect(before[0]).not.toBe(expected[i]);
      wait(1);
      expect(both(), `at +${b}`).toEqual([expected[i], expected[i]]);
      t = b;
    });
  });

  it('a phone with the wrong offset would be out of step (the offset is what syncs them)', () => {
    vi.setSystemTime(AT + LEAD);
    const fast = () => Date.now() + 5000;
    render(
      <>
        <Probe testId="right" startAt={AT} now={fast} offsetMs={-5000} />
        <Probe testId="wrong" startAt={AT} now={fast} offsetMs={0} />
      </>,
    );
    expect(shown('right')).toBe('3');
    expect(shown('wrong')).toBe('result');
  });

  it('renders done straight away for a phone that mounts after the window', () => {
    vi.setSystemTime(AT + countdownLengthMs(TIMING) + 1);
    render(<Probe testId="late" startAt={AT} />);
    expect(shown('late')).toBe('done');
    wait(10_000);
    expect(shown('late')).toBe('done');
  });

  it('joins in the middle for a phone that mounts during the countdown', () => {
    vi.setSystemTime(AT + LEAD + STEP + 300);
    render(<Probe testId="mid" startAt={AT} />);
    expect(shown('mid')).toBe('2');
    wait(STEP - 300);
    expect(shown('mid')).toBe('1');
  });

  it('is idle without a start time, and restarts for a new one', () => {
    vi.setSystemTime(AT);
    const { rerender } = render(<Probe testId="x" startAt={null} />);
    expect(shown('x')).toBe('idle');
    rerender(<Probe testId="x" startAt={AT - LEAD} />);
    expect(shown('x')).toBe('3');
  });
});

describe('<SyncedCountdown>', () => {
  function mount(startAt: number | null, under = vi.fn((covered: boolean) => <p>{covered ? 'covered' : 'my screen'}</p>)) {
    const utils = render(
      <SyncedCountdown startAt={startAt} label="Dawn" timing={TIMING} result={<h2>Killed tonight</h2>}>
        {under}
      </SyncedCountdown>,
    );
    return { ...utils, under };
  }
  const overlay = () => screen.queryByTestId('synced-countdown');
  const number = () => overlay()?.querySelector('.countdown__num')?.textContent ?? null;

  it('covers the screen with a modal dialog, numbers hidden from screen readers, and focuses it once', () => {
    vi.setSystemTime(AT + LEAD);
    const { container } = mount(AT);
    const dialog = screen.getByRole('dialog', { name: 'Dawn' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(dialog);
    expect(number()).toBe('3');
    expect(dialog.querySelector('.countdown__num')!.getAttribute('aria-hidden')).toBe('true');
    // The screen stays mounted underneath, inert, and knows it is covered.
    expect(screen.getByText('covered')).toBeTruthy();
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(true);
    // The live region is there (empty) before the result, so the result is announced once.
    const live = dialog.querySelector('[aria-live="polite"]')!;
    expect(live.textContent).toBe('');
    wait(3 * STEP);
    expect(live.textContent).toBe('Killed tonight');
    expect(number()).toBeNull();
  });

  it('closes on Continue, and the screen underneath is back and no longer inert', () => {
    vi.setSystemTime(AT + LEAD + 3 * STEP);
    const { container } = mount(AT);
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(overlay()).toBeNull();
    expect(screen.getByText('my screen')).toBeTruthy();
    expect(container.querySelector('.countdown-under')!.hasAttribute('inert')).toBe(false);
  });

  it('closes on Escape during the result, but not during the numbers', () => {
    vi.setSystemTime(AT + LEAD);
    mount(AT);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(overlay()).not.toBeNull();
    wait(3 * STEP);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(overlay()).toBeNull();
  });

  it('closes by itself when the result time is over', () => {
    vi.setSystemTime(AT + LEAD + 3 * STEP);
    mount(AT);
    wait(RESULT - 1);
    expect(overlay()).not.toBeNull();
    wait(1);
    expect(overlay()).toBeNull();
  });

  it('shows nothing extra for a phone that loads after the window', () => {
    vi.setSystemTime(AT + countdownLengthMs(TIMING));
    const { under } = mount(AT);
    expect(overlay()).toBeNull();
    expect(under).not.toHaveBeenCalledWith(true);
  });

  it('pulses the numbers with full motion, and swaps them without motion when reduced', () => {
    vi.setSystemTime(AT + LEAD);
    const { unmount } = mount(AT);
    expect(overlay()!.getAttribute('data-motion')).toBe('full');
    unmount();
    mockMotion(true);
    mount(AT);
    expect(overlay()!.getAttribute('data-motion')).toBe('reduced');
    expect(number()).toBe('3');
    wait(STEP);
    expect(number()).toBe('2');
    wait(STEP);
    expect(number()).toBe('1');
  });
});
