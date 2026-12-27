// Story steps 03 and 04, the administrator adds members and they sign in for the first time, and what is left of steps 01 and 02 on the
// Hub's side, as acceptance tests of the target effects (the owner's page; every test name starts with the numbers of its cases). They
// share one Hub; a test that needs an account makes one of its own.
//
//   S01-3  the lowest Circle version a pack or the Hub asks for    S02-3  the administrator's own password was lost
//   S03-1  an administrator, or an ordinary member                 S03-2  the username is taken
//   S03-3  a password was lost or forgotten                        S03-4  the role was given wrongly
//   S04-1  the password is wrong                                   S04-2  the new password is too simple
//   S04-3  the account was disabled                                S04-4  the browser says the certificate is not trusted
//
// The Hub is the real one assembled in-process on a temporary PostgreSQL; the administrator acts through the console's forms
// and through `circle-hub` commands (the console's forms run those very commands), a member through the console and MCP. The
// certificate page is a Hub that also serves its built-in HTTPS on the loopback address. Synthetic names and passwords only.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { brief, hiddenFields, visibleText, type Browser, type Reply } from './support/s02-04/browser.ts';
import { roleOperation, roleOperations, type Role } from './support/s02-04/forms.ts';
import { STRONG_PASSWORD, initialPasswordOf, initialPasswordOnPage, openStoryHub, type NewMember, type StoryHub } from './support/s02-04/hub.ts';
import { fingerprintsIn, openHttpsHub, plainHex, type HttpsHub } from './support/s02-04/https.ts';
import { discoveryOf, openHubRequiringCircle, writeWorkflowPack } from './support/s02-04/version.ts';

/** A hang is caught by the test's own timeout: every test here opens a Hub, an installer run or a deploy flow. */
const SLOW = { timeout: 240_000 } as const;

