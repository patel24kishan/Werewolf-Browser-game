/**
 * Pure helpers for the host setup screens: the card mix box, the review-deck
 * summary and the Start button's label. No React; the rules come from `@/game`.
 */
import {
  MAX_PLAYERS,
  MIN_PLAYERS,
  THIEF_EXTRA_VILLAGERS,
  buildDeck,
  checkStartRule,
  countRoles,
  getCardMix,
  getRole,
  werewolfRange,
  type DealtRoleId,
  type RoomState,
  type SpecialRoleId,
} from '@/game';

/** Clamps a player count into the supported range. */
export function clampCount(n: number): number {
  return Math.min(MAX_PLAYERS, Math.max(MIN_PLAYERS, Math.round(n)));
}

/** What the Card mix box shows for one draft deck. */
export interface CardMixInfo {
  /** The card-mix table's Werewolf count for this player count. */
  suggested: number;
  /** The chosen Werewolf count. */
  werewolves: number;
  /** Seers in the deck (always 1). */
  seer: number;
  /** Simple Villagers in the deck, including the Thief's 2 extras (never below 0). */
  villagers: number;
  /** False at the most Werewolves allowed (the + button is disabled). */
  canAdd: boolean;
  /** False at the fewest Werewolves allowed (the − button is disabled). */
  canRemove: boolean;
}

/**
 * The Card mix box for `playerCount` players, the chosen specials and `werewolves`
 * (default: the suggested count). Null for an unsupported player count.
 */
export function cardMixInfo(
  playerCount: number,
  specialRoles: readonly SpecialRoleId[],
  werewolves?: number,
): CardMixInfo | null {
  const mix = getCardMix(playerCount);
  const range = werewolfRange(playerCount, specialRoles.length);
  if (!mix || !range) return null;
  const wolves = werewolves ?? range.suggested;
  const extra = specialRoles.includes('thief') ? THIEF_EXTRA_VILLAGERS : 0;
  const base = playerCount - wolves - mix.seer - specialRoles.length;
  return {
    suggested: range.suggested,
    werewolves: wolves,
    seer: mix.seer,
    villagers: Math.max(0, base) + (base >= 0 ? extra : 0),
    canAdd: wolves < range.max,
    canRemove: wolves > range.min,
  };
}

/**
 * Keeps a chosen Werewolf count inside what the deck allows after the specials
 * change: lowered when the Villagers would run out, never below the minimum.
 */
export function clampWerewolves(werewolves: number, playerCount: number, specialRoles: readonly SpecialRoleId[]): number {
  const range = werewolfRange(playerCount, specialRoles.length);
  if (!range) return werewolves;
  return Math.max(range.min, Math.min(werewolves, range.max));
}

export interface ReviewRow {
  role: DealtRoleId;
  name: string;
  art: string;
  count: number;
}

export type Review = { ok: true; rows: ReviewRow[]; total: number; summary: string } | { ok: false; message: string };

/**
 * The cards the deck will hold, with counts and the "N cards for N players" line.
 * `werewolves` is the chosen count (default: the suggested one).
 */
export function reviewDeck(playerCount: number, specialRoles: readonly SpecialRoleId[], werewolves?: number): Review {
  const built = buildDeck(playerCount, specialRoles, werewolves);
  if (!built.ok)
    return {
      ok: false,
      message: deckErrorMessage(built.error.code, playerCount, werewolves),
    };
  const counts = countRoles(built.deck);
  const rows = (Object.keys(counts) as DealtRoleId[]).map((role) => ({
    role,
    name: getRole(role).name,
    art: getRole(role).art,
    count: counts[role] ?? 0,
  }));
  const total = built.deck.length;
  const summary = specialRoles.includes('thief')
    ? `${total} cards: ${playerCount} players + ${THIEF_EXTRA_VILLAGERS} spare for the Thief`
    : `${total} cards for ${playerCount} players`;
  return { ok: true, rows, total, summary };
}

/** Plain-words text for a `buildDeck` failure (`werewolves` defaults to the suggested count). */
export function deckErrorMessage(code: string, playerCount: number, werewolves?: number): string {
  if (code === 'too-many-specials') {
    const mix = getCardMix(playerCount);
    const max = mix ? Math.max(0, playerCount - (werewolves ?? mix.werewolves) - mix.seer) : 0;
    return `${playerCount} players allow at most ${max} special roles. Remove some or add players.`;
  }
  if (code === 'invalid-werewolf-count') {
    const range = werewolfRange(playerCount);
    return range
      ? `${playerCount} players allow ${range.min} to ${range.max} Werewolves.`
      : 'That number of Werewolves does not work.';
  }
  if (code === 'invalid-player-count') return `Choose ${MIN_PLAYERS} to ${MAX_PLAYERS} players.`;
  return 'That deck does not work. Change the roles and try again.';
}

export interface StartStatus {
  enabled: boolean;
  /** The button label, which also says why Start is blocked. */
  label: string;
  joined: number;
  required: number;
  ready: number;
}

function nameList(names: string[]): string {
  if (names.length <= 2) return names.join(' and ');
  return `${names.length} players`;
}

/** What the Start button says and whether it may be pressed (from `checkStartRule`). */
export function startStatus(state: RoomState): StartStatus {
  const check = checkStartRule(state);
  // A playing host counts as ready (pressing Start is their ready).
  const ready = Math.max(0, check.joined - check.notReady.length - (check.hostNeedsName ? 1 : 0));
  const base = { joined: check.joined, required: check.required, ready };
  if (check.ok) return { ...base, enabled: true, label: 'Start' };
  if (check.hostNeedsName) return { ...base, enabled: false, label: 'Start — add your name first' };
  if (check.joined > check.required) {
    return {
      ...base,
      enabled: false,
      label: `Start — too many players: remove ${check.joined - check.required}`,
    };
  }
  if (check.joined < check.required) {
    const n = check.required - check.joined;
    return {
      ...base,
      enabled: false,
      label: `Start — ${n} more ${n === 1 ? 'player' : 'players'} needed`,
    };
  }
  const names = check.notReady.map((id) => (Object.hasOwn(state.players, id) ? state.players[id].name : 'someone')).sort((a, b) => a.localeCompare(b));
  return {
    ...base,
    enabled: false,
    label: `Start — waiting for ${nameList(names)}`,
  };
}
