/**
 * The public visit counter on the Start screen: one number at `stats/visits`.
 *
 * Kept apart from `RoomBackend` on purpose: it is the only data anyone can read
 * or write without signing in, and the only write allowed is "+1" (enforced by
 * `database.rules.json`, not by this code). No user-provided value is ever
 * written; nothing about rooms is reachable through it.
 */

/** Database path of the running visit total. */
export const VISITS_PATH = 'stats/visits';

/** The visit counter both backends implement. Neither call needs `signIn`. */
export interface VisitCounter {
  /** The current total, or `null` when nothing has been counted yet (or the stored value is not a count). */
  readVisits(): Promise<number | null>;
  /**
   * Atomically adds one visit and resolves with the total afterwards (which may
   * already include other visitors' bumps). Rejects with a `BackendError` when
   * the write is refused.
   */
  countVisit(): Promise<number | null>;
}

/** A stored visit total as a number, or `null` for anything that is not a non-negative safe integer. */
export function parseVisitCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}
