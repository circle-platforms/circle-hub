// What the Hub writes for a member's environment (environments.ts): the inventory document its bookings read, published as the Hub's own act
// with the member named, the same again as no change, a changed inventory of the same environment as a new revision, and a document of
// another name or of somebody else's under the same name left alone. Temporary PostgreSQL, synthetic content only.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { docPointerName } from '../../refs/api.ts';
import { Database, canonicalBytes, createPool, sha256Hex, type Principal } from '../../records/api.ts';
import { LeaseService } from '../../leases/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openTestRecords } from '../../testing/records.ts';
import { ExecutorRegistry, BOUND_PROGRAM } from '../../dispatch/api.ts';
import { addSyntheticExecutor } from '../../dispatch/testing/credentials.ts';
import { definition } from '../../dispatch/testing/definition.ts';
import { probes } from '../../dispatch/testing/probes.ts';
import { createDocs } from '../docs.ts';
import { createHostedEnvironments, documentCopyName, inventoryDocumentName } from './environments.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const manifestOf = (environment: string, devices: string[]) => ({
  schema: 'test-bed-manifest@1',
  beds: [{ name: environment, devices: devices.map((name, index) => ({ name, type: 'client', ipv4: [`192.0.2.${10 + index}/26`], ipv6: [] })), services: [], reserved: [] }],
});

async function world(t: { after(fn: () => unknown): void }) {
  const kit = await openTestRecords({ postgres });
  t.after(() => kit.close());
  const admin = (await kit.principals.bootstrapAdmin('管理员')).user;
  const member = await kit.principals.createUser(admin, '合成成员', 'user');
  const principal = (u: { id: string; name: string; role: Principal['role'] }): Principal => ({ id: u.id, name: u.name, role: u.role });
  const docs = createDocs({ records: kit, workflows: { byDigest: async () => null, forUser: async () => null, summaries: async () => [] } as never });
  // The registry knows the two document slots the compile workflow declares for an executor.
  const executors = new ExecutorRegistry(kit, async () => [{ slot: 'contract', executor_document: true }, { slot: 'profile', executor_document: true }] as never);
  const other = await kit.principals.createUser(admin, '合成成员乙', 'user');
  return { kit, docs, executors, environments: createHostedEnvironments({ records: kit, docs, leases: { registrations: async () => [] }, executors }), admin: principal(admin), member: principal(member), other: principal(other) };
}

test('the inventory document is published as an administrator\'s act that names the member, and published again it changes nothing', async (t) => {
  const w = await world(t);
  const manifest = manifestOf('bed-x', ['client0']);
  const first = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest });
  assert.ok(first.ok);
  assert.equal(first.document, 'member-bed-bed-x');
  assert.equal(first.document, inventoryDocumentName('bed-x'));
  assert.equal(first.sha256, sha256Hex(canonicalBytes(manifest)));
  assert.deepEqual(await w.docs.show(first.document), { name: first.document, sha256: first.sha256, size: canonicalBytes(manifest).byteLength });
  const history = await w.kit.pointers.history(docPointerName(first.document));
  assert.equal(history.items.length, 1);
  const detail = history.items[0]!.body.detail as { by: string | null; note: string | null };
  assert.equal(detail.by, w.admin.id, 'the record is the Hub\'s own act: an enabled administrator, not the member');
  assert.match(String(detail.note), /合成成员/);
  assert.match(String(detail.note), /bed-x/);
  const again = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest });
  assert.deepEqual(again, first);
  assert.equal((await w.kit.pointers.history(docPointerName(first.document))).items.length, 1, 'no new revision');
});

test('a changed inventory of the same environment is a new revision of the same document', async (t) => {
  const w = await world(t);
  const first = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  const second = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0', 'client1']) });
  assert.ok(first.ok && second.ok);
  assert.equal(second.document, first.document);
  assert.notEqual(second.sha256, first.sha256);
  assert.equal((await w.docs.show(first.document))?.sha256, second.sha256);
});

test('a document the Hub did not make for this environment is not overwritten, and the member is told why', async (t) => {
  const w = await world(t);
  const foreign = canonicalBytes({ schema: 'test-bed-manifest@1', beds: [{ name: 'bed-other', devices: [], services: [], reserved: [] }] });
  await w.docs.put(w.admin, 'member-bed-bed-x', foreign, { fileName: 'member-bed-bed-x.json' });
  const refused = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  assert.ok(!refused.ok);
  assert.match(refused.message, /member-bed-bed-x.*占用/);
  assert.equal((await w.docs.show('member-bed-bed-x'))?.sha256, sha256Hex(foreign), 'the head is what it was');
});

