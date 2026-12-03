import { describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type RoomState } from '@/game';
import { SERVER_TIMESTAMP, buildRoomState, diffRoomState } from '@/net';
import { encodeDeck, encodeMeta, encodeWitch, parseDeck, parseMeta, parsePlayers, parseSpares, parseWitch } from '@/net/roomData';

const CODE = 'K7QX';
const HOST = 'host';
const ctx = { rng: () => 0.42, now: () => 1234 };

function must(state: RoomState, action: Action): RoomState {
  const r = applyAction(state, action, ctx);
  if (!r.ok) throw new Error(r.error.message);
  return r.state;
}

function lobby(n: number): RoomState {
  const created = newRoomState(HOST, 1);
  if (!created.ok) throw new Error('setup');
  let s = must(created.state, { type: 'configureDeck', actorId: HOST, playerCount: n, specialRoles: ['thief'], sheriffOn: true });
  for (let i = 1; i <= n; i++) {
    s = must(s, { type: 'join', actorId: `p${i}`, name: `P${i}` });
    s = must(s, { type: 'setReady', actorId: `p${i}`, ready: true });
  }
  return s;
}

describe('buildRoomState (untrusted data)', () => {
  it('returns null without a usable meta, and never throws', () => {
    expect(buildRoomState({})).toBeNull();
    expect(buildRoomState({ meta: { hostId: '__proto__', status: 'lobby' } })).toBeNull();
    expect(buildRoomState({ meta: { hostId: 'h', status: 'party' } })).toBeNull();
    const hostile = { get hostId() { throw new Error('boom'); } };
    expect(buildRoomState({ meta: hostile })).toBeNull();
    for (const junk of [null, 7, 'x', [], [1, 2], true]) {
      expect(() => buildRoomState({ meta: junk, deck: junk, players: junk, cards: junk, spares: junk, sheriff: junk, night: junk, events: junk, witch: junk, thief: junk })).not.toThrow();
    }
  });

  it('keeps only safe ids and known fields, with defaults for the rest', () => {
    const players = JSON.parse(
      '{"p1":{"name":" Asha ","ready":"yes","extra":1},"__proto__":{"name":"Evil"},"bad id":{"name":"X"},"p2":{"ready":true},"p3":{"name":""}}',
    );
    const state = buildRoomState({
      meta: { hostId: 'h', status: 'night', sheriffOn: 'no' },
      deck: { playerCount: 99, specialRoles: ['witch', 'witch', 'sheriff', 'nope', 'hunter'] },
      players,
      cards: { p1: { role: 'seer' }, p2: { role: 'sheriff' }, p3: 'seer' },
      spares: { 0: 'villager', 1: 'king', 2: 'villager' },
      sheriff: 'a/b',
      night: { killed: { p1: true, p2: 'true', constructor: true }, locked: 1 },
      events: { p1: { killedAt: 5, cause: 'night' }, p2: { killedAt: 'soon' }, p3: { killedAt: 7, cause: 'vote' } },
      witch: { healUsed: 'true', poisonUsed: true, extra: 1 },
      thief: { open: 'true', done: 'true', by: 'a/b', extra: 1 },
    });
    expect(state).toEqual({
      meta: { hostId: 'h', status: 'night', sheriffOn: true, createdAt: 0 },
      deck: { playerCount: 8, specialRoles: ['witch', 'hunter'], werewolves: 2 },
      players: { p1: { name: 'Asha', ready: false, connected: false, alive: true } },
      cards: { p1: { role: 'seer' } },
      spares: ['villager', 'villager'],
      sheriff: null,
      night: { killed: { p1: true }, locked: false },
      events: { p1: { killedAt: 5 }, p3: { killedAt: 7, cause: 'vote' } },
      witch: { healUsed: false, poisonUsed: true },
      thief: { open: false, done: false, by: null },
      reveal: null,
      deal: null,
    });
    expect(Object.keys(state!.players)).toEqual(['p1']);
    expect(({} as Record<string, unknown>).name).toBeUndefined();
  });

  it('parses Firebase-style array objects', () => {
    expect(parseDeck({ playerCount: 9, specialRoles: { 1: 'hunter', 0: 'witch' } })).toEqual({ playerCount: 9, specialRoles: ['witch', 'hunter'], werewolves: 2 });
    expect(parseSpares(['villager', 'thief'])).toEqual(['villager', 'thief']);
    expect(parsePlayers(null)).toEqual({});
  });
});

