/**
 * Structural checks on `database.rules.json`. These only read the file; they do
 * not evaluate the rules. Behaviour is verified against a real project by
 * `npm run test:live` (there is no emulator here: it needs Java).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEALT_ROLE_IDS, MAX_PLAYERS, MIN_PLAYERS, MIN_WEREWOLVES, NAME_MAX_LENGTH, SPECIAL_ROLE_IDS, maxWerewolves } from '@/game';
import { ALPHABET, ROOM_SECTIONS } from '@/net';
import { MAX_REVEAL_VICTIMS, META_ACTIVITY_FIELD, META_FIELDS, META_HOST_ONLINE_FIELD, PLAYER_ACTIVITY_FIELD, PLAYER_FIELDS } from '@/net/paths';

type RuleNode = { [key: string]: RuleNode | string | boolean };

const RULES_PATH = fileURLToPath(new URL('../../../database.rules.json', import.meta.url));
const file = JSON.parse(readFileSync(RULES_PATH, 'utf8')) as { rules: RuleNode };
const root = file.rules;

const HOST = "auth.uid === root.child('rooms/' + $code + '/meta/hostId').val()";
/** `root.child('rooms/' + $code + '/<rest>').val()`: existing data, never newData. */
const room$ = (rest: string) => `root.child('rooms/' + $code + '/${rest}').val()`;
/** B3: the signed-in player holds the Thief card now (before the write). */
const IS_THIEF = "root.child('rooms/' + $code + '/cards/' + auth.uid + '/role').val() === 'thief'";
/** B3: the first night, the host has opened the Thief's turn (playtest #6), and it is not over yet. */
const TURN_OPEN = `${room$('meta/status')} === 'night' && ${room$('thief/open')} === true && ${room$('thief/done')} !== true`;
const NEW_ROLE_NOT_THIEF = "newData.parent().parent().child('cards/' + auth.uid + '/role').val() !== 'thief'";

function node(...keys: string[]): RuleNode {
  let current: RuleNode = root;
  for (const key of keys) {
    const next = current[key];
    if (typeof next !== 'object' || next === null) throw new Error(`No rule node at ${keys.join('/')}`);
    current = next;
  }
  return current;
}

function rule(n: RuleNode, kind: '.read' | '.write' | '.validate'): string | boolean | undefined {
  return n[kind] as string | boolean | undefined;
}

/** Every rule expression in the tree, with its location. */
function allRules(n: RuleNode = root, at: string[] = []): Array<{ at: string; kind: string; expr: string | boolean }> {
  const out: Array<{ at: string; kind: string; expr: string | boolean }> = [];
  for (const [key, value] of Object.entries(n)) {
    if (key.startsWith('.')) out.push({ at: at.join('/'), kind: key, expr: value as string | boolean });
    else if (typeof value === 'object' && value !== null) out.push(...allRules(value, [...at, key]));
  }
  return out;
}

const room = node('rooms', '$code');

