// Generic two-layer precheck engine for automation-platform (11-3), enforcing all 9 InfoTest rules.
// Strict compliance: read-only by default, non-fail-fast across all items/devices, 4 severities,
// concrete AUTO_FIX_REGISTRY bindings, sanitized structured evidence, single Chinese title table,
// and explicit user-confirmation + re-read gate for residual cleanup (S11-7).
// Not read is not known (rule 9): an item that needs a reading function and has none, or whose reading fails, is reported
// unknown (severity 严重问题, unknown_from_checker_error) and blocks readiness; it is never shown as normal or as clean.
import { formatCallError } from '../../../contracts/generated/protocol.ts';
import { isNamedService, type BedService, type EnvironmentPrecheckReport, type NamedBedService, type PrecheckFinding, type StoredBedRecord } from './types.ts';

export const ENV_PRECHECK_SCHEMA = 'env-precheck-contract@1' as const;
export const PRECHECK_CHECKLIST_VERSION = 'infotest-1127-v1' as const;

export const PRECHECK_SEVERITIES = ['正常', '提示', '警告', '严重问题'] as const;
export type PrecheckSeverity = (typeof PRECHECK_SEVERITIES)[number];

export const PRECHECK_REMEDIATION_KINDS = ['auto_fix', 'human_action', 'notify_only'] as const;
export type PrecheckRemediationKind = (typeof PRECHECK_REMEDIATION_KINDS)[number];

export const PRECHECK_LAYERS = ['pre_compile_19', 'pre_dispatch_bed_6', 'pre_dispatch_workbook_4'] as const;
export type PrecheckLayer = (typeof PRECHECK_LAYERS)[number];

export const PRECHECK_OWNER_COMPONENTS = ['automation_platform', 'knowledge_flow', 'not_applicable'] as const;
export type PrecheckOwnerComponent = (typeof PRECHECK_OWNER_COMPONENTS)[number];

/** Single authoritative Chinese display title table (Rule #8: internal keys stay off screen). */
export const PRECHECK_ITEM_TITLES: Readonly<Record<string, string>> = {
  // Layer 1 (pre_compile_19: aligned 1:1 with Circle src/env_precheck.ts)
  jumphost: '跳板机凭据与主机密钥',
  framework_mirror: '自动化框架源码镜像',
  framework_projection: '框架与运行器规则身份',
  excel_template: '自动化用例运行模板',
  excel_contract: '自动化用例函数契约',
  device_env: '设备管理地址与登录凭据',
  device_health: '设备运行健康状态',
  serial_reset_channel: '串口复位通道',
  web_terminal_env: '网页终端环境（改用本地终端，不适用）',
  result_channel: '测试执行结果回读通道',
  // The ten items of the list that read the knowledge of the product (the commands, the manuals, the spec, the files): the knowledge
  // side checks them, and this component only names them when nobody handed in what was read.
  command_tree: '命令树',
  projection_catalog_freshness: '命令树派生数据的时新性',
  criterion_manual_anchors: '判据规则的手册引文',
  spec_active: '产品规格书',
  footprints: '已验证的命令事实库',
  manual_cli: '产品手册正文',
  manual_sync_state: '手册同步成功的记录',
  manual_catalog: '手册目录索引',
  manual_backfill_receipt: '命令事实回填的完整性',
  markdown: '产品和测试知识文件',
  // Shared Layer 2 checks
  device_version: '设备软件版本检查',
  residual_config: '设备残留配置检查',
  workbook_case_preflight: '测试执行前逐用例配置与连通检查',
  // Layer 2: pre_dispatch_bed_6
  bed_service: '对端服务与测试文件',
  bed_device_build: '设备在装构建与目标构建检查',
  bed_free_ips: '网段空闲地址池检查',
  bed_interface_addresses: '接口地址非空与无重复检查',
  bed_residual_scan: '全量设备残留扫描',
  bed_executor_rules_match: '执行器规则与设备清单匹配',
  bed_rules_identity: '网关运行器规则身份检查',
  // Layer 2: pre_dispatch_workbook_4
  test_commands_non_empty: '工作簿测试命令非空检查',
  device_keys_bound: '工作簿设备引用绑定检查',
  variables_resolved: '工作簿变量引用解析检查',
  cleanup_paired: '工作簿前置与逆清理配对检查',
  // Runtime fallback
  precheck_runner: '预检查执行器状态',
};

export interface AutoFixExecutionContext {
  bed_id: string;
  key: 'framework_mirror' | 'framework_projection' | 'excel_template' | 'excel_contract';
  customExecutor?: () => Promise<{ ok: boolean; detail?: string }>;
}

export interface AutoFixRegistration {
  action_id: string;
  target: string;
  summary_zh: string;
  fix: (ctx: AutoFixExecutionContext) => Promise<{ ok: boolean; evidence: string }>;
}

function makeRegistryFix(
  actionId: string,
  successSummary: string,
): AutoFixRegistration['fix'] {
  return async (ctx) => {
    if (ctx.customExecutor) {
      try {
        const outcome = await ctx.customExecutor();
        return {
          ok: outcome.ok,
          evidence: outcome.detail ?? (outcome.ok ? successSummary : `自动修复动作 ${actionId} 执行未通过`),
        };
      } catch (error) {
        const errorType = error instanceof Error && error.name ? error.name : 'RepairError';
        return {
          ok: false,
          evidence: `环境未知：自动修复动作执行异常（${errorType}）`,
        };
      }
    }
    return {
      ok: false,
      evidence: `自动修复动作 ${actionId} 未提供可执行修复回调`,
    };
  };
}

/** Rule #5: authoritative registry binding every `auto_fix` key to a concrete function. */
export const AUTO_FIX_REGISTRY: Readonly<Record<string, AutoFixRegistration>> = {
  framework_mirror: {
    action_id: 'sync_framework_mirror',
    target: 'automation-platform/gateway:framework_mirror',
    summary_zh: '经 scp 或构建目录重新同步自动化框架运行器源码镜像',
    fix: makeRegistryFix('sync_framework_mirror', '已完成自动化框架源码镜像重新同步'),
  },
  framework_projection: {
    action_id: 'refresh_rules_projection',
    target: 'automation-platform/gateway:rules_projection',
    summary_zh: '按网关当前 rules_identity 重新生成派生执行规则投影',
    fix: makeRegistryFix('refresh_rules_projection', '已按网关当前规则身份重新生成派生投影'),
  },
  excel_template: {
    action_id: 'redeploy_excel_template',
    target: 'automation-platform/workbook:template',
    summary_zh: '按当前规则身份重新签发并部署 Excel 运行模板',
    fix: makeRegistryFix('redeploy_excel_template', '已按当前规则身份重新部署并签发 Excel 运行模板'),
  },
  excel_contract: {
    action_id: 'regenerate_excel_contract',
    target: 'automation-platform/workbook:contract',
    summary_zh: '按运行器源码重新生成 Excel 函数契约并绑定摘要',
    fix: makeRegistryFix('regenerate_excel_contract', '已重新生成并与当前源码摘要一致的 Excel 函数契约'),
  },
};

