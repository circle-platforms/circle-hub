import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cellFixture,cellPlan} from '../testing/blocks.ts';
import {readSlots} from './slots.ts';
import {typedAuthorityGaps,authorityRecovery,humanGapLocation} from './typed-authority.ts';
import {checkContractShape} from './checks.ts';
import {bindArguments} from './binding.ts';
import {runtimeMethod} from './runtime-contract.ts';
import {generateWorkbook} from './generate.ts';
import {readWorkbook} from './workbook.ts';
import {coreModel} from '../testing/workbook-model.ts';
import {cellSelectionShapeProblems,cellSelectionValueProblem,type CellSelection,type CellSelectionPosition} from './cell-selection.ts';
import {saidToBoth} from '../testing/both-readers.ts';

const GENERIC_TEXT=['不以 = 开头','没有 {} 或 {0}','首尾无空白'];
type Block=Record<string,any>;
function recipe(mutate:(block:Block)=>void=()=>{}){
 const f=cellFixture(),slots=cellPlan(),block=slots.blocks[1];mutate(block);
 return {...f,slots,plan_run:'run_00000000000000000000000000',build:'SYN-BUILD-A'};
}
function gapsOf(input:ReturnType<typeof recipe>){
 const parsed=readSlots(input.slots);assert.ok(parsed.ok,JSON.stringify(parsed));if(!parsed.ok)return [];
 return typedAuthorityGaps(input.contract,input.profile,parsed.slots,undefined,input.catalog,[],input.manifest_sha256);
}
const separator=(value:string)=>recipe(block=>{block.table={format:'delimited',separator:value,columns:value===''?1:2,header:false};block.column=value===''?1:2;block.select={row:1};});
const gapAt=(gaps:ReturnType<typeof gapsOf>,pointer:string)=>gaps.filter(gap=>gap.pointer===pointer);

for(const [label,value] of [['one space',' '],['a tab','\t'],['spaces around an equals sign',' = '],['trailing space','x ']] as const)
test(`separator ${label} is refused at its own field with its value and the G rule, not the ordinary single-line text`,()=>{
 const input=separator(value),gaps=gapsOf(input),own=gapAt(gaps,'/blocks/1/table/separator');
 assert.equal(gaps.length,1,JSON.stringify(gaps));assert.equal(own.length,1,JSON.stringify(gaps));
 const [gap]=own;assert.equal(gap.verdict,'fail');
 assert.ok(gap.message.includes(JSON.stringify(value)),gap.message);assert.match(gap.message,/首尾带空白/);assert.match(gap.message,/去掉首尾/);
 for(const piece of GENERIC_TEXT.slice(0,2))assert.ok(!gap.message.includes(piece),`${piece}：${gap.message}`);
 const text=authorityRecovery(gaps);assert.ok(text.includes('/table/separator'),text);assert.ok(text.includes(JSON.stringify(value)),text);
 const outcome=checkContractShape(input.subject(input.slots)).find(row=>row.verdict==='fail')!;assert.ok(outcome);assert.equal((outcome as any).pointer,'/data/blocks/1/table/separator');
});

test('a separator is judged by the cell rules alone, whatever the ordinary value policy says about its neighbours',()=>{
 for(const legal of [':','|','=','+','::','->','{{','}}','a b','é','x=y','1a','_']){
  const input=separator(legal),gaps=gapsOf(input);assert.deepEqual(gaps,[],legal);
  const outcomes=checkContractShape(input.subject(input.slots));assert.ok(outcomes.every(row=>row.verdict==='pass'),legal+JSON.stringify(outcomes));
  const read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok,legal+JSON.stringify(read));
 }
});

test('every separator the cell rules accept reaches the workbook, and every refusal names the separator field',()=>{
 const candidates=[' ','\t','  ',' x','x ',' = ','\u00a0','\u3000','12','٣','a1','=','==',':','|','||',',',';','/','\\','-','_','x',"'",'"','a b','\n','\r','\u0001','_x0041_','\ud800','{{','}}','中文','→'];
 for(const value of candidates){
  const input=separator(value),parsed=readSlots(input.slots);
  const lost=/^[\p{Number}]+$/u.test(value)||value.trim()!==value||/[\r\n]/.test(value);
  if(!parsed.ok){assert.ok(!lost,JSON.stringify([value,parsed.problems]));assert.ok(parsed.problems.every(problem=>problem.pointer.startsWith('/blocks/1/')),JSON.stringify([value,parsed.problems]));continue;}
  const gaps=gapsOf(input),own=gapAt(gaps,'/blocks/1/table/separator');
  if(lost)assert.equal(own.length,1,JSON.stringify([value,gaps]));
  if(own.length){assert.ok(own.every(gap=>gap.message.includes(JSON.stringify(value))),JSON.stringify([value,own]));continue;}
  const refused=checkContractShape(input.subject(input.slots)).filter(row=>row.verdict==='fail');
  assert.ok(!lost,`${JSON.stringify(value)} reached the later G stage: ${JSON.stringify(refused)}`);
 }
});

