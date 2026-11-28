// The connections page of the console and the components the Hub hosts in its own process (D06 R[8], goal page step 06): the
// administrator sees them beside the business systems as provided by this Hub, read-only, with no address and no account to enter;
// a member does not see the page of the systems, and a Hub that hosts nothing shows nothing. Over a real Hub on a temporary PostgreSQL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openConsole } from '../../tests/acceptance/support/console.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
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
  assert.doesNotMatch(card, /https?:\/\/|href=/, 'and no address of its own to enter or follow');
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
