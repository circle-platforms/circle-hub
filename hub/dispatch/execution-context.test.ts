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

test('baseline live service readiness distinguishes pass, explicit failure and missing fields',()=>{
  const version='20261216-11', protocol='synthetic', binding=digest('live-binding'), file={bytes:48,sha256:digest('live-file')};
  const service={name:'live-service',binding_sha256:binding,authenticated:true,file};
  const required={minimum:version,protocol,runners:{[version]:sha},interface_sha256:sha,services:[service]};
  const actual={version,protocol,source_sha256:sha,interface_sha256:sha};
  const ready={name:service.name,binding_sha256:binding,ok:true,available:true,authenticated:true,file};
  assert.equal(runtimeReady(required,actual,[ready]),true);
  assert.equal(runtimeReady(required,actual,[{...ready,ok:false}]),false);
  assert.equal(runtimeReady(required,actual,[{...ready,available:false}]),false);
  assert.equal(runtimeReady(required,actual,[{...ready,authenticated:false}]),false);
  assert.equal(runtimeReady(required,actual,[{...ready,file:{...file,bytes:file.bytes-1}}]),false);
  assert.equal(runtimeReady(required,actual,[{...ready,file:{...file,sha256:digest('other')}}]),false);
  assert.equal(runtimeReady(required,actual,[{...ready,ok:null}]),null);
  assert.equal(runtimeReady(required,actual,[{...ready,authenticated:undefined}]),null);
  assert.equal(runtimeReady(required,actual,[{...ready,file:undefined}]),null);
  assert.equal(runtimeReady({...required,services:[{...service,authenticated:false,file:undefined}]},actual,
    [{name:service.name,binding_sha256:binding,ok:true,available:true}]),true);
  assert.equal(runtimeReady({...required,services:[{...service,authenticated:false,file:undefined}]},actual,
    [{name:service.name,binding_sha256:binding,ok:true,available:true,authenticated:false}]),false);
});

test('verified client protocol refusal satisfies service readiness only with matching binding and refusal evidence',()=>{
  const version='20261216-11', protocol='synthetic', binding=digest('svc-binding'), file={bytes:64,sha256:digest('payload')};
  const service={name:'refused-service',binding_sha256:binding,authenticated:true,file};
  const required={minimum:version,protocol,runners:{[version]:sha},interface_sha256:sha,services:[service]};
  const actual={version,protocol,source_sha256:sha,interface_sha256:sha};
  const rejection={response_sha256:digest('refused-reply'),source:'src:'+digest('refused-source'),applications:['proto-a']};
  const reading={name:service.name,binding_sha256:binding,ok:false,available:false,client_rejection:rejection};
  assert.equal(runtimeReady(required,actual,[reading]),true);
  assert.equal(runtimeReady(required,actual,[{...reading,registered:false}]),false);
  assert.equal(runtimeReady(required,actual,[{...reading,binding_sha256:undefined}]),null);
  assert.equal(runtimeReady(required,actual,[{...reading,binding_sha256:digest('wrong')}]),false);
  assert.equal(runtimeReady(required,actual,[{...reading,available:true}]),false);
  for (const bad of [
    undefined,
    null,
    [],
    {...rejection,response_sha256:'not-a-sha'},
    {...rejection,source:digest('missing-prefix')},
    {...rejection,applications:undefined},
    {...rejection,applications:[]},
    {...rejection,applications:['']},
    {...rejection,applications:[42]},
  ]) assert.equal(runtimeReady(required,actual,[{...reading,client_rejection:bad}]),false);
});

