// The console by sessions and tasks (decision of 2026-12-16): what one conversation did with the Hub, the tasks it created, how far
// each went, and what stands only on a task's own page. Real loopback Hub, synthetic documents, scripted results.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { openBed, type Bed } from './support/hub.ts';
import { draft, runOf, startReview } from './support/review.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let member: ConsoleClient;
let admin: ConsoleClient;

const text = (html: string): string => html.replace(/<head>[\s\S]*?<\/head>|<script[\s\S]*?<\/script>|<nav class="ch-nav"[\s\S]*?<\/nav>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
/** The rows of the tasks a page lists: where each leads, and what it says. */
const taskRows = (html: string): Array<{ run: string; says: string }> => [...html.matchAll(/<tr data-row-href="\/console\/runs\/(run_\w+)"[^>]*>([\s\S]*?)<\/tr>/g)].map((row) => ({ run: row[1], says: text(row[2]) }));
const sessionRows = (html: string): Array<{ path: string; says: string }> => [...html.matchAll(/<a class="ch-session[^"]*" href="(\/console\/sessions\/[^"]+)">([\s\S]*?)<\/a>/g)].map((row) => ({ path: row[1], says: text(row[2]) }));
const mindMap = (name: string): Buffer => Buffer.from(JSON.stringify({ root: { data: { id: 'root', text: name }, children: [{ data: { id: 'case', text: '合成条目', priority: 2, resource: ['functional'] }, children: [{ data: { id: 'expected', text: 'ready' } }] }] } }));

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, repositoryPacks: ['source-read'], syncTwoName: false });
  await bed.hub.assignPack(bed.reviewer.principal, 'source-read');
  member = await openConsole(bed.hub, bed.reviewer.token);
  admin = await openConsole(bed.hub, bed.hub.admin.token);
});
after(async () => {
  await bed?.close().catch(() => undefined);
  await postgres?.stop().catch(() => undefined);
});

test('a task belongs to the session that created it: redone there it is the same task, redone in another session it is another one that leads back to it', async () => {
  const one = await bed.connect(bed.reviewer, 'synthetic-session-one'), two = await bed.connect(bed.reviewer, 'synthetic-session-two');
  const reference = await one.upload(mindMap('合成会话'), '合成会话.km.json'), input = { product: bed.second.names[0], version: '2.1', inputs: { subject: { reference } } };
  const first = await startReview(one, input), again = await startReview(one, input), elsewhere = await startReview(two, input);
  assert.equal((await one.call('submit_result', draft(again))).out.acceptance, 'accepted');

  const tasks = taskRows((await member.get('/console/runs')).body);
  assert.deepEqual(tasks.map(({ run }) => run), [elsewhere.run, again.run], 'two tasks, the newest first; the first run is a round of the second task');
  assert.match(tasks[0].says, /进行中/);
  assert.match(tasks[1].says, /已交付/);
  // A list says how far a task went; what came of it stands on its own page.
  for (const { says } of tasks) assert.doesNotMatch(says, /通过|未知|没有结果/);

  const page = (await member.get('/console/runs/' + again.run)).body;
  assert.match(text(page), /检查结果/);
  assert.match(page, new RegExp(`href="/console/runs/${first.run}"[^>]*>第 1 次<`));
  assert.doesNotMatch(page, new RegExp(elsewhere.run));
  assert.match((await member.get('/console/runs/' + elsewhere.run)).body, new RegExp(`href="/console/runs/${again.run}"[^>]*>(?:<[^>]+>|\\s)*查看上一次`));

  const sessions = sessionRows((await member.get('/console/sessions')).body);
  assert.equal(sessions.length, 2);
  // The one that called last stands first: the first session handed its result in after the second had started.
  assert.match(sessions[0].says, /合成会话\.km\.json.*1 个任务.*已交付/);
  assert.match(sessions[1].says, /合成会话\.km\.json.*1 个任务.*进行中/);
  for (const { path } of sessions) assert.doesNotMatch(path, /synthetic-session/, 'the id a client gave its session never stands in an address');
  const opened = await member.get(sessions[0].path);
  assert.equal(opened.status, 200);
  assert.deepEqual(taskRows(opened.body).map(({ run }) => run), [again.run]);
  assert.match(text(opened.body), /和 Hub 的其他交互.*上传文件.*合成会话\.km\.json/);
});

test('a client that names no session is told apart by its connection on the console, and its runs record no session', async () => {
  const quiet = await bed.connect(bed.reviewer), reference = await quiet.upload(mindMap('合成无编号'), '合成无编号.km.json');
  const run = await startReview(quiet, { product: bed.second.names[0], version: '2.1', inputs: { subject: { reference } } });
  // A connection is no conversation: the independence of a judgment is told by the sessions clients name, and stays unknown without one.
  const stored = await bed.hub.deps.runs.getRun(bed.reviewer.principal, run.run);
  assert.equal(stored!.run.session, undefined);
  const line = (await bed.hub.records.callLog.query(bed.reviewer.principal, { runId: run.run, tool: 'start_run' })).items[0];
  assert.match(String(line.session), /^mcp:/);
  const row = sessionRows((await member.get('/console/sessions')).body).find(({ says }) => says.includes('合成无编号'));
  assert.ok(row);
  const opened = await member.get(row.path);
  assert.deepEqual(taskRows(opened.body).map((task) => task.run), [run.run]);
  assert.doesNotMatch(text((await member.get('/console/runs/' + run.run)).body), /没有会话记录/);
  assert.equal((await member.get('/console/sessions/' + run.run)).status, 200, 'the task leads to it');
});

test('what a member looked up alone stays his: an administrator sees that there was a task, not what it read', async () => {
  const client = await bed.connect(bed.reviewer, 'synthetic-session-lookup');
  const run = runOf(await client.call('start_run', { pack: 'source-read', inputs: { defect: { external: 'plm:bug:31057' } } }));
  assert.equal((await bed.hub.deps.runs.getRun(bed.reviewer.principal, run.run))!.run.private_member_run, true);
  assert.match(text((await member.get('/console/runs/' + run.run)).body), /31057/);
  assert.equal((await admin.get('/console/runs/' + run.run)).status, 404);
  const listed = taskRows((await admin.get('/console/runs')).body).find((row) => row.run === run.run);
  assert.ok(listed, 'the list says that there was one, whose and when');
  assert.doesNotMatch(listed.says, /31057/);
  const row = sessionRows((await admin.get('/console/sessions')).body).map(({ path }) => path), pages = await Promise.all(row.map((path) => admin.get(path)));
  assert.ok(pages.some((page) => /另有 1 个任务无权查看/.test(text(page.body))));
  for (const page of pages) assert.doesNotMatch(text(page.body), /31057/);
  assert.equal((await admin.get('/console/sessions/' + run.run)).status, 404);
});

test('a session of another member is that member\'s and the administrators\' to see', async () => {
  const other = await openConsole(bed.hub, (await bed.hub.createUser('合成旁观成员')).token);
  assert.deepEqual(sessionRows((await other.get('/console/sessions')).body), []);
  for (const { path } of sessionRows((await member.get('/console/sessions')).body)) assert.equal((await other.get(path)).status, 404, path);
});
