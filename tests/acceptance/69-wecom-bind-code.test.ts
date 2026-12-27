// The chat bot after the owner's trial of 2026-12-07 (decisions 230 and 231). The 企业微信 API 配置 card connects on saving and
// shows what the adapter says of the connection; the Hub picks the address the adapter reaches it at. A person nobody is bound to
// gets a code from the bot and types it on their personal settings; the bot then tells them they are bound. The model is chosen as
// Circle's login does: a service and a key, then one of the models the bot host lists. Synthetic accounts and data; the sender
// ids have the shape of the ones the platform sends (wo and thirty letters and digits). The adapter and the host are the
// stand-ins of the goal page's steps 17 to 19.
// Run: TZ=UTC node --test --test-concurrency=1 tests/acceptance/69-wecom-bind-code.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  SYNTHETIC_WRONG_KEY, bindByScan, channelCall, channelMessage, enableBot, formsOf, mySettings, openChannel, openWecomHub, submit,
  type BotHost, type ChannelAdapter, type PageForm,
} from '../story/support/bot.ts';
import { pageText, type StoryHub } from '../story/support/story-hub.ts';
import type { ConsoleClient } from './support/console.ts';

const SLOW = { timeout: 120_000 } as const;
const A = 'synthetic-member-a';
const SENDER_A = 'wo' + 'SynthSenderA' + '0'.repeat(18);
const SENDER_B = 'wo' + 'SynthSenderB' + '0'.repeat(18);
const SENDER_C = 'wo' + 'SynthSenderC' + '0'.repeat(18);

let postgres: TemporaryPostgres;
let story: StoryHub;
let host: BotHost;
let adapter: ChannelAdapter;
const closing: Array<() => Promise<void>> = [];
// One Hub for the file: every test has members and senders of its own.
before(async () => {
  postgres = await startPostgres();
  ({ story, host, adapter } = await openWecomHub({ after: (close) => void closing.push(close) }, { postgres }));
});
after(async () => {
  for (const close of closing) await close();
  await postgres?.stop();
});

const formTo = (html: string, name: string): PageForm | undefined => formsOf(html).find((form) => form.action === name || form.action.endsWith('/' + name));
const codeForm = (html: string) => formTo(html, '/console/settings/identity-code');
const scanForm = (html: string) => formTo(html, '/console/identity/bind');
const unbindForm = (html: string) => formTo(html, '/console/settings/identity-unbind');
const lastFrame = (frames: Array<Record<string, any>>, action: string) => frames.filter((frame) => frame.action === action).at(-1);
const otherThan = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const feedWith = (html: string, text: string): string[] =>
  [...html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/g)].map((found) => pageText(found[0])).filter((row) => row.includes(text));

/** The code the bot would tell this sender: the adapter asks the channel door for it after an unbound refusal. */
async function codeFor(story: StoryHub, adapter: ChannelAdapter, subject: string): Promise<{ code: string; expires_at: string }> {
  const answer = await channelCall(story, adapter, { action: 'bind-code', subject });
  assert.equal(answer.status, 200, answer.said);
  return answer.body;
}

