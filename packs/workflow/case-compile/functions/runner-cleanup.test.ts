// The runner's own cleanup (decision 112): the runner clears every listed object at each case boundary and at the end of a
// workbook, from the prefix rules of its clear source tested against each sent line, first hit. A live configuration command
// Synthetic commands, objects and digests only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkCommandsKnown, checkContractShape } from './checks.ts';
import { parseRuntimeContract, runtimeDigest, stripAdditions } from './runtime-contract.ts';
import { editSubjectDoc } from './test-support.ts';
import { readObjectByRef } from './text.ts';
import { fixture, cleanup } from '../testing/inverse-alternatives.ts';
import { lockedTreeOf, type FlatCatalog } from '../testing/locked-tree.ts';

const SOURCE = 'fixture/runner-cleanup-rules', SHA = 'c'.repeat(64);
type Value = ReturnType<typeof fixture>;
type Doc = Record<string, any>;

/** The fixture with a runner cleanup declaration; `pin` also records the source digest in the original contract. */
function declared(
  value: Value,
  rules: Array<{ prefixes: string[]; clears?: string[]; line?: number }>,
  options: { objects?: string[]; pin?: string; order?: { rule_match: 'first_hit'; tail: string[]; before: Array<[string, string]> } } = {},
): Value {
  return editSubjectDoc(value, 'contract', (doc: Doc) => {
    doc.cleanup = { source: SOURCE, sha256: SHA, objects: options.objects ?? ['widget-seat'], ...(options.order ? { order: options.order } : {}), rules };
    if (options.pin !== undefined) {
      doc.source_hashes = { ...doc.source_hashes, [SOURCE]: options.pin };
      doc.original.contract_sha256 = runtimeDigest(stripAdditions(doc)!);
    }
    doc.contract_sha256 = runtimeDigest(doc);
  });
}
const verdicts = (rows: Array<{ verdict: string }>) => rows.map((row) => row.verdict);

test('a configuration command a runner rule covers needs no inverse, and the contract check says which rule and how far it is pinned', () => {
  const bare = fixture(['demo pool add one 10']);
  assert.ok(checkCommandsKnown(bare).some((row) => row.verdict === 'fail' && row.statement.includes('缺同设备、逆序的清理操作')), 'without the declaration the inverse is required');
  const value = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo lamp'], line: 7 }, { prefixes: ['demo pool'], line: 9 }]);
  assert.deepEqual(verdicts(checkCommandsKnown(value)), ['pass'], JSON.stringify(checkCommandsKnown(value)));
  const [shape] = checkContractShape(value);
  assert.equal(shape?.verdict, 'pass', JSON.stringify(shape));
  assert.match(shape!.statement, /其中 1 条配置命令由执行器自己清理，不要求逆命令（规则 fixture\/runner-cleanup-rules@cccccccccccc：自第 2 条用例开始前及整本关闭连接时，按清配对象（widget-seat）上发出的配置命令行逐条比前缀、第一条命中即用；原执行器规则的源文件摘要表里没有这个文件，摘要只是 Hub 侧声明，跳转机上的字节未检查）/);
  assert.match(shape!.statement, /widget-seat 的“demo pool add one 10”（规则 2，fixture\/runner-cleanup-rules 第 9 行，前缀“demo pool”）/);
  const data = (shape as { data?: { runner_cleanup?: { pinned: boolean; covered: unknown[] } } }).data;
  assert.equal(data?.runner_cleanup?.pinned, false);
  assert.equal(data?.runner_cleanup?.covered.length, 1);
});

test('a cleanup step that is no declared inverse says the runner already covers this device, so the step can go', () => {
  const value = declared(fixture(['demo pool add one 10', cleanup('demo lamp dim')]), [{ prefixes: ['demo pool'], line: 12 }]);
  const rows = checkCommandsKnown(value);
  assert.ok(rows.some((row) => row.verdict === 'fail' && row.statement.includes('清理段含没有对应执行命令的额外配置操作：“demo lamp dim”不是本设备任何配置的声明撤销命令；本设备 1 条配置由执行器自己清理，不用写清理，删掉这步')), JSON.stringify(rows));
});

