import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import { HOSTED_COMPONENT_ID, KnowledgeSyncDiscovery } from '../../contracts/src/sync.ts';
import { componentEndpointPath, componentIdOf } from './component-path.ts';
import { handleSyncDiscovery, knowledgeSyncDiscovery } from './sync-discovery.ts';

const vector = (name: string): unknown => JSON.parse(readFileSync(new URL('../../contracts/test-fixtures/sync/v1-capabilities/' + name, import.meta.url), 'utf8'));
const AUTOMATION = { id: 'automation-platform', title: '自动化环境管理' };

test('a Hub that hosts no component serves the document byte for byte as it did: no components member, whether none or an empty list is given', () => {
  const plain = JSON.stringify(vector('discovery.json'));
  assert.equal(JSON.stringify(knowledgeSyncDiscovery('https://192.0.2.10')), plain);
  assert.equal(JSON.stringify(knowledgeSyncDiscovery('https://192.0.2.10', {})), plain);
  assert.equal(JSON.stringify(knowledgeSyncDiscovery('https://192.0.2.10', { components: [] })), plain);
  assert.equal('components' in knowledgeSyncDiscovery('https://192.0.2.10', { components: [] }), false);
});

test('a Hub that hosts a component lists it with its MCP endpoint on the origin of the request, as the shared vector has it', () => {
  assert.deepEqual(knowledgeSyncDiscovery('https://192.0.2.10', { components: [AUTOMATION] }), vector('discovery-components.json'));
  assert.equal(JSON.stringify(knowledgeSyncDiscovery('https://192.0.2.10', { components: [AUTOMATION] })), JSON.stringify(vector('discovery-components.json')), 'in the same member order too');
  // The origin is the one the request came on: another scheme, host or port gives another endpoint, never the first one.
  assert.equal(knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [AUTOMATION] }).components?.[0]?.endpoint, 'http://127.0.0.1:7420/components/automation-platform/mcp');
  assert.equal(knowledgeSyncDiscovery('https://hub.example.test:7443', { components: [AUTOMATION] }).components?.[0]?.endpoint, 'https://hub.example.test:7443/components/automation-platform/mcp');
});

test('several components are listed sorted by id, each with its own endpoint, whatever order they were given in', () => {
  const given = [{ id: 'zeta-two', title: '乙' }, { id: 'alpha-one', title: '甲' }, { id: 'mid', title: '丙' }];
  const listed = knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: given }).components;
  assert.deepEqual(listed?.map((entry) => entry.id), ['alpha-one', 'mid', 'zeta-two']);
  assert.deepEqual(listed?.map((entry) => entry.endpoint), ['alpha-one', 'mid', 'zeta-two'].map((id) => `http://127.0.0.1:7420/components/${id}/mcp`));
  assert.deepEqual(given.map((entry) => entry.id), ['zeta-two', 'alpha-one', 'mid'], 'the caller\'s list is not reordered');
});

test('a component the contract does not allow is never written into the document', () => {
  assert.throws(() => knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [{ id: 'Bad_Id', title: 'x' }] }));
  assert.throws(() => knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [{ id: 'a'.repeat(65), title: 'x' }] }));
  assert.throws(() => knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [{ id: 'fine', title: '' }] }));
  assert.throws(() => knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [{ id: 'fine', title: '一'.repeat(121) }] }));
  assert.throws(() => knowledgeSyncDiscovery('http://127.0.0.1:7420', { components: [{ id: 'twice', title: 'a' }, { id: 'twice', title: 'b' }] }));
});

test('the address of a component is /components/<id>/mcp and nothing else addresses one', () => {
  assert.equal(componentEndpointPath('automation-platform'), '/components/automation-platform/mcp');
  assert.equal(componentIdOf('/components/automation-platform/mcp'), 'automation-platform');
  assert.equal(componentIdOf('/components/a/mcp'), 'a');
  assert.equal(componentIdOf('/components/' + 'a'.repeat(64) + '/mcp'), 'a'.repeat(64));
  for (const other of [undefined, '', '/mcp', '/components', '/components/', '/components//mcp', '/components/a', '/components/a/', '/components/a/mcp/', '/components/a/mcp/x', '/components/a/x/mcp', '/components/A/mcp', '/components/-a/mcp', '/components/a_b/mcp', '/components/a.b/mcp', '/components/' + 'a'.repeat(65) + '/mcp', '//components/a/mcp', '/Components/a/mcp', '/components/a/MCP', '/components/%61/mcp']) {
    assert.equal(componentIdOf(other), null, String(other));
  }
  // Every id the contract allows is addressable, and the path the discovery document lists is the one the host reads.
  for (const id of ['a', '0', 'a-b', 'a--b', 'ends-', '0-9', 'x'.repeat(64)]) {
    assert.match(id, HOSTED_COMPONENT_ID);
    assert.equal(componentIdOf(componentEndpointPath(id)), id);
  }
});

test('the discovery handler answers a GET with the document of the request\'s origin and the components it was given, and refuses other methods', () => {
  const answer = (method: string, components?: readonly { id: string; title: string }[]) => {
    let status = 0;
    let body = '';
    const headers: Record<string, string> = {};
    const request = Object.assign(new EventEmitter(), { method, resume() {} }) as unknown as IncomingMessage;
    const response = {
      setHeader(name: string, value: unknown) { headers[name.toLowerCase()] = String(value); },
      writeHead(code: number, given?: Record<string, unknown>) { status = code; for (const [name, value] of Object.entries(given ?? {})) headers[name.toLowerCase()] = String(value); },
      end(chunk?: string | Buffer) { body = chunk === undefined ? '' : String(chunk); },
    } as unknown as ServerResponse;
    handleSyncDiscovery(request, response, 'http://127.0.0.1:7420', components === undefined ? {} : { components });
    return { status, body, headers };
  };
  const hosting = answer('GET', [AUTOMATION]);
  assert.equal(hosting.status, 200);
  assert.equal(hosting.headers['cache-control'], 'max-age=60');
  const document = KnowledgeSyncDiscovery.parse(JSON.parse(hosting.body));
  assert.deepEqual(document.components, [{ ...AUTOMATION, endpoint: 'http://127.0.0.1:7420/components/automation-platform/mcp' }]);
  assert.equal('components' in JSON.parse(answer('GET').body), false);
  assert.equal('components' in JSON.parse(answer('HEAD').body), false);
  assert.equal(answer('POST', [AUTOMATION]).status, 405);
});
