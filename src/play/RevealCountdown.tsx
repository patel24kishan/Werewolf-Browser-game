'use client';
/**
 * Bugfix A1: the dramatic reveal on every player's phone. When the host taps
 * REVEAL, the shared record `state.reveal` arrives with the server time of the
 * reveal; every phone goes black and counts 3, 2, 1 in step.
 *
 * Playtest #12: no list of who was killed afterwards. When the numbers end the
 * overlay closes and each phone shows its own screen: a victim gets its killed
 * card (the attack plays then), everyone alive gets their own card back.
 *
 * A phone that opens after the countdown shows nothing extra. The screen
 * underneath is told when it is covered, so the victim's attack animation
 * waits until the countdown is closed.
 */
import type { RoomState } from '@/game';
import { SyncedCountdown } from '@/ui/SyncedCountdown';
import type { ReactNode } from 'react';
import { REVEAL_COUNTDOWN, type CountdownTiming } from '@/ui/useSyncedCountdown';

export interface RevealCountdownProps {
  state: RoomState;
  /** `RoomView.serverTimeOffset` (missing reads as 0). */
  offsetMs?: number;
  /** This phone's clock (tests). Default `Date.now`. */
  now?: () => number;
  /** Default `REVEAL_COUNTDOWN`. */
  timing?: CountdownTiming;
  /** The player's screen; `covered` is true while the countdown shows. */
  children: (covered: boolean) => ReactNode;
}

/** Wraps the player's screen with the reveal countdown for `state.reveal`. */
export function RevealCountdown({ state, offsetMs, now, timing = REVEAL_COUNTDOWN, children }: RevealCountdownProps) {
  return (
    <SyncedCountdown startAt={state.reveal?.at ?? null} offsetMs={offsetMs} now={now} timing={timing} label="Dawn: the night is revealed">
      {children}
    </SyncedCountdown>
  );
}
