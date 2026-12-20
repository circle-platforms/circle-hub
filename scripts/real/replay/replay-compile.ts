import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { digestOf, sha256Hex } from '../../../hub/records/api.ts';
import { blockExpectedTakesRoot, compareExecution, matchSourceAtoms, sameSet } from './compile-evidence.ts';
import { compileHistory, one, source, type Document, type Entry, type History } from './compile-history.ts';
import { compareResults } from './submissions-compare.ts';
import { matchPacks } from './submissions-packs.ts';

async function checkout(dir: string) {
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  if (git('status', '--porcelain', '--', 'packs', 'hub', 'contracts')) throw new Error('候选代码有未提交的改动');
  const load = (file: string) => import(pathToFileURL(join(dir, 'packs', file)).href);
  const pack = (file: string) => load('workflow/case-compile/' + file + '.ts');
  const { kityminderParser, readMindmapCases } = await load('skill/mindmap-format/api.ts');
  const { xlsxParser } = await load('skill/workbook-format/api.ts');
  const { default: project } = await pack('recompose/functions/project');
  const { satisfiedRecipes } = await pack('functions/generate-workbook');
  const { generateWorkbookSet, GENERATOR } = await pack('functions/generate');
  const { readWorkbook } = await pack('functions/workbook');
  const { readSlots } = await pack('functions/slots');
  const { checkBlockExpected } = await pack('functions/block-expected');
  return { dir, commit, kityminderParser, readMindmapCases, xlsxParser, project, satisfiedRecipes, generateWorkbookSet,
    GENERATOR, readWorkbook, readSlots, checkBlockExpected };
}
type Code = Awaited<ReturnType<typeof checkout>>;

function ordered(rows: Entry[], field: string) {
  for (let i = 1; i < rows.length; i++) if (rows[i - 1].seq >= rows[i].seq) throw new Error(field + ' 顺序错误');
}

async function execution(history: History, run: string, items: string[], workbook: string) {
  const events = history.entries.filter(row => row.kind === 'action' && row.data.run === run && row.data.component === 'dispatch@1');
  const results = events.filter(row => row.data.detail.phase === 'result' && row.data.detail.device_return);
  if (!results.length) throw new Error('缺少设备返回');
  return Promise.all(results.map(async event => {
    const { job, reference, device_return } = event.data.detail;
    const own = events.filter(row => row.data.detail.job === job);
    const intent = one(own.filter(row => row.data.detail.phase === 'intent'), 'intent');
    const response = one(own.filter(row => row.data.detail.phase === 'result.response' &&
      event.data.inputs.includes('src:' + row.data.detail.received_sha256)), 'result.response');
    const detail = response.data.detail;
    if (detail.redacted !== false || detail.complete !== true || detail.http_status !== 200) throw new Error('缺少完整响应');
    const artifact = history.record(detail.source_record, 'source_artifact');
    if (artifact.data.sha256 !== detail.received_sha256 || !response.data.inputs.includes('src:' + artifact.data.sha256))
      throw new Error('响应与原件记录不符');
    ordered([intent, response, event], '作业');
    const envelope = JSON.parse((await history.bytes('src:' + detail.received_sha256)).toString('utf8'));
    const runner = envelope.result.structuredContent;
    const hub = JSON.parse((await history.bytes(reference)).toString('utf8'));
    await history.bytes(device_return);
    const rows = compareExecution({ job, request: intent.data.detail.request_id, items, workbook }, runner, hub);
    return { job, intent: intent.digest, response: response.digest, event: event.digest, receipt: detail.received_sha256,
      projection: reference, device_return, complete: runner.complete, ok: runner.ok, rows };
  }));
}

