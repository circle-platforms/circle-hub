import { CallFailure, isRecord } from './text.ts';
import { planStateOf } from './plan-state.ts';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fidelityScope, fidelityBrief, unknownAuthorStepRefs, type FidelityBrief } from './fidelity.ts';
import { expandValue } from './length-literals.ts';
import { isPlanIr, resolvePlanWithRunDir } from './plan-ir.ts';
import { planDataOf } from './subject.ts';
import { readLateFile, recompositionRecordOf } from './late.ts';
import { expandPlanFiles, parsedPlanFile } from '../tools/submit-plans.ts';
import { resolveRun } from '../tools/workspace-path.ts';

export interface PlanCase { file: string; base: string; item: string; value: Record<string, unknown>; brief: FidelityBrief; wasIr?: boolean }
export const briefFile = (directory: string, base: string, sha256: string): string => join(directory, `${base}.${sha256.slice(0, 8)}.brief.json`);
export const verdictFile = (directory: string, base: string, sha256: string): string => join(directory, `${base}.${sha256.slice(0, 8)}.verdict.json`);

export async function planCases(runDirectory: string, plans: string): Promise<{ cases: PlanCase[]; skipped: Array<{ file: string; reason: string }> }> {
  const resolved = resolveRun(runDirectory);
  const run = parsedPlanFile('run.json', await readFile(resolved.file.lexical));
  if (!isRecord(run) || !Array.isArray(run.items)) throw new CallFailure('invalid_parameters', '--run 请使用脚本编写时下载的运行目录（其中的 run.json 要有测试用例）', '请检查 --run 的冻结运行和 --plans 中的当前计划，再重新生成保真简报');
  const late = readLateFile(resolved.directory.lexical, typeof run.run === 'string' ? run.run : undefined);
  const items = new Map(run.items.filter(isRecord).filter((i) => typeof i.id === 'string').map((i) => [i.id as string, i]));
  await expandPlanFiles(plans);
  const cases: PlanCase[] = [], skipped: Array<{ file: string; reason: string }> = [];
  const refused: string[] = [];
  for (const file of (await readdir(plans)).filter((name) => name.endsWith('.json')).sort()) {
    const raw = parsedPlanFile(file, await readFile(join(plans, file)));
    if (!isRecord(raw) || typeof raw.item !== 'string') { skipped.push({ file, reason: '不是用例自动化用例文件（没有 item）' }); continue; }
    const item = items.get(raw.item);
    if (!item) { skipped.push({ file, reason: `不属于本次脚本编写的测试用例` }); continue; }
    const eligibility = planStateOf(raw, undefined, run);
    if (!eligibility.process) { skipped.push({ file, reason: eligibility.reason! }); continue; }
    let value: Record<string, unknown> = raw;
    let wasIr = false;
    if (isPlanIr(raw)) {
      let expandedIr: unknown = raw;
      try { expandedIr = expandValue(raw).value; } catch (error) { throw new CallFailure('invalid_parameters', `${file}：${error instanceof Error ? error.message : '长度占位无法展开'}`, '请依据本次错误的位置和说明修正计划 IR 后重新生成保真简报'); }
      const resolvedIr = await resolvePlanWithRunDir(expandedIr, resolved.directory.lexical, run, late);
      if (!resolvedIr.ok) throw new CallFailure('invalid_parameters', `${file}：${resolvedIr.problems.map((p) => p.message).join('；')}`, '请修正计划 IR 后重新生成保真简报');
      value = resolvedIr.value;
      wasIr = true;
    }
    const data = planDataOf(value);
    const { fidelity: _judged, ...plan } = isRecord(data) ? data : {};
    const brief = fidelityBrief(String(value.item), recompositionRecordOf(item, late), plan, fidelityScope(item.fields, run));
    if (!brief) { skipped.push({ file, reason: '缺少用例重组时的测试步骤，尚未检查自动化用例' }); continue; }
    const unknownRefs = unknownAuthorStepRefs(brief, plan);
    if (unknownRefs.length) refused.push(`${file}（${value.item}）：${unknownRefs.map((r) => `${r.pointer} 写的是 "${r.value}"`).join('；')}；本条测试步骤编号：${brief.author_steps.map((step) => step.n).join('、')}`);
    cases.push({ file, base: file.replace(/\.json$/, ''), item: String(value.item), value, brief, ...(wasIr ? { wasIr: true } : {}) });
  }
  if (refused.length) throw new CallFailure('invalid_parameters', `author_step_refs 要写本条测试步骤的编号（重组记录里测试步骤的 id），这些不是：${refused.join('。')}`, '把每个 author_step_refs 改成它实现的那条测试步骤的编号（如 "a2"）后重新运行；说不清对应哪条测试步骤的块不写 author_step_refs');
  return { cases, skipped };
}
const readText = async (path: string): Promise<string | null> => { try { return await readFile(path, 'utf8'); } catch { return null; } };

export interface FidelityBriefsResult { briefs: Array<Record<string, unknown>>; to_audit: string[]; skipped: Array<{ file: string; reason: string }> }

export async function buildFidelityBriefs(input: { run: string; plans: string; out: string }): Promise<FidelityBriefsResult> {
  const { cases, skipped } = await planCases(input.run, input.plans);
  await mkdir(input.out, { recursive: true, mode: 0o700 });
  const briefs: Array<Record<string, unknown>> = [], to_audit: string[] = [];
  for (const { file, base, item, brief } of cases) {
    const at = briefFile(input.out, base, brief.brief_sha256), verdict = verdictFile(input.out, base, brief.brief_sha256);
    if ((await readText(at)) === null) await writeFile(at, Buffer.from(JSON.stringify(brief, null, 2) + '\n'), { flag: 'wx', mode: 0o600 });
    const audited = (await readText(verdict)) !== null;
    if (!audited) to_audit.push(resolve(at));
    briefs.push({ file, item, brief: resolve(at), verdict: resolve(verdict), brief_sha256: brief.brief_sha256, author_steps: brief.author_steps.length, state: audited ? 'unconfirmed' : 'unknown' });
  }
  return { briefs, to_audit, skipped };
}
