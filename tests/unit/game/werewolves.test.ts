// Bugfix E6: the host chooses the Werewolf count.
import { describe, expect, it } from 'vitest';
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  MIN_WEREWOLVES,
  applyAction,
  buildDeck,
  countRoles,
  getCardMix,
  maxWerewolves,
  suggestedWerewolves,
  werewolfRange,
  type Action,
  type RoomState,
  type SpecialRoleId,
} from '@/game';
import { HOST, ctx, dealtGame, freshRoom, lobby, playerIds, raw, step } from './helpers';

function deckOf(count: number, specials: SpecialRoleId[], werewolves?: number) {
  const r = buildDeck(count, specials, werewolves);
  if (!r.ok) throw new Error(r.error.code);
  return r.deck;
}

function buildCode(count: number, specials: SpecialRoleId[], werewolves: unknown): string | null {
  const r = buildDeck(count, specials, werewolves as number);
  return r.ok ? null : r.error.code;
}

function code(state: RoomState, action: Action): string | null {
  const r = applyAction(state, action, ctx());
  return r.ok ? null : r.error.code;
}

const configure = (playerCount: number, specialRoles: SpecialRoleId[], werewolves?: number): Action => ({
  type: 'configureDeck',
  actorId: HOST,
  playerCount,
  specialRoles,
  sheriffOn: true,
  ...(werewolves === undefined ? {} : { werewolves }),
});

const wolvesIn = (cards: readonly string[]) => cards.filter((c) => c === 'werewolf').length;

describe('werewolf limits', () => {
  it('suggests the card-mix table count', () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      expect(suggestedWerewolves(n)).toBe(getCardMix(n)!.werewolves);
    }
    expect(suggestedWerewolves(9)).toBe(2);
    expect(suggestedWerewolves(4)).toBeUndefined();
  });

  it('allows fewer Werewolves than everyone else: 4 for 9 players, 2 for 5, 8 for 18', () => {
    expect(MIN_WEREWOLVES).toBe(1);
    expect(maxWerewolves(9)).toBe(4);
    expect(maxWerewolves(10)).toBe(4);
    expect(maxWerewolves(5)).toBe(2);
    expect(maxWerewolves(18)).toBe(8);
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      const max = maxWerewolves(n);
      expect(max).toBeLessThan(n - max);
      expect(max + 1).not.toBeLessThan(n - max - 1);
    }
  });

  it('gives the range for a deck, lowered by special roles so Villagers never go negative', () => {
    expect(werewolfRange(9)).toEqual({ min: 1, max: 4, suggested: 2 });
    expect(werewolfRange(9, 2)).toEqual({ min: 1, max: 4, suggested: 2 });
    expect(werewolfRange(5, 2)).toEqual({ min: 1, max: 2, suggested: 1 }); // 5 - 1 Seer - 2 specials = 2
    expect(werewolfRange(5, 3)).toEqual({ min: 1, max: 1, suggested: 1 });
    expect(werewolfRange(5, 4)?.max).toBe(0); // too many specials: no valid count
    expect(werewolfRange(4)).toBeUndefined();
  });
});

describe('buildDeck with a chosen Werewolf count', () => {
  it('uses the suggested count when none is given', () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      expect(deckOf(n, [])).toEqual(deckOf(n, [], getCardMix(n)!.werewolves));
    }
  });

  it('puts exactly the chosen Werewolves in and lets Villagers fill the rest', () => {
    const deck = deckOf(9, [], 4);
    expect(deck).toHaveLength(9);
    expect(countRoles(deck)).toEqual({ werewolf: 4, seer: 1, villager: 4 });
    expect(countRoles(deckOf(9, [], 1))).toEqual({ werewolf: 1, seer: 1, villager: 7 });
  });

  it('keeps players + 2 cards with the Thief (mockup: 9 players, Witch, Thief, 3 Werewolves)', () => {
    const deck = deckOf(9, ['witch', 'thief'], 3);
    expect(deck).toHaveLength(11);
    expect(countRoles(deck)).toEqual({ werewolf: 3, seer: 1, witch: 1, thief: 1, villager: 5 });
  });

  it('always totals the player count without the Thief', () => {
    for (let n = MIN_PLAYERS; n <= MAX_PLAYERS; n++) {
      for (let w = 1; w <= maxWerewolves(n); w++) {
        const deck = deckOf(n, [], w);
        expect(deck).toHaveLength(n);
        expect(wolvesIn(deck)).toBe(w);
      }
    }
  });

  it('rejects 0, more than the maximum, fractions and non-numbers', () => {
    expect(buildCode(9, [], 0)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], 4)).toBeNull();
    expect(buildCode(9, [], 5)).toBe('invalid-werewolf-count');
    expect(buildCode(18, [], 8)).toBeNull();
    expect(buildCode(18, [], 9)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], -1)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], 2.5)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], Number.NaN)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], Number.POSITIVE_INFINITY)).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], '3')).toBe('invalid-werewolf-count');
    expect(buildCode(9, [], null)).toBe('invalid-werewolf-count');
  });

  it('rejects a count that leaves no room for the special roles', () => {
    // 5 players, 2 Werewolves, 1 Seer: room for 2 specials.
    expect(countRoles(deckOf(5, ['witch', 'hunter'], 2))).toEqual({ werewolf: 2, seer: 1, witch: 1, hunter: 1 });
    expect(buildCode(5, ['witch', 'hunter', 'cupid'], 2)).toBe('too-many-specials');
    expect(buildCode(5, ['witch', 'hunter', 'cupid'], 1)).toBeNull();
  });
});

