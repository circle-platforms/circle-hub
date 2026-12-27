import assert from 'node:assert/strict';
import { testBedProjection } from '../testing/test-bed-projection.ts';
import { createServer } from 'node:http';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test, after } from 'node:test';
const priorTZ=process.env.TZ;process.env.TZ='Asia/Tokyo';after(()=>{if(priorTZ===undefined)delete process.env.TZ;else process.env.TZ=priorTZ;});
import { lackingCause, RECORDED_CAUSE, stopCause } from '../functions/root-cause.ts';
import { STOPS } from '../functions/stop-words.ts';
import { GENERATOR, generateWorkbookSet } from '../functions/generate.ts';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from '../functions/test-support.ts';
import { signTypedRuntime } from '../testing/typed-fixtures.ts';
import { planRunFixture } from '../testing/plan-run.ts';
import { keptBooks } from '../functions/device-runs.ts';
import { satisfiedRecipes } from '../functions/generate-workbook.ts';
import { lineageKeyOf, main, planDigest, finalNotes, replyText } from './assemble-delivery.ts';
import { CLOSING, CONFLICT_CLOSINGS_BEFORE, asCounted, assemble, assemblyVerdictSummary, caseAnomalyClassification, closeUnrun, deliveryReport, junitXmlReport, readNotes, repeatsLine, totalsOf, unsuccessfulReport, type ReportInput } from '../functions/delivery.ts';
import { ATTRIBUTION, labelOf } from '../functions/generated/vocabulary.ts';
import projectRecompose from '../recompose/functions/project.ts';

const TOKEN = 'synthetic-token-1234';
const BOOKING = 'run_01zzzzzzzzzzzzzzzzzzzzzzzz', RECOMPOSED = `rec:${'7'.repeat(64)}`;
const [WHOLE, FINAL, PLAN1, PLAN2, RECOMPOSE] = ['run_01aaaaaaaaaaaaaaaaaaaaaaaa', 'run_01bbbbbbbbbbbbbbbbbbbbbbbb', 'run_01cccccccccccccccccccccccc', 'run_01dddddddddddddddddddddddd', 'run_01eeeeeeeeeeeeeeeeeeeeeeee'];
const CASES = ['990000000000000101', '990000000000000102', '990000000000000103', '990000000000000104'];
const contract = Buffer.from(JSON.stringify(CONTRACT_DOC)), profile = Buffer.from(JSON.stringify(PROFILE_DOC)), inventory = Buffer.from(JSON.stringify(MANIFEST_DOC));
const log = Buffer.from('合成日志：第 3 步断言没有命中\n');

const planRun = (run: string, autoids: string[], exclude: string[], pause?: string, contractBytes: Uint8Array = contract) => planRunFixture({ run, autoids, exclude, pause, contract: contractBytes, profile, inventory, predecessor: BOOKING, recomposed: RECOMPOSED });
const plan1 = planRun(PLAN1, CASES.slice(0, 3), [CASES[3]]);
const plan2 = planRun(PLAN2, [CASES[0], CASES[2]], [CASES[1], CASES[3]]);
const ROOT = String(plan1.record.root), ENTRY = `tree:${ROOT}/manual/guide/names@${'1'.repeat(64)}`, MANUAL = '| peer_name | 合成参数说明：特殊字符仅支持“._-”。 |';
const lockedRoot = (run: string, root: string) => {
  const nodes = [{ path: '/manual/guide/names', children: [], entries: [{ entry: '1'.repeat(64), kind: 'behaviour', statement: MANUAL, reference: ENTRY, data: {} }] }];
  return Buffer.from([{ schema: 'run-knowledge@1', run, root, composition: null, nodes: nodes.length, entries: 1 }, ...nodes].map((line) => JSON.stringify(line)).join('\n') + '\n');
};
const GAP = 'run_01777777777777777777777777', LATER = 'run_01888888888888888888888888', GAP_WORDS = '合成缺失事实：配置命令的逆操作不在锁定树里', SPENT_WORDS = '合成：缺少修复后符合要求的产物（修复轮数用完）';
type Gap = 'recorded' | 'exhausted' | 'skipped' | 'skipped-spent' | 'shadowed' | 'workbook' | 'unsubmitted' | 'none';
function gapRun(kind: 'recorded' | 'exhausted' | 'skipped' | 'skipped-spent' | 'workbook' | 'unsubmitted', run = GAP) {
  const p = planRun(run, [CASES[3]], []);
  const exit = (request_kind: string) => ({ action: 'request', audience: { user: 'usr_synthetic' }, due: '2026-11-09T00:00:00.000Z', request_kind });
  const pending = (missing: string) => ({ status: 'pending', claims: [], layers: [{ layer: 'static', verdict: 'none', reason: 'missing_input', attribution: 'data_gap', exit: exit('clarification'), missing }] });
  const spent = { status: 'pending', claims: [], layers: [{ layer: 'static', verdict: 'inconc', reason: 'repair_exhausted', attribution: 'producer_error', exit: exit('repair'), missing: SPENT_WORDS }] };
  const declared = { status: 'pending', claims: [], layers: [{ layer: 'static', verdict: 'inconc', reason: 'declared_skip', attribution: 'unattributed', exit: exit('repair'), missing: '合成：缺少被跳过条目的提交产物（模型声明跳过）' }] };
  const skip = kind === 'skipped' || kind === 'skipped-spent';
  const entry = p.result.partitions.accepted[0] as Record<string, unknown>;
  for (const r of entry.requirements as Array<Record<string, unknown>>) {
    if (skip) Object.assign(r, r.requirement === 'plan' ? spent : declared);
    else if (r.requirement === 'workbook_verified') Object.assign(r, kind === 'exhausted' ? spent : pending('合成：缺少客户端生成的工作簿'));
    else if (kind === 'recorded' && r.requirement === 'contract_methods') Object.assign(r, pending(GAP_WORDS));
    else if (kind === 'exhausted') Object.assign(r, spent);
  }
  if (skip) Object.assign(entry, { reason: 'repair_exhausted', skip_reason: '合成：声明跳过的理由' });
  if (kind === 'exhausted' || skip) (p.result as Record<string, unknown>).rounds = { max: 2, used: kind === 'skipped' ? 0 : 2 };
  return { plan: p, submitted: kind !== 'unsubmitted' };
}
const recomposed = { run: RECOMPOSE, items: CASES.map((autoid, k) => ({ id: `n/${k}`, fields: { case_id: autoid, atoms: [{ id: 'a1', kind: 'intent', content: `合成意图 ${k + 1}`, after: [] }, { id: 'a2', kind: 'action', content: '合成动作', after: [] }, { id: 'a3', kind: 'expectation', content: '合成期望', after: ['a2'] }] } })) };
const job = (id: string, run: string, plan: string, items: string[], workbook: Uint8Array, verdicts: string[]) => ({ job: id.repeat(64), verification_run: run, plan_run: plan, items, sha256: sha256(workbook), ended: 'done', outcome: 'effective', frozen: false, result: `src:${'9'.repeat(64)}`, device_return: `src:${'8'.repeat(64)}`, rows: items.map((item, k) => ({ item, verdict: verdicts[k], ...(verdicts[k] === 'fail' ? { evidence: { log: `src:${sha256(log)}` } } : {}) })) });

type McpAnswer = { kind: 'ok' } | { kind: 'refused'; errors: Array<Record<string, unknown>> } | { kind: 'http'; status: number; body: string } | { kind: 'drop' };
async function hub(finalVerdicts = ['pass', 'pass'], finalWorkbook = plan2.workbook, extraJobs: Record<string, unknown[]> = {}, extraPlans: Record<string, ReturnType<typeof planRun>> = {}, order?: string[], chain = false, extraOriginals: Uint8Array[] = [], gap: Gap = 'recorded', knowledge: 'served' | 'absent' | 'tampered' | 'other-root' = 'served', recomposeRecord: Record<string, unknown> = recomposed, sourceBehavior?: {sha:string; mode:'absent'|'tampered'}) {
  const all: Record<string, unknown[]> = { [WHOLE]: [job('a', WHOLE, PLAN1, CASES.slice(0, 3), plan1.workbook, ['pass', 'fail', 'pass'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0], CASES[2]], finalWorkbook, finalVerdicts)], ...extraJobs };
  const runsInOrder = order ?? Object.keys(all);
  const jobs = Object.fromEntries(runsInOrder.map((run) => [run, all[run]]));
  const plans: Record<string, ReturnType<typeof planRun>> = { [PLAN1]: plan1, [PLAN2]: plan2, ...extraPlans };
  const planOfRun = (run: string) => (jobs[run][0] as { plan_run: string }).plan_run;
  const at = (k: number) => `2026-11-08T0${Math.floor(k / 60)}:${String(k % 60).padStart(2, '0')}:00.000Z`;
  const records: Record<string, Record<string, unknown>> = { [BOOKING]: { run: BOOKING, pack: 'test-bed@1.0.0', started_at: at(0), predecessor: null, parameters: {}, sources: [] } };
  let previous: string | null = null, k = 1;
  for (const run of runsInOrder) {
    const plan = planOfRun(run);
    if (!records[plan]) records[plan] = { ...plans[plan].record, started_at: at(k++), predecessor: chain && previous ? previous : BOOKING };
    records[run] = {
      run,
      pack: 'case-compile@9.9.9',
      started_at: at(k++),
      predecessor: plan,
      parameters: {
        plan_run: plan,
        ...(plans[plan]?.record?.parameters && (plans[plan].record.parameters as Record<string, unknown>).scope !== undefined
          ? { scope: (plans[plan].record.parameters as Record<string, unknown>).scope, ...((plans[plan].record.parameters as { exclude?: string[] }).exclude?.length ? { exclude: (plans[plan].record.parameters as { exclude: string[] }).exclude } : {}) }
          : {}),
      },
      sources: plans[plan].record.sources,
    };
    previous = run;
  }
  if (gap !== 'none') { const g = gapRun(gap === 'shadowed' ? 'recorded' : gap); records[GAP] = { ...g.plan.record, started_at: '2026-11-08T00:00:30.000Z', predecessor: BOOKING }; if (g.submitted) plans[GAP] = g.plan; }
  if (gap === 'shadowed') records[LATER] = { ...gapRun('unsubmitted', LATER).plan.record, started_at: '2026-11-08T00:00:40.000Z', predecessor: BOOKING };
  const successors: Record<string, unknown[]> = {};
  for (const record of Object.values(records)) if (typeof record.predecessor === 'string') (successors[record.predecessor] ??= []).push({ run: record.run, pack: record.pack, started_at: record.started_at, predecessor: record.predecessor, parameters: record.parameters, sources: (record.sources as Array<{ slot: string; reference: string }>).map((s) => ({ slot: s.slot, reference: s.reference })) });
  const originals = new Map([contract, profile, inventory, log, ...extraOriginals].map((bytes) => [sha256(bytes), bytes]));
  const requests: string[]=[];
  // What the Hub is asked through MCP (the release of the booking): every call is kept with the files that stood in the watched directory at that moment.
  const mcp: { calls: Array<{ name: string; arguments: Record<string, unknown>; delivered: string[] | null }>; watch?: string; answer: McpAnswer; answers?: Record<string, McpAnswer>; view?: 'held' | 'free' | 'unlisted' | 'refused' } = { calls: [], answer: { kind: 'ok' } };
  const server = createServer((request, response) => {
    const url = request.url ?? ''; requests.push(url);
    if (request.headers.authorization !== `Bearer ${TOKEN}`) { response.statusCode = 401; response.end(); return; }
    if (request.method === 'POST' && url === '/mcp') {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const sent = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { params: { name: string; arguments: Record<string, unknown> } };
        mcp.calls.push({ name: sent.params.name, arguments: sent.params.arguments, delivered: mcp.watch !== undefined && existsSync(mcp.watch) ? readdirSync(mcp.watch).sort() : null });
        // The answer to the release of a booking the test names (answers, by run) or the one every call gets.
        const answer = mcp.answers?.[String((sent.params.arguments.parameters as { booking?: unknown } | undefined)?.booking)] ?? mcp.answer;
        // What this account sees of the bed leases (the answer to list_task_packs): the booking still held, nothing held, no bed leases listed at all, or no answer.
        if (sent.params.name === 'list_task_packs' && mcp.view !== undefined) {
          const held = mcp.view === 'held' ? [{ key: 'bed/bed-a/dev0', since: '2026-11-27T00:00:00.000Z', until: null, run: BOOKING, jobs: [], mine: false }] : [];
          const envelope = mcp.view === 'refused' ? { call_result: 'error', errors: [{ code: 'SOURCE_UNAVAILABLE', message: '暂时不可用' }] } : { call_result: 'ok', packs: [], context: { leases: mcp.view === 'unlisted' ? [] : [{ prefix: 'bed/', packs: ['test-bed'], registrations: [], held }], observations: [] } };
          response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '合成：租约视图' }], structuredContent: envelope, isError: mcp.view === 'refused' } }));
          return;
        }
        if (answer.kind === 'drop') { request.socket.destroy(); return; }
        if (answer.kind === 'http') { response.statusCode = answer.status; response.end(answer.body); return; }
        const structuredContent = answer.kind === 'refused' ? { call_result: 'error', errors: answer.errors } : { call_result: 'ok', run: { run: 'run_01releasedreleasedreleased' } };
        response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: answer.kind === 'refused' ? '合成：运行没有开出来' : '合成：已释放' }], structuredContent, isError: answer.kind === 'refused' } }));
      });
      return;
    }
    const jobsOf = /^\/run-export\/(run_\w+)\/jobs$/.exec(url); if (jobsOf && jobs[jobsOf[1]]) { response.end(JSON.stringify({ schema: 'run-jobs@1', run: jobsOf[1], jobs: jobs[jobsOf[1]] })); return; }
    const next = /^\/run-export\/(run_\w+)\/successors$/.exec(url); if (next) { response.end(JSON.stringify({ schema: 'run-successors@1', run: next[1], successors: successors[next[1]] ?? [] })); return; }
    const whole = /^\/run-export\/(run_\w+)$/.exec(url); if (whole && plans[whole[1]]) { const p = plans[whole[1]]; response.end(JSON.stringify({ schema: 'run-export@1', run: records[whole[1]] ?? p.record, result: p.result, submission: p.submission })); return; }
    if (whole && records[whole[1]]) { response.statusCode = 409; response.end('这个运行还没有已受理的提交\n'); return; }
    if (url === `/run-export/${RECOMPOSE}/run`) { response.end(JSON.stringify({ schema: 'run-export@1', run: recomposeRecord })); return; }
    const batch = /^\/run-export\/(run_\w+)\/knowledge$/.exec(url);
    if (batch) {
      if (knowledge === 'absent' || !records[batch[1]]) { response.statusCode = 404; response.end('没有\n'); return; }
      const body = lockedRoot(batch[1], knowledge === 'other-root' ? 'e'.repeat(64) : ROOT);
      response.setHeader('content-digest', `sha-256=:${Buffer.from(sha256(body), 'hex').toString('base64')}:`);
      response.end(knowledge === 'tampered' ? Buffer.concat([body, Buffer.from(' ')]) : body); return;
    }
    const alone = /^\/run-export\/(run_\w+)\/run$/.exec(url); if (alone && records[alone[1]]) { response.end(JSON.stringify({ schema: 'run-export@1', run: records[alone[1]] })); return; }
    const source = /^\/run-export\/run_\w+\/sources\/([0-9a-f]{64})$/.exec(url); if (source && sourceBehavior?.sha===source[1]) { response.statusCode=sourceBehavior.mode==='absent'?404:200; response.end(sourceBehavior.mode==='absent'?'没有\n':'different synthetic bytes'); return; } if (source && originals.has(source[1])) { response.end(originals.get(source[1])); return; }
    response.statusCode = 404; response.end('没有\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}/mcp`, requests, mcp, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
async function outputOf(run: () => Promise<number>) {
  const out: string[] = [], err: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { return { code: await run(), stdout: out.join(''), stderr: err.join('') }; } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
}
async function notes(cases: Record<string, unknown>) { const dir = await mkdtemp(join(tmpdir(), 'cc-notes-')); const path = join(dir, 'notes.json'); await writeFile(path, JSON.stringify({ cases })); return path; }
const CANDIDATE = { repro: '合成复现：照第 1 步配置后读第 3 步输出', expected: '合成期望', actual: '第 3 步断言没有命中' };
const NOTES = { [CASES[1]]: { judged: '合成判断：计划写错', remedy: '合成修法：改计划后重跑', evidence: '第 3 步断言没有命中', defect_candidate: CANDIDATE }, [CASES[3]]: { judged: '合成判断：缺事实', remedy: '合成取舍：等补证' } };
// Every call names the record that opened the compile (a plain one) unless the test gives its own.
const PLAIN_OPEN = await (async () => { const dir = await mkdtemp(join(tmpdir(), 'cc-open-')); const path = join(dir, 'open-compile.json'); await writeFile(path, JSON.stringify({ schema: 'open-compile@1', ready: true, recompose_run: RECOMPOSE, plan_run: PLAN1 })); return path; })();
const run = (h: { url: string }, notesPath: string, out: string, runs = `${WHOLE},${FINAL}`, retry?: Parameters<typeof main>[3], extraArgs: string[] = []) => outputOf(() => main(['--hub', h.url, '--runs', runs, '--recompose', RECOMPOSE, '--notes', notesPath, '--out', out, '--name', '合成批', ...(extraArgs.includes('--open') ? [] : ['--open', PLAIN_OPEN]), ...extraArgs], async () => TOKEN, () => new Date('2026-11-08T08:00:00Z'), {sourceCacheDirectory:false,...retry}));

test('the pass volume is the dispatched final workbook, the unsuccessful volume holds the failed plan, and every case is accounted for', async (t) => {
  const h = await hub(); t.after(h.close); const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  const { code, stdout, stderr } = await run(h, await notes(NOTES), out);
  assert.equal(code, 0, stderr);
  assert.deepEqual(JSON.parse(stdout).totals, { cases: 4, accepted: 2, failed: 1, unsettled: 0, unrun: 1 });
  assert.deepEqual(JSON.parse(stdout).cases.map((c: { autoid: string; status: string; label: string }) => [c.autoid, c.status, c.label]), CASES.map((autoid, n) => [autoid, ['accepted', 'failed', 'accepted', 'unrun'][n], ['交付', '测试执行未通过', '交付', '未执行测试'][n]]), 'the answer says what became of each case, in the order of the cases');
  assert.deepEqual((await readdir(out)).sort(), ALL_FILES);
  assert.deepEqual(await readFile(join(out, 'case.xlsx')), Buffer.from(plan2.workbook), 'byte for byte the workbook the final verification dispatched');
  const plan1Inputs = { run: plan1.record, result: plan1.result, submission: plan1.submission, contract, profile, inventory };
  assert.deepEqual(await readFile(join(out, 'unsuccessful_cases.xlsx')), Buffer.from(generateWorkbookSet(satisfiedRecipes(plan1Inputs).filter((r) => r.fields.autoid === CASES[1]))));
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.cases.map((c: { status: string }) => c.status), ['accepted', 'failed', 'accepted', 'unrun']);
  assert.deepEqual(summary.cases[1].dispatches.map((d: { label: string }) => d.label), ['未通过']);
  assert.equal(summary.unsuccessful_volume.dispatched, false);
  const report = await readFile(join(out, 'delivery_report.md'), 'utf8');
  assert.match(report, /^# 交付报告 — 合成批\n> 生成 2026-11-08 /);
  assert.ok(report.includes('- case.xlsx：2 条在同一次测试执行里全部通过，就是执行通过的文件。'), report);
  const table = ['\n| 990000000000000102 | 合成用例 102 | 设备的表现和预期不一致。 |\n', '\n| 990000000000000104 | 合成意图 4 | 缺少编写自动化用例所需的资料。 |\n'];
  for (const text of [report, await readFile(join(out, 'unsuccessful_cases.md'), 'utf8')]) for (const row of table) assert.ok(text.includes(row), 'a case never compiled takes its title from the recomposition: ' + text);
  assert.deepEqual([summary.cases[1].root_cause, summary.cases[1].root_cause_by, summary.cases[1].author_steps], ['设备的表现和预期不一致。', 'model', [{ text: '合成步骤', expected: ['合成期望'] }]]);
  assert.match(summary.cases[1].device_output.end, /合成日志：第 3 步断言没有命中/);
});

// Matrix row 450: 24 cases that did not run were delivered without a title.
test('a case in no plan run of the delivery has the title of its node, also where that node holds the steps and the recomposition run has no intent of it; only one without a title there is told as such', async (t) => {
  const node = (text: string, selector: string, children: number[] = [], data: Record<string, unknown> = {}) => ({ text, selector, children, data });
  const nodes = [node('合成脑图', 'n/0', CASES.map((_, k) => 2 * k + 1)), ...CASES.flatMap((autoid, k) => [node(`合成节点 ${k + 1}`, `n/${2 * k + 1}`, [2 * k + 2], { id: `c${k}`, autoid }), node('合成期望', `n/${2 * k + 2}`)])];
  const items = projectRecompose({ inputs: [{ slot: 'subject', parser: 'kityminder@1', sha256: 'a'.repeat(64), model: { nodes } }] }).items!, last = items[3]!;
  assert.deepEqual(items.map(({ fields }) => [fields.case_id, fields.title, fields.atoms.some((atom: { kind: string }) => atom.kind === 'intent')]), CASES.map((autoid) => [autoid, undefined, false]));
  const told = async (of: unknown[]) => {
    const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'recorded', 'served', { run: RECOMPOSE, items: of }); t.after(h.close);
    const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), made = await run(h, await notes(NOTES), out);
    assert.equal(made.code, 0, made.stderr);
    const named = (text: string) => new RegExp(`${CASES[3]} (?:\\| )?(.+?)(?:：| \\|)`).exec(text)?.[1];
    return [named(JSON.parse(made.stdout).reply), named(await readFile(join(out, 'delivery_report.md'), 'utf8')), JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[3].title];
  };
  assert.deepEqual(await told(items), Array(3).fill('合成节点 4'));
  assert.deepEqual(await told([...items.slice(0, 3), { ...last, fields: { ...last.fields, path: ['合成脑图', ''] } }]), ['标题未知', '标题未知', '']);
});

test('the cause of a case comes from the one who knows it: the analysis of its last run, or the program, which says what stopped it; delivery.json names which of the two', async (t) => {
  const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'none'); t.after(h.close);
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-reasons-')));
  try {
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', ...extra });
    await mkdir(join('returns-1', 'j'), { recursive: true }); await mkdir('notes');
    await writeFile(join('returns-1', 'j', 'log.txt'), log);
    await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: CASES[0], verdict: 'pass' }, { item: CASES[1], verdict: 'fail', log: join('j', 'log.txt') }, { item: CASES[2], verdict: 'pass' }] }] }));
    const analysis = (sentence: Record<string, string>) => writeFile(join('notes', '01.json'), JSON.stringify({ round: 1, cases: { [CASES[1]!]: { round: 1, judged: '合成分析：命令写错', cause: '合成分析：设备拒绝了命令', ...sentence, remedy: '合成分析：改写命令', evidence: '第 3 步断言没有命中' } } }));
    const deliver = async (out: string, second: Record<string, unknown>, others = [c(3, { stage: 'excluded', excluded: STOPS.hub_refused, stopped: '合成：Hub 的原话', stop_kind: 'hub_refused' })]) => {
      await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN1, plan_dir: 'plan-run', open: PLAIN_OPEN, cases: [c(0), c(1, { stage: 'excluded', ...second }), c(2), ...others] }));
      const made = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--recompose', RECOMPOSE, '--state', 'pipeline.json', '--returns', 'returns-1', '--out', out, '--open', PLAIN_OPEN], async () => TOKEN, () => new Date('2026-11-08T08:00:00Z'), { sourceCacheDirectory: false }));
      assert.equal(made.code, 0, made.stderr || made.stdout);
      const report = await readFile(join(out, 'delivery_report.md'), 'utf8');
      const rows = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases;
      for (const n of [1, 3]) assert.ok(report.includes(` | ${rows[n].root_cause} |`) && (JSON.parse(made.stdout).reply as string).includes(`：${rows[n].root_cause}\n`), 'one sentence everywhere');
      return { rows, first: (JSON.parse(made.stdout).reply as string).split('\n')[0]!, causes: [1, 3].map((n) => [rows[n].root_cause, rows[n].root_cause_by]) };
    };
    const NOT_WRITTEN = [stopCause('hub_refused'), 'program'], halting = { excluded: STOPS.plan_refused, stopped: '合成：检查的原话', stop_kind: 'plan_refused' };
    await analysis({ root_cause: '合成的命令在这个版本里没有。' });
    const analysed = await deliver('delivery-1', { excluded: '合成：轮次用完' });
    // The compile opens each later run without the cases that have left it. Of two real ones the first sentence would have said "6 条您要求不编译" and "20 条", and the user had left out none.
    assert.equal(analysed.first, '测试脑图共 4 条测试用例：通过 2 条，没有通过 1 条，没有执行 1 条。');
    assert.equal((await deliver('delivery-left-out', { excluded: '合成：轮次用完' }, [])).first, '测试脑图共 4 条测试用例，1 条您要求不编译，这次编译了其中 3 条：通过 2 条，没有通过 1 条。');
    assert.deepEqual(analysed.causes, [['合成的命令在这个版本里没有。', 'model'], NOT_WRITTEN]);
    assert.deepEqual([1, 3].map((n) => analysed.rows[n].claims_by_program), [undefined, ['judged', 'cause', 'root_cause', 'remedy']]);
    assert.ok(analysed.rows[3].model_claims.cause.endsWith(STOPS.hub_refused), 'the note stays where the readers of delivery.json find it');

    // A check sent the plan of the rework back. What the analysis found of the run before is still why the case fails; where it has not said it in a sentence, or not settled it, the stop is told.
    const halted = await deliver('delivery-2', halting);
    assert.deepEqual([halted.causes[0], halted.rows[1].claims_by_program], [['合成的命令在这个版本里没有。', 'model'], ['judged', 'cause']]);
    for (const [n, open] of [[5, {}], [6, { root_cause: '合成的猜测。', attribution: 'unattributed' }]] as const) { await analysis(open); assert.deepEqual((await deliver(`delivery-${n}`, halting)).causes, [[stopCause('plan_refused'), 'program'], NOT_WRITTEN]); }
    // What came to no end for a reason of the compile itself is told as that, and an analysis that has settled the cause still comes before it.
    const unjudged = { excluded: STOPS.hub_unjudged, stopped: '合成：检查超过了上限', stop_kind: 'hub_unjudged' }, faulty = await deliver('delivery-7', unjudged);
    assert.deepEqual([faulty.causes[0], faulty.rows.map((row: { compile_fault?: true }) => row.compile_fault)], [[stopCause('hub_unjudged'), 'program'], [undefined, true, undefined, undefined]]);
    assert.ok((await readFile(join('delivery-7', 'delivery_report.md'), 'utf8')).includes(`\n## 编译工作流的问题\n\n| 编号 | 标题 | 原因 | 执行次数 |\n| --- | --- | --- | --- |\n| ${CASES[1]} | 合成用例 102 | ${stopCause('hub_unjudged')} | 1 次，没有通过 |\n`));
    assert.deepEqual((await deliver('delivery-8', { excluded: STOPS.audit_refused, stopped: '合成：审核的原话', stop_kind: 'audit_refused' })).causes[0], [stopCause('audit_refused'), 'model'], 'that a plan does not test what was asked for is the judgement of a model');
    await analysis({ root_cause: '合成的命令在这个版本里没有。' });
    // What the run before came to is not why the case has no plan now.
    const lacking = await deliver('delivery-10', { excluded: STOPS.check_lacking, stopped: lackingCause('same'), stop_kind: 'check_lacking', lacks: 'same' });
    assert.deepEqual([lacking.causes[0], lacking.rows[1].compile_fault], [['执行器还不能比较前后两次读数。', 'model'], undefined]);
    const unread = await deliver('delivery-unread', { excluded: STOPS.check_lacking, stopped: '合成：计划里第 3 轮的断言写不成', stop_kind: 'check_lacking', lacks: 'same', writer_said: '合成：计划里第 3 轮的断言写不成' });
    assert.deepEqual(unread.causes[0], ['执行器还不能比较前后两次读数。', 'model']);
    assert.ok((await readFile(join('delivery-unread', 'delivery.json'), 'utf8')).includes('合成：计划里第 3 轮的断言写不成'), 'what the writer said stands there word for word');
    const settled = await deliver('delivery-9', unjudged);
    assert.deepEqual([settled.causes[0], settled.rows[1].compile_fault], [['合成的命令在这个版本里没有。', 'model'], undefined]);
    // Three runs that say nothing of the case ended it: that is the compile's fault, and what an analysis had said of a run before them is not why. Once its rounds are used up, it is.
    for (const [n, rounds, cause] of [[11, { unsent_rounds: 3 }, RECORDED_CAUSE.not_sent], [12, { misread_rounds: 3 }, RECORDED_CAUSE.misread]] as const) {
      const row = (await deliver(`delivery-${n}`, { excluded: '合成的理由', gave_up: '合成的理由', ...rounds })).rows[1];
      assert.deepEqual([row.root_cause, row.root_cause_by, row.compile_fault, row.closing, row.pending], [cause, 'program', true, undefined, undefined]);
    }
    const spent = await deliver('delivery-13', { excluded: CLOSING.authoring_failure, gave_up: CLOSING.authoring_failure, unsent_rounds: 3, device_rounds: 3 });
    assert.deepEqual([spent.causes[0], spent.rows[1].compile_fault, spent.rows[1].closing], [['合成的命令在这个版本里没有。', 'model'], undefined, 'authoring_failure']);
    await analysis({});
  } finally { process.chdir(cwd); }
});

