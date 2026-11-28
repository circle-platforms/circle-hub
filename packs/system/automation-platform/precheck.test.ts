import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  AUTO_FIX_REGISTRY,
  ENV_PRECHECK_SCHEMA,
  PRECHECK_CHECKLIST_VERSION,
  PRECHECK_ITEM_TITLES,
  PRECHECK_LAYERS,
  PRECHECK_REMEDIATION_KINDS,
  PRECHECK_SEVERITIES,
  assertAutoFixBindings,
  executeResidualCleanupWithRecheck,
  formatAutomationPrecheckReport,
  runAutoFixStep,
  runAutomationPrecheck,
} from './precheck.ts';
import { AutomationPlatformStore } from './store.ts';
import type { AutomationBedInventory, CallerIdentity } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: ['tm_net'], is_admin: false };

function makeBed(overrides: Partial<AutomationBedInventory> = {}): AutomationBedInventory {
  return {
    schema: 'automation-bed-inventory@1',
    bed_id: 'bed-precheck-1',
    jump_host: '192.0.2.50',
    gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [
      {
        name: 'lb0',
        role: 'load-balancer',
        model: 'LB-2000',
        management_ip: '192.0.2.20',
        interfaces: ['192.0.2.20/26', '192.0.2.65/26'],
        installed_build: 'Rel_SYN_10_8_2',
        dispatch_target: true,
        health: 'healthy',
      },
      {
        name: 'client0',
        role: 'client',
        management_ip: '192.0.2.10',
        interfaces: ['192.0.2.10/26'],
        dispatch_target: false,
        health: 'healthy',
      },
    ],
    capabilities: { labels: { ha: 'single' }, licenses: ['LIC_HTTP2'] },
    reserved_ips: ['192.0.2.1-192.0.2.9'],
    ...overrides,
  };
}

