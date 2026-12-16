import {fold,numbers,tooltip,technicalCode,technical,techText} from './presentation.ts';
import { DELIVERY_DISPOSITION, axisUiLabel, isItemHandling, uiLabelOf, type ValidityStatus } from '../../../contracts/generated/vocabulary.ts';
import { acceptedProducerHead, doneRuleHead } from './pack-display.ts';
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { RunRecord, RunRecordView } from '../../../contracts/src/run.ts';
import { EXIT_NOT_RECORDED, deliveryCountsOf, type ValidationResult } from '../../../contracts/src/validation.ts';
import type { RunDetail } from '../../ports.ts';
import type { CallLogLine } from '../../records/api.ts';
import { productionShareKey } from '../../records/api.ts';
import { canSeeRun, isAbandonedResult } from '../../runs/api.ts';
import { INTERFACE_LABELS, coverageText } from '../claims.ts';
import { countsLine, countsText } from '../text.ts';
import { code, definitions, emptyBlock, html, href, link, liveModule, page, pageLayout, pre, section, table, type Html } from './html.ts';
import { BASE } from 'circle-design/base';
import { boardClass } from 'circle-design/components/card';
import { PAGE_HEAD_PARTS } from 'circle-design/components/page-header';
import { refusalsClass, REFUSALS_PARTS } from 'circle-design/components/refusal';
import { toolbarClass, TOOLBAR_PARTS } from 'circle-design/components/toolbar';
import { TASK_STATE, TASK_STATES, taskChip, taskState, type TaskState } from './status.ts';
import { TASK_DEFINITION, tasksOf, unread, worksOf, type Work } from './work.ts';
import { clientsOf, sessionOfRun, withSessions, type ClientTraces } from './client-sessions.ts';
import { taskList } from './task-list.ts';
import { isLookup, itemWord, taskNames } from './task-result.ts';
import { claimBlock, claimBlockAtRead, claimBlocks } from './claim-blocks.ts';
import { WORKFLOW_REFUSED, codeWords } from './code-words.ts';
import { resultPart, type ResultView } from './task-checks.ts';
import { hasRequests, processCard, requestsCard, sourcesCard, taskFacts } from './task-side.ts';
import { runStatistics } from '../../runs/api.ts';
import { loadTasks, packIdOf, packTitles, taskTitle, taskWaterfall, toolCell, waitingRequests } from './tasks.ts';
import { board, box, button, pills, when } from './ui.ts';
import { awaitingRequests, waitingTasks } from './requests.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { count, emptyLine, errorLine, filterField, filterForm, nextPage, notice, pager, segments, selectControl } from './components.ts';
import { RUN_ID, SHA256, param } from './params.ts';
import { runPath, runsPath, sessionPath } from './routes.ts';

/**
 * What the Hub refused, one error a line (the library's refusals): the code, the message, then the fix and the rounds
 * left. where: the error's position, item and requirement too, for the result's full list. more: the line under the list.
 */
function refusals(errors: readonly ProtocolError[], more: unknown = '', where = false): Html {
  const fix = (text: unknown) => html`<span class="${REFUSALS_PARTS.fix}">${text}</span>`;
  return html`<div class="${refusalsClass()}"><ul class="${REFUSALS_PARTS.list}">${errors.map((e) => html`<li><code class="${REFUSALS_PARTS.code}">${e.code}</code> ${e.message}${e.fix ? fix(`；修正：${e.fix}`) : ''}${where && e.path !== undefined ? fix(html`；位置：${code(e.path || '（整份）')}`) : ''}${where && e.item ? fix(`；条目：${e.item}`) : ''}${where && e.requirement ? fix(`；要求项：${e.requirement}`) : ''}${e.rounds_left !== undefined ? fix(`；剩余修复轮数 ${e.rounds_left}`) : ''}</li>`)}</ul>${more}</div>`;
}

function errorsTable(errors: readonly ProtocolError[]): Html {
  return errors.length === 0 ? emptyBlock('没有错误') : refusals(errors, '', true);
}

export function ruleWithdrawalNotice(detail:Pick<RunDetail,Extract<ValidityStatus,'rule_withdrawn'|'grounds_withdrawn'|'grounds_purged'>> & Pick<RunDetail,'grounds_withdrawn_hidden_count'>):Html{
  const purged=detail.grounds_purged?.length?html`${notice(html`<strong>${uiLabelOf('validity_status','grounds_purged')}</strong>；${PROTOCOL_CODES.GROUNDS_PURGED.when}（${detail.grounds_purged.length} 项来源）。${PROTOCOL_CODES.GROUNDS_PURGED.fix}。`, { attrs: { 'data-grounds-purged': true } })}${detail.grounds_purged.map(row=>technical(code(row.reference),'查看不可用的引用'))}`:html``;
  const grounds=detail.grounds_withdrawn?.length||detail.grounds_withdrawn_hidden_count?html`${notice(html`<strong>${uiLabelOf('validity_status','grounds_withdrawn')}</strong>；来源当前已撤回，原有核对结果保留。${detail.grounds_withdrawn_hidden_count?`另有 ${detail.grounds_withdrawn_hidden_count} 项来源不可读取。`:''}`)}`:html``;
  return html`${grounds}${purged}${detail.rule_withdrawn?html`${notice(html`<strong>${uiLabelOf('validity_status','rule_withdrawn')}（版本已退役）</strong>；下列核对结果展示生成时的状态；原摘要、分区和要求项终态保持原样，这是当前读取时的限定。`)}`:html``}`;
}


