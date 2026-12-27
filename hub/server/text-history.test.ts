// Read-only historical result rendering; no engine or unknown producer is executed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accepted, TRACE } from '../../contracts/src/fixtures.ts';
import { GetNodesOutput } from '../../contracts/src/tools.ts';
import { readStoredValidationResult, ValidationResult } from '../../contracts/src/validation.ts';
import { canonicalJson } from '../refs/api.ts';
import { toolText } from './text.ts';

const reference='rec:'+'a'.repeat(64);
const NO_CHECK=/^Item doc-1:n9 “未改动的用例”: accepted\. Requirement catalog: no conclusion \(no check\)\.$/m;
function legacy(){
  const value=structuredClone(accepted) as any;
  for(const items of Object.values(value.partitions) as any[][])for(const item of items)for(const requirement of item.requirements)for(const layer of requirement.layers){delete layer.exit;delete layer.missing;}
  assert.equal(ValidationResult.safeParse(value).success,false);
  assert.ok(readStoredValidationResult(value).notices.length);
  return value;
}
function render(ref:string,value:unknown,cursor?:string){
  const answer=GetNodesOutput.parse({call_result:'ok',errors:[],content:{reference:ref,read_tier:'model_readable',readable:true,text:canonicalJson(value)},trace:TRACE});
  return toolText('get_nodes',answer,cursor?{cursor}:{});
}

test('historical results retain each original case conclusion and its unknown state',()=>{
  const value=legacy();const original=canonicalJson(value);
  const text=render(reference,value);
  assert.match(text,/^Item doc-1:n7 “端口越界”: accepted\. .*Requirement findings: failed\. “期望结果没有写清楚判定条件” .*A model judged this\. Nobody has confirmed it\.$/m);
  assert.match(text,NO_CHECK);
  assert.match(text,/^Item doc-1:n8 “已废弃”: pending \(declared skip\)\./m);
  assert.doesNotMatch(text,/rec:/);
  assert.equal(canonicalJson(value),original);
});

for(const [suffix,select] of [
  ['#/partitions/accepted',(v:any)=>v.partitions.accepted],
  ['#/partitions/accepted/1',(v:any)=>v.partitions.accepted[1]],
] as const)test('historical partition pointer keeps item layout '+suffix,()=>{
  const value=select(legacy());const text=render(reference+suffix,value);
  assert.match(text,NO_CHECK);
});

 test('a large historical result gives every original case conclusion without truncation',()=>{
  const value=legacy();const item=value.partitions.accepted[1];
  value.partitions.accepted=Array.from({length:500},(_,i)=>({...structuredClone(item),item:'legacy:'+i,label:'合成历史条目'+i+'很'.repeat(200)}));
  const text=render(reference,value);
  const lines=text.split('\n').filter(line=>line.startsWith('Item legacy:'));
  assert.equal(lines.length,500);
  assert.ok(lines.every(line=>line.includes('no conclusion (no check)')));
  assert.ok(lines[0].startsWith(`Item legacy:0 “合成历史条目0${'很'.repeat(200)}”`));
  assert.ok(lines[499].startsWith('Item legacy:499 “合成历史条目499很'));
});
