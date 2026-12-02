import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRecord } from '../../../contracts/src/fixtures.ts';
import type { RunRecordView } from '../../../contracts/src/run.ts';
import type { RunRequestView, RunStatistics } from '../../ports.ts';
import { groupRequests } from './requests.ts';
import type { TaskRow } from './tasks.ts';
import { currentRuns, owedOf, worksOf } from './work.ts';

const START = Date.parse('2026-11-04T08:00:00.000Z');
const stat = (phase: RunStatistics['phase'], disposition?: RunStatistics['disposition']): RunStatistics => ({ phase, ...(disposition ? { disposition } : {}), summary: { verdict: 'pass', counts: { none: 0, pass: 1, inconc: 0, fail: 0, error: 0 }, confirmed: true, unconfirmed_judgments: 0 }, pending: 0, checks: [], blockers: [] });
interface Options { statistics?: RunStatistics | null; pending?: number; pack?: string; runner?: string; sources?: unknown[]; parameters?: Record<string, unknown>; predecessor?: string; late?: { slot: string; run: string }[] }
/** A run `minutes` after START on these item ids, on the subject of the fixture unless `sources` says otherwise. */
const task = (id: string, minutes: number, items: string[], options: Options = {}): TaskRow => {
  const statistics = options.statistics === undefined ? stat('completed', 'accepted') : options.statistics;
  return {
    run: {
      ...runRecord, run: id, pack: options.pack ?? runRecord.pack, runner: options.runner ?? runRecord.runner, started_at: new Date(START + minutes * 60_000).toISOString(),
      items: items.map((item) => ({ ...runRecord.items[0], id: item })),
      ...(options.sources ? { sources: options.sources } : {}), ...(options.parameters ? { parameters: options.parameters } : {}), ...(options.predecessor ? { predecessor: options.predecessor } : {}), ...(options.late ? { late_inputs: options.late } : {}),
    } as unknown as RunRecordView,
    statistics, phase: statistics?.phase ?? null, pending: options.pending ?? 0,
  };
};
const ids = (rows: readonly TaskRow[]) => rows.map((row) => row.run.run);
const subject = (external: string) => [{ reference: 'src:' + 'a'.repeat(64), role: 'subject', slot: 'mindmap', external }];
const upload = (digit: string) => [{ reference: 'src:' + digit.repeat(64), role: 'subject', slot: 'mindmap' }];
const request = (run: string, missing: string, audience = 'usr_a'): RunRequestView => ({ record: run + missing + audience, run, kind: 'clarification', audience, due: '2026-11-05T00:00:00.000Z', missing, next_action: '合成后续处理', source: 'e'.repeat(64), code: 'awaiting_step', answered_by: null }) as RunRequestView;

test('runs of one member and one workflow on the same items are the rounds of one task; each item counts by the newest run that handed in a result', () => {
  const rounds = [task('r1', 1, ['a', 'b', 'c'], { pending: 3 }), task('r2', 2, ['a', 'b'], { pending: 2 })];
  const works = worksOf([...rounds, task('r3', 3, ['c'], { statistics: stat('awaiting') }), task('other', 4, ['x'], { pending: 1 })]);
  assert.equal(works.length, 2);
  assert.deepEqual(ids(works[0].rounds), ['other']);
  const work = works[1];
  assert.deepEqual(ids(work.rounds), ['r3', 'r2', 'r1'], 'newest first');
  assert.equal(work.lead.run.run, 'r3', 'the task speaks by its newest run');
  assert.deepEqual(ids(work.current), ['r3', 'r2', 'r1'], 'r3 is open on c, and the result of c is still the one r1 handed in');
  assert.deepEqual([work.items, work.delivered], [3, 3], 'a and b by r2, c by r1: a run that only started takes nothing away');
  assert.deepEqual(Object.fromEntries(work.holds), { r2: 2, r1: 1 });
  assert.equal(work.pending, 5);
  assert.deepEqual([...currentRuns(works)].sort(), ['other', 'r1', 'r2', 'r3']);

  // Once r3 hands in, its result stands for c and r1 counts no more.
  const [, later] = worksOf([...rounds, task('r3', 3, ['c'], { statistics: stat('completed', 'pending') }), task('other', 4, ['x'])]);
  assert.deepEqual(ids(later.current), ['r3', 'r2']);
  assert.deepEqual([later.items, later.delivered, later.pending], [3, 2, 2], 'the undecided requirements of r1 are history');
  assert.deepEqual(Object.fromEntries(later.holds), { r2: 2, r3: 1 });
});

