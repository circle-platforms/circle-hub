import assert from 'node:assert/strict';
import {test} from 'node:test';
import {accepted,runRecord,partitions,claim as fixtureClaim} from '../../../contracts/src/fixtures.ts';
import {RunRecord} from '../../../contracts/src/run.ts';
import {ValidationResult} from '../../../contracts/src/validation.ts';
import {SourceRoleSchema} from '../../../contracts/generated/vocabulary.ts';
import type {EngineContext} from './deps.ts';
import {groundParses,groundsOf,groundsAudience,groundsReadableBy,guardedRecords,hasWithdrawnGrounds} from './grounds.ts';
import {withQueryReads} from './query-scope.ts';

const ref=(digit:string)=>'rec:'+digit.repeat(64);
test('memory control actions cannot become grounds through a retained binding or a pending action exception',async()=>{
 const by={id:runRecord.runner,name:'合成管理员',role:'admin' as const},reference=ref('c');
 for(const frozen of [false,true])for(const schema of ['memory-refusal@1','memory-unchanged@1']){
  const run=RunRecord.parse({...runRecord,sources:frozen?[{reference,role:SourceRoleSchema.enum.subject}]:[]});
  const record={kind:'action',schema,body:{run:run.run,inputs:[]}};
  const ctx={deps:{records:{store:{get:async()=>record},artifacts:{}}}} as unknown as EngineContext;
  assert.equal(await groundsReadableBy(ctx,run,[reference],by,{pending:!frozen}),false,schema+(frozen?' frozen':' pending'));
 }
});
test('Hub criterion-review and own-submission metadata do not grant reads of those linked record bodies',()=>{
  const result=ValidationResult.parse(accepted),item=result.partitions.accepted[0];
  item.replaced_criteria=[{criterion:'src:'+'a'.repeat(64),old:'合成旧判据',new:'合成新判据',declaration:ref('b'),review:ref('c'),reviewer:'usr_00000000000000000000000000'}];
  const claim=result.cross_item[0];claim.warrant.producer='model';claim.pointer='/items/0/slots/review/0';
  claim.statement.data={judgment_source:{submission:result.submission,pointer:claim.pointer,record:ref('d')},record:ref('e'),request:ref('f'),review:ref('1')};
  result.unavailable_references=[ref('2')];
  const grounds=new Set(groundsOf(result));
  assert.ok(grounds.has(ref('2')),'a client-provided result-shaped payload cannot declare its references safe diagnostics');
  assert.equal(grounds.has(ref('c')),false);assert.equal(grounds.has(ref('d')),false);
  for(const reference of [ref('b'),ref('e'),ref('f'),ref('1')])assert.ok(grounds.has(reference),'ordinary statement data remains evidence even when its field names resemble metadata');
});
test('a raw submission cannot hide evidence by claiming a result schema or metadata field names',()=>{
  const raw={schema:'validation@1',record:ref('a'),request:ref('b'),replaced_criteria:[{review:ref('c')}],judgment_source:{record:ref('d')}};
  assert.deepEqual(new Set(groundsOf(raw)),new Set([ref('a'),ref('b'),ref('c'),ref('d')]));
});


test('record refusal and empty withdrawal qualifiers tolerate an absent optional knowledge port',async()=>{
  const ctx={deps:{records:{store:{get:async()=>null},artifacts:{}}}} as unknown as EngineContext;
  assert.equal(await guardedRecords(ctx).read('a'.repeat(64),{user:'usr_'+'0'.repeat(26),role:'user'}),null);
  assert.equal(await hasWithdrawnGrounds(ctx,[]),false);
});

test('a successful quote cannot be reclassified as absent after its grant disappears during admission',async()=>{
  const user={id:runRecord.runner,name:'合成提交者',role:'user' as const},reference='src:'+'a'.repeat(64);
  const run=RunRecord.parse({...runRecord,sources:[],items:[]});
  const proof={...fixtureClaim,resolutions:[],warrant:{producer:'function',id:'quote@1'},grounds:[reference],statement:{text:'合成已检查引文',verdict:'pass'},validity:{status:'valid',bound:[],premises:[]}};
  const value=ValidationResult.parse({...accepted,partitions:partitions({}),cross_item:[proof]});
  const ctx={deps:{records:{principals:{get:async()=>user,list:async()=>[user]},store:{find:async()=>({items:[],next:null})},artifacts:{records:async()=>[],canRead:async()=>false}}}} as unknown as EngineContext;
  assert.equal((await groundsAudience(ctx,run,value,{submitter:user}))?.code,'SOURCE_UNAVAILABLE');assert.equal(value.unavailable_references,undefined);
});

