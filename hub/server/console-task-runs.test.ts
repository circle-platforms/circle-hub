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
interface Round { items: string[]; /** Null when the reader may not read the run: the batch has no entry for it. */ statistics: RunStatistics | null; /** Another member's private run as a listing shows it to an administrator: the header row only, nothing of its content. */ private?: true; /** Hours before NOW the run started; by default its place in the list. */ hoursAgo?: number; requests?: string[]; /** Requests the engine closed (answered), which a listing of the waiting ones leaves out. */ closed?: string[]; /** The index of the round this one names as its predecessor. */ predecessor?: number }

/** The runs of one member with one workflow on one subject, the first the newest, and the pages a reader opens on them. */
function hub(rounds: readonly Round[], options: { next?: string | null; admin?: boolean } = {}) {
  const runs = rounds.map((round, n) => ({ ...runRecord, run: id(n), started_at: new Date(NOW.getTime() - (round.hoursAgo ?? n) * 3_600_000).toISOString(), items: round.items.map((item) => ({ ...runRecord.items[0], id: item })), ...(round.predecessor === undefined ? {} : { predecessor: id(round.predecessor) }), ...(round.private ? { private_member_run: true, sources: [], parameters: {}, requirements: [], target_basis: [] } : {}) }));
  const request = (n: number, at: number, missing: string, answered_by: string | null) => ({ record: `${n}${at}`.padStart(64, '0'), run: id(n), kind: 'clarification', audience: runRecord.runner, due: '2026-11-05T00:00:00.000Z', missing, next_action: '合成后续处理', source: 'e'.repeat(64), code: 'awaiting_step', answered_by });
  const requests = rounds.flatMap((round, n) => [...(round.requests ?? []).map((missing, at) => request(n, at, missing, null)), ...(round.closed ?? []).map((missing, at) => request(n, 10 + at, missing, 'c'.repeat(64)))]);
  const asked: string[][] = [];
  const deps = {
    now: () => NOW,
    config: { dataDir: '/nonexistent/synthetic' },
    knowledge: { builds: async () => [] },
    packs: { list: async () => [] },
    resources: { list: async () => [] },
    records: { callLog: { query: async () => ({ items: [], next: null }) }, store: {} },
    runs: {
      listRuns: async () => ({ items: runs, next: options.next ?? null }),
      getRun: async () => null,
      getRunStatisticsBatch: async (_by: unknown, wanted: readonly string[]) => new Map(wanted.flatMap((run) => { const statistics = rounds[runs.findIndex((row) => row.run === run)].statistics; return statistics === null ? [] : [[run, statistics] as const]; })),
      listWaitingRequestsForRuns: async (_by: unknown, wanted: readonly string[]) => { asked.push([...wanted]); return requests.filter((row) => wanted.includes(row.run) && row.answered_by === null); },
    },
  };
  const ctx = (path: string): PageContext => ({ deps: deps as unknown as ServerDeps, principal: options.admin ? { id: 'usr_' + 'a'.repeat(26), name: '合成管理员', role: 'admin' } : { id: runRecord.runner, name: '合成用户', role: 'user' }, admin: options.admin ?? false, url: new URL(path, 'http://127.0.0.1'), userName: async () => '合成用户', chrome: (title: string, extra?: object) => ({ title, ...extra, user: { name: '合成用户', role: '成员', admin: false }, csrf: null }) }) as PageContext;
  return {
    asked,
    tasks: async (query = '') => { const reply = await runsPage(ctx('/console/runs' + query)); return { status: reply.status, body: String(reply.body) }; },
    overview: async (query = '') => String((await overviewPage(ctx('/console/overview' + query))).body),
  };
}
const rowOf = (body: string): string => /<tbody>(.*?)<\/tbody>/s.exec(body)?.[1] ?? '';
const tile = (body: string, name: string): string => new RegExp(name + '[\\s\\S]*?<span class="ch-stat-value">([^<]*?) ?<').exec(body.slice(body.indexOf('data-overview-kpis')))?.[1] ?? '';

