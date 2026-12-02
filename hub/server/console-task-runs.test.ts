// A task of several runs on the console: which run its row speaks by, what an abandoned or unsubmitted re-run leaves in
// place, where a figure that stands on an earlier run leads, and the list of the task's runs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRecord } from '../../contracts/src/fixtures.ts';
import type { RunStatistics } from '../ports.ts';
import type { ServerDeps } from './api.ts';
import type { PageContext } from './console/context.ts';
import { overviewPage } from './console/overview.ts';
import { runsPage } from './console/runs-pages.ts';

const NOW = new Date('2026-11-04T08:00:00.000Z');
const id = (n: number): string => `run_${String(n).padStart(26, '0')}`;
const stat = (phase: RunStatistics['phase'], disposition?: RunStatistics['disposition'], pending = 0): RunStatistics => ({ phase, ...(disposition ? { disposition } : {}), summary: { verdict: 'pass', counts: { none: 0, pass: 1, inconc: 0, fail: 0, error: 0 }, confirmed: true, unconfirmed_judgments: 0 }, pending, checks: [], blockers: [] });
interface Round { items: string[]; statistics: RunStatistics; requests?: string[] }

/** The runs of one member with one workflow on one subject, the first the newest, and the pages a reader opens on them. */
function hub(rounds: readonly Round[]) {
  const runs = rounds.map((round, n) => ({ ...runRecord, run: id(n), started_at: new Date(NOW.getTime() - n * 3_600_000).toISOString(), items: round.items.map((item) => ({ ...runRecord.items[0], id: item })) }));
  const requests = rounds.flatMap((round, n) => (round.requests ?? []).map((missing, at) => ({ record: `${n}${at}`.padStart(64, '0'), run: id(n), kind: 'clarification', audience: runRecord.runner, due: '2026-11-05T00:00:00.000Z', missing, next_action: '合成后续处理', source: 'e'.repeat(64), code: 'awaiting_step', answered_by: null })));
  const asked: string[][] = [];
  const deps = {
    now: () => NOW,
    config: { dataDir: '/nonexistent/synthetic' },
    knowledge: { builds: async () => [] },
    packs: { list: async () => [] },
    resources: { list: async () => [] },
    records: { callLog: { query: async () => ({ items: [], next: null }) }, store: {} },
    runs: {
      listRuns: async () => ({ items: runs, next: null }),
      getRun: async () => null,
      getRunStatisticsBatch: async (_by: unknown, wanted: readonly string[]) => new Map(wanted.map((run) => [run, rounds[runs.findIndex((row) => row.run === run)].statistics])),
      listWaitingRequestsForRuns: async (_by: unknown, wanted: readonly string[]) => { asked.push([...wanted]); return requests.filter((row) => wanted.includes(row.run)); },
    },
  };
  const ctx = (path: string): PageContext => ({ deps: deps as unknown as ServerDeps, principal: { id: runRecord.runner, name: '合成用户', role: 'user' }, admin: false, url: new URL(path, 'http://127.0.0.1'), userName: async () => '合成用户', chrome: (title: string, extra?: object) => ({ title, ...extra, user: { name: '合成用户', role: '成员', admin: false }, csrf: null }) }) as PageContext;
  return {
    asked,
    tasks: async (query = '') => { const reply = await runsPage(ctx('/console/runs' + query)); return { status: reply.status, body: String(reply.body) }; },
    overview: async () => String((await overviewPage(ctx('/console/overview'))).body),
  };
}
const rowOf = (body: string): string => /<tbody>(.*?)<\/tbody>/s.exec(body)?.[1] ?? '';
const tile = (body: string, name: string): string => new RegExp(name + '[\\s\\S]*?<span class="ch-stat-value">([^<]*)<').exec(body.slice(body.indexOf('data-overview-kpis')))?.[1] ?? '';

