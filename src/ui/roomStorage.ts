/**
 * Everything this device keeps about one room, and `forgetRoom(code)`, which
 * clears it once the room is gone (session ended, deleted by the garbage
 * collector, or not found). Nothing about a room should outlive it on a phone.
 *
 * To add per-room device storage, register its key here:
 * - `PER_ROOM_KEYS`: keys built from the code (the value is anything), e.g. the
 *   host's Sheriff-step flag `sheriff-step:{code}`.
 * - `PER_ROOM_PREFIXES`: key prefixes built from the code, for keys that also
 *   carry a player id, e.g. the attack-seen marker `ww-attack-seen:{code}:{id}`.
 * - `ROOM_CODE_KEYS`: fixed keys whose value is a room code, removed only when
 *   they hold this code (for B2's saved "last room" code).
 */
import { isRoomCode } from '@/net';
import { LAST_HOST_ROOM_KEY } from './lastHostRoom';
import { sheriffStepKey } from '@/host/sheriff/sheriffStep';
import { seenKeyPrefix } from '@/play/attackEffects';
import { safeStorage, type StorageKind } from './safeStorage';

/** Keys derived from a room code. */
export const PER_ROOM_KEYS: ReadonlyArray<{ readonly storage: StorageKind; readonly key: (code: string) => string }> = [
  { storage: 'session', key: sheriffStepKey },
];

/** Prefixes of keys derived from a room code and something else (every matching key is removed). */
export const PER_ROOM_PREFIXES: ReadonlyArray<{ readonly storage: StorageKind; readonly prefix: (code: string) => string }> = [
  { storage: 'session', prefix: seenKeyPrefix },
];

/** Fixed keys whose stored value is a room code (B2's last hosted room, behind Rejoin game on Start). */
export const ROOM_CODE_KEYS: ReadonlyArray<{ readonly storage: StorageKind; readonly key: string }> = [{ storage: 'local', key: LAST_HOST_ROOM_KEY }];

/** Clears every per-room key for `code` on this device. Never throws; ignores an invalid code. */
export function forgetRoom(code: string | null | undefined): void {
  if (!isRoomCode(code)) return;
  for (const { storage, key } of PER_ROOM_KEYS) {
    try {
      safeStorage(storage)?.removeItem(key(code));
    } catch {
      // Storage blocked: nothing was stored either.
    }
  }
  for (const { storage, prefix } of PER_ROOM_PREFIXES) {
    try {
      const store = safeStorage(storage);
      if (!store) continue;
      const start = prefix(code);
      const matching: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key !== null && key.startsWith(start)) matching.push(key);
      }
      for (const key of matching) store.removeItem(key);
    } catch {
      // As above.
    }
  }
  for (const { storage, key } of ROOM_CODE_KEYS) {
    try {
      const store = safeStorage(storage);
      if (store?.getItem(key) === code) store.removeItem(key);
    } catch {
      // As above.
    }
  }
}