test('mixed verdicts and absent case notes remain local while workbook identity and extra notes still reject the batch', async (t) => {
  const mixed = await hub(['pass', 'fail']); t.after(mixed.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const mixedOut = join(dir, 'mixed');
  const partial = await run(mixed, await notes(NOTES), mixedOut);
  assert.equal(partial.code, 0, partial.stderr);
  assert.deepEqual(JSON.parse(partial.stdout).hints, [], 'a case without a verdict is reported as such; it holds nothing back');
  const mixedSummary = JSON.parse(await readFile(join(mixedOut, 'delivery.json'), 'utf8'));
  assert.equal(mixedSummary.pass_volume, null);
  assert.ok(mixedSummary.cases[0].pending.length);
  assert.equal(mixedSummary.cases[0].dispatches.at(-1).verdict, 'pass');
  const only = await hub(undefined, undefined, {}, {}, [WHOLE]); t.after(only.close);
  const onlyOut = join(dir, 'only'); assert.equal((await run(only, await notes(NOTES), onlyOut, WHOLE)).code, 0);
  const both = await hub(); t.after(both.close);
  const missingOut = join(dir, 'missing'); const missing = await run(both, await notes({ [CASES[1]]: NOTES[CASES[1]] }), missingOut);
  assert.equal(missing.code, 0, missing.stderr); assert.equal(JSON.parse(await readFile(join(missingOut, 'delivery.json'), 'utf8')).cases[3].model_claims.absent, true);
  const bad = join(dir, 'bad');
  const other = await hub(['pass', 'pass'], Buffer.from('另一份工作簿')); t.after(other.close);
  const wrongWorkbook = await run(other, await notes(NOTES), bad); assert.equal(wrongWorkbook.code, 69); assert.match(wrongWorkbook.stderr, /测试执行用的自动化用例 Excel 摘要与其脚本编写结果不一致/);
  const extra = await run(both, await notes({ ...NOTES, [CASES[0]]: NOTES[CASES[1]] }), bad);
  assert.equal(extra.code, 65); assert.match(extra.stderr, /多了 990000000000000101（交付的用例不写说明）/);
  await assert.rejects(readdir(bad), 'invalid batch inputs write nothing');
});

test('a recent pass outside a verified volume leaves case-local pending eligibility and an all-fail dispatch has no pass volume', () => {
  const d = (run: string, items: string[], verdicts: string[]) => ({ run, job: 'j-' + run, plan_run: PLAN1, sha256: 'c'.repeat(64), items, rows: items.map((item, k) => ({ item, verdict: verdicts[k] })) });
  const partial = assemble(CASES.slice(0, 3), [d(WHOLE, CASES.slice(0, 3), ['pass', 'fail', 'pass']), d(FINAL, [CASES[0]], ['pass'])]);
  assert.deepEqual(partial.pass?.items, [CASES[0]]); assert.ok(partial.cases[2].pending?.length); assert.equal(partial.cases[2].history.at(-1)?.verdict, 'pass');
  const together = assemble(CASES.slice(0, 3), [d(WHOLE, CASES.slice(0, 3), ['pass', 'fail', 'pass']), d(FINAL, [CASES[0], CASES[2]], ['pass', 'pass'])]);
  assert.deepEqual(together.totals, { cases: 3, accepted: 2, failed: 1, unsettled: 0, unrun: 0 });
  const unverified = assemble(CASES.slice(0, 3), [d(WHOLE, CASES.slice(0, 3), ['pass', 'fail', 'pass'])]); assert.equal(unverified.pass, null); assert.equal(unverified.cases.filter(c => c.pending?.length).length, 2);
  const none = assemble(CASES.slice(0, 2), [d(WHOLE, CASES.slice(0, 2), ['fail', 'inconc'])]);
  assert.equal(none.pass, null); assert.deepEqual(none.totals, { cases: 2, accepted: 0, failed: 1, unsettled: 1, unrun: 0 });
  assert.deepEqual(none.unsuccessful?.items, CASES.slice(0, 2));
});

test('cases that last failed in different dispatches go into the unsuccessful volume each with the plan it last ran', async (t) => {
  const [REWORK, FINAL2, PLAN3, PLAN4] = ['run_01ffffffffffffffffffffffff', 'run_01gggggggggggggggggggggggg', 'run_01hhhhhhhhhhhhhhhhhhhhhhhh', 'run_01jjjjjjjjjjjjjjjjjjjjjjjj'];
  const plan3 = planRun(PLAN3, [CASES[0], CASES[2]], [CASES[1], CASES[3]]);
  const plan4 = planRun(PLAN4, [CASES[0]], [CASES[1], CASES[2], CASES[3]]);
  const h = await hub(undefined, undefined, {
    [REWORK]: [job('c', REWORK, PLAN3, [CASES[0], CASES[2]], plan3.workbook, ['pass', 'fail'])],
    [FINAL2]: [job('d', FINAL2, PLAN4, [CASES[0]], plan4.workbook, ['pass'])],
  }, { [PLAN3]: plan3, [PLAN4]: plan4 });
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const notesPath = await notes({ ...NOTES, [CASES[2]]: { judged: '合成判断：返工后仍失败', remedy: '合成取舍：继续加轮', evidence: '合成日志：第 3 步断言没有命中', defect_candidate: CANDIDATE } });
  const result = await run(h, notesPath, out, `${WHOLE},${REWORK},${FINAL2}`);
  assert.equal(result.code, 0, result.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.totals, { cases: 4, accepted: 1, failed: 2, unsettled: 0, unrun: 1 });
  assert.deepEqual(summary.unsuccessful_volume.items, [{ autoid: CASES[1], plan_run: PLAN1, run: WHOLE }, { autoid: CASES[2], plan_run: PLAN3, run: REWORK }]);
  const recipe = (inputs: ReturnType<typeof planRun>, plan: string, autoid: string) => satisfiedRecipes({ run: inputs.record, result: inputs.result, submission: inputs.submission, contract, profile, inventory }).find((r) => r.fields.autoid === autoid && r.plan_run === plan)!;
  assert.deepEqual(await readFile(join(out, 'unsuccessful_cases.xlsx')), Buffer.from(generateWorkbookSet([recipe(plan1, PLAN1, CASES[1]), recipe(plan3, PLAN3, CASES[2])], { merged: true })));
  assert.deepEqual(await readFile(join(out, 'case.xlsx')), Buffer.from(plan4.workbook));
  assert.ok((await readFile(join(out, 'delivery_report.md'), 'utf8')).includes('- unsuccessful_cases.xlsx：没有通过的用例（没有通过 2 条）。另外 1 条没有放进 Excel（没有执行 1 条）。'), await readFile(join(out, 'delivery_report.md'), 'utf8'));
});

test('a merged workbook names every plan run and refuses cases of another contract; the default stays one plan run', () => {
  const [a, b] = [planRun(PLAN1, [CASES[0]], []), planRun(PLAN2, [CASES[1]], [])].map((p) => satisfiedRecipes({ run: p.record, result: p.result, submission: p.submission, contract, profile, inventory })[0]);
  assert.throws(() => generateWorkbookSet([a, b]), /共用同一执行器规则、配置、脚本编写运行/);
  assert.ok(generateWorkbookSet([a, b], { merged: true }).length > 0);
  assert.deepEqual(generateWorkbookSet([a]), generateWorkbookSet([a], { merged: true }));
  const other = { ...b, profile: { ...b.profile, device_count: b.profile.device_count + 1 } };
  assert.throws(() => generateWorkbookSet([a, other], { merged: true }), /共用同一执行器规则、配置/);
});

test('later verification updates whole-volume eligibility and preserves other reported passes as pending', async (t) => {
  const [AFTER, PLAN5] = ['run_01kkkkkkkkkkkkkkkkkkkkkkkk', 'run_01mmmmmmmmmmmmmmmmmmmmmmmm'];
  const plan5 = planRun(PLAN5, [CASES[1]], [CASES[0], CASES[2], CASES[3]]);
  const h = await hub(undefined, undefined, { [AFTER]: [job('e', AFTER, PLAN5, [CASES[1]], plan5.workbook, ['fail'])] }, { [PLAN5]: plan5 });
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL},${AFTER}`);
  assert.equal(result.code, 0, result.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.pass_volume.run, FINAL);
  assert.deepEqual(summary.unsuccessful_volume.items, [{ autoid: CASES[1], plan_run: PLAN5, run: AFTER }]);

  const PLAN6 = 'run_01nnnnnnnnnnnnnnnnnnnnnnnn';
  const plan6 = planRun(PLAN6, [CASES[0], CASES[1]], [CASES[2], CASES[3]]);
  const dispatches = [WHOLE, FINAL].map((r, k) => ({ run: r, job: String(k).repeat(64), plan_run: [PLAN1, PLAN2][k], sha256: '0'.repeat(64), items: k ? [CASES[0], CASES[2]] : CASES.slice(0, 3), rows: (k ? [CASES[0], CASES[2]] : CASES.slice(0, 3)).map((item, i) => ({ item, verdict: k || i !== 1 ? 'pass' : 'fail' })) }));
  const rerun = { run: 'run_01pppppppppppppppppppppppp', job: '7'.repeat(64), plan_run: PLAN6, sha256: sha256(plan6.workbook), items: [CASES[0], CASES[1]], rows: [{ item: CASES[0], verdict: 'fail' }, { item: CASES[1], verdict: 'fail' }] };
  const failedAgain = assemble(CASES, [...dispatches, rerun]); assert.equal(failedAgain.pass, null); assert.equal(failedAgain.cases[0].status, 'failed'); assert.ok(failedAgain.cases[2].pending?.length);
  const retry = { ...rerun, run: 'run_01qqqqqqqqqqqqqqqqqqqqqqqq', items: [CASES[0], CASES[2], CASES[1]], rows: [{ item: CASES[0], verdict: 'pass' }, { item: CASES[2], verdict: 'pass' }, { item: CASES[1], verdict: 'fail' }] };
  const settled = assemble(CASES, [...dispatches, retry]);
  assert.equal(settled.pass?.run, FINAL);
  assert.deepEqual(settled.unsuccessful?.items, [CASES[1]]);
  assert.equal(settled.unsuccessful?.sources[CASES[1]].run, retry.run);
  const extra = { ...retry, run: 'run_01rrrrrrrrrrrrrrrrrrrrrrrr', items: [CASES[1]], rows: [{ item: CASES[1], verdict: 'pass' }] };
  const last = assemble(CASES, [...dispatches, retry, extra]); assert.equal(last.pass?.run, extra.run); assert.deepEqual(last.cases.filter(c => c.pending?.length).map(c => c.autoid), [CASES[0], CASES[2]]);
});

test('the verification runs the model left out are found in the Hub lineage, and the reply holds only counts and paths', async (t) => {
  const h = await hub();
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, FINAL);
  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.deepEqual(printed.runs, [WHOLE, FINAL]);
  assert.deepEqual(printed.added_runs, [WHOLE]);
  const replyLines = printed.reply.split('\n');
  assert.deepEqual(replyLines, ['测试脑图共 4 条测试用例：通过 2 条，没有通过 1 条，没有执行 1 条。', `自动化用例 Excel：${join(out,'case.xlsx')}`, '2 条在同一次测试执行里全部通过。', '', '没有通过的 1 条：', '- 990000000000000102 合成用例 102：设备的表现和预期不一致。', '', '这些原因没有经过人工确认。', '', '没有执行的 1 条：', '- 990000000000000104 合成意图 4：缺少编写自动化用例所需的资料。', '', `没有通过的用例的 Excel：${join(out,'unsuccessful_cases.xlsx')}`, `交付报告：${join(out,'delivery_report.md')}`]);
  assert.deepEqual([printed.hints, printed.message], [[], PLAIN_MESSAGE]);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.added_runs, [WHOLE]);
});

test('a verification run whose job ended before anything went to the bed is no run of the cases, and the lineage skips it', async (t) => {
  const STUCK = 'run_01ssssssssssssssssssssssss';
  const notSent = { job: 'c'.repeat(64), verification_run: STUCK, plan_run: PLAN2, items: [CASES[0], CASES[2]], sha256: sha256(plan2.workbook), ended: 'done', outcome: 'not_dispatched', frozen: false, result: null, device_return: null, rows: null };
  const h = await hub(undefined, undefined, { [STUCK]: [notSent] }, {}, [WHOLE, STUCK, FINAL]);
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, FINAL);
  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.deepEqual(printed.runs, [WHOLE, FINAL]);
  assert.deepEqual(printed.added_runs, [WHOLE]);
});

test("a case not delivered that went to the bed is explained with the device's own words, checked verbatim", async (t) => {
  const h = await hub(); t.after(() => h.close());
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const missing = await run(h, await notes({ ...NOTES, [CASES[1]]: { judged: '合成判断', remedy: '合成修法' } }), join(dir, 'a'));
  assert.equal(missing.code, 0, missing.stderr);
  const missingSummary = JSON.parse(await readFile(join(dir,'a','delivery.json'),'utf8'));
  assert.deepEqual([missingSummary.cases[0].status, missingSummary.cases[1].status], ['accepted', 'failed']);
  // Decision 218: words the device did not print are kept as what the model put forward, and the delivery is made all the same.
  const invented = await run(h, await notes({ ...NOTES, [CASES[1]]: { ...NOTES[CASES[1]], evidence: '设备说一切正常' } }), join(dir, 'b'));
  assert.equal(invented.code, 0, invented.stderr);
  const inventedSummary = JSON.parse(await readFile(join(dir,'b','delivery.json'),'utf8'));
  assert.equal(inventedSummary.cases[1].closing, undefined, 'a finding on the device alone ends no case');
  assert.deepEqual([inventedSummary.cases[1].model_claims.evidence, inventedSummary.cases[1].evidence_unverified], ['设备说一切正常', true]);
  const out = join(dir, 'c');
  const ok = await run(h, await notes(NOTES), out);
  assert.equal(ok.code, 0, ok.stderr);
  const [, checked] = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases;
  assert.deepEqual([checked.model_claims.evidence, checked.evidence_unverified], ['第 3 步断言没有命中', undefined]);
});

test('a rework whose plan run names the previous verification run as predecessor is still found, up to the booking and back down', async (t) => {
  const h = await hub(undefined, undefined, {}, {}, undefined, true);
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, FINAL);
  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.deepEqual(printed.runs, [WHOLE, FINAL]);
  assert.deepEqual(printed.added_runs, [WHOLE]);
});

test('recorded distinct failed versions have bounded conclusions and invalid defect evidence stays case-local', async (t) => {
  const [R2, R3, AGAIN, PLAN7, PLAN8] = ['run_01ssssssssssssssssssssssss', 'run_01tttttttttttttttttttttttt', 'run_01vvvvvvvvvvvvvvvvvvvvvvvv', 'run_01wwwwwwwwwwwwwwwwwwwwwwww', 'run_01xxxxxxxxxxxxxxxxxxxxxxxx'];
  const judgedOnly = { ...NOTES, [CASES[1]]: { judged: '合成判断：环境缺前置', remedy: '合成取舍：本轮不返工', evidence: '第 3 步断言没有命中' } };
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const once = await hub(); t.after(once.close);
  const early = await run(once, await notes(judgedOnly), join(dir, 'a'));
  assert.equal(early.code, 0, early.stderr);
  const earlySummary=JSON.parse(await readFile(join(dir,'a','delivery.json'),'utf8'));
  assert.equal(earlySummary.cases[1].closing,undefined);
  assert.ok(earlySummary.cases[1].pending.some((fact:string)=>fact.includes('执行过 1 版自动化用例')));
  assert.equal(earlySummary.cases[1].dispatches[0].verdict,'fail');
  const unquoted = await run(once, await notes({ ...NOTES, [CASES[1]]: { ...NOTES[CASES[1]], defect_candidate: { ...CANDIDATE, expected: '作者没写过的期望', actual: '设备说一切正常' } } }), join(dir, 'b'));
  // A candidate closes no case, whatever its quotations: the runs do, and the state of the compile says so (functions/device-defect.ts).
  assert.equal(unquoted.code, 0,unquoted.stderr);
  assert.deepEqual(JSON.parse(unquoted.stdout).hints, []);
  const unquotedSummary=JSON.parse(await readFile(join(dir,'b','delivery.json'),'utf8'));
  assert.equal(unquotedSummary.cases[1].closing,undefined);
  assert.deepEqual(unquotedSummary.cases[1].pending,earlySummary.cases[1].pending);
  assert.match((await run(once, await notes({ ...NOTES, [CASES[1]]: { ...NOTES[CASES[1]], defect_candidate: { repro: '合成复现' } } }), join(dir, 'c'))).stderr, /判断设备的问题时，请只写复现步骤、(?:原始用例期望|测试用例预期结果)原句和设备输出三项/);

  const rerun = await hub(undefined, undefined, { [AGAIN]: [job('g', AGAIN, PLAN1, CASES.slice(0, 3), plan1.workbook, ['pass', 'fail', 'pass'])] }, {}, [WHOLE, AGAIN, FINAL]); t.after(rerun.close);
  assert.equal((await run(rerun, await notes(judgedOnly), join(dir, 'd'), `${WHOLE},${AGAIN},${FINAL}`)).code,0);
  assert.ok(JSON.parse(await readFile(join(dir,'d','delivery.json'),'utf8')).cases[1].pending.some((fact:string)=>fact.includes('执行过 1 版自动化用例')));

  // One run on the device and two rounds that an audit ended use up the rounds of a case, by the state of the compile that left it out.
  await writeFile(join(dir, 'pipeline.json'), JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: 'plan-run', open: PLAIN_OPEN, cases: [{ k: '01', autoid: CASES[1], plan: { index: '01', item: 'doc:01' }, stage: 'excluded', audit_rounds: 2 }] }));
  const sentBack = await run(once, await notes(judgedOnly), join(dir, 'left'), undefined, undefined, ['--state', join(dir, 'pipeline.json')]);
  assert.equal(sentBack.code, 0, sentBack.stderr);
  const [, used] = JSON.parse(await readFile(join(dir, 'left', 'delivery.json'), 'utf8')).cases;
  assert.deepEqual([used.closing, used.rounds, used.audit_rounds, used.pending], ['authoring_failure', 1, 2, undefined]);
  // So do three rounds on the device, of which one had the plan of the one before.
  await writeFile(join(dir, 'pipeline.json'), JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: 'plan-run', open: PLAIN_OPEN, cases: [{ k: '01', autoid: CASES[1], plan: { index: '01', item: 'doc:01' }, stage: 'excluded', device_rounds: 3 }] }));
  assert.equal((await run(rerun, await notes(judgedOnly), join(dir, 'ran-again'), `${WHOLE},${AGAIN},${FINAL}`, undefined, ['--state', join(dir, 'pipeline.json')])).code, 0);
  const [, again] = JSON.parse(await readFile(join(dir, 'ran-again', 'delivery.json'), 'utf8')).cases;
  assert.deepEqual([again.closing, again.rounds, again.pending], ['authoring_failure', 1, undefined]);

  const plan7 = planRun(PLAN7, CASES.slice(0, 3), [CASES[3]], '2'), plan8 = planRun(PLAN8, CASES.slice(0, 3), [CASES[3]], '3');
  const three = await hub(undefined, undefined, { [R2]: [job('h', R2, PLAN7, CASES.slice(0, 3), plan7.workbook, ['pass', 'fail', 'pass'])], [R3]: [job('k', R3, PLAN8, CASES.slice(0, 3), plan8.workbook, ['pass', 'fail', 'pass'])] }, { [PLAN7]: plan7, [PLAN8]: plan8 }, [WHOLE, R2, R3, FINAL]); t.after(three.close);
  const out = join(dir, 'e');
  const closed = await run(three, await notes(judgedOnly), out, FINAL);
  assert.equal(closed.code, 0, closed.stderr);
  assert.deepEqual(JSON.parse(closed.stdout).added_runs, [WHOLE, R2, R3]);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual({ closing: summary.cases[1].closing, label: summary.cases[1].closing_label, rounds: summary.cases[1].rounds }, { closing: 'authoring_failure', label: '模型未找到解决方案', rounds: 3 });
  assert.deepEqual(summary.closings, { authoring_failure: 1, device_defect: 0, missing_fact: 1, author_conflict: 0, unsupported: 0, ruled_defect: 0 });
  assert.ok(JSON.parse(closed.stdout).reply.includes('- 990000000000000102 合成用例 102：原因还没有查明。\n'));
  const candidateOut = join(dir, 'f');
  assert.equal((await run(once, await notes(NOTES), candidateOut)).code, 0);
  const [, held] = JSON.parse(await readFile(join(candidateOut, 'delivery.json'), 'utf8')).cases;
  assert.deepEqual([held.closing, held.model_claims.defect_candidate, held.root_cause], [undefined, CANDIDATE, '设备的表现和预期不一致。']);
});

test('a pass whose check was given the reply of another host command is not delivered', async (t) => {
  const at = '2026-12-16 12:00:00 ', misread = Buffer.from([`${at}host1 executes command: ls /tmp/first`, `${at}host1 executes command: cat /tmp/second`, `${at}#### Success Num 1: successed to find A in : `, `${at}ls /tmp/first`, `${at}A`].join('\n'));
  const verdicts = ['pass', 'fail', 'pass'], logOf = (k: number) => (k === 2 ? misread : log);
  const h = await hub(undefined, undefined, { [WHOLE]: [{ ...job('a', WHOLE, PLAN1, CASES.slice(0, 3), plan1.workbook, verdicts), rows: CASES.slice(0, 3).map((item, k) => ({ item, verdict: verdicts[k], evidence: { log: `src:${sha256(logOf(k))}` } })) }] }, {}, [WHOLE], false, [misread]); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), done = await run(h, await notes(NOTES), out, WHOLE);
  assert.equal(done.code, 0, done.stderr);
  const made = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.notEqual(made.cases[2].status, 'accepted');
  assert.equal(made.cases[2].dispatches.at(-1).verdict, 'inconc');
});

test('a pass whose device words carry an execution-failure line its assertions do not read is no verdict', async (t) => {
  const doc = structuredClone(CONTRACT_DOC) as Record<string, unknown>;
  doc.exec_failure_markers = { source: 'reference-engine/domain_grammar.json', sha256: 'a'.repeat(64), lines: ['Failed to run the synthetic command'] };
  const marked = Buffer.from(JSON.stringify(signTypedRuntime(doc)));
  const [WHOLE2, FINAL3, PLAN7, PLAN8] = ['run_01yyyyyyyyyyyyyyyyyyyyyyyy', 'run_01zzzzzzzzzzzzzzzzzzzzzzza', 'run_01zzzzzzzzzzzzzzzzzzzzzzzb', 'run_01zzzzzzzzzzzzzzzzzzzzzzzc'];
  const plan7 = planRun(PLAN7, CASES.slice(0, 3), [CASES[3]], undefined, marked), plan8 = planRun(PLAN8, [CASES[0], CASES[2]], [CASES[1], CASES[3]], undefined, marked);
  const clean = Buffer.from('seat# configure widget\nseat#\n'), refused = Buffer.from('seat# configure widget\nFailed to run the synthetic command\nseat#\n');
  const read = Buffer.from('seat# configure widget\n健康检查间隔设置成功 Failed to run the synthetic command\nseat#\n');
  const rows = (items: string[], verdicts: string[], logs: Uint8Array[]) => items.map((item, k) => ({ item, verdict: verdicts[k], evidence: { log: `src:${sha256(verdicts[k] === 'pass' ? logs[k] : log)}` } }));
  const jobOf = (id: string, run: string, plan: string, items: string[], workbook: Uint8Array, r: unknown[]) => ({ ...job(id, run, plan, items, workbook, items.map(() => 'pass')), rows: r });
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const notesPath = await notes({ [CASES[1]]: NOTES[CASES[1]], [CASES[3]]: NOTES[CASES[3]] });
  const refusedFinal = await hub(undefined, undefined, {
    [WHOLE2]: [jobOf('m', WHOLE2, PLAN7, CASES.slice(0, 3), plan7.workbook, rows(CASES.slice(0, 3), ['pass', 'fail', 'pass'], [clean, refused, clean]))],
    [FINAL3]: [jobOf('n', FINAL3, PLAN8, [CASES[0], CASES[2]], plan8.workbook, rows([CASES[0], CASES[2]], ['pass', 'pass'], [clean, refused]))],
  }, { [PLAN7]: plan7, [PLAN8]: plan8 }, [WHOLE2, FINAL3], false, [marked, clean, refused, read]); t.after(refusedFinal.close);
  const refusedRun = await run(refusedFinal, notesPath, join(dir, 'a'), `${WHOLE2},${FINAL3}`);
  assert.equal(refusedRun.code, 0, refusedRun.stderr);
  const pendingSummary = JSON.parse(await readFile(join(dir, 'a', 'delivery.json'), 'utf8')); assert.equal(pendingSummary.pass_volume, null); assert.equal(pendingSummary.cases[2].dispatches.at(-1).verdict, 'inconc'); assert.ok(pendingSummary.cases[2].pending.length);
  assert.match(await readFile(join(dir, 'a', 'delivery_report.md'), 'utf8'), /\| 设备输出里有执行失败的提示，自动化用例没有检查到。 \|/);
  const earlier = await hub(undefined, undefined, {
    [WHOLE2]: [jobOf('m', WHOLE2, PLAN7, CASES.slice(0, 3), plan7.workbook, rows(CASES.slice(0, 3), ['pass', 'fail', 'pass'], [clean, clean, refused]))],
    [FINAL3]: [jobOf('n', FINAL3, PLAN8, [CASES[0], CASES[2]], plan8.workbook, rows([CASES[0], CASES[2]], ['pass', 'pass'], [read, clean]))],
  }, { [PLAN7]: plan7, [PLAN8]: plan8 }, [WHOLE2, FINAL3], false, [marked, clean, refused, read]); t.after(earlier.close);
  const out = join(dir, 'b');
  const passed = await run(earlier, notesPath, out, `${WHOLE2},${FINAL3}`);
  assert.equal(passed.code, 0, passed.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.cases.map((c: { status: string }) => c.status), ['accepted', 'failed', 'accepted', 'unrun']);
  assert.deepEqual(summary.pass_audit, { markers: 1, read: 4, downgraded: [{ run: WHOLE2, item: CASES[2], where: '运行日志', line: 'Failed to run the synthetic command' }], wordless: 0 });
  assert.deepEqual(summary.cases[2].dispatches.map((d: { verdict: string }) => d.verdict), ['inconc', 'pass']);
});

test('an audited device pass remains unknown after three recorded distinct versions', async (t) => {
  const doc = structuredClone(CONTRACT_DOC) as Record<string, unknown>;
  doc.exec_failure_markers = { source: 'reference-engine/domain_grammar.json', sha256: 'a'.repeat(64), lines: ['Failed to run the synthetic command'] };
  const marked = Buffer.from(JSON.stringify(signTypedRuntime(doc)));
  const [D1, D2, D3, LAST, P1, P2, P3, P4] = ['run_01fffffffffffffffffffffff1', 'run_01fffffffffffffffffffffff2', 'run_01fffffffffffffffffffffff3', 'run_01fffffffffffffffffffffff4', 'run_01fffffffffffffffffffffff5', 'run_01fffffffffffffffffffffff6', 'run_01fffffffffffffffffffffff7', 'run_01fffffffffffffffffffffff8'];
  const whole = CASES.slice(0, 3), rest = [CASES[0], CASES[1]];
  const p1 = planRun(P1, whole, [CASES[3]], undefined, marked), p2 = planRun(P2, whole, [CASES[3]], '2', marked), p3 = planRun(P3, whole, [CASES[3]], '3', marked), p4 = planRun(P4, rest, [CASES[2], CASES[3]], '3', marked);
  const clean = Buffer.from('seat# configure widget\nseat#\n'), refused = Buffer.from('seat# configure widget\nFailed to run the synthetic command\nseat#\n');
  const rows = (items: string[], verdicts: string[], logs: Uint8Array[]) => items.map((item, k) => ({ item, verdict: verdicts[k], evidence: { log: `src:${sha256(verdicts[k] === 'pass' ? logs[k] : log)}` } }));
  const jobOf = (id: string, run: string, plan: string, items: string[], workbook: Uint8Array, r: unknown[]) => ({ ...job(id, run, plan, items, workbook, items.map(() => 'pass')), rows: r });
  const all = ['pass', 'pass', 'pass'], dropped = [clean, clean, refused];
  const last = [jobOf('s', LAST, P4, rest, p4.workbook, rows(rest, ['pass', 'pass'], [clean, clean]))];
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const note = { [CASES[2]]: { judged: '合成判断：删除后的重复删除报执行失败', remedy: '合成取舍：不再返工', evidence: 'Failed to run the synthetic command' }, [CASES[3]]: NOTES[CASES[3]] };

  const once = await hub(undefined, undefined, { [D1]: [jobOf('p', D1, P1, whole, p1.workbook, rows(whole, all, dropped))], [LAST]: last }, { [P1]: p1, [P4]: p4 }, [D1, LAST], false, [marked, clean, refused]); t.after(once.close);
  const early = await run(once, await notes(note), join(dir, 'a'), `${D1},${LAST}`);
  assert.equal(early.code, 0,early.stderr);
  const earlySummary=JSON.parse(await readFile(join(dir,'a','delivery.json'),'utf8'));
  assert.equal(earlySummary.cases[2].closing,undefined);
  assert.ok(earlySummary.cases[2].pending.some((fact:string)=>fact.includes('自动化用例没有检查到')));
  assert.equal(earlySummary.cases[2].dispatches[0].reported_verdict,'pass');
  assert.ok(JSON.parse(early.stdout).reply.includes('合成用例 103：设备输出里有执行失败的提示，自动化用例没有检查到。\n'));

  const failedFirst = rows(whole, ['pass', 'pass', 'fail'], dropped);
  const three = await hub(undefined, undefined, { [D1]: [jobOf('p', D1, P1, whole, p1.workbook, failedFirst)], [D2]: [jobOf('q', D2, P2, whole, p2.workbook, rows(whole, all, dropped))], [D3]: [jobOf('r', D3, P3, whole, p3.workbook, rows(whole, all, dropped))], [LAST]: last }, { [P1]: p1, [P2]: p2, [P3]: p3, [P4]: p4 }, [D1, D2, D3, LAST], false, [marked, clean, refused]); t.after(three.close);
  const out = join(dir, 'b');
  const closed = await run(three, await notes(note), out, LAST);
  assert.equal(closed.code, 0, closed.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.cases.map((c: { status: string }) => c.status), ['accepted', 'accepted', 'unsettled', 'unrun']);
  assert.deepEqual({ closing: summary.cases[2].closing, rounds: summary.cases[2].rounds, verdicts: summary.cases[2].dispatches.map((d: { verdict: string }) => d.verdict) }, { closing: 'authoring_failure', rounds: 3, verdicts: ['fail', 'inconc', 'inconc'] });
  assert.ok(JSON.parse(closed.stdout).reply.includes('合成用例 103：设备输出里有执行失败的提示，自动化用例没有检查到。\n'));
  assert.equal(summary.cases[2].dispatches[2].audit.line.includes('Failed to run the synthetic command'), true, 'the line stands in delivery.json');
});

