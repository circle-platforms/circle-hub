import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { MindmapCallError, formatMindmapError, type CallCategory } from '../functions/call-error.ts';
import { type CaseRule, type ReadMindmapReport } from '../functions/modules/case-structure/index.ts';
import { readMindmapDocumentBytes, type MindmapFormatOption, type ReadMindmapDocumentResult } from '../functions/xmind.ts';
import { readWorkspaceMindmaps } from './workspace-scan.ts';

const TIMEOUT_MS = 120_000;
const USAGE = "read-mindmap.ts (file --source <export_file> [--format auto|kityminder|xmind|markdown] | workspace [--workspace-path <relative_path>] [--format auto|kityminder|xmind|markdown] | hub --hub %HUB_URL% (--id <doc_id> | --subject <mindmap_external_id>)) [--rule marked|tagged] [--autoid-pattern <regex>] [--autoid <autoid>] [--depths <depths>] [--normalize-out <normalized_file>] [--out <result_json>]";
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256 = (v: Uint8Array) => createHash('sha256').update(v).digest('hex');

function formatErr(error: unknown): string {
  if (error instanceof MindmapCallError) return error.message;
  if (error instanceof Error) {
    const { code, path } = error as Error & { code?: unknown; path?: unknown }, p = typeof path === 'string' ? `：${path}` : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return formatMindmapError('not_found', `文件位置不存在${p}`, '检查文件路径后重试');
    if (code === 'EACCES' || code === 'EPERM') return formatMindmapError('permission_denied', `系统权限拒绝访问${p}`, '检查文件读取或写入权限后重试');
    if (code === 'EEXIST' || code === 'EBUSY') return formatMindmapError('occupied', `输出位置已存在或被占用${p}`, '另选未占用的新文件名后重试');
    if (typeof code === 'string' && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) return formatMindmapError('temporarily_unavailable', `连接服务失败（${code}）`, '检查网络与服务地址后重试');
  }
  return formatMindmapError('invalid_parameters', error instanceof Error ? error.message : String(error), `请按 ${USAGE} 检查输入后重试`);
}
function parseHubOrigin(value: string): string {
  let url: URL; try { url = new URL(value); } catch { throw new MindmapCallError('invalid_parameters', '--hub 不是可解析的绝对 URL', '从当前 MCP 条目复制 http 或 https 地址后重试'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new MindmapCallError('invalid_parameters', '--hub 协议必须是 http 或 https', '从当前 MCP 条目复制 http 或 https 地址后重试');
  return url.origin;
}
function parseFormatOption(raw: string | undefined): MindmapFormatOption {
  if (raw === undefined || raw === 'auto') return 'auto';
  if (raw === 'kityminder' || raw === 'xmind' || raw === 'markdown') return raw;
  throw new MindmapCallError('invalid_parameters', `--format 只能写 auto、kityminder、xmind 或 markdown（收到 ${raw}）`, '改写 --format 后重试');
}
function parseCli(argv: readonly string[]): { mode: 'file' | 'workspace' | 'hub'; options: Record<string, string> } {
  const mode = argv[0];
  if (mode !== 'file' && mode !== 'workspace' && mode !== 'hub') throw new MindmapCallError('invalid_parameters', `第一个参数必须是 file、workspace 或 hub（收到 ${mode ?? '空'}）`, `请使用 ${USAGE}`);
  const allowed = new Set(
    mode === 'file'
      ? ['source', 'format', 'rule', 'autoid-pattern', 'autoid', 'depths', 'normalize-out', 'out']
      : mode === 'workspace'
        ? ['workspace-path', 'format', 'rule', 'autoid-pattern', 'autoid', 'depths', 'out']
        : ['hub', 'id', 'subject', 'rule', 'autoid-pattern', 'autoid', 'depths', 'normalize-out', 'out'],
  );
  const options: Record<string, string> = {};
  for (let i = 1; i < argv.length; i += 2) {
    const tok = argv[i], key = tok?.slice(2) ?? '', val = argv[i + 1];
    if (!tok?.startsWith('--')) throw new MindmapCallError('invalid_parameters', `参数写法不对：${tok ?? ''}`, `请使用 ${USAGE}`);
    if (tok.includes('=')) throw new MindmapCallError('invalid_parameters', `选项 ${tok.split('=')[0]} 不能使用 = 连接参数值`, '改用空格分隔选项和参数值后重试');
    if (!allowed.has(key)) throw new MindmapCallError('invalid_parameters', `未知或当前模式不支持的选项 --${key}`, `请使用 ${USAGE}`);
    if (!val || val.startsWith('--') || Object.hasOwn(options, key)) throw new MindmapCallError('invalid_parameters', `选项 --${key} 必须只写一次且紧跟一个值`, `请使用 ${USAGE}`);
    options[key] = val;
  }
  if (mode === 'file' && !options.source) throw new MindmapCallError('invalid_parameters', '缺少必填参数 --source', `请使用 ${USAGE}`);
  if (mode === 'hub' && (!options.hub || (Boolean(options.id) === Boolean(options.subject)))) throw new MindmapCallError('invalid_parameters', 'hub 模式必须提供 --hub，且在 --id 与 --subject 中二选一', `请使用 ${USAGE}`);
  return { mode, options };
}

export async function readMindmapBytes(
  bytes: Uint8Array,
  opts: { format?: MindmapFormatOption; filename?: string; external?: string | null; rule?: CaseRule; depths?: number[]; autoidPattern?: string; autoid?: string } = {},
): Promise<ReadMindmapDocumentResult> {
  return readMindmapDocumentBytes(bytes, opts);
}

const envelopeOf = (text: string): Record<string, unknown> | null => { const at = text.lastIndexOf('供模型引用'), start = text.indexOf('{', at < 0 ? 0 : at); if (start < 0) return null; try { const v = JSON.parse(text.slice(start)); return isRecord(v) ? v : null; } catch { return null; } };
const hubHttpCategory = (s: number): CallCategory => (s === 401 || s === 403 ? 'permission_denied' : s === 404 || s === 410 ? 'not_found' : s === 409 || s === 423 ? 'occupied' : s === 400 || s === 422 ? 'invalid_parameters' : 'temporarily_unavailable');

// get_nodes can return a rendered text or a restricted view. Only the exact bytes of an authorized full source may be parsed.
export function uploadedMindmapBytes(reference: string, content: unknown): Uint8Array {
  if (!isRecord(content) || content.readable !== true || content.read_tier !== 'model_readable' || typeof content.text !== 'string') {
    throw new MindmapCallError('temporarily_unavailable', '未取得所引用脑图的完整原文', '检查原件引用和读取权限后重试');
  }
  const bytes = Buffer.from(content.text, 'utf8');
  if (content.reference !== reference || content.sha256 !== sha256(bytes) || reference !== 'src:' + content.sha256) {
    throw new MindmapCallError('temporarily_unavailable', '下载的原件字节与引用摘要不一致', '重读原件并检查传输完整性');
  }
  return bytes;
}

export async function readMindmapFromHub(input: { hub: string; bearer: string; subject: string; rule?: CaseRule; depths?: number[]; autoidPattern?: string; autoid?: string }, fetchFn: typeof fetch = fetch) {
  const origin = parseHubOrigin(input.hub), uploaded = input.subject.startsWith('src:');
  if (uploaded && !/^src:[0-9a-f]{64}$/.test(input.subject)) throw new MindmapCallError('invalid_parameters', `--subject 收到 ${input.subject.slice(0, 90)}，上传的脑图要写完整原件引用`, '使用 src: 加 64 位小写十六进制摘要');
  const params = uploaded
    ? { name: 'get_nodes', arguments: { reference: input.subject } }
    : { name: 'start_run', arguments: { pack: 'source-read', inputs: { mindmap: { external: input.subject } } } };
  let reply: Response, body: string;
  try { reply = await fetchFn(`${origin}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${input.bearer}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }), signal: AbortSignal.timeout(TIMEOUT_MS) }); body = await reply.text(); }
  catch (error) { throw new MindmapCallError('temporarily_unavailable', `连接 Hub 失败（${error instanceof Error ? error.message.slice(0, 120) : '未知原因'}）`, '检查 --hub 和网络可达后重试'); }
  if (!reply.ok) throw new MindmapCallError(hubHttpCategory(reply.status), `Hub 返回 HTTP ${reply.status}：${body.trim().slice(0, 200)}`, '检查令牌与请求后重试');
  let rpc: unknown; try { rpc = JSON.parse(body); } catch { throw new MindmapCallError('temporarily_unavailable', 'Hub 的应答不是有效 JSON', '检查 --hub 服务状态后重试'); }
  const res = isRecord(rpc) && isRecord(rpc.result) ? rpc.result : null, text = (Array.isArray(res?.content) ? res.content : []).flatMap((p) => (isRecord(p) && typeof p.text === 'string' ? [p.text] : [])).join('\n');
  const env = isRecord(res?.structuredContent) ? res.structuredContent : uploaded ? null : envelopeOf(text);
  if (res?.isError === true || env?.call_result === 'error') {
    const err = Array.isArray(env?.errors) ? env.errors.find(isRecord) : undefined;
    throw new MindmapCallError(err?.code === 'SOURCE_NOT_PERMITTED' ? 'permission_denied' : err?.code === 'SOURCE_ABSENT' ? 'not_found' : err?.code === 'INVALID_ARGUMENT' ? 'invalid_parameters' : 'temporarily_unavailable', String(err?.message ?? text.split('\n')[0] ?? '读取脑图失败'), String(err?.fix ?? '检查文档号、资源启用状态和读取权限后重试'));
  }
  if (uploaded) {
    const bytes = uploadedMindmapBytes(input.subject, env?.call_result === 'ok' ? env.content : null);
    return readMindmapBytes(bytes, { format: 'kityminder', rule: input.rule, depths: input.depths, autoidPattern: input.autoidPattern, autoid: input.autoid });
  }
  const run = isRecord(env?.run) ? env.run : null, runId = typeof run?.run === 'string' ? run.run : null, sources = Array.isArray(run?.sources) ? run.sources.filter(isRecord) : [];
  const bound = sources.find((s) => s.slot === 'mindmap' && typeof s.reference === 'string') ?? sources.find((s) => typeof s.reference === 'string' && s.reference.startsWith('src:'));
  const m = typeof bound?.reference === 'string' ? /^src:([0-9a-f]{64})(?:\/|$)/.exec(bound.reference) : null;
  if (!runId || !m) throw new MindmapCallError('temporarily_unavailable', 'source-read 运行没有返回有效的原件引用', '检查 agile:mindmap 来源读取回执后重试');
  let rawRes: Response, rawBytes: Uint8Array;
  try { rawRes = await fetchFn(`${origin}/run-export/${runId}/sources/${m[1]}`, { headers: { authorization: `Bearer ${input.bearer}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }); rawBytes = new Uint8Array(await rawRes.arrayBuffer()); }
  catch (error) { throw new MindmapCallError('temporarily_unavailable', `下载原件字节失败（${error instanceof Error ? error.message.slice(0, 120) : '未知原因'}）`, '检查网络与服务状态后重试'); }
  if (!rawRes.ok) throw new MindmapCallError(hubHttpCategory(rawRes.status), `下载原件返回 HTTP ${rawRes.status}`, '检查读取权限或运行号后重试');
  if (sha256(rawBytes) !== m[1]) throw new MindmapCallError('temporarily_unavailable', '下载的原件字节与引用摘要不一致', '重读原件并检查传输完整性');
  const ext = typeof bound?.external === 'string' ? bound.external : input.subject.startsWith('agile:mindmap:') ? input.subject : null;
  return { ...(await readMindmapBytes(rawBytes, { external: ext, rule: input.rule, depths: input.depths, autoidPattern: input.autoidPattern, autoid: input.autoid })), run: runId };
}

export async function readTokenStdin(): Promise<string> {
  const chunks: Buffer[] = []; for await (const ch of process.stdin) chunks.push(Buffer.from(ch));
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0]?.trim() ?? '';
}
export async function main(argv: string[], readToken: () => Promise<string> = readTokenStdin, fetchFn: typeof fetch = fetch): Promise<number> {
  try {
    const { mode, options } = parseCli(argv);
    const rule: CaseRule = options.rule === undefined ? 'marked' : options.rule === 'marked' || options.rule === 'tagged' ? options.rule : (() => { throw new MindmapCallError('invalid_parameters', `--rule 只能写 marked 或 tagged（收到 ${options.rule}）`, '改写 --rule 后重试'); })();
    const depths = options.depths?.split(',').map((s) => { const n = Number(s.trim()); if (!Number.isInteger(n) || n < 0) throw new MindmapCallError('invalid_parameters', `--depths 必须是非负整数列表（收到 ${options.depths}）`, '写成逗号分隔的非负整数后重试'); return n; });
    const common = { rule, depths, autoidPattern: options['autoid-pattern'], autoid: options.autoid };
    const format = parseFormatOption(options.format);
    if (mode === 'workspace') {
      const scan = await readWorkspaceMindmaps({ workspaceRoot: process.cwd(), workspacePath: options['workspace-path'], format, ...common });
      if (options.out) {
        await writeFile(options.out, JSON.stringify(scan, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
        process.stdout.write(JSON.stringify({ schema: scan.schema, scanned_path: scan.scanned_path, file_count: scan.files.length, truncated: scan.truncated, clues: scan.clues, out: options.out }) + '\n');
      } else {
        process.stdout.write(JSON.stringify(scan) + '\n');
      }
      return 0;
    }
    const result = mode === 'file' ? await readMindmapBytes(await readFile(options.source!), { ...common, format, filename: options.source }) : await (async () => {
      const token = await readToken();
      if (!token || /^%[A-Z][A-Z0-9_]*%$/.test(token)) throw new MindmapCallError('permission_denied', '标准输入第一行没有有效的 Hub 令牌', "在命令末尾加 <<'EOF' 并写入 %HUB_TOKEN% 后重试");
      return readMindmapFromHub({ hub: options.hub!, bearer: token, subject: options.subject ?? `agile:mindmap:${options.id!}`, ...common }, fetchFn);
    })();
    const { normalized_bytes, ...report } = result;
    if (options['normalize-out']) await writeFile(options['normalize-out'], normalized_bytes, { flag: 'wx', mode: 0o600 });
    if (options.out) {
      await writeFile(options.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      process.stdout.write(JSON.stringify({ schema: 'mindmap-read-summary@1', document_id: report.document_id, source_sha256: report.source_sha256, before_sha256: report.normalization.before_sha256, after_sha256: report.normalization.after_sha256, transformations: report.normalization.transformations, note: '客户端规整，不改用例内容', counts: { cases: report.cases.length, modules: report.modules.length, problems: report.problems.length }, out: options.out }) + '\n');
    } else process.stdout.write(JSON.stringify(report) + '\n');
    return 0;
  } catch (error) { process.stderr.write(formatErr(error) + '\n'); return 1; }
}
if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
