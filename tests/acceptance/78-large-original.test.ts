// A document library original above the limits it met one after the other (32 MiB of its route, 32 MiB of the store, 16 MiB of the DOCX
// parser) is read through `openkm:file`, kept byte for byte and cited by paragraph. Synthetic content: one media member of random bytes.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { sandboxSkip } from '../../hub/runs/engine/testing/harness.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { startGuardedStore, type GuardedStore } from '../../packs/system/testing/webdav.ts';
import { connect, type McpClient } from './support/mcp.ts';

const skip = await sandboxSkip();
const MIB = 1024 * 1024;
const PREFIX = '/OpenKM/webdav/okm:root';
const AUTHORIZATION = `Basic ${Buffer.from('docs-reader:Synthetic-Docs-42').toString('base64')}`;
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** A DOCX package whose media member is stored as it is: the size of the file is the size asked for. */
function docx(mediaBytes: number): Buffer {
  const parts = (text: string) => `<?xml version="1.0" encoding="UTF-8"?>${text}`;
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8(parts('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')),
    '_rels/.rels': strToU8(parts(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`)),
    'word/document.xml': strToU8(parts(`<w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>合成设计说明第一段</w:t></w:r></w:p><w:p><w:r><w:t>合成设计说明第二段</w:t></w:r></w:p></w:body></w:document>`)),
    'word/media/image1.bin': randomBytes(mediaBytes),
  }, { level: 0 }));
}

let postgres: TemporaryPostgres;
let hub: TestHub;
let store: GuardedStore;
let member: TestUser;
let client: McpClient;
const original = skip ? Buffer.alloc(0) : docx(40 * MIB);

before(async () => {
  if (skip) return;
  postgres = await startPostgres();
  hub = await createTestHub({ postgres, repositoryPacks: ['openkm', 'source-read', 'docx-format'], stubs: false, activateProducts: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  const skill = hub.published.find((row) => row.id === 'docx-format')!;
  await hub.hub.registry.install(hub.admin.principal, `${skill.id}@${skill.version}`);
  store = await startGuardedStore({ '/DEV_DOCS/设计说明.docx': original }, AUTHORIZATION, PREFIX);
  const library = await hub.addResource({ system_pack: 'openkm', name: '合成文档库', environment: 'test', origins: { openkm: `${store.origin}${PREFIX}` }, allow_plaintext: [store.origin], settings: { folders: ['DEV_DOCS'] } });
  await hub.setCredential(library.id, 'authorization', AUTHORIZATION);
  member = await hub.createUser('合成成员');
  await hub.assignPack(member.principal, 'source-read');
  client = await connect(hub, member.token, 'sess-original-78');
});
after(async () => {
  await client?.close().catch(() => undefined);
  await store?.close();
  await hub?.close();
  await postgres?.stop();
});

test('a document library original above 32 MiB is read, kept byte for byte and cited by paragraph', { skip, timeout: 180_000 }, async () => {
  assert.ok(original.length > 32 * MIB);
  const started = await client.call('start_run', { pack: 'source-read', inputs: { manual_file: { external: `openkm:file:DEV_DOCS/${encodeURIComponent('设计说明.docx')}` } } });
  assert.equal(started.isError, false, started.text);
  const run = started.out.run!, sha = createHash('sha256').update(original).digest('hex');
  assert.deepEqual(run.sources.map((source) => source.reference), [`src:${sha}`]);
  const bytes = await fetch(`${hub.url}/run-export/${run.run}/sources/${sha}`, { headers: { authorization: `Bearer ${member.token}` } });
  assert.equal(bytes.status, 200);
  assert.ok(original.equals(Buffer.from(await bytes.arrayBuffer())), 'the original is what the library holds');
  const cited = await client.call('get_nodes', { reference: `src:${sha}/docx@1/p/2` });
  assert.equal(cited.isError, false, cited.text);
  assert.equal(cited.out.content?.text, '合成设计说明第二段');
});
