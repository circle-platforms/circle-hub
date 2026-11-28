// What a member decides is decided on what he was shown (story steps 11 and 14): the forced release of an environment somebody holds.
// A confirmation counts only for what this same member was told for this environment and this action; a call that brings it without
// that is answered with the disclosure and changes nothing. A member who may not use an environment is told whose it is and who holds
// it, and nothing more. Everything is synthetic: names are invented and addresses are from 192.0.2.0/24.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AUTOMATION_PLATFORM_TOOL_DEFINITIONS } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, AutomationPlatformBacking, CallerIdentity } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: [], is_admin: false };
const HOLDER: CallerIdentity = { user_id: 'usr_holder', display_name: '成员乙', teams: [], is_admin: false };
const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '成员丙', teams: [], is_admin: false };
const OUTSIDER: CallerIdentity = { user_id: 'usr_outsider', display_name: '成员丁', teams: [], is_admin: false };

const OLD = 'Rel_SYN_1';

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
    assert.match(early.text, /2026-11-29T08:00/, 'since when');
    assert.match(early.text, /已持续 12000 秒/, 'for how long');
    assert.match(early.text, /还没有向使用者说明过/);
    assert.match(early.text, /没有释放/);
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
    assert.match(shown.text, /成员乙.*尚未获得强制释放确认.*没有释放/);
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
    assert.match(colleague.text, /还没有向使用者说明过/);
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
    assert.match(changed.text, /现在占着的已经不是它/);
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
        onForceRelease: async () => (refuse ? { ok: false, code: 'occupied', message: '已被占用：合成：租约这一刻被别人占了' } : { ok: true }),
      },
    });
    assert.equal((await store.acquireAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    assert.equal((await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用' })).ok, false);
    const refused = await store.forceReleaseAsync(COLLEAGUE, { bed_id: 'bed-a', reason: '同事要用', confirmed: true });
    assert.equal(refused.ok, false);
    assert.match(refused.text, /租约这一刻被别人占了/);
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
      assert.match(refused.text, /主人：成员甲；现在由 成员乙 占着/);
      assert.doesNotMatch(refused.text, /已持续|起占用|2026-11-29/);
      assert.equal(refused.ok ? undefined : refused.data?.occupancy, undefined);
    }
    assert.equal(holderOf(store), '成员乙');
    const booking = await store.acquireAsync(OUTSIDER, { bed_id: 'bed-a' });
    assert.equal(booking.ok, false);
    assert.equal(booking.ok ? '' : booking.code, 'permission_denied');
    assert.match(booking.text, /主人：成员甲；现在由 成员乙 占着/);
    assert.doesNotMatch(booking.text, /已持续|起占用|2026-11-29/);
    // Nobody holds it: that is what he is told.
    assert.equal((await store.releaseAsync(HOLDER, { bed_id: 'bed-a' })).ok, true);
    const free = await store.acquireAsync(OUTSIDER, { bed_id: 'bed-a' });
    assert.match(free.text, /主人：成员甲；现在没有人占着/);
  });

  test('the tool announces that it is put to the person at every call, and describes the rule for the model', () => {
    const tool = AUTOMATION_PLATFORM_TOOL_DEFINITIONS.find((one) => one.name === 'bed/force_release')!;
    assert.equal((tool._meta as Record<string, unknown>)['circle/requiresUserInteraction'], true);
    assert.match(tool.description, /counts only for what this same member was shown/);
  });
});
