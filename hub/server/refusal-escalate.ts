import type { z } from 'zod';
import type { ProtocolError } from '../../contracts/src/common.ts';
import type { CallLog } from '../records/api.ts';
import { callErrorCategoryOf, isPackScopedCode, type CallErrorCategory } from './error-reasons.ts';

export { isPackScopedCode } from './error-reasons.ts';

export const ESCALATION_WINDOW_MS = 60 * 60 * 1000;
export const REFUSAL_ESCALATION_WARRANT = 'refusal-escalate@1';
export function isEscalatedError(error: ProtocolError): boolean {
  return error.recommendation_warrant === REFUSAL_ESCALATION_WARRANT;
}


const SKIP_CODES = new Set([
  'SOURCE_UNAVAILABLE',
  'INTERNAL_ERROR',
  'INTERNAL',
  'CANCELLED',
  'CANCELED',
  'REQUEST_CANCELLED',
  'REQUEST_CANCELED',
]);

export type EscalationIdentity = {
  path?: string;
  objectKey?: string;
  requestDigest?: string;
};

export function escalationIdentityOf(
  errorCode: string,
  parts: { path?: string | null; objectKey?: string | null; requestDigest?: string | null },
): EscalationIdentity | null {
  const category = callErrorCategoryOf(errorCode);
  if (category === null) return null;
  if (category === 'invalid_parameters') {
    if (typeof parts.path === 'string' && parts.path.length > 0) return { path: parts.path };
    return null;
  }
  if (typeof parts.objectKey === 'string' && parts.objectKey.length > 0) return { objectKey: parts.objectKey };
  if (typeof parts.requestDigest === 'string' && parts.requestDigest.length > 0) {
    return { requestDigest: parts.requestDigest };
  }
  return null;
}

const USELESS_WHOLE_TOOL_EXAMPLE_PATH = /^\/items(\/|$)/;
const EXAMPLE_JSON_MAX_CHARS = 800;

export function exampleUsefulForPath(path: string | null | undefined, exampleJson: string | null): boolean {
  if (exampleJson === null) return false;
  if (exampleJson.length > EXAMPLE_JSON_MAX_CHARS) return false;
  if (typeof path === 'string' && USELESS_WHOLE_TOOL_EXAMPLE_PATH.test(path)) return false;
  return true;
}

export type EscalationTier = 1 | 2 | 3;

export interface EscalationParts {
  occurrence: number;
  tier: EscalationTier;
  countLabel: string;
  exampleJson: string | null;
  categoryClose: string | null;
  fixSuffix: string | null;
}

export function countsTowardEscalation(code: string | null | undefined): boolean {
  if (typeof code !== 'string' || code.length === 0) return false;
  return !SKIP_CODES.has(code) && callErrorCategoryOf(code) !== null;
}

export function escalationTier(occurrence: number): EscalationTier {
  if (occurrence <= 1) return 1;
  if (occurrence === 2) return 2;
  return 3;
}

