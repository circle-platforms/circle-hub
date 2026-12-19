// Bot 管理: whether the members' bot runs, the model it answers with, who may use it, and the two outside applications it
// works with. Every change is a form in a dialog that runs the matching `circle-hub bot` command; a key is written and never
// shown again.
import { BOT_MODEL_PROTOCOL, BOT_SECRET_SLOT, labelOf, uiLabelOf, type ChannelConnectionState } from '../../../contracts/generated/vocabulary.ts';
import { BotSecretChangeAudit } from '../../../contracts/src/resources.ts';
import { channelStatus, hostProviders, inspectBotRuntimeDir, probeBotSocket, readBotProfile, readChannel, readIdentity, type BotProfile, type ModelProvider } from '../personal-bot.ts';
import { checkbox, count, selectControl } from './components.ts';
import { originOf, type PageContext, type PageResult } from './context.ts';
import { code, html, page, pageLayout, type Html } from './html.ts';
import { actionForm } from './manage.ts';
import { actionLink, evidence, facts, field, formDialog, recordFeed } from './presentation.ts';
import { adminOnly } from './settings.ts';
import { board, box, chip, listTable, when } from './ui.ts';
import { BASE } from 'circle-design/base';

const KEY_HINT = '加密保存，之后不再显示。';

/** The fields typed by hand: only while the bot's host gives no list of services (decision 231). The name is the model's. */
const byHand = (profile: BotProfile | null): Html => html`${field('接口协议', selectControl('protocol', BOT_MODEL_PROTOCOL.map((protocol) => ({ value: protocol, label: uiLabelOf('bot_model_protocol', protocol), selected: profile?.protocol === protocol }))))}
${field('服务地址', html`<input name="endpoint" type="url" required spellcheck="false" value="${profile?.endpoint ?? ''}">`, '服务商文档里的 Base URL，以 https:// 开头')}
${field('模型', html`<input name="model" required spellcheck="false" value="${profile?.model ?? ''}">`)}
${field('密钥', html`<input name="value" type="password" autocomplete="new-password" required>`, KEY_HINT)}`;

/** The first step as Circle's login asks it (decision 231): a service from the host's list and a key; the models come next. */
const byProvider = (providers: readonly ModelProvider[]): Html => html`${field('服务商', selectControl('provider', providers.map(({ id, name }) => ({ value: id, label: id === 'custom' ? '自定义' : name })), { value: '', label: '请选择' }, { required: true }))}
${field('服务地址', html`<input name="base_url" type="url" spellcheck="false">`, '服务商选“自定义”时填写')}
${field('密钥', html`<input name="value" type="password" autocomplete="new-password" required>`, KEY_HINT)}`;

/** The host's list of services, read once in a while: it is Circle's own table and does not change while the host runs. */
const PROVIDERS_KEPT_MS = 10 * 60_000;
const providerCache = new Map<string, { at: number; list: ModelProvider[] }>();
async function providersOf(dataDir: string): Promise<ModelProvider[] | null> {
  const kept = providerCache.get(dataDir);
  if (kept !== undefined && Date.now() - kept.at < PROVIDERS_KEPT_MS) return kept.list;
  const list = await hostProviders(dataDir);
  if (list !== null && list.length > 0) providerCache.set(dataDir, { at: Date.now(), list });
  return list !== null && list.length > 0 ? list : null;
}

async function recentBotSecretChanges(ctx: PageContext): Promise<Array<{ slot: typeof BOT_SECRET_SLOT[number]; action: Parameters<typeof labelOf<'bot_secret_action'>>[1]; by: string; at: string }>> {
  const store = ctx.deps.records.store;
  if (!store) return [];
  try {
    const rawItems = typeof store.findMany === 'function'
      ? await store.findMany({ kind: 'action', key: 'bot.secret.slot', values: [...BOT_SECRET_SLOT] })
      : (await store.list({ kind: 'action', newestFirst: true, limit: 100 })).items;
    return rawItems.flatMap((item) => {
      if (item.schema !== 'bot-secret-change@1') return [];
      const parsed = BotSecretChangeAudit.safeParse(item.body);
      return parsed.success ? [{ slot: parsed.data.slot, action: parsed.data.action, by: parsed.data.by, at: parsed.data.at }] : [];
    }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 20);
  } catch { return []; }
}

