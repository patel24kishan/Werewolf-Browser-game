'use client';
/**
 * A 3-2-1 countdown that every phone in a room runs in step (bugfix A1, and
 * the deal countdown A2 reuses it).
 *
 * **Sync.** The host writes a start time with the database's clock
 * (`SERVER_TIMESTAMP`). Each phone estimates that clock as
 * `Date.now() + offset`, where the offset is the backend's own measurement
 * (`RoomView.serverTimeOffset`, from Firebase `.info/serverTimeOffset`). The
 * phase is always computed from that estimate, never counted from when this
 * phone happened to receive the record, so phones with different local clocks
 * (or a phone that loads half way through) still switch numbers together.
 *
 * **Timeline** (server time, `t0 = startAt + leadInMs`):
 *
 * | Server time                              | Phase              |
 * |------------------------------------------|--------------------|
 * | before `startAt - MAX_START_AHEAD_MS`    | `idle` (ignored)   |
 * | until `t0`                               | `lead` (black)     |
 * | `t0 + k·stepMs` … for k = 0 … from − 1   | `count` from … 1   |
 * | `t0 + from·stepMs`, for `resultMs`       | `result`           |
 * | after that                               | `done`             |
 *
 * The lead-in gives a slower phone time to receive the record before "3".
 */
import { useEffect, useState } from 'react';

/** How a countdown is timed. All values in ms except `from`. */
export interface CountdownTiming {
  /** Black screen before the first number, so slower phones catch up. */
  readonly leadInMs: number;
  /** How long each number shows. */
  readonly stepMs: number;
  /** The first number (counts down to 1). */
  readonly from: number;
  /** How long the result shows after the numbers (0: straight to `done`). */
  readonly resultMs: number;
}

/**
 * The reveal countdown (A1): 0.5 s lead-in, 3-2-1 one second each, then
 * straight to each phone's own screen (no result phase, no list of names):
 * a victim's killed card with its attack, everyone else's own card.
 */
export const REVEAL_COUNTDOWN: CountdownTiming = { leadInMs: 500, stepMs: 1000, from: 3, resultMs: 0 };

/**
 * The deal countdown (A2): the same 0.5 s lead-in and 3-2-1, then straight to
 * the card (no result phase). 3.5 s in all from the deal.
 */
export const DEAL_COUNTDOWN: CountdownTiming = { leadInMs: 500, stepMs: 1000, from: 3, resultMs: 0 };

/**
 * A start time further ahead than this (on this phone's estimate of the server
 * clock) is ignored rather than waited for: it can only come from a broken
 * clock estimate or bad data, and a black screen that never ends is worse than
 * no countdown.
 */
export const MAX_START_AHEAD_MS = 5000;

/** Where a countdown is. */
export type CountdownPhase =
  | { readonly kind: 'idle' }
  | { readonly kind: 'lead' }
  | { readonly kind: 'count'; readonly value: number }
  | { readonly kind: 'result' }
  | { readonly kind: 'done' };

const IDLE: CountdownPhase = { kind: 'idle' };

/** The total length of a countdown from `startAt` (lead-in, numbers and result). */
export function countdownLengthMs(timing: CountdownTiming): number {
  return timing.leadInMs + timing.from * timing.stepMs + timing.resultMs;
}

/**
 * The phase at server time `serverNow` for a countdown that starts at
 * `startAt` (also server time), and the server time of the next change (null
 * when nothing more will change). Pure: no clock is read here.
 */
export function countdownAt(
  serverNow: number,
  startAt: number,
  timing: CountdownTiming,
): { phase: CountdownPhase; nextAt: number | null } {
  if (!Number.isFinite(serverNow) || !Number.isFinite(startAt)) return { phase: IDLE, nextAt: null };
  if (startAt - serverNow > MAX_START_AHEAD_MS) return { phase: IDLE, nextAt: startAt - MAX_START_AHEAD_MS };
  const t0 = startAt + timing.leadInMs;
  if (serverNow < t0) return { phase: { kind: 'lead' }, nextAt: t0 };
  const countEnd = t0 + timing.from * timing.stepMs;
  if (serverNow < countEnd) {
    const k = Math.floor((serverNow - t0) / timing.stepMs);
    return { phase: { kind: 'count', value: timing.from - k }, nextAt: t0 + (k + 1) * timing.stepMs };
  }
  const end = countEnd + timing.resultMs;
  if (serverNow < end) return { phase: { kind: 'result' }, nextAt: end };
  return { phase: { kind: 'done' }, nextAt: null };
}

function samePhase(a: CountdownPhase, b: CountdownPhase): boolean {
  return a.kind === b.kind && (a.kind !== 'count' || (b.kind === 'count' && a.value === b.value));
}

/** Options for `useSyncedCountdown`; all injectable for tests. */
export interface SyncedCountdownOptions {
  /** Ms to add to `now()` to get the server's clock (`RoomView.serverTimeOffset`). Default 0. */
  readonly offsetMs?: number;
  /** This phone's clock. Default `Date.now`. */
  readonly now?: () => number;
  /** Default `REVEAL_COUNTDOWN`. */
  readonly timing?: CountdownTiming;
}

/**
 * The live phase of the countdown that starts at server time `startAt`
 * (`idle` while it is null). Re-renders exactly at each change, with timers
 * aimed at the next boundary on the server clock. A phone that mounts after
 * the countdown is over gets `done` straight away, with no flash of numbers.
 */
export function useSyncedCountdown(startAt: number | null, options: SyncedCountdownOptions = {}): CountdownPhase {
  const offsetMs = Number.isFinite(options.offsetMs) ? (options.offsetMs as number) : 0;
  const now = options.now ?? Date.now;
  const { leadInMs, stepMs, from, resultMs } = options.timing ?? REVEAL_COUNTDOWN;
  const key = `${startAt}|${offsetMs}|${leadInMs}|${stepMs}|${from}|${resultMs}`;

  const read = (): CountdownPhase =>
    startAt === null ? IDLE : countdownAt(now() + offsetMs, startAt, { leadInMs, stepMs, from, resultMs }).phase;

  const [state, setState] = useState(() => ({ key, phase: read() }));
  let current = state;
  if (state.key !== key) {
    // A new start time (or offset): recompute now, during render, so a stale phase never shows.
    current = { key, phase: read() };
    setState(current);
  }

  useEffect(() => {
    if (startAt === null) return;
    const timing = { leadInMs, stepMs, from, resultMs };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const serverNow = now() + offsetMs;
      const { phase, nextAt } = countdownAt(serverNow, startAt, timing);
      setState((s) => (s.key === key && samePhase(s.phase, phase) ? s : { key, phase }));
      if (nextAt !== null) timer = setTimeout(schedule, Math.max(0, nextAt - serverNow));
    };
    // Check once right away (time may have passed since the render), then aim at each boundary.
    timer = setTimeout(schedule, 0);
    return () => clearTimeout(timer);
  }, [key, startAt, offsetMs, now, leadInMs, stepMs, from, resultMs]);

  return current.phase;
}