describe('configureDeck and deal with a chosen Werewolf count', () => {
  it('stores the suggested count when the action has none', () => {
    expect(step(freshRoom(), configure(9, [])).deck).toEqual({ playerCount: 9, specialRoles: [], werewolves: 2 });
    expect(step(freshRoom(), configure(12, [])).deck.werewolves).toBe(3);
  });

  it('stores the chosen count', () => {
    expect(step(freshRoom(), configure(9, ['witch'], 4)).deck).toEqual({ playerCount: 9, specialRoles: ['witch'], werewolves: 4 });
  });

  it('starts a new room at the suggested count', () => {
    expect(freshRoom().deck.werewolves).toBe(suggestedWerewolves(freshRoom().deck.playerCount));
  });

  it('rejects out-of-range counts and leaves the deck unchanged', () => {
    const s = step(freshRoom(), configure(9, [], 3));
    expect(code(s, configure(9, [], 0))).toBe('invalid-werewolf-count');
    expect(code(s, configure(9, [], 5))).toBe('invalid-werewolf-count');
    expect(code(s, configure(9, [], 1.5))).toBe('invalid-werewolf-count');
    expect(code(s, configure(5, ['witch', 'hunter', 'cupid'], 2))).toBe('too-many-specials');
    expect(s.deck.werewolves).toBe(3);
  });

  it('rejects a werewolves field of the wrong type and still rejects unknown fields', () => {
    const s = freshRoom();
    const base = { type: 'configureDeck', actorId: HOST, playerCount: 9, specialRoles: [], sheriffOn: true };
    expect(code(s, raw({ ...base, werewolves: '3' }))).toBe('invalid-action');
    expect(code(s, raw({ ...base, werewolves: null }))).toBe('invalid-action');
    expect(code(s, raw({ ...base, werewolves: 3, seers: 2 }))).toBe('invalid-action');
    expect(code(s, raw({ type: 'deal', actorId: HOST, werewolves: 3 }))).toBe('invalid-action');
  });

  it('only lets the host choose the count', () => {
    const s = lobby({ players: 9 });
    expect(code(s, { ...configure(9, [], 3), actorId: 'p01' } as Action)).toBe('not-host');
  });

  it('deals exactly the chosen number of Werewolves', () => {
    for (const w of [1, 2, 3, 4]) {
      const game = dealtGame({ players: 9, werewolves: w });
      expect(Object.keys(game.cards)).toEqual(playerIds(9));
      expect(wolvesIn(Object.values(game.cards).map((c) => c.role))).toBe(w);
    }
  });

  it('deals the chosen count with the Thief across cards and spares', () => {
    const game = dealtGame({ players: 9, specialRoles: ['witch', 'thief'], werewolves: 3 });
    const all = [...Object.values(game.cards).map((c) => c.role), ...game.spares];
    expect(all).toHaveLength(11);
    expect(countRoles(all)).toEqual({ werewolf: 3, seer: 1, witch: 1, thief: 1, villager: 5 });
  });

  it('deals the suggested count from a stored deck without the field', () => {
    const s = lobby({ players: 9 });
    const old: RoomState = { ...s, deck: { playerCount: 9, specialRoles: [] } };
    const game = step(old, { type: 'deal', actorId: HOST });
    expect(wolvesIn(Object.values(game.cards).map((c) => c.role))).toBe(2);
  });

  it('refuses a malformed stored count instead of dealing it', () => {
    const s = lobby({ players: 9 });
    expect(code({ ...s, deck: { playerCount: 9, specialRoles: [], werewolves: 7 } }, { type: 'deal', actorId: HOST })).toBe(
      'invalid-werewolf-count',
    );
    const garbage = { ...s, deck: { playerCount: 9, specialRoles: [], werewolves: '2' } } as unknown as RoomState;
    expect(code(garbage, { type: 'deal', actorId: HOST })).toBe('invalid-state');
  });
});
