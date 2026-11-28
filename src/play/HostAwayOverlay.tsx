'use client';
/**
 * B1: what a player sees while the host's phone is away (refresh, closed tab,
 * lost signal). It is an overlay on top of the player's screen, never a
 * navigation, so the card, its face-up state and the lobby stay exactly as
 * they were underneath, and it goes away by itself when the host is back.
 */
import { useEffect, useState, type ReactNode } from 'react';

/**
 * How long `meta/hostOnline` must read false before players see the overlay,
 * so a quick host refresh (which flips the flag off and on) never flashes it.
 */
export const HOST_AWAY_DELAY_MS = 3000;

/**
 * True once `hostOnline` has been `false` for `delayMs` without a break.
 * Never true for the host's own phone (`isHost`), and never for a missing
 * flag (`null`/`undefined`: a room from before the flag). Turns false at once
 * when the flag reads anything but false.
 */
export function useHostAway(hostOnline: boolean | null | undefined, isHost: boolean, delayMs = HOST_AWAY_DELAY_MS): boolean {
  const offline = hostOnline === false && !isHost;
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!offline) return;
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [offline, delayMs]);
  return offline && elapsed;
}

/** The full-screen "Host disconnected" notice. Display only: no buttons, nothing to dismiss. */
export function HostAwayNotice() {
  return (
    <div className="host-away" role="status" aria-live="polite" data-testid="host-away">
      <div className="host-away__panel">
        <span className="host-away__dots" aria-hidden="true">
          <span className="host-away__dot" />
          <span className="host-away__dot" />
          <span className="host-away__dot" />
        </span>
        <h2 className="title title--md center">Host disconnected</h2>
        <p className="lede center">Waiting for the host to rejoin. Keep this screen open — your card is safe.</p>
      </div>
    </div>
  );
}

export interface HostAwayOverlayProps {
  /** `RoomView.hostOnline`. */
  hostOnline: boolean | null | undefined;
  /** `RoomView.isHost`: the host's own phone never sees the overlay about itself. */
  isHost: boolean;
  /** The player's screen. Always rendered in the same place, so its state survives the overlay. */
  children: ReactNode;
}

/**
 * Renders `children` and, while the host is away (see `useHostAway`), the
 * notice on top. The screen underneath is made `inert` meanwhile (no taps, no
 * focus, hidden from screen readers) but is never unmounted.
 */
export function HostAwayOverlay({ hostOnline, isHost, children }: HostAwayOverlayProps) {
  const away = useHostAway(hostOnline, isHost);
  return (
    <>
      <div className="host-away-under" inert={away}>
        {children}
      </div>
      {away ? <HostAwayNotice /> : null}
    </>
  );
}
