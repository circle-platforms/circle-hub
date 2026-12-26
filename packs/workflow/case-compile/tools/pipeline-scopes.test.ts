// The tools of a compile cut into scopes (functions/compile-scopes.ts, functions/compile-schedule.ts) as pipeline.ts wires them: where the scope that is next is, what a
// launch asks the Hub about, what finish-scope records, what a stop and a set-aside take, and how the cases of a later scope are keyed. Real files in a temporary
// work folder, no service: what the Hub is asked is told by inputRuns, a pure function.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { activeScope, initialSchedule, readSchedule, recordDelivery, recordFinal, saveSchedule, scopeFiles, selectionOf, subjectOf, type Schedule } from '../functions/compile-schedule.ts';
import { compileScopes } from '../functions/compile-scopes.ts';
import { namedCases } from '../functions/round-position.ts';
import { capturing } from '../testing/flow-bench.ts';
import { closingPaths, initState, inputRuns, main, positionOf, setAside, workRoot } from './pipeline.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(990000000000001000n + BigInt(i)));
const run = (name: string) => 'run_' + name.padEnd(26, '0');
const root = { state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' };
/** The report of the mind map reader for synthetic cases, as the reader gives it. */
const report = (cases: string[]) => ({ schema: 'mindmap-read@1', source_sha256: 'e'.repeat(64), cases: cases.map((autoid) => ({ autoid, excluded: [] })) });
const stateOf = (scope: number, of: string[], stage: string, offset = 0) => ({
  schema: 'compile-pipeline@1', width: 6, max_attempts: 5, model: 'synthetic-model', recompose_run: run('recompose' + scope), plan_run: run('plan' + scope),
  recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records',
  cases: of.map((autoid, n) => ({ k: String(n + offset).padStart(2, '0'), autoid, title: '合成用例', recompose: { index: String(n).padStart(2, '0'), item: 'n/r' + n }, plan: { index: String(n).padStart(2, '0'), item: 'doc:' + n }, stage, attempts: { recompose: 1, write: 1 }, ...(stage === 'excluded' ? { excluded: '合成原因：没有写出计划' } : {}) })),
});
const put = (path: string, value: unknown): void => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value)); };
const read = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));

/** A work folder whose compile was cut into the scopes of `size` cases, as the first open leaves it: the record of scope 1, the index and the state of scope 1. */
async function folder(count = 5, size = 2): Promise<{ cases: string[]; index: Schedule }> {
  process.chdir(mkdtempSync(join(tmpdir(), 'pipeline-scopes-')));
  const cases = ids(count), cut = compileScopes({ report: report(cases), size });
  const selection = selectionOf(cut, { asked: namedCases({}) });
  const record = { schema: 'open-compile@1', ready: true, subject: 'agile:mindmap:900001', product: 'widget', build: 'A', booking: run('booking'), recompose_run: run('recompose1'), recompose_record: 'rec:' + 'a'.repeat(64), plan_run: run('plan1'), scope: cut.scopes[0], source: cut.source, selection };
  put('open-compile.json', record);
  const index = initialSchedule(record, selection);
  await saveSchedule(index);
  return { cases, index };
}
/** What a scope's launch leaves in the folder of the scope: its record and its state, with its cases at `stage`. */
function scopeWork(index: Schedule, slot: number, stage: string): void {
  const files = scopeFiles(slot), of = index.scopes[slot]!.cases, offset = index.scopes.slice(0, slot).reduce((n, row) => n + row.cases.length, 0);
  if (slot > 0) put(files.open, { schema: 'open-compile@1', ready: true, subject: index.subject, product: index.product, build: index.build, booking: index.booking, recompose_run: run('recompose' + (slot + 1)), recompose_record: 'rec:' + 'b'.repeat(64), plan_run: run('plan' + (slot + 1)), scope: activeScopeOf(index, slot), source: index.source, scope_offset: offset });
  put(files.state, stateOf(slot + 1, of, stage, offset));
}
const activeScopeOf = (index: Schedule, slot: number) => ({ words: 'w', cases: index.scopes[slot]!.cases });
const finish = (slot: number) => capturing(() => main(['finish-scope', '--state', scopeFiles(slot).state, '--open', 'open-compile.json'], async () => []));