let shared: Promise<StoryHub> | undefined;
const story = (): Promise<StoryHub> => (shared ??= openStoryHub());
let httpsHub: Promise<HttpsHub> | undefined;
const secured = (): Promise<HttpsHub> => (httpsHub ??= openHttpsHub());
after(async () => {
  await (await shared?.catch(() => undefined))?.close();
  await (await httpsHub?.catch(() => undefined))?.close();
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

// ---------------------------------------------------------------------------------------------------------------- S01-3
// A workflow pack declares the lowest Circle version it needs in pack.json as engines: { "circle": "1.19.0" }, and its summary in
// list_task_packs says the same; a wrongly written declaration is refused when the folder is read (hub/runs/packs/validate.test.ts). The
// Hub asks for one itself through its configuration, and a client reads it in the discovery document before it connects.

test('S01-3 工作流包在 pack.json 里声明 engines.circle（最低 Circle 版本）：发布成功，list_task_packs 里这个包的摘要带出同样的 engines.circle；没有声明的包，摘要没有 engines 这个字段', SLOW, async (t) => {
  const hub = await story();
  const scratch = await mkdtemp(join(tmpdir(), 'story-engines-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const member = await hub.createMember('synthetic-reader-engines');
  for (const [id, engines] of [['synthetic-needs-circle', { circle: '1.19.0' }], ['synthetic-plain-flow', undefined]] as const) {
    const published = await hub.cli(['pack', 'publish', await writeWorkflowPack(scratch, id, engines)]);
    assert.equal(published.code, 0, brief(published.text));
    const assigned = await hub.cli(['pack', 'assign', member.name, id]);
    assert.equal(assigned.code, 0, brief(assigned.text));
  }
  const client = await hub.mcp(await hub.tokenOf(member.name));
  try {
    const listed = await client.call('list_task_packs', {});
    assert.equal(listed.isError, false, JSON.stringify(listed.structuredContent).slice(0, 300));
    const summaryOf = (id: string) => (listed.structuredContent.packs as Record<string, unknown>[]).find((summary) => summary.id === id);
    const [declared, plain] = [summaryOf('synthetic-needs-circle'), summaryOf('synthetic-plain-flow')];
    assert.ok(declared !== undefined && plain !== undefined, '分配了这两个工作流的用户，list_task_packs 里要有它们');
    assert.deepEqual(declared.engines, { circle: '1.19.0' }, '摘要要带出同样的 engines.circle');
    assert.ok(!('engines' in plain), '没有声明，摘要里就没有 engines：' + JSON.stringify(plain.engines));
  } finally {
    await client.close();
  }
});

test('S01-3 Hub 配置了自己要求的最低 Circle 版本：发现文档（GET /.well-known/knowledge-sync）里有 min_circle_version', SLOW, async () => {
  const hub = await story();
  const requiring = await openHubRequiringCircle(hub, '1.19.0');
  try {
    const { status, document } = await discoveryOf(requiring.port);
    assert.equal(status, 200);
    assert.equal(document.min_circle_version, '1.19.0');
  } finally {
    await requiring.close();
  }
});

// ---------------------------------------------------------------------------------------------------------------- S03-1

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

// ---------------------------------------------------------------------------------------------------------------- S03-2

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

test('S03-3 S02-3 在服务器上用 circle-hub user password-reset 重置成员或者管理员自己的密码：得到一个新的一次性密码，旧密码和原来的登录作废，登录后必须先改密码，这个密码之后不再显示', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-i');
  const reset = await hub.cli(['user', 'password-reset', member.name]);
  assert.equal(reset.code, 0, brief(reset.text));
  const fresh = initialPasswordOf(reset.out);
  assert.ok(fresh !== null, brief(reset.text));
  assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 401, '之前的初始密码作废');
  assert.equal((await hub.browser().signIn(member.name, fresh)).status, 303, '新密码能登录');

  // S02-3: an administrator who did not write his own password down.
  const admin = await hub.createMember('synthetic-admin-i', 'admin');
  const forgotten = 'Quarry-Lantern-Violet-5821';
  const sitting = await hub.settle(admin, forgotten);
  assert.equal((await sitting.get('/console/overview')).status, 200, '起点：他现在的登录有效');
  const again = await hub.cli(['user', 'password-reset', admin.name]);
  assert.equal(again.code, 0, brief(again.text));
  assert.match(again.text, /仅显示一次/, '命令说明新密码只显示一次');
  const generated = initialPasswordOf(again.out);
  assert.ok(generated !== null, `命令要打印新的初始密码：\n${brief(again.text)}`);
  assert.notEqual(generated, forgotten);
  assert.equal((await hub.browser().signIn(admin.name, forgotten)).status, 401, '旧密码不能再登录');
  assert.equal((await sitting.get('/console/overview')).status, 303, '旧密码登录出来的会话也失效了');
  const next = hub.browser();
  const signedIn = await next.signIn(admin.name, generated);
  assert.equal(signedIn.status, 303, '新的初始密码能登录');
  assert.match(String(signedIn.headers.location), /^\/console\/password/, '登录后先去改密码');
  assert.equal((await next.get('/console/overview')).status, 303, '改密码之前别的页面都打不开');
  assert.match(visibleText((await next.get('/console/password')).body), /首次登录必须修改密码/);
  const changed = await next.submit('/console/password', '/console/password', { current: generated, password: STRONG_PASSWORD, confirm: STRONG_PASSWORD });
  assert.equal(changed.status, 200, visibleText(changed.body));
  assert.match(visibleText(changed.body), /密码已修改，请用新密码重新登录/);
  assert.equal((await next.get('/console/overview')).status, 303, '改完密码就被退出，要用新密码重新登录');
  assert.equal((await next.signIn(admin.name, STRONG_PASSWORD)).status, 303, '新密码能登录');
  assert.equal((await next.get('/console/overview')).status, 200, '用新密码登录后就能用控制台了');
  const shown = JSON.stringify(await hub.accounts()) + visibleText((await next.get('/console/team')).body);
  assert.ok(!shown.includes(generated), '这个初始密码之后在哪里都不再显示');
});

// ---------------------------------------------------------------------------------------------------------------- S03-4

test('S03-4 成员页上改角色：admin 把普通成员改成管理员，他下一次请求就能打开管理页；再改回普通成员，下一次请求就打不开；他原来的网页登录和访问令牌在改前改后都照常有效', SLOW, async (t) => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-m');
  const person = await hub.settle(member);
  const admin = await hub.adminBrowser();
  const page = '/console/team/' + member.id;
  const client = await hub.mcp(await hub.tokenOf(member.name));
  t.after(() => client.close());
  const tokenWorks = async (role: Role): Promise<void> => assert.equal((await client.call('list_task_packs', {})).isError, false, `改成 ${role} 以后，他的访问令牌仍然有效`);
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, '起点：普通成员打不开 ' + path);

  const promoted = await changeRoleOnPage(admin, page, 'admin');
  assert.ok(promoted !== null, '成员页上要有改角色的操作（在页面控件上按“角色”和“管理员”“成员”这几个字找）');
  assert.ok(promoted.status < 400, '改成管理员要成功：' + promoted.status + ' ' + brief(visibleText(promoted.body)));
  assert.equal(await roleOf(hub, member.name), 'admin');
  for (const path of ADMIN_PAGES) assert.equal((await person.get(path)).status, 200, '改成管理员以后，下一次请求就能打开 ' + path + '（没有重新登录）');
  assert.equal((await person.get('/console/me')).status, 200, '他原来的网页登录没有失效');
  await tokenWorks('admin');

  const demoted = await changeRoleOnPage(admin, page, 'user');
  assert.ok(demoted !== null, '成员页上要有改回普通成员的操作');
  assert.ok(demoted.status < 400, '改回普通成员要成功：' + demoted.status + ' ' + brief(visibleText(demoted.body)));
  assert.equal(await roleOf(hub, member.name), 'user');
  for (const path of ADMIN_PAGES) assert.notEqual((await person.get(path)).status, 200, '改回普通成员以后，下一次请求就打不开 ' + path);
  assert.equal((await person.get('/console/me')).status, 200, '他原来的网页登录仍然没有失效');
  await tokenWorks('user');
});

