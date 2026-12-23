import {isRecord} from './text.ts';
import {fieldHomes,unknownFieldNote} from './field-homes.ts';
import {PLAN_DATA,listedEnglish,shownEnglish,refusalEnglish} from './refusal-form.ts';

/** The structure rule of the Hub core, run on the machine of the writer, for a plan as it is sent and for a draft (draft-shape.ts): only the self-check of a plan calls it, so its messages are for a model. */
export interface SlotRecordProblem { pointer: string; message: string }
interface Collected extends SlotRecordProblem { unknown?: { keys: string[]; allowed: string[] } }
type Node=Record<string,unknown>;

const KNOWN=new Set(['$schema','title','description','type','properties','required','additionalProperties','anyOf','const','enum','items','minItems','maxItems','minLength','maxLength','minimum','maximum','pattern']);
const shown=(value:unknown):string=>JSON.stringify(value)??String(value);
const received=(value:unknown):string=>value===undefined?'nothing':value===null?'null':Array.isArray(value)?'an array':typeof value==='object'?'an object':`a ${typeof value}`;
const PLURAL:Readonly<Record<string,string>>={string:'strings',number:'numbers',integer:'whole numbers',boolean:'booleans'};
export function renderShape(node:unknown):string{
 if(!isRecord(node))return 'any value';
 if(Array.isArray(node.enum))return node.enum.map(shown).join(' | ');
 if(Object.hasOwn(node,'const'))return shown(node.const);
 if(Array.isArray(node.anyOf))return node.anyOf.map(branch=>isRecord(branch)&&branch.type==='object'&&Array.isArray(branch.required)?`an object with ${branch.required.join(', ')}`:renderShape(branch)).join(' | ');
 if(node.type==='string'||node.type==='boolean')return `a ${node.type}`;
 if(node.type==='number'||node.type==='integer')return `${node.type==='integer'?'a whole number':'a number'}${typeof node.minimum==='number'?` from ${node.minimum}`:''}${typeof node.maximum==='number'&&node.maximum!==Number.MAX_SAFE_INTEGER?` up to ${node.maximum}`:''}`;
 if(node.type==='array')return isRecord(node.items)&&leaf(node.items)?`an array of ${node.items.enum===undefined&&PLURAL[String(node.items.type)]||renderShape(node.items)}`:'an array';
 if(node.type==='object')return 'an object';
 return 'any value';
}
const count=(n:number,what:string):string=>`${n} ${what}${n===1?'':'s'}`;
const leaf=(node:Node):boolean=>!isRecord(node.properties)&&node.type!=='object'&&node.type!=='array';

const ANNOTATION=new Set(['$schema','title','description']);
function alternatives(branches:Node[],value:unknown,at:string,out:Collected[],wrong:(expected:string)=>void):void{
 if(branches.every(leaf)){if(!branches.some(branch=>{const probe:Collected[]=[];walk(branch,value,at,probe);return probe.length===0;}))wrong(renderShape({anyOf:branches}));return;}
 const discriminated=isRecord(value)?branches.find(branch=>isRecord(branch.properties)&&isRecord(branch.properties.kind)&&Object.hasOwn(branch.properties.kind,'const')&&branch.properties.kind.const===value.kind):undefined;
 if(discriminated){walk(discriminated,value,at,out);return;}
 if(isRecord(value)&&value.kind!==undefined){
  const kinds=branches.flatMap(branch=>isRecord(branch.properties)&&isRecord(branch.properties.kind)&&Object.hasOwn(branch.properties.kind,'const')?[shown(branch.properties.kind.const)]:[]);
  if(kinds.length){out.push({pointer:`${at}/kind`,message:`expected ${kinds.join(' | ')}, got ${shown(value.kind)}`});return;}
 }
 let best:Collected[]|null=null;
 for(const branch of branches){const probe:Collected[]=[];walk(branch,value,at,probe);if(probe.length===0)return;if(best===null||probe.length<best.length)best=probe;}
 out.push(...(best??[{pointer:at,message:`none of the allowed forms fits, got ${received(value)}`}]));
}

