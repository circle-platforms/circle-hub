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
import { createDocs } from '../docs.ts';
import { INSTALLED_KIT, createHostedEnvironments, documentCopyName, installedProgramTarget, inventoryDocumentName, programKeyName } from './environments.ts';
import { ProgramDownloads, bootstrapScript } from './program-kits.ts';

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

// ---------------------------------------------------------------- installing the verification program from a kit the Hub holds (D06 R[9])
//
// A kit an administrator placed under the data root lets the member put the program on the jump host of his own environment: the Hub makes a key
// for that one program (kept in its vault, only a digest goes to the jump host), answers with one command, and, once the program answers to the
// key at the address the installation reported, registers it as a program and binds the environment to it. Real records, docs, vault and executor
// registry; a kit directory in a temporary folder; the Hub's way of reaching the program is the stand-in below (the real one is
// hub/dispatch/program-reach.test.ts).

type Installing = HostedEnvironments & Required<Pick<HostedEnvironments, 'prepareProgram' | 'attachProgram'>>;

const KIT_SCRIPT = '#!/bin/bash\necho "RECEIPT {}"\n';
const KIT_PAYLOAD = 'synthetic payload';
const digestOf = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const JUMP_HOST = '192.0.2.50';
const ORIGIN = 'http://192.0.2.1:7420';
const KIT_TTL_MS = 60 * 60 * 1000;
const RECEIPT_ENDPOINT = `https://${JUMP_HOST}:8443/mcp`;
/** The certificate a program presents, and another one: real certificates, for an executor definition insists that its CA parses. */
const CERTIFICATE = new X509Certificate(createAuthority().cert).raw;
const OTHER_CERTIFICATE = new X509Certificate(createAuthority().cert).raw;
const DEVICES = [
  { name: 'lb0', type: 'load-balancer', addresses: ['192.0.2.10/26'], build: 'Rel_SYN_1' },
  { name: 'client0', type: 'client', addresses: ['192.0.2.11/26'], build: null },
];
/** The DER a PEM block holds. */
const derOf = (pem: string): Buffer => Buffer.from(pem.replace(/-----(?:BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, ''), 'base64');

/** One kit in a directory of kits: two files and the definition every program installed from it is registered with. */
async function placeKit(root: string, id: string): Promise<string> {
  const directory = join(root, id);
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'install.sh'), KIT_SCRIPT);
  await writeFile(join(directory, 'payload.bin'), KIT_PAYLOAD);
  // What each program has of its own (its address and certificate, its key) is what the Hub adds when it registers one.
  const executor = Object.fromEntries(Object.entries(programSource(ENDPOINT)).filter(([name]) => name !== 'endpoint' && name !== 'ca'));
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

