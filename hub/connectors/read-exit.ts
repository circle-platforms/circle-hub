// Caller-visible exit for a failed source read, keyed only by the connector error code.
// Transport failures, external permission refusals (SOURCE_FORBIDDEN) and shared business-system credential/login failures
// tell Circle the missing fact (and non-secret system identity) and the next step.
// Credential echoes (SOURCE_CREDENTIAL, B02 R[6]), local access denials and invalid readers stay neutral (caller: null); admin commands stay in the admin reason.
// Neither text is chosen by matching the failure message. Hosts, tokens and response bodies stay out of the caller text.
import { secretNameOf } from '../../contracts/src/variables.ts';
import { CONNECTOR_ERRORS, type ConnectorErrorCode } from './errors.ts';

export type ReadExitProtocol = 'SOURCE_READ_FAILED' | 'SOURCE_READ_LIMIT' | 'SOURCE_REDIRECT_REFUSED' | 'SOURCE_RETRYABLE' | 'SOURCE_UNAVAILABLE' | 'SOURCE_NOT_PERMITTED' | 'SUBMISSION_SCHEMA_VIOLATION';

export interface CallerExit {
  protocol: ReadExitProtocol;
  /** The missing fact. */
  message: string;
  /** Who does what, and how the read continues. */
  fix: string;
}

/** How the administrator command is built. `account` has no resource command. */
export type AdminExitKind = 'show' | 'reset-login' | 'list' | 'pack-list' | 'account';

export interface ReadExit {
  /** Null when this code is not a caller-visible read failure (a disabled reader, echoed credential, or an admin-only refusal). */
  caller: CallerExit | null;
  admin: AdminExitKind;
}

const RETRY_FIX = '稍后用同样参数重新开始；仍失败请管理员检查资源地址与网络';
const SHOW_FIX = '请管理员检查资源地址与网络后，用同样参数重新开始';
/** Credential echoes and identity failures stay SOURCE_UNAVAILABLE for the caller. The command is admin-only. */
const hidden = (admin: AdminExitKind): ReadExit => ({ caller: null, admin });

const caller = (protocol: ReadExitProtocol, message: string, fix: string): CallerExit => ({ protocol, message, fix });

type SystemScopedCode = 'SOURCE_LOGIN_EXPIRED' | 'LOGIN_FAILED' | 'CREDENTIAL_REFUSED' | 'CREDENTIAL_MISSING' | 'SOURCE_FORBIDDEN';
const SYSTEM_SCOPED_FACTS: Record<SystemScopedCode, { protocol: ReadExitProtocol; fact: (system: string) => string; fix: (system: string) => string }> = {
  SOURCE_LOGIN_EXPIRED: {
    protocol: 'SOURCE_UNAVAILABLE',
    fact: (system) => `业务系统 ${system} 登录失败（登录已过期），当前无法读取`,
    fix: (system) => `请 Hub 管理员更新或重置 ${system} 的账号凭据后，再用同样参数重新开始`,
  },
  LOGIN_FAILED: {
    protocol: 'SOURCE_UNAVAILABLE',
    fact: (system) => `业务系统 ${system} 登录失败，当前无法读取`,
    fix: (system) => `请 Hub 管理员更新或重置 ${system} 的账号凭据或检查登录服务后，再用同样参数重新开始`,
  },
  CREDENTIAL_REFUSED: {
    protocol: 'SOURCE_UNAVAILABLE',
    fact: (system) => `业务系统 ${system} 拒绝了当前账号凭据（登录失败），当前无法读取`,
    fix: (system) => `请 Hub 管理员更新或重置 ${system} 的账号凭据后，再用同样参数重新开始`,
  },
  CREDENTIAL_MISSING: {
    protocol: 'SOURCE_UNAVAILABLE',
    fact: (system) => `业务系统 ${system} 缺少可用账号凭据（登录失败），当前无法读取`,
    fix: (system) => `请 Hub 管理员设置或更新 ${system} 的账号凭据后，再用同样参数重新开始`,
  },
  SOURCE_FORBIDDEN: {
    protocol: 'SOURCE_NOT_PERMITTED',
    fact: (system) => `Hub 已允许读取业务系统 ${system}，但该外部系统对 Hub 所用账号拒绝访问（没有权限）`,
    fix: (system) => `请找 ${system} 的维护者为 Hub 所用账号开通该对象的读取权限后，再用同样参数重新开始`,
  },
};

