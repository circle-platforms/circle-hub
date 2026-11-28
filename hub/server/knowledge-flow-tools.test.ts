// What the tools say of a member's knowledge bases and of the version a run locked (step 08, step 15): the base the Hub built when it
// accepted a run, the manual a version lacks and the choice that leaves, the sources he set for it, and a search by words that
// reaches his bases. Over the real server with the fakes of the ports; the packages behind the two ports are tested in their own.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ManualState } from '../ports.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { ROOT_1 } from './fakes.ts';
import { createTestServer, type TestMcpClient, type TestServer } from './testing.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const b64 = (text: string): string => Buffer.from(text).toString('base64');
const textOf = (result: { content: { text?: string }[] }): string => result.content[0]?.text ?? '';

async function member(server: TestServer, name: string): Promise<{ id: string; client: TestMcpClient }> {
  const user = await server.createUser(name);
  await server.assign(user.principal, 'review');
  const client = await server.client(user.token);
  return { id: user.principal.id, client };
}

async function started(client: TestMcpClient) {
  const reference = String((await client.call('upload_file', { file_path: b64('{"items":[]}') })).structuredContent.reference);
  return client.call('start_run', { pack: 'review', inputs: { subject: { reference } } });
}

const ABSENT: ManualState = {
  state: 'absent',
  build: 'Rel_ACME_10_6_2_1',
  line: '10.6.2',
  asked: [{ external: 'manual:cli:10.6.2', label: '文档服务器', outcome: 'absent' }, { external: 'manual:app:10.6.2', label: '文档服务器', outcome: 'absent' }],
};

test('a run the Hub accepted by building a knowledge base is answered with what it built, not with a verdict on cases', async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());
  const maker = await member(server, 'maker');
  t.after(() => maker.client.close());
  server.fakes.runs.notices = ['知识库「合成知识库」（标识 kb-one）已建好：来源是纯文本文档，维护人是你。', '现在只有你自己读得到、问得到；设成通用要由管理员决定。'];
  const answer = await started(maker.client);
  assert.equal(answer.isError, false);
  assert.equal(textOf(answer), server.fakes.runs.notices.join('\n'), 'the answer says what was built and nothing of the items');
  assert.doesNotMatch(textOf(answer), /状态未知|原始用例/);
  assert.ok(answer.structuredContent.run, 'the run itself is still answered');
});

test('a run on a version without its manual says so, names the version and gives the two ways on; the sources he set are said once he has them', async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());
  const a = await member(server, 'member-a');
  const b = await member(server, 'member-b');
  t.after(async () => { await a.client.close(); await b.client.close(); });
  server.deps.knowledge.manualOf = async () => ABSENT;
  let attached: string[] = [];
  server.deps.knowledge.flows = { supplementsOf: async (principal: { id: string }) => ({ supplements: principal.id === a.id ? attached.map((title) => ({ flow: 'kb-spec', title, sources: [] })) : [], notes: [] }) } as unknown as NonNullable<typeof server.deps.knowledge.flows>;

  const without = textOf(await started(a.client));
  assert.match(without, /构建 Rel_ACME_10_6_2_1（版本线 10\.6\.2）的手册还没有在文档服务器上发布/);
  assert.match(without, /manual:cli:10\.6\.2、manual:app:10\.6\.2/);
  assert.match(without, /请选择：等文档发布后再用这个版本，或者强行继续。/);
  assert.match(without, /强行继续，是把研发的 spec 文档、SVN 等设成知识库的来源（定义里写上产品 line-a、版本线 10\.6\.2）/);
  assert.match(without, /只有你用得到，不是正式发布的手册/);
  assert.doesNotMatch(without, /你为这个版本设了补充来源/);

  attached = ['研发 spec'];
  const withIt = textOf(await started(a.client));
  assert.match(withIt, /手册还没有在文档服务器上发布/, 'the manual is still missing');
  assert.doesNotMatch(withIt, /请选择：等文档发布后/, 'he has chosen: no choice is asked again');
  assert.match(withIt, /你为这个版本设了补充来源「研发 spec」：读这个版本的知识时带着它，只有你用得到，不是正式发布的手册/);
  assert.doesNotMatch(textOf(await started(b.client)), /研发 spec/, 'another member is told nothing of his sources');
});

test('an unknown or unreachable manual is said as unknown, and a manual published since the root was made is said as that', async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());
  const a = await member(server, 'member-a');
  t.after(() => a.client.close());
  for (const [state, pattern] of [['unknown', /没有读到，也没能确认文档服务器上有没有；状态未知；原因缺资料；下一步由管理员核对文档服务器的连接/], ['published', /现在在文档服务器上读得到，可 Hub 里这个版本的知识还没有它；状态未知；原因缺资料；下一步由管理员重新同步这个版本/]] as const) {
    server.deps.knowledge.manualOf = async () => ({ ...ABSENT, state });
    assert.match(textOf(await started(a.client)), pattern);
    assert.doesNotMatch(textOf(await started(a.client)), /请选择/);
  }
  server.deps.knowledge.manualOf = async () => null;
  assert.doesNotMatch(textOf(await started(a.client)), /手册/, 'nothing is said of a version that has its manual');
  server.deps.knowledge.manualOf = async () => { throw new Error('the system holding the manuals is down'); };
  const failed = await started(a.client);
  assert.equal(failed.isError, false, 'a failure to find out never fails the run');
  assert.doesNotMatch(textOf(failed), /down/);
});

