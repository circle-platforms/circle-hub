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
interface Options { statistics?: RunStatistics | null; pending?: number; pack?: string; runner?: string; sources?: unknown[]; parameters?: Record<string, unknown>; predecessor?: string }
/** A run `minutes` after START on these item ids, on the subject of the fixture unless `sources` says otherwise. */
const task = (id: string, minutes: number, items: string[], options: Options = {}): TaskRow => {
  const statistics = options.statistics === undefined ? stat('completed', 'accepted') : options.statistics;
  return {
    run: {
      ...runRecord, run: id, pack: options.pack ?? runRecord.pack, runner: options.runner ?? runRecord.runner, started_at: new Date(START + minutes * 60_000).toISOString(),
      items: items.map((item) => ({ ...runRecord.items[0], id: item })),
      ...(options.sources ? { sources: options.sources } : {}), ...(options.parameters ? { parameters: options.parameters } : {}), ...(options.predecessor ? { predecessor: options.predecessor } : {}),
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
  assert.deepEqual(owedOf(work, both), { pending: 2, requests: 2, elsewhere: true }, 'the undecided requirements are on r1, not on the run the task speaks by');
  const [clean] = worksOf([task('r1', 1, ['a', 'b']), task('r2', 2, ['b'], { statistics: stat('awaiting') })]);
  assert.deepEqual(owedOf(clean, both), { pending: 0, requests: 2, elsewhere: false }, 'both requests are on r2');
  assert.deepEqual(owedOf(clean, groupRequests([request('r1', '丙')], now)), { pending: 0, requests: 1, elsewhere: true });
  // Requests of a run the task no longer counts are not its to answer.
  const [moved] = worksOf([task('r1', 1, ['a']), task('r2', 2, ['a'])]);
  assert.deepEqual(owedOf(moved, groupRequests([request('r1', '丁')], now)), { pending: 0, requests: 0, elsewhere: false });
});
