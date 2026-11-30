// An executor's registration on the console's 连接 → 运行环境 pane (the open item of 2026-11-30: the console could neither read out
// an executor's definition nor change a part of it): the input documents and the verification function it is registered with,
// the form that changes only the input documents by `circle-hub executor documents` through the command bridge (decision 122),
// and the download of the stored definition, which is the output of `executor show <executor> --json`. Administrators only; a
// scripted dispatch view and a recording bridge over a temporary PostgreSQL.
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { after, before, describe, test } from 'node:test';
import type { EnvironmentFacts } from '../dispatch/api.ts';
import type { CommandRun } from './command-bridge.ts';
import type { DispatchView, ExecutorView } from './api.ts';
import { testConsoleCredentials, createTestServer, type TestServer, type TestUser } from './testing.ts';

let server: TestServer;
let counter = 0;
const id = (n: number): string => `exe_${String(n).padStart(26, '0')}`;
const state = (): EnvironmentFacts => ({
  executor: 'x', enabled: true, registration: { digest: 'd'.repeat(64), decided_at: '2026-11-01T00:00:00.000Z' }, known: { occupancy: true, latest: true, version: true },
  holding: [], bed_hold: null, latest: null, reported_version: null, missing: [],
});
const environments: ExecutorView[] = [
  { id: id(1), target: '合成运行环境甲', endpoint: 'https://192.0.2.10:8443/mcp', enabled: true, resources: ['synthetic/a'], state: state(), documents: { rules: 'rules-a', profile: 'profile-<b>' }, warrant: 'synthetic-workflow.sheet_verified@1.0.0' },
  { id: id(2), target: '合成运行环境乙', endpoint: 'https://192.0.2.11:8443/mcp', enabled: true, resources: ['synthetic/b'], state: state(), documents: {}, warrant: null },
  { id: id(3), target: '合成运行环境丙', endpoint: 'https://192.0.2.12:8443/mcp', enabled: true, resources: ['synthetic/c'], state: state() },
];
const view: DispatchView = {
  executors: async (by) => {
    if (by.role !== 'admin') throw new Error('只有启用中的管理员能操作执行器和作业');
    return environments;
  },
  jobs: async () => [],
};
/** Every command the console ran through the bridge, with the token it ran with. */
const calls: Array<{ argv: string[]; token: string }> = [];
const DEFINITION = { schema: 'executor@1', id: id(1), target: '合成运行环境甲', credential: '${secret:DEMO_SYNTHETIC}', input_documents: { rules: 'rules-a', profile: 'profile-<b>' } };
let answer = (argv: readonly string[]): CommandRun => (argv[1] === 'show'
  ? { code: 0, stdout: JSON.stringify(DEFINITION, null, 2).split('\n'), stderr: [] }
  : { code: 0, stdout: [`输入槽 rules：由 rules-a 改为 rules-b`, `执行器编号 ${argv[2]}；定义摘要 ${'f'.repeat(64)}；启用 1`], stderr: [] });

before(async () => {
  server = await createTestServer({ bridge: () => ({ run: async (argv, input) => { calls.push({ argv: [...argv], token: input.token }); return answer(argv); } }) });
  server.deps.dispatch = view;
});
after(async () => {
  await server?.close();
});

interface Reply { status: number; headers: Record<string, string | string[] | undefined>; body: string }

const send = (path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: server.port, path, method: options.method ?? 'GET', headers: { host: `127.0.0.1:${server.port}`, ...options.headers }, setHost: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });

const cookie = (reply: Reply, name: string): string => (([] as string[]).concat(reply.headers['set-cookie'] ?? []).find((value) => value.startsWith(`${name}=`)) ?? '').split(';')[0].split('=').slice(1).join('=');

async function signIn(token: string): Promise<string> {
  const page = await send('/console/login');
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.body)![1];
  const reply = await send('/console/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `circle_hub_login=${cookie(page, 'circle_hub_login')}`, origin: `http://127.0.0.1:${server.port}` }, body: new URLSearchParams({ ...testConsoleCredentials(token), csrf }).toString() });
  assert.equal(reply.status, 303, reply.body);
  return `circle_hub_session=${cookie(reply, 'circle_hub_session')}`;
}

async function member(): Promise<TestUser> {
  counter += 1;
  return server.createUser(`环境成员${counter}`);
}