/** A task is one page; what only some readers need stands a step further: the requests in full and the whole process. */
const TASK_VIEWS = ['result', 'requests', 'process'] as const;
type TaskView = typeof TASK_VIEWS[number];

/** How many of the newest runs one page of tasks is worked out from; the next page goes on with the runs before them. */
export const TASK_WINDOW = 120;
/** How many of the newest runs of a workflow are looked through for the others of one task. */
const KIN_RUNS = 60;

const TASKS_HINT = `${TASK_DEFINITION}状态只说走到哪一步，结果在任务里看。`;

async function requestsView(ctx: PageContext, tabs: (requests: number) => Html): Promise<Html> {
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { limit: TASK_WINDOW, cursor: null, requests: false });
  const [requests, titles] = await Promise.all([waitingRequests(ctx, listing.items.map(unread)), packTitles(ctx)]);
  const list = requests.length === 0 ? box(null, emptyBlock({ title: `没有${uiLabelOf('request_status', 'waiting')}的请求`, text: '读到的各次运行下发的请求都已回应或已作废。' }, { card: true })) : await waitingTasks(ctx, requests, listing.items, titles);
  const older = listing.next === null ? '' : html`<p class="${BASE.meta}" data-list-facts>只列最近 ${TASK_WINDOW} 次运行下发的请求；更早的运行下发的请求在各自的任务页里</p>`;
  return html`${tabs(requests.length)}${older}${liveModule('task-requests', ['request.updated'], list)}`;
}

/** Every task, the newest first: what it was about, whose session it belongs to, how far it went and what came of it. */
export async function runsPage(ctx: PageContext, traces?: ClientTraces): Promise<PageResult> {
  const chrome = ctx.chrome('任务', { active: 'tasks', hint: TASKS_HINT });
  const asking = param(ctx, 'view') === 'requests';
  const tabs = (requests: number): Html => segments('任务页内容', [
    { href: runsPath(), label: '任务', current: !asking },
    { href: href(runsPath(), { view: 'requests' }), label: `${uiLabelOf('request_status', 'waiting')}的请求`, count: requests, current: asking },
  ]);
  if (asking) return { status: 200, body: page(chrome, pageLayout(await requestsView(ctx, tabs), { inspector: null })) };

  const pack = param(ctx, 'pack'), cursor = param(ctx, 'cursor'), alone = param(ctx, 'session') === 'none', wanted = param(ctx, 'state');
  const state = TASK_STATES.find((one) => one === wanted);
  if (wanted !== undefined && state === undefined) return { status: 400, body: page(ctx.chrome('请求有误', { active: 'tasks' }), errorLine('筛选的状态不对')) };
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { pack, limit: TASK_WINDOW, cursor: cursor ?? null, requests: false });
  const runs = await withSessions(ctx, listing.items);
  const [rows, titles] = await Promise.all([loadTasks(ctx, alone ? runs.filter((run) => sessionOfRun(run) === null) : runs), packTitles(ctx)]);
  const tasks = tasksOf(rows), standing = (task: Work): TaskState | null => task.lead.statistics === null ? null : taskState(task.lead.statistics);
  const shown = state === undefined ? tasks : tasks.filter((task) => standing(task) === state);
  const sessions = shown.flatMap((task) => sessionOfRun(task.lead.run) ?? []), oldest = Math.min(...shown.map((task) => Date.parse(task.rounds.at(-1)!.run.started_at)));
  const [clients, requests] = await Promise.all([clientsOf(ctx, traces, sessions, oldest - 60_000), waitingRequests(ctx, rows)]);

  const kept = { pack, session: alone ? 'none' : undefined };
  const filters = pills([
    { label: '全部', count: tasks.length, path: runsPath(), params: { ...kept, cursor }, on: state === undefined },
    ...TASK_STATES.map((one) => ({ one, n: tasks.filter((task) => standing(task) === one).length })).filter(({ one, n }) => n > 0 || one === state)
      .map(({ one, n }) => ({ label: TASK_STATE[one].text, count: n, path: runsPath(), params: { ...kept, cursor, state: one }, on: one === state })),
  ], '按状态筛选');
  const packs = new Map(tasks.map((task) => [packIdOf(task.lead.run.pack), taskTitle(task.lead.run, titles)]));
  if (pack !== undefined && !packs.has(pack)) packs.set(pack, titles.get(pack) ?? pack);
  const byPack = packs.size < 2 && pack === undefined ? '' : filterForm(runsPath(), html`${filterField(uiLabelOf('pack_kind', 'workflow'), selectControl('pack', [...packs].map(([id, title]) => ({ value: id, label: title, selected: id === pack })), { value: '', label: `全部${uiLabelOf('pack_kind', 'workflow')}`, selected: pack === undefined }))}${state === undefined ? '' : html`<input type="hidden" name="state" value="${state}">`}${alone ? html`<input type="hidden" name="session" value="none">` : ''}`);
  const filtering = pack !== undefined || state !== undefined || alone;
  const only = alone ? html`<p class="${BASE.meta}">只列没有会话记录的任务：启动时没有带会话编号，例如由工作流脚本或管理员命令启动。${link(runsPath(), '查看全部任务')}</p>` : '';
  const list = shown.length === 0
    ? box(null, emptyBlock(filtering ? { title: '没有符合筛选的任务', text: '换一个条件再看。' } : { title: '还没有任务', text: '客户端在会话里启动工作流后，任务列在这里。' }, { card: true }))
    : box(null, await taskList(ctx, shown, titles, clients), { flush: true, ...(listing.next === null ? {} : { foot: nextPage(runsPath(), { ...kept, state, cursor: listing.next }, '更早的任务') }) });
  const bar = tasks.length === 0 && !filtering ? '' : html`<div class="${toolbarClass()}"><div class="${TOOLBAR_PARTS.row}">${filters}${byPack}</div></div>`;
  return {
    status: 200,
    body: page(chrome, pageLayout(html`${tabs(requests.length)}${bar}${only}<div>${liveModule('tasks', ['task.updated', 'request.updated'], list)}</div>`, { inspector: null })),
  };
}

