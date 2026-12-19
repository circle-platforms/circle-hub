import {frozenRunProblem,planBoundary,type HubCheckCoverage} from '../functions/plan-boundary.ts';
import { callStrings, lengthAdvice, planAdvice } from '../functions/plan-advice.ts';
import { deviceCommandLines } from '../functions/plan-commands.ts';
import { readCommandPolicy } from '../functions/generated/skills/command-tools/command-check/command-policy.ts';
import {lockedTree,type LockedTree} from '../functions/generated/skills/command-tools/command-check/catalog-selection.ts';
import {parseRuntimeContract} from '../functions/runtime-contract.ts';
import {parseProfile} from '../functions/profile.ts';
import {parseManifest} from '../functions/manifest.ts';
import { formatClientCallError } from '../functions/client-cli.ts';
import { CallFailure } from '../functions/text.ts';
import { planStateOf } from '../functions/plan-state.ts';
import { blockPositions, type BlockPosition } from '../functions/generated/skills/command-tools/command-check/knowledge-text.ts';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { writeOwnedRegularFile } from '../functions/source-cache.ts';
import { loadRunObjects } from '../functions/source-materials.ts';
export { loadRunObjects };
import {
  BRIEF_SCHEMA,
  fidelityJudgmentProblems,
  type FidelityBrief,
} from '../functions/fidelity.ts';
import { describeExpansions, expandValue } from '../functions/length-literals.ts';
import { isItemHandling, ITEM_HANDLING, type ItemHandling } from '../functions/generated/vocabulary.ts';
import { readSlots, type PlanSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { assertNoLoweredLiterals, isPlanIr, lowerPlanIrRecord, type PlanReviewFlag } from '../functions/plan-ir.ts';
import { isRecord, parseCliOptions, readObjectByRef } from '../functions/text.ts';
import { parsedPlanFile } from './submit-plans.ts';
import { resolveRun } from './workspace-path.ts';
import { LATE_FILE, readLateFile, recompositionRecordOf, type RunLate } from '../functions/late.ts';
import { fidelityBrief, unknownAuthorStepRefs } from '../functions/fidelity.ts';
import { refusalText } from '../functions/refusal-form.ts';
import { findRepeatedDeviceRejection, type PriorDeviceRejection } from '../functions/rework-history.ts';
import type {Verdict} from '../../../../contracts/generated/vocabulary.ts';

const OPTIONS: Record<string, boolean> = { file: true, brief: false, run: false };
const USAGE = 'node <技能目录>/tools/check-plan.ts --file <计划或判断JSON> [--brief <核对文件>] [--run <运行目录>]';
const CHECK_CACHE_FILE = 'check-plan-cache.json';
const CHECK_CACHE_SCHEMA = 'case-check-plan-cache@1';
const CHECK_CACHE_MAX = 64;
const CODE_DIGEST = (() => {
  try { return sha256(readFileSync(new URL('./check-plan.ts', import.meta.url))); } catch { return 'dev'; }
})();

export interface CheckProblem {
  code?: string;
  verdict?: Extract<Verdict, 'fail' | 'inconc'>;
  requested?:import('../functions/call-boundaries.ts').CallBoundaryGap['requested'];
  allowed_calls?:import('../functions/call-boundaries.ts').CallBoundaryGap['allowed_calls'];
  allowed_seats?:string[];
  requested_output?:string;
  allowed_output_ids?:string[];
  expected_output?:string;
  step_pointer?:string;
  pointer: string;
  message: string;
}

export interface PlanCheckResult {
  hub_checks?:HubCheckCoverage[];
  cleanup_checked?:boolean;
  structure_ok?:boolean;
  authority_checked?:boolean;
  disclosure?:string;
  ok: boolean;
  file: string;
  item: string | null;
  handling: string | null;
  kind: 'flat' | 'blocks' | 'skipped' | null;
  ir_lowered?: boolean;
  review_flags?: PlanReviewFlag[];
  expansions: string[];
  counts: {
    blocks: number;
    steps: number;
    expects: number;
    cleanup_steps: number;
    replacements: number;
  } | null;
  advice?: string[];
  problems: CheckProblem[];
}

function parseOptions(argv: string[]): { file: string; brief?: string;run?:string } {
  const values = parseCliOptions(argv, OPTIONS, USAGE);
  return {file:values.file!,...(values.brief!==undefined?{brief:values.brief}:{}),...(values.run!==undefined?{run:values.run}:{})};
}

export function readyPlansBeside(file: string): Array<{ path: string; text: string }> {
  const planDir = dirname(resolve(file)), caseDir = dirname(planDir), casesDir = dirname(caseDir);
  if (basename(planDir) !== 'plan' || basename(casesDir) !== 'cases') return [];
  const found: Array<{ path: string; text: string }> = [];
  try {
    for (const other of readdirSync(casesDir).sort()) {
      if (other === basename(caseDir)) continue;
      let names: string[]; try { names = readdirSync(join(casesDir, other, 'ready')).filter((name) => name.endsWith('.json')).sort(); } catch { continue; }
      for (const name of names) { try { found.push({ path: ['cases', other, 'ready', name].join('/'), text: readFileSync(join(casesDir, other, 'ready', name), 'utf8') }); } catch { } }
    }
  } catch { return []; }
  return found;
}

export async function priorRejectionsBeside(file: string, parsedItem: string | null): Promise<PriorDeviceRejection[]> {
  const planDir = dirname(resolve(file)), caseDir = dirname(planDir), casesDir = dirname(caseDir);
  if (basename(planDir) !== 'plan' || basename(casesDir) !== 'cases') return [];
  const caseK = basename(caseDir), pipelinePath = join(dirname(casesDir), 'pipeline.json');
  const info = await lstat(pipelinePath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || info.size > 16 * 1024 * 1024) return [];
  let state: unknown;
  try { state = JSON.parse(await readFile(pipelinePath, 'utf8')); } catch { return []; }
  if (!isRecord(state) || state.schema !== 'compile-pipeline@1' || !Array.isArray(state.cases)) return [];
  const cases = state.cases.filter(isRecord);
  const matchesItem = (row: Record<string, unknown>, item: string): boolean =>
    (isRecord(row.plan) && typeof row.plan.item === 'string' && row.plan.item === item) ||
    (typeof row.autoid === 'string' && row.autoid === item);
  let target = cases.find((row) => row.k === caseK && (parsedItem === null || !isRecord(row.plan) || typeof row.plan.item !== 'string' || matchesItem(row, parsedItem)));
  if (!target && parsedItem !== null) target = cases.find((row) => matchesItem(row, parsedItem));
  if (!target) return [];
  // Decision 218 parity with pipeline.ts: when the kept analysis attributes the failure to the device, repeating the refused command is allowed.
  const prior = Array.isArray(target.prior) ? target.prior.filter(isRecord) : [];
  if (prior.at(-1)?.attribution === 'target_side') return [];
  if (!Array.isArray(target.prior_rejections)) return [];
  const out: PriorDeviceRejection[] = [];
  for (const r of target.prior_rejections) {
    if (!isRecord(r)) continue;
    if (typeof r.round !== 'number' || typeof r.command !== 'string' || typeof r.normalized_command !== 'string' || typeof r.device_reply !== 'string') continue;
    if (r.source !== 'syntax_rejected' && r.source !== 'execution_refused') continue;
    const refs = Array.isArray(r.author_step_refs) ? r.author_step_refs.filter((v): v is string => typeof v === 'string') : [];
    const priorSetup = Array.isArray(r.prior_setup) && r.prior_setup.every((seq) => Array.isArray(seq) && seq.every((s) => typeof s === 'string'))
      ? (r.prior_setup as string[][])
      : undefined;
    out.push({
      round: r.round,
      command: r.command,
      normalized_command: r.normalized_command,
      source: r.source,
      device_reply: r.device_reply,
      author_step_refs: refs,
      ...(r.echo_cut === true ? { echo_cut: true as const } : {}),
      ...(priorSetup ? { prior_setup: priorSetup } : {}),
    });
  }
  return out;
}

export function checkPlanObject(file: string, parsed: unknown, run?:unknown,catalog?:LockedTree,late?:RunLate|null,ready:ReadonlyArray<{path:string;text:string}>=[],objects?:Readonly<Record<string,unknown>>,priorRejections:readonly PriorDeviceRejection[]=[]): PlanCheckResult {
  const problems: CheckProblem[] = [];
  let advice: string[] = [];
  if (!isRecord(parsed)) {
    return {
      ok: false,
      file,
      item: null,
      handling: null,
      kind: null,
      expansions: [],
      counts: null,
      problems: [{ pointer: '', message: '文件顶层必须是 JSON 对象' }],
    };
  }
  const item = typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null;
  const rawHandling = typeof parsed.handling === 'string' ? parsed.handling : null;
  if (!item) {
    problems.push({ pointer: '/item', message: '缺少非空的 item 字符串标识' });
  }
  if (!isItemHandling(rawHandling)) {
    problems.push({ pointer: '/handling', message: `handling 只能是 ${ITEM_HANDLING.join(' 或 ')}` });
    return { ok: false, file, item, handling: rawHandling, kind: null, expansions: [], counts: null, problems };
  }
  const handling: ItemHandling = rawHandling;
  if (!planStateOf(parsed).process) {
    if (typeof parsed.reason !== 'string' || !parsed.reason.trim()) {
      problems.push({ pointer: '/reason', message: 'handling 为 skipped 时必须写明非空的 reason' });
    }
    return {
      ok: problems.length === 0,
      file,
      item,
      handling,
      kind: 'skipped',
      expansions: [],
      counts: null,
      problems,
    };
  }

  let expanded: { value: unknown; expansions: ReturnType<typeof expandValue>['expansions'] };
  try {
    expanded = expandValue(parsed);
  } catch (error) {
    problems.push({
      pointer: '/slots/plan',
      message: error instanceof Error ? error.message : '长度占位无法展开',
    });
    return { ok: false, file, item, handling, kind: null, expansions: [], counts: null, problems };
  }

  let irLowered = false;
  let reviewFlags: PlanReviewFlag[] = [];
  if (isPlanIr(expanded.value)) {
    irLowered = true;
    const preProblems = assertNoLoweredLiterals(expanded.value);
    if (preProblems.length) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, expansions: describeExpansions(file, expanded.expansions), counts: null, problems: preProblems.map((p) => ({ code: p.code, verdict: 'fail', pointer: p.pointer, message: p.message })) };
    }
    if (!isRecord(run)) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, expansions: describeExpansions(file, expanded.expansions), counts: null, problems: [{ code: 'missing_input', pointer: '/run', message: 'plan-ir@1 需要 --run <运行目录> 完成地址绑定、引文切片与逆清理下沉' }] };
    }
    const items = Array.isArray(run.items) ? run.items : [];
    const frozenItem = items.find((row) => isRecord(row) && row.id === item) as Record<string, unknown> | undefined;
    const lowered = lowerPlanIrRecord(expanded.value, { run, item: frozenItem, catalog, late, objects });
    if (!lowered.ok) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, expansions: describeExpansions(file, expanded.expansions), counts: null, problems: lowered.problems.map((p) => ({ code: p.code, verdict: 'fail', pointer: p.pointer, message: p.message })) };
    }
    expanded = { value: lowered.value, expansions: expanded.expansions };
    reviewFlags = lowered.review_flags;
  }

  const expandedRecord = isRecord(expanded.value) ? expanded.value : {};
  const slots = isRecord(expandedRecord.slots) ? expandedRecord.slots : null;
  if (!slots) {
    problems.push({ pointer: '/slots', message: 'handling 为 handled 时缺少 slots 对象' });
    return {
      ok: false,
      file,
      item,
      handling,
      kind: null,
      expansions: describeExpansions(file, expanded.expansions),
      counts: null,
      problems,
    };
  }
  if (Array.isArray(slots.plan)) {
    if (slots.plan.length !== 1) {
      problems.push({ pointer: '/slots/plan', message: 'slots.plan 必须恰好包含 1 个元素' });
    }
  } else if (!isRecord(slots.plan)) {
    problems.push({ pointer: '/slots/plan', message: '缺少 slots.plan' });
  }

  const claim = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  const claimQuotes = isRecord(claim) && Array.isArray(claim.quotes) ? claim.quotes.length : 0;
  const planData = planDataOf(expandedRecord);
  const checked = readSlots(planData);
  // names of a fixed length that share their fixed parts and differ in length: said whatever the run, since only the plan's own strings are looked at
  if (checked.ok) advice = lengthAdvice(callStrings(checked.slots, expandedRecord));
  if (priorRejections.length > 0) {
    const hit = findRepeatedDeviceRejection(expandedRecord, priorRejections);
    if (hit) {
      problems.push({
        code: 'repeated_device_rejection',
        verdict: 'fail',
        pointer: checked.ok && checked.slots.blocks.length > 0 ? '/slots/plan/0/data/blocks' : '/slots/plan/0/data/steps',
        message: `重复第 ${hit.round} 轮已遭设备拒收的命令“${hit.command}”（设备回复：${hit.device_reply}）；禁止未改写命令直接重发`,
      });
    }
  }
  if (run === undefined) {
    if (!checked.ok) {
      for (const p of checked.problems) problems.push({ pointer: p.pointer, message: p.message });
      return { ok: false, file, item, handling, kind: null, expansions: describeExpansions(file, expanded.expansions), counts: null, problems };
    }
    problems.push({ code: 'missing_input', pointer: '/run', message: '缺冻结权限输入；用 --run <本次运行下载的运行目录> 重检。结构通过不等于允许调用' });
    return result(checked.slots, { structureOk: true, authorityChecked: false, cleanupChecked: false, coverage: undefined });
  }

  const cfg = frozenConfig(run, objects);
  const items = isRecord(run) && Array.isArray(run.items) ? run.items : [];
  let coverage: HubCheckCoverage[] | undefined, structureOk = checked.ok, authorityChecked = false, cleanupChecked = false;
  if (!isRecord(run) || !cfg?.hasGroup || !items.some(row => isRecord(row) && row.id === item)) {
    problems.push(frozenRunProblem(run, item));
  } else {
    if (!cfg.valid) problems.push({ pointer: '/run/groups', message: '冻结合约、清单或运行环境配置无效；重新下载本次运行完整 run.json，不手写冻结输入' });
    if (cfg.valid && catalog === undefined) problems.push({ code: 'missing_input', pointer: '/run/knowledge', message: '缺本次冻结根的命令树；保留下载目录 knowledge/nodes.jsonl 与 run.json 一起重检，没有它命令身份、逆操作和运行器清理都核对不了' });
    const frozenItem = items.find(row => isRecord(row) && row.id === item);
    if (late == null && isRecord(frozenItem) && isRecord(frozenItem.fields) && isRecord(frozenItem.fields.recomposition_late)) problems.push(lateMissingProblem(String(frozenItem.fields.recomposition_late.run)));
    const boundary = planBoundary({ run, item: item!, slots: expandedRecord.slots, catalog, late, objects });
    problems.push(...boundary.problems);
    if (isRecord(frozenItem) && isRecord(planData)) {
      const { fidelity: _judged, ...authored } = planData;
      const brief = fidelityBrief(item!, recompositionRecordOf(frozenItem, late ?? null), authored);
      if (brief) for (const ref of unknownAuthorStepRefs(brief, authored)) problems.push({ pointer: ref.pointer, message: `author_step_refs 写的是 "${ref.value}"，本条作者步骤的编号是 ${brief.author_steps.map((step) => step.n).join('、')}；改成它实现的那条作者步骤的编号，说不清对应哪条作者步骤的不写 author_step_refs` });
    }
    coverage = boundary.coverage;
    structureOk = checked.ok && boundary.structure_ok;
    authorityChecked = cfg.valid && coverage.some(row => row.check === 'contract_shape' && row.ran);
    cleanupChecked = cfg.valid && cfg.contract!.cleanup !== undefined && catalog !== undefined && catalog.root === run.root && run.command_policy !== undefined && structureOk && authorityChecked;
    if (cfg.valid && checked.ok && catalog !== undefined) advice = [...adviceForRun(checked.slots, cfg.contract!, cfg.profile!, catalog, run, ready), ...advice];
  }
  return result(checked.ok ? checked.slots : null, { structureOk, authorityChecked, cleanupChecked, coverage });

  function result(slots: PlanSlots | null, state: { structureOk: boolean; authorityChecked: boolean; cleanupChecked: boolean; coverage: HubCheckCoverage[] | undefined }): PlanCheckResult {
    const cleanupSteps = slots === null ? 0 : slots.steps.filter((step) => step.cleanup === true).length + slots.blocks.filter((b) => isRecord(b) && b.kind === 'CLEANUP').length;
    const notRun = (state.coverage ?? []).filter(row => !row.ran);
    return {
      ok: problems.length === 0,
      file,
      item,
      handling,
      kind: slots === null ? null : slots.blocks.length > 0 ? 'blocks' : 'flat',
      ...(irLowered ? { ir_lowered: true, ...(reviewFlags.length ? { review_flags: reviewFlags } : {}) } : {}),
      expansions: describeExpansions(file, expanded.expansions),
      ...(state.coverage !== undefined ? { hub_checks: state.coverage } : {}),
      cleanup_checked: state.cleanupChecked,
      structure_ok: state.structureOk,
      authority_checked: state.authorityChecked,
      disclosure: state.coverage !== undefined
        ? `已按冻结运行核对：槽位记录结构，以及 Hub 同名检查 ${state.coverage.filter(row => row.ran).map(row => `${row.check}${row.why !== undefined ? `（${row.why}）` : ''}`).join('、') || '（本次没有一项能跑）'}，用同一个函数（引文检查 expected_quotes 是核心 quote@1 的同一条规则）和同一份冻结输入。本地没有跑的 Hub 检查：${notRun.map(row => `${row.check}（${row.why}）`).join('；') || '无'}；这些以提交回执为准${claimQuotes > 0 ? `。计划记录自己写的 quotes（${claimQuotes} 条）由 Hub 受理提交时另外逐条核对，原文不在所引片段里会整份不受理；这里没有核这一步，以提交回执为准` : ''}`
        : '只核对结构；未核对冻结权限，提供 --run <本次运行下载的运行目录> 后核对 Hub 对计划的全部本地可跑检查',
      counts: slots === null ? null : { blocks: slots.blocks.length, steps: slots.steps.length, expects: slots.expects.length, cleanup_steps: cleanupSteps, replacements: slots.replacements.length },
      ...(advice.length > 0 ? { advice } : {}),
      problems,
    };
  }
}

