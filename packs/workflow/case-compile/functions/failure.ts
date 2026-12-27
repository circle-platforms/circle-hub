// What kind of failure ended a tool of the compile, in a field. The workflow tells people what happened, and what they can do, from a table of its own (workflows/compile-flow.js, TOLD) by this kind. The line that the tool prints in
// front of it is for the model that started the workflow and for whoever maintains the compile: no program reads its words, and people are not shown it.
import { HubReplyError } from './generated/skills/run-tools/hub-client/index.ts';
import { SYSEXITS, callFailureExitCode } from './sysexits.ts';
import { CallFailure, englishCallError, isRecord } from './text.ts';

/** `fault` is what none of the others is: something that went wrong in the compile itself. */
export const FAILURE_KINDS = ['hub_silent', 'hub_failed', 'hub_denied', 'hub_refused', 'key_missing', 'booking_none', 'booking_over', 'booking_other', 'booking_no_device', 'workflow_missing', 'workflow_old', 'skill_other', 'builds_differ', 'build_unread', 'build_other', 'install_unproven',
  'executor_unset', 'executor_differs', 'mind_map_unreadable', 'mind_map_refused', 'mind_maps_unread', 'source_unread', 'specification_unreadable', 'product_none', 'arguments', 'record_unreadable', 'pack_changed', 'workbook_full', 'step_differs', 'folder_changed', 'run_lacks', 'task_not_made', 'taken_over', 'fault'] as const;
export type FailureKind = (typeof FAILURE_KINDS)[number];
/** With the kind go the facts that people are told: the key that is missing, the devices, the build, the workflow and its versions, what of the mind map the Hub does not take, or what could not be read; of a step the case (`k`, its number in the compile, or `autoid`), and where the records of the launch and the work folder have it (`was`, `now`). `english`: what the
    error says to a model, where it says that; the line that the tool prints for it is Chinese. */
export interface Failure { kind: FailureKind; english?: string; key?: string; bed?: string; devices?: string[]; builds?: Array<{ device: string; build: string }>; build?: string; workflow?: string; writing_batch?: number; version?: string; needed?: string; what?: string; k?: string; autoid?: string; was?: string; now?: string }
export const FAILURE_SCHEMA = 'tool-failure@1';

/** Gives an error its kind. */
export const ofKind = <E extends Error>(failure: Failure, error: E): E & { failure: Failure } => Object.assign(error, { failure });

/** A reply of the Hub by its status. One that is none of these answers something that was asked wrongly. */
export function failureOfStatus(status: number): Failure {
  if (status === 401 || status === 403) return { kind: 'hub_denied' };
  if (status === 408 || status === 429 || status === 503) return { kind: 'hub_silent' };
  return { kind: status >= 500 ? 'hub_failed' : 'fault' };
}
const NO_ANSWER: ReadonlySet<unknown> = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET']);
/** The kind of any error, and what it says to a model. */
export function failureOf(error: unknown): Failure {
  const failure = kindOf(error), own = (error as { english?: unknown } | null | undefined)?.english;
  if (failure.english !== undefined) return failure;
  const english = typeof own === 'string' ? own : error instanceof CallFailure && error.for_model !== undefined ? englishCallError(error) : undefined;
  return english === undefined ? failure : { ...failure, english };
}
/** The one it was given, else what the class, the status or the code of it says. Its words say nothing here. */
function kindOf(error: unknown): Failure {
  if (!(error instanceof Error)) return { kind: 'fault' };
  const { failure, status, code, cause } = error as Error & { failure?: Failure; status?: unknown; code?: unknown };
  if (isRecord(failure) && FAILURE_KINDS.includes(failure.kind)) return failure;
  if (error instanceof HubReplyError || error.name === 'RetryExhaustedError' && typeof status === 'number') return failureOfStatus(Number(status));
  // The client of the Hub gives up a call that nobody answered with this error, and has no status then.
  if (error.name === 'RetryExhaustedError' || error.name === 'TimeoutError' || NO_ANSWER.has(code)) return { kind: 'hub_silent' };
  // An error under one that is temporarily unavailable is the network's: no answer came.
  if (cause instanceof Error) { const under = kindOf(cause); return under.kind === 'fault' && error instanceof CallFailure && error.category === 'temporarily_unavailable' ? { kind: 'hub_silent' } : under; }
  // The helpers that read the command line and the token are those of other packs too and know no kinds. The exit code of their refusal tells the two.
  if (!(error instanceof CallFailure)) return { kind: 'fault' };
  const exit = callFailureExitCode(error);
  if (exit === SYSEXITS.EX_CONFIG) return { kind: 'key_missing', key: 'HUB_TOKEN' };
  return { kind: exit === SYSEXITS.EX_USAGE ? 'arguments' : error.category === 'temporarily_unavailable' ? 'hub_failed' : error.category === 'permission_denied' ? 'hub_denied' : 'fault' };
}

