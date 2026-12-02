// What the Hub writes for a member's environment (environments.ts): the inventory document its bookings read, published as the Hub's own act
// with the member named, the same again as no change, a changed inventory of the same environment as a new revision, and a document of
// another name or of somebody else's under the same name left alone. Temporary PostgreSQL, synthetic content only.
import assert from 'node:assert/strict';
import { createHash, X509Certificate } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { docPointerName } from '../../refs/api.ts';
import { Database, canonicalBytes, createPool, sha256Hex, type Principal, type RecordsKit } from '../../records/api.ts';
import { LeaseService } from '../../leases/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../testing/postgres.ts';
import { openTestRecords } from '../../testing/records.ts';
import { ExecutorRegistry, BOUND_PROGRAM, type ProgramReach } from '../../dispatch/api.ts';
import { addSyntheticExecutor } from '../../dispatch/testing/credentials.ts';
import { definition } from '../../dispatch/testing/definition.ts';
import { probes } from '../../dispatch/testing/probes.ts';
import { createAuthority } from '../../platform/tls.ts';
import type { HostedEnvironments } from '../../ports.ts';
import { createHubAutomationBacking } from '../../../packs/system/automation-platform/hub-backing.ts';
import { AutomationPlatformStore } from '../../../packs/system/automation-platform/store.ts';
import type { AutomationBedInventory, CallerIdentity } from '../../../packs/system/automation-platform/types.ts';
import { createDocs } from '../docs.ts';
import { INSTALLED_KIT, createHostedEnvironments, proofInUse, documentCopyName, installedProgramTarget, inventoryDocumentName, programKeyName } from './environments.ts';
import { ProgramDownloads, bootstrapScript, loadProgramKits, programCommand } from './program-kits.ts';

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
  assert.equal(none.unregistered, true, 'no program is registered for the environment at all: the one case in which an installation is offered');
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
  for (const endpoint of [ENDPOINT, 'http://127.0.0.1:2/mcp']) {
    const found = await w.environments.program({ endpoint, environment: 'env-x' });
    assert.ok(!found.ok, endpoint);
    assert.equal(found.unregistered, true, endpoint + ': it is no program, so none is registered');
  }
});

test('two programs at one address are not guessed between', async (t) => {
  const w = await withProgram(t);
  await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource(ENDPOINT, { target: 'program-other' }), 'synthetic-key');
  const found = await w.environments.program({ endpoint: ENDPOINT, environment: 'env-x' });
  assert.ok(!found.ok);
  assert.match(found.said, /2 个验证程序/);
  assert.equal(found.unregistered, undefined, 'programs are registered; which one is not decided, and nobody is told to install over them');
});

test('a program that is registered but cannot be bound is not an unregistered one: the answer says what is missing and does not call for an installation', async (t) => {
  // The program reads a document nobody published.
  const w = await withProgram(t, { input_documents: { contract: 'runner-contract', profile: 'profile-nobody-published' } });
  const unreadable = await w.environments.program({ endpoint: ENDPOINT, environment: 'env-x' });
  assert.ok(!unreadable.ok);
  assert.equal(unreadable.unregistered, undefined);
  assert.match(unreadable.said, /profile-nobody-published（profile）在 Hub 里读不到/);
  assert.match(unreadable.said, /管理员/);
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
  assert.equal(second.unregistered, undefined, 'the program is there, and bound: not a program to install');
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

// ---------------------------------------------------------------- installing the verification program from a kit the Hub holds (D06 R[9], decision 214)
//
// A kit an administrator placed under the data root lets the member put the program on the jump host of his own environment: the Hub makes
// one key for that one program (kept in its vault, made once; only a digest goes to the jump host), answers with one command, and, once the
// jump host that fetched the installation hands in the receipt and the program answers to the key at the address it reports, registers it as a
// program and binds the environment to it. Real records, docs, vault and executor registry; a kit directory in a temporary folder; the Hub's
// way of reaching the program is the stand-in below (the real one is hub/dispatch/program-reach.test.ts) and "the jump host fetched the
// script" is what the test says by hand (fetched): what the handler records on a GET is hub/server/assemble/program-kits.test.ts. The
// addresses are the documentation ranges: the Hub installs to no address that only this machine answers at.

type Installing = HostedEnvironments & Required<Pick<HostedEnvironments, 'prepareProgram' | 'attachProgram'>>;

const KIT_SCRIPT = '#!/bin/bash\necho "RECEIPT {}"\n';
const KIT_PAYLOAD = 'synthetic payload';
const digestOf = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const JUMP_HOST = '192.0.2.50';
const ORIGIN = 'http://192.0.2.1:7420';
const KIT_TTL_MS = 60 * 60 * 1000;
const RECEIPT_ENDPOINT = 'https://' + JUMP_HOST + ':8443/mcp';
/** The certificate a program presents, and another one: real certificates, for an executor definition insists that its CA parses. */
const CERTIFICATE = new X509Certificate(createAuthority().cert).raw;
const OTHER_CERTIFICATE = new X509Certificate(createAuthority().cert).raw;
const DEVICES = [
  { name: 'lb0', type: 'load-balancer', addresses: ['192.0.2.10/26'], build: 'Rel_SYN_1' },
  { name: 'client0', type: 'client', addresses: ['192.0.2.11/26'], build: null },
];
/**
 * An IPv4 address from its octets. The ranges the Hub refuses (this machine's, link-local, multicast) and the networks it does not are generic, and
 * the repository keeps every address outside the documentation ranges out of its source text (.github/checks/address-id-check.ts).
 */
const ip4 = (...octets: number[]): string => octets.join('.');
/** The DER a PEM block holds. */
const derOf = (pem: string): Buffer => Buffer.from(pem.replace(/-----(?:BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, ''), 'base64');

/** One kit in a directory of kits: two files and the definition every program installed from it is registered with. */
async function placeKit(root: string, id: string, definition?: Record<string, unknown>): Promise<string> {
  const directory = join(root, id);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'install.sh'), KIT_SCRIPT);
  await writeFile(join(directory, 'payload.bin'), KIT_PAYLOAD);
  // What each program has of its own (its address and certificate, its key) is what the Hub adds when it registers one.
  const executor = definition ?? Object.fromEntries(Object.entries(programSource(ENDPOINT)).filter(([name]) => name !== 'endpoint' && name !== 'ca'));
  await writeFile(join(directory, 'kit.json'), JSON.stringify({
    schema: 'program-kit@1',
    id,
    title: '合成验证程序',
    script: 'install.sh',
    files: [{ name: 'install.sh', sha256: digestOf(KIT_SCRIPT), size: Buffer.byteLength(KIT_SCRIPT) }, { name: 'payload.bin', sha256: digestOf(KIT_PAYLOAD), size: Buffer.byteLength(KIT_PAYLOAD) }],
    executor,
  }));
  return directory;
}

async function installing(t: { after(fn: () => unknown): void }, options: { kits?: string[]; definition?: Record<string, unknown> } = {}) {
  const w = await world(t);
  await w.docs.put(w.admin, 'runner-contract', CONTRACT, { fileName: 'runner-contract.json' });
  await w.docs.put(w.admin, 'runtime-profile', PROFILE, { fileName: 'runtime-profile.json' });
  const directory = await mkdtemp(join(tmpdir(), 'environments-kits-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const id of options.kits ?? ['kit-a']) await placeKit(directory, id, options.definition);
  const clock = { at: Date.parse('2026-12-02T00:00:00.000Z') };
  const downloads = new ProgramDownloads({ now: () => new Date(clock.at), ttlMs: KIT_TTL_MS });
  // The vault is the real one; what is written to it through the Hub's own calls is kept here as well, to count it.
  const set: Array<{ names: string[]; reason: string }> = [];
  const secrets: Pick<RecordsKit['variables'], 'setSecrets' | 'readSecrets'> = {
    setSecrets: (by, input, reason, validate) => {
      set.push({ names: input.map((one) => one.name), reason });
      return w.kit.variables.setSecrets(by, input, reason, validate);
    },
    readSecrets: (requests) => w.kit.variables.readSecrets(requests),
  };
  // A vault that does not answer: the question whether a name is there is then not answered either.
  const vault = { unreadable: false };
  const hasSecret = async (name: string): Promise<boolean> => {
    if (vault.unreadable) throw new Error('synthetic: the vault cannot be read');
    return (await w.kit.vault.secretMetadata(name)) !== null;
  };
  // How the Hub reaches the program before it is registered: what it asks, and what the stand-in answers.
  const asked = { certificate: [] as Array<{ host: string; port: number }>, ping: [] as Array<{ endpoint: string; pem: string; key: string }> };
  const answers: { certificate: Uint8Array | null; status: number | null } = { certificate: CERTIFICATE, status: 200 };
  const reach: ProgramReach = {
    async certificate(host, port) { asked.certificate.push({ host, port }); return answers.certificate; },
    async ping(endpoint, pem, key) { asked.ping.push({ endpoint, pem, key }); return answers.status; },
  };
  const logs: string[] = [];
  const programs = { directory, downloads, secrets, hasSecret, reach, log: (line: string) => void logs.push(line) };
  const environments = createHostedEnvironments({ records: w.kit, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors, programs }) as Installing;
  const owner = { id: w.member.id, name: w.member.name };
  const prepare = (patch: Partial<Parameters<Installing['prepareProgram']>[0]> = {}) => environments.prepareProgram({ owner, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN, ...patch });
  const attach = (patch: Partial<Parameters<Installing['attachProgram']>[0]> = {}) => environments.attachProgram({ owner, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE), ...patch });
  /** The jump host runs the command: the Hub saw the script of the environment's command fetched from this address. */
  const fetched = (from = JUMP_HOST, environment = 'bed-x'): void => { downloads.of(environment)!.fetchedFrom = [from]; };
  /** A command asked for and run on the jump host. */
  const ready = async (patch: Partial<Parameters<Installing['prepareProgram']>[0]> = {}) => {
    const offered = await prepare(patch);
    assert.ok(offered.ok, JSON.stringify(offered));
    fetched(JUMP_HOST, patch.environment ?? 'bed-x');
    return offered;
  };
  /** The key the Hub holds for an environment's program, read from the vault. */
  const key = async (environment = 'bed-x'): Promise<string> => (await w.kit.variables.readSecrets([{ name: programKeyName(environment) }]))[0]!.value;
  const registered = async () => (await w.executors.sources(w.admin)).filter((entry) => isProgramSource(entry.source));
  /** How often the Hub reached for the program: read for its certificate, and called with a key. */
  const reached = () => ({ certificate: asked.certificate.length, ping: asked.ping.length });
  return { ...w, directory, clock, downloads, set, vault, asked, answers, logs, programs, environments, owner, prepare, attach, fetched, ready, key, registered, reached };
}
type Installed = Awaited<ReturnType<typeof installing>>;

/** A count that is read, not asserted into the type of what was counted. */
const sizeOf = (list: readonly unknown[]): number => list.length;
/** An executor that is a program: disabled, and without devices. */
const isProgramSource = (source: { enabled: boolean; resources: readonly string[] }): boolean => source.enabled === false && source.resources.length === 0;

test('a Hub that was given nothing to install from offers the member no installation and registers nothing', async (t) => {
  const w = await world(t);
  const environments = w.environments as Installing;
  const owner = { id: w.member.id, name: w.member.name };
  const offered = await environments.prepareProgram({ owner, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN });
  assert.ok(!offered.ok);
  assert.match(offered.said, /没有可以由成员安装的验证程序/);
  assert.match(offered.said, /管理员/);
  const attached = await environments.attachProgram({ owner, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE) });
  assert.ok(!attached.ok);
  assert.equal(attached.kind, 'setup');
  assert.match(attached.said, /没有可以由成员安装的验证程序，登记不了/);
  assert.equal((await w.executors.sources(w.admin)).length, 0);
});

test('with no kit, with a kit that cannot be used and with two kits, each is answered in its own words when a command is asked for, and no key is made, no command opened, no program registered', async (t) => {
  const empty = await installing(t, { kits: [] });
  const absent = await installing(t, { kits: [] });
  await rm(absent.directory, { recursive: true });
  const unusable = await installing(t);
  await rm(join(unusable.directory, 'kit-a', 'payload.bin'));
  const two = await installing(t, { kits: ['kit-a', 'kit-b'] });
  for (const w of [empty, absent, unusable]) {
    const offered = await w.prepare();
    assert.ok(!offered.ok);
    assert.match(offered.said, /^Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上（数据目录的 program-kits 下），或者直接登记一个验证程序。$/);
  }
  // What is wrong with a kit is for the operator: the member is told there is none, and the log names the kit and what is wrong.
  assert.deepEqual(empty.logs, []);
  assert.deepEqual(absent.logs, []);
  assert.ok(unusable.logs.some((line) => /^验证程序安装包不可用：kit-a: the file payload\.bin is missing/.test(line)), unusable.logs.join('\n'));
  const crowded = await two.prepare();
  assert.ok(!crowded.ok);
  assert.match(crowded.said, /^Hub 上有 2 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。$/);
  for (const w of [empty, absent, unusable, two]) {
    assert.deepEqual(w.set, [], 'no key was made');
    assert.equal(w.downloads.of('bed-x'), null, 'no command is open');
    assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'nothing was reached');
    assert.equal((await w.registered()).length, 0, 'no program was registered');
  }
});

