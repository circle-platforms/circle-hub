import { coversOriginals, executionSheet, expectationsOf, observationFor, type UsedCall } from './runner-version.ts';
import { readTemplate } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { isLegacyRoute, type VerifiedContext } from './partition-route.ts';
import {blockReviewIdentity} from './block-review-identity.ts';
import {assertionTarget,assertionCells,runtimeBlocks} from './block-runtime.ts';
import {blockMeta,sourcePlan} from './blocks.ts';
import {authorTexts} from './generated/skills/command-tools/command-check/command-policy.ts';
import {selectedExpectedNodes} from './expected-nodes.ts';
import { typedAuthorityGaps, authorityRecovery, type AuthorityGap } from './typed-authority.ts';
// Client deterministic generator, also called solely for byte recomputation by the Hub verifier. Node built-ins only.
import { createHash } from 'node:crypto';
import { canonicalJson } from './canonical-json.ts';
import { CallFailure, isRecord } from './text.ts';
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { readSlots, type PlanSlots, type PlanStep } from './slots.ts';
import { allowedCall, type RuntimeProfile } from './profile.ts';
import { runtimeMethod, type RuntimeContract } from './runtime-contract.ts';
import { bindArguments, hasSingleLineValue } from './binding.ts';
import { encodeG, type GOptions } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { PATH_SEPARATOR, WorkbookCellError, describedRun as formatDescribedRun, pathCell, renderWorkbookXlsx, stepDescription, type WorkbookCaseRowsInput, type WorkbookStepRow } from './generated/skills/runner-workbook/workbook-writer/workbook-rows.ts';
import { volumeOrder } from './channels.ts';
import { scriptMethods, scriptRows } from './script-method.ts';
import { repeatedReads } from './repeat-read.ts';
import { callFacts, rowTexts } from './step-text.ts';
export const GENERATOR = FORMAT.generator;
export { PATH_SEPARATOR, pathCell, stepDescription };
export const describedRun = (build: string): string => formatDescribedRun(GENERATOR, build);
export interface GenerationFields extends VerifiedContext {source_atoms?:unknown;bed_services?:unknown;manifest_sha256?:string;criteria_review?:unknown;expected_nodes?:unknown; command_catalog?:unknown;command_identities?:unknown; autoid: string; title: string; path?: string[]; priority?: string | null; steps: Array<{ text: string }> }
/** `whole`: its plan run holds all the cases of a compile that passed apart (parameters.whole), for the last run of them in one workbook. */
export interface GenerationInput { slots: PlanSlots; fields: GenerationFields; contract: RuntimeContract; profile: RuntimeProfile; plan_run: string; build: string; generator?: string; whole?: true }
export class GenerationError extends CallFailure { readonly rule: string; readonly pointer: string; constructor(pointer: string, message: string, rule = 'generation') { super('invalid_parameters', `${pointer}：${message}`, rule === 'xstring_escape' ? `按 ${pointer} 检查原文字符；使用不含 _xNNNN_ 转义外观序列的原文，无法保持原意时交来源维护者检查` : `按 ${pointer} 所列生成约束修正对应输入；来源资料不满足时请来源维护者补齐，重新检查后再生成`, { path: pointer }); this.name = 'GenerationError'; this.pointer = pointer; this.rule = rule; } }
const reject = (at: string, message: string): never => { throw new GenerationError(at, message); };
export function gOptions(object: string, method: string, contract: RuntimeContract, profile: RuntimeProfile): GOptions {
  const entry = runtimeMethod(contract, object, method); const allowed = allowedCall(profile, object, method);
  return { keywordNames: entry?.parameters.filter((p) => p.kind === 'positional_or_keyword' || p.kind === 'keyword_only').map((p) => p.name) ?? [], foldNewlines: profile.fold_newlines.some((v) => v.object === object && v.method === method), wait: Object.values(allowed?.parameters ?? {}).length > 0 && Object.values(allowed?.parameters ?? {}).every((v) => v === 'wait') };
}
/**
 * What the reader of a workbook and its generator both work out of the recipes: the gaps of each plan, and the digest of the recipes in the order of the workbook.
 * Where one judgement runs the two one after the other, it hands both the same findings and each is worked out once. Gaps are kept by the very object a plan was
 * decoded into, because looking for them also completes the restore steps of that object.
 */
