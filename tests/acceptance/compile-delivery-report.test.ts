import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { RUN_HISTORY_MAX_RUNS, RunHistoryExport } from '../../contracts/src/run.ts';
import { sha256Hex } from '../../hub/records/api.ts';
import { localMinute } from '../../packs/workflow/case-compile/functions/text.ts';
import {
  bindingsOf, categoryOf, CATEGORIES, countedCases, deliveredParts, endedFromHistory, leftOut, maximumInDay, parseDelivery, readIndex, reportDeliveries, reportLines, timedJobsOf,
  type Pass, type Report,
} from '../../scripts/real/accept/compile-delivery-report.ts';
import { autoids, closeCompileBed, COMPILE_SKIP, openCompileBed, standardCases, type Compile } from '../story/support/compile.ts';
import { requestHttp } from './support/console.ts';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const BASE = Date.parse('2026-01-01T12:00:00.000Z');
const run = (n: number) => 'run_0' + String(n).padStart(25, '0');
const job = (n: number) => sha256Hex('job ' + n);
const ids = (count: number, from = 0) => Array.from({ length: count }, (_, i) => String(990000000000001000n + BigInt(from + i)));

/** One executed workbook as a delivery binds it. */
const workbook = (n: number, items: string[], file = 'case.xlsx') => ({ file, sha256: sha256Hex('workbook ' + n), run: run(n), job: job(n), plan_run: run(100 + n), items });
/** A finished delivery of these workbooks: every case is accepted and its last test execution is the job of its workbook. */
function delivery(parts: ReturnType<typeof workbook>[], pass_volume: unknown, at = '2026-01-01T12:00:00.000Z') {
  const cases = parts.flatMap((p) => p.items.map((autoid) => ({ autoid, title: null, status: 'accepted', verdict: 'pass', disposition: 'accepted', dispatches: [{ run: p.run, job: p.job, verdict: 'pass' }] })));
  return { schema: 'case-delivery@1', generated_at: at, incomplete: false, hints: [], totals: { cases: cases.length, accepted: cases.length }, cases, pass_volume };
}
const volumeOf = (parts: ReturnType<typeof workbook>[]) => parts.length === 1 ? parts[0] : { workbooks: parts, runs: parts.map((p) => p.run), items: parts.flatMap((p) => p.items) };

test('a rolling day holds the workbooks whose job end and delivery both lie inside it, and a case counts once', () => {
  const volume = (ended: number, delivered: number, ...items: string[]) => ({ ended: BASE + ended, delivered: BASE + delivered, items });
  const empty = { unique_cases: 0, from_inclusive_utc: null, until_exclusive_utc: null };
  assert.deepEqual(maximumInDay(BASE, BASE + 2 * DAY, [volume(0, DAY, 'a'), volume(-1, 2, 'b'), volume(DAY, 2 * DAY, 'c')]), empty);
  const earlier = volume(0, 1, 'a', 'b'), later = volume(DAY - 1, DAY, 'c', 'd'), inside = volume(13, 22, 'b', 'c');
  assert.deepEqual(maximumInDay(BASE, BASE + 2 * DAY, [later, earlier, inside]), { unique_cases: 3, from_inclusive_utc: new Date(BASE).toISOString(), until_exclusive_utc: new Date(BASE + DAY).toISOString() });
  const repeated = volume(DAY - 2, DAY + 1, 'b', 'e');
  const best = maximumInDay(BASE, BASE + 2 * DAY, [earlier, later, inside, repeated, repeated]);
  assert.deepEqual(best, { unique_cases: 4, from_inclusive_utc: new Date(BASE + 2).toISOString(), until_exclusive_utc: new Date(BASE + DAY + 2).toISOString() });
  assert.deepEqual(maximumInDay(BASE, BASE + 2 * DAY, [repeated, inside, later, earlier]), best);
  assert.deepEqual(maximumInDay(BASE, BASE + 10, [earlier, later]), { unique_cases: 2, from_inclusive_utc: new Date(BASE).toISOString(), until_exclusive_utc: new Date(BASE + 10).toISOString() });
  assert.throws(() => maximumInDay(BASE, BASE + DAY, [volume(2, 1, 'a')]));
});

