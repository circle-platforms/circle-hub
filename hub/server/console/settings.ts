import { commandBlock } from './presentation.ts';
import { evidence, tooltip, field, facts, fold, technicalCode, technical } from './presentation.ts';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOT_MODEL_PROTOCOL, BOT_SECRET_SLOT, labelOf, uiLabelOf, type ChannelConnectionState } from '../../../contracts/generated/vocabulary.ts';
import { BotSecretChangeAudit } from '../../../contracts/src/resources.ts';
import { MANIFEST_FILE, layoutAt, listBackups } from '../../platform/api.ts';
import { FULL_NAME_MAX, maskPlaceholder, type Team, type Teams } from '../../records/api.ts';
import type { CommandRun } from '../command-bridge.ts';
import { bindingState, channelStatus, hostProviders, inspectBotRuntimeDir, probeBotSocket, readBotProfile, readChannel, readIdentity, type BotProfile, type ModelProvider } from '../personal-bot.ts';
import { commands } from './commands.ts';
import { connectedClients, clientLabel, disconnectRef } from './circles.ts';
import { CLIENT_COLUMNS, clientRow } from './connections.ts';
import { code, href, html, link, liveModule, page, pageLayout, pre, table, themeSwitch, type Html } from './html.ts';
import { circleEntry, componentEntriesNote, originOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { registeredActionForm } from './command-form.ts';
import { actionForm } from './manage.ts';
import { checkbox, emptyLine, errorLine, fieldGrid, segments, selectBox, wideField } from './components.ts';
import { resetRebuildSection } from './reset.ts';
import { box, button, card, chip, commandLink, commandModal, duration, kv, sectionHead, when, type CommandDialog } from './ui.ts';
import { BASE } from 'circle-design/base';
import { avatarClass } from 'circle-design/components/avatar';
import { btnClass } from 'circle-design/components/button';
import { INSPECTOR_PARTS } from 'circle-design/components/inspector';
import { tagClass } from 'circle-design/components/tag';
import { controlClass } from 'circle-design/components/text-field';

export type { HubFacts } from './context.ts';
export { circleEntry, originOf } from './context.ts';

export function certificateFacts(pem: string | null, now: number): { fingerprint: string; daysLeft: number; validTo: string } | null {
  if (pem === null) return null;
  try {
    const cert = new X509Certificate(pem);
    const end = Date.parse(cert.validTo);
    return { fingerprint: cert.fingerprint256, daysLeft: Math.floor((end - now) / 86_400_000), validTo: new Date(end).toISOString() };
  } catch {
    return null;
  }
}

export async function authorityFingerprint(dataDir: string): Promise<string | null> {
  try {
    return new X509Certificate(await readFile(join(dataDir, 'tls', 'ca.crt'))).fingerprint256;
  } catch {
    return null;
  }
}

/** Explains one-time certificate confirmation for browsers and Circle without manual CA installation or restart. */
export function trustSteps(fingerprint?: string | null): Html {
  const digest = typeof fingerprint === 'string' && fingerprint.length > 0
    ? html`<p>服务器证书 SHA-256 指纹：${technicalCode(fingerprint)}</p>`
    : '';
  return fold('HTTPS 证书确认说明（无需手动导入，无需重启）',html`
${digest}
<p>${tooltip('内置自签证书','这个 Hub 使用本机签发的自签 HTTPS 证书；首次在浏览器打开和首次在 Circle 连接各核对并确认一次即可，无需导出或安装 ca.crt，也无需重启浏览器、Circle 或电脑。')}</p>
<ol class="${BASE.meta}">
<li><b>浏览器首次打开</b>：若提示连接存在证书风险，核对上方的服务器证书 SHA-256 指纹（也可在运行 Hub 的服务器上执行 ${code('circle-hub tls status')} 核对），确认继续访问即可。</li>
<li><b>Circle 首次连接</b>：直接按下方地址添加或连接，首次连接弹出证书指纹确认时核对后确认信任一次，之后直接连通。</li>
</ol>
`,{open:true});
}

/**
 * The Hub's storage as it can be read now: the complete backups under the data root (`circle-hub backup` writes them;
 * the newest by its manifest's created_at) and the database's size. Each is null when it cannot be read: unknown, not none.
 */
export async function storageFacts(ctx: PageContext): Promise<{ backups: { count: number; latest_at: string | null } | null; database_bytes: number | null }> {
  let backups: { count: number; latest_at: string | null } | null = null;
  try {
    const dirs = await listBackups(layoutAt(ctx.deps.config.dataDir));
    const newest = dirs.at(-1);
    let latest: string | null = null;
    if (newest !== undefined) {
      const created = (JSON.parse(await readFile(join(newest, MANIFEST_FILE), 'utf8')) as { created_at?: unknown } | null)?.created_at;
      latest = typeof created === 'string' && !Number.isNaN(Date.parse(created)) ? created : null;
    }
    backups = { count: dirs.length, latest_at: latest };
  } catch {
    backups = null;
  }
  let bytes: number | null = null;
  try {
    const size = await ctx.deps.records.store.databaseSize?.();
    bytes = typeof size === 'number' && Number.isFinite(size) ? size : null;
  } catch {
    bytes = null;
  }
  return { backups, database_bytes: bytes };
}

/** The shared binary size formatter, retained under the settings helper name. */
export {size as sizeText} from './format.ts';
import {size as sizeText} from './format.ts';

async function hubState(ctx: PageContext): Promise<Html> {
  const facts = ctx.hub;
  const now = (ctx.deps.now?.() ?? new Date()).getTime();
  const cert = certificateFacts(facts?.certificate ?? null, now);
  const authority = cert === null ? null : await authorityFingerprint(ctx.deps.config.dataDir);
  const service = box({ title: '服务', tail: chip('运行中', 'pass') }, kv([
    ['Hub 版本', facts?.release ? code(facts.release) : '未记录'],
    ['已运行', facts === undefined ? '未记录' : duration(now - facts.startedAt.getTime())],
    ['访问地址', code(originOf(ctx))],
  ]));
  const certificate = cert === null
    ? box({ title: '证书',hint:'启用内置 HTTPS 后显示证书指纹与有效期。', tail: chip('未启用 HTTPS', 'unchecked') }, html`<p class="${BASE.meta}">内置 HTTPS 未启用</p>`)
    : box({ title: '证书', tail: chip(`剩余 ${cert.daysLeft} 天`, cert.daysLeft > 30 ? 'pass' : 'incomplete') }, html`${kv([
        ['颁发机构指纹', authority === null ? '未读到颁发机构证书' : html`${technicalCode(authority)}`],
        ['服务器证书指纹', html`${technicalCode(cert.fingerprint)}`],
        ['有效期至', when(cert.validTo)],
      ])}${ctx.admin ? trustSteps() : ''}`);
  const storage = await storageFacts(ctx);
  const database = box({ title: '数据库', meta: 'PostgreSQL' }, kv([
    ['大小', storage.database_bytes === null ? '暂不可读' : sizeText(storage.database_bytes)],
    ['连接', '仅服务器本地连接，未开放网络端口'],
    ['记录', '仅追加，已写入的记录不可修改'],
  ]));
  const backups = storage.backups;
  const backupState = backups === null
    ? html`<p class="${BASE.meta}">备份信息暂不可读。</p>`
    : backups.count === 0
      ? html`<p class="${BASE.meta}">尚无备份。</p>`
      : kv([['最近备份', backups.latest_at === null ? '时间未读到' : when(backups.latest_at)], ['份数', `${backups.count} 份`]]);
  const backup = box({ title: '备份',hint:'备份在运行 Hub 的服务器上执行。', ...(ctx.admin ? { tail: commandLink(commands.backup(), '备份命令…', btnClass({ variant: 'ghost' })) } : {}) }, backupState);
  // Decision 151, step 8: four cards, two a row, each with its state at the head. They were four bare columns.
  return html`<section class="hub-stack" data-columns="2" data-hub-state>${service}${certificate}${backup}${database}</section>`;
}

export interface SecretRow {
  name: string;
  by: string;
  at: string;
  withdrawn: boolean;
  version: number | null;
  digestRule: string | null;
  length: number | null;
  entry: string | null;
}

export interface Secrets {
  rows: SecretRow[] | null;
  /** The text of `secret list` when the records have no variables port (or it failed). */
  text: CommandRun | null;
}

type VaultSecretMeta = {
  name: string;
  entry: string;
  version: number;
  digest_rule: string;
  length: number;
  set_by: string | null;
  set_at: string | null;
  revoked: boolean;
};

const UNKNOWN = '未知';

async function whoSet(ctx: PageContext, id: string | null | undefined): Promise<string> {
  if (id === null || id === undefined || id === '') return UNKNOWN;
  return ctx.userName(id);
}

function whenOrUnknown(at: string | null | undefined): string {
  return at === null || at === undefined || at === '' ? UNKNOWN : at;
}

export async function secretsOf(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<Secrets> {
  const variables = ctx.deps.records.variables as {
    listSecrets?: (by: typeof ctx.principal) => Promise<VaultSecretMeta[]>;
  } | undefined;
  if (variables?.listSecrets !== undefined) {
    try {
      return {
        rows: await Promise.all((await variables.listSecrets(ctx.principal)).map(async (meta) => ({
          name: meta.name,
          by: await whoSet(ctx, meta.set_by),
          at: whenOrUnknown(meta.set_at),
          withdrawn: meta.revoked,
          version: meta.version,
          digestRule: meta.digest_rule,
          length: meta.length,
          entry: meta.entry,
        }))),
        text: null,
      };
    } catch {}
  }
  return { rows: null, text: run === null ? null : await run(['secret', 'list']) };
}

/**
 * The masking dictionary, for an administrator (B02 R[11], decision 159): the rules in force, what each puts in place of a
 * match, and the commands that change them. A pattern is not a secret and is shown; nothing a rule matched is kept anywhere.
 */
async function maskingCard(ctx: PageContext, dialogs: CommandDialog[]): Promise<Html | null> {
  const store = ctx.deps.records.masking;
  if (store === undefined) return null;
  const set = commands.maskSet();
  dialogs.push(set);
  const hint = '读业务系统的文本内容时，命中规则的片段先换成方括号里的文字再保存；包函数、模型和页面看到的都是替换后的内容，被替换的值 Hub 不保存。只处理文本，表格、压缩包等文件原样保存。成员上传和写入的内容不替换。';
  let body: Html;
  try {
    const state = await store.list(ctx.principal);
    const removals = state.rules.map((rule) => commands.maskRemove(rule.name));
    dialogs.push(...removals);
    body = table(['规则', '替换成', '模式', '操作'], state.rules.map((rule, index) => [rule.name, maskPlaceholder(rule.label), html`${code(rule.pattern)}${rule.ignore_case ? html` <span class="${BASE.meta}">不区分大小写</span>` : ''}`, commandLink(removals[index], '删除…', btnClass({ variant: 'ghost', size: 'sm' }))]), { title: '还没有遮盖规则', text: '业务系统的内容原样保存。添加规则后，命中的密码、密钥等片段在保存前被替换。' }, undefined, undefined, { flush: true });
  } catch {
    body = errorLine('遮盖字典暂不可用');
  }
  return html`<section id="masking">${box({ title: '遮盖字典', hint, tail: commandLink(set, '添加规则…', btnClass({ size: 'sm' })) }, body, { flush: true })}</section>`;
}

export async function settingsPage(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  if (ctx.url.searchParams.get('tab') === TAB_APPEARANCE) return appearanceSettings(ctx, run);
  return ctx.admin ? adminSettings(ctx, run) : memberSettings(ctx);
}

/** The tabs after the first, by the value `tab` has in the address of each; the first tab, the reader's own settings, has none. */
const TAB_SECRETS = 'secrets', TAB_CLIENTS = 'clients', TAB_HUB = 'hub', TAB_BOT = 'bot', TAB_APPEARANCE = 'appearance';
type SettingsTab = typeof TAB_SECRETS | typeof TAB_CLIENTS | typeof TAB_HUB | typeof TAB_BOT | typeof TAB_APPEARANCE | null;

/**
 * The tabs of the settings page (decision 151, step 8; decision 225): first the reader's own settings, then the
 * administrator's credentials or the member's clients, the Hub's state, the bot for an administrator, and last how this
 * browser shows the console.
 */
function settingsTabs(admin: boolean, current: SettingsTab, total?: number): Html {
  return segments('设置内容', [
    { href: '/console/settings', label: '个人设置', current: current === null },
    admin
      ? { href: href('/console/settings', { tab: TAB_SECRETS }), label: '凭据', count: total, current: current === TAB_SECRETS }
      : { href: href('/console/settings', { tab: TAB_CLIENTS }), label: '我的客户端', count: total, current: current === TAB_CLIENTS },
    { href: href('/console/settings', { tab: TAB_HUB }), label: 'Hub 状态', current: current === TAB_HUB },
    ...(admin ? [{ href: href('/console/settings', { tab: TAB_BOT }), label: '机器人', current: current === TAB_BOT }] : []),
    { href: href('/console/settings', { tab: TAB_APPEARANCE }), label: '外观', current: current === TAB_APPEARANCE },
  ], 'data-settings-tabs');
}

/** The number on the second tab: the administrator's credentials, or the member's live clients. */
async function secondTabCount(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<number | undefined> {
  return ctx.admin
    ? (await secretsOf(ctx, run)).rows?.length
    : (await ctx.deps.records.principals.tokens(ctx.principal.id)).filter((token) => token.revoked_at === null).length;
}

/**
 * The reader's own settings, the first tab for every account (decision 225): the user name, role and teams as they are,
 * the full name the reader writes himself, and his binding to the scan-login platform, which he makes and removes here.
 */
async function personalSettings(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  const { principals } = ctx.deps.records;
  const teams = (ctx.deps.records as { teams?: Teams }).teams;
  const csrf = ctx.csrf ?? '';
  const vault = ctx.deps.records.vault;
  const [total, names, bindings, ways, memberships] = await Promise.all([
    secondTabCount(ctx, run),
    principals.fullNames ? principals.fullNames([ctx.principal.id]).catch(() => null) : Promise.resolve(new Map<string, string>()),
    principals.externalIdentityBindings ? principals.externalIdentityBindings(ctx.principal.id).catch(() => null) : Promise.resolve([]),
    typeof vault?.has === 'function' ? bindingState(vault).catch(() => null) : Promise.resolve({ issuer: null, scan: false, code: false }),
    teams ? teams.membershipsMany(ctx.principal, [ctx.principal.id]).catch(() => null) : Promise.resolve(new Map<string, Team[]>()),
  ]);
  const belonging = memberships === null ? '暂不可读' : (memberships.get(ctx.principal.id) ?? []).map((team) => team.name).join('、') || '无';
  // A full name that could not be read is not offered for editing: saving the empty field would erase it.
  const nameCell = names === null
    ? errorLine('姓名暂不可读')
    : html`<form method="post" action="/console/settings/full-name" class="${BASE.actions}" data-full-name-form><input type="hidden" name="csrf" value="${csrf}"><input class="${controlClass()}" id="full-name" name="full_name" aria-label="姓名" maxlength="${String(FULL_NAME_MAX)}" autocomplete="name" value="${names.get(ctx.principal.id) ?? ''}"><button class="${btnClass({ variant: 'primary', size: 'sm' })}" type="submit">保存</button></form>`;
  const info = box({ title: '个人信息', tail: button('/console/password', '修改密码') }, kv([
    ['用户名', evidence(ctx.principal.name)],
    ['姓名', nameCell],
    ['角色', uiLabelOf('permission_role', ctx.principal.role)],
    ['所属团队', belonging],
  ]));
  // Bound means bound under the issuer the channel reads now: a binding left from before the scan-login application was
  // added or removed no longer reaches them (decision 230). With neither way open, any binding of theirs is shown.
  const current = bindings === null || ways === null ? null : bindings.filter((binding) => ways.issuer === null || binding.issuer === ways.issuer);
  const latest = current?.at(-1);
  const unbound = ways !== null && (ways.code || ways.scan)
    ? html`<div class="hub-column">${ways.code ? html`<p class="${BASE.meta}">在企业微信里给机器人发一句话，它会回你一个绑定码。</p><form method="post" action="/console/settings/identity-code" class="${BASE.actions}" data-bind-code-form><input type="hidden" name="csrf" value="${csrf}"><input class="${controlClass()}" name="code" aria-label="绑定码" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required><button class="${btnClass({ variant: 'primary' })}" type="submit">绑定</button></form>` : ''}${ways.scan ? html`<form method="post" action="/console/identity/bind"><input type="hidden" name="csrf" value="${csrf}"><button class="${btnClass({ variant: 'ghost' })}" type="submit">扫码绑定本人身份</button></form>` : ''}</div>`
    : null;
  const wecomBox = current === null
    ? box({ title: '企业微信' }, errorLine('绑定状态暂不可读'))
    : latest !== undefined
      ? box({ title: '企业微信', tail: chip('已绑定', 'pass') }, html`<div class="hub-column">${kv([['绑定时间', when(latest.bound_at)]])}<form method="post" action="/console/settings/identity-unbind"><input type="hidden" name="csrf" value="${csrf}"><button class="${btnClass({ variant: 'secondary' })}" type="submit">解除绑定</button></form></div>`)
      : unbound !== null
        ? box({ title: '企业微信', tail: chip('未绑定', 'unchecked') }, unbound)
        : box({ title: '企业微信' }, html`<p class="${BASE.meta}" data-bot-identity-notice>管理员还没有开通企业微信绑定。</p>`);
  // The card follows their binding while the page is open: a code sent to the bot turns it into 已绑定 (member.identity).
  const wecom = liveModule('wecom-binding', ['member.identity'], wecomBox);
  const body = html`<div class="hub-column" data-settings>${settingsTabs(ctx.admin, null, total)}<div class="hub-column" data-settings-tab="personal"><section class="hub-stack" data-columns="2">${info}${wecom}</section></div></div>`;
  return { status: 200, body: page(ctx.chrome('设置', { active: 'settings', hint: '本人的姓名与企业微信绑定' }), pageLayout(body, { inspector: null })) };
}

/**
 * How this browser shows the console. The theme is the one setting here: the fixed script keeps the choice in the
 * browser, the Hub stores nothing, and without scripts the page follows the system.
 */
async function appearanceSettings(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  const total = await secondTabCount(ctx, run);
  const theme = box(
    { title: '主题', hint: '跟随系统时，控制台随操作系统的浅色或深色显示。' },
    html`<div class="${BASE.actions}">${themeSwitch()}</div><p class="${BASE.meta}">主题保存在这个浏览器里，换浏览器或设备后需要重新选择，不影响其他成员。</p>`,
  );
  const body = html`<div class="hub-column" data-settings>${settingsTabs(ctx.admin, TAB_APPEARANCE, total)}<div class="hub-column" data-settings-tab="appearance">${theme}</div></div>`;
  return { status: 200, body: page(ctx.chrome('设置', { active: 'settings', hint: '控制台在这个浏览器里的显示方式' }), pageLayout(body, { inspector: null })) };
}

/** The form typed by hand: only when the bot host gives no list of services (decision 231). The name is the model's. */
function botModelForm(profile: BotProfile | null, csrf: string): Html {
  const id = 'bot';
  const fields = fieldGrid(html`
    ${field('接口协议', selectBox(html`<select id="${id}-protocol" name="protocol">${BOT_MODEL_PROTOCOL.map((p) => html`<option value="${p}"${profile?.protocol === p ? html` selected` : ''}>${uiLabelOf('bot_model_protocol', p)}</option>`)}</select>`))}
    ${field('服务地址', html`<input id="${id}-endpoint" name="endpoint" type="url" required spellcheck="false" value="${profile?.endpoint ?? ''}">`, '服务商文档里的 Base URL，以 https:// 开头。')}
    ${field('模型', html`<input id="${id}-model" name="model" required spellcheck="false" value="${profile?.model ?? ''}">`)}
    ${field('密钥', html`<input id="${id}-key" name="value" type="password" autocomplete="new-password" required>`, '保存时加密写入密钥库，页面不回显旧密钥。')}
  `);
  return actionForm('bot-set', csrf, fields, '保存', { primary: true });
}

/** The first step of the model form, as Circle's login asks it (decision 231): a service from the host's list and a key. */
function botProviderForm(providers: readonly ModelProvider[], csrf: string): Html {
  const fields = fieldGrid(html`
    ${field('服务商', selectBox(html`<select name="provider" required><option value="">请选择</option>${providers.map((p) => html`<option value="${p.id}">${p.id === 'custom' ? '自定义' : p.name}</option>`)}</select>`))}
    ${field('服务地址（选「自定义」时填写）', html`<input name="base_url" type="url" spellcheck="false">`)}
    ${field('密钥', html`<input name="value" type="password" autocomplete="new-password" required>`, '保存时加密写入密钥库，页面不回显旧密钥。')}
  `);
  return actionForm('bot-models', csrf, fields, '列出模型', { primary: true });
}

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

async function renderBotManagementCards(ctx: PageContext): Promise<Html> {
  const vault = typeof ctx.deps.records.vault?.get === 'function' ? ctx.deps.records.vault : null;
  const csrf = ctx.csrf ?? '';
  const botStore = ctx.deps.records.bot;
  const [profile, identity, channel, runtimeDir, botSettings, enablements, users] = await Promise.all([
    vault ? readBotProfile(vault).catch(() => null) : Promise.resolve(null),
    vault ? readIdentity(vault).catch(() => null) : Promise.resolve(null),
    vault ? readChannel(vault).catch(() => null) : Promise.resolve(null),
    inspectBotRuntimeDir(ctx.deps.config.dataDir),
    botStore ? botStore.getSettings().catch(() => null) : Promise.resolve(null),
    botStore ? botStore.listMemberEnablements().catch(() => []) : Promise.resolve([]),
    ctx.deps.records.principals.list().catch(() => []),
  ]);
  const [hostConnected, channelConnected] = runtimeDir.ok
    ? await Promise.all([probeBotSocket(ctx.deps.config.dataDir, 'host'), probeBotSocket(ctx.deps.config.dataDir, 'channel')])
    : [false, false];
  const socketChip = (ok: boolean) => chip(ok ? '运行中' : '未连接', ok ? 'pass' : 'unchecked');
  const statusBox = box({
    title: '运行状态',
    hint: '显示机器人运行文件夹权限与宿主进程、通道适配器的本地连接状态。',
    tail: chip(runtimeDir.ok && hostConnected ? '运行中' : runtimeDir.ok ? '未连接' : '异常', runtimeDir.ok && hostConnected ? 'pass' : runtimeDir.ok ? 'incomplete' : 'fail'),
  }, kv([
    [html`运行文件夹 ${code('bot-runtime')}`, runtimeDir.ok ? html`${chip('正常', 'pass')} ${code('0700')}` : html`${chip('异常', 'fail')} ${evidence(runtimeDir.reason)}`],
    [html`宿主连接 ${code('host.sock')}`, socketChip(hostConnected)],
    [html`通道连接 ${code('channel.sock')}`, socketChip(channelConnected)],
  ], { wide: true }));

  const providers = runtimeDir.ok && hostConnected ? await providersOf(ctx.deps.config.dataDir) : null;
  const currentModel = profile
    ? html`${kv([['模型', code(profile.model)], ['服务地址', code(profile.endpoint)], ['接口协议', uiLabelOf('bot_model_protocol', profile.protocol)]])}<div class="${BASE.actions}">${actionForm('bot-test', csrf, '', '测试连接', { primary: false })}${actionForm('bot-disable', csrf, '', '停用', { primary: false })}</div>`
    : '';
  const modelCard = box({
    title: '机器人模型',
    hint: '机器人回答问题用的大模型；密钥只写不回显。',
    tail: chip(profile ? '已配置' : '未配置', profile ? 'pass' : 'unchecked'),
  }, html`<div class="hub-column">${currentModel}${providers !== null ? botProviderForm(providers, csrf) : html`<p class="${BASE.meta}">机器人宿主没有回答，只能手填。</p>${botModelForm(profile, csrf)}`}</div>`);

  const scope = botSettings?.enabled_scope ?? 'all';
  const limit = botSettings?.concurrency_limit ?? 4;
  const explicit = new Map(enablements.map((row) => [row.user_id, row.enabled]));
  const activeMembers = users.filter((u) => !u.deleted_at);
  const memberRows = activeMembers.map((u) => {
    const memberEnabled = profile !== null && (scope === 'all' ? explicit.get(u.id) !== false : explicit.get(u.id) === true);
    const toggledOn = scope === 'all' ? explicit.get(u.id) !== false : explicit.get(u.id) === true;
    return [
      evidence(u.name),
      uiLabelOf('permission_role', u.role),
      chip(memberEnabled ? '已启用' : '未启用', memberEnabled ? 'pass' : 'unchecked'),
      actionForm(
        toggledOn ? 'bot-member-disable' : 'bot-member-enable',
        csrf,
        html`<input type="hidden" name="user" value="${u.id}">`,
        toggledOn ? '停用' : '启用',
        { primary: false },
      ),
    ];
  });
  const scopeForm = actionForm(
    'bot-scope',
    csrf,
    fieldGrid(field('启用范围', selectBox(html`<select name="scope"><option value="all"${scope === 'all' ? html` selected` : ''}>全部成员默认启用</option><option value="selected"${scope === 'selected' ? html` selected` : ''}>仅勾选启用的成员可用</option></select>`))),
    '更新范围',
    { primary: false },
  );
  const limitForm = actionForm(
    'bot-limit',
    csrf,
    fieldGrid(field('并发任务上限', html`<input name="limit" type="number" min="1" max="64" required value="${String(limit)}">`, '同时在 Bot 宿主运行的最大任务数（1 至 64）。')),
    '保存并发上限',
    { primary: false },
  );
  const memberCard = box(
    {
      title: '成员启用与并发',
      hint: '控制哪些成员可以使用 Bot 能力，并设置 Bot 宿主全局并发上限。',
      tail: chip(scope === 'all' ? '全部成员' : '按成员启用', 'plain'),
    },
    html`<div class="hub-column">${scopeForm}${limitForm}${table(['成员', '角色', 'Bot 状态', '操作'], memberRows, { title: '尚无可用成员', text: '创建成员后在此控制 Bot 使用权限。' }, undefined, undefined, { flush: true })}</div>`,
    { flush: memberRows.length > 0 },
  );

  const applicationForm = actionForm('bot-identity', csrf, fieldGrid(html`
    ${field('租户标识', html`<input name="tenant" id="bot-tenant" required value="${identity?.tenant ?? ''}">`, '填写外部身份平台中的组织或企业租户标识。')}
    ${field('登录应用标识', html`<input name="application" id="bot-app" required value="${identity?.application ?? ''}">`, '填写外部扫码登录应用的应用标识。')}
    ${field('登录应用密钥', html`<input name="value" id="bot-app-secret" type="password" autocomplete="new-password" required>`, '从外部应用管理后台获取密钥；保存时加密写入密钥库，不回显旧密钥。')}
    ${checkbox({ name: 'adminLogin', value: '1', checked: identity?.adminLogin, label: '允许管理员账号用扫码登录控制台', wide: true })}
    ${wideField(html`<p class="${BASE.meta}">默认不允许：管理员账号用账号和密码登录，绑定的外部身份只用于企业微信机器人。勾选并保存后，绑定了外部身份的管理员也可以用扫码登录。</p>`)}
  `), '保存登录应用', { primary: true });
  const identityCard = box({
    title: '扫码登录应用',
    hint: '配置外部扫码登录应用参数与回调地址；成员绑定后可用于控制台扫码登录，企业微信机器人也据此认人。',
    tail: chip(identity ? '已配置' : '未配置', identity ? 'pass' : 'unchecked'),
  }, html`<p class="${BASE.meta}">请在外部应用管理后台将回调地址设为 ${code(originOf(ctx) + '/console/identity/callback')}，再填入租户标识、登录应用标识与密钥。</p>${applicationForm}`);

  const channelForm = actionForm('bot-channel', csrf, fieldGrid(html`
    ${field('机器人标识（Bot ID）', html`<input name="bot" id="channel-id" required value="${channel?.bot ?? ''}">`, '企业微信智能机器人详情页上的 Bot ID。')}
    ${field('机器人密钥（Secret）', html`<input name="value" id="channel-secret" type="password" autocomplete="new-password" required>`, '企业微信智能机器人详情页上的 Secret；保存时加密写入密钥库，不回显旧密钥。')}
  `), '保存', { primary: true });
  // What the adapter says of its connection, asked while the page is drawn (decision 230): the stored flag alone said nothing
  // of whether the Bot ID and the Secret were right.
  const live = channel?.enabled ? await channelStatus(ctx.deps.config.dataDir) : null;
  const liveTone = (state: ChannelConnectionState) =>
    state === 'connected' ? 'pass' : state === 'connecting' || state === 'reconnecting' ? 'incomplete' : state === 'unanswered' || state === 'not_configured' ? 'unchecked' : 'fail';
  const channelChip = channel === null
    ? chip('未配置', 'unchecked')
    : live === null
      ? chip('已停用', 'incomplete')
      : chip(uiLabelOf('channel_connection_state', live.state), liveTone(live.state));
  const channelCard = box({
    title: '企业微信 API 配置',
    hint: '企业微信智能机器人（API 模式）收发消息用的配置。',
    tail: channelChip,
  }, html`<p class="${BASE.meta}">保存后马上连上。同一个机器人同时只能连一处，别处用这个机器人的连接会被断开。</p>${channelForm}${channel ? html`<div class="${BASE.actions}">${actionForm(channel.enabled ? 'bot-channel-stop' : 'bot-channel-start', csrf, '', channel.enabled ? '停用' : '启用', { primary: false })}</div>` : ''}`);

  const changes = await recentBotSecretChanges(ctx);
  const changeRows = await Promise.all(changes.map(async (row) => [labelOf('bot_secret_slot', row.slot), labelOf('bot_secret_action', row.action), await ctx.userName(row.by), when(row.at)]));
  const auditBox = box(
    { title: '最近配置变更', hint: '记录每次机器人模型、扫码登录应用与企业微信 API 配置的更改，不含密钥原文。' },
    table(['配置项', '操作', '操作人', '时间'], changeRows, { title: '尚无配置变更记录', text: '保存、停用或启停机器人配置后，变更记录列在这里。' }, undefined, undefined, { flush: true }),
    { flush: changeRows.length > 0 },
  );
  return html`${statusBox}${modelCard}${memberCard}${identityCard}${channelCard}${auditBox}`;
}

export async function botPage(ctx: PageContext, _run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  return adminOnly(ctx, async () => {
    const cards = await renderBotManagementCards(ctx);
    return {
      status: 200,
      body: page(
        ctx.chrome('Bot 管理', { active: 'bot', hint: '配置机器人模型、成员启用权限、并发上限、扫码登录应用与企业微信 API' }),
        pageLayout(html`<div class="hub-column" data-bot-management>${cards}</div>`, { inspector: null }),
      ),
    };
  });
}

async function adminBotSettings(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  const secrets = await secretsOf(ctx, run);
  const cards = await renderBotManagementCards(ctx);
  const body = html`<div class="hub-column" data-settings>${settingsTabs(true, TAB_BOT, secrets.rows?.length)}<div class="hub-column" data-settings-tab="bot">${cards}</div></div>`;
  return { status: 200, body: page(ctx.chrome('设置', { active: 'settings', hint: '配置机器人模型、扫码登录应用、企业微信 API 与运行状态' }), pageLayout(body, { inspector: null })) };
}

async function adminSettings(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  const tab = ctx.url.searchParams.get('tab');
  if (tab === TAB_BOT) return adminBotSettings(ctx, run);
  if (tab !== TAB_HUB && tab !== TAB_SECRETS && !ctx.url.searchParams.has('secret')) return personalSettings(ctx, run);
  const dialogs: CommandDialog[] = [];
  const secrets = await secretsOf(ctx, run);
  const secretName=ctx.url.searchParams.get('secret'),selectedSecret=secrets.rows?.find(secret=>secret.name===secretName);
  if(secretName&&!selectedSecret)return neutralPage(ctx);
  const hub = !selectedSecret && ctx.url.searchParams.get('tab') === 'hub';
  let secretBody: Html;
  if (secrets.rows !== null) {
    const rows = secrets.rows.map((secret) => {
      const set = commands.secretSet(secret.name);
      const unset = commands.secretUnset(secret.name);
      if (!secret.withdrawn&&secret.name===secretName) dialogs.push(set, unset);
      return [
        link('/console/settings',secret.name,{secret:secret.name}),
        secret.by,
        secret.at === UNKNOWN ? UNKNOWN : when(secret.at),
        secret.withdrawn ? chip('已吊销', 'unchecked') : html`<span class="${BASE.meta}">•••••••• 已加密</span>`,
      ];
    });
    secretBody = table([tooltip('名称', '业务系统与运行环境的凭据加密保存；页面、记录与模型只可见名称。更新与吊销在运行 Hub 的服务器上执行'), '设置人', '更新时间', '内容'], rows, { title: '尚无凭据', text: '接入业务系统时设置。' },undefined,{selected:secrets.rows.findIndex(secret=>secret.name===secretName),hrefs:secrets.rows.map(secret=>'/console/settings?'+new URLSearchParams({secret:secret.name}))},{flush:true});
  } else if (secrets.text === null) {
    secretBody = errorLine('凭据列表暂不可用');
  } else if (secrets.text.code === 0) {
    secretBody = secrets.text.stdout.length > 0 ? pre(secrets.text.stdout.join('\n')) : html`${emptyLine(html`尚无凭据：接入业务系统时设置`, { card: true })}`;
  } else {
    secretBody = html`<pre class="${BASE.failed}"><code>${[...secrets.text.stdout, ...secrets.text.stderr].join('\n')}</code></pre>`;
  }
  // The masking dictionary stands under the credentials (B02 R[11]): what the Hub replaces in a business system's answer.
  const masking = hub ? null : await maskingCard(ctx, dialogs);
  // The host operations and their dialogs are the Hub tab's; the credential tab carries no dialog nothing on it opens.
  const stopping = [commands.backup(), commands.restore(), commands.tlsIssue()];
  if (hub) dialogs.push(...stopping);
  const setSecret = hub || selectedSecret ? '' : card(
    { title: '设置凭据', hint: '不必先有资源或执行器引用这个名字；内容只进密钥库，不进命令参数和页面。' },
    registeredActionForm('secret-set', ctx.csrf ?? '', '设置', { primary: true }),
  );
  const content = hub
    ? html`${await hubState(ctx)}
${box({title:'服务器上的操作',hint:'控制台不执行这些操作；在运行 Hub 的服务器上执行。部署与回滚在运行 Hub 的服务器上通过 circle-hub deploy 和 circle-hub rollback 执行。'}, html`<div class="${BASE.actions}">${stopping.map((dialog) => commandLink(dialog, dialog.title))}</div>`)}
${resetRebuildSection(ctx)}`
    : html`<section id="secrets">${box(null, secretBody, { flush: secrets.rows !== null })}</section>${setSecret}${masking ?? ''}`;
  const body = html`<div class="hub-column" data-settings>${settingsTabs(true, hub ? TAB_HUB : TAB_SECRETS, secrets.rows?.length)}<div class="hub-column" data-settings-tab="${hub ? 'hub' : 'secrets'}">${content}</div>
${liveModule('dialogs', ['member.connected'], dialogs.filter(dialog=>!selectedSecret||!dialog.id.startsWith('cmd-secret')).map(commandModal))}</div>`;
  const inspectorFacts: Array<readonly [string, string | Html]> = selectedSecret ? [
    ['内容', selectedSecret.withdrawn ? '已吊销' : '已加密'],
    ['设置人', selectedSecret.by],
    ['更新时间', selectedSecret.at === UNKNOWN ? UNKNOWN : when(selectedSecret.at)],
    ...(selectedSecret.version === null ? [] : [['版本', String(selectedSecret.version)] as const]),
    ...(selectedSecret.digestRule === null ? [] : [['摘要规则', selectedSecret.digestRule] as const]),
    ...(selectedSecret.length === null ? [] : [['长度', String(selectedSecret.length)] as const]),
  ] : [];
  return {
    status: 200,
    body: page(ctx.chrome('设置', {
      active: 'settings',
      hint: '凭据与 Hub 状态；需人工处理的事项在运行 Hub 的服务器上完成',

    }),pageLayout(body,{detail:!!selectedSecret,back:{href:href('/console/settings',{tab:TAB_SECRETS}),label:'返回设置'},inspector:selectedSecret?html`<div data-inspector-content><span class="${tagClass()}">凭据</span><h2 class="${INSPECTOR_PARTS.title}">${selectedSecret.name}</h2>${facts(inspectorFacts)}${selectedSecret.entry?technical(html`<div>${code(selectedSecret.entry)}</div>`):''}<footer class="${INSPECTOR_PARTS.foot}">${selectedSecret.withdrawn?'':html`${commandLink(commands.secretUnset(selectedSecret.name),'吊销…',btnClass({ variant: 'danger' }))}${commandLink(commands.secretSet(selectedSecret.name),'更新…',btnClass({ variant: 'primary' }))}`}</footer>${dialogs.filter(dialog=>dialog.id.startsWith('cmd-secret')).map(commandModal)}</div>`:null})),
  };
}

async function memberSettings(ctx: PageContext): Promise<PageResult> {
  const tab = ctx.url.searchParams.get('tab');
  if (tab !== TAB_HUB && tab !== TAB_CLIENTS && !ctx.url.searchParams.has('disconnect')) return personalSettings(ctx, null);
  const hub = tab === TAB_HUB;
  const tokens = await ctx.deps.records.principals.tokens(ctx.principal.id);
  const clients = hub ? [] : await connectedClients(ctx.deps.records, tokens.filter(token => token.revoked_at === null).map(token => ({ token, owner: ctx.principal.name })));
  const selectedRef = (ctx.url.searchParams.get('disconnect') ?? '').trim();
  const selectedClient = selectedRef ? clients.find(client => disconnectRef(client.token.id) === selectedRef) : undefined;
  const rows = clients.map(client => [
    ...clientRow(client, clientLabel(client)),
    html`<a href="/console/settings?disconnect=${disconnectRef(client.token.id)}">断开</a>`,
  ]);
  const formsFor = selectedClient ? [selectedClient] : clients;
  const disconnectControls = formsFor.length > 0
    ? card(
        { title: '断开已连接的客户端' },
        html`<div class="hub-column">${formsFor.map(client => {
          const label = clientLabel(client);
          return html`<form method="post" action="/console/settings/disconnect"><input type="hidden" name="csrf" value="${ctx.csrf ?? ''}"><input type="hidden" name="token" value="${disconnectRef(client.token.id)}"><button class="${btnClass({ variant: 'ghost', size: 'sm' })}" type="submit">断开 ${label}</button></form>`;
        })}</div>`,
      )
    : '';
  const content = hub ? await hubState(ctx) : html`<section class="hub-stack" data-columns="2" id="mine">
${liveModule('my-circles', ['member.connected'], card({ title: ctx.principal.name, lead: html`<span class="${avatarClass()}" aria-hidden="true">${[...ctx.principal.name][0] ?? ''}</span>`, tail: chip(uiLabelOf('permission_role', ctx.principal.role), 'plain') }, html`${sectionHead('我的客户端', undefined, undefined, undefined, '每台设备上的客户端独立连接；名称和版本照客户端报的写；不再使用的设备可在下方断开')}${table([...CLIENT_COLUMNS,'操作'], rows, { title: '尚无已连接的客户端', text: '按“连接新的客户端”的配置连接后，客户端列在这里。' })}${disconnectControls}`))}
${card({ title: '连接新的客户端', meta: 'MCP 标准连接确认',hint:'下面是 mcpServers 格式的条目；其他客户端按各自的格式填写同一 MCP 地址。客户端发起连接后，在浏览器中登录控制台并确认连接。' }, html`${commandBlock(circleEntry(originOf(ctx), false))}${componentEntriesNote(ctx.deps, originOf(ctx))}`)}
</section>`;
  const body = html`<div class="hub-column" data-settings>${settingsTabs(false, hub ? TAB_HUB : TAB_CLIENTS, tokens.filter(token => token.revoked_at === null).length)}<div class="hub-column" data-settings-tab="${hub ? 'hub' : 'mine'}">${content}</div></div>`;
  return { status: 200, body: page(ctx.chrome('设置', { active: 'settings', hint: '我的客户端与 Hub 状态',  }),pageLayout(body,{inspector:null})) };
}

/** The old management pages of decision 122 land here; a member gets the neutral page as before. */
export function adminOnly(ctx: PageContext, render: () => Promise<PageResult>): Promise<PageResult> {
  return ctx.admin ? render() : Promise.resolve(neutralPage(ctx));
}