export function countLabelOf(occurrence: number): string {
  return `The same error has come ${occurrence} times within an hour`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A text that can stand for the one the caller has to give; undefined where none can: the content of a file has no placeholder. */
function stringPlaceholder(schema: Record<string, unknown>): string | undefined {
  if (schema.contentEncoding === 'base64') return undefined;
  if (typeof schema.pattern === 'string') {
    if (schema.pattern.includes('run_')) return 'run_01h2x3y4z5a6b7c8d9e0f1g2h3';
    if (/\[0-9a-f\]\{64\}/.test(schema.pattern)) return 'a'.repeat(64);
  }
  return '<value>';
}

export function candidateFromInputSchema(schema: unknown, visibleValues?: ReadonlyMap<string, unknown>): unknown {
  if (!isRecord(schema)) return undefined;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (Object.hasOwn(schema, 'const')) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (Object.hasOwn(schema, 'default')) return schema.default;
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) {
    for (const branch of schema.oneOf) {
      const value = candidateFromInputSchema(branch, visibleValues);
      if (value !== undefined) return value;
    }
  }
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) {
    for (const branch of schema.anyOf) {
      const value = candidateFromInputSchema(branch, visibleValues);
      if (value !== undefined) return value;
    }
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type !== undefined ? [schema.type] : [];
  if (types.includes('object') || schema.properties !== undefined) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const required = Array.isArray(schema.required) ? schema.required.filter((key): key is string => typeof key === 'string') : [];
    const out: Record<string, unknown> = {};
    for (const key of required) {
      const visible = visibleValues?.get(key);
      if (visible !== undefined) {
        out[key] = visible;
        continue;
      }
      const value = candidateFromInputSchema(properties[key], visibleValues);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (types.includes('array')) return [];
  if (types.includes('boolean')) return false;
  if (types.includes('integer') || types.includes('number')) {
    return typeof schema.minimum === 'number' ? schema.minimum : 0;
  }
  if (types.includes('string') || types.length === 0) {
    return stringPlaceholder(schema);
  }
  return undefined;
}

function refineCandidates(schema: unknown, base: unknown, visibleValues?: ReadonlyMap<string, unknown>): unknown[] {
  if (!isRecord(schema) || !isRecord(schema.properties)) return [];
  const properties = schema.properties;
  const out: unknown[] = [];
  for (const [key, prop] of Object.entries(properties)) {
    const visible = visibleValues?.get(key);
    const value = visible !== undefined ? visible : candidateFromInputSchema(prop, visibleValues);
    if (value === undefined) continue;
    out.push({ ...(isRecord(base) ? base : {}), [key]: value });
  }
  if (isRecord(base) && typeof base.text === 'string') {
    if (properties.root !== undefined) {
      const root = candidateFromInputSchema(properties.root, visibleValues);
      if (root !== undefined) out.push({ ...base, root });
    }
    if (properties.run !== undefined) {
      const run = candidateFromInputSchema(properties.run, visibleValues);
      if (run !== undefined) out.push({ ...base, run });
    }
  }
  return out;
}

export function examplePassesInput(
  example: unknown,
  input: z.ZodType,
): example is Record<string, unknown> | unknown[] | string | number | boolean | null {
  return input.safeParse(example).success;
}

export function checkedExampleFromInputSchema(
  inputSchema: Record<string, unknown>,
  input: z.ZodType,
  visibleValues?: ReadonlyMap<string, unknown>,
): string | null {
  const base = candidateFromInputSchema(inputSchema, visibleValues);
  const refined = refineCandidates(inputSchema, base, visibleValues);
  const hintKeys = visibleValues && visibleValues.size > 0 ? [...visibleValues.keys()] : [];
  const preferredPlaceholders: unknown[] = [];
  if (hintKeys.length > 0 && isRecord(inputSchema.properties)) {
    const properties = inputSchema.properties;
    for (const key of hintKeys) {
      if (!Object.hasOwn(properties, key)) continue;
      const value = candidateFromInputSchema(properties[key], visibleValues);
      if (value === undefined) continue;
      preferredPlaceholders.push({ ...(isRecord(base) ? base : {}), [key]: value });
    }
  }
  const preferred: unknown[] = [];
  const rest: unknown[] = [];
  const hints = new Set(hintKeys);
  for (const candidate of refined) {
    if (hints.size > 0 && isRecord(candidate) && hintKeys.some((key) => Object.hasOwn(candidate, key))) {
      preferred.push(candidate);
    } else {
      rest.push(candidate);
    }
  }
  // A call without any of the parameters that the caller gave does something else, so it is no example of the call he meant.
  const tried: unknown[] = [...preferredPlaceholders, ...preferred, base, ...(hints.size > 0 ? [] : rest)];
  for (const candidate of tried) {
    if (candidate === undefined) continue;
    if (examplePassesInput(candidate, input)) return JSON.stringify(candidate);
  }
  return null;
}

export function checkedPackDeclaredExample(declared: unknown, input: z.ZodType): string | null {
  if (declared === undefined || declared === null) return null;
  return examplePassesInput(declared, input) ? JSON.stringify(declared) : null;
}

export function categoryCloseOf(category: CallErrorCategory | null, retryAfterSeconds?: number): string | null {
  if (category === null) return null;
  switch (category) {
    case 'invalid_parameters':
      return 'The same call will fail again. If a changed call is refused too, stop and report this error to the user';
    case 'permission_denied':
      return 'The same call will fail again until the right is given. Stop and report it to the user';
    case 'not_found':
      return 'The same call will fail again. Check the name or the number. If it is right, stop and report to the user that the object was not found';
    case 'occupied':
      return 'Repeating the call does not free it. Report to the user what holds it';
    case 'temporarily_unavailable':
      return typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
        ? `Wait ${retryAfterSeconds} seconds and repeat the call once. If it fails again, stop and report it to the user`
        : 'It is not known when a repeat can succeed. Stop and report it to the user';
  }
}

export function buildEscalation(options: {
  occurrence: number;
  exampleJson: string | null;
  category?: CallErrorCategory | null;
  retryAfterSeconds?: number;
}): EscalationParts {
  const occurrence = Math.max(1, Math.floor(options.occurrence));
  const tier = escalationTier(occurrence);
  const countLabel = countLabelOf(occurrence);
  const exampleJson = options.exampleJson;
  if (tier === 1) {
    return { occurrence, tier, countLabel, exampleJson: null, categoryClose: null, fixSuffix: null };
  }
  const sentences: string[] = [countLabel];
  if (exampleJson !== null) sentences.push(`A call of the right form, with placeholders: ${exampleJson}`);
  let categoryClose: string | null = null;
  if (tier >= 3 && !(options.category === 'invalid_parameters' && exampleJson === null)) {
    categoryClose = categoryCloseOf(options.category ?? null, options.retryAfterSeconds);
    if (categoryClose !== null) sentences.push(categoryClose);
  }
  return {
    occurrence,
    tier,
    countLabel,
    exampleJson,
    categoryClose,
    fixSuffix: `${sentences.join('. ')}.`,
  };
}

export function withEscalatedFix(error: ProtocolError, parts: EscalationParts): ProtocolError {
  if (parts.fixSuffix === null || isEscalatedError(error)) return error;
  // A step that the error states already is not told a second time.
  const step = error.fix?.trim() ?? '', base = error.message.includes(step) ? '' : step;
  const head = base === '' || /[.!?…”]$/.test(base) ? base : `${base}.`;
  return { ...error, recommendation_warrant: REFUSAL_ESCALATION_WARRANT, fix: `${head} ${parts.fixSuffix}`.trim() };
}

export async function occurrenceOf(options: {
  callLog: Pick<CallLog, 'countRecentErrors'> | null | undefined;
  userId: string | null | undefined;
  tool: string;
  errorCode: string;
  runId?: string | null;
  path?: string | null;
  objectKey?: string | null;
  requestDigest?: string | null;
  now?: Date;
}): Promise<number | null> {
  if (!countsTowardEscalation(options.errorCode)) return null;
  if (typeof options.userId !== 'string' || options.userId.length === 0) return null;
  const callLog = options.callLog;
  if (callLog?.countRecentErrors === undefined) return null;
  const identity = escalationIdentityOf(options.errorCode, {
    path: options.path,
    objectKey: options.objectKey,
    requestDigest: options.requestDigest,
  });
  if (identity === null) return null;
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - ESCALATION_WINDOW_MS).toISOString();
  const query: {
    userId: string;
    tool: string;
    errorCode: string;
    since: string;
    path?: string;
    objectKey?: string;
    requestDigest?: string;
  } = {
    userId: options.userId,
    tool: options.tool,
    errorCode: options.errorCode,
    since,
    ...identity,
  };
  const prior = await callLog.countRecentErrors(query);
  return prior + 1;
}

