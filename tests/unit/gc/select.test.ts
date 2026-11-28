/**
 * The room garbage collector's selection rules (scripts/gc/select.mjs): which
 * rooms are idle for over 12 hours and which guest accounts are stale.
 */
import { describe, expect, it } from 'vitest';
import {
  FUTURE_TOLERANCE_MS,
  MAX_GUEST_AGE_MS,
  MAX_ROOM_IDLE_MS,
  liveUserIds,
  newestActivity,
  staleGuests,
  staleRooms,
} from '../../../scripts/gc/select.mjs';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

function meta(extra: Record<string, unknown> = {}) {
  return { hostId: 'host', hostMode: 'moderating', status: 'lobby', sheriffOn: true, ...extra };
}

describe('thresholds', () => {
  it('are 12 hours for rooms, 30 days for guests and 5 minutes of clock slack', () => {
    expect(MAX_ROOM_IDLE_MS).toBe(12 * HOUR);
    expect(MAX_GUEST_AGE_MS).toBe(30 * DAY);
    expect(FUTURE_TOLERANCE_MS).toBe(5 * 60 * 1000);
  });
});

describe('staleRooms', () => {
  it('keeps a room exactly 12 hours idle and deletes one a millisecond older', () => {
    const rooms = {
      KEEP: { meta: meta({ createdAt: NOW - 20 * HOUR, lastActive: NOW - 12 * HOUR }) },
      GONE: { meta: meta({ createdAt: NOW - 20 * HOUR, lastActive: NOW - 12 * HOUR - 1 }) },
    };
    expect(staleRooms(rooms, NOW)).toEqual(['GONE']);
  });

  it('judges a room with only createdAt (made before the stamps existed) by createdAt', () => {
    const rooms = {
      AAAA: { meta: meta({ createdAt: NOW - 11 * HOUR }) },
      BBBB: { meta: meta({ createdAt: NOW - 13 * HOUR }) },
    };
    expect(staleRooms(rooms, NOW)).toEqual(['BBBB']);
  });

  it('lets any player lastSeen keep a room alive when the host has gone quiet', () => {
    const rooms = {
      K7QX: {
        meta: meta({ createdAt: NOW - 3 * DAY, lastActive: NOW - 2 * DAY }),
        players: { p1: { name: 'A', lastSeen: NOW - 2 * DAY }, p2: { name: 'B', lastSeen: NOW - HOUR } },
      },
    };
    expect(newestActivity(rooms.K7QX, NOW)).toBe(NOW - HOUR);
    expect(staleRooms(rooms, NOW)).toEqual([]);
  });

  it('deletes rooms with no usable timestamp, and survives garbage input', () => {
    const rooms = {
      NONE: { meta: meta() },
      JUNK: { meta: meta({ createdAt: 'yesterday', lastActive: null }), players: { p1: 'x', p2: { lastSeen: NaN } } },
      NULL: null,
      TEXT: 'not a room',
      LIST: [1, 2, 3],
      NEG: { meta: meta({ createdAt: -5, lastActive: 0 }) },
    };
    expect(staleRooms(rooms, NOW)).toEqual(['JUNK', 'LIST', 'NEG', 'NONE', 'NULL', 'TEXT']);
    for (const junk of [null, undefined, 7, 'rooms', [], true]) expect(staleRooms(junk, NOW)).toEqual([]);
  });

  it('ignores future-dated stamps, so a fast clock or a forged value cannot keep a room alive', () => {
    const rooms = {
      FAKE: { meta: meta({ createdAt: NOW + 365 * DAY }) },
      SLOW: { meta: meta({ createdAt: NOW - 13 * HOUR, lastActive: NOW + FUTURE_TOLERANCE_MS + 1 }) },
      SKEW: { meta: meta({ createdAt: NOW - 13 * HOUR }), players: { p1: { lastSeen: NOW + FUTURE_TOLERANCE_MS } } },
    };
    expect(staleRooms(rooms, NOW)).toEqual(['FAKE', 'SLOW']);
  });

  it('never returns a key that is not one plain path segment', () => {
    const rooms = { 'A/B': { meta: meta() }, '.sv': {}, OKAY: {} };
    expect(staleRooms(rooms, NOW)).toEqual(['OKAY']);
  });

  it('honours a custom idle limit and refuses a bad clock rather than deleting everything', () => {
    const rooms = { AAAA: { meta: meta({ createdAt: NOW - 2 * HOUR }) } };
    expect(staleRooms(rooms, NOW, HOUR)).toEqual(['AAAA']);
    expect(() => staleRooms(rooms, Number.NaN)).toThrow(TypeError);
    expect(() => staleRooms(rooms, NOW, 0)).toThrow(TypeError);
    expect(() => staleRooms(rooms, '1' as unknown as number)).toThrow(TypeError);
  });
});