test('a re-run that was abandoned leaves the delivered result, its undecided requirements and its waiting requests in the figures', async () => {
  const pages = hub([
    { items: ['a', 'b'], statistics: stat('abandoned') },
    { items: ['a', 'b'], statistics: stat('completed', 'accepted', 2), requests: ['合成待回应事项', '合成待回应事项'] },
  ]);
  const list = await pages.tasks(), row = rowOf(list.body);
  assert.match(list.body, /1 个任务，共运行 2 次/);
  assert.match(row, new RegExp(`^<tr data-row-href="/console/runs/${id(1)}">`), 'the row opens the run that was not abandoned');
  assert.match(row, /已交付/);
  assert.doesNotMatch(row, /<span class="ch-badge[^>]*>(?:<svg[^>]*>[\s\S]*?<\/svg>)?已放弃/, 'the abandoned run is not what the task speaks by');
  assert.match(row, /<td>2 \/ 2<\/td>/);
  assert.match(row, /2 项未决/);
  assert.match(row, /1 项，共 2 条请求等待回应中/, 'two requests that ask the same are one kind, and two requests to answer');
  assert.match(row, new RegExp(`<a href="/console/runs\\?task=${id(1)}">共运行 2 次</a>，最近一次已放弃`));
  assert.doesNotMatch(row, /在之前的运行中/, 'everything the task owes is on the run its row opens');
  // The requests tab still lists what waits, and the overview counts the same.
  const waiting = await pages.tasks('?view=requests');
  assert.match(waiting.body, /合成待回应事项/);
  assert.doesNotMatch(waiting.body, /没有等待回应中的请求/);
  const overview = await pages.overview();
  assert.deepEqual([tile(overview, '已交付条目'), tile(overview, '未决项'), tile(overview, '等待回应中的请求')], ['2', '2', '1']);
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.match(attention, new RegExp(`<a class="ch-row-title" href="/console/runs/${id(1)}">`));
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
  assert.match(row, /title="在之前的运行中"><span class="ch-badge[^>]*>(?:<svg[^>]*>[\s\S]*?<\/svg>)?2 项未决/);
  assert.match(row, /1 项，共 2 条请求等待回应中/, 'the same request on two runs of the task is one kind, and two requests to answer');
  assert.doesNotMatch(row, /2 项请求/);
  const overview = await pages.overview();
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.ok(attention.includes(`<a class="ch-row-title" href="${runs}">`), 'the overview row leads to the runs too');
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
    assert.match(rows[0][1], /<td class="is-num">0<\/td>$/, 'the task counts no item by the run that has not handed in');
    assert.match(rows[1][1], /2 项未决/);
    assert.match(rows[1][1], /1 项请求等待回应中/);
    assert.match(rows[1][1], /<td class="is-num">3<\/td>$/);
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
  assert.doesNotMatch(row, /项未决/, 'the undecided requirements of the earlier result are history');
  // A request the first run issued waits until the engine closes it: the second result does not.
  assert.match(row, /1 项请求等待回应中/);
  assert.deepEqual(pages.asked.at(-1), [id(0), id(1)]);
});

test('a request still waiting on an earlier run stays on the task after a later run that names no predecessor hands in over the same items', async () => {
  const pages = hub([
    { items: ['a', 'b'], statistics: stat('completed', 'accepted') },
    { items: ['a', 'b'], statistics: stat('completed', 'accepted', 2), requests: ['合成待回应事项'] },
  ]);
  const list = await pages.tasks(), row = rowOf(list.body), runs = `/console/runs?task=${id(0)}`;
  assert.match(list.body, /1 个任务，共运行 2 次/);
  assert.match(row, /<td>2 \/ 2<\/td>/, 'the items count by the second run, which handed in');
  assert.doesNotMatch(row, /项未决/, 'the undecided requirements of the first run are history: the second result stands for its items');
  assert.match(row, /1 项请求等待回应中/, 'the engine does not close what the first run asked, and the second run does not name it');
  assert.ok(row.includes(`<a href="${runs}" title="在之前的运行中">`), 'the figure leads to the runs of the task, where the request stands on the run it waits on');
  assert.deepEqual(pages.asked.at(-1), [id(0), id(1)], 'the requests of every run read are asked for, not only of those that count the items');

  // The tab of requests lists it, linked to the run it waits on.
  const waiting = await pages.tasks('?view=requests');
  assert.match(waiting.body, /合成待回应事项/);
  assert.doesNotMatch(waiting.body, /没有等待回应中的请求/);
  assert.match(waiting.body, new RegExp(`<a href="/console/runs/${id(1)}" aria-describedby="request-kind-0">查看任务</a>`));

  // The overview counts it and its row leads to the runs of the task.
  const overview = await pages.overview();
  assert.deepEqual([tile(overview, '已交付条目'), tile(overview, '未决项'), tile(overview, '等待回应中的请求')], ['2', '0', '1']);
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.ok(attention.includes(`<a class="ch-row-title" href="${runs}">`), 'the row of a task that waits for someone is the first and leads to the runs');
  assert.match(attention, /1 项请求等待回应中/);

  // The runs of the task say which run each request waits on.
  const page = await pages.tasks('?task=' + id(0));
  const rows = [...rowOf(page.body).matchAll(/<tr data-row-href="\/console\/runs\/(run_\d+)">(.*?)<\/tr>/gs)].map((match) => [match[1], match[2]]);
  assert.deepEqual(rows.map(([run]) => run), [id(0), id(1)]);
  assert.doesNotMatch(rows[0][1], /项请求/);
  assert.match(rows[1][1], /1 项请求等待回应中/);
});

test('what the engine closed when a run names the earlier one as its predecessor leaves the task, and what it leaves open stays', async () => {
  // The engine answers a continuation request (a disposition to run again) with the revision that names the run; its other
  // requests wait on, and keep the run open (hub/runs/engine/README.md, requests.test.ts).
  const pages = hub([
    { items: ['a'], statistics: stat('completed', 'accepted'), predecessor: 1 },
    { items: ['a'], statistics: stat('completed', 'accepted', 1), requests: ['合成仍待回应事项'], closed: ['合成已由续跑回应事项'] },
  ]);
  const waiting = await pages.tasks('?view=requests');
  assert.match(waiting.body, /合成仍待回应事项/, 'a request on the run the revision names, which the engine did not close');
  assert.doesNotMatch(waiting.body, /合成已由续跑回应事项/, 'one the engine closed is no longer waiting');
  assert.match(rowOf((await pages.tasks()).body), /1 项请求等待回应中/);
  assert.equal(tile(await pages.overview(), '等待回应中的请求'), '1');
  // With nothing left open the task owes nothing.
  const quiet = hub([{ items: ['a'], statistics: stat('completed', 'accepted'), predecessor: 1 }, { items: ['a'], statistics: stat('completed', 'accepted'), closed: ['合成已由续跑回应事项'] }]);
  assert.doesNotMatch(rowOf((await quiet.tasks()).body), /项请求/);
  assert.match((await quiet.tasks('?view=requests')).body, /没有等待回应中的请求/);
  assert.equal(tile(await quiet.overview(), '等待回应中的请求'), '0');
});

test('a kind of request that waits on several runs of a task links each of them, the first few by name', async () => {
  const two = hub([
    { items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] },
    { items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] },
  ]);
  const waiting = (await two.tasks('?view=requests')).body;
  assert.match(waiting, /2 个任务/);
  for (const [at, run] of [id(0), id(1)].entries()) assert.ok(waiting.includes(`<a href="/console/runs/${run}" aria-describedby="request-kind-0">第 ${at + 1} 个</a>`), run);
  // Many runs: the first few are named and the rest counted.
  const many = hub(Array.from({ length: 5 }, () => ({ items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] })));
  const crowded = (await many.tasks('?view=requests')).body;
  assert.match(crowded, /5 个任务：.*第 3 个<\/a> 等/);
  assert.doesNotMatch(crowded, /第 4 个/);
  // One run keeps its one link.
  const one = hub([{ items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] }]);
  assert.ok((await one.tasks('?view=requests')).body.includes(`<a href="/console/runs/${id(0)}" aria-describedby="request-kind-0">查看任务</a>`));
});

