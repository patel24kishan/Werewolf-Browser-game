/**
 * "Rejoin game XXXX" on Start: this device remembers the last room it hosted
 * (localStorage, so it survives closing the browser). The value is only a room
 * code; whether it is still usable is decided by the database (the room exists
 * and `meta.hostId` is this device's guest id), never by this value.
 */
import { isRoomCode } from '@/net';

/** localStorage key holding the last hosted room code. Registered in `ROOM_CODE_KEYS`. */
export const LAST_HOST_ROOM_KEY = 'ww-last-host-room';

function store(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Remembers `code` as this phone's last hosted room. Ignores an invalid code; never throws. */
export function saveLastHostRoom(code: string | null | undefined): void {
  if (typeof code !== 'string' || !isRoomCode(code)) return;
  try {
    store()?.setItem(LAST_HOST_ROOM_KEY, code);
  } catch {
    // Storage blocked or full: the button just won't appear later.
  }
}

/** The saved code, or null when none is saved or the stored value is not a room code. */
export function readLastHostRoom(): string | null {
  try {
    const value = store()?.getItem(LAST_HOST_ROOM_KEY) ?? null;
    return value !== null && isRoomCode(value) ? value : null;
  } catch {
    return null;
  }
}

/** Forgets the saved code whatever it is. Never throws. */
export function clearLastHostRoom(): void {
  try {
    store()?.removeItem(LAST_HOST_ROOM_KEY);
  } catch {
    // As above.
  }
}