/** The other runs of a run's task, oldest first, and the last time the same work was done before it in another session. */
async function kinOf(ctx: PageContext, run: RunRecordView): Promise<{ rounds: RunRecordView[]; before: RunRecordView | null }> {
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { pack: packIdOf(run.pack), limit: KIN_RUNS, cursor: null, requests: false });
  const rows = (await withSessions(ctx, listing.items.some((one) => one.run === run.run) ? listing.items : [...listing.items, run])).map(unread);
  const holds = (work: Work): boolean => work.rounds.some((round) => round.run.run === run.run);
  const rounds = tasksOf(rows).find(holds)!.rounds.map((round) => round.run).reverse();
  const own = new Set(rounds.map((round) => round.run));
  return { rounds, before: worksOf(rows).find(holds)!.rounds.map((round) => round.run).find((round) => !own.has(round.run) && round.started_at < rounds[0].started_at) ?? null };
}

function commentaryJudgments(result: ValidationResult,renderClaim:typeof claimBlock = claimBlock): Html {
  return table(['条目', '名称', '模型逐条判断（未采用）'], DELIVERY_DISPOSITION.flatMap(partition => result.partitions[partition]).map(item => [technicalCode(item.item), item.label,
    html`${item.requirements.flatMap(requirement => requirement.claims).filter(claim => claim.qualifier.epistemic === 'model_judgment').map(renderClaim)}`]), '没有逐条模型判断');
}

async function commentaryHandling(ctx: PageContext, detail: RunDetail, result: NonNullable<RunDetail['latest']>): Promise<Html> {
  const submission = detail.submissions.find(entry => entry.result === result.record);
  const record = submission === undefined ? null : await ctx.deps.records.store.get(submission.record);
  const body = record?.body;
  if (record?.kind !== 'submission' || !isObject(body) || body.run !== detail.run.run || !Array.isArray(body.items)) return html`${notice(html`缺少对应的模型提交原件；请刷新本页重读，仍缺请管理员按评论结果记录核对原提交。`)}`;
  return table(['条目', '模型处理声明（未经平台验证）', '声明理由'], body.items.filter(isObject).map(item => [code(String(item.item ?? '')),
    isItemHandling(item.handling) ? `模型声明${uiLabelOf('item_handling', item.handling)} ${String(item.item ?? '')}` : '没有可识别的模型处理声明',
    typeof item.reason === 'string' ? item.reason : '未写明']), '没有模型处理声明');
}

const SHOWN_SUBMISSION_CHARS = 256 * 1024;
const PREVIEW_SUBMISSION_CHARS = 4 * 1024;
const SHOWN_SUBMISSION_ERRORS = 3;
const submissionAnchor = (digest: string): string => `submission-${digest.slice(0, 12)}`;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

