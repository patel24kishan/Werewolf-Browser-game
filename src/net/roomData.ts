/**
 * Mapping between `RoomState` (the rules core's view of a room) and the database
 * layout under `rooms/{code}/`.
 *
 * - `parse*` / `buildRoomState`: turn untrusted backend data into a `RoomState`.
 *   They never throw, read only own properties, keep only safe-id keys and known
 *   fields, and fall back to defaults for anything malformed.
 * - `diffRoomState`: the minimal multi-path update that turns one state into
 *   another (only changed paths; deletions as `null`). Paths never overlap, so
 *   the result is a valid single `RoomBackend.update`.
 */
import {
  DEFAULT_PLAYER_COUNT,
  DEFAULT_SHERIFF_ON,
  MIN_WEREWOLVES,
  compareOrdinal,
  emptyNight,
  freshThief,
  freshWitch,
  getCardMix,
  getOwn,
  hasOwn,
  isDealtRoleId,
  isPlainObject,
  isRoomStatus,
  isSafeId,
  isSpecialRoleId,
  maxWerewolves,
  normalizeName,
  normalizeSpecialRoles,
  safeKeys,
  type AttackEvent,
  type CardRecord,
  type DealRecord,
  type DealtRoleId,
  type DeckConfig,
  type NightState,
  type PlayerId,
  type PlayerRecord,
  type RoomMeta,
  type RoomState,
  type RevealRecord,
  type RoomStatus,
  type SpecialRoleId,
  type ThiefState,
  type WitchState,
} from '@/game';
import {
  MAX_REVEAL_VICTIMS,
  META_FIELDS,
  META_HOST_ONLINE_FIELD,
  PLAYER_FIELDS,
  metaFieldPath,
  nightKilledPath,
  nightLockedPath,
  playerEntryPath,
  playerFieldPath,
  sectionPath,
  thiefFieldPath,
} from './paths';
import { SERVER_TIMESTAMP } from './tree';

function asObject(value: unknown): Record<string, unknown> | null {
  return isPlainObject(value) ? value : null;
}

/** Own, safe-id keys of `value` in ordinal order (none for non-objects). */
function safeOwnKeys(value: unknown): string[] {
  const obj = asObject(value);
  return obj ? safeKeys(obj) : [];
}

const own = getOwn<unknown>;

/**
 * Items of a stored list. Accepts an array, or the `{ "0": …, "1": … }` object
 * Firebase may return for an array; anything else is an empty list.
 */
function listItems(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.slice();
  const obj = asObject(value);
  if (!obj) return [];
  return Object.keys(obj)
    .filter((k) => /^(0|[1-9][0-9]{0,3})$/.test(k))
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => obj[k]);
}

// ---------------------------------------------------------------------------
// Parsing (backend → RoomState)
// ---------------------------------------------------------------------------

/**
 * `meta`, or null when missing or unusable (no valid hostId or status). Other
 * stored fields (such as the `lastActive` stamp or the `hostOnline` flag, see
 * `parseHostOnline`) are ignored, never rejected.
 */
export function parseMeta(raw: unknown): RoomMeta | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const hostId = own(obj, 'hostId');
  const status = own(obj, 'status');
  if (!isSafeId(hostId) || !isRoomStatus(status)) return null;
  const sheriffOn = own(obj, 'sheriffOn');
  const createdAt = own(obj, 'createdAt');
  return {
    hostId,
    status: status as RoomStatus,
    sheriffOn: typeof sheriffOn === 'boolean' ? sheriffOn : DEFAULT_SHERIFF_ON,
    createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : 0,
  };
}

/**
 * The host presence flag `meta/hostOnline`: the stored boolean, or null when
 * `meta` has none (a room from before the flag) or holds anything else. Kept
 * out of `RoomMeta`, like the `lastActive` stamp. Never throws.
 */
