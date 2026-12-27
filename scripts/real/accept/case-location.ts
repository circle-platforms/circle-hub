import { join } from 'node:path';
import { writePrivateJson } from '../gold/builds.ts';
// Capability 3, case location, through the real client (architecture 6b):
// The model starts the production run for a document or a list of documents (at least 5, covering different lines and modules).
// The Hub's answers are compared with the gold file: version line, release train, module, build candidates,
// and associated story and defect numbers. If the gold includes manual spot-check results in the defect system (plmFound),
// they are listed at the end of the report as an informative section without affecting pass/fail checks.
import type { LoggedTurn, Scenario } from '../lib/accept.ts';
import { resultPieces, rowOf, rowsOf, shownIn, startThenRead, statementsOf, stringsOf, type Statement } from '../lib/answer.ts';
import type { Check, ReportSection } from '../lib/report.ts';
import { lengthBounded, runStarted } from './checks.ts';

export interface BuildCandidateGold {
  name: string;
  family: string;
  base: string;
  /** The page's “build on” time, ISO YYYY-MM-DDTHH:mm:ss; compared when present. */
  built?: string | null;
  released?: string | null;
}

export interface WrittenBuildGold {
  name: string;
  classification: 'known' | 'other_line' | 'unknown';
  line?: string;
  base?: string;
}

export interface BuildCandidatesGold {
  candidates: BuildCandidateGold[];
  written?: WrittenBuildGold[];
}

export interface DocumentLocationGold {
  document: string;
  product?: string;
  line: string;
  train?: string;
  module?: string;
  stories?: string[];
  bugs?: string[];
  unclassified?: string[];
  associatedIds?: string[];
  /** Record of whether associated IDs were verified in PLM (plm:bug / plm:story). */
  plmFound?: Record<string, boolean>;
  buildCandidates?: BuildCandidateGold[] | BuildCandidatesGold;
  writtenBuilds?: WrittenBuildGold[];
}

export interface LocationListGold {
  product?: string;
  documents: DocumentLocationGold[];
}

export type LocationGold = DocumentLocationGold | LocationListGold;

/** How many candidates are compared one by one; the names of all of them are compared as a set. */
const COMPARED = 12;

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorts gold candidates identically to Hub: built time descending, then by name; null/missing built time last. */
export function orderGoldCandidates(candidates: BuildCandidateGold[]): BuildCandidateGold[] {
  return [...candidates].sort((a, b) => {
    const aHas = typeof a.built === 'string' && a.built.length > 0;
    const bHas = typeof b.built === 'string' && b.built.length > 0;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const byTime = (b.built ?? '').localeCompare(a.built ?? '');
      if (byTime !== 0) return byTime;
    }
    return compareText(a.name, b.name);
  });
}

const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The release date of a build as the answer tells it, undefined where it does not. No field has it: the pack leaves the date out
 * of the data of its candidates, and a document with a finding is told by the finding alone.
 */
function releaseTold(words: string, name: string): string | undefined {
  const told = new RegExp(`(?<![\\w.-])${escaped(name)} ?[（(][^\\n]*?(?:not released|released on (\\d{4}-\\d{2}(?:-\\d{2})?))`).exec(words);
  return told === null ? undefined : told[1] ?? 'not released';
}
const minuteOf = (time: unknown): string | null => (typeof time === 'string' ? time.slice(0, 16) : null);

/** Builds manual spot-check report section from gold plmFound records. */
export function buildManualPlmSections(docs: DocumentLocationGold[], _isList: boolean): ReportSection[] {
  const found = docs.flatMap(d => Object.values(d.plmFound ?? {}));
  return found.length ? [{ title: '人工抽查（不是场景核对）', lines: [`找到 ${found.filter(v => v === true).length} 个，没找到 ${found.filter(v => v === false).length} 个`] }] : [];
}