test('cases delivered scope by scope over more than a day count up to what fits in one day, and every case counts once over the range', () => {
  // 13 scopes of the owner's example: 12 of 6 cases and one of 3, one finishing every 2.5 hours, each delivered ten minutes after its job ended.
  const all = ids(75), scopes = Array.from({ length: 13 }, (_, i) => all.slice(i * 6, i * 6 + 6));
  const passes: Pass[] = scopes.map((items, i) => ({ items, ended: BASE + i * 2.5 * HOUR, delivered: BASE + i * 2.5 * HOUR + 10 * 60_000, category: 'synthetic' }));
  const from = BASE - HOUR, until = BASE + 40 * HOUR;
  const counted = countedCases(from, until, passes);
  // The scopes 0..9 are delivered by 22 h 40 min after the first one ended and lie in one day; a tenth scope after them does not.
  const fit = scopes.filter((_, i) => i * 2.5 * HOUR + 10 * 60_000 < DAY).length;
  assert.equal(fit, 10);
  assert.equal(counted.synthetic.day.unique_cases, scopes.slice(0, fit).flat().length);
  assert.equal(counted.synthetic.day.from_inclusive_utc, new Date(from).toISOString());
  assert.equal(counted.synthetic.total, 75);
  assert.equal(counted.operator_declared_device.total + counted.device_unconfirmed.total, 0);
  // A pass delivered after the range, or whose job ended before it, is not in the range; one whose job ended after its delivery cannot be.
  const early = scopes.filter((_, i) => i * 2.5 * HOUR + 10 * 60_000 < 5 * HOUR).flat().length;
  const outside = countedCases(from, BASE + 5 * HOUR, passes);
  assert.deepEqual([early, outside.synthetic.total, outside.synthetic.day.unique_cases], [12, 12, 12]);
  const impossible = countedCases(from, until, [{ ...passes[0], delivered: passes[0].ended - 1 }]);
  assert.equal(impossible.synthetic.total, 0);
  const delivered = countedCases(from, until, [{ ...passes[0], ended: until - 60_000, delivered: until + 60_000 }]);
  assert.deepEqual([delivered.synthetic.total, delivered.synthetic.day.unique_cases], [0, 0]);
  // Another category does not mix with it.
  const mixed = countedCases(from, until, [...passes.slice(0, 2), { ...passes[2], category: 'operator_declared_device' }]);
  assert.deepEqual([mixed.synthetic.total, mixed.operator_declared_device.total], [12, 6]);
});

test('a pass volume binds its executed workbooks in every form a delivery has, and a merged file is not one of them', () => {
  const [one, two] = [workbook(1, ids(2)), workbook(2, ids(1, 2), 'case-1.xlsx')];
  assert.deepEqual(bindingsOf(null), { parts: [], items: [], filesHere: true });
  const single = bindingsOf(one);
  assert.deepEqual([single.parts.length, single.items, single.filesHere], [1, one.items, true]);
  const several = bindingsOf(volumeOf([two, one]));
  assert.deepEqual([several.parts.map((p) => p.file), several.items, several.filesHere], [['case-1.xlsx', 'case.xlsx'], [...two.items, ...one.items], true]);
  // The final delivery lists the workbooks the merged case.xlsx was put together from; those files stay in their scopes, and the merged file is no workbook of its own.
  const merged = bindingsOf({ file: 'case.xlsx', sha256: sha256Hex('merged'), items: [...one.items, ...two.items], executed_as_whole: false, composed_of: [{ scope: 1, delivery: 'delivery-1', ...one }, { scope: 2, delivery: 'compile-scopes/2/delivery-1', ...two }] });
  assert.deepEqual([merged.parts.map((p) => p.job), merged.filesHere], [[one.job, two.job], false]);
  // One of several batches does so too, also where they do not fit in one file: then each executed workbook says in which file its cases are.
  const batches = bindingsOf({ files: [{ file: 'case.xlsx', sha256: sha256Hex('merged'), items: one.items, executed_as_whole: false }, { ...two, executed_as_whole: true }], items: [...one.items, ...two.items], executed_as_whole: false, composed_of: [{ in: 'case.xlsx', ...one, file: undefined, executed: 'merge-1/case.xlsx' }, { in: 'case-1.xlsx', ...two, file: undefined }] });
  assert.deepEqual([batches.parts.map((p) => p.job), batches.items, batches.filesHere], [[one.job, two.job], [...one.items, ...two.items], false]);
  assert.throws(() => bindingsOf({ ...one, items: undefined }));
  assert.throws(() => bindingsOf({ file: 'case.xlsx', sha256: one.sha256, items: one.items }));
  assert.throws(() => bindingsOf({ ...one, file: '../case.xlsx' }));
});

