// Pure sandbox-safe read functions for packs/system/version-server.
// Runs inside Hub rules sandbox (only pure JS + saxes allowed dependency).
import { SaxesParser } from 'saxes';

export interface CatalogEntry {
  product: string;
  version_line: string;
  build: string;
  version: string;
  xml: string;
  artifact_url: string;
  size_bytes: number;
  sha256: string;
  estimated_install_seconds: number;
  target_models: string[];
}

type ReadResponseLike = {
  ok?: boolean;
  json?: unknown;
  text?: string;
  size?: number | null;
  sha256?: string | null;
};

type PlanInput = {
  round?: unknown;
  external?: { type?: unknown; key?: unknown };
  responses?: Record<string, ReadResponseLike>;
};

const SAFE_LINE = /^[A-Za-z0-9_.-]{1,100}$/;
const SAFE_BUILD = /^[A-Za-z0-9_.-]{1,200}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const SAFE_ARTIFACT_PATH = /^\/version\/artifacts\/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function keyOf(input: unknown): { type: string; key: string; responses: Record<string, ReadResponseLike> } {
  const rec = isRecord(input) ? input : {};
  const ext = isRecord(rec.external) ? rec.external : {};
  return {
    type: typeof ext.type === 'string' ? ext.type : '',
    key: typeof ext.key === 'string' ? ext.key : '',
    responses: (isRecord(rec.responses) ? rec.responses : {}) as Record<string, ReadResponseLike>,
  };
}

/** Parses an XML version catalog document without expanding external entities or DOCTYPEs. */
export function parseVersionCatalogXml(xmlText: string): { ok: true; entries: CatalogEntry[] } | { ok: false; message: string } {
  if (typeof xmlText !== 'string' || xmlText.trim() === '') {
    return { ok: false, message: '版本目录 XML 内容为空' };
  }
  const entries: CatalogEntry[] = [];
  let sawRoot = false;
  let failure: string | null = null;
  const parser = new SaxesParser({ xmlns: false });

  parser.on('doctype', () => {
    failure ??= '版本目录 XML 不允许包含 DOCTYPE 或实体声明';
  });
  parser.on('error', (error) => {
    failure ??= `版本目录 XML 解析失败：${error.message}`;
  });
  parser.on('opentag', (node) => {
    if (failure !== null) return;
    if (node.name === 'versions') {
      sawRoot = true;
      return;
    }
    if (node.name !== 'entry') return;
    const a = node.attributes;
    const size = Number(a.size_bytes ?? '');
    const est = Number(a.estimated_install_seconds ?? '');
    const build = typeof a.build === 'string' ? a.build : '';
    const version = typeof a.version === 'string' ? a.version : '';
    const product = typeof a.product === 'string' ? a.product : '';
    const line = typeof a.version_line === 'string' ? a.version_line : typeof a.line === 'string' ? a.line : '';
    const xml = typeof a.xml === 'string' ? a.xml : '';
    const artifactUrl = typeof a.artifact_url === 'string' ? a.artifact_url : '';
    const sha256 = typeof a.sha256 === 'string' ? a.sha256 : '';
    const modelsRaw = typeof a.target_models === 'string' ? a.target_models : '';
    if (!build || !version || !artifactUrl || !SHA256.test(sha256) || !Number.isInteger(size) || size < 0 || !Number.isInteger(est) || est < 0) {
      failure ??= `版本条目 ${build || '(未命名)'} 缺少有效的 build/version/artifact_url/sha256/size_bytes/estimated_install_seconds 属性`;
      return;
    }
    entries.push({
      product,
      version_line: line,
      build,
      version,
      xml,
      artifact_url: artifactUrl,
      size_bytes: size,
      sha256,
      estimated_install_seconds: est,
      target_models: modelsRaw === '' ? [] : modelsRaw.split(',').map((part) => part.trim()).filter(Boolean),
    });
  });

  try {
    parser.write(xmlText).close();
  } catch (error) {
    failure ??= error instanceof Error ? error.message : String(error);
  }
  if (failure !== null) return { ok: false, message: failure };
  if (!sawRoot) return { ok: false, message: '版本目录 XML 缺少 <versions> 根节点' };
  return { ok: true, entries };
}

export function catalogPlan(input: unknown) {
  const { type, key } = keyOf(input);
  if (type !== 'catalog') return { requests: [], done: true };
  if (key === 'index' || key === 'all') {
    return { requests: [{ key: 'catalog', route: 'catalog-index' }], done: true };
  }
  if (key.startsWith('line:')) {
    const line = key.slice('line:'.length);
    if (SAFE_LINE.test(line)) {
      return { requests: [{ key: 'catalog', route: 'line-catalog', params: { line } }], done: true };
    }
  }
  return { requests: [], done: true };
}

