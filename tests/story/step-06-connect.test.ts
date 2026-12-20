// Step 06, connecting business systems: what the administrator sees when he connects one, and what a member is told when a
// connected system fails later or was never connected. Every test starts its own Hub (one PostgreSQL for the file) and its own
// loopback systems; nothing outside the machine is reached, and every name and address is invented.
//
// The administrator connects a system either with `circle-hub resource add` (the credentials are in the vault first, which is
// how the command takes them) or on the console's page 接入业务系统 (the credentials are typed into the form). A member reads
// the connected system through Circle, that is through the MCP tool start_run of the workflow that reads originals.
//
// A test whose name ends with （今天已有） describes what the Hub does today and must keep doing; the others describe the goal
// and fail until it is built. A fact the goal names is asserted by the words the goal uses.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-06-connect.test.ts
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { ReadManifest } from '../../contracts/src/resources.ts';
import { TrialRecord } from '../../hub/connectors/api.ts';
import { signPack } from '../../hub/runs/packs/testing/builder.ts';
import { REPOSITORY_PACKS, stagePack } from '../../hub/server/testing-real.ts';
import type { TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';
import {
  ACCOUNT, LISTED_OWNER, NAME, PASSWORD, closedOrigin, connectAgile, connectPlm, lacks, listedAsActive, openStory, plmOrigins, pressSystem, readAgile,
  readPlm, readPlmList, resourceAdd, resourceRows, setSecrets, tableRows, type StoryHub, type SystemFormFields, type Systems,
} from './support/story-hub.ts';
import { ENTRY_TEXT, adapterExample, below, connectAdapter, documented, installAdapter, loadHubDoc, manifestPaths, openAdapter, readThroughCircle, runDocumented, signFiles } from './support/hub-doc.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

/** What the administrator types for the synthetic PLM: its two addresses and the account and password it is read with. */
function plmForm(origins: Record<string, string>, password: string = PASSWORD.plm): SystemFormFields {
  return {
    system: 'plm',
    name: NAME.plm,
    origins,
    credentials: { username: 'STORY_PLM_USER', password: 'STORY_PLM_PASS' },
    values: { STORY_PLM_USER: ACCOUNT, STORY_PLM_PASS: password },
  };
}

/** Whether the console's connections page lists a business system of this name as in use. */
async function consoleListsAsActive(story: StoryHub, name: string): Promise<boolean> {
  const page = await (await story.console()).get('/console/connections');
  return tableRows(page.body).some((row) => row.includes(name) && row.includes('启用'));
}

// ------------------------------------------------------------------------------------------------------------------ S06-1

test('S06-1 地址填错，或那个系统连不上：circle-hub resource add 被拒绝，输出说明连不上，资源列表里没有显示成已接入', async (t) => {
  const { story } = await openStory(t, { postgres });
  const dead = await closedOrigin();
  await setSecrets(story, 'STORY_PLM', PASSWORD.plm);
  const added = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: { 'plm-oauth': dead, 'plm-api': dead } }));
  assert.notEqual(added.code, 0, `添加应当被拒绝，实际输出：\n${added.text}`);
  assert.match(added.text, /连不上/, '输出要说明连不上');
  assert.doesNotMatch(added.text, /已添加资源/, '被拒绝的添加不能说已添加');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '资源列表里不能把它显示成启用');
});

test('S06-1 地址填错，或那个系统连不上：控制台点「接入」，页面当场说明连不上，不会显示已接入', async (t) => {
  const { story } = await openStory(t, { postgres });
  const dead = await closedOrigin();
  const web = await story.console();
  const pressed = await pressSystem(web, 'add', plmForm({ 'plm-oauth': dead, 'plm-api': dead }));
  assert.match(pressed.text, /连不上/, `页面要当场说明连不上：${pressed.main.slice(0, 700)}`);
  assert.doesNotMatch(pressed.text, /已接入业务系统|已添加资源/, '页面不能说已接入');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '资源列表里不能把它显示成启用');
  assert.equal(await consoleListsAsActive(story, NAME.plm), false, '连接页里不能把它显示成启用');
});

