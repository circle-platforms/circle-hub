import { schema as packSchema } from './schema.ts';
import { isRecord } from './text.ts';

/** What the recomposer is told of a record that does not have the declared shape. Only its self-check says this, so it is English alone. */
export interface ShapeIssue {
  pointer: string;
  found: string;
  expected: string;
}

const MAX_ISSUES = 20;
const TYPE_LABEL: Readonly<Record<string, string>> = { object: 'an object', array: 'an array', string: 'a string', integer: 'an integer', number: 'a number', boolean: 'a boolean', null: 'null' };
const ANY = 'a value of the declared shape';

const kindOf = (value: unknown): string =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' : typeof value === 'number' ? (Number.isInteger(value) ? 'integer' : 'number') : typeof value;
const show = (value: unknown): string => {
  const text = JSON.stringify(value);
  if (text === undefined) return 'nothing';
  return [...text].length > 60 ? `${[...text].slice(0, 57).join('')}…` : text;
};
const fits = (type: unknown, value: unknown): boolean => type === 'number' ? typeof value === 'number' && Number.isFinite(value) : type === 'integer' ? Number.isInteger(value) : kindOf(value) === type;

export function allowed(node: unknown): string {
  if (!isRecord(node)) return ANY;
  if (Array.isArray(node.enum)) return node.enum.map((value) => JSON.stringify(value)).join(' | ');
  if (Object.hasOwn(node, 'const')) return JSON.stringify(node.const);
  if (Array.isArray(node.anyOf)) return node.anyOf.map(allowed).join(' | ');
  const type = typeof node.type === 'string' ? (TYPE_LABEL[node.type] ?? node.type) : ANY;
  if (node.type === 'string' && typeof node.minLength === 'number') return `${type} of at least ${node.minLength} character(s)`;
  if (node.type === 'array' && typeof node.minItems === 'number') return `${type} of at least ${node.minItems} item(s)`;
  return type;
}

function walk(node: unknown, value: unknown, pointer: string, out: ShapeIssue[]): void {
  if (!isRecord(node) || out.length >= MAX_ISSUES) return;
  const at = (found: string, expected: string, where = pointer): void => { out.push({ pointer: where, found, expected }); };
  if (Array.isArray(node.anyOf)) {
    if (!node.anyOf.some((arm) => { const probe: ShapeIssue[] = []; walk(arm, value, pointer, probe); return probe.length === 0; })) at(`got ${show(value)}`, allowed(node));
    return;
  }
  if (Object.hasOwn(node, 'const') && value !== node.const) return at(`got ${show(value)}`, allowed(node));
  if (Array.isArray(node.enum) && !node.enum.includes(value)) return at(`got ${show(value)}`, allowed(node));
  if (node.type === undefined) return;
  if (!fits(node.type, value)) return at(`got ${show(value)} (${TYPE_LABEL[kindOf(value)] ?? kindOf(value)})`, allowed(node));
  if (node.type === 'object' && isRecord(value)) {
    const properties = isRecord(node.properties) ? node.properties : {};
    for (const key of Array.isArray(node.required) ? node.required : []) if (typeof key === 'string' && !Object.hasOwn(value, key)) at('missing', allowed(properties[key]), `${pointer}/${key}`);
    for (const [key, child] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) walk(properties[key], child, `${pointer}/${key}`, out);
      else if (node.additionalProperties === false) at('unknown field', `only ${Object.keys(properties).join(', ')}`, `${pointer}/${key}`);
      else if (isRecord(node.additionalProperties)) walk(node.additionalProperties, child, `${pointer}/${key}`, out);
    }
  } else if (node.type === 'array' && Array.isArray(value)) {
    if (typeof node.minItems === 'number' && value.length < node.minItems) at(`${value.length} item(s)`, `at least ${node.minItems}`);
    if (typeof node.maxItems === 'number' && value.length > node.maxItems) at(`${value.length} items`, `at most ${node.maxItems}`);
    if (node.items !== undefined) value.forEach((child, index) => walk(node.items, child, `${pointer}/${index}`, out));
  } else if (node.type === 'string' && typeof value === 'string') {
    const length = [...value].length;
    if (typeof node.minLength === 'number' && length < node.minLength) at(`got ${show(value)}`, `at least ${node.minLength} character(s)`);
    if (typeof node.maxLength === 'number' && length > node.maxLength) at(`${length} characters`, `at most ${node.maxLength}`);
    if (typeof node.pattern === 'string' && !new RegExp(node.pattern, 'u').test(value)) at(`got ${show(value)}`, `a match of ${node.pattern}`);
  } else if ((node.type === 'integer' || node.type === 'number') && typeof value === 'number') {
    if (typeof node.minimum === 'number' && value < node.minimum) at(`got ${value}`, `at least ${node.minimum}`);
    if (typeof node.maximum === 'number' && value > node.maximum) at(`got ${value}`, `at most ${node.maximum}`);
  }
}

export function shapeIssues(shape: unknown, value: unknown): ShapeIssue[] {
  if (packSchema(shape).safeParse(value).success) return [];
  const out: ShapeIssue[] = [];
  walk(shape, value, '', out);
  if (out.length === 0) out.push({ pointer: '', found: 'the record as a whole does not have the declared shape', expected: 'the shape of slots.schema.json' });
  return out;
}