export function parseHostOnline(rawMeta: unknown): boolean | null {
  try {
    const obj = asObject(rawMeta);
    const value = obj ? own(obj, META_HOST_ONLINE_FIELD) : undefined;
    return typeof value === 'boolean' ? value : null;
  } catch {
    return null; // e.g. a throwing getter on hostile input
  }
}

/**
 * `deck`; an unsupported player count falls back to the default, unknown roles are
 * dropped. A missing or out-of-range Werewolf count (e.g. a room stored before the
 * host could choose it) reads as the suggested count for the player count.
 */
export function parseDeck(raw: unknown): DeckConfig {
  const obj = asObject(raw);
  const count = obj ? own(obj, 'playerCount') : undefined;
  const playerCount = typeof count === 'number' && getCardMix(count) !== undefined ? count : DEFAULT_PLAYER_COUNT;
  const chosen: SpecialRoleId[] = [];
  for (const item of listItems(obj ? own(obj, 'specialRoles') : undefined)) {
    if (isSpecialRoleId(item) && !chosen.includes(item)) chosen.push(item);
  }
  const specials = normalizeSpecialRoles(chosen);
  const wolves = obj ? own(obj, 'werewolves') : undefined;
  const werewolves =
    typeof wolves === 'number' && Number.isInteger(wolves) && wolves >= MIN_WEREWOLVES && wolves <= maxWerewolves(playerCount)
      ? wolves
      : getCardMix(playerCount)!.werewolves;
  return { playerCount, specialRoles: specials.ok ? specials.roles : [], werewolves };
}

/** One `players/{id}` record, or null when it has no valid name. A `lastSeen` stamp (or any other extra field) is ignored. */
export function parsePlayer(raw: unknown): PlayerRecord | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const name = normalizeName(own(obj, 'name'));
  if (!name.ok) return null;
  const ready = own(obj, 'ready');
  const connected = own(obj, 'connected');
  const alive = own(obj, 'alive');
  return {
    name: name.name,
    ready: ready === true,
    connected: connected === true,
    alive: typeof alive === 'boolean' ? alive : true,
  };
}

/** `players`: records with a safe id and a valid name. */
export function parsePlayers(raw: unknown): Record<PlayerId, PlayerRecord> {
  const out: Record<PlayerId, PlayerRecord> = {};
  const obj = asObject(raw);
  for (const id of safeOwnKeys(raw)) {
    const record = parsePlayer(obj![id]);
    if (record) out[id] = record;
  }
  return out;
}

/** One `cards/{id}`, or null unless it is `{ role: <dealt role> }`. */
export function parseCard(raw: unknown): CardRecord | null {
  const obj = asObject(raw);
  const role = obj ? own(obj, 'role') : undefined;
  return isDealtRoleId(role) ? { role } : null;
}

/** `cards`: entries with a safe id and a dealt role. */
export function parseCards(raw: unknown): Record<PlayerId, CardRecord> {
  const out: Record<PlayerId, CardRecord> = {};
  const obj = asObject(raw);
  for (const id of safeOwnKeys(raw)) {
    const card = parseCard(obj![id]);
    if (card) out[id] = card;
  }
  return out;
}

/** `spares`: the dealt roles in the list, in order. */
export function parseSpares(raw: unknown): DealtRoleId[] {
  return listItems(raw).filter(isDealtRoleId);
}

/** `sheriff`: a safe id or null. */
export function parseSheriff(raw: unknown): PlayerId | null {
  return isSafeId(raw) ? raw : null;
}

/** `night`: killed ids (value `true`, safe keys) and the locked flag. */
export function parseNight(raw: unknown): NightState {
  const obj = asObject(raw);
  if (!obj) return emptyNight();
  const killedRaw = own(obj, 'killed');
  const killedObj = asObject(killedRaw);
  const killed: Record<PlayerId, true> = {};
  for (const id of safeOwnKeys(killedRaw)) if (killedObj![id] === true) killed[id] = true;
  return { killed, locked: own(obj, 'locked') === true };
}

