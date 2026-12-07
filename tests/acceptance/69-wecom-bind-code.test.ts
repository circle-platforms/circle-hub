// Binding a chat-platform account with a bind code (decision 226). A deployment without a scan-login application runs the
// channel all the same and names a sender by the bot's own id; a member takes a one-time code on his personal settings, the
// person sends it to the bot, and the adapter hands it to the channel door. With a scan-login application both ways are open
// and land under the same issuer. Synthetic accounts and data; the sender ids have the shape of the ones the platform sends
// (wo and thirty letters and digits). The chat platform's adapter is the stand-in of the goal page's step 19.
// Run: TZ=UTC node --test --test-concurrency=1 tests/acceptance/69-wecom-bind-code.test.ts
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import {
  bindByScan, channelBind, channelCall, channelMessage, enableBot, formsOf, mySettings, openChannel, openWecomHub, submit, takeBindCode,
  type PageForm,
} from '../story/support/bot.ts';
import { pageText } from '../story/support/story-hub.ts';
import type { ConsoleClient } from './support/console.ts';

const SLOW = { timeout: 120_000 } as const;
const A = 'synthetic-member-a';
const B = 'synthetic-member-b';
const SENDER_A = 'wo' + 'SynthSenderA' + '0'.repeat(18);
const SENDER_B = 'wo' + 'SynthSenderB' + '0'.repeat(18);
const STRANGER = 'wo' + 'SynthStrange' + '0'.repeat(18);

let postgres: TemporaryPostgres;
before(async () => {
  postgres = await startPostgres();
});
after(async () => {
  await postgres?.stop();
});

const codeForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/settings/identity-code');
const scanForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/identity/bind');
const unbindForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/settings/identity-unbind');
const lastConfigure = (frames: Array<Record<string, any>>) => frames.filter((frame) => frame.action === 'configure').at(-1);
/** A code that is not the one given: the six digits that follow it. */
const otherThan = (code: string): string => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
/** The rows of a page's tables that mention this text. */
const rowsWith = (html: string, text: string): string[] =>
  [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map((found) => pageText(found[0])).filter((row) => row.includes(text));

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

test('没有扫码登录应用：私聊通道照样启动，交给适配器的配置不带登录应用；个人设置只有「获取绑定码」，「机器人」标签上有停止通道的按钮', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  const { identity, started } = await openChannel(story, adapter, { scanApp: false });
  assert.equal(identity, null);
  assert.equal(started.code, 0, started.text);
  const configure = lastConfigure(adapter.frames);
  assert.ok(configure, '通道启动时 Hub 把配置交给了适配器');
  assert.equal('identity' in configure, false, '没有登录应用，配置里就没有它');
  const web = await story.console(await story.member(A));
  const mine = await mySettings(web);
  assert.match(mine.text, /未绑定/);
  assert.ok(codeForm(mine.html), '个人设置上有「获取绑定码」');
  assert.equal(scanForm(mine.html), undefined, '没有登录应用就没有扫码的按钮');
  const bot = (await (await story.console()).get('/console/settings?tab=bot')).body;
  assert.ok(formsOf(bot).some((form) => form.action.endsWith('/bot-channel-stop')), '「机器人」标签上有停止私聊通道的按钮');
  assert.doesNotMatch(pageText(bot), /保存通道与扫码登录应用后/);
});

test('用绑定码绑定：个人设置显示绑定码和有效时间；他把码发给机器人，Hub 回答 200 并写明账户；打开着的个人设置收到实时更新，页面变成「已绑定」；随后他的话带着他的账户到了机器人；变更记录的操作人是他本人', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter, { scanApp: false });
  const member = await story.member(A);
  await enableBot(story, { members: [member] });
  const web = await story.console(member);
  assert.equal((await channelCall(story, adapter, channelMessage(SENDER_A, '绑定之前说的话'))).status, 403);
  const code = await takeBindCode(web);
  const waiting = await mySettings(web);
  assert.match(waiting.text, new RegExp('绑定码\\s*' + code));
  assert.match(waiting.text, /有效至/);
  assert.match(waiting.text, /在企业微信里把绑定码发给机器人/);
  const live = await liveStream(web, 'member.identity');
  t.after(() => live.close());
  const bound = await channelCall(story, adapter, channelBind(SENDER_A, code));
  assert.equal(bound.status, 200, bound.said);
  assert.deepEqual(bound.body, { bound: true, member: A });
  const update = await live.until('member.identity');
  assert.match(update, new RegExp('"user":"' + member.user.id + '"'), '实时更新只点名他的账户');
  const mine = await mySettings(web);
  assert.match(mine.text, /已绑定/);
  assert.match(mine.text, /绑定时间/);
  assert.equal(codeForm(mine.html), undefined, '绑定以后不再有「获取绑定码」');
  assert.doesNotMatch(mine.text, /绑定码\s*[0-9]{6}/, '绑定码用过以后不再显示');
  const after = await channelCall(story, adapter, channelMessage(SENDER_A, '绑定之后说的话'));
  assert.equal(after.status, 200, after.said);
  assert.deepEqual(host.calls('inbound').map((frame) => [frame.owner, frame.op.text]), [[member.user.id, '绑定之后说的话']]);
  const changes = rowsWith((await (await story.console()).get('/console/team/' + member.user.id)).body, member.user.name);
  assert.ok(changes.some((row) => /绑定/.test(row) && !/解除/.test(row)), '外部身份变更记录里有一行绑定，操作人是他本人：' + changes.join(' | '));
});

