// Scenario 65 (D06 R[8], goal page steps 09, 11, 12, 14): one model of an environment. A member registers a test environment through the
// automation environment component the Hub hosts, takes it, and compiles on it; the on-device verification of that compile reaches the
// verification program an administrator registered, and nobody else's. The Hub is the real one of the compile story (support/compile.ts
// of tests/story: packs, a synthetic product, the compile documents, the program's loopback stand-in); this file adds what an administrator
// did for the member's environment: registered the verification program (an executor, disabled and with no devices). Through public
// entries only: the component's MCP endpoint, the Hub's own six tools, the compile pack's own start tool, the administrator's lease list.
// What is checked:
//   - the registration binds the environment to the program at the address it names, in words, and the Hub made its documents and its
//     executor as an administrator's act naming the member;
//   - taking it is a run of the booking workflow with the member as runner, though the workflow is not assigned to him; the compile's
//     start tool finds that booking from what he holds, and the stand-in receives the verification of his compile;
//   - a colleague who was not given the environment can neither take it through the component nor through the booking workflow, nor
//     start a compile on the owner's booking; one the owner shared it with can;
//   - an environment whose program no administrator registered is registered and says plainly that on-device verification is not
//     possible yet, what is missing and who can supply it;
//   - a member cannot make an administrator's environment his by registering its name (its executor given to others, given to nobody, or
//     taken back from everybody), nor another member's; the member who registered his own environment registers it again (an updated
//     inventory) and it stays his, bound once;
//   - where no administrator registered a program but the Hub holds an installation kit, the member is given one command, the jump host
//     fetches the kit from the Hub by the code in it (played here with HTTP requests, no shell is run), and the receipt of the installation
//     makes the Hub read the certificate of the program at that address, call it with the key it made, register it and bind the
//     environment: taking the environment is then a booking run, as for an environment with a program an administrator registered.
// Synthetic names and addresses only; no device is read or written.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BED, COMPILE_SKIP, MANIFEST_DOC, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed, type TestUser } from '../story/support/compile.ts';
import { compileLikeCircle, plainPerson } from '../story/support/environment-compile.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import type { RunRecord } from '../../contracts/src/run.ts';

const skip = COMPILE_SKIP;
// The story's helpers write the plans of a compile for the bed of the story's world, so the member's environment is that bed's name: the
// administrator's executor of it is first the takeover the Hub refuses, and then set aside, the way an administrator retires one.
const ENVIRONMENT = BED;
/** The name of an environment whose executor an administrator registered and gave to nobody. */
const NOBODYS_ENVIRONMENT = 'bed-nobodys';
/** A second environment of the member, with a verification program of its own. */
const REBOUND_ENVIRONMENT = 'bed-rebind';
const COMPONENT = '/components/automation-platform/mcp';

interface Answer { isError: boolean; text: string; data: Record<string, any> }

