// The Hub renews the credential of the bot host while a request of a member is queued or running (17-2): the manager that keeps the time
// of his own last call and mints the new token, and the round that asks the host who works and gives it a token for each of them who may
// still use his bot. The host here is a stand-in that answers what hub/server/bot-renewal.ts asks of the real one; no database, no
// listener: the doors and the timer are tested with the app in bot-host-credential.test.ts. Synthetic names; loopback addresses only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installTraceSink, type SpanRow } from '../telemetry/api.ts';
import { DEFAULT_RENEWAL_CAP_MS, createBotDelegationManager } from './bot-delegation.ts';
import { MAX_RENEWED_PER_ROUND, createBotRenewal, type BotRenewalReport } from './bot-renewal.ts';

const ALICE = 'usr_' + 'a'.repeat(26);
const BOB = 'usr_' + 'b'.repeat(26);
const CAROL = 'usr_' + 'c'.repeat(26);
const MINUTE = 60 * 1000;

const accountOf = (id: string, name: string) => ({ id, name, role: 'user' as const, disabled: false, deleted_at: null });

/** A manager on a clock of the test's own, with three accounts, and a call of a member as the door makes it. */
function world(options: { ttlMs?: number; renewalCapMs?: number } = {}) {
  let at = Date.UTC(2026, 10, 28, 8, 0, 0);
  const accounts = new Map([[ALICE, accountOf(ALICE, '合成成员甲')], [BOB, accountOf(BOB, '合成成员乙')], [CAROL, accountOf(CAROL, '合成成员丙')]]);
  const principals = { get: async (id: string) => (accounts.get(id) ?? null) as never };
  const manager = createBotDelegationManager(principals, { now: () => new Date(at), endpoint: () => ({ url: 'http://127.0.0.1:1/mcp' }), ...options });
  const request = { headers: { host: '127.0.0.1:1' } } as never;
  return {
    manager,
    accounts,
    advance: (ms: number) => void (at += ms),
    /** A call of this member that is given a credential. */
    call: (id: string) => manager.credentialFor(request, id)!,
  };
}

test('the credential of a member whose request runs is renewed a third of its life apart, never at once', () => {
  assert.equal(world().manager.renewEveryMs, 5 * MINUTE, 'fifteen minutes by default');
  assert.equal(world({ ttlMs: 5000 }).manager.renewEveryMs, 1666);
  assert.equal(world({ ttlMs: 1 }).manager.renewEveryMs, 1, 'a timer of no time would spin');
});

test('the life of a credential and the cap on its renewal are positive numbers, or the Hub does not start', () => {
  for (const wrong of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => world({ ttlMs: wrong }), TypeError, 'ttlMs ' + wrong);
    assert.throws(() => world({ renewalCapMs: wrong }), TypeError, 'renewalCapMs ' + wrong);
  }
});

test('a token is renewed only for a member whose own call was given a credential, as him, with no address', async () => {
  const { manager, call } = world();
  assert.equal(manager.renewalFor(ALICE), null, 'no call of his is known to this process');
  call(BOB);
  assert.equal(manager.renewalFor(ALICE), null, 'the call of another member renews nothing of his');
  const given = call(ALICE);
  const renewed = manager.renewalFor(ALICE);
  assert.ok(renewed?.startsWith('cbd_'));
  assert.notEqual(renewed, given.token, 'a new token each time');
  assert.notEqual(manager.renewalFor(ALICE), renewed);
  const verified = await manager.verify('Bearer ' + renewed);
  assert.equal(verified?.principal.id, ALICE, 'the MCP endpoint takes it as the member it was minted for');
  assert.equal(verified?.client_id, 'bot-host');
  assert.equal((await manager.verify('Bearer ' + renewed!.slice(0, -1) + (renewed!.endsWith('0') ? '1' : '0'))), null, 'a changed token is refused');
  for (const wrong of ['not-a-member', '__proto__', '', 'usr_' + 'A'.repeat(26)]) assert.equal(manager.renewalFor(wrong), null, wrong);
  // A call that was given no credential (no address of the Hub's own for it) is no call that renews anything
  const addressless = createBotDelegationManager({ get: async () => null }, { endpoint: () => null });
  assert.equal(addressless.credentialFor({ headers: {} } as never, ALICE), null);
  assert.equal(addressless.renewalFor(ALICE), null);
});