const BOOKING_OVER: ReadonlySet<unknown> = new Set(['LEASE_EXPIRED', 'LEASE_UNAVAILABLE', 'FENCING_STALE']);
const UNREAD: ReadonlySet<unknown> = new Set(['SOURCE_RETRYABLE', 'SOURCE_READ_FAILED', 'SOURCE_UNAVAILABLE', 'SOURCE_READ_LIMIT', 'SOURCE_REDIRECT_REFUSED', 'SOURCE_INTEGRITY_UNPROVEN']);
/** The places at which a refusal of the Hub is about the manuals and the command tree: what they are read for, and the knowledge root that has them. */
const MANUALS: ReadonlySet<unknown> = new Set(['/build', '/version', '/product', '/root', '/knowledge']);
const NOT_READABLE: ReadonlySet<unknown> = new Set(['SOURCE_ABSENT', 'SOURCE_NOT_PERMITTED']);
/** What the Hub says of the numbers of the cases, by the code of its refusal: people change the mind map, or the cases that are asked for. */
const NUMBERS: Readonly<Record<string, string>> = { autoid_ambiguous: 'repeated', autoid_imprecise: 'unusable', autoid_invalid: 'unusable', autoid_not_found: 'not_found', subject_not_mindmap: 'no_mind_map', no_subject: 'no_mind_map' };
/** What a refusal of the Hub comes to, by the registered codes of its errors and the places they name. */
export function failureOfRefusal(errors: unknown): Failure {
  const rows = Array.isArray(errors) ? errors.filter(isRecord) : [], at = (path: unknown, place: string): boolean => typeof path === 'string' && path.startsWith(place);
  if (rows.some((row) => BOOKING_OVER.has(row.code) || row.code === 'SOURCE_ABSENT' && at(row.path, '/booking'))) return { kind: 'booking_over' };
  if (rows.some((row) => NOT_READABLE.has(row.code) && at(row.path, '/inputs/subject'))) return { kind: 'mind_map_unreadable' };
  const unread = rows.find((row) => UNREAD.has(row.code));
  if (unread) return { kind: 'source_unread', what: at(unread.path, '/inputs/subject') ? 'subject' : at(unread.path, '/inputs/evidence') ? 'evidence' : MANUALS.has(unread.path) ? 'knowledge' : 'documents' };
  // What is wrong with a specification does not pass, and is no matter of the account or of who maintains the compile.
  if (rows.some((row) => at(row.path, '/inputs/evidence'))) return { kind: 'specification_unreadable' };
  const what = rows.map((row) => NUMBERS[String(row.code).split('.').at(-1)!]).find(Boolean);
  if (what) return { kind: 'mind_map_refused', what };
  return { kind: rows.some((row) => row.code === 'IDENTITY_UNMAPPED' || row.code === 'SOURCE_NOT_PERMITTED') ? 'hub_denied' : 'hub_refused' };
}

/** What a tool that the workflow runs prints of a failure beside its line. An answer of its own comes after it. */
export const kindLine = (failure: Failure): string => `${JSON.stringify({ schema: FAILURE_SCHEMA, ...failure })}\n`;
