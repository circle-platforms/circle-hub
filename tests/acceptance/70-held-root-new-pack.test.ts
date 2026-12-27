// A version the Hub holds was produced by the product pack published then. When a later version of the pack changes what it freezes into
// a root (here the command policy), a run that names the build gets a root produced again by the current pack from the kept originals,
// also when the build source no longer lists the build and `knowledge sync` cannot reach it. Synthetic product and source only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createTestHub, type TestHub } from '../../hub/server/testing-real.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';

const BUILD = { name: 'Demo_10_6', line: '10.6', base: 'Demo_10_6', platform: null, built_at: null, released_at: '2026-01-01T00:00:00.000Z', sources: { page: 'demo-policy:item:1' } };
const POLICY = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [{ source_prefix: '/commands', inverse_prefix: '/commands/no' }] };

let postgres: TemporaryPostgres, hub: TestHub, scratch: string;
/** What happens to a request before the source answers it. */
let beforeReply: ((path: string) => Promise<void>) | undefined;
const server = createServer(async (request, response) => {
  await beforeReply?.(request.url!);
  response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ text: 'Synthetic source' }));
});

// One Hub and one source for the file; every test has a product of its own.
before(async () => {
  postgres = await startPostgres();
  scratch = await mkdtemp(join(tmpdir(), 'circle-hub-held-root-'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, requireOsIsolation: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  await hub.publishPack(await writePack(scratch, { id: 'demo-policy-source', version: '1.0.0', kind: 'system', title: '合成来源', description: '回环合成只读来源', files: {
    'system.json': { json: { schema: 'system@1', title: 'Synthetic source', roles: [{ name: 'api' }], auth: { kind: 'none' }, routes: [{ id: 'item', role: 'api', method: 'GET', path: '/items/{id}', response: 'json', max_bytes: 1048576, read: true }], reads: [{ name: 'item', external: 'demo-policy:item', request: { route: 'item', params: { id: '{id}' } }, project: { module: 'functions/project.ts' } }] } },
    'functions/project.ts': 'export default function(){return {artifacts:[],warnings:[]};}',
  } }));
  await hub.addResource({ system_pack: 'demo-policy-source@1.0.0', name: '合成策略来源', environment: 'test', origins: { api: `http://127.0.0.1:${address.port}` }, allow_plaintext: [`http://127.0.0.1:${address.port}`] });
});
after(async () => {
  await hub?.close();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  await postgres?.stop();
  if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
});

/** Publishes a version of one synthetic product, whose source lists the build or not. */
async function publish(id: string, version: string, policy: Record<string, unknown>, listed: boolean, sync: { start: string[]; max_reads?: number } = { start: ['demo-policy:item:1'] }): Promise<void> {
  // A build carries one of the names of its product.
  const name = 'SyntheticPolicyProduct-' + id, builds = listed ? [{ ...BUILD, family: name }] : [];
  await hub.publishPack(await writePack(scratch, { id, version, kind: 'product', title: '合成策略产品 ' + id, description: '合成声明', files: {
    'product.json': { json: { schema: 'product@1', id, title: '合成策略产品 ' + id, names: [name], catalogs: [], command_policy: policy,
      sync: { ...sync, plan: { module: 'functions/plan.ts' } },
      producers: [{ id: 'words', title: '合成词', function: { module: 'functions/produce.ts' }, inputs: { page: { source: 'page' }, guide: { external: 'demo-policy:item:2' } } }] } },
    'functions/plan.ts': `export default function(){return {fetch:[],done:true,builds:${JSON.stringify(builds)}};}`,
    'functions/produce.ts': "export default function(){return {entries:[{kind:'definition',path:'/words',statement:'synthetic words',data:{},fragments:[{slot:'page',parser:'json@1',selector:'p/text'}],applicability:null}],warnings:[]};}",
  } }));
}

test('a build the source no longer lists is produced again by a newer product pack when a run names it, and its root carries the new command policy', { timeout: 120_000 }, async () => {
  await publish('demo-policy-held', '1.0.0', POLICY, true);
  const first = await hub.knowledgeSync('demo-policy-held');
  assert.equal(first.error, null); assert.equal(first.counts.produced, 1, JSON.stringify(first.builds));
  const held = first.builds.find((build) => build.composition)!;
  assert.equal((await hub.hub.knowledge.store.composition(held.composition!))?.command_policy?.configuration_access, undefined);

  // The next version declares the configuration levels, and its source no longer lists the build: the sync cannot reach it.
  await publish('demo-policy-held', '1.0.1', { ...POLICY, configuration_access: ['DEMO_LEVEL_CONFIG'] }, false);
  const second = await hub.knowledgeSync('demo-policy-held');
  assert.equal(second.counts.produced, 0, JSON.stringify(second.builds));

  const ready = await hub.hub.knowledge.ensureVersionReady!('demo-policy-held', { build: BUILD.name, line: null }, hub.admin.principal);
  assert.ok(ready.ok && ready.root, JSON.stringify(ready));
  assert.notEqual(ready.root.composition, held.composition, 'the root is produced again');
  const body = await hub.hub.knowledge.store.composition(ready.root.composition);
  assert.deepEqual(body?.command_policy?.configuration_access, ['DEMO_LEVEL_CONFIG']);
  assert.equal(body?.producer.version, '1.0.1');

  const again = await hub.hub.knowledge.ensureVersionReady!('demo-policy-held', { build: BUILD.name, line: null }, hub.admin.principal);
  assert.equal(again.root?.composition, ready.root.composition, 'a root the current pack produced is not produced again');
});

test('a cold build overlaps pages of one plan round and concurrent callers keep the same ordered reading', { timeout: 90_000 }, async (t) => {
  let both = Promise.withResolvers<void>();
  const paths: string[] = [];
  let active = 0, peak = 0;
  beforeReply = async path => {
    paths.push(path);
    peak = Math.max(++active, peak);
    if (active === 2) both.resolve();
    await both.promise;
    active--;
  };
  t.after(() => { beforeReply = undefined; });
  const start = ['1', '2', '1', '3', '4'].map(n => 'demo-policy:item:' + n);
  await publish('demo-policy-cold', '1.0.0', POLICY, true, { start, max_reads: 3 });
  const read = () => hub.hub.knowledge.ensureVersionReady!('demo-policy-cold', { build: BUILD.name }, hub.admin.principal);
  const [first, second] = await Promise.all([read(), read()]);
  assert.ok(first.ok && first.root, JSON.stringify(first));
  assert.equal(second.root?.composition, first.root.composition);
  assert.equal(peak, 2);
  assert.deepEqual(paths.sort(), ['/items/1', '/items/2', '/items/3']);
  assert.deepEqual(first.searched.map(row => row.location), [start[0], start[1], start[3]]);
  assert.deepEqual(second.searched, first.searched);

  // The held version checks its originals on the next request. A successful read is not a permanent cache hit.
  paths.length = 0;
  peak = 0;
  both = Promise.withResolvers<void>();
  const revalidated = await read();
  assert.equal(peak, 2);
  assert.deepEqual(paths.sort(), ['/items/1', '/items/2']);
  assert.equal(revalidated.root?.composition, first.root.composition);
  assert.equal(revalidated.updated, false);
});

test('build and line are separate parts of the identity of an in-flight reading', { timeout: 90_000 }, async () => {
  await publish('demo-policy-identity', '1.0.0', POLICY, false);
  const targets = [{ build: 'A\nB', line: 'C' }, { build: 'A', line: 'B\nC' }];
  const replies = await Promise.all(targets.map(target => hub.hub.knowledge.ensureVersionReady!('demo-policy-identity', target, hub.admin.principal)));
  assert.deepEqual(replies.map(reply => reply.query), targets.map(target => [target.build, target.line]));
});
