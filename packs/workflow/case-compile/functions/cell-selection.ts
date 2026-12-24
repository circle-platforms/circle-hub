import TABLE from '../tables/blocks-format.json' with {type:'json'};
import {encodeG,GSyntaxError,pythonTrim} from './generated/skills/runner-workbook/workbook-writer/g-syntax.ts';
import type {PlanStep} from './slots.ts';
import type {Refusal} from './generated/skills/command-tools/command-check/grammar.ts';

export interface CellSelection {
 table:{format:string;separator:string;columns:number;header:boolean};
 column:number;
 select:{row:number;where?:never}|{where:Array<{column:number;value:string}>;row?:never};
}
export const cellInput=(step:PlanStep):boolean=>step.cell_input===true&&typeof step.input_register==='string';

export function cellTemplate(value:string):boolean{
 let automatic=0,indexed=0;
 for(let at=0;at<value.length;at++){
  if(value[at]==='{'){
   if(value.slice(at,at+2)==='{}'){automatic++;at++;}
   else if(value.slice(at,at+3)==='{0}'){indexed++;at+=2;}
   else return false;
  }else if(value[at]==='}')return false;
 }
 return automatic===1&&indexed===0||automatic===0&&indexed>0;
}
export const cellSyntax=(value:string):string=>value.replaceAll('{0}','_').replaceAll('{}','_');
export function literalFormatParameter(value:string):boolean{
 for(let at=0;at<value.length;at++)if(value[at]==='{'||value[at]==='}'){
  if(value[at+1]!==value[at])return false;
  at++;
 }
 return true;
}
export function cellArguments(selection:CellSelection):Pick<PlanStep,'args'|'keywords'>{
 return {
  args:['{}',...('where'in selection.select?selection.select.where!.map(condition=>`where ${condition.column}=${condition.value}`):[])],
  keywords:{separator:selection.table.separator,columns:selection.table.columns,column:selection.column,format:selection.table.format,header:selection.table.header?1:0,row:'row'in selection.select?selection.select.row!:0}
 };
}

export const CELL_SELECTION_KEYWORDS=['separator','columns','column','format','header','row'] as const;
export type CellSelectionKeyword=typeof CELL_SELECTION_KEYWORDS[number];
export type CellSelectionPosition={keyword:CellSelectionKeyword}|{where:number};

const unbraced=(text:string):string=>text.replaceAll('{{','{').replaceAll('}}','}');
/** The formats of an executor whose contract lists none (runtime.block_model.cell_table_formats): it cuts at a separator only. */
export const CELL_FORMATS_UNLISTED:readonly string[]=['delimited','key_value'];
/** What stands between the runs of blanks (spaces and tabs) of a line. Blanks at its ends make no cell. */
const betweenBlanks=(line:string):string[]=>line.replace(/^[ \t]+|[ \t]+$/g,'').split(/[ \t]+/);
/** The lines of an output that have the declared shape, each as its cells, without the header: what the executor counts as rows. */
export function cellRows(source:string,table:CellSelection['table']):string[][]{
 const separator=unbraced(table.separator),rows:string[][]=[];
 for(const line of source.split(/\r\n|[\r\n\v\f\u001c-\u001e\u0085\u2028\u2029]/u)){
  if(!pythonTrim(line))continue;
  const split=line.indexOf(separator);
  const cells=table.format==='key_value'?split<0?[]:[line.slice(0,split),line.slice(split+separator.length)]:table.format==='blanks'?betweenBlanks(line):separator?line.split(separator):[line];
  if(cells.length===table.columns)rows.push(cells);
 }
 return table.header?rows.slice(1):rows;
}
/** The rows a selection picks. The executor takes the cell of exactly one. */
export const pickedRows=(rows:readonly string[][],select:CellSelection['select']):string[][]=>select.where?rows.filter(cells=>select.where!.every(condition=>cells[condition.column-1]===unbraced(condition.value))):rows.slice(select.row!-1,select.row);

