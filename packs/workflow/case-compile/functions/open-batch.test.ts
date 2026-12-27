// What open-batch.ts makes of a start_run that opened nothing (notOpened): the pipeline waits for a start the Hub will make later and
// stops the cases of a batch whose start the Hub refused, and it tells the two by the exit code. The registered code of the answer decides.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { INTERNAL, pausedClock, scriptedHub, type ScriptedAnswer } from '../testing/scripted-hub.ts';
import { hubTools } from '../tools/open-compile.ts';
import { notOpened, openBatchRunsToFile } from './open-batch.ts';
import { SYSEXITS } from './sysexits.ts';

const answered = (...errors: Array<Record<string, unknown>>) => ({ failed: true, text: '', envelope: { errors } });
// start_run while the Hub reads the manuals and the command tree of the build.
const READING = { code: 'SOURCE_RETRYABLE', message: 'reading', path: '/build' };
// A Hub that does not know a member of the call (the pack was published before the Hub was upgraded) refuses it at the member.
const REFUSED = { code: 'SUBMISSION_SCHEMA_VIOLATION', message: 'the member is not known', path: '/knowledge_of' };

test('a start the Hub will make later is waited for, and a start it refused is not asked again', () => {
  assert.equal(notOpened('第 2 份的用例重组运行', answered(READING)).exitCode, SYSEXITS.EX_UNAVAILABLE);
  const refused = notOpened('第 2 份的用例重组运行', answered(REFUSED));
  assert.equal(refused.exitCode, SYSEXITS.EX_DATAERR);
  assert.ok(refused.message.includes(REFUSED.message) && refused.message.includes(REFUSED.path), 'the answer of the Hub and its position go with the refusal: ' + refused.message);
  // A refusal beside a wait is a refusal: asking again gets it again.
  assert.equal(notOpened('第 2 份的脚本编写运行', answered(READING, REFUSED)).exitCode, SYSEXITS.EX_DATAERR);
  // An answer without the errors of the Hub promises no later start.
  assert.equal(notOpened('第 2 份的脚本编写运行', { failed: true, text: 'no structured answer', envelope: null }).exitCode, SYSEXITS.EX_DATAERR);
});

// On 2026-12-24 the Hub had no free connection to its database for some seconds as a compile opened the runs of its second batch ("timeout exceeded when trying to connect"). The call was made once and the compile stopped; three
// minutes later the same call went through.
const PLAN = 'run_01' + 'p'.repeat(24), COMPILE = 'run_01' + 'c'.repeat(24), OWN = { recompose: 'run_01' + 'r'.repeat(24), 'case-compile': 'run_01' + 'b'.repeat(24) }, RECORD = 'rec:' + 'a'.repeat(64), SPEC = { reference: 'src:' + 'd'.repeat(64), artifact: 'e'.repeat(64) };
const OPENED = (args: Record<string, unknown>): ScriptedAnswer => ({ says: { record: RECORD, run: { run: OWN[args.pack as keyof typeof OWN] } } });
/** The runs of the second batch opened at a Hub that gives these answers first and then opens what it is asked for. `takes`: how long a call is without an answer, on the clock of the tool. */
async function opening(t: TestContext, first: readonly ScriptedAnswer[], takes = 0, round: Record<string, unknown> = {}) {
  const sources = [...['subject', 'contract', 'inventory', 'profile'].map((slot) => ({ slot, external: 'doc:doc:' + slot })), { ...SPEC, slot: 'evidence', media_type: 'text/markdown; charset=utf-8' }];
  const { hub, starts } = await scriptedHub(t, (args, before) => first[before] ?? OPENED(args), { [`/run-export/${PLAN}/run`]: { schema: 'run-export@1', run: { run: PLAN, sources, parameters: {} } } });
  const openFile = join(await mkdtemp(join(tmpdir(), 'open-batch-')), 'open-compile.json'), clock = pausedClock();
  await writeFile(openFile, JSON.stringify({ plan_run: PLAN, recompose_run: COMPILE, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', batches: [{ batch: 1, total: 2, cases: ['a'] }, { batch: 2, total: 2, cases: ['b'] }], ...round }));
  const done = await openBatchRunsToFile({ hub, bearer: 'synthetic-token-1234', openFile, batch: 2 }, (origin, bearer) => { const call = hubTools(origin, bearer); return async (name, args) => { clock.pass(takes); return call(name, args); }; }, { timing: clock.timing }).catch((error: unknown) => error as Error & { exitCode?: number });
  return { done, starts, paused: clock.paused };
}

test('a start_run of a batch that the Hub itself failed to carry out is sent again with the same key after 5, 15 and 45 seconds, and then fails as something that passes; what the Hub refuses is not sent again', async (t) => {
  // Each way in which the Hub can fail, told by its status or its code, on the one run and on the other.
  const went = await opening(t, [{ status: 500 }, INTERNAL, 'closed', OPENED({ pack: 'recompose' }), { status: 503 }]);
  assert.deepEqual([went.paused, went.starts.map((args) => args.pack)], [[5_000, 15_000, 45_000, 5_000], [...Array(4).fill('recompose'), ...Array(2).fill('case-compile')]], String(went.done));
  assert.ok(!(went.done instanceof Error) && went.done.opened && went.done.recompose_run === OWN.recompose && went.done.late_run === OWN['case-compile']);
  for (const [again, of] of [[1, 0], [2, 0], [3, 0], [5, 4]] as const) assert.deepEqual(went.starts[again], went.starts[of]);
  // Its plans are checked against the plan run of the compile, and so are their quotes: the run that judges them is bound to the same specifications.
  assert.deepEqual((went.starts.at(-1)!.inputs as Record<string, unknown>).evidence, [SPEC]);
  // The plan run of the batch comes after that of the compile, or after the booking that the round has been given since.
  const given = await opening(t, [], 0, { booking: 'run_01' + 'n'.repeat(24), plan_booking: 'run_01' + 'o'.repeat(24) });
  assert.deepEqual([went, given].map(({ starts }) => [starts.at(-1)!.predecessor, starts.at(-1)!.knowledge_of]), [[PLAN, PLAN], ['run_01' + 'n'.repeat(24), PLAN]]);
  assert.match(String(went.starts[0]!.client_key), /^case-compile\.batch\.[0-9a-f]{64}$/); assert.notEqual(went.starts[4]!.client_key, went.starts[0]!.client_key);

  const down = await opening(t, Array(9).fill(INTERNAL));
  assert.ok(down.done instanceof Error);
  assert.deepEqual([down.starts.length, down.paused, down.done.exitCode], [4, [5_000, 15_000, 45_000], SYSEXITS.EX_UNAVAILABLE]);
  assert.match(down.done.message, /Hub 内部错误/); assert.doesNotMatch(down.done.message, /拒绝/);

  // A call without an answer takes three minutes, and the flow gives a command ten: no other one is begun when the next could end after them.
  const late = await opening(t, Array(9).fill('closed'), 180_000);
  assert.ok(late.done instanceof Error);
  assert.deepEqual([late.starts.length, late.paused, late.done.exitCode], [2, [5_000], SYSEXITS.EX_UNAVAILABLE]);

  for (const refusal of [{ says: { errors: [REFUSED] }, failed: true }, { error: { code: -32602, message: '合成：没有这个工具' } }, { status: 401 }] as const) {
    const refused = await opening(t, [refusal]);
    assert.ok(refused.done instanceof Error);
    assert.deepEqual([refused.starts.length, refused.paused, refused.done.exitCode === SYSEXITS.EX_UNAVAILABLE], [1, [], false], JSON.stringify(refusal));
  }
});
