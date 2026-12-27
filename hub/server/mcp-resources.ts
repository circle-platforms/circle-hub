// Standard MCP resources/* surface (MCP 2025-11-25): resources/list, resources/templates/list,
// resources/read, resources/subscribe, resources/unsubscribe and cache-update notifications.
// Access control mirrors Hub B08 / D05 R[3]: callers only see cached manifests and originals
// belonging to product lines/external sources/knowledge flows they are authorized to read.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { KnowledgeVersionManifest, KnowledgeVersionManifestOriginal } from '../../contracts/src/knowledge.ts';
import { sha256Hex, type Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { setCommonHeaders } from './http.ts';

const PAGE_LIMIT = 200;
const NOTIFICATION_QUEUE_LIMIT = 500;
const UTF8_STRICT = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const TEXT_MEDIA = /^(?:text\/|application\/(?:json|xml|xhtml\+xml|javascript|x-yaml|yaml)|.*\+json$|.*\+xml$)/i;

export const MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'circle-knowledge://{system}/{+locator}',
    name: 'knowledge-source',
    title: 'Originals of business systems and knowledge',
    description: 'Reads one original by its system and locator: a stored copy, or the source itself where the account may read it',
  },
  {
    uriTemplate: 'circle-cache://{product}/{version_key}',
    name: 'knowledge-version-manifest',
    title: 'Originals of a product version',
    description: 'Reads the list of the stored originals of one product line and version (knowledge-version-manifest@1)',
  },
  {
    uriTemplate: 'circle-flow://{flow_id}',
    name: 'custom-knowledge-library',
    title: 'Knowledge bases of users',
    description: 'Reads the definition of a knowledge base that the account may use',
  },
] as const;

export type ParsedResourceUri =
  | { kind: 'cache'; uri: string; product: string; versionKey: string }
  | { kind: 'knowledge'; uri: string; system: string; externalId: string }
  | { kind: 'flow'; uri: string; flowId: string };

export function parseResourceUri(raw: string): ParsedResourceUri | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 1024) return null;
  if (raw.startsWith('circle-cache://')) {
    const rest = raw.slice('circle-cache://'.length);
    const parts = rest.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    try {
      const product = decodeURIComponent(parts[0]);
      const versionKey = decodeURIComponent(parts[1]);
      if (!product || !versionKey || product.includes('/')) return null;
      return { kind: 'cache', uri: raw, product, versionKey };
    } catch {
      return null;
    }
  }
  if (raw.startsWith('circle-knowledge://')) {
    const rest = raw.slice('circle-knowledge://'.length);
    const slash = rest.indexOf('/');
    if (slash <= 0 || slash === rest.length - 1) return null;
    try {
      const system = decodeURIComponent(rest.slice(0, slash));
      const segments = rest.slice(slash + 1).split('/').map((seg) => decodeURIComponent(seg));
      if (!system || segments.some((s) => s.length === 0)) return null;
      return { kind: 'knowledge', uri: raw, system, externalId: `${system}:${segments.join(':')}` };
    } catch {
      return null;
    }
  }
  if (raw.startsWith('circle-flow://')) {
    const rest = raw.slice('circle-flow://'.length);
    if (!rest || rest.includes('/')) return null;
    try {
      const flowId = decodeURIComponent(rest);
      if (!/^[a-z][a-z0-9_-]{1,63}$/.test(flowId)) return null;
      return { kind: 'flow', uri: raw, flowId };
    } catch {
      return null;
    }
  }
  return null;
}

export interface ResourceNotificationMessage {
  jsonrpc: '2.0';
  method: 'notifications/resources/updated' | 'notifications/resources/list_changed';
  params: { uri?: string };
}

interface SubscriberBucket {
  principalId: string;
  sessionId: string | null;
  uris: Set<string>;
  queue: ResourceNotificationMessage[];
  streams: Set<ServerResponse>;
}

/** Tracks MCP resource subscriptions and pending/streaming change notifications per ServerDeps instance. */
export class McpResourceBroker {
  private readonly buckets = new Map<string, SubscriberBucket>();
  private unsubscribeCache: (() => void) | null = null;
  private readonly deps: ServerDeps;

  constructor(deps: ServerDeps) {
    this.deps = deps;
  }

  ensureListenerAttached(): void {
    if (this.unsubscribeCache !== null) return;
    if (typeof this.deps.knowledge.subscribeCacheUpdates === 'function') {
      this.unsubscribeCache = this.deps.knowledge.subscribeCacheUpdates((uris) => {
        this.notifyUpdated(uris);
      });
    }
  }