const READ_DIFFERENTLY:Array<[string,string,RegExp]>=[['both quotes','"+\'',/两种引号/]];
for(const [label,value,why] of READ_DIFFERENTLY)
test(`separator ${label} is refused at its own field: the runner would not read it as written`,()=>{
 const input=separator(value),gaps=gapsOf(input),own=gapAt(gaps,'/blocks/1/table/separator');
 assert.equal(gaps.length,1,JSON.stringify(gaps));assert.equal(own.length,1,JSON.stringify(gaps));
 assert.equal(own[0].verdict,'fail');assert.ok(own[0].message.includes(JSON.stringify(value)),own[0].message);assert.match(own[0].message,why);assert.match(own[0].message,/下一步/);
 const outcome=checkContractShape(input.subject(input.slots)).find(row=>row.verdict==='fail')!;assert.ok(outcome,'the Hub check refuses it too');assert.equal((outcome as any).pointer,'/data/blocks/1/table/separator');
});

const PIN_READ_DIFFERENTLY:Array<[string,string,RegExp]>=[['a trailing backslash','a\\',/反斜杠/],['both quotes','a"b\'c',/两种引号/]];
for(const [label,value,why] of PIN_READ_DIFFERENTLY)
test(`a condition constant with ${label} is refused at its own field: the runner would not read it as written`,()=>{
 const input=recipe(block=>{block.select={where:[{column:1,value}]};}),gaps=gapsOf(input),own=gapAt(gaps,'/blocks/1/select/where/0/value');
 assert.equal(gaps.length,1,JSON.stringify(gaps));assert.equal(own.length,1,JSON.stringify(gaps));
 assert.equal(own[0].verdict,'fail');assert.ok(own[0].message.includes(JSON.stringify(value)),own[0].message);assert.match(own[0].message,why);assert.match(own[0].message,/下一步/);
 const outcome=checkContractShape(input.subject(input.slots)).find(row=>row.verdict==='fail')!;assert.ok(outcome,'the Hub check refuses it too');assert.equal((outcome as any).pointer,'/data/blocks/1/select/where/0/value');
});

test('what the runner reads as written stays legal in a separator and a condition constant, and reaches the workbook',()=>{
 for(const legal of ['+','|',':',';','\\x','a\\b','a\\\\b','{{','é','->','"',"'",'+"','"+"',',',',,','a,b']){
  const input=separator(legal);assert.deepEqual(gapsOf(input),[],JSON.stringify(legal));
  const read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok,JSON.stringify([legal,read]));
 }
 for(const legal of ['x,y','"ab"',"'ab'",'a,\'b','a,"b','a"b',"a'b",'a"','"a','a\\b','0012','K'+'a'.repeat(200)+'.']){
  const input=recipe(block=>{block.select={where:[{column:1,value:legal}]};});assert.deepEqual(gapsOf(input),[],JSON.stringify(legal));
  const read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok,JSON.stringify([legal,read]));
 }
});

test('an all-digit separator would be read as an integer by the runner and is refused with the value seen',()=>{
 const input=separator('12'),gaps=gapsOf(input),own=gapAt(gaps,'/blocks/1/table/separator');
 assert.equal(own.length,1,JSON.stringify(gaps));assert.ok(own[0].message.includes('"12"'));assert.match(own[0].message,/整数/);
});

test('a line break or a control character in a separator is refused as cell text, not as an ordinary command',()=>{
 for(const value of ['\n','a\nb','\u0001']){
  const gaps=gapsOf(separator(value)),own=gapAt(gaps,'/blocks/1/table/separator');
  assert.equal(own.length,1,JSON.stringify([value,gaps]));assert.ok(own[0].message.includes(JSON.stringify(value)),own[0].message);assert.match(own[0].message,/单元格/);
 }
});

