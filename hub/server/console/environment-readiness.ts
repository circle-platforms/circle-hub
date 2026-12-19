import type { EnvironmentReadiness, EnvironmentReadinessCheck, EnvironmentReadinessExecutor } from '../../dispatch/api.ts';
import { asChild, code, fromDesign, html, type Html } from './html.ts';
import { facts, technical } from './presentation.ts';
import { box, callout, when, type Tone } from './ui.ts';
import { BASE } from 'circle-design/base';
import { requirements, type RequirementRow } from 'circle-design/components/requirement-row';

export function readinessSatisfiedChip(satisfied: boolean | null): { text: string; tone: Tone } {
  if (satisfied === true) return { text: '已确认', tone: 'pass' };
  if (satisfied === false) return { text: '错误', tone: 'fail' };
  return { text: '未知', tone: 'unknown' };
}

const checkRow = (check: EnvironmentReadinessCheck): RequirementRow => {
  const state = readinessSatisfiedChip(check.satisfied), owed = check.satisfied !== true && (check.missing_fact !== undefined || check.next_action !== undefined);
  return {
    name: check.label,
    mark: check.satisfied === true ? 'pass' : check.satisfied === false ? 'fail' : 'none',
    state: state.text,
    more: asChild(html`<div data-readiness-check data-condition="${check.condition}">${owed ? html`<p>缺什么：${check.missing_fact ?? '未说明'}</p><p>下一步：${check.next_action ?? '未说明'}</p>` : ''}<p class="${BASE.meta}">${when(check.observed_at)} 检查</p></div>`),
  };
};
export const readinessChecks = (checks: readonly EnvironmentReadinessCheck[]): Html => fromDesign(requirements({ label: '就绪检查', flush: true, rows: checks.map(checkRow) }));

export function readinessUnknownNotice(missing = '报告尚未接线', next = '请管理员在 Hub 装配中接入只读就绪报告后重读'): Html {
  return callout('unknown', html`只读报告未知。缺什么：${missing}；下一步：${next}`);
}

function occupancyText(row: EnvironmentReadinessExecutor): Html {
  if (row.occupancy === null) return html`读不到`;
  if (row.occupancy.length === 0) return html`没有人预订`;
  return html`${row.occupancy.map((entry) => html`<div>${entry.mine ? '本人占用' : '他人占用'} · 自 ${when(entry.since)}${entry.until ? html` 至 ${when(entry.until)}` : ''}</div>`)}`;
}

/** One executor of the report: its checks, then who holds it and when its baselines were recorded. */
export function readinessExecutor(row: EnvironmentReadinessExecutor): Html {
  return html`<div class="hub-column" data-readiness-executor data-ordinal="${row.ordinal}">${readinessChecks(row.checks)}${facts([['预订', occupancyText(row)], ...(row.baseline_registrations.length ? [['基线登记', html`${row.baseline_registrations.map((item) => html`<div>第 ${item.ordinal} 项 · ${when(item.recorded_at)}</div>`)}`] as const] : [])])}${row.executor === undefined ? '' : technical(html`${code(row.executor)}`, '查看编号')}</div>`;
}

export function readinessReportCard(report: EnvironmentReadiness): Html {
  const limits = [...report.limitations].join('；');
  if (report.target === null) return box({ title: '测试环境', hint: limits }, readinessUnknownNotice(report.missing_fact ?? '该目标当前没有可查看的执行器配置', report.next_action ?? '检查目标配置与账户分配后重读'));
  return box({ title: report.target, meta: html`${when(report.observed_at)} 检查`, hint: limits },
    html`<div class="hub-column">${report.executors.map(readinessExecutor)}${report.missing_fact || report.next_action ? html`<p>缺什么：${report.missing_fact ?? '未说明'}；下一步：${report.next_action ?? '未说明'}</p>` : ''}</div>`);
}

export async function loadReadinessReports(
  readiness: ((caller: import('../../records/api.ts').Principal, target: string) => Promise<EnvironmentReadiness>) | undefined,
  caller: import('../../records/api.ts').Principal,
  targets: readonly string[],
): Promise<Array<{ target: string; body: Html }>> {
  if (!readiness) {
    return targets.map((target) => ({ target, body: box({ title: target }, readinessUnknownNotice()) }));
  }
  const out: Array<{ target: string; body: Html }> = [];
  for (const target of targets) {
    try {
      out.push({ target, body: readinessReportCard(await readiness(caller, target)) });
    } catch {
      out.push({ target, body: box({ title: target }, readinessUnknownNotice('只读报告读取未完成', '恢复只读就绪报告读取后重读')) });
    }
  }
  return out;
}
