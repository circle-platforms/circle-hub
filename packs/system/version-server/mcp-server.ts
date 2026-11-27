// Embeddable & Streamable HTTP MCP server + read-only HTTP probe endpoints + MCP client adapter for version-server.
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { InMemoryVersionRepository, renderVersionCatalogXml, verifyArtifactBytes } from './catalog.ts';
import type { VersionCatalogEntry } from './types.ts';

const LookupXmlInput = z.strictObject({
  product: z.string().min(1).max(128).optional(),
  version_line: z.string().min(1).max(128).optional(),
  build: z.string().min(1).max(200).optional(),
});

const GetArtifactInput = z.strictObject({
  build: z.string().min(1).max(200),
  verify_bytes: z.boolean().optional(),
});

const EstimateUpgradeInput = z.strictObject({
  build: z.string().min(1).max(200),
  target_model: z.string().min(1).max(128).optional(),
  device_count: z.number().int().min(1).max(100).optional(),
});

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const VERSION_TOOL_DEFINITIONS = [
  {
    name: 'version/lookup_xml',
    description: 'Query the version server XML catalog by optional product, version_line, or build without HTML scraping.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        product: { type: 'string', minLength: 1, maxLength: 128 },
        version_line: { type: 'string', minLength: 1, maxLength: 128 },
        build: { type: 'string', minLength: 1, maxLength: 200 },
      },
    },
    annotations: { ...READ_ONLY_ANNOTATIONS },
  },
  {
    name: 'version/get_artifact',
    description: 'Fetch artifact metadata and SHA-256 checksum-verified digest/size for a build.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['build'],
      properties: {
        build: { type: 'string', minLength: 1, maxLength: 200 },
        verify_bytes: { type: 'boolean' },
      },
    },
    annotations: { ...READ_ONLY_ANNOTATIONS },
  },
  {
    name: 'version/estimate_upgrade',
    description: 'Estimate upgrade duration in seconds for a target build and device count before flashing.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['build'],
      properties: {
        build: { type: 'string', minLength: 1, maxLength: 200 },
        target_model: { type: 'string', minLength: 1, maxLength: 128 },
        device_count: { type: 'integer', minimum: 1, maximum: 100 },
      },
    },
    annotations: { ...READ_ONLY_ANNOTATIONS },
  },
] as const;

function toolError(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { ok: false, message },
  };
}

function toolOk(text: string, structuredContent: Record<string, unknown>) {
  return {
    isError: false,
    content: [{ type: 'text' as const, text }],
    structuredContent,
  };
}

/** Creates an embeddable SDK Server instance backed by any InMemoryVersionRepository. */
export function createVersionMcpServer(repository: InMemoryVersionRepository, info = { name: 'version-server', version: '1.0.0' }): Server {
  const server = new Server(info, { capabilities: { tools: {} } });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: VERSION_TOOL_DEFINITIONS.map((tool) => ({ ...tool })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const rawArgs = request.params.arguments ?? {};

    if (name === 'version/lookup_xml') {
      const parsed = LookupXmlInput.safeParse(rawArgs);
      if (!parsed.success) return toolError('参数无效：version/lookup_xml 只接受可选 product、version_line、build 字符串。请修正查询参数后重试。');
      const entries = repository.list(parsed.data);
      const xml = renderVersionCatalogXml(entries);
      return toolOk(`已查询版本目录：匹配 ${entries.length} 条记录`, {
        schema: 'version-catalog@1',
        entries,
        xml,
      });
    }

    if (name === 'version/get_artifact') {
      const parsed = GetArtifactInput.safeParse(rawArgs);
      if (!parsed.success) return toolError('参数无效：version/get_artifact 必须提供非空 build。请填写目标构建名后重试。');
      const stored = repository.findBuild(parsed.data.build);
      if (stored === null) {
        return toolError(`不存在：版本服务器未找到构建 ${parsed.data.build}。请用 version/lookup_xml 核对可用构建名后重试。`);
      }
      const checked = verifyArtifactBytes(stored.bytes, stored.entry);
      if (!checked.ok) {
        return toolError(`暂不可用：${checked.message}。请联系版本服务器维护者重新同步或核对校验和。`);
      }
      return toolOk(`构建 ${stored.entry.build} 校验通过（${stored.entry.size_bytes} 字节，SHA-256 ${stored.entry.sha256}）`, {
        ok: true,
        ...stored.entry,
        verified: true,
        ...(parsed.data.verify_bytes ? { payload_base64: Buffer.from(stored.bytes).toString('base64') } : {}),
      });
    }

    if (name === 'version/estimate_upgrade') {
      const parsed = EstimateUpgradeInput.safeParse(rawArgs);
      if (!parsed.success) return toolError('参数无效：version/estimate_upgrade 必须提供 build。请填写目标构建名后重试。');
      const stored = repository.findBuild(parsed.data.build);
      if (stored === null) {
        return toolError(`不存在：版本服务器未找到构建 ${parsed.data.build}，无法估算升级耗时。请核对目标构建名后重试。`);
      }
      if (
        parsed.data.target_model !== undefined &&
        stored.entry.target_models.length > 0 &&
        !stored.entry.target_models.includes(parsed.data.target_model)
      ) {
        return toolError(`参数无效：构建 ${stored.entry.build} 声明适用型号为 ${stored.entry.target_models.join('、')}，不匹配 ${parsed.data.target_model}。请更换匹配的构建后重试。`);
      }
      const count = parsed.data.device_count ?? 1;
      const estimatedSeconds = stored.entry.estimated_install_seconds * count;
      const disclosure = `升级到构建 ${stored.entry.build}（${count} 台设备）预计需要约 ${estimatedSeconds} 秒，请先确认后开始升级。`;
      return toolOk(disclosure, {
        ok: true,
        build: stored.entry.build,
        version: stored.entry.version,
        device_count: count,
        estimated_install_seconds: estimatedSeconds,
        disclosure,
      });
    }

    return toolError(`参数无效：未知工具 ${name}。请从 tools/list 返回的工具中选择调用。`);
  });

  return server;
}

