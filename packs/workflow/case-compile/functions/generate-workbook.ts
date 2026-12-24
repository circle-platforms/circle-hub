import { coversOriginals } from './runner-version.ts';
import { checkBlockExpected } from './block-expected.ts';
import { configuredExpectedSources } from './flat-expected.ts';
import { verifiedContext } from './managed-sessions.ts';
import { CallFailure, inEnglish, isRecord } from './text.ts';
import { ofKind } from './failure.ts';
import { readManifestSlots, readSourceBytes } from './source-materials.ts';
import { planStateOf } from './plan-state.ts';
import {blockReviewSources} from './block-review-identity.ts';
import {selectedExpectedNodes} from './expected-nodes.ts';
// Offline recipe verification and artifact generation. Every source is read from the explicitly named local file.
import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import REQUIREMENTS from '../requirements.json' with { type: 'json' };
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { canonicalJson } from './canonical-json.ts';
import { parseRuntimeContract } from './runtime-contract.ts';
import { parseManifest } from './manifest.ts';
import { parseProfile } from './profile.ts';
import { readSlots } from './slots.ts';
import { generateWorkbookSet, GENERATOR, roomForCases, rowsOfCase, type GenerationInput } from './generate.ts';
import { movedText, volumeOrder, type MovedCase } from './channels.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { readSubmittedFileBytes, parseSubmittedJson } from './hub-retry.ts';
import { readRunFileBytes } from './fetch-run.ts';
import { resolveRun } from '../tools/workspace-path.ts';
function record(value: unknown, message: string): Record<string, unknown> { if (!isRecord(value)) throw new CallFailure('invalid_parameters', message, "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿"); return value; }
/** What the check says when the tool that makes the workbook of a run is not of the version that run locked: a run is checked, merged and delivered by the version it was opened under (a launch after the pack was published again opens new runs under it, decision 261). */
const GENERATOR_MISMATCH = '自动化用例 Excel 的生成工具与脚本编写所用的工具版本不符';
const versionWords = (pack: unknown): string => (typeof pack === 'string' && pack ? pack.replace('@', ' ') : '另一个版本');
/** One case of the run (the run's only item). */
export function satisfiedRecipe(input: { run: unknown; result: unknown; submission: unknown; contract: Uint8Array; profile: Uint8Array; inventory: Uint8Array }): GenerationInput { const all = satisfiedRecipes(input); if (all.length !== 1) throw new CallFailure('invalid_parameters', '本次只生成一条已检查正确的自动化用例', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿"); return all[0]; }
/** Every case of the run, in the run's item order (decision 104: one workbook for the whole document). */
export function satisfiedRecipes(input: { run: unknown; result: unknown; submission: unknown; contract: Uint8Array; profile: Uint8Array; inventory: Uint8Array }): GenerationInput[] {
  const exportRun = record(input.run, '缺少测试用例和自动化用例'); const run = record(isRecord(exportRun.run) ? exportRun.run : exportRun, '缺少测试用例');
  const exportResult = record(input.result, '缺少已确认的检查结果'); const result = record(exportResult.result ?? exportResult, '缺少检查结果'); const submission = record(input.submission, '缺少原自动化用例');
  if (typeof run.run !== 'string' || submission.run !== run.run || result.run !== run.run || result.schema !== 'validation@1' || result.acceptance !== 'accepted' || !Array.isArray(result.errors)) throw new CallFailure('invalid_parameters', '测试用例、自动化用例和检查结果不一致，或检查发现错误；请先改好自动化用例再生成', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const locks = record(result.locks, '缺少本次检查所用的执行器规则和手册信息');
  if (locks.pack !== GENERATOR) throw ofKind({ kind: 'pack_changed' }, new CallFailure('invalid_parameters', GENERATOR_MISMATCH, `这个工作目录里的编译是用 ${versionWords(locks.pack)} 检查的，现在装的是 ${versionWords(GENERATOR)}：先装上 Hub 现在发布的 case-compile`));
  if (locks.pack_digest !== run.pack_digest || locks.root !== run.root || sha256(canonicalJson(submission)) !== result.submission) throw new CallFailure('invalid_parameters', '自动化用例或原始资料与检查结果不一致；请重新检查后生成', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  if (!Array.isArray(run.sources) || run.sources.some((v) => isRecord(v) && v.slot === 'workbook')) throw new CallFailure('invalid_parameters', '请先检查自动化用例，再生成自动化用例 Excel', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  for (const slot of ['contract', 'profile', 'inventory'] as const) {
    const sources = run.sources.filter((v) => isRecord(v) && v.slot === slot);
    if (sources.length !== 1 || !isRecord(sources[0]) || sources[0].role !== 'expected' || sources[0].reference !== `src:${sha256(input[slot])}`) throw new CallFailure('invalid_parameters', `本地${({ contract: "执行器规则", profile: "测试环境配置", inventory: "测试环境清单" })[slot]}与脚本编写时使用的内容不一致，请重新下载`, "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  }
  if (!Array.isArray(run.items) || !run.items.length || !Array.isArray(submission.items) || submission.items.length !== run.items.length) throw new CallFailure('invalid_parameters', '自动化用例没有覆盖全部测试用例；请补齐并检查正确后生成自动化用例 Excel', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const errors=result.errors as unknown[];
  const inactive = new Set(run.items.filter(value => {
    const id = isRecord(value) ? value.id : null;
    const rows = (submission.items as unknown[]).filter(row => isRecord(row) && row.item === id);
    if (rows.length !== 1) return false;
    const state = planStateOf(rows[0], undefined, run);
    return state.excluded || state.skipped;
  }).map(value => isRecord(value) ? value.id : undefined));
  const ids=new Set(run.items.map((value)=>isRecord(value)?value.id:undefined));
  const blocking = errors.filter(error => !isRecord(error) || !inactive.has(error.item));
  if(blocking.some(error=>!isRecord(error)||error.requirement!=='workbook_verified'||error.code!=='missing_input'||!ids.has(error.item)))throw new CallFailure('invalid_parameters', `自动化用例仍有 ${blocking.length} 条阻断错误：${blocking.filter(isRecord).map(error => [error.item, error.requirement, error.code, error.path].filter(value => typeof value === 'string').join(' / ')).join('；')}`, "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const coverage = record(result.coverage, '缺少检查覆盖范围'); if (coverage.complete !== true || coverage.total !== run.items.length || coverage.examined !== run.items.length) throw new CallFailure('invalid_parameters', '尚未完整检查全部测试用例', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  return run.items.filter(value => { const id = isRecord(value) ? value.id : null; const rows = (submission.items as unknown[]).filter(row => isRecord(row) && row.item === id); if (rows.length !== 1) return true; const state = planStateOf(rows[0], undefined, run); return !state.excluded && !state.skipped; }).map((value) => {
  const item = record(value, '测试用例不完整'); const submittedRows = (submission.items as unknown[]).filter((row) => isRecord(row) && row.item === item.id); if (submittedRows.length !== 1) throw new CallFailure('invalid_parameters', `自动化用例没有唯一对应测试用例 ${isRecord(item.fields) ? [item.fields.autoid, item.fields.title].filter(Boolean).join(" ") : "编号和标题未知"}`, "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿"); const submitted = record(submittedRows[0], '自动化用例不完整');
  if (!planStateOf(submitted).process || submitted.handling !== 'handled') throw new CallFailure('invalid_parameters', '自动化用例尚未检查正确', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const partitions = record(result.partitions, '缺少测试用例的结论'); const rows = Object.values(partitions).flatMap((v) => Array.isArray(v) ? v : []);
  const matching = rows.filter((v) => isRecord(v) && v.item === item.id); if (matching.length !== 1) throw new CallFailure('invalid_parameters', '测试用例的结论缺少或重复', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const itemResult = record(matching[0], '结果测试用例不完整');

  if (!Array.isArray(run.requirements) || !Array.isArray(itemResult.requirements)) throw new CallFailure('invalid_parameters', '缺少完整的自动化用例检查结果', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const workbook=itemResult.requirements.find((value:unknown)=>isRecord(value)&&value.requirement==='workbook_verified');
  const onlyMissingWorkbook=isRecord(workbook)&&workbook.status==='pending'&&Array.isArray(workbook.layers)&&workbook.layers.length===1&&workbook.layers.every((layer:unknown)=>isRecord(layer)&&layer.layer==='static'&&layer.verdict==='inconc'&&layer.reason==='missing_input'&&(layer.gaps===undefined||Array.isArray(layer.gaps)&&layer.gaps.every((gap:unknown)=>isRecord(gap)&&gap.reason==='missing_input')));
  if(blocking.some(error=>isRecord(error)&&error.item===item.id)&&!onlyMissingWorkbook)throw new CallFailure('invalid_parameters', '自动化用例 Excel 尚未检查正确，请先查看检查结果', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  if(isRecord(workbook)&&Array.isArray(workbook.layers)&&workbook.layers.some((layer:unknown)=>isRecord(layer)&&layer.verdict==='fail'))throw new CallFailure('invalid_parameters', '自动化用例 Excel 已确认有错误，请先改好自动化用例', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");

  for (const template of REQUIREMENTS.requirements.filter((v) => v.required && v.key !== 'workbook_verified')) {
    if (!run.requirements.some((v) => isRecord(v) && v.key === template.key && v.accepted_producer === template.accepted_producer)) throw new CallFailure('invalid_parameters', '自动化用例缺少必需的检查结果', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
    const required = itemResult.requirements.filter((v) => isRecord(v) && v.requirement === template.key);
    if (required.length !== 1 || !isRecord(required[0]) || required[0].status !== 'satisfied') throw new CallFailure('invalid_parameters', '自动化用例尚未全部检查正确；请改好错误或补齐资料后再生成自动化用例 Excel', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  }
  const contract = parseRuntimeContract(parseSubmittedJson('contract', '来源槽 contract', input.contract, '重新检查后生成工作簿')); const inventory = parseManifest(parseSubmittedJson('inventory', '来源槽 inventory', input.inventory, '重新检查后生成工作簿'));
  if (!contract.ok || !inventory.ok) throw new CallFailure('invalid_parameters', '执行器规则或测试环境清单无法读取', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const profile = parseProfile(parseSubmittedJson('profile', '来源槽 profile', input.profile, '重新检查后生成工作簿'), contract.contract, inventory.beds); if (!profile.ok) throw new CallFailure('invalid_parameters', '测试环境配置不完整', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const identity = itemResult.requirements.filter((v) => isRecord(v) && v.requirement === 'contract_methods').flatMap((v) => isRecord(v) && Array.isArray(v.claims) ? v.claims : []).find((v) => isRecord(v) && isRecord(v.statement) && v.statement.verdict === 'pass' && isRecord(v.statement.data) && v.statement.data.runtime_version === contract.contract.runtimeVersion && v.statement.data.contract_sha256 === contract.contract.pinned.identity);
  if (!identity) throw new CallFailure('invalid_parameters', '缺少本次执行器规则的检查结果', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const slots = record(submitted.slots, '缺少自动化用例'); if (!Array.isArray(slots.plan) || slots.plan.length !== 1) throw new CallFailure('invalid_parameters', '自动化用例必须只交一份', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const claim = record(slots.plan[0], '自动化用例无效'); const plan = readSlots(claim.data); if (!plan.ok) throw new CallFailure('invalid_parameters', '自动化用例不符合执行器规则', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const fields = record(item.fields, '缺少测试用例');
  if (typeof fields.autoid !== 'string' || typeof fields.title !== 'string' || !Array.isArray(fields.steps) || fields.steps.some((v) => !isRecord(v) || typeof v.text !== 'string') || fields.priority !== null && typeof fields.priority !== 'string') throw new CallFailure('invalid_parameters', '测试用例没有编号、标题、优先级或步骤原句', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  if (typeof run.build !== 'string' || !run.build) throw new CallFailure('invalid_parameters', '脚本编写缺少构建号', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  const commandClaims=itemResult.requirements.filter((value:unknown)=>isRecord(value)&&value.requirement==='commands_known').flatMap((value:unknown)=>isRecord(value)&&Array.isArray(value.claims)?value.claims:[]);const command=commandClaims.find((value:unknown)=>isRecord(value)&&isRecord(value.statement)&&value.statement.verdict==='pass'&&isRecord(value.statement.data)&&isRecord(value.statement.data.command_catalog));const verified=isRecord(command)&&isRecord(command.statement)&&isRecord(command.statement.data)?command.statement.data:undefined;const parsedCommand=verified?.command_catalog;if(!isRecord(parsedCommand)||parsedCommand.root!==run.root)throw new CallFailure('invalid_parameters', '缺少当前构建的手册和命令树检查结果；请先重新检查自动化用例再下载', "请根据本次验证中的条目、要求和错误位置修正自动化用例，再重新验证和生成工作簿");
  return { slots: plan.slots, fields: {...verifiedContext(fields.execution_context,verified?.execution_context),source_atoms:fields.source_atoms,bed_services:inventory.beds.find(bed=>bed.name===profile.profile.bed)?.services,manifest_sha256:sha256(input.inventory),criteria_review:(Array.isArray(run.groups)?run.groups:[]).find((value:unknown)=>isRecord(value)&&value.kind==='case-compile')?.criteria_review??blockReviewSources(run.sources),expected_nodes:selectedExpectedNodes(fields.expected_nodes,plan.slots), command_catalog:parsedCommand,command_identities:fields.command_identities,autoid: fields.autoid, title: fields.title, ...(Array.isArray(fields.path) ? { path: fields.path as string[] } : {}), priority: fields.priority, steps: fields.steps as Array<{ text: string }> }, contract: contract.contract, profile: profile.profile, plan_run: run.run as string, build: run.build as string, ...(isRecord(run.parameters) && run.parameters.whole === true ? { whole: true as const } : {}), generator: GENERATOR };
  });
}
/**
 * The failure lines a contract declares, and nothing else: empty when it declares none or cannot be read. Listing the commands a
 * device refused needs only these and the device sessions, so it does not depend on the version of this tool that the recipes do.
 */
export function contractFailureMarkers(contract: Uint8Array): string[] {
  try { const parsed = parseRuntimeContract(parseSubmittedJson('contract', '来源槽 contract', contract, '重新检查后生成工作簿')); if (parsed.ok && parsed.contract.failureMarkers) return parsed.contract.failureMarkers.lines; } catch { }
  return [];
}
/** Re-reading a pass needs the recipes of the run, so it throws when they cannot be computed (another tool version, a plan not verified). */
export function reviewRecipes(recipes: GenerationInput[]) {
  const assertions = new Map<string, string[]>(), unverified = new Set<string>(), blocks = new Set<string>(), absences = new Map<string, string[]>();
  for (const { slots, fields, contract, profile } of recipes) {
    const item = fields.autoid;
    const checks = checkBlockExpected(slots, fields.expected_nodes, fields.criteria_review, item, () => {
      const result = configuredExpectedSources(contract, profile, slots, fields.command_catalog, fields.execution_context);
      return result.problems.length ? [] : result.sources;
    });
    if (slots.blocks.length) blocks.add(item);
    if (slots.execution_requirements ? !coversOriginals(slots, profile, fields.expected_nodes, fields.bed_services)
        : checks.some(check => check.verdict !== 'pass')) unverified.add(item);
    // Where an output is only checked for an absent text, a pass holds when the device printed something there.
    const alone = new Set(checks.flatMap(({ data }) => (isRecord(data) && Array.isArray(data.absent_only) ? data.absent_only : [])));
    if (alone.size) absences.set(item, slots.expects.filter((check) => alone.has('/data' + check.origin)).map((check) => String(slots.steps[check.after - 1]?.args[0] ?? '')));
    // A string the plan explicitly excludes cannot excuse that string in a failure response.
    assertions.set(item, slots.expects.filter(check => check.operator !== 'not_found' && check.op !== 'not_found')
      .map(check => check.text).filter(text => typeof text === 'string' && text.length > 0));
  }
  return { assertions, unverified, blocks, absences };
}
export function passReviewInputs(input: Parameters<typeof satisfiedRecipes>[0]) {
  return { markers: contractFailureMarkers(input.contract), ...reviewRecipes(satisfiedRecipes(input)) };
}
export interface GeneratedWorkbookResult {
  sha256: string;
  generator: string;
  bytes: number;
  moved_tail?: MovedCase[];
  moved_text?: string;
}

interface RunFiles { runDir: string; resultPath: string; submissionPath: string; contractPath?: string; profilePath?: string; inventoryPath?: string }
/** The recipes of the plans that the Hub has judged correct in a downloaded run. */
export async function recipesOfFiles(input: RunFiles): Promise<GenerationInput[]> {
  const run = resolveRun(input.runDir);
  const runPath = run.file.lexical, directory = run.directory.lexical;
  const hasManifest = await lstat(join(directory, 'sources.json')).then(() => true, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error; });
  const overrides = { contract: input.contractPath, profile: input.profilePath, inventory: input.inventoryPath };
  if (hasManifest && (['contract', 'profile', 'inventory'] as const).some(slot => overrides[slot] !== undefined)) throw new CallFailure('invalid_parameters', '本次下载已有来源清单，不能另指三份来源文件', '去掉覆盖来源参数，按 sources.json 的已检查指针读取本次来源');
  const sources = hasManifest ? readManifestSlots(directory, Object.keys(overrides)) : null;
  const sourceBytes = async (slot: 'contract' | 'profile' | 'inventory') => {
    if (sources) return (await sources).get(slot)!.bytes;
    const path = overrides[slot];
    return path !== undefined ? readSubmittedFileBytes(path, slot) : readSourceBytes(directory, slot);
  };
  const [runBytes, result, submission, contract, profile, inventory] = await Promise.all([readRunFileBytes(runPath, 'run'), readRunFileBytes(input.resultPath, 'result'), readRunFileBytes(input.submissionPath, 'submission'), sourceBytes('contract'), sourceBytes('profile'), sourceBytes('inventory')]);
  return satisfiedRecipes({ run: parseSubmittedJson('run', runPath, runBytes, '重新检查后生成工作簿'), result: parseSubmittedJson('result', input.resultPath, result, '重新检查后生成工作簿'), submission: parseSubmittedJson('submission', input.submissionPath, submission, '重新检查后生成工作簿'), contract, profile, inventory });
}
/** The workbook that is sent to an executor. Where the cases do not go into one, the error has a kind of its own: the flow then runs the batches as they are, if these were to be all cases in one workbook, and stops if they are a batch. */
export function workbookToRun(recipes: GenerationInput[]): Uint8Array {
  const full = (what: string, english: string): CallFailure => ofKind({ kind: 'workbook_full' }, new CallFailure('invalid_parameters', `一份自动化用例 Excel 放不下这 ${recipes.length} 条用例：${what}`, '把脑图拆成几份，分别编译', inEnglish(`One workbook cannot hold these ${recipes.length} cases: ${english}`, 'Compile the mind map in parts')));
  const rows = recipes.reduce((sum, { slots }) => sum + rowsOfCase(slots), 0), room = recipes.length ? roomForCases(recipes[0]!.profile) : 0;
  if (rows > room) throw full(`它们要 ${rows} 行，这套测试环境的模板只有 ${room} 行`, `they take ${rows} rows, and the template of this environment has ${room}`);
  const bytes = generateWorkbookSet(recipes);
  if (bytes.length > FORMAT.max_workbook_bytes) throw full(`它有 ${bytes.length} 字节，最多 ${FORMAT.max_workbook_bytes} 字节`, `it has ${bytes.length} bytes, and ${FORMAT.max_workbook_bytes} are the most`);
  return bytes;
}
export async function generateWorkbookFile(input: RunFiles & { outPath: string }): Promise<GeneratedWorkbookResult> {
  const recipes = await recipesOfFiles(input), bytes = workbookToRun(recipes);
  await writeFile(input.outPath, bytes, { flag: 'wx', mode: 0o600 });
  const moved = volumeOrder(recipes).moved, titles = new Map(recipes.map((recipe) => [recipe.fields.autoid, recipe.fields.title] as const));
  return { sha256: sha256(bytes), generator: GENERATOR, bytes: bytes.length, ...(moved.length ? { moved_tail: moved, moved_text: movedText(moved, titles) } : {}) };
}
