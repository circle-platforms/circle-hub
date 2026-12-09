// A version line is seeded from a manual directory in SVN, read as one revision of the whole directory. The Hub seeds the line
// again by itself when a build of the line is next named and something it was seeded from is no longer the same: the directory
// got a new revision (a file was added), or a newer version of the product pack was published and synced. The producer then
// receives the file group the listing read now names. Synthetic product, repository and source only.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { knowledgeSeed, parseKnowledgeSeedArgs } from '../../hub/knowledge/api.ts';
import { createTestHub } from '../../hub/server/testing-real.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';

const PRODUCT = 'demo-book-product';
const LINE = '10.6';
const BUILD = { name: 'Book_10_6', family: 'SyntheticBookProduct', line: LINE, base: 'Book_10_6', platform: null, built_at: null, released_at: '2026-01-01T00:00:00.000Z', sources: { tree: 'demo-book:item:tree' } };
const REPOSITORY = '/repository';
const DIRECTORY = 'synthetic/' + LINE;

// The manual producer as a product pack writes it: the listing names the files, and a group that is not those files is refused.
const MANUAL = `export default function (input: any): unknown {
  const meta = input.slots.meta;
  if (!meta) return { entries: [], warnings: [] };
  const files = input.lists?.files ?? [];
  const listed = meta.model.members.filter((member: any) => member.directory !== true).map((member: any) => member.external);
  const given = files.map((file: any) => file.external);
  if (listed.length !== given.length || listed.some((id: string) => !given.includes(id))) throw new Error('the file group is not the one the listing names');
  return { entries: files.map((file: any, index: number) => ({ kind: 'definition', path: '/manual/n' + String(index), statement: file.model.raw_utf8, data: {}, fragments: [{ slot: 'files', source: file.sha256, parser: 'text@1', selector: 'l/1' }], applicability: null })), warnings: [] };
}
`;

const row = (href: string, revision: string, size: number | null): string =>
  '<D:response xmlns:D="DAV:"><D:href>' + href + '</D:href><D:propstat><D:prop><D:resourcetype>' + (size === null ? '<D:collection/>' : '') + '</D:resourcetype><D:version-name>' + revision + '</D:version-name>'
  + (size === null ? '' : '<D:getcontentlength>' + String(size) + '</D:getcontentlength>') + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>';
const multistatus = (rows: string[]): string => '<D:multistatus xmlns:D="DAV:">' + rows.join('') + '</D:multistatus>';

