// A synthetic runner that runs Python scripts on test hosts. Its methods have names of their own: nothing in the pack may lean on the names of a real one.
import {createHash} from 'node:crypto';
import {fixture} from './blocks.ts';
import {entry} from './runtime.ts';
import {signTypedRuntime} from './typed-fixtures.ts';
import {profileDocument} from './runtime.ts';
import {parseRuntimeContract} from '../functions/runtime-contract.ts';
import {parseProfile} from '../functions/profile.ts';
import {parseManifest} from '../functions/manifest.ts';
import type {PlanScript} from '../functions/script-method.ts';

export const SCRIPT_HOSTS=['client0','server0'],SCRIPT_SHEET='SyntheticScripts',SCRIPT_HEADER=['Case','Name','Purpose','Program'];
export const COUNT:PlanScript={name:'count.py',purpose:'按次数打印',program:"import sys\nfor n in range(int(sys.argv[1])):\n    print('第 %d 行 <&> \"%s\"' % (n + 1, sys.argv[2]))\n"};
export const HELPER:PlanScript={name:'helper.py',purpose:'应答内容',program:"def reply():\n    return b'pong'\n"};
export const SERVER:PlanScript={name:'answer.py',purpose:'应答端：收到什么就回 pong',program:"import socket, sys\nimport helper\nprint('READY')\n"};

/** fixture() and the two methods; change edits the declaration before it is signed. again: whether the reading method can say which start of a script it reads. */
export function scriptFixture(change:(document:Record<string,any>)=>void=()=>{},again=true){
 const f=fixture(),doc=structuredClone(f.contractDoc) as Record<string,any>&{runtime:{minimum_version:string;[name:string]:any}},source=doc.types.text.declaration.declaration.replace(/\/types\/text$/,'');
 const parameters={launch:[['host','script_host'],['script','script_name'],['args','script_argument',"''"],['timeout','runner_option','30'],['background','runner_option','0']],printed:[['host','script_host'],['script','script_name'],['wait','runner_option','0'],...(again?[['start','runner_option','0']]:[])]};
 const effect={roles:['script_host','script_name','script_argument','runner_option'],budget:64,hosts:SCRIPT_HOSTS,sheet:SCRIPT_SHEET,headers:SCRIPT_HEADER,max_program:400,max_seconds:90};
 doc.objects.push({e:'bench',status:'enabled'},{e:'answerer',status:'enabled'});
 doc.entries.push({...structuredClone(doc.entries.find((row:any)=>row.e==='client')),e:'answerer'});doc.runtime.block_model.output_methods.push({object:'answerer',method:'shell',output:'raw_text'});
 doc.types.seconds={declaration:{name:'synthetic-seconds',catalog_type:'int',declaration:source+'/types/seconds',grammar:'synthetic-types@1'},minimum:0};
 for(const role of effect.roles)doc.roles[role]={source:source+'/roles/'+role};
 doc.effects.script={source:source+'/effects/script',roles:effect.roles,budget:64,allowed_literals:[],command_roles:[]};
 for(const [name,rows]of Object.entries(parameters)){
  const given=rows.map(([parameter,,value])=>({name:parameter!,kind:'positional_or_keyword',required:value===undefined,default:value??null})),made=entry('bench',name,given);
  doc.entries.push({...made,signature:{...made.signature,text:`(${given.map(p=>p.required?p.name:`${p.name}=${p.default}`).join(', ')})`},dispatch:'direct_method_call',script_effect:structuredClone(effect),
   typed_authority:{source:source+'/methods/'+name,parameters:Object.fromEntries(rows.map(([parameter,role])=>[parameter,{type:role==='runner_option'?'seconds':'text',role}])),effects:['script']}});
  doc.runtime.block_model.output_methods.push({object:'bench',method:name,output:'raw_text'});
 }
 doc.runtime.block_model.script_methods=Object.keys(parameters).map(method=>({object:'bench',method}));
 change(doc);
 const contractDoc=signTypedRuntime(doc),profileDoc=structuredClone(f.profileDoc);
 profileDoc.workbook.template=(profileDocument(contractDoc) as Record<string,any>).workbook.template;
 for(const [method,rows]of Object.entries(parameters))profileDoc.allowed.push({object:'bench',method,reviewed:true,parameters:Object.fromEntries(rows.map(([parameter,role])=>[parameter,role]))});
 profileDoc.hosts.push({object:'answerer',method:'shell',device:'server0'});
 profileDoc.allowed.push({...structuredClone(profileDoc.allowed.find((row:any)=>row.object==='client')),object:'answerer'});
 const contract=parseRuntimeContract(contractDoc),beds=parseManifest(f.inventory);if(!contract.ok)throw new Error(JSON.stringify(contract.problems));if(!beds.ok)throw new Error('synthetic inventory invalid');
 const profile=parseProfile(profileDoc,contract.contract,beds.beds);if(!profile.ok)throw new Error(JSON.stringify(profile.problems));
 const manifest_sha256=createHash('sha256').update(JSON.stringify(f.inventory)).digest('hex'),fields={...f.fields,manifest_sha256};
 return {...f,contractDoc,profileDoc,contract:contract.contract,profile:profile.profile,fields,subject:(data:unknown,extra:Record<string,unknown>={})=>f.subject(data,{contract:contractDoc,profile:profileDoc,...extra})};
}
