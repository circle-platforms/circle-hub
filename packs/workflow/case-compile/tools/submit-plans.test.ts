import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { goodData, QUOTE, COMMAND_CATALOG, COMMAND_IDENTITIES } from '../functions/test-support.ts';
import { caseGroup } from '../testing/frozen-run.ts';
import { checkScenarioFidelity } from '../functions/checks.ts';
import { planSubject } from '../functions/subject.ts';
import { lockedTreeOf } from '../testing/locked-tree.ts';
import { offlineValidation, type OfflineSubmissionItem } from '../testing/offline-hub.ts';
import { earlierBriefDigest, fidelityBrief } from '../functions/fidelity.ts';
import { RETURNS_FORMAT } from '../functions/returns-format.ts';
import { formatFidelityForRunPack, main, parseRunPackVersion, planItems, type HeldRunItem } from './submit-plans.ts';
import { assertEnglish } from '../testing/english.ts';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv';
import PUBLISHED from '../../../../contracts/generated/tools.json' with { type: 'json' };

const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa';
const TOKEN = 'synthetic-token-1234';
const baseGroup = caseGroup({}, { leases: { entries: [] } });
const item = (name: string) => ({ item: name, handling: 'handled', slots: { plan: [{ text: name, quotes: [QUOTE], data: goodData() }] } });
function checkSent(args: { run: string; items: OfflineSubmissionItem[] }, ids: string[]) {
  assert.equal(args.run, RUN);
  const run = {
    run: RUN, root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy, pack_digest: 'b'.repeat(64),
    items: ids.map(id => ({ id, location: QUOTE.reference, fields: { title: '合成用例', steps: [{ text: 'widget health interval 60', expected: [QUOTE.text] }], command_identities: COMMAND_IDENTITIES } })),
    groups: [baseGroup.group],
  };
  const checked = offlineValidation(run, args.items, lockedTreeOf(COMMAND_CATALOG, RUN), ref => ref === QUOTE.reference ? QUOTE.text : undefined, baseGroup.objects);
  return checked.checked.map(({ item, rows }) => ({
    item,
    ran: rows.filter(row => row.ran).map(row => row.check),
    problems: rows.flatMap(row => row.outcomes.filter(outcome => outcome.verdict !== 'pass')),
  }));
}
function sentFidelity(entry: { item: string; slots: unknown }, fields: Record<string, unknown>, late?: unknown) {
  const subject = planSubject({
    item: { id: entry.item, fields, late }, slots: entry.slots,
    context: { groups: [baseGroup.group] }, objects: baseGroup.objects,
  });
  return checkScenarioFidelity({ subject, objects: baseGroup.objects });
}
const planChecks = ['contract_shape', 'bed_addresses', 'commands_catalog', 'expected_sources', 'expected_quotes', 'author_step_coverage', 'scenario_fidelity'];
async function plans(files: Record<string, unknown>) {
  const directory = await mkdtemp(join(tmpdir(), 'plans-'));
  for (const [name, value] of Object.entries(files)) await writeFile(join(directory, name), typeof value === 'string' ? value : JSON.stringify(value));
  return directory;
}
let RUN_ITEMS = ['doc:a', 'doc:b'];
let RUN_RECOMPOSITION: Record<string, unknown> | undefined;
let RUN_LATE: Record<string, unknown> | undefined;
let RUN_PACK: string | undefined;
/** The jobs that the Hub lists of the run, or null where it does not answer that. */
let RUN_JOBS: string[] | null = [];
const servers = new Set<ReturnType<typeof createServer>>();
function withoutLate(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse): boolean {
  if (RUN_LATE !== undefined || request.method !== 'GET' || request.url !== `/run-export/${RUN}/late`) return false;
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); response.end('运行没有开运行后再绑定的输入'); return true;
}
after(async () => { for (const server of servers) { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); } });
async function hub(answer: unknown, status = 200) {
  const seen: Array<{ url?: string; authorization?: string; body: any }> = [];
  const server = createServer((request, response) => {
    if (withoutLate(request, response)) return;
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ schema: 'run-export@1', run: { run: RUN, ...(RUN_PACK ? { pack: RUN_PACK } : {}), items: RUN_ITEMS.map((id, index) => ({ id, fields: { autoid: `99000000000000010${index + 1}`, title: `合成用例 ${index + 1}`, ...(RUN_RECOMPOSITION ? { recomposition: { record: RUN_RECOMPOSITION } } : {}) } })) } })); return; }
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/late`) { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(RUN_LATE)); return; }
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/jobs`) { response.writeHead(RUN_JOBS === null ? 502 : 200, { 'content-type': 'application/json' }); response.end(RUN_JOBS === null ? '' : JSON.stringify({ schema: 'run-jobs@1', run: RUN, jobs: RUN_JOBS.map((job) => ({ job })) })); return; }
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      seen.push({ url: request.url, authorization: request.headers.authorization, body: JSON.parse(body) });
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(typeof answer === 'string' ? answer : JSON.stringify(answer));
    });
  });
  servers.add(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return { seen, url: `http://127.0.0.1:${port}/mcp`, close: () => { servers.delete(server); server.closeAllConnections(); return new Promise(done => server.close(done)); } };
}
async function run(url: string, directory: string, token = TOKEN, retry?: Parameters<typeof main>[2], more: string[] = []) {
  const out: string[] = [], err: string[] = [];
  const stdout = process.stdout.write, stderr = process.stderr.write;
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((text: string) => { err.push(text); return true; }) as typeof process.stderr.write;
  try {
    const code = await main(['--hub', url, '--run', RUN, '--model', 'synthetic-model', '--plans', directory, ...more], async () => token, retry);
    return { code, out: out.join(''), err: err.join('') };
  } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
}
const said = (text: string, isError = false) => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) } });

