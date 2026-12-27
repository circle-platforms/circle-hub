// What a member decides is decided on what he was shown (story steps 09, 11, 14 and 15): the forced release of an environment somebody
// holds, and the install of a build on its devices. A confirmation counts only for what this same member was told for this environment
// and this action; a call that brings it without that is answered with the disclosure and changes nothing. A member who may not use an
// environment is told whose it is and who holds it, and nothing more. Everything is synthetic: names are invented and addresses are from
// 192.0.2.0/24.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { InMemoryVersionRepository, connectVersionServerMcpClient, makeSyntheticVersionBuild, startVersionServerHttp, type UpgradeExecutorHooks } from '../version-server/api.ts';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, AutomationPlatformBacking, CallerIdentity } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: [], is_admin: false };
const HOLDER: CallerIdentity = { user_id: 'usr_holder', display_name: '成员乙', teams: [], is_admin: false };
const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '成员丙', teams: [], is_admin: false };
const OUTSIDER: CallerIdentity = { user_id: 'usr_outsider', display_name: '成员丁', teams: [], is_admin: false };

const OLD = 'Rel_SYN_1';
const NEW = 'Rel_SYN_2';
const OTHER = 'Rel_SYN_3';
const SECONDS: Record<string, number> = { [OLD]: 60, [NEW]: 150, [OTHER]: 90 };

function inventory(bed: string, duts = ['dut0', 'dut1']): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bed,
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [
      ...duts.map((name, at) => ({ name, role: 'dut', model: 'M-1', management_ip: '192.0.2.' + String(20 + at), interfaces: ['192.0.2.' + String(20 + at) + '/26'], installed_build: OLD, dispatch_target: true, health: 'healthy' as const })),
      { name: 'client0', role: 'client', management_ip: '192.0.2.10', interfaces: ['192.0.2.10/26'], dispatch_target: false, health: 'healthy' as const },
    ],
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
}

/** A store with a clock the test moves, and an environment its owner shared with the holder, the colleague and nobody else. */
function scene(options: { backing?: AutomationPlatformBacking } = {}) {
  let now = Date.parse('2026-11-29T08:00:00.000Z');
  const store = new AutomationPlatformStore({ now: () => new Date(now), ...(options.backing === undefined ? {} : { backing: options.backing }) });
  assert.equal(store.register(OWNER, { inventory: inventory('bed-a') }).ok, true);
  for (const member of [HOLDER, COLLEAGUE]) assert.equal(store.share(OWNER, { bed_id: 'bed-a', target_kind: 'user', target_id: member.user_id, op: 'grant' }).ok, true);
  return { store, advance: (seconds: number) => void (now += seconds * 1000) };
}

const holderOf = (store: AutomationPlatformStore): string | null => store.getRaw('bed-a')?.occupancy?.holder_display ?? null;