describe('liveUserIds', () => {
  const rooms = {
    LIVE: { meta: meta({ hostId: 'h1', createdAt: NOW }), players: { p1: { name: 'A' }, p2: { name: 'B' } } },
    DEAD: { meta: meta({ hostId: 'h2', createdAt: NOW - 2 * DAY }), players: { p3: { name: 'C' } } },
    ODD: { meta: { hostId: 42 }, players: 'nope' },
  };

  it('lists the hosts and players of the rooms that are not being deleted', () => {
    const stale = staleRooms(rooms, NOW);
    expect(stale).toEqual(['DEAD', 'ODD']);
    expect([...liveUserIds(rooms, stale)].sort()).toEqual(['h1', 'p1', 'p2']);
  });

  it('treats every room as live without a stale list, and survives garbage', () => {
    expect([...liveUserIds(rooms)].sort()).toEqual(['h1', 'h2', 'p1', 'p2', 'p3']);
    for (const junk of [null, 3, 'x', []]) expect(liveUserIds(junk).size).toBe(0);
  });
});

describe('staleGuests', () => {
  const iso = (ms: number) => new Date(ms).toUTCString(); // the Admin SDK's format
  function guest(uid: string, lastSignIn: number, extra: Record<string, unknown> = {}) {
    return {
      uid,
      providerData: [],
      metadata: { creationTime: iso(lastSignIn - DAY), lastSignInTime: iso(lastSignIn), lastRefreshTime: null },
      ...extra,
    };
  }

  it('keeps a guest exactly 30 days old and deletes one a second older', () => {
    const users = [guest('keep', NOW - 30 * DAY), guest('gone', NOW - 30 * DAY - 1000)];
    expect(staleGuests(users, new Set(), NOW)).toEqual(['gone']);
  });

  it('never selects an account with a linked provider, or a malformed one', () => {
    const old = NOW - 90 * DAY;
    const users = [
      guest('google', old, { providerData: [{ providerId: 'google.com', uid: 'g1' }] }),
      guest('noProviderData', old, { providerData: undefined }),
      guest('anon', old),
      { uid: 'noMeta', providerData: [] },
      { uid: 'badTimes', providerData: [], metadata: { creationTime: 'soon', lastSignInTime: null } },
      { providerData: [], metadata: { creationTime: iso(old) } },
      null,
      'user',
    ];
    expect(staleGuests(users, new Set(), NOW)).toEqual(['anon']);
  });

  it('keeps guests that are in a live room, however old', () => {
    const users = [guest('host1', NOW - 99 * DAY), guest('p1', NOW - 99 * DAY), guest('other', NOW - 99 * DAY)];
    expect(staleGuests(users, new Set(['host1', 'p1']), NOW)).toEqual(['other']);
  });

  it('falls back to creationTime, and counts a recent token refresh as activity', () => {
    const users = [
      { uid: 'neverSignedIn', providerData: [], metadata: { creationTime: iso(NOW - 31 * DAY), lastSignInTime: null } },
      { uid: 'newish', providerData: [], metadata: { creationTime: iso(NOW - 2 * DAY) } },
      guest('refreshing', NOW - 200 * DAY, {
        metadata: { creationTime: iso(NOW - 201 * DAY), lastSignInTime: iso(NOW - 200 * DAY), lastRefreshTime: iso(NOW - DAY) },
      }),
    ];
    expect(staleGuests(users, new Set(), NOW)).toEqual(['neverSignedIn']);
  });

  it('survives garbage and refuses a bad clock', () => {
    for (const junk of [null, undefined, 5, {}]) expect(staleGuests(junk, new Set(), NOW)).toEqual([]);
    expect(() => staleGuests([], new Set(), Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });
});
