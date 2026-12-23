import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkAddresses} from './checks.ts';
import {fixture} from '../testing/inverse-alternatives.ts';
import {recordPlaces,replacementSourceRefusal} from './replacement-source.ts';
import {saidToBoth} from '../testing/both-readers.ts';

const RECEIPT='rec:'+'9'.repeat(64),CASE_ID='syn-case-1';
const ON='192.0.2.10',ON6='2001:db8:1::10',AUTHORED='198.51.100.7',PLACEHOLDER='203.0.113.9',PLACEHOLDER6='2001:db8::1';

function entry(catalog:{root:string;entries:Array<Record<string,unknown>>},word:string,type:'ipv4'|'ipv6'){
  catalog.entries.push({words:['show','demo',word],reference:`tree:${catalog.root}/commands/show/demo/${word}`,signatures:[{id:'1',reference:`src:${catalog.root}/xml@1/x/commands/${word}[1]/arguments`,params:[{name:'address',type,native_type:{name:type==='ipv4'?'IPADDR':'IP6ADDR',declaration:`src:${catalog.root}/xml@1/x/commands/${word}[1]/arguments/arg[1]`,grammar:'famx-command-tree@1'}}]}]});
}
function subjectOf(planned:string,replacements:Array<{case:string;bed:string}>,record?:Record<string,unknown>,authored:string[]=[`show demo peer ${AUTHORED}`]){
  const value=fixture([`show demo ${planned.includes(':')?'peer6':'peer'} ${planned}`]);
  const catalog=value.subject.command_catalog as {root:string;entries:Array<Record<string,unknown>>};
  entry(catalog,'peer','ipv4');entry(catalog,'peer6','ipv6');
  const subject=value.subject as unknown as Record<string,unknown>;
  subject.case_texts=authored;
  (subject.data as Record<string,unknown>).replacements=replacements;
  if(record!==undefined){
    subject.recomposition={receipt:RECEIPT,record};
    (subject.data as Record<string,unknown>).recomposition={receipt:RECEIPT,case_id:CASE_ID,slots:[],rebindings:[]};
  }
  return value;
}
const recordOf=(over:{adapted?:Array<Record<string,unknown>>;open_issues?:Array<Record<string,unknown>>;parameter_bindings?:Array<Record<string,unknown>>;preconditions?:Array<Record<string,unknown>>}={})=>({
  schema:'recompose-record@2',
  test_case_identifier:{id:CASE_ID},
  traceability:{source_atoms:[]},
  test_inputs:{actions:(over.adapted??[]).map((row,i)=>({atom_id:typeof row.atom==='string'?row.atom:`a${i+1}`,text:'',quote_ref:'ref',span:[0,0],adaptation:{action:row.action,commands:row.commands,adapted_text:row.text},parameter_bindings:i===0?(over.parameter_bindings??[]):[]}))},
  expected_results:{slots:[]},
  preconditions:over.preconditions??[],
  open_issues:over.open_issues??[],
});
const adapted=(atom:string,...commands:string[])=>({atom,action:'structural_completion',commands,text:'补全前置'});
const rows=(value:ReturnType<typeof subjectOf>)=>checkAddresses(value);
const refusals=(value:ReturnType<typeof subjectOf>)=>rows(value).filter(row=>row.code==='case-compile.replacement_invalid');
const has=(text:string,...parts:string[])=>{for(const part of parts)assert.ok(text.includes(part),`missing ${JSON.stringify(part)} in: ${text}`);};
const lacks=(text:string,...parts:string[])=>{for(const part of parts)assert.ok(!text.includes(part),`unexpected ${JSON.stringify(part)} in: ${text}`);};

test('the rule is unchanged: the author\'s address may be replaced, any other source is refused as a plan error, and nothing becomes inconc',()=>{
  const ok=rows(subjectOf(ON,[{case:AUTHORED,bed:ON}]));
  assert.ok(!ok.some(row=>row.code==='case-compile.replacement_invalid'||row.verdict==='inconc'),JSON.stringify(ok));
  const placeholder=rows(subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],recordOf({adapted:[adapted('a2',`show demo peer ${PLACEHOLDER}`)]})));
  assert.deepEqual(placeholder.map(row=>[row.verdict,row.code,row.pointer]),[['fail','case-compile.replacement_invalid','/data/replacements/0']]);
  const nothing=rows(subjectOf(ON,[{case:PLACEHOLDER,bed:ON}]));
  assert.deepEqual(nothing.map(row=>[row.verdict,row.code,row.pointer]),[['fail','case-compile.replacement_invalid','/data/replacements/0']]);
});

