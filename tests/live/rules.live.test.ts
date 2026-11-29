/**
 * Live check of `database.rules.json` against the Firebase project configured in
 * `.env.local`. Run by hand with `npm run test:live` after pasting the rules
 * into the Firebase console; never part of `npm test`. Skips when no config is
 * present.
 *
 * Three anonymous guests (host, player, latecomer) use one throwaway room,
 * which the host deletes at the end (also on failure). No config value or
 * token is ever printed.
 *
 * The visit-counter block uses a client that never signs in. It adds exactly
 * one real visit to `stats/visits` per run (every other write is denied).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BackendError, FirebaseBackend, SERVER_TIMESTAMP, createRoom, newRoomCode, type FirebaseConfig } from '@/net';

function liveConfig(): FirebaseConfig | null {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY ?? '',
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? '',
    databaseURL: process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ?? '',
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ?? '',
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID ?? '',
  };
  return Object.values(config).every((v) => v.trim() !== '') ? config : null;
}

const config = liveConfig();
if (!config) {
  console.warn(
    '[test:live] Skipped: no Firebase config. Create .env.local from .env.local.example ' +
      '(NEXT_PUBLIC_FIREBASE_*), paste database.rules.json into the console, then rerun.',
  );
}

/** Resolves when the call is denied by the rules (BackendError `rejected`), fails otherwise. */
async function expectDenied(what: string, call: () => Promise<unknown>): Promise<void> {
  let error: unknown = null;
  try {
    await call();
  } catch (e) {
    error = e;
  }
  expect(error, `${what} should be denied`).toBeInstanceOf(BackendError);
  expect((error as BackendError).code, what).toBe('rejected');
}