describe('a forced release is taken on what the member was shown', () => {
  test('a call that brings the confirmation first answers with who holds it and for how long, and releases nothing; after that answer his confirmation releases it', async () => {
    const { store, advance } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    advance(3 * 3600 + 20 * 60);
    const early = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '占着不放，同事要用', confirmed: true });
    assert.equal(early.ok, false);
    assert.equal(early.ok ? '' : early.code, 'invalid_parameters');
    assert.match(early.text, /成员乙/, 'the holder is named');
    // Since when is written as people read it: the local time to the minute, and not the instant in UTC with milliseconds.
    const at = new Date('2026-11-29T08:00:00.000Z'), two = (value: number): string => String(value).padStart(2, '0');
    assert.ok(early.text.includes(`since ${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`), early.text);
    assert.doesNotMatch(early.text, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'no instant in UTC');
    assert.match(early.text, /12000 seconds/, 'for how long');
    assert.match(early.text, /the user was not told yet .* Nothing was released/);
    assert.equal(early.ok ? undefined : early.data?.confirmation_required, true);
    assert.equal(holderOf(store), '成员乙', 'nothing was released');
    const done = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '占着不放，同事要用', confirmed: true });
    assert.equal(done.ok, true, done.text);
    assert.equal(holderOf(store), null);
  });

  test('the unconfirmed call is the disclosure too, and what it shows is spent by the release: the next booking needs a new disclosure', async () => {
    const { store } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const shown = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' });
    assert.equal(shown.ok, false);
    assert.match(shown.text, /成员乙.*not confirmed yet, and nothing was released/);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true })).ok, true);
    // The holder takes it again: another booking, which nobody has shown to the colleague.
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const again = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true });
    assert.equal(again.ok, false);
    assert.equal(holderOf(store), '成员乙');
  });

  test('what one member was shown never counts for another: the owner who saw it does not release for the colleague who did not, nor the other way round', async () => {
    const { store } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.forceReleaseAsync(OWNER, { bed_id: 'bed-a', reason: '主人要用' })).ok, false, 'the owner is shown');
    const colleague = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true });
    assert.equal(colleague.ok, false);
    assert.match(colleague.text, /the user was not told yet/);
    assert.equal(holderOf(store), '成员乙');
    assert.equal((await store.forceReleaseAsync(OWNER, { bed_id: 'bed-a', reason: '主人要用', confirmed: true })).ok, true, 'what the owner was shown is his');
  });

  test('what he was shown is the booking: when the holder let go and somebody else took it, his confirmation does not release the new booking, and the answer says it changed', async () => {
    const { store } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' })).ok, false);
    assert.equal((await store.releaseAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.acquireAsync(OWNER, { bed_id: 'bed-a' })).ok, true);
    const changed = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true });
    assert.equal(changed.ok, false);
    assert.match(changed.text, /The user confirmed for an earlier booking, and another one holds the environment now/);
    assert.match(changed.text, /成员甲/, 'the new holder is named');
    assert.equal(holderOf(store), '成员甲');
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true })).ok, true, 'after the new answer his confirmation counts');
  });

  test('a job that still runs on the devices is told at once: there is nothing to decide, so he is not asked, and what he was shown before still stands afterwards', async () => {
    const { store } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const bed = store.getRaw('bed-a')!;
    bed.active_remote_jobs = ['job_synthetic_one'];
    store.seed(bed);
    const refused = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' });
    assert.equal(refused.ok, false);
    assert.equal(refused.ok ? '' : refused.code, 'occupied');
    assert.match(refused.text, /job_synthetic_one/);
    assert.equal(refused.ok ? undefined : refused.data?.confirmation_required, undefined);
    bed.active_remote_jobs = [];
    store.seed(bed);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' })).ok, false, 'shown now');
    bed.active_remote_jobs = ['job_synthetic_two'];
    store.seed(bed);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true })).ok, false, 'refused for the job');
    bed.active_remote_jobs = [];
    store.seed(bed);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true })).ok, true, 'the refusal for the job did not use up what he was shown');
  });

  test('when the Hub\'s own release is refused and the change is taken back, what he was shown is kept: he is not asked again', async () => {
    let refuse = true;
    const { store } = scene({
      backing: {
        onForceRelease: async () => (refuse ? { ok: false, code: 'occupied', message: 'Occupied: synthetic: taken this very moment.' } : { ok: true }),
      },
    });
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' })).ok, false);
    const refused = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true });
    assert.equal(refused.ok, false);
    assert.match(refused.text, /taken this very moment/);
    assert.equal(holderOf(store), '成员乙', 'the change was taken back');
    refuse = false;
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true })).ok, true);
    assert.equal(holderOf(store), null);
  });

  test('a member who may not use the environment is refused whatever he confirms, and told whose it is and who holds it, not since when or for how long', async () => {
    const { store, advance } = scene();
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    advance(5400);
    for (const confirmed of [false, true]) {
      const refused = await store.forceReleaseAsync(OUTSIDER, { bed_id: 'bed-a', reason: '占着不放，我要用', confirmed });
      assert.equal(refused.ok, false);
      assert.equal(refused.ok ? '' : refused.code, 'permission_denied');
      assert.match(refused.text, /owner “成员甲”, held by “成员乙”/);
      assert.doesNotMatch(refused.text, / since | seconds|2026-11-29/);
      assert.equal(refused.ok ? undefined : refused.data?.occupancy, undefined);
    }
    assert.equal(holderOf(store), '成员乙');
    const booking = await store.acquireAsync(OUTSIDER, { bed_id: 'bed-a' });
    assert.equal(booking.ok, false);
    assert.equal(booking.ok ? '' : booking.code, 'permission_denied');
    assert.match(booking.text, /owner “成员甲”, held by “成员乙”/);
    assert.doesNotMatch(booking.text, / since | seconds|2026-11-29/);
    // Nobody holds it: that is what he is told.
    assert.equal((await store.releaseAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const free = await store.acquireAsync(OUTSIDER, { bed_id: 'bed-a' });
    assert.match(free.text, /owner “成员甲”, held by nobody/);
  });

  test('the tool leaves the call that only shows unasked and marks the argument that carries his decision; it is still marked as one that takes something away', () => {
    const tool = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === 'bed/force_release')!;
    const meta = tool._meta as Record<string, unknown>;
    // The first call only reads who holds the environment: a client that asked the person at every call asked him twice for one decision.
    assert.equal(meta['circle/requiresUserInteraction'], undefined, 'not put to the person at every call');
    assert.deepEqual(meta['circle/confirmationArguments'], ['confirmed'], 'the confirmation is his');
    assert.equal(tool.annotations.destructiveHint, true);
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.match(tool.description, /counts only for what this same member was shown/);
    const clean = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === 'bed/clean')!;
    const cleanMeta = clean._meta as Record<string, unknown>;
    assert.equal(cleanMeta['circle/requiresUserInteraction'], undefined);
    assert.deepEqual(cleanMeta['circle/confirmationArguments'], ['confirmed', 'residual_cleanup_confirmed']);
    assert.equal(clean.annotations.destructiveHint, true);
  });
});