describe('database.rules.json', () => {
  it('has no read or write rule at the root or on /rooms', () => {
    for (const kind of ['.read', '.write'] as const) {
      expect(rule(root, kind)).toBeUndefined();
      expect(rule(node('rooms'), kind)).toBeUndefined();
    }
    expect(Object.keys(root)).toEqual(['rooms', 'stats']);
    expect(Object.keys(node('rooms'))).toEqual(['$code']);
  });

  it('never grants read on a whole room', () => {
    expect(rule(room, '.read')).toBeUndefined();
  });

  it('never contains a literal true read or write under /rooms', () => {
    for (const r of allRules(node('rooms'), ['rooms'])) {
      if (r.kind === '.read' || r.kind === '.write') {
        expect(typeof r.expr, `${r.at} ${r.kind}`).toBe('string');
        expect(r.expr as string, `${r.at} ${r.kind}`).toContain('auth != null');
      }
    }
  });

  it('lets only the host write a whole room, judged on existing data', () => {
    expect(rule(room, '.write')).toBe(`auth != null && ${HOST}`);
    expect(rule(room, '.write')).not.toContain('newData');
  });

  it('validates the room code against the room-code alphabet and length', () => {
    const v = rule(room, '.validate') as string;
    expect(v).toContain(`$code.matches(/^[${ALPHABET}]+$/)`);
    expect(v).toContain('$code.length === 4');
    expect(v).toContain("newData.hasChild('meta')");
  });

  it('knows exactly the room sections and rejects others', () => {
    const keys = Object.keys(room).filter((k) => !k.startsWith('.'));
    expect(keys.filter((k) => k !== '$other').sort()).toEqual([...ROOM_SECTIONS].sort());
    expect(rule(node('rooms', '$code', '$other'), '.validate')).toBe(false);
  });

  it('lets anyone signed in create meta only if absent, as its host, in the lobby', () => {
    const meta = node('rooms', '$code', 'meta');
    expect(rule(meta, '.read')).toBe('auth != null');
    const w = rule(meta, '.write') as string;
    expect(w).toContain('!data.exists()');
    expect(w).toContain("newData.child('hostId').val() === auth.uid");
    expect(w).toContain("newData.child('status').val() === 'lobby'");
  });

  it('validates every meta field and nothing else', () => {
    const meta = node('rooms', '$code', 'meta');
    const fields = Object.keys(meta).filter((k) => !k.startsWith('.') && k !== '$other');
    expect(fields.sort()).toEqual([...META_FIELDS, META_ACTIVITY_FIELD, META_HOST_ONLINE_FIELD].sort());
    expect(rule(meta, '.validate')).toBe(
      `newData.hasChildren([${META_FIELDS.map((f) => `'${f}'`).join(', ')}])`,
    );
    expect(rule(node('rooms', '$code', 'meta', '$other'), '.validate')).toBe(false);
    expect(rule(node('rooms', '$code', 'meta', 'sheriffOn'), '.validate')).toBe('newData.isBoolean()');
    expect(rule(node('rooms', '$code', 'meta', 'createdAt'), '.validate')).toBe('newData.isNumber()');
    const status = rule(node('rooms', '$code', 'meta', 'status'), '.validate') as string;
    for (const s of ['lobby', 'dealt', 'night', 'day', 'over']) expect(status).toContain(`'${s}'`);
    // The host only moderates: there is no host mode to store, so `$other` refuses one.
    expect(fields).not.toContain('hostMode');
  });

  it('reads night only as the host', () => {
    const n = node('rooms', '$code', 'night');
    expect(rule(n, '.read')).toBe(`auth != null && ${HOST}`);
    expect(rule(n, '.write')).toBeUndefined(); // only the room-level host write
    // No child grants a read either.
    for (const r of allRules(n)) if (r.kind === '.read') expect(r.at).toBe('');
  });

  it('reads spares only as the host, or as the Thief once the host opened its first-night turn (B3, #6)', () => {
    const n = node('rooms', '$code', 'spares');
    expect(rule(n, '.read')).toBe(`auth != null && (${HOST} || (${IS_THIEF} && ${TURN_OPEN}))`);
    // Nobody but the host writes the spares, and no child grants a read.
    for (const r of allRules(n)) {
      expect(r.kind, r.at).not.toBe('.write');
      if (r.kind === '.read') expect(r.at).toBe('');
    }
  });

  it('keeps the witch potion tracker host-only, two booleans and nothing else', () => {
    const witch = node('rooms', '$code', 'witch');
    expect(rule(witch, '.read')).toBe(`auth != null && ${HOST}`);
    for (const r of allRules(witch)) {
      expect(r.kind, r.at).not.toBe('.write'); // only the room-level host write
      if (r.kind === '.read') expect(r.at).toBe('');
    }
    expect(rule(witch, '.validate')).toBe("newData.hasChildren(['healUsed', 'poisonUsed'])");
    expect(rule(node('rooms', '$code', 'witch', 'healUsed'), '.validate')).toBe('newData.isBoolean()');
    expect(rule(node('rooms', '$code', 'witch', 'poisonUsed'), '.validate')).toBe('newData.isBoolean()');
    expect(rule(node('rooms', '$code', 'witch', '$other'), '.validate')).toBe(false);
  });

  it('reads cards/$pid and events/$pid only as that player or the host; whole sections as the host', () => {
    for (const section of ['cards', 'events']) {
      expect(rule(node('rooms', '$code', section), '.read')).toBe(`auth != null && ${HOST}`);
      expect(rule(node('rooms', '$code', section, '$pid'), '.read')).toBe(
        `auth != null && (auth.uid === $pid || ${HOST})`,
      );
    }
    for (const r of allRules(node('rooms', '$code', 'events'))) expect(r.kind).not.toBe('.write');
    // The only player write under cards is the Thief's own swap (B3), pinned below.
    const writes = allRules(node('rooms', '$code', 'cards')).filter((r) => r.kind === '.write');
    expect(writes.map((r) => r.at)).toEqual(['$pid']);
  });

  it("lets the Thief rewrite only its own card, only from 'thief' to a current spare, in the open turn, closing it (B3)", () => {
    const w = rule(node('rooms', '$code', 'cards', '$pid'), '.write') as string;
    expect(w).toBe(
      "auth != null && auth.uid === $pid && data.child('role').val() === 'thief' && " +
        `${TURN_OPEN} && newData.child('role').isString() && ` +
        `(newData.child('role').val() === ${room$('spares/0')} || newData.child('role').val() === ${room$('spares/1')}) && ` +
        "newData.parent().parent().child('thief/done').val() === true && newData.parent().parent().child('thief/by').val() === $pid",
    );
    // Judged on the old card (from 'thief' only, so a second swap is refused), never on a claimed new role alone.
    expect(w).toContain("data.child('role').val() === 'thief'");
    expect(w).not.toContain('hostId');
  });

  it('keeps the Thief turn marker readable by the host and the Thief, writable by the Thief only to close its own turn by taking a spare (B3, 6a)', () => {
    const thief = node('rooms', '$code', 'thief');
    expect(Object.keys(thief).sort()).toEqual(['$other', '.read', 'by', 'done', 'open']);
    expect(rule(thief, '.read')).toBe(`auth != null && (${HOST} || ${IS_THIEF})`);
    expect(rule(thief, '.write')).toBeUndefined();
    expect(rule(node('rooms', '$code', 'thief', '$other'), '.validate')).toBe(false);
    expect(rule(node('rooms', '$code', 'thief', 'done'), '.write')).toBe(
      `auth != null && ${IS_THIEF} && ${TURN_OPEN} && newData.val() === true && ${NEW_ROLE_NOT_THIEF}`,
    );
    // Only the host opens the turn (#6): `open` has no write of its own, so only the room-level host write reaches it.
    expect(rule(node('rooms', '$code', 'thief', 'open'), '.write')).toBeUndefined();
    expect(rule(node('rooms', '$code', 'thief', 'open'), '.validate')).toBe('newData.isBoolean()');
    expect(rule(node('rooms', '$code', 'thief', 'done'), '.validate')).toBe('newData.isBoolean()');
    expect(rule(node('rooms', '$code', 'thief', 'by'), '.write')).toBe(
      `auth != null && ${IS_THIEF} && ${TURN_OPEN} && newData.val() === auth.uid && ${NEW_ROLE_NOT_THIEF}`,
    );
    expect(rule(node('rooms', '$code', 'thief', 'by'), '.validate')).toBe(
      'newData.isString() && newData.val().length <= 128 && newData.val().matches(/^[A-Za-z0-9_-]+$/)',
    );
    // The only player-granted writes anywhere outside players/$pid are these three.
    const playerWrites = allRules(room, [])
      .filter((r) => r.kind === '.write' && r.at !== '' && r.at !== 'meta' && r.at !== 'players/$pid')
      .map((r) => r.at)
      .sort();
    expect(playerWrites).toEqual(['cards/$pid', 'thief/by', 'thief/done']);
  });

  it("restricts card roles to the dealt role ids, and events to numeric killedAt plus an optional cause 'vote' (#7)", () => {
    const role = rule(node('rooms', '$code', 'cards', '$pid', 'role'), '.validate') as string;
    const listed = [...role.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...DEALT_ROLE_IDS].sort());
    const spare = rule(node('rooms', '$code', 'spares', '$i'), '.validate') as string;
    expect([...spare.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort()).toEqual([...DEALT_ROLE_IDS].sort());
    expect(rule(node('rooms', '$code', 'events', '$pid', 'killedAt'), '.validate')).toBe('newData.isNumber()');
    expect(rule(node('rooms', '$code', 'events', '$pid', 'cause'), '.validate')).toBe("newData.val() === 'vote'");
    expect(rule(node('rooms', '$code', 'events', '$pid', 'cause'), '.write')).toBeUndefined();
    expect(rule(node('rooms', '$code', 'cards', '$pid', '$other'), '.validate')).toBe(false);
    expect(rule(node('rooms', '$code', 'events', '$pid', '$other'), '.validate')).toBe(false);
  });

  it('matches the deck limits and special roles in the game data', () => {
    const count = rule(node('rooms', '$code', 'deck', 'playerCount'), '.validate') as string;
    expect(count).toContain(`>= ${MIN_PLAYERS}`);
    expect(count).toContain(`<= ${MAX_PLAYERS}`);
    const special = rule(node('rooms', '$code', 'deck', 'specialRoles', '$i'), '.validate') as string;
    expect([...special.matchAll(/'([a-z-]+)'/g)].map((m) => m[1]).sort()).toEqual([...SPECIAL_ROLE_IDS].sort());
  });

  it('keeps the chosen Werewolf count a whole number within the game limits', () => {
    const wolves = rule(node('rooms', '$code', 'deck', 'werewolves'), '.validate') as string;
    expect(wolves).toContain('newData.isNumber()');
    expect(wolves).toContain('newData.val() % 1 === 0');
    expect(wolves).toContain(`>= ${MIN_WEREWOLVES}`);
    expect(wolves).toContain(`<= ${maxWerewolves(MAX_PLAYERS)}`);
    expect(wolves).toContain("newData.val() * 2 < newData.parent().child('playerCount').val()");
    expect(rule(node('rooms', '$code', 'deck', '$other'), '.validate')).toBe(false);
  });

  it('lets a player write only their own record, and create it only in the lobby', () => {
    const pid = node('rooms', '$code', 'players', '$pid');
    const w = rule(pid, '.write') as string;
    expect(w).toContain('auth.uid === $pid');
    expect(w).toContain('newData.exists()'); // a player cannot delete their record
    expect(w).toContain("(data.exists() || root.child('rooms/' + $code + '/meta/status').val() === 'lobby')");
    const v = rule(pid, '.validate') as string;
    expect(v).toContain("newData.hasChildren(['name', 'ready', 'connected', 'alive'])");
    expect(v).toContain("newData.child('alive').val() === true");
    expect(v).toContain("newData.child('connected').val() === true");
    expect(rule(node('rooms', '$code', 'players', '$pid', '$other'), '.validate')).toBe(false);
  });

  it('accepts the activity stamps only as optional numbers no later than 5 minutes ahead of the server', () => {
    const BOUNDED = 'newData.isNumber() && newData.val() <= now + 300000';
    expect(META_ACTIVITY_FIELD).toBe('lastActive');
    expect(PLAYER_ACTIVITY_FIELD).toBe('lastSeen');
    const lastActive = node('rooms', '$code', 'meta', 'lastActive');
    const lastSeen = node('rooms', '$code', 'players', '$pid', 'lastSeen');
    for (const stamp of [lastActive, lastSeen]) {
      expect(stamp).toEqual({ '.validate': BOUNDED }); // no own read/write: same writers as their siblings
    }
    // Optional: rooms and players from before the stamps (or without them) stay valid.
    expect(rule(node('rooms', '$code', 'meta'), '.validate') as string).not.toContain('lastActive');
    expect(rule(node('rooms', '$code', 'players', '$pid'), '.validate') as string).not.toContain('lastSeen');
    // Players write lastSeen like connected (their own record); meta stays create-only for non-hosts.
    const pid = node('rooms', '$code', 'players', '$pid');
    const fields = Object.keys(pid).filter((k) => !k.startsWith('.') && k !== '$other');
    expect(fields.sort()).toEqual([...PLAYER_FIELDS, PLAYER_ACTIVITY_FIELD].sort());
    expect(rule(node('rooms', '$code', 'meta'), '.write') as string).toContain('!data.exists()');
  });

  it('accepts the host presence flag only as an optional boolean that only the host can write', () => {
    expect(META_HOST_ONLINE_FIELD).toBe('hostOnline');
    // No own read or write: readable with the rest of meta, writable only through the host's room-level write.
    expect(node('rooms', '$code', 'meta', 'hostOnline')).toEqual({ '.validate': 'newData.isBoolean()' });
    // Optional: rooms from before the flag stay valid.
    expect(rule(node('rooms', '$code', 'meta'), '.validate') as string).not.toContain('hostOnline');
    // meta's own write only creates the room, so a player can never set or fake the flag.
    expect(rule(node('rooms', '$code', 'meta'), '.write') as string).toContain('!data.exists()');
    expect(rule(room, '.write')).toBe(`auth != null && ${HOST}`);
    // No rule expression depends on it (nothing is granted because a phone claims the host is online).
    expect(allRules().filter((r) => typeof r.expr === 'string' && r.expr.includes('hostOnline'))).toEqual([]);
  });

  it('blocks a non-host from changing alive (no self-resurrection)', () => {
    const alive = rule(node('rooms', '$code', 'players', '$pid', 'alive'), '.validate') as string;
    expect(alive).toBe(
      `newData.isBoolean() && ((auth != null && ${HOST}) || data.val() === newData.val() || (!data.exists() && newData.val() === true))`,
    );
  });

  it('allows a player name of up to 12 code points (24 UTF-16 units)', () => {
    const name = rule(node('rooms', '$code', 'players', '$pid', 'name'), '.validate') as string;
    expect(name).toContain('newData.val().length >= 1');
    expect(name).toContain(`newData.val().length <= ${NAME_MAX_LENGTH * 2}`);
  });

  it('only checks the host against existing data (root), never newData', () => {
    for (const r of allRules()) {
      if (typeof r.expr !== 'string') continue;
      expect(r.expr).not.toMatch(/newData[^&|]*meta\/hostId/);
    }
  });

  it('lets everyone in the room read the reveal record (A1), and only the host write it', () => {
    const reveal = node('rooms', '$code', 'reveal');
    expect(rule(reveal, '.read')).toBe('auth != null');
    // No write rule anywhere under it: only the room-level host write.
    for (const r of allRules(reveal)) expect(r.kind, r.at).not.toBe('.write');
    expect(rule(room, '.write')).toBe(`auth != null && ${HOST}`);
    // And no other read under it (nothing more, nothing less than meta).
    for (const r of allRules(reveal)) if (r.kind === '.read') expect(r.at).toBe('');
  });

  it('keeps the reveal record to a server time and a bounded list of safe ids, nothing else (A1)', () => {
    const reveal = node('rooms', '$code', 'reveal');
    expect(Object.keys(reveal).sort()).toEqual(['$other', '.read', '.validate', 'at', 'victims']);
    expect(rule(reveal, '.validate')).toBe("newData.hasChildren(['at'])");
    expect(node('rooms', '$code', 'reveal', 'at')).toEqual({ '.validate': 'newData.isNumber() && newData.val() <= now + 300000' });
    expect(rule(node('rooms', '$code', 'reveal', '$other'), '.validate')).toBe(false);
    const victims = node('rooms', '$code', 'reveal', 'victims');
    expect(Object.keys(victims).sort()).toEqual(['$i', '.validate']);
    expect(rule(victims, '.validate')).toBe('newData.hasChildren()');
    const item = rule(node('rooms', '$code', 'reveal', 'victims', '$i'), '.validate') as string;
    expect(item).toContain('newData.isString() && newData.val().length <= 128 && newData.val().matches(/^[A-Za-z0-9_-]+$/)');
    // The index pattern allows exactly one entry per seat: 0 … MAX_REVEAL_VICTIMS - 1.
    const index = new RegExp(/\$i\.matches\(\/(.+?)\/\)/.exec(item)![1]);
    for (let i = 0; i < MAX_REVEAL_VICTIMS; i++) expect(index.test(String(i)), String(i)).toBe(true);
    for (const bad of [String(MAX_REVEAL_VICTIMS), '01', '-1', '100', 'x']) expect(index.test(bad), bad).toBe(false);
    // Never a role: no role id appears anywhere in its rules.
    const text = JSON.stringify(reveal);
    for (const role of DEALT_ROLE_IDS) expect(text).not.toContain(`'${role}'`);
  });

  it('lets everyone in the room read the deal record (A2), and only the host write it', () => {
    const deal = node('rooms', '$code', 'deal');
    expect(rule(deal, '.read')).toBe('auth != null');
    // No write rule anywhere under it: only the room-level host write.
    for (const r of allRules(deal)) expect(r.kind, r.at).not.toBe('.write');
    expect(rule(room, '.write')).toBe(`auth != null && ${HOST}`);
    for (const r of allRules(deal)) if (r.kind === '.read') expect(r.at).toBe('');
  });

  it('keeps the deal record to a bounded server time, nothing else (A2)', () => {
    const deal = node('rooms', '$code', 'deal');
    expect(Object.keys(deal).sort()).toEqual(['$other', '.read', '.validate', 'at']);
    expect(rule(deal, '.validate')).toBe("newData.hasChildren(['at'])");
    // Bounded exactly like the reveal record's time (A1).
    expect(node('rooms', '$code', 'deal', 'at')).toEqual(node('rooms', '$code', 'reveal', 'at'));
    expect(node('rooms', '$code', 'deal', 'at')).toEqual({ '.validate': 'newData.isNumber() && newData.val() <= now + 300000' });
    expect(rule(node('rooms', '$code', 'deal', '$other'), '.validate')).toBe(false);
    // Never a role: no role id appears anywhere in its rules.
    const text = JSON.stringify(deal);
    for (const role of DEALT_ROLE_IDS) expect(text).not.toContain(`'${role}'`);
  });

  it('validates every keyed id', () => {
    for (const path of [
      ['players', '$pid'],
      ['cards', '$pid'],
      ['events', '$pid'],
      ['night', 'killed', '$pid'],
    ]) {
      expect(rule(node('rooms', '$code', ...path), '.validate') as string).toContain(
        '$pid.length <= 128 && $pid.matches(/^[A-Za-z0-9_-]+$/)',
      );
    }
  });
});