test('S06-1 只有数据地址填错（登录那个地址是对的）：控制台点「接入」，页面同样当场说明连不上', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const web = await story.console();
  const pressed = await pressSystem(web, 'add', plmForm({ 'plm-oauth': systems.plmLogin.origin, 'plm-api': await closedOrigin() }));
  assert.match(pressed.text, /连不上/, `页面要当场说明连不上：${pressed.main.slice(0, 700)}`);
  assert.doesNotMatch(pressed.text, /已接入业务系统|已添加资源/, '页面不能说已接入');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '资源列表里不能把它显示成启用');
});

test('S06-1 地址填错被拒绝以后，改对地址再添加就接入成功：被拒绝的那次没有留下东西，成员读得到', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await setSecrets(story, 'STORY_PLM', PASSWORD.plm);
  const dead = await closedOrigin();
  const wrong = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: { 'plm-oauth': dead, 'plm-api': dead } }));
  assert.notEqual(wrong.code, 0, `填错的地址应当被拒绝，实际输出：\n${wrong.text}`);
  const fixed = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: plmOrigins(systems) }));
  assert.equal(fixed.code, 0, `改对地址再添加应当成功，实际输出：\n${fixed.text}`);
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), true, '接入成功以后列表里是启用的');
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, false, told.said);
});

test('S06-1 点「尝试连接」时那个系统连不上：页面逐项说明连不上，不会添加系统（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const web = await story.console();
  const tried = await pressSystem(web, 'tryConnect', plmForm({ 'plm-oauth': systems.plmLogin.origin, 'plm-api': await closedOrigin() }));
  assert.equal(tried.status, 200);
  assert.match(tried.text, /尝试连接结果/);
  const rows = tableRows(tried.page);
  const products = rows.find((row) => row.includes('/plmquery/product/all/'));
  assert.ok(products, '报告要逐项列出系统声明的读取');
  assert.match(products, /连不上/, '每个读到不了的项都说明连不上');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '尝试连接不添加系统');
});

// ------------------------------------------------------------------------------------------------------------------ S06-2

test('S06-2 账号或密码不对：circle-hub resource add 被拒绝，输出说明登录失败，那个系统只收到一次登录请求', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await setSecrets(story, 'STORY_PLM', 'Wrong#Pass000');
  const logins = systems.plmLogin.logins;
  const added = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: plmOrigins(systems) }));
  assert.notEqual(added.code, 0, `添加应当被拒绝，实际输出：\n${added.text}`);
  assert.match(added.text, /登录失败/, '输出要说明登录失败');
  assert.doesNotMatch(added.text, /已添加资源/, '被拒绝的添加不能说已添加');
  assert.equal(systems.plmLogin.logins - logins, 1, 'Hub 只发一次登录请求，不重试，免得把账号锁住');
  assert.ok(!added.text.includes('Wrong#Pass000'), '输出里不出现输错的密码');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '资源列表里不能把它显示成启用');
});

test('S06-2 账号或密码不对：控制台点「接入」，页面当场说明登录失败，那个系统只收到一次登录请求', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const web = await story.console();
  const logins = systems.plmLogin.logins;
  const pressed = await pressSystem(web, 'add', plmForm(plmOrigins(systems), 'Wrong#Pass000'));
  assert.match(pressed.text, /登录失败/, `页面要当场说明登录失败：${pressed.main.slice(0, 700)}`);
  assert.doesNotMatch(pressed.text, /已接入业务系统|已添加资源/, '页面不能说已接入');
  assert.equal(systems.plmLogin.logins - logins, 1, 'Hub 只发一次登录请求，不重试，免得把账号锁住');
  assert.ok(!pressed.page.includes('Wrong#Pass000'), '页面上不出现输错的密码');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '资源列表里不能把它显示成启用');
  assert.equal(await consoleListsAsActive(story, NAME.plm), false, '连接页里不能把它显示成启用');
});