test('a case never dispatched closes only on a fact the Hub recorded missing for its own plan; a written claim sends it back to authoring', async (t) => {
  const h = await hub(); t.after(h.close); const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  const closed = await run(h, await notes(NOTES), out);
  assert.equal(closed.code, 0, closed.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.cases[3].status, 'unrun');
  assert.equal(summary.cases[3].closing, 'missing_fact');
  assert.deepEqual(summary.cases[3].missing, { kind: 'data_gap', plan_run: GAP, requirement: 'contract_methods', missing: GAP_WORDS, attributions:['data_gap'], gaps:[{missing:GAP_WORDS,reason:'missing_input',exit:{action:'request',audience:{user:'usr_synthetic'},due:'2026-11-09T00:00:00.000Z',request_kind:'clarification'}}], exit:{action:'request',audience:{user:'usr_synthetic'},due:'2026-11-09T00:00:00.000Z',request_kind:'clarification'} });
  assert.deepEqual(summary.closings, { authoring_failure: 0, device_defect: 0, missing_fact: 1, author_conflict: 0, unsupported: 0, ruled_defect: 0 });
  assert.ok((await readFile(join(out, 'delivery_report.md'), 'utf8')).includes('| 合成意图 4 | 缺少编写自动化用例所需的资料。 |'));
  const shadowed = await hub(undefined, undefined, {}, {}, undefined, false, [], 'shadowed'); t.after(shadowed.close);
  const shadowedOut = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  assert.equal((await run(shadowed, await notes(NOTES), shadowedOut)).code, 0);
  assert.equal(JSON.parse(await readFile(join(shadowedOut, 'delivery.json'), 'utf8')).cases[3].missing.plan_run, GAP);
  for (const gap of ['workbook', 'unsubmitted', 'none', 'skipped', 'skipped-spent'] as const) {
    const g = await hub(undefined, undefined, {}, {}, undefined, false, [], gap); t.after(g.close);
    const refusedOut = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
    const refused = await run(g, await notes(NOTES), refusedOut);
    assert.equal(refused.code, 65, refused.stderr);
    assert.equal(JSON.parse(refused.stdout).hints[0].autoid, CASES[3]);
    const caseRow = JSON.parse(await readFile(join(refusedOut, 'delivery.json'), 'utf8')).cases[3];
    assert.equal(caseRow.closing, undefined, gap); assert.ok(caseRow.pending.length, gap);
  }
});

test('a plan audited again without a change is not another authored round; a changed plan is', () => {
  const inputs = (p: ReturnType<typeof planRun>) => ({ run: p.record, result: p.result, submission: p.submission, originals: {} }) as unknown as Parameters<typeof planDigest>[0];
  const first = planRun(PLAN1, CASES.slice(0, 3), [CASES[3]]), audited = structuredClone(first);
  ((audited.submission.items[1].slots.plan[0] as unknown as { data: Record<string, unknown> }).data).fidelity = { brief_sha256: 'a'.repeat(64), steps: [], disclosure: '合成：重新审计' };
  assert.equal(planDigest(inputs(audited), CASES[1]), planDigest(inputs(first), CASES[1]));
  assert.equal(planDigest(inputs(first), 'not-authored'),null,'a missing authored plan cannot become another counted round from its run ID');
  assert.notEqual(planDigest(inputs(planRun(PLAN1, CASES.slice(0, 3), [CASES[3]], '2')), CASES[1]), planDigest(inputs(first), CASES[1]));
});

test('a plan repair budget records bounded unverified observations without inventing device failure', async (t) => {
  const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'exhausted'); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  const done = await run(h, await notes(NOTES), out);
  assert.equal(done.code, 0, done.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual([summary.cases[3].status, summary.cases[3].closing, summary.cases[3].missing.kind, summary.cases[3].missing.plan_run], ['unrun', 'authoring_failure', 'repair_exhausted', GAP]);
  assert.equal(summary.cases[3].missing.missing, SPENT_WORDS);
  assert.ok((await readFile(join(out, 'delivery_report.md'), 'utf8')).includes('| 合成意图 4 | 没有写出能通过检查的自动化用例。 |'));
});

test('an invalid notes file is identified without echoing its content before any Hub read', async (t) => {
  const h = await hub(); t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-notes-')), broken = join(dir, 'notes.json');
  await writeFile(broken, '{"cases":{"990000000000000102":{"judged":"合成判断：设备回 "拒绝"","remedy":"合成修法"}}}');
  const refused = await run(h, broken, join(dir, 'out'));
  assert.equal(refused.code, 65);
  assert.match(refused.stderr, /参数无效：说明文件 notes\.json 不是合法的 JSON/);
  assert.match(refused.stderr, /位置：说明文件 notes\.json/);
  assert.doesNotMatch(refused.stderr, /设备回|附近原文/);
  assert.doesNotMatch(refused.stderr, /重新导出该运行对应输入的原始字节/);
});

const CONFLICT = { author: '合成步骤', manual: '特殊字符仅支持“._-”', reference: ENTRY };
const fenced = (text: string) => ['```', text, '```'].join('\n');
test("an author's step against the manual closes a failed case at its first round and a case left unwritten without a device, checking both quotes against the locked root", async (t) => {
  const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'none'); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  const written = await run(h, await notes({
    [CASES[1]]: { judged: '合成判断：设备拒绝了作者给的名字', remedy: '合成取舍：等作者或用户裁定', evidence: '第 3 步断言没有命中', author_conflict: CONFLICT },
    [CASES[3]]: { judged: '合成判断：重组时问过用户，选了先不编', remedy: '合成取舍：等作者裁定', author_conflict: { ...CONFLICT, author: '合成动作' } },
  }), out);
  assert.equal(written.code, 0, written.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.cases.map((c: { status: string; closing?: string }) => [c.status, c.closing ?? null]), [['accepted', null], ['failed', 'author_conflict'], ['accepted', null], ['unrun', 'author_conflict']]);
  assert.deepEqual([summary.cases[1].closing_label, summary.cases[1].rounds, summary.cases[1].conflict], ['用例和手册或规格书不一致，放弃', 1, CONFLICT]);
  assert.deepEqual([summary.cases[3].rounds ?? null, summary.cases[3].conflict], [null, { ...CONFLICT, author: '合成动作' }]);
  assert.deepEqual(summary.closings, { authoring_failure: 0, device_defect: 0, missing_fact: 0, author_conflict: 2, unsupported: 0, ruled_defect: 0 });
  const report = await readFile(join(out, 'delivery_report.md'), 'utf8');
  assert.ok(report.includes('| 990000000000000102 | 合成用例 102 | 测试用例的要求和手册不一致。 |\n| 990000000000000104 | 合成意图 4 | 测试用例的要求和手册不一致。 |\n\n这些原因没有经过人工确认。'), report);
  // The owner's decision of 2026-12-25: the report of a case that is given up for a conflict has both sentences.
  assert.ok(report.includes('\n\n两边的原句：\n\n- 990000000000000102\n  - 测试用例：合成步骤\n  - 手册“guide / names”一节：特殊字符仅支持“._-”\n- 990000000000000104\n  - 测试用例：合成动作\n  - 手册“guide / names”一节：特殊字符仅支持“._-”\n') && !report.includes('裁定'), report);
});

test('a line of a specification that the recomposition run is bound to closes a case as an entry of the manual does, with its place; one of a file it is not bound to does not', async (t) => {
  const text = Buffer.from('# 合成规格\n\n## 功能描述\n\n名字里有空格时只计数，\n不报错。\n'), reference = 'src:' + sha256(text), other = Buffer.from('名字里有空格时只计数'), conflict = { author: '合成步骤', manual: '名字里有空格时只计数，\n不报错。', reference };
  const h = await hub(undefined, undefined, {}, {}, undefined, false, [text, other], 'recorded', 'served', { ...recomposed, sources: [{ slot: 'subject', reference: 'src:' + sha256(other) }, { slot: 'evidence', reference, external: 'manual:file:spec/合成规格.md' }] }); t.after(h.close);
  const settled = async (claim: typeof conflict) => {
    const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), written = await run(h, await notes({ ...NOTES, [CASES[1]]: { judged: '合成判断', remedy: '合成取舍', evidence: '第 3 步断言没有命中', author_conflict: claim } }), out);
    assert.equal(written.code, 0, written.stderr);
    return { found: JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[1] };
  };
  const { found } = await settled(conflict);
  assert.deepEqual([found.closing, found.conflict, found.root_cause], ['author_conflict', { ...conflict, specification: { document: '合成规格.md', line: 5, heading: '功能描述' } }, '测试用例的要求和规格书不一致。']);
  const unbound = await settled({ ...conflict, manual: '名字里有空格时只计数', reference: 'src:' + sha256(other) });
  assert.deepEqual([unbound.found.closing, unbound.found.pending?.length > 0], [undefined, true]);
  // The Hub does not hand the file out any more: its quotes stay unchecked, and the delivery is made.
  const gone = await hub(undefined, undefined, {}, {}, undefined, false, [text], 'recorded', 'served', { ...recomposed, sources: [{ slot: 'evidence', reference }] }, { sha: sha256(text), mode: 'absent' }); t.after(gone.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), written = await run(gone, await notes({ ...NOTES, [CASES[1]]: { judged: '合成判断', remedy: '合成取舍', evidence: '第 3 步断言没有命中', author_conflict: conflict } }), out);
  assert.equal(written.code, 0, written.stderr);
  const unread = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[1];
  assert.equal(unread.closing, undefined); assert.match(unread.pending.join('；'), /尚未取得可用于逐字检查的规格书/);
});

test('invalid conflict quotes or unavailable citations remain case-local while wrong root and digest reject the batch', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  const note = (conflict: unknown) => notes({ ...NOTES, [CASES[1]]: { judged: '合成判断', remedy: '合成取舍', evidence: '第 3 步断言没有命中', author_conflict: conflict } });
  const served = await hub(); t.after(served.close);
  const refusals: Array<[string, unknown, RegExp]> = [
    ['manual', { ...CONFLICT, manual: '特殊字符仅支持“._-:”' }, /用例 990000000000000102 拟判测试用例的问题，但手册引文不是所选手册的原话，该冲突声明未通过逐字检查/],
    ['author', { ...CONFLICT, author: '作者没写过这一句' }, /用例 990000000000000102 拟判测试用例的问题，但测试用例引文不是标题、步骤或预期结果的原句，该冲突声明未通过逐字检查/],
    ['entry', { ...CONFLICT, reference: `tree:${ROOT}/manual/guide/gone@${'3'.repeat(64)}` }, /所选手册不属于脚本编写时使用的手册和命令树，请使用同一构建的手册和命令树/],
    ['root', { ...CONFLICT, reference: `tree:${'d'.repeat(64)}/manual/guide/names@${'1'.repeat(64)}` }, /所选手册不属于脚本编写时使用的手册和命令树/],
  ];
  for (const [name, conflict, expected] of refusals) {
    // Decision 218: a conflict the model claimed with quotations that are not word for word, or with a manual that is not the one of the
    // compile, no longer holds the delivery back: the case is not closed by it and the report shows the claim as not verified.
    const out = join(dir, name), refused = await run(served, await note(conflict), out);
    assert.equal(refused.code, 0, refused.stderr);
    assert.deepEqual(JSON.parse(refused.stdout).hints, []);
    const caseRow = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[1];
    assert.equal(caseRow.closing, undefined, name); assert.match(caseRow.pending.join('；'), expected, name);
  }
  const broken: Array<['absent' | 'tampered' | 'other-root', RegExp]> = [
    ['absent', /Hub 无法读取脚本编写时使用的手册和命令树，测试用例与手册冲突的判断尚未检查/],
    ['tampered', /手册和命令树与保存的原件不一致，测试用例与手册冲突的判断尚未检查/],
    ['other-root', /手册和命令树与脚本编写时使用的构建不一致，测试用例与手册冲突的判断尚未检查/],
  ];
  for (const [mode, expected] of broken) {
    const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'recorded', mode); t.after(h.close);
    const out = join(dir, mode), refused = await run(h, await note(CONFLICT), out);
    if (mode === 'absent') {
      assert.equal(refused.code, 0, refused.stderr);
    assert.deepEqual(JSON.parse(refused.stdout).hints, []); const row = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[1]; assert.equal(row.closing, undefined); assert.match(row.pending.join('；'), expected);
    } else {
      assert.equal(refused.code, 69, mode); assert.match(refused.stderr, expected, mode); await assert.rejects(readdir(out), `${mode}: nothing was written`);
    }
  }
  const unread = await hub(undefined, undefined, {}, {}, undefined, false, [], 'recorded', 'absent'); t.after(unread.close);
  const plain = await run(unread, await notes(NOTES), join(dir, 'plain'));
  assert.equal(plain.code, 0, plain.stderr);
});

test('assemble-delivery retries 503 Retry-After and ECONNREFUSED on reads and stops after 60s without writing', async (t) => {
  const h = await hub(); t.after(h.close);
  let calls = 0;
  let now1 = 0;
  const pauses1: number[] = [];
  const out1 = join(await mkdtemp(join(tmpdir(), 'cc-delivery-retry-')), 'out');
  const recovered = await run(h, await notes(NOTES), out1, `${WHOLE},${FINAL}`, {
    timing: { now: () => now1, pause: async (ms) => { pauses1.push(ms); now1 += ms; } },
    fetch: async (input, init) => {
      calls++;
      if (calls === 1) return new Response('正在重启', { status: 503, headers: { 'retry-after': '5' } });
      if (calls === 2) throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });
      return globalThis.fetch(input, init);
    },
  });
  assert.equal(recovered.code, 0, recovered.stderr);
  assert.deepEqual(pauses1, [5_000, 2_000]);
  assert.deepEqual(JSON.parse(recovered.stdout).totals, { cases: 4, accepted: 2, failed: 1, unsettled: 0, unrun: 1 });

  let now2 = 0;
  const pauses2: number[] = [];
  const out2 = join(await mkdtemp(join(tmpdir(), 'cc-delivery-fail-')), 'out');
  const failed = await run(h, await notes(NOTES), out2, `${WHOLE},${FINAL}`, {
    timing: { now: () => now2, pause: async (ms) => { pauses2.push(ms); now2 += ms; } },
    fetch: async () => { throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }); },
  });
  assert.equal(failed.code, 69);
  assert.deepEqual(pauses2, [2_000, 4_000, 8_000, 8_000, 8_000, 8_000, 8_000, 8_000, 6_000]);
  assert.match(failed.stderr, /^暂时不可用：/);
  assert.match(failed.stderr, /ECONNREFUSED/);
  assert.match(failed.stderr, /已等待 60 秒并尝试 10 次/);
  assert.match(failed.stderr, /请等待 Hub 恢复或确认网络可达后用同一命令重试/);
  await assert.rejects(readdir(out2), 'nothing written when retry budget exhausted');
});

test('a --scope option is refused: the scope of a delivery is the one frozen in the Hub runs', async (t) => {
  const h = await hub();
  t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-scope-refused-'));
  const scopePath = join(dir, 'scope-trial.md');
  await writeFile(scopePath, `范围：${CASES[0]}\n`);
  const out = join(dir, 'out');
  const refused = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL}`, undefined, ['--scope', scopePath]);
  assert.equal(refused.code, 64);
  assert.match(refused.stderr, /^参数无效：参数写法：--hub --runs --notes --out --open 必填，--recompose --name 可选，每个只写一次/);
  await assert.rejects(readdir(out));
});

function withScope(p: ReturnType<typeof planRun>, scope: { words: string; cases: string[]; out_of_scope?: Array<{ autoid: string; title: string }> } | undefined) {
  const copy = structuredClone(p);
  const params: Record<string, unknown> = { ...(copy.record.parameters as Record<string, unknown>) };
  if (Array.isArray(params.exclude) && params.exclude.length === 0) delete params.exclude;
  if (scope) {
    params.scope = { words: scope.words, cases: scope.cases };
    (copy.record as Record<string, unknown>).groups = [{ kind: 'case-compile', scope: { words: scope.words, cases: scope.cases, out_of_scope: scope.out_of_scope ?? [] } }];
  }
  (copy.record as { parameters: Record<string, unknown> }).parameters = params;
  return copy;
}

test('assemble-delivery refuses when runs carry conflicting frozen parameters.scope', async (t) => {
  const scopeA = { words: '本次先编 101 和 102', cases: [CASES[0], CASES[1]] };
  const scopeB = { words: '中途改成只编 101', cases: [CASES[0]] };
  const scopedPlan1 = withScope(planRun(PLAN1, [CASES[0], CASES[1]], []), scopeA);
  const scopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], []), scopeB);
  const h = await hub(
    ['pass'],
    scopedPlan2.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], scopedPlan2.workbook, ['pass'])] },
    { [PLAN1]: scopedPlan1, [PLAN2]: scopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
  );
  t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-scope-conflict-')), 'out');
  const refused = await run(h, await notes({ [CASES[1]]: NOTES[CASES[1]] }), out, `${WHOLE},${FINAL}`);
  assert.equal(refused.code, 65);
  assert.match(refused.stderr, /^参数无效：/);
  assert.match(refused.stderr, /scope/);
  assert.match(refused.stderr, new RegExp(`${PLAN1}|${WHOLE}`));
  assert.match(refused.stderr, new RegExp(`${PLAN2}|${FINAL}`));
  await assert.rejects(readdir(out));
});

test('assemble-delivery uses matching frozen Hub parameters.scope and discloses out-of-scope cases without failing closure', async (t) => {
  const scope = { words: '只做 101 和 102 两条核心场景', cases: [CASES[0], CASES[1]] };
  const scopedPlan1 = withScope(planRun(PLAN1, [CASES[0], CASES[1]], []), scope);
  const scopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], []), { words: '只做 101 和 102 两条核心场景', cases: [CASES[1], CASES[0]] });
  const h = await hub(
    ['pass'],
    scopedPlan2.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], scopedPlan2.workbook, ['pass'])] },
    { [PLAN1]: scopedPlan1, [PLAN2]: scopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
  );
  t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-scoped-delivery-'));
  const out = join(dir, 'out');
  const done = await run(h, await notes({ [CASES[1]]: NOTES[CASES[1]] }), out, `${WHOLE},${FINAL}`);
  assert.equal(done.code, 0, done.stderr);
  const payload = JSON.parse(done.stdout);
  assert.deepEqual(payload.totals, { cases: 2, accepted: 1, failed: 1, unsettled: 0, unrun: 0 });
  assert.equal(payload.in_scope_total, 2);
  assert.equal(payload.out_of_scope_total, 2);
  assert.match(payload.reply, /^测试脑图共 4 条测试用例，这次编译了其中 2 条：通过 1 条，没有通过 1 条。\n/);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.scope.source, 'hub_run_parameters');
  assert.equal(summary.scope.words, '只做 101 和 102 两条核心场景');
  assert.equal(summary.in_scope_total, 2);
  assert.equal(summary.out_of_scope_total, 2);
  assert.deepEqual(summary.out_of_scope.map((c: { autoid: string }) => c.autoid), [CASES[2], CASES[3]]);
  assert.match(await readFile(join(out, 'delivery_report.md'), 'utf8'), /\n\n测试脑图共 4 条测试用例，这次编译了其中 2 条：通过 1 条，没有通过 1 条。\n/);
});

test('assemble-delivery takes a later plan run of the same frozen scope that leaves one of its cases out with parameters.exclude', async (t) => {
  const scope = { words: '只做 101 和 102 两条核心场景', cases: [CASES[0], CASES[1]] };
  const scopedPlan1 = withScope(planRun(PLAN1, [CASES[0], CASES[1]], []), scope);
  const scopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], [CASES[1]]), scope);
  const h = await hub(
    ['pass'],
    scopedPlan2.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], scopedPlan2.workbook, ['pass'])] },
    { [PLAN1]: scopedPlan1, [PLAN2]: scopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
  );
  t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-scoped-excluded-delivery-'));
  const out = join(dir, 'out');
  const done = await run(h, await notes({ [CASES[1]]: NOTES[CASES[1]] }), out, `${WHOLE},${FINAL}`);
  assert.equal(done.code, 0, done.stderr);
  const payload = JSON.parse(done.stdout);
  assert.deepEqual(payload.totals, { cases: 2, accepted: 1, failed: 1, unsettled: 0, unrun: 0 });
  assert.deepEqual([payload.in_scope_total, payload.out_of_scope_total], [2, 2]);
  assert.match(payload.reply, /^测试脑图共 4 条测试用例，这次编译了其中 2 条：通过 1 条，没有通过 1 条。\n/);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual([summary.scope.words, summary.scope.cases], [scope.words, scope.cases], 'the scope of the delivery is the frozen one, whole');
});

test('assemble-delivery refuses one scoped run paired with an unscoped run, and reads frozen out_of_scope when --recompose is omitted', async (t) => {
  const scope = { words: '本次仅交付 101 与 102', cases: [CASES[0], CASES[1]], out_of_scope: [{ autoid: CASES[2], title: '合成标题 3' }, { autoid: CASES[3], title: '合成标题 4' }] };
  const scopedPlan1 = withScope(planRun(PLAN1, [CASES[0], CASES[1]], []), scope);
  const unscopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], []), undefined);
  const mismatch = await hub(
    ['pass'],
    unscopedPlan2.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], unscopedPlan2.workbook, ['pass'])] },
    { [PLAN1]: scopedPlan1, [PLAN2]: unscopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
  );
  t.after(mismatch.close);
  const outConflict = join(await mkdtemp(join(tmpdir(), 'cc-scope-half-')), 'out');
  const refused = await run(mismatch, await notes({ [CASES[1]]: NOTES[CASES[1]] }), outConflict, `${WHOLE},${FINAL}`);
  assert.equal(refused.code, 65);
  assert.match(refused.stderr, /^参数无效：所选运行的冻结 parameters\.scope 不一致/);
  await assert.rejects(readdir(outConflict));

  const scopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], []), scope);
  const noRecompose = await hub(
    ['pass'],
    scopedPlan2.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])], [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], scopedPlan2.workbook, ['pass'])] },
    { [PLAN1]: scopedPlan1, [PLAN2]: scopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
  );
  t.after(noRecompose.close);
  const outNoRec = join(await mkdtemp(join(tmpdir(), 'cc-scope-norec-')), 'out');
  const notesPath = await notes({ [CASES[1]]: NOTES[CASES[1]] });
  const ok = await outputOf(() => main(['--hub', noRecompose.url, '--runs', `${WHOLE},${FINAL}`, '--notes', notesPath, '--out', outNoRec, '--name', '合成无重组批', '--open', PLAIN_OPEN], async () => TOKEN, () => new Date('2026-11-08T08:00:00Z')));
  assert.equal(ok.code, 0, ok.stderr);
  const summary = JSON.parse(await readFile(join(outNoRec, 'delivery.json'), 'utf8'));
  assert.equal(summary.in_scope_total, 2);
  assert.equal(summary.out_of_scope_total, 2);
  assert.deepEqual(summary.out_of_scope, scope.out_of_scope);

  const partialScope = { words: '本次仅交付 101 与 102', cases: [CASES[0], CASES[1]] };
  const scopedSinglePlan = withScope(planRun(PLAN1, [CASES[0]], []), partialScope);
  const unclosed = await hub(
    ['pass'],
    scopedSinglePlan.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0]], scopedSinglePlan.workbook, ['pass'])] },
    { [PLAN1]: scopedSinglePlan },
    [WHOLE],
    false,
    [],
    'none',
  );
  t.after(unclosed.close);
  const outUnclosed = join(await mkdtemp(join(tmpdir(), 'cc-scope-unclosed-')), 'out');
  const blocked = await run(unclosed, await notes({ [CASES[1]]: NOTES[CASES[1]] }), outUnclosed, WHOLE);
  assert.equal(blocked.code, 65, blocked.stderr);
  assert.equal(JSON.parse(blocked.stdout).hints[0].autoid, CASES[1]);
  const pendingCase = JSON.parse(await readFile(join(outUnclosed, 'delivery.json'), 'utf8')).cases.find((c: { autoid: string }) => c.autoid === CASES[1]);
  assert.ok(pendingCase.pending.length); assert.equal(pendingCase.closing, undefined);

  const narrowScope = { words: '只交付 101', cases: [CASES[0]] };
  const narrowedPlan = withScope(planRun(PLAN1, [CASES[0]], []), narrowScope);
  const strayDispatch = await hub(
    ['pass'],
    narrowedPlan.workbook,
    { [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], narrowedPlan.workbook, ['pass', 'pass'])] },
    { [PLAN1]: narrowedPlan },
    [WHOLE],
    false,
    [],
    'none',
  );
  t.after(strayDispatch.close);
  const outStray = join(await mkdtemp(join(tmpdir(), 'cc-scope-stray-')), 'out');
  const refusedStray = await run(strayDispatch, await notes({}), outStray, WHOLE);
  assert.equal(refusedStray.code, 65);
  assert.match(refusedStray.stderr, new RegExp(`^参数无效：测试执行 ${WHOLE} 包含未纳入本次 parameters\\.scope 的测试用例 ${CASES[1]}`));
  await assert.rejects(readdir(outStray));
});

test('assemble-delivery retains out_of_scope disclosure when both --recompose and parameters.scope were scoped (red-then-green)', async (t) => {
  const scope = {
    words: '从重组起仅编 101 和 102',
    cases: [CASES[0], CASES[1]],
    out_of_scope: [
      { autoid: CASES[2], title: '合成标题 3' },
      { autoid: CASES[3], title: '合成标题 4' },
    ],
  };
  const scopedRecomp = {
    run: RECOMPOSE,
    items: recomposed.items.slice(0, 2),
    groups: [{ kind: 'recompose-scope@1', scope }],
  };
  const scopedPlan1 = withScope(planRun(PLAN1, [CASES[0], CASES[1]], []), scope);
  const scopedPlan2 = withScope(planRun(PLAN2, [CASES[0]], []), scope);
  const h = await hub(
    ['pass'],
    scopedPlan2.workbook,
    {
      [WHOLE]: [job('a', WHOLE, PLAN1, [CASES[0], CASES[1]], scopedPlan1.workbook, ['pass', 'fail'])],
      [FINAL]: [job('b', FINAL, PLAN2, [CASES[0]], scopedPlan2.workbook, ['pass'])],
    },
    { [PLAN1]: scopedPlan1, [PLAN2]: scopedPlan2 },
    [WHOLE, FINAL],
    false,
    [],
    'none',
    'served',
    scopedRecomp,
  );
  t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-scope-recomp-out-')), 'out');
  const done = await run(h, await notes({ [CASES[1]]: NOTES[CASES[1]] }), out, `${WHOLE},${FINAL}`);
  assert.equal(done.code, 0, done.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.in_scope_total, 2);
  assert.equal(summary.out_of_scope_total, 2);
  assert.deepEqual(summary.out_of_scope, scope.out_of_scope);
  assert.match(await readFile(join(out, 'delivery_report.md'), 'utf8'), /测试脑图共 4 条测试用例，这次编译了其中 2 条：/);
});


test('a missing pass-review original leaves local unknown eligibility while a mismatching digest refuses the batch',async(t)=>{
  const declared=structuredClone(CONTRACT_DOC) as Record<string,unknown>;
  declared.exec_failure_markers={source:'synthetic-rule.json',sha256:'a'.repeat(64),lines:['Synthetic declared failure']};
  const marked=Buffer.from(JSON.stringify(signTypedRuntime(declared)));
  const plan=planRun(PLAN1,CASES.slice(0,3),[CASES[3]],undefined,marked);
  const output=Buffer.from('synthetic unique device-output original');
  const sourceSha=sha256(output);
  const checkedJob={...job('a',WHOLE,PLAN1,CASES.slice(0,3),plan.workbook,['pass','pass','pass']),rows:CASES.slice(0,3).map(item=>({item,verdict:'pass',qualifier:{epistemic:'model_judgment',marks:['target_reported']},accepted_as_fact:false,evidence:{log:`src:${sourceSha}`}}))};
  const dir=await mkdtemp(join(tmpdir(),'cc-missing-original-'));
  for(const mode of ['absent','tampered'] as const){
    const h=await hub(undefined,undefined,{[WHOLE]:[checkedJob]},{[PLAN1]:plan},[WHOLE],false,[marked,output],'recorded','served',recomposed,{sha:sourceSha,mode});t.after(h.close);
    const out=join(dir,mode);const result=await run(h,await notes({}),out,WHOLE);
    if(mode==='tampered'){
      assert.equal(result.code,69);assert.match(result.stderr,/字节与摘要不一致/);assert.deepEqual(await readdir(out).catch(()=>[]),[]);
    }else{
      assert.equal(result.code,0,result.stderr);
      const summary=JSON.parse(await readFile(join(out,'delivery.json'),'utf8'));
      assert.equal(summary.pass_volume,null);
      assert.ok(summary.cases.slice(0,3).every((c:{status:string;pending:string[];dispatches:Array<{verdict:string;reported_verdict:string;accepted_as_fact:boolean}>})=>c.status==='unsettled'&&c.pending.length&&c.dispatches[0].verdict==='inconc'&&c.dispatches[0].reported_verdict==='pass'&&c.dispatches[0].accepted_as_fact===false));
      assert.deepEqual(summary.artifacts.slice().sort(),(await readdir(out)).sort());
      const report=await readFile(join(out,'delivery_report.md'),'utf8');assert.doesNotMatch(report,/(^|、|- )case\.xlsx/);
    }
  }
});


test('assembly opts into immutable source caching while fresh run and job metadata is read again',async(t)=>{
  const h=await hub();t.after(h.close);
  const root=await mkdtemp(join(tmpdir(),'cc-assembly-cache-'));
  const cache=join(root,'cache');const noteFile=await notes(NOTES);
  assert.equal((await run(h,noteFile,join(root,'first'),undefined,{sourceCacheDirectory:cache})).code,0);
  const first=h.requests.splice(0);
  assert.ok(first.some(path=>path.includes('/sources/')));
  assert.equal((await run(h,noteFile,join(root,'second'),undefined,{sourceCacheDirectory:cache})).code,0);
  const second=h.requests;
  assert.deepEqual(second.filter(path=>!path.includes('/sources/')),first.filter(path=>!path.includes('/sources/')),'run/job/successor responses are always fresh');
  assert.equal(second.filter(path=>path.includes('/sources/')).length,0,'only previously digest-verified source bytes are reused');
  for(const path of first.filter(path=>path.includes('/sources/'))){
    const runPath=path.split('/sources/')[0];
    assert.ok(first.findIndex(candidate=>candidate===runPath||candidate===runPath+'/run'||candidate===runPath+'/jobs')<first.indexOf(path),'a source hit follows fresh metadata for its run');
  }
});


test('an excluded preceding item cannot shift the latest failed recipe to another case',async(t)=>{
  const plan=planRun(PLAN1,CASES.slice(0,3),[CASES[0],CASES[3]]);
  const h=await hub(undefined,undefined,{[WHOLE]:[job('a',WHOLE,PLAN1,[CASES[1],CASES[2]],plan.workbook,['fail','pass'])]},{[PLAN1]:plan});t.after(h.close);
  const out=join(await mkdtemp(join(tmpdir(),'cc-excluded-preceding-')),'out');
  const result=await run(h,await notes(NOTES),out);
  assert.equal(result.code,0,result.stderr);
  const recipes=satisfiedRecipes({run:plan.record,result:plan.result,submission:plan.submission,contract,profile,inventory});
  assert.deepEqual(recipes.map(recipe=>recipe.fields.autoid),[CASES[1],CASES[2]]);
  assert.deepEqual(await readFile(join(out,'unsuccessful_cases.xlsx')),Buffer.from(generateWorkbookSet(recipes.filter(recipe=>recipe.fields.autoid===CASES[1]),{merged:true})));
  const summary=JSON.parse(await readFile(join(out,'delivery.json'),'utf8'));
  assert.deepEqual(summary.unsuccessful_volume.items.map((item:{autoid:string})=>item.autoid),[CASES[1]]);
});

test('each dispatched item list must match the actual generated workbook',async(t)=>{
  const h=await hub(undefined,undefined,{[FINAL]:[job('b',FINAL,PLAN2,[CASES[0]],plan2.workbook,['pass'])]});t.after(h.close);
  const out=join(await mkdtemp(join(tmpdir(),'cc-workbook-binding-')),'out');
  const result=await run(h,await notes(NOTES),out);
  assert.equal(result.code,69,'a partial job item list must not ship the larger workbook');assert.match(result.stderr,/用例清单.*实际自动化用例 Excel/);
  assert.deepEqual(await readdir(out).catch(()=>[]),[]);
});

test('every dispatched workbook digest must match its original plan even outside the final pass volume',async(t)=>{
  const earlier=job('a',WHOLE,PLAN1,CASES.slice(0,3),Buffer.from('different synthetic workbook'),['pass','fail','pass']);
  const h=await hub(undefined,undefined,{[WHOLE]:[earlier]});t.after(h.close);
  const out=join(await mkdtemp(join(tmpdir(),'cc-workbook-binding-')),'out');
  const result=await run(h,await notes(NOTES),out);
  assert.equal(result.code,69,'an earlier dispatch digest mismatch must not become case-local pending');assert.match(result.stderr,/自动化用例 Excel 摘要.*脚本编写结果/);
  assert.deepEqual(await readdir(out).catch(()=>[]),[]);
});

test('a verification run the model names that never reached the bed is skipped like a discovered one, and its reason is kept in delivery.json', async (t) => {
  const STUCK = 'run_01ssssssssssssssssssssssss';
  const reason = '该床尚未恢复，不能派发。来源探针 synthetic-probe';
  const next = '由bed-admin按 interactive: 同步节点配置态的清理需人工确认后执行 处理后重开';
  const notSent = { job: 'c'.repeat(64), verification_run: STUCK, plan_run: PLAN2, items: [CASES[0], CASES[2]], sha256: sha256(plan2.workbook), ended: 'done', outcome: 'not_dispatched', frozen: false, result: null, device_return: null, rows: null, missing_facts: [{ fact: reason, next_action: next }], next_action: next };
  const h = await hub(undefined, undefined, { [STUCK]: [notSent] }, {}, [WHOLE, STUCK, FINAL]);
  t.after(() => h.close());
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL},${STUCK}`);
  assert.equal(result.code, 0, result.stderr);
  const printed = JSON.parse(result.stdout);
  assert.deepEqual(printed.runs, [WHOLE, FINAL], 'a run that never reached the bed is not a run of the cases');
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.unsent_runs[0].run, STUCK);
  assert.equal(summary.unsent_runs[0].missing_facts[0].fact, reason);
});