test('a condition constant keeps its inner and leading whitespace and is refused only where the runner would cut it',()=>{
 for(const value of [' lead','in side','a  b','x,y','0012']){
  const input=recipe(block=>{block.select={where:[{column:1,value}]};});assert.deepEqual(gapsOf(input),[],JSON.stringify(value));
  const read=readWorkbook(coreModel(generateWorkbook(input)),input);assert.ok(read.ok,JSON.stringify([value,read]));
 }
 const trailing=recipe(block=>{block.select={where:[{column:1,value:'name '}]};}),gaps=gapsOf(trailing),own=gapAt(gaps,'/blocks/1/select/where/0/value');
 assert.equal(gaps.length,1,JSON.stringify(gaps));assert.equal(own.length,1);assert.ok(own[0].message.includes('"name "'),own[0].message);assert.match(own[0].message,/末尾带空白/);
 for(const piece of GENERIC_TEXT.slice(0,2))assert.ok(!own[0].message.includes(piece),own[0].message);
 const doubled=recipe(block=>{block.select={where:[{column:1,value:'{{}}'}]};});assert.deepEqual(gapsOf(doubled),[],'a doubled brace pair is a legal literal for the cell rules');
});

test('the closed table shapes and the numeric selectors have their own refusals when a lowered step reaches the binder',()=>{
 const input=recipe(),parsed=readSlots(input.slots);assert.ok(parsed.ok);if(!parsed.ok)return;
 const step=parsed.slots.steps[1],method=runtimeMethod(input.contract,step.object,step.method)!;
 const bind=(keywords:Record<string,string|number>,args=step.args)=>bindArguments(method,{...step,args,keywords:{...step.keywords,...keywords}},'/steps/1').problems;
 const format=bind({format:'csv'});assert.equal(format.length,1,JSON.stringify(format));assert.equal(format[0].pointer,'/steps/1/keywords/format');assert.ok(format[0].message.includes('"csv"'));assert.ok(format[0].message.includes('delimited')&&format[0].message.includes('key_value'));
 for(const [name,value,rule] of [['columns',0,'不小于 1'],['column',0,'不小于 1'],['header',2,'只能是 0'],['row',-1,'非负整数']] as const){
  const problems=bind({[name]:value});assert.equal(problems.length,1,JSON.stringify([name,problems]));assert.equal(problems[0].pointer,`/steps/1/keywords/${name}`);
  assert.ok(problems[0].message.includes(`${name}=${value}`),problems[0].message);assert.ok(problems[0].message.includes(rule),problems[0].message);
 }
 assert.deepEqual(bind({}),[]);
 const where=bind({},['{}','where 1=x ']);assert.equal(where.length,1);assert.equal(where[0].pointer,'/steps/1/args/1');assert.ok(where[0].message.includes('"x "'));
});

test('ordinary command values keep the single-line policy and the input template stays judged by its own rule',()=>{
 const input=recipe(),parsed=readSlots(input.slots);assert.ok(parsed.ok);if(!parsed.ok)return;
 const configured=parsed.slots.steps[2],method=runtimeMethod(input.contract,configured.object,configured.method)!;
 assert.deepEqual(bindArguments(method,configured,'/steps/2').problems,[]);
 for(const args of [[' demo set {}'],['demo set {} '],['=demo set {}'],['demo set {}{0}']]){
  const problems=bindArguments(method,{...configured,args},'/steps/2').problems;assert.ok(problems.length,JSON.stringify(args));
 }
 const flat=bindArguments(method,{object:configured.object,method:configured.method,args:[' '],keywords:{}},'/steps/0');assert.ok(flat.problems.some(problem=>problem.message.includes('首尾无空白')),'a plain command value is still judged by the single-line policy');
});

