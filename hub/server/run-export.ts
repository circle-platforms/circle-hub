// Decision 104: a client generates its artifacts from its own run without an administrator export, independently authorized on
// submission as stored (runner and administrators only); GET /run-export/<run>/sources/<sha256> answers the original bytes of one
import { performance } from 'node:perf_hooks';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { PackId, RunId } from '../../contracts/src/common.ts';
import { RUN_HISTORY_MAX_RUNS } from '../../contracts/src/run.ts';
import { canonicalBytes, sha256Hex, type CallLogInput, type Principal } from '../records/api.ts';
import type { ServerDeps } from './api.ts';
import { ACCEPT_MODEL_TOKEN, authenticateAccessOnly, CONSOLE_TOKEN_REFUSED } from './access-auth.ts';
import { withEnglish } from './for-model.ts';
import { finishConditionalResponse, ifNoneMatchHit } from './http.ts';
import { digestHeader } from './local-tools.ts';
import { newTraceId } from './trace.ts';

const PREFIX = '/run-export/';
const FAILED = Buffer.from('The Hub failed. The reason is in its call log.\n');
const ABSENT = Buffer.from('Not found: there is no such run or original, or the run is not yours.\n');
const UNAUTHENTICATED = Buffer.from('A valid Bearer token is needed.\n');
const CONSOLE_REFUSED = Buffer.from(CONSOLE_TOKEN_REFUSED + '\n');

/**
 * One byte range of the complete export (RFC 9110; a single `bytes=<first>-<last>`, the end may be left out or lie past the end of the export),
 * for a client that reads the export in pieces and checks each one. The ETag is the SHA-256 of the whole export. A client sends the ETag of its
 * first piece as If-Match with every later one: 412 catches an export that changed between two pieces (a result was accepted meanwhile), so that
 * bytes of two exports are never joined. 416 catches a range that is not written as one `bytes=<first>-<last>` or does not start inside this export,
 * and tells its length. The condition is judged before the range, so a client holding an old ETag learns that the export changed. `note` is
 * the line of the administrator's call log.
 */