test('a command outside every rule, or on an object the runner does not clear, still needs its inverse', () => {
  const outside = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo lamp'] }]);
  assert.ok(checkCommandsKnown(outside).some((row) => row.verdict === 'fail' && row.statement.includes('缺同设备、逆序的清理操作')), JSON.stringify(checkCommandsKnown(outside)));
  const other = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo pool'] }], { objects: ['widget-host'] });
  assert.ok(checkCommandsKnown(other).some((row) => row.verdict === 'fail' && row.statement.includes('缺同设备、逆序的清理操作')), JSON.stringify(checkCommandsKnown(other)));
});

test('an explicit inverse of a covered command is still accepted, and uncovered ones keep their reverse-order pairing', () => {
  const explicit = declared(fixture(['demo pool add one 10', cleanup('no demo pool add one')]), [{ prefixes: ['demo pool'] }]);
  assert.deepEqual(verdicts(checkCommandsKnown(explicit)), ['pass'], JSON.stringify(checkCommandsKnown(explicit)));
  assert.doesNotMatch(checkContractShape(explicit)[0]!.statement, /由执行器自己清理/, 'the case undid it itself');
  for (const lines of [['demo pool add one 10', 'demo feature on', cleanup('demo feature off')], ['demo feature on', 'demo pool add one 10', cleanup('demo feature off')]]) {
    const mixed = declared(fixture(lines), [{ prefixes: ['demo pool'] }]);
    assert.deepEqual(verdicts(checkCommandsKnown(mixed)), ['pass'], JSON.stringify(checkCommandsKnown(mixed)));
  }
  const missing = declared(fixture(['demo pool add one 10', 'demo feature on']), [{ prefixes: ['demo pool'] }]);
  assert.ok(checkCommandsKnown(missing).some((row) => row.verdict === 'fail' && row.statement.includes('demo/feature')), 'the uncovered switch still needs its declared inverse');
});

test('the declaration is a closed @2 addition: pinned by the original source digest when recorded, refused when it differs', () => {
  const pinned = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo pool'] }], { pin: SHA });
  const pinnedDoc = readObjectByRef(pinned.objects, pinned.subject.contract) as Doc;
  const parsed = parseRuntimeContract(pinnedDoc);
  assert.ok(parsed.ok, JSON.stringify(parsed));
  assert.equal(parsed.contract.cleanup?.pinned, true);
  assert.equal(parsed.contract.pinned.identity, pinnedDoc.original.contract_sha256, 'the gateway identity is the original one, without the addition');
  assert.match(checkContractShape(pinned)[0]!.statement, /原执行器规则的源文件摘要表记了同一摘要/);
  const differs = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo pool'] }], { pin: 'd'.repeat(64) });
  const refused = parseRuntimeContract(readObjectByRef(differs.objects, differs.subject.contract));
  assert.ok(!refused.ok && refused.problems.some((p) => p.pointer === '/cleanup/sha256'), JSON.stringify(refused));
  const unknownObject = declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo pool'] }], { objects: ['widget-absent'] });
  const absent = parseRuntimeContract(readObjectByRef(unknownObject.objects, unknownObject.subject.contract));
  assert.ok(!absent.ok && absent.problems.some((p) => p.pointer === '/cleanup/objects/0'), JSON.stringify(absent));
  const extra = editSubjectDoc(declared(fixture(['demo pool add one 10']), [{ prefixes: ['demo pool'] }]), 'contract', (doc: Doc) => {
    doc.cleanup.commands = ['clear demo all'];
    doc.contract_sha256 = runtimeDigest(doc);
  });
  const closed = parseRuntimeContract(readObjectByRef(extra.objects, extra.subject.contract));
  assert.ok(!closed.ok && closed.problems.some((p) => p.pointer === '/cleanup'), 'clear commands are never declared');
});