test('the case files become one submit_result call in name order, with the token only in the header', async () => {
  const directory = await plans({ '02.json': item('doc:b'), '01.json': item('doc:a'), 'notes.txt': 'not a case' });
  const stub = await hub(said('受理'));
  const result = await run(stub.url, directory);
  await stub.close();
  assert.equal(result.code, 0);
  assert.equal(stub.seen.length, 1);
  assert.equal(stub.seen[0].url, '/mcp');
  assert.equal(stub.seen[0].authorization, `Bearer ${TOKEN}`);
  assert.equal(stub.seen[0].body.params.name, 'submit_result');
  assert.deepEqual(stub.seen[0].body.params.arguments, { run: RUN, model: 'synthetic-model', items: [item('doc:a'), item('doc:b')] });
  assert.deepEqual(checkSent(stub.seen[0].body.params.arguments, RUN_ITEMS), RUN_ITEMS.map(item => ({ item, ran: planChecks, problems: [] })));
  assert.doesNotMatch(result.out, new RegExp(TOKEN));
  assert.match(result.out, /2 份自动化用例已交给 Hub 做脚本合并/);
});

// The role tells every writer to say in its plan what it could not settle, also one whose file is in the form it was sent in. For one plan with that field the Hub refuses the whole call, and no case of the batch is merged.
test('what a writer could not settle stays in the file of its plan and is not handed in: the Hub takes no such field, and refuses every plan of the call with it', async () => {
  const taken = new AjvJsonSchemaValidator().getValidator(PUBLISHED.find((tool) => tool.name === 'submit_result')!.inputSchema as never), told = { ...item('doc:b'), unsettled: ['合成：没有查到单位'] };
  assert.equal(taken({ run: RUN, model: 'synthetic-model', items: [item('doc:a'), told] }).valid, false);
  const directory = await plans({ '01.json': item('doc:a'), '02.json': told }), stub = await hub(said('受理')), result = await run(stub.url, directory);
  await stub.close();
  assert.equal(result.code, 0, result.err);
  const sent = stub.seen[0].body.params.arguments;
  assert.deepEqual([taken(sent).errorMessage, sent.items], [undefined, [item('doc:a'), item('doc:b')]]);
  assert.deepEqual(JSON.parse(await readFile(join(directory, '02.json'), 'utf8')), told, 'the next writer of the case finds it');
});

test('what the Hub says of sending the workbook is the last line, in fields', async () => {
  const stub = await hub(said(`检查已完成。\n供模型引用：\n${JSON.stringify({ acceptance: 'accepted', dispatch: [{ text: '合成', ended: null, run: RUN }] })}`)), result = await run(stub.url, await plans({ '01.json': item('doc:a') }));
  await stub.close();
  assert.deepEqual([result.code, JSON.parse(result.out.trim().split('\n').at(-1)!)], [0, { sending: 'checking' }]);
});

// The Hub makes a job of each hand-in that it refuses before it has a workbook, and leaves that job out of its list. The compile waited an hour for it at every launch, and never went on.
test('a hand-in that the Hub refused with a job that its list does not have is kept as one without a job, and one with a job that it lists is left to be fetched', async () => {
  const missing_facts = [{ fact: '合成：没有预订', next_action: '合成：预订' }], job = 'a'.repeat(64), stub = await hub(said(`检查已完成。\n供模型引用：\n${JSON.stringify({ acceptance: 'accepted', dispatch: [{ text: '合成', ended: 'done', outcome: 'not_dispatched', job, missing_facts, run: RUN }] })}`));
  for (const [jobs, kept] of [[['b'.repeat(64)], true], [[], true], [[job], false], [null, false]] as const) {
    RUN_JOBS = jobs === null ? null : [...jobs];
    const directory = await plans({ '01.json': item('doc:a') }), returns = join(directory, 'returns-2'), result = await run(stub.url, directory, TOKEN, undefined, ['--returns', returns]);
    assert.equal(result.code, 0, result.err);
    const told = JSON.parse(result.out.trim().split('\n').at(-1)!);
    assert.deepEqual([told.sending, told.job, told.returns], ['refused', kept ? undefined : job, kept ? returns : undefined], JSON.stringify(jobs));
    if (kept) assert.deepEqual(JSON.parse(await readFile(join(returns, 'index.json'), 'utf8')), { schema: 'device-returns@1', format: RETURNS_FORMAT, run: RUN, jobs: [{ outcome: 'not_dispatched', missing_facts, ended: 'done', rows: [] }] }, 'nothing says that the Hub sends no more of the run');
  }
  RUN_JOBS = [];
  await stub.close();
});

test('a skipped case passes through as written', async () => {
  const skipped = { item: 'doc:c', handling: 'skipped', reason: '合成理由' };
  assert.deepEqual(await planItems(await plans({ '01.json': skipped })), [skipped]);
});

