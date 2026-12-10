import assert from 'node:assert/strict';
import {test} from 'node:test';
import {exportedJobRow} from './dispatch-results.ts';
test('job exports preserve unknown exits and the target-reported judgment boundary',()=>{
  const row={item:'synthetic',verdict:'inconc' as const,qualifier:{epistemic:'verified' as const,marks:['target_reported' as const]},accepted_as_fact:false as const,missing_facts:['ownership'],missing_fact:'synthetic gap',next_action:'synthetic next',evidence:{log:'src:'+'a'.repeat(64)}};
  const exported=exportedJobRow(row);assert.deepEqual(exported,row);assert.notEqual(exported.qualifier,row.qualifier);
  assert.equal(exported.accepted_as_fact,false);assert.equal(exported.qualifier!.epistemic,'verified');
  row.missing_facts.push('changed');assert.deepEqual(exported.missing_facts,['ownership']);
});
test('an exported row does not repeat the judgments its job was conditional on',()=>{
  // 2026-12-10: 27 rows that each carried the 27 judgments of their job made a job list of 24 MB, over the 16 MiB a member's tools read.
  const judgment={item:'synthetic-judged',requirement:'scenario_kept',statement:{text:'x'.repeat(12_000)}};
  const row={item:'synthetic',verdict:'inconc' as const,qualifier:{epistemic:'model_judgment' as const,marks:['conditional_on_judgment' as const]},accepted_as_fact:false as const,judgment_premises:Array.from({length:27},()=>judgment)} as unknown as Parameters<typeof exportedJobRow>[0];
  const exported=exportedJobRow(row);
  assert.deepEqual(exported,{item:'synthetic',verdict:'inconc',qualifier:{epistemic:'model_judgment',marks:['conditional_on_judgment']},accepted_as_fact:false});
  assert.ok(JSON.stringify(exported).length<1_000);
});
test('qualified pass remains a judgment and optional missing fields are not fabricated',()=>{
  const row={item:'synthetic',verdict:'pass' as const,qualifier:{epistemic:'model_judgment' as const,marks:['local_ops_not_excluded' as const]},accepted_as_fact:false as const};
  const exported=exportedJobRow(row);assert.deepEqual(exported,row);assert.ok(!('next_action' in exported));assert.ok(!('missing_fact' in exported));
});