test('a re-run that was abandoned leaves the delivered result, its undecided requirements and its waiting requests in the figures', async () => {
  const pages = hub([
    { items: ['a', 'b'], statistics: stat('abandoned') },
    { items: ['a', 'b'], statistics: stat('completed', 'accepted', 2), requests: ['合成待回应事项', '合成待回应事项'] },
  ]);
  const list = await pages.tasks(), row = rowOf(list.body);
  assert.match(list.body, /1 个任务，共运行 2 次/);
  assert.match(row, new RegExp(`^<tr data-row-href="/console/runs/${id(1)}">`), 'the row opens the run that was not abandoned');
  assert.match(row, /已交付/);
  assert.doesNotMatch(row, /<span class="ch-badge[^>]*>已放弃/, 'the abandoned run is not what the task speaks by');
  assert.match(row, /<td>2 \/ 2<\/td>/);
  assert.match(row, /2 项未决/);
  assert.match(row, /1 项请求等待回应中/, 'two requests that ask the same are one thing to do');
  assert.match(row, new RegExp(`<a href="/console/runs\\?task=${id(1)}">共运行 2 次</a>，最近一次已放弃`));
  assert.doesNotMatch(row, /在之前的运行中/, 'everything the task owes is on the run its row opens');
  // The requests tab still lists what waits, and the overview counts the same.
  const waiting = await pages.tasks('?view=requests');
  assert.match(waiting.body, /合成待回应事项/);
  assert.doesNotMatch(waiting.body, /没有等待回应中的请求/);
  const overview = await pages.overview();
  assert.deepEqual([tile(overview, '已交付条目'), tile(overview, '未决项'), tile(overview, '等待回应中的请求')], ['2', '2', '1']);
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.match(attention, new RegExp(`<a class="ch-row" href="/console/runs/${id(1)}">`));
  assert.match(attention, /共运行 2 次，最近一次已放弃/);
});

test('what a task owes on an earlier run links to the list of its runs, where each figure stands on the run that has it', async () => {
  const pages = hub([
    { items: ['c'], statistics: stat('awaiting'), requests: ['合成待回应事项'] },
    { items: ['a', 'b', 'c'], statistics: stat('completed', 'accepted', 2), requests: ['合成待回应事项'] },
  ]);
  const list = await pages.tasks(), row = rowOf(list.body), runs = `/console/runs?task=${id(0)}`;
  assert.match(row, new RegExp(`^<tr data-row-href="/console/runs/${id(0)}">`), 'the row opens the newest run');
  assert.match(row, /等待提交中/);
  assert.match(row, /<td>3 \/ 3<\/td>/, 'the run that only started takes nothing from the delivered result');
  assert.ok(row.includes(`<a href="${runs}" title="在之前的运行中">`), row);
  assert.match(row, /title="在之前的运行中"><span class="ch-badge[^>]*>(?:<span[^>]*><\/span>)?2 项未决/);
  assert.match(row, /1 项请求等待回应中/, 'the same request on two runs of the task is one');
  assert.doesNotMatch(row, /2 项请求/);
  const overview = await pages.overview();
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.ok(attention.includes(`<a class="ch-row" href="${runs}">`), 'the overview row leads to the runs too');
  assert.deepEqual([tile(overview, '未决项'), tile(overview, '等待回应中的请求')], ['2', '1']);

  // The list of the task's runs, reached by either of them.
  for (const run of [id(0), id(1)]) {
    const page = await pages.tasks('?task=' + run);
    assert.equal(page.status, 200);
    assert.match(page.body, /用例评审 · 各次运行|工作流名称暂不可读 · 各次运行/);
    assert.match(page.body, /共运行 2 次 · 已交付条目 3 \/ 3/);
    const rows = [...rowOf(page.body).matchAll(/<tr data-row-href="\/console\/runs\/(run_\d+)">(.*?)<\/tr>/gs)].map((match) => [match[1], match[2]]);
    assert.deepEqual(rows.map(([run]) => run), [id(0), id(1)], 'newest first');
    assert.match(rows[0][1], /等待提交中/);
    assert.match(rows[0][1], /<td class="num">0<\/td>$/, 'the task counts no item by the run that has not handed in');
    assert.match(rows[1][1], /2 项未决/);
    assert.match(rows[1][1], /1 项请求等待回应中/);
    assert.match(rows[1][1], /<td class="num">3<\/td>$/);
  }
  assert.deepEqual(pages.asked.at(-1), [id(0), id(1)], 'the list reads the requests of every run of the task');
  // A run outside the newest runs has no task here; an id that is none answers as any unknown page.
  const older = await pages.tasks('?task=run_' + 'z'.repeat(26));
  assert.equal(older.status, 200);
  assert.match(older.body, /这次运行不在最近 120 次运行内/);
  assert.equal((await pages.tasks('?task=not-a-run')).status, 404);
});

test('once the re-run hands in, its result stands and the earlier run counts no more', async () => {
  const pages = hub([
    { items: ['a', 'b'], statistics: stat('completed', 'pending') },
    { items: ['a', 'b'], statistics: stat('completed', 'accepted', 2), requests: ['合成待回应事项'] },
  ]);
  const row = rowOf((await pages.tasks()).body);
  assert.match(row, /<td>0 \/ 2<\/td>/);
  assert.match(row, /未完成/);
  assert.doesNotMatch(row, /项未决|项请求/, 'what the earlier result owed is history');
  assert.deepEqual(pages.asked.at(-1), [id(0)]);
});
