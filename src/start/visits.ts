/**
 * "What counts as a visit" for the Start screen's visit counter: one per browser
 * per local day, remembered in localStorage, so refreshes and going back and
 * forth do not inflate the total. When storage is unavailable (private mode,
 * blocked site data) the visit is not counted, but the total is still shown.
 */
import type { VisitCounter } from '@/net/stats';

/** localStorage key holding the local day (YYYY-MM-DD) this browser last counted a visit. */
export const VISIT_DAY_KEY = 'ww-visit-day';

/** The subset of `Storage` used here. */
export interface DayStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** `date` as a local-time day key, e.g. `2026-11-28`. */
export function localDayKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Pure decision: count a visit unless this browser already counted one today. */
export function shouldCountVisit(today: string, storedDay: string | null): boolean {
  return storedDay !== today;
}

/** `window.localStorage`, or `null` when it is missing or throws on access. */
export function browserStorage(): DayStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Decides whether this load counts as today's visit and, if it does, records
 * today first (so a refresh during the write cannot count twice).
 *
 * @returns `{ count: false }` when already counted today or storage fails;
 *   otherwise `{ count: true, previous }` with the day stored before, for `undo`.
 */
export function claimVisit(storage: DayStorage | null, today: string): { count: false } | { count: true; previous: string | null } {
  if (!storage) return { count: false };
  try {
    const previous = storage.getItem(VISIT_DAY_KEY);
    if (!shouldCountVisit(today, previous)) return { count: false };
    storage.setItem(VISIT_DAY_KEY, today);
    return { count: true, previous };
  } catch {
    return { count: false }; // can't remember it, so don't count it (avoids inflation)
  }
}

/** Puts back the day stored before a claim whose increment failed, so a later load retries. */
function undoClaim(storage: DayStorage, previous: string | null): void {
  try {
    if (previous === null) storage.removeItem(VISIT_DAY_KEY);
    else storage.setItem(VISIT_DAY_KEY, previous);
  } catch {
    // best effort
  }
}

export interface LoadVisitsOptions {
  readonly counter: VisitCounter;
  readonly storage: DayStorage | null;
  /** Today's local day key (see `localDayKey`). */
  readonly today: string;
}

/**
 * Counts this visit when it is the browser's first today, then resolves with
 * the total to show (`null` when unknown). A failed increment falls back to a
 * plain read. Rejects only when the total cannot be read at all.
 */
export async function loadVisitCount({ counter, storage, today }: LoadVisitsOptions): Promise<number | null> {
  const claim = claimVisit(storage, today);
  if (claim.count) {
    try {
      return await counter.countVisit();
    } catch {
      if (storage) undoClaim(storage, claim.previous);
    }
  }
  return counter.readVisits();
}

/** "1,284 visits" / "1 visit". */
export function formatVisits(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'visit' : 'visits'}`;
}
