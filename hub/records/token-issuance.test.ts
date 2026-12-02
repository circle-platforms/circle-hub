// Model 38, R01 R[12] (decision 136 ⑫): every token issuance and revocation appends exactly one token_issuance record in
// the transaction of its row change, never holds replayable material, and stays append-only.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { startPostgres } from '../testing/postgres.ts';
import type { TemporaryPostgres } from '../testing/postgres.ts';
import { openTestRecords } from '../testing/records.ts';
import type { TestRecordsKit } from '../testing/records.ts';
import type { Principal } from './api.ts';
import { ConflictError } from './errors.ts';
import { Database, createPool } from './db.ts';
import { sha256Hex } from './digest.ts';
import { grantRuntime } from './migrations.ts';
import { PgPrincipals } from './principals.ts';
import { appendTokenIssuance } from './token-issuance.ts';
import { TokenIssuanceBody } from '../../contracts/src/tokens.ts';

let postgres: TemporaryPostgres;
before(async () => { postgres = await startPostgres(); });
after(async () => { await postgres?.stop(); });

const PASSWORD = 'Synthetic-member-password-71!';
const LOOPBACK = ['http://127.0.0.1:43123/callback'];
const asPrincipal = (user: { id: string; name: string; role: 'user' | 'admin' }): Principal => ({ id: user.id, name: user.name, role: user.role });

async function world(t: { after(fn: () => unknown): void }) {
  let clock = Date.parse('2026-11-04T08:00:00.000Z');
  const now = () => new Date(clock);
  const kit = await openTestRecords({ postgres, now });
  t.after(() => kit.close());
  const db = new Database(createPool(kit.database));
  t.after(() => db.end());
  const tick = () => { clock += 1000; };
  return { kit, db, tick, now };
}

async function records(kit: TestRecordsKit): Promise<TokenIssuanceBody[]> {
  const items = [];
  let cursor: string | null | undefined;
  do {
    const page = await kit.store.list<TokenIssuanceBody>({ kind: 'token_issuance', cursor: cursor ?? undefined, limit: 100 });
    items.push(...page.items);
    cursor = page.next;
  } while (cursor);
  for (const item of items) assert.equal(item.schema, 'token-issuance@1');
  return items.map((item) => TokenIssuanceBody.parse(item.body));
}

/** Every stored byte of the records, their index and their unique keys, to search for replayable material. */
async function storedText(db: Database): Promise<string> {
  const rows = [
    ...(await db.query("SELECT * FROM records WHERE kind = 'token_issuance'")).rows,
    ...(await db.query("SELECT i.* FROM record_index i JOIN records r ON r.digest = i.digest WHERE r.kind = 'token_issuance'")).rows,
    ...(await db.query("SELECT * FROM record_keys WHERE kind = 'token_issuance'")).rows,
  ];
  return JSON.stringify(rows);
}

function assertNoSecret(text: string, secrets: readonly string[]): void {
  for (const secret of secrets) assert.equal(text.includes(secret), false, 'a token_issuance record holds replayable material');
}

