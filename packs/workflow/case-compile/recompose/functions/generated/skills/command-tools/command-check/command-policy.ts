import {commandTokens} from './grammar.ts';
const isRecord = (value: unknown): value is { [key: string]: unknown } => typeof value === 'object' && value !== null && !Array.isArray(value);
export interface Confirmation {command_prefix:string;prompt:string;answer:string}
export interface PolicyCommand {prefix:string;with_parameter?:number}
export interface PersistenceChannel {id:string;commands:PolicyCommand[];source:string}
export interface ForbiddenCombination {id:string;side_a:PolicyCommand[];side_b:PolicyCommand[];source:string}
export interface Credential {command_prefix:string;parameter:number;source:string}
export interface CommandLexerPolicy {
 quote_chars:Array<'"'|"'">;
 backslash_escape:boolean;
 quoted_native_types?:string[];
 argtracking_native_types?:string[];
 unquoted_native_patterns?:Record<string,{global:string;segment?:string}>;
 untracked_unquoted_forbid_patterns?:Record<string,string[]>;
}
export interface CommandPolicy {schema:'command-policy@1';read_only:string[];inverse_rules:Array<{source_prefix:string;inverse_prefix:string;leading_parameters?:number}>;inverse_alternatives?:Array<[string,string]>;confirmations?:Confirmation[];persistence_channels?:PersistenceChannel[];forbidden_combinations?:ForbiddenCombination[];configuration_access?:string[];credentials?:Credential[];global_only_prefixes?:string[];global_only_sections?:string[][];session_transition_prefixes?:string[];lexer?:CommandLexerPolicy}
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
/** Whether a command writes configuration and so owes a declared inverse or a runner cleanup. A command under a read_only prefix never
 * does. Where the product declares configuration_access, a command whose signature declares another access level does not either: it
 * acts on the device without leaving configuration behind. A level the catalog does not state counts as writing. */
export function writesConfiguration(policy:CommandPolicy,path:string,access:string|null):boolean {
 if(policy.read_only.some(prefix=>within(path,prefix)))return false;
 if(!policy.configuration_access||access===null)return true;
 return policy.configuration_access.includes(access);
}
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
export function inverseLines(policy:CommandPolicy|null,lines:readonly string[]):string[] {
 if(!policy)return [];
 const alternatives=alternativeLines(policy,lines);
 const fresh=[...new Set(lines.flatMap(line=>{const inverse=inverseLine(policy,line);return inverse!==null&&!lines.includes(inverse)&&!alternatives.includes(inverse)&&Buffer.byteLength(inverse)<=8192?[inverse]:[];}))];
 return [...alternatives,...(lines.length+alternatives.length+fresh.length<=128?fresh:[])];
}
const declaredCommands=(list:unknown)=>Array.isArray(list)&&list.length>=1&&list.length<=64&&list.every(row=>isRecord(row)&&Object.keys(row).every(name=>name==='prefix'||name==='with_parameter')&&!!pathSegments(row.prefix)&&(row.with_parameter===undefined||Number.isSafeInteger(row.with_parameter)&&Number(row.with_parameter)>=0&&Number(row.with_parameter)<=255));
const validRegex=(value:unknown):value is string=>{
 if(typeof value!=='string'||value.length<1||value.length>256)return false;
 try{new RegExp(value,'u');return true;}catch{return false;}
};
const validNativeTypeList=(value:unknown):boolean=>Array.isArray(value)&&value.length<=32&&value.every(item=>typeof item==='string'&&item.length>=1&&item.length<=64)&&new Set(value).size===value.length;
function validLexer(value:unknown):boolean {
 if(!isRecord(value)||Object.keys(value).some(key=>!['quote_chars','backslash_escape','quoted_native_types','argtracking_native_types','unquoted_native_patterns','untracked_unquoted_forbid_patterns'].includes(key)))return false;
 if(!Array.isArray(value.quote_chars)||value.quote_chars.length<1||value.quote_chars.length>2||value.quote_chars.some(q=>q!=='"'&&q!=="'")||new Set(value.quote_chars).size!==value.quote_chars.length)return false;
 if(typeof value.backslash_escape!=='boolean')return false;
 if(value.quoted_native_types!==undefined&&!validNativeTypeList(value.quoted_native_types))return false;
 if(value.argtracking_native_types!==undefined&&!validNativeTypeList(value.argtracking_native_types))return false;
 if(value.unquoted_native_patterns!==undefined){
  if(!isRecord(value.unquoted_native_patterns))return false;
  for(const [name,spec] of Object.entries(value.unquoted_native_patterns)){
   if(name.length<1||name.length>64||!isRecord(spec)||Object.keys(spec).some(k=>k!=='global'&&k!=='segment'))return false;
   if(!validRegex(spec.global)||(spec.segment!==undefined&&!validRegex(spec.segment)))return false;
  }
 }
 if(value.untracked_unquoted_forbid_patterns!==undefined){
  if(!isRecord(value.untracked_unquoted_forbid_patterns))return false;
  for(const [name,patterns] of Object.entries(value.untracked_unquoted_forbid_patterns)){
   if(name.length<1||name.length>64||!Array.isArray(patterns)||patterns.length>16||patterns.some(pat=>!validRegex(pat)))return false;
  }
 }
 return true;
}
export function readCommandPolicy(value:unknown):CommandPolicy|null {
 if(!isRecord(value)||value.schema!=='command-policy@1'||Object.keys(value).some(key=>!['schema','read_only','inverse_rules','inverse_alternatives','confirmations','persistence_channels','forbidden_combinations','configuration_access','credentials','global_only_prefixes','global_only_sections','session_transition_prefixes','lexer'].includes(key))||!Array.isArray(value.read_only)||value.read_only.length>64||value.read_only.some(path=>!pathSegments(path))||!Array.isArray(value.inverse_rules)||value.inverse_rules.length>64)return null;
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
 if(value.credentials!==undefined){
  if(!Array.isArray(value.credentials)||value.credentials.length>128)return null;
  const seen=new Set<string>();
  for(const row of value.credentials){
   if(!isRecord(row)||Object.keys(row).some(key=>!['command_prefix','parameter','source'].includes(key))||!pathSegments(row.command_prefix)||!Number.isSafeInteger(row.parameter)||Number(row.parameter)<0||Number(row.parameter)>255)return null;
   if(typeof row.source!=='string'||row.source.length<1||row.source.length>400||/[\r\n]/.test(row.source)||seen.has(row.command_prefix+'\n'+row.parameter))return null;
   seen.add(row.command_prefix+'\n'+row.parameter);
  }
 }
 if(value.global_only_prefixes!==undefined){
  if(!Array.isArray(value.global_only_prefixes)||value.global_only_prefixes.length>64||value.global_only_prefixes.some(path=>!pathSegments(path))||new Set(value.global_only_prefixes).size!==value.global_only_prefixes.length)return null;
 }
 if(value.global_only_sections!==undefined){
  if(!Array.isArray(value.global_only_sections)||value.global_only_sections.length>32)return null;
  const seen=new Set<string>();
  for(const section of value.global_only_sections){
   if(!Array.isArray(section)||section.length<1||section.length>16||section.some(part=>typeof part!=='string'||part.length<1||part.length>64))return null;
   const key=JSON.stringify(section.map(part=>part.normalize('NFC')));
   if(seen.has(key))return null;
   seen.add(key);
  }
 }
 if(value.session_transition_prefixes!==undefined){
  if(!Array.isArray(value.session_transition_prefixes)||value.session_transition_prefixes.length>64||value.session_transition_prefixes.some(path=>!pathSegments(path))||new Set(value.session_transition_prefixes).size!==value.session_transition_prefixes.length)return null;
 }
 if(value.lexer!==undefined&&!validLexer(value.lexer))return null;
 for(const key of ['persistence_channels','forbidden_combinations']as const){
  const rows=value[key];if(rows===undefined)continue;
  if(!Array.isArray(rows)||rows.length>16)return null;
  const ids=new Set<string>();
  for(const row of rows){
   const sides=key==='persistence_channels'?['commands']:['side_a','side_b'];
   if(!isRecord(row)||Object.keys(row).some(name=>!['id','source',...sides].includes(name))||typeof row.id!=='string'||!/^[a-z][a-z0-9_]{0,39}$/.test(row.id)||ids.has(row.id))return null;
   if(typeof row.source!=='string'||row.source.length<1||row.source.length>400||/[\r\n]/.test(row.source)||sides.some(name=>!declaredCommands(row[name])))return null;
   ids.add(row.id);
  }
 }
 return value as unknown as CommandPolicy;
}
export interface ParsedCommand {path:string;parameters:ReadonlyArray<{position:number}>;line?:string|null}
export interface CaseProfile {
 channels:Array<{id:string;source:string;commands:string[]}>;
 sides:Array<{combination:string;side:'a'|'b';source:string;commands:string[]}>;
}
/** The declared credential a parsed command is written with: a parameter at a position the product declares as holding a password or
 * another secret (command_policy.credentials). Such a command is not sent to a device. Null when the command carries none. */
