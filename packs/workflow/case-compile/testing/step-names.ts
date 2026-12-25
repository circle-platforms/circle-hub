// What the workflow view shows of the flow is written for people. The pipeline has names of its own for a stage and a task (tools/pipeline.ts, `label`). The benches and the stories take a shown name back to
// the pipeline's here, so that a test names a task as the pipeline does and does not depend on the wording.
import assert from 'node:assert/strict';

/** The titles that are not the pipeline's name of the stage. */
const STAGES: Readonly<Record<string, string>> = { 用例重组: '重组', 脚本编写: '编写', 审核: '审计', 脚本合并: '合并' };
export const stageOf = (title: string): string => STAGES[title] ?? title;

const TASKS: ReadonlyArray<readonly [stage: string, shown: RegExp]> = [
  ['重组', /^正在重组 (\d+) 号(?= · |$)/], ['编写', /^正在编写 (\d+) 号(?= · |$)/], ['审计', /^正在审核 (\d+) 号(?= · |$)/],
  ['失败分析', /^正在(?:分析 (\d+) 号为什么没有通过|改写 (\d+) 号失败分析里的一句话|补 (\d+) 号失败分析里的设备输出)(?= · |$)/], ['比较', /^正在(?:另外)?比较 (\d+) 号的两份自动化用例(?= · |$)/],
];
/** The name of a subagent as the pipeline has it, with the mind map's id: “正在编写 12 号 · 2075” is “编写 12 · 2075”. */
export function taskOf(name: string): string {
  assertStepName(name);
  for (const [stage, shown] of TASKS) { const found = shown.exec(name); if (found) return stage + ' ' + (found[1] ?? found[2] ?? found[3]) + name.slice(found[0].length); }
  throw new Error('no stage has a subagent of this name: ' + name);
}

/** What a command of the flow runs: a tool, with its subcommand where it has one, as in `pipeline.ts note`. */
export function commandOf(command: string): string {
  const [, tool, subcommand] = /\/tools\/([a-z-]+\.ts)["']?(?: ([a-z][a-z-]*))?/.exec(command) ?? [];
  assert.ok(tool, 'no tool of the flow: ' + command);
  return subcommand === undefined ? tool : tool + ' ' + subcommand;
}

/** What nobody but the authors of the flow understands, and the words that the glossary has replaced: 份 is said of a workbook, 审核 of an audit. */
const INNER = /批|计划|返工|审计|流水线|检查点|状态|\brun_|\b(?:resume|next)\b/;
/** Every step that people see says what is being done. Circle takes 正在 off a step that is over: what is left has to be a name too. */
export function assertStepName(name: string): void {
  assert.match(name, /^正在[^\s，。：（）]/, 'a step says what is being done');
  assert.doesNotMatch(name, INNER, 'a step is named in words that people know');
}
