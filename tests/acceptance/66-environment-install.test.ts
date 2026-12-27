// Scenario 66 (decision 223, the owner's two requirements of 2026-12-04): a build is installed through the Hub on any environment,
// with or without a compile, and an environment whose devices somebody changed by hand is read before it is taken, so that what a
// compile reads of it and what is checked before work is put on its devices is what the devices show. The inputs have the shapes of
// the real use that led to it (a member's own environment, 2026-12-03): its devices ran a build the Hub had no knowledge of, the build
// was changed by hand while the environment was registered with the old one, and a device showed interface addresses its registration
// did not list. What is checked, through the doors a member's Circle has (the component the Hub hosts, the Hub's own tools):
//   - an address that holds two verification programs, one for each workflow, binds the environment to both: it has an executor of
//     each, and what the install workflow is told of a booking of it is its own inventory;
//   - an install run that is locked to no build is put on its devices though they show builds the Hub does not know, and not the same
//     one; the same install locked to a build the devices do not show is not sent (the control);
//   - taking the environment reads its devices once: an address a device shows that its registration lacks is written into its
//     inventory, the build each shows is kept with it, the executors follow, the booking reads that inventory, and the install that
//     follows passes the check of the devices; booked past the component, with nothing read, the same difference stops the install
//     (the control); a second taking that finds nothing changed records nothing;
//   - a recheck with no observation handed in is the Hub's own reading, and says so when nothing was read;
//   - a program that no longer answers is asked once when its environment is taken, not once for the reading and once more for the
//     booking; a second program for the same workflow at the same address cannot be told from the first, and nothing is bound to it.
// Synthetic names, builds and addresses (192.0.2.0/24) only; the devices are a loopback stand-in that answers what a test sets.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createServer } from 'node:net';
import CASE_COMPILE_PACK from '../../packs/workflow/case-compile/pack.json' with { type: 'json' };
import { readRunJobs } from '../../hub/dispatch/api.ts';
import { INDEX } from '../../hub/runs/engine/store.ts';
import type { TestUser } from '../../hub/server/testing-real.ts';
import type { RunRecord } from '../../contracts/src/run.ts';
import type { McpClient } from './support/mcp.ts';
import { hostedMember, openHosted, type HostedDesk } from '../story/support/hosted-component.ts';
import { WHOLE_BED, acquire, declareProgramBed, memberOf, openDeviceWorld, register, startInstall, told, type DeviceWorld, type InstallAttempt, type ProgramBed } from '../story/support/s10-11.ts';

const TARGET = 'Rel_DEMO_9_2_1_8';
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));
/** Whether a text says something about one device in the words of one item: the device and the item in the same piece (a line, or what the Hub joins with "；" or ends with "。"). */
const states = (said: string, device: string, item: RegExp): boolean => said.split(/\n|[.;] /).some((piece) => piece.includes(device) && item.test(piece));
const VERSION = /version/;
const ADDRESS = /interface|address/;
const DUTS = ['story-dut0', 'story-dut1'];