test('run31 unsuccessful volume uses the last authored plan even when its verification never reached the bed', async t => {
  const STUCK = 'run_01ssssssssssssssssssssssss', PLAN3 = 'run_01tttttttttttttttttttttttt';
  const plan3 = planRun(PLAN3, [CASES[1]], [CASES[0], CASES[2], CASES[3]], '99');
  const unsent = { job: 'f'.repeat(64), verification_run: STUCK, plan_run: PLAN3, items: [CASES[1]], sha256: sha256(plan3.workbook), ended: 'done', outcome: 'not_dispatched', frozen: false, result: null, device_return: null, rows: null, missing_facts: [{ fact: '合成测试环境配置尚未恢复', next_action: '由测试环境管理员恢复后重开' }] };
  const h = await hub(undefined, undefined, { [STUCK]: [unsent] }, { [PLAN3]: plan3 }, [WHOLE, FINAL, STUCK]); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-run31-')), 'delivery');
  const result = await run(h, await notes(NOTES), out, `${FINAL},${STUCK}`);
  assert.equal(result.code, 0, result.stderr);
  const expected = generateWorkbookSet(satisfiedRecipes({ run: plan3.record, result: plan3.result, submission: plan3.submission, contract, profile, inventory }), { merged: true });
  assert.deepEqual(await readFile(join(out, 'unsuccessful_cases.xlsx')), Buffer.from(expected));
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.unsuccessful_volume.items[0].plan_run, PLAN3);
  assert.equal(summary.cases.find((c: {autoid:string}) => c.autoid === CASES[1]).dispatches.length, 1, 'the unissued writing does not create an observed device attempt');
  const other = join(await mkdtemp(join(tmpdir(), 'cc-run31-')), 'delivery');
  const discovered = await run(h, await notes(NOTES), other, FINAL);
  assert.equal(discovered.code, 0, discovered.stderr);
  assert.deepEqual(JSON.parse(await readFile(join(other, 'delivery.json'), 'utf8')).unsent_runs, summary.unsent_runs);
});

// Another compile had the test environment, so the Hub made no job of the workbook, and the user went on without it. The report had the reason, and the plan that had been written was in none of its files.
test('the plan of a case whose workbook the Hub never made a job of goes into the workbook of those that did not pass, with what the Hub said', async (t) => {
  const STUCK = 'run_01ssssssssssssssssssssssss', PLAN3 = 'run_01tttttttttttttttttttttttt', plan3 = planRun(PLAN3, [CASES[1]], [CASES[0], CASES[2], CASES[3]], '99'), missing_facts = [{ fact: '合成：测试环境正被作业占用', next_action: '合成：等它结束' }];
  const none: unknown[] = [{ plan_run: PLAN3 }], h = await hub(undefined, undefined, { [STUCK]: none }, { [PLAN3]: plan3 }, [WHOLE, FINAL, STUCK]); t.after(h.close);
  none.length = 0;
  const dir = await mkdtemp(join(tmpdir(), 'cc-no-job-')), put = async (name: string, value: unknown): Promise<void> => { await mkdir(dirname(join(dir, name)), { recursive: true }); await writeFile(join(dir, name), JSON.stringify(value)); };
  await put('pipeline.json', { schema: 'compile-pipeline@1', plan_run: PLAN3, plan_dir: join(dir, 'plan-run'), open: PLAIN_OPEN, cases: [{ k: '01', autoid: CASES[1], plan: { index: '01', item: 'doc:01' }, stage: 'excluded', excluded: '测试执行没有发到设备（合成：测试环境正被作业占用）' }] });
  await put('merge-1/open-merge.json', { schema: 'open-merge@1', plan_run: PLAN3, merge_run: STUCK, workbook: `src:${sha256(plan3.workbook)}`, xlsx: 'merge-1/case.xlsx', items: 1 });
  await put('returns-1/index.json', { schema: 'device-returns@1', format: 3, run: STUCK, jobs: [{ outcome: 'not_dispatched', ended: 'done', rows: [], missing_facts }] });
  const result = await run(h, await notes(NOTES), join(dir, 'delivery'), FINAL, undefined, ['--state', join(dir, 'pipeline.json')]);
  assert.equal(result.code, 0, result.stderr);
  const summary = JSON.parse(await readFile(join(dir, 'delivery', 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.unsent_runs, [{ run: STUCK, plan_run: PLAN3, sha256: sha256(plan3.workbook), items: [CASES[1]], missing_facts }]);
  assert.deepEqual(summary.unsuccessful_volume.items.find((one: { autoid: string }) => one.autoid === CASES[1]), { autoid: CASES[1], plan_run: PLAN3, run: STUCK });
  assert.deepEqual(await readFile(join(dir, 'delivery', 'unsuccessful_cases.xlsx')), Buffer.from(generateWorkbookSet(satisfiedRecipes({ run: plan3.record, result: plan3.result, submission: plan3.submission, contract, profile, inventory }), { merged: true })));
  // Once its cases have gone to the devices in another run there is nothing to add.
  await put('pipeline.json', { schema: 'compile-pipeline@1', plan_run: PLAN3, plan_dir: join(dir, 'plan-run'), open: PLAIN_OPEN, cases: [] });
  await put('merge-1/open-merge.json', { schema: 'open-merge@1', plan_run: PLAN2, merge_run: STUCK, workbook: `src:${sha256(plan2.workbook)}`, xlsx: 'merge-1/case.xlsx', items: 2 });
  assert.equal((await run(h, await notes(NOTES), join(dir, 'other'), FINAL, undefined, ['--state', join(dir, 'pipeline.json')])).code, 0);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'other', 'delivery.json'), 'utf8')).unsent_runs, []);
});

/** The delivery of a compile whose last case never ran, for the Hub made no job of its workbooks: `kept` names them, oldest first, with what the Hub said of each. `left`: how the state says that the case is out. `before`: its run before the compile went on under a newer pack, with the analysis of that. */
async function withoutJob(t: { after(fn: () => unknown): void }, kept: ReadonlyArray<{ run: string; plan_run: string; pause: string; missing_facts: unknown[] }>, left: Record<string, unknown>, before?: { verdict: string; analysis?: Record<string, unknown> }) {
  const plans = kept.map((one) => planRun(one.plan_run, [CASES[3]], CASES.slice(0, 3), one.pause)), none = kept.map((one): unknown[] => [{ plan_run: one.plan_run }]);
  const h = await hub(undefined, undefined, Object.fromEntries(kept.map((one, n) => [one.run, none[n]!])), Object.fromEntries(kept.map((one, n) => [one.plan_run, plans[n]!])), [WHOLE, FINAL, ...kept.map((one) => one.run)], false, [], 'none'); t.after(h.close);
  for (const jobs of none) jobs.length = 0;
  const dir = await mkdtemp(join(tmpdir(), 'cc-no-job-')), put = async (name: string, value: unknown): Promise<void> => { await mkdir(dirname(join(dir, name)), { recursive: true }); await writeFile(join(dir, name), JSON.stringify(value)); };
  const c = (n: number, more: Record<string, unknown>) => ({ k: `0${n}`, autoid: CASES[n], title: `合成用例 ${n}`, plan: { index: `0${n}`, item: `doc:0${n}` }, recompose: { index: `0${n}`, item: `n/${n}` }, attempts: { recompose: 1, write: 1 }, audits: 0, ...more });
  await put('pipeline.json', { schema: 'compile-pipeline@1', recompose_run: RECOMPOSE, plan_run: kept.at(-1)!.plan_run, plan_dir: join(dir, 'plan-run'), open: PLAIN_OPEN, ...(before ? { plan_history: [{ run: PLAN1, dir: join(dir, 'old', 'plan-run') }], renewed: 1 } : { plan_history: [] }), cases: [c(0, { stage: 'ready' }), c(1, { stage: 'excluded', stopped: '合成', stop_kind: 'plan_refused', excluded: STOPS.plan_refused }), c(2, { stage: 'ready' }), c(3, { stage: 'excluded', ...left })] });
  if (before) await put('old/returns-1/index.json', { schema: 'device-returns@1', format: 3, run: WHOLE, jobs: [{ outcome: 'effective', rows: [{ item: CASES[3], verdict: before.verdict }] }] });
  if (before?.analysis) await put('old/notes/03.json', { round: 1, cases: { [CASES[3]!]: before.analysis } });
  for (const [n, one] of kept.entries()) {
    await put(`merge-${n + 1}/open-merge.json`, { schema: 'open-merge@1', plan_run: kept.at(-1)!.plan_run, batch_plan_run: one.plan_run, merge_run: one.run, workbook: `src:${sha256(plans[n]!.workbook)}`, xlsx: `merge-${n + 1}/case.xlsx`, items: 1 });
    await put(`returns-${n + 1}/index.json`, { schema: 'device-returns@1', format: 3, run: one.run, jobs: [{ outcome: 'not_dispatched', ended: 'done', rows: [], missing_facts: one.missing_facts }] });
  }
  const made = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--recompose', RECOMPOSE, '--state', join(dir, 'pipeline.json'), '--out', join(dir, 'delivery'), '--open', PLAIN_OPEN], async () => TOKEN, () => new Date('2026-11-08T08:00:00Z'), { sourceCacheDirectory: false }));
  assert.equal(made.code, 0, made.stderr || made.stdout);
  const summary = JSON.parse(await readFile(join(dir, 'delivery', 'delivery.json'), 'utf8'));
  return { summary, row: summary.cases.find((one: { autoid: string }) => one.autoid === CASES[3]), report: await readFile(join(dir, 'delivery', 'delivery_report.md'), 'utf8') };
}
const REFUSED = { run: 'run_01ssssssssssssssssssssssss', plan_run: 'run_01tttttttttttttttttttttttt', pause: '99', missing_facts: [{ fact: '合成：测试环境正被作业甲占用', next_action: '合成：等它结束' }] };

test('a case whose workbook the Hub never made a job of is reported with what ended it, and no open point says that nothing was written', async (t) => {
  // It was taken into the next workbook, of which the Hub gave no judgement: the environment had been busy the day before, and that is not why it is out.
  const later = await withoutJob(t, [REFUSED], { stopped: '合成：没有检查结论', stop_kind: 'hub_unjudged', excluded: STOPS.hub_unjudged }), left = await withoutJob(t, [REFUSED], { excluded: '测试执行没有发到设备（合成：测试环境正被作业甲占用）' });
  assert.ok(later.report.includes(stopCause('hub_unjudged')) && !later.report.includes(RECORDED_CAUSE.no_environment), later.report);
  assert.ok(left.report.includes(RECORDED_CAUSE.no_environment), left.report);
  for (const { summary, row } of [later, left]) {
    assert.deepEqual([row.pending, row.reenter, row.disposition], [undefined, undefined, 'quarantined']);
    assert.deepEqual([summary.unsent_runs.map((one: { run: string }) => one.run), summary.unsuccessful_volume.items.find((one: { autoid: string }) => one.autoid === CASES[3])], [[REFUSED.run], { autoid: CASES[3], plan_run: REFUSED.plan_run, run: REFUSED.run }], 'its plan and the words of the Hub stay');
  }
});

// What an earlier plan of it had come to under the pack before is not why it is out, and that its plan did not pass the checks is untrue.
test('a case that ran before a renewal and whose new workbook the Hub made no job of is reported with that, and not with what its run before had come to', async (t) => {
  const left = { excluded: '测试执行没有发到设备（合成：测试环境正被作业甲占用）' }, analysis = { round: 1, judged: '合成：命令少写了一条', remedy: '合成：补上命令', root_cause: '自动化用例少写了一条命令。', attribution: 'producer_error' };
  const failed = await withoutJob(t, [REFUSED], left, { verdict: 'fail', analysis }), passed = await withoutJob(t, [REFUSED], left, { verdict: 'pass' });
  assert.deepEqual([failed, passed].map(({ report }) => report.split('\n').find((line) => line.startsWith(`| ${CASES[3]} |`))?.split(' | ').slice(2)), [[RECORDED_CAUSE.no_environment, '1 次，没有通过 |'], [RECORDED_CAUSE.no_environment, '1 次，都通过了 |']]);
  for (const { row } of [failed, passed]) assert.deepEqual([row.pending, row.reenter, row.disposition], [undefined, undefined, 'quarantined']);
});

test('of the workbooks of one case that the Hub made no job of, the delivery records the last one, with what the Hub said of that', async (t) => {
  const last = { run: 'run_01uuuuuuuuuuuuuuuuuuuuuuuu', plan_run: 'run_01vvvvvvvvvvvvvvvvvvvvvvvv', pause: '77', missing_facts: [{ fact: '合成：测试环境正被作业乙占用', next_action: '合成：等它结束' }] };
  const { summary } = await withoutJob(t, [REFUSED, last], { excluded: '测试执行没有发到设备（合成：测试环境正被作业乙占用）' });
  assert.deepEqual(summary.unsent_runs.map(({ run, plan_run, missing_facts }: typeof last) => ({ run, plan_run, missing_facts })), [{ run: last.run, plan_run: last.plan_run, missing_facts: last.missing_facts }]);
  assert.deepEqual(summary.unsuccessful_volume.items.find((one: { autoid: string }) => one.autoid === CASES[3]), { autoid: CASES[3], plan_run: last.plan_run, run: last.run });
});

test('run31 unrecognized unrun cases return a named repair form and a nonzero status without inventing a round', async t => {
  const h = await hub(undefined, undefined, {}, {}, undefined, false, [], 'none'); t.after(h.close);
  const data = structuredClone(NOTES) as Record<string, Record<string, unknown>>; data[CASES[3]].round = 1;
  const out = join(await mkdtemp(join(tmpdir(), 'cc-run31-')), 'delivery');
  const result = await run(h, await notes(data), out);
  assert.equal(result.code, 65);
  const stdout = JSON.parse(result.stdout);
  const hint = stdout.hints.find((h: {autoid:string}) => h.autoid === CASES[3]);
  assert.ok(hint.missing); assert.match(hint.next_action, /Hub.*具名|author_conflict/); assert.match(hint.legal_form, /author_conflict/);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.equal(summary.cases.find((c: {autoid:string}) => c.autoid === CASES[3]).model_claims.round, undefined);
});

test('run31 an observed case excludes stale workbook gaps but preserves the device mapped failure and Hub no-verdict', async t => {
  const modified = structuredClone(plan2);
  const row = (modified.result.partitions.accepted as Array<{item:string;requirements:Array<Record<string,unknown>>}>)[1];
  Object.assign(row.requirements.find(r => r.requirement === 'workbook_verified')!, { status: 'pending', layers: [{ layer: 'static', verdict: 'inconc', reason: 'missing_input', attribution: 'data_gap', missing: '合成早期工作簿尚未生成', exit: { action: 'request', request_kind: 'clarification', audience: { user: 'usr_synthetic' }, due: '2026-11-09T00:00:00.000Z' } }] });
  const second = job('b', FINAL, PLAN2, [CASES[0], CASES[2]], plan2.workbook, ['pass', 'inconc']);
  Object.assign(second.rows[1], { report_check: { mapped_verdict: 'fail' }, missing_facts: ['closed'], missing_fact: '动态完整性前提 closed 未满足', next_action: '请管理员补齐前提 closed', evidence: { log: `src:${sha256(log)}` } });
  const h = await hub(undefined, undefined, { [FINAL]: [second] }, { [PLAN2]: modified }); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-run31-')), 'delivery');
  const result = await run(h, await notes({ ...NOTES, [CASES[2]]: { judged: '合成设备自报错误，Hub 尚未采用', remedy: '由测试环境管理员核对前提', evidence: '第 3 步断言没有命中' } }), out, FINAL);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.ok((await readFile(join(out, 'delivery_report.md'), 'utf8')).includes(`| ${CASES[2]} | 合成用例 103 | 设备输出不完整，无法判断。 |`));
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  const observed = summary.cases.find((c:{autoid:string})=>c.autoid===CASES[2]).dispatches.at(-1);
  assert.equal(observed.verdict, 'inconc');
  assert.equal(observed.report_check.mapped_verdict, 'fail');
  assert.equal(observed.missing_fact, '动态完整性前提 closed 未满足');
});

test('run31 a compilation with only unissued jobs discloses the known reason without fabricating device attempts', async t => {
  const STUCK = 'run_01ssssssssssssssssssssssss';
  const pending = { job: 'f'.repeat(64), verification_run: STUCK, plan_run: PLAN1, items: CASES.slice(0,3), sha256: sha256(plan1.workbook), ended: 'done', outcome: 'not_dispatched', frozen: false, result: null, device_return: null, rows: null, missing_facts: [{ fact: '合成测试环境配置尚未恢复', next_action: '由测试环境管理员恢复后重开' }] };
  const h=await hub(undefined,undefined,{[STUCK]:[pending]},{},[STUCK]);t.after(h.close);
  const out=join(await mkdtemp(join(tmpdir(),'cc-run31-')),'delivery');
  const result=await run(h,await notes(Object.fromEntries(CASES.map(id=>[id,{judged:'合成说明：没有上机',remedy:'由测试环境管理员恢复后重开'}]))),out,STUCK);
  assert.equal(result.code,0,result.stderr||result.stdout);
  const summary=JSON.parse(await readFile(join(out,'delivery.json'),'utf8'));
  assert.equal(summary.dispatches.length,0);assert.equal(summary.unsent_runs.length,1);
  assert.ok(summary.cases.every((c:{dispatches:unknown[]})=>c.dispatches.length===0));
  const report=await readFile(join(out,'delivery_report.md'),'utf8');
  assert.equal(report.split('测试环境没有准备好，用例没有执行。').length-1,3);assert.equal(summary.unsent_runs[0].missing_facts[0].fact,'合成测试环境配置尚未恢复');
  assert.doesNotMatch(report,/执行器规则/);
});

test('run31 a later actual attempt supersedes an older unissued attempt of the identical writing', async t => {
  const STUCK='run_01ssssssssssssssssssssssss';
  const pending={job:'f'.repeat(64),verification_run:STUCK,plan_run:PLAN1,items:CASES.slice(0,3),sha256:sha256(plan1.workbook),ended:'done',outcome:'not_dispatched',frozen:false,result:null,device_return:null,rows:null,missing_facts:[{fact:'合成环境曾未恢复',next_action:'由测试环境管理员恢复后重开'}]};
  for (const order of [[STUCK,WHOLE,FINAL],[WHOLE,STUCK,FINAL]]) {
  const h=await hub(undefined,undefined,{[STUCK]:[pending]},{},order);t.after(h.close);
  const out=join(await mkdtemp(join(tmpdir(),'cc-run31-')),'delivery');
  const result=await run(h,await notes(NOTES),out,`${STUCK},${FINAL}`);
  assert.equal(result.code,0,result.stderr||result.stdout);
  const summary=JSON.parse(await readFile(join(out,'delivery.json'),'utf8'));
  assert.equal(summary.unsuccessful_volume.items[0].run,WHOLE);
  }
});

test('run31 unissued history has the same chronological order whether earlier runs are explicit or discovered', async t => {
  const STUCK='run_01ssssssssssssssssssssssss',NEWER='run_01uuuuuuuuuuuuuuuuuuuuuuuu',PLAN3='run_01tttttttttttttttttttttttt';
  const plan3=planRun(PLAN3,[CASES[1]],[CASES[0],CASES[2],CASES[3]],'99');
  const pending=(run:string,id:string)=>({job:id.repeat(64),verification_run:run,plan_run:PLAN3,items:[CASES[1]],sha256:sha256(plan3.workbook),ended:'done',outcome:'not_dispatched',frozen:false,result:null,device_return:null,rows:null,missing_facts:[{fact:'合成环境尚未恢复',next_action:'由测试环境管理员恢复后重开'}]});
  const h=await hub(undefined,undefined,{[STUCK]:[pending(STUCK,'f')],[NEWER]:[pending(NEWER,'e')]},{[PLAN3]:plan3},[WHOLE,FINAL,STUCK,NEWER]);t.after(h.close);
  const read=async(runs:string)=>{const out=join(await mkdtemp(join(tmpdir(),'cc-run31-')),'delivery');const result=await run(h,await notes(NOTES),out,runs);assert.equal(result.code,0,result.stderr||result.stdout);return JSON.parse(await readFile(join(out,'delivery.json'),'utf8')).unsent_runs;};
  const explicit=await read(`${STUCK},${NEWER}`),discovered=await read(NEWER);
  assert.deepEqual(discovered,explicit);
  assert.deepEqual(await read(`${STUCK},${STUCK},${NEWER}`), explicit, 'a run is still one run when named twice');
  assert.deepEqual(discovered.map((r:{run:string})=>r.run),[STUCK,NEWER]);
});

test('CLI reads case-bound card decisions without changing frozen scope and leaves absent decisions unchanged',async(t)=>{
 const {spawn}=await import('node:child_process');const {fileURLToPath}=await import('node:url');const {rm}=await import('node:fs/promises');
 const h=await hub(undefined,undefined,{}, {},undefined,false,[],'none');t.after(h.close);
 const dir=await mkdtemp(join(tmpdir(),'delivery-card-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const notesPath=await notes({[CASES[1]]:{judged:'合成冲突',remedy:'合成下一步',evidence:'第 3 步断言没有命中',author_conflict:CONFLICT},[CASES[3]]:{judged:'合成冲突',remedy:'合成下一步',author_conflict:{...CONFLICT,author:'合成动作'}}});
 const ruling='使用者决定：保留原始用例，暂不编写';await writeFile(join(dir,'scope.md'),`# 使用者原话，由主会话记录\n## 用例 ${CASES[3]}\n${ruling}\n`);
 const cli=(out:string)=>new Promise<{code:number|null;stdout:string;stderr:string}>((done,reject)=>{const child=spawn(process.execPath,[fileURLToPath(new URL('./assemble-delivery.ts',import.meta.url)),'--hub',h.url,'--runs',`${WHOLE},${FINAL}`,'--recompose',RECOMPOSE,'--notes',notesPath,'--out',out,'--open',PLAIN_OPEN],{cwd:dir});let stdout='',stderr='';child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);child.on('error',reject);child.on('close',code=>done({code,stdout,stderr}));child.stdin.end(TOKEN+'\n');});
 const out=join(dir,'with-card'),result=await cli(out);assert.equal(result.code,0,result.stderr);
 const summary=JSON.parse(await readFile(join(out,'delivery.json'),'utf8'));assert.equal(summary.cases.length,4);assert.deepEqual(summary.cases.find((c:any)=>c.autoid===CASES[3]).user_rulings,[{source:'scope.md',target:CASES[3],ruling}]);assert.equal(summary.cases.find((c:any)=>c.autoid===CASES[1]).user_rulings,undefined);
 assert.ok(!(await readFile(join(out,'delivery_report.md'),'utf8')).includes(ruling));
 await rm(join(dir,'scope.md'));const plainOut=join(dir,'without-card'),plain=await cli(plainOut);assert.equal(plain.code,0,plain.stderr);assert.ok(JSON.parse(await readFile(join(plainOut,'delivery.json'),'utf8')).cases.every((c:any)=>c.user_rulings===undefined));
});

test('a delivered case whose plan stands on a checkpoint the model wrote itself says so in the reply, the report and the machine summary', async (t) => {
  const marked = { ...plan2, result: structuredClone(plan2.result) as typeof plan2.result };
  const entry = (marked.result.partitions.accepted as Array<{ item: string; requirements: Array<{ requirement: string; claims: unknown[] }> }>).find((row) => row.item === `case-${CASES[0]}`)!;
  const grounded = entry.requirements.find((row) => row.requirement === 'expected_grounded')!;
  const checkpoint = { criterion: 'c_sig', expectation: 'rec-expectation', assertion: 'a_sig', basis: 'model_judgment', kind: 'literal', operator: 'abs_found', literal: 'SYNTH-SIG', quote: { reference: `src:${'a'.repeat(64)}/kityminder@1/n/expected`, text: '合成应答带有签名记录' }, rationale: '合成理由：选应答里的签名记录名', reviewed: false, status: '未确认', decided_by: '模型', conditional_on_judgment: true };
  grounded.claims = [{ statement: { verdict: 'pass', data: { typed_criteria: [], model_criteria: [checkpoint] } } }];
  const h = await hub(undefined, undefined, {}, { [PLAN2]: marked }); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out');
  const { code, stdout, stderr } = await run(h, await notes(NOTES), out);
  assert.equal(code, 0, stderr);
  const reply = String(JSON.parse(stdout).reply).split('\n');
  assert.doesNotMatch(reply.join('\n'), /复核/, 'a check that a model chose is said once for all, in the report');
  assert.ok(!reply.some((line) => line.includes(CASES[0]!) || line.includes(CASES[2]!)));
  const report = await readFile(join(out, 'delivery_report.md'), 'utf8');
  assert.doesNotMatch(report, /SYNTH-SIG|合成理由/, report);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.cases[0].model_checkpoints, [{ expectation: '合成应答带有签名记录', literal: 'SYNTH-SIG', rationale: '合成理由：选应答里的签名记录名' }]);
  assert.equal(summary.cases[2].model_checkpoints, undefined);
});

