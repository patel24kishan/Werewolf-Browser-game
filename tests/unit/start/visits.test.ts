/** Once-per-day visit counting (src/start/visits.ts): pure decision, storage handling, loading. */
import { describe, expect, it, vi } from 'vitest';
import type { VisitCounter } from '@/net';
import {
  VISIT_DAY_KEY,
  claimVisit,
  formatVisits,
  loadVisitCount,
  localDayKey,
  shouldCountVisit,
  type DayStorage,
} from '@/start/visits';

const TODAY = '2026-11-28';
const YESTERDAY = '2026-11-27';

/** A Map-backed storage; `fail` makes every call throw (private mode, blocked site data). */
function memoryStorage(initial: Record<string, string> = {}, fail: 'none' | 'get' | 'set' = 'none'): DayStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => {
      if (fail === 'get') throw new Error('SecurityError');
      return data.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (fail === 'set') throw new Error('QuotaExceededError');
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function fakeCounter(total: number): VisitCounter & { countVisit: ReturnType<typeof vi.fn>; readVisits: ReturnType<typeof vi.fn> } {
  let n = total;
  return {
    countVisit: vi.fn(async () => ++n),
    readVisits: vi.fn(async () => n),
  };
}

describe('shouldCountVisit', () => {
  it('counts a first-ever visit', () => {
    expect(shouldCountVisit(TODAY, null)).toBe(true);
  });

  it('counts the first visit of a new day', () => {
    expect(shouldCountVisit(TODAY, YESTERDAY)).toBe(true);
  });

  it('does not count a second visit on the same day', () => {
    expect(shouldCountVisit(TODAY, TODAY)).toBe(false);
  });
});

describe('localDayKey', () => {
  it('formats the local date as YYYY-MM-DD with zero padding', () => {
    expect(localDayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDayKey(new Date(2026, 10, 28, 0, 0))).toBe('2026-11-28');
  });
});

describe('claimVisit', () => {
  it('claims a new day and stores it', () => {
    const storage = memoryStorage({ [VISIT_DAY_KEY]: YESTERDAY });
    expect(claimVisit(storage, TODAY)).toEqual({ count: true, previous: YESTERDAY });
    expect(storage.data.get(VISIT_DAY_KEY)).toBe(TODAY);
  });

  it('does not claim the same day twice', () => {
    const storage = memoryStorage();
    expect(claimVisit(storage, TODAY).count).toBe(true);
    expect(claimVisit(storage, TODAY).count).toBe(false);
  });

  it('does not count when storage is missing or throws', () => {
    expect(claimVisit(null, TODAY).count).toBe(false);
    expect(claimVisit(memoryStorage({}, 'get'), TODAY).count).toBe(false);
    expect(claimVisit(memoryStorage({}, 'set'), TODAY).count).toBe(false);
  });
});

describe('loadVisitCount', () => {
  it('counts the first visit of the day and returns the new total', async () => {
    const counter = fakeCounter(1283);
    const storage = memoryStorage();
    expect(await loadVisitCount({ counter, storage, today: TODAY })).toBe(1284);
    expect(counter.countVisit).toHaveBeenCalledTimes(1);
  });

  it('only reads on later loads the same day (refreshes do not inflate)', async () => {
    const counter = fakeCounter(10);
    const storage = memoryStorage();
    for (let i = 0; i < 3; i++) await loadVisitCount({ counter, storage, today: TODAY });
    expect(counter.countVisit).toHaveBeenCalledTimes(1);
    expect(counter.readVisits).toHaveBeenCalledTimes(2);
    expect(await loadVisitCount({ counter, storage, today: '2026-11-29' })).toBe(12);
  });

  it('reads without counting when storage fails', async () => {
    const counter = fakeCounter(7);
    expect(await loadVisitCount({ counter, storage: memoryStorage({}, 'set'), today: TODAY })).toBe(7);
    expect(await loadVisitCount({ counter, storage: null, today: TODAY })).toBe(7);
    expect(counter.countVisit).not.toHaveBeenCalled();
  });

  it('falls back to a read and un-claims the day when the increment fails', async () => {
    const counter = fakeCounter(5);
    counter.countVisit.mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
    const storage = memoryStorage({ [VISIT_DAY_KEY]: YESTERDAY });
    expect(await loadVisitCount({ counter, storage, today: TODAY })).toBe(5);
    expect(storage.data.get(VISIT_DAY_KEY)).toBe(YESTERDAY); // the next load retries
    const fresh = memoryStorage();
    counter.countVisit.mockRejectedValueOnce(new Error('offline'));
    await loadVisitCount({ counter, storage: fresh, today: TODAY });
    expect(fresh.data.has(VISIT_DAY_KEY)).toBe(false);
  });

  it('rejects when the total cannot be read at all', async () => {
    const counter = fakeCounter(0);
    counter.readVisits.mockRejectedValueOnce(new Error('offline'));
    await expect(loadVisitCount({ counter, storage: memoryStorage({ [VISIT_DAY_KEY]: TODAY }), today: TODAY })).rejects.toThrow('offline');
  });
});

describe('formatVisits', () => {
  it('uses en-US grouping and the singular for one', () => {
    expect(formatVisits(1284)).toBe('1,284 visits');
    expect(formatVisits(1)).toBe('1 visit');
    expect(formatVisits(0)).toBe('0 visits');
    expect(formatVisits(1234567)).toBe('1,234,567 visits');
  });
});