test('a source that is an address of an adapted command of the recomposition record is said to be that, with the place in the record and the correct form',()=>{
  const value=subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],recordOf({
    adapted:[adapted('a3','show demo peer 198.51.100.77'),adapted('a2',`show demo peer ${PLACEHOLDER}`)],
    open_issues:[{missing:`按命令语法必填暂用文档保留地址 ${PLACEHOLDER}`,next_action:'脚本编写按测试环境替换'}],
  }));
  const [row,...rest]=refusals(value);
  assert.equal(rest.length,0);assert.equal(row.verdict,'fail');assert.equal(row.pointer,'/data/replacements/0');
  has(row.statement,
    `替换的来源 ${PLACEHOLDER} 不是作者命令里的地址`,
    '重组记录里暂用的文档保留地址',
    '位置：/slots/plan/0/data/replacements/0',
    `看到：{"case":"${PLACEHOLDER}","bed":"${ON}"}`,
    `允许：${AUTHORED}`,
    '这里解析出 1 个',
    '作者动作 a2 的改写命令“show demo peer 203.0.113.9”（/test_inputs/actions/1/adaptation/commands/0）',
    `下一步：从写着 ${PLACEHOLDER} 的那条地址绑定里去掉 author_case_literal；命令照旧写 \${addr:<key>}，程序把它换成 ${ON}（该改写命令在计划里就是“show demo peer ${ON}”）；author_case_literal 只写作者原文命令里的地址`);
  lacks(row.statement,'a3','198.51.100.77','ipv4:','直接写入','删掉这一行');
});

test('an address that the record names only in a sentence of its open_issues is said to be named there, and the next step has no command to show',()=>{
  const value=subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],recordOf({
    adapted:[adapted('a2','show demo peer 198.51.100.77')],
    open_issues:[{missing:'无关',next_action:'无关'},{missing:`主设备与对端的 IP 与名称`,next_action:`暂用 RFC5737 文档保留地址（${PLACEHOLDER}/203.0.113.10）示意；由脚本编写按测试环境替换为实际地址`}],
  }));
  const [row]=refusals(value);
  has(row.statement,'重组记录里暂用的文档保留地址','open_issues 第 2 条（/open_issues/1/next_action）写着“','暂用 RFC5737 文档保留地址（203.0.113.9/203.0.113.10）示意','不在任何改写命令里',`命令照旧写 \${addr:<key>}，程序把它换成 ${ON}`,'没有就不写');
  lacks(row.statement,'作者动作','该改写命令');
});

test('grouped preconditions retain the source of each part while repeated adapted commands retain their merged command positions',()=>{
  const first={atom_id:'a2',status:'declared',source_refs:['synthetic other condition']};
  const second={atom_id:'a2',status:'missing',source_refs:[`synthetic condition uses ${PLACEHOLDER}`]};
  const record=recordOf({adapted:[adapted('a2',`show demo peer ${PLACEHOLDER}`,`show demo peer ${PLACEHOLDER}`)],preconditions:[{...second,parts:[first,second]}]});
  const expansion=record.test_inputs.actions[0]!.adaptation as Record<string,unknown>;
  expansion.parts=[{commands:[`show demo peer ${PLACEHOLDER}`]},{commands:[`show demo peer ${PLACEHOLDER}`]}];
  const input=subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],record), places=recordPlaces(record,input.subject.command_catalog,PLACEHOLDER,ON);
  assert.deepEqual(places.map(place=>[place.how,place.at]),[
    ['command','/test_inputs/actions/0/adaptation/commands/0'],
    ['command','/test_inputs/actions/0/adaptation/commands/1'],
    ['sentence','/preconditions/0/parts/1/source_refs/0'],
  ]);
  const [row]=refusals(input);
  has(row.statement,'/test_inputs/actions/0/adaptation/commands/0','/test_inputs/actions/0/adaptation/commands/1','/preconditions/0/parts/1/source_refs/0');
});

test('an address that only starts like one the record names is not claimed to come from it',()=>{
  const value=subjectOf(ON,[{case:'203.0.113.9',bed:ON}],recordOf({
    adapted:[adapted('a2','show demo peer 203.0.113.99')],
    open_issues:[{missing:'暂用 203.0.113.90 和 203.0.113.9.5',next_action:'按测试环境替换'}],
  }));
  const [row]=refusals(value);
  lacks(row.statement,'重组记录','改写命令','open_issues');
  has(row.statement,'替换的来源 203.0.113.9 不是作者命令里的地址','位置：/slots/plan/0/data/replacements/0','看到：','允许：198.51.100.7','下一步：从写着 203.0.113.9 的那条地址绑定里去掉 author_case_literal');
});

