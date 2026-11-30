/**
 * Werewolf Companion rules core: public API.
 *
 * Plain TypeScript with no React, Next, Firebase, DOM, ambient randomness or
 * ambient clock. Randomness and time are injected (`ActionContext`), so the
 * module ports to C#/Unity almost line by line.
 */
export type * from './types';

export { applyAction, parseAction } from './reducer';
export { buildDeck, countRoles, deal, normalizeSpecialRoles, shuffle, werewolfRange } from './deck';
export {
  checkStartRule,
  countedPlayerIds,
  emptyNight,
  freshGameFields,
  freshThief,
  freshWitch,
  isRoomStatus,
  isThiefTurnOpen,
  newRoomState,
  thiefMustTake,
  ROOM_STATUSES,
  type GameFields,
} from './state';
export { normalizeName } from './names';
export { compareOrdinal, getOwn, hasOwn, isPlainObject, isSafeId, safeKeys } from './ids';
export {
  DEALT_ROLE_IDS,
  DEFAULT_PLAYER_COUNT,
  DEFAULT_SHERIFF_ON,
  MAX_PLAYERS,
  MIN_PLAYERS,
  MIN_WEREWOLVES,
  NAME_MAX_LENGTH,
  ROLE_IDS,
  ROLES,
  SPECIAL_ROLE_IDS,
  THIEF_EXTRA_VILLAGERS,
  getCardMix,
  getRole,
  isDealtRoleId,
  isRoleId,
  isSpecialRoleId,
  maxWerewolves,
  suggestedWerewolves,
} from './rules';