export async function downloadedTree(runDirectory:string,run:unknown):Promise<LockedTree|undefined>{
 if(!isRecord(run)||typeof run.root!=='string')return undefined;
 let bytes:string;try{bytes=await readFile(join(runDirectory,'knowledge','nodes.jsonl'),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
 const tree=lockedTree(bytes.replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line) as unknown),{run:run.run,root:run.root});
 if(typeof tree==='string')throw new CallFailure('invalid_parameters',tree,'重新下载本次运行完整 knowledge/nodes.jsonl，不拼接其他运行的命令树');
 let positions:ReadonlyMap<string,BlockPosition>|undefined;
 return {...tree,blocks:()=>positions??=textFilePositions(join(runDirectory,'knowledge'))};
}
function textFilePositions(knowledge:string):ReadonlyMap<string,BlockPosition>{
 const found=new Map<string,BlockPosition>();
 let names:string[];try{names=readdirSync(knowledge).filter(name=>name.endsWith('.txt')).sort();}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return found;throw error;}
 for(const name of names)for(const [path,at] of blockPositions(name,readFileSync(join(knowledge,name),'utf8')))if(!found.has(path))found.set(path,at);
 return found;
}

function lateMissingProblem(run: string): CheckProblem {
  return { code: 'missing_input', pointer: '/run/late.json', message: refusalText({
    what: '这条用例的重组记录是开运行后再绑定的，运行目录里没有 late.json，本地核对拿不到 Hub 为它取的重组结果',
    place: `--run 运行目录的 ${LATE_FILE}`,
    seen: '没有这个文件',
    next: `用 download-run.ts 重新下载（重组运行 ${run} 受理这一条以后由流水线刷新），再重检`,
  }) };
}

