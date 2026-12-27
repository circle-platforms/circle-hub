import {pathSegments} from './generated/skills/command-tools/command-check/command-policy.ts';
import {commandTokens,type CommandLexer} from './generated/skills/command-tools/command-check/grammar.ts';
// runtime-contract@2 declarations are policy inputs, never inferences from names or prose.
import {schema} from './schema.ts';
import TYPE from '../tables/declared-type.schema.json' with {type:'json'};
import ROLE from '../tables/declared-role.schema.json' with {type:'json'};
import ADDRESS from '../tables/typed-address.schema.json' with {type:'json'};
import IDENTITY from '../tables/command-identity.schema.json' with {type:'json'};
import type {CommandIdentity,DeclaredParameterType} from '../../../../contracts/generated/shared-interfaces.ts';
import {isRecord} from './text.ts';
import {addressKey} from './manifest.ts';
import {listed,listedEnglish,refusalEnglish,refusalText,shownEnglish,shownValue} from './refusal-form.ts';
import type {Refusal} from './generated/skills/command-tools/command-check/grammar.ts';
const Type=schema(TYPE),Role=schema(ROLE),Address=schema(ADDRESS),Identity=schema(IDENTITY);
export interface ValueType {declaration:DeclaredParameterType;address_kind?:string;values?:string[];literal?:string;minimum?:number;maximum?:number;minLength?:number;maxLength?:number;pattern?:string}
export interface RoleDeclaration {source:string;bed_member?:boolean}
export interface HostProgram {program:string;addressPrefix?:string}
export interface Effect {id:string;source:string;roles:string[];budget:number;commands?:CommandIdentity[];command_scope?:string[];allowed_literals:string[];allowed_programs?:HostProgram[];command_roles:Array<{signature:string;position:number;role:string}>}
export interface Authority {source:string;parameters:Record<string,{type:ValueType;role:string}>;roles:Record<string,RoleDeclaration>;effects:Effect[]}
const ground=(name:string,value:unknown):value is string=>Role.safeParse({name,declaration:value}).success;
export function identityOf(value:unknown,lexer?:CommandLexer):CommandIdentity|null {
 const read=Identity.safeParse(value);if(!read.success)return null;
 const identity=read.data as CommandIdentity;
 const root=identity.signature.startsWith('src:')?identity.signature.slice(4).split('/')[0]:identity.signature.startsWith('tree:')?identity.signature.slice(5).split('/')[0]:null;
 if(root!==identity.tree_root||new Set(identity.parameters.map(p=>p.position)).size!==identity.parameters.length)return null;
 for(const p of identity.parameters){const decoded=argumentValue(p.raw,lexer);if(decoded===null)return null;const parsed=p.parsed;
  if(parsed.kind==='address'){if(String(parsed.value.value)!==decoded)return null;}
  else if(parsed.kind==='int'||parsed.kind==='number'){if(!/^-?[0-9]+$/.test(decoded)||Number(decoded)!==parsed.value)return null;}
  else if(parsed.kind==='boolean'){if(decoded!==(parsed.value?'true':'false'))return null;}
  else if(parsed.value!==decoded)return null;
 }
 return identity;
}
/** One complete argument of the declared SP/HT, quote/backslash grammar. */
function argumentValue(raw:string,lexer?:CommandLexer):string|null {
 if(!raw.length||/[\r\n\u0000]/.test(raw))return null;
 if(lexer){const tokens=commandTokens(raw,lexer);return tokens?.length===1&&tokens[0].raw===raw?tokens[0].value:null;}
 if(raw[0]!=="'"&&raw[0]!=='"')return /[ \t]/.test(raw)?null:raw;
 const quote=raw[0];let value='';for(let at=1;at<raw.length;at++){const c=raw[at];if(c===quote)return at===raw.length-1?value:null;if(c==='\\'){if(raw[at+1]!==quote&&raw[at+1]!=='\\')return null;value+=raw[++at];}else value+=c;}return null;
}
function canonical(value:unknown):unknown {if(Array.isArray(value))return value.map(canonical);if(isRecord(value))return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])]));return value;}
export function identityKey(i:CommandIdentity):string{return JSON.stringify([i.tree_root,i.path,i.signature,[...i.parameters].sort((a,b)=>a.position-b.position).map(p=>[p.position,p.name,[p.type.name,p.type.grammar,p.type.declaration],canonical(p.parsed)])]);}
export function commandLine(i:CommandIdentity):string|null {try{return [...i.path.split('/').slice(2).map(decodeURIComponent),...[...i.parameters].sort((a,b)=>a.position-b.position).map(p=>p.raw)].join(' ');}catch{return null;}}
export function readAuthority(contract:Record<string,unknown>,entry:Record<string,unknown>,names:string[],unsupplied:readonly string[]=[]):Authority|null {
 if(contract.schema!=='runtime-contract@2'||!isRecord(contract.types)||!isRecord(contract.roles)||!isRecord(contract.effects)||!isRecord(entry.typed_authority))return null;
 const roles:Record<string,RoleDeclaration>={};for(const [id,row]of Object.entries(contract.roles)){if(!isRecord(row)||!ground(id,row.source)||row.bed_member!==undefined&&typeof row.bed_member!=='boolean')return null;roles[id]={source:row.source,...(typeof row.bed_member==='boolean'?{bed_member:row.bed_member}:{})};}
 const types:Record<string,ValueType>={};for(const [id,row]of Object.entries(contract.types)){if(!isRecord(row)||!Type.safeParse(row.declaration).success)return null;const d=row.declaration as DeclaredParameterType;if(!d.catalog_type)return null;
  if(row.values!==undefined&&(!Array.isArray(row.values)||row.values.some(v=>typeof v!=='string')||new Set(row.values).size!==row.values.length))return null;
  for(const key of ['minimum','maximum','minLength','maxLength'])if(row[key]!==undefined&&(!Number.isSafeInteger(row[key])||(key==='minLength'||key==='maxLength')&&Number(row[key])<0))return null;
  if(row.address_kind!==undefined){const arms=(ADDRESS as unknown as {anyOf:Array<{properties:{kind:{const:string}}}>}).anyOf;const kinds=arms.map(arm=>arm.properties.kind.const);if(typeof row.address_kind!=='string'||!kinds.includes(row.address_kind))return null;const type=row.address_kind==='ipv4_prefix'||row.address_kind==='ipv6_prefix'?'int':row.address_kind;if(d.catalog_type!==type)return null;}
  if(d.catalog_type==='enum'&&(!Array.isArray(row.values)||!row.values.length))return null;
  if(d.catalog_type==='keyword'&&typeof row.literal!=='string')return null;
  if(typeof row.minimum==='number'&&typeof row.maximum==='number'&&row.minimum>row.maximum||typeof row.minLength==='number'&&typeof row.maxLength==='number'&&row.minLength>row.maxLength)return null;
  if(row.literal!==undefined&&typeof row.literal!=='string')return null;
  // A declared text shape: one anchored expression over the whole value, for names the runner splices into device lines.
  if(row.pattern!==undefined){if(typeof row.pattern!=='string'||!row.pattern.startsWith('^')||!row.pattern.endsWith('$')||row.pattern.length>200||d.catalog_type!=='string')return null;try{new RegExp(row.pattern,'u');}catch{return null;}}
  types[id]={...row,declaration:d} as unknown as ValueType;
 }
 const effects:Record<string,Effect>={};for(const [id,row]of Object.entries(contract.effects)){if(!isRecord(row)||!ground(id,row.source)||!Array.isArray(row.roles)||row.roles.some(r=>typeof r!=='string'||!roles[r])||!Number.isSafeInteger(row.budget)||Number(row.budget)<0)return null;
  if(row.commands!==undefined&&!Array.isArray(row.commands))return null;
  const commands=Array.isArray(row.commands)?row.commands.map(item=>identityOf(item)):undefined;if(commands?.some(i=>i===null))return null;
  const command_scope=row.command_scope;if(command_scope!==undefined&&(!Array.isArray(command_scope)||command_scope.some(path=>!pathSegments(path))||new Set(command_scope).size!==command_scope.length))return null;
  const allowed_literals=row.allowed_literals??[];if(!Array.isArray(allowed_literals)||allowed_literals.some(v=>typeof v!=='string'))return null;
  const allowed_programs=row.allowed_programs;if(allowed_programs!==undefined&&(!Array.isArray(allowed_programs)||allowed_programs.some(v=>!isRecord(v)||Object.keys(v).some(key=>key!=='program'&&key!=='address_prefix')||typeof v.program!=='string'||!/^[a-z][a-z0-9._-]*$/.test(v.program)||v.address_prefix!==undefined&&(typeof v.address_prefix!=='string'||!v.address_prefix.length))))return null;
  const effectRoles=row.roles;
  const bindings=row.command_roles??[];if(!Array.isArray(bindings)||bindings.some(v=>!isRecord(v)||!ground(id,v.signature)||!Number.isSafeInteger(v.position)||Number(v.position)<0||typeof v.role!=='string'||!effectRoles.includes(v.role)))return null;
  effects[id]={id,source:row.source,roles:effectRoles as string[],budget:Number(row.budget),...(commands!==undefined?{commands:commands as CommandIdentity[]}:{}),...(command_scope!==undefined?{command_scope:command_scope as string[]}:{}),allowed_literals:allowed_literals as string[],...(allowed_programs!==undefined?{allowed_programs:(allowed_programs as Array<{program:string;address_prefix?:string}>).map(v=>({program:v.program,...(v.address_prefix!==undefined?{addressPrefix:v.address_prefix}:{})}))}:{}),command_roles:bindings as Effect['command_roles']};
 }
 const raw=entry.typed_authority;if(!ground(String(entry.f),raw.source)||!isRecord(raw.parameters)||!Array.isArray(raw.effects)||!raw.effects.length||raw.effects.some(id=>typeof id!=='string'||!effects[id]))return null;
 const source=raw.source,parameterMap=raw.parameters;
 const selected=(raw.effects as string[]).map(id=>effects[id]);const parameters:Authority['parameters']={};
 const exempt=new Set(unsupplied),counted=names.filter(name=>!exempt.has(name)),declared=Object.keys(parameterMap);
 if(declared.filter(name=>!exempt.has(name)).length!==counted.length||counted.some(name=>!Object.hasOwn(parameterMap,name))||declared.some(name=>!names.includes(name)))return null;
 for(const name of declared){const p=parameterMap[name];if(!isRecord(p)||typeof p.type!=='string'||!types[p.type]||typeof p.role!=='string'||!roles[p.role]||!selected.some(e=>e.roles.includes(p.role as string)))return null;parameters[name]={type:types[p.type],role:p.role};}
 return {source,parameters,roles,effects:selected};
}
const span=(least:number|undefined,most:number|undefined):Refusal|undefined=>least===undefined?most===undefined?undefined:{message:`不大于 ${most}`,english:`at most ${most}`}:most===undefined?{message:`不小于 ${least}`,english:`at least ${least}`}:{message:`${least} 到 ${most}`,english:`${least} to ${most}`};
/** What the contract declares that a type takes, whole, since it is there to be written; undefined where it declares no more than the kind, which each refusal names. */
function takes(type:ValueType):Refusal|undefined {
 const t=type.address_kind??type.declaration.catalog_type;
 if(t==='ipv4_prefix'||t==='ipv6_prefix')return span(0,t==='ipv4_prefix'?32:128);
 if(t==='port')return span(type.minimum??0,type.maximum??65535);
 if(t==='int')return span(type.minimum,type.maximum);
 if(t==='enum'||t==='keyword'){const values=(t==='enum'?type.values??[]:[type.literal]).map(value=>JSON.stringify(value));return {message:listed(values),english:listedEnglish(values)};}
 const long=span(type.minLength,type.maxLength);
 return long||type.pattern!==undefined?{message:(long?`${long.message} 个字符`:'文字')+(type.pattern!==undefined?`，整段符合 ${type.pattern}`:''),english:(long?`${long.english} characters`:'characters')+(type.pattern!==undefined?` that match ${type.pattern}`:'')}:undefined;
}
/** Null for a value that fits. The refusal has the value: one of a masked credential is refused before it comes here (typedAuthorityGaps). */
export function valueProblem(type:ValueType,value:unknown):Refusal|null {
 const refuse=(message:string,english:string):Refusal=>{const allowed=takes(type);return {message:refusalText({what:message,seen:shownValue(value),allowed:allowed&&[allowed.message]}),english:refusalEnglish({what:english,seen:shownEnglish(value),allowed:allowed&&[allowed.english]})};};
 const t=type.declaration.catalog_type;if(!t)return {message:'类型未声明',english:'the type of this parameter is not declared'};
 if(type.address_kind!==undefined){let native:unknown=value;if(type.address_kind==='ipv4_prefix'||type.address_kind==='ipv6_prefix'){if(typeof value==='string'&&!/^[0-9]+$/.test(value))return refuse('前缀不是完整十进制字段','the prefix length is not a complete decimal number');native=Number(value);}if(!Address.safeParse({kind:type.address_kind,value:native}).success)return refuse(`不符合已声明地址类型 ${type.address_kind}`,`the value is not an address of the declared type ${type.address_kind}`);if(type.address_kind==='mask'){const bits=String(value).split('.').map(v=>Number(v).toString(2).padStart(8,'0')).join('');if(!/^1*0*$/.test(bits))return refuse('掩码不连续','the mask is not contiguous');}return null;}
 if(t==='int'||t==='port'){const text=String(value);if(!/^-?[0-9]+$/.test(text)||!Number.isSafeInteger(Number(text)))return refuse('不是声明的十进制安全整数','the value is not a decimal integer in the safe range, as the declared type asks');const n=Number(text);if(t==='port'&&(n<0||n>65535)||type.minimum!==undefined&&n<type.minimum||type.maximum!==undefined&&n>type.maximum)return refuse('整数超出声明范围','the integer is outside the declared range');return null;}
 if(typeof value!=='string')return refuse('声明的文字参数不是字符串','the parameter is declared as text, and the value is not a string');
 if(t==='ipv4'||t==='ipv6'||t==='mask')return valueProblem({...type,address_kind:t},value);
 if(t==='enum')return type.values?.includes(value)?null:refuse('不在已声明枚举中','the value is not one of the declared values');
 if(t==='keyword')return type.literal===value?null:refuse('不等于声明字面量','the value is not the declared literal');
 const length=[...value].length;if(type.minLength!==undefined&&length<type.minLength||type.maxLength!==undefined&&length>type.maxLength)return refuse(`文字有 ${length} 个字符，超出声明范围`,`the text has ${length} character(s), which is outside the declared range`);
 if(type.pattern!==undefined&&!new RegExp(type.pattern,'u').test(value))return refuse('不符合声明的文字形状','the text does not have the declared form');
 if(t==='hostname'||t==='ip_or_hostname'){const host=value.endsWith('.')?value.slice(0,-1):value;const valid=host.length>0&&host.length<=253&&host.split('.').every(part=>/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(part));if(addressKey(value)!==null)return t==='ip_or_hostname'?null:refuse('声明的类型是 hostname，值是 IP 地址','the parameter is declared as a hostname, and the value is an IP address');return valid?null:refuse('不符合声明的 DNS 标签语法','the value does not have the declared syntax of DNS labels');}
 return t==='string'?null:{message:'未实现该声明类型的完整检查',english:'there is no complete check for values of the declared type'};
}
