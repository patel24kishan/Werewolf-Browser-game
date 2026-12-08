// @vitest-environment jsdom
/** The visit counter pill on the Start screen, and Start's own buttons alongside it. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryBackend, type VisitCounter } from '@/net';
import { VISIT_DAY_KEY, localDayKey } from '@/start/visits';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}));

const net = vi.hoisted(() => ({
  backend: null as unknown,
  counter: null as unknown,
  counterError: null as Error | null,
}));
vi.mock('@/net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/net')>();
  return {
    ...actual,
    getBackend: () => net.backend,
    getVisitCounter: () => {
      if (net.counterError) throw net.counterError;
      return net.counter;
    },
  };
});

const { StartScreen } = await import('@/start/StartScreen');
const { VisitsPill } = await import('@/start/VisitsPill');

function fakeCounter(total: number) {
  let n = total;
  const counter = {
    countVisit: vi.fn(async () => ++n),
    readVisits: vi.fn(async () => n),
  };
  net.counter = counter satisfies VisitCounter;
  return counter;
}

let memory: MemoryBackend;
beforeEach(() => {
  window.localStorage.clear();
  push.mockReset();
  net.counterError = null;
  memory = new MemoryBackend({ createChannel: () => null, guestId: 'host1', storage: null });
  net.backend = memory;
});
afterEach(async () => {
  cleanup();
  await memory.close();
});

describe('VisitsPill', () => {
  it('renders nothing until the number is known, then the formatted count', async () => {
    let resolve!: (n: number) => void;
    render(<VisitsPill load={() => new Promise<number>((r) => (resolve = r))} />);
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText(/visits?$/)).toBeNull(); // no "0 visits" flash
    await act(async () => resolve(1284));
    const pill = screen.getByRole('note', { name: '1,284 visits' });
    expect(pill.textContent).toBe('1,284visits');
    expect(pill.tagName).not.toBe('BUTTON');
  });

  it('uses the singular for one visit', async () => {
    render(<VisitsPill load={async () => 1} />);
    expect(await screen.findByRole('note', { name: '1 visit' })).toBeTruthy();
  });

  it('stays hidden when loading fails or throws', async () => {
    const failing = vi.fn(async () => {
      throw new Error('PERMISSION_DENIED');
    });
    const { container } = render(<VisitsPill load={failing} />);
    await act(async () => undefined);
    expect(failing).toHaveBeenCalled();
    expect(container.innerHTML).toBe('');
    cleanup();
    const throwing = () => {
      throw new Error('not configured');
    };
    const second = render(<VisitsPill load={throwing} />);
    expect(second.container.innerHTML).toBe('');
  });

  it('stays hidden when the total is unknown', async () => {
    const { container } = render(<VisitsPill load={async () => null} />);
    await act(async () => undefined);
    expect(container.innerHTML).toBe('');
  });
});

describe('StartScreen visit counter', () => {
  it('counts the first visit of the day and shows the total in the top bar', async () => {
    const counter = fakeCounter(1283);
    render(<StartScreen />);
    const pill = await screen.findByRole('note', { name: '1,284 visits' });
    expect(counter.countVisit).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(VISIT_DAY_KEY)).toBe(localDayKey());
    // Left slot of the top bar, opposite the "?" button.
    const topbar = pill.closest('.topbar')!;
    expect(topbar.firstElementChild!.contains(pill)).toBe(true);
    expect(topbar.lastElementChild).toBe(screen.getByRole('button', { name: 'How to play' }));
  });

  it('counts once per day: a second load the same day only reads', async () => {
    const counter = fakeCounter(41);
    render(<StartScreen />);
    await screen.findByRole('note', { name: '42 visits' });
    cleanup();
    render(<StartScreen />);
    await screen.findByRole('note', { name: '42 visits' });
    expect(counter.countVisit).toHaveBeenCalledTimes(1);
    expect(counter.readVisits).toHaveBeenCalledTimes(1);
  });

  it('counts again on a new day', async () => {
    window.localStorage.setItem(VISIT_DAY_KEY, '2000-01-01');
    const counter = fakeCounter(9);
    render(<StartScreen />);
    await screen.findByRole('note', { name: '10 visits' });
    expect(counter.countVisit).toHaveBeenCalledTimes(1);
  });

  it('does not count when localStorage throws, but still shows the total', async () => {
    const counter = fakeCounter(5);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    try {
      render(<StartScreen />);
      await screen.findByRole('note', { name: '5 visits' });
      expect(counter.countVisit).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
  });

  it('hides the pill on error and keeps the "?" button on the right', async () => {
    net.counterError = new Error('BackendNotConfigured');
    render(<StartScreen />);
    await act(async () => undefined);
    expect(screen.queryByRole('note')).toBeNull();
    const help = screen.getByRole('button', { name: 'How to play' });
    expect(help.parentElement!.firstElementChild).not.toBe(help); // the empty left slot is kept
  });

  it('counts on the real (memory) backend without signing in', async () => {
    await memory.update({ 'stats/visits': 2 });
    net.counter = memory;
    const signIn = vi.spyOn(memory, 'signIn');
    render(<StartScreen />);
    await screen.findByRole('note', { name: '3 visits' });
    expect(await memory.readVisits()).toBe(3);
    expect(signIn).not.toHaveBeenCalled();
  });
});

describe('StartScreen buttons with the counter', () => {
  it('Create session still creates a room while the count is pending', async () => {
    net.counter = { countVisit: () => new Promise<number>(() => undefined), readVisits: () => new Promise<number>(() => undefined) };
    render(<StartScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/host\?code=[A-Z2-9]{4}$/)));
  });

  it('Join game still opens the join screen when the counter fails', async () => {
    net.counterError = new Error('offline');
    render(<StartScreen />);
    fireEvent.click(screen.getByRole('button', { name: 'Join game' }));
    expect(push).toHaveBeenCalledWith('/join');
  });
});

describe('StartScreen follow link and footer', () => {
  it('links only "@Kishan-Kahodariya" to LinkedIn in a new tab, after a plain "Follow", in place of the old tagline', () => {
    render(<StartScreen />);
    const link = screen.getByRole('link', { name: '@Kishan-Kahodariya on LinkedIn (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('https://www.linkedin.com/in/kishankahodariya/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.textContent).not.toContain('Follow'); // "Follow" is plain text, not part of the link
    const line = link.parentElement!;
    expect(line.textContent).toMatch(/^Follow @Kishan-Kahodariya/);
    expect(line.closest('.start__head')).not.toBeNull(); // right under the title
    expect(screen.queryByText(/Deal them to everyone/)).toBeNull();
  });

  it('shows the new footer line instead of the old one', () => {
    render(<StartScreen />);
    expect(screen.getByText('No cards tonight? No Problem. Tap & Play')).toBeTruthy();
    expect(screen.queryByText('Everyone plays in the same room. The host narrates.')).toBeNull();
  });
});
