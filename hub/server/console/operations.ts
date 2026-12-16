import { commandBlock, field as sharedField } from './presentation.ts';
// The four management operations the console runs (proposal decision 6 of 2026-10-31), as step-by-step pages in the design
// canvas's Operations board: adding a member, connecting a business system, publishing a task pack and importing knowledge.
// Each form posts to /console/admin/do/<action>, which runs the same `circle-hub` commands as the command line (decision
// 75). Adding a member creates the account with its initial password, and a token too for a client without the standard authorization;
// publishing a task pack is a check of the upload and then its 发布 step (manage.ts). Connecting a business system may be
// tried first (尝试连接, trial.ts): a read-only trial that records its outcomes without saving the typed configuration.
import { publication, publishingKind } from './pack-display.ts';
import { byId, shownVersion } from './pack-listing.ts';
import { ENVIRONMENT, PERMISSION_ROLE, isPackKind, uiLabelOf, type PackKind } from '../../../contracts/generated/vocabulary.ts';
import { TRIAL_LOGIN_STOPPED } from '../../connectors/api.ts';
import { href, html, link, liveModule, page, type Html } from './html.ts';
import { actionForm, bundleSummaryList, jobsSection, stageForms, type Form, type JobStore } from './manage.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import type { PackStaging } from './staging.ts';
import { forgetTrialMessage, trialCard, type ForgetOutcome, type TrialOutcome, type VerifyOutcome } from './trial.ts';
import { board, box, foldedRow, rowList, when } from './ui.ts';
import { count, errorLine, fieldFold, fieldGrid, postForm, segments, selectControl, submitButton, wideField } from './components.ts';
import { commandFields } from './command-form.ts';
import { adminDoPath, knowledgeSpacePath, operationsPackPath, operationsPath } from './routes.ts';
import { RESOURCE_AUDIENCE, RESOURCE_AUDIENCE_OPTIONS, SYSTEM_ADD_AUDIENCE_HINT } from './team-actions.ts';
import type { ConsoleTeamRow, ConsoleTeams } from './team.ts';
import { BASE } from 'circle-design/base';

const OPERATIONS = ['member', 'system', 'pack', 'knowledge'] as const;
type Operation = (typeof OPERATIONS)[number];

export const isOperation = (value: string): value is Operation => (OPERATIONS as readonly string[]).includes(value);

const field=(label:string,control:Html,options:{hint?:string;full?:boolean}={}):Html=>options.full?wideField(sharedField(label,control,options.hint)):sharedField(label,control,options.hint);

function memberPage(ctx: PageContext): Html {
  const form = actionForm('member-add', ctx.csrf ?? '', fieldGrid(html`
${field('用户名', html`<input name="name" required autocomplete="off" maxlength="200">`, { hint: '在控制台、记录与客户端中显示' })}
${field('角色', selectControl('role', PERMISSION_ROLE.map((value) => ({ value, label: uiLabelOf('permission_role', value) }))), { hint: '管理员可管理团队、接入和发布，并查看其有权访问的管理与审计记录。私人内容仍按分享权限控制。' })}
${field('连接方式', selectControl('connect', [{ value: 'password', label: '用户名和密码（MCP 标准连接确认）', selected: true }, { value: 'token', label: '访问令牌' }]), { hint: '客户端不支持 MCP 标准连接确认时选访问令牌' })}
${field('令牌标签', html`<input name="label" autocomplete="off" maxlength="200" placeholder="办公电脑上的客户端">`, { hint: '选访问令牌时区分同一成员的多个客户端，可留空' })}
`), '添加成员', { primary: true });
  return board(box({ title: '成员信息' }, form), [box({ title: '成员怎样连接' }, html`<ol><li>把结果页的配置写进成员的客户端。</li><li>成员发起连接，在打开的登录页用初始密码登录，并改成自己的密码。</li><li>用新密码再登录一次，确认连接。客户端显示设备码时，先核对设备码。</li></ol><p class="${BASE.meta}">忘记密码时在团队页重置。</p>`)]);
}

/** A field's value as the form last had it (the trial brings the form back); credential contents never come back. */
const prefilled = (prefill: Form | undefined, name: string): string => prefill?.get(name) ?? '';

async function listedTeams(ctx: PageContext): Promise<ConsoleTeamRow[]> {
  const teams = (ctx.deps.records as { teams?: ConsoleTeams }).teams;
  if (!teams) return [];
  return (await teams.list(ctx.principal)).filter((row) => row.id !== 'team' && row.deleted_at === null);
}

