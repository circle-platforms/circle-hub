import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fixture,positiveBlocks,plan,call,assertion,quote,EXPECTED_REF} from '../testing/blocks.ts';
import {generateWorkbook} from './generate.ts';
import {readWorkbook} from './workbook.ts';
import {coreModel} from '../testing/workbook-model.ts';
import {checkContractShape} from './checks.ts';
import {signTypedRuntime} from '../testing/typed-fixtures.ts';
import type {PlanSlots} from './slots.ts';
function recipe(slots:PlanSlots){const f=fixture();return {slots,fields:f.fields,contract:f.contract,profile:f.profile,plan_run:'run_00000000000000000000000000',build:'SYN_ORBIT_10_8_1'};}
test('restore guards are derived from the locked recipe without mutating the authored plan', () => {
  const input = recipe(positiveBlocks().RESTORE_FROM);
  const before = structuredClone(input.slots);
  const model = coreModel(generateWorkbook(input));
  const valid = readWorkbook(model, input);
  assert.ok(valid.ok);
  const restored = valid.executions.find(row => row.method === 'restore_checked');
  assert.equal(restored?.keywords.root, input.fields.command_catalog.root);
  assert.deepEqual(input.slots, before);
  for (const [changed, rule] of [[{manifest_sha256: '0'.repeat(64)}, 'step'], [{command_catalog: undefined}, 'restore']] as const) {
    const result = readWorkbook(model, {...input, fields: {...input.fields, ...changed}});
    assert.ok(!result.ok);
    assert.ok(result.problems.some(problem => problem.rule === rule), `${Object.keys(changed)[0]}: ${JSON.stringify(result.problems.map(problem => problem.rule))}`);
  }
});
for(const corruption of ['expected-register','actual-register','captured-twice','operator','restore-target','unknown-input'])test('independent row reading rejects '+corruption,()=>{
 const input=recipe(corruption==='restore-target'?positiveBlocks().RESTORE_FROM:positiveBlocks().CAPTURE_COMPARE),model=coreModel(generateWorkbook(input));
 const original=readWorkbook(model,input);
 assert.ok(original.ok,JSON.stringify(original));
 const rows=(model as any).sheets[0].rows;
 const has=(row:any,column:string)=>row.cells.find((cell:any)=>cell.reference.startsWith(column));
 const checkpoints=rows.filter((row:any)=>has(row,'E')?.text==='check');
 if(corruption==='operator')has(checkpoints[0],'F').text='not_found';
 else if(corruption==='expected-register')has(checkpoints[0],'H').text='absent';
 else if(corruption==='actual-register')has(checkpoints[0],'I').text='absent';
 else if(corruption==='captured-twice'){const captures=rows.filter((row:any)=>has(row,'E')?.text==='ORBIT_0'&&has(row,'H'));has(captures[1],'H').text=has(captures[0],'H').text;}
 else if(corruption==='restore-target'){const row=rows.find((row:any)=>has(row,'F')?.text==='restore_checked');has(row,'G').text=has(row,'G').text.replace('demo/set','demo/other');}
 else {const row=rows.find((row:any)=>has(row,'H')?.text==='baseline');row.cells.push({reference:'I'+row.number,type:'inlineStr',text:'absent',style:null,formula:null});}
 const read=readWorkbook(model,input);assert.equal(read.ok,false);if(!read.ok)assert.ok(read.problems.some(problem=>problem.rule!=='recipe'));
});
test('same is a pair of raw literal containments, not regex equality or one-way containment',()=>{
 const input=recipe(positiveBlocks().CAPTURE_COMPARE),read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok);if(!read.ok)return;
 const checks=read.executions.filter(row=>row.assertion);assert.equal(checks.length,2);assert.ok(checks.every(row=>row.method==='abs_found'&&row.h&&row.i));
 const left='a+b.[x]\\tail',right=left+' more';assert.equal(right.includes(left)&&left.includes(right),false);assert.equal(left.includes(left)&&left.includes(left),true);
});
test('differs chooses the declared exact text comparator and never regular-expression not_found',()=>{
 const data=positiveBlocks().CAPTURE_COMPARE;data.blocks[2].relation='differs';data.obligations![0].assertions=['comparison'];
 const input=recipe(data),read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok,JSON.stringify(read));if(read.ok)assert.deepEqual(read.executions.filter(row=>row.assertion).map(row=>row.method),['differs_literal']);
});
test('host observations require an actual declared responder, not a phrase in the author text',()=>{
 const f=fixture(),data=plan([{kind:'OBSERVE_ASSERT',id:'host',call:{object:'client',method:'shell',args:['echo SYNTHETIC_READY'],keywords:{}},assertions:[assertion('hostAssert','host')]}]);
 assert.ok(checkContractShape(f.subject(data)).some(row=>row.verdict==='inconc'&&row.missing?.includes('应答者')));
 data.block_context!.responders=[{output:'host',kind:'bed_service',ref:'server0',quote:quote()}];assert.ok(checkContractShape(f.subject(data)).every(row=>row.verdict==='pass'));
 data.block_context!.responders[0].ref='absent';assert.ok(checkContractShape(f.subject(data)).some(row=>row.verdict==='fail'));
});
test('a second synthetic product uses the same block rules with independently declared names and grammar',()=>{
 const f=fixture(),raw=structuredClone(f.contractDoc) as any,profile=structuredClone(f.profileDoc),inventory=structuredClone(f.inventory),catalog=structuredClone(f.catalog);
 for(const object of raw.objects)if(object.e==='ORBIT_0')object.e='API_TARGET';for(const entry of raw.entries)if(entry.e==='ORBIT_0')entry.e='API_TARGET';
 for(const row of raw.runtime.block_model.output_methods)if(row.object==='ORBIT_0')row.object='API_TARGET';for(const row of raw.runtime.block_model.restore_methods)if(row.object==='ORBIT_0')row.object='API_TARGET';
 raw.effects.command.command_scope=['/commands/GET'];for(const row of profile.allowed)if(row.object==='ORBIT_0')row.object='API_TARGET';profile.seats[0].object='API_TARGET';for(const device of inventory.beds[0].devices)if(device.product)device.product='lumen-api';
 const contract=signTypedRuntime(raw); catalog.entries=[{...catalog.entries[0],words:['GET','/health'],reference:'tree:'+catalog.root+'/commands/GET/%2Fhealth'}];catalog.policy.read_only=['/commands/GET'];catalog.policy.inverse_rules=[];
 const data=positiveBlocks().OBSERVE_ASSERT;data.blocks[0].call={object:'API_TARGET',method:'command',args:['GET /health'],keywords:{}};
 assert.ok(checkContractShape(f.subject(data,{contract,profile,manifest:inventory,command_catalog:catalog})).every(row=>row.verdict==='pass'));
});
test('one raw observation expands multiple literal assertion families without regular-expression meaning',()=>{
 const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:['found','not_found','abs_found','found_times'].map((op,index)=>({...assertion('assert'+index,'observe',op),literal:'a+b.[x]\\tail'}))}]);
 const input=recipe(data),result=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(result.ok,JSON.stringify(result));if(!result.ok)return;
 const rows=result.executions.filter(row=>row.assertion);assert.equal(rows.length,4);assert.deepEqual(rows.map(row=>row.method),['found','not_found','abs_found','found_times']);
 assert.equal(rows[2].args[0],'a+b.[x]\\tail');assert.equal(new RegExp(rows[0].args[0]).test('a+b.[x]\\tail'),true);assert.equal(new RegExp(rows[0].args[0]).test('aaabZx'),false);assert.deepEqual([rows[3].args[0],rows[3].h,rows[3].i],[rows[0].args[0],'','2']);
});
test('the number beside a text goes to the method that finds a text, as a pattern, and a cell that asks for another range is refused',()=>{
 const data=plan([{kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:['number_before','number_after'].map((op,index)=>({...assertion('assert'+index,'observe',op),literal:'(s)'}))}]);
 const input=recipe(data),model=coreModel(generateWorkbook(input)),result=readWorkbook(model,input);assert.ok(result.ok,JSON.stringify(result));if(!result.ok)return;
 const rows=result.executions.filter(row=>row.assertion),finds=(at:number,output:string)=>new RegExp(rows[at].args[0]).test(output);
 assert.deepEqual(rows.map(row=>[row.object,row.method,row.args.length,row.h,row.i]),[['check','found',1,'',''],['check','found',1,'','']]);
 assert.deepEqual([finds(0,'age 58(s)'),finds(0,'age 62(s)'),finds(0,'(s) 58'),finds(1,'(s) 58'),finds(1,'(s) 62')],[true,false,false,true,false]);
 for(const [from,to] of [['60','90'],['(?<','(?'],['\\(s\\)','\\(m\\)']] as const){
  const broken=structuredClone(model),cell=(broken as any).sheets[0].rows.flatMap((row:any)=>row.cells).find((cell:any)=>cell.text===rows[0].args[0]);assert.ok(cell.text.includes(from));cell.text=cell.text.replace(from,to);
  const read=readWorkbook(broken,input);assert.ok(!read.ok&&read.problems.some(problem=>problem.rule==='assertion'),`${from}: ${JSON.stringify(read)}`);
 }
});
test('RESTORE_FROM intact raw plan round-trips and derives guard bindings solely from locked recipe inputs',()=>{
 const raw=positiveBlocks().RESTORE_FROM,snapshot=JSON.stringify(raw),input=recipe(raw);
 const bytes=generateWorkbook(input),model=coreModel(bytes);
 const intact=readWorkbook(model,input);
 assert.equal(intact.ok,true,JSON.stringify(intact));
 if(!intact.ok)return;
 const restoreRow=intact.executions.find(row=>row.method==='restore_checked');
 assert.ok(restoreRow);
 assert.deepEqual(restoreRow.args,['{}']);
 assert.equal(restoreRow.keywords.root,input.fields.command_catalog.root);
 assert.ok(typeof restoreRow.keywords.target==='string'&&restoreRow.keywords.target.includes(input.fields.manifest_sha256)&&restoreRow.keywords.target.includes('/commands/demo/set'));
 assert.equal(JSON.stringify(raw),snapshot,'raw plan stays unmutated so recipeDigest matches');

 const mutatedModel=structuredClone(model);
 const cellRow=mutatedModel.sheets[0].rows.find(row=>row.cells.some(cell=>cell.reference.startsWith('F')&&cell.text==='restore_checked'))!;
 const gCell=cellRow.cells.find(cell=>cell.reference.startsWith('G'))!;
 gCell.text=gCell.text.replace('demo/set','demo/other');
 const badCell=readWorkbook(mutatedModel,input);
 assert.equal(badCell.ok,false);
 if(!badCell.ok)assert.ok(badCell.problems.some(problem=>problem.rule==='step'),JSON.stringify(badCell.problems));

 const wrongManifest=readWorkbook(model,{...input,fields:{...input.fields,manifest_sha256:'0'.repeat(64)}});
 assert.equal(wrongManifest.ok,false);
 if(!wrongManifest.ok)assert.ok(wrongManifest.problems.some(problem=>problem.rule==='step'),JSON.stringify(wrongManifest.problems));

 const noCatalog=readWorkbook(model,{...input,fields:{...input.fields,command_catalog:undefined}});
 assert.equal(noCatalog.ok,false);
 if(!noCatalog.ok)assert.ok(noCatalog.problems.some(problem=>problem.rule==='restore'),JSON.stringify(noCatalog.problems));
});
