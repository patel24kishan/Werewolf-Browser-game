/**
 * Types for the Werewolf Companion rules core.
 *
 * The room state mirrors the database layout in
 * `design/companion-architecture.md` ("Data layout"), one field per path under
 * `/rooms/{code}/`. Plain data only, so it ports to C# records/dictionaries.
 */

// ---------------------------------------------------------------------------
// Roles and rules data
// ---------------------------------------------------------------------------

/** Every role id that appears in `data/roles.json`. */
export type RoleId =
  | 'werewolf'
  | 'villager'
  | 'seer'
  | 'witch'
  | 'hunter'
  | 'cupid'
  | 'little-girl'
  | 'thief'
  | 'sheriff';

/** Roles that can be in the deck. The Sheriff is a title won by election, never dealt. */
export type DealtRoleId = Exclude<RoleId, 'sheriff'>;

/** Optional roles the host can add; each replaces one Simple Villager. */
export type SpecialRoleId = 'witch' | 'hunter' | 'cupid' | 'little-girl' | 'thief';

/** Which side a role starts on. `none` is used only by the Sheriff title. */
export type Team = 'village' | 'wolves' | 'none';

/** One entry of `data/roles.json`. */
export interface RoleInfo {
  /** Display name, e.g. "Little Girl". */
  readonly name: string;
  /** One plain sentence describing the power. */
  readonly power: string;
  /** Art file name, served from `/cards/` (e.g. "seer.svg"). */
  readonly art: string;
  /** Starting side. */
  readonly team: Team;
  /** True if the card can be dealt. False only for the Sheriff. */
  readonly dealt: boolean;
  /** True for optional roles that replace a Simple Villager. */
  readonly special: boolean;
}

/** One row of `data/card-mix.json`: the base deck for a player count. */
export interface CardMixRow {
  readonly werewolves: number;
  readonly seer: number;
  readonly villagers: number;
}

// ---------------------------------------------------------------------------
// Room state (mirrors /rooms/{code}/...)
// ---------------------------------------------------------------------------

/** A guest id (Firebase Anonymous Auth uid). Must pass `isSafeId`. */
export type PlayerId = string;

/** Whether the host runs the dashboard (`moderating`) or is dealt a card (`playing`). */
export type HostMode = 'moderating' | 'playing';

/** Room lifecycle: lobby → dealt → night ⇄ day → over → lobby. */
export type RoomStatus = 'lobby' | 'dealt' | 'night' | 'day' | 'over';

/** `/rooms/{code}/meta` */
export interface RoomMeta {
  readonly hostId: PlayerId;
  readonly hostMode: HostMode;
  readonly status: RoomStatus;
  readonly sheriffOn: boolean;
  /** Milliseconds since the epoch, supplied by the caller (never read from a clock here). */
  readonly createdAt: number;
}

/**
 * `/rooms/{code}/deck`: the host's deck configuration. The architecture doc shows
 * the deck as role counts; those counts are derived with
 * `countRoles(buildDeck(...).deck)` so only the choice itself is stored.
 */
export interface DeckConfig {
  readonly playerCount: number;
  /** Chosen special roles, each at most once, kept in canonical order. */
  readonly specialRoles: readonly SpecialRoleId[];
  /**
   * How many Werewolves the host chose (see `werewolfRange`). The reducer and the
   * parser always fill it in; when it is absent (a hand-built state) it means the
   * suggested count for `playerCount` from `data/card-mix.json`.
   */
  readonly werewolves?: number;
}

/** `/rooms/{code}/players/{id}` */
export interface PlayerRecord {
  readonly name: string;
  readonly ready: boolean;
  readonly connected: boolean;
  readonly alive: boolean;
}

/** `/rooms/{code}/cards/{id}` (private: that player and the host). */
export interface CardRecord {
  readonly role: DealtRoleId;
}

/** `/rooms/{code}/night` */
export interface NightState {
  /** Set of players marked killed this night: `{ [id]: true }`. */
  readonly killed: Readonly<Record<PlayerId, true>>;
  /** True once the host has confirmed the kills. */
  readonly locked: boolean;
}