/** A form of the administrator's actions whose foot holds several buttons, each with its own action. */
const buttonsForm = (name: string, csrf: string, fields: Html, ...buttons: readonly unknown[]): Html => postForm({ action: adminDoPath(name), csrf, fields, actions: html`${buttons}` });

async function systemPage(ctx: PageContext, prefill?: Form, aside?: Html, canForget = false): Promise<Html> {
  const systems = [...byId((await ctx.deps.packs.list(ctx.principal)).filter((pack) => pack.kind === 'system' && !pack.withdrawn)).values()].map(shownVersion);
  const chosen = prefilled(prefill, 'system_pack');
  const audience = prefilled(prefill, 'audience') || RESOURCE_AUDIENCE.none;
  const teamId = prefilled(prefill, 'team');
  const teams = await listedTeams(ctx);
  const secretRows = [1, 2, 3].map((slot) => html`${field(`凭据名称 ${slot}`, html`<input name="secret_name_${slot}" autocomplete="off" placeholder="DEMO_TOKEN" pattern="[A-Z][A-Z0-9_]{0,63}" data-format-note="只能用大写字母、数字和下划线，以字母开头，例如 DEMO_TOKEN。" value="${prefilled(prefill, `secret_name_${slot}`)}">`)}${field(`凭据内容 ${slot}`, html`<input type="password" name="value_${slot}" autocomplete="off">`)}`);
  const audienceSelect = selectControl('audience', RESOURCE_AUDIENCE_OPTIONS.map((row) => ({ value: row.value, label: row.label, selected: row.value === audience })), undefined, { required: true });
  const teamSelect = teams.length === 0
    ? selectControl('team', [{ value: '', label: '尚无团队' }], undefined, { disabled: true })
    : selectControl('team', teams.map((row) => ({ value: row.id, label: row.name, selected: row.id === teamId })), { value: '', label: '选择团队' });
  const rare = ['plaintext', 'settings', 'secret_name_2', 'secret_name_3'].some((name) => prefilled(prefill, name) !== '');
  const form = buttonsForm('system-add', ctx.csrf ?? '', fieldGrid(html`
${field('系统类型', systems.length === 0 ? selectControl('system_pack', [{ value: '', label: `还没有发布${uiLabelOf('pack_kind', 'system')}` }], undefined, { required: true, disabled: true }) : selectControl('system_pack', systems.map(({ id, title }) => ({ value: id, label: title, selected: id === chosen })), undefined, { required: true }), { hint: '由已发布的业务系统接入决定怎样访问、能读哪些接口' })}
${field('名称', html`<input name="name" required maxlength="200" value="${prefilled(prefill, 'name')}">`)}
${field('环境', selectControl('environment', ENVIRONMENT.map((value) => ({ value, label: uiLabelOf('environment', value), selected: value === prefilled(prefill, 'environment') })), undefined, { required: true }))}
${field('谁能用', audienceSelect, { hint: SYSTEM_ADD_AUDIENCE_HINT })}
${field('团队', teamSelect, { hint: '选「某团队」时填写' })}
${field('访问地址', html`<textarea name="origins" rows="3" required placeholder="api=https://192.0.2.20">${prefilled(prefill, 'origins')}</textarea>`, { hint: '每行 角色=地址；业务系统接入声明的每个角色一行', full: true })}
${field('凭据项', html`<textarea name="credentials" rows="2" placeholder="token=DEMO_TOKEN">${prefilled(prefill, 'credentials')}</textarea>`, { hint: '每行 凭据项=凭据名称；内容填在下面，或先在设置的凭据里存好同名的一项', full: true })}
${secretRows[0]}
${wideField(fieldFold('更多凭据和设置', fieldGrid(html`${secretRows.slice(1)}${field('设置', html`<textarea name="settings" rows="2" placeholder="tenant=demo">${prefilled(prefill, 'settings')}</textarea>`, { hint: '每行 键=值', full: true })}${field('可以用 http 的角色', html`<input name="plaintext" placeholder="逗号分隔" value="${prefilled(prefill, 'plaintext')}">`, { hint: '这些角色的地址不加密；默认都要求 https' })}`), { open: rare }))}
`), submitButton('接入'), submitButton('尝试连接', { secondary: true, formaction: adminDoPath('system-test'), formnovalidate: true, title: '只尝试读取接口并记录结果，不保存配置与凭据内容' }), canForget ? submitButton('清除这组凭据的失败记录', { secondary: true, formaction: adminDoPath('system-test-forget'), formnovalidate: true, title: '确认业务系统账户已解锁后，重新填写同一组凭据再清除，不会发送登录或自动重试。' }) : '');
  return html`<div class="hub-column">${aside ?? ''}${box({ title: '业务系统' }, form)}</div>`;
}

