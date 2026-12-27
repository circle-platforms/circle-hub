import {quoteMatches} from './quote.ts';
import {ENTRY_HEADING,nodeLines,type EntryText} from './generated/skills/command-tools/command-check/knowledge-text.ts';
import type {LockedTree} from './generated/skills/command-tools/command-check/catalog-selection.ts';
import {LISTED_LIMIT,PLAN_DATA,refusalEnglish} from './refusal-form.ts';
import {isRecord,type Outcome} from './text.ts';
import {branchNotesOf} from './branch-notes.ts';
import {MAX_FRAGMENT_BYTES,specificationTexts} from './bound-specifications.ts';
import type {QuotePlace} from './subject.ts';
import type {FragmentRead} from '../../../../contracts/generated/vocabulary.ts';

type Row={[key:string]:any};
export const QUOTE_MISMATCH='QUOTE_MISMATCH';

const MAX_REFERENCE_LENGTH=8192;
const MAX_SEGMENTS=256;
const NEVER_RAW_BMP='\\u0000-\\u0020\\u007F-\\u00A0\\u00AD\\u0600-\\u0605\\u061C\\u06DD\\u070F\\u0890-\\u0891\\u08E2\\u1680\\u180E\\u2000-\\u200F\\u2028-\\u202F\\u205F-\\u2064\\u2066-\\u206F\\u3000\\uFEFF\\uFFF9-\\uFFFB';
const NEVER_RAW=/[\p{Cc}\p{Cf}\p{Z}\uD800-\uDFFF]/u;
const charOf=(structural:string):string=>`(?:[^%${structural}${NEVER_RAW_BMP}]|%[0-9A-F]{2})`;
const HEX64='[0-9a-f]{64}';
const DIGEST=new RegExp(`^${HEX64}$`);
const SELECTOR=`${charOf('/:')}+(?:/${charOf('/:')}+)*`;
const PATH=`/(?:${charOf('/@')}+(?:/${charOf('/@')}+)*)?`;
const POINTER=`(?:/(?:[^%~/#${NEVER_RAW_BMP}]|%[0-9A-F]{2}|~[01])*)+`;
const PARSER='[a-z][a-z0-9_.-]{0,63}@(?:0|[1-9][0-9]{0,8})',DECIMAL='(?:0|[1-9][0-9]{0,15})';
const URI=new RegExp(`^(?:src:${HEX64}(?:/${PARSER}/${SELECTOR}(?::${DECIMAL}-${DECIMAL})?)?|tree:${HEX64}${PATH}(?:@${HEX64})?|entry:${HEX64}|rec:${HEX64}(?:#${POINTER})?)$`);
export function isReferenceUri(value:unknown):value is string{
 if(typeof value!=='string'||value.length>MAX_REFERENCE_LENGTH||!URI.test(value)||NEVER_RAW.test(value))return false;
 const range=/^src:[0-9a-f]{64}\/[^:]*:([0-9]{1,16})-([0-9]{1,16})$/.exec(value);
 return !range||BigInt(range[1]!)<BigInt(range[2]!);
}
const ENCODER=new TextEncoder(),STRICT_UTF8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const mustEscape=(character:string):boolean=>/^[%\p{Cc}\p{Cf}\p{Z}]$/u.test(character)||character==='/'||character==='@';
function segmentOf(text:string):string|null{
 let out='';
 for(let at=0;at<text.length;){
  if(text.charCodeAt(at)!==0x25){const character=String.fromCodePoint(text.codePointAt(at)!);out+=character;at+=character.length;continue;}
  const bytes:number[]=[];
  while(at<text.length&&text.charCodeAt(at)===0x25){const pair=text.slice(at+1,at+3);if(!/^[0-9A-F]{2}$/.test(pair))return null;bytes.push(Number.parseInt(pair,16));at+=3;}
  try{out+=STRICT_UTF8.decode(Uint8Array.from(bytes));}catch{return null;}
 }
 return out;
}
function escaped(value:string):string|null{
 let out='';
 for(const character of value){
  const code=character.codePointAt(0)!;
  if(code>=0xd800&&code<=0xdfff)return null;
  if(mustEscape(character))for(const byte of ENCODER.encode(character))out+='%'+byte.toString(16).toUpperCase().padStart(2,'0');else out+=character;
 }
 return out;
}
export interface TreeAddress {root:string;path:string;entry:string|null}
export function treeAddress(reference:string):TreeAddress|null{
 if(!reference.startsWith('tree:')||reference.length>MAX_REFERENCE_LENGTH)return null;
 const root=reference.slice(5,69),tail=reference.slice(69);
 if(!DIGEST.test(root)||!tail.startsWith('/'))return null;
 const at=tail.indexOf('@'),path=at<0?tail:tail.slice(0,at);
 if(path!=='/'){
  if(path.endsWith('/'))return null;
  const parts=path.slice(1).split('/');
  if(parts.length>MAX_SEGMENTS)return null;
  for(const part of parts){const decoded=part===''?null:segmentOf(part);if(decoded===null||escaped(decoded)!==part)return null;}
 }
 if(at<0)return {root,path,entry:null};
 const entry=tail.slice(at+1);
 return DIGEST.test(entry)?{root,path,entry}:null;
}

