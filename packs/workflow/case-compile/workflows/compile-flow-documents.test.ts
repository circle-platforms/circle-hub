// The rules of the executor and the configuration of the environment were registered anew while a compile was under way (functions/bed-documents.ts; route_round in workflows/compile-flow.js, renew in tools/pipeline.ts).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { autoidOf, makeWorld, startArgs, type Options } from '../testing/flow-bench.ts';
import { assertStopped } from '../testing/screen-lines.ts';
import { CLOSING } from '../functions/delivery.ts';
import { SYSEXITS } from '../functions/sysexits.ts';

type World = Awaited<ReturnType<typeof makeWorld>>;
interface State { plan_run: string; plan_dir: string; open: string; same_documents?: string[]; cases: Array<{ stage: string; device_rounds?: number; passed_before?: string }> }
const state = (): State => JSON.parse(readFileSync('pipeline.json', 'utf8')) as State;
const workbooks = (w: World): string[] => [...w.merges.values()].map((merge) => merge.cases.map((autoid) => String(Number(autoid.slice(-4)) - 1000)).join(''));
const opensOf = (w: World): string[] => w.pipelineCalls.filter((call) => call.includes('/open-compile.ts '));
const sentFor = (w: World): string[] => w.started.map((label) => label.split(' ')[0]!);
/** The rules and the configuration of an executor by its release. What changes with a release alone are its numbers. */
const release = (n: number, facts: string[] = [], seconds = 2400) => ({
  contract: { schema: 'runtime-contract@2', contract_sha256: String(n).repeat(64), source_hashes: { 'runner.py': String(n).repeat(64) }, certification: { execution: { minimum: '20261216-2' + n, runners: { ['20261216-2' + n]: String(n).repeat(64) } } }, runtime: { runner_sha256: String(n).repeat(64), block_model: { facts } }, effects: { cli: { source: 'src:' + String(n).repeat(64) + '/json@1/p' } } },
  profile: { schema: 'runtime-profile@1', bed: 'bed-a', job_seconds: seconds, runtime: { certification: { minimum: '20261216-2' + n } } },
});
const PACK = (): string => 'x@1';
/** Four cases in two batches: the first launch ends when the first batch has passed and the second is to be merged. */
async function world(options: Options = {}) {
  const now = { documents: release(1), down: true }, w = await makeWorld({ cases: 4, batchSize: 2, pack: PACK, documents: () => now.documents, intercept: (tool, argv) => (now.down && tool === 'open-merge.ts' && argv[argv.indexOf('--batch') + 1] === '2' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined), ...options });
  return { w, now };
}

// Matrix row 614. On 2026-12-25 three facts were added to the rules of an executor while a compile was stopped. It went on bound to the rules before, and the writer that was sent then was not told the facts.
test('a start that finds newer rules of the executor goes on under them as under a newer pack: the finished plans go along and are checked anew, what had passed stays passed, and nobody is sent for a case again', async () => {
  const { w, now } = await world();
  assert.equal((await w.run(startArgs())).status, 'stopped');
  const before = state(), sent = w.started.length, opened = opensOf(w).length;
  now.documents = release(1, ['The executor makes the partitions itself.']); now.down = false;
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.deepEqual([w.started.length - sent, workbooks(w), state().cases.map((c) => [c.stage, c.device_rounds])], [0, ['01', '23', '01'], before.cases.map(() => ['ready', undefined])]);
  // The new plan run is opened without a revision of the round, and is bound to the rules of now.
  assert.ok(opensOf(w)[opened]!.includes('--booking ') && !opensOf(w)[opened]!.includes('--contract '), opensOf(w)[opened]);
  assert.deepEqual(JSON.parse(readFileSync(join('renew-1', 'plan-run', 'sources', 'contract.json'), 'utf8')).runtime.block_model.facts, ['The executor makes the partitions itself.']);
  assert.ok(w.logs.some((line) => line.includes('测试环境的执行器规则有了新版本：4 条写好的自动化用例沿用并重新检查；其中 2 条以前已经通过，交付前再执行一次')), w.logs.join('\n'));
  // Nothing is left to do, so a revision that comes now changes nothing of what is delivered.
  now.documents = release(2, [], 600);
  const mark = w.commands.length;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.ok(!w.commands.slice(mark).some((command) => command.includes("pipeline.ts' renew ")), w.commands.slice(mark).join('\n'));
});

test('a revision that changes the numbers of a release alone is nothing new: the compile stays in its round, people are told so once, and no later start opens a run for it', async () => {
  const { w, now } = await world();
  await w.run(startArgs());
  const before = state();
  now.documents = release(2);
  assert.equal((await w.run(startArgs())).status, 'stopped');
  const again = state();
  assert.deepEqual([again.plan_run, again.same_documents?.length, existsSync('renew-1'), again.cases], [before.plan_run, 2, false, before.cases]);
  assert.ok(w.logs.some((line) => line.includes('测试环境的规则和配置只换了编号，内容没有变化，继续原来的编译')), w.logs.join('\n'));
  const opened = opensOf(w).length;
  assert.equal((await w.run(startArgs())).status, 'stopped');
  assert.equal(opensOf(w).length, opened);
  // They say what the rules of that round say. Under others nothing is known of them.
  now.documents = release(3, ['One fact more.']); now.down = false;
  assert.equal((await w.run(startArgs())).status, 'done');
  assert.deepEqual([state().same_documents, existsSync('renew-1')], [undefined, true]);
});

