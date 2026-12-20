import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runLocalChecks } from '../functions/local-checks.ts';
import { main, recordFor, submissionFor } from './submit-records.ts';

const atom = (id: string, kind: string, text: string, after: string[] = []) => ({ id, kind, text, content: text, reference: `src:${'a'.repeat(64)}/kityminder@1/n/${id}`, selector: `n/${id}`, node_id: id, start: 0, end: text.length, labels: [], explicit_labels: [], number_label: null, after });
const item = (id = 'n/case') => ({ id, fields: { case_id: 'ORBIT-1', source_ref: 'src:' + 'a'.repeat(64), node: 'n/case', atoms: [atom('a1', 'action', '合成动作一'), atom('a2', 'action', '合成动作二'), atom('a3', 'expectation', '合成期望', ['a2'])] } });
const method = { kind: 'declared', text: '合成方法', sources: ['ref'], basis: '合成依据' };

async function runCapture(argv: string[], token: string, retry?: Parameters<typeof main>[2]) {
  const out: string[] = [], err: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { return { code: await main(argv, async () => token, retry), out: out.join(''), err: err.join('') }; } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
}

async function checkSent(run: { run: string; items: ReturnType<typeof item>[] }, sent: ReturnType<typeof submissionFor>, seal: 'inconc' | 'pass') {
  assert.equal(sent.run, run.run);
  const checks = await runLocalChecks({ run, items: sent.items, complete: true, nodes: new Map() });
  assert.deepEqual(checks.checks, ['record', 'full_set']);
  assert.deepEqual(checks.outcomes.filter(row => row.check === 'full_set').map(row => row.outcome.verdict), [seal]);
  for (const entry of sent.items) {
    const outcomes = checks.outcomes.filter(row => row.check === 'record' && row.item === entry.item);
    const expected = entry.slots.record.length > 0
      ? [['inconc', 'missing_input', '/record/expected_results/method/sources/0'], ['inconc', 'missing_input', '/record']]
      : [['inconc', 'missing_input', '/record']];
    assert.deepEqual(outcomes.map(({ outcome }) => [outcome.verdict, outcome.reason, outcome.pointer]), expected);
  }
}

test('the compact record preserves the path quote and does not infer a context from a label', () => {
  const quote = '合成分区 area-a，身份 role-a';
  const execution_context = { segment: 'area-a', identity: 'role-a', depth: 1, quote };
  const projected = item();
  Object.assign(projected.fields, { path: ['合成', quote, '标题'] });
  assert.deepEqual(recordFor(projected, { method, execution_context }, 'scripted').execution_context, execution_context);
  assert.equal(recordFor(projected, { method }, 'scripted').execution_context, undefined);
});

test('the tool fills what the projection knows, so the model never retypes author text', () => {
  const record = recordFor(item(), { method }, 'scripted');
  assert.equal(record.schema, 'recompose-record@2');
  assert.deepEqual(record.traceability.source_atoms.map((a: any) => a.text), ['合成动作一', '合成动作二', '合成期望']);
  assert.deepEqual(record.test_inputs.actions.map((a: any) => a.atom_id), ['a1', 'a2']);
  assert.deepEqual(record.test_objective, { text: '合成动作一', quote_ref: atom('a1', 'action', '').reference, verbatim: true });
  assert.equal(record.expected_results.statement.text, '合成期望');
  assert.deepEqual(record.traceability.coverage, { author_atoms: ['a1', 'a2', 'a3'], mapped: { a2: ['e1'], a3: ['e1'] }, unmapped: ['a1'] });
  assert.deepEqual(record.expected_results.slots.map((s: any) => [s.slot_id, s.atom_id, s.knowledge_location]), [['e1', 'a3', 'has_verification_knowledge']]);
  assert.deepEqual(record.preconditions.map((s: any) => s.adjudication_state), ['settled', 'settled', 'settled']);
  assert.equal(record.status, 'pass');
});

