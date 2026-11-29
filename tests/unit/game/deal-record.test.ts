/**
 * Bugfix A2: the deal writes a shared record (`deal: { at }`) that every phone
 * in the room reads, so all of them run the same 3-2-1 countdown before the
 * card arrives. A time only: never a role, never who got what.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type RoomState } from '@/game';
import { FIXED_NOW, HOST, ctx, lobby, playerIds, step } from './helpers';

const host = <T extends Action['type']>(type: T) => ({ type, actorId: HOST }) as Extract<Action, { type: T }>;

/** Back to the lobby after a game, with everyone Ready again. */
function nextLobby(s: RoomState): RoomState {
  s = step(s, host('endGame'));
  s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
  for (const id of playerIds(5)) s = step(s, { type: 'setReady', actorId: id, ready: true });
  return s;
}

describe('deal record (A2)', () => {
  it('starts empty in a new room and in the lobby', () => {
    const created = newRoomState(HOST, 1);
    expect(created.ok && created.state.deal).toBeNull();
    expect(lobby({ players: 5 }).deal).toBeNull();
  });

  it('records the deal time and nothing else', () => {
    const s = step(lobby({ players: 5 }), host('deal'), ctx(7, FIXED_NOW));
    expect(s.deal).toEqual({ at: FIXED_NOW });
    expect(Object.keys(s.deal!)).toEqual(['at']);
    expect(JSON.stringify(s.deal)).not.toMatch(/werewolf|villager|seer|role/);
  });

  it('keeps the record through the game (night, reveal, day)', () => {
    let s = step(lobby({ players: 5 }), host('deal'), ctx(7, 1000));
    s = step(s, host('startNight'));
    s = step(s, host('confirmKills'));
    s = step(s, host('reveal'), ctx(1, 9000));
    expect(s.deal).toEqual({ at: 1000 });
    expect(step(s, host('endGame')).deal).toEqual({ at: 1000 });
  });

  it('is cleared by the next game and replaced by the next deal', () => {
    let s = step(lobby({ players: 5 }), host('deal'), ctx(7, 1000));
    s = nextLobby(s);
    expect(s.deal).toBeNull();
    s = step(s, host('deal'), ctx(7, 2000));
    expect(s.deal).toEqual({ at: 2000 });
  });

  it('replaces a stale record left in a lobby (e.g. restored data)', () => {
    const stale = { ...lobby({ players: 5 }), deal: { at: 1 } };
    expect(step(stale, host('deal'), ctx(7, 3000)).deal).toEqual({ at: 3000 });
  });

  it('clears the reveal record in the same deal, so the two countdowns never overlap', () => {
    const stale = { ...lobby({ players: 5 }), reveal: { at: 1, victims: ['p01'] } };
    const s = step(stale, host('deal'), ctx(7, 3000));
    expect(s.reveal).toBeNull();
    expect(s.deal).toEqual({ at: 3000 });
  });

  it('rejects a state whose deal record is malformed', () => {
    const s = lobby({ players: 5 });
    for (const bad of [undefined, 'yes', 5, { at: 'now' }, {}]) {
      const broken = { ...s, deal: bad } as unknown as RoomState;
      const r = applyAction(broken, host('deal'), ctx());
      expect(!r.ok && r.error.code, JSON.stringify(bad)).toBe('invalid-state');
    }
  });
});