async function installing(t: { after(fn: () => unknown): void }, options: { kits?: string[] } = {}) {
  const w = await world(t);
  await w.docs.put(w.admin, 'runner-contract', CONTRACT, { fileName: 'runner-contract.json' });
  await w.docs.put(w.admin, 'runtime-profile', PROFILE, { fileName: 'runtime-profile.json' });
  const directory = await mkdtemp(join(tmpdir(), 'environments-kits-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const id of options.kits ?? ['kit-a']) await placeKit(directory, id);
  const clock = { at: Date.parse('2026-12-02T00:00:00.000Z') };
  const downloads = new ProgramDownloads({ now: () => new Date(clock.at), ttlMs: KIT_TTL_MS });
  // The vault is the real one; what is written to it is kept here as well, to count it.
  const set: Array<{ names: string[]; reason: string }> = [];
  const secrets: Pick<RecordsKit['variables'], 'setSecrets' | 'readSecrets'> = {
    setSecrets: (by, input, reason, validate) => {
      set.push({ names: input.map((one) => one.name), reason });
      return w.kit.variables.setSecrets(by, input, reason, validate);
    },
    readSecrets: (requests) => w.kit.variables.readSecrets(requests),
  };
  // How the Hub reaches the program before it is registered: what it asks, and what the stand-in answers.
  const asked = { certificate: [] as Array<{ host: string; port: number }>, ping: [] as Array<{ endpoint: string; pem: string; key: string }> };
  const answers: { certificate: Uint8Array | null; status: number | null } = { certificate: CERTIFICATE, status: 200 };
  const reach: ProgramReach = {
    async certificate(host, port) { asked.certificate.push({ host, port }); return answers.certificate; },
    async ping(endpoint, pem, key) { asked.ping.push({ endpoint, pem, key }); return answers.status; },
  };
  const logs: string[] = [];
  const programs = { directory, downloads, secrets, reach, log: (line: string) => void logs.push(line) };
  const environments = createHostedEnvironments({ records: w.kit, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors, programs }) as Installing;
  const owner = { id: w.member.id, name: w.member.name };
  const prepare = (patch: Partial<Parameters<Installing['prepareProgram']>[0]> = {}) => environments.prepareProgram({ owner, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN, ...patch });
  const attach = (patch: Partial<Parameters<Installing['attachProgram']>[0]> = {}) => environments.attachProgram({ owner, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE), ...patch });
  /** The key the Hub holds for an environment's program, read from the vault. */
  const key = async (environment = 'bed-x'): Promise<string> => (await w.kit.variables.readSecrets([{ name: programKeyName(environment) }]))[0]!.value;
  const registered = async () => (await w.executors.sources(w.admin)).filter((entry) => isProgramSource(entry.source));
  /** How often the Hub reached for the program: read for its certificate, and called with a key. */
  const reached = () => ({ certificate: asked.certificate.length, ping: asked.ping.length });
  return { ...w, directory, clock, downloads, set, asked, answers, logs, programs, environments, owner, prepare, attach, key, registered, reached };
}

/** A count that is read, not asserted into the type of what was counted. */
const sizeOf = (list: readonly unknown[]): number => list.length;
/** An executor that is a program: disabled, and without devices. */
const isProgramSource = (source: { enabled: boolean; resources: readonly string[] }): boolean => source.enabled === false && source.resources.length === 0;

test('a Hub that was given nothing to install from offers the member no installation and registers nothing', async (t) => {
  const w = await world(t);
  const environments = w.environments as Installing;
  const offered = await environments.prepareProgram({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN });
  assert.ok(!offered.ok);
  assert.match(offered.said, /没有可以交给成员安装的验证程序/);
  assert.match(offered.said, /管理员/);
  const attached = await environments.attachProgram({ owner: { id: w.member.id, name: w.member.name }, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE) });
  assert.ok(!attached.ok);
  assert.match(attached.said, /没有可以交给成员安装的验证程序，登记不了/);
  assert.equal((await w.executors.sources(w.admin)).length, 0);
});

test('with no kit, with a kit that cannot be used and with two kits, each is answered in its own words, and no key is made, no command opened, no program registered', async (t) => {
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
    const attached = await w.attach();
    assert.ok(!attached.ok);
    assert.match(attached.said, /^Hub 上没有验证程序的安装包，登记不了。缺的是管理员把安装包放到 Hub 上。$/);
  }
  // What is wrong with a kit is for the operator: the member is told there is none, and the log names the kit and what is wrong.
  assert.deepEqual(empty.logs, []);
  assert.deepEqual(absent.logs, []);
  assert.ok(unusable.logs.some((line) => /^验证程序安装包不可用：kit-a: the file payload\.bin is missing/.test(line)), unusable.logs.join('\n'));
  const crowded = await two.prepare();
  assert.ok(!crowded.ok);
  assert.match(crowded.said, /^Hub 上有 2 份验证程序的安装包，不能确定用哪一份。缺的是管理员只留一份。$/);
  const crowdedAttach = await two.attach();
  assert.ok(!crowdedAttach.ok);
  assert.match(crowdedAttach.said, /Hub 上有 2 份验证程序的安装包，不能确定用哪一份/);
  for (const w of [empty, absent, unusable, two]) {
    assert.deepEqual(w.set, [], 'no key was made');
    assert.equal(w.downloads.of('bed-x'), null, 'no command is open');
    assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'nothing was reached');
    assert.equal((await w.registered()).length, 0, 'no program was registered');
  }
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

