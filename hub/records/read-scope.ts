// A read operation owns its caches. Nothing survives its asynchronous boundary or participates in a write transaction.
// Ordinary scoped writes clear caches; destructive account/payload writes retire the request generation, including nested scopes.
// Other raw service writers still require callers to finish their outer scope before writing.
import {AsyncLocalStorage} from 'node:async_hooks';
import {ReadValues,plainFields} from './read-value.ts';
import type {RecordStore,FindQuery,Page,StoredRecord,IndexEntry} from './api.ts';
interface Variant {methods:Set<PropertyKey>;proxy:object}
interface Scope {active:boolean;generation:number;version:{current:number;scopes:Set<Scope>};ports:WeakMap<object,Variant[]>;stores:WeakMap<object,RecordStore>;values:WeakMap<object,Map<string,Promise<unknown>>>;clearers:Set<()=>void>;data:ReadValues;verified:Map<string,Array<{parts:readonly string[];value:unknown}>>}
const scopes=new AsyncLocalStorage<Scope>();
const retirement=new AsyncLocalStorage<()=>void>();
export function withoutReadScope<T>(work:()=>T):T{
 return scopes.exit(()=>retirement.exit(work));
}
export function withReadRetirement<T>(retire:()=>void,read:()=>T):T{
 const parent=retirement.getStore();
 return retirement.run(()=>{parent?.();retire();},read);
}
const current=(scope:Scope)=>scope.active&&scope.generation===scope.version.current;
const retired=(scope:Scope)=>scope.generation!==scope.version.current;
/** Retire retained adapters and pending frozen results after a destructive account or payload write. */
export function retireReadScope():void{retirement.getStore()?.();const scope=scopes.getStore();if(!scope)return;scope.version.current++;for(const active of scope.version.scopes)for(const clear of active.clearers)clear();}
export function withReadScope<T>(read:()=>T,options:{isolated?:boolean}={}):T{
 const parent=scopes.getStore();if(parent&&current(parent)&&!options.isolated)return read();
 const version=parent?.version??{current:0,scopes:new Set<Scope>()};
 const scope:Scope={active:true,generation:version.current,version,ports:new WeakMap(),stores:new WeakMap(),values:new WeakMap(),clearers:new Set(),data:new ReadValues(),verified:new Map()};
 scope.clearers.add(()=>{scope.verified.clear();scope.data.clear();});
 version.scopes.add(scope);
 const close=()=>{scope.active=false;version.scopes.delete(scope);for(const clear of scope.clearers)clear();};
 return scopes.run(scope,()=>{try{const result=read();if(result&&typeof (result as {then?:unknown}).then==='function')return Promise.resolve(result).finally(close) as T;close();return result;}catch(error){close();throw error;}});
}
const scopedValues=new WeakMap<Scope,Map<object,Map<string,unknown>>>();
/**
 * One value per owner and key for the current read scope, created on first use and disposed when the scope closes or is
 * retired; null outside a current scope. Unlike the memos it is not frozen: it is for request state such as a permission snapshot.
 */
