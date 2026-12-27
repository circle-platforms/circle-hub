// What a result says after the rule that judged it was withdrawn: the marks and labels of the read side, over records that never change.
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {parse,type DefaultTreeAdapterMap} from 'parse5';
import {canonicalBytes} from '../../hub/records/api.ts';
import {startPostgres} from '../../hub/testing/postgres.ts';
import {DOCUMENTS} from '../fixtures/agile/index.ts';
import {stagePack} from '../../packs/workflow/case-review/packaging.ts';
import {PACK_DIR} from '../../packs/workflow/case-review/api.ts';
import {signPack} from '../../hub/runs/packs/testing/builder.ts';
import {openBed} from './support/hub.ts';
import {openConsole} from './support/console.ts';
import {draft,startReview} from './support/review.ts';

type Node=DefaultTreeAdapterMap['node'];
function text(node:Node):string{return node.nodeName==='#text'?('value'in node?node.value:''):'childNodes'in node?node.childNodes.map(text).join(''):'';}
function conditions(document:string):string[]{
 const found:string[]=[];
 function fields(node:Node){
  if('childNodes'in node){for(const [i,child]of node.childNodes.entries())if(child.nodeName==='dt'&&text(child)==='有效条件'){
   const next=node.childNodes.slice(i+1).find(candidate=>candidate.nodeName==='dd');assert.ok(next);found.push(text(next));
  }else fields(child);}
 }
 function sections(node:Node){
  if('childNodes'in node){
   // The conclusions of an item stand in the detail column, where the item is opened beside the task.
   if(node.nodeName==='aside'){fields(node);return;}
   node.childNodes.forEach(sections);
  }
 }
 sections(parse(document));return found;
}
const WITHDRAWN='规则已撤回（版本已退役）';