test('an abandoned run takes no item from an earlier result and is not what the task speaks by', () => {
  const [work] = worksOf([task('r1', 1, ['a', 'b'], { pending: 1 }), task('r2', 2, ['a', 'b', 'c'], { statistics: stat('abandoned') })]);
  assert.deepEqual(ids(work.rounds), ['r2', 'r1']);
  assert.equal(work.lead.run.run, 'r1');
  assert.deepEqual([work.items, work.delivered, work.pending], [3, 2, 1], 'a and b stay delivered; c was tried only in the abandoned run');
  assert.deepEqual(ids(work.current), ['r2', 'r1']);
  // When every run was abandoned the newest speaks.
  const [given] = worksOf([task('r1', 1, ['a'], { statistics: stat('abandoned') }), task('r2', 2, ['a'], { statistics: stat('abandoned') })]);
  assert.deepEqual([given.lead.run.run, ids(given.current), given.delivered], ['r2', ['r2'], 0]);
});

test('the same item ids under another subject are another task', () => {
  // Two mind maps compiled with one workflow both number their items alike.
  assert.equal(worksOf([task('r1', 1, ['1', '2'], { sources: subject('mind-map:document:1@3') }), task('r2', 2, ['1', '2'], { sources: subject('mind-map:document:2@1') })]).length, 2);
  // A later revision of one external object is the same subject.
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: subject('mind-map:document:1@3') }), task('r2', 2, ['1'], { sources: subject('mind-map:document:1@4') })]).length, 1);
  // Uploaded bytes are the same subject only when they are the same bytes, unless the later run names the earlier as its predecessor.
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: upload('1') }), task('r2', 2, ['1'], { sources: upload('1') })]).length, 1);
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: upload('1') }), task('r2', 2, ['1'], { sources: upload('2') })]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: upload('1') }), task('r2', 2, ['1'], { sources: upload('2'), predecessor: 'r1' })]).length, 1);
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: upload('1') }), task('r2', 2, ['9'], { sources: upload('2'), predecessor: 'r1' })]).length, 2, 'a successor on other items is other work');
  // A source in another role is not what the items come from.
  const expected = { reference: 'src:' + 'f'.repeat(64), role: 'expected', label: '合成需求' };
  assert.equal(worksOf([task('r1', 1, ['1'], { sources: [...upload('1'), expected] }), task('r2', 2, ['1'], { sources: [...upload('2'), expected] })]).length, 2);
  // A run that binds no subject is told apart by the parameters it was started with.
  assert.equal(worksOf([task('r1', 1, ['bed-a'], { sources: [], parameters: { action: 'search' } }), task('r2', 2, ['bed-a'], { sources: [], parameters: { action: 'release' } })]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['bed-a'], { sources: [], parameters: { action: 'search', n: 1 } }), task('r2', 2, ['bed-a'], { sources: [], parameters: { n: 1, action: 'search' } })]).length, 1);
});