export function systemCredentialCallerExit(code: ConnectorErrorCode, systemLabel: string): CallerExit | null {
  if (!Object.hasOwn(SYSTEM_SCOPED_FACTS, code)) return null;
  const template = SYSTEM_SCOPED_FACTS[code as SystemScopedCode];
  return { protocol: template.protocol, message: template.fact(systemLabel), fix: template.fix(systemLabel) };
}

/** One row per connector code. A new code fails this record until it has an exit. */
export const READ_EXITS: Record<ConnectorErrorCode, ReadExit> = {
  ROUTE_REFUSED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.ROUTE_REFUSED, '缺少符合路由声明的读取请求；由系统包负责人修复规划，按允许路由重读'), admin: 'show' },
  ORIGIN_REFUSED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.ORIGIN_REFUSED, '规划链接不在允许的同源范围；由资源管理员检查地址声明或系统包负责人修复规划后重读'), admin: 'show' },
  PLAINTEXT_REFUSED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.PLAINTEXT_REFUSED, '本地传输策略拒绝经明文发送凭据；由资源管理员检查 HTTPS 与地址声明后重读'), admin: 'show' },
  SOURCE_REDIRECT_REFUSED: { caller: caller('SOURCE_REDIRECT_REFUSED', CONNECTOR_ERRORS.SOURCE_REDIRECT_REFUSED, '由资源管理员检查来源给出的 Location 与路由声明，修复配置后按原对象重读'), admin: 'show' },
  RESPONSE_TOO_LARGE: { caller: caller('SOURCE_READ_LIMIT', CONNECTOR_ERRORS.RESPONSE_TOO_LARGE, '由资源管理员调整声明或缩小读取范围后重新完整读取'), admin: 'show' },
  SOURCE_TIMEOUT: { caller: caller('SOURCE_RETRYABLE', CONNECTOR_ERRORS.SOURCE_TIMEOUT, RETRY_FIX), admin: 'show' },
  SOURCE_UNREACHABLE: { caller: caller('SOURCE_RETRYABLE', CONNECTOR_ERRORS.SOURCE_UNREACHABLE, RETRY_FIX), admin: 'show' },
  SOURCE_ABSENT: { caller: caller('SOURCE_READ_FAILED', '未读到要求的锁定修订', '未读到要求的锁定修订；由资源管理员检查对象修订后重读，需要改修订时开始新运行'), admin: 'show' },
  SOURCE_FORBIDDEN: { caller: systemCredentialCallerExit('SOURCE_FORBIDDEN', '该业务系统')!, admin: 'show' },
  SOURCE_HTTP_STATUS: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.SOURCE_HTTP_STATUS, '来源明确以非成功 HTTP 状态作答；由资源管理员检查路由、参数与系统状态后重读'), admin: 'show' },
  SOURCE_LOGIN_EXPIRED: { caller: systemCredentialCallerExit('SOURCE_LOGIN_EXPIRED', '该业务系统')!, admin: 'reset-login' },
  SOURCE_ENVELOPE_ERROR: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.SOURCE_ENVELOPE_ERROR, '来源在应答信封中明确报错；由资源管理员检查参数与系统状态后重读'), admin: 'show' },
  SOURCE_MALFORMED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.SOURCE_MALFORMED, '缺少符合声明格式的应答；由资源管理员检查应答格式与路由声明，修复后重读'), admin: 'show' },
  SOURCE_CREDENTIAL: hidden('show'),
  LOGIN_FAILED: { caller: systemCredentialCallerExit('LOGIN_FAILED', '该业务系统')!, admin: 'reset-login' },
  CREDENTIAL_REFUSED: { caller: systemCredentialCallerExit('CREDENTIAL_REFUSED', '该业务系统')!, admin: 'reset-login' },
  CREDENTIAL_MISSING: { caller: systemCredentialCallerExit('CREDENTIAL_MISSING', '该业务系统')!, admin: 'reset-login' },
  PLAN_INVALID: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.PLAN_INVALID, '缺少符合契约的完整读取计划；由系统包负责人检查规划函数与路由，修复后重读'), admin: 'show' },
  // The one read failure that is the caller's own input and nothing else: the system pack's own description of its keys rejects
  // the key before any request is sent (ReadDeclaration.key_description). The reader's answer says which key and shows that
  // description (readKeyRefusal); no credential, host or other member's content is in it, and D05 R[3] is unchanged for a read
  // that sent a request.
  KEY_INVALID: { caller: caller('SUBMISSION_SCHEMA_VIOLATION', CONNECTOR_ERRORS.KEY_INVALID, '照上面的写法改正键，再用同样的其他输入重新开始'), admin: 'show' },
  PROJECTION_FAILED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.PROJECTION_FAILED, '缺少符合投影契约的出件；由系统包负责人检查投影输入、输出与回读，修复后重读'), admin: 'show' },
  FUNCTION_FAILED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.FUNCTION_FAILED, '缺少包函数的成功出件；由系统包负责人修复函数后重读'), admin: 'show' },
  // The Hub's own sandbox could not run or watch the function (decision 114), or the function ran out of its time: Hub already retried once, nothing is wrong with the pack. Told as a fault that
  // stays, one such read ended a compile on 2026-12-24 that the next ask would have opened.
  SANDBOX_UNAVAILABLE: { caller: caller('SOURCE_RETRYABLE', CONNECTOR_ERRORS.SANDBOX_UNAVAILABLE, 'Hub 已在服务内重试过一次；原样重读；连续出现时请 Hub 管理员检查沙箱的进程观测、系统负载和隔离'), admin: 'show' },
  READ_LIMIT: { caller: caller('SOURCE_READ_LIMIT', CONNECTOR_ERRORS.READ_LIMIT, '由资源管理员调整声明或缩小读取范围后重新完整读取'), admin: 'show' },
  STORE_FAILED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.STORE_FAILED, '缺少已保存并可回读的来源原件；由 Hub 管理员修复对象存储，必要时从备份恢复后重读'), admin: 'show' },
  RESOURCE_UNAVAILABLE: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.RESOURCE_UNAVAILABLE, SHOW_FIX), admin: 'list' },
  READ_UNDECLARED: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.READ_UNDECLARED, '由系统包负责人补上这种外部对象的读取声明后重读'), admin: 'show' },
  PACK_UNAVAILABLE: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.PACK_UNAVAILABLE, '由管理员重新发布或恢复该系统包后，用同样参数重新开始'), admin: 'pack-list' },
  PROFILE_INVALID: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.PROFILE_INVALID, '由系统包负责人修正 system.json 后重读'), admin: 'show' },
  RESOURCE_INVALID: { caller: caller('SOURCE_READ_FAILED', CONNECTOR_ERRORS.RESOURCE_INVALID, '由管理员修正资源配置后，用同样参数重新开始'), admin: 'show' },
  ACCESS_DENIED: { caller: null, admin: 'account' },
  READER_INVALID: { caller: null, admin: 'account' },
  // Nobody waits for this answer: the operation that asked ended the read itself.
  READ_ABANDONED: hidden('show'),
};

export function readExit(code: ConnectorErrorCode): ReadExit {
  return READ_EXITS[code];
}

export function secretNamesOf(credentials: Readonly<Record<string, string>> | null | undefined): string[] {
  if (credentials == null) return [];
  return [...new Set(Object.values(credentials).map(secretNameOf).filter((name): name is string => name !== null))].sort();
}

/** The administrator's next command. Secret names may appear; secret values and hosts do not. */
export function adminCommand(kind: AdminExitKind, resource: string, secretNames: readonly string[] = []): string {
  const id = resource.trim();
  const show = id === '' ? 'circle-hub resource list' : `circle-hub resource show ${id}`;
  if (kind === 'show') return show;
  if (kind === 'list') return 'circle-hub resource list';
  if (kind === 'pack-list') return 'circle-hub pack list';
  if (kind === 'account') return '由管理员检查账号是否启用';
  const names = [...new Set(secretNames)].sort();
  const set = names.length === 0 ? '' : `circle-hub secret set ${names.map(name => `--name ${name}`).join(' ')} 或 `;
  return `${set}circle-hub resource reset-login ${id === '' ? '<资源>' : id}`;
}
