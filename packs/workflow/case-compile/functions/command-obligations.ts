// Definition identities count authored operations; fully parsed values still govern authorization and cleanup.
import type {Verdict} from '../../../../contracts/generated/vocabulary.ts';
import type {CommandIdentity} from '../../../../contracts/generated/shared-interfaces.ts';
import {compileGrammar,commandIdentity,commandLines,commandTokens,type CommandDefinition} from './generated/skills/command-tools/command-check/grammar.ts';
import {unreadReason} from './generated/skills/command-tools/command-check/unread-line.ts';
import {isRecord} from './text.ts';
import {addressKey} from './manifest.ts';
import {blockPointer} from './blocks.ts';
import {readCommandPolicy,within,pathSegments,inverseLine,inverseLines,READ_LINES,undoRules,signatureAccess,writesConfiguration,type CommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
import {identityOf} from './typed-contract.ts';
import {commandTemplate,isCommandTemplate,resolvedKey,resolvedLine,type ResolvedCommand} from './cell-commands.ts';
import {TEXT_PARAMETER_TYPES} from './generated/skills/command-tools/command-check/value-domain.ts';
import type {PlanSlots} from './slots.ts';
import type {ParsedCommandAt} from './plan-commands.ts';
import type {AuthorityGap} from './typed-authority.ts';
import type {RunnerCleanup} from './runtime-contract.ts';
/** A configuration command the runner's own cleanup clears (decision 112), with the rule that covers it. */
export interface RunnerCovered {pointer:string;object:string;line:string;rule:number;prefix:string;clears?:string[];source_line:number|null}
/** The first rule whose prefix starts the sent line, as the runner tests it; null when no rule covers the line. */
export function runnerRule(cleanup:RunnerCleanup|undefined,object:string,line:string):{rule:number;prefix:string;clears?:string[];source_line:number|null}|null{
 if(!cleanup||!cleanup.objects.includes(object))return null;
 for(const [rule,row]of cleanup.rules.entries()){const prefix=row.prefixes.find(p=>line.startsWith(p));if(prefix!==undefined)return {rule,prefix,...(row.clears?{clears:row.clears}:{}),source_line:row.line};}
 return null;
}
function runnerCleanupAction(cleanup:RunnerCleanup|undefined,object:string,line:string):{rule:number;prefix:string;clears?:string[];source_line:number|null}|null{
 if(!line)return null;
 const byPrefix=runnerRule(cleanup,object,line);if(byPrefix)return byPrefix;
 if(!cleanup||!cleanup.objects.includes(object))return null;
 for(const [rule,row]of cleanup.rules.entries())if(row.clears?.includes(line))return {rule,prefix:row.prefixes[0],clears:row.clears,source_line:row.line};
 return null;
}
export const definitionKey=(identity:Pick<CommandIdentity,'tree_root'|'path'|'signature'>)=>JSON.stringify([identity.tree_root,identity.path,identity.signature]);
export interface Operation {line:string;pointer:string;object:string;cleanup:boolean;input_register?:string}
/** A line the tree gives no one command: why, or null where it says no more than that the line matches none. */
export interface UnreadLine {unread:string|null}
/** A command without one undo command: why, and the first forms where the locked tree has more than one, of which whoever wrote the plan takes the right one. needs_none: the product gives none, and this plan needs none for it. */
export interface NoUndo {no_undo:string;forms:string[];needs_none?:boolean}
/** A command that the product gives no undo for, and the command of the plan that stands for it. The program knows its device, its place and its object, and does not know whether it undoes the command. Until 3.47.0 a plan with such a command was refused, whatever it had. */
export interface UndoOfPlan {pointer:string;object:string;line:string;undo:string;undo_pointer:string;/** The device on which the plan sent `line`, where the undo is sent on another one: the devices may have passed it on to each other, and whether this one has it nobody has looked. */made_on?:string}
/** `one_way`: no undo rule of the product leads to a command such as the configuring one. Of a plan with blocks a removal counts for evidence of an absence only then, as before the direction was read off the rules of the two commands. */
/** `until_on`: by device, from which step on a command of the plan has the name on another one than the removal stands on. An absence there is no work of the removal then. Only of a removal that is known by its name alone. */
export interface UndoneConfiguration {object:string;configured:number;inverse:number;until?:number;until_on?:Record<string,number>;literals:string[];direction_known:boolean;one_way:boolean}
/** Words of a command that makes the thing whose name it has beside them: "no ssl certificate" takes back what "ssl import certificate" and "ssl activate certificate" did. */
const MAKING_WORDS:ReadonlySet<string>=new Set(['import','activate','increment']);
export type CatalogCommandDefinition=CommandDefinition&{reference:string};
function definitions(raw:unknown):CatalogCommandDefinition[]{
 if(!isRecord(raw)||typeof raw.root!=='string'||!/^[a-f0-9]{64}$/.test(raw.root))return [];
 return (Array.isArray(raw.authority_entries)?raw.authority_entries:Array.isArray(raw.entries)?raw.entries:[]).flatMap(entry=>{
  if(!isRecord(entry)||!Array.isArray(entry.words)||entry.words.some(word=>typeof word!=='string')||!Array.isArray(entry.signatures)||typeof entry.reference!=='string')return [];
  const path='/commands/'+entry.words.map(encodeURIComponent).join('/'),ref='tree:'+raw.root+path;
  const [target,revision,...rest]=entry.reference.split('@');
  if(target!==ref||rest.length||revision!==undefined&&!/^[a-f0-9]{64}$/.test(revision))return [];
  return [{path,words:entry.words,signatures:entry.signatures,reference:entry.reference} as CatalogCommandDefinition];
 });
}
export { definitions as commandDefinitions };
/** Whether a parsed command writes configuration under the product's command policy, by the access level the locked catalog declares
 * for its signature (command_policy.configuration_access); it then owes a declared inverse or a runner cleanup. */
export function writesConfigurationOf(policy:CommandPolicy,native:readonly CatalogCommandDefinition[],identity:Pick<CommandIdentity,'path'|'signature'>):boolean{
 return writesConfiguration(policy,identity.path,signatureAccess(native.filter(definition=>definition.path===identity.path).flatMap(definition=>definition.signatures),identity.signature));
}
/**
 * The typed addresses of the author's own commands (decision 115, the reference implementation's author provenance of addresses):
 * every address parameter of each case-text command line the locked tree resolves, compared by address. An address the
 * author wrote stays when it is not on the environment and is disclosed; only an address the plan made up is refused.
 */
export function authoredAddresses(raw:unknown,sourceTexts:readonly string[]):Set<string>{
 return new Set(authoredAddressTexts(raw,sourceTexts).keys());
}
export function authoredAddressTexts(raw:unknown,sourceTexts:readonly string[]):Map<string,string>{
 const out=new Map<string,string>();
 if(!isRecord(raw)||typeof raw.root!=='string'||!sourceTexts.length)return out;
 const policy=readCommandPolicy(raw.policy),lexer=policy?.lexer,grammarOptions=lexer?{lexer}:undefined;
 const grammar=compileGrammar(definitions(raw));
 for(const text of sourceTexts)for(const line of commandLines(text)){const identity=identityOf(commandIdentity(grammar,line.text,grammarOptions),lexer);if(!identity)continue;for(const p of identity.parameters)if(p.parsed.kind==='address'&&(p.parsed.value.kind==='ipv4'||p.parsed.value.kind==='ipv6')){const written=String(p.parsed.value.value),key=addressKey(written);if(key&&!out.has(key))out.set(key,written);}}
 return out;
}
/**
 * The addresses the author's text carries, by value (decision 245): one that stands inside a string parameter of the author's command, or in the
 * author's sentence, is the author's as much as one the tree resolves as an address parameter. A candidate is a maximal run of address
 * characters. A full stop or a single colon at either end belongs to the sentence: the end of the sentence after it, a label and its colon
 * before it. A run that a word goes on from, or that a word leads into without a colon between (a dotted name, a longer token), is no
 * candidate. A run that is no address is read once more without a label before its colon and a port after it (`name:192.0.2.10:53`). An
 * address inside a longer one is not a candidate: the run is read whole. Each is given with the text it is first written in.
 */
export function writtenAddresses(sourceTexts:readonly string[]):Map<string,string>{
 const out=new Map<string,string>(),word=/[0-9A-Za-z_]/;
 for(const text of sourceTexts)for(const match of text.matchAll(/[0-9A-Fa-f:.]+/g)){
  const start=match.index,end=start+match[0].length;
  if(word.test(text[end]??''))continue;
  let from=start,to=end,label=false;
  while(to>from&&(text[to-1]==='.'||(text[to-1]===':'&&text[to-2]!==':')))to--;
  while(from<to&&(text[from]==='.'||(text[from]===':'&&text[from+1]!==':'))){label=text[from]===':';from++;}
  if(from>=to||(word.test(text[start-1]??'')&&!label))continue;
  const run=text.slice(from,to),labelled=/^[0-9A-Fa-f]*:((?:[0-9]{1,3}\.){3}[0-9]{1,3})(?::[0-9]{1,5})?$/.exec(run);
  const alone=addressKey(run)!==null?run:/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}:[0-9]{1,5}$/.test(run)?run.slice(0,run.lastIndexOf(':')):labelled?labelled[1]:'',key=addressKey(alone);
  if(key&&!out.has(key))out.set(key,alone);
 }
 return out;
}
export function namedCommand(grammar:ReturnType<typeof compileGrammar>,text:string):{path:string;words:string}|null{
 const tokens=commandTokens(text);if(!tokens?.length)return null;
 let current=grammar.root,found:{path:string;at:number}|null=null;
 for(let at=0;at<tokens.length;at++){if(tokens[at].quoted)break;const next=current.children.get(tokens[at].value);if(!next)break;current=next;if(current.path!==null)found={path:current.path,at};}
 if(!found)return null;
 const first=tokens[found.at+1];
 if(first!==undefined&&[...first.value].every(c=>c.charCodeAt(0)<128))return null;
 return {path:found.path,words:tokens.slice(0,found.at+1).map(token=>token.value).join(' ')};
}
export function commandObligations(operations:readonly Operation[],slots:PlanSlots,raw:unknown,sourceTexts:readonly string[],runner?:RunnerCleanup,covered?:RunnerCovered[],undoneConfigurations?:UndoneConfiguration[],cellOutputType?:'ipv4'|'ipv6',commands?:ReadonlyMap<string,ParsedCommandAt>,isBanned?:(path:string)=>boolean,undosOfPlan?:UndoOfPlan[],/** The case has actions in the global session and in a partition. */scopes?:'both',priorRemovals?:string[]):AuthorityGap[]{
 return inspect(operations,slots,raw,sourceTexts,runner,covered,undoneConfigurations,undefined,cellOutputType,commands,isBanned,undosOfPlan,undefined,scopes,priorRemovals);
}

