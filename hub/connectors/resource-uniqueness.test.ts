import type {Environment} from '../../contracts/generated/vocabulary.ts';
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {startPostgres,type TemporaryPostgres} from '../testing/postgres.ts';
import {ConnectorError} from './errors.ts';
import {openConnectorKit} from './testing/kit.ts';
import {writePack} from './testing/packs.ts';
let postgres:TemporaryPostgres;
before(async()=>{postgres=await startPostgres();});after(()=>postgres?.stop());
async function world(t:{after:(fn:()=>Promise<void>)=>void}){
 const kit=await openConnectorKit(postgres);t.after(()=>kit.close());
 for(const id of ['unique-one','unique-two']){kit.packs.set(await writePack(kit.packRoot,{id,system:{schema:'system@1',title:'合成资源',roles:[{name:'source'}],auth:{kind:'none'},routes:[{id:'one',role:'source',method:'GET',path:'/one',response:'json',read:true,max_bytes:1024}],reads:[{name:'one',external:'fixture:item',request:{route:'one'}}]}}));}
 return {kit,add:async(pack='unique-one',environment:Environment='test')=>{const resource=await kit.connectors.admin.addResource(kit.admin,{system_pack:pack,name:pack,environment,origins:{source:'http://192.0.2.1'}});await kit.records.authorizations.grant(kit.admin,{permission:'resource_assign',subject:'*',object:resource.id});return resource;}};
}
test('an enabled external type is unique within each environment even across different packs',async t=>{
 const w=await world(t);await w.add();await assert.rejects(w.add('unique-two'),/fixture:item.*test|test.*fixture:item/);
 await w.add('unique-two','production');
});
test('concurrent enabling from independent services leaves exactly one active resource',async t=>{
 const w=await world(t);const a=await w.add();await w.kit.connectors.admin.disable(w.kit.admin,a.id);const b=await w.add('unique-two');await w.kit.connectors.admin.disable(w.kit.admin,b.id);
 const other=w.kit.make();const results=await Promise.allSettled([w.kit.connectors.admin.enable(w.kit.admin,a.id),other.admin.enable(w.kit.admin,b.id)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await other.admin.listResources(w.kit.admin)).filter(r=>r.enabled).length,1);
});
test('an update cannot move a resource into a conflicting environment',async t=>{
 const w=await world(t);await w.add();const b=await w.add('unique-two','production');
 await assert.rejects(w.kit.connectors.admin.updateResource(w.kit.admin,b.id,{environment:'test'}),/fixture:item/);
 assert.equal((await w.kit.connectors.admin.describe(w.kit.admin,b.id))!.environment,'production');
});

test('broken bound profiles are visible in admin resource lists and private read diagnostics',async t=>{
 const w=await world(t);const resource=await w.add();w.kit.packs.remove('unique-one');w.kit.connectors.refresh();
 const notes:string[]=[];
 const result=await w.kit.connectors.reader.read('fixture:item:sample',{principal:w.kit.user,purpose:'synthetic diagnostics',adminNote:reason=>notes.push(reason)});
 assert.equal(result.ok,false);assert.ok(notes.some(note=>note.includes(resource.id)&&note.includes('恢复原包')));
 assert.ok(w.kit.log.some(event=>event.event==='resource_binding_failed'&&event.resource===resource.id));
 const admin=(await w.kit.connectors.admin.listResources(w.kit.admin)).find(row=>row.id===resource.id)!;assert.ok(admin.binding_error);assert.match(admin.binding_error.fix,/恢复原包/);
 assert.ok((await w.kit.connectors.catalog.list(w.kit.admin))[0].binding_error);
 assert.equal((await w.kit.connectors.admin.listResources(w.kit.user))[0].binding_error,undefined);assert.deepEqual(await w.kit.connectors.catalog.list(w.kit.user),[]);
});

