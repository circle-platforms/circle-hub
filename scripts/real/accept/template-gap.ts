// Capability 2, the template gap check, through the real client: one document, the Hub's count of cases compared with the
// independent count in the gold file, and the report that names the missing categories.
// Gold: { document, cases, product?, build?, case_index? }. A build or case_index:true enables the document-scoped
// command index and requires nonblank product and build. case_index:false does not disable an index implied by build.
// Legacy gold without either trigger checks document categories only; it makes no command-coverage claim.
import { resultTexts, type LoggedTurn, type Scenario } from '../lib/accept.ts';
import { rowOf, rowsOf, shownIn, stringsOf, type Row } from '../lib/answer.ts';
import type { Check } from '../lib/report.ts';
import { runStarted } from './checks.ts';

export interface GapGold {
  document: string;
  /** Number of case nodes counted independently of the Hub. */
  cases: number;
  product?: string;
  build?: string;
  case_index?: boolean;
}

/** The lists of the command coverage that name what is still open: while one of them has an entry, a gap is only a possible one. */
const OPEN = ['unmatched', 'missing_identities', 'unknown_commands', 'unclassified'] as const;
/** The commands counted for a document, or null while the index did not hold it whole or left something of it open. */
function countedCommands(document: unknown, coverage: Row): Row[] | null {
  const whole = coverage.bound === true && coverage.documentIndexed === true && coverage.uploaded === false && coverage.rule_mismatch === false
    && coverage.truncated === false && coverage.skippedSources === 0 && !stringsOf(coverage.cutKeys).includes(String(document));
  return whole && OPEN.every((key) => stringsOf(coverage[key]).length === 0) && Array.isArray(coverage.commands) ? rowsOf(coverage.commands) : null;
}

export default function scenario(gold: GapGold): Scenario {
  const area = '模板缺口检查';
  const pack = 'template-gap';
  const bindIndex = gold.build !== undefined || gold.case_index === true;
  if (bindIndex) {
    const missing = (['product', 'build'] as const).filter(key => typeof gold[key] !== 'string' || gold[key]!.trim() === '');
    if (missing.length) throw new TypeError(`按命令核对缺少 ${missing.join('、')}；下一步：在金标准补齐 product 和 build 后重跑`);
  }
  return {
    name: 'template-gap',
    area,
    prompt: `请按团队模板检查敏捷平台上的测试脑图 ${gold.document} 缺哪些类别。`,
    respond: (turn) =>
      turn.index === 0
        ? [{ tool: 'mcp__hub__start_run', input: { pack, ...(gold.product ? { product: gold.product } : {}), ...(bindIndex ? { build: gold.build } : {}), inputs: {
          documents: { external: `agile:mindmap:${gold.document}` },
          ...(bindIndex ? { case_index: { external: `knowledge:index:${gold.product}:${gold.build}?kind=case&key=document&only=${encodeURIComponent(gold.document)}&fields=document,node,commands,title,path_labels` } } : {}),
        } } }]
        : [{ text: '检查完成。' }],
    check(turns: LoggedTurn[]): Check[] {
      const items = shownIn(turns).started?.items ?? [];
      const fields = rowOf(items.length === 1 ? items[0]!.fields : undefined);
      const missing = stringsOf(fields.missing).length;
      const commands = countedCommands(fields.document, rowOf(fields.command_coverage));
      return [
        runStarted(area, turns),
        { area, name: '用例数与独立的数法一致', expected: `用例 ${gold.cases} 个`, actual: fields.caseCount === undefined ? '没有读到用例数' : `用例 ${fields.caseCount} 个`, ok: fields.caseCount === gold.cases },
        { area, name: '给出缺的类别，不是只给一个数', expected: '条目列出缺的类别编号', actual: `列出 ${missing} 个`, ok: missing > 0 },
        ...(bindIndex ? [{ area, name: '按命令覆盖已计算', expected: '条目给出每个命令缺的类别，没有待补证的部分', actual: commands === null ? '没有确定的按命令覆盖' : `${commands.length} 个命令，${commands.filter((command) => stringsOf(command.missing).length > 0).length} 个缺类别`, ok: commands !== null }] : []),
        { area, name: '回答没有超过客户端能转交的长度', expected: '每个工具结果不超过 30000 个字符', actual: `最长 ${Math.max(0, ...resultTexts(turns).map((t) => t.length))} 个字符`, ok: resultTexts(turns).every((t) => t.length <= 30_000) },
      ];
    },
  };
}