test('S06-2 密码填错被拒绝以后，更正密码再添加就接入成功：被拒绝的那次没有留下东西，成员读得到', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await setSecrets(story, 'STORY_PLM', 'Wrong#Pass000');
  const wrong = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: plmOrigins(systems) }));
  assert.notEqual(wrong.code, 0, `输错密码应当被拒绝，实际输出：\n${wrong.text}`);
  const corrected = await story.circleHub(['secret', 'set', '--name', 'STORY_PLM_PASS', '--digest', 'STORY_PLM_PASS=sha512_base64', '--reason', '故事测试：更正密码'], { secrets: { STORY_PLM_PASS: PASSWORD.plm } });
  assert.equal(corrected.code, 0, corrected.text);
  const fixed = await story.circleHub(resourceAdd({ system: 'plm', name: NAME.plm, prefix: 'STORY_PLM', origins: plmOrigins(systems) }));
  assert.equal(fixed.code, 0, `更正密码再添加应当成功，实际输出：\n${fixed.text}`);
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), true, '接入成功以后列表里是启用的');
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, false, told.said);
});

test('S06-2 点「尝试连接」时账号或密码不对：页面说明登录失败，同样的凭据不会再发登录请求（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const web = await story.console();
  const form = plmForm(plmOrigins(systems), 'Wrong#Pass000');
  const logins = systems.plmLogin.logins;
  const first = await pressSystem(web, 'tryConnect', form);
  assert.match(first.text, /登录失败/);
  assert.equal(systems.plmLogin.logins - logins, 1, '第一次只发一次登录请求');
  const again = await pressSystem(web, 'tryConnect', form);
  assert.match(again.text, /登录失败/, '再点一次，页面仍说明这组凭据登录失败过');
  assert.equal(systems.plmLogin.logins - logins, 1, '同样的凭据不会再发登录请求');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), false, '尝试连接不添加系统');
});

// ------------------------------------------------------------------------------------------------------------------ S06-3

/** A connected PLM that a member has read once, and then its password is changed by someone else. */
async function plmWithChangedPassword(story: StoryHub, systems: Systems) {
  await connectPlm(story, systems);
  const member = await story.member('synthetic-member-a', ['source-read']);
  assert.equal((await readPlm(story, member)).isError, false, '改密码之前成员读得到');
  systems.plmLogin.setPassword('Changed#Pass999');
  systems.plmLogin.expireTokens();
  return member;
}

const LOGIN_FAILED_FACTS = {
  '是哪个系统（PLM）': /PLM/,
  '登录失败': /登录失败/,
  '要管理员': /管理员/,
  '更新账号': /更新|重新设置|重设|修改/,
};

test('S06-3 以后某个系统的密码过期或被人改了：成员用到它时，回答说明是哪个系统登录失败、要管理员更新账号', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const member = await plmWithChangedPassword(story, systems);
  const told = await readPlm(story, member);
  assert.equal(told.isError, true);
  assert.deepEqual(lacks(told.said, LOGIN_FAILED_FACTS), [], `回答没有说明这些事实。成员看到的回答：\n${told.said}`);
});

test('S06-3 管理员还没更新账号之前，成员再次用到这个系统：回答仍然说明是哪个系统登录失败、要管理员更新账号', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const member = await plmWithChangedPassword(story, systems);
  assert.equal((await readPlm(story, member)).isError, true);
  const again = await readPlm(story, member);
  assert.equal(again.isError, true);
  assert.deepEqual(lacks(again.said, LOGIN_FAILED_FACTS), [], `回答没有说明这些事实。成员看到的回答：\n${again.said}`);
});

test('S06-3 密码被改以后，Hub 不会反复登录：第二次读取不再向那个系统发登录请求（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const member = await plmWithChangedPassword(story, systems);
  assert.equal((await readPlm(story, member)).isError, true);
  const logins = systems.plmLogin.logins;
  assert.equal((await readPlm(story, member)).isError, true, '管理员还没更新，仍读不到');
  assert.equal(systems.plmLogin.logins, logins, '登录失败以后，在管理员更新账号之前不再发登录请求');
});