test('rules that stand in two files are pinned by the digests of both, and are not where one of them is not in the table', () => {
  const files = ['fixture/clear.py', 'fixture/clearing.py'], digests = ['1'.repeat(64), '2'.repeat(64)], both = createHash('sha256').update(files.map((file, n) => `${digests[n]} ${file}\n`).join('')).digest('hex');
  const read = (sha256: string, known: number) => {
    const value = editSubjectDoc(fixture(['demo pool add one 10']), 'contract', (doc: Doc) => {
      doc.cleanup = { source: files.join(' and '), sha256, objects: ['widget-seat'], rules: [{ prefixes: ['demo pool'], line: 9 }] };
      doc.source_hashes = { ...doc.source_hashes, ...Object.fromEntries(files.slice(0, known).map((file, n) => [file, digests[n]])) };
      doc.original.contract_sha256 = runtimeDigest(stripAdditions(doc)!); doc.contract_sha256 = runtimeDigest(doc);
    });
    const parsed = parseRuntimeContract(readObjectByRef(value.objects, value.subject.contract)) as { ok: boolean; contract?: { cleanup?: { pinned: boolean } } };
    return parsed.ok ? parsed.contract!.cleanup!.pinned : null;
  };
  assert.deepEqual([read(both, 2), read(both, 1), read(SHA, 2)], [true, false, null]);
});

test('optional clears and order are validated, disclosed when present, and refuse runner-owned save/cleanup steps placed in cleanup:true', () => {
  const order = { rule_match: 'first_hit' as const, tail: ['demo mode manual'], before: [['clear demo a', 'clear demo b'] as [string, string]] };
  const rules = [{ prefixes: ['demo pool'], clears: ['clear demo pool'], line: 17 }, { prefixes: ['demo mode'], clears: ['demo mode manual'], line: 120 }];
  const withOrder = declared(fixture(['demo mode auto']), rules, { order });
  const parsed = parseRuntimeContract(readObjectByRef(withOrder.objects, withOrder.subject.contract));
  assert.ok(parsed.ok, JSON.stringify(parsed));
  assert.deepEqual(parsed.contract.cleanup?.order, order);
  assert.deepEqual(parsed.contract.cleanup?.rules[1]?.clears, ['demo mode manual']);

  const badOrder = editSubjectDoc(declared(fixture(['demo mode auto']), rules, { order }), 'contract', (doc: Doc) => {
    doc.cleanup.order = { rule_match: 'last_hit', tail: [], before: [] };
    doc.contract_sha256 = runtimeDigest(doc);
  });
  assert.equal(parseRuntimeContract(readObjectByRef(badOrder.objects, badOrder.subject.contract)).ok, false);

  const inMain = declared(fixture(['demo mode auto', 'demo mode manual']), rules, { order });
  const [okShape] = checkContractShape(inMain);
  assert.equal(okShape?.verdict, 'pass', JSON.stringify(okShape));
  assert.match(okShape!.statement, /触发 “demo mode manual”/);
  assert.match(okShape!.statement, /“demo mode manual” 放在清理末尾/);
  assert.match(okShape!.statement, /顺序约束：“clear demo a”先于“clear demo b”/);

  for (const plan of [
    ['demo pool add one 10', cleanup('demo mode manual')],
    ['demo pool add one 10', 'demo relay enable', cleanup('demo mode manual'), cleanup('demo relay disable')],
  ]) {
    const refused = declared(fixture(plan), rules, { order });
    const rows = checkCommandsKnown(refused);
    assert.ok(rows.some((r) => r.verdict === 'fail' && r.statement.includes('这一步由执行器在清理时做') && r.statement.includes('在清理的末尾执行')), JSON.stringify(rows));
    const [shapeRow] = checkContractShape(refused);
    assert.equal(shapeRow?.verdict, 'fail', JSON.stringify(shapeRow));
    assert.match(shapeRow!.statement, /其中 1 条配置命令由执行器自己清理/);
    assert.equal((shapeRow as { data?: { runner_cleanup?: { covered: unknown[] } } }).data?.runner_cleanup?.covered.length, 1);
  }

  // Both arguments of demo feature have a declared opposite here, so nobody can say what undoes it.
  const open = fixture(['demo pool add one 10', 'demo feature on on']), feature = (open.subject.command_catalog as { entries: Array<{ words: string[]; signatures: Array<{ params: unknown[] }> }> }).entries.find((entry) => entry.words.join(' ') === 'demo feature')!.signatures[0]!;
  feature.params.push(structuredClone(feature.params[0]));
  const withUnknown = declared(open, [{ prefixes: ['demo pool'], clears: ['clear demo pool'], line: 17 }]);
  const [unknownRow] = checkContractShape(withUnknown);
  assert.equal(unknownRow?.verdict, 'inconc', JSON.stringify(unknownRow));
  assert.match(unknownRow!.statement, /其中 1 条配置命令由执行器自己清理/);
  assert.equal((unknownRow as { data?: { runner_cleanup?: { covered: unknown[] } } }).data?.runner_cleanup?.covered.length, 1);
});