describe('deck werewolves (host-chosen count)', () => {
  it('reads a stored deck without werewolves (an older room) as the suggested count', () => {
    expect(parseDeck({ playerCount: 9, specialRoles: ['witch'] })).toEqual({ playerCount: 9, specialRoles: ['witch'], werewolves: 2 });
    expect(parseDeck({ playerCount: 12 }).werewolves).toBe(3);
    expect(parseDeck({ playerCount: 5 }).werewolves).toBe(1);
    expect(parseDeck(undefined)).toEqual({ playerCount: 8, specialRoles: [], werewolves: 2 });
  });

  it('keeps a stored count within the limits', () => {
    expect(parseDeck({ playerCount: 9, werewolves: 4 }).werewolves).toBe(4);
    expect(parseDeck({ playerCount: 9, werewolves: 1 }).werewolves).toBe(1);
    expect(parseDeck({ playerCount: 18, werewolves: 8 }).werewolves).toBe(8);
  });

  it('reads an out-of-range or malformed count as the suggested count', () => {
    for (const junk of [0, 5, -1, 2.5, Number.NaN, '3', true, null, { n: 3 }, [3]]) {
      expect(parseDeck({ playerCount: 9, werewolves: junk }).werewolves).toBe(2);
    }
    // In range for 18 players but not for the stored count, which falls back to 8.
    expect(parseDeck({ playerCount: 99, werewolves: 6 })).toEqual({ playerCount: 8, specialRoles: [], werewolves: 2 });
  });

  it('stores the count and reads it back unchanged', () => {
    const deck = { playerCount: 9, specialRoles: ['witch', 'thief'] as const, werewolves: 3 };
    expect(encodeDeck(deck)).toEqual({ playerCount: 9, specialRoles: ['witch', 'thief'], werewolves: 3 });
    expect(parseDeck(encodeDeck(deck))).toEqual(deck);
    expect(encodeDeck({ playerCount: 9, specialRoles: [] })).toEqual({ playerCount: 9, specialRoles: [] });
  });

  it('rewrites the whole deck when only the count changes', () => {
    const before = lobby(9);
    const after = must(before, { type: 'configureDeck', actorId: HOST, playerCount: 9, specialRoles: ['thief'], sheriffOn: true, werewolves: 4 });
    expect(diffRoomState(CODE, before, after)).toEqual({
      'rooms/K7QX/deck': { playerCount: 9, specialRoles: ['thief'], werewolves: 4 },
    });
  });
});

describe('witch (potion tracker)', () => {
  it('reads missing or garbage data as both potions unused', () => {
    for (const junk of [undefined, null, 7, 'used', [], [true, true], true]) {
      expect(parseWitch(junk)).toEqual({ healUsed: false, poisonUsed: false });
    }
    expect(parseWitch({ healUsed: 1, poisonUsed: 'true' })).toEqual({ healUsed: false, poisonUsed: false });
    expect(parseWitch(JSON.parse('{"__proto__":{"healUsed":true}}'))).toEqual({ healUsed: false, poisonUsed: false });
    expect(parseWitch({ healUsed: true })).toEqual({ healUsed: true, poisonUsed: false });
    expect(parseWitch({ healUsed: true, poisonUsed: true })).toEqual({ healUsed: true, poisonUsed: true });
    expect(buildRoomState({ meta: { hostId: 'h', status: 'day' } })?.witch).toEqual({ healUsed: false, poisonUsed: false });
  });

  it('stores both fields, or no node while both are unused', () => {
    expect(encodeWitch({ healUsed: true, poisonUsed: false })).toEqual({ healUsed: true, poisonUsed: false });
    expect(encodeWitch({ healUsed: false, poisonUsed: false })).toBeNull();
  });
});