test('a delivery hands over exactly the cases its workbooks hold, each from the test execution that was its last and passed', () => {
  const parts = [workbook(1, ids(2)), workbook(2, ids(1, 2), 'case-1.xlsx')];
  const good = delivery(parts, volumeOf(parts));
  assert.equal(deliveredParts(parseDelivery(good), bindingsOf(good.pass_volume)).length, 2);
  const refused = (change: (d: ReturnType<typeof delivery>) => void) => {
    const copy = structuredClone(good);
    change(copy);
    assert.throws(() => deliveredParts(parseDelivery(copy), bindingsOf(copy.pass_volume)));
  };
  refused((d) => { d.cases[0].status = 'failed'; });
  refused((d) => { d.cases[0].verdict = 'inconc'; });
  refused((d) => { d.cases[0].dispatches = [{ run: run(9), job: job(9), verdict: 'pass' }]; });
  refused((d) => { d.cases[0].dispatches.push({ run: run(9), job: job(9), verdict: 'fail' }); });
  refused((d) => { (d.cases[0].dispatches[0] as Record<string, unknown>).audit = { why: 'downgraded' }; });
  refused((d) => { (d.cases[0] as Record<string, unknown>).not_executed = [{ run: parts[0].run, job: parts[0].job }]; });
  refused((d) => { d.cases.pop(); });
  refused((d) => { d.cases.push({ ...d.cases[0], autoid: '990000000000009999' }); });
  refused((d) => { (d.pass_volume as { workbooks: Array<{ items: string[] }> }).workbooks[1].items.push(parts[0].items[0]); (d.pass_volume as { items: string[] }).items.push(parts[0].items[0]); });
  refused((d) => { (d.pass_volume as { items: string[] }).items.pop(); });
  // A delivery that still had a hint is not a result handed over, and one without its time is not a delivery.
  assert.throws(() => parseDelivery({ ...good, incomplete: true }));
  assert.throws(() => parseDelivery({ ...good, generated_at: '2026-01-01T12:00:00+09:00' }));
});

test('the index names the deliveries of its scopes in order and the final one last, and counts the scopes it has', () => {
  const work = join('/work', 'compile');
  const file = join(work, 'compile-scopes', 'index.json');
  const all = ids(8), digest = (n: number) => sha256Hex('delivery ' + n);
  const index = {
    schema: 'compile-scopes@1', subject: 'src:' + digest(0), source: 'src:' + digest(0), product: 'p', build: 'b', booking: run(1), first: run(2), cases: all, excluded: [], skipped: { duplicates: [], unnumbered: 0 },
    scopes: [
      { slot: 0, cases: all.slice(0, 3), plan_run: run(3), recompose_run: run(4), delivery: 'delivery-1', sha256: digest(1) },
      { slot: 1, cases: all.slice(3, 6), plan_run: run(5), recompose_run: run(6), delivery: 'compile-scopes/2/delivery-2', sha256: digest(2) },
      { slot: 2, cases: all.slice(6, 7), plan_run: run(7), recompose_run: run(8), delivery: null, sha256: null, unwritten: true, reasons: ['x'] },
      { slot: 3, cases: all.slice(7) },
    ],
    complete: false,
  };
  const read = (value: unknown, at = file) => readIndex(Buffer.from(JSON.stringify(value)), at);
  const indexed = read(index);
  assert.deepEqual(indexed.scopes, { total: 4, delivered: 2, unwritten: 1, pending: 1 });
  assert.deepEqual(indexed.folders.map((f) => [f.directory, f.kind, f.sha256]), [[join(work, 'delivery-1'), 'scope', digest(1)], [join(work, 'compile-scopes/2/delivery-2'), 'scope', digest(2)]]);
  assert.deepEqual(indexed.folders[1].cases, all.slice(3, 6));
  assert.notEqual(indexed.folders[0].label, indexed.folders[1].label);
  assert.deepEqual(readIndex(Buffer.from(JSON.stringify(index)), file, 'compile ').folders.map((f) => f.label.startsWith('compile ')), [true, true]);
  const done = read({ ...index, scopes: index.scopes.slice(0, 2).map((s, i) => ({ ...s, cases: i ? all.slice(3) : all.slice(0, 3) })), cases: all.slice(0, 3).concat(all.slice(3)), complete: true, final: { delivery: 'delivery-final', sha256: digest(9), answer: {} } });
  assert.deepEqual(done.folders.map((f) => f.kind), ['scope', 'scope', 'final']);
  assert.equal(done.folders[2].directory, join(work, 'delivery-final'));
  const refused = (value: unknown, at = file) => assert.throws(() => read(value, at));
  refused(index, join(work, 'compile-scopes', 'other.json'));
  refused(index, join(work, 'index.json'));
  refused({ ...index, cases: all.slice(1) });
  refused({ ...index, cases: [...all, all[0]] });
  refused({ ...index, scopes: [{ ...index.scopes[0], delivery: '../delivery-1' }, ...index.scopes.slice(1)] });
  refused({ ...index, scopes: [{ ...index.scopes[0], delivery: '/delivery-1' }, ...index.scopes.slice(1)] });
  refused({ ...index, scopes: [{ ...index.scopes[0], sha256: undefined }, ...index.scopes.slice(1)] });
  refused({ ...index, final: { delivery: 'delivery-1', sha256: digest(9) } });
});

