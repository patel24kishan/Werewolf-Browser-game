/**
 * Everything this device keeps about one room, and `forgetRoom(code)`, which
 * clears it once the room is gone (session ended, deleted by the garbage
 * collector, or not found). Nothing about a room should outlive it on a phone.
 *
 * To add per-room device storage, register its key here:
 * - `PER_ROOM_KEYS`: keys built from the code (the value is anything), e.g. the
 *   host's Sheriff-step flag `sheriff-step:{code}`.
 * - `ROOM_CODE_KEYS`: fixed keys whose value is a room code, removed only when
 *   they hold this code (for B2's saved "last room" code).
 */
import { isRoomCode } from '@/net';
import { LAST_HOST_ROOM_KEY } from './lastHostRoom';
import { sheriffStepKey } from '@/host/sheriff/sheriffStep';

type StorageKind = 'session' | 'local';

/** Keys derived from a room code. */
export const PER_ROOM_KEYS: ReadonlyArray<{ readonly storage: StorageKind; readonly key: (code: string) => string }> = [
  { storage: 'session', key: sheriffStepKey },
];

/** Fixed keys whose stored value is a room code (B2's last hosted room, behind Rejoin game on Start). */
export const ROOM_CODE_KEYS: ReadonlyArray<{ readonly storage: StorageKind; readonly key: string }> = [{ storage: 'local', key: LAST_HOST_ROOM_KEY }];

function storageOf(kind: StorageKind): Storage | null {
  try {
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null; // no window (prerender) or storage blocked
  }
}

/** Clears every per-room key for `code` on this device. Never throws; ignores an invalid code. */
export function forgetRoom(code: string | null | undefined): void {
  if (typeof code !== 'string' || !isRoomCode(code)) return;
  for (const { storage, key } of PER_ROOM_KEYS) {
    try {
      storageOf(storage)?.removeItem(key(code));
    } catch {
      // Storage blocked: nothing was stored either.
    }
  }
  for (const { storage, key } of ROOM_CODE_KEYS) {
    try {
      const store = storageOf(storage);
      if (store?.getItem(key) === code) store.removeItem(key);
    } catch {
      // As above.
    }
  }
}