test('the figure of waiting requests says how many kinds and how many requests when some were merged, on the tile, the tab and the rows alike', async () => {
  // One task run three times, each run issued the same request: one kind, three requests.
  const merged = hub([0, 1, 2].map(() => ({ items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] })));
  const row = rowOf((await merged.tasks()).body);
  assert.match(row, /1 项，共 3 条请求等待回应中/, 'the task owes three requests of one kind');
  assert.match((await merged.tasks()).body, /等待回应中的请求 <span class="ch-page-tabs-count">1 项，共 3 条<\/span>/, 'the tab says both');
  assert.match((await merged.tasks('?view=requests')).body, /等待回应中的请求 <span class="ch-page-tabs-count">1 项，共 3 条<\/span>/, 'and so does the tab when it is the one shown');
  const overview = await merged.overview();
  assert.equal(tile(overview, '等待回应中的请求'), '1');
  assert.match(overview, /等待回应中的请求[\s\S]*?共 3 条，内容相同的合并计/, 'the tile says both');
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  assert.match(attention, /1 项，共 3 条请求等待回应中/, 'and the row of the task that needs attention');
  // The same request on the runs of ten tasks, one of each: one kind, ten requests, one on each task.
  const ten = hub(Array.from({ length: 10 }, (_, n) => ({ items: [`item-${n}`], statistics: stat('completed', 'accepted'), requests: ['合成待回应事项'] })));
  const list = (await ten.tasks()).body;
  assert.match(list, /10 个任务/);
  assert.match(list, /等待回应中的请求 <span class="ch-page-tabs-count">1 项，共 10 条<\/span>/, 'a figure of one would hide ten people who have to act');
  assert.equal((list.match(/1 项请求等待回应中/g) ?? []).length, 10, 'each task owes one request');
  assert.doesNotMatch(list, /共 10 条请求等待回应中/);
  assert.match(await ten.overview(), /等待回应中的请求[\s\S]*?共 10 条，内容相同的合并计/);
  // Nothing merged: the figure is the one number it was.
  const plain = hub([{ items: ['a'], statistics: stat('completed', 'accepted'), requests: ['合成甲', '合成乙'] }]);
  const page = (await plain.tasks()).body;
  assert.match(page, /等待回应中的请求 <span class="ch-page-tabs-count">2<\/span>/);
  assert.match(page, /2 项请求等待回应中/);
  assert.doesNotMatch(page, /共 \d+ 条/);
  // The runs of one task say it for each run.
  const runs = (await merged.tasks('?task=' + id(0))).body;
  assert.equal((runs.match(/1 项请求等待回应中/g) ?? []).length, 3);
});