test('get_nodes by words reaches the knowledge bases beside the spaces, on the first page only, and says where it did not look', async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());
  const a = await member(server, 'member-a');
  t.after(() => a.client.close());
  const space = { space: 'team', root: 'b'.repeat(64), path: '/公共', entry: 'c'.repeat(64), reference: 'tree:' + 'b'.repeat(64) + '/公共@' + 'c'.repeat(64), status: 'verified', statement: '公共空间里的话', kind: 'definition' };
  const own = { space: a.id, root: 'd'.repeat(64), path: '/kb-one/aaaaaaaaaaaa', entry: 'e'.repeat(64), reference: 'src:' + 'f'.repeat(64), status: 'unverified', statement: '合成代理的并发连接数上限是 4096。', kind: 'observation' };
  const calls: unknown[][] = [];
  server.deps.knowledge.spaces = { search: async (...args: unknown[]) => ({ matches: [space], next: args[3] === null ? 'next-page' : null }) } as unknown as NonNullable<typeof server.deps.knowledge.spaces>;
  server.deps.knowledge.flows = { search: async (...args: unknown[]) => { calls.push(args); return { matches: [own], warnings: [{ code: 'SOURCE_UNAVAILABLE', path: '/kb-two', message: '知识库「合成知识库 kb-two」：内容在连接的系统里现有的内容和结构里；未检索该知识库', fix: '要用它的内容，按它定义里写的来源去读' }] }; } } as unknown as NonNullable<typeof server.deps.knowledge.flows>;

  const first = await a.client.call('get_nodes', { search: '并发连接数', scope: 'all' });
  assert.equal(first.isError, false, textOf(first));
  assert.deepEqual((first.structuredContent.matches as { statement: string }[]).map((hit) => hit.statement), [own.statement, space.statement], 'his bases come first');
  assert.match(textOf(first), /合成代理的并发连接数上限是 4096。/);
  assert.match(textOf(first), /未检索该知识库；下一步要用它的内容/, 'what was not searched is said');
  assert.deepEqual(calls.map((call) => [call[1], call[2]]), [['并发连接数', 'all']]);
  const next = await a.client.call('get_nodes', { search: '并发连接数', scope: 'all', cursor: String(first.structuredContent.next) });
  assert.deepEqual((next.structuredContent.matches as { statement: string }[]).map((hit) => hit.statement), [space.statement], "the next page is that of the spaces alone");
  assert.equal(calls.length, 1);

  // A base that cannot be searched is a warning, never a failed search.
  server.deps.knowledge.flows = { search: async () => { throw new Error('index down'); } } as unknown as NonNullable<typeof server.deps.knowledge.flows>;
  const failed = await a.client.call('get_nodes', { search: '并发连接数' });
  assert.equal(failed.isError, false);
  assert.deepEqual((failed.structuredContent.matches as unknown[]).length, 1);
  assert.match(textOf(failed), /自建知识库这次没能检索；未检索该范围/);
  assert.doesNotMatch(textOf(failed), /index down/);
});

test('the top of the knowledge of a version carries the sources the reader set for it, in the answer and in the text, and nothing else does', async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());
  const a = await member(server, 'member-a');
  const b = await member(server, 'member-b');
  t.after(async () => { await a.client.close(); await b.client.close(); });
  const asked: string[] = [];
  const supplement = { flow: 'kb-spec', title: '研发 spec', sources: [{ label: 'spec.md', reference: 'src:' + '1'.repeat(64), text: '合成规格：探测间隔上限改为 120 秒。', truncated: false, unread: null }, { label: 'gone.md', reference: null, text: null, truncated: false, unread: '现在读不出' }] };
  server.deps.knowledge.flows = { supplementsOf: async (principal: { id: string }, root: string) => { asked.push(principal.id + ':' + root); return { supplements: principal.id === a.id ? [supplement] : [], notes: principal.id === a.id ? ['the real cause for the log'] : [] }; } } as unknown as NonNullable<typeof server.deps.knowledge.flows>;

  const top = await a.client.call('get_nodes', { root: ROOT_1, paths: ['/'], depth: 1 });
  assert.equal(top.isError, false, textOf(top));
  assert.deepEqual(top.structuredContent.supplements, [supplement]);
  assert.match(textOf(top), /补充来源「研发 spec」（spec\.md）：你自己设的，没有经过正式发布的核对，不是手册。\n合成规格：探测间隔上限改为 120 秒。/);
  assert.match(textOf(top), /补充来源「研发 spec」里的 gone\.md 现在读不出：现在读不出；状态未知；原因缺资料/);
  assert.doesNotMatch(textOf(top), /real cause/);
  assert.equal(JSON.parse(String(top.content[1]?.text).slice('供模型引用\n'.length)).supplements[0].sources[0].reference, 'src:' + '1'.repeat(64), 'the model is given the reference to cite');

  const other = await b.client.call('get_nodes', { root: ROOT_1, paths: ['/'], depth: 1 });
  assert.equal(other.structuredContent.supplements, undefined);
  assert.doesNotMatch(textOf(other), /研发 spec/);
  asked.length = 0;
  await a.client.call('get_nodes', { root: ROOT_1, paths: ['/commands'], depth: 1 });
  assert.deepEqual(asked, [], 'only the top of the version carries them: nothing is read for a page below it');
});
