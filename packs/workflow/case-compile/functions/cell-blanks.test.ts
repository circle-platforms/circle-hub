import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {cellFixture,cellPlan,EXPECTED_REF} from '../testing/blocks.ts';
import {caseGroup,frozenRun} from '../testing/frozen-run.ts';
import {lockedTreeOf,type FlatCatalog} from '../testing/locked-tree.ts';
import {coreModel} from '../testing/workbook-model.ts';
import {saidToBoth} from '../testing/both-readers.ts';
import {checkPlanObject} from '../tools/check-plan.ts';
import {cellRows,cellSelectionShapeProblems,cellSelectionValueProblem,pickedRows,type CellSelection} from './cell-selection.ts';
import {blockRuntimeGaps} from './block-runtime.ts';
import {generateWorkbook} from './generate.ts';
import {lowerPlanIrRecord} from './plan-ir.ts';
import {readSlots} from './slots.ts';
import {encodeG} from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import {readWorkbook} from './workbook.ts';

// The executor has the same file and tests its own cut on it. A change of one side alone fails here or there.
const BYTES=readFileSync(new URL('../testing/blank-cells.json',import.meta.url)),SHA='e856142fa30e6f8df3f158f21975b9910ed554a486534021155e79c6e324cd60';
type Example={name:string;output:string;table:CellSelection['table'];column:number;select:CellSelection['select'];rows:number;cell?:string;taken?:boolean};
const FILE=JSON.parse(BYTES.toString('utf8')) as {examples:Example[];characters:string;case:{rows:Array<[string,string,string,string,string]>;first:string;second:Record<'more'|'same'|'missing',string>}};
const ALL=['delimited','key_value','blanks'];

test('the client cuts at blanks as the executor does: one set of examples for both',()=>{
 assert.equal(createHash('sha256').update(BYTES).digest('hex'),SHA,'the executor pins the same digest');
 for(const {name,output,table,column,select,rows,cell,taken} of FILE.examples){
  const picked=pickedRows(cellRows(output,table),select);
  assert.equal(picked.length,rows,name);
  assert.deepEqual(cellSelectionShapeProblems({table,column,select}),[],name);
  if(rows!==1)continue;
  assert.equal(picked[0]![column-1],cell,name);
  assert.equal([...cell!].every(sign=>FILE.characters.includes(sign)),taken,name);
 }
});

/** A run whose executor cuts by the formats, or lists none; the author expects of the second reading that its number is greater. */
function world(formats?:string[],expected='第二次读到的数比第一次大'){
 const f=cellFixture(doc=>{
  if(formats)doc.runtime.block_model.cell_table_formats=formats;
  doc.entries.find((entry:Record<string,unknown>)=>entry.f==='table_cell').cell_effect={device_calls:false,value_policy:{schema:'ascii-cell-value@1',characters:FILE.characters,min_length:1,max_length:255}};
 });
 const fields={...f.fields,expected_nodes:[{reference:EXPECTED_REF,text:expected}]},cg=caseGroup({contract:f.contractDoc,profile:f.profileDoc,manifest:f.inventory},{leases:{now:'2026-10-23T02:00:00.000Z',entries:[]}});
 const item={id:'synthetic-case',label:'合成',location:EXPECTED_REF,fields},run=frozenRun({groups:[cg.group],sources:cg.sources,items:[item],root:f.catalog.root,command_policy:f.catalog.policy}),catalog=lockedTreeOf(f.catalog as unknown as FlatCatalog);
 return {...f,fields,check:(plan:unknown)=>checkPlanObject('plan.json',plan,run,catalog,undefined,undefined,cg.objects),lower:(plan:Record<string,unknown>)=>lowerPlanIrRecord(plan,{run,item,catalog,objects:cg.objects})};
}
const device=(line:string)=>({object:'device0',method:'command',args:[line],keywords:{}}),host=(line:string)=>({object:'client',method:'shell',args:[line],keywords:{}}),pick={object:'device0',method:'table_cell',args:[],keywords:{}};
/** A plan that reads one row twice, keeps a cell of each reading and compares the two on a test host. */
const draft=(over:Partial<CellSelection['table']>={},select:unknown={where:[{column:1,value:'demo_streams_refused'}]})=>{
 const table={format:'blanks',separator:'',columns:8,header:false,...over};
 return {schema:'plan-ir@1',item:'synthetic-case',handling:'handled',text:'两次读取同一行，比较取出的两格',blocks:[
  {id:'read_before',kind:'CAPTURE',call:device('demo show'),register:'text_before'},
  {id:'take_before',kind:'SELECT_CELL',call:pick,from:'text_before',register:'before',table,column:5,select},
  {id:'read_after',kind:'CAPTURE',call:device('demo show'),register:'text_after'},
  {id:'take_after',kind:'SELECT_CELL',call:pick,from:'text_after',register:'after',table,column:5,select},
  {id:'keep_before',kind:'STEP',call:host('echo {} > /tmp/demo_cells.txt'),input_register:'before'},
  {id:'keep_after',kind:'STEP',call:host('echo {} >> /tmp/demo_cells.txt'),input_register:'after'},
  {id:'compare',kind:'OBSERVE_ASSERT',call:host(`awk 'NR==1{a=$1} NR==2{print "ANSWER_" ($1>a ? "MORE" : "SAME")}' /tmp/demo_cells.txt`),assertions:[{id:'more',op:'abs_found',literal:'ANSWER_MORE',rationale:'第二次取出的数比第一次大'}]},
 ],block_context:{preconditions:[],causal_links:[],responders:[{output:'compare',kind:'fixture',ref:'keep_after',locator:{reference:EXPECTED_REF}}]}};
};