test('each issuance and revocation path writes exactly one record with its fields and no token or hash', async (t) => {
  const { kit, db, tick } = await world(t);
  const boot = await kit.principals.bootstrapAdmin('合成管理员');
  const admin = asPrincipal(boot.user);
  const member = await kit.principals.createUser(admin, '合成成员', 'user', { password: PASSWORD, mustChange: false });
  const client = await kit.principals.registerClient('合成客户端', LOOPBACK);
  const secrets: string[] = [boot.token.token, sha256Hex(boot.token.token)];
  const expected: TokenIssuanceBody[] = [{ action: 'issue', token: boot.token.id, user: admin.id, by: null, at: boot.token.created_at, label: '引导', client: null, console_session: false, expires_at: null }];
  assert.deepEqual(await records(kit), expected);

  tick();
  const issued = await kit.principals.issueToken(admin, member.id, '合成笔记本');
  secrets.push(issued.token, sha256Hex(issued.token));
  expected.push({ action: 'issue', token: issued.id, user: member.id, by: admin.id, at: issued.created_at, label: '合成笔记本', client: null, console_session: false, expires_at: null });
  assert.deepEqual(await records(kit), expected);

  tick();
  const authorized = await kit.principals.issueToken(asPrincipal(member), member.id, client.name, client.id);
  secrets.push(authorized.token, sha256Hex(authorized.token));
  expected.push({ action: 'issue', token: authorized.id, user: member.id, by: member.id, at: authorized.created_at, label: client.name, client: client.id, console_session: false, expires_at: null });
  assert.deepEqual(await records(kit), expected);

  tick();
  const verified = await kit.principals.verifyPassword(member.name, PASSWORD);
  assert.ok(verified);
  const session = await kit.principals.openConsoleSession(member.id, verified.revision);
  assert.ok(session);
  secrets.push(session.token, sha256Hex(session.token));
  expected.push({ action: 'issue', token: session.id, user: member.id, by: member.id, at: session.created_at, label: '控制台登录', client: null, console_session: true, expires_at: new Date(Date.parse(session.created_at) + 12 * 60 * 60 * 1000).toISOString() });
  assert.deepEqual(await records(kit), expected);

  tick();
  assert.equal(await kit.principals.revokeToken(admin, issued.id), true);
  const revokedAt = (await kit.principals.tokens(member.id)).find((row) => row.id === issued.id)!.revoked_at!;
  expected.push({ action: 'revoke', token: issued.id, user: member.id, by: admin.id, at: revokedAt });
  assert.deepEqual(await records(kit), expected);

  tick();
  assert.equal(await kit.principals.revokeTokenValue(authorized.token), true);
  const heldAt = (await kit.principals.tokens(member.id)).find((row) => row.id === authorized.id)!.revoked_at!;
  expected.push({ action: 'revoke', token: authorized.id, user: member.id, by: member.id, at: heldAt });
  assert.deepEqual(await records(kit), expected);

  // A password change revokes the account's console sessions and plugin_login tokens, leaving other tokens untouched.
  tick();
  const second = await kit.principals.openConsoleSession(member.id, verified.revision);
  assert.ok(second);
  const pluginFirst = await kit.principals.issuePluginToken!(member.id, verified.revision, '合成插件一');
  assert.ok(pluginFirst);
  const keptDirect = await kit.principals.issueToken(admin, member.id, '保留直连');
  secrets.push(second.token, sha256Hex(second.token), pluginFirst.token, sha256Hex(pluginFirst.token), keptDirect.token, sha256Hex(keptDirect.token));
  expected.push(
    { action: 'issue', token: second.id, user: member.id, by: member.id, at: second.created_at, label: '控制台登录', client: null, console_session: true, expires_at: new Date(Date.parse(second.created_at) + 12 * 60 * 60 * 1000).toISOString() },
    { action: 'issue', token: pluginFirst.id, user: member.id, by: member.id, at: pluginFirst.created_at, label: '合成插件一', client: null, console_session: false, expires_at: null },
    { action: 'issue', token: keptDirect.id, user: member.id, by: admin.id, at: keptDirect.created_at, label: '保留直连', client: null, console_session: false, expires_at: null },
  );
  tick();
  assert.equal(await kit.principals.changePassword(asPrincipal(member), PASSWORD, PASSWORD + 'x'), true);
  const changedAt = new Date(Date.parse(second.created_at) + 1000).toISOString();
  for (const id of [session.id, second.id, pluginFirst.id].sort()) expected.push({ action: 'revoke', token: id, user: member.id, by: member.id, at: changedAt });
  assert.deepEqual(await records(kit), expected);
  assert.equal((await kit.principals.authenticate('Bearer ' + keptDirect.token))?.id, member.id);

  // An administrator's reset revokes the console sessions and plugin_login tokens opened since, by the administrator.
  tick();
  const again = await kit.principals.verifyPassword(member.name, PASSWORD + 'x');
  assert.ok(again);
  const third = await kit.principals.openConsoleSession(member.id, again.revision);
  assert.ok(third);
  const pluginSecond = await kit.principals.issuePluginToken!(member.id, again.revision, '合成插件二');
  assert.ok(pluginSecond);
  secrets.push(third.token, sha256Hex(third.token), pluginSecond.token, sha256Hex(pluginSecond.token));
  expected.push(
    { action: 'issue', token: third.id, user: member.id, by: member.id, at: third.created_at, label: '控制台登录', client: null, console_session: true, expires_at: new Date(Date.parse(third.created_at) + 12 * 60 * 60 * 1000).toISOString() },
    { action: 'issue', token: pluginSecond.id, user: member.id, by: member.id, at: pluginSecond.created_at, label: '合成插件二', client: null, console_session: false, expires_at: null },
  );
  tick();
  await kit.principals.resetPassword(admin, member.id);
  for (const id of [third.id, pluginSecond.id].sort()) expected.push({ action: 'revoke', token: id, user: member.id, by: admin.id, at: new Date(Date.parse(third.created_at) + 1000).toISOString() });
  assert.deepEqual(await records(kit), expected);
  assert.equal((await kit.principals.authenticate('Bearer ' + keptDirect.token))?.id, member.id);

  // Exactly one record per row change, findable by the account and by the subject.
  assert.equal((await kit.store.findMany({ key: 'token.issuance.user', values: [member.id], kind: 'token_issuance' })).length, expected.filter((row) => row.user === member.id).length);
  assert.equal((await kit.store.findMany({ key: 'token.issuance.subject', values: [issued.id], kind: 'token_issuance' })).length, 2);
  assertNoSecret(await storedText(db), secrets);
});

