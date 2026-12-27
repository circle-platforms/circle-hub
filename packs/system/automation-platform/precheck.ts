// Generic two-layer precheck engine for automation-platform (11-3), enforcing all 9 InfoTest rules.
// Strict compliance: read-only by default, non-fail-fast across all items/devices, 4 severities,
// concrete AUTO_FIX_REGISTRY bindings, sanitized structured evidence, one table of names,
// and explicit user-confirmation + re-read gate for residual cleanup (S11-7).
// Not read is not known (rule 9): an item that needs a reading function and has none, or whose reading fails, is reported
// unknown (severity 严重问题, unknown_from_checker_error) and blocks readiness; it is never shown as normal or as clean.
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { countOf, quoted, said } from '../../../contracts/src/english.ts';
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

/** The titles a report carries (`title_zh`, part of env-precheck-contract@1, which Circle reads); a text for a model has the names below. */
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

/** What each check is called in a text for a model (Rule #8: internal keys stay off it). Circle shows the checks both have under the same names. */
export const PRECHECK_ITEM_NAMES: Readonly<Record<string, string>> = {
  jumphost: 'jump host: sign-in and host key',
  framework_mirror: 'source code of the executor',
  framework_projection: 'rules and executor are of one version',
  excel_template: 'workbook template for test cases',
  excel_contract: 'functions a test case may use',
  device_env: 'device addresses and sign-in',
  device_health: 'state of the devices',
  serial_reset_channel: 'reset over the serial port',
  web_terminal_env: 'web terminal (not used here)',
  result_channel: 'reading test results back',
  command_tree: 'command tree of the product',
  projection_catalog_freshness: 'data made from the command tree is current',
  criterion_manual_anchors: 'manual passages that the criteria quote',
  spec_active: 'product specification',
  footprints: 'commands that have been verified',
  manual_cli: 'text of the product manuals',
  manual_sync_state: 'last successful sync of the manuals',
  manual_catalog: 'table of contents of the manuals',
  manual_backfill_receipt: 'verified commands are complete',
  markdown: 'knowledge files on product and testing',
  device_version: 'software build of the devices',
  residual_config: 'configuration left on the devices',
  workbook_case_preflight: 'configuration and connections of each test case',
  bed_service: 'services and test files on the hosts',
  bed_device_build: 'installed build against the build to test',
  bed_free_ips: 'free addresses in the test networks',
  bed_interface_addresses: 'interface addresses, none empty or twice',
  bed_residual_scan: 'configuration left on any device',
  bed_executor_rules_match: 'executor rules fit the devices',
  bed_rules_identity: 'version of the executor on the gateway',
  test_commands_non_empty: 'every test case has commands',
  device_keys_bound: 'device names of the workbook are known',
  variables_resolved: 'no open variables in the workbook',
  cleanup_paired: 'every change has its cleanup',
  precheck_runner: 'the precheck itself',
};
const LEVELS: Readonly<Record<PrecheckSeverity, string>> = { 正常: 'ok', 提示: 'note', 警告: 'warning', 严重问题: 'problem' };
/** The level of a finding for a model: what was not read is unknown, whatever its severity says. */
const levelOf = (finding: PrecheckFinding): string => (finding.unknown_from_checker_error === true ? 'unknown' : LEVELS[finding.severity]);
export const nameForPrecheckKey = (key: string): string => PRECHECK_ITEM_NAMES[key] ?? 'a check without a name';
/** The name of a finding's check: the registered one, or the title it was handed in with. */
export const nameOf = (finding: Pick<PrecheckFinding, 'key' | 'title_zh'>): string => PRECHECK_ITEM_NAMES[finding.key] ?? said(finding.title_zh);
/** A text of a finding as a sentence: another component may have handed it in, in its own words. */
const sentence = (text: string): string => (/[.!?…”]$/u.test(said(text)) ? said(text) : `${said(text)}.`);

export interface AutoFixExecutionContext {
  bed_id: string;
  key: 'framework_mirror' | 'framework_projection' | 'excel_template' | 'excel_contract';
  customExecutor?: () => Promise<{ ok: boolean; detail?: string }>;
}

