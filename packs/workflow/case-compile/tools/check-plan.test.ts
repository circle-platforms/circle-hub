import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fidelityBrief } from '../functions/fidelity.ts';
import { assertEnglish } from '../testing/english.ts';
import { main, priorRejectionsBeside } from './check-plan.ts';

async function runCli(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const stdoutWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    out.push(String(chunk));
    return true;
  }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => {
    err.push(String(chunk));
    return true;
  }) as typeof process.stderr.write;
  try {
    return { code: await main(argv), stdout: out.join(''), stderr: err.join('') };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}

/** What a writer reads of a file that is refused: each problem of the report and the line on stderr. */
function assertRefusedInEnglish(res: { code: number; stdout: string; stderr: string }): void {
  assert.equal(res.code, 1);
  const problems: Array<{ code: string; message: string }> = res.stdout.trim() ? JSON.parse(res.stdout).problems : [];
  for (const problem of problems) { assertEnglish(problem.message, problem.code); assert.ok(!('english' in problem), 'the text comes once'); }
  assertEnglish(res.stderr, 'stderr');
}

function flatPlan(item = 'doc:case-1', args: string[] = ['widget health interval {{name:12|p_|_s}}']) {
  return {
    item,
    handling: 'handled',
    slots: {
      plan: [
        {
          text: '合成计划',
          quotes: [{ reference: `src:${'a'.repeat(64)}/kityminder@1/n/exp`, text: '健康检查设置成功' }],
          data: {
            bucket: 'bed-a',
            blocks: [],
            replacements: [],
            steps: [
              { object: 'widget-seat', method: 'configure', args, keywords: {} },
              { object: 'widget-seat', method: 'configure', args: ['no widget health'], keywords: {}, cleanup: true },
            ],
            expects: [
              {
                text: '健康检查设置成功',
                quote: { reference: `src:${'a'.repeat(64)}/kityminder@1/n/exp`, text: '健康检查设置成功' },
                after: 1,
              },
            ],
          },
        },
      ],
    },
  };
}

function b1Plan(item = 'doc:case-b1') {
  const quote = { reference: `src:${'a'.repeat(64)}/kityminder@1/n/exp`, text: 'OK' };
  return {
    item, handling: 'handled',
    slots: { plan: [{ text: '合成 B1 块状计划', quotes: [quote], data: {
      bucket: 'bed-a', steps: [], expects: [], replacements: [],
      block_context: { preconditions: [], causal_links: [{ from: 'b1', to: 'observe', quote }], responders: [] },
      criteria: [], obligations: [{ expectation: quote.reference, status: 'asserted', assertions: ['a1'] }],
      blocks: [
        { id: 'b1', kind: 'CONFIG', call: { object: 'widget-seat', method: 'configure', args: ['widget health {{domain:253}}'], keywords: {} } },
        { id: 'observe', kind: 'OBSERVE_ASSERT', call: { object: 'widget-seat', method: 'show', args: ['show widget'], keywords: {} }, assertions: [{ id: 'a1', output: 'observe', op: 'abs_found', literal: 'OK', quote, expectation: quote.reference }] },
      ],
    } }] },
  };
}

async function setupFrozenPlanDir(dir: string, planFile = join(dir, 'plan.json')) {
  const { COMMAND_CATALOG, QUOTE, goodData } = await import('../functions/test-support.ts');
  const { caseGroup, frozenRun, writeDownload } = await import('../testing/frozen-run.ts');
  const cg = caseGroup({}, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const frozen = frozenRun({ groups: [cg.group], sources: cg.sources, items: [{ id: 'doc:c', label: '合成', location: QUOTE.reference, fields: {} }], root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy });
  const runDir = join(dir, 'run');
  await writeDownload(runDir, frozen, COMMAND_CATALOG as never, cg.objects);
  const planObj = { item: 'doc:c', handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [QUOTE], data: goodData() }] } };
  await mkdir(join(planFile, '..'), { recursive: true });
  await writeFile(planFile, JSON.stringify(planObj));
  return { runDir, planFile, planObj, cg, QUOTE, goodData };
}