async function submissionContent(ctx: PageContext, digest: string, runId: string, whole?: { full: boolean; href: string; received: string }): Promise<Html> {
  const full = whole === undefined || whole.full, limit = full ? SHOWN_SUBMISSION_CHARS : PREVIEW_SUBMISSION_CHARS;
  const record = await ctx.deps.records.store.get(digest);
  if (record === null) return html`${emptyLine(html`提交记录不在`)}`;
  const body = record.body;
  let text: string;
  let note = record.integrity_note ?? '';
  const received = isObject(body) && Object.keys(body).length === 1 && isObject(body.received) ? body.received : null;
  if (received !== null && received.run === runId && typeof received.object === 'string' && SHA256.test(received.object)) {
    const bytes = await ctx.deps.records.objects.get(received.object);
    text = bytes === null ? '' : new TextDecoder().decode(bytes);
    note = [note,bytes === null ? '保存原文的对象不在' : '收到的参数不是规范 JSON，按收到的 JSON 文本保存'].filter(Boolean).join('；');
  } else {
    text = JSON.stringify(body, null, 2) ?? '';
  }
  let shown = text, more: Html | string = '';
  if (text.length > limit) {
    let end = limit;
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    shown = text.slice(0, end);
    const cut = `只显示前 ${count(end)} 个字符，共 ${count(text.length)} 个`;
    if (full) note = [note, `${cut}，全文在记录 ${digest}`].filter(Boolean).join('；');
    else { note = [note, cut].filter(Boolean).join('；'); more = html` <a href="${whole!.href}">查看全文<span class="${BASE.visuallyHidden}">（${whole!.received} 的提交）</span></a>`; }
  }
  return html`<div id="${submissionAnchor(digest)}">${technical(html`${note || more ? notice(html`${note}${more}`) : ''}${techText(shown)}`, '查看提交内容', whole?.full === true)}</div>`;
}

export function missingProductionResult(detail:RunDetail):Html {
  return html`${notice(html`没有找到 start_run 留下的校验结果记录（缺：submission 等于运行记录摘要的 validation_result）。这次任务开始于 ${detail.run.started_at}；如果任务刚开始，请刷新本页再看。刷新后仍缺，再用同样的输入重新开始一个新任务，使用新的 client_key，避免返回这次的旧任务。`)}
${detail.latest===null?'':html`${notice(html`已有后续已核对的模型评论，结果记录 ${technicalCode(detail.latest.record)}；任务页在“模型评论（判断）”中单列。这份评论不能补作生产结果。`)}`}`;
}

export function sharedRunNotice(ctx: PageContext, run: RunRecord): Html {
  return canSeeRun(ctx.principal,run) ? html`` : html`${notice(html`经管理员分享（只读）`)}`;
}

async function runSharing(ctx: PageContext, run: RunRecord): Promise<Html> {
  if (!ctx.admin) return html``;
  const direct = await ctx.deps.records.authorizations.shares(ctx.principal,run.run);
  const pack = run.pack.slice(0,run.pack.lastIndexOf('@'));
  const policies = run.requirements.length && run.requirements.every(row=>row.accepted_producer==='fact')
    ? await ctx.deps.records.authorizations.shares(ctx.principal,productionShareKey(pack)) : [];
  return section('当前分享',table(['对象','受众','主体','决定时刻','理由'],[...direct,...policies].map(share=>[
    technicalCode(share.body.object),uiLabelOf('share_audience',share.body.share_audience ?? 'user'),technicalCode(share.body.subject),share.body.decided_at,share.body.note ?? '无',
  ]),'没有有效分享'));
}

function resultHeadline(result: ValidationResult, commentary = false): string {
  return `${isAbandonedResult(result)?'管理放弃（不代表目标正确）；':commentary ? '模型声明的分区（判断，未采用）：' : ''}${result.system_input?'系统交付；'+countsText(deliveryCountsOf(result.partitions),result.partitions,INTERFACE_LABELS):countsLine(result.acceptance, result.acceptance === 'accepted' ? result.partitions : undefined, INTERFACE_LABELS)}`;
}
const taskViewOf = (ctx: PageContext): TaskView => TASK_VIEWS.find((view) => view === param(ctx, 'tab')) ?? 'result';
export const RUN_HISTORY_LIMIT = 10;

/** What the record of a result says of itself: its numbers, its rounds, what it covers and what it was locked to. */
function resultRecord({ record, result }: NonNullable<RunDetail['latest']>, recordLabel: string, commentary = false): Html {
  const management=isAbandonedResult(result);
  const unwritten=management?result.cross_item.find(c=>c.warrant.id==='runs.engine@1'&&c.statement.data?.run_disposition==='abandon')?.statement.data?.legacy_unwritten_fields:undefined;
  return html`<p><strong>${resultHeadline(result,commentary)}</strong></p>
${management?html`<p>技术层未重新验证；原记录 ${typeof unwritten==='number'?unwritten:0} 处技术字段未写，原件仍显示“${EXIT_NOT_RECORDED}”；本投影出口仅引用本次真实处置请求。</p>`:''}
${definitions([
  [recordLabel, technicalCode(record)],
  [result.system_input?'系统交付输入内容哈希':'提交内容哈希',technicalCode(result.submission)],
  ['修复轮数', `已用 ${result.rounds.used}，最多 ${result.rounds.max}`],
  ['覆盖', coverageText(result.coverage) ?? '未记录'],
  ['锁定', html`工作流 ${result.locks.pack} ${technicalCode(result.locks.pack_digest)}${result.locks.root ? html`，知识版本 ${technicalCode(result.locks.root)}` : ''}${result.locks.policy ? `，政策 ${result.locks.policy}` : ''}`],
  ['追踪', technicalCode(result.trace)],
])}`;
}