function checkCandidateBuilds(
  area: string, claims: readonly Statement[], words: string, input: BuildCandidateGold[] | BuildCandidatesGold | undefined,
  writtenInput: WrittenBuildGold[] | undefined, prefix: string,
): { checks: Check[]; untold: number } {
  const checks: Check[] = [];
  let untold = 0;
  const add = (name: string, ok: boolean, expected = '一致', actual = ok ? '一致' : '不一致'): void => { checks.push({ area, name: prefix + name, expected, actual, ok }); };
  if (input === undefined) { add('构建候选：独立答案完整', false, '候选依据 1 份', '候选依据 0 份'); return { checks, untold }; }
  const gold = orderGoldCandidates(Array.isArray(input) ? input : input.candidates);
  const lists = claims.filter(({ data }) => data.kind === 'candidates');
  if (lists.length !== 1 || lists[0]!.verdict !== 'pass') { add('构建候选：文档自己的主张可用', false, '通过的候选主张 1 条', lists.length !== 1 ? `候选主张 ${lists.length} 条；下一步：读取本份文档的结果条目，仍缺则核对构建同步并重跑本份文档` : '主张判定为未知；下一步：按回执缺失事实补齐后重跑本份文档'); return { checks, untold }; }
  const reported = rowsOf(lists[0]!.data.candidates);
  add('构建候选：候选总数', reported.length === gold.length, `${gold.length} 个`, `${reported.length} 个`);
  add('构建候选：别名数', reported.filter(c => c.alias === true).length === gold.filter(c => c.name !== c.base).length);
  const missing = gold.filter(c => !reported.some(r => r.name === c.name)).length;
  const extra = reported.filter(r => !gold.some(c => c.name === r.name)).length;
  add('构建候选：候选构建名集合', !missing && !extra, `${gold.length} 个`, `缺 ${missing} 个，多 ${extra} 个`);
  gold.slice(0, COMPARED).forEach((candidate, j) => {
    const got = rowOf(reported[j]), label = `第 ${j + 1} 个候选：`, released = candidate.released?.slice(0, 10);
    add(label + '名称和顺序', got.name === candidate.name);
    add(label + '名称族', got.family === candidate.family);
    add(label + '基础构建', got.base === candidate.base && got.alias === (candidate.base !== candidate.name));
    add(label + '制作时间', minuteOf(got.built_at) === minuteOf(candidate.built));
    add(label + '发布状态', got.released === (released !== undefined));
    if (released === undefined) return;
    const told = releaseTold(words, candidate.name);
    if (told === undefined) untold += 1;
    else add(label + '发布日期', told === released);
  });
  const written = Array.isArray(input) ? writtenInput ?? [] : input.written ?? writtenInput ?? [];
  written.forEach((item, j) => {
    const claim = claims.find(({ data }) => data.kind === 'written_build' && data.name === item.name);
    // A name that is known, but not on the located line, carries its own line.
    const ok = item.classification === 'known' ? claim?.verdict === 'pass' && claim.data.line === undefined
      : item.classification === 'other_line' ? claim?.code === 'case-location.build_other_line' && (!item.line || claim.data.line === item.line)
      : claim?.code === 'case-location.build_not_listed';
    add(`第 ${j + 1} 个写出的构建名分类`, ok);
  });
  return { checks, untold };
}