// Matrix row 690: a fact was added to the rules after the delivery, and the next start delivered the same again after 26 seconds.
test('a delivered compile goes on under newer rules where a case of it had not passed, and is delivered again as it is where all had, or where the case ended as a conflict', async () => {
  for (const [ends, renewed] of [['fails', true], ['passes', false], ['conflict', false]] as const) {
    const now = { documents: release(1) }, w = await makeWorld({ cases: 2, pack: PACK, documents: () => now.documents, verdict: (_run, autoid) => (ends !== 'passes' && now.documents.contract.runtime.block_model.facts.length === 0 && autoid === autoidOf(1) ? 'fail' : 'pass') });
    assert.equal((await w.run(startArgs())).status, 'done');
    const written = w.started.length;
    if (ends === 'conflict') { const file = state(); Object.assign(file.cases[1]!, { excluded: CLOSING.author_conflict }); writeFileSync('pipeline.json', JSON.stringify(file)); }
    now.documents = release(2, ['One fact more.']);
    assert.equal((await w.run(startArgs())).status, 'done', ends);
    assert.deepEqual([existsSync('renew-1'), sentFor(w).slice(written).includes('编写'), state().cases.map((c) => c.stage)], [renewed, renewed, ['ready', ends === 'conflict' ? 'excluded' : 'ready']], ends);
  }
});

test('a workbook that the Hub does not send because its run is bound to an earlier revision goes on under the new one in the same launch, also where only the numbers differ: it is not handed in again and again', async () => {
  // The executor has its next release when the workbook is handed in.
  const now = { documents: release(1) };
  const w: World = await makeWorld({ cases: 2, pack: PACK, documents: () => now.documents, handedIn: () => { if (w.merges.size === 1) now.documents = release(2); }, unsent: () => (w.merges.size === 1 ? { fact: '合成：执行器报告的规则身份与绑定文档不一致', next_action: '合成：请管理员检查' } : undefined) });
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  assert.deepEqual([w.resubmits.length, workbooks(w), state().cases.map((c) => c.stage)], [0, ['01', '01'], ['ready', 'ready']]);
  assert.ok(w.logs.some((line) => line.includes('测试环境的执行器规则、配置有了新版本：2 条写好的自动化用例沿用并重新检查')), w.logs.join('\n'));
});

test('where the Hub has no documents for the booking any more, as its device list was registered anew, a workbook that was not sent ends the launch with the words of the Hub, and is not handed in again', async () => {
  const refused = { fact: '这次预订用的是测试环境清单“合成”的旧修订，执行器登记的是现行修订', next_action: '请释放这次预订，重新预订这套测试环境' };
  const w = await makeWorld({ cases: 2, booked: () => ({ over: false, refused }), unsent: () => ({ fact: '合成：清单摘要与当前执行器声明不一致', next_action: '合成' }) });
  const stopped = await w.run(startArgs());
  assertStopped(stopped, 'not_sent');
  assert.match(String(stopped.reason), /^编译停下了：测试执行没有发到设备。原因：这次预订用的是测试环境清单“合成”的旧修订，执行器登记的是现行修订。请先处理：请释放这次预订，重新预订这套测试环境，然后再启动一次编译/);
  assert.equal(w.resubmits.length, 0);
});

test('a batch that is on the devices when newer rules are found is fetched first: what passed goes along, and a case that did not pass is sent to its writer from the run under the newer rules', async () => {
  const now = { documents: release(1), cut: true };
  const w = await makeWorld({ cases: 4, batchSize: 2, pack: PACK, documents: () => now.documents, verdict: (run, autoid) => (run === 1 && autoid === autoidOf(0) ? 'fail' : 'pass'), intercept: (tool) => (now.cut && tool === 'download-returns.ts' ? { code: SYSEXITS.EX_UNAVAILABLE, output: '暂时不可用：合成' } : undefined) });
  assert.equal((await w.run(startArgs())).status, 'stopped');
  const mark = w.commands.length, calls = w.pipelineCalls.length;
  now.documents = release(1, ['One fact more.']); now.cut = false;
  const done = await w.run(startArgs());
  assert.equal(done.status, 'done', String(done.reason ?? ''));
  const place = (part: string): number => w.commands.slice(mark).findIndex((command) => command.includes(part)), briefs = w.pipelineCalls.slice(calls).filter((call) => call.includes('/task-brief.ts --role write '));
  assert.ok(place('download-returns.ts') >= 0 && place('download-returns.ts') < place("pipeline.ts' renew "), w.commands.slice(mark).join('\n'));
  assert.deepEqual([briefs.length, workbooks(w)], [1, ['01', '0', '23', '01']]);
  assert.ok(briefs[0]!.includes('--case ' + autoidOf(0) + ' ') && briefs[0]!.includes('--run renew-1/plan-run ') && !briefs[0]!.includes('version of the pack'), briefs[0]);
});