export function exportRange(bytes: Buffer, range: string, ifMatch?: string): { status: number; bytes: Buffer; headers: Record<string, string>; note: string } {
  const digest = sha256Hex(bytes), etag = `"${digest}"`;
  if (ifMatch !== undefined && ifMatch !== '*' && !ifMatch.split(',').some((tag) => tag.trim() === etag)) {
    return { status: 412, bytes: Buffer.from(`The export has changed: If-Match is “${ifMatch}”, and its ETag is ${etag} now.\n`), headers: { 'content-type': 'text/plain; charset=utf-8' }, note: '分段读取：If-Match 不是这份导出现在的 ETag' };
  }
  const span = /^bytes=(\d+)-(\d*)$/.exec(range);
  const first = span === null ? NaN : Number(span[1]);
  const last = span === null || span[2] === '' ? bytes.length - 1 : Math.min(Number(span[2]), bytes.length - 1);
  // first is NaN when the range is not written as one bytes=<first>-<last>; the comparison also refuses a first past the end and a last before the first.
  if (!(first <= last)) {
    return {
      status: 416,
      bytes: Buffer.from(`Invalid parameters: Range is “${range}”, and the export has ${bytes.length} bytes. Allowed: one range bytes=<first>-<last>. <last> may be left out, <first> has to be below ${bytes.length}, and <last> not below <first>.\n`),
      headers: { 'content-type': 'text/plain; charset=utf-8', 'content-range': `bytes */${bytes.length}` },
      note: '分段读取：Range 不是这份导出里的一个范围',
    };
  }
  const part = bytes.subarray(first, last + 1);
  return { status: 206, bytes: part, headers: {
    'content-type': 'application/json', etag, 'accept-ranges': 'bytes', 'content-range': `bytes ${first}-${last}/${bytes.length}`,
    'content-digest': digestHeader(part), 'repr-digest': `sha-256=:${Buffer.from(digest, 'hex').toString('base64')}:`,
  }, note: '运行与已受理结果的一段' };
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
  const componentsOnly = parts.length === 2 && parts[1] === 'components';
  const workflow = inputsOnly && queried ? /^workflow=([^&]+)$/.exec(queried[2])?.[1] ?? '' : undefined;
  let principal: Principal | null = null; let status = 500; let bytes: Buffer = FAILED; let note = '内部错误';
  const headers: Record<string, string> = { 'content-type': 'text/plain; charset=utf-8' };
  request.resume();
  try {
    // The local tools of a run read it back from here with the token a start_run answer hands the model (R01 R[16]).
    const access = await authenticateAccessOnly(deps.records.principals, typeof request.headers.authorization === 'string' ? request.headers.authorization : null, ACCEPT_MODEL_TOKEN);
    if (!access.ok) {
      if (access.reason === 'console_session') { status = 403; bytes = CONSOLE_REFUSED; note = '控制台会话令牌'; }
      else { status = 401; bytes = UNAUTHENTICATED; note = '令牌不可用'; headers['www-authenticate'] = 'Bearer realm="circle-hub"'; }
    } else if ((principal = access.principal) && request.method !== 'GET' && request.method !== 'HEAD') { status = 405; bytes = Buffer.from('Only GET and HEAD are served.\n'); note = '方法不可用'; headers.allow = 'GET, HEAD'; }
    else if (/[?%#\\]/.test(path) || !RunId.safeParse(run).success || !(parts.length === 1 || runOnly || jobsOnly || successorsOnly || knowledgeOnly || lateOnly || historyOnly || inputsOnly || componentsOnly || sha !== null && /^[0-9a-f]{64}$/.test(sha))) { status = 404; bytes = ABSENT; note = '路径形状不对'; }
    else if (historyOnly && limit === null) { status = 400; bytes = Buffer.from(`Invalid parameters: this address takes limit only, an integer from 1 to ${RUN_HISTORY_MAX_RUNS}.\n`); note = '查询参数不对'; }
    else if (historyOnly) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const answer = await deps.runs.exportHistory?.(principal, run, limit === undefined ? {} : { limit: Number(limit) }) ?? null;
      if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(answer)); note = `同一判定对象此前的测试执行 ${answer.runs.length} 个运行`; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (inputsOnly) {
      // Decision 232: what the run sealed beside what a run opened now would seal, for a client that is about to go on with it.
      status = 404; bytes = ABSENT; note = '运行不可见';
      const identity = workflow === undefined ? undefined : PackId.safeParse(workflow).success
        ? await deps.dispatch?.bookingIdentity?.(principal, run, workflow) ?? null : null;
      const answer = identity === null ? null : await deps.runs.exportInputs?.(principal, run) ?? null;
      if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(identity ? { ...answer, document_identity: identity } : answer)); note = '运行的输入现在是否相同'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (componentsOnly) {
      // What on the environment of a booking is not what the administrators put in use, for a client that is about to begin on it.
      status = 404; bytes = ABSENT; note = '预订不可见，或这套环境没有能更新的组件';
      const answer = await deps.dispatch?.bookingComponents?.(principal, run) ?? null;
      if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(withEnglish(answer))); note = answer.differs === null ? '没有读到测试环境的组件' : `测试环境的组件和在用的有 ${answer.differs.length} 处不同`; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (lateOnly) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const answer = await deps.runs.exportLate?.(principal, run) ?? null;
      if (answer !== null && !answer.ok) { bytes = Buffer.from('The run has no input that is bound after its start: its workflow declares none, or a rec: reference of an accepted result was given at the start and is frozen. /run-export/<run> gives the run and its accepted result.\n'); note = '运行没有开运行后再绑定的输入'; }
      else if (answer !== null) { status = 200; bytes = Buffer.from(canonicalBytes(answer.body)); note = '开运行后再绑定的输入'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (jobsOnly && deps.runs.exportJobs) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const listed = await deps.runs.exportJobs(principal, run, timedJobs ? { version: 2 } : undefined);
      if (listed) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: timedJobs ? 'run-jobs@2' : 'run-jobs@1', run, jobs: withEnglish(listed.jobs) })); note = '运行的作业'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else if (successorsOnly && deps.runs.exportSuccessors) {
      status = 404; bytes = ABSENT; note = '运行不可见';
      const listed = await deps.runs.exportSuccessors(principal, run);
      if (listed) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: 'run-successors@1', run, successors: listed.successors })); note = '运行的后继'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
    }
    else {
      status = 404; bytes = ABSENT; note = '运行不可见';
      // Only the whole export hands the accepted result and its submission out; the run, its jobs, its successors, its knowledge and one of its sources need the run alone.
      const exported = await deps.runs.exportRun?.(principal, run, { result: parts.length === 1 }) ?? null;
      if (exported && jobsOnly) {
        const listed = await deps.runs.exportJobs?.(principal, run) ?? null;
        if (listed) { status = 200; bytes = Buffer.from(canonicalBytes({ schema: 'run-jobs@1', run, jobs: withEnglish(listed.jobs) })); note = '运行的作业'; headers['content-type'] = 'application/json'; headers['content-digest'] = digestHeader(bytes); }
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
        else if (!exported.result || exported.submission === null) { status = 409; bytes = Buffer.from('The run has no accepted submission yet. Correct the submission as its answer says, submit it again, and export it when it is accepted.\n'); note = '没有已受理结果'; }
        else {
          status = 200;
          bytes = Buffer.from(canonicalBytes({ schema: 'run-export@1', run_reference: exported.run_reference, accepted_result_reference: exported.accepted_result_reference, run: exported.run, result: exported.result, submission: exported.submission }));
          note = '运行与已受理结果'; headers['content-type'] = 'application/json';
          if (request.method === 'GET' && request.headers.range !== undefined) {
            const piece = exportRange(bytes, request.headers.range, request.headers['if-match']);
            status = piece.status; bytes = piece.bytes; note = piece.note;
            Object.assign(headers, piece.headers);
          } else headers['content-digest'] = digestHeader(bytes);
        }
      } else if (exported && sha !== null) {
        const source = await deps.records.artifacts.sourceForRun(principal, sha, run) ?? await jobOutput(deps, principal, run, sha);
        if (!source) note = '原件没有绑定在这个运行上，也不是它的作业产出';
        else if (!source.bytes) { status = 403; bytes = Buffer.from('The bytes of this original are not given at your read tier.\n'); note = '读取层级不给字节'; }
        else if (sha256Hex(source.bytes) !== sha) throw new Error('integrity');
        else { status = 200; bytes = Buffer.from(source.bytes); note = '原字节已验证'; headers['content-type'] = 'application/octet-stream'; headers['content-digest'] = digestHeader(bytes); headers.etag = `"${sha}"`; }
      }
    }
  } catch { status = 500; bytes = FAILED; note = '存储被改动过或读取失败'; log('运行导出：存储被改动过或读取失败'); }
  const notModified = status === 200 && headers.etag !== undefined && ifNoneMatchHit(request.headers['if-none-match'], headers.etag);
  const input: CallLogInput = { ...(deps.now ? { at: deps.now() } : {}), traceId: newTraceId(), userId: principal?.id ?? null, sessionId: null, tool: 'run-export', runId: RunId.safeParse(run).success ? run : null, arguments: { run: { sha256: sha256Hex(run), length: Buffer.byteLength(run) }, ...(sha ? { source: { sha256: sha } } : {}) }, callResult: status === 200 || status === 206 ? 'ok' : 'error', acceptance: null, errorCode: null, durationMs: Math.max(0, performance.now() - started), adminNote: note };
  try { await deps.records.callLog.append(input); } catch { log('运行导出：调用日志写入失败'); }
  finishConditionalResponse(request, response, status, bytes, headers, notModified);
}