/** What a model wrote afterwards on a result the Hub had worked out itself: it stands beside that result and replaces none of it. */
async function commentaryPart(ctx: PageContext, detail: RunDetail, latest: NonNullable<RunDetail['latest']>): Promise<Html> {
  const { result } = latest, renderClaim = claimBlockAtRead(detail.rule_withdrawn === true);
  return fold('模型评论（判断）', html`${notice(html`后续已核对的模型评论，以下判断不替代 start_run 计算的生产结果。`)}${resultRecord(latest, '模型评论结果记录', true)}
${section('逐条模型判断（未采用）', commentaryJudgments(result, renderClaim))}
${section('跨条目主张（不计入分区）', result.cross_item.length === 0 ? html`${emptyLine(html`没有`)}` : html`${result.cross_item.map(renderClaim)}`)}
${section('错误与修正', errorsTable(result.errors))}
${section('模型处理声明（未经平台验证）', await commentaryHandling(ctx, detail, latest))}`);
}

/** What only somebody who traces a problem needs: numbers, versions, the record of the result. */
async function technicalRecord(ctx: PageContext, detail: RunDetail, primary: RunDetail['latest'], recordLabel: string): Promise<Html> {
  const run = detail.run;
  const summary = definitions([
    ['运行', technicalCode(run.run)],
    [uiLabelOf('pack_kind', 'workflow'), html`${run.pack} ${technicalCode(run.pack_digest)}`],
    ...(run.product || run.version || run.build ? [['产品 / 版本 / 构建', [run.product, run.version, run.build].filter(Boolean).join(' / ')] as const] : []),
    ['锁定的知识版本', run.root === undefined ? '未锁定' : link('/console/knowledge/tree', '查看知识', { root: run.root, path: '/' })],
    ['执行人', run.runner === undefined ? '未记录' : await ctx.userName(run.runner)],
    [axisUiLabel('execution_host'), uiLabelOf('execution_host', run.host)],
    [axisUiLabel('trigger'), uiLabelOf('trigger', run.trigger)],
    ['配置者', run.configurer === undefined ? '未记录' : await ctx.userName(run.configurer)],
    ['前驱运行', run.predecessor === undefined ? '无' : link(`/console/runs/${run.predecessor}`, '查看前驱任务')],
    ['会话', run.session ?? '未记录'],
    ['开始时间', run.started_at],
    ['提交期限', run.submission_due ?? '这次任务未记录提交期限。请从此任务创建新的修订后继续。'],
    ['交付', detail.latest === null ? '尚未交付' : '已有交付结果'],
    [tooltip('边界政策', '这次任务用的是哪一版规定：哪一类对外操作在哪一类环境里允许。'), run.policy ?? '未记录'],
    ['规程内容哈希', technicalCode(run.instructions_digest)],
  ]);
  const sources = table(
    ['名称', axisUiLabel('source_role'), '输入', '媒体类型', '编号'],
    run.sources.map((s) => [html`${s.label??''}${s.upload_declaration?html`<p>${tooltip('本次任务可读','这份原文由上传的人绑定为输入：能看到这次任务的人也读得到它（运行者、管理员、任务分享的受众），别人仍读不到。')}</p>`:''}`, uiLabelOf('source_role', s.role), s.slot ?? '', s.media_type ?? '', numbers([['引用', s.reference], ['外部对象', s.external]])]),
    '没有来源', 'run-sources', undefined, { fill: true, fold: true, columns: [{ min: 'sm' }, { nowrap: true }] },
  );
  const items = table(
    ['名称', '编号'],
    run.items.map((item) => [item.label, numbers([['条目', item.id], ['位置', item.location], ['指纹', item.digest], ['可沿用', item.reuse]])]),
    '没有条目', 'run-items', undefined, { fill: true, fold: true, columns: [{ min: 'sm' }, { min: 'lg' }] },
  );
  const stringFields=run.items.flatMap(item=>Object.entries(item.fields).flatMap(([key,value])=>
    typeof value==='string'?[[technicalCode(item.id),code(key),pre(value)]]:[]));
  const projectedFields=stringFields.length===0?'':section('投影字符串字段（只读）',
    technical(table(['条目','字段','原文'],stringFields,'没有记录','run-fields',undefined,{fill:true,fold:true,columns:[undefined,undefined,{min:'lg'}]}),'查看原文（全文，不截断）'));
  const checks = table(['检查项', axisUiLabel('layer'), doneRuleHead(), acceptedProducerHead(), '修复轮数'], run.requirements.map((r) => [
    r.name, r.layers.map((layer) => uiLabelOf('layer', layer)).join('、'), uiLabelOf('done_rule', r.done_rule), uiLabelOf('accepted_producer', r.accepted_producer), r.repair_rounds,
  ]), '没有检查项', 'run-checks', undefined, { fill: true, fold: true, columns: [{ min: 'sm' }, undefined, { label: axisUiLabel('done_rule') }, { label: axisUiLabel('accepted_producer') }] });
  // The errors of a submission stand with it; a result without one has no other place for them.
  const errors = primary === null || primary.result.errors.length === 0 || detail.submissions.some((submission) => submission.errors.length > 0) ? '' : section('错误与修正', errorsTable(primary.result.errors));
  return html`<div class="hub-stack" data-task-record><div data-technical>${summary}</div>
${primary === null ? '' : section('校验结果', html`<div data-technical>${resultRecord(primary, recordLabel)}</div>`)}
${errors}${run.requirements.length === 0 ? '' : section('检查项', checks, undefined, run.requirements.length)}
${await runSharing(ctx, run)}
${section('来源', sources)}
${run.target_basis.length === 0 ? '' : section('产品版本的依据', claimBlocks(run.target_basis, { ruleWithdrawn: false, lines: true }))}
${run.items.length === 0 ? '' : section('条目', items, undefined, run.items.length)}
${projectedFields}</div>`;
}