/** `witch`: each potion is used only when stored as exactly `true`; anything else reads as unused. */
export function parseWitch(raw: unknown): WitchState {
  const obj = asObject(raw);
  if (!obj) return freshWitch();
  return { healUsed: own(obj, 'healUsed') === true, poisonUsed: own(obj, 'poisonUsed') === true };
}

/** `thief`: the turn is open (called by the host) and over only when `open` / `done` are exactly `true`; `by` is a safe id or null. */
export function parseThief(raw: unknown): ThiefState {
  const obj = asObject(raw);
  if (!obj) return freshThief();
  const by = own(obj, 'by');
  return { open: own(obj, 'open') === true, done: own(obj, 'done') === true, by: isSafeId(by) ? by : null };
}

/** One `events/{id}`, or null unless it has a finite `killedAt`. `cause` is kept only when exactly `'vote'` (#7). */
export function parseEvent(raw: unknown): AttackEvent | null {
  const obj = asObject(raw);
  const killedAt = obj ? own(obj, 'killedAt') : undefined;
  if (typeof killedAt !== 'number' || !Number.isFinite(killedAt)) return null;
  return own(obj!, 'cause') === 'vote' ? { killedAt, cause: 'vote' } : { killedAt };
}

/** One `events/{id}` as stored: `{ killedAt }`, plus `cause: 'vote'` for a day vote (#7). */
export function encodeEvent(event: AttackEvent): Record<string, unknown> {
  return event.cause === 'vote' ? { killedAt: event.killedAt, cause: 'vote' } : { killedAt: event.killedAt };
}

/** `events`: entries with a safe id and a valid event. */
export function parseEvents(raw: unknown): Record<PlayerId, AttackEvent> {
  const out: Record<PlayerId, AttackEvent> = {};
  const obj = asObject(raw);
  for (const id of safeOwnKeys(raw)) {
    const event = parseEvent(obj![id]);
    if (event) out[id] = event;
  }
  return out;
}

/**
 * `reveal` (bugfix A1), or null unless it has a finite `at`. The victims are
 * the safe ids in the stored list, without repeats, in ordinal order, at most
 * `MAX_REVEAL_VICTIMS`; a missing list (nobody died: Firebase does not store
 * an empty array) reads as empty. Any other stored field is ignored.
 */
export function parseReveal(raw: unknown): RevealRecord | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const at = own(obj, 'at');
  if (typeof at !== 'number' || !Number.isFinite(at)) return null;
  const victims: PlayerId[] = [];
  for (const item of listItems(own(obj, 'victims'))) {
    if (victims.length >= MAX_REVEAL_VICTIMS) break;
    if (isSafeId(item) && !victims.includes(item)) victims.push(item);
  }
  return { at, victims: victims.sort(compareOrdinal) };
}

/**
 * `deal` (bugfix A2), or null unless it has a finite `at`. Any other stored
 * field is ignored.
 */
export function parseDeal(raw: unknown): DealRecord | null {
  const obj = asObject(raw);
  if (!obj) return null;
  const at = own(obj, 'at');
  return typeof at === 'number' && Number.isFinite(at) ? { at } : null;
}

/**
 * Raw section values as read from the backend (any of them may be missing or
 * malformed). A player's client fills `cards`/`events` with only its own entry.
 */
export interface RawRoom {
  readonly meta?: unknown;
  readonly deck?: unknown;
  readonly players?: unknown;
  readonly cards?: unknown;
  readonly spares?: unknown;
  readonly sheriff?: unknown;
  readonly night?: unknown;
  readonly events?: unknown;
  readonly witch?: unknown;
  readonly thief?: unknown;
  readonly reveal?: unknown;
  readonly deal?: unknown;
}

