// Entirely synthetic original contract, roles, tree and bed. No runtime implementation is imported or executed.
import {entry,runtimeDocument,profileDocument} from './runtime.ts';
import {signTypedRuntime} from './typed-fixtures.ts';
import {MANIFEST_DOC,packObjectRef,packObjects,withSubjectDocs} from '../functions/test-support.ts';
import {parseRuntimeContract} from '../functions/runtime-contract.ts';
import {parseProfile} from '../functions/profile.ts';
import {parseManifest} from '../functions/manifest.ts';
import type {PlanSlots} from '../functions/slots.ts';
import {createHash} from 'node:crypto';
export const BLOCK_ROOT='f'.repeat(64),EXPECTED='healthy+ready.[x]',EXPECTED_REF='src:'+'a'.repeat(64)+'/kityminder@1/n/expected';
const source='src:'+BLOCK_ROOT+'/json@1/p';
export const quote=()=>({reference:EXPECTED_REF,text:EXPECTED});
export const call=(line='demo show')=>({object:'ORBIT_0',method:'command',args:[line],keywords:{} as Record<string,string|number>});
export const assertion=(id='assertA',output='observe',op='abs_found')=>({id,output,op,literal:EXPECTED,quote:quote(),expectation:EXPECTED_REF,...(op==='found_times'?{count:2}:{}),...(op.startsWith('number_')?{min:45,max:60}:{})});
export function plan(blocks:Array<Record<string,any>>,ops?:Array<Record<string,any>>):PlanSlots{return {bucket:'bed-a',blocks,steps:[],expects:[],replacements:[],block_context:{preconditions:[],causal_links:[],responders:[]},criteria:[],obligations:ops??[{expectation:EXPECTED_REF,status:'asserted',assertions:blocks.flatMap(block=>block.assertions?.map((value:any)=>value.id)??(block.kind==='CAPTURE_COMPARE'?[block.id,...(block.relation==='same'?[block.id+'_reverse']:[])]:block.kind==='EXPECT_FROM'?[block.id]:[]))}]};}
export function fixture(){
 const base=runtimeDocument() as Record<string,any>;base.objects=['ORBIT_0','check','clock','client'].map(e=>({e,status:'enabled'}));
 const types={text:{declaration:{name:'synthetic-text',catalog_type:'string',declaration:source+'/types/text',grammar:'synthetic-types@1'}},integer:{declaration:{name:'synthetic-int',catalog_type:'int',declaration:source+'/types/int',grammar:'synthetic-types@1'},minimum:1,maximum:100000}};
 const role=(name:string)=>({source:source+'/roles/'+name});
 const roles=Object.fromEntries(['device_cli','literal_assertion','executor_return','checkpoint_count','wait','captured_restore','root_binding','restore_target','host_shell'].map(name=>[name,role(name)]));
 const effect=(id:string,names:string[],extra={})=>({source:source+'/effects/'+id,roles:names,budget:1000,allowed_literals:[],command_roles:[],...extra});
 const effects={command:effect('command',['device_cli'],{command_scope:['/commands/demo','/commands/no/demo']}),checkpoint:effect('checkpoint',['literal_assertion','executor_return','checkpoint_count']),wait:effect('wait',['wait']),restore:effect('restore',['captured_restore','root_binding','restore_target'],{command_scope:['/commands/demo','/commands/no/demo']}),host:effect('host',['host_shell'],{allowed_literals:['echo SYNTHETIC_READY']})};
 const method=(object:string,name:string,parameters:Array<{name:string;role:string;type?:string;keyword?:boolean}>,effect:string,dispatch='direct_method_call')=>({...entry(object,name,parameters.map(p=>({name:p.name,kind:p.keyword?'keyword_only':'positional_only',required:true,default:null}))),dispatch,typed_authority:{source:source+'/methods/'+name,parameters:Object.fromEntries(parameters.map(p=>[p.name,{type:p.type??'text',role:p.role}])),effects:[effect]}});
 const checks=['literal','found','not_found','abs_found','found_times','differs_literal'];
 const entries=[method('ORBIT_0','command',[{name:'line',role:'device_cli'}],'command','cmd_primitive'),...checks.map(name=>method('check',name,[{name:'expected',role:'literal_assertion'},{name:'result',role:'executor_return'},...(name==='found_times'?[{name:'count',role:'checkpoint_count',type:'integer'}]:[])],'checkpoint','checkpoint_two_argument')),method('clock','pause',[{name:'seconds',role:'wait',type:'integer'}],'wait','builtin_special_case'),method('ORBIT_0','restore_checked',[{name:'payload',role:'captured_restore'},{name:'root',role:'root_binding',keyword:true},{name:'target',role:'restore_target',keyword:true}],'restore'),method('client','shell',[{name:'command',role:'host_shell'}],'host')];
 const operators=['found','not_found','abs_found','found_times'].flatMap(op=>[{op,expected:'literal',object:'check',method:op,matching:op==='abs_found'?'literal':'escaped_literal'},...(op==='abs_found'?[{op,expected:'register',object:'check',method:op,matching:'literal'}]:[])]);
 base.runtime={...base.runtime,found_times_supported:true,checkpoint_two_argument:true,block_model:{schema:'case-compile.block-runtime@1',default_assertion:{object:'check',method:'literal'},operators,differs:{object:'check',method:'differs_literal',matching:'exact_text'},capture_registers:true,checkpoint_expected_register:true,checkpoint_result_register:true,reserved_registers:['synthetic_internal'],restore_registers:true,output_methods:[{object:'ORBIT_0',method:'command',output:'raw_text'},{object:'client',method:'shell',output:'raw_text'}],restore_methods:[{object:'ORBIT_0',method:'restore_checked',raw_input:true,complete_command_parse:true,role_checks:true,effect_scope_checks:true,root_parameter:'root',target_parameter:'target'}]}};
 const contractDoc=signTypedRuntime({...base,runtime:base.runtime,schema:'runtime-contract@2',original:{contract_sha256:base.contract_sha256,sha256:'a'.repeat(64)},types,roles,effects,entries});
 const profileDoc=profileDocument(contractDoc) as Record<string,any>;profileDoc.block_model=true;profileDoc.seats=[{object:'ORBIT_0',device:'dut0',ordinal:0}];profileDoc.hosts=[{object:'client',method:'shell',device:'client0'}];profileDoc.workbook.autoid_pattern='^SYN-BLOCK-[0-9]+$';profileDoc.allowed=entries.map(row=>({object:row.e,method:row.f,reviewed:true,parameters:Object.fromEntries(Object.entries(row.typed_authority.parameters).map(([name,p])=>[name,p.role]))}));
 const inventory=structuredClone(MANIFEST_DOC);for(const device of inventory.beds[0].devices)if(device.product)device.product='ORBIT';
 const native=(path:string,params:unknown[])=>({words:path.split('/').slice(2),reference:'tree:'+BLOCK_ROOT+path,signatures:[{id:path,reference:'src:'+BLOCK_ROOT+'/xml@1/x'+path+'/arguments',params}]});
 const parameter={name:'value',type:'int',minimum:1,maximum:100,native_type:{name:'synthetic-int',declaration:source+'/types/value',grammar:'synthetic-tree@1'}};
 const catalog={root:BLOCK_ROOT,complete:true,policy:{schema:'command-policy@1',read_only:['/commands/demo/show'],inverse_rules:[{source_prefix:'/commands/demo',inverse_prefix:'/commands/no/demo',leading_parameters:0},{source_prefix:'/commands/no/demo',inverse_prefix:'/commands/demo',leading_parameters:0}]},entries:[native('/commands/demo/show',[]),native('/commands/demo/set',[parameter]),native('/commands/no/demo/set',[])]};
 const contract=parseRuntimeContract(contractDoc);if(!contract.ok)throw new Error(JSON.stringify(contract.problems));const beds=parseManifest(inventory);if(!beds.ok)throw new Error('synthetic inventory invalid');const profile=parseProfile(profileDoc,contract.contract,beds.beds);if(!profile.ok)throw new Error(JSON.stringify(profile.problems));
 const manifest_sha256=createHash('sha256').update(JSON.stringify(inventory)).digest('hex');
 const fields={bed_services:inventory.beds[0].services,autoid:'SYN-BLOCK-1',title:'合成 ORBIT/COMET 用例',path:['合成文档','合成分组','合成 ORBIT/COMET 用例'],priority:'2',steps:[{text:'合成作者步骤'}],expected_nodes:[{reference:EXPECTED_REF,text:EXPECTED,declaration:{op:'abs_found',literal:EXPECTED}}],command_catalog:catalog,manifest_sha256};
 const baseObjects=packObjects([['contract',contractDoc],['profile',profileDoc],['inventory',inventory]]);
 const baseRefs={contract:packObjectRef('contract',contractDoc).ref,profile:packObjectRef('profile',profileDoc).ref,manifest:packObjectRef('inventory',inventory).ref};
 const subject=(data:unknown,extra:Record<string,unknown>={})=>{
  const {contract:cDoc,profile:pDoc,manifest:mDoc,...rest}=extra;
  const base={subject:{item:'synthetic-case',location:EXPECTED_REF,data,...baseRefs,manifest_sha256,bed_services:fields.bed_services,case_texts:[],criteria:[],expected_nodes:fields.expected_nodes,command_catalog:catalog,...rest} as Record<string,any>,objects:{...baseObjects}};
  const docs:{contract?:unknown;profile?:unknown;manifest?:unknown}={};
  if(Object.hasOwn(extra,'contract'))docs.contract=cDoc;
  if(Object.hasOwn(extra,'profile'))docs.profile=pDoc;
  if(Object.hasOwn(extra,'manifest'))docs.manifest=mDoc;
  return Object.keys(docs).length?withSubjectDocs(base,docs):base;
 };
 return {contractDoc,profileDoc,inventory,catalog,contract:contract.contract,profile:profile.profile,fields,subject,manifest_sha256};
}
export function positiveBlocks():Record<string,PlanSlots>{
 const observe={kind:'OBSERVE_ASSERT',id:'observe',call:call(),assertions:[assertion()]},capture={kind:'CAPTURE',id:'baseline',call:call(),register:'baseline'},second={kind:'CAPTURE',id:'second',call:call(),register:'second'};
 const configuration=plan([{kind:'CONFIG',id:'configure',call:call('demo set 5')},observe,{kind:'CONFIG',id:'cleanup',call:call('no demo set'),cleanup:true}]);configuration.block_context!.causal_links=[{from:'configure',to:'observe',quote:quote()}];
 const restore=plan([capture,{kind:'CONFIG',id:'configure',call:call('no demo set')},observe,{kind:'RESTORE_FROM',id:'restore',for:'configure',register:'baseline',call:{object:'ORBIT_0',method:'restore_checked',args:['{}'],keywords:{}}}]);restore.block_context!.causal_links=[{from:'configure',to:'observe',quote:quote()}];
 return {CONFIG:configuration,OBSERVE_ASSERT:plan([observe]),OBSERVE_ONLY:plan([{kind:'OBSERVE_ONLY',id:'warmup',call:call()},observe]),CAPTURE:plan([capture,observe]),CAPTURE_COMPARE:plan([capture,second,{kind:'CAPTURE_COMPARE',id:'comparison',left:'baseline',right:'second',output:'second',relation:'same',quote:quote(),expectation:EXPECTED_REF}]),EXPECT_FROM:plan([capture,{kind:'EXPECT_FROM',id:'observe',call:call(),expected_from:'baseline',output:'observe',op:'found',quote:quote(),expectation:EXPECTED_REF}]),SLEEP:plan([{kind:'SLEEP',id:'wait',call:{object:'clock',method:'pause',args:['1'],keywords:{}}},observe]),STEP:plan([{kind:'STEP',id:'generic',call:{object:'clock',method:'pause',args:['1'],keywords:{}}},observe]),RESTORE_FROM:restore};
}

