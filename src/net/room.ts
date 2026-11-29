/**
 * The room service every screen uses: a live, role-aware view of one room plus
 * `dispatch(action)`, which runs the rules core and writes the result.
 *
 * - **Least privilege.** Until `meta` says this client is the host, it listens
 *   only to `meta`, `deck`, `players`, `sheriff`, `reveal` (A1), `deal` (A2), its own
 *   `cards/{myId}` and its own `events/{myId}`. Only the host listens to `cards`, `spares`, `night`,
 *   `witch`, `thief` and `events` as a whole. When `meta.hostId` changes
 *   (handover), the listeners are swapped and the host-only data is dropped
 *   from the old host's view.
 * - **The Thief's turn** (bugfix B3). A player whose own card is the Thief
 *   also listens to `thief` during a night, and to `spares` only while its
 *   first-night turn is open (`status === 'night'` and `thief.done` not
 *   true), the same window the database rules allow. Once it swaps (its card is no longer the
 *   Thief), keeps its card or the host reveals the night, both listeners are
 *   dropped with their data. They never hold back `loaded`.
 * - **One write per action.** `dispatch` applies the action to the current view
 *   with `applyAction`, diffs old and new state onto the layout and sends only
 *   the changed paths as one multi-path `update` (so deal and reveal are atomic).
 *   A player's actions may only change `players/{myId}`, and the Thief's swap
 *   only `cards/{myId}`, `thief/done` and `thief/by`.
 * - **Untrusted data.** Backend values are parsed defensively (`roomData.ts`);
 *   malformed data never throws, it just reads as missing.
 * - **Presence.** While this client has a player record, it keeps an
 *   `onDisconnect(players/{myId}/connected, false)` queued and sets `connected`
 *   back to true whenever it reads false.
 * - **Activity stamps** (for the room garbage collector, `scripts/gc`). Every
 *   write the host's dispatch makes also sets `meta/lastActive`, and every
 *   dispatch that writes this client's own player record also sets its
 *   `players/{myId}/lastSeen`, both to `SERVER_TIMESTAMP`. Presence stamps
 *   `lastSeen` when it registers and queues a second onDisconnect that stamps
 *   it again when the phone goes away. The stamps are not part of `RoomState`.
 * - **Host presence** (`meta/hostOnline`, B1). While this client is the host,
 *   it keeps an `onDisconnect(meta/hostOnline, false)` queued, writes
 *   `hostOnline: true` once that is registered, and when it reads anything
 *   but true it queues the onDisconnect again (a fired one is used up) and
 *   writes true again, at most once per `meta` value it reads, so a failing
 *   write never loops. A host that hands hosting over writes
 *   `hostOnline: false` in the same update as the new `hostId` and cancels its
 *   queued write; the new host's phone then registers its own and sets the
 *   flag back to true (so if the new host's phone is closed, players see the
 *   host as away). Ending the session cancels it before deleting the room.
 *   Like the stamps, the flag is not part of `RoomState`: `RoomView.hostOnline`
 *   exposes it.
 * - **Reveal countdown** (bugfix A1). Everyone (host and players) listens to
 *   `reveal`, the shared record the host's reveal writes with the server's
 *   clock, and `RoomView.serverTimeOffset` carries the backend's estimate of
 *   that clock, so every phone can count down from the same instant. The deal
 *   countdown (bugfix A2) works the same way from `deal`, which the host's deal
 *   writes in the same update as the cards.
 */
import {
  applyAction,
  getOwn,
  isSafeId,
  type Action,
  type GameErrorCode,
  type PlayerId,
  type RoomState,
} from '@/game';
import { buildRoomState, diffRoomState, parseCard, parseHostOnline, parseMeta, parseThief, type RawRoom } from './roomData';
import type { DisconnectHandle, RoomBackend, Unsubscribe } from './RoomBackend';
import { ROOM_CODE_PATTERN } from './roomCode';
import {
  PLAYER_ACTIVITY_FIELD,
  isWithin,
  metaHostOnlinePath,
  metaLastActivePath,
  playerEntryPath,
  playerFieldPath,
  playerLastSeenPath,
  roomRoot,
  sectionPath,
  thiefFieldPath,
} from './paths';
import { SERVER_TIMESTAMP } from './tree';