test('the end time of a job comes from the timed job list, or from the history of the plan run for the very run and job', () => {
  const entry = (n: number) => ({ job: job(n), verification_run: run(n), plan_run: run(100 + n), items: ids(1, n), sha256: sha256Hex('workbook ' + n), frozen: false, outcome: 'effective', ended: 'done', result: null, device_return: null, rows: [{ item: ids(1, n)[0], verdict: 'pass' }] });
  const list = (jobs: unknown[], schema = 'run-jobs@2', id = run(1)) => ({ schema, run: id, jobs });
  const timed = timedJobsOf(list([{ ...entry(1), ended_at: '2026-01-01T12:30:00.000Z' }, { ...entry(1), job: job(2), ended_at: null }]), run(1));
  assert.deepEqual(timed.map((j) => j.ended_at), ['2026-01-01T12:30:00.000Z', null]);
  assert.equal(timed[0].job, job(1));
  assert.throws(() => timedJobsOf(list([{ ...entry(1), ended_at: '2026-01-01T12:30:00+09:00' }]), run(1)));
  assert.throws(() => timedJobsOf(list([{ ...entry(1), ended_at: null }], 'run-jobs@1'), run(1)));
  assert.throws(() => timedJobsOf(list([{ ...entry(1), ended_at: null }]), run(2)));
  const started = '2026-01-01T12:00:00.000Z', rows = entry(1).rows;
  const history = (change: (h: Record<string, any>) => void = () => {}) => {
    const value = { schema: 'run-history@1', run: run(101), subjects: ['src:' + sha256Hex('subject')], limit: 8, complete: true, runs: [
      { run: run(2), started_at: '2026-01-01T11:00:00.000Z', build: 'b', jobs: [{ job: job(2), plan_run: run(102), ended_at: '2026-01-01T11:20:00.000Z', outcome: 'effective', rows }] },
      { run: run(1), started_at: started, build: 'b', jobs: [{ job: job(1), plan_run: run(101), ended_at: '2026-01-01T12:20:00.000Z', outcome: 'effective', rows }] },
    ] };
    change(value);
    return RunHistoryExport.parse(value);
  };
  const part = { run: run(1), job: job(1), plan_run: run(101) };
  assert.equal(endedFromHistory(history(), part, started, 'b', rows), '2026-01-01T12:20:00.000Z');
  assert.equal(endedFromHistory(history(), { ...part, job: job(2) }, started, 'b', rows), null);
  assert.equal(endedFromHistory(history(), part, '2026-01-01T12:00:00.001Z', 'b', rows), null);
  assert.equal(endedFromHistory(history(), part, started, 'other', rows), null);
  assert.equal(endedFromHistory(history(), part, started, 'b', [{ item: rows[0].item, verdict: 'fail' }]), null);
  assert.equal(endedFromHistory(history((h) => { h.runs[1].jobs[0].ended_at = null; }), part, started, 'b', rows), null);
});

test('a synthetic profile is never a device, whatever is declared', () => {
  assert.deepEqual([[true, true], [true, false], [false, true], [false, false]].map(([synthetic, declared]) => categoryOf(synthetic, declared)), ['synthetic', 'synthetic', 'operator_declared_device', 'device_unconfirmed']);
});

