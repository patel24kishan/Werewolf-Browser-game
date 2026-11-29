'use client';
/**
 * Bugfix A2: the deal countdown on every phone. When the host deals, the
 * shared record `state.deal` arrives with the server time of the deal; every
 * phone (players, a playing host, a moderating host) goes black and counts
 * 3, 2, 1 in step, then the screen underneath is there: the card face down,
 * or the host's Sheriff step or dashboard. It is A1's synced countdown with
 * `DEAL_COUNTDOWN` (no result phase).
 *
 * A phone that opens after the countdown shows nothing extra. Once a reveal
 * has happened (it always comes after the deal, which clears it) the deal
 * countdown is off, so the two never show together.
 *
 * **For A3** (the card's arrival animation): the screen underneath gets
 * `arrival.arrivedLive`, true once this phone has watched the deal countdown
 * finish (`useDealArrival`), false on a phone that loaded after it.
 */
import type { ReactNode } from 'react';
import { useState } from 'react';
import type { RoomState } from '@/game';
import { SyncedCountdown } from '@/ui/SyncedCountdown';
import { DEAL_COUNTDOWN, type CountdownTiming } from '@/ui/useSyncedCountdown';

/** The countdown dialog's accessible name. */
export const DEAL_TITLE = 'Dealing the cards';

/** What the screen under the deal countdown learns about the card's arrival. */
export interface DealArrival {
  /**
   * True once this phone has watched the deal countdown cover the screen and
   * finish (the card "just arrived"): the cue for A3's arrival animation. False
   * while the countdown shows, on a phone that loaded after it (a refresh), and
   * with no deal. It stays true for this deal while the screen stays mounted.
   */
  readonly arrivedLive: boolean;
  /** The deal this is about (`state.deal.at`, server time), or null. A3 can key "once per deal" on it. */
  readonly dealAt: number | null;
}

/**
 * The server time the deal countdown starts at: `state.deal.at`, or null when
 * there is no deal record or a reveal has happened since (so the deal and
 * reveal countdowns never show at the same time).
 */
export function dealCountdownStart(state: RoomState): number | null {
  if (state.reveal !== null) return null;
  return state.deal?.at ?? null;
}

/**
 * Whether this phone saw the countdown for `dealAt` finish live: true once
 * `covered` has been true and then turned false for the same deal. A new
 * `dealAt` starts over (keeping "seen covering" if it is covering right now, so
 * a corrected time for the same deal, e.g. Firebase replacing its local
 * estimate with the server's value, does not lose the arrival).
 */
export function useDealArrival(covered: boolean, dealAt: number | null): boolean {
  const [state, setState] = useState(() => ({ dealAt, sawCover: covered, arrived: false }));
  let next = state;
  if (state.dealAt !== dealAt) next = { dealAt, sawCover: covered, arrived: false };
  else if (covered && !state.sawCover) next = { ...state, sawCover: true };
  else if (!covered && state.sawCover && !state.arrived) next = { ...state, arrived: true };
  // Adjusting state during render (no effect): the right value shows in the same frame.
  if (next !== state) setState(next);
  return dealAt !== null && next.arrived;
}

/** Runs `useDealArrival` inside the countdown, where `covered` is known. */
function Arrival({
  covered,
  dealAt,
  children,
}: {
  covered: boolean;
  dealAt: number | null;
  children: (covered: boolean, arrival: DealArrival) => ReactNode;
}) {
  const arrivedLive = useDealArrival(covered, dealAt);
  return <>{children(covered, { arrivedLive, dealAt })}</>;
}

export interface DealCountdownProps {
  state: RoomState;
  /** `RoomView.serverTimeOffset` (missing reads as 0). */
  offsetMs?: number;
  /** This phone's clock (tests). Default `Date.now`. */
  now?: () => number;
  /** Default `DEAL_COUNTDOWN`. */
  timing?: CountdownTiming;
  /** The screen underneath; `covered` is true while the countdown shows. */
  children: (covered: boolean, arrival: DealArrival) => ReactNode;
}

/** Wraps a screen after the deal with the deal countdown for `state.deal`. */
export function DealCountdown({ state, offsetMs, now, timing = DEAL_COUNTDOWN, children }: DealCountdownProps) {
  const dealAt = state.deal?.at ?? null;
  return (
    <SyncedCountdown startAt={dealCountdownStart(state)} offsetMs={offsetMs} now={now} timing={timing} label={DEAL_TITLE}>
      {(covered) => (
        <Arrival covered={covered} dealAt={dealAt}>
          {children}
        </Arrival>
      )}
    </SyncedCountdown>
  );
}