/**
 * `/rooms/{code}/witch`: whether the Witch has spent each potion this game.
 * Host-only read and write (secret game information, never sent to players).
 */
export interface WitchState {
  readonly healUsed: boolean;
  readonly poisonUsed: boolean;
}

/** One of the Witch's two potions. */
export type Potion = 'heal' | 'poison';

/**
 * `/rooms/{code}/thief`: the Thief's first-night turn (bugfix B3). Read by the
 * host and by the player who holds the Thief card; written by the host or, for
 * its own turn only, by the Thief (see `database.rules.json`).
 *
 * The turn is open while the room is in its first night (`status === 'night'`
 * and `done` is false). It closes when the Thief chooses (takes a spare or
 * keeps the Thief card) or when the host reveals the first night.
 */
export interface ThiefState {
  /** True once the Thief's turn is over (they chose, or the first night was revealed). */
  readonly done: boolean;
  /**
   * Who took a spare card (so the host's dashboard can say "swapped from the
   * Thief"). Null when nobody swapped. Never says which spare was given up.
   */
  readonly by: PlayerId | null;
}

/** The Thief's choice: take spare 0 or 1, or keep the Thief card. */
export type ThiefPick = 0 | 1 | 'keep';

/** `/rooms/{code}/events/{id}`: the victim's phone listens here. */
export interface AttackEvent {
  readonly killedAt: number;
}

/**
 * `/rooms/{code}/reveal` (bugfix A1): the last dawn reveal, read by everyone in
 * the room so every phone runs the same 3-2-1 countdown and then names who
 * died. Ids and a time only, never a role: the names come from `players`.
 */
export interface RevealRecord {
  /**
   * When the host revealed, in ms since the epoch. The reducer fills in
   * `ctx.now()`; the room service stores the server's clock instead
   * (`SERVER_TIMESTAMP`), so every phone counts from the same instant.
   */
  readonly at: number;
  /** Who died at this reveal, in ordinal order. Empty when nobody did. */
  readonly victims: readonly PlayerId[];
}

/**
 * `/rooms/{code}/deal` (bugfix A2): when the cards of this game were dealt,
 * read by everyone in the room so every phone runs the same 3-2-1 countdown
 * before its card arrives. A time only: nothing about who got which card.
 */
export interface DealRecord {
  /**
   * When the host dealt, in ms since the epoch. The reducer fills in
   * `ctx.now()`; the room service stores the server's clock instead
   * (`SERVER_TIMESTAMP`), so every phone counts from the same instant.
   */
  readonly at: number;
}

/** The whole room, one field per database path. */
export interface RoomState {
  readonly meta: RoomMeta;
  readonly deck: DeckConfig;
  readonly players: Readonly<Record<PlayerId, PlayerRecord>>;
  readonly cards: Readonly<Record<PlayerId, CardRecord>>;
  /**
   * ADDITION to the documented layout: `/rooms/{code}/spares`, the two leftover
   * cards when the Thief is in play (empty otherwise). Host-only write; the host
   * reads it, and so does the Thief while its first-night turn is open (B3).
   */
  readonly spares: readonly DealtRoleId[];
  /** `/rooms/{code}/sheriff`: the Sheriff's id, or null when there is none. */
  readonly sheriff: PlayerId | null;
  readonly night: NightState;
  readonly events: Readonly<Record<PlayerId, AttackEvent>>;
  /**
   * ADDITION to the documented layout: `/rooms/{code}/witch`, the host's potion
   * tracker. Host-only read and write, like `night`.
   */
  readonly witch: WitchState;
  /** ADDITION (bugfix B3): `/rooms/{code}/thief`, the Thief's first-night turn. */
  readonly thief: ThiefState;
  /**
   * ADDITION (bugfix A1): `/rooms/{code}/reveal`, the last reveal of this game
   * (null before the first one). Host-only write; everyone in the room reads it.
   */
  readonly reveal: RevealRecord | null;
  /**
   * ADDITION (bugfix A2): `/rooms/{code}/deal`, this game's deal (null in the
   * lobby). Host-only write; everyone in the room reads it.
   */
  readonly deal: DealRecord | null;
}