test('a case handed in as skipped is answered with the closing rule after the Hub\'s receipt', async () => {
  const skipped = { item: 'doc:b', handling: 'skipped', reason: '合成理由：环境缺前置' };
  const stub = await hub(said('回执：已受理；未完成 1（修复轮数用完 1）'));
  const result = await run(stub.url, await plans({ '01.json': item('doc:a'), '02.json': skipped }));
  await stub.close();
  assert.equal(result.code, 0);
  assert.deepEqual(stub.seen[0].body.params.arguments.items, [item('doc:a'), skipped], 'the skip reaches the Hub as written');
  assert.deepEqual(checkSent(stub.seen[0].body.params.arguments, RUN_ITEMS), [{ item: 'doc:a', ran: planChecks, problems: [] }]);
  assert.match(result.out, /未完成 1（修复轮数用完 1）\n全文在 .+\n测试用例 990000000000000102 合成用例 2，还没有完成脚本编写，状态未知。原因缺资料，下一步由编写模型按测试用例继续编写；声明跳过不是已验证的不可编写结论；已有具名缺失事实出口时按出口处理，否则继续编写或补齐证据；计数只陈述已记录尝试，不证明失败原因。决定者程序。\n$/);
  const plain = await hub(said('受理'));
  assert.doesNotMatch((await run(plain.url, await plans({ '01.json': item('doc:a') }))).out, /还没有完成脚本编写/);
  await plain.close();
});

test('nothing is sent when a file is not an item, two files name one item, or there are no files', async () => {
  for (const [files, message, code] of [[{ '01.json': { plan: [] } }, /不是一个条目/, 65], [{ '01.json': item('doc:a'), '02.json': item('doc:a') }, /同一个条目/, 75], [{}, /没有 \.json 文件/, 65], [{ '01.json': 'not json' }, /参数无效：/, 65]] as const) {
    const stub = await hub(said('受理'));
    const result = await run(stub.url, await plans(files));
    await stub.close();
    assert.equal(result.code, code);
    assert.match(result.err, message);
    assert.equal(stub.seen.length, 0);
  }
});

test('Circle\'s unexpanded placeholder is no token and is never sent', async () => {
  const stub = await hub(said('受理'));
  const result = await run(stub.url, await plans({ '01.json': item('doc:a') }), '%HUB_TOKEN%');
  await stub.close();
  assert.equal(result.code, 78);
  assert.equal(stub.seen.length, 0);
});

test('a refusal from the Hub is shown as it came and fails the command', async () => {
  const stub = await hub(said('未受理：引文不在片段里', true));
  const result = await run(stub.url, await plans({ '01.json': item('doc:a') }));
  await stub.close();
  assert.equal(result.code, 65);
  assert.match(result.out, /未受理：引文不在片段里/);
});

test('an HTTP failure and a protocol error say what happened', async () => {
  const down = await hub('no', 503);
  assert.match((await run(down.url, await plans({ '01.json': item('doc:a') }))).err, /Hub 答复 503/);
  await down.close();
  const refused = await hub({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: '合成错误' } });
  assert.match((await run(refused.url, await plans({ '01.json': item('doc:a') }))).err, /JSON-RPC code -32603.*请检查原调用/);
  await refused.close();
});

test('a long answer is kept whole in a file beside the plans and shown clipped', async () => {
  const directory = await plans({ '01.json': item('doc:a') });
  const text = '答'.repeat(20_000);
  const stub = await hub(said(text));
  const result = await run(stub.url, directory);
  await stub.close();
  assert.equal(result.code, 0);
  assert.match(result.out, /共 20000 字符/);
  assert.ok(result.out.length < 13_000);
  const saved = (await readdir(directory)).find((name) => name.startsWith('answer-'));
  assert.equal(await readFile(join(directory, saved!), 'utf8'), text);
  assert.equal((await planItems(directory)).length, 1);
});

test('a length placeholder is expanded, written back to its file and sent as written back; a malformed one stops the submission', async () => {
  const withDomain = { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'a', quotes: [], data: { steps: [{ args: ['widget host name "{{domain:253}}" 60'] }, { args: ['probe {{domain:253}} A'] }] } }] } };
  const directory = await plans({ '01.json': withDomain, '02.json': item('doc:b') });
  const stub = await hub(said('受理'));
  const result = await run(stub.url, directory);
  await stub.close();
  assert.equal(result.code, 0);
  const written = JSON.parse(await readFile(join(directory, '01.json'), 'utf8'));
  const [config, query] = written.slots.plan[0].data.steps.map((step: any) => step.args[0]);
  const literal = /"([^"]+)"/.exec(config)![1];
  assert.equal(literal.length, 253);
  assert.ok(literal.split('.').every((label: string) => label.length <= 63));
  assert.equal(query, `probe ${literal} A`);
  assert.deepEqual(stub.seen[0].body.params.arguments.items[0], written);
  const [incomplete, complete] = checkSent(stub.seen[0].body.params.arguments, RUN_ITEMS);
  assert.ok(incomplete!.problems.some(row => row.code === 'case-compile.slots_invalid'));
  assert.deepEqual(complete!.problems, []);
  assert.match(result.out, /01\.json：\{\{domain:253\}\} → 253 字符，4 段，各段 63\/63\/63\/61/);
  assert.equal(JSON.parse(await readFile(join(directory, '02.json'), 'utf8')).item, 'doc:b');
  assert.deepEqual((await readdir(directory)).filter((name) => name.endsWith('.json')), ['01.json', '02.json']);

  const bad = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: '{{domain:253:x}}', quotes: [], data: {} }] } } });
  const stub2 = await hub(said('受理'));
  const refused = await run(stub2.url, bad);
  await stub2.close();
  assert.equal(refused.code, 65);
  assert.equal(stub2.seen.length, 0);
  assert.match(refused.err, /01\.json：长度占位写法不对/);
});