test('a jump host that is no host name or address cannot be written into a command: it is refused in words, and nothing is made', async (t) => {
  const w = await installing(t);
  for (const host of ["x'; rm -rf", "x'", '$(id)', 'a b', 'a/b', 'host\nname', '', '   ', '-lead', 'trail-', '.dot', 'ü.example', 'h'.repeat(300)]) {
    const offered = await w.prepare({ host });
    assert.ok(!offered.ok, JSON.stringify(host));
    assert.match(offered.said, /^这套环境登记的跳转机地址不是主机名或 IP 地址，写不成安装命令。请把跳转机改成它的地址后重新登记。$/, JSON.stringify(host));
  }
  assert.deepEqual(w.set, []);
  assert.equal(w.downloads.of('bed-x'), null);
  // What is a host name or an address is offered a command.
  for (const host of ['jump.example.test', JUMP_HOST, '2001:db8::50', 'Jump-1']) assert.ok((await w.prepare({ host })).ok, host);
});

test('a Hub with no enabled administrator can neither offer an installation nor register a program', async (t) => {
  const w = await installing(t);
  const none = createHostedEnvironments({ records: { principals: { list: async () => [w.member] }, objects: w.kit.objects } as never, docs: w.docs, leases: { registrations: async () => [] }, executors: w.executors, programs: w.programs }) as Installing;
  const owner = { id: w.member.id, name: w.member.name };
  const offered = await none.prepareProgram({ owner, environment: 'bed-x', host: JUMP_HOST, devices: DEVICES, origin: ORIGIN });
  assert.ok(!offered.ok);
  assert.match(offered.said, /^现在还不能上机验证：现在没有在职的管理员/);
  const attached = await none.attachProgram({ owner, environment: 'bed-x', host: JUMP_HOST, endpoint: RECEIPT_ENDPOINT, certificateSha256: digestOf(CERTIFICATE) });
  assert.ok(!attached.ok);
  assert.match(attached.said, /^现在还不能上机验证：现在没有在职的管理员/);
  assert.deepEqual(w.set, []);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
});

test('the command fetches the kit by a code the Hub holds; the key of the program is made once, kept in the vault, and only its digest goes to the jump host', async (t) => {
  const w = await installing(t);
  const offered = await w.prepare({ host: `  ${JUMP_HOST}  ` });
  assert.ok(offered.ok, JSON.stringify(offered));
  const grant = w.downloads.of('bed-x')!;
  assert.ok(grant !== null);
  assert.equal(offered.command, `curl -fsS '${ORIGIN}/program-kits/${grant.code}/bootstrap.sh' | bash`);
  assert.equal(offered.expires_at, new Date(w.clock.at + KIT_TTL_MS).toISOString());
  assert.equal(offered.title, '合成验证程序');
  assert.equal(grant.kit.id, 'kit-a');
  assert.equal(grant.owner, w.member.id);
  assert.equal(grant.origin, ORIGIN);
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
  for (const text of [JSON.stringify(grant.facts), offered.command, bootstrapScript(grant), w.set[0]!.reason, JSON.stringify(offered)]) assert.ok(!text.includes(key), 'the key is nowhere in what the jump host or the member is given');
  assert.equal((await w.registered()).length, 0, 'nothing is registered yet: that is attachProgram, once the program answers');
});