test('a page that read only the newest runs says on every row that its task may reach beyond them, and the page of a task that aged out leads to the run itself', async () => {
  // The run that delivered lies outside what was read; the newer run, still awaiting, is inside.
  const cut = hub([{ items: ['a', 'b'], statistics: stat('awaiting') }], { next: 'older-runs' });
  const list = await cut.tasks(), row = rowOf(list.body);
  assert.match(row, /等待提交中/);
  assert.match(row, /<td>0 \/ 2<\/td>/, 'what was read has no result for these items');
  assert.match(row, /至少运行 1 次，更早的运行未读取/, 'so the row says that the figures are those of what was read');
  assert.match(list.body, /只归并最近 120 次运行/);
  const waiting = await cut.tasks('?view=requests');
  assert.match(waiting.body, /更早的运行下发的请求/, 'the tab of requests says it lists the requests of the runs read');
  // A page that read every run says nothing of the kind.
  const whole = hub([{ items: ['a', 'b'], statistics: stat('awaiting') }]);
  assert.doesNotMatch(rowOf((await whole.tasks()).body), /更早的运行未读取|至少运行/);
  assert.doesNotMatch((await whole.tasks('?view=requests')).body, /更早的运行下发的请求/);
  // The task of a row, opened from its link, says it too.
  const runs = (await cut.tasks('?task=' + id(0))).body;
  assert.match(runs, /至少运行 1 次，更早的运行未读取/);

  // The page of the runs of a task whose run is outside what was read leads to that run's own page instead of ending there.
  const gone = id(99), page = await cut.tasks('?task=' + gone);
  assert.equal(page.status, 200);
  assert.match(page.body, /这次运行不在最近 120 次运行内/);
  assert.ok(page.body.includes(`<a class="ch-btn ch-btn--primary" href="/console/runs/${gone}">打开这次运行</a>`), 'a link to the run');
  assert.ok(!page.body.replace(`/console/runs/${gone}`, '').includes(gone), 'the run is named by the link only');
});

test('the overview says on its rows that the task may reach beyond the days it reads, and only then', async () => {
  // The run that delivered started ten days ago, outside the seven days; the newer run, still awaiting, is inside.
  const pages = hub([{ items: ['a', 'b'], statistics: stat('awaiting') }, { items: ['a', 'b'], statistics: stat('completed', 'accepted'), hoursAgo: 240 }]);
  const week = await pages.overview();
  const rows = (body: string) => body.slice(body.indexOf('data-overview-tasks'), body.indexOf('data-overview-side'));
  assert.match(rows(week), /等待提交中/);
  assert.match(rows(week), /至少运行 1 次，更早的运行未读取/);
  assert.match(week, /最近 7 天共运行 1 次/);
  // Thirty days hold both runs: one task of two runs, read whole.
  const month = await pages.overview('?days=30');
  assert.match(rows(month), /共运行 2 次/);
  assert.doesNotMatch(rows(month), /更早的运行未读取|至少运行/);
  assert.match(rows(month), /2 \/ 2 个条目已交付/);
  // Nothing older than the window: nothing to say.
  const quiet = hub([{ items: ['a'], statistics: stat('awaiting') }]);
  assert.doesNotMatch(rows(await quiet.overview()), /更早的运行未读取|至少运行/);
});