test('an address the record does not hold, or a case with no record, keeps the plain refusal with place, value, allowed set and next step',()=>{
  for(const record of [recordOf({adapted:[adapted('a2','show demo peer 198.51.100.55')]}),undefined]){
    const [row]=refusals(subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],record));
    has(row.statement,`替换的来源 ${PLACEHOLDER} 不是作者命令里的地址`,'位置：/slots/plan/0/data/replacements/0',`看到：{"case":"${PLACEHOLDER}","bed":"${ON}"}`,`允许：${AUTHORED}`,'替换表由程序按地址绑定的 author_case_literal 写，只收锁定命令树从作者原文命令里解析出的地址参数（这里解析出 1 个），不按外形从散文里找地址',`下一步：从写着 ${PLACEHOLDER} 的那条地址绑定里去掉 author_case_literal`,'author_case_literal 只写作者原文命令里的地址');
    lacks(row.statement,'重组记录','ipv4:');
  }
  const [none]=refusals(subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],undefined,[]));
  has(none.statement,'允许：无','这里解析出 0 个');
});

test('an IPv6 address is matched by its value whatever its notation, and the command of the record is shown with the bed address in its place',()=>{
  const value=subjectOf(ON6,[{case:'2001:0DB8:0:0:0:0:0:1',bed:ON6}],recordOf({adapted:[adapted('a2',`show demo peer6 ${PLACEHOLDER6}`)]}),[]);
  const [row]=refusals(value);
  has(row.statement,'2001:0DB8:0:0:0:0:0:1','重组记录里暂用的文档保留地址','作者动作 a2 的改写命令“show demo peer6 2001:db8::1”',`在计划里就是“show demo peer6 ${ON6}”`);
});

test('a source that is not a documentation address is still said to come from the record when the record holds it, without the documentation wording',()=>{
  const value=subjectOf(ON,[{case:'127.0.0.9',bed:ON}],recordOf({adapted:[adapted('a2','show demo peer 127.0.0.9')]}));
  const [row]=refusals(value);
  has(row.statement,'是重组记录里写到的地址','作者动作 a2 的改写命令“show demo peer 127.0.0.9”');
  lacks(row.statement,'文档保留地址');
});

test('the refusal text is only text: the plan is not rewritten and the other findings of the check are those it always gave',()=>{
  const value=subjectOf(ON,[{case:PLACEHOLDER,bed:ON}],recordOf({adapted:[adapted('a2',`show demo peer ${PLACEHOLDER}`)]}));
  const before=JSON.stringify(value.subject.data);
  const all=rows(value);
  assert.equal(JSON.stringify(value.subject.data),before);
  assert.equal(all.length,1,JSON.stringify(all));
  const family=rows(subjectOf(ON,[{case:PLACEHOLDER6,bed:ON}],recordOf({adapted:[adapted('a2',`show demo peer6 ${PLACEHOLDER6}`)]})));
  assert.deepEqual(family.map(row=>[row.verdict,row.code,row.pointer]),[['fail','case-compile.replacement_invalid','/data/replacements/0'],['fail','case-compile.replacement_invalid','/data/replacements/0']],'a mapping across address families and a source that is no author address are two findings of one row, as before');
});

