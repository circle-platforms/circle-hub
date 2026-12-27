import {commandTokens} from './grammar.ts';
const isRecord = (value: unknown): value is { [key: string]: unknown } => typeof value === 'object' && value !== null && !Array.isArray(value);
export interface Confirmation {command_prefix:string;prompt:string;answer:string}
export interface PolicyCommand {prefix:string;with_parameter?:number}
export interface PersistenceChannel {id:string;commands:PolicyCommand[];source:string}
export interface CommandLexerPolicy {
 quote_chars:Array<'"'|"'">;
 backslash_escape:boolean;
 quoted_native_types?:string[];
 argtracking_native_types?:string[];
 unquoted_native_patterns?:Record<string,{global:string;segment?:string}>;
 untracked_unquoted_forbid_patterns?:Record<string,string[]>;
}
export interface CommandPolicy {schema:'command-policy@1';read_only:string[];inverse_rules:Array<{source_prefix:string;inverse_prefix:string;leading_parameters?:number}>;inverse_alternatives?:Array<[string,string]>;confirmations?:Confirmation[];persistence_channels?:PersistenceChannel[];configuration_access?:string[];no_undo?:Array<{command_prefix:string;source:string}>;global_only_prefixes?:string[];global_only_sections?:string[][];session_transition_prefixes?:string[];lexer?:CommandLexerPolicy}
export function pathSegments(path:unknown):string[]|null {
 if(typeof path!=='string'||!path.startsWith('/'))return null;
 const parts=path.slice(1).split('/');if(parts[0]!=='commands'||parts.some(part=>!part||part==='.'||part==='..'||/[\u0000-\u0020]/.test(part)))return null;
 try{parts.forEach(part=>decodeURIComponent(part));}catch{return null;}return parts;
}
export function within(path:string,prefix:string):boolean {const a=pathSegments(path),b=pathSegments(prefix);return !!a&&!!b&&a.length>=b.length&&b.every((part,index)=>a[index]===part);}
/** The access level the locked catalog declares for one signature (its access.name), read across every catalog signature published
 * under that reference (a union argument type publishes several); null when none states one or they disagree. */
export function signatureAccess(signatures:readonly unknown[],reference:string):string|null {
 const names=new Set(signatures.filter(isRecord).filter(signature=>signature.reference===reference).map(signature=>isRecord(signature.access)&&typeof signature.access.name==='string'?signature.access.name:null));
 if(names.size!==1)return null;
 const [name]=[...names];return name;
}
/** What the product says of a command that leaves nothing to undo, or null. Only a declared one: nothing is inferred from its words. */
export function noUndoOf(policy:Pick<CommandPolicy,'no_undo'>|null|undefined,path:string):string|null {
 return policy?.no_undo?.find(row=>within(path,row.command_prefix))?.source??null;
}
/** Whether a command writes configuration and so owes a declared inverse or a runner cleanup. A command under a read_only prefix never
 * does. Where the product declares configuration_access, a command whose signature declares another access level does not either: it
 * acts on the device without leaving configuration behind. A level the catalog does not state counts as writing. */
export function writesConfiguration(policy:CommandPolicy,path:string,access:string|null):boolean {
 if(policy.read_only.some(prefix=>within(path,prefix))||noUndoOf(policy,path)!==null)return false;
 if(!policy.configuration_access||access===null)return true;
 return policy.configuration_access.includes(access);
}
/** The commands that the contract of an executor never lets through, by their path, the path above them or a word of it. */
export interface DestructivePaths {exact:readonly string[];prefixes:readonly string[];segments:readonly string[]}
export const DESTRUCTIVE='the contract declares the command destructive: it is not sent, and a plan with it is refused';
/** Why a plan gives no undo for a command, whatever its arguments are, and in words. */
export interface OwesNoUndo {kind:'never_sent'|'read_only'|'nothing_to_undo'|'not_configuration';says:string;prefix?:string;levels?:string[]}
/**
 * The one answer of the look-up and of the brief of a case, from what the check of a plan goes by as well (writesConfiguration, and the paths of the contract): up to case-compile 3.47.0 the brief knew neither the commands that are never sent
 * nor those that leave nothing to undo, and asked for an undo that the look-up said was not needed. signatures: those of the command in the locked tree.
 */
