import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRecord } from '../../contracts/src/fixtures.ts';
import type { ServerDeps } from './api.ts';
import { overviewPage } from './console/overview.ts';
import { runsPage } from './console/runs-pages.ts';
import type { PageContext } from './console/context.ts';

const NOW = new Date('2026-11-04T08:00:00.000Z');
const RECENT = 12;

/**
 * Overview over RECENT listed runs, with `others` requests of runs the page does not list; counts every request it is given.
 * Each run has items of its own, so each is a task; with `rounds` they all run the same items and are the rounds of one task.
 */
async function overview(others: number, admin = false, only?: number, rounds = false): Promise<{ body: string; read: number; queries: unknown[]; calls: (string | undefined)[] }> {
  const items = Array.from({ length: RECENT }, (_, n) => ({ ...runRecord, run: `run_${String(n).padStart(26, '0')}`, items: rounds ? runRecord.items : runRecord.items.map((item) => ({ ...item, id: `${item.id}-${n}` })), started_at: new Date(NOW.getTime() - n * 60_000).toISOString() }));
  const request = (run: string, n: number, answered: string | null) => ({ record: String(n).padStart(64, '0'), run, kind: 'clarification', audience: runRecord.runner, due: '2026-11-05T00:00:00.000Z', missing: '合成待回应事项', next_action: '合成后续处理', source: 'e'.repeat(64), code: 'awaiting_step', answered_by: answered });
  // `only`: the one listed run that has requests; otherwise every listed run has a waiting and an answered one.
  const listed = items.flatMap((run, n) => (only === undefined || n === only ? [request(run.run, 2 * n, null), request(run.run, 2 * n + 1, 'a'.repeat(64))] : []));
  const unrelated = Array.from({ length: others }, (_, n) => request('run_' + 'z'.repeat(26), 1000 + n, null));
  const queries: unknown[] = [], calls: (string | undefined)[] = [];
  let read = 0;
  const deps = {
    now: () => NOW,
    config: { dataDir: '/nonexistent/synthetic' },
    knowledge: { builds: async () => [] },
    packs: { list: async () => [] },
    resources: { list: async () => [{ id: 'res_synthetic', name: '合成业务系统', enabled: true }] },
    records: { callLog: { query: async () => ({ items: [], next: null }) }, store: {} },
    runs: {
      listRuns: async (_by: unknown, query: unknown) => { queries.push(query); return { items, next: null }; },
      getRun: async () => null,
      listRequests: async (_by: unknown, run?: string) => {
        calls.push(run);
        const rows = run === undefined ? [...listed, ...unrelated] : listed.filter((row) => row.run === run);
        read += rows.length;
        return rows;
      },
    },
  };
  const ctx: PageContext = { deps: deps as unknown as ServerDeps, principal: { id: runRecord.runner, name: '合成用户', role: admin ? 'admin' : 'user' }, admin, url: new URL('/console/overview', 'http://127.0.0.1'), userName: async () => '合成用户', chrome: (title) => ({ title, user: { name: '合成用户', role: '用户', admin: false }, csrf: null }) } as PageContext;
  return { body: String((await overviewPage(ctx)).body), read, queries, calls };
}

test('a business system row keeps its read line under its name: a column of its own squeezed the name to a character per line', async () => {
  const { body } = await overview(0, true);
  const row = /<li class="ch-row">(?:(?!<\/li>).)*?href="\/console\/connections#systems".*?<\/li>/s.exec(body)?.[0] ?? '';
  assert.match(row, /<div class="ch-row-body"><a class="ch-row-title" href="\/console\/connections#systems">合成业务系统<\/a><div class="ch-row-meta"><span>启用<\/span><span>[^<]+<\/span><\/div><\/div><\/li>$/s, row);
});

test('the overview reads the requests of the runs it lists, however many requests other runs hold', async () => {
  const small = await overview(0);
  const large = await overview(5000);
  assert.equal(large.read, small.read, 'requests of other runs add no read');
  assert.equal(large.read, 2 * RECENT);
  assert.deepEqual(large.calls.toSorted(), Array.from({ length: RECENT }, (_, n) => `run_${String(n).padStart(26, '0')}`), 'one read per listed run, and none of every request');
  assert.ok(large.queries.every((query) => (query as { requests?: boolean }).requests === false), 'the run listing is not asked for the request fields it would read in full');
  assert.equal(large.body, small.body, 'the page is the same');
  assert.match(large.body, new RegExp(`等待回应中的请求[\\s\\S]*?共 ${RECENT} 条，内容相同的合并计`), 'unanswered requests of the listed runs are still counted, the same request once');
});

test('runs of one member and one workflow on the same items are one task: its figures are those of its newest run, and a request waiting on any run read is asked for and counted', async () => {
  const { body, read, calls } = await overview(5000, false, undefined, true);
  // A request waits until the engine closes it, whichever run handed in since: each run read is asked for what waits on it, and no other.
  assert.deepEqual(calls.toSorted(), Array.from({ length: RECENT }, (_, n) => `run_${String(n).padStart(26, '0')}`), 'one read per run read');
  assert.equal(read, 2 * RECENT);
  const list = body.slice(body.indexOf('data-overview-tasks'), body.indexOf('data-overview-side'));
  assert.deepEqual([...list.matchAll(/href="\/console\/runs\?task=(run_\d+)"/g)].map((match) => match[1]), ['run_' + '0'.repeat(26)], 'one row, leading to the runs of the task, where each request stands on the run it waits on');
  assert.match(list, new RegExp(`共运行 ${RECENT} 次`));
  assert.match(list, /1 项，共 12 条请求等待回应中/, 'the same request on twelve runs is one kind of request, and twelve requests to answer');
  const tiles = body.slice(body.indexOf('data-overview-kpis'), body.indexOf('data-overview-tasks'));
  assert.match(tiles, new RegExp(`任务[\\s\\S]*?<span class="ch-stat-value">1<span class="ch-stat-unit"> 个</span></span><span class="ch-stat-note">最近 7 天共运行 ${RECENT} 次`));
  assert.match(tiles, new RegExp(`等待回应中的请求[\\s\\S]*?共 ${RECENT} 条，内容相同的合并计`), 'the twelve requests are merged into one, and the tile says so');
});

