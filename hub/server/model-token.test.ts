// The token a start_run answer hands the model (R01 R[16]) as the Hub remembers it in process memory: handed again to the same caller
// while it lasts and is live, one issuance for the calls that arrive together, a failure that leaves the caller's answer alone, and the
// check of a request body for a token handed out. A synthetic store of principals; no database.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Principal, Principals } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { CLIENT_TOKEN_REUSE_MS, clientTokenFor, quotesHandedToken, type HandOut } from './model-token.ts';

const HOUR = 3600_000;
const member: Principal = { id: 'usr_' + '1'.repeat(26), name: '合成成员', role: 'user' };
const stranger: Principal = { id: 'usr_' + '2'.repeat(26), name: '合成他人', role: 'user' };

/** A store of principals that issues tokens of 43 characters, remembers which are live, and counts what it was asked. */
function world() {
  let clock = Date.parse('2026-12-02T08:00:00.000Z');
  let issued = 0;
  const live = new Set<string>();
  const asked = { issue: 0, live: 0, calledWith: [] as Array<string | undefined> };
  const control = { gate: Promise.resolve(), failIssue: false, failCheck: false };
  const principals = {
    async issueModelToken(_by: Principal, _client: string | null, calledWith?: string) {
      asked.issue += 1;
      asked.calledWith.push(calledWith);
      await control.gate;
      if (control.failIssue) throw new Error('synthetic failure of the token table');
      issued += 1;
      const token = String(issued).padStart(43, 'T');
      live.add(token);
      return { id: 'tok_' + String(issued).padStart(26, '0'), user: member.id, token, label: '发给模型的短期令牌', created_at: new Date(clock).toISOString(), expires_at: new Date(clock + 12 * HOUR).toISOString() };
    },
    async tokenIsLive(authorization: string) {
      asked.live += 1;
      if (control.failCheck) throw new Error('synthetic failure of the token table');
      return live.has(authorization.slice('Bearer '.length));
    },
  } as unknown as Principals;
  const deps = { records: { principals }, now: () => new Date(clock) } as unknown as Pick<ServerDeps, 'records' | 'now'>;
  const notes: string[] = [];
  const call = (calling = 'tok_' + 'a'.repeat(26), who: Principal = member, token: HandOut['context']['token'] | null = { id: calling, client: null, model: false }): HandOut => ({
    principal: who,
    context: { ...(token === null ? {} : { token }), adminNote: (reason) => notes.push(reason) },
  });
  return { deps, call, notes, asked, control, live, advance: (ms: number) => { clock += ms; }, now: () => clock };
}

test('calls of one caller and one calling token that arrive together share one issuance, and a later call is handed the same token again', async () => {
  const w = world();
  let release!: () => void;
  w.control.gate = new Promise<void>((resolve) => { release = resolve; });
  const together = Promise.all([clientTokenFor(w.deps, w.call()), clientTokenFor(w.deps, w.call()), clientTokenFor(w.deps, w.call())]);
  const elsewhere = clientTokenFor(w.deps, w.call('tok_' + 'b'.repeat(26)));
  release();
  const [first, second, third] = await together;
  assert.ok(first);
  assert.deepEqual([second, third], [first, first]);
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/);
  const other = await elsewhere;
  assert.ok(other);
  assert.notEqual(other.token, first.token, 'another calling token is another issuance');
  assert.equal(w.asked.issue, 2, 'four calls, two issuances');
  assert.deepEqual(w.asked.calledWith.sort(), ['tok_' + 'a'.repeat(26), 'tok_' + 'b'.repeat(26)].sort(), 'each was issued for the token its call came with');
  assert.deepEqual(await clientTokenFor(w.deps, w.call()), first, 'the same token again while it lasts');
  assert.equal(w.asked.issue, 2);
  assert.deepEqual(w.notes, []);
});