test('a final verification takes the same plan directory: files of items the run does not hold are left out and named', async () => {
  RUN_ITEMS = ['doc:a'];
  try {
    const directory = await plans({ '01.json': item('doc:a'), '02.json': item('doc:b') });
    const stub = await hub(said('受理'));
    const result = await run(stub.url, directory);
    await stub.close();
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(stub.seen[0].body.params.arguments.items, [item('doc:a')]);
    assert.deepEqual(checkSent(stub.seen[0].body.params.arguments, RUN_ITEMS), [{ item: 'doc:a', ran: planChecks, problems: [] }]);
    assert.match(result.out, /另有 1 份自动化用例不属于本次脚本编写，未做脚本合并/);
    RUN_ITEMS = ['doc:z'];
    const stub2 = await hub(said('受理'));
    const none = await run(stub2.url, directory);
    await stub2.close();
    assert.equal(none.code, 65);
    assert.equal(stub2.seen.length, 0);
    assert.match(none.err, /--plans 目录里没有本次脚本编写的自动化用例，本次共有 1 条测试用例/);
  } finally { RUN_ITEMS = ['doc:a', 'doc:b']; }
});

test('invalid JSON is located by filename, line and column, and nothing is sent', async () => {
  const good = JSON.stringify(item('doc:a'));
  const directory = await plans({ '01.json': good, '02.json': JSON.stringify(item('doc:b')).slice(0, -1) });
  const stub = await hub(said('受理'));
  const result = await run(stub.url, directory);
  await stub.close();
  assert.equal(result.code, 65);
  assert.equal(stub.seen.length, 0);
  assert.match(result.err, /02\.json 不是合法的 JSON：Expected .*, line 1, column \d+: .*<-- here -->.*JSON 结构.*位置：02\.json/);
  assert.doesNotMatch(result.err, /合法写法/, 'where the text of a file is broken nothing is said of its format: an auditor\'s file and a draft have another');
  const bytes = await plans({ '01.json': Buffer.from([0x7b, 0xff, 0x7d]).toString('latin1') });
  await writeFile(join(bytes, '01.json'), Buffer.from([0x7b, 0xff, 0x7d]));
  const stub2 = await hub(said('受理'));
  const bad = await run(stub2.url, bytes);
  await stub2.close();
  assert.match(bad.err, /01\.json 不是合法的 UTF-8 文本/);
});

test('local fidelity precheck blocks missing, stale, or malformed data.fidelity before calling Hub, while valid fidelity and skipped cases pass through', async () => {
  const record = {
    schema: 'recompose-record@2',
    test_case_identifier: { id: 'doc:a' },
    test_objective: { text: 'Configure interval', verbatim: true },
    traceability: {
      source_atoms: [
        { id: 'A1', kind: 'action', text: 'Configure interval 60' },
        { id: 'E1', kind: 'expectation', text: 'Interval is 60' },
      ],
    },
    preconditions: [],
    test_inputs: { actions: [{ atom_id: 'A1', text: 'Configure interval 60', parameter_bindings: [] }] },
    expected_results: { statement: { text: 'Interval is 60', verbatim: true }, method: null, slots: [] },
    open_issues: [],
  };
  const plan = { bucket: 'bed-0', blocks: [], steps: [{ object: 'Device_0', method: 'cli', args: ['interval 60'], keywords: {} }], expects: [{ text: '60', quote: { text: 'Interval is 60', reference: 'doc:a#1' }, after: 1 }], replacements: [] };
  const brief = fidelityBrief('doc:a', record, plan);
  assert.ok(brief !== null);
  RUN_ITEMS = ['doc:a'];
  RUN_RECOMPOSITION = record;
  try {
    const missingDir = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: plan }] } } });
    const stubMissing = await hub(said('受理'));
    const resMissing = await run(stubMissing.url, missingDir);
    await stubMissing.close();
    assert.equal(resMissing.code, 65);
    assert.equal(stubMissing.seen.length, 0);
    assert.match(resMissing.err, /990000000000000101 合成用例 1（doc:a）/);
    assert.match(resMissing.err, /fidelity-brief/);
    assert.match(resMissing.err, /\.verdict\.json/);
    assert.match(resMissing.err, /fidelity-apply/);
    assert.match(resMissing.err, /pipeline\.ts/);
    assert.doesNotMatch(resMissing.err, /run\.json/);

    const stalePlan = { ...plan, steps: [{ object: 'Device_0', method: 'cli', args: ['interval 120'], keywords: {} }], fidelity: { brief_sha256: brief.brief_sha256, steps: [{ n: 'A1', verdict: 'preserved', step_indices: [1], rationale: 'ok' }], disclosure: '保住' } };
    const staleDir = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: stalePlan }] } } });
    const stubStale = await hub(said('受理'));
    const resStale = await run(stubStale.url, staleDir);
    await stubStale.close();
    assert.equal(resStale.code, 65);
    assert.equal(stubStale.seen.length, 0);
    assert.match(resStale.err, /不是这份自动化用例的简报/);
    assert.match(resStale.err, /fidelity-apply/);

    const badShapePlan = { ...plan, fidelity: { brief_sha256: brief.brief_sha256, steps: [], disclosure: '空步骤' } };
    const shapeDir = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: badShapePlan }] } } });
    const stubShape = await hub(said('受理'));
    const resShape = await run(stubShape.url, shapeDir);
    await stubShape.close();
    assert.equal(resShape.code, 65);
    assert.equal(stubShape.seen.length, 0);
    assert.match(resShape.err, /保真简报/);

    const validPlan = { ...plan, fidelity: { brief_sha256: brief.brief_sha256, steps: [{ n: 'A1', verdict: 'preserved', step_indices: [1], rationale: '第 1 步实现' }], disclosure: '已保住' } };
    const validDir = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: validPlan }] } } });
    const stubValid = await hub(said('受理'));
    const resValid = await run(stubValid.url, validDir);
    await stubValid.close();
    assert.equal(resValid.code, 0, resValid.err);
    assert.equal(stubValid.seen.length, 1);
    const [outcome] = sentFidelity(stubValid.seen[0].body.params.arguments.items[0], { recomposition: { record } });
    assert.deepEqual([outcome!.verdict, outcome!.data?.brief_sha256], ['pass', brief.brief_sha256]);

    const skippedDir = await plans({ '01.json': { item: 'doc:a', handling: 'skipped', reason: '缺执行器声明' } });
    const stubSkipped = await hub(said('受理'));
    const resSkipped = await run(stubSkipped.url, skippedDir);
    await stubSkipped.close();
    assert.equal(resSkipped.code, 0, resSkipped.err);
    assert.equal(stubSkipped.seen.length, 1);
    assert.match(resSkipped.out, /还没有完成脚本编写/);
  } finally {
    RUN_ITEMS = ['doc:a', 'doc:b'];
    RUN_RECOMPOSITION = undefined;
  }
});