test('what happens to the kits between the command and the receipt is the Hub\'s own trouble and is answered as such: nothing is reached and no second key is made', async (t) => {
  const none = /^Hub 上没有验证程序的安装包，登记不了。缺的是管理员把安装包放到 Hub 上。$/;
  const cases: Array<[string, (w: Installed) => Promise<unknown>, RegExp]> = [
    ['the kit was taken away', (w) => rm(join(w.directory, 'kit-a'), { recursive: true }), none],
    ['the directory of the kits was taken away', (w) => rm(w.directory, { recursive: true }), none],
    ['a file of the kit went missing', (w) => rm(join(w.directory, 'kit-a', 'payload.bin')), none],
    ['the directory became a file', async (w) => { await rm(w.directory, { recursive: true }); await writeFile(w.directory, 'not a directory'); }, none],
    ['a second kit was put beside it', (w) => placeKit(w.directory, 'kit-b'), /^Hub 上有 2 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。$/],
  ];
  for (const [label, spoil, said] of cases) {
    const w = await installing(t);
    await w.ready();
    await spoil(w);
    const refused = await w.attach();
    assert.ok(!refused.ok, label);
    assert.equal(refused.kind, 'setup', label);
    assert.match(refused.said, said, label);
    assert.equal(w.set.length, 1, label + ': the key made with the command is the only one');
    assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, label + ': nothing was reached');
    assert.equal((await w.registered()).length, 0, label);
  }
});

test('a directory of kits that cannot be read does not stop the member: he is told there is nothing to install from, and the operator why', async (t) => {
  const w = await installing(t, { kits: [] });
  // A file where the directory should be.
  await rm(w.directory, { recursive: true });
  await writeFile(w.directory, 'not a directory');
  const offered = await w.prepare();
  assert.ok(!offered.ok);
  assert.match(offered.said, /^Hub 上没有验证程序的安装包。缺的是管理员把安装包放到 Hub 上/);
  assert.deepEqual(w.logs, ['验证程序安装包不可用：the directory of the kits could not be read (ENOTDIR)']);
  assert.deepEqual(w.set, []);
  assert.equal(w.downloads.of('bed-x'), null);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
});

test('a kit file whose bytes are not the ones its manifest names is not handed to anybody: the member is told it is incomplete, the operator which file', async (t) => {
  const w = await installing(t);
  // The same size, so that only the digest tells.
  await writeFile(join(w.directory, 'kit-a', 'payload.bin'), 'synthetic payloae');
  const offered = await w.prepare();
  assert.ok(!offered.ok);
  assert.match(offered.said, /^Hub 上的验证程序安装包不完整（有文件与清单不符）。缺的是管理员重新放一份。$/);
  assert.deepEqual(w.logs, ['验证程序安装包 kit-a 的文件 payload.bin 与清单里的摘要不符，没有交给任何人']);
  assert.deepEqual(w.set, []);
  assert.equal(w.downloads.of('bed-x'), null);
});

test('a jump host that is not an IP address cannot install: a name, a port or anything else is refused in words, and nothing is made', async (t) => {
  const w = await installing(t);
  const hosts = ["x'; rm -rf", "x'", '$(id)', 'a b', 'a/b', 'host\nname', '', '   ', '-lead', 'trail-', '.dot', 'ü.example', 'h'.repeat(300), 'jump..example.test', 'jump_host.example.test', 'user@jump.example.test', 'http://jump.example.test',
    'jump.example.test:8443', JUMP_HOST + ':22', '[2001:db8::50]:22',
    // A name is not taken either, whatever it resolves to: the Hub knows the machine that installed by the address it fetched from.
    'jump.example.test', 'Jump-1', 'x', 'localhost.example.test', 'notlocalhost', 'localhost', 'LOCALHOST', 'localhost.', 'app.localhost'];
  for (const host of hosts) {
    const offered = await w.prepare({ host });
    assert.ok(!offered.ok, JSON.stringify(host));
    assert.equal(offered.said, '这套环境登记的跳板机不是一个 IP 地址（不带端口）。Hub 按取走安装脚本的来源地址核对安装是在哪台机器上做的，所以这里要写 IP 地址，不写主机名。请把跳板机改成它的 IP 地址后重新登记。', JSON.stringify(host));
  }
  assert.deepEqual(w.set, []);
  assert.equal(w.downloads.of('bed-x'), null);
  // An address is offered a command, a private network's included, in either family and with brackets or blanks round it.
  for (const host of [JUMP_HOST, ' ' + JUMP_HOST + ' ', '2001:db8::50', '[2001:DB8::50]', ip4(10, 1, 2, 3), ip4(192, 168, 1, 5), ip4(172, 16, 0, 9), ip4(100, 64, 0, 1), ip4(128, 0, 0, 1), 'fd00::1']) assert.ok((await w.prepare({ host })).ok, host);
});