function systemOutcomePage(ctx: PageContext, form: Form, ok: boolean, status: number, aside: Html, canForget: boolean): Promise<PageResult> {
  const meta = TITLES.system;
  return systemPage(ctx, form, aside, canForget).then((body) => ({
    status: ok ? 200 : status,
    body: page(ctx.chrome(meta.title, { active: meta.active, hint: meta.hint }), body),
  }));
}

/** The system operation's page after a trial: the form as it was (without credential contents) and the trial's result. */
export async function systemTrialPage(ctx: PageContext, form: Form, outcome: TrialOutcome): Promise<PageResult> {
  if ('status' in outcome && outcome.status === 404) return neutralPage(ctx);
  const aside = 'report' in outcome ? trialCard(outcome.report) : box({ title: '尝试连接结果' }, errorLine(outcome.message));
  return systemOutcomePage(ctx, form, 'report' in outcome, 'status' in outcome ? outcome.status : 200, aside, 'report' in outcome && outcome.report.auth.reason === TRIAL_LOGIN_STOPPED);
}

/** Keeps typed non-secret configuration (never credential contents) when pre-save verification blocks system-add. */
export async function systemVerifyFailedPage(ctx: PageContext, form: Form, outcome: Extract<VerifyOutcome, { ok: false }>): Promise<PageResult> {
  if (outcome.status === 404) return neutralPage(ctx);
  const meta = TITLES.system;
  const noticeCard = box(
    { title: '连接验证未通过，未保存业务系统' },
    html`${errorLine(outcome.reason)}${outcome.hint ? html`<p class="${BASE.meta}">${outcome.hint}</p>` : ''}`,
  );
  const aside = outcome.report ? html`${noticeCard}${trialCard(outcome.report)}` : noticeCard;
  const canForget = outcome.stopped || outcome.report?.auth.reason === TRIAL_LOGIN_STOPPED;
  return {
    status: outcome.status,
    body: page(ctx.chrome(meta.title, { active: meta.active, hint: meta.hint }), await systemPage(ctx, form, aside, canForget)),
  };
}

/** Keep the typed names and addresses, never the credential contents, after a targeted reset. */
export async function systemForgetPage(ctx: PageContext, form: Form, outcome: ForgetOutcome): Promise<PageResult> {
  if ('status' in outcome && outcome.status === 404) return neutralPage(ctx);
  const aside = box({ title: '登录失败记录' }, html`<p>${'forgotten' in outcome ? forgetTrialMessage(outcome.forgotten) : outcome.message}</p>`);
  return systemOutcomePage(ctx, form, 'forgotten' in outcome, 'status' in outcome ? outcome.status : 200, aside, !('forgotten' in outcome) || (outcome.forgotten.found && !outcome.forgotten.cleared));
}

/** The kinds in the order they are offered, and whether only an administrator publishes them. */
const ADMIN_ONLY: Readonly<Record<PackKind, boolean>> = { workflow: false, skill: false, system: true, product: true };

function packPage(ctx: PageContext, staging: PackStaging): Html {
  const kind=publishingKind(ctx), label=uiLabelOf('pack_kind',kind);
  const form = actionForm('pack-stage', ctx.csrf ?? '', sharedField(`${label}的 zip`, html`<input type="file" name="archive" accept=".zip,application/zip" required>`, '一个包文件夹压缩成的 zip，或把它依赖的包一起放进同一个 zip；每个包含 pack.json'), '上传并校验', { multipart: true, primary: true, kind });
  const staged = staging.list(ctx.principal.id).filter(stage=>!stage.space&&((stage.kind??'workflow')===kind||(stage.bundle?.some(item=>item.kind===kind)??false)));
  const waiting = staged.length === 0 ? '' : box({ title: '等待发布', meta: `${count(staged.length)} 个`, hint: '只有上传的人看得到，30 分钟内有效。' }, rowList(staged.map((stage) => foldedRow({ title: stage.pack, facts: [`版本 ${stage.version}`, ...(stage.bundle ? [`一共 ${count(stage.bundle.length)} 个包`] : []), html`暂存到 ${when(new Date(stage.expires).toISOString())}`], open: staged.length === 1, more: html`${stage.bundle ? bundleSummaryList(stage.bundle) : ''}${stageForms(stage, ctx.csrf ?? '')}` })), { label: '等待发布', lined: true, flush: true }), { flush: true });
  const kinds = (Object.keys(ADMIN_ONLY) as PackKind[]).filter((value) => ctx.admin || !ADMIN_ONLY[value]);
  return html`<div class="hub-column">${segments('发布什么', kinds.map((value) => ({ href: href(operationsPackPath(), { kind: value }), label: uiLabelOf('pack_kind', value), current: value === kind })))}${board(html`${waiting}${box({ title: '上传' }, form)}`, [box({ title: '在服务器上发布', hint: '在运行 Hub 的服务器上先检查再发布，检查和记录与这里相同。' }, commandBlock('circle-hub pack publish <文件夹> --dry-run\ncircle-hub pack publish <文件夹>'))])}</div>`;
}

