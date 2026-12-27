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
const RUNNER_IDENTITY: Record<string, string> = { interface_sha256: '接口摘要', source_sha256: '源码摘要', version: '版本' };

export function readConditionFact(condition: {pointer:string;operator:string}): DispatchMissingFact {
  const stated = /^\/runtime\/.*\/([a-z0-9_]+)$/.exec(condition.pointer)?.[1], runner = stated !== undefined && Object.hasOwn(RUNNER_IDENTITY, stated) ? RUNNER_IDENTITY[stated] : undefined;
  if (runner !== undefined) return {fact:`执行器现在的${runner}与登记的不一致（检查项目 ${condition.pointer}）`,next_action:'执行器换过版本而登记没有跟着更新时会这样：请管理员确认新版本后用 circle-hub executor update 更新登记，再原样重新提交原提交'};
  const operation = condition.operator==='at_least'?'至少数量':condition.operator==='equals'?'相等':condition.operator==='sha256'?'摘要一致':'声明';
  return {fact:`缺少通过环境只读检查项目 ${condition.pointer}（${operation}）的有效前提`,next_action:'请管理员在这次作业的状态里查看这一项读到什么、要求什么，处理后重新核验'};
}

/** A check without a seat and a name of its own is told by its place among the checks before a dispatch; its declaration and its reading stay with the administrator. */
function unnamedCheck(step: string | undefined): string {
  const place = /^precheck\.(\d+)$/.exec(step ?? '');
  if (place) return `上机前的第 ${Number(place[1]) + 1} 项环境只读检查没有通过`;
  return step === 'precheck.execution' ? '执行器的运行状态没有读成，或与登记的不一致' : step === 'precheck.failure' ? '上机前的一项环境只读检查没有读成' : '上机前的一项环境只读检查没有通过';
}

export function statusDiagnostics(job: Pick<RunJob, 'job' | 'status' | 'ended' | 'boundary_refused'>, admin: boolean): DispatchDiagnostics {
  const { status } = job;
  const uncertain = status.frozen || job.ended === 'unknown' || status.outcome === 'unknown';
  const next = uncertain ? admin ? `circle-hub job resume ${job.job}；只读检查原作业，不重新发送` : '目标可能已经执行；不要重新提交或另开运行重发，联系管理员检查；之后原样重新提交原提交只读进展'
    : status.booking?.coverage_complete===false?BOOKING_NEXT
    : status.booking?.coverage_complete===null?(admin?'恢复预订记录读取后重新检查覆盖范围；当前不能派发':'联系管理员恢复预订记录读取后重新检查覆盖范围；当前不能派发')
    : status.report_pending ? admin ? `circle-hub job resume ${job.job}；只读补取原报告，不重新发送` : '原样重新提交原提交读取报告进展；不要重新发送作业'
    : status.outcome === 'not_dispatched' ? admin ? `circle-hub job status ${job.job}` : job.boundary_refused || status.not_sent ? '按缺失条件检查预订或联系管理员处理，再原样重新提交原提交' : '联系管理员检查本次未派发原因；不要绕过当前运行的派发保护'
    : admin ? `circle-hub job status ${job.job}` : '读取本次结果引用查看逐条结论；没有结论时不要当作通过';
  const missing_facts: DispatchMissingFact[] = [];
  if (admin) {
    for (const check of status.failed_checks ?? []) missing_facts.push({ fact: clip(check.missing_fact), next_action: clip(check.next_action), ...ofResidue(check.check) });
    if (status.missing_fact || status.reason) missing_facts.push({ fact: clip(status.missing_fact ?? status.reason!), next_action: clip(status.next_action ?? next) });
  } else {
    for (const fact of status.member_missing_facts ?? []) missing_facts.push({ fact: clip(fact.fact), next_action: clip(fact.next_action) });
    if (status.admin_release) missing_facts.push(...releaseMissingFacts(status.admin_release));
    for (const condition of status.failed_conditions ?? []) missing_facts.push(readConditionFact(condition));
    for (const check of status.failed_checks ?? []) {
      if (!check.seat && !check.check && missing_facts.length) continue;
      missing_facts.push({ fact: check.seat||check.check ? `检查项目 ${[check.seat,check.check].filter(Boolean).join(' ')}：`+(check.check === 'version' ? '设备报告的版本尚未与本次核验要求匹配' : check.check === 'interfaces' ? '设备接口集合尚未与本次绑定清单匹配' : check.check?.startsWith('residue') ? '设备上仍留有未清理或未排除的残留状态' : '本次环境检查仍有未满足的条件') : unnamedCheck(check.step), next_action: '请管理员检查该项目的声明和受限原件，补齐这项条件后重新核验', ...ofResidue(check.check) });
    }
    if (!missing_facts.length && (status.missing_fact || status.reason || status.failed_conditions?.length)) missing_facts.push({ fact: uncertain ? '原作业是否执行或执行到哪一步尚未确认' : status.report_pending ? '原作业的完整报告尚未取得' : status.outcome === 'not_dispatched' ? '本次测试执行未发出，但缺少可供用户读取的具体原因' : '本次结果仍有缺失事实，尚不能据此确认逐条结论', next_action: next });
  }
  return { outcome: status.outcome, ...(status.submission_verified!==undefined?{submission_verified:status.submission_verified}:{}),...(status.booking?{booking:status.booking}:{}), ...(status.error_code?{error_code:status.error_code}:{}), frozen: status.frozen, ...(status.not_sent !== undefined ? { not_sent: status.not_sent } : {}), ...(status.report_pending !== undefined ? { report_pending: status.report_pending } : {}), missing_facts: [...new Map<string, DispatchMissingFact>(missing_facts.map(fact=>[fact.fact+'\0'+fact.next_action,fact])).values()].slice(0, 16), next_action: next };
}