const CELL_TEXT_CONTROL=/[\r\n\v\f\u0085\u2028\u2029\u0000-\u0008\u000e-\u001f\uFFFE\uFFFF]/;
export const cellSafeText=(value:unknown):value is string=>typeof value==='string'&&value.isWellFormed()&&!CELL_TEXT_CONTROL.test(value)&&!/_x[0-9a-fA-F]{4}_/.test(value);
const unsafeReason=(value:string):Refusal=>!value.isWellFormed()?{message:'含不成对的代理字符',english:'it holds an unpaired surrogate'}:/[\r\n\v\f\u0085\u2028\u2029]/.test(value)?{message:'含换行',english:'it holds a line break'}:CELL_TEXT_CONTROL.test(value)?{message:'含控制字符',english:'it holds a control character'}:{message:'含 Excel 转义写法 _xHHHH_',english:'it holds the Excel escape _xHHHH_'};
/** A value as it is written, in the words of each reader where it holds nothing but blanks. */
const shown=(value:unknown):Refusal=>{const text=JSON.stringify(value)??String(value),blanks=typeof value==='string'&&value!==''&&pythonTrim(value)===''?[...value].length:0;return blanks?{message:`${text}（全是空白，${blanks} 个字符）`,english:`${text} (blanks only, ${blanks} of them)`}:{message:text,english:text};};

export function cellSelectionPosition(step:PlanStep,pointer:string,at:string):CellSelectionPosition|null{
 if(step.block_kind!=='SELECT_CELL'||!pointer.startsWith(at+'/'))return null;
 const parts=pointer.slice(at.length+1).split('/');
 if(parts.length!==2)return null;
 if(parts[0]==='keywords'&&(CELL_SELECTION_KEYWORDS as readonly string[]).includes(parts[1]))return {keyword:parts[1] as CellSelectionKeyword};
 if(parts[0]==='args'&&/^[1-9][0-9]*$/.test(parts[1]))return {where:Number(parts[1])-1};
 return null;
}
const WHERE=/^where ([0-9]+)=([\s\S]*)$/;
/** What is left where no way of writing the selection takes the cell: a check that needs none, or the end of the case, which people hear of. */
const NO_CELL:Refusal={message:'没有写法能取到这一格：断言（found）的文字可以跨几列，里面的一串空白能对上任意长的一串空白；用例离不开这一格时，整条用例写成 handling 为 skipped，并在 reason 里写明原因',english:'no notation takes the cell: the literal of a found check may run over several columns, and a run of blanks in it matches any run of blanks; where the case cannot do without the cell, hand it in with "handling": "skipped" and the `reason`'};