test('the report says the counts and times, only what was left out, and names no run, job or file', () => {
  const day = (n: number) => ({ unique_cases: n, from_inclusive_utc: n ? '2026-01-01T12:00:00.000Z' : null, until_exclusive_utc: n ? '2026-01-02T12:00:00.000Z' : null });
  const none = { index: [], delivery: [], hub: [], binding: [], job_end: [], device: [], outside: [], repeat: [] };
  const report: Report = {
    from: BASE - HOUR, until: BASE + 2 * DAY, read: { scope: 12, final: 1, other: 0 }, scopes: { total: 13, delivered: 12, unwritten: 1, pending: 0 },
    cases: { operator_declared_device: { total: 71, day: day(64) }, synthetic: { total: 0, day: day(0) }, device_unconfirmed: { total: 3, day: day(2) } },
    final: { cases: 71, confirmed: 70 }, not_counted: structuredClone(none), token_refused: false, legacy: { reads: 0, bounded: 0 },
  };
  const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  const text = reportLines(report, minute, 'UTC').join('\n');
  for (const shown of ['64', '71', '70', '13', '12', '2026-01-01 12:00', '2026-01-02 12:00', minute(report.from), minute(report.until)]) assert.ok(text.includes(shown), shown);
  // A category without a case is left out, the one for the declared test environments never is, and each reason that left something out adds one line.
  const lines = reportLines(report, minute, 'UTC').length;
  assert.equal(reportLines({ ...report, cases: { ...report.cases, device_unconfirmed: { total: 0, day: day(0) } } }, minute, 'UTC').length, lines - 1);
  assert.equal(reportLines({ ...report, cases: { ...report.cases, operator_declared_device: { total: 0, day: day(0) } } }, minute, 'UTC').length, lines);
  assert.equal(leftOut(report), false);
  const left = { ...report, not_counted: { ...none, outside: ['编译范围 1'], repeat: ['编译范围 2'] } };
  assert.equal(reportLines(left, minute, 'UTC').length, lines + 2);
  assert.equal(leftOut(left), false);
  const broken = { ...report, not_counted: { ...none, binding: ['编译范围 3', '编译范围 4'] } };
  assert.equal(reportLines(broken, minute, 'UTC').length, lines + 1);
  assert.ok(reportLines(broken, minute, 'UTC').join('\n').includes('编译范围 4'));
  assert.equal(leftOut(broken), true);
  assert.equal(leftOut({ ...report, token_refused: true }), true);
  assert.equal(reportLines({ ...report, token_refused: true }, minute, 'UTC').length, lines + 1);
  // The end times of an older Hub come from a history that holds a few runs: that is said only when end times are missing and the history may have been cut.
  const noEnd = { ...report, not_counted: { ...none, job_end: ['编译范围 1'] } }, cut = { ...noEnd, legacy: { reads: 3, bounded: 1 } };
  assert.equal(reportLines(noEnd, minute, 'UTC').length, lines + 1);
  assert.equal(reportLines(cut, minute, 'UTC').length, lines + 2);
  assert.ok(reportLines(cut, minute, 'UTC').join('\n').includes(String(RUN_HISTORY_MAX_RUNS)));
  assert.equal(reportLines({ ...report, legacy: { reads: 3, bounded: 1 } }, minute, 'UTC').length, lines);
});

// ---------------------------------------------------------------- the whole of it, against a Hub: a compile cut into two scopes

const SCRIPT = 'scripts/real/accept/compile-delivery-report.ts';
const reasons = (report: Report) => Object.entries(report.not_counted).filter(([, where]) => where.length).map(([reason]) => reason);
const counted = (report: Report) => CATEGORIES.reduce((n, category) => n + report.cases[category].total, 0);