test('submit_plans retries ONLY on a 503 that says in its header or in its words that the call was not executed, and never retries ambiguous 503, disconnect, timeout, or refused', async (t) => {
  const dir = await plans({ '01.json': item('doc:a'), '02.json': item('doc:b') });

  let recoverPosts = 0;
  const serverRecover = createServer((request, response) => {
    if (withoutLate(request, response)) return;
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ schema: 'run-export@1', run: { run: RUN, items: RUN_ITEMS.map((id, i) => ({ id, fields: { autoid: `99000000000000010${i + 1}`, title: `合成 ${i + 1}` } })) } }));
      return;
    }
    request.resume();
    request.on('end', () => {
      recoverPosts++;
      if (recoverPosts === 1) { response.writeHead(503, { 'retry-after': '5' }); response.end('Hub 正在重启，这次调用没有执行，请稍后重试'); return; }
      if (recoverPosts === 2) { response.writeHead(503, { 'circle-hub-call': 'not-executed' }); response.end('The Hub is restarting.'); return; }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(said('受理')));
    });
  });
  await new Promise<void>((done) => serverRecover.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => serverRecover.close(() => done())));
  const recoverUrl = `http://127.0.0.1:${(serverRecover.address() as { port: number }).port}/mcp`;
  let now1 = 0; const pauses1: number[] = [];
  const ok = await run(recoverUrl, dir, TOKEN, { timing: { now: () => now1, pause: async (ms) => { pauses1.push(ms); now1 += ms; } } });
  assert.equal(ok.code, 0, ok.err);
  assert.equal(recoverPosts, 3);
  assert.deepEqual(pauses1, [5_000, 2_000]);

  let exhaustPosts = 0;
  const serverExhaust = createServer((request, response) => {
    if (withoutLate(request, response)) return;
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ schema: 'run-export@1', run: { run: RUN, items: RUN_ITEMS.map((id, i) => ({ id, fields: { autoid: `99000000000000010${i + 1}`, title: `合成 ${i + 1}` } })) } }));
      return;
    }
    request.resume();
    request.on('end', () => { exhaustPosts++; response.writeHead(503); response.end('排水中，这次调用没有执行'); });
  });
  await new Promise<void>((done) => serverExhaust.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => serverExhaust.close(() => done())));
  const exhaustUrl = `http://127.0.0.1:${(serverExhaust.address() as { port: number }).port}/mcp`;
  let now2 = 0; const pauses2: number[] = [];
  const exhausted = await run(exhaustUrl, dir, TOKEN, { timing: { now: () => now2, pause: async (ms) => { pauses2.push(ms); now2 += ms; } } });
  assert.equal(exhausted.code, 69);
  assert.equal(exhaustPosts, 10);
  assert.deepEqual(pauses2, [2_000, 4_000, 8_000, 8_000, 8_000, 8_000, 8_000, 8_000, 6_000]);
  assert.match(exhausted.err, /^暂时不可用：Hub 答复 503：.*这次调用没有执行.*已等待 60 秒并尝试 10 次.*。请.*。$/m);

  for (const mode of ['ambiguous-503', 'reset', 'truncated'] as const) {
    let posts = 0;
    const server = createServer((request, response) => {
    if (withoutLate(request, response)) return;
      if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ schema: 'run-export@1', run: { run: RUN, items: RUN_ITEMS.map((id, i) => ({ id, fields: { autoid: `99000000000000010${i + 1}`, title: `合成 ${i + 1}` } })) } }));
        return;
      }
      posts++;
      if (mode === 'reset') { request.socket.destroy(); return; }
      request.resume();
      request.on('end', () => {
        if (mode === 'ambiguous-503') { response.writeHead(503, { 'retry-after': '5' }); response.end('服务繁忙，请稍后再试'); return; }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"jsonrpc":"2.0"');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    t.after(() => new Promise<void>((done) => server.close(() => done())));
    const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
    let now = 0; const pauses: number[] = [];
    const failed = await run(url, dir, TOKEN, { timing: { now: () => now, pause: async (ms) => { pauses.push(ms); now += ms; } } });
    assert.equal(failed.code, 69, mode);
    assert.equal(posts, 1, mode);
    assert.deepEqual(pauses, [], mode);
    assert.match(failed.err, /^暂时不可用：.*没有自动重发。请先查回原调用.*。$/m, mode);
  }

  for (const err of [
    new DOMException('signal timed out', 'TimeoutError'),
    new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }),
  ]) {
    let postCalls = 0;
    const pauses: number[] = [];
    const h = await hub(said('受理')); t.after(h.close);
    const failed = await run(h.url, dir, TOKEN, {
      timing: { now: () => 0, pause: async (ms) => { pauses.push(ms); } },
      fetch: async (input, init) => {
        if (new URL(String(input)).pathname === '/mcp') { postCalls++; throw err; }
        return globalThis.fetch(input, init);
      },
    });
    assert.equal(failed.code, 69);
    assert.equal(postCalls, 1);
    assert.deepEqual(pauses, []);
    assert.match(failed.err, /^暂时不可用：.*没有自动重发。请先查回原调用.*。$/m);
  }
});