describe('scenario 66: a build is installed on any environment, and an environment changed by hand is read before it is taken (decision 223)', () => {
  let dw: DeviceWorld;
  let member: TestUser;
  let client: McpClient;
  let desk: HostedDesk;

  const hub = () => dw.world.hub;
  const registry = () => hub().hub.dispatch!.registry;
  const executorsOf = async (bed: string) => (await registry().sources(hub().admin.principal)).filter((entry) => entry.source.target === bed && entry.source.resources.length > 0);
  const inventoryOf = async (bed: string): Promise<{ sha256: string; devices: Array<{ name: string; interfaces: string[]; installed?: unknown }> }> => {
    const document = (await hub().hub.docs.show('member-bed-' + bed))!;
    const manifest = JSON.parse(Buffer.from((await hub().records.objects.get(document.sha256))!).toString('utf8')) as { beds: Array<{ devices: Array<{ name: string; interfaces: string[]; installed?: unknown }> }> };
    return { sha256: document.sha256, devices: manifest.beds[0]!.devices };
  };
  const auditOf = async (bed: string): Promise<Array<{ action: string; detail: Record<string, any> }>> =>
    (await hub().records.store.find<{ detail: { audit: { action: string; detail: Record<string, any> } } }>({ kind: 'action', key: 'automation.audit', value: bed, limit: 200 })).items.map((record) => record.body.detail.audit);
  const runRecord = async (run: string): Promise<RunRecord> => (await hub().records.store.find({ key: INDEX.runId, value: run, kind: 'run', limit: 1 })).items[0]!.body as RunRecord;
  const opened = (rig: ProgramBed): number => rig.gateway.calls().filter((name) => name === 'open_slot').length;

  /** An install run that is locked to no build: no product and no build are written, and the inventory is the one the booking names for this workflow. */
  async function installUnlocked(rig: ProgramBed, booking: string, attempt: number): Promise<InstallAttempt> {
    const listed = await client.call('list_task_packs', { booking: { run: booking, workflow: 'bed-install' } });
    assert.equal(listed.isError, false, listed.text);
    const documents = (listed.out as { booking_documents?: Array<{ manifest: string | null }> }).booking_documents ?? [];
    assert.equal(documents.length, 1, 'the booking names one configuration for the install workflow: ' + JSON.stringify(documents));
    assert.match(String(documents[0]!.manifest), new RegExp('^doc:doc:member-bed-' + rig.bed + '@[0-9a-f]{64}$'), 'and its inventory is the environment\'s own');
    const reference = await client.upload(bytes({ schema: 'bed-install@1', build: TARGET, image: 'SYNOS-' + TARGET + '.img', attempt }), 'install.json', 'application/json');
    const answer = await client.call('start_run', {
      pack: 'bed-install',
      predecessor: booking,
      inputs: { inventory: { external: documents[0]!.manifest }, profile: { external: 'doc:doc:' + dw.profile }, request: { reference } },
      parameters: { bed: rig.bed },
    });
    const started = told(answer);
    const run = answer.out.run;
    if (run !== undefined) assert.equal((await runRecord(run.run)).build, undefined, 'the run is locked to no build');
    let startedJobs = false;
    return {
      started,
      run: run?.run ?? null,
      // Hands the one claim in; handing it in again is how he reads what the Hub says of a check of the devices that has ended.
      async submit() {
        if (run === undefined) return started;
        const submitted = told(await client.call('submit_result', {
          run: run.run,
          model: 'synthetic-scripted-model',
          items: run.items.map((item) => ({ item: item.id, handling: 'handled', slots: { reason: [{ text: '合成依据：使用者要装 ' + TARGET, data: { build: TARGET } }] } })),
        }));
        if (submitted.jobs.length > 0) startedJobs = true;
        return submitted;
      },
      async settle() {
        if (run === undefined || !startedJobs) return;
        const deadline = Date.now() + 120_000;
        for (;;) {
          const jobs = await readRunJobs(hub().records, hub().hub.dispatch!, hub().admin.principal, run.run);
          if (jobs.length > 0 && jobs.every((job) => job.ended)) return;
          if (Date.now() > deadline) throw new Error('the jobs of run ' + run.run + ' did not end');
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      },
    };
  }

  before(async () => {
    dw = await openDeviceWorld();
    member = await memberOf(dw, 'synthetic-installer');
    client = await dw.world.mcp(member);
    desk = await openHosted(hub(), hostedMember(member));
  }, { timeout: 300_000 });

  after(async () => {
    await dw?.close();
  });

  test('an address that holds a program for each workflow binds the environment to both, and an install locked to no build is put on devices that show builds the Hub does not know; locked to a build they do not show, it is not sent', { timeout: 240_000 }, async () => {
    const rig = await declareProgramBed(dw, 'twin');
    // The administrator registered the program of the scene for the install workflow; he registers it once more at the same address for
    // the compile workflow: what the same program does for another workflow, proved by another function.
    const install = (await registry().readSource(rig.program))!.source;
    const compile = await registry().add(hub().admin.principal, { ...install, target: 'story-program-twin-compile', proof: { ...install.proof, package: 'case-compile', requirement: 'workbook_verified', slot: 'workbook', warrant_id: 'case-compile.workbook_verified@' + CASE_COMPILE_PACK.version } });
    const registered = await register(dw, member, rig);
    assert.equal(registered.isError, false, registered.said);
    const made = await executorsOf(rig.bed);
    assert.deepEqual(made.map((entry) => entry.source.proof.package).sort(), ['bed-install', 'case-compile'], 'one executor of the environment for each program at the address');
    assert.deepEqual(made.map((entry) => entry.source.precheck_context.bound_program).sort(), [rig.program, compile.id].sort());
    assert.equal(new Set(made.map((entry) => entry.source.manifest_sha256)).size, 1, 'both read the same inventory');
    for (const entry of made) {
      assert.equal(entry.source.enabled, true);
      assert.equal(await hub().records.authorizations.isActive('resource_assign', member.user.id, entry.id), true, 'each is given to the owner of the environment');
    }
    // Registered again, nothing is made twice.
    assert.equal((await register(dw, member, rig)).isError, false);
    assert.deepEqual((await executorsOf(rig.bed)).map((entry) => entry.id).sort(), made.map((entry) => entry.id).sort());

    // The devices show builds the Hub has no knowledge of, and not the same one: a build was changed on them by hand, on one of them only.
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_UNKNOWN_0_0_1', 'story-dut1': 'Rel_UNKNOWN_0_0_2' };
    const opens = opened(rig);
    const taken = await desk.acquire(rig.bed);
    assert.equal(taken.isError, false, taken.said);
    assert.equal(opened(rig) - opens, 1, 'with an executor for each workflow the devices are still read in one session of the program');
    const booking = String(taken.data.booking_id);

    // The control: the install as it had to be started before, locked to a build. The devices do not show that build, nothing is sent,
    // and what the Hub says of the check that has ended names the build each device shows.
    const locked = await startInstall(dw, client, rig, booking);
    assert.notEqual(locked.run, null, locked.started.said);
    await locked.submit();
    await locked.settle();
    const refused = await locked.submit();
    await locked.settle();
    assert.equal(rig.gateway.sent(), 0, 'locked to a build the devices do not show, the install is not sent: ' + refused.said);
    for (const device of DUTS) assert.ok(states(refused.notes, device, VERSION), device + ': it is the build the device shows that stopped the install: ' + refused.said);

    // Locked to no build, nothing is compared before the install: the upgrade case of each device reads its version itself.
    const attempt = await installUnlocked(rig, booking, 2);
    assert.notEqual(attempt.run, null, attempt.started.said);
    const handed = await attempt.submit();
    assert.equal(handed.jobs.length, 1, 'the Hub started the install: ' + handed.said);
    await attempt.settle();
    assert.equal(rig.gateway.sent(), 1, 'the request reached the environment\'s own program once');
    assert.equal((await desk.release(rig.bed)).isError, false);

    // A second program for the same workflow at the same address cannot be told from the first: the next registration says so, and
    // the environment keeps the executors it had.
    await registry().add(hub().admin.principal, { ...install, target: 'story-program-twin-again' });
    const unclear = await register(dw, member, rig);
    assert.equal(unclear.isError, false, unclear.said);
    assert.match(unclear.said, /3 verification programs are registered at \S+, and which one is meant is not clear/);
    assert.deepEqual((await executorsOf(rig.bed)).map((entry) => entry.id).sort(), made.map((entry) => entry.id).sort());
  });

  test('taking a member\'s environment reads its devices once: what they show is written into its inventory, the executors follow, the booking reads it and the install that follows passes the check of the devices; booked past the component the same difference stops the install', { timeout: 240_000 }, async () => {
    const rig = await declareProgramBed(dw, 'read');
    assert.equal((await register(dw, member, rig)).isError, false);
    const before = await inventoryOf(rig.bed);
    assert.deepEqual(before.devices.map((device) => device.interfaces), [['192.0.2.10/26'], ['192.0.2.74/26'], ['192.0.2.130/26']]);
    assert.ok(before.devices.every((device) => device.installed === undefined), 'the inventory document writes no build: the build is what the Hub reads on the device');
    // Since he registered it, the second device got one more address (in a network the environment has) and both another build.
    rig.gateway.behavior.addresses = { 'story-dut1': ['192.0.2.74/26', '192.0.2.75'] };
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_SEEN_1', 'story-dut1': 'Rel_SEEN_1' };

    // The control first, on the booking workflow itself, past the component: nothing is read before, and the install is stopped by the address.
    const direct = await acquire(client, rig.inventory, rig.bed, [...WHOLE_BED]);
    assert.equal(direct.isError, false, direct.said);
    const stopped = await installUnlocked(rig, direct.run!, 3);
    assert.notEqual(stopped.run, null, stopped.started.said);
    await stopped.submit();
    await stopped.settle();
    const why = await stopped.submit();
    await stopped.settle();
    assert.equal(rig.gateway.sent(), 0, 'with the registration as he typed it, the check of the devices stops the install: ' + why.said);
    assert.ok(states(why.notes, 'story-dut1', ADDRESS), 'it is the address the device shows that stopped it: ' + why.said);
    assert.equal(DUTS.some((device) => states(why.notes, device, VERSION)), false, 'a run locked to no build is not stopped by the build a device shows: ' + why.said);
    assert.equal((await client.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:' + rig.inventory.document } }, predecessor: direct.run, parameters: { action: 'release', booking: direct.run } })).isError, false);

    // Through the component the environment is read before it is taken.
    const opens = opened(rig);
    const taken = await desk.acquire(rig.bed);
    assert.equal(taken.isError, false, taken.said);
    assert.equal(opened(rig) - opens, 1, 'the devices were read in one session of the program: the reading is the booking\'s observation too');
    const after = await inventoryOf(rig.bed);
    assert.notEqual(after.sha256, before.sha256);
    assert.deepEqual(after.devices.map((device) => device.interfaces), [['192.0.2.10/26'], ['192.0.2.74/26', '192.0.2.75/26'], ['192.0.2.130/26']], 'the address the device shows is in the inventory, with the prefix length of the network it lies in');
    for (const entry of await executorsOf(rig.bed)) assert.equal(entry.source.manifest_sha256, after.sha256, 'the executor follows the inventory');
    const booking = String(taken.data.booking_id);
    assert.ok((await runRecord(booking)).sources.some((source) => source.external === 'doc:doc:member-bed-' + rig.bed + '@' + after.sha256), 'the booking read the inventory as the devices are');
    const listed = ((await desk.call('bed/list')).data.beds as Array<{ bed_id: string; installed_builds: string[] }>).find((one) => one.bed_id === rig.bed);
    assert.deepEqual(listed?.installed_builds, ['Rel_SEEN_1'], 'the build the devices show is what the environment is listed with');
    const done = (await auditOf(rig.bed)).filter((entry) => entry.action === 'recheck');
    assert.equal(done.length, 1);
    assert.deepEqual((done[0]!.detail.diffs as Array<{ device: string; kind: string }>).map((diff) => [diff.device, diff.kind]).sort(), [['story-dut0', 'build_changed'], ['story-dut1', 'build_changed'], ['story-dut1', 'interfaces_changed']]);
    assert.ok((done[0]!.detail.sources as string[]).length >= 4 && (done[0]!.detail.sources as string[]).every((source) => /^src:[0-9a-f]{64}$/.test(source)), 'the change names the kept echoes of the devices it rests on');

    // The install that follows is checked against that inventory, and sent.
    const attempt = await installUnlocked(rig, booking, 4);
    const handed = await attempt.submit();
    assert.equal(handed.jobs.length, 1, handed.said);
    await attempt.settle();
    assert.equal(rig.gateway.sent(), 1, 'the devices show what the inventory says: the install was sent');
    assert.equal((await desk.release(rig.bed)).isError, false);

    // Taken again with nothing changed: read once more, and nothing is recorded as done to the registration.
    const reads = opened(rig);
    const again = await desk.acquire(rig.bed);
    assert.equal(again.isError, false, again.said);
    assert.equal(opened(rig) - reads, 1, 'the devices were read again, in one session');
    assert.equal((await inventoryOf(rig.bed)).sha256, after.sha256);
    assert.equal((await auditOf(rig.bed)).filter((entry) => entry.action === 'recheck').length, 1);
    assert.equal((await desk.release(rig.bed)).isError, false);
  });

  test('a recheck with no observation handed in is the Hub\'s own reading of the devices; where nothing can be read it says that nothing was compared', { timeout: 120_000 }, async () => {
    const rig = await declareProgramBed(dw, 'recheck');
    assert.equal((await register(dw, member, rig)).isError, false);
    const same = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.equal(same.isError, false, same.said);
    assert.equal(same.data.devices_compared, 3, 'every device the program reads was compared');
    assert.deepEqual(same.data.diffs, []);
    assert.match(same.text, /Its devices and its rules are as registered/);
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_SEEN_2' };
    const changed = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.equal(changed.isError, false, changed.said);
    assert.deepEqual((changed.data.diffs as Array<{ device: string; kind: string }>).map((diff) => [diff.device, diff.kind]), [['story-dut0', 'build_changed']]);
    assert.equal(changed.data.updates_applied, true);
    // A device whose echo holds nothing the probes extract (it is restarting, it shows a prompt) was not read: it is named, nothing of it
    // is compared or written, and the answer does not say that every device agrees.
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_SEEN_2', 'story-dut1': '' };
    rig.gateway.behavior.addresses = { 'story-dut1': [] };
    const partial = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.equal(partial.isError, false, partial.said);
    assert.deepEqual(partial.data.devices_unread, ['story-dut1']);
    assert.equal(partial.data.devices_compared, 2);
    assert.deepEqual(partial.data.diffs, []);
    assert.equal(partial.data.updates_applied, false, 'what was not read changes nothing of the registration');
    assert.match(partial.text, /^2 devices of the environment .* could be read, and what was read is as registered\. story-dut1: it could not be read this time, so this was not checked\.$/);
    assert.doesNotMatch(partial.text, /Its devices and its rules/);
    // One line of a device read and the other not: the device is compared by the line that was read, and the answer says which was not.
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_SEEN_2' };
    const oneLine = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.deepEqual([oneLine.data.devices_unread, oneLine.data.devices_compared, oneLine.data.diffs], [['story-dut1'], 3, []]);
    assert.match(oneLine.text, /^3 devices of the environment .* could be read, and what was read is as registered\. story-dut1: its interface addresses could not be read this time, so this was not checked\.$/);
    // A device shows an address that lies in no network the environment registered: it is not written, and the answer says that
    // instead of saying that the devices agree.
    rig.gateway.behavior.addresses = { 'story-dut0': ['192.0.2.10/26', '198.51.100.9'] };
    const strange = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.equal(strange.isError, false, strange.said);
    assert.deepEqual([strange.data.interfaces_unwritten, strange.data.diffs, strange.data.updates_applied], [['story-dut0'], [], false]);
    assert.match(strange.text, /The registration did not change\. story-dut0: the addresses 198\.51\.100\.9 are in no registered network segment, so they were not written into the registration\.$/);
    assert.doesNotMatch(strange.text, /as registered/);
    // What the Hub read, did not read and did not write is the Hub's to say: a caller's own words for it are not taken.
    rig.gateway.behavior.addresses = {};
    const forged = await desk.call('bed/recheck', { bed_id: rig.bed, probe: { sources: ['src:' + 'f'.repeat(64)], unread: ['made-up'], unwritten: ['made-up'], notes: ['made-up'] } });
    assert.equal(forged.isError, false, forged.said);
    assert.match(forged.text, /Its devices and its rules are as registered/);
    assert.doesNotMatch(JSON.stringify([forged.text, forged.data, await auditOf(rig.bed)]), /made-up|f{64}/);
    // An environment no program is bound to has no device the Hub can read: nothing was compared, and the answer does not say it passed.
    const unbound = await desk.register({ ...{ schema: 'automation-bed-inventory@1', bed_id: 'story-bed-unbound', jump_host: '192.0.2.250', gateway_endpoint: 'http://127.0.0.1:9/mcp', capabilities: { labels: {}, licenses: [] }, reserved_ips: [] }, devices: [{ name: 'story-dut0', role: 'load-balancer', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: true, health: 'unknown' }] } as never);
    assert.equal(unbound.isError, false, unbound.said);
    const unread = await desk.call('bed/recheck', { bed_id: 'story-bed-unbound' });
    assert.equal(unread.isError, false, unread.said);
    assert.equal(unread.data.devices_compared, 0);
    assert.match(unread.text, /No device of the environment .* could be read this time, so nothing was checked/);
    assert.doesNotMatch(unread.text, /as registered/);
  });

  test('a direct booking reads the device after an earlier independent recheck', async () => {
    const rig = await declareProgramBed(dw, 'fresh');
    assert.equal((await register(dw, member, rig)).isError, false);
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_BEFORE', 'story-dut1': 'Rel_BEFORE' };
    const checked = await desk.call('bed/recheck', { bed_id: rig.bed });
    assert.equal(checked.isError, false, checked.said);
    rig.gateway.behavior.version = { 'story-dut0': 'Rel_AFTER', 'story-dut1': 'Rel_AFTER' };
    const direct = await acquire(client, rig.inventory, rig.bed, [...WHOLE_BED]);
    assert.equal(direct.isError, false, direct.said);
    const observations = await hub().records.store.find<{ run: string; detail: { observation: { build: string } } }>({
      kind: 'action', key: 'dispatch.phase', value: 'device_observation', limit: 200,
    });
    const builds = observations.items.filter((row) => row.body.run === direct.run).map((row) => row.body.detail.observation.build);
    assert.ok(builds.includes('Rel_AFTER') && !builds.includes('Rel_BEFORE'), JSON.stringify(builds));
    assert.equal((await desk.release(rig.bed)).isError, false);
  });

  test('a program that no longer answers is asked once when its environment is taken: the reading that got no answer is the booking\'s look at the devices too', { timeout: 120_000 }, async () => {
    const rig = await declareProgramBed(dw, 'silent');
    assert.equal((await register(dw, member, rig)).isError, false);
    // The program stops answering: its address takes every connection, counts it and drops it.
    await rig.close();
    let knocks = 0;
    const deaf = createServer((socket) => { knocks += 1; socket.destroy(); });
    await new Promise<void>((resolve, reject) => { deaf.once('error', reject); deaf.listen(Number(new URL(rig.address).port), '127.0.0.1', resolve); });
    try {
      // What one reading costs when nobody answers.
      const unread = await desk.call('bed/recheck', { bed_id: rig.bed });
      assert.equal(unread.isError, false, unread.said);
      assert.match(unread.text, /No device of the environment .* could be read this time, so nothing was checked/);
      const reading = knocks;
      assert.ok(reading > 0, 'the program was asked');
      // Taking the environment reads it and books it: the booking does not ask the program a second time.
      const taken = await desk.acquire(rig.bed);
      assert.equal(taken.isError, false, taken.said);
      assert.equal(knocks - reading, reading, 'taking it asked the program as often as one reading does');
      assert.equal((await desk.release(rig.bed)).isError, false);
    } finally {
      await new Promise<void>((resolve) => deaf.close(() => resolve()));
    }
  });
});