  private bucketKey(principalId: string, sessionId: string | null): string {
    return `${principalId}\0${sessionId ?? ''}`;
  }

  private ensureBucket(principalId: string, sessionId: string | null): SubscriberBucket {
    const key = this.bucketKey(principalId, sessionId);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { principalId, sessionId, uris: new Set(), queue: [], streams: new Set() };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  subscribe(principalId: string, sessionId: string | null, uri: string): void {
    this.ensureListenerAttached();
    const bucket = this.ensureBucket(principalId, sessionId);
    bucket.uris.add(uri);
  }

  unsubscribe(principalId: string, sessionId: string | null, uri: string): void {
    const bucket = this.buckets.get(this.bucketKey(principalId, sessionId));
    if (!bucket) return;
    bucket.uris.delete(uri);
    if (bucket.uris.size === 0 && bucket.queue.length === 0 && bucket.streams.size === 0) {
      this.buckets.delete(this.bucketKey(principalId, sessionId));
    }
  }

  notifyUpdated(uris: readonly string[]): void {
    const unique = [...new Set(uris.filter((u) => typeof u === 'string' && u.length > 0))];
    if (unique.length === 0) return;
    // Collect active streams per principal so a principal-wide SSE listener (?stream=resources without Mcp-Session-Id) also receives updates for that principal's subscriptions.
    const principalStreams = new Map<string, Set<ServerResponse>>();
    for (const bucket of this.buckets.values()) {
      if (bucket.sessionId !== null || bucket.streams.size === 0) continue;
      let set = principalStreams.get(bucket.principalId);
      if (!set) { set = new Set(); principalStreams.set(bucket.principalId, set); }
      for (const s of bucket.streams) set.add(s);
    }
    for (const bucket of this.buckets.values()) {
      const matched = unique.filter((u) => bucket.uris.has(u));
      if (matched.length === 0) continue;
      const messages: ResourceNotificationMessage[] = matched.map((uri) => ({
        jsonrpc: '2.0',
        method: 'notifications/resources/updated',
        params: { uri },
      }));
      messages.push({
        jsonrpc: '2.0',
        method: 'notifications/resources/list_changed',
        params: {},
      });
      const targets = new Set<ServerResponse>([
        ...bucket.streams,
        ...(principalStreams.get(bucket.principalId) ?? []),
      ]);
      for (const msg of messages) {
        if (targets.size > 0) {
          const frame = `event: message\ndata: ${JSON.stringify(msg)}\n\n`;
          for (const res of [...targets]) {
            if (res.destroyed || res.writableEnded) {
              bucket.streams.delete(res);
              continue;
            }
            res.write(frame);
          }
        } else {
          if (bucket.queue.length >= NOTIFICATION_QUEUE_LIMIT) bucket.queue.shift();
          bucket.queue.push(msg);
        }
      }
    }
  }

  drainNotifications(principalId: string, sessionId: string | null): ResourceNotificationMessage[] {
    const bucket = this.buckets.get(this.bucketKey(principalId, sessionId));
    if (!bucket || bucket.queue.length === 0) return [];
    const out = [...bucket.queue];
    bucket.queue.length = 0;
    return out;
  }

  attachStream(principalId: string, sessionId: string | null, response: ServerResponse): () => void {
    this.ensureListenerAttached();
    const bucket = this.ensureBucket(principalId, sessionId);
    bucket.streams.add(response);
    while (bucket.queue.length > 0 && !response.destroyed && !response.writableEnded) {
      const msg = bucket.queue.shift()!;
      response.write(`event: message\ndata: ${JSON.stringify(msg)}\n\n`);
    }
    return () => {
      bucket.streams.delete(response);
      if (bucket.uris.size === 0 && bucket.queue.length === 0 && bucket.streams.size === 0) {
        this.buckets.delete(this.bucketKey(principalId, sessionId));
      }
    };
  }

  closeSession(principalId: string, sessionId: string | null): void {
    const key = this.bucketKey(principalId, sessionId);
    const bucket = this.buckets.get(key);
    if (!bucket) return;
    for (const stream of bucket.streams) {
      if (!stream.destroyed && !stream.writableEnded) stream.end();
    }
    this.buckets.delete(key);
  }

  closeAll(): void {
    this.unsubscribeCache?.();
    this.unsubscribeCache = null;
    for (const bucket of this.buckets.values()) {
      for (const stream of bucket.streams) {
        if (!stream.destroyed && !stream.writableEnded) stream.end();
      }
    }
    this.buckets.clear();
  }
}

const brokers = new WeakMap<ServerDeps, McpResourceBroker>();

export function getResourceBroker(deps: ServerDeps): McpResourceBroker {
  let broker = brokers.get(deps);
  if (!broker) {
    broker = new McpResourceBroker(deps);
    brokers.set(deps, broker);
  }
  broker.ensureListenerAttached();
  return broker;
}

export function closeResourceBroker(deps: ServerDeps): void {
  brokers.get(deps)?.closeAll();
}

export function isResourceStreamRequest(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl.startsWith('/') ? `http://127.0.0.1${rawUrl}` : rawUrl);
    return parsed.pathname === '/mcp' && parsed.searchParams.get('stream') === 'resources';
  } catch {
    return false;
  }
}