test('a seeded version line is seeded again when a build of it is next named after its manual directory got a new revision, and after a newer product pack was synced', { timeout: 180_000 }, async (t) => {
  const postgres = await startPostgres();
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-seeded-line-'));
  // The repository: each revision is the whole directory at that revision, the last one is the head.
  const revisions = new Map<string, Record<string, string>>([['17', { 'book.adoc': '192.0.2.32 book page' }]]);
  const head = (): string => [...revisions.keys()].at(-1)!;
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? '');
    const send = (status: number, type: string, body: string): void => { response.statusCode = status; response.setHeader('content-type', type); response.end(body); };
    if (request.method === 'GET' && path.startsWith('/items/')) return send(200, 'application/json', JSON.stringify({ text: 'Synthetic source' }));
    if (request.method === 'PROPFIND' && path === REPOSITORY + '/' + DIRECTORY + '/') return send(207, 'application/xml', multistatus([row(path, head(), null)]));
    const pinned = /^\/repository\/!svn\/rvr\/([0-9]+)\/synthetic\/10\.6\/(.*)$/.exec(path);
    const files = pinned === null ? undefined : revisions.get(pinned[1]);
    if (pinned === null || files === undefined) return send(404, 'text/plain', 'Absent');
    if (request.method === 'PROPFIND' && pinned[2] === '') return send(207, 'application/xml', multistatus([row(path, pinned[1], null), ...Object.entries(files).map(([name, body]) => row(path + name, pinned[1], Buffer.byteLength(body)))]));
    if (request.method === 'GET' && files[pinned[2]] !== undefined) return send(200, 'text/plain', files[pinned[2]]);
    return send(404, 'text/plain', 'Absent');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + String(address.port);
  const hub = await createTestHub({ postgres, repositoryPacks: ['svn'], stubs: false, requireOsIsolation: false });
  t.after(async () => { await hub.close(); await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))); await postgres.stop(); await rm(scratch, { recursive: true, force: true }); });

  await hub.publishPack(await writePack(scratch, { id: 'demo-book-source', version: '1.0.0', kind: 'system', title: '合成来源', description: '回环合成只读来源', files: {
    'system.json': { json: { schema: 'system@1', title: 'Synthetic source', roles: [{ name: 'api' }], auth: { kind: 'none' }, routes: [{ id: 'item', role: 'api', method: 'GET', path: '/items/{id}', response: 'json', max_bytes: 1048576, read: true }], reads: [{ name: 'item', external: 'demo-book:item', request: { route: 'item', params: { id: '{id}' } }, project: { module: 'functions/project.ts' } }] } },
    'functions/project.ts': 'export default function(){return {artifacts:[],warnings:[]};}',
  } }));
  await hub.addResource({ system_pack: 'demo-book-source@1.0.0', name: '合成来源', environment: 'test', origins: { api: origin }, allow_plaintext: [origin] });
  const svn = hub.published.find((pack) => pack.id === 'svn')!;
  const repository = await hub.addResource({ system_pack: 'svn@' + svn.version, name: '合成仓库', environment: 'test', origins: { svn: origin + REPOSITORY }, allow_plaintext: [origin], settings: { repository_path: REPOSITORY } });
  await hub.setCredential(repository.id, 'authorization', 'Basic ' + randomBytes(24).toString('base64'));

  const product = (version: string) => writePack(scratch, { id: PRODUCT, version, kind: 'product', title: '合成手册产品', description: '合成声明', files: {
    'product.json': { json: { schema: 'product@1', id: PRODUCT, title: '合成手册产品', names: ['SyntheticBookProduct'], catalogs: [],
      sync: { start: ['demo-book:item:1'], plan: { module: 'functions/plan.ts' } },
      producers: [
        { id: 'command-tree', title: '合成命令树', function: { module: 'functions/tree.ts' }, inputs: { tree: { source: 'tree' } } },
        { id: 'manual', title: '合成手册', function: { module: 'functions/manual.ts' }, params: { root: 'synthetic/{line}' }, inputs: {
          cli: { external: 'demo-book:item:cli', optional: true }, app: { external: 'demo-book:item:app', optional: true },
          meta: { source: 'book_meta', optional: true }, files: { source: 'book_files', many: true, optional: true, parser: 'text@1' },
        } },
      ] } },
    'functions/plan.ts': 'export default function(){return {fetch:[],done:true,builds:' + JSON.stringify([BUILD]) + '};}',
    'functions/tree.ts': "export default function(){return {entries:[{kind:'definition',path:'/words',statement:'synthetic words',data:{},fragments:[{slot:'tree',parser:'json@1',selector:'p/text'}],applicability:null}],warnings:[]};}",
    'functions/manual.ts': MANUAL,
  } });
  const knowledge = hub.hub.knowledge;
  const composed = async (composition: string) => (await knowledge.store.composition(composition))!;
  const repositoryFiles = async (composition: string): Promise<string[]> => (await composed(composition)).sources.map((source) => source.external).filter((id) => id.startsWith('svn:file:')).sort();
  const fileAt = (revision: string, name: string): string => 'svn:file:' + revision + '/' + encodeURIComponent(DIRECTORY + '/' + name);
  const named = () => knowledge.ensureVersionReady!(PRODUCT, { build: BUILD.name, line: null }, hub.admin.principal);

  await hub.publishPack(await product('1.0.0'));
  assert.equal((await hub.knowledgeSync(PRODUCT)).error, null);
  const seeded = await knowledgeSeed(knowledge, hub.hub.packs, hub.admin.principal, parseKnowledgeSeedArgs(['--product', PRODUCT, '--line', LINE, '--build', BUILD.name, '--basis', '合成：育一条版本线']), hub.hub.resources);
  assert.equal(seeded.ok, true, JSON.stringify(seeded));
  assert.deepEqual(await repositoryFiles(seeded.composition!), [fileAt('17', 'book.adoc')]);
  assert.equal((await named()).root?.composition, seeded.composition, 'a line whose sources and product pack are the ones it was seeded from is not seeded again');

  // The directory gets a file: the listing read now names two files, the group the line was seeded from one.
  revisions.set('18', { ...revisions.get('17')!, 'notes.adoc': '192.0.2.33 notes page' });
  const moved = await named();
  assert.ok(moved.ok && moved.root, JSON.stringify(moved));
  assert.notEqual(moved.root.root, seeded.root, 'the line is seeded again: ' + JSON.stringify(moved));
  assert.deepEqual(await repositoryFiles(moved.root.composition), [fileAt('18', 'book.adoc'), fileAt('18', 'notes.adoc')]);
  assert.equal((await knowledge.feeding!.seedFor(PRODUCT, LINE))?.root, moved.root.root, 'the seedling of the line is the new one');

  // A newer version of the product pack is published and synced, as an administrator does: the sync produces the build's own
  // root again, and the seedling, which is what a run of the line locks, is still the earlier pack's until the line is read.
  await hub.publishPack(await product('1.0.1'));
  assert.equal((await hub.knowledgeSync(PRODUCT)).error, null);
  const repacked = await named();
  assert.ok(repacked.ok && repacked.root, JSON.stringify(repacked));
  assert.equal((await composed(repacked.root.composition)).producer.version, '1.0.1', 'the seedling is the current pack\'s: ' + JSON.stringify(repacked));
  assert.deepEqual(await repositoryFiles(repacked.root.composition), [fileAt('18', 'book.adoc'), fileAt('18', 'notes.adoc')]);
  assert.equal((await named()).root?.composition, repacked.root.composition, 'a seedling the current pack made from the sources as they are is not made again');
});