async function replay(history: History, id: string, original: Code, code: Code) {
  const verify = history.runs.get(id);
  if (!verify) throw new Error('缺少测试执行的运行');
  const v = verify.data, plan = history.runs.get(v.parameters.plan_run);
  if (!plan || v.predecessor !== plan.data.run) throw new Error('脚本编写前驱不符');
  const p = plan.data, rc = history.record(source(p, 'recomposition_run'), 'run');
  const validation = history.record(source(v, 'plan_result'), 'validation_result');
  const submitted = history.submission(validation);
  if (validation.data.run !== p.run || p.root !== v.root || rc.data.build !== p.build || p.build !== v.build ||
      p.pack_digest !== v.pack_digest || source(rc.data, 'subject') !== source(p, 'subject') ||
      ['subject', 'contract', 'profile', 'inventory', 'recomposition_run'].some(slot => source(v, slot) !== source(p, slot)))
    throw new Error('运行、构建或来源不符');
  ordered([rc, plan, submitted, validation, verify], '编写');
  const matches = await matchPacks(original.dir, [rc, plan].map(({data}) => ({ pack: data.pack, digest: data.pack_digest })));
  if (matches.some(m => m.status !== 'same')) throw new Error('历史版本和锁定包不符');
  const subject = source(p, 'subject'), raw = await history.bytes(subject), sha256 = sha256Hex(raw);
  const model = code.kityminderParser.parse(raw).model;
  const projection = code.project({ inputs: [{ slot: 'subject', parser: 'kityminder@1', model, sha256 }], parameters: rc.data.parameters });
  const read = code.readMindmapCases({ model, sha256, rule: 'marked', depths: rc.data.parameters?.case_depths });
  const cases: Document[] = projection.items;
  if (!cases?.length || !sameSet(rc.data.items.map((r: Document) => r.id), cases.map(c => c.id))) throw new Error('投影节点不符');
  const excluded: string[] = p.parameters.exclude ?? [];
  const items: string[] = p.items.map((r: Document) => r.fields.autoid);
  if (!sameSet(cases.map(c => c.fields.case_id), [...items, ...excluded]) || !sameSet(items, v.items.map((r: Document) => r.fields.autoid)))
    throw new Error('计划和排除清单未覆盖原始编号');
  const workbook = await history.bytes(source(v, 'workbook'));
  const recipes = original.satisfiedRecipes({ run: p, result: validation.data, submission: submitted.data,
    contract: await history.bytes(source(p, 'contract')), inventory: await history.bytes(source(p, 'inventory')),
    profile: await history.bytes(source(p, 'profile')) });
  const generated = original.generateWorkbookSet(recipes);
  const sheet = original.xlsxParser.parse(workbook).model;
  const checked = original.readWorkbook(sheet, recipes);
  if (!checked.ok || !sameSet(items, checked.autoids) || !workbook.equals(generated)) throw new Error('历史工作簿生成或回读不符');
  const owners = new Map<number, string>();
  let current: string | undefined;
  for (const row of sheet.sheets[0].rows) {
    const first = row.cells.find((cell: Document) => cell.reference === 'A' + row.number);
    if (first && items.includes(first.text)) current = first.text;
    if (current) owners.set(row.number, current);
  }
  if (checked.executions.some((row: Document) => !owners.has(row.row))) throw new Error('缺少物理行的原始编号');
  const plans = submitted.data.items as Document[];
  const latest = history.entries.findLast(row => row.kind === 'validation_result' && row.data.run === rc.data.run &&
    row.seq < submitted.seq && row.data.acceptance === 'accepted');
  const citations = new Map<string, string>();
  function verifyRecord(c: Document, binding?: Document) {
    const result = binding ? history.record(binding.receipt, 'validation_result') : latest;
    if (!result || result.data.run !== rc.data.run || result.data.acceptance !== 'accepted') throw new Error('重组回执不符');
    const submission = history.submission(result);
    ordered([rc, submission, result, submitted], '重组');
    const record = one<Document>(submission.data.items.filter((x: Document) => x.item === c.id), '重组条目');
    const data = one<Document>(record.slots.record, '重组记录').data;
    if (!matchSourceAtoms(c.fields.atoms, data.traceability.source_atoms) ||
        (binding && (binding.case_id !== c.fields.case_id || binding.record_sha256 !== digestOf(data))))
      throw new Error('重组引用或原文不符');
    citations.set(result.digest, submission.digest);
    return { receipt: result.digest, record: digestOf(data) };
  }
  const evaluated = cases.map((c, index) => {
    const autoid = c.fields.case_id;
    const old = one<Document>(rc.data.items.filter((x: Document) => x.id === c.id), '原始节点');
    const leaf = one<Document>(read.cases.filter((x: Document) => x.selector === c.id), '脑图');
    const path = [];
    for (let node = model.nodes[leaf.node]; node; node = node.parent === null ? null : model.nodes[node.parent])
      path.unshift({ selector: node.selector, text_sha256: sha256Hex(node.text) });
    if (!path.length || path.at(-1)?.selector !== c.id || old.fields.case_id !== autoid || digestOf(old.fields.atoms) !== digestOf(c.fields.atoms))
      throw new Error('原始节点、路径或原句不符');
    if (c.fields.path_nodes && digestOf(c.fields.path_nodes.map((n: Document) =>
        ({ selector: n.selector, text_sha256: sha256Hex(n.text) }))) !== digestOf(path))
      throw new Error('投影路径与原件祖先不符');
    const item = { ordinal: index + 1, autoid, selector: c.id, path, atoms: digestOf(c.fields.atoms),
      expected: digestOf(leaf.expected_nodes), projected_context: c.fields.execution_context ?? null, path_projected: Array.isArray(c.fields.path) };
    if (excluded.includes(autoid)) return { ...item, ...verifyRecord(c), excluded: true };
    const row = one<Document>(p.items.filter((x: Document) => x.fields.autoid === autoid), '计划');
    const data = one<Document>(one(plans.filter(x => x.item === row.id), '提交').slots.plan, '脚本').data;
    const binding = data.recomposition;
    if (!binding) throw new Error('缺少重组绑定');
    const slots = code.readSlots(data);
    const review = recipes.find((r: Document) => r.fields.autoid === autoid)?.fields.criteria_review;
    // The call follows the code that was loaded: a release takes the root of the run before the item, the candidate no longer does (decision 260).
    const outcomes: Document[] = !slots.ok ? [] : blockExpectedTakesRoot(String(code.checkBlockExpected))
      ? code.checkBlockExpected(slots.slots, row.fields.expected_nodes, review, p.root, row.id)
      : code.checkBlockExpected(slots.slots, row.fields.expected_nodes, review, row.id);
    return { ...item, ...verifyRecord(c, binding), excluded: false, plan: digestOf(data),
      calls: (data.blocks ?? []).filter((b: Document) => b.call).map((b: Document) => ({
        object: b.call.object, method: b.call.method, arguments_sha256: digestOf([b.call.args ?? [], b.call.keywords ?? {}]),
        assertions: (b.assertions ?? []).map((x: Document) => ({ op: x.op, criterion: x.criterion ?? null })),
      })), slots_read: slots.ok, criteria: outcomes.map(x => ({ verdict: x.verdict, pointer: x.pointer ?? null, reason: x.reason ?? null })) };
  });
  const executionJobs = await execution(history, id, items, sha256Hex(workbook));
  const jobs = executionJobs.map(job => ({ ...job, rows: job.rows.map(row => {
    const planCase = one(evaluated.filter(c => c.autoid === row.item), '测试执行的用例');
    const checks = 'criteria' in planCase ? planCase.criteria : undefined;
    const grounded = checks?.length ? checks.every(c => c.verdict === 'pass') : null;
    // The recorded rows are immutable. Eligibility is only a review of the submitted criteria, never device success.
    const eligible = row.runner === 'pass' && row.hub === 'pass' && row.stale === false &&
      row.log_matches === true && job.ok === true && job.complete === true && grounded === true;
    return { ...row, ordinal: planCase.ordinal, grounded, eligible };
  }) }));
  return {
    inputs: { subject, build: p.build, root: p.root, recompose: rc.digest, citations: [...citations],
      plan: plan.digest, submitted: submitted.digest, validation: validation.digest, verification: verify.digest,
      pack: p.pack, pack_digest: p.pack_digest, sources: p.sources.map((x: Document) => [x.slot, x.reference]), workbook: sha256Hex(workbook),
      jobs: jobs.map(x => [x.job, x.intent, x.response, x.receipt, x.event, x.projection, x.device_return]) },
    cases: evaluated, unnumbered: read.cases.filter((c: Document) => c.autoid === null).length,
    workbook: { generator: original.GENERATOR, regenerated: sha256Hex(generated), autoids: checked.autoids,
      rows: checked.executions.map((e: Document) => ({ item: owners.get(e.row), row: e.row, object: e.object, method: e.method, assertion: e.assertion,
        arguments_sha256: digestOf([e.args, e.keywords, e.h ?? '', e.i ?? '']) })) },
    jobs,
  };
}

