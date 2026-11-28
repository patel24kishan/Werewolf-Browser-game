/**
 * The garbage collector's runner (scripts/gc/run.mjs) on fake Admin SDK
 * services: what it deletes, that it only ever writes under /rooms, dry runs,
 * paging and batching, and that it never prints secrets.
 */
import { describe, expect, it } from 'vitest';
import { DELETE_BATCH_SIZE, checkDatabaseUrl, runGc, safeMessage, type GcAuth, type GcDatabase } from '../../../scripts/gc/run.mjs';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const iso = (ms: number) => new Date(ms).toUTCString();

function fakeDb(rooms: unknown) {
  const refs: string[] = [];
  const updates: Array<Record<string, null>> = [];
  const db: GcDatabase = {
    ref(path) {
      refs.push(path);
      return {
        get: async () => ({ val: () => rooms }),
        update: async (values) => void updates.push(values),
      };
    },
  };
  return { db, refs, updates };
}

function fakeAuth(pages: unknown[][]) {
  const listed: Array<{ max: number; token?: string }> = [];
  const deleted: string[][] = [];
  const auth: GcAuth = {
    async listUsers(max, token) {
      listed.push({ max, token });
      const index = token === undefined ? 0 : Number(token);
      return { users: pages[index] ?? [], pageToken: index + 1 < pages.length ? String(index + 1) : undefined };
    },
    async deleteUsers(uids) {
      deleted.push(uids);
      return { successCount: uids.length, failureCount: 0 };
    },
  };
  return { auth, listed, deleted };
}

const guest = (uid: string, lastSignIn: number) => ({
  uid,
  providerData: [],
  metadata: { creationTime: iso(lastSignIn), lastSignInTime: iso(lastSignIn) },
});

const ROOMS = {
  LIVE: { meta: { hostId: 'h1', createdAt: NOW - DAY, lastActive: NOW - HOUR }, players: { p1: { name: 'A' } } },
  IDLE: { meta: { hostId: 'h2', createdAt: NOW - DAY, lastActive: NOW - 13 * HOUR }, players: { p2: { name: 'B' } } },
  OLD1: { meta: { hostId: 'h3', createdAt: NOW - 5 * DAY } },
};

describe('runGc', () => {
  it('deletes idle rooms in one update on the /rooms ref, then stale guests not in live rooms', async () => {
    const { db, refs, updates } = fakeDb(ROOMS);
    const old = NOW - 40 * DAY;
    const { auth, deleted } = fakeAuth([[guest('h1', old), guest('p1', old), guest('h2', old), guest('fresh', NOW - DAY)]]);
    const lines: string[] = [];
    const result = await runGc({ db, auth, now: NOW, log: (l) => lines.push(l) });
    expect(refs).toEqual(['rooms']); // never the root, never /stats
    expect(updates).toEqual([{ IDLE: null, OLD1: null }]);
    expect(deleted).toEqual([['h2']]); // h1 and p1 are in a live room; fresh signed in yesterday
    expect(result).toMatchObject({ staleRooms: ['IDLE', 'OLD1'], guestsScanned: 4, staleGuests: 1, guestsDeleted: 1 });
    expect(lines.join('\n')).toContain('2 idle for over 12h');
    for (const code of ['IDLE', 'OLD1']) expect(lines.join('\n')).not.toContain(code); // logs may be public
    for (const uid of ['h1', 'h2', 'p1', 'fresh']) expect(lines.join('\n')).not.toContain(uid);
  });

  it('deletes nothing on a dry run but reports the same selection', async () => {
    const { db, updates } = fakeDb(ROOMS);
    const { auth, deleted } = fakeAuth([[guest('gone', NOW - 40 * DAY)]]);
    const lines: string[] = [];
    const result = await runGc({ db, auth, now: NOW, dryRun: true, log: (l) => lines.push(l) });
    expect(updates).toEqual([]);
    expect(deleted).toEqual([]);
    expect(result).toMatchObject({ staleRooms: ['IDLE', 'OLD1'], staleGuests: 1, guestsDeleted: 0 });
    expect(lines.every((l) => l.startsWith('gc [dry run]:'))).toBe(true);
  });

  it('writes nothing when no room is idle, and handles an empty database', async () => {
    const { db, updates } = fakeDb(null);
    const { auth } = fakeAuth([[]]);
    const result = await runGc({ db, auth, now: NOW, log: () => undefined });
    expect(updates).toEqual([]);
    expect(result.staleRooms).toEqual([]);
  });

  it('pages through every user and deletes in batches of at most 1000, pausing between calls', async () => {
    const old = NOW - 40 * DAY;
    const pages = [0, 1, 2].map((p) => Array.from({ length: 1000 }, (_, i) => guest(`u${p}-${i}`, old)));
    pages.push([guest('last', old)]);
    const { db } = fakeDb({});
    const { auth, listed, deleted } = fakeAuth(pages);
    const pauses: number[] = [];
    const result = await runGc({ db, auth, now: NOW, log: () => undefined, pause: async (ms) => void pauses.push(ms) });
    expect(listed.map((l) => l.max)).toEqual([1000, 1000, 1000, 1000]);
    expect(listed.map((l) => l.token)).toEqual([undefined, '1', '2', '3']);
    expect(DELETE_BATCH_SIZE).toBe(1000);
    expect(deleted.map((b) => b.length)).toEqual([1000, 1000, 1000, 1]);
    expect(pauses).toHaveLength(3);
    expect(result.guestsDeleted).toBe(3001);
  });

  it('reports failed deletions so the job can exit non-zero', async () => {
    const { db } = fakeDb({});
    const { auth } = fakeAuth([[guest('a', NOW - 40 * DAY)]]);
    auth.deleteUsers = async () => ({ successCount: 0, failureCount: 1 });
    expect((await runGc({ db, auth, now: NOW, log: () => undefined })).guestFailures).toBe(1);
  });
});

describe('run.mjs helpers', () => {
  it('accepts only https Realtime Database URLs', () => {
    expect(checkDatabaseUrl('https://demo-default-rtdb.europe-west1.firebasedatabase.app/')).toBe(
      'https://demo-default-rtdb.europe-west1.firebasedatabase.app',
    );
    expect(checkDatabaseUrl('https://demo.firebaseio.com')).toBe('https://demo.firebaseio.com');
    for (const bad of ['', undefined, 'http://demo.firebaseio.com', 'https://evil.example/firebaseio.com', 'https://u:p@demo.firebaseio.com']) {
      expect(checkDatabaseUrl(bad)).toBeNull();
    }
  });

  it('never prints key material in an error message', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEabc123secret\n-----END PRIVATE KEY-----\n';
    const raw = JSON.stringify({ private_key: key, private_key_id: 'abcdef0123456789' });
    const error = new Error(`Failed to parse ${raw} and ${key} id abcdef0123456789`);
    const text = safeMessage(error, [raw, key, 'abcdef0123456789']);
    expect(text).not.toContain('MIIEabc123secret');
    expect(text).not.toContain('abcdef0123456789');
    expect(safeMessage(new Error(`bad ${key}`))).not.toContain('MIIEabc123secret');
    expect(safeMessage('not an error')).toBe('unknown error');
  });
});
