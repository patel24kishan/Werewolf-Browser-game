import { describe, expect, it } from 'vitest';
import { applyAction, newRoomState, type Action, type Potion, type RoomState } from '@/game';
import { CREATED_AT, HOST, ctx, dealtGame, deepFreeze, lobby, playerIds, raw, step } from './helpers';

function code(state: RoomState, action: Action): string | null {
  const r = applyAction(state, action, ctx());
  return r.ok ? null : r.error.code;
}

const potion = (p: Potion, used: boolean, actorId = HOST): Action => ({ type: 'setPotionUsed', actorId, potion: p, used });
const UNUSED = { healUsed: false, poisonUsed: false };

/** A dealt 8-player game with the Witch in the deck. */
const witchGame = () => dealtGame({ players: 8, specialRoles: ['witch'] });

describe('witch potions: defaults', () => {
  it('starts a new room with both potions unused', () => {
    const created = newRoomState(HOST, CREATED_AT);
    if (!created.ok) throw new Error('setup');
    expect(created.state.witch).toEqual(UNUSED);
  });
});

describe('setPotionUsed', () => {
  it('marks each potion used independently, both in one night, and undoes a mis-tap', () => {
    let s = step(witchGame(), { type: 'startNight', actorId: HOST });
    s = step(s, potion('heal', true));
    expect(s.witch).toEqual({ healUsed: true, poisonUsed: false });
    s = step(s, potion('poison', true));
    expect(s.witch).toEqual({ healUsed: true, poisonUsed: true });
    s = step(s, potion('heal', false));
    expect(s.witch).toEqual({ healUsed: false, poisonUsed: true });
    s = step(s, potion('poison', false));
    expect(s.witch).toEqual(UNUSED);
    // Setting the current value again is a no-op, not an error.
    expect(step(s, potion('heal', false)).witch).toEqual(UNUSED);
  });

  it('changes nothing but the witch section', () => {
    const before = deepFreeze(witchGame());
    const after = step(before, potion('poison', true));
    expect({ ...after, witch: before.witch }).toEqual(before);
    expect(before.witch).toEqual(UNUSED);
  });

  it('is allowed in dealt, night and day', () => {
    let s = witchGame();
    expect(s.meta.status).toBe('dealt');
    expect(code(s, potion('heal', true))).toBeNull();
    s = step(s, { type: 'startNight', actorId: HOST });
    expect(code(s, potion('heal', true))).toBeNull();
    s = step(s, { type: 'confirmKills', actorId: HOST });
    expect(code(s, potion('heal', true))).toBeNull(); // locked night too
    s = step(s, { type: 'reveal', actorId: HOST });
    expect(s.meta.status).toBe('day');
    expect(code(s, potion('poison', true))).toBeNull();
  });

  it('is rejected in the lobby and once the game is over', () => {
    expect(code(lobby({ players: 8, specialRoles: ['witch'] }), potion('heal', true))).toBe('wrong-status');
    const over = step(witchGame(), { type: 'endGame', actorId: HOST });
    expect(code(over, potion('heal', true))).toBe('wrong-status');
  });

  it('is host only', () => {
    const s = witchGame();
    for (const actor of [playerIds(1)[0], 'stranger']) {
      expect(code(s, potion('heal', true, actor))).toBe('not-host');
      expect(code(s, potion('poison', false, actor))).toBe('not-host');
    }
  });

  it('is rejected when the Witch is not in the deck', () => {
    const s = dealtGame({ players: 8, specialRoles: ['hunter'] });
    expect(code(s, potion('heal', true))).toBe('no-witch');
    expect(code(s, potion('poison', true))).toBe('no-witch');
  });

  it('works when the Witch may be among the Thief spares (she is still in the deck)', () => {
    const s = dealtGame({ players: 9, specialRoles: ['thief', 'witch'] });
    expect(step(s, potion('heal', true)).witch.healUsed).toBe(true);
  });

  it('rejects malformed payloads', () => {
    const s = witchGame();
    const bad: unknown[] = [
      { type: 'setPotionUsed', actorId: HOST, potion: 'heal' },
      { type: 'setPotionUsed', actorId: HOST, used: true },
      { type: 'setPotionUsed', actorId: HOST, potion: 'elixir', used: true },
      { type: 'setPotionUsed', actorId: HOST, potion: 'HEAL', used: true },
      { type: 'setPotionUsed', actorId: HOST, potion: 'heal', used: 'true' },
      { type: 'setPotionUsed', actorId: HOST, potion: 'heal', used: 1 },
      { type: 'setPotionUsed', actorId: HOST, potion: ['heal'], used: true },
      { type: 'setPotionUsed', actorId: HOST, potion: 'heal', used: true, extra: 1 },
    ];
    for (const action of bad) expect(code(s, raw(action))).toBe('invalid-action');
    expect(code(s, raw({ type: 'setPotionUsed', actorId: '__proto__', potion: 'heal', used: true }))).toBe('invalid-id');
  });

  it('rejects a state whose witch section is malformed', () => {
    const s = witchGame();
    const broken = { ...s, witch: { healUsed: 'no', poisonUsed: false } } as unknown as RoomState;
    expect(code(broken, potion('heal', true))).toBe('invalid-state');
    const missing = { ...s, witch: undefined } as unknown as RoomState;
    expect(code(missing, potion('heal', true))).toBe('invalid-state');
  });
});

describe('witch potions: reset', () => {
  function usedBoth(): RoomState {
    return step(step(witchGame(), potion('heal', true)), potion('poison', true));
  }

  it('resets both potions when the room goes back to the lobby for the next game', () => {
    let s = step(usedBoth(), { type: 'endGame', actorId: HOST });
    expect(s.witch).toEqual({ healUsed: true, poisonUsed: true }); // still readable on the game-over screen
    s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(s.meta.status).toBe('lobby');
    expect(s.witch).toEqual(UNUSED);
  });

  it('resets both potions on a new deal', () => {
    // Reach a lobby that still carries spent potions (e.g. data restored from storage)
    // and check the deal clears them.
    const lobbyState = { ...lobby({ players: 8, specialRoles: ['witch'] }), witch: { healUsed: true, poisonUsed: true } };
    const dealt = step(lobbyState, { type: 'deal', actorId: HOST });
    expect(dealt.witch).toEqual(UNUSED);
  });

  it('starts the next full game with both potions available', () => {
    let s = step(usedBoth(), { type: 'endGame', actorId: HOST });
    s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    for (const id of playerIds(8)) s = step(s, { type: 'setReady', actorId: id, ready: true });
    s = step(s, { type: 'deal', actorId: HOST });
    expect(s.witch).toEqual(UNUSED);
    expect(step(s, potion('heal', true)).witch.healUsed).toBe(true);
  });
});