export function handleResourceStream(
  request: IncomingMessage,
  response: ServerResponse,
  broker: McpResourceBroker,
  principal: Principal,
  sessionId: string | null,
): void {
  request.resume();
  setCommonHeaders(response);
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-store',
    connection: 'keep-alive',
  });
  response.write(': ready\n\n');
  const detach = broker.attachStream(principal.id, sessionId, response);
  const cleanup = () => {
    detach();
    response.off('close', cleanup);
    response.off('finish', cleanup);
  };
  // Node IncomingMessage emits 'close' as soon as the 0-byte GET body completes; only response 'close'/'finish' tracks the live SSE stream.
  response.once('close', cleanup);
  response.once('finish', cleanup);
}

async function readableProductsOf(deps: ServerDeps, principal: Principal): Promise<ReadonlySet<string>> {
  return (await deps.products?.readableProducts(principal)) ?? new Set<string>();
}

function cacheUriOf(product: string, versionKey: string): string {
  return `circle-cache://${encodeURIComponent(product)}/${encodeURIComponent(versionKey)}`;
}

function manifestMatchesProduct(manifest: KnowledgeVersionManifest, readable: ReadonlySet<string>): boolean {
  return readable.has(manifest.product);
}

function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ offset }), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { offset?: unknown };
    if (typeof parsed.offset === 'number' && Number.isInteger(parsed.offset) && parsed.offset >= 0) return parsed.offset;
  } catch {}
  throw new McpError(ErrorCode.InvalidParams, 'cursor is no page position of this list. Leave it out to read from the start');
}

function isTextContent(mediaType: string, bytes: Uint8Array): string | null {
  if (!TEXT_MEDIA.test(mediaType)) return null;
  try {
    return UTF8_STRICT.decode(bytes);
  } catch {
    return null;
  }
}

export async function listResources(
  deps: ServerDeps,
  principal: Principal,
  cursor?: string,
): Promise<{
  resources: Array<{
    uri: string;
    name: string;
    title?: string;
    description?: string;
    mimeType?: string;
    size?: number;
    annotations?: { lastModified?: string };
  }>;
  nextCursor?: string;
}> {
  const offset = decodeCursor(cursor);
  const readable = await readableProductsOf(deps, principal);
  const manifests = (await deps.knowledge.cachedManifests?.()) ?? [];
  const items: Array<{
    uri: string;
    name: string;
    title?: string;
    description?: string;
    mimeType?: string;
    size?: number;
    annotations?: { lastModified?: string };
  }> = [];
  const seenUris = new Set<string>();

  for (const manifest of manifests) {
    if (!manifestMatchesProduct(manifest, readable)) continue;
    const cUri = cacheUriOf(manifest.product, manifest.version_key);
    if (!seenUris.has(cUri)) {
      seenUris.add(cUri);
      items.push({
        uri: cUri,
        name: `${manifest.product}/${manifest.version_key}`,
        title: `Originals of ${manifest.product} ${manifest.version_key}`,
        description: `A list of ${manifest.originals.filter((o) => o.system !== 'cache').length} stored originals (knowledge-version-manifest@1)`,
        mimeType: 'application/json',
        annotations: { lastModified: manifest.updated_at },
      });
    }
    for (const orig of manifest.originals) {
      if (orig.system === 'cache' || seenUris.has(orig.uri)) continue;
      seenUris.add(orig.uri);
      items.push({
        uri: orig.uri,
        name: orig.external_id ?? orig.uri,
        title: `${manifest.product} (${manifest.version_key}) ${orig.role}`,
        mimeType: orig.media_type,
        size: orig.size,
        annotations: { lastModified: orig.checked_at ?? orig.fetched_at },
      });
    }
  }

  const flows = (await deps.knowledge.flows?.list(principal)) ?? [];
  for (const row of flows) {
    const fUri = `circle-flow://${encodeURIComponent(row.flow.id)}`;
    if (seenUris.has(fUri)) continue;
    seenUris.add(fUri);
    items.push({
      uri: fUri,
      name: row.flow.id,
      title: row.flow.title,
      description: `A knowledge base of a user. Its source: ${row.flow.source.kind.replaceAll('_', ' ')}. ${(row.visibility ?? 'personal') === 'public' ? 'Everybody may use it' : 'Only its maintainer may use it'}`,
      mimeType: 'application/json',
    });
  }

  items.sort((a, b) => a.uri.localeCompare(b.uri));
  const slice = items.slice(offset, offset + PAGE_LIMIT);
  const nextOffset = offset + slice.length;
  return {
    resources: slice,
    ...(nextOffset < items.length ? { nextCursor: encodeCursor(nextOffset) } : {}),
  };
}

