import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fidelityJudgmentProblems, isFidelityBrief, embedFidelity, type FidelityRow } from './fidelity.ts';
import { isRecord } from './text.ts';
import { briefFile, planCases, verdictFile } from './fidelity-brief.ts';
import { parsedPlanFile } from '../tools/submit-plans.ts';

function planData(value: Record<string, unknown>): Record<string, unknown> | null {
  const slots = isRecord(value.slots) ? value.slots : {};
  const plan = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  return isRecord(plan) ? (isRecord(plan.data) ? plan.data : plan) : null;
}

export interface FidelityApplyRow { file: string; n: string; verdict: FidelityRow['verdict']; step_indices: number[]; rationale: string }
export interface FidelityApplyResult { ready: boolean; merged: Array<Record<string, unknown>>; attention: Array<{ file: string; state: string; message: string }>; skipped: Array<{ file: string; reason: string }>; rows: FidelityApplyRow[] }

export async function applyFidelityBriefs(input: { run: string; plans: string; briefs: string }): Promise<FidelityApplyResult> {
  const { cases, skipped } = await planCases(input.run, input.plans);
  const merged: Array<Record<string, unknown>> = [], attention: Array<{ file: string; state: string; message: string }> = [], rows: FidelityApplyRow[] = [];
  for (const { file, base, value, brief, wasIr } of cases) {
    const note = (state: string, message: string) => attention.push({ file, state, message });
    const source = briefFile(input.briefs, base, brief.brief_sha256);
    let current = false;
    try {
      const stored = parsedPlanFile(basename(source), await readFile(source));
      current = isFidelityBrief(stored) && stored.brief_sha256 === brief.brief_sha256;
    } catch { }
    if (!current) { note('未知', '原因缺资料。自动化用例已更改，或尚未生成核对资料；下一步由编写模型重新生成核对资料，交给独立模型核对，再合并核对结果'); continue; }
    const verdictPath = verdictFile(input.briefs, base, brief.brief_sha256), verdictName = basename(verdictPath);
    let bytes: Uint8Array;
    try { bytes = await readFile(verdictPath); } catch { note('未知', '原因缺资料。尚未取得自动化用例的核对结果；下一步交给独立模型核对'); continue; }
    let verdict: unknown;
    try { verdict = parsedPlanFile(verdictName, bytes); } catch (error) { note('未知', error instanceof Error ? error.message : '不是合法的 JSON'); continue; }
    const judged = fidelityJudgmentProblems(brief, verdict);
    const malformed = judged.problems.filter((p) => p.code === 'fidelity_shape');
    if (malformed.length) { note('未知', `${malformed.map((p) => p.message).join('；')}；下一步由独立模型按执行器规则重新写出核对结果`); continue; }
    const data = planData(value);
    if (!data) { note('未知', '原因编写模型的问题。文件里缺少自动化用例；下一步由编写模型补齐自动化用例再合并核对结果'); continue; }
    data.fidelity = embedFidelity(brief, verdict as Record<string, unknown>);
    if (!wasIr || judged.problems.length === 0) await writeFile(join(input.plans, file), JSON.stringify(value, null, 2) + '\n');
    const count = (verdictName: string) => judged.rows.filter((row) => row.verdict === verdictName).length;
    merged.push({ file, preserved: count('preserved'), changed: count('changed'), unrealized: count('unrealized') });
    for (const row of judged.rows) rows.push({ file, n: row.n, verdict: row.verdict, step_indices: row.step_indices, rationale: row.rationale });
    for (const problem of judged.problems) note('未确认', `${problem.message}；判断错误，原因编写模型的问题，下一步由编写模型修改这条自动化用例，再交给独立模型核对。决定者模型`);
  }
  return { ready: attention.length === 0, merged, attention, skipped, rows };
}
