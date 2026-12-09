// The pure parts of the page of components: which components it lists and in which order, the tools a component's own server declares
// (what each says of itself, what kind it declares, the bounds), and how the call log is read for them. No database: the components
// are fakes and the call log is a stand-in that records what it was asked.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { HostedComponent, HostedComponentAttempt } from '../../ports.ts';
import type { CallLogLine, CallLogQuery, Principal } from '../../records/api.ts';
import type { PageContext } from './context.ts';
import { ASKS_FIRST, MAX_TOOLS, USAGE_LINES, componentRows, componentsPage, declaredTools, toolUsage } from './components-page.ts';

const admin: Principal = { id: 'usr_00000000000000000000000000', name: '合成管理员', role: 'admin' };
const component = (id: string, tools: unknown[] | ((cursor: string | undefined) => { tools: unknown[]; nextCursor?: string }) = [], title = '合成' + id): HostedComponent => ({
  id,
  title,
  async serverFor() {
    const server = new Server({ name: id, version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, async (request) => (typeof tools === 'function' ? tools(request.params?.cursor) : { tools }) as never);
    return server;
  },
});
const attempt = (place: number, id: string | null, started: boolean, title: string | null = id === null ? null : '合成' + id): HostedComponentAttempt => ({ place, id, title, started, log: started ? null : '第 ' + place + ' 个托管组件没有启动，Hub 的其余部分照常服务：Error' });

test('the components of the page are the assembly\'s list in its order, served or not; without that list, the served ones in the order they were handed over', () => {
  const [one, two, three] = [component('one-a'), component('two-b'), component('three-c')];
  const rows = componentRows({ components: [one, three], componentAttempts: [attempt(1, 'one-a', true), attempt(2, 'two-b', false), attempt(3, 'three-c', true), attempt(4, null, false)] });
  assert.deepEqual(rows.map((row) => [row.place, row.id, row.component === one ? 'one' : row.component === three ? 'three' : row.component, row.log === null]), [
    [1, 'one-a', 'one', true],
    [2, 'two-b', null, false],
    [3, 'three-c', 'three', true],
    [4, null, null, false],
  ]);
  assert.deepEqual(rows.map((row) => row.title), ['合成one-a', '合成two-b', '合成three-c', null]);
  assert.deepEqual(componentRows({ components: [two, one] }).map((row) => [row.place, row.id]), [[1, 'two-b'], [2, 'one-a']]);
  assert.deepEqual(componentRows({}), []);
  assert.deepEqual(componentRows({ componentAttempts: [attempt(1, 'two-b', false)] }).map((row) => [row.id, row.component]), [['two-b', null]], 'the assembly tried one and none is served');
  // A served component the assembly did not report is listed after what it reported.
  assert.deepEqual(componentRows({ components: [one, two], componentAttempts: [attempt(1, 'one-a', true)] }).map((row) => [row.place, row.id]), [[1, 'one-a'], [2, 'two-b']]);
  // What the assembly says it started but is not served is not served.
  assert.equal(componentRows({ components: [], componentAttempts: [attempt(1, 'one-a', true)] })[0]!.component, null);
});

test('the tools are read through the component\'s own server: name, what it says of itself, only reads or changes something or declares neither, and whether it asks first', async () => {
  const listed = await declaredTools(component('one-a', [
    { name: 'a/read', description: 'Reads.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
    { name: 'a/write', description: 'Writes.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false, destructiveHint: true } },
    { name: 'a/ask', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false }, _meta: { [ASKS_FIRST]: true } },
    { name: 'a/none', description: 'Silent.', inputSchema: { type: 'object' } },
    { name: 'a/odd', description: 'Declares oddly.', inputSchema: { type: 'object' }, _meta: { [ASKS_FIRST]: 'yes' } },
  ]), admin);
  assert.equal(listed.more, false);
  assert.deepEqual(listed.tools, [
    { name: 'a/read', description: 'Reads.', readOnly: true, asksFirst: false },
    { name: 'a/write', description: 'Writes.', readOnly: false, asksFirst: false },
    { name: 'a/ask', description: null, readOnly: false, asksFirst: true },
    { name: 'a/none', description: 'Silent.', readOnly: null, asksFirst: false },
    { name: 'a/odd', description: 'Declares oddly.', readOnly: null, asksFirst: false },
  ], 'only a declaration that it asks first, and no other value of it, counts as one');
  // A list the client cannot take (an annotation that is not what MCP says) is no list: the page then says the tools are unknown.
  await assert.rejects(declaredTools(component('one-a', [{ name: 'a/bad', inputSchema: { type: 'object' }, annotations: { readOnlyHint: 'yes' } }]), admin));
});

test('the list is read page by page, at most a hundred tools, a long description cut; a server that cannot be built or does not answer in time rejects', async () => {
  const tool = (index: number) => ({ name: `t/${index}`, description: 'd'.repeat(700), inputSchema: { type: 'object' } });
  const paged = await declaredTools(component('one-a', (cursor) => (cursor === undefined ? { tools: Array.from({ length: 60 }, (_, i) => tool(i)), nextCursor: 'next' } : { tools: Array.from({ length: 60 }, (_, i) => tool(60 + i)) })), admin);
  assert.equal(paged.tools.length, MAX_TOOLS);
  assert.equal(paged.more, true);
  assert.equal(paged.tools.at(-1)?.name, `t/${MAX_TOOLS - 1}`);
  assert.equal([...paged.tools[0]!.description!].length, 601, 'cut, with an ellipsis');
  const exactly = await declaredTools(component('one-a', Array.from({ length: MAX_TOOLS }, (_, i) => tool(i))), admin);
  assert.deepEqual([exactly.tools.length, exactly.more], [MAX_TOOLS, false]);
  await assert.rejects(declaredTools({ ...component('one-a'), serverFor: async () => { throw new Error('synthetic: cannot build'); } }, admin), /cannot build/);
  const silent: HostedComponent = { ...component('one-a'), serverFor: async () => {
    const server = new Server({ name: 'silent', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(ListToolsRequestSchema, () => new Promise<never>(() => {}));
    return server;
  } };
  await assert.rejects(declaredTools(silent, admin, 50), /timed out/i, 'a limit that is injected, and the outcome it reports');
});

const line = (call_result: CallLogLine['call_result']): CallLogLine => ({ at: '2026-11-28T00:00:00.000Z', trace_id: 'a'.repeat(32), span_id: 'b'.repeat(16), user: null, session: null, tool: 't', run: null, args_digest: 'c'.repeat(64), args_size: 0, args_preview: null, call_result, acceptance: null, error_code: null, duration_ms: 1, digest: 'd'.repeat(64) });

test('the calls of a tool are read from the call log as the administrator who is looking, since the start of the window; failed is anything but a call that went well; a full page is a lower bound', async () => {
  const asked: Array<{ by: string; query: CallLogQuery }> = [];
  const pages: Record<string, { items: CallLogLine[]; next: string | null }> = {
    'a/one': { items: [line('ok'), line('error'), line('transport_failure'), line('ok')], next: null },
    'a/many': { items: Array.from({ length: USAGE_LINES }, () => line('ok')), next: 'more' },
    'a/none': { items: [], next: null },
  };
  const ctx = { principal: admin, deps: { records: { callLog: { query: async (by: Principal, query: CallLogQuery) => { asked.push({ by: by.id, query }); return pages[query.tool!]!; } } } } } as unknown as Pick<PageContext, 'deps' | 'principal'>;
  const usage = await toolUsage(ctx, ['a/one', 'a/many', 'a/none', 'a/one'], '2026-11-27T00:00:00.000Z', () => assert.fail('nothing went wrong'));
  assert.deepEqual([...usage!], [['a/one', { calls: 4, failed: 2, partial: false }], ['a/many', { calls: USAGE_LINES, failed: 0, partial: true }], ['a/none', { calls: 0, failed: 0, partial: false }]]);
  assert.deepEqual(asked.map((entry) => entry.by), [admin.id, admin.id, admin.id], 'as the administrator, once for each tool');
  assert.deepEqual(asked[0]!.query, { tool: 'a/one', from: '2026-11-27T00:00:00.000Z', limit: USAGE_LINES });
});

test('a tool whose name the call log does not write as it is is not counted: it has no entry, so the page shows unknown and never a zero', async () => {
  const asked: string[] = [];
  const ctx = { principal: admin, deps: { records: { callLog: { query: async (_by: Principal, query: CallLogQuery) => { asked.push(query.tool!); return { items: [], next: null }; } } } } } as unknown as Pick<PageContext, 'deps' | 'principal'>;
  const usage = await toolUsage(ctx, ['a/ok', 'has space', 'x'.repeat(101), 'a/中文'], '2026-11-27T00:00:00.000Z', () => {});
  assert.deepEqual([...usage!.keys()], ['a/ok']);
  assert.deepEqual(asked, ['a/ok']);
});

test('a component whose server is never built, or only after the wait, is a rejection, and a server built late is closed', async () => {
  const never: HostedComponent = { ...component('one-a'), serverFor: () => new Promise<never>(() => {}) };
  await assert.rejects(declaredTools(never, admin, 30), /no answer in time/);
  let closed = 0;
  const late: HostedComponent = { ...component('one-a'), serverFor: async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
    const server = new Server({ name: 'late', version: '1.0.0' }, { capabilities: { tools: {} } });
    const close = server.close.bind(server);
    server.close = async () => { closed += 1; await close(); };
    return server;
  } };
  await assert.rejects(declaredTools(late, admin, 20), /no answer in time/);
  for (let i = 0; i < 200 && closed === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(closed, 1, 'the server that was built after the wait was closed, and once');
});

test('a call log that cannot be read leaves every count unknown, once, and the log gets the name of the error', async () => {
  const lines: string[] = [];
  let asks = 0;
  const ctx = { principal: admin, deps: { records: { callLog: { query: async () => { asks += 1; throw new RangeError('synthetic secret-detail'); } } } } } as unknown as Pick<PageContext, 'deps' | 'principal'>;
  assert.equal(await toolUsage(ctx, ['a/one', 'a/two', 'a/three'], '2026-11-27T00:00:00.000Z', (text) => lines.push(text)), null);
  assert.equal(asks, 1, 'it does not go on asking a log that cannot be read');
  assert.deepEqual(lines, ['组件页没有读到调用日志：RangeError']);
});

/** The tabs of a page as a reader meets them: where each leads, whether it is the one shown, and what it says. */
const tabsOf = (body: string): Array<[string, boolean, string]> =>
  [...(/<nav class="ch-tabs" aria-label="连接内容" data-connection-tabs>([\s\S]*?)<\/nav>/.exec(body)?.[1] ?? '').matchAll(/<a class="ch-tabs-tab" href="([^"]+)"( aria-current="page")?>([^<]+)/g)].map((match) => [match[1], !!match[2], match[3].trim()]);

test('the page of the components draws the tabs of the connections with 组件 the one shown, whether or not the Hub hosts a component', async () => {
  const page = async (deps: object): Promise<string> => {
    const ctx = {
      deps: { now: () => new Date('2026-11-28T00:00:00.000Z'), records: { callLog: { query: async () => ({ items: [], next: null }) } }, ...deps },
      principal: admin,
      admin: true,
      url: new URL('http://127.0.0.1/console/components'),
      userName: async () => '合成管理员',
      chrome: (title: string, extra?: object) => ({ title, ...extra, user: { name: '合成管理员', role: '管理员', admin: true }, csrf: null }),
    } as unknown as PageContext;
    return String((await componentsPage(ctx, () => {})).body);
  };
  const strip = (current: boolean): Array<[string, boolean, string]> => [
    ['/console/connections', false, '业务系统'], ['/console/connections?tab=packs', false, '业务系统接入'], ['/console/connections?tab=clients', false, '客户端'], ['/console/connections?tab=environments', false, '运行环境'], ['/console/components', current, '组件'],
  ];
  const hosting = await page({ components: [component('one-a')], componentAttempts: [attempt(1, 'one-a', true)] });
  assert.deepEqual(tabsOf(hosting), strip(true), 'the way to each of the lists of the connections, from the page of the components');
  assert.match(hosting, /<a class="ch-tabs-tab" href="\/console\/components" aria-current="page">组件 <span class="ch-tabs-count">1<\/span><\/a><\/div><\/nav>/, 'it says how many there are, as the strip of the connections does');
  assert.match(hosting, /<a class="ch-tabs-tab" href="\/console\/connections\?tab=clients">客户端<\/a>/, 'the other tabs carry no number: the page did not read their lists');
  assert.deepEqual(tabsOf(await page({})), strip(true), 'also where the Hub hosts none');
});
