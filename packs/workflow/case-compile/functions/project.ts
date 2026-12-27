import { executionContextsOf } from './execution-context.ts';
import { verifiedContext } from './managed-sessions.ts';
import { createHash } from 'node:crypto';
import { readMindmapCases, type CaseRule, type ReadMindmapCase } from './generated/skills/mindmap-format/case-structure/index.ts';
import {admittedRecomposition, recompositionProblem} from './recomposition.ts';
import {acceptsPack, envelope} from './recompose-evidence.ts';
import RECOMPOSE_FORMAT from '../tables/recompose-format.json' with { type: 'json' };
import { isRecord, refusal, type PackWarning } from './text.ts';
import { packed } from './packed.ts';
import { frozenWorkbook } from './workbook.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { bookingProblem, parseProfile, templateProblem } from './profile.ts';
import { executionCriteria } from './runner-version.ts';
import { serviceFacts, withCaseAddresses } from './bed.ts';
import { parseManifest } from './manifest.ts';
import WORKBOOK_FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import { readWorkbookModel, compactModel } from './generated/skills/runner-workbook/workbook-writer/xlsx-model.ts';

interface Slot {
  slot: string;
  external?: string | null;
  sha256?: string;
  parser?: string | null;
  model: unknown;
  meta?:Record<string,unknown>|null;
}

interface FrozenLeases {
  now: string;
  entries: Array<{ key: string; until: string | null; mine?: boolean }>;
}

const MAX_TITLE = 200;
const MAX_COMPILE_CASES = 1024;

function slotOf(inputs: unknown[], name: string): Slot | undefined {
  return (inputs as Slot[]).find((candidate) => isRecord(candidate) && candidate.slot === name);
}

function problemWarnings(prefix: string, problems: Array<{ pointer: string; message: string; fix: string }>): PackWarning[] {
  return problems.map((problem) => ({ code: prefix, message: `${problem.pointer === '' ? '整份' : problem.pointer}：${problem.message}（处理：${problem.fix}）` }));
}

