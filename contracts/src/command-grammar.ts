// Exact complete command grammar shared by Hub-executed package checks. No prose extraction, folding or inferred types.
import type {CatalogParam,CatalogSignature} from './tables.ts';
import type {CommandParseStatus} from '../generated/vocabulary.ts';
export type CommandDefinition = { declarations?:Record<string,{selector:string;parameters:Array<{name:string;selector:string}>}>; path: string; words: readonly string[]; signatures: readonly CatalogSignature[] };
export type GrammarNode = { children: Map<string, GrammarNode>; path: string | null; signatures?: readonly CatalogSignature[] };
export type CommandGrammar = { root: GrammarNode; size: number; heads: string[]; definitions?:readonly CommandDefinition[]; tree_root?:string };
export type CommandLexer = {
  quote_chars: readonly ('"' | "'")[];
  backslash_escape: boolean;
  quoted_native_types?: readonly string[];
  argtracking_native_types?: readonly string[];
  unquoted_native_patterns?: Readonly<Record<string, { readonly global: string; readonly segment?: string }>>;
  untracked_unquoted_forbid_patterns?: Readonly<Record<string, readonly string[]>>;
};
export type CommandGrammarOptions = { lexer?: CommandLexer; segmentScope?: boolean };
/** One refusal for its two readers: message for the people who read the Hub, english for the model that wrote the line. */
export type Refusal = { message: string; english: string };
/** Several refusals of one line as one; null for none. */
export const joinRefusals = (refusals: readonly Refusal[]): Refusal | null => refusals.length ? { message: refusals.map((row) => row.message).join('；'), english: refusals.map((row) => row.english).join('; ') } : null;
const node = (): GrammarNode => ({children:new Map(),path:null,signatures:[]});
type Token = {value:string;quoted:boolean;raw:string};

const regexCache = new Map<string, RegExp | null>();
function compileRegex(pattern: string): RegExp | null {
  if (regexCache.has(pattern)) return regexCache.get(pattern)!;
  if (regexCache.size > 256) regexCache.clear();
  let re: RegExp | null = null;
  try { re = new RegExp(pattern, 'u'); } catch { re = null; }
  regexCache.set(pattern, re);
  return re;
}

/** Complete lexical analysis, preserving whether a token is an argument literal. */
export function commandTokens(text:string,lexer?:CommandLexer):Token[]|null {
  if(text.length>2000)return null;
  const out:Token[]=[];
  if(!lexer){
    for(let at=0;at<text.length;){
      if(text[at]===' '||text[at]==='\t'){at++;continue;}
      if(text[at]==='\r'||text[at]==='\n'||text.charCodeAt(at)===0)return null;
      const start=at;
      const quoted=text[at]==='"'||text[at]==="'";let value='';
      if(quoted){
        const quote=text[at++];let closed=false;
        while(at<text.length){const c=text[at++];if(c==='\r'||c==='\n'||c.charCodeAt(0)===0)return null;if(c===quote){closed=true;break;}if(c==='\\'){if(text[at]!==quote&&text[at]!=='\\')return null;value+=text[at++];}else value+=c;}
        if(!closed||at<text.length&&text[at]!==' '&&text[at]!=='\t')return null;
      }else while(at<text.length&&text[at]!==' '&&text[at]!=='\t'){if(text[at]==='\r'||text[at]==='\n'||text.charCodeAt(at)===0)return null;value+=text[at++];}
      out.push({value,quoted,raw:text.slice(start,at)});if(out.length>320)return null;
    }
    return out;
  }
  const allowedQuotes=new Set<string>(lexer.quote_chars);
  for(let at=0;at<text.length;){
    if(text[at]===' '||text[at]==='\t'){at++;continue;}
    if(text[at]==='\r'||text[at]==='\n'||text.charCodeAt(at)===0)return null;
    const start=at;
    const ch=text[at];
    const quoted=allowedQuotes.has(ch);
    let value='';
    if(quoted){
      const quote=text[at++];let closed=false;
      while(at<text.length){
        const c=text[at++];
        if(c==='\r'||c==='\n'||c.charCodeAt(0)===0)return null;
        if(c===quote){closed=true;break;}
        if(lexer.backslash_escape&&c==='\\'){
          if(text[at]!==quote&&text[at]!=='\\')return null;
          value+=text[at++];
        }else value+=c;
      }
      if(!closed||(at<text.length&&text[at]!==' '&&text[at]!=='\t'))return null;
    }else if(ch==='"'||ch==="'"){
      return null;
    }else{
      while(at<text.length&&text[at]!==' '&&text[at]!=='\t'){
        const c=text[at];
        if(c==='\r'||c==='\n'||c.charCodeAt(0)===0||c==='"'||c==="'")return null;
        value+=text[at++];
      }
    }
    out.push({value,quoted,raw:text.slice(start,at)});if(out.length>320)return null;
  }
  return out;
}