describe('database.rules.json: the public visit counter (/stats)', () => {
  const stats = node('stats');
  const visits = node('stats', 'visits');
  const WRITE =
    'newData.isNumber() && ((!data.exists() && newData.val() === 1) || (data.isNumber() && newData.val() === data.val() + 1))';

  it('has only visits plus a closed $other, and no rule on /stats itself', () => {
    expect(Object.keys(stats)).toEqual(['visits', '$other']);
    for (const kind of ['.read', '.write', '.validate'] as const) expect(rule(stats, kind)).toBeUndefined();
    expect(node('stats', '$other')).toEqual({ '.read': false, '.write': false, '.validate': false });
  });

  it('lets anyone read the total, with no auth needed', () => {
    expect(rule(visits, '.read')).toBe(true);
  });

  it('accepts only old value + 1 (or 1 when empty): no sets, decrements or deletes', () => {
    expect(rule(visits, '.write')).toBe(WRITE);
    expect(rule(visits, '.validate')).toBe('newData.isNumber() && newData.val() % 1 === 0 && newData.val() >= 1');
    expect(Object.keys(visits).filter((k) => !k.startsWith('.'))).toEqual([]);
  });

  it('is the only literal true anywhere in the rules', () => {
    const literal = allRules().filter((r) => r.expr === true);
    expect(literal).toEqual([{ at: 'stats/visits', kind: '.read', expr: true }]);
  });
});
