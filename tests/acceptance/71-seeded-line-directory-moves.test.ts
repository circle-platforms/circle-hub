// A version line is seeded from a manual directory in SVN, read as one revision of the whole directory. The Hub seeds the line
// again by itself when a build of the line is next named and something it was seeded from is no longer the same: the directory
// got a new revision (a file was added), or a newer version of the product pack was published and synced. The producer then
// receives the file group the listing read now names. The listings of the directories in it are read side by side, and so are its files;
// one that cannot be read or used leaves the line as it is, is named, and ends the reading. Synthetic product, repository and source only.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { knowledgeSeed, parseKnowledgeSeedArgs } from '../../hub/knowledge/api.ts';
import { createTestHub } from '../../hub/server/testing-real.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';
import { PACK_DIR as SVN_DIR } from '../../packs/system/svn/api.ts';
import type { ReadManifest } from '../../contracts/src/resources.ts';

const PRODUCT = 'demo-book-product';
const LINE = '10.6';
const BUILD = { name: 'Book_10_6', family: 'SyntheticBookProduct', line: LINE, base: 'Book_10_6', platform: null, built_at: null, released_at: '2026-01-01T00:00:00.000Z', sources: { tree: 'demo-book:item:tree' } };
const REPOSITORY = '/repository';
const DIRECTORY = 'synthetic/' + LINE;

// The manual producer as a product pack writes it: the listings name the files, and a group that is not those files is refused.
const MANUAL = `export default function (input: any): unknown {
  const meta = input.slots.meta;
  if (!meta) return { entries: [], warnings: [] };
  const group = input.lists?.files ?? [], files = group.filter((file: any) => file.external.startsWith('svn:file:'));
  const listings = [meta.model, ...group.filter((file: any) => !files.includes(file)).map((file: any) => JSON.parse(file.model.raw_utf8))];
  const listed = listings.flatMap((listing: any) => listing.members).filter((member: any) => member.directory !== true).map((member: any) => member.external);
  const given = files.map((file: any) => file.external);
  if (listed.length !== given.length || listed.some((id: string) => !given.includes(id))) throw new Error('the file group is not the one the listing names');
  return { entries: files.map((file: any, index: number) => ({ kind: 'definition', path: '/manual/n' + String(index), statement: file.model.raw_utf8, data: {}, fragments: [{ slot: 'files', source: file.sha256, parser: 'text@1', selector: 'l/1' }], applicability: null })), warnings: [] };
}
`;

const row = (href: string, revision: string, size: number | null): string =>
  '<D:response xmlns:D="DAV:"><D:href>' + href + '</D:href><D:propstat><D:prop><D:resourcetype>' + (size === null ? '<D:collection/>' : '') + '</D:resourcetype><D:version-name>' + revision + '</D:version-name>'
  + (size === null ? '' : '<D:getcontentlength>' + String(size) + '</D:getcontentlength>') + '</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>';
const multistatus = (rows: string[]): string => '<D:multistatus xmlns:D="DAV:">' + rows.join('') + '</D:multistatus>';