function diagnoseLexicalError(text:string,lexer:CommandLexer):Refusal|null {
  if(!text.trim()||text.length>2000)return null;
  const allowedQuotes=new Set<string>(lexer.quote_chars);
  const allowedLabel=lexer.quote_chars.join('、'),allowedEnglish=lexer.quote_chars.join(' or ');
  const notOneLine:Refusal={message:'命令词法不允许换行或空字符',english:'a command holds no line break and no NUL character'};
  let count=0;
  for(let at=0;at<text.length;){
    if(text[at]===' '||text[at]==='\t'){at++;continue;}
    if(text[at]==='\r'||text[at]==='\n'||text.charCodeAt(at)===0)return notOneLine;
    const ch=text[at];
    if(allowedQuotes.has(ch)){
      const quote=text[at++];let closed=false;let prev='';
      while(at<text.length){
        const c=text[at++];
        if(c==='\r'||c==='\n'||c.charCodeAt(0)===0)return notOneLine;
        if(c===quote){closed=true;break;}
        if(lexer.backslash_escape&&c==='\\'){
          if(text[at]!==quote&&text[at]!=='\\')return {message:`引号内反斜杠仅允许转义 ${quote} 或 \\`,english:`inside quotes a backslash escapes only ${quote} or \\`};
          prev=text[at++];
        }else prev=c;
      }
      if(!closed)return {message:`命令词法引号未闭合（收到未成对的 ${quote}）`,english:`a quote is not closed (an unpaired ${quote})`};
      if(at<text.length&&text[at]!==' '&&text[at]!=='\t'){
        if(!lexer.backslash_escape&&prev==='\\')return {message:`产品词法不支持引号内反斜杠转义（backslash_escape=false），\\ 后的 ${quote} 直接闭合了引号并紧接后续字符`,english:`this product has no backslash escape inside quotes (backslash_escape=false): the ${quote} after the \\ closes them, and more characters follow it at once`};
        return {message:`闭合引号 ${quote} 后必须跟空白或行尾`,english:`a closing ${quote} is followed by a blank or by the end of the line`};
      }
    }else if(ch==='"'||ch==="'"){
      return {message:`命令词法禁止使用引号 ${ch}（本产品仅允许 ${allowedLabel} 包裹引号参数）`,english:`the quote ${ch} is not allowed (this product encloses a quoted argument only in ${allowedEnglish})`};
    }else{
      while(at<text.length&&text[at]!==' '&&text[at]!=='\t'){
        const c=text[at];
        if(c==='\r'||c==='\n'||c.charCodeAt(0)===0)return notOneLine;
        if(c==='"'||c==="'")return {message:`未加引号的参数词元中禁止出现引号字符 ${c}（如需包含引号或特殊字符请按产品词法使用 ${allowedLabel}）`,english:`an argument without quotes holds no quote character ${c} (to have quotes or special characters in it, enclose it in ${allowedEnglish})`};
        at++;
      }
    }
    count++;if(count>320)return null;
  }
  return null;
}

