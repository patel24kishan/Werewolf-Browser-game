'use client';
import { useEffect, useState } from 'react';
import { getBackend, metaFieldPath } from '@/net';
import { clearLastHostRoom, readLastHostRoom } from './lastHostRoom';

/**
 * The room code to offer as "Rejoin game", or null (also while checking, on any
 * error, and when there is nothing saved). Only checks when a code is saved, and
 * never signs in: a saved code implies this device already has a guest id
 * (`currentUserId`). When the room is gone the saved code is cleared silently.
 * When the room exists but this tab's guest is not its host, the button is only
 * hidden: the key is shared by every tab of the browser, so another tab (a
 * player in the same room, a second guest) must not take Rejoin away from the
 * real host. The key goes once the room is deleted.
 */
export function useRejoinableRoom(): string | null {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    const saved = readLastHostRoom();
    if (saved === null) return;
    let cancelled = false;
    void (async () => {
      try {
        const backend = getBackend();
        const uid = (await backend.currentUserId?.()) ?? null;
        if (uid === null) return; // no guest on this device: cannot be the host (keep the key; may be transient)
        const hostId = await backend.read(metaFieldPath(saved, 'hostId'));
        if (cancelled) return;
        if (hostId === uid) setCode(saved);
        else if (hostId === null || hostId === undefined) clearLastHostRoom(); // room gone
        // else: someone else hosts it (or another tab's guest): hide, keep the key.
      } catch {
        // Offline, rules, not configured: show nothing, keep the key for next time.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return code;
}
