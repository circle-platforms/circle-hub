// A tool's answer longer than a client hands back is kept in parts and read back (functions/answer.ts). The sizes are those of a real compile:
// on 2026-12-14 the position of a compile of 156 cases, 28 of them stopped with reasons of several hundred characters, was 108,600 bytes.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ANSWER_BYTES, answerLine, answerOf, answerPart } from './answer.ts';
import { DEFAULT_TIMING } from './hub-retry.ts';
import { position } from './round-position.ts';
import { main } from '../tools/pipeline.ts';
import { capturing } from '../testing/flow-bench.ts';

const HANDED_BACK = 80_000;
const REASON = '编写模型声明跳过：作者原句 demo rule "r1" 3 "198.51.100.0/24" 1 的应答地址不在测试环境里，换成测试环境的地址就落不进作者写的网段😀'.repeat(20);
const fresh = (): void => process.chdir(mkdtempSync(join(tmpdir(), 'answer-')));
const category = (name: string) => (error: unknown): boolean => (error as { category?: unknown }).category === name;

test('an answer that fits is printed as it is; a longer one is kept in parts that each fit and join back to the same answer', async () => {
  fresh();
  const small = { schema: 'compile-position@1', state: null };
  assert.equal(await answerLine(small, 'position'), JSON.stringify(small));
  const big = { schema: 'compile-position@1', state: { stopped: Array.from({ length: 30 }, (_, k) => ({ k: String(k).padStart(2, '0'), reason: REASON })) } };
  const bytes = Buffer.byteLength(JSON.stringify(big));
  assert.ok(bytes > HANDED_BACK, 'longer than a client hands back');
  const line = await answerLine(big, 'position'), kept = JSON.parse(line) as { schema: string; file: string; parts: number; bytes: number };
  assert.deepEqual([kept.schema, kept.file, kept.bytes, Buffer.byteLength(line) < 200], ['answer-parts@1', 'tool-answers/position', bytes, true]);
  const parts: string[] = [];
  for (let n = 1; n <= kept.parts; n++) parts.push(await answerPart(kept.file, String(n)));
  assert.ok(parts.every((part) => Buffer.byteLength(part) <= ANSWER_BYTES), 'each part fits');
  assert.deepEqual(await answerOf(line), big, 'the parts join back, a character cut in two between parts included');
  // a shorter answer of the same name replaces the parts of the longer one
  const less = { ...big, state: { stopped: big.state.stopped.slice(0, 20) } }, again = JSON.parse(await answerLine(less, 'position')) as { parts: number };
  assert.ok(again.parts < kept.parts);
  assert.deepEqual([readdirSync('tool-answers').length, await answerOf(JSON.stringify(again))], [again.parts, less]);
});

test('a part is asked for by the file the tool printed and by its number, and anything else is refused', async () => {
  fresh();
  await assert.rejects(answerPart('../pipeline', '1'), category('invalid_parameters'));
  await assert.rejects(answerPart('tool-answers/position.1.json', '1'), category('invalid_parameters'));
  await assert.rejects(answerPart('tool-answers/position', '0'), category('invalid_parameters'));
  await assert.rejects(answerPart('tool-answers/position', '1'), category('not_found'));
});

test('pipeline.ts prints a position longer than a client hands back as parts, and its answer command reads them back', async () => {
  fresh();
  const run = 'run_01planplanplanplanplan00', none = async (): Promise<string[]> => { throw new Error('no standard input'); };
  const cases = Array.from({ length: 40 }, (_, n) => { const k = String(n).padStart(2, '0'); return { k, autoid: '99000000000000' + (1000 + n), title: '合成用例 ' + k, recompose: { index: k, item: 'n/r' + k }, plan: { index: k, item: 'doc:' + k }, stage: 'stopped', stopped: REASON, attempts: { recompose: 1, write: 1 } }; });
  writeFileSync('open-compile.json', JSON.stringify({ recompose_run: 'run_01recomposerecompose00', plan_run: run }));
  writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, max_attempts: 5, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: run, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json', cases }));
  const words = ['--state', 'pipeline.json', '--open', 'open-compile.json'];
  const printed = await capturing(() => main(['position', ...words], none));
  assert.equal(printed.code, 0);
  assert.ok(Buffer.byteLength(printed.output) < 200, 'what is printed is where the answer is, not the answer');
  const kept = JSON.parse(printed.output) as { schema: string; file: string; parts: number };
  assert.equal(kept.schema, 'answer-parts@1');
  let text = '';
  for (let n = 1; n <= kept.parts; n++) {
    const part = await capturing(() => main(['answer', '--file', kept.file, '--part', String(n)], none));
    assert.ok(part.code === 0 && Buffer.byteLength(part.output) < HANDED_BACK, 'a part is shorter than a client hands back');
    text += (JSON.parse(part.output) as { text: string }).text;
  }
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(await position({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run', asks: {} }))));
  assert.equal((await capturing(() => main(['answer', '--file', kept.file, '--part', String(kept.parts + 1)], none))).code !== 0, true, 'a part that is not there is refused');
});

test('a position that is read after a pause leaves the parts of the one that is read beside it', async (t) => {
  // Where the devices stand idle beside the writers the workflow pauses with such a read for a minute, and it goes on and reads the position beside it.
  fresh();
  t.mock.method(DEFAULT_TIMING, 'pause', async () => {});
  const none = async (): Promise<string[]> => { throw new Error('no standard input'); }, run = 'run_01planplanplanplanplan00';
  const compile = (count: number): void => writeFileSync('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', width: 6, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: run, recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: 'open-compile.json',
    cases: Array.from({ length: count }, (_, n) => { const k = String(n).padStart(2, '0'); return { k, autoid: '99000000000000' + (1000 + n), title: '合成用例 ' + k, recompose: { index: k, item: 'n/r' + k }, plan: { index: k, item: 'doc:' + k }, stage: 'stopped', stopped: REASON, attempts: { recompose: 1, write: 1 } }; }) }));
  const read = async (...more: string[]): Promise<string> => (await capturing(() => main(['position', '--state', 'pipeline.json', '--open', 'open-compile.json', ...more], none))).output;
  const stopped = async (line: string): Promise<number> => ((await answerOf(line)) as { state: { stopped: unknown[] } }).state.stopped.length;
  writeFileSync('open-compile.json', JSON.stringify({ recompose_run: 'run_01recomposerecompose00', plan_run: run }));
  compile(60);
  const now = await read();
  compile(40);
  const paused = await read('--after-sec', '60');
  assert.deepEqual([await stopped(now), await stopped(paused)], [60, 40]);
});