test('S06-3 管理员在 Hub 上更新账号密码以后，同样的读取恢复正常（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const member = await plmWithChangedPassword(story, systems);
  assert.equal((await readPlm(story, member)).isError, true);
  const updated = await story.circleHub(['secret', 'set', '--name', 'STORY_PLM_PASS', '--digest', 'STORY_PLM_PASS=sha512_base64', '--reason', '故事测试：更新密码'], { secrets: { STORY_PLM_PASS: 'Changed#Pass999' } });
  assert.equal(updated.code, 0, updated.text);
  const again = await readPlm(story, member);
  assert.equal(again.isError, false, again.said);
});

// ------------------------------------------------------------------------------------------------------------------ S06-4

test('S06-4 公司没有某个系统、或暂时不连：成员用到它时，回答说明 Hub 里没有连这个系统、要管理员配置，别的系统不受影响（今天已有）', async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  await connectAgile(story, systems);
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, true);
  assert.deepEqual(
    lacks(told.said, {
      '说的是哪类系统（PLM）': /plm/i,
      'Hub 里没有连这个系统': /没有连|没连|还没连|未连接|没有能读|没有接入|未接入/,
      '要管理员': /管理员/,
      '要配置': /配置/,
    }),
    [],
    `回答没有说明这些事实。成员看到的回答：\n${told.said}`,
  );
  assert.doesNotMatch(told.said, /无权限/, '没连不是没有权限');
  const other = await readAgile(story, member);
  assert.equal(other.isError, false, '连着的敏捷平台照常读得到');
});

// ------------------------------------------------------------------------------------------------------------------ S06-5

// S06-5, the company has another data system to connect, one that is not among the four. He loads the Hub's own documentation skill in
// Circle, develops the connection (the adapter) of that system by the general document in it, installs it on the Hub, and from then on uses
// the system like the four. The tests take the example out of the skill's reference document as it is printed (its pack.json and
// system.json, and the commands of its steps), publish and connect it the way the reference says, and then read through it as one reads the
// four. Nothing is written by hand. Where a printed step does not run, its test says so, and the tests after it go on with what the step
// would have produced (the signed manifest, an environment the Hub takes), so that one broken step does not hide what comes next. The
// company's own system is a loopback system that answers the example's one route with invented content. See support/hub-doc.ts.

test('S06-5 Hub 自带教人开发系统接入的文档技能：成员在 Circle 里载入它，读得到通用的系统接入文档，文档里有 pack.json 和 system.json 的例子', async (t) => {
  const { story } = await openStory(t, { postgres });
  const doc = await loadHubDoc(await story.mcp(await story.member('synthetic-member-a', [])));
  assert.equal(doc.listed.kind, 'skill');
  const example = adapterExample(doc);
  assert.equal(example.kind, 'system', '例子是一个业务系统接入包');
});

test('S06-5 照着文档开发系统接入：文档里让开发者运行的签名命令，在照例子建好的接入目录里运行得了，pack.json 随之列出文件', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  const sign = documented(adapter, /\bsign\b/);
  const done = await runDocumented(adapter.story, sign, { cwd: adapter.dev.root });
  assert.equal(done.code, 0, '文档里的命令 ' + sign.text + ' 在照例子建好的包目录里照着执行：\n' + done.text);
  assert.ok((await manifestPaths(adapter.dev.dir)).includes('system.json'), '签名以后 pack.json 要列出 system.json');
});

