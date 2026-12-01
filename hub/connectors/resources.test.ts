import { addSyntheticResource, setSyntheticCredential, setSyntheticCredentials, syntheticStoredCredential } from './testing/credentials.ts';
// Resource administration and ResourceCatalogPort: admins decide and see addresses; users see rows without them through the
// admin API and nothing through the catalog port; definitions are content-addressed and bound by resource_config decisions;
// credentials go to the vault, passwords only as the digest their system requires; `describe` gives admins one resource's
// credential names, vault entries and digest rules, never a value.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { canonicalBytes, sha256Hex } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { ConnectorError } from './errors.ts';
import { openConnectorKit, type ConnectorKit } from './testing/kit.ts';
import { AGILE_FUNCTIONS, agileSystem, writePack } from './testing/packs.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(() => postgres?.stop());

async function kit(t: { after: (fn: () => Promise<void>) => void }): Promise<ConnectorKit> {
  const k = await openConnectorKit(postgres);
  t.after(() => k.close());
  return k;
}

const agileInput = (overrides: Record<string, unknown> = {}) => ({
  system_pack: 'agile-test',
  name: '合成敏捷平台（测试）',
  environment: 'test' as const,
  origins: { 'agile-oauth': 'http://192.0.2.10:8080', 'agile-api': 'http://192.0.2.10:8080' },
  allow_plaintext: ['http://192.0.2.10:8080'],
  settings: { roots: ['7714'] },
  ...overrides,
});

async function code(promise: Promise<unknown>): Promise<string> {
  try { await promise; return 'resolved'; } catch (error) { return error instanceof ConnectorError ? error.code : `other: ${String(error)}`; }
}

const addAgile = (k: ConnectorKit, by = k.admin, over: Record<string, unknown> = {}) => addSyntheticResource(k.records, k.packs, k.connectors, by, agileInput(over));
const failVault = (vault: ConnectorKit['records']['vault'], method: string, rejectWith: () => Promise<never>) =>
  new Proxy(vault, { get(t, key) { if (key === method) return rejectWith; const v = Reflect.get(t, key, t); return typeof v === 'function' ? v.bind(t) : v; } });
const setCred = (k: ConnectorKit, id: string, name: string, val: string, by = k.admin) => setSyntheticCredential(k.records, k.connectors, by, id, name, val);
async function setupAgile(t: { after: (fn: () => Promise<void>) => void }) {
  const k = await kit(t);
  return { k, record: await addAgile(k) };
}

test('an admin adds a resource; its definition is bound by a resource_config decision', async (t) => {
  const { k, record } = await setupAgile(t);
  assert.match(record.id, /^res_[0-9a-hjkmnp-tv-z]{26}$/);
  assert.ok(Object.values(record.credentials).every(entry=>/^\$\{secret:DEMO_[A-F0-9]+\}$/.test(entry)));
  assert.deepEqual(record.credential_digests, { username: 'plain', password: 'sha512_base64' });
  assert.equal(record.system_pack, 'agile-test@1.0.0', 'the version current at configuration time, exactly');
  assert.equal(record.system_pack_digest, k.handles.agile.digest);
  assert.equal(record.created_by, k.admin.id);
  const decision = await k.records.authorizations.resourceConfig(record.id);
  assert.ok(decision !== null);
  assert.equal(decision.body.permission, 'resource_config');
  assert.equal(decision.body.bound, sha256Hex(canonicalBytes(record)));
  assert.equal(decision.body.decided_by, k.admin.id);
  assert.deepEqual(JSON.parse(Buffer.from((await k.records.objects.get(decision.body.bound!))!).toString()), record);
});

