// The personal settings tab of the console (decision 225): every account opens the settings on its own page, where it writes
// its full name (姓名) and binds or unbinds its chat-platform account by itself. Synthetic accounts and data only; the chat
// platform is the scripted adapter of the goal page's step 19.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { boundMember, bindByScan, channelCall, channelMessage, enableBot, formsOf, mySettings, openChannel, openWecomHub, submit, type BotHost, type ChannelAdapter, type PageForm } from '../story/support/bot.ts';
import { pageText, type StoryHub } from '../story/support/story-hub.ts';

const SLOW = { timeout: 120_000 } as const;
const A = 'synthetic-member-a';
const FULL_NAME = '合成姓名甲';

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
/** The channel of the chat platform with its scan-login application, opened once. */
let opened: Promise<unknown> | undefined;
const channel = () => (opened ??= openChannel(story, adapter));

const nameForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/settings/full-name');
const bindForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/identity/bind');
const unbindForm = (html: string): PageForm | undefined => formsOf(html).find((form) => form.action === '/console/settings/identity-unbind');
/** The account shown at the foot of the navigation: its visible text and the user name on hover. */
const navFoot = (html: string): { text: string; title: string } => {
  const foot = /<div class="ch-nav-foot">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? '';
  return { text: pageText(foot), title: /data-evidence title="([^"]*)"/.exec(foot)?.[1] ?? '' };
};
/** The rows of a page's tables that mention this text. */
const rowsWith = (html: string, text: string): string[] =>
  [...html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)].map((found) => pageText(found[0])).filter((row) => row.includes(text));

/** The lines of the lists of a page that name `text`, as a reader sees them. */
const feedWith = (html: string, text: string): string[] =>
  [...html.matchAll(/<li\b[^>]*>[\s\S]*?<\/li>/g)].map((found) => pageText(found[0])).filter((row) => row.includes(text));

test("A display name: after the member fills it in on personal settings, personal settings and the sidebar show it; an administrator sees it on the team page, the member detail, 「我能做的事」 and name search, and the username remains", SLOW, async () => {
  const member = await story.member(A);
  const web = await story.console(member);
  const form = nameForm((await mySettings(web)).html);
  assert.ok(form, '个人设置上要有填写姓名的表单');
  const saved = await submit(web, form, { full_name: '  ' + FULL_NAME + '  ' });
  assert.equal(saved.status, 303, pageText(saved.body).slice(0, 300));
  const mine = await mySettings(web);
  assert.match(mine.text, /已保存姓名/);
  assert.equal(nameForm(mine.html)?.fields.full_name, FULL_NAME, '存的是去掉首尾空白以后的姓名');
  assert.deepEqual(navFoot(mine.html), { text: navFoot(mine.html).text, title: A }, '侧边栏悬停仍是用户名');
  assert.match(navFoot(mine.html).text, new RegExp(FULL_NAME), '侧边栏显示姓名');
  assert.match(mine.text, new RegExp(A), '个人设置仍写着用户名');

  const admin = await story.console();
  const listed = rowsWith((await admin.get('/console/team?tab=members')).body, A);
  assert.equal(listed.length, 1, '团队页成员表里他有一行');
  assert.match(listed[0]!, new RegExp(FULL_NAME));
  assert.match(pageText((await admin.get('/console/team/' + member.user.id)).body), new RegExp('姓名\\s*' + FULL_NAME));
  assert.match(pageText((await admin.get('/console/me?user=' + member.user.id)).body), new RegExp(FULL_NAME));
  const found = feedWith((await admin.get('/console/search?q=' + encodeURIComponent(FULL_NAME))).body, A);
  assert.equal(found.length, 1, '按姓名搜得到他');
  assert.match(found[0]!, new RegExp(FULL_NAME));
  assert.ok(nameForm((await mySettings(admin)).html), '管理员的个人设置上也能填写姓名');
});

test("Clearing the display name: the personal-settings field is empty, the sidebar returns to the username, and the team page shows it no more", SLOW, async () => {
  const member = await story.member('synthetic-member-cleared');
  const web = await story.console(member);
  assert.equal((await submit(web, nameForm((await mySettings(web)).html)!, { full_name: FULL_NAME })).status, 303);
  const cleared = await submit(web, nameForm((await mySettings(web)).html)!, { full_name: '   ' });
  assert.equal(cleared.status, 303, pageText(cleared.body).slice(0, 300));
  const mine = await mySettings(web);
  assert.match(mine.text, /已清除姓名/);
  assert.equal(nameForm(mine.html)?.fields.full_name, '');
  assert.match(navFoot(mine.html).text, /synthetic-member-cleared/);
  assert.doesNotMatch(navFoot(mine.html).text, new RegExp(FULL_NAME));
  const listed = rowsWith((await (await story.console()).get('/console/team?tab=members')).body, 'synthetic-member-cleared');
  assert.equal(listed.length, 1);
  assert.doesNotMatch(listed[0]!, new RegExp(FULL_NAME));
});

