import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { after, before, test } from 'node:test';
import { McpError } from '@modelcontextprotocol/sdk/types.js';
import { KnowledgeVersionManifest } from '../../contracts/src/knowledge.ts';
import { manifestPath } from '../knowledge/cache-manifests.ts';
import { sha256Hex } from '../records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../testing/postgres.ts';
import { createTestServer } from './testing.ts';

let postgres: TemporaryPostgres;

before(async () => {
  postgres = await startPostgres();
});

after(async () => {
  await postgres?.stop();
});

test('MCP resources/list, templates/list, read, subscribe, unsubscribe, ACLs, and SSE notifications', { timeout: 15_000 }, async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());

  const admin = server.admin;
  const authorizedUser = await server.createUser('authorized-reader');
  const blockedUser = await server.createUser('blocked-reader');
  // Assign review pack (which binds PRODUCT 'acme' in FakeProducts when readableProducts is overridden).
  await server.assign(authorizedUser.principal, 'review');

  const sampleText = '# 合成版本手册\n\nmax_connections = 4096\n';
  const sampleBytes = Buffer.from(sampleText, 'utf8');
  const storedObj = await server.records.objects.put(sampleBytes, 'text/markdown');

  const manifest = KnowledgeVersionManifest.parse({
    schema: 'knowledge-version-manifest@1',
    product: 'acme',
    version_key: 'Rel_ACME_10_6_1_1',
    line: '10.6',
    build: 'Rel_ACME_10_6_1_1',
    product_pack: 'acme@1.0.0',
    originals: [
      {
        role: 'cli_manual',
        uri: 'circle-knowledge://manual/cli/10.6',
        system: 'manual',
        external_id: 'manual:cli:10.6',
        sha256: storedObj.sha256,
        size: sampleBytes.byteLength,
        media_type: 'text/markdown',
        revision: { etag: '"rev-1"', last_modified: 'Mon, 01 Jan 2026 00:00:00 GMT', revision_id: 'r1', content_length: sampleBytes.byteLength },
        fetched_at: '2026-01-01T00:00:00.000Z',
        checked_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    updated_at: '2026-01-01T00:00:00.000Z',
  });

  const mPath = manifestPath(server.records.dataDir, 'acme', 'Rel_ACME_10_6_1_1');
  await mkdir(dirname(mPath), { recursive: true });
  await writeFile(mPath, JSON.stringify(manifest, null, 2));

  // Wire readableProducts and cachedManifests + subscribeCacheUpdates on this server instance.
  const cacheListeners = new Set<(uris: readonly string[]) => void>();
  server.deps.products = {
    products: async () => [],
    readableProducts: async (principal) => new Set(principal.id === admin.principal.id || principal.id === authorizedUser.principal.id ? ['acme'] : []),
  };
  server.deps.knowledge.cachedManifests = async (product?: string) =>
    product === undefined || product === 'acme' ? [manifest] : [];
  server.deps.knowledge.subscribeCacheUpdates = (listener) => {
    cacheListeners.add(listener);
    return () => {
      cacheListeners.delete(listener);
    };
  };

  // 1. Capabilities declare resources { subscribe: true, listChanged: true } while bare GET /mcp stays 405.
  const client = await server.client(authorizedUser.token);
  t.after(() => client.close());
  const caps = client.client.getServerCapabilities();
  assert.deepEqual(caps?.resources, { subscribe: true, listChanged: true });
  assert.ok(caps?.tools);

  const bareGet = await fetch(server.mcpUrl, {
    method: 'GET',
    headers: { authorization: `Bearer ${authorizedUser.token}`, accept: 'application/json, text/event-stream' },
  });
  assert.equal(bareGet.status, 405);

  // 2. resources/templates/list returns standard URI templates.
  const templates = await client.client.listResourceTemplates();
  assert.deepEqual(
    templates.resourceTemplates.map((rt) => rt.uriTemplate),
    ['circle-knowledge://{system}/{+locator}', 'circle-cache://{product}/{version_key}', 'circle-flow://{flow_id}'],
  );

  // 3. resources/list returns both manifest and cached original for authorized reader, and nothing for blocked user.
  const listed = await client.client.listResources();
  const uris = listed.resources.map((r) => r.uri);
  assert.ok(uris.includes('circle-cache://acme/Rel_ACME_10_6_1_1'));
  assert.ok(uris.includes('circle-knowledge://manual/cli/10.6'));

  const blockedClient = await server.client(blockedUser.token);
  t.after(() => blockedClient.close());
  const blockedList = await blockedClient.client.listResources();
  assert.deepEqual(blockedList.resources, []);

  // 4. resources/read reads both Layer 2 manifest and Layer 1 raw source bytes with sha256 + revision metadata.
  const readManifest = await client.client.readResource({ uri: 'circle-cache://acme/Rel_ACME_10_6_1_1' });
  assert.equal(readManifest.contents.length, 1);
  const parsedManifest = JSON.parse((readManifest.contents[0] as { text: string }).text) as { version_key: string };
  assert.equal(parsedManifest.version_key, 'Rel_ACME_10_6_1_1');

  const readManual = await client.client.readResource({ uri: 'circle-knowledge://manual/cli/10.6' });
  assert.equal(readManual.contents.length, 1);
  const content = readManual.contents[0] as unknown as { text: string; mimeType: string; _meta: { sha256: string; cached: boolean; revision: { etag: string } } };
  assert.equal(content.text, sampleText);
  assert.equal(content.mimeType, 'text/markdown');
  assert.equal(content._meta.sha256, sha256Hex(sampleBytes));
  assert.equal(content._meta.cached, true);
  assert.equal(content._meta.revision.etag, '"rev-1"');

  // Blocked user cannot read or subscribe to another product's cached resource.
  await assert.rejects(() => blockedClient.client.readResource({ uri: 'circle-knowledge://manual/cli/10.6' }), (err: unknown) => err instanceof McpError);
  await assert.rejects(() => blockedClient.client.subscribeResource({ uri: 'circle-cache://acme/Rel_ACME_10_6_1_1' }), (err: unknown) => err instanceof McpError);

  // 5. Subscribe, connect SSE notification stream (?stream=resources), trigger update, observe notifications, then unsubscribe.
  await client.client.subscribeResource({ uri: 'circle-knowledge://manual/cli/10.6' });
  const abort = new AbortController();
  t.after(() => abort.abort());
  const sseRes = await fetch(`${server.mcpUrl}?stream=resources`, {
    method: 'GET',
    headers: { authorization: `Bearer ${authorizedUser.token}`, accept: 'text/event-stream' },
    signal: abort.signal,
  });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  // Read initial ready comment.
  const firstChunk = await reader.read();
  assert.match(decoder.decode(firstChunk.value), /: ready/);

  for (const fn of cacheListeners) fn(['circle-knowledge://manual/cli/10.6']);

  let collected = '';
  while (!collected.includes('notifications/resources/list_changed')) {
    const chunk = await reader.read();
    if (chunk.done) break;
    collected += decoder.decode(chunk.value, { stream: true });
  }
  assert.match(collected, /"method":"notifications\/resources\/updated"/);
  assert.match(collected, /"uri":"circle-knowledge:\/\/manual\/cli\/10\.6"/);
  assert.match(collected, /"method":"notifications\/resources\/list_changed"/);

  await client.client.unsubscribeResource({ uri: 'circle-knowledge://manual/cli/10.6' });
  await reader.cancel().catch(() => {});
  abort.abort();
});