test('the cap runs from his own last call and never from a renewal, and a call of his starts it again', () => {
  assert.equal(DEFAULT_RENEWAL_CAP_MS, 24 * 60 * MINUTE, 'twenty-four hours by default');
  const long = world();
  long.call(ALICE);
  long.advance(DEFAULT_RENEWAL_CAP_MS - 1);
  assert.ok(long.manager.renewalFor(ALICE));
  long.advance(1);
  assert.equal(long.manager.renewalFor(ALICE), null);

  const { manager, call, advance } = world({ renewalCapMs: 60 * MINUTE });
  call(ALICE);
  for (let round = 0; round < 5; round++) {
    advance(10 * MINUTE);
    assert.ok(manager.renewalFor(ALICE), 'renewal ' + round);
  }
  advance(9 * MINUTE);
  assert.ok(manager.renewalFor(ALICE), 'a minute before the cap, after five renewals');
  advance(MINUTE);
  assert.equal(manager.renewalFor(ALICE), null, 'the cap: the renewals before did not move it');
  advance(MINUTE);
  assert.equal(manager.renewalFor(ALICE), null);
  call(ALICE);
  assert.ok(manager.renewalFor(ALICE), 'a call of his starts it again');
  assert.equal(manager.renewalFor(BOB), null, 'and is nobody else\'s');
});

test('a renewed token lives as long as one given with a call, and its member is read when it is used', async () => {
  const { manager, accounts, call, advance } = world({ ttlMs: 5000 });
  call(ALICE);
  const renewed = manager.renewalFor(ALICE)!;
  advance(4999);
  assert.ok(await manager.verify('Bearer ' + renewed));
  accounts.get(ALICE)!.disabled = true;
  assert.equal(await manager.verify('Bearer ' + renewed), null, 'an account that was disabled meanwhile is refused at once');
  accounts.get(ALICE)!.disabled = false;
  advance(1);
  assert.equal(await manager.verify('Bearer ' + renewed), null, 'and the token runs out as any other');
});

test('a Hub that started later refuses what the earlier one signed and renews for nobody until a call of his comes', async () => {
  const earlier = world();
  const given = earlier.call(ALICE);
  const renewed = earlier.manager.renewalFor(ALICE)!;
  const later = world();
  assert.equal(await later.manager.verify('Bearer ' + given.token), null, 'the signing secret is made at start');
  assert.equal(await later.manager.verify('Bearer ' + renewed), null);
  assert.equal(later.manager.renewalFor(ALICE), null, 'and the time of his last call is kept in memory only');
  later.call(ALICE);
  assert.ok(later.manager.renewalFor(ALICE));
});

// ---- the round --------------------------------------------------------------------------------------------------------------------------

interface Frame {
  owner: string;
  op: { action: string };
  mcpDelegation?: Record<string, unknown>;
}
type Answer = { status: number; body: unknown; socketAbsent?: boolean };

/** A round on a stand-in host: what it names as working, what it answers a renewal, and every frame it is handed. */
function round(
  options: {
    named?: unknown;
    asked?: Answer;
    takes?: (frame: Frame) => Answer;
    mayUse?: (member: string) => boolean | Promise<boolean>;
    ttlMs?: number;
  } = {},
) {
  const w = world(options.ttlMs === undefined ? {} : { ttlMs: options.ttlMs });
  const frames: Frame[] = [];
  const logs: string[] = [];
  const renewal = createBotRenewal({
    delegation: w.manager,
    callHost: async (sent) => {
      const frame = sent as Frame;
      frames.push(frame);
      if (frame.op.action === 'working') return options.asked ?? { status: 200, body: { members: options.named ?? [] } };
      return options.takes?.(frame) ?? { status: 200, body: { renewed: true } };
    },
    mayUse: async (member) => (options.mayUse ?? (() => true))(member),
    log: (line) => logs.push(line),
  });
  return { ...w, renewal, frames, logs };
}