test('what the model judged replaces only the atom it names', () => {
  const record = recordFor(item(), { method, preconditions: [{ atom_id: 'a2', adjudication_state: 'missing_prerequisite', summary: '功能默认关闭', source_refs: ['先打开'] }], slots: [{ atom_id: 'a3', knowledge_location: 'genuinely_missing', proposal: '只有结果标签' }], open_issues: [{ missing: 'x', next_action: 'y', audience: 'z', due: 'w' }] }, 'scripted');
  assert.deepEqual(record.preconditions.map((s: any) => s.adjudication_state), ['settled', 'missing_prerequisite', 'settled']);
  assert.equal(record.preconditions[1].exit.owner, '编写模型');
  assert.deepEqual(record.preconditions[1].source_refs, ['先打开']);
  assert.equal(record.expected_results.slots[0].knowledge_location, 'genuinely_missing');
  assert.equal(record.expected_results.slots[0].slot_id, 'e1');
  assert.equal(record.open_issues.length, 1);
});

test('a candidate never signs, and an atom the case does not have is refused', () => {
  assert.equal(recordFor(item(), { method, candidates: [{ ref: 'x', signing_authority: true }] }, 'scripted').traceability.candidates[0].signing_authority, false);
  assert.throws(() => recordFor(item(), { method, preconditions: [{ atom_id: 'a9', adjudication_state: 'conflict' }] }, 'scripted'), /preconditions atom_id does not exist/);
  assert.throws(() => recordFor(item(), { method, slots: [{ atom_id: 'a1' }] }, 'scripted'), /slots atom_id is not an expectation atom/);
  assert.throws(() => recordFor(item(), {}, 'scripted'), /missing top-level "method"/);
});

test('a submission covers every frozen case, and only those', async () => {
  const run = { run: 'run_x', items: [item('one'), item('two')] };
  assert.throws(() => submissionFor(run, [{ item: 'one', method }], 'scripted'), /Missing recomposed records for 1 test case\(s\)/);
  assert.throws(() => submissionFor(run, [{ item: 'one', method }, { item: 'two', method }, { item: 'three', method }], 'scripted'), /does not belong to this recomposition run/);
  const sent = submissionFor(run, [{ item: 'one', method }, { item: 'two', method }], 'scripted');
  await checkSent(run, sent, 'pass');
  assert.equal(sent.items.length, 2);
  assert.equal(sent.items[0].slots.record[0].quotes.length, 3);
});

test('the record claim says the verification method the record gives, never a placeholder', () => {
  const run = { run: 'run_x', items: [item('one')] };
  const [given] = submissionFor(run, [{ item: 'one', method }], 'scripted').items;
  assert.equal(given.slots.record[0].text, '验证方法：合成方法');
  const [none] = submissionFor(run, [{ item: 'one', method: { ...method, kind: 'missing', text: null } }], 'scripted').items;
  assert.equal(none.slots.record[0].text, '没有写出验证方法');
  assert.doesNotMatch(JSON.stringify([given, none].map((entry) => entry.slots.record[0].text)), /重组判断/);
});

