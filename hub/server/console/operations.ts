import { commandBlock } from './presentation.ts';
import {field as sharedField,technicalCode} from './presentation.ts';
// The four management operations the console runs (proposal decision 6 of 2026-10-31), as step-by-step pages in the design
// canvas's Operations board: adding a member, connecting a business system, publishing a task pack and importing knowledge.
// Each form posts to /console/admin/do/<action>, which runs the same `circle-hub` commands as the command line (decision
// 75). Adding a member creates the account with its initial password, and a token too for a client without the standard authorization;
// publishing a task pack is a check of the upload and then its 发布 step (manage.ts). Connecting a business system may be
// tried first (尝试连接, trial.ts): a read-only trial that records its outcomes without saving the typed configuration.
import { publication, publishingKind, packHome, packPurpose } from './pack-display.ts';
import { ENVIRONMENT, PERMISSION_ROLE, isPackKind, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { TRIAL_LOGIN_STOPPED } from '../../connectors/api.ts';
import { code, href, html, link, liveModule, page, table, type Html } from './html.ts';
import { actionForm, bundleSummaryList, jobsSection, stageForms, type Form, type JobStore } from './manage.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import type { PackStaging } from './staging.ts';
import { forgetTrialMessage, trialCard, type ForgetOutcome, type TrialOutcome, type VerifyOutcome } from './trial.ts';
import { card, chip, stepper as steps, when } from './ui.ts';
import { errorLine, fieldGrid, segments, selectControl, submitButton, wideField } from './components.ts';
import { commandFields } from './command-form.ts';
import { adminDoPath, knowledgeSpacePath, operationsPackPath, operationsPath } from './routes.ts';
import { RESOURCE_AUDIENCE, RESOURCE_AUDIENCE_OPTIONS, SYSTEM_ADD_AUDIENCE_HINT } from './team-actions.ts';
import type { ConsoleTeamRow, ConsoleTeams } from './team.ts';
import { BASE } from 'circle-design/base';
import { listClass } from 'circle-design/components/list-row';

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
  return html`${steps(['填写成员', '生成初始密码', '成员确认连接', '等待连接中'], 0)}
<section class="hub-stack" data-columns="2">
${card({ title: '成员信息',hint:'创建成员时生成初始密码，选访问令牌时同时签发令牌；初始密码与令牌只在结果页显示一次，首次登录必须修改密码。' }, html`${form}`)}
${card({ title: '成员如何连接', meta: 'MCP 标准连接确认', hint:'把结果页的配置写入成员的客户端，成员在客户端发起连接后按下面的步骤完成。' }, html`<ol class="${BASE.meta}"><li>在浏览器打开的登录页用用户名和初始密码登录，按提示修改密码。</li><li>用新密码重新登录。</li><li>输入客户端显示的设备码（客户端没有显示设备码时没有这一步），核对后确认连接。</li></ol><p class="${BASE.meta}">忘记密码时在团队页重置。</p>`)}
</section>`;
}

/** A field's value as the form last had it (the trial brings the form back); credential contents never come back. */
const prefilled = (prefill: Form | undefined, name: string): string => prefill?.get(name) ?? '';

async function listedTeams(ctx: PageContext): Promise<ConsoleTeamRow[]> {
  const teams = (ctx.deps.records as { teams?: ConsoleTeams }).teams;
  if (!teams) return [];
  return (await teams.list(ctx.principal)).filter((row) => row.id !== 'team' && row.deleted_at === null);
}