test('a refused or failed change writes no record, and a failing record write undoes the row change', async (t) => {
  const { kit, db, now } = await world(t);
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('合成管理员')).user);
  const member = await kit.principals.createUser(admin, '合成成员');
  const other = await kit.principals.createUser(admin, '合成他人');
  const token = await kit.principals.issueToken(admin, member.id, '合成');
  const baseline = (await records(kit)).length;

  // Refusals: someone else's token, an unknown or already revoked token, a disabled account.
  assert.equal(await kit.principals.revokeToken(asPrincipal(other), token.id), false);
  await assert.rejects(kit.principals.issueToken(asPrincipal(other), member.id, '越权'));
  assert.equal(await kit.principals.revokeTokenValue(randomBytes(32).toString('base64url')), false);
  assert.equal((await records(kit)).length, baseline);
  assert.equal(await kit.principals.revokeToken(admin, token.id), true);
  assert.equal(await kit.principals.revokeToken(admin, token.id), false);
  assert.equal(await kit.principals.revokeTokenValue(token.token), false);
  assert.equal((await records(kit)).length, baseline + 1);
  await kit.principals.setDisabled(admin, member.id, true);
  await assert.rejects(kit.principals.issueToken(admin, member.id, '停用后'));
  assert.equal((await records(kit)).length, baseline + 1);
  await kit.principals.setDisabled(admin, member.id, false);

  // The same transaction: when the record cannot be appended, the token rows do not change either.
  const sessionUser = await kit.principals.createUser(admin, '合成会话', 'user', { password: PASSWORD, mustChange: false });
  const check = await kit.principals.verifyPassword(sessionUser.name, PASSWORD);
  assert.ok(await kit.principals.openConsoleSession(sessionUser.id, check!.revision));
  const live = await kit.principals.issueToken(admin, member.id, '合成二');
  const tokens = (await db.query('SELECT * FROM tokens ORDER BY id')).rows;
  const users = (await db.query('SELECT * FROM users ORDER BY id')).rows;
  const count = (await records(kit)).length;
  const failing = new PgPrincipals(db, now, { put: async () => { throw new Error('synthetic record failure'); } });
  await assert.rejects(failing.issueToken(admin, member.id, '失败'), /synthetic record failure/);
  await assert.rejects(failing.revokeToken(admin, live.id), /synthetic record failure/);
  await assert.rejects(failing.revokeTokenValue(live.token), /synthetic record failure/);
  await assert.rejects(failing.resetPassword(admin, sessionUser.id), /synthetic record failure/);
  assert.deepEqual((await db.query('SELECT * FROM tokens ORDER BY id')).rows, tokens);
  assert.deepEqual((await db.query('SELECT * FROM users ORDER BY id')).rows, users, 'the reset that could not record its revocation changed no password');
  assert.equal((await records(kit)).length, count);
});