function authorized(req: IncomingMessage, token: string | undefined): boolean {
  if (token === undefined) return true;
  const auth = req.headers.authorization;
  return auth === `Bearer ${token}`;
}

async function readBodyBytes(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': bytes.byteLength });
  res.end(bytes);
}

/** Handles both read-only REST routes (for Hub connectors / system.json) and Streamable HTTP `/mcp`. */
export function createVersionServerHttpHandler(options: { repository: InMemoryVersionRepository; token?: string; hostLabel?: string }) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, options.hostLabel ?? 'http://127.0.0.1');
    const path = parsedUrl.pathname;

    if (!authorized(req, options.token)) {
      writeJson(res, 401, { error: 'unauthorized' });
      return;
    }

    if (path === '/mcp') {
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const bodyBytes = await readBodyBytes(req);
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(bodyBytes.toString('utf8'));
      } catch {
        writeJson(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null });
        return;
      }
      const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      const server = createVersionMcpServer(options.repository);
      await server.connect(transport);
      try {
        const headers = new Headers();
        for (const [key, val] of Object.entries(req.headers)) {
          if (typeof val === 'string') headers.set(key, val);
          else if (Array.isArray(val)) headers.set(key, val.join(', '));
        }
        const webReq = new Request(parsedUrl.toString(), {
          method: 'POST',
          headers,
          body: bodyBytes.toString('utf8'),
        });
        const webRes = await transport.handleRequest(webReq, { parsedBody });
        const replyBytes = Buffer.from(await webRes.arrayBuffer());
        res.writeHead(webRes.status, {
          'content-type': webRes.headers.get('content-type') ?? 'application/json',
          'content-length': replyBytes.byteLength,
        });
        res.end(replyBytes);
      } finally {
        await transport.close();
        await server.close();
      }
      return;
    }

    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }

    if (path === '/version/index.xml') {
      const xml = Buffer.from(renderVersionCatalogXml(options.repository.list()), 'utf8');
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'content-length': xml.byteLength });
      res.end(xml);
      return;
    }

    const lineMatch = /^\/version\/lines\/([A-Za-z0-9_.-]+)\/index\.xml$/.exec(path);
    if (lineMatch !== null) {
      const entries = options.repository.list({ version_line: decodeURIComponent(lineMatch[1]!) });
      const xml = Buffer.from(renderVersionCatalogXml(entries), 'utf8');
      res.writeHead(200, { 'content-type': 'application/xml; charset=utf-8', 'content-length': xml.byteLength });
      res.end(xml);
      return;
    }

    const metaMatch = /^\/version\/builds\/([A-Za-z0-9_.-]+)\/meta\.json$/.exec(path);
    if (metaMatch !== null) {
      const found = options.repository.findBuild(decodeURIComponent(metaMatch[1]!));
      if (found === null) {
        writeJson(res, 404, { error: 'not_found' });
        return;
      }
      writeJson(res, 200, found.entry);
      return;
    }

    if (path.startsWith('/version/artifacts/')) {
      const found = options.repository.findByArtifactPath(path);
      if (found === null) {
        writeJson(res, 404, { error: 'not_found' });
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': found.bytes.byteLength,
      });
      res.end(found.bytes);
      return;
    }

    writeJson(res, 404, { error: 'not_found' });
  };
}