test('a seeded version line is seeded again when a build of it is next named after its manual directory got a new revision, and after a newer product pack was synced', { timeout: 300_000 }, async (t) => {
  const postgres = await startPostgres();
  const scratch = await mkdtemp(join(tmpdir(), 'circle-hub-seeded-line-'));
  // The repository: each revision is the whole directory at that revision, the last one is the head. A listing in `unlisted` is not found.
  const revisions = new Map<string, Record<string, string | Buffer>>([['17', { 'book.adoc': '192.0.2.32 book page' }]]);
  const unlisted = new Set<string>();
  /** The files asked for, each as its revision and name. */
  const filesAsked: string[] = [];
  /** Once the listing `from` is asked for, the source answers nothing any more; `unanswered` are the paths asked for since. */
  let silence: { from: string; unanswered: string[] } | null = null;
  const head = (): string => [...revisions.keys()].at(-1)!;
  const server = createServer((request, response) => {
    const path = decodeURIComponent(request.url ?? '');
    const send = (status: number, type: string, body: string | Buffer): void => { response.statusCode = status; response.setHeader('content-type', type); response.end(body); };
    if (silence !== null && (silence.unanswered.length > 0 || path.endsWith(silence.from))) { silence.unanswered.push(path); return; }
    if (request.method === 'GET' && path.startsWith('/items/')) return send(200, 'application/json', JSON.stringify({ text: 'Synthetic source' }));
    if (request.method === 'PROPFIND' && path === REPOSITORY + '/' + DIRECTORY + '/') return send(207, 'application/xml', multistatus([row(path, head(), null)]));
    const pinned = /^\/repository\/!svn\/rvr\/([0-9]+)\/synthetic\/10\.6\/(.*)$/.exec(path);
    const files = pinned === null ? undefined : revisions.get(pinned[1]);
    if (pinned === null || files === undefined) return send(404, 'text/plain', 'Absent');
    if (request.method === 'PROPFIND' && !unlisted.has(pinned[1] + '/' + pinned[2])) {
      const members = new Map(Object.entries(files).filter(([name]) => name.startsWith(pinned[2])).map(([name, body]) => {
        const [first, ...below] = name.slice(pinned[2].length).split('/');
        return below.length > 0 ? [first + '/', null] : [first, Buffer.byteLength(body)];
      }));
      return send(207, 'application/xml', multistatus([row(path, pinned[1], null), ...[...members].map(([name, size]) => row(path + name, pinned[1], size))]));
    }
    if (request.method === 'GET' && files[pinned[2]] !== undefined) { filesAsked.push(pinned[1] + '/' + pinned[2]); return send(200, 'text/plain', files[pinned[2]]); }
    return send(404, 'text/plain', 'Absent');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + String(address.port);
  const hub = await createTestHub({ postgres, repositoryPacks: ['svn'], stubs: false, requireOsIsolation: false, mindmapSkill: false, workbookSkill: false, htmlSkill: false });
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
  /** The answer of a check that ended: a caller whose wait ran out is answered with the root there is and without the sources that were looked at. */
  const settled = async () => { for (;;) { const answer = await named(); if (answer.searched.length > 0) return answer; } };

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

  // The directory gets five chapters, each in a directory of its own. Their listings do not depend on each other: they are read side by side, at
  // most four at a time, as the sources of a list are, and the group is the one the listings name.
  const chapters = ['c1', 'c2', 'c3', 'c4', 'c5'].map((name) => name + '/page.adoc');
  const withChapters = { ...revisions.get('18')!, ...Object.fromEntries(chapters.map((name, index) => [name, `192.0.2.${40 + index} chapter page`])) };
  revisions.set('19', withChapters);
  const grown = await settled();
  assert.ok(grown.ok && grown.root, JSON.stringify(grown));
  assert.deepEqual(await repositoryFiles(grown.root.composition), ['book.adoc', ...chapters, 'notes.adoc'].map((name) => fileAt('19', name)).sort());
  const reads = (await hub.records.store.findMany<ReadManifest>({ kind: 'action', key: 'connectors.resource', values: [repository.id] })).map((record) => record.body)
    .filter((read) => read.purpose === 'knowledge seed' && read.external.startsWith('svn:directory-at:19/'));
  assert.equal(reads.length, chapters.length);
  const together = Math.max(...reads.map((read) => reads.filter((other) => other.started_at <= read.started_at && read.started_at < other.ended_at).length));
  assert.ok(together > 1 && together <= 4, `${together} of the listings were read at the same time`);

  // Two of the listings cannot be read in the next revision: the line keeps its root, and the first of the two in the order of the walk is named.
  revisions.set('20', withChapters);
  for (const name of ['c4', 'c2']) unlisted.add('20/' + name + '/');
  const kept = await settled();
  const refused = (answer: typeof kept, source: string): void => {
    assert.deepEqual([answer.updated, answer.root?.composition], [false, grown.root!.composition]);
    assert.ok(answer.reason?.includes('缺少来源 ' + source + '：'), answer.reason);
  };
  const chapterAt = (revision: string, name: string): string => 'svn:directory-at:' + revision + '/' + encodeURIComponent(DIRECTORY + '/' + name);
  refused(kept, chapterAt('20', 'c2'));

  // The first of 61 files is not text in the next revision. It is judged as it is read, and the reading ends there: the source is not asked for the group.
  revisions.set('21', { 'book.adoc': Buffer.from([0x61, 0x00, 0xff, 0xfe, 0x00, 0x62]), ...Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`p${10 + index}.adoc`, `192.0.2.${100 + index} page`])) });
  refused(await settled(), fileAt('21', 'book.adoc'));
  const asked = filesAsked.filter((name) => name.startsWith('21/')).length;
  assert.ok(asked <= 30, `${asked} of the 61 files were asked for`);

  // The source stops answering at the first chapter of the next revision (the routes of this copy of the pack time out after 1 s, not 60 s). That
  // listing is asked for three times, as any read is. Of those that come after it in the walk one can have been sent by then, and none is sent again.
  const system = JSON.parse(await readFile(join(SVN_DIR, 'system.json'), 'utf8')) as { routes: Array<{ timeout_ms: number }> };
  for (const route of system.routes) route.timeout_ms = 1000;
  await hub.publishPack(await writePack(scratch, { id: 'svn', version: '9.9.9', kind: 'system', title: '合成仓库', description: '超时缩短的副本', files: {
    'system.json': { json: system }, 'functions/webdav.ts': await readFile(join(SVN_DIR, 'functions/webdav.ts'), 'utf8'),
  } }));
  await hub.hub.connectors.admin.updateResource(hub.admin.principal, repository.id, { system_pack: 'svn' });
  revisions.set('22', { ...withChapters, 'c6/page.adoc': '192.0.2.46 chapter page', 'c7/page.adoc': '192.0.2.47 chapter page', 'c8/page.adoc': '192.0.2.48 chapter page' });
  const silent = silence = { from: '/22/' + DIRECTORY + '/c1/', unanswered: [] as string[] };
  refused(await settled(), chapterAt('22', 'c1'));
  const after = silent.unanswered.filter((path) => !path.endsWith(silent.from));
  assert.equal(silent.unanswered.length - after.length, 3, 'the listing that is named was asked for three times');
  assert.ok(after.length <= 1, 'asked for after it: ' + after.join(', '));
});
