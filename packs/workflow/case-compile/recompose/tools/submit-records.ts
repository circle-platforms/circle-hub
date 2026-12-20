import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { realpathSync } from 'node:fs';
import { open, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { getRetrying, readSubmittedItemFiles, readTokenFromStdin, requireBearerToken, submitResultRetrying, type RetryControl } from '../functions/hub-retry.ts';
import { CallFailure, isRecord, parseCliOptions } from '../functions/text.ts';
import RECOMPOSE_FORMAT from '../tables/recompose-format.json' with { type: 'json' };

const SHOWN_CHARS = 12_000;
type Row = { [key: string]: any };
const list = (value: unknown): Row[] => Array.isArray(value) ? value as Row[] : [];

const onward = (atom: string) => ({ action: '进入编写', object: atom, owner: '编写模型', due: '编写提交之前' });

const ALLOWED_RECOMPOSE_FILE_KEYS = new Set(['item', 'method', 'slots', 'preconditions', 'adapted', 'parameter_bindings', 'postconditions', 'open_issues', 'intent', 'expectation', 'candidates', 'execution_context', 'execution_parts']);
const FULL_SCHEMA_KEYS = new Set(['schema', 'test_case_identifier', 'test_objective', 'traceability', 'test_inputs', 'expected_results', 'case', 'contract', 'atoms', 'expectation_slots', 'coverage', 'ledgers', 'sources']);
const RECOMPOSE_METHOD_KINDS: readonly string[] = RECOMPOSE_FORMAT.method_kinds;
const LITE_SHAPE_HINT =
  `{"item":"<下载文件中的 id>","method":{"kind":"declared|recomposed|missing","text":"怎么验证","sources":["<引用>"],"basis":"为什么这样验证"}}（可选字段 ${[...ALLOWED_RECOMPOSE_FILE_KEYS].slice(2).join('/')}），不要写完整 schema 字段或 "handling"`;

export function assertValidRecomposeShape(value: unknown, contextLabel: string, requireItem: boolean): Row {
  if (!isRecord(value)) {
    throw new CallFailure("invalid_parameters", `${contextLabel} 必须使用精简格式 JSON 对象（实际不是对象）。请按单一精简格式重写为 ${LITE_SHAPE_HINT}`, "提供单条精简重组 JSON 对象；按错误中展示的 item 与 method 字段形状重写");
  }
  const extraKeys = Object.keys(value).filter((key) => !ALLOWED_RECOMPOSE_FILE_KEYS.has(key));
  if (extraKeys.length > 0) {
    const hasFullSchema = extraKeys.some((key) => FULL_SCHEMA_KEYS.has(key));
    const kindNote = hasFullSchema
      ? '不能使用完整的 recompose-record@2 结构，'
      : '';
    throw new CallFailure("invalid_parameters", `${contextLabel} 必须使用精简格式（${kindNote}不允许顶层字段 ${extraKeys.join('、')}）。请按单一精简格式改写为 ${LITE_SHAPE_HINT}`, "移除不允许的顶层字段，仅提交精简重组形状；完整机械字段由工具生成");
  }
  for (const listKey of ['slots', 'preconditions', 'adapted', 'parameter_bindings', 'postconditions', 'open_issues', 'candidates'] as const) {
    if (value[listKey] !== undefined && !Array.isArray(value[listKey])) {
      throw new CallFailure("invalid_parameters", `${contextLabel} 必须使用精简格式（顶层 "${listKey}" 应为数组，禁止写包装对象）。请改写为 ${LITE_SHAPE_HINT}`, "把错误点名的精简记录列表字段改为数组，勿套额外包装对象");
    }
  }
  if (requireItem && (typeof value.item !== 'string' || !value.item)) {
    throw new CallFailure("invalid_parameters", `${contextLabel} 缺少非空字符串字段 "item"。请按单一精简格式写为 ${LITE_SHAPE_HINT}`, "从下载条目的 id 复制非空字符串到 item，保留精简重组形状");
  }
  if (value.method === undefined) {
    throw new CallFailure("invalid_parameters", `${contextLabel} 缺少用例重组的方法（顶层 method 字段）。请补齐 "method": {"kind":"declared|recomposed|missing","text":"怎么验证","sources":["<引用>"],"basis":"为什么这样验证"} 后再做用例重组`, "补齐顶层 method 对象及 kind、text、sources、basis 后重新自检");
  }
  if (!isRecord(value.method)) {
    throw new CallFailure("invalid_parameters", `${contextLabel} 的顶层 "method" 必须是 JSON 对象（实际为 ${typeof value.method}）。请改写为 {"kind":"declared|recomposed|missing","text":"怎么验证","sources":["<引用>"],"basis":"为什么这样验证"} 后再做用例重组`, "把 method 写成对象，明确 kind、text、sources 和 basis");
  }
  const kind = value.method.kind;
  if (typeof kind !== 'string' || !RECOMPOSE_METHOD_KINDS.includes(kind)) {
    throw new CallFailure("invalid_parameters", `${contextLabel} 的 method.kind（${String(kind ?? '')}）不在允许范围内，只能填 ${RECOMPOSE_METHOD_KINDS.join(' / ')}。请按单一精简格式修正 method 字段后再做用例重组`, "从错误列出的已声明 method.kind 中选一个值，不使用未声明名称");
  }
  return value as Row;
}

const statusFromState = (state: string | undefined): 'declared' | 'missing' | 'unmet' =>
  state === 'conflict' ? 'unmet' : state === 'missing_prerequisite' || state === 'underdetermined' ? 'missing' : 'declared';

export function recordFor(item: Row, file: Row, model: string): Row {
  const fields = item.fields ?? {}, atoms = list(fields.atoms);
  const named = [fields.case_id, atoms.find((a) => a.kind === 'intent')?.text].filter(Boolean).join(' ') || '编号和标题未知';
  assertValidRecomposeShape(file, `测试用例 ${named}`, false);
  const atom = (id: unknown) => atoms.find((a) => a.id === id);
  const quote = (a: Row | undefined) => a === undefined ? undefined : { text: a.text, quote_ref: a.reference, verbatim: true };
  const expectations = atoms.filter((a) => a.kind === 'expectation');
  const given = new Map(list(file.slots).map((slot) => [slot.atom_id ?? slot.atom, slot]));
  for (const id of given.keys()) if (!expectations.some((a) => a.id === id)) throw new CallFailure("invalid_parameters", `测试用例 ${named} 的预期结果不是这条测试用例的原句，请从测试用例逐字复制`, "把 slots 中的 atom_id 改为当前测试用例的预期结果原句身份，勿引用其他用例");
  const slots = expectations.map((a, index) => {
    const raw = given.get(a.id);
    const evidence = Array.isArray(raw?.evidence_refs) ? raw.evidence_refs : Array.isArray(raw?.evidence) ? raw.evidence : [];
    return {
      slot_id: raw?.slot_id ?? raw?.slot ?? `e${index + 1}`,
      atom_id: a.id,
      knowledge_location: raw?.knowledge_location ?? 'has_verification_knowledge',
      evidence_refs: evidence,
      proposal: raw?.proposal ?? null,
      ...(raw?.criterion_id !== undefined ? { criterion_id: raw.criterion_id } : {}),
    };
  });
  const mapped: { [atom: string]: string[] } = {}, unmapped: string[] = [];
  for (const a of atoms) {
    const targets = a.kind === 'expectation' ? slots.filter((slot) => slot.atom_id === a.id)
      : a.kind === 'intent' ? slots
        : slots.filter((slot) => (atom(slot.atom_id)?.after ?? []).includes(a.id));
    if (targets.length) mapped[a.id] = targets.map((slot) => slot.slot_id); else unmapped.push(a.id);
  }
  const preByAtom = new Map<string, Row>(), extraPre: Row[] = [];
  for (const pre of list(file.preconditions)) {
    const aid = pre.atom_id ?? pre.atom;
    if (aid !== undefined) {
      if (atom(aid) === undefined) throw new CallFailure("invalid_parameters", `测试用例 ${named} 没有这条原句，请从测试用例逐字复制`, "把 preconditions 中的 atom_id 改为当前测试用例已有的原句身份");
      preByAtom.set(aid, pre);
    } else extraPre.push(pre);
  }
  const candidates = list(file.candidates).map((row) => ({ found_by: model, ...row, signing_authority: false }));
  const actionAtoms = atoms.filter((a) => a.kind === 'action');
  const adaptedByAtom = new Map<string, Row>();
  for (const row of list(file.adapted)) {
    const aid = row.atom_id ?? row.atom;
    if (!actionAtoms.some((a) => a.id === aid)) throw new CallFailure("invalid_parameters", `测试用例 ${named} 没有这条动作原句`, "把 adapted 中的 atom 改为当前测试用例已有的动作原句身份");
    const { atom: _a, atom_id: _aid, text: adText, ...rest } = row;
    adaptedByAtom.set(aid, { commands: [], equivalence_refs: [], load_bearing: false, conditions: [], source_of_value: atom(aid)?.reference, ...(adText !== undefined ? { adapted_text: adText } : {}), ...rest });
  }
  const bindingsByAtom = new Map<string, Row[]>();
  const defaultActionId = actionAtoms[0]?.id ?? atoms[0]?.id;
  for (const row of list(file.parameter_bindings)) {
    const aid = row.atom_id ?? row.atom ?? defaultActionId;
    if (atom(aid) === undefined) throw new CallFailure("invalid_parameters", `测试用例 ${named} 没有这条原句，请从测试用例逐字复制`, "把 parameter_bindings 中的 atom_id 改为当前测试用例已有的原句身份");
    const { atom: _a, atom_id: _aid, ...rest } = row;
    const kind = rest.kind ?? (rest.seat ? 'seat_address' : 'catalog_value');
    const binding = kind === 'seat_address'
      ? { slot: rest.slot, kind, ...(rest.seat !== undefined ? { seat: rest.seat } : {}), ...(rest.address_family !== undefined ? { address_family: rest.address_family } : {}), ...(rest.original_literal !== undefined ? { original_literal: rest.original_literal } : {}), ...(rest.description !== undefined ? { description: rest.description } : {}) }
      : { decided_by: model, ...(rest.value_ref !== undefined ? { source_of_value: rest.value_ref } : {}), ...rest, kind };
    bindingsByAtom.set(aid, [...(bindingsByAtom.get(aid) ?? []), binding]);
  }
  const postByAtom = new Map(list(file.postconditions).map((p) => [p.action_atom_id, p]));
  const reqRefs = [...new Set([...list(file.method?.sources).filter((v: unknown): v is string => typeof v === 'string'), ...slots.flatMap((s) => list(s.evidence_refs) as unknown as string[])])];
  return {
    schema: 'recompose-record@2',
    ...(Array.isArray(fields.path_nodes) ? {path: fields.path_nodes} : {}),
    ...(file.execution_parts !== undefined ? { execution_parts: file.execution_parts } : {}),
    ...(file.execution_context !== undefined ? { execution_context: file.execution_context } : {}),
    test_case_identifier: { id: fields.case_id, source_ref: fields.source_ref, node: fields.node },
    test_objective: quote(atom(file.intent) ?? atoms.find((a) => a.kind === 'intent') ?? actionAtoms[0]),
    traceability: {
      source_atoms: atoms.map((a) => ({ id: a.id, kind: a.kind, text: a.text, quote_ref: a.reference, span: [a.start, a.end] })),
      coverage: { author_atoms: atoms.map((a) => a.id), mapped, unmapped },
      governing_sources: [],
      candidates,
      requirement_refs: reqRefs,
    },
    preconditions: [
      ...atoms.map((a) => {
        const pre = preByAtom.get(a.id);
        const state = pre?.adjudication_state ?? pre?.state ?? 'settled';
        const status = pre?.status ?? statusFromState(state);
        const refs = Array.isArray(pre?.source_refs) ? pre.source_refs : Array.isArray(pre?.prerequisites) ? pre.prerequisites : [];
        return {
          id: pre?.id ?? `pre-${a.id}`,
          atom_id: a.id,
          summary: pre?.summary ?? pre?.reason ?? '模型没有提出缺口',
          status,
          source_refs: refs,
          adjudication_state: state,
          adjudicated_by: pre?.adjudicated_by ?? null,
          exit: pre?.exit !== undefined ? pre.exit : onward(a.id),
          ...(pre?.conflicts !== undefined ? { conflicts: pre.conflicts } : {}),
          ...(pre?.conflict_field !== undefined ? { conflict_field: pre.conflict_field } : {}),
          ...(pre?.missing_fact !== undefined ? { missing_fact: pre.missing_fact } : {}),
          ...(pre?.next_action !== undefined ? { next_action: pre.next_action } : {}),
        };
      }),
      ...extraPre,
    ],
    test_inputs: {
      actions: actionAtoms.map((a) => ({
        atom_id: a.id,
        text: a.text,
        quote_ref: a.reference,
        span: [a.start, a.end],
        ...(adaptedByAtom.has(a.id) ? { adaptation: adaptedByAtom.get(a.id) } : {}),
        parameter_bindings: bindingsByAtom.get(a.id) ?? [],
      })),
    },
    expected_results: {
      statement: quote(atom(file.expectation) ?? expectations[0]),
      method: file.method,
      slots,
    },
    postconditions: actionAtoms.map((a) => ({
      action_atom_id: a.id,
      policy_expectation: postByAtom.get(a.id)?.policy_expectation ?? 'unknown',
      source_refs: Array.isArray(postByAtom.get(a.id)?.source_refs) ? postByAtom.get(a.id)?.source_refs ?? [] : [],
    })),
    status: 'pass',
    open_issues: list(file.open_issues),
  };
}

export function itemSubmission(item: Row, file: Row, model: string): Row {
  const data = recordFor(item, file, model);
  const method = typeof data.expected_results?.method?.text === 'string' ? data.expected_results.method.text.trim() : '';
  const atoms: Row[] = data.traceability?.source_atoms ?? [];
  return { item: item.id, handling: 'handled', slots: { record: [{ text: method ? `验证方法：${method}` : '没有写出验证方法', quotes: atoms.map((a: Row) => ({ reference: a.quote_ref, text: a.text })), data }] } };
}

export function submissionFor(run: Row, files: Row[], model: string, partial = false): Row {
  const items = list(run.items), byId = new Map(items.map((item) => [item.id, item]));
  const byFile = new Map<string, Row>();
  for (const file of files) {
    if (!byId.has(file.item)) throw new CallFailure("invalid_parameters", `自动化用例文件不属于本次用例重组的测试用例`, "只提交本次下载运行 items 中的测试用例，其他运行另行重组");
    byFile.set(file.item, file);
  }
  const missingCount = items.filter((item) => !byFile.has(item.id)).length;
  if (missingCount && !partial) throw new CallFailure("invalid_parameters", `还有 ${missingCount} 条测试用例没有重组后的用例；请每条测试用例写一个文件，一起交给 Hub 检查`, "为缺失的每条测试用例补一份精简重组记录，完整覆盖当前运行后再提交；逐条流水线里单条提交时加 --partial yes");
  return {
    run: run.run, model,
    // Retain every frozen item in order so incremental --partial submissions satisfy W07 firstDeclarationGrowth without spending repair rounds.
    items: items.map((item) => {
      const file = byFile.get(item.id);
      return file ? itemSubmission(item, file, model) : { item: item.id, handling: 'handled', slots: { record: [] } };
    }),
  };
}

export async function withRecordsLock<T>(directory: string, work: () => Promise<T>, options: { waitMs: number; staleMs: number; stepMs: number } = { waitMs: 20 * 60_000, staleMs: 30 * 60_000, stepMs: 500 }): Promise<T> {
  const lock = join(directory, '.submit.lock');
  const started = Date.now();
  for (;;) {
    try {
      const handle = await open(lock, 'wx', 0o600);
      try { await handle.writeFile(`${process.pid} ${new Date().toISOString()}\n`); } finally { await handle.close(); }
      break;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return await work();
      if (code !== 'EEXIST') throw error;
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > options.staleMs) { await rm(lock, { force: true }); continue; }
      if (Date.now() - started > options.waitMs) throw new CallFailure('occupied', `另一次提交还占着 ${lock}（已等 ${Math.round((Date.now() - started) / 1000)} 秒）`, '等那次提交结束后重跑同一命令；确认没有提交在进行时删掉这个文件再重跑');
      await new Promise((done) => setTimeout(done, options.stepMs));
    }
  }
  try { return await work(); } finally { await rm(lock, { force: true }); }
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, retry?: RetryControl, lockOptions?: Parameters<typeof withRecordsLock>[2]): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, run: true, model: true, records: true, partial: false }, 'submit-records.ts --hub <MCP地址> --run <运行编号> --model <模型标识> --records <记录目录> [--partial yes]') as Record<string, string>;
    if (!RUN_ID.test(args.run)) throw new CallFailure("invalid_parameters", '--run 请使用本次用例重组或脚本编写的编号', "使用本次用例重组的运行编号作为 --run 后重试");
    if (args.partial !== undefined && args.partial !== 'yes') throw new CallFailure("invalid_parameters", `--partial 只能写 yes（看到 ${args.partial.slice(0, 40)}）`, '逐条流水线里单条提交写 --partial yes；整批提交不写这个选项');
    const origin = parseHubOrigin(args.hub);
    return await withRecordsLock(args.records, async () => {
    const files = await readSubmittedItemFiles(args.records, {
      flag: 'records',
      itemKind: '用例重组记录',
      repairHint: '再做用例重组',
      validateItem: (value, fileName) => assertValidRecomposeShape(value, `--records 目录下的 ${fileName}`, true),
    });
    const bearer = await requireBearerToken(readToken);
    const bytes = await getRetrying(`${origin}/run-export/${args.run}/run`, bearer, retry);
    let exported: any;
    try { exported = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new CallFailure('temporarily_unavailable', '测试用例导出不是完整的 UTF-8 JSON', '请维护者恢复完整运行导出，再按同一请求读取测试用例'); }
    if (exported?.schema !== 'run-export@1' || exported.run?.run !== args.run) throw new CallFailure("temporarily_unavailable", 'Hub 返回的测试用例不完整', "请维护者检查运行导出的 schema 与运行身份，恢复完整原件后按同一请求读取");
    const { text, failed } = await submitResultRetrying(origin, bearer, submissionFor(exported.run, files, args.model, args.partial === 'yes'), retry);
    const path = join(args.records, `answer-${Date.now()}-${process.pid}.txt`);
    await writeFile(path, Buffer.from(text), { flag: 'wx', mode: 0o600 });
    process.stdout.write(`${files.length} 条重组后的用例已交给 Hub 检查\n${text.slice(0, SHOWN_CHARS)}\n${text.length > SHOWN_CHARS ? `Hub 答复共 ${text.length} 字符，全文在 ${path}，请分段读完\n` : `全文在 ${path}\n`}`);
    return failed ? 1 : 0;
    }, lockOptions);
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
