// The administrator's entry to the knowledge bases members built (08-12), over HTTP with the console: a page that lists them (never what is
// in them) and a form that runs `circle-hub knowledge flow-set` through the command bridge; a member sees neither.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import type { FlowSummary } from '../knowledge/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import type { CommandBridge, CommandInput } from './command-bridge.ts';
import { REGISTERED_ACTIONS, buildRegisteredAction } from './console/command-form.ts';
import { testConsoleCredentials, createTestServer, type TestServer } from './testing.ts';

let postgres: TemporaryPostgres;
let server: TestServer;
const ran: { argv: readonly string[]; input: CommandInput }[] = [];
const bridge: CommandBridge = {
  async run(argv, input) {
    ran.push({ argv, input });
    return { code: 0, stdout: [`知识库 ${argv[2]}（维护人 合成成员）现在${argv[3] === 'public' ? '通用' : '只给维护人自己用'}。`], stderr: [] };
  },
};
let maintainer = '';
const summary = (id: string, extra: Partial<FlowSummary> = {}): FlowSummary => ({
  id, title: `合成知识库 ${id}`, maintainer, kind: 'rag', asked_visibility: 'personal', visibility: 'personal', product_scope: null, version_line: null,
  registered_at: '2026-11-28T00:00:00.000Z', decided_by: null, decided_at: null, ...extra,
});
const reads: string[] = [];

before(async () => {
  postgres = await startPostgres();
  server = await createTestServer({ postgres, bridge: () => bridge });
  maintainer = (await server.createUser('合成维护人')).principal.id;
  const rows = [summary('kb-one'), summary('kb-two', { asked_visibility: 'public', kind: 'external_kb' }), summary('kb-three', { visibility: 'public', asked_visibility: 'public', decided_by: server.admin.principal.id, decided_at: '2026-11-28T01:00:00.000Z' })];
  server.deps.knowledge.flows = {
    listAll: async () => { reads.push('listAll'); return rows; },
    get: async () => { reads.push('get'); throw new Error('the page never reads a base'); },
    retrieve: async () => { reads.push('retrieve'); throw new Error('the page never reads a base'); },
  } as unknown as NonNullable<typeof server.deps.knowledge.flows>;
});
after(async () => {
  try { await server?.close(); } finally { await postgres?.stop(); }
});

interface Reply { status: number; body: string; headers: Record<string, string | string[] | undefined> }
const cookie = (r: Reply, name: string): string => ((r.headers['set-cookie'] as string[] | undefined) ?? []).find((row) => row.startsWith(name + '='))?.split(';')[0] ?? '';
const csrf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)?.[1] ?? '';
async function send(path: string, method = 'GET', data?: Record<string, string>, session = ''): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, server.url), { method, headers: { ...(session ? { cookie: session } : {}), ...(data ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), origin: server.url } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (part) => (body += part));
      res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(data ? new URLSearchParams(data).toString() : undefined);
  });
}
async function signIn(token: string): Promise<string> {
  const page = await send('/console/login');
  const reply = await send('/console/login', 'POST', { ...testConsoleCredentials(token), csrf: csrf(page.body) }, cookie(page, 'circle_hub_login'));
  assert.equal(reply.status, 303, reply.body);
  return cookie(reply, 'circle_hub_session');
}

test('the form of the console is the registered command: its arguments are exactly what the command line takes', () => {
  assert.equal(REGISTERED_ACTIONS['knowledge-flow-set'], 'knowledge.flow-set');
  const form = (entries: Record<string, string>) => ({ get: (name: string) => entries[name] ?? '' });
  assert.deepEqual(buildRegisteredAction('knowledge-flow-set', form({ flow: 'kb-one', visibility: 'public' })), { argv: ['knowledge', 'flow-set', 'kb-one', 'public'] });
  assert.deepEqual(buildRegisteredAction('knowledge-flow-set', form({ flow: 'kb-one', visibility: 'personal', reason: '合成：收回' })), { argv: ['knowledge', 'flow-set', 'kb-one', 'personal', '--reason=合成：收回'] });
  for (const wrong of [{ flow: 'kb-one', visibility: 'team' }, { flow: 'KB One', visibility: 'public' }, { flow: '', visibility: 'public' }, { flow: 'kb-one', visibility: '' }]) {
    assert.throws(() => buildRegisteredAction('knowledge-flow-set', form(wrong)), JSON.stringify(wrong));
  }
});