const renewFrames = (frames: readonly Frame[]) => frames.filter((frame) => frame.op.action === 'renew');

test('the Hub asks the host who works and renews for each of those who may still use his bot, with the token alone', async () => {
  const { renewal, frames, call, manager } = round({ named: [ALICE, BOB, CAROL], mayUse: (member) => member !== BOB });
  call(ALICE);
  call(BOB);
  const report = await renewal.round();
  assert.deepEqual(frames[0], { owner: '_hub', op: { action: 'working' } });
  const sent = renewFrames(frames);
  assert.deepEqual(sent.map((frame) => frame.owner), [ALICE], 'not BOB (he may not use his bot now), not CAROL (no call of hers is known)');
  assert.deepEqual(Object.keys(sent[0]!).sort(), ['mcpDelegation', 'op', 'owner']);
  assert.deepEqual(sent[0]!.op, { action: 'renew' });
  assert.deepEqual(Object.keys(sent[0]!.mcpDelegation!), ['token'], 'no address, no certificate: the host keeps those of his last call');
  assert.equal((await manager.verify('Bearer ' + sent[0]!.mcpDelegation!.token))?.principal.id, ALICE);
  assert.deepEqual(report, { named: 3, renewed: 1, ended: 2, notTaken: 0, failed: 0 } satisfies BotRenewalReport);
});

test('a host that did not take the token is counted, and a round with nobody working is none at all', async () => {
  const refused = round({ named: [ALICE], takes: () => ({ status: 200, body: { renewed: false } }) });
  refused.call(ALICE);
  assert.deepEqual(await refused.renewal.round(), { named: 1, renewed: 0, ended: 0, notTaken: 1, failed: 0 });
  const garbled = round({ named: [ALICE], takes: () => ({ status: 200, body: 'renewed' }) });
  garbled.call(ALICE);
  assert.equal((await garbled.renewal.round())?.notTaken, 1, 'only an answer that says renewed: true is believed');
  const idle = round({ named: [] });
  assert.equal(await idle.renewal.round(), null);
  assert.equal(idle.frames.length, 1, 'one question, and nothing to give');
});

test('no host, or one that cannot say who works, renews nothing, and says so once until a round goes well', async () => {
  const absent = round({ asked: { status: 503, body: {}, socketAbsent: true } });
  assert.equal(await absent.renewal.round(), null);
  assert.deepEqual(absent.logs, [], 'no host on this machine is no fault: nobody\'s request runs there');
  const bad = round({ asked: { status: 500, body: { code: 'host_internal_error' } } });
  assert.equal(await bad.renewal.round(), null);
  assert.equal(await bad.renewal.round(), null);
  assert.equal(bad.logs.length, 1, 'the same failure is said once');
  assert.match(bad.logs[0]!, /500/);
  // A host that does not know the question (one older than this Hub) answers an error, and the credentials come with calls as before
  const old = round({ asked: { status: 400, body: { code: 'invalid_request' } } });
  assert.equal(await old.renewal.round(), null);
  assert.equal(renewFrames(old.frames).length, 0);
});

test('what the host names is believed only as far as the Hub\'s own ids go, once each, and a round has a bound', async () => {
  const hostile = round({ named: ['usr_x', 7, null, ALICE, ALICE, '__proto__', { id: ALICE }, 'usr_' + 'A'.repeat(26), ' ' + ALICE] });
  hostile.call(ALICE);
  const report = await hostile.renewal.round();
  assert.deepEqual(renewFrames(hostile.frames).map((frame) => frame.owner), [ALICE]);
  assert.equal(report?.named, 1);
  for (const named of [undefined, 'usr', { members: [ALICE] }, 7]) {
    const odd = round({ asked: { status: 200, body: named === undefined ? {} : { members: named } } });
    assert.equal(await odd.renewal.round(), null, JSON.stringify(named));
    assert.equal(odd.frames.length, 1);
  }
  const many = Array.from({ length: MAX_RENEWED_PER_ROUND + 50 }, (_, index) => 'usr_' + index.toString(36).padStart(26, '0'));
  const flood = round({ named: many });
  const flooded = await flood.renewal.round();
  assert.equal(flooded?.named, MAX_RENEWED_PER_ROUND);
  assert.equal(renewFrames(flood.frames).length, 0, 'none of them has a call of his on record, so nothing is minted for any');
});