/** An action without `actorId`: the room service always sends it as `myId`. */
export type RoomAction = DistributiveOmit<Action, 'actorId'>;

/** `Omit` applied to each member of a union separately. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Why a dispatch failed: a rules error, or one of the room service's own codes. */
export type RoomErrorCode = GameErrorCode | 'room-missing' | 'forbidden-write' | 'write-failed' | 'closed';

/** A failed dispatch. */
export interface RoomError {
  readonly code: RoomErrorCode;
  readonly message: string;
}

/** Result of `dispatch`: the new state (as this client computed it) or an error. Never throws. */
export type DispatchResult = { readonly ok: true; readonly state: RoomState } | { readonly ok: false; readonly error: RoomError };

/** What this client currently knows about the room. A new object on every change. */
export interface RoomView {
  readonly code: string;
  readonly myId: PlayerId;
  /** True once every path this client listens to has delivered a value. */
  readonly loaded: boolean;
  /** True when `meta` exists and is valid. */
  readonly exists: boolean;
  /** True when `meta.hostId === myId`. */
  readonly isHost: boolean;
  /**
   * The host presence flag `meta/hostOnline`: true while the host's phone is
   * connected, false once it disconnected (or handed hosting to a phone that
   * has not connected yet). Null when unknown: the room is missing, or it has
   * no flag (a room from before the flag). Only `false` means "host away".
   */
  readonly hostOnline: boolean | null;
  /**
   * Ms to add to `Date.now()` to get the database's clock (the time
   * `SERVER_TIMESTAMP` writes, e.g. `state.reveal.at`). 0 until the backend
   * reports it, or when it cannot (bugfix A1).
   */
  readonly serverTimeOffset: number;
  /**
   * The room as this client may see it, or null when it does not exist. For a
   * player, `cards` and `events` hold only its own entry, and `night` and
   * `witch` are always empty (both potions unused). `spares` and `thief` are
   * empty (fresh) too, except for the Thief during its first-night turn (B3).
   */
  readonly state: RoomState | null;
}

/** A live connection to one room. */
export interface Room {
  readonly code: string;
  readonly myId: PlayerId;
  /** The current view (stable object until the next change; fits `useSyncExternalStore`). */
  getView(): RoomView;
  /** Calls `listener` after every view change. Returns an unsubscribe function. */
  subscribe(listener: (view: RoomView) => void): () => void;
  /** Resolves with the view once it is loaded (or when the room is closed). */
  whenLoaded(): Promise<RoomView>;
  /**
   * Applies `action` as `myId` and writes the changed paths in one update.
   * Dispatches run one at a time, in call order. On a rules error nothing is written.
   */
  dispatch(action: RoomAction): Promise<DispatchResult>;
  /** Host only: deletes the whole room (End session). */
  deleteRoom(): Promise<DispatchResult>;
  /** Stops listening. The presence onDisconnect stays queued (the phone is still in the room). */
  close(): void;
}

/** Options for `openRoom`, injectable for tests. */
export interface OpenRoomOptions {
  /** Random numbers in [0, 1) for dealing. Default: `crypto.getRandomValues`. */
  readonly rng?: () => number;
  /** Clock (ms since the epoch) for reveal events. Default `Date.now`. */
  readonly now?: () => number;
  /** Keep `connected` (and, as the host, `meta/hostOnline`) up to date with onDisconnect. Default true. */
  readonly presence?: boolean;
}

/** A uniform number in [0, 1) from the CSPRNG. */
export function cryptoRng(): number {
  const words = globalThis.crypto.getRandomValues(new Uint32Array(2));
  // 53 random bits â†’ exactly representable double in [0, 1).
  return (words[0] * 2 ** 21 + (words[1] >>> 11)) / 2 ** 53;
}

