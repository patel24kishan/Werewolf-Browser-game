/**
 * Playtest #7: the day vote happens out loud at the table; the host records it
 * with `voteOut`. The player dies at once and only their phone is told.
 */
import { describe, expect, it } from 'vitest';
import { applyAction, parseAction, type Action, type RoomState } from '@/game';
import { FIXED_NOW, HOST, ctx, dealtGame, deepFreeze, raw, step } from './helpers';

const voteOut = (playerId: string, actorId = HOST): Action => ({ type: 'voteOut', actorId, playerId });

function code(state: RoomState, action: Action): string | null {
  const r = applyAction(state, action, ctx());
  return r.ok ? null : r.error.code;
}

/** A 6-player game on its first day: night 1 passed with Farah (p06) killed. */
function firstDay(): RoomState {
  let s = step(dealtGame({ players: 6 }), { type: 'startNight', actorId: HOST });
  s = step(s, { type: 'toggleKilled', actorId: HOST, playerId: 'p06' });
  s = step(s, { type: 'confirmKills', actorId: HOST });
  return step(s, { type: 'reveal', actorId: HOST });
}

describe('voteOut (playtest #7)', () => {
  it('kills the voted-out player at once and tells only their phone, as a vote', () => {
    const before = deepFreeze(firstDay());
    const after = step(before, voteOut('p02'));
    expect(after.players.p02.alive).toBe(false);
    expect(after.events.p02).toEqual({ killedAt: FIXED_NOW, cause: 'vote' });
    // Nothing else changes: no reveal record (no countdown on the other phones), still day, night untouched.
    expect(after.reveal).toEqual(before.reveal);
    expect(after.meta.status).toBe('day');
    expect({ ...after, players: before.players, events: before.events }).toEqual(before);
    expect(after.events.p06).toEqual(before.events.p06); // the night's victim keeps its night event
    expect(after.events.p06.cause).toBeUndefined();
  });

  it('lets the host vote out another player the same day (the Hunter, a lover)', () => {
    const s = step(step(firstDay(), voteOut('p02')), { ...voteOut('p03'), actorId: HOST });
    expect(s.players.p02.alive).toBe(false);
    expect(s.players.p03.alive).toBe(false);
    expect(s.events.p03).toEqual({ killedAt: FIXED_NOW, cause: 'vote' });
  });

  it('is host only', () => {
    expect(code(firstDay(), voteOut('p02', 'p01'))).toBe('not-host');
  });

  it('is day only', () => {
    const dealt = dealtGame({ players: 6 });
    expect(code(dealt, voteOut('p02'))).toBe('wrong-status');
    const night = step(firstDay(), { type: 'startNight', actorId: HOST });
    expect(code(night, voteOut('p02'))).toBe('wrong-status');
  });

  it('refuses a dead player, one voted out already, and anyone not dealt in', () => {
    const s = firstDay();
    expect(code(s, voteOut('p06'))).toBe('player-dead'); // killed in the night
    expect(code(step(s, voteOut('p02')), voteOut('p02'))).toBe('player-dead');
    expect(code(s, voteOut('stranger'))).toBe('not-in-game');
    expect(code(s, voteOut(HOST))).toBe('not-in-game');
  });

  it('accepts only a safe player id and no other fields', () => {
    expect(parseAction(voteOut('p02')).ok).toBe(true);
    expect(parseAction(raw({ type: 'voteOut', actorId: HOST }))).toMatchObject({ ok: false });
    expect(parseAction(raw({ type: 'voteOut', actorId: HOST, playerId: '../x' }))).toMatchObject({ ok: false, error: { code: 'invalid-id' } });
    expect(parseAction(raw({ type: 'voteOut', actorId: HOST, playerId: 'p02', cause: 'night' }))).toMatchObject({ ok: false });
  });
});