test('the runs a launch asks the Hub about: the scope that is next in full, the first scope without the workflow pack, and the plan run of every delivered scope for access only', async () => {
  const plain = inputRuns({ open: { recompose_run: run('r'), plan_run: run('p') }, state: { plan_run: run('p2') } });
  assert.deepEqual(plain, { asked: [{ run: run('r'), pack: true }, { run: run('p2'), pack: true }], delivered: [] }, 'a compile that is not cut asks for the two runs its state is at, as it always did');
  assert.deepEqual(inputRuns({ open: { recompose_run: run('r'), plan_run: run('p') }, state: { recompose_run: run('r2'), plan_run: run('p2') } }).asked, [{ run: run('r2'), pack: true }, { run: run('p2'), pack: true }], 'renewed on new manuals, the compile is on another recomposition run than the one it was opened with');
  assert.deepEqual(inputRuns({ open: { recompose_run: run('r'), plan_run: run('p') }, state: null }).asked.map((one) => one.run), [run('r'), run('p')], 'without a state the record names the plan run');
  assert.deepEqual(inputRuns({ open: { recompose_run: 'not a run', plan_run: run('p') }, state: null }).asked.map((one) => one.run), [run('p')], 'a name that is no run is not asked about');

  const { index } = await folder(6, 2);
  const delivered = (at: Schedule, slot: number, delivery: string | null): Schedule => ({ ...at, scopes: at.scopes.map((row) => (row.slot === slot ? { ...row, plan_run: run('plan' + (slot + 1)), recompose_run: run('recompose' + (slot + 1)), delivery, ...(delivery === null ? { sha256: null, unwritten: true as const, reasons: row.cases.map(() => 'x') } : { sha256: 'a'.repeat(64) }) } : row)) });
  const open = { recompose_run: run('recompose2'), plan_run: run('plan2') }, state = { plan_run: run('plan2b') };
  // scope 1 is next: its runs are the compile's own, and nothing is delivered
  assert.deepEqual(inputRuns({ open: { recompose_run: run('recompose1'), plan_run: run('plan1') }, state: { plan_run: run('plan1') }, index }), { asked: [{ run: run('recompose1'), pack: true }, { run: run('plan1'), pack: true }], delivered: [] });
  // scope 2 is next, scope 1 is delivered
  const second = inputRuns({ open, state, index: delivered(index, 0, 'delivery-1') });
  assert.deepEqual(second.asked, [{ run: run('recompose2'), pack: true }, { run: run('plan2b'), pack: true }, { run: run('recompose1'), pack: false }, { run: run('plan1'), pack: false }]);
  assert.deepEqual(second.delivered, [run('plan1')]);
  // a first scope that ended with nothing to deliver is still the scope the mind map and the build were read for; it has no delivery to read
  const none = inputRuns({ open, state, index: delivered(index, 0, null) });
  assert.deepEqual([none.asked.map((one) => one.run), none.delivered], [[run('recompose2'), run('plan2b'), run('recompose1'), run('plan1')], []]);
  // every delivered scope's plan run is read for access, once
  const three = delivered(delivered(index, 0, 'delivery-1'), 1, 'compile-scopes/2/delivery-1');
  assert.deepEqual(inputRuns({ open: { recompose_run: run('recompose3'), plan_run: run('plan3') }, state: null, index: three }).delivered, [run('plan1'), run('plan2')]);
  const complete = { ...delivered(three, 2, 'compile-scopes/3/delivery-1'), complete: true };
  const closed = inputRuns({ open: { recompose_run: run('recompose3'), plan_run: run('plan3') }, state: null, index: complete });
  assert.deepEqual(closed.delivered, [run('plan1'), run('plan2'), run('plan3')]);
  assert.ok(closed.asked.length > 0 && closed.asked.every(row => !row.pack));
});

test('the folder the rounds of a compile are kept in is the folder of its first plan run: the work folder for scope 1, the folder of the scope for the others', () => {
  assert.equal(workRoot({ plan_dir: 'plan-run' }), '.');
  assert.equal(workRoot({ plan_dir: join('rework-2', 'plan-run'), plan_history: [{ run: run('p'), dir: 'plan-run' }] }), '.');
  assert.equal(workRoot({ plan_dir: join('compile-scopes', '2', 'plan-run') }), join('compile-scopes', '2'));
  assert.equal(workRoot({ plan_dir: join('compile-scopes', '2', 'renew-1', 'plan-run'), plan_history: [{ run: run('p'), dir: join('compile-scopes', '2', 'plan-run') }] }), join('compile-scopes', '2'));
  assert.equal(subjectOf({ subject: 'agile:mindmap:900001' }), 'agile:mindmap:900001');
  assert.equal(subjectOf({ subject: 'agile:mindmap:900001', source: 'src:' + 'd'.repeat(64) }), 'src:' + 'd'.repeat(64), 'a compile cut into scopes opens every run on the frozen mind map');
});