test('a jump host or a Hub address that only this machine or its own link answers at is refused in words: the Hub installs to no such address and nothing is made', async (t) => {
  const w = await installing(t);
  const locals = ['127.0.0.1', '127.255.255.254', ip4(0, 0, 0, 0), ip4(169, 254, 169, 254), ip4(224, 0, 0, 1), ip4(239, 255, 255, 250), ip4(255, 255, 255, 255), '::1', '[::1]', '::', 'fe80::1', 'febf::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:' + ip4(169, 254, 169, 254),
    // The same addresses as a URL parser writes an IPv4 address that is written as IPv6: in hexadecimal.
    '::ffff:7f00:1', '::ffff:7fff:fffe', '::ffff:a9fe:a9fe', '::ffff:e000:1', '::ffff:0:1'];
  for (const host of locals) {
    const offered = await w.prepare({ host });
    assert.ok(!offered.ok, host);
    assert.match(offered.said, /^这套环境登记的跳板机是本机或链路本地地址，Hub 不向这类地址安装和调用验证程序。请把跳板机改成它在网络上的地址后重新登记。$/, host);
  }
  // The jump host fetches from the address the member's client reached the Hub by: one that only this machine answers at is of no use to it.
  // An address that cannot be read is refused the same way, and so is every way of writing the same local address that a URL parser reads.
  const origins = ['http://127.0.0.1:7420', 'http://localhost:7420', 'http://LOCALHOST:7420', 'https://127.0.0.1:7443', 'http://[::1]:7420', 'http://' + ip4(0, 0, 0, 0) + ':7420', 'http://' + ip4(169, 254, 169, 254), 'http://[fe80::1]:7420', 'http://hub.localhost:7420', 'http://user@127.0.0.1:7420', 'http://127.1:7420', 'http://2130706433:7420', 'http://[::ffff:127.0.0.1]:7420', 'http://[::ffff:' + ip4(169, 254, 169, 254) + ']', '', 'not an origin', 'http://'];
  for (const origin of origins) {
    const offered = await w.prepare({ origin });
    assert.ok(!offered.ok, JSON.stringify(origin));
    assert.match(offered.said, /^成员的客户端是经本机地址连到 Hub 的，跳板机用这个地址够不到 Hub。请让客户端改用 Hub 在网络上的地址连接后重新登记，或请管理员登记验证程序。$/, JSON.stringify(origin));
  }
  assert.deepEqual(w.set, [], 'no key was made for any of them');
  assert.equal(w.downloads.of('bed-x'), null, 'and no command was opened');
  for (const origin of ['http://192.0.2.1:7420', 'http://' + ip4(10, 0, 0, 5) + ':7420', 'https://hub.example.test', 'http://[2001:db8::1]:7420']) assert.ok((await w.prepare({ origin })).ok, origin);
});

test('a Hub with no enabled administrator can neither offer an installation nor register a program', async (t) => {
  const w = await installing(t);
  await w.ready();
  const none = createHostedEnvironments({ records: { principals: { list: async () => [w.member] }, objects: w.kit.objects } as never, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors, programs: w.programs }) as Installing;
  const owner = { id: w.member.id, name: w.member.name };
  const offered = await none.prepareProgram({ owner, environment: 'bed-y', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN });
  assert.ok(!offered.ok);
  assert.match(offered.said, /^现在没有在职的管理员，Hub 做不了这件事；请等管理员开通账号后再试。$/);
  const attached = await none.attachProgram({ owner, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE) });
  assert.ok(!attached.ok);
  assert.equal(attached.kind, 'setup');
  assert.match(attached.said, /^现在没有在职的管理员，Hub 做不了这件事；请等管理员开通账号后再试。$/);
  assert.equal(w.set.length, 1, 'no key but the one made with the command');
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
});

test('the command fetches the kit by a code the Hub holds and runs the script only when it is the one the Hub made; the key of the program is made once, kept in the vault, and only its digest goes to the jump host', async (t) => {
  const w = await installing(t);
  const offered = await w.prepare({ host: '  ' + JUMP_HOST + '  ' });
  assert.ok(offered.ok, JSON.stringify(offered));
  const grant = w.downloads.of('bed-x')!;
  assert.ok(grant !== null);
  assert.equal(offered.command, programCommand(grant));
  assert.ok(offered.command.startsWith('S="$(curl -fsSk \'' + ORIGIN + '/program-kits/' + grant.code + '/bootstrap.sh\')" && '), offered.command);
  assert.ok(offered.command.includes("= '" + digestOf(bootstrapScript(grant)) + "' ]"), 'the digest of the script the Hub made is in the command');
  assert.ok(offered.command.endsWith('&& bash -c "$S"'));
  assert.equal(offered.expires_at, new Date(w.clock.at + KIT_TTL_MS).toISOString());
  assert.equal(offered.title, '合成验证程序');
  assert.equal(grant.kit.id, 'kit-a');
  assert.equal(grant.owner, w.member.id);
  assert.equal(grant.origin, ORIGIN);
  assert.deepEqual(grant.fetchedFrom, [], 'nobody has run it yet');
  // One secret was set, under the name of the environment's program, by an administrator, for a reason that names the member and the environment.
  assert.equal(w.set.length, 1);
  assert.deepEqual(w.set[0]!.names, ['PROGRAM_KEY_BED_X']);
  assert.equal(w.set[0]!.names[0], programKeyName('bed-x'));
  assert.match(w.set[0]!.reason, /合成成员/);
  assert.match(w.set[0]!.reason, /bed-x/);
  const key = await w.key();
  assert.match(key, /^[0-9a-f]{64}$/);
  // The jump host is given the digest of the key, the environment, its host (as the Hub keeps it, without the blanks) and its devices, and never the key.
  assert.deepEqual(Object.keys(grant.facts).sort(), ['PROGRAM_DEVICES', 'PROGRAM_ENVIRONMENT', 'PROGRAM_HOST', 'PROGRAM_KEY_SHA256']);
  assert.equal(grant.facts.PROGRAM_KEY_SHA256, digestOf(key));
  assert.equal(grant.facts.PROGRAM_ENVIRONMENT, 'bed-x');
  assert.equal(grant.facts.PROGRAM_HOST, JUMP_HOST);
  assert.deepEqual(JSON.parse(grant.facts.PROGRAM_DEVICES!), DEVICES);
  for (const text of [JSON.stringify(grant.facts), offered.command, bootstrapScript(grant), w.set[0]!.reason, JSON.stringify(offered), w.logs.join('\n')]) assert.ok(!text.includes(key), 'the key is nowhere in what the jump host, the member or the operator is given');
  assert.equal((await w.registered()).length, 0, 'nothing is registered yet: that is attachProgram, once the program answers');
  // The host is written into the command as the Hub compares it later: without blanks, in lower case and without brackets.
  for (const [written, kept] of [[' ' + JUMP_HOST + ' ', JUMP_HOST], ['[2001:DB8::50]', '2001:db8::50'], ['2001:DB8:0:0::50', '2001:db8:0:0::50'], [JUMP_HOST, JUMP_HOST]] as const) {
    assert.ok((await w.prepare({ host: written })).ok, written);
    assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_HOST, kept);
  }
  assert.equal(w.set.length, 1, 'and none of that made another key');
});

test('asking again returns the same command; another address of the Hub, another member and a command that has expired each get a command of their own, and every one of them is made with the one key of the environment', async (t) => {
  const w = await installing(t);
  const first = await w.prepare();
  assert.ok(first.ok);
  const key = await w.key();
  w.clock.at += 10 * 60 * 1000;
  const again = await w.prepare();
  assert.deepEqual(again, first, 'the same command, with the expiry it was given');
  assert.equal(w.set.length, 1, 'no new key under an installation that is running');
  assert.equal(await w.key(), key);
  // The jump host fetches from the address the member's client used: another address is another command, and the first stops working.
  const firstCode = w.downloads.of('bed-x')!.code;
  const elsewhere = await w.prepare({ origin: 'http://192.0.2.2:7420' });
  assert.ok(elsewhere.ok);
  assert.notEqual(elsewhere.command, first.command);
  assert.match(elsewhere.command, /^S="\$\(curl -fsSk 'http:\/\/192\.0\.2\.2:7420\/program-kits\//);
  assert.equal(w.downloads.find(firstCode), null);
  assert.equal(w.set.length, 1, 'the key is the environment\'s: another command does not change it');
  assert.equal(await w.key(), key);
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(key), 'the command and the key held are one pair');
  // Another member's command is his own.
  const colleagues = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.ok(colleagues.ok);
  assert.notEqual(colleagues.command, elsewhere.command);
  assert.equal(w.downloads.of('bed-x')!.owner, w.other.id);
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(key));
  assert.equal(w.set.length, 1);
  // A command lives for an hour; after that asking is a new command, and the key is still the one that was made.
  const live = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.deepEqual(live, colleagues);
  w.clock.at += KIT_TTL_MS;
  const late = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.ok(late.ok);
  assert.notEqual(late.command, colleagues.command);
  assert.equal(w.set.length, 1);
  assert.equal(await w.key(), key);
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(key));
});

