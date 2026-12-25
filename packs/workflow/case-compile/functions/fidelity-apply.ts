import { mkdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fidelityJudgmentProblems, isFidelityBrief, embedFidelity, type FidelityRow } from './fidelity.ts';
import { verdictForWriter } from './fidelity-bind.ts';
import { englishFact, isRecord, type BothTexts } from './text.ts';
import { briefFile, planCases, verdictFile } from './fidelity-brief.ts';
import { parsedPlanFile } from '../tools/submit-plans.ts';
import { replaceFile } from './whole-file.ts';

function planData(value: Record<string, unknown>): Record<string, unknown> | null {
  const slots = isRecord(value.slots) ? value.slots : {};
  const plan = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  return isRecord(plan) ? (isRecord(plan.data) ? plan.data : plan) : null;
}

export interface FidelityApplyRow { file: string; n: string; verdict: FidelityRow['verdict']; step_indices: number[]; rationale: string }
/**
 * attention: why a plan has no accepted audit. message is for people, english the same for the writer of the plan. Where the audit found the plan wanting, advice has
 * what holds for every step of that kind, beside what english says of the one step.
 */
export interface FidelityApplyResult { ready: boolean; merged: Array<Record<string, unknown>>; attention: Array<{ file: string; state: string; advice?: readonly string[] } & BothTexts>; skipped: Array<{ file: string; reason: string }>; rows: FidelityApplyRow[] }

/** `into`: a folder that takes each judged plan as it is sent, with the judgment in it, whatever that found; the plans themselves stay as they are where it found something. */
export async function applyFidelityBriefs(input: { run: string; plans: string; briefs: string; into?: string }): Promise<FidelityApplyResult> {
  const { cases, skipped } = await planCases(input.run, input.plans);
  const merged: Array<Record<string, unknown>> = [], attention: FidelityApplyResult['attention'] = [], rows: FidelityApplyRow[] = [];
  for (const { file, base, value, brief, wasIr } of cases) {
    const note = (state: string, message: string, english: string, advice?: readonly string[]) => attention.push({ file, state, message, english, ...(advice ? { advice } : {}) });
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
    try { verdict = parsedPlanFile(verdictName, bytes); } catch (error) { note('未知', error instanceof Error ? error.message : '不是合法的 JSON', `The verdict file of the audit cannot be read, so the plan is not judged: ${englishFact(error)}`); continue; }
    const judged = fidelityJudgmentProblems(brief, verdict);
    const malformed = judged.problems.filter((p) => p.code === 'fidelity_shape');
    if (malformed.length) { note('未知', `${malformed.map((p) => p.message).join('；')}；下一步由独立模型按执行器规则重新写出检查结果`, `The verdict file of the audit does not have the right form, so the plan is not judged: ${malformed.map((p) => `${p.pointer}: ${p.english ?? p.message}`).join('; ')}`); continue; }
    const data = planData(value);
    if (!data) { note('未知', '原因编写模型的问题。文件里缺少自动化用例；下一步由编写模型补齐自动化用例再合并检查结果', 'Plan file is missing slots.plan data; complete the plan JSON before applying fidelity.'); continue; }
    data.fidelity = embedFidelity(brief, verdict as Record<string, unknown>);
    const judgedPlan = JSON.stringify(value, null, 2) + '\n';
    if (input.into !== undefined) { await mkdir(input.into, { recursive: true }); await replaceFile(join(input.into, file), judgedPlan); }
    if (!wasIr || judged.problems.length === 0) await replaceFile(join(input.plans, file), judgedPlan);
    const count = (verdictName: string) => judged.rows.filter((row) => row.verdict === verdictName).length;
    merged.push({ file, preserved: count('preserved'), changed: count('changed'), unrealized: count('unrealized') });
    for (const row of judged.rows) rows.push({ file, n: row.n, verdict: row.verdict, step_indices: row.step_indices, rationale: row.rationale });
    const told = fidelityJudgmentProblems(brief, verdictForWriter(verdict)).problems;
    for (const [n, problem] of judged.problems.entries()) {
      const english = told[n]?.english ?? `The audit did not accept the plan at ${problem.pointer}`;
      // A step judged preserved without the plan steps that carry it out is a gap of the verdict. Nobody judged the plan wrong there, and its writer has nothing to change.
      if (problem.code === 'author_step_unbound') note('未知', `${problem.message}；下一步由独立模型重新写出检查结果`, english);
      else note('未确认', `${problem.message}；判断错误，原因编写模型的问题，下一步由编写模型修改这条自动化用例，再交给独立模型检查。决定者模型`, english, told[n]?.advice);
    }
  }
  return { ready: attention.length === 0, merged, attention, skipped, rows };
}