test('another member, another workflow or other items are another task, whatever the version of the workflow', () => {
  const [name] = runRecord.pack.split('@');
  assert.equal(worksOf([task('r1', 1, ['a']), task('r2', 2, ['a'], { runner: 'usr_' + '0'.repeat(26) })]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['a']), task('r2', 2, ['a'], { pack: 'synthetic-other@1.0.0' })]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['a']), task('r2', 2, ['b'])]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['a'], { pack: name + '@1.0.0' }), task('r2', 2, ['a'], { pack: name + '@1.0.1' })]).length, 1);
  // Runs without items say nothing of what they repeat: each stands for itself.
  const alone = worksOf([task('r1', 1, []), task('r2', 2, [])]);
  assert.deepEqual(alone.map((work) => [ids(work.current), work.lead.run.run, work.items]), [[['r2'], 'r2', 0], [['r1'], 'r1', 0]]);
});

test('a run that delivered only some of its items, or whose result cannot be read, counts no item as delivered', () => {
  const [work] = worksOf([task('r1', 1, ['a', 'b'], { statistics: stat('completed', 'pending') })]);
  assert.deepEqual([work.items, work.delivered], [2, 0]);
  const [unread] = worksOf([task('r1', 1, ['a'], { statistics: null })]);
  assert.deepEqual([unread.items, unread.delivered], [1, 0]);
  // A run whose result cannot be read takes nothing from an earlier result either.
  const [kept] = worksOf([task('r1', 1, ['a']), task('r2', 2, ['a'], { statistics: null })]);
  assert.deepEqual([kept.delivered, ids(kept.current), kept.lead.run.run], [1, ['r2', 'r1'], 'r2']);
});

test('what a task owes counts a request once however many of its runs put it, and says when some of it lies on another run', () => {
  const [work] = worksOf([task('r1', 1, ['a', 'b'], { pending: 2 }), task('r2', 2, ['b'], { statistics: stat('awaiting') })]);
  const now = Date.parse('2026-11-04T09:00:00.000Z');
  // The same request on both current runs, to two recipients, and another on r2 alone: two things to do.
  const both = groupRequests([request('r1', '甲'), request('r2', '甲'), request('r2', '甲', 'usr_b'), request('r2', '乙')], now);
  assert.deepEqual(owedOf(work, both), { pending: 2, requests: 2, rows: 4, elsewhere: true }, 'the undecided requirements are on r1, not on the run the task speaks by; four requests of two kinds');
  const [clean] = worksOf([task('r1', 1, ['a', 'b']), task('r2', 2, ['b'], { statistics: stat('awaiting') })]);
  assert.deepEqual(owedOf(clean, both), { pending: 0, requests: 2, rows: 4, elsewhere: true }, 'the request of r1 waits there, where the row of r2 does not open');
  assert.deepEqual(owedOf(clean, groupRequests([request('r2', '甲'), request('r2', '甲', 'usr_b'), request('r2', '乙')], now)), { pending: 0, requests: 2, rows: 3, elsewhere: false }, 'both kinds are on r2: the first asked of two recipients');
  assert.deepEqual(owedOf(clean, groupRequests([request('r1', '丙')], now)), { pending: 0, requests: 1, rows: 1, elsewhere: true });
  // A request of a run the task no longer counts the items by is still the task's to answer: the engine has not closed it.
  const [moved] = worksOf([task('r1', 1, ['a']), task('r2', 2, ['a'])]);
  assert.deepEqual(owedOf(moved, groupRequests([request('r1', '丁')], now)), { pending: 0, requests: 1, rows: 1, elsewhere: true });
});

/** A source the member gave a slot of the workflow, under the role the workflow gives that slot. */
const input = (slot: string, role: string, digit: string, external?: string) => ({ reference: 'src:' + digit.repeat(64), role, slot, ...(external ? { external } : {}) });
/** What the pack bound itself, which carries no slot. */
const bound = { reference: 'src:' + 'f'.repeat(64), role: 'expected', label: '合成期望' };

