// A workflow several product lines qualify for (W03 R[5]: it is bound by the catalogs it needs) runs for the line the caller names.
// A build the caller names instead (W03 R[0]: a declared build) settles the line when exactly one of those lines has a build of that
// name: no other line could run it. With no build, a build no line has, or a build several lines have, the caller is asked for the
// line as before; a line he names is never changed by the build.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startPostgres } from '../../testing/postgres.ts';
import { openHarness, sandboxSkip } from './testing/harness.ts';
import { BUILDS, ROOTS } from './testing/knowledge.ts';
import { writePack, type PackSpec } from './testing/packs.ts';

/** A read both synthetic lines can serve: it needs the catalog each of them provides. */
const SHARED: PackSpec = { id: 'synthetic-shared', version: '1.0.0', kind: 'workflow', title: 'Synthetic shared read', description: 'Synthetic read every line with the catalog can serve', files: {
  'workflow.json': { json: { schema: 'workflow@1', inputs: [{ slot: 'subject', role: 'subject', description: 'synthetic JSON', accepts: ['application/json'], required: true, many: false }], parameters: [], product: { catalogs: ['commands@1'] }, subject: 'subject', projection: { module: 'functions/project.ts' } } },
  'requirements.json': { json: { schema: 'requirements@1', requirements: [{ key: 'probe', name: 'Synthetic probe', description: 'Echo the target', target: 'run', required: true, done_rule: 'bookkeeping', layers: ['static'], accepted_producer: 'fact', checks: ['probe'], error_handling: [] }] } },
  'checks.json': { json: { schema: 'checks@1', checks: [{ id: 'probe', applies: 'run', judges: 'subject', reads: { roles: ['subject'] }, tier: 'advisory', function: { module: 'functions/check.ts' }, subject: { module: 'functions/subject.ts' } }] } },
  'slots.schema.json': { json: { schema: 'slots@1', item: {}, run: {} } },
  'SKILL.md': 'Read one synthetic source',
  'functions/project.ts': `export default input=>({items:[{id:'one',label:'Synthetic',location:{slot:'subject',parser:'json@1',selector:'p'},fields:{}}],warnings:[]});`,
  'functions/subject.ts': `export default input=>({context:input.context});`,
  'functions/check.ts': `export default input=>[{verdict:'support',statement:'Scripted probe',grounds:[],tier:'advisory'}];`,
} };

