import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { contractCanonical, interfaceDigest, interfaceForm, runtimeDigest, parseRuntimeContract, runtimeMethod, RUNTIME_ADDITIONS, stripAdditions } from './runtime-contract.ts';
import FORMAT from '../tables/runtime-contract-format.json' with { type: 'json' };
import { isRecord } from './text.ts';
import { runtimeDocument, signRuntime } from '../testing/runtime.ts';
import { saidToBoth } from '../testing/both-readers.ts';
import { CONTRACT_DOC } from './test-support.ts';
test('canonical bytes match the runner sorted compact UTF-8 algorithm independently', () => {
  const expected = '{"a":"文字","z":[1,true,null]}';
  assert.equal(contractCanonical({ z: [1, true, null], a: '文字' }), expected);
  assert.equal(runtimeDigest({ z: [1, true, null], contract_sha256: 'ignored', a: '文字' }), createHash('sha256').update(expected, 'utf8').digest('hex'));
});
test('original-format contract identity and enabled selection; defaults never copied', () => {
  const raw = runtimeDocument(); const read = parseRuntimeContract(raw, { digest: raw.contract_sha256, runtimeVersion: raw.runtime.minimum_version });
  assert.equal(read.ok, true, JSON.stringify(read)); if (!read.ok) return;
  assert.equal(read.contract.enabled.length, 5);
  for (const method of ['cycle', 'hidden', 'candidate']) assert.ok(!read.contract.enabled.some((e) => e.method === method));
  assert.equal(runtimeMethod(read.contract, 'widget-seat', 'credential')?.parameters[0].redacted, true);
  assert.ok(!JSON.stringify(read.contract).includes('default'));
});
test('one changed byte or an older correctly signed identity cannot match the published expectation', () => {
  const original = runtimeDocument(); const changed = structuredClone(original); changed.entries[0].reason = 'changed';
  assert.equal(parseRuntimeContract(changed).ok, false);
  const old = structuredClone(original); old.runtime.minimum_version = 'synthetic-runtime-v1';
  assert.equal(parseRuntimeContract(signRuntime(old), { runtimeVersion: original.runtime.minimum_version, digest: original.contract_sha256 }).ok, false);
});
for (const [name, mutate] of Object.entries({
  schema: (v: any) => { v.schema = 'compile-contract@1'; }, complete: (v: any) => { v.complete = false; },
  status: (v: any) => { v.entries[0].status = 'unknown-status'; }, dispatch: (v: any) => { v.entries[0].dispatch = 'unknown-dispatch'; }, kind: (v: any) => { v.entries[0].signature.parameters[0].kind = 'unknown-kind'; },
  authority: (v: any) => { v.entries[0].status_authority = 'unknown-source'; }, object: (v: any) => { v.objects.push(v.objects[0]); }, pair: (v: any) => { v.entries.push(v.entries[0]); }, disabled: (v: any) => { v.objects[0].status = 'disabled'; },
  partition: (v: any) => { v.entries[0].signature.required = []; },
})) test(`whole-document refusal with pointer: ${name}`, () => {
  const raw = runtimeDocument(); mutate(raw); const read = parseRuntimeContract(signRuntime(raw));
  assert.equal(read.ok, false); if (read.ok) return; assert.ok(read.problems.length); assert.ok(read.problems.every((p) => p.pointer.startsWith('/') && p.fix.length > 0));
});
for (const [key, value] of [['float', 1.5], ['unsafe', Number.MAX_SAFE_INTEGER + 1], ['astral-😀', 1]] as const) test(`cannot prove JSON identity for ${key}`, () => {
  const raw = { ...runtimeDocument(), atlas_snapshot: { [key]: value } }; const read = parseRuntimeContract(raw);
  assert.equal(read.ok, false); if (!read.ok) assert.ok(read.problems.some((p) => p.pointer.startsWith('/atlas_snapshot/')));
});
test('all fixed authorities and signed receipt sources are format values', () => {
  for (const authority of ['project_policy:excel-authoring-v1', 'mirror_ast:reachability-and-lifecycle', 'mirror_ast:active-runtime-call-chain', 'mirror_ast:pure-execute-action-v1', 'bed_topology:network_topology.json', `device_receipt_set:${'c'.repeat(64)}`]) {
    const raw = runtimeDocument(); raw.entries[0].status_authority = authority; assert.equal(parseRuntimeContract(signRuntime(raw)).ok, true);
  }
});
test('unpaired surrogate values refuse identity while ordinary astral text remains valid UTF-8', () => {
  assert.throws(() => runtimeDigest({ value: '\ud800' }));
  const raw = runtimeDocument(); (raw.atlas_snapshot as Record<string, unknown>).caption = '合成 😀'; assert.equal(parseRuntimeContract(signRuntime(raw)).ok, true);
});