const HUB_DECIDES='what cannot be checked here is decided by the answer of the Hub';
function walk(node:unknown,value:unknown,at:string,out:Collected[]):void{
 if(!isRecord(node))return;
 for(const key of Object.keys(node))if(!KNOWN.has(key)){out.push({pointer:at,message:`the schema of this place has the keyword ${key}, which this check cannot read. Download the whole run.json of this run again; ${HUB_DECIDES}`});return;}
 const wrong=(expected:string):void=>{out.push({pointer:at,message:`expected ${expected}, got ${received(value)}`});};
 // Of a value that is none of the allowed ones its type says nothing: the value itself is named beside them.
 const other=(allowed:string):void=>{if(value===null||typeof value==='object')wrong(allowed);else out.push({pointer:at,message:`expected ${allowed}, got ${shownEnglish(value)}`});};
 if(Array.isArray(node.anyOf)){
  alternatives(node.anyOf.filter(isRecord),value,at,out,other);
  const {anyOf:_alternatives,...rest}=node;
  if(Object.keys(rest).some(key=>!ANNOTATION.has(key)))walk(rest,value,at,out);
  return;
 }
 if(Object.hasOwn(node,'const')){if(value!==node.const)other(shown(node.const));return;}
 if(Array.isArray(node.enum)){if(!node.enum.includes(value))other(renderShape(node));return;}
 const type=node.type??(isRecord(node.properties)||Array.isArray(node.required)?'object':node.items!==undefined||node.minItems!==undefined||node.maxItems!==undefined?'array':node.minLength!==undefined||node.maxLength!==undefined||node.pattern!==undefined?'string':node.minimum!==undefined||node.maximum!==undefined?'number':undefined);
 if(type==='object'){
  if(!isRecord(value)){wrong('an object');return;}
  const properties=isRecord(node.properties)?node.properties:{};
  for(const key of Array.isArray(node.required)?node.required:[])if(typeof key==='string'&&!Object.hasOwn(value,key))out.push({pointer:`${at}/${key}`,message:`missing; expected ${renderShape(properties[key])}`});
  const unknown=Object.keys(value).filter(key=>!Object.hasOwn(properties,key));
  if(unknown.length&&node.additionalProperties===false)out.push({pointer:unknown.length===1?`${at}/${unknown[0]}`:at,message:`unknown field ${unknown.join(', ')}`,unknown:{keys:unknown,allowed:Object.keys(properties)}});
  else if(unknown.length&&isRecord(node.additionalProperties))for(const key of unknown)walk(node.additionalProperties,value[key],`${at}/${key}`,out);
  for(const [key,child] of Object.entries(properties))if(Object.hasOwn(value,key))walk(child,value[key],`${at}/${key}`,out);
  return;
 }
 if(type==='array'){
  if(!Array.isArray(value)){wrong(renderShape(node));return;}
  if(typeof node.minItems==='number'&&value.length<node.minItems)out.push({pointer:at,message:`expected at least ${count(node.minItems,'item')}, got ${value.length}`});
  if(typeof node.maxItems==='number'&&value.length>node.maxItems)out.push({pointer:at,message:`expected at most ${count(node.maxItems,'item')}, got ${value.length}`});
  if(isRecord(node.items))for(const [index,child] of value.entries())walk(node.items,child,`${at}/${index}`,out);
  return;
 }
 if(type==='string'){
  if(typeof value!=='string'){wrong('a string');return;}
  const length=[...value].length;
  if(typeof node.minLength==='number'&&length<node.minLength)out.push({pointer:at,message:`expected a string of at least ${count(node.minLength,'character')}, got ${length}`});
  if(typeof node.maxLength==='number'&&length>node.maxLength)out.push({pointer:at,message:`expected a string of at most ${count(node.maxLength,'character')}, got ${length}`});
  if(typeof node.pattern==='string'){let ok=false;try{ok=new RegExp(node.pattern,'u').test(value);}catch{out.push({pointer:at,message:`the schema of this place has a pattern this check cannot read; ${HUB_DECIDES}`});ok=true;}if(!ok)out.push({pointer:at,message:`${shown(value.length>200?value.slice(0,200)+'…':value)} is not in the declared form${typeof node.description==='string'?`: ${node.description}`:''}`});}
  return;
 }
 if(type==='integer'||type==='number'){
  const expected=renderShape({...node,type});
  if(typeof value!=='number'||!Number.isFinite(value)){wrong(expected);return;}
  if(type==='integer'&&!Number.isInteger(value)||typeof node.minimum==='number'&&value<node.minimum||typeof node.maximum==='number'&&value>node.maximum)other(expected);
  return;
 }
 if(type==='boolean'){if(typeof value!=='boolean')wrong('true or false');return;}
 if(type==='null'){if(value!==null)wrong('null');return;}
 if(type!==undefined)out.push({pointer:at,message:`the schema of this place has the type ${shown(type)}, which this check cannot read; ${HUB_DECIDES}`});
}

