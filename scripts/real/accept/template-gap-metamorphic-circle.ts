// Scripted-client metamorphic scenario for the template gap check (task gold-template-gap step 3). Three phases:
// (1) every document's a and b copies; (2) the c copies (one per outermost case); (3) the d, e and f copies built
// from phase (2)'s answers, written into the work directory and uploaded there. Every reply carries at most `batch`
// hub_upload_file calls, one hub_start_run per batch of documents. Answers are matched without trusting order:
// refused upload or start, or an item that does not judge every category, is recorded as unknown with its fixed reason
// and never counts as agreement. A request after the start with no tool results (Circle compacting the
// conversation) gets one line of text; nothing restarts or advances, and the compaction check fails.
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Turn } from '../scripted-model.ts';
import { type Scenario } from '../lib/accept.ts';
import { NO_FIELDS, partsOf, rowOf, rowsOf, shownIn, stringsOf, type Row } from '../lib/answer.ts';
import type { Check, ReportSection } from '../lib/report.ts';
import { caseCountOf, typeNamesInCase, expectedMissing, outerCaseKeysOf as outerCaseIdsOf, planCopies, premiseOf, type MindTree, type TemplateCategory, type SkipReason } from '../gold/gap-metamorphic.ts';
import { readCategories } from '../gold/gap-metamorphic.ts';

const skipActions: Record<SkipReason['reason'],string> = {
  '前提不成立':'下一步换用保持用例边界且满足该变换前提的文档或类别后重新生成副本',
  'X 在每个最外层用例上都有':'下一步换用该类别满足删除变换前提的文档',
  '没有单用例副本显示 X':'下一步换用该类别满足供体变换前提的文档',
  '单用例副本答案未知':'下一步重读或重跑第 2 段缺答案的单用例副本，补齐后重跑第 3 段',
};

export interface GapCircleGold {
  documents: Array<{ file: string }>;
  maxCases: number;
  batch: number;
}

/** What the item of a document says; `counts` is the same for two documents with the same cases in another order. */
export interface Counted { caseCount: number; missing: Set<string>; counts: string }
/** Null while an item does not judge every category: a case without a class, or a map that was not read whole, leaves them open. */
export function countedOf(item: Row | undefined, categories: readonly TemplateCategory[]): Counted | null {
  const { caseCount, categories: rows, missing: absent, classification_status, scope_complete, untagged, marked_only } = rowOf(item?.fields);
  const judged = rowsOf(rows), missing = new Set(stringsOf(absent));
  const whole = classification_status === 'classified' && scope_complete === true && judged.length === categories.length
    && categories.every(({ id }) => judged.some((row) => row.id === id && row.present === !missing.has(id))) && [...missing].every((id) => categories.some((category) => category.id === id));
  return whole && typeof caseCount === 'number' && Number.isSafeInteger(caseCount) ? { caseCount, missing, counts: JSON.stringify([caseCount, untagged, marked_only, judged.map(({ id, count }) => [id, count])]) } : null;
}

export const sha256Of = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
export const uploadIdOf = (sha: string): string => `upload-${sha.slice(0, 12)}`;
export const srcOf = (result: string): string | null => {
  const answer = partsOf(result).fields;
  return answer?.call_result === 'ok' && answer.acceptance === 'accepted' && typeof answer.reference === 'string' && /^src:[0-9a-f]{64}$/.test(answer.reference) && answer.reference === `src:${answer.sha256}` ? answer.reference : null;
};

// ---------------------------------------------------------------- the scenario

interface Pending {
  key: string;
  name: string;
  tree: MindTree;
  kind: 'a' | 'b' | 'c' | 'd' | 'e' | 'f';
  category?: string;
  /** The outermost cases it contains (document index and original case id): the premise and the expectation. */
  contains: ReadonlyArray<{ document: number; caseId: string }>;
  /** The premise by the independent rule: the copy's case count equals the contained single-case count sum. */
  premise: { ok: boolean; actual: number; expected: number };
  /** Set when the premise already fails structurally (deviation 5): never scored, counted apart. */
  premiseBroken?: boolean;
}