export function owesNoUndo(policy:Pick<CommandPolicy,'read_only'|'no_undo'|'configuration_access'>|null,path:string,signatures:readonly unknown[],destructive?:DestructivePaths):OwesNoUndo|null {
 if(destructive&&(destructive.exact.includes(path)||destructive.prefixes.some(prefix=>within(path,prefix))||path.split('/').some(word=>destructive.segments.includes(word)||destructive.segments.includes(decodeURIComponent(word)))))return {kind:'never_sent',says:DESTRUCTIVE};
 if(!policy)return null;
 const prefix=policy.read_only.find(one=>within(path,one));if(prefix!==undefined)return {kind:'read_only',says:`read-only under ${prefix}`,prefix};
 const without=noUndoOf(policy,path);if(without!==null)return {kind:'nothing_to_undo',says:`the product declares that it leaves nothing to undo: ${without}`};
 if(!policy.configuration_access)return null;
 const levels=new Set<string>();
 for(const signature of signatures.filter(isRecord)){const access=typeof signature.reference==='string'?signatureAccess(signatures,signature.reference):null;if(access===null||policy.configuration_access.includes(access))return null;levels.add(access);}
 return levels.size?{kind:'not_configuration',says:`access level ${[...levels].join(', ')} is outside the declared configuration levels`,levels:[...levels]}:null;
}
const counted=(signatures:readonly unknown[])=>signatures.filter(isRecord).map(signature=>Array.isArray(signature.params)?signature.params:[]);
/** Whether some line of a command can say all that the other side of its declared pair takes: "link off <host>" cannot for "link on <host> <port>", and then no undo follows from it. Of a side without signatures it is not known that it cannot. */
export const fillsPair=(own:readonly unknown[],other:readonly unknown[]):boolean=>{
 const least=counted(other).map(params=>params.filter(param=>!isRecord(param)||param.optional!==true).length);
 return !own.length||!least.length||Math.max(...counted(own).map(params=>params.length))>=Math.min(...least);
};
const wordsOf=(prefix:string)=>pathSegments(prefix)!.slice(1).map(decodeURIComponent);
export function inverseLine(policy:CommandPolicy,line:string):string|null {
 const tokens=commandTokens(line,policy.lexer);if(!tokens)return null;
 const fits=policy.inverse_rules.filter(rule=>wordsOf(rule.source_prefix).every((word,index)=>tokens[index]?.value===word&&!tokens[index].quoted)).sort((a,b)=>wordsOf(b.source_prefix).length-wordsOf(a.source_prefix).length);
 const rule=fits[0];if(!rule||fits[1]?.source_prefix===rule.source_prefix)return null;
 return [...wordsOf(rule.inverse_prefix),...tokens.slice(wordsOf(rule.source_prefix).length).map(token=>token.raw)].join(' ');
}
export function alternativeLines(policy:CommandPolicy|null,lines:readonly string[]):string[] {
 const partners=new Map<string,string>();
 for(const [first,second]of policy?.inverse_alternatives??[]){partners.set(first,second);partners.set(second,first);}
 if(!partners.size||lines.length>128)return [];
 const walked=lines.flatMap(line=>{const tokens=commandTokens(line,policy?.lexer);return tokens?[tokens.map(token=>token.quoted?null:token.value)]:[];});
 const asked=new Set<string>();
 for(const line of lines){
  const tokens=commandTokens(line,policy?.lexer);if(!tokens)continue;
  for(const [index,token]of tokens.entries()){
   if(token.quoted)break;
   const partner=partners.get(token.value),parsed=partner===undefined?null:commandTokens(partner);
   if(partner===undefined||parsed?.length!==1||parsed[0].quoted||parsed[0].value!==partner)continue;
   const words=[...tokens.slice(0,index).map(word=>word.value),partner];
   if(!walked.some(other=>other.length>=words.length&&words.every((word,at)=>other[at]===word)))asked.add(words.join(' '));
  }
 }
 return [...asked];
}
type InverseRule=CommandPolicy['inverse_rules'][number];
/** The rules by which the product declares a command as the undo of others, as "no X" is that of X. Of a pair that is declared both ways, the undo is the one with the longer name. */
export const undoRules=(policy:CommandPolicy):InverseRule[]=>policy.inverse_rules.filter(rule=>{
 const from=pathSegments(rule.source_prefix)!.length,to=pathSegments(rule.inverse_prefix)!.length;
 return to>1&&(to>from||!policy.inverse_rules.some(other=>other.source_prefix===rule.inverse_prefix&&other.inverse_prefix===rule.source_prefix));
});
/** The most lines that the tree is asked for one plan: its lines and their undo commands together. */
export const READ_LINES=128;
/**
 * The undo commands that the tree is asked for beside the lines of a plan. Where they do not all fit, those come first of which the plan has no form yet and which are not `last`, and the others as far as there is room: with all of them or
 * none, a plan of 60 different commands was asked for undo commands that the tree does not have. `room`: how many lines there may be.
 */