const systemOf=(external:string)=>({schema:'system@1',title:'合成资源',roles:[{name:'source'}],auth:{kind:'none'},routes:[{id:'one',role:'source',method:'GET',path:'/one',response:'json',read:true,max_bytes:1024}],reads:[{name:'one',external,request:{route:'one'}}]});
test('a resource still bound to a replaced version of its pack does not stop another resource from being configured, and its own read types still count',async t=>{
 const w=await world(t);
 w.kit.packs.set(await writePack(w.kit.packRoot,{id:'unique-three',system:systemOf('fixture:other')}));
 const stale=await w.add();const other=await w.add('unique-three');
 // A newer version of the first pack is published: the version the first resource is bound to no longer resolves by name.
 w.kit.packs.replace(await writePack(w.kit.packRoot,{id:'unique-one',version:'1.0.1',system:systemOf('fixture:item')}));w.kit.connectors.refresh();
 assert.equal(await w.kit.packs.pack('unique-one@1.0.0'),null);
 const renamed=await w.kit.connectors.admin.updateResource(w.kit.admin,other.id,{name:'合成改名'});
 assert.equal(renamed.name,'合成改名','the other resource is configured although the first waits for its new version');
 await assert.rejects(w.add('unique-two'),/fixture:item/,'the type the waiting resource was configured with is still taken');
 const moved=await w.kit.connectors.admin.updateResource(w.kit.admin,stale.id,{system_pack:'unique-one@1.0.1'});
 assert.equal(moved.system_pack,'unique-one@1.0.1');
 // Two resources waiting at once (two system packs published together) do not block each other either.
 w.kit.packs.replace(await writePack(w.kit.packRoot,{id:'unique-one',version:'1.0.2',system:systemOf('fixture:item')}));
 w.kit.packs.replace(await writePack(w.kit.packRoot,{id:'unique-three',version:'1.0.1',system:systemOf('fixture:other')}));w.kit.connectors.refresh();
 assert.equal((await w.kit.connectors.admin.updateResource(w.kit.admin,stale.id,{system_pack:'unique-one@1.0.2'})).system_pack,'unique-one@1.0.2');
 assert.equal((await w.kit.connectors.admin.updateResource(w.kit.admin,other.id,{system_pack:'unique-three@1.0.1'})).system_pack,'unique-three@1.0.1');
});
test('a resource whose pack the Hub no longer holds at all still stops the configuration: its read types cannot be known',async t=>{
 const w=await world(t);
 w.kit.packs.set(await writePack(w.kit.packRoot,{id:'unique-three',system:systemOf('fixture:other')}));
 const gone=await w.add();w.kit.packs.remove('unique-one');w.kit.connectors.refresh();
 // A service that read the profile keeps knowing it (the content of a digest never changes); one that never did has nothing to go by.
 const cold=w.kit.make();
 await assert.rejects(cold.admin.addResource(w.kit.admin,{system_pack:'unique-three',name:'unique-three',environment:'test',origins:{source:'http://192.0.2.1'}}),(error:unknown)=>error instanceof Error&&error.message.includes(gone.id)&&error.message.includes('绑定读取类型'));
 await cold.admin.disable(w.kit.admin,gone.id);
 assert.equal((await cold.admin.addResource(w.kit.admin,{system_pack:'unique-three',name:'unique-three',environment:'test',origins:{source:'http://192.0.2.1'}})).system_pack,'unique-three@1.0.0','after the unreadable resource is disabled, as the refusal says');
});
test('a disabled resource bound to a replaced version cannot be enabled as it is: the refusal says what to run, its update moves it and leaves it disabled, and then it is enabled',async t=>{
  const w=await world(t);
  const stale=await w.add();await w.kit.connectors.admin.disable(w.kit.admin,stale.id);
  w.kit.packs.replace(await writePack(w.kit.packRoot,{id:'unique-one',version:'1.0.1',system:systemOf('fixture:item')}));w.kit.connectors.refresh();
  assert.equal(await w.kit.packs.pack('unique-one@1.0.0'),null);
  await assert.rejects(w.kit.connectors.admin.enable(w.kit.admin,stale.id),(error:unknown)=>error instanceof ConnectorError&&error.code==='PACK_UNAVAILABLE'&&error.message===`系统包 unique-one@1.0.0 不可用（未发布、已撤回或已退役）。先执行 circle-hub resource update ${stale.id} --system-pack unique-one，它换了版本仍是停用的；再启用`);
  assert.equal((await w.kit.connectors.admin.listResources(w.kit.admin))[0].enabled,false,'the refused enabling changed nothing');
  // Without the version the update has nothing to bind to; with it the resource moves and is still disabled.
  await assert.rejects(w.kit.connectors.admin.updateResource(w.kit.admin,stale.id,{name:'合成改名'}),(error:unknown)=>error instanceof ConnectorError&&error.code==='PACK_UNAVAILABLE');
  const moved=await w.kit.connectors.admin.updateResource(w.kit.admin,stale.id,{system_pack:'unique-one@1.0.1'});
  assert.equal(moved.system_pack,'unique-one@1.0.1');
  const [row]=await w.kit.connectors.admin.listResources(w.kit.admin);
  assert.equal(row.enabled,false);assert.equal(row.system_pack,'unique-one@1.0.1');assert.equal(row.binding_error,undefined);
  await w.kit.connectors.admin.enable(w.kit.admin,stale.id);
  assert.equal((await w.kit.connectors.admin.listResources(w.kit.admin))[0].enabled,true);
});
test('the update of a disabled resource is not checked against the enabled resources of its environment; its enabling is',async t=>{
  const w=await world(t);
  const first=await w.add();await w.kit.connectors.admin.disable(w.kit.admin,first.id);
  await w.add('unique-two');
  const renamed=await w.kit.connectors.admin.updateResource(w.kit.admin,first.id,{name:'合成停用改名'});
  assert.equal(renamed.name,'合成停用改名','the update of a resource that stays disabled takes nothing from the enabled one');
  assert.equal((await w.kit.connectors.admin.listResources(w.kit.admin)).find(row=>row.id===first.id)!.enabled,false);
  await assert.rejects(w.kit.connectors.admin.enable(w.kit.admin,first.id),/fixture:item/);
  assert.equal((await w.kit.connectors.admin.listResources(w.kit.admin)).filter(row=>row.enabled).length,1,'the enabling that conflicts is refused');
});