describe.skipIf(!config)('database.rules.json on the live project', () => {
  const run = randomUUID().slice(0, 8);
  const guest = (name: string) =>
    new FirebaseBackend(config!, { appName: `live-${name}-${run}`, persistence: 'memory' });
  const host = guest('host');
  const player = guest('player');
  const late = guest('late');
  let hostId = '';
  let playerId = '';
  let lateId = '';
  let code = '';
  const OTHER = `other-${run}`; // a second player record the host writes
  const p = (rest: string) => `rooms/${code}/${rest}`;

  beforeAll(async () => {
    [hostId, playerId, lateId] = await Promise.all([host.signIn(), player.signIn(), late.signIn()]);
    expect(new Set([hostId, playerId, lateId]).size).toBe(3);
    code = await createRoom(host, hostId, { newCode: () => newRoomCode() });
  });

  afterAll(async () => {
    try {
      if (code) await host.remove(`rooms/${code}`);
    } finally {
      await Promise.all([host.close(), player.close(), late.close()]);
    }
  });

  it('lets a stranger read meta but not claim a taken code', async () => {
    const meta = (await late.read(p('meta'))) as { hostId?: unknown };
    expect(meta.hostId).toBe(hostId);
    const stolen = { hostId: lateId, hostMode: 'moderating', status: 'lobby', sheriffOn: true, createdAt: 1 };
    expect(await late.claimRoom(code, stolen)).toBe(false);
    expect(((await late.read(p('meta'))) as { hostId?: unknown }).hostId).toBe(hostId);
  });

  it('lets a player join the lobby with alive and connected true', async () => {
    await expectDenied('joining as dead', () =>
      player.update({ [p(`players/${playerId}`)]: { name: 'Pat', ready: false, connected: true, alive: false } }),
    );
    await player.update({ [p(`players/${playerId}`)]: { name: 'Pat', ready: false, connected: true, alive: true } });
    const handle = await player.onDisconnect(p(`players/${playerId}/connected`), false);
    await handle.cancel();
  });

  it('lets the player change their own name, ready and connected', async () => {
    await player.update({
      [p(`players/${playerId}/name`)]: 'Patty',
      [p(`players/${playerId}/ready`)]: true,
      [p(`players/${playerId}/connected`)]: true,
    });
    expect(await player.read(p(`players/${playerId}`))).toEqual({
      name: 'Patty',
      ready: true,
      connected: true,
      alive: true,
    });
  });

  it('lets the host do its writes', async () => {
    await host.update({
      [p(`players/${OTHER}`)]: { name: 'Other', ready: true, connected: true, alive: true },
      [p(`cards/${playerId}`)]: { role: 'seer' },
      [p(`cards/${OTHER}`)]: { role: 'werewolf' },
      [p('spares')]: ['villager', 'villager'],
      [p('meta/status')]: 'dealt',
      [p('sheriff')]: playerId,
    });
    await host.update({ [p('meta/status')]: 'night', [p('night/killed/' + OTHER)]: true, [p('night/locked')]: true });
    expect(await host.read(p('night'))).toEqual({ killed: { [OTHER]: true }, locked: true });
    expect(await host.read(p('cards'))).toEqual({ [playerId]: { role: 'seer' }, [OTHER]: { role: 'werewolf' } });
  });

  it('hides night, spares, other cards, events and the room list from the player', async () => {
    await expectDenied('reading night', () => player.read(p('night')));
    await expectDenied('reading spares', () => player.read(p('spares')));
    await expectDenied('reading all cards', () => player.read(p('cards')));
    await expectDenied("reading another player's card", () => player.read(p(`cards/${OTHER}`)));
    await expectDenied('reading all events', () => player.read(p('events')));
    await expectDenied('reading the whole room', () => player.read(`rooms/${code}`));
    await expectDenied('listing rooms', () => player.read('rooms'));
    expect(await player.read(p(`cards/${playerId}`))).toEqual({ role: 'seer' });
    expect(await player.read(p('players'))).toBeTruthy();
  });

  it("lets only the Thief, during its night-1 turn, read the spares and swap its own card for one (B3)", async () => {
    // The room is in its first night (previous test). The player holds the Thief card.
    const swap = (role: string, extra: Record<string, unknown> = {}) => ({
      [p(`cards/${playerId}`)]: { role },
      [p('thief/done')]: true,
      [p('thief/by')]: playerId,
      ...extra,
    });
    await host.update({ [p(`cards/${playerId}`)]: { role: 'thief' }, [p('spares')]: ['werewolf', 'cupid'], [p('thief')]: null });

    // Reading: the Thief may read the spares and the marker; a stranger may not; not outside the night.
    expect(await player.read(p('spares'))).toEqual(['werewolf', 'cupid']);
    expect(await player.read(p('thief'))).toBeNull();
    await expectDenied('a non-thief reading spares', () => late.read(p('spares')));
    await expectDenied('a non-thief reading the thief marker', () => late.read(p('thief')));
    await host.update({ [p('meta/status')]: 'dealt' });
    await expectDenied('the Thief reading spares before the night', () => player.read(p('spares')));
    await host.update({ [p('meta/status')]: 'night' });

    // Writing: only a current spare, only with the turn closed in the same write, only its own card.
    await expectDenied('swapping to a role that is not a spare', () => player.update(swap('seer')));
    await expectDenied('swapping to the Thief itself', () => player.update(swap('thief')));
    await expectDenied('swapping without closing the turn', () =>
      player.update({ [p(`cards/${playerId}`)]: { role: 'werewolf' } }),
    );
    await expectDenied('swapping without saying who', () =>
      player.update({ [p(`cards/${playerId}`)]: { role: 'werewolf' }, [p('thief/done')]: true }),
    );
    await expectDenied('swapping with someone else as "by"', () => player.update(swap('werewolf', { [p('thief/by')]: OTHER })));
    await expectDenied('deleting own card', () =>
      player.update({ [p(`cards/${playerId}`)]: null, [p('thief/done')]: true, [p('thief/by')]: playerId }),
    );
    await expectDenied("writing another player's card", () =>
      player.update({ [p(`cards/${OTHER}`)]: { role: 'cupid' }, [p('thief/done')]: true, [p('thief/by')]: playerId }),
    );
    await expectDenied('writing the spares', () => player.update({ [p('spares')]: ['seer', 'seer'] }));
    await expectDenied('"by" without a swap', () => player.update({ [p('thief/by')]: playerId }));
    await expectDenied('a non-thief closing the turn', () => late.update({ [p('thief/done')]: true }));
    await expectDenied('a non-thief swapping', () =>
      late.update({ [p(`cards/${lateId}`)]: { role: 'cupid' }, [p('thief/done')]: true, [p('thief/by')]: lateId }),
    );

    // Keep: allowed unless both spares are Werewolves.
    await host.update({ [p('spares')]: ['werewolf', 'werewolf'] });
    await expectDenied('keeping when both spares are Werewolves', () => player.update({ [p('thief/done')]: true }));
    await host.update({ [p('spares')]: ['werewolf', 'cupid'] });
    await player.update({ [p('thief/done')]: true });
    expect(await player.read(p(`cards/${playerId}`))).toEqual({ role: 'thief' });
    await expectDenied('swapping after keeping', () => player.update(swap('cupid')));
    await expectDenied('reading spares after keeping', () => player.read(p('spares')));

    // Take: one swap to a spare, then the turn (and the spares) are closed.
    await host.update({ [p('thief')]: null });
    await player.update(swap('cupid'));
    expect(await player.read(p(`cards/${playerId}`))).toEqual({ role: 'cupid' });
    expect(await host.read(p('thief'))).toEqual({ done: true, by: playerId });
    await expectDenied('a second swap', () => player.update(swap('werewolf')));
    await expectDenied('reading spares after swapping', () => player.read(p('spares')));
    await expectDenied('reading the marker after swapping', () => player.read(p('thief')));

    // The host's first reveal closes the turn for a Thief who never chose.
    await host.update({ [p(`cards/${playerId}`)]: { role: 'thief' }, [p('thief')]: { done: true } });
    await expectDenied('swapping after the turn was closed', () => player.update(swap('cupid')));
    await expectDenied('reading spares after the turn was closed', () => player.read(p('spares')));

    // Put the hand back for the tests below.
    await host.update({ [p(`cards/${playerId}`)]: { role: 'seer' }, [p('spares')]: ['villager', 'villager'], [p('thief')]: null });
  });

  it('keeps the Witch potion tracker host-only and well-formed', async () => {
    await host.update({ [p('witch')]: { healUsed: true, poisonUsed: false } });
    expect(await host.read(p('witch'))).toEqual({ healUsed: true, poisonUsed: false });
    await expectDenied('reading witch', () => player.read(p('witch')));
    await expectDenied('reading witch/healUsed', () => player.read(p('witch/healUsed')));
    await expectDenied('writing witch', () => player.update({ [p('witch')]: { healUsed: false, poisonUsed: false } }));
    await expectDenied('non-boolean potion', () => host.update({ [p('witch')]: { healUsed: 'yes', poisonUsed: false } }));
    await expectDenied('unknown potion field', () =>
      host.update({ [p('witch')]: { healUsed: true, poisonUsed: false, extra: true } }),
    );
    await host.update({ [p('witch')]: null });
  });

  it('keeps the chosen Werewolf count a whole number the host alone can set', async () => {
    const deck = (werewolves: unknown) => ({ playerCount: 9, specialRoles: ['witch'], werewolves });
    await host.update({ [p('deck')]: deck(4) });
    expect(await player.read(p('deck'))).toEqual(deck(4));
    await expectDenied('zero werewolves', () => host.update({ [p('deck')]: deck(0) }));
    await expectDenied('half the table as werewolves', () => host.update({ [p('deck')]: deck(5) }));
    await expectDenied('more than 8 werewolves', () =>
      host.update({ [p('deck')]: { playerCount: 18, specialRoles: [], werewolves: 9 } }),
    );
    await expectDenied('fractional werewolves', () => host.update({ [p('deck')]: deck(2.5) }));
    await expectDenied('string werewolves', () => host.update({ [p('deck')]: deck('3') }));
    await expectDenied('player writing werewolves', () => player.update({ [p('deck/werewolves')]: 3 }));
    await host.update({ [p('deck')]: { playerCount: 8, specialRoles: [] } }); // a deck without the field is still valid
  });

  it('reveals: the host kills a player and writes their event', async () => {
    await host.update({
      [p(`players/${playerId}/alive`)]: false,
      [p(`events/${playerId}`)]: { killedAt: 1234 },
      [p('meta/status')]: 'day',
    });
    expect(await player.read(p(`events/${playerId}`))).toEqual({ killedAt: 1234 });
    await expectDenied("reading another player's event", () => late.read(p(`events/${playerId}`)));
  });

  it('shares the reveal record (A1): everyone in the room reads it, only the host writes it', async () => {
    await host.update({ [p('reveal')]: { at: SERVER_TIMESTAMP, victims: [playerId] } });
    const stored = (await player.read(p('reveal'))) as { at: unknown; victims: unknown };
    expect(typeof stored.at).toBe('number');
    expect(stored.victims).toEqual([playerId]);
    expect(await late.read(p('reveal'))).toEqual(stored);
    await host.update({ [p('reveal')]: { at: SERVER_TIMESTAMP } }); // nobody died
    await expectDenied('player writing the reveal', () => player.update({ [p('reveal')]: { at: SERVER_TIMESTAMP, victims: [OTHER] } }));
    await expectDenied('player editing the victims', () => player.update({ [p('reveal/victims')]: [lateId] }));
    await expectDenied('player deleting the reveal', () => player.remove(p('reveal')));
    await expectDenied('reveal without a time', () => host.update({ [p('reveal')]: { victims: [playerId] } }));
    await expectDenied('future-dated reveal', () => host.update({ [p('reveal')]: { at: Date.now() + 24 * 60 * 60 * 1000 } }));
    await expectDenied('reveal with a role', () => host.update({ [p('reveal')]: { at: SERVER_TIMESTAMP, role: 'werewolf' } }));
    await expectDenied('reveal victim that is not an id', () => host.update({ [p('reveal')]: { at: SERVER_TIMESTAMP, victims: ['a b'] } }));
    await expectDenied('reveal with more victims than seats', () =>
      host.update({ [p('reveal')]: { at: SERVER_TIMESTAMP, victims: Array.from({ length: 19 }, (_, i) => `v${i}`) } }),
    );
    await host.update({ [p('reveal')]: null });
  });

  it('shares the deal record (A2): everyone in the room reads it, only the host writes it', async () => {
    await host.update({ [p('deal')]: { at: SERVER_TIMESTAMP } });
    const stored = (await player.read(p('deal'))) as { at: unknown };
    expect(typeof stored.at).toBe('number');
    expect(Object.keys(stored)).toEqual(['at']);
    expect(await late.read(p('deal'))).toEqual(stored);
    await expectDenied('player writing the deal', () => player.update({ [p('deal')]: { at: SERVER_TIMESTAMP } }));
    await expectDenied('player editing the deal time', () => player.update({ [p('deal/at')]: SERVER_TIMESTAMP }));
    await expectDenied('player deleting the deal', () => player.remove(p('deal')));
    await expectDenied('deal without a time', () => host.update({ [p('deal')]: { when: SERVER_TIMESTAMP } }));
    await expectDenied('future-dated deal', () => host.update({ [p('deal')]: { at: Date.now() + 24 * 60 * 60 * 1000 } }));
    await expectDenied('deal time that is not a number', () => host.update({ [p('deal')]: { at: 'now' } }));
    await expectDenied('deal with a role', () => host.update({ [p('deal')]: { at: SERVER_TIMESTAMP, role: 'werewolf' } }));
    await host.update({ [p('deal')]: null });
  });

  it('stops the player from un-dying, cheating or becoming host', async () => {
    await expectDenied('self-resurrection', () => player.update({ [p(`players/${playerId}/alive`)]: true }));
    await expectDenied('rewriting own record as alive', () =>
      player.update({ [p(`players/${playerId}`)]: { name: 'Patty', ready: true, connected: true, alive: true } }),
    );
    await expectDenied('deleting own record', () => player.remove(p(`players/${playerId}`)));
    await expectDenied('renaming outside the lobby', () => player.update({ [p(`players/${playerId}/name`)]: 'Zed' }));
    await expectDenied('writing meta/hostId', () => player.update({ [p('meta/hostId')]: playerId }));
    await expectDenied('writing meta/status', () => player.update({ [p('meta/status')]: 'lobby' }));
    await expectDenied('replacing meta', () =>
      player.update({
        [p('meta')]: { hostId: playerId, hostMode: 'moderating', status: 'lobby', sheriffOn: true, createdAt: 1 },
      }),
    );
    expect(
      await player.claimRoom(code, { hostId: playerId, hostMode: 'moderating', status: 'lobby', sheriffOn: true, createdAt: 1 }),
    ).toBe(false);
    await expectDenied('writing deck', () => player.update({ [p('deck/playerCount')]: 5 }));
    await expectDenied('writing own card', () => player.update({ [p(`cards/${playerId}`)]: { role: 'werewolf' } }));
    await expectDenied('writing night', () => player.update({ [p('night/locked')]: false }));
    await expectDenied('writing sheriff', () => player.update({ [p('sheriff')]: OTHER }));
    await expectDenied("writing another player's record", () =>
      player.update({ [p(`players/${OTHER}/ready`)]: false }),
    );
    await expectDenied("deleting another player's record", () => player.remove(p(`players/${OTHER}`)));
    await expectDenied('deleting the room', () => player.remove(`rooms/${code}`));
    // Presence still works for a dead player outside the lobby.
    await player.update({ [p(`players/${playerId}/connected`)]: false });
    await player.update({ [p(`players/${playerId}/connected`)]: true });
  });

  it('denies joining after the game has left the lobby', async () => {
    await expectDenied('late join', () =>
      late.update({ [p(`players/${lateId}`)]: { name: 'Late', ready: false, connected: true, alive: true } }),
    );
  });

  it('accepts activity stamps as server times, and rejects future or non-number ones', async () => {
    const SERVER_TIME = SERVER_TIMESTAMP;
    const future = Date.now() + 24 * 60 * 60 * 1000;
    // The host stamps meta/lastActive; the player stamps its own lastSeen (also queued on disconnect).
    await host.update({ [p('meta/lastActive')]: SERVER_TIME });
    expect(typeof (await host.read(p('meta/lastActive')))).toBe('number');
    await player.update({ [p(`players/${playerId}/lastSeen`)]: SERVER_TIME });
    expect(typeof (await player.read(p(`players/${playerId}/lastSeen`)))).toBe('number');
    const handle = await player.onDisconnect(p(`players/${playerId}/lastSeen`), SERVER_TIME);
    await handle.cancel();
    await host.update({ [p(`players/${OTHER}/lastSeen`)]: SERVER_TIME });
    // Bounded and number-only: nobody can keep a room alive by future-dating it.
    await expectDenied('future lastActive', () => host.update({ [p('meta/lastActive')]: future }));
    await expectDenied('string lastActive', () => host.update({ [p('meta/lastActive')]: 'soon' }));
    await expectDenied('future lastSeen', () => player.update({ [p(`players/${playerId}/lastSeen`)]: future }));
    await expectDenied('boolean lastSeen', () => player.update({ [p(`players/${playerId}/lastSeen`)]: true }));
    // Players never write meta, stamps included, and never stamp someone else.
    await expectDenied('player writing meta/lastActive', () => player.update({ [p('meta/lastActive')]: SERVER_TIME }));
    await expectDenied("stamping another player's lastSeen", () =>
      player.update({ [p(`players/${OTHER}/lastSeen`)]: SERVER_TIME }),
    );
    // A stamp alone cannot create a player record (or bring back a deleted room).
    await expectDenied('lastSeen-only record', () => late.update({ [p(`players/${lateId}/lastSeen`)]: SERVER_TIME }));
  });

  it('lets only the host set the host presence flag, as a boolean (also queued on disconnect)', async () => {
    await host.update({ [p('meta/hostOnline')]: true });
    expect(await player.read(p('meta/hostOnline'))).toBe(true);
    const handle = await host.onDisconnect(p('meta/hostOnline'), false);
    await handle.cancel();
    await host.update({ [p('meta/hostOnline')]: false });
    expect(await late.read(p('meta/hostOnline'))).toBe(false);
    await expectDenied('non-boolean hostOnline', () => host.update({ [p('meta/hostOnline')]: 'yes' }));
    await expectDenied('player faking hostOnline', () => player.update({ [p('meta/hostOnline')]: true }));
    await expectDenied('stranger faking hostOnline', () => late.update({ [p('meta/hostOnline')]: true }));
    await expectDenied('player deleting hostOnline', () => player.update({ [p('meta/hostOnline')]: null }));
    await host.update({ [p('meta/hostOnline')]: true });
  });

  it('rejects malformed host writes and unknown sections', async () => {
    await expectDenied('unknown role', () => host.update({ [p(`cards/${OTHER}`)]: { role: 'sheriff' } }));
    await expectDenied('unknown section', () => host.update({ [p('extra')]: 1 }));
    await expectDenied('bad status', () => host.update({ [p('meta/status')]: 'paused' }));
    await expectDenied('handover to a stranger', () => host.update({ [p('meta/hostId')]: lateId }));
  });

  it('lets the host remove a player and delete the room', async () => {
    await host.remove(p(`players/${OTHER}`));
    await host.remove(`rooms/${code}`);
    expect(await late.read(p('meta'))).toBeNull();
    code = '';
  });
});