test("a user's ruling stays in the fields the file already has: the atom's state reason, the adapted step and who decided the value", () => {
  const ruling = '用户裁定：以手册为准，改成手册允许的写法';
  const record = recordFor(item(), {
    method,
    preconditions: [{ atom_id: 'a2', adjudication_state: 'settled', summary: ruling }],
    adapted: [{ atom: 'a2', action: 'parameter_change', text: '合成动作二（改名）', commands: ['widget name peer_b'], equivalence_reason: ruling, equivalence_refs: [`tree:${'b'.repeat(64)}/manual/guide/names@${'1'.repeat(64)}`] }],
    parameter_bindings: [{ atom_id: 'a2', slot: 'peer_name', value: 'peer_b', value_ref: `tree:${'b'.repeat(64)}/manual/guide/names@${'1'.repeat(64)}`, decided_by: '用户', source_kind: 'catalog' }, { atom_id: 'a2', slot: 'mode', value: 'full', value_ref: 'ref', source_kind: 'catalog' }],
  }, 'scripted');
  assert.deepEqual(record.preconditions.map((s: any) => [s.adjudication_state, s.summary]), [['settled', '模型没有提出缺口'], ['settled', ruling], ['settled', '模型没有提出缺口']]);
  assert.equal(record.preconditions[1].adjudicated_by, null, 'a user’s ruling names no independent adjudication');
  assert.equal(record.test_inputs.actions[1].adaptation.equivalence_reason, ruling);
  assert.deepEqual(record.test_inputs.actions[1].parameter_bindings.map((c: any) => c.decided_by), ['用户', 'scripted'], 'the model’s name is the default, the user is kept when the file names the user');
  const waiting = recordFor(item(), { method, preconditions: [{ atom_id: 'a2', adjudication_state: 'underdetermined', summary: '用户裁定：保留作者原样，这条先不编，待作者裁定' }], open_issues: [{ missing: '作者步骤与手册冲突', next_action: '作者或用户裁定', audience: '作者或用户', due: '交付之前' }] }, 'scripted');
  assert.deepEqual([waiting.preconditions[1].adjudication_state, waiting.status, waiting.open_issues.length], ['underdetermined', 'pass', 1]);
});

