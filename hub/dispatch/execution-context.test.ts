import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchesExecutionReceipt, requiredContexts } from './execution-context.ts';

const identity = {segment:'area',identity:'viewer'};
const before = {segment:null,identity:'base'};
const request='test-request', item='example', sha='1'.repeat(64);
const expected={...identity, row:7, object:'target', method:'read', context:'read-area', command_sha256:'2'.repeat(64), input_register:'R'};
const input={source_row:2, source_sha256:'3'.repeat(64), selected_sha256:'4'.repeat(64), consumed_sha256:'4'.repeat(64), register:'R'};
const record={...expected, input, before, entered:identity, executing:identity, restored:before, executed_sha256:'5'.repeat(64)};
const {input_register:_, segment:_scope, identity:_actor, ...reported}=record;
const receipt={request_id:request,sha256:sha,item,rows:[reported]};

test('a frozen scoped operation must name distinct ordered rows of verified items',()=>{
  const parse=(claims:unknown)=>requiredContexts({execution_contexts:claims},[item]);
  assert.equal(requiredContexts({},[item]),undefined);
  assert.deepEqual(parse({[item]:[expected]})?.[item],[expected]);
  for(const bad of [{},null,{wrong:[expected]},{[item]:[expected,expected]},{[item]:[expected,{...expected,row:1}]},
    {[item]:[{...expected,row:0}]},{[item]:[{...expected,unknown:1}]}])assert.equal(parse(bad),null);
});

test('a reported register value must match its selection and precede the consuming command',()=>{
  const check=(r:unknown)=>matchesExecutionReceipt([expected],r,request,sha,item);
  assert.equal(check(receipt),true);
  for(const changed of [{item:'different'},{sha256:'0'.repeat(64)},{rows:[reported,reported]}])assert.equal(check({...receipt,...changed}),false);
  for(const changed of [{context:'other'},{executing:before},{restored:identity},{entered:before},{object:'other'},
    {executed_sha256:expected.command_sha256},{input:undefined},{input:{...input,register:'X'}},{input:{...input,source_row:7}},
    {input:{...input,selected_sha256:'6'.repeat(64)}}])assert.equal(check({...receipt,rows:[{...reported,...changed}]}),false);
});