describe.skipIf(!config)('database.rules.json: /stats/visits on the live project', () => {
  const run = randomUUID().slice(0, 8);
  // Never signs in: the Start screen shows and bumps the counter without a guest account.
  const visitor = new FirebaseBackend(config!, { appName: `live-visitor-${run}`, persistence: 'memory' });
  const guest = new FirebaseBackend(config!, { appName: `live-visit-guest-${run}`, persistence: 'memory' });

  beforeAll(async () => {
    await guest.signIn();
  });

  afterAll(async () => {
    await Promise.all([visitor.close(), guest.close()]);
  });

  it('lets a signed-out visitor read the total and add exactly one', async () => {
    const before = (await visitor.readVisits()) ?? 0;
    const after = await visitor.countVisit();
    expect(after).not.toBeNull();
    expect(after!).toBeGreaterThanOrEqual(before + 1); // others may visit at the same time
  });

  it('denies setting, decrementing, repeating, deleting or corrupting the total', async () => {
    const current = await visitor.readVisits();
    expect(current).not.toBeNull();
    const n = current!;
    for (const client of [visitor, guest]) {
      await expectDenied('jump ahead', () => client.update({ 'stats/visits': n + 1000 }));
      await expectDenied('+2', () => client.update({ 'stats/visits': n + 2 }));
      await expectDenied('decrement', () => client.update({ 'stats/visits': n - 1 }));
      await expectDenied('reset to 0', () => client.update({ 'stats/visits': 0 }));
      await expectDenied('same value', () => client.update({ 'stats/visits': n }));
      await expectDenied('fraction', () => client.update({ 'stats/visits': n + 0.5 }));
      await expectDenied('string', () => client.update({ 'stats/visits': String(n + 1) }));
      await expectDenied('object', () => client.update({ 'stats/visits': { n: n + 1 } }));
      await expectDenied('delete', () => client.remove('stats/visits'));
    }
    expect(await visitor.readVisits()).toBeGreaterThanOrEqual(n); // nothing above went through
  });

  it('keeps everything else under /stats closed', async () => {
    await expectDenied('write another stat', () => visitor.update({ [`stats/other-${run}`]: 1 }));
    await expectDenied('write another stat as a guest', () => guest.update({ [`stats/other-${run}`]: 1 }));
    await expectDenied('replace /stats', () => visitor.update({ stats: { visits: 1 } }));
    await expectDenied('read /stats', () => visitor.read('stats'));
    await expectDenied('read another stat', () => visitor.read(`stats/other-${run}`));
  });

  it('does not open rooms to a signed-out visitor', async () => {
    await expectDenied('read the room list', () => visitor.read('rooms'));
    await expectDenied('read a room meta', () => visitor.read('rooms/K7QX/meta'));
  });
});