test('the key of an environment is made once: a command asked for again with other facts, after it expired or by a Hub that was started again is made with the key in the vault, and the vault is written once', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
  const key = await w.key();
  const digest = digestOf(key);
  const standing = (downloads: ProgramDownloads = w.downloads): string | undefined => downloads.of('bed-x')?.facts.PROGRAM_KEY_SHA256;
  assert.equal(standing(), digest);
  // Other facts of the environment, as when the member corrects the registration: each is a command of its own and none is made with a new key.
  const before = w.downloads.of('bed-x')!.code;
  assert.ok((await w.prepare({ host: '192.0.2.60' })).ok);
  assert.notEqual(w.downloads.of('bed-x')!.code, before);
  assert.equal(standing(), digest);
  assert.ok((await w.prepare({ host: '192.0.2.60', devices: [...DEVICES, { name: 'client1', type: 'client', addresses: ['192.0.2.12/26'], build: null }] })).ok);
  assert.equal(standing(), digest);
  // After the command expired.
  w.clock.at += KIT_TTL_MS;
  assert.equal(w.downloads.of('bed-x'), null);
  assert.ok((await w.prepare()).ok);
  assert.equal(standing(), digest);
  // A Hub that was started again remembers no command and has the same vault: the program that is running with the digest is not locked out.
  const downloads = new ProgramDownloads({ now: () => new Date(w.clock.at), ttlMs: KIT_TTL_MS });
  const started = createHostedEnvironments({ records: w.kit, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors, programs: { ...w.programs, downloads } }) as Installing;
  assert.ok((await started.prepareProgram({ owner: w.owner, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN })).ok);
  assert.equal(standing(downloads), digest);
  assert.equal(w.set.length, 1, 'the vault was written once');
  assert.equal(await w.key(), key);
  // Another environment has a key of its own, under a name of its own.
  assert.ok((await w.prepare({ environment: 'bed-y' })).ok);
  assert.deepEqual(w.set.map((one) => one.names), [['PROGRAM_KEY_BED_X'], ['PROGRAM_KEY_BED_Y']]);
  assert.notEqual(await w.key('bed-y'), key);
});

test('a vault that cannot be read is not taken for a name that is not there: no key is made over one that may be there, the member is told in words and the operator why', async (t) => {
  const w = await installing(t);
  w.vault.unreadable = true;
  const refused = await w.prepare();
  assert.ok(!refused.ok);
  assert.match(refused.said, /^Hub 准备安装命令时出错，原因已记在运行日志里。请管理员查看后，重新登记这套环境再试。$/);
  assert.deepEqual(w.logs, ['为环境 bed-x 准备验证程序安装命令时出错：Error：synthetic: the vault cannot be read']);
  assert.deepEqual(w.set, [], 'nothing was written to the vault');
  assert.equal(w.downloads.of('bed-x'), null, 'and no command is open');
  // Once it can be read the registration makes the key, as it does for an environment that has none.
  w.vault.unreadable = false;
  assert.ok((await w.prepare()).ok);
  assert.equal(w.set.length, 1);
  // And a receipt for the command that was made is not taken while the vault cannot be read: the Hub's own trouble, said in words, nothing reached.
  w.fetched();
  w.vault.unreadable = true;
  const attached = await w.attach();
  assert.ok(!attached.ok);
  assert.equal(attached.kind, 'setup');
  assert.match(attached.said, /^Hub 登记这个验证程序时出错，原因已记在运行日志里（多半是安装包里的执行器定义不合要求，或密钥库读不了）。请管理员查看后再试。$/);
  assert.equal(w.logs.at(-1), '登记环境 bed-x 的验证程序时出错：Error：synthetic: the vault cannot be read');
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
  assert.equal((await w.registered()).length, 0);
  for (const line of w.logs) assert.ok(!line.includes(await w.key()), 'the log has no key');
});

test('the address of the program a member hands in is refused, without anything being reached, unless it is an https address without user, query or fragment on the jump host of the environment', async (t) => {
  const w = await installing(t);
  await w.ready();
  const refusals: Array<[string, string, RegExp]> = [
    ['text that is no address', 'not an address', /不是一个网址/],
    ['nothing', '', /不是一个网址/],
    ['plain http', 'http://' + JUMP_HOST + ':8443/mcp', /不是 https 地址，或带了不该有的部分/],
    ['a scheme of another kind', 'wss://' + JUMP_HOST + ':8443/mcp', /不是 https 地址/],
    ['a file transfer address', 'ftp://' + JUMP_HOST + '/mcp', /不是 https 地址/],
    ['a user name', 'https://user@' + JUMP_HOST + ':8443/mcp', /不是 https 地址/],
    ['a user name and a password', 'https://user:secret@' + JUMP_HOST + ':8443/mcp', /不是 https 地址/],
    ['the jump host in the place of the user name of another host', 'https://' + JUMP_HOST + '@evil.example/mcp', /不是 https 地址/],
    ['a query', 'https://' + JUMP_HOST + ':8443/mcp?next=https://evil.example', /不是 https 地址/],
    ['a fragment', 'https://' + JUMP_HOST + ':8443/mcp#x', /不是 https 地址/],
    ['another host', 'https://192.0.2.51:8443/mcp', /不在这套环境登记的跳板机上/],
    ['an address that only begins like it', 'https://192.0.2.5:8443/mcp', /不在这套环境登记的跳板机上/],
    ['a name that begins with it', 'https://' + JUMP_HOST + '.evil.example/mcp', /不在这套环境登记的跳板机上/],
    ['a backslash the parser reads as the end of the host', 'https://evil.example\\@' + JUMP_HOST + ':8443/mcp', /不在这套环境登记的跳板机上/],
    ['this machine', 'https://127.0.0.1:8443/mcp', /不在这套环境登记的跳板机上/],
    ['a name for this machine', 'https://localhost:8443/mcp', /不在这套环境登记的跳板机上/],
  ];
  for (const [label, endpoint, said] of refusals) {
    const refused = await w.attach({ endpoint });
    assert.ok(!refused.ok, label);
    assert.equal(refused.kind, 'receipt', label + ': the receipt is what is wrong');
    assert.match(refused.said, said, label);
  }
  // The digest of the certificate is 64 lower-case hexadecimal digits and nothing else.
  for (const certificateSha256 of ['abc', '', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), 'a'.repeat(64) + '\n', ' ' + 'a'.repeat(63)]) {
    const refused = await w.attach({ certificateSha256 });
    assert.ok(!refused.ok, JSON.stringify(certificateSha256));
    assert.equal(refused.kind, 'receipt', JSON.stringify(certificateSha256));
    assert.match(refused.said, /证书摘要不是 64 位十六进制/, JSON.stringify(certificateSha256));
  }
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'neither the certificate was read nor the key sent');
  assert.equal(w.set.length, 1, 'no key was made for any of them');
  assert.equal((await w.registered()).length, 0);
});

test('the host of the program is the jump host when it is the same host written another way, and not when it merely looks like it', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare({ host: JUMP_HOST })).ok);
  w.answers.certificate = null;
  // The script was fetched from the host as the Hub compares it. (What the Hub sees of the machine that fetches is an address; this test is
  // about how the two are compared once the Hub has them.)
  const hostOf = (host: string): string => host.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const seen = async (host: string, endpoint: string, from = hostOf(host)): Promise<{ host: string; port: number } | undefined> => {
    w.fetched(from);
    const before = w.asked.certificate.length;
    const refused = await w.attach({ host, endpoint });
    assert.ok(!refused.ok, endpoint);
    return w.asked.certificate.length === before ? undefined : w.asked.certificate.at(-1);
  };
  // The same host: blanks round it, the default port, brackets round an IPv6 address or none, letters of either case; the certificate
  // is asked of it, by the address in lower case.
  assert.deepEqual(await seen(JUMP_HOST, 'https://' + JUMP_HOST + ':8443/mcp'), { host: JUMP_HOST, port: 8443 });
  assert.deepEqual(await seen(' ' + JUMP_HOST + ' ', 'https://' + JUMP_HOST + '/mcp'), { host: JUMP_HOST, port: 443 });
  assert.deepEqual(await seen('2001:db8::50', 'https://[2001:db8::50]:8443/mcp'), { host: '2001:db8::50', port: 8443 });
  assert.deepEqual(await seen('[2001:DB8::50]', 'https://[2001:db8::50]:8443/mcp'), { host: '2001:db8::50', port: 8443 });
  // Not the same: another address of either family, an address that only begins like it, and a name where the environment has an address.
  for (const endpoint of ['https://192.0.2.51:8443/mcp', 'https://192.0.2.5:8443/mcp', 'https://[2001:db8::50]:8443/mcp', 'https://jump.example.test:8443/mcp', 'https://' + JUMP_HOST + '.example.test:8443/mcp']) {
    assert.equal(await seen(JUMP_HOST, endpoint), undefined, endpoint);
  }
  assert.equal(await seen('2001:db8::50', 'https://[2001:db8::51]:8443/mcp'), undefined);
  // A jump host written as a name is not one the Hub hands a key to, even when the receipt names the same name and it was noted as the fetcher.
  for (const name of ['jump.example.test', 'Jump.Example.Test', 'jump.example.test.']) assert.equal(await seen(name, 'https://jump.example.test:8443/mcp', 'jump.example.test'), undefined, name);
  assert.equal(w.asked.ping.length, 0);
});