/** Builds a `RoomState` from raw data, or null when `meta` is missing or unusable. Never throws. */
export function buildRoomState(raw: RawRoom): RoomState | null {
  try {
    const meta = parseMeta(raw.meta);
    if (!meta) return null;
    return {
      meta,
      deck: parseDeck(raw.deck),
      players: parsePlayers(raw.players),
      cards: parseCards(raw.cards),
      spares: parseSpares(raw.spares),
      sheriff: parseSheriff(raw.sheriff),
      night: parseNight(raw.night),
      events: parseEvents(raw.events),
      witch: parseWitch(raw.witch),
      thief: parseThief(raw.thief),
      reveal: parseReveal(raw.reveal),
      deal: parseDeal(raw.deal),
    };
  } catch {
    return null; // e.g. a throwing getter on hostile input
  }
}

// ---------------------------------------------------------------------------
// Encoding and diffing (RoomState → backend writes)
// ---------------------------------------------------------------------------

/**
 * The stored form of `meta` (the game fields only). Used only to create a
 * room; later changes go out field by field (`diffRoomState`), so the
 * `meta/lastActive` activity stamp is never overwritten or dropped.
 */
export function encodeMeta(meta: RoomMeta): Record<string, unknown> {
  return {
    hostId: meta.hostId,
    status: meta.status,
    sheriffOn: meta.sheriffOn,
    createdAt: meta.createdAt,
  };
}

/** The stored form of `deck`. */
export function encodeDeck(deck: DeckConfig): Record<string, unknown> {
  const stored: Record<string, unknown> = { playerCount: deck.playerCount, specialRoles: [...deck.specialRoles] };
  if (deck.werewolves !== undefined) stored.werewolves = deck.werewolves;
  return stored;
}

/** The stored form of `witch`: null (no node) while both potions are unused. */
export function encodeWitch(witch: WitchState): Record<string, unknown> | null {
  return witch.healUsed || witch.poisonUsed ? { healUsed: witch.healUsed, poisonUsed: witch.poisonUsed } : null;
}

/**
 * The stored form of `reveal` (bugfix A1). `at` is always `SERVER_TIMESTAMP`:
 * the database fills in its own clock, so every phone counts down from the
 * same instant whatever the host phone's clock says (`record.at`, the
 * reducer's `ctx.now()`, is only the host's local estimate). An empty victim
 * list is left out, as Firebase would drop it anyway.
 */
export function encodeReveal(record: RevealRecord): Record<string, unknown> {
  const stored: Record<string, unknown> = { at: SERVER_TIMESTAMP };
  if (record.victims.length > 0) stored.victims = [...record.victims];
  return stored;
}

function sameReveal(a: RevealRecord | null, b: RevealRecord | null): boolean {
  if (a === null || b === null) return a === b;
  return a.at === b.at && sameList(a.victims, b.victims);
}

/**
 * The stored form of any `deal` record (bugfix A2): only the time, always
 * `SERVER_TIMESTAMP`. Like the reveal record, the database fills in its own
 * clock, the one every phone estimates; `state.deal.at` (the reducer's
 * `ctx.now()`) is only the host phone's guess, so it is never stored.
 */
export function encodeDeal(): Record<string, unknown> {
  return { at: SERVER_TIMESTAMP };
}

/** The stored form of `players/{id}`. */
export function encodePlayer(p: PlayerRecord): Record<string, unknown> {
  return { name: p.name, ready: p.ready, connected: p.connected, alive: p.alive };
}

