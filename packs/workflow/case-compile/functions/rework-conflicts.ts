import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseHubOrigin } from './client-cli.ts';
import {
  authorConflictProblems, evidenceProblems, lockedStatements, parseRunJobs, readNotes, settledDispatch,
  type AuthorConflict, type CaseNote, type Dispatch, type Original,
} from './delivery.ts';
import { quotesSpecification } from './generated/skills/failure-attribution/attribution/index.ts';
import { shownUnsupported } from './unsupported.ts';
import { HubReplyError, RUN_ID, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { fetchBytesRetrying, getRetrying, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TIMEOUT_MS, type RetryControl } from './hub-retry.ts';
import { RETURNS_FORMAT } from './returns-format.ts';
import { pathOfExternal } from './specification-search.ts';
import { failCall, isRecord } from './text.ts';

export function planOriginal(item: Record<string, unknown>): Original | null {
  const f = item.fields;
  if (!isRecord(f) || typeof f.title !== 'string' || !Array.isArray(f.steps)) return null;
  return { title: f.title, lines: f.steps.filter(isRecord).map((s) => ({ text: String(s.text ?? ''), expected: Array.isArray(s.expected) ? s.expected.map(String) : [] })) };
}

export function authoredWords(original: Original): string[] {
  return [original.title, ...original.lines.flatMap((line) => [line.text, ...line.expected])].filter((text) => text.length > 0);
}

class CitationUnavailable extends Error {}
async function knowledgeBatch(origin: string, bearer: string, run: string, retry?: RetryControl): Promise<Uint8Array> {
  let bytes: Uint8Array;
  let digest: string | null;
  try {
    ({ bytes, digest } = await fetchBytesRetrying(`${origin}/run-export/${run}/knowledge`, bearer, KNOWLEDGE_MAX_BYTES, {
      ...retry,
      timeoutMs: retry?.timeoutMs ?? KNOWLEDGE_TIMEOUT_MS,
      oversizeMessage: '手册和命令树超过可读取的大小，测试用例与手册冲突的判断尚未检查',
    }));
  } catch (error) {
    throw new CitationUnavailable(error instanceof HubReplyError && error.status === 404
      ? 'Hub 无法读取脚本编写时使用的手册和命令树，测试用例与手册冲突的判断尚未检查'
      : '尚未取得可用于逐字检查的手册和命令树，缺少来源读取结果；本次不判断该模型主张真假');
  }
  if (!digest || digest !== sha256(bytes)) failCall('temporarily_unavailable', '手册和命令树与保存的原件不一致，测试用例与手册冲突的判断尚未检查', '请维护者按原摘要恢复可信原件，再验证引文');
  return bytes;
}
/** A specification that the recomposition run of a compile is bound to: its bytes by the digest that is its reference, and what the run calls the file. */
export interface BoundSpecification { text: string; document?: string }
/** Why the quotes of a specification were not checked, for the people who read the report. */
export const SPECIFICATION_UNREAD = '尚未取得可用于逐字检查的规格书，缺少来源读取结果；本次不判断该模型主张真假';
/** The specifications among these references that the recomposition run is bound to, as the Hub keeps them. One it does not have is left out, and so is one whose bytes are not those of its reference. */
export async function citedSpecifications(origin: string, bearer: string, cited: ReadonlySet<string>, recomposeRun: string | undefined, retry?: RetryControl): Promise<Map<string, BoundSpecification>> {
  const wanted = [...cited].filter(quotesSpecification), found = new Map<string, BoundSpecification>();
  if (!wanted.length || recomposeRun === undefined || !RUN_ID.test(recomposeRun)) return found;
  const read = (file: string): Promise<Uint8Array> => getRetrying(`${origin}/run-export/${recomposeRun}/${file}`, bearer, retry), exported: unknown = JSON.parse(new TextDecoder().decode(await read('run')));
  const run = isRecord(exported) && isRecord(exported.run) && exported.run.run === recomposeRun ? exported.run : {}, bound = Array.isArray(run.sources) ? run.sources.filter(isRecord).filter((source) => source.slot === 'evidence') : [];
  for (const reference of wanted) {
    const source = bound.find((one) => one.reference === reference), bytes = source === undefined ? null : await read(`sources/${reference.slice(4)}`);
    if (bytes !== null && 'src:' + sha256(bytes) === reference) found.set(reference, { text: new TextDecoder().decode(bytes), ...(typeof source!.external === 'string' ? { document: pathOfExternal(source!.external).split('/').at(-1)! } : {}) });
  }
  return found;
}
export async function citedStatements(origin: string, bearer: string, cited: ReadonlySet<string>, planRuns: readonly string[], rootOf: (run: string) => unknown, retry?: RetryControl): Promise<{ statements: Map<string, string>; unavailable: Map<string, string> }> {
  const unavailable = new Map<string, string>();
  const statements = new Map<string, string>();
  const roots = new Set([...cited].flatMap((reference) => { const root = /^tree:([0-9a-f]{64})\//.exec(reference)?.[1]; return root ? [root] : []; }));
  for (const root of roots) {
    const holder = [...planRuns].reverse().find((run) => rootOf(run) === root);
    if (!holder) continue;
    let bytes: Uint8Array;
    try { bytes = await knowledgeBatch(origin, bearer, holder, retry); }
    catch (error) {
      if (!(error instanceof CitationUnavailable)) throw error;
      for (const reference of cited) if (reference.startsWith(`tree:${root}/`)) unavailable.set(reference, error.message);
      continue;
    }
    const batch = lockedStatements(bytes, holder, cited);
    if (batch.root !== root) failCall('temporarily_unavailable', '手册和命令树与脚本编写时使用的构建不一致，测试用例与手册冲突的判断尚未检查', '请维护者检查冻结构建、根身份与原件摘要后重试');
    for (const [reference, statement] of batch.statements) statements.set(reference, statement);
  }
  return { statements, unavailable };
}

export interface FailedCase { autoid: string; index: string; round: number; planRun?: string; returns: unknown }
export interface Claim {
  autoid: string; mergeRun: string; planRun: string; job: string; workbook: string;
  note: CaseNote & { author_conflict: AuthorConflict };
}

/**
 * A conflict with the manual or a bound specification ends the rounds of a case until someone rules on it, so the analysis has to name the test case as the cause. One that has not
 * settled the cause and asks for another run may name a conflict beside it: such a case was left out while its analysis asked for one more comparison.
 */
export const endsForConflict = (attribution: string | undefined): boolean => attribution === 'author_input';

/** A recorded claim belongs to one failed case of one attempt. It is not itself a reason to stop. */
export function conflictClaim(defaultPlanRun: string, failed: FailedCase, raw: unknown): Claim | null {
  const { autoid, round, returns } = failed;
  const planRun = failed.planRun ?? defaultPlanRun;
  if (!RUN_ID.test(planRun)) return null;
  if (!isRecord(returns) || returns.schema !== 'device-returns@1' || returns.format !== RETURNS_FORMAT ||
      typeof returns.run !== 'string' || !RUN_ID.test(returns.run) || !Array.isArray(returns.jobs)) return null;
  const job = returns.jobs.at(-1);
  if (!isRecord(job) || job.plan_run !== planRun || typeof job.job !== 'string' || typeof job.workbook_sha256 !== 'string' ||
      job.outcome !== 'effective' || job.ended !== 'done' || !Array.isArray(job.rows)) return null;
  const rows = job.rows.filter(isRecord).filter((row) => row.item === autoid);
  if (rows.length !== 1 || rows[0].verdict !== 'fail' || rows[0].not_executed) return null;
  const notes = readNotes(raw, [autoid]), note = notes.cases[autoid];
  // The claim is checked by its two quotes. A passage of the device output is no part of it (one that did not hold was left out when the note was recorded).
  if (notes.round !== round || note.round !== round || !note.author_conflict) return null;
  if (!endsForConflict(note.attribution) && !shownUnsupported(note)) return null;
  return { autoid, mergeRun: returns.run, planRun, job: job.job, workbook: job.workbook_sha256, note: { ...note, author_conflict: note.author_conflict } };
}

/** The last Hub job must match the downloaded attempt, including the workbook and the plan that supplied it. */
export function conflictSources(claim: Claim, dispatch: Dispatch): string[] {
  if (dispatch.run !== claim.mergeRun || dispatch.plan_run !== claim.planRun || dispatch.job !== claim.job || dispatch.sha256 !== claim.workbook) return [];
  const row = dispatch.rows.find((r) => r.item === claim.autoid);
  if (row?.verdict !== 'fail' || !row.evidence || row.not_executed) return [];
  const references = Object.values(row.evidence.sessions ?? {});
  if (row.evidence.log !== undefined) references.push(row.evidence.log);
  return references.every((ref) => /^src:[0-9a-f]{64}$/.test(ref)) ? [...new Set(references)] : [];
}

/** Whether the quotes of a claim stand where they are said to: the two of the conflict, and the passage of the device output. It never establishes a pass. */
export function conflictForReview(claim: Claim, plan: Record<string, unknown>, statements: ReadonlyMap<string, string>, texts: readonly string[]): boolean {
  const { autoid, note } = claim;
  if (!texts.length || plan.run !== claim.planRun || !Array.isArray(plan.items) || typeof plan.root !== 'string' ||
      !(quotesSpecification(note.author_conflict.reference) || note.author_conflict.reference.startsWith(`tree:${plan.root}/`))) return false;
  const own = plan.items.filter(isRecord).filter((item) => isRecord(item.fields) && item.fields.autoid === autoid);
  const original = own.length === 1 ? planOriginal(own[0]) : null;
  if (!original || (note.evidence !== undefined && evidenceProblems({ cases: { [autoid]: note } }, { [autoid]: [...texts] }).length)) return false;
  const authored = authoredWords(original);
  return !authorConflictProblems(autoid, note.author_conflict, { authored: { [autoid]: authored }, statements }).length;
}

/** Read only for claims that could change this round. A missing or unverifiable source leaves the case in normal rework. */
export async function reworkConflicts(input: {
  hub: string; token: string; planRun: string; recomposeRun?: string; notesDir?: string; failed: readonly FailedCase[];
}, retry?: RetryControl): Promise<Set<string>> {
  const { hub, token, planRun, recomposeRun, notesDir, failed } = input;
  const pending = new Set<string>(), claims: Claim[] = [];
  if (!notesDir || !token || !RUN_ID.test(planRun)) return pending;
  for (const item of failed) {
    if (!/^[0-9]{1,4}$/.test(item.index)) continue;
    try {
      const claim = conflictClaim(planRun, item, JSON.parse(await readFile(join(notesDir, item.index + '.json'), 'utf8')));
      if (claim) claims.push(claim);
    } catch { /* No accepted note for this case. */ }
  }
  if (!claims.length) return pending;

  const base = parseHubOrigin(hub), read = async (run: string, file: string) =>
    getRetrying(`${base}/run-export/${run}/${file}`, token, retry);
  const readJson = async (run: string, file: string): Promise<unknown> => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await read(run, file)));

  const distinctPlanRuns = [...new Set(claims.map((c) => c.planRun))];
  const plans = new Map<string, Record<string, unknown>>();
  for (const runId of distinctPlanRuns) {
    const exported = await readJson(runId, 'run').catch(() => null);
    if (isRecord(exported) && exported.schema === 'run-export@1' && isRecord(exported.run) && exported.run.run === runId) {
      plans.set(runId, exported.run);
    }
  }
  if (!plans.size) return pending;

  const cited = new Set(claims.filter((c) => plans.has(c.planRun)).map((c) => c.note.author_conflict.reference));
  const [ground, specifications] = await Promise.all([citedStatements(base, token, cited, [...plans.keys()], (run) => plans.get(run)?.root, retry).catch(() => null), citedSpecifications(base, token, cited, recomposeRun, retry).catch(() => new Map<string, BoundSpecification>())]);
  const statements = new Map([...(ground?.statements ?? []), ...[...specifications].map(([reference, { text }]) => [reference, text] as const)]);
  if (!statements.size) return pending;

  for (const [mergeRun, batch] of Map.groupBy(claims, (claim) => claim.mergeRun)) {
    let dispatch: Dispatch;
    try {
      const jobs = parseRunJobs(await readJson(mergeRun, 'jobs'), mergeRun).filter((j) => j.verification_run === mergeRun);
      const last = jobs.at(-1);
      if (!last || last.outcome !== 'effective' || last.ended !== 'done' || last.frozen || !last.rows) continue;
      dispatch = settledDispatch(mergeRun, [last]);
    } catch { continue; }
    for (const claim of batch) {
      const plan = plans.get(claim.planRun);
      if (!plan) continue;
      const texts: string[] = [];
      for (const ref of conflictSources(claim, dispatch)) {
        const bytes = await read(mergeRun, 'sources/' + ref.slice(4)).catch(() => null);
        if (!bytes || 'src:' + sha256(bytes) !== ref) { texts.length = 0; break; }
        texts.push(new TextDecoder().decode(bytes));
      }
      if (conflictForReview(claim, plan, statements, texts)) pending.add(claim.autoid);
    }
  }
  return pending;
}
