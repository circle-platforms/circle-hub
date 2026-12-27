// Independently compare every (version line, module) group from agile tree locations and mindmap counts.
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import { rowOf, runClaims, shownIn, startThenRead, statementsOf, stringsOf, type Row } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { lengthBounded, runStarted } from './checks.ts';

export interface BoardTotalsGold {
  cases: number;
  missing: number;
  vague: number;
  negative: number;
}

export interface BoardGroupGold {
  coverage?: { present: string[]; missing: string[]; untagged: number };
  /** The group label: '版本线/模块'（模块 unplaced when the module is null）. */
  label: string;
  cases: number;
  missing: number;
  vague: number;
  negative: number;
}

export interface BoardGold {
  types?: boolean;
  /** Bind the placement view (quality-board 1.1+): set by board.ts --types/--unplaced or by hand. Without it the
   * scenario sends the 1.0.x request, which has no placement slot. */
  placement?: boolean;
  unplaced?: number;
  product: string;
  build: string;
  totals?: BoardTotalsGold;
  groups?: BoardGroupGold[];
}

/** One decimal place with a percent sign, rounded from num / den * 100. */
export function percentOf(num: number, den: number): string {
  return `${(den === 0 ? 0 : Math.round((num / den) * 1000) / 10).toFixed(1)}%`;
}

const METRICS = [['无期望结果', 'missing'], ['含糊期望', 'vague'], ['负面用例', 'negative']] as const;
type Metric = (typeof METRICS)[number][1];
/** The share the Hub gives as an exact fraction, as the gold writes it; null when it gives none. */
function shareOf(ratios: unknown, metric: Metric): string | null {
  const { num, den } = rowOf(rowOf(ratios)[metric]);
  return typeof num === 'number' && typeof den === 'number' ? percentOf(num, den) : null;
}

/** The whole suite is not in the index, and that holds for every board: the pack says it in a sentence and has no field for it. */
const LIMIT = 'describes the indexed test cases, not the whole test suite';