test('a compile cut into scopes is counted from its index, its scope deliveries and its final delivery, each pass once and only as far as the Hub proves it', { skip: COMPILE_SKIP, timeout: 900_000 }, async (t) => {
  const bed = await openCompileBed();
  t.after(closeCompileBed);
  const token = bed.member.token, start = new Date(Date.now() - 1000).toISOString();
  const caseIds = autoids(4), cases = standardCases(caseIds);
  const work = await mkdtemp(join(bed.scratch, 'work-'));
  await mkdir(join(work, 'compile-scopes', '2'), { recursive: true });

  // Two scopes of one mind map, each compiled, tested on the test environment and delivered on its own, into the folders the flow keeps its scopes in.
  const scopes: Array<{ cases: string[]; directory: string; relative: string; summary: Record<string, any>; plan: string; recompose: string; verification: string }> = [];
  let first: Compile | undefined;
  for (const [n, scopeCases] of [[1, caseIds.slice(0, 2)], [2, caseIds.slice(2)]] as const) {
    const booked = await bed.book();
    const compile = await bed.startCompile({ cases, booking: booked.run, scope: { words: 'scope ' + n, cases: scopeCases }, ...(first ? { reuse: first } : {}) });
    first ??= compile;
    await bed.handIn(compile);
    const verification = await bed.verify(compile);
    await bed.settle(verification);
    const delivery = await bed.deliver(compile, [verification.run]);
    assert.equal(delivery.code, 0, delivery.stderr + JSON.stringify(delivery.out));
    const relative = n === 1 ? 'delivery-1' : join('compile-scopes', String(n), 'delivery-1');
    await cp(delivery.dir, join(work, relative), { recursive: true });
    scopes.push({ cases: scopeCases, directory: join(work, relative), relative, summary: delivery.summary as Record<string, any>, plan: compile.planRun, recompose: compile.recomposition!.run, verification: verification.run });
  }
  // The final step is not built yet: its delivery.json is written here in the shape of its design, from the two real deliveries. A merged case.xlsx lists the executed workbooks it was put
  // together from and was not executed itself; the executed files stay in their scopes.
  const finalDirectory = join(work, 'delivery-final');
  await mkdir(finalDirectory);
  const finalSummary = {
    schema: 'case-delivery@1', generated_at: new Date().toISOString(), incomplete: false, hints: [], totals: { cases: 4, accepted: 4, failed: 0, unsettled: 0, unrun: 0 },
    cases: scopes.flatMap((s) => s.summary.cases),
    pass_volume: { file: 'case.xlsx', sha256: sha256Hex('merged'), items: caseIds, executed_as_whole: false, composed_of: scopes.map((s, i) => ({ scope: i + 1, delivery: s.relative, ...s.summary.pass_volume })) },
  };
  await writeFile(join(finalDirectory, 'delivery.json'), JSON.stringify(finalSummary));
  await writeFile(join(finalDirectory, 'case.xlsx'), 'merged');
  const finalAt = Date.parse(finalSummary.generated_at);
  const digestOf = async (directory: string) => sha256Hex(await readFile(join(directory, 'delivery.json')));
  const index = {
    schema: 'compile-scopes@1', subject: first!.subject, source: first!.subject, product: bed.product.names[0], build: bed.site.RELEASED, booking: first!.booking, first: first!.planRun,
    cases: caseIds, excluded: [], skipped: { duplicates: [], unnumbered: 0 },
    scopes: await Promise.all(scopes.map(async (s, slot) => ({ slot, cases: s.cases, plan_run: s.plan, recompose_run: s.recompose, delivery: s.relative, sha256: await digestOf(s.directory) }))),
    complete: true, final: { delivery: 'delivery-final', sha256: await digestOf(finalDirectory), answer: {} },
  };
  const indexFile = join(work, 'compile-scopes', 'index.json');
  await writeFile(indexFile, JSON.stringify(index));
  // A copy of the work folder as it is before the final step: every scope delivered and no final delivery.
  const before = join(work, 'before'), beforeIndex = join(before, 'compile-scopes', 'index.json');
  await mkdir(join(before, 'compile-scopes', '2'), { recursive: true });
  for (const s of scopes) await cp(s.directory, join(before, s.relative), { recursive: true });
  await writeFile(beforeIndex, JSON.stringify({ ...index, complete: false, final: undefined }));

  const until = new Date(Date.now() + 60_000).toISOString();
  const range = () => ({ hub: bed.world.hub.mcpUrl, product: bed.product.line, from: start, until });
  const read = (options: Partial<Parameters<typeof reportDeliveries>[0]>, as = token) => reportDeliveries({ ...range(), directories: [], ...options }, as);

  // Everything is there: the scopes and the final delivery are read, the final one holds no test execution of its own, and the four cases count once.
  const whole = await read({ indexes: [indexFile] });
  assert.deepEqual([reasons(whole), leftOut(whole)], [[], false]);
  assert.deepEqual([whole.read, whole.scopes, whole.final], [{ scope: 2, final: 1, other: 0 }, { total: 2, delivered: 2, unwritten: 0, pending: 0 }, { cases: 4, confirmed: 4 }]);
  assert.deepEqual([whole.cases.synthetic.total, whole.cases.synthetic.day.unique_cases, counted(whole)], [4, 4, 4]);
  const secrets = [token, bed.world.hub.mcpUrl, work, bed.product.line, ...scopes.flatMap((s) => [s.plan, s.verification, s.summary.pass_volume.job, s.summary.pass_volume.sha256])];
  for (const secret of secrets) assert.equal(JSON.stringify(whole).includes(secret), false, secret);

  // The same four cases from the scopes alone, from the final delivery alone (its workbooks are bound in composed_of), and from all of them given as directories.
  const unfinished = await read({ indexes: [beforeIndex] });
  assert.deepEqual([unfinished.read, unfinished.final, counted(unfinished), reasons(unfinished)], [{ scope: 2, final: 0, other: 0 }, null, 4, []]);
  const onlyFinal = await read({ directories: [finalDirectory] });
  assert.deepEqual([onlyFinal.read, counted(onlyFinal), reasons(onlyFinal)], [{ scope: 0, final: 0, other: 1 }, 4, []]);
  assert.deepEqual((await read({ directories: [finalDirectory, ...scopes.map((s) => s.directory)] })).cases, whole.cases);

  // The range. A final delivery made at its end is outside it and the scopes still count. One that begins at the final delivery leaves out the scopes (their jobs ended before it) and the
  // workbooks of the final one, and still says that the Hub has passed test executions for all four of its cases.
  const early = await read({ until: new Date(finalAt).toISOString(), indexes: [indexFile] });
  assert.deepEqual([counted(early), reasons(early), early.not_counted.outside, early.final], [4, ['outside'], ['最终交付'], null]);
  const late = await read({ from: new Date(finalAt).toISOString(), indexes: [indexFile] });
  assert.deepEqual([counted(late), late.not_counted.outside, late.final], [0, ['编译范围 1', '编译范围 2', '最终交付'], { cases: 4, confirmed: 4 }]);

  // What the index recorded of a delivery, and what the delivery file and its workbook hold. With the final delivery the cases are still proved by it; without it they are not.
  const edit = async (file: string, change: (text: string) => string, body: () => Promise<void>) => {
    const original = await readFile(file);
    await writeFile(file, change(original.toString('utf8')));
    try { await body(); } finally { await writeFile(file, original); }
  };
  await edit(join(scopes[1].directory, 'delivery.json'), (text) => JSON.stringify({ ...JSON.parse(text), edited: true }), async () => {
    const edited = await read({ indexes: [indexFile] });
    assert.deepEqual([reasons(edited), edited.not_counted.delivery, counted(edited), leftOut(edited)], [['delivery'], ['编译范围 2'], 4, true]);
  });
  await edit(join(before, scopes[1].relative, 'delivery.json'), (text) => JSON.stringify({ ...JSON.parse(text), edited: true }), async () => {
    const edited = await read({ indexes: [beforeIndex] });
    assert.deepEqual([edited.not_counted.delivery, counted(edited), leftOut(edited)], [['编译范围 2'], 2, true]);
  });
  await edit(join(scopes[0].directory, 'case.xlsx'), () => 'corruption', async () => {
    const swapped = await read({ indexes: [indexFile] });
    assert.deepEqual([swapped.not_counted.delivery, counted(swapped)], [['编译范围 1'], 4]);
    const alone = await read({ directories: [scopes[0].directory] });
    assert.deepEqual([alone.not_counted.delivery, counted(alone)], [[scopes[0].directory], 0]);
  });

  // What one delivery says against what the Hub holds: a scope delivery given by its directory, made untrue in one place each time.
  const copy = join(work, 'copy');
  await cp(scopes[0].directory, copy, { recursive: true });
  const intact = JSON.parse(await readFile(join(copy, 'delivery.json'), 'utf8'));
  const baseline = await read({ directories: [copy] });
  assert.deepEqual([counted(baseline), reasons(baseline)], [2, []]);
  const untrue = async (change: (d: Record<string, any>) => void) => {
    const value = structuredClone(intact);
    change(value);
    await writeFile(join(copy, 'delivery.json'), JSON.stringify(value));
    const report = await read({ directories: [copy] });
    assert.equal(counted(report), 0);
    return reasons(report);
  };
  assert.deepEqual(await untrue((d) => { d.repeats = { delivery: 'delivery-0', device_run_started_at: null }; }), ['repeat']);
  assert.deepEqual(await untrue((d) => { d.incomplete = true; }), ['delivery']);
  assert.deepEqual(await untrue((d) => { d.cases[0].verdict = 'inconc'; }), ['delivery']);
  assert.deepEqual(await untrue((d) => { d.cases[0].not_executed = [{ run: d.pass_volume.run, job: d.pass_volume.job }]; }), ['delivery']);
  assert.deepEqual(await untrue((d) => {
    const fake = '0'.repeat(64);
    for (const c of d.cases) for (const dispatch of c.dispatches) dispatch.job = fake;
    d.pass_volume.job = fake;
  }), ['binding']);
  assert.deepEqual(await untrue((d) => { d.pass_volume.items = [...d.pass_volume.items].reverse(); }), ['binding']);
  // A delivery dated before the job it holds ended cannot hold it.
  const backdated = structuredClone(intact);
  backdated.generated_at = new Date(Date.parse(intact.generated_at) - 60_000).toISOString();
  await writeFile(join(copy, 'delivery.json'), JSON.stringify(backdated));
  const dated = await read({ from: new Date(Date.now() - 600_000).toISOString(), directories: [copy] });
  assert.deepEqual([counted(dated), reasons(dated)], [0, ['job_end']]);
  await writeFile(join(copy, 'delivery.json'), JSON.stringify(intact));

  // The product asked for is the one the test executions belong to, and a final delivery binds a workbook to the cases the Hub's job ran, no fewer.
  const unrelated = await read({ product: 'unrelated-pack', indexes: [indexFile] });
  assert.deepEqual([counted(unrelated), unrelated.not_counted.binding], [0, ['编译范围 1', '编译范围 2', '最终交付']]);
  const shorter = join(work, 'shorter'), dropped = caseIds[3];
  await mkdir(shorter);
  const fewer = structuredClone(finalSummary);
  fewer.cases = fewer.cases.filter((c) => c.autoid !== dropped);
  fewer.pass_volume.items = caseIds.filter((id) => id !== dropped);
  fewer.pass_volume.composed_of[1].items = scopes[1].cases.filter((id) => id !== dropped);
  await writeFile(join(shorter, 'delivery.json'), JSON.stringify(fewer));
  const bound = await read({ directories: [...scopes.map((s) => s.directory), shorter] });
  assert.deepEqual([counted(bound), bound.not_counted.binding, reasons(bound)], [4, [shorter], ['binding']]);

  // Whose token it is: a user who may not read these runs gets nothing counted, and a token the Hub does not know stops the reading at the first refusal.
  const forbidden = await read({ indexes: [indexFile] }, bed.other.token);
  assert.deepEqual([counted(forbidden), forbidden.not_counted.hub, forbidden.final], [0, ['编译范围 1', '编译范围 2', '最终交付'], { cases: 4, confirmed: 0 }]);
  const unknown = await read({ indexes: [indexFile] }, 'x'.repeat(40));
  assert.deepEqual([unknown.token_refused, unknown.read.scope, counted(unknown), leftOut(unknown)], [true, 1, 0, true]);

  // A declared test environment never makes a synthetic profile a device. The file must say what a test environment is by what the Hub sealed at dispatch.
  const proof = async (path: string) => {
    const reply = await requestHttp(bed.world.hub.port, path, { headers: { authorization: 'Bearer ' + token } });
    assert.equal(reply.status, 200, path);
    return JSON.parse(reply.body);
  };
  const pin = (sources: Array<{ slot: string; reference: string }>, slot: string) => sources.find((s) => s.slot === slot)!.reference.slice(4);
  const [job] = await bed.jobs(scopes[0].verification), sealed = (await proof('/run-export/' + scopes[0].verification + '/run')).run.sources;
  const evidence = await proof('/run-export/' + scopes[0].verification + '/sources/' + job.result!.slice(4));
  const devices = join(work, 'reviewed.json');
  await writeFile(devices, JSON.stringify([{ origin: new URL(bed.world.hub.mcpUrl).origin, product: bed.product.line, operation_definition_sha256: evidence.executor_declarations.operation_definition_sha256, profile_sha256: pin(sealed, 'profile'), inventory_sha256: pin(sealed, 'inventory') }]));
  const declared = await read({ directories: [scopes[0].directory], devices });
  assert.deepEqual([declared.cases.synthetic.total, declared.cases.operator_declared_device.total, declared.cases.device_unconfirmed.total], [2, 0, 0]);
  await writeFile(devices, JSON.stringify([{ origin: 'not an origin' }]));
  await assert.rejects(read({ directories: [scopes[0].directory], devices }), RangeError);

  // As a command: the token on standard input, Chinese lines for the person, and an exit code that says whether something was left out that can be mended.
  const run = async (...argv: string[]) => {
    const child = promisify(execFile)(process.execPath, [SCRIPT, ...argv], { encoding: 'utf8' });
    child.child.stdin!.end(token);
    return child.then((out) => ({ code: 0, ...out }), (error: { code: number; stdout: string; stderr: string }) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
  };
  const options = [...Object.entries({ '--hub': bed.world.hub.mcpUrl, '--product': bed.product.line, '--from': start, '--until': until }).flat(), '--index', indexFile];
  const said = await run(...options);
  assert.deepEqual([said.code, said.stderr], [0, '']);
  assert.ok(said.stdout.includes(localMinute(new Date(start))), said.stdout);
  for (const secret of secrets) assert.equal(said.stdout.includes(secret), false, secret);
  await edit(join(scopes[1].directory, 'delivery.json'), (text) => text + ' ', async () => {
    const broken = await run(...options);
    assert.equal(broken.code, 1);
    assert.ok(broken.stdout.includes('编译范围 2'), broken.stdout);
  });
  const refused = await run(...options.map((value, i) => options[i - 1] === '--from' ? 'not-a-time' : value));
  assert.equal(refused.code, 1);
  assert.deepEqual(['--from', 'not-a-time'].map((shown) => refused.stderr.includes(shown)), [true, true]);
});
