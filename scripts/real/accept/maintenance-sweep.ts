// Capability 4b, the maintenance sweep, through the real client: the Hub's sweep of a build pair is compared with the
// independent command diff in the gold file — every case marked command-removed sits on a removed path, every case
// marked command-changed sits on a modified path, and the changed ones show a field difference.
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import { rowsOf, shownIn, startThenRead } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { noteOf, noteReference, reasonsOf, unplacedCheck, validateScopeGold } from './regression-scope.ts';
import { lengthBounded, runStarted } from './checks.ts';
import { labelOf } from '../../../contracts/generated/vocabulary.ts';

export interface SweepCaseGold {
  id: string;
  path: string;
  removed: boolean;
}

export interface SweepGold {
  /** Required totals.unplaced from independent case-commands gold for the earlier build. */
  caseCommandsUnplaced: number;
  product: string;
  earlier: string;
  later: string;
  /** The cases the gold expects: removed ones on removed paths, changed ones on modified paths. */
  cases: SweepCaseGold[];
}

export default function scenario(gold: SweepGold): Scenario {
  validateScopeGold(gold, 'maintenance-sweep');
  const area = '维护巡检';
  const pack = 'maintenance-sweep';
  return {
    name: 'maintenance-sweep',
    area,
    prompt: `请对比 ${gold.earlier} 和 ${gold.later} 两个构建，找出需要维护的用例。`,
    respond: (turn) => startThenRead(turn, [{ tool: 'mcp__hub__start_run', input: { pack, inputs: { impact: { external: `knowledge:impact:${gold.product}:${gold.earlier}..${gold.later}?changed=definition&attached=case&attached_fields=document,node,title&catalog=commands@1` }, facets: { external: `knowledge:facets:${gold.product}:${gold.earlier}?kind=case&by=commands` } } } }], noteReference, '巡检完成。'),
    check(turns: LoggedTurn[]): Check[] {
      const shown = shownIn(turns), note = noteOf(shown);
      const items = new Map((shown.started?.items ?? []).map((item) => [String(item.id), item]));
      const checks: Check[] = [unplacedCheck(area, gold.caseCommandsUnplaced, note, note.skipped_from), runStarted(area, turns)];
      for (const c of gold.cases) {
        const reasons = reasonsOf(items.get(c.id), note), reason = reasons.find((row) => row.path === c.path);
        const actual = !items.has(c.id) ? '没有这个条目' : `原因路径：${reasons.map((row) => `${row.path} ${row.change}`).join('、') || '没有读到'}`;
        if (c.removed) {
          const removed = `已${labelOf('change_kind', 'removed')}`, ok = reason?.change === 'removed';
          checks.push({
            area,
            name: `命令${removed}的用例 ${c.id} 放在 ${labelOf('change_kind', 'removed')} 路径上`,
            expected: `${c.id} 的原因路径 ${c.path}，标记为${removed}`,
            actual: ok ? '一致' : actual,
            ok,
          });
        } else {
          // A field difference is a named field with its old and new value, not merely the mark that the command changed.
          const ok = reason?.change === 'modified' && rowsOf(reason.fields).length > 0;
          checks.push({
            area,
            name: `命令已改的用例 ${c.id} 放在 modified 路径上且有字段差异`,
            expected: `${c.id} 的原因路径 ${c.path}，有字段差异`,
            actual: ok ? '一致' : reason?.change === 'modified' ? '这条路径没有字段差异' : actual,
            ok,
          });
        }
      }
      checks.push(lengthBounded(area, turns));
      return checks;
    },
  };
}
