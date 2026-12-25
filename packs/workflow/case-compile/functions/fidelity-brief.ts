import { CallFailure, inEnglish, isRecord, type BothTexts } from './text.ts';
import { planStateOf } from './plan-state.ts';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { auditHolds, isJudged, briefText, fidelityScope, fidelityBrief, fidelityState, unknownAuthorStepRefs, type FidelityBrief, type FidelityState } from './fidelity.ts';
import { expandValue } from './length-literals.ts';
import { isPlanIr, placeholderRefused, PlanNotLowered, resolvePlanWithRunDir } from './plan-ir.ts';
import { planDataOf } from './subject.ts';
import { readLateFile, recompositionRecordOf } from './late.ts';
import { expandPlanFiles, parsedPlanFile } from '../tools/submit-plans.ts';
import { resolveRun } from '../tools/workspace-path.ts';
import { replaceFile } from './whole-file.ts';

/** brief is what an auditor reads, state what Plumb or Jev is asked from. */
export interface PlanCase { file: string; base: string; item: string; value: Record<string, unknown>; brief: FidelityBrief; state: FidelityState; wasIr?: boolean }
export const briefFile = (directory: string, base: string, sha256: string): string => join(directory, `${base}.${sha256.slice(0, 8)}.brief.json`);
export const verdictFile = (directory: string, base: string, sha256: string): string => join(directory, `${base}.${sha256.slice(0, 8)}.verdict.json`);

export async function planCases(runDirectory: string, plans: string): Promise<{ cases: PlanCase[]; skipped: Array<{ file: string; reason: string }> }> {
  const resolved = resolveRun(runDirectory);
  const run = parsedPlanFile('run.json', await readFile(resolved.file.lexical));
  if (!isRecord(run) || !Array.isArray(run.items)) throw new CallFailure('invalid_parameters', '--run 目录里的 run.json 没有条目（items），它不是下载的脚本编写运行', '检查 --run 和 --plans 后重新生成保真检查简报', inEnglish('--run expects a downloaded plan-authoring run directory (run.json with items)', 'Check --run and --plans, then regenerate fidelity briefs'));
  const late = readLateFile(resolved.directory.lexical, typeof run.run === 'string' ? run.run : undefined);
  const items = new Map(run.items.filter(isRecord).filter((i) => typeof i.id === 'string').map((i) => [i.id as string, i]));
  await expandPlanFiles(plans);
  const cases: PlanCase[] = [], skipped: Array<{ file: string; reason: string }> = [];
  const refused: BothTexts[] = [];
  for (const file of (await readdir(plans)).filter((name) => name.endsWith('.json')).sort()) {
    const raw = parsedPlanFile(file, await readFile(join(plans, file)));
    if (!isRecord(raw) || typeof raw.item !== 'string') { skipped.push({ file, reason: 'Not a case plan file (missing item)' }); continue; }
    const item = items.get(raw.item);
    if (!item) { skipped.push({ file, reason: 'Item not in this plan-authoring run' }); continue; }
    const eligibility = planStateOf(raw, undefined, run);
    if (!eligibility.process) { skipped.push({ file, reason: eligibility.reason! }); continue; }
    let value: Record<string, unknown> = raw;
    let wasIr = false;
    if (isPlanIr(raw)) {
      let expandedIr: unknown = raw;
      try { expandedIr = expandValue(raw).value; } catch (error) { throw placeholderRefused(file, error); }
      const resolvedIr = await resolvePlanWithRunDir(expandedIr, resolved.directory.lexical, run, late);
      if (!resolvedIr.ok) throw new PlanNotLowered(file, resolvedIr.problems);
      value = resolvedIr.value;
      wasIr = true;
    }
    const data = planDataOf(value);
    const { fidelity: _judged, ...plan } = isRecord(data) ? data : {};
    const given = [String(value.item), recompositionRecordOf(item, late), plan, fidelityScope(item.fields, run)] as const;
    const brief = fidelityBrief(...given), state = fidelityState(...given);
    if (!brief || !state) { skipped.push({ file, reason: 'Missing recomposition test steps; plan not audited yet' }); continue; }
    const unknownRefs = unknownAuthorStepRefs(brief, plan);
    if (unknownRefs.length) refused.push({ message: `${file}（${value.item}）的 ${unknownRefs.map((r) => `${r.pointer} 是“${r.value}”`).join('、')}，这条用例的步骤编号是 ${brief.author_steps.map((step) => step.n).join('、')}`, english: `${file} (${value.item}): ${unknownRefs.map((r) => `${r.pointer} has "${r.value}"`).join('; ')}; valid step IDs: ${brief.author_steps.map((step) => step.n).join(', ')}` });
    cases.push({ file, base: file.replace(/\.json$/, ''), item: String(value.item), value, brief, state, ...(wasIr ? { wasIr: true } : {}) });
  }
  if (refused.length) throw new CallFailure('invalid_parameters', `author_step_refs 只写重组记录里的测试步骤编号：${refused.map((one) => one.message).join('；')}`, '把 author_step_refs 改成它实现的那条测试步骤的编号，或在不对应任何步骤的块上去掉它',
    inEnglish(`author_step_refs expects test-step IDs from the recomposition record; invalid entries: ${refused.map((one) => one.english).join('. ')}`, 'Replace each author_step_refs value with the step ID it implements (e.g. "a2"), or omit author_step_refs on blocks that do not map to a specific step'));
  return { cases, skipped };
}
const readText = async (path: string): Promise<string | null> => { try { return await readFile(path, 'utf8'); } catch { return null; } };

/** released: the plan carries the judgment that released it, and that one holds for this brief. judged: it carries one of this brief, whatever that found. It is the plan's own word, so only a plan that the program itself has kept is taken at it (pipeline.ts). */
export interface FidelityBriefsResult { briefs: Array<Record<string, unknown>>; to_audit: string[]; skipped: Array<{ file: string; reason: string }> }

export async function buildFidelityBriefs(input: { run: string; plans: string; out: string }): Promise<FidelityBriefsResult> {
  const { cases, skipped } = await planCases(input.run, input.plans);
  await mkdir(input.out, { recursive: true, mode: 0o700 });
  const briefs: Array<Record<string, unknown>> = [], to_audit: string[] = [];
  for (const { file, base, item, value, brief } of cases) {
    const at = briefFile(input.out, base, brief.brief_sha256), verdict = verdictFile(input.out, base, brief.brief_sha256), data = planDataOf(value);
    // A call that was stopped while it wrote may have left half a brief under this name.
    const text = briefText(brief);
    if ((await readText(at)) !== text) await replaceFile(at, text);
    const audited = (await readText(verdict)) !== null;
    if (!audited) to_audit.push(resolve(at));
    briefs.push({ file, item, brief: resolve(at), verdict: resolve(verdict), brief_sha256: brief.brief_sha256, author_steps: brief.author_steps.length, state: audited ? 'unconfirmed' : 'unknown', ...(auditHolds(brief, isRecord(data) ? data.fidelity : undefined) ? { released: true } : {}), ...(isJudged(brief, isRecord(data) ? data.fidelity : undefined) ? { judged: true } : {}) });
  }
  return { briefs, to_audit, skipped };
}
