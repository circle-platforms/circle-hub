// The console's page of components (decision 201, D06 R[8]): an administrator finds every component the assembly was to bring up with
// its address and whether it is served, the tools a served one offers as it declares them, how each was used in the last 24 hours as the
// call log counts it, and what the component says of itself; a member neither has the entry nor the page; a Hub that hosts none says
// so. Over a real Hub on a temporary PostgreSQL; the components are fakes that list the tools of the test, and a member calls them
// through the endpoint of the Hub like any client does. Synthetic names and loopback addresses only.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { openConsole, requestHttp } from '../../tests/acceptance/support/console.ts';
import { KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import type { HostedComponent, HostedComponentFact } from '../ports.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import type { InstalledComponent } from './assemble/components.ts';
import { wordingProblems } from './console/testing-wording.ts';
import { createTestHub, type TestHub } from './testing-real.ts';

const options = { repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false };
let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

type Node = DefaultTreeAdapterMap['node'];
type Element = DefaultTreeAdapterMap['element'];
const rawText = (node: Node): string => ('value' in node ? node.value : 'childNodes' in node ? node.childNodes.map(rawText).join('') : '');
const textOf = (node: Node): string => rawText(node).replace(/\s+/g, ' ').trim();
const elementsOf = (node: Node, tag: string): Element[] => [
  ...('tagName' in node && node.tagName === tag ? [node] : []),
  ...('childNodes' in node ? node.childNodes.flatMap((child) => elementsOf(child, tag)) : []),
];
/** The cells of every row of the tables in a piece of markup, as the text a reader sees. */
const rowsOf = (markup: string): string[][] => elementsOf(parseFragment(markup), 'tr').map((row) => elementsOf(row, 'td').map(textOf)).filter((cells) => cells.length > 0);

/** The box of one component: from the section that holds its title to the end of that section. */
function boxOf(body: string, title: string): string {
  const at = body.indexOf(`<h2 class="ch-card-title">${title}</h2>`);
  assert.ok(at >= 0, 'the page has a box titled ' + title);
  return body.slice(body.lastIndexOf('<section', at), body.indexOf('</section>', at) + '</section>'.length);
}
/** The content of the page without its side navigation: what the page says. */
const mainOf = (body: string): string => body.slice(body.indexOf('<main'), body.indexOf('</main>'));

interface FakeTool { name: string; description?: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }; _meta?: Record<string, unknown> }
interface FakeOptions { tools?: FakeTool[]; facts?: HostedComponent['facts']; serverFails?: boolean; callers?: string[] }

/** A component of the test: it lists the tools it is given, answers a call of a tool whose name ends in /change with an error and any other with an answer. */
function fake(id: string, title: string, given: FakeOptions = {}): InstalledComponent {
  const component: HostedComponent = {
    id,
    title,
    async serverFor(caller) {
      given.callers?.push(caller.id);
      if (given.serverFails === true) throw new Error('synthetic: the server cannot be built secret-detail');
      const server = new Server({ name: id, version: '1.0.0' }, { capabilities: { tools: {} } });
      server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (given.tools ?? []).map((tool) => ({ inputSchema: { type: 'object' as const }, ...tool })) }));
      server.setRequestHandler(CallToolRequestSchema, async (request) =>
        request.params.name.endsWith('/change') ? { isError: true, content: [{ type: 'text' as const, text: 'refused' }], structuredContent: { code: 'synthetic_refusal' } } : { content: [{ type: 'text' as const, text: 'done' }] });
      return server;
    },
    ...(given.facts === undefined ? {} : { facts: async (caller) => { given.callers?.push(caller.id); return given.facts!(caller); } }),
  };
  return { id, title, start: () => component };
}

const TOOLS: FakeTool[] = [
  { name: 'demo/list', description: 'Lists what the demo knows.', annotations: { readOnlyHint: true, destructiveHint: false } },
  { name: 'demo/change', description: 'Changes what the demo knows.', annotations: { readOnlyHint: false, destructiveHint: false } },
  { name: 'demo/ask', description: 'Asks the person before it changes anything.', annotations: { readOnlyHint: false, destructiveHint: true }, _meta: { 'circle/requiresUserInteraction': true } },
  { name: 'demo/plain', description: 'Declares nothing about itself.' },
];