// ---- real-contract shape (the case-compile-real-contract task): object names in `e`, @2 carries the pinned original ----
function eKeyedDocument() {
  const raw = runtimeDocument();
  raw.objects = raw.objects.map((object: { name: string; status: string }) => ({ e: object.name, status: object.status })) as unknown as typeof raw.objects;
  return signRuntime(raw);
}
test('object names in the key e are read; name stays accepted; both present and equal is fine', () => {
  const read = parseRuntimeContract(eKeyedDocument(), { digest: eKeyedDocument().contract_sha256, runtimeVersion: 'synthetic-runtime-v2' });
  assert.equal(read.ok, true, JSON.stringify(read)); if (!read.ok) return;
  assert.deepEqual(read.contract.objects, ['widget-seat', 'widget-host', 'widget-check', 'widget-clock', 'widget-disabled']);
  const both = eKeyedDocument(); (both.objects[0] as unknown as Record<string, unknown>).name = 'widget-seat';
  assert.equal(parseRuntimeContract(signRuntime(both)).ok, true);
});
test('an object writing both e and name with different values is refused whole-document', () => {
  const raw = eKeyedDocument(); (raw.objects[0] as unknown as Record<string, unknown>).name = 'another-seat';
  const read = parseRuntimeContract(signRuntime(raw));
  assert.equal(read.ok, false); if (!read.ok) assert.ok(read.problems.some((p) => p.pointer === '/objects/0/e'));
});
/** A @2 document built on an original: additions on top, the original declared by identity and byte digest. */
function v2Document(original: ReturnType<typeof runtimeDocument>) {
  const originalBytes = Buffer.from(contractCanonical(original), 'utf8');
  const originalIdentity = runtimeDigest(original);
  const bytes = createHash('sha256').update(originalBytes).digest('hex');
  const base: Record<string, unknown> = { ...original, schema: 'runtime-contract@2' };
  base.entries = (base.entries as Array<Record<string, unknown>>).map((entry) => ({ ...entry, typed_authority: { source: 'fixture:synthetic' } }));
  const withAdditions = { ...base, types: { fixture: true }, roles: {}, effects: {} };
  return { document: signRuntime({ ...withAdditions, original: { contract_sha256: originalIdentity, sha256: bytes } }), originalIdentity, bytes, canonical: contractCanonical(original) };
}
test('a runtime-contract@2 document declares the pinned original: stripping the additions recovers it and the pinned identity is the original one', () => {
  const original = runtimeDocument(); const v2 = v2Document(original);
  const read = parseRuntimeContract(v2.document);
  assert.equal(read.ok, true, JSON.stringify(read)); if (!read.ok) return;
  assert.equal(read.contract.pinned.identity, v2.originalIdentity, '钉住的身份是原执行器规则的规范身份，不是 @2 重算的摘要');
  assert.notEqual(read.contract.digest, v2.originalIdentity);
  assert.equal(read.contract.pinned.bytes, v2.bytes);
  // Removing the additions recovers the original contract exactly: same canonical bytes, same identity.
  const recovered = stripAdditions(v2.document as Record<string, unknown>)!;
  assert.equal(contractCanonical(recovered), v2.canonical, '去掉增补后逐字节恢复原执行器规则的规范形式');
  assert.equal(runtimeDigest(recovered), v2.originalIdentity);
});
test('stripping runtime.block_model recovers the original canonical digest and the @2 document still parses', () => {
  const original = runtimeDocument();
  const built = v2Document(original);
  const document = structuredClone(built.document) as Record<string, any>;
  document.runtime = { ...document.runtime, block_model: { schema: 'case-compile.block-runtime@1', synthetic: true } };
  delete document.contract_sha256;
  const signed = signRuntime(document);
  const recovered = stripAdditions(signed)!;
  assert.ok(isRecord(recovered.runtime));
  assert.equal(recovered.runtime.block_model, undefined);
  assert.equal(recovered.runtime.runner_sha256, original.runtime.runner_sha256);
  assert.equal(recovered.runtime.found_times_supported, original.runtime.found_times_supported);
  assert.equal(runtimeDigest(recovered), built.originalIdentity);
  assert.equal(contractCanonical(recovered), built.canonical);
  const read = parseRuntimeContract(signed);
  assert.equal(read.ok, true, JSON.stringify(read));
});
test('runtime.block_model and runtime.checkpoint_two_argument strip back to the original digest and the @2 document still parses', () => {
  const original = runtimeDocument();
  const built = v2Document(original);
  const document = structuredClone(built.document) as Record<string, any>;
  document.runtime = { ...document.runtime, checkpoint_two_argument: true, block_model: { schema: 'case-compile.block-runtime@1', synthetic: true } };
  delete document.contract_sha256;
  const signed = signRuntime(document);
  const recovered = stripAdditions(signed)!;
  assert.ok(isRecord(recovered.runtime));
  assert.equal(recovered.runtime.block_model, undefined);
  assert.equal(recovered.runtime.checkpoint_two_argument, undefined);
  assert.equal(recovered.runtime.runner_sha256, original.runtime.runner_sha256);
  assert.equal(recovered.runtime.found_times_supported, original.runtime.found_times_supported);
  assert.equal(runtimeDigest(recovered), built.originalIdentity);
  assert.equal(contractCanonical(recovered), built.canonical);
  const read = parseRuntimeContract(signed);
  assert.equal(read.ok, true, JSON.stringify(read));
});
test('a runtime field other than the closed additions still refuses the pinned original identity', () => {
  const built = v2Document(runtimeDocument());
  const document = structuredClone(built.document) as Record<string, any>;
  document.runtime = { ...document.runtime, checkpoint_two_argument: true, block_model: { schema: 'case-compile.block-runtime@1' } };
  for (const mutate of [
    (value: Record<string, any>) => { value.runtime.found_times_supported = true; },
    (value: Record<string, any>) => { value.runtime.runner_sha256 = 'b'.repeat(64); },
    (value: Record<string, any>) => { value.runtime.synthetic_extra = true; },
  ]) {
    const tampered = structuredClone(document);
    mutate(tampered);
    delete tampered.contract_sha256;
    const read = parseRuntimeContract(signRuntime(tampered));
    assert.equal(read.ok, false);
    if (!read.ok) assert.ok(read.problems.some((problem) => problem.pointer === '/original'));
  }
});
test('a runtime without block_model or checkpoint_two_argument recovers the same original identity', () => {
  const built = v2Document(runtimeDocument());
  const document = built.document as Record<string, unknown>;
  assert.deepEqual(RUNTIME_ADDITIONS, ['block_model', 'checkpoint_two_argument']);
  assert.ok(isRecord(document.runtime));
  assert.equal(document.runtime.block_model, undefined);
  assert.equal(document.runtime.checkpoint_two_argument, undefined);
  const recovered = stripAdditions(document)!;
  assert.equal(recovered.runtime, document.runtime);
  assert.equal(runtimeDigest(recovered), built.originalIdentity);
  assert.equal(contractCanonical(recovered), built.canonical);
  assert.equal(parseRuntimeContract(built.document).ok, true);
});
test('the expected identity of a @2 document is the pinned original, not the recomputed @2 digest', () => {
  const v2 = v2Document(runtimeDocument());
  const good = parseRuntimeContract(v2.document, { digest: v2.originalIdentity, runtimeVersion: 'synthetic-runtime-v2' });
  assert.equal(good.ok, true, JSON.stringify(good));
  const wrong = parseRuntimeContract(v2.document, { digest: (v2.document as { contract_sha256: string }).contract_sha256, runtimeVersion: 'synthetic-runtime-v2' });
  assert.equal(wrong.ok, false);
});
test('the interface form leaves out the members that say which bytes, and only those', () => {
  const original = runtimeDocument() as Record<string, any>;
  original.entries[0].status_authority = 'device_receipt_set:' + 'a'.repeat(64);
  const form = interfaceForm(original) as Record<string, any>;
  assert.deepEqual(FORMAT.interface, { omitted: ['contract_sha256', 'source_hashes', 'certification', 'atlas_snapshot', 'interface'], runtime_omitted: ['runner_source', 'runner_sha256'], source_omitted: ['line'], source_in: ['objects', 'entries', 'execute_actions'] });
  assert.deepEqual(Object.keys(form).sort(), ['complete', 'entries', 'execute_actions', 'objects', 'runtime', 'schema']);
  assert.deepEqual(form.runtime, { minimum_version: 'synthetic-runtime-v2', found_times_supported: false });
  assert.deepEqual(form.entries[0].source, { path: 'fixture/runtime.py' });
  assert.equal(form.entries[0].status_authority, 'device_receipt_set:');
  assert.equal(form.entries[1].status_authority, 'project_policy:excel-authoring-v1');
  const { source: _source, status_authority: _authority, ...declared } = original.entries[0];
  const { source: _formSource, status_authority: _formAuthority, ...kept } = form.entries[0];
  assert.deepEqual(kept, declared, 'every other member of a declaration is in the form as it is');
  assert.equal(original.entries[0].source.line, 1, 'the document itself is not changed');
});
const certified = () => { const original = runtimeDocument() as Record<string, any>; original.entries[0].status_authority = 'device_receipt_set:' + 'a'.repeat(64); return signRuntime(original) as Record<string, any>; };
for (const [name, mutate] of Object.entries({
  'a source digest': (v: any) => { v.source_hashes['fixture/runtime.py'] = 'b'.repeat(64); },
  'another source file': (v: any) => { v.source_hashes['fixture/more.py'] = 'c'.repeat(64); },
  'the runner file and its digest': (v: any) => { v.runtime.runner_source = 'fixture/other.py'; v.runtime.runner_sha256 = 'b'.repeat(64); },
  'the line a declaration stands on': (v: any) => { for (const entry of v.entries) entry.source.line += 40; },
  'the snapshot record': (v: any) => { v.atlas_snapshot = { fixture: true, revision: 2 }; },
  'the versions of the interface the runner takes': (v: any) => { v.interface = { version: '1.1', accepts: [{ version: '1.0', interface_sha256: 'e'.repeat(64) }], refuses: [] }; },
  'the certification record': (v: any) => { v.certification = { ...v.certification, receipt_count: 3, receipt_set_sha256: 'd'.repeat(64) }; },
  'the receipts behind a certified status': (v: any) => { v.entries[0].status_authority = 'device_receipt_set:' + 'b'.repeat(64); },
})) test(`a repair changes the whole digest and leaves the interface identity: ${name}`, () => {
  const before = certified(), after = structuredClone(before); mutate(after);
  assert.notEqual(runtimeDigest(after), runtimeDigest(before));
  assert.equal(interfaceDigest(after), interfaceDigest(before));
});
for (const [name, mutate] of Object.entries({
  'a signature': (v: any) => { v.entries[0].signature.parameters[0].name = 'other'; },
  'a status': (v: any) => { v.entries[0].status = 'disabled'; },
  'how a method is dispatched': (v: any) => { v.entries[0].dispatch = 'cmd_primitive'; },
  'what a method is said to do': (v: any) => { v.entries[0].h_semantics = 'synthetic other output'; },
  'a runtime capability': (v: any) => { v.runtime.found_times_supported = true; },
  'the runtime version': (v: any) => { v.runtime.minimum_version = 'synthetic-runtime-v3'; },
  'an object': (v: any) => { v.objects.push({ name: 'widget-new', status: 'enabled' }); },
  'an action': (v: any) => { v.execute_actions.push({ normalized: 'synthetic', status: 'enabled' }); },
  'the file a declaration is in': (v: any) => { v.entries[0].source.path = 'fixture/elsewhere.py'; },
  'the kind of authority a status stands on': (v: any) => { v.entries[0].status_authority = 'project_policy:excel-authoring-v1'; },
  'a member this form does not know': (v: any) => { v.future_member = { strict: true }; },
  'a runtime member this form does not know': (v: any) => { v.runtime.future_capability = true; },
})) test(`a changed declaration is another interface identity: ${name}`, () => {
  const before = certified(), after = structuredClone(before); mutate(after);
  assert.notEqual(interfaceDigest(after), interfaceDigest(before));
});
test('a @2 document that declares the interface identity of its original pins it; one that does not pins the whole digest', () => {
  const original = runtimeDocument(); const v2 = v2Document(original);
  const old = parseRuntimeContract(v2.document); assert.ok(old.ok); if (!old.ok) return;
  assert.deepEqual(old.contract.pinned, { identity: v2.originalIdentity, build: v2.originalIdentity, bytes: v2.bytes });
  const declared = interfaceDigest(original);
  const document = signRuntime({ ...v2.document, original: { ...v2.document.original, interface_sha256: declared } });
  const read = parseRuntimeContract(document); assert.ok(read.ok, JSON.stringify(read)); if (!read.ok) return;
  assert.deepEqual(read.contract.pinned, { identity: declared, build: v2.originalIdentity, bytes: v2.bytes });
  assert.notEqual(declared, v2.originalIdentity);
  assert.equal(runtimeDigest(stripAdditions(document)!), v2.originalIdentity);
  const plain = parseRuntimeContract(original); assert.ok(plain.ok); if (plain.ok) assert.deepEqual(plain.contract.pinned, { identity: original.contract_sha256, build: original.contract_sha256, bytes: null });
});
for (const [name, value] of Object.entries({ 'another digest': 'b'.repeat(64), 'the whole digest': null, 'not a digest': 'interface', 'not a text': 7 })) test(`a declared interface identity that is not the one recomputed from the original is refused at its pointer: ${name}`, () => {
  const v2 = v2Document(runtimeDocument());
  const document = signRuntime({ ...v2.document, original: { ...v2.document.original, interface_sha256: value ?? v2.originalIdentity } });
  const read = parseRuntimeContract(document);
  assert.equal(read.ok, false); if (!read.ok) assert.deepEqual(read.problems.map((problem) => [problem.pointer, problem.message]), [['/original/interface_sha256', '声明的接口身份与按原执行器规则重算的不一致']]);
});
for (const [name, mutate] of Object.entries({
  missing: (v: any) => { delete v.original; },
  shape: (v: any) => { v.original = { contract_sha256: 'not-a-digest' }; },
  wrongIdentity: (v: any) => { v.original.contract_sha256 = 'b'.repeat(64); },
})) test(`a @2 document without a verifiable original declaration is refused: ${name}`, () => {
  const v2 = v2Document(runtimeDocument()); mutate(v2.document);
  const read = parseRuntimeContract(signRuntime(v2.document));
  assert.equal(read.ok, false); if (!read.ok) assert.ok(read.problems.some((p) => p.pointer.startsWith('/original') || p.pointer === '/contract_sha256'));
});