test('runner-wide clearing does not discharge a declared sibling or enum inverse',async()=>{
 for(const command of ['demo switch on','demo feature on']){
  const value=declared(fixture([command]),[{prefixes:['demo'],clears:['clear demo all']}]);
  const rows=checkContractShape(value);assert.ok(rows.some(row=>row.verdict==='fail'&&row.statement.includes('off')),JSON.stringify(rows));
  const {checkPlanObject}=await import('../tools/check-plan.ts');
  const {frozenRun,groupFromSubject}=await import('../testing/frozen-run.ts');
  const cg=groupFromSubject(value);
  const run=frozenRun({groups:[cg.group],sources:cg.sources,items:[{id:'synthetic-item'}],root:(value.subject.command_catalog as any).root,command_policy:(value.subject.command_catalog as any).policy});
  const plan={item:'synthetic-item',handling:'handled',slots:{plan:[{text:'合成计划',data:value.subject.data}]}};
  const local=checkPlanObject('synthetic.json',plan,run,lockedTreeOf(value.subject.command_catalog as FlatCatalog),undefined,undefined,cg.objects);
  assert.equal(local.ok,false);assert.ok(local.problems.some(problem=>problem.message.includes('off')));
 }
});

test('declared inverse before runner cleanup is required on the same device, including a different product spelling',()=>{
 for(const [on,off]of [['demo switch on','demo switch off'],['demo feature on','demo feature off'],['demo relay enable','demo relay disable']]){
  const good=declared(fixture([on,cleanup(off)]),[{prefixes:['demo'],clears:['clear demo all']}]);assert.ok(checkContractShape(good).every(row=>row.verdict==='pass'),JSON.stringify(checkContractShape(good)));
  const wrongDevice=declared(fixture([on,cleanup(off)]),[{prefixes:['demo'],clears:['clear demo all']}]);(wrongDevice.subject.data as any).steps[1].object='widget-host';assert.ok(checkContractShape(wrongDevice).some(row=>row.verdict!=='pass'));
 }
 const cancelled=declared(fixture(['demo switch on','demo switch off']),[{prefixes:['demo'],clears:['clear demo all']}]);assert.ok(checkContractShape(cancelled).every(row=>row.verdict==='pass'));
});

test('an explicit runner clear cannot run before the declared paired inverse',()=>{
 const build=(lines:Array<string|{line:string;cleanup:true}>)=>{
  const value=editSubjectDoc(declared(fixture(lines),[{prefixes:['demo'],clears:['clear demo all']}]),'contract',(contract:Doc)=>{contract.effects.effect_0.command_scope.push('/commands/clear');contract.contract_sha256=runtimeDigest(contract);}),catalog=value.subject.command_catalog as any;
  catalog.entries.push({words:['clear','demo','all'],reference:'tree:'+catalog.root+'/commands/clear/demo/all',signatures:[{id:'1',reference:'src:'+'b'.repeat(64)+'/xml@1/x/clear/arguments',params:[]}]});
  catalog.policy.read_only.push('/commands/clear');
  return value;
 };
 for(const clear of ['clear demo all','clear   demo all']){
  const wrong=build(['demo switch on',clear,cleanup('demo switch off')]);
  assert.ok(checkContractShape(wrong).some(row=>row.verdict==='fail'&&row.statement.includes('先执行')),clear);
 }
 const correct=build(['demo switch on','demo switch off','clear demo all']);assert.ok(checkContractShape(correct).every(row=>row.verdict==='pass'),JSON.stringify(checkContractShape(correct)));
});