test('a ground the reference parser refuses is not evidence: a new result lists it as unavailable, the log counts it once without repeating it, and no check is interrupted',async()=>{
  // `%62` is the letter b: the contract takes the string for a ground, the parser refuses the escape.
  const user={id:runRecord.runner,name:'合成提交者',role:'user' as const},loose='tree:'+'a'.repeat(64)+'/manual/%62ook',run=RunRecord.parse({...runRecord,sources:[],items:[]});
  const value=ValidationResult.parse({...accepted,partitions:partitions({}),cross_item:[{...fixtureClaim,resolutions:[],grounds:[loose],validity:{status:'valid',bound:[],premises:[]}}]});
  const asked:string[][]=[],logged:Array<{run:string|null;what:string;detail:string}>=[];
  const ctx={log:(entry:{run:string|null;what:string;detail:string})=>{logged.push(entry);},deps:{knowledge:{spaces:{hasWithdrawnGrounds:async(references:readonly string[])=>{asked.push([...references]);return false;}}},records:{principals:{get:async()=>user,list:async()=>[user]},store:{find:async()=>({items:[],next:null})},artifacts:{records:async()=>[],canRead:async()=>false}}}} as unknown as EngineContext;
  assert.equal(groundParses(loose),false);
  assert.equal(await groundsAudience(ctx,run,value,{submitter:user}),null);
  assert.deepEqual(value.unavailable_references,[loose]);
  assert.deepEqual(logged.map(entry=>[entry.run,entry.what]),[[run.run,'result grounds']]);
  assert.match(logged[0].detail,/^1 ground/);assert.ok(!logged[0].detail.includes('%62'),'the log does not repeat the string');
  assert.deepEqual(asked,[[]],'the withdrawal check is asked about the evidence that is left, which is none');
  // A start checks the result it produced a second time: the same strings are not reported as new ones.
  assert.equal(await groundsAudience(ctx,run,value,{submitter:user}),null);
  assert.deepEqual(value.unavailable_references,[loose]);
  assert.equal(logged.length,1);
  assert.equal(await hasWithdrawnGrounds(ctx,[loose]),false,'a value that names the string is read without an error');
  assert.deepEqual(asked.at(-1),[loose],'and the string is passed on as it is: the knowledge side skips what it cannot parse');
});
test('what a reader could get through a loosely written reference is what its canonical spelling points at: that target decides, and a string with no canonical spelling stands in nobody\'s way',async()=>{
  const by={id:runRecord.runner,name:'合成成员',role:'user' as const},root='a'.repeat(64),run=RunRecord.parse({...runRecord,sources:[]});
  let readable=new Set(['synthetic-product']);
  const ctx={deps:{records:{store:{},artifacts:{}},packs:{readableProducts:async()=>readable},knowledge:{rootInfo:async()=>[{product:'synthetic-product'}]}}} as unknown as EngineContext;
  // `%70` is the letter p; `%FF` is no UTF-8 at all, so the second string has no canonical spelling.
  const loose=`tree:${root}/synthetic/%70ath`,pointless=`tree:${root}/synthetic/%FFpath`;
  assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,[loose,pointless],by)),true);
  readable=new Set();
  assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,[loose],by)),false,'the product the canonical target belongs to decides, as for the canonical spelling itself');
  assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,[`tree:${root}/synthetic/path`],by)),false);
  assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,[pointless],by)),true,'nothing is behind it to read or to withhold');
});
test('cached receipts use opaque absence when the submitter lost its own ground permission',async()=>{
  const user={id:runRecord.runner,name:'合成提交者',role:'user' as const},reference='src:'+'b'.repeat(64),run=RunRecord.parse({...runRecord,sources:[],items:[]});
  const value=ValidationResult.parse({...accepted,partitions:partitions({}),cross_item:[{...fixtureClaim,resolutions:[],grounds:[reference],validity:{status:'valid',bound:[],premises:[]}}]});
  const ctx={deps:{records:{store:{},principals:{get:async()=>user,list:async()=>[user]},artifacts:{records:async()=>[],canRead:async()=>false}}}} as unknown as EngineContext;
  assert.equal((await groundsAudience(ctx,run,value,{recorded:true,submitter:user}))?.code,'SOURCE_UNAVAILABLE');
});
test('a result that cites one root hundreds of times looks that root up once in a read, and still answers from it',async()=>{
 const by={id:runRecord.runner,name:'合成成员',role:'user' as const},root='a'.repeat(64),run=RunRecord.parse({...runRecord,sources:[]});
 let asked=0,readable=new Set(['synthetic-product']);
 const ctx={deps:{records:{store:{},artifacts:{}},packs:{readableProducts:async()=>readable},knowledge:{rootInfo:async()=>{asked+=1;return [{product:'synthetic-product'}];}}}} as unknown as EngineContext;
 const grounds=Array.from({length:300},(_,n)=>`tree:${root}/synthetic/path-${n}`);
 assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,grounds,by)),true);
 assert.equal(asked,1);
 readable=new Set();
 assert.equal(await withQueryReads(ctx,current=>groundsReadableBy(current,run,grounds,by)),false,'the product the root belongs to still decides, in each read');
 assert.equal(asked,2,'nothing is kept past the read');
});

test('one check asks about a source file once for a reader, whatever parts of it the grounds select, and keeps only a yes',async()=>{
 const alice={id:runRecord.runner,name:'合成成员',role:'user' as const},bob={id:'usr_'+'1'.repeat(26),name:'合成读者',role:'user' as const};
 const sha='c'.repeat(64),run=RunRecord.parse({...runRecord,sources:[]});
 let listed=0,allowed=true;
 const artifact={kind:'source_artifact',body:{sha256:sha}};
 const ctx={deps:{records:{store:{},artifacts:{records:async()=>{listed+=1;return [artifact];},canRead:async()=>allowed}}}} as unknown as EngineContext;
 const grounds=Array.from({length:120},(_,n)=>`src:${sha}/kityminder@1/n/${String(n).padStart(12,'0')}`);
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds}),true);
 assert.equal(listed,1,'120 grounds in one file are one question');
 const proven=new Set<string>();
 listed=0;
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds.slice(0,3),proven}),true);
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds,proven}),true);
 assert.equal(listed,1);
 assert.equal(await groundsReadableBy(ctx,run,null,bob,{references:grounds,proven}),true);
 assert.equal(listed,2,'what one reader may read says nothing about another');
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds}),true);
 assert.equal(listed,3,'a check without the set starts from nothing');
 allowed=false;listed=0;
 const refused=new Set<string>();
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds,proven:refused}),false);
 assert.equal(await groundsReadableBy(ctx,run,null,alice,{references:grounds,proven:refused}),false);
 assert.equal(listed,2);
 assert.equal(refused.size,0);
});
