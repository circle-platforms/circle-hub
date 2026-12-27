import assert from 'node:assert/strict';
import {test} from 'node:test';
import {modelReferencesText, toolText} from './text.ts';

test('feeding details and complete text remain in the model reference block', () => {
  const lines = Array.from({length:300}, (_, index) => `合成原始用例 ${index} ` + '甲'.repeat(95));
  const text = lines.join('\n');
  const value = {content:{text},feeding_objects:['a'.repeat(64)],feeding_offset:{schema:'feeding-offset@1',offset:40},feeding_pending:[{missing:'缺模型判断',next_action:'模型补交逐字引文'}]};
  const result = modelReferencesText(value);
  assert.equal(result.split('\n')[0], 'Machine-readable answer');
  assert.deepEqual(JSON.parse(result.slice('Machine-readable answer\n'.length)), value);
  assert.deepEqual(JSON.parse(modelReferencesText({}).slice('Machine-readable answer\n'.length)), {});
});

test('all feeding identifiers and the offset remain in the model reference block', () => {
  const objects = Array.from({length:190}, (_, index) => index.toString(16).padStart(64,'0'));
  const value = {feeding_objects:objects,feeding_offset:{schema:'feeding-offset@1',run:'run_synthetic',root:null,offset:7},feeding_pending:[]};
  assert.deepEqual(JSON.parse(modelReferencesText(value).slice('Machine-readable answer\n'.length)), value);
});

test('repeated pending facts retain their separate sources in the model reference block', () => {
  const pending = [{source:'a'.repeat(64),missing:'缺手册',next_action:'使用者补手册'},{source:'b'.repeat(64),missing:'缺手册',next_action:'使用者补手册'},{source:'c'.repeat(64),missing:'缺模型判断',next_action:'模型补交逐字引文'}];
  const value = {feeding_objects:[],feeding_pending:pending};
  assert.deepEqual(JSON.parse(modelReferencesText(value).slice('Machine-readable answer\n'.length)), value);
});

test('ordinary reads and older results retain their exact feeding fields in the model reference block', () => {
  for (const value of [{content:{},feeding_objects:['a'.repeat(64)],feeding_pending:[]},{content:{},feeding_objects:[],feeding_pending:[]},{run:{},feeding_objects:[],feeding_pending:[]}]) {
    assert.deepEqual(JSON.parse(modelReferencesText(value).slice('Machine-readable answer\n'.length)), value);
  }
});

const long = '合成条文：' + '甲'.repeat(120), digest = 'c'.repeat(64);
const block = (value: Record<string, unknown>, shown: string): Record<string, unknown> => JSON.parse(modelReferencesText(value, {}, shown).slice('Machine-readable answer\n'.length));

test('a long text of an answer stands in one of its two text blocks', () => {
  const value = {content:{reference:'src:'+digest,read_tier:'model_readable',readable:true,text:long,sha256:digest},trace:'1'.repeat(32)}, shown = toolText('get_nodes', {call_result:'ok',errors:[],...value});
  assert.equal(shown.split(long).length, 2, 'the first block has it once');
  const model = block(value, shown);
  assert.equal(JSON.stringify(model).includes(long), false);
  assert.deepEqual(model, {content:{reference:'src:'+digest,read_tier:'model_readable',readable:true,sha256:digest},trace:'1'.repeat(32),texts_above:['/content/text']});
});

test('what the first block does not have word for word, what is short and what a further call takes stay in the second', () => {
  const address = 'tree:' + digest + '/合成产品/1.0/commands/' + 'w'.repeat(40), hit = (statement: string) => ({reference:address,statement});
  const value = {matches:[hit(long),hit('短句'),hit(long+'改')],next:'n'.repeat(200)}, shown = `- ${address}: “${long}”\n- ${address}: “短句”`;
  assert.deepEqual(block(value, shown), {matches:[{reference:address},hit('短句'),hit(long+'改')],next:value.next,texts_above:['/matches/*/statement']});
  assert.deepEqual(block(value, ''), value, 'the answer of a hand-in is written whole: tools read it from this block');
});
