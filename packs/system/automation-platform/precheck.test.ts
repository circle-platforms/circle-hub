import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { addressCandidates, compareBooking } from './bed-readings.ts';
import { inventoryDocumentOf } from './inventory-document.ts';
import {
  AUTO_FIX_REGISTRY,
  ENV_PRECHECK_SCHEMA,
  KNOWLEDGE_SIDE_ITEMS,
  PRECHECK_CHECKLIST_VERSION,
  PRECHECK_ITEM_NAMES,
  PRECHECK_ITEM_TITLES,
  PRECHECK_LAYERS,
  PRECHECK_REMEDIATION_KINDS,
  PRECHECK_SEVERITIES,
  assertAutoFixBindings,
  executeResidualCleanupWithRecheck,
  formatAutomationPrecheckReport,
  verifiedBedChecks,
  residualReadUnknown,
  runAutoFixStep,
  runAutomationPrecheck,
  type AutoFixCheckProbe,
} from './precheck.ts';
import { AutomationPlatformStore, type PrecheckProbeInput } from './store.ts';
import type { AutomationBedInventory, CallerIdentity, PrecheckFinding, StoredBedRecord } from './types.ts';

const OWNER: CallerIdentity = { user_id: 'usr_owner', display_name: '成员甲', teams: ['tm_net'], is_admin: false };

test('A blocked bed retains only independently observed successes and references, without an invented clean table', async () => {
  const inventory = 'src:'+'1'.repeat(64), response = 'src:'+'2'.repeat(64), scan = 'src:'+'3'.repeat(64);
  const read = {
    services:new Map(), managed:true, inventory:{booked:inventory,registered:inventory},
    references:{response, residuals:[{seat:'lb0',references:[scan,scan]}]},
    probe:{free_ip_pool:['192.0.2.34'], executor_rules_match:true,
      expected_rules_identity_sha256:'a'.repeat(64), observed_rules_identity_sha256:'a'.repeat(64),
      residual_observations:async()=>[{device:'lb0',foreign_items:[]}]},
  };
  const report = await runAutomationPrecheck({bed_id:'sandbox',layer:'pre_dispatch_bed_6',bed_probe:read.probe});
  assert.equal(report.ready,false);
  const verified = verifiedBedChecks(read,report);
  assert.deepEqual(verified.map(row=>row.references),[[inventory],[scan],[inventory,response],[response]]);
  const shown = formatAutomationPrecheckReport(report,[],verified);
  for(const row of verified) {
    assert.ok(shown.includes(PRECHECK_ITEM_NAMES[row.key]!));
    assert.ok(!shown.includes(row.key));
  }
  assert.deepEqual(verifiedBedChecks(null,report),[]);
  assert.deepEqual(verifiedBedChecks({...read,managed:false},report),[]);
  assert.deepEqual(verifiedBedChecks({...read,inventory:{booked:inventory,registered:response}},report),[]);
  const untrusted = verifiedBedChecks({...read,probe:{}},report);
  assert.deepEqual(untrusted,[]);
  const noEvidence = verifiedBedChecks({...read,references:undefined},report);
  assert.deepEqual(noEvidence.map(row=>row.key),['bed_free_ips']);
  const dirty = await runAutomationPrecheck({bed_id:'sandbox',layer:'pre_dispatch_bed_6',
    bed_probe:{...read.probe,residual_observations:async()=>[{device:'lb0',foreign_items:[scan]}]}});
  assert.equal(verifiedBedChecks(read,dirty).some(row=>row.key==='bed_residual_scan'),false);
  const mismatch = verifiedBedChecks({...read,probe:{...read.probe,executor_rules_match:false,observed_rules_identity_sha256:'f'.repeat(64)}},report);
  assert.deepEqual(mismatch.map(row=>row.key),['bed_free_ips','bed_residual_scan']);
});

/** What the knowledge side says of its ten items of the list when it has checked them and they are in order: it hands them in with the call. */
const KNOWLEDGE_CHECKED: PrecheckFinding[] = KNOWLEDGE_SIDE_ITEMS.map((key) => ({
  key,
  title_zh: PRECHECK_ITEM_TITLES[key]!,
  owner_component: 'knowledge_flow',
  severity: '正常',
  remediation_kind: 'notify_only',
  evidence: '合成：知识库一侧已检查，没有问题',
  next_action: '无需处理',
}));

/** What Circle reads for the four items of the check before the dispatch that are set against a reading: the build, the free addresses, the match, the identity. */
const FOUR_READINGS = {
  target_build: 'Rel_SYN_10_8_2',
  free_ip_pool: ['192.0.2.200', '192.0.2.201'],
  executor_rules_match: true,
  observed_rules_identity_sha256: 'a'.repeat(64),
} as const;
const FOUR_KEYS = ['bed_device_build', 'bed_executor_rules_match', 'bed_free_ips', 'bed_rules_identity'];

test('A service revision cannot silently replace the inventory frozen by the booking', () => {
  const digest = 'a'.repeat(64), next = 'b'.repeat(64);
  const row = { slot:'inventory', external:'doc:doc:manifest@'+digest, reference:'src:'+digest };
  assert.deepEqual(compareBooking([row],next), {booked:'src:'+digest,registered:'src:'+next});
  assert.equal(compareBooking([{...row, reference:'src:'+next}],next),undefined);
  assert.equal(compareBooking([row,row],digest),undefined);
  assert.equal(compareBooking([{...row,slot:'profile'}],digest),undefined);
});

