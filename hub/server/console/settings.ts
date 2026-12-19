import { actionLink, commandBlock, confirmation, evidence, facts, field, fold, formDialog, technical, technicalCode, techText, tooltip } from './presentation.ts';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { MANIFEST_FILE, layoutAt, listBackups } from '../../platform/api.ts';
import { FULL_NAME_MAX, maskPlaceholder, type Team } from '../../records/api.ts';
import type { CommandRun } from '../command-bridge.ts';
import { bindingState } from '../personal-bot.ts';
import { commands } from './commands.ts';
import { connectedClients, connectionText, clientLabel, disconnectRef, type ConnectedClient } from './circles.ts';
import { CLIENT_COLUMNS } from './connections.ts';
import { asChild, code, emptyBlock, fromDesign, href, html, link, liveModule, page, pageLayout, pre, themeSwitch, type Html } from './html.ts';
import { circleEntry, componentEntriesNote, originOf, neutralPage, type PageContext, type PageResult } from './context.ts';
import { errorLine, fieldFold, postForm, segments, submitButton } from './components.ts';
import { resetRebuildSection } from './reset.ts';
import { passwordPath, settingsPath } from './routes.ts';
import { board, box, chip, commandLink, commandModal, duration, listTable, when, type CommandDialog } from './ui.ts';
import { BASE } from 'circle-design/base';
import { btnClass } from 'circle-design/components/button';
import { INSPECTOR_PARTS, inspectorHead } from 'circle-design/components/inspector';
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
<p>${tooltip('内置自签证书','这个 Hub 使用本机签发的自签 HTTPS 证书；首次在浏览器打开和首次在 Circle 连接各检查并确认一次即可，无需导出或安装 ca.crt，也无需重启浏览器、Circle 或电脑。')}</p>
<ol class="${BASE.meta}">
<li><b>浏览器首次打开</b>：若提示连接存在证书风险，检查上方的服务器证书 SHA-256 指纹（也可在运行 Hub 的服务器上执行 ${code('circle-hub tls status')} 检查），确认继续访问即可。</li>
<li><b>Circle 首次连接</b>：直接按下方地址添加或连接，首次连接弹出证书指纹确认时检查后确认信任一次，之后直接连通。</li>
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