export default function scenario(gold: BoardGold): Scenario {
  const area = '质量看板';
  const pack = 'quality-board';

  const totals: BoardTotalsGold = gold.totals ?? (
    gold.groups && gold.groups.length > 0
      ? {
          cases: gold.groups.reduce((acc, g) => acc + g.cases, 0),
          missing: gold.groups.reduce((acc, g) => acc + g.missing, 0),
          vague: gold.groups.reduce((acc, g) => acc + g.vague, 0),
          negative: gold.groups.reduce((acc, g) => acc + g.negative, 0),
        }
      : { cases: 0, missing: 0, vague: 0, negative: 0 }
  );

  return {
    name: 'quality-board',
    area,
    prompt: `请对构建 ${gold.build} 出用例质量看板。`,
    respond: (turn) => startThenRead(turn, [{ tool: 'mcp__hub__start_run', input: { pack, inputs: {
      facets: gold.types ? [
        { external: `knowledge:facets:${gold.product}:${gold.build}?kind=case&by=line,module,has_expected,vague_expected,negative` },
        { external: `knowledge:facets:${gold.product}:${gold.build}?kind=case&by=line,module,tags` },
      ] : { external: `knowledge:facets:${gold.product}:${gold.build}?kind=case&by=line,module,has_expected,vague_expected,negative` },
      // Placement is bound only when the gold asks for it (board.ts --types/--unplaced or by hand): the deployed
      // 1.0.1 pack has no placement slot and refuses the run (hub/runs/engine/inputs.ts).
      ...(gold.placement === true || gold.unplaced !== undefined || gold.types === true ? { placement: { external: `knowledge:facets:${gold.product}:${gold.build}?kind=case&by=commands` } } : {}),
    } } }], runClaims, '看板完成。'),
    check(turns: LoggedTurn[]): Check[] {
      const checks: Check[] = [runStarted(area, turns)];
      const shown = shownIn(turns);
      // start_run gives the groups as items; the totals are a claim of the whole run.
      const [total] = statementsOf(shown, 'totals');
      // A view that contradicts itself fails the claim: its sums are then no totals.
      const reported: Row | null = total?.verdict === 'pass' ? total.data : null;
      const absent = total === undefined ? '没有读到合计' : `合计不成立：${String(total.code ?? total.reason)}`;

      checks.push({
        area,
        name: '合计：用例数与三项指标数值与独立依据一致',
        expected: `用例 ${totals.cases} 个；${METRICS.map(([label, key]) => `${label} ${totals[key]} 个`).join('；')}`,
        actual: reported === null ? absent : `用例 ${reported.cases} 个；${METRICS.map(([label, key]) => `${label} ${reported[key]} 个`).join('；')}`,
        ok: reported !== null && reported.cases === totals.cases && METRICS.every(([, key]) => reported[key] === totals[key]),
      });

      checks.push({
        area,
        name: '合计：各项指标百分比与计算值一致',
        expected: METRICS.map(([label, key]) => `${label}（${percentOf(totals[key], totals.cases)}）`).join('；'),
        actual: reported === null ? absent : METRICS.map(([label, key]) => `${label}（${shareOf(reported.ratios, key) ?? '没有给出'}）`).join('；'),
        ok: reported !== null && METRICS.every(([, key]) => shareOf(reported.ratios, key) === percentOf(totals[key], totals.cases)),
      });

      const groups = new Map((shown.started?.items ?? []).map((item) => [String(item.id), rowOf(item.fields)]));
      const expectedGroups = gold.groups ?? [];
      const expectedLabels = new Set(expectedGroups.map((g) => g.label));
      const extra = [...groups.keys()].filter((label) => !expectedLabels.has(label)).length;
      const missing = expectedGroups.filter((g) => !groups.has(g.label)).length;
      checks.push({ area, name: '分组集合与独立依据一致', expected: `${expectedGroups.length} 组`, actual: `${groups.size} 组；多 ${extra} 组；少 ${missing} 组`, ok: extra === 0 && missing === 0 });
      for (const [index, group] of expectedGroups.entries()) {
        const { counts, ratios, coverage } = groups.get(group.label) ?? {};
        let ok = rowOf(counts).cases === group.cases && METRICS.every(([, key]) => rowOf(counts)[key] === group[key] && shareOf(ratios, key) === percentOf(group[key], group.cases));
        if (gold.types && group.coverage) {
          const seen = rowOf(coverage);
          ok = ok && seen.untagged === group.coverage.untagged && seen.partial === false && JSON.stringify(stringsOf(seen.missing).sort()) === JSON.stringify([...group.coverage.missing].sort());
        }
        checks.push({ area, name: `#${index + 1} 分组指标一致`, expected: `${group.cases} 个；${group.missing}、${group.vague}、${group.negative}`, actual: ok ? '一致' : '缺组或计数、比例不一致', ok });
      }

      // Whenever placement is bound the Hub gives the unplaced count; without a gold number a missing count is a mismatch
      // (a Hub output never given is 不符), with one the numbers must agree.
      if (gold.placement === true || gold.unplaced !== undefined || gold.types === true) {
        const unplaced = rowOf(reported?.placement).unplaced;
        checks.push({ area, name: gold.unplaced === undefined ? 'Hub 写出未归位用例数' : '未归位用例数与独立依据一致', expected: gold.unplaced === undefined ? '合计给出未归位用例数' : `${gold.unplaced}`, actual: typeof unplaced === 'number' ? `${unplaced}` : '未读到', ok: typeof unplaced === 'number' && (gold.unplaced === undefined || unplaced === gold.unplaced) });
      }

      const limited = shown.words.includes(LIMIT);
      checks.push({
        area,
        name: '看板说明它只描述索引里的用例',
        expected: '说明里写明是已索引的用例，不是整套测试',
        actual: limited ? '有' : '没有',
        ok: limited,
      });
      checks.push(lengthBounded(area, turns));
      return checks;
    },
  };
}