test("A display name outside the rule: 101 characters, or a value with a newline, is refused (400, 参数无效, naming the limit and the length received) and nothing is stored; exactly 100 characters is accepted", SLOW, async () => {
  const member = await story.member('synthetic-member-long');
  const web = await story.console(member);
  const form = nameForm((await mySettings(web)).html)!;
  const long = await submit(web, form, { full_name: '名'.repeat(101) });
  assert.equal(long.status, 400);
  for (const fact of [/参数无效/, /姓名/, /100/, /101/]) assert.match(pageText(long.body), fact);
  const broken = await submit(web, form, { full_name: '合成\n姓名' });
  assert.equal(broken.status, 400);
  for (const fact of [/参数无效/, /控制字符/]) assert.match(pageText(broken.body), fact);
  assert.equal(nameForm((await mySettings(web)).html)?.fields.full_name, '', '被拒绝的值一个也没有存');
  assert.equal((await submit(web, form, { full_name: '名'.repeat(100) })).status, 303);
  assert.equal(nameForm((await mySettings(web)).html)?.fields.full_name, '名'.repeat(100));
});

test("Only the member's own display name changes: a forged csrf and a submission from another origin are refused (403); the form carries no member id, and a submission that names someone else still changes only the submitter", SLOW, async () => {
  const member = await story.member('synthetic-member-own');
  const web = await story.console(member);
  const form = nameForm((await mySettings(web)).html)!;
  assert.equal((await web.post(form.action, { csrf: 'forged', full_name: FULL_NAME })).status, 403);
  const foreign = await web.send(form.action, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://192.0.2.10' },
    body: new URLSearchParams({ ...form.fields, full_name: FULL_NAME }).toString(),
  });
  assert.equal(foreign.status, 403);
  assert.deepEqual(Object.keys(form.fields).sort(), ['csrf', 'full_name'], '表单里只有 csrf 和姓名');
  const other = await story.member('synthetic-member-other');
  const otherWeb = await story.console(other);
  assert.equal((await submit(otherWeb, nameForm((await mySettings(otherWeb)).html)!, { full_name: '合成姓名乙', user: member.user.id })).status, 303);
  assert.equal(nameForm((await mySettings(web)).html)?.fields.full_name, '', '他的姓名没有被改');
  assert.equal(nameForm((await mySettings(otherWeb)).html)?.fields.full_name, '合成姓名乙');
});

test("WeCom: once the scan-login application is configured, personal settings show 「未绑定」 and the scan button, and neither the 「机器人」 tab nor the Bot 管理 page has them; after a scan bind they show 「已绑定」 and the bind time, and the bind can be removed", SLOW, async () => {
  await channel();
  const member = await story.member('synthetic-member-scan');
  const web = await story.console(member);
  const before = await mySettings(web);
  assert.match(before.text, /未绑定/);
  assert.ok(bindForm(before.html), '没绑定时有扫码绑定的按钮');
  assert.equal(unbindForm(before.html), undefined);
  const admin = await story.console();
  assert.equal(bindForm((await admin.get('/console/bot')).body), undefined, 'Bot 管理页上不再有扫码绑定的按钮');
  assert.ok(bindForm((await mySettings(admin)).html), '管理员在自己的个人设置里扫码绑定');
  const scan = await bindByScan(web, adapter, 'wecom-user-scan');
  assert.equal(scan.callback.status, 303);
  const bound = await mySettings(web);
  assert.match(bound.text, /已绑定/);
  assert.match(bound.text, /绑定时间/);
  assert.equal(bindForm(bound.html), undefined, '绑定以后不再有扫码绑定的按钮');
  assert.ok(unbindForm(bound.html), '绑定以后有解除绑定的按钮');
});

test("The member removes the bind: personal settings return to 「未绑定」; the same WeCom account asking the bot again gets 403 from the Hub, and the bot host receives nothing; the change record names that member", SLOW, async () => {
  await channel();
  const { member, web } = await boundMember(story, adapter, 'synthetic-member-unbound', 'wecom-user-unbound');
  await enableBot(story, { members: [member] });
  assert.equal((await channelCall(story, adapter, channelMessage('wecom-user-unbound', '解除之前说的话'))).status, 200);
  const form = unbindForm((await mySettings(web)).html);
  assert.ok(form && /解除绑定/.test(form.text));
  assert.equal((await submit(web, form, {})).status, 303);
  const after = await mySettings(web);
  assert.match(after.text, /已解除企业微信绑定/);
  assert.match(after.text, /未绑定/);
  assert.ok(bindForm(after.html), '可以重新扫码绑定');
  for (const op of [{ action: 'authorize', subject: 'wecom-user-unbound' }, channelMessage('wecom-user-unbound', '解除以后说的话')]) {
    const answer = await channelCall(story, adapter, op);
    assert.equal(answer.status, 403, answer.said);
  }
  assert.deepEqual(host.calls('inbound').map((frame) => frame.op.text), ['解除之前说的话'], '解除以后他的话没有到机器人');
  const page = (await (await story.console()).get('/console/team/' + member.user.id)).body;
  const changes = feedWith(page, '解除绑定');
  assert.ok(changes.some((row) => row.includes(member.user.name)), '外部身份变更记录里有一行解除绑定，操作人是他本人：' + changes.join(' | '));
});