test('two sentences of the author that his recomposition says exclude each other go from the record of a case that passed into the report and delivery.json, and the reply asks him nothing', async (t) => {
  const marked = { ...plan2, record: structuredClone(plan2.record) as typeof plan2.record }, sentences = ['响应里只有合成地址甲', '响应里没有任何地址'];
  const item = (marked.record.items as Array<{ id: string; fields: Record<string, unknown> }>).find((row) => row.id === `case-${CASES[0]}`)!;
  item.fields.recomposition = { receipt: 'rec:' + 'd'.repeat(64), record: { schema: 'recompose-record@2', open_issues: [{ atom: 'a2', missing: '两句互相排斥', contradicting_sentences: sentences }, { missing: '没有写多久生效' }] } };
  const h = await hub(undefined, undefined, {}, { [PLAN2]: marked }); t.after(h.close);
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), { code, stdout, stderr } = await run(h, await notes(NOTES), out);
  assert.equal(code, 0, stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')), report = await readFile(join(out, 'delivery_report.md'), 'utf8');
  assert.deepEqual(summary.cases.slice(0, 2).map((row: Record<string, unknown>) => [row.status, row.disagreements]), [['accepted', [{ sentences }]], [summary.cases[1].status, undefined]]);
  assert.ok(sentences.every((one) => report.includes(one) && !String(JSON.parse(stdout).reply).includes(one)), report);
});

const STOPPED = Buffer.from([
  '2026-11-17 07:08:56 #######   step2: 合成分组>合成用例 101',
  '2026-11-17 07:08:58 #######   step9: 按声明的行列结构取一格',
  '2026-11-17 07:09:03 ################# The failed check point num:   0   ####',
  '2026-11-17 07:09:03 ################# The passed check point num:   0   ####',
  '2026-11-17 07:09:03 >       return invoke(request, logger, checker)',
  '2026-11-17 07:09:03 runner/workbook_runner.py:101: in run_workbook',
  '2026-11-17 07:09:03 E       runner.CellSelectionError: 取不到：没有符合声明形状的行；位置：数据行',
  '2026-11-17 07:09:03 ######################      FAIL      ####################',
].join('\n') + '\n');
const NOT_COMPLETE = { condition: 'result.complete', pointer: '/complete', declared_pointer: '/complete', resolved: false, present: true, actual_sha256: 'e'.repeat(64), result_definition_sha256: 'f'.repeat(64), missing_fact: '结果完整字段 /complete 尚不为 true，缺完整报告', next_action: '按该指针对照已保存原件：原件未齐时稍后 job resume；不重交' };
const stoppedWhole = () => {
  const stopped = job('a', WHOLE, PLAN1, CASES.slice(0, 3), plan1.workbook, ['inconc', 'inconc', 'inconc']);
  stopped.rows.forEach((row, k) => Object.assign(row, { report_check: NOT_COMPLETE, missing_facts: ['complete', 'closed', 'report'], missing_fact: NOT_COMPLETE.missing_fact, next_action: NOT_COMPLETE.next_action, ...(k === 0 ? { evidence: { log: `src:${sha256(STOPPED)}` } } : {}) }));
  return stopped;
};
const WHY = `同一份自动化用例 Excel 中排在前面的测试用例 ${CASES[0]} 合成用例 101 在第 9 步出现异常，执行器中止了整本，本条没有在设备上执行`, NEXT = '修正前一条后重新测试执行；本次不算本条的一次测试执行';

test('the cases a stopped run did not reach are reported as not executed with the reason and the next step, and none of them counts as a device attempt', async (t) => {
  const h = await hub(undefined, undefined, { [WHOLE]: [stoppedWhole()] }, {}, [WHOLE], false, [STOPPED]); t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-')), out = join(dir, 'out');
  const note = { ...NOTES, [CASES[0]]: { judged: '合成判断：取格失败，运行器中止了整本', remedy: '合成取舍：改取格条件后重新上机', evidence: 'runner.CellSelectionError: 取不到：没有符合声明形状的行；位置：数据行' } };
  const { code, stdout, stderr } = await run(h, await notes({ ...note, [CASES[1]]: { judged: '合成说明', remedy: '合成下一步' } }), out, WHOLE);
  assert.equal(code, 0, stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.totals, { cases: 4, accepted: 0, failed: 0, unsettled: 1, unrun: 3 });
  const [first, second, third] = summary.cases;
  assert.deepEqual([first.status, first.dispatches.map((d: { verdict: string }) => d.verdict), first.not_executed], ['unsettled', ['inconc'], undefined], 'the case that stopped the run keeps the verdict the Hub gave it');
  for (const c of [second, third]) {
    assert.deepEqual([c.status, c.dispatches], ['unrun', []], 'no device attempt');
    assert.deepEqual(c.not_executed, [{ ordinal: 1, run: WHOLE, job: 'a'.repeat(64), plan_run: PLAN1, by: { item: CASES[0], step: 9 }, reason: WHY, next_action: NEXT }]);
    assert.equal(c.reenter, true, 'it is taken up again once the case before it is corrected');
    assert.equal(c.basis, undefined, 'its workbook was verified and dispatched, so the plan run\'s pending workbook step says nothing about it');
  }
  assert.deepEqual(summary.unsuccessful_volume.items.map((c: { autoid: string }) => c.autoid), [CASES[0], CASES[1], CASES[2]], 'their plans are in the unsuccessful volume');
  assert.equal(summary.incomplete, false);
  const cut = '前面的用例出错，执行器提前停止了。', report = await readFile(join(out, 'delivery_report.md'), 'utf8');
  for (const [n, title] of [[1, '合成用例 102'], [2, '合成用例 103']] as const) assert.ok(report.includes(`| ${CASES[n]} | ${title} | ${cut} |`) && JSON.parse(stdout).reply.includes(`- ${CASES[n]} ${title}：${cut}\n`), report);

  const claimed = await run(h, await notes({ ...note, [CASES[1]]: { judged: '合成说明', remedy: '合成下一步', round: 1 } }), join(dir, 'claimed'), WHOLE);
  assert.equal(claimed.code, 65);
  assert.deepEqual(JSON.parse(claimed.stdout).hints.map((hint: { autoid: string; missing: string }) => [hint.autoid, hint.missing]), [[CASES[1], '本条没有到过设备，不能声明测试执行轮次']]);
});

test('two compiles of one mind map under one booking are two lineages: a late-bound plan run is known by its recompose run, as its merge run is', () => {
  const SUBJECT = 'src:' + '1'.repeat(64), FIRST = 'rec:' + 'a'.repeat(64), SECOND = 'rec:' + 'b'.repeat(64), RESULT = 'rec:' + 'c'.repeat(64);
  const plan = (record: string) => [{ slot: 'subject', reference: SUBJECT }, { slot: 'recomposition_run', reference: record }];
  assert.equal(lineageKeyOf(plan(FIRST)), FIRST);
  assert.notEqual(lineageKeyOf(plan(FIRST)), lineageKeyOf(plan(SECOND)), 'an earlier compile of the same document is another compilation');
  assert.equal(lineageKeyOf([...plan(FIRST), { slot: 'recomposition_result', reference: RESULT }]), FIRST, 'the merge run of the compile, which binds the result too');
  assert.equal(lineageKeyOf([{ slot: 'subject', reference: SUBJECT }, { slot: 'recomposition_result', reference: RESULT }]), RESULT, 'a run from before the late binding');
  assert.equal(lineageKeyOf([{ slot: 'subject', reference: SUBJECT }]), SUBJECT);
});