test('among several lines that qualify, a build the caller names settles the line when exactly one of them has it', { skip: await sandboxSkip() }, async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const h = await openHarness(pg);
  t.after(() => h.close());
  const dir = await mkdtemp(join(tmpdir(), 'hub-target-build-line-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await h.workflows.add(await writePack(dir, SHARED));
  h.workflows.assign(h.alice.id, SHARED.id);
  const subject = { reference: await h.upload(h.alice, Buffer.from('{"synthetic":true}')) };
  const start = (extra: Record<string, unknown>) => h.service.startRunDetailed(h.alice, { pack: SHARED.id, inputs: { subject }, ...extra }, h.call());
  const asksForLine = (answer: Awaited<ReturnType<typeof start>>['answer'], why: string) => {
    assert.equal(answer.call_result, 'error', why);
    assert.deepEqual([answer.errors[0].code, answer.errors[0].path], ['REFERENCE_UNRESOLVED', '/product'], why);
    assert.match(answer.errors[0].message, /有 2 条产品线都能用，请用 product 参数指定一条/, why);
    assert.deepEqual([...(answer.errors[0].options ?? [])].sort(), ['Grove', 'Meadow', 'Pasture'], 'every name of every line that qualifies');
  };

  // Nothing named: two lines qualify, and the caller is asked.
  asksForLine((await start({})).answer, 'no build, no line');

  // A build only one line has: that line, with the build declared and the line derived from it.
  const grove = await start({ build: 'Rel_GROVE_1_0_4' });
  assert.equal(grove.answer.call_result, 'ok', JSON.stringify(grove.answer.errors));
  assert.deepEqual([grove.answer.run!.product, grove.answer.run!.build, grove.answer.run!.root], ['grove', 'Rel_GROVE_1_0_4', ROOTS.grove104]);
  const basis = (await h.service.getRun(h.alice, grove.answer.run!.run))!.run.target_basis;
  assert.deepEqual(basis.slice(0, 3).map((claim) => [claim.statement.data?.field, claim.qualifier.provenance]), [['product', 'projected'], ['version', 'projected'], ['build', 'declared']], 'the line is derived by rule, the build is what the caller said');
  assert.match(basis[0]!.statement.text, /能用的 2 条产品线里，只有它有运行者指定的构建 Rel_GROVE_1_0_4/);
  assert.deepEqual([basis[0]!.statement.data?.by_build, basis[0]!.statement.data?.lines_examined], ['Rel_GROVE_1_0_4', 2]);

  // An alias of a build is a name of that build (the same lookup as the build step).
  const pasture = await start({ build: 'Rel_PASTURE_3_2_9' });
  assert.equal(pasture.answer.call_result, 'ok', JSON.stringify(pasture.answer.errors));
  assert.deepEqual([pasture.answer.run!.product, pasture.answer.run!.root], ['meadow', ROOTS.meadow329]);

  // A build no line has settles nothing; neither does a part of a name.
  asksForLine((await start({ build: 'Rel_NOWHERE_0_0_1' })).answer, 'a build of no line');
  asksForLine((await start({ build: 'GROVE' })).answer, 'a part of a name is not a name');

  // A build both lines have settles nothing either.
  const shared = { ...BUILDS.grove![0]!, name: 'Rel_SHARED_9', base: 'Rel_SHARED_9' };
  BUILDS.grove!.push(shared);
  BUILDS.meadow!.push({ ...shared, family: 'Meadow', line: '3.3', root: ROOTS.meadow331 });
  t.after(() => { BUILDS.grove!.pop(); BUILDS.meadow!.pop(); });
  asksForLine((await start({ build: 'Rel_SHARED_9' })).answer, 'a build of two lines');

  // A line the caller names is the line: the build is then checked inside it, never the other way round.
  const named = await start({ product: 'Grove', build: 'Rel_MEADOW_3_2_9' });
  assert.equal(named.answer.call_result, 'error');
  assert.deepEqual([named.answer.errors[0].code, named.answer.errors[0].path], ['REFERENCE_UNRESOLVED', '/build']);

  // One line the caller can read is the only one that qualifies: nothing to settle, as before.
  h.packs.readable = new Set(['grove']);
  const only = await start({});
  assert.equal(only.answer.call_result, 'ok', JSON.stringify(only.answer.errors));
  assert.equal(only.answer.run!.product, 'grove');
});

test('the line id a run reports as its product is accepted as the product of a later call, whatever the names of the line are', { skip: await sandboxSkip() }, async (t) => {
  const pg = await startPostgres();
  t.after(() => pg.stop());
  const h = await openHarness(pg);
  t.after(() => h.close());
  const dir = await mkdtemp(join(tmpdir(), 'hub-target-line-id-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await h.workflows.add(await writePack(dir, SHARED));
  h.workflows.assign(h.alice.id, SHARED.id);
  // A line whose id is none of its names.
  const grove = h.packs.handles.find((handle) => handle.product.id === 'grove')!;
  const names = grove.product.names;
  grove.product.names = ['Orchard'];
  t.after(() => { grove.product.names = names; });
  const subject = { reference: await h.upload(h.alice, Buffer.from('{"synthetic":true}')) };
  const start = (extra: Record<string, unknown>) => h.service.startRunDetailed(h.alice, { pack: SHARED.id, inputs: { subject }, ...extra }, h.call());

  const first = await start({ build: 'Rel_GROVE_1_0_4' });
  assert.equal(first.answer.call_result, 'ok', JSON.stringify(first.answer.errors));
  assert.equal(first.answer.run!.product, 'grove', 'the run reports the line by its id');
  const again = await start({ product: first.answer.run!.product, build: 'Rel_GROVE_1_0_4' });
  assert.equal(again.answer.call_result, 'ok', JSON.stringify(again.answer.errors));
  assert.deepEqual([again.answer.run!.product, again.answer.run!.root], ['grove', ROOTS.grove104]);
  const byName = await start({ product: 'orchard', build: 'Rel_GROVE_1_0_4' });
  assert.equal(byName.answer.call_result, 'ok', 'a name of the line, in any case');
  const neither = await start({ product: 'Grove', build: 'Rel_GROVE_1_0_4' });
  assert.equal(neither.answer.call_result, 'error', 'a word that is neither a name nor the id of a line');
  assert.match(neither.answer.errors[0].message, /不是这个任务包能用的产品线/);
});
