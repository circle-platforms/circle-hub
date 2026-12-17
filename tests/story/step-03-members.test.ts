// Story step 03, the administrator adds members, as acceptance tests of the target effects (the owner's page, one case per
// test; every test name starts with its case number).
//
//   S03-1  an administrator, or an ordinary member    S03-2  the username is taken
//   S03-3  a password was lost or forgotten            S03-4  the role was given wrongly
//
// The Hub is the real one assembled in-process on a temporary PostgreSQL; the administrator acts through the console's forms
// and through `circle-hub` commands (the console's forms run those very commands), a member through the console and MCP.
// Synthetic names and passwords only.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { brief, hiddenFields, visibleText, type Browser, type Reply } from './support/s02-04/browser.ts';
import { roleOperation, roleOperations, type Role } from './support/s02-04/forms.ts';
import { initialPasswordOf, initialPasswordOnPage, openStoryHub, type StoryHub } from './support/s02-04/hub.ts';

/** A hang is caught by the test's own timeout: every test here opens a Hub, an installer run or a deploy flow. */
const SLOW = { timeout: 240_000 } as const;

let shared: Promise<StoryHub> | undefined;
const story = (): Promise<StoryHub> => (shared ??= openStoryHub());
const more: Promise<StoryHub>[] = [];
/** A Hub of its own, with only its first administrator. */
const alone = (): Promise<StoryHub> => {
  const hub = openStoryHub();
  more.push(hub);
  return hub;
};
after(async () => {
  for (const hub of [shared, ...more]) await (await hub?.catch(() => undefined))?.close();
});

const roleOf = async (hub: StoryHub, name: string): Promise<string | undefined> => (await hub.accounts()).find((account) => account.name === name)?.role;
const ADMIN_PAGES = ['/console/operations/pack', '/console/operations/system', '/console/operations/member'];
/** The words of the reason the only administrator cannot be made an ordinary member. */
const LAST_ADMIN_REASON = /最后一位|唯一|只剩|仅剩|只有一位|仅有一位|至少|不能没有管理员/;

/**
 * The person at the page changes a role the way a person does: the operation is found by the words on the page's controls
 * ("角色" and the role names), not by its address or field names, and sent with the values the page holds. null: the page has none.
 */
async function changeRoleOnPage(person: Browser, path: string, role: Role): Promise<Reply | null> {
  const page = await person.get(path);
  const operation = roleOperation(page.body, role);
  if (operation === null) return null;
  return person.post(operation.form.action === '' ? path : operation.form.action, operation.fields);
}

// ---------------------------------------------------------------------------------------------------------------- S03-1

test('S03-1 管理员两种都能加：再加一个管理员，也可以加普通成员（命令）', SLOW, async () => {
  const hub = await story();
  const another = await hub.cli(['user', 'create', 'synthetic-admin-b', '--role', 'admin']);
  assert.equal(another.code, 0, brief(another.text));
  assert.ok(initialPasswordOf(another.out) !== null, '新账户拿到一个只显示一次的初始密码');
  const member = await hub.cli(['user', 'create', 'synthetic-member-b', '--role', 'user']);
  assert.equal(member.code, 0, brief(member.text));
  assert.ok(initialPasswordOf(member.out) !== null);
  assert.equal(await roleOf(hub, 'synthetic-admin-b'), 'admin');
  assert.equal(await roleOf(hub, 'synthetic-member-b'), 'user');
});

test('S03-1 管理员两种都能加：添加成员页上同样可以选管理员，也可以选普通成员', SLOW, async () => {
  const hub = await story();
  const admin = await hub.adminBrowser();
  for (const [name, role] of [['synthetic-admin-c', 'admin'], ['synthetic-member-c', 'user']] as const) {
    const reply = await admin.submit('/console/operations/member', '/console/admin/do/member-add', { name, role });
    assert.equal(reply.status, 200, `${name}: ${visibleText(reply.body)}`);
    assert.ok(initialPasswordOnPage(reply.body) !== null, `${name}: 结果页显示一次性的初始密码`);
    assert.equal(await roleOf(hub, name), role);
  }
});

test('S03-1 管理员在团队页建一个团队：做完还在团队页，并说一次结果；返回的地址只认这个控制台的页面', SLOW, async () => {
  const hub = await story();
  const admin = await hub.adminBrowser();
  const made = await admin.submit('/console/team', '/console/admin/do/team-create', { name: 'synthetic-team-stay' });
  assert.equal(made.status, 303, visibleText(made.body));
  assert.equal(made.headers.location, '/console/team');
  const back = await admin.get('/console/team');
  assert.match(back.body, /data-toast-success/);
  assert.match(visibleText(back.body), /synthetic-team-stay/);
  assert.doesNotMatch((await admin.get('/console/team')).body, /data-toast-success/, '只说一次');
  const fields = hiddenFields(back.body);
  for (const [at, elsewhere] of ['https://192.0.2.9/console/', '//192.0.2.9/console/', '/console/../../x', '/login'].entries()) {
    const kept = await admin.post('/console/admin/do/team-create', { ...fields, name: `synthetic-team-${at}`, return_to: elsewhere });
    assert.equal(kept.status, 200, elsewhere);
    assert.equal(kept.headers.location, undefined, elsewhere);
  }
});

