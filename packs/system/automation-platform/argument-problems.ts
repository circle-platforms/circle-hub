// What is wrong with an argument a tool was called with, in words the caller can act on: every problem with the JSON Pointer
// of its field. A refusal that only says the argument does not match leaves a model guessing at the shape, call after call.
//
// Nothing the caller sent is repeated except the names of fields, cut at 64 characters: the Hub keeps the text of a refusal in its call log,
// and a value written into the wrong field may be one that must not be kept. What is said of a value is its kind.
import { z } from 'zod';
import { formatCallErrorEnglish } from '../../../contracts/generated/protocol.ts';
import { countOf } from '../../../contracts/src/english.ts';

export interface ArgumentProblem {
  /** JSON Pointer from the root of the tool's arguments, for example /inventory/devices/0/interfaces. */
  path: string;
  message: string;
}

const TYPE_LABEL: Record<string, string> = { string: 'a string', number: 'a number', int: 'an integer', boolean: 'true or false', array: 'a list', object: 'an object', record: 'an object' };
const MAX_FIELD_NAME = 64;
/** A name longer than the bound is cut and marked, so two names that begin alike are seen to be cut, not taken for one. */
const nameOf = (key: PropertyKey): string => { const name = String(key); return name.length > MAX_FIELD_NAME ? `${name.slice(0, MAX_FIELD_NAME)}…` : name; };
const pointerOf = (path: readonly PropertyKey[]): string => path.map((key) => `/${nameOf(key).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
/** What the schema itself allows: its own words, never the caller's. */
const allowed = (value: unknown): string => JSON.stringify(value) ?? String(value);
/** The kind of what was given, in place of the value. */
const kindOf = (value: unknown): string => (value === null ? 'null' : Array.isArray(value) ? 'a list' : TYPE_LABEL[typeof value] ?? typeof value);

function valueAt(input: unknown, path: readonly PropertyKey[]): unknown {
  let current = input;
  for (const key of path) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

function bound(issue: { origin?: string; minimum?: unknown; maximum?: unknown }, least: boolean): string {
  const limit = least ? issue.minimum : issue.maximum;
  const unit = issue.origin === 'string' ? 'character' : issue.origin === 'array' || issue.origin === 'set' ? 'item' : null;
  return `must ${unit === null ? 'be' : 'have'} ${least ? 'at least' : 'at most'} ${unit === null ? String(limit) : countOf(Number(limit), unit)}`;
}

/** The problems of a failed parse of `input`, in the order the schema met them; `root` is the pointer of `input` in the arguments. */
export function argumentProblems(error: z.ZodError, input: unknown, root = ''): ArgumentProblem[] {
  const problems: ArgumentProblem[] = [];
  for (const issue of error.issues) {
    const path = `${root}${pointerOf(issue.path)}`;
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) problems.push({ path: `${path}${pointerOf([key])}`, message: 'is not a field of this tool: remove it' });
    } else if (issue.code === 'invalid_type') {
      const given = valueAt(input, issue.path);
      const wanted = TYPE_LABEL[issue.expected] ?? issue.expected;
      problems.push({ path, message: given === undefined ? `is required and was not given (${wanted})` : `must be ${wanted}, and ${kindOf(given)} was given` });
    } else if (issue.code === 'invalid_value') {
      problems.push({ path, message: `must be ${issue.values.map(allowed).join(' or ')}${valueAt(input, issue.path) === undefined ? ', and was not given' : ''}` });
    } else if (issue.code === 'too_small') {
      problems.push({ path, message: bound(issue, true) });
    } else if (issue.code === 'too_big') {
      problems.push({ path, message: bound(issue, false) });
    } else {
      problems.push({ path, message: 'does not fit what the inputSchema says of this field' });
    }
  }
  return problems;
}

/** How many problems the text of one refusal names, and how many its data lists; the rest are counted. */
const MAX_NAMED = 8;
const MAX_LISTED = 100;

/**
 * One refusal for the argument `argument` of a tool ('' when what was parsed is the arguments themselves): invalid parameters, and every
 * problem by its field up to a bound.
 */
export function argumentRefusal(argument: string, error: z.ZodError, input: unknown): { ok: false; code: 'invalid_parameters'; text: string; data: { problems: ArgumentProblem[]; problems_total: number } } {
  const problems = argumentProblems(error, input, argument === '' ? '' : pointerOf([argument]));
  const named = problems.slice(0, MAX_NAMED).map((problem) => `${problem.path} ${problem.message}`).join('; ');
  const more = problems.length > MAX_NAMED ? `; and ${problems.length - MAX_NAMED} more` : '';
  return { ok: false, code: 'invalid_parameters', text: formatCallErrorEnglish('invalid_parameters', `${named}${more}`), data: { problems: problems.slice(0, MAX_LISTED), problems_total: problems.length } };
}

/** The JSON Schema of an argument as tools/list publishes it: the one the call is parsed with. */
export function publishedSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...shape } = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>;
  return shape;
}
