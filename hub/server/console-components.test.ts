// The connections page of the console and the components the Hub hosts in its own process (D06 R[8], goal page step 06): the
// administrator sees them beside the business systems as provided by this Hub, read-only, with no address and no account to enter;
// a member does not see the page of the systems, and a Hub that hosts nothing shows nothing. Over a real Hub on a temporary PostgreSQL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { openConsole } from '../../tests/acceptance/support/console.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { wordingProblems } from './console/testing-wording.ts';
import { createTestHub } from './testing-real.ts';

const options = { repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false };
const TITLE = '本 Hub 提供的组件';
let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** The section of the page that holds the title: from the section tag before it to the one that closes it. */
function sectionOf(body: string, title: string): string {
  const at = body.indexOf(title);
  assert.ok(at >= 0, 'the page has the section ' + title);
  const start = body.lastIndexOf('<section', at);
  return body.slice(start, body.indexOf('</section>', at) + '</section>'.length);
}

test('the administrator sees the component as provided by this Hub, with its address on this Hub and nothing to enter', async (t) => {
  const hub = await createTestHub({ ...options, postgres });
  t.after(() => hub.close());
  const page = await (await openConsole(hub, hub.admin.token)).get('/console/connections');
  assert.equal(page.status, 200);
  const card = sectionOf(page.body, TITLE);
  assert.match(card, /自动化环境管理/);
  assert.match(card, /由本 Hub 提供/);
  assert.match(card, /<code>\/components\/automation-platform\/mcp<\/code>/);
  assert.match(card, /重新连接 Hub/);
  assert.doesNotMatch(card, /<form|<input|<button|<select|<textarea|password|凭据|令牌值/, 'read-only: there is nothing to fill in or to press');
  assert.doesNotMatch(card, /https?:\/\//, 'and no address of its own to enter');
  assert.deepEqual([...card.matchAll(/href="([^"]+)"/g)].map((link) => link[1]), ['/console/components'], 'the one thing to follow is the page of the components');
  assert.match(card, /<a href="\/console\/components">查看全部组件<\/a>/);
});

test('the card is one line for each component, the one that did not start included, and each line is on the page of the components too', async (t) => {
  const broken = { id: 'demo-broken', title: '合成损坏的组件', start: () => { throw new Error('synthetic'); } };
  const good = { id: 'demo-good', title: '合成好的组件', start: () => ({ id: 'demo-good', title: '合成好的组件', serverFor: async () => new Server({ name: 'demo-good', version: '1.0.0' }, { capabilities: { tools: {} } }) }) };
  const hub = await createTestHub({ ...options, postgres, components: [broken, good] });
  t.after(() => hub.close());
  const admin = await openConsole(hub, hub.admin.token);
  const card = sectionOf((await admin.get('/console/connections')).body, TITLE);
  assert.equal((card.match(/<tr>/g) ?? []).length, 3, 'the head of the table and one line for each of the two');
  assert.match(card, /合成损坏的组件[\s\S]*没有启动[\s\S]*<code>\/components\/demo-broken\/mcp<\/code>/);
  assert.match(card, /合成好的组件[\s\S]*由本 Hub 提供[\s\S]*<code>\/components\/demo-good\/mcp<\/code>/);
  const page = (await admin.get('/console/components')).body;
  for (const title of ['合成损坏的组件', '合成好的组件']) assert.ok(page.includes(`<h2 class="ch-card-title">${title}</h2>`), title);
  assert.deepEqual(wordingProblems(card), []);
});

test('a Hub whose every component did not start still has the card, so that the administrator is not left without a word', async (t) => {
  const hub = await createTestHub({ ...options, postgres, components: [{ id: 'demo-broken', title: '合成损坏的组件', start: () => { throw new Error('synthetic'); } }] });
  t.after(() => hub.close());
  assert.equal(hub.deps.components, undefined);
  const card = sectionOf((await (await openConsole(hub, hub.admin.token)).get('/console/connections')).body, TITLE);
  assert.match(card, /合成损坏的组件/);
  assert.match(card, /没有启动，原因记在管理员日志里/);
});

test('connecting an external instance stays what it was: the page of the systems still has its button, and the hosted component is no resource', async (t) => {
  const hub = await createTestHub({ ...options, postgres });
  t.after(() => hub.close());
  const page = await (await openConsole(hub, hub.admin.token)).get('/console/connections');
  assert.match(page.body, /href="\/console\/operations\/system"/, 'the button that connects a business system is there');
  assert.match(page.body, /已启用 0 个，共 0 个/, 'the hosted component is not counted among the connected systems');
  assert.deepEqual(await hub.deps.resources.list(hub.admin.principal), [], 'and is no resource of the Hub');
});

test('a member does not see the page of the systems: nothing of the hosted components is on his connections page', async (t) => {
  const hub = await createTestHub({ ...options, postgres });
  t.after(() => hub.close());
  const member = await hub.createUser('合成连接页成员');
  const client = await openConsole(hub, member.token);
  for (const path of ['/console/connections', '/console/connections?tab=environments']) {
    const page = await client.get(path);
    assert.equal(page.status, 200, path);
    assert.equal(page.body.includes(TITLE), false, path);
    assert.equal(page.body.includes('/components/'), false, path);
  }
});

test('a Hub that hosts nothing shows nothing', async (t) => {
  const hub = await createTestHub({ ...options, postgres, components: false });
  t.after(() => hub.close());
  assert.equal(hub.deps.components, undefined);
  const page = await (await openConsole(hub, hub.admin.token)).get('/console/connections');
  assert.equal(page.status, 200);
  assert.equal(page.body.includes(TITLE), false);
  assert.equal(page.body.includes('/components/'), false);
});