async function systemPage(ctx: PageContext, prefill?: Form, aside?: Html, canForget = false): Promise<Html> {
  const systems = [...new Set((await ctx.deps.packs.list(ctx.principal)).filter((pack) => pack.kind === 'system' && !pack.withdrawn).map((pack) => pack.id))];
  const chosen = prefilled(prefill, 'system_pack');
  const audience = prefilled(prefill, 'audience') || RESOURCE_AUDIENCE.none;
  const teamId = prefilled(prefill, 'team');
  const teams = await listedTeams(ctx);
  const secretRows = [1, 2, 3].map((slot) => html`${field(`凭据名称 ${slot}`, html`<input name="secret_name_${slot}" autocomplete="off" placeholder="DEMO_TOKEN" pattern="[A-Z][A-Z0-9_]{0,63}" value="${prefilled(prefill, `secret_name_${slot}`)}">`)}${field(`凭据内容 ${slot}`, html`<input type="password" name="value_${slot}" autocomplete="off">`)}`);
  const audienceSelect = selectControl('audience', RESOURCE_AUDIENCE_OPTIONS.map((row) => ({ value: row.value, label: row.label, selected: row.value === audience })), undefined, { required: true });
  const teamSelect = teams.length === 0
    ? selectControl('team', [{ value: '', label: '尚无团队' }], undefined, { disabled: true })
    : selectControl('team', teams.map((row) => ({ value: row.id, label: row.name, selected: row.id === teamId })), { value: '', label: '选择团队' });
  const form = actionForm('system-add', ctx.csrf ?? '', fieldGrid(html`
${field(uiLabelOf('pack_kind', 'system'), systems.length === 0 ? selectControl('system_pack', [{ value: '', label: '尚无业务系统接入' }], undefined, { required: true, disabled: true }) : selectControl('system_pack', systems.map((id) => ({ value: id, label: id, selected: id === chosen })), undefined, { required: true }), { hint: '业务系统接入声明访问方式与只读接口' })}
${field('名称', html`<input name="name" required maxlength="200" value="${prefilled(prefill, 'name')}">`)}
${field('环境', selectControl('environment', ENVIRONMENT.map((value) => ({ value, label: uiLabelOf('environment', value), selected: value === prefilled(prefill, 'environment') })), undefined, { required: true }))}
${field('使用对象', audienceSelect, { hint: SYSTEM_ADD_AUDIENCE_HINT })}
${field('团队', teamSelect, { hint: '选「某团队」时填写；全体或先不分配可留空' })}
${field('允许明文 http 的角色', html`<input name="plaintext" placeholder="逗号分隔，可留空" value="${prefilled(prefill, 'plaintext')}">`)}
${field('访问地址', html`<textarea name="origins" rows="3" required placeholder="api=https://192.0.2.20">${prefilled(prefill, 'origins')}</textarea>`, { hint: '每行 角色=地址；业务系统接入声明的每个角色一行', full: true })}
${field('设置', html`<textarea name="settings" rows="2" placeholder="tenant=demo">${prefilled(prefill, 'settings')}</textarea>`, { hint: '每行 键=值，可留空', full: true })}
${field('凭据项', html`<textarea name="credentials" rows="2" placeholder="token=DEMO_TOKEN">${prefilled(prefill, 'credentials')}</textarea>`, { hint: '每行 凭据项=凭据名称；需要登录或凭据时须在下面填写内容，或预先在密钥库设置同名密钥，接入前当场验证', full: true })}
${secretRows}
${wideField(submitButton('尝试连接', { secondary: true, formaction: adminDoPath('system-test'), formnovalidate: true, title: '只尝试读取接口并记录结果，不保存配置与凭据内容' }))}
${canForget ? wideField(submitButton('清除这组凭据的失败记录', { secondary: true, formaction: adminDoPath('system-test-forget'), formnovalidate: true, title: '确认业务系统账户已解锁后，重新填写同一组凭据再清除，不会发送登录或自动重试。' })) : ''}
`), '接入', { primary: true });
  const trialStep = aside === undefined ? 1 : 2;
  return html`${steps(['选择业务系统接入', '访问地址与凭据', '当场验证', '完成'], trialStep)}
<section class="hub-stack" data-columns="2">
${card({ title: '业务系统', hint: '保存前当场用真实目标做一次只读可达性与至多一次登录检查，失败时直接报错并拒绝保存；只读访问，不修改业务数据；凭据内容仅写入密钥库，之后不再显示，验证或试读后需重新填写。没有分配时对谁都不开放。' }, html`${form}`)}
${aside ?? card({ title: '当场验证与尝试连接', meta: '接入前必检', hint: '提交接入前会当场检查角色地址可达性、明文策略与单次登录（允许公用或私人账号，登录失败绝不重试）。也可先点「尝试连接」只读试读接口并查看各接口细节，不保存配置或凭据内容。' }, html``)}
</section>`;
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
  const aside = 'report' in outcome ? trialCard(outcome.report) : card({ title: '尝试连接结果' }, errorLine(outcome.message));
  return systemOutcomePage(ctx, form, 'report' in outcome, 'status' in outcome ? outcome.status : 200, aside, 'report' in outcome && outcome.report.auth.reason === TRIAL_LOGIN_STOPPED);
}