function isBriefObject(value: unknown): value is FidelityBrief {
  return (
    isRecord(value) &&
    value.schema === BRIEF_SCHEMA &&
    typeof value.brief_sha256 === 'string' &&
    Array.isArray(value.author_steps) &&
    Array.isArray(value.blocks)
  );
}

function looksLikeVerdict(filePath: string, parsed: unknown): boolean {
  if (basename(filePath).endsWith('.verdict.json')) return true;
  return (
    isRecord(parsed) &&
    !('item' in parsed) &&
    !('handling' in parsed) &&
    ('brief_sha256' in parsed || ('steps' in parsed && 'disclosure' in parsed))
  );
}

const concernsRun = (problem: CheckProblem): boolean => problem.pointer === '/run' || problem.pointer.startsWith('/run/');
const PLAN_NEXT_STEP = '按 problems 的位置与允许集合修改计划；结构问题对照 slots.schema.json，不改冻结配置绕过';
export function planNextStep(problems: readonly CheckProblem[]): string {
  return (problems.some(concernsRun) ? '先提供正确的 --run 冻结输入，再' : '') + PLAN_NEXT_STEP;
}

function formatProblemError(
  category: import('../functions/generated/vocabulary.ts').CallErrorCategory,
  summary: string,
  problems: readonly CheckProblem[],
  nextStep: string,
): string {
  const detail = problems
    .slice(0, 5)
    .map((p) => (p.pointer ? `${p.pointer}: ${p.message}` : p.message))
    .join('；');
  const suffix = problems.length > 5 ? `（另有 ${problems.length - 5} 处见 stdout）` : '';
  return formatClientCallError(new CallFailure(category, `${summary}（${detail}${suffix}）`, nextStep, { path: problems[0]?.pointer }));
}