test('submit-records main retries GET /run and explicit non-execution 503 on submit, never ambiguous disconnect or 503', async (t) => {
  const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa';
  const TOKEN = 'synthetic-token-1234';
  const makeDir = async () => {
    const dir = await mkdtemp(join(tmpdir(), 'rc-submit-'));
    await writeFile(join(dir, '01.json'), JSON.stringify({ item: 'n/case', method }));
    return dir;
  };
  const runPayload = { schema: 'run-export@1', run: { run: RUN, items: [item('n/case')] } };

  const calls: ReturnType<typeof submissionFor>[] = [];
  let gets = 0, posts = 0;
  const serverRecover = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${TOKEN}`) { response.statusCode = 401; response.end('unauth'); return; }
    if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
      gets++;
      if (gets === 1) { response.writeHead(503, { 'retry-after': '4' }); response.end('busy'); return; }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(runPayload));
      return;
    }
    let body = '';
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      calls.push(JSON.parse(body).params.arguments);
      posts++;
      if (posts === 1) { response.writeHead(503); response.end('Hub 重启中，这次调用没有执行'); return; }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } }));
    });
  });
  await new Promise<void>((done) => serverRecover.listen(0, '127.0.0.1', done));
  t.after(() => new Promise<void>((done) => serverRecover.close(() => done())));
  const recoverUrl = `http://127.0.0.1:${(serverRecover.address() as { port: number }).port}/mcp`;

  let now1 = 0; const pauses1: number[] = [];
  const out1: string[] = [], err1: string[] = [];
  const stdout = process.stdout.write.bind(process.stdout), stderr = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((c: string | Uint8Array) => { out1.push(String(c)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((c: string | Uint8Array) => { err1.push(String(c)); return true; }) as typeof process.stderr.write;
  let code1 = -1;
  try {
    code1 = await main(['--hub', recoverUrl, '--run', RUN, '--model', 'scripted', '--records', await makeDir()], async () => TOKEN, {
      timing: { now: () => now1, pause: async (ms) => { pauses1.push(ms); now1 += ms; } },
    });
  } finally { process.stdout.write = stdout; process.stderr.write = stderr; }
  assert.equal(code1, 0, err1.join(''));
  assert.equal(gets, 2);
  assert.equal(posts, 2);
  assert.deepEqual(calls[0], calls[1]);
  await checkSent(runPayload.run, calls[1]!, 'pass');
  assert.deepEqual(pauses1, [4_000, 2_000]);
  assert.match(out1.join(''), /Submitted 1 recomposed record to Hub/);

  for (const mode of ['ambiguous-503', 'reset'] as const) {
    let failPosts = 0;
    const serverFail = createServer((request, response) => {
      if (request.method === 'GET' && request.url === `/run-export/${RUN}/run`) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(runPayload));
        return;
      }
      failPosts++;
      if (mode === 'reset') { request.socket.destroy(); return; }
      request.resume();
      request.on('end', () => { response.writeHead(503); response.end('连接排队，情况未知'); });
    });
    await new Promise<void>((done) => serverFail.listen(0, '127.0.0.1', done));
    t.after(() => new Promise<void>((done) => serverFail.close(() => done())));
    const failUrl = `http://127.0.0.1:${(serverFail.address() as { port: number }).port}/mcp`;
    let now2 = 0; const pauses2: number[] = [];
    const err2: string[] = [];
    process.stderr.write = ((c: string | Uint8Array) => { err2.push(String(c)); return true; }) as typeof process.stderr.write;
    let code2 = -1;
    try {
      code2 = await main(['--hub', failUrl, '--run', RUN, '--model', 'scripted', '--records', await makeDir()], async () => TOKEN, {
        timing: { now: () => now2, pause: async (ms) => { pauses2.push(ms); now2 += ms; } },
      });
    } finally { process.stderr.write = stderr; }
    assert.equal(code2, 1, mode);
    assert.equal(failPosts, 1, mode);
    assert.deepEqual(pauses2, [], mode);
    assert.match(err2.join(''), /^暂时不可用：.*没有自动重发。请先查回原调用.*。$/m, mode);
  }
});

test('H1/H3/H4: submit-records checks empty stdin, names --records and offending filename (never --plans or re-export), and enforces single lite shape', async () => {
  const runCaptureHere = runCapture;
  assert.throws(
    () => recordFor(item(), {}, 'scripted'),
    (error: Error) => /missing top-level "method"/.test(error.message) && /\bmethod\b/.test(error.message) && /declared/.test(error.message),
  );
  assert.throws(
    () => recordFor(item(), { method: { kind: 'bogus', text: 'x', sources: [], basis: 'y' } }, 'scripted'),
    /method\.kind/,
  );
  assert.throws(
    () => recordFor(item(), { schema: 'recompose-record@2', test_case_identifier: { id: 'ORBIT-1' }, expected_results: { method } }, 'scripted'),
    /compact shape.*recompose-record@2/,
  );
  assert.throws(
    () => recordFor(item(), { method, handling: 'handled' }, 'scripted'),
    /compact shape.*handling/,
  );

  const dirBadJson = await mkdtemp(join(tmpdir(), 'cc-rec-bad-'));
  await writeFile(join(dirBadJson, '11.json'), '{"item":"n/case","method":');
  const badJsonRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirBadJson], 'synthetic-token-1234');
  assert.equal(badJsonRes.code, 1);
  assert.match(badJsonRes.err, /^参数无效：/);
  assert.match(badJsonRes.err, /--records/);
  assert.match(badJsonRes.err, /11\.json/);
  assert.doesNotMatch(badJsonRes.err, /--plans/);
  assert.doesNotMatch(badJsonRes.err, /重新导出该运行对应输入的原始字节/);

  const missingDir = join(tmpdir(), 'cc-rec-missing-nonexistent-dir');
  const missingDirRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', missingDir], 'synthetic-token-1234');
  assert.equal(missingDirRes.code, 1);
  assert.match(missingDirRes.err, /--records/);
  assert.doesNotMatch(missingDirRes.err, /--plans/);

  const dirFullSchema = await mkdtemp(join(tmpdir(), 'cc-rec-full-'));
  await writeFile(join(dirFullSchema, '00.json'), JSON.stringify({ item: 'n/case', schema: 'recompose-record@2', expected_results: { method } }));
  const fullRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirFullSchema], 'synthetic-token-1234');
  assert.equal(fullRes.code, 1);
  assert.match(fullRes.err, /00\.json.*compact shape/);

  const dirHandling = await mkdtemp(join(tmpdir(), 'cc-rec-wrap-'));
  await writeFile(join(dirHandling, '00.json'), JSON.stringify({ item: 'n/case', method, handling: 'handled' }));
  const handlingRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirHandling], 'synthetic-token-1234');
  assert.equal(handlingRes.code, 1);
  assert.match(handlingRes.err, /00\.json.*compact shape.*handling/);

  const dirValid = await mkdtemp(join(tmpdir(), 'cc-rec-empty-tok-'));
  await writeFile(join(dirValid, '00.json'), JSON.stringify({ item: 'n/case', method }));
  const noTokRes = await runCapture(['--hub', 'http://127.0.0.1:1/mcp', '--run', 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', '--model', 'scripted', '--records', dirValid], '');
  assert.equal(noTokRes.code, 1);
  assert.match(noTokRes.err, /^参数无效：标准输入里没有令牌/);
  assert.match(noTokRes.err, /切勿在 <<'EOF' 前换行/);
});

