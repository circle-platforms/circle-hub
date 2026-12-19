// Story step 04, the first sign-in, as acceptance tests of the target effects (the owner's page, one case per test; every test
// name starts with its case number).
//
//   S04-1  the password is wrong        S04-2  the new password is too simple
//   S04-3  the account was disabled     S04-4  the browser says the certificate is not trusted
//
// The Hub is the real one assembled in-process on a temporary PostgreSQL; people sign in through the console's own pages, and
// the administrator disables accounts with `circle-hub user disable`. The certificate page is a Hub that also serves its
// built-in HTTPS on the loopback address. Synthetic names and passwords only.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { brief, visibleText, type Reply } from './support/s02-04/browser.ts';
import { STRONG_PASSWORD, openStoryHub, type NewMember, type StoryHub } from './support/s02-04/hub.ts';
import { fingerprintsIn, openHttpsHub, plainHex, type HttpsHub } from './support/s02-04/https.ts';

/** A hang is caught by the test's own timeout: every test here opens a Hub, an installer run or a deploy flow. */
const SLOW = { timeout: 240_000 } as const;

let storyHub: Promise<StoryHub> | undefined;
const story = (): Promise<StoryHub> => (storyHub ??= openStoryHub());
let httpsHub: Promise<HttpsHub> | undefined;
const secured = (): Promise<HttpsHub> => (httpsHub ??= openHttpsHub());
after(async () => {
  await (await storyHub?.catch(() => undefined))?.close();
  await (await httpsHub?.catch(() => undefined))?.close();
});

/** What the sign-in page says for a wrong user name or password: not which of the two it was, and not that an account is disabled. */
const WRONG_LOGIN = /用户名或密码(无效|不对|错误)/;

/** Wrong passwords until the sign-in refuses to try any more; how many were answered as wrong before that. */
async function wrongAttemptsBeforeLock(hub: StoryHub, name: string): Promise<{ wrong: number; locked: Reply }> {
  for (let wrong = 0; wrong < 30; wrong++) {
    const reply = await hub.browser().signIn(name, `not-the-password-${wrong}`);
    if (reply.status === 429) return { wrong, locked: reply };
    assert.equal(reply.status, 401, `wrong password number ${wrong + 1}`);
  }
  assert.fail('连续输错三十次，登录页还没有要求等一等');
}

// ---------------------------------------------------------------------------------------------------------------- S04-1

test('S04-1 密码输错：页面提示用户名或密码不对（401）；用户名不存在时页面上的话一样，看不出账号存不存在', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-a');
  const wrong = await hub.browser().signIn(member.name, 'not-the-password-1');
  assert.equal(wrong.status, 401);
  assert.match(visibleText(wrong.body), WRONG_LOGIN);
  const nobody = await hub.browser().signIn('synthetic-nobody', 'not-the-password-1');
  assert.equal(nobody.status, 401);
  assert.equal(visibleText(nobody.body), visibleText(wrong.body), '用户名不存在和密码输错的提示一样');
});

test('S04-1 连续输错很多次：登录页要求等一等（429），提示 15 分钟后再试；这时用对的密码也要等', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-b');
  const { locked } = await wrongAttemptsBeforeLock(hub, member.name);
  assert.match(visibleText(locked.body), /15 分钟/, '提示 15 分钟后再试');
  const right = await hub.browser().signIn(member.name, member.initialPassword);
  assert.equal(right.status, 429, '锁住期间用对的密码也不能登录');
  assert.match(visibleText(right.body), /15 分钟/);
});

test('S04-1 输错几次但没到上限：用对的密码照常登录，登录成功后失败次数清零', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-c');
  for (let round = 0; round < 2; round++) {
    for (let wrong = 0; wrong < 3; wrong++) assert.equal((await hub.browser().signIn(member.name, `not-the-password-${wrong}`)).status, 401);
    assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 303, `第 ${round + 1} 轮：用对的密码能登录`);
  }
});

// ---------------------------------------------------------------------------------------------------------------- S04-2

/** The requirements the change-password page must spell out, one by one, each as the words a person would look for. */
const REQUIREMENTS: { rule: string; written: RegExp }[] = [
  { rule: '长度 12 到 256 个字符', written: /12[\s\S]{0,12}256/ },
  { rule: '不能全是同一个字符', written: /(相同|同一个?|同样|重复)[^，。；、\s]{0,8}(字符|字母|数字)|(字符|字母|数字)[^，。；、\s]{0,6}重复|一个字符/ },
  { rule: '不能是简单的连续序列', written: /连续|顺序|序列|递增|递减/ },
  { rule: '不能包含自己的用户名', written: /用户名|账号名|账户名|登录名/ },
  { rule: '不能包含服务名 circle-hub', written: /circle-hub/i },
  { rule: '不能是常见的弱密码', written: /常见|常用|弱密码|简单密码/ },
];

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

test('S04-2 新密码太简单：改密码页上逐条写明了密码的要求', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-d');
  const person = hub.browser();
  assert.equal((await person.signIn(member.name, member.initialPassword)).status, 303);
  const page = await person.get('/console/password');
  assert.equal(page.status, 200);
  const text = visibleText(page.body);
  const missing = REQUIREMENTS.filter((requirement) => !requirement.written.test(text)).map((requirement) => requirement.rule);
  assert.deepEqual(missing, [], `改密码页上没有写明这些要求：${missing.join('、')}\n页面上的字：${text}`);
});

test('S04-2 新密码少于 12 个字符：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '少于 12 个字符', await hub.createMember('synthetic-member-e'), ['Ab3$xY9!qZ', 'Ab3$xY9!qZ7']);
});

