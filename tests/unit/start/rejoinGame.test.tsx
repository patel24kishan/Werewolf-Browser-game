// @vitest-environment jsdom
/** B2: the last hosted room code kept on the device, and "Rejoin game XXXX" on Start. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryBackend, createRoom } from '@/net';
import { LAST_HOST_ROOM_KEY, clearLastHostRoom, readLastHostRoom, saveLastHostRoom } from '@/ui/lastHostRoom';
import { forgetRoom } from '@/ui/roomStorage';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}));
const net = vi.hoisted(() => ({ backend: null as unknown }));
vi.mock('@/net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/net')>();
  return {
    ...actual,
    getBackend: () => net.backend,
    getVisitCounter: () => {
      throw new Error('no counter');
    },
  };
});

const { StartScreen } = await import('@/start/StartScreen');

let memory: MemoryBackend;
beforeEach(() => {
  window.localStorage.clear();
  push.mockReset();
  memory = new MemoryBackend({ createChannel: () => null, guestId: 'host1', storage: null });
  net.backend = memory;
});
afterEach(async () => {
  cleanup();
  await memory.close();
});

describe('last host room storage', () => {
  it('saves, reads and clears a valid code', () => {
    saveLastHostRoom('K7QX');
    expect(window.localStorage.getItem(LAST_HOST_ROOM_KEY)).toBe('K7QX');
    expect(readLastHostRoom()).toBe('K7QX');
    clearLastHostRoom();
    expect(readLastHostRoom()).toBeNull();
  });

  it('ignores invalid codes when saving and when reading', () => {
    for (const bad of ['', 'k7qx', 'K7Q', 'K7QXZ', 'IO01', '../x', null, undefined]) saveLastHostRoom(bad as string);
    expect(window.localStorage.getItem(LAST_HOST_ROOM_KEY)).toBeNull();
    window.localStorage.setItem(LAST_HOST_ROOM_KEY, 'rooms/../x');
    expect(readLastHostRoom()).toBeNull();
  });

  it('forgetRoom clears the key only for that code', () => {
    saveLastHostRoom('K7QX');
    forgetRoom('ABCD');
    expect(readLastHostRoom()).toBe('K7QX');
    forgetRoom('K7QX');
    expect(readLastHostRoom()).toBeNull();
  });
});

describe('Start: Rejoin game', () => {
  async function hostedRoom(hostId = 'host1') {
    return createRoom(memory, hostId);
  }

  it('shows "Rejoin game XXXX" when the room exists and this phone is its host, and routes to it', async () => {
    const code = await hostedRoom();
    saveLastHostRoom(code);
    render(<StartScreen />);
    const button = await screen.findByRole('button', { name: `Rejoin game ${code}` });
    // Above Create session, inside the bottom-anchored action block.
    const create = screen.getByRole('button', { name: 'Create session' });
    expect(button.compareDocumentPosition(create) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.parentElement).toBe(create.parentElement);
    fireEvent.click(button);
    expect(push).toHaveBeenCalledWith(`/host?code=${code}`);
  });

  it('is hidden and clears the key when the room is gone', async () => {
    saveLastHostRoom('K7QX');
    render(<StartScreen />);
    await waitFor(() => expect(readLastHostRoom()).toBeNull());
    expect(screen.queryByRole('button', { name: /Rejoin game/ })).toBeNull();
  });

  it('is hidden but keeps the key when someone else is the host (another tab must not take Rejoin from the real host)', async () => {
    const code = await hostedRoom('someoneelse');
    saveLastHostRoom(code);
    const read = vi.spyOn(net.backend as MemoryBackend, 'read');
    render(<StartScreen />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    await read.mock.results[0].value; // let the hook act on the hostId it read
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('button', { name: /Rejoin game/ })).toBeNull();
    expect(readLastHostRoom()).toBe(code);
  });

  it('is hidden on a backend error and keeps the key', async () => {
    const code = await hostedRoom();
    saveLastHostRoom(code);
    vi.spyOn(memory, 'read').mockRejectedValue(new Error('offline'));
    render(<StartScreen />);
    await waitFor(() => expect(memory.read).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole('button', { name: /Rejoin game/ })).toBeNull();
    expect(readLastHostRoom()).toBe(code);
  });

  it('never signs in or reads when nothing is saved, and Create/Join stay available', async () => {
    const signIn = vi.spyOn(memory, 'signIn');
    const read = vi.spyOn(memory, 'read');
    render(<StartScreen />);
    await Promise.resolve();
    expect(signIn).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Create session' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join game' }));
    expect(push).toHaveBeenCalledWith('/join');
  });

  it('checks ownership without signing in, and creating a room saves its code', async () => {
    const code = await hostedRoom();
    saveLastHostRoom(code);
    const signIn = vi.spyOn(memory, 'signIn');
    render(<StartScreen />);
    await screen.findByRole('button', { name: `Rejoin game ${code}` });
    expect(signIn).not.toHaveBeenCalled();
    window.localStorage.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Create session' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(readLastHostRoom()).toMatch(/^[A-Z2-9]{4}$/);
  });

  it('MemoryBackend.currentUserId does not create a guest', async () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const fresh = new MemoryBackend({ createChannel: () => null, storage });
    expect(await fresh.currentUserId()).toBeNull();
    expect(store.size).toBe(0);
    const id = await fresh.signIn();
    expect(await fresh.currentUserId()).toBe(id);
    await fresh.close();
  });
});