test('structural selection refusals name the field and the value seen',()=>{
 const refuse=(mutate:(block:Block)=>void)=>{const input=recipe(mutate),read=readSlots(input.slots);assert.equal(read.ok,false);return read.ok?[]:read.problems;};
 const brace=refuse(block=>{block.table.separator='{x}';});assert.equal(brace.length,1,JSON.stringify(brace));assert.equal(brace[0].pointer,'/blocks/1/table/separator');assert.ok(brace[0].message.includes('"{x}"'));assert.ok(brace[0].message.includes('{{'));
 const condition=refuse(block=>{block.select={where:[{column:1,value:'a}b'}]};});assert.equal(condition[0].pointer,'/blocks/1/select/where/0/value');assert.ok(condition[0].message.includes('"a}b"'));
 const emptyKey=refuse(block=>{block.table={format:'key_value',separator:'',columns:2,header:false};block.column=2;block.select={row:1};});
 assert.equal(emptyKey.length,1,JSON.stringify(emptyKey));assert.equal(emptyKey[0].pointer,'/blocks/1/table/separator');assert.ok(emptyKey[0].message.includes('""'));assert.match(emptyKey[0].message,/key_value/);
 const wide=refuse(block=>{block.table={format:'key_value',separator:':',columns:3,header:false};block.column=2;block.select={row:1};});
 assert.equal(wide.length,1,JSON.stringify(wide));assert.equal(wide[0].pointer,'/blocks/1/table/columns');assert.ok(wide[0].message.includes('3'));assert.match(wide[0].message,/两列/);
 const single=refuse(block=>{block.table={format:'delimited',separator:'',columns:2,header:false};block.column=1;block.select={row:1};});
 assert.equal(single.length,1,JSON.stringify(single));assert.equal(single[0].pointer,'/blocks/1/table/separator');assert.ok(single[0].message.includes('""')&&single[0].message.includes('2'));
 const column=refuse(block=>{block.column=7;});assert.equal(column.length,1);assert.equal(column[0].pointer,'/blocks/1/column');assert.ok(column[0].message.includes('7')&&column[0].message.includes('3'));
 const select=refuse(block=>{block.select={where:[{column:7,value:'x'}]};});assert.equal(select.length,1);assert.equal(select[0].pointer,'/blocks/1/select/where/0/column');assert.ok(select[0].message.includes('7')&&select[0].message.includes('3'));
});

test('the human location of a table or selection gap carries the field path',()=>{
 assert.equal(humanGapLocation('contract','/blocks/10/table/separator'),'第 11 块的表格设置（/table/separator）');
 assert.equal(humanGapLocation('contract','/blocks/10/select/where/0/value'),'第 11 块的第 1 条选行条件（/select/where/0/value）');
 assert.equal(humanGapLocation('contract','/blocks/10/select/row'),'第 11 块的选行条件（/select/row）');
 assert.equal(humanGapLocation('contract','/blocks/10/column'),'第 11 块（/column）');
});

test('a legal table of every format, header, width and row selector passes every check',()=>{
 for(const format of ['delimited','key_value'] as const)for(const header of [false,true])for(const columns of format==='key_value'?[2]:[1,2,5])for(const column of [1,columns])for(const select of [{row:1},{row:3},{where:[{column:1,value:'k'}]},{where:[{column:1,value:'k'},{column:columns,value:'v'}]}]){
  const sep=format==='key_value'||columns>1?'|':'';
  const input=recipe(block=>{block.table={format,separator:sep,columns,header};block.column=column;block.select=select;});
  assert.deepEqual(gapsOf(input),[],JSON.stringify([format,header,columns,column,select]));
  assert.ok(checkContractShape(input.subject(input.slots)).every(row=>row.verdict==='pass'),JSON.stringify([format,header,columns,column,select]));
 }
});

