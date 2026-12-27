// Codex shows its model the parameters of an MCP tool without a word about them when the input schema is too large: it cleans the schema, and while
// the rest is over a limit it takes parts out, every `description` first, then the definitions, what lies deeper than three levels and the choices.
// The limit and the clean-up are those of Codex 0.179.0 (DEFAULT_COMPACT_TOOL_SCHEMA_BYTES and sanitize_json_schema), read from its source:
//   https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/tools/src/json_schema/compaction.rs
//   https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/tools/src/json_schema.rs
// They are internal to Codex. When Codex changes them, this file follows. `node .github/checks/tool-input-size.ts` prints the size of each tool.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS_PATH, parseToolsJson } from './tool-input-stability.ts';

/** Bytes of UTF-8 of the cleaned schema as compact JSON. */
export const CODEX_MAX_BYTES = 5_000;

/** The tools that stay over the limit with their descriptions, each with the reason. Without them they still have to fit. */
const OVER: Readonly<Record<string, string>> = {
  submit_result: 'its descriptions say which references may be a ground and when a field may be left out; Codex drops the patterns, so the model would read these rules nowhere else',
};

type Schema = Record<string, unknown>;
const isSchema = (value: unknown): value is Schema => value !== null && typeof value === 'object' && !Array.isArray(value);
const TYPES = new Set(['string', 'number', 'boolean', 'integer', 'object', 'array', 'null']);
const CHOICES = ['anyOf', 'oneOf', 'allOf'];
const TABLES = ['$defs', 'definitions'];
/** What Codex keeps of a schema besides its subschemas. */
const KEPT = ['$ref', 'description', 'enum', 'minItems', 'required'];
const NUMERIC = ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf'];

/** The type a schema without one gets from its other members, or null when nothing tells. */
function impliedType(schema: Schema): string | null {
  const has = (...keys: string[]): boolean => keys.some((key) => Object.hasOwn(schema, key));
  return has('properties', 'required', 'additionalProperties') ? 'object' : has('items', 'prefixItems') ? 'array' : has('enum', 'const', 'format') ? 'string' : has(...NUMERIC) ? 'number' : null;
}

function cleaned(value: unknown): Schema {
  if (!isSchema(value)) return { type: 'string' };
  const table = (schemas: unknown): Schema => Object.fromEntries(Object.entries(isSchema(schemas) ? schemas : {}).map(([name, schema]) => [name, cleaned(schema)]));
  const declared = (Array.isArray(value.type) ? value.type : [value.type]).filter((type) => TYPES.has(type as string));
  const open = declared.length === 0 && ['$ref', ...CHOICES].some((key) => Object.hasOwn(value, key)), implied = open ? null : impliedType(value);
  if (declared.length === 0 && !open && implied === null) return {};
  const types = declared.length > 0 ? declared : implied === null ? [] : [implied], out: Schema = {};
  for (const key of KEPT) if (Object.hasOwn(value, key)) out[key] = value[key];
  if (Object.hasOwn(value, 'const')) out.enum = [value.const];
  if (types.length > 0) out.type = types.length === 1 ? types[0] : types;
  if (Object.hasOwn(value, 'properties') || types.includes('object')) out.properties = table(value.properties);
  if (Object.hasOwn(value, 'items') || types.includes('array')) out.items = cleaned(value.items);
  if (Object.hasOwn(value, 'additionalProperties')) out.additionalProperties = typeof value.additionalProperties === 'boolean' ? value.additionalProperties : cleaned(value.additionalProperties);
  for (const key of CHOICES) if (Array.isArray(value[key])) out[key] = value[key].map(cleaned);
  for (const key of TABLES) if (isSchema(value[key])) out[key] = table(value[key]);
  return out;
}

/** The names of the root definitions that a part of a schema refers to. */
const referredTo = (part: unknown): string[] => [...JSON.stringify(part).matchAll(/"\$ref":"#\/(?:\$defs|definitions)\/([^"/]+)/g)].map((match) => match[1]!);

/** An input schema as Codex sends it to its model while it is within the limit: cleaned, with the definitions that something refers to. */
export function asCodexSends(inputSchema: unknown): Schema {
  const schema = cleaned(inputSchema), tables = TABLES.filter((key) => isSchema(schema[key]));
  const definitions: Schema = Object.assign({}, ...tables.map((key) => schema[key]));
  const used = new Set<string>(), pending = referredTo({ ...schema, $defs: undefined, definitions: undefined });
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) if (!used.has(name) && used.add(name)) pending.push(...referredTo(definitions[name] ?? null));
  for (const key of tables) {
    const kept = Object.entries(schema[key] as Schema).filter(([name]) => used.has(name));
    if (kept.length > 0) schema[key] = Object.fromEntries(kept); else delete schema[key];
  }
  return schema;
}

/** The same without its descriptions, which is what Codex sends of a schema over the limit. */
function undescribed(schema: Schema): Schema {
  const inTable = (table: unknown): Schema => Object.fromEntries(Object.entries(table as Schema).map(([name, child]) => [name, undescribed(child as Schema)]));
  return Object.fromEntries(Object.entries(schema).filter(([key]) => key !== 'description').map(([key, value]) => [key,
    key === 'properties' || TABLES.includes(key) ? inTable(value) : CHOICES.includes(key) ? (value as Schema[]).map(undescribed) : (key === 'items' || key === 'additionalProperties') && isSchema(value) ? undescribed(value) : value]));
}

const bytesOf = (schema: Schema): number => Buffer.byteLength(JSON.stringify(schema));

export function toolInputSizeProblems(tools: readonly Record<string, unknown>[]): string[] {
  return tools.flatMap((tool) => {
    const name = String(tool.name), schema = asCodexSends(tool.inputSchema), bytes = bytesOf(schema), bare = bytesOf(undescribed(schema));
    if (bare > CODEX_MAX_BYTES) return [`工具 ${name} 的输入格式去掉全部说明以后仍有 ${bare} 字节，超过 Codex 的上限 ${CODEX_MAX_BYTES}：Codex 会接着删掉定义、第三层以下的字段和几选一的写法。`];
    if (bytes > CODEX_MAX_BYTES && OVER[name] === undefined) return [`工具 ${name} 的输入格式按 Codex 的算法有 ${bytes} 字节，超过上限 ${CODEX_MAX_BYTES}：Codex 会删掉它的全部参数说明。请压短说了两遍的说明。`];
    if (bytes <= CODEX_MAX_BYTES && OVER[name] !== undefined) return [`工具 ${name} 的输入格式已经在上限以内（${bytes} 字节），请从 tool-input-size.ts 的 OVER 里去掉它。`];
    return [];
  });
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const tools = parseToolsJson(JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', TOOLS_PATH), 'utf8')));
  if (typeof tools === 'string') throw new Error(tools);
  for (const tool of tools) console.log(`${String(tool.name)}: ${bytesOf(asCodexSends(tool.inputSchema))} / ${CODEX_MAX_BYTES} 字节`);
  const problems = toolInputSizeProblems(tools);
  for (const line of problems) console.error(line);
  process.exit(problems.length === 0 ? 0 : 1);
}