test('asking again returns the same command and makes no new key; another address of the Hub, another member and a command that has expired each get a command and a key of their own', async (t) => {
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
  assert.match(elsewhere.command, /^curl -fsS 'http:\/\/192\.0\.2\.2:7420\/program-kits\//);
  assert.equal(w.downloads.find(firstCode), null);
  assert.equal(w.set.length, 2);
  const secondKey = await w.key();
  assert.notEqual(secondKey, key);
  assert.equal(w.downloads.of('bed-x')!.facts.PROGRAM_KEY_SHA256, digestOf(secondKey), 'the command and the key held are one pair');
  // Another member's command is his own.
  const colleagues = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.ok(colleagues.ok);
  assert.notEqual(colleagues.command, elsewhere.command);
  assert.equal(w.downloads.of('bed-x')!.owner, w.other.id);
  assert.equal(w.set.length, 3);
  // A command lives for an hour; after that asking is a new command and a new key.
  const live = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.deepEqual(live, colleagues);
  w.clock.at += KIT_TTL_MS;
  const late = await w.prepare({ origin: 'http://192.0.2.2:7420', owner: { id: w.other.id, name: w.other.name } });
  assert.ok(late.ok);
  assert.notEqual(late.command, colleagues.command);
  assert.equal(w.set.length, 4);
  assert.notEqual(await w.key(), secondKey);
});

test('the address of the program a member hands in is refused, without anything being reached, unless it is an https address without user, query or fragment on the jump host of the environment', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
  const refusals: Array<[string, string, RegExp]> = [
    ['text that is no address', 'not an address', /不是一个网址/],
    ['nothing', '', /不是一个网址/],
    ['plain http', `http://${JUMP_HOST}:8443/mcp`, /不是 https 地址，或带了不该有的部分/],
    ['a scheme of another kind', `wss://${JUMP_HOST}:8443/mcp`, /不是 https 地址/],
    ['a file transfer address', `ftp://${JUMP_HOST}/mcp`, /不是 https 地址/],
    ['a user name', `https://user@${JUMP_HOST}:8443/mcp`, /不是 https 地址/],
    ['a user name and a password', `https://user:secret@${JUMP_HOST}:8443/mcp`, /不是 https 地址/],
    ['the jump host in the place of the user name of another host', `https://${JUMP_HOST}@evil.example/mcp`, /不是 https 地址/],
    ['a query', `https://${JUMP_HOST}:8443/mcp?next=https://evil.example`, /不是 https 地址/],
    ['a fragment', `https://${JUMP_HOST}:8443/mcp#x`, /不是 https 地址/],
    ['another host', 'https://192.0.2.51:8443/mcp', /不在这套环境登记的跳转机上/],
    ['an address that only begins like it', 'https://192.0.2.5:8443/mcp', /不在这套环境登记的跳转机上/],
    ['a name that begins with it', `https://${JUMP_HOST}.evil.example/mcp`, /不在这套环境登记的跳转机上/],
    ['a backslash the parser reads as the end of the host', `https://evil.example\\@${JUMP_HOST}:8443/mcp`, /不在这套环境登记的跳转机上/],
    ['this machine', 'https://127.0.0.1:8443/mcp', /不在这套环境登记的跳转机上/],
    ['a name for this machine', 'https://localhost:8443/mcp', /不在这套环境登记的跳转机上/],
  ];
  for (const [label, endpoint, said] of refusals) {
    const refused = await w.attach({ endpoint });
    assert.ok(!refused.ok, label);
    assert.match(refused.said, said, label);
  }
  // The digest of the certificate is 64 lower-case hexadecimal digits and nothing else.
  for (const certificateSha256 of ['abc', '', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), `${'a'.repeat(64)}\n`, ` ${'a'.repeat(63)}`]) {
    const refused = await w.attach({ certificateSha256 });
    assert.ok(!refused.ok, JSON.stringify(certificateSha256));
    assert.match(refused.said, /证书摘要不是 64 位十六进制/, JSON.stringify(certificateSha256));
  }
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 }, 'neither the certificate was read nor the key sent');
  assert.equal(w.set.length, 1, 'no key was made for any of them');
  assert.equal((await w.registered()).length, 0);
});

