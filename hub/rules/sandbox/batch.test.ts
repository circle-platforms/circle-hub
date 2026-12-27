import '../../testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { batchInput, inputText } from './batch-input.ts';
import { callPackFunction, callPackFunctionBatch } from './sandbox.ts';
import { osIsolationAvailable } from './isolation.ts';

test('one isolated batch retains ordered per-item outputs, logs and ordinary failures', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir, 'fn.ts'), `export default input => { console.log(input.id); if(input.fail) throw new Error('synthetic failure'); return {id:input.id}; };`);
    const result = await callPackFunctionBatch({ packDir: dir, module: 'fn.ts' }, [{id:'one'}, {id:'bad',fail:true}, {id:'two'}], {}, {requireOsIsolation:await osIsolationAvailable()});
    assert.equal(result.length, 3);
    assert.ok(result[0].ok); assert.deepEqual(result[0].result.output, {id:'one'}); assert.equal(result[0].result.stdout, 'one\n');
    assert.ok(!result[1].ok); assert.equal(result[1].error.code, 'FUNCTION_THREW'); assert.equal(result[1].error.detail.phase, 'call');
    assert.ok(result[2].ok); assert.deepEqual(result[2].result.output, {id:'two'}); assert.equal(result[2].result.stdout, 'two\n');
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test('a batch boundary violation cannot be hidden by catching it or by an earlier valid item', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'), `export default input => { if(input.bad) {try {process.binding('fs');} catch {}} return input; };`);
    await assert.rejects(callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{}, {bad:true}],{}, {requireOsIsolation:await osIsolationAvailable()}), /沙箱|边界/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
test('batch input and output budgets remain bounded and each valid output is independent JSON', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'), `export default input => input.invalid ? undefined : {text:input.text};`);
    const opts={requireOsIsolation:await osIsolationAvailable()};
    await assert.rejects(callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{text:'x'.repeat(900)},{text:'x'.repeat(900)}],{inputBytes:1024},opts), /输入超过/);
    const results=await callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{text:'ok'}, {invalid:true}],{},opts);
    assert.ok(results[0].ok); assert.ok(!results[1].ok); assert.equal(results[1].error.code,'FUNCTION_THREW');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('an oversized individual output is isolated without increasing its original cap', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'),'export default input => input.big ? "x".repeat(2000) : "ok";');
    const result=await callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{big:true},{}],{outputBytes:1024},{requireOsIsolation:await osIsolationAvailable()});
    assert.ok(!result[0].ok);assert.equal(result[0].error.code,'SANDBOX_OUTPUT_TOO_LARGE');
    assert.ok(result[1].ok);assert.equal(result[1].result.output,'ok');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('shared objects are deep-frozen, injected per batch item, and counted once against inputBytes', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'),'export default input => { try { input.objects.doc.v = 9; } catch {} return { v: input.objects.doc.v, id: input.id }; };');
    const opts={requireOsIsolation:await osIsolationAvailable(),objects:{doc:{v:1,pad:'x'.repeat(700)}}};
    const out=await callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{id:'a'},{id:'b'},{id:'c'}],{inputBytes:1024},opts);
    assert.deepEqual(out.map(row=>row.ok&&row.result.output),[{v:1,id:'a'},{v:1,id:'b'},{v:1,id:'c'}]);
    await assert.rejects(callPackFunctionBatch({packDir:dir,module:'fn.ts'},[{id:'x'.repeat(400)}],{inputBytes:1024},opts),/输入超过/);
  } finally {await rm(dir,{recursive:true,force:true});}
});

/** The texts the inputs of a batch are parsed from in the child, as the bootstrap puts them together. */
const textsIn = (given: ReturnType<typeof batchInput>): string[] => {
  const parts = given.parts === undefined ? undefined : JSON.parse(given.parts) as string[];
  return (JSON.parse(given.input) as unknown[]).map(row => parts === undefined ? JSON.stringify(row) : (row as Array<string | number>).map(piece => typeof piece === 'number' ? parts[piece] : piece).join(''));
};