test('the administrator sees which bases members built, who keeps them and who may use them, and nothing of what is inside', async () => {
  const session = await signIn(server.admin.token);
  reads.length = 0;
  const page = await send('/console/knowledge/flows', 'GET', undefined, session);
  assert.equal(page.status, 200);
  for (const text of ['成员建的知识库', '合成知识库 kb-one', '合成知识库 kb-three', '合成维护人', 'RAG 知识库（切片和向量）', '外部知识库', '只给维护人自己用', '通用：大家按各自读产品的权限用', '维护人申请设成通用，等你决定', '这里只看得到有哪些、谁维护、谁能用；知识库里的内容管理员读不到']) assert.ok(page.body.includes(text), text);
  assert.doesNotMatch(page.body.replace(/<[^>]*>/g, ' '), /usr_|knowledge-flow@1|personal|public/, 'no account number and no internal word in what is shown');
  assert.deepEqual(reads, ['listAll'], 'only the list of what exists is read');
  // The form of a base that is personal asks to make it general; the form of a general one asks to take it back.
  const forms = [...page.body.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/g)].map((m) => m[0]).filter((f) => f.includes('action="/console/admin/do/knowledge-flow-set"'));
  assert.equal(forms.length, 3);
  assert.ok(forms[0].includes('name="flow" value="kb-one"') && forms[0].includes('name="visibility" value="public"'));
  assert.ok(forms[2].includes('name="flow" value="kb-three"') && forms[2].includes('name="visibility" value="personal"'));
  assert.match(forms[0], /name="csrf" value="[^"]+"/);
  // The tab is in the knowledge place of the administrator, on the pages that show its tabs.
  const products = await send('/console/knowledge/products', 'GET', undefined, session);
  assert.match(products.body, /<a href="\/console\/knowledge\/flows">成员建的知识库<\/a>/);
});

test('a decision of the administrator runs the command with his own session and shows its answer; the same form of a member runs nothing', async () => {
  const session = await signIn(server.admin.token);
  const page = await send('/console/knowledge/flows', 'GET', undefined, session);
  ran.length = 0;
  const done = await send('/console/admin/do/knowledge-flow-set', 'POST', { csrf: csrf(page.body), flow: 'kb-one', visibility: 'public' }, session);
  assert.equal(done.status, 200, done.body);
  assert.equal(ran.length, 1);
  assert.deepEqual(ran[0].argv, ['knowledge', 'flow-set', 'kb-one', 'public']);
  assert.match(done.body, /知识库 kb-one（维护人 合成成员）现在通用/);
  assert.equal((await send('/console/admin/do/knowledge-flow-set', 'POST', { csrf: 'wrong', flow: 'kb-one', visibility: 'public' }, session)).status, 403, 'a form without the session\'s token runs nothing');
  assert.equal((await send('/console/admin/do/knowledge-flow-set', 'POST', { csrf: csrf(page.body), flow: 'kb-one', visibility: 'team' }, session)).status, 400, 'a wrong value is refused before the command');
  assert.equal(ran.length, 1);

  const member = await server.createUser('合成普通成员');
  const memberSession = await signIn(member.token);
  const own = await send('/console/me', 'GET', undefined, memberSession);
  assert.equal((await send('/console/knowledge/flows', 'GET', undefined, memberSession)).status, 404, 'the page is the administrator\'s; for a member it is as if it were not there');
  assert.ok(!(await send('/console/knowledge/products', 'GET', undefined, memberSession)).body.includes('成员建的知识库'), 'no tab for a member');
  assert.equal((await send('/console/admin/do/knowledge-flow-set', 'POST', { csrf: csrf(own.body), flow: 'kb-one', visibility: 'public' }, memberSession)).status, 404);
  assert.equal(ran.length, 1, 'nothing ran for the member');
});