test('the same token is handed again while more than two hours of it are left and it is live; otherwise a new one', async () => {
  const w = world();
  const first = (await clientTokenFor(w.deps, w.call()))!;
  w.advance(10 * HOUR - 1000);
  assert.ok(12 * HOUR - (10 * HOUR - 1000) > CLIENT_TOKEN_REUSE_MS);
  assert.deepEqual(await clientTokenFor(w.deps, w.call()), first);
  w.advance(1000);
  const renewed = (await clientTokenFor(w.deps, w.call()))!;
  assert.notEqual(renewed.token, first.token, 'two hours left is not more than two hours');
  w.live.delete(renewed.token);
  const afterRevocation = (await clientTokenFor(w.deps, w.call()))!;
  assert.notEqual(afterRevocation.token, renewed.token, 'a token that is no longer live is not handed again');
  assert.equal(w.asked.issue, 3);
});

test('a call with no token of the Hub\'s, or with one that was itself handed to the model, is handed none', async () => {
  const w = world();
  assert.equal(await clientTokenFor(w.deps, w.call(undefined, member, null)), null);
  assert.equal(await clientTokenFor(w.deps, w.call(undefined, member, { id: 'tok_' + 'c'.repeat(26), client: null, model: true })), null);
  assert.equal(w.asked.issue, 0);
  assert.deepEqual(w.notes, []);
});

test('no token can be issued or checked: the call gets none and the administrator is told, in each call that waited, without any token', async () => {
  const w = world();
  w.control.failIssue = true;
  let release!: () => void;
  w.control.gate = new Promise<void>((resolve) => { release = resolve; });
  const together = Promise.all([clientTokenFor(w.deps, w.call()), clientTokenFor(w.deps, w.call())]);
  release();
  assert.deepEqual(await together, [null, null]);
  assert.equal(w.asked.issue, 1);
  assert.equal(w.notes.length, 2);
  assert.ok(w.notes.every((note) => /^start_run: no client token was issued: Error: synthetic failure of the token table$/.test(note)));
  w.control.failIssue = false;
  const handed = (await clientTokenFor(w.deps, w.call()))!;
  assert.ok(handed, 'the next call tries again');
  w.control.failCheck = true;
  assert.equal(await clientTokenFor(w.deps, w.call()), null, 'the check of the token kept for this caller failed');
  assert.equal(w.notes.length, 3);
  assert.equal(w.notes.some((note) => note.includes(handed.token)), false, 'no note holds a token');
  w.control.failCheck = false;
  assert.deepEqual(await clientTokenFor(w.deps, w.call()), handed, 'and the token is still the one kept');
});

test('a body that quotes a live token handed to the caller is recognised; another caller\'s, a token that ended and one that is not there are not', async () => {
  const w = world();
  const handed = (await clientTokenFor(w.deps, w.call()))!;
  const quoting = JSON.stringify({ jsonrpc: '2.0', params: { arguments: { note: 'bearer ' + handed.token + ' end' } } });
  assert.equal(await quotesHandedToken(w.deps, member, quoting), true);
  assert.equal(await quotesHandedToken(w.deps, member, JSON.stringify({ note: 'no token here' })), false);
  assert.equal(await quotesHandedToken(w.deps, stranger, quoting), false, 'a token handed to someone else is not this caller\'s');
  w.control.failCheck = true;
  assert.equal(await quotesHandedToken(w.deps, member, quoting), true, 'when the table cannot be asked, a quoted token counts as live');
  w.control.failCheck = false;
  w.live.delete(handed.token);
  assert.equal(await quotesHandedToken(w.deps, member, quoting), false, 'a revoked token in a body is harmless');
  const later = (await clientTokenFor(w.deps, w.call()))!;
  assert.equal(await quotesHandedToken(w.deps, member, quoting), false, 'and the old one is not mistaken for the new');
  assert.equal(await quotesHandedToken(w.deps, member, 'x' + later.token + 'x'), true, 'a token glued to other text is found all the same');
  w.advance(13 * HOUR);
  assert.equal(await quotesHandedToken(w.deps, member, 'x' + later.token + 'x'), false, 'a token past its end is not live');
});
