/**
 * Bugfix B3: the Thief's first-night swap (`thiefSwap`). Rules:
 * design/rules/02-roles.md ("Thief") and 05-rulings-and-edge-cases.md ("Thief").
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  isThiefTurnOpen,
  newRoomState,
  parseAction,
  thiefMustTake,
  type Action,
  type CardRecord,
  type DealtRoleId,
  type RoomState,
  type ThiefPick,
} from '@/game';
import { CREATED_AT, HOST, ctx, dealtGame, deepFreeze, lobby, raw, step } from './helpers';

const THIEF = 'p01';

/**
 * A dealt 6-player game with the Thief in the deck, with a fixed hand so the
 * tests do not depend on the shuffle: p01 holds the Thief, the spares are `spares`.
 */
function thiefGame(spares: DealtRoleId[], opts: { night?: boolean } = {}): RoomState {
  const dealt = dealtGame({ players: 6, specialRoles: ['thief'] });
  const roles: DealtRoleId[] = ['thief', 'werewolf', 'seer', 'villager', 'villager', 'villager'];
  const cards: Record<string, CardRecord> = {};
  Object.keys(dealt.cards)
    .sort()
    .forEach((id, i) => (cards[id] = { role: roles[i] }));
  const s: RoomState = { ...dealt, cards, spares };
  return opts.night === false ? s : step(s, { type: 'startNight', actorId: HOST });
}

const swap = (pick: ThiefPick, actorId = THIEF): Action => ({ type: 'thiefSwap', actorId, pick });

function code(state: RoomState, action: Action): string | null {
  const r = applyAction(state, action, ctx());
  return r.ok ? null : r.error.code;
}

/** Locks in no kills and reveals: the end of the night. */
function reveal(s: RoomState): RoomState {
  s = step(s, { type: 'confirmKills', actorId: HOST });
  return step(s, { type: 'reveal', actorId: HOST });
}

describe('thiefSwap: the turn and its defaults', () => {
  it('starts every room and every deal with the turn not taken', () => {
    const created = newRoomState(HOST, CREATED_AT);
    if (!created.ok) throw new Error('setup');
    expect(created.state.thief).toEqual({ done: false, by: null });
    expect(dealtGame({ players: 6, specialRoles: ['thief'] }).thief).toEqual({ done: false, by: null });
  });

  it('is open only for the Thief, only at night, until the turn is over', () => {
    const dealt = thiefGame(['seer', 'villager'], { night: false });
    expect(isThiefTurnOpen(dealt, THIEF)).toBe(false); // not night yet
    const night = thiefGame(['seer', 'villager']);
    expect(isThiefTurnOpen(night, THIEF)).toBe(true);
    expect(isThiefTurnOpen(night, 'p02')).toBe(false);
    expect(isThiefTurnOpen(night, HOST)).toBe(false);
    expect(isThiefTurnOpen(step(night, swap('keep')), THIEF)).toBe(false);
  });

  it('knows when both spares are Werewolves', () => {
    expect(thiefMustTake(['werewolf', 'werewolf'])).toBe(true);
    expect(thiefMustTake(['werewolf', 'villager'])).toBe(false);
    expect(thiefMustTake([])).toBe(false);
  });

  it('accepts only pick 0, 1 or keep', () => {
    expect(parseAction(swap(0)).ok).toBe(true);
    expect(parseAction(swap(1)).ok).toBe(true);
    expect(parseAction(swap('keep')).ok).toBe(true);
    for (const pick of [2, -1, '0', 'take', null, true]) {
      expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF, pick }))).toMatchObject({ ok: false });
    }
    expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF }))).toMatchObject({ ok: false });
    expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF, pick: 0, role: 'werewolf' }))).toMatchObject({ ok: false });
  });
});