/** How the Hub runs: its address, its certificate and its storage, beside the backups and, for an administrator, starting over. */
async function hubState(ctx: PageContext): Promise<Html> {
  const hub = ctx.hub, now = (ctx.deps.now?.() ?? new Date()).getTime(), storage = await storageFacts(ctx), backups = storage.backups;
  const service = box({ title: '服务' }, facts([
    ['访问地址', originOf(ctx)], ['已运行', hub === undefined ? '没有记录' : duration(now - hub.startedAt.getTime())], ['数据库大小', storage.database_bytes === null ? '暂不可读' : sizeText(storage.database_bytes)], ...(hub?.release ? [['版本', code(hub.release)] as const] : []),
  ]));
  const cert = certificateFacts(hub?.certificate ?? null, now), authority = cert === null ? null : await authorityFingerprint(ctx.deps.config.dataDir), issue = commands.tlsIssue();
  const certificate = cert === null
    ? box({ title: 'HTTPS 证书' }, html`<p>没有启用内置 HTTPS。</p>`)
    : box({ title: 'HTTPS 证书', tail: chip(`剩余 ${cert.daysLeft} 天`, cert.daysLeft > 30 ? 'pass' : 'incomplete') }, html`${facts([['有效期至', when(cert.validTo)], ['证书指纹', technicalCode(cert.fingerprint)], ...(authority === null ? [] : [['颁发机构指纹', technicalCode(authority)] as const])])}${ctx.admin ? trustSteps() : ''}`, ctx.admin ? { foot: commandLink(issue, '重新签发…', btnClass({ variant: 'secondary' })) } : {});
  const save = commands.backup(), restore = commands.restore();
  const backup = box({ title: '备份' }, backups === null ? html`<p>备份信息暂不可读。</p>` : backups.count === 0 ? html`<p>还没有备份。</p>` : facts([['最近一次', backups.latest_at === null ? '没有读到时间' : when(backups.latest_at)], ['份数', `${backups.count} 份`]]),
    ctx.admin ? { foot: html`<div class="${BASE.actions}">${commandLink(save, '备份…', btnClass({ variant: 'secondary' }))}${commandLink(restore, '恢复…', btnClass({ variant: 'secondary' }))}</div>` } : {});
  const reset = ctx.admin ? box({ title: '重置' }, html`<p>清掉选定的内容，或回到空库重新开始。执行前先备份并归档现在的数据。</p>`, { foot: actionLink('#reset-rebuild', '重置…', 'danger') }) : '';
  return html`${board(html`<div class="hub-column" data-hub-state>${service}${certificate}</div>`, [backup, reset])}${ctx.admin ? html`${resetRebuildSection(ctx)}${[save, restore, ...(cert === null ? [] : [issue])].map(commandModal)}` : ''}`;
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
async function maskingCard(ctx: PageContext): Promise<{ card: Html | ''; dialogs: CommandDialog[] }> {
  const store = ctx.deps.records.masking;
  if (store === undefined) return { card: '', dialogs: [] };
  const set = commands.maskSet(), hint = '读业务系统的文本时，命中规则的片段先换成方括号里的文字再保存，被替换的值不保存。表格、压缩包和用户上传的内容不处理。';
  const add = { foot: html`<a href="#${set.id}">添加规则…</a>` };
  try {
    const { rules } = await store.list(ctx.principal), removals = new Map(rules.map((rule) => [rule.name, commands.maskRemove(rule.name)]));
    const card = rules.length === 0 ? box({ title: '遮盖字典', hint }, html`<p>还没有规则，读到的内容原样保存。</p>`, add) : box({ title: '遮盖字典', hint }, listTable(rules, [
      { head: '规则', cell: (rule) => rule.name },
      { head: '替换成', nowrap: true, cell: (rule) => maskPlaceholder(rule.label) },
      { head: '匹配', cell: (rule) => html`${code(rule.pattern)}${rule.ignore_case ? html` <span class="${BASE.meta}">不区分大小写</span>` : ''}` },
      { head: '操作', nowrap: true, cell: (rule) => commandLink(removals.get(rule.name)!, '删除…', btnClass({ variant: 'secondary', size: 'sm' })) },
    ]), { flush: true, ...add });
    return { card: html`<section id="masking">${card}</section>`, dialogs: [set, ...removals.values()] };
  } catch {
    return { card: box({ title: '遮盖字典', hint }, errorLine('遮盖字典暂不可用')), dialogs: [] };
  }
}

type SettingsTab = 'personal' | 'clients' | 'secrets' | 'hub';
const SETTINGS_TAB_LABEL: Readonly<Record<SettingsTab, string>> = { personal: '个人', clients: '我的客户端', secrets: '凭据', hub: 'Hub' };

/** The reader's own settings and clients, then the administrator's credentials, and last the Hub itself. */
export async function settingsPage(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<PageResult> {
  const shown: readonly SettingsTab[] = ctx.admin ? ['personal', 'clients', 'secrets', 'hub'] : ['personal', 'clients', 'hub'], params = ctx.url.searchParams;
  const tab = params.has('disconnect') ? 'clients' : ctx.admin && params.has('secret') ? 'secrets' : shown.find((key) => key === params.get('tab')) ?? 'personal';
  const part = tab === 'personal' ? await personalPart(ctx) : tab === 'clients' ? await clientsPart(ctx) : tab === 'secrets' ? await secretsPart(ctx, run) : { content: await hubState(ctx) };
  if (part === null) return neutralPage(ctx);
  const tabs = segments('设置内容', shown.map((key) => ({ href: href(settingsPath(), key === 'personal' ? {} : { tab: key }), label: SETTINGS_TAB_LABEL[key], current: key === tab })), 'data-settings-tabs');
  const body = html`<div class="hub-column" data-settings>${tabs}<div class="hub-column" data-settings-tab="${tab}">${part.content}</div></div>`;
  return {
    status: 200,
    body: page(ctx.chrome('设置', { active: 'settings', ...(part.actions === undefined ? {} : { actions: part.actions }) }), pageLayout(body, { inspector: part.pane ?? null, detail: part.pane !== undefined, back: { href: href(settingsPath(), { tab }), label: '返回列表' } })),
  };
}

/** What one tab puts on the page: its content, the pane of the selected row and the buttons of the title row. */
interface SettingsPart { content: Html; pane?: Html; actions?: Html }

/**
 * The reader's own settings (decision 225): the user name, role and teams as they are, the full name the reader writes
 * himself, his binding to the scan-login platform, which he makes and removes here, and how this browser shows the console.
 */
async function personalPart(ctx: PageContext): Promise<SettingsPart> {
  const { principals, teams, vault } = ctx.deps.records, csrf = ctx.csrf ?? '', me = ctx.principal.id;
  const [names, bindings, ways, memberships] = await Promise.all([
    principals.fullNames ? principals.fullNames([me]).catch(() => null) : new Map<string, string>(),
    principals.externalIdentityBindings ? principals.externalIdentityBindings(me).catch(() => null) : [],
    typeof vault?.has === 'function' ? bindingState(vault).catch(() => null) : { issuer: null, scan: false, code: false },
    teams ? teams.membershipsMany(ctx.principal, [me]).catch(() => null) : new Map<string, Team[]>(),
  ]);
  // A full name that could not be read is not offered for editing: saving the empty field would erase it.
  const nameCell = names === null ? errorLine('姓名暂不可读')
    : html`<form method="post" action="/console/settings/full-name" class="${BASE.actions}" data-full-name-form><input type="hidden" name="csrf" value="${csrf}"><input class="${controlClass()}" id="full-name" name="full_name" aria-label="姓名" maxlength="${String(FULL_NAME_MAX)}" autocomplete="name" value="${names.get(me) ?? ''}">${submitButton('保存', { small: true, secondary: true })}</form>`;
  const info = box({ title: '账户' }, facts([
    ['用户名', evidence(ctx.principal.name)], ['姓名', nameCell], ['角色', uiLabelOf('permission_role', ctx.principal.role)],
    ['团队', memberships === null ? '暂不可读' : (memberships.get(me) ?? []).map((team) => team.name).join('、') || '没有加入团队'],
  ]), { foot: link(passwordPath(), '修改密码') });
  // Bound means bound under the issuer the channel reads now: a binding left from before the scan-login application was
  // added or removed no longer reaches them (decision 230). With neither way open, any binding of theirs is shown.
  const current = bindings === null || ways === null ? null : bindings.filter((binding) => ways.issuer === null || binding.issuer === ways.issuer), latest = current?.at(-1);
  const byCode = html`<p>在企业微信里给机器人发一句话，它会回一个绑定码。</p><form method="post" action="/console/settings/identity-code" class="${BASE.actions}" data-bind-code-form><input type="hidden" name="csrf" value="${csrf}"><input class="${controlClass()}" name="code" aria-label="绑定码" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required>${submitButton('绑定')}</form>`;
  const wecomCard = current === null ? box({ title: '企业微信' }, errorLine('绑定状态暂不可读'))
    : latest !== undefined ? box({ title: '企业微信', tail: chip('已绑定', 'pass') }, facts([['绑定时间', when(latest.bound_at)]]), { foot: actionLink('#unbind-identity', '解除绑定…', 'danger') })
      : ways !== null && (ways.code || ways.scan) ? box({ title: '企业微信', tail: chip('未绑定', 'unchecked') }, html`<div class="hub-stack">${ways.code ? byCode : ''}${ways.scan ? postForm({ action: '/console/identity/bind', csrf, fields: '', submit: '扫码绑定本人身份', primary: !ways.code ? undefined : false }) : ''}</div>`)
        : box({ title: '企业微信' }, html`<p data-bot-identity-notice>管理员还没有开通企业微信绑定。</p>`);
  const unbind = latest === undefined ? '' : confirmation('unbind-identity', '解除企业微信绑定', html`<p>解除后，企业微信里的机器人不再认得这个账户，也不能再扫码登录。可以重新绑定。</p>`, postForm({ action: '/console/settings/identity-unbind', csrf, fields: '', submit: '解除绑定', danger: true }), { tone: 'danger' });
  const theme = box({ title: '外观', hint: '只影响这个浏览器。跟随系统时，随操作系统的浅色或深色显示。' }, html`<div class="${BASE.actions}">${themeSwitch()}</div>`);
  // The card follows the binding while the page is open: a code sent to the bot turns it into 已绑定 (member.identity).
  return { content: board(info, [liveModule('wecom-binding', ['member.identity'], html`${wecomCard}${unbind}`), theme]) };
}

/** The reader's own clients, beside what connects a new one. */
async function clientsPart(ctx: PageContext): Promise<SettingsPart> {
  const csrf = ctx.csrf ?? '', tokens = (await ctx.deps.records.principals.tokens(ctx.principal.id)).filter((token) => token.revoked_at === null);
  const clients = await connectedClients(ctx.deps.records, tokens.map((token) => ({ token, owner: ctx.principal.name }))), asked = (ctx.url.searchParams.get('disconnect') ?? '').trim();
  const refOf = (client: ConnectedClient): string => disconnectRef(client.token.id), dialogOf = (client: ConnectedClient): string => `disconnect-${refOf(client)}`;
  const list = clients.length === 0 ? box(null, emptyBlock({ title: '还没有连接客户端', text: '把右边的配置加进客户端，连接后列在这里。' }, { card: true })) : box(null, listTable(clients, [
    { head: CLIENT_COLUMNS[0], min: 'sm', cell: clientLabel },
    { head: CLIENT_COLUMNS[2], cell: connectionText },
    { head: CLIENT_COLUMNS[3], nowrap: true, cell: (client) => client.token.last_used_at === null ? '还没有用过' : when(client.token.last_used_at) },
    { head: '操作', nowrap: true, cell: (client) => actionLink(`#${dialogOf(client)}`, '断开…', 'secondary', { small: true }) },
  ], { selected: clients.findIndex((client) => refOf(client) === asked) }), { flush: true });
  const connect = box({ title: '连接新的客户端', hint: '这是 mcpServers 格式的配置；其他客户端按自己的格式填写同一个地址。' }, html`<div class="hub-stack"><p>把下面的配置加进客户端，再在打开的网页里登录并确认连接。</p>${commandBlock(circleEntry(originOf(ctx), false))}${componentEntriesNote(ctx.deps, originOf(ctx))}</div>`);
  const dialogs = clients.map((client) => confirmation(dialogOf(client), '断开客户端', html`<p>它的凭据立即失效，再用时要重新连接。</p>`, postForm({ action: '/console/settings/disconnect', csrf, fields: html`<input type="hidden" name="token" value="${refOf(client)}">`, actions: submitButton(html`断开 ${clientLabel(client)}`, { danger: true }) }), { tone: 'danger' }));
  return { content: html`<div id="mine">${board(liveModule('my-circles', ['member.connected'], html`${list}${dialogs}`), [connect])}</div>` };
}

/** The credentials the Hub keeps for the business systems and the environments: names and versions, never the contents. Null for a name that does not exist. */
async function secretsPart(ctx: PageContext, run: ((argv: string[]) => Promise<CommandRun>) | null): Promise<SettingsPart | null> {
  const secrets = await secretsOf(ctx, run), wanted = ctx.url.searchParams.get('secret'), selected = secrets.rows?.find((secret) => secret.name === wanted);
  if (wanted && !selected) return null;
  const to = (secret: SecretRow): string => href(settingsPath(), { secret: secret.name }), setAt = ({ at }: SecretRow): unknown => at === UNKNOWN ? UNKNOWN : when(at);
  const rows = secrets.rows ?? [], hint = '业务系统和测试环境用的密码和令牌，加密保存；页面、记录和模型只看得到名字。';
  const list = secrets.rows === null
    ? box({ title: '凭据', hint }, secrets.text?.code === 0 ? pre(secrets.text.stdout.join('\n') || '还没有凭据') : errorLine('凭据列表暂不可用'))
    : rows.length === 0 ? box(null, emptyBlock({ title: '还没有凭据', text: '接入业务系统时填写的密码和令牌列在这里，也可以先设置好。' }, { card: true }))
      : box({ title: '凭据', meta: `${rows.length} 个`, hint }, listTable(rows, [
        { head: '名称', min: 'sm', cell: (secret) => html`<a href="${to(secret)}">${secret.name}</a>` },
        { head: '设置人', nowrap: true, cell: (secret) => secret.by },
        { head: '更新时间', nowrap: true, cell: setAt },
        { head: '状态', nowrap: true, cell: (secret) => secret.withdrawn ? chip('已吊销', 'unchecked') : chip('可用', 'pass'), skip: rows.every((secret) => !secret.withdrawn) },
      ], { to, selected: rows.findIndex((secret) => secret.name === selected?.name) }), { flush: true });
  const masking = await maskingCard(ctx);
  const create = formDialog('set-secret', '设置凭据', { action: '/console/admin/do/secret-set', csrf: ctx.csrf ?? '', submit: '设置', stay: href(settingsPath(), { tab: 'secrets' }), text: '内容加密保存，之后不再显示。名称已经存在时换成新内容。',
    fields: html`${field('名称', html`<input name="name" required autocomplete="off" spellcheck="false" placeholder="DEMO_TOKEN" pattern="[A-Z][A-Z0-9_]{0,63}" data-format-note="只能用大写字母、数字和下划线，以字母开头，例如 DEMO_TOKEN。">`, '大写字母、数字和下划线，字母开头')}${field('内容', html`<input name="value" type="password" required autocomplete="new-password">`)}${field('理由', html`<input name="reason" required maxlength="500" autocomplete="off">`, '记进这次更改的记录')}${fieldFold('少用的选项', html`${field('摘要规则', html`<input name="digest" autocomplete="off" spellcheck="false">`, '写成 名称=sha512_base64；业务系统只收密码的摘要时用')}${field('内容很短', html`<input name="short" autocomplete="off" spellcheck="false">`, '写上名称，表示知道它短于遮盖需要的长度')}`)}` });
  const part: SettingsPart = { content: html`<div class="hub-column" id="secrets">${list}${masking.card}</div>${create}${masking.dialogs.map(commandModal)}`, actions: actionLink('#set-secret', '设置凭据…', 'primary') };
  if (selected === undefined) return part;
  const set = commands.secretSet(selected.name), unset = commands.secretUnset(selected.name);
  const told = [['摘要规则', selected.digestRule], ['长度', selected.length], ['存放位置', selected.entry]].filter(([, value]) => value !== null).map(([label, value]) => `${label} ${value}`).join('\n');
  return {
    ...part,
    pane: html`<div class="hub-stack" data-inspector-content>${fromDesign(inspectorHead({ kind: '凭据', state: asChild(selected.withdrawn ? chip('已吊销', 'unchecked') : chip('可用', 'pass')), title: selected.name }))}
${facts([['设置人', selected.by], ['更新时间', setAt(selected)], ...(selected.version === null ? [] : [['版本', String(selected.version)] as const])])}${told === '' ? '' : technical(techText(told))}
${selected.withdrawn ? '' : html`<footer class="${INSPECTOR_PARTS.foot}">${commandLink(unset, '吊销…', btnClass({ variant: 'danger' }))}${commandLink(set, '更新…', btnClass({ variant: 'secondary' }))}</footer>${commandModal(set)}${commandModal(unset)}`}</div>`,
  };
}

/** The old management pages of decision 122 land here; a member gets the neutral page as before. */
export function adminOnly(ctx: PageContext, render: () => Promise<PageResult>): Promise<PageResult> {
  return ctx.admin ? render() : Promise.resolve(neutralPage(ctx));
}