// ---------------------------------------------------------------------------------------------------------------- the install

/** The devices behind the install hooks: what each step was asked of, and which step of which device fails. */
function devices() {
  const steps: string[] = [];
  const failing = new Map<string, string>();
  const step = async (name: string, device: string) => {
    steps.push(name + ':' + device);
    return failing.get(device) === name ? { ok: false, log_excerpt: '合成：设备出错' } : { ok: true };
  };
  const hooks: UpgradeExecutorHooks = {
    transferToBed: ({ device }) => step('transfer_to_bed', device),
    preFlashBackup: ({ device }) => step('pre_flash_backup', device),
    applyImage: ({ device }) => step('apply_image', device),
    rebootAndProbeVersion: async ({ device, targetBuild }) => {
      steps.push('reboot_and_probe_version:' + device);
      return failing.get(device) === 'reboot_and_probe_version' ? { ok: false, observed_build: OLD } : { ok: true, observed_build: targetBuild };
    },
  };
  return { hooks, steps, failAt: (device: string, name: string) => void failing.set(device, name) };
}

async function withInstallScene(run: (kit: Awaited<ReturnType<typeof installScene>>) => Promise<void>) {
  const kit = await installScene();
  try {
    await run(kit);
  } finally {
    await kit.close();
  }
}

