import type {ClientDeclaration} from '../../contracts/src/spaces.ts';
import {knowledgeEnglish,knowledgeMessage} from './capacity.ts';
import {join} from 'node:path';
import { KnowledgeError, withinSpacePath } from '../knowledge/api.ts';
import type { ContributionLayer, FlowSearchResult } from '../knowledge/api.ts';
import { readFileSync } from 'node:fs';
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';
import { PROTOCOL_CODES, type ProtocolCode } from '../../contracts/generated/protocol.ts';
import { SyncModeSchema, type Acceptance, type CallResult, type KnowledgeSearchScope } from '../../contracts/generated/vocabulary.ts';
import { annotationsFor, type ToolAnnotations } from '../../contracts/src/annotations.ts';
import { RunId, type ProtocolError } from '../../contracts/src/common.ts';
import { countOf } from '../../contracts/src/english.ts';
import type { PackSummary, RunSummary } from '../../contracts/src/run.ts';
import { ExternalObjectId } from '../../contracts/src/reference.ts';
import {
  GetNodesInput,
  ListTaskPacksInput,
  MAX_UPLOAD_BYTES,
  ResolveReferenceInput,
  StartRunInput,
  TOOLS,
  UploadFileInput,
  itemStatusesOf,
  type ToolDefinition,
} from '../../contracts/src/tools.ts';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import type { CallContext, MissedPath, WorkflowStore } from '../ports.ts';
import { checkTreesOnce, findSubschema, localToolsOf, recordCopyParse, renderShape } from '../runs/api.ts';
import { IntegrityError, RecordsError, recordExistence, isSha256, decodeCursor, knowledgeTokens, withReadScope, withRequestPermissions, type Principal } from '../records/api.ts';
import { ParseLimitError, ParseSyntaxError, ParseEncodingError, ReferenceSyntaxError, createDocumentCache, parseReference, resolveReference, sandboxReadDiagnostic, type ReaderIdentity, type Reference } from '../refs/api.ts';
import { SandboxError } from '../rules/api.ts';
import { step, type TraceReader } from '../telemetry/api.ts';
import type { ServerDeps } from './api.ts';
import { clipNote, describeError, describeInternalError } from './notes.ts';
import { recordReaderFor, sourceReaderFor } from './readers.ts';
import { adminFix } from './admin-fixes.ts';
import { englishOf, forModel, said } from './for-model.ts';
import { inEnglish } from './english/catalogue.ts';
import { clientTokenFor } from './model-token.ts';
import { FALLBACK_TEXT, modelReferencesText, pageCursorProblem, placesOf, searchedNote, toolText, type TextContext } from './text.ts';
import { callStatus } from './call-status.ts';
import { supplementsOf, versionNotices } from './version-notes.ts';
import { BUNDLED_SKILL_SUMMARIES, findBundledSkill, isBundledSkillId } from './bundled-skills.ts';
import { observedCall, observedStep } from './observability.ts';
import { cachedReadReply } from './read-replies.ts';
import { recoverRead } from './recover-read.ts';
import { escalateProtocolErrors } from './refusal-escalate.ts';
import { packRefusal } from './pack-words.ts';
import { base64Size, decodeBase64Strict, isMediaType, mediaTypeFor, mediaTypeIsAuthoritative, structureOfAsync as structureOf } from './upload.ts';

export { describeError, describeInternalError } from './notes.ts';

/** The call context handed to the services: CallContext plus a way to put the real reason of a neutral answer in the admin note. */
export interface ServerCallContext extends CallContext {
  /** The real reason behind a neutral answer (absent, forbidden, failed): admins see it in the call log, the caller never does. */
  adminNote(reason: string): void;
  traces?: Pick<TraceReader, 'show'>;
  /** What this session's client reported in MCP initialize (clientInfo), read only by writers; null when nothing was reported. */
  client?: () => Promise<ClientDeclaration | null>;
  /** The access token this call came with: its registered client, and whether it is itself a token handed to the model. */
  token?: { id: string; client: string | null; model: boolean };
  /**
   * The request preferred a minimal return (the HTTP header `Prefer: return=minimal`, RFC 7240), which only a program does: submit_result
   * answers the item statuses in the place of the whole result, and every answer keeps the Chinese texts, which the program shows to people,
   * with the English beside them.
   */
  returnMinimal?: boolean;
}

/** What one JSON-RPC request contributes to its call-log line (B08). */
export interface CallState {
  method: string;
  /** Tool name or protocol method, as logged. */
  tool: string;
  args: unknown;
  started: number;
  runId: string | null;
  callResult: CallResult | null;
  acceptance: Acceptance | null;
  errorCode: string | null;
  notes: string[];
  /** initialize only: the clientInfo the client reported (a declaration). */
  client?: ClientDeclaration;
  /** initialize only: the platform in that clientInfo; diagnostic data, for the traces and never in `client`. */
  clientPlatform?: string;
}

export interface ToolCall {
  principal: Principal;
  context: ServerCallContext;
  state: CallState;
}

export interface PublishedTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  annotations: ToolAnnotations;
}

type ToolName = 'list_task_packs' | 'upload_file' | 'start_run' | 'get_nodes' | 'resolve_reference' | 'submit_result';
type Answer = Record<string, unknown>;
/** A handler's answer and what its text may use besides it. */
interface Reply {
  answer: Answer;
  text?: TextContext;
}
type Handler = (deps: ServerDeps, call: ToolCall, args: Record<string, unknown>) => Promise<Reply>;

/** The published schemas (contracts/generated/tools.json), the same ones clients validate against. */
function loadPublished(): Map<string, PublishedTool> {
  const list = JSON.parse(readFileSync(new URL('../../contracts/generated/tools.json', import.meta.url), 'utf8')) as PublishedTool[];
  const byName = new Map(list.map((tool) => [tool.name, tool]));
  const names = TOOLS.map((tool) => tool.name);
  if (list.length !== names.length || names.some((name) => !byName.has(name))) {
    throw new Error('contracts/generated/tools.json does not list exactly the tools of contracts/src/tools.ts; run npm run gen:contracts');
  }
  return byName;
}

export const PUBLISHED: ReadonlyMap<string, PublishedTool> = loadPublished();
const DEFINITIONS: ReadonlyMap<string, ToolDefinition> = new Map(TOOLS.map((tool) => [tool.name, tool]));

/** The tool's own empty shape for a protocol error (D05 R[3]): no invented run ids, locks or digests. */
const EMPTY: Record<ToolName, Answer> = {
  list_task_packs: { packs: [] },
  upload_file: { acceptance: 'not_accepted' },
  start_run: {},
  get_nodes: {},
  resolve_reference: { references: [], diagnostics: [] },
  submit_result: { acceptance: 'not_accepted' },
};

export function errorAnswer(tool: ToolName, errors: ProtocolError[], extra: Answer = {}): Answer {
  return { call_result: 'error', errors, ...EMPTY[tool], ...extra };
}

/** The error of a registered code in its own words, for a refusal that has nothing to add to them. */
const registered = (code: ProtocolCode): ProtocolError => ({ code, message: PROTOCOL_CODES[code].english.when, fix: PROTOCOL_CODES[code].english.fix });

/** The neutral answer, for the credential and login classes only (D05 R[3]); the real reason goes to the admin note only. */
export const unavailable = (): ProtocolError => registered('SOURCE_UNAVAILABLE');

/** Not found or no permission (D05 R[3], decision 112), in the words of the engine (missingError): `what` names the object as the caller wrote it, e.g. "run run_…". */
export function missingObject(exists: boolean, what: string, fix: string): ProtocolError {
  return exists
    ? { code: 'SOURCE_NOT_PERMITTED', message: `The ${what} exists, and you have no right to read it`, fix }
    : { code: 'SOURCE_ABSENT', message: `The Hub has no ${what}`, fix };
}

/** What a knowledge operation refused, as an error of the answer: in both languages where the refusal carries its English. */
const knowledgeError = (error: KnowledgeError): ProtocolError => ({ code: error.code!, message: knowledgeMessage(error), ...(error.fix ? { fix: error.fix } : {}), ...knowledgeEnglish(error) });