test('token issuance records are append-only and one action happens once per subject', async (t) => {
  const { kit, db } = await world(t);
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('合成管理员')).user);
  const token = await kit.principals.issueToken(admin, admin.id, '合成');
  const stored = await kit.store.getByKey('token_issuance', `${token.id}:issue`);
  assert.ok(stored);
  await assert.rejects(db.query("UPDATE records SET body = '{}' WHERE digest = $1", [stored.digest]), (error: { code?: string }) => error.code === 'HU001');
  await assert.rejects(db.query('DELETE FROM records WHERE digest = $1', [stored.digest]), (error: { code?: string }) => error.code === 'HU001');
  await assert.rejects(db.query('DELETE FROM record_keys WHERE digest = $1', [stored.digest]), (error: { code?: string }) => error.code === 'HU001');
  const body = { action: 'issue', token: token.id, user: admin.id, by: admin.id, at: '2026-11-04T09:00:00.000Z', label: '合成重写', client: null, console_session: false, expires_at: null } as const;
  await assert.rejects(kit.store.withTransaction((tx) => appendTokenIssuance(kit.store, body, tx)), /已经有记录/);
  assert.deepEqual((await kit.store.getByKey('token_issuance', `${token.id}:issue`))?.digest, stored.digest);
  await assert.rejects(kit.store.withTransaction((tx) => appendTokenIssuance(kit.store, { ...body, sha256: sha256Hex(token.token) } as never, tx)));
});

test('member deletion revokes the live tokens with one record each, naming its operation', async (t) => {
  const { kit, db } = await world(t);
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('合成管理员')).user);
  const member = await kit.principals.createUser(admin, '合成成员', 'user', { password: PASSWORD, mustChange: false });
  const kept = await kit.principals.issueToken(admin, member.id, '合成一');
  const earlier = await kit.principals.issueToken(admin, member.id, '合成二');
  assert.equal(await kit.principals.revokeToken(admin, earlier.id), true);
  const verified = await kit.principals.verifyPassword(member.name, PASSWORD);
  const session = await kit.principals.openConsoleSession(member.id, verified!.revision);
  assert.ok(session);
  // The token handed to the model is one of the live tokens the deletion ends (R01 R[16]); it needs no rule of its own.
  const handed = await kit.principals.issueModelToken!(asPrincipal(member), null, kept.id);
  const deletions = kit.memberDeletions!;
  const preview = await deletions.preview(admin, member.id);
  const operation = randomUUID();
  const intent = await deletions.prepare(admin, { ...preview, operation_id: operation });
  const revocations = (await records(kit)).filter((row) => row.action === 'revoke' && row.user === member.id);
  assert.deepEqual(revocations.filter((row) => 'member_deletion' in row), [kept.id, session.id, handed.id].sort().map((token) => ({ action: 'revoke', token, user: member.id, by: admin.id, at: intent.at, member_deletion: operation })));
  assert.equal(revocations.filter((row) => 'token' in row && row.token === earlier.id).length, 1, 'an earlier revocation is not recorded again');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM tokens WHERE user_id = $1 AND revoked_at IS NULL', [member.id])).rows[0].n, 0);
  // Repeating the prepared operation and finishing it revoke nothing more and write no further record; the records stay.
  const count = (await records(kit)).length;
  await deletions.prepare(admin, { ...preview, operation_id: operation });
  await deletions.finish(admin, member.id, intent.operation_id);
  assert.equal((await records(kit)).length, count);
  assert.equal((await kit.store.list({ kind: 'member_deletion' })).items.length, 1);
});