test('the host of the program is the jump host when it is the same host written another way, and not when it merely looks like it', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare({ host: 'jump.example.test' })).ok);
  w.answers.certificate = null;
  const seen = async (host: string, endpoint: string): Promise<{ host: string; port: number } | undefined> => {
    const before = w.asked.certificate.length;
    const refused = await w.attach({ host, endpoint });
    assert.ok(!refused.ok, endpoint);
    return w.asked.certificate.length === before ? undefined : w.asked.certificate.at(-1);
  };
  // The same host: letters of either case, the default port, brackets round an IPv6 address or none; the certificate is asked of it, by the host in lower case.
  assert.deepEqual(await seen('Jump.Example.Test', 'https://JUMP.example.TEST:8443/mcp'), { host: 'jump.example.test', port: 8443 });
  assert.deepEqual(await seen(' jump.example.test ', 'https://jump.example.test/mcp'), { host: 'jump.example.test', port: 443 });
  assert.deepEqual(await seen('2001:db8::50', 'https://[2001:db8::50]:8443/mcp'), { host: '2001:db8::50', port: 8443 });
  assert.deepEqual(await seen('[2001:DB8::50]', 'https://[2001:db8::50]:8443/mcp'), { host: '2001:db8::50', port: 8443 });
  // Not the same: a name that goes on, one that only begins like it, a parent domain, and a name written with a trailing dot, which is another spelling that is refused rather than guessed.
  for (const endpoint of ['https://jump.example.test./mcp', 'https://jump.example.test.evil.example/mcp', 'https://xjump.example.test/mcp', 'https://example.test/mcp', 'https://jump.example/mcp', 'https://[2001:db8::51]:8443/mcp']) {
    assert.equal(await seen('jump.example.test', endpoint), undefined, endpoint);
  }
  assert.equal(await seen('2001:db8::50', 'https://[2001:db8::51]:8443/mcp'), undefined);
  assert.equal(w.asked.ping.length, 0);
});

test('after the receipt: no key made, no certificate, another certificate, a program that does not know the key or does not answer, each is refused in its own words, the key leaves only for the certificate named, and no program is registered', async (t) => {
  const w = await installing(t);
  const refusedWith = async (said: RegExp): Promise<void> => {
    const refused = await w.attach();
    assert.ok(!refused.ok);
    assert.match(refused.said, said);
    assert.equal((await w.registered()).length, 0);
  };
  // The Hub made no key for this environment: nothing is reached.
  await refusedWith(/Hub 没有为这套环境的验证程序生成过密钥。请重新登记这套环境/);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
  assert.ok((await w.prepare()).ok);
  const key = await w.key();
  // Nothing answers at the address: the certificate is asked for, and nothing is sent.
  w.answers.certificate = null;
  await refusedWith(/Hub 连不上跳转机上的验证程序（192\.0\.2\.50:8443 没有应答）/);
  assert.deepEqual(w.asked.certificate, [{ host: JUMP_HOST, port: 8443 }]);
  assert.equal(sizeOf(w.asked.ping), 0);
  // Another certificate than the one the receipt names: the key must not leave.
  w.answers.certificate = OTHER_CERTIFICATE;
  await refusedWith(/不是安装回执里的那一张，Hub 没有向它发送密钥/);
  assert.equal(sizeOf(w.asked.certificate), 2);
  assert.equal(sizeOf(w.asked.ping), 0, 'the key did not leave');
  // The certificate that was named: the key is sent, to that address, trusting that certificate alone.
  w.answers.certificate = CERTIFICATE;
  for (const status of [401, 403]) {
    w.answers.status = status;
    await refusedWith(/跳转机上的验证程序不认 Hub 为它生成的密钥：它是用一条已经作废的安装命令装的/);
  }
  assert.equal(sizeOf(w.asked.ping), 2);
  for (const call of w.asked.ping) {
    assert.equal(call.endpoint, RECEIPT_ENDPOINT);
    assert.equal(call.key, key, 'the key the Hub holds for this program');
    assert.deepEqual(derOf(call.pem), Buffer.from(CERTIFICATE), 'the certificate it was told it is');
  }
  for (const [status, said] of [[500, /答了 500，不是正常应答/], [404, /答了 404/], [302, /答了 302/], [199, /答了 199/], [null, /Hub 用核对过的证书连不上这个验证程序/]] as const) {
    w.answers.status = status;
    await refusedWith(said);
  }
  assert.deepEqual(w.set.map((one) => one.names), [['PROGRAM_KEY_BED_X']], 'no refusal made a key');
  assert.equal(await w.key(), key);
});