test('S04-2 新密码是 12 个以上的同一个字符：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '同一个字符', await hub.createMember('synthetic-member-f'), ['aaaaaaaaaaaa', '777777777777777']);
});

test('S04-2 新密码是简单的连续序列（abcdefghijkl、123456789012）：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '连续序列', await hub.createMember('synthetic-member-g'), ['abcdefghijkl', '123456789012']);
});

test('S04-2 新密码包含自己的用户名：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-h');
  await assertRefused(hub, '包含用户名', member, [`${member.name}#Q7r2mK`]);
});

test('S04-2 新密码包含服务名 circle-hub：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '包含 circle-hub', await hub.createMember('synthetic-member-i'), ['circle-hub#Q7r2mK']);
});

test('S04-2 新密码是常见的弱密码（password1234）：被拒绝，密码没有被改掉', SLOW, async () => {
  const hub = await story();
  await assertRefused(hub, '常见的弱密码', await hub.createMember('synthetic-member-j'), ['password1234']);
});

test('S04-2 系统生成的初始密码不受这些规则检查：单字用户名的账号，生成的密码里难免含有用户名，照样建得成、登得进', SLOW, async () => {
  const hub = await story();
  const roster = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
  let containing = 0;
  for (const name of roster) {
    const member = await hub.createMember(name);
    assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 303, `账号 ${name} 的初始密码要能登录`);
    if (member.initialPassword.includes(name)) containing += 1;
    if (containing >= 2) return;
  }
  assert.fail('三十六个账号里没有两个的初始密码含有自己的用户名：这个检查分不出来');
});

test('S04-2 一个合格的密码被接受：改完用新密码登录，初始密码作废', SLOW, async () => {
  const hub = await story();
  const member = await hub.createMember('synthetic-member-k');
  const person = hub.browser();
  assert.equal((await person.signIn(member.name, member.initialPassword)).status, 303);
  const changed = await person.submit('/console/password', '/console/password', { current: member.initialPassword, password: STRONG_PASSWORD, confirm: STRONG_PASSWORD });
  assert.equal(changed.status, 200, visibleText(changed.body));
  assert.match(visibleText(changed.body), /密码已修改/);
  const next = await hub.browser().signIn(member.name, STRONG_PASSWORD);
  assert.equal(next.status, 303);
  assert.equal(next.headers.location, '/console/overview', '用户登录后进总览，不再被要求改密码');
  assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 401, '初始密码作废');
});

// ---------------------------------------------------------------------------------------------------------------- S04-3

const DISABLED = '无权限：这个账号已停用。请联系管理员。';

async function disabledMember(hub: StoryHub, name: string): Promise<NewMember> {
  const member = await hub.createMember(name);
  const stopped = await hub.cli(['user', 'disable', name]);
  assert.equal(stopped.code, 0, brief(stopped.text));
  return member;
}

test('S04-3 账号被停用了：用正确的密码登录，页面（403）说明账号已停用、请联系管理员，也没有登录成功', SLOW, async () => {
  const hub = await story();
  const member = await disabledMember(hub, 'synthetic-member-l');
  const person = hub.browser();
  const reply = await person.signIn(member.name, member.initialPassword);
  assert.equal(reply.status, 403, visibleText(reply.body));
  assert.ok(visibleText(reply.body).includes(DISABLED), `页面上要写“${DISABLED}”：${visibleText(reply.body)}`);
  assert.equal(person.session, undefined, '没有给他登录的会话');
  assert.equal((await person.get('/console/me')).status, 303, '仍然在登录页外面');
});

test('S04-3 账号被停用了：用错误的密码登录，仍然是 401 和通用的提示，看不出账号是不是停用了', SLOW, async () => {
  const hub = await story();
  const stopped = await disabledMember(hub, 'synthetic-member-m');
  const working = await hub.createMember('synthetic-member-n');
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
});

test('S04-3 停用的账号即使密码正确，也不清零失败次数', SLOW, async () => {
  const hub = await story();
  const control = await hub.createMember('synthetic-member-o');
  const { wrong: limit } = await wrongAttemptsBeforeLock(hub, control.name);
  assert.ok(limit >= 3, `失败上限太小，这个检查分不出来：${limit}`);
  const stopped = await disabledMember(hub, 'synthetic-member-p');
  for (let wrong = 0; wrong < limit - 1; wrong++) assert.equal((await hub.browser().signIn(stopped.name, `not-the-password-${wrong}`)).status, 401);
  assert.equal((await hub.browser().signIn(stopped.name, stopped.initialPassword)).status, 403, '密码正确，账号已停用');
  // A count that the correct password cleared would leave room for `limit` more wrong tries; it did not.
  const next: number[] = [];
  for (let again = 0; again < 2; again++) next.push((await hub.browser().signIn(stopped.name, `not-the-password-again-${again}`)).status);
  assert.ok(next.includes(429), `用对的密码也要算在失败次数里，不能把它清零：接下来两次是 ${next.join('、')}`);
});

test('S04-3 账号恢复启用以后：用正确的密码照常登录（停用期间登不进去）', SLOW, async () => {
  const hub = await story();
  const member = await disabledMember(hub, 'synthetic-member-q');
  assert.notEqual((await hub.browser().signIn(member.name, member.initialPassword)).status, 303, '停用期间登不进去');
  const enabled = await hub.cli(['user', 'enable', member.name]);
  assert.equal(enabled.code, 0, brief(enabled.text));
  assert.equal((await hub.browser().signIn(member.name, member.initialPassword)).status, 303);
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
