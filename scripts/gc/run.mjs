// Room garbage collector, run once a day by .github/workflows/gc-rooms.yml (see README.md here).
//
//   node scripts/gc/run.mjs [--dry-run]
//
// Env: FIREBASE_SERVICE_ACCOUNT (the service-account key JSON, as a string) and
// FIREBASE_DATABASE_URL. Needs `firebase-admin`, which is installed only in CI
// (it is not a dependency of the app).
//
// 1. Reads /rooms once and deletes every room idle for over 12 hours, in one
//    update on the /rooms ref (`{ CODE: null, ... }`). Nothing outside /rooms is
//    ever written: /stats (the visit counter) is never touched.
// 2. Pages through Auth users and deletes anonymous guests not seen for 30 days
//    that are not in any room still alive.
//
// Logs only counts and room codes: never the key, tokens, uids or config.
// Exits non-zero on any failure. `--dry-run` logs what it would delete and
// deletes nothing.
import { pathToFileURL } from 'node:url';
import { liveUserIds, staleGuests, staleRooms } from './select.mjs';

/** Users per `listUsers` page (the Admin SDK maximum). */
export const LIST_PAGE_SIZE = 1000;
/** Uids per `deleteUsers` call (the Admin SDK maximum). */
export const DELETE_BATCH_SIZE = 1000;
/** Pause between `deleteUsers` calls: the endpoint is rate limited to about one call per second. */
export const DELETE_PAUSE_MS = 1100;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The collector itself, on injected services so it can be tested without
 * Firebase. `db` needs `ref('rooms')` with `get()` and `update()`; `auth`
 * needs `listUsers(max, pageToken)` and `deleteUsers(uids)`.
 *
 * @returns {Promise<{ staleRooms: string[], guestsScanned: number, staleGuests: number, guestsDeleted: number, guestFailures: number }>}
 */
export async function runGc({ db, auth, now = Date.now(), dryRun = false, log = console.log, pause = sleep }) {
  const prefix = dryRun ? 'gc [dry run]:' : 'gc:';
  const roomsRef = db.ref('rooms');
  const rooms = (await roomsRef.get()).val() ?? {};
  const roomCount = rooms && typeof rooms === 'object' ? Object.keys(rooms).length : 0;
  const stale = staleRooms(rooms, now);
  // Counts only: Actions logs may be public, and a room code is enough to enter a lobby.
  log(`${prefix} ${roomCount} room(s), ${stale.length} idle for over 12h`);
  if (!dryRun && stale.length > 0) {
    // Relative keys on the /rooms ref: a code can only ever name rooms/{code}.
    await roomsRef.update(Object.fromEntries(stale.map((code) => [code, null])));
    log(`${prefix} deleted ${stale.length} room(s)`);
  }

  const live = liveUserIds(rooms, stale);
  const doomed = [];
  let scanned = 0;
  let pageToken;
  do {
    const page = await auth.listUsers(LIST_PAGE_SIZE, pageToken);
    const users = Array.isArray(page?.users) ? page.users : [];
    scanned += users.length;
    doomed.push(...staleGuests(users, live, now));
    pageToken = typeof page?.pageToken === 'string' && page.pageToken !== '' ? page.pageToken : undefined;
  } while (pageToken);
  log(`${prefix} ${scanned} account(s), ${doomed.length} anonymous guest(s) unseen for over 30 days and in no live room`);

  let deleted = 0;
  let failures = 0;
  if (!dryRun) {
    for (let i = 0; i < doomed.length; i += DELETE_BATCH_SIZE) {
      if (i > 0) await pause(DELETE_PAUSE_MS);
      const result = await auth.deleteUsers(doomed.slice(i, i + DELETE_BATCH_SIZE));
      deleted += Number(result?.successCount) || 0;
      failures += Number(result?.failureCount) || 0;
    }
    log(`${prefix} deleted ${deleted} guest account(s)${failures ? `, ${failures} failed` : ''}`);
  }
  return { staleRooms: stale, guestsScanned: scanned, staleGuests: doomed.length, guestsDeleted: deleted, guestFailures: failures };
}

/** Accepts only a Realtime Database URL (https, *.firebaseio.com or *.firebasedatabase.app). */
export function checkDatabaseUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    return null;
  }
  const okHost = url.hostname.endsWith('.firebaseio.com') || url.hostname.endsWith('.firebasedatabase.app');
  return url.protocol === 'https:' && okHost && !url.username && !url.password ? url.origin : null;
}

/** An error message safe to print: the key material is cut out, and it is kept short. */
export function safeMessage(error, secrets = []) {
  let text = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
  const code = error && typeof error === 'object' && typeof error.code === 'string' ? ` (${error.code})` : '';
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 8) text = text.split(secret).join('[redacted]');
  }
  text = text.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted]');
  return `${text.slice(0, 300)}${code}`;
}

async function main() {
  const dryRun = process.argv.slice(2).includes('--dry-run');
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT ?? '';
  const secrets = [raw];
  let app = null;
  let deleteApp = null;
  try {
    const databaseURL = checkDatabaseUrl(process.env.FIREBASE_DATABASE_URL);
    if (!raw.trim()) throw new Error('FIREBASE_SERVICE_ACCOUNT is not set.');
    if (!databaseURL) throw new Error('FIREBASE_DATABASE_URL is not set or is not a Realtime Database https URL.');
    let account;
    try {
      account = JSON.parse(raw);
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT is not valid JSON.'); // never echo the content
    }
    if (!account || typeof account !== 'object' || typeof account.private_key !== 'string') {
      throw new Error('FIREBASE_SERVICE_ACCOUNT is not a service-account key.');
    }
    secrets.push(account.private_key, account.private_key_id);

    const adminApp = await import('firebase-admin/app');
    const { getDatabase } = await import('firebase-admin/database');
    const { getAuth } = await import('firebase-admin/auth');
    deleteApp = adminApp.deleteApp;
    app = adminApp.initializeApp({ credential: adminApp.cert(account), databaseURL }, 'werewolf-gc');
    const result = await runGc({ db: getDatabase(app), auth: getAuth(app), dryRun });
    if (result.guestFailures > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`gc: failed: ${safeMessage(error, secrets)}`);
    process.exitCode = 1;
  } finally {
    if (app && deleteApp) await deleteApp(app).catch(() => undefined);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