test('Hosted address candidates exclude reservations, every device and current leases only on this bed', () => {
  const doc = inventoryDocumentOf(makeBed());
  assert.ok(doc.ok);
  const leases = [{key:'bed/bed-precheck-1/ip/192.0.2.11'}, {key:'bed/other/ip/192.0.2.65'}];
  assert.deepEqual(addressCandidates(doc, ['lb0'], leases), ['192.0.2.12', '192.0.2.66']);
  assert.equal(addressCandidates(doc, [], leases), undefined);
  assert.equal(addressCandidates(doc, ['lb0'], [{key:'bed/bed-precheck-1/ip/broken'}]), undefined);
  const held = Array.from({length: 126}, (_,i) => ({key:'bed/bed-precheck-1/ip/192.0.2.'+(i+1)}));
  assert.deepEqual(addressCandidates(doc, ['lb0'], held), []);
});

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
      assert.ok(PRECHECK_ITEM_TITLES[key] && PRECHECK_ITEM_NAMES[key], `missing title or name for ${key}`);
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
      extra_findings: KNOWLEDGE_CHECKED,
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
      extra_findings: KNOWLEDGE_CHECKED,
    });
    assert.equal(multiFailReport.ready, false);
    assert.equal(multiFailReport.auto_remediation_attempted, false);
    const badKeys = new Set(multiFailReport.findings.filter((f) => f.severity === '严重问题').map((f) => f.key));
    assert.deepEqual([...badKeys].sort(), ['excel_contract', 'framework_mirror', 'framework_projection', 'jumphost', 'result_channel']);

    // Rule #8: the text has the names of the checks, NEVER raw keys
    const screen = formatAutomationPrecheckReport(multiFailReport);
    for (const rawKey of ['framework_mirror', 'framework_projection', 'excel_contract', 'jumphost', 'result_channel', 'serial_reset_channel']) {
      assert.equal(screen.includes(rawKey), false, `raw internal key leaked to screen: ${rawKey}`);
      assert.ok(screen.includes(PRECHECK_ITEM_NAMES[rawKey]!), `missing name ${PRECHECK_ITEM_NAMES[rawKey]}`);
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
      // Every item of the check has a function to read it with: an item nobody reads is unknown, not passed (rule 9).
      auto_fix_checks: [
        { key: 'framework_mirror' as const, check: async () => ({ ok: mirrorFixed, evidence: mirrorFixed ? '已重同步镜像' : '镜像缺失' }) },
        { key: 'framework_projection' as const, check: async () => ({ ok: true, evidence: '规则身份一致' }) },
        { key: 'excel_template' as const, check: async () => ({ ok: true, evidence: '模板证据齐全' }) },
        { key: 'excel_contract' as const, check: async () => ({ ok: contractFixed, evidence: contractFixed ? '已生成契约' : '契约不匹配' }) },
      ],
      check_result_channel: async () => ({ export_path_reachable: true, status_query_reachable: true }),
      serial_reset_configured: true,
      extra_findings: KNOWLEDGE_CHECKED,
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

  test('Rules #7 & #9: probe throw redacts paths/secrets, never echoes Error.message, and forces ready: false (not known)', async () => {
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
    assert.match(crashed.evidence, /^Not known: /);
    assert.match(formatAutomationPrecheckReport(report), /not known, so not ready/);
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
    assert.ok(['lb0', 'lb1', '192.0.2.20/26'].every((part) => ifFinding?.evidence.includes(part)), 'S11-6: names all clashing devices and the address they share');
    const idFinding = bed6.findings.find((f) => f.key === 'bed_rules_identity');
    assert.ok(idFinding?.evidence.includes('a'.repeat(64)) && idFinding?.evidence.includes('b'.repeat(64)), 'S11-2: states observed & required rules identity');
    assert.ok(idFinding?.evidence.includes(`The gateway has the rules identity ${'b'.repeat(64)}, and the registration needs ${'a'.repeat(64)}`), 'and which of the two is there and which is needed');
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

    // 5. Full clean with confirmed=true clears the list he was shown (the call carries it: nothing is disclosed to him any more at this
    // point) + re-reads clean
    const confirmed = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      approved_items: ['lb0: route static 192.0.2.128/26', 'lb0: acl temp_11'],
      probe: {
        layer: 'pre_dispatch_bed_6',
        bed_probe: FOUR_READINGS,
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

// ---------------------------------------------------------------------------------------------------------------- not read is not known

const JUMP_OK = { host: '192.0.2.50', user: 'runner', credential_ref: 'JH_KEY', host_key_trusted: true };
/** The items that need a function to read the devices with. */
const NEEDS_A_DEVICE = ['framework_mirror', 'framework_projection', 'excel_template', 'excel_contract', 'result_channel', 'residual_config', 'bed_residual_scan'];
const FIX_KEYS = ['framework_mirror', 'framework_projection', 'excel_template', 'excel_contract'] as const;
const readsInOrder = (): AutoFixCheckProbe[] => FIX_KEYS.map((key) => ({ key, check: async () => ({ ok: true, evidence: '读到：在位' }) }));
const channelAnswers = async () => ({ export_path_reachable: true, status_query_reachable: true });
/** What the call also carries so that every one of the nineteen items of the list was read: what Circle read of the serial channel, and what the knowledge side handed in. */
const EVERYTHING_READ = { serial_reset_configured: true, extra_findings: KNOWLEDGE_CHECKED } as const;

/** A store with one registered environment; the same bed as the tests above. */
function storeWithBed(): { store: AutomationPlatformStore; bed: StoredBedRecord } {
  const store = new AutomationPlatformStore();
  store.register(OWNER, { inventory: makeBed(), rules_identity_sha256: 'a'.repeat(64) });
  return { store, bed: store.getRaw('bed-precheck-1')! };
}

describe('automation-platform: what was not read is not known (rule 9; S11-1, S11-7)', () => {
  test('layer 1 with no function to read the devices: each item that needs one is unknown, none is normal, and the start is not ready', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19', jump_host: JUMP_OK });
    assert.equal(report.ready, false);
    const unread = report.findings.filter((f) => f.unknown_from_checker_error === true);
    // The five items that need a function to read the devices with; the serial reset channel (the call says nothing of it); and the ten
    // items of the knowledge side, which nobody handed in.
    assert.deepEqual(
      unread.map((f) => f.key).sort(),
      [...FIX_KEYS, 'result_channel', 'serial_reset_channel', ...KNOWLEDGE_SIDE_ITEMS].sort(),
    );
    for (const finding of unread) {
      assert.equal(finding.severity, '严重问题');
      assert.equal(finding.remediation_kind, 'human_action', 'nothing that was not read can be repaired by itself: ' + finding.key);
      assert.match(finding.evidence, /^Not known: /);
      assert.notEqual(finding.next_action.trim(), '');
    }
    assert.deepEqual(report.findings.filter((f) => NEEDS_A_DEVICE.includes(f.key) && f.severity === '正常'), []);
    const screen = formatAutomationPrecheckReport(report);
    assert.match(screen, /not known, so not ready/);
    for (const key of [...FIX_KEYS, 'result_channel']) assert.equal(screen.includes(key), false, 'rule 8: no internal key on the screen: ' + key);

    // Control: the same call with a function for every item reads them, and the start is ready.
    const control = await runAutomationPrecheck({ ...EVERYTHING_READ, bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19', jump_host: JUMP_OK, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers });
    assert.equal(control.ready, true);
    assert.deepEqual(control.findings.filter((f) => f.unknown_from_checker_error), []);
  });

  test('layer 1 with functions for only some of the items: the others are unknown by name, and the answer does not become ready', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_compile_19',
      jump_host: JUMP_OK,
      auto_fix_checks: readsInOrder().filter((spec) => spec.key === 'framework_mirror' || spec.key === 'excel_contract'),
      check_result_channel: channelAnswers,
      ...EVERYTHING_READ,
    });
    assert.equal(report.ready, false);
    assert.deepEqual(report.findings.filter((f) => f.unknown_from_checker_error).map((f) => f.key).sort(), ['excel_template', 'framework_projection']);
    assert.equal(report.findings.find((f) => f.key === 'framework_mirror')?.severity, '正常');
  });

  test('layer 1 without what Circle read of the jump host: the jump host item is unknown, not ready; with it, the item is read as before', async () => {
    const { bed } = storeWithBed();
    const full = { ...EVERYTHING_READ, bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19' as const, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers };
    const without = await runAutomationPrecheck(full);
    const missing = without.findings.find((f) => f.key === 'jumphost');
    assert.equal(missing?.unknown_from_checker_error, true);
    assert.match(missing?.evidence ?? '', /^Not known: /);
    assert.equal(without.ready, false);
    const given = await runAutomationPrecheck({ ...full, jump_host: JUMP_OK });
    assert.equal(given.findings.find((f) => f.key === 'jumphost')?.severity, '正常');
    assert.equal(given.ready, true);
  });

  test('layer 2 without a function to read what the devices hold: the scan is unknown and not ready; with a function that finds nothing it is normal; one that fails stays unknown', async () => {
    const { bed } = storeWithBed();
    const without = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6' });
    assert.equal(without.ready, false);
    const scan = without.findings.find((f) => f.key === 'bed_residual_scan');
    assert.equal(scan?.unknown_from_checker_error, true);
    assert.equal(scan?.severity, '严重问题');
    assert.deepEqual(without.residual_cleanup, { detected: false, known_ledger_items: [], foreign_items_to_clear: [], user_confirmed: false });
    assert.equal(residualReadUnknown(without), true);

    const empty = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6', bed_probe: FOUR_READINGS, check_residuals: async () => [] });
    assert.equal(empty.ready, true);
    assert.equal(empty.findings.find((f) => f.key === 'bed_residual_scan')?.severity, '正常');
    assert.equal(residualReadUnknown(empty), false);

    const failing = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_bed_6',
      check_residuals: async () => {
        throw new Error('合成异常的自由文字 /srv/story/keys/runner.pem');
      },
    });
    assert.equal(failing.ready, false);
    assert.equal(residualReadUnknown(failing), true);
    assert.equal(JSON.stringify(failing).includes('/srv/story'), false, 'rule 7: the exception text is not echoed');
  });

  test('layer 2: what an earlier clearing left standing is listed, and it never makes the scan known', async () => {
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: makeBed(), rules_identity_sha256: 'a'.repeat(64) });
    const bed = store.getRaw('bed-precheck-1')!;
    bed.residual_items = ['lb0: acl old_left'];
    const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6' });
    assert.deepEqual(report.residual_cleanup.foreign_items_to_clear, ['lb0: acl old_left']);
    assert.equal(residualReadUnknown(report), true);
    assert.equal(report.ready, false);
  });

  test('layer 1 does not ask for the scan of what the devices hold (it is not one of its items), but one that is made and fails is unknown', async () => {
    const { bed } = storeWithBed();
    const base = { ...EVERYTHING_READ, bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19' as const, jump_host: JUMP_OK, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers };
    const none = await runAutomationPrecheck(base);
    assert.equal(none.ready, true);
    assert.equal(residualReadUnknown(none), false);
    const failing = await runAutomationPrecheck({
      ...base,
      check_residuals: async () => {
        throw new Error('unreadable');
      },
    });
    assert.equal(failing.ready, false);
    assert.equal(residualReadUnknown(failing), true);
  });

  test('a check that was told its own runner failed is unknown for the scan too', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6', check_residuals: async () => [], checker_error: 'gateway exited 1' });
    assert.equal(report.ready, false);
    assert.equal(residualReadUnknown(report), true);
  });

  test('layer 3: a check the call says nothing about is unknown; one it reports is read as before; a function that answers makes all four known', async () => {
    const { bed } = storeWithBed();
    const nothing = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_workbook_4' });
    assert.equal(nothing.ready, false);
    assert.deepEqual(nothing.findings.map((f) => f.key).sort(), ['cleanup_paired', 'device_keys_bound', 'test_commands_non_empty', 'variables_resolved']);
    assert.ok(nothing.findings.every((f) => f.unknown_from_checker_error === true && f.severity === '严重问题'));

    const one = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_workbook_4', workbook_probe: { test_commands_non_empty: true } });
    assert.equal(one.findings.find((f) => f.key === 'test_commands_non_empty')?.severity, '正常');
    assert.deepEqual(one.findings.filter((f) => f.unknown_from_checker_error).map((f) => f.key).sort(), ['cleanup_paired', 'device_keys_bound', 'variables_resolved']);
    assert.equal(one.ready, false);

    const answered = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_workbook_4',
      workbook_probe: { check_workbook: async () => ({ test_commands_non_empty: true, device_keys_bound: true, variables_resolved: true, cleanup_paired: true }) },
    });
    assert.equal(answered.ready, true);
    assert.ok(answered.findings.every((f) => f.severity === '正常'));
  });

  test('the cleanup helper does not call a device clean when something is there and none of it was approved', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_bed_6',
      check_residuals: async () => [{ device: 'lb0', foreign_items: ['acl temp_11'] }],
      residual_user_confirmed: true,
    });
    let cleared = 0;
    const outcome = await executeResidualCleanupWithRecheck({
      report,
      approvedItems: [],
      clearFn: async () => {
        cleared += 1;
      },
      recheckResiduals: async () => [],
    });
    assert.equal(outcome.ok, false);
    assert.equal(cleared, 0);
    assert.deepEqual(outcome.remaining, ['lb0: acl temp_11']);
    assert.deepEqual(outcome.cleared, []);
  });
});

