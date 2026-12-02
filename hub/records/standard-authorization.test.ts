// The stores of the MCP standard authorization (decision 125): registered clients with a bounded registration rate; tokens
// that name the client they went to; and revocation by a token's value (RFC 7009). Decision 212 retired invitation codes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { startPostgres } from '../testing/postgres.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords } from '../testing/records.ts';
import type { TestRecordsKit } from '../testing/records.ts';
import type { Principal } from './api.ts';
import { ConflictError, LimitError } from './errors.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

async function rows(kit: TestRecordsKit, text: string): Promise<Record<string, unknown>[]> {
  const client = new pg.Client({ ...kit.database, ssl: false });
  await client.connect();
  try {
    return (await client.query(text)).rows;
  } finally {
    await client.end();
  }
}

const asPrincipal = (user: { id: string; name: string; role: 'user' | 'admin' }): Principal => ({ id: user.id, name: user.name, role: user.role });
const LOOPBACK = ['http://127.0.0.1:43123/callback'];

test('the invitations table is gone (decision 212)', async (t) => {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  assert.deepEqual(await rows(kit, "SELECT to_regclass('public.invitations') AS found"), [{ found: null }]);
});

test('clients register with a bounded rate, and a token names the client it was issued to', async (t) => {
  let clock = Date.parse('2026-11-01T08:00:00.000Z');
  const kit = await openTestRecords({ postgres, now: () => new Date(clock) });
  t.after(() => kit.close());
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('管理员')).user);
  const member = await kit.principals.createUser(admin, '成员');
  await assert.rejects(kit.principals.registerClient(' ', LOOPBACK), TypeError);
  await assert.rejects(kit.principals.registerClient('Circle', []), TypeError);
  await assert.rejects(kit.principals.registerClient('Circle', [`http://127.0.0.1/${'x'.repeat(2000)}`]), TypeError);
  const first = await kit.principals.registerClient('Circle', LOOPBACK);
  assert.match(first.id, /^cli_[0-9a-z]{26}$/);
  assert.deepEqual(await kit.principals.client(first.id), first);
  assert.equal(await kit.principals.client('cli_missing'), null);
  for (let i = 1; i < 100; i++) await kit.principals.registerClient(`Circle ${i}`, LOOPBACK);
  await assert.rejects(kit.principals.registerClient('one too many', LOOPBACK), LimitError);
  clock += 10 * 60 * 1000 + 1;
  await kit.principals.registerClient('after the window', LOOPBACK);

  const issued = await kit.principals.issueToken(asPrincipal(member), member.id, first.name, first.id);
  const [listed] = await kit.principals.tokens(member.id);
  assert.equal(listed.id, issued.id);
  assert.equal(listed.client, first.id);
  assert.equal(listed.label, 'Circle');
  const direct = await kit.principals.issueToken(admin, member.id, 'manual');
  assert.equal((await kit.principals.tokens(member.id)).find((token) => token.id === direct.id)?.client, null);
  await assert.rejects(kit.principals.issueToken(admin, member.id, 'x', 'cli_bad'), TypeError);
  await assert.rejects(kit.principals.issueToken(admin, member.id, 'x', `cli_${'0'.repeat(26)}`), ConflictError);
});

test('a client that led to no token within a day is removed at a later registration; one with a token stays', async (t) => {
  let clock = Date.parse('2026-11-01T08:00:00.000Z');
  const kit = await openTestRecords({ postgres, now: () => new Date(clock) });
  t.after(() => kit.close());
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('管理员')).user);
  const member = await kit.principals.createUser(admin, '成员');
  const unused = await kit.principals.registerClient('unused', LOOPBACK);
  const tokened = await kit.principals.registerClient('tokened', LOOPBACK);
  await kit.principals.issueToken(asPrincipal(member), member.id, 'x', tokened.id);
  clock += 24 * 60 * 60 * 1000 + 1;
  await kit.principals.registerClient('later', LOOPBACK);
  assert.equal(await kit.principals.client(unused.id), null);
  assert.notEqual(await kit.principals.client(tokened.id), null);
});

test('a token label is a hundred characters counted as code points', async (t) => {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('管理员')).user);
  const label = '\u{1F600}'.repeat(100);
  assert.equal((await kit.principals.issueToken(admin, admin.id, label)).label, label);
  await assert.rejects(kit.principals.issueToken(admin, admin.id, `${label}x`), TypeError);
});

test('whoever holds a token may revoke it by its value; it then stops authenticating', async (t) => {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('管理员')).user);
  const member = await kit.principals.createUser(admin, '成员');
  const issued = await kit.principals.issueToken(admin, member.id, 'Circle');
  assert.equal(await kit.principals.revokeTokenValue('not a token'), false);
  assert.equal(await kit.principals.revokeTokenValue(issued.token), true);
  assert.equal(await kit.principals.revokeTokenValue(issued.token), false, 'already revoked');
  assert.equal(await kit.principals.authenticate(`Bearer ${issued.token}`), null);
  const [row] = await rows(kit, `SELECT revoked_by FROM tokens WHERE id = '${issued.id}'`);
  assert.equal(row.revoked_by, member.id, 'revoked by the account the token belongs to');
});
