import { coversOriginals, executionSheet, expectationsOf, type UsedCall } from './runner-version.ts';
import { REQUIREMENTS_ID, REQUIREMENTS_PART, SCRIPTS_ID, SCRIPTS_PART } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { scriptMethods, scriptRows } from './script-method.ts';
import { callFacts, rowTexts } from './step-text.ts';
import { repeatCall, repeatedReads } from './repeat-read.ts';
import { isLegacyGlobalRoute, isLegacyRoute } from './partition-route.ts';
import { executionContextGaps, executionContextProof, requiredContext, type ContextProof } from './managed-sessions.ts';
import { captureLifecycleGaps } from './block-checks.ts';
import {blockReviewIdentity} from './block-review-identity.ts';
import {assertionTarget,assertionCells,runtimeBlocks,blockRuntimeGaps} from './block-runtime.ts';
import {planCommands} from './plan-commands.ts';
import {prepareRestores} from './block-restore.ts';
import {blockMeta,identifier,sourcePlan} from './blocks.ts';
import {cellTemplate} from './cell-selection.ts';
import {selectedExpectedNodes} from './expected-nodes.ts';
// Independent semantic interpretation of xlsx@1. Only the final identity check calls the client generator.
import { createHash } from 'node:crypto';
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { readWorkbookModel, type WorkbookRow, type WorkbookSheet } from './generated/skills/runner-workbook/workbook-writer/xlsx-model.ts';
import { decodeG } from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import { canonicalJson } from './canonical-json.ts';
import { readSlots, type PlanSlots } from './slots.ts';
import { parseRuntimeContract, runtimeMethod } from './runtime-contract.ts';
import { allowedCall } from './profile.ts';
import { bindArguments } from './binding.ts';
import { checkDocuments, checkWorkbookPlan, type CheckDocuments } from './checks.ts';
import { generateWorkbookSet, caseRecipe, recipeDigest, recipeFindings, recipeGaps, pathCell, describedRun, type GenerationInput, type GenerationFields, type RecipeFindings } from './generate.ts';
import { movedText, volumeOrder, type MovedCase } from './channels.ts';
import { readTemplate, TemplateError, type WorkbookTemplate } from './generated/skills/runner-workbook/workbook-writer/workbook-template.ts';
import { isRecord, markers, readObjectByRef, type Outcome, opened, sealed } from './text.ts';
import { unpacked } from './packed.ts';
export interface WorkbookProblem { rule: string; pointer: string; message: string }
export interface ReadExecution { row: number; object: string; method: string; args: string[]; keywords: Record<string, string | number>; assertion: boolean;h?:string;i?:string }
export interface ExecutionRuntime {
  bindings?: string[];
  initialization_sha256?: string;
  protocol: string; minimum: string; interface_sha256: string; runners: Record<string,string>;
  services: {name: string; binding_sha256: string; authenticated: boolean; file?: {bytes:number;sha256:string}}[];
}
export type WorkbookRead = { ok: true; execution_runtime?: ExecutionRuntime; executions: ReadExecution[]; autoids: string[]; execution_contexts?: Record<string, ContextProof[]> } | { ok: false; problems: WorkbookProblem[] };
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
/** A further sheet holds these rows of plain texts and nothing else. */
function plainSheet(sheet: WorkbookSheet | undefined, name: string, part: string, expected: ReadonlyArray<readonly string[]>): boolean {
  if (!sheet || sheet.part !== part || sheet.name !== name || sheet.state !== 'visible' || !sheet.relationshipType.endsWith('/worksheet') || sheet.rows.length !== expected.length) return false;
  return sheet.rows.every((row, i) => {
    if (row.hidden || row.number !== i + 1) return false;
    const wanted = expected[i], seen = new Set<number>();
    for (const cell of row.cells) {
      const column = cell.reference.charCodeAt(0) - 65;
      if (cell.formula || cell.type !== 'inlineStr' || cell.reference !== String.fromCharCode(65 + column) + row.number || seen.has(column) || wanted[column] !== cell.text) return false;
      seen.add(column);
    }
    return wanted.every((text, column) => text === '' || seen.has(column));
  });
}
export function readWorkbook(input: unknown, recipes: GenerationInput | GenerationInput[], findings: RecipeFindings = recipeFindings()): WorkbookRead {
  const problems: WorkbookProblem[] = []; const issue = (rule: string, pointer: string, message: string) => problems.push({ rule, pointer, message });
  const model = readWorkbookModel(input); if (!model) return { ok: false, problems: [{ rule: 'model', pointer: '', message: '不是完整的 xlsx@1 模型' }] };
  const set = volumeOrder(Array.isArray(recipes) ? recipes : [recipes]).ordered; if (!set.length) return { ok: false, problems: [{ rule: 'slots', pointer: '/slots', message: '没有可检查的自动化用例' }] };
  const plans: PlanSlots[] = [];
  for (const recipe of set) {
    const slots = readSlots(recipe.slots);
    if (!slots.ok) return { ok: false, problems: [{ rule: 'slots', pointer: '/slots', message: '自动化用例不完整' }] };
    if (blockMeta(slots.slots) && slots.slots.steps.some((step) => step.restore_for !== undefined)) {
      const resolved = planCommands(recipe.contract, recipe.profile, slots.slots, recipe.fields.command_catalog, recipe.fields.execution_context);
      const gaps = prepareRestores(recipe.contract, recipe.profile, slots.slots, recipe.fields.command_catalog, resolved.byPointer, recipe.fields.manifest_sha256);
      if (gaps.length) return { ok: false, problems: gaps.map((gap) => ({ rule: 'restore', pointer: gap.pointer, message: gap.message })) };
    }
    if (slots.slots.steps.some(step => step.cell_input)) {
      for (const gap of blockRuntimeGaps(recipe.contract, recipe.profile, slots.slots, recipe.fields.command_catalog)) issue('register', gap.pointer, gap.message);
    }
    plans.push(slots.slots);
  }
  const recipe = set[0]; const profile = recipe.profile; const book = profile.workbook;
  let template: WorkbookTemplate;
  try { template = readTemplate(book); } catch (error) { if (error instanceof TemplateError) return { ok: false, problems: [{ rule: 'template', pointer: '/profile/workbook/template', message: error.message }] }; throw error; }
  const headerRow = template.headerRow;
  const certification = profile.certification;
  let execution_runtime: ExecutionRuntime | undefined;
  const parts = template.members.map(v => v.name);
  const relations = [...template.relationships];
  if (certification) {
    parts.push(REQUIREMENTS_PART);
    relations.push({ source: 'xl/workbook.xml', id: REQUIREMENTS_ID, type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet', target: 'worksheets/sheet2.xml' });
  }
  const scripts = scriptRows(set.map((value, k) => ({ autoid: value.fields.autoid, scripts: plans[k].scripts }))), scriptSheet = scripts.length ? scriptMethods(recipe.contract) : null;
  if (scriptSheet) {
    parts.push(SCRIPTS_PART);
    relations.push({ source: 'xl/workbook.xml', id: SCRIPTS_ID, type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet', target: 'worksheets/sheet3.xml' });
    const at = certification ? 2 : 1;
    if (!plainSheet(model.sheets[at], scriptSheet.sheet, SCRIPTS_PART, [scriptSheet.header, ...scripts])) issue('scripts', `/sheets/${at}`, '脚本工作表与自动化用例里的脚本不一致');
  }
  if (JSON.stringify(model.members.map((v) => v.name).sort()) !== JSON.stringify(parts.sort())) issue('members', '/members', '工作簿里的部件必须恰好是执行器模板的部件');
  if(model.nulRemoved>0)issue('subset','/nulRemoved','解析移除了 NUL，不属于生成器原字节子集');
  const relation='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const relationKey = (value: { source: string; id: string; type: string; target: string }) => JSON.stringify([value.source, value.id, value.type, value.target]);
  if (JSON.stringify(model.relationships.map(relationKey).sort()) !== JSON.stringify(relations.map(relationKey).sort())) issue('subset', '/relationships', '部件的关系与执行器模板不一致');
  if (model.sharedStrings.length || model.relationships.some((v) => v.external || v.type.endsWith('/sharedStrings'))) issue('subset', '/relationships', '不接受共享字符串或外部关系');
  if (model.sheets.length !== 1 + (certification ? 1 : 0) + (scriptSheet ? 1 : 0)) issue('sheets', '/sheets', '工作表数量与运行协议不符');
  const sheet = model.sheets[0]; if (!sheet) return { ok: false, problems };
  if (sheet.relationshipType!==relation+'worksheet' || sheet.name !== book.sheet || sheet.part !== FORMAT.worksheet_part || sheet.state !== 'visible') issue('sheets', '/sheets/0', '表名、部件或可见性不符合生成子集');
  const rows = new Map<number, WorkbookRow>(); const values = new Map<number, string[]>(); let previous = 0;
  for (const [r, row] of sheet.rows.entries()) {
    if (row.number <= previous || row.number > FORMAT.max_rows || row.hidden && row.number !== 1) issue('subset', `/sheets/0/rows/${r}`, '行号重复、乱序、过大或有隐藏行'); previous = row.number; rows.set(row.number, row);
    const grid = Array<string>(9).fill(''); const columns = new Set<number>();
    for (const [c, cell] of row.cells.entries()) {
      const at = `/sheets/0/rows/${r}/cells/${c}`; const match = /^([A-Z])([1-9][0-9]*)$/.exec(cell.reference);
      if (!match || Number(match[2]) !== row.number || match[1] > 'I' && row.number > headerRow) { issue('subset', at, '表头以下的单元格超出 A–I，或与行号不符'); continue; }
      const column = match[1].charCodeAt(0) - 65;
      if (column > 8) continue;
      if (columns.has(column)) issue('subset', at, '单元格坐标重复'); columns.add(column); grid[column] = cell.text;
      if (cell.formula || cell.text.startsWith('=')) issue('formula', at, '不接受公式或以等号开头的值');
      if (row.number > headerRow && (!FORMAT.cell_types.includes(cell.type) || cell.type === 'n' && cell.text !== '' && column !== 2)) issue('subset', at, '只接受内联字符串及 C 列数字');
      if (cell.text.length > FORMAT.max_cell_chars) issue('subset', at, '单元格超出文字上限');
      if (row.number > headerRow && column === 2 && cell.text !== '' && (cell.type !== 'n' || !/^[0-9]+$/.test(cell.text) || Number(cell.text) === 1)) issue('initialization', at, 'C 列必须是非初始化的数字类型');
    }
    values.set(row.number, grid);
  }
  const grid = (number: number) => values.get(number) ?? Array<string>(9).fill('');
  const headers = [...values].filter(([, cells]) => JSON.stringify(cells) === JSON.stringify(book.header));
  if (headers.length !== 1 || headers[0][0] !== headerRow) issue('header', '/sheets/0', `必须恰好一个九列表头，且在执行器模板的第 ${headerRow} 行`);
  const identities = [...values].filter(([, cells]) => cells[0] === book.identity_marker);
  if (identities.length !== 1 || identities[0][0] !== 1) issue('identity', '/sheets/0', '必须恰好一行身份标记，位于表头上方');
  const identity = grid(1);
  if (identity[1] !== (certification?.protocol ?? recipe.contract.runtimeVersion) || identity[2] !== recipe.contract.pinned.identity || identity[3] || identity[4]) issue('identity', '/sheets/0/rows/0', '运行时/执行器规则身份不符，或认证请求 D/E 格不为空');
  if (identity[FORMAT.identity_generator_column - 1] !== FORMAT.generator) issue('generator', '/sheets/0/rows/0', '工作簿生成器版本与本运行锁定包的生成器版本不符');
  if (identity[FORMAT.identity_recipe_column - 1] !== (findings.digest ??= recipeDigest(set.map((value, k) => caseRecipe({ ...value, generator: FORMAT.generator }, plans[k]))))) issue('recipe', '/sheets/0/rows/0', '工作簿没有绑定当前完整槽位、来源字段及配置');
  const reference = `'${book.sheet.replaceAll("'", "''")}'!$A$${headerRow}:$I$${headerRow}`;
  const ranges = model.definedNames.filter((value) => value.name === book.range_name);
  if (ranges.length !== 1 || ranges[0].scope !== null || ranges[0].reference !== reference) issue('range', '/definedNames', '范围名必须是工作簿级，唯一且正好指向九列表头');
  // A certified workbook preparation lives outside all case rows.
  const preparation = certification?.initialization_sha256 ? [] : profile.preparation ?? [];
  const expectedLast = headerRow + 2 + preparation.length + plans.reduce((sum, value) => sum + value.steps.length + value.expects.length + 1, 0);
  const starts: number[] = []; { let at = headerRow + 2; for (const [k, value] of plans.entries()) { starts.push(at); at += (k === 0 ? preparation.length : 0) + value.steps.length + value.expects.length + 1; } }
  const planAt = (number: number): PlanSlots => { let k = 0; while (k + 1 < starts.length && number >= starts[k + 1]) k++; return plans[k]; };
  if (sheet.lastRow !== template.lastRow || [...values].some(([number, cells]) => number > expectedLast && cells.some(Boolean))) issue('closing', '/sheets/0', '结束行之后不能再有内容，模板的行数不能变');
  if (JSON.stringify(grid(expectedLast)) !== JSON.stringify(book.closing_row)) issue('closing', '/sheets/0', '结束行与配置不符');
  const description = headerRow + 1;
  if (grid(expectedLast - 1).some(Boolean) || grid(description)[2] !== '0' || grid(description)[3] !== describedRun(recipe.build) || grid(description).some((v, i) => i !== 2 && i !== 3 && v !== '')) issue('description', '/sheets/0', '自动化用例 Excel 的说明与脚本编写或构建号不符，说明行的执行内容必须为空');
  // Scan every post-header E–I row, including description, blank and closing rows. Registers live within one case, as in
  // the reference runner: it resets them at every row that starts a case (an autoid in A on a row whose C is not the init
  // type 1) to the registers its init rows captured, and clears them before each case's init. This generator writes no init rows, so every case
  // starts without registers; inside a case a name is still captured once.
  const initRegisters=new Set<string>(),initCells=new Set<string>(),caps=runtimeBlocks(recipe.contract); let registers=new Set<string>(),cellRegisters=new Set<string>();
  const executions: ReadExecution[] = []; const executionByRow = new Map<number, ReadExecution>();
  for (const [number, cells] of values) {
    if (number <= headerRow || number === expectedLast) continue;
    const init = cells[2] === '1';
    if (cells[0] !== '' && !init) {registers = new Set(initRegisters);cellRegisters=new Set(initCells);}
    if (!cells.slice(4).some(Boolean)) continue;
    const at = `/sheets/0/rows/${number - 1}`; const [object, method, g, h, variable] = cells.slice(4); const block = !!blockMeta(planAt(number));
    const entry = runtimeMethod(recipe.contract, object, method); const allowed = allowedCall(profile, object, method) ?? repeatCall(profile, object, method);
    const counts = Array.isArray(caps?.operators) && caps.operators.some((row: any) => row.op === 'found_times' && row.object === object && row.method === method);
    if (!object || !method || !entry || !allowed || !block&&(!g||h||variable&&!counts)) { issue('execution', at, 'E/F/G 必须是启用且角色配置完整的调用，H/I 必须为空'); continue; }
    const seat = profile.seats.find((v) => v.object === object); if (seat && seat.ordinal >= profile.device_count) issue('seat', at, '座位序号不小于预检设备数');
    const assertion = Object.values(allowed.parameters).some((role) => role === 'literal_assertion');
    const wait = Object.values(allowed.parameters).length > 0 && Object.values(allowed.parameters).every((role) => role === 'wait');
    if (!assertion && !variable && (/[\r\n\v\f\u0085\u2028\u2029]/.test(g) || g.trim() !== g || /\{(?:0)?\}/.test(g))) issue('execution', at, '普通调用 G 必须是单行最终文字，没有占位符或首尾空白');
    try {
      const decoded = decodeG(g, { literalAssertion: assertion, wait, foldNewlines: profile.fold_newlines.some((v) => v.object === object && v.method === method) });
      const selection=Array.isArray(caps?.cell_methods)&&caps.cell_methods.some((row:any)=>row.object===object&&row.method===method);
      const restore=Array.isArray(caps?.restore_methods)&&caps.restore_methods.some((row:any)=>row.object===object&&row.method===method);
      const cellBound=!!variable&&(selection||cellRegisters.has(variable));
      if (!assertion) for (const problem of bindArguments(entry, { object, method, ...decoded,...(variable?{input_register:variable,...(restore?{restore_for:0}:cellBound?{cell_input:true}:{}),...(selection?{block_kind:'SELECT_CELL'}:{})}:{}) }, at).problems) issue('signature', problem.pointer, problem.message);
      if(block||counts){
        if(assertion){
          if(h&&!registers.has(h))issue('register',at,'检查点预期结果寄存器未先捕获');
          if(counts){if(h||!recipe.contract||!variable||!Array.from(variable).every(char=>char>='0'&&char<='9')||!Number.isSafeInteger(Number(variable))||Number(variable)<1)issue('register',at,'次数检查点需要 H 空及 I 正整数');}
          else if(variable&&!registers.has(variable))issue('register',at,'检查点实际原文寄存器未先捕获');
          if(!g&&!h)issue('assertion',at,'检查点缺字面或预期结果寄存器');
        }else{
          if(!g)issue('execution',at,'普通调用 G 不能为空');
          if(selection){
            if(!variable||!registers.has(variable)||cellRegisters.has(variable)||caps?.cell_inputs!==true||decoded.args[0]!=='{}')issue('register',at,'取格输入必须是本条先前保存的完整设备输出');
          }else if(variable&&cellRegisters.has(variable)){
            if(caps?.cell_inputs!==true||!decoded.args.length||!cellTemplate(decoded.args[0]))issue('register',at,'普通回填必须使用已声明的单格输入和首位置参数模板');
          }else if(variable&&(!registers.has(variable)||!restore||decoded.args.length!==1||decoded.args[0]!=='{}'))issue('register',at,'普通 I 仅用于已捕获原文的声明还原守卫或已取出的单格');
          if(h){if(!identifier(h)||registers.has(h)||!Array.isArray(caps?.output_methods)||!caps.output_methods.some((row:any)=>row.object===object&&row.method===method&&row.output===(selection?'cell_text':'raw_text')))issue('register',at,'H 保存名必须在本条唯一，且方法声明完整原文或单格返回');else{registers.add(h);if(selection){cellRegisters.add(h);if(init)initCells.add(h);}if(init)initRegisters.add(h);}}
        }
      }
      const execution = { row: number, object, method, ...decoded, assertion,...(block||counts?{h,i:variable}:{}) }; executions.push(execution); executionByRow.set(number, execution);
    } catch (error) { issue('G', at, error instanceof Error ? error.message : 'G 无法按执行器规则读取'); }
  }
  const cases = [...values].filter(([number, cells]) => number > headerRow && number < expectedLast && cells[0] !== '');
  if (cases.length !== set.length || cases.some(([number, cells], k) => number !== starts[k] || cells[0] !== set[k].fields.autoid || !new RegExp(book.autoid_pattern, 'u').test(cells[0]) || !cells[4]) || new Set(set.map((value) => value.fields.autoid)).size !== set.length) issue('autoid', '/sheets/0', set.length === 1 ? '必须只有一个测试用例 ID，与测试用例一致，第一步执行内容不能为空' : '每条自动化用例的测试用例 ID 必须依次填写且互不重复，第一步执行内容不能为空，用例之间不能夹入其他测试用例 ID');
  const used: UsedCall[] = certification?.initialization_sha256
    ? (profile.preparation ?? []).map(call => ({ ...call, autoid:'', row:0, initialization:true, expectations:[] })) : [];
  const contexts: Record<string, ContextProof[]> = Object.create(null);
  let row = headerRow + 2;
  for (const [k, recipe] of set.entries()) { const plan = plans[k]; let statement = FORMAT.statement_type;
  const resolved = planCommands(recipe.contract, profile, plan, recipe.fields.command_catalog, recipe.fields.execution_context);
  if (isLegacyGlobalRoute(recipe.fields.execution_context) && plan.steps.some(step => step.method === 'cmd_eng')) {
    // Recompute the auxiliary read authorization from the locked recipe. A workbook or its receipt cannot supply it.
    const gaps = recipeGaps(recipe, plan, findings);
    for (const gap of gaps) issue('execution', gap.pointer, gap.message);
  } else {
    for (const gap of executionContextGaps(profile, plan.steps, recipe.fields.execution_context, { contract: recipe.contract, sourceAtoms: recipe.fields.source_atoms, bedServices: recipe.fields.bed_services, executionRequirements: plan.execution_requirements, globalOnlyStepIndexes: resolved.globalOnlyStepIndexes, globalOnlyChangeIndexes: resolved.globalOnlyChangeIndexes })) issue('execution', gap.pointer, gap.message);
    for (const gap of captureLifecycleGaps(recipe.contract, profile, plan)) issue('execution', gap.pointer, gap.message);
    for (const gap of isLegacyRoute(recipe.fields.execution_context) ? resolved.problems : resolved.sessionTransitionProblems) issue('execution', gap.pointer, gap.message);
  }
  const captured = new Map<string,ReadExecution>(), again = repeatedReads(recipe.contract, profile, plan, recipe.fields.command_catalog, recipe.fields.execution_context, resolved), shown = rowTexts(plan, again, callFacts(profile.allowed, isRecord(recipe.fields.command_catalog) ? recipe.fields.command_catalog.policy : undefined));
  const prepared = k === 0 && preparation.length > 0;
  if (prepared) for (const [j, call] of preparation.entries()) {
    const actual = executionByRow.get(row); const cells = grid(row);
    if (certification && actual) used.push({ ...actual, autoid: set[k].fields.autoid, initialization: true, expectations: [] });
    if (!actual || actual.assertion || actual.object !== call.object || actual.method !== call.method || canonicalJson(actual.args) !== canonicalJson(call.args) || canonicalJson(actual.keywords) !== canonicalJson(call.keywords) || cells[2] !== String(FORMAT.preparation_statement + j) || cells[1] !== (j === 0 ? FORMAT.case_priority : '') || cells[3] !== FORMAT.preparation_description || cells[7] !== '' || cells[8] !== '') issue('preparation', `/sheets/0/rows/${row - 1}`, '第一条自动化用例开头的测试执行前调用与测试环境配置声明的不一致');
    row++;
  }
  for (const [i, step] of plan.steps.entries()) {
    // What a step sends is held to the plan, also in a row that reads it again: that one is worked out here from the plan and the contract, not taken from the workbook.
    const actual = executionByRow.get(row), made = again.get(i) ?? step; const cells = grid(row);
    if (certification && actual && (!plan.execution_requirements || coversOriginals(plan,profile,recipe.fields.expected_nodes,recipe.fields.bed_services))) {
      used.push({ ...actual, autoid: recipe.fields.autoid, cleanup: step.cleanup, save_as: actual.h, input_register: actual.i,
        expectations: expectationsOf(plan,i,profile,recipe.fields.expected_nodes) });
    }
    if (!actual || actual.assertion || actual.object !== made.object || actual.method !== made.method || canonicalJson(actual.args) !== canonicalJson(made.args) || canonicalJson(actual.keywords) !== canonicalJson(made.keywords) || cells[2] !== String(statement++) || cells[1] !== (i === 0 && !prepared ? FORMAT.case_priority : '') || cells[3] !== [i === 0 ? pathCell(recipe.fields.path) : null, shown[i]].filter((value) => value !== null).join('\n')||blockMeta(plan)&&(cells[7]!== (step.save_as??'')||cells[8]!== (step.input_register??''))) issue('step', `/sheets/0/rows/${row - 1}`, '执行行逐个回读后与槽位或原文字段不一致');
    row++;
    const allowed = allowedCall(profile, step.object, step.method);
    if (allowed?.parameters.context === 'execution_context' && actual) {
      const proof = executionContextProof(profile, recipe.contract, actual, step.method);
      if (!proof) issue('execution', `/sheets/0/rows/${actual.row - 1}`, '受管会话行没有匹配的上下文或唯一设备命令');
      else {
        if (proof.input_register) {
          const selector = captured.get(proof.input_register), source = selector?.i && captured.get(selector.i);
          const definition = blockMeta(plan)?.registers.get(proof.input_register);
          const block = definition?.cell && plan.blocks.find(b => b.id === definition.block);
          if (!source || !selector || !block || block.kind !== 'SELECT_CELL' || !step.cell_input || !cellTemplate(actual.args[0] ?? '')) {
            issue('register', '/steps/' + i, '受管命令缺少原始输出与取格绑定');
          } else {
            const unescape = (v: string) => v.replaceAll('{{','{').replaceAll('}}','}');
            proof.selection = {
              source_row: source.row, selector_row: selector.row, template: actual.args[0],
              ...(recipe.contract.cellOutputType ? {address_family:recipe.contract.cellOutputType} : {}),
              separator: unescape(block.table.separator), columns: block.table.columns, column: block.column,
              header: block.table.header, key_value: block.table.format === 'key_value',
              ...(block.select.where ? { where: block.select.where.map((w: {column: number;value: string}) =>
                ({column: w.column, value: unescape(w.value)})) } : {row: block.select.row}),
            };
          }
        }
        if (certification && plan.execution_requirements && coversOriginals(plan,profile,recipe.fields.expected_nodes,recipe.fields.bed_services)) {
          const required = expectationsOf(plan,i,profile,recipe.fields.expected_nodes);
          if (required.length) proof.observations = required.map(({rule}) => {
            const {minimum:_minimum,...test}=rule!;
            return test;
          });
        }
        (contexts[recipe.fields.autoid] ??= []).push(proof);
      }
    }
    if (actual?.h) captured.set(actual.h,actual);
    for (const expect of plan.expects.filter((v) => v.after === i + 1)) {
      const actual = executionByRow.get(row); const cells = grid(row);
      const target=assertionTarget(recipe.contract,profile,expect),expected=target?assertionCells(expect,target):null;
      if (certification && actual) used.push({ ...actual, autoid: recipe.fields.autoid, checkpoint: true, expectations: [], save_as: actual.h, input_register: actual.i });
      const rawOutput = Array.isArray(caps?.output_methods) && caps.output_methods.some((row: unknown) => isRecord(row) && row.object === step.object && row.method === step.method && row.output === 'raw_text');
      if (!actual?.assertion || !target||!expected||actual.object!==target.call.object||actual.method!==target.call.method||actual.args.length!==1||cells[6]!==expected.g||Object.keys(actual.keywords).length||cells[3]!==''||cells[1]!==''||cells[2]!==String(statement++)||!blockMeta(plan)&&!rawOutput&&!Object.values(allowed?.parameters??{}).some(role=>role==='device_cli'||role==='host_shell'||role==='device_readonly_shell')||cells[7]!==expected.h||cells[8]!==expected.i)issue('assertion',`/sheets/0/rows/${row-1}`,'自动化用例 Excel 中的预期结果或检查设备输出的写法与自动化用例不一致');
      row++;
    }
  }
  if ((plan.execution_requirements ? !coversOriginals(plan,profile,recipe.fields.expected_nodes,recipe.fields.bed_services) : !plan.expects.length) || grid(row).some(Boolean)) issue('execution', `/sheets/0/rows/${row - 1}`, '每条自动化用例之后必须留一行空行，步骤或预期结果数量与自动化用例不一致');
  row++;
  }
  if (row !== expectedLast || executions.length !== preparation.length + plans.reduce((sum, value) => sum + value.steps.length + value.expects.length, 0)) issue('execution', '/sheets/0', '步骤或预期结果数量与自动化用例不一致，请检查是否漏写或多写');
  if (certification) {
    const requirements = executionSheet(certification,recipe.contract,used);
    const preparationPin = certification.initialization_sha256 ? {initialization_sha256:certification.initialization_sha256} : {};
    if (requirements) for (const group of Object.values(contexts)) for (const step of group) {
      step.runtime = { ...preparationPin, minimum: requirements.minimum, interface_sha256: certification.interface_sha256, runners: certification.runners };
    }
    if (requirements) {
      const services: ExecutionRuntime['services'] = [];
      const names = new Set(used.flatMap(call => call.expectations.flatMap(e => e.rule?.resource ? [e.rule.resource] : [])));
      for (const name of names) {
        const inventory = recipe.fields.bed_services;
        const service = Array.isArray(inventory) && inventory.find(s => s.name === name);
        if (!service) { issue('execution','/sheets/1','未登记的服务'); continue; }
        const {host,ip,port,application,auth_ref,file} = service;
        const binding_sha256 = hash(canonicalJson([host,ip,port,application,auth_ref ?? null,file?.path ?? null]));
        services.push({name,binding_sha256,authenticated:!!auth_ref,...(file ? {file:{bytes:file.bytes,sha256:file.sha256}} : {})});
      }
      const bindings = [...new Set(Object.values(contexts).flat().map(step => hash(canonicalJson([
        step.object,step.method,step.context,step.segment,step.identity,step.channel ?? null,
      ]))))].sort();
      execution_runtime = { ...preparationPin, ...(bindings.length ? {bindings} : {}), protocol:certification.protocol, minimum:requirements.minimum, interface_sha256:certification.interface_sha256,
        runners:certification.runners, services };
    }
    if (!requirements || identity[7] !== requirements.minimum || identity[8] || !rows.get(1)?.hidden)
      issue('identity','/sheets/0/rows/0','执行器最低版本或保留格与实际执行要求不符');
    if (!requirements || !plainSheet(model.sheets[1], '执行要求', REQUIREMENTS_PART, requirements.rows)) issue('execution', '/sheets/1', '执行要求与原始期望、步骤或认证信息不符');
  }
  return problems.length ? { ok: false, problems } : { ok: true, executions, ...(execution_runtime ? {execution_runtime} : {}), autoids: set.map((value) => value.fields.autoid), ...(Object.keys(contexts).length ? { execution_contexts: contexts } : {}) };
}
function generationFields(value: unknown, source: 'author' | 'plan_set'): GenerationFields | null {
  if (!isRecord(value) || typeof value.autoid !== 'string' || typeof value.title !== 'string' || !Array.isArray(value.steps) || value.steps.some((v) => !isRecord(v) || typeof v.text !== 'string') || value.priority !== null && typeof value.priority !== 'string') return null;
  // Only the projected set carries the accepted commands_known result. A claim
  // supplied as original metadata cannot substitute for that result.
  const context = source === 'plan_set' && isLegacyRoute(value.execution_context)
    ? value.execution_context : requiredContext(value.execution_context, undefined);
  return { ...(context !== undefined ? { execution_context: context } : {}), autoid: value.autoid, title: value.title, ...(Array.isArray(value.path) ? { path: value.path as string[] } : {}), priority: value.priority, steps: value.steps as Array<{ text: string }> };
}
type Common = Pick<GenerationInput, 'contract' | 'profile' | 'plan_run' | 'build' | 'whole'>;
type Facts = Pick<GenerationFields, 'bed_services' | 'manifest_sha256' | 'criteria_review'>;
/** What came of reading a workbook against the plans it is to hold and of making it again from them: what its check says of it. `incomplete`: one of the plans is not whole. */
type WorkbookJudgement = { problems: WorkbookProblem[] } | { error: string } | { incomplete: true } | { sha256: string; autoids: string[]; execution_runtime?: ExecutionRuntime; execution_contexts?: Record<string, ContextProof[]>; moved?: MovedCase[]; moved_text?: string };
/**
 * The workbook of several cases, judged once when its run is opened (functions/project.ts) and frozen in the run, with the digest of each frozen plan by its item. The Hub gives the check of every case an object of its own.
 * While each of them carried the workbook and all the plans, and each check made the workbook again, the work grew with the square of the cases: of 75 cases with 8 MB of plans 17 did not end in the ten seconds that the
 * Hub gives one process (2026-12-24).
 */
export interface FrozenWorkbook { plans: Record<string, string>; judged: WorkbookJudgement }
const planDigest = (plan: unknown): string => hash(canonicalJson(plan ?? null));
export function frozenWorkbook(model: unknown, plans: unknown[], common: Common, facts: Facts): FrozenWorkbook {
  const recipes = frozenRecipes(plans, common, facts);
  return { plans: Object.fromEntries(plans.filter(isRecord).map((entry) => [String(entry.item), planDigest(entry.plan)])), judged: recipes === null ? { incomplete: true } : judgeWorkbook(model, recipes) };
}
function judgeWorkbook(model: unknown, recipes: GenerationInput[]): WorkbookJudgement {
  try {
    const findings = recipeFindings(), read = readWorkbook(model, recipes, findings);
    if (!read.ok) return { problems: read.problems };
    const sha256 = hash(generateWorkbookSet(recipes, { findings })), { moved } = volumeOrder(recipes), titles = new Map(recipes.map((recipe) => [recipe.fields.autoid, recipe.fields.title] as const));
    return { sha256, autoids: read.autoids, ...(read.execution_runtime ? { execution_runtime: read.execution_runtime } : {}), ...(read.execution_contexts ? { execution_contexts: read.execution_contexts } : {}), ...(moved.length ? { moved, moved_text: movedText(moved, titles) } : {}) };
  } catch (error) { return { error: error instanceof Error ? error.message : '无法重算' }; }
}
/** The recipes of the frozen plans, or null where one of them is not whole. */
function frozenRecipes(plans: unknown[], common: Common, facts: Facts): GenerationInput[] | null {
  const recipes: GenerationInput[] = [];
  for (const entry of plans) {
    const case_fields = isRecord(entry) ? generationFields(entry.fields, 'plan_set') : null; const plan = isRecord(entry) ? readSlots(entry.plan) : null;
    if (!case_fields || !plan?.ok || !isRecord(entry)) return null;
    const extra = isRecord(entry.fields) ? entry.fields : {};
    recipes.push({ slots: plan.slots, fields: { ...case_fields, source_atoms: extra.source_atoms, ...facts, expected_nodes: extra.expected_nodes, command_identities: entry.command_identities, command_catalog: entry.command_catalog }, ...common });
  }
  return recipes;
}
/** The documents of a run, read once for those of its cases that one process checks. Each reference names its document by the digest. */
let latest: { key: string; documents: CheckDocuments } | undefined;
function documentsOf(s: Record<string, unknown>, objects: unknown): CheckDocuments {
  const key = JSON.stringify([s.contract, s.manifest, s.profile]);
  if (latest?.key === key) return latest.documents;
  const documents = checkDocuments(s, objects);
  if (documents.contract.ok && documents.manifest.ok && documents.profile?.ok) latest = { key, documents };
  return documents;
}
export default function check(input: unknown): Outcome[] {
  const s: Record<string, unknown> = isRecord(input) && isRecord(input.subject) ? input.subject : {};
  const objects = isRecord(input) ? input.objects : undefined;
  const item = typeof s.item === 'string' ? s.item : undefined;
  const unknown = (reason: NonNullable<Outcome['reason']>, statement: string): Outcome[] => [{ verdict: 'inconc', missing: '尚未取得本检查所需的事实：' + (statement), reason, statement, grounds: [], tier: 'blocking', ...(item ? { item } : {}) }];
  if (!s.workbook) {
    const identity = parseRuntimeContract(readObjectByRef(objects, s.contract));
    const profileDoc = readObjectByRef(objects, s.profile);
    const basis = identity.ok && isRecord(profileDoc) && typeof profileDoc.synthetic === 'boolean' ? markers(profileDoc.synthetic, identity.contract) : '（不证明在真实设备上跑得通）';
    return unknown('missing_input', '缺少自动化用例 Excel。下一步由编写模型把自动化用例检查正确，生成并上传自动化用例 Excel，再继续脚本合并' + basis);
  }
  const raw = isRecord(s.workbook) ? s.workbook : {}; const generation = isRecord(s.generation) ? s.generation : {};
  const documents = documentsOf(s, objects), { contract, manifest: inventory, profile } = documents;
  const slots = readSlots(s.data); const fields = generationFields(s.fields, 'author');
  if (!contract.ok || !inventory.ok || !profile?.ok || !slots.ok || !fields || typeof generation.plan_run !== 'string' || typeof generation.build !== 'string' || generation.generator !== FORMAT.generator || typeof s.manifest_sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(s.manifest_sha256)) return unknown('check_error', '缺少执行器规则、测试环境或自动化用例的原始资料；下一步由编写模型重新下载已检查正确的自动化用例和原始资料，再做脚本合并。');
  const qualifier = markers(profile.profile.synthetic, contract.contract); const pointer = '/workbook';
  const grounds = typeof raw.sha256 === 'string' && /^[a-f0-9]{64}$/.test(raw.sha256) ? [`src:${raw.sha256}`, `src:${s.manifest_sha256}`] : [];
  const fail = (message: string, at = pointer): Outcome[] => [{ verdict: 'fail', code: 'case-compile.workbook_invalid', statement: message + qualifier, grounds, tier: 'blocking', ...(item ? { item } : {}), pointer: at }];
  const checked = checkWorkbookPlan({ subject: s }, documents);
  if (checked.some(v => v.verdict === 'fail')) return fail('自动化用例中的步骤、地址或预期结果有错误；下一步由编写模型改好自动化用例，再生成自动化用例 Excel');
  const unverified = checked.find(v => v.verdict === 'inconc');
  if (unverified) return [{ ...unverified, statement: '自动化用例 Excel 尚未检查。' + unverified.statement, grounds, ...(item ? { item } : {}) }];
  let judged: WorkbookJudgement;
  if (isRecord(raw.judged) && isRecord(raw.plans)) {
    // Several cases (decision 104): the run froze, from the plan run's accepted result, every case's accepted plan and catalog receipt, and judged the workbook against all of them when it was opened. This item's
    // resubmitted plan must be exactly its frozen one.
    if (item === undefined || raw.plans[item] !== planDigest(s.data)) return fail(`自动化用例与本次脚本合并检查的脚本编写运行 ${generation.plan_run} 中已受理版本不一致；若修改或重新编写了自动化用例，不要往已锁定的 ${generation.plan_run} 或当前脚本合并运行重新提交，必须先用 start_run 新建一次脚本编写运行（predecessor 填 test-bed 预订号）提交并检查、重新生成自动化用例 Excel 再新建脚本合并运行；只有内容完全未改时才按 ${generation.plan_run} 原样再交一次`, '/data');
    judged = raw.judged as unknown as WorkbookJudgement;
  } else {
    // One case alone: the workbook is regenerated from the plan handed in now and the commands of that plan.
    const authored = isRecord(s.fields) ? s.fields : {}, contents = unpacked(raw.contents), facts = { bed_services: s.bed_services, manifest_sha256: s.manifest_sha256, criteria_review: s.criteria_review };
    const execution_context = requiredContext(fields.execution_context, s.recomposition, profile.profile.execution_contexts, slots.slots.steps, { contract: contract.contract, profile: profile.profile, path: fields.path, sourceAtoms: authored.source_atoms, bedServices: s.bed_services, executionRequirements: slots.slots.execution_requirements });
    const command_catalog = opened(authored.command_catalog === undefined ? sealed(planCommands(contract.contract, profile.profile, slots.slots, opened(s.command_catalog)).catalog) : authored.command_catalog);
    judged = judgeWorkbook(isRecord(contents) ? contents.model : raw.model, [{ slots: slots.slots, fields: { ...fields, execution_context, source_atoms: authored.source_atoms, ...facts, expected_nodes: authored.expected_nodes, command_identities: authored.command_identities, command_catalog }, contract: contract.contract, profile: profile.profile, plan_run: generation.plan_run, build: generation.build }]);
  }
  if ('incomplete' in judged) return unknown('check_error', '自动化用例不完整，无法重新生成自动化用例 Excel；请重新下载已检查正确的自动化用例，再做脚本合并。');
  if ('error' in judged) return fail('自动化用例无法生成自动化用例 Excel。' + judged.error);
  if ('problems' in judged) return judged.problems.map((v) => fail(`${v.message}；下一步由编写模型改好自动化用例，重新生成自动化用例 Excel 后继续脚本合并`, `/workbook/model${v.pointer}`)[0]);
  if (typeof raw.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(raw.sha256) || judged.sha256 !== raw.sha256) return fail('自动化用例 Excel 与重新生成的文件不一致，请重新生成并上传后继续脚本合并');
  const { sha256, moved, moved_text, ...read } = judged;
  return [{ verdict: 'pass', statement: '自动化用例 Excel 与自动化用例逐行一致，重新生成的文件也一致，状态已确认，判断正确。决定者程序。' + (moved_text ? `；${moved_text}` : '') + qualifier, grounds, tier: 'blocking', ...(item ? { item } : {}), data: { sha256, ...read, bed: { id: profile.profile.bed, manifest_sha256: s.manifest_sha256 }, build: generation.build, generator: FORMAT.generator, plan_run: generation.plan_run, ...(moved ? { moved_tail: moved } : {}) } }];
}