/** change edits the declaration before it is signed. */
export function cellFixture(change:(document:Record<string,any>)=>void=()=>{}){
 const f=fixture(),doc=structuredClone(f.contractDoc) as Record<string,any>&{runtime:{minimum_version:string;[name:string]:any}},originalDevice=f.profile.seats[0].object,device='device0';
 for(const object of doc.objects)if(object.e===originalDevice)object.e=device;
 for(const entry of doc.entries)if(entry.e===originalDevice)entry.e=device;
 for(const field of ['output_methods','restore_methods'])for(const row of doc.runtime.block_model[field])if(row.object===originalDevice)row.object=device;
 const inventory=structuredClone(f.inventory);for(const bed of inventory.beds)for(const row of bed.devices)if(row.product)row.product='synthetic';
 doc.types.cell_count={declaration:{name:'synthetic-cell-count',catalog_type:'int',declaration:source+'/types/cell_count',grammar:'synthetic-types@1'},minimum:0};
 for(const name of ['cell_source','cell_selection'])doc.roles[name]={source:source+'/roles/'+name};
 doc.effects.cell_selection={source:source+'/effects/cell_selection',roles:['cell_source','cell_selection'],budget:256,allowed_literals:[],command_roles:[]};
 const parameters=[{name:'output',kind:'positional_only',required:true,default:null},{name:'conditions',kind:'var_positional',required:false,default:null},...['separator','columns','column','format','header','row'].map(name=>({name,kind:'keyword_only',required:['separator','columns','column'].includes(name),default:null}))];
 const authority=Object.fromEntries(parameters.map(parameter=>[parameter.name,{type:['columns','column','header','row'].includes(parameter.name)?'cell_count':'text',role:parameter.name==='output'?'cell_source':'cell_selection'}]));
 doc.entries.push({...entry(device,'table_cell',parameters),dispatch:'direct_method_call',typed_authority:{source:source+'/methods/table_cell',parameters:authority,effects:['cell_selection']}});
 doc.runtime.block_model.cell_inputs=true;doc.runtime.block_model.cell_methods=[{object:device,method:'table_cell'}];doc.runtime.block_model.output_methods.push({object:device,method:'table_cell',output:'cell_text'});
 change(doc);
 const contractDoc=signTypedRuntime(doc),profileDoc=structuredClone(f.profileDoc);for(const call of profileDoc.allowed)if(call.object===originalDevice)call.object=device;profileDoc.seats[0].object=device;profileDoc.workbook.template=(profileDocument(contractDoc) as Record<string,any>).workbook.template;profileDoc.allowed.push({object:device,method:'table_cell',reviewed:true,parameters:Object.fromEntries(Object.entries(authority).map(([name,value])=>[name,value.role]))});
 const contract=parseRuntimeContract(contractDoc),beds=parseManifest(inventory);if(!contract.ok||!beds.ok)throw new Error('synthetic cell runtime invalid');const profile=parseProfile(profileDoc,contract.contract,beds.beds);if(!profile.ok)throw new Error(JSON.stringify(profile.problems));
 const manifest_sha256=createHash('sha256').update(JSON.stringify(inventory)).digest('hex');
 const fields={...f.fields,manifest_sha256,title:'合成取格用例',path:['合成文档','合成分组','合成取格用例']};
 const subject=(data:unknown,extra={})=>f.subject(data,{contract:contractDoc,profile:profileDoc,manifest:inventory,manifest_sha256,...extra});
 return {...f,inventory,manifest_sha256,contractDoc,profileDoc,contract:contract.contract,profile:profile.profile,fields,subject};
}
export function cellPlan():PlanSlots{
 const invoke=(line='demo show')=>({...call(line),object:'device0'});
 const data=plan([{kind:'CAPTURE',id:'source',call:invoke(),register:'source_text'},{kind:'SELECT_CELL',id:'cell',call:{object:'device0',method:'table_cell',args:[],keywords:{}},from:'source_text',register:'selected',table:{format:'delimited',separator:'|',columns:3,header:false},column:3,select:{where:[{column:1,value:'node-a'},{column:2,value:'ready'}]}},{kind:'CONFIG',id:'configure',call:invoke('demo set {}'),input_register:'selected'},{kind:'OBSERVE_ASSERT',id:'observe',call:invoke(),assertions:[assertion()]},{kind:'CONFIG',id:'cleanup',call:invoke('no demo set'),cleanup:true}]);
 data.block_context!.causal_links=[{from:'configure',to:'observe',quote:quote()}];return data;
}
