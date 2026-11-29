/**
 * The only place room paths are built. Every builder validates the room code
 * against `ROOM_CODE_PATTERN` and every id with `isSafeId`, so no unchecked
 * string ever becomes part of a database path.
 *
 * Layout (`design/companion-architecture.md`, "Data layout", plus `spares`, `witch` and `thief`):
 *
 * ```
 * rooms/{code}/meta            host writes; everyone in the room reads (+ lastActive stamp, hostOnline flag)
 * rooms/{code}/deck            host writes; everyone reads
 * rooms/{code}/players/{id}    that player writes name/ready/connected/lastSeen; host writes all
 * rooms/{code}/cards/{id}      { role }: that player and the host read; host writes (the Thief may swap its own, B3)
 * rooms/{code}/spares          host writes; host reads, and the Thief during its first-night turn (B3)
 * rooms/{code}/sheriff         host writes; everyone reads
 * rooms/{code}/night           host only (orchestrator decision: never readable by players)
 * rooms/{code}/events/{id}     that player reads; host writes
 * rooms/{code}/witch           host only ({ healUsed, poisonUsed }: the potion tracker)
 * rooms/{code}/thief           { done, by }: host and the Thief read; host writes, the Thief closes its own turn (B3)
 * rooms/{code}/reveal          { at, victims }: host writes; everyone in the room reads (A1: the shared reveal countdown)
 * rooms/{code}/deal            { at }: host writes; everyone in the room reads (A2: the shared deal countdown)
 * ```
 */
import { MAX_PLAYERS, isSafeId } from '@/game';
import { BackendError } from './errors';
import { ROOM_CODE_PATTERN } from './roomCode';

/** Top-level sections of a room. */
export const ROOM_SECTIONS = ['meta', 'deck', 'players', 'cards', 'spares', 'sheriff', 'night', 'events', 'witch', 'thief', 'reveal', 'deal'] as const;
/** One top-level section of a room. */
export type RoomSection = (typeof ROOM_SECTIONS)[number];

/** Sections only the host may ever read (players never subscribe to them). */
export const HOST_ONLY_SECTIONS: readonly RoomSection[] = ['night', 'witch'];

/**
 * Sections the host reads, and the player holding the Thief card reads during
 * its first-night turn (bugfix B3): `thief` while it holds the Thief card,
 * `spares` only while the turn is open. Nobody else ever subscribes to them.
 */
export const THIEF_TURN_SECTIONS: readonly RoomSection[] = ['spares', 'thief'];

/**
 * Most victims one reveal record may list (bugfix A1): one per seat, so the
 * largest player count. `database.rules.json` bounds `reveal/victims` the same way.
 */
export const MAX_REVEAL_VICTIMS = MAX_PLAYERS;

/** Fields of `thief`. */
export const THIEF_FIELDS = ['done', 'by'] as const;
/** One field of `thief`. */
export type ThiefField = (typeof THIEF_FIELDS)[number];

/** Sections keyed by player id. */
export type PerPlayerSection = 'players' | 'cards' | 'events';

/** Fields of `players/{id}`. */
export const PLAYER_FIELDS = ['name', 'ready', 'connected', 'alive'] as const;
/** One field of `players/{id}`. */
export type PlayerField = (typeof PLAYER_FIELDS)[number];

/** Fields of `meta`. */
export const META_FIELDS = ['hostId', 'hostMode', 'status', 'sheriffOn', 'createdAt'] as const;
/** One field of `meta`. */
export type MetaField = (typeof META_FIELDS)[number];

/**
 * Activity stamps (ms since the epoch, written as `SERVER_TIMESTAMP`) that the
 * room garbage collector (`scripts/gc`) reads. They live beside the game data
 * but are not part of `RoomState`: the rules core never sees them, and
 * `diffRoomState` never writes or deletes them.
 *
 * - `meta/lastActive`: stamped at creation and with every write the host's
 *   dispatch makes.
 * - `players/{id}/lastSeen`: stamped when that player connects or writes its
 *   own record, and by its presence onDisconnect.
 */