test('S06-5 照着开发的接入装到 Hub 上：文档里的 pack publish 命令先试运行，校验正确，再发布成功，包列表里有它', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await signFiles(adapter.dev.dir);
  const publishes = adapter.commands.filter((command) => /^circle-hub pack publish\b/.test(command.text));
  assert.ok(publishes.length > 0, '文档里没有 pack publish 的命令');
  for (const command of publishes) {
    const done = await runDocumented(adapter.story, command, { words: below(adapter.dev.root, command.words) });
    assert.equal(done.code, 0, '文档里的命令 ' + command.text + ' 照着执行：\n' + done.text);
  }
  const listed = await adapter.story.circleHub(['pack', 'list']);
  assert.ok(listed.stdout.some((line) => line.startsWith(adapter.example.id + '@')), '包列表里要有装上的系统接入：\n' + listed.text);
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（接入）：文档里写的 resource add 命令，只把示例地址换成那个系统的真实地址，照着执行就接入成功', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter);
  assert.equal(connected.run.code, 0, '文档里的命令 ' + connected.add.text + ' 换上真实地址照着执行：\n' + connected.run.text);
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（接入）：接入后资源列表里显示启用，控制台的连接页也列出它', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter, { environment: 'test' });
  assert.equal(connected.run.code, 0, '接入没有成功：\n' + connected.run.text);
  assert.equal(listedAsActive(await adapter.story.circleHub(['resource', 'list']), connected.name), true, '资源列表里要显示成启用');
  assert.equal(await consoleListsAsActive(adapter.story, connected.name), true, '连接页里要显示成启用');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（当场验证）：地址填错，resource add 被拒绝，输出说明连不上，资源列表里没有显示成已接入', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter, { origin: await closedOrigin(), environment: 'test' });
  assert.notEqual(connected.run.code, 0, '添加应当被拒绝，实际输出：\n' + connected.run.text);
  assert.match(connected.run.text, /连不上/, '输出要说明连不上');
  assert.doesNotMatch(connected.run.text, /已添加资源/, '被拒绝的添加不能说已添加');
  assert.equal(listedAsActive(await adapter.story.circleHub(['resource', 'list']), connected.name), false, '资源列表里不能把它显示成启用');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（控制台）：在控制台的「接入业务系统」页选它、填地址、点「接入」，接入成功', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const web = await adapter.story.console();
  const name = '合成内部知识系统';
  const pressed = await pressSystem(web, 'add', { system: adapter.example.id, name, origins: { [adapter.example.system.roles[0].name]: adapter.company.origin }, credentials: {}, values: {} });
  assert.match(pressed.text, /已接入业务系统|已添加资源/, '页面要说接入成功：' + pressed.main.slice(0, 700));
  assert.equal(listedAsActive(await adapter.story.circleHub(['resource', 'list']), name), true, '资源列表里要显示成启用');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（尝试连接）：控制台点「尝试连接」，页面逐项列出这个系统声明的读取，不会添加系统', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const web = await adapter.story.console();
  const name = '合成内部知识系统';
  const tried = await pressSystem(web, 'tryConnect', { system: adapter.example.id, name, origins: { [adapter.example.system.roles[0].name]: adapter.company.origin }, credentials: {}, values: {} });
  assert.equal(tried.status, 200);
  assert.match(tried.text, /尝试连接结果/);
  assert.ok(tableRows(tried.page).some((row) => row.includes(adapter.example.system.routes[0].path)), '报告要逐项列出系统声明的读取：' + tried.main.slice(0, 700));
  assert.equal(listedAsActive(await adapter.story.circleHub(['resource', 'list']), name), false, '尝试连接不添加系统');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（管理员核对）：文档里写的 resource show 和 resource read 命令照着执行，读得到那个系统里的条目', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter, { environment: 'test' });
  assert.equal(connected.run.code, 0, '接入没有成功：\n' + connected.run.text);
  const failed: string[] = [];
  for (const pattern of [/^circle-hub resource show\b/, /^circle-hub resource read\b/]) {
    const command = documented(adapter, pattern);
    const done = await runDocumented(adapter.story, command);
    if (done.code !== 0) failed.push(command.text + '\n  -> 退出码 ' + done.code + '：' + done.text);
  }
  assert.deepEqual(failed, [], '文档里的这些命令照着执行不成功');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（只读）：管理员试读以后，那个系统收到的请求全是 GET，Hub 不往里写', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter, { environment: 'test' });
  assert.equal(connected.run.code, 0, '接入没有成功：\n' + connected.run.text);
  const id = await adapter.story.resourceId(connected.name);
  const read = await adapter.story.circleHub(['resource', 'read', id, adapter.example.system.reads[0].name, adapter.key]);
  assert.equal(read.code, 0, '试读没有成功：\n' + read.text);
  assert.ok(adapter.company.requests.some((request) => request.path.endsWith('/' + adapter.key)), '那个系统要收到读这一条的请求');
  assert.deepEqual([...new Set(adapter.company.requests.map((request) => request.method))], ['GET'], 'Hub 只向那个系统发读取请求');
});

