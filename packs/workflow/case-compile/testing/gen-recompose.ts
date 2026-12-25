// Generate local work-language schemas and isolated stage publication units from explicit declarations.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const BASE = new URL('../', import.meta.url);
const REMOVED_PATHS = ['authority/tables/recompose-format.json', 'adjudicate/tables/recompose-format.json'] as const;

export function recomposeFiles(): { writes: Array<{ path: string; text: string }>; removals: readonly string[] } {
  const readJson = (p: string) => JSON.parse(readFileSync(new URL(p, BASE), 'utf8'));
  const T = readJson('tables/recompose-format.json');
  const out = new Map<string, string>();
  const setJson = (p: string, v: unknown) => {
    out.set(p, `${JSON.stringify(v, null, 2)}\n`);
  };

  const str = { type: 'string', minLength: 1 };
  const array = (items: any, minItems = 0) => ({ type: 'array', items, minItems, maxItems: T.max_atoms });
  const obj = (properties: any, required = Object.keys(properties)) => ({
    type: 'object',
    additionalProperties: false,
    properties,
    required,
  });
  const choice = (values: any[]) => ({ type: 'string', enum: values });
  const nullable = (v: any) => ({ anyOf: [v, { type: 'null' }] });
  const span = { type: 'array', minItems: 2, maxItems: 2, items: { type: 'integer', minimum: 0 } };
  const scalar = { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }, { type: 'null' }] };
  const exit = obj({ action: { type: 'string' }, object: { type: 'string' }, owner: { type: 'string' }, due: { type: 'string' } }, []);
  // specification_unsupported: the row records that the specification states the function the case tests unsupported (the owner's answer of 2026-12-20, item 8); the pipeline decides on it, never on the words of the row.
  // quote is a sentence of source_ref, and contradicting_sentences are two of the author's: recompose-check.ts compares them with the sources. conclusion is what the model takes where no source says anything.
  const openIssue = obj({ atom: str, missing: { type: 'string' }, conclusion: str, next_action: { type: 'string' }, audience: { type: 'string' }, due: { type: 'string' }, specification_unsupported: { const: true }, source_ref: str, quote: str, contradicting_sentences: { type: 'array', items: str, minItems: 2, maxItems: 2 } }, []);
  const gov = obj({ kind: choice(T.governing_kinds), ref: str, path: str, version: str, authority: { const: 'product-declared' } }, ['kind', 'ref', 'version', 'authority']);
  const authorAtom = obj({ id: str, kind: choice(T.atom_kinds), text: str, quote_ref: str, span, meaning: str }, ['id', 'kind', 'text', 'quote_ref', 'span']);
  // Optional non-recursive parts preserve the complete inputs. Single rows keep their old shape.
  const withParts = (item: ReturnType<typeof obj>) => obj({ ...item.properties, parts: array(item, 2) }, item.required);
  const adaptation = obj({ action: choice(T.actions), adapted_text: str, commands: array(str), command_refs: array(str), equivalence_reason: str, equivalence_refs: array(str), load_bearing: { type: 'boolean' }, conditions: array(str), source_of_value: str, authority: str, changes: array(obj({ role: choice(T.critical_roles), from_ref: str, to_ref: str })) }, ['action', 'commands', 'equivalence_reason', 'equivalence_refs', 'load_bearing', 'conditions']);
  const paramBinding = obj({ slot: str, kind: choice(T.binding_kinds), seat: str, address_family: choice(['ipv4', 'ipv6']), original_literal: str, description: str, value: scalar, value_ref: str, source_of_value: str, decided_by: str, source_kind: choice(T.value_origins), authority: str }, ['slot', 'kind']);
  const actionInput = obj({ atom_id: str, text: str, quote_ref: str, span, adaptation: withParts(adaptation), parameter_bindings: array(paramBinding) }, ['atom_id', 'text', 'quote_ref', 'parameter_bindings']);
  // quote is a sentence of one of source_refs, compared with it (recompose-check.ts); summary is the model's own.
  const precondition = obj({ id: str, atom_id: str, quote: str, summary: { type: 'string' }, status: choice(T.precondition_statuses), source_refs: array(str), missing_fact: str, next_action: str, adjudication_state: choice(T.states), adjudicated_by: nullable(str), exit: nullable(exit), conflicts: array(str), conflict_field: str }, ['id', 'summary', 'status', 'source_refs']);
  // What one line of the author's note for a branch asks of this case (functions/branch-notes.ts). The list is not required: a record that was accepted before there was one is handed in again as it is.
  const branchCondition = obj({ line: str, summary: str, quote: str, source_refs: array(str), replaced_by: str }, ['line', 'summary']);
  const postcondition = obj({ action_atom_id: str, policy_expectation: choice(T.postcondition_expectations), source_refs: array(str) }, ['action_atom_id', 'policy_expectation', 'source_refs']);
  const location = { type: 'integer', minimum: 0 };
  const claim = {
    segment: { anyOf: [str, { type: 'null' }, obj({ named: { const: false } })], description: 'Use null for global, a verbatim name for a named segment, or {named:false} for an explicitly cited segment without a name.' },
    identity: { anyOf: [str, obj({ from_plan: { const: true } })], description: 'The word for the identity as the quoted level of the path has it, or {from_plan:true} where no level names one.' },
    depth: { ...location, description: 'Zero-based depth of the scope quote, starting at the root.' },
    quote: { ...str, description: 'Entire original path component at depth.' },
    identity_depth: location,
    identity_quote: { ...str, description: 'Entire original component at identity_depth when the identity occurs elsewhere.' },
  };
  const record = obj({
    schema: { const: T.record },
    test_case_identifier: obj({ id: str, source_ref: str, source_path: str, node: str }, ['id', 'source_ref', 'node']),
    path: array(obj({selector:str, text:{type:'string'}}), 1),
    execution_context: obj(claim, ['segment','depth','quote']),
    execution_parts: array(obj({ ...claim, atom_id:str }, ['segment','identity','depth','quote','atom_id']), 2),
    test_objective: obj({ text: str, quote_ref: str, verbatim: { const: true } }),
    traceability: obj({
      source_atoms: array(authorAtom),
      coverage: obj({ author_atoms: array(str), mapped: { type: 'object', additionalProperties: array(str) }, unmapped: array(str) }),
      governing_sources: array(gov),
      candidates: array(obj({ ref: str, path: str, found_by: str, signing_authority: { type: 'boolean' } }, ['ref', 'found_by', 'signing_authority'])),
      requirement_refs: array(str),
    }, ['source_atoms', 'coverage', 'governing_sources', 'candidates', 'requirement_refs']),
    preconditions: array(withParts(precondition)),
    branch_conditions: array(branchCondition),
    test_inputs: obj({ actions: array(actionInput) }, ['actions']),
    expected_results: obj({
      statement: obj({ text: str, quote_ref: str, verbatim: { const: true } }),
      method: obj({ kind: choice(T.method_kinds), text: nullable({ type: 'string' }), sources: array(str), basis: nullable({ type: 'string' }) }),
      slots: array(obj({ slot_id: str, atom_id: str, knowledge_location: choice(T.knowledge_locations), evidence_refs: array(str), proposal: { anyOf: [str, array(str), { type: 'null' }] }, criterion_id: str }, ['slot_id', 'atom_id', 'knowledge_location', 'evidence_refs', 'proposal'])),
    }),
    postconditions: array(postcondition),
    status: choice(T.statuses),
    open_issues: array(openIssue),
    predecessor: str,
  }, ['schema', 'test_case_identifier', 'test_objective', 'traceability', 'preconditions', 'test_inputs', 'expected_results', 'postconditions', 'status', 'open_issues']);

  setJson('tables/recompose-record.schema.json', record);
  if (existsSync(new URL('recompose/slots.schema.json', BASE))) {
    const slots = readJson('recompose/slots.schema.json');
    slots.item.record.data = record;
    setJson('recompose/slots.schema.json', slots);
  }
  setJson('tables/recompose-sources.schema.json', {
    type: 'object',
    additionalProperties: false,
    properties: {
      governing_sources: record.properties.traceability.properties.governing_sources,
      candidates: record.properties.traceability.properties.candidates,
      preconditions: record.properties.preconditions,
    },
    required: ['governing_sources', 'candidates', 'preconditions'],
    title: T.sources,
  });
  const governingProduct = obj(
    {
      ...gov.properties,
      applies_to: obj({ lines: array(str, 1), all_builds: { type: 'boolean' }, builds: array(str) }, ['lines']),
      constraints: array(obj({ field: str, values: array(scalar) })),
    },
    ['kind', 'ref', 'version', 'authority', 'applies_to'],
  );
  setJson(
    'tables/recompose-product.schema.json',
    obj({
      schema: { const: T.product },
      adjudication_owner: str,
      governing: array(governingProduct),
      declarations: array(obj({ ref: str, role: choice(T.declaration_roles), path: str }, ['ref', 'role'])),
      parameters: array(obj({ path: str, position: { type: 'integer', minimum: 0 }, type: str, minimum: { type: 'number' }, maximum: { type: 'number' }, role: str, load_bearing: { type: 'boolean' } }, ['path', 'position', 'role', 'load_bearing'])),
      values: array(obj({ slot: str, ref: str, values: array(scalar), path: str, position: { type: 'integer', minimum: 0 } }, ['slot', 'ref'])),
    }),
  );
  const codeRows = [
    ['quote_not_verbatim', '意图或预期结果不是原件逐字子串，或引用指不到', '重组者按原件补正确引用后重新提交；不改作者原文'],
    ['missing_without_exit', '真实欠缺却没有具名出口', '写明缺的事实、由谁在何时补，再重新提交'],
    ['candidate_signed', '用检索候选当签发依据', '换成产品包声明的规范来源，或把它记为 underdetermined'],
    ['prerequisite_as_conflict', '把缺预置条件记成冲突', '改记 missing_prerequisite，交编写阶段补齐'],
    ['unmarked_load_bearing', '承载语义的改写未标 load_bearing', '标注并给等价条件；不标则该改写不生效'],
    ['bound_to_bed', '重组产物里出现具体测试环境事实或文档保留占位地址', '移到编写阶段用 seat_address 座位绑定下沉'],
    ['atom_dropped', '用例原句/命令出现次数在改写后减少', '缺失次数留作义务，补回或写明作者同意删除的引用'],
    ['command_syntax', '改写后的命令未匹配锁定命令目录、含未替换语法占位符或参数不符合声明签名', '按锁定命令目录填写完整可执行命令后重新提交'],
  ];
  setJson('tables/recompose-codes.json', {
    schema: 'recompose.codes@1',
    violations: codeRows.map(([id, when, fix]) => ({ code: 'recompose.' + id, when, fix })),
    refusals: [],
    warnings: [],
  });

  const copy = (folder: string, files: string[]) => {
    for (const file of files) {
      let text = out.get(file) ?? readFileSync(new URL(file, BASE), 'utf8');
      if (file === 'functions/schema.ts') {
        text = text.replace("import {addressValue} from './manifest.ts';", 'const addressValue=(_kind:string,_value:string):null=>null;');
      }
      if (file.startsWith('functions/generated/')) {
        text = text.replaceAll('../../../../../contracts', '../../../../../../contracts');
      } else {
        text = text.replaceAll('../../../../contracts', '../../../../../contracts');
      }
      out.set(`${folder}/${file}`, text);
    }
  };
  for (const folder of ['authority', 'recompose', 'adjudicate']) {
    copy(folder, ['functions/text.ts', 'functions/canonical-json.ts', 'functions/schema.ts', 'functions/recompose-evidence.ts']);
  }
  copy('authority', ['functions/recompose-authority.ts', 'tables/recompose-product.schema.json']);
  copy('recompose', ['functions/execution-context.ts']);
  copy('recompose', ['functions/branch-notes.ts', 'functions/specification-quote.ts']);
  copy('recompose', [
    'functions/client-cli.ts',
    'functions/source-cache.ts',
    'functions/source-materials.ts',
    'functions/hub-retry.ts',
    'functions/recompose-check.ts',
    'tables/recompose-record.schema.json',
    'tables/recompose-codes.json',
    'tables/recompose-format.json',
  ]);
  setJson(
    'adjudicate/tables/decision.schema.json',
    obj({ atom: str, state: choice(T.states), load_bearing: { type: 'boolean' }, bed_independent: { type: 'boolean' }, reason: str }),
  );
  const workflow = readJson('workflow.json');
  const pipeline = workflow.parameters.find((p: any) => p.name === 'pipeline');
  if (pipeline) {
    pipeline.schema.enum = T.pipelines;
    setJson('workflow.json', workflow);
  }
  return {
    writes: [...out.entries()].map(([path, text]) => ({ path, text })),
    removals: REMOVED_PATHS,
  };
}

export function generateRecompose(): void {
  const plan = recomposeFiles();
  for (const entry of plan.writes) {
    const target = new URL(entry.path, BASE);
    const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (current !== entry.text) {
      mkdirSync(new URL('.', target), { recursive: true });
      writeFileSync(target, entry.text);
    }
  }
  for (const path of plan.removals) {
    rmSync(new URL(path, BASE), { force: true });
  }
}

export function checkRecompose(): string[] {
  const plan = recomposeFiles();
  const problems: string[] = [];
  for (const entry of plan.writes) {
    const target = new URL(entry.path, BASE);
    const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (current !== entry.text) problems.push(`${entry.path} is stale (derived by testing/gen-recompose.ts)`);
  }
  for (const path of plan.removals) {
    if (existsSync(new URL(path, BASE))) problems.push(`${path} should not exist (removed by testing/gen-recompose.ts)`);
  }
  return problems;
}

if (import.meta.main) {
  const mode = process.argv[2];
  if (mode === '--check') {
    const problems = checkRecompose();
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exit(1);
  } else {
    generateRecompose();
    console.log('recompose local schemas and shared stage files generated');
  }
}
