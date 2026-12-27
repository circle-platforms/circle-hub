import { VerdictSchema } from '../../contracts/generated/vocabulary.ts';
import { currentProjection, sha256Hex, type RecordsKit } from '../records/api.ts';
import type { JobStatus } from './service.ts';
import type { RunJob } from './read-runs.ts';
import { hasSupersededManifest, releaseNextStep, UPDATE_MANIFEST, warrantVersions } from './refusal-text.ts';

/** residue: the fact is about state that earlier work left on a device, or about a read that would have shown it. */
export interface DispatchMissingFact { fact: string; next_action: string; residue?: true }
export interface DispatchDiagnostics {
  outcome: JobStatus['outcome'];
  submission_verified?:boolean;
  booking?:JobStatus['booking'];
  error_code?: JobStatus['error_code'];
  frozen: boolean;
  not_sent?: boolean;
  report_pending?: boolean;
  unresolved?: boolean;
  missing_facts: DispatchMissingFact[];
  next_action: string;
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const clip = (value: string): string => value.slice(0, 800);
/** The checks of a seat are named by what they read: version, interfaces, residue-1, residue-2 (hub/dispatch/probes.ts). */
const ofResidue = (check: string | undefined): { residue?: true } => (check?.startsWith('residue') ? { residue: true } : {});
const SETTLED_VERDICT = VerdictSchema.extract(['pass', 'fail']);
export const BOOKING_NEXT = '先预订整个测试环境，再带着预订重新开始运行';

export async function reportMissingFacts(records: Pick<RecordsKit, 'objects'>, job: RunJob, admin: boolean): Promise<Pick<DispatchDiagnostics, 'unresolved' | 'missing_facts'>> {
  const reference = job.status.result;
  if (!reference || !/^src:[0-9a-f]{64}$/.test(reference) || job.status.outcome === 'not_dispatched') return { missing_facts: [] };
  try {
    const bytes = await records.objects.get(reference.slice(4));
    if (!bytes || sha256Hex(bytes) !== reference.slice(4)) return { missing_facts: [] };
    const report = object(currentProjection(JSON.parse(Buffer.from(bytes).toString('utf8')), reference.slice(4)));
    if (!report || report.job !== job.job || report.sha256 !== job.sha256 || !Array.isArray(report.rows)) return { missing_facts: [] };
    const rows = report.rows.map(object);
    if (rows.length !== job.items.length || new Set(rows.map(row => row?.item)).size !== job.items.length || rows.some(row => !row || !job.items.includes(String(row.item)) || typeof row.verdict !== 'string')) return { missing_facts: [] };
    const unresolved = rows.filter(row => !SETTLED_VERDICT.safeParse(row!.verdict).success);
    const facts: DispatchMissingFact[] = [];
    for (const row of unresolved) {
      if (admin && typeof row!.missing_fact === 'string' && typeof row!.next_action === 'string') {
        facts.push({ fact: clip(row!.missing_fact), next_action: clip(row!.next_action) });
      } else {
        const missing = Array.isArray(row!.missing_facts) ? row!.missing_facts : [];
        const fact = missing.includes('owned') ? '这次设备结果缺少可采用的归属事实' : missing.includes('report') || missing.includes('complete') ? '这次设备结果的完整报告尚未取得' : '这次设备结果的完整性前提尚未齐全';
        facts.push({ fact, next_action: '读取本次答复中的结果引用查看缺失前提；需要管理员处理的，联系管理员检查；不要重新发送作业' });
      }
    }
    return { unresolved: unresolved.length > 0, missing_facts: facts.slice(0, 16) };
  } catch { return { missing_facts: [] }; }
}

export function releaseMissingFacts(checks: NonNullable<JobStatus['admin_release']>): DispatchMissingFact[] {
  const stale = checks.some(hasSupersededManifest);
  return checks.filter(check=>check.satisfied!==true).map(check=>({
    fact:check.satisfied===null?`检查项目“${check.label}”缺少前置事实，尚未检查`:check.condition==='proof.executor_identity'?`检查项目“${check.label}”：本次核验的目标或清单摘要与当前执行器声明不一致`:check.condition==='proof.claims.warrant_id'&&warrantVersions(check.fields)?`检查项目“${check.label}”：这次核验所用的工作流版本和执行器指定的不一致`:`检查项目“${check.label}”尚未满足`,
    next_action:stale && check.blocked_by === 'proof.executor_identity' ? UPDATE_MANIFEST : releaseNextStep(check,{callerIsAdmin:false}),
  })).filter((fact,index,all)=>all.findIndex(other=>other.fact===fact.fact&&other.next_action===fact.next_action)===index).slice(0,16);
}

/** The digests a runner states of itself, as a precheck compares them with its registration: they differ after the runner was replaced and nothing else was. */
const RUNNER_IDENTITY = new Set(['interface_sha256', 'source_sha256', 'version']);

export function readConditionFact(condition: {pointer:string;operator:string}, expected?: unknown): DispatchMissingFact {
  // Only the required device count is public. Other expected values and the raw readings stay private.
  if (condition.pointer === '/seats' && condition.operator === 'at_least' && typeof expected === 'number' && Number.isSafeInteger(expected) && expected >= 0) {
    return { fact: `测试环境至少需要 ${expected} 台设备，当前未能确认数量符合要求`, next_action: '请管理员查看检查结果，处理后再试' };
  }
  const stated = /^\/runtime\/.*\/([a-z0-9_]+)$/.exec(condition.pointer)?.[1];
  if (stated !== undefined && RUNNER_IDENTITY.has(stated)) return {fact:'执行器与登记的版本或内容不一致',next_action:'请管理员检查执行器的登记信息，更新后再试'};
  return {fact:'测试环境未通过执行前的检查',next_action:'请管理员查看检查结果，处理后再试'};
}

/** A check without a seat and a name of its own is told by its place among the checks before a dispatch; its declaration and its reading stay with the administrator. */
function unnamedCheck(step: string | undefined): string {
  const place = /^precheck\.(\d+)$/.exec(step ?? '');
  if (place) return `测试执行前的第 ${Number(place[1]) + 1} 项环境只读检查没有通过`;
  return step === 'precheck.execution' ? '执行器的运行状态没有读成，或与登记的不一致' : step === 'precheck.failure' ? '测试执行前的环境检查没有读成' : '测试执行前的环境检查没有通过';
}

export function statusDiagnostics(job: Pick<RunJob, 'job' | 'status' | 'ended' | 'boundary_refused'>, admin: boolean): DispatchDiagnostics {
  const { status } = job;
  const uncertain = status.frozen || job.ended === 'unknown' || status.outcome === 'unknown';
  const next = uncertain ? admin ? `circle-hub job resume ${job.job}；只读检查原作业，不重新发送` : '目标可能已经执行；不要重新提交或另开运行重发，联系管理员检查；之后原样重新提交原提交只读进展'
    : status.booking?.coverage_complete===false?BOOKING_NEXT
    : status.booking?.coverage_complete===null?(admin?'恢复预订记录读取后重新检查覆盖范围；当前不能派发':'联系管理员恢复预订记录读取后重新检查覆盖范围；当前不能派发')
    : status.report_pending ? admin ? `circle-hub job resume ${job.job}；只读补取原报告，不重新发送` : '原样重新提交原提交读取报告进展；不要重新发送作业'
    : status.outcome === 'not_dispatched' ? admin ? `circle-hub job status ${job.job}` : job.boundary_refused || status.not_sent ? '请检查测试环境的预订，或联系管理员处理后再试' : '请管理员检查测试执行没有开始的原因'
    : admin ? `circle-hub job status ${job.job}` : '读取本次结果引用查看逐条结论；没有结论时不要当作通过';
  const missing_facts: DispatchMissingFact[] = [];
  if (admin) {
    for (const check of status.failed_checks ?? []) missing_facts.push({ fact: clip(check.missing_fact), next_action: clip(check.next_action), ...ofResidue(check.check) });
    if (status.missing_fact || status.reason) missing_facts.push({ fact: clip(status.missing_fact ?? status.reason!), next_action: clip(status.next_action ?? next) });
  } else {
    for (const fact of status.member_missing_facts ?? []) missing_facts.push({ fact: clip(fact.fact), next_action: clip(fact.next_action) });
    if (status.admin_release) missing_facts.push(...releaseMissingFacts(status.admin_release));
    for (const condition of status.failed_conditions ?? []) {
      // Older jobs may have kept only the failed condition, without a member-facing explanation.
      if (condition.pointer === '/seats' && condition.operator === 'at_least' && status.member_missing_facts?.length) continue;
      missing_facts.push(readConditionFact(condition));
    }
    for (const check of status.failed_checks ?? []) {
      if (!check.seat && !check.check && missing_facts.length) continue;
      const device = check.seat || '设备';
      const fact = check.check === 'version' ? `${device} 的版本与测试要求不一致`
        : check.check === 'interfaces' ? `${device} 的接口与测试环境清单不一致`
        : check.check?.startsWith('residue') ? `${device} 上的残留配置还没有清除或排除`
        : check.seat ? `${device} 未通过测试环境检查` : unnamedCheck(check.step);
      missing_facts.push({ fact, next_action: '请管理员查看测试环境的检查结果，处理后再试', ...ofResidue(check.check) });
    }
    if (!missing_facts.length && (status.missing_fact || status.reason || status.failed_conditions?.length)) missing_facts.push({ fact: uncertain ? '原作业是否执行或执行到哪一步尚未确认' : status.report_pending ? '原作业的完整报告尚未取得' : status.outcome === 'not_dispatched' ? '本次测试执行未发出，但缺少可供用户读取的具体原因' : '本次结果仍有缺失事实，尚不能据此确认逐条结论', next_action: next });
  }
  return { outcome: status.outcome, ...(status.submission_verified!==undefined?{submission_verified:status.submission_verified}:{}),...(status.booking?{booking:status.booking}:{}), ...(status.error_code?{error_code:status.error_code}:{}), frozen: status.frozen, ...(status.not_sent !== undefined ? { not_sent: status.not_sent } : {}), ...(status.report_pending !== undefined ? { report_pending: status.report_pending } : {}), missing_facts: [...new Map<string, DispatchMissingFact>(missing_facts.map(fact=>[fact.fact+'\0'+fact.next_action,fact])).values()].slice(0, 16), next_action: next };
}