async function main() {
  if (!(globalThis as { __replayNetworkGuard?: boolean }).__replayNetworkGuard) throw new Error('缺少网络守卫');
  const { values } = parseArgs({ options: { bundle: {type:'string'}, repo:{type:'string'}, candidate:{type:'string'},
    run:{type:'string', multiple:true}, out:{type:'string'} } });
  if (!values.bundle || !values.repo || !values.run?.length || !values.out) throw new Error('缺少 --bundle、--repo、--run 或 --out');
  const history = await compileHistory(values.bundle);
  const original = await checkout(resolve(values.repo));
  const candidate = values.candidate ? await checkout(resolve(values.candidate)) : null;
  await mkdir(values.out, { mode: 0o700 });
  for (const [index, id] of values.run.entries()) {
    const baseline = await replay(history, id, original, original);
    const next = candidate && await replay(history, id, original, candidate);
    const inputs = digestOf(baseline.inputs);
    if (next && digestOf(next.inputs) !== inputs) throw new Error('候选回放输入不符');
    const diff = next ? compareResults(JSON.parse(JSON.stringify(baseline)), JSON.parse(JSON.stringify(next))) : null;
    const report = { inputs, commit: original.commit, baseline, candidate: candidate?.commit, next, diff };
    await writeFile(join(values.out, (index + 1) + '.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ inputs, cases: baseline.cases.length, read: baseline.workbook.autoids.length,
      jobs: baseline.jobs.length, differences: diff?.diffs.length ?? null }));
  }
}
if (import.meta.main) await main().catch(error => {
  // The operator runs this over recorded material on the operator's own disk, and what is printed stays there. A digest of the message hid the cause of three red
  // runs on 2026-12-20, so the error is printed as it is, with its stack.
  console.error('回放未完成', error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 4;
});