test('a receipt is taken only for an installation the Hub saw fetched: by the member whose command it is, from the address the receipt names, while the command stands', async (t) => {
  const w = await installing(t);
  const NO_RECORD = /^Hub 没有这套环境近一小时内取过安装脚本的记录（安装命令已过期、Hub 重启过，或命令还没有在跳板机上执行）。请重新登记这套环境取得安装命令，在跳板机上执行后，把新的 RECEIPT 填进 receipt。$/;
  const ELSEWHERE = /^安装脚本是从另一个地址取走的，不是回执里写的这台跳板机：Hub 不向没有执行过安装的地址发送密钥。/;
  const refused = async (said: RegExp, label: string, patch: Partial<Parameters<Installing['attachProgram']>[0]> = {}): Promise<void> => {
    const out = await w.attach(patch);
    assert.ok(!out.ok, label);
    assert.equal(out.kind, 'receipt', label);
    assert.match(out.said, said, label);
    assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, label + ': the Hub reached for nothing');
    assert.equal((await w.registered()).length, 0, label);
  };
  await refused(NO_RECORD, 'no command was asked for');
  assert.ok((await w.prepare()).ok);
  await refused(NO_RECORD, 'a command nobody ran');
  w.fetched('192.0.2.77');
  await refused(ELSEWHERE, 'the script went to another address');
  // Another member asked for this environment's command: the receipt of the member whose environment it is takes nothing from it.
  assert.ok((await w.prepare({ owner: { id: w.other.id, name: w.other.name } })).ok);
  w.fetched();
  await refused(NO_RECORD, 'the command is another member\'s');
  // The member asks again with other facts: the command that stands now is one nobody has run.
  assert.ok((await w.prepare({ host: '192.0.2.60' })).ok);
  await refused(NO_RECORD, 'the command that stands was not run', { host: '192.0.2.60', endpoint: 'https://192.0.2.60:8443/mcp' });
  // It was run, and expired before the receipt.
  w.fetched('192.0.2.60');
  w.clock.at += KIT_TTL_MS;
  await refused(NO_RECORD, 'the command has expired', { host: '192.0.2.60', endpoint: 'https://192.0.2.60:8443/mcp' });
  assert.equal(w.set.length, 1, 'no refusal made a key');
  // A command run on the jump host the environment is registered with, while it stands: the receipt is taken.
  assert.ok((await w.prepare()).ok);
  w.fetched();
  assert.ok((await w.attach()).ok);
  assert.deepEqual(w.reached(), { certificate: 1, ping: 1 });
});

test('a receipt is taken only when the key in the vault is the one the command was made with, and when the vault has none the Hub does not guess', async (t) => {
  const w = await installing(t);
  await w.ready();
  const key = await w.key();
  // Somebody changed the key of the environment after the command was made.
  const changed = 'f'.repeat(64);
  await w.kit.variables.setSecrets(w.admin, [{ name: programKeyName('bed-x'), value: changed }], '合成：换了一把密钥');
  const refused = await w.attach();
  assert.ok(!refused.ok);
  assert.equal(refused.kind, 'receipt');
  assert.match(refused.said, /^这套环境的安装命令是按另一把密钥发出的，不是现在这一把。请重新登记这套环境取得现在的安装命令，在跳板机上再执行一次。$/);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'the Hub reached for nothing, and so sent neither key');
  // The way back is to register again: the command is made with the key that is held now, and the program that answers to it is registered.
  assert.ok((await w.prepare()).ok);
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(changed));
  assert.equal(w.set.length, 1, 'registering again did not make a key');
  w.fetched();
  assert.ok((await w.attach()).ok);
  assert.equal(w.asked.ping.at(-1)!.key, changed);
  assert.notEqual(changed, key);

  // A command whose key is in the vault nowhere (what the Hub made it with is gone): not a key to make up in its place.
  const lost = await installing(t);
  const kit = (await loadProgramKits(lost.directory)).kits[0]!;
  lost.downloads.open({ kit, environment: 'bed-x', owner: lost.member.id, origin: ORIGIN, facts: { PROGRAM_ENVIRONMENT: 'bed-x', PROGRAM_HOST: JUMP_HOST, PROGRAM_KEY_SHA256: digestOf('a key nobody made') } });
  lost.fetched();
  const none = await lost.attach();
  assert.ok(!none.ok);
  assert.equal(none.kind, 'receipt');
  assert.match(none.said, /^Hub 没有为这套环境的验证程序生成过密钥。请重新登记这套环境取得安装命令，在跳板机上执行后，把 RECEIPT 填进 receipt。$/);
  assert.deepEqual(lost.set, [], 'and none was made');
  assert.deepEqual(lost.reached(), { certificate: 0, ping: 0 });
});

test('one address has one program: a receipt for an address where another program is registered is refused before anything is reached, and the program of the environment itself is handed in again at its own', async (t) => {
  const w = await installing(t);
  await w.ready();
  // An administrator registered a program at that very address (the slash at the end does not make another address).
  const theirs = await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource(RECEIPT_ENDPOINT + '/', { target: 'program-shared', ca: createAuthority().cert }), 'synthetic-key');
  const refused = await w.attach();
  assert.ok(!refused.ok);
  assert.equal(refused.kind, 'receipt');
  assert.match(refused.said, /^这个地址上已经登记着另一个验证程序，一个地址只登记一个。请管理员核对那一个登记，或让这套环境的程序监听另一个端口。$/);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'nothing was reached at an address that is another program\'s');
  assert.deepEqual((await w.registered()).map((entry) => entry.id), [theirs.id], 'and nothing was registered');
  // Another port is another address; handed in again at its own address, the program of the environment is the same program.
  const own = 'https://' + JUMP_HOST + ':9443/mcp';
  assert.ok((await w.attach({ endpoint: own })).ok);
  assert.ok((await w.attach({ endpoint: own })).ok);
  assert.equal((await w.registered()).length, 2, 'the administrator\'s program and the environment\'s, one each');
  // The program another environment installed is as much somebody's as an administrator's.
  await w.ready({ environment: 'bed-y' });
  const second = await w.attach({ environment: 'bed-y', endpoint: own });
  assert.ok(!second.ok);
  assert.equal(second.kind, 'receipt');
  assert.match(second.said, /一个地址只登记一个/);
  assert.equal((await w.registered()).length, 2);
});

test('a receipt on an address that only this machine or its own link answers at is refused even when the jump host, the fetch and the receipt all name it: the Hub calls no such address', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
  for (const local of ['127.0.0.1', 'localhost', '[::1]', ip4(169, 254, 169, 254), ip4(0, 0, 0, 0), 'fe80::1', '::ffff:127.0.0.1', '::ffff:' + ip4(169, 254, 169, 254), '::ffff:7f00:1', '::ffff:a9fe:a9fe']) {
    const bare = local.replace(/^\[|\]$/g, '');
    w.fetched(bare);
    const written = bare.includes(':') ? '[' + bare + ']' : bare;
    const refused = await w.attach({ host: local, endpoint: 'https://' + written + ':8443/mcp' });
    assert.ok(!refused.ok, local);
    assert.equal(refused.kind, 'receipt', local);
    assert.match(refused.said, /^安装回执里的地址不在这套环境登记的跳板机上，Hub 不向别的地址发送密钥。/, local);
  }
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
  assert.equal((await w.registered()).length, 0);
});