type CachedCheckReply = { code: number; stdout: string; stderr: string };
async function readPlanCache(cachePath: string): Promise<Record<string, CachedCheckReply>> {
  const info = await lstat(cachePath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || (process.platform !== 'win32' && info.uid !== process.getuid!()) || info.size > 1024 * 1024) return {};
  try {
    const parsed = JSON.parse(await readFile(cachePath, 'utf8'));
    if (!isRecord(parsed) || parsed.schema !== CHECK_CACHE_SCHEMA || !isRecord(parsed.entries)) return {};
    return parsed.entries as Record<string, CachedCheckReply>;
  } catch { return {}; }
}
async function writePlanCache(cachePath: string, key: string, value: CachedCheckReply): Promise<void> {
  try {
    const current = await readPlanCache(cachePath);
    delete current[key];
    current[key] = value;
    const keys = Object.keys(current);
    while (keys.length > CHECK_CACHE_MAX) delete current[keys.shift()!];
    await writeOwnedRegularFile(cachePath, JSON.stringify({ schema: CHECK_CACHE_SCHEMA, entries: current }));
  } catch { }
}

type ParsedContract = Extract<ReturnType<typeof parseRuntimeContract>, { ok: true }>['contract'];
type ParsedProfile = Extract<NonNullable<ReturnType<typeof parseProfile>>, { ok: true }>['profile'];
export function frozenConfig(run: unknown, objects?: Readonly<Record<string, unknown>>) {
  if (!isRecord(run)) return null;
  const groups = (Array.isArray(run.groups) ? run.groups : []).filter((g) => isRecord(g) && g.kind === 'case-compile');
  const group = groups.length === 1 ? groups[0] : null;
  if (!isRecord(group)) return { hasGroup: false, valid: false as const, contract: null, profile: null };
  const contract = parseRuntimeContract(readObjectByRef(objects, group.contract)), manifest = parseManifest(readObjectByRef(objects, group.manifest));
  const profile = contract.ok && manifest.ok ? parseProfile(readObjectByRef(objects, group.profile), contract.contract, manifest.beds) : null;
  return contract.ok && manifest.ok && profile?.ok === true
    ? { hasGroup: true, valid: true as const, contract: contract.contract, profile: profile.profile }
    : { hasGroup: true, valid: false as const, contract: null, profile: null };
}
function adviceForRun(slots: PlanSlots, contract: ParsedContract, profile: ParsedProfile, catalog: LockedTree, run: Record<string, unknown>, ready: ReadonlyArray<{ path: string; text: string }>): string[] {
  const device = deviceCommandLines(contract, profile, slots), deviceSteps = new Set(device.map((r) => /^\/steps\/(\d+)/.exec(r.pointer)?.[1]));
  const other = slots.steps.flatMap((step, i) => (deviceSteps.has(String(i)) ? [] : step.args.filter((v): v is string => typeof v === 'string')));
  const siblings = ready.flatMap((s) => { try { const p = readSlots(planDataOf(JSON.parse(s.text))); return p.ok ? [{ path: s.path, device: deviceCommandLines(contract, profile, p.slots).map((r) => r.line) }] : []; } catch { return []; } });
  return planAdvice({ device: device.map((r) => r.line), other, has: (p) => catalog.nodes.has(p), pairs: readCommandPolicy(run.command_policy)?.inverse_alternatives ?? [], siblings });
}

