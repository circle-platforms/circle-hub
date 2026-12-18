import { addSyntheticResource, setSyntheticCredential } from '../../../hub/connectors/testing/credentials.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { SystemProfile } from '../../../contracts/src/resources.ts';
import type { ExternalRead } from '../../../hub/ports.ts';
import { startPostgres, type TemporaryPostgres } from '../../../hub/testing/postgres.ts';
import { SPEC_SEARCH_FILES, SPEC_SEARCH_TERMS, manualStoreFiles } from '../../../tests/fixtures/manual-store/index.ts';
import { artifactBytes, openSystemKit, type SystemKit } from '../testing/kit.ts';
import { startGuardedStore, type GuardedStore } from '../testing/webdav.ts';

const profile = SystemProfile.parse(JSON.parse(readFileSync(new URL('./system.json', import.meta.url), 'utf8')));
const SYNTHETIC_AUTHORIZATION = `Basic ${Buffer.from('docs-reader:Synthetic-Docs-42').toString('base64')}`;
const PREFIX = '/OpenKM/webdav/okm:root';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function docx(text: string): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`),
  });
}

const DEV_DOC = docx('合成设计说明');
const QA_DOC = docx('合成测试策略');

function storeFiles(): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = {};
  for (const [path, body] of Object.entries(manualStoreFiles())) files[`/DEV_DOCS${path}`] = body;
  files['/DEV_DOCS/feature/设计说明.docx'] = DEV_DOC;
  files['/QA_DOCS/策略.docx'] = QA_DOC;
  files['/OTHER/机密.docx'] = docx('不该读到');
  return files;
}

describe('the profile', () => {
  test('shares its module and its list reads with the manual store; the file read keeps the plan', () => {
    const own = readFileSync(new URL('./functions/webdav.ts', import.meta.url), 'utf8');
    const store = readFileSync(new URL('../manual-store/functions/webdav.ts', import.meta.url), 'utf8');
    assert.equal(own, store, 'node tools/prepare-packs.ts packs/system/manual-store rewrites this copy from the manual store\'s module');
    const other = SystemProfile.parse(JSON.parse(readFileSync(new URL('../manual-store/system.json', import.meta.url), 'utf8')));
    const byName = new Map(other.reads.map((r) => [r.name, r]));
    assert.deepEqual(profile.reads.map((r) => r.name).sort(), ['file', 'qa-search', 'spec-list', 'spec-search']);
    for (const read of profile.reads) {
      const shared = byName.get(read.name)!;
      assert.deepEqual([read.plan, read.project], [shared.plan, shared.project], read.name);
      if (read.name !== 'file') assert.equal(read.key_description, shared.key_description, read.name);
    }
  });

  test('is read-only, keeps originals as bytes and carries the vault credential as a static header on its one role', () => {
    for (const route of profile.routes) {
      assert.ok(route.method === 'GET' || route.method === 'PROPFIND');
      assert.equal(route.read, true);
      assert.ok(route.params !== undefined && Object.values(route.params).every((shape) => 'pattern' in shape && typeof shape.pattern === 'string'), 'each {path*} of a credential role holds a segment pattern');
    }
    const file = profile.routes.find((r) => r.id === 'file')!;
    assert.equal(file.response, 'bytes');
    assert.equal(file.media_types_by_extension?.['.docx'], DOCX);
    assert.equal(profile.auth.kind, 'static_header');
    assert.ok(profile.auth.kind === 'static_header' && profile.auth.header.name === 'Authorization' && profile.auth.header.scheme === 'raw');
  });
});

describe('reads through the connectors with Basic authentication', () => {
  let postgres: TemporaryPostgres;
  let kit: SystemKit;
  let store: GuardedStore;
  let resource: string;

  before(async () => {
    postgres = await startPostgres();
    kit = await openSystemKit(postgres, ['openkm']);
    store = await startGuardedStore(storeFiles(), SYNTHETIC_AUTHORIZATION, PREFIX);
    resource = (await addSyntheticResource(kit.records, kit.packs, kit.connectors, kit.admin, {
      system_pack: 'openkm', name: '合成文档库', environment: 'test', origins: { openkm: `${store.origin}${PREFIX}` }, allow_plaintext: [store.origin],
      settings: { folders: ['DEV_DOCS', 'QA_DOCS'], spec_folders: ['DEV_DOCS/spec'] },
    })).id;
  });
  after(async () => {
    await store?.close();
    await kit?.close();
    await postgres?.stop();
  });

  const read = (id: string): Promise<ExternalRead> => kit.connectors.reader.read(id, { principal: kit.admin, run: null, purpose: 'sync' });
  const devId = `openkm:file:DEV_DOCS/feature/${encodeURIComponent('设计说明.docx')}`;

  test('without a credential nothing is sent', async () => {
    const before = store.requests.length;
    assert.equal((await read(devId)).ok, false);
    assert.equal(store.requests.length, before);
  });

  test('with the credential a DEV and a QA original are kept byte for byte, typed by their extension', async () => {
    await setSyntheticCredential(kit.records, kit.connectors, kit.admin, resource, 'authorization', SYNTHETIC_AUTHORIZATION);
    for (const [id, bytes] of [[devId, DEV_DOC], [`openkm:file:QA_DOCS/${encodeURIComponent('策略.docx')}`, QA_DOC]] as const) {
      const got = await read(id);
      assert.equal(got.ok, true, got.ok ? '' : got.reason);
      assert.ok(got.ok);
      const original = got.artifacts.find((a) => a.name === 'original')!.artifact;
      assert.equal(original.body.media_type, DOCX, id);
      assert.ok(Buffer.from(await artifactBytes(kit, original.body.sha256)).equals(bytes), id);
    }
    assert.ok(store.requests.length > 0 && store.requests.every((r) => r.headers.authorization === SYNTHETIC_AUTHORIZATION));
    assert.equal(store.refused, 0);
  });

  test('a path outside the declared folders is refused as an invalid key before any request', async () => {
    const before = store.requests.length;
    for (const id of [`openkm:file:OTHER/${encodeURIComponent('机密.docx')}`, `openkm:file:DEV_DOCS/../OTHER/${encodeURIComponent('机密.docx')}`, 'openkm:file:DEV_DOCSX/a.docx']) {
      const got = await read(id);
      assert.equal(got.ok, false, id);
      assert.ok(!got.ok);
      assert.match(got.reason, /folders/, id);
    }
    assert.equal(store.requests.length, before);
  });

  test('the spec search lists the configured folder and reads no file', async () => {
    const before = store.requests.length;
    const search = await read(`openkm:spec-search:${SPEC_SEARCH_TERMS.join('+')}`);
    assert.ok(search.ok, search.ok ? '' : search.reason);
    const content = search.artifacts.find((a) => a.name === 'content')!;
    const text = new TextDecoder().decode(await artifactBytes(kit, content.artifact.body.sha256));
    // The search lists the folder and reads no file: keyword retrieval selects no source (owner ruling U19/U20).
    for (const name of SPEC_SEARCH_FILES) assert.ok(text.includes(`DEV_DOCS/spec/${name}`), name);
    assert.match(text, /关键词检索已退役/);
    assert.deepEqual(store.requests.slice(before).map((r) => r.method), ['PROPFIND']);
  });

  test('a refused credential stops: it is not sent again until an admin acts', async () => {
    await setSyntheticCredential(kit.records, kit.connectors, kit.admin, resource, 'authorization', 'Basic d3Jvbmc6Y3JlZGVudGlhbA==');
    assert.equal((await read(`openkm:file:QA_DOCS/${encodeURIComponent('另一份.docx')}`)).ok, false);
    const refused = store.refused;
    assert.ok(refused >= 1);
    assert.equal((await read(`openkm:file:QA_DOCS/${encodeURIComponent('第三份.docx')}`)).ok, false);
    assert.equal(store.refused, refused, 'the wrong value is not sent again');
    assert.equal((await kit.connectors.admin.loginStatus(kit.admin, resource))?.stopped, true);
  });
});