test('after the receipt: no certificate, another certificate, a program that does not know the key or does not answer, each is refused in its own words and as its own kind, the key leaves only for the certificate named, and no program is registered', async (t) => {
  const w = await installing(t);
  await w.ready();
  const key = await w.key();
  const refusedWith = async (kind: 'receipt' | 'unreachable' | 'setup', said: RegExp): Promise<void> => {
    const refused = await w.attach();
    assert.ok(!refused.ok);
    assert.equal(refused.kind, kind);
    assert.match(refused.said, said);
    assert.equal((await w.registered()).length, 0);
  };
  // Nothing answers at the address: the certificate is asked for, and nothing is sent.
  w.answers.certificate = null;
  await refusedWith('unreachable', /^Hub 连不上跳板机上的验证程序（192\.0\.2\.50:8443 没有应答）/);
  assert.deepEqual(w.asked.certificate, [{ host: JUMP_HOST, port: 8443 }]);
  assert.equal(sizeOf(w.asked.ping), 0);
  // Another certificate than the one the receipt names: the key must not leave.
  w.answers.certificate = OTHER_CERTIFICATE;
  await refusedWith('receipt', /不是安装回执里的那一张，Hub 没有向它发送密钥/);
  assert.equal(sizeOf(w.asked.certificate), 2);
  assert.equal(sizeOf(w.asked.ping), 0, 'the key did not leave');
  // The certificate that was named: the key is sent, to that address, trusting that certificate alone.
  w.answers.certificate = CERTIFICATE;
  for (const status of [401, 403]) {
    w.answers.status = status;
    await refusedWith('receipt', new RegExp('^跳板机上的验证程序拒绝了 Hub 为它生成的密钥（答 ' + status + '）：它多半是用一条旧的安装命令装的。'));
  }
  assert.equal(sizeOf(w.asked.ping), 2);
  for (const call of w.asked.ping) {
    assert.equal(call.endpoint, RECEIPT_ENDPOINT);
    assert.equal(call.key, key, 'the key the Hub holds for this program');
    assert.deepEqual(derOf(call.pem), Buffer.from(CERTIFICATE), 'the certificate it was told it is');
  }
  for (const [status, said] of [[500, /答了 500，不是正常应答/], [404, /答了 404/], [302, /答了 302/], [300, /答了 300/], [199, /答了 199/]] as const) {
    w.answers.status = status;
    await refusedWith('unreachable', said);
  }
  w.answers.status = null;
  await refusedWith('unreachable', /^Hub 读到了这个程序的证书，但用只信任这张证书的连接调用它没有成功。/);
  assert.deepEqual(w.set.map((one) => one.names), [['PROGRAM_KEY_BED_X']], 'no refusal made a key');
  assert.equal(await w.key(), key);
  // Every answer of the 2xx kind is the answer of a program that knows the key.
  for (const status of [204, 299]) {
    w.answers.status = status;
    assert.ok((await w.attach()).ok, String(status));
  }
});

test('a program that answers to the key is registered disabled and without devices, at the address and with the certificate it presented, under the key the Hub made; it is the program of the environment, whatever address the registration of the environment writes', async (t) => {
  const w = await installing(t);
  await w.ready();
  const key = await w.key();
  const attached = await w.attach();
  assert.deepEqual(attached, { ok: true, endpoint: RECEIPT_ENDPOINT });
  assert.deepEqual(w.asked.certificate, [{ host: JUMP_HOST, port: 8443 }]);
  assert.equal(w.asked.ping.length, 1);
  assert.equal(w.asked.ping[0]!.key, key);
  const added = await w.registered();
  assert.equal((await w.executors.sources(w.admin)).length, 1, 'exactly one executor was added');
  assert.equal(added.length, 1);
  const { id, source } = added[0]!;
  assert.equal(source.enabled, false);
  assert.deepEqual(source.resources, []);
  assert.equal(source.manifest_sha256, null);
  assert.equal(source.endpoint, RECEIPT_ENDPOINT);
  assert.deepEqual(derOf(source.ca), Buffer.from(CERTIFICATE));
  assert.deepEqual(new X509Certificate(source.ca).raw, CERTIFICATE);
  assert.equal(source.ca, w.asked.ping[0]!.pem, 'the program is trusted by the certificate the key was sent to');
  assert.equal(source.credential, '${secret:PROGRAM_KEY_BED_X}');
  assert.equal(source.target, 'program-bed-x');
  assert.equal(source.target, installedProgramTarget('bed-x'));
  assert.equal(source.precheck_context[INSTALLED_KIT], 'kit-a');
  // Everything else is the kit's: the documents the program reads, its probes, what it refuses.
  assert.deepEqual(source.input_documents, { contract: 'runner-contract', profile: 'runtime-profile' });
  assert.deepEqual(source.refused_tools, ['synthetic_admin_reset']);
  // The Hub's own act, recorded as an administrator's with the member named.
  const record = (await w.kit.authorizations.resourceConfig('executor.' + id))!;
  assert.equal(record.body.decided_by, w.admin.id);
  assert.match(String(record.body.note), /合成成员/);
  assert.match(String(record.body.note), /bed-x/);
  // It is the program of the environment: at its address, and, when the environment is written with another address, still.
  const byAddress = await w.environments.program({ endpoint: RECEIPT_ENDPOINT, environment: 'bed-x' });
  assert.ok(byAddress.ok);
  assert.equal(byAddress.program.id, id);
  assert.deepEqual(Object.keys(byAddress.program.documents).sort(), ['contract', 'profile']);
  for (const endpoint of ['http://127.0.0.1:2/mcp', 'https://192.0.2.99:9/elsewhere', RECEIPT_ENDPOINT + '/']) {
    const found = await w.environments.program({ endpoint, environment: 'bed-x' });
    assert.ok(found.ok, endpoint);
    assert.equal(found.program.id, id);
  }
  // Another environment is not told of it, and is told there is no program registered for it.
  const other = await w.environments.program({ endpoint: 'http://127.0.0.1:2/mcp', environment: 'bed-y' });
  assert.ok(!other.ok);
  assert.equal(other.unregistered, true);
  assert.match(other.said, /Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:2\/mcp 的验证程序/);
});

test('handing in the receipt again changes the program of the environment and adds no second one', async (t) => {
  const w = await installing(t);
  await w.ready();
  assert.ok((await w.attach()).ok);
  const [first] = await w.registered();
  // The same receipt again: the same program, the same address.
  assert.ok((await w.attach()).ok);
  assert.deepEqual((await w.registered()).map((entry) => entry.id), [first!.id]);
  // The program was installed again: another port, and a certificate of its own.
  w.answers.certificate = OTHER_CERTIFICATE;
  const again = await w.attach({ endpoint: 'https://' + JUMP_HOST + ':9443/mcp', certificateSha256: digestOf(OTHER_CERTIFICATE) });
  assert.deepEqual(again, { ok: true, endpoint: 'https://' + JUMP_HOST + ':9443/mcp' });
  const after = await w.registered();
  assert.equal(after.length, 1, 'still one program for the environment');
  assert.equal(after[0]!.id, first!.id);
  assert.equal(after[0]!.source.endpoint, 'https://' + JUMP_HOST + ':9443/mcp');
  assert.deepEqual(derOf(after[0]!.source.ca), Buffer.from(OTHER_CERTIFICATE));
  assert.equal(after[0]!.source.credential, '${secret:PROGRAM_KEY_BED_X}');
  assert.equal((await w.executors.sources(w.admin)).length, 1);
  // Another environment's program is another executor.
  await w.ready({ environment: 'bed-y' });
  assert.ok((await w.attach({ environment: 'bed-y', endpoint: 'https://' + JUMP_HOST + ':7443/mcp', certificateSha256: digestOf(OTHER_CERTIFICATE) })).ok);
  assert.deepEqual((await w.registered()).map((entry) => entry.source.target).sort(), ['program-bed-x', 'program-bed-y']);
  assert.equal(new Set((await w.registered()).map((entry) => entry.source.credential)).size, 2, 'each program has the key made for it');
});

test('the program installed for an environment is bound to it like a program an administrator registered, and installing again moves the executor of the environment to the new address', async (t) => {
  const w = await installing(t);
  // The member owns the environment's lease prefix, as he does by the time the component binds it.
  const db = new Database(createPool(w.kit.database, 2));
  t.after(() => db.end());
  const leased = await new LeaseService(db, { records: w.kit.store }).register({ prefix: 'bed/bed-x/', declaredPrefix: 'bed/', owner: w.member.id, by: w.member.id, reason: '合成登记' });
  assert.ok(leased.ok);
  await w.ready();
  assert.ok((await w.attach()).ok);
  const [installed] = await w.registered();
  const found = await w.environments.program({ endpoint: 'http://127.0.0.1:2/mcp', environment: 'bed-x' });
  assert.ok(found.ok);
  assert.equal(found.program.id, installed!.id);
  const bound = await w.environments.bind(request(w, found.program.id, ['lb0', 'client0'], 'bed-x'));
  assert.ok(bound.ok, JSON.stringify(bound));
  const made = (await w.executors.readSource(bound.executor))!.source;
  assert.equal(made.enabled, true);
  assert.equal(made.target, 'bed-x');
  assert.deepEqual(made.resources, ['bed/bed-x/lb0', 'bed/bed-x/client0']);
  assert.equal(made.endpoint, RECEIPT_ENDPOINT, 'the address the program answered at');
  assert.equal(made.ca, installed!.source.ca);
  assert.equal(made.credential, '${secret:PROGRAM_KEY_BED_X}');
  assert.equal(made.precheck_context[BOUND_PROGRAM], installed!.id);
  assert.equal(await w.kit.authorizations.isActive('resource_assign', w.member.id, bound.executor), true, 'given to the member whose environment it is');
  assert.equal(await w.kit.authorizations.isActive('resource_assign', w.other.id, bound.executor), false);
  // The program itself is what it was: it is still the program, not an environment's executor.
  const program = (await w.executors.readSource(installed!.id))!.source;
  assert.deepEqual([program.enabled, program.resources], [false, []]);
  // Installed again, at another address: the program moves, and binding again moves the executor of the environment with it.
  w.answers.certificate = OTHER_CERTIFICATE;
  const moved = 'https://' + JUMP_HOST + ':9443/mcp';
  assert.ok((await w.attach({ endpoint: moved, certificateSha256: digestOf(OTHER_CERTIFICATE) })).ok);
  const refound = await w.environments.program({ endpoint: moved, environment: 'bed-x' });
  assert.ok(refound.ok);
  assert.equal(refound.program.id, installed!.id);
  const rebound = await w.environments.bind(request(w, refound.program.id, ['lb0', 'client0'], 'bed-x'));
  assert.ok(rebound.ok, JSON.stringify(rebound));
  assert.equal(rebound.executor, bound.executor, 'the executor of the environment is changed, not added');
  const after = (await w.executors.readSource(bound.executor))!.source;
  assert.equal(after.endpoint, moved);
  assert.deepEqual(derOf(after.ca), Buffer.from(OTHER_CERTIFICATE));
  assert.equal((await w.executors.sources(w.admin)).length, 2, 'the program and the executor of the environment');
});