/** The live updates of the console as the member's open page receives them, until the named event arrives. */
async function liveStream(web: ConsoleClient, events: string): Promise<{ until(name: string): Promise<string>; close(): void }> {
  const controller = new AbortController();
  const response = await fetch(`http://127.0.0.1:${web.port}/console/api/stream?events=${events}`, {
    headers: { cookie: 'circle_hub_session=' + web.sessionCookie, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert.equal(response.status, 200);
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let received = '';
  return {
    async until(name) {
      while (!received.includes('event: ' + name + '\n')) {
        const { value, done } = await reader.read();
        if (done) throw new Error('实时更新在事件 ' + name + ' 到达之前结束了：\n' + received);
        received += decoder.decode(value, { stream: true });
      }
      return received;
    },
    close: () => controller.abort(),
  };
}

// The order matters: without a model, then without a channel, then the channel without and with the scan-login application.
test("When the bot host does not answer the provider list, the card says the only way is to type one, and the typed form has neither a bot name nor a model-family id", SLOW, async (t) => {
  t.after(() => host.answerWith('providers', null));
  host.answerWith('providers', { status: 503, body: { code: 'host_unavailable', message: 'synthetic' } });
  const admin = await story.console();
  const settings = (await admin.get('/console/bot')).body;
  assert.match(pageText(settings), /机器人没有给出服务商列表，需要手动填写/);
  const manual = formTo(settings, 'bot-set');
  assert.ok(manual);
  assert.deepEqual(Object.keys(manual.fields).sort(), ['csrf', 'endpoint', 'model', 'protocol', 'return_to', 'value']);
});

test("The bot model follows a Circle sign-in: choose a provider, enter the key, the host lists models, choose one, save, then test the connection; the key appears on no page; the staged step can be used once; when no model can be listed, one may be typed", SLOW, async () => {
  const admin = await story.console();
  const settings = (await admin.get('/console/bot')).body;
  assert.match(pageText(settings), /Synthetic Service/);
  assert.doesNotMatch(pageText(settings), /Synthetic Sign-in/, 'Hub 不认的协议不列出来');
  assert.doesNotMatch(pageText(settings), /机器人名称|模型系列标识/);
  const step1 = formTo(settings, 'bot-models');
  assert.ok(step1, '第一步：选服务商、填密钥');
  const key = 'synthetic-model-key-' + Date.now();
  const listed = await submit(admin, step1, { provider: 'synthetic-service', value: key });
  assert.equal(listed.status, 200, pageText(listed.body).slice(0, 400));
  assert.match(pageText(listed.body), /服务商列出了 2 个模型/);
  assert.doesNotMatch(listed.body, new RegExp(key), '密钥不回到页面上');
  const step2 = formTo(listed.body, 'bot-model-save');
  assert.ok(step2);
  const saved = await submit(admin, step2, { model: 'synthetic-model-b' });
  assert.equal(saved.status, 200, pageText(saved.body).slice(0, 400));
  assert.doesNotMatch(saved.body, new RegExp(key));
  const configured = host.frames.filter((frame) => frame.op?.action === 'configure').at(-1);
  assert.equal(configured?.config?.model, 'synthetic-model-b');
  assert.equal(configured?.config?.endpoint, 'https://192.0.2.80/v1');
  assert.equal(configured?.config?.protocol, 'openai');
  assert.ok(host.frames.some((frame) => frame.op?.action === 'test'), '保存以后测试了连接');
  const again = await submit(admin, step2, { model: 'synthetic-model-a' });
  assert.equal(again.status, 410);
  assert.match(pageText(again.body), /已失效：这一步已过期或已经用过/);
  const failed = await submit(admin, formTo((await admin.get('/console/bot')).body, 'bot-models')!, { provider: 'synthetic-service', value: SYNTHETIC_WRONG_KEY });
  assert.equal(failed.status, 200);
  assert.match(pageText(failed.body), /服务商没有列出模型（http 401）/);
  assert.ok(formTo(failed.body, 'bot-model-save'), '列不出模型时可以手填');
});

test("企业微信 API 配置: only the Bot ID and the Secret are filled, one save connects, and the result page and the card say 「已连上」; the adapter receives this deployment's own address; a refused credential and a connection taken over name the reason", SLOW, async (t) => {
  t.after(() => adapter.willConnectAs('connected'));
  const admin = await story.console();
  const save = async () => {
    const form = formTo((await admin.get('/console/bot')).body, 'bot-channel');
    assert.ok(form, '「机器人」标签上有企业微信 API 配置的表单');
    assert.deepEqual(Object.keys(form.fields).sort(), ['bot', 'csrf', 'value'], '只有 Bot ID 和 Secret，没有 Hub 地址');
    return submit(admin, form, { bot: 'synthetic-chat-bot', value: 'synthetic-channel-secret' });
  };
  const saved = await save();
  assert.equal(saved.status, 200, pageText(saved.body).slice(0, 400));
  assert.match(pageText(saved.body), /已连上企业微信/);
  const configure = lastFrame(adapter.frames, 'configure');
  assert.match(String(configure?.channel?.hub), /^https?:\/\/[^/]+\/$/, '适配器拿到一个本部署的地址');
  assert.equal('identity' in (configure ?? {}), false);
  assert.match(pageText((await admin.get('/console/bot')).body), /已连上/);

  adapter.willConnectAs('refused', 40001);
  const refused = await save();
  assert.equal(refused.status, 409, pageText(refused.body).slice(0, 400));
  assert.match(pageText(refused.body), /企业微信拒绝了这个机器人标识（Bot ID）或密钥（Secret），错误码 40001/);
  assert.match(pageText((await admin.get('/console/bot')).body), /Bot ID 或 Secret 不对/);

  adapter.willConnectAs('kicked');
  const kicked = await save();
  assert.equal(kicked.status, 409);
  assert.match(pageText(kicked.body), /这个机器人在别处有了新的连接，这里的连接被断开/);
});

test("The bot sends the code: an unbound sender receives a 6-digit code, valid for 10 minutes, and asking again returns the same one; the member types it on personal settings, the page becomes 「已绑定」 at once, and the bot receives notify; that sender's later messages reach the bot with the member's account; the change record names the member", SLOW, async (t) => {
  await openChannel(story, adapter, { scanApp: false });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const web = await story.console(member);
  assert.equal((await channelCall(story, adapter, channelMessage(SENDER_A, '还没绑定时说的话'))).status, 403);
  const issued = await codeFor(story, adapter, SENDER_A);
  assert.match(issued.code, /^[0-9]{6}$/);
  const minutes = (Date.parse(issued.expires_at) - Date.now()) / 60_000;
  assert.ok(minutes > 9 && minutes <= 10, '10 分钟有效：' + minutes);
  assert.equal((await codeFor(story, adapter, SENDER_A)).code, issued.code, '码还在有效期内，再要还是这一个');
  const mine = await mySettings(web);
  assert.match(mine.text, /在企业微信里给机器人发一句话，它会回一个绑定码/);
  const form = codeForm(mine.html);
  assert.ok(form, '个人设置上有填绑定码的表单');
  const live = await liveStream(web, 'member.identity');
  t.after(() => live.close());
  const bound = await submit(web, form, { code: issued.code });
  assert.equal(bound.status, 303, pageText(bound.body).slice(0, 300));
  assert.match(await live.until('member.identity'), new RegExp('"user":"' + member.user.id + '"'));
  const page = await mySettings(web);
  assert.match(page.text, /已绑定企业微信/);
  assert.match(page.text, /绑定时间/);
  assert.equal(codeForm(page.html), undefined);
  assert.deepEqual(lastFrame(adapter.frames, 'notify'), { action: 'notify', subject: SENDER_A, code: 'bound', member: A });
  assert.equal((await channelCall(story, adapter, channelMessage(SENDER_A, '绑定之后说的话'))).status, 200);
  assert.deepEqual(host.calls('inbound').map((frame) => [frame.owner, frame.op.text]), [[member.user.id, '绑定之后说的话']]);
  const changes = feedWith((await (await story.console()).get('/console/team/' + member.user.id)).body, member.user.name);
  assert.ok(changes.some((row) => /绑定/.test(row) && !/解除/.test(row)), '外部身份变更记录里有一行绑定：' + changes.join(' | '));
});

test("A code entry is refused: not 6 digits (400, naming what was typed), a wrong or used code (400), 5 wrong tries on one account (429, and other accounts are unaffected), and a second bind when one already exists (409)", SLOW, async () => {
  await openChannel(story, adapter, { scanApp: false });
  const memberA = await story.member('synthetic-member-b');
  const memberB = await story.member('synthetic-member-d');
  const webA = await story.console(memberA);
  const webB = await story.console(memberB);
  const typeCode = async (web: ConsoleClient, code: string) => submit(web, codeForm((await mySettings(web)).html)!, { code });
  const malformed = await typeCode(webA, '12ab');
  assert.equal(malformed.status, 400);
  assert.match(pageText(malformed.body), /参数无效：绑定码是 6 位数字，这次填的是“12ab”/);
  const issued = await codeFor(story, adapter, SENDER_B);
  for (let i = 0; i < 5; i += 1) {
    const wrong = await typeCode(webA, otherThan(issued.code));
    assert.equal(wrong.status, 400);
    assert.match(pageText(wrong.body), /参数无效：绑定码不对或已过期/);
  }
  const limited = await typeCode(webA, issued.code);
  assert.equal(limited.status, 429);
  assert.match(pageText(limited.body), /请求过多：绑定码已经错了 5 次，请 10 分钟后再试/);
  assert.equal((await typeCode(webB, issued.code)).status, 303, '别的账户不受影响');
  const webC = await story.console(await story.member('synthetic-member-c'));
  assert.equal((await typeCode(webC, issued.code)).status, 400, '用过的码不能再用');
  // B is bound now and B's page offers no code; a form posted all the same is refused as a conflict.
  const csrf = unbindForm((await mySettings(webB)).html)!.fields.csrf;
  const other = await codeFor(story, adapter, SENDER_C);
  const conflict = await webB.post('/console/settings/identity-code', { csrf, code: other.code });
  assert.equal(conflict.status, 409);
  assert.match(pageText(conflict.body), /冲突：这个企业微信账号已绑定别的账户，或这个账户已绑定别的企业微信账号/);
});

test("With a scan-login application both ways are present; after the member removes the bind they can bind again; once an administrator removes or adds the scan-login application, a bind made the previous way no longer counts", SLOW, async () => {
  await openChannel(story, adapter);
  const memberA = await story.member('synthetic-member-e');
  const memberB = await story.member('synthetic-member-f');
  const webA = await story.console(memberA);
  const webB = await story.console(memberB);
  const page = await mySettings(webA);
  assert.ok(codeForm(page.html) && scanForm(page.html), '两种方式都在');
  assert.equal((await submit(webA, codeForm(page.html)!, { code: (await codeFor(story, adapter, 'wecom-user-a')).code })).status, 303);
  assert.equal((await bindByScan(webB, adapter, 'wecom-user-b')).callback.status, 303);
  assert.match((await mySettings(webA)).text, /已绑定/);
  assert.equal((await submit(webA, unbindForm((await mySettings(webA)).html)!, {})).status, 303);
  assert.equal((await channelCall(story, adapter, { action: 'authorize', subject: 'wecom-user-a' })).status, 403);
  assert.ok(codeForm((await mySettings(webA)).html), '解除以后可以再绑');
  const removed = await story.circleHub(['bot', 'identity-remove']);
  assert.equal(removed.code, 0, removed.text);
  assert.equal('identity' in (lastFrame(adapter.frames, 'configure') ?? {}), false, '去掉登录应用以后，Hub 随即把不带它的配置交给适配器');
  const mineB = await mySettings(webB);
  assert.match(mineB.text, /未绑定/, '按员工账号做的绑定不再算数');
  assert.ok(codeForm(mineB.html));
});