export interface RunningVersionServer {
  origin: string;
  mcpUrl: string;
  server: HttpServer;
  close(): Promise<void>;
}

/** Starts a loopback HTTP + MCP server instance for version-server. */
export async function startVersionServerHttp(options: { repository: InMemoryVersionRepository; token?: string; host?: string; port?: number }): Promise<RunningVersionServer> {
  const host = options.host ?? '127.0.0.1';
  const server = createServer(createVersionServerHttpHandler(options));
  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(options.port ?? 0, host, () => resolveReady());
  });
  const addr = server.address();
  if (addr === null || typeof addr === 'string') throw new Error('Expected TCP address');
  const origin = `http://${host}:${addr.port}`;
  return {
    origin,
    mcpUrl: `${origin}/mcp`,
    server,
    close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
  };
}

export interface VersionServerClient {
  listTools(): Promise<Array<{ name: string; annotations?: Record<string, unknown> }>>;
  lookupXml(filter?: { product?: string; version_line?: string; build?: string }): Promise<{ ok: boolean; entries: VersionCatalogEntry[]; xml: string; message?: string }>;
  getArtifact(build: string, options?: { verify_bytes?: boolean }): Promise<
    | { ok: true; entry: VersionCatalogEntry; bytes?: Uint8Array }
    | { ok: false; message: string }
  >;
  estimateUpgrade(input: { build: string; target_model?: string; device_count?: number }): Promise<
    | { ok: true; estimated_install_seconds: number; disclosure: string }
    | { ok: false; message: string }
  >;
  close(): Promise<void>;
}

/** Standard Streamable HTTP MCP client adapter for callers such as automation-platform and tests. */
export async function connectVersionServerMcpClient(options: { mcpUrl: string; token?: string; clientName?: string }): Promise<VersionServerClient> {
  const transport = new StreamableHTTPClientTransport(new URL(options.mcpUrl), {
    requestInit: options.token !== undefined ? { headers: { authorization: `Bearer ${options.token}` } } : undefined,
  });
  const client = new Client({ name: options.clientName ?? 'version-server-client', version: '1.0.0' });
  await client.connect(transport);

  return {
    async listTools() {
      const listed = await client.listTools();
      return listed.tools.map((t) => ({ name: t.name, annotations: t.annotations as Record<string, unknown> | undefined }));
    },
    async lookupXml(filter = {}) {
      const res = await client.callTool({ name: 'version/lookup_xml', arguments: filter });
      const sc = (res.structuredContent ?? {}) as { ok?: boolean; entries?: VersionCatalogEntry[]; xml?: string; message?: string };
      if (res.isError) return { ok: false, entries: [], xml: '', message: sc.message ?? '查询版本目录失败' };
      return { ok: true, entries: sc.entries ?? [], xml: sc.xml ?? '' };
    },
    async getArtifact(build, opts = {}) {
      const res = await client.callTool({ name: 'version/get_artifact', arguments: { build, ...(opts.verify_bytes !== undefined ? { verify_bytes: opts.verify_bytes } : {}) } });
      const sc = (res.structuredContent ?? {}) as Record<string, unknown>;
      if (res.isError) return { ok: false, message: String(sc.message ?? '获取构建构件失败') };
      const bytes = typeof sc.payload_base64 === 'string' ? Uint8Array.from(Buffer.from(sc.payload_base64, 'base64')) : undefined;
      return { ok: true, entry: sc as unknown as VersionCatalogEntry, ...(bytes !== undefined ? { bytes } : {}) };
    },
    async estimateUpgrade(input) {
      const res = await client.callTool({ name: 'version/estimate_upgrade', arguments: input });
      const sc = (res.structuredContent ?? {}) as Record<string, unknown>;
      if (res.isError) return { ok: false, message: String(sc.message ?? '估算升级耗时失败') };
      return {
        ok: true,
        estimated_install_seconds: Number(sc.estimated_install_seconds),
        disclosure: String(sc.disclosure),
      };
    },
    async close() {
      await client.close();
    },
  };
}