/** The lines of which no undo is asked for: those that the author alone wrote, and those that the executor clears by itself on every device that gets them. */
export const undoNotAsked=(sent:readonly Pick<Operation,'line'|'object'>[],lines:readonly string[],runner?:RunnerCleanup):Set<string>=>new Set(lines.filter(line=>sent.every(row=>row.line!==line||runnerRule(runner,row.object,line)!==null)));
/** The selection of the check can hold a few lines more than are counted here, such as an answer to a question of the device: an undo command is held for read only where it is so in any case. */
const SPARE=8;
/** Client lowering proposes inverses from the same replay as verification, before any cleanup has been written. */
export function proposedInverses(operations:readonly Operation[],raw:unknown,runner?:RunnerCleanup,cellOutputType?:'ipv4'|'ipv6',isBanned?:(path:string)=>boolean):Map<string,ResolvedCommand|null|UnreadLine|NoUndo>{
 const proposed=new Map<string,ResolvedCommand|null|UnreadLine|NoUndo>();
 const gaps=inspect(operations,{steps:[]},raw,[],runner,undefined,undefined,proposed,cellOutputType,undefined,isBanned);
 for(const gap of gaps)if(!proposed.has(gap.pointer))proposed.set(gap.pointer,null);
 return proposed;
}

/**
 * Whether an undo that stands on one device takes back there what the plan made on another one. The program that writes the undos of a plan asks here, and the check of the plan that is sent goes by the same: where the two judged it for
 * themselves, an undo was sent that the check then refused.
 */
export function undoesElsewhere(operations:readonly Pick<Operation,'object'|'line'|'input_register'>[],undo:Pick<Operation,'object'|'line'|'input_register'>,raw:unknown,runner?:RunnerCleanup,cellOutputType?:'ipv4'|'ipv6'):boolean{
 const elsewhere=new Set<string>(),at=`/steps/${operations.length}/args/0`;
 inspect([...operations.map(({object,line,input_register},n)=>({object,line,input_register,pointer:`/steps/${n}/args/0`,cleanup:false})),{object:undo.object,line:undo.line,input_register:undo.input_register,pointer:at,cleanup:true}],{steps:[]},raw,[],runner,undefined,undefined,undefined,cellOutputType,undefined,undefined,undefined,elsewhere);
 return elsewhere.has(at);
}