test('a plan that compares two cells cut at blanks passes the self-check and gives the rows that the executor is tested on',()=>{
 const w=world(ALL),checked=w.check(draft());
 assert.deepEqual(checked.problems,[]);
 const lowered=w.lower(draft());assert.ok(lowered.ok,JSON.stringify(lowered));
 const slots=lowered.value.slots!.plan[0]!.data,input={...w,slots:slots as never,plan_run:'run_00000000000000000000000000',build:'SYN-BUILD-A'},model=coreModel(generateWorkbook(input)),read=readWorkbook(model,input);
 assert.ok(read.ok,JSON.stringify(read));
 const cells=(model as unknown as {sheets:Array<{rows:Array<{number:number;cells:Array<{reference:string;text:string}>}>}>}).sheets[0]!.rows,at=(row:number,column:string)=>cells.find(one=>one.number===row)?.cells.find(cell=>cell.reference===`${column}${row}`)?.text??'';
 assert.deepEqual(read.executions.map(({row})=>['E','F','G','H','I'].map(column=>at(row,column))),FILE.case.rows);
 assert.equal(FILE.case.rows[1]![2],'{},where 1=demo_streams_refused,column=5,columns=8,format=blanks,header=0,row=0,separator=');
 for(const [name,after] of Object.entries(FILE.case.second)){const picked=pickedRows(cellRows(after,{format:'blanks',separator:'',columns:8,header:false}),{where:[{column:1,value:'demo_streams_refused'}]});assert.deepEqual(picked.map(row=>row[4]),name==='missing'?[]:[name==='more'?'55507':'55504'],name);}
});

test('where the contract of the executor does not list blanks, the self-check refuses the plan at the format and says what the executor has',()=>{
 for(const formats of [undefined,['delimited','key_value']]){
  const {ok,problems}=world(formats).check(draft());
  assert.equal(ok,false);
  assert.deepEqual(problems.map(({pointer,message,verdict})=>[pointer,message,verdict]),['/blocks/1','/blocks/3'].map(at=>[`${at}/table/format`,'the format of the table is "blanks"; the contract of the executor of this run does not have it, only delimited and key_value','fail']));
 }
 // The list speaks for the method that selects a cell alone, and a format that this pack does not know stays closed.
 const w=world([...ALL,'columns_by_width']);
 assert.deepEqual(w.contract.enabled.filter(entry=>entry.cellFormats).map(({object,method,cellFormats})=>[object,method,cellFormats]),[['device0','table_cell',[...ALL,'columns_by_width']]]);
 assert.equal(w.check(draft({format:'columns_by_width'})).ok,false);
});