test('planItems reports offending filename without saying re-export bytes, and empty stdin fails with same-line heredoc guidance', async (t) => {
  const dir = await plans({ '01.json': item('doc:a'), '02.json': '{broken json' });
  await assert.rejects(
    () => planItems(dir),
    (error: Error) => /--plans/.test(error.message) && /02\.json/.test(error.message) && !/重新导出该运行对应输入的原始字节/.test(error.message),
  );
  const h = await hub(said('受理')); t.after(h.close);
  const okDir = await plans({ '01.json': item('doc:a') });
  const emptyTok = await run(h.url, okDir, '');
  assert.equal(emptyTok.code, 78);
  assert.match(emptyTok.err, /^参数无效：标准输入里没有令牌/);
  assert.match(emptyTok.err, /切勿在 <<'EOF' 前换行/);
});

test('a malformed Hub address is a parameter failure before reading files or a token', async () => {
  const reply = await run('not a URL', 'not-an-existing-plan-directory');
  assert.equal(reply.code, 64);
  assert.match(reply.err, /^参数无效：--hub/);
  assert.match(reply.err, /HTTP\(S\).*检查 Hub 地址/);
});

test('a record bound after the run started is the one the Hub resolves now: the local fidelity precheck reads it from the late export', async () => {
  const record = {
    schema: 'recompose-record@2',
    test_case_identifier: { id: 'doc:a' },
    test_objective: { text: 'Configure interval', verbatim: true },
    traceability: { source_atoms: [{ id: 'A1', kind: 'action', text: 'Configure interval 60' }, { id: 'E1', kind: 'expectation', text: 'Interval is 60' }] },
    preconditions: [],
    test_inputs: { actions: [{ atom_id: 'A1', text: 'Configure interval 60', parameter_bindings: [] }] },
    expected_results: { statement: { text: 'Interval is 60', verbatim: true }, method: null, slots: [] },
    open_issues: [],
  };
  const plan = { bucket: 'bed-0', blocks: [], steps: [{ object: 'Device_0', method: 'cli', args: ['interval 60'], keywords: {} }], expects: [{ text: '60', quote: { text: 'Interval is 60', reference: 'doc:a#1' }, after: 1 }], replacements: [] };
  RUN_ITEMS = ['doc:a'];
  RUN_RECOMPOSITION = undefined;
  RUN_LATE = { schema: 'run-late@1', run: RUN, run_reference: 'rec:' + 'c'.repeat(64), resolved_at: '2026-11-17T00:00:00.000Z', late: { inputs: [{ slot: 'recomposition_result', run: 'run_01bbbbbbbbbbbbbbbbbbbbbbbb', reference: 'rec:' + 'd'.repeat(64) }], refresh: 'e'.repeat(64) }, items: [{ id: 'doc:a', late: { recomposition: { record, receipt: 'rec:' + 'd'.repeat(64), late: true, record_sha256: 'f'.repeat(64) } } }] };
  try {
    const directory = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: plan }] } } });
    const stub = await hub(said('受理'));
    const result = await run(stub.url, directory);
    await stub.close();
    assert.equal(result.code, 65, result.out);
    assert.equal(stub.seen.length, 0);
    assert.match(result.err, /fidelity-brief/);
    RUN_LATE = { ...RUN_LATE, items: [{ id: 'doc:a', late: { recomposition_problem: '重组运行还没有已受理提交', recomposition_waiting: { run: 'run_01bbbbbbbbbbbbbbbbbbbbbbbb', result: null, state: 'no_result', item: null } } }] };
    const waiting = await hub(said('受理'));
    const sent = await run(waiting.url, directory);
    await waiting.close();
    assert.equal(sent.code, 0, sent.err);
    assert.equal(waiting.seen.length, 1);
    const [outcome] = sentFidelity(waiting.seen[0].body.params.arguments.items[0], {}, (RUN_LATE.items as Array<{ late: unknown }>)[0]!.late);
    assert.deepEqual([outcome!.verdict, outcome!.reason], ['inconc', 'awaiting_step']);
  } finally { RUN_ITEMS = ['doc:a', 'doc:b']; RUN_LATE = undefined; }
});