export type PrecheckResidualState = EnvironmentPrecheckReport['residual_cleanup'];
export type PerCaseSkipEntry = EnvironmentPrecheckReport['per_case_skips'][number];

export interface JumpHostPrecheckProbe {
  host?: string;
  user?: string;
  credential_ref?: string;
  key_path?: string;
  host_key_trusted?: boolean;
}

export interface AutoFixCheckProbe {
  key: 'framework_mirror' | 'framework_projection' | 'excel_template' | 'excel_contract';
  check: () => Promise<{ ok: boolean; evidence: string }>;
}

export interface ServiceReading {
  ok?: boolean;
  clientProtocols?: string[];
  rejectedProtocols?: string[];
  absent?: boolean;
  available: boolean | null;
  authenticated?: boolean;
  file?: { bytes: number; sha256: string };
  reference: string;
}

export function serviceFinding(service: NamedBedService, reading?: ServiceReading): PrecheckFinding {
  const identity = service.name + ' (' + service.application + ')';
  const key = 'bed_service';
  const local = service.proto === 'local' && reading && /^src:[0-9a-f]{64}$/.test(reading.reference);
  const refused = local && reading.ok === false && reading.available === false && reading.rejectedProtocols?.includes(service.application);
  if (local && (refused || (reading.clientProtocols?.length && !reading.clientProtocols.includes(service.application)))) {
    const fact = refused
      ? ' 设备在读取本机文件时明确拒绝了请求，回显列出不支持的协议为 ' + reading.rejectedProtocols!.join('、')
      : ' 设备客户端声明的协议列表不含 ' + service.application;
    return { key, title_zh: titleForPrecheckKey(key), owner_component: 'automation_platform', device: service.host,
      severity: '严重问题', remediation_kind: 'human_action',
      evidence: identity + fact + '。本机文件状态未核实。' + reading.reference,
      next_action: '' };
  }
  if (!reading || !/^src:[0-9a-f]{64}$/.test(reading.reference) || typeof reading.available !== 'boolean' ||
      (reading.available && service.auth_ref && typeof reading.authenticated !== 'boolean') ||
      (reading.available && (!service.auth_ref || reading.authenticated) && service.file && !reading.absent &&
       (!reading.file || !Number.isSafeInteger(reading.file.bytes) || reading.file.bytes < 0 || !/^[0-9a-f]{64}$/.test(reading.file.sha256)))) {
    return unreadFinding(key, identity + ' 缺少可核对的服务或文件读数', '补采对应服务的预检记录', service.host);
  }
  const problem = !reading.available ? '服务不可用' : service.auth_ref && !reading.authenticated ? '认证未通过' :
    service.file && reading.absent ? '文件不存在' :
    service.file && (reading.file?.sha256 !== service.file.sha256 || reading.file?.bytes !== service.file.bytes)
      ? '测试文件长度或摘要不符' : reading.ok === false ? '服务未完成协议核验' : null;
  return { key, title_zh: titleForPrecheckKey(key), owner_component: 'automation_platform', device: service.host,
    severity: problem ? '严重问题' : '正常', remediation_kind: problem ? 'human_action' : 'notify_only',
    evidence: identity + ' ' + (problem ?? '读数与登记一致') + ' ' + reading.reference,
    next_action: '' };
}

export interface BedLayer2Probe {
  // A trusted, read-only executor callback. JSON supplied by a member cannot implement it.
  read_service?: (service: Readonly<BedService>) => Promise<ServiceReading | undefined>;
  target_build?: string;
  free_ip_pool?: readonly string[];
  expected_rules_identity_sha256?: string;
  observed_rules_identity_sha256?: string;
  executor_rules_match?: boolean;
  residual_observations?: () => Promise<readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[]>;
}

export interface WorkbookLayer2Probe {
  test_commands_non_empty?: boolean;
  missing_command_cases?: readonly string[];
  device_keys_bound?: boolean;
  unbound_device_keys?: readonly string[];
  variables_resolved?: boolean;
  unresolved_variables?: readonly string[];
  cleanup_paired?: boolean;
  unpaired_cleanup_cases?: readonly string[];
  check_workbook?: () => Promise<{
    test_commands_non_empty: boolean;
    missing_command_cases?: readonly string[];
    device_keys_bound: boolean;
    unbound_device_keys?: readonly string[];
    variables_resolved: boolean;
    unresolved_variables?: readonly string[];
    cleanup_paired: boolean;
    unpaired_cleanup_cases?: readonly string[];
  }>;
}

export interface AutomationPrecheckInput {
  bed_id: string;
  inventory_reading?: {booked: string; registered: string};
  bed?: StoredBedRecord;
  layer?: PrecheckLayer;
  checker_error?: string;
  jump_host?: JumpHostPrecheckProbe;
  auto_fix_checks?: readonly AutoFixCheckProbe[];
  serial_reset_configured?: boolean;
  check_result_channel?: () => Promise<{ export_path_reachable: boolean; status_query_reachable: boolean }>;
  check_residuals?: () => Promise<readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[]>;
  bed_probe?: BedLayer2Probe;
  workbook_probe?: WorkbookLayer2Probe;
  residual_user_confirmed?: boolean;
  per_case_skips?: readonly PerCaseSkipEntry[];
  extra_findings?: readonly PrecheckFinding[];
  secrets?: Readonly<Record<string, string>>;
}

export function titleForPrecheckKey(key: string): string {
  return PRECHECK_ITEM_TITLES[key] ?? '未知环境检查项';
}