describe('thiefSwap: taking a spare', () => {
  it.each([
    [0, 'werewolf'],
    [1, 'cupid'],
  ] as const)('pick %s gives the Thief that spare and closes the turn', (pick, role) => {
    const before = deepFreeze(thiefGame(['werewolf', 'cupid']));
    const after = step(before, swap(pick));
    expect(after.cards[THIEF]).toEqual({ role });
    expect(after.thief).toEqual({ done: true, by: THIEF });
    // Nothing else changes: other cards, the spares as dealt (host-only), the status.
    expect({ ...after, cards: before.cards, thief: before.thief }).toEqual(before);
    expect(after.meta.status).toBe('night');
  });

  it('lets the Thief take a Werewolf when both spares are Werewolves', () => {
    const after = step(thiefGame(['werewolf', 'werewolf']), swap(1));
    expect(after.cards[THIEF]).toEqual({ role: 'werewolf' });
  });

  it('refuses a second swap', () => {
    const once = step(thiefGame(['werewolf', 'seer']), swap(0));
    expect(code(once, swap(1))).toBe('thief-turn-over');
    expect(code(once, swap('keep'))).toBe('thief-turn-over');
    // Even if the marker were cleared, the card is no longer the Thief.
    expect(code({ ...once, thief: { done: false, by: null } }, swap(1))).toBe('not-thief');
  });
});

describe('thiefSwap: keeping the Thief card', () => {
  it('keeps the card and closes the turn without saying who', () => {
    const before = thiefGame(['seer', 'villager']);
    const after = step(before, swap('keep'));
    expect(after.cards).toEqual(before.cards);
    expect(after.thief).toEqual({ done: true, by: null });
  });

  it('refuses keep when both spares are Werewolves, and changes nothing', () => {
    expect(code(thiefGame(['werewolf', 'werewolf']), swap('keep'))).toBe('must-take');
  });
});

describe('thiefSwap: who and when', () => {
  it('refuses any player who does not hold the Thief card', () => {
    const s = thiefGame(['seer', 'villager']);
    for (const id of ['p02', 'p03', 'p06', 'stranger']) expect(code(s, swap(0, id))).toBe('not-thief');
  });

  it("refuses the moderating host swapping on the Thief's behalf", () => {
    expect(code(thiefGame(['seer', 'villager']), swap(0, HOST))).toBe('not-thief');
  });

  it('lets a playing host who holds the Thief card swap like anyone else', () => {
    let s = lobby({ players: 5, specialRoles: ['thief'], playerCount: 6, hostMode: 'playing', hostJoins: true });
    s = step(s, { type: 'deal', actorId: HOST });
    const cards: Record<string, CardRecord> = { ...s.cards, [HOST]: { role: 'thief' } };
    for (const id of Object.keys(cards)) if (id !== HOST && cards[id].role === 'thief') cards[id] = { role: 'villager' };
    s = step({ ...s, cards, spares: ['seer', 'werewolf'] }, { type: 'startNight', actorId: HOST });
    const after = step(s, swap(0, HOST));
    expect(after.cards[HOST]).toEqual({ role: 'seer' });
    expect(after.thief).toEqual({ done: true, by: HOST });
  });

  it('is refused before the first night and in the day', () => {
    const dealt = thiefGame(['seer', 'villager'], { night: false });
    expect(code(dealt, swap(0))).toBe('wrong-status');
    expect(code(reveal(thiefGame(['seer', 'villager'])), swap(0))).toBe('wrong-status');
  });

  it('closes at the first reveal: refused on the second night even if never taken', () => {
    const day = reveal(thiefGame(['seer', 'villager']));
    expect(day.thief).toEqual({ done: true, by: null });
    const night2 = step(day, { type: 'startNight', actorId: HOST });
    expect(code(night2, swap(0))).toBe('thief-turn-over');
    expect(code(night2, swap('keep'))).toBe('thief-turn-over');
  });

  it('leaves the turn alone at reveal when the Thief is not in the deck', () => {
    let s = step(dealtGame({ players: 6 }), { type: 'startNight', actorId: HOST });
    s = reveal(s);
    expect(s.thief).toEqual({ done: false, by: null });
  });

  it('refuses without the two spares (a view that cannot see them)', () => {
    expect(code(thiefGame([]), swap(0))).toBe('no-spares');
    expect(code(thiefGame([]), swap('keep'))).toBe('no-spares');
  });

  it('resets the turn for the next game', () => {
    let s = step(thiefGame(['seer', 'villager']), swap(0));
    s = step(s, { type: 'endGame', actorId: HOST });
    s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(s.thief).toEqual({ done: false, by: null });
  });

  it('rejects a state with a malformed turn', () => {
    const s = thiefGame(['seer', 'villager']);
    for (const thief of [undefined, null, { done: 'yes', by: null }, { done: true, by: '../x' }]) {
      expect(code({ ...s, thief } as unknown as RoomState, swap(0))).toBe('invalid-state');
    }
  });
});