export interface AutoFixRegistration {
  action_id: string;
  target: string;
  /** What the repair does, as the next step of a finding says it. */
  summary: string;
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
          evidence: outcome.detail ?? (outcome.ok ? successSummary : `The repair ${actionId} did not succeed`),
        };
      } catch (error) {
        const errorType = error instanceof Error && error.name ? error.name : 'RepairError';
        return {
          ok: false,
          evidence: `Not known: the repair stopped with ${errorType}`,
        };
      }
    }
    return {
      ok: false,
      evidence: `The repair ${actionId} cannot be made: this component has no function for it`,
    };
  };
}

/** Rule #5: authoritative registry binding every `auto_fix` key to a concrete function. */
export const AUTO_FIX_REGISTRY: Readonly<Record<string, AutoFixRegistration>> = {
  framework_mirror: {
    action_id: 'sync_framework_mirror',
    target: 'automation-platform/gateway:framework_mirror',
    summary: 'copy the source code of the executor again, with scp or from the build directory',
    fix: makeRegistryFix('sync_framework_mirror', 'The source code of the executor was copied again'),
  },
  framework_projection: {
    action_id: 'refresh_rules_projection',
    target: 'automation-platform/gateway:rules_projection',
    summary: 'derive the rules again from the present rules identity of the gateway',
    fix: makeRegistryFix('refresh_rules_projection', 'The rules were derived again from the present rules identity of the gateway'),
  },
  excel_template: {
    action_id: 'redeploy_excel_template',
    target: 'automation-platform/workbook:template',
    summary: 'issue and deploy the workbook template again for the present rules identity',
    fix: makeRegistryFix('redeploy_excel_template', 'The workbook template was issued and deployed again for the present rules identity'),
  },
  excel_contract: {
    action_id: 'regenerate_excel_contract',
    target: 'automation-platform/workbook:contract',
    summary: 'derive the functions a test case may use again from the source code of the executor',
    fix: makeRegistryFix('regenerate_excel_contract', 'The functions a test case may use were derived again and fit the present source code'),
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
      ? ': the device refused to read the local file and says that it does not support ' + reading.rejectedProtocols!.join(', ')
      : ': the client of the device does not list the protocol ' + service.application;
    return { key, title_zh: titleForPrecheckKey(key), owner_component: 'automation_platform', device: service.host,
      severity: '严重问题', remediation_kind: 'human_action',
      evidence: identity + fact + '. The local file was not checked. ' + reading.reference,
      next_action: '' };
  }
  if (!reading || !/^src:[0-9a-f]{64}$/.test(reading.reference) || typeof reading.available !== 'boolean' ||
      (reading.available && service.auth_ref && typeof reading.authenticated !== 'boolean') ||
      (reading.available && (!service.auth_ref || reading.authenticated) && service.file && !reading.absent &&
       (!reading.file || !Number.isSafeInteger(reading.file.bytes) || reading.file.bytes < 0 || !/^[0-9a-f]{64}$/.test(reading.file.sha256)))) {
    return unreadFinding(key, 'there is no usable reading of ' + identity, 'Read this service again, then run the precheck again', service.host);
  }
  const problem = !reading.available ? 'the service is not available' : service.auth_ref && !reading.authenticated ? 'the sign-in failed' :
    service.file && reading.absent ? 'the file is not there' :
    service.file && (reading.file?.sha256 !== service.file.sha256 || reading.file?.bytes !== service.file.bytes)
      ? 'the length or the digest of the test file differs' : reading.ok === false ? 'the protocol of the service was not verified' : null;
  return { key, title_zh: titleForPrecheckKey(key), owner_component: 'automation_platform', device: service.host,
    severity: problem ? '严重问题' : '正常', remediation_kind: problem ? 'human_action' : 'notify_only',
    evidence: identity + ': ' + (problem ?? 'as registered') + '. ' + reading.reference,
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
      evidence: `Not known: the check itself failed (checker_exception:${errorType})`,
      next_action: 'Restore the connection to the executor, then run the precheck again',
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
    evidence: `Not known: ${evidence}`,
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
    evidence: 'Not known: the knowledge side checks this, and its result was not handed in. This component cannot read it',
    next_action: 'Get the result of the knowledge side and run the precheck again with it in probe.extra_findings',
  };
}

