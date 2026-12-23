import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  BACKOFF_STEPS_MS, DEFAULT_TIMING, HubCallError, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TIMEOUT_MS, MAX_BYTES,
  READ_RETRY_BUDGET_MS, READ_TIMEOUT_MS, RETRY_BODY_MARKER, RetryExhaustedError as HubRetryExhaustedError,
  SUBMIT_RETRY_BUDGET_MS, SUBMIT_TIMEOUT_MS, TransientHubReplyError,
  downloadRunRetrying as hubDownloadRunRetrying, extractErrorCode, fetchBytesOnce as hubFetchBytesOnce,
  fetchBytesRetrying as hubFetchBytesRetrying, getOnce as hubGetOnce, getRetrying as hubGetRetrying,
  isConnectionRefused, parseRetryAfterMs, parseSubmittedJson as hubParseSubmittedJson,
  readSubmittedFileBytes as hubReadSubmittedFileBytes, readSubmittedItemFiles as hubReadSubmittedItemFiles,
  readTokenFromStdin as hubReadTokenFromStdin, requireBearerToken as hubRequireBearerToken,
  submitResultRetrying as hubSubmitResultRetrying,
  type FetchLike, type RetryControl, type RetryHooks, type RetryTiming, type SubmittedItemFilesOptions,
} from './generated/skills/run-tools/hub-client/index.ts';
import { knowledgeFiles } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { CallFailure } from './text.ts';
import { cacheUserId, localKnowledgeCache, localSourceCache } from './source-cache.ts';
import { assertEmptySourceOutput, sourceMaterialNames } from './source-materials.ts';
export { sourceFileName } from './source-materials.ts';
export {
  BACKOFF_STEPS_MS, DEFAULT_TIMING, KNOWLEDGE_MAX_BYTES, KNOWLEDGE_TIMEOUT_MS, MAX_BYTES,
  READ_RETRY_BUDGET_MS, READ_TIMEOUT_MS, RETRY_BODY_MARKER, SUBMIT_RETRY_BUDGET_MS, SUBMIT_TIMEOUT_MS,
  TransientHubReplyError, extractErrorCode, isConnectionRefused, parseRetryAfterMs,
  type FetchLike, type RetryControl, type RetryTiming, type SubmittedItemFilesOptions,
};

export class RetryExhaustedError extends CallFailure {
  readonly status?: number; readonly code?: string; readonly waitedMs: number; readonly attempts: number;
  constructor(e: HubRetryExhaustedError | CallFailure, detail?: { status?: number; code?: string; waitedMs: number; attempts: number }) {
    super(e.category, e.fact, e.next_action, { for_model: e.for_model });
    this.message = e.message; this.name = 'RetryExhaustedError';
    const d = detail ?? (e instanceof HubRetryExhaustedError ? e : { waitedMs: 0, attempts: 0 });
    this.status = d.status; this.code = d.code; this.waitedMs = d.waitedMs; this.attempts = d.attempts;
    if (detail) Object.defineProperty(this, 'cause', { value: e });
    else if (e.cause !== undefined) Object.defineProperty(this, 'cause', { value: e.cause });
  }
}
const rethrowCall = <T>(fn: () => T): T => {
  try { return fn(); }
  catch (e) { if (e instanceof HubRetryExhaustedError) throw new RetryExhaustedError(e); if (e instanceof HubCallError) throw new CallFailure(e.category, e.fact, e.next_action, { path: e.path, legal_form: e.legal_form, for_model: e.for_model }); throw e; }
};
const rethrowAsync = async <T>(fn: () => Promise<T>): Promise<T> => {
  try { return await fn(); }
  catch (e) {
    if (e instanceof HubRetryExhaustedError) throw new RetryExhaustedError(e);
    if (e instanceof HubCallError) { const c = new CallFailure(e.category, e.fact, e.next_action, { path: e.path, legal_form: e.legal_form, for_model: e.for_model }); if (e.cause !== undefined) c.cause = e.cause; throw c; }
    throw e;
  }
};
const HOOKS: RetryHooks = { localSourceCache, localKnowledgeCache, sourceMaterialNames, knowledgeFiles, assertEmptyOutput: assertEmptySourceOutput };
const withHooks = (control?: RetryControl): RetryControl => ({ ...control, hooks: control?.hooks ?? HOOKS });

export const downloadRetryControl = (_out: string, control?: RetryControl): RetryControl => ({
  ...withHooks(control), sourceCacheDirectory: control?.sourceCacheDirectory ?? join(tmpdir(), `circle-hub-source-cache-${cacheUserId()}`),
});
export const fetchBytesOnce = (url: string, bearer: string, limit: number, opts?: Parameters<typeof hubFetchBytesOnce>[3]) => rethrowAsync(() => hubFetchBytesOnce(url, bearer, limit, opts));
export const getOnce = (url: string, bearer: string, opts?: Parameters<typeof hubGetOnce>[2]) => rethrowAsync(() => hubGetOnce(url, bearer, opts));
export const fetchBytesRetrying = (url: string, bearer: string, limit: number, control?: Parameters<typeof hubFetchBytesRetrying>[3]) => rethrowAsync(() => hubFetchBytesRetrying(url, bearer, limit, withHooks(control)));
export const getRetrying = (url: string, bearer: string, control?: RetryControl) => rethrowAsync(() => hubGetRetrying(url, bearer, withHooks(control)));
export const downloadRunRetrying = (origin: string, bearer: string, run: string, out: string, control?: RetryControl) => rethrowAsync(() => hubDownloadRunRetrying(origin, bearer, run, out, downloadRetryControl(out, control)));
// A minimal return (RFC 7240): the Hub answers the status of each item in the place of the whole result, which is megabytes for
// a run of many items. A Hub that does not know the preference sends the result as before; what reads the answer takes either.
const preferringMinimal = (control?: RetryControl): RetryControl => {
  const send = control?.fetch ?? fetch;
  return { ...control, fetch: ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => send(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), prefer: 'return=minimal' } })) as typeof fetch };
};
export const submitResultRetrying = (origin: string, bearer: string, submission: unknown, control?: RetryControl) => rethrowAsync(() => hubSubmitResultRetrying(origin, bearer, submission, preferringMinimal(control)));
export async function readTokenFromStdin(): Promise<string> { return hubReadTokenFromStdin(); }
export const requireBearerToken = (readToken: () => Promise<string> = readTokenFromStdin) => rethrowAsync(() => hubRequireBearerToken(readToken));
export const readSubmittedFileBytes = (filePath: string, flag: string) => rethrowAsync(() => hubReadSubmittedFileBytes(filePath, flag));
export const parseSubmittedJson = (flag: string, fileName: string, bytes: Uint8Array, repairHint: string) => rethrowCall(() => hubParseSubmittedJson(flag, fileName, bytes, repairHint));
export const readSubmittedItemFiles = (directory: string, options: SubmittedItemFilesOptions) => rethrowAsync(() => hubReadSubmittedItemFiles(directory, options));