/** The texts that the run holds: those of its items, and with its `objects` (loadRunLoweringInputs) those of the specifications that it is bound to. */
export function frozenSourceTexts(run:Record<string,unknown>,objects?:Readonly<Record<string,unknown>>):Map<string,string>{
 const texts=new Map<string,string>();
 for(const item of Array.isArray(run.items)?run.items:[]){
  const fields=isRecord(item)&&isRecord(item.fields)?item.fields:{};
  for(const node of Array.isArray(fields.expected_nodes)?fields.expected_nodes:[])if(isRecord(node)&&typeof node.reference==='string'){
   if(typeof node.text==='string')texts.set(node.reference,node.text);
   if(node.declaration!==undefined)texts.set(node.reference+'/@assertion',JSON.stringify(node.declaration));
  }
  // A cell of the source may have several sentences, each an atom with the reference of the cell. What can be quoted there is all of them: with the last one alone every quote of another was refused.
  // The one sentence of a cell is its text as the case has it: a cell may begin with a blank line that belongs to no sentence.
  const cells=new Map<string,string[]>();
  for(const atom of Array.isArray(fields.source_atoms)?fields.source_atoms:[])if(isRecord(atom)&&typeof atom.reference==='string'&&typeof atom.text==='string')cells.set(atom.reference,[...cells.get(atom.reference)??[],atom.text]);
  for(const [reference,parts] of cells)if(parts.length===1||!texts.has(reference))texts.set(reference,parts.join(''));
  for(const note of branchNotesOf(fields))texts.set(note.reference,note.text);
 }
 return new Map([...texts,...specificationTexts(run,objects)]);
}
/** originals: the digests of the originals that the run is bound to, where its sources are known. */
export interface QuoteView {root:string|null;tree?:LockedTree;texts:ReadonlyMap<string,string>;originals?:ReadonlySet<string>}
export function frozenQuoteView(run:Record<string,unknown>,tree?:LockedTree,objects?:Readonly<Record<string,unknown>>):QuoteView{
 return {root:typeof run.root==='string'?run.root:null,...(tree!==undefined?{tree}:{}),texts:frozenSourceTexts(run,objects),
  ...(Array.isArray(run.sources)?{originals:new Set(run.sources.flatMap(source=>/^src:([0-9a-f]{64})/.exec(isRecord(source)?String(source.reference):'')?.[1]??[]))}:{})};
}
type Read={text:string}|{refusal:Refusal}|{unread:string};
function read(reference:string,view:QuoteView):Read{
 if(!isReferenceUri(reference))return {refusal:'malformed'};
 if(reference.startsWith('entry:'))return {refusal:'entry_unaddressed'};
 if(!reference.startsWith('tree:')){
  const text=view.texts.get(reference);
  if(text!==undefined)return {text};
  // The Hub reads an original only where the run is bound to it, and refuses the whole hand-in for one quote of another: left unread here, it would be found when the plans of a batch go in together.
  return reference.startsWith('src:')&&view.originals?.has(reference.slice(4,68))===false?{refusal:'not_bound'}:{unread:'the text of this fragment or record is not in the frozen run'};
 }
 const address=treeAddress(reference);
 if(address===null)return {refusal:'malformed'};
 const tree=view.tree;
 if(tree===undefined)return {unread:'knowledge/nodes.jsonl of the frozen root is missing'};
 // Another root than the one the run locked (its product-wide root, or the root of another run): the Hub reads such a reference at the same
 // path of the roots the run locked (B03 R[10]); this machine holds the tree of the versioned root only and does not judge it.
 if(address.root!==tree.root)return {unread:'the reference names another root than the downloaded tree'};
 const node=tree.nodes.get(address.path);
 if(node===undefined)return {refusal:'no_fragment'};
 const entries=node.entries as Row[];
 let text:string;
 if(address.entry!==null){
  const found=entries.find(row=>row.entry===address.entry);
  if(found===undefined)return address.path==='/'?{unread:'an entry that no node holds is not in the download'}:{refusal:'no_fragment'};
  if(typeof found.statement!=='string')return {unread:'the downloaded entry has no text'};
  text=found.statement;
 }else text=entries.length>0?entries.map(row=>String(row.statement)).join('\n\n'):(node.children as Row[]).map(child=>String(child.name)).join('\n');
 return Buffer.byteLength(text,'utf8')>MAX_FRAGMENT_BYTES?{refusal:'too_large'}:{text};
}