export interface RecipeFindings { gaps: Map<PlanSlots, AuthorityGap[]>; digest?: string }
export const recipeFindings = (): RecipeFindings => ({ gaps: new Map() });
export function recipeGaps(input: GenerationInput, slots: PlanSlots, findings: RecipeFindings): AuthorityGap[] {
  const known = findings.gaps.get(slots); if (known) return known;
  const { fields, contract, profile } = input;
  const gaps = typedAuthorityGaps(contract, profile, slots,fields.command_identities,fields.command_catalog,authorTexts(fields),fields.manifest_sha256,fields.bed_services,undefined,fields.execution_context,fields.source_atoms);
  findings.gaps.set(slots, gaps); return gaps;
}
/** The canonical recipe of one case: everything its rows are generated from. */
export function caseRecipe(input: GenerationInput, slots: PlanSlots): Record<string, unknown> {
  const { fields, contract, profile } = input;
  return { slots:sourcePlan(slots), fields: { ...(fields.execution_context!==undefined?{execution_context:fields.execution_context}:{}),...(fields.source_atoms!==undefined?{source_atoms:fields.source_atoms}:{}),expected_nodes:selectedExpectedNodes(fields.expected_nodes,slots)??null,command_catalog:fields.command_catalog??null,command_identities:fields.command_identities??null,autoid: fields.autoid, title: fields.title, path: fields.path ?? null, priority: fields.priority ?? null,...(blockMeta(slots)?{bed_services:fields.bed_services??null,manifest_sha256:fields.manifest_sha256??null,criteria_review:blockReviewIdentity(fields.criteria_review)}:{}), steps: fields.steps.map((v) => ({ text: v.text })) }, contract: { runtimeVersion: contract.runtimeVersion, digest: contract.pinned.identity }, profile, plan_run: input.plan_run, build: input.build, generator: GENERATOR };
}
/** The identity row's recipe digest: one case keeps its own recipe, several cases the ordered list of their recipes. */
export function recipeDigest(recipes: Array<Record<string, unknown>>): string {
  // The digest of the canonical JSON, taken piece by piece. The cases of a workbook hold one profile object, which is most of a recipe:
  // its text is made once, not once for every case.
  const digest = createHash('sha256'), profiles = new Map<unknown, Buffer>();
  const take = (recipe: Record<string, unknown>): void => {
    for (const [i, key] of Object.keys(recipe).sort().entries()) {
      digest.update(`${i ? ',' : '{'}${canonicalJson(key)}:`, 'utf8');
      const value = recipe[key];
      if (key !== 'profile') { digest.update(canonicalJson(value), 'utf8'); continue; }
      const text = profiles.get(value) ?? Buffer.from(canonicalJson(value), 'utf8'); profiles.set(value, text);
      digest.update(text);
    }
    digest.update('}', 'utf8');
  };
  if (recipes.length === 1) take(recipes[0]);
  else { for (const [i, recipe] of recipes.entries()) { digest.update(i ? ',' : '{"cases":[', 'utf8'); take(recipe); } digest.update(']}', 'utf8'); }
  return digest.digest('hex');
}
/**
 * Keep one author's multi-part case together. Distinct identity sets need separate workbooks as long as cases are written. The run of all cases has them in one: every row is run in the identity that it names, the one before is restored after it,
 * and the Hub gives no case a verdict whose rows were not run like that (matchesExecutionReceipt of hub/dispatch), so a case has always been able to change its identity from row to row.
 */
