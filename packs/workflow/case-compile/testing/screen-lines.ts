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