function inspect(operations:readonly Operation[],slots:Pick<PlanSlots,'steps'>,raw:unknown,sourceTexts:readonly string[],runner?:RunnerCleanup,covered?:RunnerCovered[],undoneConfigurations?:UndoneConfiguration[],proposed?:Map<string,ResolvedCommand|null|UnreadLine|NoUndo>,cellOutputType?:'ipv4'|'ipv6',commands?:ReadonlyMap<string,ParsedCommandAt>,isBanned?:(path:string)=>boolean,undosOfPlan?:UndoOfPlan[],elsewhere?:Set<string>,scopes?:'both',priorRemovals?:string[]):AuthorityGap[]{
 if(!operations.length&&!sourceTexts.length&&!slots.steps.some(step=>step.restore_for!==undefined))return [];
 const policy=readCommandPolicy(isRecord(raw)?raw.policy:undefined);
 const gaps:AuthorityGap[]=[];
 const note=(pointer:string,message:string,english:string,verdict:Extract<Verdict,'inconc'|'fail'>='fail',obligation?:Record<string,unknown>)=>gaps.push({document:'catalog',pointer,message,english,verdict,...(obligation?{obligation}:{})});
 // One text for both readers, as in planCommands: the Hub gives this reason in Chinese to people, the check beside the plan in English to its writer.
 if(isRecord(raw)&&typeof raw.missing==='string'){note('/command_catalog',raw.missing,raw.missing,'inconc');return gaps;}
 if(!isRecord(raw)||typeof raw.root!=='string'){note('/command_catalog','缺锁定目录，无法检查作者命令义务','the locked command tree is missing, so it cannot be checked whether the plan keeps the commands of the author','inconc');return gaps;}
 const native=definitions(raw),grammar=compileGrammar(native),lexer=policy?.lexer,grammarOptions=lexer?{lexer}:undefined;
 // The inverses of a command are read again with every command it is compared with: a line is read once.
 const lines=new Map<string,ResolvedCommand|null>();
 const parseOperation=(line:string,register?:string,segmentScope=false):ResolvedCommand|null=>{
  const template=register&&(line.includes('{}')||line.includes('{0}'))?register:undefined,key=JSON.stringify([line,template,segmentScope]);
  const known=lines.get(key);if(known!==undefined)return known;
  const options=lexer?{lexer,segmentScope}:undefined;
  const read=template?commandTemplate(native,line,template,cellOutputType,options):identityOf(commandIdentity(grammar,line,options),lexer);
  lines.set(key,read);return read;
 };
 // Verification supplies the resolved call at its argument position. Never retry a missing scoped parse in the global grammar.
 // The legacy proposal path has no resolved calls yet and retains its own parse.
 const parsed=operations.map(operation=>{
  const resolved=commands?.get(operation.pointer);
  return {...operation,identity:commands===undefined?parseOperation(operation.line,operation.input_register):resolved?.identity??null,segmentScope:resolved?.segmentScope??false,scopeKey:resolved?.scopeKey};
 });
 if(parsed.some(operation=>!operation.identity)){
  for(const operation of parsed)if(!operation.identity)proposed?.set(operation.pointer,{unread:operation.input_register?null:unreadReason(grammar,operation.line,grammarOptions)});
  return gaps; // Native parse outcomes already block; do not guess missing identities.
 }
 const main=parsed.filter(operation=>!operation.cleanup&&operation.identity),cleanup=parsed.filter(operation=>operation.cleanup&&operation.identity);
 // Cleanup is an explicit suffix, including host/wait steps; it cannot hide an execution operation after cleanup.
 let inCleanup=false;slots.steps.forEach((step,index)=>{if(step.cleanup===true)inCleanup=true;else if(inCleanup)note('/steps/'+index,'清理段必须是末尾连续步骤，执行步骤不能放在清理段之后','the cleanup steps have to be the last steps of the plan, one after another; no other step may stand behind them');});
 const authored=new Map<string,{identity:CommandIdentity;count:number}>(),planned=new Map<string,number>();
 const named=new Map<string,{words:string;count:number}>();
 for(const text of sourceTexts)for(const line of commandLines(text)){
  const identity=identityOf(commandIdentity(grammar,line.text,grammarOptions),lexer);
  if(identity){const key=definitionKey(identity),row=authored.get(key)??{identity,count:0};row.count++;authored.set(key,row);continue;}
  const head=namedCommand(grammar,line.text);
  if(head){const row=named.get(head.path)??{words:head.words,count:0};row.count++;named.set(head.path,row);}
 }
 for(const operation of main){const key=definitionKey(operation.identity!);planned.set(key,(planned.get(key)??0)+1);}
 for(const [key,row]of authored){const actual=planned.get(key)??0;if(actual<row.count)note('/steps',`可以改参数，不可以删命令：${row.identity.path} 作者 ${row.count} 次、自动化用例 ${actual} 次，尚缺 ${row.count-actual} 次`,`parameters may change, commands may not be left out: the author has ${row.identity.path} ${row.count} time(s), the plan ${actual} time(s), ${row.count-actual} missing`,'fail',{identity:{tree_root:row.identity.tree_root,path:row.identity.path,signature:row.identity.signature},required_count:row.count,planned_count:actual,missing_count:row.count-actual});}
 for(const [path,row]of named){
  const sent=main.filter(operation=>operation.identity!.path===path).length;
  const owed=[...authored.values()].filter(value=>value.identity.path===path).reduce((sum,value)=>sum+value.count,0);
  const landed=Math.max(0,sent-owed);
  if(landed<row.count)note('/steps',`可以改参数，不可以删命令：作者写了命令 ${row.words}（没有写出参数）${row.count} 次，自动化用例里这条命令 ${landed} 次，尚缺 ${row.count-landed} 次；换成别的命令不算`,`parameters may change, commands may not be left out: the author names the command "${row.words}" without its parameters ${row.count} time(s), the plan has it ${landed} time(s), ${row.count-landed} missing; another command in its place does not count`,'fail',{identity:{tree_root:raw.root,path},required_count:row.count,planned_count:landed,missing_count:row.count-landed});
 }
 if(!policy){if(operations.length)note('/command_policy','缺锁定根的产品命令范围与撤销命令声明；下一步：产品包作者声明产品命令范围与撤销命令后，由管理员重新生成该构建的手册和命令树并再检查','the locked root has no declaration of the product\'s command scope and undo commands. Next: the author of the product pack declares them, an administrator generates the manual and the command tree of this build again, then check again','inconc');return gaps;}
 // A command that is never sent is refused for that (typed-authority.ts), and owes no undo.
 const modifies=(identity:Pick<CommandIdentity,'path'|'signature'>)=>!isBanned?.(identity.path)&&writesConfigurationOf(policy,native,identity);
 const selected=[...new Set([...operations.map(operation=>operation.line),...sourceTexts.flatMap(text=>commandLines(text).map(line=>line.text))])];
 const inversesRead=new Set([...selected,...inverseLines(policy,selected,undoNotAsked(operations,selected,runner),READ_LINES-SPARE)]);
 const actual=cleanup.filter(operation=>modifies(operation.identity!)).map(operation=>({...operation,restore:undefined as typeof slots.steps[number]|undefined}));
 for(const [index,step]of slots.steps.entries())if(step.restore_for!==undefined)actual.push({line:'',pointer:'/steps/'+index,object:step.object,cleanup:true,identity:null,segmentScope:false,scopeKey:undefined,restore:step});
 const ordinal=(pointer:string)=>Number(pointer.split('/')[2]);actual.sort((a,b)=>ordinal(a.pointer)-ordinal(b.pointer));
 // A signature whose enum alternatives the product declared as inverse pairs (on/off and the like): the inverse of a
 // value is the paired value of the SAME signature — decided on the locked tree's declared enum members, never by
 // matching free text. Multiple inverse positions or a non-unique target stay unknown; only an absent enum rule
 // falls back to the declared prefix rules.
 const alternativeInverses=(identity:ResolvedCommand,received:ResolvedCommand|undefined,segmentScope:boolean):{identities:ResolvedCommand[];ambiguous:boolean;unfilled?:string}=>{
  const pairs=policy.inverse_alternatives??[];
  if(!pairs.length)return {identities:[],ambiguous:false};
  // A union argument type (an address of either family, say) publishes one native argument list as several catalog
  // signatures under the same reference, so each supplied position is read across all of them: where none declares an
  // enum holding a declared pair there is no alternative, and a pair is used only where every one declares that enum.
  const signatures=native.filter(definition=>definition.path===identity.path).flatMap(definition=>definition.signatures).filter(signature=>signature.reference===identity.signature);
  if(!signatures.length)return {identities:[],ambiguous:true};
  const inverses=new Map<string,ResolvedCommand>();let unrepresentable=false;
  for(const parameter of identity.parameters){
   if(parameter.parsed.kind!=='text')continue;
   const value=parameter.parsed.value,declared=signatures.map(signature=>signature.params[parameter.position]);
   const pairIn=(param:(typeof declared)[number])=>param?.type==='enum'&&Array.isArray(param.values)?pairs.find(([a,b])=>(a===value||b===value)&&param.values!.includes(a)&&param.values!.includes(b)):undefined;
   if(!declared.some(pairIn))continue;
   const pair=pairIn(declared[0]);
   if(!pair||declared.some(param=>JSON.stringify(param)!==JSON.stringify(declared[0]))){unrepresentable=true;continue;}
   const swapped=pair[0]===value?pair[1]:pair[0];
   const supplied=received?.parameters.find(p=>p.position===parameter.position);
   const tokens=commandTokens(swapped,lexer);
   const quoted='"'+(lexer?.backslash_escape===false?swapped:swapped.replaceAll('\\','\\\\').replaceAll('"','\\"'))+'"';
   const raw=supplied?.parsed.kind==='text'&&supplied.parsed.value===swapped?supplied.raw:tokens?.length===1&&tokens[0].value===swapped?swapped:quoted;
   const words=identity.path.split('/').slice(2).map(decodeURIComponent);
   const line=[...words,...identity.parameters.map(other=>{if(other===parameter)return raw;const same=received?.parameters.find(p=>p.position===other.position&&JSON.stringify(p.parsed)===JSON.stringify(other.parsed));return same?.raw??other.raw;})].join(' ');
   const inverse=parseOperation(line,isCommandTemplate(identity)?identity.input_register:undefined,segmentScope);
   if(inverse&&inverse.path===identity.path&&inverse.signature===identity.signature)inverses.set(resolvedKey(inverse),inverse);else unrepresentable=true;
  }
  if(inverses.size||unrepresentable)return {identities:[...inverses.values()],ambiguous:unrepresentable||inverses.size>1};
  // Only complete sibling paths of the same parent can use the leaf form of a declared pair.
  const segments=identity.path.split('/'),leaf=decodeURIComponent(segments.at(-1)!);
  const pair=pairs.find(([a,b])=>a===leaf||b===leaf);
  if(!pair)return {identities:[],ambiguous:false};
  const sibling=pair[0]===leaf?pair[1]:pair[0];
  const siblingPath=segments.slice(0,-1).join('/')+'/'+encodeURIComponent(sibling);
  if(!native.some(definition=>definition.path===siblingPath))return {identities:[],ambiguous:false};
  // The opposite may take fewer of the arguments, as one that turns off what the other turned on with a value. Where it takes more, this line does not say them, and the pair gives no undo command.
  for(let count=identity.parameters.length;count>=0;count--){
   const inverse=parseOperation([...siblingPath.split('/').slice(2).map(decodeURIComponent),...identity.parameters.slice(0,count).map(parameter=>parameter.raw)].join(' '),isCommandTemplate(identity)?identity.input_register:undefined,segmentScope);
   if(inverse&&inverse.path===siblingPath)return {identities:[inverse],ambiguous:false};
  }
  return {identities:[],ambiguous:false,unfilled:siblingPath};
 };
type Problem={pointer:string;message:string;english:string;verdict:Extract<Verdict,'inconc'|'fail'>;obligation?:Record<string,unknown>};
 // The rule of a path and the inverse of a line are asked for with every pair of commands that is compared: each is worked out once.
 type Rule=CommandPolicy['inverse_rules'][number];
 const rules=new Map<string,Rule|null>(),inverseOf=new Map<string,string|null>();
 const sourceRule=(identity:Pick<ResolvedCommand,'path'>):Rule|null=>{
  const known=rules.get(identity.path);if(known!==undefined)return known;
  const matches=policy.inverse_rules.filter(rule=>within(identity.path,rule.source_prefix)).sort((a,b)=>pathSegments(b.source_prefix)!.length-pathSegments(a.source_prefix)!.length);
  const rule=matches[0]&&!(matches[1]&&matches[0].source_prefix===matches[1].source_prefix)?matches[0]:null;rules.set(identity.path,rule);return rule;
 };
 const inverseLineOf=(line:string):string|null=>{if(!inverseOf.has(line))inverseOf.set(line,inverseLine(policy,line));return inverseOf.get(line)!;};
 const inversePath=(identity:ResolvedCommand,rule:Rule)=>'/'+[...pathSegments(rule.inverse_prefix)!,...pathSegments(identity.path)!.slice(pathSegments(rule.source_prefix)!.length)].join('/');
 const prefixInverses=(identity:ResolvedCommand,path:string,rule:Rule,received:ResolvedCommand|undefined,segmentScope:boolean)=>{
  const parameters=[...identity.parameters].sort((a,b)=>a.position-b.position);
  const counts=rule.leading_parameters!==undefined?[rule.leading_parameters]:[...new Set(native.filter(definition=>definition.path===path).flatMap(definition=>definition.signatures.flatMap(signature=>Array.from({length:Math.min(signature.params.length,parameters.length)+1},(_,count)=>count))))];
  const copied=parameters.map((parameter,position)=>{const proposed=received?.parameters.find(value=>value.position===position);return proposed&&commandTokens(parameter.raw,lexer)?.[0]?.value===commandTokens(proposed.raw,lexer)?.[0]?.value?proposed.raw:parameter.raw;});
  const inverses=new Map<string,ResolvedCommand>();
  for(const count of counts){if(count>parameters.length)continue;const line=[...path.split('/').slice(2).map(decodeURIComponent),...copied.slice(0,count)].join(' ');const inverse=parseOperation(line,isCommandTemplate(identity)?identity.input_register:undefined,segmentScope);if(inverse&&inverse.path===path&&inverse.parameters.length===count)inverses.set(resolvedKey(inverse),inverse);}
  return inverses;
 };
 // Why the product gives no undo command that a plan can send. Null where it gives one or several, or where that is not known: the selection of a plan with very many commands leaves the undo commands out.
 // unfilled: the path of the command that the rule makes. The tree has it, and this line does not say all that it takes, as with the removal of an object that the plan did not make.
 type Missing={message:string;english:string;unfilled?:string};
 const missing=new Map<string,Missing|null>();
 const productGivesNone=(operation:typeof main[number]):Missing|null=>{
  const known=missing.get(operation.pointer);if(known!==undefined)return known;
  const identity=operation.identity!,alternatives=alternativeInverses(identity,undefined,operation.segmentScope),rule=sourceRule(identity),path=rule&&inversePath(identity,rule),line=inverseLineOf(operation.line);
  const why:Missing|null=alternatives.ambiguous||alternatives.identities.length?null:!rule||path===null?{message:'产品没有为它声明唯一的撤销命令规则',english:'it declares no single undo rule for it'}
   :native.some(definition=>definition.path===path)?prefixInverses(identity,path,rule,undefined,operation.segmentScope).size?null:{message:`产品规则给出的撤销命令 ${path} 用这条命令的参数写不成完整的命令`,english:`the undo command of its rule, ${path}, is no complete command with the arguments of this line`,unfilled:path}
   :line!==null&&inversesRead.has(line)?{message:`产品规则给出的撤销命令 ${path} 不在锁定命令树里`,english:`the undo command of its rule, ${path}, is not in the locked command tree`}:null;
  // The opposite of its declared pair is in the tree and takes more than this line says: that is no command without an undo.
  const opposite=alternatives.unfilled,none:Missing|null=why&&why.unfilled===undefined&&opposite!==undefined?{message:`产品声明为一对的撤销命令 ${opposite} 用这条命令的参数写不成完整的命令`,english:`the undo command of its declared pair, ${opposite}, is no complete command with the arguments of this line`,unfilled:opposite}:why;
  missing.set(operation.pointer,none);return none;
 };
 // The rules by which the product declares a command as the undo of others, as no X is that of X. Of a pair that is declared both ways, the undo is the one with the longer name. Where nothing that the plan has set before is taken back
 // by such a command, it removes or stops what the plan did not make, and the environment lacks that after the case.
 const reverseOf=(rule:Rule,other:Rule)=>other.source_prefix===rule.inverse_prefix&&other.inverse_prefix===rule.source_prefix;
 const removals=undoRules(policy);
 const isRemoval=(identity:Pick<ResolvedCommand,'path'>)=>removals.some(rule=>within(identity.path,rule.inverse_prefix));
 // The names of what a removal removes: X for "no X", where the product has the one rule for all commands and its way back, and the name that a closer rule goes out from, as "sync to" for the "sync back" that undoes it.
 const removedName=(identity:ResolvedCommand)=>{const own=sourceRule(identity);return own&&removals.some(rule=>within(identity.path,rule.inverse_prefix)&&reverseOf(rule,own))?inversePath(identity,own):undefined;};
 const removedNames=(identity:ResolvedCommand):string[]=>removals.filter(rule=>within(identity.path,rule.inverse_prefix)).map(rule=>'/'+[...pathSegments(rule.source_prefix)!,...pathSegments(identity.path)!.slice(pathSegments(rule.inverse_prefix)!.length)].join('/'));
 // The words that a command which takes something away begins with, by the rules of the product: "no", and "clear" of "clear ssl host".
 const takingWords=new Set(removals.filter(rule=>pathSegments(rule.inverse_prefix)![1]!==pathSegments(rule.source_prefix)![1]).map(rule=>pathSegments(rule.inverse_prefix)![1]));
 const valueOf=(parameter:ResolvedCommand['parameters'][number])=>parameter.parsed.kind==='runtime_cell'?JSON.stringify(parameter.parsed):commandTokens(parameter.raw,lexer)?.[0]?.value;
 const firstOf=(identity:ResolvedCommand)=>[...identity.parameters].sort((a,b)=>a.position-b.position)[0];
 // A text or an address can be a name. A number is a value, and two commands with the same number are about nothing they have in common.
 const isName=(parameter:ResolvedCommand['parameters'][number])=>parameter.parsed.kind==='address'||parameter.parsed.kind==='runtime_cell'||TEXT_PARAMETER_TYPES.includes(parameter.type.catalog_type??'');
 const objectOf=(identity:ResolvedCommand)=>{const first=firstOf(identity);return first&&isName(first)?valueOf(first):undefined;};
 const names=(identity:ResolvedCommand,object:string|undefined)=>object!==undefined&&identity.parameters.some(parameter=>valueOf(parameter)===object);
 const sameSession=(a:Pick<typeof main[number],'object'|'segmentScope'|'scopeKey'>,b:typeof a)=>a.object===b.object&&a.segmentScope===b.segmentScope&&a.scopeKey===b.scopeKey;
 // Where the first argument is a value, the same command with another value sets it back.
 const setsValue=(operation:typeof main[number])=>{const {parameters}=operation.identity!,first=firstOf(operation.identity!);return !!first&&!isName(first)&&(productGivesNone(operation)?.unfilled===undefined||!parameters.some(isName));};
 // Whether a command of the plan may stand for the undo that the product does not give: all that a program can know of it. Whether it undoes the command, it does not know. The one that the product names, and only this line cannot fill, is
 // the only one. Else it names what the command names first; or it is the same command with another value, about the same things, unless that takes something away; and one removal does not undo another. For a command without arguments it has a word of its name. The only text of a command can be a name or a value: another value is taken there, and is not proposed.
 const mayUndo=(operation:typeof main[number],step:(typeof actual)[number])=>{
  const identity=operation.identity!,undo=step.identity,named=productGivesNone(operation)?.unfilled,first=firstOf(identity);
  if(!undo||!sameSession(operation,step)||resolvedKey(undo)===resolvedKey(identity)||isRemoval(identity)&&isRemoval(undo)||named!==undefined&&undo.path!==named&&!(setsValue(operation)&&undo.path===identity.path))return false;
  const own=pathSegments(identity.path)!.slice(1);
  if(!first)return pathSegments(undo.path)!.slice(1).some(word=>(own.length>1?own.slice(1):own).includes(word));
  if(names(undo,valueOf(first)))return true;
  if(undo.path!==identity.path||isRemoval(identity)||takingWords.has(own[0]))return false;
  return setsValue(operation)?identity.parameters.filter(isName).every(parameter=>names(undo,valueOf(parameter))):identity.parameters.length===1&&!main.some(other=>sameSession(other,operation)&&other.identity!.path!==identity.path&&names(other.identity!,valueOf(first)));
 };
 // What an undo that the plan gives for the command has to be, for the two readers.
 const acceptedUndo=(operation:typeof main[number])=>{
  const first=firstOf(operation.identity!),shown=first&&commandTokens(first.raw,lexer)?.[0]?.value,value=setsValue(operation),named=productGivesNone(operation)?.unfilled;
  if(named!==undefined&&value)return {message:'是换了值的同一条命令，',english:'is this command with another value and '};
  if(named!==undefined&&!isRemoval(operation.identity!))return {message:`就是 ${named}，参数写全，${first?'对象是这一行写到的，':''}`,english:`is ${named} with all its arguments${first?', about something that this line names,':''} and `};
  return {message:`${named===undefined?'':`就是 ${named}，参数写全，`}${first?`参数里有“${shown}”${value?'或者是换了值的同一条命令':''}，`:''}`,
   english:`${named===undefined?'':`is ${named} with all its arguments and `}${first?`has ${JSON.stringify(shown)} among its arguments${value?', or is this command with another value,':''} and `:''}`};
 };
 // What a removal takes from an object that the plan itself made, the environment never had, whoever put it there: the executor has methods of its own that do, such as one that imports a certificate, and no command stands for them. The plan surely
 // made the object where a rule of the product clears all of its name by the object alone, and in another name than that of the command: "clear ssl host h1", the undo of "ssl host virtual h1", takes a host away that "ssl host real" made, too. A
 // command that switches such an object made none, and "no slb virtual https h1" takes another thing that has the same name.
 const clearedNames=policy.inverse_rules.filter(rule=>rule.leading_parameters===1).flatMap(rule=>{const [,verb,...name]=pathSegments(rule.inverse_prefix)!,source=pathSegments(rule.source_prefix)!.slice(1);return name.length&&verb!==source[0]&&name.every((word,at)=>word===source[at])&&!removals.some(general=>general.source_prefix==='/commands'&&within(rule.inverse_prefix,general.inverse_prefix))?['/commands/'+name.join('/')]:[];});
 const madeBefore=(removal:typeof main[number])=>{
  const object=objectOf(removal.identity!),about=removedNames(removal.identity!).map(name=>pathSegments(name)![1]);
  return object!==undefined&&main.some(other=>ordinal(other.pointer)<ordinal(removal.pointer)&&sameSession(other,removal)&&objectOf(other.identity!)===object&&about.includes(pathSegments(other.identity!.path)![1])&&clearedNames.some(name=>within(other.identity!.path,name))&&!alternativeInverses(other.identity!,undefined,other.segmentScope).identities.length);
 };
 // A removal can have another name than the command that made the thing: "ssl import certificate" makes what "no ssl certificate" removes. The tree then has no command of the name without the "no", and the product declares no pair. The one that
 // is taken back is an earlier command of the plan with all the words of that name, about the same object, and with no undo of its name: the one with the most arguments in common, and with it each that has as many, such as the activation of
 // the same certificate. What else its name has says that it made the thing, as "import" does: one that stops, exports or loads a thing did not. An index, a number or an address that both say has to be the same one, and so has the second argument. A switch of an object, as "ssh auth key on <user>", did not make what "no ssh key <user>" takes away, and keeps
 // the undo that the product declares for it.
 /** Whether a command of this name can have made what the removal takes away, whatever the arguments of the two are. */
 const couldMake=(removal:typeof main[number],identity:ResolvedCommand):boolean=>{
  const words=pathSegments(identity.path)!,about=firstOf(removal.identity!);
  return !isRemoval(identity)&&!takingWords.has(words[1])&&removedNames(removal.identity!).some(name=>{const named=pathSegments(name)!;return named.every(word=>words.includes(word))&&(!about||words.every(word=>named.includes(word)||MAKING_WORDS.has(word)));});
 };
 // Whether the look-up was cut off before the undo of this command (READ_LINES).
 const notLookedUp=(operation:typeof main[number]):boolean=>{const line=inverseLineOf(operation.line);return line!==null&&!inversesRead.has(line);};
 /** elsewhere: the removal stands on another device than the commands, and owes no undo itself. That its own undo was not looked up says nothing against it then, and neither does it that the undo of a command was not: whether the product gives that one another undo is not known. */
 const takenBackBy=(removal:typeof main[number],live:typeof main,elsewhere=false):typeof main=>{
  const none=productGivesNone(removal),about=firstOf(removal.identity!),given=removal.identity!.parameters.filter(parameter=>parameter.position<=1||!TEXT_PARAMETER_TYPES.includes(parameter.type.catalog_type??''));
  if(none?none.unfilled!==undefined:!elsewhere||!notLookedUp(removal))return [];
  const unnumbered=new Set<typeof main[number]>();let best:typeof main=[],most=0;
  for(const other of live){
   const identity=other.identity!;
   if(!sameSession(other,removal)||!couldMake(removal,identity))continue;
   if(about&&(!firstOf(identity)||valueOf(firstOf(identity)!)!==valueOf(about))||!productGivesNone(other)&&!(elsewhere&&notLookedUp(other))&&(about||!alternativeInverses(identity,undefined,other.segmentScope).identities.length))continue;
   // An index that the command leaves out is the one that the tree gives for it.
   const params=native.filter(definition=>definition.path===identity.path).flatMap(definition=>definition.signatures).find(signature=>signature.reference===identity.signature)?.params;
   const theirs=({position,type}:ResolvedCommand['parameters'][number])=>{const own=identity.parameters.find(parameter=>parameter.position===position),left=params?.[position];return own?own.type.catalog_type===type.catalog_type?valueOf(own):undefined:left?.default!==undefined&&left.type===type.catalog_type?String(left.default):undefined;};
   if(given.some(parameter=>theirs(parameter)!==undefined&&theirs(parameter)!==valueOf(parameter)))continue;
   const same=given.filter(parameter=>theirs(parameter)===valueOf(parameter)).length;
   if(given.some(parameter=>parameter.position>0&&theirs(parameter)===undefined))unnumbered.add(other);
   if(same>most||!best.length){best=[other];most=same;}else if(same===most)best.push(other);
  }
  // A removal by a number takes away one: of several commands of one name that do not say which number they had, the last.
  return best.filter((other,index)=>!unnumbered.has(other)||!best.slice(index+1).some(later=>later.identity!.path===other.identity!.path));
 };
 // A closer rule can name another undo for X than "no X", as "clear ssl host" is that of "ssl host virtual". Where the plan has sent X with the same arguments, "no X" still removes what the plan made, and owes no undo that would make it
 // again. X keeps the undo that its own rule names, which removes at the end what "no X" may have left.
 const ownRemoved=(removal:typeof main[number],live:typeof main):typeof main=>{
  const name=removedName(removal.identity!);
  return name===undefined?[]:live.filter(other=>sameSession(other,removal)&&other.identity!.path===name&&removal.identity!.parameters.every(parameter=>other.identity!.parameters.some(given=>given.position===parameter.position&&valueOf(given)===valueOf(parameter))));
 };
 // Whether `received` is the declared inverse of the configured `operation` (null) or why not. The same rule decides a cleanup
 // step and an execution step that undoes an earlier one.
 const inverseProblem=(operation:typeof main[number],received:(typeof actual)[number]|undefined):Problem|null=>{
  const identity=operation.identity!;
  if(received?.restore){
   const step=received.restore,target=step.restore_target,configOrdinal=Number(operation.pointer.split('/')[2])+1;
   return step.restore_for!==configOrdinal||step.object!==operation.object||!target||target.tree_root!==identity.tree_root?{pointer:operation.pointer,message:'缺同设备、逆序且绑定该配置的捕获恢复守卫',english:'this configuration has no guarded restore of captured text that is bound to it and stands on the same device in reverse order',verdict:'fail',obligation:{cleanup_for:operation.pointer,missing_count:1}}:null;
  }
  const alternatives=alternativeInverses(identity,received?.identity??undefined,operation.segmentScope);
  if(alternatives.ambiguous)return {pointer:operation.pointer,message:'声明的枚举互逆不能在同一签名中得到唯一完整身份；下一步由产品包作者修正互逆声明或命令树后重核',english:'the declared pair of opposite values does not give a single complete command of the same signature. Next: the author of the product pack corrects the declared pair or the command tree, then check again',verdict:'inconc'};
  const alternative=alternatives.identities[0];
  if(alternative!==undefined)return !received||received.object!==operation.object||received.segmentScope!==operation.segmentScope||received.scopeKey!==operation.scopeKey||resolvedKey(received.identity!)!==resolvedKey(alternative)?{pointer:operation.pointer,message:`配置命令 ${identity.path} 缺同设备、逆序的清理操作（声明的枚举互逆：${resolvedLine(alternative)}）`,english:`the configuring command ${identity.path} has no cleanup on the same device in reverse order (by the declared pair of opposite values: "${resolvedLine(alternative)}")`,verdict:'fail',obligation:{cleanup_for:operation.pointer,inverse:alternative,missing_count:1}}:null;
  const none=productGivesNone(operation);
  // The undo that the product names and that this line does not fill undoes it where the plan sends it whole, about something that this line names: "ssli on h1 1" after "ssli off h1", "no health real threshold rs1" after "health real threshold 3 rs1".
  if(none?.unfilled!==undefined&&!isRemoval(identity)&&received?.identity?.path===none.unfilled&&sameSession(operation,received)&&(!identity.parameters.length||(TEXT_PARAMETER_TYPES.includes(firstOf(identity)!.type.catalog_type??'')?objectOf(received.identity)===objectOf(identity):names(identity,objectOf(received.identity)))))return null;
  if(none){
   const accepted=acceptedUndo(operation),takes=isRemoval(identity);
   return {pointer:operation.pointer,verdict:'fail',obligation:{cleanup_for:operation.pointer,missing_count:1},
    message:`产品没有给出配置命令 ${identity.path} 的撤销命令：${none.message}。${takes?'程序在自动化用例前面的步骤里没有找到它收回的命令，也没有认出建立它所指对象的命令（导入这类不是命令行的调用，程序看不出设置了什么），所以':'执行器的清理规则也没有写到它，所以'}撤销命令要由自动化用例给出：同一设备上、放在逆序位置的一条配置命令，锁定命令树能完整解析，${accepted.message}并且不是自动化用例里别的命令的撤销命令${received?`；收到的是“${received.line}”`:''}`,
    english:`the product gives no undo command for ${identity.path}: ${none.english}. ${takes?'The program finds no command of the plan before this line that it takes back, and knows none that made what it names; what a method that is no command line sets, such as an import, it does not see. So':'No rule of the executor clears it either, so'} the plan has to give one: write the command that undoes this line into manual_cleanup_blocks, with cleanup_mode "manual". Accepted is a configuring command of the locked command tree on the same device that ${accepted.english}is the undo of no other command of the plan${received?`. Received: ${JSON.stringify(received.line)}`:''}`};
  }
  const rule=sourceRule(identity)!,path=inversePath(identity,rule);
  if(!native.some(definition=>definition.path===path)&&!inversesRead.has(inverseLineOf(operation.line)??''))return {pointer:operation.pointer,verdict:'fail',obligation:{cleanup_for:operation.pointer,missing_count:1},
   message:`自动化用例和作者写的不同设备命令太多，这次检查没有查 ${identity.path} 的撤销命令在不在命令树里，所以不知道该用产品的撤销命令，还是由自动化用例自己给出：不同的命令连同各自的撤销命令最多 ${READ_LINES} 条。下一步：减少不同的设备命令后重新检查`,
   english:`the plan and its author have so many different device commands that this check did not look up whether the tree has an undo for ${identity.path}: it takes ${READ_LINES} lines at most, the commands and their undo commands together. Next: use fewer different device commands, then check again`};
  if(!received||received.object!==operation.object||received.segmentScope!==operation.segmentScope||received.scopeKey!==operation.scopeKey||received.identity!.path!==path)return {pointer:operation.pointer,message:`配置命令 ${identity.path} 缺同设备、逆序的清理操作 ${path}（清理命令必须由锁定树完整解析）`,english:`the configuring command ${identity.path} has no cleanup ${path} on the same device in reverse order (the locked tree has to read a cleanup command as a complete command)`,verdict:'fail',obligation:{cleanup_for:operation.pointer,inverse_path:path,missing_count:1}};
  const inverses=prefixInverses(identity,path,rule,received.identity!,operation.segmentScope);
  if(inverses.size>1){
   // Several leading-parameter counts parse (decision 115: the case author writes the teardown): the plan's own cleanup
   // stands when it is exactly one of them; otherwise the refusal lists every valid form.
   if([...inverses.values()].some(candidate=>resolvedKey(candidate)===resolvedKey(received.identity!)))return null;
   return {pointer:operation.pointer,message:`配置命令 ${identity.path} 在逆序位置的清理应是下面之一：${[...inverses.values()].map(resolvedLine).join('；')}`,english:`the cleanup of the configuring command ${identity.path} at its place in reverse order has to be one of: ${[...inverses.values()].map(inverse=>`"${resolvedLine(inverse)}"`).join('; ')}`,verdict:'fail',obligation:{cleanup_for:operation.pointer,inverse_path:path,missing_count:1}};
  }
  const inverse=[...inverses.values(),...prefixInverses(identity,path,rule,undefined,operation.segmentScope).values()][0];
  return resolvedKey(received.identity!)!==resolvedKey(inverse)?{pointer:operation.pointer,message:`配置命令 ${identity.path} 在逆序位置的清理参数不等于声明的前导身份参数：${resolvedLine(inverse)}`,english:`the cleanup of the configuring command ${identity.path} at its place in reverse order does not have the declared leading parameters: "${resolvedLine(inverse)}"`,verdict:'fail',obligation:{cleanup_for:operation.pointer,inverse,missing_count:1}}:null;
 };
 // The writer of a plan does not count the steps the program put in, so another step is named by its pointer in the plan as it is sent.
 const placeOf=(pointer:string)=>blockPointer(slots as PlanSlots,'/steps/'+ordinal(pointer));
 // Net effect, as SyntheticReference tears down only what is alive at the end: an execution step that is exactly the declared inverse of
 // a still-live earlier one on the same device undoes it (delete then re-create), and neither needs cleanup. The latest live
 // match is undone; anything not exactly the declared inverse stays live and needs its own cleanup.
 const literalValues=(identity:ResolvedCommand)=>identity.parameters.flatMap(parameter=>{
  if(parameter.parsed.kind!=='text'||!TEXT_PARAMETER_TYPES.includes(parameter.type.catalog_type??''))return [];
  const tokens=commandTokens(parameter.raw,lexer);return tokens?.length===1?[tokens[0].value]:[];
 });
 // An undo in the body of the plan for a command that the product gives none for: nobody has checked it.
 const said=(made:typeof main[number],by:typeof main[number])=>{if(productGivesNone(made)&&!runnerRule(runner,made.object,made.line))undosOfPlan?.push({pointer:made.pointer,object:made.object,line:made.line,undo:by.line,undo_pointer:by.pointer});};
 // The commands of the plan that took back an earlier one.
 const takers=new Set<typeof main[number]>(),endedBy=new Map<typeof main[number],typeof main[number]>();
 const replay=(operations:typeof parsed,collect=false)=>{
  const takeBack=(made:typeof main[number],by:typeof main[number],live:typeof main)=>{live.splice(live.indexOf(made),1);if(!collect){endedBy.set(made,by);said(made,by);}};
  // `again`: whether a later command makes what the removal took away.
  const live:typeof main=[],removed:Array<{proof:UndoneConfiguration;again:(later:typeof main[number])=>boolean;name?:string}>=[],takenAway=new Set<typeof main[number]>();
  // What the environment had, the plan removed and then made again stands, though neither command is live.
  const putBack:typeof main=[];
  const literalsIn=(made:typeof main[number],by:typeof main[number])=>{const named=new Set(literalValues(by.identity!));return literalValues(made.identity!).filter(value=>named.has(value));};
  // Neither of the commands is the declared undo of the other here: which of the two makes the thing is known all the same, for the other is a removal by the rules of the product. Such a removal takes one thing of a name away, and another one
  // may have the name too, as the certificate of the host at another index does, or the host itself. A name is gone where no command of the plan that still stands has it, in any session, from here on until one does.
  const hasOn=(object:string,other:typeof main[number],name:string)=>other.object===object&&!isRemoval(other.identity!)&&literalValues(other.identity!).includes(name);
  const gone=(taken:typeof main,by:typeof main[number])=>{
   if(!collect)return;for(const made of taken)takenAway.add(made);
   const standing=[...live.filter(other=>!takenAway.has(other)),...putBack];
   for(const made of taken)for(const name of literalsIn(made,by))if(!standing.some(other=>hasOn(by.object,other,name)))
    removed.push({proof:{object:by.object,configured:ordinal(made.pointer),inverse:ordinal(by.pointer),literals:[name],direction_known:true,one_way:!policy.inverse_rules.some(rule=>within(made.identity!.path,rule.inverse_prefix)),
     until_on:Object.fromEntries([...new Set(operations.map(({object})=>object))].filter(object=>object!==by.object&&standing.some(other=>hasOn(object,other,name))).map(object=>[object,ordinal(by.pointer)]))},again:later=>hasOn(by.object,later,name),name});
  };
  for(const operation of operations.filter(operation=>modifies(operation.identity!))){
   if(collect)for(const row of removed){
    if(row.proof.until===undefined&&row.proof.object===operation.object&&row.again(operation))row.proof.until=ordinal(operation.pointer);
    if(row.name!==undefined&&row.proof.object!==operation.object&&row.proof.until_on![operation.object]===undefined&&hasOn(operation.object,operation,row.name))row.proof.until_on![operation.object]=ordinal(operation.pointer);
   }
   if(collect&&isRemoval(operation.identity!))for(let k=putBack.length-1;k>=0;k--)if(putBack[k].object===operation.object&&(inverseProblem(putBack[k],{...operation,restore:undefined})===null||ownRemoved(operation,[putBack[k]]).length>0||takenBackBy(operation,[putBack[k]]).length>0))putBack.splice(k,1);
   let undone=-1;for(let k=live.length-1;k>=0;k--)if(live[k].object===operation.object&&inverseProblem(live[k],{...operation,restore:undefined})===null){undone=k;break;}
   if(undone>=0){
    if(!collect)takers.add(operation);
    const [configured]=live.splice(undone,1);
    if(!collect){endedBy.set(configured,operation);said(configured,operation);}
    else if(isRemoval(configured.identity!)&&!isRemoval(operation.identity!))putBack.push(operation);
    // An undo that the product declares by the leading parameters alone names the thing and not one of the commands that made it, as "clear ssl host h" after "ssl host virtual h" and "ssl host virtual h v": it takes all of it back at once.
    if(sourceRule(configured.identity!)?.leading_parameters!==undefined&&!alternativeInverses(configured.identity!,undefined,configured.segmentScope).identities.length){
     for(let k=live.length-1;k>=0;k--)if(live[k].object===operation.object&&inverseProblem(live[k],{...operation,restore:undefined})===null){const [also]=live.splice(k,1);if(!collect)endedBy.set(also,operation);}
     for(const made of takenBackBy(operation,live))takeBack(made,operation,live);
    }
    if(collect&&!live.some(other=>other.object===operation.object&&inverseProblem(other,{...operation,restore:undefined})===null)){
     const alternatives=alternativeInverses(configured.identity!,operation.identity!,configured.segmentScope);
     // Which of the two configures is said by the rules of these very commands: a product with one rule for all its commands has another for the way back, whose inverse covers every command. It is open only where each
     // is declared the undo of the other, and neither stands below what the other's rule leads to.
     const rule=sourceRule(configured.identity!),back=sourceRule(operation.identity!),leadsBack=!!back&&!within(operation.identity!.path,back.inverse_prefix)&&inversePath(operation.identity!,back)===configured.identity!.path;
     const direction_known=!!rule&&!within(configured.identity!.path,rule.inverse_prefix)&&!leadsBack&&!alternatives.ambiguous&&!alternatives.identities.length;
     removed.push({proof:{object:operation.object,configured:ordinal(configured.pointer),inverse:ordinal(operation.pointer),literals:literalsIn(configured,operation),direction_known,one_way:direction_known&&!policy.inverse_rules.some(rule=>within(configured.identity!.path,rule.inverse_prefix))},again:later=>inverseProblem(later,{...operation,restore:undefined})===null});
    }
   }else{
    // What stays live is owed the undo of its own rule. One that was taken away before is not taken away a second time.
    const own=ownRemoved(operation,live);
    if(own.length){if(!collect)takers.add(operation);gone(own.filter(made=>!takenAway.has(made)),operation);continue;}
    const taken=takenBackBy(operation,live);if(!taken.length){live.push(operation);continue;}
    if(!collect)takers.add(operation);
    for(const made of taken)takeBack(made,operation,live);
    gone(taken,operation);
   }
  }
  if(collect)undoneConfigurations!.push(...removed.map(row=>row.proof));
  return live;
 };
 const pairedLive:typeof main=[];
 for(const operation of parsed){
  let undone=-1;
  for(let k=pairedLive.length-1;k>=0;k--)if(inverseProblem(pairedLive[k],{...operation,restore:undefined})===null){undone=k;break;}
  if(undone>=0)pairedLive.splice(undone,1);
  else if(modifies(operation.identity!)){
   const pair=alternativeInverses(operation.identity!,undefined,operation.segmentScope);
   if(!pair.ambiguous&&pair.identities.length===1)pairedLive.push(operation);
  }
  for(const live of pairedLive){
   if(live.object!==operation.object)continue;
   const clears=runnerRule(runner,live.object,live.line)?.clears??[];
   if(!clears.some(line=>{const identity=parseOperation(line,undefined,operation.segmentScope);return identity!==null&&resolvedKey(identity)===resolvedKey(operation.identity!);}))continue;
   const inverse=alternativeInverses(live.identity!,undefined,live.segmentScope).identities[0]!;
   note(operation.pointer,`清除“${operation.line}”之前必须先执行同设备的产品声明撤销命令“${resolvedLine(inverse)}”；第 ${ordinal(live.pointer)+1} 步“${live.line}”仍未撤销`,`before "${operation.line}" clears it, the undo command the product declares, "${resolvedLine(inverse)}", has to run on the same device: "${live.line}" at ${placeOf(live.pointer)} is not undone yet`,'fail',{cleanup_for:live.pointer,inverse,before:operation.pointer,missing_count:1});
  }
 }
 const configured=replay(main).reverse();
 if(undoneConfigurations)replay(parsed,true);
 const recreatedBy=(removal:typeof main[number])=>isRemoval(removal.identity!)&&main.find(later=>later.object===removal.object&&ordinal(later.pointer)>ordinal(removal.pointer)&&modifies(later.identity!)&&inverseProblem(later,{...removal,restore:undefined})===null&&inverseProblem(removal,{...later,restore:undefined})!==null);
 const clearsLater=(removal:typeof main[number])=>!!recreatedBy(removal);
 // An earlier configuration of the plan is its own to remove. Only an initial removal
 // could have discarded a pre-existing object. This observation never changes the pairing.
 if(priorRemovals)for(const operation of configured){
  const created=recreatedBy(operation);
  if(created&&!runnerRule(runner,created.object,created.line)&&!runnerRule(runner,operation.object,operation.line)&&!madeBefore(operation))priorRemovals.push(operation.pointer);
 }
 // Reverse order binds within one device: a device does not undo another's state, so the order between devices is free
 // sent line against the runner's prefix rules, first hit) needs none, and its explicit inverse is accepted wherever it
 // stands on that device, the runner tearing down whatever is left anyway; the case then undid it itself. Each other live
 // configuration, latest first, takes the device's next remaining cleanup step, which must be its declared inverse.
 const objects=[...new Set([...configured,...actual].sort((a,b)=>ordinal(a.pointer)-ordinal(b.pointer)).map(operation=>operation.object))];
 for(const object of objects){
  const own=actual.filter(step=>step.object===object),mine=configured.filter(operation=>operation.object===object);
  const taken=new Set<number>(),ordered:typeof mine=[],cleared:typeof mine=[],runnerOwned:RunnerCovered[]=[];
  for(const operation of mine){
   const rule=runnerRule(runner,operation.object,operation.line);
   const alternatives=alternativeInverses(operation.identity!,undefined,operation.segmentScope);
   if(!rule||alternatives.ambiguous||alternatives.identities.length){ordered.push(operation);continue;}
   const k=own.findIndex((step,index)=>!taken.has(index)&&inverseProblem(operation,step)===null);
   if(k>=0)taken.add(k);else{cleared.push(operation);runnerOwned.push({pointer:operation.pointer,object:operation.object,line:operation.line,...rule});}
  }
  // What could undo a command that the executor clears is not asked for, and does no harm. A removal has to take back one of them by its name: "no ssl certificate h 2" takes another certificate away.
  // Nor is what takes back here, by its name, a thing that the plan made on another device: a pair synchronises what one of them was given, and no command of the plan shows that. A command that takes something away there made nothing, also where
  // it is the other member of a pair: "feature on" on this device is no undo of "feature off", with which the plan ended there what it had begun. Where a command of this device is what it takes back, it is the undo of that one,
  // unless the plan has taken that back itself before the other device made it.
  // A command that the product gives no undo for is set back by the same command with another value; one that makes a thing makes another one so. "no X" takes back X also where a closer rule names another undo for it.
  const undoneBy=(operation:typeof main[number],step:typeof own[number])=>{
   const there={...step,object:operation.object},{path}=operation.identity!;
   return inverseProblem(operation,there)===null||takenBackBy(there,[operation],true).length>0||ownRemoved(there,[operation]).length>0
    ||step.identity!.path===path&&!pathSegments(path)!.some(word=>MAKING_WORDS.has(word))&&(!!productGivesNone(operation)||notLookedUp(operation))&&mayUndo(operation,there);
  };
  const peers=new Map<typeof own[number],typeof main[number]|undefined>();
  const madeElsewhere=(step:typeof own[number])=>{
   if(!peers.has(step)){
    const here=step.identity?main.filter(operation=>operation.object===object&&undoneBy(operation,step)):[],since=Math.max(-1,...here.map(operation=>endedBy.has(operation)?ordinal(endedBy.get(operation)!.pointer):Infinity));
    peers.set(step,step.identity?main.find(operation=>operation.object!==object&&ordinal(operation.pointer)>since&&!isRemoval(operation.identity!)&&!takers.has(operation)&&undoneBy(operation,step)):undefined);
   }
   return peers.get(step);
  };
  if(elsewhere)for(const step of own)if(madeElsewhere(step))elsewhere.add(step.pointer);
  const isSpare=(step:typeof own[number]|undefined)=>!!step?.identity&&(!isRemoval(step.identity)&&cleared.some(operation=>!!productGivesNone(operation)&&mayUndo(operation,step))||!!madeElsewhere(step));
  const tellPeer=(step:typeof own[number])=>{const made=madeElsewhere(step);if(made)undosOfPlan?.push({pointer:made.pointer,object:step.object,line:made.line,undo:step.line,undo_pointer:step.pointer,made_on:made.object});return !!made;};
  const rest:typeof own=[];
  for(const step of own.filter((_,index)=>!taken.has(index))){
   // An undo by hand that takes back by its name what the executor clears is as welcome as a declared one, and stands for no other command: "no ssl certificate h 1" beside "ssl import rootca h" is not the undo of that one.
   if(step.identity&&takenBackBy(step,cleared).length&&!takenBackBy(step,ordered).length)continue;
   const owned=runnerCleanupAction(runner,step.object,step.line),wanted=ordered.some(operation=>inverseProblem(operation,step)===null||!!productGivesNone(operation)&&mayUndo(operation,step));
   if(!wanted&&isSpare(step)){tellPeer(step);continue;}
   if(owned&&!wanted){
    const clearsText=owned.clears?.length?`，清理命令 ${owned.clears.map(c=>`“${c}”`).join('、')}`:'';
    const last=runner!.order?.tail.some(t=>t===step.line||owned.clears?.includes(t)),tailText=last?'，在清理的末尾执行':'';
    const by=`rule ${owned.rule+1}${owned.source_line!==null?`, ${runner!.source} line ${owned.source_line}`:''}, prefix "${owned.prefix}"${owned.clears?.length?`, clearing commands ${owned.clears.map(c=>`"${c}"`).join(', ')}`:''}${last?', run at the end of its cleanup':''}`;
    note(step.pointer,`清理段中的“${step.line}”不能放在撤销命令里：这一步由执行器在清理时做（规则 ${owned.rule+1}${owned.source_line!==null?`，${runner!.source} 第 ${owned.source_line} 行`:''}，前缀“${owned.prefix}”${clearsText}${tailText}），若用例过程本身需要执行则写成普通步骤；这里删掉这步（草稿里是 manual_cleanup_blocks）`,`"${step.line}" cannot stand among the undo commands: the executor does this by itself when it cleans up (${by}). Where the test itself needs the command, write it as an ordinary step; remove it here (manual_cleanup_blocks of a draft)`);
    continue;
   }
   rest.push(step);
  }
  type Written=typeof own[number];
  // A later command of the plan that sets the same thing again: what stays in the end is that one. It has the same arguments, and only a value out of a fixed list may be another one. Whether another number or text is a new value of the same
  // thing or names another thing, such as the certificate at another index, no program can say.
  const setAgain=(operation:typeof main[number])=>{
   const {path,parameters}=operation.identity!;
   return mine.slice(0,mine.indexOf(operation)).some(later=>sameSession(later,operation)&&later.identity!.path===path&&later.identity!.parameters.length===parameters.length
    &&parameters.every(parameter=>later.identity!.parameters.some(other=>other.position===parameter.position&&(valueOf(other)===valueOf(parameter)||parameter.type.catalog_type==='enum'&&other.type.catalog_type==='enum'))));
  };
  // The pairing asks this of the same two again and again.
  const answers=new Map<Written,Map<typeof main[number],boolean>>();
  const undoes=(operation:typeof main[number],step:Written|undefined)=>{
   if(step===undefined)return false;
   const known=answers.get(step)??new Map<typeof main[number],boolean>();answers.set(step,known);
   const answer=known.get(operation)??inverseProblem(operation,step)===null;known.set(operation,answer);return answer;
  };
  // The commands that an undo of the plan stands for.
  const given=new Set<typeof main[number]>();
  // In a case with actions in both scopes either kind of method is let through for an undo, and one that is right but for the session read as if it met all that is asked.
  const otherSession=(operation:typeof main[number],received:Written|undefined):{message:string;english:string}|null=>{
   const fits=(one:Written,line:typeof main[number])=>(({restore,...there})=>inverseProblem(line,{...there,restore})===null||!!productGivesNone(line)&&mayUndo(line,{...there,restore}))({...one,segmentScope:line.segmentScope,scopeKey:line.scopeKey});
   // One that a line of its own session needs is right where it is: only what is more there than the lines can take stands in the wrong session. The one that the refusal names as received is looked at first.
   const spare=(one:Written)=>{const lines=ordered.filter(line=>sameSession(one,line)&&fits(one,line));return rest.filter(other=>other.identity&&sameSession(other,one)&&lines.some(line=>fits(other,line))).length>lines.length||!lines.length;};
   const step=scopes==='both'?[...(received?[received]:[]),...rest].find(one=>one.identity&&one.object===operation.object&&!sameSession(one,operation)&&fits(one,operation)&&spare(one)):undefined;
   if(!step)return null;
   const zh=(inside:boolean)=>inside?'分区':'全局会话',en=(inside:boolean)=>inside?'in the partition':'in the global session';
   return {message:`。撤销命令要和它在同一个会话里：它在${zh(operation.segmentScope)}里发出，“${step.line}”写在了${zh(step.segmentScope)}里`,english:`. The undo has to be sent in the session of the line that it undoes: this line is sent ${en(operation.segmentScope)}, and ${JSON.stringify(step.line)} is given ${en(step.segmentScope)}`};
  };
  // A left-over step that is the declared inverse of a live configuration of the same device stands out of reverse order; only
  // one that undoes nothing still live there is without an executed command.
  const paired = new Map<Written, typeof main[number]>();
  const leftOver=(extra:Written)=>{
   if(tellPeer(extra))return;
   const byHand=ordered.filter(operation=>productGivesNone(operation)&&!given.has(operation)),undone=ordered.find(operation=>undoes(operation,extra))??byHand.find(operation=>mayUndo(operation,extra));
   // A removal may need a sequence to restore the same named object. Only a contiguous
   // continuation of a paired undo in the same session can belong to that restoration.
   const previous = rest[rest.indexOf(extra) - 1], original = previous && paired.get(previous);
   const name = original && objectOf(original.identity!);
   if (!undone && original && name && isRemoval(original.identity!) && sameSession(original, extra) &&
       ordinal(previous.pointer) + 1 === ordinal(extra.pointer) && previous.line !== extra.line &&
       objectOf(previous.identity!) === name && extra.identity && !isRemoval(extra.identity) && objectOf(extra.identity) === name) {
    paired.set(extra, original);
    undosOfPlan?.push({pointer:original.pointer, object, line:original.line, undo:extra.line, undo_pointer:extra.pointer});
    return;
   }
   const others=undone?[]:byHand.slice(0,5).map(operation=>({line:operation.line,...acceptedUndo(operation)})),more=byHand.length>5?byHand.length-5:0;
   const forThese=others.length?{message:`；自动化用例自己给出的撤销命令，只用在产品没有给出的这些命令上：${others.map(({line,message})=>`“${line}”${message&&`（撤销命令的${message.replace(/，$/,'')}）`}`).join('、')}${more?`，另有 ${more} 条`:''}`,
    english:`. An undo that the plan gives itself is taken for a command that the product gives none for: ${others.map(({line,english})=>`${JSON.stringify(line)}${english&&` (one that ${english.replace(/,? and $/,'')})`}`).join('; ')}${more?`; and ${more} more`:''}`}:{message:'',english:''};
   note(extra.pointer,undone?`清理步骤是第 ${ordinal(undone.pointer)+1} 步配置“${undone.line}”的撤销命令，但不在同一设备的逆序位置：同一设备上后执行的配置先清理`:'清理段含没有对应执行命令的额外配置操作'+(extra.line?`：“${extra.line}”不是本设备任何配置的声明撤销命令`:'')+(runnerOwned.length?`；本设备 ${runnerOwned.length} 条配置由执行器自己清理，不用写清理，删掉这步`:'')+forThese.message,
    undone?`this cleanup undoes "${undone.line}" at ${placeOf(undone.pointer)}, but not at its place in reverse order: on one device, what was configured later is cleaned up first`:'the cleanup has a further configuring command that matches no command the plan runs'+(extra.line?`: "${extra.line}" is not the declared undo command of any configuration of this device`:'')+(runnerOwned.length?`; the executor itself cleans up ${runnerOwned.length} configuring command(s) of this device, which need no cleanup in the plan: remove this step`:'')+forThese.english);
  };
  // A command that neither a rule of the executor covers nor the product gives an undo for has one in the plan (decisions 112 and 414): whether something goes with the object that it is set on, no program can say. Two leave nothing to undo, by
  // what the plan itself does: a command that the plan repeats behind it, for the undo of the last one is that of both, and a removal from an object that the plan had made, which the environment never had. A third is `clearsLater`: a removal of what
  // the plan makes behind it, which clears the way.
  const needsNone=(operation:typeof main[number])=>isRemoval(operation.identity!)?madeBefore(operation):productGivesNone(operation)!==null&&setAgain(operation);
  // Which command an undo of the plan stands for, where the product gives that one none. Taken for the first one that it could be for, an undo that the plan gave for a removal stood for a setting behind it that needs none, and the removal was
  // refused for want of an undo. So each undo goes to one command, in this order, and each command that has to have one gets one; where that can be done in several ways, an undo goes to the command that it has the most words in common with.
  const settledHere=main.filter(other=>other.object===object&&modifies(other.identity!)&&!ordered.includes(other)),spareFrom=new Map<Written,boolean[]>();
  const free=(step:Written,n:number)=>{
   let from=spareFrom.get(step);
   if(!from){
    let left=rest.filter(other=>other.line===step.line).length-settledHere.filter(other=>undoes(other,step)).length;from=[];
    for(let k=ordered.length-1;k>=0;k--){from[k]=left>0;if(undoes(ordered[k],step))left--;}
    spareFrom.set(step,from);
   }
   return from[n];
  };
  const could=(operation:typeof main[number],n:number,step:Written|undefined)=>step!==undefined&&!!productGivesNone(operation)&&mayUndo(operation,step)&&free(step,n);
  // Of two commands of one name the arguments tell which it is, as the index of a certificate does. The names go first whatever the arguments are: "ssl settings protocol h x" sets the protocol back, also where another command has h and x.
  const common=(operation:typeof main[number],step:Written)=>{const {path,parameters}=operation.identity!,words=pathSegments(path)!;return pathSegments(step.identity!.path)!.filter(word=>words.includes(word)).length*10_000+parameters.filter(parameter=>names(step.identity!,valueOf(parameter))).length;};
  const ways=new Map<string,number>();
  const way=(n:number,at:number):number=>{
   const operation=ordered[n],step=rest[at],key=n+':'+at,known=ways.get(key);if(known!==undefined)return known;
   const over=isSpare(step)?way(n,at+1):-1;if(!operation){const end=step?over:0;ways.set(key,end);return end;}
   const none=productGivesNone(operation),own=undoes(operation,step),alone=own||clearsLater(operation);
   const without=alone||needsNone(operation)?way(n+1,own?at+1:at):-1,taken=!own&&could(operation,n,step)?way(n+1,at+1):-1,most=Math.max(without,taken<0?-1:taken+common(operation,step!),over);
   ways.set(key,most);return most;
  };
  const settled=!proposed&&way(0,0)>=0;
  // The same where some command has no undo, or some undo no command: as few as can be are left over, and of the commands that could be the one without, it is the one that the undos are least like.
  const MISSING=1e12,EXTRA=1e10,worth=new Map<string,number>();
  const best=(n:number,at:number):number=>{
   const operation=ordered[n],step=rest[at],key=n+':'+at,known=worth.get(key);if(known!==undefined)return known;
   const over=step?best(n,at+1)-(isSpare(step)?0:EXTRA):-Infinity;if(!operation){const end=step?over:0;worth.set(key,end);return end;}
   const own=undoes(operation,step),most=Math.max(over,own?best(n+1,at+1):-Infinity,!own&&could(operation,n,step)?best(n+1,at+1)+common(operation,step!):-Infinity,best(n+1,at)-(clearsLater(operation)||needsNone(operation)?0:MISSING));
   worth.set(key,most);return most;
  };
  const placed=new Set<Written>(),byHand:Array<{operation:typeof main[number];step:Written;told:UndoOfPlan}>=[];let next=0;
  for(const [n,operation]of ordered.entries()){
   const none=productGivesNone(operation),early=clearsLater(operation),needs_none=needsNone(operation);
   // A step that is spare is passed over where no other way of pairing the undos is as good.
   const withThis=()=>{const own=undoes(operation,rest[next]),free=own||early||needsNone(operation)?way(n+1,own?next+1:next):-1,by=could(operation,n,rest[next])?way(n+1,next+1):-1;return Math.max(free,by<0?-1:by+common(operation,rest[next]!));};
   while(settled&&isSpare(rest[next])&&withThis()<way(n,next)){tellPeer(rest[next]);placed.add(rest[next++]);}
   if(undoes(operation,rest[next])){paired.set(rest[next],operation);if(none)undosOfPlan?.push({pointer:operation.pointer,object:operation.object,line:operation.line,undo:rest[next].line,undo_pointer:rest[next].pointer});placed.add(rest[next++]);continue;}
   // A removal ahead of the setting that it clears the way for is asked for no undo. One that the plan gives is taken: it brings back what the environment had.
   if((early||needs_none)&&proposed){proposed.set(operation.pointer,{no_undo:'',forms:[],needs_none:true});continue;}
   // Where something is missing: whether a later command has the undo that stands here, and this one is the one without.
   const kept=!settled&&!proposed&&rest[next]!==undefined&&best(n+1,next)>best(n+1,next+1)-(isSpare(rest[next])?0:EXTRA);
   if(could(operation,n,rest[next])&&(!settled&&best(n+1,next+1)+common(operation,rest[next])>=best(n+1,next)-(needs_none||early?0:MISSING)||settled&&way(n+1,next+1)>=0&&way(n+1,next+1)+common(operation,rest[next])===way(n,next))){const told={pointer:operation.pointer,object:operation.object,line:operation.line,undo:rest[next].line,undo_pointer:rest[next].pointer};given.add(operation);paired.set(rest[next],operation);undosOfPlan?.push(told);byHand.push({operation,step:rest[next],told});placed.add(rest[next++]);continue;}
   const byPlan=none!==null;
   if(needs_none||early)continue;
   if(proposed){
    // With no written cleanup, only a single fully parsed inverse is an automatic choice.
    const identity=operation.identity!,alternatives=alternativeInverses(identity,undefined,operation.segmentScope);
    let candidate=alternatives.ambiguous?undefined:alternatives.identities[0],forms:string[]=[];
    if(!candidate&&!alternatives.ambiguous){
     const rule=sourceRule(identity);
     if(rule){
      const choices=prefixInverses(identity,inversePath(identity,rule),rule,undefined,operation.segmentScope);
      if(choices.size===1)candidate=choices.values().next().value;else forms=[...choices.values()].map(resolvedLine);
     }
    }
    proposed.set(operation.pointer,candidate&&modifies(candidate)?candidate:{no_undo:inverseProblem(operation,undefined)?.english??'no undo command is known for it',forms});
    continue;
   }
   // An undo command that is missing, or one too many, moves none of the others from its place, and all of them can be there and only their order be wrong: told that three commands had no cleanup, a writer read the
   // source of this check to find out what it lacked.
   const undo=rest.find(step=>!placed.has(step)&&undoes(operation,step)),at=undo?rest.indexOf(undo):-1,isLater=(step:Written|undefined)=>ordered.slice(n+1).some(later=>undoes(later,step));
   while(next<at&&!isLater(rest[next]))leftOver(rest[next++]);
   if(undo&&next===at){placed.add(undo);next++;continue;}
   // For one that the product gives none for the plan may have given the undo of another command: of a later one, which then has its own behind it, or of one that the executor clears.
   const theirs=ordered.slice(n+1).find(later=>undoes(later,rest[next])),lacks=!undo&&(kept||!!theirs&&!(byPlan&&rest.slice(next+1).some(step=>undoes(theirs,step))));
   const problem=inverseProblem(operation,!lacks&&rest[next]||(byPlan?[...taken].map(k=>own[k]).find(step=>mayUndo(operation,step)):undefined));
   if(undo)note(operation.pointer,`配置命令“${operation.line}”的撤销命令“${undo.line}”写了，但不在逆序的位置：同一台设备上，后执行的配置先撤销`,`the undo "${undo.line}" of "${operation.line}" is written, but not at its place: on one device, what was configured later is undone first`,'fail',problem?.obligation);
   else if(problem){const place=otherSession(operation,lacks?undefined:rest[next]);note(problem.pointer,problem.message+(place?.message??''),problem.english+(place?.english??''),problem.verdict,problem.obligation);}
   if(!lacks)next++;
  }
  // The undos were paired in the order in which they stand. Where two of them stand the other way round, each is told for the command that it has more in common with.
  for(const [at,one]of byHand.entries())for(const other of byHand.slice(at+1))if(mayUndo(one.operation,other.step)&&mayUndo(other.operation,one.step)&&common(one.operation,other.step)+common(other.operation,one.step)>common(one.operation,one.step)+common(other.operation,other.step)){
   [one.step,other.step]=[other.step,one.step];for(const {step,told}of [one,other])Object.assign(told,{undo:step.line,undo_pointer:step.pointer});
  }
  for(const extra of rest.slice(next))if(!isSpare(extra)||madeElsewhere(extra))leftOver(extra);
  covered?.push(...runnerOwned);
 }
 return gaps;
}