// ---------------------------------------------------------------------------
// Errors and results
// ---------------------------------------------------------------------------

/** Machine-readable reason a call or action was rejected. */
export type GameErrorCode =
  | 'invalid-action'
  | 'unknown-action'
  | 'invalid-id'
  | 'invalid-state'
  | 'invalid-context'
  | 'not-host'
  | 'wrong-status'
  | 'invalid-name'
  | 'name-taken'
  | 'already-joined'
  | 'unknown-player'
  | 'room-full'
  | 'not-in-game'
  | 'player-dead'
  | 'sheriff-off'
  | 'night-locked'
  | 'night-not-locked'
  | 'no-witch'
  | 'not-thief'
  | 'thief-turn-over'
  | 'no-spares'
  | 'must-take'
  | 'start-rule-failed'
  | 'invalid-player-count'
  | 'invalid-role'
  | 'duplicate-role'
  | 'too-many-specials'
  | 'invalid-werewolf-count'
  | 'deck-size-mismatch'
  | 'duplicate-player';

/** A rejected call. Never thrown; always returned. */
export interface GameError {
  readonly code: GameErrorCode;
  readonly message: string;
}

/** A failed result. */
export interface Failure {
  readonly ok: false;
  readonly error: GameError;
}

/** The Werewolf counts the host may choose for one deck (see `werewolfRange`). */
export interface WerewolfRange {
  /** Fewest allowed (`data/rules.json` `minWerewolves`). */
  readonly min: number;
  /**
   * Most allowed: fewer Werewolves than everyone else, and room left for the Seer
   * and the special roles. Below `min` when there are too many special roles.
   */
  readonly max: number;
  /** The card-mix table's count for this player count. */
  readonly suggested: number;
}

/** Result of `buildDeck`. */
export type BuildDeckResult = { readonly ok: true; readonly deck: DealtRoleId[] } | Failure;

/** Result of `deal`. */
export type DealResult =
  | {
      readonly ok: true;
      /** One card per player id. */
      readonly cards: Record<PlayerId, DealtRoleId>;
      /** The two leftover cards when the Thief is in the deck, else empty. */
      readonly spares: DealtRoleId[];
    }
  | Failure;

/** Result of `applyAction` and `newRoomState`. */
export type StateResult = { readonly ok: true; readonly state: RoomState } | Failure;

/** Result of `normalizeName`. */
export type NameResult = { readonly ok: true; readonly name: string } | Failure;