/** What a member's client does: connects to the endpoint of one component with his own token and calls its tools. */
async function callAs(hub: TestHub, token: string, id: string, calls: Array<[string, Record<string, unknown>?]>): Promise<void> {
  const client = new Client({ name: 'synthetic-client', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${hub.url}/components/${id}/mcp`), { requestInit: { headers: { authorization: 'Bearer ' + token } } }));
  try {
    for (const [name, args] of calls) await client.callTool({ name, arguments: args ?? {} });
  } finally {
    await client.close();
  }
}

const logLine = (hub: TestHub, user: string, tool: string, callResult: 'ok' | 'error', at: Date) =>
  hub.records.callLog.append({ at, traceId: randomBytes(16).toString('hex'), spanId: randomBytes(8).toString('hex'), userId: user, sessionId: null, tool, runId: null, arguments: {}, callResult, durationMs: 1 });

describe('the page of components', () => {
  test('an administrator reaches the page from the tabs of the connections and sees the component: title, id, the address on the origin he looks from, that it is served, and that nobody types the address', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: [fake('demo-one', '合成组件甲', { tools: TOOLS })] });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    const overview = await admin.get('/console/overview');
    assert.equal(overview.body.includes('/console/components'), false, 'the components are no place of the navigation');
    const connections = await admin.get('/console/connections');
    assert.match(connections.body, /<nav class="ch-seg" aria-label="连接内容" data-connection-tabs>.*<a href="\/console\/components">组件 <span class="ch-count">1<\/span><\/a><\/nav>/, 'the entry is the last tab of the connections');
    const page = await admin.get('/console/components');
    assert.equal(page.status, 200, page.body);
    assert.match(page.body, /<a class="ch-nav-item[^"]*" href="\/console\/connections" aria-current="page">/, 'its page stands in the connections');
    assert.match(page.body, /<nav class="ch-seg" aria-label="连接内容" data-connection-tabs>.*<a href="\/console\/connections">业务系统<\/a>.*<a href="\/console\/components" aria-current="page">组件 <span class="ch-count">1<\/span><\/a><\/nav>/, 'the tabs of the connections are there, with the components the one shown');
    assert.match(page.body, /<nav class="ch-crumbs" aria-label="位置"><ol><li><a href="\/console\/connections">连接<\/a><\/li><li><a href="" aria-current="page">组件<\/a><\/li><\/ol><\/nav>/, 'under the way back to them');
    const box = boxOf(page.body, '合成组件甲');
    assert.match(box, /<code>demo-one<\/code>/);
    assert.match(box, /在服务/);
    assert.match(box, new RegExp(`<code>http://127\\.0\\.0\\.1:${hub.port}/components/demo-one/mcp</code>`), 'the address on the origin of this request');
    assert.match(box, /成员的客户端连接这个 Hub 时自己加上这个入口，不用手填/);
    assert.match(page.body, /共 1 个 · 1 个在服务/);
    assert.deepEqual(wordingProblems(page.body), []);
  });

  test('the address is the one the discovery document gives for the same origin, whatever name the administrator comes by', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: [fake('demo-one', '合成组件甲'), fake('demo-two', '合成组件乙')] });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    for (const host of [`127.0.0.1:${hub.port}`, `localhost:${hub.port}`]) {
      const discovery = KnowledgeSyncDiscovery.parse(JSON.parse((await requestHttp(hub.port, '/.well-known/knowledge-sync', { headers: { host } })).body));
      const page = await admin.send('/console/components', { headers: { host } });
      assert.equal(page.status, 200, host);
      assert.equal(discovery.components?.length, 2);
      for (const entry of discovery.components ?? []) assert.ok(page.body.includes(`<code>${entry.endpoint}</code>`), `${host}: ${entry.endpoint}`);
    }
  });

  test('a member has no entry and the page answers him as it answers him for any administrators\' page', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: [fake('demo-one', '合成组件甲', { tools: TOOLS })] });
    t.after(() => hub.close());
    const member = await hub.createUser('合成组件页成员');
    const client = await openConsole(hub, member.token);
    const overview = await client.get('/console/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.includes('/console/components'), false, 'no entry in his navigation');
    const page = await client.get('/console/components');
    const other = await client.get('/console/health');
    assert.equal(page.status, 404);
    assert.equal(page.status, other.status);
    const unnonced = (body: string): string => body.replace(/nonce="[^"]*"/g, '');
    assert.equal(unnonced(page.body), unnonced(other.body), 'the same page as any administrators\' page gives him');
    for (const text of ['合成组件甲', 'demo-one', '/components/', 'demo/list']) assert.equal(page.body.includes(text), false, text);
    assert.equal((await client.get('/console/components/demo-one')).status, 404, 'and no path under it');
  });

  test('a Hub that hosts no component shows the page, with a sentence that says so', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: false });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    const page = await admin.get('/console/components');
    assert.equal(page.status, 200);
    assert.match(mainOf(page.body), /这个 Hub 没有托管组件/);
    assert.equal(mainOf(page.body).includes('<table'), false);
    assert.match((await admin.get('/console/connections')).body, /<a href="\/console\/components">组件 <span class="ch-count">0<\/span><\/a><\/nav>/, 'the tab is there all the same');
    assert.deepEqual(wordingProblems(page.body), []);
  });

  test('a component that did not start is on the page as not served, with where the reason is; the others are served, and no word of what the error said', async (t) => {
    const broken: InstalledComponent = { id: 'demo-broken', title: '合成损坏的组件', start: () => { throw new TypeError('synthetic failure secret-detail'); } };
    const nameless: InstalledComponent = () => { throw new RangeError('synthetic failure of a factory with no name'); };
    const hub = await createTestHub({ ...options, postgres, components: [broken, fake('demo-good', '合成好的组件', { tools: TOOLS }), nameless] });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    const page = await admin.get('/console/components');
    assert.equal(page.status, 200, page.body);
    const failed = boxOf(page.body, '合成损坏的组件');
    assert.match(failed, /没有启动/);
    assert.doesNotMatch(failed, />在服务</);
    assert.match(failed, /<code>demo-broken<\/code>/, 'its id');
    assert.match(failed, new RegExp(`<code>http://127\\.0\\.0\\.1:${hub.port}/components/demo-broken/mcp</code>`), 'and the address it would have');
    assert.match(failed, /管理员日志/);
    assert.doesNotMatch(failed, /不用手填/, 'nobody is told a client adds the entry of a component that is not served');
    assert.match(failed, /发现文档里没有它/);
    const line = '第 1 个托管组件没有启动，Hub 的其余部分照常服务：TypeError';
    assert.ok(failed.includes(`<code>${line}</code>`), 'the line of the log, so that it can be found there');
    assert.ok(hub.logs.includes(line), 'and that line is in the operator\'s log: ' + hub.logs.join(' | '));
    assert.equal(page.body.includes('secret-detail'), false, 'what the error said is not on the page');
    assert.doesNotMatch(failed, /demo\/list/, 'a component that is not served has no tools to list');
    // The one that started is served and lists its tools; a factory that was given no name is listed by its place.
    assert.match(boxOf(page.body, '合成好的组件'), /demo\/list/);
    const unnamed = boxOf(page.body, '第 3 个托管组件');
    assert.match(unnamed, /没有启动/);
    assert.match(unnamed, /第 3 个托管组件没有启动，Hub 的其余部分照常服务：RangeError/);
    assert.match(page.body, /共 3 个 · 1 个在服务 · 2 个没有启动/);
    assert.deepEqual(wordingProblems(page.body), []);
    // The discovery document lists what is served and nothing else.
    const discovery = KnowledgeSyncDiscovery.parse(JSON.parse((await requestHttp(hub.port, '/.well-known/knowledge-sync')).body));
    assert.deepEqual(discovery.components?.map((entry) => entry.id), ['demo-good']);
  });

  test('every component fails to start: the Hub serves none, and the page still lists them as not served', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: [{ id: 'demo-broken', title: '合成损坏的组件', start: () => { throw new Error('synthetic'); } }] });
    t.after(() => hub.close());
    assert.equal(hub.deps.components, undefined);
    const page = await (await openConsole(hub, hub.admin.token)).get('/console/components');
    assert.equal(page.status, 200);
    assert.match(boxOf(page.body, '合成损坏的组件'), /没有启动/);
    assert.match(page.body, /共 1 个 · 0 个在服务 · 1 个没有启动/);
    assert.equal(page.body.includes('这个 Hub 没有托管组件'), false);
  });

  test('the tools are the ones the component\'s own server lists for the administrator who is looking, with what each says of itself and whether it only reads, changes something or asks the person first', async (t) => {
    const callers: string[] = [];
    const hub = await createTestHub({ ...options, postgres, components: [fake('demo-one', '合成组件甲', { tools: TOOLS, callers })] });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    const page = await admin.get('/console/components');
    assert.equal(page.status, 200);
    assert.deepEqual(callers, [hub.admin.principal.id], 'the server was built for the administrator who is looking, and for nobody else');
    const rows = rowsOf(boxOf(page.body, '合成组件甲'));
    assert.deepEqual(rows.map((row) => row[0]), ['demo/list', 'demo/change', 'demo/ask', 'demo/plain'], 'in the order the component lists them');
    assert.deepEqual(rows.map((row) => row[1]), ['Lists what the demo knows.', 'Changes what the demo knows.', 'Asks the person before it changes anything.', 'Declares nothing about itself.'], 'what each says of itself, as it says it');
    assert.deepEqual(rows.map((row) => row[2]), ['只读', '会改动', '会改动 先问使用者', '未知'], 'the kind comes from each tool\'s own declaration; one that declares nothing is unknown');
    assert.match(page.body, /data-evidence[^>]*>Lists what the demo knows\./, 'a description is data, shown as it was written');
    // The page changes nothing: no form and no button apart from the sign-out of the navigation.
    const main = mainOf(page.body);
    assert.doesNotMatch(main, /<form|<input|<button|<select|<textarea/);
    assert.equal((await admin.send('/console/components', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: '' })).status, 405);
    assert.deepEqual(wordingProblems(page.body), []);
  });

  test('the calls of the last 24 hours are the call log\'s: each tool\'s calls and failed calls, whoever made them, none older, and no name of a member', async (t) => {
    const hub = await createTestHub({ ...options, postgres, components: [fake('demo-one', '合成组件甲', { tools: TOOLS })] });
    t.after(() => hub.close());
    const first = await hub.createUser('合成调用者甲');
    const second = await hub.createUser('合成调用者乙');
    await callAs(hub, first.token, 'demo-one', [['demo/list'], ['demo/list'], ['demo/change']]);
    await callAs(hub, second.token, 'demo-one', [['demo/list'], ['demo/change'], ['demo/change']]);
    // A call 25 hours ago is not in the last 24 hours; one 23 hours ago is.
    const now = Date.now();
    await logLine(hub, first.user.id, 'demo/ask', 'ok', new Date(now - 25 * 3_600_000));
    await logLine(hub, first.user.id, 'demo/ask', 'error', new Date(now - 23 * 3_600_000));
    const page = await (await openConsole(hub, hub.admin.token)).get('/console/components');
    assert.equal(page.status, 200);
    const rows = rowsOf(boxOf(page.body, '合成组件甲'));
    assert.deepEqual(rows.map((row) => [row[0], row[3], row[4]]), [
      ['demo/list', '3', '0'],
      ['demo/change', '3', '3'],
      ['demo/ask', '1', '1'],
      ['demo/plain', '0', '0'],
    ], 'calls and failed calls of each tool; a tool nobody called has none, which is known and not unknown');
    for (const name of ['合成调用者甲', '合成调用者乙']) assert.equal(page.body.includes(name), false, 'no member is named on the page: ' + name);
    // The link into the call log opens the call log for that tool from the start of the window.
    const link = new RegExp('href="(/console/records\\?[^"]*tool=demo%2Flist[^"]*)"').exec(page.body);
    assert.ok(link, 'the console\'s own link into the call log');
    const target = await (await openConsole(hub, hub.admin.token)).get(link[1]!.replaceAll('&amp;', '&'));
    assert.equal(target.status, 200);
    assert.match(target.body, /demo\/list/);
  });

  test('what is not known is shown as unknown and never as zero: a tool list that cannot be read, a call log that cannot be read, a value the component cannot read, a component that does not say', async (t) => {
    const hub = await createTestHub({
      ...options,
      postgres,
      components: [
        fake('demo-one', '合成组件甲', { tools: TOOLS, facts: async () => [{ label: '已登记的东西', value: 4 }, { label: '现在被占用的东西', value: null }, { label: '备注', value: '合成备注' }] }),
        fake('demo-two', '合成组件乙', { tools: TOOLS, serverFails: true, facts: async () => { throw new Error('synthetic: cannot say secret-detail'); } }),
        fake('demo-three', '合成组件丙', { tools: [] }),
      ],
    });
    t.after(() => hub.close());
    const admin = await openConsole(hub, hub.admin.token);
    const page = await admin.get('/console/components');
    assert.equal(page.status, 200);
    const one = boxOf(page.body, '合成组件甲');
    assert.match(one, /<dt>已登记的东西<\/dt><dd>4<\/dd>/);
    assert.match(one, /<dt>现在被占用的东西<\/dt><dd><span class="t-unknown">未知<\/span><\/dd>/, 'a value the component could not read is unknown, not 0');
    assert.match(one, /<dt>备注<\/dt><dd>合成备注<\/dd>/);
    const two = boxOf(page.body, '合成组件乙');
    assert.match(two, /组件自己报告[\s\S]*未知/, 'a component that does not say is unknown');
    assert.match(two, /没有读到这个组件的工具列表/, 'a tool list that cannot be read is unknown');
    assert.doesNotMatch(two, /<table/, 'and no table of tools stands for it');
    assert.equal(page.body.includes('secret-detail'), false, 'what an error said is not on the page');
    assert.ok(hub.logs.some((line) => /组件页没有读到组件「demo-two」的工具列表/.test(line)), hub.logs.join(' | '));
    assert.ok(hub.logs.some((line) => /组件「demo-two」没有给出自己的几项数字/.test(line)));
    assert.match(boxOf(page.body, '合成组件丙'), /这个组件没有声明工具/, 'a component that lists no tool says so: that is known');
    // The call log cannot be read: the counts are unknown, never 0; the tools are still listed.
    const log = hub.deps.records.callLog;
    const query = log.query;
    log.query = async () => { throw new Error('synthetic: the call log is unreadable'); };
    try {
      const unreadable = await admin.get('/console/components');
      assert.equal(unreadable.status, 200);
      const rows = rowsOf(boxOf(unreadable.body, '合成组件甲'));
      assert.deepEqual(rows.map((row) => [row[0], row[3], row[4]]), TOOLS.map((tool) => [tool.name, '未知', '未知']));
      assert.match(unreadable.body, /调用日志暂时读不到，次数未知/);
    } finally {
      log.query = query;
    }
  });

  test('a component that says nothing of itself has no part for it; the facts as given are bounded: at most a dozen, labels and texts cut', async (t) => {
    const many: HostedComponentFact[] = Array.from({ length: 20 }, (_, index) => ({ label: `第${index}项`, value: index }));
    const hub = await createTestHub({
      ...options,
      postgres,
      components: [
        fake('demo-one', '合成组件甲', { tools: [] }),
        fake('demo-two', '合成组件乙', { tools: [], facts: async () => [...many, { label: 'x'.repeat(100), value: 'y'.repeat(500) }] }),
        fake('demo-three', '合成组件丙', { tools: [], facts: async () => [{ label: '不是数', value: Number.NaN }, { label: '不是文', value: { nested: true } as unknown as string }, { label: '', value: 1 }, null as unknown as HostedComponentFact] }),
      ],
    });
    t.after(() => hub.close());
    const page = await (await openConsole(hub, hub.admin.token)).get('/console/components');
    assert.equal(page.status, 200);
    assert.equal(boxOf(page.body, '合成组件甲').includes('组件自己报告'), false);
    const two = boxOf(page.body, '合成组件乙');
    assert.equal((two.match(/<dt>/g) ?? []).length, 3 + 12, 'three of its own (id, address, state) and twelve of the component\'s');
    assert.equal(two.includes('第12项'), false);
    const three = boxOf(page.body, '合成组件丙');
    assert.match(three, /<dt>不是数<\/dt><dd><span class="t-unknown">未知<\/span><\/dd>/, 'a number that is not one is unknown');
    assert.match(three, /<dt>不是文<\/dt><dd><span class="t-unknown">未知<\/span><\/dd>/, 'and so is what is neither a number nor a text');
    assert.equal(three.includes('<dt></dt>'), false, 'an item without a label is left out');
  });
});