test('valid flat and B1 block plans expand length placeholders in memory without modifying disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-plan-'));
  try {
    const flatFile = join(dir, 'flat.json');
    const b1File = join(dir, 'b1.json');
    const flatRaw = JSON.stringify(flatPlan('doc:a', ['widget host {{domain:253}}']), null, 2);
    const b1Raw = JSON.stringify(b1Plan('doc:b'), null, 2);
    await writeFile(flatFile, flatRaw, 'utf8');
    await writeFile(b1File, b1Raw, 'utf8');

    const flatRes = await runCli(['--file', flatFile]);
    assert.equal(flatRes.code, 1, flatRes.stderr);
    const flatReport = JSON.parse(flatRes.stdout);
    assert.deepEqual([flatReport.structure_ok, flatReport.kind, flatReport.counts.steps, flatReport.counts.cleanup_steps, flatReport.counts.expects], [true, 'flat', 2, 1, 1]);
    assert.equal(flatReport.expansions.length, 1);

    const nameRes = await runCli(['--file', b1File]);
    assert.equal(nameRes.code, 1, nameRes.stderr);
    const b1Report = JSON.parse(nameRes.stdout);
    assert.deepEqual([b1Report.structure_ok, b1Report.kind, b1Report.counts.blocks], [true, 'blocks', 2]);

    const { readFile } = await import('node:fs/promises');
    assert.equal(await readFile(flatFile, 'utf8'), flatRaw);
    assert.equal(await readFile(b1File, 'utf8'), b1Raw);

    const nameFile = join(dir, 'name64.json');
    await writeFile(nameFile, JSON.stringify(flatPlan('doc:c', ['widget id {{name:64}}'])));
    const name64 = await runCli(['--file', nameFile]);
    assert.equal(name64.code, 1, name64.stderr);
    assert.equal(JSON.parse(name64.stdout).structure_ok,true);
    assert.equal(JSON.parse(name64.stdout).expansions.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('skipped plans pass while broken UTF-8, invalid JSON, bad placeholders, and slot shape errors fail cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-bad-'));
  try {
    const skipped = join(dir, 'skip.json');
    await writeFile(skipped, JSON.stringify({ item: 'doc:s', handling: 'skipped', reason: '缺前置条件' }));
    const skipRes = await runCli(['--file', skipped]);
    assert.equal(skipRes.code, 0, skipRes.stderr);
    assert.equal(JSON.parse(skipRes.stdout).kind, 'skipped');

    const badUtf8 = join(dir, 'utf8.json');
    await writeFile(badUtf8, Buffer.from([0xff, 0xfe, 0x00]));
    const utf8Res = await runCli(['--file', badUtf8]);
    assert.equal(utf8Res.code, 1);
    assert.match(utf8Res.stderr, /^Invalid parameters: utf8\.json is not valid UTF-8\. /);

    const badJson = join(dir, 'broken.json');
    await writeFile(badJson, '{"item": ');
    const jsonRes = await runCli(['--file', badJson]);
    assert.equal(jsonRes.code, 1);
    assert.match(jsonRes.stderr, /^Invalid parameters: broken\.json is not valid JSON: /);

    const badPh = join(dir, 'bad-placeholder.json');
    await writeFile(badPh, JSON.stringify(flatPlan('doc:ph', ['widget host {{domain:5000}}'])));
    const phRes = await runCli(['--file', badPh]);
    assert.equal(phRes.code, 1);
    assert.equal(JSON.parse(phRes.stdout).ok, false);
    assert.match(phRes.stderr, /^Invalid parameters: /);

    const syntaxPh = join(dir, 'syntax-placeholder.json');
    await writeFile(syntaxPh, JSON.stringify(flatPlan('doc:ph2', ['widget host {{domain:abc}}'])));
    const syntaxPhRes = await runCli(['--file', syntaxPh]);
    assert.equal(syntaxPhRes.code, 1);
    assert.match(syntaxPhRes.stderr, /^Invalid parameters: /);

    const badHandling = join(dir, 'bad-handling.json');
    await writeFile(badHandling, JSON.stringify({ item: 'doc:bad-h', handling: 'unknown_mode' }));
    const handlingRes = await runCli(['--file', badHandling]);
    assert.equal(handlingRes.code, 1);
    const handlingOut = JSON.parse(handlingRes.stdout);
    assert.equal(handlingOut.ok, false);
    assert.ok(handlingOut.problems.some((p: { pointer: string; message: string }) => p.pointer === '/handling' && p.message.includes('handled or skipped')));
    assert.match(handlingRes.stderr, /^Invalid parameters: /);

    const badSlots = join(dir, 'bad-slots.json');
    const broken = flatPlan('doc:bad');
    (broken.slots.plan[0]!.data as Record<string, unknown>).extra_key = 123;
    await writeFile(badSlots, JSON.stringify(broken));
    const slotRes = await runCli(['--file', badSlots]);
    assert.equal(slotRes.code, 1);
    const slotOut = JSON.parse(slotRes.stdout);
    assert.equal(slotOut.ok, false);
    assert.ok(slotOut.problems.some((p: { pointer: string }) => p.pointer.includes('extra_key')));
    assert.match(slotRes.stderr, /^Invalid parameters: /);
    for (const refused of [utf8Res, jsonRes, phRes, syntaxPhRes, handlingRes, slotRes]) assertRefusedInEnglish(refused);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('directory mode checks every plan file and catches duplicates as occupied', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-dir-'));
  try {
    const emptyDir = join(dir, 'empty');
    await mkdir(emptyDir);
    const emptyRes = await runCli(['--file', emptyDir]);
    assert.equal(emptyRes.code, 1);
    assert.match(emptyRes.stderr, /^Not found: /);

    const okDir = join(dir, 'ok-plans');
    await mkdir(okDir);
    await writeFile(join(okDir, '01.json'), JSON.stringify(flatPlan('doc:1')));
    await writeFile(join(okDir, '02.json'), JSON.stringify(b1Plan('doc:2')));
    const okRes = await runCli(['--file', okDir]);
    assert.equal(okRes.code, 1, okRes.stderr);
    const okReport = JSON.parse(okRes.stdout);
    assert.deepEqual([okReport.mode, okReport.checked, okReport.passed, okReport.failed], ['directory', 2, 0, 2]);

    const { runDir, cg, QUOTE, goodData } = await setupFrozenPlanDir(dir);
    const { frozenRun, writeDownload } = await import('../testing/frozen-run.ts');
    const { COMMAND_CATALOG } = await import('../functions/test-support.ts');
    const dupDir = join(dir, 'dup-plans'); await mkdir(dupDir);
    const accepted = { item: 'doc:dup', handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [QUOTE], data: goodData() }] } };
    await writeFile(join(dupDir, '01.json'), JSON.stringify(accepted));
    await writeFile(join(dupDir, '02.json'), JSON.stringify(accepted));
    await writeDownload(runDir, frozenRun({ groups: [cg.group], sources: cg.sources, items: [{ id: 'doc:dup', label: '合成', location: QUOTE.reference, fields: {} }], root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy }), COMMAND_CATALOG as never, cg.objects);
    const dupRes = await runCli(['--file', dupDir, '--run', runDir]);
    assert.equal(dupRes.code, 1);
    assert.match(dupRes.stderr, /^Occupied: /);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('verdict mode checks .verdict.json standalone and against --brief for fidelity problems', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-verdict-'));
  try {
    const plan = flatPlan('doc:v');
    const record = {
      schema: 'recompose-record@2',
      record: `rec:${'c'.repeat(64)}`,
      test_case_identifier: { id: 'doc:v' },
      traceability: {
        source_atoms: [
          { id: '1', kind: 'action', text: '配置健康检查' },
          { id: '2', kind: 'action', text: '清理配置' },
        ],
      },
      preconditions: [], test_inputs: { actions: [] }, open_issues: [],
      method: 'direct',
    };
    const brief = fidelityBrief('doc:v', record, plan.slots.plan[0]!.data);
    assert.ok(brief !== null);
    const briefPath = join(dir, '00.brief.json');
    await writeFile(briefPath, JSON.stringify(brief, null, 2));

    const validVerdict = {
      disclosure: '已保真核对。',
      steps: [
        { n: '1', verdict: 'preserved', step_indices: [1], rationale: '第 1 步覆盖配置动作' },
        { n: '2', verdict: 'preserved', step_indices: [2], rationale: '第 2 步覆盖清理动作' },
      ],
    };
    const okVerdictPath = join(dir, '00.verdict.json');
    await writeFile(okVerdictPath, JSON.stringify(validVerdict));

    const standaloneOk = await runCli(['--file', okVerdictPath]);
    assert.equal(standaloneOk.code, 0, standaloneOk.stderr);
    const pairedOk = await runCli(['--file', okVerdictPath, '--brief', briefPath]);
    assert.equal(pairedOk.code, 0, pairedOk.stderr);
    await writeFile(briefPath, JSON.stringify({ ...brief, intent: '替换后的标题' }));
    assert.notEqual((await runCli(['--file', okVerdictPath, '--brief', briefPath])).code, 0);
    await writeFile(briefPath, JSON.stringify(brief));

    const extraPath = join(dir, 'extra.verdict.json');
    await writeFile(extraPath, JSON.stringify({ ...validVerdict, extra: true }));
    const extraRes = await runCli(['--file', extraPath, '--brief', briefPath]);
    assert.equal(extraRes.code, 1);
    assert.equal(JSON.parse(extraRes.stdout).problems[0].code, 'fidelity_shape');
    // The auditor runs this check on its own verdict and reads the refusal in English, once.
    assertEnglish(JSON.parse(extraRes.stdout).problems[0].message); assertEnglish(extraRes.stderr);
    assert.deepEqual(Object.keys(JSON.parse(extraRes.stdout).problems[0]).sort(), ['code', 'message', 'pointer']);

    const unboundPath = join(dir, 'unbound.verdict.json');
    await writeFile(
      unboundPath,
      JSON.stringify({
        ...validVerdict,
        steps: [
          { n: '1', verdict: 'preserved', step_indices: [], rationale: '未填步骤' },
          validVerdict.steps[1],
        ],
      }),
    );
    const unboundRes = await runCli(['--file', unboundPath, '--brief', briefPath]);
    assert.equal(unboundRes.code, 1);
    assert.equal(JSON.parse(unboundRes.stdout).problems[0].code, 'author_step_unbound');
    assert.equal((await runCli(['--file', unboundPath])).code, 1);

    const changedPath = join(dir, 'changed.verdict.json');
    await writeFile(
      changedPath,
      JSON.stringify({
        ...validVerdict,
        steps: [
          { n: '1', verdict: 'changed', step_indices: [1], rationale: '参数不一致' },
          validVerdict.steps[1],
        ],
      }),
    );
    const changedRes = await runCli(['--file', changedPath, '--brief', briefPath]);
    const said = JSON.parse(changedRes.stdout);
    assert.deepEqual([changedRes.code, said.ok, said.problems, changedRes.stderr], [0, true, [], ''], 'an auditor that says "changed" in a complete file is not told that its file failed');
    assertEnglish(said.result);
    assert.match(said.result, /verdict on 1 sends the plan back/);
    await writeFile(changedPath, JSON.stringify({ ...validVerdict, steps: [{ n: '1', verdict: 'changed', step_indices: [1] }, validVerdict.steps[1]] }));
    const incomplete = await runCli(['--file', changedPath, '--brief', briefPath]);
    assert.deepEqual([incomplete.code, JSON.parse(incomplete.stdout).ok], [1, false], 'a verdict without its rationale is not complete');

    const withPlumbMetaPath = join(dir, 'with-meta.verdict.json');
    await writeFile(withPlumbMetaPath, JSON.stringify({
      ...validVerdict,
      model_disclosure: { status: '未确认', decided_by: '模型', model_version: 'plumb-27b-0.5.0' },
      steps: [
        { ...validVerdict.steps[0], model_judgment: { status: '未确认', decided_by: '模型', model_version: 'plumb-27b-0.5.0', task: 'sequence', choice: '保持', confidence: 0.92 } },
        validVerdict.steps[1],
      ],
    }));
    assert.equal((await runCli(['--file', withPlumbMetaPath])).code, 0);
    assert.equal((await runCli(['--file', withPlumbMetaPath, '--brief', briefPath])).code, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('invalid CLI invocations fail with closed category format and never leak token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-args-'));
  try {
    for (const argv of [
      [],
      ['--file=a.json'],
      ['--hub', 'http://127.0.0.1:8080/mcp', '--file', 'a.json'],
      ['--file', join(dir, 'missing.json')],
    ]) {
      const res = await runCli(argv);
      assert.equal(res.code, 1);
      assert.match(res.stderr, /^(Invalid parameters|Not found): .+\n$/);
      assertEnglish(res.stderr);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('check-plan accepts valid precondition_source on flat steps and rejects malformed precondition_source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-precond-'));
  try {
    const validPath = join(dir, 'valid.json');
    await writeFile(
      validPath,
      JSON.stringify({
        item: 'doc:v',
        handling: 'handled',
        slots: {
          plan: [
            {
              text: '带手动手册前置引文',
              quotes: [{ reference: 'agile:mindmap:doc#e1', text: '期望响应' }],
              data: {
                bucket: 'bed-1',
                blocks: [],
                steps: [
                  {
                    object: 'dut0',
                    method: 'cmd_config',
                    args: ['widget peer 192.0.2.2'],
                    keywords: {},
                    description: '根据手册示例补齐本端对端地址',
                    precondition_source: {
                      reference: 'knowledge:manual#widget-peer',
                      text: 'Configure the peer address on both nodes before running widget peer',
                    },
                  },
                ],
                expects: [{ text: '期望响应', quote: { reference: 'agile:mindmap:doc#e1', text: '期望响应' }, after: 1 }],
                replacements: [],
              },
            },
          ],
        },
      }),
    );
    const validRes = await runCli(['--file', validPath]);
    assert.equal(validRes.code, 1, validRes.stdout + validRes.stderr);
    assert.equal(JSON.parse(validRes.stdout).structure_ok,true);
    assert.deepEqual(JSON.parse(validRes.stdout).problems.map((p:any)=>p.code),['missing_input']);

    const invalidPath = join(dir, 'invalid.json');
    const badJson = JSON.parse(await readFile(validPath, 'utf8'));
    badJson.slots.plan[0].data.steps[0].precondition_source = { reference: 'knowledge:manual#widget-peer', text: '' };
    await writeFile(invalidPath, JSON.stringify(badJson));
    const invalidRes = await runCli(['--file', invalidPath]);
    assert.equal(invalidRes.code, 1);
    assert.ok(JSON.parse(invalidRes.stdout).problems.some((p: { pointer: string }) => p.pointer.includes('/precondition_source')));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('plan checks disclose missing frozen run and share Hub method refusal with --run',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'plan-frozen-'));
 try {
  const plan=flatPlan();const file=join(dir,'plan.json'),runFile=join(dir,'run.json');
  await writeFile(file,JSON.stringify(plan));
  const syntax=await runCli(['--file',file]);
  const syntaxResult=JSON.parse(syntax.stdout);assert.equal(syntaxResult.ok,false);assert.equal(syntaxResult.structure_ok,true);assert.equal(syntaxResult.authority_checked,false);assert.match(syntaxResult.disclosure,/frozen run/);assert.match(syntax.stderr,/failed local checks/);assert.doesNotMatch(syntax.stderr,/failed structure checks/);
  const {caseGroup,frozenRun,writeSources}=await import('../testing/frozen-run.ts');
  const cg=caseGroup();
  await writeFile(runFile,JSON.stringify(frozenRun({groups:[cg.group],sources:cg.sources,items:[{id:plan.item}]})));
  await writeSources(dir,cg.sources,cg.objects);
  plan.slots.plan[0].data.steps[0].object='invented-seat';await writeFile(file,JSON.stringify(plan));
  const checked=await runCli(['--file',file,'--run',dir]);assert.equal(checked.code,1,checked.stderr);
  const result=JSON.parse(checked.stdout);assert.equal(result.authority_checked,true);
  assert.ok(result.problems.some((p:any)=>p.code==='case-compile.method_forbidden'&&p.requested.object==='invented-seat'&&p.allowed_calls.length>0));
  const refused=await runCli(['--file',file,'--run',runFile]);assert.equal(refused.code,1);assert.equal(refused.stdout,'');
  assert.ok(refused.stderr.startsWith(`Invalid parameters: The path --run is not a regular directory: ${runFile}. `),refused.stderr);
  assert.ok(refused.stderr.trimEnd().endsWith("Expected: --run '<run dir>' (the directory that holds run.json, not the file run.json)."),refused.stderr);
  assert.equal(refused.stderr.trim().split('\n').length,1);
  assert.match(syntaxResult.disclosure,/--run <downloaded run dir>/);
  assert.ok(syntaxResult.problems.some((p:any)=>p.code==='missing_input'&&p.message.includes('--run <downloaded run dir>')),JSON.stringify(syntaxResult.problems));
  assert.doesNotMatch(JSON.stringify(syntaxResult),/run\.json>/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('CLI checks declared inverse before runner clear using only the matching downloaded knowledge root',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'plan-runner-cleanup-'));
 try{
  const {fixture,cleanup}=await import('../testing/inverse-alternatives.ts');const {runtimeDigest}=await import('../functions/runtime-contract.ts');
  const {editSubjectDoc}=await import('../functions/test-support.ts');
  const value=editSubjectDoc(fixture(['demo switch on']),'contract',(contract:any)=>{contract.cleanup={source:'fixture/clear',sha256:'a'.repeat(64),objects:['widget-seat'],rules:[{prefixes:['demo'],clears:['clear demo all']}]};contract.contract_sha256=runtimeDigest(contract);});
  const catalog=value.subject.command_catalog as any,runId='run_synthetic_cleanup';
  const {frozenRun,groupFromSubject,writeSources}=await import('../testing/frozen-run.ts');
  const cg=groupFromSubject(value);
  const run=frozenRun({run:runId,root:catalog.root,command_policy:catalog.policy,groups:[cg.group],sources:cg.sources,items:[{id:'synthetic-item'}]});
  const {QUOTE}=await import('../functions/test-support.ts');
  const withExpect=(data:any)=>({...data,expects:[{text:QUOTE.text,quote:{...QUOTE},after:1}]});
  const plan={item:'synthetic-item',handling:'handled',slots:{plan:[{text:'合成计划',data:withExpect(value.subject.data)}]}};
  const file=join(dir,'plan.json'),runFile=join(dir,'run.json');await writeFile(file,JSON.stringify(plan));await writeFile(runFile,JSON.stringify(run));await writeSources(dir,cg.sources,cg.objects);
  const {treeLines}=await import('../testing/locked-tree.ts');
  await mkdir(join(dir,'knowledge'));const [head,...nodes]=treeLines(catalog,runId);
  const nodesFile=join(dir,'knowledge','nodes.jsonl');
  await writeFile(nodesFile,[head,...nodes].map(row=>JSON.stringify(row)).join('\n')+'\n');
  const missing=await runCli(['--file',file,'--run',dir]);assert.equal(missing.code,1,missing.stderr);const report=JSON.parse(missing.stdout);assert.equal(report.cleanup_checked,true);assert.ok(report.problems.some((p:any)=>p.code==='case-compile.method_forbidden'&&p.message.includes('demo switch off')));
  const cleaned=fixture(['demo switch on',cleanup('demo switch off')]);plan.slots.plan[0].data=withExpect(cleaned.subject.data);await writeFile(file,JSON.stringify(plan));const good=await runCli(['--file',file,'--run',dir]);assert.equal(good.code,0,good.stderr);assert.equal(JSON.parse(good.stdout).cleanup_checked,true);
  await writeFile(nodesFile,[{...head,root:'f'.repeat(64)},...nodes].map(row=>JSON.stringify(row)).join('\n'));const wrongRoot=await runCli(['--file',file,'--run',dir]);assert.equal(wrongRoot.code,1);assert.match(wrongRoot.stderr,/frozen run/);
  await rm(nodesFile);const absent=await runCli(['--file',file,'--run',dir]);assert.equal(absent.code,1);assert.equal(JSON.parse(absent.stdout).cleanup_checked,false);
 }finally{await rm(dir,{recursive:true,force:true});}
});

const RUN_FIRST = 'Provide valid frozen --run inputs first; ';
const PLAN_NEXT = 'Fix the plan at the pointers and allowed values in problems (see slots.schema.json for structure issues) without editing frozen inputs';
const endsWithNext = (stderr: string, next: string): boolean => /\. Path: [^\n]*\.\n$/.test(stderr) && stderr.includes(`. ${next}. Path: `);
test('the next step on stderr names --run only for a problem that is about the frozen run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-next-step-'));
  try {
    const { fixture } = await import('../testing/inverse-alternatives.ts');
    const { runtimeDigest } = await import('../functions/runtime-contract.ts');
    const { frozenRun, groupFromSubject, writeSources } = await import('../testing/frozen-run.ts');
    const { treeLines } = await import('../testing/locked-tree.ts');
    const { editSubjectDoc, QUOTE } = await import('../functions/test-support.ts');
    const value = editSubjectDoc(fixture(['demo switch on']), 'contract', (contract: any) => {
      contract.cleanup = { source: 'fixture/clear', sha256: 'a'.repeat(64), objects: ['widget-seat'], rules: [{ prefixes: ['demo'], clears: ['clear demo all'] }] };
      contract.contract_sha256 = runtimeDigest(contract);
    });
    const cg = groupFromSubject(value);
    const catalog = value.subject.command_catalog as any, runId = 'run_synthetic_next_step';
    const frozen = (over: Record<string, unknown> = {}) => frozenRun({ run: runId, root: catalog.root, command_policy: catalog.policy, groups: [cg.group], sources: cg.sources, items: [{ id: 'synthetic-item' }], ...over });
    const plan: any = { item: 'synthetic-item', handling: 'handled', slots: { plan: [{ text: '合成计划', data: { ...(value.subject.data as any), expects: [{ text: QUOTE.text, quote: { ...QUOTE }, after: 1 }] } }] } };
    const file = join(dir, 'plan.json'), runFile = join(dir, 'run.json');
    await writeFile(file, JSON.stringify(plan));
    await writeFile(runFile, JSON.stringify(frozen()));
    await writeSources(dir, cg.sources, cg.objects);
    const [head, ...nodes] = treeLines(catalog, runId);
    await mkdir(join(dir, 'knowledge'));
    await writeFile(join(dir, 'knowledge', 'nodes.jsonl'), [head, ...nodes].map((row) => JSON.stringify(row)).join('\n') + '\n');

    const planOnly = await runCli(['--file', file, '--run', dir]);
    assert.equal(planOnly.code, 1, planOnly.stderr);
    const planProblems = JSON.parse(planOnly.stdout).problems as Array<{ pointer: string }>;
    assert.ok(planProblems.length > 0 && planProblems.every((p) => p.pointer !== '/run' && !p.pointer.startsWith('/run/')), JSON.stringify(planProblems));
    assert.ok(endsWithNext(planOnly.stderr, PLAN_NEXT), planOnly.stderr);
    assert.ok(!planOnly.stderr.includes('Provide valid frozen --run'), planOnly.stderr);

    const broken = structuredClone(plan); broken.slots.plan[0].data.extra_field = 1;
    const brokenFile = join(dir, 'broken.json'); await writeFile(brokenFile, JSON.stringify(broken));
    const structure = await runCli(['--file', brokenFile]);
    assert.equal(structure.code, 1);
    assert.deepEqual(JSON.parse(structure.stdout).problems.map((p: { pointer: string }) => p.pointer), ['/extra_field']);
    assert.ok(endsWithNext(structure.stderr, PLAN_NEXT), structure.stderr);
    assert.ok(!structure.stderr.includes('Provide valid frozen --run'), structure.stderr);

    const other = structuredClone(plan); other.item = 'synthetic-other-item';
    const otherFile = join(dir, 'other.json'); await writeFile(otherFile, JSON.stringify(other));
    const wrongItem = await runCli(['--file', otherFile, '--run', dir]);
    assert.equal(wrongItem.code, 1);
    assert.ok(JSON.parse(wrongItem.stdout).problems.some((p: { pointer: string }) => p.pointer === '/item'), wrongItem.stdout);
    assert.ok(endsWithNext(wrongItem.stderr, PLAN_NEXT), wrongItem.stderr);
    assert.ok(!wrongItem.stderr.includes('Provide valid frozen --run'), wrongItem.stderr);

    const noRun = await runCli(['--file', file]);
    assert.equal(noRun.code, 1);
    assert.deepEqual(JSON.parse(noRun.stdout).problems.map((p: { pointer: string }) => p.pointer), ['/run']);
    assert.ok(endsWithNext(noRun.stderr, RUN_FIRST + PLAN_NEXT), noRun.stderr);

    const foreign = join(dir, 'foreign'); await mkdir(foreign);
    await writeFile(join(foreign, 'run.json'), JSON.stringify(frozen({ groups: [{ kind: 'recompose-scope@1' }] })));
    const wrongRun = await runCli(['--file', file, '--run', foreign]);
    assert.equal(wrongRun.code, 1);
    assert.ok(JSON.parse(wrongRun.stdout).problems.some((p: { pointer: string }) => p.pointer === '/run'), wrongRun.stdout);
    assert.ok(endsWithNext(wrongRun.stderr, RUN_FIRST + PLAN_NEXT), wrongRun.stderr);

    const bare = join(dir, 'bare'); await mkdir(bare);
    await writeFile(join(bare, 'run.json'), JSON.stringify(frozen()));
    await writeSources(bare, cg.sources, cg.objects);
    const noTree = await runCli(['--file', file, '--run', bare]);
    assert.equal(noTree.code, 1);
    assert.ok(JSON.parse(noTree.stdout).problems.some((p: { pointer: string }) => p.pointer === '/run/knowledge'), noTree.stdout);
    assert.ok(endsWithNext(noTree.stderr, RUN_FIRST + PLAN_NEXT), noTree.stderr);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('names of a fixed length that share their fixed parts and differ in length are advice: the plan is as ok as it was and the exit code does not change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-length-advice-'));
  try {
    const { fixture, cleanup } = await import('../testing/inverse-alternatives.ts');
    const { frozenRun, groupFromSubject, writeSources } = await import('../testing/frozen-run.ts');
    const { treeLines } = await import('../testing/locked-tree.ts');
    const { QUOTE } = await import('../functions/test-support.ts');
    const { expandText } = await import('../functions/length-literals.ts');
    const value = fixture(['demo switch on']), cg = groupFromSubject(value), catalog = value.subject.command_catalog as any, runId = 'run_synthetic_length';
    await writeFile(join(dir, 'run.json'), JSON.stringify(frozenRun({ run: runId, root: catalog.root, command_policy: catalog.policy, groups: [cg.group], sources: cg.sources, items: [{ id: 'synthetic-item' }] })));
    await writeSources(dir, cg.sources, cg.objects);
    const [head, ...nodes] = treeLines(catalog, runId);
    await mkdir(join(dir, 'knowledge'));
    await writeFile(join(dir, 'knowledge', 'nodes.jsonl'), [head, ...nodes].map((row) => JSON.stringify(row)).join('\n') + '\n');
    const name = (placeholder: string) => expandText(placeholder).text;
    const checked = async (lines: Array<string | { line: string; cleanup: true }>) => {
      const data = fixture(lines).subject.data as Record<string, unknown>, file = join(dir, 'plan.json');
      await writeFile(file, JSON.stringify({ item: 'synthetic-item', handling: 'handled', slots: { plan: [{ text: '合成计划', data: { ...data, expects: [{ text: QUOTE.text, quote: { ...QUOTE }, after: 1 }] } }] } }));
      const res = await runCli(['--file', file, '--run', dir]);
      return { code: res.code, report: JSON.parse(res.stdout) as { ok: boolean; advice?: string[]; problems: unknown[] }, stderr: res.stderr };
    };
    const [a, b, c] = [name('{{name:64|pool_}}'), name('{{name:70|pool_}}'), name('{{name:70|tool_}}')];

    const one = await checked([`demo pool add ${a} 1`, cleanup(`no demo pool add ${a}`)]);
    assert.deepEqual([one.code, one.report.ok, one.report.problems, one.report.advice], [0, true, [], undefined], one.stderr);

    const two = await checked([`demo pool add ${a} 1`, `demo pool add ${b} 1`, cleanup(`no demo pool add ${b}`), cleanup(`no demo pool add ${a}`)]);
    assert.deepEqual([two.code, two.report.ok, two.report.problems], [0, true, []], 'it is advice, not a refusal');
    assert.deepEqual(two.report.advice, ['Fixed-length names with identical fixed parts appear in 2 lengths: 64 chars ({{name:64|pool_}}) at /slots/plan/0/data/steps/0/args/0, /slots/plan/0/data/steps/3/args/0; 70 chars ({{name:70|pool_}}) at /slots/plan/0/data/steps/1/args/0, /slots/plan/0/data/steps/2/args/0. Use one placeholder if they name the same object, or keep them distinct if intentional.']);

    const other = await checked([`demo pool add ${a} 1`, `demo pool add ${c} 1`, cleanup(`no demo pool add ${c}`), cleanup(`no demo pool add ${a}`)]);
    assert.deepEqual([other.code, other.report.ok, other.report.advice], [0, true, undefined], 'names with other fixed parts are other names');

    // the plan file holds placeholders; the names are looked at as they are sent, and without a run the plan is as it was: not ok for the run it lacks
    const flat = join(dir, 'flat.json');
    await writeFile(flat, JSON.stringify(flatPlan('doc:l', ['x {{name:64|p_}}', 'y {{name:70|p_}}'])));
    const unrun = await runCli(['--file', flat]), same = join(dir, 'same.json');
    await writeFile(same, JSON.stringify(flatPlan('doc:l', ['x {{name:64|p_}}', 'y {{name:64|p_}}'])));
    const unrunSame = await runCli(['--file', same]);
    assert.deepEqual([unrun.code, JSON.parse(unrun.stdout).ok, JSON.parse(unrun.stdout).problems], [unrunSame.code, JSON.parse(unrunSame.stdout).ok, JSON.parse(unrunSame.stdout).problems], 'the same verdict with or without the advice');
    assert.equal(JSON.parse(unrunSame.stdout).advice, undefined);
    assert.deepEqual(JSON.parse(unrun.stdout).advice, ['Fixed-length names with identical fixed parts appear in 2 lengths: 64 chars ({{name:64|p_}}) at /slots/plan/0/data/steps/0/args/0; 70 chars ({{name:70|p_}}) at /slots/plan/0/data/steps/0/args/1. Use one placeholder if they name the same object, or keep them distinct if intentional.']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the advice of check-plan names both lengths of the shape of a real run, with the pointers of the strings that hold them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-length-shape-'));
  try {
    const file = join(dir, 'plan.json');
    await writeFile(file, JSON.stringify(flatPlan('doc:s', ['show {{domain:200|pfx|sfx}}', 'show x1.{{domain:200|pfx|sfx}}', 'show x1.{{domain:204|pfx|sfx}}'])));
    const report = JSON.parse((await runCli(['--file', file])).stdout);
    assert.deepEqual(report.advice, ['Fixed-length names with identical fixed parts appear in 2 lengths: 200 chars ({{domain:200|pfx|sfx}}) at /slots/plan/0/data/steps/0/args/0, /slots/plan/0/data/steps/0/args/1; 204 chars ({{domain:204|pfx|sfx}}) at /slots/plan/0/data/steps/0/args/2. Use one placeholder if they name the same object, or keep them distinct if intentional.']);
    const plain = join(dir, 'plain.json');
    await writeFile(plain, JSON.stringify(flatPlan('doc:t', ['show {{domain:200|pfx|sfx}}', 'show x1.{{domain:200|pfx|sfx}}'])));
    assert.equal(JSON.parse((await runCli(['--file', plain])).stdout).advice, undefined, 'the same name behind other characters is the same name');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('check-plan-cache.json hits atomically on repeat identical runs and invalidates on plan or knowledge changes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-action-cache-'));
  try {
    const { runDir, planFile, planObj } = await setupFrozenPlanDir(dir);
    const first = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(first.code, 0, first.stderr);
    const cachePath = join(runDir, 'check-plan-cache.json');
    const cacheDoc = JSON.parse(await readFile(cachePath, 'utf8')) as { schema: string; entries: Record<string, { code: number; stdout: string; stderr: string }> };
    assert.equal(cacheDoc.schema, 'case-check-plan-cache@1');
    const keys = Object.keys(cacheDoc.entries);
    assert.equal(keys.length, 1);
    cacheDoc.entries[keys[0]!]!.stdout = JSON.stringify({ ...JSON.parse(first.stdout), cache_hit_sentinel: 1 }) + '\n';
    await writeFile(cachePath, JSON.stringify(cacheDoc));

    const hit = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(hit.code, 0);
    assert.equal(JSON.parse(hit.stdout).cache_hit_sentinel, 1);

    const changed = structuredClone(planObj); changed.slots.plan[0]!.data.steps[0]!.args = ['widget unknown cmd'];
    await writeFile(planFile, JSON.stringify(changed));
    const missPlan = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(missPlan.code, 1);
    assert.equal(Object.keys(JSON.parse(await readFile(cachePath, 'utf8')).entries).length, 2);

    const oldNodes = await readFile(join(runDir, 'knowledge', 'nodes.jsonl'), 'utf8');
    const newNodes = oldNodes.replace('widget health interval', 'widget other interval');
    assert.notEqual(newNodes, oldNodes);
    await writeFile(join(runDir, 'knowledge', 'nodes.jsonl'), newNodes);
    await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(Object.keys(JSON.parse(await readFile(cachePath, 'utf8')).entries).length, 3);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('check-plan-cache.json keeps the Hub check cache hit when parallel sibling ready plans appear', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'plan-cache-ready-'));
  try {
    const { runDir, planFile, planObj } = await setupFrozenPlanDir(dir, join(dir, 'cases', '00', 'plan', '00.json'));
    const first = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(first.code, 0, first.stderr);
    const cachePath = join(runDir, 'check-plan-cache.json');
    const cacheDoc = JSON.parse(await readFile(cachePath, 'utf8')) as { schema: string; entries: Record<string, { code: number; stdout: string; stderr: string }> };
    const [key] = Object.keys(cacheDoc.entries);
    cacheDoc.entries[key!]!.stdout = JSON.stringify({ ...JSON.parse(first.stdout), cache_hit_sentinel: 1 }) + '\n';
    await writeFile(cachePath, JSON.stringify(cacheDoc));

    await mkdir(join(dir, 'cases', '01', 'ready'), { recursive: true });
    await writeFile(join(dir, 'cases', '01', 'ready', '01.json'), JSON.stringify(planObj));
    const hitWithSibling = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(hitWithSibling.code, 0, hitWithSibling.stderr);
    assert.equal(JSON.parse(hitWithSibling.stdout).cache_hit_sentinel, 1, 'Hub check output stays from cache even when sibling ready plans appear');
    assert.equal(Object.keys(JSON.parse(await readFile(cachePath, 'utf8')).entries).length, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('plan-ir@1 lowers via check-plan --run, leaves source IR intact on disk, and fails closed on literal leaks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-ir-'));
  try {
    const { COMMAND_CATALOG, PROFILE_DOC, QUOTE } = await import('../functions/test-support.ts');
    const { caseGroup, frozenRun, writeDownload } = await import('../testing/frozen-run.ts');
    const cg = caseGroup({}, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
    const runDir = join(dir, 'ir-run');
    await writeDownload(runDir, frozenRun({ groups: [cg.group], sources: cg.sources, items: [{ id: 'doc:c', label: '合成', location: QUOTE.reference, fields: { expected_nodes: [{ reference: QUOTE.reference, text: QUOTE.text }] } }], root: COMMAND_CATALOG.root, command_policy: COMMAND_CATALOG.policy }), COMMAND_CATALOG as never, cg.objects);
    const irObj = {
      schema: 'plan-ir@1', item: 'doc:c', handling: 'handled', text: 'IR 合成计划',
      address_bindings: { srv: { role: 'backend_server', family: 'ipv4' } },
      steps: [
        { object: 'widget-seat', method: 'configure', args: ['widget health interval 60'], keywords: {}, author_step_refs: ['A1'] },
        { object: 'widget-host', method: 'shell', args: ['echo ${addr:srv}'], keywords: {} },
      ],
      expects: [{ after: 2, locator: { reference: QUOTE.reference, span: [0, QUOTE.text.length] } }],
    };
    const irFile = join(dir, 'ir.json'), rawIr = JSON.stringify(irObj, null, 2);
    await writeFile(irFile, rawIr);
    const ok = await runCli(['--file', irFile, '--run', runDir]);
    assert.equal(ok.code, 0, ok.stderr + ok.stdout);
    const out = JSON.parse(ok.stdout);
    assert.equal(out.ir_lowered, true);
    assert.equal(out.ok, true);
    assert.equal(await readFile(irFile, 'utf8'), rawIr);

    for (const bad of [
      { ...irObj, bucket: PROFILE_DOC.bed },
      { ...irObj, steps: [{ object: 'widget-host', method: 'shell', args: ['echo 2001:db8::1'], keywords: {} }] },
      { ...irObj, steps: [{ object: 'widget-host', method: 'shell', args: ['echo 192.0.2.10'], keywords: {} }] },
    ]) {
      const badFile = join(dir, 'bad-ir.json');
      await writeFile(badFile, JSON.stringify(bad));
      const res = await runCli(['--file', badFile, '--run', runDir]);
      assert.equal(res.code, 1);
      assert.equal(JSON.parse(res.stdout).ok, false);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('check-plan tells of a command the device rejected before and accepts the plan, also from the cache, and says nothing once its setup changed or the failure is of the device', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-check-repeat-'));
  try {
    const { extractPriorDeviceRejections } = await import('../functions/rework-history.ts');
    const planFile = join(dir, 'cases', '03', 'plan', '03.json');
    const { runDir, planObj, QUOTE } = await setupFrozenPlanDir(dir, planFile);

    // 1. Clean first check passes and populates check-plan-cache.json
    const first = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(first.code, 0, first.stderr + first.stdout);
    assert.equal(JSON.parse(first.stdout).ok, true);

    // 2. Write pipeline.json recording round-1 execution_refused on 'widget health interval 60'
    const returnsIndex = {
      schema: 'device-returns@1',
      jobs: [{
        job: 'c'.repeat(64),
        outcome: 'effective',
        rows: [{
          item: 'auto-03',
          verdict: 'fail',
          syntax_rejected: [],
          execution_refused: [{ session: 'dut0.txt', prompt: 'dut0(config)#', command: 'widget health interval 60', reply: ['Prerequisite not configured', 'Failed to execute the command'] }],
        }],
      }],
    };
    const priorRejections = extractPriorDeviceRejections({
      returnsIndex,
      caseIds: new Set(['auto-03', 'doc:c']),
      priorPlanRaw: planObj,
      round: 1,
    });
    assert.equal(priorRejections.length, 1);
    const pipelinePath = join(dir, 'pipeline.json');
    const writePipeline = (attribution: string) => writeFile(pipelinePath, JSON.stringify({
      schema: 'compile-pipeline@1',
      width: 1,
      max_attempts: 5,
      model: 'synthetic-model',
      recompose_run: 'run_r',
      plan_run: 'run_p',
      recompose_dir: 'recompose-run',
      plan_dir: 'run',
      records_dir: 'records',
      cases: [{
        k: '03',
        autoid: 'auto-03',
        title: '合成用例',
        recompose: { index: '03', item: 'n/03' },
        plan: { index: '03', item: 'doc:c' },
        stage: 'writing',
        attempts: { recompose: 1, write: 1 },
        prior: [{ plans: 'rework-2/prior-plans', returns: 'returns-1', attribution }],
        prior_rejections: priorRejections,
      }],
    }));
    await writePipeline('producer_error');

    // The answer kept for the plan before is not given again: the same plan is accepted, with what the device said. A second call reads it from the cache.
    for (const _call of ['checked', 'from the cache']) {
      const told = await runCli(['--file', planFile, '--run', runDir]), out = JSON.parse(told.stdout);
      assert.deepEqual([told.code, out.ok, out.problems], [0, true, []], told.stdout);
      assert.match(out.advice[0], /round 1, "widget health interval 60" through widget-seat\.configure, device reply: .*Prerequisite not configured/);
      for (const line of out.advice) assertEnglish(line);
    }

    // 3. Behind a setup in another order the command is not sent as it was.
    const reordered = structuredClone(planObj);
    const origSteps = reordered.slots.plan[0]!.data.steps;
    reordered.slots.plan[0]!.data.steps = [origSteps[1]!, origSteps[0]!, origSteps[2]!];
    reordered.slots.plan[0]!.data.expects = [{ text: QUOTE.text, quote: { ...QUOTE }, after: 2 }];
    await writeFile(planFile, JSON.stringify(reordered));
    const allowedReordered = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(allowedReordered.code, 0, allowedReordered.stderr + allowedReordered.stdout);
    assert.doesNotMatch(allowedReordered.stdout, /has rejected/);

    // 4. The plan as it was, with a failure the analysis attributes to the device (decision 218): the command is sent again on purpose.
    await writeFile(planFile, JSON.stringify(planObj));
    await writePipeline('target_side');
    const allowedTargetSide = await runCli(['--file', planFile, '--run', runDir]);
    assert.equal(allowedTargetSide.code, 0, allowedTargetSide.stderr + allowedTargetSide.stdout);
    assert.doesNotMatch(allowedTargetSide.stdout, /has rejected/);

    // Scope writers use global case directories. Read the state of the scope that owns the frozen run, and recover
    // a rejection from the same round's files if the earlier checkpoint did not have the sent_through field.
    await writePipeline('producer_error');
    const priorState = JSON.parse(await readFile(pipelinePath, 'utf8'));
    const scope = join(dir, 'compile-scopes', '2'), laterRun = join(scope, 'rework-2', 'plan-run');
    await mkdir(laterRun, { recursive: true });
    await writeFile(join(scope, 'pipeline.json'), JSON.stringify(priorState));
    await writePipeline('target_side');
    assert.deepEqual(await priorRejectionsBeside(planFile, 'doc:c', laterRun), priorRejections);
    for (const row of priorState.cases[0].prior_rejections) delete row.sent_through;
    await writeFile(join(scope, 'pipeline.json'), JSON.stringify(priorState));
    await mkdir(join(dir, 'rework-2', 'prior-plans'), { recursive: true });
    await mkdir(join(dir, 'returns-1'), { recursive: true });
    await writeFile(join(dir, 'rework-2', 'prior-plans', '03.json'), JSON.stringify(planObj));
    await writeFile(join(dir, 'returns-1', 'index.json'), JSON.stringify(returnsIndex));
    assert.deepEqual(await priorRejectionsBeside(planFile, 'doc:c', laterRun), priorRejections);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