test('MCP resources expose circle-flow:// with strict personal vs public ACLs', { timeout: 15_000 }, async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());

  const owner = await server.createUser('flow-owner');
  const other = await server.createUser('flow-other');
  const personalFlow = {
    schema: 'knowledge-flow@1' as const,
    id: 'owner-private-kb',
    title: '私人笔记',
    maintainer: owner.principal.id,
    visibility: 'personal' as const,
    format: 'plain_text' as const,
    index_mode: 'full_text' as const,
    source: { kind: 'plain_text' as const, source_refs: [`src:${'a'.repeat(64)}`] },
  };
  const publicFlow = {
    ...personalFlow,
    id: 'shared-public-kb',
    title: '公共笔记',
    visibility: 'public' as const,
  };
  const list = [
    { record: 'b'.repeat(64), flow: personalFlow },
    { record: 'c'.repeat(64), flow: publicFlow },
  ];
  server.deps.knowledge.flows = {
    list: async (principal) => list.filter((item) => item.flow.visibility === 'public' || item.flow.maintainer === principal.id),
    get: async (principal, id) => {
      const hit = list.find((item) => item.flow.id === id);
      if (!hit) return null;
      return hit.flow.visibility === 'public' || hit.flow.maintainer === principal.id ? hit : null;
    },
  } as NonNullable<typeof server.deps.knowledge.flows>;

  const ownerClient = await server.client(owner.token);
  t.after(() => ownerClient.close());
  const otherClient = await server.client(other.token);
  t.after(() => otherClient.close());

  const ownerList = (await ownerClient.client.listResources()).resources.map((r) => r.uri);
  assert.ok(ownerList.includes('circle-flow://owner-private-kb'));
  assert.ok(ownerList.includes('circle-flow://shared-public-kb'));

  const otherList = (await otherClient.client.listResources()).resources.map((r) => r.uri);
  assert.ok(!otherList.includes('circle-flow://owner-private-kb'));
  assert.ok(otherList.includes('circle-flow://shared-public-kb'));

  const readPublic = await otherClient.client.readResource({ uri: 'circle-flow://shared-public-kb' });
  assert.match((readPublic.contents[0] as { text: string }).text, /shared-public-kb/);
  await assert.rejects(() => otherClient.client.readResource({ uri: 'circle-flow://owner-private-kb' }), (err: unknown) => err instanceof McpError);
});

