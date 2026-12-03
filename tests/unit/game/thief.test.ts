/**
 * Bugfix B3: the Thief's first-night swap (`thiefSwap`). Rules:
 * design/rules/02-roles.md ("Thief") and 05-rulings-and-edge-cases.md ("Thief").
 * Playtest #6: the host opens the turn (`openThiefTurn`) when they call the
 * Thief. Playtest 6a: the Thief must take a spare (no "keep").
 */
import { describe, expect, it } from 'vitest';
import {
  applyAction,
  isThiefTurnOpen,
  newRoomState,
  parseAction,
  type Action,
  type CardRecord,
  type DealtRoleId,
  type RoomState,
  type ThiefPick,
} from '@/game';
import { CREATED_AT, HOST, ctx, dealtGame, deepFreeze, raw, step } from './helpers';

const THIEF = 'p01';
const FRESH = { open: false, done: false, by: null };

/**
 * A dealt 6-player game with the Thief in the deck, with a fixed hand so the
 * tests do not depend on the shuffle: p01 holds the Thief (unless `roles`
 * says otherwise), the spares are `spares`. By default night has fallen and
 * the host has opened the Thief's turn.
 */
function thiefGame(
  spares: DealtRoleId[],
  opts: { night?: boolean; called?: boolean; roles?: DealtRoleId[] } = {},
): RoomState {
  const dealt = dealtGame({ players: 6, specialRoles: ['thief'] });
  const roles = opts.roles ?? ['thief', 'werewolf', 'seer', 'villager', 'villager', 'villager'];
  const cards: Record<string, CardRecord> = {};
  Object.keys(dealt.cards)
    .sort()
    .forEach((id, i) => (cards[id] = { role: roles[i] }));
  const s: RoomState = { ...dealt, cards, spares };
  if (opts.night === false) return s;
  const night = step(s, { type: 'startNight', actorId: HOST });
  return opts.called === false ? night : step(night, openTurn());
}

const swap = (pick: ThiefPick, actorId = THIEF): Action => ({ type: 'thiefSwap', actorId, pick });
const openTurn = (actorId = HOST): Action => ({ type: 'openThiefTurn', actorId });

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
  it('starts every room and every deal with the turn not called and not taken', () => {
    const created = newRoomState(HOST, CREATED_AT);
    if (!created.ok) throw new Error('setup');
    expect(created.state.thief).toEqual(FRESH);
    expect(dealtGame({ players: 6, specialRoles: ['thief'] }).thief).toEqual(FRESH);
  });

  it('is open only for the Thief, only at night, once the host called it, until the turn is over', () => {
    expect(isThiefTurnOpen(thiefGame(['seer', 'villager'], { night: false }), THIEF)).toBe(false); // not night yet
    expect(isThiefTurnOpen(thiefGame(['seer', 'villager'], { called: false }), THIEF)).toBe(false); // not called yet
    const night = thiefGame(['seer', 'villager']);
    expect(isThiefTurnOpen(night, THIEF)).toBe(true);
    expect(isThiefTurnOpen(night, 'p02')).toBe(false);
    expect(isThiefTurnOpen(night, HOST)).toBe(false);
    expect(isThiefTurnOpen(step(night, swap(0)), THIEF)).toBe(false);
  });

  it('accepts only pick 0 or 1: keeping the Thief card is gone (6a)', () => {
    expect(parseAction(swap(0)).ok).toBe(true);
    expect(parseAction(swap(1)).ok).toBe(true);
    for (const pick of ['keep', 2, -1, '0', 'take', null, true]) {
      expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF, pick }))).toMatchObject({ ok: false });
    }
    expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF }))).toMatchObject({ ok: false });
    expect(parseAction(raw({ type: 'thiefSwap', actorId: THIEF, pick: 0, role: 'werewolf' }))).toMatchObject({ ok: false });
  });
});