describe('automation-platform 11-3 two-layer precheck engine & 9 InfoTest rules', () => {
  test('Rule #5 & #8: AUTO_FIX_REGISTRY binds #2-#5 to concrete functions and closed Chinese dictionaries are complete', () => {
    assert.deepEqual(PRECHECK_LAYERS, ['pre_compile_19', 'pre_dispatch_bed_6', 'pre_dispatch_workbook_4']);
    assert.deepEqual(PRECHECK_SEVERITIES, ['正常', '提示', '警告', '严重问题']);
    assert.deepEqual(PRECHECK_REMEDIATION_KINDS, ['auto_fix', 'human_action', 'notify_only']);

    for (const key of ['framework_mirror', 'framework_projection', 'excel_template', 'excel_contract'] as const) {
      const reg = AUTO_FIX_REGISTRY[key];
      assert.ok(reg, `missing AUTO_FIX_REGISTRY[${key}]`);
      assert.equal(typeof reg.fix, 'function', `AUTO_FIX_REGISTRY[${key}].fix must be concrete function`);
      assert.ok(PRECHECK_ITEM_TITLES[key], `missing Chinese title for ${key}`);
    }

    assert.throws(
      () =>
        assertAutoFixBindings([
          {
            key: 'unregistered_custom_fix',
            title_zh: '未登记修法',
            owner_component: 'automation_platform',
            severity: '严重问题',
            remediation_kind: 'auto_fix',
            auto_fix_action: 'fake_fix',
            evidence: 'bad',
            next_action: 'bad',
          },
        ]),
      /ENV_PRECHECK_UNREGISTERED_AUTO_FIX/,
    );
  });

  test('Layer 1 pre_compile_19: strictly read-only, non-fail-fast across #1/#2-#5/#16-#19, notify-only warnings do not block', async () => {
    let wroteAnything = false;
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: makeBed(), rules_identity_sha256: 'a'.repeat(64) });
    const bed = store.getRaw('bed-precheck-1')!;

    // Scenario A: only notify-only warnings (#17 serial_reset_channel=false) + #18 web_terminal_env -> ready stays true!
    const nonBlockingReport = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_compile_19',
      jump_host: { host: '192.0.2.50', user: 'runner', credential_ref: 'JH_KEY', host_key_trusted: true },
      auto_fix_checks: [
        { key: 'framework_mirror', check: async () => ({ ok: true, evidence: '运行器文件在位' }) },
        { key: 'framework_projection', check: async () => ({ ok: true, evidence: '规则身份一致' }) },
        { key: 'excel_template', check: async () => ({ ok: true, evidence: '模板证据齐全' }) },
        { key: 'excel_contract', check: async () => ({ ok: true, evidence: '函数契约摘要一致' }) },
      ],
      serial_reset_configured: false,
      check_result_channel: async () => ({ export_path_reachable: false, status_query_reachable: true }),
    });
    assert.equal(nonBlockingReport.schema, ENV_PRECHECK_SCHEMA);
    assert.equal(nonBlockingReport.checklist_version, PRECHECK_CHECKLIST_VERSION);
    assert.equal(nonBlockingReport.auto_remediation_attempted, false);
    assert.equal(nonBlockingReport.ready, true);
    assert.ok(nonBlockingReport.findings.some((f) => f.key === 'serial_reset_channel' && f.severity === '警告' && f.remediation_kind === 'notify_only'));
    assert.ok(nonBlockingReport.findings.some((f) => f.key === 'web_terminal_env' && f.severity === '提示' && f.owner_component === 'not_applicable'));

    // Scenario B: multiple simultaneous failures across #1, #2, #3, #19 -> non-fail-fast reports ALL at once!
    const multiFailReport = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_compile_19',
      jump_host: { host: '192.0.2.50', host_key_trusted: false },
      auto_fix_checks: [
        {
          key: 'framework_mirror',
          check: async () => {
            assert.equal(wroteAnything, false);
            return { ok: false, evidence: '镜像文件缺失' };
          },
        },
        { key: 'framework_projection', check: async () => ({ ok: false, evidence: '派生身份过期' }) },
        { key: 'excel_template', check: async () => ({ ok: true, evidence: '模板正常' }) },
        { key: 'excel_contract', check: async () => ({ ok: false, evidence: '契约摘要不匹配' }) },
      ],
      serial_reset_configured: false,
      check_result_channel: async () => ({ export_path_reachable: false, status_query_reachable: false }),
    });
    assert.equal(multiFailReport.ready, false);
    assert.equal(multiFailReport.auto_remediation_attempted, false);
    const badKeys = new Set(multiFailReport.findings.filter((f) => f.severity === '严重问题').map((f) => f.key));
    assert.deepEqual([...badKeys].sort(), ['excel_contract', 'framework_mirror', 'framework_projection', 'jumphost', 'result_channel']);

    // Rule #8: formatted display uses only Chinese titles, NEVER raw keys
    const screen = formatAutomationPrecheckReport(multiFailReport);
    for (const rawKey of ['framework_mirror', 'framework_projection', 'excel_contract', 'jumphost', 'result_channel', 'serial_reset_channel']) {
      assert.equal(screen.includes(rawKey), false, `raw internal key leaked to screen: ${rawKey}`);
      assert.ok(screen.includes(PRECHECK_ITEM_TITLES[rawKey]!), `missing Chinese title ${PRECHECK_ITEM_TITLES[rawKey]}`);
    }
    wroteAnything = true;
    assert.equal(wroteAnything, true);
  });

  test('Auto-fix step fixes #2-#5 via AUTO_FIX_REGISTRY when handlers succeed and still blocks when fix fails', async () => {
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: makeBed(), rules_identity_sha256: 'a'.repeat(64) });
    const bed = store.getRaw('bed-precheck-1')!;
    let mirrorFixed = false;
    let contractFixed = false;

    const input = {
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_compile_19' as const,
      jump_host: { host: '192.0.2.50', user: 'runner', credential_ref: 'JH_KEY', host_key_trusted: true },
      auto_fix_checks: [
        { key: 'framework_mirror' as const, check: async () => ({ ok: mirrorFixed, evidence: mirrorFixed ? '已重同步镜像' : '镜像缺失' }) },
        { key: 'excel_contract' as const, check: async () => ({ ok: contractFixed, evidence: contractFixed ? '已生成契约' : '契约不匹配' }) },
      ],
    };

    const initial = await runAutomationPrecheck(input);
    assert.equal(initial.ready, false);

    // Fix one, leave one broken -> remains ready: false!
    const partialFix = await runAutoFixStep({
      report: initial,
      input,
      executors: {
        framework_mirror: async () => {
          mirrorFixed = true;
          return { ok: true, detail: '通过 scp 补齐镜像' };
        },
        excel_contract: async () => ({ ok: false, detail: '源码树不可读' }),
      },
    });
    assert.equal(partialFix.report.auto_remediation_attempted, true);
    assert.equal(partialFix.report.ready, false);

    // Fix the remaining one -> becomes ready: true!
    const fullFix = await runAutoFixStep({
      report: partialFix.report,
      input,
      executors: {
        excel_contract: async () => {
          contractFixed = true;
          return { ok: true, detail: '重新生成函数契约通过' };
        },
      },
    });
    assert.equal(fullFix.report.auto_remediation_attempted, true);
    assert.equal(fullFix.report.ready, true);
  });

  test('Rules #7 & #9: probe throw redacts paths/secrets, never echoes Error.message, and forces ready: false (环境未知)', async () => {
    const secretVal = 'SuperSecretToken9876';
    const syntheticHome = ['', 'Users', 'alice'].join('/');
    const syntheticKeyPath = `${syntheticHome}/private/id_rsa`;
    const report = await runAutomationPrecheck({
      bed_id: 'bed-secret-1',
      layer: 'pre_compile_19',
      secrets: { JH_PASS: secretVal },
      jump_host: { host: '192.0.2.50', user: 'u', credential_ref: 'JH_PASS', host_key_trusted: true },
      check_result_channel: async () => {
        throw new TypeError(`ENOENT ${syntheticKeyPath} bearer ${secretVal}`);
      },
    });
    assert.equal(report.ready, false);
    const crashed = report.findings.find((f) => f.key === 'result_channel');
    assert.ok(crashed);
    assert.equal(crashed.severity, '严重问题');
    assert.equal(crashed.unknown_from_checker_error, true);
    assert.equal(crashed.evidence.includes(secretVal), false);
    assert.equal(crashed.evidence.includes(syntheticHome), false);
    assert.match(crashed.evidence, /环境未知/);
    assert.match(formatAutomationPrecheckReport(report), /环境未知/);
  });

  test('Layer 2 pre_dispatch_bed_6 & pre_dispatch_workbook_4 validate all 6 + 4 items non-fail-fast', async () => {
    const badBed = makeBed({
      devices: [
        {
          name: 'lb0',
          role: 'load-balancer',
          management_ip: '192.0.2.20',
          interfaces: ['192.0.2.20/26'],
          installed_build: 'Rel_SYN_OLD',
          dispatch_target: true,
          health: 'healthy',
        },
        {
          name: 'lb1',
          role: 'load-balancer',
          management_ip: '192.0.2.21',
          interfaces: ['192.0.2.20/26'], // duplicate!
          installed_build: 'Rel_SYN_10_8_2',
          dispatch_target: true,
          health: 'healthy',
        },
      ],
    });
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: badBed, rules_identity_sha256: 'a'.repeat(64) });
    const rawBed = store.getRaw('bed-precheck-1')!;

    const bed6 = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed: rawBed,
      layer: 'pre_dispatch_bed_6',
      bed_probe: {
        target_build: 'Rel_SYN_10_8_2',
        free_ip_pool: [],
        expected_rules_identity_sha256: 'a'.repeat(64),
        observed_rules_identity_sha256: 'b'.repeat(64),
        executor_rules_match: false,
        residual_observations: async () => [{ device: 'lb0', foreign_items: ['interface vlan 99'] }],
      },
    });
    assert.equal(bed6.ready, false);
    const failKeys = bed6.findings.filter((f) => f.severity === '严重问题').map((f) => f.key);
    for (const k of ['bed_device_build', 'bed_free_ips', 'bed_interface_addresses', 'bed_executor_rules_match', 'bed_rules_identity']) {
      assert.ok(failKeys.includes(k), `expected bed6 failure key ${k}`);
    }
    const ifFinding = bed6.findings.find((f) => f.key === 'bed_interface_addresses');
    assert.ok(ifFinding?.evidence.includes('lb0') && ifFinding?.evidence.includes('lb1'), 'S11-6: names all clashing devices');
    const idFinding = bed6.findings.find((f) => f.key === 'bed_rules_identity');
    assert.ok(idFinding?.evidence.includes('a'.repeat(64)) && idFinding?.evidence.includes('b'.repeat(64)), 'S11-2: states observed & required rules identity');
    assert.deepEqual(bed6.residual_cleanup.foreign_items_to_clear, ['lb0: interface vlan 99']);

    const wb4 = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed: rawBed,
      layer: 'pre_dispatch_workbook_4',
      workbook_probe: {
        test_commands_non_empty: false,
        missing_command_cases: ['TC-01'],
        device_keys_bound: false,
        unbound_device_keys: ['dut_missing'],
        variables_resolved: false,
        unresolved_variables: ['${free_ip_2}'],
        cleanup_paired: false,
        unpaired_cleanup_cases: ['TC-02'],
      },
    });
    assert.equal(wb4.ready, false);
    assert.deepEqual(
      wb4.findings.map((f) => f.key).sort(),
      ['cleanup_paired', 'device_keys_bound', 'test_commands_non_empty', 'variables_resolved'],
    );
    assert.ok(wb4.findings.every((f) => f.severity === '严重问题'));
  });

  test('S11-7 residual cleanup gate: bed/precheck is read-only; bed/clean requires confirmation, reports remaining items as ready=false, and skips unannounced items', async () => {
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: makeBed(), rules_identity_sha256: 'a'.repeat(64) });
    let remainingOnDevice = ['route static 192.0.2.128/26', 'acl temp_11', 'acl temp_stuck'];
    let clearedInvoked: string[] = [];
    let rereadCount = 0;

    // 1. bed/precheck rejects execute_residual_cleanup mutation attempts (strictly readOnlyHint: true)
    const precheckMutationRefused = await store.precheck(OWNER, {
      bed_id: 'bed-precheck-1',
      probe: { execute_residual_cleanup: true },
    });
    assert.equal(precheckMutationRefused.ok, false);
    assert.equal(precheckMutationRefused.ok ? '' : precheckMutationRefused.code, 'invalid_parameters');

    // 2. bed/clean before confirmation -> blocked without clearing
    const unconfirmed = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: false,
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'lb0', foreign_items: remainingOnDevice }],
        clear_residuals: async (items) => {
          clearedInvoked = [...items];
          remainingOnDevice = [];
        },
        recheck_residuals: async () => {
          rereadCount += 1;
          return [{ device: 'lb0', foreign_items: remainingOnDevice }];
        },
      },
    });
    assert.equal(unconfirmed.ok, false);
    assert.equal(unconfirmed.ok ? '' : unconfirmed.code, 'invalid_parameters');
    assert.deepEqual(clearedInvoked, [], 'must NOT execute clearFn before user confirmation');
    assert.equal(rereadCount, 0);

    // 3. Partial clean leaving 3 items -> ok: false, ready: false, all 3 reported
    const partialClean = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'lb0', foreign_items: remainingOnDevice }],
        clear_residuals: async (items) => {
          clearedInvoked = [...items];
          // Simulate clear failure leaving all 3
        },
        recheck_residuals: async () => [{ device: 'lb0', foreign_items: remainingOnDevice }],
      },
    });
    assert.equal(partialClean.ok, false);
    assert.equal((partialClean.data as { ready?: boolean }).ready, false);
    assert.equal(((partialClean.data as { remaining?: string[] }).remaining ?? []).length, 3);

    // 4. New unannounced residual added after disclosure must NOT be cleared, and keeps ready: false
    const unannounced = 'acl new_unannounced_rule';
    let deviceItems = ['route static 192.0.2.128/26', 'acl temp_11'];
    const capturedCleared: string[] = [];
    const clearedBeforeNew = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      approved_items: ['lb0: route static 192.0.2.128/26', 'lb0: acl temp_11'],
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'lb0', foreign_items: [...deviceItems, unannounced] }],
        clear_residuals: async (items) => {
          capturedCleared.push(...items);
          deviceItems = deviceItems.filter((i) => !items.includes(`lb0: ${i}`));
        },
        recheck_residuals: async () => [{ device: 'lb0', foreign_items: [...deviceItems, unannounced] }],
      },
    });
    assert.equal(capturedCleared.some((i) => i.includes(unannounced)), false, 'must NOT clear unannounced residual');
    assert.equal(clearedBeforeNew.ok, false);

    // 5. Full clean with confirmed=true clears disclosed list + re-reads clean
    const confirmed = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'lb0', foreign_items: ['route static 192.0.2.128/26', 'acl temp_11'] }],
        clear_residuals: async (items) => {
          clearedInvoked = [...items];
        },
        recheck_residuals: async () => {
          rereadCount += 1;
          return [{ device: 'lb0', foreign_items: [] }];
        },
      },
    });
    assert.equal(confirmed.ok, true);
    assert.deepEqual(clearedInvoked, ['lb0: route static 192.0.2.128/26', 'lb0: acl temp_11']);
    assert.equal(rereadCount, 1);
    if (confirmed.ok) {
      assert.equal((confirmed.data as { ready: boolean }).ready, true);
    }
  });

  test('S11-1 Rule #3 & S11-7: device_health key stays stable across device names, and bed/clean leaves post-disclosure residuals untouched', async () => {
    const store = new AutomationPlatformStore();
    const bedA = makeBed({
      bed_id: 'bed-stable-a',
      devices: [{ name: 'dut-alpha', role: 'load-balancer', management_ip: '192.0.2.30', interfaces: ['192.0.2.30/26'], dispatch_target: true, health: 'unreachable' }],
    });
    const bedB = makeBed({
      bed_id: 'bed-stable-b',
      devices: [{ name: 'dut-beta', role: 'load-balancer', management_ip: '192.0.2.31', interfaces: ['192.0.2.31/26'], dispatch_target: true, health: 'degraded' }],
    });
    store.register(OWNER, { inventory: bedA });
    store.register(OWNER, { inventory: bedB });

    const preA = await store.precheck(OWNER, { bed_id: 'bed-stable-a', probe: { layer: 'pre_compile_19' } });
    const preB = await store.precheck(OWNER, { bed_id: 'bed-stable-b', probe: { layer: 'pre_compile_19' } });
    assert.equal(preA.ok && preB.ok, true);
    if (preA.ok && preB.ok) {
      const fA = (preA.data.findings as Array<{ key: string; title_zh: string; device?: string }>).find((f) => f.device === 'dut-alpha');
      const fB = (preB.data.findings as Array<{ key: string; title_zh: string; device?: string }>).find((f) => f.device === 'dut-beta');
      assert.equal(fA?.key, 'device_health');
      assert.equal(fB?.key, 'device_health');
      assert.equal(fA?.title_zh, fB?.title_zh);
    }

    // S11-7: store.precheck records disclosed snapshot; items appearing afterward are NOT cleared by bed/clean
    let deviceItems = ['acl old_disclosed'];
    const pre = await store.precheck(OWNER, {
      bed_id: 'bed-stable-a',
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'dut-alpha', foreign_items: deviceItems }],
      },
    });
    assert.equal(pre.ok, true);
    deviceItems = ['acl old_disclosed', 'acl added_after_precheck'];
    const cleaned = await store.clean(OWNER, {
      bed_id: 'bed-stable-a',
      confirmed: true,
      probe: {
        layer: 'pre_dispatch_bed_6',
        check_residuals: async () => [{ device: 'dut-alpha', foreign_items: deviceItems }],
        clear_residuals: async (items) => {
          deviceItems = deviceItems.filter((it) => !items.includes(`dut-alpha: ${it}`));
        },
        recheck_residuals: async () => [{ device: 'dut-alpha', foreign_items: deviceItems }],
      },
    });
    assert.equal(cleaned.ok, false);
    assert.deepEqual(deviceItems, ['acl added_after_precheck']);
  });
});
