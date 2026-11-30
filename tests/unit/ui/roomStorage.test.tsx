// @vitest-environment jsdom
/**
 * Device cleanup (E3): `forgetRoom(code)` clears what a phone stored for a room,
 * and the screens call it once their room is gone.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newRoomState, type RoomState } from '@/game';
import { readStepDone, sheriffStepKey, writeStepDone } from '@/host/sheriff/sheriffStep';
import { MemoryBackend, createRoom, type Room } from '@/net';
import { readSeen, writeSeen } from '@/play/attackEffects';
import { PER_ROOM_KEYS, forgetRoom } from '@/ui/roomStorage';

let db: MemoryBackend;
vi.mock('@/net', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/net')>()),
  getBackend: () => db,
}));
let search = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useSearchParams: () => search,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const { PlayScreen } = await import('@/play/PlayScreen');
const { GameOverHost } = await import('@/host/gameover/GameOverHost');

beforeEach(() => {
  db = new MemoryBackend({ createChannel: () => null, storage: null, guestId: 'me' });
  window.sessionStorage.clear();
  window.localStorage.clear();
});
afterEach(async () => {
  cleanup();
  await db.close();
});

describe('forgetRoom', () => {
  it("clears that room's Sheriff-step flag and leaves other rooms' alone", () => {
    writeStepDone('K7QX');
    writeStepDone('ABCD');
    forgetRoom('K7QX');
    expect(readStepDone('K7QX')).toBe(false);
    expect(window.sessionStorage.getItem(sheriffStepKey('K7QX'))).toBeNull();
    expect(readStepDone('ABCD')).toBe(true);
  });

  it("clears that room's attack-seen markers for every player and leaves other rooms' alone", () => {
    writeSeen('K7QX', 'p1', 111);
    writeSeen('K7QX', 'p2', 222);
    writeSeen('ABCD', 'p1', 333);
    forgetRoom('K7QX');
    expect(readSeen('K7QX', 'p1')).toBeNull();
    expect(readSeen('K7QX', 'p2')).toBeNull();
    expect(readSeen('ABCD', 'p1')).toBe(333);
  });

  it('registers the Sheriff-step flag as per-room device storage', () => {
    expect(PER_ROOM_KEYS.map(({ storage, key }) => `${storage}:${key('K7QX')}`)).toEqual(['session:sheriff-step:K7QX']);
  });

  it('ignores an invalid code and never throws when storage is blocked', () => {
    writeStepDone('K7QX');
    forgetRoom('k7qx');
    forgetRoom(undefined);
    forgetRoom('../x');
    expect(readStepDone('K7QX')).toBe(true);
    const blocked = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    try {
      expect(() => forgetRoom('K7QX')).not.toThrow();
    } finally {
      blocked.mockRestore();
    }
  });
});

describe('screens forget a room that is gone', () => {
  it('clears the stored flag when the play screen finds no game with its code', async () => {
    writeStepDone('ZZZZ');
    search = new URLSearchParams('code=ZZZZ');
    render(<PlayScreen />);
    await screen.findByText('That game is gone');
    await waitFor(() => expect(readStepDone('ZZZZ')).toBe(false));
  });

  it('clears it when the room is deleted while the screen is open (e.g. by the garbage collector)', async () => {
    const code = await createRoom(db, 'host', { newCode: () => 'K7QX' });
    await db.update({ 'rooms/K7QX/players/me': { name: 'Me', ready: false, connected: true, alive: true } });
    writeStepDone(code);
    search = new URLSearchParams(`code=${code}`);
    render(<PlayScreen />);
    await screen.findByText(/Me/);
    expect(readStepDone(code)).toBe(true);
    await db.remove(`rooms/${code}`);
    await screen.findByText('That game is gone');
    await waitFor(() => expect(readStepDone(code)).toBe(false));
  });

  it('clears it right after the host ends the session', async () => {
    writeStepDone('K7QX');
    const base = newRoomState('host', 1);
    if (!base.ok) throw new Error('state');
    const state = { ...base.state, meta: { ...base.state.meta, status: 'over' } } as RoomState;
    const deleteRoom = vi.fn(async () => ({ ok: true }));
    const onEnded = vi.fn(() => expect(readStepDone('K7QX')).toBe(false));
    const room = { code: 'K7QX', dispatch: vi.fn(), deleteRoom } as unknown as Room;
    render(<GameOverHost room={room} state={state} onEnded={onEnded} />);
    fireEvent.click(screen.getByRole('button', { name: 'End session' }));
    fireEvent.click(screen.getByRole('dialog').querySelector('.btn--primary') as HTMLElement);
    await waitFor(() => expect(onEnded).toHaveBeenCalledTimes(1));
    expect(readStepDone('K7QX')).toBe(false);
  });
});