test('the runtime role hands out, checks, lists and ends the tokens handed to the model with its existing grants (R01 R[16])', async (t) => {
  const { kit, db } = await world(t);
  const role = 'synthetic_model_tokens_' + randomBytes(4).toString('hex'), password = randomBytes(20).toString('hex');
  await db.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
  await db.query('REVOKE TEMPORARY ON DATABASE "' + kit.database.database + '" FROM PUBLIC');
  await grantRuntime(db, role);
  const runtime = new Database(createPool({ ...kit.database, user: role, password }));
  t.after(() => runtime.end());
  const principals = new PgPrincipals(runtime, () => new Date());
  const admin = asPrincipal((await principals.bootstrapAdmin('合成管理员')).user);
  const member = await principals.createUser(admin, '合成成员', 'user', { password: PASSWORD, mustChange: false });
  const own = await principals.issueToken(asPrincipal(member), member.id, '合成笔记本');
  const other = await principals.issueToken(asPrincipal(member), member.id, '合成平板');
  const handed = await principals.issueModelToken!(asPrincipal(member), null, own.id);
  assert.equal(await principals.tokenIsLive!('Bearer ' + handed.token), true);
  assert.deepEqual((await principals.tokens(member.id)).map((row) => row.label).sort(), ['合成平板', '合成笔记本', '发给模型的短期令牌'].sort());
  assert.equal(await principals.revokeToken(asPrincipal(member), own.id), true, 'the revocation takes the tokens handed to the model with it');
  assert.equal(await principals.tokenIsLive!('Bearer ' + handed.token), false);
  const again = await principals.issueModelToken!(asPrincipal(member), null, other.id);
  assert.equal(await principals.revokeTokenValue(other.token), true);
  assert.equal(await principals.tokenIsLive!('Bearer ' + again.token), false);
  const third = await principals.issueModelToken!(asPrincipal(member), null);
  assert.equal(await principals.changePassword(asPrincipal(member), PASSWORD, PASSWORD + 'x'), true);
  assert.equal(await principals.tokenIsLive!('Bearer ' + third.token), false);
  const fourth = await principals.issueModelToken!(asPrincipal(member), null);
  await principals.setDisabled(admin, member.id, true);
  await principals.setDisabled(admin, member.id, false);
  assert.equal(await principals.tokenIsLive!('Bearer ' + fourth.token), false, 'disabling ended it');
  const revoked = (await records(kit)).filter((row) => row.action === 'revoke').map((row) => 'token' in row ? row.token : '').sort();
  assert.deepEqual(revoked, [own.id, handed.id, other.id, again.id, third.id, fourth.id].sort());
});

test('the runtime role writes the records with its existing grants', async (t) => {
  const { kit, db } = await world(t);
  const role = 'synthetic_tokens_' + randomBytes(4).toString('hex'), password = randomBytes(20).toString('hex');
  await db.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}'`);
  await db.query('REVOKE TEMPORARY ON DATABASE "' + kit.database.database + '" FROM PUBLIC');
  await grantRuntime(db, role);
  const runtime = new Database(createPool({ ...kit.database, user: role, password }));
  t.after(() => runtime.end());
  const principals = new PgPrincipals(runtime, () => new Date());
  const admin = asPrincipal((await principals.bootstrapAdmin('合成管理员')).user);
  const member = await principals.createUser(admin, '合成成员');
  const client = await principals.registerClient('合成客户端', LOOPBACK);
  const token = await principals.issueToken(asPrincipal(member), member.id, client.name, client.id);
  assert.equal(await principals.revokeToken(admin, token.id), true);
  assert.deepEqual((await records(kit)).map((row) => row.action), ['issue', 'issue', 'revoke']);
});