test('an administrator looking at another member\'s private run meets only its header row: it joins no task, and no item, undecided requirement or request of it is counted, named or linked', async () => {
  // As the engine lists it for him (hub/runs/engine/private-member-run.test.ts): who, which workflow, when; no items, no sources, no parameters, no result he may read.
  const pages = hub([
    { items: [], statistics: null, private: true, hoursAgo: 0 },
    { items: [], statistics: null, private: true, hoursAgo: 1 },
    { items: ['a', 'b'], statistics: stat('completed', 'accepted', 1), requests: ['合成待回应事项'], hoursAgo: 2 },
  ], { admin: true });
  const [privateNow, privateBefore, visible] = [id(0), id(1), id(2)];

  // The tasks: the two header rows are two tasks of their own, apart from each other and from the member's visible run of the same workflow.
  const list = await pages.tasks(), rows = [...rowOf(list.body).matchAll(/<tr data-row-href="\/console\/runs\/(run_\d+)">(.*?)<\/tr>/gs)].map((match) => [match[1], match[2]]);
  assert.match(list.body, /3 个任务，共运行 3 次/);
  assert.deepEqual(rows.map(([run]) => run), [privateNow, privateBefore, visible], 'one row each, as the list of every run has them, each leading to the run as its own page answers him');
  for (const [, cells] of rows.slice(0, 2)) {
    assert.match(cells, /结果暂不可用/, 'a result he may not read is no result');
    assert.doesNotMatch(cells, /<td>\d+ \/ \d+<\/td>/, 'no item is counted or shown');
    assert.doesNotMatch(cells, /项未决|项请求|共运行|已交付/, 'nothing owed, nothing delivered, no other run of it');
    assert.equal([...cells.matchAll(/href="([^"]+)"/g)].map((match) => match[1]).filter((target) => !target.startsWith('/console/runs/run_')).length, 0, 'the only links are to the run itself');
  }
  assert.match(rows[2][1], /<td>2 \/ 2<\/td>/, 'the visible run keeps its two items, whatever the header rows hold');
  assert.match(rows[2][1], /1 项未决/);
  assert.match(rows[2][1], /1 项请求等待回应中/);

  // The overview counts the header rows as tasks and runs, as the list does, and nothing else of them.
  const overview = await pages.overview();
  assert.deepEqual([tile(overview, '任务'), tile(overview, '已交付条目'), tile(overview, '未决项'), tile(overview, '等待回应中的请求')], ['3', '2', '1', '1']);
  assert.match(overview, /最近 7 天共运行 3 次/);
  assert.match(overview, /<span class="ch-stat-value">2 <span class="ch-stat-unit">\/ 2<\/span>/, 'two items in all: those of the run he may read');
  const attention = overview.slice(overview.indexOf('data-overview-tasks'), overview.indexOf('data-overview-side'));
  for (const run of [privateNow, privateBefore]) {
    const row = new RegExp(`<a class="ch-row-title" href="/console/runs/${run}">(.*?)</li>`, 's').exec(attention)?.[1] ?? '';
    assert.match(row, /结果暂不可用/, run);
    assert.doesNotMatch(row, /项未决|项请求|条目已交付|共运行/, run);
  }

  // Asked for the runs of a header row, the page lists that run alone, with nothing counted by it.
  for (const run of [privateNow, privateBefore]) {
    const page = await pages.tasks('?task=' + run);
    assert.equal(page.status, 200);
    assert.match(page.body, /共运行 1 次/);
    assert.doesNotMatch(page.body, /已交付条目|项请求|项未决/);
    const only = [...rowOf(page.body).matchAll(/<tr data-row-href="\/console\/runs\/(run_\d+)">(.*?)<\/tr>/gs)].map((match) => [match[1], match[2]]);
    assert.deepEqual(only.map(([found]) => found), [run], 'it is not the task of any other run');
    assert.match(only[0][1], /<td class="is-num">0<\/td><td>.*<\/td><td class="is-num">0<\/td>$/s, 'no item of its own, and none counted by it');
  }
  assert.deepEqual(pages.asked.at(-1), [privateBefore], 'only the run asked for is asked for its requests');
});
