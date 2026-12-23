import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fidelityJudgmentProblems, isFidelityBrief, embedFidelity, type FidelityRow } from './fidelity.ts';
import { isRecord } from './text.ts';
import { briefFile, planCases, verdictFile } from './fidelity-brief.ts';
import { parsedPlanFile } from '../tools/submit-plans.ts';
import { replaceFile } from './whole-file.ts';

function planData(value: Record<string, unknown>): Record<string, unknown> | null {
  const slots = isRecord(value.slots) ? value.slots : {};
  const plan = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  return isRecord(plan) ? (isRecord(plan.data) ? plan.data : plan) : null;
}

export interface FidelityApplyRow { file: string; n: string; verdict: FidelityRow['verdict']; step_indices: number[]; rationale: string }
export interface FidelityApplyResult { ready: boolean; merged: Array<Record<string, unknown>>; attention: Array<{ file: string; state: string; message: string; model_message?: string }>; skipped: Array<{ file: string; reason: string }>; rows: FidelityApplyRow[] }

function modelProblemMessage(authorSteps: ReadonlyArray<{ n: string; author_text?: string }>, verdict: unknown, rows: FidelityRow[], problem: { code: string; pointer: string; message: string }): string {
  const match = /\/steps\/(\d+)(?:\/|$)/.exec(problem.pointer);
  const steps = isRecord(verdict) && Array.isArray(verdict.steps) ? verdict.steps : [];
  const rawStep = match ? steps[Number(match[1])] : undefined;
  const n = isRecord(rawStep) && typeof rawStep.n === 'string' ? rawStep.n : undefined;
  const row = n !== undefined ? rows.find((r) => r.n === n) : undefined;
  if (!row) return problem.message;
  const step = authorSteps.find((s) => s.n === row.n);
  const adaptedEn = step?.author_text !== undefined ? ' (Adaptation record present: preserve constraints stated in the original text; adapted values are not original constraints.)' : '';
  if (problem.code === 'scenario_changed') return `Step ${row.n} marked changed by fidelity auditor: review cited evidence, preserve test case constraints, revise the plan, or stop with verified obstacle.${adaptedEn} Auditor rationale: ${row.rationale}`;
  if (problem.code === 'author_step_unrealized') return `Step ${row.n} has no implementing plan step: add plan steps implementing it or stop with verified obstacle. Auditor rationale: ${row.rationale}`;
  if (problem.code === 'author_step_unbound') return `Step ${row.n} marked preserved without step_indices; every preserved step requires step_indices.`;
  return problem.message;
}

export async function applyFidelityBriefs(input: { run: string; plans: string; briefs: string }): Promise<FidelityApplyResult> {
  const { cases, skipped } = await planCases(input.run, input.plans);
  const merged: Array<Record<string, unknown>> = [], attention: Array<{ file: string; state: string; message: string; model_message?: string }> = [], rows: FidelityApplyRow[] = [];
  for (const { file, base, value, brief, wasIr } of cases) {
    const note = (state: string, message: string, modelMessage?: string) => attention.push({ file, state, message, ...(modelMessage ? { model_message: modelMessage } : {}) });
    const source = briefFile(input.briefs, base, brief.brief_sha256);
    let current = false;
    try {
      const stored = parsedPlanFile(basename(source), await readFile(source));
      current = isFidelityBrief(stored) && stored.brief_sha256 === brief.brief_sha256;
    } catch { }
    if (!current) { note('未知', '原因缺资料。自动化用例已更改，或尚未生成检查资料；下一步由编写模型重新生成检查资料，交给独立模型检查，再合并检查结果', 'Fidelity brief is missing or stale after plan edits; regenerate the brief and re-run the independent fidelity audit.'); continue; }
    const verdictPath = verdictFile(input.briefs, base, brief.brief_sha256), verdictName = basename(verdictPath);
    let bytes: Uint8Array;
    try { bytes = await readFile(verdictPath); } catch { note('未知', '原因缺资料。尚未取得自动化用例的检查结果；下一步交给独立模型检查', 'Fidelity verdict file is missing; run the independent fidelity audit first.'); continue; }
    let verdict: unknown;
    try { verdict = parsedPlanFile(verdictName, bytes); } catch (error) { note('未知', error instanceof Error ? error.message : '不是合法的 JSON', 'Fidelity verdict file is not valid JSON.'); continue; }
    const judged = fidelityJudgmentProblems(brief, verdict);
    const malformed = judged.problems.filter((p) => p.code === 'fidelity_shape');
    if (malformed.length) { note('未知', `${malformed.map((p) => p.message).join('；')}；下一步由独立模型按执行器规则重新写出检查结果`, 'Fidelity verdict failed schema validation; re-emit a verdict matching the schema.'); continue; }
    const data = planData(value);
    if (!data) { note('未知', '原因编写模型的问题。文件里缺少自动化用例；下一步由编写模型补齐自动化用例再合并检查结果', 'Plan file is missing slots.plan data; complete the plan JSON before applying fidelity.'); continue; }
    data.fidelity = embedFidelity(brief, verdict as Record<string, unknown>);
    if (!wasIr || judged.problems.length === 0) await replaceFile(join(input.plans, file), JSON.stringify(value, null, 2) + '\n');
    const count = (verdictName: string) => judged.rows.filter((row) => row.verdict === verdictName).length;
    merged.push({ file, preserved: count('preserved'), changed: count('changed'), unrealized: count('unrealized') });
    for (const row of judged.rows) rows.push({ file, n: row.n, verdict: row.verdict, step_indices: row.step_indices, rationale: row.rationale });
    for (const problem of judged.problems) note('未确认', `${problem.message}；判断错误，原因编写模型的问题，下一步由编写模型修改这条自动化用例，再交给独立模型检查。决定者模型`, modelProblemMessage(brief.author_steps, verdict, judged.rows, problem));
  }
  return { ready: attention.length === 0, merged, attention, skipped, rows };
}