/** The pane of one environment and the session that read it, with the CSRF token of its forms. */
async function pane(executor: string, token = server.admin.token): Promise<{ page: string; session: string; csrf: string }> {
  const session = await signIn(token);
  const page = (await send(`/console/connections?environment=${executor}`, { headers: { cookie: session } })).body;
  return { page, session, csrf: /name="csrf" value="([^"]+)"/.exec(page)?.[1] ?? '' };
}

const post = (session: string, csrf: string, fields: Record<string, string>): Promise<Reply> => send('/console/admin/do/executor-documents', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: session, origin: `http://127.0.0.1:${server.port}` }, body: new URLSearchParams({ csrf, ...fields }).toString() });

describe('an executor\'s registration on the runtime environment pane', () => {
  test('the pane shows the input documents and the verification function the executor is registered with, a form for the documents and the download', async () => {
    const { page } = await pane(id(1));
    assert.match(page, /<dt>输入槽文档<\/dt><dd>/);
    assert.match(page, /<div>profile：<span data-evidence>profile-&lt;b&gt;<\/span><\/div><div>rules：<span data-evidence>rules-a<\/span><\/div>/, 'the slots in order, the names as data and escaped');
    assert.match(page, /<dt>指定的核验函数<\/dt><dd><code[^>]*>synthetic-workflow\.sheet_verified@1\.0\.0<\/code>/);
    // The form changes only the input documents: its lines are the registered ones.
    assert.match(page, /<form method="post" action="\/console\/admin\/do\/executor-documents">/);
    assert.match(page, new RegExp(`<input type="hidden" name="executor" value="${id(1)}">`));
    assert.match(page, /<textarea name="documents" rows="3" autocomplete="off">profile=profile-&lt;b&gt;\nrules=rules-a<\/textarea>/);
    assert.match(page, /<textarea name="remove" rows="2" autocomplete="off"><\/textarea>/);
    assert.match(page, />更新输入槽文档<\/button>/);
    // The download of the stored definition.
    assert.match(page, new RegExp(`<a class="ch-btn ch-btn--secondary" href="/console/connections/definition\\?executor=${id(1)}"[^>]*>下载定义</a>`));
    // Nothing in the pane names a secret, only the definition's own words.
    assert.doesNotMatch(page, /synthetic-secret/);
  });

  test('an executor with no documents and no verification function says so; one the view does not carry them for says 未知', async () => {
    const none = (await pane(id(2))).page;
    assert.match(none, /<dt>输入槽文档<\/dt><dd>没有登记<\/dd>/);
    assert.match(none, /<dt>指定的核验函数<\/dt><dd>没有指定<\/dd>/);
    assert.match(none, /<textarea name="documents" rows="3" autocomplete="off"><\/textarea>/);
    const unknown = (await pane(id(3))).page;
    assert.match(unknown, /<dt>输入槽文档<\/dt><dd><span class="t-unknown">未知<\/span><\/dd>/);
    assert.match(unknown, /<dt>指定的核验函数<\/dt><dd><span class="t-unknown">未知<\/span><\/dd>/);
  });

  test('the form runs `executor documents` through the command bridge as the signed-in administrator, with the slots to set and to drop', async () => {
    const { session, csrf } = await pane(id(1));
    calls.length = 0;
    const done = await post(session, csrf, { executor: id(1), documents: 'rules=rules-b\r\n profile=profile-a \n', remove: 'old_slot\n' });
    assert.equal(done.status, 200, done.body);
    assert.deepEqual(calls.map((call) => call.argv), [['executor', 'documents', id(1), 'rules=rules-b', 'profile=profile-a', '--remove=old_slot']]);
    assert.notEqual(calls[0].token, server.admin.token, 'it runs with the administrator\'s console session, not with a Circle token');
    assert.match(done.body, /输入槽 rules：由 rules-a 改为 rules-b/);
    assert.match(done.body, /已更新执行器的输入槽文档/, 'the notice of a command that finished');
    assert.match(done.body, /href="\/console\/connections\?tab=environments">返回<\/a>/, 'and the way back to the environments');
    assert.doesNotMatch(done.body, /exe_/, 'no internal number in the page');
    // Only a list of slots to drop is a change too.
    calls.length = 0;
    assert.equal((await post(session, csrf, { executor: id(1), documents: '', remove: 'profile' })).status, 200);
    assert.deepEqual(calls.map((call) => call.argv), [['executor', 'documents', id(1), '--remove=profile']]);
  });

  test('the form refuses what is no slot=document line, a line that would be read as an option, and a form with nothing to change, before any command runs', async () => {
    const { session, csrf } = await pane(id(1));
    calls.length = 0;
    for (const fields of [
      { executor: id(1), documents: 'rules', remove: '' },
      { executor: id(1), documents: '=rules-a', remove: '' },
      { executor: id(1), documents: '--remove=rules', remove: '' },
      { executor: id(1), documents: 'rules=rules-a', remove: '--secret' },
      { executor: id(1), documents: '', remove: '' },
      { executor: '', documents: 'rules=rules-a', remove: '' },
      { executor: '-x', documents: 'rules=rules-a', remove: '' },
    ]) {
      const refused = await post(session, csrf, fields);
      assert.equal(refused.status, 400, JSON.stringify(fields));
    }
    assert.deepEqual(calls, []);
    // Without the session's CSRF token, and from a member: nothing runs either.
    assert.equal((await post(session, 'wrong', { executor: id(1), documents: 'rules=rules-a' })).status, 403);
    const asMember = await member();
    const memberSession = await signIn(asMember.token);
    const neutral = await post(memberSession, 'whatever', { executor: id(1), documents: 'rules=rules-a' });
    assert.equal(neutral.status, 404);
    assert.deepEqual(calls, []);
  });
});

