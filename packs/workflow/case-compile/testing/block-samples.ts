import {writeFileSync} from 'node:fs';
import {objectSources} from '../functions/test-support.ts';
import {fixture,positiveBlocks,cellFixture,cellPlan} from './blocks.ts';
const f=fixture();
for(const [kind,data]of Object.entries(positiveBlocks())){
 const {subject,objects}=f.subject(data);
 const sources=objectSources(objects);
 for(const negative of [false,true]){
  const value=structuredClone(subject);if(negative)value.data={...data,steps:[{object:'ORBIT_0',method:'command',args:['demo show'],keywords:{}}]};
  writeFileSync(new URL(`../samples/${negative?'negative':'positive'}/typed-block-${kind}.json`,import.meta.url),JSON.stringify({id:'block_'+kind.toLowerCase()+(negative?'_negative':'_positive'),source:'author',check:'contract_shape',note:'合成 ORBIT/COMET 块模型；不证明实际运行器已具备能力',subject:value,sources,expect:[{verdict:negative?'refute':'support',...(negative?{code:'case-compile.slots_invalid'}:{}),item:'synthetic-case',tier:'blocking'}]},null,2)+'\n');
 }
}

const selected=cellFixture(),data=cellPlan();
for(const negative of [false,true]){
 const {subject:base,objects}=selected.subject(data);const subject=structuredClone(base);if(negative)subject.data={...data,steps:[{object:'device0',method:'command',args:['demo show'],keywords:{}}]};
 writeFileSync(new URL(`../samples/${negative?'negative':'positive'}/typed-block-SELECT_CELL.json`,import.meta.url),JSON.stringify({id:'block_select_cell'+(negative?'_negative':'_positive'),source:'author',check:'contract_shape',note:'合成结构取格；不证明实际执行器已具备能力',subject,sources:objectSources(objects),expect:[{verdict:negative?'refute':'support',...(negative?{code:'case-compile.slots_invalid'}:{}),item:'synthetic-case',tier:'blocking'}]},null,2)+'\n');
}