test('the refusal of a source is said to both readers: with a command of the record, with a sentence of it, with neither',()=>{
  const catalog=subjectOf(ON,[]).subject.command_catalog;
  const rule=(count:number)=>`替换表由程序按地址绑定的 author_case_literal 写，只收锁定命令树从作者原文命令里解析出的地址参数（这里解析出 ${count} 个），不按外形从散文里找地址`;
  const next=(source:string,to:string,shown='')=>`下一步：从写着 ${source} 的那条地址绑定里去掉 author_case_literal；命令照旧写 \${addr:<key>}，程序把它换成 ${to}${shown}；author_case_literal 只写作者原文命令里的地址（上面“允许”里的），没有就不写`;
  const seen=(source:string,bed:string)=>`看到：{"case":"${source}","bed":"${bed}"}`;
  const unnamed=recordOf({adapted:[adapted('a2',...[1,2,3].map(()=>'show demo peer 127.0.0.9'))]});delete (unnamed.test_inputs.actions[0] as {atom_id?:string}).atom_id;
  const cases:Array<[Parameters<typeof replacementSourceRefusal>[0],string,RegExp]>=[
    [{replacement:{case:PLACEHOLDER,bed:ON},index:0,allowed:[AUTHORED],catalog,record:recordOf({adapted:[adapted('a2',`show demo peer ${PLACEHOLDER}`)],open_issues:[{missing:`暂用 ${PLACEHOLDER}`}]})},
      `替换的来源 ${PLACEHOLDER} 不是作者命令里的地址，是重组记录里暂用的文档保留地址；位置：/slots/plan/0/data/replacements/0；${seen(PLACEHOLDER,ON)}；允许：${AUTHORED}；${rule(1)}；${PLACEHOLDER} 出自重组记录：作者动作 a2 的改写命令“show demo peer ${PLACEHOLDER}”（/test_inputs/actions/0/adaptation/commands/0）；重组按规则在命令语法必填 IP 而原句没定值时写文档保留地址占位，待脚本编写按测试环境替换；重组记录的文字里也写了它：open_issues 第 1 条（/open_issues/0/missing）写着“暂用 ${PLACEHOLDER}”；${next(PLACEHOLDER,ON,`（该改写命令在计划里就是“show demo peer ${ON}”）`)}`,
      /reserved for documentation .*of the author's action a2\. .*\/open_issues\/0\/missing says "暂用 203\.0\.113\.9"\. Next: .*puts 192\.0\.2\.10 there \(in the plan this rewritten command is then "show demo peer 192\.0\.2\.10"\)/],
    [{replacement:{case:PLACEHOLDER,bed:ON},index:1,allowed:[],catalog,record:recordOf({open_issues:[{missing:'无关'},{next_action:`暂用 ${PLACEHOLDER} 示意`}]})},
      `替换的来源 ${PLACEHOLDER} 不是作者命令里的地址，是重组记录里暂用的文档保留地址；位置：/slots/plan/0/data/replacements/1；${seen(PLACEHOLDER,ON)}；允许：无；${rule(0)}；${PLACEHOLDER} 出自重组记录：open_issues 第 2 条（/open_issues/1/next_action）写着“暂用 ${PLACEHOLDER} 示意”，只在文字里，不在任何改写命令里；${next(PLACEHOLDER,ON)}`,
      /allowed: none\)\. .*it stands only in this text and in no rewritten command\. Next: /],
    [{replacement:{case:'127.0.0.9',bed:'x'},index:0,allowed:[AUTHORED],catalog,record:unnamed,place:'/slots/plan/0/data/replacements/3'},
      `替换的来源 127.0.0.9 不是作者命令里的地址，是重组记录里写到的地址；位置：/slots/plan/0/data/replacements/3；${seen('127.0.0.9','x')}；允许：${AUTHORED}；${rule(1)}；127.0.0.9 出自重组记录：${[0,1].map(at=>`作者动作 （记录没标） 的改写命令“show demo peer 127.0.0.9”（/test_inputs/actions/0/adaptation/commands/${at}）`).join('；')}；另有 1 处；${next('127.0.0.9','测试环境的地址')}`,
      /an address that the recomposition record writes .*of an action that the record does not name; and 1 more\. Next: .*puts an address of the test environment there;/],
  ];
  for(const [input,chinese,english] of cases){const said=replacementSourceRefusal(input);saidToBoth([said],[chinese]);assert.match(said.english,english);}
  const plain=replacementSourceRefusal({replacement:{case:PLACEHOLDER,bed:ON},index:0,allowed:[AUTHORED],record:undefined,catalog});
  saidToBoth([plain],[`替换的来源 ${PLACEHOLDER} 不是作者命令里的地址；位置：/slots/plan/0/data/replacements/0；${seen(PLACEHOLDER,ON)}；允许：${AUTHORED}；${rule(1)}；${next(PLACEHOLDER,ON)}`]);
  assert.equal(plain.english,`the source ${PLACEHOLDER} of a replacement is not an address in a command of the author (at /slots/plan/0/data/replacements/0; got {"case":"${PLACEHOLDER}","bed":"${ON}"}; allowed: ${AUTHORED}). The program writes the replacements from author_case_literal of the address bindings, and takes only the address parameters that the locked command tree reads in the author's own commands (1 here); it looks for no address in prose by its form. Next: take author_case_literal out of the address binding that has ${PLACEHOLDER}; the command keeps \${addr:<key>}, and the program puts ${ON} there; author_case_literal holds only an address of the author's own commands (one of the allowed above) and is left out where there is none`);
});