test('a host that stops answering ends the round and the rest are counted as not renewed', async () => {
  const { renewal, frames, call, logs } = round({
    named: [ALICE, BOB, CAROL],
    takes: (frame) => (frame.owner === ALICE ? { status: 200, body: { renewed: true } } : { status: 503, body: {}, socketAbsent: false }),
  });
  for (const member of [ALICE, BOB, CAROL]) call(member);
  const report = await renewal.round();
  assert.deepEqual(renewFrames(frames).map((frame) => frame.owner), [ALICE, BOB], 'CAROL waits for the next round, not for the host that does not answer');
  assert.deepEqual(report, { named: 3, renewed: 1, ended: 0, notTaken: 0, failed: 2 });
  assert.equal(logs.length, 1);
});

test('a check that fails for one member does not stop the others, and no token is ever in what the Hub says of it', async () => {
  const rows: SpanRow[] = [];
  const uninstall = installTraceSink({ push: (row) => rows.push(row) });
  try {
    let token = '';
    const { renewal, call, frames, logs } = round({
      named: [ALICE, BOB],
      mayUse: (member) => {
        if (member === ALICE) throw new Error('the check failed for ' + token);
        return true;
      },
    });
    token = call(ALICE).token;
    call(BOB);
    const report = await renewal.round();
    assert.deepEqual(report, { named: 2, renewed: 1, ended: 0, notTaken: 0, failed: 1 });
    assert.deepEqual(renewFrames(frames).map((frame) => frame.owner), [BOB]);
    assert.equal(logs.length, 1);
    const handed = renewFrames(frames).map((frame) => String(frame.mcpDelegation!.token));
    for (const shown of [JSON.stringify(logs), JSON.stringify(rows)]) {
      assert.ok(!shown.includes(token), 'the token of his call');
      for (const secret of handed) assert.ok(!shown.includes(secret), 'the token that was renewed');
    }
    assert.match(logs[0]!, /REDACTED/, 'what masks the Hub\'s logs masked it');
  } finally {
    uninstall();
  }
});

test('a round that renewed is counted in the Hub\'s telemetry as a background round of its own, and one with nobody working is not', async () => {
  const rows: SpanRow[] = [];
  const uninstall = installTraceSink({ push: (row) => rows.push(row) });
  try {
    const all = round({ named: [ALICE, BOB] });
    all.call(ALICE);
    all.call(BOB);
    await all.renewal.round();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0]!.name, rows[0]!.origin, rows[0]!.is_root, rows[0]!.level], ['renew-bot-credential', 'background', true, 'default']);
    assert.equal(rows[0]!.status_message, '2 位成员有请求：续了 2，不再续 0，宿主没收 0，失败 0');
    assert.equal(rows[0]!.user_id, null, 'a renewal is no call of the member: no member is on the round');
    const some = round({ named: [ALICE, BOB], takes: () => ({ status: 200, body: { renewed: false } }) });
    some.call(ALICE);
    await some.renewal.round();
    assert.equal(rows.length, 2);
    assert.equal(rows[1]!.level, 'warning');
    assert.match(rows[1]!.status_message ?? '', /2 位成员有请求：续了 0，不再续 1，宿主没收 1/);
    // A member who may no longer use his bot is where his chain ends, and no fault
    const ended = round({ named: [ALICE], mayUse: () => false });
    ended.call(ALICE);
    await ended.renewal.round();
    assert.equal(rows.length, 3);
    assert.deepEqual([rows[2]!.level, rows[2]!.status_message], ['default', '1 位成员有请求：续了 0，不再续 1，宿主没收 0，失败 0']);
    await round({ named: [] }).renewal.round();
    assert.equal(rows.length, 3, 'nobody working, nothing counted');
  } finally {
    uninstall();
  }
});
