import {time} from './format.ts';
import {technicalCode} from './presentation.ts';
import {packTitles,taskTitle} from './tasks.ts';
// Read-only production results computed at start_run, separate from later model commentary; every value under its
// interface term (display rule 20).
import { DELIVERY_DISPOSITION, LAYER, VERDICT, isVerdict, uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { EXIT_NOT_RECORDED, MISSING_NOT_RECORDED, type ValidationResult } from '../../../contracts/src/validation.ts';
import { INTERFACE_LABELS, NOT_APPLICABLE, coverageText, statusText, terminalKind, terminalText } from '../claims.ts';
import { countsLine } from '../text.ts';
import { emptyLine, errorLine, filterField, filterForm, nextPage, notice, pager, selectControl, toolbar } from './components.ts';
import { code, definitions, href, html, link, page, section, table } from './html.ts';
import { neutralPage, type PageContext, type PageResult } from './context.ts';
import { ruleWithdrawalNotice, claimBlockAtRead, sharedRunNotice, missingProductionResult } from './pages.ts';
import { RUN_ID, param } from './params.ts';
import { controlClass } from 'circle-design/components/text-field';
/** What 生产结果 is: a product of the workflow, not a result from the production environment (issue 230). */
const PRODUCTION_RESULT_HINT = '开始任务时由规则直接算出的结果，是工作流的产物，与生产环境无关';

const production = (run: RunRecord): boolean => run.requirements.length > 0 && run.requirements.every((r) => r.accepted_producer === 'fact');

export async function resultsPage(ctx: PageContext): Promise<PageResult> {
  const pack = param(ctx, 'pack');
  const build = param(ctx, 'build');
  const listing = await ctx.deps.runs.listRuns(ctx.principal, { pack, limit: 50, cursor: param(ctx, 'cursor') ?? null, requests: false });
  const runs = listing.items.filter((run) => production(run) && (build === undefined || run.build === build));
  const partial=listing.next !== null || param(ctx,'cursor') !== undefined;
  const empty=partial ? `这一页的 ${listing.items.length} 个任务里没有符合筛选的生产结果` : '没有符合筛选的生产结果';
  const filter = toolbar(filterForm('/console/results', html`${filterField('工作流', html`<input class="${controlClass()}" name="pack" value="${pack ?? ''}">`)}${filterField('构建', html`<input class="${controlClass()}" name="build" value="${build ?? ''}">`)}`));
  const titles=await packTitles(ctx);
  const next = listing.next === null ? '' : nextPage('/console/results', { pack, build, cursor: listing.next });
  return { status: 200, body: page(ctx.chrome('生产结果', { active: 'tasks', facts: [link('/console/runs', '任务')], hint: PRODUCTION_RESULT_HINT }), html`${filter}${partial || runs.length !== listing.items.length ? html`${notice(html`${partial?'部分：':''}本页检查了 ${listing.items.length} 个任务，列出 ${runs.length} 个有生产结果且符合筛选的任务${listing.next !== null ? '；继续查看下一页' : ''}`)}` : ''}${table(
    ['任务', uiLabelOf('pack_kind', 'workflow'), '产品 / 版本 / 构建', '开始时间', '条目'],
    runs.map((run) => [html`${link(`/console/results/${run.run}`,taskTitle(run,titles))}${sharedRunNotice(ctx,run)}`, taskTitle(run,titles), [run.product, run.version, run.build].filter(Boolean).join(' / '), time(run.started_at), run.items.length]),
    empty,
  )}${next}`) };
}

export async function resultPage(ctx: PageContext, runId: string): Promise<PageResult> {
  if (!RUN_ID.test(runId)) return neutralPage(ctx);
  const detail = await ctx.deps.runs.getRun(ctx.principal, runId);
  if (detail === null || !production(detail.run)) return neutralPage(ctx);
  const renderClaim=claimBlockAtRead(detail.rule_withdrawn===true);
  const verdict = param(ctx, 'verdict');
  const rawOffset = param(ctx, 'offset') ?? '0';
  if ((verdict !== undefined && !isVerdict(verdict)) || !/^(0|[1-9][0-9]*)$/.test(rawOffset) || !Number.isSafeInteger(Number(rawOffset))) {
    return { status: 400, body: page(ctx.chrome('请求有误', { active: 'tasks' }), errorLine('筛选判定或分页位置不对')) };
  }
  const authority = html`<p>${link(`/console/runs/${runId}`, '查看任务完整记录（以任务页的记录为准）')}</p>`;
  if (detail.production === null) return { status: 200, body: page(ctx.chrome('生产结果', { active: 'tasks', facts: [link(`/console/runs/${runId}`, '任务'), html`运行 ${technicalCode(runId)}`], hint: PRODUCTION_RESULT_HINT }), html`${sharedRunNotice(ctx,detail.run)}${ruleWithdrawalNotice(detail)}${authority}${missingProductionResult(detail)}`) };
  const commentary=detail.latest!==null&&detail.latest.record!==detail.production.record
    ? html`${notice(html`另有后续已核对的模型评论，结果记录 ${technicalCode(detail.latest.record)}；任务页在“模型评论（判断）”中单列，不替代本页生产结果。`)}`:'';
  const result = detail.production.result;
  const items = DELIVERY_DISPOSITION.flatMap((partition) => result.partitions[partition].map(item=>({partition,item})));
  const filtered = verdict === undefined ? items : items.filter(({item}) => item.requirements.some((r) => r.layers.some((l) => l.verdict === verdict)));
  const offset = Number(rawOffset);
  const projections = new Map(detail.run.items.map((item) => [item.id, item]));
  const names = new Map(detail.run.requirements.map((r) => [r.key, r.name]));
  const rows = filtered.slice(offset, offset + 500).map(({partition,item}) => [
    technicalCode(item.item), item.label, projections.get(item.item)?.summary ?? '',
    html`${uiLabelOf('delivery_disposition',partition)}${'code' in item ? html`：${code(item.code)}` : 'reason' in item ? html`：${uiLabelOf('reason',item.reason)}` : ''}`,
    html`${item.requirements.map((r) => {
      return html`<div>${r.requirement} ${names.get(r.requirement) ?? ''}：${statusText(r, INTERFACE_LABELS)}<br>${LAYER.map(name=>{
        const layer=r.layers.find(l=>l.layer===name);
        return html`${layer === undefined ? html`${uiLabelOf('layer',name)}：${NOT_APPLICABLE}` : html`<span class="t-${terminalKind(layer)}">${terminalText(layer, INTERFACE_LABELS)}</span>`}<br>`;
      })}${r.claims.map(renderClaim)}</div>`;
    })}`,
  ]);
  const filter = toolbar(filterForm(`/console/results/${runId}`, filterField('任一层判定', selectControl('verdict', VERDICT.map((value) => ({
    value,
    label: uiLabelOf('verdict', value),
    selected: value === verdict,
  })), { value: '', label: '全部', selected: verdict === undefined }))));
  const nav = pager({ previous: offset > 0 ? { href: href(`/console/results/${runId}`, { verdict, offset: Math.max(0, offset - 500) }), label: '上一页' } : undefined, next: offset + 500 < filtered.length ? { href: href(`/console/results/${runId}`, { verdict, offset: offset + 500 }), label: '下一页' } : undefined });
  return { status: 200, body: page(ctx.chrome('生产结果', { active: 'tasks', facts: [link(`/console/runs/${runId}`, '任务'), html`运行 ${technicalCode(runId)}`], hint: PRODUCTION_RESULT_HINT }), html`${sharedRunNotice(ctx,detail.run)}${ruleWithdrawalNotice(detail)}${authority}${commentary}
<p><strong>${countsLine(result.acceptance, result.acceptance === 'accepted' ? result.partitions : undefined, INTERFACE_LABELS)}</strong></p>
${definitions([['覆盖', coverageText(result.coverage) ?? '未记录'], ['生产结果记录（start_run 计算）', technicalCode(detail.production.record)]])}
${section('跨条目主张（不计入分区）', result.cross_item.length === 0 ? html`${emptyLine(html`没有`)}` : result.cross_item.map(renderClaim))}
${filter}<p>筛选后 ${filtered.length} 个；本页 ${Math.min(offset + 1, filtered.length)}–${Math.min(offset + 500, filtered.length)}</p>
${table(['编号', '名称', '摘要', '分区及原因', '要求项状态、各层终态与主张'], rows, '没有条目')}${nav}`) };
}
