import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { connectAutomationPlatformMcpClient, startAutomationPlatformHttp } from './mcp-server.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, AutomationPlatformBacking, CallerIdentity, OnboardingProgressRecord } from './types.ts';

// S11-10: the progress of an onboarding belongs to the member who is onboarding: one record for each member and environment name.

const MEMBER: CallerIdentity = { user_id: 'usr_member', display_name: '成员甲', teams: [], is_admin: false };
const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '同事乙', teams: [], is_admin: false };
const ADMIN: CallerIdentity = { user_id: 'usr_admin', display_name: '管理员', teams: [], is_admin: true };
const STEPS = ['登录跳板机', '安装测试执行验证程序', '读出设备', '整理成清单'];
const MINE = '192.0.2.77';
const THEIRS = '192.0.2.99';

type Progress = { current_step: string; completed_steps: string[]; step_data: Record<string, unknown>; owner_id: string } | null;
const progressOf = (told: Awaited<ReturnType<AutomationPlatformStore['onboardingProgress']>>): Progress => (told.ok ? (told.data.progress as Progress) : null);

/** Circle tells the component that the first steps are done, and what it read at the first one. */
async function doneThrough(store: AutomationPlatformStore, who: CallerIdentity, bed: string, steps: number, read: string) {
  for (let step = 0; step < steps; step += 1) {
    const told = await store.onboardingProgress(who, {
      bed_id: bed,
      action: 'set',
      completed_step: STEPS[step]!,
      current_step: STEPS[step + 1]!,
      pending_steps: STEPS.slice(step + 1),
      ...(step === 0 ? { step_data: { jump_host: read } } : {}),
    });
    assert.equal(told.ok, true, told.text);
  }
}

describe('automation-platform onboarding progress is the member\'s own (S11-10)', () => {
  test('another member used the environment name first: his own progress is still recorded and read back, and is not the other member\'s', async () => {
    const store = new AutomationPlatformStore();
    await doneThrough(store, COLLEAGUE, 'bed-same-name', 1, THEIRS);
    await doneThrough(store, MEMBER, 'bed-same-name', 2, MINE);
    const mine = progressOf(await store.onboardingProgress(MEMBER, { bed_id: 'bed-same-name', action: 'get' }));
    assert.deepEqual(mine?.completed_steps, [STEPS[0], STEPS[1]]);
    assert.equal(mine?.current_step, STEPS[2]);
    assert.equal(mine?.owner_id, MEMBER.user_id);
    assert.deepEqual(mine?.step_data, { jump_host: MINE });
    const theirs = progressOf(await store.onboardingProgress(COLLEAGUE, { bed_id: 'bed-same-name', action: 'get' }));
    assert.deepEqual(theirs?.completed_steps, [STEPS[0]], 'what he wrote is not touched by the other member\'s writes');
    assert.deepEqual(theirs?.step_data, { jump_host: THEIRS });
    assert.equal(theirs?.owner_id, COLLEAGUE.user_id);
  });

  test('a member who has written nothing under a name is told there is nothing, whoever else wrote under it', async () => {
    const store = new AutomationPlatformStore();
    await doneThrough(store, MEMBER, 'bed-his', 2, MINE);
    const told = await store.onboardingProgress(COLLEAGUE, { bed_id: 'bed-his', action: 'get' });
    assert.equal(told.ok, true);
    assert.equal(progressOf(told), null);
    assert.equal(JSON.stringify(told).includes(MINE), false);
    assert.equal(STEPS.some((step) => told.text.includes(step)), false);
  });

  test('an administrator\'s reset starts the administrator\'s own record over and leaves the member\'s as it was', async () => {
    const store = new AutomationPlatformStore();
    await doneThrough(store, MEMBER, 'bed-cleared', 2, MINE);
    const reset = await store.onboardingProgress(ADMIN, { bed_id: 'bed-cleared', action: 'reset' });
    assert.equal(reset.ok, true);
    assert.deepEqual(progressOf(reset)?.completed_steps, []);
    assert.equal(progressOf(reset)?.owner_id, ADMIN.user_id);
    const mine = progressOf(await store.onboardingProgress(MEMBER, { bed_id: 'bed-cleared', action: 'get' }));
    assert.deepEqual(mine?.completed_steps, [STEPS[0], STEPS[1]]);
    assert.deepEqual(mine?.step_data, { jump_host: MINE });
    // The member goes on from where he was, not refused and not from the start.
    const goes = await store.onboardingProgress(MEMBER, { bed_id: 'bed-cleared', action: 'set', completed_step: STEPS[2], current_step: STEPS[3] });
    assert.equal(goes.ok, true, goes.text);
    assert.deepEqual(progressOf(goes)?.completed_steps, [STEPS[0], STEPS[1], STEPS[2]]);
  });

  test('a member\'s reset starts only his own record over', async () => {
    const store = new AutomationPlatformStore();
    await doneThrough(store, COLLEAGUE, 'bed-two', 2, THEIRS);
    await doneThrough(store, MEMBER, 'bed-two', 2, MINE);
    const reset = await store.onboardingProgress(MEMBER, { bed_id: 'bed-two', action: 'reset' });
    assert.deepEqual(progressOf(reset)?.completed_steps, []);
    assert.deepEqual(progressOf(await store.onboardingProgress(MEMBER, { bed_id: 'bed-two', action: 'get' }))?.completed_steps, []);
    assert.deepEqual(progressOf(await store.onboardingProgress(COLLEAGUE, { bed_id: 'bed-two', action: 'get' }))?.completed_steps, [STEPS[0], STEPS[1]]);
  });

  test('the progress of another environment name is another record', async () => {
    const store = new AutomationPlatformStore();
    await doneThrough(store, MEMBER, 'bed-first', 2, MINE);
    const told = await store.onboardingProgress(MEMBER, { bed_id: 'bed-second', action: 'get' });
    assert.equal(progressOf(told), null);
    assert.equal(JSON.stringify(told).includes(MINE), false);
  });

  test('a registered environment he may not use refuses the progress of it: the registration is somebody else\'s, and his own progress under it is untouched', async () => {
    const store = new AutomationPlatformStore();
    store.register(MEMBER, { inventory: sampleBed('bed-registered') });
    await doneThrough(store, MEMBER, 'bed-registered', 1, MINE);
    for (const action of ['get', 'set', 'reset'] as const) {
      const told = await store.onboardingProgress(COLLEAGUE, { bed_id: 'bed-registered', action });
      assert.equal(told.ok, false, action);
      assert.equal(told.ok ? '' : told.code, 'permission_denied');
    }
    assert.deepEqual(progressOf(await store.onboardingProgress(MEMBER, { bed_id: 'bed-registered', action: 'get' }))?.completed_steps, [STEPS[0]]);
  });

  test('the backing is asked for, and given, a record by member and environment name; a record it hands back for somebody else is not read as his', async () => {
    const asked: Array<[string, string]> = [];
    const saved: OnboardingProgressRecord[] = [];
    const somebodyElses: OnboardingProgressRecord = {
      bed_id: 'bed-backed',
      owner_id: COLLEAGUE.user_id,
      current_step: STEPS[3]!,
      completed_steps: STEPS.slice(0, 3),
      pending_steps: [],
      step_data: { jump_host: THEIRS },
      updated_at: '2026-11-28T00:00:00.000Z',
    };
    const backing: AutomationPlatformBacking = {
      async loadOnboarding(ownerId, bedId) {
        asked.push([ownerId, bedId]);
        return somebodyElses;
      },
      async saveOnboarding(progress) {
        saved.push(structuredClone(progress));
      },
    };
    const store = new AutomationPlatformStore({ backing });
    const told = await store.onboardingProgress(MEMBER, { bed_id: 'bed-backed', action: 'get' });
    assert.deepEqual(asked, [[MEMBER.user_id, 'bed-backed']]);
    assert.equal(progressOf(told), null, 'a record that names another member is not his progress');
    assert.equal(JSON.stringify(told).includes(THEIRS), false);
    const written = await store.onboardingProgress(MEMBER, { bed_id: 'bed-backed', action: 'set', completed_step: STEPS[0], current_step: STEPS[1] });
    assert.equal(written.ok, true);
    assert.deepEqual(saved.map((record) => [record.owner_id, record.bed_id, record.completed_steps]), [[MEMBER.user_id, 'bed-backed', [STEPS[0]]]]);
    assert.deepEqual(progressOf(written)?.step_data, {}, 'nothing of the other member\'s record went into his');
  });
});

