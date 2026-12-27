// Capability 5, the traceability matrix, through the real client: the Hub's matrix of one build is compared with the
// independent double-loop join in the gold file — every defect's listed cases are the same, a defect with no case is
// is unresolved until closed-scope evidence exists; no unknown is accepted as a passing check.
import { createHash } from 'node:crypto';
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import { openLayersOf, resultPieces, rowOf, rowsOf, shownIn, startThenRead, statementsOf, stringsOf } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { lengthBounded, runStarted } from './checks.ts';

export interface JoinCaseGold {
  /** The item id as the Hub writes it (document:node). */
  id: string;
  title: string;
}

export interface DefectGold {
  bug: string;
  /** fixed or known, as the release note says. */
  status: string;
  /** Defect system: plm, bugzilla, or unknown. */
  system?: string;
  systems?: string[];
  ids?: string[];
  /** Defect system status from PLM, or null when unknown. */
  defect_system_status?: string | null;
  /** Reason when defect system status is unknown. */
  defect_system_unknown_reason?: string | null;
  /** Whether the defect is closed according to closed-statuses table. */
  closed?: boolean;
  /** The cases the independent join found; empty when untraced. */
  cases: JoinCaseGold[];
}

export interface TraceGold {
  product: string;
  build: string;
  defects: DefectGold[];
  closed_defects?: number;
  closed_traced?: number;
  closed_untraced?: number;
  status_unknown?: number;
  status_unread?:number;
}

const closedText = (closed: unknown, traced: unknown, untraced: unknown): string => `已关闭缺陷 ${closed} 个：已追溯 ${traced} 个，未追溯 ${untraced} 个`;