test('intra-task provisioned services rely on verified upstream readiness and target binding',()=>{
  const version='20261216-11', protocol='synthetic', binding=digest('target-binding'), upstreamBinding=digest('upstream-binding');
  const file={bytes:128,sha256:digest('artifact-bytes')};
  const service={name:'provisioned-service',binding_sha256:binding,authenticated:true,file};
  const required={minimum:version,protocol,runners:{[version]:sha},interface_sha256:sha,services:[service]};
  const actual={version,protocol,source_sha256:sha,interface_sha256:sha};
  const upstream={name:'upstream-service',binding_sha256:upstreamBinding,ok:true,available:true,authenticated:true,file};
  const reading={name:service.name,binding_sha256:binding,provisioned_in_task:true,ok:null,available:null,upstream};
  assert.equal(runtimeReady(required,actual,[reading]),true);
  assert.equal(runtimeReady({...required,services:[{...service,file:undefined}]},actual,[{...reading,upstream:{...upstream,file:undefined}}]),true);
  assert.equal(runtimeReady(required,actual,[{...reading,registered:false}]),false);
  assert.equal(runtimeReady(required,actual,[{...reading,binding_sha256:undefined}]),null);
  assert.equal(runtimeReady(required,actual,[{...reading,binding_sha256:digest('other')}]),false);
  assert.equal(runtimeReady(required,actual,[{...reading,upstream:undefined}]),null);
  for (const unknownUpstream of [
    {...upstream,ok:null},
    {...upstream,available:null},
    {...upstream,binding_sha256:undefined},
    {...upstream,binding_sha256:'short'},
    {...upstream,file:undefined},
  ]) assert.equal(runtimeReady(required,actual,[{...reading,upstream:unknownUpstream}]),null);
  for (const badUpstream of [
    {...upstream,registered:false},
    {...upstream,ok:false},
    {...upstream,available:false},
    {...upstream,authenticated:false},
    {...upstream,file:{...file,bytes:file.bytes+1}},
    {...upstream,file:{...file,sha256:digest('different-bytes')}},
  ]) assert.equal(runtimeReady(required,actual,[{...reading,upstream:badUpstream}]),false);
});

test('operator-certified compatible runner releases extend allowed runners without relaxing interface, minimum or hash conflicts',()=>{
  const protocol='synthetic', iface=digest('iface'), init=digest('init');
  const h9=digest('r9'), h10=digest('r10'), h11=digest('r11'), h12=digest('r12');
  const baseRuntime={minimum:'20261216-10',interface_sha256:iface,initialization_sha256:init,
    runners:{'20261216-10':h10,'20261216-11':h11}};
  const required={...baseRuntime,protocol,services:[]};
  const certified={protocol,minimum:'20261216-10',interface_sha256:iface,
    runners:{'20261216-9':h9,'20261216-11':h11,'20261216-12':h12},services:[]};
  const reading12={protocol,version:'20261216-12',interface_sha256:iface,initialization_sha256:init,source_sha256:h12};
  const reading11={protocol,version:'20261216-11',interface_sha256:iface,initialization_sha256:init,source_sha256:h11};
  const reading9={protocol,version:'20261216-9',interface_sha256:iface,initialization_sha256:init,source_sha256:h9};
  const step={...expected,runtime:baseRuntime};
  const makeReceipt=(version:string,source_sha256:string,overrides:object={})=>({
    ...receipt,runner:{task_id:'job',version,interface_sha256:iface,initialization_sha256:init,source_sha256,...overrides},
  });

  // Without certification, 20261216-12 is rejected; with matching certified runtime, it is accepted.
  assert.equal(runtimeReady(required,reading12,[]),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-12',h12),request,sha,item,{2:source},'job'),false);
  assert.equal(runtimeReady(required,reading12,[],certified),true);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-12',h12),request,sha,item,{2:source},'job',certified),true);

  // Strict checks still apply: installed < minimum, wrong initialization_sha256, wrong source_sha256.
  assert.equal(runtimeReady(required,reading9,[],certified),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-9',h9),request,sha,item,{2:source},'job',certified),false);
  assert.equal(runtimeReady(required,{...reading12,initialization_sha256:digest('other-init')},[],certified),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-12',h12,{initialization_sha256:digest('other-init')}),request,sha,item,{2:source},'job',certified),false);
  assert.equal(runtimeReady(required,{...reading12,source_sha256:digest('tampered')},[],certified),false);

  // Incompatible interface_sha256 or protocol is not merged (upgraded release rejected, workbook release still accepted).
  const otherIface={...certified,interface_sha256:digest('other-iface')};
  assert.equal(runtimeReady(required,reading12,[],otherIface),false);
  assert.equal(runtimeReady(required,reading11,[],otherIface),true);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-12',h12),request,sha,item,{2:source},'job',otherIface),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-11',h11),request,sha,item,{2:source},'job',otherIface),true);
  const otherProto={...certified,protocol:'other'};
  assert.equal(runtimeReady(required,reading12,[],otherProto),false);
  assert.equal(runtimeReady(required,reading11,[],otherProto),true);

  // Conflicting hash for an overlapping release fails closed for all releases.
  const conflicting={...certified,runners:{'20261216-11':digest('conflict'),'20261216-12':h12}};
  assert.equal(runtimeReady(required,reading12,[],conflicting),false);
  assert.equal(runtimeReady(required,reading11,[],conflicting),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-12',h12),request,sha,item,{2:source},'job',conflicting),false);
  assert.equal(matchesExecutionReceipt([step],makeReceipt('20261216-11',h11),request,sha,item,{2:source},'job',conflicting),false);
});