export function credentialIn(policy:CommandPolicy|null,command:ParsedCommand):Credential|null {
 return policy?.credentials?.find(row=>within(command.path,row.command_prefix)&&command.parameters.some(parameter=>parameter.position===row.parameter))??null;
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
  sides:(policy?.forbidden_combinations??[]).flatMap(row=>(['a','b']as const).flatMap(side=>{const lines=hits(side==='a'?row.side_a:row.side_b);return lines.length?[{combination:row.id,side,source:row.source,commands:lines}]:[];})),
 };
}
export function volumeOrder<T extends {profile:CaseProfile}>(cases:readonly T[]):{ordered:T[];moved:T[]} {
 const moved=cases.filter(row=>row.profile.channels.length>0),others=cases.filter(row=>row.profile.channels.length===0);
 return {ordered:[...others,...moved],moved:others.length>0?moved:[]};
}
export interface VolumeConflict {combination:string;source:string;side_a:string[];side_b:string[]}
export function volumeConflicts(cases:ReadonlyArray<{id:string;profile:CaseProfile}>):VolumeConflict[] {
 const found=new Map<string,VolumeConflict>();
 for(const row of cases)for(const side of row.profile.sides){
  const conflict=found.get(side.combination)??{combination:side.combination,source:side.source,side_a:[],side_b:[]};
  conflict[side.side==='a'?'side_a':'side_b'].push(row.id);found.set(side.combination,conflict);
 }
 return [...found.values()].filter(conflict=>conflict.side_a.length>0&&conflict.side_b.length>0);
}
export function authorTexts(value:unknown):string[]{const fields=isRecord(value)?value:{},out:string[]=[];if(Array.isArray(fields.source_atoms))return fields.source_atoms.filter(isRecord).filter(a=>a.kind!=='intent'&&typeof a.content==='string').map(a=>String(a.content));if(typeof fields.title==='string')out.push(fields.title);if(Array.isArray(fields.expected))out.push(...fields.expected.filter((text):text is string=>typeof text==='string'));for(const step of Array.isArray(fields.steps)?fields.steps:[])if(isRecord(step)){if(typeof step.text==='string')out.push(step.text);if(Array.isArray(step.expected))out.push(...step.expected.filter((text):text is string=>typeof text==='string'));}return out;}