export default function scenario(gold: GapCircleGold): Scenario {
  const area = '模板缺口检查';
  const refused = (message: string, action: string): Scenario => ({ name: 'template-gap-metamorphic', area, prompt: '输入前提未满足，不执行工具调用', respond: () => [{ text: `输入前提不符：${message}；下一步：${action}` }], check: () => [{ area, name: '输入前提', ok: false, expected: action, actual: message }], sections: [{ title: '没做的副本（按原因）', lines: [`输入前提不符：${message}；下一步：${action}`] }] });
  if (!gold || typeof gold !== 'object' || !Array.isArray(gold.documents) || gold.documents.length < 2) return refused('documents 至少要两份文档', '提供 documents 数组，至少两份可读的原始脑图 JSON');
  if (!Number.isSafeInteger(gold.batch) || gold.batch < 1) return refused('batch 必须为至少 1 的整数', '提供正整数 batch');
  if (!Number.isSafeInteger(gold.maxCases) || gold.maxCases < 1) return refused('maxCases 必须为至少 1 的整数', '提供正整数 maxCases');
  const trees: MindTree[] = []; const outerIds: string[][] = [];
  for (const [document, entry] of gold.documents.entries()) {
    if (!entry || typeof entry.file !== 'string' || !entry.file) return refused(`documents 第 ${document + 1} 份缺少 file`, '提供该份原始脑图 JSON 文件');
    let tree: MindTree; let keys: string[];
    try { tree = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(entry.file))) as MindTree; keys = outerCaseIdsOf(tree); }
    catch { return refused(`documents 第 ${document + 1} 份没有可读的合法脑图结构`, '补充该份可读的原始脑图 JSON'); }
    if (!keys.length) return refused(`第 ${document + 1} 份文档没有最外层用例`, '选择至少有一个最外层用例的脑图');
    if (keys.length > gold.maxCases) return refused(`第 ${document + 1} 份的用例 ${keys.length} 个超过 maxCases ${gold.maxCases}`, '提高 maxCases 或选择较小的文档');
    trees.push(tree); outerIds.push(keys);
  }
  const categories = readCategories(JSON.parse(readFileSync(join(import.meta.dirname, '../../../packs/workflow/template-gap/tables/template-v3.json'), 'utf8')));

  let workdir = '';
  let phase = 1;
  let queue: Pending[] = [];
  let queuedRuns: Array<Array<{ key: string; sha: string }>> = [];
  let openRun: Array<{ key: string; sha: string }> | null = null;
  let uploadsOfPhase = [0, 0, 0];
  let runsOfPhase = [0, 0, 0];
  const attempted = new Map<string, Pending>();
  const notDoneChecks = new Set<string>();
  const uploaded = new Map<string, string>(); // copy key -> sha
  const uploadVerdicts = new Map<string, boolean>();
  const answerOf = new Map<string, Counted>();
  const unknown = new Map<string, string>(); // copy key -> fixed reason
  let compacted = false;

  const plans = trees.map((tree, d) => planCopies(tree, `doc${d + 1}`, { categories, singleMisses: new Map() }));
  const singleCounts = plans.map((plan, document) => new Map(outerIds[document]!.map((key, at) => [key, caseCountOf(plan.c[at]!)])));
  const copyPremise = (tree: MindTree, contains: ReadonlyArray<{ document: number; caseId: string }>) => {
    const actual = caseCountOf(tree); const expected = contains.reduce((sum, item) => sum + singleCounts[item.document]!.get(item.caseId)!, 0);
    return { actual, expected, ok: actual === expected };
  };
  const queuePhase = (which: 1 | 2): void => {
    const list: Pending[] = [];
    for (const [d, plan] of plans.entries()) {
      if (which === 1) {
        list.push({ key: `a-${d}`, name: `d${d}-a.json`, tree: plan.a, kind: 'a', contains: outerIds[d]!.map((caseId) => ({ document: d, caseId })), premise: premiseOf(plan.a, outerIds[d]!, singleCounts[d]) });
        list.push({ key: `b-${d}`, name: `d${d}-b.json`, tree: plan.b, kind: 'b', contains: outerIds[d]!.map((caseId) => ({ document: d, caseId })), premise: premiseOf(plan.b, outerIds[d]!, singleCounts[d]) });
      } else {
        const original = answerOf.get(`a-${d}`);
        if (!original || unknown.has(`a-${d}`) || original.caseCount !== caseCountOf(trees[d]!)) { unknown.set(`phase2-${d}`, `第 ${d + 1} 份原件用例数未与独立计数核对一致；没有运行单用例副本；下一步重读原件条目并核对独立计数，仍不一致交集成者修正后重跑第2段`); continue; }
        for (const [i, id] of outerIds[d]!.entries()) {
          list.push({ key: `c-${d}-${i}`, name: `d${d}-c${i}.json`, tree: plan.c[i]!, kind: 'c', contains: [{ document: d, caseId: id }], premise: premiseOf(plan.c[i]!, [id], singleCounts[d]) });
        }
      }
    }
    queue = list;
  };
  queuePhase(1);

  let copyOrdinal = 0;
  const writeCopy = (p: Pending): string => {
    p.name = `${String(++copyOrdinal).padStart(5, '0')}.json`;
    const bytes = `${JSON.stringify(p.tree)}\n`;
    writeFileSync(join(workdir, p.name), bytes); attempted.set(p.key, p);
    return sha256Of(bytes);
  };

  const singleMissesOf = (d: number): Map<string, ReadonlySet<string>> => {
    const out = new Map<string, ReadonlySet<string>>();
    for (const [i, id] of outerIds[d]!.entries()) {
      const answer = answerOf.get(`c-${d}-${i}`);
      if (answer !== undefined && !unknown.has(`c-${d}-${i}`) && answer.caseCount === singleCounts[d]!.get(id)) out.set(id, answer.missing);
    }
    return out;
  };

  const requiredTypes = (document: number, key: string): ReadonlySet<string> => typeNamesInCase(trees[document]!, key, categories);

  const queuePhaseThree = (): void => {
    const list: Pending[] = [];
    for (const [d, tree] of trees.entries()) {
      const misses = singleMissesOf(d);
      const other = trees.length > 1 ? { tree: trees[(d + 1) % trees.length]!, singleMisses: singleMissesOf((d + 1) % trees.length) } : undefined;
      const plan = planCopies(tree, `doc${d + 1}`, { categories, singleMisses: misses, ...(other === undefined ? {} : { other }) });
      for (const entry of plan.d) {
        if ('skipped' in entry) {
          unknown.set(`d-${d}-${entry.category}`, entry.skipped.reason + '；' + skipActions[entry.skipped.reason]);
          continue;
        }
        const owners = outerIds[d]!.filter((id) => misses.has(id) && !misses.get(id)!.has(entry.category));
        const kept = owners.length === outerIds[d]!.length ? [] : outerIds[d]!.filter((id) => misses.has(id) && misses.get(id)!.has(entry.category));
        const contains = [...kept.map((caseId) => ({ document: d, caseId })), ...outerIds[d]!.filter((id) => !misses.has(id)).map((caseId) => ({ document: d, caseId }))];
        const dCopy: Pending = { key: `d-${d}-${entry.category}`, name: `d${d}-x-${entry.category}.json`, tree: entry.copy, kind: 'd', category: entry.category, contains, premise: copyPremise(entry.copy, contains) };
        dCopy.premise = copyPremise(entry.copy, contains);
        dCopy.premiseBroken = !dCopy.premise.ok;
        if (dCopy.premiseBroken) unknown.set(dCopy.key, '前提不成立；下一步换用保持用例边界的文档或类别后重新生成副本'); else list.push(dCopy);
        if (entry.restored !== undefined) {
          const eContains = [...contains, { document: d, caseId: owners[0]! }];
          const eCopy: Pending = { key: `e-${d}-${entry.category}`, name: `d${d}-r-${entry.category}.json`, tree: entry.restored, kind: 'e', category: entry.category, contains: eContains, premise: copyPremise(entry.restored, eContains) };
          eCopy.premiseBroken = !eCopy.premise.ok;
          if (eCopy.premiseBroken) unknown.set(eCopy.key, '前提不成立；下一步换用保持用例边界的文档或类别后重新生成副本'); else list.push(eCopy);
        }
      }
      for (const entry of plan.f) {
        if ('skipped' in entry) {
          unknown.set(`f-${d}-${entry.category}`, entry.skipped.reason + '；' + skipActions[entry.skipped.reason]);
          continue;
        }
        const bDoc = (d + 1) % trees.length;
        const bCase = outerCaseIdsOf(trees[bDoc]!).find((id) => singleMissesOf(bDoc).has(id) && !singleMissesOf(bDoc).get(id)!.has(entry.category));
        const contains = [...outerIds[d]!.filter((id) => misses.has(id)).map((caseId) => ({ document: d, caseId })), ...(bDoc !== d && bCase !== undefined ? [{ document: bDoc, caseId: bCase }] : [])];
        const fCopy: Pending = { key: `f-${d}-${entry.category}`, name: `d${d}-j-${entry.category}.json`, tree: entry.copy, kind: 'f', category: entry.category, contains, premise: copyPremise(entry.copy, contains) };
        fCopy.premiseBroken = !fCopy.premise.ok;
        if (fCopy.premiseBroken) unknown.set(fCopy.key, '前提不成立；下一步换用保持用例边界的文档或类别后重新生成副本'); else list.push(fCopy);
      }
    }
    queue = list;
  };

  const respond = (turn: Turn): Array<{ tool: string; input: Record<string, unknown> } | { text: string }> => {
    if (turn.toolResults.length === 0 && turn.index > 0) {
      compacted = true;
      return [{ text: '继续。' }];
    }
    // Absorb the results of the calls this driver made last (same order).
    if (openRun !== null) {
      const { answers, started } = shownIn([turn]), answer = answers[0] ?? null;
      if (turn.toolResults.some((r) => r.isError) || answer?.call_result === 'error') {
        const code = rowsOf(answer?.errors).map(error => error.code).find(code => typeof code === 'string' && Object.hasOwn(PROTOCOL_CODES, code));
        for (const { key } of openRun) unknown.set(key, `开始运行被拒${code ? `（${code}）` : ''}；下一步核对开始运行应答的错误码和运行回执，修正输入后重跑该批`);
      } else {
        const items = new Map((started?.items ?? []).map(item => [String(item.id), item]));
        for (const { key, sha } of openRun) {
          const counted = countedOf(items.get(uploadIdOf(sha)), categories);
          if (answer === null) unknown.set(key, NO_FIELDS);
          else if (items.size !== openRun.length || !items.has(uploadIdOf(sha))) unknown.set(key, '条目数与这一批的份数不符；下一步用 get_nodes 重读该运行记录的 items，核对完整条目后缩小 batch 重跑');
          else if (counted === null) unknown.set(key, '条目没有给出用例数和全部类别的判断；下一步重读该条目的 fields，核对 caseCount、categories 和 missing');
          else answerOf.set(key, counted);
        }
      }
      openRun = null;
    } else {
      const pending = new Map(lastUploaded.map(copy => [`src:${uploaded.get(copy.key)}`, copy]));
      for (const result of turn.toolResults) {
        const src = srcOf(result.text); const copy = src === null ? undefined : pending.get(src);
        if (!copy || result.isError) continue;
        uploadVerdicts.set(copy.key, true); pending.delete(src!);
      }
      for (const copy of lastUploaded) {
        if (uploadVerdicts.get(copy.key) === true) phaseUploaded.push(copy.key);
        else { uploadVerdicts.set(copy.key, false); unknown.set(copy.key, '上传被拒或未给出匹配的 sha256；下一步检查上传应答的错误码，选择无凭据文本的文档或重新上传并核对摘要'); }
      }
      lastUploaded = [];
    }
    // Advance: upload the next batch, start the next run, or close the phase.
    if (lastUploaded.length === 0 && openRun === null) {
      if (queue.length > 0) {
        const batchNow = queue.slice(0, gold.batch);
        queue = queue.slice(batchNow.length);
        lastUploaded = batchNow;
        uploadsOfPhase[phase - 1]! += batchNow.length;
        return batchNow.map((p) => {
          const sha = writeCopy(p);
          uploaded.set(p.key, sha); uploadVerdicts.set(p.key, false);
          return { tool: 'mcp__hub__upload_file', input: { file_path: p.name, media_type: 'application/json' } };
        });
      }
      if (queuedRuns.length === 0 && phaseUploaded.length > 0 && phaseRunsQueued < phaseUploaded.length) {
        for (let at = phaseRunsQueued; at < phaseUploaded.length; at += gold.batch) {
          queuedRuns.push(phaseUploaded.slice(at, at + gold.batch).map((key) => ({ key, sha: uploaded.get(key)! })));
        }
        phaseRunsQueued = phaseUploaded.length;
      }
      if (queuedRuns.length > 0) {
        openRun = queuedRuns.shift() ?? null;
        runsOfPhase[phase - 1]! += 1;
        return [{ tool: 'mcp__hub__start_run', input: { pack: 'template-gap', inputs: { documents: openRun!.map(({ sha }) => ({ reference: `src:${sha}` })) } } }];
      }
      if (phase < 3) {
        phase += 1;
        phaseRunsQueued = 0;
        phaseUploaded = [];
        if (phase === 2) queuePhase(2);
        if (phase === 3) queuePhaseThree();
        return respond(turn);
      }
      return [{ text: '检查完成。' }];
    }
    return [{ text: '继续。' }];
  };
  let phaseUploaded: string[] = [];
  let lastUploaded: Pending[] = [];
  let phaseRunsQueued = 0;

  let categoryScores: Array<{ key: string; expected: Set<string>; actual: Set<string> }> = [];
  let scoredKeys = new Map<string, boolean>();
  let checkFindings: Array<{ document: number; caseId: string; runKey: string; why: string }> = [];
  const check = (turns: import('../lib/accept.ts').LoggedTurn[]): Check[] => {
    void turns; scoredKeys = new Map(); notDoneChecks.clear();
    const verdict = (name: string, ok: boolean, expected: string, actual: string): Check => ({ area, name, expected, actual, ok });
    const scored: Array<{ key: string; ok: boolean; expected: Set<string>; actual: Set<string> }> = [];
    const findings: typeof checkFindings = [];
    const ownerOf = (key: string) => Number(key.split('-')[1]);
    const countExpected = (key: string) => attempted.get(key)?.premise.expected ?? 1;
    const missesOf = (document: number, caseId: string): ReadonlySet<string> | undefined => {
      const ordinal = outerIds[document]!.indexOf(caseId); const key = `c-${document}-${ordinal}`; const answer = answerOf.get(key);
      if (answer && !unknown.has(key) && answer.caseCount === countExpected(key)) return answer.missing;
      if (attempted.has(key)) findings.push({ document, caseId, runKey: key, why: unknown.get(key) ?? (answer ? `数出 ${answer.caseCount} 个，独立计数为 ${countExpected(key)} 个` : '缺少完整条目结果') });
      return undefined;
    };
    for (const [key, answer] of answerOf) {
      const copy = attempted.get(key); if (!copy || unknown.has(key)) continue;
      let expected: Set<string>;
      if (copy.kind === 'b') {
        const original = answerOf.get(`a-${ownerOf(key)}`); if (!original || unknown.has(`a-${ownerOf(key)}`)) continue;
        expected = new Set(original.missing);
      } else if (copy.kind === 'c') {
        if (answer.caseCount !== countExpected(key)) { copy.contains.forEach(item => missesOf(item.document, item.caseId)); continue; }
        expected = new Set(answer.missing);
        for (const id of requiredTypes(ownerOf(key), copy.contains[0]!.caseId)) expected.delete(id);
      } else {
        const sets = copy.contains.map(item => missesOf(item.document, item.caseId));
        if (sets.some(set => set === undefined)) continue;
        expected = expectedMissing(sets as ReadonlySet<string>[]);
      }
      const ok = expected.size === answer.missing.size && [...expected].every(id => answer.missing.has(id));
      scoredKeys.set(key, ok); scored.push({ key, ok, expected, actual: answer.missing });
    }
    categoryScores = scored;
    const scores = new Map(scored.map(row => [row.key, row]));
    const digest = (copy: Pending) => uploaded.get(copy.key)?.slice(0, 12) ?? '未上传';
    const details = (copy: Pending): string => {
      if (unknown.has(copy.key)) return `${digest(copy)} ${unknown.get(copy.key)}`;
      const row = scores.get(copy.key);
      if (!row) return `${digest(copy)} 缺少可核对结果或单用例对照；下一步核对对应运行回执`;
      const extra = [...row.actual].filter(id => !row.expected.has(id)).sort(); const absent = [...row.expected].filter(id => !row.actual.has(id)).sort();
      return `${digest(copy)} 多出 ${extra.join('、') || '无'}；少掉 ${absent.join('、') || '无'}`;
    };
    const checks: Check[] = [];
    for (const [document] of trees.entries()) {
      const own = [...attempted.values()].filter(copy => ownerOf(copy.key) === document);
      const put = (name: string, copies: Pending[], test: (copy: Pending) => boolean, expected: string, describe = details) => {
        const label = `第 ${document + 1} 份 ${name}`;
        if (!copies.length) { notDoneChecks.add(label); return; }
        const bad = copies.filter(copy => !test(copy));
        checks.push(verdict(label, !bad.length, expected, bad.length ? bad.map(describe).join('；') : `核对 ${copies.length} 份，相符 ${copies.length}`));
      };
      const ofKind = (kind: string) => own.filter(copy => copy.kind === kind);
      put('上传字节', own, copy => uploadVerdicts.get(copy.key) === true, '上传引用等于写下字节的摘要', copy => `${digest(copy)} ${unknown.get(copy.key) ?? '上传摘要未核实；下一步重读上传应答并核对写入字节的摘要'}`);
      put('原件用例数', ofKind('a'), copy => !unknown.has(copy.key) && answerOf.get(copy.key)?.caseCount === copy.premise.expected, '用例数等于独立计数', copy => unknown.has(copy.key) ? `${digest(copy)} ${unknown.get(copy.key)}` : `${digest(copy)} 用例 ${answerOf.get(copy.key)?.caseCount ?? '缺结果'}/${copy.premise.expected}`);
      put('单用例副本用例数', ofKind('c'), copy => !unknown.has(copy.key) && answerOf.get(copy.key)?.caseCount === copy.premise.expected, '用例数等于该副本独立计数', copy => unknown.has(copy.key) ? `${digest(copy)} ${unknown.get(copy.key)}` : `${digest(copy)} 用例 ${answerOf.get(copy.key)?.caseCount ?? '缺结果'}/${copy.premise.expected}`);
      put('换序', ofKind('b'), copy => scores.get(copy.key)?.ok === true && answerOf.get(copy.key)?.counts === answerOf.get(`a-${document}`)?.counts, 'b 与 a 的缺失集合、用例数和各类别用例数相同', copy => `${details(copy)}；${answerOf.get(copy.key)?.counts === answerOf.get(`a-${document}`)?.counts ? '计数相同' : '计数不同'}`);
      put('拆分', ofKind('a'), copy => scores.get(copy.key)?.ok === true, 'a 的缺失集合等于全部 c 的交集');
      const typed = ofKind('c').filter(copy => requiredTypes(document, copy.contains[0]!.caseId).size > 0);
      put('类型名标签', typed, copy => {
        const answer = answerOf.get(copy.key); return !!answer && !unknown.has(copy.key) && [...requiredTypes(document, copy.contains[0]!.caseId)].every(id => !answer.missing.has(id));
      }, '类型名标签对应类别必须为有');
      for (const [kind, name] of [['d','删去'],['e','加回'],['f','加入']] as const) put(name, ofKind(kind), copy => scores.get(copy.key)?.ok === true && (kind === 'd' ? answerOf.get(copy.key)!.missing.has(copy.category!) : !answerOf.get(copy.key)!.missing.has(copy.category!)), '全缺失集合相同，且目标类别按变换改变');
    }
    const missing = [...attempted.keys()].filter(key => !answerOf.has(key) || unknown.has(key));
    checks.push(verdict('副本回答完整', attempted.size > 0 && !missing.length, '每份副本给出完整条目结果', missing.length ? missing.map(key => `${uploaded.get(key)?.slice(0, 12)} ${unknown.get(key) ?? '缺结果；下一步重读对应运行的条目'}`).join('；') : '完整'));
    const completed = trees.filter((_tree, document) => [['a','b'],['c'],['d','e','f']].every(kinds => scored.some(row => ownerOf(row.key) === document && kinds.includes(attempted.get(row.key)!.kind)))).length;
    checks.push(verdict('至少两份文档走完三段', completed >= 2, '至少 2 份', `${completed} 份；上传 ${uploadsOfPhase.join('、')}；运行 ${runsOfPhase.join('、')}`));
    const targetGroups = new Set(scored.filter(row => ['d','f'].includes(attempted.get(row.key)!.kind)).map(row => categories.find(category => category.id === attempted.get(row.key)!.category)?.group));
    checks.push(verdict('类型标签类别和关键词类别各至少一类当过目标', targetGroups.has('test_type') && [...targetGroups].some(group => group !== undefined && group !== 'test_type'), '两类均有实际核对目标', `${targetGroups.size} 类`));
    checks.push(verdict('对话没有被压缩', !compacted, '没有压缩请求', compacted ? '收到过' : '没有'));
    checkFindings = [...new Map(findings.map(finding => [finding.runKey, finding])).values()];
    return checks;
  };

  // The sections are computed lazily (accept-circle.ts reads them after check()); the counts come from the scored
  // copies check() left behind.
  const reasonCounts = (): Map<string, number> => {
    const reasons = new Map<string, number>();
    for (const [key, reason] of unknown) {
      const weight = key.startsWith('phase2-') ? outerIds[Number(key.split('-')[1])]?.length ?? 1 : 1;
      reasons.set(reason, (reasons.get(reason) ?? 0) + weight);
    }
    for (const finding of checkFindings) if (!unknown.has(finding.runKey)) reasons.set('单用例副本结果不可核对；下一步重读并核对该单用例结果，修复计数差异后重跑依赖段', (reasons.get('单用例副本结果不可核对；下一步重读并核对该单用例结果，修复计数差异后重跑依赖段') ?? 0) + 1);
    return reasons;
  };
  const phaseLines = () => uploadsOfPhase.map((uploads, phase) => `第 ${phase + 1} 段：上传 ${uploads}，运行 ${runsOfPhase[phase]}`);
  const sectionsOf = (): ReportSection[] => {
    const kindOf = (key: string): string => key.replace(/^([a-z])-.*/, '$1');
    const lines: string[] = [];
    for (const category of categories) {
      const targeted = categoryScores.filter(row => attempted.get(row.key)?.category === category.id).length;
      const parts = (['a', 'b', 'c', 'd', 'e', 'f'] as const).map((kind) => {
        const own = categoryScores.filter(row => kindOf(row.key) === kind);
        const ok = own.filter(row => row.expected.has(category.id) === row.actual.has(category.id)).length;
        return `${kind} 相符 ${ok} 不符 ${own.length - ok}`;
      });
      lines.push(`${category.id}（${category.group === 'test_type' ? '类型标签' : '关键词'}）：${parts.join('；')}；当目标 ${targeted} 次`);
    }
    const sections: ReportSection[] = [{ title: '分段计数', lines: phaseLines() }, { title: '按类别的计数', lines }];
    const reasons = reasonCounts();
    const skipped: string[] = [];
    for (const [d, tree] of trees.entries()) {
      const plan = planCopies(tree, `doc${d + 1}`, { categories, singleMisses: singleMissesOf(d), ...(trees.length > 1 ? { other: { tree: trees[(d + 1) % trees.length]!, singleMisses: singleMissesOf((d + 1) % trees.length) } } : {}) });
      for (const entry of [...plan.d, ...plan.f]) {
        if ('skipped' in entry) skipped.push(`第 ${d + 1} 份文档 ${entry.category}：${entry.skipped.reason}——${entry.skipped.detail}；${skipActions[entry.skipped.reason]}`);
      }
    }
    const findingLines = checkFindings.map(f => `第 ${f.document + 1} 份文档，用例 ${outerIds[f.document]!.indexOf(f.caseId) + 1}，副本 ${uploaded.get(f.runKey)?.slice(0, 12) ?? '未上传'} 结果不可核对：${f.why}；依赖副本没有核对；下一步重读并核对该副本，修复差异后重跑依赖段`);
    sections.push({ title: '没做的副本（按原因）', lines: [...[...notDoneChecks].map(name => `${name}：没有可核对的副本；下一步补齐依赖答案或换用满足前提的文档后重跑`), ...[...reasons.entries()].map(([r, n]) => `${r}：${n} 份`), ...skipped, ...findingLines] });
    return sections;
  };
  return {
    name: 'template-gap-metamorphic',
    area,
    prompt: '请按团队模板逐份检查上传的脑图副本的类别缺失并汇报。',
    respond,
    check,
    limits: [
      '只证明查缺结果随变换变得对，不证明某个用例按关键词归的类对不对',
      '按命令的覆盖（架构 6a）没核：等产品包的命令抽取（功能缺口，等手册和用例的命令都进树以后再排）',
      '副本作为上传的源文件留在已部署的 Hub 里（只有本人和管理员可见）',
    ],
    get countLines(): string[] {
      return [...phaseLines(), ...sectionsOf().find(section => section.title === '按类别的计数')!.lines, ...[...reasonCounts()].map(([reason, count]) => `没做：${reason}：${count} 份`)];
    },
    get sections(): ReportSection[] {
      return sectionsOf();
    },
    prepare(dir: string): void {
      mkdirSync(dir, { recursive: true });
      workdir = dir;
    },
  };
}