test('the cases of a later scope are keyed by their place in the whole selection, and its records are kept in its own folder', async () => {
  const { index } = await folder(5, 2);
  for (const slot of [0, 1]) {
    const files = scopeFiles(slot);
    for (const [directory, runId] of [[files.recomposeDir, run('recompose' + (slot + 1))], [files.planDir, run('plan' + (slot + 1))]] as const) {
      for (const [n, autoid] of index.scopes[slot]!.cases.entries()) {
        const item = { id: (directory === files.planDir ? 'doc:' : 'n/r') + n, fields: { autoid, title: '合成用例' }, location: { selector: 'n/' + n } };
        put(join(directory, 'items', String(n).padStart(2, '0') + '.json'), item);
      }
      put(join(directory, 'run.json'), { run: runId });
    }
  }
  const first = await initState(scopeFiles(0).recomposeDir, scopeFiles(0).planDir, { recompose_run: run('recompose1'), plan_run: run('plan1') }, 'synthetic-model');
  assert.deepEqual([first.cases.map((c) => c.k), first.records_dir], [['00', '01'], 'records']);
  const files = scopeFiles(1), later = await initState(files.recomposeDir, files.planDir, { recompose_run: run('recompose2'), plan_run: run('plan2'), scope_offset: 2 }, 'synthetic-model');
  assert.deepEqual([later.cases.map((c) => c.k), later.cases.map((c) => c.autoid), later.records_dir], [['02', '03'], index.scopes[1]!.cases, join('compile-scopes', '2', 'records')]);
});

test('finish-scope records the scope that is next, the next one is then read at its own folder, and a stop is about the scope that is next', async () => {
  const { index } = await folder(5, 2);
  scopeWork(index, 0, 'excluded');
  const before = await positionOf(root, {});
  assert.deepEqual(before.schedule, { number: 1, total: 3, state: 'pipeline.json', open: 'open-compile.json', planDir: 'plan-run', recomposeDir: 'recompose-run', dir: '', complete: false });
  assert.equal(Object.hasOwn(before.opened.record!, 'selection'), false, 'the answer does not carry the cut of the whole selection');
  assert.deepEqual(await closingPaths({ state: 'pipeline.json', open: 'open-compile.json' }), { state: 'pipeline.json', open: 'open-compile.json' });

  const one = await finish(0);
  assert.deepEqual([one.code, JSON.parse(one.output)], [0, { complete: false }]);
  assert.deepEqual((await readSchedule('open-compile.json'))!.scopes[0], { slot: 0, cases: index.scopes[0]!.cases, plan_run: run('plan1'), recompose_run: run('recompose1'), delivery: null, sha256: null, unwritten: true, excluded: index.scopes[0]!.cases.map(autoid => ({ autoid, title: '合成用例', reason: '合成原因：没有写出计划' })), reasons: ['合成原因：没有写出计划', '合成原因：没有写出计划'] });
  const second = await positionOf(root, {});
  assert.deepEqual(second.schedule, { number: 2, total: 3, state: join('compile-scopes', '2', 'pipeline.json'), open: join('compile-scopes', '2', 'open-compile.json'), planDir: join('compile-scopes', '2', 'plan-run'), recomposeDir: join('compile-scopes', '2', 'recompose-run'), dir: join('compile-scopes', '2'), complete: false });
  assert.deepEqual([second.opened.exists, second.state], [false, null], 'the scope is not opened yet');
  assert.deepEqual(second.launch, { subject: index.subject, build: index.build, booking: index.booking });
  assert.deepEqual(await closingPaths({ state: 'pipeline.json', open: 'open-compile.json' }), { state: 'pipeline.json', open: 'open-compile.json' }, 'a scope that is not opened has nothing running: the stop is about the work folder');

  scopeWork(index, 1, 'ready');
  mkdirSync(join('compile-scopes', '2', 'delivery-1'));
  const opened = await positionOf(root, {});
  assert.deepEqual([opened.opened.exists, opened.state!.counts.cases, opened.state!.delivery.dir, opened.opened.record!.scope_offset], [true, 2, join('compile-scopes', '2', 'delivery-2'), 2]);
  assert.deepEqual(await closingPaths({ state: 'pipeline.json', open: 'open-compile.json' }), { state: join('compile-scopes', '2', 'pipeline.json'), open: join('compile-scopes', '2', 'open-compile.json') });
  assert.deepEqual(await closingPaths({ state: 'pipeline.json' }), { state: 'pipeline.json' });

  // a scope that is not the one that is next is refused, and so is a compile that is not cut into scopes, and nothing is recorded
  const bytes = readFileSync(join('compile-scopes', 'index.json'), 'utf8');
  for (const [state, open] of [[scopeFiles(0).state, 'open-compile.json'], [scopeFiles(1).state, join('compile-scopes', '2', 'open-compile.json')]] as const) {
    const refused = await capturing(() => main(['finish-scope', '--state', state, '--open', open], async () => []));
    assert.notEqual(refused.code, 0, state + ' ' + open);
  }
  assert.equal(readFileSync(join('compile-scopes', 'index.json'), 'utf8'), bytes);
});