export async function escalateProtocolErrors(options: {
  callLog: Pick<CallLog, 'countRecentErrors'> | null | undefined;
  userId: string | null | undefined;
  tool: string;
  errors: ProtocolError[];
  input: z.ZodType;
  inputSchema: Record<string, unknown>;
  packDeclaredExample?: unknown;
  visibleValues?: ReadonlyMap<string, unknown>;
  runId?: string | null;
  objectKey?: string | null;
  requestDigest?: string | null;
  now?: Date;
  retryAfterSeconds?: number;
}): Promise<ProtocolError[]> {
  if (options.errors.length === 0) return options.errors;
  const schemaExample = checkedExampleFromInputSchema(options.inputSchema, options.input, options.visibleValues);
  const out: ProtocolError[] = [];
  for (const error of options.errors) {
    const occurrence = await occurrenceOf({
      callLog: options.callLog,
      userId: options.userId,
      tool: options.tool,
      errorCode: error.code,
      runId: options.runId,
      path: error.path,
      objectKey: options.objectKey,
      requestDigest: options.requestDigest,
      now: options.now,
    });
    if (occurrence === null) {
      out.push(error);
      continue;
    }
    const category = callErrorCategoryOf(error.code);
    const rawExample = isPackScopedCode(error.code)
      ? checkedPackDeclaredExample(options.packDeclaredExample, options.input)
      : schemaExample;
    const exampleJson = exampleUsefulForPath(error.path, rawExample) ? rawExample : null;
    out.push(
      withEscalatedFix(
        error,
        buildEscalation({
          occurrence,
          exampleJson,
          category,
          retryAfterSeconds: options.retryAfterSeconds,
        }),
      ),
    );
  }
  return out;
}