test('S06-5 装到 Hub 上以后和已有的系统一样用（成员读）：成员的 Circle 读得到那个系统里的条目，和读 PLM 一样', { timeout: 120_000 }, async (t) => {
  const adapter = await openAdapter(t, postgres);
  await installAdapter(adapter);
  const connected = await connectAdapter(adapter, { environment: 'test' });
  assert.equal(connected.run.code, 0, '接入没有成功：\n' + connected.run.text);
  const external = adapter.example.system.reads[0].external + ':' + adapter.key;
  const told = await readThroughCircle(adapter.story, adapter.member, external);
  assert.notEqual(told.slot, null, '成员读不到：' + told.said);
  assert.equal(told.isError, false, told.said);
  assert.ok(told.content.includes(ENTRY_TEXT), '成员读到的原件里要有那个系统里的内容：\n' + told.content);
});

// ------------------------------------------------------------------------------------------------------------------ S06-6

// S06-6, a check of a connection asks only what a read can ask. The defect list of the PLM does not page, and each of its conditions is
// optional, but a read always gives at least one: asked with none, the real service answered with a list larger than the route allowed,
// and the check that moves a resource to a newer version of the pack failed on it. The pack says in its declaration of the route that
// the query has at least one member, and the Hub's checks (circle-hub resource add, the console's 尝试连接, and the check that runs when
// a newer version of the pack is loaded) do not make up a request that the pack never makes. The next version of the pack is the
// repository's own pack with its version raised, so the declaration tried here is the one the repository ships.

/** The repository's plm pack as the next version of itself: its files copied to a scratch folder, the version raised by one, the manifest signed again. */
async function nextPlmVersion(t: { after(fn: () => Promise<void>): void }): Promise<{ dir: string; version: string }> {
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-story-plm-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const staged = await stagePack(join(REPOSITORY_PACKS, 'system', 'plm'), scratch);
  const [major, minor, patch] = (JSON.parse(await readFile(join(staged, 'pack.json'), 'utf8')) as { version: string }).version.split('.').map(Number);
  const version = `${major}.${minor}.${patch + 1}`;
  await signPack(staged, { version });
  return { dir: staged, version };
}

/** The records the Hub keeps of its checks of a connection (one for each, 尝试读取), oldest first. */
async function trialReports(story: StoryHub): Promise<TrialRecord[]> {
  const found = await story.hub.records.store.find({ kind: 'action', key: 'action.kind', value: 'trial' });
  return found.items.map((record) => TrialRecord.parse(record.body));
}