const OTHER_KEYWORDS={column:1,columns:1,format:'delimited',header:0,row:0};
/** Whether some way of quoting carries the value to the runner as it is written, beside the other arguments of a selection. */
function readsBack(field:{pin:string}|{separator:string}):boolean{
 const keywords:Record<string,string|number>={...OTHER_KEYWORDS,separator:'separator' in field?field.separator:'+'},args=['{}',...('pin' in field?[field.pin]:[])];
 try{encodeG({args,keywords},{keywordNames:Object.keys(keywords)});return true;}
 catch(error){if(error instanceof GSyntaxError)return false;throw error;}
}
const UNREADABLE:Refusal={message:'含执行器读不回原样的引号或反斜杠：两种引号都有时没有一种能把整个值括起来，末尾的反斜杠会吞掉后面的逗号',english:'it holds quotes or a backslash that the executor does not read back as they are: with both kinds of quotes neither can enclose the whole value, and a backslash at the end swallows the comma after it'};
/** formats are those the executor of the run cuts a table by. */
export function cellSelectionValueProblem(position:CellSelectionPosition,value:string|number,formats:readonly string[]=CELL_FORMATS_UNLISTED):Refusal|null{
 const byBlanks=formats.includes('blanks');
 const refuse=(message:string,english:string):Refusal=>({message,english});
 if('where' in position){
  const parsed=typeof value==='string'?WHERE.exec(value):null;
  if(!parsed)return refuse(`看到选行条件 ${shown(value).message}；条件要写成 where <列号>=<常量>`,`the row condition is ${shown(value).english}; a condition has the form where <column number>=<constant>`);
  const constant=parsed[2],seen=shown(constant),given=`the constant of the condition is ${seen.english}`;
  if(!cellSafeText(constant)){const reason=unsafeReason(constant);return refuse(`看到条件常量 ${seen.message}：${reason.message}；常量要原样写入 G 单元格，不能含换行、控制字符和 Excel 转义写法 _xHHHH_；下一步：去掉这些字符`,`${given}: ${reason.english}. It is written into column G as it is and can hold no line break, no control character and no Excel escape _xHHHH_. Next: remove these characters`);}
  if(pythonTrim(value as string)!==value)return refuse(`看到条件常量 ${seen.message}：末尾带空白；运行器读 G 里的位置参数时会去掉首尾空白，实际比较的是 ${JSON.stringify(pythonTrim(constant))}，不是你写的整格文字；下一步：改用不依赖末尾空白的列做条件${byBlanks?'':`；没有这样的列时，${NO_CELL.message}`}`,`${given}: it ends with a blank. The executor strips the blanks at both ends of a positional argument in column G, so it compares ${JSON.stringify(pythonTrim(constant))}, not the whole cell you wrote. Next: put the condition on a column that does not depend on a blank at the end${byBlanks?'':`; where there is none, ${NO_CELL.english}`}`);
  if(!readsBack({pin:value as string}))return refuse(`看到条件常量 ${seen.message}：${UNREADABLE.message}；下一步：改用不含这些字符的列做条件；没有这样的列时，${NO_CELL.message}`,`${given}: ${UNREADABLE.english}. Next: put the condition on a column without these characters; where there is none, ${NO_CELL.english}`);
  return null;
 }
 const name=position.keyword;
 if(name==='separator'){
  const seen=shown(value),given=`the separator is ${seen.english}`;
  if(typeof value!=='string')return refuse(`看到分隔符 ${seen.message}；取格分隔符必须是文字`,`${given}; it has to be text`);
  if(!cellSafeText(value)){const reason=unsafeReason(value);return refuse(`看到分隔符 ${seen.message}：${reason.message}；分隔符要原样写入 G 单元格，不能含换行、控制字符和 Excel 转义写法 _xHHHH_；下一步：改用设备输出里实际出现、不含这些字符的分隔符`,`${given}: ${reason.english}. It is written into column G as it is and can hold no line break, no control character and no Excel escape _xHHHH_. Next: use a separator that the device output really has and that holds none of these characters`);}
  if(pythonTrim(value)!==value)return refuse(`看到分隔符 ${seen.message}：首尾带空白；运行器读 G 里的关键字值时会去掉首尾空白，传给取格方法的会是 ${JSON.stringify(pythonTrim(value))}，不是你写的分隔符；下一步：改用设备输出里实际出现、首尾不带空白的分隔符；输出只靠空白分列时，${byBlanks?'format 写 blanks，分隔符留空':NO_CELL.message}`,`${given}: it has a blank at an end. The executor strips the blanks at both ends of a keyword value in column G, so the method that selects the cell gets ${JSON.stringify(pythonTrim(value))}, not the separator you wrote. Next: use a separator that the device output really has and that has no blank at either end; where only blanks divide the columns, ${byBlanks?'write format blanks with an empty separator':NO_CELL.english}`);
  if(/^\p{Number}+$/u.test(value))return refuse(`看到分隔符 ${seen.message}：全是数字；运行器会把全数字的关键字值读成整数，取格分隔符必须是文字；下一步：改用含非数字字符的分隔符，或按设备输出的真实写法换一种取格方式`,`${given}: digits only. The executor reads a keyword value of digits only as an integer, and the separator has to be text. Next: use a separator with a character that is no digit, or select the cell in another way that fits what the device really prints`);
  if(!readsBack({separator:value}))return refuse(`看到分隔符 ${seen.message}：${UNREADABLE.message}；下一步：改用设备输出里实际出现、不含这些字符的分隔符；输出只靠这些字符分列时，${NO_CELL.message}`,`${given}: ${UNREADABLE.english}. Next: use a separator that the device output really has and that holds none of these characters; where only these characters divide the columns, ${NO_CELL.english}`);
  return null;
 }
 if(name==='format'){
  const taken=TABLE.cell_formats.filter(format=>formats.includes(format));
  if(taken.some(format=>format===value))return null;
  return TABLE.cell_formats.some(format=>format===value)?refuse(`看到表格形状 ${shown(value).message}；这次运行的执行器规则里没有这一种，只有 ${taken.join(' 和 ')}`,`the format of the table is ${shown(value).english}; the contract of the executor of this run does not have it, only ${taken.join(' and ')}`)
   :refuse(`看到表格形状 ${shown(value).message}；只能是 ${taken.join(' 或 ')}`,`the format of the table is ${shown(value).english}; it can only be ${taken.join(' or ')}`);
 }
 const integer=typeof value==='number'&&Number.isSafeInteger(value);
 const seen=`看到 ${name}=${shown(value).message}`,given=`${name} is ${shown(value).english}`;
 if(name==='columns')return integer&&(value as number)>=1?null:refuse(`${seen}；列数必须是不小于 1 的整数`,`${given}; the number of columns has to be an integer, 1 or more`);
 if(name==='column')return integer&&(value as number)>=1?null:refuse(`${seen}；取值列号必须是不小于 1 的整数`,`${given}; the number of the column to read has to be an integer, 1 or more`);
 if(name==='header')return value===0||value===1?null:refuse(`${seen}；header 只能是 0（没有表头）或 1（第一行是表头）`,`${given}; it can only be 0 (no header) or 1 (the first line is the header)`);
 return integer&&(value as number)>=0?null:refuse(`${seen}；row 必须是非负整数（0 表示改用 where 条件选行，1 起是数据行序号）`,`${given}; it has to be an integer, 0 or more (0: where conditions choose the row; from 1: the number of the data row)`);
}