test('S03-1 新加的管理员能打开管理页；只是普通成员的人登录控制台后打不开管理页（发布包、添加业务系统），也提交不了', SLOW, async () => {
  const hub = await story();
  const newAdmin = await hub.settle(await hub.createMember('synthetic-admin-d', 'admin'));
  const member = await hub.settle(await hub.createMember('synthetic-member-d'));
  for (const path of ADMIN_PAGES) {
    assert.equal((await newAdmin.get(path)).status, 200, `管理员打得开 ${path}`);
    const refused = await member.get(path);
    assert.notEqual(refused.status, 200, `普通成员打不开 ${path}`);
    assert.doesNotMatch(refused.body, /\/console\/admin\/do\//, `${path}: 页面里没有管理表单`);
  }
  const home = await member.get('/console/me');
  assert.equal(home.status, 200, '普通成员的控制台首页能打开');
  for (const action of ['pack-stage', 'system-add', 'member-add']) {
    const reply = await member.post(`/console/admin/do/${action}`, { ...hiddenFields(home.body), name: 'synthetic-intruder' });
    assert.ok(reply.status !== 200 && reply.status !== 202, `普通成员提交 ${action} 要被拒绝：${reply.status}`);
  }
  assert.equal(await roleOf(hub, 'synthetic-intruder'), undefined, '普通成员提交的添加成员没有建出账号');
});

test('S03-1 普通成员能问答、能编译的前提是分配：list_task_packs 里看不到没分配给他的工作流，分配以后看得到', SLOW, async () => {
  const hub = await story();
  const workflow = 'synthetic-review-flow';
  await hub.publishWorkflow(workflow);
  const member = await hub.createMember('synthetic-member-e');
  const client = await hub.mcp(await hub.tokenOf(member.name));
  try {
    const before = await client.call('list_task_packs', {});
    assert.equal(before.isError, false, JSON.stringify(before.structuredContent));
    assert.ok(!JSON.stringify(before).includes(workflow), '没有分配给他的工作流，连名字都不列出');

    const assigned = await hub.cli(['pack', 'assign', member.name, workflow]);
    assert.equal(assigned.code, 0, brief(assigned.text));
    const after = await client.call('list_task_packs', {});
    assert.equal(after.isError, false);
    const packs = after.structuredContent.packs as { id: string }[];
    assert.ok(packs.some((pack) => pack.id === workflow), `分配以后 list_task_packs 里有这个工作流：${JSON.stringify(packs.map((pack) => pack.id))}`);
  } finally {
    await client.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------- S03-2

test('S03-2 用户名已经有人用了：命令的结果写明用户名已经存在，不会建出账号', SLOW, async () => {
  const hub = await story();
  await hub.createMember('synthetic-member-f');
  const before = (await hub.accounts()).length;
  const again = await hub.cli(['user', 'create', 'synthetic-member-f', '--role', 'user']);
  assert.notEqual(again.code, 0);
  assert.match(again.text, /用户名已经存在/);
  assert.equal(initialPasswordOf(again.out), null, '没有给出初始密码');
  assert.equal((await hub.accounts()).length, before, '账号数量不变');
});

test('S03-2 用户名已经有人用了：添加成员页当场写明用户名已经存在，不会建出账号', SLOW, async () => {
  const hub = await story();
  await hub.createMember('synthetic-member-g');
  const before = (await hub.accounts()).length;
  const admin = await hub.adminBrowser();
  const reply = await admin.submit('/console/operations/member', '/console/admin/do/member-add', { name: 'synthetic-member-g', role: 'user' });
  assert.notEqual(reply.status, 200, '不能当作添加成功');
  assert.match(visibleText(reply.body), /用户名已经存在/);
  assert.equal(initialPasswordOnPage(reply.body), null, '页面上没有初始密码');
  assert.equal((await hub.accounts()).length, before, '账号数量不变');
});

// ---------------------------------------------------------------------------------------------------------------- S03-3

test('S03-3 成员后来忘了密码：admin 在成员页重置，得到一个新的一次性密码；旧密码不能登录，新密码登录后必须先改，他原来的登录作废', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-h');
  const forgotten = 'Quarry-Lantern-Violet-5821';
  const sitting = await hub.settle(member, forgotten);
  assert.equal((await sitting.get('/console/me')).status, 200, '起点：他的登录还有效');

  const admin = await hub.adminBrowser();
  const page = await admin.get(`/console/team/${member.id}`);
  assert.equal(page.status, 200);
  assert.match(visibleText(page.body), /重置密码/, '成员页上有重置密码');
  const reply = await admin.submit(`/console/team/${member.id}`, '/console/admin/do/password-reset', { user: member.id });
  assert.equal(reply.status, 200, visibleText(reply.body));
  assert.match(visibleText(reply.body), /仅显示一次/, '结果页说明新密码只显示一次');
  const fresh = initialPasswordOnPage(reply.body);
  assert.ok(fresh !== null, `结果页要给出新的一次性密码：${visibleText(reply.body)}`);

  assert.equal((await hub.browser().signIn(member.name, forgotten)).status, 401, '旧密码不能再登录');
  assert.equal((await sitting.get('/console/me')).status, 303, '他原来的登录也作废了');
  const next = hub.browser();
  const signedIn = await next.signIn(member.name, fresh);
  assert.equal(signedIn.status, 303, '新密码能登录');
  assert.match(String(signedIn.headers.location), /^\/console\/password/, '登录后必须先改密码');
  assert.equal((await next.get('/console/me')).status, 303, '改密码之前别的页面都打不开');
  assert.ok(!visibleText((await admin.get(`/console/team/${member.id}`)).body).includes(fresh), '新密码只显示一次，成员页上不再有');
});

test('S03-3 同样可以在服务器上用 circle-hub user password-reset 重置成员的密码，得到一个新的一次性密码', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-i');
  const reset = await hub.cli(['user', 'password-reset', member.name]);
  assert.equal(reset.code, 0, brief(reset.text));
  const fresh = initialPasswordOf(reset.out);
  assert.ok(fresh !== null, brief(reset.text));
  assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 401, '之前的初始密码作废');
  assert.equal((await hub.browser().signIn(member.name, fresh)).status, 303, '新密码能登录');
});

// ---------------------------------------------------------------------------------------------------------------- S03-4

test('S03-4 权限给错了：admin 用 user set-role 把普通成员改成管理员，他下一次请求就能打开管理页；改回普通成员，下一次请求就打不开', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-j');
  const person = await hub.settle(member);
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, `起点：普通成员打不开 ${path}`);

  const promoted = await hub.cli(['user', 'set-role', member.name, 'admin']);
  assert.equal(promoted.code, 0, brief(promoted.text));
  assert.equal(await roleOf(hub, member.name), 'admin');
  for (const path of ADMIN_PAGES) assert.equal((await person.get(path)).status, 200, `改成管理员以后，下一次请求就能打开 ${path}（没有重新登录）`);

  const demoted = await hub.cli(['user', 'set-role', member.name, 'user']);
  assert.equal(demoted.code, 0, brief(demoted.text));
  assert.equal(await roleOf(hub, member.name), 'user');
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, `改回普通成员以后，下一次请求就打不开 ${path}`);
});