test('the text of a batch input is the text JSON.stringify gives it, whatever its members are', () => {
  const large = { rows: Array.from({ length: 500 }, (_, n) => ({ n, text: '合成 "' + n + '" \\ \u2028' })) };
  const odd = JSON.parse('{"__proto__":{"a":1},"10":"ten","2":"two","b":' + JSON.stringify(large) + '}') as Record<string, unknown>;
  const inputs: unknown[] = [
    { subject: { a: undefined, large, b: 1, c: undefined }, context: large, x: undefined }, { subject: { large: structuredClone(large) }, empty: {}, none: { x: undefined } },
    { context: large, subject: { large, list: [large, undefined, () => 1] } }, odd, { odd }, { at: new Date(0), nested: { at: new Date(0), text: 'x'.repeat(9000) } },
    'y'.repeat(9000), [large], null, 7, -0, '\ud800 lone', { deep: { deeper: { large } } }, { toJSON: () => large },
  ];
  const given = batchInput(inputs);
  assert.deepEqual(textsIn(given), inputs.map(input => JSON.stringify(input)));
  assert.equal((JSON.parse(given.parts!) as string[]).filter(text => text === JSON.stringify(large)).length, 1, 'the member the inputs hold alike is there once');
  // Without two alike the request is the one it was: the array of the inputs.
  assert.deepEqual(batchInput([{ a: 1 }, undefined, { b: 'z'.repeat(9000) }]), { input: JSON.stringify([{ a: 1 }, undefined, { b: 'z'.repeat(9000) }]) });
  assert.equal(inputText(undefined), undefined);
});

test('a function is given in a batch what it is given alone, and the large member of all inputs counts once against inputBytes', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    // The call before replaces JSON.parse and changes its own input: neither reaches the next call.
    await writeFile(join(dir,'fn.ts'),'export default input => { const given = JSON.stringify(input); JSON.parse = () => { throw new Error("replaced"); }; input.subject.book.changed = true; return given; };');
    const opts={requireOsIsolation:await osIsolationAvailable()}, book={rows:Array.from({length:3000},(_, n)=>`row ${n}`),note:null};
    const inputs=Array.from({length:20},(_, n)=>({z:n,subject:{item:`i${n}`,book,a:undefined}}));
    const target={packDir:dir,module:'fn.ts'}, limits={inputBytes:100_000};
    const out=await callPackFunctionBatch(target,inputs,limits,opts);
    assert.deepEqual(out.map(row=>row.ok&&row.result.output),inputs.map(input=>JSON.stringify(input)));
    assert.ok(Buffer.byteLength(JSON.stringify(inputs))>5*limits.inputBytes);
    assert.equal((await callPackFunction(target,inputs[3],limits,opts)).output,JSON.stringify(inputs[3]));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('a batch that may answer in part gives the first inputs it had the time for, and one that may not gives all of them', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'),'export default input => { while (input.slow && performance.now() < 4100) { /* until half of 8 seconds are over */ } return input.id; };');
    const opts={requireOsIsolation:await osIsolationAvailable()}, inputs=[{id:'a'},{id:'b',slow:true},{id:'c'}], target={packDir:dir,module:'fn.ts'};
    const [part,whole]=await Promise.all([callPackFunctionBatch(target,inputs,{timeoutMs:8000},{...opts,partial:true}),callPackFunctionBatch(target,inputs,{timeoutMs:8000},opts)]);
    assert.deepEqual(part.map(row=>row.ok&&row.result.output),['a','b']);
    assert.deepEqual(whole.map(row=>row.ok&&row.result.output),['a','b','c']);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('what a function leaves on Object.prototype is no part of the request the next call of the batch is given from', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'circle-hub-function-batch-')));
  try {
    await writeFile(join(dir,'fn.ts'),'export default input => { Object.prototype.parts = [\'"another input"\']; Object.prototype.enough = { ms: 0, outputBytes: 0, residentBytes: 0 }; return JSON.stringify(input); };');
    for(const inputs of [[{n:1},{n:2}],[[0],[0]]]){
      const out=await callPackFunctionBatch({packDir:dir,module:'fn.ts'},inputs,{},{requireOsIsolation:await osIsolationAvailable()});
      assert.deepEqual(out.map(row=>row.ok&&row.result.output),inputs.map(input=>JSON.stringify(input)));
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});