test('the tokens handed to the model end with the token they were handed for, with a password change or reset and with disabling the account, one record each (R01 R[16])', async (t) => {
  const { kit, tick } = await world(t);
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('合成管理员')).user);
  const member = await kit.principals.createUser(admin, '合成成员', 'user', { password: PASSWORD, mustChange: false });
  const other = await kit.principals.createUser(admin, '合成他人', 'user', { password: PASSWORD, mustChange: false });
  const phone = await kit.principals.issueToken(admin, member.id, '合成手机');
  const laptop = await kit.principals.issueToken(admin, member.id, '合成笔记本');
  const ofMember = asPrincipal(member);
  const handed = (parent: { id: string }) => kit.principals.issueModelToken!(ofMember, null, parent.id);
  const live = (...tokens: Array<{ token: string }>) => Promise.all(tokens.map(async (one) => (await kit.principals.authenticate('Bearer ' + one.token)) !== null));
  type Revocation = Extract<TokenIssuanceBody, { action: 'revoke' }>;
  const revocations = async (): Promise<Revocation[]> => (await records(kit)).filter((row): row is Revocation => row.action === 'revoke' && row.user === member.id);
  const stranger = await kit.principals.issueModelToken!(asPrincipal(other), null);

  // Revoking a token of the account ends every token handed to the model for it (the table does not say for which each was minted),
  // and nothing of another account or of the account's other tokens; each revocation is a record of its own, by whoever revoked.
  const first = await handed(phone);
  const second = await handed(laptop);
  tick();
  assert.equal(await kit.principals.revokeToken(ofMember, phone.id), true);
  assert.deepEqual(await live(phone, first, second, laptop, stranger), [false, false, false, true, true]);
  const afterPhone = await revocations();
  assert.deepEqual(afterPhone.map((row) => row.token).sort(), [phone.id, first.id, second.id].sort());
  assert.ok(afterPhone.every((row) => row.by === member.id && row.at === afterPhone[0]!.at && !('member_deletion' in row)));
  assert.equal(await kit.principals.revokeToken(ofMember, first.id), false, 'a token already revoked is not revoked or recorded again');
  assert.equal((await revocations()).length, 3);

  // The same by the value of the token (RFC 7009), as the holder.
  const third = await handed(laptop);
  tick();
  assert.equal(await kit.principals.revokeTokenValue(phone.token), false);
  assert.deepEqual(await live(third), [true], 'a token that was revoked before revokes nothing more');
  assert.equal(await kit.principals.revokeTokenValue(laptop.token), true);
  assert.deepEqual(await live(laptop, third), [false, false]);
  assert.equal((await revocations()).length, 5);

  // A token handed to the model ends alone, and so does a console session: neither is what the others were handed for.
  const own = await kit.principals.issueToken(admin, member.id, '合成平板');
  const fourth = await kit.principals.issueModelToken!(ofMember, null, own.id);
  const fifth = await kit.principals.issueModelToken!(ofMember, null, own.id);
  const verified = (await kit.principals.verifyPassword(member.name, PASSWORD))!;
  const session = (await kit.principals.openConsoleSession(member.id, verified.revision))!;
  tick();
  assert.equal(await kit.principals.revokeToken(ofMember, fourth.id), true);
  assert.equal(await kit.principals.revokeToken(ofMember, session.id), true);
  assert.deepEqual(await live(own, fourth, fifth), [true, false, true]);
  assert.equal((await revocations()).length, 7);
  // Signing out of the console revokes the session by its value (login-pages.ts): that takes none of them either.
  const signedIn = (await kit.principals.openConsoleSession(member.id, verified.revision))!;
  assert.equal(await kit.principals.revokeTokenValue(signedIn.token), true);
  assert.deepEqual(await live(own, fifth), [true, true]);
  assert.equal((await revocations()).length, 8);

  // A password change ends them, with the console sessions and plugin logins it ends already; the member's own tokens stay.
  const sixth = await handed(own);
  tick();
  assert.equal(await kit.principals.changePassword(ofMember, PASSWORD, PASSWORD + 'x'), true);
  assert.deepEqual(await live(own, fifth, sixth), [true, false, false]);
  const changed = (await revocations()).slice(8);
  assert.deepEqual(changed.map((row) => row.token).sort(), [fifth.id, sixth.id].sort());
  assert.ok(changed.every((row) => row.by === member.id));

  // An administrator's reset ends them too, by the administrator.
  const seventh = await handed(own);
  tick();
  await kit.principals.resetPassword(admin, member.id);
  assert.deepEqual(await live(own, seventh), [true, false]);
  const reset = (await revocations()).slice(10);
  assert.deepEqual(reset.map((row) => row.token), [seventh.id]);
  assert.ok(reset.every((row) => row.by === admin.id));

  // So does disabling the account, and enabling it again does not bring them back, as it does not bring back a console session.
  const eighth = await handed(own);
  tick();
  await kit.principals.setDisabled(admin, member.id, true);
  const disabled = (await revocations()).slice(11);
  assert.deepEqual(disabled.map((row) => row.token), [eighth.id]);
  assert.ok(disabled.every((row) => row.by === admin.id));
  await kit.principals.setDisabled(admin, member.id, false);
  assert.deepEqual(await live(own, eighth, stranger), [true, false, true]);
});