/** What a set of devices holds from before, with the three functions of the component that read it, clear it and read it again. */
function devicesHolding(initial: Record<string, string[]>, options: { clearWorks?: boolean } = {}) {
  const held = structuredClone(initial);
  const calls = { reads: 0, clears: [] as string[][], rereads: 0 };
  const observe = () =>
    Object.entries(held)
      .filter(([, items]) => items.length > 0)
      .map(([device, items]) => ({ device, foreign_items: [...items] }));
  const probe: PrecheckProbeInput = {
    layer: 'pre_dispatch_bed_6',
    check_residuals: async () => {
      calls.reads += 1;
      return observe();
    },
    clear_residuals: async (items) => {
      calls.clears.push([...items]);
      if (options.clearWorks === false) return;
      for (const item of items) {
        const at = item.indexOf(': ');
        held[item.slice(0, at)] = (held[item.slice(0, at)] ?? []).filter((one) => one !== item.slice(at + 2));
      }
    },
    recheck_residuals: async () => {
      calls.rereads += 1;
      return observe();
    },
  };
  return { held, calls, probe };
}

const COLLEAGUE: CallerIdentity = { user_id: 'usr_colleague', display_name: '同事乙', teams: ['tm_net'], is_admin: false };
const ALL_LEFT = ['lb0: acl temp_11', 'lb0: route static 192.0.2.128/26', 'client0: alias demo'];
const LEFT_OVER = { lb0: ['acl temp_11', 'route static 192.0.2.128/26'], client0: ['alias demo'] };