export function projectItems(input: unknown): unknown {
  const params = isRecord(input) ? input : {};
  const inputs = Array.isArray(params.inputs) ? params.inputs : [];
  const subject = slotOf(inputs, 'subject');
  if (subject === undefined || subject.model === null || subject.model === undefined) {
    return refusal('no_subject', '没有用例文档', '在 inputs.subject 里绑定评审过的用例脑图（agile:mindmap 或 application/json）');
  }
  if (subject.parser !== 'kityminder@1') return refusal('subject_not_mindmap', '用例文档不是 kityminder@1 解析的脑图', '绑定敏捷平台导出的 KityMinder 脑图');
  const contractSlot = slotOf(inputs, 'contract');
  if (contractSlot === undefined || contractSlot.model === null || contractSlot.model === undefined) {
    return refusal('no_contract', '没有执行器原格式规则', '在 inputs.contract 绑定管理员发布的执行器规则命名文档', [], '/inputs/contract');
  }
  const contractRead = parseRuntimeContract(contractSlot.model);
  if (!contractRead.ok) {
    const first = contractRead.problems[0];
    return refusal(
      'contract_invalid',
      `执行器规则有 ${contractRead.problems.length} 个问题，整份拒绝`,
      first === undefined ? '按执行器规则的原格式改正后重新发布' : `${first.pointer === '' ? '整份' : first.pointer}：${first.fix}`,
      problemWarnings('case-compile.contract_problem', contractRead.problems),
      '/inputs/contract',
    );
  }
  const inventorySlot = slotOf(inputs, 'inventory');
  if (inventorySlot === undefined || inventorySlot.model === null || inventorySlot.model === undefined) {
    return refusal('no_inventory', '没有测试环境清单', '在 inputs.inventory 里写命名文档 {"external": "doc:doc:bed-topology"}（管理员用 circle-hub doc put 发布）', [], '/inputs/inventory');
  }
  const manifestRead = parseManifest(inventorySlot.model);
  if (!manifestRead.ok) {
    const first = manifestRead.problems[0];
    return refusal(
      'manifest_invalid',
      `测试环境清单有 ${manifestRead.problems.length} 个问题，整份拒绝`,
      first === undefined ? '按清单的形状（test-bed-manifest@1）改正后重新发布' : `${first.pointer === '' ? '整份' : first.pointer}：${first.fix}`,
      problemWarnings('case-compile.manifest_problem', manifestRead.problems),
      '/inputs/inventory',
    );
  }
  const profileSlot = slotOf(inputs, 'profile');
  if (!profileSlot || profileSlot.model == null) return refusal('no_profile', '没有运行环境配置', '在 inputs.profile 绑定发布的 runtime-profile@1 命名文档', [], '/inputs/profile');
  const profileRead = parseProfile(profileSlot.model, contractRead.contract, manifestRead.beds);
  const booking = bookingProblem(profileSlot.model, isRecord(params.context) ? params.context.leases : undefined);
  const template = profileRead.ok ? templateProblem(profileSlot.model) : null;
  const profileProblems = [...(booking ? [booking] : []), ...(profileRead.ok ? [] : profileRead.problems), ...(template ? [template] : [])];
  if (!profileRead.ok || profileProblems.length) return refusal('profile_invalid', `运行环境配置有 ${profileProblems.length} 个问题，整份拒绝：${profileProblems.map(problem=>`${problem.pointer || '整份'}：${problem.message}`).join('；')}`, profileProblems.map(problem=>`${problem.pointer || '整份'}：${problem.fix}`).join('；'), problemWarnings('case-compile.profile_problem', profileProblems), '/inputs/profile');
  const parameters = isRecord(params.parameters) ? params.parameters : {};
  if (parameters.case_rule !== undefined && parameters.case_rule !== 'tagged' && parameters.case_rule !== 'marked') {
    return refusal('invalid_parameter', `case_rule 的取值 ${String(parameters.case_rule)} 无效`, 'case_rule 写 tagged 或 marked（默认 marked）', [], '/parameters/case_rule');
  }
  const workbook = slotOf(inputs, 'workbook');
  if (workbook) {
    if (workbook.parser !== 'xlsx@1' || typeof workbook.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(workbook.sha256) || !readWorkbookModel(workbook.model)) return refusal('workbook_input', '工作簿不是完整的 xlsx@1 绑定原件', '用普通 upload_file（不标客户端捕获）上传原始 xlsx，在 inputs.workbook 填 {"reference":"<upload_file 返回的 src: 引用>"}，不上传自行转换的 JSON', [], '/inputs/workbook');
    if (typeof parameters.plan_run !== 'string' || !/^run_[a-z0-9]+$/.test(parameters.plan_run)) return refusal('workbook_context', '缺少已满足的脚本编写运行号 parameters.plan_run', '在 parameters.plan_run 填已满足的脚本编写运行号（如 run_…），并以同一运行号填顶层 predecessor；多于一个用例时同时在 inputs.plan_result 填 {"run":"<同一运行号>"}，再绑定 inputs.workbook 开新运行', [], '/parameters/plan_run');
  }
  const rule: CaseRule = parameters.case_rule === 'tagged' ? 'tagged' : 'marked';
  const whole = parameters.autoid === undefined, autoidShape = new RegExp(profileRead.profile.workbook.autoid_pattern, 'u');
  if (!whole && (typeof parameters.autoid !== 'string' || !autoidShape.test(parameters.autoid))) return refusal('autoid_invalid', 'autoid 必须是符合配置形状的原始文字', '从用例原文复制完整 autoid 字符串，不能转为数字，改正后重新开始运行；要编译整份文档就不填 autoid', [], '/parameters/autoid');
  const sha256 = typeof subject.sha256 === 'string' ? subject.sha256 : '';
  const read = readMindmapCases({ model: subject.model, sha256, external: typeof subject.external === 'string' ? subject.external : null, rule, autoid_pattern: profileRead.profile.workbook.autoid_pattern });
  if (read.imprecise_autoids.length) return refusal('autoid_imprecise', `文档有 ${read.imprecise_autoids.length} 个 autoid 数值超出安全范围，JSON 解析后无法保证原编号精度`, `把原文节点 ${read.imprecise_autoids[0].selector ?? read.imprecise_autoids[0].node} 的 autoid 以文本重新导出或重新上传；不能从已舍入数值猜原编号`, read.imprecise_autoids.map((v) => ({ code: 'case-compile.autoid_problem', message: `${v.pointer}（节点 ${v.selector ?? v.node}）：数值精度无法保证；从原件以文本重导出或请求核心无损数字解析，不复制当前数值` })));
  const active = read.cases.filter((c) => !c.excluded.length);
  if (whole && read.malformed_autoids.length) {
    const shown = (m: { selector: string; value: unknown }) => { const text = JSON.stringify(typeof m.value === 'string' && m.value.length > 64 ? m.value.slice(0, 64) + '…' : m.value) ?? String(m.value); return `${m.selector || '（无选择器）'} ${text.slice(0, 80)}`; };
    return refusal('autoid_invalid', `整份文档有 ${read.malformed_autoids.length} 个用例的 autoid 不符合配置形状 ${profileRead.profile.workbook.autoid_pattern}：${read.malformed_autoids.slice(0, 10).map(shown).join('、')}${read.malformed_autoids.length > 10 ? ` 等 ${read.malformed_autoids.length} 个` : ''}`, '作者改正或删去这些 autoid 后重新上传文档，再开始新运行（没有 autoid 的用例不编译）；或填 parameters.autoid 只编一条');
  }
  const dupAutoids = new Set(read.duplicate_autoids);
  const numbered = new Set(active.filter((c) => c.autoid !== null && !c.malformed_autoid && !dupAutoids.has(c.autoid)).map((c) => c.autoid!));
  const checkAutoidList = (raw: unknown, msg: string, pointer: string) => {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_COMPILE_CASES || raw.some((v) => typeof v !== 'string' || !autoidShape.test(v)) || new Set(raw).size !== raw.length) return refusal('invalid_parameter', msg, '写成 ["<autoid>", ...]，从用例原文复制 autoid', [], pointer);
    const unknown = (raw as string[]).filter((v) => !numbered.has(v));
    return unknown.length ? refusal('autoid_not_found', `${pointer.includes('scope') ? 'scope.cases' : 'exclude'} 里的 ${unknown.slice(0, 5).join('、')} 在按规则取到的用例里找不到`, '检查文档、case_rule 和 autoid 原文后重新开始运行', [], pointer) : null;
  };
  const excludeAsked = parameters.exclude;
  if (excludeAsked !== undefined) {
    if (!whole) return refusal('invalid_parameter', 'exclude 只用于整份文档编译，不能与 autoid 同时填', '要编译整份文档时不填 autoid；只编一条时不填 exclude', [], '/parameters/exclude');
    const bad = checkAutoidList(excludeAsked, 'exclude 必须是不重复的 autoid 文字列表，每个符合配置形状', '/parameters/exclude');
    if (bad) return bad;
  }
  const scopeAsked = parameters.scope;
  let frozenScope: { words: string; cases: string[] } | null = null;
  let scoped: Set<string> | null = null;
  if (scopeAsked !== undefined) {
    if (!whole) return refusal('invalid_parameter', 'parameters.scope 只用于整份文档按范围编译，不能与 parameters.autoid 同时使用', '按范围编译时不填 autoid；只编一条时不填 scope', [], '/parameters/scope');
    if (!isRecord(scopeAsked) || Object.keys(scopeAsked).some((key) => key !== 'words' && key !== 'cases')) return refusal('invalid_parameter', 'parameters.scope 只允许 words 与 cases 两个字段', '写成 {"words":"<范围原话>","cases":["<autoid>",...]}', [], '/parameters/scope');
    if (typeof scopeAsked.words !== 'string' || scopeAsked.words.trim().length === 0 || scopeAsked.words.length > 4000) return refusal('invalid_parameter', 'parameters.scope.words 不能为空且长度不超过 4000 字', '在 scope.words 填入本次范围说明原文', [], '/parameters/scope/words');
    const bad = checkAutoidList(scopeAsked.cases, `parameters.scope.cases 必须是不重复的 autoid 文字列表（1 至 ${MAX_COMPILE_CASES} 条），每个符合配置形状`, '/parameters/scope/cases');
    if (bad) return bad;
    frozenScope = { words: scopeAsked.words.trim(), cases: [...(scopeAsked.cases as string[])] };
    scoped = new Set(frozenScope.cases);
    const outside = Array.isArray(excludeAsked) ? (excludeAsked as string[]).filter((value) => !scoped!.has(value)) : [];
    if (outside.length) return refusal('invalid_parameter', `exclude 里的 ${outside.slice(0, 5).join('、')} 不在 parameters.scope.cases 里`, 'exclude 只填 scope.cases 里这次先不编译的 autoid，改正后重新开始运行', [], '/parameters/exclude');
  }
  const excluded = new Set<string>(Array.isArray(excludeAsked) ? excludeAsked as string[] : []);
  const outOfScopeCases = scoped ? active.filter((c) => c.autoid !== null && !c.malformed_autoid && !dupAutoids.has(c.autoid) && !scoped.has(c.autoid)).map((c) => ({ autoid: c.autoid as string, title: c.title })) : [];
  const dupSkippedCases = whole ? active.filter((c) => c.autoid !== null && !c.malformed_autoid && dupAutoids.has(c.autoid) && !excluded.has(c.autoid) && (!scoped || scoped.has(c.autoid))) : [];
  const unnumberedActive = whole ? active.filter((c) => c.unnumbered) : [];
  // A batch is a fixed slice of the cases the scope takes, cut before the exclusions: a case that is excluded later leaves its
  // batch and no other case changes batch. A batch therefore stays within the recomposition run its cases were handed in to.
  const taken = active.filter((c) => whole ? c.autoid !== null && !c.malformed_autoid && !dupAutoids.has(c.autoid) && (!scoped || scoped.has(c.autoid)) : c.autoid === parameters.autoid);
  // Assign declared identity sets before exclusions so a rework never renumbers a surviving case.
  const contextOf = executionContextsOf(subject.model);
  const batchOf = new Map<object, number>();
  const buckets = new Map<string, { batch: number; size: number }>();
  let totalBatches = 0;
  // A later model claim cannot change the membership of an already opened recomposition run.
  // Isolate unresolved choices only when this environment actually offers incompatible destinations.
  const bed = manifestRead.beds.find((one) => one.name === profileRead.profile.bed)!, authorized = profileRead.profile.execution_contexts ?? [], criteria = executionCriteria(profileRead.profile), services = serviceFacts(bed, profileRead.profile.responder_services);
  const alternatives = new Set(authorized.map(s => JSON.stringify([s.segment,s.identity])));
  // The run of a whole compile has its cases in one batch, whatever their number and their identity: the client has seen that one workbook can hold them, and leaves the others out of the run (exclude).
  const together = parameters.whole === true;
  const resources = new Set(profileRead.profile.certification?.methods.flatMap(m =>
    m.observations.map(rule => rule.resource ?? null)));
  const assigned = taken.map((c, index) => {
    if (together) return totalBatches = 1;
    const scope = contextOf(c.node).execution_context;
    const identities = !scope ? [] : (Array.isArray(scope) ? scope : [scope]).map(x => JSON.stringify([x.segment,x.identity]));
    const separate = (!scope && alternatives.size > 1) || resources.size > 1;
    const key = separate ? String(index) : JSON.stringify([...new Set(identities)].sort());
    let group = buckets.get(key);
    if (!group || group.size === DISPATCH.batch_items) {
      group = { batch: ++totalBatches, size: 0 };
      buckets.set(key,group);
    }
    group.size++;
    return group.batch;
  });
  const selected = taken.flatMap((c: ReadMindmapCase, index) => {
    if (whole && c.autoid !== null && excluded.has(c.autoid)) return [];
    const row = {
      ...c, id: c.case_id, expected_nodes: c.expected_nodes,
      steps: c.atoms.filter((a) => a.kind === 'action').map((a) => ({ text: a.text, expected: c.atoms.filter((e) => e.kind === 'expectation' && e.after.includes(a.id)).map((e) => e.text) })),
      expected: c.atoms.filter((a) => a.kind === 'expectation' && !a.after.length).map((a) => a.text),
      projection_unknowns: c.missing, source_atoms: c.atoms,
    };
    batchOf.set(row, assigned[index]);
    return [row];
  });
  if (selected.length === 0 && excluded.size > 0) return refusal('invalid_parameter', 'exclude 排除了本次能编译的全部用例', 'exclude 至少留下一条要编译的用例，改正后重新开始运行', [], '/parameters/exclude');
  if (selected.length === 0 && dupSkippedCases.length > 0) return refusal('autoid_ambiguous', '整份文档里有重复的 autoid，工作簿和派发结果无法一一对应用例', '作者修正重复编号并重新上传文档，再开始新运行');
  if (selected.length === 0) return whole ? refusal('autoid_not_found', `整份文档里按规则取不到带文字 autoid 的自动化用例（${read.unnumbered_autoids.length} 个用例没有 autoid）`, '检查用例文档和 case_rule：自动化用例要有文字 autoid 且没有声明不自动化') : refusal('autoid_not_found', '指定 autoid 在按规则抽取的用例里找不到', '检查用例文档和 case_rule，取得该用例原始 autoid 文字后重新开始运行');
  if (new Set(selected.map((value) => value.autoid)).size !== selected.length) return refusal('autoid_ambiguous', whole ? '整份文档里有重复的 autoid，工作簿和派发结果无法一一对应用例' : '指定 autoid 在用例文档里重复，无法确定一个用例', '作者修正重复编号并重新上传文档，再开始新运行');
  if (parameters.batch !== undefined) {
    if (typeof parameters.batch !== 'number' || !Number.isInteger(parameters.batch) || parameters.batch < 1 || parameters.batch > MAX_COMPILE_CASES) {
      return refusal('invalid_parameter', 'parameters.batch 必须是从 1 开始的整数批号', '传 1..1024 的整数批号', [], '/parameters/batch');
    }
  }
  totalBatches = Math.max(1,totalBatches);
  // A batch whose cases are all excluded is not listed; the others keep their numbers.
  const batchesMeta = Array.from({ length: totalBatches }, (_, idx) => {
    const cases = selected.filter((c) => batchOf.get(c) === idx + 1);
    return { batch: idx + 1, total: totalBatches, count: cases.length, cases: cases.map((c) => String(c.autoid)) };
  }).filter((row) => row.count > 0);
  const fullSelectedCount = selected.length;
  const requestedBatch = typeof parameters.batch === 'number' ? parameters.batch : null;
  if (requestedBatch !== null) {
    if (requestedBatch > totalBatches) return refusal('invalid_parameter', `parameters.batch=${requestedBatch} 超出总批数 ${totalBatches}`, `请传 1 至 ${totalBatches} 之间的批号`, [], '/parameters/batch');
    if (!batchesMeta.some((row) => row.batch === requestedBatch)) return refusal('invalid_parameter', `parameters.batch=${requestedBatch}：这一批的用例都在 exclude 里，这次没有这一批`, `请传这些批号之一：${batchesMeta.map((row) => row.batch).join('、')}`, [], '/parameters/batch');
    selected.splice(0, selected.length, ...selected.filter((c) => batchOf.get(c) === requestedBatch));
  }
  if (workbook && selected.length > DISPATCH.max_items) return refusal('too_many_cases', `文档选出 ${selected.length} 个自动化用例，超过一次派发最多 ${DISPATCH.max_items} 个（派发政策 max_items）`, `把脑图拆成几份、每份最多 ${DISPATCH.max_items} 个自动化用例，分别上传并各开一次运行；或填 parameters.autoid 一次只编一条；或按 batches 传 parameters.batch 分批`);
  const documentId = read.document_id;
  const warnings: PackWarning[] = [];
  if (read.cases.length === 0) warnings.push({ code: 'case-compile.no_cases', message: `文档 ${documentId} 里按规则取不到用例（${read.rule_summary}）` });
  if (read.candidates > 0) warnings.push({ code: 'case-compile.candidate_only', message: `${read.candidates} 个节点只靠标记识别，case_rule 为 tagged 时不是用例（要取用请加标签，或改用默认规则）` });
  if (unnumberedActive.length > 0) warnings.push({ code: 'case-compile.autoid_problem', message: `以下 ${unnumberedActive.length} 个用例没有 autoid，不编译：${unnumberedActive.map((c) => c.title || c.selector).join('、')}` });
  if (dupSkippedCases.length > 0) warnings.push({ code: 'case-compile.autoid_problem', message: `以下 ${dupSkippedCases.length} 个用例的 autoid 重复，已跳过不编译：${dupSkippedCases.map((c) => `${c.title || c.selector}（${c.autoid}）`).join('、')}` });
  const context = isRecord(params.context) ? params.context : {};
  const frozenLeases = isRecord(context.leases) ? (context.leases as unknown as FrozenLeases) : { now: new Date(0).toISOString(), entries: [] };
  if (parameters.pipeline !== undefined && parameters.pipeline !== 'recomposed') return refusal('invalid_parameter', 'pipeline 参数只接受 recomposed（已不支持 legacy 模式）', '去掉 parameters.pipeline 或改写为 recomposed，并绑定 recomposition_run 和 recomposition_result', [], '/parameters/pipeline');
  const recompositionRun=slotOf(inputs,'recomposition_run'),recompositionResult=slotOf(inputs,'recomposition_result');
  const lateResult=recompositionResult?undefined:(Array.isArray(context.late_inputs)?context.late_inputs:[]).find((row:unknown):row is {slot:string;run:string}=>isRecord(row)&&row.slot==='recomposition_result'&&typeof row.run==='string');
  const recompositionRequested=!!recompositionRun||!!recompositionResult||!!lateResult||parameters.pipeline==='recomposed';
  if (!recompositionRequested && selected.length > 1) return refusal('invalid_parameter', '整份脑图要先走重组：缺重组记录，编写子代理拿不到改写后的步骤和缺口', '先用 recompose 工作流重组这份脑图，再绑定 recomposition_run 和 recomposition_result', [], '/parameters/pipeline');
  if ((parameters.pipeline === 'recomposed' || selected.length > 1) && (!recompositionRun || (!recompositionResult && !lateResult))) return refusal('invalid_parameter', '整份脑图编译或写了 recomposed，却没有绑定重组记录', '绑定 recomposition_run 和 recomposition_result；还没重组就先用 recompose 工作流', [], '/inputs');
  const recompRunEnv = recompositionRun ? envelope(recompositionRun, 'run') : null;
  if (
    recompRunEnv &&
    acceptsPack(recompRunEnv.body.pack, RECOMPOSE_FORMAT.packs.stage) &&
    (!context.product || recompRunEnv.body.product === context.product) &&
    (!context.product_pack_digest || recompRunEnv.body.product_pack_digest === context.product_pack_digest)
  ) {
    const recompItems = Array.isArray(recompRunEnv.body.items) ? recompRunEnv.body.items : [];
    const recompGroup = Array.isArray(recompRunEnv.body.groups)
      ? recompRunEnv.body.groups.find((g: unknown) => isRecord(g) && g.kind === 'recompose-scope@1')
      : undefined;
    const recompScope = isRecord(recompGroup) && isRecord(recompGroup.scope) ? recompGroup.scope : null;
    const sourceRef = 'src:' + sha256;
    const sameMindmap =
      recompItems.some((item: unknown) => isRecord(item) && isRecord(item.fields) && item.fields.source_ref === sourceRef) ||
      (isRecord(recompGroup) && recompGroup.source_ref === sourceRef);
    if (sameMindmap || recompScope !== null) {
      const scopedAutoids = recompScope && Array.isArray(recompScope.cases) ? recompScope.cases : null;
      const uncovered = selected.filter(
        (found) =>
          !recompItems.some(
            (item: unknown) =>
              isRecord(item) &&
              isRecord(item.fields) &&
              item.fields.source_ref === sourceRef &&
              item.fields.node === (found.selector ?? '') &&
              (!scopedAutoids || (found.autoid !== null && scopedAutoids.includes(found.autoid))),
          ),
      );
      if (uncovered.length > 0) {
        const missingIds = uncovered.map((c) => c.autoid).filter(Boolean).slice(0, 5).join('、') || uncovered.slice(0, 5).map((c) => c.selector ?? c.id).join('、');
        const pointer = frozenScope ? '/parameters/scope/cases' : parameters.autoid !== undefined ? '/parameters/autoid' : '/inputs/recomposition_run';
        const scopeDesc = recompScope
          ? `超出了绑定重组运行 ${recompRunEnv.body.run} 的冻结范围（仅含 ${scopedAutoids ? scopedAutoids.length : recompItems.length} 条${sameMindmap ? '' : '，或脑图原件已变更'}）`
          : `不在绑定重组运行 ${recompRunEnv.body.run} 的冻结条目内`;
        return refusal(
          'invalid_parameter',
          `所选用例（${missingIds}${uncovered.length > 5 ? ` 等 ${uncovered.length} 条` : ''}）${scopeDesc}，不能开始脚本编写`,
          `请缩小本次 case-compile 范围使其成为重组运行 ${recompRunEnv.body.run} 已冻结条目的子集，或扩大范围并用 start_run 重开一次 recompose 重组运行（同步更新 recomposition_run 与 recomposition_result）后再开 case-compile`,
          [],
          pointer,
        );
      }
    }
  }
  const skippedParts: string[] = [];
  if (unnumberedActive.length > 0) {
    skippedParts.push(`另有 ${unnumberedActive.length} 个用例没有 autoid，不编译（${unnumberedActive.slice(0, 10).map((c) => c.title || c.selector).join('、')}${unnumberedActive.length > 10 ? ` 等 ${unnumberedActive.length} 个` : ''}；要编译请作者补 autoid 后重新上传）`);
  }
  if (dupSkippedCases.length > 0) {
    skippedParts.push(`另有 ${dupSkippedCases.length} 个用例的 autoid 重复，已跳过不编译（${dupSkippedCases.slice(0, 10).map((c) => `${c.title || c.selector}［${c.autoid}］`).join('、')}${dupSkippedCases.length > 10 ? ` 等 ${dupSkippedCases.length} 个` : ''}；作者修正重复编号后重新上传）`);
  }
  const skipped = skippedParts.length > 0 ? `；${skippedParts.join('；')}` : '';
  const proofOf = (selector: string | null | undefined) => recompositionRequested && !lateResult ? admittedRecomposition(recompositionRun, recompositionResult, context, 'src:' + sha256, selector ?? '') : null;
  const items = selected.map((found, idx) => ({
    id: `${documentId}:${found.duplicate_node_id && found.selector ? found.selector : found.id}`,
    label: found.title.slice(0, MAX_TITLE),
    summary: `${found.steps.length} 步；${found.expected.length + found.steps.reduce((n, step) => n + step.expected.length, 0)} 个预期结果${found.negative ? '；反向用例' : ''}${found.projection_unknowns?.length ? `；未判定：${found.projection_unknowns[0]}` : ''}${lateResult ? '；重组待受理' : ''}`,
    location: { slot: 'subject', source: sha256, parser: 'kityminder@1', selector: found.selector ?? '' },
    fields: {
      command_identities:(()=>{const source=slotOf(inputs,'case_index'),context=isRecord(params.context)?params.context:{};const view=source?.model;
        if(!source)return undefined;if(source.parser!=='json@1'||!isRecord(view)||view.schema!=='index-view@1'||view.kind!=='case'||!isRecord(view.build)||view.build.root!==context.root||!isRecord(view.entries))return null;
        const rows=Object.values(view.entries).filter(row=>isRecord(row)&&isRecord(row.data)&&row.data.document===documentId&&row.data.node===found.id);
        if(!rows.length||rows.every(row=>isRecord(row)&&isRecord(row.data)&&!Object.hasOwn(row.data,'command_identities')))return undefined;if(rows.some(row=>!isRecord(row)||!isRecord(row.data)||!Array.isArray(row.data.command_identities)))return null;
        return [...new Map(rows.flatMap(row=>(row as {data:{command_identities:unknown[]}}).data.command_identities).map(identity=>[JSON.stringify(identity),identity])).values()];
      })(),
      expected_nodes:found.expected_nodes?.every(node=>node.selector!==null)?found.expected_nodes.map(node=>({reference:`src:${sha256}/kityminder@1/${node.selector}`,text:node.text,...(node.declaration!==undefined?{declaration:node.declaration}:{})})):undefined,
      ...(recompositionRequested ? {
        pipeline: 'recomposed',
        pipeline_note: lateResult
          ? 'The Hub reads the recomposition record of this case at every check. In the downloaded run directory it is the file of the same number in records/; late.json holds the records of all cases'
          : 'In recomposition of this case record.expected_results and test_objective are the expected results and the method, record.test_inputs.actions holds the adaptations and parameter_bindings, and record.preconditions and record.open_issues are the gaps left to the writing of the plan',
      } : {}),
      recomposition:proofOf(found.selector)??undefined,
      recomposition_problem:recompositionRequested&&!lateResult&&!proofOf(found.selector)?recompositionProblem(recompositionRun,recompositionResult,context,'src:'+sha256,found.selector??''):undefined,
      recomposition_late:lateResult?{slot:'recomposition_result',run:lateResult.run,source:'src:'+sha256,node:found.selector??''}:undefined,
      projection_unknowns:found.projection_unknowns,
      source_atoms:found.source_atoms,
      ...contextOf(found.node),
      title: found.title,
      path: found.path,
      ...(found.branch_notes ? { branch_notes: found.branch_notes } : {}),
      tags: found.tags,
      priority: found.priority,
      autoid: found.autoid,
      auto: found.auto,
      negative: found.negative,
      steps: found.steps,
      expected: found.expected,
      case_rule: rule,
      marked_only: read.marked_only,
      ...(idx === 0 && skippedParts.length > 0 ? { autoid_warnings: skippedParts } : {}),
    },
  }));
  let planSet: unknown[] | null = null;
  const planResult = slotOf(inputs, 'plan_result');
  if (workbook && (planResult || items.length > 1)) {
    const accepted = planResult && isRecord(planResult.meta) && planResult.meta.kind === 'validation_result' && typeof planResult.meta.record === 'string' && planResult.external === null && isRecord(planResult.model) && planResult.model.kind === 'validation_result' && isRecord(planResult.model.body) ? planResult.model.body : null;
    if (!accepted || accepted.schema !== 'validation@1' || accepted.acceptance !== 'accepted' || accepted.run !== parameters.plan_run || !isRecord(accepted.locks) || accepted.locks.pack !== WORKBOOK_FORMAT.generator || !isRecord(accepted.partitions) || !Array.isArray(accepted.partitions.accepted)) return refusal('workbook_context', '整份文档的工作簿要按脚本编写运行受理的全部自动化用例检查，缺可用的 inputs.plan_result', '在 inputs.plan_result 填 {"run":"<脚本编写运行号>"}（与顶层 predecessor、parameters.plan_run 同一运行号，Hub 会换成它最近一次受理的结果），并以同版包的该脚本编写运行为 predecessor 重开脚本合并运行', [], '/inputs/plan_result');
    planSet = [];
    for (const item of items) {
      const delivered = (accepted.partitions.accepted as unknown[]).filter((row) => isRecord(row) && row.item === item.id);
      const requirement = (key: string) => { const row = delivered.length === 1 && isRecord(delivered[0]) && Array.isArray(delivered[0].requirements) ? (delivered[0].requirements as unknown[]).find((value) => isRecord(value) && value.requirement === key) : undefined; return isRecord(row) && row.status === 'satisfied' && Array.isArray(row.claims) ? row.claims.filter((claim: unknown) => isRecord(claim) && isRecord(claim.statement)) : []; };
      const plans = requirement('plan').filter((claim: any) => isRecord(claim.statement.data) && claim.statement.verdict === undefined);
      const catalogs = requirement('commands_known').filter((claim: any) => claim.statement.verdict === 'pass' && isRecord(claim.statement.data) && Object.hasOwn(claim.statement.data, 'command_catalog'));
      if (plans.length !== 1 || catalogs.length !== 1) return refusal('workbook_context', `脚本编写运行里，用例 ${item.fields.autoid} 没有唯一受理的自动化用例和命令目录回执`, '先在脚本编写运行里让每个用例的要求都满足并被受理，再在 inputs.plan_result 填 {"run":"<该运行号>"}', [], '/inputs/plan_result');
      const data = (catalogs[0] as any).statement.data;
      planSet.push({ item: item.id, fields: { ...verifiedContext(item.fields.execution_context, data.execution_context), autoid: item.fields.autoid, title: item.fields.title, path: item.fields.path, priority: item.fields.priority, steps: item.fields.steps.map((step: { text: string }) => ({ text: step.text })), source_atoms: item.fields.source_atoms, expected_nodes: item.fields.expected_nodes }, plan: (plans[0] as any).statement.data, command_catalog: data.command_catalog ?? null, ...(item.fields.command_identities !== undefined ? { command_identities: item.fields.command_identities } : {}) });
    }
    if (frozenScope && (accepted.partitions.accepted as unknown[]).length !== items.length) {
      return refusal('workbook_context', `本次脚本合并运行选出 ${items.length} 条用例，所检查的脚本编写运行受理了 ${(accepted.partitions.accepted as unknown[]).length} 条，两次运行的 parameters.scope 或 parameters.exclude 不一致`, '脚本合并运行与脚本编写运行必须传入相同的 parameters.scope 和 parameters.exclude；若需更换范围，请重新用 start_run 开启新的脚本编写运行', [], excluded.size ? '/parameters' : '/parameters/scope');
    }
  }
  // The workbook of several cases is judged here, once, against all their plans (functions/workbook.ts), and the check of each case takes the outcome from the run. One case alone can be handed in with a plan that the run does
  // not know, so its check is given the workbook, packed: the Hub refuses an object of more than 8 MiB.
  const criteriaReview = {result:slotOf(inputs,'criteria_review')??null,run:slotOf(inputs,'criteria_review_run')??null}, manifestSha256 = typeof inventorySlot.sha256 === 'string' ? inventorySlot.sha256 : '';
  const judged = workbook && planSet !== null ? frozenWorkbook(workbook.model, planSet, { contract: contractRead.contract, profile: profileRead.profile, plan_run: String(parameters.plan_run), build: String(context.build), ...(together ? { whole: true as const } : {}) }, { bed_services: bed.services, manifest_sha256: manifestSha256, criteria_review: criteriaReview }) : null;
  const contents = workbook && judged === null ? packed({ model: compactModel(readWorkbookModel(workbook.model)!) }) : null;
  if (contents && contents.packed.length > WORKBOOK_FORMAT.max_contents_bytes) return refusal('workbook_input', `自动化用例 Excel 连同其中的自动化用例压缩后有 ${contents.packed.length} 字节，超过检查一条用例时能带的 ${WORKBOOK_FORMAT.max_contents_bytes} 字节`, '减少用例内的非必要内容，或把脑图拆成几份分别上传、各开一次运行（也可填 autoid 一次编一条）后重新生成；不能截断模型或拆掉要执行的行', [], '/inputs/workbook');
  const batchSize = DISPATCH.batch_items;
  const batches = batchesMeta;
  const batchNote = batches.length > 1 ? `；自动分 ${batches.length} 批（每批最多 ${batchSize} 条）` : '';
  const scopeNote = frozenScope ? `（按创建运行 scope 纳入 ${items.length} 条${excluded.size ? `，scope 里另有 ${excluded.size} 条由 exclude 排除` : ''}，另有 ${outOfScopeCases.length} 条未纳入本次范围）` : '';
  const message = `文档 ${documentId} 选出 ${items.length} 个用例（${read.rule_summary}）${scopeNote}${skipped}${batchNote}。配置声明决定检查依据：${profileRead.profile.synthetic ? '按合成合约检查' : '按发布的执行器合约检查'}，身份 ${contractRead.contract.pinned.identity.slice(0, 12)}；不证明在真实设备上跑得通。`;
  const docRef = (slot: Slot, fallback: string): string => {
    const ext = typeof slot.external === 'string' ? slot.external.replace(/^doc:doc:/, '').replace(/@[0-9a-f]{64}$/, '') : '';
    const name = (ext || fallback).replaceAll('@', '_').replace(/\s+/g, '_');
    const digest = typeof slot.sha256 === 'string' && /^[0-9a-f]{64}$/.test(slot.sha256)
      ? slot.sha256
      : createHash('sha256').update(JSON.stringify(slot.model)).digest('hex');
    return `${name}@${digest}`;
  };
  return {
    items,
    groups: [
      {
        kind: 'case-compile',
        projection_report: read.structure,
        recomposition_requested:recompositionRequested,
        criteria_review:criteriaReview,
        // How many cases the mind map has, and what of it is not compiled for want of a number of its own: the compile tells people (compile-flow.js, resultLine of delivery.ts).
        cases_in_map: read.cases.length, ...(read.cases.length > active.length ? { not_automated: read.cases.length - active.length } : {}),
        ...(unnumberedActive.length ? { unnumbered: unnumberedActive.length } : {}), ...(dupSkippedCases.length ? { repeated_numbers: { cases: dupSkippedCases.length, autoids: [...new Set(dupSkippedCases.map((c) => String(c.autoid)))].slice(0, 5) } } : {}),
        ...(frozenScope ? { scope: { words: frozenScope.words, cases: frozenScope.cases, out_of_scope: outOfScopeCases } } : {}),
        contract: docRef(contractSlot, 'contract'),
        manifest: docRef(inventorySlot, 'inventory'),
        profile: docRef(profileSlot, 'profile'),
        manifest_sha256: manifestSha256,
        bed: profileRead.profile.bed,
        ...(profileRead.profile.execution_contexts ? { execution_contexts: profileRead.profile.execution_contexts } : {}),
        ...(criteria.length ? { execution_criteria: criteria } : {}),
        ...(services.length ? { services } : {}),
        workbook: workbook ? { ...(judged ?? { contents }), sha256: workbook.sha256, source: `src:${workbook.sha256}` } : null,
        generation: { plan_run: parameters.plan_run ?? null, build: context.build ?? null, generator: WORKBOOK_FORMAT.generator },
        batches,
        leases: { now: typeof frozenLeases.now === 'string' ? frozenLeases.now : new Date(0).toISOString(), entries: withCaseAddresses(Array.isArray(frozenLeases.entries) ? frozenLeases.entries : [], bed, profileRead.profile) },
        case_rule: rule,
        marked_only: read.marked_only,
        rule_summary: read.rule_summary,
        message,
      },
    ],
    warnings,
  };
}

export default function project(input: unknown): unknown {
  try {
    return projectItems(input);
  } catch (error) {
    return refusal('internal_error', `投影函数内部出错：${error instanceof Error ? error.message : String(error)}`, '这是工作流的缺陷，请把输入交给工作流维护人');
  }
}