test('a token is handed to the model only for a call whose own token is still live where the new one is written (R01 R[16])', async (t) => {
  const { kit, db, now, tick } = await world(t);
  const admin = asPrincipal((await kit.principals.bootstrapAdmin('合成管理员')).user);
  const member = asPrincipal(await kit.principals.createUser(admin, '合成成员'));
  const other = await kit.principals.createUser(admin, '合成他人');
  const parent = await kit.principals.issueToken(admin, member.id, '合成手机');
  const foreign = await kit.principals.issueToken(admin, other.id, '合成他人的');
  const count = async () => (await records(kit)).length;
  const issued = await kit.principals.issueModelToken!(member, null, parent.id);
  assert.notEqual(await kit.principals.authenticate('Bearer ' + issued.token), null);
  tick();
  assert.equal(await kit.principals.revokeToken(member, parent.id), true);
  const before = await count();
  // A call made with a token that is live is handed one, as before.
  const another = await kit.principals.issueModelToken!(member, null, (await kit.principals.issueToken(admin, member.id, '合成平板')).id);
  assert.notEqual(await kit.principals.authenticate('Bearer ' + another.token), null);
  const created = await count();
  // One whose token was revoked meanwhile, someone else's, an unknown one: no token is made and nothing is written.
  for (const calledWith of [parent.id, foreign.id, 'tok_' + '0'.repeat(26)]) {
    await assert.rejects(kit.principals.issueModelToken!(member, null, calledWith), ConflictError, calledWith);
  }
  await assert.rejects(kit.principals.issueModelToken!(member, null, 'not-a-token-id'), TypeError);
  assert.equal(await count(), created);
  assert.ok(before < created);
  const rows = (await db.query("SELECT count(*)::int AS n FROM tokens WHERE label = '发给模型的短期令牌'")).rows[0];
  assert.equal(rows.n, 2, 'only the two tokens the calls with a live token were handed');
  // A call whose token has ended on its own gets none either.
  const ended = await kit.principals.issueToken(admin, member.id, '合成会过期');
  await db.query('UPDATE tokens SET expires_at = $2 WHERE id = $1', [ended.id, new Date(now().getTime() - 1000).toISOString()]);
  await assert.rejects(kit.principals.issueModelToken!(member, null, ended.id), ConflictError);
});
