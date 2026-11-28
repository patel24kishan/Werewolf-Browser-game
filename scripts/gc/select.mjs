// Room garbage collector: the pure selection logic (no I/O, no Firebase).
// `run.mjs` reads the database and Auth, asks these functions what is stale,
// and deletes exactly that. Unit-tested in tests/unit/gc/select.test.ts.
//
// Every input is untrusted JSON from the database or the Admin SDK: these
// functions never throw on malformed data, they only skip it. They do throw
// on a bad clock or threshold argument, so a bug in the caller can never turn
// into "everything is stale".

const HOUR_MS = 60 * 60 * 1000;

/** A room with no activity for longer than this is deleted (12 hours). */
export const MAX_ROOM_IDLE_MS = 12 * HOUR_MS;

/** An anonymous guest not seen for longer than this, and in no live room, is deleted (30 days). */
export const MAX_GUEST_AGE_MS = 30 * 24 * HOUR_MS;

/**
 * Timestamps later than "now" plus this are ignored. The rules already reject
 * `lastActive`/`lastSeen` values more than 5 minutes ahead; `createdAt` is the
 * host's own clock and is not bounded by the rules, so a far-future value must
 * not keep a room alive forever.
 */
export const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Keys that are a single, ordinary database path segment (never `/`, `.`, `#`, `$`, `[`, `]`). */
const SAFE_KEY = /^[^/.#$[\]\s]{1,768}$/;

function asObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}

function own(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

function checkTime(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive, finite number of milliseconds.`);
  }
}

/** A usable activity time: a finite, positive number no later than `nowMs` + tolerance. */
function usable(value, nowMs) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= nowMs + FUTURE_TOLERANCE_MS;
}

/**
 * The newest activity time of one room (ms since the epoch): the largest of
 * `meta.createdAt`, `meta.lastActive` and every `players/{id}/lastSeen`, or
 * null when it has none that are usable.
 */
export function newestActivity(room, nowMs) {
  checkTime('nowMs', nowMs);
  const obj = asObject(room);
  if (!obj) return null;
  let newest = null;
  const consider = (value) => {
    if (usable(value, nowMs) && (newest === null || value > newest)) newest = value;
  };
  const meta = asObject(own(obj, 'meta'));
  if (meta) {
    consider(own(meta, 'createdAt'));
    consider(own(meta, 'lastActive'));
  }
  const players = asObject(own(obj, 'players'));
  if (players) {
    for (const id of Object.keys(players)) {
      const record = asObject(players[id]);
      if (record) consider(own(record, 'lastSeen'));
    }
  }
  return newest;
}

/**
 * Codes of the rooms to delete, sorted: those whose newest activity is more
 * than `maxIdleMs` before `nowMs` (exactly `maxIdleMs` old is still kept),
 * and those with no usable timestamp at all. Keys that are not a single plain
 * path segment are never returned.
 *
 * @param {unknown} rooms the value of `/rooms` (an object keyed by room code)
 */
export function staleRooms(rooms, nowMs, maxIdleMs = MAX_ROOM_IDLE_MS) {
  checkTime('nowMs', nowMs);
  checkTime('maxIdleMs', maxIdleMs);
  const obj = asObject(rooms);
  if (!obj) return [];
  const stale = [];
  for (const code of Object.keys(obj)) {
    if (!SAFE_KEY.test(code)) continue;
    const newest = newestActivity(obj[code], nowMs);
    if (newest === null || nowMs - newest > maxIdleMs) stale.push(code);
  }
  return stale.sort();
}

/**
 * Guest ids that are still in use: the host and every player of each room
 * that is not in `staleCodes` (the rooms about to be deleted). Called without
 * `staleCodes`, every room counts as live, which only ever keeps more guests.
 *
 * @returns {Set<string>}
 */
export function liveUserIds(rooms, staleCodes = []) {
  const ids = new Set();
  const obj = asObject(rooms);
  if (!obj) return ids;
  const skip = new Set(staleCodes);
  for (const code of Object.keys(obj)) {
    if (skip.has(code)) continue;
    const room = asObject(obj[code]);
    if (!room) continue;
    const meta = asObject(own(room, 'meta'));
    const hostId = meta ? own(meta, 'hostId') : undefined;
    if (typeof hostId === 'string' && hostId !== '') ids.add(hostId);
    const players = asObject(own(room, 'players'));
    if (players) for (const id of Object.keys(players)) ids.add(id);
  }
  return ids;
}

/** A metadata time (Admin SDK gives UTC date strings; numbers are accepted too) in ms, or null. */
function timeOf(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string' || value === '') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * Uids of the anonymous guest accounts to delete, in input order: accounts
 * with no linked provider (`providerData` is an empty array), not in
 * `liveIds`, whose last activity is more than `maxAgeMs` before `nowMs`
 * (exactly `maxAgeMs` old is still kept).
 *
 * Last activity is the newest of `metadata.lastSignInTime`,
 * `metadata.lastRefreshTime` and `metadata.creationTime`: a guest whose
 * persisted session keeps refreshing its token is still in use even if it
 * last "signed in" long ago. An account with any provider, a missing or
 * malformed `providerData`, or no readable time is never selected.
 *
 * @param {Iterable<unknown>} users Admin SDK `UserRecord`s (or plain objects shaped like them)
 * @param {Set<string>} liveIds from `liveUserIds`
 * @returns {string[]}
 */
export function staleGuests(users, liveIds, nowMs, maxAgeMs = MAX_GUEST_AGE_MS) {
  checkTime('nowMs', nowMs);
  checkTime('maxAgeMs', maxAgeMs);
  const live = liveIds instanceof Set ? liveIds : new Set();
  const out = [];
  if (users === null || typeof users !== 'object' || typeof users[Symbol.iterator] !== 'function') return out;
  for (const user of users) {
    const u = asObject(user);
    if (!u) continue;
    const uid = u.uid;
    if (typeof uid !== 'string' || uid === '' || live.has(uid)) continue;
    if (!Array.isArray(u.providerData) || u.providerData.length !== 0) continue;
    const meta = asObject(u.metadata);
    if (!meta) continue;
    const times = [meta.lastSignInTime, meta.lastRefreshTime, meta.creationTime].map(timeOf).filter((t) => t !== null);
    if (times.length === 0) continue;
    if (nowMs - Math.max(...times) > maxAgeMs) out.push(uid);
  }
  return out;
}
