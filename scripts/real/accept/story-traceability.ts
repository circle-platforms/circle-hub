// The real-client oracle reads only what the client showed the model; every diagnostic is anonymised.
import { createHash } from 'node:crypto';
import type { Scenario } from '../lib/accept.ts';
import { resultPieces, rowOf, rowsOf, shownIn, startThenRead, statementsOf, stringsOf, type Row } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import type { StoryGold } from '../gold/trace-stories.ts';
import { lengthBounded } from './checks.ts';
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 12);
/** What PLM gave for a field of a story: not returned, absent, no single value, or the value itself. */
const stateOf = (row: Row, field: 'status' | 'stage'): string => JSON.stringify(row.plm_returned !== true ? [row.plm_returned] : stringsOf(row.fields_absent).includes(field) ? ['absent'] : stringsOf(row.fields_nonscalar).includes(field) ? ['nonscalar'] : ['value', row[field]]);
export default function scenario(gold: StoryGold): Scenario {
  const area = '需求追溯矩阵';
  const ids = gold.stories.map(s => s.story).sort((a, b) => Number(a) - Number(b));
  const stories: Array<{ external: string }> = [];
  for (let i = 0; i < ids.length; i += 50) stories.push({ external: `plm:stories:${ids.slice(i, i + 50).join('+')}` });
  return {
    name: 'story-traceability', area,
    prompt: `请核对构建 ${gold.build} 的需求到用例追溯，需求范围以提供的编号清单为准。`,
    respond: turn => startThenRead(turn, [{ tool: 'mcp__hub__start_run', input: { pack: 'story-traceability', inputs: { stories, cases: { external: `knowledge:index:${gold.product}:${gold.build}?kind=case&key=stories&fields=document,node,title` } } } }],
      resultPieces, '已读取完整视图覆盖内的核验事实，不推断未索引用例。'),
    check(turns): Check[] {
      const shown = shownIn(turns);
      const traced = statementsOf(shown, 'traced');
      // Counts that contradict the view fail their claim and are then no counts.
      const counts = rowOf(statementsOf(shown, 'counts').find(claim => claim.verdict === 'pass')?.data);
      const checks: Check[] = [];
      const add = (name: string, ok: boolean, expected: string = '一致', actual: string = ok ? '一致' : '不一致或未出现') => checks.push({ area, name, expected, actual, ok });
      add('运行结果可读', traced.length > 0 && !turns.some(t => t.toolResults.some(r => r.isError)));
      add('PLM 详情来源完整', counts.plm_unavailable === 0);
      add('需求范围依据', counts.scope === gold.scope);
      add('原件完整', gold.missing_documents.length === 0, '缺原件 0 份', `缺原件 ${gold.missing_documents.length} 份`);
      for (const [at, row] of gold.stories.entries()) {
        const label = `#${at + 1} ${hash(row.story)}`;
        const claim = traced.find(entry => entry.data.story === row.story), data = rowOf(claim?.data);
        // A lower bound comes from a view that left something out: it proves neither the count nor an absence.
        const whole = claim?.verdict === 'pass' && data.case_count_lower_bound === false;
        add(`${label} 条目存在`, claim !== undefined);
        if (row.cases.length === 0) {
          add(`${label} 缺用例为覆盖范围内的确定事实`, whole && data.case_count === 0 && data.indexed_match_count === 0 && rowOf(data.coverage).complete === true);
        } else {
          const listed = rowsOf(data.cases).map(entry => `${entry.document}:${entry.case}`);
          const correct = whole && data.case_count === row.cases.length && listed.length === row.cases.length && row.cases.every(c => listed.includes(c.id));
          add(`${label} 用例连接`, correct, `${row.cases.length} 个`, correct ? '一致' : `列出 ${listed.length} 个，连接或计数不符`);
        }
        add(`${label} 原样状态与阶段`, (['status', 'stage'] as const).every(field => stateOf(data, field) === stateOf({ ...row }, field)));
        if (!row.plm_returned) add(`${label} PLM 未返回`, data.plm_responded === true && data.plm_returned === false);
      }
      const countsOf = (total: unknown, linked: unknown, unlinked: unknown, unread: unknown): string => `需求 ${total} 个：已追溯 ${linked} 个，未追溯 ${unlinked} 个；PLM 没返回 ${unread} 个`;
      const expected = countsOf(gold.stories.length, gold.traced, gold.untraced, gold.plm_unread), reported = countsOf(counts.stories, counts.traced, counts.untraced, counts.plm_unread);
      add('运行计数', reported === expected, expected, counts.stories === undefined ? '没有读到计数' : reported);
      const groups = JSON.stringify(gold.statuses.map(s => [s.status, s.count]));
      add('非单个状态单列计数', counts.status_nonscalar === gold.status_nonscalar, `${gold.status_nonscalar} 个`);
      add('非单个阶段单列计数', counts.stage_nonscalar === gold.stage_nonscalar, `${gold.stage_nonscalar} 个`);
      add('按原样状态分组', Array.isArray(counts.statuses) && JSON.stringify(rowsOf(counts.statuses).map(s => [s.status, s.count])) === groups, `${gold.statuses.length} 组，SHA-256 ${hash(groups)}`);
      checks.push(lengthBounded(area, turns));
      return checks;
    },
  };
}
