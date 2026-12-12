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
//   - the owner unregisters an environment he no longer uses (decision 222): not while it is booked; afterwards it is on no list, its name is
//     nobody's, the executor the Hub made for it is disabled and taken back from whom it was shared with, and a Hub that starts again does
//     not bring it back; an administrator's withdrawal of the registration from the command line takes it off the component's list too;
//   - where no administrator registered a program but the Hub holds an installation kit (decision 214), a member who reached the Hub at an
//     address only this machine answers at, or whose jump host is one, is offered no command and is told so in words (every address of this
//     harness is such an address, so the whole Hub shows what it refuses); the installation itself is driven through the Hub's own functions
//     over its own records, vault and registry with the way the program is reached injected and addresses of the documentation range: the
//     Hub reads the certificate at the jump host's address, calls the program with the key it made, registers it, and the environment is
//     then bound through the Hub's own endpoint, and taking it is a booking run, as for an environment with a program an administrator
//     registered.
// Synthetic names and addresses only; no device is read or written.
import assert from 'node:assert/strict';
import { X509Certificate, createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { BED, COMPILE_SKIP, MANIFEST_DOC, autoids, closeCompileBed, openCompileBed, standardCases, type CompileBed, type TestUser } from '../story/support/compile.ts';
import { compileLikeCircle, plainPerson } from '../story/support/environment-compile.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import { ownBookingText } from '../../packs/system/automation-platform/occupancy-text.ts';
import { createHubAutomationBacking } from '../../packs/system/automation-platform/hub-backing.ts';
import { createAuthority } from '../../hub/platform/tls.ts';
import { newId } from '../../hub/records/api.ts';
import type { ProgramReach } from '../../hub/dispatch/api.ts';
import type { HostedEnvironments } from '../../hub/ports.ts';
import { createHostedEnvironments } from '../../hub/server/assemble/environments.ts';
import { ProgramDownloads } from '../../hub/server/assemble/program-kits.ts';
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
    assert.match(registered.text, /绑定了验证程序，上机验证可以做了/);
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

  // ---------------------------------------------------------------- unregistering (decision 222)

  const madeFor = async (environment: string) => (await executorsOf(environment)).filter((entry) => entry.source.precheck_context.bound_program !== undefined);
  const listedTo = async (who: TestUser): Promise<string[]> => ((await (await door(who)).call('bed/list')).data.beds as Array<{ bed_id: string }>).map((one) => one.bed_id);
  /** The environments the Hub's own listing of a member's capabilities names (what his console page shows). */
  const capabilityEnvironmentsOf = async (who: TestUser): Promise<string[]> =>
    ((await (await bed.connect(who)).call('list_task_packs', { pack_id: 'hub-doc' })).out as unknown as { member_capabilities: { environments: Array<{ name: string }> } }).member_capabilities.environments.map((one) => one.name);

  test('the owner unregisters an environment he no longer uses: not while it is booked, and a colleague it is shared with cannot; then it is on no list, its name is nobody\'s, and the executor the Hub made for it is disabled and taken back from the colleague; a Hub that starts again does not bring it back; he registers the name again and it is bound to that same executor, shared with nobody', async () => {
    const mine = await door(maker);
    const prefix = 'bed/' + REBOUND_ENVIRONMENT + '/';
    const [executor] = await madeFor(REBOUND_ENVIRONMENT);
    assert.ok(executor !== undefined && executor.source.enabled, 'bound by the test before');
    const shared = await mine.call('bed/share', { bed_id: REBOUND_ENVIRONMENT, target_id: colleague.user.name, target_kind: 'user', op: 'grant' });
    assert.equal(shared.isError, false, shared.text);
    assert.ok((await listedTo(colleague)).includes(REBOUND_ENVIRONMENT), 'shared: the colleague sees it');
    assert.ok((await capabilityEnvironmentsOf(maker)).includes(REBOUND_ENVIRONMENT), 'before: his capabilities name it');
    // A third member it was shared with has left since: his account is deleted, and the records take no further decision about him.
    const leaver = await plainPerson(bed, 'leaver');
    assert.equal((await mine.call('bed/share', { bed_id: REBOUND_ENVIRONMENT, target_id: leaver.user.name, target_kind: 'user', op: 'grant' })).isError, false);
    const asked = await bed.world.cli(bed.admin, ['user', 'delete', leaver.user.id, '--json']);
    assert.equal(asked.code, 0, asked.text);
    const deletion = JSON.parse(asked.out[0]!) as { operation_id: string; preview: { state: string; epoch: string } };
    const deleted = await bed.world.cli(bed.admin, ['user', 'delete', leaver.user.id, '--confirm', '--operation-id=' + deletion.operation_id, '--expected-state=' + deletion.preview.state, '--epoch=' + deletion.preview.epoch]);
    assert.equal(deleted.code, 0, deleted.text);
    // Booked: nothing is unregistered, and he is told what to do first.
    assert.equal((await mine.call('bed/acquire', { bed_id: REBOUND_ENVIRONMENT })).isError, false);
    const held = await mine.call('bed/unregister', { bed_id: REBOUND_ENVIRONMENT, reason: '合成：这个环境名不用了' });
    assert.equal(held.isError, true, held.text);
    assert.equal(held.data.code, 'occupied');
    assert.match(held.text, /bed\/release/);
    assert.equal((await mine.call('bed/release', { bed_id: REBOUND_ENVIRONMENT })).isError, false);
    // Shared with him is not his: the colleague cannot unregister it.
    const notHis = await (await door(colleague)).call('bed/unregister', { bed_id: REBOUND_ENVIRONMENT, reason: '合成：不是我的环境' });
    assert.equal(notHis.data.code, 'permission_denied', notHis.text);
    assert.deepEqual((await hub().leases.registrations(prefix)).map((row) => row.owner), [maker.user.id], 'nothing changed so far');
    assert.equal((await madeFor(REBOUND_ENVIRONMENT))[0]!.source.enabled, true);

    const gone = await mine.call('bed/unregister', { bed_id: REBOUND_ENVIRONMENT, reason: '合成：这个环境名不用了' });
    assert.equal(gone.isError, false, gone.text + ' (a share with a member who was deleted since does not stop it)');
    assert.equal(gone.data.unregistered, true);
    assert.match(gone.text, /执行器已停用，分享出去的 1 份使用权已收回/, 'the colleague\'s; the deleted member\'s cannot be taken back and gives nobody anything');
    assert.deepEqual(await hub().leases.registrations(prefix), [], 'the name is nobody\'s');
    const [after, ...more] = await madeFor(REBOUND_ENVIRONMENT);
    assert.deepEqual([after!.id, after!.source.enabled, more.length], [executor.id, false, 0], 'its executor is disabled, not removed');
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor.id), false, 'taken back from whom it was shared with');
    assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, executor.id), true, 'its owner keeps it: the name stays his to register again');
    assert.ok(!(await listedTo(maker)).includes(REBOUND_ENVIRONMENT) && !(await listedTo(colleague)).includes(REBOUND_ENVIRONMENT), 'on nobody\'s list');
    assert.equal((await mine.call('bed/acquire', { bed_id: REBOUND_ENVIRONMENT })).data.code, 'not_found');
    assert.ok(!(await capabilityEnvironmentsOf(maker)).includes(REBOUND_ENVIRONMENT), 'nor among the environments his capabilities name');
    // A Hub that starts again reads its environments from its records: the unregistered one is not among them, a registered one is.
    const loaded = (await createHubAutomationBacking({ records: hub().records, leases: hub().leases }).loadBeds!()).map((one) => one.inventory.bed_id);
    assert.ok(loaded.includes(ENVIRONMENT) && !loaded.includes(REBOUND_ENVIRONMENT), JSON.stringify(loaded));

    // The name stays reserved for him: the colleague, who is not given the executor that still covers it, cannot take it.
    const taken = await (await door(colleague)).call('bed/register', { inventory: inventory(REBOUND_ENVIRONMENT, after!.source.endpoint) });
    assert.equal(taken.isError, true, taken.text);
    assert.match(taken.text, /没有分配给你/);
    assert.deepEqual(await hub().leases.registrations(prefix), [], 'and nothing was registered');

    // The name is his to register again: the same executor follows it, enabled, and the colleague is not given it again.
    const back = await mine.call('bed/register', { inventory: inventory(REBOUND_ENVIRONMENT, after!.source.endpoint) });
    assert.equal(back.isError, false, back.text);
    assert.equal(back.data.on_device_verification.bound, true, back.text);
    const [again, ...extra] = await madeFor(REBOUND_ENVIRONMENT);
    assert.deepEqual([again!.id, again!.source.enabled, extra.length], [executor.id, true, 0]);
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor.id), false);
    assert.ok((await listedTo(maker)).includes(REBOUND_ENVIRONMENT) && !(await listedTo(colleague)).includes(REBOUND_ENVIRONMENT));
  });

  test('an environment nothing was bound to is unregistered as well: its inventory is nobody\'s to read, and its name is free; a name an administrator hands on from the command line does not bring the old inventory back; and a registration an administrator withdraws there leaves the component\'s list too', async () => {
    const mine = await door(maker);
    const name = 'bed-short-lived';
    const prefix = 'bed/' + name + '/';
    const written = inventory(name, 'http://127.0.0.1:9/mcp');
    /** What a Hub that starts now reads back from its records. */
    const readAtStart = async (): Promise<string[]> => (await createHubAutomationBacking({ records: hub().records, leases: hub().leases }).loadBeds!()).map((one) => one.inventory.bed_id);
    assert.equal((await mine.call('bed/register', { inventory: written })).isError, false);
    assert.ok((await listedTo(maker)).includes(name));
    const gone = await mine.call('bed/unregister', { bed_id: name, reason: '合成：登记错了' });
    assert.equal(gone.isError, false, gone.text);
    assert.deepEqual(await hub().leases.registrations(prefix), []);
    assert.ok(!(await listedTo(maker)).includes(name));
    // The inventory the Hub published for it stays published and is nobody's now: a colleague who has the booking workflow cannot read the
    // names and addresses of its devices by naming the document.
    const direct = await (await bed.connect(colleague)).call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:member-bed-' + name } }, parameters: { action: 'acquire', bed: name, need: { devices: [{ type: 'client', count: 1 }] } } });
    assert.equal(direct.isError, true, JSON.stringify(direct.out.errors));
    assert.equal(direct.out.errors?.[0]?.code, 'SOURCE_NOT_PERMITTED');
    // No executor covers the name, so it is free; here an administrator hands the bare name to the colleague from the command line. The
    // unregistration was written down: the old inventory comes back neither now nor when the Hub starts again.
    const handed = await bed.world.cli(bed.admin, ['lease', 'register', prefix, '--owner', colleague.user.name, '--reason', '合成：管理员把这个环境名交给同事']);
    assert.equal(handed.code, 0, handed.text);
    assert.ok(!(await listedTo(colleague)).includes(name));
    assert.ok(!(await readAtStart()).includes(name), 'a name that was registered again by itself brings no inventory back');
    // He registers his environment under it through the component: listed, and read back at a start.
    const theirs = await (await door(colleague)).call('bed/register', { inventory: written });
    assert.equal(theirs.isError, false, theirs.text);
    assert.deepEqual((await hub().leases.registrations(prefix)).map((row) => row.owner), [colleague.user.id]);
    assert.ok((await listedTo(colleague)).includes(name) && (await readAtStart()).includes(name));
    // The administrator's command withdraws the registration: the component reads whether a name is registered from the leases and lists it
    // no more, and neither does a Hub that starts after it.
    const withdrawn = await bed.world.cli(bed.admin, ['lease', 'unregister', prefix, '--reason', '合成：管理员注销这套环境']);
    assert.equal(withdrawn.code, 0, withdrawn.text);
    assert.ok(!(await readAtStart()).includes(name));
    assert.ok(!(await listedTo(colleague)).includes(name));
    assert.equal((await (await door(colleague)).call('bed/acquire', { bed_id: name })).data.code, 'not_found');
  });

  // ---------------------------------------------------------------- the member installs the program himself
  //
  // Where the Hub holds an installation kit (decision 214), a member whose environment has no program is given one command for his jump host. The
  // Hub installs to no address that only this machine answers at, and in this harness every address is one: the Hub is reached at 127.0.0.1, and so
  // is every machine that fetches from it. What the whole Hub can show here is therefore what it refuses, in words; the installation itself is
  // driven through the Hub's own functions over this Hub's own records, vault, documents, leases and executor registry, with the way the program is
  // reached injected and addresses of the documentation range (192.0.2.0/24), and what the Hub then does with the program is checked through its
  // own endpoint.

  const KIT = 'synthetic-kit';
  const kitsDirectory = (): string => join(hub().records.dataDir, 'program-kits');
  /** What an administrator does once: places a kit under the data root of the Hub, with the definition every program installed from it is registered with. */
  async function placeKit(t: TestContext, also?: Array<Record<string, unknown>>, payload = 'synthetic program files'): Promise<string> {
    const registry = hub().hub.dispatch!.registry;
    const script = '#!/bin/bash\n# Synthetic: nothing here is run.\nexit 0\n';
    const { id: _id, credential: _credential, endpoint: _endpoint, ca: _ca, ...definition } = (await registry.readSource(program))!.source;
    await mkdir(join(kitsDirectory(), KIT), { recursive: true });
    await writeFile(join(kitsDirectory(), KIT, 'install.sh'), script);
    await writeFile(join(kitsDirectory(), KIT, 'program.bin'), payload);
    await writeFile(join(kitsDirectory(), KIT, 'kit.json'), JSON.stringify({
      schema: 'program-kit@1',
      id: KIT,
      title: '合成验证程序',
      script: 'install.sh',
      files: [{ name: 'install.sh', sha256: sha256(script), size: Buffer.byteLength(script) }, { name: 'program.bin', sha256: sha256(payload), size: Buffer.byteLength(payload) }],
      executor: definition,
      ...(also === undefined ? {} : { also }),
    }));
    // The kit is this scenario's: the Hub of the other scenarios holds none.
    t.after(() => rm(kitsDirectory(), { recursive: true, force: true }));
    return kitsDirectory();
  }
  const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
  const keyNameOf = (environment: string): string => 'PROGRAM_KEY_' + environment.toUpperCase().replaceAll('-', '_');

  test('where the Hub holds a kit but the member reached it at an address only this machine answers at, or wrote such a jump host, he is told in words that no command can be offered and what an administrator can do; nothing is made, and a receipt for an installation nobody ran is refused as invalid parameters', async (t) => {
    await placeKit(t);
    const registry = hub().hub.dispatch!.registry;
    const mine = await door(maker);
    // The Hub is reached at 127.0.0.1 in this harness: a jump host cannot fetch from that.
    const reachedLocally = await mine.call('bed/register', { inventory: inventory('bed-kit-a', 'https://192.0.2.250:9/mcp') });
    assert.equal(reachedLocally.isError, false, reachedLocally.text);
    assert.equal(reachedLocally.data.on_device_verification.bound, false);
    assert.equal(reachedLocally.data.on_device_verification.install, undefined, 'no command is offered');
    assert.doesNotMatch(reachedLocally.text, /RECEIPT|bed\/program/);
    assert.match(reachedLocally.text, /缺的是这个验证程序的登记，要管理员来做/);
    assert.match(reachedLocally.text, / 成员自己安装现在也做不了：成员的客户端是经本机地址连到 Hub 的，跳板机用这个地址够不到 Hub。请让客户端改用 Hub 在网络上的地址连接后重新登记，或请管理员登记验证程序。$/);
    // A jump host that is this machine.
    const onThisMachine = await mine.call('bed/register', { inventory: { ...inventory('bed-kit-b', 'https://192.0.2.250:9/mcp'), jump_host: '127.0.0.1' } });
    assert.equal(onThisMachine.isError, false, onThisMachine.text);
    assert.equal(onThisMachine.data.on_device_verification.install, undefined);
    assert.match(onThisMachine.text, / 成员自己安装现在也做不了：这套环境登记的跳板机是本机或链路本地地址，Hub 不向这类地址安装和调用验证程序。请把跳板机改成它在网络上的地址后重新登记。$/);
    // Nothing was made for either: no key, no program, no executor.
    for (const environment of ['bed-kit-a', 'bed-kit-b']) {
      assert.equal(await hub().records.vault.secretMetadata(keyNameOf(environment)), null, environment + ': no key was made');
      assert.deepEqual((await registry.sources(hub().admin.principal)).filter((entry) => [environment, 'program-' + environment].includes(entry.source.target)), [], environment + ': no executor was made');
    }
    // The receipt of an installation nobody ran: the Hub has no record of a fetch, and it is the receipt that is wrong.
    const receipt = 'RECEIPT ' + JSON.stringify({ ok: true, endpoint: 'https://192.0.2.250:8443/mcp', certificate_sha256: 'c'.repeat(64) });
    const refused = await mine.call('bed/program', { bed_id: 'bed-kit-a', receipt });
    assert.equal(refused.isError, true, refused.text);
    assert.equal(refused.data.code, 'invalid_parameters');
    assert.match(refused.text, /^参数无效：环境 bed-kit-a 的验证程序没有登记。Hub 没有这套环境近一小时内取过安装脚本的记录/);
    // And a receipt that names this machine is no receipt the Hub calls: the jump host the environment was registered with is another.
    const named = await mine.call('bed/program', { bed_id: 'bed-kit-a', receipt: 'RECEIPT ' + JSON.stringify({ ok: true, endpoint: 'https://127.0.0.1:8443/mcp', certificate_sha256: 'c'.repeat(64) }) });
    assert.equal(named.isError, true, named.text);
    assert.equal(named.data.code, 'invalid_parameters');
    assert.match(named.text, /不在这套环境登记的跳板机上，Hub 不向别的地址发送密钥/);
    assert.equal(await hub().records.vault.secretMetadata(keyNameOf('bed-kit-a')), null, 'still no key');
    // Nobody but the owner hands in a receipt for it.
    const stranger = await (await door(colleague)).call('bed/program', { bed_id: 'bed-kit-a', receipt });
    assert.equal(stranger.data.code, 'permission_denied', stranger.text);
  });

  test('the program installed on the jump host is registered, and the environment is then bound to it, taken and registered again as one with a program an administrator registered: the Hub\'s own functions over its own records, with the way the program is reached injected', async (t) => {
    const KIT_ENVIRONMENT = 'bed-kit';
    const registry = hub().hub.dispatch!.registry;
    const directory = await placeKit(t);
    const mine = await door(maker);
    // The member registers the environment on a jump host of the documentation range, naming an address no program answers to.
    const written = inventory(KIT_ENVIRONMENT, 'https://192.0.2.250:9/mcp');
    const registered = await mine.call('bed/register', { inventory: written });
    assert.equal(registered.isError, false, registered.text);
    assert.equal(registered.data.on_device_verification.bound, false);
    assert.equal((await executorsOf(KIT_ENVIRONMENT)).length, 0, 'nothing is registered before the program answers');
    // He takes it before any program is bound, as a member did on 2026-12-02: the booking is lease rows under a number of its own, which no run has.
    const early = await mine.call('bed/acquire', { bed_id: KIT_ENVIRONMENT });
    assert.equal(early.isError, false, early.text);
    assert.equal((await hub().records.store.find({ key: INDEX.runId, value: String(early.data.booking_id), kind: 'run', limit: 1 })).items.length, 0);
    const fit = async (bookingId: string, eligible: boolean, args: Record<string, unknown> = {}) => {
      const matched = await mine.call('bed/match', args);
      assert.equal(matched.isError, false, matched.text);
      const own = matched.data.own_bookings.find((one: { bed_id: string }) => one.bed_id === KIT_ENVIRONMENT);
      const environment = matched.data.beds.find((one: { bed_id: string }) => one.bed_id === KIT_ENVIRONMENT);
      assert.equal(environment.eligible, true, 'the devices fit regardless of the booking');
      assert.equal(environment.occupancy.booking_id, bookingId);
      assert.deepEqual([own.booking_id, own.eligible], [bookingId, eligible], matched.text);
    };
    await fit(early.data.booking_id, true);
    const cases = { case_requirements: [{ autoid: 'synthetic', devices: { 'load-balancer': 1 } }] };
    await fit(early.data.booking_id, false, cases);
    await fit(early.data.booking_id, false, { need: { cases: cases.case_requirements } });

    // The command and the receipt: the Hub's own functions over this Hub's records, vault, documents, leases and executor registry. The Hub is reached
    // at an address of the documentation range, the program answers behind a certificate of its own, and the jump host is the machine the script was
    // fetched from.
    const downloads = new ProgramDownloads();
    const certificate = new X509Certificate(createAuthority().cert);
    const asked = { certificate: [] as Array<{ host: string; port: number }>, ping: [] as Array<{ endpoint: string; pem: string; key: string }> };
    const reach: ProgramReach = {
      async certificate(host, port) { asked.certificate.push({ host, port }); return certificate.raw; },
      // The program of the installation answers to the key whose digest it was given.
      async ping(endpoint, pem, key) { asked.ping.push({ endpoint, pem, key }); return sha256(key) === downloads.of(KIT_ENVIRONMENT)?.facts.PROGRAM_KEY_SHA256 ? 200 : 401; },
    };
    const installer = createHostedEnvironments({
      records: hub().records,
      docs: hub().hub.docs,
      leases: hub().leases,
      executors: registry,
      programs: { directory, downloads, secrets: hub().records.variables, hasSecret: async (name) => (await hub().records.vault.secretMetadata(name)) !== null, reach },
    }) as HostedEnvironments & Required<Pick<HostedEnvironments, 'prepareProgram' | 'attachProgram'>>;
    const owner = { id: maker.user.id, name: maker.user.name };
    const offered = await installer.prepareProgram({
      owner,
      environment: KIT_ENVIRONMENT,
      host: written.jump_host,
      devices: written.devices.map((device) => ({ name: device.name, type: device.role, addresses: [...device.interfaces], build: ('installed_build' in device ? device.installed_build : null) ?? null })),
      origin: 'http://192.0.2.1:7420',
    });
    assert.ok(offered.ok, JSON.stringify(offered));
    assert.match(offered.command, /^S="\$\(curl -fsSk 'http:\/\/192\.0\.2\.1:7420\/program-kits\/[A-Za-z0-9_-]{43}\/bootstrap\.sh'\)" && /);
    const key = (await hub().records.variables.readSecrets([{ name: keyNameOf(KIT_ENVIRONMENT) }]))[0]!.value;
    const grant = downloads.of(KIT_ENVIRONMENT)!;
    assert.equal(grant.facts.PROGRAM_KEY_SHA256, sha256(key), 'the jump host holds the digest of the key');
    assert.ok(!offered.command.includes(key) && !JSON.stringify(grant.facts).includes(key), 'and never the key');
    grant.fetchedFrom = [written.jump_host];
    const endpoint = 'https://' + written.jump_host + ':8443/mcp';
    const handed = await installer.attachProgram({ owner, environment: KIT_ENVIRONMENT, host: written.jump_host, endpoint, certificateSha256: sha256(certificate.raw) });
    assert.deepEqual(handed, { ok: true, endpoint });
    // The Hub read the certificate at that address, and called the program once, with the key it made, and the program knew it.
    assert.deepEqual(asked.certificate, [{ host: written.jump_host, port: 8443 }]);
    assert.equal(asked.ping.length, 1);
    assert.deepEqual([asked.ping[0]!.endpoint, asked.ping[0]!.key], [endpoint, key]);
    // The program is registered as one: disabled, without devices, at that address, trusting that certificate, under the key the Hub made.
    const installed = (await registry.sources(hub().admin.principal)).filter((entry) => entry.source.target === 'program-' + KIT_ENVIRONMENT);
    assert.equal(installed.length, 1);
    assert.deepEqual([installed[0]!.source.enabled, installed[0]!.source.resources], [false, []]);
    assert.equal(installed[0]!.source.endpoint, endpoint);
    assert.deepEqual(new X509Certificate(installed[0]!.source.ca).raw, certificate.raw);
    assert.equal(installed[0]!.source.credential, '${secret:' + keyNameOf(KIT_ENVIRONMENT) + '}');
    assert.equal(installed[0]!.source.precheck_context.installed_kit, KIT);
    assert.equal((await executorsOf(KIT_ENVIRONMENT)).length, 0, 'it is a program, not yet an environment\'s executor');

    // The member registers the environment again, at the address he wrote the first time: the Hub's own endpoint binds it to the program installed for it.
    const bound = await mine.call('bed/register', { inventory: written });
    assert.equal(bound.isError, false, bound.text);
    assert.equal(bound.data.on_device_verification.bound, true, bound.text);
    assert.equal(bound.data.on_device_verification.install, undefined, 'no command: the program is installed');
    const [executor, ...others] = await executorsOf(KIT_ENVIRONMENT);
    assert.deepEqual(others, [], 'one executor for the environment');
    assert.equal(executor!.source.enabled, true);
    assert.equal(executor!.source.precheck_context.bound_program, installed[0]!.id);
    assert.equal(executor!.source.endpoint, endpoint);
    assert.deepEqual(executor!.source.resources, MANIFEST_DOC.beds[0]!.devices.map((device) => 'bed/' + KIT_ENVIRONMENT + '/' + device.name));
    assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, executor!.id), true, 'the executor is his');
    assert.equal(await hub().records.authorizations.isActive('resource_assign', colleague.user.id, executor!.id), false);
    assert.ok(!JSON.stringify(executor!.source).includes(key), 'nothing of the key is in what the Hub keeps of the executor');
    const record = (await hub().records.authorizations.resourceConfig('executor.' + executor!.id))!;
    assert.equal(record.body.decided_by, hub().admin.user.id, 'the Hub\'s own act: an enabled administrator decided it');
    assert.match(String(record.body.note), new RegExp(maker.user.name));

    // Told by the Hub that the early booking names no run, a model books again. It gets its own booking back, the same number, and with it what
    // the binding answer said of that booking (a compile cannot use it, and how to book again) instead of being sent round in a circle.
    await fit(early.data.booking_id, false);
    await fit(early.data.booking_id, false, cases);
    const other = await (await door(colleague)).call('bed/match', cases);
    assert.ok(!JSON.stringify(other).includes(early.data.booking_id));
    assert.ok(!JSON.stringify(other).includes(KIT_ENVIRONMENT));
    const share = { bed_id: KIT_ENVIRONMENT, target_kind: 'user', target_id: colleague.user.name };
    assert.equal((await mine.call('bed/share', { ...share, op: 'grant' })).isError, false);
    const shared = await (await door(colleague)).call('bed/match', cases);
    assert.equal(shared.isError, false, shared.text);
    assert.equal(shared.data.beds.find((one: { bed_id: string }) => one.bed_id === KIT_ENVIRONMENT).occupancy.held_by_caller, false);
    assert.ok(!JSON.stringify(shared).includes(early.data.booking_id));
    assert.equal((await mine.call('bed/share', { ...share, op: 'revoke' })).isError, false);
    const sameAgain = await mine.call('bed/acquire', { bed_id: KIT_ENVIRONMENT });
    assert.equal(sameAgain.isError, false, sameAgain.text);
    assert.deepEqual([sameAgain.data.already_held, sameAgain.data.booking_id], [true, early.data.booking_id]);
    const said = sameAgain.text.slice(ownBookingText(KIT_ENVIRONMENT, String(early.data.booking_id), String(sameAgain.data.since)).length);
    assert.ok(said.length > 0 && bound.text.includes(said), sameAgain.text);
    assert.equal((await mine.call('bed/release', { bed_id: KIT_ENVIRONMENT })).isError, false);

    // Taking it is what it is for an environment with a program an administrator registered: a booking run of the member.
    const taken = await mine.call('bed/acquire', { bed_id: KIT_ENVIRONMENT });
    assert.equal(taken.isError, false, taken.text);
    const run = await runRecord(String(taken.data.booking_id));
    assert.equal(run.runner, maker.user.id);
    assert.match(run.pack, /^test-bed@/);
    await fit(taken.data.booking_id, true, cases);
    assert.equal((await mine.call('bed/release', { bed_id: KIT_ENVIRONMENT })).isError, false);

    // A workflow can have its leases already while the run is still being written. The earlier acquire belongs to another booking.
    const pending = { user: maker.user.id, run: newId('run') };
    const keys = executor!.source.resources;
    assert.equal((await hub().leases.acquire({ keys, prefix: 'bed/', holder: pending })).ok, true);
    try {
      const unknown = await mine.call('bed/match', cases);
      assert.equal(unknown.data.code, 'temporarily_unavailable');
      assert.equal(unknown.data.own_bookings, undefined);
    } finally {
      assert.equal((await hub().leases.release({ keys, holder: pending })).ok, true);
    }

    // Registered again: bound again, no second installation, no second program, no second executor, and the program was not called again.
    const again = await mine.call('bed/register', { inventory: written });
    assert.equal(again.isError, false, again.text);
    assert.equal(again.data.on_device_verification.bound, true, again.text);
    assert.equal(again.data.on_device_verification.install, undefined);
    assert.deepEqual((await executorsOf(KIT_ENVIRONMENT)).map((entry) => entry.id), [executor!.id]);
    assert.equal((await registry.sources(hub().admin.principal)).filter((entry) => entry.source.target === 'program-' + KIT_ENVIRONMENT).length, 1);
    assert.equal(asked.ping.length, 1, 'binding does not call the program');
  });

  test('a kit that carries a further definition registers a program for each and the environment is bound to both; an environment whose program was installed before the kit carried it gets the further one when it is registered again (decision 223); when a file of the kit is replaced, the Hub says of the programs installed before that they came from other files, and the receipt of a new installation records the present ones', async (t) => {
    const registry = hub().hub.dispatch!.registry;
    const mine = await door(maker);
    // What the same program does for another workflow: the first definition without what belongs to the compile, proved by another function.
    const { id: _id, credential: _credential, endpoint: _endpoint, ca: _ca, input_documents: _documents, bed_state: _state, ...shared } = (await registry.readSource(program))!.source as Record<string, unknown>;
    const further = { ...shared, proof: { ...(shared.proof as Record<string, unknown>), package: 'bed-install', requirement: 'install', slot: 'request', warrant_id: 'bed-install.install@1.0.7' } };
    const certificate = new X509Certificate(createAuthority().cert);
    let pings = 0;
    /** The member registers an environment on a jump host of the documentation range and installs the program of the kit there: what the Hub's own functions do with the receipt. */
    const installOn = async (directory: string, environment: string, host: string, installedBefore = false): Promise<{ written: ReturnType<typeof inventory>; endpoint: string }> => {
      const written = { ...inventory(environment, 'https://' + host + ':9/mcp'), jump_host: host };
      const registered = await mine.call('bed/register', { inventory: written });
      assert.equal(registered.isError, false, registered.text);
      assert.equal(registered.data.on_device_verification.bound, installedBefore);
      const downloads = new ProgramDownloads();
      const reach: ProgramReach = {
        async certificate() { return certificate.raw; },
        async ping(_endpoint, _pem, key) { pings += 1; return sha256(key) === downloads.of(environment)?.facts.PROGRAM_KEY_SHA256 ? 200 : 401; },
      };
      const installer = createHostedEnvironments({
        records: hub().records,
        docs: hub().hub.docs,
        leases: hub().leases,
        executors: registry,
        programs: { directory, downloads, secrets: hub().records.variables, hasSecret: async (name) => (await hub().records.vault.secretMetadata(name)) !== null, reach },
      }) as HostedEnvironments & Required<Pick<HostedEnvironments, 'prepareProgram' | 'attachProgram'>>;
      const owner = { id: maker.user.id, name: maker.user.name };
      const offered = await installer.prepareProgram({ owner, environment, host, devices: written.devices.map((device) => ({ name: device.name, type: device.role, addresses: [...device.interfaces], build: ('installed_build' in device ? device.installed_build : null) ?? null })), origin: 'http://192.0.2.1:7420' });
      assert.ok(offered.ok, JSON.stringify(offered));
      downloads.of(environment)!.fetchedFrom = [host];
      const endpoint = 'https://' + host + ':8443/mcp';
      assert.deepEqual(await installer.attachProgram({ owner, environment, host, endpoint, certificateSha256: sha256(certificate.raw) }), { ok: true, endpoint });
      return { written, endpoint };
    };
    const programsOf = async (environment: string) => (await registry.sources(hub().admin.principal)).filter((entry) => entry.source.target === 'program-' + environment);
    const proved = (entries: Array<{ source: { proof: { package: string } } }>): string[] => entries.map((entry) => entry.source.proof.package).sort();

    // Installed from the kit as it was: one definition, one program, one executor.
    const LATER = 'bed-kit-later';
    const earlier = await installOn(await placeKit(t), LATER, '192.0.2.251');
    assert.deepEqual(proved(await programsOf(LATER)), ['case-compile']);
    const bound = await mine.call('bed/register', { inventory: earlier.written });
    assert.equal(bound.data.on_device_verification.bound, true, bound.text);
    assert.deepEqual(proved(await executorsOf(LATER)), ['case-compile']);
    const called = pings;

    // The administrator's kit now carries the further definition (the same program files). Registered again, the environment has a program
    // and an executor for it too: at the same address, behind the same certificate, under the same key, and the program was not called.
    await placeKit(t, [further]);
    const again = await mine.call('bed/register', { inventory: earlier.written });
    assert.equal(again.data.on_device_verification.bound, true, again.text);
    const programs = await programsOf(LATER);
    assert.deepEqual(proved(programs), ['bed-install', 'case-compile']);
    const [first, second] = [programs.find((entry) => entry.source.proof.package === 'case-compile')!, programs.find((entry) => entry.source.proof.package === 'bed-install')!];
    assert.deepEqual([second.source.enabled, second.source.resources, second.source.endpoint, second.source.ca, second.source.credential, second.source.precheck_context.installed_kit], [false, [], first.source.endpoint, first.source.ca, '${secret:' + keyNameOf(LATER) + '}', KIT]);
    assert.equal(second.source.input_documents, undefined, 'the further program reads no document of the compile');
    const executors = await executorsOf(LATER);
    assert.deepEqual(proved(executors), ['bed-install', 'case-compile']);
    assert.equal(new Set(executors.map((entry) => entry.source.manifest_sha256)).size, 1, 'both read the environment\'s inventory');
    for (const entry of executors) assert.equal(await hub().records.authorizations.isActive('resource_assign', maker.user.id, entry.id), true, 'each is the owner\'s');
    assert.equal(pings, called, 'nothing new was trusted: the program was not called again');
    // And once more: nothing is made twice.
    assert.equal((await mine.call('bed/register', { inventory: earlier.written })).isError, false);
    assert.equal((await programsOf(LATER)).length, 2);
    assert.deepEqual((await executorsOf(LATER)).map((entry) => entry.id).sort(), executors.map((entry) => entry.id).sort());

    // Installed from the kit that carries both: a program for each from the receipt on, and the environment is bound to both.
    const BOTH = 'bed-kit-both';
    const both = await installOn(kitsDirectory(), BOTH, '192.0.2.252');
    assert.deepEqual(proved(await programsOf(BOTH)), ['bed-install', 'case-compile']);
    assert.equal((await mine.call('bed/register', { inventory: both.written })).data.on_device_verification.bound, true);
    assert.deepEqual(proved(await executorsOf(BOTH)), ['bed-install', 'case-compile']);

    // Which files a program was installed from is kept with it. The kit's manifest changed between the two installations (a further
    // definition) and its files did not: the Hub has nothing to say of either program.
    const view = createHostedEnvironments({
      records: hub().records,
      docs: hub().hub.docs,
      leases: hub().leases,
      executors: registry,
      programs: { directory: kitsDirectory(), downloads: new ProgramDownloads(), secrets: hub().records.variables, hasSecret: async (name) => (await hub().records.vault.secretMetadata(name)) !== null },
    });
    const standing = async (environment: string, endpoint: string): Promise<string | undefined> => {
      const answer = await view.program({ endpoint, environment });
      assert.ok(answer.ok, JSON.stringify(answer));
      return answer.program.reinstall;
    };
    const filesOf = async (environment: string): Promise<unknown[]> => (await programsOf(environment)).map((entry) => entry.source.precheck_context.installed_kit_files);
    const held = (await filesOf(LATER))[0];
    assert.match(String(held), /^[0-9a-f]{64}$/);
    assert.deepEqual([...await filesOf(LATER), ...await filesOf(BOTH)], [held, held, held, held]);
    assert.deepEqual([await standing(LATER, earlier.endpoint), await standing(BOTH, both.endpoint)], [undefined, undefined]);
    // The administrator replaces a file of the kit under the same id (a corrected program). Both programs were installed from other files.
    await placeKit(t, [further], 'synthetic program files, corrected');
    assert.deepEqual([await standing(LATER, earlier.endpoint), await standing(BOTH, both.endpoint)], ['another', 'another']);
    // One member installs again: the receipt puts the present files on record with the same programs and executors, and the Hub has
    // nothing more to say of that environment; the other still runs what it was installed from.
    const programsBefore = (await programsOf(LATER)).map((entry) => entry.id).sort();
    const executorsBefore = (await executorsOf(LATER)).map((entry) => entry.id).sort();
    await installOn(kitsDirectory(), LATER, '192.0.2.251', true);
    assert.deepEqual((await programsOf(LATER)).map((entry) => entry.id).sort(), programsBefore);
    assert.deepEqual((await executorsOf(LATER)).map((entry) => entry.id).sort(), executorsBefore);
    const present = (await filesOf(LATER))[0];
    assert.notEqual(present, held);
    assert.deepEqual(await filesOf(LATER), [present, present]);
    assert.deepEqual([await standing(LATER, earlier.endpoint), await standing(BOTH, both.endpoint)], [undefined, 'another']);
    // A program registered before the Hub kept the files (every one installed before this change): the Hub says that it does not know.
    for (const entry of await programsOf(BOTH)) {
      const { id: _id, ...definition } = entry.source as Record<string, unknown>;
      const { installed_kit_files: _files, ...context } = definition.precheck_context as Record<string, unknown>;
      await registry.update(hub().admin.principal, entry.id, { ...definition, precheck_context: context }, '合成：登记时还没有记下安装包的文件');
    }
    assert.equal(await standing(BOTH, both.endpoint), 'unrecorded');
  });

});