export function compileGrammar(definitions:readonly CommandDefinition[]):CommandGrammar {
  const root=node();const heads:string[]=[];let size=0;
  for(const definition of definitions){
    if(!definition.words.length||!definition.path||definition.words.some(w=>!w||commandTokens(w)?.length!==1))continue;
    let current=root;
    for(const word of definition.words){let next=current.children.get(word);if(!next){next=node();current.children.set(word,next);}current=next;}
    if(current.path!==null&&current.path!==definition.path)throw new Error('同一精确命令身份出现不同路径');
    if(current.path===null){size++;heads.push(definition.words.join(' '));}
    current.path=definition.path;current.signatures=[...(current.signatures??[]),...definition.signatures];
  }
  return {root,size,heads,definitions};
}
const digits=(value:string)=>value.length>0&&[...value].every(c=>c>='0'&&c<='9');
function ipv4(value:string):boolean {const parts=value.split('.');return parts.length===4&&parts.every(p=>digits(p)&&p.length<=3&&(p==='0'||p[0]!=='0')&&Number(p)<=255);}
function ipv6(value:string):boolean {
  if(value.includes('%')||value.includes(':::'))return false;
  const split=value.split('::');if(split.length>2)return false;
  const parts=value.split(':');let count=0;
  for(let i=0;i<parts.length;i++){
    const part=parts[i];if(!part)continue;
    if(part.includes('.')){if(i!==parts.length-1||!ipv4(part))return false;count+=2;}
    else {if(part.length>4||![...part].every(c=>'0123456789abcdefABCDEF'.includes(c)))return false;count++;}
  }
  return split.length===2?count<8:count===8&&!value.startsWith(':')&&!value.endsWith(':');
}
function hostname(value:string):boolean {
  const s=value.endsWith('.')?value.slice(0,-1):value;
  return s.length>0&&s.length<=253&&!ipv4(s)&&!ipv6(s)&&s.split('.').every(p=>p.length>0&&p.length<=63&&p[0]!=='-'&&p.at(-1)!=='-'&&[...p].every(c=>c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c==='-'));
}
export function lexerParamRefusal(signature:CatalogSignature,param:CatalogParam,token:Token,argPosition:number,options?:CommandGrammarOptions):Refusal|null {
  const lexer=options?.lexer;if(!lexer)return null;
  const nativeName=param.native_type?.name;if(!nativeName)return null;
  const where=`第 ${argPosition+1} 个参数 ${param.name}（原生类型 ${nativeName}）`,given=(how:string)=>`argument ${argPosition+1}, ${param.name} (native type ${nativeName}), is given ${how} quotes: ${token.raw}. `;
  const q=lexer.quote_chars[0]??'"';
  if(token.quoted){
    if(lexer.quoted_native_types!==undefined&&!lexer.quoted_native_types.includes(nativeName)){
      const types=lexer.quoted_native_types,allowed=types.length?types.join('、'):'无';
      return {message:`${where} 收到带引号的值 ${token.raw}，该原生类型不允许加引号（仅允许对 ${allowed} 加引号）；去掉引号直接写 ${token.value}`,
        english:`${given('with')}This native type takes no quotes (types that do: ${types.length?types.join(', '):'none'}); write ${token.value} without them`};
    }
    return null;
  }
  const patternSpec=lexer.unquoted_native_patterns?.[nativeName];
  if(patternSpec){
    const useSeg=options.segmentScope===true&&patternSpec.segment!==undefined;
    const pattern=useSeg?patternSpec.segment!:patternSpec.global;
    const re=compileRegex(pattern);
    if(!re||!re.test(token.value)){
      const canQuote=lexer.quoted_native_types===undefined||lexer.quoted_native_types.includes(nativeName);
      return {message:`${where} 收到未加引号的值 ${token.raw}，不符合${useSeg?'分区范围':'全局范围'}未加引号字符格式 ${pattern}${canQuote?`；请用 ${q}...${q} 包裹`:'（且该原生类型不允许加引号）'}`,
        english:`${given('without')}That does not match the pattern of values without quotes ${useSeg?'in a partition':'in the global scope'}, ${pattern}${canQuote?`; enclose it in ${q}...${q}`:' (and this native type takes no quotes)'}`};
    }
  }
  const forbid=lexer.untracked_unquoted_forbid_patterns?.[nativeName];
  if(forbid?.length){
    const hasArgTracking=Boolean(lexer.argtracking_native_types?.length&&signature.params.some(p=>p.native_type?.name!==undefined&&lexer.argtracking_native_types!.includes(p.native_type.name)));
    if(!hasArgTracking&&forbid.some(pat=>{const re=compileRegex(pat);return re!==null&&re.test(token.value);})){
      return {message:`${where} 收到未加引号的值 ${token.raw}，该命令签名不含参数跟踪类型，未加引号的该形态会被设备词法误判；请改用 ${q}${token.value}${q} 包裹`,
        english:`${given('without')}The signature of this command has no argument-tracking type, so the device misreads such a value without quotes; write ${q}${token.value}${q}`};
    }
  }
  return null;
}
function acceptsBase(param:CatalogParam,value:string):boolean {
  if(param.unchecked_constraints?.length)return false;
  const length=[...value].length;if(param.minLength!==undefined&&length<param.minLength||param.maxLength!==undefined&&length>param.maxLength)return false;
  switch(param.type){
    case 'string':return true;
    case 'keyword':return value===(param.keyword??param.name);
    case 'enum':return param.values?.includes(value)??false;
    case 'int':case 'port':{
      const s=value.startsWith('-')?value.slice(1):value;if(!digits(s))return false;
      const n=Number(value);return Number.isSafeInteger(n)&&(param.minimum===undefined||n>=param.minimum)&&(param.maximum===undefined||n<=param.maximum)&&(param.type!=='port'||n>=0&&n<=65535);
    }
    case 'ipv4':return ipv4(value);
    case 'ipv6':return ipv6(value);
    case 'hostname':return hostname(value);
    case 'ip_or_hostname':return ipv4(value)||ipv6(value)||hostname(value);
    case 'mask':{
      if(!ipv4(value))return false;const bits=value.split('.').map(p=>Number(p).toString(2).padStart(8,'0')).join('');let zero=false;for(const bit of bits){if(bit==='0')zero=true;else if(zero)return false;}return true;
    }
    default:return false;
  }
}
function accepts(param:CatalogParam,token:Token,signature?:CatalogSignature,argPosition=0,options?:CommandGrammarOptions):boolean {
  if(!acceptsBase(param,token.value))return false;
  if(signature&&options?.lexer&&lexerParamRefusal(signature,param,token,argPosition,options)!==null)return false;
  return true;
}
// Arguments are positional: a command that leaves one optional parameter out leaves out every optional one after it. Read otherwise, a filter
// written without the count before it passed here and was refused by the device (six cases of one compile, 2026-12-22).
function signatureMatches(signature:CatalogSignature,tokens:readonly Token[],allowUnchecked=false,options?:CommandGrammarOptions):boolean {
  if(!allowUnchecked && signature.params.some(param=>param.type===undefined))return false;
  const memo=new Map<string,boolean>();
  const walk=(p:number,t:number,left:boolean):boolean=>{
    const key=p+':'+t+':'+left;if(memo.has(key))return memo.get(key)!;
    const param=signature.params[p];
    const result=p===signature.params.length?t===tokens.length:(param.optional===true&&(allowUnchecked||param.default===undefined||!param.unchecked_constraints?.length)&&walk(p+1,t,true)||t<tokens.length&&!(left&&param.optional===true)&&(allowUnchecked&&(param.type===undefined||!!param.unchecked_constraints?.length)?param.type===undefined||accepts({...param,unchecked_constraints:undefined},tokens[t],signature,t,options):accepts(param,tokens[t],signature,t,options))&&walk(p+1,t+1,left));
    memo.set(key,result);return result;
  };
  return walk(0,0,false);
}
function diagnoseSignatureLexerRefusal(signatures:readonly CatalogSignature[]|undefined,tokens:readonly Token[],options:CommandGrammarOptions):Refusal|null {
  if(!options.lexer||!signatures?.length)return null;
  let best:Refusal[]|null=null;
  for(const signature of signatures){
    if(!signatureMatches(signature,tokens,false))continue;
    const memo=new Map<string,Refusal[]|null>();
    const solve=(p:number,t:number,left:boolean):Refusal[]|null=>{
      const key=p+':'+t+':'+left;if(memo.has(key))return memo.get(key)!;
      if(p===signature.params.length){const res=t===tokens.length?[]:null;memo.set(key,res);return res;}
      const param=signature.params[p];
      let chosen:Refusal[]|null=null;
      if(t<tokens.length&&!(left&&param.optional===true)&&acceptsBase(param,tokens[t].value)){
        const tail=solve(p+1,t+1,left);
        if(tail!==null){
          const own=lexerParamRefusal(signature,param,tokens[t],t,options);
          chosen=own?[own,...tail]:tail;
        }
      }
      if(param.optional===true&&(param.default===undefined||!param.unchecked_constraints?.length)){
        const skipped=solve(p+1,t,true);
        if(skipped!==null&&(chosen===null||skipped.length<chosen.length))chosen=skipped;
      }
      memo.set(key,chosen);return chosen;
    };
    const found=solve(0,0,false);
    if(found&&found.length&&(best===null||found.length<best.length))best=found;
  }
  return joinRefusals(best??[]);
}
/** The optional parameter a line left out although it wrote a later optional one, said so that the line can be corrected. */
function leftOutRefusal(signatures:readonly CatalogSignature[]|undefined,tokens:readonly Token[],options?:CommandGrammarOptions):Refusal|null {
  for(const signature of signatures??[]){
    const place=(p:number,t:number):number[]|null=>{
      if(p===signature.params.length)return t===tokens.length?[]:null;
      const param=signature.params[p];
      if(t<tokens.length&&accepts(param,tokens[t],signature,t,options)){const tail=place(p+1,t+1);if(tail)return [p,...tail];}
      return param.optional===true?place(p+1,t):null;
    };
    const written=signature.params.some(param=>param.type===undefined)?null:place(0,0);
    if(!written)continue;
    const missing=signature.params.findIndex((param,p)=>param.optional===true&&!written.includes(p));
    const later=signature.params.findIndex((param,p)=>p>missing&&param.optional===true&&written.includes(p));
    if(missing<0||later<0)continue;
    const omitted=signature.params[missing].name,given=signature.params[later].name;
    return {message:`第 ${missing+1} 个参数 ${omitted} 可以省略，但这一行写了它后面的 ${given}；参数按位置读，要先写出 ${omitted}，或者把后面的也省略`,
      english:`argument ${missing+1}, ${omitted}, may be left out, but this line has ${given}, which comes after it. Arguments are read by their position: write ${omitted} first, or leave out the later ones too`};
  }
  return null;
}
/** Ambiguous complete parses cannot establish one identity. Arguments never start another command. `english` says `missing` or `lexer_refusal` to the model that wrote the line. */
export type CommandParse={status:CommandParseStatus;path:string|null;missing?:string;exit?:{next_action:string;audience:string;due:string};lexer_refusal?:string;english?:string};
const refusedParse=(refusal:Refusal|null):CommandParse=>({status:'not_command',path:null,...(refusal?{lexer_refusal:refusal.message,english:refusal.english}:{})});
export function parseCommandState(grammar:CommandGrammar,text:string,options?:CommandGrammarOptions):CommandParse {
  const tokens=commandTokens(text,options?.lexer);
  if(!tokens?.length){
    return refusedParse(options?.lexer&&tokens===null?diagnoseLexicalError(text,options.lexer):null);
  }
  let current=grammar.root;const found=new Set<string>();const unchecked=new Set<string>();
  let lexerRefusal:Refusal|null=null;
  for(let at=0;at<tokens.length;at++){
    if(tokens[at].quoted)break;const next=current.children.get(tokens[at].value);if(!next)break;current=next;
    if(current.path===null)continue;
    const args=tokens.slice(at+1);
    if(current.signatures?.some(s=>signatureMatches(s,args,false,options)))found.add(current.path);
    else if(current.signatures?.some(s=>signatureMatches(s,args,true,options)))unchecked.add(current.path);
    else{const refusal=(options?.lexer?diagnoseSignatureLexerRefusal(current.signatures,args,options):null)??leftOutRefusal(current.signatures,args,options);if(refusal)lexerRefusal=refusal;}
  }
  const sole=found.size===1?[...found][0]:null;
  if(sole!==null&&[...unchecked].every(path=>path===sole))return {status:'parsed',path:sole};
  return unchecked.size>0||found.size>1?{status:'parameters_unchecked',path:null,missing:'命令树中该参数的结构化类型或唯一完整签名尚未声明，涉及路径：'+[...unchecked,...found].join('、'),english:'the command tree declares no structured type of this argument, or no single complete signature; paths: '+[...unchecked,...found].join(', '),exit:{next_action:'包作者或命令树维护者补结构化类型与唯一完整签名后重产',audience:'包作者',due:'下一次生产之前'}}:refusedParse(lexerRefusal);
}
export function parseCommand(grammar:CommandGrammar,text:string,options?:CommandGrammarOptions):string|null{return parseCommandState(grammar,text,options).path;}
export function commandLines(text:string):Array<{text:string;start:number;end:number}> {
  const out:Array<{text:string;start:number;end:number}>=[];let start=0;
  for(let at=0;at<=text.length;at++)if(at===text.length||text[at]==='\r'||text[at]==='\n'){
    out.push({text:text.slice(start,at),start,end:at});if(text[at]==='\r'&&text[at+1]==='\n')at++;start=at+1;
  }
  return out;
}
/** Fully consumed, uniquely typed identity; no identity exists for an undeclared type. */
export function commandIdentity(grammar:CommandGrammar,text:string,options?:CommandGrammarOptions):import('../generated/shared-interfaces.ts').CommandIdentity|null {
 const tokens=commandTokens(text,options?.lexer),state=parseCommandState(grammar,text,options);
 if(!tokens||state.status!=='parsed')return null;
 const identities:import('../generated/shared-interfaces.ts').CommandIdentity[]=[],levels=new Map<string,Set<string>>();
 for(const definition of grammar.definitions??[]){
  if(definition.path!==state.path||!definition.words.every((word,i)=>tokens[i]?.value===word&&!tokens[i]?.quoted))continue;
  const args=tokens.slice(definition.words.length);
  for(const signature of definition.signatures){
   const tree_root=grammar.tree_root??(signature.reference?.startsWith('src:')?signature.reference.slice(4).split('/')[0]:undefined);
   if(!tree_root||tree_root.length!==64||!signature.reference||!signature.reference.startsWith('src:'+tree_root+'/')||signature.params.some(param=>!param.type||!param.native_type)||!signatureMatches(signature,args,false,options))continue;
   const bind=(p:number,t:number,left:boolean):Array<{position:number;raw:string;value:string}>|null=>{
    if(p===signature.params.length)return t===args.length?[]:null;
    const param=signature.params[p];
    if(t<args.length&&!(left&&param.optional===true)&&accepts(param,args[t],signature,t,options)){const tail=bind(p+1,t+1,left);if(tail)return [{position:p,raw:args[t].raw,value:args[t].value},...tail];}
    return param.optional===true?bind(p+1,t,true):null;
   };
   const bound=bind(0,0,false);if(!bound)continue;
   const parameters=bound.map(({position,raw,value})=>{const param=signature.params[position];
    const parsed:import('../generated/shared-interfaces.ts').ParsedParameterValue=param.type==='ip_or_hostname'&&ipv4(value)?{kind:'address',value:{kind:'ipv4',value}}:param.type==='ip_or_hostname'&&ipv6(value)?{kind:'address',value:{kind:'ipv6',value}}:param.type==='int'||param.type==='port'?{kind:'int',value:Number(value)}:param.type==='ipv4'||param.type==='ipv6'||param.type==='mask'?{kind:'address',value:{kind:param.type,value}}:{kind:'text',value};
    return {position,name:param.name,raw,type:{...param.native_type!,catalog_type:param.type!},parsed};
   });
   identities.push({tree_root,path:definition.path,signature:signature.reference,parameters});
   // The level without the place it is declared at, which no two signatures share.
   levels.set(signature.reference,(levels.get(signature.reference)??new Set()).add(JSON.stringify(signature.access?{...signature.access,declaration:undefined}:null)));
  }
 }
 // The expansions of one union-typed signature (catalog signatures under the same reference) bind positionally, as the declared
 // signature does: an optional parameter is skipped only when no expansion takes the argument there. Otherwise the expansion
 // whose type at an omitted optional union position rejects the argument binds it one position later, and the line has two
 // identities.
 const group=(identity:import('../generated/shared-interfaces.ts').CommandIdentity)=>identity.path+'\u0000'+identity.signature;
 const positionsOf=(identity:import('../generated/shared-interfaces.ts').CommandIdentity)=>identity.parameters.map(value=>value.position);
 const earlier=(a:number[],b:number[])=>{for(let i=0;i<a.length&&i<b.length;i++)if(a[i]!==b[i])return a[i]<b[i];return a.length<b.length;};
 const first=new Map<string,number[]>();
 for(const identity of identities){const positions=positionsOf(identity),best=first.get(group(identity));if(!best||earlier(positions,best))first.set(group(identity),positions);}
 const positional=identities.filter(identity=>JSON.stringify(positionsOf(identity))===JSON.stringify(first.get(group(identity))));
 const unique=[...new Map(positional.map(identity=>[JSON.stringify(identity),identity])).values()];
 // Overloads of one path that read the written command alike, argument for argument, and are open to the same level leave one command: the first
 // declared stands for it. Any difference leaves the command without an identity.
 const reading=(identity:import('../generated/shared-interfaces.ts').CommandIdentity)=>JSON.stringify([identity.path,identity.parameters.map(({position,raw,parsed})=>[position,raw,parsed]),[...levels.get(identity.signature)!].sort()]);
 return new Set(unique.map(reading)).size===1?unique[0]:null;
}