export default function scenario(gold: TraceGold): Scenario {
  const area = '追溯矩阵';
  const pack = 'traceability';
  const countLines:string[]=[];

  return {
    countLines,
    name: 'traceability',
    area,
    prompt: `请对构建 ${gold.build} 出缺陷到用例的追溯矩阵。`,
    respond: (turn) =>
      startThenRead(
        turn,
        [
          {
            tool: 'mcp__hub__start_run',
            input: {
              pack,
              inputs: {
                defects: { external: `knowledge:index:${gold.product}:${gold.build}?kind=defect&key=bug&only=${[...new Set(gold.defects.flatMap(d=>d.ids ?? [d.bug]))].map(encodeURIComponent).join(',')}` },
                cases: { external: `knowledge:index:${gold.product}:${gold.build}?kind=case&key=defects&fields=document,node,title,system` },
              },
            },
          },
        ],
        resultPieces,
        '矩阵完成。',
      ),
    check(turns: LoggedTurn[]): Check[] {
      countLines.length=0;
      const pending=new Map<string,number>();
      const note=(reason:string,n=1)=>pending.set(reason,(pending.get(reason)??0)+n);
      const shown = shownIn(turns);
      const traced = statementsOf(shown, 'traced'), counted = statementsOf(shown, 'counts');
      // Counts that contradict the view fail their claim and are then no counts.
      const counts = rowOf(counted.find((claim) => claim.verdict === 'pass')?.data);
      const checks: Check[] = [runStarted(area, turns)];

      for (const [index, defect] of gold.defects.entries()) {
        const label = `#${index + 1} ${createHash('sha256').update(defect.bug).digest('hex').slice(0, 12)}`;
        const system=defect.system ?? (defect.systems?.length===1?defect.systems[0]:undefined);
        const found = traced.filter(({ data }) => data.bug === defect.bug && (system===undefined || system==='unknown' || stringsOf(data.systems).includes(system)));

        if (found.length === 0) {
          checks.push({
            area,
            name: defect.cases.length === 0 ? `${label} 没有用例的缺陷需确定核对` : `${label} 列出的用例与独立连接一致`,
            expected: defect.cases.length === 0 ? '范围和缺席观察支持的确定结论' : `${defect.cases.length} 个用例`,
            actual: '条目未出现',
            ok: false,
          });
          continue;
        }

        if (defect.cases.length === 0) {
          note('缺完整范围或缺席观察');
          const isUnknown = found.some((claim) => claim.verdict === 'inconc' && claim.data.case_count === 0);
          checks.push({
            area,
            name: `${label} 没有用例的缺陷需确定核对`,
            expected: '范围和缺席观察支持的确定结论',
            actual: isUnknown ? '追溯仍未知：缺完整范围或缺席观察；下一步请集成者补齐对应事实并重跑' : '未取得可核验的确定缺席结论；下一步补齐范围和缺席观察',
            ok: false,
          });
        } else {
          const listed = found.flatMap(({ data }) => rowsOf(data.cases)).map((entry) => `${entry.document}:${entry.case}`);
          const goldCaseIds = new Set(defect.cases.map((c) => c.id));
          const foreign = new Set(listed.filter((id) => !goldCaseIds.has(id))).size, absent = defect.cases.filter((c) => !listed.includes(c.id)).length;
          const open = found.find((claim) => claim.verdict !== 'pass');
          const problem = open !== undefined ? `追溯结论不成立：${String(open.code ?? open.reason)}`
            : listed.length !== defect.cases.length ? `用例数不一致（报告 ${listed.length} 个，独立依据 ${defect.cases.length} 个）`
            : foreign > 0 ? `不属于独立依据的用例 ${foreign} 个`
            : absent > 0 ? `没有列出独立依据里的用例 ${absent} 个` : null;

          checks.push({
            area,
            name: `${label} 列出的用例与独立连接一致`,
            expected: `${defect.cases.length} 个用例，逐个属于独立依据`,
            actual: problem ?? '一致',
            ok: problem === null,
          });
        }

        if (defect.defect_system_status !== undefined) {
          if(defect.defect_system_status===null&&system!=='bugzilla')note('缺陷系统状态仍未取得');
          const knownUnread=system==='bugzilla';
          const hasStatus = found.every(({ data }) => knownUnread
            ? rowOf(data.defect_system_unread).system === system && rowOf(data.defect_system_unread).reason === 'system_not_connected'
            : data.defect_system_status === defect.defect_system_status);
          checks.push({
            area,
            name: `${label} 缺陷系统状态与独立依据一致`,
            expected: '状态一致',
            actual: knownUnread&&hasStatus?'系统未接入事实一致':defect.defect_system_status===null?'状态仍未知；下一步按原回执补读缺陷系统事实后重跑':hasStatus?'状态一致':'状态不一致或未出现',
            ok: hasStatus && (knownUnread || defect.defect_system_status!==null),
          });
        }
      }

      // A status that was never read is not 0. When the gold carries no closed status AT ALL (no aggregate, no
      // per-defect status — a trace.ts run without --plm), the check fails loudly and names the rerun instead of
      // comparing the Hub's counts with an invented 0 (item 5).
      const anyClosedStatus = gold.closed_defects !== undefined || gold.defects.some((d) => d.closed !== undefined);
      if (!anyClosedStatus) {
        checks.push({
          area,
          name: '已关闭缺陷统计与独立依据一致',
          expected: '标准答案写出已关闭统计',
          actual: '标准答案没有已关闭状态：重跑 trace.ts，加 --plm --closed-statuses',
          ok: false,
        });
      } else {
        const closedRows = gold.defects.filter((d) => d.closed === true);
        const closedDefects = gold.closed_defects ?? closedRows.length;
        const expectedCounts = closedText(closedDefects, gold.closed_traced ?? closedRows.filter((d) => d.cases.length > 0).length, gold.closed_untraced ?? closedRows.filter((d) => d.cases.length === 0).length);
        const reportedCounts = closedText(counts.closed_defects, counts.closed_traced, counts.closed_untraced);
        checks.push({
          area,
          name: '已关闭缺陷统计与独立依据一致',
          expected: expectedCounts,
          actual: counts.closed_defects === undefined ? '没有读到统计' : reportedCounts,
          ok: reportedCounts === expectedCounts,
        });
      }

      if (gold.status_unknown !== undefined) {
        const expectedUnknown = `缺陷系统状态未知 ${gold.status_unknown} 个（不算已关闭也不算未关闭）`;
        const hasUnknownCounts = counts.status_unknown === gold.status_unknown;
        checks.push({
          area,
          name: '缺陷系统状态未知统计与独立依据一致',
          expected: expectedUnknown,
          actual: gold.status_unknown!>0?'仍有状态未知的检查；下一步补齐缺陷系统事实后重跑':hasUnknownCounts?expectedUnknown:'统计不一致或未出现',
          ok: hasUnknownCounts && gold.status_unknown===0,
        });
      }

      const positive = gold.defects.filter((d) => d.closed === true && d.cases.length > 0).length;
      // Without closed statuses the missing fact is which defects are closed and the next action is re-reading PLM;
      // only a gold that DID read statuses and found nothing points at other builds.
      const hasClosedStatus = gold.defects.some((d) => d.closed !== undefined) || gold.closed_defects !== undefined;
      checks.push({ area, name: '已关闭且已追溯的缺陷至少 1 个', expected: '至少 1 个', actual: positive > 0 ? `${positive} 个` : hasClosedStatus ? '0 个，正例没核到；导出其他构建并执行 trace-scan' : '未读：标准答案没有已关闭状态；重跑 trace.ts，加 --plm --closed-statuses', ok: positive > 0 });
      if (traced.length === 0 && counted.length === 0) checks.push({area,name:'结构化判定可用',expected:'运行结果里有每个缺陷的 verdict、reason 和 data',actual:'没有读到运行结果里的结论；下一步核对结果引用是否读到、回答是否完整，再重跑',ok:false});
      // Only the reason and the kind of the next step: the missing fact names the defect.
      const open=openLayersOf(shown),kinds=new Map<string,number>();
      for(const layer of open){const kind=`原因：${layer.reason}；下一步动作：${rowOf(layer.exit).action}`;kinds.set(kind,(kinds.get(kind)??0)+1);}
      if(open.length)checks.push({area,name:'检查不能以未知结束',expected:'未知 0 项',actual:`未知 ${open.length} 项；${[...kinds].map(([kind,count])=>`${kind}（${count} 项）`).join('；')}`,ok:false});
      if(open.length)note('回执仍含未知主张或状态',open.length);
      for(const [reason,count] of pending)countLines.push(`未完成核对 ${count} 项；原因：${reason}；下一步：由集成者按私有原回执补齐对应事实后重读或重跑`);
      checks.push(lengthBounded(area, turns));
      return checks;
    },
  };
}