test('two reviews of two documents are two tasks when the workflow binds what it judges under another role than subject and takes no parameter', () => {
  // The shape of packs/workflow/criterion-review: one input slot bound as artifact_under_verification, items named criterion-<index>, no parameter.
  const review = (id: string, minutes: number, digit: string, options: Options = {}) =>
    task(id, minutes, ['criterion-0', 'criterion-1'], { sources: [input('declaration', 'artifact_under_verification', digit), bound], parameters: {}, ...options });
  const works = worksOf([review('r1', 1, '1', { pending: 2 }), review('r2', 2, '2')]);
  assert.equal(works.length, 2, 'the newer review takes no item from the older one');
  assert.deepEqual(works.map((work) => ids(work.rounds)), [['r2'], ['r1']]);
  assert.equal(works[1].pending, 2, 'the undecided requirements of the first review stay in the figures');
  assert.deepEqual(works.map((work) => [work.items, work.delivered]), [[2, 2], [2, 2]]);
  // The case the grouping exists for: the same document reviewed again is one task.
  const [again] = worksOf([review('r1', 1, '1', { pending: 2 }), review('r2', 2, '1')]);
  assert.deepEqual([ids(again.rounds), again.pending, again.items], [['r2', 'r1'], 0, 2]);
  // What the pack bound itself is not what the member gave: another expected source under the same document is the same task.
  assert.equal(worksOf([review('r1', 1, '1'), task('r2', 2, ['criterion-0', 'criterion-1'], { sources: [input('declaration', 'artifact_under_verification', '1'), { ...bound, reference: 'src:' + 'e'.repeat(64) }], parameters: {} })]).length, 1);
});

test('every input counts, whatever role its slot has: another evidence document is another thing asked, the same document in another slot too', () => {
  const declaration = input('declaration', 'artifact_under_verification', '1');
  const run = (id: string, minutes: number, ...sources: unknown[]) => task(id, minutes, ['criterion-0'], { sources: [...sources, bound], parameters: {} });
  assert.equal(worksOf([run('r1', 1, declaration, input('evidence', 'expected', '2')), run('r2', 2, declaration, input('evidence', 'expected', '3'))]).length, 2);
  assert.equal(worksOf([run('r1', 1, declaration, input('evidence', 'expected', '2')), run('r2', 2, declaration, input('evidence', 'expected', '2'))]).length, 1);
  assert.equal(worksOf([run('r1', 1, input('left', 'subject', '1')), run('r2', 2, input('right', 'subject', '1'))]).length, 2);
  // An external object is the same input whatever its revision, as it is the same subject.
  assert.equal(worksOf([run('r1', 1, input('declaration', 'artifact_under_verification', '1', 'doc:doc:synthetic@3')), run('r2', 2, input('declaration', 'artifact_under_verification', '2', 'doc:doc:synthetic@4'))]).length, 1);
  // An input bound after the start is told apart by the run it reads.
  assert.equal(worksOf([task('r1', 1, ['a'], { sources: [], parameters: {}, late: [{ slot: 'result', run: 'run_x' }] }), task('r2', 2, ['a'], { sources: [], parameters: {}, late: [{ slot: 'result', run: 'run_y' }] })]).length, 2);
  assert.equal(worksOf([task('r1', 1, ['a'], { sources: [], parameters: {}, late: [{ slot: 'result', run: 'run_x' }] }), task('r2', 2, ['a'], { sources: [], parameters: {}, late: [{ slot: 'result', run: 'run_x' }] })]).length, 1);
});

