import { executionCriteria, observationFor, unboundOriginals } from './runner-version.ts';
import { requiredContext } from './managed-sessions.ts';
import {recompositionGaps} from './recomposition.ts';
import {listed,listedEnglish,PLAN_DATA,refusalEnglish,refusalText} from './refusal-form.ts';
import {absentOnly} from './absent-only.ts';
import {checkBlockExpected} from './block-expected.ts';
import type {Told} from './block-checks.ts';
import {commandEchoIsolated,timesInCommand} from './block-runtime.ts';
import { numberCheck, numberSaid, numberSaidEnglish, rangeStandsIn } from './number-check.ts';
import BLOCK_TABLE from '../tables/blocks-format.json' with {type:'json'};
import {configuredExpectedSources} from './flat-expected.ts';
import {blockMeta,blockPointer,withoutModelIdentities} from './blocks.ts';
import {runtimeBlocks} from './block-runtime.ts';
import {readCommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
import {cellInput} from './cell-selection.ts';
import {labelOf} from './generated/vocabulary.ts';
import {planCommands} from './plan-commands.ts';
import { typedAuthorityGaps, authorityRecovery, typedAddressUses } from './typed-authority.ts';
import { authoredAddressTexts, writtenAddresses, type RunnerCovered, type UndoOfPlan } from './command-obligations.ts';
import { licensedAddressTexts, replacementSourceRefusal } from './replacement-source.ts';
import { parameterConfirms, positionalSlot } from './address-position.ts';
// Verify authored plans against original runner identities, runtime profile, manifest, and frozen lineage addresses.
import { quoteMatches } from './quote.ts';
import { encodeG, GSyntaxError } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { gOptions } from './generate.ts';
import { isRecord, markers, readObjectByRef, type Outcome, opened } from './text.ts';
import { parseRuntimeContract, runtimeMethod, type ParsedRuntimeContract, type RuntimeContract } from './runtime-contract.ts';
import { parseProfile, allowedCall, type ParsedProfile, type RuntimeProfile } from './profile.ts';
import { parseManifest, addressKey, addressRanges, type ManifestBed, type ParsedManifest } from './manifest.ts';
import { hostReaches, inBlindSegment, interfacesOf, namesBedNetwork, readAddress, runAddresses, serviceFacts, triggerTypesOf, type LeaseRow } from './bed.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { bindArguments, hasBalancedCommandText, hasSingleLineValue, hostProgramLine } from './binding.ts';
import { readonlyLinuxRefusal } from './readonly-linux.ts';
import {identityOf} from './typed-contract.ts';
import { replacedQuote } from './addresses.ts';
import { citedCriterion, type FrozenItemCriterion } from './subject.ts';
import { authorPath, authorStepCoverage, fidelityBrief, fidelityScope, fidelityProblems, fidelityState, isAdvice, stepPlaces, uncoveredAuthorStep, type FidelityScope } from './fidelity.ts';
interface CheckSubject {
  path?: string[];
  branch_notes?: unknown;
  source_atoms?: unknown;
  projection_unknowns?:string[];recomposition_requested?:boolean;recomposition?:any;recomposition_problem?:string;recomposition_waiting?:Record<string,unknown>;recomposition_late?:Record<string,unknown>;bed_services?:unknown;manifest_sha256?:string;criteria_review?:unknown;expected_nodes?:unknown; command_catalog?:unknown;command_identities?:unknown; execution_context?:unknown; item: string; location: string | null; data: unknown; contract: RuntimeContract | null; profile: RuntimeProfile | null; beds: ManifestBed[]; leases: LeaseRow[]; now: string; case_texts: string[]; criteria: FrozenItemCriterion[]; problems: Array<{ capacityExceeded?:boolean; document: string; pointer: string; message: string; english: string }> }
/** The documents a subject names, parsed. */
export interface CheckDocuments { contract: ParsedRuntimeContract; manifest: ParsedManifest; profile: ParsedProfile | null }
export function checkDocuments(subject: Record<string, unknown>, objects: unknown): CheckDocuments {
  const contract = parseRuntimeContract(readObjectByRef(objects, subject.contract)), manifest = parseManifest(readObjectByRef(objects, subject.manifest));
  return { contract, manifest, profile: contract.ok && manifest.ok ? parseProfile(readObjectByRef(objects, subject.profile), contract.contract, manifest.beds) : null };
}
function subjectOf(input: unknown, documents?: CheckDocuments): CheckSubject {
  const raw = isRecord(input) && isRecord(input.subject) ? input.subject : {};
  const { contract, manifest, profile } = documents ?? checkDocuments(raw, isRecord(input) ? input.objects : undefined);
  const from = (document: string, { pointer, message, english }: { pointer: string; message: string; english: string }) => ({ document, pointer, message, english });
  const problems = [...(!contract.ok ? contract.problems.map((v) => from('contract', v)) : []), ...(!manifest.ok ? manifest.problems.map((v) => from('inventory', v)) : []), ...(profile && !profile.ok ? profile.problems.map((v) => ({ ...from('profile', v),...(v.capacityExceeded?{capacityExceeded:true}:{}) })) : [])];
  return {
    path: authorPath(raw),
    ...(raw.branch_notes !== undefined ? { branch_notes: raw.branch_notes } : {}),
    source_atoms: raw.source_atoms,
    projection_unknowns:raw.projection_unknowns as string[],recomposition_requested:raw.recomposition_requested===true,recomposition:raw.recomposition,recomposition_problem:typeof raw.recomposition_problem==='string'?raw.recomposition_problem:undefined,...(isRecord(raw.recomposition_waiting)?{recomposition_waiting:raw.recomposition_waiting}:{}),...(isRecord(raw.recomposition_late)?{recomposition_late:raw.recomposition_late}:{}),bed_services:raw.bed_services,manifest_sha256:typeof raw.manifest_sha256==='string'?raw.manifest_sha256:undefined,criteria_review:raw.criteria_review, expected_nodes:raw.expected_nodes,command_catalog:opened(raw.command_catalog),command_identities:raw.command_identities,execution_context:raw.execution_context,problems, criteria: Array.isArray(raw.criteria) ? raw.criteria as FrozenItemCriterion[] : [], case_texts: Array.isArray(raw.case_texts) ? raw.case_texts.filter((v): v is string => typeof v === 'string') : [], item: typeof raw.item === 'string' ? raw.item : '', location: typeof raw.location === 'string' ? raw.location : null, data: raw.data, contract: contract.ok ? contract.contract : null, profile: profile?.ok ? profile.profile : null, beds: manifest.ok ? manifest.beds : [], leases: Array.isArray(raw.leases) ? raw.leases as LeaseRow[] : [], now: typeof raw.now === 'string' ? raw.now : new Date(0).toISOString() };
}
const TIER = 'blocking' as const;
function support(s: CheckSubject, statement: string, data?: Record<string, unknown>): Outcome { return { verdict: 'pass', statement: statement + markers(s.profile?.synthetic === true, s.contract ?? undefined), grounds: s.location ? [s.location] : [], tier: TIER, item: s.item, ...(data ? { data } : {}) }; }
/** statement is for the people who read the check on the Hub, english for the model that writes the plan: null where every gap in data.problems has its own, and in a check that the self-check of the writer does not run. */
function refute(s: CheckSubject, code: string, statement: string, english: string | null, pointer: string, data?:Record<string,unknown>): Outcome { const all = english === null ? data : { ...data, english }; return { verdict: 'fail', code: `case-compile.${code}`, statement: statement + markers(s.profile?.synthetic === true, s.contract ?? undefined), grounds: s.location ? [s.location] : [], tier: TIER, item: s.item, pointer, ...(all?{data:all}: {}) }; }
function prerequisites(s: CheckSubject): Outcome[] | null {
  if (s.problems.some(problem=>problem.capacityExceeded))return s.problems.filter(problem=>problem.capacityExceeded).map(problem=>refute(s,'bed_unknown',problem.message,problem.english,'/profile'+problem.pointer));
  if (s.contract && s.profile) return null;
  const details = s.problems.map((v) => `${v.document}${v.pointer}：${v.message}`);
  const statement = `这一条在等某一步：冻结输入无法重算，缺少可检查的 ${[...new Set(s.problems.map((v) => v.document))].join('、')}；等管理员按这些文档和指针修复并重新绑定后，开始新运行重算。${details.slice(0, 5).join('；')}；在等的那一步完成之前不证明在真实设备上跑得通。`;
  return [{ verdict: 'inconc', missing: '尚未取得本检查所需的事实：' + (statement), reason: 'missing_input', statement, grounds: [], tier: TIER, item: s.item, data: { problems: s.problems, waiting_for: { step: '管理员按这些文档和指针修复并重新绑定，开始新运行', documents: [...new Set(s.problems.map((v) => v.document))] } } }];
}
// The English of a slot problem is whole in itself: the model that writes a plan is told not to read slots.schema.json, where the Chinese text sends its readers.
function slotsOf(s: CheckSubject): { slots: PlanSlots; errors: null } | { slots: null; errors: Outcome[] } {
  const read = readSlots(s.data);
  return read.ok ? { slots: read.slots, errors: null } : { slots: null, errors: read.problems.map((v) => refute(s, v.pointer.includes('/quote') ? 'expect_without_source' : 'slots_invalid', `槽位 ${v.pointer}：${v.message}；${v.fix??'按 slots.schema.json 的形状修正'}`, v.english, `/data${v.pointer}`)) };
}
function awaitingRecomposition(s: CheckSubject): Outcome | null {
  if (s.recomposition) return null;
  const waiting = s.recomposition_waiting, marker = s.recomposition_late;
  if (!waiting && !(marker && s.recomposition_problem === undefined)) return null;
  const text = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;
  const known = text(waiting?.run) ?? text(marker?.run), run = known ?? '（未知）', result = text(waiting?.result), item = text(waiting?.item), state = text(waiting?.state);
  const accepted = `重组运行 ${run} 最近受理的结果 ${result === undefined ? '' : `${result.slice(0, 16)}… `}`;
  const runEnglish = known ?? '(unknown)', acceptedEnglish = `the result that was accepted last in recomposition run ${runEnglish}${result === undefined ? '' : ` (${result.slice(0, 16)}…)`}`;
  const seen: Told = waiting === undefined ? { message: '这次检查没有拿到 Hub 为这一条取的重组结果（条目没有 late 覆盖值：本地检查时运行目录里缺 late.json，先用 refresh-late.ts 取）', english: 'no recomposition result that the Hub fetched for this item (the item has no late value: in a local check late.json is missing in the run directory; fetch it with refresh-late.ts first)' }
    : state === 'no_result' ? { message: `重组运行 ${run} 还没有已受理提交（Hub 本次检查时取的${text(waiting.missing) ? `，Hub 的答复：${waiting.missing}` : ''}）`, english: `no accepted submission in recomposition run ${runEnglish} yet (as the Hub read it for this check${text(waiting.missing) ? `; the Hub answered: "${waiting.missing}"` : ''})` }
    : state === 'partial' ? { message: `${accepted}里这一条的记录 status 为 partial`, english: `a record of this item with status partial in ${acceptedEnglish}` }
    : state === 'uncovered' ? { message: `${accepted}里没有这一条的 record 要求`, english: `no record requirement of this item in ${acceptedEnglish}` }
    : { message: `${accepted}里这一条的 record 要求 status 为 ${state ?? '（未知）'}`, english: `a record requirement of this item with status ${state ?? '(unknown)'} in ${acceptedEnglish}` };
  const autoid = text(waiting?.autoid) ?? s.item;
  const statement = refusalText({
    what: `用例 ${autoid} 的重组记录还没有被 Hub 受理，这一条的自动化用例先不检查`,
    place: `inputs.recomposition_result → 重组运行 ${run} 的条目 ${item ?? '（这条用例在重组运行里的条目）'}（要求 record）`,
    seen: seen.message,
    allowed: ['record 要求已满足', '记录 status 为 pass'],
    next: `等这一条在重组运行 ${run} 单条提交并被受理后，原样重新提交这份自动化用例，不用新建脚本编写运行；${run} 已被别的重组运行取代或已放弃时，用 open-compile 重建脚本编写运行`,
  });
  const english = refusalEnglish({
    what: `the Hub has not accepted the recomposition record of case ${autoid} yet, so this plan is not checked for now`,
    place: `inputs.recomposition_result, item ${item ?? '(the one of this case)'} of recomposition run ${runEnglish} (requirement record)`,
    seen: seen.english,
    allowed: ['a satisfied record requirement', 'a record with status pass'],
    next: `when this item has been submitted alone in recomposition run ${runEnglish} and accepted, submit this plan again as it is, without a new plan run; where another recomposition run has replaced ${runEnglish}, or it was given up, build the plan run again with open-compile`,
  });
  return { verdict: 'inconc', reason: 'awaiting_step', missing: statement, statement, grounds: [], tier: TIER, item: s.item, data: { waiting_for: { step: 'recomposition_accepted', run, ...(item !== undefined ? { item } : {}), ...(state !== undefined ? { state } : {}), ...(result !== undefined ? { result } : {}) }, english } };
}
const requiredFor = (s: CheckSubject, slots: PlanSlots) =>
  requiredContext(s.execution_context,s.recomposition,s.profile?.execution_contexts,slots.steps,{contract:s.contract!,profile:s.profile!,path:s.path,sourceAtoms:s.source_atoms,bedServices:s.bed_services,executionRequirements:slots.execution_requirements});
function typedPrerequisites(s: CheckSubject, slots: PlanSlots, covered?: RunnerCovered[], undosOfPlan?: UndoOfPlan[], priorRemovals?: string[]): Outcome[] | null {
  const awaiting=awaitingRecomposition(s);if(awaiting)return [awaiting];
  const recomposition=recompositionGaps(slots,s.recomposition,{item:s.item});
  // The projection froze its own words, and the reason why a record cannot be taken is the Hub's: both are quoted.
  const gaps0:Told[]=[...(s.projection_unknowns??[]).map(unread=>({message:unread,english:`the projection of the original left this undecided: "${unread}"`})),
    ...(s.recomposition_requested&&!s.recomposition?[s.recomposition_problem?{message:`重组记录不可受理：${s.recomposition_problem}；改正绑定后新建脚本编写运行`,english:`the recomposition record cannot be taken: "${s.recomposition_problem}"; correct the binding, then start a new plan run`}
      :{message:'缺可受理的重组记录：绑定的重组运行与结果没有通过检查；recomposition_run 绑重组运行记录，recomposition_result 绑重组运行号，新建脚本编写运行',english:'there is no recomposition record to take: the bound recomposition run and its result did not pass the check; bind the record of the recomposition run to recomposition_run and its run number to recomposition_result, then start a new plan run'}]:[]),
    ...recomposition.filter(i=>i.verdict==='inconc').map(i=>({message:i.message,english:i.english}))];
  const invalidRecomposition=recomposition.filter(i=>i.verdict==='fail');
  if(invalidRecomposition.length)return [refute(s,'slots_invalid',invalidRecomposition.map(i=>i.message).join('；'),invalidRecomposition.map(i=>i.english).join('; '),'/data/recomposition')];
  const waiting=gaps0.map(i=>i.message).join('；');
  if(gaps0.length)return [{verdict:'inconc',reason:'missing_input',missing:waiting,statement:waiting,grounds:[],tier:'blocking',item:s.item,data:{english:gaps0.map(i=>i.english).join('; ')}}];
  // Model identity proposals belong to commands_known, not shared contract prerequisites.
  const plan=withoutModelIdentities(slots);
  const localCovered = covered ?? [];
  const gaps = typedAuthorityGaps(s.contract!, s.profile!, plan,s.command_identities,s.command_catalog,s.case_texts,s.manifest_sha256,s.bed_services,localCovered,requiredFor(s,plan),s.source_atoms,undosOfPlan,priorRemovals);
  if (!gaps.length) return null;
  const cleanup = s.contract!.cleanup;
  const cleanupText = runnerCleanupText(s.contract!, localCovered);
  const cleanupData = cleanup && localCovered.length ? { runner_cleanup: { source: cleanup.source, sha256: cleanup.sha256, pinned: cleanup.pinned, ...(cleanup.order ? { order: cleanup.order } : {}), covered: localCovered } } : {};
  const refuteGaps = gaps.filter((gap) => gap.verdict === 'fail');
  const unknownGaps = gaps.filter((gap) => gap.verdict !== 'fail');
  if (refuteGaps.length && !unknownGaps.some((gap) => gap.document === 'blocks')) {
    const first = refuteGaps[0]!;
    const pointer = first.requested !== undefined || blockMeta(slots) && first.pointer.startsWith('/blocks/') ? '/data' + first.pointer : '/data';
    return [refute(s, 'method_forbidden', authorityRecovery(gaps) + cleanupText, null, pointer, { problems: gaps, obligations: gaps.flatMap((gap) => (gap.obligation ? [gap.obligation] : [])), ...cleanupData })];
  }
  const outcomes: Outcome[] = [];
  if (refuteGaps.length) {
    const first = refuteGaps[0]!;
    const pointer = first.requested !== undefined || blockMeta(slots) && first.pointer.startsWith('/blocks/') ? '/data' + first.pointer : '/data';
    outcomes.push(refute(s, 'method_forbidden', authorityRecovery(refuteGaps) + cleanupText, null, pointer, { problems: refuteGaps, obligations: refuteGaps.flatMap((gap) => (gap.obligation ? [gap.obligation] : [])), ...cleanupData }));
  }
  if (unknownGaps.length) {
    const missing = authorityRecovery(unknownGaps) + (refuteGaps.length ? '' : cleanupText);
    outcomes.push({ verdict: 'inconc', reason: 'missing_input', missing, statement: missing, grounds: s.location ? [s.location] : [], tier: TIER, item: s.item, data: { problems: unknownGaps, ...cleanupData } });
  }
  return outcomes;
}
/** What the runner's own cleanup discharges (decision 112), with its source, rule and how far its digest is pinned. */
function runnerCleanupText(contract: RuntimeContract, covered: readonly RunnerCovered[]): string {
  const c = contract.cleanup;
  if (!c || covered.length === 0) return '';
  const listed = covered.slice(0, 5).map((row) => `${row.object} 的“${row.line}”（规则 ${row.rule + 1}${row.source_line !== null ? `，${c.source} 第 ${row.source_line} 行` : ''}，前缀“${row.prefix}”${row.clears?.length ? `，触发 ${row.clears.map((cmd) => `“${cmd}”`).join('、')}` : ''}）`).join('、');
  const pinned = c.pinned ? '原执行器规则的源文件摘要表记了同一摘要' : '原执行器规则的源文件摘要表里没有这个文件，摘要只是 Hub 侧声明，跳转机上的字节未检查';
  const tailText = c.order?.tail.length ? `；${c.order.tail.map((t) => `“${t}”`).join('、')} 放在清理末尾` : '';
  const beforeText = c.order?.before.length ? `；顺序约束：${c.order.before.map(([a, b]) => `“${a}”先于“${b}”`).join('、')}` : '';
  return `；其中 ${covered.length} 条配置命令由执行器自己清理，不要求逆命令（规则 ${c.source}@${c.sha256.slice(0, 12)}：自第 2 条用例开始前及整本关闭连接时，按清配对象（${c.objects.join('、')}）上发出的配置命令行逐条比前缀、第一条命中即用${tailText}${beforeText}；${pinned}）：${listed}${covered.length > 5 ? ` 等 ${covered.length} 条` : ''}`;
}
/** The commands that the product gives no undo for, each with the one that the plan gives. That it really undoes the command is not known here, and is not said to be. */
export function undosOfPlanText(all: readonly UndoOfPlan[]): string {
  const rows = all.filter((row) => row.made_on === undefined), peers = all.filter((row) => row.made_on !== undefined), more = (n: number): string => (n > 5 ? ` 等 ${n} 条` : '');
  return (rows.length ? `；产品没有给出 ${rows.length} 条配置命令的撤销命令，用的是自动化用例自己给出的，程序没有检查它是否真的撤销了这条配置：${rows.slice(0, 5).map(({ object, line, undo }) => `${object} 的“${line}”用“${undo}”`).join('；')}${more(rows.length)}` : '')
    + (peers.length ? `；${peers.length} 条撤销命令收回的是自动化用例在另一台设备上建立或设置的，程序没有检查这台设备上有没有：${peers.slice(0, 5).map(({ object, line, undo, made_on }) => `${object} 的“${undo}”（“${line}”是在 ${made_on} 上执行的）`).join('；')}${more(peers.length)}` : '');
}
/** How device commands are authorised (decision 114): by the locked command tree except the declared destructive commands. */
function destructiveText(contract: RuntimeContract): string {
  const d = contract.destructive;
  if (!d) return '';
  const parts = [d.exact.length ? `命令 ${d.exact.join('、')}` : '', d.prefixes.length ? `${d.prefixes.join('、')} 及其下的命令` : '', d.segments.length ? `路径里带 ${d.segments.join('、')} 的命令` : ''].filter(Boolean).join('；');
  return `；设备命令按锁定命令树放行，只拒执行器规则声明的破坏性命令（${d.source}@${d.sha256.slice(0, 12)}：${parts}）`;
}
export function checkContractShape(input: unknown): Outcome[] { return contractShape(subjectOf(input)); }
function contractShape(s: CheckSubject): Outcome[] {
  const missing = prerequisites(s); if (missing) return missing;
  const read = slotsOf(s); if (read.errors) return read.errors;
  const covered: RunnerCovered[] = [], undosOfPlan: UndoOfPlan[] = [], priorRemovals: string[] = [];
  const unverified = typedPrerequisites(s, read.slots, covered, undosOfPlan, priorRemovals); if (unverified) return unverified;
  const catalogLexer = readCommandPolicy(isRecord(s.command_catalog) ? s.command_catalog.policy : undefined)?.lexer;
  const out: Outcome[] = [];
  for (const [i, step] of read.slots.steps.entries()) {
    const at = `/data/steps/${i}`; const beforeStep=out.length;
    const method = runtimeMethod(s.contract!, step.object, step.method);
    if (!method) { out.push(refute(s, 'method_forbidden', `第 ${i + 1} 步不是执行器规则启用的组合`, `${step.object}.${step.method} is no combination that the runner contract enables`, at)); continue; }
    const allowed=allowedCall(s.profile!,step.object,step.method);if(!allowed){out.push(refute(s,'method_not_allowed','该启用组合当前未开；换用配置已开放的组合。扩展角色须由集成者另写一页、重新发布后新建运行',`${step.object}.${step.method} is enabled, but not open now: use a combination that the profile opens. For more roles an integrator writes another page and publishes it, and then a new run is started`,at,{unassigned_parameters:method.parameters.map(p=>p.name)}));continue;}
    if (Object.values(allowed.parameters).some((role) => role === 'literal_assertion')) { out.push(refute(s, 'assertion_in_steps', '断言写入 expects，带引文和 after', 'an assertion is written into expects, with its quote and `after`', at)); continue; }
    const bound = bindArguments(method, step, at);
    for (const v of bound.problems) out.push(refute(s, v.code, `第 ${i + 1} 步：${v.message}`, v.english, v.pointer));
    for (const v of bound.values) {
      if (method.parameters.some((param) => param.name === v.name && param.redacted)) continue;
      const role = allowed.parameters[v.name];
      if (!Object.hasOwn(allowed.parameters, v.name)) { out.push(refute(s, 'param_unassigned', `参数 ${v.name} 在已开放组合中没有角色；去掉该参数或换用配置已开放的组合。集成者补角色后重新发布、新建运行`, `the parameter ${v.name} has no role in this open combination: remove the parameter, or use a combination that the profile opens. For the role an integrator adds it and publishes again, and then a new run is started`, v.pointer)); continue; }
      if ((role === 'device_cli' || role === 'host_shell' || role === 'device_readonly_shell') && typeof v.value !== 'string') { out.push(refute(s, 'param_value', '命令角色必须是单行文字', 'the value of a command role has to be one line of text', v.pointer)); continue; }
      if (role === 'wait') {
        const limit = s.profile!.max_wait_seconds ?? 0, inKeywords = v.pointer.includes('/keywords/') && Object.values(allowed.parameters).every((one) => one === 'wait');
        if (inKeywords) out.push(refute(s, 'wait_value', '等待的秒数写在 args 里，不写在 keywords 里', `the seconds of ${step.object}.${step.method} stand in args, not in keywords`, v.pointer));
        else if (!/^[0-9]+$/.test(String(v.value)) || Number(v.value) < 1 || Number(v.value) > limit) out.push(refute(s, 'wait_value', `等待的秒数是 1 到 ${limit} 的整数，这里是 ${JSON.stringify(v.value)}`, `a wait is a whole number of seconds from 1 to ${limit}, in digits, and this is ${JSON.stringify(v.value)}`, v.pointer));
      }
      if ((role === 'device_cli' || role === 'host_shell' || role === 'device_readonly_shell') && !hasBalancedCommandText(String(v.value), role === 'device_cli' ? catalogLexer : undefined) && !bound.problems.some((problem) => problem.code === 'param_value' && problem.pointer === v.pointer)) out.push(refute(s, 'param_value', '声明为命令的值须符合原文 POSIX 子集：引号成对且不能以反斜杠结尾；不正规化字形', 'a value that is declared as a command has to follow the POSIX subset as it is written: every quote is closed, and it does not end with a backslash. No character is replaced by a similar one', v.pointer));
      if (role === 'device_readonly_shell') {
        const roProblem = readonlyLinuxRefusal(String(v.value));
        if (roProblem) out.push(refute(s, 'param_value', roProblem.message, roProblem.english, v.pointer));
      }
    }
    if(out.length===beforeStep)try { encodeG(step,gOptions(step.object,step.method,s.contract!,s.profile!)); } catch(error) { if(error instanceof GSyntaxError)out.push(refute(s,'param_value',`G 写法 ${error.rule}：${error.message}；修正该步骤后自动重核`,`column G cannot take this call (${error.rule}): ${error.english}; the step is checked again when it is corrected`,at+'/G')); else throw error; }
  }
  // The report names those of the first kind for a command without an undo of the product (undosOf of delivery.ts).
  const cleanup = s.contract!.cleanup, own = undosOfPlan.filter((row) => row.made_on === undefined);
  return out.length ? out : [support(s, `${read.slots.steps.length} 步调用符合启用的执行器规则，${read.slots.steps.some(cellInput)?'参数角色、签名和单格回填格式已检查；单格实际值在测试执行时取得':'参数角色、签名和值规则均已检查'}${runnerCleanupText(s.contract!, covered)}${undosOfPlanText(undosOfPlan)}${destructiveText(s.contract!)}`, { runtime_version: s.contract!.runtimeVersion, contract_sha256: s.contract!.pinned.identity, ...(priorRemovals.length ? { prior_removals: priorRemovals } : {}), ...(own.length ? { undos_of_plan: own } : {}), ...(own.length < undosOfPlan.length ? { undos_elsewhere: undosOfPlan.filter((row) => row.made_on !== undefined) } : {}), ...(cleanup && covered.length ? { runner_cleanup: { source: cleanup.source, sha256: cleanup.sha256, pinned: cleanup.pinned, ...(cleanup.order ? { order: cleanup.order } : {}), covered } } : {}) })];
}
const ONE_TO_ONE = 'a replacement has to map one address to one address of the same declared family, by their numeric values';
const UNREACHABLE = 'the environment cannot be reached, and this workbook will not run its test.', BLIND = 'The address is on a blind segment, one without a trigger device';
/** The two texts on an address that nobody has. unwritten: it is not the author's either. */
function unownedAddress(s: CheckSubject, bed: ManifestBed, address: string, unwritten: boolean): [statement: string, english: string] {
  const family = addressKey(address)!.split(':')[0]!, own = addressRanges(runAddresses(bed, s.leases, s.now).filter((one) => addressKey(one)?.startsWith(family))), some = own.length > 0;
  return [`测试环境里没有机器使用地址 ${address}，它不是本次运行可以给虚拟服务和浮动 IP 用的 ${family} 地址（${some ? listed(own) : '本次运行没有这样的地址'}）${unwritten ? '，也不是作者在步骤或预期结果里写的地址（作者写的地址照原值保留并披露，只拒自动化用例自己改出来的）' : ''}。下一步：换用${some ? '这些地址中的一个，或者' : ''}被测设备在有触发设备的网段上的接口地址`,
    `No machine of the environment has the address ${address}, ${unwritten ? '' : 'and '}it is none of the ${family} addresses that this run may use for virtual services and floating addresses (${some ? listedEnglish(own) : 'this run has none'})${unwritten ? ', and the author did not write it in the steps or the expected results (an address that the author wrote is kept as it is and disclosed; only one that the plan made is refused)' : ''}. Next: use ${some ? 'one of those addresses, or ' : ''}an interface address of a device under test on a segment that has a trigger device`];
}
function useMeasured(slots: PlanSlots, row: { slot: string; to: string }): boolean {
  return parameterConfirms(slots, row.slot, row.to);
}
export function checkAddresses(input: unknown): Outcome[] { return plannedAddresses(subjectOf(input)); }
function plannedAddresses(s: CheckSubject): Outcome[] {
  const missing = prerequisites(s); if (missing) return missing;
  const read = slotsOf(s); if (read.errors) return read.errors;
  const unverified = typedPrerequisites(s, read.slots); if (unverified) return unverified;
  const slots = read.slots; const bed = s.beds.find((v) => v.name === slots.bucket);
  const triggerTypes = triggerTypesOf(s.profile!.trigger_types);
  if (!bed || bed.name !== s.profile!.bed) return [refute(s, 'bed_unknown', 'bucket 必须是测试环境配置选定的清单测试环境', 'bucket has to be the test environment of the inventory that the profile selects', '/data/bucket')];
  const out:Outcome[]=[];
  const uses=typedAddressUses(s.contract!,s.profile!,slots,s.command_catalog,requiredFor(s,slots));
  const sourceIdentities=Array.isArray(s.command_identities)?s.command_identities:[];
  const catalogLexer=readCommandPolicy(isRecord(s.command_catalog)?s.command_catalog.policy:undefined)?.lexer;
  // The author's own addresses (decision 115, as SyntheticReference): parsed from the case's command lines by the locked tree.
  const authoredTexts=authoredAddressTexts(s.command_catalog,Array.isArray(s.case_texts)?s.case_texts as string[]:[]);
  const authored=new Set(authoredTexts.keys());
  // Decision 245: an address is the author's wherever the author wrote it in the steps and expectations of the case. One the author's command
  // carries inside a string parameter, or the author's sentence names, is not among the tree's address parameters: the text is read for it.
  const written=writtenAddresses(Array.isArray(s.case_texts)?s.case_texts as string[]:[]);
  const authorWrote=(value:string):boolean=>{const key=addressKey(value);return key!==null&&(authored.has(key)||written.has(key));};
  // Any address the author wrote may be replaced, and the plan says so. Where only those of the author's commands and those the recomposition named (decision 228) were taken, a writer that named
  // the address of a sentence was refused, took the name out, and the exchange was made without a word.
  const licensedTexts=licensedAddressTexts(isRecord(s.recomposition)&&isRecord(s.recomposition.record)?s.recomposition.record:s.recomposition,Array.isArray(s.case_texts)?s.case_texts as string[]:[]);
  const sourceValues=new Set([...sourceIdentities.flatMap(raw=>{const i=identityOf(raw,catalogLexer);return i?i.parameters.flatMap(p=>p.parsed.kind==='address'&&(p.parsed.value.kind==='ipv4'||p.parsed.value.kind==='ipv6')?[addressKey(p.parsed.value.value)]:[]):[];}),...authored,...written.keys(),...licensedTexts.keys()]);
  const allowedSources=():string[]=>{
    const texts=new Map<string,string>();
    for(const raw of sourceIdentities){const i=identityOf(raw,catalogLexer);if(i)for(const p of i.parameters)if(p.parsed.kind==='address'&&(p.parsed.value.kind==='ipv4'||p.parsed.value.kind==='ipv6')){const written=String(p.parsed.value.value),key=addressKey(written);if(key&&!texts.has(key))texts.set(key,written);}}
    for(const [key,written] of authoredTexts)if(!texts.has(key))texts.set(key,written);
    for(const [key,text] of [...written,...licensedTexts])if(!texts.has(key))texts.set(key,text);
    return [...texts.values()];
  };
  const kept:string[]=[];
  const from=new Set<string>(),to=new Set<string>();
  const record=isRecord(s.recomposition)&&isRecord(s.recomposition.record)?s.recomposition.record:s.recomposition;
  const refuseUse=(fromText:string,toText:string,at:string,place:string)=>{
    const source=addressKey(fromText),target=addressKey(toText);
    if(!source||!target||source.split(':')[0]!==target.split(':')[0]){out.push(refute(s,'replacement_invalid','替换必须是同一声明地址族的一一对应数值映射',ONE_TO_ONE,at));return;}
    if(!sourceValues.has(source)){const told=replacementSourceRefusal({replacement:{case:fromText,bed:toText},index:0,allowed:allowedSources(),record,catalog:s.command_catalog,place});out.push(refute(s,'replacement_invalid',told.message,told.english,at));}
    // Where every command that has it gives it its mask, a network of the environment takes the place of a network of the author, and no machine has to have it (namesBedNetwork).
    const places=uses.filter(use=>addressKey(String(use.value))===target);
    if(places.length&&places.every(use=>namesBedNetwork(bed,String(use.value),use.mask)))return;
    if(readAddress(bed,s.leases,s.now,toText).kind==='off_bed')out.push(refute(s,'address_off_bed',...unownedAddress(s,bed,toText,false),at));
    else if(inBlindSegment(bed,toText,triggerTypes))out.push(refute(s,'environment_unreachable','环境不可达，这份自动化用例 Excel 不会执行测试。该地址落在没有触发设备的盲网段。下一步：把自动化用例的地址改到有触发设备的网段，或在该网段补一台触发设备后重新冻结清单再编译',`${UNREACHABLE} ${BLIND}. Next: move the address of the plan to a segment that has a trigger device, or add a trigger device to this segment, freeze the inventory again and compile then`,at));
  };
  const checked=new Set<string>();
  for(const [i,replacement]of slots.replacements.entries()){
    const source=addressKey(replacement.case),target=addressKey(replacement.bed),at='/data/replacements/'+i;
    if(!source||!target||from.has(source)||to.has(target)||source.split(':')[0]!==target.split(':')[0])out.push(refute(s,'replacement_invalid','替换必须是同一声明地址族的一一对应数值映射',ONE_TO_ONE,at));
    if(source&&target&&source!==target&&slots.replacements.some((other,j)=>j!==i&&addressKey(other.case)===target))out.push(refute(s,'replacement_invalid','替换映射不能形成链或环','the replacements may not form a chain or a ring',at));
    if(source)from.add(source);if(target)to.add(target);
    refuseUse(replacement.case,replacement.bed,at,`${PLAN_DATA}/replacements/${i}`);
    if(source&&target)checked.add(`${source}\0${target}`);
  }
  for(const [i,row] of (slots.recomposition?.rebindings??[]).entries()){
    const at='/data/recomposition/rebindings/'+i;
    if(!useMeasured(slots,row))continue;
    const source=addressKey(row.from),target=addressKey(row.to);
    if(source&&target&&checked.has(`${source}\0${target}`))continue;
    if(source&&target&&source!==target&&(slots.recomposition?.rebindings??[]).some((other,j)=>j!==i&&useMeasured(slots,other)&&addressKey(other.from)===target))out.push(refute(s,'replacement_invalid','替换映射不能形成链或环','the replacements may not form a chain or a ring',at));
    refuseUse(row.from,row.to,at,`${PLAN_DATA}/recomposition/rebindings/${i}`);
  }
  for(const use of uses){
    if(use.value===null){
      const statement='本次检查未取得单格的实际地址值，不能按原有规则检查测试环境范围；下一步由编写模型提供可按原规则检查的明确地址，再重检。';
      out.push({verdict:'inconc',reason:'missing_input',missing:statement,statement,grounds:s.location?[s.location]:[],tier:TIER,item:s.item,pointer:use.pointer,data:{typed_position:use,english:'this check does not have the address that the cell will hold, so the usual rule cannot tell whether it is on the test environment. Next: write an explicit address that this rule can check, then check again'}});continue;
    }
    if(use.kind!=='ipv4'&&use.kind!=='ipv6')continue;
    // A role that says the address is not on the environment is not checked; a missing use is checked like a member (decision 115).
    if(use.bed_member===false)continue;
    const value=String(use.value),key=addressKey(value);
    const declared=key!==null&&(slots.replacements.some(r=>addressKey(r.case)===key&&addressKey(r.case)!==addressKey(r.bed))||(slots.recomposition?.rebindings??[]).some(r=>addressKey(r.from)===key&&addressKey(r.from)!==addressKey(r.to)));
    if(declared)out.push(refute(s,'replacement_missing','声明地址位置仍保留替换前的值','this declared address position still has the value from before the replacement',use.pointer));
    // The destination of a route is a network: written with its mask it is on the environment when it shares addresses with a segment of it.
    if(namesBedNetwork(bed,value,use.mask))continue;
    const off=readAddress(bed,s.leases,s.now,value).kind==='off_bed',blind=!off&&inBlindSegment(bed,value,triggerTypes);
    if(!off&&!blind)continue;
    // As the reference implementation does: an address the author wrote is kept and disclosed; only one the plan made up is refused.
    if(authorWrote(value)){if(!kept.includes(value))kept.push(value);continue;}
    if(off)out.push(refute(s,'address_off_bed',...unownedAddress(s,bed,value,true),use.pointer));
    else out.push(refute(s,'environment_unreachable','环境不可达，这份自动化用例 Excel 不会执行测试。该地址落在没有触发设备的盲网段，也不是作者在步骤或预期结果里写的地址。下一步：把自动化用例的地址改到有触发设备的网段，或用作者在步骤或预期结果里写的地址，或在该网段补一台触发设备后重新冻结清单再编译',`${UNREACHABLE} ${BLIND}, and the author did not write it in the steps or the expected results. Next: move the address of the plan to a segment that has a trigger device, or use an address that the author wrote in the steps or the expected results, or add a trigger device to this segment, freeze the inventory again and compile then`,use.pointer));
  }
  for(const [index,step]of slots.steps.entries()){
    const host=s.profile!.hosts.find(h=>h.object===step.object&&h.method===step.method);
    const entry=host?runtimeMethod(s.contract!,step.object,step.method):undefined,a=entry?.authority;
    if(!host||!entry||!a||!slots.expects.some(e=>e.after===index+1))continue;
    for(const v of bindArguments(entry,step,blockMeta(slots)&&step.origin?'/data'+step.origin:`/data/steps/${index}`).values){
      if(a.parameters[v.name]?.role!=='host_shell')continue;
      for(const effect of a.effects)for(const address of hostProgramLine(effect.allowed_programs,String(v.value),cellInput(step)&&v.pointer.endsWith('/args/0'))?.addresses??[]){
        if(hostReaches(bed,host.device,address)!==false)continue;
        const reaching=s.profile!.hosts.filter(h=>hostReaches(bed,h.device,address)===true),interfaces=interfacesOf(bed,host.device);
        const key=addressKey(address);
        if(key&&authored.has(key)&&!reaching.length){if(!kept.includes(address))kept.push(address);continue;}
        out.push(refute(s,'driver_no_path',`查询发不到目标：${step.object}.${step.method} 在清单设备 ${host.device} 上执行，它的接口（${interfaces.join('、')||'清单未列'}）都不在 ${address} 所在网段，清单也没有声明路由；这一步的输出被断言读取，测试执行只会超时或网络不可达。下一步：改由与 ${address} 同网段的主机发起（${reaching.map(h=>`${h.object}.${h.method}（${h.device}）`).join('、')||'清单里没有这样的主机'}），或把目标换成 ${host.device} 所在网段上的被测设备接口地址`,
          `the query does not reach its target: ${step.object}.${step.method} runs on ${host.device} of the inventory, no interface of which (${interfaces.join(', ')||'the inventory lists none'}) is on the segment of ${address}, and the inventory declares no route. An assertion reads the output of this step, so the test execution can only time out or find the network unreachable. Next: send the query from a host on the segment of ${address} (${reaching.map(h=>`${h.object}.${h.method} on ${h.device}`).join(', ')||'the inventory has no such host'}), or take as its target an interface address of a device under test on a segment of ${host.device}`,v.pointer));
      }
    }
  }
  const extractStepIps = (step: { args: unknown[]; keywords?: Record<string, unknown> }): Array<{ ip: string; key: string; pointerSuffix: string }> => {
    const found: Array<{ ip: string; key: string; pointerSuffix: string }> = [];
    const scanText = (text: string, suffix: string) => {
      for (const m of text.matchAll(/(?<![0-9.])\d{1,3}(?:\.\d{1,3}){3}(?![0-9.])/g)) {
        const key = addressKey(m[0]);
        if (key) found.push({ ip: m[0], key, pointerSuffix: suffix });
      }
      for (const m of text.matchAll(/\[([0-9a-fA-F:.]+)\]/g)) {
        const key = addressKey(m[1]!);
        if (key) found.push({ ip: m[1]!, key, pointerSuffix: suffix });
      }
    };
    step.args.forEach((v, idx) => { if (typeof v === 'string' && v) scanText(v, `args/${idx}`); });
    for (const [k, v] of Object.entries(step.keywords ?? {})) if (typeof v === 'string' && v) scanText(v, `keywords/${k}`);
    return found;
  };
  const bedServiceRows = Array.isArray(s.bed_services) ? s.bed_services.filter(isRecord) : [];
  const seatDeviceOf = (object: string): string | undefined => s.profile!.seats.find((seat) => seat.object === object)?.device;
  for (const req of slots.execution_requirements ?? []) {
    const step = slots.steps[req.after - 1];
    if (!step || step.input_register) continue;
    const rule = observationFor(s.profile!, step, req.criterion);
    if (!rule?.resource || rule.equals?.nat_readback_matches === true) continue;
    // The profile says at which addresses the host of a service answers, and that a case sets the service up itself. The inventory has one address and no such mark.
    const row = bedServiceRows.find((one) => one.name === rule.resource), responder = s.profile!.responder_services?.find((one) => one.name === rule.resource);
    const svc: Record<string, unknown> | undefined = row && { ...row, ...(responder?.target_addresses ? { target_addresses: responder.target_addresses } : {}), ...(responder?.temporary_tls_endpoint ? { temporary_tls_endpoint: true } : {}) };
    if (!svc || svc.proto === 'local') continue;
    const allowedMap = new Map<string, string>();
    const rawTargets = [
      ...(typeof svc.ip === 'string' ? [svc.ip] : []),
      ...(Array.isArray(svc.target_addresses) ? svc.target_addresses.filter((v): v is string => typeof v === 'string') : []),
    ];
    for (const addr of rawTargets) {
      const k = addressKey(addr);
      if (k && !allowedMap.has(k)) allowedMap.set(k, addr);
    }
    if (!allowedMap.size) continue;
    const stepPtr = blockMeta(slots) && step.origin ? '/data' + step.origin : `/data/steps/${req.after - 1}`;
    const stepIps = extractStepIps(step), allowedAddresses = [...allowedMap.values()];
    for (const hit of stepIps) {
      if (!allowedMap.has(hit.key) && !authorWrote(hit.ip)) {
        out.push(refute(s, 'param_value', `位置 ${stepPtr}/${hit.pointerSuffix}：步骤绑定判据 ${req.criterion}（服务 ${String(svc.name)}），收到目标地址 ${hit.ip}，允许 ${allowedAddresses.join('、')}`, `this step is bound to the criterion ${req.criterion} (service ${String(svc.name)}), and it is sent to ${hit.ip}; allowed: ${allowedAddresses.join(', ')}`, `${stepPtr}/${hit.pointerSuffix}`));
      }
    }
    if ((svc.provisioned_in_task === true || svc.temporary_tls_endpoint === true) && typeof svc.host === 'string') {
      const configuredVips = new Map<string, string>();
      for (const prev of slots.steps.slice(0, req.after - 1)) {
        if (prev.cleanup || seatDeviceOf(prev.object) !== svc.host) continue;
        for (const hit of extractStepIps(prev)) {
          if (allowedMap.has(hit.key) && !configuredVips.has(hit.key)) configuredVips.set(hit.key, hit.ip);
        }
      }
      const configured = [...configuredVips.values()];
      if (configured.length > 0) {
        for (const hit of stepIps) {
          if (allowedMap.has(hit.key) && !configuredVips.has(hit.key)) {
            out.push(refute(s, 'param_value', `位置 ${stepPtr}/${hit.pointerSuffix}：应答主机 ${svc.host} 前置步骤已配置地址 ${configured.join('、')}，但请求收到 ${hit.ip}，允许 ${configured.join('、')}`, `the steps before this one configure ${configured.join(', ')} on the answering host ${svc.host}, and the request goes to ${hit.ip}; allowed: ${configured.join(', ')}`, `${stepPtr}/${hit.pointerSuffix}`));
          }
        }
      }
    }
  }
  const disclosed=kept.length?`；作者在步骤或预期结果里写的 ${kept.length} 个地址不在本环境可达范围里，照原值保留（同 SyntheticReference：只拒自动化用例自己编的地址，作者写的写入披露），测试执行时可能连不通：${kept.join('、')}`:'';
  return out.length?out:[support(s,uses.length+' 个声明地址/掩码/前缀位置已按类型、用途和冻结范围检查；普通文字不扫描'+disclosed+(slots.steps.some(cellInput)?'；单格回填位置的实际值在测试执行时取得':''),{typed_positions:uses,replacements:slots.replacements,author_kept:kept})];
}
function assertionsInCommand(s: CheckSubject, slots: PlanSlots): Outcome[] {
  const out: Outcome[] = [];
  for (const [i, expect] of slots.expects.entries()) {
    if (expect.register !== undefined || typeof expect.text !== 'string' || !expect.text) continue;
    const step = slots.steps[expect.after - 1]; if (!step) continue;
    const allowed = allowedCall(s.profile!, step.object, step.method);
    if (!allowed || !Object.values(allowed.parameters).some((role) => role === 'device_cli' || role === 'host_shell' || role === 'device_readonly_shell')) continue;
    if (commandEchoIsolated(s.contract!, step.object, step.method)) continue;
    const command = [...step.args.map(String), ...Object.values(step.keywords ?? {}).map(String)];
    // The text of a number check may stand in the command: the check passes on the echo only where such a number stands beside it there.
    const number = numberCheck(expect);
    if (number ? timesInCommand(s.contract!, s.profile!, step, expect) === 0 : !command.some((text) => text.includes(expect.text))) continue;
    const pointer = blockMeta(slots) && expect.origin ? '/data' + expect.origin : `/data/expects/${i}`;
    const shown = expect.text.length > 80 ? expect.text.slice(0, 80) + '…' : expect.text, at = blockPointer(slots, `/steps/${expect.after - 1}`);
    if (number) {
      out.push(refute(s, 'assertion_in_command', `断言要求${numberSaid(number, `“${shown}”`)}，它读取的第 ${expect.after} 步命令里就有这样的数；执行器读取的输出以命令回显开头，设备回什么这条断言都通过，分不出成败。下一步：改用命令里没有的文字旁边的数，或换一条不含它的观察命令`,
        `the command at ${at}, whose output this assertion reads, has ${numberSaidEnglish(number, `"${shown}"`)}. That output begins with the echo of the command, so the assertion passes whatever the device answers. Next: look for the number beside a text that only the answer of the device has, or observe with a command that does not have it`, `${pointer}/text`));
      continue;
    }
    if (expect.count !== undefined) {
      // A count tells the echo from the reply as long as the reply has to add to it.
      const echoed = timesInCommand(s.contract!, s.profile!, step, expect);
      if (echoed >= expect.count) out.push(refute(s, 'assertion_in_command', `断言文字“${shown}”在它读取的第 ${expect.after} 步命令里就有 ${echoed} 次；执行器读取的输出以命令回显开头，回显里的也算在次数里，count 写 ${expect.count} 时，设备的回应里只要有这段文字，这条断言就不通过。下一步：把命令里的次数加进 count，或改用只出现在设备回应里的文字`,
        `the text "${shown}" stands ${echoed} time(s) in the command at ${at}, whose output this assertion reads. That output begins with the echo of the command, and the echo is counted too: with count ${expect.count} the assertion fails as soon as the answer of the device has the text. Next: add the times in the command to count, or use a text that stands only in the answer of the device`, `${pointer}/count`));
      continue;
    }
    out.push(refute(s, 'assertion_in_command', `断言文字“${shown}”就在它读取的第 ${expect.after} 步命令里；执行器读取的输出以命令回显开头，这条断言无论设备回什么都能找到（找不到型则必然失败），分不出成败。下一步：改成只会出现在设备输出数据行里的文字（计数、状态值、应答记录等），或换一条不含该文字的观察命令`,
      `the text "${shown}" stands in the command at ${at}, whose output this assertion reads. That output begins with the echo of the command, so the text is found whatever the device answers (and a check that it is not found always fails): the assertion cannot tell success from failure. Next: use a text that only the data lines of the device output have (a count, a state, a record of an answer), or observe with a command that does not have this text`, `${pointer}/text`));
  }
  return out;
}

export function checkExpectedSources(input: unknown): Outcome[] { return expectedSources(subjectOf(input)); }
/** What a workbook asks of the plan of a case: its calls, its addresses and the sources of its expected results, over documents that are parsed already. */
export function checkWorkbookPlan(input: unknown, documents: CheckDocuments): Outcome[] {
  const s = subjectOf(input, documents); return [contractShape, plannedAddresses, expectedSources].flatMap((check) => check(s));
}
function expectedSources(s: CheckSubject): Outcome[] {
  const missing = prerequisites(s); if (missing) return missing;
  const read = slotsOf(s); if (read.errors) return read.errors;
  const unverified = typedPrerequisites(s, read.slots); if (unverified) return unverified;
  const slots = read.slots; const out: Outcome[] = [];
  if (slots.execution_requirements) {
    const unbound = unboundOriginals(slots, s.profile!, s.expected_nodes, s.bed_services);
    if (unbound) return [refute(s, 'expect_without_source', `执行要求没有把每条原始预期绑到登记的判据：${unbound.message}`, `execution_requirements does not bind every original expectation to a registered criterion: ${unbound.english}`, `/data${unbound.path}`)];
    return [support(s, '原始期望与已登记的观察判据逐项对应，执行结果尚未检查', { execution_requirements: slots.execution_requirements })];
  }
  if (blockMeta(slots)) {
    const echoed = assertionsInCommand(s, slots);
    let configured: ReturnType<typeof configuredExpectedSources> | undefined;
    const undone = () => {
      configured ??= configuredExpectedSources(s.contract!, s.profile!, slots, s.command_catalog, requiredFor(s,slots));
      return configured.problems.length ? [] : configured.sources;
    };
    const judged = checkBlockExpected(slots, s.expected_nodes, s.criteria_review, s.item, undone);
    return echoed.length ? [...echoed, ...judged.filter(o => o.verdict !== 'pass')] : judged;
  }
  if (!slots.expects.length) return [refute(s, 'expect_without_source', '至少一条预期结果必须带逐字来源并指明它判断的步骤', 'at least one expected result has to have its verbatim source and name the step it judges', '/data/expects')];
  const byCriterion: Array<{ at: number; criterion: FrozenItemCriterion }> = [];
  const configured:Array<{at:number;source:ReturnType<typeof configuredExpectedSources>['sources'][number]}>=[];
  let configurationSources:ReturnType<typeof configuredExpectedSources>|undefined;
  for (const [i, expect] of slots.expects.entries()) {
    const pointer = `/data/expects/${i}`;
    if (!hasSingleLineValue(expect.text)) out.push(refute(s, 'expect_value', '断言必须是单行、无首尾空白、无等号前缀、无占位符，并符合发布配置的取值规则', 'the text of an assertion has to be one line, without blanks at its ends, without = in front and without a placeholder, and has to follow the value rules of the published profile', `${pointer}/text`));
    if(expect.op==='not_found'){
      const missing=(message:string,english:string):Outcome=>({verdict:'inconc',reason:'missing_input',missing:message,statement:message,grounds:[],tier:TIER,item:s.item,pointer,data:{english}});
      if(!Array.isArray(s.expected_nodes)||s.expected_nodes.some(node=>!isRecord(node)||typeof node.reference!=='string'||typeof node.text!=='string'))return [missing('缺本条测试用例的冻结预期结果节点；下一步：绑定完整原件后重新检查不存在检查','the frozen expected results of this case are missing. Next: bind the whole original, then check this not_found check again')];
      const node=s.expected_nodes.find(node=>isRecord(node)&&node.reference===expect.quote.reference);
      if(!isRecord(node)||typeof node.text!=='string'||!quoteMatches(node.text,expect.quote.text))out.push(refute(s,'expect_not_in_quote','不存在检查的 quote 必须逐字引用本条测试用例的预期结果节点','the quote of a not_found check has to be taken word for word from an expected result of this case',`${pointer}/quote`));
      else {
       let declared=true;
       if(node.declaration!==undefined){
        const author=isRecord(node.declaration)?node.declaration:null;
        if(!author||!BLOCK_TABLE.assertion_ops.some(row=>row.op===author.op)||typeof author.literal!=='string'||!author.literal){declared=false;out.push(missing('作者字面声明格式未知；下一步：由资料维护者检查原声明，不能由模型改写算子或文字','the literal declaration of the author has an unknown form. Next: the maintainer of the source checks the declaration. Do not rewrite its op or its text'));}
        else if(author.op!=='not_found'||author.literal!==expect.text||author.count!==undefined){declared=false;out.push(refute(s,'expect_not_in_quote','不存在检查不能更改作者明确声明的算子或字面文字','a not_found check may not change the op or the literal text that the author declared',pointer));}
       }
       if(declared&&!quoteMatches(replacedQuote(expect.quote.text,slots.replacements),expect.text)){
        configurationSources??=configuredExpectedSources(s.contract!,s.profile!,slots,s.command_catalog,requiredFor(s,slots));
        if(configurationSources.problems.length)for(const problem of configurationSources.problems)out.push(problem.verdict==='inconc'?missing(problem.message,problem.english):refute(s,'expect_not_in_quote',problem.message,problem.english,`${pointer}/text`));
        else {
          // What was removed on one device says nothing of another that never showed that it had it: the peer of a pair passed so where nothing had ever been synchronised to it. Nor does it where a command of the plan gave that device the name itself and
          // still has it there: the first look had found that one.
          const reader=(after:number)=>slots.steps[after-1]?.object,seenThere=(source:{configured:number;inverse:number;until_on?:Record<string,number>})=>!(expect.after-1>=(source.until_on?.[reader(expect.after)??'']??Infinity))&&slots.expects.some(other=>other.op!=='not_found'&&other.text===expect.text&&reader(other.after)===reader(expect.after)&&other.after-1>source.configured&&other.after-1<source.inverse);
          const sources=configurationSources.sources.filter(source=>(source.object===reader(expect.after)||seenThere(source))&&source.literals.includes(expect.text)&&source.inverse<expect.after-1&&(source.until===undefined||expect.after-1<source.until));
          const source=sources.find(source=>source.direction_known)??sources[0];
          if(source&&!source.direction_known)out.push(missing('产品撤销命令声明不能确定唯一配置方向；下一步：资料维护者明确有向撤销命令声明，或保留原始预期结果的字面片段','the undo declaration of the product does not settle which of the two commands configures. Next: the maintainer of the source declares the direction of the undo, or the check keeps a verbatim piece of the original expected result'));
          else if(source)configured.push({at:i,source});
          else out.push(refute(s,'expect_not_in_quote','不存在检查的文字必须来自原始预期结果，或本条在查询前配置并按声明撤销命令撤销、且未重建的完整文字参数；撤销要在查询的那台设备上，或者撤销以前在那台上查到过它','the text of a not_found check has to come from the original expected result, or be a complete text parameter that this plan configured before the query, removed with the declared undo command and did not build again, on the object that is read, or found on that object between the two. A plan with blocks can check the absence of any text',`${pointer}/text`));
        }
       }
      }
    }else if(expect.basis==='model_judgment'){
      if(!Array.isArray(s.expected_nodes)||s.expected_nodes.some(node=>!isRecord(node)||typeof node.reference!=='string'||typeof node.text!=='string'))return [{verdict:'inconc',reason:'missing_input',missing:'缺被判对象本用例预期结果节点的冻结原文与引用身份；下一步：用完整脑图原件新建运行，不用其他用例、标题或步骤代替',statement:'模型判断的原始预期结果节点尚未绑定；补齐原件后重检',grounds:[],tier:TIER,item:s.item,data:{english:'the original expected results behind this model judgment are not bound: their frozen text and references are missing. Next: start a new run with the whole original mind map, then check again. Another case, a title or a step does not stand for them'}}];
      if(!s.expected_nodes.some(node=>isRecord(node)&&node.reference===expect.quote.reference&&typeof node.text==='string'&&quoteMatches(node.text,expect.quote.text)))out.push(refute(s,'expect_not_in_quote','模型判断的 quote 必须逐字引用被判对象中本用例的预期结果节点，不能引用标题、步骤、其他用例或判据声明','the quote of a model_judgment has to be taken word for word from an expected result of this case, not from a title, a step, another case or the declaration of a criterion',`${pointer}/quote`));
    }else {
    const criterion = citedCriterion(s.criteria, expect.quote.reference);
    if (criterion !== null) {
      if (expect.quote.text !== criterion.new) out.push(refute(s, 'expect_not_in_criterion', `引用的判据文字与冻结的已受理声明 ${criterion.declaration} 不符；照开始运行答复里的新判据逐字抄写，或改回原引文`, `the quoted criterion is not the text of the accepted declaration ${criterion.declaration} that this run froze: copy the new criterion word for word from the answer to start_run, or go back to the original quote`, `${pointer}/quote/text`));
      else if (!quoteMatches(criterion.new, expect.text)) out.push(refute(s, 'expect_not_in_criterion', `预期结果必须是新判据（声明 ${criterion.declaration}）的逐字片段；不改写、不拼接、不加占位符`, `the expected text has to be a verbatim piece of the new criterion (declaration ${criterion.declaration}): not reworded, not joined, without a placeholder`, `${pointer}/text`));
      else byCriterion.push({ at: i, criterion });
    } else if (expect.quote.reference.startsWith('rec:')) {
      // The plan cites a record — a criterion declaration — that the Hub did not freeze into this run, so there are no
      // frozen bytes to compare with. The scheme of a declared reference decides this, never a word in any text.
      out.push(refute(s, 'expect_not_in_criterion', `预期结果引用记录 ${expect.quote.reference}，但本次运行没有冻结这条已受理判据声明；缺的事实：本运行冻结的声明；下一步：由作者以外的账号复核接受该声明后以本运行为前驱开新修订，或改回逐字出自预期来源的引文`, `the expected result cites the record ${expect.quote.reference}, but this run froze no accepted declaration of a criterion of this name. Next: an account other than the author reviews and accepts the declaration, and a new revision is started with this run as its predecessor; or go back to a quote that stands word for word in the expected source`, `${pointer}/quote/reference`));
    } else if (!rangeStandsIn(expect.quote.text, expect)) {
      // Without a word on it the receipt would call the check one that stands word for word in the expected result.
      if (/^src:[0-9a-f]{64}$/.test(expect.quote.reference)) {
        out.push(refute(s, 'expect_not_in_quote', `引用的规格书没有同时写明范围的两个端点 ${expect.min} 和 ${expect.max}`, `The quoted specification does not state both bounds of the range, ${expect.min} and ${expect.max}`, `${pointer}/quote`));
      } else out.push(refute(s, 'expect_not_in_quote', `min ${expect.min} 和 max ${expect.max} 不在引用的预期结果里，是模型自己定的范围；请写 basis: model_judgment 和 rationale`, `min ${expect.min} and max ${expect.max} do not both stand in the quoted expected result, so the range is your judgment. Next: write basis model_judgment and a rationale`, `${pointer}/basis`));
    } else if (!quoteMatches(replacedQuote(expect.quote.text, slots.replacements), expect.text)) {
      out.push(refute(s, 'expect_not_in_quote', '预期结果必须逐字来自原引文；普通断言文字不做地址扫描或隐式替换，请保留原文或先补结构化断言的执行器规则', 'the expected text has to stand word for word in the original quote. No address is looked for or replaced in the text of an ordinary assertion: keep the original words, or have the runner contract declare a structured assertion first', `${pointer}/text`));
    }
    }
    const step = slots.steps[expect.after - 1]; const allowed = step ? allowedCall(s.profile!, step.object, step.method) : null;
    const rawOutput = step && Array.isArray(runtimeBlocks(s.contract!)?.output_methods) && runtimeBlocks(s.contract!)!.output_methods.some((row: unknown) => isRecord(row) && row.object === step.object && row.method === step.method && row.output === 'raw_text');
    if (!allowed || (!rawOutput && !Object.values(allowed.parameters).some((role) => role === 'device_cli' || role === 'host_shell' || role === 'device_readonly_shell'))) out.push(refute(s, 'expect_after', `${step ? `after 指向的步骤是 ${step.object}.${step.method}，它没有可以检查的输出；` : ''}after 必须指向设备命令行、主机 shell 或已声明原文输出方法步骤，不能指向等待或断言步骤`, `${step ? `\`after\` names the step at /steps/${expect.after - 1}, a call of ${step.object}.${step.method}, which has no output that a check can read. It` : '`after`'} has to name a step with a device command, a host shell or a method that is declared to return raw output, not a wait and not an assertion`, `${pointer}/after`));
  }
  out.push(...assertionsInCommand(s, slots));
  if (out.length) return out;
  const accepted = [...new Map(byCriterion.map((row) => [row.criterion.declaration, { declaration: row.criterion.declaration, review: row.criterion.review, reviewer: row.criterion.reviewer, expects: byCriterion.filter((other) => other.criterion.declaration === row.criterion.declaration).map((row) => row.at) }])).values()];
  const told = configured.length
    ? `${slots.expects.length} 个预期结果的来源与步骤已检查，其中 ${configured.length} 条不存在检查使用本条自动化用例中配置后按声明撤销命令撤销的完整文字参数`
    : accepted.length === 0
    ? `${slots.expects.length} 个预期结果都有逐字来源，文字出自替换后引文且判断的步骤合式`
    : `${slots.expects.length} 个预期结果都有逐字来源：${slots.expects.length - byCriterion.length} 条出自替换后引文，${byCriterion.length} 条逐字取自冻结的已受理判据声明（${accepted.map((row) => `声明 ${row.declaration}，复核 ${row.review}，复核人 ${row.reviewer}，预期结果 ${row.expects.map((at) => at + 1).join('/')} 条`).join('；')}）；新判据的引文在本次运行边界上另行逐字检查`;
  const alone=absentOnly(slots),only=alone.length?`；有 ${alone.length} 处检查只看输出里没有某段文字，以前没有用同一条命令查到过它，输出为空也算通过`:'';
  const configuredData={...(alone.length?{absent_unshown:alone}:{}),...(configured.length?{configured_expectations:configured.map(row=>({expect:row.at+1,configured_step:row.source.configured+1,inverse_step:row.source.inverse+1,object:row.source.object}))}:{})};
  const judgments=slots.expects.flatMap((expect,index)=>expect.basis==='model_judgment'?[{index,...expect}]:[]);
  if(judgments.length){const result=support(s,`${judgments.length} 条模型主张的来源引文、步骤与取值规则已检查：${labelOf('expectation_basis','model_judgment')}，${labelOf('qualifier_mark','conditional_on_judgment')}；Hub 不判断所选文字是否正确${only}`,{model_expectations:judgments,replacements:slots.replacements,...(accepted.length?{accepted_criteria:accepted}:{}),...configuredData});result.grounds=[...new Set([...result.grounds,...judgments.map(expect=>expect.quote.reference)])];result.judgment_sources=judgments.map(expect=>`/plan/0/data/expects/${expect.index}`);return [result];}
  return [support(s, told + only, { replacements: slots.replacements, ...(accepted.length ? { accepted_criteria: accepted } : {}),...configuredData })];
}

export function checkCommandsKnown(input:unknown):Outcome[]{
 const s=subjectOf(input),missing=prerequisites(s);if(missing)return missing;const read=slotsOf(s);if(read.errors)return read.errors;
 const covered:RunnerCovered[]=[];
 const gaps=typedPrerequisites(s,read.slots,covered);if(gaps)return gaps;
 const context = requiredFor(s,read.slots);
 const resolved=planCommands(s.contract!,s.profile!,read.slots,s.command_catalog,context);
 const declarations=resolved.problems.filter(problem=>problem.pointer==='/command_identities');
 if(declarations.length)return declarations.map(problem=>refute(s,'slots_invalid',problem.message+'；删除可选 command_identities，由 Hub 从 steps 解析；或按 Hub 回执修正声明',`${problem.english}; remove the optional command_identities and let the Hub parse the commands of steps, or correct the declaration by the receipt of the Hub`,'/data/command_identities'));
 return [support(s,resolved.templates.length?'设备命令的静态部分与单格回填位置已按锁定目录检查；单格实际值在测试执行时取得':'所有设备命令均由锁定目录完整解析，已核用例声明（如有）、类型与效果授权',{command_identities:resolved.identities,...(resolved.templates.length?{command_templates:resolved.templates}:{}),command_catalog:resolved.catalog,...(context ? {execution_context: context} : {})})];
}
/** The item, the author's case, the plan without its audit and the scope, as the brief and the state are made of them. */
function auditedOf(s: CheckSubject): { given: [string, unknown, Record<string, unknown>, FidelityScope]; fidelity: unknown } {
  const frozen = isRecord(s.recomposition) && isRecord(s.recomposition.record) ? s.recomposition.record : s.recomposition;
  const { fidelity, ...plan } = isRecord(s.data) ? s.data : {};
  return { given: [s.item, frozen, plan, { ...fidelityScope(s), execution_contexts: s.profile?.execution_contexts, execution_criteria: executionCriteria(s.profile), services: serviceFacts(s.beds.find((bed) => bed.name === s.profile?.bed), s.profile?.responder_services) }], fidelity };
}
export function checkAuthorStepCoverage(input: unknown): Outcome[] {
  const s = subjectOf(input); const missing = prerequisites(s); if (missing) return missing;
  const read = slotsOf(s); if (read.errors) return read.errors;
  const awaiting = awaitingRecomposition(s); if (awaiting) return [awaiting];
  const { given } = auditedOf(s), brief = fidelityState(...given);
  if (!brief) return [support(s, '这条用例没有重组记录里的测试步骤原句，没有要覆盖的测试步骤')];
  const coverage = authorStepCoverage(brief, given[2]);
  if (coverage.uncovered.length) return coverage.uncovered.map((step) => { const told = uncoveredAuthorStep(brief, coverage, step); return refute(s, 'author_step_unreferenced', told.message, told.english, '/data' + coverage.list, { author_step: step.n }); });
  return [support(s, `作者 ${brief.author_steps.length} 条动作原句都有自动化用例的${coverage.noun}在 author_step_refs 写了它的编号；这一项只检查编号，${coverage.noun}是否真的实现了它由场景保真审计判断`, { author_steps: brief.author_steps.map((step) => ({ n: step.n, carriers: coverage.carriers.filter((row) => row.refs.includes(step.n)).map((row) => row.index) })) })];
}
export function checkScenarioFidelity(input: unknown): Outcome[] {
  const s = subjectOf(input); const missing = prerequisites(s); if (missing) return missing;
  const read = slotsOf(s); if (read.errors) return read.errors;
  const awaiting = awaitingRecomposition(s); if (awaiting) return [awaiting];
  const { given, fidelity } = auditedOf(s), brief = fidelityBrief(...given);
  if (!brief) return [support(s, '这条用例没有重组记录里的作者动作原句，场景保真不适用')];
  // A plan without an audit, with one of another plan or of another question, or with one in a wrong form is refused. What an audit found is recorded and refuses nothing (isAdvice).
  const judged = fidelityProblems(brief, fidelity), refused = judged.problems.filter((p) => !isAdvice(p));
  if (refused.length) return refused.map((p) => refute(s, p.code, p.message, null, p.pointer));
  const against = judged.rows.filter((row) => row.verdict !== 'preserved'), of = `判断针对这份自动化用例的简报 ${brief.brief_sha256.slice(0, 12)}…；审核由客户端新开的会话做出，Hub 只检查格式和简报摘要`;
  return [support(s, against.length ? `测试步骤 ${judged.rows.length} 条原句由审核逐条判断，对其中 ${against.length} 条提了意见（测试步骤 ${against.map((row) => stepPlaces(judged.rows.map(({ n }) => n))(row.n)).join('、')}）；审核只提意见，不拒绝自动化用例；${of}` : `测试步骤 ${judged.rows.length} 条原句逐条判为保留，${of}`,
    { brief_sha256: brief.brief_sha256, steps: judged.rows, disclosure: (fidelity as { disclosure: string }).disclosure, ...(against.length ? { audit_advice: against.map(({ n, verdict, rationale }) => ({ n, verdict, rationale })) } : {}) })];
}