/** RFC 6901 JSON Pointer of a zod issue path. */
export function pointerOfPath(path: readonly PropertyKey[]): string {
  return path.map((part) => `/${String(part).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
}

function violation(tool: ToolName, path: string, message: string, fix = `Correct the arguments by the inputSchema of ${tool} in tools/list`): ProtocolError {
  return { code: 'SUBMISSION_SCHEMA_VIOLATION', message, fix, path };
}

/** Longest pointer an error carries; a longer one (a huge key) points at the whole call instead, so the answer stays valid. */
const MAX_ERROR_POINTER = 1024;

function leafOf(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return (parts[parts.length - 1] ?? '').replaceAll('~1', '/').replaceAll('~0', '~');
}

function parentPointer(path: string): string {
  const parts = path.split('/').filter(Boolean);
  if (parts.length <= 1) return '';
  return `/${parts.slice(0, -1).join('/')}`;
}

function pointerTokens(path: string): string[] {
  if (!path || path === '/') return [];
  return path.split('/').slice(1).map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function valueAt(args: unknown, path: string): unknown {
  if (!path) return args;
  let cur: unknown = args;
  for (const token of pointerTokens(path)) {
    if (cur === null || typeof cur !== 'object' || !Object.hasOwn(cur, token)) return undefined;
    cur = (cur as Record<string, unknown>)[token];
  }
  return cur;
}

function typeWord(type: unknown): string {
  if (type === 'string' || type === 'number' || type === 'boolean') return `a ${type}`;
  if (type === 'integer') return 'an integer';
  if (type === 'object' || type === 'record') return 'an object';
  if (type === 'array') return 'an array';
  if (type === 'null') return 'null';
  return 'a value';
}

/** What the published schema takes at a place, in words. */
function shortExpected(schema: Record<string, unknown> | null, issue: z.core.$ZodIssue): string {
  if (schema !== null) {
    if (Object.hasOwn(schema, 'const')) return JSON.stringify(schema.const);
    if (Array.isArray(schema.enum) && schema.enum.length > 0) return `one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`;
    if (schema.type === 'integer') {
      const { minimum, maximum } = schema;
      // The largest integer that zod takes is said only to a caller who went over it.
      const upTo = typeof maximum === 'number' && (maximum < Number.MAX_SAFE_INTEGER || issue.code === 'too_big');
      return `an integer${typeof minimum !== 'number' ? '' : upTo ? ` from ${minimum} to ${maximum}` : ` of at least ${minimum}`}`;
    }
    if (typeof schema.type === 'string') return typeWord(schema.type);
    if (schema.type === undefined && schema.properties !== undefined) return 'an object';
    if (schema.type === undefined && schema.items !== undefined) return 'an array';
    if (Array.isArray(schema.anyOf)) return schema.anyOf.filter(isSchemaObject).map((form) => shortExpected(form, issue)).join(' or ');
  }
  if (issue.code === 'invalid_type') return typeWord((issue as { expected?: unknown }).expected);
  return 'a value';
}

function propertyNames(schema: Record<string, unknown> | null): string[] {
  if (schema === null || typeof schema.properties !== 'object' || schema.properties === null) return [];
  return Object.keys(schema.properties as Record<string, unknown>);
}

function isOptionalProperty(root: Record<string, unknown>, path: string): boolean {
  const leaf = leafOf(path);
  if (!leaf) return true;
  const parent = locateSubschema(root, parentPointer(path));
  if (parent === null) return true;
  const required = Array.isArray(parent.required) ? parent.required.map(String) : [];
  return !required.includes(leaf);
}

/** The longest text that a refusal repeats: a path, or a reference with its place in the file. */
const SHOWN_TEXT = 200;

/** The names of the members of an object: at most twenty, each cut to a readable length, and in quotation marks where it is no plain word. */
function memberNames(value: object): string {
  const names = Object.keys(value), shown = names.slice(0, 20).map((name) => (/^[\w.-]{1,40}$/.test(name) ? name : JSON.stringify(name.length > 40 ? `${name.slice(0, 40)}…` : name)));
  return `${shown.join(', ')}${names.length > shown.length ? ` and ${names.length - shown.length} more` : ''}`;
}

/** A value of the call as the answer shows it: a short scalar as it was given, anything longer by its kind and its size, an object by its members. */
function receivedValue(value: unknown): string {
  if (typeof value === 'string') return value.length > 0 && value.length <= SHOWN_TEXT ? JSON.stringify(value) : value.length === 0 ? 'an empty string' : `a string of ${value.length} characters`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.length === 0 ? 'an empty array' : `an array of ${countOf(value.length, 'item')}`;
  if (typeof value !== 'object') return 'nothing';
  return Object.keys(value).length === 0 ? 'an empty object' : `an object with ${memberNames(value)}`;
}

/** The same for a value of the wrong kind: its kind comes first, also where the value itself is shown. */
const receivedKind = (value: unknown): string => {
  const shown = receivedValue(value);
  return typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && shown.startsWith('"')) ? `${typeWord(typeof value)}, ${shown}` : shown;
};

/** The parameters that a call gave, for a rule about several of them. */
const receivedParameters = (args: unknown): string => {
  const count = isSchemaObject(args) ? Object.keys(args).length : 0;
  return count === 0 ? 'no parameters' : `the ${count === 1 ? 'parameter' : 'parameters'} ${memberNames(args as object)}`;
};

/**
 * Whether a text that is no base64 is the path of a file, by its form: one line that ends in a file name with an ending, below a folder. From a
 * root on it may hold spaces; without one it may not, nor an address, since a sentence may name a file as well. The first character alone
 * tells nothing: the base64 of a JPEG begins with /9j/.
 */
const isFilePath = (text: string): boolean => text.length <= 4096 && /^[^\r\n]*[\\/][^\r\n\\/]*[^\r\n\\/.]\.[A-Za-z0-9]{1,10}$/.test(text)
  && (/^(?:~?\/|[A-Za-z]:\\|\\\\)/.test(text) || !/\s|:\/\//.test(text));

/** What came in the place of the content of a file. */
const receivedFile = (text: string): string =>
  !isFilePath(text) ? receivedValue(text) : text.length <= SHOWN_TEXT ? `the path ${JSON.stringify(text)}` : `a path of ${text.length} characters`;

/** A step that says more than the rule of its place, or null. */
function stepAt(tool: ToolName, path: string, schema: Record<string, unknown> | null): string | null {
  const leaf = leafOf(path);
  if (tool === 'start_run' && leaf === 'pack') return `Give at ${path} a pack that list_task_packs returns`;
  if (leaf === 'offset') return `Give at ${path} the integer 0, or the index where the last page ended`;
  if (leaf === 'inputs') return `Give at ${path} an object: the name of each input slot with its reference or external object`;
  if (leaf === 'reference' && typeof schema?.description === 'string' && /reference/i.test(schema.description)) return `Give at ${path} a reference, such as the src:… that upload_file returned`;
  return null;
}

function isSchemaObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function locateSubschema(root: Record<string, unknown>, path: string): Record<string, unknown> | null {
  const direct = findSubschema(root, path);
  if (direct !== null) return direct;
  const tokens = pointerTokens(path);
  if (tokens.length === 0) return root;
  let curr: Record<string, unknown> | null = root;
  for (const token of tokens) {
    if (curr === null) return null;
    const next = stepSchema(curr, token, root);
    curr = next;
  }
  return curr;
}

function stepSchema(node: Record<string, unknown>, token: string, root: Record<string, unknown>): Record<string, unknown> | null {
  let cur = node;
  if (typeof cur.$ref === 'string') {
    const via = findSubschema(root, cur.$ref.startsWith('#/') ? cur.$ref.slice(1) : '');
    if (via) cur = via;
  }
  if (/^\d+$/.test(token)) {
    const item = isSchemaObject(cur.items) ? cur.items : firstBranch(cur, (branch) => (isSchemaObject(branch.items) ? branch.items : null));
    // Where nothing is a list, a number is a name like any other.
    if (item !== null) return item;
  }
  if (isSchemaObject(cur.properties) && token in cur.properties) {
    const prop = (cur.properties as Record<string, unknown>)[token];
    return isSchemaObject(prop) ? prop : null;
  }
  const fromBranch = firstBranch(cur, (branch) => {
    if (isSchemaObject(branch.properties) && token in (branch.properties as Record<string, unknown>)) {
      const prop = (branch.properties as Record<string, unknown>)[token];
      return isSchemaObject(prop) ? prop : null;
    }
    return null;
  });
  if (fromBranch) return fromBranch;
  if (isSchemaObject(cur.additionalProperties)) return cur.additionalProperties;
  return firstBranch(cur, (branch) => stepSchema(branch, token, root));
}

function firstBranch(node: Record<string, unknown>, pick: (branch: Record<string, unknown>) => Record<string, unknown> | null): Record<string, unknown> | null {
  for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (!Array.isArray(node[key])) continue;
    for (const branch of node[key] as unknown[]) {
      if (!isSchemaObject(branch)) continue;
      const hit = pick(branch);
      if (hit) return hit;
    }
  }
  return null;
}

export function pathInInputSchema(schema: Record<string, unknown>, path: string): boolean {
  if (path === '') return true;
  if (locateSubschema(schema, path) !== null) return true;
  const parentPath = parentPointer(path);
  const parent = locateSubschema(schema, parentPath);
  if (parent === null || parent.additionalProperties !== false) return false;
  const leaf = leafOf(path);
  return leaf.length > 0 && !propertyNames(parent).includes(leaf);
}

/**
 * What is wrong with a value that has to have one of several forms. Where it was meant as one of them, the only one that takes its kind and its
 * members, the issues of that form say it at their places. Else the issue stays one of the choice, and the answer names the forms.
 */
function meantForm(issue: z.core.$ZodIssue): z.core.$ZodIssue[] {
  if (issue.code !== 'invalid_union') return [issue];
  const otherForm = (inner: z.core.$ZodIssue): boolean => inner.path.length === 0
    && (inner.code === 'invalid_union' ? meantForm(inner)[0] === inner : inner.code === 'invalid_type' || inner.code === 'unrecognized_keys' || inner.code === 'invalid_value');
  const meant = issue.errors.filter((form) => !form.some(otherForm));
  return meant.length !== 1 ? [issue] : meant[0]!.flatMap((inner) => meantForm({ ...inner, path: [...issue.path, ...inner.path] }));
}

/** The forms of a choice, those of a choice within it too. */
const formsOf = (schema: Record<string, unknown> | null): Record<string, unknown>[] =>
  (Array.isArray(schema?.anyOf) ? schema.anyOf.filter(isSchemaObject).flatMap((form) => (Array.isArray(form.anyOf) ? formsOf(form) : [form])) : []);

/** Whether the contract takes a value at a place. What else is wrong with the call does not count: only the place and what leads to it are looked at. */
function takenAt(tool: ToolName, path: string, args: unknown, value: unknown): boolean {
  const tokens = pointerTokens(path), inList = tokens.map((_, i) => Array.isArray(valueAt(args, pointerOfPath(tokens.slice(0, i)))));
  const call = tokens.reduceRight<unknown>((inner, token, i) => (inList[i] ? [inner] : { [token]: inner }), value);
  const place = pointerOfPath(tokens.map((token, i) => (inList[i] ? 0 : token))), parsed = DEFINITIONS.get(tool)!.input.safeParse(call);
  return parsed.success || !parsed.error.issues.some((issue) => pointerOfPath(issue.path).startsWith(place));
}

/** The one form that takes a bare text as its only required member, with the text in it: {"reference": "src:…"} for src:…. Null when none does, or several do. */
function formWith(tool: ToolName, path: string, args: unknown, schema: Record<string, unknown> | null, value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const taking = formsOf(schema).flatMap((form) => {
    const name = Array.isArray(form.required) && form.required.length === 1 ? String(form.required[0]) : '', member = isSchemaObject(form.properties) ? form.properties[name] : null;
    // A member that takes any text says nothing about this one. The contract is asked, since the published pattern does not hold all of its rules.
    return isSchemaObject(member) && typeof member.pattern === 'string' && takenAt(tool, path, args, { [name]: value }) ? [name] : [];
  });
  return taking.length === 1 ? `{${JSON.stringify(taking[0])}: ${value.length <= SHOWN_TEXT ? JSON.stringify(value) : '<the same text>'}}` : null;
}

/** What a place takes, in the words of the rule that refused it. The contracts give a rule its words; a limit and a choice of forms have them here. */
function ruleWords(path: string, issue: z.core.$ZodIssue, target: Record<string, unknown> | null): string {
  const place = path || 'The call';
  // A rule about several members, or one that a pattern cannot say, is a whole sentence.
  if (issue.code === 'custom') return path === '' ? `${issue.message.slice(0, 1).toUpperCase()}${issue.message.slice(1)}` : `${path}: ${issue.message}`;
  if (issue.code === 'invalid_union') return `${place} has to be one of these: ${renderShape(target ?? {})}`;
  if ((issue.code === 'too_big' || issue.code === 'too_small') && (issue.origin === 'string' || issue.origin === 'array')) {
    const limit = issue.code === 'too_big' ? `at most ${countOf(Number(issue.maximum), issue.origin === 'string' ? 'character' : 'item')}` : `at least ${countOf(Number(issue.minimum), issue.origin === 'string' ? 'character' : 'item')}`;
    return `${place} has to have ${limit}`;
  }
  if (issue.code === 'too_big' || issue.code === 'too_small') return `${place} has to be ${shortExpected(target, issue)}`;
  // Beside a text of a form a place may take a fixed value, such as null or "team".
  const fixed = formsOf(target).filter((form) => Object.hasOwn(form, 'const') || form.type === 'null').map((form) => shortExpected(form, issue));
  return `${place} has to be ${[...fixed, issue.message].join(' or ')}`;
}

function argumentShape(tool: ToolName, path: string, issue: z.core.$ZodIssue, root: Record<string, unknown>, args: unknown): { message: string; fix: string } {
  const target = locateSubschema(root, path);
  const parent = locateSubschema(root, parentPointer(path));
  const got = valueAt(args, path);

  if (issue.code === 'unrecognized_keys' || (target === null && parent?.additionalProperties === false && leafOf(path) && !propertyNames(parent).includes(leafOf(path)))) {
    const key = leafOf(path);
    const shown = key.length > 100 ? `${key.slice(0, 100)}…` : key;
    const legal = propertyNames(parent);
    return {
      message: `There is no parameter “${shown}”${parentPointer(path) === '' ? '' : ` at ${parentPointer(path)}`}${legal.length > 0 ? `. Allowed: ${legal.join(', ')}` : ''}`,
      fix: `Leave out ${path}`,
    };
  }

  if (issue.code === 'invalid_value' || (target !== null && Array.isArray(target.enum))) {
    const allowed = (issue.code === 'invalid_value' ? (issue as { values?: unknown[] }).values : undefined) ?? (target?.enum as unknown[] | undefined) ?? [];
    const labels = allowed.map((v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : JSON.stringify(v)));
    return {
      message: `${path} ${got === undefined ? 'is missing' : `is ${receivedValue(got)}`}. Allowed: ${labels.join(', ')}`,
      fix: `Give one of these at ${path}${isOptionalProperty(root, path) ? `, or leave ${leafOf(path)} out` : ''}`,
    };
  }

  if (issue.code === 'invalid_type') {
    const expected = shortExpected(target, issue), step = stepAt(tool, path, target) ?? `Give at ${path || 'the top level'} ${expected}`;
    if (got === undefined) return { message: `${path} is missing. It has to be ${expected}`, fix: step };
    const shape = target !== null && (expected === 'an object' || expected === 'an array') ? `: ${renderShape(target)}` : '';
    return { message: `${path || 'The call'} has to be ${expected}${shape}. Received: ${receivedKind(got)}`, fix: step };
  }

  const rule = ruleWords(path, issue, target), form = issue.code === 'invalid_union' ? formWith(tool, path, args, target, got) : null;
  const received = path === '' ? receivedParameters(got) : target?.contentEncoding === 'base64' && typeof got === 'string' ? receivedFile(got) : receivedValue(got);
  const step = form !== null ? `Give at ${path} ${form}` : issue.code === 'invalid_format' || issue.code === 'too_small' ? stepAt(tool, path, target) : null;
  return { message: `${rule}. Received: ${received}`, fix: step ?? rule };
}

/** One protocol error per zod issue (at most 20): the place, what it takes and what came. An unknown key points at the key itself. */
export function schemaErrors(tool: ToolName, error: z.ZodError, args: unknown = undefined): ProtocolError[] {
  const root = (PUBLISHED.get(tool)?.inputSchema ?? { type: 'object', additionalProperties: false }) as Record<string, unknown>;
  const out: ProtocolError[] = [];
  const at = (path: readonly PropertyKey[]): string => {
    const pointer = pointerOfPath(path);
    return pointer.length <= MAX_ERROR_POINTER ? pointer : '';
  };
  const issues = error.issues.flatMap(meantForm);
  // zod measures a value of the wrong kind as well, such as a text in the place of a list: the limit of the list says nothing about the text.
  const wrongKind = new Set(issues.flatMap((issue) => (issue.code === 'invalid_type' ? [pointerOfPath(issue.path)] : [])));
  for (const issue of issues) {
    if ((issue.code === 'too_big' || issue.code === 'too_small') && wrongKind.has(pointerOfPath(issue.path))) continue;
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const path = at([...issue.path, key]);
        const shaped = argumentShape(tool, path, issue, root, args);
        out.push(violation(tool, path, shaped.message, shaped.fix));
        if (out.length >= 20) break;
      }
    } else {
      const path = at(issue.path);
      const shaped = argumentShape(tool, path, issue, root, args);
      out.push(violation(tool, path, shaped.message, shaped.fix));
    }
    if (out.length >= 20) break;
  }
  return out.slice(0, 20);
}

function protocolCodeOf(error: unknown): ProtocolCode | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && Object.hasOwn(PROTOCOL_CODES, code) ? (code as ProtocolCode) : null;
}

export function internalError(trace: string): McpError {
  return new McpError(ErrorCode.InternalError, `The Hub failed. The reason is in the administrator's log, trace ${trace}`, { trace });
}

/**
 * The answer to a skill parser's sandbox failure. A document that its parse cannot hold, by the document cache's budget, the
 * sandbox's memory or its output limit, fails again on every reread, so the fix is a smaller original or a parser that keeps
 * less (hub/refs/README.md, Skill parser limits). Any other failure is the administrator's to look into.
 */
export function sandboxError(error: SandboxError): ProtocolError {
  const diagnostic = sandboxReadDiagnostic(error);
  return { code: 'SOURCE_RETRYABLE', message: diagnostic.message, fix: diagnostic.fix, ...englishOf(diagnostic) };
}

/** A thrown error with a registered protocol code becomes that error answer; anything else is an internal error. */
function fromThrown(tool: ToolName, error: unknown, call: ToolCall): Answer {
  if (error instanceof SandboxError) {
    // Pack-controlled diagnostics and stdout may contain source bytes; retain only the code and safe declaration identity.
    call.context.adminNote(sandboxReadDiagnostic(error).admin);
    return errorAnswer(tool, [sandboxError(error)]);
  }
  const code = protocolCodeOf(error);
  if (code === null) {
    call.context.adminNote(describeInternalError(error));
    throw internalError(call.context.traceId);
  }
  if (code === 'SOURCE_UNAVAILABLE') {
    call.context.adminNote(describeError(error));
    return errorAnswer(tool, [unavailable()]);
  }
  const thrown = error as { message?: unknown; fix?: unknown };
  const message = typeof thrown.message === 'string' && thrown.message.length > 0 ? thrown.message : PROTOCOL_CODES[code].when;
  const fix = typeof thrown.fix === 'string' && thrown.fix.length > 0 ? thrown.fix : PROTOCOL_CODES[code].fix;
  return errorAnswer(tool, [{ code, message, fix, ...englishOf(error) }]);
}

// ---------------------------------------------------------------- tools/list

/** An input slot that takes an external object type, written system:type (no slash, unlike a media type). */
export function isExternalType(accepts: string): boolean {
  return /^[a-z][a-z0-9-]*:[a-z][a-z0-9_-]*$/.test(accepts);
}

/**
 * The system of the Hub's own knowledge views (`knowledge:impact|facets|index:…`, hub/knowledge VIEW_SYSTEM; named here so
 * that loading the server does not load the knowledge package, and pinned to it by a test). They are bound like external
 * objects, but start_run reads them from the Hub's own records, not from an external system.
 */
export const KNOWLEDGE_VIEW_SYSTEM = 'knowledge';

/** An accepted type that start_run reads from an external system: system:type, except the Hub's own knowledge views. */
export function readsOutside(accepts: string): boolean {
  return isExternalType(accepts) && accepts.slice(0, accepts.indexOf(':')) !== KNOWLEDGE_VIEW_SYSTEM;
}

export function readsExternalFor(summaries: readonly PackSummary[]): boolean {
  return summaries.some((pack) => pack.inputs.some((input) => input.accepts.some(readsOutside)));
}

/** D06 R[4], F[2]: default-usable team workflows for admins do not enter start_run / submit_result annotation inference; only assigned workflows (plus personal/skills) do. */
async function assignedForAnnotations(deps: ServerDeps, principal: Principal, listed?: readonly PackSummary[]): Promise<readonly PackSummary[]> {
  const summaries = listed ?? (await deps.workflows.summaries(principal));
  if (principal.role !== 'admin' || !deps.records?.authorizations?.packsFor) return summaries;
  const assigned = new Set(await deps.records.authorizations.packsFor(principal.id));
  return summaries.filter(
    (pack) => pack.kind !== 'workflow' || (pack.space !== undefined && pack.space !== 'team') || assigned.has(pack.id),
  );
}

/**
 * Whether start_run reads an external system for this caller (D06 F[2], D03 R[6]): an assigned pack has an input slot that
 * takes an external object (the Hub's knowledge views are not one), or binds expected sources at start_run (workflow
 * `expected_sources`), whatever its inputs accept. The summaries do not say the latter, so each pack is loaded; a pack that
 * cannot be loaded counts as reading outside (the cautious annotation), with the reason in the admin note.
 */
export async function startRunReadsExternal(deps: ServerDeps, principal: Principal, note: (reason: string) => void = () => {}, listed?: readonly PackSummary[]): Promise<boolean> {
  const summaries = listed ?? (await assignedForAnnotations(deps, principal));
  if (readsExternalFor(summaries)) return true;
  for (const summary of summaries) {
    let loaded;
    try {
      loaded = await deps.workflows.forUser(principal, summary.pack,summary.space);
    } catch (error) {
      note(`pack ${summary.pack} could not be loaded to derive the start_run annotation: ${describeError(error)}`);
      return true;
    }
    if (loaded === null) continue;
    if (loaded.workflow.expected_sources !== undefined || loaded.workflow.inputs.some((input) => input.accepts.some(readsOutside))) return true;
  }
  return false;
}

/** D06 R[4], decision 105: submit_result makes the Hub dispatch for this caller when one of the caller's packs declares a
 * hub_template effect row; a pack that cannot be loaded counts as dispatching, so the hints stay conservative. */
export async function submitDispatchesJobs(deps: ServerDeps, principal: Principal, note: (reason: string) => void = () => {}, listed?: readonly PackSummary[]): Promise<boolean> {
  for (const summary of listed ?? (await assignedForAnnotations(deps, principal))) {
    let loaded;
    try {
      loaded = await deps.workflows.forUser(principal, summary.pack);
    } catch (error) {
      note(`pack ${summary.pack} could not be loaded to derive the submit_result annotation: ${describeError(error)}`);
      return true;
    }
    if (loaded?.effects?.some((row) => row.trigger === 'hub_template')) return true;
  }
  return false;
}

/** The six tools with the published schemas and the caller's annotations (D06 F[2]: start_run is open-world when it reads outside;
 * D06 R[4]: submit_result carries the widest effect class of the rows it may make the Hub dispatch). */
export function listTools(deps: ServerDeps, principal: Principal, note: (reason: string) => void = () => {}): Promise<PublishedTool[]> {
  return withReadScope(() => publishedTools(deps, principal, note));
}

async function publishedTools(deps: ServerDeps, principal: Principal, note: (reason: string) => void): Promise<PublishedTool[]> {
  const summaries = await deps.workflows.summaries(principal);
  const assignedSummaries = await assignedForAnnotations(deps, principal, summaries);
  const external = await startRunReadsExternal(deps, principal, note, assignedSummaries);
  const dispatches = await submitDispatchesJobs(deps, principal, note, assignedSummaries);
  return TOOLS.map((tool) => {
    const published = PUBLISHED.get(tool.name)!;
    return {
      name: tool.name,
      title: published.title,
      description: published.description,
      inputSchema: published.inputSchema,
      outputSchema: published.outputSchema,
      annotations: annotationsFor(tool.name === 'submit_result' && dispatches ? 'job' : tool.effect, tool.writesHubRecords, { readsExternal: tool.readsExternal === true && external, idempotent: tool.idempotent === true }),
    };
  });
}

// ---------------------------------------------------------------- handlers

function checkReadCancellation(call: ToolCall): void {
  if (call.context.signal?.aborted) throw new McpError(ErrorCode.ConnectionClosed, 'The request was cancelled');
}

export function packIdAbsenceError(
  packId: string,
  absence: NonNullable<Awaited<ReturnType<NonNullable<WorkflowStore['absence']>>>>,
  kind?: import('../../contracts/generated/vocabulary.ts').PackKind | null,
): ProtocolError {
  return { code: absence === 'unassigned' ? 'SOURCE_NOT_PERMITTED' : 'SOURCE_ABSENT', ...packRefusal(absence === 'disabled' ? 'unknown' : absence, packId, kind ?? 'workflow'), path: '/pack_id' };
}

const listTaskPacks: Handler = async (deps, call, args) => {
  checkReadCancellation(call);
  const parsed = ListTaskPacksInput.safeParse(args);
  if (!parsed.success) return { answer: errorAnswer('list_task_packs', schemaErrors('list_task_packs', parsed.error, args)) };
  const { kind, pack_id: packId, offset = 0 } = parsed.data;
  // The entry of one pack is read alone. What the member can do names every pack he may use, so it is then read by its names.
  const summaries = await deps.workflows.summaries(call.principal, packId);
  checkReadCancellation(call);
  const capabilities = await deps.memberCapabilities(call.principal, undefined, packId === undefined ? summaries : undefined);
  const available = [...capabilities.workflows, ...capabilities.skills];
  const assigned = [];
  for (const pack of summaries) {
    const personal = pack.space !== undefined && pack.space !== 'team';
    const owner = personal ? await deps.records.principals.get(pack.space!) : null;
    // By its id, as the right is given: a version published between the two reads takes no entry off the answer.
    if (available.some(item => item.ref.startsWith(`${pack.id}@`) &&
      (personal ? owner !== null && item.owner === owner.name : item.owner === undefined))) assigned.push(pack);
  }
  checkReadCancellation(call);
  const bundledPacks = new Set(BUNDLED_SKILL_SUMMARIES.map((pack) => pack.pack));
  const rawPacks = [...assigned.filter((pack) => (pack.space ?? 'team') !== 'team' || !bundledPacks.has(pack.pack)), ...BUNDLED_SKILL_SUMMARIES];
  const needsDynamicExternal = deps.external?.acceptedTypes !== undefined && rawPacks.some((pack) => pack.inputs.some((input) => input.accepts.includes('*:*')));
  const dynamicExternal = needsDynamicExternal ? await deps.external!.acceptedTypes!(call.principal).catch(() => []) : [];
  const packs = dynamicExternal.length > 0
    ? rawPacks.map((pack) =>
        pack.inputs.some((input) => input.accepts.includes('*:*'))
          ? {
              ...pack,
              inputs: pack.inputs.map((input) =>
                input.accepts.includes('*:*') ? { ...input, accepts: [...new Set([...input.accepts, ...dynamicExternal])] } : input,
              ),
            }
          : pack,
      )
    : rawPacks;
  const filtered = packs.filter((pack) => (kind === undefined || pack.kind === kind) && (packId === undefined || pack.id === packId));
  if (packId !== undefined && !isBundledSkillId(packId) && filtered.length === 0) {
    const absence = await deps.workflows.absence?.(call.principal, packId) ?? null;
    if (absence !== null) {
      call.context.adminNote(`list_task_packs: pack_id ${packId} is ${absence} for ${call.principal.id}`.slice(0, 1000));
      return { answer: errorAnswer('list_task_packs', [packIdAbsenceError(packId, absence)]) };
    }
  }
  let bookingDocuments;
  if (parsed.data.booking) {
    const { run, workflow } = parsed.data.booking;
    const visible = capabilities.workflows.some(item => item.owner === undefined && item.ref.startsWith(`${workflow}@`));
    if (!visible) {
      const error = packIdAbsenceError(workflow, await deps.workflows.absence?.(call.principal, workflow) ?? 'unassigned');
      return { answer: errorAnswer('list_task_packs', [{ ...error, path: '/booking/workflow' }]) };
    }
    if (!deps.dispatch?.bookingDocuments) {
      call.context.adminNote(`预订 ${run} 的文档未读取：派发服务未配置`);
      return { answer: errorAnswer('list_task_packs', [unavailable()]) };
    }
    const detail = await deps.runs.getRun(call.principal, run);
    if (!detail) {
      const stored = await deps.records.store.find({key:'runs.id',value:run,kind:'run',limit:1});
      if (!stored.items.length) return { answer: errorAnswer('list_task_packs', [{...missingObject(false,`booking run ${run}`,'Check the number. If it is right, book again and follow what that answer says'),path:'/booking/run'}]) };
    }
    if (!detail || detail.run.runner !== call.principal.id) {
      call.context.adminNote(`预订 ${run} 存在，当前账户 ${call.principal.id} 未取得本人持有的运行记录`);
      return { answer: errorAnswer('list_task_packs', [unavailable()]) };
    }
    const result = await deps.dispatch.bookingDocuments(call.principal, detail.run, workflow, call.context.adminNote);
    if (!Array.isArray(result)) return { answer: errorAnswer('list_task_packs', [result]) };
    bookingDocuments = result;
  }
  // Every choice is in the answer whatever the offset (A05 R[1]); only the details are paged (decision 113).
  const index = filtered.map((pack) => ({ pack: pack.pack, title: pack.title, kind: pack.kind }));
  let context: Awaited<ReturnType<NonNullable<ServerDeps['runs']['packContext']>>> = null;
  let contextUnread = false;
  if (deps.runs.packContext !== undefined) {
    try {
      const bundledSet = new Set(BUNDLED_SKILL_SUMMARIES);
      context = await deps.runs.packContext(call.principal, filtered.filter((pack) => !bundledSet.has(pack)));
    } catch (error) {
      contextUnread = true;
      call.context.adminNote(`list_task_packs: the run context of the listed packs was not read: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
    }
  }
  checkReadCancellation(call);
  return {
    answer: { call_result: 'ok', errors: [], member_capabilities: capabilities, packs: filtered.slice(offset), index, ...(bookingDocuments ? { booking_documents: bookingDocuments } : {}), ...(context !== null ? { context } : {}), ...(contextUnread ? { context_unread: true } : {}) },
    text: { packList: { offset, ...(kind === undefined ? {} : { kind }), ...(packId === undefined ? {} : { packId }) } },
  };
};

const NAME = /^[^\p{Cc}]{1,300}$/u;

const uploadFile: Handler = async (deps, call, args) => ({ answer: await upload(deps, call, args) });

async function upload(deps: ServerDeps, call: ToolCall, args: Record<string, unknown>): Promise<Answer> {
  const parsed = UploadFileInput.safeParse(args);
  if (!parsed.success) return errorAnswer('upload_file', schemaErrors('upload_file', parsed.error, args));
  if(parsed.data.memory||parsed.data.memory_share){
    const memory=deps.knowledge.memory;if(!memory)return errorAnswer('upload_file',[unavailable()]);
    try{
      if(parsed.data.memory)return {call_result:'ok',errors:[],acceptance:'accepted',memory_write:await memory.write(call.principal,parsed.data.memory)};
      const result=await memory.share(call.principal,parsed.data.memory_share);
      const errors=result.checks.filter(check=>check.state!=='pass'&&check.state!=='none').map(check=>({code:check.code??'SOURCE_UNAVAILABLE',message:check.message,fix:check.fix}));
      const prior=result.share?.code?Object.entries(PROTOCOL_CODES).find(([code])=>code===result.share!.code):undefined;
      if(!errors.length&&prior)errors.push({code:prior[0] as ProtocolCode,message:result.share!.message,fix:prior[1].fix});
      return result.ok?{call_result:'ok',errors:[],acceptance:'accepted',memory_share:result}:{...errorAnswer('upload_file',errors.length?errors:[unavailable()]),memory_share:result};
    }catch(error){if(error instanceof KnowledgeError&&error.code)return errorAnswer('upload_file',[knowledgeError(error)]);throw error;}
  }
  if(parsed.data.share_entry||parsed.data.withdraw_entry){
    const spaces=deps.knowledge.spaces;if(!spaces)return errorAnswer('upload_file',[unavailable()]);
    try{
      if(parsed.data.share_entry){const share=await spaces.share(call.principal,parsed.data.share_entry,call.context.sessionId,await call.context.client?.()??null);return share.status==='merged'?{call_result:'ok',errors:[],acceptance:'accepted',share}:{...errorAnswer('upload_file',[{code:share.code!,message:share.message,fix:PROTOCOL_CODES[share.code as ProtocolCode]?.fix}]),share};}
      const input=parsed.data.withdraw_entry!,version=await spaces.version(input.root);if(!version||!(await spaces.mayRead(call.principal,version.body.space,input.path)))return errorAnswer('upload_file',[unavailable()]);
      await spaces.withdraw(call.principal,input.entry,version.body.space);
      return {call_result:'ok',errors:[],acceptance:'accepted',withdrawn_reference:`tree:${input.root}${input.path}@${input.entry}`};
    }catch(error){if(error instanceof KnowledgeError&&error.code)return errorAnswer('upload_file',[knowledgeError(error)]);throw error;}
  }
  if(parsed.data.personal_entry){
    if(!deps.knowledge.spaces)return errorAnswer('upload_file',[unavailable()]);
    try{return {call_result:'ok',errors:[],acceptance:'accepted',personal_entry:await deps.knowledge.spaces.write(call.principal,parsed.data.personal_entry,call.context.sessionId,undefined,await call.context.client?.()??null)}}
    catch(error){if(error instanceof KnowledgeError&&error.code)return errorAnswer('upload_file',[knowledgeError(error)]);throw error;}
  }
  const { file_path: text, media_type: given, name } = parsed.data;
  if(parsed.data.space==='personal'&&!deps.knowledge.spaces)return errorAnswer('upload_file',[unavailable()]);
  if(text===undefined)return errorAnswer('upload_file',[violation('upload_file','/file_path','/file_path is missing: it holds the content of the file','Give the file at /file_path')]);
  const limit = Math.min(deps.config.limits.maxUploadBytes, MAX_UPLOAD_BYTES);
  const size = base64Size(text);
  if (size > limit) {
    return errorAnswer('upload_file', [violation('upload_file', '/file_path', `The file has ${size} bytes, and the limit is ${limit}. Nothing was stored`, 'Upload a smaller file. An administrator sets the limit')]);
  }
  const bytes = decodeBase64Strict(text);
  if (bytes === null) {
    return errorAnswer('upload_file', [violation('upload_file', '/file_path', '/file_path is no canonical base64: its padding bits are not zero, or it has too much padding', 'Encode the bytes of the file by RFC 4648, with padding and without line breaks')]);
  }
  if (given !== undefined && !isMediaType(given)) return errorAnswer('upload_file', [violation('upload_file', '/media_type', `/media_type is ${receivedValue(given)}, which is no media type`, 'Give a media type such as text/markdown, or leave media_type out')]);
  if (name !== undefined && (!NAME.test(name) || !name.isWellFormed())) {
    return errorAnswer('upload_file', [violation('upload_file', '/name', `/name has to be 1 to 300 characters without control characters. Received: ${receivedValue(name)}`, 'Give a shorter name, or leave name out')]);
  }
  let mediaType = mediaTypeFor(bytes, given, name);
  const authoritative = mediaTypeIsAuthoritative(given, name);
  let refusal: ProtocolError | null = null;
  let suggestMediaType = false;
  let structure: Record<string, unknown> | null = null;
  try {
    structure = await structureOf(deps.parsers, bytes, mediaType, (error) => {
      suggestMediaType = mediaType !== 'text/plain' && !(error instanceof ParseLimitError) && (error instanceof ParseSyntaxError || error instanceof ParseEncodingError);
      refusal = { code: error.code, message: `${error.parser}：${error.message}`, fix: error.fix, ...englishOf(error, `${error.parser}: `) };
    });
  } catch (error) {
    call.context.adminNote(`structure summary failed: ${describeError(error)}`);
    throw error;
  }
  if (refusal && authoritative) return errorAnswer('upload_file', [refusal]);
  if (refusal) {
    const rejected = forModel(refusal as ProtocolError);
    const guessed = mediaType;
    const fallback = await structureOf(deps.parsers, bytes, 'text/plain');
    if (fallback !== null) { mediaType = 'text/plain'; structure = fallback; }
    structure = { ...(structure ?? {}), media_type_guessed: true, guessed_media_type: guessed, guessed_refusal: rejected, note: `The media type was guessed from the bytes, and the file could not be read as ${guessed}: ${rejected.message}. The file is stored as it is.${suggestMediaType ? ' If the guess is wrong, upload it again and name the type in media_type.' : ''}` };
  }
  let artifact;
  try {
    artifact = parsed.data.space==='personal'&&deps.knowledge.spaces
      ? await deps.knowledge.spaces.importFile(call.principal,bytes,mediaType,name??null,'/',call.context.sessionId)
      : await deps.records.artifacts.ingest({
      bytes,
      mediaType,
      origin: { upload: { session: call.context.sessionId, message: null } },
      author: { user: call.principal.id, declared: null },
      provenanceType: parsed.data.provenance_type ?? 'declared',
      ...(parsed.data.captured_at ? { capturedAt: parsed.data.captured_at } : {}),
      // B02 R[3]: what is uploaded for a run is visible to its uploader and to admins; widening goes through a share.
      visibility: { readers: [call.principal.id], admins: true, packs: [], shareable: true },
      readTier: 'model_readable',
      name: name ?? null,
    });
  } catch (error) {
    if(error instanceof KnowledgeError&&error.code)return errorAnswer('upload_file',[knowledgeError(error)]);
    if (error instanceof RecordsError && error.code === 'CREDENTIAL_IN_UPLOAD') {
      const detail = error.detail as { sha256?: unknown };
      return errorAnswer('upload_file', [{ code: 'CREDENTIAL_IN_UPLOAD', message: error.message, fix: error.fix ?? PROTOCOL_CODES.CREDENTIAL_IN_UPLOAD.fix, ...englishOf(error) }], {
        ...(typeof detail.sha256 === 'string' ? { sha256: detail.sha256 } : {}),
        size: bytes.length,
      });
    }
    throw error;
  }
  if(parsed.data.space!=='personal')await deps.knowledge.feeding?.upload(call.principal,artifact);
  const sha256 = artifact.body.sha256;
  return {
    call_result: 'ok',
    errors: [],
    acceptance: 'accepted',
    reference: `src:${sha256}`,
    artifact: artifact.digest,
    ...(parsed.data.space==='personal'?{}:{feeding_objects:[sha256]}),
    sha256,
    size: artifact.body.size,
    media_type: artifact.body.media_type,
    ...(structure === null ? {} : { structure }),
  };
}

/** A record digest as a rec: reference, or null for anything that is not a digest. */
const recordReference = (digest: unknown): string | null => (typeof digest === 'string' && isSha256(digest) ? `rec:${digest}` : null);

/**
 * start_run through the engine's startRunDetailed when the assembly gives it (ServerDeps.runsDetail), so the text can name the
 * run record, list the problems of a production result and the evidence gaps; else RunsService.startRun.
 */
const startRun: Handler = async (deps, call, args) => {
  const parsed = StartRunInput.safeParse(args);
  if (!parsed.success) return { answer: errorAnswer('start_run', schemaErrors('start_run', parsed.error, args)) };
  let answer: Answer;
  let text: TextContext = {};
  if (deps.runsDetail !== undefined) {
    const detail = await deps.runsDetail.startRunDetailed(call.principal, parsed.data, call.context);
    const record = recordReference(detail.runRecord);
    answer = {
      ...detail.answer, ...(record === null ? {} : { record }),
      ...(detail.answer.call_result !== 'ok' ? {} : { source_context: { unavailable: detail.unavailable ?? [], gaps: detail.gaps ?? [] }, ...(detail.notices === undefined ? {} : { done: detail.notices }) }),
    } as Answer;
    const named = (answer.result as { reference?: unknown } | undefined)?.reference;
    text = {
      record,
      // Only the result the answer names: its counts and its problems must be of one result.
      production: detail.production !== null && detail.production.reference === named ? detail.production.result : null,
    };
  } else {
    answer = (await deps.runs.startRun(call.principal, parsed.data, call.context)) as Answer;
  }
  const run = (answer.run as { run?: unknown } | undefined)?.run;
  if (typeof run === 'string' && RunId.safeParse(run).success) call.state.runId = run;
  if (answer.call_result === 'ok') {
    // What the version the run locked lacks (its manual) and what the member set for it: said in the answer, never part of the run.
    if (answer.done === undefined) {
      const notices = await versionNotices(deps, call.principal, answer.run as RunSummary | undefined, call.context.adminNote);
      if (notices.length > 0) answer = { ...answer, notices };
    }
    try {
      const accepted = await step('list-packs', () => acceptedBy(deps, call.principal, answer));
      if (accepted.length > 0) answer = { ...answer, accepted_by: accepted };
    } catch (error) {
      call.context.adminNote(`start_run: the packs accepting the read sources were not listed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
    }
    // The tools/ files of the very version this run froze (script-distribution, step 2), as an answer-level fact: the run
    // record never changes. The frozen pack_digest is the authority; a pack that cannot be loaded again leaves the fact out.
    const summary = answer.run as { pack?: unknown; pack_digest?: unknown } | undefined;
    if (typeof summary?.pack === 'string' && isSha256(summary.pack_digest)) {
      try {
        const loaded = await step('load-workflow', () => deps.workflows.forUser(call.principal, summary.pack as string));
        if (loaded !== null && loaded.pack.digest === summary.pack_digest) {
          const tools = localToolsOf({ id: loaded.pack.id, version: loaded.pack.version, digest: loaded.pack.digest, manifest: loaded.manifest });
          if (tools !== null) answer = { ...answer, local_tools: tools };
        }
      } catch (error) {
        call.context.adminNote(`start_run: the local tools of ${summary.pack} were not listed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 1000));
      }
    }
    // The run exists and its answer goes out whatever happens here: when no token can be handed out the answer has none, and only the administrator's note says why.
    const handed = await clientTokenFor(deps, call);
    if (handed !== null) answer = { ...answer, client_token: handed };
  }
  return { answer, text };
};

/**
 * The inputs of the reader's packs that accept the type of a source the run read (decision 113): the type is `system:kind`
 * of the external object, compared by exact equality with each input's declared accepts; nothing is matched by wording.
 */
export async function acceptedBy(deps: Pick<ServerDeps, 'workflows'>, principal: Principal, answer: Answer): Promise<Array<{ type: string; inputs: Array<{ pack: string; slot: string; role: PackSummary['inputs'][number]['role'] }> }>> {
  const sources = (answer.run as { sources?: ReadonlyArray<{ external?: unknown }> } | undefined)?.sources ?? [];
  const types = [...new Set(sources.flatMap((s) => typeof s.external === 'string' && ExternalObjectId.safeParse(s.external).success ? [s.external.slice(0, s.external.indexOf(':', s.external.indexOf(':') + 1))] : []))];
  if (types.length === 0) return [];
  const packs = await deps.workflows.summaries(principal);
  return types.flatMap((type) => {
    const inputs = packs.flatMap((p) => p.inputs.filter((i) => i.accepts.includes(type) || i.accepts.includes('*:*')).map((i) => ({ pack: p.pack, slot: i.slot, role: i.role })));
    return inputs.length > 0 ? [{ type, inputs }] : [];
  });
}

const resolveTool: Handler = async (deps, call, args) => {
  checkReadCancellation(call);
  const parsed = ResolveReferenceInput.safeParse(args);
  if (!parsed.success) return { answer: errorAnswer('resolve_reference', schemaErrors('resolve_reference', parsed.error, args)) };
  call.state.runId = parsed.data.run ?? null;
  const answer = await deps.runs.resolveReference(call.principal, parsed.data, call.context);
  checkReadCancellation(call);
  return { answer: answer as Answer };
};

/**
 * submit_result passes the raw arguments: the runs package stores them as received before anything checks them (W07). An
 * answer that carries a result (accepted or not) names its stored record, looked up by the submission digest.
 */
const submitResult: Handler = async (deps, call, args) => {
  const run = args.run;
  if (typeof run === 'string' && RunId.safeParse(run).success) call.state.runId = run;
  const answer = { ...((await deps.runs.submitResult(call.principal, args, call.context)) as Answer) };
  // A read-back already resolved the exact record with current permissions under the submission lock.
  // Looking up the same submission again could name a subsequent validation of it instead.
  const record = typeof answer.record === 'string' ? answer.record : await storedResult(deps, call, answer);
  return { answer: { ...answer, ...(record === null ? {} : { record }) }, text: { record } };
};

/** rec:<digest> of the validation result record an answer carries, or null (no result, or no record of it). */
async function storedResult(deps: ServerDeps, call: ToolCall, answer: Answer): Promise<string | null> {
  const result = answer.result as { run?: unknown; submission?: unknown } | undefined;
  if (deps.runsDetail === undefined || typeof result?.run !== 'string' || typeof result.submission !== 'string') return null;
  for(let attempt=1;attempt<=2;attempt++) {
    try {
      const stored=await deps.runsDetail.getResult(call.principal,result.run,result.submission);
      if(stored!==null){if(stored.grounds_withdrawn?.length)answer.withdrawn_grounds=stored.grounds_withdrawn;if(stored.grounds_withdrawn_hidden_count)answer.withdrawn_grounds_hidden_count=stored.grounds_withdrawn_hidden_count;return recordReference(stored.record);}
      call.context.adminNote(`defect.result_lookup_miss metric=1 attempt ${attempt}: submission ${result.submission} has no returned result record`);
    } catch(error) {
      call.context.adminNote(`defect.result_lookup_miss metric=1 attempt ${attempt}: submission ${result.submission}: ${describeError(error)}`);
    }
    if(attempt===1)await new Promise(resolve=>setTimeout(resolve,50));
  }
  const next=new Date((deps.now?.()??new Date()).getTime()+1000).toISOString();
  if(Array.isArray(answer.errors))answer.errors=[...answer.errors,{code:'SOURCE_RETRYABLE',message:`The result is stored, and its record could not be found in two tries (submission ${result.submission}). It can be read again from ${next} on`,fix:'Send the same submission again: it returns the stored result. If the record is still missing, an administrator checks the result records',path:'/result'}];
  return null;
}

const READ_FIX = 'Read a reference and a subtree in two calls. For the next page give reference and cursor only';
const CURSOR_FIX = 'Copy the cursor that the page before gave, and give it with the same reference. To read from the start, leave cursor out';

/** The passages of the caller's own and the general knowledge bases that hold the words, without a total where none was searched; a failure is a warning, never a silent miss. */
async function searchBases(deps: ServerDeps, call: ToolCall, words: string, scope: KnowledgeSearchScope): Promise<Omit<FlowSearchResult, 'total'> & { total?: number }> {
  const flows = deps.knowledge.flows;
  if (flows === undefined || scope === 'shared') return { matches: [], warnings: [] };
  try {
    return await flows.search(call.principal, words, scope);
  } catch (error) {
    call.context.adminNote(`the knowledge bases were not searched: ${describeError(error)}`.slice(0, 1000));
    return { matches: [], warnings: [{ code: 'SOURCE_UNAVAILABLE', path: '/', message: 'The knowledge bases of the account could not be searched, so nothing of them is listed', fix: 'Search again from the first page. If it fails again, an administrator checks the call log' }] };
  }
}

/** The most warnings an answer carries (contracts GetNodesOutput). */
const MAX_WARNINGS = 100;
const atMost = (rows: ProtocolError[]): ProtocolError[] => (rows.length <= MAX_WARNINGS ? rows : [...rows.slice(0, MAX_WARNINGS - 1), { code: 'SOURCE_UNAVAILABLE', message: `${rows.length - MAX_WARNINGS + 1} more warnings are not listed here` }]);

/**
 * The paths of a call that gave nothing, each thing that is missing or withheld once and with the paths it concerns. `absent` says that a level
 * is not there; a path that was not looked at is never said to be absent (D05 R[3], A05 R[0]).
 */
function missedPaths(missed: readonly MissedPath[], asked: readonly string[], absent: (level: string) => Pick<ProtocolError, 'message' | 'fix'>): ProtocolError[] {
  const things = new Map<string, MissedPath[]>();
  for (const row of missed) things.set(`${row.code} ${row.level}`, [...(things.get(`${row.code} ${row.level}`) ?? []), row]);
  return [...things.values()].map((rows) => {
    const { code, level, path } = rows[0]!, at = asked.indexOf(path), place = rows.length === 1 && at >= 0 ? `/paths/${at}` : '/paths';
    const below = rows.length === 1 && path === level ? '' : `, and so nothing at ${rows.map((row) => said(row.path)).join(', ')}`;
    if (code === 'SOURCE_ABSENT') { const { message, fix } = absent(level); return { code, message: message + below, ...(fix === undefined ? {} : { fix }), path: place }; }
    if (code === 'SOURCE_NOT_PERMITTED') return { ...missingObject(true, `knowledge path ${said(level)}`, 'Ask an administrator to assign your account a workflow or a skill that is bound to this product line'), path: place };
    return { ...unavailable(), path: place };
  });
}

/** What has no such level: the version of a space that the root is, which a run may have locked long ago, or what there is of a build. Its manual may not be published, so it is not said to have one. */
async function knowledgeOf(deps: ServerDeps, root: string): Promise<string> {
  const space = (await deps.knowledge.spaces?.version(root))?.body.space;
  if (space !== undefined) return `This version of ${placesOf(space === 'team' ? 'team' : 'personal')}`;
  const build = (await deps.knowledge.rootInfo(root).catch(() => [])).find((info) => info.build !== null)?.build;
  return build ? `What the Hub holds of the manual and the command tree of version ${build.name || build.line}` : 'The knowledge';
}

/** Whether the account keeps its personal knowledge on its own devices only: the Hub has none of it then, which is not the same as there being none. */
const keptOnDevices = async (deps: ServerDeps, call: ToolCall): Promise<boolean> => (await deps.records.personalPayloads?.mode(call.principal.id)) === SyncModeSchema.enum.local;
const ON_ITS_DEVICES = 'This account keeps its personal knowledge on its own devices only, and the Hub has no copy of it';
const onItsDevices = (what: string): ProtocolError => ({ code: 'SOURCE_UNAVAILABLE', message: `${what} ${ON_ITS_DEVICES}` });

const getNodes: Handler = async (deps, call, args) => {
  const parsed = GetNodesInput.safeParse(args);
  if (!parsed.success) return { answer: errorAnswer('get_nodes', schemaErrors('get_nodes', parsed.error, args)) };
  // An empty list of paths is no list (a model may fill an optional array with []).
  const input = parsed.data.paths?.length === 0 ? { ...parsed.data, paths: undefined } : parsed.data;
  if (input.observability !== undefined) {
    const query = input.observability;
    if ('trace' in query) {
      if (!call.context.traces) return { answer: errorAnswer('get_nodes', [unavailable()]) };
      const detail = await call.context.traces.show(call.principal, query.trace, { origin: 'mcp', limit: 200 });
      const trace = detail === null ? null : { trace_id: detail.trace_id, roots: detail.roots.map(observedStep), truncated: detail.truncated };
      return { answer: { call_result: 'ok', errors: [], observability: { trace } } };
    }
    const { user, session, tool, run, trace, from, to, cursor, limit } = query.calls;
    try {
      decodeCursor(cursor);
    } catch (error) {
      if (!(error instanceof RecordsError)) throw error;
      return { answer: errorAnswer('get_nodes', [violation('get_nodes', '/observability/calls/cursor', '/observability/calls/cursor is no cursor of this list', 'Read again from the first page')]) };
    }
    // The input takes any UTC instant the schema accepts (with or without a fraction of a second); the call log reads the one stored form.
    const instant = (value: string | undefined): string | undefined => (value === undefined ? undefined : new Date(value).toISOString());
    const page = await deps.records.callLog.query(call.principal, {
      userId: user, sessionId: session, tool, runId: run, traceId: trace, from: instant(from), to: instant(to), cursor, limit,
    });
    return { answer: { call_result: 'ok', errors: [], observability: { calls: page.items.map(observedCall), next: page.next } } };
  }
  if(input.memory){
    if(!deps.knowledge.memory)return {answer:errorAnswer('get_nodes',[unavailable()])};
    try{
      const found=await deps.knowledge.memory.query(call.principal,input.memory),own=input.memory.document===undefined&&(input.memory.scope==='personal'||input.memory.scope==='all');
      return {answer:{call_result:'ok',errors:[],...found,...(own&&await keptOnDevices(deps,call)?{warnings:[onItsDevices('The personal memory was not listed.')]}:{})}};
    }
    catch(error){if(error instanceof KnowledgeError&&error.code)return {answer:errorAnswer('get_nodes',[knowledgeError(error)])};throw error;}
  }
  const note = call.context.adminNote;
  if(input.call_query!==undefined){
    const mixed=(['pack','pack_space','file','space','search','scope','run','root','paths','depth','reference','cursor'] as const).find(key=>input[key]!==undefined);
    if(mixed)return {answer:errorAnswer('get_nodes',[violation('get_nodes',`/${mixed}`,`call_query stands alone, and /${mixed} was given with it`,'Ask for the state of a call and read content in two calls')])};
    const tool=input.call_query.start_run!==undefined?'start_run':'get_nodes';
    // Hash the original argument object, not a schema-transformed copy (for example a JSON __proto__ member).
    const rawQuery=args.call_query as Record<string,unknown>;
    const original=rawQuery[tool] as Record<string,unknown>;
    const trace=input.call_query.trace,status=await callStatus(deps,call.principal,tool,original,trace);
    if(tool==='get_nodes'&&trace&&status.active_total===0&&!status.truncated&&status.completed.length===1&&status.completed[0].call_result==='ok'){
      const cached=cachedReadReply(deps,call.principal.id,original,trace);
      if(cached){
        const restored=await recoverRead(deps,call.principal,original,cached.answer,trace,cached.at);
        if(restored){const {trace:_trace,...answer}=restored;const originalInput=GetNodesInput.safeParse(original);return {answer,text:{cursor:originalInput.success&&originalInput.data.cursor?originalInput.data.cursor:null}};}
        status.missing='The answer was kept, and it may not be given again: a right or a source has changed since';status.next_action='Read the same reference or path again';
      }
    }
    return {answer:{call_result:'ok',errors:[],call_status:status}};
  }
  if(input.pack!==undefined){
    if(input.run!==undefined||input.search!==undefined||input.reference!==undefined||input.root!==undefined||input.paths!==undefined||input.depth!==undefined||input.space!==undefined||input.scope!==undefined)return {answer:errorAnswer('get_nodes',[violation('get_nodes','/pack','With pack only pack_space, file and cursor may be given','Read a pack file and other content in two calls')])};
    const space=input.pack_space??'team';
    const bundled = space === 'team' ? findBundledSkill(input.pack) : null;
    if (bundled !== null) {
      if (input.cursor !== undefined) return { answer: errorAnswer('get_nodes', [violation('get_nodes', '/cursor', 'A bundled skill file has one page', 'Leave cursor out')]) };
      const skill_file = bundled.readFile(input.file);
      return skill_file === null
        ? { answer: errorAnswer('get_nodes', [unavailable()]) }
        : { answer: { call_result: 'ok', errors: [], skill_file } };
    }
    if (!deps.registry) return { answer: errorAnswer('get_nodes', [unavailable()]) };
    const info=space==='team'?await deps.registry.resolve(input.pack):await deps.registry.personal?.resolve(call.principal,space,input.pack);
    const visible=(await deps.packs.list(call.principal)).some(row=>(row.space??'team')===space&&row.id===info?.id&&row.version===info?.version&&!row.withdrawn);
    if(!info||!visible||info.kind!=='workflow'&&info.kind!=='skill')return {answer:errorAnswer('get_nodes',[unavailable()])};
    const file=info.manifest.files.find(row=>row.path===(input.file??'SKILL.md'));if(!file)return {answer:errorAnswer('get_nodes',[unavailable()])};
    if(space==='team'){
      const opened=await deps.registry.open(info.digest);if(!opened)return {answer:errorAnswer('get_nodes',[unavailable()])};
      await deps.records.artifacts.ingest({bytes:readFileSync(join(opened.handle.directory,file.path)),mediaType:mediaTypeFor(readFileSync(join(opened.handle.directory,file.path)),undefined,file.path),origin:{generated:{generator:'pack-file@1',inputs:['rec:'+info.record]}},author:{user:null},provenanceType:'projected',visibility:{readers:[call.principal.id],admins:true,packs:info.kind==='workflow'?[info.id]:[],shareable:false}});
    }
    return readReference(deps,call,'src:'+file.sha256,undefined,input.cursor??null);
  }
  if(input.pack_space!==undefined||input.file!==undefined)return {answer:errorAnswer('get_nodes',[violation('get_nodes','/pack','/pack is missing: pack_space and file belong to a pack','Give the pack, or leave pack_space and file out')])};
  if(input.run!==undefined)call.state.runId=input.run;
  if(input.scope!==undefined&&input.search===undefined)return {answer:errorAnswer('get_nodes',[violation('get_nodes','/scope','scope belongs to a search, and /search is missing','Give search, or leave scope out')])};
  if(input.search!==undefined){
    if(input.run!==undefined)return {answer:errorAnswer('get_nodes',[registered('SPACE_SEARCH_IN_RUN')])};
    if(input.reference!==undefined||input.root!==undefined||input.depth!==undefined||input.space!==undefined)return {answer:errorAnswer('get_nodes',[violation('get_nodes','/search','With search only scope, paths and cursor may be given','Search and read in two calls')])};
    if(!deps.knowledge.spaces)return {answer:errorAnswer('get_nodes',[unavailable()])};
    try{return await searchSpaces(deps,call,deps.knowledge.spaces,input.search,input.scope??'all',input.paths,input.cursor||null);}
    catch(error){if(error instanceof KnowledgeError&&error.code)return {answer:errorAnswer('get_nodes',[knowledgeError(error)])};throw error;}
  }
  // An empty cursor is no cursor (a model may fill an optional string with ''), for a reference as for a subtree.
  const cursor = input.cursor === undefined || input.cursor === '' ? null : input.cursor;
  if (input.run !== undefined) call.state.runId = input.run;
  const runDetail = async (run: string) => {
    const detail = await deps.runs.getRun(call.principal, run);
    if (detail === null) note(`run ${run} is absent or not visible to ${call.principal.id}`);
    return detail;
  };
  // A run the caller cannot read: absent, or present and not theirs nor shared with them (D05 R[3]).
  const runMissing = async (run: string): Promise<ProtocolError> => {
    const found = deps.records?.store ? await deps.records.store.find({ key: 'runs.id', value: run, kind: 'run', limit: 1 }).catch(() => null) : null;
    if (found === null) return unavailable();
    // A run of another account's personal workflow stays neutral (D05 R[3]).
    const existence = await recordExistence(deps.records.store, call.principal.id, found.items[0] ?? null);
    if (existence === 'neutral') return unavailable();
    const exists = existence === 'exists';
    return missingObject(exists, `run ${run}`, exists ? 'Read a run of your own, or ask its runner to share it' : 'Check the run number: start_run returns it');
  };
  if (input.reference !== undefined) {
    // A cursor goes with the reference it pages (TextContext.cursor); a subtree read never mixes in.
    const mixed = (['root', 'paths', 'depth', 'space'] as const).filter((key) => input[key] !== undefined);
    if (mixed.length > 0) return { answer: errorAnswer('get_nodes', [violation('get_nodes', `/${mixed[0]}`, `reference was given, and /${mixed[0]} cannot go with it`, READ_FIX)]) };
    if (input.run !== undefined && (await runDetail(input.run)) === null) return { answer: errorAnswer('get_nodes', [await runMissing(input.run)]) };
    return readReference(deps, call, input.reference, input.run, cursor);
  }
  let root = input.root;
  if(root===undefined&&input.run===undefined&&input.reference===undefined&&deps.knowledge.spaces){
    const space=input.space??call.principal.id;
    if(space===call.principal.id&&await keptOnDevices(deps,call)){
      if(cursor)return {answer:errorAnswer('get_nodes',[unavailable()])};
      return {answer:{call_result:'ok',errors:[],nodes:[],coverage:{complete:false,examined:0},warnings:[onItsDevices('Nothing was read.')],next:null}};
    }
    const visible=await deps.knowledge.spaces.paths(call.principal,space);
    if(!visible.length)return {answer:errorAnswer('get_nodes',[unavailable()])};
    root=(space==='team'||space===call.principal.id?await deps.knowledge.spaces.ensure(call.principal,space):await deps.knowledge.spaces.current(space))?.root;
  }
  let composition: string | null | undefined;
  let readBuild: string | undefined;
  let feedingOffset:import('../../contracts/src/feeding.ts').FeedingOffset|undefined;
  if (input.run !== undefined) {
    const detail = await runDetail(input.run);
    if (detail === null) return { answer: errorAnswer('get_nodes', [await runMissing(input.run)]) };
    if(input.space!==undefined&&root===undefined&&deps.knowledge.spaces){
      const locks=detail.run.knowledge_spaces;
      if(input.space===call.principal.id&&locks?.owner===call.principal.id&&locks.personal===null&&!cursor)return {answer:{call_result:'ok',errors:[],nodes:[],coverage:{complete:false,examined:0},warnings:[{code:'SOURCE_UNAVAILABLE',message:'Nothing was read. This run has no personal knowledge: the account kept it on its own devices only when the run started'}],next:null}};
      root=input.space==='team'?locks?.team:input.space===locks?.owner?locks.personal??undefined:(await deps.knowledge.spaces.current(input.space))?.root;
      if(!root)return {answer:errorAnswer('get_nodes',[unavailable()])};
    }
    root ??= detail.run.root??detail.run.knowledge_spaces?.team;feedingOffset=detail.run.feeding_offset;
    if (root === detail.run.root) readBuild = detail.run.build;
    if(root===detail.run.root){composition=null;const ids=detail.run.target_basis.flatMap(claim=>{const data=claim.statement.data;return data&&data.root===root&&typeof data.composition==='string'?[data.composition]:[];});if(new Set(ids).size===1)composition=ids[0];}
    if (root === undefined) {
      note(`run ${input.run} locked no knowledge root`);
      return { answer: errorAnswer('get_nodes', [violation('get_nodes', '/run', `The run ${input.run} locked no knowledge root`, 'Give the root to read, or read a source of the run by its reference')]) };
    }
  }
  if (root === undefined) {
    return { answer: errorAnswer('get_nodes', [violation('get_nodes', '', 'One of run, root or reference is needed, and none was given', 'Give the run that start_run returned, a knowledge root, or a reference')]) };
  }
  let page;
  if(input.space!==undefined&&deps.knowledge.spaces&&(await deps.knowledge.spaces.version(root))?.body.space!==input.space)return {answer:errorAnswer('get_nodes',[unavailable()])};
  for(let attempt=0;;attempt++) {
    try {
      page=await step('compute-view',()=>deps.knowledge.getNodes({root,run:input.run,feeding_offset:feedingOffset,paths:input.paths??['/'],depth:input.depth??1,cursor,...(composition!==undefined?{composition}:{})},call.principal),{type:'retriever'});
      break;
    } catch(error) {
      if(error instanceof IntegrityError) {
        note(`knowledge original integrity failed: ${describeError(error)}`);
        return {answer:errorAnswer('get_nodes',[registered('SOURCE_INTEGRITY_UNPROVEN')])};
      }
      if(error instanceof KnowledgeError && error.code!==null) {
        return {answer:errorAnswer('get_nodes',[{...knowledgeError(error),...(typeof error.detail.path==='string'?{path:error.detail.path}:cursor?{path:'/cursor'}:{})}])};
      }
      note(`knowledge reader attempt ${attempt+1} failed: ${describeError(error)}`);
      if(attempt===2) {
        const next=new Date((deps.now?.()??new Date()).getTime()+1000).toISOString();
        return {answer:errorAnswer('get_nodes',[{code:'SOURCE_RETRYABLE',message:`The knowledge could not be read in three tries. It can be read again from ${next} on`,fix:'Send the same call again. If it fails again, an administrator has to restore the read'}])};
      }
      await new Promise(resolve=>setTimeout(resolve,10*(attempt+1)));
    }
  }
  if (page === null) {
    // Without a tree reader that can tell, the answer stays neutral; a probe is never a reason for an internal error.
    const probe = typeof deps.knowledge.treeReader === 'function' ? deps.knowledge.treeReader().rootExists : undefined;
    const exists = probe ? await Promise.resolve(probe(root)).catch(() => null) : null;
    // A path of such a root may be a name in somebody's own space: the log does not show it, as it does not show the arguments of the call (call-diagnostics.ts).
    note(`knowledge root ${root}${exists === null ? '' : ` (paths ${clipNote(JSON.stringify(input.paths ?? ['/']), 300)})`} is absent or not readable by ${call.principal.id}`);
    return { answer: errorAnswer('get_nodes', [exists === null ? unavailable() : missingObject(exists, `knowledge tree root ${root}`, exists ? 'Ask an administrator to assign your account a workflow or a skill that is bound to this product line. Or read a root that a run of your account locks' : 'Check the knowledge root. It comes from a run or from get_nodes')]) };
  }
  const missed = page.missed ?? [], knowledge = missed.some((row) => row.code === 'SOURCE_ABSENT') ? await knowledgeOf(deps, root) : '';
  const warnings = missedPaths(missed, input.paths ?? [], (level) => ({ message: `${knowledge} has no ${said(level)}` }));
  const neutral = missed.filter((row) => row.code === 'SOURCE_UNAVAILABLE').length;
  if (neutral > 0) note(`${neutral} of the paths of the knowledge root ${root} are not there, not shared with ${call.principal.id}, or not given by the run`);
  // Nothing of what was asked for may be read by this account, or in this run: that is a refusal, and no empty answer.
  if (cursor === null && page.nodes.length === 0 && page.next === null && missed.length > 0 && missed.every((row) => row.code !== 'SOURCE_ABSENT')) return { answer: errorAnswer('get_nodes', atMost(warnings)) };
  // What the reader's own knowledge bases add to this version: read with his permission, on the first page that holds the top.
  const supplements = cursor === null && page.nodes.length > 0 && (input.paths ?? ['/']).includes('/') ? await supplementsOf(deps, call.principal, root, call.context.adminNote) : [];
  return {
    text: { cursor, ...(readBuild === undefined ? {} : { build: readBuild }) },
    answer: { call_result: 'ok', errors: [], root, nodes: page.nodes, coverage: page.coverage, next: page.next, ...(warnings.length > 0 ? { warnings: atMost(warnings) } : {}), ...(supplements.length > 0 ? { supplements } : {}) },
  };
};

const NO_LINE = 'This account may read no version line';

/** get_nodes with search: the leads, how many there are in all and in each part that was searched, and what was not searched. */
async function searchSpaces(deps: ServerDeps, call: ToolCall, spaces: NonNullable<ServerDeps['knowledge']['spaces']>, search: string, scope: KnowledgeSearchScope, paths: readonly string[] | undefined, cursor: string | null): Promise<Reply> {
  // The knowledge bases the caller built or may use are searched beside the spaces, on the first page: their passages first. No path leads to them.
  const bases = cursor === null && paths === undefined ? await searchBases(deps, call, search, scope) : { matches: [], warnings: [] };
  const passages = bases.total ?? 0, cut = passages > bases.matches.length;
  const found = await spaces.search(call.principal, search, scope, cursor, undefined, paths, cut || bases.warnings.length > 0);
  const onDevices = (scope === 'personal' || scope === 'all') && await keptOnDevices(deps, call);
  // A path in a version line is not one of the personal space.
  const elsewhere = onDevices && (paths === undefined || paths.some((path) => !found.lines?.some((line) => withinSpacePath(path, line))));
  const lines = found.lines === null ? '' : found.lines.length === 0 ? `. ${NO_LINE}` : `. The version lines that this account may read: ${found.lines.map(said).join(', ')}`;
  // Where the personal space alone was asked for and is not at the Hub, no path was looked for.
  const missed = missedPaths(elsewhere && scope === 'personal' ? [] : found.missed, paths ?? [], (level) => ({
    message: `There is no ${said(level)} in ${placesOf(scope, onDevices)}`,
    fix: `Give paths that are there${lines}`,
  }));
  if (missed.length > 0 && found.searched.length === 0 && found.warnings === undefined && !elsewhere) return { answer: errorAnswer('get_nodes', atMost(missed)) };
  const unsearched = [...(elsewhere ? [onItsDevices('The personal space was not searched.')] : []), ...(found.warnings ?? []), ...bases.warnings], warnings = [...missed, ...unsearched];
  const wordless = knowledgeTokens(search).length === 0, nowhere = found.searched.length === 0 && bases.matches.length === 0 && (wordless || unsearched.length > 0);
  const gone = new Set(found.missed.map((row) => row.path));
  const notes = [
    ...(wordless ? ['The spaces were not searched: the words have no letter and no digit'] : found.searched.length > 0 ? [searchedNote(found.searched, call.principal.id, bases.total)] : []),
    ...(found.lines?.length === 0 && (paths === undefined || paths.includes('/')) ? [`${NO_LINE}, so none was searched`] : []),
    ...(passages > 0 ? [`The passages of the knowledge bases stand first${cut ? `, and only the best ${bases.matches.length} are listed` : ''}`] : []),
    ...(cursor !== null && found.open ? ['The first page says what is left out of the knowledge bases of the account'] : []),
    ...(paths === undefined ? [] : ['The knowledge bases of the account were not searched: no path leads to them']),
  ];
  return {
    answer: {
      call_result: 'ok', errors: [], matches: [...bases.matches, ...found.matches], next: found.next,
      coverage: { complete: found.next === null && warnings.length === 0 && !found.open && !wordless, examined: found.examined, ...(unsearched.length > 0 || wordless || (cursor !== null && found.open) ? {} : { total: found.total }), ...(notes.length > 0 ? { note: notes.join('. ') } : {}) },
      ...(warnings.length > 0 ? { warnings: atMost(warnings) } : {}),
    },
    text: { searchQuery: { search, scope, ...(paths === undefined ? {} : { paths: paths.filter((path) => !gone.has(path)) }), entries: found.total, passages, nowhere } },
  };
}

/**
 * get_nodes with a reference: the content by read tier (D06 F[3]); the reader's permission is checked again on every read.
 * The text shows one page of it, from the cursor when one is given: a cursor is bound to the reference it was made for
 * (the canonical form the content names), so one of another reference is refused at /cursor once the reference resolves.
 */
async function readReference(deps: ServerDeps, call: ToolCall, reference: string, run: string | undefined, cursor: string | null): Promise<Reply> {
  const note = call.context.adminNote;
  let parsed: Reference;
  try {
    parsed = parseReference(reference);
  } catch (error) {
    if (!(error instanceof ReferenceSyntaxError)) throw error;
    return { answer: errorAnswer('get_nodes', [{ code: 'REFERENCE_UNRESOLVED', message: `引用格式不对：${error.message}`, fix: PROTOCOL_CODES.REFERENCE_UNRESOLVED.fix, ...englishOf(error, 'The reference does not have the right form: ') }]) };
  }
  let contributionNote:string|null=null;
  if(parsed.scheme==='rec'){
    const layer=(deps.knowledge as typeof deps.knowledge&{layers?:{contributions:ContributionLayer}}).layers?.contributions;
    const view=await layer?.readView(parsed.record,call.principal);contributionNote=view?.note??null;
    if(view?.status==='credential_unreadable'){
      if(cursor!==null){const problem=pageCursorProblem(reference,cursor);if(problem!==null)return {answer:errorAnswer('get_nodes',[violation('get_nodes','/cursor',problem,CURSOR_FIX)])};}
      // A dynamic access marker is not a rewritten record. Never send a redacted body under the original digest.
      return {answer:{call_result:'ok',errors:[],content:{reference,read_tier:'retain_only',readable:false,sha256:parsed.record,note:view.note,structure:{status:view.status,record:view.record}}}};
    }
  }
  // A withheld source (retain_only) comes back from the reader with null bytes; refs answers it with the note and without
  // evaluating the selector, so absent and withheld follow refs' one rule.
  const sources = sourceReaderFor(deps.records, call.principal, 'function', note);
  const reader: ReaderIdentity = { user: call.principal.id, role: call.principal.role, ...(run === undefined ? {} : { run }) };
  const documents = createDocumentCache();
  let result: Awaited<ReturnType<typeof resolveReference>>;
  try { result = await documents.within!(resolveReference(parsed, {
    retryReads:true,
    now:deps.now?.bind(deps),
    reader,
    parsers: deps.parsers,
    sources:{exists:sources.exists,read:async(hash,identity)=>{const original=deps.knowledge.spaces?await deps.knowledge.spaces.source(call.principal,hash,identity?.run,'function'):await sources.read(hash,identity);return original?{...original,...recordCopyParse(original)}:await deps.registry?.personal?.source(call.principal,hash,identity?.run)??null;}},
    trees: deps.knowledge.treeReader(),
    records: recordReaderFor(deps.records, deps.runs, call.principal, note, (deps.knowledge as typeof deps.knowledge & {layers?:{contributions:ContributionLayer}}).layers?.contributions),
    consumer: 'model',
    documents,
    onDiagnostic: (d) => note(`${d.scheme} ${clipNote(d.reference, 300)}: ${d.message}`),
  })); } finally { documents.dispose?.(); }
  if (!result.resolved) {
    if (result.code === 'SOURCE_UNAVAILABLE' && !result.parser_missing) return { answer: errorAnswer('get_nodes', [unavailable()]) };
    return { answer: errorAnswer('get_nodes', [{ code: result.code, message: result.message, fix: result.fix, ...englishOf(result) }]) };
  }
  if (cursor !== null) {
    const problem = pageCursorProblem(result.reference, cursor);
    if (problem !== null) return { answer: errorAnswer('get_nodes', [violation('get_nodes', '/cursor', problem, CURSOR_FIX)]) };
  }
  let feedingReceipt:import('../knowledge/api.ts').FeedingReceipt|undefined;
  if(parsed.scheme==='src'&&result.readable){const detail=run?await deps.runs.getRun(call.principal,run):null;const captures=detail?.run.sources.filter(binding=>{const ref=parseReference(binding.reference);return ref.scheme==='src'&&ref.sha256===parsed.sha256&&binding.artifact;})??[];for(const capture of captures.length?captures:[undefined]){const meta=capture?.meta_artifact?await deps.records.store.get<any>(capture.meta_artifact):null;feedingReceipt=await deps.knowledge.feeding?.observeSourceBounded(call.principal,parsed.sha256,{sourceRecord:capture?.artifact,readManifest:capture?.read_manifest,metaRecord:capture?.meta_artifact,metaSource:meta?.kind==='source_artifact'?meta.body.sha256:undefined,composition:detail?.run.target_basis.find(claim=>claim.statement.data?.root===detail?.run.root&&typeof claim.statement.data?.composition==='string')?.statement.data?.composition as string|undefined,product:detail?.run.product,root:detail?.run.root,run,line:detail?.run.version});}}
  const feedingState=parsed.scheme==='rec'?await deps.knowledge.feeding?.recordState(parsed.record,call.principal):null;
  const spaceVersion=parsed.scheme==='tree'&&parsed.entry&&deps.knowledge.spaces?await deps.knowledge.spaces.version(parsed.root):null;
  const spaceEntry=spaceVersion&&parsed.scheme==='tree'&&parsed.entry?await deps.knowledge.spaces!.entry(call.principal,parsed.root,parsed.path,parsed.entry):null;
  if(spaceVersion&&parsed.scheme==='tree'&&!spaceEntry&&!spaceVersion.body.products.some(m=>parsed.path===m.path||parsed.path.startsWith(m.path+'/')))return {answer:errorAnswer('get_nodes',[unavailable()])};
  const notRead=(count:number|undefined):string=>count?`. ${count} more grounds cannot be read by this account`:'';
  const spaceNote=spaceEntry?`This entry is ${spaceEntry.row.status}`+(spaceEntry.grounds_withdrawn.length||spaceEntry.grounds_withdrawn_hidden_count?', and its grounds were withdrawn':'')+notRead(spaceEntry.grounds_withdrawn_hidden_count)+(spaceEntry.body.grounds.length?'. Its quotations and paths were checked':'. It names no grounds, so nothing of it was checked'):null;
  const recordView=parsed.scheme==='rec'?await deps.records.store.get(parsed.record):null;
  const resultView=recordView?.kind==='validation_result'&&deps.runs.resultState?await deps.runs.resultState(call.principal,recordView.body as import('../../contracts/src/validation.ts').ValidationResult):null;
  const groundsNote=resultView?.grounds_withdrawn?.length||resultView?.grounds_withdrawn_hidden_count?`The grounds of this result were withdrawn${notRead(resultView?.grounds_withdrawn_hidden_count)}`:null;
  const feedingNote=feedingState?.validity==='invalid'?`What this record rests on no longer holds. The records of the withdrawal: ${feedingState.retractions.join(', ')}`:null;
  const notes=[groundsNote,result.note,contributionNote,spaceNote,feedingNote].filter((note):note is string=>Boolean(note));
  const derivedNote=notes.length>1?notes.map(said).join('. '):notes[0];
  const content = {
    reference: result.reference,
    read_tier: result.readTier,
    readable: result.readable,
    ...(result.readable && result.text !== null && result.readTier === 'model_readable' ? { text: result.text } : {}),
    ...(parsed.scheme === 'src' ? { sha256: parsed.sha256 } : {}),
    ...(result.summary!==null||feedingState||spaceEntry||groundsNote?{structure:{...result.summary,...(groundsNote?{grounds_withdrawn:resultView?.grounds_withdrawn,...(resultView?.grounds_withdrawn_hidden_count?{grounds_withdrawn_hidden_count:resultView.grounds_withdrawn_hidden_count}:{})}:{}),...(feedingState?{feeding_state:feedingState}:{}),...(spaceEntry?{entry_status:spaceEntry.row.status,grounds:spaceEntry.body.grounds,grounds_withdrawn:spaceEntry.grounds_withdrawn,...(spaceEntry.grounds_withdrawn_hidden_count?{grounds_withdrawn_hidden_count:spaceEntry.grounds_withdrawn_hidden_count}:{}),data:spaceEntry.body.content.data,applicability:spaceEntry.body.content.applicability,...(spaceEntry.cited_count!==null?{cited_count:spaceEntry.cited_count}:{})}:{})}}:{}),
    ...(derivedNote?{note:derivedNote}:{}),
  };
  return { answer: { call_result: 'ok', errors: [], content,...(feedingReceipt?{feeding_objects:feedingReceipt.objects,feeding_pending:feedingReceipt.pending}:{}) }, text: { cursor } };
}

const HANDLERS: Record<ToolName, { run: Handler; cancellableRead: boolean }> = {
  list_task_packs: { run: listTaskPacks, cancellableRead: true },
  upload_file: { run: uploadFile, cancellableRead: false },
  start_run: { run: startRun, cancellableRead: false },
  get_nodes: { run: getNodes, cancellableRead: false },
  resolve_reference: { run: resolveTool, cancellableRead: true },
  submit_result: { run: submitResult, cancellableRead: false },
};

export function supportsReadCancellation(name: string): boolean {
  return isToolName(name) && HANDLERS[name].cancellableRead;
}

function isToolName(name: string): name is ToolName {
  return Object.hasOwn(HANDLERS, name);
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError: boolean;
}

/** Runs one tool call and returns the MCP result; an answer that violates the output schema throws an internal error instead. */
export async function callTool(deps: ServerDeps, call: ToolCall, name: string, args: Record<string, unknown> | undefined): Promise<ToolResult> {
  if (!DEFINITIONS.has(name) || !isToolName(name)) return callToolWithPermissions(deps,call,name,args);
  try { return await checkTreesOnce(()=>withRequestPermissions(deps.records?.artifacts,call.principal,()=>callToolWithPermissions(deps,call,name,args))); }
  catch (error) {
    if (error instanceof McpError) throw error;
    call.state.callResult = 'error';
    call.context.adminNote(`request permissions: ${describeInternalError(error)}`);
    throw internalError(call.context.traceId);
  }
}

/**
 * The answer for a program: both languages, with the English of every error as the text says it. A submit_result has the statuses of the
 * items in the place of the whole result, which is megabytes for a run of many items, would go out twice in each answer (here and in the
 * text for model reference) and stays readable as the record the answer names.
 */
function forProgram<T extends { errors: ProtocolError[] }>(call: ToolCall, definition: ToolDefinition, both: T, english: readonly ProtocolError[]): T {
  const answer = { ...both, errors: both.errors.map((error, i) => {
    const { message, fix, recommendation_warrant } = english[i]!;
    return { ...error, english: { message, ...(fix === undefined ? {} : { fix }) }, ...(recommendation_warrant === undefined ? {} : { recommendation_warrant }) };
  }) };
  const { result: whole, ...rest } = answer as T & { result?: ValidationResult };
  if (definition.name !== 'submit_result' || whole === undefined) return answer;
  // The record is written by now: whatever goes wrong here, the caller still gets an answer, the whole one.
  let statuses: ReturnType<typeof itemStatusesOf>;
  try { statuses = itemStatusesOf(whole, inEnglish); } catch (error) { call.context.adminNote(`the item statuses of a submit_result answer could not be taken from its result; the whole result was sent: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500)); return answer; }
  const minimal = definition.output.safeParse({ ...rest, item_statuses: statuses });
  if (minimal.success) return minimal.data as T;
  call.context.adminNote(`the minimal answer of submit_result does not conform to its output schema; the whole result was sent: ${minimal.error.issues.slice(0, 5).map((issue) => `${pointerOfPath(issue.path) || '/'} ${issue.message}`).join('; ')}`);
  return answer;
}

async function callToolWithPermissions(deps: ServerDeps, call: ToolCall, name: string, args: Record<string, unknown> | undefined): Promise<ToolResult> {
  const definition = DEFINITIONS.get(name);
  if (definition === undefined || !isToolName(name)) {
    call.state.callResult = 'error';
    throw new McpError(ErrorCode.InvalidParams, `There is no tool “${name.slice(0, 100)}”`);
  }
  let reply: Reply;
  try {
    reply = await HANDLERS[name].run(deps, call, args ?? {});
  } catch (error) {
    call.state.callResult = 'error';
    if (error instanceof McpError) throw error;
    reply = { answer: fromThrown(name, error, call) };
  }
  // The run of this call as it was frozen: what every answer names of it. Not its history, which a run with many hand-ins has megabytes of.
  const feedRun=!call.state.runId?null:deps.runs.runView?await deps.runs.runView(call.principal,call.state.runId):(await deps.runs.getRun(call.principal,call.state.runId))?.run??null;
  if(feedRun&&deps.knowledge.feeding)reply.answer={...reply.answer,feeding_objects:await deps.knowledge.feeding.usages(call.principal,feedRun.run),feeding_pending:await deps.knowledge.feeding.pending(call.principal,feedRun.run),...(feedRun.feeding_offset?{feeding_offset:feedRun.feeding_offset}:{})};
  const checked = definition.output.safeParse({ ...reply.answer, trace: call.context.traceId });
  if (!checked.success) {
    call.state.callResult = 'error';
    const issues = checked.error.issues.slice(0, 10).map((issue) => `${pointerOfPath(issue.path) || '/'} ${issue.message}`);
    call.context.adminNote(`the answer of ${name} does not conform to its output schema and was not sent: ${issues.join('; ')}`);
    throw internalError(call.context.traceId);
  }
  type Told = Answer & { call_result: CallResult; errors: ProtocolError[]; acceptance?: Acceptance };
  // The answer as it was stored and thrown, each Chinese text with its English beside it where it has one, and the same as a model reads it.
  const both = checked.data as Told;
  let value = forModel(both);
  call.state.callResult = both.call_result;
  call.state.acceptance = both.acceptance ?? null;
  call.state.errorCode = both.call_result === 'error' ? (both.errors[0]?.code ?? null) : null;
  const admin = call.principal.role === 'admin';
  if (value.errors.length > 0) {
    value = { ...value, errors: value.errors.map((error) => {
      const fix = (admin ? adminFix(error) : undefined) ?? error.fix ?? PROTOCOL_CODES[error.code as ProtocolCode]?.english.fix;
      return fix === undefined ? error : { ...error, fix };
    }) };
  }
  if (value.call_result === 'error') {
    const published = PUBLISHED.get(name);
    if (published !== undefined) {
      try {
        value = {
          ...value,
          errors: await escalateProtocolErrors({
            callLog: deps.records.callLog,
            userId: call.principal.id,
            tool: name,
            errors: value.errors,
            input: definition.input,
            inputSchema: published.inputSchema,
            runId: call.state.runId,
            visibleValues: args && Object.keys(args).length > 0 ? new Map(Object.entries(args)) : undefined,
          }),
        };
      } catch (error) {
        call.context.adminNote(`refusal escalation skipped: ${describeError(error)}`);
      }
    }
  }
  const context: TextContext = { ...forModel(reply.text), items: feedRun?.items, caller: { role: admin ? 'admin' : 'user' } };
  let text: string;
  try {
    text = toolText(name, value, context);
  } catch (error) {
    // A valid answer (a run or a result may already be stored) is never lost to its text: a fixed one, the reason noted.
    call.context.adminNote(`the text of the ${name} answer could not be laid out: ${describeError(error)}`);
    text = FALLBACK_TEXT;
  }
  if (call.context.returnMinimal === true) value = forProgram(call, definition, both, value.errors);
  return {
    content: [
      { type: 'text', text },
      // The packs' own tools read the answer of a hand-in from this block, whole.
      { type: 'text', text: modelReferencesText(value, context, name === 'submit_result' ? '' : text, call.context.returnMinimal) },
    ],
    structuredContent: value,
    isError: value.call_result === 'error',
  };
}
