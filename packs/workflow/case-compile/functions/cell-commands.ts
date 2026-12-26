import {compileGrammar,commandIdentity,commandTokens,joinRefusals,lexerParamRefusal,parseCommandState,type CommandDefinition,type CommandGrammarOptions,type Refusal} from './generated/skills/command-tools/command-check/grammar.ts';
import type {CommandIdentity} from '../../../../contracts/generated/shared-interfaces.ts';
import {identityOf,identityKey} from './typed-contract.ts';
import TYPE from '../tables/declared-type.schema.json' with {type:'json'};
import {schema} from './schema.ts';

const declaredType=schema(TYPE);

type Parameter=CommandIdentity['parameters'][number];
export interface CellParameter extends Omit<Parameter,'parsed'> {parsed:{kind:'runtime_cell';register:string;template:string}}
export interface CommandTemplate extends Omit<CommandIdentity,'parameters'> {input_register:string;parameters:Array<Parameter|CellParameter>}
export type ResolvedCommand=CommandIdentity|CommandTemplate;
export const isCommandTemplate=(value:ResolvedCommand):value is CommandTemplate=>'input_register'in value;
export function resolvedKey(value:ResolvedCommand):string{
 return isCommandTemplate(value)?JSON.stringify([value.tree_root,value.path,value.signature,value.input_register,value.parameters.map(parameter=>[parameter.position,parameter.type,parameter.parsed])]):identityKey(value);
}
export function resolvedLine(value:ResolvedCommand):string{
 return [...value.path.split('/').slice(2).map(decodeURIComponent),...[...value.parameters].sort((a,b)=>a.position-b.position).map(parameter=>parameter.raw)].join(' ');
}
export function commandTemplate(definitions:readonly CommandDefinition[],line:string,register:string,cellOutputType?:'ipv4'|'ipv6',options?:CommandGrammarOptions):CommandTemplate|null{
 const tokens=commandTokens(line,options?.lexer);if(!tokens)return null;
 const tokenOnlyOptions=options?.lexer?{lexer:{quote_chars:options.lexer.quote_chars,backslash_escape:options.lexer.backslash_escape}}:undefined;
 const candidates:CommandTemplate[]=[];
 for(const definition of definitions){
  if(!definition.words.every((word,index)=>tokens[index]?.value===word&&!tokens[index].quoted))continue;
  const args=tokens.slice(definition.words.length);
  for(const signature of definition.signatures){
   type Binding = Array<{position:number;token:number;dynamic:boolean}> | 'ambiguous' | null;
   const memo=new Map<string,Binding>();
   const bind=(position:number,token:number):Binding=>{
    const key=position+':'+token;if(memo.has(key))return memo.get(key)!;
    if(position===signature.params.length)return token===args.length?[]:null;
    const parameter=signature.params[position],argument=args[token];let result:Binding=null;
    if(argument){
     const dynamic=argument.value.includes('{}')||argument.value.includes('{0}');
     const accepted=dynamic
      ? (!cellOutputType || (argument.value!=='{}' && argument.value!=='{0}') || parameter.type===cellOutputType) && parameter.type!==undefined&&parameter.type!=='keyword'&&!parameter.unchecked_constraints?.length
      : parseCommandState(compileGrammar([{path:'/commands/value',words:['value'],signatures:[{...signature,params:[parameter]}]}]),'value '+argument.raw,tokenOnlyOptions).status==='parsed' && (!options?.lexer || lexerParamRefusal(signature,parameter,argument,token,options)===null);
     if(accepted){
      const tail=bind(position+1,token+1);
      if(tail)result=tail==='ambiguous'?tail:[{position,token,dynamic},...tail];
     }
    }
    if(parameter.optional===true&&(parameter.default===undefined||!parameter.unchecked_constraints?.length)){
     const omitted=bind(position+1,token);
     if(omitted)result=result?'ambiguous':omitted;
    }
    memo.set(key,result);return result;
   };
   // A cell's value is unknown. Never let the first optional parameter win a tie.
   const bound=bind(0,0);if(bound==='ambiguous')return null;
   if(!bound?.some(value=>value.dynamic))continue;
   // Parse only the known arguments. A register is neither a concrete string nor a value seen on a device.
   const fixed=bound.filter(b=>!b.dynamic);
   const params=fixed.map(b=>({...signature.params[b.position],optional:false}));
   const literal=[...definition.words,...fixed.map(b=>args[b.token].raw)].join(' ');
   const identity=identityOf(commandIdentity(compileGrammar([{...definition,signatures:[{...signature,params}]}]),literal,tokenOnlyOptions),options?.lexer);
   if(!identity||signature.params.some((p:Record<string,unknown>)=>!p.type||!p.native_type))continue;
   let index=0;
   const parameters=bound.map(({position,token,dynamic}):Parameter|CellParameter=>{
    if(!dynamic)return {...identity.parameters[index++],position};
    const parameter=signature.params[position],type={...parameter.native_type,catalog_type:parameter.type};
    return {position,name:parameter.name,raw:args[token].raw,type,parsed:{kind:'runtime_cell',register,template:args[token].value}};
   });
   if(parameters.some(p=>!declaredType.safeParse(p.type).success))continue;
   candidates.push({...identity,input_register:register,parameters});
  }
 }
 const unique=[...new Map(candidates.map(candidate=>[resolvedKey(candidate),candidate])).values()];
 return unique.length===1?unique[0]:null;
}
export function templateLexerRefusal(definitions:readonly CommandDefinition[],line:string,register:string,cellOutputType?:'ipv4'|'ipv6',options?:CommandGrammarOptions):Refusal|null{
 if(!options?.lexer)return null;
 const tokens=commandTokens(line,options.lexer);if(!tokens)return null;
 const tokenOnlyOptions={lexer:{quote_chars:options.lexer.quote_chars,backslash_escape:options.lexer.backslash_escape}};
 const base=commandTemplate(definitions,line,register,cellOutputType,tokenOnlyOptions);
 if(!base)return null;
 const definition=definitions.find(def=>def.path===base.path&&def.words.every((w,i)=>tokens[i]?.value===w&&!tokens[i]?.quoted));
 const signature=definition?.signatures.find(sig=>sig.reference===base.signature);
 if(!definition||!signature)return null;
 const args=tokens.slice(definition.words.length);
 const refusals:Refusal[]=[];
 for(let argIdx=0;argIdx<base.parameters.length;argIdx++){
  const p=base.parameters[argIdx]!;
  if(p.parsed.kind==='runtime_cell')continue;
  const param=signature.params[p.position],tok=args[argIdx];
  if(!param||!tok)continue;
  const refusal=lexerParamRefusal(signature,param,tok,argIdx,options);
  if(refusal)refusals.push(refusal);
 }
 return joinRefusals(refusals);
}