test('MCP resources describe a knowledge base by who may use it now, not by what its maintainer asked for, and accept the identifiers members write', { timeout: 15_000 }, async (t) => {
  const server = await createTestServer({ postgres });
  t.after(() => server.close());

  const owner = await server.createUser('flow-owner');
  const definition = {
    schema: 'knowledge-flow@1' as const,
    id: 'asked_public_kb',
    title: '申请通用的笔记',
    maintainer: owner.principal.id,
    visibility: 'public' as const,
    format: 'plain_text' as const,
    index_mode: 'full_text' as const,
    source: { kind: 'plain_text' as const, source_refs: [`src:${'a'.repeat(64)}`] },
  };
  const rows = [
    { record: 'b'.repeat(64), flow: definition, visibility: 'personal' as const },
    { record: 'c'.repeat(64), flow: { ...definition, id: 'decided-public-kb', title: '管理员设成通用的笔记' }, visibility: 'public' as const },
  ];
  server.deps.knowledge.flows = {
    list: async () => rows,
    get: async (_principal: unknown, id: string) => rows.find((row) => row.flow.id === id) ?? null,
  } as unknown as NonNullable<typeof server.deps.knowledge.flows>;

  const client = await server.client(owner.token);
  t.after(() => client.close());
  const listed = (await client.client.listResources()).resources;
  const asked = listed.find((r) => r.uri === 'circle-flow://asked_public_kb');
  assert.ok(asked, 'an identifier with an underscore is listed and addressable');
  assert.match(asked.description ?? '', /^自建知识库（只有维护人能用，来源是纯文本/, 'what the maintainer asked for is no permission');
  assert.doesNotMatch(asked.description ?? '', /public|personal/, 'no internal word is shown');
  assert.match(listed.find((r) => r.uri === 'circle-flow://decided-public-kb')?.description ?? '', /^自建知识库（通用，大家都能用/);

  const read = await client.client.readResource({ uri: 'circle-flow://asked_public_kb' });
  const meta = (read.contents[0] as { _meta?: Record<string, unknown> })._meta;
  assert.equal(meta?.visibility, 'personal', 'the read says who may use the base now');
  assert.equal(JSON.parse((read.contents[0] as { text: string }).text).visibility, 'public', 'the definition is shown as written, with its own request');
});
