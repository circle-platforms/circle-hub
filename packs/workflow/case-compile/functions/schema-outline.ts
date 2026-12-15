import { isRecord } from './text.ts';
import { TARGET, labelOf } from './generated/vocabulary.ts';

const scalar = (schema: Record<string, unknown>): string => {
  if ('const' in schema) return `fixed as ${JSON.stringify(schema.const)}`;
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(' | ');
  const type = Array.isArray(schema.type) ? schema.type.join(' | ') : typeof schema.type === 'string' ? schema.type : '';
  const limits: string[] = [];
  if (typeof schema.minLength === 'number' && schema.minLength > 0) limits.push(schema.minLength === 1 ? 'non-empty' : `at least ${schema.minLength} characters`);
  if (typeof schema.maxLength === 'number') limits.push(`at most ${schema.maxLength} characters`);
  if (typeof schema.pattern === 'string') limits.push(`matches /${schema.pattern}/`);
  if (typeof schema.minimum === 'number' || typeof schema.maximum === 'number') limits.push(`${typeof schema.minimum === 'number' ? schema.minimum : ''}..${typeof schema.maximum === 'number' && schema.maximum < Number.MAX_SAFE_INTEGER ? schema.maximum : ''}`);
  if (typeof schema.minItems === 'number' && schema.minItems > 0) limits.push(`at least ${schema.minItems} ${schema.minItems === 1 ? 'item' : 'items'}`);
  if (typeof schema.maxItems === 'number') limits.push(`at most ${schema.maxItems} ${schema.maxItems === 1 ? 'item' : 'items'}`);
  return (type || 'any') + (limits.length ? ` (${limits.join(', ')})` : '');
};
const alternatives = (schema: Record<string, unknown>): Record<string, unknown>[] | null => {
  const list = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : null;
  return list && list.every(isRecord) ? (list as Record<string, unknown>[]) : null;
};
const isObject = (schema: Record<string, unknown>): boolean => schema.type === 'object' || isRecord(schema.properties);
const discriminator = (schema: Record<string, unknown>): string | null => {
  const props = isRecord(schema.properties) ? schema.properties : {};
  for (const [key, value] of Object.entries(props)) if (isRecord(value) && 'const' in value) return `${key}=${JSON.stringify(value.const)}`;
  return null;
};

export function schemaOutline(schema: unknown, path = 'data'): string[] {
  const seen = new Map<string, string>();
  const lines: string[] = [];
  const describe = (node: Record<string, unknown>): string => (typeof node.description === 'string' && node.description.trim() ? ` — ${node.description.trim().replace(/\s+/g, ' ')}` : '');
  const walk = (node: unknown, at: string, indent: string, head: string): void => {
    if (!isRecord(node)) { lines.push(`${indent}${head}any`); return; }
    if (head && !head.startsWith('·')) {
      const whole = head + JSON.stringify(node);
      const first = whole.length > 50 ? seen.get(whole) : undefined;
      if (first) { lines.push(`${indent}${head}same as ${first}`); return; }
      if (whole.length > 50) seen.set(whole, at);
    }
    const options = alternatives(node);
    if (options) {
      if (options.every((option) => !isObject(option) && option.type !== 'array')) { lines.push(`${indent}${head}${options.map(scalar).join(' | ')}${describe(node)}`); return; }
      lines.push(`${indent}${head}one of${describe(node)}`);
      options.forEach((option, index) => walk(option, `${at} (${discriminator(option) ?? `shape ${index + 1}`})`, indent + '  ', `· ${discriminator(option) ?? `shape ${index + 1}`}: `));
      return;
    }
    if (node.type === 'array') {
      const items = node.items;
      const bounds = scalar({ minItems: node.minItems, maxItems: node.maxItems }).replace(/^any/, '');
      if (isRecord(items) && (isObject(items) || alternatives(items) || items.type === 'array')) { lines.push(`${indent}${head}list${bounds}${describe(node)}, each item:`); walk(items, `${at}[]`, indent + '  ', ''); }
      else lines.push(`${indent}${head}list${bounds}, each item ${isRecord(items) ? scalar(items) : 'any'}${describe(node)}`);
      return;
    }
    if (isObject(node)) {
      const props = isRecord(node.properties) ? node.properties : {};
      const required = new Set(Array.isArray(node.required) ? node.required.filter((key): key is string => typeof key === 'string') : []);
      const extra = node.additionalProperties;
      const key = JSON.stringify({ properties: props, required: [...required].sort(), extra });
      const before = key.length > 400 ? seen.get(key) : undefined;
      if (before) { lines.push(`${indent}${head}object, same shape as ${before}${describe(node)}`); return; }
      if (key.length > 400) seen.set(key, at);
      const open = extra === false ? '' : isRecord(extra) ? `; other keys' values: ${isObject(extra) || alternatives(extra)?.some(isObject) ? 'object' : (alternatives(extra) ?? [extra]).map(scalar).join(' | ')}` : '; other keys allowed';
      if (head || describe(node) || open) lines.push(`${indent}${head}object${open}${describe(node)}${Object.keys(props).length ? ':' : ''}`);
      for (const [name, value] of Object.entries(props)) walk(value, `${at}.${name}`, indent + (head || describe(node) || open ? '  ' : ''), `${name}${required.has(name) ? '*' : ''}: `);
      return;
    }
    lines.push(`${indent}${head}${scalar(node)}${describe(node)}`);
  };
  walk(schema, path, '', '');
  return lines;
}