test('T7-4 author-only sample marks, withdrawn-rule labels and read-time effective conditions survive new-version reassignment and agree for users and administrators',async t=>{
 const postgres=await startPostgres();
 const bed=await openBed({postgres,syncOneName:false});t.after(async()=>{await bed.close();await postgres.stop();});
 const client=await bed.connect(bed.reviewer,'synthetic-withdrawal-lifecycle');
 const user=await openConsole(bed.hub,bed.reviewer.token),admin=await openConsole(bed.hub,bed.hub.admin.token);
 const bytes=Buffer.from(JSON.stringify({root:{data:{id:'root',text:'合成生命周期'},children:[{data:{id:'case',text:'合成结论',priority:2,resource:['functional']},children:[{data:{id:'expected',text:'ready'}}]}]}}));
 const reference=await client.upload(bytes,'synthetic-lifecycle.km.json');
 const run=await startReview(client,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:{reference}}});
 const submitted=await client.call('submit_result',draft(run));assert.equal(submitted.out.acceptance,'accepted');
 const claims=Object.values(submitted.out.result!.partitions).flat().flatMap(item=>item.requirements.flatMap(requirement=>requirement.claims));
 assert.ok(claims.some(claim=>claim.qualifier.epistemic==='verified'&&claim.qualifier.marks.includes('author_samples_only')));
 const detail=(await bed.hub.deps.runs.getRun(bed.reviewer.principal,run.run))!,resultDigest=detail.latest!.record;
 assert.equal(detail.rule_withdrawn,undefined);
 const resultBody=JSON.stringify((await bed.hub.records.store.get(resultDigest))!.body);
 const storedRuns=await bed.hub.records.store.find({kind:'run',key:'runs.id',value:run.run});assert.equal(storedRuns.items.length,1);
 const runDigest=storedRuns.items[0].digest;
 const originalRun=canonicalBytes(await bed.hub.records.store.get(runDigest)),originalResult=canonicalBytes(await bed.hub.records.store.get(resultDigest));
 const unchanged=async()=>{
  assert.deepEqual(canonicalBytes(await bed.hub.records.store.get(runDigest)),originalRun);
  assert.deepEqual(canonicalBytes(await bed.hub.records.store.get(resultDigest)),originalResult);
  assert.equal((await bed.hub.deps.runs.getRun(bed.reviewer.principal,run.run))!.latest!.record,resultDigest);
  assert.equal((await bed.hub.records.store.find({kind:'validation_result',key:'runs.result.run',value:run.run})).items.length,1);
  const source=await bed.hub.records.artifacts.source(bed.reviewer.principal,reference.slice(4));assert.ok(source?.bytes);assert.deepEqual(Buffer.from(source.bytes),bytes);
 };
 const read=async()=>{
  const ordinary=await user.task(run.run),administrator=await admin.task(run.run);
  assert.equal(ordinary.status,200);assert.equal(administrator.status,200);
  const a=conditions(ordinary.body),b=conditions(administrator.body);assert.ok(a.length>0);assert.deepEqual(a,b);
  return a;
 };
 await t.test('before withdrawal no conclusion effective condition displays the withdrawal label',async()=>{
  assert.ok((await read()).every(value=>!value.startsWith(WITHDRAWN)));await unchanged();
  assert.ok((await user.task(run.run)).body.includes('仅作者样例'));
 });
 const [id,version]=run.pack.split('@');
 await bed.hub.hub.registry.unassign(bed.hub.admin.principal,bed.reviewer.user.id,id);
 assert.equal((await bed.hub.deps.runs.getRun(bed.reviewer.principal,run.run))!.rule_withdrawn,undefined,'unassignment is not rule withdrawal');
 await bed.hub.hub.registry.assign(bed.hub.admin.principal,bed.reviewer.user.id,id);
 await bed.hub.records.authorizations.revoke(bed.hub.admin.principal,{permission:'publish',subject:bed.hub.admin.user.id,object:`${id}@${version}`,note:'合成版本退役'});
 await t.test('after withdrawal every conclusion effective condition displays the current qualifier',async()=>{
  assert.ok((await read()).every(value=>value.startsWith(WITHDRAWN)));await unchanged();
 });
 await t.test('the withdrawn version starts no run, and the run and its result say so over the same record',async()=>{
  const refused=await client.call('start_run',{pack:run.pack,product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:{reference}}});
  assert.equal(refused.isError,true);assert.ok(refused.out.errors.some(error=>error.code==='SOURCE_ABSENT'&&/retired/.test(error.message)),JSON.stringify(refused.out.errors));
  const reread=(await bed.hub.deps.runs.getRun(bed.reviewer.principal,run.run))!;
  assert.equal(reread.rule_withdrawn,true);assert.equal(reread.latest!.record,resultDigest);assert.equal(JSON.stringify(reread.latest!.result),resultBody);
  const resultView=await bed.hub.hub.runs.getResult(bed.reviewer.principal,run.run);
  assert.equal(resultView!.rule_withdrawn,true);assert.equal(resultView!.record,resultDigest);assert.equal(JSON.stringify(resultView!.result),resultBody);
  await unchanged();
 });
 await t.test('a result a workflow produced is labelled too when its producer is withdrawn',async()=>{
  await bed.hub.assignPack(bed.reviewer.principal,'case-location');
  const production=await client.call('start_run',{pack:'case-location',product:bed.product.names[0],version:bed.site.LINE,inputs:{documents:[{external:'agile:mindmap:'+DOCUMENTS.tiny}]}});
  assert.equal(production.isError,false,production.text);
  const productionRun=production.out.run!;
  const produced=(await bed.hub.deps.runs.getRun(bed.reviewer.principal,productionRun.run))!;assert.ok(produced.production);
  assert.equal(produced.rule_withdrawn,undefined);
  const productionBytes=JSON.stringify(produced.production.result),productionRecord=produced.production.record;
  const [producer,producerVersion]=productionRun.pack.split('@');
  await bed.hub.records.authorizations.revoke(bed.hub.admin.principal,{permission:'publish',subject:bed.hub.admin.user.id,object:`${producer}@${producerVersion}`,note:'合成生产规则撤回'});
  const projected=(await bed.hub.deps.runs.getRun(bed.reviewer.principal,productionRun.run))!;
  assert.equal(projected.rule_withdrawn,true);assert.equal(projected.production!.record,productionRecord);assert.equal(JSON.stringify(projected.production!.result),productionBytes);
  const productionPage=await user.get('/console/results/'+productionRun.run);assert.equal(productionPage.status,200);assert.ok(productionPage.body.includes(WITHDRAWN));
 });
 const directory=await mkdtemp(join(tmpdir(),'synthetic-rule-successor-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 await stagePack(PACK_DIR,directory);
 const parts=version.split('.').map(Number);assert.equal(parts.length,3);assert.ok(parts.every(Number.isSafeInteger));parts[2]++;
 const nextVersion=parts.join('.');await signPack(directory,{version:nextVersion});
 const published=await bed.hub.hub.registry.publish(bed.hub.admin.principal,directory);assert.ok(published.ok,JSON.stringify(published));
 await bed.hub.hub.registry.unassign(bed.hub.admin.principal,bed.reviewer.user.id,id);
 await bed.hub.hub.registry.assign(bed.hub.admin.principal,bed.reviewer.user.id,id);
 await t.test('a newly published and reassigned version cannot remove the old frozen-version qualifier',async()=>{
  assert.ok((await read()).every(value=>value.startsWith(WITHDRAWN)));
  const fresh=await startReview(client,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:{reference}}});
  assert.equal(fresh.pack,id+'@'+nextVersion);
  const accepted=await client.call('submit_result',draft(fresh));assert.equal(accepted.out.acceptance,'accepted');
  const active=await user.task(fresh.run);assert.equal(active.status,200);
  const activeConditions=conditions(active.body);assert.ok(activeConditions.length>0);assert.ok(activeConditions.every(value=>!value.startsWith(WITHDRAWN)));
  await unchanged();
 });
 await t.test('ordinary users and administrators see identical qualifiers after reassignment',async()=>{
  assert.ok((await read()).every(value=>value.startsWith(WITHDRAWN)));await unchanged();
 });
});