async function installScene() {
  const repository = new InMemoryVersionRepository(
    [OLD, NEW, OTHER].map((build, at) => makeSyntheticVersionBuild({ product: 'SYNTH', version_line: '1.0', build, version: '1.0.' + String(at + 1), estimated_install_seconds: SECONDS[build]!, payloadText: 'synthetic image of ' + build })),
  );
  const server = await startVersionServerHttp({ repository, token: 'synthetic-version-token' });
  const client = await connectVersionServerMcpClient({ mcpUrl: server.mcpUrl, token: 'synthetic-version-token' });
  const fleet = devices();
  const base = scene();
  const upgrade = (as: CallerIdentity, build: string, given: { confirmed?: boolean; plan?: string; switching?: boolean; bed?: string } = {}) =>
    base.store.upgrade(as, {
      bed_id: given.bed ?? 'bed-a',
      target_build: build,
      ...(given.confirmed === undefined ? {} : { confirmed: given.confirmed }),
      ...(given.plan === undefined ? {} : { plan: given.plan }),
      ...(given.switching === true ? { multi_version_switch: true } : {}),
      versionClient: client,
      executor: fleet.hooks,
    });
  const acquire = (as: CallerIdentity) => base.store.acquireAsync(as, { bed_id: 'bed-a' });
  const release = (as: CallerIdentity) => base.store.releaseAsync(as, { bed_id: 'bed-a' });
  return { ...base, fleet, upgrade, acquire, release, close: async () => { await client.close(); await server.close(); } };
}

const buildsOf = (store: AutomationPlatformStore): string[] => store.getRaw('bed-a')!.inventory.devices.filter((d) => d.dispatch_target).map((d) => d.installed_build ?? '');

