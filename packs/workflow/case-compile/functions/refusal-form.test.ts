import assert from 'node:assert/strict';
import {test} from 'node:test';
import {PLAN_DATA,listedEnglish,shownEnglish,listed,refusalEnglish,refusalText,shownValue} from './refusal-form.ts';
import {slotRecordProblems} from './slot-record.ts';
import {frozenSlots} from '../testing/frozen-run.ts';
import SLOTS from '../slots.schema.json' with {type:'json'};
import ENGLISH from '../tables/english.json' with {type:'json'};
import {sentencesOf} from '../../../../contracts/src/sentences.ts';
import {listed as listedOfFidelity} from '../../../skill/case-fidelity/functions/modules/fidelity-audit/core.ts';

test('a refusal names what, where, what was seen, what is allowed, anything else the program knows, and the next step, in that order', () => {
  assert.equal(refusalText({what:'W',place:'/p',seen:'"s"',allowed:['a','b'],also:['X','Y'],next:'N'}),'W；位置：/p；看到："s"；允许：a、b；X；Y；下一步：N');
  assert.equal(refusalText({what:'W',next:'N'}),'W；下一步：N');
  assert.equal(refusalText({what:'W',allowed:[],next:'N'}),'W；允许：无；下一步：N');
  assert.equal(refusalText({what:'W',seen:'"s"'}),'W；看到："s"','a next step stands only where there is one');
});

test('the same form in English has the same parts in the same order', () => {
  assert.equal(refusalEnglish({what:'W',place:'/p',seen:'"s"',allowed:['a','b'],also:['X.','Y'],next:'N.'}),'W (at /p; got "s"; allowed: a, b). X. Y. Next: N','a part that ends in a full stop gets no second one');
  assert.equal(refusalEnglish({what:'W',next:'N'}),'W. Next: N');
  assert.equal(refusalEnglish({what:'W',allowed:[],next:'N'}),'W (allowed: none). Next: N');
  assert.equal(refusalEnglish({what:'W',seen:'"s"'}),'W (got "s")');
});

test('a closed set is listed in full up to the limit and counted after it', () => {
  const values=Array.from({length:15},(_,index)=>String(index+1));
  assert.equal(listed(values.slice(0,3)),'1、2、3');
  assert.equal(listed(values,12),'1、2、3、4、5、6、7、8、9、10、11、12…（共 15 个）');
  assert.equal(listed([]),'无');
  assert.equal(listedEnglish(values.slice(0,3)),'1, 2, 3');
  assert.equal(listedEnglish(values),'1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12... (15 total)');
  assert.equal(listedEnglish([]),'none');
});

test('a list that is cut after twelve goes into English whole, its last value and its count too', () => {
  const say=sentencesOf(ENGLISH.sentences),steps=Array.from({length:13},(_,index)=>`第 ${index+1} 步`),ids=steps.map((_,index)=>`a${index+1}`);
  const told=(list:typeof listed)=>say(`作者的动作 ${list(ids)} 在分区里做，自动化用例里没有一条设备命令用分区方法。这时在全局里配置设备的每一步都要写明它做的是哪个全局动作，没有写的是${list(steps)}`,true)!;
  for(const list of [listed,listedOfFidelity]){
    assert.equal(list(ids),'a1、a2、a3、a4、a5、a6、a7、a8、a9、a10、a11、a12…（共 13 个）');
    assert.ok(told(list).startsWith('The actions a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11, a12… (13 in all) of the author run in a partition'),told(list));
    assert.ok(told(list).endsWith('These steps name none: step 1, step 2, step 3, step 4, step 5, step 6, step 7, step 8, step 9, step 10, step 11, step 12… (13 in all)'),told(list));
  }
});

test('a value is shown the way it was written, clipped when it is long', () => {
  assert.equal(shownValue('x'),'"x"');assert.equal(shownValue(7),'7');assert.equal(shownValue(undefined),'没有');assert.equal(shownValue(null),'null');
  assert.equal(shownEnglish(undefined),'nothing');for(const value of ['x',7,null,{a:1}])assert.equal(shownEnglish(value),shownValue(value));
  const long=shownValue('a'.repeat(300));assert.ok(long.length<=130&&long.endsWith('…'),long);
});

test('the plan data pointer is where the structure refusals put it, and the schema holds exactly one statement there', () => {
  assert.equal(PLAN_DATA,'/slots/plan/0/data');
  assert.deepEqual(Object.keys((SLOTS as {item:Record<string,unknown>}).item),['plan'],'one requirement, and it is called plan');
  const plan=(SLOTS as {item:{plan:{min:number;max:number}}}).item.plan;assert.equal(plan.min,1);assert.equal(plan.max,1);
  const pointers=slotRecordProblems(frozenSlots().schema,{plan:[{text:'x',data:{}}]}).map(row=>row.pointer);
  assert.ok(pointers.some(pointer=>pointer.startsWith(PLAN_DATA+'/')),JSON.stringify(pointers));
});
