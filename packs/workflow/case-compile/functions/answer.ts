// A tool's answer to the workflow. The client hands a workflow only the beginning of what a command prints (Circle 1.22.0: the first 80,000
// bytes, then a line that says where the rest is), and the workflow parses an answer as one line of JSON: an answer that grows with the number of
// cases stops the compile once it passes that length. On 2026-12-14 the position of a compile of 156 cases, 28 of them stopped with long reasons,
// was 108,600 bytes, and no launch went past reading it. An answer longer than ANSWER_BYTES is kept in the work folder, cut into parts that each
// fit, and the tool prints where they are; the workflow reads them back with `pipeline.ts answer` and joins them.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CallFailure } from './text.ts';

/** Where kept answers are, in the work folder: a directory of the compile, set aside with it. */
export const ANSWERS_DIRECTORY = 'tool-answers';
/** The longest line a tool prints as its answer, in bytes: under what the client hands back, with room for a notice before it. */
export const ANSWER_BYTES = 60_000;
const NAME = /^[a-z][a-z-]*$/, FILE = new RegExp(`^${ANSWERS_DIRECTORY}/[a-z][a-z-]*$`);
export interface AnswerParts { schema: 'answer-parts@1'; file: string; parts: number; chars: number; bytes: number }
export interface AnswerPart { schema: 'answer-part@1'; part: number; parts: number; text: string }

const partLine = (part: number, parts: number, text: string): string => JSON.stringify({ schema: 'answer-part@1', part, parts, text } satisfies AnswerPart);

/**
 * The line a tool prints for its answer: the answer itself, or, when that is longer than `limit` bytes, where its parts were written. The parts
 * of the answer a name had before are replaced: a tool's answer is read right after it is printed.
 */
export async function answerLine(value: unknown, name: string, limit = ANSWER_BYTES): Promise<string> {
  const whole = JSON.stringify(value);
  if (Buffer.byteLength(whole) <= limit) return whole;
  if (!NAME.test(name)) throw new Error(`answer name ${name}`);
  const slices: string[] = [];
  for (let at = 0; at < whole.length;) {
    // A part is itself a line of JSON and escapes the slice it carries once more: its length in bytes is measured, not guessed.
    let size = Math.min(whole.length - at, Math.max(1, Math.floor(limit / 3)));
    while (size > 1 && Buffer.byteLength(partLine(9999, 9999, whole.slice(at, at + size))) > limit) size = Math.floor(size / 2);
    slices.push(whole.slice(at, at + size));
    at += size;
  }
  await mkdir(ANSWERS_DIRECTORY, { recursive: true, mode: 0o700 });
  const mine = new RegExp(`^${name}\\.[0-9]+\\.json$`);
  for (const old of await readdir(ANSWERS_DIRECTORY)) if (mine.test(old)) await rm(join(ANSWERS_DIRECTORY, old), { force: true });
  for (const [index, text] of slices.entries()) await writeFile(join(ANSWERS_DIRECTORY, `${name}.${index + 1}.json`), partLine(index + 1, slices.length, text) + '\n', { mode: 0o600 });
  return JSON.stringify({ schema: 'answer-parts@1', file: `${ANSWERS_DIRECTORY}/${name}`, parts: slices.length, chars: whole.length, bytes: Buffer.byteLength(whole) } satisfies AnswerParts);
}

/** One part of a kept answer, as the line that was written for it. */
export async function answerPart(file: string, part: string): Promise<string> {
  if (!FILE.test(file)) throw new CallFailure('invalid_parameters', `--file 收到 ${file.slice(0, 80)}，要写 ${ANSWERS_DIRECTORY}/<名字>`, '照工具打印的 answer-parts@1 里的 file 原样写');
  if (!/^[1-9][0-9]{0,3}$/.test(part)) throw new CallFailure('invalid_parameters', `--part 收到 ${part.slice(0, 20)}，要写从 1 起的段号`, '照工具打印的 answer-parts@1 里的 parts，从 1 写到它');
  const line = await readFile(`${file}.${part}.json`, 'utf8').catch(() => null);
  if (line === null) throw new CallFailure('not_found', `${file} 没有第 ${part} 段`, '重跑打印这份回答的那条命令，再从第 1 段读');
  return line.trimEnd();
}

/** The answer a line stands for: itself, or the kept parts joined (for a caller that reads the work folder itself, a test or a maintainer). */
export async function answerOf(line: string): Promise<unknown> {
  const value = JSON.parse(line) as unknown;
  if (typeof value !== 'object' || value === null || (value as { schema?: unknown }).schema !== 'answer-parts@1') return value;
  const kept = value as AnswerParts;
  let text = '';
  for (let part = 1; part <= kept.parts; part++) {
    const one = JSON.parse(await answerPart(kept.file, String(part))) as AnswerPart;
    if (one.parts !== kept.parts) throw new Error(`${kept.file} 的第 ${part} 段属于另一份回答`);
    text += one.text;
  }
  if (text.length !== kept.chars) throw new Error(`${kept.file} 的各段拼起来不是这份回答`);
  return JSON.parse(text);
}