export function listResourceTemplates() {
  return {
    resourceTemplates: MCP_RESOURCE_TEMPLATES.map((t) => ({ ...t })),
  };
}

function findMatchingOriginal(
  manifests: readonly KnowledgeVersionManifest[],
  readable: ReadonlySet<string>,
  uri: string,
  externalId: string,
): KnowledgeVersionManifestOriginal | null {
  let matched: KnowledgeVersionManifestOriginal | null = null;
  for (const manifest of manifests) {
    if (!manifestMatchesProduct(manifest, readable)) continue;
    for (const orig of manifest.originals) {
      if (orig.system === 'cache') continue;
      if (orig.uri === uri || orig.external_id === externalId) {
        if (!matched || orig.fetched_at >= matched.fetched_at) matched = orig;
      }
    }
  }
  return matched;
}

export async function readResource(
  deps: ServerDeps,
  principal: Principal,
  rawUri: string,
  adminNote: (reason: string) => void,
): Promise<{
  contents: Array<
    | { uri: string; mimeType: string; text: string; _meta: Record<string, unknown> }
    | { uri: string; mimeType: string; blob: string; _meta: Record<string, unknown> }
  >;
}> {
  const parsed = parseResourceUri(rawUri);
  if (parsed === null) {
    throw new McpError(ErrorCode.InvalidParams, `The resource URI ${rawUri} has no supported form. Supported: circle-cache://{product}/{version_key}, circle-knowledge://{system}/{+locator}, circle-flow://{flow_id}`);
  }
  const readable = await readableProductsOf(deps, principal);

  if (parsed.kind === 'cache') {
    if (!readable.has(parsed.product)) {
      adminNote(`resources/read refused circle-cache for unreadable product ${parsed.product} by ${principal.id}`);
      throw new McpError(ErrorCode.InvalidParams, 'The cache manifest of this version is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
    }
    const manifests = (await deps.knowledge.cachedManifests?.(parsed.product)) ?? [];
    const manifest = manifests.find((m) => m.product === parsed.product && m.version_key === parsed.versionKey);
    if (!manifest) {
      adminNote(`resources/read cache manifest absent for ${parsed.product}/${parsed.versionKey}`);
      throw new McpError(ErrorCode.InvalidParams, 'The cache manifest of this version is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
    }
    const text = JSON.stringify(manifest, null, 2);
    const digest = sha256Hex(Buffer.from(text, 'utf8'));
    return {
      contents: [
        {
          uri: rawUri,
          mimeType: 'application/json',
          text,
          _meta: { sha256: digest, cached: true, revision: { updated_at: manifest.updated_at } },
        },
      ],
    };
  }

  if (parsed.kind === 'knowledge') {
    const manifests = (await deps.knowledge.cachedManifests?.()) ?? [];
    const cachedOrig = findMatchingOriginal(manifests, readable, parsed.uri, parsed.externalId);
    if (cachedOrig !== null) {
      const bytes = await deps.records.objects.get(cachedOrig.sha256);
      if (bytes !== null && bytes.byteLength === cachedOrig.size && sha256Hex(bytes) === cachedOrig.sha256) {
        const text = isTextContent(cachedOrig.media_type, bytes);
        return {
          contents: [
            text !== null
              ? {
                  uri: rawUri,
                  mimeType: cachedOrig.media_type,
                  text,
                  _meta: { sha256: cachedOrig.sha256, cached: true, revision: cachedOrig.revision },
                }
              : {
                  uri: rawUri,
                  mimeType: cachedOrig.media_type,
                  blob: Buffer.from(bytes).toString('base64'),
                  _meta: { sha256: cachedOrig.sha256, cached: true, revision: cachedOrig.revision },
                },
          ],
        };
      }
      adminNote(`resources/read Layer 1 object missing/corrupt for ${parsed.uri} (${cachedOrig.sha256})`);
    }
    if (deps.external?.read && deps.external?.accepts) {
      const accepted = await deps.external.accepts(parsed.externalId, { principal, purpose: 'mcp resources/read' }).catch(() => false);
      if (accepted) {
        const read = await deps.external.read(parsed.externalId, { principal, run: null, purpose: 'mcp resources/read' });
        if (read.ok) {
          const origArt = read.artifacts.find((a) => a.name === 'original') ?? read.artifacts[0];
          if (origArt) {
            const bytes = await deps.records.objects.get(origArt.artifact.body.sha256);
            if (bytes !== null && sha256Hex(bytes) === origArt.artifact.body.sha256) {
              const text = isTextContent(origArt.artifact.body.media_type, bytes);
              return {
                contents: [
                  text !== null
                    ? {
                        uri: rawUri,
                        mimeType: origArt.artifact.body.media_type,
                        text,
                        _meta: { sha256: origArt.artifact.body.sha256, cached: false, revision: read.http_meta ?? { revision_id: read.revision } },
                      }
                    : {
                        uri: rawUri,
                        mimeType: origArt.artifact.body.media_type,
                        blob: Buffer.from(bytes).toString('base64'),
                        _meta: { sha256: origArt.artifact.body.sha256, cached: false, revision: read.http_meta ?? { revision_id: read.revision } },
                      },
                ],
              };
            }
          }
        } else {
          adminNote(`resources/read external denied/failed for ${parsed.externalId}: ${read.reason}`);
        }
      }
    }
    adminNote(`resources/read refused or missing ${rawUri} for ${principal.id}`);
    throw new McpError(ErrorCode.InvalidParams, 'This original is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
  }

  const foundFlow = await deps.knowledge.flows?.get(principal, parsed.flowId) ?? null;
  if (foundFlow !== null) {
    const text = JSON.stringify(foundFlow.flow, null, 2);
    return {
      contents: [
        {
          uri: rawUri,
          mimeType: 'application/json',
          text,
          _meta: {
            sha256: sha256Hex(Buffer.from(text, 'utf8')),
            cached: true,
            revision: { record: foundFlow.record },
            visibility: foundFlow.visibility,
          },
        },
      ],
    };
  }
  adminNote(`resources/read unknown/unavailable flow ${parsed.flowId} for ${principal.id}`);
  throw new McpError(ErrorCode.InvalidParams, 'This knowledge base is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
}

export async function subscribeResource(
  broker: McpResourceBroker,
  deps: ServerDeps,
  principal: Principal,
  sessionId: string | null,
  rawUri: string,
  adminNote: (reason: string) => void,
): Promise<Record<string, never>> {
  const parsed = parseResourceUri(rawUri);
  if (parsed === null) {
    throw new McpError(ErrorCode.InvalidParams, `The resource URI ${rawUri} has no supported form, so it cannot be subscribed to`);
  }
  const readable = await readableProductsOf(deps, principal);
  if (parsed.kind === 'cache' && !readable.has(parsed.product)) {
    adminNote(`resources/subscribe denied for product ${parsed.product} by ${principal.id}`);
    throw new McpError(ErrorCode.InvalidParams, 'This version is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
  }
  if (parsed.kind === 'knowledge') {
    const manifests = (await deps.knowledge.cachedManifests?.()) ?? [];
    const hit = findMatchingOriginal(manifests, readable, parsed.uri, parsed.externalId);
    const accepted = hit !== null || (deps.external?.accepts ? await deps.external.accepts(parsed.externalId, { principal, purpose: 'mcp resources/subscribe' }).catch(() => false) : false);
    if (!accepted) {
      adminNote(`resources/subscribe denied or unknown source ${rawUri} by ${principal.id}`);
      throw new McpError(ErrorCode.InvalidParams, 'This original is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
    }
  }
  if (parsed.kind === 'flow') {
    const allowed = await deps.knowledge.flows?.get(principal, parsed.flowId);
    if (allowed === null || allowed === undefined) {
      adminNote(`resources/subscribe denied or unknown flow ${parsed.flowId} by ${principal.id}`);
      throw new McpError(ErrorCode.InvalidParams, 'This knowledge base is not available to you. The Hub does not say whether it exists (SOURCE_UNAVAILABLE)');
    }
  }
  broker.subscribe(principal.id, sessionId, rawUri);
  return {};
}

export function unsubscribeResource(
  broker: McpResourceBroker,
  principal: Principal,
  sessionId: string | null,
  rawUri: string,
): Record<string, never> {
  broker.unsubscribe(principal.id, sessionId, rawUri);
  return {};
}
