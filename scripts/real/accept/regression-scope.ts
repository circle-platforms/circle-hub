// Capability 4a, the regression scope, through the real client: the Hub's scope of a build pair is compared with the
// independent command diff in the gold file (added+modified paths are the changed paths; removed paths are not in the
// scope), and every case of the scope sits on a changed path while a case off them is out.
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import { rowOf, rowsOf, shownIn, startThenRead, type Row, type Shown, type Started } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { lengthBounded, pathSetMatches, runStarted } from './checks.ts';
import { labelOf, type ChangeKind } from '../../../contracts/generated/vocabulary.ts';

export interface ScopeCaseGold {
  /** The item id as the Hub writes it (document:node). */
  id: string;
  path: string;
}

export interface ScopeGold {
  /** Required totals.unplaced from independent case-commands gold for the later build. */
  caseCommandsUnplaced: number;
  product: string;
  earlier: string;
  later: string;
  /** added+modified of gold/command-diff.ts: the paths a case on them is in scope for. */
  changed: string[];
  /** removed paths of gold/command-diff.ts (not part of the scope). */
  removed: string[];
  /** The gold's change kind per path (added/modified/removed): the Hub's answer states each one. */
  kinds?: Array<{ path: string; kind: ChangeKind }>;
  /** The cases the gold expects in the scope, each on a changed path. */
  inScope: ScopeCaseGold[];
  /** Item ids the gold expects outside the scope (cases off every changed path). */
  outOfScope: string[];
}

/**
 * What the projection froze for the whole run: the changed paths, to which the reasons of an item point by index, and the
 * count of the bound facet view. start_run gives only the items, and the view itself has a row for every command.
 */
export const noteReference = ({ record }: Started): string[] => (record === null ? [] : [`${record}#/groups/0`]);
export const noteOf = ({ started, records }: Shown): Row => rowOf(started === null ? undefined : records.get(noteReference(started)[0] ?? ''));
/** The changed paths an item is there for. */
export const reasonsOf = (item: Row | undefined, note: Row): Row[] => rowsOf(rowOf(item?.fields).reasons).map((reason) => rowsOf(note.details)[Number(reason.detail)]).filter((row) => row !== undefined);

/** `skipped` counts the sources that are not in the index of the counted build: with one left out, or a case whose command is not known, the count proves nothing. */
export function unplacedCheck(area: string, expected: number, note: Row, skipped: unknown): Check {
  const actual = skipped === 0 && note.unknown_entries === undefined && typeof note.unplaced === 'number' ? note.unplaced : null;
  return { area, name: '分面未归位数与独立抽取相符', expected: String(expected), actual: actual === null ? '输入不全' : String(actual), ok: actual === expected };
}

export default function scenario(gold: ScopeGold): Scenario {
  validateScopeGold(gold, 'regression-scope');
  const area = '回归范围';
  const pack = 'regression-scope';
  return {
    name: 'regression-scope',
    area,
    prompt: `请对比 ${gold.earlier} 和 ${gold.later} 两个构建，给出回归范围。`,
    respond: (turn) => startThenRead(turn, [{ tool: 'mcp__hub__start_run', input: { pack, inputs: { impact: { external: `knowledge:impact:${gold.product}:${gold.earlier}..${gold.later}?changed=definition&attached=case&attached_fields=document,node,title,priority,negative&catalog=commands@1` }, facets: { external: `knowledge:facets:${gold.product}:${gold.later}?kind=case&by=commands` } } } }], noteReference, '对比完成。'),
    check(turns: LoggedTurn[]): Check[] {
      const shown = shownIn(turns), { started } = shown, note = noteOf(shown);
      const items = new Map((started?.items ?? []).map((item) => [String(item.id), item]));
      const changedChecks = pathSetMatches(area, '变更路径（范围里的原因路径加未覆盖的路径）', gold.changed, rowsOf(note.considered).map((row) => String(row.path)));
      const caseChecks = gold.inScope.map((c) => {
        const paths = reasonsOf(items.get(c.id), note).map((row) => String(row.path));
        return {
          area,
          name: `范围里的用例 ${c.id} 放在变更路径上`,
          expected: `条目 ${c.id} 的路径 ${c.path}`,
          actual: items.has(c.id) ? `原因路径：${paths.join('、') || '没有读到'}` : '没有这个条目',
          ok: paths.includes(c.path),
        };
      });
      const outChecks = gold.outOfScope.map((id) => ({
        area,
        name: `不在变更路径上的用例 ${id} 不在范围里`,
        expected: `回答里没有条目 ${id}`,
        actual: started === null ? '没有读到条目' : items.has(id) ? '出现了' : '没有出现',
        ok: started !== null && !items.has(id),
      }));
      // The details list every changed path, the removed ones that are outside the scope included.
      const kindChecks = (gold.kinds ?? []).map((k) => {
        const label = labelOf('change_kind', k.kind), row = rowsOf(note.details).find((detail) => detail.path === k.path);
        return {
          area,
          name: `路径 ${k.path} 的变更种类是 ${label}`,
          expected: `回答里 ${k.path} 标为 ${label}`,
          actual: row === undefined ? '没有这条路径' : row.change === k.kind ? label : String(row.change),
          ok: row?.change === k.kind,
        };
      });
      return [unplacedCheck(area, gold.caseCommandsUnplaced, note, note.skipped_to), runStarted(area, turns), ...changedChecks, ...kindChecks, ...caseChecks, ...outChecks, lengthBounded(area, turns)];
    },
  };
}

export class ScopeGoldError extends Error {readonly reason:'live_replay'|'gold_count';constructor(reason:'live_replay'|'gold_count',message:string){super(message);this.name='ScopeGoldError';this.reason=reason;}}
export function validateScopeGold(gold:{caseCommandsUnplaced:number},_pack:string):void {
 if(!gold||!Number.isSafeInteger(gold.caseCommandsUnplaced)||gold.caseCommandsUnplaced<0)throw new ScopeGoldError('gold_count','caseCommandsUnplaced 必须是非负整数；从独立抽取 totals.unplaced 复制后再启动');
 if(Object.hasOwn(gold,'unplaced')||Object.hasOwn(gold,'unplacedRun'))throw new ScopeGoldError('live_replay','实时场景不能核对预先导出的运行披露；移除 unplaced 和 unplacedRun，场景只读取本次运行自己的记录');
}
