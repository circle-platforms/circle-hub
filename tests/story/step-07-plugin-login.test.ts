// Step 07, the member signs in from Circle's plugin. The plugin sends the username and password to the Hub's own login
// interface, POST /api/circle-login/v1 (a JSON body {username, password, label}; the answer is the token, or why not). That
// interface is committed on a branch and not on main yet: on main the address answers 404, so every test that calls it fails
// by its assertion until the interface lands. The sign-in on the console's web page, which the plugin sends the member to when
// he must change his initial password, exists today and is pinned by the tests marked （今天已有）: they must keep passing.
// Every test starts its own Hub on a temporary PostgreSQL; the members, devices and passwords are invented.
// Run: TZ=UTC node --test --test-concurrency=1 tests/story/step-07-plugin-login.test.ts
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { SYNTHETIC_CONSOLE_PASSWORD } from '../../hub/server/testing.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { requestHttp } from '../acceptance/support/console.ts';
import { mainText, openStoryHub, pageText, tableRows, type StoryHub } from './support/story-hub.ts';

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const MEMBER = 'synthetic-member-a';
const NEW_PASSWORD = 'Synthetic#Member2026';
/** The password every account the test Hub creates directly has (hub/server/testing.ts); it is not an initial password. */
const PASSWORD = SYNTHETIC_CONSOLE_PASSWORD;
/** The names two of the member's computers give themselves when they sign in. */
const DEVICE = { a: '合成笔记本甲', b: '合成笔记本乙' } as const;
const LOGIN_PATH = '/api/circle-login/v1';

async function openHub(t: { after(fn: () => Promise<void>): void }): Promise<StoryHub> {
  const story = await openStoryHub({ postgres, packs: [] });
  t.after(() => story.close());
  return story;
}

/** A member the administrator has just added with `circle-hub user create`: the initial password it printed. */
async function memberWithInitialPassword(story: StoryHub): Promise<string> {
  const created = await story.circleHub(['user', 'create', MEMBER]);
  assert.equal(created.code, 0, created.text);
  const password = created.stdout.find((line) => /^[A-Za-z0-9_-]{24}$/.test(line));
  assert.ok(password, '建用户的输出里有只显示一次的初始密码');
  return password;
}

const cookieOf = (reply: { headers: Record<string, string | string[] | undefined> }, name: string): string =>
  (([] as string[]).concat(reply.headers['set-cookie'] ?? []).find((value) => value.startsWith(`${name}=`)) ?? '').split(';')[0].split('=').slice(1).join('=');

/** What the browser does on the web page of the Hub's login: the form of the login page with the nonce it set, then its POST. */
async function webSignIn(story: StoryHub, username: string, password: string) {
  const port = story.hub.port;
  const origin = `http://127.0.0.1:${port}`;
  const page = await requestHttp(port, '/console/login');
  const nonce = /name="csrf" value="([^"]+)"/.exec(page.body)?.[1] ?? '';
  const reply = await requestHttp(port, '/console/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: `circle_hub_login=${cookieOf(page, 'circle_hub_login')}`, origin, referer: `${origin}/console/login` },
    body: new URLSearchParams({ username, password, csrf: nonce }).toString(),
  });
  const session = cookieOf(reply, 'circle_hub_session');
  return { status: reply.status, location: String(reply.headers.location ?? ''), body: reply.body, cookie: session === '' ? '' : `circle_hub_session=${session}` };
}

/** The member changes his password on the web page, signed in with `cookie`. */
async function webChangePassword(story: StoryHub, cookie: string, current: string, next: string) {
  const port = story.hub.port;
  const origin = `http://127.0.0.1:${port}`;
  const page = await requestHttp(port, '/console/password', { headers: { cookie } });
  const csrf = /name="csrf" value="([^"]+)"/.exec(page.body)?.[1] ?? '';
  const reply = await requestHttp(port, '/console/password', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie, origin, referer: `${origin}/console/password` },
    body: new URLSearchParams({ csrf, current, password: next, confirm: next, next: '/console/overview' }).toString(),
  });
  return { status: reply.status, body: reply.body, cookie: `circle_hub_session=${cookieOf(reply, 'circle_hub_session')}` };
}

/**
 * A client token the web authorization issues: the member, signed in on the console with `cookie`, approves the connection of
 * a client that registered itself, and the client exchanges the code it gets for its token (the MCP standard authorization).
 */