/** An item that reads the devices, in a component that has no function to read them with. */
function noDeviceReader(key: string, device?: string): PrecheckFinding {
  return unreadFinding(
    key,
    'this component has no way to read the devices of this environment',
    'An administrator gives this component a way to read the devices of this environment. Then run the precheck again',
    device,
  );
}

function normalizeBedFindings(bed: StoredBedRecord | undefined, secrets: Readonly<Record<string, string>>): PrecheckFinding[] {
  const out: PrecheckFinding[] = [];
  if (!bed) return out;
  for (const dev of bed.inventory.devices) {
    if (dev.health === 'unknown') {
      out.push(unreadFinding('device_health', 'the state of the device was not read', 'Check the state of the device, then run the precheck again', dev.name));
    } else if (dev.health !== 'healthy') {
      out.push({
        key: 'device_health',
        title_zh: titleForPrecheckKey('device_health'),
        owner_component: 'automation_platform',
        device: dev.name,
        severity: '严重问题',
        remediation_kind: 'human_action',
        evidence: sanitizePrecheckText(`${dev.name} (${dev.management_ip}) is ${dev.health}`, secrets),
        next_action: `Ask the owner of the environment ${quoted(bed.owner.display_name)} to repair the device, then run the precheck again`,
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
        evidence: `Not known: what is left on the devices could not be read (checker_exception:${errorType})`,
        next_action: 'Restore the read access to every device under test, then run the precheck again',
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
      evidence: `Left on the devices: ${knownLedger.length} from this system, ${foreignItems.length} from elsewhere`,
      next_action: confirmed
        ? 'The user confirmed it. Clear the list that was shown: the devices are read again after it'
        : 'Show the user the whole list. Clear it when the user agrees',
    });
  } else if (probeFn) {
    findings.push({
      key: checkKey,
      title_zh: titleForPrecheckKey(checkKey),
      owner_component: 'automation_platform',
      severity: '正常',
      remediation_kind: 'human_action',
      evidence: 'Nothing is left on the devices that were read',
      next_action: 'Nothing to do',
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
      evidence: 'Not known: the precheck itself returned no result',
      next_action: 'Restore the connection to the jump host and to the gateway, then run the precheck again',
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
          'the call does not bring what Circle read of the jump host: account, credential and confirmed host key',
          'Read them in the terminal of Circle and run the precheck again with them in probe.jump_host',
          'jump-host',
        ),
      );
    } else {
      findings.push(
        await runProbeSafely('jumphost', 'jump-host', 'automation_platform', async () => {
          const host = input.jump_host?.host ?? input.bed?.inventory.jump_host;
          const missing: string[] = [];
          if (!host?.trim()) missing.push('address');
          if (input.jump_host && !input.jump_host.user?.trim()) missing.push('account');
          if (input.jump_host && !input.jump_host.credential_ref?.trim() && !input.jump_host.key_path?.trim()) missing.push('key or credential');
          if (input.jump_host && !input.jump_host.host_key_trusted) missing.push('confirmed host key');
          if (missing.length > 0) {
            return {
              key: 'jumphost',
              title_zh: titleForPrecheckKey('jumphost'),
              owner_component: 'automation_platform',
              device: 'jump-host',
              severity: '严重问题',
              remediation_kind: 'human_action',
              evidence: `Missing for the jump host: ${missing.join(', ')}`,
              next_action: 'Set the address, the account and the credential of the jump host in the terminal and confirm the fingerprint of its host key, then run the precheck again',
            };
          }
          return {
            key: 'jumphost',
            title_zh: titleForPrecheckKey('jumphost'),
            owner_component: 'automation_platform',
            device: 'jump-host',
            severity: '正常',
            remediation_kind: 'human_action',
            evidence: sanitizePrecheckText(`The jump host ${host ?? ''} is set up and its host key is confirmed`, secrets),
            next_action: 'Nothing to do',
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
            next_action: probe.ok ? 'Nothing to do' : `Repair it with bed/repair: ${reg.summary}`,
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
          evidence: hasIp ? `The management address of ${dev.name} (${dev.management_ip}) is registered. Its sign-in is kept in the user's own Circle and was not checked here` : `${dev.name} has no management address`,
          next_action: hasIp ? 'Nothing to do' : `Register the management address of ${dev.name} and save its sign-in. Then the help of its commands can be read`,
        });
      }
    }

    // #17 serial_reset_channel: what Circle read of its own configuration. A call that says nothing about it was not read, so it is
    // unknown; read and found not set up, it only warns.
    if (input.serial_reset_configured === undefined) {
      findings.push(
        unreadFinding(
          'serial_reset_channel',
          'the call does not say whether the reset over the serial port is set up',
          'Run the precheck again with what Circle read of it in probe.serial_reset_configured',
        ),
      );
    } else {
      findings.push({
        key: 'serial_reset_channel',
        title_zh: titleForPrecheckKey('serial_reset_channel'),
        owner_component: 'automation_platform',
        severity: input.serial_reset_configured ? '正常' : '警告',
        remediation_kind: 'notify_only',
        evidence: input.serial_reset_configured ? 'The reset over the serial port is set up' : 'The reset over the serial port is not set up. Compiling and test execution work without it',
        next_action: input.serial_reset_configured ? 'Nothing to do' : 'To reset a device over its serial port after a failure, add a serial adapter to the component',
      });
    }
    // #18 web_terminal_env is the reference system's own screen: it does not apply here, whatever the call says.
    findings.push({
      key: 'web_terminal_env',
      title_zh: titleForPrecheckKey('web_terminal_env'),
      owner_component: 'not_applicable',
      severity: '提示',
      remediation_kind: 'notify_only',
      evidence: 'The jump host is reached from the local terminal, so no web terminal is used',
      next_action: 'Nothing to set up',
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
            evidence: pass ? 'Test results can be read back over the jump host: at least one of the two ways answered' : 'Test results cannot be read back over the jump host: neither the export nor the status query answers',
            next_action: pass ? 'Nothing to do' : 'Set the export path of the results on the jump host and open the status query, then run the precheck again',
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
        evidence: 'No device of the environment is marked as a target of test execution',
        next_action: 'Mark at least one device of the inventory with dispatch_target, then run the precheck again',
      });
    } else if (!probe.target_build?.trim()) {
      // The build to test is what the devices' build is set against; the call carries none, so nothing was compared.
      findings.push(
        unreadFinding(
          'bed_device_build',
          'the call does not name the build to test, so there is nothing to compare the installed builds with',
          'Run the precheck again with the build to test in probe.bed_probe.target_build',
        ),
      );
    } else {
      for (const dev of targetDevices) {
        const expected = probe.target_build;
        if (!dev.installed_build?.trim()) {
          findings.push(unreadFinding('bed_device_build', `no build is registered for ${dev.name}`, 'Read the present build with bed/recheck', dev.name));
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
            ? `${dev.name} is registered with the build to test (${dev.installed_build}). Only the registration was compared: the device was not read`
            : `${dev.name} is registered with ${dev.installed_build}, and the build to test is ${expected}. Only the registration was compared: the device was not read`,
          next_action: ok ? 'Nothing to do' : `Install ${expected} on ${dev.name} with bed/upgrade before the test execution`,
        });
      }
    }

    // 2. bed_free_ips: non-reserved free IP pool check (a reading Circle hands in; without it nothing was read)
    if (probe.free_ip_pool === undefined) {
      findings.push(
        unreadFinding(
          'bed_free_ips',
          'the call does not bring the free addresses that were read',
          'Run the precheck again with the free addresses of the test networks in probe.bed_probe.free_ip_pool',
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
          ? `Addresses that can be given out by the booked inventory and the present leases: ${freePool.length}, at most one for each network under test. Whether something in the network uses them was not checked`
          : `Free addresses in the test networks: ${freePool.length}` : 'There is no free address in the test networks',
        next_action: hasFreeIps ? 'Nothing to do' : 'Release what is held and not needed any more, or register more free addresses, then run the precheck again',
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
      .map(([addr, devs]) => `${addr} (${[...devs].join(', ')})`);
    const ifOk = emptyIfDevs.length === 0 && conflicts.length === 0;
    findings.push({
      key: 'bed_interface_addresses',
      title_zh: titleForPrecheckKey('bed_interface_addresses'),
      owner_component: 'automation_platform',
      severity: ifOk ? '正常' : '严重问题',
      remediation_kind: 'human_action',
      evidence: ifOk
        ? `Every device has its interface addresses (${totalSeen.size}), and none is there twice`
        : [emptyIfDevs.length > 0 ? `Without an interface address: ${[...new Set(emptyIfDevs)].join(', ')}` : '', conflicts.length > 0 ? `On more than one device: ${conflicts.join('; ')}` : ''].filter((part) => part !== '').join('. '),
      next_action: ifOk ? 'Nothing to do' : 'Correct the addresses and write them into the registration with bed/recheck before the test execution',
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
          'the call does not say whether the rules of the executor fit the devices',
          'Run the precheck again with this reading in probe.bed_probe.executor_rules_match',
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
        evidence: rulesMatch ? 'The rules of the executor fit the devices of the environment'
          : input.inventory_reading && input.inventory_reading.booked !== input.inventory_reading.registered
            ? `The booking uses the inventory ${input.inventory_reading.booked}, and the registered one is ${input.inventory_reading.registered}`
            : 'The rules of the executor do not fit the registered devices',
        next_action: rulesMatch ? 'Nothing to do' : 'Find an environment that fits with bed/match, or choose the cases that fit these devices, before the test execution',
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
          'the call does not bring the rules identity that the gateway reports',
          'Let the gateway report its present rules identity and run the precheck again with it in probe.bed_probe.observed_rules_identity_sha256',
        ),
      );
    } else if (expectedIdentity === undefined) {
      findings.push(
        unreadFinding(
          'bed_rules_identity',
          'neither the registration nor the call has the rules identity that is needed, so there is nothing to compare the one of the gateway with',
          'Run the precheck again with it in probe.bed_probe.expected_rules_identity_sha256',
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
          ? 'The gateway has the rules identity that is needed'
          : `The gateway has the rules identity ${observedIdentity}, and the registration needs ${expectedIdentity}`,
        next_action: idOk ? 'Nothing to do' : `Install the rules with the identity ${expectedIdentity} on the gateway and check the environment again with bed/recheck before the test execution`,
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
              next_action: ok ? 'Nothing to do' : fix,
            }
          : unreadFinding(key, 'the call does not bring a result for this, and this component cannot check the workbook', 'Circle checks this on the workbook. Run the precheck again with its result in probe.workbook_probe');

      findings.push(
        workbookItem(
          'test_commands_non_empty',
          said(checked.test_commands_non_empty, checked.missing_command_cases),
          cmdOk,
          'Every case of the workbook has commands',
          `Cases without commands: ${(checked.missing_command_cases ?? []).join(', ') || 'not named'}`,
          'Add the commands of these cases and write the workbook again before the test execution',
        ),
        workbookItem(
          'device_keys_bound',
          said(checked.device_keys_bound, checked.unbound_device_keys),
          devOk,
          'Every device name of the workbook is a device of the environment',
          `Device names that the environment does not have: ${(checked.unbound_device_keys ?? []).join(', ') || 'not named'}`,
          'Use the device names of the environment and write the workbook again',
        ),
        workbookItem(
          'variables_resolved',
          said(checked.variables_resolved, checked.unresolved_variables),
          varOk,
          'No variable of the workbook is open',
          `Open variables: ${(checked.unresolved_variables ?? []).join(', ') || 'not named'}`,
          'Fill in the real addresses and check the workbook again',
        ),
        workbookItem(
          'cleanup_paired',
          said(checked.cleanup_paired, checked.unpaired_cleanup_cases),
          cleanOk,
          'Every change in the workbook has its cleanup',
          `Cases without their cleanup: ${(checked.unpaired_cleanup_cases ?? []).join(', ') || 'not named'}`,
          'Add the steps with cleanup:true that undo what these cases change',
        ),
      );
      return {
        key: 'workbook_case_preflight',
        title_zh: titleForPrecheckKey('workbook_case_preflight'),
        owner_component: 'automation_platform',
        severity: cmdOk && devOk && varOk && cleanOk ? '正常' : '提示',
        remediation_kind: 'notify_only',
        evidence: cmdOk && devOk && varOk && cleanOk ? 'The four checks of the workbook passed' : 'A check of the workbook did not pass',
        next_action: cmdOk && devOk && varOk && cleanOk ? 'Nothing to do' : 'Correct the workbook as its checks say, then run the precheck again',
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
      text: formatCallErrorEnglish('invalid_parameters', `The user was told of nothing of what is on the devices (${found.length}), and nothing was cleared`, 'Show the user the list. When the user agrees, call again with it in approved_items'),
      cleared: [],
      remaining: found,
    };
  }
  if (!user_confirmed) {
    return {
      ok: false,
      text: formatCallErrorEnglish('invalid_parameters', `The user has not confirmed what is left on the devices (${itemsToClear.length}), and nothing was cleared`, 'Show the user the whole list and ask'),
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
      text: formatCallErrorEnglish('temporarily_unavailable', `Clearing the devices stopped with ${errorType}. What was cleared is not known`),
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
      text: formatCallErrorEnglish('temporarily_unavailable', `The list was cleared, and reading the devices again stopped with ${errorType}. Whether they are clean is not known`),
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
      text: formatCallErrorEnglish('temporarily_unavailable', `The list was cleared, and this is still on the devices (${remaining.length}): ${remaining.map(said).join('; ')}`, 'Deal with it, then run the precheck again'),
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
    `Addresses that can be given out by the inventory and the present leases: ${probe.free_ip_pool.length}, at most one for each network under test. Whether something in the network uses them was not checked`, [inventory.booked]);
  if (!references) return verified;
  const tables = references.residuals.flatMap(row => row.references);
  if (typeof probe.residual_observations === 'function' && !report.residual_cleanup.detected && !residualReadUnknown(report) &&
      references.residuals.every(row => row.references.length > 0)) {
    add('bed_residual_scan', `${countOf(tables.length, 'registered check')} on ${countOf(references.residuals.length, 'device')} under test found nothing left`, tables);
  }
  if (probe.executor_rules_match === true) add('bed_executor_rules_match',
    'The resources of the executor and the devices under test are those of the booked inventory. The version of the gateway, its interface and the registered execution requirements fit', [inventory.booked, references.response]);
  if (probe.observed_rules_identity_sha256 && /^[a-f0-9]{64}$/.test(probe.observed_rules_identity_sha256) &&
      probe.expected_rules_identity_sha256 === probe.observed_rules_identity_sha256) {
    add('bed_rules_identity', 'The source digest of the runner on the gateway is the registered one', [references.response]);
  }
  return verified;
}

/** Rule #8: the findings as a text for a model, each check under its name (never raw internal keys). */
export function formatAutomationPrecheckReport(report: EnvironmentPrecheckReport, services: ReturnType<typeof verifiedServices> = [], checked: ReturnType<typeof verifiedBedChecks> = []): string {
  const hasUnknown = report.findings.some((f) => f.unknown_from_checker_error === true);
  const statusLabel = hasUnknown ? 'not known, so not ready' : report.ready ? 'ready' : 'not ready';
  const lines = [`Precheck of ${report.bed_id}: ${statusLabel}`];
  for (const f of report.findings) {
    if (f.severity === '正常' && !f.unknown_from_checker_error) continue;
    const where = f.device ? `, ${f.device}` : '';
    lines.push(`- [${levelOf(f)}${where}] ${nameOf(f)}: ${sentence(f.evidence)}${f.next_action ? ` Next: ${sentence(f.next_action)}` : ''}`);
  }
  if (report.residual_cleanup.detected) {
    const all = [...report.residual_cleanup.known_ledger_items, ...report.residual_cleanup.foreign_items_to_clear];
    lines.push(`Left on the devices, to be confirmed by the user before it is cleared (${all.length}):`);
    for (const item of all) lines.push(`  - ${said(item)}`);
  }
  for (const row of checked) lines.push(`- [verified] ${nameForPrecheckKey(row.key)}: ${sentence(row.evidence)}`);
  if (services.length) {
    lines.push(`The gateway checked ${countOf(services.length, 'service')}. What the test cases show on the devices is checked on its own.`);
    for (const service of services) {
      const auth = service.authenticated ? ', sign-in passed' : '';
      const file = service.file ? `, file of ${service.file.bytes} bytes with the registered digest` : '';
      lines.push(`- ${service.name} (${service.host}, ${service.application})${auth}${file}`);
    }
  }
  return lines.join('\n');
}