type SourceKey =
  | 'meta'
  | 'deck'
  | 'players'
  | 'sheriff'
  | 'cards'
  | 'spares'
  | 'night'
  | 'events'
  | 'witch'
  | 'thief'
  | 'reveal'
  | 'deal'
  | 'myCard'
  | 'myEvent'
  | 'myThief'
  | 'mySpares';

/** A player's Thief-turn sources (B3): added and dropped during the game, so they never hold back `loaded`. */
const OPTIONAL_SOURCES: ReadonlySet<SourceKey> = new Set<SourceKey>(['myThief', 'mySpares']);

function fail(code: RoomErrorCode, message: string): DispatchResult {
  return { ok: false, error: { code, message } };
}

/**
 * Opens room `code` for guest `myId` on `backend`.
 *
 * @throws Error synchronously when `code` does not match `ROOM_CODE_PATTERN` or
 *   `myId` is not a safe id.
 */
export function openRoom(backend: RoomBackend, code: string, myId: PlayerId, opts: OpenRoomOptions = {}): Room {
  if (typeof code !== 'string' || !ROOM_CODE_PATTERN.test(code)) throw new Error(`"${String(code)}" is not a valid room code.`);
  if (!isSafeId(myId)) throw new Error('myId must be a safe id.');
  const rng = opts.rng ?? cryptoRng;
  const now = opts.now ?? Date.now;
  const presenceOn = opts.presence ?? true;

  const raw = new Map<SourceKey, unknown>();
  const delivered = new Set<SourceKey>();
  const listeners = new Map<SourceKey, { unsubscribe: Unsubscribe | null }>();
  const viewListeners = new Set<(view: RoomView) => void>();
  const loadWaiters: Array<(view: RoomView) => void> = [];
  let isHost = false;
  let closed = false;
  let view: RoomView = {
    code,
    myId,
    loaded: false,
    exists: false,
    isHost: false,
    hostOnline: null,
    serverTimeOffset: 0,
    state: null,
  };
  let serverTimeOffset = 0;
  let stopOffset: Unsubscribe | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let presence: Promise<DisconnectHandle | null> | null = null;
  let asserting = false;
  let hostPresence: Promise<DisconnectHandle | null> | null = null;
  let hostAsserting = false;
  /** The raw `meta` value the last `hostOnline = true` write was made for: one write per value, so no loop. */
  let hostAssertedFor: unknown = undefined;
  /** Set while `deleteRoom` runs: no new host presence for a room being deleted. */
  let ending = false;

  function wantedSources(host: boolean): Map<SourceKey, string> {
    const m = new Map<SourceKey, string>([
      ['meta', sectionPath(code, 'meta')],
      ['deck', sectionPath(code, 'deck')],
      ['players', sectionPath(code, 'players')],
      ['sheriff', sectionPath(code, 'sheriff')],
      ['reveal', sectionPath(code, 'reveal')],
      ['deal', sectionPath(code, 'deal')],
    ]);
    if (host) {
      m.set('cards', sectionPath(code, 'cards'));
      m.set('spares', sectionPath(code, 'spares'));
      m.set('night', sectionPath(code, 'night'));
      m.set('events', sectionPath(code, 'events'));
      m.set('witch', sectionPath(code, 'witch'));
      m.set('thief', sectionPath(code, 'thief'));
    } else {
      m.set('myCard', playerEntryPath(code, 'cards', myId));
      m.set('myEvent', playerEntryPath(code, 'events', myId));
      // B3: only the Thief, only at night, and the spares only while its turn is open (as the rules allow).
      if (parseCard(raw.get('myCard'))?.role === 'thief' && parseMeta(raw.get('meta'))?.status === 'night') {
        m.set('myThief', sectionPath(code, 'thief'));
        if (delivered.has('myThief') && !parseThief(raw.get('myThief')).done) m.set('mySpares', sectionPath(code, 'spares'));
      }
    }
    return m;
  }

  let syncing = false;
  let resync = false;

  /** Brings the listeners in line with `wantedSources`. Re-entrant calls (a synchronous first value) run again after. */
  function syncListeners(): void {
    if (syncing) {
      resync = true;
      return;
    }
    syncing = true;
    try {
      do {
        resync = false;
        syncOnce();
      } while (resync && !closed);
    } finally {
      syncing = false;
    }
  }

  function syncOnce(): void {
    const wanted = wantedSources(isHost);
    for (const [key, entry] of [...listeners]) {
      if (wanted.has(key)) continue;
      listeners.delete(key);
      entry.unsubscribe?.();
      raw.delete(key);
      delivered.delete(key);
    }
    for (const [key, path] of wanted) {
      if (listeners.has(key)) continue;
      const entry: { unsubscribe: Unsubscribe | null } = { unsubscribe: null };
      listeners.set(key, entry); // before subscribing: the callback may fire synchronously
      const unsubscribe = backend.subscribe(
        path,
        (value) => {
          if (!closed && listeners.get(key) === entry) onValue(key, value);
        },
        () => {
          // Permission denied or similar: treat as missing data, but loaded.
          if (!closed && listeners.get(key) === entry) onValue(key, null);
        },
      );
      if (listeners.get(key) === entry) entry.unsubscribe = unsubscribe;
      else unsubscribe();
    }
  }

  function onValue(key: SourceKey, value: unknown): void {
    raw.set(key, value);
    delivered.add(key);
    if (key === 'meta') {
      isHost = parseMeta(value)?.hostId === myId;
    }
    // The host changed, or (for a player) its card, the status or the Thief's turn: maybe other listeners.
    if (key === 'meta' || key === 'myCard' || key === 'myThief') syncListeners();
    refresh();
  }

  function rebuildState(): RoomState | null {
    const cards = raw.get('myCard');
    const event = raw.get('myEvent');
    const input: RawRoom = isHost
      ? {
          meta: raw.get('meta'),
          deck: raw.get('deck'),
          players: raw.get('players'),
          cards: raw.get('cards'),
          spares: raw.get('spares'),
          sheriff: raw.get('sheriff'),
          night: raw.get('night'),
          events: raw.get('events'),
          witch: raw.get('witch'),
          thief: raw.get('thief'),
          reveal: raw.get('reveal'),
          deal: raw.get('deal'),
        }
      : {
          meta: raw.get('meta'),
          deck: raw.get('deck'),
          players: raw.get('players'),
          cards: cards == null ? null : { [myId]: cards },
          sheriff: raw.get('sheriff'),
          events: event == null ? null : { [myId]: event },
          spares: raw.get('mySpares'),
          thief: raw.get('myThief'),
          reveal: raw.get('reveal'),
          deal: raw.get('deal'),
        };
    return buildRoomState(input);
  }

  function refresh(): void {
    const state = rebuildState();
    const loaded = [...listeners.keys()].every((k) => OPTIONAL_SOURCES.has(k) || delivered.has(k));
    const hostOnline = state === null ? null : parseHostOnline(raw.get('meta'));
    view = { code, myId, loaded, exists: state !== null, isHost: isHost && state !== null, hostOnline, serverTimeOffset, state };
    if (loaded) for (const resolve of loadWaiters.splice(0)) resolve(view);
    for (const listener of [...viewListeners]) {
      try {
        listener(view);
      } catch (error) {
        console.error('Room listener threw:', error);
      }
    }
    checkPresence();
    checkHostPresence();
  }

  /**
   * As the host: keeps the `meta/hostOnline` onDisconnect queued and the flag
   * true. No longer the host (handover, room gone): cancels the queued write.
   */
  function checkHostPresence(): void {
    if (!presenceOn || closed || !view.loaded) return;
    if (view.isHost && !ending) {
      const meta = raw.get('meta');
      if (hostPresence === null) {
        hostAssertedFor = meta; // registering writes true itself
        hostPresence = registerHostPresence();
        return;
      }
      if (view.hostOnline === true || hostAsserting || meta === hostAssertedFor) return;
      hostAsserting = true;
      hostAssertedFor = meta;
      // A `false` usually means the queued write fired (the connection dropped), which uses it up
      // on a real server: queue it again, then write true (`registerHostPresence` does both).
      const next = hostPresence
        .then(async (old) => {
          if (old === null || closed || !view.isHost || ending) return old;
          return (await registerHostPresence()) ?? old;
        })
        .catch(() => null);
      hostPresence = next;
      void next.finally(() => {
        hostAsserting = false;
        checkHostPresence(); // a newer `false` that arrived meanwhile (never the same value twice)
      });
    } else if (hostPresence !== null) {
      cancelHostPresence();
    }
  }

  /** Drops the queued `hostOnline = false`; resolves once it is cancelled (never rejects). */
  function cancelHostPresence(): Promise<void> {
    const handle = hostPresence;
    hostPresence = null;
    hostAssertedFor = undefined;
    if (handle === null) return Promise.resolve();
    return handle.then((h) => h?.cancel()).catch(() => undefined);
  }

  /** `hostOnline = true`, stamped like every other host write. */
  function writeHostOnline(): Promise<void> {
    return backend.update({ [metaHostOnlinePath(code)]: true, [metaLastActivePath(code)]: SERVER_TIMESTAMP });
  }

  /**
   * Queues `meta/hostOnline = false` for when this phone disconnects, then
   * writes `true` (if this client is still the host). Resolves null when the
   * registration failed: then the flag is left alone, since a `true` that
   * nothing would ever clear is worse than no flag.
   */
  async function registerHostPresence(): Promise<DisconnectHandle | null> {
    let handle: DisconnectHandle;
    try {
      handle = await backend.onDisconnect(metaHostOnlinePath(code), false);
    } catch {
      return null;
    }
    if (!closed && view.isHost && !ending) await writeHostOnline().catch(() => undefined);
    return handle;
  }

  function checkPresence(): void {
    if (!presenceOn || closed || !view.loaded || !view.state) return;
    const me = getOwn(view.state.players, myId);
    if (me && presence === null) presence = registerPresence();
    if (me && !me.connected && !asserting && presence !== null) {
      asserting = true;
      void presence
        .then(() => dispatch({ type: 'setConnected', connected: true }))
        .finally(() => {
          asserting = false;
        });
    }
    if (!me && presence !== null && !asserting) {
      const handle = presence;
      presence = null;
      void handle.then((h) => h?.cancel()).catch(() => undefined);
    }
  }

  /**
   * Queues `connected = false` and `lastSeen = server time` for when this phone
   * disconnects, then stamps `lastSeen` now. One handle cancels both. Resolves
   * null when even the `connected` registration failed. The `lastSeen` parts
   * are best effort: they only feed the garbage collector.
   */
  async function registerPresence(): Promise<DisconnectHandle | null> {
    let handles: DisconnectHandle[];
    try {
      handles = [await backend.onDisconnect(playerFieldPath(code, myId, 'connected'), false)];
    } catch {
      return null;
    }
    try {
      handles.push(await backend.onDisconnect(playerLastSeenPath(code, myId), SERVER_TIMESTAMP));
    } catch {
      // Without it the collector still has the stamp below and the host's.
    }
    if (!closed) void backend.update({ [playerLastSeenPath(code, myId)]: SERVER_TIMESTAMP }).catch(() => undefined);
    return {
      cancel: async () => {
        await Promise.all(handles.map((h) => h.cancel()));
      },
    };
  }

  /**
   * `writes` plus the activity stamps: `meta/lastActive` when this client is
   * the host, and `players/{myId}/lastSeen` when the writes touch this
   * client's own record (inside the record when the whole record is written).
   * An empty update stays empty.
   */
  function withActivity(writes: Record<string, unknown>, host: boolean): Record<string, unknown> {
    const paths = Object.keys(writes);
    if (paths.length === 0) return writes;
    const out: Record<string, unknown> = { ...writes };
    if (host) out[metaLastActivePath(code)] = SERVER_TIMESTAMP;
    const mine = playerEntryPath(code, 'players', myId);
    const whole = out[mine];
    if (typeof whole === 'object' && whole !== null) {
      out[mine] = { ...(whole as Record<string, unknown>), [PLAYER_ACTIVITY_FIELD]: SERVER_TIMESTAMP };
    } else if (whole === undefined && paths.some((p) => isWithin(p, mine))) {
      out[playerLastSeenPath(code, myId)] = SERVER_TIMESTAMP;
    }
    return out;
  }

  function whenLoaded(): Promise<RoomView> {
    if (view.loaded || closed) return Promise.resolve(view);
    return new Promise((resolve) => loadWaiters.push(resolve));
  }

  /** What a player's action may write: its own record, plus (the Thief's swap) its card and the turn marker. */
  function playerWritablePaths(type: Action['type']): string[] {
    const paths = [playerEntryPath(code, 'players', myId)];
    if (type === 'thiefSwap') {
      paths.push(playerEntryPath(code, 'cards', myId), thiefFieldPath(code, 'done'), thiefFieldPath(code, 'by'));
    }
    return paths;
  }

  async function runDispatch(input: RoomAction): Promise<DispatchResult> {
    if (closed) return fail('closed', 'The room is closed.');
    const current = await whenLoaded();
    if (closed) return fail('closed', 'The room is closed.');
    if (!current.state) return fail('room-missing', 'This game does not exist.');
    const action = { ...(input as object), actorId: myId } as Action;
    const result = applyAction(current.state, action, { rng, now });
    if (!result.ok) return result;
    const diff = diffRoomState(code, current.state, result.state);
    if (!current.isHost) {
      const allowed = playerWritablePaths(action.type);
      const outside = Object.keys(diff).find((p) => !allowed.some((prefix) => isWithin(p, prefix)));
      if (outside !== undefined) return fail('forbidden-write', 'A player can only change their own record.');
    }
    const writes = withActivity(diff, current.isHost);
    // Handing hosting over: the flag says "away" until the new host's phone sets it back.
    if (current.isHost && result.state.meta.hostId !== myId) writes[metaHostOnlinePath(code)] = false;
    if (Object.keys(writes).length > 0) {
      try {
        await backend.update(writes);
      } catch (error) {
        return fail('write-failed', error instanceof Error ? error.message : 'The write failed.');
      }
    }
    return { ok: true, state: result.state };
  }

  function dispatch(action: RoomAction): Promise<DispatchResult> {
    const run = queue.then(() => runDispatch(action));
    queue = run.catch(() => undefined);
    return run;
  }

  async function deleteRoom(): Promise<DispatchResult> {
    const current = await whenLoaded();
    if (closed) return fail('closed', 'The room is closed.');
    if (!current.state) return fail('room-missing', 'This game does not exist.');
    if (!current.isHost) return fail('not-host', 'Only the host can end the session.');
    // Cancel the queued hostOnline write first, so it cannot land on the deleted room.
    ending = true;
    await cancelHostPresence();
    try {
      await backend.remove(roomRoot(code));
    } catch (error) {
      ending = false;
      checkHostPresence();
      return fail('write-failed', error instanceof Error ? error.message : 'The write failed.');
    }
    return { ok: true, state: current.state };
  }

  syncListeners();

  // A1: the server clock estimate. Optional on the backend; a failure leaves it at 0.
  try {
    stopOffset =
      backend.subscribeServerTimeOffset?.((offsetMs) => {
        if (closed || typeof offsetMs !== 'number' || !Number.isFinite(offsetMs) || offsetMs === serverTimeOffset) return;
        serverTimeOffset = offsetMs;
        refresh();
      }) ?? null;
  } catch {
    stopOffset = null;
  }
  if (closed) stopOffset?.();

  return {
    code,
    myId,
    getView: () => view,
    subscribe(listener) {
      viewListeners.add(listener);
      return () => {
        viewListeners.delete(listener);
      };
    },
    whenLoaded,
    dispatch,
    deleteRoom,
    close() {
      if (closed) return;
      closed = true;
      for (const entry of listeners.values()) entry.unsubscribe?.();
      listeners.clear();
      stopOffset?.();
      stopOffset = null;
      viewListeners.clear();
      for (const resolve of loadWaiters.splice(0)) resolve(view);
    },
  };
}
