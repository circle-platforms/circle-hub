// Decision 232: a run seals its inputs when it is opened, and a client that is about to go on with it asks the Hub whether a run opened now would seal
// the same (GET /run-export/<run>/inputs). Here the product pack of the run's build is published again with another command policy: the answer about the
// earlier run names the knowledge, and a run opened after that is its own measure; then the object the run read is edited, and the answer names that source.
// A run whose roots an earlier run settles, named beside it or bound to it by run number, is opened without waiting for the sources to be checked again;
// a run bound to none waits for that check.
// Synthetic product and source only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createTestHub } from '../../hub/server/testing-real.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';
import { requestHttp } from './support/console.ts';

const BUILD = { name: 'Demo_10_7', family: 'SyntheticInputsProduct', line: '10.7', base: 'Demo_10_7', platform: null, built_at: null, released_at: '2026-01-01T00:00:00.000Z', sources: { page: 'demo-inputs:item:1' } };
const POLICY = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }] };

test('the Hub tells of a run whether a run opened now would seal the same knowledge and pack, and names the knowledge once the product pack was published again', { timeout: 180_000 }, async (t) => {
  const postgres = await startPostgres();
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-run-inputs-'));
  let unavailable = false;
  let text = 'Synthetic source';
  /** While it is set, the source has been asked for the page the build is made from and does not answer yet. */
  let held: { asked: PromiseWithResolvers<void>; answer: PromiseWithResolvers<void> } | null = null;
  const server = createServer(async (request, response) => {
    if (held !== null && request.url === '/items/1') { held.asked.resolve(); await held.answer.promise; }
    if (unavailable && request.url === '/items/1') { response.writeHead(503).end(); return; }
    response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ text }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const hub = await createTestHub({ postgres, repositoryPacks: ['source-read'], stubs: false, requireOsIsolation: false });
  t.after(async () => { await hub.close(); await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))); await postgres.stop(); await rm(scratch, { recursive: true, force: true }); });

  await hub.publishPack(await writePack(scratch, { id: 'demo-inputs-source', version: '1.0.0', kind: 'system', title: '合成来源', description: '回环合成只读来源', files: {
    'system.json': { json: { schema: 'system@1', title: 'Synthetic source', roles: [{ name: 'api' }], auth: { kind: 'none' }, routes: [{ id: 'item', role: 'api', method: 'GET', path: '/items/{id}', response: 'json', max_bytes: 1048576, read: true }], reads: [{ name: 'item', external: 'demo-inputs:item', request: { route: 'item', params: { id: '{id}' } }, project: { module: 'functions/project.ts' } }] } },
    'functions/project.ts': 'export default function(){return {artifacts:[],warnings:[]};}',
  } }));
  await hub.addResource({ system_pack: 'demo-inputs-source@1.0.0', name: '合成输入来源', environment: 'test', origins: { api: `http://127.0.0.1:${address.port}` }, allow_plaintext: [`http://127.0.0.1:${address.port}`] });
  const product = (version: string, policy: Record<string, unknown>) => writePack(scratch, { id: 'demo-inputs-product', version, kind: 'product', title: '合成输入产品', description: '合成声明', files: {
    'product.json': { json: { schema: 'product@1', id: 'demo-inputs-product', title: '合成输入产品', names: ['SyntheticInputsProduct'], catalogs: [], command_policy: policy,
      sync: { start: ['demo-inputs:item:1'], plan: { module: 'functions/plan.ts' } },
      producers: [{ id: 'words', title: '合成词', function: { module: 'functions/produce.ts' }, inputs: { page: { source: 'page' } } }] } },
    'functions/plan.ts': `export default function(){return {fetch:[],done:true,builds:${JSON.stringify([BUILD])}};}`,
    // The entry names the page it was made from, so a page that was edited gives the build another root when the product line is synced again.
    'functions/produce.ts': "export default function(input){return {entries:[{kind:'definition',path:'/words',statement:'synthetic words of page '+input.slots.page.sha256.slice(0,12),data:{},fragments:[{slot:'page',parser:'json@1',selector:'p/text'}],applicability:null}],warnings:[]};}",
  } });
  await hub.publishPack(await product('1.0.0', POLICY));
  const synced = await hub.knowledgeSync('demo-inputs-product');
  assert.equal(synced.error, null); assert.equal(synced.counts.produced, 1, JSON.stringify(synced.builds));

  const client = await hub.client(hub.admin.token);
  t.after(() => client.close());
  const open = async (): Promise<string> => {
    const answer = await client.call('start_run', { pack: 'source-read', product: 'SyntheticInputsProduct', build: BUILD.name, inputs: { external: { external: 'demo-inputs:item:1' } } });
    assert.equal(answer.isError, false, JSON.stringify(answer.content).slice(0, 600));
    return String((answer.structuredContent as { run: { run: string } }).run.run);
  };
  const ask = async (run: string) => {
    const reply = await requestHttp(hub.port, `/run-export/${run}/inputs`, { headers: { authorization: 'Bearer ' + hub.admin.token } });
    assert.equal(reply.status, 200, reply.body.slice(0, 300));
    return JSON.parse(reply.body) as { schema: string; run: string; pack: { sealed: string; now: string | null; changed: boolean | null }; knowledge: { sealed: { root: string; product_pack: string | null }; now: { root: string; product_pack: string } | null; changed: boolean | null } | null; sources: Array<{ slot: string | null; external: string; changed: boolean | null }> };
  };

  const first = await open();
  const same = await ask(first);
  const item = (changed: boolean) => [{ slot: 'external', external: 'demo-inputs:item:1', changed }];
  assert.deepEqual([same.schema, same.run, same.pack.changed, same.knowledge?.changed, same.sources], ['run-inputs@1', first, false, false, item(false)], JSON.stringify(same));
  assert.deepEqual(same.knowledge?.now, same.knowledge?.sealed);

  // The product pack is published again with another command policy: the root of the build is made again by it when a run next names the build,
  // and that is what the answer about the earlier run resolves.
  await hub.publishPack(await product('1.0.1', { ...POLICY, configuration_access: ['DEMO_LEVEL_CONFIG'] }));
  const after = await ask(first);
  assert.deepEqual([after.pack.changed, after.knowledge?.changed, after.sources], [false, true, item(false)], JSON.stringify(after));
  assert.notEqual(after.knowledge?.now?.product_pack, after.knowledge?.sealed.product_pack);

  // A run opened now seals what the answer said a run opened now would seal, and is the same as itself.
  const second = await open();
  const own = await ask(second);
  assert.deepEqual([own.knowledge?.changed, own.knowledge?.sealed, own.sources], [false, after.knowledge?.now, item(false)], JSON.stringify(own));

  // A run opened beside another (knowledge_of, K01 R[6]) reads the knowledge that run locked wherever that can be done. The first run's knowledge was
  // made by the earlier version of the product pack: its roots are not kept, the run is opened all the same and locks what a run opened now locks.
  // Beside the second run, of this version, it is opened on that run's root.
  const beside = (run: string) => client.call('start_run', { pack: 'source-read', product: 'SyntheticInputsProduct', build: BUILD.name, knowledge_of: run, inputs: { external: { external: 'demo-inputs:item:1' } } });
  const notKept = await beside(first);
  assert.equal(notKept.isError, false, JSON.stringify(notKept.content).slice(0, 600));
  // the basis of the build names the run that was named and whether its roots are the ones the run locks
  const basisOfBuild = (answer: typeof notKept) => (answer.structuredContent as { run: { target_basis: Array<{ statement: { data?: { field?: string; knowledge_of?: unknown; root_from_runs?: string[] } } }> } }).run.target_basis.find((claim) => claim.statement.data?.field === 'build')?.statement.data;
  const named = (answer: typeof notKept): unknown => basisOfBuild(answer)?.knowledge_of;
  assert.deepEqual(named(notKept), { run: first, followed: false });
  assert.deepEqual((await ask(String((notKept.structuredContent as { run: { run: string } }).run.run))).knowledge?.sealed, own.knowledge?.sealed, 'the roots of a run of another product pack version are not kept');
  assert.notDeepEqual(own.knowledge?.sealed, same.knowledge?.sealed);
  const followed = await beside(second);
  assert.equal(followed.isError, false, JSON.stringify(followed.content).slice(0, 600));
  assert.deepEqual(named(followed), { run: second, followed: true });
  // a workflow started with no product line locks no root: the member has nothing to act on there, and the run is opened
  const unbound = await client.call('start_run', { pack: 'source-read', knowledge_of: second, inputs: { external: { external: 'demo-inputs:item:1' } } });
  assert.equal(unbound.isError, false, JSON.stringify(unbound.content).slice(0, 600));
  assert.deepEqual((await ask(String((followed.structuredContent as { run: { run: string } }).run.run))).knowledge?.sealed, own.knowledge?.sealed);

  // The object the run read is edited in its system: the answer names that source.
  text = 'Synthetic source, edited';
  assert.deepEqual((await ask(second)).sources, item(true));

  // The product line is synced again and reads the edited page: the build has a new root, made by the same version of the product pack. A run
  // opened now locks it. A run opened beside the second run locks the root the second run locked, not the current one.
  const again = await hub.knowledgeSync('demo-inputs-product');
  assert.equal(again.error, null);
  const current = (await ask(await open())).knowledge?.sealed;
  assert.notEqual(current?.root, own.knowledge?.sealed.root, 'the sync gave the build another root');
  assert.equal(current?.product_pack, own.knowledge?.sealed.product_pack);
  const kept = await beside(second);
  assert.equal(kept.isError, false, JSON.stringify(kept.content).slice(0, 600));
  assert.deepEqual(named(kept), { run: second, followed: true });
  assert.deepEqual((await ask(String((kept.structuredContent as { run: { run: string } }).run.run))).knowledge?.sealed, own.knowledge?.sealed);

  // A workflow whose runs take the result of an earlier run by its run number.
  await hub.publishPack(await writePack(scratch, { id: 'demo-inputs-next', version: '1.0.0', kind: 'workflow', title: '合成后续步骤', description: '合成声明', files: {
    'workflow.json': { json: { schema: 'workflow@1', parameters: [], product: { catalogs: [] }, subject: 'external', projection: { module: 'functions/project.ts' }, refresh: { module: 'functions/refresh.ts', reads: [] }, inputs: [
      { slot: 'external', role: 'subject', description: '合成来源', accepts: ['demo-inputs:item'], required: true, many: false },
      { slot: 'earlier', role: 'expected', description: '前一步的运行号', accepts: ['application/json'], required: true, many: false, from_runs: { pack: 'source-read', after_start: true } },
    ] } },
    'requirements.json': { json: { schema: 'requirements@1', requirements: [{ key: 'note', name: '记录', description: '合成记录', target: 'item', required: true, done_rule: 'bookkeeping', layers: ['static'], accepted_producer: 'judgment', checks: [], error_handling: [] }] } },
    'checks.json': { json: { schema: 'checks@1', checks: [] } }, 'slots.schema.json': { json: { schema: 'slots@1', item: { note: { min: 1, max: 1 } }, run: {} } }, 'SKILL.md': '# 合成后续步骤\n',
    'functions/project.ts': "export default function(){return {items:[{id:'one',label:'合成条目',location:{parser:'json@1',selector:'p/text'},fields:{}}],warnings:[]};}",
    'functions/refresh.ts': "export default function(){return {items:[{id:'one',late:{}}]};}",
  } }));

  // The source does not answer for the page the build is made from. A run beside the second run, or bound to it by its number, locks that run's roots
  // whatever the page says: it is opened meanwhile, and the source is not asked for it. A run that is bound to none is opened once the source has answered.
  const page = held = { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>() };
  const external = { external: 'demo-inputs:item:2' };
  const start = (more: Record<string, unknown> = {}) => client.call('start_run', { pack: 'source-read', product: 'SyntheticInputsProduct', build: BUILD.name, inputs: { external }, ...more });
  const firstOf = (opened: Promise<unknown>) => Promise.race([opened.then(() => 'the run is opened'), page.asked.promise.then(() => 'the source is asked')]);
  try {
    const settled = start({ knowledge_of: second });
    assert.equal(await firstOf(settled), 'the run is opened');
    assert.deepEqual(named(await settled), { run: second, followed: true });
    const bound = start({ pack: 'demo-inputs-next', inputs: { external, earlier: { run: second } } });
    assert.equal(await firstOf(bound), 'the run is opened');
    const answer = await bound;
    assert.equal(answer.isError, false, JSON.stringify(answer.content).slice(0, 600));
    assert.deepEqual(basisOfBuild(answer)?.root_from_runs, [second]);
    const order: string[] = [];
    const unsettled = start().finally(() => order.push('the run is opened'));
    assert.equal(await firstOf(unsettled), 'the source is asked');
    order.push('the source answers');
    page.answer.resolve();
    assert.equal((await unsettled).isError, false);
    assert.deepEqual(order, ['the source answers', 'the run is opened']);
  } finally { held = null; page.answer.resolve(); }

  unavailable = true;
  const fallback = await start();
  assert.equal(fallback.isError, false);
  assert.ok((fallback.structuredContent as { notices?: string[] }).notices?.some(line => /could not confirm/.test(line)));
  assert.doesNotMatch(JSON.stringify(fallback.content), /503 Service Unavailable/);
  const checked = await ask((fallback.structuredContent as { run: { run: string } }).run.run);
  assert.equal(checked.knowledge?.changed, null);
  assert.ok(checked.knowledge && 'reason' in checked.knowledge && checked.knowledge.reason);
  assert.doesNotMatch(String(checked.knowledge.reason), /503|demo-inputs:item/);

  // Only the runner and an administrator are answered; another run id of the right shape is not a run.
  const none = await requestHttp(hub.port, '/run-export/run_00000000000000000000000000/inputs', { headers: { authorization: 'Bearer ' + hub.admin.token } });
  assert.equal(none.status, 404);
});