function unionKeys(a: object, b: object): string[] {
  return [...new Set([...safeOwnKeys(a), ...safeOwnKeys(b)])].sort(compareOrdinal);
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * The multi-path update that turns `before` into `after` for room `code`:
 * only changed paths, deletions as `null`, no overlapping paths.
 *
 * Granularity: `meta/{field}`, whole `deck`, `players/{id}/{field}` (whole
 * record when added, `null` when removed), `cards/{id}`, whole `spares`,
 * `sheriff`, `night/locked`, `night/killed/{id}`, `events/{id}`, whole `witch`
 * (`null` once both potions are unused again), `thief/open` and `thief/done` (`true` or `null`),
 * `thief/by`, whole `reveal` (see `encodeReveal`: its time is the server's)
 * and whole `deal` (A2, see `encodeDeal`). The Thief's own swap is therefore exactly `cards/{id}`,
 * `thief/done` and `thief/by`, the paths the rules let the Thief write.
 *
 * The activity stamps (`meta/lastActive`, `players/{id}/lastSeen`) and the
 * host presence flag (`meta/hostOnline`) are not in `RoomState`, so they are
 * never written or deleted here: field-level writes
 * leave them alone, and only a removed player's whole record (stamp included)
 * is deleted. The room service adds fresh stamps on top (`room.ts`).
 */
export function diffRoomState(code: string, before: RoomState, after: RoomState): Record<string, unknown> {
  const writes: Record<string, unknown> = {};

  for (const field of META_FIELDS) {
    if (before.meta[field] !== after.meta[field]) writes[metaFieldPath(code, field)] = after.meta[field];
  }

  if (
    before.deck.playerCount !== after.deck.playerCount ||
    before.deck.werewolves !== after.deck.werewolves ||
    !sameList(before.deck.specialRoles, after.deck.specialRoles)
  ) {
    writes[sectionPath(code, 'deck')] = encodeDeck(after.deck);
  }

  for (const id of unionKeys(before.players, after.players)) {
    const a = getOwn(before.players, id);
    const b = getOwn(after.players, id);
    if (b === undefined) {
      if (a !== undefined) writes[playerEntryPath(code, 'players', id)] = null;
    } else if (a === undefined) {
      writes[playerEntryPath(code, 'players', id)] = encodePlayer(b);
    } else {
      for (const field of PLAYER_FIELDS) {
        if (a[field] !== b[field]) writes[playerFieldPath(code, id, field)] = b[field];
      }
    }
  }

  for (const id of unionKeys(before.cards, after.cards)) {
    const a = getOwn(before.cards, id);
    const b = getOwn(after.cards, id);
    if (a?.role !== b?.role) writes[playerEntryPath(code, 'cards', id)] = b ? { role: b.role } : null;
  }

  if (!sameList(before.spares, after.spares)) {
    writes[sectionPath(code, 'spares')] = after.spares.length > 0 ? [...after.spares] : null;
  }

  if (before.sheriff !== after.sheriff) writes[sectionPath(code, 'sheriff')] = after.sheriff;

  if (before.night.locked !== after.night.locked) writes[nightLockedPath(code)] = after.night.locked;
  for (const id of unionKeys(before.night.killed, after.night.killed)) {
    const a = hasOwn(before.night.killed, id);
    const b = hasOwn(after.night.killed, id);
    if (a !== b) writes[nightKilledPath(code, id)] = b ? true : null;
  }

  for (const id of unionKeys(before.events, after.events)) {
    const a = getOwn(before.events, id);
    const b = getOwn(after.events, id);
    if (a?.killedAt !== b?.killedAt || a?.cause !== b?.cause) writes[playerEntryPath(code, 'events', id)] = b ? encodeEvent(b) : null;
  }

  if (before.witch.healUsed !== after.witch.healUsed || before.witch.poisonUsed !== after.witch.poisonUsed) {
    writes[sectionPath(code, 'witch')] = encodeWitch(after.witch);
  }

  if (before.thief.open !== after.thief.open) writes[thiefFieldPath(code, 'open')] = after.thief.open ? true : null;
  if (before.thief.done !== after.thief.done) writes[thiefFieldPath(code, 'done')] = after.thief.done ? true : null;
  if (before.thief.by !== after.thief.by) writes[thiefFieldPath(code, 'by')] = after.thief.by;

  if (!sameReveal(before.reveal, after.reveal)) {
    writes[sectionPath(code, 'reveal')] = after.reveal ? encodeReveal(after.reveal) : null;
  }

  if (before.deal?.at !== after.deal?.at) {
    writes[sectionPath(code, 'deal')] = after.deal ? encodeDeal() : null;
  }

  return writes;
}