test('a name that cannot be a document name, and a Hub with no enabled administrator, are answered in words and write nothing', async (t) => {
  const w = await world(t);
  const tooLong = await w.environments.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'b'.repeat(54), manifest: manifestOf('x', ['client0']) });
  assert.ok(!tooLong.ok);
  assert.match(tooLong.message, /文档名/);
  const none = createHostedEnvironments({ records: { principals: { list: async () => [w.member] }, objects: w.kit.objects } as never, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors });
  const noAdmin = await none.publishInventory({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', manifest: manifestOf('bed-x', ['client0']) });
  assert.ok(!noAdmin.ok);
  assert.match(noAdmin.message, /管理员/);
  assert.equal(await w.docs.show('member-bed-bed-x'), null);
});

// ---------------------------------------------------------------- the environments the Hub knows through their executors

test('an environment is known with the devices and types of the inventory its executor names, also when the executor names it through an ordinary variable', async (t) => {
  const w = await world(t);
  const typed = { schema: 'test-bed-manifest@1', beds: [{ name: 'env-v', devices: [{ name: 'lb0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [] }, { name: 'client0', type: 'client', ipv4: ['192.0.2.11/26'], ipv6: [] }], services: [], reserved: [] }] };
  const inventory = await w.docs.put(w.admin, 'synthetic-bed-inventory', canonicalBytes(typed), { fileName: 'synthetic-bed-inventory.json' });
  const resources = ['bed/env-v/lb0', 'bed/env-v/client0'];
  const types = async () => (await w.environments.known('bed/')).map((one) => [one.environment, one.document, one.devices.map((device) => `${device.name}:${device.type}`)]);

  // The digest written in the definition.
  const literal = await addSyntheticExecutor(w.kit, w.executors, w.admin, { ...definition(ENDPOINT), target: 'bed-v', resources, manifest_sha256: inventory.sha256 }, 'synthetic-key');
  assert.deepEqual(await types(), [['env-v', 'synthetic-bed-inventory', ['lb0:load-balancer', 'client0:client']]]);

  // The same digest held by an ordinary variable: the registered source has the reference, and the devices are the same.
  await w.kit.variables.setVariable(w.admin, 'SYNTHETIC_BED_INVENTORY', inventory.sha256, '合成：清单摘要');
  await w.executors.update(w.admin, literal.id, { ...definition(ENDPOINT), target: 'bed-v', resources, manifest_sha256: '${var:SYNTHETIC_BED_INVENTORY}' });
  assert.equal((await w.executors.readSource(literal.id))!.source.manifest_sha256, '${var:SYNTHETIC_BED_INVENTORY}', 'the source keeps the reference');
  assert.equal((await w.executors.bindings()).find((binding) => binding.id === literal.id)?.manifest, inventory.sha256, 'a binding has the digest, not the reference');
  assert.deepEqual(await types(), [['env-v', 'synthetic-bed-inventory', ['lb0:load-balancer', 'client0:client']]]);

  // The variable now holds a digest no published document has: the environment is still known, by the names of its devices only.
  await w.kit.variables.setVariable(w.admin, 'SYNTHETIC_BED_INVENTORY', 'e'.repeat(64), '合成：换成没有发布的摘要');
  assert.deepEqual(await types(), [['env-v', null, ['lb0:null', 'client0:null']]]);
});

// ---------------------------------------------------------------- binding an environment to a verification program

const ENDPOINT = 'http://127.0.0.1:1/mcp';
const CONTRACT = Buffer.from(JSON.stringify({ schema: 'runner-contract@1', synthetic: true }));
const PROFILE = Buffer.from(JSON.stringify({
  schema: 'runtime-profile@1', bed: 'program-bed', device_count: 2,
  seats: [{ object: 'seat-object', device: 'lb0', ordinal: 0 }],
  hosts: [{ object: 'host-object', method: 'run', device: 'client0' }],
}));

/** What an administrator registers for a verification program: the definition of an executor, disabled and without devices. */
const programSource = (endpoint = ENDPOINT, patch: Record<string, unknown> = {}) => {
  const raw = definition(endpoint);
  return {
    ...raw, enabled: false, resources: [], manifest_sha256: null, target: 'program-bed', refused_tools: ['synthetic_admin_reset'],
    input_documents: { contract: 'runner-contract', profile: 'runtime-profile' },
    allowed_tools: [...raw.allowed_tools, 'inspect_seat'],
    probes: { ...probes, seats: ['lb0', 'client0'].map((seat, index) => ({ ...probes.seats[index]!, seat, index, manifest: { ...probes.seats[index]!.manifest, device: '/devices/' + (index + 7) } })) },
    ...patch,
  };
};

async function withProgram(t: { after(fn: () => unknown): void }, patch: Record<string, unknown> = {}) {
  const w = await world(t);
  await w.docs.put(w.admin, 'runner-contract', CONTRACT, { fileName: 'runner-contract.json' });
  await w.docs.put(w.admin, 'runtime-profile', PROFILE, { fileName: 'runtime-profile.json' });
  const program = await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource(ENDPOINT, patch), 'synthetic-key');
  // The member owns the environment's lease prefix, as he does by the time the component binds it: that is what lets him be given its executor.
  const db = new Database(createPool(w.kit.database, 2));
  t.after(() => db.end());
  const registered = await new LeaseService(db, { records: w.kit.store }).register({ prefix: 'bed/env-x/', declaredPrefix: 'bed/', owner: w.member.id, by: w.member.id, reason: '合成登记' });
  assert.ok(registered.ok);
  return { ...w, program };
}

const request = (w: { member: Principal }, program: string, devices = ['lb0', 'client0'], environment = 'env-x') => ({
  owner: { id: w.member.id, name: w.member.name },
  environment,
  program,
  inventory: { sha256: 'b'.repeat(64) },
  devices,
  resources: devices.map((name) => `bed/${environment}/${name}`),
  documents: { contract: CONTRACT, profile: Buffer.from(JSON.stringify({ ...JSON.parse(PROFILE.toString()), bed: environment })) },
});

test('the program is the one an administrator registered at the address the environment names, and its documents come with it', async (t) => {
  const w = await withProgram(t);
  for (const endpoint of [ENDPOINT, 'http://127.0.0.1:1/mcp/']) {
    const found = await w.environments.program({ endpoint, environment: 'env-x' });
    assert.ok(found.ok, endpoint);
    assert.equal(found.program.id, w.program.id);
    assert.deepEqual(Object.keys(found.program.documents).sort(), ['contract', 'profile']);
    assert.equal(Buffer.from(found.program.documents.profile!).toString(), PROFILE.toString());
  }
});

test('an address no administrator registered is no program: the member is told what is missing and who can supply it, and nothing is written', async (t) => {
  const w = await withProgram(t);
  const before = (await w.executors.sources(w.admin)).length;
  const none = await w.environments.program({ endpoint: 'http://127.0.0.1:9/mcp', environment: 'env-x' });
  assert.ok(!none.ok);
  assert.match(none.said, /^现在还不能上机验证：/);
  assert.match(none.said, /127\.0\.0\.1:9/);
  assert.match(none.said, /管理员/);
  assert.equal((await w.executors.sources(w.admin)).length, before);
});

test('an executor that is enabled or has devices is no program, whatever its address', async (t) => {
  const w = await world(t);
  await w.docs.put(w.admin, 'runner-contract', CONTRACT);
  await w.docs.put(w.admin, 'runtime-profile', PROFILE);
  await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource(ENDPOINT, { enabled: true }), 'synthetic-key');
  await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource('http://127.0.0.1:2/mcp', { resources: ['bed/other/lb0'] }), 'synthetic-key');
  for (const endpoint of [ENDPOINT, 'http://127.0.0.1:2/mcp']) assert.ok(!(await w.environments.program({ endpoint, environment: 'env-x' })).ok, endpoint);
});

test('two programs at one address are not guessed between', async (t) => {
  const w = await withProgram(t);
  await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource(ENDPOINT, { target: 'program-other' }), 'synthetic-key');
  const found = await w.environments.program({ endpoint: ENDPOINT, environment: 'env-x' });
  assert.ok(!found.ok);
  assert.match(found.said, /2 个验证程序/);
});

test('binding derives the executor of the environment from the program: its devices, its inventory, its own copies of the documents, enabled, given to its owner, all recorded as the Hub\'s act with the member named', async (t) => {
  const w = await withProgram(t);
  const bound = await w.environments.bind(request(w, w.program.id));
  assert.ok(bound.ok, JSON.stringify(bound));
  const made = (await w.executors.readSource(bound.executor))!.source;
  assert.equal(made.enabled, true);
  assert.equal(made.target, 'env-x');
  assert.deepEqual(made.resources, ['bed/env-x/lb0', 'bed/env-x/client0']);
  assert.equal(made.manifest_sha256, 'b'.repeat(64));
  assert.deepEqual(made.input_documents, { contract: documentCopyName('contract', 'env-x'), profile: documentCopyName('profile', 'env-x') });
  assert.equal(made.precheck_context[BOUND_PROGRAM], w.program.id);
  assert.equal(made.endpoint, ENDPOINT, 'the program\'s address and credential, nobody else\'s');
  assert.equal(made.credential, (await w.executors.readSource(w.program.id))!.source.credential);
  assert.deepEqual((made.probes as { seats: Array<{ seat: string; manifest: { device: string } }> }).seats.map((seat) => [seat.seat, seat.manifest.device]), [['lb0', '/devices/0'], ['client0', '/devices/1']], 'a seat is read from the device at its place in the environment\'s inventory');
  // The program is what it was.
  const program = (await w.executors.readSource(w.program.id))!.source;
  assert.equal(program.enabled, false);
  assert.deepEqual(program.resources, []);
  // The copies are the environment's own documents.
  assert.equal((await w.docs.show(made.input_documents!.contract!))?.sha256, sha256Hex(CONTRACT));
  assert.equal(JSON.parse(Buffer.from((await w.kit.objects.get((await w.docs.show(made.input_documents!.profile!))!.sha256))!).toString()).bed, 'env-x');
  assert.equal(JSON.parse(PROFILE.toString()).bed, 'program-bed', 'and the program\'s are untouched');
  // The record is the Hub's act: an enabled administrator decided it, and the note names the member.
  const record = (await w.kit.authorizations.resourceConfig('executor.' + bound.executor))!;
  assert.equal(record.body.decided_by, w.admin.id);
  assert.match(String(record.body.note), /合成成员/);
  assert.match(String(record.body.note), /env-x/);
  for (const name of Object.values(made.input_documents!)) {
    const moves = await w.kit.pointers.history(docPointerName(name));
    assert.equal((moves.items[0]!.body.detail as { by: string }).by, w.admin.id);
    assert.match(String((moves.items[0]!.body.detail as { note: string }).note), /合成成员/);
  }
  // He is given the executor of his own environment, as anybody he shares it with will be.
  assert.equal(await w.kit.authorizations.isActive('resource_assign', w.member.id, bound.executor), true);
  assert.equal(await w.kit.authorizations.isActive('resource_assign', w.other.id, bound.executor), false);
});

test('binding the same environment again changes the executor it made and makes no second one', async (t) => {
  const w = await withProgram(t);
  const first = await w.environments.bind(request(w, w.program.id));
  const again = await w.environments.bind({ ...request(w, w.program.id, ['lb0', 'client0', 'extra0']), inventory: { sha256: 'c'.repeat(64) } });
  assert.ok(first.ok && again.ok);
  assert.equal(again.executor, first.executor);
  const made = (await w.executors.sources(w.admin)).filter((entry) => entry.source.resources.length > 0);
  assert.equal(made.length, 1);
  assert.equal(made[0]!.source.manifest_sha256, 'c'.repeat(64));
  assert.deepEqual(made[0]!.source.resources, ['bed/env-x/lb0', 'bed/env-x/client0', 'bed/env-x/extra0']);
  // The same environment is still the one the program is bound to.
  assert.ok((await w.environments.program({ endpoint: ENDPOINT, environment: 'env-x' })).ok);
});

test('one program serves one environment: another environment is told it is taken, without the other\'s name', async (t) => {
  const w = await withProgram(t);
  assert.ok((await w.environments.bind(request(w, w.program.id))).ok);
  const second = await w.environments.program({ endpoint: ENDPOINT, environment: 'env-y' });
  assert.ok(!second.ok);
  assert.match(second.said, /已经绑给了另一套环境/);
  assert.doesNotMatch(second.said, /env-x/);
});

test('devices the program probes that the environment does not have are named, and nothing is registered', async (t) => {
  const w = await withProgram(t);
  const before = (await w.executors.sources(w.admin)).length;
  const refused = await w.environments.bind(request(w, w.program.id, ['lb0']));
  assert.ok(!refused.ok);
  assert.match(refused.said, /client0/);
  assert.match(refused.said, /^现在还不能上机验证：/);
  assert.equal((await w.executors.sources(w.admin)).length, before);
});

test('a program whose registration still lacks what dispatch needs binds nothing, and the member is told what it lacks', async (t) => {
  const w = await withProgram(t, { refused_tools: [] });
  const before = (await w.executors.sources(w.admin)).length;
  const refused = await w.environments.bind(request(w, w.program.id));
  assert.ok(!refused.ok);
  assert.match(refused.said, /refused_tools/);
  assert.match(refused.said, /管理员/);
  assert.equal((await w.executors.sources(w.admin)).length, before);
});