const liveTone = (state: ChannelConnectionState) =>
  state === 'connected' ? 'pass' : state === 'connecting' || state === 'reconnecting' ? 'incomplete' : state === 'unanswered' || state === 'not_configured' ? 'unchecked' : 'fail';

async function botBody(ctx: PageContext): Promise<{ state: Html; body: Html }> {
  const vault = typeof ctx.deps.records.vault?.get === 'function' ? ctx.deps.records.vault : null, csrf = ctx.csrf ?? '', stay = '/console/bot', store = ctx.deps.records.bot;
  const [profile, identity, channel, runtime, settings, enablements, users, changes] = await Promise.all([
    vault ? readBotProfile(vault).catch(() => null) : null, vault ? readIdentity(vault).catch(() => null) : null, vault ? readChannel(vault).catch(() => null) : null,
    inspectBotRuntimeDir(ctx.deps.config.dataDir), store ? store.getSettings().catch(() => null) : null, store ? store.listMemberEnablements().catch(() => []) : [],
    ctx.deps.records.principals.list().catch(() => []), recentBotSecretChanges(ctx),
  ]);
  const [host, adapter] = runtime.ok ? await Promise.all([probeBotSocket(ctx.deps.config.dataDir, 'host'), probeBotSocket(ctx.deps.config.dataDir, 'channel')]) : [false, false];
  const running = (on: boolean): string => on ? '运行中' : '没有运行';
  const state = runtime.ok ? chip(running(host), host ? 'pass' : 'unchecked') : chip('异常', 'fail');

  // The model the bot answers with.
  const providers = host ? await providersOf(ctx.deps.config.dataDir) : null;
  const modelCard = box({ title: '模型' }, profile === null ? html`<p>还没有配置。配置后机器人才能回答。</p>` : facts([['模型', profile.model], ['服务地址', profile.endpoint], ['接口协议', uiLabelOf('bot_model_protocol', profile.protocol)]]),
    { foot: html`<div class="${BASE.actions}">${actionLink('#bot-model', profile === null ? '配置…' : '更换…')}${profile === null ? '' : html`${actionForm('bot-test', csrf, '', '测试连接')}${actionForm('bot-disable', csrf, '', '停用', { stay })}`}</div>` });
  const modelDialog = providers === null
    ? formDialog('bot-model', '配置模型', { action: '/console/admin/do/bot-set', csrf, stay, submit: '保存', text: `${host ? '机器人没有给出服务商列表' : '机器人没有运行，读不到服务商列表'}，需要手动填写。`, fields: byHand(profile) })
    : formDialog('bot-model', '配置模型', { action: '/console/admin/do/bot-models', csrf, stay, submit: '列出模型', text: '先选服务商并填密钥，下一步从它提供的模型里选一个。', fields: byProvider(providers) });

  // Who may use it.
  const scope = settings?.enabled_scope ?? 'all', limit = settings?.concurrency_limit ?? 4, explicit = new Map(enablements.map((row) => [row.user_id, row.enabled]));
  const members = users.filter((user) => !user.deleted_at && !user.disabled), allowed = (user: string): boolean => scope === 'all' ? explicit.get(user) !== false : explicit.get(user) === true;
  const memberCard = box({ title: '谁能用', meta: `${scope === 'all' ? '全部用户' : '只有启用的用户'} · 同时最多处理 ${count(limit)} 个问题` }, listTable(members, [
    { head: '用户', min: 'sm', cell: (user) => evidence(user.name) },
    { head: '状态', nowrap: true, cell: (user) => chip(allowed(user.id) ? '已启用' : '未启用', allowed(user.id) ? 'pass' : 'plain') },
    { head: '操作', nowrap: true, cell: (user) => actionForm(allowed(user.id) ? 'bot-member-disable' : 'bot-member-enable', csrf, html`<input type="hidden" name="user" value="${user.id}">`, allowed(user.id) ? '停用' : '启用', { inline: true, stay }) },
  ]), { flush: true, foot: html`<div class="${BASE.actions}"><a href="#bot-scope">更改范围…</a><a href="#bot-limit">更改上限…</a></div>` });
  const memberDialogs = html`${formDialog('bot-scope', '更改范围', { action: '/console/admin/do/bot-scope', csrf, stay, submit: '保存', fields: field('谁能用', selectControl('scope', [{ value: 'all', label: '全部用户，可以逐个停用', selected: scope === 'all' }, { value: 'selected', label: '只有启用的用户', selected: scope === 'selected' }])) })}
${formDialog('bot-limit', '同时处理的上限', { action: '/console/admin/do/bot-limit', csrf, stay, submit: '保存', fields: field('上限', html`<input name="limit" type="number" min="1" max="64" required value="${String(limit)}">`, '1 到 64') })}`;

  // What the adapter says of its connection, asked while the page is drawn (decision 230): the stored flag alone said nothing
  // of whether the Bot ID and the Secret were right.
  const live = channel?.enabled ? await channelStatus(ctx.deps.config.dataDir) : null;
  const channelState = channel === null ? chip('未配置', 'unchecked') : live === null ? chip('已停用', 'plain') : chip(uiLabelOf('channel_connection_state', live.state), liveTone(live.state));
  const channelCard = box({ title: '企业微信机器人', tail: channelState, hint: '用户在企业微信里和它对话。同一个机器人同时只能连一处，别处的连接会被断开。' }, channel === null ? html`<p>配置后，用户可以在企业微信里提问。</p>` : facts([['Bot ID', channel.bot], ['连接程序', running(adapter)]]),
    { foot: html`<div class="${BASE.actions}">${actionLink('#bot-channel', channel === null ? '配置…' : '更换…')}${channel === null ? '' : actionForm(channel.enabled ? 'bot-channel-stop' : 'bot-channel-start', csrf, '', channel.enabled ? '停用' : '启用', channel.enabled ? { stay } : {})}</div>` });
  const channelDialog = formDialog('bot-channel', '配置企业微信机器人', { action: '/console/admin/do/bot-channel', csrf, submit: '保存并连接', text: '企业微信智能机器人的详情页上有 Bot ID 和 Secret。', fields: html`${field('Bot ID', html`<input name="bot" required value="${channel?.bot ?? ''}">`)}${field('Secret', html`<input name="value" type="password" autocomplete="new-password" required>`, KEY_HINT)}` });

  const identityCard = box({ title: '扫码登录', tail: chip(identity ? '已配置' : '未配置', identity ? 'pass' : 'unchecked'), hint: '用户绑定后可以扫码登录控制台，企业微信机器人也靠它认出是谁。' }, identity === null ? html`<p>配置后，用户可以绑定自己的企业身份。</p>` : facts([['租户', identity.tenant], ['应用', identity.application], ['管理员扫码登录', identity.adminLogin ? '允许' : '不允许']]),
    { foot: html`<div class="${BASE.actions}">${actionLink('#bot-identity', identity === null ? '配置…' : '更换…')}</div>` });
  const identityDialog = formDialog('bot-identity', '配置扫码登录', { action: '/console/admin/do/bot-identity', csrf, stay, submit: '保存', text: html`先在外部应用的管理后台把回调地址设为 ${code(originOf(ctx) + '/console/identity/callback')}。`, fields: html`${field('租户标识', html`<input name="tenant" required value="${identity?.tenant ?? ''}">`)}${field('应用标识', html`<input name="application" required value="${identity?.application ?? ''}">`)}${field('应用密钥', html`<input name="value" type="password" autocomplete="new-password" required>`, KEY_HINT)}${checkbox({ name: 'adminLogin', value: '1', checked: identity?.adminLogin, label: '允许管理员扫码登录控制台', hint: '默认不允许：管理员用账号和密码登录。' })}` });

  // Whether the two processes run is said where it matters: the bot's in the title, the adapter's on its card.
  const trouble = runtime.ok ? '' : box({ title: '运行目录有问题' }, html`<p>${evidence(runtime.reason)}</p>`);
  const changeCard = changes.length === 0 ? '' : box({ title: '最近的更改' }, recordFeed(await Promise.all(changes.map(async (row) => ({ text: `${labelOf('bot_secret_action', row.action)}${labelOf('bot_secret_slot', row.slot)}`, detail: await ctx.userName(row.by), time: when(row.at) })))));
  return { state, body: html`<div class="hub-column" data-bot-management>${board(html`${modelCard}${memberCard}`, [trouble, channelCard, identityCard, changeCard])}${modelDialog}${memberDialogs}${channelDialog}${identityDialog}</div>` };
}

export async function botPage(ctx: PageContext): Promise<PageResult> {
  return adminOnly(ctx, async () => {
    const { state, body } = await botBody(ctx);
    return { status: 200, body: page(ctx.chrome('Bot 管理', { active: 'bot', state }), pageLayout(body, { inspector: null })) };
  });
}