export function inverseLines(policy:CommandPolicy|null,lines:readonly string[],last:ReadonlySet<string>=new Set(),room=READ_LINES):string[] {
 if(!policy)return [];
 const alternatives=alternativeLines(policy,lines),fresh=new Map<string,boolean>();
 for(const line of lines){
  const inverse=inverseLine(policy,line);if(inverse===null||lines.includes(inverse)||alternatives.includes(inverse)||Buffer.byteLength(inverse)>8192)continue;
  fresh.set(inverse,(fresh.get(inverse)??true)&&(last.has(line)||lines.some(other=>inverse.startsWith(other+' '))));
 }
 const all=[...fresh.keys()],left=Math.max(0,room-lines.length-alternatives.length);
 return [...alternatives,...(all.length<=left?all:[...all.filter(line=>!fresh.get(line)),...all.filter(line=>fresh.get(line))].slice(0,left))];
}
const declaredCommands=(list:unknown)=>Array.isArray(list)&&list.length>=1&&list.length<=64&&list.every(row=>isRecord(row)&&Object.keys(row).every(name=>name==='prefix'||name==='with_parameter')&&!!pathSegments(row.prefix)&&(row.with_parameter===undefined||Number.isSafeInteger(row.with_parameter)&&Number(row.with_parameter)>=0&&Number(row.with_parameter)<=255));
const validRegex=(value:unknown):value is string=>{
 if(typeof value!=='string'||value.length<1)return false;
 try{new RegExp(value,'u');return true;}catch{return false;}
};
const validNativeTypeList=(value:unknown):boolean=>Array.isArray(value)&&value.every(item=>typeof item==='string'&&item.length>=1)&&new Set(value).size===value.length;
function validLexer(value:unknown):boolean {
 if(!isRecord(value)||Object.keys(value).some(key=>!['quote_chars','backslash_escape','quoted_native_types','argtracking_native_types','unquoted_native_patterns','untracked_unquoted_forbid_patterns'].includes(key)))return false;
 if(!Array.isArray(value.quote_chars)||value.quote_chars.length<1||value.quote_chars.length>2||value.quote_chars.some(q=>q!=='"'&&q!=="'")||new Set(value.quote_chars).size!==value.quote_chars.length)return false;
 if(typeof value.backslash_escape!=='boolean')return false;
 if(value.quoted_native_types!==undefined&&!validNativeTypeList(value.quoted_native_types))return false;
 if(value.argtracking_native_types!==undefined&&!validNativeTypeList(value.argtracking_native_types))return false;
 if(value.unquoted_native_patterns!==undefined){
  if(!isRecord(value.unquoted_native_patterns))return false;
  for(const [name,spec] of Object.entries(value.unquoted_native_patterns)){
   if(name.length<1||!isRecord(spec)||Object.keys(spec).some(k=>k!=='global'&&k!=='segment'))return false;
   if(!validRegex(spec.global)||(spec.segment!==undefined&&!validRegex(spec.segment)))return false;
  }
 }
 if(value.untracked_unquoted_forbid_patterns!==undefined){
  if(!isRecord(value.untracked_unquoted_forbid_patterns))return false;
  for(const [name,patterns] of Object.entries(value.untracked_unquoted_forbid_patterns)){
   if(name.length<1||!Array.isArray(patterns)||patterns.some(pat=>!validRegex(pat)))return false;
  }
 }
 return true;
}
// `credentials` and `forbidden_combinations` stay accepted keys and are not read: product packs published before the owner's answers of 2026-12-20 declare them, and the policies frozen with their knowledge roots still carry them.
export function readCommandPolicy(value:unknown):CommandPolicy|null {
 if(!isRecord(value)||value.schema!=='command-policy@1'||Object.keys(value).some(key=>!['schema','read_only','inverse_rules','inverse_alternatives','confirmations','persistence_channels','forbidden_combinations','configuration_access','credentials','global_only_prefixes','global_only_sections','session_transition_prefixes','no_undo','lexer'].includes(key))||!Array.isArray(value.read_only)||value.read_only.length>64||value.read_only.some(path=>!pathSegments(path))||!Array.isArray(value.inverse_rules)||value.inverse_rules.length>64)return null;
 for(const rule of value.inverse_rules)if(!isRecord(rule)||Object.keys(rule).some(key=>!['source_prefix','inverse_prefix','leading_parameters'].includes(key))||!pathSegments(rule.source_prefix)||!pathSegments(rule.inverse_prefix)||rule.leading_parameters!==undefined&&(!Number.isSafeInteger(rule.leading_parameters)||Number(rule.leading_parameters)<0||Number(rule.leading_parameters)>128))return null;
 if(value.inverse_alternatives!==undefined){
  if(!Array.isArray(value.inverse_alternatives)||value.inverse_alternatives.length>64)return null;
  const partners=new Map<string,string>();
  for(const pair of value.inverse_alternatives){
   if(!Array.isArray(pair)||pair.length!==2||pair.some(member=>typeof member!=='string'||!/\S/.test(member))||pair[0]===pair[1])return null;
   for(const [from,to]of [[pair[0],pair[1]],[pair[1],pair[0]]]){if(partners.has(from)&&partners.get(from)!==to)return null;partners.set(from,to);}
  }
 }
 if(value.confirmations!==undefined){
  if(!Array.isArray(value.confirmations)||value.confirmations.length>16)return null;
  const prefixes=new Set<string>();
  for(const row of value.confirmations){
   if(!isRecord(row)||Object.keys(row).some(key=>!['command_prefix','prompt','answer'].includes(key))||!pathSegments(row.command_prefix)||prefixes.has(String(row.command_prefix)))return null;
   if(typeof row.prompt!=='string'||!/^\S(?:.*\S)?$/.test(row.prompt)||row.prompt.length>64||typeof row.answer!=='string'||!/^\S+$/.test(row.answer)||row.answer.length>16)return null;
   prefixes.add(String(row.command_prefix));
  }
 }
 if(value.configuration_access!==undefined){
  const levels=value.configuration_access;
  if(!Array.isArray(levels)||levels.length<1||levels.length>16||levels.some(level=>typeof level!=='string'||!/^\S{1,64}$/.test(level))||new Set(levels).size!==levels.length)return null;
 }
 if(value.global_only_prefixes!==undefined){
  if(!Array.isArray(value.global_only_prefixes)||value.global_only_prefixes.some(path=>!pathSegments(path))||new Set(value.global_only_prefixes).size!==value.global_only_prefixes.length)return null;
 }
 if(value.global_only_sections!==undefined){
  if(!Array.isArray(value.global_only_sections))return null;
  const seen=new Set<string>();
  for(const section of value.global_only_sections){
   if(!Array.isArray(section)||section.length<1||section.some(part=>typeof part!=='string'||part.length<1))return null;
   const key=JSON.stringify(section.map(part=>part.normalize('NFC')));
   if(seen.has(key))return null;
   seen.add(key);
  }
 }
 if(value.session_transition_prefixes!==undefined){
  if(!Array.isArray(value.session_transition_prefixes)||value.session_transition_prefixes.some(path=>!pathSegments(path))||new Set(value.session_transition_prefixes).size!==value.session_transition_prefixes.length)return null;
 }
 if(value.no_undo!==undefined&&(!Array.isArray(value.no_undo)||value.no_undo.length>64||value.no_undo.some(row=>!isRecord(row)||Object.keys(row).some(key=>key!=='command_prefix'&&key!=='source')||!pathSegments(row.command_prefix)||typeof row.source!=='string'||!row.source)||new Set(value.no_undo.map(row=>row.command_prefix)).size!==value.no_undo.length))return null;
 if(value.lexer!==undefined&&!validLexer(value.lexer))return null;
 if(value.persistence_channels!==undefined){
  const rows=value.persistence_channels;
  if(!Array.isArray(rows)||rows.length>16)return null;
  const ids=new Set<string>();
  for(const row of rows){
   if(!isRecord(row)||Object.keys(row).some(name=>!['id','source','commands'].includes(name))||typeof row.id!=='string'||!/^[a-z][a-z0-9_]{0,39}$/.test(row.id)||ids.has(row.id))return null;
   if(typeof row.source!=='string'||row.source.length<1||row.source.length>400||/[\r\n]/.test(row.source)||!declaredCommands(row.commands))return null;
   ids.add(row.id);
  }
 }
 return value as unknown as CommandPolicy;
}
export interface ParsedCommand {path:string;parameters:ReadonlyArray<{position:number}>;line?:string|null}
export interface CaseProfile {
 channels:Array<{id:string;source:string;commands:string[]}>;
}
/** Whether a command belongs exclusively to the global execution scope by declared prefix or manual section-path prefix. */
export function isGlobalOnlyCommand(policy:CommandPolicy|null|undefined,path:string,sectionPaths?:readonly (readonly string[])[]):{kind:'prefix';prefix:string}|{kind:'section';section_path:string[]}|null {
 if(!policy)return null;
 for(const prefix of policy.global_only_prefixes??[])if(within(path,prefix))return {kind:'prefix',prefix};
 if(policy.global_only_sections?.length&&sectionPaths?.length){
  const normalized=sectionPaths.map(sp=>sp.map(part=>part.normalize('NFC')));
  for(const decl of policy.global_only_sections){
   if(decl.length===0)continue;
   const normDecl=decl.map(part=>part.normalize('NFC'));
   if(normalized.some(sp=>normDecl.length<=sp.length&&normDecl.every((part,index)=>sp[index]===part)))return {kind:'section',section_path:[...decl]};
  }
 }
 return null;
}
/** Whether a command switches CLI session mode or user identity by declared prefix. */
export function isSessionTransitionCommand(policy:CommandPolicy|null|undefined,path:string):string|null {
 if(!policy)return null;
 for(const prefix of policy.session_transition_prefixes??[])if(within(path,prefix))return prefix;
 return null;
}
export function commandCounts(command:ParsedCommand,declared:PolicyCommand):boolean {
 return within(command.path,declared.prefix)&&(declared.with_parameter===undefined||command.parameters.some(parameter=>parameter.position===declared.with_parameter));
}
export function caseProfile(policy:CommandPolicy|null,commands:readonly ParsedCommand[]):CaseProfile {
 const hits=(declared:readonly PolicyCommand[])=>[...new Set(commands.filter(command=>declared.some(row=>commandCounts(command,row))).map(command=>command.line??command.path))].slice(0,5);
 return {
  channels:(policy?.persistence_channels??[]).flatMap(channel=>{const lines=hits(channel.commands);return lines.length?[{id:channel.id,source:channel.source,commands:lines}]:[];}),
 };
}
export function volumeOrder<T extends {profile:CaseProfile}>(cases:readonly T[]):{ordered:T[];moved:T[]} {
 const moved=cases.filter(row=>row.profile.channels.length>0),others=cases.filter(row=>row.profile.channels.length===0);
 return {ordered:[...others,...moved],moved:others.length>0?moved:[]};
}
export function authorTexts(value:unknown):string[]{const fields=isRecord(value)?value:{},out:string[]=[];if(Array.isArray(fields.source_atoms))return fields.source_atoms.filter(isRecord).filter(a=>a.kind!=='intent'&&typeof a.content==='string').map(a=>String(a.content));if(typeof fields.title==='string')out.push(fields.title);if(Array.isArray(fields.expected))out.push(...fields.expected.filter((text):text is string=>typeof text==='string'));for(const step of Array.isArray(fields.steps)?fields.steps:[])if(isRecord(step)){if(typeof step.text==='string')out.push(step.text);if(Array.isArray(step.expected))out.push(...step.expected.filter((text):text is string=>typeof text==='string'));}return out;}
