/**
 * Bugfix A1: the reveal writes a shared record (`reveal: { at, victims }`) that
 * every phone in the room reads, so all of them can run the same 3-2-1
 * countdown and then name who died. Ids and a time only: never a role.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type RoomState } from '@/game';
import { FIXED_NOW, HOST, ctx, dealtGame, playerIds, step } from './helpers';

const host = <T extends Action['type']>(type: T) => ({ type, actorId: HOST }) as Extract<Action, { type: T }>;

/** A dealt 8-player game through one night with `kills` marked and locked, not revealed yet. */
function lockedNight(kills: string[], base: RoomState = dealtGame({ players: 8 })): RoomState {
  let s = step(base, host('startNight'));
  for (const id of kills) s = step(s, { type: 'toggleKilled', actorId: HOST, playerId: id });
  return step(s, host('confirmKills'));
}

describe('reveal record (A1)', () => {
  it('starts empty in a new room and after the deal', () => {
    const created = newRoomState(HOST, 1);
    expect(created.ok && created.state.reveal).toBeNull();
    expect(dealtGame({ players: 8 }).reveal).toBeNull();
  });

  it('records the reveal time and the victims (ordinal order), never their roles', () => {
    const s = step(lockedNight(['p05', 'p02']), host('reveal'), ctx(1, FIXED_NOW));
    expect(s.reveal).toEqual({ at: FIXED_NOW, victims: ['p02', 'p05'] });
    expect(Object.keys(s.reveal!).sort()).toEqual(['at', 'victims']);
    const roles = new Set(Object.values(s.cards).map((c) => c.role));
    for (const value of JSON.stringify(s.reveal).match(/"[^"]*"/g) ?? []) {
      expect(roles.has(value.slice(1, -1) as never)).toBe(false);
    }
  });

  it('records an empty victim list when nobody died', () => {
    const s = step(lockedNight([]), host('reveal'), ctx(1, 5000));
    expect(s.reveal).toEqual({ at: 5000, victims: [] });
  });

  it('replaces the previous night with the new one', () => {
    let s = step(lockedNight(['p01']), host('reveal'), ctx(1, 1000));
    s = step(lockedNight(['p03'], s), host('reveal'), ctx(1, 2000));
    expect(s.reveal).toEqual({ at: 2000, victims: ['p03'] });
  });

  it('keeps the record through the day and the next night until the next reveal', () => {
    let s = step(lockedNight(['p01']), host('reveal'), ctx(1, 1000));
    s = step(s, host('startNight'));
    expect(s.reveal).toEqual({ at: 1000, victims: ['p01'] });
  });

  it('is cleared by the next deal and by the next game', () => {
    let s = step(lockedNight(['p01']), host('reveal'));
    s = step(s, host('endGame'));
    expect(s.reveal).not.toBeNull();
    s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(s.reveal).toBeNull();
    // A lobby still carrying a record (e.g. restored data): the deal clears it.
    for (const id of playerIds(8)) s = step(s, { type: 'setReady', actorId: id, ready: true });
    const stale = { ...s, reveal: { at: 1, victims: ['p01'] } };
    expect(step(stale, host('deal')).reveal).toBeNull();
  });

  it('rejects a state whose reveal record is malformed', () => {
    const s = lockedNight(['p01']);
    for (const bad of [undefined, 'yes', { at: 'now', victims: [] }, { at: 1, victims: 'p01' }]) {
      const broken = { ...s, reveal: bad } as unknown as RoomState;
      const r = applyAction(broken, host('reveal'), ctx());
      expect(!r.ok && r.error.code, JSON.stringify(bad)).toBe('invalid-state');
    }
  });
});
