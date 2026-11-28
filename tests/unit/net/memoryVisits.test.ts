/** MemoryBackend's visit counter (`stats/visits`): increment, read and cross-tab ordering. */
import { afterEach, describe, expect, it } from 'vitest';
import { BackendError, VISITS_PATH, parseVisitCount } from '@/net';
import { TabPool, waitFor } from '../../helpers/net';

let pool = new TabPool();
afterEach(async () => {
  await pool.closeAll();
  pool = new TabPool();
});

async function errorCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof BackendError ? error.code : 'other';
  }
}

describe('parseVisitCount', () => {
  it('accepts non-negative safe integers only', () => {
    expect(parseVisitCount(0)).toBe(0);
    expect(parseVisitCount(1284)).toBe(1284);
    for (const bad of [null, undefined, -1, 1.5, NaN, Infinity, '3', {}, [], true, Number.MAX_SAFE_INTEGER + 1]) {
      expect(parseVisitCount(bad)).toBeNull();
    }
  });
});

describe('MemoryBackend visit counter', () => {
  it('reads null before the first visit, then counts up by one', async () => {
    const db = pool.open('a');
    expect(await db.readVisits()).toBeNull();
    expect(await db.countVisit()).toBe(1);
    expect(await db.countVisit()).toBe(2);
    expect(await db.readVisits()).toBe(2);
    expect(await db.read(VISITS_PATH)).toBe(2);
  });

  it('counts and reads without signIn', async () => {
    const db = pool.open('a');
    expect(await db.countVisit()).toBe(1);
    expect(await db.readVisits()).toBe(1);
  });

  it('only touches stats/visits', async () => {
    const db = pool.open('a');
    await db.update({ 'rooms/K7QX/sheriff': 'p1' });
    await db.countVisit();
    expect(await db.read('rooms')).toEqual({ K7QX: { sheriff: 'p1' } });
    expect(await db.read('stats')).toEqual({ visits: 1 });
  });

  it('does not let another tab forge the counted value', async () => {
    // A follower's countVisit carries no value: the leader computes current + 1.
    const leader = pool.open('a');
    await leader.whenReady();
    const follower = pool.open('b');
    await follower.whenReady();
    await leader.update({ [VISITS_PATH]: 10 });
    expect(await follower.countVisit()).toBe(11);
    expect(await leader.readVisits()).toBe(11);
  });

  it('rejects when the stored value is not a count, leaving it unchanged', async () => {
    const db = pool.open('a');
    await db.update({ [VISITS_PATH]: 'lots' });
    expect(await errorCode(db.countVisit())).toBe('rejected');
    expect(await db.read(VISITS_PATH)).toBe('lots');
    expect(await db.readVisits()).toBeNull();
  });

  it('never loses a bump when several tabs count at once', async () => {
    const a = pool.open('a');
    const b = pool.open('b');
    const c = pool.open('c');
    await Promise.all([a.whenReady(), b.whenReady(), c.whenReady()]);
    await Promise.all([a, b, c, a, b, c].map((tab) => tab.countVisit()));
    // Every tab converges on 6 (a follower may apply the last commit a moment later).
    for (const tab of [a, b, c]) await waitFor(async () => (await tab.readVisits()) === 6, 3000, 'all six bumps');
  });
});