test('only admins configure; bad definitions are refused with the reason', async (t) => {
  const k = await kit(t);
  assert.equal(await code(addAgile(k, k.user)), 'ACCESS_DENIED');
  assert.equal(await code(addAgile(k, { ...k.admin, id: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t', name: 'ghost' })), 'ACCESS_DENIED');
  assert.equal(await code(addAgile(k, k.admin, { system_pack: 'no-such-pack' })), 'PACK_UNAVAILABLE');
  k.packs.set(await writePack(k.packRoot, { id: 'not-a-system', kind: 'workflow', system: {} }));
  assert.equal(await code(addAgile(k, k.admin, { system_pack: 'not-a-system' })), 'PACK_UNAVAILABLE');
  const cases: Record<string, unknown>[] = [
    { origins: { 'agile-api': 'http://192.0.2.10:8080' } },
    { origins: { 'agile-oauth': 'http://192.0.2.10:8080', 'agile-api': 'http://192.0.2.10:8080', other: 'http://192.0.2.10:8080' } },
    { origins: { 'agile-oauth': 'http://192.0.2.10:8080/', 'agile-api': 'http://192.0.2.10:8080' } },
    { origins: { 'agile-oauth': ["http:/","/user:","pw@192",".0.2.1","0:8080"].join(''), 'agile-api': 'http://192.0.2.10:8080' } },
    { allow_plaintext: ['http://192.0.2.99'] }, { environment: 'staging' }, { settings: { note: 'password=Synthetic#Pass42' } }, { limits: { concurrency: 100 } },
  ];
  for (const overrides of cases) assert.equal(await code(addAgile(k, k.admin, overrides)), 'RESOURCE_INVALID', JSON.stringify(overrides));
  assert.deepEqual(await k.connectors.admin.listResources(k.admin), []);
});

test('addresses are for admins only; the catalog port gives users nothing', async (t) => {
  const { k, record } = await setupAgile(t);
  const forAdmin = await k.connectors.admin.listResources(k.admin);
  assert.deepEqual(forAdmin, [{ id: record.id, system_pack: 'agile-test@1.0.0', name: record.name, environment: 'test', enabled: true, origins: record.origins, allow_plaintext: record.allow_plaintext }]);
  const forUser = await k.connectors.admin.listResources(k.user);
  assert.deepEqual(forUser, [{ id: record.id, system_pack: 'agile-test@1.0.0', name: record.name, environment: 'test', enabled: true }]);
  assert.deepEqual(await k.connectors.catalog.list(k.admin), forAdmin);
  assert.deepEqual(await k.connectors.catalog.list(k.user), []);
  assert.deepEqual(await k.connectors.catalog.list({ id: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t', name: 'ghost', role: 'admin' }), [], 'a principal that is not an account');
  // A demoted admin loses the view at once (the account is re-read).
  const second = await k.records.principals.createUser(k.admin, 'bob', 'admin');
  assert.equal((await k.connectors.catalog.list(second)).length, 1);
  await k.records.principals.setRole(k.admin, second.id, 'user');
  assert.deepEqual(await k.connectors.catalog.list(second), []);
});

test('disable and enable are decisions; a disabled resource reads nothing', async (t) => {
  const { k, record } = await setupAgile(t);
  assert.equal(await k.connectors.reader.accepts('agile:mindmap:abc'), true);
  assert.equal(await code(k.connectors.admin.disable(k.user, record.id)), 'ACCESS_DENIED');
  await k.connectors.admin.disable(k.admin, record.id, '维护');
  assert.equal((await k.connectors.admin.listResources(k.admin))[0].enabled, false);
  assert.equal(await k.connectors.reader.accepts('agile:mindmap:abc'), false);
  const read = await k.connectors.reader.read('agile:mindmap:abc', { principal: k.user, purpose: 'test' });
  assert.equal(read.ok, false);
  await k.connectors.admin.enable(k.admin, record.id);
  assert.equal(await k.connectors.reader.accepts('agile:mindmap:abc'), true);
  const history = await k.records.authorizations.history({ permission: 'resource_config', object: record.id });
  assert.deepEqual(history.items.map((r) => r.body.revoked), [false, true, false], 'grant, revoke, grant (newest first)');
});

test('a disabled resource is updated and stays disabled: the new definition and the disabling that follows it are decided in one transaction (open item of 2026-11-30)', async (t) => {
  const { k, record } = await setupAgile(t);
  await k.connectors.admin.disable(k.admin, record.id, '维护');
  assert.equal(await code(k.connectors.admin.updateResource(k.user, record.id, { name: 'x' })), 'ACCESS_DENIED');
  const updated = await k.connectors.admin.updateResource(k.admin, record.id, { name: '停用时改名' });
  assert.equal(updated.name, '停用时改名');
  const [listed] = await k.connectors.admin.listResources(k.admin);
  assert.equal(listed.enabled, false, 'it is still disabled');
  assert.equal(listed.name, '停用时改名', 'and the definition in force is the new one');
  assert.equal(await k.connectors.reader.accepts('agile:mindmap:abc'), false, 'it still reads nothing');
  assert.equal(await k.records.authorizations.resourceConfig(record.id), null, 'no configuration is in force');
  const history = await k.records.authorizations.history({ permission: 'resource_config', object: record.id });
  assert.deepEqual(history.items.map((r) => [r.body.revoked, r.body.bound === null]), [[true, true], [false, false], [true, true], [false, false]], 'added, disabled, the update and the disabling it carries (newest first)');
  assert.equal(history.items[0].body.supersedes, history.items[1].digest, 'the disabling follows the definition');
  assert.equal(history.items[1].body.bound, sha256Hex(canonicalBytes(updated)));
  await k.connectors.admin.enable(k.admin, record.id);
  assert.equal((await k.connectors.admin.listResources(k.admin))[0].enabled, true);
  assert.equal(await k.connectors.reader.accepts('agile:mindmap:abc'), true);
  assert.equal((await k.connectors.admin.describe(k.admin, record.id))!.name, '停用时改名', 'it is enabled with the definition the update wrote');
});

test('an update is a new definition under the same id with the same vault entries', async (t) => {
  const { k, record } = await setupAgile(t);
  const updated = await k.connectors.admin.updateResource(k.admin, record.id, { name: '改名后', settings: { roots: ['7714', '7001'] } });
  assert.equal(updated.id, record.id);
  assert.equal(updated.name, '改名后');
  assert.deepEqual(updated.credentials, record.credentials);
  assert.equal(updated.created_at, record.created_at);
  const decision = await k.records.authorizations.resourceConfig(record.id);
  assert.equal(decision?.body.bound, sha256Hex(canonicalBytes(updated)));
  assert.equal(decision?.body.supersedes !== null, true);
  assert.equal((await k.connectors.admin.listResources(k.admin))[0].name, '改名后');
});

test('credentials: admins only, declared names only, passwords kept as Base64(SHA-512)', async (t) => {
  const { k, record } = await setupAgile(t);
  assert.equal(await code(setCred(k, record.id, 'password', 'Synthetic#Pass42', k.user)), 'ACCESS_DENIED');
  assert.equal(await code(setCred(k, record.id, 'token', 'x1234567')), 'RESOURCE_INVALID');
  assert.equal(await code(setCred(k, record.id, 'password', 'bad\nvalue')), 'RESOURCE_INVALID');
  assert.equal(await code(setCred(k, 'res_01jacd5z8q3w7v9h2k4m6n8p0t', 'password', 'x')), 'RESOURCE_INVALID');
  await setCred(k, record.id, 'username', 'reader');
  await setCred(k, record.id, 'password', 'Synthetic#Pass42');
  assert.equal(await syntheticStoredCredential(k.records,record,'username'), 'reader');
  assert.equal(await syntheticStoredCredential(k.records,record,'password'), createHash('sha512').update('Synthetic#Pass42').digest('base64'));
  const logged = JSON.stringify(k.log);
  assert.ok((await k.records.variables.listSecrets(k.admin)).length===2);
  assert.ok(!logged.includes('Synthetic#Pass42') && !logged.includes(createHash('sha512').update('Synthetic#Pass42').digest('base64')));
  assert.equal(await code(k.connectors.admin.loginStatus(k.user, record.id)), 'ACCESS_DENIED');
  assert.deepEqual(await k.connectors.admin.loginStatus(k.admin, record.id), { token: false, expiresAt: null, obtainedAt: null, cooldownUntil: null, failure: null, stopped: false });
});

test('several named credentials commit atomically and a failed validation leaves prior versions in force', async t=>{
  const { k, record } = await setupAgile(t);
  const set = (by: typeof k.admin, values: Record<string, string>) => setSyntheticCredentials(k.records, k.connectors, by, record.id, values);
  assert.equal(await code(set(k.user,{username:'reader',password:'Synthetic#Pass42'})),'ACCESS_DENIED');
  for(const values of ([{},{username:'reader',token:'x1234567'},{username:'reader',password:'bad\nvalue'}] as Record<string,string>[]))assert.equal(await code(set(k.admin,values)),'RESOURCE_INVALID');
  assert.deepEqual(await k.records.variables.listSecrets(k.admin),[]);
  await set(k.admin,{username:'reader',password:'Synthetic#Pass42'});
  const previous=(await k.records.variables.listSecrets(k.admin)).map(v=>[v.name,v.version,v.revoked]);
  assert.equal(await syntheticStoredCredential(k.records,record,'username'),'reader');
  assert.equal(await syntheticStoredCredential(k.records,record,'password'),createHash('sha512').update('Synthetic#Pass42').digest('base64'));
  await assert.rejects(set(k.admin,{username:'changed',password:'bad\nvalue'}));
  assert.deepEqual((await k.records.variables.listSecrets(k.admin)).map(v=>[v.name,v.version,v.revoked]),previous);
});

test('an update that changes credential declarations preserves named material shared by other definitions', async (t) => {
  const { k, record } = await setupAgile(t);
  await setCred(k, record.id, 'username', 'reader');
  await setCred(k, record.id, 'password', 'Synthetic#Pass42');
  const system = agileSystem() as { auth: Record<string, unknown> };
  system.auth = { ...system.auth, credentials: [{ name: 'password', digest: 'sha512_base64' }], login: { ...(system.auth.login as object), body: { password: '{password}' } } };
  k.packs.set(await writePack(k.packRoot, { id: 'agile-test', version: '1.1.0', system, functions: AGILE_FUNCTIONS }));
  const updated = await k.connectors.admin.updateResource(k.admin, record.id, { system_pack: 'agile-test@1.1.0' });
  assert.deepEqual(Object.keys(updated.credentials), ['password']);
  assert.equal(await syntheticStoredCredential(k.records,record,'username'),'reader','removing a definition reference does not delete named material');
  assert.ok(await syntheticStoredCredential(k.records,record,'password'), 'an unchanged one stays');
  assert.deepEqual((await k.connectors.admin.describe(k.admin,record.id))?.credentials.map(c=>[c.name,c.set,c.version]),[['password',true,1]]);
  assert.equal(await code(k.connectors.admin.resetLogin(k.user, record.id)), 'ACCESS_DENIED');
});

test('describe: one resource for admins, enabled or not, with its credential names, vault entries, digest rules and whether each is set; never a value', async (t) => {
  const { k, record } = await setupAgile(t);
  assert.deepEqual(await k.connectors.admin.describe(k.admin, record.id), {
    id: record.id, system_pack: 'agile-test@1.0.0', name: record.name, environment: 'test', enabled: true, origins: record.origins, allow_plaintext: record.allow_plaintext,
    credentials: [{ name: 'password', entry: record.credentials.password, digest: 'sha512_base64', set: false }, { name: 'username', entry: record.credentials.username, digest: 'plain', set: false }],
  });
  await setCred(k, record.id, 'password', 'Synthetic#Pass42');
  const described = await k.connectors.admin.describe(k.admin, record.id);
  assert.deepEqual(described?.credentials.map((c) => [c.name, c.set]), [['password', true], ['username', false]]);
  const shown = JSON.stringify(described);
  assert.ok(!shown.includes('Synthetic#Pass42') && !shown.includes(createHash('sha512').update('Synthetic#Pass42').digest('base64')), 'never a value or its digest');
  // Admins only; absent and not a resource id are null.
  assert.equal(await code(k.connectors.admin.describe(k.user, record.id)), 'ACCESS_DENIED');
  assert.equal(await code(k.connectors.admin.describe({ id: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t', name: 'ghost', role: 'admin' }, record.id)), 'ACCESS_DENIED');
  assert.equal(await k.connectors.admin.describe(k.admin, 'res_01jacd5z8q3w7v9h2k4m6n8p0t'), null);
  assert.equal(await k.connectors.admin.describe(k.admin, 'jev'), null);
  // A disabled resource is described too: its credential can be set before it is enabled again.
  await k.connectors.admin.disable(k.admin, record.id);
  assert.equal((await k.connectors.admin.describe(k.admin, record.id))?.enabled, false);
  // An anonymous system declares none; describing needs neither the system pack nor the vault key.
  const site = await addSyntheticResource(k.records, k.packs, k.connectors, k.admin, { system_pack: 'buildsite-test', name: '合成构建站', environment: 'test', origins: { 'build-site': 'http://192.0.2.20' } });
  k.packs.remove('buildsite-test');
  k.connectors.refresh();
  assert.deepEqual((await k.connectors.admin.describe(k.admin, site.id))?.credentials, []);
  const keyless = failVault(k.records.vault, 'secretMetadata', () => Promise.reject(new Error('密钥库主密钥不存在')));
  const cli = k.make({ records: { ...k.records, vault: keyless } });
  assert.deepEqual((await cli.admin.describe(k.admin, site.id))?.credentials, []);
  await assert.rejects(cli.admin.describe(k.admin, record.id), /密钥库主密钥不存在/);
});

test('a reset whose session entry cannot be removed is an error for the admin, naming the system code and no path', async (t) => {
  const { k, record } = await setupAgile(t);
  await setCred(k, record.id, 'username', 'reader');
  await setCred(k, record.id, 'password', 'Synthetic#Pass42');
  const stuck = failVault(k.records.vault, 'remove', () => Promise.reject(Object.assign(new Error('EACCES: permission denied, unlink synthetic-vault/connector.x.session.sealed'), { code: 'EACCES' })));
  const failed = async (p: Promise<unknown>): Promise<string> => {
    try { await p; return 'resolved'; } catch (e) {
      assert.ok(e instanceof ConnectorError); assert.equal(e.code, 'STORE_FAILED');
      assert.ok(!e.message.includes('synthetic-vault'), 'no path in the message'); return e.message;
    }
  };
  // A process without the resource's runtime (the CLI), and one whose runtime holds the session (it showed the status).
  const cli = k.make({ records: { ...k.records, vault: stuck } });
  assert.match(await failed(cli.admin.resetLogin(k.admin, record.id)), /登录状态没能从密钥库清除（EACCES）/);
  const viewer = k.make({ records: { ...k.records, vault: stuck } });
  await viewer.admin.loginStatus(k.admin, record.id);
  assert.match(await failed(viewer.admin.resetLogin(k.admin, record.id)), /EACCES/);
  assert.ok(!k.log.some((event) => event.event === 'login_reset'), 'no reset is reported that did not happen');
  assert.ok(k.log.some((event) => event.event === 'session_reset_failed'));
});

test('other resource configurations of the Hub (not resource ids) are not resources', async (t) => {
  const { k, record } = await setupAgile(t);
  // A configuration decision about something else, as the records package makes for an accepted credential scan.
  await k.records.authorizations.configureResource(k.admin, `scan:${'a'.repeat(64)}`, 'b'.repeat(64), 'not a resource');
  const listed = await k.connectors.admin.listResources(k.admin);
  assert.deepEqual(listed.map((row) => row.id), [record.id]);
  assert.ok(!k.log.some((event) => event.event === 'resource_unreadable'));
});

test('updateResource prunes stale allow_plaintext when origins change without explicit allow_plaintext, keeps it when origins unchanged or roles kept', async (t) => {
  const { k, record } = await setupAgile(t);
  const renamed = await k.connectors.admin.updateResource(k.admin, record.id, { name: '新名字', settings: { roots: ['7714', '7001'] } });
  assert.deepEqual(renamed.allow_plaintext, ['http://192.0.2.10:8080']);
  const moved = await k.connectors.admin.updateResource(k.admin, record.id, { origins: { 'agile-oauth': 'https://oauth.example.invalid', 'agile-api': 'https://api.example.invalid' } });
  assert.deepEqual(moved.allow_plaintext, []);
  const withPlain = await k.connectors.admin.updateResource(k.admin, record.id, { origins: { 'agile-oauth': 'http://192.0.2.30:8080', 'agile-api': 'http://192.0.2.30:8080' }, allow_plaintext: ['http://192.0.2.30:8080'] });
  assert.deepEqual(withPlain.allow_plaintext, ['http://192.0.2.30:8080']);
  const partial = await k.connectors.admin.updateResource(k.admin, record.id, { origins: { 'agile-oauth': 'https://oauth.example.invalid', 'agile-api': 'http://192.0.2.30:8080' } });
  assert.deepEqual(partial.allow_plaintext, ['http://192.0.2.30:8080']);
});
