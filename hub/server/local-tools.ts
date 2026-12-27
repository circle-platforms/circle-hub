import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PackManifest, packPathProblem } from '../../contracts/src/pack.ts';
import { canonicalBytes, sha256Hex, type CallLogInput, type Principal } from '../records/api.ts';
import { parsePackRef } from '../runs/api.ts';
import type { ServerDeps } from './api.ts';
import { formatCallErrorEnglish } from '../../contracts/generated/protocol.ts';
import { ACCEPT_MODEL_TOKEN, authenticateAccessOnly, CONSOLE_TOKEN_REFUSED } from './access-auth.ts';
import { packTarGz } from './archive.ts';
import { finishConditionalResponse, ifNoneMatchHit, wantsGzipBundle } from './http.ts';
import { packRefusal } from './pack-words.ts';
import { newTraceId } from './trace.ts';
const PREFIX = '/local-tools/';
const ABSENT = Buffer.from('Not found: there is no such version or file of local tools.\n');
function refusedBytes(why: 'unassigned' | 'unknown' | 'withdrawn' | 'uninstalled', name: string): Buffer {
  const { message, fix } = packRefusal(why, name, 'workflow');
  return Buffer.from(`${formatCallErrorEnglish(why === 'unassigned' ? 'permission_denied' : 'not_found', message, fix)}\n`);
}
const UNAUTHENTICATED = Buffer.from('A valid Bearer token is needed.\n');
const CONSOLE_REFUSED = Buffer.from(CONSOLE_TOKEN_REFUSED + '\n');
const FAILED = Buffer.from('The Hub failed. The reason is in its call log.\n');
const DISTRIBUTION_REUSE_MS = 60_000;
const DISTRIBUTION_CACHE_MAX = 32;
type LoadedForDownload = Pick<NonNullable<Awaited<ReturnType<ServerDeps['workflows']['forUser']>>>, 'pack' | 'manifest'>;
const distributionCache = new Map<string, { at: number; loaded: LoadedForDownload }>();
const ABSENCE_NOTE = {
  unknown: '版本不存在',
  unassigned: '版本没有分配给这个用户',
  uninstalled: 'skill 包版本没有安装',
  withdrawn: '版本已退役',
  disabled: '账号已停用',
} as const;

export function clearDistributionCache(): void {
  distributionCache.clear();
}

function rememberDistribution(key: string, loaded: LoadedForDownload): void {
  distributionCache.delete(key);
  distributionCache.set(key, { at: Date.now(), loaded });
  while (distributionCache.size > DISTRIBUTION_CACHE_MAX) {
    const oldest = distributionCache.keys().next().value;
    if (oldest === undefined) break;
    distributionCache.delete(oldest);
  }
}

const distributionKey = (principal: Principal, ref: string): string => `${principal.id}\0${ref}`;

/** `reused`: the version was opened for an earlier download. Whether it may still be handed out is asked every time; its files are not checked again. */
async function openForDownload(deps: ServerDeps, principal: Principal, ref: string): Promise<{ loaded: LoadedForDownload | null; reused: boolean }> {
  const key = distributionKey(principal, ref);
  const hit = distributionCache.get(key);
  const ask = deps.workflows.absence;
  if (hit !== undefined && ask !== undefined && Date.now() - hit.at < DISTRIBUTION_REUSE_MS) {
    const why = await ask(principal, ref);
    if (why === null) {
      hit.at = Date.now();
      return { loaded: hit.loaded, reused: true };
    }
    distributionCache.delete(key);
    return { loaded: null, reused: false };
  }
  const loaded = await deps.workflows.forUser(principal, ref) ?? await deps.workflows.skillForTools?.(principal, ref) ?? null;
  if (loaded !== null && ask !== undefined) rememberDistribution(key, loaded);
  return { loaded, reused: false };
}

/**
 * Why a version is not handed out: the admin note, and the answer D05 R[3] gives (absent, not assigned, not a valid account).
 * A version that is unknown, retired or a skill that is not installed is absent for the member in all three cases (404), and each
 * says which it is, so that a client does not go on to try other version numbers.
 */
