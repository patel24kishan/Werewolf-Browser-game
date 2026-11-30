/**
 * Bugfix A1 on the network side: the reveal record is written with the
 * server's clock in the same update as the deaths, every phone in the room
 * receives it (ids and time only, never roles), and the room view carries the
 * backend's server clock offset so all phones time the countdown alike.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type RoomState } from '@/game';
import {
  MAX_REVEAL_VICTIMS,
  MemoryBackend,
  SERVER_TIMESTAMP,
  createRoom,
  diffRoomState,
  encodeReveal,
  openRoom,
  parseReveal,
  type Room,
  type RoomBackend,
  type RoomView,
} from '@/net';
import { RecordingBackend, idGen, waitFor } from '../../helpers/net';
import { seededRng } from '../game/helpers';

const CODE = 'K7QX';
const HOST = 'host';
const NOW = 1_700_000_000_000;
/** The memory backend's "server" clock: deliberately not the clients' clock. */
const SERVER_NOW = NOW + 42_000;

describe('parseReveal / encodeReveal', () => {
  it('reads a stored record, with Firebase-style lists and no list at all', () => {
    expect(parseReveal({ at: 5, victims: ['p2', 'p1'] })).toEqual({ at: 5, victims: ['p1', 'p2'] });
    expect(parseReveal({ at: 5, victims: { 1: 'p2', 0: 'p1' } })).toEqual({ at: 5, victims: ['p1', 'p2'] });
    expect(parseReveal({ at: 5 })).toEqual({ at: 5, victims: [] });
  });

  it('drops anything malformed: no usable time, unsafe or repeated ids, extra fields', () => {
    for (const junk of [null, 7, 'x', [], { victims: ['p1'] }, { at: 'now' }, { at: Number.NaN }]) {
      expect(parseReveal(junk), JSON.stringify(junk)).toBeNull();
    }
    expect(parseReveal({ at: 5, victims: ['p1', 'a/b', '__proto__', 7, 'p1'], role: 'werewolf' })).toEqual({ at: 5, victims: ['p1'] });
  });

  it('keeps at most one victim per seat', () => {
    const many = Array.from({ length: MAX_REVEAL_VICTIMS + 5 }, (_, i) => `p${String(i).padStart(2, '0')}`);
    expect(parseReveal({ at: 1, victims: many })!.victims).toHaveLength(MAX_REVEAL_VICTIMS);
  });

  it('stores the server clock, never the host phone clock, and leaves out an empty list', () => {
    expect(encodeReveal({ at: 1234, victims: ['p1'] })).toEqual({ at: SERVER_TIMESTAMP, victims: ['p1'] });
    expect(encodeReveal({ at: 1234, victims: [] })).toEqual({ at: SERVER_TIMESTAMP });
  });
});

