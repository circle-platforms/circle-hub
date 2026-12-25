// Decision 228 (SyntheticReference's way): a precondition the environment cannot prove is disclosed and the case still runs on the devices,
// and an author's address the recomposition licensed for rebinding may be replaced with an address of the environment. Synthetic values only.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {assertion,call,fixture as blockFixture,plan,quote} from '../testing/blocks.ts';
import {fixture} from '../testing/inverse-alternatives.ts';
import {readSlots} from './slots.ts';
import {typedAuthorityGaps} from './typed-authority.ts';
import {checkAddresses} from './checks.ts';
import {planDisclosuresOf} from './delivery.ts';

function preconditionGaps(state:'unmet'|'present'){
 const f=blockFixture();
 const data=plan([
  {kind:'CONFIG',id:'b_set',call:call('demo set 5')},
  {kind:'OBSERVE_ASSERT',id:'b_probe',call:call(),assertions:[assertion('a_ready','b_probe')]},
  {kind:'CONFIG',id:'b_undo',call:call('no demo set'),cleanup:true},
 ]);
 data.block_context!.causal_links=[{from:'b_set',to:'b_probe',quote:quote()}];
 data.block_context!.preconditions=[{id:'p1',state,for:'b_set',established_by:[],quote:quote(),missing:'合成：对端服务在本环境没有来源'}];
 const parsed=readSlots(data);assert.ok(parsed.ok,JSON.stringify(parsed));if(!parsed.ok)return [];
 return typedAuthorityGaps(f.contract,f.profile,parsed.slots,undefined,f.catalog,[],f.manifest_sha256).filter(gap=>gap.pointer==='/block_context/preconditions/0');
}

test('an unmet precondition does not hold the plan back; a present one still needs the step that establishes it',()=>{
 assert.deepEqual(preconditionGaps('unmet'),[]);
 assert.equal(preconditionGaps('present').length,1);
});

const ON='192.0.2.10',AUTHOR='198.51.100.60',RECEIPT='rec:'+'9'.repeat(64),CASE_ID='syn-case-1';
function rebound(licensed:string|null,caseText=`发起请求 http://${AUTHOR}/a.txt`){
 const value=fixture([`show demo peer ${ON}`]);
 const catalog=value.subject.command_catalog as {root:string;entries:Array<Record<string,unknown>>};
 catalog.entries.push({words:['show','demo','peer'],reference:`tree:${catalog.root}/commands/show/demo/peer`,signatures:[{id:'1',reference:`src:${catalog.root}/xml@1/x/commands/peer[1]/arguments`,params:[{name:'address',type:'ipv4',native_type:{name:'IPADDR',declaration:`src:${catalog.root}/xml@1/x/commands/peer[1]/arguments/arg[1]`,grammar:'famx-command-tree@1'}}]}]});
 const subject=value.subject as unknown as Record<string,unknown>;
 subject.case_texts=[caseText];
 (subject.data as Record<string,unknown>).replacements=[{case:AUTHOR,bed:ON}];
 const bindings=licensed===null?[]:[{atom_id:'a1',slot:'server',kind:'seat_address',seat:'server',address_family:'ipv4',original_literal:licensed}];
 subject.recomposition={receipt:RECEIPT,record:{schema:'recompose-record@2',test_case_identifier:{id:CASE_ID},traceability:{source_atoms:[]},test_inputs:{actions:[{atom_id:'a1',text:caseText,quote_ref:'ref',span:[0,0],parameter_bindings:bindings}]},expected_results:{slots:[]},preconditions:[],open_issues:[]}};
 (subject.data as Record<string,unknown>).recomposition={receipt:RECEIPT,case_id:CASE_ID,slots:[],rebindings:[]};
 return checkAddresses(value).filter(row=>row.code==='case-compile.replacement_invalid').map(row=>row.pointer);
}

test('an address of the author may be replaced, named by the recomposition or not; one that is not in the author text is refused',()=>{
 assert.deepEqual(rebound(AUTHOR),[]);
 assert.deepEqual(rebound(null),[]);
 assert.deepEqual(rebound(null,'发起请求 http://198.51.100.61/a.txt'),['/data/replacements/0']);
 assert.deepEqual(rebound(AUTHOR,'发起请求 http://198.51.100.61/a.txt'),['/data/replacements/0']);
 assert.deepEqual(rebound(AUTHOR,`发起请求 http://${AUTHOR}0/a.txt`),['/data/replacements/0'],'a longer address that starts with the literal does not license it');
 for(const text of [`服务器IP:${AUTHOR}`,`curl http://${AUTHOR}:8080/a.txt`,`从 ${AUTHOR}.`])assert.deepEqual(rebound(AUTHOR,text),[],text);
 assert.deepEqual(rebound(AUTHOR,`发起请求 ${AUTHOR}.5`),['/data/replacements/0']);
});

test('the delivery reads the unmet preconditions and the replaced addresses of the plan it delivers',()=>{
 const submission={items:[{item:'i1',slots:{plan:[{text:'t',data:{replacements:[{case:AUTHOR,bed:ON},{case:ON,bed:ON}],block_context:{preconditions:[
  {id:'p1',state:'unmet',missing:'合成：对端服务在本环境没有来源'},{id:'p2',state:'present',missing:'不列'},{id:'p3',state:'unmet',missing:'合成：对端服务在本环境没有来源'},
  {id:'p4',state:'unmet',quote:{reference:'ref',text:'合成：服务端要有这个文件'}},
 ]}}}]}},{item:'i2',slots:{plan:[{text:'t',data:{}}]}}]};
 assert.deepEqual(planDisclosuresOf(submission,'i1'),{unmet:['合成：对端服务在本环境没有来源','合成：服务端要有这个文件'],replacements:[],claims:[{case:AUTHOR,bed:ON}],absent:[]});
 assert.deepEqual(planDisclosuresOf(submission,'i2'),{unmet:[],replacements:[],claims:[],absent:[]});
 assert.deepEqual(planDisclosuresOf(submission,'missing'),{unmet:[],replacements:[],claims:[],absent:[]});
});