async function absence(deps: ServerDeps, principal: Principal, ref: string): Promise<{ note: string; status: number; bytes: Buffer }> {
  const ask = deps.workflows.absence;
  if (ask === undefined) return { note: '版本不存在、未分配或已退役', status: 404, bytes: ABSENT };
  const why = await ask(principal, ref);
  if (why === null) return { note: '版本已发布并分配，但不能作为本地工具下发', status: 404, bytes: ABSENT };
  if (why === 'unassigned') {
    const id = ref.includes('@') ? ref.slice(0, ref.indexOf('@')) : ref;
    return { note: ABSENCE_NOTE[why], status: 403, bytes: refusedBytes(why, id) };
  }
  // An account disabled after it authenticated: the same neutral answer as an unusable token.
  if (why === 'disabled') return { note: ABSENCE_NOTE[why], status: 401, bytes: UNAUTHENTICATED };
  return { note: ABSENCE_NOTE[why], status: 404, bytes: refusedBytes(why, ref) };
}
export const digestHeader = (bytes: Uint8Array): string => `sha-256=:${Buffer.from(sha256Hex(bytes), 'hex').toString('base64')}:`;
export function localToolsTarget(target: string | undefined): boolean { return /^(?:http:\/\/[^/]+)?\/local-tools(?:[\/\\%]|$)/i.test(target ?? ''); }
function rawPath(target: string): string { return target.replace(/^http:\/\/[^/]+/i, ''); }
export async function readPublishedFile(directory: string, path: string): Promise<Buffer> {
  let current = directory;
  const root = await lstat(current); if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('integrity');
  const parts = path.split('/');
  for (const [i, part] of parts.entries()) {
    current = join(current, part); const info = await lstat(current);
    if (info.isSymbolicLink() || (i === parts.length - 1 ? !info.isFile() || info.nlink !== 1 : !info.isDirectory())) throw new Error('integrity');
  }
  return readFile(current);
}
export async function handleLocalTools(request: IncomingMessage, response: ServerResponse, deps: ServerDeps, log: (line: string) => void, again = false): Promise<void> {
  const started = performance.now(); const raw = rawPath(request.url ?? ''); const rest = raw.slice(PREFIX.length); const slash = rest.indexOf('/');
  const ref = slash < 0 ? rest : rest.slice(0, slash); const path = slash < 0 ? '' : rest.slice(slash + 1);
  let principal: Principal | null = null; let status = 500; let bytes: Buffer = FAILED; let note = '内部错误'; let digest: string | null = null; let reused = false;
  const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8' };
  request.resume();
  try {
    // The token a start_run answer hands the model is for exactly this download (R01 R[16]).
    const access = await authenticateAccessOnly(deps.records.principals, typeof request.headers.authorization === 'string' ? request.headers.authorization : null, ACCEPT_MODEL_TOKEN);
    if (!access.ok) {
      if (access.reason === 'console_session') { status = 403; bytes = CONSOLE_REFUSED; note = '控制台会话令牌'; }
      else { status = 401; bytes = UNAUTHENTICATED; note = '令牌不可用'; headers['www-authenticate'] = 'Bearer realm="circle-hub"'; }
    } else if ((principal = access.principal) && request.method !== 'GET' && request.method !== 'HEAD') { status = 405; bytes = Buffer.from('Only GET and HEAD are served.\n'); note = '方法不可用'; headers.allow = 'GET, HEAD'; }
    else {
      status = 404; bytes = ABSENT;
      const parsed = parsePackRef(ref);
      const pathShape = path === '' && slash < 0 || (path !== '' && packPathProblem(path) === null);
      if (!raw.startsWith(PREFIX)) note = '版本引用格式不对';
      else if (/[?%#\\]/.test(raw)) note = '路径含编码分隔符或保留字符';
      else if (!parsed?.version) note = '版本引用格式不对';
      else if (path.split('/').includes('..')) note = '路径含 ..';
      else if (!pathShape) note = '路径不在包内文件的形状里';
      else {
        const opened = await openForDownload(deps, principal, ref); const loaded = opened.loaded; reused = opened.reused;
        if (loaded && loaded.manifest.files.some((file) => file.path.startsWith('tools/'))) {
          digest = loaded.pack.digest;
          const manifest = PackManifest.parse(loaded.manifest); const canonical = Buffer.from(canonicalBytes(manifest));
          if (sha256Hex(canonical) !== digest) throw new Error('integrity');
          const entry = path === '' ? null : manifest.files.find((file) => file.path === path);
          if (path === '' && wantsGzipBundle(request.headers.accept)) {
            const manifestBytes = await readPublishedFile(loaded.pack.directory, 'pack.json');
            if (!manifestBytes.equals(canonical)) throw new Error('integrity');
            const bundle = [{ path: 'pack.json', bytes: manifestBytes }];
            for (const file of manifest.files) {
              const original = await readPublishedFile(loaded.pack.directory, file.path);
              if (original.length !== file.size || sha256Hex(original) !== file.sha256) throw new Error('integrity');
              bundle.push({ path: file.path, bytes: original });
            }
            status = 200; bytes = packTarGz(bundle); note = '包打包原字节已验证';
            headers['content-digest'] = digestHeader(bytes); headers.etag = `"${sha256Hex(bytes)}"`;
            headers['content-type'] = 'application/gzip'; headers.vary = 'accept';
          } else if (path === '' || entry) {
            const original = await readPublishedFile(loaded.pack.directory, path || 'pack.json');
            if (entry ? original.length !== entry.size || sha256Hex(original) !== entry.sha256 : !original.equals(canonical)) throw new Error('integrity');
            status = 200; bytes = original; note = '原字节已验证';
            headers['content-digest'] = digestHeader(bytes); headers.etag = `"${sha256Hex(bytes)}"`;
            headers['content-type'] = path === '' ? 'application/json' : 'application/octet-stream';
            if (path === '') headers.vary = 'accept';
          } else note = '清单外路径';
        } else if (loaded) note = '这个版本没有本地工具';
        else ({ note, status, bytes } = await absence(deps, principal, ref));
      }
    }
  } catch {
    if (reused && !again && principal !== null) {
      // The directory was opened for an earlier download and has changed since: opened anew, every file of it is checked and put right.
      distributionCache.delete(distributionKey(principal, ref));
      return handleLocalTools(request, response, deps, log, true);
    }
    status = 500; bytes = FAILED; note = '存储被改动过或读取失败'; log('本地工具出口：存储被改动过或读取失败');
  }
  const notModified = status === 200 && headers.etag !== undefined && ifNoneMatchHit(request.headers['if-none-match'], headers.etag);
  const input: CallLogInput = { ...(deps.now ? { at: deps.now() } : {}), traceId: newTraceId(), userId: principal?.id ?? null, sessionId: null, tool: 'local-tools', runId: null, arguments: { pack: { digest, sha256: sha256Hex(ref), length: Buffer.byteLength(ref) }, path: { sha256: sha256Hex(path), length: Buffer.byteLength(path) } }, callResult: status === 200 ? 'ok' : 'error', acceptance: null, errorCode: null, durationMs: Math.max(0, performance.now() - started), adminNote: note };
  try { await deps.records.callLog.append(input); } catch { log('本地工具出口：调用日志写入失败'); }
  finishConditionalResponse(request, response, status, bytes, headers, notModified);
}