test('a command whose facts are no longer the environment\'s is not handed out again: another jump host or another list of devices is another command, made with the same key, and the key held is the one of the command that stands', async (t) => {
  const w = await installing(t);
  const first = await w.prepare();
  assert.ok(first.ok);
  const key = await w.key();
  const firstCode = w.downloads.of('bed-x')!.code;
  // The member corrects the jump host he wrote, and registers the environment again within the hour: the command installs for the host that stands now.
  const moved = await w.prepare({ host: '192.0.2.60' });
  assert.ok(moved.ok);
  assert.notEqual(moved.command, first.command);
  assert.equal(w.downloads.find(firstCode), null, 'the command for the host that was written first stops working');
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_HOST, '192.0.2.60');
  // A device was added to the environment.
  const longer = [...DEVICES, { name: 'client1', type: 'client', addresses: ['192.0.2.12/26'], build: null }];
  const grown = await w.prepare({ host: '192.0.2.60', devices: longer });
  assert.ok(grown.ok);
  assert.notEqual(grown.command, moved.command);
  assert.deepEqual(JSON.parse(w.downloads.of('bed-x')!.facts.PROGRAM_DEVICES!), longer);
  // The command and the key held are one pair, and the same environment asked again is the same command, with no new key.
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(await w.key()));
  assert.equal(await w.key(), key, 'and it is the key the first command was made with');
  assert.deepEqual(await w.prepare({ host: '192.0.2.60', devices: longer }), grown);
  assert.equal(w.set.length, 1, 'one key for the three');
});

test('the program installed for an environment is that environment\'s: another environment that writes its address is not bound to it, and is offered an installation of its own', async (t) => {
  const w = await installing(t);
  await w.ready();
  assert.ok((await w.attach()).ok);
  const [installed] = await w.registered();
  // Another member's environment names the address the first member's program answers at.
  const taken = await w.environments.program({ endpoint: RECEIPT_ENDPOINT, environment: 'bed-y' });
  assert.ok(!taken.ok, 'the program of bed-x is not the program of bed-y');
  assert.equal(taken.unregistered, true, 'for bed-y no program is registered');
  assert.match(taken.said, /Hub 里没有登记地址是 https:\/\/192\.0\.2\.50:8443\/mcp 的验证程序/);
  // The environment that was installed for still finds it, by the address and without it.
  for (const endpoint of [RECEIPT_ENDPOINT, 'http://127.0.0.1:2/mcp']) {
    const found = await w.environments.program({ endpoint, environment: 'bed-x' });
    assert.ok(found.ok, endpoint);
    assert.equal(found.program.id, installed!.id);
  }
  // A program an administrator registered at an address is any environment's, as before.
  await addSyntheticExecutor(w.kit, w.executors, w.admin, programSource('http://127.0.0.1:3/mcp', { target: 'program-shared' }), 'synthetic-key');
  assert.ok((await w.environments.program({ endpoint: 'http://127.0.0.1:3/mcp', environment: 'bed-y' })).ok);
  // And an environment with a program installed of its own keeps it, whatever address it writes, even the address of another's.
  await w.ready({ environment: 'bed-y' });
  assert.ok((await w.attach({ environment: 'bed-y', endpoint: 'https://' + JUMP_HOST + ':7443/mcp' })).ok);
  const own = await w.environments.program({ endpoint: RECEIPT_ENDPOINT, environment: 'bed-y' });
  assert.ok(own.ok);
  assert.notEqual(own.program.id, installed!.id);
  assert.equal((await w.executors.readSource(own.program.id))!.source.target, 'program-bed-y');
});

test('receipts handed in together for one environment register one program, and the environment bound together is given one executor', async (t) => {
  const w = await installing(t);
  const db = new Database(createPool(w.kit.database, 2));
  t.after(() => db.end());
  const leased = await new LeaseService(db, { records: w.kit.store }).register({ prefix: 'bed/bed-x/', declaredPrefix: 'bed/', owner: w.member.id, by: w.member.id, reason: '合成登记' });
  assert.ok(leased.ok);
  await w.ready();
  // A client that gives up on a call that is still being answered asks again: the same receipt arrives while the first is being checked.
  const attached = await Promise.all([w.attach(), w.attach(), w.attach()]);
  for (const one of attached) assert.ok(one.ok);
  const programs = await w.registered();
  assert.equal(programs.length, 1, 'one program for the environment, however many receipts arrived together');
  const bound = await Promise.all([1, 2, 3].map(() => w.environments.bind(request(w, programs[0]!.id, ['lb0', 'client0'], 'bed-x'))));
  const executors = bound.map((one) => (one.ok ? one.executor : null));
  assert.ok(executors.every((id) => id !== null));
  assert.equal(new Set(executors).size, 1, 'one executor for the environment');
  assert.equal((await w.executors.sources(w.admin)).length, 2, 'the program and the executor of the environment, and nothing else');
  // The one program is found for the environment, so that it is not told to wait for an administrator.
  assert.ok((await w.environments.program({ endpoint: 'http://127.0.0.1:2/mcp', environment: 'bed-x' })).ok);
});

test('commands asked for together for one environment are one command made with one key, and the key held is the one of that command', async (t) => {
  const w = await installing(t);
  // A client that gives up on a registration that is still being answered asks again: the same environment, at the same time.
  const offered = await Promise.all([w.prepare(), w.prepare(), w.prepare()]);
  for (const one of offered) assert.ok(one.ok);
  assert.equal(new Set(offered.map((one) => (one.ok ? one.command : null))).size, 1, 'one command');
  assert.equal(w.set.length, 1, 'one key');
  const grant = w.downloads.of('bed-x')!;
  assert.equal(grant.facts.PROGRAM_KEY_SHA256, digestOf(await w.key()), 'the key held is the one whose digest the command carries');
});

test('commands, receipts and bindings of one environment asked for in one burst, in whatever order they come, make one key, one program and one executor; two environments asked together keep a key each', async (t) => {
  const w = await installing(t);
  const db = new Database(createPool(w.kit.database, 2));
  t.after(() => db.end());
  const leased = await new LeaseService(db, { records: w.kit.store }).register({ prefix: 'bed/bed-x/', declaredPrefix: 'bed/', owner: w.member.id, by: w.member.id, reason: '合成登记' });
  assert.ok(leased.ok);
  // Commands with other facts, together: each is asked for once the previous is made, with the key the first of them made.
  const commands = await Promise.all([w.prepare(), w.prepare({ host: '192.0.2.60' }), w.prepare(), w.prepare({ host: '192.0.2.60' }), w.prepare({ environment: 'bed-y' })]);
  for (const one of commands) assert.ok(one.ok);
  assert.deepEqual(w.set.map((one) => one.names[0]).sort(), ['PROGRAM_KEY_BED_X', 'PROGRAM_KEY_BED_Y'], 'one key for each environment');
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(await w.key()));
  assert.equal(w.downloads.of('bed-y')!.facts.PROGRAM_KEY_SHA256, digestOf(await w.key('bed-y')));
  assert.notEqual(await w.key('bed-y'), await w.key());
  // The command that stands is run; the first burst is the receipt, twice, with a binding of what it registers after it.
  const jump = w.downloads.of('bed-x')!.facts.PROGRAM_HOST!;
  w.fetched(jump);
  const first = await Promise.all([w.attach({ host: jump, endpoint: 'https://' + jump + ':8443/mcp' }), w.attach({ host: jump, endpoint: 'https://' + jump + ':8443/mcp' })]);
  for (const one of first) assert.ok(one.ok);
  const [program] = await w.registered();
  assert.ok(program !== undefined);
  // Everything at once, the receipt and the binding and the command, the way a client that asks again while it waits does: nothing doubles.
  const burst = await Promise.all([
    w.attach({ host: jump, endpoint: 'https://' + jump + ':8443/mcp' }),
    w.environments.bind(request(w, program.id, ['lb0', 'client0'], 'bed-x')),
    w.prepare({ host: jump }),
    w.attach({ host: jump, endpoint: 'https://' + jump + ':8443/mcp' }),
    w.environments.bind(request(w, program.id, ['lb0', 'client0'], 'bed-x')),
    w.prepare({ host: jump }),
  ]);
  for (const one of burst) assert.ok(one.ok, JSON.stringify(one));
  assert.equal((await w.registered()).length, 1, 'one program: the program of bed-x');
  const executors = (await w.executors.sources(w.admin)).filter((entry) => entry.source.resources.length > 0);
  assert.equal(executors.length, 1, 'one executor');
  assert.equal(executors[0]!.source.target, 'bed-x');
  assert.equal(w.set.length, 2, 'and no key besides the two that were made');
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(await w.key()), 'and the command that stands is the one of the key held');
});