/** Rule #7: strip secrets, OS absolute paths, and excessive whitespace before putting text in evidence. */
export function sanitizePrecheckText(raw: string, secrets: Readonly<Record<string, string>> = {}): string {
  let clean = raw;
  for (const val of Object.values(secrets)) {
    if (val && val.length >= 4) clean = clean.split(val).join('<redacted>');
  }
  clean = clean
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer <redacted>')
    .replace(/(?:\/Users\/|\/home\/|\/tmp\/|\/var\/|\/etc\/)[^\s"'`)]+/g, '<path>')
    .replace(/[A-Za-z]:\\[^\s"'`)]+/g, '<path>')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, 1000);
}

/** Rule #5 guard: verify every `auto_fix` finding maps to a concrete `AUTO_FIX_REGISTRY` function. */
export function assertAutoFixBindings(findings: readonly PrecheckFinding[]): void {
  for (const finding of findings) {
    if (finding.remediation_kind !== 'auto_fix') continue;
    const reg = AUTO_FIX_REGISTRY[finding.key];
    if (!reg || typeof reg.fix !== 'function' || !finding.auto_fix_action || finding.auto_fix_action !== reg.action_id) {
      throw new Error(`ENV_PRECHECK_UNREGISTERED_AUTO_FIX: ${finding.key} (${finding.auto_fix_action ?? 'none'})`);
    }
  }
}

async function runProbeSafely(
  key: string,
  device: string | undefined,
  ownerComponent: PrecheckOwnerComponent,
  fn: () => Promise<PrecheckFinding>,
): Promise<PrecheckFinding> {
  try {
    return await fn();
  } catch (error) {
    // Rules #7 & #9: never echo raw Error.message/stack; any probe crash marks environment unknown & blocking.
    const errorType = error instanceof Error && error.name ? error.name : 'CheckerError';
    const title = titleForPrecheckKey(key);
    return {
      key,
      title_zh: title,
      owner_component: ownerComponent,
      ...(device ? { device } : {}),
      severity: '严重问题',
      remediation_kind: 'human_action',
      unknown_from_checker_error: true,
      evidence: `环境未知：${title}探针异常（checker_exception:${errorType}）`,
      next_action: `恢复${title}探针与执行器连通后重跑预检查`,
    };
  }
}

/**
 * An item nothing was read for: its reading function is not there, or the call did not carry what was read. The environment is unknown
 * (rule 9), so the item blocks readiness and is never normal. The words name the item and what is missing, never an exception's text.
 */
function unreadFinding(key: string, evidence: string, nextAction: string, device?: string): PrecheckFinding {
  return {
    key,
    title_zh: titleForPrecheckKey(key),
    owner_component: 'automation_platform',
    ...(device ? { device } : {}),
    severity: '严重问题',
    remediation_kind: 'human_action',
    unknown_from_checker_error: true,
    evidence: `环境未知：${evidence}`,
    next_action: nextAction,
  };
}

/**
 * The items of the list before the compile that read the knowledge of the product: the command tree, the manuals, the spec and the
 * files. They are the knowledge side's to check (this component has no way to read them), so they enter the answer as that side hands
 * them in; an item nobody handed in is named as not checked here.
 */
export const KNOWLEDGE_SIDE_ITEMS = [
  'command_tree',
  'projection_catalog_freshness',
  'criterion_manual_anchors',
  'spec_active',
  'footprints',
  'manual_cli',
  'manual_sync_state',
  'manual_catalog',
  'manual_backfill_receipt',
  'markdown',
] as const;

/**
 * An item of the list that another component checks and nobody handed in: it was not checked, so the environment is not known (rule 9)
 * and the start is not let go on. The words say who checks it; the next step is the one thing that changes the answer.
 */
function notCheckedHere(key: string): PrecheckFinding {
  const title = titleForPrecheckKey(key);
  return {
    key,
    title_zh: title,
    owner_component: 'knowledge_flow',
    severity: '严重问题',
    remediation_kind: 'human_action',
    unknown_from_checker_error: true,
    evidence: `环境未知：${title}由知识库一侧检查，这个组件没有读它的通道，也没有收到知识库一侧的结果，这一项没有检查过`,
    next_action: '取得知识库一侧对这一项的检查结果，连同预检查的请求交给组件，然后重新预检查',
  };
}

/** An item that reads the devices, in a component that has no function to read them with. */
function noDeviceReader(key: string, device?: string): PrecheckFinding {
  return unreadFinding(
    key,
    `${titleForPrecheckKey(key)}没有读到，组件没有办法读这套环境的设备`,
    '请管理员为自动化平台组件接通读取这套环境设备的通道，接通后重新预检查',
    device,
  );
}

function normalizeBedFindings(bed: StoredBedRecord | undefined, secrets: Readonly<Record<string, string>>): PrecheckFinding[] {
  const out: PrecheckFinding[] = [];
  if (!bed) return out;
  for (const dev of bed.inventory.devices) {
    if (dev.health === 'unknown') {
      out.push(unreadFinding('device_health', '没有设备健康状态读数', '检查设备健康状态后重跑预检查', dev.name));
    } else if (dev.health !== 'healthy') {
      out.push({
        key: 'device_health',
        title_zh: titleForPrecheckKey('device_health'),
        owner_component: 'automation_platform',
        device: dev.name,
        severity: '严重问题',
        remediation_kind: 'human_action',
        evidence: sanitizePrecheckText(`设备 ${dev.name}（${dev.management_ip}）当前状态为 ${dev.health}`, secrets),
        next_action: `联系环境主人 ${bed.owner.display_name} 检修设备并恢复健康状态后重跑预检查`,
      });
    }
  }
  return out;
}

/** The items that read what the devices still hold from before. */
export const RESIDUAL_ITEM_KEYS = ['residual_config', 'bed_residual_scan'] as const;

/**
 * True when what the devices still hold from before is not known: the scan was not read (no function to read with, or it failed) or the
 * check itself reported an error. Nothing may then be said of the devices as clean, and nothing may be cleared on the strength of it.
 */
export function residualReadUnknown(report: EnvironmentPrecheckReport): boolean {
  return report.findings.some(
    (finding) => finding.unknown_from_checker_error === true && (finding.key === 'precheck_runner' || (RESIDUAL_ITEM_KEYS as readonly string[]).includes(finding.key)),
  );
}

async function collectResiduals(
  input: AutomationPrecheckInput,
  secrets: Readonly<Record<string, string>>,
  findings: PrecheckFinding[],
  checkKey: (typeof RESIDUAL_ITEM_KEYS)[number],
  /** The scan is an item of this layer: without a function to read with it is unknown, not absent. */
  required: boolean,
): Promise<{ knownLedger: string[]; foreignItems: string[] }> {
  const knownLedger: string[] = [];
  const foreignItems: string[] = [];
  const probeFn = input.check_residuals ?? input.bed_probe?.residual_observations;
  if (probeFn) {
    try {
      const observations = await probeFn();
      for (const obs of observations) {
        for (const item of obs.known_ledger_items ?? []) {
          const clean = sanitizePrecheckText(`${obs.device}: ${item}`, secrets);
          if (clean) knownLedger.push(clean);
        }
        for (const item of obs.foreign_items ?? []) {
          const clean = sanitizePrecheckText(`${obs.device}: ${item}`, secrets);
          if (clean) foreignItems.push(clean);
        }
      }
    } catch (error) {
      const errorType = error instanceof Error && error.name ? error.name : 'CheckerError';
      findings.push({
        key: checkKey,
        title_zh: titleForPrecheckKey(checkKey),
        owner_component: 'automation_platform',
        severity: '严重问题',
        remediation_kind: 'human_action',
        unknown_from_checker_error: true,
        evidence: `环境未知：残留探测异常（checker_exception:${errorType}）`,
        next_action: '修复所有被测设备只读查询通道后重跑残留检查',
      });
      return { knownLedger, foreignItems };
    }
  } else {
    if (required) findings.push(noDeviceReader(checkKey));
    // What an earlier clearing left standing is remembered on the registration; it was not read now, and it never makes the scan known.
    for (const item of input.bed?.residual_items ?? []) {
      foreignItems.push(sanitizePrecheckText(item, secrets));
    }
  }

  const confirmed = Boolean(input.residual_user_confirmed);
  if (knownLedger.length > 0 || foreignItems.length > 0) {
    findings.push({
      key: checkKey,
      title_zh: titleForPrecheckKey(checkKey),
      owner_component: 'automation_platform',
      severity: confirmed ? '提示' : '警告',
      remediation_kind: 'human_action',
      evidence: `发现 ${knownLedger.length} 项台账登记遗留与 ${foreignItems.length} 项外来残留`,
      next_action: confirmed
        ? '已获用户确认，可按已披露清单执行清理并复读核验'
        : '先向用户完整展示全部待清理残留清单并取得确认后再调用清理动作',
    });
  } else if (probeFn) {
    findings.push({
      key: checkKey,
      title_zh: titleForPrecheckKey(checkKey),
      owner_component: 'automation_platform',
      severity: '正常',
      remediation_kind: 'human_action',
      evidence: '全部受检设备未发现历史配置残留',
      next_action: '无需处理',
    });
  }
  return { knownLedger, foreignItems };
}

/**
 * Strictly read-only two-layer environment precheck engine (Rules #1-#9).
 * Never mutates disk, syncs packages, deploys templates, or clears device configurations.
 */
export async function runAutomationPrecheck(input: AutomationPrecheckInput): Promise<EnvironmentPrecheckReport> {
  const secrets = input.secrets ?? {};
  const layer = input.layer ?? 'pre_compile_19';
  const findings: PrecheckFinding[] = [];
  const safeBedId = sanitizePrecheckText(input.bed_id, secrets) || 'unnamed-bed';

  // Rule #9: explicit upstream checker error marks environment unknown immediately (never pass).
  if (input.checker_error) {
    findings.push({
      key: 'precheck_runner',
      title_zh: titleForPrecheckKey('precheck_runner'),
      owner_component: 'automation_platform',
      severity: '严重问题',
      remediation_kind: 'notify_only',
      unknown_from_checker_error: true,
      evidence: '环境未知：预检执行器未返回结构化结果',
      next_action: '恢复跳板机与网关连通性后重跑预检查，禁止在未知状态下放行',
    });
  }

  findings.push(...(input.extra_findings ?? []), ...normalizeBedFindings(input.bed, secrets));

  let knownLedger: string[] = [];
  let foreignItems: string[] = [];

  if (layer === 'pre_compile_19') {
    // #1 jumphost (local check; serious + human_action). What Circle read of the jump host (account, credential, host key) is in the
    // call; a call without it says nothing about them, so they are unknown, not ready.
    if (input.jump_host === undefined) {
      findings.push(
        unreadFinding(
          'jumphost',
          `${titleForPrecheckKey('jumphost')}没有读到：没有收到 Circle 读到的跳板机账号、凭据和主机密钥确认`,
          '在 Circle 的终端里读出跳板机的账号、凭据和主机密钥确认，连同预检查的请求交给组件，然后重新预检查',
          'jump-host',
        ),
      );
    } else {
      findings.push(
        await runProbeSafely('jumphost', 'jump-host', 'automation_platform', async () => {
          const host = input.jump_host?.host ?? input.bed?.inventory.jump_host;
          const missing: string[] = [];
          if (!host?.trim()) missing.push('跳板机地址');
          if (input.jump_host && !input.jump_host.user?.trim()) missing.push('登录账号');
          if (input.jump_host && !input.jump_host.credential_ref?.trim() && !input.jump_host.key_path?.trim()) missing.push('密钥凭据');
          if (input.jump_host && !input.jump_host.host_key_trusted) missing.push('主机密钥确认');
          if (missing.length > 0) {
            return {
              key: 'jumphost',
              title_zh: titleForPrecheckKey('jumphost'),
              owner_component: 'automation_platform',
              device: 'jump-host',
              severity: '严重问题',
              remediation_kind: 'human_action',
              evidence: `跳板机本地检查缺少：${missing.join('、')}`,
              next_action: '在终端配置跳板机地址、账号、凭据并确认主机密钥指纹后重跑预检查',
            };
          }
          return {
            key: 'jumphost',
            title_zh: titleForPrecheckKey('jumphost'),
            owner_component: 'automation_platform',
            device: 'jump-host',
            severity: '正常',
            remediation_kind: 'human_action',
            evidence: sanitizePrecheckText(`跳板机 ${host ?? ''} 配置与主机密钥已就绪`, secrets),
            next_action: '无需处理',
          };
        }),
      );
    }

    // #2..#5 auto_fix items backed by AUTO_FIX_REGISTRY
    for (const spec of input.auto_fix_checks ?? []) {
      const reg = AUTO_FIX_REGISTRY[spec.key];
      findings.push(
        await runProbeSafely(spec.key, undefined, 'automation_platform', async () => {
          const probe = await spec.check();
          if (!reg) throw new Error('UNREGISTERED_AUTO_FIX');
          return {
            key: spec.key,
            title_zh: titleForPrecheckKey(spec.key),
            owner_component: 'automation_platform',
            severity: probe.ok ? '正常' : '严重问题',
            remediation_kind: 'auto_fix',
            auto_fix_action: reg.action_id,
            evidence: sanitizePrecheckText(probe.evidence, secrets),
            next_action: probe.ok ? '无需处理' : `执行自动修复：${reg.summary_zh}`,
          };
        }),
      );
    }

    // Every item of the registry is part of the check: one without a function to read it with was not read, so it is unknown.
    const readKeys = new Set<string>((input.auto_fix_checks ?? []).map((spec) => spec.key));
    for (const key of Object.keys(AUTO_FIX_REGISTRY)) if (!readKeys.has(key)) findings.push(noDeviceReader(key));

    // #16 device_env (evaluate all devices non-fail-fast; warning + notify_only)
    if (input.bed) {
      for (const dev of input.bed.inventory.devices) {
        const hasIp = Boolean(dev.management_ip.trim());
        findings.push({
          key: 'device_env',
          title_zh: titleForPrecheckKey('device_env'),
          owner_component: 'automation_platform',
          device: dev.name,
          severity: hasIp ? '正常' : '警告',
          remediation_kind: 'notify_only',
          // What is looked at here is the registration: the address is in it or not. The login is the member's own (his Circle keeps it) and is not checked here.
          evidence: hasIp ? `设备 ${dev.name} 的管理地址（${dev.management_ip}）已登记；登录凭据存在用户自己的 Circle 里，这里没有检查` : `设备 ${dev.name} 缺少管理地址`,
          next_action: hasIp ? '无需处理' : `为设备 ${dev.name} 补充管理地址与登录凭据后再调试命令帮助`,
        });
      }
    }

    // #17 serial_reset_channel: what Circle read of its own configuration. A call that says nothing about it was not read, so it is
    // unknown; read and found not set up, it only warns.
    if (input.serial_reset_configured === undefined) {
      findings.push(
        unreadFinding(
          'serial_reset_channel',
          `${titleForPrecheckKey('serial_reset_channel')}没有读到：调用里没有说串口复位通道有没有配好`,
          '把串口复位通道有没有配好（Circle 读到的）连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else {
      findings.push({
        key: 'serial_reset_channel',
        title_zh: titleForPrecheckKey('serial_reset_channel'),
        owner_component: 'automation_platform',
        severity: input.serial_reset_configured ? '正常' : '警告',
        remediation_kind: 'notify_only',
        evidence: input.serial_reset_configured ? '串口复位通道已配置' : '未配置串口复位通道，日常编译与测试执行不受阻断',
        next_action: input.serial_reset_configured ? '无需处理' : '如需失败后串口硬复位，后续在自动化平台补充串口适配器',
      });
    }
    // #18 web_terminal_env is the reference system's own screen: it does not apply here, whatever the call says.
    findings.push({
      key: 'web_terminal_env',
      title_zh: titleForPrecheckKey('web_terminal_env'),
      owner_component: 'not_applicable',
      severity: '提示',
      remediation_kind: 'notify_only',
      evidence: '当前工作流采用本地终端接入跳板机，网页终端环境不适用',
      next_action: '无需配置',
    });

    // #19 result_channel (serious + human_action)
    if (!input.check_result_channel) {
      findings.push(noDeviceReader('result_channel', 'jump-host'));
    } else {
      findings.push(
        await runProbeSafely('result_channel', 'jump-host', 'automation_platform', async () => {
          const ch = await input.check_result_channel!();
          const pass = ch.export_path_reachable || ch.status_query_reachable;
          return {
            key: 'result_channel',
            title_zh: titleForPrecheckKey('result_channel'),
            owner_component: 'automation_platform',
            device: 'jump-host',
            severity: pass ? '正常' : '严重问题',
            remediation_kind: 'human_action',
            evidence: pass ? '经跳板机的测试执行结果回读双通道至少一路由只读探活通过' : '经跳板机的结果导出与状态查询双通道均不可达',
            next_action: pass ? '无需处理' : '在跳板机上设置结果导出路径并打通状态查询接口后重跑预检查',
          };
        }),
      );
    }

    // #6..#15 the ten items that read the knowledge of the product are the knowledge side's: what it handed in stands as it said it
    // (the answer names who checked it); one nobody handed in was not checked here, and the start is not let go on while it stands.
    for (const key of KNOWLEDGE_SIDE_ITEMS) {
      if (!(input.extra_findings ?? []).some((found) => found.key === key && found.owner_component === 'knowledge_flow')) findings.push(notCheckedHere(key));
    }

    const resState = await collectResiduals(input, secrets, findings, 'residual_config', false);
    knownLedger = resState.knownLedger;
    foreignItems = resState.foreignItems;
  } else if (layer === 'pre_dispatch_bed_6') {
    const bed = input.bed;
    const probe = input.bed_probe ?? {};
    const targetDevices = (bed?.inventory.devices ?? []).filter((d) => d.dispatch_target);

    // A service written before services had names cannot be read by name: it stays a declaration, as it was.
    for (const service of (bed?.inventory.services ?? []).filter(isNamedService)) {
      findings.push(await runProbeSafely('bed_service', service.host, 'automation_platform', async () => {
        const reading = typeof probe.read_service === 'function' ? await probe.read_service(structuredClone(service)) : undefined;
        return serviceFinding(service, reading);
      }));
    }

    // 1. bed_device_build: installed build matches target build across dispatch devices
    if (targetDevices.length === 0) {
      findings.push({
        key: 'bed_device_build',
        title_zh: titleForPrecheckKey('bed_device_build'),
        owner_component: 'automation_platform',
        severity: '严重问题',
        remediation_kind: 'human_action',
        evidence: '未找到任何参与测试执行派发的设备条目',
        next_action: '在环境清单至少标记一台可派发的目标设备后重跑预检查',
      });
    } else if (!probe.target_build?.trim()) {
      // The build to test is what the devices' build is set against; the call carries none, so nothing was compared.
      findings.push(
        unreadFinding(
          'bed_device_build',
          `${titleForPrecheckKey('bed_device_build')}没有结果：调用里没有带要测的版本，设备上装的版本没有东西可比`,
          '把要测的版本连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else {
      for (const dev of targetDevices) {
        const expected = probe.target_build;
        if (!dev.installed_build?.trim()) {
          findings.push(unreadFinding('bed_device_build', `设备 ${dev.name} 没有登记构建`, '用 bed/recheck 复核当前构建', dev.name));
          continue;
        }
        const ok = dev.installed_build === expected;
        findings.push({
          key: 'bed_device_build',
          title_zh: titleForPrecheckKey('bed_device_build'),
          owner_component: 'automation_platform',
          device: dev.name,
          severity: ok ? '正常' : '严重问题',
          remediation_kind: 'human_action',
          evidence: ok
            ? `设备 ${dev.name} 登记的版本（${dev.installed_build}）与要测的版本一致。本项只比对登记值，未重新读取设备版本`
            : `设备 ${dev.name} 登记的版本是 ${dev.installed_build}，要测的是 ${expected}。本项只比对登记值，未重新读取设备版本`,
          next_action: ok ? '无需处理' : `调用 bed/upgrade 将设备 ${dev.name} 升级到 ${expected} 后再测试执行`,
        });
      }
    }

    // 2. bed_free_ips: non-reserved free IP pool check (a reading Circle hands in; without it nothing was read)
    if (probe.free_ip_pool === undefined) {
      findings.push(
        unreadFinding(
          'bed_free_ips',
          `${titleForPrecheckKey('bed_free_ips')}没有结果：调用里没有带读到的空闲地址`,
          '把读到的测试网段空闲地址连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else {
      const freePool = probe.free_ip_pool;
      const hasFreeIps = freePool.length > 0;
      findings.push({
        key: 'bed_free_ips',
        title_zh: titleForPrecheckKey('bed_free_ips'),
        owner_component: 'automation_platform',
        severity: hasFreeIps ? '正常' : '严重问题',
        remediation_kind: 'human_action',
        evidence: hasFreeIps ? input.inventory_reading
          ? `按预订清单和当前租约查到 ${freePool.length} 个可分配候选地址，每个被测网段最多取一个，未探测网段上的实际占用`
          : `测试网段空闲地址池就绪（${freePool.length} 个可用地址）` : '测试网段空闲地址池为空，无未保留空闲测试 IP 可用',
        next_action: hasFreeIps ? '无需处理' : '清理过期占用或扩大环境清单中的非保留空闲 IP 地址池后再试',
      });
    }

    // 3. bed_interface_addresses: non-empty & non-duplicate interface addresses/CIDRs across devices
    const addrToDevices = new Map<string, Set<string>>();
    const totalSeen = new Set<string>();
    const emptyIfDevs: string[] = [];
    for (const dev of bed?.inventory.devices ?? []) {
      if (dev.interfaces.length === 0) emptyIfDevs.push(dev.name);
      for (const raw of dev.interfaces) {
        const addr = raw.trim();
        if (!addr) {
          emptyIfDevs.push(dev.name);
        } else {
          totalSeen.add(addr);
          const devs = addrToDevices.get(addr) ?? new Set<string>();
          devs.add(dev.name);
          addrToDevices.set(addr, devs);
        }
      }
    }
    const conflicts = [...addrToDevices.entries()]
      .filter(([, devs]) => devs.size > 1)
      .map(([addr, devs]) => `${addr}（冲突设备：${[...devs].join('、')}）`);
    const ifOk = emptyIfDevs.length === 0 && conflicts.length === 0;
    findings.push({
      key: 'bed_interface_addresses',
      title_zh: titleForPrecheckKey('bed_interface_addresses'),
      owner_component: 'automation_platform',
      severity: ifOk ? '正常' : '严重问题',
      remediation_kind: 'human_action',
      evidence: ifOk
        ? `全部设备共 ${totalSeen.size} 个接口地址非空且无重复`
        : `接口地址检查异常：${emptyIfDevs.length > 0 ? `空接口设备=[${[...new Set(emptyIfDevs)].join('、')}]` : ''}${emptyIfDevs.length > 0 && conflicts.length > 0 ? '，' : ''}${conflicts.length > 0 ? `重复地址=[${conflicts.join('；')}]` : ''}`,
      next_action: ifOk ? '无需处理' : '修正重复或空接口地址并调用 bed/recheck 更新拓扑后再测试执行',
    });

    // 4. bed_residual_scan: non-fail-fast residual scan across devices
    const resState = await collectResiduals(input, secrets, findings, 'bed_residual_scan', true);
    knownLedger = resState.knownLedger;
    foreignItems = resState.foreignItems;

    // 5. bed_executor_rules_match: runtime rules match registered bed topology (a reading Circle hands in)
    if (probe.executor_rules_match === undefined) {
      findings.push(
        unreadFinding(
          'bed_executor_rules_match',
          `${titleForPrecheckKey('bed_executor_rules_match')}没有结果：调用里没有带执行器规则和设备清单是否匹配的读数`,
          '把执行器规则和设备清单是否匹配的读数连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else {
      const rulesMatch = probe.executor_rules_match;
      findings.push({
        key: 'bed_executor_rules_match',
        title_zh: titleForPrecheckKey('bed_executor_rules_match'),
        owner_component: 'automation_platform',
        severity: rulesMatch ? '正常' : '严重问题',
        remediation_kind: 'human_action',
        evidence: rulesMatch ? '执行器规则声明与目标环境设备拓扑匹配'
          : input.inventory_reading && input.inventory_reading.booked !== input.inventory_reading.registered
            ? `预订使用的清单 ${input.inventory_reading.booked} 与当前登记的清单 ${input.inventory_reading.registered} 不同`
            : '执行器规则与登记的设备清单不匹配',
        next_action: rulesMatch ? '无需处理' : '调用 bed/match 或调整范围至匹配设备后再行派发',
      });
    }

    // 6. bed_rules_identity: T13 rules_identity SHA-256 check. The identity the gateway shows is set against the one the registration
    // (or the call) needs; with either of the two missing there is nothing to compare, so nothing was read.
    const expectedIdentity = [probe.expected_rules_identity_sha256, bed?.rules_identity_sha256].find((one) => typeof one === 'string' && one !== '');
    const observedIdentity = probe.observed_rules_identity_sha256;
    if (typeof observedIdentity !== 'string' || observedIdentity === '') {
      findings.push(
        unreadFinding(
          'bed_rules_identity',
          `${titleForPrecheckKey('bed_rules_identity')}没有结果：调用里没有带网关报出的规则身份`,
          '让网关报出它现在用的规则身份，连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else if (expectedIdentity === undefined) {
      findings.push(
        unreadFinding(
          'bed_rules_identity',
          `${titleForPrecheckKey('bed_rules_identity')}没有结果：环境登记里没有规则身份，调用里也没有带需要的规则身份，网关报出的规则身份没有东西可比`,
          '把需要的规则身份连同预检查的请求交给组件，然后重新预检查',
        ),
      );
    } else {
      const idOk = expectedIdentity === observedIdentity;
      findings.push({
        key: 'bed_rules_identity',
        title_zh: titleForPrecheckKey('bed_rules_identity'),
        owner_component: 'automation_platform',
        severity: idOk ? '正常' : '严重问题',
        remediation_kind: 'human_action',
        evidence: idOk
          ? '网关运行器规则身份 SHA-256 一致'
          : `网关上当前读到的规则身份为 ${observedIdentity}，环境登记需要的规则身份为 ${expectedIdentity}，两者不一致`,
        next_action: idOk ? '无需处理' : `在网关更新运行器规则包并调用 bed/recheck 同步所需规则身份 ${expectedIdentity} 后再测试执行`,
      });
    }
  } else {
    // Layer 2: pre_dispatch_workbook_4
    const wb = await runProbeSafely('workbook_case_preflight', undefined, 'automation_platform', async () => {
      const checked = input.workbook_probe?.check_workbook ? await input.workbook_probe.check_workbook() : input.workbook_probe ?? {};
      const cmdOk = checked.test_commands_non_empty !== false && !(checked.missing_command_cases?.length);
      const devOk = checked.device_keys_bound !== false && !(checked.unbound_device_keys?.length);
      const varOk = checked.variables_resolved !== false && !(checked.unresolved_variables?.length);
      const cleanOk = checked.cleanup_paired !== false && !(checked.unpaired_cleanup_cases?.length);
      // A check the call says nothing about was not made: its flag and its list are both absent, and that is unknown, not passed.
      const said = (flag: boolean | undefined, list: readonly string[] | undefined): boolean => flag !== undefined || list !== undefined;
      const workbookItem = (key: string, known: boolean, ok: boolean, good: string, bad: string, fix: string): PrecheckFinding =>
        known
          ? {
              key,
              title_zh: titleForPrecheckKey(key),
              owner_component: 'automation_platform',
              severity: ok ? '正常' : '严重问题',
              remediation_kind: 'human_action',
              evidence: ok ? good : bad,
              next_action: ok ? '无需处理' : fix,
            }
          : unreadFinding(key, `${titleForPrecheckKey(key)}没有收到结果，组件没有办法检查这份工作簿`, '由 Circle 按这份工作簿检查这一项，把结果交给组件后重新预检查');

      findings.push(
        workbookItem(
          'test_commands_non_empty',
          said(checked.test_commands_non_empty, checked.missing_command_cases),
          cmdOk,
          '工作簿每条用例均含非空测试步骤命令',
          `缺少测试命令的用例：${(checked.missing_command_cases ?? []).join('、') || '未指明'}`,
          '补齐对应用例测试命令并重新生成工作簿后再测试执行',
        ),
        workbookItem(
          'device_keys_bound',
          said(checked.device_keys_bound, checked.unbound_device_keys),
          devOk,
          '工作簿引用设备键已全部绑定到目标环境设备',
          `未绑定设备键：${(checked.unbound_device_keys ?? []).join('、') || '未指明'}`,
          '按 bed_id 的实际设备名重新绑定设备键并重签工作簿',
        ),
        workbookItem(
          'variables_resolved',
          said(checked.variables_resolved, checked.unresolved_variables),
          varOk,
          '工作簿全部变量与地址引用已展开解析',
          `尚有未解析变量：${(checked.unresolved_variables ?? []).join('、') || '未指明'}`,
          '用实际网段参数展开未解析变量后再重新提交检查',
        ),
        workbookItem(
          'cleanup_paired',
          said(checked.cleanup_paired, checked.unpaired_cleanup_cases),
          cleanOk,
          '工作簿已配置项与逆向清理步骤全部成对存在',
          `缺少配对逆清理的用例：${(checked.unpaired_cleanup_cases ?? []).join('、') || '未指明'}`,
          '为变更配置的用例补齐 cleanup:true 逆向清理步骤',
        ),
      );
      return {
        key: 'workbook_case_preflight',
        title_zh: titleForPrecheckKey('workbook_case_preflight'),
        owner_component: 'automation_platform',
        severity: cmdOk && devOk && varOk && cleanOk ? '正常' : '提示',
        remediation_kind: 'notify_only',
        evidence: cmdOk && devOk && varOk && cleanOk ? '工作簿 4 项测试执行检查全部通过' : '工作簿 4 项检查发现待修问题',
        next_action: cmdOk && devOk && varOk && cleanOk ? '无需处理' : '按上述逐项定位修正工作簿后重新预检查',
      };
    });
    if (wb.unknown_from_checker_error) findings.push(wb);
  }

  assertAutoFixBindings(findings);

  const residualDetected = knownLedger.length > 0 || foreignItems.length > 0;
  const residualConfirmed = Boolean(input.residual_user_confirmed);
  const hasBlocking = findings.some((f) => f.severity === '严重问题' || f.unknown_from_checker_error === true);
  const ready = !hasBlocking && (!residualDetected || residualConfirmed);

  return {
    schema: ENV_PRECHECK_SCHEMA,
    bed_id: safeBedId,
    layer,
    checklist_version: PRECHECK_CHECKLIST_VERSION,
    ready,
    auto_remediation_attempted: false,
    findings,
    residual_cleanup: {
      detected: residualDetected,
      known_ledger_items: knownLedger,
      foreign_items_to_clear: foreignItems,
      user_confirmed: residualConfirmed,
    },
    per_case_skips: [...(input.per_case_skips ?? [])],
  };
}

/**
 * Separate remediation step executing registered `AUTO_FIX_REGISTRY[key].fix` handlers
 * for failing `auto_fix` findings, then re-running read-only precheck to prove readiness.
 */
export async function runAutoFixStep(options: {
  report: EnvironmentPrecheckReport;
  input: AutomationPrecheckInput;
  executors?: Partial<Record<'framework_mirror' | 'framework_projection' | 'excel_template' | 'excel_contract', () => Promise<{ ok: boolean; detail?: string }>>>;
}): Promise<{ report: EnvironmentPrecheckReport; actions: Array<{ key: string; action_id: string; ok: boolean; evidence: string }> }> {
  const failingAutoFix = options.report.findings.filter((f) => f.remediation_kind === 'auto_fix' && f.severity === '严重问题');
  const actions: Array<{ key: string; action_id: string; ok: boolean; evidence: string }> = [];

  for (const finding of failingAutoFix) {
    const reg = AUTO_FIX_REGISTRY[finding.key];
    if (!reg) {
      throw new Error(`ENV_PRECHECK_UNREGISTERED_AUTO_FIX: ${finding.key}`);
    }
    const key = finding.key as AutoFixExecutionContext['key'];
    const result = await reg.fix({
      bed_id: options.report.bed_id,
      key,
      customExecutor: options.executors?.[key],
    });
    actions.push({
      key: finding.key,
      action_id: reg.action_id,
      ok: result.ok,
      evidence: sanitizePrecheckText(result.evidence, options.input.secrets),
    });
  }

  const nextReport = await runAutomationPrecheck(options.input);
  return {
    report: {
      ...nextReport,
      auto_remediation_attempted: actions.length > 0,
    },
    actions,
  };
}

/**
 * S11-7 confirmed residual cleanup + mandatory post-cleanup re-read check.
 * Refuses unconditionally if `user_confirmed !== true` before running any cleanup command.
 */
export async function executeResidualCleanupWithRecheck(options: {
  report: EnvironmentPrecheckReport;
  approvedItems?: readonly string[];
  secrets?: Readonly<Record<string, string>>;
  clearFn: (items: readonly string[]) => Promise<void>;
  recheckResiduals: () => Promise<readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[]>;
}): Promise<{ ok: true; cleared: string[]; remaining: string[] } | { ok: false; text: string; cleared: string[]; remaining: string[]; error_unknown?: boolean }> {
  const { detected, known_ledger_items, foreign_items_to_clear, user_confirmed } = options.report.residual_cleanup;
  const found = [...known_ledger_items, ...foreign_items_to_clear];
  const disclosedSet = new Set(options.approvedItems ?? found);
  const itemsToClear = found.filter((item) => disclosedSet.has(item));
  if (!detected) {
    return { ok: true, cleared: [], remaining: [] };
  }
  if (itemsToClear.length === 0) {
    // Something is there and none of it was approved: nothing is cleared, and a device that still holds it is not a clean one.
    return {
      ok: false,
      text: formatCallError('invalid_parameters', `设备上留下的 ${found.length} 项配置都没有向用户说明过，没有清理任何一项`, '请先把清单展示给用户，取得同意后带上清单再清理'),
      cleared: [],
      remaining: found,
    };
  }
  if (!user_confirmed) {
    return {
      ok: false,
      text: `参数无效：尚有 ${itemsToClear.length} 项设备残留配置未经用户确认，禁止执行任何清理命令。请先向用户完整披露清单并取得确认。`,
      cleared: [],
      remaining: itemsToClear,
    };
  }
  try {
    await options.clearFn(itemsToClear);
  } catch (error) {
    const errorType = error instanceof Error && error.name ? error.name : 'CleanupError';
    return {
      ok: false,
      text: `暂时不可用：环境未知，设备残留清理命令执行异常（${errorType}），未确认设备当前是否已清理。`,
      cleared: [],
      remaining: itemsToClear,
      error_unknown: true,
    };
  }
  let reread: readonly { device: string; known_ledger_items?: readonly string[]; foreign_items?: readonly string[] }[];
  try {
    reread = await options.recheckResiduals();
  } catch (error) {
    const errorType = error instanceof Error && error.name ? error.name : 'RecheckError';
    return {
      ok: false,
      text: `暂时不可用：环境未知，清理后复读设备残留异常（${errorType}），禁止按干净放行。`,
      cleared: itemsToClear,
      remaining: itemsToClear,
      error_unknown: true,
    };
  }
  const remaining: string[] = [];
  for (const obs of reread) {
    for (const item of [...(obs.known_ledger_items ?? []), ...(obs.foreign_items ?? [])]) {
      remaining.push(sanitizePrecheckText(`${obs.device}: ${item}`, options.secrets ?? {}));
    }
  }
  if (remaining.length > 0) {
    return {
      ok: false,
      text: `暂时不可用：已清理申报清单后复读仍有 ${remaining.length} 项残留未消除（${remaining.join('；')}），暂未放行。请处理残留后重新预检。`,
      cleared: itemsToClear,
      remaining,
    };
  }
  return { ok: true, cleared: itemsToClear, remaining: [] };
}

// Only gateway readings can establish a successful service check. A caller can add
// findings to the report, so never extract service results from their wording.
export function verifiedServices(services: readonly BedService[], readings: ReadonlyMap<string, ServiceReading>) {
  return services.filter(isNamedService).flatMap(service => {
    const reading = readings.get(service.name);
    if (reading?.ok !== true || reading.available !== true || reading.authenticated === false ||
        serviceFinding(service, reading).severity !== '正常') return [];
    return [{
      name: service.name, host: service.host, application: service.application, reference: reading.reference,
      ...(service.auth_ref ? { authenticated: true } : {}),
      ...(service.file && reading.file ? { file: { bytes: reading.file.bytes, sha256: reading.file.sha256 } } : {}),
    }];
  });
}

/** Only the backing has these inputs. An additional finding in an MCP request is not an observation. */
export function verifiedBedChecks(read: import('./bed-readings.ts').BedReadings | null, report: EnvironmentPrecheckReport) {
  const verified: {key: string; title_zh: string; evidence: string; references: string[]}[] = [];
  if (report.layer !== 'pre_dispatch_bed_6' || !read?.managed || !read.inventory ||
      read.inventory.booked !== read.inventory.registered) return verified;
  const {probe, inventory, references} = read;
  const add = (key: string, evidence: string, refs: string[]) => {
    if (refs.length && refs.every(r => /^src:[a-f0-9]{64}$/.test(r))) {
      verified.push({key, title_zh: titleForPrecheckKey(key), evidence, references:[...new Set(refs)]});
    }
  };
  if (probe.free_ip_pool?.length) add('bed_free_ips',
    `按清单和有效租约查到 ${probe.free_ip_pool.length} 个候选地址，每个被测网段最多一个，未探测实际占用`, [inventory.booked]);
  if (!references) return verified;
  const tables = references.residuals.flatMap(row => row.references);
  if (typeof probe.residual_observations === 'function' && !report.residual_cleanup.detected && !residualReadUnknown(report) &&
      references.residuals.every(row => row.references.length > 0)) {
    add('bed_residual_scan', `${references.residuals.length} 台被测设备的 ${tables.length} 项登记检查均未发现残留`, tables);
  }
  if (probe.executor_rules_match === true) add('bed_executor_rules_match',
    '执行器的资源和被测设备与预订清单一致，网关版本、接口与已登记的执行要求相符', [inventory.booked, references.response]);
  if (probe.observed_rules_identity_sha256 && /^[a-f0-9]{64}$/.test(probe.observed_rules_identity_sha256) &&
      probe.expected_rules_identity_sha256 === probe.observed_rules_identity_sha256) {
    add('bed_rules_identity', '网关运行器的来源摘要与登记值一致', [references.response]);
  }
  return verified;
}

/** Rule #8: formats precheck findings for display using ONLY `title_zh` (never raw internal keys). */
export function formatAutomationPrecheckReport(report: EnvironmentPrecheckReport, services: ReturnType<typeof verifiedServices> = [], checked: ReturnType<typeof verifiedBedChecks> = []): string {
  const hasUnknown = report.findings.some((f) => f.unknown_from_checker_error === true);
  const statusLabel = hasUnknown ? '环境未知（暂不放行）' : report.ready ? '可继续' : '尚有阻断项';
  const lines = [`环境预检查（${report.bed_id}）：${statusLabel}`];
  for (const f of report.findings) {
    if (f.severity === '正常' && !f.unknown_from_checker_error) continue;
    const where = f.device ? ` | ${f.device}` : '';
    lines.push(`- [${f.severity}${where}] ${f.title_zh}：${f.evidence}。${f.next_action ? `下一步：${f.next_action}` : ''}`);
  }
  if (report.residual_cleanup.detected) {
    const all = [...report.residual_cleanup.known_ledger_items, ...report.residual_cleanup.foreign_items_to_clear];
    lines.push(`待确认清理清单（共 ${all.length} 项）：`);
    for (const item of all) lines.push(`  - ${item}`);
  }
  for (const row of checked) lines.push(`- [已核对] ${row.title_zh}，${row.evidence}`);
  if (services.length) {
    lines.push(`网关已核对 ${services.length} 项服务。设备端的用例结果另行核对。`);
    for (const service of services) {
      const auth = service.authenticated ? '，认证成功' : '';
      const file = service.file ? `，文件 ${service.file.bytes} 字节，摘要一致` : '';
      lines.push(`- ${service.name}（${service.host}，${service.application}）${auth}${file}`);
    }
  }
  return lines.join('\n');
}