test('the report names the model as the judge, also of a compile that an earlier version opened for Plumb or Jev; delivery.json does too', async (t) => {
  const h = await hub(); t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-judge-line-'));
  const opened = async (name: string, record: Record<string, unknown>) => { const path = join(dir, `${name}.json`); await writeFile(path, JSON.stringify({ schema: 'open-compile@1', ready: true, recompose_run: RECOMPOSE, plan_run: PLAN1, ...record })); return path; };
  for (const [mode, record] of [['none', {}], ['jev', { judge: 'jev' }], ['model', { judge: 'model' }]] as const) {
    const out = join(dir, `out-${mode}`);
    const res = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL}`, undefined, ['--open', await opened(mode, record)]);
    assert.equal(res.code, 0, res.stderr);
    const report = await readFile(join(out, 'delivery_report.md'), 'utf8');
    assert.deepEqual([report.includes('由模型决定，没有经过人工确认。'), report.includes('测试用例的步骤、写出的命令和手册片段发给了它。')], [true, false], report);
    const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
    assert.deepEqual([summary.judge, summary.judge_line], ['model', '判断方式：通用大模型（命令验证只做命令树的程序检查，场景保真由独立审核判断）']);
  }
  // --open is required, so the line cannot be forgotten: a call without it is refused before the Hub is read, and nothing is written.
  const noOpen = join(dir, 'out-no-open'), notesPath = await notes(NOTES), asked = h.requests.length;
  const missing = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--recompose', RECOMPOSE, '--notes', notesPath, '--out', noOpen], async () => TOKEN));
  assert.equal(missing.code, 64);
  assert.match(missing.stderr, /^参数无效：缺少参数：--open（--open 为这一轮用的创建运行记录，pipeline\.json 的 open）。参数写法：--hub --runs --notes --out --open 必填/);
  await assert.rejects(readdir(noOpen));
  assert.equal(h.requests.length, asked, 'the hub was not asked for this call');
  // A file that is no open record, or names a judge nobody knows, is refused before the Hub is read, and nothing is written.
  const refuse = async (path: string, said: RegExp) => { const out = join(dir, `out-${basename(path)}`); const res = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL}`, undefined, ['--open', path]); assert.equal(res.code, 65); assert.match(res.stderr, said); await assert.rejects(readdir(out)); };
  const other = join(dir, 'other.json'); await writeFile(other, JSON.stringify({ schema: 'pipeline@1' }));
  await refuse(other, /^参数无效：--open 不是 open-compile\.ts 写的创建运行记录/);
  await refuse(await opened('gpt', { judge: 'gpt' }), /^参数无效：--open 里的判断方式 "gpt" 不认识/);
  // The record has to be this compile's own: one whose runs are none of this compile's would write another compile's judge into this report.
  const ELSEWHERE = { plan_run: 'run_01zzzzzzzzzzzzzzzzzzzzzzzz', recompose_run: 'run_01yyyyyyyyyyyyyyyyyyyyyyyy' };
  await refuse(await opened('elsewhere', { judge: 'jev', ...ELSEWHERE }), /^参数无效：--open 的创建运行记录不是这次编译的（它写的脚本编写运行 run_01zzzzzzzzzzzzzzzzzzzzzzzz、用例重组运行 run_01yyyyyyyyyyyyyyyyyyyyyyyy，都不在 --runs 这些测试执行所属的脚本编写运行里，也不是 --recompose）/);
  await refuse(await opened('no-runs', { judge: 'jev', plan_run: undefined, recompose_run: undefined }), /^参数无效：--open 的创建运行记录不是这次编译的（它写的脚本编写运行 没有写、用例重组运行 没有写/);
  // One of the two is enough: this compile's plan run, or the recomposition run that --recompose names.
  for (const [name, own] of [['own-plan-run', { ...ELSEWHERE, plan_run: PLAN1 }], ['own-recompose-run', { ...ELSEWHERE, recompose_run: RECOMPOSE }]] as const) {
    const out = join(dir, `out-${name}`);
    const res = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL}`, undefined, ['--open', await opened(name, { judge: 'jev', ...own })]);
    assert.equal(res.code, 0, `${name}: ${res.stderr}`);
    assert.equal(JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).judge, 'model', name);
  }
  // Without --recompose only the plan run can show that the record belongs here.
  const bare = await opened('bare', { judge: 'jev', ...ELSEWHERE, recompose_run: RECOMPOSE });
  const bareNotes = await notes(NOTES);
  const withoutRecompose = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--notes', bareNotes, '--out', join(dir, 'out-bare'), '--open', bare], async () => TOKEN));
  assert.equal(withoutRecompose.code, 65);
  assert.match(withoutRecompose.stderr, /^参数无效：--open 的创建运行记录不是这次编译的/);
  await assert.rejects(readdir(join(dir, 'out-bare')));
});

// What the open record says about the booking, and what the delivery then does with it (decision 195).
const openWith = async (extra: Record<string, unknown>) => { const dir = await mkdtemp(join(tmpdir(), 'cc-open-')); const path = join(dir, 'open-compile.json'); await writeFile(path, JSON.stringify({ schema: 'open-compile@1', ready: true, subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: BOOKING, inventory: 'doc:doc:bed-topology', recompose_run: RECOMPOSE, plan_run: PLAN1, ...extra })); return path; };
const RELEASE_CALL = { name: 'start_run', arguments: { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:bed-topology' } }, predecessor: BOOKING, parameters: { action: 'release', booking: BOOKING } } };
const ALL_FILES = ['case.xlsx', 'delivery.json', 'delivery_report.md', 'junit.xml', 'unsuccessful_cases.md', 'unsuccessful_cases.xlsx'];
const PLAIN_MESSAGE = 'The delivery is complete: the report and the workbooks are written';
const bookingOf = async (extra: string[], openExtra: Record<string, unknown>, setup?: (h: Awaited<ReturnType<typeof hub>>) => void, notesOf: Record<string, unknown> = NOTES) => {
  const h = await hub(); setup?.(h);
  try {
    const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'); h.mcp.watch = out;
    const result = await run(h, await notes(notesOf), out, undefined, undefined, ['--open', await openWith(openExtra), ...extra]);
    for (const call of h.mcp.calls.filter((one) => one.name === 'start_run')) assert.deepEqual(testBedProjection(call.arguments).lease_requests, [{ op: 'release', keys: ['bed/bed-a/dev0'] }]);
    return { h, out, ...result, answer: result.stdout ? JSON.parse(result.stdout) as Record<string, any> : {} };
  } finally { await h.close(); }
};

test('a retained booking needs no inventory; releasing the same booking requires its inventory', async () => {
  for (const [args, fields] of [[[], {}], [['--keep-booking','yes'], {booking_acquired:true}]] as const) {
    const kept = await bookingOf([...args], {...fields, inventory:undefined});
    assert.equal(kept.code,0,kept.stderr);
    assert.equal(kept.answer.booking.state,'kept');
    assert.deepEqual(kept.h.mcp.calls,[]);
  }
  const missing = await bookingOf(['--release-booking','yes'], {inventory:undefined});
  assert.equal(missing.code,65);
  assert.match(missing.stderr,/没有绑定的设备清单/);
  assert.deepEqual(missing.h.mcp.calls,[]);
  await assert.rejects(readdir(missing.out),{code:'ENOENT'});
});

test('a compile that took its booking itself has it released when the delivery is complete: one test-bed release call after the files are written, and the reply and the message say so', async () => {
  const done = await bookingOf([], { booking_acquired: true });
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(done.h.mcp.calls, [{ ...RELEASE_CALL, delivered: ALL_FILES }], 'one call, shaped as the test-bed skill gives it, and every file stood there already');
  assert.deepEqual(done.answer.booking, { run: BOOKING, state: 'released' });
  const lines = String(done.answer.reply).split('\n');
  assert.deepEqual([lines.at(-2)!.startsWith('交付报告：'), lines.at(-1)], [true, '测试环境的预订已释放。'], 'the sentence is the last line of the reply, after the line of the report');
  assert.deepEqual([done.answer.message, 'next' in done.answer], [PLAIN_MESSAGE, false], 'a release that went through leaves the model nothing to do');
  assert.ok(!String(done.answer.reply).includes(BOOKING), 'no run number in what the user reads');
  assert.deepEqual((await readdir(done.out)).sort(), ALL_FILES);
  assert.equal(JSON.parse(await readFile(join(done.out, 'delivery.json'), 'utf8')).booking, undefined, 'the summary was written before the Hub answered, so it says nothing of it');
  assert.deepEqual(done.answer.files && Object.keys(done.answer.files).sort(), ALL_FILES);
});

test('the release names the inventory the compile was opened with; a record that names none means the default one', async () => {
  const done = await bookingOf([], { booking_acquired: true, inventory: 'doc:doc:other-topology' });
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(done.h.mcp.calls.map((call) => call.arguments), [{ ...RELEASE_CALL.arguments, inputs: { inventory: { external: 'doc:doc:other-topology' } } }]);
  assert.deepEqual(done.answer.booking, { run: BOOKING, state: 'released' });
});

test('a record that does not say the compile took the booking leaves it where it is and says so in the reply and, with the run, in the message; a record with no booking says nothing', async () => {
  const kept = await bookingOf([], {});
  assert.equal(kept.code, 0, kept.stderr);
  assert.deepEqual(kept.h.mcp.calls, []);
  assert.deepEqual(kept.answer.booking, { run: BOOKING, state: 'kept' });
  assert.equal(String(kept.answer.reply).split('\n').at(-1), '测试环境的预订还保留着（是您预订的）。不用时可以要求释放。');
  assert.equal(kept.answer.message, PLAIN_MESSAGE);
  assert.match(kept.answer.next, new RegExp(`^The compile did not make the booking ${BOOKING} and has not released it\\. When the user asks for that, `));
  assert.ok(!String(kept.answer.reply).includes(BOOKING));
  const none = await bookingOf([], { booking: undefined });
  assert.equal(none.code, 0, none.stderr);
  assert.deepEqual([none.h.mcp.calls, none.answer.booking, String(none.answer.reply).includes('预订'), none.answer.message], [[], undefined, false, PLAIN_MESSAGE]);
});

test('--keep-booking leaves the booking, as asked, whether or not the compile took it; nothing is called and the message adds nothing', async () => {
  for (const [name, open] of [['taken', { booking_acquired: true }], ['not taken', {}]] as const) {
    const done = await bookingOf(['--keep-booking', 'yes'], open);
    assert.equal(done.code, 0, `${name}: ${done.stderr}`);
    assert.deepEqual(done.h.mcp.calls, [], name);
    assert.deepEqual(done.answer.booking, { run: BOOKING, state: 'kept' }, name);
    assert.equal(String(done.answer.reply).split('\n').at(-1), '测试环境的预订按您的要求保留。', name);
    assert.equal(done.answer.message, PLAIN_MESSAGE, name);
  }
});

test('--release-booking releases the booking of a record that does not say the compile took it, with the same one call', async () => {
  const done = await bookingOf(['--release-booking', 'yes'], {});
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(done.h.mcp.calls, [{ ...RELEASE_CALL, delivered: ALL_FILES }]);
  assert.deepEqual(done.answer.booking, { run: BOOKING, state: 'released' });
  assert.equal(String(done.answer.reply).split('\n').at(-1), '测试环境的预订已释放。');
});

test('a delivery that still has hints releases nothing and says nothing of the booking, whatever the record and the options say', async () => {
  const unfinished = { ...NOTES, [CASES[3]]: { ...NOTES[CASES[3]], round: 1 } };
  for (const [name, extra, open] of [['taken', [], { booking_acquired: true }], ['not taken', [], {}], ['forced', ['--release-booking', 'yes'], {}], ['kept', ['--keep-booking', 'yes'], { booking_acquired: true }]] as const) {
    const done = await bookingOf([...extra], open, undefined, unfinished);
    assert.equal(done.code, 65, `${name}: ${done.stderr}`);
    assert.ok(done.answer.hints.length > 0, name);
    assert.deepEqual(done.h.mcp.calls, [], name);
    assert.equal(done.answer.booking, undefined, name);
    assert.ok(!/预订/.test(`${done.answer.reply}${done.answer.message}`), name);
    assert.equal(done.answer.message, `The delivery is not complete: the report lacks something of ${done.answer.hints.length} cases (hints)`, name);
  }
});

test('a Hub that refuses the release or cannot be reached does not undo the delivery: the files are written, the exit code is the one it would have had, and the reply gives the words; a refusal is not released, no answer is unknown', async () => {
  const refusals: Array<[string, McpAnswer, string, 'not_released' | 'unknown']> = [
    ['refused', { kind: 'refused', errors: [{ code: 'LEASE_UNAVAILABLE', message: '合成：Hub 拒绝释放', fix: '合成：请管理员核对', path: '/parameters/booking' }] }, '合成：Hub 拒绝释放（位置 /parameters/booking）；下一步：合成：请管理员核对', 'not_released'],
    ['another code of the same words', { kind: 'refused', errors: [{ code: 'test-bed.release_mismatch', message: '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行' }] }, '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行', 'not_released'],
    ['http', { kind: 'http', status: 503, body: '合成：维护中' }, 'Hub 答复 503：合成：维护中', 'unknown'],
    ['unreachable', { kind: 'drop' }, 'Hub 不可达（fetch failed）', 'unknown'],
  ];
  for (const [name, answer, words, state] of refusals) {
    const done = await bookingOf([], { booking_acquired: true }, (h) => { h.mcp.answer = answer; });
    assert.equal(done.code, 0, `${name}: the delivery stays what it was: ${done.stderr}`);
    assert.deepEqual((await readdir(done.out)).sort(), ALL_FILES, name);
    assert.equal(done.h.mcp.calls.length, 1, `${name}: asked once, not again`);
    assert.deepEqual(done.answer.booking, { run: BOOKING, state, reason: words }, name);
    assert.equal(String(done.answer.reply).split('\n').at(-1), `${state === 'unknown' ? '没能确认测试环境的预订有没有释放' : '测试环境的预订没有释放'}。请再要求释放一次，或请管理员检查。`, name);
    assert.equal(done.answer.message, PLAIN_MESSAGE, name);
    assert.match(done.answer.next, new RegExp(state === 'unknown' ? `^Whether the booking ${BOOKING} is released is not known, .* does not show that it was released: tell the user these words` : `^The booking ${BOOKING} was not released, .* tell the user the words of the refusal\\.$`), name);
  }
  const long = await bookingOf([], { booking_acquired: true }, (h) => { h.mcp.answer = { kind: 'refused', errors: [{ code: 'x.y', message: '字'.repeat(400) }] }; });
  assert.equal(long.answer.booking.reason, '字'.repeat(300), 'at most 300 characters of the words');
  assert.equal(String(long.answer.reply).split('\n').at(-1), '测试环境的预订没有释放。请再要求释放一次，或请管理员检查。');
});

test('a Hub that says the booking holds nothing, and whose lease view lists none of it, has nothing left to release: it is reported as released, with its words kept in the machine part only', async () => {
  const words = '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行；下一步：booking 写你自己的预订运行的编号';
  const done = await bookingOf([], { booking_acquired: true }, (h) => { h.mcp.view = 'free'; h.mcp.answer = { kind: 'refused', errors: [{ code: 'test-bed.not_holder', message: '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行', fix: 'booking 写你自己的预订运行的编号' }] }; });
  assert.equal(done.code, 0, done.stderr);
  assert.deepEqual(done.answer.booking, { run: BOOKING, state: 'released', reason: words });
  assert.equal(String(done.answer.reply).split('\n').at(-1), '测试环境的预订已释放。');
  assert.ok(!String(done.answer.reply).includes('run_0'), 'the words of the Hub are not in what the user reads');
  assert.equal(done.answer.message, PLAIN_MESSAGE);
});

test('a Hub that says "not the holder" of a booking that is still held is not reported as released, and when the lease view cannot say, the delivery says it does not know', async () => {
  const notHolder: McpAnswer = { kind: 'refused', errors: [{ code: 'test-bed.not_holder', message: '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行', fix: 'booking 写你自己的预订运行的编号；别人的预订不能续期或释放' }] };
  const note = /；这个账户读不到这个预订的设备在 Hub 里还被不被持有$/;
  for (const [view, state, said] of [['held', 'not_released', /^你没有持有这个预订.*；Hub 的租约视图里这个预订的设备仍被持有，没有释放$/], ['refused', 'unknown', note], ['unlisted', 'unknown', note]] as const) {
    const done = await bookingOf([], { booking_acquired: true }, (h) => { h.mcp.view = view; h.mcp.answer = notHolder; });
    assert.equal(done.code, 0, `${view}: the delivery stays what it was: ${done.stderr}`);
    assert.equal(done.answer.booking.state, state, view);
    assert.match(done.answer.booking.reason, said, view);
    assert.notEqual(String(done.answer.reply).split('\n').at(-1), '测试环境的预订已释放。', view);
    assert.doesNotMatch(String(done.answer.next), /means that it was released|shows that it was released/, `${view}: no advice that a "not the holder" answer means released`);
    assert.deepEqual(done.h.mcp.calls.map((call) => call.name), ['start_run', 'list_task_packs'], view);
  }
});

test('the two booking options exclude each other and take only yes, and --release-booking needs a booking to release; each is refused before the Hub is read', async (t) => {
  const h = await hub(); t.after(h.close); const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-')); const path = await notes(NOTES), open = await openWith({ booking_acquired: true });
  const refuse = async (name: string, extra: string[], said: RegExp, openPath = open, code = 64) => {
    const out = join(dir, name), asked = h.requests.length;
    const res = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--recompose', RECOMPOSE, '--notes', path, '--out', out, '--open', openPath, ...extra], async () => TOKEN));
    assert.equal(res.code, code, name); assert.match(res.stderr, said, name);
    await assert.rejects(readdir(out), name);
    assert.equal(h.requests.length, asked, `${name}: the Hub was not read`); assert.deepEqual(h.mcp.calls, [], name);
  };
  await refuse('both', ['--keep-booking', 'yes', '--release-booking', 'yes'], /^参数无效：--keep-booking 和 --release-booking 不能一起写：一个要保留预订，一个要释放它。只写其中一个后重试/);
  await refuse('no value', ['--keep-booking'], /^参数无效：参数写法：--hub --runs --notes --out --open 必填，--recompose --name 可选，每个只写一次；预订另有可选的 --keep-booking yes（保留）和 --release-booking yes（释放），不能一起写/);
  await refuse('bad keep', ['--keep-booking', 'true'], /^参数无效：--keep-booking 只能写 yes。要保留预订就写 --keep-booking yes，不要就不写这个选项/);
  await refuse('bad release', ['--release-booking', 'no'], /^参数无效：--release-booking 只能写 yes。要释放预订就写 --release-booking yes，不要就不写这个选项/);
  await refuse('twice', ['--keep-booking', 'yes', '--keep-booking', 'yes'], /^参数无效：参数写法：/);
  await refuse('no booking', ['--release-booking', 'yes'], /^参数无效：--release-booking 没有预订可释放：--open 的创建运行记录里没有预订的运行编号（booking）/, PLAIN_OPEN, 65);
  await refuse('mangled', [], /^参数无效：--open 里的 booking_acquired 是 "yes"，只能是 true（没有这一项就是这次编译没有自己预订测试环境）/, await openWith({ booking_acquired: 'yes' }), 65);
  await refuse('taken without a booking', [], /^参数无效：--open 说这次编译自己预订了测试环境，却没有写预订的运行编号（booking）/, await openWith({ booking_acquired: true, booking: undefined }), 65);
});

// A compile carried on by a later launch: the record names the booking of the launch that opened it, and a launch given another booking settles that one,
// by the same rules the first launch followed (whoever booked releases, keep and release as asked), and never the record's.
const OTHER_BOOKING = 'run_01yyyyyyyyyyyyyyyyyyyyyyyy';
const releaseOf = (booking: string) => ({ ...RELEASE_CALL, arguments: { ...RELEASE_CALL.arguments, predecessor: booking, parameters: { action: 'release', booking } } });
const givenBooking = (...extra: string[]) => ['--booking', OTHER_BOOKING, ...extra];

test('a launch given another booking than the record names settles both: the one the compile ran on, by what the record says, and the one it was given, by what the launch says; the reply says so without a run number', async () => {
  const released = await bookingOf(givenBooking('--booking-acquired', 'yes'), { booking_acquired: true, inventory: 'doc:doc:other-topology' });
  assert.equal(released.code, 0, released.stderr);
  assert.deepEqual(released.h.mcp.calls, [{ ...RELEASE_CALL, arguments: { ...RELEASE_CALL.arguments, inputs: { inventory: { external: 'doc:doc:other-topology' } } }, delivered: ALL_FILES }, { ...releaseOf(OTHER_BOOKING), delivered: ALL_FILES }], 'two calls, after the files were written: first the booking the compile ran on, with the inventory the compile was opened with, then the booking this launch was given, with the default one');
  assert.deepEqual(released.answer.booking, { run: OTHER_BOOKING, state: 'released' });
  assert.deepEqual(released.answer.bookings, [{ role: 'ran_on', run: BOOKING, state: 'released' }, { role: 'given', run: OTHER_BOOKING, state: 'released' }]);
  assert.deepEqual(String(released.answer.reply).split('\n').slice(-2), [String(released.answer.reply).split('\n').at(-2), '两份测试环境的预订都已释放。']);
  assert.ok(String(released.answer.reply).split('\n').at(-2)!.startsWith('交付报告：'), 'one sentence for the two, after the line of the report');
  assert.equal(released.answer.message, PLAIN_MESSAGE);
  assert.ok(![BOOKING, OTHER_BOOKING].some((run) => String(released.answer.reply).includes(run)), 'no run number in what the user reads');

  // The record says the compile took its booking itself: it is released although the launch brought the one it was given, and that one stays.
  const kept = await bookingOf(givenBooking(), { booking_acquired: true });
  assert.equal(kept.code, 0, kept.stderr);
  assert.deepEqual(kept.h.mcp.calls, [{ ...RELEASE_CALL, delivered: ALL_FILES }]);
  assert.deepEqual([kept.answer.booking, kept.answer.bookings], [{ run: OTHER_BOOKING, state: 'kept' }, [{ role: 'ran_on', run: BOOKING, state: 'released' }, { role: 'given', run: OTHER_BOOKING, state: 'kept' }]]);
  assert.deepEqual(String(kept.answer.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订已释放。', '这次启动给的测试环境预订还保留着（是您预订的）。不用时可以要求释放。']);
  assert.match(kept.answer.next, new RegExp(`^The compile did not make the booking ${OTHER_BOOKING} and has not released it`));

  // A record that does not say the compile took its booking leaves it, and the launch's own is released only when the launch took it itself.
  const mine = await bookingOf(givenBooking('--booking-acquired', 'yes'), {});
  assert.deepEqual([mine.h.mcp.calls, mine.answer.bookings], [[{ ...releaseOf(OTHER_BOOKING), delivered: ALL_FILES }], [{ role: 'ran_on', run: BOOKING, state: 'kept' }, { role: 'given', run: OTHER_BOOKING, state: 'released' }]]);
  assert.deepEqual(String(mine.answer.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订还保留着（是您预订的）。不用时可以要求释放。', '这次启动给的测试环境预订已释放。']);
  const neither = await bookingOf(givenBooking(), {});
  assert.deepEqual([neither.h.mcp.calls, String(neither.answer.reply).split('\n').at(-1)], [[], '两份测试环境的预订都还保留着（是您预订的）。不用时可以要求释放。']);

  // What the user asks for counts for both.
  const asked = await bookingOf(givenBooking('--booking-acquired', 'yes', '--keep-booking', 'yes'), { booking_acquired: true });
  assert.deepEqual([asked.h.mcp.calls, asked.answer.booking, String(asked.answer.reply).split('\n').at(-1)], [[], { run: OTHER_BOOKING, state: 'kept' }, '两份测试环境的预订都按您的要求保留。']);
  const forced = await bookingOf(givenBooking('--release-booking', 'yes'), {});
  assert.deepEqual([forced.h.mcp.calls, forced.answer.bookings.map((row: { state: string }) => row.state)], [[{ ...RELEASE_CALL, delivered: ALL_FILES }, { ...releaseOf(OTHER_BOOKING), delivered: ALL_FILES }], ['released', 'released']]);

  // A record that names no booking at all leaves the booking of this launch to settle, and a release asked for has one to release.
  const bare = await bookingOf(givenBooking('--booking-acquired', 'yes'), { booking: undefined });
  assert.deepEqual([bare.code, bare.h.mcp.calls, bare.answer.booking, bare.answer.bookings, String(bare.answer.reply).split('\n').at(-1)], [0, [{ ...releaseOf(OTHER_BOOKING), delivered: ALL_FILES }], { run: OTHER_BOOKING, state: 'released' }, [{ role: 'given', run: OTHER_BOOKING, state: 'released' }], '测试环境的预订已释放。']);
  assert.equal((await bookingOf(givenBooking('--release-booking', 'yes'), { booking: undefined })).code, 0);
});

test('a launch given the record\'s own booking leaves the record to say whether the compile took it: the launch\'s word changes nothing', async () => {
  const taken = await bookingOf(['--booking', BOOKING], { booking_acquired: true });
  assert.deepEqual([taken.h.mcp.calls, taken.answer.booking, taken.answer.bookings.length], [[{ ...RELEASE_CALL, delivered: ALL_FILES }], { run: BOOKING, state: 'released' }, 1]);
  const notTaken = await bookingOf(['--booking', BOOKING, '--booking-acquired', 'yes'], {});
  assert.deepEqual([notTaken.h.mcp.calls, notTaken.answer.booking], [[], { run: BOOKING, state: 'kept' }]);
});

test('a refused release is said for the booking it was about, with the Hub\'s reason, while the other one is settled all the same; a delivery that still has hints settles none', async () => {
  const words = '合成：Hub 拒绝释放';
  const refusal: McpAnswer = { kind: 'refused', errors: [{ code: 'LEASE_UNAVAILABLE', message: words }] };
  const refused = await bookingOf(givenBooking('--booking-acquired', 'yes'), { booking_acquired: true }, (h) => { h.mcp.answers = { [OTHER_BOOKING]: refusal }; });
  assert.equal(refused.code, 0, `the delivery stays what it was: ${refused.stderr}`);
  assert.deepEqual(refused.answer.booking, { run: OTHER_BOOKING, state: 'not_released', reason: words });
  assert.deepEqual(refused.answer.bookings, [{ role: 'ran_on', run: BOOKING, state: 'released' }, { role: 'given', run: OTHER_BOOKING, state: 'not_released', reason: words }]);
  assert.deepEqual(String(refused.answer.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订已释放。', '这次启动给的测试环境预订没有释放。请再要求释放一次，或请管理员检查。']);
  assert.match(refused.answer.next, new RegExp(`^The booking ${OTHER_BOOKING} was not released, for the reason in booking\\.reason`));
  assert.equal(refused.h.mcp.calls.length, 2, 'asked once for each booking, and not again');
  // Both refused: each is said, the record\'s first.
  const neither = await bookingOf(givenBooking('--booking-acquired', 'yes'), { booking_acquired: true }, (h) => { h.mcp.answer = refusal; });
  assert.deepEqual(neither.answer.bookings.map((row: { role: string; state: string }) => [row.role, row.state]), [['ran_on', 'not_released'], ['given', 'not_released']]);
  assert.deepEqual(String(neither.answer.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订没有释放。请再要求释放一次，或请管理员检查。', '这次启动给的测试环境预订没有释放。请再要求释放一次，或请管理员检查。']);
  assert.match(neither.answer.next, new RegExp(`^The booking ${BOOKING} was not released, .*The booking ${OTHER_BOOKING} was not released, `));

  const unfinished = { ...NOTES, [CASES[3]]: { ...NOTES[CASES[3]], round: 1 } };
  const hinted = await bookingOf(givenBooking('--booking-acquired', 'yes'), { booking_acquired: true }, undefined, unfinished);
  assert.equal(hinted.code, 65, hinted.stderr);
  assert.deepEqual([hinted.h.mcp.calls, hinted.answer.booking, hinted.answer.bookings], [[], undefined, undefined]);
  assert.ok(!/预订/.test(`${hinted.answer.reply}${hinted.answer.message}`));
});

// What the flow state records as released (item 1 of issue 381): a delivery made again from the same state finds the booking released and asks the Hub nothing.
const NOT_HOLDER: McpAnswer = { kind: 'refused', errors: [{ code: 'test-bed.not_holder', message: '你没有持有这个预订（run_01zzzzzzzzzzzzzzzzzzzzzzzz）：这次运行的血缘里没有未过期的租约行', fix: 'booking 写你自己的预订运行的编号；别人的预订不能续期或释放' }] };
const releasedIn = async (stateDir: string): Promise<string[]> => JSON.parse(await readFile(join(stateDir, 'compile-checkpoint.json'), 'utf8')).released_bookings;

test('a delivery made again from the same state does not release a booking the state records as released: the Hub is not asked, nothing is left in its call log, and the reply says it was released before', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'cc-state-')), state = join(stateDir, 'pipeline.json');
  const first = await bookingOf(['--state', state], { booking_acquired: true });
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual([first.h.mcp.calls.length, first.answer.booking], [1, { run: BOOKING, state: 'released' }]);
  assert.deepEqual(await releasedIn(stateDir), [BOOKING], 'the release is written into the checkpoint beside the state');
  assert.equal(JSON.parse(await readFile(join(stateDir, 'compile-checkpoint.json'), 'utf8')).schema, 'compile-checkpoint@1');

  // The second delivery: the Hub would answer "not the holder" (nothing is held any more), and the reply used to say "released" of it.
  for (const [name, extra] of [['as asked before', []], ['a release asked for', ['--release-booking', 'yes']], ['keeping asked for', ['--keep-booking', 'yes']]] as const) {
    const again = await bookingOf(['--state', state, ...extra], { booking_acquired: true }, (h) => { h.mcp.answer = NOT_HOLDER; h.mcp.view = 'free'; });
    assert.equal(again.code, 0, `${name}: ${again.stderr}`);
    assert.deepEqual(again.h.mcp.calls, [], `${name}: the Hub is not asked: it would refuse, and the refusal would stay in its call log`);
    assert.deepEqual([again.answer.booking, again.answer.bookings], [{ run: BOOKING, state: 'released_before' }, [{ role: 'ran_on', run: BOOKING, state: 'released_before' }]], name);
    assert.equal(String(again.answer.reply).split('\n').at(-1), '测试环境的预订之前已经释放。', `${name}: the reply says what is true`);
    assert.equal(again.answer.message, PLAIN_MESSAGE, name);
    assert.ok(!String(again.answer.reply).includes(BOOKING), name);
    assert.deepEqual(await releasedIn(stateDir), [BOOKING], `${name}: nothing new to record`);
  }

  // Of two bookings, the one the state records is not released again and the other is.
  const mixed = await bookingOf(['--state', state, ...givenBooking('--booking-acquired', 'yes')], { booking_acquired: true });
  assert.deepEqual(mixed.h.mcp.calls.map((call) => (call.arguments.parameters as { booking: string }).booking), [OTHER_BOOKING]);
  assert.deepEqual(String(mixed.answer.reply).split('\n').slice(-2), ['编译开始时用的测试环境预订之前已经释放。', '这次启动给的测试环境预订已释放。']);
  assert.deepEqual(await releasedIn(stateDir), [BOOKING, OTHER_BOOKING]);
  const both = await bookingOf(['--state', state, ...givenBooking('--booking-acquired', 'yes')], { booking_acquired: true });
  assert.deepEqual([both.h.mcp.calls, String(both.answer.reply).split('\n').at(-1)], [[], '两份测试环境的预订之前都已经释放。']);

  // A state that records nothing, a delivery that names no state, and one that still has hints ask the Hub, or leave it, as they always did.
  const fresh = await mkdtemp(join(tmpdir(), 'cc-state-'));
  const nothing = await bookingOf(['--state', join(fresh, 'pipeline.json')], { booking_acquired: true });
  assert.deepEqual([nothing.h.mcp.calls.length, nothing.answer.booking, await releasedIn(fresh)], [1, { run: BOOKING, state: 'released' }, [BOOKING]]);
  const stateless = await bookingOf([], { booking_acquired: true }, (h) => { h.mcp.answer = NOT_HOLDER; h.mcp.view = 'free'; });
  assert.deepEqual([stateless.h.mcp.calls.length, stateless.answer.booking?.state], [2, 'released'], 'without a state there is nothing to read: the Hub is asked, and its lease view says nothing is held');
  const unfinished = { ...NOTES, [CASES[3]]: { ...NOTES[CASES[3]], round: 1 } };
  const hinted = await bookingOf(['--state', join(await mkdtemp(join(tmpdir(), 'cc-state-')), 'pipeline.json')], { booking_acquired: true }, undefined, unfinished);
  assert.deepEqual([hinted.code, hinted.h.mcp.calls, hinted.answer.bookings], [65, [], undefined]);
  // A release the Hub refuses is not written down as a release.
  const kept = await mkdtemp(join(tmpdir(), 'cc-state-'));
  const refused = await bookingOf(['--state', join(kept, 'pipeline.json')], { booking_acquired: true }, (h) => { h.mcp.answer = { kind: 'refused', errors: [{ code: 'LEASE_UNAVAILABLE', message: '合成：Hub 拒绝释放' }] }; });
  assert.equal(refused.answer.booking.state, 'not_released');
  await assert.rejects(readFile(join(kept, 'compile-checkpoint.json'), 'utf8'), { code: 'ENOENT' });
});

// The generator that checked a compile is the version of the pack it was made with; a pack upgraded since cannot make its delivery again from the same state (issue 381).
const checkedBy = (plan: ReturnType<typeof planRun>, pack: string) => ({ ...plan, result: { ...(plan.result as Record<string, unknown>), locks: { ...((plan.result as { locks: Record<string, unknown> }).locks), pack } } }) as ReturnType<typeof planRun>;

test('a delivery from a compile that another version of the generator checked says so with both versions, and names the finished delivery beside it when there is one', async (t) => {
  const older = 'case-compile@3.0.1', installed = GENERATOR.replace('@', ' ');
  const h = await hub(undefined, undefined, {}, { [PLAN1]: checkedBy(plan1, older), [PLAN2]: checkedBy(plan2, older) }); t.after(h.close);
  const folder = await mkdtemp(join(tmpdir(), 'cc-delivery-')), path = await notes(NOTES);
  const said = (stderr: string) => stderr.trimEnd().split('\n');
  const refused = await run(h, path, join(folder, 'delivery-1'));
  assert.equal(refused.code, 65);
  assert.equal(said(refused.stderr).length, 1);
  assert.ok(said(refused.stderr)[0]!.startsWith(`参数无效：自动化用例 Excel 的生成工具与脚本编写所用的工具版本不符。这个工作目录里的编译是用 case-compile 3.0.1 检查的，现在装的是 ${installed}`), refused.stderr);
  await assert.rejects(readdir(join(folder, 'delivery-1')), { code: 'ENOENT' });

  // A delivery that was finished before the upgrade is still in the folder: it is named, and a delivery that was not finished is not.
  await mkdir(join(folder, 'delivery-1'), { recursive: true }); await mkdir(join(folder, 'delivery-2'), { recursive: true });
  await writeFile(join(folder, 'delivery-1', 'delivery.json'), JSON.stringify({ schema: 'case-delivery@1', incomplete: false, dispatches: [] }));
  await writeFile(join(folder, 'delivery-2', 'delivery.json'), JSON.stringify({ schema: 'case-delivery@1', incomplete: true, dispatches: [] }));
  const named = await run(h, path, join(folder, 'delivery-3'));
  assert.equal(named.code, 65);
  assert.equal(said(named.stderr).length, 1);
  assert.ok(said(named.stderr)[0]!.endsWith('；这个工作目录里已有完整的交付 delivery-1，它不受影响，可以直接用。'), named.stderr);
  // One that comes after this one in the numbering is no earlier delivery.
  const after = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  await mkdir(join(after, 'delivery-5'), { recursive: true });
  await writeFile(join(after, 'delivery-5', 'delivery.json'), JSON.stringify({ schema: 'case-delivery@1', incomplete: false, dispatches: [] }));
  const later = await run(h, path, join(after, 'delivery-4'));
  assert.equal(later.code, 65);
  assert.ok(!later.stderr.includes('已有完整的交付'), later.stderr);

  // The step that can succeed: a compile checked by the installed generator is delivered.
  const current = await hub(); t.after(current.close);
  const fresh = await run(current, path, join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'delivery-1'));
  assert.equal(fresh.code, 0, fresh.stderr);
});

test('the options that name the booking of a launch are refused before the Hub is read when they say it incoherently', async (t) => {
  const h = await hub(); t.after(h.close); const dir = await mkdtemp(join(tmpdir(), 'cc-delivery-')); const path = await notes(NOTES), open = await openWith({ booking_acquired: true });
  const refuse = async (name: string, extra: string[], said: RegExp) => {
    const out = join(dir, name), asked = h.requests.length;
    const res = await outputOf(() => main(['--hub', h.url, '--runs', `${WHOLE},${FINAL}`, '--recompose', RECOMPOSE, '--notes', path, '--out', out, '--open', open, ...extra], async () => TOKEN));
    assert.equal(res.code, 64, name); assert.match(res.stderr, said, name);
    await assert.rejects(readdir(out), name);
    assert.equal(h.requests.length, asked, `${name}: the Hub was not read`); assert.deepEqual(h.mcp.calls, [], name);
  };
  await refuse('acquired alone', ['--booking-acquired', 'yes'], /^参数无效：--booking-acquired 要和 --booking 一起写：它说的是 --booking 那份预订。写上 --booking，或不写 --booking-acquired/);
  await refuse('bad acquired', givenBooking('--booking-acquired', 'true'), /^参数无效：--booking-acquired 只能写 yes。这次启动自己预订了 --booking 的测试环境才写 --booking-acquired yes，不是就不写这个选项/);
  await refuse('no run number', ['--booking', 'nope'], /^参数无效：--booking 不是运行编号。--booking 写这次启动给的 test-bed 预订运行的编号（run_ 开头）/);
  await refuse('twice', [...givenBooking(), ...givenBooking()], /^参数无效：参数写法：/);
  await refuse('no value', ['--booking'], /^参数无效：参数写法：.*--booking 写这次启动给的预订/);
});

// A delivery written into the work folder of an earlier one: the device result it holds is that one's, and the reply says so.
const REPEAT = (name: string, earlier = 'delivery-1') => `这次没有再测试执行：${name} 沿用 ${earlier} 的测试执行结果，最近一次测试执行开始于 2026-11-08 09:04。`;
const deliverInto = (h: { url: string }, folder: string, n: number, notesPath: string, open = PLAIN_OPEN, runs = `${WHOLE},${FINAL}`) => outputOf(() => main(['--hub', h.url, '--runs', runs, '--recompose', RECOMPOSE, '--notes', notesPath, '--out', join(folder, `delivery-${n}`), '--open', open], async () => TOKEN, () => new Date('2026-11-08T08:00:00Z'), { sourceCacheDirectory: false }));

test('a delivery that holds the device runs of an earlier finished delivery says so: in the reply, at the head of the report and in the summary, naming the earliest and when the last device run began', async (t) => {
  const h = await hub(); t.after(h.close);
  const folder = await mkdtemp(join(tmpdir(), 'cc-delivery-')), open = await openWith({ booking_acquired: true }), path = await notes(NOTES);
  const first = await deliverInto(h, folder, 1, path, open);
  assert.equal(first.code, 0, first.stderr);
  assert.ok(!String(JSON.parse(first.stdout).reply).includes('没有再测试执行'), 'the first delivery of a device result says nothing of the kind');
  assert.equal(JSON.parse(await readFile(join(folder, 'delivery-1', 'delivery.json'), 'utf8')).repeats, undefined);
  assert.ok(!(await readFile(join(folder, 'delivery-1', 'delivery_report.md'), 'utf8')).includes('没有再测试执行'));

  const second = await deliverInto(h, folder, 2, path, open);
  assert.equal(second.code, 0, second.stderr);
  const lines = String(JSON.parse(second.stdout).reply).split('\n');
  assert.equal(lines[1], REPEAT('delivery-2'), 'the sentence follows the result, before the paths');
  assert.ok(lines.at(-2)!.startsWith('交付报告：'), 'the report line, then the booking sentence last, as before');
  assert.equal(lines.at(-1), '测试环境的预订已释放。');
  assert.equal(lines.filter((line) => line.includes('没有再测试执行')).length, 1, 'one sentence');
  const report = await readFile(join(folder, 'delivery-2', 'delivery_report.md'), 'utf8');
  assert.ok(report.startsWith('# 交付报告 — delivery-2\n'), report.slice(0, 40));
  assert.ok(report.split('\n## ')[0]!.split('\n').includes(REPEAT('delivery-2')), 'the head of the report says it too');
  assert.deepEqual(JSON.parse(await readFile(join(folder, 'delivery-2', 'delivery.json'), 'utf8')).repeats, { delivery: 'delivery-1', device_run_started_at: '2026-11-08T00:04:00.000Z' });
  assert.deepEqual(JSON.parse(second.stdout).booking, { run: BOOKING, state: 'released' }, 'the booking is settled as it was');

  const third = await deliverInto(h, folder, 3, path, open);
  assert.equal(third.code, 0, third.stderr);
  assert.ok(String(JSON.parse(third.stdout).reply).split('\n').includes(REPEAT('delivery-3')), 'a third delivery names the earliest one that delivered the device result, not the second');
});

test('a delivery is not said to repeat one that was not finished, one with other device runs, or one that cannot be read', async (t) => {
  const full = await hub(), only = await hub(undefined, undefined, {}, {}, [WHOLE]); t.after(full.close); t.after(only.close);
  const path = await notes(NOTES), unfinished = await notes({ ...NOTES, [CASES[3]]: { ...NOTES[CASES[3]], round: 1 } });
  const said = async (folder: string, n: number, h = full) => { const done = await deliverInto(h, folder, n, path); assert.equal(done.code, 0, done.stderr); return String(JSON.parse(done.stdout).reply).includes('没有再测试执行'); };

  const hinted = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  assert.equal((await deliverInto(full, hinted, 1, unfinished)).code, 65, 'a delivery that still had hints: its files stand, it is not a delivery handed over');
  assert.equal(JSON.parse(await readFile(join(hinted, 'delivery-1', 'delivery.json'), 'utf8')).incomplete, true);
  assert.equal(await said(hinted, 2), false);

  const smaller = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  assert.equal((await deliverInto(only, smaller, 1, path, PLAIN_OPEN, WHOLE)).code, 0);
  assert.equal(await said(smaller, 2), false, 'a device run the earlier delivery did not hold was made since');

  const strange = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  await mkdir(join(strange, 'delivery-1'), { recursive: true }); await writeFile(join(strange, 'delivery-1', 'delivery.json'), '不是 JSON');
  await mkdir(join(strange, 'delivery-2'), { recursive: true }); await writeFile(join(strange, 'delivery-2', 'delivery.json'), JSON.stringify({ schema: 'something-else@1', dispatches: [], incomplete: false }));
  await mkdir(join(strange, 'delivery-3'), { recursive: true });
  await mkdir(join(strange, 'delivery-x'), { recursive: true }); await writeFile(join(strange, 'delivery-x', 'delivery.json'), '{}');
  assert.equal(await said(strange, 4), false);
  const numbered = await mkdtemp(join(tmpdir(), 'cc-delivery-'));
  assert.equal(await said(numbered, 2), false);
  assert.equal(await said(numbered, 1), false, 'a delivery numbered before another one does not repeat the later one');
  const own = JSON.parse(await readFile(join(strange, 'delivery-4', 'delivery.json'), 'utf8'));
  assert.deepEqual([own.schema, own.repeats], ['case-delivery@1', undefined]);
});

test('the sentence of a delivery that repeats an earlier one says what it does not know: the time of the device run the Hub did not give', () => {
  assert.equal(repeatsLine('delivery-2', { delivery: 'delivery-1', startedAt: '2026-11-08T00:04:00.000Z' }), REPEAT('delivery-2'));
  assert.equal(repeatsLine('delivery-2', { delivery: 'delivery-1', startedAt: null }), '这次没有再测试执行：delivery-2 沿用 delivery-1 的测试执行结果，Hub 没有记下那次测试执行的开始时间。');
});

test('a tab inside a quote of the device output goes through the delivery as it is: the verbatim check, the log tail and delivery.json; the same quote with spaces is shown as not held', async (t) => {
  const TAB_LOG = Buffer.from('progress 10%\rprogress 100%\r\n合成日志：\t第 3 步断言\t没有命中\n');
  const verdicts = ['pass', 'fail', 'pass'];
  const jobs = { [WHOLE]: [{ ...job('a', WHOLE, PLAN1, CASES.slice(0, 3), plan1.workbook, verdicts), rows: CASES.slice(0, 3).map((item, k) => ({ item, verdict: verdicts[k], ...(verdicts[k] === 'fail' ? { evidence: { log: `src:${sha256(TAB_LOG)}` } } : {}) })) }] };
  const h = await hub(undefined, undefined, jobs, {}, undefined, false, [TAB_LOG]); t.after(h.close);
  const quoted = '第 3 步断言\t没有命中';
  const withTab = { ...NOTES, [CASES[1]]: { ...NOTES[CASES[1]], evidence: quoted, defect_candidate: { ...CANDIDATE, actual: quoted } } };
  const out = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), done = await run(h, await notes(withTab), out);
  assert.equal(done.code, 0, done.stderr);
  const row = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')).cases[1];
  assert.deepEqual([row.model_claims.evidence, row.model_claims.defect_candidate.actual], [quoted, quoted]);
  assert.ok(row.device_output.end.includes('合成日志：\t第 3 步断言\t没有命中'), 'the tail of the device log keeps its tabs');
  assert.match(await readFile(join(out, 'delivery.json'), 'utf8'), /"evidence": "第 3 步断言\\t没有命中"/, 'in the file the tab is the escape JSON gives it');
  assert.ok((await readdir(out)).includes('unsuccessful_cases.xlsx'));
  const spaced = { ...NOTES, [CASES[1]]: { ...NOTES[CASES[1]], evidence: quoted.replace('\t', ' ') } };
  const spacedDir = join(await mkdtemp(join(tmpdir(), 'cc-delivery-')), 'out'), loose = await run(h, await notes(spaced), spacedDir);
  assert.equal(loose.code, 0, loose.stderr);
  assert.equal(JSON.parse(await readFile(join(spacedDir, 'delivery.json'), 'utf8')).cases[1].evidence_unverified, true, 'the quote with spaces is not what the device printed');
});

test('finalNotes omits delivered volume cases, picks latest analysis, falls back to pipeline and returns facts without references', async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'cc-final-notes-'));
  try {
    process.chdir(dir);
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    const ret = async (d: string, verdicts: Record<string, string>, text = '步骤 1\n第 3 步断言没有命中\n运行 7\n') => {
      const rows = Object.entries(verdicts).map(([item, verdict]) => ({ item, verdict, log: join('j', 'cases', item, 'log.txt'), sessions: {} }));
      for (const row of rows) mkdirSync(join(d, 'j', 'cases', row.item), { recursive: true });
      await Promise.all(rows.map(row => writeFile(join(d, row.log), text)));
      await writeFile(join(d, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }] }));
    };
    const LINE = '第 3 步断言没有命中', rNote = { judged: '无结论：设备不认命令（模型的判断，未经确认）', cause: '设备回答未知命令', remedy: '改用手册写法', evidence: LINE };
    await writeFile('open-compile.json', JSON.stringify({ exclude: [CASES[3]] }));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN1, plan_dir: join('rework-2', 'plan-run'), open: 'open-compile.json',
      plan_history: [{ run: 'r0', dir: 'plan-run' }],
      cases: [c(0), c(1, { stage: 'excluded', excluded: 'retry 后仍停下：见 run_01aaaaaaaaaaaaaaaaaaaaaaaa 和 src:' + 'a'.repeat(64) + '\n第二行' }), c(2, { stage: 'stopped', stopped: '用例重组 5 次仍未通过' })],
    }));
    await ret(join('rework-2', 'returns-1'), { [CASES[0]]: 'pass' });
    mkdirSync('notes', { recursive: true }); mkdirSync(join('rework-2', 'notes'), { recursive: true });
    await writeFile(join('notes', '02.json'), JSON.stringify({ round: 1, cases: { [CASES[2]]: { ...rNote, round: 1, judged: '无结论：第一轮' } } }));
    await writeFile(join('rework-2', 'notes', '02.json'), JSON.stringify({ round: 2, cases: { [CASES[2]]: { ...rNote, round: 2, judged: '无结论：第二轮' } } }));
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1') });
    assert.deepEqual(made.accepted, [CASES[0]]);
    assert.equal(made.notes.cases[CASES[2]]!.judged, '无结论：第二轮');
    assert.equal(made.notes.cases[CASES[3]]!.judged, '没有得出结论：用户要求这次先不编译这条测试用例，没有测试执行。');
    assert.deepEqual(made.claims_by_program, { [CASES[1]!]: ['judged', 'cause', 'root_cause', 'remedy'], [CASES[3]!]: ['judged', 'root_cause', 'remedy'] });
    assert.equal(made.notes.cases[CASES[3]]!.root_cause, '用户要求这次不编译这条用例。');
    assert.ok(made.notes.cases[CASES[1]]!.judged.includes('（对应记录见机器资料）') && !made.notes.cases[CASES[1]]!.cause!.includes('\n'));
    await ret(join('rework-2', 'returns-1'), { [CASES[0]]: 'pass', [CASES[1]]: 'fail' }, 'progress 10%\rprogress 100%\r\n');
    const fallback = await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1') });
    assert.equal(fallback.notes.cases[CASES[1]]!.evidence, 'progress 100%');
    assert.deepEqual(fallback.claims_by_program[CASES[1]!], ['judged', 'cause', 'remedy'], 'a case that ran and has no analysis is told in the words of the program');
    const dropped = await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1'), drop: [CASES[1], CASES[2], CASES[3]] });
    assert.deepEqual([dropped.notes.cases, dropped.undelivered], [{}, []]);
    await assert.rejects(finalNotes({ state: 'open-compile.json' }), /不是流水线的状态文件/);
    const fine = readNotes(made.notes, made.undelivered.map((row) => row.autoid));
    assert.equal(Object.keys(fine.cases).length, 3);
  } finally { process.chdir(cwd); }
});

test('finalNotes stops at the latest round that ran a case on device instead of reusing a superseded earlier analysis note', async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'cc-final-notes-superseded-'));
  try {
    process.chdir(dir);
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    const ret = async (d: string, verdicts: Record<string, string>, texts: Record<string, string>) => {
      const rows = Object.entries(verdicts).map(([item, verdict]) => ({ item, verdict, log: join('j', 'cases', item, 'log.txt'), sessions: {} }));
      for (const row of rows) mkdirSync(join(d, 'j', 'cases', row.item), { recursive: true });
      await Promise.all(rows.map((row) => writeFile(join(d, row.log), texts[row.item] ?? '')));
      await writeFile(join(d, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }] }));
    };
    await writeFile('open-compile.json', JSON.stringify({ exclude: [] }));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('rework-3', 'plan-run'), open: 'open-compile.json',
      plan_history: [{ run: 'r1', dir: 'plan-run' }, { run: 'r2', dir: join('rework-2', 'plan-run') }],
      cases: [c(0), c(1), c(2)],
    }));
    // Round 2 ran CASES[0] and CASES[1] and saved notes for both.
    await ret(join('rework-2', 'returns-1'), { [CASES[0]]: 'fail', [CASES[1]]: 'fail', [CASES[2]]: 'pass' }, {
      [CASES[0]]: 'round-2 old error on 192.0.2.10\n',
      [CASES[1]]: 'round-2 retained failure on 192.0.2.11\n',
      [CASES[2]]: 'round-2 ok\n',
    });
    mkdirSync(join('rework-2', 'notes'), { recursive: true });
    await writeFile(join('rework-2', 'notes', '00.json'), JSON.stringify({
      round: 2,
      cases: { [CASES[0]]: { round: 2, judged: '无结论：第二轮旧分析', cause: '第二轮旧失败', remedy: '改配置', evidence: 'round-2 old error on 192.0.2.10' } },
    }));
    await writeFile(join('rework-2', 'notes', '01.json'), JSON.stringify({
      round: 2,
      cases: { [CASES[1]]: { round: 2, judged: '无结论：第二轮仍有效分析', cause: '第二轮未重跑', remedy: '人工核对', evidence: 'round-2 retained failure on 192.0.2.11' } },
    }));
    // Round 3 re-ran CASES[0] (without saving rework-3/notes/00.json, e.g. refused note) and CASES[2] (pass),
    // but did NOT re-run CASES[1].
    await ret(join('rework-3', 'returns-1'), { [CASES[0]]: 'fail', [CASES[2]]: 'pass' }, {
      [CASES[0]]: 'round-3 new device output exit_code=67\n',
      [CASES[2]]: 'round-3 ok\n',
    });
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-3', 'returns-1') });
    const byId = new Map(made.undelivered.map((row) => [row.autoid, row.source]));
    // CASES[0] ran in rework-3 with no rework-3 note: must NOT reuse stale rework-2 note; must fall back to pipeline with rework-3 output.
    assert.equal(byId.get(CASES[0]), 'pipeline');
    assert.equal(made.notes.cases[CASES[0]]!.evidence, 'round-3 new device output exit_code=67');
    assert.ok(!made.notes.cases[CASES[0]]!.judged.includes('第二轮旧分析'));
    // CASES[1] did NOT run in rework-3: its rework-2 note remains the latest run's analysis and must be preserved.
    assert.equal(byId.get(CASES[1]), 'analysis');
    assert.equal(made.notes.cases[CASES[1]]!.evidence, 'round-2 retained failure on 192.0.2.11');
  } finally { process.chdir(cwd); }
});

test('Batch 3 12-2 & 12-6: clarification declared_skip batching and mended supplement merge deliver cleanly', async (t) => {
  // 1) 12-2 (S12-3): declared_skip with request_kind === 'clarification' resolves missingFactOf & emits clarification_batch.
  const clarReq = { status: 'pending', claims: [], layers: [{ layer: 'static', verdict: 'inconc', reason: 'declared_skip', attribution: 'data_gap', exit: { action: 'request', audience: { user: 'usr_synthetic' }, due: '2026-11-09T00:00:00.000Z', request_kind: 'clarification' }, missing: '原始用例有歧义：期望阈值未写明' }] };
  const gClar = gapRun('recorded');
  const gEntry = gClar.plan.result.partitions.accepted[0] as Record<string, unknown>;
  for (const r of gEntry.requirements as Array<Record<string, unknown>>) Object.assign(r, { ...clarReq });
  Object.assign(gEntry, { reason: 'declared_skip', skip_reason: '原始用例有歧义：期望阈值未写明' });
  const { missingFactOf } = await import('./assemble-delivery.ts');
  const clarFact = missingFactOf({ schema: 'run-export@1', run: gClar.plan.record, result: gClar.plan.result, submission: gClar.plan.submission }, GAP, `case-${CASES[3]}`);
  assert.equal(clarFact?.request_kind, 'clarification');
  assert.match(clarFact?.missing ?? '', /原始用例有歧义：期望阈值未写明/);

  // Test full end-to-end clarification_batch output when GAP has declared_skip clarification:
  const hRecorded = await hub(undefined, undefined, {}, {}, [WHOLE, FINAL], false, [], 'recorded');
  t.after(hRecorded.close);
  // Proxy server intercepts /run-export/<GAP> to swap missing_input -> declared_skip clarification!
  const clarProxy = createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer);
    const upstream = await fetch(hRecorded.url.replace(/\/mcp$/, '') + (req.url ?? ''), { method: req.method, headers: { authorization: String(req.headers.authorization ?? '') }, body: req.method === 'POST' ? Buffer.concat(chunks) : undefined });
    let body = Buffer.from(await upstream.arrayBuffer());
    if (req.url === `/run-export/${GAP}`) {
      const obj = JSON.parse(body.toString('utf8'));
      const ent = obj.result.partitions.accepted[0];
      for (const reqRow of ent.requirements) Object.assign(reqRow, clarReq);
      ent.skip_reason = '原始用例有歧义：期望阈值未写明';
      body = Buffer.from(JSON.stringify(obj));
    }
    res.statusCode = upstream.status; res.end(body);
  });
  await new Promise<void>((resolve) => clarProxy.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => clarProxy.close(() => resolve())));
  const clarOut = join(await mkdtemp(join(tmpdir(), 'cc-clar-')), 'out');
  const clarRes = await run({ url: `http://127.0.0.1:${(clarProxy.address() as { port: number }).port}/mcp` }, await notes({ [CASES[1]]: NOTES[CASES[1]] }), clarOut, `${WHOLE},${FINAL}`);
  assert.equal(clarRes.code, 0, clarRes.stderr);
  const clarStdout = JSON.parse(clarRes.stdout);
  assert.equal(clarStdout.clarification_batch?.count, 1);
  assert.equal(clarStdout.clarification_batch?.questions[0]?.autoid, CASES[3]);
  assert.match(await readFile(join(clarOut, 'delivery_report.md'), 'utf8'), /\| 测试用例写得不明确，需要作者澄清。 \|/);

  // 2) 12-6 (S13-2): mended single-case supplement (lineageKey src:v2) merges with [WHOLE, FINAL] to deliver 3/3.
  const SUPP_PLAN = 'run_01suppplan0000000000000000', SUPP_VER = 'run_01suppver00000000000000000';
  const suppPlan = planRunFixture({ run: SUPP_PLAN, autoids: [CASES[1]], exclude: [], contract, profile, inventory, predecessor: BOOKING, recomposed: 'rec:' + '9'.repeat(64) });
  const hSupp = await hub(undefined, undefined, { [SUPP_VER]: [job('z', SUPP_VER, SUPP_PLAN, [CASES[1]], suppPlan.workbook, ['pass'])] }, { [SUPP_PLAN]: suppPlan }, [WHOLE, FINAL, SUPP_VER], false, [], 'none', 'served', { run: RECOMPOSE, items: recomposed.items.slice(0, 3) });
  t.after(hSupp.close);
  const suppOut = join(await mkdtemp(join(tmpdir(), 'cc-supp-')), 'out');
  const suppRes = await run(hSupp, await notes({}), suppOut, `${WHOLE},${FINAL},${SUPP_VER}`);
  assert.equal(suppRes.code, 0, suppRes.stderr);
  const suppJson = JSON.parse(suppRes.stdout);
  assert.deepEqual(suppJson.totals, { cases: 3, accepted: 3, failed: 0, unsettled: 0, unrun: 0 });
  const suppSummary = JSON.parse(await readFile(join(suppOut, 'delivery.json'), 'utf8'));
  // The two workbooks that passed apart are delivered as they ran, and the record names each with its test execution and the digest of its bytes.
  const apart = suppSummary.pass_volume.workbooks as Array<{ file: string; run: string; sha256: string }>, ranApart = [['case.xlsx', FINAL, sha256(plan2.workbook)], ['case-1.xlsx', SUPP_VER, sha256(suppPlan.workbook)]];
  assert.deepEqual([apart.map((one) => [one.file, one.run, one.sha256]), await Promise.all(apart.map(async (one) => sha256(await readFile(join(suppOut, one.file)))))], [ranApart, ranApart.map(([, , digest]) => digest)]);
  assert.ok((await readFile(join(suppOut, 'delivery_report.md'), 'utf8')).includes('- case.xlsx、case-1.xlsx：通过的 3 条用例分在 2 份里，每一份各执行一次，就是执行通过的文件。\n'));
  assert.equal(suppSummary.progress.compiled, 3);
  assert.equal(suppSummary.progress.delivered, 3);
});