describe('automation-platform bed/precheck and bed/clean: unknown when unread, and a clearing only on what he was shown (S11-1, S11-7)', () => {
  test('bed/precheck of a component with no function to read the devices names the items it could not read and is not ready, at both layers', async () => {
    const { store } = storeWithBed();
    for (const layer of ['pre_compile_19', 'pre_dispatch_bed_6'] as const) {
      const told = await store.precheck(OWNER, { bed_id: 'bed-precheck-1', probe: { layer, jump_host: JUMP_OK } });
      assert.equal(told.ok, true);
      if (!told.ok) return;
      assert.equal(told.data.ready, false, layer);
      assert.match(told.text, /is not ready: there is no result for /);
      assert.equal(told.text.includes('passed the precheck'), false, 'a start that is not known is not said to pass: ' + layer);
    }
  });

  test('bed/precheck takes nobody\'s word that the user agreed: leftovers stay not ready, and the report says nobody confirmed', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    const told = await store.precheck(OWNER, { bed_id: 'bed-precheck-1', probe: { ...devices.probe, residual_user_confirmed: true, residual_cleanup_confirmed: true } });
    assert.equal(told.ok, true);
    if (!told.ok) return;
    assert.equal(told.data.ready, false);
    assert.equal((told.data.residual_cleanup as { user_confirmed: boolean }).user_confirmed, false);
    assert.deepEqual(devices.calls.clears, []);
  });

  test('bed/clean of a component with no function to read the devices: asked or agreed, it says unknown, clears nothing and never says clean', async () => {
    const { store } = storeWithBed();
    for (const input of [{}, { confirmed: true }, { confirmed: true, approved_items: ALL_LEFT }]) {
      const told = await store.clean(OWNER, { bed_id: 'bed-precheck-1', ...input, probe: { layer: 'pre_dispatch_bed_6' } });
      assert.equal(told.ok, false, JSON.stringify(input));
      if (told.ok) return;
      assert.equal(told.code, 'temporarily_unavailable');
      assert.match(told.text, /not known/);
      assert.equal(told.text.includes('is clean'), false);
      assert.equal(told.data?.ready, false);
      assert.deepEqual(told.data?.cleared, []);
    }
  });

  test('bed/clean when the devices cannot be read (the read fails): unknown, not clean, nothing cleared, and the exception text is not echoed', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    const told = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      approved_items: ALL_LEFT,
      probe: {
        ...devices.probe,
        check_residuals: async () => {
          throw new Error('合成异常的自由文字 /srv/story/keys/runner.pem synthetic-secret-7f3a91c2d4e5');
        },
      },
    });
    assert.equal(told.ok, false);
    assert.match(told.text, /not known/);
    assert.equal(told.text.includes('/srv/story'), false);
    assert.equal(told.text.includes('synthetic-secret'), false);
    assert.deepEqual(devices.calls.clears, []);
  });

  test('bed/clean says clean only when the devices were read and held nothing', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding({});
    const told = await store.clean(OWNER, { bed_id: 'bed-precheck-1', probe: { ...devices.probe, bed_probe: FOUR_READINGS } });
    assert.equal(told.ok, true);
    if (!told.ok) return;
    assert.equal(told.data.ready, true);
    assert.match(told.text, / is clean\. There is nothing to clear\./);
    assert.equal(devices.calls.reads, 1);
    // The devices are clean, and the start is still not let go on while the four readings were not brought: clean is not ready.
    const noReadings = await store.clean(OWNER, { bed_id: 'bed-precheck-1', probe: devices.probe });
    assert.equal(noReadings.ok, true);
    if (!noReadings.ok) return;
    assert.match(noReadings.text, / is clean\. There is nothing to clear\./);
    assert.equal(noReadings.data.ready, false);
    assert.deepEqual((noReadings.data.findings as PrecheckFinding[]).filter((f) => f.unknown_from_checker_error).map((f) => f.key).sort(), FOUR_KEYS);
  });

  test('bed/clean with only "he agreed" and nothing ever shown to him clears nothing and answers with the list to show him', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    const told = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(told.ok, false);
    if (told.ok) return;
    assert.equal(told.code, 'invalid_parameters');
    assert.deepEqual(devices.calls.clears, [], 'nothing was cleared');
    assert.deepEqual(devices.held, LEFT_OVER, 'the devices are as they were');
    const residual = told.data?.residual_cleanup as { known_ledger_items: string[]; foreign_items_to_clear: string[]; user_confirmed: boolean };
    assert.deepEqual([...residual.known_ledger_items, ...residual.foreign_items_to_clear].sort(), [...ALL_LEFT].sort(), 'the answer lists what has to be shown to him');
    assert.equal(residual.user_confirmed, false, 'what the call said is not an agreement to what was never shown');
    assert.equal(told.data?.ready, false);
    assert.match(told.text, /the user was told of nothing/);

    // The answer to that call is no disclosure either: saying "agreed" again, still with nothing shown, clears nothing again.
    const again = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(again.ok, false);
    assert.deepEqual(devices.calls.clears, []);
  });

  test('a clearing goes with what he was shown: the list in the call, or what his own earlier answer said, and only that', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    // His own read told him the three items; then a fourth appears.
    const shown = await store.precheck(OWNER, { bed_id: 'bed-precheck-1', probe: devices.probe });
    assert.equal(shown.ok, true);
    devices.held.lb0!.push('acl added_after_it_was_shown');
    const cleared = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(cleared.ok, false, 'one item was never shown to him, so the devices are not clean');
    assert.deepEqual(devices.calls.clears, [ALL_LEFT], 'the three shown items, and not the fourth');
    assert.deepEqual(devices.held, { lb0: ['acl added_after_it_was_shown'], client0: [] });
    if (cleared.ok) return;
    assert.deepEqual(cleared.data?.remaining, ['lb0: acl added_after_it_was_shown']);

    // What was shown is used up by the clearing: a new "agreed" with nothing shown since clears nothing.
    const next = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(next.ok, false);
    assert.equal(devices.calls.clears.length, 1);
  });

  test('what one member was told is not what another may clear on: the disclosure is the member\'s own', async () => {
    const { store } = storeWithBed();
    store.share(OWNER, { bed_id: 'bed-precheck-1', target_kind: 'team', target_id: 'tm_net', op: 'grant' });
    const devices = devicesHolding(LEFT_OVER);
    const toColleague = await store.precheck(COLLEAGUE, { bed_id: 'bed-precheck-1', probe: devices.probe });
    assert.equal(toColleague.ok, true, 'the colleague may read the environment: it is shared with his team');
    const byOwner = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(byOwner.ok, false, 'the owner was shown nothing: what the colleague was told is not his');
    assert.deepEqual(devices.calls.clears, []);
    const toOwner = await store.precheck(OWNER, { bed_id: 'bed-precheck-1', probe: devices.probe });
    assert.equal(toOwner.ok, true);
    const cleared = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, probe: devices.probe });
    assert.equal(cleared.ok, true);
    assert.deepEqual(devices.held, { lb0: [], client0: [] });
  });

  test('a list in the call that is empty or names nothing the devices hold clears nothing, is not clean, and leaves the remembered leftovers alone', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    for (const approved of [[], ['lb0: acl something_else_that_was_shown']]) {
      const told = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, approved_items: approved, probe: devices.probe });
      assert.equal(told.ok, false, JSON.stringify(approved));
      if (told.ok) return;
      assert.equal(told.code, 'invalid_parameters');
      assert.deepEqual(told.data?.remaining, ALL_LEFT);
    }
    assert.deepEqual(devices.calls.clears, []);
    assert.deepEqual(store.getRaw('bed-precheck-1')?.residual_items, [], 'what is held on the registration is not wiped by a call that cleared nothing');
  });

  test('a clearing that does not take, or whose reading again fails, is not clean, and an exception text is not echoed', async () => {
    const { store } = storeWithBed();
    const stuck = devicesHolding(LEFT_OVER, { clearWorks: false });
    const notTaken = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, approved_items: ALL_LEFT, probe: stuck.probe });
    assert.equal(notTaken.ok, false);
    assert.deepEqual(notTaken.ok ? [] : notTaken.data?.remaining, ALL_LEFT);
    assert.deepEqual(stuck.calls.clears, [ALL_LEFT]);

    const leaky = devicesHolding(LEFT_OVER);
    const broken = await store.clean(OWNER, {
      bed_id: 'bed-precheck-1',
      confirmed: true,
      approved_items: ALL_LEFT,
      probe: {
        ...leaky.probe,
        clear_residuals: async () => {
          throw new Error('合成异常的自由文字 /srv/story/keys/runner.pem synthetic-secret-7f3a91c2d4e5');
        },
      },
    });
    assert.equal(broken.ok, false);
    assert.match(broken.text, /not known/);
    assert.equal(broken.text.includes('/srv/story'), false);
    assert.equal(broken.text.includes('synthetic-secret'), false);
  });

  test('a component that can read the devices but has no way to clear them or read them again says so and clears nothing', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    const readOnly: PrecheckProbeInput = { layer: 'pre_dispatch_bed_6', check_residuals: devices.probe.check_residuals };
    const told = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, approved_items: ALL_LEFT, probe: readOnly });
    assert.equal(told.ok, false);
    assert.match(told.text, /has no way to clear the devices, or none to read them again\. Nothing was cleared/);
    assert.deepEqual(devices.held, LEFT_OVER);
  });
});

