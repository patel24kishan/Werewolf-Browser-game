import { describe, expect, it } from 'vitest';
import { lobby, step } from '../game/helpers';
import { cardMixInfo, clampWerewolves, deckErrorMessage, reviewDeck, startStatus } from '@/host/deckInfo';

describe('cardMixInfo (replaces the rulebook hint)', () => {
  it('starts at the suggested count for 9 players with Villagers filling the rest', () => {
    expect(cardMixInfo(9, ['witch', 'thief'])).toEqual({
      suggested: 2,
      werewolves: 2,
      seer: 1,
      villagers: 6,
      canAdd: true,
      canRemove: true,
    });
  });
  it('drops a Villager for each extra Werewolf (mockup: 3 Werewolves, 5 Villagers)', () => {
    expect(cardMixInfo(9, ['witch', 'thief'], 3)).toMatchObject({ suggested: 2, werewolves: 3, villagers: 5 });
  });
  it('stops + at 4 Werewolves for 9 players and − at 1', () => {
    expect(cardMixInfo(9, [], 4)).toMatchObject({ canAdd: false, canRemove: true, villagers: 4 });
    expect(cardMixInfo(9, [], 1)).toMatchObject({ canAdd: true, canRemove: false, villagers: 7 });
  });
  it('stops + when the specials would run out of Villagers', () => {
    expect(cardMixInfo(5, ['witch', 'hunter'], 2)).toMatchObject({ canAdd: false, villagers: 0 });
  });
  it('returns null for an unsupported count', () => {
    expect(cardMixInfo(4, [])).toBeNull();
    expect(cardMixInfo(19, [])).toBeNull();
  });
});

describe('clampWerewolves', () => {
  it('keeps a count the deck still allows', () => {
    expect(clampWerewolves(3, 9, ['witch'])).toBe(3);
  });
  it('lowers it when a new special would leave no Villager', () => {
    expect(clampWerewolves(2, 5, ['witch', 'hunter', 'cupid'])).toBe(1);
  });
  it('never goes below 1 or above the maximum', () => {
    expect(clampWerewolves(0, 9, [])).toBe(1);
    expect(clampWerewolves(9, 9, [])).toBe(4);
    expect(clampWerewolves(1, 5, ['witch', 'hunter', 'cupid', 'little-girl'])).toBe(1);
  });
});

describe('reviewDeck', () => {
  it('counts cards equal to players without the Thief', () => {
    const r = reviewDeck(8, ['witch']);
    expect(r.ok && r.total).toBe(8);
    expect(r.ok && r.summary).toBe('8 cards for 8 players');
  });
  it('adds 2 spare cards with the Thief', () => {
    const r = reviewDeck(5, ['witch', 'thief']);
    expect(r.ok && r.total).toBe(7);
    expect(r.ok && r.summary).toBe('7 cards: 5 players + 2 spare for the Thief');
  });
  it('counts the chosen Werewolves', () => {
    const r = reviewDeck(9, [], 4);
    expect(r.ok && r.rows.find((row) => row.role === 'werewolf')?.count).toBe(4);
    expect(r.ok && r.total).toBe(9);
  });
  it('explains an out-of-range Werewolf count', () => {
    const r = reviewDeck(9, [], 5);
    expect(!r.ok && r.message).toBe('9 players allow 1 to 4 Werewolves.');
    expect(deckErrorMessage('too-many-specials', 5, 2)).toBe('5 players allow at most 2 special roles. Remove some or add players.');
  });
  it('reports too many special roles', () => {
    const r = reviewDeck(5, ['witch', 'hunter', 'cupid', 'little-girl']);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toContain('at most 3 special roles');
  });
});

describe('startStatus', () => {
  it('blocks and says how many players are missing', () => {
    const s = startStatus(lobby({ players: 3, playerCount: 5 }));
    expect(s.enabled).toBe(false);
    expect(s.label).toBe('Start — 2 more players needed');
  });
  it('names who is not ready', () => {
    const next = step(lobby({ players: 5, ready: true }), { type: 'setReady', actorId: 'p03', ready: false });
    const s = startStatus(next);
    expect(s.enabled).toBe(false);
    expect(s.label).toBe('Start — waiting for Name p03');
    expect(s.ready).toBe(4);
  });
  it('asks the playing host for a name', () => {
    const s = startStatus(lobby({ players: 4, playerCount: 5, hostMode: 'playing' }));
    expect(s.enabled).toBe(false);
    expect(s.label).toBe('Start — add your name first');
  });
  it('says remove players when there are too many', () => {
    const s = startStatus(lobby({ players: 6, playerCount: 5 }));
    expect(s.label).toBe('Start — too many players: remove 1');
  });
  it('enables Start when everyone is ready', () => {
    const s = startStatus(lobby({ players: 5 }));
    expect(s).toMatchObject({ enabled: true, label: 'Start', joined: 5, ready: 5 });
  });
  it('counts a playing host with a name as ready', () => {
    const s = startStatus(lobby({ players: 4, playerCount: 5, hostMode: 'playing', hostJoins: true }));
    expect(s.enabled).toBe(true);
  });
});