test('where no run of all cases in one workbook passed, the workbooks that had passed before are delivered, and the report says why and which case did not pass in it', async (t) => {
  // Two batches pass, one after the other, and then all three cases run in one workbook, in which the second one fails.
  const OTHER = 'run_01otherplan000000000000000', OTHER_VER = 'run_01otherver0000000000000000', other = planRunFixture({ run: OTHER, autoids: [CASES[1]], exclude: [], contract, profile, inventory, predecessor: BOOKING, recomposed: 'rec:' + '9'.repeat(64) });
  const h = await hub(undefined, undefined, { [OTHER_VER]: [job('z', OTHER_VER, OTHER, [CASES[1]], other.workbook, ['pass'])] }, { [OTHER]: other }, [FINAL, OTHER_VER, WHOLE], false, [], 'none', 'served', { run: RECOMPOSE, items: recomposed.items.slice(0, 3) });
  t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-whole-'));
  const deliver = async (name: string, told: Parameters<typeof notes>[0], result?: 'failed') => {
    const state = join(dir, name + '.json'), out = join(dir, name);
    await writeFile(state, JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN1, plan_dir: join(dir, 'deliver-1', 'plan-run'), plan_history: [{ run: PLAN2, dir: join(dir, 'plan-run') }], recompose_run: RECOMPOSE,
      whole: { n: 3, from: 1, not_passed: 3, ...(result ? { result } : {}), apart: {}, missed: ['01'], written: [] }, ...(result ? { whole_aside: [WHOLE] } : {}), cases: CASES.slice(0, 3).map((autoid, n) => ({ k: '0' + n, autoid, stage: 'ready', whole: true, plan: { item: autoid, index: '0' + n } })),
    }));
    const done = await run(h, await notes(told), out, `${FINAL},${OTHER_VER},${WHOLE}`, undefined, ['--state', state]);
    assert.equal(done.code, 0, done.stderr);
    return { totals: JSON.parse(done.stdout).totals, summary: JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8')), report: await readFile(join(out, 'delivery_report.md'), 'utf8') };
  };
  const { totals, summary, report } = await deliver('failed', {}, 'failed');
  assert.deepEqual(totals, { cases: 3, accepted: 3, failed: 0, unsettled: 0, unrun: 0 });
  assert.deepEqual(summary.pass_volume.workbooks.map((one: { file: string; run: string; sha256: string }) => [one.file, one.run, one.sha256]), [['case.xlsx', FINAL, sha256(plan2.workbook)], ['case-1.xlsx', OTHER_VER, sha256(other.workbook)]]);
  assert.deepEqual(summary.whole_run, { runs: 3, result: 'failed', missed: [CASES[1]], set_aside: [WHOLE] });
  assert.match(report, new RegExp('把全部用例合在一起执行了 3 次，没有一次全部通过。交付的是分开执行时通过的 Excel。合在一起执行时没有通过的用例：' + CASES[1]));
  // As long as the whole is not given up, what failed in it takes the case, and the workbook it had passed in, from the delivery.
  assert.deepEqual((await deliver('under-way', { [CASES[1]]: NOTES[CASES[1]] })).totals, { cases: 3, accepted: 2, failed: 1, unsettled: 0, unrun: 0 });
});

test('assemble-delivery emits junit.xml with 1:1 count parity to delivery.json and redacts secrets / control chars / CDATA breakouts', async (t) => {
  const h = await hub(); t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-junit-delivery-'));
  const out = join(dir, 'out');
  const res = await run(h, await notes(NOTES), out);
  assert.equal(res.code, 0, res.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  const junit = await readFile(join(out, 'junit.xml'), 'utf8');
  assert.ok(summary.artifacts.includes('junit.xml'));
  assert.match(await readFile(join(out, 'delivery_report.md'), 'utf8'), /junit\.xml/);
  assert.deepEqual(summary.verdict_summary, { verdict: 'fail', counts: { none: 1, pass: 2, inconc: 0, fail: 1, error: 0 }, confirmed: 2, unconfirmed_judgments: 2 });
  assert.deepEqual(summary.cases.map((c: { verdict: string; disposition: string }) => [c.verdict, c.disposition]), [['pass', 'accepted'], ['fail', 'rejected'], ['pass', 'accepted'], ['none', 'quarantined']]);
  assert.match(junit, /tests="4" failures="1" errors="0" skipped="1"/);
  assert.match(junit, /<property name="ttcn3_pass" value="2"\/>/);
  assert.match(junit, /<property name="ttcn3_fail" value="1"\/>/);
  assert.match(junit, /<property name="ttcn3_inconc" value="0"\/>/);
  assert.match(junit, /<property name="ttcn3_error" value="0"\/>/);
  assert.match(junit, /<property name="ttcn3_none" value="1"\/>/);
  assert.match(junit, /<property name="confirmed_count" value="2"\/>/);
  assert.match(junit, /<property name="unconfirmed_count" value="2"\/>/);
  assert.match(junit, /<failure type="IEEE1044\.[^"]+"/);
  assert.match(junit, /<skipped type="none" message="缺少编写自动化用例所需的资料。"/);
  assert.equal(junit.includes(TOKEN), false, 'bearer token is never leaked into junit.xml');
});

test('junitXmlReport covers all five TTCN-3 verdicts, six IEEE 1044 anomaly codes, CDATA splitting, control-char stripping, and secret redaction', () => {
  const cases = [
    { autoid: 'c1', status: 'accepted' as const, history: [{ ordinal: 1, run: WHOLE, job: 'a', verdict: 'pass' }] },
    { autoid: 'c2', status: 'failed' as const, history: [{ ordinal: 1, run: WHOLE, job: 'b', verdict: 'fail' }], closing: 'device_defect' as const },
    { autoid: 'c3', status: 'unsettled' as const, history: [{ ordinal: 1, run: WHOLE, job: 'c', verdict: 'inconc' }], pending: ['未复核'] },
    { autoid: 'c4', status: 'unsettled' as const, history: [{ ordinal: 1, run: WHOLE, job: 'd', verdict: 'error' }], closing: 'authoring_failure' as const },
    { autoid: 'c5', status: 'unrun' as const, history: [] },
  ];
  const xml = junitXmlReport({
    name: '合成&测试"Suite',
    generatedAt: '2026-11-27 10:00',
    build: 'Fixture_Build_A',
    assembly: { cases, pass: null, unsuccessful: null, totals: { cases: 5, accepted: 1, failed: 1, unsettled: 2, unrun: 1 } },
    notes: {
      cases: {
        c2: { judged: '设备问题', remedy: '上报', attribution: 'target_side' },
        c4: { judged: '检查异常', remedy: '重评', attribution: 'transient' },
      },
    },
    originals: Object.fromEntries(cases.map((c) => [c.autoid, { title: `标题 ${c.autoid}`, lines: [] }])),
    excluded: [],
    files: { pass: null, unsuccessful: null },
    logs: {
      c2: { reference: `src:${'1'.repeat(64)}`, job: 'b', text: 'bad\u0000\u0007log ]]> token=SECRET_VALUE_999 Authorization: Bearer secret-abc-123' },
    },
    secrets: ['SECRET_VALUE_999'],
  });
  assert.match(xml, /tests="5" failures="1" errors="1" skipped="2"/);
  assert.match(xml, /<error type="IEEE1044\.INFRA\.TRANSIENT_FAULT"/);
  assert.match(xml, /<skipped type="inconc"/);
  assert.match(xml, /<skipped type="none"/);
  assert.ok(!xml.includes('\u0000') && !xml.includes('\u0007'));
  assert.ok(!xml.includes('SECRET_VALUE_999') && !xml.includes('secret-abc-123'));
  assert.ok(xml.includes(']]]]><![CDATA[>'), 'CDATA closing sequence is split cleanly');
  const seen = new Set<string>();
  for (const attr of ATTRIBUTION) {
    const out = caseAnomalyClassification({ autoid: 'cx', status: 'failed', history: [], basis: { plan_run: PLAN1, attributions: [attr], gaps: [] } }, { cases: {} });
    assert.equal(out.length, 1);
    assert.equal(out[0].label, labelOf('attribution', attr));
    seen.add(out[0].anomaly_code);
  }
  assert.equal(seen.size, ATTRIBUTION.length);
  const vs = assemblyVerdictSummary(cases, { notes: { cases: { c2: { judged: 'x', remedy: 'y' } } } });
  assert.deepEqual(vs, { verdict: 'error', counts: { none: 1, pass: 1, inconc: 1, fail: 1, error: 1 }, confirmed: 1, unconfirmed_judgments: 4 });
});

test('the verdict of a delivery follows the order of the model: a verdict takes the place of none, so cases that all passed give pass', () => {
  const passed = { autoid: 'p1', status: 'accepted' as const, history: [] };
  const unrun = { autoid: 'u1', status: 'unrun' as const, history: [] };
  const failed = { autoid: 'f1', status: 'failed' as const, history: [] };
  const notes = { notes: { cases: {} } };
  assert.deepEqual(assemblyVerdictSummary([passed], notes), { verdict: 'pass', counts: { none: 0, pass: 1, inconc: 0, fail: 0, error: 0 }, confirmed: 1, unconfirmed_judgments: 0 });
  assert.deepEqual(assemblyVerdictSummary([passed, { ...passed, autoid: 'p2' }], { notes: { cases: {} }, checkpoints: { p2: [{ expectation: 'e', literal: 'l', rationale: 'r' }] } } as never), { verdict: 'pass', counts: { none: 0, pass: 2, inconc: 0, fail: 0, error: 0 }, confirmed: 1, unconfirmed_judgments: 1 }, 'a case with a checkpoint the model chose is counted as not confirmed, and the verdict is still pass');
  assert.equal(assemblyVerdictSummary([passed, unrun], notes).verdict, 'pass', 'a case with no verdict does not take the place of one that passed; the counts show it');
  assert.deepEqual(assemblyVerdictSummary([passed, unrun], notes).counts, { none: 1, pass: 1, inconc: 0, fail: 0, error: 0 });
  assert.equal(assemblyVerdictSummary([unrun], notes).verdict, 'none');
  assert.equal(assemblyVerdictSummary([], notes).verdict, 'none');
  assert.equal(assemblyVerdictSummary([passed, failed, unrun], notes).verdict, 'fail');
});

test('finalNotes ignores notes and returns from pre-renew round directories when state.renewed is set', async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'cc-final-notes-renew-'));
  try {
    process.chdir(dir);
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    await writeFile('open-compile.json', JSON.stringify({}));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('renew-1', 'plan-run'), open: join('renew-1', 'open-compile.json'),
      plan_history: [{ run: PLAN1, dir: 'plan-run' }], renewed: 1,
      cases: [c(0), c(1, { stage: 'excluded', excluded: '续跑后这一条不放进编译' }), c(2, { stage: 'excluded', excluded: CLOSING.author_conflict })],
    }));
    mkdirSync('notes', { recursive: true });
    // One that waits for a ruling stayed out through the renewal: what the round before it showed is all there is of it.
    await writeFile(join('notes', '02.json'), JSON.stringify({ round: 1, cases: { [CASES[2]]: { judged: '作者的取值不在手册允许的范围内', cause: '手册写明了范围', remedy: '请作者确认取值', evidence: '手册原句', round: 1 } } }));
    mkdirSync('returns-1', { recursive: true });
    await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: CASES[2], verdict: 'fail' }] }] }));
    await writeFile(join('notes', '01.json'), JSON.stringify({ round: 1, cases: { [CASES[1]]: { judged: '无结论：续跑前的旧说明', cause: '旧轮次失败', remedy: '重做', evidence: '续跑前的旧引文', round: 1 } } }));
    mkdirSync(join('renew-1', 'returns-1'), { recursive: true });
    await writeFile(join('renew-1', 'returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: CASES[0], verdict: 'pass' }] }] }));
    const made = await finalNotes({ state: 'pipeline.json', returns: join('renew-1', 'returns-1') });
    assert.deepEqual(made.accepted, [CASES[0]]);
    assert.equal(made.notes.cases[CASES[1]]!.round, undefined, 'pre-renew note with round and stale evidence is ignored');
    assert.equal(made.notes.cases[CASES[1]]!.evidence, undefined);
    assert.match(made.notes.cases[CASES[1]]!.judged, /没有测试执行/);
    assert.match(made.notes.cases[CASES[2]]!.judged, /作者的取值不在手册允许的范围内/);
  } finally { process.chdir(cwd); }
});

// The report offered to leave a case out "this time". No line of scope.md says that, and what the user wrote for it brought the case back.
test('what is said of compiling a case after all is what a launch does: it takes up a decision in scope.md, a newer workflow goes on with a plan whose workbook the Hub refused, and once the delivery runs are used up nothing is taken up', async () => {
  const remedies = async (volume?: object) => {
    const dir = await mkdtemp(join(tmpdir(), 'cc-remedies-')), state = join(dir, 'pipeline.json');
    await writeFile(state, JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN1, plan_dir: join(dir, 'plan-run'), recompose_run: RECOMPOSE, recompose_dir: join(dir, 'recompose-run'), ...(volume ? { volume } : {}),
      cases: (['plan_missing', 'workbook_refused'] as const).map((stop_kind, n) => ({ k: `0${n}`, autoid: CASES[n], title: '合成用例', recompose: { index: `0${n}`, item: `n/r0${n}` }, plan: { index: `0${n}`, item: `doc:0${n}` }, stage: 'excluded', excluded: STOPS[stop_kind], stop_kind, stopped: '合成：停下时的话', attempts: { recompose: 1, write: 1 } })) }));
    const { notes: { cases } } = await finalNotes({ state });
    return [CASES[0]!, CASES[1]!].map((autoid) => cases[autoid]!.remedy);
  };
  const newer = '自动化用例写好了，问题在编译工作流：编译工作流更新以后，在同一个工作目录里再启动一次编译，这一条接着做。';
  assert.deepEqual(await remedies(), ['还需要它时，请在 scope.md 里写下您的决定，再启动一次编译。停下时的原话在 delivery.json 里。', newer]);
  assert.deepEqual(await remedies({ n: 3, result: 'failed' }), ['还需要它时，请换一个工作目录单独编译这一条。停下时的原话在 delivery.json 里。', newer]);
});

// Where every case of a compile is out, no launch opens a run under the version that is installed now, and until 2026-12-24 each ended without a report.
test('runs that another version of the generator checked and in which nothing passed are delivered with the workbooks they ran, as the work folder has them; without one, or with a pass, the delivery is refused as before', async (t) => {
  const ran = (...verdicts: string[]) => ({ [WHOLE]: [job('a', WHOLE, PLAN1, CASES.slice(0, 3), plan1.workbook, verdicts)] }), older = { [PLAN1]: checkedBy(plan1, 'case-compile@3.0.1') };
  const h = await hub(undefined, undefined, ran('fail', 'fail', 'fail'), older, [WHOLE]), passed = await hub(undefined, undefined, ran('fail', 'pass', 'fail'), older, [WHOLE]); t.after(h.close); t.after(passed.close);
  const folder = await mkdtemp(join(tmpdir(), 'cc-delivery-')), workbook = join(folder, 'merge-1', 'case.xlsx'), state = join(folder, 'pipeline.json'), path = await notes(Object.fromEntries(CASES.map((autoid) => [autoid, { judged: '合成判断', remedy: '合成修法' }])));
  await mkdir(join(folder, 'merge-1'), { recursive: true }); await writeFile(join(folder, 'merge-1', 'open-merge.json'), JSON.stringify({ schema: 'open-merge@1', plan_run: PLAN1, merge_run: WHOLE, xlsx: workbook }));
  await writeFile(state, JSON.stringify({ plan_run: PLAN1, plan_dir: join(folder, 'plan-run'), cases: CASES.map((autoid, n) => ({ k: `0${n}`, autoid, title: `合成用例 ${n}`, plan: { index: `0${n}`, item: `doc:0${n}` }, stage: 'excluded', excluded: CLOSING.author_conflict })) }));
  const deliver = (from: typeof h, out: string) => run(from, path, join(folder, out), WHOLE, undefined, ['--state', state]), refused = /自动化用例 Excel 的生成工具与脚本编写所用的工具版本不符/;
  for (const bytes of [null, Buffer.from('another workbook')]) {
    if (bytes) await writeFile(workbook, bytes);
    const without = await deliver(h, 'delivery-1');
    assert.equal(without.code, 65); assert.match(without.stderr, refused);
  }
  await writeFile(workbook, plan1.workbook);
  const half = await deliver(passed, 'delivery-1');
  assert.equal(half.code, 65); assert.match(half.stderr, refused);
  const done = await deliver(h, 'delivery-1');
  assert.equal(done.code, 0, done.stderr);
  const summary = JSON.parse(await readFile(join(folder, 'delivery-1', 'delivery.json'), 'utf8'));
  assert.deepEqual([summary.totals, summary.incomplete], [{ cases: 4, accepted: 0, failed: 3, unsettled: 0, unrun: 1 }, false]);
  assert.deepEqual((await readdir(join(folder, 'delivery-1'))).filter((name) => name.endsWith('.xlsx')), ['unsuccessful-1.xlsx']);
  assert.deepEqual(await readFile(join(folder, 'delivery-1', 'unsuccessful-1.xlsx')), Buffer.from(plan1.workbook));
  assert.ok((await readFile(join(folder, 'delivery-1', 'delivery_report.md'), 'utf8')).includes('unsuccessful-1.xlsx'));
});

test('assemble-delivery skips pre-renew successors under the same booking instead of failing on the earlier pack version', async (t) => {
  const OLD_PLAN = 'run_01oldplan00000000000000000', OLD_MERGE = 'run_01oldmerge0000000000000000';
  const oldPlan = checkedBy(planRun(OLD_PLAN, CASES.slice(0, 3), [CASES[3]]), 'case-compile@3.0.1');
  const h = await hub(
    ['pass', 'pass'],
    plan2.workbook,
    { [OLD_MERGE]: [job('o', OLD_MERGE, OLD_PLAN, CASES.slice(0, 3), oldPlan.workbook, ['pass', 'fail', 'pass'])] },
    { [OLD_PLAN]: oldPlan },
    [OLD_MERGE, WHOLE, FINAL],
  );
  t.after(h.close);
  const dir = await mkdtemp(join(tmpdir(), 'cc-renew-lineage-'));
  const statePath = join(dir, 'pipeline.json');
  await writeFile(statePath, JSON.stringify({
    schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('renew-1', 'plan-run'), open: PLAIN_OPEN,
    plan_history: [{ run: OLD_PLAN, dir: 'plan-run' }, { run: PLAN1, dir: join('renew-1', 'plan-run') }], renewed: 1,
    cases: [],
  }));
  const out = join(dir, 'delivery-1');
  const res = await run(h, await notes(NOTES), out, `${WHOLE},${FINAL}`, undefined, ['--state', statePath]);
  assert.equal(res.code, 0, res.stderr);
  const summary = JSON.parse(await readFile(join(out, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary.dispatches.map((d: { run: string }) => d.run), [WHOLE, FINAL], 'pre-renew merge run under the same booking is excluded by state.renewed');

  // Even without --state, an older versioned pack under the same booking is skipped when primaryMeta carries a versioned pack.
  const oldVersioned = { ...oldPlan, record: { ...oldPlan.record, pack: 'case-compile@3.0.1' } };
  const currentPlan1 = { ...plan1, record: { ...plan1.record, pack: 'case-compile@9.9.9' } };
  const currentPlan2 = { ...plan2, record: { ...plan2.record, pack: 'case-compile@9.9.9' } };
  const hVersioned = await hub(
    ['pass', 'pass'],
    plan2.workbook,
    { [OLD_MERGE]: [job('o', OLD_MERGE, OLD_PLAN, CASES.slice(0, 3), oldPlan.workbook, ['pass', 'fail', 'pass'])] },
    { [OLD_PLAN]: oldVersioned, [PLAN1]: currentPlan1, [PLAN2]: currentPlan2 },
    [OLD_MERGE, WHOLE, FINAL],
  );
  t.after(hVersioned.close);
  const out2 = join(dir, 'delivery-2');
  const res2 = await run(hVersioned, await notes(NOTES), out2, `${WHOLE},${FINAL}`);
  assert.equal(res2.code, 0, res2.stderr);
  const summary2 = JSON.parse(await readFile(join(out2, 'delivery.json'), 'utf8'));
  assert.deepEqual(summary2.dispatches.map((d: { run: string }) => d.run), [WHOLE, FINAL], 'pre-renew older-pack successor under the same booking is excluded by primaryPack');
});

test('finalNotes does not inherit an older round failure analysis once a newer round ran the case on a device without a note', async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'cc-final-notes-stop-at-device-round-'));
  process.chdir(dir);
  try {
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    await writeFile('open-compile.json', JSON.stringify({}));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1',
      plan_run: PLAN2,
      plan_dir: 'plan-run',
      open: 'open-compile.json',
      rework_history: [{ round: 1, returns: 'returns-1', plan_run: PLAN1 }],
      cases: [c(0), c(1)],
    }));
    mkdirSync('notes', { recursive: true });
    await writeFile(join('notes', '01.json'), JSON.stringify({
      round: 1,
      cases: {
        [CASES[1]]: {
          judged: '没有得出结论：第 1 轮失败分析',
          cause: '第 1 轮命令参数不对',
          remedy: '第 2 轮改写参数',
          evidence: 'ROUND1_ONLY_LINE',
          round: 1,
        },
      },
    }));
    mkdirSync(join('returns-1', 'job01', CASES[1]), { recursive: true });
    await writeFile(join('returns-1', 'job01', CASES[1], 'log.txt'), 'ROUND1_ONLY_LINE\n');
    await writeFile(join('returns-1', 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{ outcome: 'effective', rows: [{ item: CASES[0], verdict: 'pass' }, { item: CASES[1], verdict: 'fail', log: join('job01', CASES[1], 'log.txt') }] }],
    }));
    mkdirSync(join('rework-1', 'returns-2', 'job02', CASES[1]), { recursive: true });
    await writeFile(join('rework-1', 'returns-2', 'job02', CASES[1], 'log.txt'), 'ROUND2_FRESH_LINE\n');
    await writeFile(join('rework-1', 'returns-2', 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{ outcome: 'effective', rows: [{ item: CASES[0], verdict: 'pass' }, { item: CASES[1], verdict: 'fail', log: join('job02', CASES[1], 'log.txt') }] }],
    }));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1',
      plan_run: PLAN2,
      plan_dir: join('rework-1', 'plan-run'),
      open: 'open-compile.json',
      rework_history: [
        { round: 1, returns: 'returns-1', plan_run: PLAN1 },
        { round: 2, returns: join('rework-1', 'returns-2'), plan_run: PLAN2 },
      ],
      cases: [c(0), c(1)],
    }));
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-1', 'returns-2') });
    assert.equal(made.notes.cases[CASES[1]]!.evidence, 'ROUND2_FRESH_LINE', 'uses latest device round evidence instead of stale round-1 note');
    assert.equal(made.undelivered.find((row) => row.autoid === CASES[1])?.source, 'pipeline');
  } finally {
    process.chdir(cwd);
  }
});

