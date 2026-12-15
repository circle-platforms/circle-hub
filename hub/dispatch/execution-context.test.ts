import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkedProgress, runtimeReady, matchesExecutionReceipt, observationVerdict, requiredContexts } from './execution-context.ts';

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

test('only address-typed selections allow horizontal padding and the family must match',()=>{
  const address='192.0.2.8', raw='row2:  '+address+'\t\r\n';
  const send={...reported, input:{...input,source_sha256:digest(raw),selected_sha256:digest(address),consumed_sha256:digest(address)},
    executed_sha256:digest('read '+address)};
  const proof={...receipt,rows:[send]};
  for (const address_family of [undefined,'ipv4','ipv6'] as const) {
    const rule={...expected,selection:{...selection,...(address_family ? {address_family} : {})}};
    assert.equal(matchesExecutionReceipt([rule],proof,request,sha,item,{2:raw}),address_family==='ipv4');
    assert.equal(matchesExecutionReceipt([rule],proof,request,sha,item,{2:raw.trimEnd()}),false);
  }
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

test('partial execution is only a prefix of this exact job and cannot be submitted as a receipt',()=>{
  const order = {[item]:[expected],other:[{...expected,row:8}]};
  const pending = {item,row:7,command_sha256:expected.command_sha256,started_sha256:sha};
  const sent = {...pending,sent_sha256:sha,executed_sha256:digest('read 25')};
  const done = {...sent,restored_sha256:sha};
  const next = {...pending,item:'other',row:8};
  const check=(rows:unknown[],other={})=>checkedProgress(order,{task_id:'job',request_id:request,sha256:sha,rows,...other},request,sha,'job');
  assert.deepEqual(check([done,next])?.get('other'),[next]);
  assert.deepEqual(check([sent])?.get(item),[sent]);
  const recovered = {...pending,restored_sha256:sha};
  assert.deepEqual(check([recovered])?.get(item),[recovered]);
  for (const bad of [[next],[pending,next],[sent,next],[sent,sent],[{...sent,sent_sha256:undefined}],
    [recovered,next],[{...pending,command_sha256:sha}],[{...pending,item:'other'}]])
    assert.equal(check(bad),null);
  for (const wrong of [{task_id:'other'},{request_id:'other'},{sha256:digest('other')}]) assert.equal(check([sent],wrong),null);
  assert.equal(matchesExecutionReceipt([expected],{task_id:'job',request_id:request,sha256:sha,rows:[done]},request,sha,item),false);
});

test('an installed runner cannot substitute a different account binding on the same interface',()=>{
  const version='20261215-2', protocol='synthetic', binding=digest('binding');
  const required={minimum:version,protocol,bindings:[binding],runners:{[version]:sha},interface_sha256:sha,services:[]};
  const actual={version,protocol,source_sha256:sha,interface_sha256:sha};
  assert.equal(runtimeReady(required,actual,[]),null);
  assert.equal(runtimeReady(required,{...actual,bindings:[digest('wrong')]},[]),false);
  assert.equal(runtimeReady(required,{...actual,bindings:[binding,binding]},[]),false);
  assert.equal(runtimeReady(required,{...actual,bindings:[digest('unused'),binding]},[]),true);
});

test('registered status bounds distinguish a measured rejection, an incomplete response and a missing field',()=>{
  const rule={id:'read@2',equals:{received:22},reject_when:{interrupted:true},
    ranges:{status:{minimum:200,maximum:299,valid_minimum:100,valid_maximum:599}}};
  const steps=[{...expected,observations:[rule]}];
  const check=(facts:object,complete=true)=>observationVerdict(steps,{...receipt,
    rows:[{...reported,observations:[{id:rule.id,facts,complete}]}]});
  assert.equal(check({status:206,received:22}),'pass');
  assert.equal(check({status:404},false),'fail');
  assert.equal(check({interrupted:true},false),'fail');
  assert.equal(check({status:200,received:22},false),'inconc');
  assert.equal(check({status:200,received:false}),'inconc');
  assert.equal(check({status:0,received:22}),'inconc');
  assert.equal(check({status:200}),'inconc');
  assert.equal(check({received:22}),'inconc');
});