export const META_ACTIVITY_FIELD = 'lastActive';
/** See `META_ACTIVITY_FIELD`. */
export const PLAYER_ACTIVITY_FIELD = 'lastSeen';

/**
 * Host presence flag (`meta/hostOnline`, boolean): `true` while the host's
 * phone is connected, `false` once its queued onDisconnect fires (refresh,
 * closed tab, lost signal) or the host hands hosting over. Like the activity
 * stamps it is not part of `RoomState`: only the room service writes it (as
 * the host) and `RoomView.hostOnline` exposes it. Rooms from before the flag
 * have none, which reads as "unknown", never as "disconnected".
 */
export const META_HOST_ONLINE_FIELD = 'hostOnline';

/** `rooms/{code}/meta/lastActive` */
export function metaLastActivePath(code: string): string {
  return `${sectionPath(code, 'meta')}/${META_ACTIVITY_FIELD}`;
}

/** `rooms/{code}/meta/hostOnline` (see `META_HOST_ONLINE_FIELD`) */
export function metaHostOnlinePath(code: string): string {
  return `${sectionPath(code, 'meta')}/${META_HOST_ONLINE_FIELD}`;
}

/** `rooms/{code}/players/{id}/lastSeen` */
export function playerLastSeenPath(code: string, id: string): string {
  return `${playerEntryPath(code, 'players', id)}/${PLAYER_ACTIVITY_FIELD}`;
}

function checkCode(code: string): void {
  if (typeof code !== 'string' || !ROOM_CODE_PATTERN.test(code)) {
    throw new BackendError('invalid-code', `"${String(code)}" is not a valid room code.`);
  }
}

function checkId(id: string): void {
  if (!isSafeId(id)) throw new BackendError('invalid-path', 'Player ids must be safe ids.');
}

/** `rooms/{code}` */
export function roomRoot(code: string): string {
  checkCode(code);
  return `rooms/${code}`;
}

/** `rooms/{code}/{section}` */
export function sectionPath(code: string, section: RoomSection): string {
  if (!(ROOM_SECTIONS as readonly string[]).includes(section)) {
    throw new BackendError('invalid-path', `Unknown room section "${String(section)}".`);
  }
  return `${roomRoot(code)}/${section}`;
}

/** `rooms/{code}/meta/{field}` */
export function metaFieldPath(code: string, field: MetaField): string {
  if (!(META_FIELDS as readonly string[]).includes(field)) {
    throw new BackendError('invalid-path', `Unknown meta field "${String(field)}".`);
  }
  return `${sectionPath(code, 'meta')}/${field}`;
}

/** `rooms/{code}/{players|cards|events}/{id}` */
export function playerEntryPath(code: string, section: PerPlayerSection, id: string): string {
  if (section !== 'players' && section !== 'cards' && section !== 'events') {
    throw new BackendError('invalid-path', `"${String(section)}" is not keyed by player.`);
  }
  checkId(id);
  return `${sectionPath(code, section)}/${id}`;
}

/** `rooms/{code}/players/{id}/{field}` */
export function playerFieldPath(code: string, id: string, field: PlayerField): string {
  if (!(PLAYER_FIELDS as readonly string[]).includes(field)) {
    throw new BackendError('invalid-path', `Unknown player field "${String(field)}".`);
  }
  return `${playerEntryPath(code, 'players', id)}/${field}`;
}

/** `rooms/{code}/thief/{field}` */
export function thiefFieldPath(code: string, field: ThiefField): string {
  if (!(THIEF_FIELDS as readonly string[]).includes(field)) {
    throw new BackendError('invalid-path', `Unknown thief field "${String(field)}".`);
  }
  return `${sectionPath(code, 'thief')}/${field}`;
}

/** `rooms/{code}/night/locked` */
export function nightLockedPath(code: string): string {
  return `${sectionPath(code, 'night')}/locked`;
}

/** `rooms/{code}/night/killed/{id}` */
export function nightKilledPath(code: string, id: string): string {
  checkId(id);
  return `${sectionPath(code, 'night')}/killed/${id}`;
}

/** True if `path` is `prefix` or lies below it. */
export function isWithin(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}