test('S03-4 只剩一位管理员时，用命令和在成员页上都不能把他改成普通成员：输出和页面说明原因，他仍是管理员', SLOW, async (t) => {
  // A Hub of its own, with only its first administrator.
  const hub = await openStoryHub();
  t.after(() => hub.close());
  const refused = await hub.cli(['user', 'set-role', hub.admin.name, 'user']);
  assert.notEqual(refused.code, 0, '要拒绝');
  assert.ok(!/用法：circle-hub/.test(refused.text), `要拒绝并说明原因，而不是打印命令用法：\n${brief(refused.text)}`);
  assert.ok(LAST_ADMIN_REASON.test(refused.text), `输出里要说明原因（只剩一位管理员）：\n${brief(refused.text)}`);
  assert.equal(await roleOf(hub, hub.admin.name), 'admin', '他仍是管理员');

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

test('S03-4 只有管理员能改角色：普通成员的令牌运行 user set-role 被拒绝，他自己的页面上没有改角色的操作，直接提交也被拒绝，角色没变', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-o');
  const refused = await hub.cli(['user', 'set-role', member.name, 'admin'], { token: await hub.tokenOf(member.name) });
  assert.notEqual(refused.code, 0, '要拒绝');
  assert.ok(!/用法：circle-hub/.test(refused.text), `要拒绝并说明身份，而不是打印命令用法：\n${brief(refused.text)}`);
  assert.ok(/管理员/.test(refused.text), `输出里要说明只有管理员能改角色：\n${brief(refused.text)}`);
  assert.equal(await roleOf(hub, member.name), 'user', '他没能用命令把自己改成管理员');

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

// ================================================================================================================ step 04

/** What the sign-in page says for a wrong user name or password: not which of the two it was, and not that an account is disabled. */
const WRONG_LOGIN = /用户名或密码(无效|不对|错误)/;

// ---------------------------------------------------------------------------------------------------------------- S04-1

test('S04-1 输错几次但没到上限：用对的密码照常登录，登录成功后失败次数清零', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-login-c');
  for (let round = 0; round < 2; round++) {
    for (let wrong = 0; wrong < 3; wrong++) assert.equal((await hub.browser().signIn(member.name, `not-the-password-${wrong}`)).status, 401);
    assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 303, `第 ${round + 1} 轮：用对的密码能登录`);
  }
});

// ---------------------------------------------------------------------------------------------------------------- S04-2

/** Signs the new member in with the initial password and tries each password on the change page: every one must be refused and the old password must go on working. */
async function assertRefused(hub: StoryHub, rule: string, member: NewMember, candidates: string[]): Promise<void> {
  const person = hub.browser();
  assert.equal((await person.signIn(member.name, member.initialPassword)).status, 303, `${rule}：起点：初始密码能登录`);
  for (const candidate of candidates) {
    const reply = await person.submit('/console/password', '/console/password', { current: member.initialPassword, password: candidate, confirm: candidate });
    assert.ok(reply.status >= 400 && reply.status < 500, `${rule}：${JSON.stringify(candidate)} 要被拒绝，实际是 ${reply.status}：${visibleText(reply.body).slice(0, 200)}`);
    assert.doesNotMatch(visibleText(reply.body), /密码已修改/, `${rule}：${JSON.stringify(candidate)}`);
  }
  for (const candidate of candidates) {
    assert.equal((await hub.browser().signIn(member.name, candidate)).status, 401, `${rule}：${JSON.stringify(candidate)} 没有被设成密码`);
  }
  assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 303, `${rule}：旧密码仍然有效`);
}

test('S04-2 新密码少于 12 个字符：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '少于 12 个字符', await hub.createMember('synthetic-login-e'), ['Ab3$xY9!qZ', 'Ab3$xY9!qZ7']);
});