async function knowledgePage(ctx: PageContext, jobs: JobStore): Promise<Html> {
  const handles = await ctx.deps.products?.products?.() ?? [], titles = new Map(handles.map(({ product }) => [product.id, product.title]));
  const products = [...new Set((await ctx.deps.packs.list(ctx.principal)).filter((pack) => isPackKind(pack.kind) && pack.kind === 'product' && pack.active && !pack.withdrawn).map((pack) => pack.id))];
  const declared = handles.filter((handle) => products.includes(handle.product.id));
  const form = actionForm('knowledge-sync', ctx.csrf ?? '', commandFields('knowledge.sync', { product: products.map((id) => ({ value: id, label: titles.get(id) ?? id })) }, {}, ['product', 'line', 'dry-run']), '开始导入', { primary: true });
  // What each enabled product's source imports, by the titles its own producers declare (issue 238).
  const materials = declared.length === 0 ? '' : box({ title: '各产品导入什么' }, html`<div data-product-materials>${rowList(declared.map((handle) => ({ title: handle.product.title, facts: handle.product.producers.length === 0 ? ['没有说明'] : handle.product.producers.map((producer) => producer.title) })), { label: '各产品导入什么', lined: true, flush: true })}</div>`, { flush: true });
  const running = jobs.list(), list = running.length === 0 ? '' : jobsSection(running);
  const byHand = ctx.deps.knowledge?.spaces ? box({ title: '从原文摘录', hint: '不需要产品来源：管理员填写陈述和文件夹，附上公共空间能读的原文引用，引文逐条核对。' }, html`<p>${link(knowledgeSpacePath(), '导入公共知识条目', { space: 'team', edit: '1' })}</p>`) : '';
  return board(html`${box({ title: '从产品来源导入' }, form)}${liveModule('imports', ['import.progress', 'knowledge.published'], list)}`, [materials, byHand]);
}

const TITLES: Readonly<Record<Operation, { title: string; hint: string; active: 'team' | 'settings' | 'connections' | 'workflows' | 'knowledge' }>> = {
  member: { title: '添加成员', hint: '初始密码和令牌只在结果页显示一次；首次登录必须修改密码。', active: 'team' },
  system: { title: '接入业务系统', hint: 'Hub 只读取业务系统，不修改它的数据。接入前会用真实地址试一次，登录失败不重试；凭据加密保存，之后不再显示。', active: 'connections' },
  pack: { title: `发布${uiLabelOf('pack_kind','workflow')}`, hint: '先上传并校验，没有问题再确认发布，成为新版本；相同的内容不重复发布。', active: 'workflows' },
  knowledge: { title: '导入公共知识', hint: '从产品配置好的来源导入，每条都带来源；在后台只读进行，完成后成为该版本线的当前版本。Hub 重启时要重新开始，已导入的保留。', active: 'knowledge' },
};

/** One operation's page, or the four of them; administrators only, like the actions they post to. */
export async function operationsPage(ctx: PageContext, operation: string | undefined, jobs: JobStore, staging: PackStaging): Promise<PageResult> {
  if (!ctx.admin) return neutralPage(ctx);
  if (operation === undefined) {
    return { status: 200, body: page(ctx.chrome('管理操作', { active: 'settings' }), box(null, rowList(OPERATIONS.map((name) => ({ title: TITLES[name].title, href: `${operationsPath()}/${name}`, facts: [TITLES[name].hint] })), { label: '管理操作', lined: true, flush: true }), { flush: true })) };
  }
  if (!isOperation(operation)) return neutralPage(ctx);
  const body = operation === 'member' ? memberPage(ctx) : operation === 'system' ? await systemPage(ctx) : operation === 'pack' ? packPage(ctx, staging) : await knowledgePage(ctx, jobs);
  const meta = operation==='pack' ? {...TITLES.pack,...publication(ctx)} : TITLES[operation];
  return { status: 200, body: page(ctx.chrome(meta.title, { active: meta.active, hint: meta.hint }), body) };
}
