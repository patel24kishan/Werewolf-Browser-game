/**
 * Bugfix A2 on the network side: the deal record is written with the
 * server's clock in the same update as the cards, every phone in the room
 * receives it (a time only, never roles), and the next game deletes it.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type RoomState } from '@/game';
import {
  MemoryBackend,
  SERVER_TIMESTAMP,
  createRoom,
  diffRoomState,
  encodeDeal,
  openRoom,
  parseDeal,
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
const PLAYERS = ['p1', 'p2', 'p3', 'p4', 'p5'];

describe('parseDeal / encodeDeal', () => {
  it('reads a stored record, ignoring any other field', () => {
    expect(parseDeal({ at: 5 })).toEqual({ at: 5 });
    expect(parseDeal({ at: 5, role: 'werewolf' })).toEqual({ at: 5 });
  });

  it('drops anything without a usable time', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}, { at: 'now' }, { at: Number.NaN }, { at: Number.POSITIVE_INFINITY }]) {
      expect(parseDeal(junk), String(JSON.stringify(junk))).toBeNull();
    }
  });

  it('stores the server clock, never the host phone clock', () => {
    expect(encodeDeal()).toEqual({ at: SERVER_TIMESTAMP });
  });
});

describe('diffRoomState and the deal record', () => {
  const ctx = { rng: () => 0.42, now: () => 1234 };
  const must = (s: RoomState, a: Action) => {
    const r = applyAction(s, a, ctx);
    if (!r.ok) throw new Error(r.error.message);
    return r.state;
  };
  function lobby(): RoomState {
    const created = newRoomState(HOST, 1);
    if (!created.ok) throw new Error('setup');
    let s = must(created.state, { type: 'configureDeck', actorId: HOST, playerCount: 5, specialRoles: [], sheriffOn: false });
    for (const id of PLAYERS) {
      s = must(s, { type: 'join', actorId: id, name: `P-${id}` });
      s = must(s, { type: 'setReady', actorId: id, ready: true });
    }
    return s;
  }

  it('writes the record, with the server time, in the same update as the cards', () => {
    const s = lobby();
    const writes = diffRoomState(CODE, s, must(s, { type: 'deal', actorId: HOST }));
    expect(writes['rooms/K7QX/deal']).toEqual({ at: SERVER_TIMESTAMP });
    expect(writes['rooms/K7QX/meta/status']).toBe('dealt');
    expect(Object.keys(writes).filter((k) => k.startsWith('rooms/K7QX/cards/'))).toHaveLength(5);
  });

  it('leaves the record alone during the game and deletes it for the next game', () => {
    let s = must(lobby(), { type: 'deal', actorId: HOST });
    const night = must(s, { type: 'startNight', actorId: HOST });
    expect(Object.keys(diffRoomState(CODE, s, night))).not.toContain('rooms/K7QX/deal');
    s = must(night, { type: 'endGame', actorId: HOST });
    const next = must(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(diffRoomState(CODE, s, next)['rooms/K7QX/deal']).toBeNull();
  });
});

describe('room service and the deal record', () => {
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

  async function dealtGame() {
    await createRoom(db, HOST, { now: () => NOW, newCode: () => CODE });
    const host = open(HOST);
    await host.room.whenLoaded();
    await ok(host.room, { type: 'configureDeck', playerCount: 5, specialRoles: [], sheriffOn: false });
    const players = PLAYERS.map((id) => ({ id, ...open(id) }));
    for (const p of players) {
      await p.room.whenLoaded();
      await ok(p.room, { type: 'join', name: `Name-${p.id}` });
      await ok(p.room, { type: 'setReady', ready: true });
    }
    await until(host.room, (v) => Object.values(v.state?.players ?? {}).filter((p) => p.ready).length === 5, 'ready');
    const before = host.rec.updates.length;
    await ok(host.room, { type: 'deal' });
    return { host, players, dealWrites: host.rec.updates.slice(before) };
  }

  it('gives every phone the record, timed by the server clock, written with the deal', async () => {
    const { host, players, dealWrites } = await dealtGame();
    expect(dealWrites).toHaveLength(1);
    expect(dealWrites[0]['rooms/K7QX/deal']).toEqual({ at: SERVER_TIMESTAMP });
    expect(dealWrites[0]['rooms/K7QX/meta/status']).toBe('dealt');
    for (const p of [host, ...players]) {
      const view = await until(p.room, (v) => v.state?.deal !== null && v.state?.meta.status === 'dealt', 'deal record');
      expect(view.state!.deal).toEqual({ at: SERVER_NOW });
    }
    for (const p of players) expect(p.rec.subscribed).toContain('rooms/K7QX/deal');
    const stored = await db.read('rooms/K7QX/deal');
    expect(stored).toEqual({ at: SERVER_NOW });
  });

  it('refuses a player writing the record (a player can never deal)', async () => {
    const { players } = await dealtGame();
    expect(await players[0].room.dispatch({ type: 'deal' })).toMatchObject({ ok: false });
    expect(players[0].rec.updates.some((u) => Object.keys(u).some((k) => k.endsWith('/deal')))).toBe(false);
  });

  it('deletes the record when the next game starts', async () => {
    const { host, players } = await dealtGame();
    await ok(host.room, { type: 'endGame' });
    await ok(host.room, { type: 'chooseNextHost', newHostId: HOST });
    expect(await db.read('rooms/K7QX/deal')).toBeNull();
    for (const p of players) await until(p.room, (v) => v.state?.meta.status === 'lobby' && v.state.deal === null, 'cleared');
  });
});