test('a blank as separator is refused as before, and what it says next is what the executor of the run can do',()=>{
 const said=(formats?:string[])=>world(formats).check(draft({format:'delimited',separator:' '})).problems;
 assert.deepEqual(said(ALL).map(row=>row.pointer),['/blocks/1/table/separator','/blocks/3/table/separator']);
 assert.match(said(ALL)[0]!.message,/gets "", not the separator you wrote\. Next: .*; where only blanks divide the columns, write format blanks with an empty separator$/);
 assert.match(said()[0]!.message,/where only blanks divide the columns, no notation takes the cell: /);
 saidToBoth([cellSelectionValueProblem({keyword:'separator'},' ',ALL)!],['看到分隔符 " "（全是空白，1 个字符）：首尾带空白；运行器读 G 里的关键字值时会去掉首尾空白，传给取格方法的会是 ""，不是你写的分隔符；下一步：改用设备输出里实际出现、首尾不带空白的分隔符；输出只靠空白分列时，format 写 blanks，分隔符留空']);
 for(const formats of [ALL,undefined])assert.equal(/no notation takes the cell/.test(cellSelectionValueProblem({where:0},'where 1=x ',formats)!.english!),formats===undefined);
});

test('what cannot be meant with blanks is refused at its own field',()=>{
 const table={format:'blanks',separator:'',columns:3,header:false},problems=(over:Partial<CellSelection>)=>cellSelectionShapeProblems({table,column:1,select:{row:1},...over} as CellSelection).map(({path,english})=>[path,english]);
 assert.deepEqual(problems({}),[]);
 assert.deepEqual(problems({table:{...table,separator:':'}}),[['/table/separator','the separator is ":"; blanks cuts a line at its runs of blanks and takes an empty one only. Next: write "", or use delimited to cut at a separator']]);
 assert.deepEqual(problems({column:4}).map(([path])=>path),['/column']);
 saidToBoth(cellSelectionShapeProblems({table:{...table,separator:' '},column:1,select:{where:[{column:1,value:'demo a'}]}}),['看到分隔符 " "（全是空白，1 个字符）；按空白分列（blanks）时一行在每一串空白处切开，分隔符只能为空','看到条件常量 "demo a"；按空白分列（blanks）切出的格不会是空的，里面也没有空白，没有一行对得上']);
 for(const [value,shown] of [['demo a','"demo a"'],['',`""`],['a\tb','"a\\tb"']])assert.deepEqual(problems({select:{where:[{column:1,value:value!}]}}),[['/select/where/0/value',`the constant of the condition is ${shown}; a part that blanks cut out is never empty and has no blank in it, so no row has this one. Next: give what stands between two runs of blanks`]]);
});

test('the Hub works a cell of a managed session out again by its separator, so a command there takes none that was cut at blanks',()=>{
 const f=cellFixture(doc=>{doc.runtime.block_model.cell_table_formats=ALL;}),gaps=(format:string,context:boolean)=>{
  const plan=cellPlan();plan.blocks[1].table={format,separator:format==='blanks'?'':'|',columns:3,header:false};
  const read=readSlots(plan);assert.ok(read.ok,JSON.stringify(read));
  const profile=context?{...f.profile,allowed:f.profile.allowed.map(call=>call.method==='command'?{...call,parameters:{...call.parameters,context:'execution_context'}}:call)}:f.profile;
  return read.ok?blockRuntimeGaps(f.contract,profile,read.slots).map(({pointer,english,verdict})=>[pointer,english,verdict]):[];
 };
 for(const [format,context] of [['blanks',false],['delimited',true]] as const)assert.deepEqual(gaps(format,context),[],format);
 assert.deepEqual(gaps('blanks',true),[['/blocks/2/call','a command of a managed session cannot take a cell that was cut at blanks: the Hub works the cell out again from the output of the session, and it can do so with a separator only','fail']]);
});

test('the column G of a cell cut at a separator is what it was',()=>{
 const plan=cellPlan(),read=readSlots(plan);assert.ok(read.ok);
 const g=(formats?:string[])=>{const w=cellFixture(doc=>{if(formats)doc.runtime.block_model.cell_table_formats=formats;}),input={...w,slots:cellPlan(),plan_run:'run_00000000000000000000000000',build:'SYN-BUILD-A'},back=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(back.ok);return back.ok?encodeG(back.executions[1]!,{keywordNames:Object.keys(back.executions[1]!.keywords)}):'';};
 assert.equal(g(),'{},where 1=node-a,where 2=ready,column=3,columns=3,format=delimited,header=0,row=0,separator=|');
 assert.equal(g(ALL),g());
});