const withFacts = (facts: unknown) => signRuntime({ ...CONTRACT_DOC, runtime: { ...CONTRACT_DOC.runtime, block_model: { facts } } });
test('what the executor says that it does by itself is read word for word, and a contract without it is read as before', () => {
  const read = (document: unknown) => { const one = parseRuntimeContract(document); assert.ok(one.ok, JSON.stringify(one)); return (one as Extract<typeof one, { ok: true }>).contract; };
  const facts = ['Before the first step the executor makes `part 0`, and it removes it after the case.', 'x'.repeat(500)], { facts: said, digest: _changed, ...rest } = read(withFacts(facts)), plain = read(CONTRACT_DOC), { digest: _own, ...before } = plain;
  assert.deepEqual([said, rest], [facts, before], 'the identity of the original and all else stay');
  for (const contract of [plain, read(withFacts([]))]) assert.ok(!Object.hasOwn(contract, 'facts'));
});

// ---- what is wrong with a contract, for the people of the Hub and for the writer of a plan ----
const receipts = `device_receipt_set:${'a'.repeat(64)}`, promoted = (method: string) => ({ object: 'widget-seat', method, status_authority: receipts, reason: 'synthetic' });
const BROKEN: Record<string, [() => unknown, Array<[string, string]>]> = {
  'the members of the document': [() => ({ ...runtimeDocument(), schema: 'x', complete: false, runtime: { cell_output_type: 'x' }, source_hashes: 5, atlas_snapshot: 5, execute_actions: 5, certification: 5, objects: 5, promotions: 5, cleanup: 5, destructive: 5, exec_failure_markers: 5, refused_access: 5, entries: 5, contract_sha256: 'x' }), [
    ['/schema', '不是执行器原始函数规则 schema'],
    ['/complete', '执行器规则没有声明完整'],
    ['/runtime/cell_output_type', '取格类型须由类型化的执行器规则声明为 ipv4 或 ipv6'],
    ['/runtime/minimum_version', '缺少运行时标识或源文件名'],
    ['/runtime/runner_source', '缺少运行时标识或源文件名'],
    ['/runtime/runner_sha256', '源文件摘要写法无效'],
    ['/runtime/found_times_supported', '能力标志不是布尔值'],
    ['/source_hashes', '缺少源文件摘要表'],
    ['/atlas_snapshot', '缺少快照元数据'],
    ['/execute_actions', '缺少原格式动作注册表（仅核身份完整性，角色覆盖另按包声明表检查）'],
    ['/certification', '认证集合形状无效'],
    ['/objects', '没有对象列表'],
    ['/promotions', '认证候选推广只能是 runtime-contract@2 里最多 64 条的列表'],
    ['/cleanup', '执行器清理声明只能是 runtime-contract@2 里的 source、sha256、objects（1–16 个对象）、可选 order（rule_match/tail/before）和 rules（1–512 条，每条 1–16 个单行前缀，可带 clears、源码行号和显式只读 probe）'],
    ['/destructive', '破坏性命令声明只能是 runtime-contract@2 里的 source、sha256，和至少一项非空的 exact、prefixes（/commands 下的命令树路径，最多 64 条）或 segments（路径段，最多 64 个）'],
    ['/exec_failure_markers', '执行失败标记只能是 runtime-contract@2 里的 source、sha256 和 lines（1–32 条不重复的单行文字，每条最多 200 字，首尾无空白）'],
    ['/refused_access', '提示符不接受的命令级别声明只能是 runtime-contract@2 里的 source、sha256 和 rows（1–64 行，每行 object、method 和 1–8 个不重复的级别名，同一对象方法只写一行）'],
    ['/entries', '没有函数条目列表'],
    ['/contract_sha256', '声明的执行器规则摘要无效'],
  ]],
  'values without an identity': [() => ({ ...runtimeDocument(), atlas_snapshot: { text: '\ud800', number: 1.5, 'astral-😀': 1 }, source_hashes: { 'a/b.py': 'x' } }), [
    ['/atlas_snapshot/text', '文字含有未配对的代理字符，无法按 UTF-8 重算'],
    ['/atlas_snapshot/number', '数字不是可精确表示的整数'],
    ['/atlas_snapshot/astral-😀', '键含有 BMP 以外或未配对的字符'],
    ['/source_hashes/a~1b.py', '源文件摘要写法无效'],
    ['/contract_sha256', '重算执行器规则摘要与声明值不一致'],
  ]],
  'its objects': [() => { const raw = runtimeDocument() as any; raw.objects.push(5, { e: 'one', name: 'two', status: 'x', reason: 5 }, { status: 'enabled' }, raw.objects[0]); return signRuntime(raw); }, [
    ['/objects/5', '对象条目不是对象'],
    ['/objects/6/e', '对象同时写了 e 和 name 且不相同，不改原件也不猜'],
    ['/objects/6/status', '不认识的对象状态'],
    ['/objects/6/reason', '禁用原因不是文字'],
    ['/objects/7/e', '对象没有名称'],
    ['/objects/8/e', '对象名重复'],
  ]],
  'its function entries': [() => {
    const raw = runtimeDocument() as any, first = structuredClone(raw.entries[0]);
    raw.entries.push(5, { ...first, e: 'nobody', f: '', status: 'x', dispatch: 'x', status_authority: 'x', python_symbol: 5, source: 5, certification_candidate: 5, signature: 5 }, first, { ...first, e: 'widget-disabled' });
    raw.entries[0].signature = { parameters: [5, { name: '', kind: 'x', required: 5, default: 5 }], required: [], optional: [''], text: '' };
    return signRuntime(raw);
  }, [
    ['/entries/0/signature/parameters/0', '参数不是对象'],
    ['/entries/0/signature/parameters/1/name', '参数名为空或重复'],
    ['/entries/0/signature/parameters/1/kind', '不认识的参数种类'],
    ['/entries/0/signature/parameters/1/required', '必填标志不是布尔值'],
    ['/entries/0/signature/parameters/1/default', '默认值不是源码文字或 null'],
    ['/entries/8', '函数条目不是对象'],
    ['/entries/9/e', '函数条目的对象不存在'],
    ['/entries/9/f', '函数条目没有方法名'],
    ['/entries/9/status', '不认识的条目状态'],
    ['/entries/9/dispatch', '不认识的派发方式'],
    ['/entries/9/status_authority', '不认识的状态来源'],
    ['/entries/9/python_symbol', '函数说明字段不是文字'],
    ['/entries/9/source', '函数源位置不合式'],
    ['/entries/9/certification_candidate', '认证候选标志不是布尔值'],
    ['/entries/9/signature/parameters', '没有签名参数列表'],
    ['/entries/9/signature/required', '签名参数分组与逐参数标志不一致'],
    ['/entries/9/signature/optional', '签名参数分组与逐参数标志不一致'],
    ['/entries/9/signature/text', '签名说明不是文字'],
    ['/entries/10', '对象和方法组合重复'],
    ['/entries/11/status', '未启用对象下存在启用条目'],
  ]],
  'what @2 adds': [() => {
    const raw = structuredClone(CONTRACT_DOC) as any, { typed_authority: _typed, ...untyped } = raw.entries[0];
    raw.entries.push({ ...untyped, f: 'certified', certification_candidate: true, status_authority: receipts });
    raw.promotions = [5, promoted('configure'), promoted('configure'), promoted('certified'), promoted('nothing')];
    raw.source_hashes = { ...raw.source_hashes, 'fixture/cleanup.py': 'a'.repeat(64) };
    raw.cleanup = { source: 'fixture/cleanup.py', sha256: 'b'.repeat(64), objects: ['nobody'], rules: [{ prefixes: ['widget'] }] };
    raw.refused_access = { source: 'fixture/runtime.py', sha256: 'a'.repeat(64), rows: [{ object: 'widget-seat', method: 'nothing', access: ['config'] }] };
    return signRuntime(raw);
  }, [
    ['/promotions/0', '推广须写对象、方法、该条目的设备回执集认证依据和理由'],
    ['/promotions/2', '同一条目重复推广'],
    ['/cleanup/objects/0', '清理声明的对象不在执行器规则对象列表里'],
    ['/cleanup/sha256', '清理源文件摘要与原执行器规则源文件摘要表记的不同'],
    ['/promotions/1', '推广的条目不是已启用的认证候选，或认证依据与原执行器规则记录不同'],
    ['/promotions/3', '推广的认证候选必须带 runtime-contract@2 的类型权限'],
    ['/promotions/4', '推广的对象和方法在执行器规则里不存在'],
    ['/original', '去掉 @2 增补后恢复不出原执行器规则的规范身份'],
    ['/refused_access/rows/0', '这一行写的对象方法不是执行器规则启用的组合'],
  ]],
  'what the executor says that it does by itself, not as a list': [() => withFacts('synthetic'), [['/runtime/block_model/facts', '执行器自己做的事只能是 runtime-contract@2 里最多 20 条文字的列表']]],
  'more of it than a list may have': [() => withFacts(Array.from({ length: 21 }, (_, k) => `synthetic ${k}`)), [['/runtime/block_model/facts', '执行器自己做的事只能是 runtime-contract@2 里最多 20 条文字的列表']]],
  'it in a contract of the original form': [() => { const raw = runtimeDocument(); return signRuntime({ ...raw, runtime: { ...raw.runtime, block_model: { facts: ['synthetic'] } } }); }, [['/runtime/block_model/facts', '执行器自己做的事只能是 runtime-contract@2 里最多 20 条文字的列表']]],
  'entries of it that are not one line': [() => withFacts(['synthetic', '', ' synthetic', 'synthetic\nsynthetic', 5, 'x'.repeat(501)]), [1, 2, 3, 4, 5].map((k) => [`/runtime/block_model/facts/${k}`, '这一条不是一行 1 到 500 个字符、首尾没有空白的文字'])],
  'an original that is not declared': [() => signRuntime({ ...CONTRACT_DOC, original: null }), [['/original', 'runtime-contract@2 必须显式带原执行器规则的规范身份与字节摘要']]],
  'an interface with another identity': [() => signRuntime({ ...CONTRACT_DOC, original: { ...CONTRACT_DOC.original, interface_sha256: 'x' } }), [['/original/interface_sha256', '声明的接口身份与按原执行器规则重算的不一致']]],
  'no document at all': [() => 'x', [['', '执行器规则不是对象']]],
};
for (const [name, [document, problems]] of Object.entries(BROKEN)) test(`what is wrong with a contract is said to both readers: ${name}`, () => {
  const read = parseRuntimeContract(document()); assert.equal(read.ok, false); if (read.ok) return;
  assert.deepEqual(read.problems.map((p) => p.pointer), problems.map(([pointer]) => pointer));
  saidToBoth(read.problems, problems.map(([, chinese]) => chinese));
});