test('a partial submission covers the cases written so far while preserving frozen item slots; a whole one still refuses a missing case', async () => {
  const run = { run: 'run_x', items: [item('one'), item('two'), item('three')] };
  assert.throws(() => submissionFor(run, [{ item: 'one', method }], 'scripted'), /Missing recomposed records for 2 test case\(s\)/);
  const sent = submissionFor(run, [{ item: 'one', method }], 'scripted', true);
  await checkSent(run, sent, 'inconc');
  assert.deepEqual(sent.items.map((row: any) => [row.item, row.slots.record.length]), [['one', 1], ['two', 0], ['three', 0]]);
  const sentTwo = submissionFor(run, [{ item: 'one', method }, { item: 'two', method }], 'scripted', true);
  assert.deepEqual(sentTwo.items.map((row: any) => [row.item, row.slots.record.length]), [['one', 1], ['two', 1], ['three', 0]]);
  assert.throws(() => submissionFor(run, [{ item: 'four', method }], 'scripted', true), /does not belong to this recomposition run/);
});

test('parallel per-case submissions take turns, each reading the directory inside the lock, so the later one holds every record', async () => {
  const RUN = 'run_01lockedlockedlocked0000';
  const run = { run: RUN, items: [item('one'), item('two')] };
  const seen: ReturnType<typeof submissionFor>[] = [];
  let release!: () => void; const firstHeld = new Promise<void>((done) => { release = done; });
  let calls = 0;
  const server = createServer((request, response) => {
    if (request.method === 'GET') { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ schema: 'run-export@1', run })); return; }
    let body = ''; request.on('data', (c) => { body += c; });
    request.on('end', async () => {
      const sent = JSON.parse(body).params.arguments;
      seen.push(sent);
      if (++calls === 1) await firstHeld;
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: '受理' }] } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`;
  const directory = await mkdtemp(join(tmpdir(), 'records-'));
  await writeFile(join(directory, '00.json'), JSON.stringify({ item: 'one', method }));
  const quiet = process.stdout.write; process.stdout.write = (() => true) as typeof process.stdout.write;
  try {
    const args = ['--hub', url, '--run', RUN, '--model', 'scripted', '--records', directory, '--partial', 'yes'];
    const lock = { waitMs: 10_000, staleMs: 60_000, stepMs: 20 };
    const first = main(args, async () => 'synthetic-token-1234', undefined, lock);
    while (seen.length < 1) await new Promise((done) => setTimeout(done, 10));
    await writeFile(join(directory, '01.json'), JSON.stringify({ item: 'two', method }));
    const second = main(args, async () => 'synthetic-token-1234', undefined, lock);
    await new Promise((done) => setTimeout(done, 200));
    assert.equal(seen.length, 1, 'the second submission waits for the lock');
    release();
    assert.deepEqual([await first, await second], [0, 0]);
    assert.deepEqual(seen.map(sent => sent.items.map((row: { item: string; slots: { record: unknown[] } }) => [row.item, row.slots.record.length])), [[['one', 1], ['two', 0]], [['one', 1], ['two', 1]]]);
    await checkSent(run, seen[0]!, 'inconc');
    await checkSent(run, seen[1]!, 'pass');
    await assert.rejects(readFile(join(directory, '.submit.lock')), 'the lock is gone afterwards');
  } finally { process.stdout.write = quiet; server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});