test('S06-6 连接验证不替 PLM 拟出一次没有条件的缺陷列表请求：添加、尝试连接和载入新版本时的验证都没有要整个缺陷列表，资源照常换到新版本，成员读得到', { timeout: 180_000 }, async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const asked = (path: string) => systems.plm.requests.filter((request) => request.method === 'GET' && request.path === path);

  // 1. The administrator connects the system.
  await connectPlm(story, systems);
  const afterAdd = asked('/plmquery/product/all/').length;
  assert.ok(afterAdd >= 1, '添加时 Hub 要做连接验证：向 PLM 读了产品列表');

  // 2. He presses 尝试连接 on the console.
  const tried = await pressSystem(await story.console(), 'tryConnect', plmForm(plmOrigins(systems)));
  assert.equal(tried.status, 200);
  const afterTry = asked('/plmquery/product/all/').length;
  assert.ok(afterTry > afterAdd, '尝试连接要向 PLM 读产品列表');

  // 3. He loads the next version of the pack: the Hub checks the connection with the addresses and keys the resource has, and moves it.
  const next = await nextPlmVersion(t);
  const loaded = await story.circleHub(['pack', 'publish', next.dir]);
  assert.equal(loaded.code, 0, `载入新版本应当成功，没有资源留在旧版本上：\n${loaded.text}`);
  assert.ok(asked('/plmquery/product/all/').length > afterTry, '换版本之前 Hub 要做连接验证：向 PLM 读产品列表');

  // The three checks did not ask the system for its defect list without a condition, and each one's record says the route was not tried.
  const everything = asked('/plmquery/bug/').filter((request) => Object.keys(request.query).length === 0);
  assert.equal(everything.length, 0, '三次验证里 Hub 向 PLM 要了没有条件的缺陷列表，应答是整个缺陷列表');
  const reports = await trialReports(story);
  assert.ok(reports.length >= 3, `添加、尝试连接和换版本各留一条尝试读取的记录，实际 ${reports.length} 条`);
  for (const report of reports) {
    const list = report.routes.find((route) => route.route === 'bug-list');
    assert.equal(list?.tried, false, '缺陷列表这一条路由要写成没有尝试');
    const products = report.routes.find((route) => route.route === 'products');
    assert.deepEqual([products?.tried, products?.ok], [true, true], '产品列表不要条件，验证用它证明登录和凭据有效');
  }

  // The resource names the new version and is in use, and a member reads through it: one defect, and the list with a condition.
  const listing = await story.circleHub(['resource', 'list']);
  assert.equal(resourceRows(listing).find((cells) => cells[0] === NAME.plm)?.[1], `plm@${next.version}`, '资源已经换到新版本');
  assert.equal(listedAsActive(listing, NAME.plm), true, '换了版本的资源仍是启用的');
  const member = await story.member('synthetic-member-a', ['source-read']);
  const told = await readPlm(story, member);
  assert.equal(told.isError, false, told.said);
  const list = await readPlmList(story, member, `assignedTo=${LISTED_OWNER}`);
  assert.equal(list.isError, false, list.said);
  assert.deepEqual(asked('/plmquery/bug/').map((request) => request.query), [{ assignedTo: LISTED_OWNER }], '成员读缺陷列表，带着条件发出，只发一次');
});

// ------------------------------------------------------------------------------------------------------------------ S06-7

// S06-7, a load does not take away what members read through. A resource names the version of the system pack it was made from. When
// a newer version is loaded the Hub moves the resource to it after a connection check with the addresses and keys the resource has;
// when that check cannot pass (the system does not answer at this moment, a password was changed) the resource stays where it is, and
// until it is moved, or the version it names is withdrawn, it goes on reading through the content it was configured with (B04 R[1]).
// On 2026-12-20 the resource that reads the PLM stayed on the version before a load, and every read through it failed until the next
// version was loaded.

/** The versions of a system pack the reads through a resource ran through, in the order the reads were made: the manifest of a read names the pack it ran in. */
async function readThrough(story: StoryHub, resource: string): Promise<string[]> {
  const found = await story.hub.records.store.find({ kind: 'action', key: 'connectors.resource', value: resource });
  return found.items.map((record) => ReadManifest.parse(record.body)).map((manifest) => `${manifest.system_pack.id}@${manifest.system_pack.version}`);
}

