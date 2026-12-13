// Decision 104: a client generates its artifacts from its own run without an administrator export, independently authorized on
// submission as stored (runner and administrators only); GET /run-export/<run>/sources/<sha256> answers the original bytes of one
import { performance } from 'node:perf_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PackId, RunId } from '../../contracts/src/common.ts';
import { RUN_HISTORY_MAX_RUNS } from '../../contracts/src/run.ts';
import { canonicalBytes, sha256Hex, type CallLogInput, type Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { ACCEPT_MODEL_TOKEN, authenticateAccessOnly, CONSOLE_SESSION_REFUSED } from './access-auth.ts';
import { finishConditionalResponse, ifNoneMatchHit } from './http.ts';
import { digestHeader } from './local-tools.ts';
import { newTraceId } from './trace.ts';

const PREFIX = '/run-export/';
const ABSENT = Buffer.from('没有这个运行或原件，或它不是你的运行\n');
const UNAUTHENTICATED = Buffer.from('需要有效的 Bearer 令牌\n');
const CONSOLE_REFUSED = Buffer.from(CONSOLE_SESSION_REFUSED + '\n');

/** A single byte range of the authorized representation. If the result changed, never splice its bytes into an earlier one. */
export function exportRange(bytes: Buffer, range: string, ifMatch?: string): { status: number; bytes: Buffer; headers: Record<string, string> } {
  const digest = sha256Hex(bytes), etag = `"${digest}"`;
  if (ifMatch !== undefined && ifMatch !== '*' && !ifMatch.split(',').some(tag => tag.trim() === etag)) {
    return { status: 412, bytes: Buffer.alloc(0), headers: {} };
  }
  const span = /^bytes=(\d+)-(\d*)$/.exec(range);
  const start = Number(span?.[1]), end = span?.[2] ? Number(span[2]) : bytes.length - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || start >= bytes.length) {
    return { status: 416, bytes: Buffer.alloc(0), headers: { 'content-range': `bytes */${bytes.length}` } };
  }
  const part = bytes.subarray(start, Math.min(end, bytes.length - 1) + 1);
  return { status: 206, bytes: part, headers: {
    etag, 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${start + part.length - 1}/${bytes.length}`,
    'content-digest': digestHeader(part), 'repr-digest': `sha-256=:${Buffer.from(digest, 'hex').toString('base64')}:`,
  } };
}
export function runExportTarget(target: string | undefined): boolean { return /^(?:http:\/\/[^/]+)?\/run-export(?:[\/\\%]|$)/i.test(target ?? ''); }

const PRODUCED_RUNS = 64;
const producedBy = new WeakMap<object, Map<string, Set<string>>>();
async function jobOutput(deps: ServerDeps, principal: Principal, run: string, sha: string) {
  let runs = producedBy.get(deps.runs);
  if (!runs) producedBy.set(deps.runs, runs = new Map());
  if (!runs.get(run)?.has(sha)) {
    const listed = await deps.runs.exportJobs?.(principal, run) ?? null;
    if (!listed) return null;
    const digests = new Set<string>();
    for (const job of listed.jobs) for (const reference of [job.result, job.device_return, ...(job.rows ?? []).flatMap((row) => [row.evidence?.log, ...Object.values(row.evidence?.sessions ?? {})])]) {
      const found = typeof reference === 'string' ? /^src:([0-9a-f]{64})$/.exec(reference) : null;
      if (found) digests.add(found[1]);
    }
    runs.delete(run); runs.set(run, digests);
    for (const key of runs.keys()) { if (runs.size <= PRODUCED_RUNS) break; runs.delete(key); }
  }
  return runs.get(run)?.has(sha) ? deps.records.artifacts.source(principal, sha) : null;
}

const KNOWLEDGE_KEPT = 2;
const knowledgeKept = new WeakMap<object, Map<string, { body: Buffer; nodes: number; entries: number }>>();
async function lockedKnowledge(deps: ServerDeps, principal: Principal, run: { run: string; root?: string | null; target_basis?: ReadonlyArray<{ statement: { data?: Record<string, unknown> | null } }> }): Promise<Buffer | null> {
  const root = run.root;
  if (typeof root !== 'string' || !deps.knowledge?.subtree) return null;
  const ids = (run.target_basis ?? []).flatMap((claim) => { const data = claim.statement.data; return data && data.root === root && typeof data.composition === 'string' ? [data.composition] : []; });
  const composition = new Set(ids).size === 1 ? ids[0] : null;
  let kept = knowledgeKept.get(deps.knowledge);
  if (!kept) knowledgeKept.set(deps.knowledge, kept = new Map());
  const key = `${root}\u0000${composition ?? ''}`;
  let found = kept.get(key);
  const mayRead = deps.knowledge.treeReader().hasRoot;
  if (found && mayRead) { if (!(await mayRead(root, { user: principal.id, role: principal.role }))) return null; }
  else {
    const nodes = await deps.knowledge.subtree({ root, composition }, principal);
    if (nodes === null) return null;
    const lines: string[] = []; let entries = 0;
    for (const node of nodes) { entries += node.entries.length; lines.push(JSON.stringify(node)); }
    found = { body: Buffer.from(lines.length ? lines.join('\n') + '\n' : ''), nodes: nodes.length, entries };
    kept.delete(key); kept.set(key, found);
    for (const oldest of kept.keys()) { if (kept.size <= KNOWLEDGE_KEPT) break; kept.delete(oldest); }
  }
  return Buffer.concat([Buffer.from(JSON.stringify({ schema: 'run-knowledge@1', run: run.run, root, composition, nodes: found.nodes, entries: found.entries }) + '\n'), found.body]);
}

export async function handleRunExport(request: IncomingMessage, response: ServerResponse, deps: ServerDeps, log: (line: string) => void): Promise<void> {
  const started = performance.now(); const raw = (request.url ?? '').replace(/^http:\/\/[^/]+/i, '');
  const queried = /^([^?#]*\/(?:history|inputs))\?(.*)$/.exec(raw);
  const timedJobs = /^([^?#]+\/jobs)\?version=2$/.exec(raw);
  const path = queried ? queried[1] : timedJobs ? timedJobs[1] : raw;
  const limit = queried ? (/^limit=([1-8])$/.exec(queried[2])?.[1] ?? null) : undefined;
  const parts = path.startsWith(PREFIX) ? path.slice(PREFIX.length).split('/') : [];
  const run = parts[0] ?? ''; const sha = parts.length === 3 && parts[1] === 'sources' ? parts[2] : null;
  const runOnly = parts.length === 2 && parts[1] === 'run';
  const jobsOnly = parts.length === 2 && parts[1] === 'jobs';
  const successorsOnly = parts.length === 2 && parts[1] === 'successors';
  const knowledgeOnly = parts.length === 2 && parts[1] === 'knowledge';
  const lateOnly = parts.length === 2 && parts[1] === 'late';
  const historyOnly = parts.length === 2 && parts[1] === 'history';
  const inputsOnly = parts.length === 2 && parts[1] === 'inputs';
  const workflow = inputsOnly && queried ? /^workflow=([^&]+)$/.exec(queried[2])?.[1] ?? '' : undefined;
  let principal: Principal | null = null; let status = 500; let bytes: Buffer = Buffer.from('Hub 内部错误\n'); let note = '内部错误';
  const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8' };
  request.resume();
  try {
    // The local tools of a run read it back from here with the token a start_run answer hands the model (R01 R[16]).
    const access = await authenticateAccessOnly(deps.records.principals, typeof request.headers.authorization === 'string' ? request.headers.authorization : null, ACCEPT_MODEL_TOKEN);
    if (!access.ok) {
      if (access.reason === 'console_session') { status = 403; bytes = CONSOLE_REFUSED; note = '控制台会话令牌'; }
      else { status = 401; bytes = UNAUTHENTICATED; note = '令牌不可用'; headers['www-authenticate'] = 'Bearer realm="circle-hub"'; }
    } else if ((principal = access.principal) && request.method !== 'GET' && request.method !== 'HEAD') { status = 405; bytes = Buffer.from('只接受 GET 和 HEAD\n'); note = '方法不可用'; headers.allow = 'GET, HEAD'; }
    else if (/[?%#\\]/.test(path) || !RunId.safeParse(run).success || !(parts.length === 1 || runOnly || jobsOnly || successorsOnly || knowledgeOnly || lateOnly || historyOnly || inputsOnly || sha !== null && /^[0-9a-f]{64}$/.test(sha))) { status = 404; bytes = ABSENT; note = '路径形状不对'; }
    else if (historyOnly && limit === null) { status = 400; bytes = Buffer.from(`这个地址只接受查询参数 limit，取 1 到 ${RUN_HISTORY_MAX_RUNS} 的整数\n`); note = '查询参数不对'; }
    else if (historyOnly) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const answer = await deps.runs.exportHistory?.(principal, run, limit === undefined ? {} : { limit: Number(limit) }) ?? null;
      if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(answer)); note = `同一判定对象此前的上机验证 ${answer.runs.length} 个运行`; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (inputsOnly) {
      // Decision 232: what the run sealed beside what a run opened now would seal, for a client that is about to go on with it.
      status = 404; bytes = ABSENT; note = '运行不可见';
      const identity = workflow === undefined ? undefined : PackId.safeParse(workflow).success
        ? await deps.dispatch?.bookingIdentity?.(principal, run, workflow) ?? null : null;
      const answer = identity === null ? null : await deps.runs.exportInputs?.(principal, run) ?? null;
      if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(identity ? { ...answer, document_identity: identity } : answer)); note = '运行的输入现在是否相同'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (lateOnly) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const answer = await deps.runs.exportLate?.(principal, run) ?? null;
      if (answer !== null && !answer.ok) { bytes = Buffer.from('运行没有开运行后再绑定的输入（工作流没有声明，或开运行时给的是已受理结果的 rec: 引用，已冻结）；运行和已受理结果用 /run-export/<运行> 导出\n'); note = '运行没有开运行后再绑定的输入'; }
      else if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(answer.body)); note = '开运行后再绑定的输入'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const exported = await deps.runs.exportRun?.(principal, run) ?? null;
      if (exported && jobsOnly) {
        const listed = await deps.runs.exportJobs?.(principal, run, timedJobs ? { version: 2 } : undefined) ?? null;
        if (listed) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: timedJobs ? 'run-jobs@2' : 'run-jobs@1', run, jobs: listed.jobs })); note = '运行的作业'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
        else note = '作业不可读';
      } else if (exported && successorsOnly) {
        const listed = await deps.runs.exportSuccessors?.(principal, run) ?? null;
        if (listed) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: 'run-successors@1', run, successors: listed.successors })); note = '运行的后继'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
        else note = '后继不可读';
      } else if (exported && knowledgeOnly) {
        const batch = await lockedKnowledge(deps, principal, exported.run);
        if (batch) { status = 200; bytes = batch; note = '运行锁定的知识根'; headers['content-type'] = 'application/x-ndjson; charset=utf-8'; headers['content-digest'] = digestHeader(bytes); headers.etag = `"${sha256Hex(bytes)}"`; }
        else note = '运行没有锁定知识根，或读者读不到它';
      } else if (exported && sha === null) {
        if (runOnly) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: 'run-export@1', run_reference: exported.run_reference, run: exported.run })); note = '运行'; headers['content-type'] = 'application/json'; }
        else if (!exported.result || exported.submission === null) { status = 409; bytes = Buffer.from('这个运行还没有已受理的提交；按回执改正并重交，被受理后再导出\n'); note = '没有已受理结果'; }
        else {
          status = 200;
          bytes = Buffer.from(canonicalBytes({ schema: 'run-export@1', run_reference: exported.run_reference, accepted_result_reference: exported.accepted_result_reference, run: exported.run, result: exported.result, submission: exported.submission }));
          note = '运行与已受理结果'; headers['content-type'] = 'application/json';
          if (request.method === 'GET' && request.headers.range !== undefined) {
            const page = exportRange(bytes, request.headers.range, request.headers['if-match']);
            status = page.status;
            bytes = page.bytes;
            Object.assign(headers, page.headers);
          } else headers['content-digest'] = digestHeader(bytes);
        }
      } else if (exported && sha !== null) {
        const source = await deps.records.artifacts.sourceForRun(principal, sha, run) ?? await jobOutput(deps, principal, run, sha);
        if (!source) note = '原件没有绑定在这个运行上，也不是它的作业产出';
        else if (!source.bytes) { status = 403; bytes = Buffer.from('这份原件在你的读取层级不给字节\n'); note = '读取层级不给字节'; }
        else if (sha256Hex(source.bytes) !== sha) throw new Error('integrity');
        else { status = 200; bytes = Buffer.from(source.bytes); note = '原字节已核对'; headers['content-type'] = 'application/octet-stream'; headers['content-digest'] = digestHeader(bytes); headers.etag = `"${sha}"`; }
      }
    }
  } catch { status = 500; bytes = Buffer.from('Hub 内部错误\n'); note = '存储被改动过或读取失败'; log('运行导出：存储被改动过或读取失败'); }
  const notModified = status === 200 && headers.etag !== undefined && ifNoneMatchHit(request.headers['if-none-match'], headers.etag);
  const input: CallLogInput = { ...(deps.now ? { at: deps.now() } : {}), traceId: newTraceId(), userId: principal?.id ?? null, sessionId: null, tool: 'run-export', runId: RunId.safeParse(run).success ? run : null, arguments: { run: { sha256: sha256Hex(run), length: Buffer.byteLength(run) }, ...(sha ? { source: { sha256: sha } } : {}) }, callResult: status === 200 || status === 206 ? 'ok' : 'error', acceptance: null, errorCode: null, durationMs: Math.max(0, performance.now() - started), adminNote: note };
  try { await deps.records.callLog.append(input); } catch { log('运行导出：调用日志写入失败'); }
  finishConditionalResponse(request, response, status, bytes, headers, notModified);
}