describe('an install is taken on what the member was told', () => {
  test('the first call says how long it takes and which devices it changes, and touches nothing; his confirmation after that installs', async () => {
    await withInstallScene(async (kit) => {
      const told = await kit.upgrade(OWNER, NEW);
      assert.equal(told.ok, true);
      assert.match(told.text, /300 seconds/, 'two devices at 150 seconds');
      assert.match(told.text, /dut0 \(now Rel_SYN_1\), dut1 \(now Rel_SYN_1\)/);
      assert.match(told.text, /After it they have Rel_SYN_2\. No other device is touched/);
      assert.equal(told.ok ? told.data.confirmation_required : undefined, true);
      assert.deepEqual(kit.fleet.steps, []);
      const done = await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.equal(done.ok, true, done.text);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
      assert.equal(kit.fleet.steps.length, 8);
    });
  });

  test('a call that brings the confirmation first is answered with how long it takes and installs nothing, and says so', async () => {
    await withInstallScene(async (kit) => {
      const early = await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.equal(early.ok, true, 'a request for the decision is not a failure');
      assert.match(early.text, /^The call says that the user confirmed, and the user was not told yet .* nothing was installed\./);
      assert.match(early.text, /300 seconds/);
      assert.equal(early.ok ? early.data.confirmation_required : undefined, true);
      assert.deepEqual(kit.fleet.steps, []);
      assert.deepEqual(buildsOf(kit.store), [OLD, OLD]);
      assert.equal((await kit.upgrade(OWNER, NEW, { confirmed: true })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW], 'after that answer his confirmation counts');
    });
  });

  test('what he was told is this install: another build, another set of devices or another member is not covered, and the answer says the plan changed', async () => {
    await withInstallScene(async (kit) => {
      assert.equal((await kit.upgrade(OWNER, NEW)).ok, true);
      const other = await kit.upgrade(OWNER, OTHER, { confirmed: true });
      assert.match(other.text, /^The user confirmed for an earlier install, and this one is another, so nothing was installed\./, 'told about one build, asked to install another');
      assert.match(other.text, /180 seconds/, 'and told about the one he asks for');
      assert.deepEqual(kit.fleet.steps, []);
      assert.equal((await kit.upgrade(COLLEAGUE, NEW, { confirmed: true })).ok, true);
      assert.deepEqual(kit.fleet.steps, [], 'what the owner was told is not what the colleague may install on');
      // The member was told about NEW; the devices change before he confirms: what he was told no longer is what would happen.
      const bed = kit.store.getRaw('bed-a')!;
      bed.inventory.devices[0]!.installed_build = OTHER;
      kit.store.seed(bed);
      const changed = await kit.upgrade(COLLEAGUE, NEW, { confirmed: true });
      assert.match(changed.text, /^The user confirmed for an earlier install, and this one is another, so nothing was installed\./);
      assert.deepEqual(kit.fleet.steps, []);
      assert.equal((await kit.upgrade(COLLEAGUE, NEW, { confirmed: true })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
    });
  });

  test('an install that is not his to decide goes ahead on the plan the first answer named, with no confirmation claimed for him', async () => {
    await withInstallScene(async (kit) => {
      const told = await kit.upgrade(OWNER, NEW);
      const plan = told.ok ? told.data.plan : undefined;
      assert.match(String(plan), /^[0-9a-f]{16}$/, 'the first answer names the plan');
      assert.match(told.text, /300 seconds/);
      assert.equal(told.text.includes('This install needs no confirmation: tell the user how long it takes, then call again with plan="' + String(plan) + '".'), true, told.text);
      assert.deepEqual(kit.fleet.steps, [], 'telling touches nothing');
      const done = await kit.upgrade(OWNER, NEW, { plan: plan! });
      assert.equal(done.ok, true, done.text);
      assert.equal(done.ok ? done.data.confirmation_required : true, undefined);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
      assert.equal(kit.fleet.steps.length, 8);
    });
  });

  test('a plan is good for the member, the environment and the install it was named for, and only after he was told', async () => {
    await withInstallScene(async (kit) => {
      // A plan nobody was told: the answer is the disclosure, and it says why nothing was installed.
      const early = await kit.upgrade(OWNER, NEW, { plan: '0'.repeat(16) });
      assert.match(early.text, /^The call brings a plan, and the user was not told yet .* nothing was installed\./);
      assert.deepEqual(kit.fleet.steps, []);
      const plan = early.ok ? early.data.plan! : '';
      // The owner's plan is not the colleague's: he was told nothing, and a plan names its member.
      const others = await kit.upgrade(COLLEAGUE, NEW, { plan });
      assert.match(others.text, /^The call brings a plan, and the user was not told yet/);
      assert.notEqual(others.ok ? others.data.plan : plan, plan, 'the colleague is named a plan of his own');
      assert.deepEqual(kit.fleet.steps, []);
      // Told about one build, the plan does not install another.
      const other = await kit.upgrade(OWNER, OTHER, { plan });
      assert.match(other.text, /^The plan of the call is not the one of this install, so nothing was installed\./);
      assert.match(other.text, /180 seconds/);
      assert.deepEqual(kit.fleet.steps, []);
      // A plan that is not the one named does not install either, though he was told about this install.
      assert.equal((await kit.upgrade(OWNER, NEW)).ok, true);
      const wrong = await kit.upgrade(OWNER, NEW, { plan: 'f'.repeat(16) });
      assert.match(wrong.text, /^The plan of the call is not the one of this install, so nothing was installed\./);
      assert.deepEqual(kit.fleet.steps, []);
      assert.equal((await kit.upgrade(OWNER, NEW, { plan })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
      // It is spent by the install: the same plan again installs nothing more.
      const after = kit.fleet.steps.length;
      await kit.upgrade(OWNER, NEW, { plan });
      assert.equal(kit.fleet.steps.length, after);
    });
  });

  test('switching versions is his to decide: a plan alone does not install, and no plan is named; his confirmation after he was told does', async () => {
    await withInstallScene(async (kit) => {
      const told = await kit.upgrade(OWNER, NEW, { switching: true });
      assert.match(told.text, /The user decides on a change between versions: tell the user this and ask whether to install\. When the user confirms, call again with confirmed=true\./);
      assert.equal(told.ok ? 'plan' in told.data : true, false, 'no plan is named for an install he decides');
      // The plan a call that is not a switch would be named does not carry a switch.
      const plain = await kit.upgrade(OWNER, NEW);
      const plan = plain.ok ? plain.data.plan! : '';
      const only = await kit.upgrade(OWNER, NEW, { switching: true, plan });
      assert.match(only.text, /^A change between versions needs the confirmation of the user\. The plan alone is not enough, so nothing was installed\./);
      assert.deepEqual(kit.fleet.steps, []);
      assert.equal((await kit.upgrade(OWNER, NEW, { switching: true, confirmed: true })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
    });
  });

  test('a second build on an environment that was just put on another one is a switch, whatever the call declares: the plan does not install it, his confirmation does', async () => {
    await withInstallScene(async (kit) => {
      assert.equal((await kit.acquire(OWNER)).ok, true);
      const first = await kit.upgrade(OWNER, NEW);
      assert.equal((await kit.upgrade(OWNER, NEW, { plan: first.ok ? first.data.plan! : '' })).ok, true, 'the build that is to be tested is put on by itself');
      const after = kit.fleet.steps.length;
      // Back to the other build, and the call does not say it is a switch.
      const told = await kit.upgrade(OWNER, OLD);
      assert.match(told.text, /120 seconds/);
      assert.match(told.text, /The user decides on a change between versions/);
      assert.equal(told.ok ? 'plan' in told.data : true, false);
      const only = await kit.upgrade(OWNER, OLD, { plan: first.ok ? first.data.plan! : '' });
      assert.match(only.text, /^A change between versions needs the confirmation of the user\. The plan alone is not enough, so nothing was installed\./);
      assert.equal(kit.fleet.steps.length, after, 'nothing was installed');
      assert.equal((await kit.upgrade(OWNER, OLD, { confirmed: true })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [OLD, OLD]);
      // He lets the environment go and takes it again: the first install of the new booking is not a switch.
      assert.equal((await kit.release(OWNER)).ok, true);
      assert.equal((await kit.acquire(OWNER)).ok, true);
      const fresh = await kit.upgrade(OWNER, NEW);
      assert.match(fresh.text, /This install needs no confirmation/);
      assert.equal((await kit.upgrade(OWNER, NEW, { plan: fresh.ok ? fresh.data.plan! : '' })).ok, true);
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
    });
  });

  test('his confirmation is spent by the install: the next one is a new decision, and a second confirmation does not install again', async () => {
    await withInstallScene(async (kit) => {
      assert.equal((await kit.upgrade(OWNER, NEW)).ok, true);
      assert.equal((await kit.upgrade(OWNER, NEW, { confirmed: true })).ok, true);
      const after = kit.fleet.steps.length;
      const twice = await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.equal(kit.fleet.steps.length, after, 'nothing is installed again');
      assert.equal(twice.ok, true);
      // Switching back is told first, with the time of that build, and installs only after that.
      const back = await kit.upgrade(OWNER, OLD, { switching: true, confirmed: true });
      assert.match(back.text, /so nothing was installed\./);
      assert.match(back.text, /120 seconds/);
      assert.match(back.text, /The user decides on a change between versions/);
      assert.equal(kit.fleet.steps.length, after);
    });
  });

  test('a second call that arrives while the install runs is not let through on the same confirmation', async () => {
    await withInstallScene(async (kit) => {
      assert.equal((await kit.upgrade(OWNER, NEW)).ok, true);
      const [first, second] = await Promise.all([kit.upgrade(OWNER, NEW, { confirmed: true }), kit.upgrade(OWNER, NEW, { confirmed: true })]);
      assert.match(first.text, /has the build Rel_SYN_2 now/);
      assert.match(second.text, /so nothing was installed\./);
      assert.equal(kit.fleet.steps.length, 8, 'the two devices were installed once');
      assert.deepEqual(buildsOf(kit.store), [NEW, NEW]);
    });
  });

  test('telling him is not a thing that was done: the disclosures are not in what was done; the install is, once', async () => {
    await withInstallScene(async (kit) => {
      await kit.upgrade(OWNER, NEW);
      await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.deepEqual(kit.store.auditLog.filter((entry) => entry.action === 'upgrade').map((entry) => [entry.actor_id, entry.detail.status]), [[OWNER.user_id, 'succeeded']]);
    });
  });

  test('a member who may not use the environment, or whom somebody else\'s booking keeps out, installs nothing', async () => {
    await withInstallScene(async (kit) => {
      assert.equal((await kit.upgrade(OUTSIDER, NEW)).ok, false);
      assert.equal((await kit.upgrade(OUTSIDER, NEW, { confirmed: true })).ok, false);
      assert.equal((await kit.store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
      const held = await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.equal(held.ok, false);
      assert.equal(held.ok ? '' : held.code, 'occupied');
      assert.deepEqual(kit.fleet.steps, []);
    });
  });

  test('a failed install says at which step of which device it stopped, what state the devices are in and whom to turn to: the owner of the environment, or an administrator', async () => {
    await withInstallScene(async (kit) => {
      kit.fleet.failAt('dut1', 'apply_image');
      await kit.upgrade(HOLDER, NEW);
      const failed = await kit.upgrade(HOLDER, NEW, { confirmed: true });
      assert.equal(failed.ok, false);
      assert.equal(failed.ok ? '' : failed.code, 'temporarily_unavailable');
      assert.match(failed.text, /The install failed on dut1 at the step apply_image\. It stopped there, and no further device was touched/);
      assert.match(failed.text, /went back to its former build was not observed/, 'what is known of the state of the failed device');
      assert.match(failed.text, /1 device before it has Rel_SYN_2 already, and the registration does not say so yet/);
      assert.doesNotMatch(failed.text, / after it (was|were) not touched/, 'there is no device after it');
      assert.match(failed.text, /A person has to restore the device\. Next: Ask the owner of the environment “成员甲” or an administrator/);
      assert.deepEqual(buildsOf(kit.store), [OLD, OLD], 'what did not complete is not registered');
      assert.deepEqual(kit.fleet.steps.filter((s) => s.endsWith(':dut1')), ['transfer_to_bed:dut1', 'pre_flash_backup:dut1', 'apply_image:dut1'], 'nothing after the failed step');
    });
  });

  test('a failure on the first device names the devices after it as untouched; a failure at the version server touched no device and turns to the administrator', async () => {
    await withInstallScene(async (kit) => {
      kit.fleet.failAt('dut0', 'transfer_to_bed');
      await kit.upgrade(OWNER, NEW);
      const failed = await kit.upgrade(OWNER, NEW, { confirmed: true });
      assert.match(failed.text, /The install failed on dut0 at the step transfer_to_bed/);
      assert.match(failed.text, /1 device after it was not touched/);
      assert.deepEqual(kit.fleet.steps.filter((s) => s.endsWith(':dut1')), [], 'and no step was done on it');
      assert.doesNotMatch(failed.text, / before it (has|have) /);
      assert.match(failed.text, /Ask the owner of the environment “成员甲” or an administrator/);
    });
    await withInstallScene(async (kit) => {
      const absent = await kit.upgrade(OWNER, 'Rel_NOPE_9', { confirmed: true });
      assert.equal(absent.ok, false);
      assert.match(absent.text, /Rel_NOPE_9/);
      assert.match(absent.text, /version server/);
      assert.match(absent.text, /No device was changed\. Next: An administrator checks this build on the version server\./);
      assert.doesNotMatch(absent.text, /owner/);
      assert.deepEqual(kit.fleet.steps, []);
    });
  });

  test('the tool leaves the first call unasked and marks the argument that carries his decision; it is still marked as one that changes devices', () => {
    const tool = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === 'bed/upgrade')!;
    const meta = tool._meta as Record<string, unknown>;
    assert.equal(meta['circle/requiresUserInteraction'], undefined, 'not put to the person at every call');
    assert.deepEqual(meta['circle/confirmationArguments'], ['confirmed'], 'the confirmation is his');
    assert.equal(tool.annotations.destructiveHint, true);
    assert.equal(tool.annotations.readOnlyHint, false);
    assert.match(tool.description, /Either way a call goes ahead only after this same member was given that answer for this environment and this install/);
    assert.match(tool.description, /call again with plan set to what the answer named, and it installs; plan claims no confirmation of his/);
    assert.match(tool.description, /Switching between versions .* is his to decide: it installs only on confirmed=true/);
    assert.equal('plan' in tool.inputSchema.properties, true, 'the plan is an argument of the tool');
  });
});