/** Outcome of the start rule (see `checkStartRule`). */
export interface StartCheck {
  /** True when the host may deal. */
  readonly ok: boolean;
  /** The chosen player count (`deck.playerCount`). */
  readonly required: number;
  /** How many players currently count toward the deal. */
  readonly joined: number;
  /** Counted players (never the host) who have not tapped Ready, sorted. */
  readonly notReady: readonly PlayerId[];
  /** True when the host is playing but has no player record (no name) yet. */
  readonly hostNeedsName: boolean;
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Injected sources of randomness and time. */
export interface ActionContext {
  /** Returns a number in [0, 1). Used by `deal`. */
  readonly rng: () => number;
  /** Returns the current time in ms since the epoch. Used by `deal` and `reveal`. */
  readonly now: () => number;
}

interface ActionBase {
  /** The guest id of whoever sent the action. */
  readonly actorId: PlayerId;
}

/** Add the actor to the lobby with a name. */
export interface JoinAction extends ActionBase { readonly type: 'join'; readonly name: string }
/** Change the actor's own name (lobby only). */
export interface SetNameAction extends ActionBase { readonly type: 'setName'; readonly name: string }
/** Set the actor's own Ready tick (lobby only). */
export interface SetReadyAction extends ActionBase { readonly type: 'setReady'; readonly ready: boolean }
/** Set the actor's own connected flag (any status). Addition: lets presence go through the reducer. */
export interface SetConnectedAction extends ActionBase {
  readonly type: 'setConnected';
  readonly connected: boolean;
}
/** Host removes a player record from the lobby. */
export interface RemovePlayerAction extends ActionBase {
  readonly type: 'removePlayer';
  readonly playerId: PlayerId;
}
/** Host switches between moderating and playing (lobby only). */
export interface SetHostModeAction extends ActionBase {
  readonly type: 'setHostMode';
  readonly hostMode: HostMode;
}
/** Host chooses player count, special roles, the Werewolf count and the Sheriff switch (lobby only). */
export interface ConfigureDeckAction extends ActionBase {
  readonly type: 'configureDeck';
  readonly playerCount: number;
  readonly specialRoles: readonly SpecialRoleId[];
  readonly sheriffOn: boolean;
  /** Werewolves in the deck; omitted means the suggested count for `playerCount`. */
  readonly werewolves?: number;
}
/** Host shuffles and deals (lobby only, start rule must pass). */
export interface DealAction extends ActionBase { readonly type: 'deal' }
/** Host gives the Sheriff title to a living player (also used for succession). */
export interface AssignSheriffAction extends ActionBase {
  readonly type: 'assignSheriff';
  readonly playerId: PlayerId;
}
/** Host skips the Sheriff election (clears the title). */
export interface SkipSheriffAction extends ActionBase { readonly type: 'skipSheriff' }
/** Host starts a fresh, unlocked night. */
export interface StartNightAction extends ActionBase { readonly type: 'startNight' }
/** Host toggles a living player's Killed mark during an unlocked night. */
export interface ToggleKilledAction extends ActionBase {
  readonly type: 'toggleKilled';
  readonly playerId: PlayerId;
}
/** Host locks in the night's kills (the Confirm screen). */
export interface ConfirmKillsAction extends ActionBase { readonly type: 'confirmKills' }
/** Host unlocks the night again (Undo on the Confirm screen). */
export interface UndoConfirmAction extends ActionBase { readonly type: 'undoConfirm' }
/** Host reveals a locked night: victims die, events and the shared reveal record are written, status → day. */
export interface RevealAction extends ActionBase { readonly type: 'reveal' }
/** Host marks one of the Witch's potions as used (or back to available, to undo a mis-tap). */
export interface SetPotionUsedAction extends ActionBase {
  readonly type: 'setPotionUsed';
  readonly potion: Potion;
  readonly used: boolean;
}
/**
 * The Thief's first-night choice (bugfix B3), sent from the Thief's own phone:
 * take spare 0 or 1 (the Thief card leaves the game unseen), or keep the Thief
 * card. Only the player holding the Thief card may send it, during the first
 * night, once; "keep" is refused when both spares are Werewolves.
 */
export interface ThiefSwapAction extends ActionBase {
  readonly type: 'thiefSwap';
  readonly pick: ThiefPick;
}
/** Host ends the game. */
export interface EndGameAction extends ActionBase { readonly type: 'endGame' }
/** Host picks who hosts the next game (or keeps hosting) and returns to the lobby. */
export interface ChooseNextHostAction extends ActionBase {
  readonly type: 'chooseNextHost';
  readonly newHostId: PlayerId;
}

/** Every action the reducer accepts. */
export type Action =
  | JoinAction
  | SetNameAction
  | SetReadyAction
  | SetConnectedAction
  | RemovePlayerAction
  | SetHostModeAction
  | ConfigureDeckAction
  | DealAction
  | AssignSheriffAction
  | SkipSheriffAction
  | StartNightAction
  | ToggleKilledAction
  | ConfirmKillsAction
  | UndoConfirmAction
  | RevealAction
  | SetPotionUsedAction
  | ThiefSwapAction
  | EndGameAction
  | ChooseNextHostAction;

/** The `type` tag of an action. */
export type ActionType = Action['type'];