test('S03-4 改角色不让他已有的登录失效：网页登录和访问令牌在改前改后都照常有效', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-k');
  const person = await hub.settle(member);
  const client = await hub.mcp(await hub.tokenOf(member.name));
  try {
    for (const role of ['admin', 'user']) {
      const changed = await hub.cli(['user', 'set-role', member.name, role]);
      assert.equal(changed.code, 0, brief(changed.text));
      assert.equal((await person.get('/console/me')).status, 200, `改成 ${role} 以后，他的网页登录仍然有效`);
      const listed = await client.call('list_task_packs', {});
      assert.equal(listed.isError, false, `改成 ${role} 以后，他的访问令牌仍然有效`);
    }
  } finally {
    await client.close();
  }
});

test('S03-4 Hub 里只剩一位管理员时，不能把他改成普通成员：输出里说明原因，他仍是管理员', SLOW, async () => {
  const hub = await alone();
  const refused = await hub.cli(['user', 'set-role', hub.admin.name, 'user']);
  assert.notEqual(refused.code, 0, '要拒绝');
  assert.ok(!/用法：circle-hub/.test(refused.text), `要拒绝并说明原因，而不是打印命令用法：\n${brief(refused.text)}`);
  assert.ok(LAST_ADMIN_REASON.test(refused.text), `输出里要说明原因（只剩一位管理员）：\n${brief(refused.text)}`);
  assert.equal(await roleOf(hub, hub.admin.name), 'admin', '他仍是管理员');
  assert.equal((await (await hub.adminBrowser()).get('/console/operations/member')).status, 200, '管理页照常能打开');
});