// The Hub and the self-check take no plan with an unmet expected result: a cell that cannot be taken leads to a check that needs none, or to the end of the case.
const NO_CELL='没有写法能取到这一格：断言（found）的文字可以跨几列，里面的一串空白能对上任意长的一串空白；用例离不开这一格时，整条用例写成 handling 为 skipped，并在 reason 里写明原因',CELL='要原样写入 G 单元格，不能含换行、控制字符和 Excel 转义写法 _xHHHH_；下一步：';
const UNREAD='含执行器读不回原样的引号或反斜杠：两种引号都有时没有一种能把整个值括起来，末尾的反斜杠会吞掉后面的逗号；下一步：';
test('each value of a cell selection that cannot be sent is refused in the words of both readers',()=>{
 const where:CellSelectionPosition={where:0},separator:CellSelectionPosition={keyword:'separator'};
 const cases:Array<[CellSelectionPosition,string|number,string]>=[
  [where,'k=v','看到选行条件 "k=v"；条件要写成 where <列号>=<常量>'],
  [where,'where 1=a\nb',`看到条件常量 "a\\nb"：含换行；常量${CELL}去掉这些字符`],
  [where,'where 1=\u0001',`看到条件常量 "\\u0001"：含控制字符；常量${CELL}去掉这些字符`],
  [where,'where 1=_x0041_',`看到条件常量 "_x0041_"：含 Excel 转义写法 _xHHHH_；常量${CELL}去掉这些字符`],
  [where,'where 1=\ud800',`看到条件常量 "\\ud800"：含不成对的代理字符；常量${CELL}去掉这些字符`],
  [where,'where 1=name ',`看到条件常量 "name "：末尾带空白；运行器读 G 里的位置参数时会去掉首尾空白，实际比较的是 "name"，不是你写的整格文字；下一步：改用不依赖末尾空白的列做条件；没有这样的列时，${NO_CELL}`],
  [where,'where 1=a"b\'c',`看到条件常量 "a\\"b'c"：${UNREAD}改用不含这些字符的列做条件；没有这样的列时，${NO_CELL}`],
  [separator,5,'看到分隔符 5；取格分隔符必须是文字'],
  [separator,'a\nb',`看到分隔符 "a\\nb"：含换行；分隔符${CELL}改用设备输出里实际出现、不含这些字符的分隔符`],
  [separator,'  ',`看到分隔符 "  "（全是空白，2 个字符）：首尾带空白；运行器读 G 里的关键字值时会去掉首尾空白，传给取格方法的会是 ""，不是你写的分隔符；下一步：改用设备输出里实际出现、首尾不带空白的分隔符；输出只靠空白分列时，${NO_CELL}`],
  [separator,'12','看到分隔符 "12"：全是数字；运行器会把全数字的关键字值读成整数，取格分隔符必须是文字；下一步：改用含非数字字符的分隔符，或按设备输出的真实写法换一种取格方式'],
  [separator,'"+\'',`看到分隔符 "\\"+'"：${UNREAD}改用设备输出里实际出现、不含这些字符的分隔符；输出只靠这些字符分列时，${NO_CELL}`],
  [{keyword:'format'},'csv','看到表格形状 "csv"；只能是 delimited 或 key_value'],
  [{keyword:'columns'},0,'看到 columns=0；列数必须是不小于 1 的整数'],
  [{keyword:'column'},0,'看到 column=0；取值列号必须是不小于 1 的整数'],
  [{keyword:'header'},2,'看到 header=2；header 只能是 0（没有表头）或 1（第一行是表头）'],
  [{keyword:'row'},-1,'看到 row=-1；row 必须是非负整数（0 表示改用 where 条件选行，1 起是数据行序号）'],
 ];
 saidToBoth(cases.map(([position,value])=>cellSelectionValueProblem(position,value)!),cases.map(row=>row[2]));
 assert.equal(cellSelectionValueProblem({keyword:'columns'},0)!.english,'columns is 0; the number of columns has to be an integer, 1 or more');
 assert.match(cellSelectionValueProblem(separator,'  ')!.english,/^the separator is " {2}" \(blanks only, 2 of them\): .* gets "", not the separator you wrote\. Next: .*; where only blanks divide the columns, no notation takes the cell: the literal of a found check may run over several columns, .*"handling": "skipped" and the `reason`$/);
});

test('each table that cannot be is refused in the words of both readers, and the English one has the next step in it',()=>{
 const table=(format:string,separator:string,columns:number)=>({format,separator,columns,header:false}),row={row:1};
 const cases:Array<[CellSelection,string,string]>=[
  [{table:table('delimited','{',2),column:1,select:row},'看到分隔符 "{"；取格的花括号必须成对写成 {{ 或 }}（运行器按 Python 格式规则读 G，单个花括号读不成原样）','把单个花括号写成 {{ 或 }}，或改用不含花括号的分隔符'],
  [{table:table('delimited',':',2),column:1,select:{where:[{column:1,value:'a}b'}]}},'看到条件常量 "a}b"；取格的花括号必须成对写成 {{ 或 }}（运行器按 Python 格式规则读 G，单个花括号读不成原样）','把单个花括号写成 {{ 或 }}'],
  [{table:table('key_value','',2),column:1,select:row},'看到分隔符 ""；键值行（key_value）需要非空分隔符，每行在第一个分隔符处切成键和值','写出设备输出里分开键和值的分隔符'],
  [{table:table('key_value',':',3),column:1,select:row},'看到列数 3；键值行（key_value）固定是两列（键、值）','列数写 2；表格有更多列时改用 delimited'],
  [{table:table('delimited','',2),column:1,select:row},'看到分隔符 "" 和列数 2；没有分隔符时一整行就是一列，列数只能是 1','要分列就写出分隔符；整行当一列就把列数写 1'],
  [{table:table('delimited',':',2),column:7,select:row},'看到取值列 7，表格声明只有 2 列','取值列写 1 到列数之间的列号，或改大表格声明的列数'],
  [{table:table('delimited',':',2),column:1,select:{where:[{column:7,value:'x'}]}},'看到选行列 7，表格声明只有 2 列','选行列写 1 到列数之间的列号'],
 ];
 for(const [selection,message,fix] of cases){const problems=cellSelectionShapeProblems(selection);saidToBoth(problems,[message]);assert.equal(problems[0]!.fix,fix);assert.match(problems[0]!.english,/\. Next: /);}
});