describe('automation-platform onboarding progress over MCP: who is calling is the credential', () => {
  test('a call that names another member in caller is refused for get, set and reset, and his progress is as he left it', async () => {
    const store = new AutomationPlatformStore();
    const tokens = { 'token-member': MEMBER, 'token-colleague': COLLEAGUE, 'token-admin': ADMIN };
    const server = await startAutomationPlatformHttp({ store, tokens });
    const member = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: 'token-member' });
    const colleague = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: 'token-colleague' });
    const admin = await connectAutomationPlatformMcpClient({ mcpUrl: server.mcpUrl, token: 'token-admin' });
    try {
      await doneThrough(store, MEMBER, 'bed-mcp', 2, MINE);
      for (const action of ['get', 'set', 'reset']) {
        for (const client of [colleague, admin]) {
          const told = await client.call('bed/onboarding_progress', { bed_id: 'bed-mcp', action, caller: MEMBER, completed_step: STEPS[3] });
          assert.equal(told.isError, true, action);
          assert.equal((told.structuredContent as { code?: string }).code, 'permission_denied');
          assert.equal(JSON.stringify(told).includes(MINE), false);
        }
      }
      // Their own calls, with their own credential, touch their own records only.
      assert.equal((await admin.call('bed/onboarding_progress', { bed_id: 'bed-mcp', action: 'reset' })).isError, false);
      assert.equal((await colleague.call('bed/onboarding_progress', { bed_id: 'bed-mcp', action: 'set', completed_step: STEPS[3], current_step: STEPS[3] })).isError, false);
      const mine = await member.call('bed/onboarding_progress', { bed_id: 'bed-mcp', action: 'get' });
      assert.equal(mine.isError, false);
      const progress = (mine.structuredContent as { progress: Progress }).progress;
      assert.deepEqual(progress?.completed_steps, [STEPS[0], STEPS[1]]);
      assert.equal(progress?.current_step, STEPS[2]);
      assert.deepEqual(progress?.step_data, { jump_host: MINE });
    } finally {
      await admin.close();
      await colleague.close();
      await member.close();
      await server.close();
    }
  });
});

function sampleBed(bedId: string): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: bedId,
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [{ name: 'dut0', role: 'load-balancer', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], installed_build: 'Rel_SYN_10_8_1', dispatch_target: true, health: 'healthy' }],
    capabilities: { labels: {}, licenses: [] },
    reserved_ips: [],
  };
}