describe('diffRoomState', () => {
  it('turns a deal into one update: cards, spares and status', () => {
    const before = lobby(5);
    const after = must(before, { type: 'deal', actorId: HOST });
    const writes = diffRoomState(CODE, before, after);
    const keys = Object.keys(writes).sort();
    expect(keys).toEqual([
      'rooms/K7QX/cards/p1', 'rooms/K7QX/cards/p2', 'rooms/K7QX/cards/p3', 'rooms/K7QX/cards/p4', 'rooms/K7QX/cards/p5',
      'rooms/K7QX/deal', 'rooms/K7QX/meta/status', 'rooms/K7QX/spares',
    ]);
    expect(writes['rooms/K7QX/meta/status']).toBe('dealt');
    // A2: the shared deal countdown record, timed by the server's clock.
    expect(writes['rooms/K7QX/deal']).toEqual({ at: SERVER_TIMESTAMP });
    expect(writes['rooms/K7QX/spares']).toHaveLength(2);
    expect(writes['rooms/K7QX/cards/p1']).toEqual({ role: after.cards.p1.role });
  });

  it('turns a reveal into one update: alive, events and status', () => {
    let s = must(lobby(5), { type: 'deal', actorId: HOST });
    s = must(s, { type: 'startNight', actorId: HOST });
    s = must(s, { type: 'toggleKilled', actorId: HOST, playerId: 'p2' });
    s = must(s, { type: 'confirmKills', actorId: HOST });
    const after = must(s, { type: 'reveal', actorId: HOST });
    expect(diffRoomState(CODE, s, after)).toEqual({
      'rooms/K7QX/meta/status': 'day',
      'rooms/K7QX/players/p2/alive': false,
      'rooms/K7QX/events/p2': { killedAt: 1234 },
      // B3: the lobby has the Thief, so the first reveal also ends the Thief's turn.
      'rooms/K7QX/thief/done': true,
      // A1: the shared countdown record, timed by the server's clock.
      'rooms/K7QX/reveal': { at: SERVER_TIMESTAMP, victims: ['p2'] },
    });
  });

  it("writes the host opening the Thief's turn as only thief/open, and the next deal clears it (#6)", () => {
    let s = must(lobby(5), { type: 'deal', actorId: HOST });
    s = { ...s, cards: { ...s.cards, p1: { role: 'thief' } } };
    s = must(s, { type: 'startNight', actorId: HOST });
    const open = must(s, { type: 'openThiefTurn', actorId: HOST });
    expect(diffRoomState(CODE, s, open)).toEqual({ 'rooms/K7QX/thief/open': true });
    expect(buildRoomState({ meta: { hostId: 'h', status: 'night', sheriffOn: true, createdAt: 1 }, thief: { open: true } })?.thief).toEqual({
      open: true,
      done: false,
      by: null,
    });
    const ended = must(open, { type: 'endGame', actorId: HOST });
    const next = must(ended, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(diffRoomState(CODE, ended, next)['rooms/K7QX/thief/open']).toBeNull();
  });

  it('writes a day vote as one update: alive and the event, marked as a vote (#7)', () => {
    let s = must(lobby(5), { type: 'deal', actorId: HOST });
    s = must(s, { type: 'startNight', actorId: HOST });
    s = must(s, { type: 'confirmKills', actorId: HOST });
    s = must(s, { type: 'reveal', actorId: HOST });
    const after = must(s, { type: 'voteOut', actorId: HOST, playerId: 'p3' });
    expect(diffRoomState(CODE, s, after)).toEqual({
      'rooms/K7QX/players/p3/alive': false,
      'rooms/K7QX/events/p3': { killedAt: 1234, cause: 'vote' },
    });
  });

  it('writes only the changed field of a player, and nulls for removals', () => {
    const before = lobby(5);
    expect(diffRoomState(CODE, before, must(before, { type: 'setReady', actorId: 'p3', ready: false }))).toEqual({
      'rooms/K7QX/players/p3/ready': false,
    });
    expect(diffRoomState(CODE, before, must(before, { type: 'removePlayer', actorId: HOST, playerId: 'p3' }))).toEqual({
      'rooms/K7QX/players/p3': null,
    });
    const created = newRoomState(HOST, 1);
    if (!created.ok) throw new Error('setup');
    expect(diffRoomState(CODE, created.state, must(created.state, { type: 'join', actorId: 'p9', name: 'Nia' }))).toEqual({
      'rooms/K7QX/players/p9': { name: 'Nia', ready: false, connected: true, alive: true },
    });
  });

  it('clears the night per entry when a new night starts', () => {
    let s = must(lobby(5), { type: 'deal', actorId: HOST });
    s = must(s, { type: 'startNight', actorId: HOST });
    s = must(s, { type: 'toggleKilled', actorId: HOST, playerId: 'p2' });
    s = must(s, { type: 'confirmKills', actorId: HOST });
    s = must(s, { type: 'reveal', actorId: HOST });
    expect(diffRoomState(CODE, s, must(s, { type: 'startNight', actorId: HOST }))).toEqual({
      'rooms/K7QX/meta/status': 'night',
      'rooms/K7QX/night/locked': false,
      'rooms/K7QX/night/killed/p2': null,
    });
  });

  it('writes the whole witch section when a potion changes, and clears it when both are unused', () => {
    const created = newRoomState(HOST, 1);
    if (!created.ok) throw new Error('setup');
    let s = must(created.state, { type: 'configureDeck', actorId: HOST, playerCount: 5, specialRoles: ['witch'], sheriffOn: false });
    for (let i = 1; i <= 5; i++) {
      s = must(s, { type: 'join', actorId: `p${i}`, name: `P${i}` });
      s = must(s, { type: 'setReady', actorId: `p${i}`, ready: true });
    }
    const dealt = must(s, { type: 'deal', actorId: HOST });
    expect(Object.keys(diffRoomState(CODE, s, dealt)).some((k) => k.includes('witch'))).toBe(false);
    const healed = must(dealt, { type: 'setPotionUsed', actorId: HOST, potion: 'heal', used: true });
    expect(diffRoomState(CODE, dealt, healed)).toEqual({ 'rooms/K7QX/witch': { healUsed: true, poisonUsed: false } });
    const both = must(healed, { type: 'setPotionUsed', actorId: HOST, potion: 'poison', used: true });
    expect(diffRoomState(CODE, healed, both)).toEqual({ 'rooms/K7QX/witch': { healUsed: true, poisonUsed: true } });
    const undone = must(must(both, { type: 'setPotionUsed', actorId: HOST, potion: 'heal', used: false }), {
      type: 'setPotionUsed',
      actorId: HOST,
      potion: 'poison',
      used: false,
    });
    expect(diffRoomState(CODE, both, undone)).toEqual({ 'rooms/K7QX/witch': null });
    expect(diffRoomState(CODE, healed, healed)).toEqual({});
  });

  it('is empty when nothing changed', () => {
    const s = lobby(5);
    expect(diffRoomState(CODE, s, s)).toEqual({});
  });
});

describe('activity stamps (meta/lastActive, players/{id}/lastSeen)', () => {
  const META = { hostId: HOST, status: 'lobby', sheriffOn: true, createdAt: 5 };
  const PLAYER = { name: 'Pat', ready: true, connected: false, alive: true };

  it('parses rooms with and without stamps to the same state', () => {
    const withStamps = buildRoomState({
      meta: { ...META, lastActive: 99 },
      players: { p1: { ...PLAYER, lastSeen: 98 } },
    });
    const without = buildRoomState({ meta: META, players: { p1: PLAYER } });
    expect(withStamps).not.toBeNull();
    expect(withStamps).toEqual(without);
    expect(parseMeta({ ...META, lastActive: 'garbage' })).toEqual(parseMeta(META));
    expect(parsePlayers({ p1: { ...PLAYER, lastSeen: { nested: true } } })).toEqual({ p1: PLAYER });
  });

  it('never writes or deletes a stamp: host and player diffs stay field-level', () => {
    let s = must(lobby(5), { type: 'deal', actorId: HOST });
    const steps: Action[] = [
      { type: 'startNight', actorId: HOST },
      { type: 'toggleKilled', actorId: HOST, playerId: 'p2' },
      { type: 'confirmKills', actorId: HOST },
      { type: 'reveal', actorId: HOST },
      { type: 'setConnected', actorId: 'p3', connected: false },
      { type: 'endGame', actorId: HOST },
      { type: 'chooseNextHost', actorId: HOST, newHostId: 'p1' },
    ];
    for (const action of steps) {
      const next = must(s, action);
      const writes = diffRoomState(CODE, s, next);
      for (const path of Object.keys(writes)) {
        expect(path, action.type).not.toMatch(/lastActive|lastSeen/);
        // Never the whole meta (which would drop lastActive), never a whole existing player record.
        expect(path, action.type).not.toBe('rooms/K7QX/meta');
        if (/^rooms\/K7QX\/players\/[^/]+$/.test(path)) expect(writes[path], `${action.type} ${path}`).toBeNull();
      }
      s = next;
    }
  });

  it('encodes meta with the game fields only (creation), so it carries no stamp to overwrite', () => {
    const created = newRoomState(HOST, 7);
    if (!created.ok) throw new Error('setup');
    expect(Object.keys(encodeMeta(created.state.meta)).sort()).toEqual(['createdAt', 'hostId', 'sheriffOn', 'status']);
  });
});
