import { HubReplyError } from './generated/skills/run-tools/hub-client/index.ts';
import type { CallErrorCategory as CallErrorCode } from './generated/vocabulary.ts';
import { CallFailure, callFailureData, type CallFailureFields } from './text.ts';
import type { Failure } from './failure.ts';

export const SYSEXITS = {
  EX_OK: 0,
  EX_USAGE: 64,
  EX_DATAERR: 65,
  EX_UNAVAILABLE: 69,
  EX_SOFTWARE: 70,
  EX_TEMPFAIL: 75,
  EX_NOPERM: 77,
  EX_CONFIG: 78,
} as const;
export type SysExitCode = (typeof SYSEXITS)[keyof typeof SYSEXITS];

export interface ExitCallFailureFields extends CallFailureFields {
  exitCode?: SysExitCode;
  /** What kind of failure it is, by which people are told of it (failure.ts). */
  failure?: Failure;
}

export class ExitFailure extends CallFailure {
  readonly exitCode?: SysExitCode;
  readonly failure?: Failure;
  constructor(category: CallErrorCode, fact: string, next_action: string, fields: ExitCallFailureFields = {}) {
    super(category, fact, next_action, fields);
    this.exitCode = fields.exitCode;
    if (fields.failure !== undefined) this.failure = fields.failure;
  }
}

export function failExit(category: CallErrorCode, fact: string, next_action: string, fields: ExitCallFailureFields = {}): never {
  throw new ExitFailure(category, fact, next_action, fields);
}

export function httpStatusExitCode(status: number): SysExitCode {
  if (status === 400) return SYSEXITS.EX_USAGE;
  if (status === 401 || status === 403) return SYSEXITS.EX_NOPERM;
  if (status === 404 || status === 410 || status === 422) return SYSEXITS.EX_DATAERR;
  if (status === 409 || status === 423 || status === 429 || status === 408) return SYSEXITS.EX_TEMPFAIL;
  if (status === 502 || status === 503 || status === 504) return SYSEXITS.EX_UNAVAILABLE;
  return SYSEXITS.EX_SOFTWARE;
}

export function hubReplyExitCode(error: unknown): SysExitCode | null {
  return error instanceof HubReplyError ? httpStatusExitCode(error.status) : null;
}

export function categoryToSysExit(category: CallErrorCode | null): SysExitCode {
  if (category === 'permission_denied') return SYSEXITS.EX_NOPERM;
  if (category === 'occupied') return SYSEXITS.EX_TEMPFAIL;
  if (category === 'temporarily_unavailable') return SYSEXITS.EX_UNAVAILABLE;
  if (category === 'invalid_parameters' || category === 'not_found') return SYSEXITS.EX_DATAERR;
  return SYSEXITS.EX_SOFTWARE;
}

const CLI_USAGE_PATTERNS = [
  /^参数写法不对，不支持单独的参数$/,
  /^选项 .+ 不能用 = 连接参数值$/,
  /^未知选项 --/,
  /^选项 --.+ 必须只写一次且紧跟一个值$/,
  /^缺少必填参数 --/,
];

export function callFailureExitCode(error: unknown): SysExitCode {
  if (error instanceof ExitFailure && error.exitCode !== undefined) return error.exitCode;
  if (error instanceof CallFailure) {
    if (error.path === '/hub') return SYSEXITS.EX_USAGE;
    if (error.category === 'permission_denied' && error.fact.startsWith('Circle 里没有存密钥 ')) return SYSEXITS.EX_CONFIG;
    if (error.category === 'invalid_parameters' && error.fact.startsWith('标准输入里没有令牌')) return SYSEXITS.EX_CONFIG;
    if (error.category === 'invalid_parameters' && CLI_USAGE_PATTERNS.some((rx) => rx.test(error.fact))) return SYSEXITS.EX_USAGE;
  }
  return categoryToSysExit(callFailureData(error).category);
}

export function clientErrorExitCode(error: unknown): SysExitCode {
  return hubReplyExitCode(error) ?? callFailureExitCode(error);
}