test('submitPlansDir lowers plan-ir@1 files in memory using Hub run sources and knowledge without mutating IR on disk', async (t) => {
  const { CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } = await import('../functions/test-support.ts');
  const { sha256 } = await import('../functions/generated/skills/run-tools/hub-client/index.ts');
  const knowledgeBytes = Buffer.from([
    JSON.stringify({ schema: 'run-knowledge@1', run: RUN, root: COMMAND_CATALOG.root, nodes: 1 }),
    JSON.stringify({ path: '/commands/widget/health', children: [], entries: [{ reference: QUOTE.reference, statement: QUOTE.text }] }),
  ].join('\n') + '\n', 'utf8');
  const submitted: Array<Record<string, unknown>> = [], spec = Buffer.from('# 概述\r\n先设定间隔。\r\n再查看它。\n' + 'a'.repeat(32), 'utf8'), specRef = `src:${sha256(spec)}`;
  let specStatus = 200;
  const ir = {
    schema: 'plan-ir@1', item: 'doc:a', handling: 'handled', text: 'IR 提交计划',
    address_bindings: { vip: { role: 'dut_interface', family: 'ipv4', author_case_literal: '198.51.100.10' } },
    steps: [{ object: 'Device_0', method: 'cli', args: ['widget health interval ${addr:vip}'], keywords: {} }],
    expects: [{ after: 1, locator: { reference: QUOTE.reference } }],
  };
  const dir = await plans({ '01.json': ir });
  const server = createServer((req, res) => {
    const u = req.url ?? '';
    if (req.method === 'GET' && u === `/run-export/${RUN}/run`) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ schema: 'run-export@1', run: { run: RUN, root: COMMAND_CATALOG.root, sources: [{ slot: 'evidence', role: 'expected', reference: specRef, media_type: 'text/markdown; charset=utf-8' }], groups: [{ kind: 'case-compile', contract: CONTRACT_DOC, profile: PROFILE_DOC, manifest: MANIFEST_DOC, leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } }], items: [{ id: 'doc:a', label: '合成用例 1', fields: { autoid: '990000000000000101', title: '合成 1', expected_nodes: [{ reference: QUOTE.reference, text: QUOTE.text }] } }] } }));
      return;
    }
    if (req.method === 'GET' && u === `/run-export/${RUN}/late`) { res.writeHead(404); res.end(); return; }
    if (req.method === 'GET' && u === `/run-export/${RUN}/sources/${specRef.slice(4)}`) { res.writeHead(specStatus); res.end(specStatus === 200 ? spec : ''); return; }
    if (req.method === 'GET' && u === `/run-export/${RUN}/knowledge`) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-circle-digest': sha256(knowledgeBytes) });
      res.end(knowledgeBytes);
      return;
    }
    if (req.method === 'POST' && u === '/mcp') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        submitted.push(body.params.arguments);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: '回执：已受理' }] } }));
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  const result = await run(url, dir);
  assert.equal(result.code, 0, result.err + result.out);
  const sentItem = (submitted[0]!.items as Array<Record<string, unknown>>)[0]!;
  assert.equal(sentItem.schema, undefined);
  assert.equal((sentItem.slots as any).plan[0].data.bucket, PROFILE_DOC.bed);
  assert.match((sentItem.slots as any).plan[0].data.steps[0].args[0], /^widget health interval 192\.0\.2\./);
  assert.equal(JSON.parse(await readFile(join(dir, '01.json'), 'utf8')).schema, 'plan-ir@1');

  // A plan that cannot be lowered: no writer is told by this tool, so it prints the line for people, with the place, and the words that are there in English alone.
  const wrong = await run(url, await plans({ '01.json': { ...ir, address_bindings: { vip: { role: 'custom', family: 'ipv4' } } } }));
  const [people, writer, ...rest] = wrong.err.trimEnd().split('\n');
  assert.deepEqual([wrong.code, rest, submitted.length], [65, [], 1]);
  assert.equal(people, '参数无效：自动化用例文件 doc:a 展开不成要提交的格式，有 1 处问题（/address_bindings/vip/literal）。请修正自动化用例文件后重试。');
  assertEnglish(writer); assert.match(writer, /^Invalid parameters: doc:a cannot be lowered: \/address_bindings\/vip\/literal: ./);

  // A specification that the run is bound to is quoted in the words that the Hub keeps of it: this tool has no folder of the run.
  const quoting = await plans({ '01.json': { ...ir, steps: [{ ...ir.steps[0], precondition_locator: { reference: specRef.slice(0, 16), line_range: [2, 3] } }] } });
  assert.equal((await run(url, quoting)).code, 0);
  assert.deepEqual((submitted[1]!.items as any)[0].slots.plan[0].data.steps[0].precondition_source, { reference: specRef, text: '先设定间隔。\r\n再查看它。' });
  // One whose bytes the Hub does not give to this account cannot be quoted. A Hub that fails says nothing of the plan.
  specStatus = 403;
  const withheld = await run(url, quoting);
  assert.deepEqual([withheld.code, submitted.length], [65, 2]); assert.match(withheld.err, /\/steps\/0\/precondition_locator: SOURCE_ABSENT: src:[0-9a-f]{12} names no text that this plan can quote\. /);
  specStatus = 500;
  const failed = await run(url, quoting);
  assert.deepEqual([failed.code === 0 || failed.code === 65, submitted.length], [false, 2], failed.err); assert.ok(!failed.err.includes('SOURCE_ABSENT'), failed.err);
  assert.deepEqual([(await run(url, dir)).code, submitted.length], [0, 3], 'a plan that quotes none needs none');
  specStatus = 200;
  const old = structuredClone((submitted[1]!.items as any)[0]);
  old.slots.plan[0].data.steps[0].precondition_source.text = '{{name:32}}';
  const restored = await run(url, await plans({ '01.json': old }));
  assert.equal(restored.code, 0, restored.err);
  assert.equal((submitted[3]!.items as any)[0].slots.plan[0].data.steps[0].precondition_source.text, 'a'.repeat(32));
});

