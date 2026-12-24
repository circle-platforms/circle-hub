// What stands on the screen of a launch until its next line comes: up to an hour, for Circle shows the last line of the log. It says what is being done, in words that people know, and what is over only in front of that.
import assert from 'node:assert/strict';

/** Words of the program and of its authors: names of runs, files, steps and stages, and the numbers that the compile gives its cases. */
const INNER = /批|计划|返工|审计|流水线|检查点|状态图|\brun_|\b[a-z]+_[a-z_]+\b|\.(?:json|ts|md)\b|compile-flow|\bresume\b|\bnext\b|(?:重组|编写|失败分析) \d/;
/** The flow says this where a step of its graph has no words of its own. */
const NO_WORDS = '正在继续编译';
export function assertScreenLine(line: string): void {
  assert.match(line.split('。').at(-1)!, /^正在[^\s，。：（）]/, 'a line ends with what is being done');
  assert.ok(!line.split('。').includes(NO_WORDS), 'every step of the graph has words of its own');
  assert.doesNotMatch(line, INNER, 'a line is in words that people know');
}
/** The lines of one launch. The last one says how it ended. */
export function assertScreen(lines: readonly string[]): void {
  for (const line of lines.slice(0, -1)) assertScreenLine(line);
  assert.doesNotMatch(lines.at(-1) ?? '', /^正在/, 'the last line says how the launch ended');
}
/** What a launch that stopped says of it. People read in one sentence what happened and, where they can do something, in another what. What a tool, the client or the model service said stands in a field of its own, for the model that
    started the workflow and for whoever maintains the compile. */
export function assertStop({ reason, detail, stopped_by_user: asked }: Record<string, unknown>): void {
  assert.match(String(reason), asked === true ? /^已按您的要求停下编译[^\n]*。$/ : /^编译(?:停下了|没有开始)：[^\n]+。$/, 'the reason says that the compile stopped, and what happened');
  assert.doesNotMatch(String(reason), INNER, 'the reason is in words that people know');
  if (asked === true) return;
  assert.match(String(detail), /\S/, 'what was said of it is kept');
  assert.ok(!String(reason).includes(String(detail)), 'and stands beside the reason, not in it');
}
/** What a stop says of what happened and what people can do, without how far the compile was then. */
export const withoutHowFar = ({ reason }: Record<string, unknown>): string => String(reason).replace(/(?:停在[^，。]+，)?共 \d+ 条用例：[^。]*。$/, '');
/** A launch that stopped for this kind of failure, and what was said of it. */
export function assertStopped(result: Record<string, unknown>, kind: string, said: RegExp | string = '', which = ''): void {
  assert.deepEqual([result.status, result.kind], ['stopped', kind], `${which} ${String(result.reason)} ${String(result.detail)}`);
  if (typeof said === 'string') assert.ok(String(result.detail).includes(said), `${which} ${String(result.detail)}`); else assert.match(String(result.detail), said, which);
}