export default function scenario(gold: LocationGold, detailsOut?: string): Scenario {
  const area = '用例定位';
  const countLines:string[]=[];
  const docs = 'documents' in gold ? gold.documents : [gold];
  const manualSections = buildManualPlmSections(docs, docs.length > 1);
  return {
    name: 'case-location', area, countLines,
    prompt: `请对敏捷平台上的测试脑图 ${docs.map(d => d.document).join('、')} 做用例定位。`,
    sections: manualSections.length ? manualSections : undefined,
    respond: turn => startThenRead(turn, [{ tool: 'mcp__hub__start_run', input: { pack: 'case-location', product: gold.product ?? 'famx', inputs: { documents: 'documents' in gold ? docs.map(d => ({ external: `agile:mindmap:${d.document}` })) : { external: `agile:mindmap:${docs[0].document}` } } } }], resultPieces, '定位完成。'),
    check(turns) {
      countLines.length=0;
      const shown = shownIn(turns);
      const locations = statementsOf(shown, 'location'), builds = statementsOf(shown, 'build_candidates');
      const checks: Check[] = [runStarted(area, turns)];
      const at = process.argv.indexOf('--out');
      const destination = detailsOut ?? (at >= 0 ? process.argv[at + 1] : undefined);
      const audits: Array<{ document: string; requirement: string; claims: Statement[]; next_action: string }> = [];
      const add = (name: string, ok: boolean, expected = '一致', actual = ok ? '一致' : '不一致'): void => { checks.push({ area, name, expected, actual, ok }); };
      if ('documents' in gold) {
        const counts = [docs.length, new Set(docs.map(d => d.line)).size, new Set(docs.map(d => d.module).filter(Boolean)).size];
        add('文档清单覆盖', counts[0] >= 5 && counts[1] >= 2 && counts[2] >= 2, '文档至少 5，版本线至少 2，模块至少 2', `文档 ${counts[0]}，版本线 ${counts[1]}，模块 ${counts[2]}`);
      }
      docs.forEach((doc, i) => {
        const prefix = `第 ${i + 1} 份文档：`;
        const located = locations.filter(({ item }) => item === doc.document), claim = located.length === 1 ? located[0] : undefined;
        const fact = claim?.verdict === 'pass', data = rowOf(claim?.data);
        add(prefix + '定位结论是事实', fact, '本份通过的主张 1 条', fact ? '通过的主张 1 条' : '通过的主张 0 条；下一步：重读本份 location 主张，按私有详情中的 Hub 原因核对产品名称和目录树输入，再单独重跑');
        audits.push({ document: doc.document, requirement: 'location', claims: located, next_action: fact ? '' : `Hub 原因：${claim?.text ?? '缺本份 location 主张'}；据此核对原件产品名称及目录树，重读完整主张或修正输入后重跑本份文档` });
        add(prefix + '定位数据可用', claim !== undefined, '本份数据 1 份', claim === undefined ? '本份数据 0 份；下一步：读取本份文档的结果条目；仍缺则重跑本份文档' : '本份数据 1 份');
        if (claim !== undefined) {
          // Without a line node in the folders the version is the line; only a consistent version level of the folders is an answer.
          add(prefix + '版本线与独立依据一致', (data.line ?? data.version) === doc.line && data.version_source === 'folders' && data.confidence === 'high');
          if (doc.train !== undefined) add(prefix + '发布火车与独立依据一致', data.train === doc.train);
          if (doc.module !== undefined) add(prefix + '模块与独立依据一致', data.module === doc.module);
          add(prefix + '产品线', String(data.product_line).toLowerCase() === (doc.product ?? gold.product ?? 'famx').toLowerCase());
        }
        const reported = { stories: new Set(stringsOf(data.requirements)), bugs: new Set(stringsOf(data.defects)), unclassified: new Set(stringsOf(data.unclassified)) };
        const reportedIds = new Set([...reported.stories, ...reported.bugs, ...reported.unclassified]);
        const stories = new Set(doc.stories ?? []), bugs = new Set(doc.bugs ?? []);
        const unclassified = new Set(doc.unclassified ?? (doc.associatedIds ?? []).filter(id => !stories.has(id) && !bugs.has(id)));
        const all = new Set(doc.associatedIds ?? [...stories, ...bugs, ...unclassified]);
        if (doc.associatedIds !== undefined || doc.stories !== undefined || doc.bugs !== undefined || doc.unclassified !== undefined) {
          const missing = [...all].filter(id => !reportedIds.has(id)).length, extra = [...reportedIds].filter(id => !all.has(id)).length;
          add(prefix + '关联编号集合与独立依据一致', !missing && !extra, `共 ${all.size} 个`, `共 ${reportedIds.size} 个，缺 ${missing} 个，多 ${extra} 个`);
          for (const [kind, expected, actual] of [['需求', stories, reported.stories], ['缺陷', bugs, reported.bugs], ['未分类编号', unclassified, reported.unclassified]] as const) {
            [...expected].sort().forEach((id, j) => add(`${prefix}第 ${j + 1} 个${kind}分类`, actual.has(id)));
          }
        }
        const candidateClaims=builds.filter(({ item }) => item === doc.document);
        const candidateUnknown=candidateClaims.some(({ verdict })=>verdict!=='pass'&&verdict!=='fail');
        add(prefix+'构建候选结论已确定',candidateClaims.length>0&&!candidateUnknown,'未知 0 项',candidateUnknown?'构建候选检查仍未知；下一步按私有回执缺失事实重读或补齐后重跑':candidateClaims.length?'确定结论':'缺少构建候选结论；下一步读取本份文档的结果条目，仍缺则重跑');
        if(candidateUnknown || !candidateClaims.length)countLines.push(`未完成核对 1 项；原因：构建候选${candidateUnknown?'仍未知':'缺结论'}；下一步按私有回执补齐事实后重读或重跑`);
        if(candidateUnknown)audits.push({document:doc.document,requirement:'build_candidates',claims:candidateClaims,next_action:'按本份回执的缺失事实重读或补齐，再重跑；未知不能作为通过'});
        const candidates = checkCandidateBuilds(area, candidateClaims, shown.words, doc.buildCandidates, doc.writtenBuilds, prefix);
        checks.push(...candidates.checks);
        if(candidates.untold)countLines.push(`未完成核对 ${candidates.untold} 项；原因：回答没有写候选构建的发布日期（文档有别的问题时只写问题）；下一步用同一版本线上没有问题的文档重跑`);
      });
      if (destination !== undefined) { try { writePrivateJson(join(destination, 'case-location-details.json'), audits); } catch { add('定位私有明细已保存', false, '新明细文件 1 份', '明细文件 0 份；下一步：改用 Git 外新 --out 目录后重跑，不覆盖旧证据'); } }
      const compared = builds.filter(({ item, verdict, data }) => verdict === 'pass' && data.kind === 'candidates' && docs.some(doc => doc.document === item)).flatMap(({ data }) => rowsOf(data.candidates).slice(0, COMPARED));
      for (const [name, ok] of [['FAMX 名称族', compared.some(c => c.family === 'FAMX')], ['FAMY 名称族', compared.some(c => c.family === 'FAMY')], ['别名', compared.some(c => c.alias === true)]] as const) add('候选覆盖：' + name, ok, '至少 1 个', ok ? '至少 1 个' : '0 个；下一步：选择前 12 项覆盖两个名称族和别名的版本线后重跑');
      checks.push(lengthBounded(area, turns));
      return checks;
    },
  };
}