export function slotsOutline(slots: unknown): string {
  const out: string[] = ['# Plan fields (generated from slots.schema.json; * is required; the text after — is the schema description of the field)', ''];
  if (!isRecord(slots)) return out.join('\n') + '\n';
  for (const scope of TARGET) {
    const group = slots[scope];
    if (!isRecord(group)) continue;
    for (const [name, slot] of Object.entries(group)) {
      if (!isRecord(slot)) continue;
      out.push(`## ${name} slot of ${labelOf('target', scope)}: ${slot.min ?? 0} to ${slot.max ?? 'any number'} statements; the statement data:`);
      out.push(...schemaOutline(slot.data, `${name}.data`), '');
    }
  }
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

/**
 * The field list of plan-ir@1 for the writer: the schema with the notes of tables/plan-ir-notes.json as descriptions. A shared
 * definition that has a title there is written once, in a section of its own, and named where it is used; any other is set in
 * at its use. A note that names no field, and a top-level field without a note, are refused: a field the writer may fill is
 * never listed without what the lowering does with it.
 */
export function planIrOutline(schema: unknown, table: unknown): string {
  if (!isRecord(schema) || !isRecord(schema.properties) || !isRecord(table) || !isRecord(table.notes)) throw new Error('planIrOutline takes the plan-ir schema and the notes table');
  const root = structuredClone(schema) as Record<string, unknown>, defs = isRecord(root.$defs) ? root.$defs : {}, titles = isRecord(table.titles) ? table.titles : {};
  const child = (node: unknown, segment: string): unknown[] => {
    if (!isRecord(node)) return [];
    if (segment === '*') return isRecord(node.additionalProperties) ? [node.additionalProperties] : [];
    const direct = isRecord(node.properties) && isRecord(node.properties[segment]) ? [node.properties[segment]] : [];
    return direct.length ? direct : (alternatives(node) ?? []).flatMap((option) => child(option, segment));
  };
  const resolve = (path: string): Record<string, unknown>[] => {
    let at: unknown[] = [root];
    const segments = path.split('.');
    if (segments[0] === '$defs') { at = isRecord(defs[segments[1] ?? '']) ? [defs[segments[1]!]] : []; segments.splice(0, 2); }
    for (const segment of segments) {
      const list = segment.endsWith('[]'), name = list ? segment.slice(0, -2) : segment;
      at = at.flatMap((node) => child(node, name)).flatMap((node) => (list ? (isRecord(node) && isRecord(node.items) ? [node.items] : []) : [node]));
    }
    return at.filter(isRecord);
  };
  for (const [path, text] of Object.entries(table.notes)) {
    const nodes = resolve(path);
    if (!nodes.length || typeof text !== 'string' || !text.trim()) throw new Error(`plan-ir note ${path} does not match a schema field, or it has no text`);
    for (const node of nodes) node.description = text;
  }
  const bare = Object.entries(root.properties as Record<string, unknown>).filter(([, node]) => !(isRecord(node) && typeof node.description === 'string')).map(([name]) => name);
  if (bare.length) throw new Error(`plan-ir top-level field ${bare.join(', ')} has no note: add it in tables/plan-ir-notes.json`);
  for (const name of Object.keys(titles)) if (!isRecord(defs[name]) || typeof titles[name] !== 'string') throw new Error(`plan-ir notes title a definition that is not there: ${name}`);
  const shown = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(shown);
    if (!isRecord(node)) return node;
    const target = typeof node.$ref === 'string' ? /^#\/\$defs\/([^/]+)$/.exec(node.$ref)?.[1] : undefined;
    if (target !== undefined) {
      if (!isRecord(defs[target])) throw new Error(`plan-ir schema refers to a definition that is not there: ${target}`);
      // A definition with a title is named here and written once below; the note of this use, when it has one, stays with the field.
      if (typeof titles[target] === 'string') return { type: `${titles[target]} (written at the end)`, ...(typeof node.description === 'string' ? { description: node.description } : {}) };
      return { ...(shown(defs[target]) as Record<string, unknown>), ...(typeof node.description === 'string' ? { description: node.description } : {}) };
    }
    const out = Object.fromEntries(Object.entries(node).filter(([key]) => key !== '$defs').map(([key, value]) => [key, shown(value)]));
    // An object of freely named entries is listed as one entry under a placeholder name, so that the fields of an entry are listed too.
    if (out.type === 'object' && !isRecord(out.properties) && isRecord(out.additionalProperties) && isRecord(out.additionalProperties.properties)) return { ...out, properties: { '<name>': out.additionalProperties }, additionalProperties: false };
    return out;
  };
  const out = ['# plan-ir@1 fields (the plan file written at script writing; generated from plan-ir.schema.json and tables/plan-ir-notes.json; * is required; the text after — is the note for that field)', '', ...schemaOutline(shown({ type: 'object', properties: root.properties, required: root.required, additionalProperties: root.additionalProperties }), 'plan-ir')];
  for (const [name, title] of Object.entries(titles)) out.push('', `## ${String(title)}`, ...schemaOutline(shown(defs[name]), name));
  return out.join('\n').replace(/\n+$/, '') + '\n';
}