export function slotRecordProblems(schema:unknown,slots:unknown):SlotRecordProblem[]{
 if(!isRecord(schema)||!isRecord(schema.properties))return [{pointer:'/slots',message:'the frozen run has no schema of its slots (run.slots.schema), so the slot record cannot be checked. Download the whole run.json of this run again and do not write a frozen input by hand'}];
 const declared=Object.keys(schema.properties),out:Collected[]=[];
 if(!isRecord(slots))return [{pointer:'/slots',message:`expected the slot record of a handled item, an object with the requirements ${listedEnglish(declared)} as its keys, or a reference in reuse; got ${received(slots)}`}];
 for(const key of Object.keys(slots))if(!declared.includes(key))out.push({pointer:`/slots/${key}`,message:`unknown slot ${key}; allowed: ${listedEnglish(declared)}`});
 for(const key of declared){
  const requirement=schema.properties[key],value=slots[key];
  if(!isRecord(requirement))continue;
  if(value===undefined){out.push({pointer:'/slots',message:`the slot of requirement ${key} is missing; an empty list [] stands for nothing to report`});continue;}
  if(!Array.isArray(value)){out.push({pointer:`/slots/${key}`,message:`expected a list of statements for requirement ${key}, got ${received(value)}`});continue;}
  const min=typeof requirement.minItems==='number'?requirement.minItems:0,max=typeof requirement.maxItems==='number'?requirement.maxItems:undefined;
  if(value.length<min)out.push({pointer:`/slots/${key}`,message:`expected at least ${count(min,'statement')} for requirement ${key}, got ${value.length}`});
  if(max!==undefined&&value.length>max)out.push({pointer:`/slots/${key}`,message:`expected at most ${count(max,'statement')} for requirement ${key}, got ${value.length}`});
  const claim=isRecord(requirement.items)?requirement.items:null;if(claim===null)continue;
  for(const [index,statement] of value.entries()){
   const at=`/slots/${key}/${index}`,properties=isRecord(claim.properties)?claim.properties:{};
   const { data:declaredData }=properties as Node;
   walk({...claim,properties,required:(Array.isArray(claim.required)?claim.required:[]).filter(name=>name!=='data')},isRecord(statement)?Object.fromEntries(Object.entries(statement).filter(([name])=>name!=='data')):statement,at,out);
   if(!isRecord(statement)||declaredData===undefined)continue;
   if(statement.data!==undefined&&!isRecord(statement.data))out.push({pointer:`${at}/data`,message:`expected an object, got ${received(statement.data)}`});
   else walk(declaredData,statement.data??{},`${at}/data`,out);
  }
 }
 return told(out,()=>fieldHomes(schema),PLAN_DATA);
}
/** An unknown field is told with the fields its place takes, and where else the schema has one of its name. */
function told(rows:readonly Collected[],homesOf:()=>ReadonlyMap<string,readonly string[]>,data:string):SlotRecordProblem[]{
 const homes=rows.some(row=>row.unknown!==undefined)?homesOf():new Map<string,readonly string[]>();
 return rows.map(({unknown,...row})=>{
  if(unknown===undefined)return row;
  const note=unknownFieldNote({homes,keys:unknown.keys,allowed:unknown.allowed,data});
  // All of them: a plan has 17 fields at its top, and the ones a cut list left out were the ones of a plan in blocks.
  return {...row,message:refusalEnglish({what:row.message,allowed:[note.allowed.join(', ')],also:note.also,next:note.next})};
 });
}

/** A schema with every part that it names by $ref set in where it is used. */
function whole(node:unknown,parts:Node):unknown{
 if(Array.isArray(node))return node.map(child=>whole(child,parts));
 if(!isRecord(node))return node;
 if(typeof node.$ref==='string')return whole(parts[node.$ref.split('/').at(-1)!],parts);
 return Object.fromEntries(Object.entries(node).filter(([key])=>key!=='$defs'&&key!=='$id').map(([key,child])=>[key,whole(child,parts)]));
}
/** What a value has against a JSON schema of its own, at pointers from its root. */
export function shapeProblems(schema:unknown):(value:unknown)=>SlotRecordProblem[]{
 const root=whole(schema,isRecord(schema)&&isRecord(schema.$defs)?schema.$defs:{});
 return value=>{const out:Collected[]=[];walk(root,value,'',out);return told(out,()=>fieldHomes(root,''),'');};
}