test('a program that answers to the key is registered disabled and without devices, at the address and with the certificate it presented, under the key the Hub made; it is the program of the environment, whatever address the registration of the environment writes', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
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
  for (const endpoint of ['http://127.0.0.1:2/mcp', 'https://192.0.2.99:9/elsewhere', `${RECEIPT_ENDPOINT}/`]) {
    const found = await w.environments.program({ endpoint, environment: 'bed-x' });
    assert.ok(found.ok, endpoint);
    assert.equal(found.program.id, id);
  }
  // Another environment is not told of it.
  const other = await w.environments.program({ endpoint: 'http://127.0.0.1:2/mcp', environment: 'bed-y' });
  assert.ok(!other.ok);
  assert.match(other.said, /Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:2\/mcp 的验证程序/);
});

test('handing in the receipt again changes the program of the environment and adds no second one', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
  assert.ok((await w.attach()).ok);
  const [first] = await w.registered();
  // The program was installed again: another port, and a certificate of its own.
  w.answers.certificate = OTHER_CERTIFICATE;
  const again = await w.attach({ endpoint: `https://${JUMP_HOST}:9443/mcp`, certificateSha256: digestOf(OTHER_CERTIFICATE) });
  assert.deepEqual(again, { ok: true, endpoint: `https://${JUMP_HOST}:9443/mcp` });
  const after = await w.registered();
  assert.equal(after.length, 1, 'still one program for the environment');
  assert.equal(after[0]!.id, first!.id);
  assert.equal(after[0]!.source.endpoint, `https://${JUMP_HOST}:9443/mcp`);
  assert.deepEqual(derOf(after[0]!.source.ca), Buffer.from(OTHER_CERTIFICATE));
  assert.equal(after[0]!.source.credential, '${secret:PROGRAM_KEY_BED_X}');
  assert.equal((await w.executors.sources(w.admin)).length, 1);
  // Another environment's program is another executor.
  assert.ok((await w.prepare({ environment: 'bed-y' })).ok);
  assert.ok((await w.attach({ environment: 'bed-y', endpoint: `https://${JUMP_HOST}:7443/mcp`, certificateSha256: digestOf(OTHER_CERTIFICATE) })).ok);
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
  assert.ok((await w.prepare()).ok);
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
  const moved = `https://${JUMP_HOST}:9443/mcp`;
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

test('a command whose facts are no longer the environment\'s is not handed out again: another jump host or another list of devices is another command, and the key held is the one of the command that stands', async (t) => {
  const w = await installing(t);
  const first = await w.prepare();
  assert.ok(first.ok);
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
  const sets = w.set.length;
  assert.deepEqual(await w.prepare({ host: '192.0.2.60', devices: longer }), grown);
  assert.equal(w.set.length, sets);
});


test('a directory of kits that cannot be read does not stop the member: he is told there is nothing to install from, and the operator why', async (t) => {
  const w = await installing(t, { kits: [] });
  // A file where the directory should be.
  await rm(w.directory, { recursive: true });
  await writeFile(w.directory, 'not a directory');
  const offered = await w.prepare();
  assert.ok(!offered.ok);
  assert.match(offered.said, /读不了验证程序的安装包/);
  assert.match(offered.said, /管理员/);
  assert.equal(w.logs.length, 1);
  assert.match(w.logs[0]!, /^验证程序安装包的目录读不了：ENOTDIR$/);
  const attached = await w.attach();
  assert.ok(!attached.ok);
  assert.match(attached.said, /读不了验证程序的安装包/);
  assert.deepEqual(w.set, []);
  assert.equal(w.downloads.of('bed-x'), null);
  assert.deepEqual(w.reached(), { certificate: 0, ping: 0 });
});


test('the program installed for an environment is that environment\'s: another environment that writes its address is not bound to it, and is offered an installation of its own', async (t) => {
  const w = await installing(t);
  assert.ok((await w.prepare()).ok);
  assert.ok((await w.attach()).ok);
  const [installed] = await w.registered();
  // Another member's environment names the address the first member's program answers at.
  const taken = await w.environments.program({ endpoint: RECEIPT_ENDPOINT, environment: 'bed-y' });
  assert.ok(!taken.ok, 'the program of bed-x is not the program of bed-y');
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
  assert.ok((await w.prepare({ environment: 'bed-y' })).ok);
  assert.ok((await w.attach({ environment: 'bed-y', endpoint: `https://${JUMP_HOST}:7443/mcp` })).ok);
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
  assert.ok((await w.prepare()).ok);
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