export function catalogProject(input: unknown) {
  const { responses } = keyOf(input);
  const reply = responses.catalog;
  if (!reply || !reply.ok || typeof reply.text !== 'string') {
    return { error: { code: 'version-server.catalog_unreadable', message: '版本目录 XML 响应不可读' } };
  }
  const parsed = parseVersionCatalogXml(reply.text);
  if (!parsed.ok) {
    return { error: { code: 'version-server.invalid_xml', message: parsed.message } };
  }
  return {
    artifacts: [
      {
        name: 'content',
        media_type: 'application/json',
        json: { schema: 'version-catalog@1', entries: parsed.entries },
      },
      {
        name: 'meta',
        media_type: 'application/json',
        json: { count: parsed.entries.length, builds: parsed.entries.map((e) => e.build) },
      },
    ],
  };
}

function validMeta(json: unknown): {
  build: string;
  version: string;
  xml: string;
  artifact_url: string;
  size_bytes: number;
  sha256: string;
  estimated_install_seconds: number;
  product?: string;
  version_line?: string;
  target_models?: string[];
} | null {
  if (!isRecord(json)) return null;
  const { build, version, xml, artifact_url, size_bytes, sha256, estimated_install_seconds } = json;
  if (
    typeof build !== 'string' || !SAFE_BUILD.test(build) ||
    typeof version !== 'string' || version === '' ||
    typeof xml !== 'string' || xml === '' ||
    typeof artifact_url !== 'string' || !SAFE_ARTIFACT_PATH.test(artifact_url) ||
    typeof size_bytes !== 'number' || !Number.isInteger(size_bytes) || size_bytes < 0 ||
    typeof sha256 !== 'string' || !SHA256.test(sha256) ||
    typeof estimated_install_seconds !== 'number' || !Number.isInteger(estimated_install_seconds) || estimated_install_seconds < 0
  ) {
    return null;
  }
  return json as ReturnType<typeof validMeta>;
}

export function artifactPlan(input: unknown) {
  const rec = (isRecord(input) ? input : {}) as PlanInput;
  const round = typeof rec.round === 'number' ? rec.round : 1;
  const { type, key, responses } = keyOf(input);
  if (type !== 'artifact' || !SAFE_BUILD.test(key)) return { requests: [], done: true };
  if (round === 1 && !responses.meta) {
    return { requests: [{ key: 'meta', route: 'artifact-meta', params: { build: key } }], done: false, original: 'meta' };
  }
  const meta = validMeta(responses.meta?.ok ? responses.meta.json : null);
  if (meta !== null && !responses.download) {
    return {
      requests: [{ key: 'download', route: 'artifact-download', path: meta.artifact_url }],
      done: true,
      original: 'meta',
    };
  }
  return { requests: [], done: true, original: 'meta' };
}

export function artifactProject(input: unknown) {
  const { key, responses } = keyOf(input);
  const metaReply = responses.meta;
  if (!metaReply || !metaReply.ok) {
    return { error: { code: 'version-server.artifact_absent', message: `版本服务器不存在构建 ${key} 的元数据` } };
  }
  const meta = validMeta(metaReply.json);
  if (meta === null) {
    return { error: { code: 'version-server.invalid_meta', message: `构建 ${key} 的元数据格式不符合 version-server 契约` } };
  }
  const download = responses.download;
  if (!download || !download.ok || typeof download.sha256 !== 'string' || typeof download.size !== 'number') {
    return { error: { code: 'version-server.download_failed', message: `未能读取构建 ${key} 的构件内容` } };
  }
  if (download.size !== meta.size_bytes || download.sha256 !== meta.sha256) {
    return {
      error: {
        code: 'version-server.checksum_mismatch',
        message: `构建 ${key} 的构件校验未通过（期望 ${meta.sha256} / ${meta.size_bytes} 字节，实测 ${download.sha256} / ${download.size} 字节）`,
      },
    };
  }
  return {
    artifacts: [
      {
        name: 'content',
        media_type: 'application/json',
        json: { ...meta, verified: true, verified_sha256: download.sha256, verified_size: download.size },
      },
      { name: 'meta', media_type: 'application/json', json: { build: meta.build, version: meta.version, sha256: meta.sha256, estimated_install_seconds: meta.estimated_install_seconds } },
      { name: 'binary', media_type: 'application/octet-stream', response: 'download' },
    ],
  };
}