export async function runCheckPlan(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '', stderr = '';
  try {
    const args = parseOptions(argv);
    const targetInfo = await stat(args.file);
    const frozen=args.run!==undefined?resolveRun(args.run):undefined;
    const runBytes = frozen!==undefined ? await readFile(frozen.file.lexical) : undefined;
    const run=runBytes!==undefined?parsedPlanFile('run.json',runBytes):undefined;
    const catalog=frozen!==undefined?await downloadedTree(frozen.directory.lexical,run):undefined;
    const late=frozen!==undefined?readLateFile(frozen.directory.lexical,isRecord(run)&&typeof run.run==='string'?run.run:undefined):undefined;
    const objects=frozen!==undefined?await loadRunObjects(frozen.directory.lexical,run):undefined;

    if (targetInfo.isDirectory()) {
      if (args.brief !== undefined) {
        throw new CallFailure('invalid_parameters', '--brief 只能配合单个 .verdict.json 使用，不能和目录一起使用。请指定具体的判断文件后重试', "请使用 --file 指向计划或两字段判断文件；核对判断时同时提供 --brief");
      }
      const entries = (await readdir(args.file)).filter((name) => name.endsWith('.json')).sort();
      if (!entries.length) {
        throw new CallFailure('not_found', `不存在：目录 ${args.file} 里没有 .json 文件。请核对计划目录路径或先写出计划文件后重试`, "请使用 --file 指向计划或两字段判断文件；核对判断时同时提供 --brief");
      }
      const results: PlanCheckResult[] = [];
      const seenItems = new Map<string, string>();
      const dirProblems: CheckProblem[] = [];

      for (const name of entries) {
        const fullPath = join(args.file, name);
        let parsed: unknown;
        try {
          parsed = parsedPlanFile(name, await readFile(fullPath));
        } catch (error) {
          results.push({
            ok: false,
            file: name,
            item: null,
            handling: null,
            kind: null,
            expansions: [],
            counts: null,
            problems: [{ pointer: '', message: error instanceof Error ? error.message : '无法解析文件' }],
          });
          continue;
        }
        const itemPrior = await priorRejectionsBeside(fullPath, isRecord(parsed) && typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null);
        const res = checkPlanObject(name, parsed, run, catalog, late, [], objects, itemPrior);
        if (res.item) {
          const earlier = seenItems.get(res.item);
          if (earlier !== undefined) {
            const msg = `${earlier} 和 ${name} 对应同一条原始用例 ${res.item}`;
            res.problems.push({ code: 'duplicate_item', pointer: '/item', message: msg });
            res.ok = false;
            dirProblems.push({ code: 'duplicate_item', pointer: `/${name}`, message: msg });
          } else {
            seenItems.set(res.item, name);
          }
        }
        results.push(res);
      }

      const failedItems = results.filter((r) => !r.ok);
      const passedCount = results.length - failedItems.length;
      const allProblems = [
        ...dirProblems,
        ...failedItems.flatMap((r) =>
          r.problems.map((p) => ({
            ...p,
            pointer: p.pointer ? `${r.file}${p.pointer}` : r.file,
            message: p.message,
          })),
        ),
      ];
      const ok = failedItems.length === 0;
      stdout =
        JSON.stringify({
          ok,
          mode: 'directory',
          directory: args.file,
          checked: results.length,
          passed: passedCount,
          failed: failedItems.length,
          items: results,
          problems: allProblems,
        }) + '\n';
      if (!ok) {
        const onlyDuplicate =
          allProblems.length > 0 && allProblems.every((p) => p.code === 'duplicate_item');
        stderr = formatProblemError(
          onlyDuplicate ? 'occupied' : 'invalid_parameters',
          onlyDuplicate
            ? `目录 ${args.file} 中存在重复对应同一条原始用例的文件`
            : `目录 ${args.file} 中有 ${failedItems.length} 份文件未通过检查`,
          allProblems,
          onlyDuplicate ? '请只保留每条原始用例对应的唯一计划文件后重检' : '请按 stdout 中的 problems 字段修改对应文件后重检',
        ) + '\n';
        return { code: 1, stdout, stderr };
      }
      return { code: 0, stdout, stderr };
    }

    if (!targetInfo.isFile()) {
      throw new CallFailure('invalid_parameters', `${args.file} 不是常规文件或目录。请指定计划 JSON、.verdict.json 或计划目录后重试`, "请使用 --file 指向计划或两字段判断文件；核对判断时同时提供 --brief");
    }

    const name = basename(args.file);
    const bytes = await readFile(args.file);
    let parsed: unknown;
    try {
      parsed = parsedPlanFile(name, bytes);
    } catch (error) {
      const msg = error instanceof Error ? error.message : '无法解析文件';
      const problem: CheckProblem = { pointer: '', message: msg };
      stdout =
        JSON.stringify({ ok: false, mode: args.brief || name.endsWith('.verdict.json') ? 'verdict' : 'plan', file: args.file, problems: [problem] }) + '\n';
      stderr = formatClientCallError(error) + '\n';
      return { code: 1, stdout, stderr };
    }

    if (args.brief !== undefined || looksLikeVerdict(args.file, parsed)) {
      if (args.brief !== undefined) {
        const briefInfo = await stat(args.brief);
        if (!briefInfo.isFile()) {
          throw new CallFailure('invalid_parameters', `--brief 指定的 ${args.brief} 不是常规文件。请传入 fidelity-brief.ts 生成的 .brief.json 文件`, "请使用 --file 指向计划或两字段判断文件；核对判断时同时提供 --brief");
        }
        const briefObj = parsedPlanFile(basename(args.brief), await readFile(args.brief));
        if (!isBriefObject(briefObj)) {
          throw new CallFailure('invalid_parameters', `--brief 指定的 ${args.brief} 不是有效的场景保真核对简报。请使用 fidelity-brief.ts 生成的 .brief.json 文件`, "请使用 --file 指向计划或两字段判断文件；核对判断时同时提供 --brief");
        }
        const checked = fidelityJudgmentProblems(briefObj, parsed);
        const ok = checked.problems.length === 0;
        stdout =
          JSON.stringify({
            ok,
            mode: 'verdict',
            file: args.file,
            brief: args.brief,
            steps: checked.rows.length,
            rows: checked.rows,
            problems: checked.problems,
          }) + '\n';
        if (!ok) {
          stderr = formatProblemError(
            'invalid_parameters',
            `${name} 对照 ${basename(args.brief)} 未通过检查`,
            checked.problems,
            '请按 stdout 中的 problems 修正判断文件或重跑 fidelity-brief.ts 后重检',
          ) + '\n';
          return { code: 1, stdout, stderr };
        }
        return { code: 0, stdout, stderr };
      }

      const checked = fidelityJudgmentProblems(null, parsed);
      const ok = checked.problems.length === 0;
      stdout =
        JSON.stringify({
          ok,
          mode: 'verdict',
          file: args.file,
          brief: null,
          steps: checked.rows.length,
          rows: checked.rows,
          problems: checked.problems,
        }) + '\n';
      if (!ok) {
        stderr = formatProblemError(
          'invalid_parameters',
          `${name} 结构检查未通过`,
          checked.problems,
          '请按 stdout 中的 problems 字段修正 .verdict.json 后重检',
        ) + '\n';
        return { code: 1, stdout, stderr };
      }
      return { code: 0, stdout, stderr };
    }

    const ready = readyPlansBeside(args.file);
    const parsedItem = isRecord(parsed) && typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null;
    const priorRejections = await priorRejectionsBeside(args.file, parsedItem);
    let cachePath: string | null = null, cacheKey: string | null = null;
    if (frozen !== undefined && runBytes !== undefined) {
      const kDir = join(frozen.directory.lexical, 'knowledge');
      const kNames = (await readdir(kDir).catch(() => [] as string[])).filter((n) => n === 'nodes.jsonl' || n.endsWith('.txt')).sort();
      const kHashes = await Promise.all(kNames.map(async (n) => [n, sha256(await readFile(join(kDir, n)))] as const));
      const lateBytes = await readFile(join(frozen.directory.lexical, LATE_FILE)).catch(() => null);
      cachePath = join(frozen.directory.lexical, CHECK_CACHE_FILE);
      // Key Hub checks solely on frozen inputs + plan bytes so parallel sibling ready-plans do not invalidate the Hub check cache.
      cacheKey = sha256(JSON.stringify({ code: CODE_DIGEST, file: name, plan: sha256(bytes), run: sha256(runBytes), knowledge: kHashes, late: lateBytes ? sha256(lateBytes) : null, objects: objects ? Object.keys(objects).sort() : [], ...(priorRejections.length > 0 ? { prior_rejections: priorRejections } : {}) }));
      const cached = (await readPlanCache(cachePath))[cacheKey];
      if (cached && typeof cached.code === 'number' && typeof cached.stdout === 'string' && typeof cached.stderr === 'string') {
        if (ready.length === 0) return cached;
        const cfg = frozenConfig(run, objects);
        if (cfg?.valid && catalog !== undefined && isRecord(run)) {
          try {
            const exp = expandValue(parsed);
            let rec: Record<string, unknown> = isRecord(exp.value) ? exp.value : {};
            if (isPlanIr(rec)) {
              const items = Array.isArray(run.items) ? run.items : [];
              const fi = items.find((r) => isRecord(r) && r.id === rec.item) as Record<string, unknown> | undefined;
              const lowered = lowerPlanIrRecord(rec, { run, item: fi, catalog, late, objects });
              if (lowered.ok) rec = lowered.value as unknown as Record<string, unknown>;
            }
            const slots = readSlots(planDataOf(rec));
            if (slots.ok) {
              const payload = JSON.parse(cached.stdout) as Record<string, unknown>;
              const recomputed = [...adviceForRun(slots.slots, cfg.contract!, cfg.profile!, catalog, run, ready), ...lengthAdvice(callStrings(slots.slots, rec))];
              if (recomputed.length > 0) payload.advice = recomputed; else delete payload.advice;
              return { code: cached.code, stdout: JSON.stringify(payload) + '\n', stderr: cached.stderr };
            }
          } catch { }
        }
      }
    }
    const res = checkPlanObject(name, parsed, run, catalog, late, ready, objects, priorRejections);
    stdout = JSON.stringify({ mode: 'plan', ...res }) + '\n';
    const reply: CachedCheckReply = res.ok
      ? { code: 0, stdout, stderr: '' }
      : { code: 1, stdout, stderr: formatProblemError('invalid_parameters', `${name} 本地核对未通过`, res.problems, planNextStep(res.problems)) + '\n' };
    if (cachePath !== null && cacheKey !== null) await writePlanCache(cachePath, cacheKey, reply);
    return reply;
  } catch (error) {
    return { code: 1, stdout, stderr: formatClientCallError(error) + '\n' };
  }
}

export async function main(argv: string[]): Promise<number> {
  const res = await runCheckPlan(argv);
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  return res.code;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