export function quoteText(reference: string, view: QuoteView): string | undefined {
 const fragment = read(reference, view);
 return 'text' in fragment ? fragment.text : undefined;
}

export interface EntrySpan {file:string;from:number;to:number}
function spanOf(tree:LockedTree,node:Row,entry:Row):EntrySpan|null{
 const at=tree.blocks?.().get(String(node.path));
 if(at===undefined)return null;
 const elements=nodeLines(String(node.path),(node.children as Row[]).map(child=>String(child.name)),node.entries as EntryText[]),heading=`${ENTRY_HEADING}${entry.reference}`;
 let line=at.line;
 for(const [index,element] of elements.entries()){
  const size=element.split('\n').length;
  if(element.startsWith(heading))return {file:at.file,from:line,to:line+size-1+(index+1<elements.length?elements[index+1]!.split('\n').length:0)};
  line+=size;
 }
 return null;
}
const named=(reference:string,span:EntrySpan|null):string=>span===null?reference:`${reference} (knowledge/${span.file} ${span.to>span.from?`lines ${span.from}-${span.to}`:`line ${span.from}`})`;
const blank=(text:string):boolean=>!/[^\p{White_Space}]/u.test(text);

interface Holders {total:number;names:string[]}
function holders(text:string,view:QuoteView,citedPath:string|null):Holders{
 if(blank(text))return {total:0,names:[]};
 const tree=view.tree,found:Array<{reference:string;path:string}>=[];
 if(tree!==undefined)for(const [path,node] of tree.nodes)for(const entry of node.entries as Row[])if(typeof entry.statement==='string'&&typeof entry.reference==='string'&&quoteMatches(entry.statement,text))found.push({reference:entry.reference,path});
 found.sort((a,b)=>Number(b.path===citedPath)-Number(a.path===citedPath));
 const names=found.map((row,index)=>{
  if(index>=LISTED_LIMIT||tree===undefined)return row.reference;
  const node=tree.nodes.get(row.path)!,entry=(node.entries as Row[]).find(value=>value.reference===row.reference);
  return named(row.reference,entry===undefined?null:spanOf(tree,node,entry));
 });
 for(const [reference,held] of view.texts)if(!reference.endsWith('/@assertion')&&quoteMatches(held,text))names.push(reference);
 return {total:names.length,names};
}