test('finalNotes tells how a case ended: by its last analysis, by an earlier one where the last run came to nothing, by the check that sent its rework back, and by what the runner did not hand back', async () => {
  const cwd = process.cwd(), said = '计划自检没有通过：02.json failed local checks';
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-final-notes-ends-')));
  try {
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'excluded', attempts: { recompose: 1, write: 1 }, ...extra });
    const ret = async (d: string, rows: Array<{ item: string; verdict: string; text?: string }>) => {
      for (const row of rows) { mkdirSync(join(d, 'j', row.item), { recursive: true }); if (row.text !== undefined) await writeFile(join(d, 'j', row.item, 'log.txt'), row.text); }
      await writeFile(join(d, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: rows.map(({ item, verdict, text }) => ({ item, verdict, log: text === undefined ? null : join('j', item, 'log.txt'), sessions: {} })) }] }));
    };
    const keep = async (round: string, n: number, note: Record<string, unknown>) => { mkdirSync(join(round, 'notes'), { recursive: true }); await writeFile(join(round, 'notes', `0${n}.json`), JSON.stringify({ round: note.round, cases: { [CASES[n]!]: note } })); };
    const conflict = { author: '作者写的一句原话', manual: '手册里的一句原话', reference: `tree:${'a'.repeat(64)}/manual/x@${'b'.repeat(64)}` };
    await writeFile('open-compile.json', JSON.stringify({}));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('rework-2', 'plan-run'), plan_history: [{ run: PLAN1, dir: 'plan-run' }], open: 'open-compile.json',
      cases: [c(0, { stage: 'ready' }), c(1, { excluded: '交付用的测试执行第 1 次没有得出结论' }), c(2, { excluded: STOPS.plan_refused, stopped: said, stop_kind: 'plan_refused' }), c(3, { excluded: '测试执行 3 轮仍未通过' })],
    }));
    await ret('returns-1', [{ item: CASES[0], verdict: 'fail', text: 'a\n' }, { item: CASES[1], verdict: 'fail', text: 'FIRST\n' }, { item: CASES[2], verdict: 'fail', text: 'b\n' }, { item: CASES[3], verdict: 'inconc' }]);
    await ret(join('rework-2', 'returns-1'), [{ item: CASES[0], verdict: 'pass', text: 'ok\n' }, { item: CASES[1], verdict: 'inconc', text: 'SECOND\n' }, { item: CASES[3], verdict: 'inconc' }]);
    await keep('.', 0, { round: 1, judged: '设备没有按手册回答（模型的判断，未经确认）', remedy: '换一种查询', attribution: 'target_side' });
    await keep('.', 1, { round: 1, judged: '测试用例与手册冲突（模型的判断，未经确认）', cause: '设备拒绝', remedy: '由作者裁定', evidence: 'FIRST', author_conflict: conflict });
    await keep('.', 2, { round: 1, judged: '命令写错（模型的判断，未经确认）', cause: '设备拒绝了命令', remedy: '改写命令', evidence: 'b' });
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1') }), of = (n: number) => made.notes.cases[CASES[n]!]!;
    assert.match(of(1).judged, /^没有得出结论：最近一次测试执行没有得到可用的结果。第 1 轮测试执行未通过，当时的失败分析：测试用例与手册冲突/);
    assert.deepEqual([of(1).author_conflict, of(1).evidence], [conflict, undefined], 'the claim is checked by its own quotes; the passage belongs to the output of round 1');
    // People read a sentence of ours; what the tool said goes to delivery.json.
    assert.ok(of(2).judged.startsWith('没有得出结论：重新编写时停在编写和检查，没有再次测试执行。') && of(2).judged.includes(`${STOPS.plan_refused}。模型对上一轮测试执行的失败分析：命令写错`), of(2).judged);
    assert.ok(of(2).cause!.endsWith(STOPS.plan_refused), of(2).cause);
    assert.deepEqual(made.stopped, { [CASES[2]!]: { kind: 'plan_refused', said } });
    assert.deepEqual(made.claims_by_program, { [CASES[2]!]: ['judged', 'cause', 'root_cause'], [CASES[3]!]: ['judged', 'cause', 'root_cause', 'remedy'] }, 'an analysis, also one of an earlier round, is a model\'s; what the program adds to it is not');
    assert.match(of(3).judged, /写好了并交付测试执行 2 次，都没有交回设备输出/);
    // One that passed in its last run and left afterwards: its reason, and not that its workbook did not pass.
    const kept = await readFile('pipeline.json', 'utf8'), unsent = '测试执行没有发到设备（合成：环境条件未满足）', leaves = JSON.parse(kept);
    Object.assign(leaves.cases[0], { stage: 'excluded', excluded: unsent }); await writeFile('pipeline.json', JSON.stringify(leaves));
    const left = (await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1') })).notes.cases[CASES[0]!]!;
    assert.deepEqual([left.judged, left.cause], [`没有得出结论：这条在最近一次测试执行里通过，之后没有放进交付。原因（取自编译流水线的记录）：${unsent}`, `最近一次测试执行通过，之后没有放进交付：${unsent}`]);
    await writeFile('pipeline.json', kept);
    const whole = await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1'), drop: [CASES[0]] });
    assert.deepEqual(whole.suspected, { [CASES[0]]: [{ round: 1, judged: '设备没有按手册回答（模型的判断，未经确认）' }] }, 'a delivered case whose earlier failure was laid on the device is named for its author');
    const state = JSON.parse(await readFile('pipeline.json', 'utf8'));
    // An earlier pack left the case out with the words of the tool, and recorded no kind.
    await writeFile('pipeline.json', JSON.stringify({ ...state, cases: state.cases.map((row: { stopped?: string }) => (row.stopped === undefined ? row : { ...row, excluded: said, stop_kind: undefined })) }));
    assert.ok(!(await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1') })).notes.cases[CASES[2]!]!.judged.includes('local checks'));
    await writeFile('pipeline.json', JSON.stringify({ ...state, renewed: 1 }));
    assert.deepEqual((await finalNotes({ state: 'pipeline.json', returns: join('rework-2', 'returns-1'), drop: [CASES[0]] })).suspected, whole.suspected, 'also when that round ran under an earlier pack');
    await writeFile('pipeline.json', JSON.stringify(state));
    assert.equal(Object.keys(readNotes(made.notes, made.undelivered.map((row) => row.autoid)).cases).length, 3 + (made.undelivered.some((row) => row.autoid === CASES[0]) ? 1 : 0));
  } finally { process.chdir(cwd); }
});

test('finalNotes quotes the output of the round that ran a case when the newest round holds only the row of the case that an earlier case kept from running', async () => {
  const cwd = process.cwd();
  const dir = await mkdtemp(join(tmpdir(), 'cc-final-notes-not-executed-row-'));
  process.chdir(dir);
  try {
    const { mkdirSync } = await import('node:fs');
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    await writeFile('open-compile.json', JSON.stringify({}));
    mkdirSync(join('returns-1', 'job01', CASES[1]), { recursive: true });
    await writeFile(join('returns-1', 'job01', CASES[1], 'log.txt'), 'ROUND1_RAN_LINE\n');
    await writeFile(join('returns-1', 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{ outcome: 'effective', rows: [{ item: CASES[0], verdict: 'pass' }, { item: CASES[1], verdict: 'fail', log: join('job01', CASES[1], 'log.txt') }] }],
    }));
    // Round 2: the first case failed and the runner aborted the workbook, so the second case did not run. The downloader writes its row
    // as verdict none with not_executed, no log and no sessions, and assembly leaves such a row out of the history of the case.
    mkdirSync(join('rework-1', 'returns-2', 'job02', CASES[0]), { recursive: true });
    await writeFile(join('rework-1', 'returns-2', 'job02', CASES[0], 'log.txt'), 'ROUND2_ABORT_LINE\n');
    await writeFile(join('rework-1', 'returns-2', 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{ outcome: 'effective', rows: [
        { item: CASES[0], verdict: 'fail', log: join('job02', CASES[0], 'log.txt'), sessions: {} },
        { item: CASES[1], verdict: 'none', not_executed: { reason: '合成：前一条测试用例中止了整份自动化用例 Excel', next_action: '合成：修正前一条后重新测试执行', aborted_by: { item: CASES[0], step: 3 } }, log: null, sessions: {} },
      ] }],
    }));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1',
      plan_run: PLAN2,
      plan_dir: join('rework-1', 'plan-run'),
      plan_history: [{ run: PLAN1, dir: 'plan-run' }, { run: PLAN2, dir: join('rework-1', 'plan-run') }],
      open: 'open-compile.json',
      cases: [c(0), c(1)],
    }));
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-1', 'returns-2') });
    assert.equal(made.undelivered.find((row) => row.autoid === CASES[1])?.source, 'pipeline');
    assert.equal(made.notes.cases[CASES[0]]!.evidence, 'ROUND2_ABORT_LINE', 'the case that aborted the workbook is quoted from round 2');
    assert.equal(made.notes.cases[CASES[1]]!.evidence, 'ROUND1_RAN_LINE', 'the case ran once, in round 1: its note quotes that output, which assembly checks against the last test execution of the case');
  } finally {
    process.chdir(cwd);
  }
});

test('finalNotes says what kept a case from a result where no analysis does: what the runner did not send or hand back is a fault of the compile, a workbook that did not get to the environment is none', async () => {
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-final-notes-ends-')));
  try {
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'excluded', excluded: '合成：不放进编译', attempts: { recompose: 1, write: 1 }, ...extra });
    const back = async (dir: string, rows: object[]) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }] })); };
    const plan = async (dir: string, n: number, line: string) => { await mkdir(join(dir, 'plans-1'), { recursive: true }); await writeFile(join(dir, 'plans-1', `0${n}.json`), JSON.stringify({ item: 'doc:0' + n, slots: { plan: [{ data: { steps: [{ object: 'dut0', method: 'cmd_config', args: [line], keywords: {} }] } }] } })); };
    await writeFile('open-compile.json', JSON.stringify({}));
    await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('rework-1', 'plan-run'), open: 'open-compile.json', plan_history: [{ run: PLAN1, dir: 'plan-run' }], cases: [c(0), c(1), c(2), c(3)] }));
    await writeFile('diag.txt', '合成：执行器的诊断');
    await back('returns-1', [{ item: CASES[0]!, verdict: 'inconc' }, { item: CASES[1]!, verdict: 'inconc', sessions: { 'diag-2.txt': 'diag.txt' } }, { item: CASES[2]!, verdict: 'pass', log: 'log.txt' }]);
    await writeFile(join('returns-1', 'diag.txt'), '合成：执行器的诊断'); await writeFile(join('returns-1', 'log.txt'), '合成输出');
    await back(join('rework-1', 'returns-1'), [{ item: CASES[2]!, verdict: 'fail', log: 'log.txt' }]); await writeFile(join('rework-1', 'returns-1', 'log.txt'), '合成输出');
    await plan('.', 2, 'x'); await plan('rework-1', 2, 'x');
    const made = await finalNotes({ state: 'pipeline.json', returns: join('rework-1', 'returns-1') }), fault = { by: 'program', compile_fault: true };
    assert.deepEqual(CASES.map((autoid) => [made.notes.cases[autoid!]!.root_cause, made.ended[autoid!]]), [['执行器没有交回设备输出。', fault], [RECORDED_CAUSE.not_sent, fault], [undefined, undefined], ['测试环境没有准备好，用例没有执行。', { by: 'program' }]]);
    assert.deepEqual(made.passed_too, { [CASES[2]!]: { failed: join('rework-1', 'returns-1'), passed: 'returns-1', log: join('returns-1', 'log.txt') } }, 'the plan it failed with had passed in the round before');
  } finally {
    process.chdir(cwd);
  }
});

test('three runs whose commands the executor refused are told with what it wrote and with the analysis of such a run; a run that read the output of other commands counts as one without a result', async () => {
  const cwd = process.cwd(); process.chdir(await mkdtemp(join(tmpdir(), 'cc-final-notes-refused-')));
  try {
    const gave_up = '自动化用例里有执行器不执行的命令，3 次都没有得到这条用例的结果', c = (n: number, extra: Record<string, unknown>) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'excluded', attempts: { recompose: 1, write: 1 }, ...extra });
    await writeFile('open-compile.json', '{}');
    await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN1, plan_dir: 'plan-run', open: 'open-compile.json', cases: [c(0, { gave_up, excluded: gave_up, unsent_rounds: 3 }), c(1, { gave_up, excluded: gave_up, unsent_rounds: 3 }), c(2, { gave_up: 'x', excluded: 'x', misread_rounds: 3 })] }));
    await mkdir(join('returns-1'), { recursive: true }); await mkdir('notes', { recursive: true });
    const sent = { progress: [{ command_sha256: 'a', sent_sha256: 'b' }] };
    await writeFile(join('returns-1', 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [0, 1].map((n) => ({ item: CASES[n], verdict: 'inconc', execution_contexts: sent, sessions: { 'diag-35.txt': 'diag.txt' } })).concat([{ item: CASES[2], verdict: 'fail', misread: ['host0: ls'] } as never]) }] }));
    await writeFile(join('returns-1', 'diag.txt'), 'row=35\nunpaired_material: certificate without its key\n');
    await writeFile(join('notes', '00.json'), JSON.stringify({ cases: { [CASES[0]!]: { judged: '合成分析', cause: '合成', root_cause: '先导入了证书，后导入私钥。', remedy: '合成的改法', attribution: 'producer_error', round: 1 } } }));
    const made = await finalNotes({ state: 'pipeline.json', returns: 'returns-1' }), of = (n: number) => made.notes.cases[CASES[n]!]!;
    assert.deepEqual([of(0).root_cause, of(0).remedy, made.ended[CASES[0]!]], ['先导入了证书，后导入私钥。', '合成的改法', { by: 'model', compile_fault: true }]);
    assert.deepEqual([of(1).root_cause, made.ended[CASES[1]!]], [RECORDED_CAUSE.not_sent, { by: 'program', compile_fault: true }]);
    for (const n of [0, 1]) assert.ok(of(n).cause!.includes('执行器写的原因：row=35; unpaired_material: certificate without its key') && !JSON.stringify(of(n)).includes('没有发到设备'), of(n).cause);
    assert.deepEqual([of(2).root_cause, made.runs[CASES[2]!]], [RECORDED_CAUSE.misread, { ran: 0, failed: 0, open: 1 }]);
  } finally { process.chdir(cwd); }
});

test('the reply says that the delivered cases passed in one test execution, or in how many workbooks they are and why', () => {
  const cases = [{ autoid: CASES[0], status: 'accepted' as const, history: [] }];
  const input = { name: 'delivery-final', generatedAt: '2026-12-20 12:00', build: null, assembly: { cases, pass: null, unsuccessful: null, totals: { cases: 1, accepted: 1, failed: 0, unsettled: 0, unrun: 0 } }, notes: { cases: {} }, originals: {}, excluded: [], files: { pass: { sha256: 'a'.repeat(64) }, unsuccessful: null }, logs: {} };
  const lines = replyText('/out', ['case.xlsx', 'delivery_report.md'], cases, input).split('\n');
  assert.equal(lines[lines.indexOf('自动化用例 Excel：/out/case.xlsx') + 1], '1 条在同一次测试执行里全部通过。');
  assert.ok(replyText('/out', ['case.xlsx', 'case-1.xlsx', 'delivery_report.md'], cases, { ...input, whole: '合成的原因。' }).includes('\n通过的 1 条用例分在 2 份里，每一份各执行一次。合成的原因。\n'));
});

test('of a case the workbook of the last run in which it did not pass is the one beside its round that the job names, also from before a renewal, and none where that file is not there', async () => {
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-kept-books-')));
  try {
    const back = async (dir: string, run: string, book: string, rows: Array<[item: number, verdict: string]>) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', run, jobs: [{ outcome: 'effective', job: 'job-' + run, plan_run: 'plan-' + run, workbook_sha256: sha256(Buffer.from(book)), rows: rows.map(([n, verdict]) => ({ item: CASES[n], verdict, ...(verdict === 'none' ? { not_executed: { reason: '合成' } } : {}) })) }] })); };
    const merged = async (dir: string, book: string) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'case.xlsx'), book); };
    // The third passed later, with another plan than the one that failed.
    await back(join('older', 'returns-1'), 'r1', 'one', [[0, 'fail'], [1, 'fail'], [2, 'fail']]); await merged(join('older', 'merge-1'), 'one');
    await back(join('newer', 'returns-1'), 'r2', 'two', [[0, 'fail'], [1, 'none'], [2, 'pass']]); await merged(join('newer', 'merge-1'), 'refused'); await merged(join('newer', 'merge-2'), 'two');
    // The job of the newest run was lost: its rows have no verdict and nothing that kept them from running. Its plan of the first had passed in others.
    await back(join('newest', 'returns-1'), 'r4', 'four', [[0, 'inconc'], [1, 'inconc']]); await merged(join('newest', 'merge-1'), 'four'); { const file = join('newest', 'returns-1', 'index.json'), index = JSON.parse(await readFile(file, 'utf8')); index.jobs[0].outcome = 'unknown'; index.jobs[0].rows[0].verdict = 'none'; await writeFile(file, JSON.stringify(index)); }
    await back(join('newer', 'returns-1-b2'), 'r3', 'three', [[3, 'fail']]); await merged(join('newer', 'merge-1-b2'), 'another');
    const books = await keptBooks(['newest', 'newer', 'older'], CASES);
    assert.deepEqual(books.map(({ autoid, run, job, plan_run, bytes }) => [CASES.indexOf(autoid), run, job, plan_run, Buffer.from(bytes).toString()]), [[0, 'r2', 'job-r2', 'plan-r2', 'two'], [1, 'r1', 'job-r1', 'plan-r1', 'one'], [2, 'r1', 'job-r1', 'plan-r1', 'one']]);
  } finally { process.chdir(cwd); }
});

test('finalNotes tells of the runs before a renewal for a case that has not run since: how often it ran and its last analysis, without the round and the quote of output the delivery does not hold', async () => {
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-final-notes-before-renewal-')));
  try {
    const c = (n: number, extra: Record<string, unknown> = {}) => ({ k: '0' + n, autoid: CASES[n]!, title: `合成用例 0${n}`, recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'ready', attempts: { recompose: 1, write: 1 }, ...extra });
    const back = async (dir: string, rows: Array<{ item: string; verdict: string; not_executed?: object }>) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows }] })); };
    const analysed = async (dir: string, n: number, note: Record<string, unknown>) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, `0${n}.json`), JSON.stringify({ round: note.round, cases: { [CASES[n]!]: note } })); };
    await writeFile('open-compile.json', JSON.stringify({}));
    await writeFile('pipeline.json', JSON.stringify({
      schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('renew-1', 'plan-run'), open: 'open-compile.json', plan_history: [{ run: PLAN1, dir: 'plan-run' }, { run: 'run_x', dir: join('rework-2', 'plan-run') }], renewed: 2,
      cases: [c(0), c(1, { stage: 'excluded', excluded: CLOSING.author_conflict }), c(2, { stage: 'excluded', excluded: '合成：不放进编译' }), c(3, { stage: 'excluded', excluded: STOPS.plan_missing, stopped: '合成：没有写出新的计划', stop_kind: 'plan_missing' })],
    }));
    await back('returns-1', CASES.slice(0, 3).map((item) => ({ item: item!, verdict: 'fail' })));
    // The third was in this workbook too, and an earlier case ended it: the device was sent nothing of it, which is no run.
    await back(join('rework-2', 'returns-1'), [{ item: CASES[0]!, verdict: 'pass' }, { item: CASES[1]!, verdict: 'fail' }, { item: CASES[2]!, verdict: 'none', not_executed: { reason: '合成' } }, { item: CASES[3]!, verdict: 'fail' }]);
    await back(join('renew-1', 'returns-1'), [{ item: CASES[0]!, verdict: 'pass' }]);
    await analysed('notes', 0, { round: 1, judged: '设备没有按手册回答', remedy: '换一种查询', attribution: 'target_side' });
    await analysed('notes', 2, { round: 1, judged: '命令写错', remedy: '改写', evidence: 'OLD' });
    await analysed(join('rework-2', 'notes'), 1, { round: 2, judged: '作者的取值与手册冲突', remedy: '由作者裁定', evidence: 'OLD' });
    await analysed(join('rework-2', 'notes'), 3, { round: 2, judged: '断言取不到', remedy: '改写', evidence: 'OLD', attribution: 'producer_error', author_conflict: { author: 'a', manual: 'm', reference: 'tree:x' } });
    const made = await finalNotes({ state: 'pipeline.json', returns: join('renew-1', 'returns-1') }), ruled = made.notes.cases[CASES[1]!]!, out = made.notes.cases[CASES[2]!]!, unwritten = made.notes.cases[CASES[3]!]!;
    assert.deepEqual(made.ran_before, { [CASES[1]!]: 2, [CASES[2]!]: 1, [CASES[3]!]: 1 });
    assert.deepEqual([made.runs, made.ends], [{ [CASES[1]!]: { ran: 2, failed: 2 }, [CASES[2]!]: { ran: 1, failed: 1 }, [CASES[3]!]: { ran: 1, failed: 1 } }, { [CASES[1]!]: 'author_conflict' }], 'rounds are left to the third and the fourth, and nothing has ended them');
    assert.deepEqual(made.claims_by_program, { [CASES[2]!]: ['judged', 'cause'], [CASES[3]!]: ['judged', 'cause', 'root_cause'] }, 'the next step they show is that of the last analysis');
    assert.deepEqual([out.root_cause, unwritten.root_cause], [undefined, '没有写出自动化用例。'], 'only what stopped a case is said for it');
    // Its writer left no plan after the renewal. A round this delivery does not hold would keep it from ever being complete.
    assert.match(unwritten.judged, /重新编写时停在编写和检查，没有再次测试执行。停下的原因（取自编译流水线的记录）：编写没有交出新的自动化用例。模型对上一轮测试执行的失败分析：断言取不到/);
    assert.deepEqual([unwritten.round, unwritten.evidence, unwritten.author_conflict, unwritten.attribution], [undefined, undefined, undefined, 'producer_error']);
    // The reader is sent to delivery.json for the words of a stop only where somebody stopped the case.
    await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: 'plan-run', open: 'open-compile.json', cases: [c(0, { stage: 'excluded', excluded: '合成：不放进编译' }), c(1, { stage: 'excluded', excluded: STOPS.plan_missing, stopped: '合成', stop_kind: 'plan_missing' })].map((row) => ({ ...row, autoid: 'x' + row.autoid })) }));
    const never = await finalNotes({ state: 'pipeline.json' });
    assert.deepEqual([0, 1].map((n) => never.notes.cases['x' + CASES[n]]!.remedy.includes('delivery.json')), [false, true]);
    assert.deepEqual([ruled.judged, ruled.round, ruled.evidence], ['作者的取值与手册冲突', undefined, undefined], 'the analysis a ruling rests on stays as it is');
    assert.match(out.judged, /升级编译工作流以前测试执行过 1 次，升级以后没有再测试执行。停下的原因（取自编译流水线的记录）：合成：不放进编译。当时模型的失败分析：命令写错/);
    assert.deepEqual([out.round, out.evidence], [undefined, undefined]);
    assert.deepEqual(made.suspected, { [CASES[0]!]: [{ round: 1, judged: '设备没有按手册回答' }] }, 'a delivered case whose failure was laid on the device before the renewal is named too');
  } finally { process.chdir(cwd); }
});

// The delivery of 25344 on 2026-12-25: "没有通过 0 条，这次没有执行 20 条" of 20 cases that had each failed on the device before a renewal, with the files that three of them had passed in among those of the cases that did not pass.
test('a case that has not run since a renewal is reported by how it ended, with how often it ran and did not pass', async () => {
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), 'cc-ends-before-renewal-')));
  try {
    const used = '测试执行 3 轮仍未通过（最后一轮判定：未通过）', titles = ['甲', '乙', '丙', '丁'], expected = '状态为 up', c = (n: number, extra: Record<string, unknown>) => ({ k: '0' + n, autoid: CASES[n]!, title: titles[n], recompose: { index: '0' + n, item: 'n/r0' + n }, plan: { index: '0' + n, item: 'doc:0' + n }, stage: 'excluded', attempts: { recompose: 1, write: 1 }, ...extra });
    const back = async (dir: string, verdicts: string[], says: string) => { await mkdir(dir, { recursive: true }); for (const n of verdicts.keys()) await writeFile(join(dir, `${n}.txt`), `show widget\n${says} ${n}\n`); await writeFile(join(dir, 'index.json'), JSON.stringify({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: verdicts.map((verdict, n) => ({ item: CASES[n]!, verdict, log: `${n}.txt` })) }] })); };
    const blamed = async (n: number, actual: string, over: Record<string, unknown> = {}, notes = join('rework-2', 'notes')) => { await mkdir(notes, { recursive: true }); await writeFile(join(notes, `0${n}.json`), JSON.stringify({ round: 1, cases: { [CASES[n]!]: { judged: '合成', remedy: '合成', root_cause: `设备没有报告状态 ${n}。`, attribution: 'target_side', defect_candidate: { repro: '合成', expected, actual }, ...over } } })); };
    await writeFile('open-compile.json', '{}');
    await writeFile('pipeline.json', JSON.stringify({ schema: 'compile-pipeline@1', plan_run: PLAN2, plan_dir: join('renew-1', 'plan-run'), open: 'open-compile.json', plan_history: [{ run: PLAN1, dir: 'plan-run' }, { run: 'run_x', dir: join('rework-2', 'plan-run') }], renewed: 2,
      cases: [c(0, { excluded: used, gave_up: used, device_rounds: 3 }), c(1, { excluded: used, gave_up: used, device_rounds: 2, unwritten_rounds: 1 }), c(2, { excluded: '设备缺陷：同一份执行 10 次，3 次没有转发。' }), c(3, { excluded: CONFLICT_CLOSINGS_BEFORE[2] })] }));
    await back('returns-1', ['fail', 'fail', 'fail', 'fail'], 'state down'); await back(join('rework-2', 'returns-1'), ['pass', 'fail', 'pass', 'fail'], 'state up');
    // That their rounds are used up shows no defect, whatever their analyses laid on the device.
    await blamed(0, 'state down 0', {}, join('renew-1', 'notes')); await blamed(1, 'state\ngone'); await blamed(2, 'state down 2'); await blamed(3, 'x', { attribution: 'author_input', root_cause: '测试用例要 60，规格书写的是 61。', defect_candidate: undefined });
    const made = await finalNotes({ state: 'pipeline.json' }), written = '同一份执行 10 次，3 次没有转发。';
    assert.deepEqual(made.ends, { [CASES[0]!]: 'authoring_failure', [CASES[1]!]: 'authoring_failure', [CASES[3]!]: 'author_conflict' });
    const cases = asCounted(closeUnrun(CASES.slice(0, 4).map((autoid, n) => ({ autoid: autoid!, status: 'unrun' as const, history: [], ran_before: made.ran_before[autoid!]!, runs: made.runs[autoid!]!, ...(n === 2 ? { written } : {}) })), {}, made.notes, undefined, new Set(CASES.slice(0, 4) as string[]), {}, made.unsupported, { [CASES[2]!]: null }, made.ends).cases);
    const input: ReportInput = { name: 'synthetic', generatedAt: '2026-12-25 15:00', build: null, notes: made.notes, excluded: [], logs: {}, originals: Object.fromEntries(CASES.slice(0, 4).map((autoid, n) => [autoid!, { title: titles[n]!, lines: [] }])), assembly: { cases, pass: null, unsuccessful: null, totals: totalsOf(cases) }, files: { pass: null, unsuccessful: null } };
    assert.deepEqual(input.assembly.totals, { cases: 4, accepted: 0, failed: 4, unsettled: 0, unrun: 0 }, 'they ran, and did not pass');
    const report = deliveryReport(input), head = '| 编号 | 标题 | 原因 | 执行次数 |\n| --- | --- | --- | --- |', SAID = '这些原因没有经过人工确认。';
    assert.ok(report.includes('测试脑图共 4 条测试用例：通过 0 条，设备缺陷 1 条，模型未找到解决方案 2 条，因用例和手册或规格书不一致放弃 1 条。\n\n' + [
      `## 设备缺陷\n\n### ${CASES[2]} 丙\n\n- 原因：${written}（这个结论是手工写入编译记录的）\n- 执行次数：2 次，1 次没有通过。\n- 自动化用例：没有放进 Excel。`,
      `## 模型未找到解决方案\n\n${head}\n| ${CASES[0]} | 甲 | 设备的输出和预期结果不同，没有证实是设备缺陷。 | 2 次，1 次没有通过 |\n| ${CASES[1]} | 乙 | 设备的输出和预期结果不同，没有证实是设备缺陷。 | 2 次，都没有通过 |`,
      `这些用例，失败分析认为是设备的问题，但是没有算作设备缺陷：\n\n- ${CASES[0]}：测试用例的预期结果是“状态为 up”，设备的输出是“state down 0”。没有在设备的输出里找到能证明这项功能起了作用的内容。\n- ${CASES[1]}：测试用例的预期结果是“状态为 up”，设备的输出是“state gone”。没有在设备的输出里找到能证明这项功能起了作用的内容。`,
      `## 用例和手册或规格书不一致，放弃\n\n${head}\n| ${CASES[3]} | 丁 | 测试用例要 60，规格书写的是 61。 | 2 次，都没有通过 |\n\n${SAID}`].join('\n\n') + '\n\n## 交付的文件\n\n- 没有放进 Excel 的用例：设备缺陷 1 条，模型未找到解决方案 2 条，因用例和手册或规格书不一致放弃 1 条。\n'), report);
    assert.equal(unsuccessfulReport(input).split('\n').slice(0, 4).join('\n'), '# 没有通过的用例 — synthetic\n> 生成 2026-12-25 15:00\n\n测试脑图共 4 条测试用例：通过 0 条，设备缺陷 1 条，模型未找到解决方案 2 条，因用例和手册或规格书不一致放弃 1 条。');
    const reply = replyText('/out', ['delivery_report.md'], cases, input);
    assert.ok(reply.includes(`\n\n用例和手册或规格书不一致，放弃 1 条：\n- ${CASES[3]} 丁：测试用例要 60，规格书写的是 61。\n\n其他用例的原因没有经过人工确认。\n交付报告：`) && reply.includes(` 丙：${written}（这个结论是手工写入编译记录的）\n`), reply);
  } finally { process.chdir(cwd); }
});