test('the compile is delivered when its final step is recorded: only then is a launch compared with what the first one named', async () => {
  const { index } = await folder(3, 2);
  const other = (cases: string[]) => { put('other.json', { words: '另一些', cases }); return 'other.json'; };
  scopeWork(index, 0, 'excluded'); scopeWork(index, 1, 'excluded');
  assert.equal((await finish(0)).code, 0);
  const last = await finish(1);
  assert.deepEqual(JSON.parse(last.output).complete, true);
  assert.equal(typeof JSON.parse(last.output).summary.reply, 'string', 'a compile that is complete says where it stands');
  const done = await positionOf(root, { scope: other(index.cases.slice(0, 1)) });
  assert.equal(done.schedule!.nothing_delivered, true);
  assert.deepEqual([done.schedule!.complete, done.schedule!.number, done.schedule!.final, done.opened.other_cases], [true, 2, undefined, undefined], 'not delivered yet: the compile goes on whatever the launch names');
  const full = (await readSchedule('open-compile.json'))!;
  put(join('compile-scopes', '2', 'compile-checkpoint.json'), { schema: 'compile-checkpoint@1', idempotency: { 'compile:deliver:nothing': 'done' } });
  assert.equal((await positionOf(root, { scope: other(index.cases.slice(0, 1)) })).opened.other_cases, true, 'after the settlement of an all-excluded compile a new selection starts over');
  await saveSchedule(recordFinal(full, { delivery: 'delivery-final', sha256: 'f'.repeat(64), answer: { status: 'done' } }));
  const delivered = await positionOf(root, { scope: other(index.cases.slice(0, 1)) });
  assert.deepEqual([delivered.schedule!.final !== undefined, delivered.opened.other_cases], [true, true], 'delivered: a launch that names other cases is another compile');
  assert.equal((await positionOf(root, {})).opened.other_cases, undefined, 'the whole mind map the first launch asked for is the same compile, though the record of scope 1 holds a slice');
  assert.equal((await positionOf(root, { exclude: index.cases[0] })).opened.other_cases, true);
});

test('a set-aside preserves the scoped deliveries together with their index and leaves other deliveries in place', async () => {
  const { index } = await folder(3, 2);
  scopeWork(index, 0, 'ready'); scopeWork(index, 1, 'ready');
  const first = recordDelivery(index, stateOf(1, index.scopes[0]!.cases, 'ready'), { path: 'delivery-1', sha256: 'a'.repeat(64) });
  await saveSchedule(first);
  mkdirSync('delivery-1'); mkdirSync(join('compile-scopes', '2', 'delivery-1')); mkdirSync('delivery-final'); mkdirSync('delivery-2'); mkdirSync('cases');
  const moved = await setAside({ state: 'pipeline.json', open: 'open-compile.json', recomposeDir: 'recompose-run', planDir: 'plan-run' });
  assert.equal(moved.into, 'previous-compile-1');
  assert.ok(moved.moved.includes('compile-scopes') && moved.moved.includes('open-compile.json') && moved.moved.includes('cases'), JSON.stringify(moved.moved));
  assert.equal(existsSync('delivery-2'), true);
  for (const path of ['compile-scopes/index.json', 'compile-scopes/2/delivery-1', 'delivery-1', 'delivery-final']) assert.ok(existsSync(join(moved.into, path)), path);
  for (const path of ['compile-scopes', 'delivery-1', 'delivery-final']) assert.equal(existsSync(path), false, path);
  assert.equal(await readSchedule('open-compile.json'), null, 'the folder holds no compile now');
});