async function webAuthorizedToken(story: StoryHub, cookie: string): Promise<string> {
  const port = story.hub.port;
  const origin = `http://127.0.0.1:${port}`;
  const redirect = 'http://127.0.0.1:43123/callback';
  const registered = await requestHttp(port, '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: '合成 Circle', redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) });
  assert.equal(registered.status, 201, registered.body.slice(0, 200));
  const client = (JSON.parse(registered.body) as { client_id: string }).client_id;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'story', resource: `${origin}/mcp` });
  const start = await requestHttp(port, `/oauth/authorize?${query}`, { headers: { cookie } });
  assert.equal(start.status, 303, start.body.slice(0, 200));
  const page = new URL(String(start.headers.location), origin).pathname;
  const jar = `${cookie}; circle_hub_authorize=${cookieOf(start, 'circle_hub_authorize')}`;
  const confirm = await requestHttp(port, page, { headers: { cookie: jar } });
  const csrf = /name="csrf" value="([^"]+)"/.exec(confirm.body)?.[1] ?? '';
  const account = /name="account" value="([^"]+)"/.exec(confirm.body)?.[1] ?? '';
  const approved = await requestHttp(port, page, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', origin, cookie: jar }, body: new URLSearchParams({ csrf, step: 'decide', decision: 'approve', account }).toString() });
  assert.equal(approved.status, 303, approved.body.slice(0, 200));
  const code = new URL(String(approved.headers.location)).searchParams.get('code') ?? '';
  const exchanged = await requestHttp(port, '/oauth/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: redirect, code_verifier: verifier, resource: `${origin}/mcp` }).toString() });
  assert.equal(exchanged.status, 200, exchanged.body.slice(0, 200));
  return (JSON.parse(exchanged.body) as { access_token: string }).access_token;
}

/** The rows of the member's page of connected devices (settings, 我的客户端), signed in with `cookie`. */
async function deviceRows(story: StoryHub, cookie: string): Promise<string[]> {
  const page = await requestHttp(story.hub.port, '/console/settings?tab=clients', { headers: { cookie } });
  assert.equal(page.status, 200, '成员自己的已连接设备页面打得开');
  return tableRows(page.body);
}

// What a browser does with the member's page of connected devices: it finds the control by the words on it and presses it, so
// the address the control sends to is not written here.

const decodeAttribute = (value: string): string => value.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
const attributeOf = (open: string, name: string): string | undefined => {
  const found = new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(` ${open}`);
  return found === null ? undefined : decodeAttribute(found[1]);
};
const elementsOf = (source: string, tag: string): { whole: string; open: string; inner: string }[] =>
  [...source.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'gi'))].map((found) => ({ whole: found[0], open: found[1], inner: found[2] }));
/** Whether a control says 断开 in its words: its text, or the value of an input button. */
const saysDisconnect = (html: string): boolean => /断开/.test(pageText(html)) || /<input\b[^>]*\svalue="[^"]*断开/.test(html);

type DisconnectControl = { form: string } | { href: string };

/** The control in this piece of a page that says 断开: a form, a button of a form elsewhere on the page, or a link. */
function findDisconnect(fragment: string, page: string): DisconnectControl | null {
  for (const form of elementsOf(fragment, 'form')) if (saysDisconnect(form.whole)) return { form: form.whole };
  for (const button of elementsOf(fragment, 'button')) {
    const owner = saysDisconnect(button.inner) ? attributeOf(button.open, 'form') : undefined;
    const form = owner === undefined ? undefined : elementsOf(page, 'form').find((candidate) => attributeOf(candidate.open, 'id') === owner);
    if (form !== undefined) return { form: form.whole };
  }
  for (const link of elementsOf(fragment, 'a')) {
    const href = saysDisconnect(link.inner) ? attributeOf(link.open, 'href') : undefined;
    if (href !== undefined) return { href };
  }
  return null;
}

/** The form of the dialog that a link `#id` opens on the same page, when it is a form that says 断开 (not just a command to read). */
function dialogForm(page: string, id: string): string | null {
  const at = page.search(new RegExp(`\\sid="${id.replace(/[^A-Za-z0-9_-]/g, '')}"`));
  return at < 0 ? null : (elementsOf(page.slice(at), 'form').find((form) => saysDisconnect(form.whole))?.whole ?? null);
}