test('a judgment handed in to a run of an earlier pack carries the digest that its pack makes: with the old markers before 3.31, as 3.39 wrote it, and as it is for any other', async () => {
  assert.equal(parseRunPackVersion('case-compile@3.30.33'), '3.30.33');
  assert.equal(parseRunPackVersion('case-compile@3.31.0'), '3.31.0');
  assert.equal(parseRunPackVersion(undefined), null);

  const record = {
    schema: 'recompose-record@2',
    test_case_identifier: { id: 'doc:a' },
    test_objective: { text: 'Configure interval', verbatim: true },
    traceability: {
      source_atoms: [
        { id: 'A1', kind: 'action', text: 'Configure interval 60' },
        { id: 'E1', kind: 'expectation', text: 'Interval is 60' },
      ],
    },
    preconditions: [],
    test_inputs: { actions: [{ atom_id: 'A1', text: 'Configure interval 60', parameter_bindings: [] }] },
    expected_results: { statement: { text: 'Interval is 60', verbatim: true }, method: null, slots: [] },
    open_issues: [],
  };
  const plan = {
    bucket: 'bed-0',
    blocks: [],
    steps: [{ object: 'Device_0', method: 'cli', args: ['interval 60'], keywords: {} }],
    expects: [{ text: '60', quote: { text: 'Interval is 60', reference: 'doc:a#1' }, after: 1 }],
    replacements: [],
  };
  const v3Digest = '3'.repeat(64);
  const v2Digest = '2'.repeat(64);
  const outboundInput = [{
    item: 'doc:a',
    handling: 'handled',
    slots: {
      plan: [{
        text: 'p',
        quotes: [],
        data: {
          ...plan,
          fidelity: {
            brief_sha256: v3Digest,
            steps: [{
              n: 'A1',
              verdict: 'preserved',
              step_indices: [1],
              rationale: '第 1 步实现',
              model_judgment: {
                status: 'unconfirmed',
                decided_by: 'model',
                model_version: 'plumb-v1',
                task: 'choice',
                choice: 'preserved',
                confidence: 0.9,
              },
            }],
            disclosure: '已保留',
            model_disclosure: {
              status: 'unconfirmed',
              decided_by: 'model',
              model_version: 'plumb-v1',
            },
          },
        },
      }],
    },
  }];
  const held = new Map<string, HeldRunItem>([['doc:a', { label: '990000000000000101 合成用例 1', recomposition: record }]]);

  const for330 = formatFidelityForRunPack(outboundInput, held, parseRunPackVersion('case-compile@3.30.33'), () => v2Digest);
  assert.notEqual(for330, outboundInput);
  const f330 = (for330[0]!.slots as any).plan[0].data.fidelity;
  assert.equal(f330.brief_sha256, v2Digest);
  assert.equal(f330.model_disclosure.status, '未确认');
  assert.equal(f330.model_disclosure.decided_by, '模型');
  assert.equal(f330.steps[0].model_judgment.status, '未确认');
  assert.equal(f330.steps[0].model_judgment.decided_by, '模型');

  // Original input must remain untouched.
  const fOrig = (outboundInput[0]!.slots as any).plan[0].data.fidelity;
  assert.equal(fOrig.brief_sha256, v3Digest);
  assert.equal(fOrig.model_disclosure.status, 'unconfirmed');
  assert.equal(fOrig.model_disclosure.decided_by, 'model');

  const for331 = formatFidelityForRunPack(outboundInput, held, parseRunPackVersion('case-compile@3.31.0'), () => v2Digest);
  assert.equal(for331, outboundInput);
  assert.equal((for331[0]!.slots as any).plan[0].data.fidelity.brief_sha256, v3Digest);
  assert.equal((for331[0]!.slots as any).plan[0].data.fidelity.model_disclosure.status, 'unconfirmed');

  const forUnknown = formatFidelityForRunPack(outboundInput, held, null, () => v2Digest);
  assert.equal(forUnknown, outboundInput);
  for (const [release, form] of [['3.39.0', '1.3.0'], ['3.40.0', '1.4.0'], ['3.40.2', '1.4.0'], ['3.41.0', '1.5.0'], ['3.42.0', '1.6.0'], ['3.42.1', '1.6.0'], ['3.43.0', '1.7.0'], ['3.44.1', '1.7.0'], ['3.45.0', '1.7.0'], ['3.46.0', '1.8.0'], ['3.47.0', '1.9.0']] as const) {
    const sent = (formatFidelityForRunPack(outboundInput, held, parseRunPackVersion(`case-compile@${release}`))[0]!.slots as any).plan[0].data.fidelity;
    assert.deepEqual([sent.brief_sha256, sent.model_disclosure.status], [earlierBriefDigest(form, 'doc:a', record, plan), 'unconfirmed'], release);
  }

  // End-to-end submission against run-export pack version 3.30.33 and 3.31.0.
  const brief = fidelityBrief('doc:a', record, plan)!;
  const validPlan = {
    ...plan,
    fidelity: {
      brief_sha256: brief.brief_sha256,
      steps: [{ n: 'A1', verdict: 'preserved', step_indices: [1], rationale: '第 1 步实现' }],
      disclosure: '已保留',
    },
  };
  RUN_ITEMS = ['doc:a'];
  RUN_RECOMPOSITION = record;
  try {
    const dir = await plans({ '01.json': { item: 'doc:a', handling: 'handled', slots: { plan: [{ text: 'p', quotes: [], data: validPlan }] } } });
    RUN_PACK = 'case-compile@3.30.33';
    const stub330 = await hub(said('受理'));
    const res330 = await run(stub330.url, dir);
    await stub330.close();
    assert.equal(res330.code, 0, res330.err);
    assert.equal(stub330.seen.length, 1);

    RUN_PACK = 'case-compile@3.31.0';
    const stub331 = await hub(said('受理'));
    const res331 = await run(stub331.url, dir);
    await stub331.close();
    assert.equal(res331.code, 0, res331.err);
    assert.equal(stub331.seen.length, 1);
    assert.equal(stub331.seen[0]!.body.params.arguments.items[0].slots.plan[0].data.fidelity.brief_sha256, brief.brief_sha256);
  } finally {
    RUN_ITEMS = ['doc:a', 'doc:b'];
    RUN_RECOMPOSITION = undefined;
    RUN_PACK = undefined;
  }
});