const quoted=(value:string):string=>{const characters=[...value];return `"${characters.length>80?`${characters.slice(0,80).join('')}…`:value}"`;};
// The rule of the Hub core (quote@1) run on the machine of the writer: only the self-check of a plan calls it, so its messages are for a model. The Hub says the same in its own Chinese words.
const REFUSAL_WORDS={
 malformed:'the reference is not in one of the forms src:<digest>, tree:<root>/<path>@<entry> and rec:<record>#/<field>',
 not_bound:'the reference names an original that this run is not bound to',
 entry_unaddressed:'an entry: reference alone is no ground for a quote',
 no_fragment:'the reference leads to no fragment',
 too_large:'the fragment the reference leads to is over the size limit',
} as const satisfies Partial<Record<FragmentRead,string>>;
export type Refusal=keyof typeof REFUSAL_WORDS;
const COPY_REFERENCE=`copy the reference as it stands behind "${ENTRY_HEADING.trim()}" in the heading of the entry in the manual or in knowledge/commands.txt, a blank in its path as %20`;
const nowhere=(from:string):string=>`copy the sentence word for word from ${from}, not reworded, joined or shortened, or quote another one: as it is written here it stands nowhere in the download (the entries of the tree and the texts that the run holds were searched)`;
const NOWHERE=nowhere('the frozen knowledge (the manual and knowledge/commands.txt)');
function nextStep(kind:Refusal|'mismatch',text:string,held:Holders,reference:string):string{
 const there=held.total===1?`the sentence stands at ${held.names[0]}; set reference to that`:held.total>1?`the sentence stands at the ${held.total} places allowed above; set reference to one of them (those of the node you cite come first)`:null;
 switch(kind){
  case 'mismatch':return blank(text)?'copy one sentence of the knowledge word for word; a quote is not empty or blank':there??(reference.startsWith('tree:')?NOWHERE:nowhere('the text of that reference'));
  case 'malformed':return `${COPY_REFERENCE}; ${there??NOWHERE}`;
  case 'entry_unaddressed':return `write it as tree:<root>/<path>@<entry>; ${there??NOWHERE}`;
  case 'not_bound':
  case 'no_fragment':return there??NOWHERE;
  case 'too_large':return `cite a smaller fragment; ${there??NOWHERE}`;
 }
}

export interface QuoteVerdicts {outcomes:Outcome[];unread:Array<{place:string;reference:string;why:string;frozen?:true}>}
export function quoteVerdicts(item:string,places:readonly QuotePlace[],view:QuoteView):QuoteVerdicts{
 const outcomes:Outcome[]=[],unread:QuoteVerdicts['unread']=[],memo=new Map<string,Holders>();
 for(const {quote:{reference,text},place,frozen} of places){
  if(frozen===true){unread.push({place,reference,why:'an expected result the frozen item declares itself, not written in the plan; its source is not here',frozen:true});continue;}
  const got=read(reference,view);
  if('unread' in got){unread.push({place,reference,why:got.unread});continue;}
  const base={grounds:[reference],tier:'blocking' as const,item};
  if('text' in got&&quoteMatches(got.text,text)){
   outcomes.push({verdict:'pass',statement:`the cited fragment has the quote ${quoted(text)} word for word`,...base,pointer:`/data${place}/text`,data:{quote:text,reference}});
   continue;
  }
  const kind:Refusal|'mismatch'='refusal' in got?got.refusal:'mismatch';
  const cited=treeAddress(reference),citedPath=cited!==null&&cited.root===view.root?cited.path:null,key=`${citedPath??''}\0${text}`;
  let held=memo.get(key);if(held===undefined){held=holders(text,view,citedPath);memo.set(key,held);}
  const field=kind!=='mismatch'||held.total>0?'reference':'text';
  const english=refusalEnglish({
   what:'refusal' in got?REFUSAL_WORDS[got.refusal]:blank(text)?'the quote is empty':`the quote ${quoted(text)} does not stand in the fragment it cites`,
   place:`${PLAN_DATA}${place}/${field}`,...(field==='reference'?{seen:reference}:{}),
   ...('text' in got?{also:[`The fragment ${field==='text'?`${reference} `:''}reads ${quoted(got.text)}`]}:{}),
   ...(held.total>1?{allowed:held.names}:{}),
   next:nextStep(kind,text,held,reference),
  });
  outcomes.push({verdict:'fail',code:QUOTE_MISMATCH,statement:english,...base,pointer:`/data${place}/${field}`,data:{quote:text,reference,why:kind,english}});
 }
 return {outcomes,unread};
}