describe('openThiefTurn: the host calls the Thief (playtest #6)', () => {
  it('opens the turn and changes nothing else', () => {
    const before = deepFreeze(thiefGame(['seer', 'villager'], { called: false }));
    const after = step(before, openTurn());
    expect(after.thief).toEqual({ open: true, done: false, by: null });
    expect({ ...after, thief: before.thief }).toEqual(before);
  });

  it('is host only', () => {
    const s = thiefGame(['seer', 'villager'], { called: false });
    expect(code(s, openTurn(THIEF))).toBe('not-host');
    expect(code(s, openTurn('p02'))).toBe('not-host');
  });

  it('is refused outside the night', () => {
    expect(code(thiefGame(['seer', 'villager'], { night: false }), openTurn())).toBe('wrong-status');
    expect(code(reveal(thiefGame(['seer', 'villager'], { called: false })), openTurn())).toBe('wrong-status');
  });

  it('is refused once the turn is over: after the swap, and on the second night', () => {
    expect(code(step(thiefGame(['seer', 'villager']), swap(0)), openTurn())).toBe('thief-turn-over');
    const night2 = step(reveal(thiefGame(['seer', 'villager'], { called: false })), { type: 'startNight', actorId: HOST });
    expect(code(night2, openTurn())).toBe('thief-turn-over');
  });

  it('is refused when nobody holds the Thief card (left among the spares, or not in the deck)', () => {
    const roles: DealtRoleId[] = ['werewolf', 'seer', 'villager', 'villager', 'villager', 'villager'];
    expect(code(thiefGame(['thief', 'villager'], { called: false, roles }), openTurn())).toBe('no-thief');
    const plain = step(dealtGame({ players: 6 }), { type: 'startNight', actorId: HOST });
    expect(code(plain, openTurn())).toBe('no-thief');
  });

  it('opening an open turn changes nothing', () => {
    const open = thiefGame(['seer', 'villager']);
    expect(step(open, openTurn())).toEqual(open);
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
    expect(after.thief).toEqual({ open: true, done: true, by: THIEF });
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
    // Even if the marker were cleared, the card is no longer the Thief.
    expect(code({ ...once, thief: { open: true, done: false, by: null } }, swap(1))).toBe('not-thief');
  });
});

describe('thiefSwap: who and when', () => {
  it('is refused until the host opens the turn, and changes nothing (#6)', () => {
    expect(code(thiefGame(['seer', 'villager'], { called: false }), swap(0))).toBe('thief-not-called');
  });

  it('refuses any player who does not hold the Thief card', () => {
    const s = thiefGame(['seer', 'villager']);
    for (const id of ['p02', 'p03', 'p06', 'stranger']) expect(code(s, swap(0, id))).toBe('not-thief');
  });

  it("refuses the moderating host swapping on the Thief's behalf", () => {
    expect(code(thiefGame(['seer', 'villager']), swap(0, HOST))).toBe('not-thief');
  });

  it('is refused before the first night and in the day', () => {
    const dealt = thiefGame(['seer', 'villager'], { night: false });
    expect(code(dealt, swap(0))).toBe('wrong-status');
    expect(code(reveal(thiefGame(['seer', 'villager'])), swap(0))).toBe('wrong-status');
  });

  it('closes at the first reveal: the Thief who never took a card stays the Thief, refused on the second night', () => {
    const before = thiefGame(['seer', 'villager']);
    const day = reveal(before);
    expect(day.thief).toEqual({ open: true, done: true, by: null });
    expect(day.cards[THIEF]).toEqual({ role: 'thief' });
    const night2 = step(day, { type: 'startNight', actorId: HOST });
    expect(code(night2, swap(0))).toBe('thief-turn-over');
  });

  it('leaves the turn alone at reveal when the Thief is not in the deck', () => {
    let s = step(dealtGame({ players: 6 }), { type: 'startNight', actorId: HOST });
    s = reveal(s);
    expect(s.thief).toEqual(FRESH);
  });

  it('refuses without the two spares (a view that cannot see them)', () => {
    expect(code(thiefGame([]), swap(0))).toBe('no-spares');
  });

  it('resets the turn for the next game', () => {
    let s = step(thiefGame(['seer', 'villager']), swap(0));
    s = step(s, { type: 'endGame', actorId: HOST });
    s = step(s, { type: 'chooseNextHost', actorId: HOST, newHostId: HOST });
    expect(s.thief).toEqual(FRESH);
  });

  it('rejects a state with a malformed turn', () => {
    const s = thiefGame(['seer', 'villager']);
    for (const thief of [
      undefined,
      null,
      { done: false, by: null },
      { open: 'yes', done: false, by: null },
      { open: true, done: 'yes', by: null },
      { open: true, done: true, by: '../x' },
    ]) {
      expect(code({ ...s, thief } as unknown as RoomState, swap(0))).toBe('invalid-state');
    }
  });
});