test('the attention list puts the task that waits for someone first and says what it waits for', async () => {
  const { body } = await overview(0, false, 7);
  const id = (n: number) => `run_${String(n).padStart(26, '0')}`;
  const list = body.slice(body.indexOf('data-overview-tasks'), body.indexOf('data-overview-side'));
  const order = [...list.matchAll(/href="\/console\/runs\/(run_\d+)"/g)].map((match) => match[1]);
  // Eight rows: the run with a waiting request, then the newest of the others in their order.
  assert.deepEqual(order, [id(7), ...[0, 1, 2, 3, 4, 5, 6].map(id)]);
  const first = list.slice(list.indexOf(id(7)), list.indexOf(id(0)));
  assert.match(first, /1 项请求等待回应中/, 'the row says how many requests wait');
  assert.doesNotMatch(list.slice(list.indexOf(id(0))), /项请求等待回应中/, 'and only that row does');
  assert.match(body, /等待回应中的请求[\s\S]*?<span class="ch-stat-value">1<span class="ch-stat-unit"> 项<\/span>/, 'the figure counts the one thing asked');
});

test('overview and runs pages use batch statistics, waiting-request batching, hasRoot, and latestAtByRun when provided', async () => {
  const items = Array.from({ length: RECENT }, (_, n) => ({ ...runRecord, run: `run_${String(n).padStart(26, '0')}`, started_at: new Date(NOW.getTime() - n * 60_000).toISOString() }));
  let batchStatsCalls = 0, batchWaitCalls = 0, latestCalls = 0, hasRootCalls = 0, buildCalls = 0, perRunCalls = 0;
  const stats = items.map((_, i) => ({ phase: i === 0 ? 'awaiting' as const : 'completed' as const, ...(i === 0 ? {} : { disposition: 'accepted' as const }), summary: { verdict: i === 0 ? 'none' as const : 'pass' as const, counts: { none: 0, pass: i === 0 ? 0 : 1, inconc: 0, fail: 0, error: 0 }, confirmed: i !== 0, unconfirmed_judgments: 0 }, pending: i === 0 ? 1 : 0, checks: [], blockers: [] }));
  const baseCtx = {
    deps: {
      now: () => NOW,
      config: { dataDir: '/nonexistent/synthetic' },
      products: { products: async () => [{ product: { id: 'p-1', title: '合成产品', names: ['p-1'] }, lines: [{ line: '1.0', build: 'b-1', root: 'r'.repeat(64) }] }], readableProducts: async () => new Set(['p-1']) },
      knowledge: { hasRoot: async () => { hasRootCalls++; return true; }, builds: async () => { buildCalls++; return []; } },
      packs: { list: async () => [] },
      resources: { list: async () => [] },
      records: { callLog: { query: async () => { perRunCalls++; return { items: [], next: null }; }, latestAtByRun: async () => { latestCalls++; return new Map([[items[0].run, NOW.toISOString()]]); } }, store: {} },
      runs: {
        listRuns: async () => ({ items, next: null }),
        getRun: async () => { perRunCalls++; return null; },
        getRunStatistics: async () => { perRunCalls++; return null; },
        getRunStatisticsBatch: async (_by: unknown, runs: readonly string[]) => {
          batchStatsCalls++;
          return new Map(runs.map((id, i) => [id, stats[i]]));
        },
        listRequests: async () => { perRunCalls++; return []; },
        listWaitingRequestsForRuns: async () => { batchWaitCalls++; return []; },
      },
    } as unknown as ServerDeps,
    principal: { id: runRecord.runner, name: '合成用户', role: 'user' },
    admin: false,
    url: new URL('/console/overview', 'http://127.0.0.1'),
    userName: async () => '合成用户',
    chrome: (title: string) => ({ title, user: { name: '合成用户', role: '成员', admin: false }, csrf: null }),
  } as PageContext;
  assert.equal((await overviewPage(baseCtx)).status, 200);
  // The list of tasks and the list of every run read the same way; only the list of runs says when an unsubmitted run was last active.
  assert.equal((await runsPage({ ...baseCtx, url: new URL('/console/runs', 'http://127.0.0.1') })).status, 200);
  assert.deepEqual([batchStatsCalls, batchWaitCalls, latestCalls, hasRootCalls, buildCalls, perRunCalls], [2, 2, 0, 1, 0, 0]);
  assert.equal((await runsPage({ ...baseCtx, url: new URL('/console/runs?view=runs', 'http://127.0.0.1') })).status, 200);
  assert.deepEqual([batchStatsCalls, batchWaitCalls, latestCalls, hasRootCalls, buildCalls, perRunCalls], [3, 3, 1, 1, 0, 0]);
});