test('S06-7 载入新版本时资源的连接验证没有通过：载入照常完成，资源仍是旧版本、仍是启用的，成员读到的和以前一样；旧版本被撤回以后读不到，原因消除后再载入，资源换到新版本，读取经新版本', { timeout: 240_000 }, async (t) => {
  const { story, systems } = await openStory(t, { postgres });
  const products = '/plmquery/product/all/';
  const asked = () => systems.plm.requests.filter((request) => request.method === 'GET' && request.path === products).length;
  const row = async () => resourceRows(await story.circleHub(['resource', 'list'])).find((cells) => cells[0] === NAME.plm);
  await connectPlm(story, systems);
  const resource = await story.resourceId(NAME.plm);
  const member = await story.member('synthetic-member-a', ['source-read']);
  const made = (await row())?.[1] ?? '';
  assert.match(made, /^plm@/, '准备：资源是用 plm 的一个版本做的');
  const before = await readPlm(story, member);
  assert.equal(before.isError, false, before.said);

  // 1. The system does not answer the check of the next version: the load is done, the resource is still on the version it was made from.
  systems.unavailable.add(products);
  const checked = asked();
  const next = await nextPlmVersion(t);
  const loaded = await story.circleHub(['pack', 'publish', next.dir]);
  assert.ok(asked() > checked, '换版本之前 Hub 要做连接验证：向 PLM 读产品列表，PLM 没有答');
  const packs = await story.circleHub(['pack', 'list']);
  assert.ok(packs.stdout.some((line) => line.startsWith(`plm@${next.version}\t`)), `新版本已经载入：\n${packs.text}`);
  const stayed = await row();
  assert.equal(stayed?.[1], made, '没换成的资源仍是它原来绑定的版本');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), true, '仍是启用的');
  // The load ran in a command of its own, and the server still holds its answer about the pack from the first read for 5 s. Let that lapse, as the
  // seconds before a member's next read do: otherwise this read is served from it and never reaches the digest the resource was configured with.
  story.later();
  const during = await readPlm(story, member);
  assert.equal(during.isError, false, `资源仍是启用的，成员读到的和以前一样：\n${during.said}`);
  assert.deepEqual(await readThrough(story, resource), [made, made], '两次读取都经过资源做成时的版本');
  assert.ok(loaded.text.includes(NAME.plm), `输出里要写明这个没换成的资源：\n${loaded.text}`);
  assert.equal(loaded.code, 0, `资源还读得到，命令不以退出码 1 结束：\n${loaded.text}`);

  // 2. The version the resource was made from is withdrawn. No command withdraws a version (there is no retire command): the decision is
  // recorded as the acceptance tests of withdrawal record it. Reads through the resource stop, and no read goes through that version.
  const records = story.hub.records;
  await records.authorizations.revoke(story.admin.principal, { permission: 'publish', subject: (await records.authorizations.ownerOf('plm'))!, object: made, note: '故事测试：撤回旧版本' });
  story.later();
  const withdrawn = await readPlm(story, member);
  assert.equal(withdrawn.isError, true, `旧版本撤回以后，经这个资源读不到：\n${withdrawn.said}`);
  assert.deepEqual(await readThrough(story, resource), [made, made], '撤回以后没有再经旧版本读');
  // The folder is loaded again while the system still does not answer: the resource is now left on a version that does not work, and the
  // command says so by its exit code.
  const stranded = await story.circleHub(['pack', 'publish', next.dir]);
  assert.ok(stranded.text.includes(NAME.plm), `输出里要写明这个没换成的资源：\n${stranded.text}`);
  assert.equal(stranded.code, 1, `资源停在读不了的版本上，发布已经完成，命令以退出码 1 结束：\n${stranded.text}`);

  // 3. The system answers again and the administrator loads the same folder: the resource moves to the new version, and reads go through it.
  systems.unavailable.delete(products);
  const again = await story.circleHub(['pack', 'publish', next.dir]);
  assert.equal(again.code, 0, `原因消除以后再载入应当成功，资源换到新版本：\n${again.text}`);
  assert.equal((await row())?.[1], `plm@${next.version}`, '资源换到了新版本');
  assert.equal(listedAsActive(await story.circleHub(['resource', 'list']), NAME.plm), true, '换了版本的资源仍是启用的');
  const after = await readPlm(story, member);
  assert.equal(after.isError, false, after.said);
  assert.deepEqual(await readThrough(story, resource), [made, made, `plm@${next.version}`], '换版本以后的读取经新版本');
});