test('码不对、用过或这个发件人错满 5 次：Hub 回答 403，什么都没绑；错满 5 次的发件人连对的码也不再核对，别的发件人不受影响；不是 6 位数字的码是 400', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter, { scanApp: false });
  const member = await story.member(A);
  const web = await story.console(member);
  const code = await takeBindCode(web);
  for (let i = 0; i < 5; i += 1) {
    const wrong = await channelCall(story, adapter, channelBind(STRANGER, otherThan(code)));
    assert.equal(wrong.status, 403, wrong.said);
    assert.equal(wrong.body.code, 'CHANNEL_IDENTITY_UNBOUND');
  }
  const locked = await channelCall(story, adapter, channelBind(STRANGER, code));
  assert.equal(locked.status, 403, '错满 5 次以后，对的码也不核对：' + locked.said);
  assert.equal((await channelCall(story, adapter, { action: 'authorize', subject: STRANGER })).status, 403, '他没有被绑定');
  const malformed = await channelCall(story, adapter, channelBind(SENDER_A, '12ab56'));
  assert.equal(malformed.status, 400, malformed.said);
  const right = await channelCall(story, adapter, channelBind(SENDER_A, code));
  assert.equal(right.status, 200, '别的发件人拿对的码照样能绑定：' + right.said);
  const reused = await channelCall(story, adapter, channelBind(SENDER_B, code));
  assert.equal(reused.status, 403, '用过的码不能再用：' + reused.said);
  assert.equal((await channelCall(story, adapter, { action: 'authorize', subject: SENDER_B })).status, 403);
});

test('冲突：发件人已绑定 A，拿 B 的码再绑，Hub 回答 409，A 的绑定不变，B 仍未绑定', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter, { scanApp: false });
  const memberA = await story.member(A);
  const memberB = await story.member(B);
  await enableBot(story, { members: [memberA, memberB] });
  const webA = await story.console(memberA);
  const webB = await story.console(memberB);
  assert.equal((await channelCall(story, adapter, channelBind(SENDER_A, await takeBindCode(webA)))).status, 200);
  const conflict = await channelCall(story, adapter, channelBind(SENDER_A, await takeBindCode(webB)));
  assert.equal(conflict.status, 409, conflict.said);
  assert.equal(conflict.body.code, 'BOT_CONFLICT');
  assert.equal((await channelCall(story, adapter, channelMessage(SENDER_A, '还是 A 说的话'))).status, 200);
  assert.deepEqual(host.calls('inbound').map((frame) => frame.owner), [memberA.user.id]);
  assert.match((await mySettings(webB)).text, /未绑定/);
});

test('有扫码登录应用时两种方式都在：个人设置有「获取绑定码」和扫码按钮；A 用码、B 扫码，两人说的话都带着各自的账户到了机器人', SLOW, async (t) => {
  const { story, host, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter);
  assert.ok('identity' in (lastConfigure(adapter.frames) ?? {}), '有登录应用时配置带着它');
  const memberA = await story.member(A);
  const memberB = await story.member(B);
  await enableBot(story, { members: [memberA, memberB] });
  const webA = await story.console(memberA);
  const webB = await story.console(memberB);
  const page = await mySettings(webA);
  assert.ok(codeForm(page.html) && scanForm(page.html), '两种方式的按钮都在');
  assert.equal((await channelCall(story, adapter, channelBind('wecom-user-a', await takeBindCode(webA)))).status, 200);
  assert.equal((await bindByScan(webB, adapter, 'wecom-user-b')).callback.status, 303);
  for (const [subject, text] of [['wecom-user-a', 'A 说的话'], ['wecom-user-b', 'B 说的话']] as const) {
    assert.equal((await channelCall(story, adapter, channelMessage(subject, text))).status, 200);
  }
  assert.deepEqual(host.calls('inbound').map((frame) => frame.owner), [memberA.user.id, memberB.user.id]);
  assert.match((await mySettings(webA)).text, /已绑定/);
});

test('本人解除用码做的绑定后，发件人又是未绑定（403）；之后管理员配上扫码登录应用，用码绑定在旧方式下的成员要再绑一次', SLOW, async (t) => {
  const { story, adapter } = await openWecomHub(t, { postgres });
  await openChannel(story, adapter, { scanApp: false });
  const memberA = await story.member(A);
  const memberB = await story.member(B);
  const webA = await story.console(memberA);
  const webB = await story.console(memberB);
  assert.equal((await channelCall(story, adapter, channelBind(SENDER_A, await takeBindCode(webA)))).status, 200);
  assert.equal((await submit(webA, unbindForm((await mySettings(webA)).html)!, {})).status, 303);
  assert.equal((await channelCall(story, adapter, { action: 'authorize', subject: SENDER_A })).status, 403);
  assert.ok(codeForm((await mySettings(webA)).html), '解除以后可以再取绑定码');

  assert.equal((await channelCall(story, adapter, channelBind(SENDER_B, await takeBindCode(webB)))).status, 200);
  const identitySet = await story.circleHub(['bot', 'identity-set'], {
    secrets: { 'personal-bot.identity': JSON.stringify({ tenant: 'synthetic-tenant', application: 'synthetic-scan-app', secret: 'synthetic-scan-secret-later' }) },
  });
  assert.equal(identitySet.code, 0, identitySet.text);
  assert.ok('identity' in (lastConfigure(adapter.frames) ?? {}), '配上登录应用以后，Hub 随即把带着它的配置交给开着的适配器');
  const mineB = await mySettings(webB);
  assert.match(mineB.text, /未绑定/, '旧方式下的绑定不再算数');
  assert.ok(codeForm(mineB.html) && scanForm(mineB.html));
});