export function executionVolumes(inputs: GenerationInput[]): GenerationInput[][] {
  const groups = new Map<string, GenerationInput[]>();
  const volumes: GenerationInput[][] = [];
  const profiles = new Map<RuntimeProfile, string>();
  const profileOf = (profile: RuntimeProfile): string => { const known = profiles.get(profile) ?? createHash('sha256').update(canonicalJson(profile), 'utf8').digest('hex'); profiles.set(profile, known); return known; };
  for (const input of inputs) {
    const scope = input.fields.execution_context;
    if (scope === null) return reject('/context', '执行身份尚未核实');
    // A legacy method selects its route within one case. It has no workbook-wide
    // identity. The recipe digest still covers the route and every call that uses it.
    const identities = scope === undefined || isLegacyRoute(scope) ? [] : (Array.isArray(scope) ? scope : [scope])
      .map(context => canonicalJson([context.segment, context.identity]));
    // A block submission has no linear steps until it is decoded. Split it on the same
    // resources as its verified recipe, before placing any case in a workbook.
    const decoded = readSlots(input.slots);
    if (!decoded.ok) return reject('/slots', decoded.problems[0].message);
    const resources = decoded.slots.execution_requirements?.map(r => {
      const step = decoded.slots.steps[r.after - 1];
      return step && observationFor(input.profile,step,r.criterion)?.resource;
    }).filter(Boolean) ?? [];
    const key = canonicalJson([input.build, input.contract.pinned.identity, profileOf(input.profile),
      ...(input.whole ? [] : [[...new Set(identities)].sort(), [...new Set(resources)].sort()])]);
    let group = groups.get(key);
    if (!group) {
      group = [];
      groups.set(key, group);
      volumes.push(group);
    }
    group.push(input);
  }
  return volumes;
}
/** How many rows a case takes in a workbook: one for each step and each check, and the empty one after them. */
export const rowsOfCase = ({ steps, expects }: Pick<PlanSlots, 'steps' | 'expects'>): number => steps.length + expects.length + 1;
/** How many rows of cases a workbook of this environment has room for: its first row describes it, its last one closes it, and the calls that prepare the devices stand before the first case. */
export function roomForCases(profile: Pick<RuntimeProfile, 'workbook' | 'preparation' | 'certification'>): number {
  const { headerRow, lastRow } = readTemplate(profile.workbook);
  return Math.min(FORMAT.max_rows, lastRow - headerRow) - 2 - (profile.certification?.initialization_sha256 ? 0 : profile.preparation?.length ?? 0);
}
/** What stands in a workbook beside the rows of its template and those of its cases takes no more: who made it and of what, its last row, the calls that prepare the devices, the headings of its other sheets and the directory of the file. */
const OWN_BYTES = 16_384;
/** How many bytes the cases of a workbook of this environment have room for (max_workbook_bytes, README): every row of the template stands in the file, used or not. */
export function bytesForCases(profile: Pick<RuntimeProfile, 'workbook'>): number {
  return FORMAT.max_workbook_bytes - OWN_BYTES - readTemplate(profile.workbook).members.reduce((sum, { bytes }) => sum + bytes.length, 0);
}
/** Rows are constructed only here; the independent workbook reader does not call this routine to interpret input. */
export function generateWorkbook(input: GenerationInput): Uint8Array { return generateWorkbookSet([input]); }
export function generateWorkbookSet(given: GenerationInput[], options: { merged?: boolean; findings?: RecipeFindings } = {}): Uint8Array {
  if (!given.length) reject('/cases', '至少一个已检查用例才可生成');
  const inputs = volumeOrder(given).ordered;
  const first = inputs[0]; const { contract, profile } = first; const many = inputs.length > 1;
  const at = (k: number, pointer: string) => many ? `/cases/${given.indexOf(inputs[k])}${pointer}` : pointer;
  for (const [k, input] of inputs.entries()) if (input.contract.pinned.identity !== contract.pinned.identity || input.contract.runtimeVersion !== contract.runtimeVersion || input.profile !== profile && canonicalJson(input.profile) !== canonicalJson(profile) || (!options.merged && input.plan_run !== first.plan_run) || input.build !== first.build || input.generator !== first.generator) reject(at(k, '/context'), '同一份工作簿的用例必须共用同一执行器规则、配置、脚本编写运行、构建和生成器');
  if (executionVolumes(given).length !== 1) reject('/context', '同一份工作簿的执行身份或资源要求不一致');
  if (new Set(inputs.map((input) => input.fields.autoid)).size !== inputs.length) reject('/cases', '同一份工作簿里的 autoid 重复');
  if (first.generator !== undefined && first.generator !== GENERATOR) reject('/generator', '生成器版本与当前包版本不符');
  const planRuns = [...new Set(inputs.map((input) => input.plan_run))];
  if (planRuns.some((run) => !run || !run.startsWith('run_') || /[\r\n]/.test(run)) || !first.build || /[\r\n]/.test(first.build)) reject('/context', '缺少已满足的脚本编写运行号或锁定构建');
  if (contract.pinned.identity !== profile.digest || contract.runtimeVersion !== profile.runtimeVersion) reject('/identity', '执行器规则身份与配置不符');
  if(profile.seats.some(seat=>!Number.isSafeInteger(seat.ordinal)||seat.ordinal<0||seat.ordinal>=profile.device_count))reject('/profile/seats','框架取不到那台设备，这份自动化用例 Excel 不会执行测试：对象序号超出冻结预检容量');
  const plans: PlanSlots[] = inputs.map((input, k) => { const read = readSlots(input.slots); if (!read.ok) reject(at(k, '/slots'), read.problems[0].pointer + ' ' + read.problems[0].message); return read.ok ? read.slots : input.slots; });
  const findings = options.findings ?? recipeFindings(), digest = findings.digest ??= recipeDigest(inputs.map((input, k) => caseRecipe(input, plans[k])));
  const again = inputs.map(({ fields }, k) => repeatedReads(contract, profile, plans[k], fields.command_catalog, fields.execution_context));
  const cases = inputs.map((input, k) => buildCaseInput(input, plans[k], (pointer) => at(k, pointer), findings, again[k]));
  const preparation = preparationRows(first, plans[0]);
  if (preparation.length && !profile.certification?.initialization_sha256) cases[0] = { ...cases[0], preparation: { statementStart: FORMAT.preparation_statement, steps: preparation } };
  const used: UsedCall[] = [];
  if (profile.certification) {
    let row = readTemplate(profile.workbook).headerRow + 2;
    for (const [k, plan] of plans.entries()) {
      const { autoid, expected_nodes } = inputs[k].fields;
      if (!k) for (const call of profile.preparation ?? []) used.push({ ...call, autoid, row: profile.certification.initialization_sha256 ? 0 : row++, initialization: true, expectations: [] });
      for (const [index, step] of plan.steps.entries()) {
        used.push({ ...(again[k].get(index) ?? step), autoid, row: row++, expectations: expectationsOf(plan, index, profile, expected_nodes) });
        for (const check of cases[k].steps[index].assertions) used.push({
          object: check.object, method: check.method, args: [check.g], keywords: {}, autoid, row: row++,
          checkpoint: true, expectations: [], save_as: check.h, input_register: check.i,
        });
      }
      row++;
    }
  }
  const requirements = profile.certification && executionSheet(profile.certification,contract,used);
  if (requirements === null) reject('/runtime/certification', '工作簿使用了未认证的方法、参数或运行能力');
  const column = (number: number) => String.fromCharCode(64 + number);
  const scripts = scriptRows(plans.map((plan, k) => ({ autoid: inputs[k].fields.autoid, scripts: plan.scripts }))), sheet = scriptMethods(contract);
  try {
    return renderWorkbookXlsx({
      book: profile.workbook,
      requirements: requirements?.rows,
      ...(scripts.length && sheet ? { scripts: { name: sheet.sheet, header: sheet.header, rows: scripts } } : {}),
      identity: { ...(requirements ? { H: requirements.minimum } : {}), B: profile.certification?.protocol ?? contract.runtimeVersion, C: contract.pinned.identity, [column(FORMAT.identity_generator_column)]: GENERATOR, [column(FORMAT.identity_recipe_column)]: digest },
      description: describedRun(first.build),
      cases,
      maxRows: FORMAT.max_rows,
      maxCellChars: FORMAT.max_cell_chars,
    });
  } catch (error) {
    if (error instanceof WorkbookCellError) throw new GenerationError(error.pointer, error.message, error.rule);
    throw error;
  }
}
/** The deployment's calls before the first case, as rows that open that case. They come from the profile and not from a plan, so each is
 *  held to what the contract enables and the profile allows for a device call, and to nothing a plan's own checks decide. */