describe('the download of an executor\'s stored definition', () => {
  test('is the output of `executor show <executor> --json` run for the signed-in administrator, as a file', async () => {
    const { session } = await pane(id(1));
    calls.length = 0;
    const file = await send(`/console/connections/definition?executor=${id(1)}`, { headers: { cookie: session } });
    assert.equal(file.status, 200, file.body);
    assert.deepEqual(calls.map((call) => call.argv), [['executor', 'show', id(1), '--json']]);
    assert.notEqual(calls[0].token, server.admin.token);
    assert.equal(file.body, JSON.stringify(DEFINITION, null, 2) + '\n');
    assert.deepEqual(JSON.parse(file.body), DEFINITION);
    assert.equal(file.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(file.headers['content-disposition'], `attachment; filename="executor-${id(1)}.json"`);
    assert.equal(file.headers['cache-control'], 'no-store');
    assert.equal(file.headers['x-content-type-options'], 'nosniff');
    assert.match(String(file.headers['content-security-policy']), /default-src 'none'; sandbox/);
    assert.equal(file.headers['content-length'], String(Buffer.byteLength(file.body)));
  });

  test('says what the command said when it gave no file, and runs no command for an address that is no executor', async () => {
    const { session } = await pane(id(1));
    calls.length = 0;
    const previous = answer;
    answer = () => ({ code: 1, stdout: [], stderr: [`错误：未找到：没有执行器 ${id(9)}。`, '处理：先用 circle-hub executor list 核对执行器编号。'] });
    const refused = await send(`/console/connections/definition?executor=${id(9)}`, { headers: { cookie: session } });
    answer = previous;
    assert.equal(refused.status, 409);
    assert.match(refused.body, /未找到：没有执行器/);
    assert.doesNotMatch(refused.body, /exe_/, 'no internal number in the page');
    assert.equal(refused.headers['content-disposition'], undefined);
    assert.equal(calls.length, 1);
    calls.length = 0;
    for (const query of ['', '?executor=', '?executor=--json', '?executor=exe_short', `?executor=${id(1)}%0Ax`]) {
      const wrong = await send(`/console/connections/definition${query}`, { headers: { cookie: session } });
      assert.equal(wrong.status, 400, query);
      assert.equal(wrong.headers['content-disposition'], undefined);
    }
    assert.deepEqual(calls, []);
  });

  test('is for administrators and GET only: a member gets the answer of a page that is not there, and nothing runs', async () => {
    calls.length = 0;
    const asMember = await member();
    const memberSession = await signIn(asMember.token);
    const hidden = await send(`/console/connections/definition?executor=${id(1)}`, { headers: { cookie: memberSession } });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.headers['content-disposition'], undefined);
    const anonymous = await send(`/console/connections/definition?executor=${id(1)}`);
    assert.equal(anonymous.status, 303, 'an address that is not signed in goes to the sign-in');
    const { session, csrf } = await pane(id(1));
    const posted = await send(`/console/connections/definition?executor=${id(1)}`, { method: 'POST', headers: { cookie: session, 'content-type': 'application/x-www-form-urlencoded', origin: `http://127.0.0.1:${server.port}` }, body: new URLSearchParams({ csrf }).toString() });
    assert.equal(posted.status, 405);
    assert.deepEqual(calls, []);
  });
});
