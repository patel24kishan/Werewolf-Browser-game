'use client';
/**
 * Bugfix A1: the dramatic reveal on every player's phone. When the host taps
 * REVEAL, the shared record `state.reveal` arrives with the server time of the
 * reveal; every phone goes black, counts 3, 2, 1 in step, then shows who was
 * killed (names only, never roles) or "Everyone survived the night".
 *
 * A phone that opens after the countdown and its result are over shows
 * nothing extra. The screen underneath is told when it is covered, so the
 * victim's attack animation waits until the countdown is closed.
 */
import { getOwn, type RoomState } from '@/game';
import { SyncedCountdown } from '@/ui/SyncedCountdown';
import type { ReactNode } from 'react';
import { REVEAL_COUNTDOWN, type CountdownTiming } from '@/ui/useSyncedCountdown';

/** The heading over the victims' names. */
export const KILLED_TITLE = 'Killed tonight';
/** The result when nobody died. */
export const NO_DEATHS_TEXT = 'Everyone survived the night';

/** The victims' display names from `players`, in the record's order. Unknown ids are skipped. */
export function revealNames(state: RoomState): string[] {
  const names: string[] = [];
  for (const id of state.reveal?.victims ?? []) {
    const record = getOwn(state.players, id);
    if (record !== undefined && typeof record.name === 'string') names.push(record.name);
  }
  return names;
}

/** The result shown after the numbers. */
export function RevealResult({ names }: { names: readonly string[] }) {
  if (names.length === 0) return <h2 className="countdown__title">{NO_DEATHS_TEXT}</h2>;
  return (
    <>
      <h2 className="countdown__title">{KILLED_TITLE}</h2>
      <ul className="countdown__names">
        {names.map((name, i) => (
          <li key={`${i}-${name}`}>{name}</li>
        ))}
      </ul>
    </>
  );
}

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
    <SyncedCountdown
      startAt={state.reveal?.at ?? null}
      offsetMs={offsetMs}
      now={now}
      timing={timing}
      label="Dawn: the night is revealed"
      result={<RevealResult names={revealNames(state)} />}
    >
      {children}
    </SyncedCountdown>
  );
}