describe('diffRoomState and the reveal record', () => {
  const ctx = { rng: () => 0.42, now: () => 1234 };
  const must = (s: RoomState, a: Action) => {
    const r = applyAction(s, a, ctx);
    if (!r.ok) throw new Error(r.error.message);
    return r.state;
  };
  function lockedNight(kills: string[]): RoomState {
    const created = newRoomState(HOST, 1);
    if (!created.ok) throw new Error('setup');
    let s = must(created.state, { type: 'configureDeck', actorId: HOST, playerCount: 5, specialRoles: [], sheriffOn: false });
    for (let i = 1; i <= 5; i++) {
      s = must(s, { type: 'join', actorId: `p${i}`, name: `P${i}` });
      s = must(s, { type: 'setReady', actorId: `p${i}`, ready: true });
    }
    s = must(must(s, { type: 'deal', actorId: HOST }), { type: 'startNight', actorId: HOST });
    for (const id of kills) s = must(s, { type: 'toggleKilled', actorId: HOST, playerId: id });
    return must(s, { type: 'confirmKills', actorId: HOST });
  }

  it('writes a no-death reveal as a record with only the time', () => {
    const s = lockedNight([]);
    expect(diffRoomState(CODE, s, must(s, { type: 'reveal', actorId: HOST }))).toEqual({
      'rooms/K7QX/meta/status': 'day',
      'rooms/K7QX/reveal': { at: SERVER_TIMESTAMP },
    });
  });

  it('leaves the record alone on other actions and deletes it for the next game', () => {
    let s = must(lockedNight(['p3']), { type: 'reveal', actorId: HOST });
    const night = must(s, { type: 'startNight', actorId: HOST });
    expect(Object.keys(diffRoomState(CODE, s, night))).not.toContain('rooms/K7QX/reveal');
    s = must(s, { type: 'endGame', actorId: HOST });
    const next = must(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(diffRoomState(CODE, s, next)['rooms/K7QX/reveal']).toBeNull();
  });
});

describe('room service and the reveal record', () => {
  let db: MemoryBackend;
  let rooms: Room[];

  beforeEach(() => {
    db = new MemoryBackend({ createChannel: () => null, newId: idGen('db'), storage: null, now: () => SERVER_NOW });
    rooms = [];
  });
  afterEach(async () => {
    for (const r of rooms) r.close();
    await db.close();
  });

  function open(id: string, inner: RoomBackend = db): { rec: RecordingBackend; room: Room } {
    const rec = new RecordingBackend(inner);
    const room = openRoom(rec, CODE, id, { rng: seededRng(7), now: () => NOW, presence: false });
    rooms.push(room);
    return { rec, room };
  }
  const until = (room: Room, pred: (v: RoomView) => boolean, label: string) =>
    waitFor(() => (pred(room.getView()) ? room.getView() : null), 2000, label);
  async function ok(room: Room, action: Parameters<Room['dispatch']>[0]) {
    const r = await room.dispatch(action);
    if (!r.ok) throw new Error(`${action.type}: ${r.error.code}`);
  }

  async function revealedGame(kills: string[]) {
    await createRoom(db, HOST, { now: () => NOW, newCode: () => CODE });
    const host = open(HOST);
    await host.room.whenLoaded();
    await ok(host.room, { type: 'configureDeck', playerCount: 5, specialRoles: [], sheriffOn: false });
    const players = ['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => ({ id, ...open(id) }));
    for (const p of players) {
      await p.room.whenLoaded();
      await ok(p.room, { type: 'join', name: `Name-${p.id}` });
      await ok(p.room, { type: 'setReady', ready: true });
    }
    await until(host.room, (v) => Object.values(v.state?.players ?? {}).filter((p) => p.ready).length === 5, 'ready');
    await ok(host.room, { type: 'deal' });
    await ok(host.room, { type: 'startNight' });
    for (const id of kills) await ok(host.room, { type: 'toggleKilled', playerId: id });
    await ok(host.room, { type: 'confirmKills' });
    await ok(host.room, { type: 'reveal' });
    return { host, players };
  }

  it('gives every player the record, timed by the server clock, with ids only', async () => {
    const { host, players } = await revealedGame(['p2', 'p4']);
    for (const p of [host, ...players]) {
      const view = await until(p.room, (v) => v.state?.reveal !== null, `${'id' in p ? p.id : 'host'} reveal`);
      expect(view.state!.reveal).toEqual({ at: SERVER_NOW, victims: ['p2', 'p4'] });
    }
    for (const p of players) expect(p.rec.subscribed).toContain('rooms/K7QX/reveal');
    const stored = await db.read('rooms/K7QX/reveal');
    expect(stored).toEqual({ at: SERVER_NOW, victims: ['p2', 'p4'] });
    expect(JSON.stringify(stored)).not.toMatch(/werewolf|villager|seer|role/);
  });

  it('gives a no-death reveal to every player as an empty victim list', async () => {
    const { players } = await revealedGame([]);
    for (const p of players) {
      const view = await until(p.room, (v) => v.state?.reveal !== null, `${p.id} reveal`);
      expect(view.state!.reveal).toEqual({ at: SERVER_NOW, victims: [] });
    }
  });

  it('refuses a player writing the record', async () => {
    const { players } = await revealedGame(['p2']);
    // The rules core never lets a player reveal; the room service never sends it.
    expect(await players[0].room.dispatch({ type: 'reveal' })).toMatchObject({ ok: false, error: { code: 'not-host' } });
  });

  it("exposes the backend's server clock offset in the view (0 until one is reported)", async () => {
    await createRoom(db, HOST, { now: () => NOW, newCode: () => CODE });
    const skewed = new MemoryBackend({ createChannel: () => null, newId: idGen('sk'), storage: null, serverTimeOffsetMs: -2500 });
    const { room } = open('p1', skewed);
    expect(room.getView().serverTimeOffset).toBe(-2500);
    skewed.close();
    // A backend that never reports an offset.
    const plain: RoomBackend = {
      signIn: () => db.signIn(),
      currentUserId: () => db.currentUserId(),
      claimRoom: (code, meta) => db.claimRoom(code, meta),
      read: (path) => db.read(path),
      subscribe: (path, onValue, onError) => db.subscribe(path, onValue, onError),
      update: (writes) => db.update(writes),
      remove: (path) => db.remove(path),
      onDisconnect: (path, value) => db.onDisconnect(path, value),
      subscribeServerTimeOffset: () => () => undefined,
    };
    const without = openRoom(plain, CODE, 'p2', { presence: false });
    rooms.push(without);
    expect(without.getView().serverTimeOffset).toBe(0);
    expect(open('p3').room.getView().serverTimeOffset).toBe(0);
  });
});