function preparationRows(input: GenerationInput, slots: PlanSlots): WorkbookStepRow[] {
  const { contract, profile } = input; const includeBlockCols = Boolean(blockMeta(slots));
  return (profile.preparation ?? []).map((call, i) => {
    const at = `/profile/preparation/${i}`;
    const method = runtimeMethod(contract, call.object, call.method); const allowed = allowedCall(profile, call.object, call.method);
    if (!method || !allowed) return reject(at, '测试执行前的调用必须是执行器规则启用且配置了参数角色的调用');
    const bound = bindArguments(method, call, at); if (bound.problems.length) reject(bound.problems[0].pointer, bound.problems[0].message);
    for (const value of bound.values) if ((allowed.unsupplied ?? []).includes(value.name) || !Object.hasOwn(allowed.parameters, value.name) || ['executor_return', 'literal_assertion', 'wait'].includes(allowed.parameters[value.name])) reject(value.pointer, '测试执行前的调用只能填写配置了角色的设备命令和执行器选项参数');
    const seat = profile.seats.find((v) => v.object === call.object);
    if (!seat || seat.ordinal >= profile.device_count) reject(at, '测试执行前的调用必须发给预检设备数以内的座位');
    let g: string; try { g = encodeG(call, gOptions(call.object, call.method, contract, profile)); } catch (e) { return reject(`${at}/G`, e instanceof Error ? e.message : 'G 无法往返'); }
    return { description: FORMAT.preparation_description, object: call.object, method: call.method, g, h: '', i: '', includeBlockCols, assertions: [] };
  });
}
/** again: the steps whose command the executor reads again, each as its row calls it. */
function buildCaseInput(input: GenerationInput, slots: PlanSlots, at: (pointer: string) => string, findings: RecipeFindings, again: ReadonlyMap<number, PlanStep>): WorkbookCaseRowsInput {
  const { fields, contract, profile } = input;
  const gaps = recipeGaps(input, slots, findings);
  if (gaps.length) reject(at('/contract'), authorityRecovery(gaps));
  if (slots.bucket !== profile.bed || typeof fields.autoid !== 'string' || !new RegExp(profile.workbook.autoid_pattern, 'u').test(fields.autoid)) reject(at('/fields/autoid'), '测试环境或 autoid 与已验证输入不符');
  if (typeof fields.title !== 'string' || !fields.title || !Array.isArray(fields.steps) || fields.steps.some((v) => typeof v.text !== 'string')) reject(at('/fields'), '缺少条目标题或步骤原文');
  const path = pathCell(fields.path); if (path === null || fields.path!.at(-1) !== fields.title) reject(at('/fields/path'), '缺少用例在脑图里的层级路径（从根到本用例的节点原文），或路径末尾不是本用例标题；重新开始运行以取得当前投影');
  if (slots.execution_requirements ? !coversOriginals(slots,profile,fields.expected_nodes,fields.bed_services) : !slots.expects.length) reject(at('/expects'), '至少一条溯源预期结果才可生成');
  const includeBlockCols = Boolean(blockMeta(slots));
  const steps: WorkbookStepRow[] = [], shown = rowTexts(slots, again, callFacts(profile.allowed, isRecord(fields.command_catalog) ? fields.command_catalog.policy : undefined));
  for (const [i, step] of slots.steps.entries()) {
    const method = runtimeMethod(contract, step.object, step.method); const allowed = allowedCall(profile, step.object, step.method);
    if (!method) reject(at(`/steps/${i}`), '步骤必须是执行器规则启用的调用');
    if (!allowed) reject(at(`/steps/${i}`), '启用调用缺少参数角色配置，请先在配置里给参数定角色');
    if (Object.values(allowed!.parameters).some((v) => v === 'literal_assertion')) reject(at(`/steps/${i}`), '断言只写入 expects，不能直接写在 steps');
    const bound = bindArguments(method!, step, at(`/steps/${i}`), new Set(Object.entries(allowed!.parameters).filter(([, role]) => role === 'executor_return').map(([name]) => name))); if (bound.problems.length) reject(bound.problems[0].pointer, bound.problems[0].message);
    for (const value of bound.values) {
      if ((allowed!.unsupplied ?? []).includes(value.name)) reject(value.pointer, '该参数已声明永不传入');
      if (!Object.hasOwn(allowed!.parameters, value.name)) reject(value.pointer, '参数没有角色，请在配置里给它定角色');
      if (allowed!.parameters[value.name] === 'executor_return') reject(value.pointer, '该参数由执行器提供上一步的返回，模型不能填写');
      if (allowed!.parameters[value.name] === 'wait' && (!/^[0-9]+$/.test(String(value.value)) || Number(value.value) < 1 || profile.max_wait_seconds === null || Number(value.value) > profile.max_wait_seconds || value.pointer.includes('/keywords/') && Object.values(allowed!.parameters).every((role) => role === 'wait'))) reject(value.pointer, '等待必须是配置上限内的正整数位置参数');
    }
    const seat = profile.seats.find((v) => v.object === step.object);
    if (seat && seat.ordinal >= profile.device_count) reject(at(`/steps/${i}`), '座位序号超出预检设备数；派发前还须重核实际设备数');
    const row = again.get(i) ?? step;
    let g: string; try { g = encodeG(row, gOptions(row.object, row.method, contract, profile)); } catch (e) { return reject(at(`/steps/${i}/G`), e instanceof Error ? e.message : 'G 无法往返'); }
    const assertions = [];
    for (const [k, expect] of slots.expects.entries()) if (expect.after === i + 1) {
      const rawOutput = Array.isArray(runtimeBlocks(contract)?.output_methods) && runtimeBlocks(contract)!.output_methods.some((row: unknown) => isRecord(row) && row.object === step.object && row.method === step.method && row.output === 'raw_text');
      if (!blockMeta(slots)&&!rawOutput&&!Object.values(allowed!.parameters).some((v) => v === 'device_cli' || v === 'host_shell' || v === 'device_readonly_shell')) reject(at(`/expects/${k}/after`), '预期结果不能跟在等待或断言之后');
      if (!expect.register&&!hasSingleLineValue(expect.text)) reject(at(`/expects/${k}/text`), '断言必须是有效单行原文，没有边缘空白、公式前缀或占位符');
      const target=assertionTarget(contract,profile,expect);if(!target)reject(at(`/expects/${k}`),'缺断言方法声明');
      const assertionSeat=profile.seats.find(value=>value.object===target!.call.object);
      if(assertionSeat&&assertionSeat.ordinal>=profile.device_count)reject(at(`/expects/${k}`),'断言对象的座位超出预检设备数');
      const cells=assertionCells(expect,target!);
      const text=expect.register?'':encodeG({args:[cells.g],keywords:{}},{literalAssertion:true});
      // The count of a check stands in column I, also in a plan of steps, whose other rows end at G.
      assertions.push({ object: target!.call.object, method: target!.call.method, g: text, h: cells.h, i: cells.i, includeBlockCols: includeBlockCols || expect.count !== undefined });
    }
    steps.push({ description: shown[i], object: row.object, method: row.method, g, h: step.save_as ?? '', i: step.input_register ?? '', includeBlockCols, assertions });
  }
  if (slots.expects.some((v) => v.after < 1 || v.after > slots.steps.length)) reject(at('/expects/after'), '预期结果的步骤号越界');
  return { autoid: fields.autoid, path, priority: FORMAT.case_priority, statementStart: FORMAT.statement_type, steps };
}
