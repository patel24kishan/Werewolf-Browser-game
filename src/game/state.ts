/**
 * Creating a room state and the start rule.
 * Source: `design/companion-flow.md` ("Start rule") and `plan.md` feature 2.
 */
import { fail } from './errors';
import { compareOrdinal, getOwnRecord, hasOwn, isSafeId, safeKeys } from './ids';
import { DEFAULT_PLAYER_COUNT, DEFAULT_SHERIFF_ON, suggestedWerewolves } from './rules';
import type { DealtRoleId, NightState, PlayerId, RoomState, RoomStatus, StartCheck, StateResult, ThiefState, WitchState } from './types';

/** Every room status, in game order. */
export const ROOM_STATUSES: readonly RoomStatus[] = ['lobby', 'dealt', 'night', 'day', 'over'];

/** True when `value` is one of `ROOM_STATUSES`. */
export function isRoomStatus(value: unknown): value is RoomStatus {
  return (ROOM_STATUSES as readonly unknown[]).includes(value);
}

/** A fresh, unlocked night with no kills. */
export function emptyNight(): NightState {
  return { killed: {}, locked: false };
}

/** The Witch's potions at the start of a game: both unused. */
export function freshWitch(): WitchState {
  return { healUsed: false, poisonUsed: false };
}

/** The Thief's turn at the start of a game: not taken yet, nobody swapped. */
export function freshThief(): ThiefState {
  return { done: false, by: null };
}

/**
 * True while `id` may take the Thief's first-night turn (bugfix B3): the room
 * is in a night, the turn is not over (`thief.done` is set by the Thief's
 * choice and by the host's first reveal) and `id` holds the Thief card. The
 * database rules check the same three things (`database.rules.json`).
 */
export function isThiefTurnOpen(state: RoomState, id: PlayerId): boolean {
  if (state.meta.status !== 'night' || state.thief.done) return false;
  const card = getOwnRecord(state.cards, id);
  return card !== undefined && card.role === 'thief';
}

/** True when both spare cards are Werewolves: the Thief must take one (no "keep"). */
export function thiefMustTake(spares: readonly DealtRoleId[]): boolean {
  return spares.length === 2 && spares[0] === 'werewolf' && spares[1] === 'werewolf';
}

/** The sections one game uses, all empty: what a new room starts with, and what `deal` and `chooseNextHost` reset. */
export type GameFields = Pick<RoomState, 'cards' | 'spares' | 'sheriff' | 'night' | 'events' | 'witch' | 'thief' | 'reveal' | 'deal'>;

/** A fresh set of `GameFields`: no cards, spares, Sheriff, kills, events, potions used, Thief turn, reveal or deal. */
export function freshGameFields(): GameFields {
  return {
    cards: {},
    spares: [],
    sheriff: null,
    night: emptyNight(),
    events: {},
    witch: freshWitch(),
    thief: freshThief(),
    reveal: null,
    deal: null,
  };
}

/**
 * The state of a newly created room: status `lobby`, host moderating, the
 * default Sheriff switch and player count from `data/rules.json`, the suggested
 * Werewolf count for it, no special roles, nobody joined. `createdAt` is supplied by the caller (ms since the epoch). The host is not a player record; a host who will
 * play joins like anyone else so they have a name.
 */
export function newRoomState(hostId: PlayerId, createdAt: number): StateResult {
  if (!isSafeId(hostId)) return fail('invalid-id', 'hostId must be a safe id.');
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    return fail('invalid-context', 'createdAt must be a finite number.');
  }
  return {
    ok: true,
    state: {
      meta: { hostId, hostMode: 'moderating', status: 'lobby', sheriffOn: DEFAULT_SHERIFF_ON, createdAt },
      deck: { playerCount: DEFAULT_PLAYER_COUNT, specialRoles: [], werewolves: suggestedWerewolves(DEFAULT_PLAYER_COUNT) },
      players: {},
      ...freshGameFields(),
    },
  };
}

/**
 * The ids that count toward the deal, sorted ordinally:
 * every player record except the host's, plus the host when the host is playing.
 * A moderating host is never counted, even if they have a player record.
 * A playing host is always counted (treated as present, whether or not they
 * have a record yet — `checkStartRule` then reports `hostNeedsName`).
 */
export function countedPlayerIds(state: RoomState): PlayerId[] {
  const hostId = state.meta.hostId;
  const ids = safeKeys(state.players).filter((id) => id !== hostId);
  if (state.meta.hostMode === 'playing') ids.push(hostId);
  return ids.sort(compareOrdinal);
}

/**
 * The start rule: the host may deal only when the number of counted players
 * equals `deck.playerCount` and every counted player is Ready.
 *
 * - A moderating host is not counted.
 * - A playing host is counted and does not need to tap Ready (pressing Start is
 *   their ready), but must have a player record so they have a name.
 * - `connected` is not checked: a phone that briefly dropped still counts.
 */
export function checkStartRule(state: RoomState): StartCheck {
  const hostId = state.meta.hostId;
  const counted = countedPlayerIds(state);
  const notReady = counted.filter((id) => {
    if (id === hostId) return false;
    const record = getOwnRecord(state.players, id);
    return record === undefined || record.ready !== true;
  });
  const hostNeedsName = state.meta.hostMode === 'playing' && !hasOwn(state.players, hostId);
  const required = state.deck.playerCount;
  return {
    ok: counted.length === required && notReady.length === 0 && !hostNeedsName,
    required,
    joined: counted.length,
    notReady,
    hostNeedsName,
  };
}