test('a definition in the kit that the registry refuses is the operator\'s to see: the member is told the Hub could not register the program, the log says why, and nothing is registered', async (t) => {
  const w = await installing(t, { definition: {} });
  await w.ready();
  const refused = await w.attach();
  assert.ok(!refused.ok);
  assert.equal(refused.kind, 'setup');
  assert.match(refused.said, /^Hub 登记这个验证程序时出错，原因已记在运行日志里（多半是安装包里的执行器定义不合要求，或密钥库读不了）。请管理员查看后再试。$/);
  assert.equal(w.logs.length, 1);
  assert.match(w.logs[0]!, /^登记环境 bed-x 的验证程序时出错：/);
  assert.ok(w.logs[0]!.length < 400, 'a line, not the whole of what the registry said');
  assert.ok(!w.logs[0]!.includes(await w.key()), 'the log has no key');
  assert.equal((await w.registered()).length, 0);
});

test('the component\'s backing over this port: the registration is given the real command, a receipt is answered as invalid parameters or temporarily unavailable by what the port says, and the program that answers is registered and the environment bound to it', async (t) => {
  const w = await installing(t);
  const db = new Database(createPool(w.kit.database, 2));
  t.after(() => db.end());
  const leases = new LeaseService(db, { records: w.kit.store });
  const store = new AutomationPlatformStore({ backing: createHubAutomationBacking({ records: w.kit, leases, runs: { startRun: async () => { throw new Error('synthetic: no run is started here'); }, getRun: async () => null } as never, environments: w.environments }) });
  await store.init();
  const caller: CallerIdentity = { user_id: w.member.id, display_name: w.member.name, teams: [], is_admin: false };
  const written: AutomationBedInventory = {
    schema: 'automation-bed-inventory@1',
    bed_id: 'bed-x',
    jump_host: JUMP_HOST,
    gateway_endpoint: '未安装',
    devices: ['lb0', 'client0'].map((name, index) => ({ name, role: index === 0 ? 'load-balancer' : 'client', management_ip: '192.0.2.' + (10 + index), interfaces: ['192.0.2.' + (10 + index) + '/26'], dispatch_target: index === 0, health: 'healthy' as const })),
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
  const verification = (answer: { data?: unknown }) => (answer.data as { on_device_verification: { bound: boolean; install?: { command: string; expires_at: string } } }).on_device_verification;
  const receipt = { bed_id: 'bed-x', endpoint: RECEIPT_ENDPOINT, certificate_sha256: digestOf(CERTIFICATE) };
  // The registration is given the command the port made, as it stands, and the Hub holds the key and the command.
  const registered = await store.registerAsync(caller, { inventory: written }, { origin: ORIGIN });
  assert.ok(registered.ok, registered.text);
  const grant = w.downloads.of('bed-x')!;
  assert.equal(verification(registered).bound, false);
  assert.equal(verification(registered).install?.command, programCommand(grant));
  assert.ok(registered.text.endsWith('：\n' + programCommand(grant)), 'the member copies the command as it stands');
  assert.equal(grant.facts.PROGRAM_HOST, JUMP_HOST);
  assert.equal(w.set.length, 1);
  // The receipt of a command nobody ran is the receipt that is wrong.
  const early = await store.programAsync(caller, receipt);
  assert.ok(!early.ok);
  assert.equal(early.code, 'invalid_parameters');
  assert.match(early.text, /^参数无效：环境 bed-x 的验证程序没有登记。Hub 没有这套环境近一小时内取过安装脚本的记录/);
  // The jump host ran it. A program that does not answer is the Hub's to say it cannot reach now; another certificate than the receipt names is the receipt.
  w.fetched();
  w.answers.certificate = null;
  const silent = await store.programAsync(caller, receipt);
  assert.ok(!silent.ok);
  assert.equal(silent.code, 'temporarily_unavailable');
  assert.match(silent.text, /^暂时不可用：环境 bed-x 的验证程序没有登记。Hub 连不上跳板机上的验证程序/);
  w.answers.certificate = OTHER_CERTIFICATE;
  const other = await store.programAsync(caller, receipt);
  assert.ok(!other.ok);
  assert.equal(other.code, 'invalid_parameters');
  assert.match(other.text, /^参数无效：环境 bed-x 的验证程序没有登记。这个地址上的程序出示的证书不是安装回执里的那一张/);
  assert.equal(store.getRaw('bed-x')!.inventory.gateway_endpoint, '未安装', 'the address stays as he wrote it');
  assert.equal((await w.registered()).length, 0);
  // The program that answers is registered, and the environment is bound to it with the inventory it was registered with: one executor, his.
  w.answers.certificate = CERTIFICATE;
  const done = await store.programAsync(caller, receipt);
  assert.ok(done.ok, done.text);
  assert.equal(verification(done).bound, true, done.text);
  assert.equal(done.text, '环境 bed-x 的验证程序已登记（Hub 在登记的跳板机上读到的证书与回执一致，并用为它生成的密钥调用成功），环境已绑定它，上机验证可以做了。');
  assert.equal(store.getRaw('bed-x')!.inventory.gateway_endpoint, RECEIPT_ENDPOINT);
  const [program] = await w.registered();
  assert.equal(program!.source.target, 'program-bed-x');
  const executors = (await w.executors.sources(w.admin)).filter((entry) => entry.source.resources.length > 0);
  assert.equal(executors.length, 1);
  assert.equal(executors[0]!.source.target, 'bed-x');
  assert.deepEqual(executors[0]!.source.resources, ['bed/bed-x/lb0', 'bed/bed-x/client0']);
  assert.equal(executors[0]!.source.precheck_context[BOUND_PROGRAM], program!.id);
  assert.equal(await w.kit.authorizations.isActive('resource_assign', w.member.id, executors[0]!.id), true);
  // The environment registered again: bound again, no second command, key, program or executor.
  const again = await store.registerAsync(caller, { inventory: { ...written, gateway_endpoint: RECEIPT_ENDPOINT } }, { origin: ORIGIN });
  assert.ok(again.ok, again.text);
  assert.equal(verification(again).bound, true, again.text);
  assert.equal(verification(again).install, undefined);
  assert.equal(w.set.length, 1);
  assert.equal((await w.registered()).length, 1);
  assert.equal((await w.executors.sources(w.admin)).filter((entry) => entry.source.resources.length > 0).length, 1);
});

test('a kit\'s definition is registered with its verification function at the version of the workflow in use, whichever version the kit was made with', async () => {
  const asked: string[] = [];
  const versionOf = (inUse: string | null) => async (pack: string): Promise<string | null> => { asked.push(pack); return inUse; };
  const proof = { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.4.2', slot: 'sheet' };
  // An older and a newer version of the kit both become the version in use; nothing else of the proof changes.
  assert.deepEqual(await proofInUse(proof, versionOf('1.5.0')), { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.5.0', slot: 'sheet' });
  assert.deepEqual(await proofInUse(proof, versionOf('1.4.0')), { package: 'demo-check', warrant_id: 'demo-check.sheet_verified@1.4.0', slot: 'sheet' });
  assert.deepEqual(asked, ['demo-check', 'demo-check'], 'the Hub is asked for the workflow the function belongs to');
  // The version in use, a workflow the Hub has not published, a Hub that cannot say and a proof that names no function of a workflow are left as written.
  assert.equal(await proofInUse(proof, versionOf('1.4.2')), proof);
  assert.equal(await proofInUse(proof, versionOf(null)), proof);
  assert.equal(await proofInUse(proof, undefined), proof);
  const hand = { package: 'demo-check', warrant_id: 'checked by hand' };
  assert.equal(await proofInUse(hand, versionOf('1.5.0')), hand);
  for (const other of [undefined, null, 'text', ['list']]) assert.equal(await proofInUse(other, versionOf('1.5.0')), other);
});