test('S04-2 新密码是 12 个以上的同一个字符：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '同一个字符', await hub.createMember('synthetic-login-f'), ['aaaaaaaaaaaa', '777777777777777']);
});

test('S04-2 新密码是简单的连续序列（abcdefghijkl、123456789012）：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '连续序列', await hub.createMember('synthetic-login-g'), ['abcdefghijkl', '123456789012']);
});

test('S04-2 新密码包含自己的用户名：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-login-h');
  await assertRefused(hub, '包含用户名', member, [`${member.name}#Q7r2mK`]);
});

test('S04-2 新密码包含服务名 circle-hub：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '包含 circle-hub', await hub.createMember('synthetic-login-i'), ['circle-hub#Q7r2mK']);
});

test('S04-2 新密码是常见的弱密码（password1234）：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '常见的弱密码', await hub.createMember('synthetic-login-j'), ['password1234']);
});

// ---------------------------------------------------------------------------------------------------------------- S04-3

async function disabledMember(hub: StoryHub, name: string): Promise<NewMember> {
  const member = await hub.createMember(name);
  const stopped = await hub.cli(['user', 'disable', name]);
  assert.equal(stopped.code, 0, brief(stopped.text));
  return member;
}

test('S04-3 账号被停用了：用错误的密码登录，仍然是 401 和通用的提示，看不出账号是不是停用了；停用期间登不进去，恢复启用以后用正确的密码照常登录', SLOW, async () => {
  const hub = await story();
  const stopped = await disabledMember(hub, 'synthetic-login-m');
  const working = await hub.createMember('synthetic-login-n');
  const replies = [
    await hub.browser().signIn(stopped.name, 'not-the-password-1'),
    await hub.browser().signIn(working.name, 'not-the-password-1'),
    await hub.browser().signIn('synthetic-nobody', 'not-the-password-1'),
  ];
  for (const reply of replies) {
    assert.equal(reply.status, 401);
    assert.match(visibleText(reply.body), WRONG_LOGIN);
    assert.doesNotMatch(visibleText(reply.body), /停用/);
  }
  assert.equal(visibleText(replies[0].body), visibleText(replies[1].body), '停用的账号和在用的账号，密码输错时页面上的话一样');
  assert.equal(visibleText(replies[0].body), visibleText(replies[2].body), '停用的账号和不存在的账号，密码输错时页面上的话一样');

  assert.notEqual((await hub.browser().signIn(stopped.name, stopped.initialPassword)).status, 303, '停用期间登不进去');
  const enabled = await hub.cli(['user', 'enable', stopped.name]);
  assert.equal(enabled.code, 0, brief(enabled.text));
  assert.equal((await hub.browser().signIn(stopped.name, stopped.initialPassword)).status, 303, '恢复启用以后照常登录');
});

// ---------------------------------------------------------------------------------------------------------------- S04-4

test('S04-4 浏览器提示证书不受信任：HTTPS 的登录页写出这张证书的 SHA-256 指纹和“确认一次”的说明', SLOW, async () => {
  const hub = await secured();
  const page = await hub.encrypted().get('/console/login');
  assert.equal(page.status, 200);
  const text = visibleText(page.body);
  const shown = fingerprintsIn(text);
  assert.ok(shown.length > 0, `登录页上没有写出 SHA-256 指纹：\n${text}`);
  assert.ok(shown.includes(plainHex(hub.fingerprint)), `登录页写出的指纹不是服务器证书的 ${hub.fingerprint}：${shown.join('、')}`);
  assert.match(text, /确认一次/, '页面要说明“确认一次”');
  assert.match(text, /浏览器/, '页面要说明浏览器第一次打开时确认');
  assert.match(text, /Circle/, '页面要说明 Circle 第一次连接时确认');
});

test('S04-4 登录时的 HTTPS 响应头里没有 Strict-Transport-Security', SLOW, async () => {
  const hub = await secured();
  const person = hub.encrypted();
  const form = await person.get('/console/login');
  assert.equal(form.headers['strict-transport-security'], undefined, '登录页');
  const refused = await person.signIn(hub.adminName, 'not-the-password-1');
  assert.equal(refused.status, 401);
  assert.equal(refused.headers['strict-transport-security'], undefined, '登录失败的回答');
  const signedIn = await person.signIn(hub.adminName, hub.adminPassword);
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers['strict-transport-security'], undefined, '登录成功的回答');
});

test('S04-4 走明文 HTTP 登录时，页面上没有证书指纹和“确认一次”的说明', SLOW, async () => {
  const hub = await secured();
  const text = visibleText((await hub.plain().get('/console/login')).body);
  assert.deepEqual(fingerprintsIn(text), []);
  assert.doesNotMatch(text, /确认一次/);
});