test('what a run was asked to do tells runs of one subject apart, with a subject as without: a search that completes at start takes no environment from an earlier booking', () => {
  // The shape of packs/workflow/test-bed: one inventory document as the subject, the action as a start parameter, the environments as items.
  const inventory = [input('inventory', 'subject', '3', 'doc:doc:synthetic-inventory')];
  const booking = task('r1', 1, ['bed-a', 'bed-b'], { sources: inventory, parameters: { action: 'acquire', bed: 'bed-a' }, pending: 1 });
  const search = task('r2', 2, ['bed-a', 'bed-b'], { sources: inventory, parameters: { action: 'search', need: { devices: [{ type: 'server', count: 1 }] } } });
  const works = worksOf([booking, search]);
  assert.equal(works.length, 2);
  assert.deepEqual(works.map((work) => [ids(work.rounds), work.lead.run.run, work.items, work.delivered, work.pending]), [[['r2'], 'r2', 2, 2, 0], [['r1'], 'r1', 2, 2, 1]]);
  // The same action asked again of the same inventory is one task, whatever the order of the parameters.
  assert.equal(worksOf([booking, task('r3', 3, ['bed-a', 'bed-b'], { sources: inventory, parameters: { bed: 'bed-a', action: 'acquire' } })]).length, 1);
  // Another document of the same kind is another task even with the same action.
  assert.equal(worksOf([booking, task('r3', 3, ['bed-a', 'bed-b'], { sources: [input('inventory', 'subject', '4', 'doc:doc:synthetic-other')], parameters: { action: 'acquire', bed: 'bed-a' } })]).length, 2);
});

test('a run that names an earlier run as its predecessor continues its task whatever else was asked differently', () => {
  const inventory = [input('inventory', 'subject', '3', 'doc:doc:synthetic-inventory')];
  const booking = task('r1', 1, ['bed-a'], { sources: inventory, parameters: { action: 'acquire', bed: 'bed-a' } });
  const release = (options: Options = {}) => task('r2', 2, ['bed-a'], { sources: inventory, parameters: { action: 'release', booking: 'r1' }, ...options });
  assert.equal(worksOf([booking, release()]).length, 2, 'asked another thing, without a link: another task');
  const [lifecycle] = worksOf([booking, release({ predecessor: 'r1' })]);
  assert.deepEqual([ids(lifecycle.rounds), lifecycle.lead.run.run], [['r2', 'r1'], 'r2'], 'the release that names the booking continues it');
  // Also when the input changed with it, and only with an item in common.
  assert.equal(worksOf([booking, release({ predecessor: 'r1', sources: [input('inventory', 'subject', '4', 'doc:doc:synthetic-other')] })]).length, 1);
  assert.equal(worksOf([booking, task('r2', 2, ['bed-z'], { sources: inventory, parameters: { action: 'release' }, predecessor: 'r1' })]).length, 2, 'a successor on other items is other work');
  // Another member's run that names it is a branch of theirs.
  assert.equal(worksOf([booking, release({ predecessor: 'r1', runner: 'usr_' + '0'.repeat(26) })]).length, 2);
});

test('a request waiting on any run of the task is owed by the task, even on a run a later result replaced for the items', () => {
  const now = Date.parse('2026-11-04T09:00:00.000Z');
  const [work] = worksOf([task('r1', 1, ['a'], { pending: 1 }), task('r2', 2, ['a'])]);
  assert.deepEqual(ids(work.current), ['r2'], 'the items count by r2, whose result stands');
  assert.deepEqual(owedOf(work, groupRequests([request('r1', '丁')], now)), { pending: 0, requests: 1, rows: 1, elsewhere: true }, 'a request of r1 waits on, and its run is not the one the task speaks by');
  assert.deepEqual(owedOf(work, groupRequests([request('r2', '丁')], now)), { pending: 0, requests: 1, rows: 1, elsewhere: false });
  // Only the runs of the task are its: a request of any other run is another task's, also when it is of a kind the task owes.
  assert.deepEqual(owedOf(work, groupRequests([request('r9', '戊')], now)), { pending: 0, requests: 0, rows: 0, elsewhere: false });
  assert.deepEqual(owedOf(work, groupRequests([request('r2', '丁'), request('r9', '丁')], now)), { pending: 0, requests: 1, rows: 1, elsewhere: false }, 'the request of r9 is not counted for this task');
  // A request of the same kind on r1 and on r2 is one kind the task owes and two requests, and one of them is not on the run its row opens.
  assert.deepEqual(owedOf(work, groupRequests([request('r1', '丁'), request('r2', '丁')], now)), { pending: 0, requests: 1, rows: 2, elsewhere: true });
});
