import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { matchesExecutionReceipt, observationVerdict, requiredContexts } from './execution-context.ts';

const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const identity = {segment:'area',identity:'viewer'};
const before = {segment:null,identity:'base'};
const request='test-request', item='example', sha='1'.repeat(64);
const source='row1:17\r\nrow2:25\r\n';
const selection={source_row:2,selector_row:4,template:'read {0}',separator:':',columns:2,column:2,header:false,key_value:true,where:[{column:1,value:'row2'}]};
const fixed={row:7,object:'target',method:'read',context:'read-area',command_sha256:digest(selection.template)};
const expected={...identity,...fixed,input_register:'R',selection};
const input={source_row:2,source_sha256:digest(source),selected_sha256:digest('25'),consumed_sha256:digest('25'),register:'R'};
const reported={...fixed,input,before,entered:identity,executing:identity,restored:before,executed_sha256:digest('read 25')};
const receipt={request_id:request,sha256:sha,item,rows:[reported]};

test('a frozen scoped operation must name distinct ordered rows of verified items',()=>{
  const parse=(claims:unknown)=>requiredContexts({execution_contexts:claims},[item]);
  assert.equal(requiredContexts({},[item]),undefined);
  assert.deepEqual(parse({[item]:[expected]})?.[item],[expected]);
  for(const bad of [{},null,{wrong:[expected]},{[item]:[expected,expected]},{[item]:[expected,{...expected,row:1}]},
    {[item]:[{...expected,row:0}]},{[item]:[{...expected,selection:undefined}]},{[item]:[{...expected,unknown:1}]}]) assert.equal(parse(bad),null);
});

test('a different send or a self-consistent but wrong selection cannot satisfy the original row',()=>{
  const check=(r:unknown,raw=source)=>matchesExecutionReceipt([expected],r,request,sha,item,{2:raw});
  assert.equal(check(receipt),true);
  assert.equal(check(receipt,source.replaceAll('\r','')),false);
  assert.equal(matchesExecutionReceipt([expected],receipt,request,sha,item),false);
  const repeated=source+'row2:25';
  assert.equal(check({...receipt,rows:[{...reported,input:{...input,source_sha256:digest(repeated)}}]},repeated),false);
  for(const changed of [{item:'different'},{sha256:'0'.repeat(64)},{rows:[reported,reported]}])assert.equal(check({...receipt,...changed}),false);
  for(const changed of [{context:'other'},{executing:before},{restored:identity},{entered:before},{object:'other'},
    {executed_sha256:expected.command_sha256},{input:undefined},{input:{...input,register:'X'}},{input:{...input,source_row:7}},
    {input:{...input,selected_sha256:'6'.repeat(64)}},{executed_sha256:digest('read 17')},
    {executed_sha256:digest('read 17'),input:{...input,selected_sha256:digest('17'),consumed_sha256:digest('17')}}])
    assert.equal(check({...receipt,rows:[{...reported,...changed}]}),false);
});

test('a matching actor alone cannot prove a successful transfer',()=>{
  const rule={id:'download@1',resource:'file',equals:{bytes:22,digest:sha}};
  const requirements=[{...expected,observations:[rule]}];
  const review=(facts:object,complete=true)=>observationVerdict(requirements,{...receipt,rows:[{...reported,
    observations:[{id:rule.id,resource:rule.resource,complete,facts}]}]});
  assert.equal(observationVerdict(requirements,receipt),'inconc');
  assert.equal(review({bytes:22}),'inconc');
  assert.equal(review(rule.equals,false),'inconc');
  assert.equal(review({bytes:0}),'fail');
  assert.equal(review(rule.equals),'pass');
});

test('the same interface cannot substitute another job, older runner or different implementation',()=>{
  const runtime = {minimum:'20260101-10',interface_sha256:sha,runners:{'20260101-9':sha,'20260101-10':sha}};
  const runner = {task_id:'job',version:'20260101-10',interface_sha256:sha,source_sha256:sha};
  const check=(changes:object)=>matchesExecutionReceipt([{...expected,runtime}],{...receipt,runner:{...runner,...changes}},request,sha,item,{2:source},'job');
  assert.equal(check({}),true);
  for (const change of [{task_id:'other'},{version:'20260101-9'},{version:'20260101-11'},{source_sha256:'2'.repeat(64)}])
    assert.equal(check(change),false);
});