// ---------------------------------------------------------------------------------------------------------------- an item is fine only on a reading

describe('automation-platform: an item is fine only on a reading, and the whole list is accounted for (rule 9; S11-1)', () => {
  test('unobserved health blocks readiness without reporting a confirmed device fault', async () => {
    const { bed } = storeWithBed();
    const target = bed.inventory.devices[0]!;
    const run = () => runAutomationPrecheck({ bed_id: bed.inventory.bed_id, bed, layer: 'pre_dispatch_bed_6', bed_probe: FOUR_READINGS, check_residuals: async () => [] });
    target.health = 'unknown';
    const unknown = await run();
    assert.equal(unknown.ready, false);
    assert.deepEqual(unknown.findings.filter(f => f.unknown_from_checker_error).map(f => [f.key, f.device]), [['device_health', target.name]]);
    for (const health of ['degraded', 'unreachable'] as const) {
      target.health = health;
      const fault = await run();
      assert.equal(fault.ready, false);
      const finding = fault.findings.find(f => f.key === 'device_health' && f.device === target.name);
      assert.equal(finding?.severity, '严重问题');
      assert.ok(!finding?.unknown_from_checker_error);
    }
    target.health = 'healthy';
    assert.equal((await run()).ready, true);
  });

  test('an absent installed build stays unknown while a known mismatch still blocks dispatch', async () => {
    const { bed } = storeWithBed();
    const target = bed.inventory.devices[0]!;
    const run = () => runAutomationPrecheck({ bed_id: bed.inventory.bed_id, bed, layer: 'pre_dispatch_bed_6', bed_probe: FOUR_READINGS, check_residuals: async () => [] });
    for (const value of [undefined, '', ' ']) {
      if (value === undefined) delete target.installed_build;
      else target.installed_build = value;
      const unknown = await run();
      assert.equal(unknown.ready, false);
      assert.deepEqual(unknown.findings.filter(f => f.unknown_from_checker_error).map(f => [f.key, f.device]), [['bed_device_build', target.name]]);
    }
    target.installed_build = 'Rel_SYN_OLD';
    const mismatch = await run();
    assert.equal(mismatch.ready, false);
    const finding = mismatch.findings.find(f => f.key === 'bed_device_build' && f.device === target.name);
    assert.equal(finding?.severity, '严重问题');
    assert.ok(!finding?.unknown_from_checker_error);
    target.installed_build = FOUR_READINGS.target_build;
    assert.equal((await run()).ready, true);
  });

  test('layer 2: the four items that are set against a reading are unknown when the call carries nothing to compare, each by name with what is missing and the next step that can be carried out; the interface addresses are read from the registration', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6', check_residuals: async () => [] });
    assert.equal(report.ready, false);
    const unread = report.findings.filter((f) => f.unknown_from_checker_error === true);
    assert.deepEqual(unread.map((f) => f.key).sort(), FOUR_KEYS);
    for (const finding of unread) {
      assert.equal(finding.severity, '严重问题');
      assert.equal(finding.remediation_kind, 'human_action', 'nothing that was not read can be repaired by itself: ' + finding.key);
      assert.match(finding.evidence, /^Not known: the call does not /, finding.key);
      assert.match(finding.next_action, /un the precheck again with .* in probe\./, 'a step that can be carried out, not a direction: ' + finding.key);
    }
    assert.equal(report.findings.find((f) => f.key === 'bed_interface_addresses')?.severity, '正常');
    assert.deepEqual(report.findings.filter((f) => FOUR_KEYS.includes(f.key) && f.severity === '正常'), []);
    const screen = formatAutomationPrecheckReport(report);
    assert.match(screen, /not known, so not ready/);
    assert.equal(screen.includes('passed'), false);
    for (const key of FOUR_KEYS) assert.equal(screen.includes(key), false, 'rule 8: no internal key on the screen: ' + key);

    // Control: the same call with the four readings reads them, and the start is ready.
    const control = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6', bed_probe: FOUR_READINGS, check_residuals: async () => [] });
    assert.equal(control.ready, true);
    assert.deepEqual(control.findings.filter((f) => f.unknown_from_checker_error), []);
    assert.deepEqual(control.findings.filter((f) => FOUR_KEYS.includes(f.key)).map((f) => f.severity), ['正常', '正常', '正常', '正常']);
  });

  test('a missing target build is unknown even when another device matches', async () => {
    const { bed } = storeWithBed();
    const target = bed.inventory.devices.find(d => d.dispatch_target)!;
    const devices = [target, { ...target, name: 'lb1', installed_build: undefined, management_ip: '192.0.2.22', interfaces: ['192.0.2.22/26'] }];
    const report = await runAutomationPrecheck({
      bed_id: bed.inventory.bed_id, bed: { ...bed, inventory: { ...bed.inventory, devices } },
      layer: 'pre_dispatch_bed_6', bed_probe: FOUR_READINGS, check_residuals: async () => [],
    });
    const builds = report.findings.filter(f => f.key === 'bed_device_build');
    assert.equal(report.ready, false);
    assert.deepEqual(builds.map(f => [f.device, f.severity, f.unknown_from_checker_error === true]),
      [[target.name, '正常', false], ['lb1', '严重问题', true]]);
  });

  test('layer 2: each of the four is read for itself: with one reading given, that item is read and the other three stay unknown', async () => {
    const { bed } = storeWithBed();
    const readings: Record<string, Record<string, unknown>> = {
      bed_device_build: { target_build: FOUR_READINGS.target_build },
      bed_free_ips: { free_ip_pool: FOUR_READINGS.free_ip_pool },
      bed_executor_rules_match: { executor_rules_match: true },
      bed_rules_identity: { observed_rules_identity_sha256: FOUR_READINGS.observed_rules_identity_sha256 },
    };
    for (const [given, bedProbe] of Object.entries(readings)) {
      const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer: 'pre_dispatch_bed_6', bed_probe: bedProbe, check_residuals: async () => [] });
      assert.equal(report.ready, false, given);
      assert.deepEqual(report.findings.filter((f) => f.unknown_from_checker_error).map((f) => f.key).sort(), FOUR_KEYS.filter((key) => key !== given), given);
      assert.ok(report.findings.filter((f) => f.key === given).every((f) => f.severity === '正常'), given + ' is read and in order');
    }
  });

  test('layer 2: a reading that is given is set against what it is for: an empty pool, rules that do not match, another build and another identity are problems, not unknown', async () => {
    const { bed } = storeWithBed();
    const report = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_bed_6',
      bed_probe: { target_build: 'Rel_SYN_9_9', free_ip_pool: [], executor_rules_match: false, observed_rules_identity_sha256: 'b'.repeat(64) },
      check_residuals: async () => [],
    });
    assert.deepEqual(report.findings.filter((f) => f.unknown_from_checker_error), []);
    assert.deepEqual(report.findings.filter((f) => FOUR_KEYS.includes(f.key)).map((f) => [f.key, f.severity]).sort(), [
      ['bed_device_build', '严重问题'],
      ['bed_executor_rules_match', '严重问题'],
      ['bed_free_ips', '严重问题'],
      ['bed_rules_identity', '严重问题'],
    ]);
    assert.equal(report.ready, false);
  });

  test('layer 2: a problem reading of a named service states the reading and carries no next step, and the report lists each finding up to its step or else up to its evidence', async () => {
    const reference = 'src:' + 'a'.repeat(64);
    const store = new AutomationPlatformStore();
    store.register(OWNER, {
      inventory: makeBed({
        services: [
          { name: 'input', application: 'file', proto: 'local', host: 'lb0', ip: '192.0.2.20', port: 0, file: { path: '/sample.txt', bytes: 320, sha256: 'b'.repeat(64) } },
          { name: 'peer', application: 'telnet', proto: 'tcp', host: 'client0', ip: '192.0.2.10', port: 1024 },
        ],
      }),
      rules_identity_sha256: 'a'.repeat(64),
    });
    const report = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed: store.getRaw('bed-precheck-1')!,
      layer: 'pre_dispatch_bed_6',
      bed_probe: {
        target_build: 'Rel_SYN_9_9', free_ip_pool: [], executor_rules_match: false, observed_rules_identity_sha256: 'b'.repeat(64),
        // The device refuses the protocol of the local file, and the network service does not answer.
        read_service: async (service) => service.proto === 'local' ? { ok: false, available: false, rejectedProtocols: ['file'], reference } : { available: false, reference },
      },
      check_residuals: async () => [],
    });
    const problems = report.findings.filter((f) => f.severity === '严重问题');
    assert.deepEqual(problems.filter((f) => f.next_action === '').map((f) => f.key), ['bed_service', 'bed_service']);
    assert.ok(problems.some((f) => f.next_action !== ''), 'the other problems of the same report carry a step');
    const lines = formatAutomationPrecheckReport(report).split('\n');
    for (const finding of problems) {
      const line = lines.find((one) => one.includes(finding.evidence));
      assert.ok(line !== undefined, finding.key);
      assert.ok(line.endsWith((finding.next_action === '' ? finding.evidence : finding.next_action) + '.'), finding.key + ': ' + line);
    }
  });

  test('layer 2: the identity the gateway shows has nothing to be set against when neither the registration nor the call carries the one that is needed: unknown, with what is missing', async () => {
    const store = new AutomationPlatformStore();
    store.register(OWNER, { inventory: makeBed() });
    const bed = store.getRaw('bed-precheck-1')!;
    assert.equal(bed.rules_identity_sha256, null);
    const withoutNeeded = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_bed_6',
      bed_probe: { ...FOUR_READINGS },
      check_residuals: async () => [],
    });
    const identity = withoutNeeded.findings.find((f) => f.key === 'bed_rules_identity');
    assert.equal(identity?.unknown_from_checker_error, true);
    assert.match(identity?.evidence ?? '', /neither the registration nor the call has the rules identity that is needed/);
    assert.equal(withoutNeeded.ready, false);
    const withNeeded = await runAutomationPrecheck({
      bed_id: 'bed-precheck-1',
      bed,
      layer: 'pre_dispatch_bed_6',
      bed_probe: { ...FOUR_READINGS, expected_rules_identity_sha256: 'a'.repeat(64) },
      check_residuals: async () => [],
    });
    assert.equal(withNeeded.findings.find((f) => f.key === 'bed_rules_identity')?.severity, '正常');
    assert.equal(withNeeded.ready, true);
  });

  test('layer 1: all nineteen items of the list are in the answer; the ten of the knowledge side that nobody handed in are named as not checked here, with who checks them, and the start is not ready', async () => {
    const { bed } = storeWithBed();
    const base = { bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19' as const, jump_host: JUMP_OK, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers, serial_reset_configured: true };
    const report = await runAutomationPrecheck(base);
    const listOfNineteen = [
      'jumphost', 'framework_mirror', 'framework_projection', 'excel_template', 'excel_contract', 'command_tree', 'projection_catalog_freshness',
      'criterion_manual_anchors', 'spec_active', 'footprints', 'manual_cli', 'manual_sync_state', 'manual_catalog', 'manual_backfill_receipt',
      'markdown', 'device_env', 'serial_reset_channel', 'web_terminal_env', 'result_channel',
    ];
    assert.deepEqual(listOfNineteen.filter((key) => !report.findings.some((f) => f.key === key)), []);
    assert.equal(report.ready, false);
    const notChecked = report.findings.filter((f) => f.unknown_from_checker_error === true);
    assert.deepEqual(notChecked.map((f) => f.key).sort(), [...KNOWLEDGE_SIDE_ITEMS].sort());
    for (const finding of notChecked) {
      assert.equal(finding.owner_component, 'knowledge_flow', 'the answer names who checks it: ' + finding.key);
      assert.equal(finding.severity, '严重问题');
      assert.equal(finding.remediation_kind, 'human_action', 'nothing here repairs it: ' + finding.key);
      assert.equal(finding.title_zh, PRECHECK_ITEM_TITLES[finding.key]);
      assert.match(finding.evidence, /^Not known: the knowledge side checks this, and its result was not handed in/, finding.key);
      assert.match(finding.next_action, /^Get the result of the knowledge side and run the precheck again with it in probe\.extra_findings/, 'a step that can be carried out: ' + finding.key);
    }
    const screen = formatAutomationPrecheckReport(report);
    assert.match(screen, /not known, so not ready/);
    for (const key of KNOWLEDGE_SIDE_ITEMS) {
      assert.equal(screen.includes(key), false, 'rule 8: no internal key on the screen: ' + key);
      assert.ok(screen.includes(PRECHECK_ITEM_NAMES[key]!), 'the name is in the text: ' + key);
    }
    assert.equal(screen.includes('knowledge_flow'), false);

    // Control: everything read and the knowledge side's ten handed in: ready, and nothing is unknown.
    const control = await runAutomationPrecheck({ ...base, extra_findings: KNOWLEDGE_CHECKED });
    assert.equal(control.ready, true);
    assert.deepEqual(control.findings.filter((f) => f.unknown_from_checker_error), []);
    assert.deepEqual(listOfNineteen.filter((key) => !control.findings.some((f) => f.key === key)), []);
    assert.equal(control.findings.filter((f) => f.key === 'command_tree').length, 1, 'what was handed in is not added to twice');
  });

  test('layer 1: what the knowledge side hands in stands as it said it (a problem it found blocks); an item it did not hand in stays not checked, and another owner\'s finding does not stand for it', async () => {
    const { bed } = storeWithBed();
    const base = { bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19' as const, jump_host: JUMP_OK, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers, serial_reset_configured: true };
    const problem: PrecheckFinding = { ...KNOWLEDGE_CHECKED[0]!, severity: '严重问题', evidence: '合成：命令树读不到', next_action: '合成：同步这个版本的命令树' };
    const withProblem = await runAutomationPrecheck({ ...base, extra_findings: [problem, ...KNOWLEDGE_CHECKED.slice(1)] });
    assert.equal(withProblem.ready, false);
    assert.deepEqual(withProblem.findings.filter((f) => f.severity === '严重问题').map((f) => f.key), ['command_tree']);
    assert.deepEqual(withProblem.findings.filter((f) => f.unknown_from_checker_error), []);

    const partial = await runAutomationPrecheck({ ...base, extra_findings: KNOWLEDGE_CHECKED.filter((f) => f.key !== 'spec_active') });
    assert.equal(partial.ready, false);
    assert.deepEqual(partial.findings.filter((f) => f.unknown_from_checker_error).map((f) => f.key), ['spec_active']);

    // A finding of this component's own about a knowledge item, or of nobody's, is not the knowledge side's word.
    const notTheirs = KNOWLEDGE_CHECKED.map((f) => (f.key === 'markdown' ? { ...f, owner_component: 'automation_platform' as const } : f));
    const claimed = await runAutomationPrecheck({ ...base, extra_findings: notTheirs });
    assert.equal(claimed.ready, false);
    assert.deepEqual(claimed.findings.filter((f) => f.unknown_from_checker_error).map((f) => f.key), ['markdown']);
  });

  test('layer 1: the serial reset channel is unknown when the call says nothing of it, a warning that does not block when it is read as not set up, and the web terminal never applies', async () => {
    const { bed } = storeWithBed();
    const base = { ...EVERYTHING_READ, bed_id: 'bed-precheck-1', bed, layer: 'pre_compile_19' as const, jump_host: JUMP_OK, auto_fix_checks: readsInOrder(), check_result_channel: channelAnswers };
    const { serial_reset_configured: _unused, ...withoutSerial } = base;
    const unread = await runAutomationPrecheck(withoutSerial);
    const serial = unread.findings.find((f) => f.key === 'serial_reset_channel');
    assert.equal(serial?.unknown_from_checker_error, true);
    assert.match(serial?.evidence ?? '', /^Not known: the call does not say whether the reset over the serial port is set up/);
    assert.equal(unread.ready, false);
    assert.equal(unread.findings.find((f) => f.key === 'web_terminal_env')?.owner_component, 'not_applicable', 'it is in the answer whatever the call says');

    const notSetUp = await runAutomationPrecheck({ ...base, serial_reset_configured: false });
    assert.equal(notSetUp.findings.find((f) => f.key === 'serial_reset_channel')?.severity, '警告');
    assert.equal(notSetUp.ready, true, 'read and not set up, it only warns');
    const setUp = await runAutomationPrecheck(base);
    assert.equal(setUp.findings.find((f) => f.key === 'serial_reset_channel')?.severity, '正常');
    assert.equal(setUp.ready, true);
  });

  test('the layers that do not list the knowledge side do not name it: layer 2 and layer 3 answers carry none of the ten', async () => {
    const { bed } = storeWithBed();
    for (const layer of ['pre_dispatch_bed_6', 'pre_dispatch_workbook_4'] as const) {
      const report = await runAutomationPrecheck({ bed_id: 'bed-precheck-1', bed, layer });
      assert.deepEqual(report.findings.filter((f) => (KNOWLEDGE_SIDE_ITEMS as readonly string[]).includes(f.key)), [], layer);
    }
  });

  test('bed/clean keeps the readings the call carried: after a clearing the answer is ready when the devices read clean and the four readings were brought', async () => {
    const { store } = storeWithBed();
    const devices = devicesHolding(LEFT_OVER);
    const cleared = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, approved_items: ALL_LEFT, probe: { ...devices.probe, bed_probe: FOUR_READINGS } });
    assert.equal(cleared.ok, true);
    if (!cleared.ok) return;
    assert.equal(cleared.data.ready, true);
    assert.deepEqual((cleared.data.findings as PrecheckFinding[]).filter((f) => f.unknown_from_checker_error), []);
    const again = devicesHolding(LEFT_OVER);
    const withoutReadings = await store.clean(OWNER, { bed_id: 'bed-precheck-1', confirmed: true, approved_items: ALL_LEFT, probe: again.probe });
    assert.equal(withoutReadings.ok, true);
    if (!withoutReadings.ok) return;
    assert.equal(withoutReadings.data.ready, false, 'cleared, and the four items were still not read');
  });
});
