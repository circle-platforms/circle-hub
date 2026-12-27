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
    const { code, path } = error as Error & { code?: unknown; path?: unknown }, p = typeof path === 'string' ? `: ${path}` : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return formatMindmapError('not_found', `Path not found${p}`, 'Check the file path and retry');
    if (code === 'EACCES' || code === 'EPERM') return formatMindmapError('permission_denied', `Permission denied${p}`, 'Check read or write permissions and retry');
    if (code === 'EEXIST' || code === 'EBUSY') return formatMindmapError('occupied', `Output path already exists or is busy${p}`, 'Choose an unused output filename and retry');
    if (typeof code === 'string' && ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) return formatMindmapError('temporarily_unavailable', `Failed to connect to service (${code})`, 'Check network connectivity and service address and retry');
  }
  return formatMindmapError('invalid_parameters', error instanceof Error ? error.message : String(error), `Check inputs against: ${USAGE}`);
}
function parseHubOrigin(value: string): string {
  let url: URL; try { url = new URL(value); } catch { throw new MindmapCallError('invalid_parameters', '--hub is not a valid absolute URL', 'Copy the http or https URL from the current MCP entry and retry'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new MindmapCallError('invalid_parameters', '--hub protocol must be http or https', 'Copy the http or https URL from the current MCP entry and retry');
  return url.origin;
}
function parseFormatOption(raw: string | undefined): MindmapFormatOption {
  if (raw === undefined || raw === 'auto') return 'auto';
  if (raw === 'kityminder' || raw === 'xmind' || raw === 'markdown') return raw;
  throw new MindmapCallError('invalid_parameters', `--format must be auto, kityminder, xmind, or markdown (received ${raw})`, 'Fix --format and retry');
}
function parseCli(argv: readonly string[]): { mode: 'file' | 'workspace' | 'hub'; options: Record<string, string> } {
  const mode = argv[0];
  if (mode !== 'file' && mode !== 'workspace' && mode !== 'hub') throw new MindmapCallError('invalid_parameters', `First argument must be file, workspace, or hub (received ${mode ?? 'none'})`, `Usage: ${USAGE}`);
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
    if (!tok?.startsWith('--')) throw new MindmapCallError('invalid_parameters', `Invalid argument syntax: ${tok ?? ''}`, `Usage: ${USAGE}`);
    if (tok.includes('=')) throw new MindmapCallError('invalid_parameters', `Option ${tok.split('=')[0]} must not use '='`, 'Separate option name and value with a space');
    if (!allowed.has(key)) throw new MindmapCallError('invalid_parameters', `Unknown or unsupported option for ${mode} mode: --${key}`, `Usage: ${USAGE}`);
    if (!val || val.startsWith('--') || Object.hasOwn(options, key)) throw new MindmapCallError('invalid_parameters', `Option --${key} must appear once with a value`, `Usage: ${USAGE}`);
    options[key] = val;
  }
  if (mode === 'file' && !options.source) throw new MindmapCallError('invalid_parameters', 'Missing required option --source', `Usage: ${USAGE}`);
  if (mode === 'hub' && (!options.hub || (Boolean(options.id) === Boolean(options.subject)))) throw new MindmapCallError('invalid_parameters', 'hub mode requires --hub and exactly one of --id or --subject', `Usage: ${USAGE}`);
  return { mode, options };
}

export async function readMindmapBytes(
  bytes: Uint8Array,
  opts: { format?: MindmapFormatOption; filename?: string; external?: string | null; rule?: CaseRule; depths?: number[]; autoidPattern?: string; autoid?: string } = {},
): Promise<ReadMindmapDocumentResult> {
  return readMindmapDocumentBytes(bytes, opts);
}

/** The headings of the machine-readable part of an answer: the one the Hub has had, and the one it will have. */
const ANSWER_HEADINGS = ['供模型引用', 'Machine-readable answer'];
const envelopeOf = (text: string): Record<string, unknown> | null => { const at = Math.max(...ANSWER_HEADINGS.map((heading) => text.lastIndexOf(heading))), start = text.indexOf('{', at < 0 ? 0 : at); if (start < 0) return null; try { const v = JSON.parse(text.slice(start)); return isRecord(v) ? v : null; } catch { return null; } };
const hubHttpCategory = (s: number): CallCategory => (s === 401 || s === 403 ? 'permission_denied' : s === 404 || s === 410 ? 'not_found' : s === 409 || s === 423 ? 'occupied' : s === 400 || s === 422 ? 'invalid_parameters' : 'temporarily_unavailable');

// get_nodes can return a rendered text or a restricted view. Only the exact bytes of an authorized full source may be parsed.
export function uploadedMindmapBytes(reference: string, content: unknown): Uint8Array {
  if (!isRecord(content) || content.readable !== true || content.read_tier !== 'model_readable' || typeof content.text !== 'string') {
    throw new MindmapCallError('temporarily_unavailable', 'The full text of the referenced mind map was not obtained', 'Check the source reference and the read permission, then retry');
  }
  const bytes = Buffer.from(content.text, 'utf8');
  if (content.reference !== reference || content.sha256 !== sha256(bytes) || reference !== 'src:' + content.sha256) {
    throw new MindmapCallError('temporarily_unavailable', 'The downloaded source bytes do not match the digest in the reference', 'Read the source again and check the transfer');
  }
  return bytes;
}

export async function readMindmapFromHub(input: { hub: string; bearer: string; subject: string; rule?: CaseRule; depths?: number[]; autoidPattern?: string; autoid?: string }, fetchFn: typeof fetch = fetch) {
  const origin = parseHubOrigin(input.hub), uploaded = input.subject.startsWith('src:');
  if (uploaded && !/^src:[0-9a-f]{64}$/.test(input.subject)) throw new MindmapCallError('invalid_parameters', `--subject received ${input.subject.slice(0, 90)}; an uploaded mind map needs the full source reference`, 'Use src: followed by the 64 lowercase hexadecimal digits of the digest');
  const params = uploaded
    ? { name: 'get_nodes', arguments: { reference: input.subject } }
    : { name: 'start_run', arguments: { pack: 'source-read', inputs: { mindmap: { external: input.subject } } } };
  let reply: Response, body: string;
  try { reply = await fetchFn(`${origin}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${input.bearer}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }), signal: AbortSignal.timeout(TIMEOUT_MS) }); body = await reply.text(); }
  catch (error) { throw new MindmapCallError('temporarily_unavailable', `Failed to connect to Hub (${error instanceof Error ? error.message.slice(0, 120) : 'unknown error'})`, 'Check --hub and network reachability and retry'); }
  if (!reply.ok) throw new MindmapCallError(hubHttpCategory(reply.status), `Hub returned HTTP ${reply.status}: ${body.trim().slice(0, 200)}`, 'Check the token and request parameters and retry');
  let rpc: unknown; try { rpc = JSON.parse(body); } catch { throw new MindmapCallError('temporarily_unavailable', 'Hub response is not valid JSON', 'Check the --hub service status and retry'); }
  const res = isRecord(rpc) && isRecord(rpc.result) ? rpc.result : null, text = (Array.isArray(res?.content) ? res.content : []).flatMap((p) => (isRecord(p) && typeof p.text === 'string' ? [p.text] : [])).join('\n');
  const env = isRecord(res?.structuredContent) ? res.structuredContent : uploaded ? null : envelopeOf(text);
  if (res?.isError === true || env?.call_result === 'error') {
    const err = Array.isArray(env?.errors) ? env.errors.find(isRecord) : undefined;
    throw new MindmapCallError(err?.code === 'SOURCE_NOT_PERMITTED' ? 'permission_denied' : err?.code === 'SOURCE_ABSENT' ? 'not_found' : err?.code === 'INVALID_ARGUMENT' ? 'invalid_parameters' : 'temporarily_unavailable', String(err?.message ?? text.split('\n')[0] ?? 'Failed to read mindmap'), String(err?.fix ?? 'Check the document ID, resource status, and read permissions and retry'));
  }
  if (uploaded) {
    const bytes = uploadedMindmapBytes(input.subject, env?.call_result === 'ok' ? env.content : null);
    return readMindmapBytes(bytes, { format: 'kityminder', rule: input.rule, depths: input.depths, autoidPattern: input.autoidPattern, autoid: input.autoid });
  }
  const run = isRecord(env?.run) ? env.run : null, runId = typeof run?.run === 'string' ? run.run : null, sources = Array.isArray(run?.sources) ? run.sources.filter(isRecord) : [];
  const bound = sources.find((s) => s.slot === 'mindmap' && typeof s.reference === 'string') ?? sources.find((s) => typeof s.reference === 'string' && s.reference.startsWith('src:'));
  const m = typeof bound?.reference === 'string' ? /^src:([0-9a-f]{64})(?:\/|$)/.exec(bound.reference) : null;
  if (!runId || !m) throw new MindmapCallError('temporarily_unavailable', 'source-read run did not return a valid source reference', 'Check the agile:mindmap source-read receipt and retry');
  let rawRes: Response, rawBytes: Uint8Array;
  try { rawRes = await fetchFn(`${origin}/run-export/${runId}/sources/${m[1]}`, { headers: { authorization: `Bearer ${input.bearer}` }, signal: AbortSignal.timeout(TIMEOUT_MS) }); rawBytes = new Uint8Array(await rawRes.arrayBuffer()); }
  catch (error) { throw new MindmapCallError('temporarily_unavailable', `Failed to download source bytes (${error instanceof Error ? error.message.slice(0, 120) : 'unknown error'})`, 'Check network and Hub status and retry'); }
  if (!rawRes.ok) throw new MindmapCallError(hubHttpCategory(rawRes.status), `Source download returned HTTP ${rawRes.status}`, 'Check read permissions or run ID and retry');
  if (sha256(rawBytes) !== m[1]) throw new MindmapCallError('temporarily_unavailable', 'Downloaded source bytes do not match the reference digest', 'Re-read the source and verify transfer integrity');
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
    const rule: CaseRule = options.rule === undefined ? 'marked' : options.rule === 'marked' || options.rule === 'tagged' ? options.rule : (() => { throw new MindmapCallError('invalid_parameters', `--rule must be marked or tagged (received ${options.rule})`, 'Fix --rule and retry'); })();
    const depths = options.depths?.split(',').map((s) => { const n = Number(s.trim()); if (!Number.isInteger(n) || n < 0) throw new MindmapCallError('invalid_parameters', `--depths must be a comma-separated list of non-negative integers (received ${options.depths})`, 'Pass comma-separated non-negative integers for --depths'); return n; });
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
      if (!token || /^%[A-Z][A-Z0-9_]*%$/.test(token)) throw new MindmapCallError('permission_denied', 'First line of stdin does not contain a valid Hub token', "Pass %HUB_TOKEN% via <<'EOF' on stdin and retry");
      return readMindmapFromHub({ hub: options.hub!, bearer: token, subject: options.subject ?? `agile:mindmap:${options.id!}`, ...common }, fetchFn);
    })();
    const { normalized_bytes, ...report } = result;
    if (options['normalize-out']) await writeFile(options['normalize-out'], normalized_bytes, { flag: 'wx', mode: 0o600 });
    if (options.out) {
      await writeFile(options.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      process.stdout.write(JSON.stringify({ schema: 'mindmap-read-summary@1', document_id: report.document_id, source_sha256: report.source_sha256, before_sha256: report.normalization.before_sha256, after_sha256: report.normalization.after_sha256, transformations: report.normalization.transformations, note: 'Client-side normalization only; test case content is unchanged', counts: { cases: report.cases.length, modules: report.modules.length, problems: report.problems.length }, out: options.out }) + '\n');
    } else process.stdout.write(JSON.stringify(report) + '\n');
    return 0;
  } catch (error) { process.stderr.write(formatErr(error) + '\n'); return 1; }
}
if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