export async function runPage(ctx: PageContext, runId: string): Promise<PageResult> {
  if (!RUN_ID.test(runId)) return neutralPage(ctx);
  const view = taskViewOf(ctx);
  const olderParam = param(ctx, 'older'), before = view === 'process' && olderParam !== undefined && olderParam.length <= 512 ? olderParam : null;
  const detail: RunDetail | null = await ctx.deps.runs.getRun(ctx.principal, runId, { history: { limit: view === 'process' ? RUN_HISTORY_LIMIT : 1, before }, ...(view === 'process' ? {} : { requests: 'waiting' as const }) });
  if (detail === null) return neutralPage(ctx);
  const [run] = await withSessions(ctx, [detail.run]);
  const factOnly=run.requirements.length>0&&run.requirements.every(requirement=>requirement.accepted_producer==='fact');
  const primary=detail.latest?.result.system_input?detail.latest:factOnly?detail.production:detail.latest;
  const titles = await packTitles(ctx), { name, kind } = taskNames(run, titles), word = await itemWord(ctx, run);
  const requests = (detail.requests ?? []).filter((request) => request.answered_by === null);
  const base = runPath(run.run), statistics = runStatistics(detail);
  const notices = html`${sharedRunNotice(ctx,run)}${ruleWithdrawalNotice(detail)}
${detail.management?section('管理处置',html`<p>目标已放弃；来源 ${link(base,'任务',{})} ${technicalCode(detail.management.record)}。${detail.management.result?'下列为管理交付，技术终态沿用原记录，未重新验证；未知计数保留，旧缺字段只引用此次真实处置请求。':'管理交付投影尚未形成，Hub 将自动重试；旧技术结果仍在原记录中。'}</p>`):''}`;
  const of = { run: run.run }, whole = { href: runsPath(), label: '任务' };
  const state = liveModule('task-state', ['task.updated'], html`<div class="${PAGE_HEAD_PARTS.state}">${taskChip(statistics)}</div>`, of);
  if (view === 'requests') {
    let body: Html;
    body = html`${requests.length === 0 ? box(null, emptyBlock({ title: `没有${uiLabelOf('request_status', 'waiting')}的请求`, text: '这个任务下发的请求都已回应或已作废。' }, { card: true })) : await awaitingRequests(ctx, requests, run, word)}
${run.criterion_changes?.length?section('判据变更声明',table(['声明 / 请求','条目 / 判据','原断言','旧值 / 新值','状态 / 复核人 / 理由','接收人 / 期限','下一步'],run.criterion_changes.map(change=>[html`${code(change.declaration)}<br>${code(change.request)}`,html`${code(change.item)}<br>${code(change.criterion)}`,change.assertion,html`${pre(change.old)}${pre(change.new)}`,change.superseded_by?`由后一份提交的同名声明取代：${change.superseded_by}`:change.accepted===true?`已接受；复核人 ${change.reviewer??'未写'}；理由 ${change.reason??'未写'}`:change.accepted===false?`未接受；复核人 ${change.reviewer??'未写'}；理由 ${change.reason??'未写'}`:change.expired?'请求已过期，仍在等待作者以外的账号复核；新修订不带这条声明':'等待作者以外的账号复核中',html`${code(change.audience)}<br>${change.due}`,change.next_action]),'没有判据变更声明')):''}`;
    return { status: 200, body: page(ctx.chrome(`${uiLabelOf('request_status', 'waiting')}的请求`, { active: 'tasks', crumbs: [whole, { href: base, label: name }] }), pageLayout(liveModule('task-record', ['task.updated', 'request.updated'], html`<div class="hub-column" data-task-tab="requests">${notices}${body}</div>`, of), { inspector: null })) };
  }
  if (view === 'process') {
    let body: Html;
    const submissionRows: unknown[][] = [];
    const wanted = param(ctx, 'submission');
    for (const s of detail.submissions) {
      const full = s.record === wanted, whole = `${href(base, { tab: 'process', ...(before === null ? {} : { older: before }), submission: s.record })}#${submissionAnchor(s.record)}`;
      const errors = full ? s.errors : s.errors.slice(0, SHOWN_SUBMISSION_ERRORS);
      submissionRows.push([
        when(s.received_at),
        s.acceptance === null ? '未校验（Hub 中断）' : uiLabelOf('acceptance', s.acceptance),
        html`${[...Map.groupBy(s.errors, ({ code }) => codeWords(code) ?? WORKFLOW_REFUSED)].sort(([, a], [, b]) => b.length - a.length).map(([why, own]) => html`<div>${why} <span class="${BASE.meta} ${BASE.nowrap}">${count(own.length)} 条</span></div>`)}`,
        html`${s.errors.length === 0 ? '' : technical(refusals(errors, errors.length < s.errors.length ? html`<p class="${REFUSALS_PARTS.more}" data-more-errors>另有 ${count(s.errors.length - errors.length)} 条 · <a href="${whole}">查看全部<span class="${BASE.visuallyHidden}">错误（${s.received_at} 的提交）</span></a></p>` : ''), `查看问题原文（${count(s.errors.length)} 条）`, full)}${await submissionContent(ctx, s.record, run.run, { full, href: whole, received: s.received_at })}${numbers([['提交记录', s.record], ['校验结果', s.result]])}`,
      ]);
    }
    const submissions = table(['收到时间', axisUiLabel('acceptance'), '问题', '原文'], submissionRows, '没有提交记录', 'submissions', undefined, { fill: true, flush: true, fold: true, columns: [{ nowrap: true }, { nowrap: true }, { nowrap: true }, { min: 'sm' }] });
    const history = detail.history, paging = history === undefined || (history.next === null && before === null) ? undefined : html`<p class="${BASE.meta}">${history.next === null ? '' : link(base, '查看更早的提交', { tab: 'process', older: history.next })}${before === null ? '' : html` ${link(base, '回到最近的提交', { tab: 'process' })}`}</p>`;
    const order = history === undefined ? undefined : `较早的在上，每页最多 ${history.limit} 次${history.pinned === undefined ? '' : '；第一行是当前结果对应的提交'}。撤回提示按本页列出的结果、当前结果和生产结果判断。`;
    const calls = await ctx.deps.records.callLog.query(ctx.principal, { runId: run.run, limit: 200, newestFirst: false, cursor:param(ctx,'call_cursor')??null });
    const { process, longest } = await taskWaterfall(ctx, detail, param(ctx, 'call_cursor') === undefined ? calls.items : undefined);
    body = html`${process}
${box({ title: '核对', meta: `${count(detail.submissions.length)} 次提交`, ...(order === undefined ? {} : { hint: order }) }, submissions, { flush: true, ...(paging === undefined ? {} : { foot: paging }) })}
${box({ title: '调用日志', meta: `${count(calls.items.length)} 次调用` }, callTable(calls.items, ctx.admin, await names(ctx, calls.items), { flush: true }), { flush: true, ...(typeof calls.next === 'string' ? { foot: pager({ next: { href: href(base, { tab: 'process', call_cursor: calls.next }), label: '下一页' } }) } : {}) })}
${fold('技术信息', await technicalRecord(ctx, detail, primary, factOnly ? '生产结果记录（start_run 计算）' : '校验结果记录'), { summaryTitle: '供排查和对账使用' })}`;
    return { status: 200, body: page(ctx.chrome('过程', { active: 'tasks', crumbs: [whole, { href: base, label: name }] }), pageLayout(liveModule('task-record', ['task.updated', 'request.updated'], html`<div class="hub-column" data-task-tab="process">${notices}${board(body, [longest])}</div>`, of), { inspector: null })) };
  }
  const kin = await kinOf(ctx, run), now = (ctx.deps.now?.() ?? new Date()).getTime();
  const commentary = factOnly && detail.latest !== null && detail.latest.record !== primary?.record ? await commentaryPart(ctx, detail, detail.latest) : '';
  const result: ResultView = primary === null && factOnly ? { main: missingProductionResult(detail) } : isLookup(run) ? { main: await sourcesCard(ctx, run, '资料') } : await resultPart(ctx, { run, result: primary?.result ?? null, word, ruleWithdrawn: detail.rule_withdrawn === true });
  const main = liveModule('task-record', ['task.updated', 'request.updated'], html`<div class="hub-column" data-task-tab="result">${result.main}${commentary}</div>`, of), { item } = result;
  const rounds = kin.rounds.length < 2 ? '' : segments('这个任务的各次运行', kin.rounds.map((round, index) => ({ href: runPath(round.run), label: `第 ${count(index + 1)} 次`, current: round.run === run.run })));
  const ways = html`${rounds}${sessionOfRun(run) === null ? '' : button(sessionPath(run.run), '查看会话')}${kin.before === null ? '' : button(runPath(kin.before.run), '查看上一次')}`;
  const chrome = ctx.chrome(name, { active: 'tasks', hint: TASKS_HINT, crumbs: [whole], facts: await taskFacts(ctx, run, kind), state, ...(ways.text === '' ? {} : { actions: ways }) });
  const told = liveModule('task', ['task.updated', 'request.updated'], notices, of);
  // An item beside the page takes the place of what stands beside the whole.
  if (item !== undefined) return { status: 200, body: page(chrome, pageLayout(html`${told}${main}`, { inspector: liveModule('task-item', ['task.updated', 'request.updated'], item.panel, of), detail: true, back: { href: item.back, label: '返回任务' } })) };
  const side = html`${hasRequests(run, requests) ? await requestsCard(ctx, run, requests) : ''}${processCard(run, detail, statistics, now)}${isLookup(run) || run.sources.length === 0 ? '' : await sourcesCard(ctx, run)}`;
  return { status: 200, body: page(chrome, pageLayout(html`${told}<div class="${boardClass()}">${main}${liveModule('task-side', ['task.updated', 'request.updated'], html`<div class="hub-column">${side}</div>`, of)}</div>`, { inspector: null })) };
}