test('S03-4 只有管理员能改角色：普通成员的令牌运行 user set-role 被拒绝，角色没变', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-l');
  const token = await hub.tokenOf(member.name);
  const refused = await hub.cli(['user', 'set-role', member.name, 'admin'], { token });
  assert.notEqual(refused.code, 0, '要拒绝');
  assert.ok(!/用法：circle-hub/.test(refused.text), `要拒绝并说明身份，而不是打印命令用法：\n${brief(refused.text)}`);
  assert.ok(/管理员/.test(refused.text), `输出里要说明只有管理员能改角色：\n${brief(refused.text)}`);
  assert.equal(await roleOf(hub, member.name), 'user', '他没能把自己改成管理员');
});

test('S03-4 成员页上改角色：admin 把普通成员改成管理员，他下一次请求就能打开管理页；再改回普通成员，下一次请求就打不开', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-m');
  const person = await hub.settle(member);
  const admin = await hub.adminBrowser();
  const page = '/console/team/' + member.id;
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, '起点：普通成员打不开 ' + path);

  const promoted = await changeRoleOnPage(admin, page, 'admin');
  assert.ok(promoted !== null, '成员页上要有改角色的操作（在页面控件上按“角色”和“管理员”“成员”这几个字找）');
  assert.ok(promoted.status < 400, '改成管理员要成功：' + promoted.status + ' ' + brief(visibleText(promoted.body)));
  assert.equal(await roleOf(hub, member.name), 'admin');
  for (const path of ADMIN_PAGES) assert.equal((await person.get(path)).status, 200, '改成管理员以后，下一次请求就能打开 ' + path + '（没有重新登录）');
  assert.equal((await person.get('/console/me')).status, 200, '他原来的网页登录没有失效');

  const demoted = await changeRoleOnPage(admin, page, 'user');
  assert.ok(demoted !== null, '成员页上要有改回普通成员的操作');
  assert.ok(demoted.status < 400, '改回普通成员要成功：' + demoted.status + ' ' + brief(visibleText(demoted.body)));
  assert.equal(await roleOf(hub, member.name), 'user');
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, '改回普通成员以后，下一次请求就打不开 ' + path);
  assert.equal((await person.get('/console/me')).status, 200, '他原来的网页登录仍然没有失效');
});

test('S03-4 只剩一位管理员时，成员页上不能把他改成普通成员：页面说明原因，他仍是管理员', SLOW, async () => {
  const hub = await alone();
  const member = await hub.createMember('synthetic-member-n');
  const admin = await hub.adminBrowser();
  const own = (await hub.accounts()).find((account) => account.name === hub.admin.name);
  assert.ok(own !== undefined);
  assert.ok(roleOperation((await admin.get('/console/team/' + member.id)).body, 'admin') !== null, '成员页上要有改角色的操作（普通成员的页面上能找到它）');

  // The page either does not offer it for the only administrator, and says why, or offers it and refuses with the reason.
  const page = await admin.get('/console/team/' + own.id);
  const operation = roleOperation(page.body, 'user');
  const said = operation === null ? visibleText(page.body) : visibleText((await admin.post(operation.form.action === '' ? '/console/team/' + own.id : operation.form.action, operation.fields)).body);
  assert.equal(await roleOf(hub, hub.admin.name), 'admin', '他仍是管理员');
  assert.ok(LAST_ADMIN_REASON.test(said), '页面要说明为什么不能改（只剩一位管理员）：\n' + brief(said));
  assert.equal((await admin.get('/console/operations/member')).status, 200, '管理页照常能打开');
});

test('S03-4 普通成员自己的页面上没有改角色的操作，直接提交也被拒绝，角色没变', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-o');
  const person = await hub.settle(member);
  const admin = await hub.adminBrowser();
  // What the administrator's page offers for this account: where it goes and what it sends.
  const offered = roleOperation((await admin.get('/console/team/' + member.id)).body, 'admin');
  assert.ok(offered !== null, '管理员的成员页上要有改角色的操作');

  for (const path of ['/console/me', '/console/team', '/console/team/' + member.id, '/console/settings']) {
    const shown = roleOperations((await person.get(path)).body).map((operation) => operation.form.action);
    assert.deepEqual(shown, [], path + '：普通成员的页面上没有改角色的操作');
  }

  const own = hiddenFields((await person.get('/console/me')).body);
  const fields = { ...offered.fields };
  for (const name of Object.keys(fields)) if (/csrf/i.test(name)) fields[name] = own[name] ?? own.csrf ?? '';
  const reply = await person.post(offered.form.action, fields);
  assert.ok(reply.status !== 200 && reply.status !== 202, '普通成员直接提交这个操作要被拒绝：' + reply.status);
  assert.equal(await roleOf(hub, member.name), 'user', '他没能把自己改成管理员');
});
