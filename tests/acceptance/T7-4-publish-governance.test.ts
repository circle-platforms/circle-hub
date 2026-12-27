// T02 / B04: publication tests and ownership, not a two-person approval workflow.
import '../../hub/testing/checked-packs.ts';
import assert from 'node:assert/strict';
import {after,before,test} from 'node:test';
import {startPostgres,type TemporaryPostgres} from '../../hub/testing/postgres.ts';
import {openPackTestbed} from '../../hub/runs/packs/testing/setup.ts';
import {workflowPack,editJson,productPack,corruptByte} from '../../hub/runs/packs/testing/builder.ts';
import {AccessError,withReadScope} from '../../hub/records/api.ts';

let postgres:TemporaryPostgres;
before(async()=>{postgres=await startPostgres();});
after(()=>postgres?.stop());

test('T7-4 positive and negative publish samples run before publication; only the owner releases a new version',async t=>{
 const bed=await openPackTestbed({postgres});t.after(()=>bed.close());
 const id='synthetic-t7-publication';
 for(const path of ['samples/positive/titles-good.json','samples/negative/titles-bad.json']){
  const bad=editJson<Record<string,any>>(workflowPack({id}),path,sample=>{if(path==='samples/positive/titles-good.json')sample.expect[0].item='missing';else sample.expect[0].code='core.structure.cardinality';});
  const refused=await bed.attempt(bed.alice,bad);
  assert.equal(refused.ok,false);if(refused.ok)throw Error('invalid publication');
  assert.ok(refused.problems.some(problem=>problem.rule==='publish.sample_failed'));
  assert.equal(await bed.registry.getPack(id),null);
  assert.equal(await bed.kit.authorizations.ownerOf(id),null);
 }
 const first=await bed.publish(bed.alice,workflowPack({id}));
 assert.equal(first.version.owner,bed.alice.id);assert.equal(first.report.samples.passed,4);
 assert.equal(await bed.kit.authorizations.isPublished(id+'@1.0.0',first.version.digest),true);
 const other=await bed.attempt(bed.bob,workflowPack({id,version:'1.0.1'}));assert.equal(other.ok,false);if(!other.ok)assert.ok(other.problems.some(problem=>problem.rule==='publish.not_owner'));
 // Per agy-1127-goal.md Step 05 (05-3), an enabled admin with publish right may overwrite another user's team pack and becomes its owner.
 await bed.kit.authorizations.grantPublishRight(bed.admin,bed.admin.id);
 const administrator=await bed.attempt(bed.admin,workflowPack({id,version:'1.0.1'}));assert.equal(administrator.ok,true);
 if(administrator.ok)assert.equal(administrator.version.owner,bed.admin.id);
 assert.equal(await bed.kit.authorizations.ownerOf(id),bed.admin.id);
 const priorOwnerBlocked=await bed.attempt(bed.alice,workflowPack({id,version:'1.0.2'}));assert.equal(priorOwnerBlocked.ok,false);if(!priorOwnerBlocked.ok)assert.ok(priorOwnerBlocked.problems.some(problem=>problem.rule==='publish.not_owner'));
 await bed.registry.transferOwner(bed.admin,id,bed.alice.id,'交还维护人');
 assert.equal(await bed.kit.authorizations.ownerOf(id),bed.alice.id);
 const transferred=await Promise.all([bed.registry.latestVersion(id),bed.registry.resolve(id+'@1.0.1')]);
 for(const active of transferred)assert.equal(active?.owner,bed.alice.id);
 const next=await bed.publish(bed.alice,workflowPack({id,version:'1.0.2'}));assert.equal(next.version.owner,bed.alice.id);
 assert.equal(await bed.registry.resolve(id+'@1.0.1'),null,'overwritten version cannot be resolved');
 await assert.rejects(bed.registry.assign(bed.alice,bed.carol.id,id),AccessError);
 await bed.registry.assign(bed.admin,bed.carol.id,id);assert.equal(await bed.kit.authorizations.canUse(bed.carol.id,id),true);
 // Single current version (05-1): only 1.0.2 stays published; re-publishing 1.0.0 overwrites back cleanly.
 assert.deepEqual((await bed.registry.publications(id)).map(p=>p.version),['1.0.2']);
 const back=await bed.publish(bed.alice,workflowPack({id}));
 assert.equal(back.version.version,'1.0.0');
 assert.equal(await bed.registry.resolve(id+'@1.0.2'),null);
});

test('whole-Hub listings batch publication reads but refresh ownership, withdrawals and extracted bytes', async t => {
  const bed = await openPackTestbed({ postgres });
  t.after(() => bed.close());
  const { registry, kit, alice, bob, admin } = bed;
  const products = ['first-product', 'second-product'];
  for (const id of products) {
    await bed.publish(alice, productPack({ id, names: [id] }));
    await registry.activate(admin, id);
  }
  const skills = ['first-skill', 'second-skill', 'third-skill', 'fourth-skill'];
  for (const id of skills) {
    await bed.publish(alice, { id, version: '1.0.0', kind: 'skill', title: '合成技能', description: '合成规程',
      files: { 'SKILL.md': '# 合成技能\n', 'skill.json': { schema: 'skill@1', parsers: [] } } });
    await registry.install(admin, id + '@1.0.0');
  }

  const find = kit.store.find.bind(kit.store), batch = kit.store.findBatch!.bind(kit.store);
  let reads = 0;
  kit.store.find = async (...args) => { reads++; return find(...args); };
  kit.store.findBatch = async (...args) => { reads++; return batch(...args); };
  try {
    assert.deepEqual((await registry.activeProducts()).map(p => p.info.id), products);
    assert.ok(reads <= 3, 'assignment list, publications, current decisions: ' + reads);
    reads = 0;
    assert.deepEqual((await registry.installedSkills()).map(p => p.info.id), [...skills].sort());
    assert.ok(reads <= 4, 'the pins and their publications are read once per listing: ' + reads);
  } finally {
    kit.store.find = find;
    kit.store.findBatch = batch;
  }

  // A caller reading several lists must not pin the first one's permissions or extracted files.
  await withReadScope(async () => {
    const [opened] = await registry.installedSkills();
    await corruptByte(opened.handle.directory, 'SKILL.md');
    await registry.transferOwner(admin, opened.info.id, bob.id);
    const [transferred] = await registry.installedSkills();
    assert.equal(transferred.info.owner, bob.id);
    assert.equal(bed.tamper.length, 1);
    assert.equal(transferred.info.digest, opened.info.digest);
    await kit.authorizations.revoke(admin, { permission: 'publish', subject: bob.id, object: opened.info.id + '@1.0.0' });
    await registry.uninstall(admin, skills[1]);
    assert.deepEqual((await registry.installedSkills()).map(p => p.info.id), skills.slice(2).sort());
    await registry.deactivate(admin, products[0]);
    assert.deepEqual((await registry.activeProducts()).map(p => p.info.id), products.slice(1));
  });
});