/** Submits a form as the browser would: its fields (the CSRF token among them), to the address it names. */
async function submitForm(story: StoryHub, cookie: string, form: string, from: string) {
  const open = /^<form\b([^>]*)>/i.exec(form)?.[1] ?? '';
  const method = (attributeOf(open, 'method') ?? 'get').toUpperCase();
  const origin = `http://127.0.0.1:${story.hub.port}`;
  const target = new URL(attributeOf(open, 'action') ?? from, origin + from);
  const fields = new URLSearchParams();
  for (const input of form.matchAll(/<input\b([^>]*)>/gi)) {
    const name = attributeOf(input[1], 'name');
    const type = (attributeOf(input[1], 'type') ?? 'text').toLowerCase();
    if (name === undefined || ['submit', 'button', 'image', 'reset', 'file'].includes(type)) continue;
    if ((type === 'checkbox' || type === 'radio') && !/\schecked\b/i.test(input[1])) continue;
    fields.append(name, attributeOf(input[1], 'value') ?? '');
  }
  for (const button of elementsOf(form, 'button')) {
    if (!saysDisconnect(button.inner)) continue;
    const name = attributeOf(button.open, 'name');
    if (name !== undefined) fields.append(name, attributeOf(button.open, 'value') ?? '');
    break;
  }
  const path = method === 'GET' ? `${target.pathname}?${fields}` : target.pathname + target.search;
  return requestHttp(story.hub.port, path, {
    method,
    headers: { cookie, origin, referer: origin + from, ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(method === 'POST' ? { body: fields.toString() } : {}),
  });
}

/**
 * The member opens his own page of connected devices, finds the control that says 断开 in the row of this device (or on the page
 * that row leads to) and presses it. Fails, saying so, when the page has no such control.
 */
async function pressDisconnect(story: StoryHub, cookie: string, label: string) {
  const home = '/console/settings?tab=clients';
  const page = await requestHttp(story.hub.port, home, { headers: { cookie } });
  assert.equal(page.status, 200, '成员自己的已连接设备页面打得开');
  const rows = [...page.body.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map((found) => found[0]).filter((row) => pageText(row).includes(label));
  assert.equal(rows.length, 1, `设备「${label}」在页面上要有一行，而且只有一行`);
  let shown = { html: page.body, from: home };
  let control = findDisconnect(rows[0], page.body);
  // A row may lead to a page of its own for the device; the control may be there.
  for (const link of control === null ? elementsOf(rows[0], 'a') : []) {
    const href = attributeOf(link.open, 'href');
    if (href === undefined || href.startsWith('#') || /^[a-z]+:/i.test(href)) continue;
    const next = new URL(href, `http://127.0.0.1:${story.hub.port}${home}`);
    const reply = await requestHttp(story.hub.port, next.pathname + next.search, { headers: { cookie } });
    control = reply.status === 200 ? findDisconnect(reply.body, reply.body) : null;
    if (control !== null) {
      shown = { html: reply.body, from: next.pathname + next.search };
      break;
    }
  }
  assert.ok(control !== null, `成员自己的已连接设备页面上，设备「${label}」那一行找不到「断开」操作（没有写着「断开」的按钮、表单或链接）。这一行写的是：${pageText(rows[0])}`);
  let form: string | null = null;
  if ('form' in control) form = control.form;
  else if (control.href.startsWith('#')) form = dialogForm(shown.html, control.href.slice(1));
  else {
    const next = new URL(control.href, `http://127.0.0.1:${story.hub.port}${shown.from}`);
    const reply = await requestHttp(story.hub.port, next.pathname + next.search, { headers: { cookie } });
    const further = findDisconnect(reply.body, reply.body);
    form = further !== null && 'form' in further ? further.form : null;
    shown = { html: reply.body, from: next.pathname + next.search };
  }
  assert.ok(form !== null, `写着「断开」的链接打开以后，没有可以按的断开表单（只有文字或命令）：${mainText(shown.html).slice(0, 300)}`);
  return submitForm(story, cookie, form, shown.from);
}

/** Whether an MCP connection that is already open still answers: once its token stops working, its next call fails. */
async function answers(client: { call(name: 'list_task_packs', args: Record<string, unknown>): Promise<{ isError: boolean }> }): Promise<boolean> {
  try {
    return !(await client.call('list_task_packs', {})).isError;
  } catch {
    return false;
  }
}

/** A computer the member has connected under its own name: a token issued with that name, listed on his page by it. */
async function issueDevice(story: StoryHub, label: string): Promise<string> {
  const issued = await story.circleHub(['token', 'issue', MEMBER, '--label', label, '--raw']);
  assert.equal(issued.code, 0, issued.text);
  return issued.stdout[0];
}

interface PluginReply {
  status: number;
  text: string;
  /** The answer as an object; empty when the answer is not a JSON object (a 404 page, for example). */
  json: Record<string, unknown>;
}

/** What the Circle plugin does: one POST of the account's username and password (and the device's name) to the Hub's login interface. */
async function pluginLogin(story: StoryHub, body: { username: string; password: string; label?: string }): Promise<PluginReply> {
  const reply = await fetch(`${story.hub.url}${LOGIN_PATH}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await reply.text();
  let json: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
  } catch {
    // not the interface's answer
  }
  return { status: reply.status, text, json };
}

function expectStatus(reply: PluginReply, status: number, what: string): void {
  assert.equal(reply.status, status, `${what}：插件登录接口（POST ${LOGIN_PATH}）应当答 ${status}，实际答 ${reply.status}：${reply.text.slice(0, 160)}`);
}

/** The token a login answered with. */
function tokenOf(reply: PluginReply): string {
  assert.equal(typeof reply.json.token, 'string', `登录的回答里要有令牌：${reply.text.slice(0, 160)}`);
  return reply.json.token as string;
}

/** The status of the next MCP request made with this token (401 once the Hub no longer accepts it). */
async function mcpStatus(story: StoryHub, token: string): Promise<number> {
  const reply = await fetch(story.hub.mcpUrl, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
  await reply.arrayBuffer();
  return reply.status;
}

/** Whether the token connects to MCP and the member can list the workflows he may use (the first thing Circle does). */
async function connects(story: StoryHub, token: string): Promise<boolean> {
  const client = await story.mcp({ token });
  return !(await client.call('list_task_packs', {})).isError;
}

// ------------------------------------------------------------------------------------------------------------------ S07-1

test('S07-1 还在用初始密码：插件登录接口不签发令牌，回答带必须先改密码的标志；他在网页上改完密码以后再登录，得到令牌，令牌连得上 MCP', async (t) => {
  const story = await openHub(t);
  const initial = await memberWithInitialPassword(story);
  const refused = await pluginLogin(story, { username: MEMBER, password: initial, label: DEVICE.a });
  expectStatus(refused, 403, '初始密码正确也不能登录');
  assert.equal(refused.json.must_change_password, true, `回答要带必须先改密码的标志：${refused.text.slice(0, 160)}`);
  assert.equal(refused.json.token, undefined, '不签发令牌');
  assert.equal((await story.circleHub(['token', 'list', MEMBER])).stdout.join('\n'), '没有令牌', 'Hub 里也没有给他留下任何令牌');
  // The plugin takes him to the web page; he changes the password there.
  const web = await webSignIn(story, MEMBER, initial);
  assert.match(web.location, /^\/console\/password\?next=/, '网页上用初始密码登录，先被带到改密码页');
  const changed = await webChangePassword(story, web.cookie, initial, NEW_PASSWORD);
  assert.equal(changed.status, 200, mainText(changed.body).slice(0, 300));
  const accepted = await pluginLogin(story, { username: MEMBER, password: NEW_PASSWORD, label: DEVICE.a });
  expectStatus(accepted, 200, '改完密码以后用新密码登录');
  assert.equal(accepted.json.username, MEMBER);
  assert.equal(await connects(story, tokenOf(accepted)), true, '用这个令牌连得上 MCP，调得动 list_task_packs');
});

test('S07-1 还在用初始密码：今天登录在网页上做，被带到改密码页，改完密码才能进别的页面，之后用新密码登录（今天已有）', async (t) => {
  const story = await openHub(t);
  const initial = await memberWithInitialPassword(story);
  const first = await webSignIn(story, MEMBER, initial);
  assert.equal(first.status, 303);
  assert.match(first.location, /^\/console\/password\?next=/, '用初始密码登录，先被带到改密码页');
  const blocked = await requestHttp(story.hub.port, '/console/runs', { headers: { cookie: first.cookie } });
  assert.equal(blocked.status, 303, '改密码之前进不了别的页面');
  assert.match(String(blocked.headers.location), /^\/console\/password\?next=/);
  const changed = await webChangePassword(story, first.cookie, initial, NEW_PASSWORD);
  assert.equal(changed.status, 200, mainText(changed.body).slice(0, 500));
  assert.match(mainText(changed.body), /密码已修改/);
  assert.equal((await webSignIn(story, MEMBER, initial)).status, 401, '初始密码用过一次就作废');
  const again = await webSignIn(story, MEMBER, NEW_PASSWORD);
  assert.equal(again.status, 303);
  assert.doesNotMatch(again.location, /^\/console\/password/, '用新密码登录不再被带去改密码');
});

// ------------------------------------------------------------------------------------------------------------------ S07-3

test('S07-3 用户名或密码不对：插件登录接口答 401 和通用提示，用户名不存在时回答完全一样，和网页登录说的是同一句提示', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const wrong = await pluginLogin(story, { username: MEMBER, password: 'not-the-password-123' });
  expectStatus(wrong, 401, '密码不对');
  const unknown = await pluginLogin(story, { username: 'nobody-here', password: 'not-the-password-123' });
  expectStatus(unknown, 401, '用户名不存在');
  assert.equal(wrong.json.token, undefined, '不签发令牌');
  assert.match(String(wrong.json.message), /用户名或密码/, '提示说的是用户名或密码，不指出是哪一个');
  assert.equal(unknown.text, wrong.text, '用户名不存在和密码不对，回答完全一样：看不出账号存不存在');
  const web = await webSignIn(story, MEMBER, 'not-the-password-123');
  assert.equal(web.status, 401);
  assert.ok(mainText(web.body).includes(String(wrong.json.message)), '和网页登录页说的是同一句通用提示');
});

test('S07-3 次数限制和网页登录共用：在网页登录页连续输错到上限以后，插件登录接口用对的密码也得到 429', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  let limited = false;
  for (let attempt = 1; attempt <= 20 && !limited; attempt += 1) {
    const web = await webSignIn(story, MEMBER, `wrong-password-${attempt}`);
    if (web.status === 429) limited = true;
    else assert.equal(web.status, 401, `网页登录输错的第 ${attempt} 次`);
  }
  assert.ok(limited, '网页登录页输错到上限以后会限制');
  const blocked = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(blocked, 429, '网页上输错到上限以后，插件登录用对的密码');
  assert.equal(blocked.json.token, undefined, '被限制时不签发令牌');
});

test('S07-3 次数限制和网页登录共用：在插件登录接口连续输错到上限以后，网页登录用对的密码也要等（429）', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  let limited = false;
  for (let attempt = 1; attempt <= 20 && !limited; attempt += 1) {
    const reply = await pluginLogin(story, { username: MEMBER, password: `wrong-password-${attempt}` });
    if (reply.status === 429) limited = true;
    else expectStatus(reply, 401, `插件登录输错的第 ${attempt} 次`);
  }
  assert.ok(limited, '插件登录接口输错到上限以后会限制');
  const web = await webSignIn(story, MEMBER, PASSWORD);
  assert.equal(web.status, 429, '网页登录用对的密码也要等');
  assert.equal(web.cookie, '', '被限制时网页登录不给会话');
});

test('S07-3 回答、调用记录和日志里都没有密码：插件登录接口输错一次、登录成功一次以后查', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const wrongPassword = 'Wrong#Probe-Pass-31415';
  const wrong = await pluginLogin(story, { username: MEMBER, password: wrongPassword, label: DEVICE.a });
  expectStatus(wrong, 401, '输错一次');
  const right = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(right, 200, '再用对的密码登录');
  const exported = await story.circleHub(['logs', 'export']);
  assert.equal(exported.code, 0, exported.text);
  const places: Record<string, string> = {
    '输错那一次的回答': wrong.text,
    '登录成功那一次的回答': right.text,
    '调用记录（circle-hub logs export）': exported.text,
    'Hub 的日志': story.hub.logs.join('\n'),
  };
  for (const [place, text] of Object.entries(places)) {
    for (const [which, password] of [['输错的密码', wrongPassword], ['对的密码', PASSWORD]]) assert.ok(!text.includes(password), `${place}里出现了${which}`);
  }
});

test('S07-3 用户名或密码不对：今天网页登录当场说明，让他重新填，填对了就登录（今天已有）', async (t) => {
  const story = await openHub(t);
  const initial = await memberWithInitialPassword(story);
  const wrong = await webSignIn(story, MEMBER, 'not-the-password-123');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.cookie, '', '登录没成功，不给会话');
  assert.match(mainText(wrong.body), /用户名或密码/, '当场说明用户名或密码不对');
  assert.match(wrong.body, /name="password"/, '页面还是登录表单，可以重新填');
  const unknown = await webSignIn(story, 'nobody-here', 'not-the-password-123');
  assert.equal(unknown.status, 401);
  assert.equal(mainText(unknown.body), mainText(wrong.body), '账号不存在和密码错了说的话一样，不泄露账号存不存在');
  assert.equal((await webSignIn(story, MEMBER, initial)).status, 303, '填对了就登录');
});

// ------------------------------------------------------------------------------------------------------------------ S04-3

test('S04-3 账号被停用了（插件登录入口）：密码正确时得到 403 和「无权限：这个账号已停用。请联系管理员。」', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const disabled = await story.circleHub(['user', 'disable', MEMBER]);
  assert.equal(disabled.code, 0, disabled.text);
  const tokensBefore = (await story.circleHub(['token', 'list', MEMBER])).stdout.length;
  const reply = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(reply, 403, '账号已停用，密码正确');
  assert.equal(reply.json.message, '无权限：这个账号已停用。请联系管理员。');
  assert.equal(reply.json.token, undefined, '不签发令牌');
  assert.equal((await story.circleHub(['token', 'list', MEMBER])).stdout.length, tokensBefore, 'Hub 里没有多出令牌');
});

test('S04-3 账号被停用了（插件登录入口）：密码错误仍是 401 和通用提示，看不出账号已停用', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const disabled = await story.circleHub(['user', 'disable', MEMBER]);
  assert.equal(disabled.code, 0, disabled.text);
  const wrong = await pluginLogin(story, { username: MEMBER, password: 'not-the-password-123' });
  expectStatus(wrong, 401, '账号已停用，密码错误');
  const unknown = await pluginLogin(story, { username: 'nobody-here', password: 'not-the-password-123' });
  expectStatus(unknown, 401, '用户名不存在');
  assert.equal(wrong.text, unknown.text, '和用户名不存在时的回答完全一样：看不出账号已停用');
  assert.match(String(wrong.json.message), /用户名或密码/);
});

// ------------------------------------------------------------------------------------------------------------------ S07-5

test('S07-5 之后改了密码：经插件登录接口签发的令牌失效，下一次 MCP 调用得到 401；经别的途径（管理员签发、网页授权）签发的令牌不受影响', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const login = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(login, 200, '改密码之前登录');
  const pluginToken = tokenOf(login);
  const issued = await story.circleHub(['token', 'issue', MEMBER, '--raw']);
  assert.equal(issued.code, 0, issued.text);
  const issuedToken = issued.stdout[0];
  const web = await webSignIn(story, MEMBER, PASSWORD);
  const authorizedToken = await webAuthorizedToken(story, web.cookie);
  assert.equal(await connects(story, pluginToken), true, '改密码之前，插件登录的令牌连得上');
  assert.equal(await connects(story, issuedToken), true, '改密码之前，管理员签发的令牌连得上');
  assert.equal(await connects(story, authorizedToken), true, '改密码之前，网页授权签发的客户端令牌连得上');
  const changed = await webChangePassword(story, web.cookie, PASSWORD, NEW_PASSWORD);
  assert.equal(changed.status, 200, mainText(changed.body).slice(0, 300));
  assert.equal(await mcpStatus(story, pluginToken), 401, '成员自己改了密码以后，插件登录签发的令牌失效，下一次调用得到 401');
  assert.equal(await connects(story, issuedToken), true, '管理员签发的令牌不受改密码影响');
  assert.equal(await connects(story, authorizedToken), true, '网页授权签发的客户端令牌不受改密码影响');
});

test('S07-5 管理员给他重置了密码：经插件登录接口签发的令牌失效；他在网页上改完密码重新登录，得到新令牌，以前上传的东西还读得到', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const login = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(login, 200, '重置之前登录');
  const oldToken = tokenOf(login);
  const reference = await (await story.mcp({ token: oldToken })).upload(new TextEncoder().encode('{"synthetic":"before the password was reset"}'), 'before.json');
  const reset = await story.circleHub(['user', 'password-reset', MEMBER]);
  assert.equal(reset.code, 0, reset.text);
  const initial = reset.stdout.find((line) => /^[A-Za-z0-9_-]{24}$/.test(line));
  assert.ok(initial, '重置的输出里有只显示一次的初始密码');
  assert.equal(await mcpStatus(story, oldToken), 401, '管理员重置了密码以后，插件登录签发的令牌失效，下一次调用得到 401');
  const waiting = await pluginLogin(story, { username: MEMBER, password: initial, label: DEVICE.a });
  expectStatus(waiting, 403, '重置后的密码是初始密码，要先改');
  assert.equal(waiting.json.must_change_password, true);
  const web = await webSignIn(story, MEMBER, initial);
  const changed = await webChangePassword(story, web.cookie, initial, NEW_PASSWORD);
  assert.equal(changed.status, 200, mainText(changed.body).slice(0, 300));
  const again = await pluginLogin(story, { username: MEMBER, password: NEW_PASSWORD, label: DEVICE.a });
  expectStatus(again, 200, '改完密码重新登录');
  const fresh = await story.mcp({ token: tokenOf(again) });
  const read = await fresh.call('get_nodes', { reference });
  assert.equal(read.isError, false, JSON.stringify(read.out.errors));
  assert.equal(read.out.content?.readable, true, '重新登录以后，失效前上传的东西还读得到');
});

test('S07-5 之后改了密码：今天已经连着的 Circle 照常可用，新连接用同一个令牌也连得上，网页上原来的登录要重新做（今天已有）', async (t) => {
  const story = await openHub(t);
  const initial = await memberWithInitialPassword(story);
  const issued = await story.circleHub(['token', 'issue', MEMBER, '--raw']);
  assert.equal(issued.code, 0, issued.text);
  const token = issued.stdout[0];
  const connected = await story.mcp({ token });
  assert.equal((await connected.call('list_task_packs', {})).isError, false, '改密码之前连得上');
  const first = await webSignIn(story, MEMBER, initial);
  const changed = await webChangePassword(story, first.cookie, initial, NEW_PASSWORD);
  assert.equal(changed.status, 200, mainText(changed.body).slice(0, 500));
  const old = await requestHttp(story.hub.port, '/console/overview', { headers: { cookie: first.cookie } });
  assert.equal(old.status, 303, '改密码以后，网页上原来的登录失效，要重新登录');
  assert.match(String(old.headers.location), /^\/console\/login/);
  assert.equal((await connected.call('list_task_packs', {})).isError, false, '改密码不影响已经连着的 Circle');
  const fresh = await story.mcp({ token });
  assert.equal((await fresh.call('list_task_packs', {})).isError, false, '同一个令牌新开的连接也连得上');
});

test('S07-5 令牌失效以后，工具调用得到 401；重新登录得到新令牌，失效前上传的东西接着能用，会话不丢（今天已有）', async (t) => {
  const story = await openHub(t);
  const member = await story.member(MEMBER);
  const first = await story.mcp(member);
  const reference = await first.upload(new TextEncoder().encode('{"synthetic":"before the login expired"}'), 'before.json');
  const listed = await story.circleHub(['token', 'list', MEMBER]);
  const id = listed.stdout.map((line) => line.split('\t')[0]).find((cell) => /^tok_/.test(cell));
  assert.ok(id, listed.text);
  const revoked = await story.circleHub(['token', 'revoke', id]);
  assert.equal(revoked.code, 0, revoked.text);
  assert.equal(await mcpStatus(story, member.token), 401, '令牌失效以后，下一次调用得到 401');
  const reissued = await story.circleHub(['token', 'issue', MEMBER, '--raw']);
  assert.equal(reissued.code, 0, reissued.text);
  const again = await story.mcp({ token: reissued.stdout[0] });
  const read = await again.call('get_nodes', { reference });
  assert.equal(read.isError, false, JSON.stringify(read.out.errors));
  assert.equal(read.out.content?.readable, true, '重新登录以后，失效前上传的东西还读得到');
});

// ------------------------------------------------------------------------------------------------------------------ S07-6 and S18-4

test('S07-6 登录时带的设备名，登录以后在这位成员的已连接设备页面上看得到，两台设备各有一行', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const first = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(first, 200, '甲设备登录');
  const second = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.b });
  expectStatus(second, 200, '乙设备登录');
  assert.notEqual(tokenOf(first), tokenOf(second), '两台设备各有自己的令牌');
  const web = await webSignIn(story, MEMBER, PASSWORD);
  assert.equal(web.status, 303);
  const lone = (rows: readonly string[], label: string): string => {
    const found = rows.filter((row) => row.includes(label));
    assert.equal(found.length, 1, `设备「${label}」在页面上要有一行，而且只有一行：\n${rows.join('\n')}`);
    return found[0];
  };
  const before = await deviceRows(story, web.cookie);
  assert.ok(!lone(before, DEVICE.a).includes(DEVICE.b) && !lone(before, DEVICE.b).includes(DEVICE.a), '两台设备不在同一行');
  // Once the two computers connect, each reports the name of its client; the device's own name still tells them apart.
  assert.equal(await connects(story, tokenOf(first)), true);
  assert.equal(await connects(story, tokenOf(second)), true);
  const after = await deviceRows(story, web.cookie);
  assert.notEqual(lone(after, DEVICE.a), lone(after, DEVICE.b), '两台设备连上以后，各自的设备名还在各自那一行');
});

test('S18-4 他在 Hub 网页上断开自己的一台电脑：那台的令牌失效，另一台照常，他上传过的东西还读得到', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const first = await issueDevice(story, DEVICE.a);
  const second = await issueDevice(story, DEVICE.b);
  const reference = await (await story.mcp({ token: first })).upload(new TextEncoder().encode('{"synthetic":"uploaded from the first computer"}'), 'before.json');
  const stays = await story.mcp({ token: second });
  assert.equal(await answers(stays), true, '断开之前，乙电脑连得上');
  assert.equal(await connects(story, first), true, '断开之前，甲电脑连得上');
  const web = await webSignIn(story, MEMBER, PASSWORD);
  assert.equal(web.status, 303);
  const pressed = await pressDisconnect(story, web.cookie, DEVICE.a);
  assert.ok(pressed.status < 400, `按下「断开」以后页面答 ${pressed.status}：${mainText(pressed.body).slice(0, 200)}`);
  assert.equal(await mcpStatus(story, first), 401, '断开的那台，下一次调用得到 401');
  assert.equal(await answers(stays), true, '另一台照常用');
  const fresh = await story.mcp({ token: second });
  const read = await fresh.call('get_nodes', { reference });
  assert.equal(read.isError, false, JSON.stringify(read.out.errors));
  assert.equal(read.out.content?.readable, true, '他上传过的东西还读得到');
  const rows = await deviceRows(story, web.cookie);
  assert.ok(!rows.some((row) => row.includes(DEVICE.a)), `断开的那台不再列在设备页面上：\n${rows.join('\n')}`);
  assert.equal(rows.filter((row) => row.includes(DEVICE.b)).length, 1, '另一台还在设备页面上');
});

test('S18-4 管理员也可以断开成员的一台设备：那台的令牌失效，另一台照常', async (t) => {
  const story = await openHub(t);
  await story.member(MEMBER);
  const first = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.a });
  expectStatus(first, 200, '甲设备登录');
  const second = await pluginLogin(story, { username: MEMBER, password: PASSWORD, label: DEVICE.b });
  expectStatus(second, 200, '乙设备登录');
  const stays = await story.mcp({ token: tokenOf(second) });
  assert.equal(await answers(stays), true, '断开之前，乙设备连得上');
  assert.equal(await connects(story, tokenOf(first)), true, '断开之前，甲设备连得上');
  const disconnected = await story.circleHub(['token', 'revoke', String(first.json.token_id)]);
  assert.equal(disconnected.code, 0, disconnected.text);
  assert.equal(await mcpStatus(story, tokenOf(first)), 401, '断开的那台，下一次调用得到 401');
  assert.equal(await answers(stays), true, '另一台照常用');
  assert.equal(await connects(story, tokenOf(second)), true, '另一台新开的连接也连得上');
  const web = await webSignIn(story, MEMBER, PASSWORD);
  const rows = await deviceRows(story, web.cookie);
  assert.ok(!rows.some((row) => row.includes(DEVICE.a)), `断开的那台不再列在设备页面上：\n${rows.join('\n')}`);
  assert.equal(rows.filter((row) => row.includes(DEVICE.b)).length, 1, '另一台还在设备页面上');
});