export function readScopeValue<T>(owner:object,key:string,create:()=>T,dispose:(value:T)=>void):T|null{
 const scope=scopes.getStore();if(!scope||!current(scope))return null;
 let owners=scopedValues.get(scope);if(!owners){owners=new Map();scopedValues.set(scope,owners);}
 let values=owners.get(owner);if(!values){values=new Map();owners.set(owner,values);}
 if(values.has(key))return values.get(key) as T;
 const value=create();values.set(key,value);
 const held=values;scope.clearers.add(()=>{if(held.get(key)===value){held.delete(key);dispose(value);}});
 return value;
}
/** Key and execute every validated field, retaining known defaults and deterministic top-level member order. */
function findInput(data:ReadValues,query:FindQuery):{id:string;query:FindQuery}|null{
 const source=plainFields(query);if(!source)return null;
 const fields={...source,kind:source.kind,limit:source.limit??50,cursor:source.cursor??null,newestFirst:source.newestFirst===true};
 const normalized={key:source.key,value:source.value,...Object.fromEntries(Object.entries(fields).sort(([a],[b])=>a<b?-1:a>b?1:0))} as FindQuery;
 const input=data.prepare([normalized]);return input?{id:input.id,query:input.args[0]}:null;
}
/** A single snapshot supplies both the complete key and the deferred read input. */
export async function memoReadCall<K extends readonly unknown[],T>(owner:object,key:K,load:(snapshot:K)=>Promise<T>):Promise<T>{
 const scope=scopes.getStore();if(!scope||!current(scope))return load(key);
 const input=scope.data.prepare(key);if(!input)return load(key);
 let memo=scope.values.get(owner);if(!memo){memo=new Map();scope.values.set(owner,memo);const values=memo;scope.clearers.add(()=>values.clear());}
 const id=input.id;let value=memo.get(id);
 if(!value){value=Promise.resolve().then(()=>load(input.args)).then(result=>scope.data.freeze(result));memo.set(id,value);const values=memo;value.catch(()=>{if(values.get(id)===value)values.delete(id);});}
 const result=await value as T;return retired(scope)?load(input.args):result;
}
/** Loader is trusted control flow; only its explicit data key participates in the memo identity. */
export function memoReadValue<T>(owner:object,key:readonly unknown[],load:()=>Promise<T>):Promise<T>{return memoReadCall(owner,key,()=>load());}
/** Integrity is pure, but identity includes the exact normalized raw envelope, not just its claimed digest. */
export function verifiedReadValue<T extends {body:unknown}>(parts:readonly string[],load:()=>T,transaction?:unknown):T{
 const scope=scopes.getStore();if(!scope||!current(scope)||transaction)return load();
 const entries=scope.verified.get(parts[0])??[],cached=entries.find(entry=>entry.parts.length===parts.length&&entry.parts.every((value,i)=>value===parts[i]));
 if(cached)return cached.value as T;
 const value=scope.data.freezeRecord(load());entries.push({parts:[...parts],value});scope.verified.set(parts[0],entries);return value;
}
/** Only explicitly named, read-only methods may be memoized; callers keep every authorization predicate. */
export function memoReadPort<T extends object>(port:T,methods:readonly (keyof T)[]):T{
 const scope=scopes.getStore();if(!scope||!current(scope))return port;
 const allowed=new Set<PropertyKey>(methods.map(key=>typeof key==='symbol'?key:String(key))),variants=scope.ports.get(port)??[];
 const existing=variants.find(variant=>variant.methods.size===allowed.size&&[...allowed].every(key=>variant.methods.has(key)));if(existing)return existing.proxy as T;
 const memos=new Map<PropertyKey,Map<string,Promise<unknown>>>();scope.clearers.add(()=>{for(const memo of memos.values())memo.clear();});
 const proxy=new Proxy(port,{get(target,key){const method=Reflect.get(target,key,target);if(typeof method!=='function')return method;
  if(!allowed.has(key))return method.bind(target);
  let memo=memos.get(key);if(!memo){memo=new Map();memos.set(key,memo);}const values=memo;
  return async(...args:unknown[])=>{if(!current(scope)||scopes.getStore()!==scope)return method.apply(target,args);const input=scope.data.prepare(args);if(input===null)return method.apply(target,args);const id=input.id;let value=values.get(id);if(!value){value=Promise.resolve().then(()=>method.apply(target,input.args)).then(result=>scope.data.freeze(result));values.set(id,value);value.catch(()=>{if(values.get(id)===value)values.delete(id);});}const result=await value;return retired(scope)?method.apply(target,input.args):result;};
 }});variants.push({methods:allowed,proxy});scope.ports.set(port,variants);return proxy;
}
/** Verified records are batched once; every caller receives the same deeply immutable value. */
export function scopedRecordStore(store:RecordStore):RecordStore{
 const scope=scopes.getStore();if(!scope||!current(scope))return store;
 const old=scope.stores.get(store);if(old)return old;
 type CountQuery={index:readonly IndexEntry[];kind?:import('./api.ts').RecordKind;since?:string;cap?:number};
 type Slot<I,O>={input:I;resolve:(value:O)=>void;reject:(error:unknown)=>void};
 const batched=<I,O>(load:(inputs:I[])=>Promise<O[]>,single:(input:I)=>Promise<O>,prime?:(id:string,value:O)=>void)=>{
  let memos=new Map<string,Promise<O>>(),pending=new Map<string,Slot<I,O>>();
  const flush=async()=>{if(!pending.size)return;const batch=pending;pending=new Map();try{const rows=await load([...batch.values()].map(p=>p.input));let i=0;for(const [id,p]of batch){const v=scope.data.freeze(rows[i++]);prime?.(id,v);p.resolve(v);}}catch{await Promise.all([...batch].map(async([id,p])=>{try{const v=scope.data.freeze(await single(p.input));prime?.(id,v);p.resolve(v);}catch(error){p.reject(error);}}));}};
  return {
   memos:()=>memos,
   clear:()=>{if(pending.size)void flush();memos=new Map();},
   read:(id:string,input:I,fallback:()=>Promise<O>):Promise<O>=>{let value=memos.get(id);if(!value){value=new Promise<O>((resolve,reject)=>{pending.set(id,{input,resolve,reject});if(pending.size===1)queueMicrotask(()=>{void flush();});});memos.set(id,value);value.catch(()=>{if(memos.get(id)===value)memos.delete(id);});}return value.then(result=>retired(scope)?fallback():result);}
  };
 };
 const gets=batched<string,StoredRecord|null>(async ids=>{const rows=await store.getMany(ids);return ids.map(id=>rows.get(id)??null);},id=>store.get(id));
 const finds=batched<FindQuery,Page<StoredRecord>>(qs=>store.findBatch?store.findBatch(qs):Promise.all(qs.map(q=>store.find(q))),q=>store.find(q));
 const digests=batched<FindQuery,Page<string>>(qs=>store.findDigestsBatch?store.findDigestsBatch(qs):Promise.all(qs.map(q=>store.findDigests!(q))),q=>store.findDigests!(q));
 const counts=batched<CountQuery,{count:number;capped:boolean}>(qs=>store.countIndexedBatch?store.countIndexedBatch(qs):Promise.all(qs.map(q=>store.countIndexed!(q))),q=>store.countIndexed!(q));
 let other=new Map<string,Promise<unknown>>();
 scope.clearers.add(()=>{gets.clear();finds.clear();digests.clear();counts.clear();other=new Map();});
 const clear=()=>{for(const active of scope.version.scopes)for(const invalidate of active.clearers)invalidate();};
 const proxy=new Proxy(store,{get(target,key){
  if(key==='get')return async(id:string,tx?:unknown)=>tx||typeof id!=='string'||!current(scope)||scopes.getStore()!==scope?target.get(id,tx as never):gets.read(id,id,()=>target.get(id));
  if(key==='find'||key==='findDigests'&&target.findDigests){const direct=(q:FindQuery,txArg?:unknown)=>key==='find'?target.find(q,txArg as never):target.findDigests!(q,txArg as never);return async(query:FindQuery,tx?:unknown)=>{if(tx||!current(scope)||scopes.getStore()!==scope)return direct(query,tx);const input=findInput(scope.data,query);return input===null?direct(query,tx):(key==='find'?finds:digests).read(input.id,input.query,()=>direct(input.query) as never);};}
  if(key==='countIndexed'&&target.countIndexed)return async(query:CountQuery,tx?:unknown)=>{if(tx||!current(scope)||scopes.getStore()!==scope)return target.countIndexed!(query,tx as never);const input=scope.data.prepare([query]);return input===null?target.countIndexed!(query,tx as never):counts.read(input.id,input.args[0],()=>target.countIndexed!(input.args[0]));};
  const method=Reflect.get(target,key,target);if(typeof method!=='function')return method;
  if(['put','addIndex','withTransaction'].includes(String(key)))return(...args:unknown[])=>{clear();const result=method.apply(target,args);return Promise.resolve(result).finally(clear);};
  if(['getMany','findMany','findFirstMany','findUnsettled','findLacking','findDigestsBatch','indexValues','getByKey','getById','list','runCandidates','entryTimes','entryCandidates'].includes(String(key)))return async(...args:unknown[])=>{
   if(args[1]||!current(scope)||scopes.getStore()!==scope)return method.apply(target,args);const input=scope.data.prepare(args);if(input===null)return method.apply(target,args);const id=String(key)+input.id,getCache=gets.memos();let value=other.get(id);if(!value){value=Promise.resolve().then(()=>method.apply(target,input.args)).then(result=>scope.data.freeze(result));other.set(id,value);value.catch(()=>{if(other.get(id)===value)other.delete(id);});}const result=await value;
   if(retired(scope))return method.apply(target,input.args);
   if(key==='getMany'&&current(scope)&&gets.memos()===getCache)for(const [digest,record]of result as Map<string,StoredRecord>)if(!getCache.has(digest))getCache.set(digest,Promise.resolve(record));
   return result;
  };
  return method.bind(target);
 }});scope.stores.set(store,proxy);return proxy;
}