/** Keeps typed non-secret configuration (never credential contents) when pre-save verification blocks system-add. */
export async function systemVerifyFailedPage(ctx: PageContext, form: Form, outcome: Extract<VerifyOutcome, { ok: false }>): Promise<PageResult> {
  if (outcome.status === 404) return neutralPage(ctx);
  const meta = TITLES.system;
  const noticeCard = card(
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
  const aside = card({ title: '登录失败记录' }, html`<p>${'forgotten' in outcome ? forgetTrialMessage(outcome.forgotten) : outcome.message}</p>`);
  return systemOutcomePage(ctx, form, 'forgotten' in outcome, 'status' in outcome ? outcome.status : 200, aside, !('forgotten' in outcome) || (outcome.forgotten.found && !outcome.forgotten.cleared));
}

function packPage(ctx: PageContext, staging: PackStaging): Html {
  const kind=publishingKind(ctx), label=uiLabelOf('pack_kind',kind);
  const form = actionForm('pack-stage', ctx.csrf ?? '', fieldGrid(field(`${label}或组合包 zip 文件`, html`<input type="file" name="archive" accept=".zip,application/zip" required>`, { hint: '单个包文件夹压缩成的 zip，或在同一个 zip 内带齐工作流与所依赖的技能/系统/前置工作流包（各自含 pack.json）', full: true })), '上传并校验', { multipart: true, primary: true, kind });
  const staged = staging.list(ctx.principal.id).filter(stage=>!stage.space&&((stage.kind??'workflow')===kind||(stage.bundle?.some(item=>item.kind===kind)??false)));
  const waiting = staged.length === 0 ? '' : html`<div>${card({ title: `暂存的${label}`, tail: chip('等待发布中', 'judgment'), hint: '仅暂存人可见，30 分钟内有效' }, html`<div class="hub-stack">${staged.map((stage) => html`<div><p>${technicalCode(`${stage.pack}@${stage.version} · ${stage.digest}`)}${stage.bundle ? html` <span class="${BASE.meta}">（组合包 ${stage.bundle.length} 个包）</span>` : ''} <span class="${BASE.meta}">暂存至 ${when(new Date(stage.expires).toISOString())}</span></p>${stage.bundle ? bundleSummaryList(stage.bundle) : ''}${stageForms(stage, ctx.csrf ?? '')}</div>`)}</div>`)}</div>`;
  const kinds = ([['workflow', '完成有验收要求的任务'], ['skill', '提供通用做法'], ...(ctx.admin ? [['system', '接入业务系统'], ['product', '提供产品知识来源']] as const : [])] as const);
  return html`<section class="hub-stack" aria-label="选择发布用途"><p>${packPurpose(kind)}</p>${segments('发布用途', kinds.map(([value, text]) => ({ href: href(operationsPackPath(), { kind: value }), label: text, current: value === kind })))}<p class="${BASE.meta}">选择的是发布入口；上传内容的类型仍由 pack.json 声明并按原规则校验。</p></section>${steps(['上传', '发布校验', '发布', '完成'], 0)}
<section class="hub-stack" data-columns="2">
${card({ title: `上传${label}`, hint: '上传人需为维护人；先校验包依赖闭包与结构/样例/来源（支持单包 zip 或一次带齐依赖的组合包 zip），检查正确后暂存 30 分钟，确认发布时按拓扑顺序逐一发布，相同内容不重复发布。' }, html`${form}`)}
${card({ title: '在运行 Hub 的服务器上发布',hint:'维护人在运行 Hub 的服务器上先检查再发布，检查与记录和控制台相同。' }, html`${commandBlock('circle-hub pack publish <文件夹> --dry-run\ncircle-hub pack publish <文件夹>')}<p>${link(packHome(kind).path,'查看已发布版本')}</p>`)}
</section>${waiting}`;
}

async function knowledgePage(ctx: PageContext, jobs: JobStore): Promise<Html> {
  const products = [...new Set((await ctx.deps.packs.list(ctx.principal)).filter((pack) => isPackKind(pack.kind) && pack.kind === 'product' && pack.active && !pack.withdrawn).map((pack) => pack.id))];
  const form = actionForm('knowledge-sync', ctx.csrf ?? '', html`${commandFields('knowledge.sync', {
    product: products.map((id) => ({ value: id, label: id })),
  })}`, '开始导入', { primary: true });
  // What each enabled product's source imports, by the titles its own producers declare (issue 238): the page says it per
  // product, beside the choice, instead of assuming builds, manuals or command trees of every import.
  const declared = (await ctx.deps.products?.products?.() ?? []).filter((handle) => products.includes(handle.product.id));
  const materials = declared.length === 0 ? '' : html`<div data-product-materials><p class="${BASE.meta}">各产品来源导入的内容，由产品包自己声明：</p>${table(['产品', '导入的内容'], declared.map((handle) => [html`<b>${handle.product.title}</b> ${code(handle.product.id)}`, handle.product.producers.length === 0 ? '未声明' : html`<ul class="${listClass({ plain: true })}">${handle.product.producers.map((producer) => html`<li>${producer.title}</li>`)}</ul>`]))}</div>`;
  return html`${steps(['选择来源', '试运行', '导入', '发布新版本'], 0)}
<section class="hub-stack" data-columns="2">
${card({ title: '按产品来源导入', hint: '从所选产品已配置的知识来源，在后台只读导入公共知识，每条附来源；Hub 重启时需重新发起，已导入的内容保留。' }, html`${form}${materials}`)}
${ctx.deps.knowledge?.spaces ? card({title:'按公共空间读取原文导入',hint:'无须产品包；管理员填写陈述、文件夹与团队连接读取原文的引用，引文逐条核对'},html`${link(knowledgeSpacePath(),'导入公共知识条目',{space:'team'})}`) : ''}
</section>
<div>${liveModule('imports', ['import.progress', 'knowledge.published'], card(null, jobsSection(jobs.list())))}</div>
`;
}

const TITLES: Readonly<Record<Operation, { title: string; hint: string; active: 'team' | 'settings' | 'connections' | 'workflows' | 'knowledge' }>> = {
  member: { title: '添加成员', hint: '创建密码账户，初始密码仅显示一次且首次登录须修改；客户端连接绑定该成员账户', active: 'team' },
  system: { title: '接入业务系统', hint: 'Hub 以只读方式访问业务系统；凭据加密保存，页面与模型只可见名称', active: 'connections' },
  pack: { title: `发布${uiLabelOf('pack_kind','workflow')}`, hint: '上传发布内容，发布校验正确后确认发布，成为新版本', active: 'workflows' },
  knowledge: { title: '导入公共知识', hint: '从所选产品已配置的知识来源导入公共知识，每条附来源；导入完成后成为该版本线的当前版本', active: 'knowledge' },
};

/** One operation's page, or the four of them; administrators only, like the actions they post to. */
export async function operationsPage(ctx: PageContext, operation: string | undefined, jobs: JobStore, staging: PackStaging): Promise<PageResult> {
  if (!ctx.admin) return neutralPage(ctx);
  if (operation === undefined) {
    const cards = OPERATIONS.map((name) => card({ title: link(`${operationsPath()}/${name}`, TITLES[name].title), hint:TITLES[name].hint }, html``));
    return { status: 200, body: page(ctx.chrome('管理操作', { active: 'settings', hint: '从这里进入加人、接入业务系统、发布工作流和导入知识；团队分配、安装技能、登记测试环境等在对应页面用表单完成，经同一命令通道写入。' }), html`<section class="hub-stack" data-columns="2">${cards}</section>`) };
  }
  if (!isOperation(operation)) return neutralPage(ctx);
  const body = operation === 'member' ? memberPage(ctx) : operation === 'system' ? await systemPage(ctx) : operation === 'pack' ? packPage(ctx, staging) : await knowledgePage(ctx, jobs);
  const meta = operation==='pack' ? {...TITLES.pack,...publication(ctx)} : TITLES[operation];
  return { status: 200, body: page(ctx.chrome(meta.title, { active: meta.active, hint: meta.hint }), body) };
}