export async function names(ctx: PageContext, lines: readonly CallLogLine[]): Promise<Map<string, string>> {
  const unique = [...new Set(lines.flatMap((line) => (line.user === null ? [] : [line.user])))];
  const resolved = await Promise.all(unique.map(async (id) => [id, await ctx.userName(id)] as const));
  return new Map(resolved);
}

export interface CallTableOptions {
  /** On the page of all calls: a row opens its call, and everything else of it is read there. */
  selection?: { path: string; params: Record<string, string>; selected?: string };
  flush?: boolean;
}

/**
 * Calls, one a row: what was called, with the note an administrator reads and the numbers a trace is looked up by under it, then
 * what came of it and how long it took. Who called and for which task have a column only where the rows differ in them.
 */
export function callTable(lines: readonly CallLogLine[], admin: boolean, users: ReadonlyMap<string, string>, { selection, flush }: CallTableOptions = {}): Html {
  const differ = (of: (line: CallLogLine) => unknown): boolean => selection !== undefined || new Set(lines.map(of)).size > 1;
  const byMember = (admin || selection === undefined) && differ((line) => line.user), byTask = differ((line) => line.run);
  const noteOf = ({ admin_note: note, admin_reasons: reasons }: CallLogLine): Html | string => !admin ? ''
    : reasons?.length ? fold(`管理员备注（${count(reasons.length)} 条）`, html`<ol>${reasons.map((reason) => html`<li>${pre(reason)}</li>`)}</ol>`, { compact: true })
    : note ? html`<p class="${BASE.meta}">管理员备注：${note}</p>` : '';
  return table(
    ['时间', ...(byMember ? ['成员'] : []), '工具', axisUiLabel('call_result'), '耗时（毫秒）', ...(byTask ? ['任务'] : [])],
    lines.map((line) => [
      selection ? link(selection.path, when(line.at), { ...selection.params, call: line.digest }) : when(line.at),
      ...(byMember ? [line.user === null ? '未记录' : (users.get(line.user) ?? line.user)] : []),
      html`${toolCell(line.tool)}${selection ? '' : noteOf(line)}${selection ? '' : numbers([['追踪', line.trace_id], ['会话', line.session], ['参数摘要', `${line.args_digest.slice(0, 16)}（${line.args_size} 字节）`]])}`,
      html`${uiLabelOf('call_result', line.call_result)}${line.acceptance === null ? '' : ` · ${uiLabelOf('acceptance', line.acceptance)}`}${line.error_code === null ? '' : html`<div>${code(line.error_code)}</div>`}`,
      line.duration_ms,
      ...(byTask ? [line.run === null ? '' : link(`/console/runs/${line.run}`, html`查看任务<span class="${BASE.visuallyHidden}">（${line.at} 的调用）</span>`)] : []),
    ]),
    '没有调用', 'calls',
    selection ? { selected: lines.findIndex((line) => line.digest === selection.selected), hrefs: lines.map((line) => selection.path + '?' + new URLSearchParams({ ...selection.params, call: line.digest })) } : undefined,
    // On a narrow screen a row becomes a card: no column is cut off.
    { fill: true, flush, fold: true, columns: [{ nowrap: true }, ...(byMember ? [{ nowrap: true }] : []), { min: 'sm' as const }, undefined, undefined, ...(byTask ? [{ nowrap: true }] : [])] },
  );
}