/** english says for the model that writes the plan what message and fix say to people. */
export interface CellShapeProblem {path:string;message:string;fix:string;english:string}
export function cellSelectionShapeProblems(selection:CellSelection):CellShapeProblem[]{
 const problems:CellShapeProblem[]=[],{table}=selection,add=(path:string,message:string,fix:string,english:string)=>problems.push({path,message,fix,english});
 const conditions=selection.select.where??[],separator=shown(table.separator);
 const braces='取格的花括号必须成对写成 {{ 或 }}（运行器按 Python 格式规则读 G，单个花括号读不成原样）',pairs='a brace is written twice, {{ or }} (the executor reads column G by the format rules of Python, where a single brace is not read as itself)';
 if(!literalFormatParameter(table.separator))add('/table/separator',`看到分隔符 ${separator.message}；${braces}`,'把单个花括号写成 {{ 或 }}，或改用不含花括号的分隔符',`the separator is ${separator.english}; ${pairs}. Next: write the single brace as {{ or }}, or use a separator without braces`);
 for(const [index,condition]of conditions.entries())if(!literalFormatParameter(condition.value)){const constant=shown(condition.value);add(`/select/where/${index}/value`,`看到条件常量 ${constant.message}；${braces}`,'把单个花括号写成 {{ 或 }}',`the constant of the condition is ${constant.english}; ${pairs}. Next: write the single brace as {{ or }}`);}
 if(table.format==='key_value'){
  if(table.separator==='')add('/table/separator',`看到分隔符 ${separator.message}；键值行（key_value）需要非空分隔符，每行在第一个分隔符处切成键和值`,'写出设备输出里分开键和值的分隔符',`the separator is ${separator.english}; key_value needs one that is not empty and splits each line at the first of them into key and value. Next: give the separator that stands between key and value in the device output`);
  if(table.columns!==2)add('/table/columns',`看到列数 ${table.columns}；键值行（key_value）固定是两列（键、值）`,'列数写 2；表格有更多列时改用 delimited',`columns is ${table.columns}; key_value always has two columns, key and value. Next: write 2, or use delimited for a table with more columns`);
 }else if(table.format==='blanks'){
  if(table.separator!=='')add('/table/separator',`看到分隔符 ${separator.message}；按空白分列（blanks）时一行在每一串空白处切开，分隔符只能为空`,'分隔符写成 ""，或改用 delimited 按分隔符切',`the separator is ${separator.english}; blanks cuts a line at its runs of blanks and takes an empty one only. Next: write "", or use delimited to cut at a separator`);
  for(const [index,condition]of conditions.entries())if(condition.value===''||/[ \t]/.test(condition.value)){const constant=shown(condition.value);add(`/select/where/${index}/value`,`看到条件常量 ${constant.message}；按空白分列（blanks）切出的格不会是空的，里面也没有空白，没有一行对得上`,'条件常量写两串空白之间的一段',`the constant of the condition is ${constant.english}; a part that blanks cut out is never empty and has no blank in it, so no row has this one. Next: give what stands between two runs of blanks`);}
 }else if(table.separator===''&&table.columns!==1)add('/table/separator',`看到分隔符 ${separator.message} 和列数 ${table.columns}；没有分隔符时一整行就是一列，列数只能是 1`,'要分列就写出分隔符；整行当一列就把列数写 1',`the separator is ${separator.english} and columns is ${table.columns}; without a separator a whole line is one column, and columns can only be 1. Next: give the separator to divide the columns, or write columns 1 for the whole line`);
 if(selection.column>table.columns)add('/column',`看到取值列 ${selection.column}，表格声明只有 ${table.columns} 列`,'取值列写 1 到列数之间的列号，或改大表格声明的列数',`the column to read is ${selection.column}, and the table is declared with ${table.columns}. Next: write a column from 1 to the declared number, or declare more columns`);
 for(const [index,condition]of conditions.entries())if(condition.column>table.columns)add(`/select/where/${index}/column`,`看到选行列 ${condition.column}，表格声明只有 ${table.columns} 列`,'选行列写 1 到列数之间的列号',`the condition is on column ${condition.column}, and the table is declared with ${table.columns}. Next: write a column from 1 to the declared number`);
 return problems;
}