/** One MCP endpoint of the Hub as a member's Circle uses it: the official SDK client with his own token as the Bearer. */
class Door {
  readonly client: Client;
  private constructor(client: Client) { this.client = client; }
  static async open(url: string, token: string): Promise<Door> {
    const client = new Client({ name: 'synthetic-circle', version: '0.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
    return new Door(client);
  }
  async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
    const raw = (await this.client.callTool({ name, arguments: args })) as { isError?: boolean; content?: Array<{ text?: string }>; structuredContent?: Record<string, any> };
    return { isError: raw.isError === true, text: (raw.content ?? []).map((block) => block.text ?? '').join('\n'), data: raw.structuredContent ?? {} };
  }
  close(): Promise<void> { return this.client.close(); }
}

describe('scenario 65: a member\'s environment is one environment for the component, the booking, the compile and the verification', { skip }, () => {
  let bed: CompileBed;
  const doors: Door[] = [];
  let gateway = '';
  let program = '';
  let maker: TestUser;
  let colleague: TestUser;
  let booking = '';

  const hub = () => bed.world.hub;
  const door = async (who: TestUser): Promise<Door> => {
    const opened = await Door.open(hub().url + COMPONENT, who.token);
    doors.push(opened);
    return opened;
  };
  /** The registration of the component for these devices at that address: the devices of the story's environment, which the stand-in knows. */
  const inventory = (bedId: string, endpoint: string) => ({
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.250',
    gateway_endpoint: endpoint,
    devices: MANIFEST_DOC.beds[0]!.devices.map((device) => ({
      name: device.name,
      role: device.type,
      ...(device.type === 'load-balancer' ? { model: 'dut-model-1', installed_build: bed.site.RELEASED } : {}),
      management_ip: device.ipv4[0]!.split('/')[0],
      interfaces: [...device.ipv4, ...device.ipv6],
      dispatch_target: device.type === 'load-balancer',
      health: 'healthy',
    })),
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  });
  const executorsOf = async (environment: string) =>
    (await hub().hub.dispatch!.registry.sources(hub().admin.principal)).filter((entry) => entry.source.target === environment && entry.source.resources.length > 0);
  const runRecord = async (run: string): Promise<RunRecord> => (await hub().records.store.find({ key: INDEX.runId, value: run, kind: 'run', limit: 1 })).items[0]!.body as RunRecord;

  before(async () => {
    bed = await openCompileBed();
    const registry = hub().hub.dispatch!.registry;
    const control = (await registry.readSource(bed.executor))!;
    gateway = control.source.endpoint;
    // What the administrator does once for a verification program: an executor with the program's address, credential and documents, disabled and
    // with no devices of any environment. It is the program of the stand-in; no member's environment is in it.
    program = (await registry.add(hub().admin.principal, { ...control.source, enabled: false, resources: [], manifest_sha256: null, target: 'synthetic-program' })).id;
    maker = await plainPerson(bed, 'maker');
    colleague = await plainPerson(bed, 'colleague');
  }, { timeout: 300_000 });

  after(async () => {
    for (const opened of doors) await opened.close().catch(() => undefined);
    await closeCompileBed();
  });

  test('nobody can make an administrator\'s environment his by registering its name: not while its executor is given to others, not when it was given to nobody, not after every assignment was taken back', async () => {
    for (const who of [maker, colleague]) {
      const refused = await (await door(who)).call('bed/register', { inventory: inventory(ENVIRONMENT, gateway) });
      assert.equal(refused.isError, true, refused.text);
      assert.match(refused.text, /是管理员登记的，没有分配给你/);
    }
    assert.deepEqual(await hub().leases.registrations('bed/'), [], 'nothing was registered to anybody');
    // An executor an administrator registered and gave to nobody is no more free to claim: the first member who writes its name does not get it.
    const registry = hub().hub.dispatch!.registry;
    const nobodys = (await registry.add(hub().admin.principal, {
      ...(await registry.readSource(bed.executor))!.source,
      target: NOBODYS_ENVIRONMENT,
      resources: MANIFEST_DOC.beds[0]!.devices.map((device) => 'bed/' + NOBODYS_ENVIRONMENT + '/' + device.name),
    })).id;
    assert.equal((await hub().records.authorizations.history({ permission: 'resource_assign', object: nobodys, limit: 1, cursor: null })).items.length, 0, 'nobody was ever given it');
    for (const who of [maker, colleague]) {
      const refused = await (await door(who)).call('bed/register', { inventory: inventory(NOBODYS_ENVIRONMENT, gateway) });
      assert.equal(refused.isError, true, who.user.name + ': ' + refused.text);
      assert.match(refused.text, /是管理员登记的，没有分配给你/);
      assert.match(refused.text, new RegExp('测试环境 ' + NOBODYS_ENVIRONMENT + ' '), 'the answer names the environment he wrote');
    }
    assert.deepEqual(await hub().leases.registrations('bed/'), [], 'nothing was registered for the executor nobody was given');
    assert.deepEqual(await executorsOf(NOBODYS_ENVIRONMENT).then((found) => found.map((entry) => entry.id)), [nobodys], 'and no other executor was made for it');
    // The administrator retires his own executor of it, as he does when a member's environment replaces it.
    for (const who of [bed.member, bed.other]) await hub().records.authorizations.unassignResource(hub().admin.principal, bed.executor, who.user.id);
    await hub().hub.dispatch!.registry.disable(hub().admin.principal, bed.executor);
    // Taking it back from everybody opens nothing: the name is still the administrator's, and nobody makes it his by registering it.
    for (const who of [maker, colleague, bed.member]) {
      const refused = await (await door(who)).call('bed/register', { inventory: inventory(ENVIRONMENT, gateway) });
      assert.equal(refused.isError, true, who.user.name + ': ' + refused.text);
      assert.match(refused.text, /是管理员登记的，没有分配给你/);
    }
    assert.deepEqual(await hub().leases.registrations('bed/'), [], 'still registered to nobody');
    // The administrator hands the name over to the member whose environment replaces it: his own act, by his own command.
    const handed = await bed.world.cli(bed.admin, ['lease', 'register', 'bed/' + ENVIRONMENT + '/', '--owner', maker.user.name, '--reason', '合成：管理员把这个环境名交给成员']);
    assert.equal(handed.code, 0, handed.text);
  });

  test('the member registers an environment at the program\'s address: the Hub binds it, in words, with the documents and the executor it made as an administrator naming him', async () => {
    const registered = await (await door(maker)).call('bed/register', { inventory: inventory(ENVIRONMENT, gateway) });
    assert.equal(registered.isError, false, registered.text);
    assert.match(registered.text, new RegExp('登记到 ' + maker.user.name + ' 名下'));
    assert.match(registered.text, /绑定了管理员登记的验证程序，上机验证可以做了/);
    assert.equal(registered.data.on_device_verification.bound, true);
    const made = (await executorsOf(ENVIRONMENT)).filter((entry) => entry.source.precheck_context.bound_program !== undefined);
    assert.equal(made.length, 1, 'one executor was made for the environment');
    const executor = made[0]!;
    assert.equal(executor.source.enabled, true);
    assert.equal(executor.source.endpoint, gateway, 'the program\'s address, which the member named only to say which program he means');
    assert.equal(executor.source.precheck_context.bound_program, program);
    assert.deepEqual(executor.source.resources, MANIFEST_DOC.beds[0]!.devices.map((device) => 'bed/' + ENVIRONMENT + '/' + device.name));
    const record = (await hub().records.authorizations.resourceConfig('executor.' + executor.id))!;
    assert.equal(record.body.decided_by, hub().admin.user.id, 'the Hub\'s own act: an enabled administrator decided it');
    assert.match(String(record.body.note), new RegExp(maker.user.name));
    assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, executor.id), true, 'the owner is given his environment\'s executor');
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor.id), false);
    // The program is what it was, and the documents of the environment are its own copies.
    const kept = (await hub().hub.dispatch!.registry.readSource(program))!.source;
    assert.deepEqual([kept.enabled, kept.resources], [false, []]);
    for (const name of Object.values(executor.source.input_documents ?? {})) assert.match(name, /^member-[a-z-]+-bed-a$/);
    assert.ok((await hub().hub.docs.show('member-bed-' + ENVIRONMENT)) !== null, 'its inventory');
  });

  /** A member starts a search of the booking workflow with one named document as its inventory input: the way a run reads a named document. */
  const searchWith = async (who: TestUser, name: string) =>
    (await bed.connect(who)).call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:' + name } }, parameters: { action: 'search', need: { devices: [{ type: 'client', count: 1 }] } } });

  test('the documents of the environment are read by those who may use it: somebody else who has a workflow with a named-document input cannot read its inventory or its copies by naming them as an input of his own run', async () => {
    const reader = await plainPerson(bed, 'reader');
    // The control: a named document an administrator published that is no environment's is read as before, by the same call of the same member.
    await hub().hub.docs.put(hub().admin.principal, 'synthetic-open-inventory', Buffer.from(JSON.stringify({ ...MANIFEST_DOC, beds: MANIFEST_DOC.beds.map((one) => ({ ...one, name: 'synthetic-open-bed' })) })), { fileName: 'synthetic-open-inventory.json' });
    const control = await searchWith(reader, 'synthetic-open-inventory');
    assert.equal(control.isError, false, 'the control: a named document of an administrator is read as before: ' + JSON.stringify(control.out.errors));
    for (const name of ['member-bed-' + ENVIRONMENT, 'member-contract-' + ENVIRONMENT, 'member-profile-' + ENVIRONMENT]) {
      const refused = await searchWith(reader, name);
      assert.equal(refused.isError, true, name + ': ' + JSON.stringify(refused.out).slice(0, 300));
      assert.equal(refused.out.errors?.[0]?.code, 'SOURCE_NOT_PERMITTED', name + ': ' + JSON.stringify(refused.out.errors));
      assert.match(String(refused.out.errors?.[0]?.message), /只有能用这套环境的账户可以读/, name);
      assert.match(String(refused.out.errors?.[0]?.message), new RegExp('这套环境由 ' + maker.user.name + ' 登记'), name + ': he is told whose it is, so that he knows whom to turn to');
    }
    // The owner reads his own inventory through the same workflow (he has it here; the next test takes it away).
    const own = await searchWith(maker, 'member-bed-' + ENVIRONMENT);
    assert.equal(own.isError, false, 'the owner: ' + JSON.stringify(own.out.errors));
  });

  test('taking it is a booking run of the member, who was not given the booking workflow; the lease rows are held under that run', async () => {
    assert.equal(await hub().hub.registry.canUse(maker.user.id, 'test-bed'), true, 'the story\'s members have the compile workflows; the booking below does not depend on it');
    await hub().hub.registry.unassign(hub().admin.principal, maker.user.id, 'test-bed');
    assert.equal(await hub().hub.registry.canUse(maker.user.id, 'test-bed'), false, 'the workflow is not his');
    const taken = await (await door(maker)).call('bed/acquire', { bed_id: ENVIRONMENT });
    assert.equal(taken.isError, false, taken.text);
    booking = String(taken.data.booking_id);
    const run = await runRecord(booking);
    assert.equal(run.runner, maker.user.id);
    assert.match(run.pack, /^test-bed@/);
    assert.deepEqual((run.leases ?? []).flatMap((grant) => ('keys' in grant ? grant.keys : [])).sort(), MANIFEST_DOC.beds[0]!.devices.map((device) => 'bed/' + ENVIRONMENT + '/' + device.name).sort());
    assert.deepEqual((await hub().leases.view('bed/', true)).entries.map((row) => [row.user, row.run]).filter(([, held]) => held === booking).length, MANIFEST_DOC.beds[0]!.devices.length);
    assert.ok(run.sources.some((source) => String(source.external).startsWith('doc:doc:member-bed-' + ENVIRONMENT + '@')), 'the run read the inventory document the Hub made');
  });

  test('the compile\'s start tool finds the booking and, from it, the environment\'s own documents: the Hub\'s copies, not the administrator\'s', async () => {
    const opened = await bed.openByTool({ cases: standardCases(autoids(2)), booking, as: maker });
    assert.equal(opened.code, 0, opened.stdout + opened.stderr);
    const record = opened.record as Record<string, unknown>;
    assert.equal(record.booking, booking);
    const documents = JSON.stringify(record);
    assert.match(documents, /doc:doc:member-bed-bed-a@[0-9a-f]{64}/, 'the inventory is the one the Hub made: ' + Object.keys(record).join(','));
    assert.match(documents, /doc:doc:member-contract-bed-a@[0-9a-f]{64}/);
    assert.match(documents, /doc:doc:member-profile-bed-a@[0-9a-f]{64}/);
    assert.doesNotMatch(documents, /doc:doc:(runner-contract|runtime-profile|bed-topology)/);
  });

  test('his compile reaches the program\'s stand-in: the verification runs on the executor the Hub made for his environment', async () => {
    // No administrator acts between his registration and his compile: the story's helper opens the runs with the documents the start
    // tool's record names for this booking (the environment's own copies), and the executor the Hub made declares exactly those.
    const made = (await executorsOf(ENVIRONMENT)).find((entry) => entry.source.enabled)!;
    assert.deepEqual(Object.values(made.source.input_documents ?? {}).sort(), ['member-contract-' + ENVIRONMENT, 'member-profile-' + ENVIRONMENT]);
    const attempt = await compileLikeCircle(bed, maker, standardCases(autoids(2)));
    assert.equal(attempt.stoppedAt, null, attempt.stoppedAt === null ? '' : '停在「' + attempt.stoppedAt.step + '」：' + attempt.stoppedAt.said + '\n派发的说明：' + JSON.stringify(attempt.verification?.submitted.dispatch ?? null));
    assert.equal(attempt.started.asked, false, 'the start tool did not ask him which booking');
    assert.equal(attempt.booking, booking, 'the compile is on the booking he took through the component');
    assert.ok(attempt.received >= 1, 'the stand-in of the verification program received the work: ' + attempt.received);
    assert.ok(attempt.job !== null && attempt.job.ended === 'done' && (attempt.job.rows ?? []).length > 0 && (attempt.job.rows ?? []).every((row) => row.verdict === 'pass'), JSON.stringify(attempt.job?.rows));
  });

  // ---------------------------------------------------------------- sharing is the assignment of the executor

  const shareCall = (who: TestUser, target: string, op: 'grant' | 'revoke', kind?: 'user' | 'team') =>
    door(who).then((opened) => opened.call('bed/share', { bed_id: ENVIRONMENT, target_id: target, op, ...(kind === undefined ? {} : { target_kind: kind }) }));
  const derivedExecutor = async (): Promise<string> => (await executorsOf(ENVIRONMENT)).find((entry) => entry.source.enabled && entry.source.precheck_context.bound_program !== undefined)!.id;

  test('the owner shares the environment with a colleague by his name: the Hub assigns the executor to him, and he takes it through the component and starts his compile on it, though the booking workflow is not his', async () => {
    const opened = await door(maker);
    assert.equal((await opened.call('bed/release', { bed_id: ENVIRONMENT })).isError, false, 'the owner lets go of what his compile held');
    await hub().hub.registry.unassign(hub().admin.principal, colleague.user.id, 'test-bed');
    const executor = await derivedExecutor();
    assert.deepEqual((await (await door(colleague)).call('bed/list')).data.beds, [], 'before: he sees nothing');
    assert.equal((await (await door(colleague)).call('bed/acquire', { bed_id: ENVIRONMENT })).data.code, 'permission_denied');
    const shared = await shareCall(maker, colleague.user.name, 'grant', 'user');
    assert.equal(shared.isError, false, shared.text);
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor), true, 'sharing is the assignment');
    assert.deepEqual(((await (await door(colleague)).call('bed/list')).data.beds as Array<{ bed_id: string }>).map((one) => one.bed_id), [ENVIRONMENT]);
    const taken = await (await door(colleague)).call('bed/acquire', { bed_id: ENVIRONMENT });
    assert.equal(taken.isError, false, taken.text);
    const run = await runRecord(String(taken.data.booking_id));
    assert.equal(run.runner, colleague.user.id);
    assert.match(run.pack, /^test-bed@/);
    const opened2 = await bed.openByTool({ cases: standardCases(autoids(1)), booking: String(taken.data.booking_id), as: colleague });
    assert.equal(opened2.code, 0, opened2.stdout + opened2.stderr);
    assert.equal((await door(colleague).then((d) => d.call('bed/release', { bed_id: ENVIRONMENT }))).isError, false);
  });

  test('unsharing takes the assignment away: he is refused again, by the component and by the booking workflow', async () => {
    const executor = await derivedExecutor();
    const withdrawn = await shareCall(maker, colleague.user.name, 'revoke', 'user');
    assert.equal(withdrawn.isError, false, withdrawn.text);
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor), false);
    assert.equal((await (await door(colleague)).call('bed/acquire', { bed_id: ENVIRONMENT })).data.code, 'permission_denied');
    await hub().hub.registry.assign(hub().admin.principal, colleague.user.id, 'test-bed');
    const direct = await (await bed.connect(colleague)).call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:member-bed-' + ENVIRONMENT } }, parameters: { action: 'acquire', bed: ENVIRONMENT, need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(direct.isError, true, 'the booking workflow is his, the environment is not: ' + JSON.stringify(direct.out.errors));
    assert.equal(direct.out.errors?.[0]?.code, 'SOURCE_NOT_PERMITTED');
  });

  test('a name that is nobody\'s is refused as not existing; a share nobody could make leaves nothing assigned', async () => {
    const executor = await derivedExecutor();
    const told = await shareCall(maker, '没有这个成员', 'grant');
    assert.equal(told.isError, true);
    assert.equal(told.data.code, 'not_found');
    assert.match(told.text, /没有分享给任何人/);
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor), false);
  });

  test('somebody who was never given it neither sees it, nor takes it, nor starts a compile on the owner\'s booking, and cannot make it his by registering its name', async () => {
    const stranger = await plainPerson(bed, 'stranger');
    const theirs = await door(stranger);
    assert.deepEqual((await theirs.call('bed/list')).data.beds, []);
    assert.equal((await theirs.call('bed/acquire', { bed_id: ENVIRONMENT })).data.code, 'permission_denied');
    const registered = await theirs.call('bed/register', { inventory: inventory(ENVIRONMENT, gateway) });
    assert.equal(registered.isError, true, registered.text);
    assert.match(registered.text, new RegExp('(已经登记在|已归属) ' + maker.user.name), '回答写明这套环境是谁的');
    const taken = await (await door(maker)).call('bed/acquire', { bed_id: ENVIRONMENT });
    assert.equal(taken.isError, false, taken.text);
    const opened = await bed.openByTool({ cases: standardCases(autoids(1)), booking: String(taken.data.booking_id), as: stranger });
    assert.notEqual(opened.code, 0, '他用别人的预订开不了编译');
    assert.equal((await (await door(maker)).call('bed/release', { bed_id: ENVIRONMENT })).isError, false);
  });

  test('an environment whose program no administrator registered is registered and says plainly that on-device verification is not possible yet, what is missing and who supplies it; it is its owner\'s alone for the booking workflow', async () => {
    const mine = await door(maker);
    const registered = await mine.call('bed/register', { inventory: { ...inventory('bed-without-program', 'http://127.0.0.1:9/mcp'), devices: inventory('bed-without-program', gateway).devices.map((device) => ({ ...device, name: device.name })) } });
    assert.equal(registered.isError, false, registered.text);
    assert.match(registered.text, /环境 bed-without-program 已登记。现在还不能上机验证：Hub 里没有登记地址是 http:\/\/127\.0\.0\.1:9\/mcp 的验证程序/);
    assert.match(registered.text, /缺的是这个验证程序的登记，要管理员来做/);
    assert.equal(registered.data.on_device_verification.bound, false);
    assert.equal((await executorsOf('bed-without-program')).length, 0, 'nothing was made for it');
    // The owner takes it through the component; the booking workflow lets nobody else in, though its document is named.
    assert.equal((await mine.call('bed/acquire', { bed_id: 'bed-without-program' })).isError, false);
    assert.equal((await mine.call('bed/release', { bed_id: 'bed-without-program' })).isError, false);
    const direct = await (await bed.connect(colleague)).call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:member-bed-bed-without-program' } }, parameters: { action: 'acquire', bed: 'bed-without-program', need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(direct.isError, true, JSON.stringify(direct.out.errors));
    assert.equal(direct.out.errors?.[0]?.code, 'SOURCE_NOT_PERMITTED');
  });

  test('what a document is decides, not what it is called: a copy of the inventory under another name, and the inventory of an environment no program was bound to, are not read by somebody who may not use the environment', async () => {
    const reader = await plainPerson(bed, 'reader-two');
    // An administrator publishes the bytes of the environment's inventory once more under another name: it is the environment's all the same.
    const inventoryBytes = await hub().records.objects.get((await hub().hub.docs.show('member-bed-' + ENVIRONMENT))!.sha256);
    await hub().hub.docs.put(hub().admin.principal, 'synthetic-renamed-inventory', inventoryBytes!, { fileName: 'synthetic-renamed-inventory.json' });
    for (const name of ['synthetic-renamed-inventory', 'member-bed-bed-without-program']) {
      const refused = await searchWith(reader, name);
      assert.equal(refused.out.errors?.[0]?.code, 'SOURCE_NOT_PERMITTED', name + ': ' + JSON.stringify(refused.out.errors ?? refused.out).slice(0, 300));
      assert.match(String(refused.out.errors?.[0]?.message), /只有能用这套环境的账户可以读/, name);
    }
    assert.equal((await searchWith(reader, 'synthetic-open-inventory')).isError, false, 'and a document that is no environment\'s is read as before');
  });

  test('the owner registers his environment again with an updated inventory: it stays his, bound once; when the registration of the name was withdrawn he gets it back only because he may use the executor the Hub made for it', async () => {
    const registry = hub().hub.dispatch!.registry;
    // A second environment with a program of its own, at one more listener of the stand-in: no other executor covers its name.
    const address = await bed.anotherGatewayAddress();
    await registry.add(hub().admin.principal, { ...(await registry.readSource(program))!.source, endpoint: address, target: 'synthetic-program-two' });
    const bound = async () => (await executorsOf(REBOUND_ENVIRONMENT)).filter((entry) => entry.source.precheck_context.bound_program !== undefined);
    const first = await (await door(maker)).call('bed/register', { inventory: inventory(REBOUND_ENVIRONMENT, address) });
    assert.equal(first.isError, false, first.text);
    assert.equal(first.data.on_device_verification.bound, true, first.text);
    const [before, ...others] = await bound();
    assert.ok(before !== undefined && others.length === 0, 'one executor was made for the environment');
    assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, before.id), true, 'and given to its owner');
    // An updated inventory of the same environment (an address of the devices' network reserved) is registered by its owner again.
    const updated = { ...inventory(REBOUND_ENVIRONMENT, address), reserved_ips: ['192.0.2.100'] };
    const again = await (await door(maker)).call('bed/register', { inventory: updated });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.on_device_verification.bound, true, again.text);
    const [after, ...more] = await bound();
    assert.deepEqual(more, [], 'still one executor for the environment');
    assert.equal(after!.id, before.id, 'the executor he was given is the one that follows the updated inventory');
    assert.notEqual(after!.source.manifest_sha256, before.source.manifest_sha256, 'its inventory is the updated one');
    // The administrator withdraws the registration of the name; the executor stays and covers the name. Whoever may not use it is stopped,
    // the owner is not, because he may use it.
    const withdrawn = await bed.world.cli(bed.admin, ['lease', 'unregister', 'bed/' + REBOUND_ENVIRONMENT + '/', '--reason', '合成：管理员撤销这个环境名的登记']);
    assert.equal(withdrawn.code, 0, withdrawn.text);
    assert.deepEqual(await hub().leases.registrations('bed/' + REBOUND_ENVIRONMENT + '/'), [], 'nobody owns the name now');
    await hub().records.authorizations.unassignResource(hub().admin.principal, before.id, maker.user.id);
    const stopped = await (await door(maker)).call('bed/register', { inventory: updated });
    assert.equal(stopped.isError, true, stopped.text);
    assert.match(stopped.text, /是管理员登记的，没有分配给你/, 'not given the executor that covers the name, even its former owner is stopped');
    assert.deepEqual(await hub().leases.registrations('bed/' + REBOUND_ENVIRONMENT + '/'), [], 'and nothing was registered');
    await hub().records.authorizations.assignResource(hub().admin.principal, before.id, maker.user.id);
    const back = await (await door(maker)).call('bed/register', { inventory: updated });
    assert.equal(back.isError, false, back.text);
    assert.deepEqual((await hub().leases.registrations('bed/' + REBOUND_ENVIRONMENT + '/')).map((row) => row.owner), [maker.user.id], 'the name is his again');
    assert.equal((await bound()).length, 1, 'and still one executor');
  });

  // ---------------------------------------------------------------- the member installs the program himself

  /** A self-signed certificate that names 127.0.0.1, as the program an installation starts presents; PEM, key and DER. */
  async function programCertificate(directory: string): Promise<{ cert: string; key: string; der: Buffer }> {
    await writeFile(join(directory, 'cert.conf'), '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=synthetic-program\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\n');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-config', join(directory, 'cert.conf'), '-keyout', join(directory, 'key.pem'), '-out', join(directory, 'cert.pem')], { stdio: 'ignore' });
    const cert = await readFile(join(directory, 'cert.pem'), 'utf8');
    return { cert, key: await readFile(join(directory, 'key.pem'), 'utf8'), der: new X509Certificate(cert).raw };
  }
  const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

  test('where no administrator registered a program but the Hub holds a kit, the member installs one on his jump host and hands in the receipt: the Hub registers the program, binds the environment, and taking it is a booking run', async (t) => {
    const KIT_ENVIRONMENT = 'bed-kit';
    const registry = hub().hub.dispatch!.registry;
    const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-program-kit-'));
    const kits = join(hub().records.dataDir, 'program-kits');
    t.after(async () => {
      await rm(scratch, { recursive: true, force: true });
      // The kit is this scenario's: the Hub of the other scenarios holds none.
      await rm(kits, { recursive: true, force: true });
    });

    // What an administrator does once: places a kit under the data root of the Hub. Its files are what the jump host fetches; its executor is
    // the definition every program installed from it is registered with (here the one of the stand-in the other scenarios use).
    const script = '#!/bin/bash\n# Synthetic: the scenario plays what a jump host does with the files and runs no shell.\nexit 0\n';
    const payload = 'synthetic program files';
    const { id: _id, credential: _credential, endpoint: _endpoint, ca: _ca, ...definition } = (await registry.readSource(program))!.source;
    await mkdir(join(kits, 'synthetic-kit'), { recursive: true });
    await writeFile(join(kits, 'synthetic-kit', 'install.sh'), script);
    await writeFile(join(kits, 'synthetic-kit', 'program.bin'), payload);
    await writeFile(join(kits, 'synthetic-kit', 'kit.json'), JSON.stringify({
      schema: 'program-kit@1',
      id: 'synthetic-kit',
      title: '合成验证程序',
      script: 'install.sh',
      files: [{ name: 'install.sh', sha256: sha256(script), size: Buffer.byteLength(script) }, { name: 'program.bin', sha256: sha256(payload), size: Buffer.byteLength(payload) }],
      executor: definition,
    }));

    // The member registers the environment on a jump host that is this machine, naming an address no program answers to.
    const mine = await door(maker);
    const placeholder = 'https://127.0.0.1:9/mcp';
    const written = { ...inventory(KIT_ENVIRONMENT, placeholder), jump_host: '127.0.0.1' };
    const registered = await mine.call('bed/register', { inventory: written });
    assert.equal(registered.isError, false, registered.text);
    assert.equal(registered.data.on_device_verification.bound, false);
    const command: string = registered.data.on_device_verification.install.command;
    assert.match(command, new RegExp(`^curl -fsS '${hub().url.replaceAll('.', '\\.')}/program-kits/[A-Za-z0-9_-]{43}/bootstrap\\.sh' \\| bash$`), 'the one command: the Hub the member reached, and the code the Hub made for this environment');
    assert.match(registered.text, /bed\/program/);
    assert.ok(registered.text.includes(command));
    assert.equal((await executorsOf(KIT_ENVIRONMENT)).length, 0, 'nothing is registered before the program answers');
    const key = (await hub().records.variables.readSecrets([{ name: 'PROGRAM_KEY_BED_KIT' }]))[0]!.value;

    // The jump host: fetches the script by that address with no token, then each file the script names, and checks each against its digest.
    const script_url = /^curl -fsS '([^']+)' \| bash$/.exec(command)![1]!;
    const base = script_url.slice(0, -'/bootstrap.sh'.length);
    const fetchedScript = await fetch(script_url);
    assert.equal(fetchedScript.status, 200);
    const text = await fetchedScript.text();
    const named = [...text.matchAll(/^fetch '([^']+)' '([0-9a-f]{64})'$/gm)].map((one) => ({ name: one[1]!, sha256: one[2]! }));
    assert.deepEqual(named.map((one) => one.name), ['install.sh', 'program.bin']);
    for (const file of named) {
      const response = await fetch(`${base}/files/${file.name}`);
      assert.equal(response.status, 200, file.name);
      assert.equal(sha256(new Uint8Array(await response.arrayBuffer())), file.sha256, file.name);
    }
    assert.equal((await fetch(`${base}/files/kit.json`)).status, 404, 'the manifest is not among what is served');
    const facts = Object.fromEntries([...text.matchAll(/^export (PROGRAM_[A-Z0-9_]+)='(.*)'$/gm)].map((one) => [one[1]!, one[2]!]));
    assert.deepEqual(Object.keys(facts).sort(), ['PROGRAM_DEVICES', 'PROGRAM_ENVIRONMENT', 'PROGRAM_HOST', 'PROGRAM_KEY_SHA256']);
    assert.equal(facts.PROGRAM_ENVIRONMENT, KIT_ENVIRONMENT);
    assert.equal(facts.PROGRAM_HOST, '127.0.0.1');
    assert.deepEqual((JSON.parse(facts.PROGRAM_DEVICES!) as Array<{ name: string }>).map((device) => device.name), MANIFEST_DOC.beds[0]!.devices.map((device) => device.name));
    assert.equal(facts.PROGRAM_KEY_SHA256, sha256(key), 'the jump host holds the digest of the key');
    assert.ok(!text.includes(key), 'and never the key');

    // What the installation starts: a program that answers to the key whose digest it was given, behind the certificate it made.
    const material = await programCertificate(scratch);
    const called: Array<{ authorization: string | undefined; body: string }> = [];
    const stand = createServer({ key: material.key, cert: material.cert }, (request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const presented = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
        called.push({ authorization: request.headers.authorization, body: Buffer.concat(chunks).toString('utf8') });
        response.writeHead(presented !== undefined && sha256(presented) === facts.PROGRAM_KEY_SHA256 ? 200 : 401, { 'content-type': 'application/json' }).end('{}');
      });
    });
    await new Promise<void>((resolve) => stand.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise<void>((resolve) => { stand.closeAllConnections(); stand.close(() => resolve()); }));
    const endpoint = `https://127.0.0.1:${(stand.address() as AddressInfo).port}/mcp`;

    // The member hands in the last line of the installation.
    const receipt = `RECEIPT ${JSON.stringify({ ok: true, endpoint, certificate_sha256: sha256(material.der) })}`;
    const handed = await mine.call('bed/program', { bed_id: KIT_ENVIRONMENT, receipt });
    assert.equal(handed.isError, false, handed.text);
    assert.equal(handed.data.on_device_verification.bound, true, handed.text);
    assert.match(handed.text, /已由 Hub 核对并登记，环境已绑定它，上机验证可以做了/);
    // The Hub called the program once, with the key it made, and the program knew it.
    assert.equal(called.length, 1);
    assert.equal(called[0]!.authorization, `Bearer ${key}`);
    assert.equal((JSON.parse(called[0]!.body) as { method: string }).method, 'ping');
    // The program is registered as one: disabled, without devices, at that address, trusting that certificate, under the key the Hub made.
    const installed = (await registry.sources(hub().admin.principal)).filter((entry) => entry.source.target === 'program-' + KIT_ENVIRONMENT);
    assert.equal(installed.length, 1);
    assert.deepEqual([installed[0]!.source.enabled, installed[0]!.source.resources], [false, []]);
    assert.equal(installed[0]!.source.endpoint, endpoint);
    assert.deepEqual(new X509Certificate(installed[0]!.source.ca).raw, material.der);
    assert.equal(installed[0]!.source.credential, '${secret:PROGRAM_KEY_BED_KIT}');
    assert.equal(installed[0]!.source.precheck_context.installed_kit, 'synthetic-kit');
    // The environment is bound to it, the executor is his, and nothing of the key is in what the Hub keeps of the executor.
    const [executor, ...others] = await executorsOf(KIT_ENVIRONMENT);
    assert.deepEqual(others, [], 'one executor for the environment');
    assert.equal(executor!.source.enabled, true);
    assert.equal(executor!.source.precheck_context.bound_program, installed[0]!.id);
    assert.equal(executor!.source.endpoint, endpoint);
    assert.deepEqual(executor!.source.resources, MANIFEST_DOC.beds[0]!.devices.map((device) => `bed/${KIT_ENVIRONMENT}/${device.name}`));
    assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, executor!.id), true);
    assert.ok(!JSON.stringify(executor!.source).includes(key));
    // Nobody but the owner hands in a receipt for it.
    const refused = await (await door(colleague)).call('bed/program', { bed_id: KIT_ENVIRONMENT, receipt });
    assert.equal(refused.data.code, 'permission_denied', refused.text);
    assert.equal(called.length, 1, 'the program was not called again');

    // Taking it is what it is for an environment with a program an administrator registered: a booking run of the member.
    const taken = await mine.call('bed/acquire', { bed_id: KIT_ENVIRONMENT });
    assert.equal(taken.isError, false, taken.text);
    const run = await runRecord(String(taken.data.booking_id));
    assert.equal(run.runner, maker.user.id);
    assert.match(run.pack, /^test-bed@/);
    assert.equal((await mine.call('bed/release', { bed_id: KIT_ENVIRONMENT })).isError, false);

    // The environment registered again, with the address he wrote the first time: bound again, no second installation, no second executor.
    const calledBefore = called.length;
    const again = await mine.call('bed/register', { inventory: written });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.on_device_verification.bound, true, again.text);
    assert.equal(again.data.on_device_verification.install, undefined, 'no command: the program is installed');
    assert.deepEqual((await executorsOf(KIT_ENVIRONMENT)).map((entry) => entry.id), [executor!.id]);
    assert.equal(called.length, calledBefore, 'binding again does not call the program');
    assert.ok(called.every((call) => call.authorization === `Bearer ${key}`), 'whatever the Hub sent the program, it sent with the one key it made for it, which the executor takes from the vault');
  });

});
