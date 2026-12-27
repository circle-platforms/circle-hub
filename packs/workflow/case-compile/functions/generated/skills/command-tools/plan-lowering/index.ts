// Deterministic lowering and literal-leak guard for model-authored execution plan IR (plan-ir@1).
import BASE_IR_SCHEMA from './plan-ir.schema.json' with { type: 'json' };
import { HOST_WIDTH_LINE, HOST_WIDTH_TEXT, hostFileLines, hostFilePathProblem } from './host-file.ts';
import { cellArguments, type PlanScript } from './host-script.ts';

export const PLAN_IR_SCHEMA_VERSION = 'plan-ir@1';
export { BASE_IR_SCHEMA };

export type AddressBindingRole = 'dut_interface' | 'backend_server' | 'client_host' | 'leased_ip' | 'custom';
export type AddressFamily = 'ipv4' | 'ipv6';
export type CleanupMode = 'auto' | 'none' | 'manual';
export interface AddressServiceSelector { proto: 'tcp' | 'udp'; port: number; name?: string; application?: string }
export interface AddressBindingSpec { role: AddressBindingRole; family: AddressFamily; device?: string; subnet?: string; same_subnet_as?: string; exclude_seats?: string[]; literal?: string; author_case_literal?: string; service?: AddressServiceSelector }
export type QuoteLocator = { reference: string; line_range?: [number, number]; span?: [number, number] } | { atom_id: string; span?: [number, number] };
/** A writer may keep a long text in a file beside its plan: from names it. The program that reads the plan puts it in; the lowering reads no file and takes the text only. */
export interface IrHostFile { path: string; content?: string; from?: string }
export interface IrCall { object: string; method: string; args: string[]; keywords: Record<string, string | number>; file?: IrHostFile }
export interface ManualCleanupSpec { step_or_block_id: string; input_register?: string; call: IrCall; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator; reason?: string; rationale?: string }
export interface ModelPlanIr {
  schema: 'plan-ir@1'; item: string; handling: string; reason?: string; text?: string; /** For the next writer of the case: nothing of it is lowered. */ unsettled?: string[];
  address_bindings?: Record<string, AddressBindingSpec>; cleanup_mode?: CleanupMode; manual_cleanup_blocks?: ManualCleanupSpec[]; slot_bindings?: Array<{ slot: string; assertions: string[] }>;
  steps?: Array<{ id?: string; object: string; method: string; args: string[]; keywords: Record<string, string | number>; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator; file?: IrHostFile }>;
  execution_requirements?: Array<{ after: number; expectation: string; criterion: string }>;
  expects?: Array<{ id?: string; op?: 'not_found' | 'equals' | 'found_times' | 'number_before' | 'number_after'; count?: number; min?: number; max?: number; after: number; text?: string; locator: QuoteLocator; basis?: 'model_judgment'; rationale?: string }>;
  blocks?: Array<Record<string, unknown>>; block_context?: { preconditions?: Array<Record<string, unknown>>; causal_links?: Array<Record<string, unknown>>; responders?: Array<Record<string, unknown>> };
  criteria?: Array<Record<string, unknown>>; obligations?: Array<Record<string, unknown>>; scripts?: Array<Omit<PlanScript, 'program'> & { program?: string }>;
}
export interface LoweringPolicy { read_only: string[]; no_undo?: Array<{ command_prefix: string }>; inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives?: string[][] }
export interface LoweringRunnerCleanup { objects: string[]; rules: Array<{ prefixes: string[]; clears?: string[] }> }
export interface LoweringIface { family: AddressFamily; address: string; value: bigint; prefix: number; subnet: string }
export interface LoweringDevice { name: string; type: string; ipv4: LoweringIface[]; ipv6: LoweringIface[] }
export interface LoweringBed { name: string; devices: LoweringDevice[]; services: Array<{ host: string; ip: string; proto: string; port: number; name?: string; application?: string }> }
export interface LoweringLease { key: string; until: string | null; mine?: boolean }
interface Session { id: string; object: string; method: string; segment: string | null; identity: string }
export interface LoweringProfile { execution_contexts?: readonly Session[]; block_model?: boolean; bed: string; seats: Array<{ object: string; device: string; ordinal: number }>; allowed: Array<{ object: string; method: string; parameters: Record<string, string>; unsupplied?: string[] }> }
export interface LoweringContract { enabled: Array<{ object: string; method: string; parameters: Array<{ name: string; kind: string; required: boolean; redacted?: boolean }> }>; block_model?: { operators?: Array<{ op: string }>; relations?: string[]; cell_table_formats?: string[]; cell_methods?: Array<{ object: string; method: string }>; cell_inputs?: boolean; capture_registers?: boolean; output_methods?: Array<{ object: string; method: string; output: string }>; script_methods?: Array<{ object: string; method: string }> } }
type SentCall = Pick<IrCall, 'object' | 'method' | 'args' | 'keywords'>;
export interface CleanupSource { object: string; method: string; line: string; ptr: string; input_register?: string; session?: Session }
export interface PlanLoweringContext {
  knowledgeRoot: string; profileBed: string; profile?: LoweringProfile; bed?: LoweringBed; leases?: readonly LoweringLease[]; now?: string; knowledgeTexts: ReadonlyMap<string, string>;
  atoms?: ReadonlyArray<{ atom_id: string; text: string; reference: string }>; recomposition?: { receipt: string; record_sha256?: string; case_id: string; expected_slots?: string[] };
  policy?: LoweringPolicy | null; runnerCleanup?: LoweringRunnerCleanup | null; catalogPaths?: ReadonlySet<string>;
  /** Whether a device line writes configuration, read from the locked catalog's declared access levels; false makes the line owe no cleanup. Absent: every line outside read_only does. */
  configures?: (line: string, inputRegister?: string) => boolean;
  /** Only live operations are returned, by original pointer. A null inverse is unresolved. */
  /**
   * Of each operation that needs one, its undo command: null where none may be sent. `unread` where the tree gives the line no one command: why, or null where the line
   * matches none. `no_undo` where the line has no one undo command: why, and the first `forms` where the tree has more than one; `needs_none` where this plan needs none for it. `cleared`: also of those that the executor clears by itself.
   */
  requiredInverses?: (operations: readonly CleanupSource[], cleared?: boolean) => ReadonlyMap<string, string | null | { unread: string | null } | { no_undo: string; forms: string[]; needs_none?: boolean }>;
  /** Whether an undo on one device takes back there what one of these made on another one: a pair synchronises it, and no command of the plan shows that. The check of the lowered plan goes by the same. */
  undoesElsewhere?: (operations: readonly CleanupSource[], undo: CleanupSource) => boolean;
  /** Where the case has actions in the global session and in a partition: whether a method is one of the partition. The same line in the two is not the same undo. */
  scopeOf?: (call: { object: string; method: string }) => boolean | undefined;
  /** `answers`: which of these calls, in the order they are sent, answer a question of the device and are no commands. `asks`: the prompt and the answer that the product declares for a command, where the method takes a prompt. The check of the lowered plan goes by the same rules. */
  dialogue?: { answers: (calls: readonly SentCall[]) => ReadonlySet<number>; asks: (object: string, method: string, line: string) => { prompt: Record<string, string>; answer: string } | undefined };
}
export interface PlanLoweringProblem { code: string; pointer: string; message: string }
/**
 * A place in the file a plan was written in. `added` says what the program put the step there in for; a step its writer wrote has none. `made` is the
 * name of the field the program makes from the one that stands there, where a lowered plan has it under another name. `line` is the command of an
 * added step where the file has it nowhere.
 */
export interface WrittenPlace { pointer: string; added?: string; made?: string; line?: string }
export interface LoweredPlanPayload { item: string; handling: string; reason?: string; slots?: { plan: Array<{ text: string; quotes: Array<{ reference: string; text: string }>; data: Record<string, unknown> }> } }

const FORBIDDEN_ROOT_KEYS = ['bucket', 'recomposition', 'scope_root', 'slots', 'replacements', 'fidelity'] as const;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const parseV4 = (text: string): bigint | null => {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part) || (part.length > 1 && part.startsWith('0')) || Number(part) > 255) return null;
    value = (value << 8n) | BigInt(part);
  }
  return value;
};
const parseV6 = (text: string): bigint | null => {
  if (text.includes('.')) {
    const colon = text.lastIndexOf(':'), tail = colon < 0 ? null : parseV4(text.slice(colon + 1));
    if (tail === null) return null;
    text = `${text.slice(0, colon + 1)}${((tail >> 16n) & 0xffffn).toString(16)}:${(tail & 0xffffn).toString(16)}`;
  }
  if (!/^[0-9a-fA-F:]+$/.test(text)) return null;
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const side = (s: string) => (s === '' ? [] : s.split(':').map((g) => (/^[0-9a-fA-F]{1,4}$/.test(g) ? Number(`0x${g}`) : -1)));
  const left = side(halves[0] ?? ''), right = halves.length === 2 ? side(halves[1] ?? '') : [], missing = 8 - left.length - right.length;
  if (left.includes(-1) || right.includes(-1) || missing < 0 || (halves.length === 2 && missing === 0) || (halves.length === 1 && left.length !== 8)) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right].reduce((acc, g) => (acc << 16n) | BigInt(g), 0n);
};
const addressKeyOf = (text: string): { family: AddressFamily; key: string; value: bigint } | null => {
  const v4 = parseV4(text);
  if (v4 !== null) return { family: 'ipv4', key: `ipv4:${v4.toString(16)}`, value: v4 };
  const v6 = parseV6(text);
  if (v6 === null) return null;
  return (v6 >> 32n) === 0xffffn ? { family: 'ipv4', key: `ipv4:${(v6 & 0xffffffffn).toString(16)}`, value: v6 & 0xffffffffn } : { family: 'ipv6', key: `ipv6:${v6.toString(16)}`, value: v6 };
};
/** A subnet by its value: 3ffc::/64 and 3ffc:0:0:0:0:0:0:0/64 are one. Undefined for a text that is none. */
const subnetKeyOf = (text: string): string | undefined => { const [, address, prefix] = /^([^/]+)\/(\d{1,3})$/.exec(text) ?? [], key = address === undefined ? undefined : addressKeyOf(address)?.key; return key === undefined ? undefined : `${key}/${Number(prefix)}`; };
const isRfc3849Literal = (text: string): boolean => { const v6 = parseV6(text); return v6 !== null && (v6 >> 96n) === 0x20010db8n; };
const extractIpTokens = (text: string): string[] => [...text.matchAll(/(?<![0-9a-fA-F:.])((?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)(?![0-9a-fA-F:.])/g)].map((m) => m[1]!).filter(Boolean);
const COMMAND_TOKEN = /'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g;
const splitTokens = (line: string): string[] => {
  COMMAND_TOKEN.lastIndex = 0;
  return [...line.trim().matchAll(COMMAND_TOKEN)].map((m) => m[1] ?? (m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1') : m[3]!));
};
const formatTokens = (tokens: readonly string[]): string => tokens.map((t) => (/[\s"'\\]/.test(t) || t === '' ? `"${t.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"` : t)).join(' ');
const pathFromPrefix = (prefix: string): string[] => prefix.split('/').slice(2).map((s) => decodeURIComponent(s));
/** A command that owes no undo: it only reads, or the product declares that it leaves nothing behind. Both cleanup paths ask this. */
const isReadOnlyCommand = (line: string, policy: LoweringPolicy | null | undefined): boolean => Boolean(policy && [...policy.read_only, ...(policy.no_undo ?? []).map((row) => row.command_prefix)].some((prefix) => { const w = pathFromPrefix(prefix), t = splitTokens(line); return w.length > 0 && t.length >= w.length && w.every((x, i) => t[i] === x); }));
const isRunnerCovered = (cleanup: LoweringRunnerCleanup | null | undefined, object: string, line: string): boolean => Boolean(cleanup?.objects.includes(object) && cleanup.rules.some((r) => r.prefixes.some((p) => line.startsWith(p))));

function bedAddressSet(bed: LoweringBed | undefined, leases: readonly LoweringLease[] = [], now = new Date(0).toISOString()): Set<string> {
  const set = new Set<string>(), add = (ip: string) => { const p = addressKeyOf(ip); if (p) set.add(p.key); };
  if (!bed) return set;
  for (const dev of bed.devices) for (const iface of [...dev.ipv4, ...dev.ipv6]) add(iface.address);
  for (const svc of bed.services) add(svc.ip);
  const prefix = `bed/${bed.name}/ip/`;
  for (const l of leases) if (l.mine === true && (l.until === null || Date.parse(l.until) > Date.parse(now)) && l.key.startsWith(prefix)) add(l.key.slice(prefix.length));
  return set;
}

/** Resolve deterministic inverse command and whether paired sibling forces explicit cleanup even under runnerCleanup. */
export function deriveInverseCommand(line: string, policy: LoweringPolicy | null | undefined, catalogPaths?: ReadonlySet<string>): { command: string; isPaired: boolean } | null {
  const tokens = policy ? splitTokens(line) : [];
  if (!tokens.length || !policy) return null;
  for (const pair of policy.inverse_alternatives ?? []) {
    if (pair.length !== 2) continue;
    for (let i = Math.min(tokens.length - 1, 5); i >= 0; i--) {
      const idx = pair.indexOf(tokens[i]!);
      if (idx < 0) continue;
      const cand = [...tokens]; cand[i] = pair[1 - idx]!;
      if (!catalogPaths || catalogPaths.has('/commands/' + cand.slice(0, i + 1).map(encodeURIComponent).join('/'))) return { command: formatTokens(cand), isPaired: true };
    }
  }
  const matched = policy.inverse_rules.map((rule) => ({ rule, words: pathFromPrefix(rule.source_prefix) })).filter(({ words }) => words.length > 0 && tokens.length >= words.length && words.every((w, i) => tokens[i] === w)).sort((a, b) => b.words.length - a.words.length);
  const best = matched[0];
  if (!best || (matched[1] && matched[1].words.length === best.words.length)) return null;
  const invWords = pathFromPrefix(best.rule.inverse_prefix), rest = tokens.slice(best.words.length);
  return { command: formatTokens([...invWords, ...(best.rule.leading_parameters !== undefined ? rest.slice(0, best.rule.leading_parameters) : rest)]), isPaired: false };
}

/** Specialize a base plan-ir@1 schema with closed call/op/relation/table.format enums for one run. */
export function specializePlanIrSchema(baseSchema: Record<string, unknown>, profile: LoweringProfile, contract: LoweringContract): Record<string, unknown> {
  const out = structuredClone(baseSchema), defs = isRecord(out.$defs) ? out.$defs : (out.$defs = {});
  const cap = contract.block_model;
  const selectors: Record<string, unknown>[] = [];
  const callVariants = profile.allowed.map((allowed) => {
    const entry = contract.enabled.find((e) => e.object === allowed.object && e.method === allowed.method);
    const same = (row: unknown) => isRecord(row) && row.object === allowed.object && row.method === allowed.method;
    if (Array.isArray(cap?.cell_methods) && cap.cell_methods.some(same)) {
      if (!entry || profile.block_model !== true || cap.cell_inputs !== true || cap.capture_registers !== true ||
          !Array.isArray(cap.output_methods) || !cap.output_methods.some(row => same(row) && row.output === 'cell_text')) return null;
      // SELECT_CELL derives its arguments from the table and selector. An author supplies no raw values.
      const cell = { type: 'object', additionalProperties: false, required: ['object', 'method', 'args', 'keywords'], properties: {
        object: { const: allowed.object }, method: { const: allowed.method }, args: { const: [] }, keywords: { const: {} },
      } };
      selectors.push(cell);
      return cell;
    }
    const omitted = new Set(allowed.unsupplied ?? []), kwProps: Record<string, unknown> = {}, requiredKw: string[] = [];
    for (const p of entry?.parameters ?? []) {
      if (omitted.has(p.name) || p.redacted || allowed.parameters[p.name] === 'executor_return' || p.kind === 'positional_only') continue;
      kwProps[p.name] = allowed.parameters[p.name] === 'wait' ? { type: 'integer', minimum: 1 } : { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] };
      if (allowed.parameters[p.name] === 'execution_context') {
        const ids = profile.execution_contexts?.filter(s => s.object === allowed.object && s.method === allowed.method).map(s => s.id) ?? [];
        if (ids.length) kwProps[p.name] = { enum: ids };
        if (ids.length === 1) continue;
      }
      if (p.required && p.kind === 'keyword_only') requiredKw.push(p.name);
    }
    return { type: 'object', additionalProperties: false, required: ['object', 'method', 'args', 'keywords'], properties: { object: { const: allowed.object }, method: { const: allowed.method }, args: { type: 'array', items: { type: 'string' } }, keywords: { type: 'object', additionalProperties: false, properties: kwProps, ...(requiredKw.length ? { required: requiredKw } : {}) }, ...(Object.values(allowed.parameters).includes('host_shell') ? { file: { $ref: '#/$defs/hostFile' } } : {}) } };
  });
  const calls = callVariants.filter(v => v !== null);
  defs.call = calls.length ? { oneOf: calls } : false;
  const ops = contract.block_model?.operators?.map((r) => r.op).filter((v) => typeof v === 'string');
  const rels = contract.block_model?.relations?.length ? contract.block_model.relations : ['same', 'differs'];
  const fmts = contract.block_model?.cell_table_formats?.length ? contract.block_model.cell_table_formats : ['delimited', 'key_value'];
  const props = isRecord(out.properties) ? out.properties : {}, blocks = isRecord(props.blocks) && isRecord(props.blocks.items) && isRecord(props.blocks.items.properties) ? props.blocks.items.properties : null;
  if (blocks) {
    if (selectors.length && isRecord(props.blocks) && isRecord(props.blocks.items)) {
      const cell = { properties: { call: { oneOf: selectors } }, required: ['call'] };
      props.blocks.items.if = { properties: { kind: { const: 'SELECT_CELL' } } };
      props.blocks.items.then = { ...cell, required: ['call', 'from', 'register', 'table', 'column', 'select'] };
      props.blocks.items.else = { not: cell };
    } else if (isRecord(blocks.kind) && Array.isArray(blocks.kind.enum)) {
      blocks.kind.enum = blocks.kind.enum.filter(k => k !== 'SELECT_CELL');
      delete blocks.input_register;
      const manual = props.manual_cleanup_blocks;
      if (isRecord(manual) && isRecord(manual.items) && isRecord(manual.items.properties)) delete manual.items.properties.input_register;
    }
    if (ops?.length && isRecord(blocks.op)) blocks.op.enum = ops;
    if (ops?.length && isRecord(blocks.assertions) && isRecord(blocks.assertions.items) && isRecord(blocks.assertions.items.properties) && isRecord(blocks.assertions.items.properties.op)) blocks.assertions.items.properties.op.enum = ops;
    if (isRecord(blocks.relation)) blocks.relation.enum = [...rels];
    if (isRecord(blocks.table) && isRecord(blocks.table.properties) && isRecord(blocks.table.properties.format)) blocks.table.properties.format.enum = [...fmts];
  }
  // Where the runner runs scripts, a script is how a program reaches a host; elsewhere a plan has no place for one.
  if (!(cap?.script_methods ?? []).some((row) => profile.allowed.some((allowed) => row.object === allowed.object && row.method === allowed.method))) delete props.scripts;
  const crit = isRecord(props.criteria) && isRecord(props.criteria.items) && isRecord(props.criteria.items.properties) ? props.criteria.items.properties : null;
  if (crit && ops?.length && isRecord(crit.operator)) crit.operator.enum = ops;
  return out;
}

const PROSE_FIELDS: ReadonlySet<string> = new Set(['description', 'reason', 'rationale', 'purpose']);

/**
 * Fail closed if model IR leaks RFC 3849 literals, bed IP literals, runtime metadata or quote.text. An undo in manual_cleanup_blocks is not judged here: deriveCleanups leaves out one that has nothing to undo, and the
 * check of the commands compares any other with the undo that the locked tree gives. A second judgment by the prefix rules alone stood here. In one tree it refused the undo of all 57 commands with no in front for which
 * the lowering asks the writer, and in 296 kept sessions of writers it refused two plans, both with the right undo.
 */
export function assertNoLoweredLiterals(ir: unknown, options: { bed?: LoweringBed; leases?: readonly LoweringLease[]; now?: string } = {}): PlanLoweringProblem[] {
  const problems: PlanLoweringProblem[] = [], push = (code: string, pointer: string, message: string) => problems.push({ code, pointer, message });
  if (!isRecord(ir) || ir.schema !== PLAN_IR_SCHEMA_VERSION) { push('invalid_ir', '', 'Plan IR requires schema: "plan-ir@1"'); return problems; }
  for (const key of FORBIDDEN_ROOT_KEYS) if (Object.hasOwn(ir, key)) push('forbidden_runtime_metadata', `/${key}`, `Runtime field ${key} is populated by lowering; omit it from model IR`);
  const bedIps = bedAddressSet(options.bed, options.leases, options.now);
  const scan = (node: unknown, ptr: string, checkBed: boolean): void => {
    if (typeof node === 'string') {
      for (const tok of extractIpTokens(node)) {
        if (isRfc3849Literal(tok)) push('forbidden_rfc3849_literal', ptr, `RFC 3849 reserved address ${tok} is not allowed in model IR; use address_bindings and \${addr:<key>}`);
        else if (checkBed && (() => { const p = addressKeyOf(tok); return p && bedIps.has(p.key); })()) push('forbidden_bed_literal', ptr, `Hardcoded test-environment address ${tok} is not allowed in model IR; use address_bindings and \${addr:<key>}`);
      }
      return;
    }
    if (Array.isArray(node)) { node.forEach((v, i) => scan(v, `${ptr}/${i}`, checkBed)); return; }
    if (!isRecord(node)) return;
    if (ptr.endsWith('/quote') && typeof node.text === 'string') push('forbidden_quote_literal', ptr, 'quote.text is sliced by lowering; provide a QuoteLocator in locator instead');
    for (const [k, v] of Object.entries(node)) {
      // Prose that explains a step may name an address; only what is sent, put on a host or looked for in an output may not.
      if (k === 'author_case_literal' || PROSE_FIELDS.has(k) && typeof v === 'string') continue;
      if (k === 'scope_root') push('forbidden_runtime_metadata', `${ptr}/scope_root`, 'scope_root is populated by lowering; omit it from model IR');
      else if (k === 'cleanup' && ir.cleanup_mode !== 'manual') push('forbidden_manual_cleanup', `${ptr}/cleanup`, 'cleanup_mode is auto/none; omit per-step cleanup fields');
      else scan(v, `${ptr}/${k}`, checkBed && !(ptr.startsWith('/address_bindings') && k === 'literal' && node.role === 'custom'));
    }
  };
  for (const [k, checkBed] of [['address_bindings', true], ['steps', true], ['expects', true], ['blocks', true], ['criteria', false], ['manual_cleanup_blocks', true], ['block_context', false], ['scripts', true]] as const) {
    if (ir[k] !== undefined) scan(ir[k], `/${k}`, checkBed);
  }
  return problems;
}

/** The fields a service selector may carry: those plan-ir.schema.json declares. */
const SERVICE_SELECTOR_FIELDS = Object.keys(BASE_IR_SCHEMA.properties.address_bindings.additionalProperties.properties.service.properties);

function ifaceContains(iface: LoweringIface, family: AddressFamily, value: bigint): boolean {
  if (iface.family !== family) return false;
  const width = family === 'ipv4' ? 32 : 128;
  if (!Number.isInteger(iface.prefix) || iface.prefix < 0 || iface.prefix > width) return false;
  const shift = BigInt(width - iface.prefix);
  return (iface.value >> shift) === (value >> shift);
}

/** The one interface subnet that contains the address, or null when none or more than one does. */
function soleInterfaceSubnet(ifaces: readonly LoweringIface[], family: AddressFamily, value: bigint): string | null {
  const found = new Set<string>();
  for (const iface of ifaces) if (ifaceContains(iface, family, value)) found.add(iface.subnet);
  return found.size === 1 ? [...found][0]! : null;
}

interface ServiceEndpoint { ip: string; subnet: string | null; value: bigint; key: string }

/**
 * Every reading of one registered service address, in order of preference: the interface its own host holds at that address;
 * else each interface of the inventory whose subnet contains it, longest prefix first; else the address alone, with no subnet.
 */
function serviceEndpoints(svc: LoweringBed['services'][number], family: AddressFamily, bed: LoweringBed): ServiceEndpoint[] {
  const svcKey = addressKeyOf(svc.ip);
  if (!svcKey || svcKey.family !== family) return [];
  const hostDev = bed.devices.find((d) => d.name === svc.host);
  if (hostDev) {
    for (const iface of family === 'ipv4' ? hostDev.ipv4 : hostDev.ipv6) {
      const ifaceKey = addressKeyOf(iface.address);
      if (!ifaceKey || ifaceKey.key !== svcKey.key) continue;
      return [{ ip: iface.address, subnet: iface.subnet, value: ifaceKey.value, key: ifaceKey.key }];
    }
  }
  const containing: LoweringIface[] = [];
  for (const dev of bed.devices) {
    for (const iface of family === 'ipv4' ? dev.ipv4 : dev.ipv6) {
      if (ifaceContains(iface, family, svcKey.value)) containing.push(iface);
    }
  }
  containing.sort((a, b) => b.prefix - a.prefix || (a.subnet < b.subnet ? -1 : a.subnet > b.subnet ? 1 : 0));
  const subnets: Array<string | null> = [...new Set(containing.map((iface) => iface.subnet))];
  return (subnets.length > 0 ? subnets : [null]).map((subnet) => ({ ip: svc.ip, subnet, value: svcKey.value, key: svcKey.key }));
}

/** The reading of a service address on the required subnet, or the first reading when no subnet is required. */
function resolveServiceEndpoint(
  svc: LoweringBed['services'][number],
  family: AddressFamily,
  reqSubnet: string | null,
  bed: LoweringBed,
): ServiceEndpoint | null {
  const options = serviceEndpoints(svc, family, bed);
  return (reqSubnet === null ? options[0] : options.find((option) => option.subnet === reqSubnet)) ?? null;
}

type AddressCandidate = { ip: string; subnet: string | null };

/**
 * A malformed service selector is refused where it is wrong, with the value received and the values allowed. Nothing else of the binding is echoed.
 * The error it catches: a selector that is null or has another shape reached the inventory scan and threw a TypeError (reproduced with
 * lowerPlanIr called directly, service: null), which the writer cannot read; here it is answered at the field.
 */
function serviceSelectorProblem(key: string, spec: AddressBindingSpec): PlanLoweringProblem | null {
  const refuse = (field: string, message: string): PlanLoweringProblem => ({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/${field}`, message });
  if (spec.family !== 'ipv4' && spec.family !== 'ipv6') return refuse('family', `family received ${JSON.stringify(spec.family)}; allowed: ipv4 or ipv6`);
  const selector: unknown = spec.service;
  if (!isRecord(selector) || Object.keys(selector).some((name) => !SERVICE_SELECTOR_FIELDS.includes(name))) return refuse('service', `service takes an object with the fields ${SERVICE_SELECTOR_FIELDS.join(', ')} only`);
  if (selector.proto !== 'tcp' && selector.proto !== 'udp') return refuse('service/proto', `service/proto received ${JSON.stringify(selector.proto)}; allowed: tcp or udp`);
  if (!Number.isInteger(selector.port) || (selector.port as number) < 1 || (selector.port as number) > 65535) return refuse('service/port', `service/port received ${JSON.stringify(selector.port)}; allowed: an integer from 1 to 65535`);
  return null;
}

/**
 * The registered addresses a service-qualified backend_server binding can take (on the one subnet when reqSubnet is given): one entry per distinct address, in address order.
 * With `every`, one entry for each subnet an address can be read on, so that a relationship to another binding can meet it on any of them.
 */
function serviceInterfaces(spec: AddressBindingSpec, ctx: PlanLoweringContext, reqSubnet: string | null, every = false): Array<{ ip: string; subnet: string | null; value: bigint }> {
  const svcSpec = spec.service!;
  const excluded = new Set(spec.exclude_seats ?? []);
  const byKey = new Map<string, { ip: string; subnet: string | null; value: bigint }>();
  for (const svc of ctx.bed?.services ?? []) {
    if (svc.proto !== svcSpec.proto || svc.port !== svcSpec.port) continue;
    if (svcSpec.name !== undefined && svc.name !== svcSpec.name) continue;
    if (svcSpec.application !== undefined && svc.application !== svcSpec.application) continue;
    if (excluded.has(svc.host) || (spec.device && svc.host !== spec.device)) continue;
    if (!ctx.bed) continue;
    const readings = every ? serviceEndpoints(svc, spec.family, ctx.bed) : [resolveServiceEndpoint(svc, spec.family, reqSubnet, ctx.bed)].filter((ep): ep is ServiceEndpoint => ep !== null);
    for (const ep of readings) {
      const slot = every ? `${ep.key}|${ep.subnet}` : ep.key, prev = byKey.get(slot);
      if (!prev || (prev.subnet === null && ep.subnet !== null) || (prev.subnet === ep.subnet && ep.ip < prev.ip)) {
        byKey.set(slot, { ip: ep.ip, subnet: ep.subnet, value: ep.value });
      }
    }
  }
  return [...byKey.values()].sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

/** The devices of the inventory a role can take an address of. A service counts for the device that hosts it, whatever its type. */
function devicesFor(spec: AddressBindingSpec, bed: LoweringBed): string[] {
  const hosts = bed.services.filter((svc) => svc.proto !== 'local').map((svc) => svc.host);
  const typed = bed.devices.filter((dev) => (spec.role === 'dut_interface' ? dev.type === 'load-balancer' : spec.role === 'backend_server' ? dev.type === 'server' : dev.type !== 'load-balancer' && dev.type !== 'console')).map((dev) => dev.name);
  return [...new Set(spec.role !== 'backend_server' ? typed : spec.service === undefined ? [...typed, ...hosts] : hosts)];
}
const PLACEHOLDER_KEY = /^[a-zA-Z0-9_]+$/;
/**
 * A binding that names what the inventory does not have, or gives an address where its role reads none. Each once took the address of another host in silence, or
 * was refused without the names there are.
 */
function bindingProblem(key: string, spec: AddressBindingSpec, bed: LoweringBed | undefined): PlanLoweringProblem | null {
  const refuse = (field: string, message: string): PlanLoweringProblem => ({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}${field}`, message });
  if (!PLACEHOLDER_KEY.test(key)) return refuse('', `the key ${JSON.stringify(key)} cannot stand in \${addr:<key>}: a key has letters, digits and _ only`);
  const literal = spec.literal === undefined ? null : addressKeyOf(spec.literal);
  if (spec.role === 'custom') {
    if (spec.literal === undefined) return refuse('/literal', 'missing; the role custom takes the address that stands in literal');
    if (literal === null) return refuse('/literal', `literal received ${JSON.stringify(spec.literal)}, which is no address`);
    return literal.family === spec.family ? null : refuse('/literal', `literal received ${JSON.stringify(spec.literal)}, an address of ${literal.family}, and family received ${JSON.stringify(spec.family)}`);
  }
  if (spec.literal !== undefined) return refuse('/literal', `literal received ${JSON.stringify(spec.literal)}; it is read with the role custom only, and role received ${JSON.stringify(spec.role)}`);
  if (!bed || spec.role === 'leased_ip') return null;
  const taken = devicesFor(spec, bed), known = bed.devices.find((dev) => dev.name === spec.device);
  if (spec.device !== undefined && !taken.includes(spec.device)) return refuse('/device', `device received ${JSON.stringify(spec.device)}${known ? `, a ${known.type}` : ''}; the inventory has for ${spec.role}${spec.service === undefined ? '' : ' with a registered service'}: ${taken.join(', ') || 'none'}`);
  const names = new Set([...bed.devices.map((dev) => dev.name), ...bed.services.map((svc) => svc.host)]), at = (spec.exclude_seats ?? []).findIndex((name) => !names.has(name));
  return at < 0 ? null : refuse(`/exclude_seats/${at}`, `received ${JSON.stringify(spec.exclude_seats![at])}; the inventory has: ${[...names].join(', ')}`);
}

/** The subnets the devices under test have an interface on. */
const deviceSubnets = (ctx: PlanLoweringContext): ReadonlySet<string> => new Set((ctx.bed?.devices ?? []).filter((dev) => dev.type === 'load-balancer').flatMap((dev) => [...dev.ipv4, ...dev.ipv6]).flatMap((iface) => (iface.subnet ? [iface.subnet] : [])));

/**
 * Addresses this binding can use: those on a segment of the device first, and within that in seat / device / value order.
 * A service keeps the subnet of the interface its host holds at that address, or of an inventory interface that contains it.
 * A lease or a custom literal keeps the one inventory subnet that contains it.
 * A subnet that is not proved this way stays null and is not asserted.
 * Each binding is listed once; the same_subnet_as choice below does not list it again.
 * A service on a host that is not a server comes after every other candidate.
 */
function addressCandidates(spec: AddressBindingSpec, ctx: PlanLoweringContext, seatOrdinal: ReadonlyMap<string, number>): AddressCandidate[] {
  if (spec.service !== undefined) return spec.role === 'backend_server' && serviceSelectorProblem('', spec) === null ? serviceInterfaces(spec, ctx, null, true).map(({ ip, subnet }) => ({ ip, subnet })) : [];
  const bedIfaces = ctx.bed?.devices.flatMap((dev) => [...dev.ipv4, ...dev.ipv6]) ?? [];
  if (spec.role === 'custom') {
    const parsed = spec.literal && !isRfc3849Literal(spec.literal) ? addressKeyOf(spec.literal) : null;
    if (!parsed || parsed.family !== spec.family) return [];
    return [{ ip: spec.literal!, subnet: soleInterfaceSubnet(bedIfaces, spec.family, parsed.value) }];
  }
  if (!ctx.bed) return [];
  const excluded = new Set(spec.exclude_seats ?? []);
  if (spec.role === 'leased_ip') {
    const prefix = `bed/${ctx.bed.name}/ip/`, nowMs = Date.parse(ctx.now ?? new Date(0).toISOString());
    return (ctx.leases ?? []).filter((l) => l.mine === true && (l.until === null || Date.parse(l.until) > nowMs) && l.key.startsWith(prefix))
      .map((l) => ({ ip: l.key.slice(prefix.length), parsed: addressKeyOf(l.key.slice(prefix.length)) }))
      .filter((c): c is { ip: string; parsed: NonNullable<ReturnType<typeof addressKeyOf>> } => Boolean(c.parsed) && c.parsed!.family === spec.family)
      .sort((a, b) => (a.parsed.value < b.parsed.value ? -1 : a.parsed.value > b.parsed.value ? 1 : 0))
      .map((c) => ({ ip: c.ip, subnet: soleInterfaceSubnet(bedIfaces, spec.family, c.parsed.value) }));
  }
  const cands: Array<{ ordinal: number; device: string; value: bigint; ip: string; subnet: string | null }> = [], hosted: typeof cands = [];
  for (const dev of ctx.bed.devices) {
    if ((spec.device && dev.name !== spec.device) || excluded.has(dev.name)) continue;
    const okRole = spec.role === 'dut_interface' ? dev.type === 'load-balancer' : spec.role === 'backend_server' ? dev.type === 'server' : dev.type !== 'load-balancer' && dev.type !== 'console';
    if (!okRole) continue;
    for (const iface of spec.family === 'ipv4' ? dev.ipv4 : dev.ipv6) cands.push({ ordinal: seatOrdinal.get(dev.name) ?? 9999, device: dev.name, value: iface.value, ip: iface.address, subnet: iface.subnet });
  }
  if (spec.role === 'backend_server') {
    for (const svc of ctx.bed.services) {
      if (svc.proto === 'local') continue;
      if ((spec.device && svc.host !== spec.device) || excluded.has(svc.host)) continue;
      const hostDev = ctx.bed.devices.find((d) => d.name === svc.host);
      const onServer = !hostDev || hostDev.type === 'server';
      for (const ep of serviceEndpoints(svc, spec.family, ctx.bed)) (onServer ? cands : hosted).push({ ordinal: seatOrdinal.get(svc.host) ?? 9999, device: svc.host, value: ep.value, ip: ep.ip, subnet: ep.subnet });
    }
  }
  const order = (a: (typeof cands)[number], b: (typeof cands)[number]): number => a.ordinal - b.ordinal || (a.device < b.device ? -1 : a.device > b.device ? 1 : 0) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0);
  // A host on a segment of the device comes before one that needs a route back; within each, the order of the executor's seats.
  const near = deviceSubnets(ctx), away = (row: (typeof cands)[number]): number => (spec.role === 'dut_interface' || row.subnet === null || near.size === 0 || near.has(row.subnet) ? 0 : 1);
  const placed = (rows: typeof cands): typeof cands => rows.sort((a, b) => away(a) - away(b) || order(a, b));
  return [...placed(cands), ...placed(hosted)].map(({ ip, subnet }) => ({ ip, subnet }));
}

/**
 * One pass over same_subnet_as. A component with a single root shares the intersection of its proved subnets. For its bindings of role leased_ip a subnet counts when it has an address for each of them.
 * The root's existing candidate order picks that subnet. A cycle has no root and is left to the dependency loop.
 * A component that shares no proved subnet gets no choice here: the dependency loop resolves it one binding after another and refuses the first binding that has no address on the subnet of the one before, or has no subnet to share.
 * A binding alone keeps its first candidate, including a custom literal whose subnet cannot be proved.
 */
function sameSubnetChoices(bindings: Record<string, AddressBindingSpec>, candidates: ReadonlyMap<string, AddressCandidate[]>): Map<string, AddressCandidate | null> {
  const next = new Map<string, string[]>();
  for (const key of Object.keys(bindings)) next.set(key, []);
  for (const [key, spec] of Object.entries(bindings)) {
    const other = spec.same_subnet_as;
    if (!other || other === key || !Object.hasOwn(bindings, other)) continue;
    next.get(key)!.push(other);
    next.get(other)!.push(key);
  }
  const choice = new Map<string, AddressCandidate | null>(), seen = new Set<string>();
  for (const start of Object.keys(bindings)) {
    if (seen.has(start)) continue;
    const members: string[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const key = stack.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      members.push(key);
      for (const name of next.get(key) ?? []) if (!seen.has(name)) stack.push(name);
    }
    const roots = members.filter((key) => { const dep = bindings[key]!.same_subnet_as; return !dep || !members.includes(dep); });
    if (roots.length !== 1) continue;
    const root = roots[0]!;
    if (members.length === 1) { choice.set(root, candidates.get(root)?.[0] ?? null); continue; }
    const leased = members.filter((key) => bindings[key]!.role === 'leased_ip');
    let shared: Set<string> | null = null;
    for (const key of members) {
      const mine = new Set<string>(), own = candidates.get(key) ?? [];
      for (const cand of own) if (cand.subnet !== null && (!leased.includes(key) || own.filter((other) => other.subnet === cand.subnet).length >= leased.length)) mine.add(cand.subnet);
      if (shared === null) shared = mine;
      else for (const subnet of [...shared]) if (!mine.has(subnet)) shared.delete(subnet);
    }
    const chosen = (candidates.get(root) ?? []).find((cand) => cand.subnet !== null && shared!.has(cand.subnet));
    if (!chosen) continue;
    for (const key of members) choice.set(key, (candidates.get(key) ?? []).find((cand) => cand.subnet === chosen.subnet) ?? null);
  }
  return choice;
}

function pickServiceAddress(
  key: string,
  spec: AddressBindingSpec,
  reqSubnet: string | null,
  ctx: PlanLoweringContext,
  unproved = false,
): { ok: true; pick: { ip: string; subnet: string | null } } | { ok: false; problem: PlanLoweringProblem } {
  const svcSpec = spec.service!;
  const pointer = `/address_bindings/${key}/service`;
  if (spec.role !== 'backend_server') {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `a binding with service has the role backend_server; role received ${JSON.stringify(spec.role)}`,
      },
    };
  }
  const malformed = serviceSelectorProblem(key, spec);
  if (malformed !== null) return { ok: false, problem: malformed };
  const distinct = unproved ? [] : serviceInterfaces(spec, ctx, reqSubnet);
  const qualifiers = [
    ...(spec.device ? [`device=${spec.device}`] : []),
    `${svcSpec.proto}/${svcSpec.port}`,
    ...(svcSpec.name ? [`name=${svcSpec.name}`] : []),
    ...(svcSpec.application ? [`application=${svcSpec.application}`] : []),
  ].join(' ');
  if (distinct.length === 0) {
    const registered = [...new Set((ctx.bed?.services ?? []).filter((svc) => svc.proto !== 'local').map((svc) => `${svc.proto}/${svc.port}${svc.name ? ` ${svc.name}` : ''}${svc.application ? ` (${svc.application})` : ''} on ${svc.host}, ${svc.ip}`))];
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `SOURCE_ABSENT: no registered service address matches ${qualifiers} (${spec.family}${reqSubnet ? `, subnet ${reqSubnet}` : ''}); the inventory registers: ${registered.slice(0, 12).join('; ') || 'none'}${registered.length > 12 ? `; and ${registered.length - 12} more` : ''}`,
      },
    };
  }
  if (distinct.length >= 2) {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `Several different service addresses match ${qualifiers} (${distinct.map((d) => d.ip).join(', ')}); no condition tells them apart`,
      },
    };
  }
  const match = distinct[0]!;
  return { ok: true, pick: { ip: match.ip, subnet: match.subnet } };
}

function resolveAddressBindings(written: Record<string, AddressBindingSpec> | undefined, ctx: PlanLoweringContext) {
  const resolved = new Map<string, { ip: string; subnet: string | null }>(), problems: PlanLoweringProblem[] = [];
  if (!written) return { resolved, problems };
  // Below, subnets are compared as the inventory writes them.
  const inventoryText = new Map((ctx.bed?.devices ?? []).flatMap((dev) => [...dev.ipv4, ...dev.ipv6]).map(({ subnet }) => [subnetKeyOf(subnet), subnet]));
  const bindings = Object.fromEntries(Object.entries(written).map(([key, spec]) => { const as = spec.subnet === undefined ? undefined : subnetKeyOf(spec.subnet); return [key, as === undefined ? spec : { ...spec, subnet: inventoryText.get(as) ?? spec.subnet }]; }));
  const seatOrdinal = new Map((ctx.profile?.seats ?? []).map((s) => [s.device, s.ordinal]));
  const wrong = new Map(Object.keys(bindings).flatMap((key) => { const problem = bindingProblem(key, bindings[key]!, ctx.bed); return problem ? [[key, problem] as const] : []; }));
  const offered = new Map(Object.keys(bindings).map((key) => [key, wrong.has(key) ? [] : addressCandidates(bindings[key]!, ctx, seatOrdinal)]));
  // An address for a virtual service or a floating address stands for one thing in a plan: a binding of role leased_ip takes none that a binding with the role custom names, and none that another one took.
  const given = new Set(Object.values(bindings).flatMap((spec) => (spec.role === 'custom' ? addressKeyOf(spec.literal ?? '')?.key ?? [] : []))), isLeft = ({ ip }: AddressCandidate): boolean => !given.has(addressKeyOf(ip)!.key);
  const candidates = new Map([...offered].map(([key, rows]) => [key, rows.filter((row) => (bindings[key]!.subnet === undefined || row.subnet === bindings[key]!.subnet) && (bindings[key]!.role !== 'leased_ip' || isLeft(row)))]));
  const choice = sameSubnetChoices(bindings, candidates);
  const take = (key: string, subnet: string | null): AddressCandidate | null => {
    const row = candidates.get(key)!.find((one) => isLeft(one) && (subnet === null || one.subnet === subnet)) ?? null;
    if (row) given.add(addressKeyOf(row.ip)!.key);
    return row;
  };
  // They take them in the order of their keys. Those that one subnet has to serve come first, or one that may have any address would take the last of that subnet.
  const targets = new Set(Object.values(bindings).map((spec) => spec.same_subnet_as)), leasedKeys = Object.keys(bindings).filter((key) => bindings[key]!.role === 'leased_ip').sort();
  const on = new Map(leasedKeys.map((key) => { const { subnet, same_subnet_as } = bindings[key]!; return [key, subnet ?? (same_subnet_as || targets.has(key) ? choice.get(key)?.subnet : undefined) ?? null]; }));
  for (const key of [...leasedKeys.filter((one) => on.get(one)), ...leasedKeys.filter((one) => !on.get(one))]) if (choice.has(key)) choice.set(key, take(key, on.get(key) ?? null));
  const remaining = new Set(Object.keys(bindings).sort());
  while (remaining.size > 0) {
    let progressed = false;
    for (const key of [...remaining]) {
      const spec = bindings[key]!;
      if (spec.same_subnet_as && remaining.has(spec.same_subnet_as)) continue;
      const own = offered.get(key) ?? [], subnets = [...new Set(own.flatMap((row) => (row.subnet === null ? [] : [row.subnet])))];
      if (wrong.has(key)) problems.push(wrong.get(key)!);
      else if (spec.same_subnet_as && !resolved.has(spec.same_subnet_as)) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/same_subnet_as`, message: Object.hasOwn(bindings, spec.same_subnet_as) ? `same_subnet_as target ${spec.same_subnet_as} has no address either: see the problem at /address_bindings/${spec.same_subnet_as}` : `same_subnet_as target ${spec.same_subnet_as} is not declared in address_bindings` });
      else if (spec.subnet !== undefined && own.length > 0 && !subnets.includes(spec.subnet)) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/subnet`, message: `subnet received ${JSON.stringify(spec.subnet)}; this binding has an address on: ${subnets.join(', ') || 'none'}` });
      else {
        const reqSubnet = spec.same_subnet_as ? resolved.get(spec.same_subnet_as)!.subnet : null;
        // The inventory proves no subnet for the address of the binding this one has to share a subnet with, so there is none to share.
        const unproved = spec.same_subnet_as !== undefined && reqSubnet === null;
        let pick: AddressCandidate | null = null;
        if (spec.service !== undefined) {
          // The subnet the component agreed on is the one a service with no required subnet takes, when the service can be read on several.
          const svcRes = pickServiceAddress(key, spec, reqSubnet ?? spec.subnet ?? choice.get(key)?.subnet ?? null, ctx, unproved);
          if (!svcRes.ok) problems.push(svcRes.problem);
          else pick = svcRes.pick;
        } else if (reqSubnet !== null && spec.subnet !== undefined && own.length > 0 && spec.subnet !== reqSubnet) {
          problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/subnet`, message: `subnet received ${JSON.stringify(spec.subnet)}, and same_subnet_as names ${spec.same_subnet_as}, which is on ${reqSubnet}` });
        } else {
          const leased = spec.role === 'leased_ip';
          const chosen = choice.has(key) ? (choice.get(key) ?? null) : unproved ? null : leased ? take(key, reqSubnet) : (candidates.get(key)?.find((candidate) => reqSubnet === null || candidate.subnet === reqSubnet) ?? null);
          if (chosen && (reqSubnet === null || chosen.subnet === reqSubnet)) pick = chosen;
          else {
            const subnet = reqSubnet ?? on.get(key) ?? null, there = own.filter((row) => subnet === null || row.subnet === subnet).map((row) => row.ip);
            const few = !leased || unproved ? '' : `: this run has ${there.length || 'no'} ${spec.family} address${there.length > 1 ? 'es' : ''}${subnet && own.length ? ' there' : ''} for virtual services and floating addresses${there.length ? ` (${there.join(', ')}), and other bindings of this plan take ${there.length > 1 ? 'them' : 'it'}` : ''}`;
            problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}`, message: `SOURCE_ABSENT: no available test-environment address for ${spec.role}/${spec.family}${spec.device && !leased ? ` on ${spec.device}` : ''}${subnet ? ` (subnet ${subnet})` : ''}${few}` });
          }
        }
        if (pick) resolved.set(key, pick);
      }
      remaining.delete(key); progressed = true;
    }
    if (!progressed) { for (const k of remaining) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${k}`, message: 'address_bindings contains a same_subnet_as dependency cycle' }); break; }
  }
  return { resolved, problems };
}

type AddressUse = { key: string; pointer: string; nth: number; ip: string };

/** Command arguments and keyword parameters. A description, an assertion, or any other prose is not one. */
function isExecutableParameter(pointer: string): boolean {
  return /\/(?:steps\/\d+|blocks\/\d+\/call|manual_cleanup_blocks)\/(?:args\/\d+|keywords\/[^/]+)$/.test(pointer);
}

const WHOLE_URL = /^(https?:\/\/)(\[[^\]]+\]|\$\{addr:[a-zA-Z0-9_]+\}|[^\/?#:]+)(:\d+)?(\/.*)?$/;

/** The command token, from the same split this module already uses, that contains [index, index+length). */
function tokenCovering(text: string, index: number, length: number): string | null {
  COMMAND_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMAND_TOKEN.exec(text))) {
    const end = match.index + match[0].length;
    if (index < match.index || index + length > end) continue;
    return match[1] ?? (match[2] !== undefined ? match[2].replace(/\\(["\\])/g, '$1') : match[3] ?? '');
  }
  return null;
}

/** The token is exactly placeholder/prefix, and the prefix is inside 0..32 or 0..128 for this family. Same acceptance as manifest.parseInterface. */
function cidrHolds(token: string, placeholder: string, family: 'ipv4' | 'ipv6'): boolean {
  const slash = token.indexOf('/');
  if (slash < 0 || token.slice(0, slash) !== placeholder || token.includes('/', slash + 1)) return false;
  const prefixText = token.slice(slash + 1);
  if (!/^\d{1,3}$/.test(prefixText)) return false;
  const prefix = Number(prefixText);
  const bits = family === 'ipv4' ? 32 : 128;
  return Number.isInteger(prefix) && prefix >= 0 && prefix <= bits;
}

/** A placeholder is an address use when its command token is that placeholder, one URL whose host is that placeholder, or one CIDR whose address is that placeholder. */
function isAddressPosition(text: string, index: number, length: number, family: 'ipv4' | 'ipv6'): boolean {
  const token = tokenCovering(text, index, length);
  if (token === null) return false;
  const placeholder = text.slice(index, index + length);
  if (token === placeholder) return true;
  const match = WHOLE_URL.exec(token);
  if (match) {
    let host = match[2] ?? '';
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    return host === placeholder;
  }
  return cidrHolds(token, placeholder, family);
}

/** A token that is already an address, a whole URL, or an address/prefix. A placeholder is not one: it is counted only when it occupies an address position. */
function fixedAddress(token: string): string | null {
  const match = WHOLE_URL.exec(token);
  if (match) {
    let host = match[2] ?? '';
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (!addressKeyOf(host)) return null;
    try {
      const url = new URL(token);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      const parsed = url.hostname.startsWith('[') && url.hostname.endsWith(']') ? url.hostname.slice(1, -1) : url.hostname;
      if (parsed !== host) return null;
    } catch { return null; }
    return host;
  }
  if (token.includes('://')) return null;
  if (addressKeyOf(token)) return token;
  const slash = token.indexOf('/');
  if (slash < 0 || token.includes('/', slash + 1)) return null;
  const address = token.slice(0, slash), prefixText = token.slice(slash + 1), parsed = addressKeyOf(address);
  if (!parsed || !/^\d{1,3}$/.test(prefixText)) return null;
  const prefix = Number(prefixText), bits = parsed.family === 'ipv4' ? 32 : 128;
  return Number.isInteger(prefix) && prefix >= 0 && prefix <= bits ? address : null;
}

/**
 * Index of an address-position placeholder among address occurrences in this parameter.
 * An occurrence is a fixed address token or an earlier placeholder that itself occupies an address position, in token order.
 * A placeholder that is only a query value is not an occurrence. This is the index the lowered text's confirmed addresses use.
 */
function addressOccurrenceIndex(text: string, offset: number, resolved: ReadonlyMap<string, { ip: string }>): number {
  let count = 0;
  COMMAND_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = COMMAND_TOKEN.exec(text))) {
    const start = match.index, raw = match[0], end = start + raw.length;
    if (start >= offset) break;
    const value = match[1] ?? (match[2] !== undefined ? match[2].replace(/\\(["\\])/g, '$1') : match[3] ?? '');
    const placeholders = [...raw.matchAll(/\$\{addr:([a-zA-Z0-9_]+)\}/g)];
    let symbolic = 0;
    for (const found of placeholders) {
      const at = start + found.index;
      if (at >= offset) break;
      const family = addressKeyOf(resolved.get(found[1] ?? '')?.ip ?? '')?.family;
      if (family && isAddressPosition(text, at, found[0].length, family)) symbolic += 1;
    }
    if (symbolic > 0) count += symbolic;
    else if (end <= offset && fixedAddress(value)) count += 1;
    if (end > offset) break;
  }
  return count;
}

/** A placeholder as a writer may write it. One whose name is no key was sent as it stood, and a shell makes an empty text of it: `${addr:rs-1}` beside the binding rs_1. */
const PLACEHOLDER = /\$\{addr:([^{}]*)\}/g;

/**
 * `${vip}` where the address of the binding vip is meant, which is `${addr:vip}`. It was sent as it stands; on 2026-12-21 a writer was told of such lines that each is an
 * incomplete command without an undo, and wrote undos. A name that a text of the plan sets itself is a variable of its shell or script.
 */
function mistakenPlaceholders(parts: Record<string, unknown>, keys: readonly string[]): PlanLoweringProblem[] {
  const texts: Array<{ pointer: string; text: string }> = [];
  const walk = (node: unknown, pointer: string): void => {
    if (typeof node === 'string') texts.push({ pointer, text: node });
    else if (Array.isArray(node)) node.forEach((child, i) => walk(child, `${pointer}/${i}`));
    else if (isRecord(node)) for (const [key, child] of Object.entries(node)) if (!PROSE_FIELDS.has(key)) walk(child, `${pointer}/${key}`);
  };
  walk(parts, '');
  const isSet = (key: string): boolean => { const sets = new RegExp(`\\b${key}\\s*=|\\b(?:for|read|select)\\b[^;\\n]*\\b${key}\\b`); return texts.some(({ text }) => sets.test(text)); };
  return keys.filter((key) => PLACEHOLDER_KEY.test(key) && !isSet(key)).flatMap((key) => texts.filter(({ text }) => text.includes(`\${${key}}`)).map(({ pointer }) => ({
    code: 'address_binding_unresolved', pointer, message: `\${${key}} is no address placeholder and would be sent as it stands. The address of the binding ${key} is written \${addr:${key}}` })));
}

/** Expand every `${addr:key}` the walker already visits. Record a use only for an address position in an executable parameter. */
function substituteAddressTokens<T>(value: T, resolved: ReadonlyMap<string, { ip: string }>, declared: ReadonlySet<string>, pointer: string, problems: PlanLoweringProblem[], uses: AddressUse[]): T {
  if (typeof value === 'string') {
    return value.replace(PLACEHOLDER, (match, k: string, offset: number) => {
      const ip = resolved.get(k)?.ip;
      if (!ip) {
        if (!declared.has(k)) problems.push({ code: 'address_binding_unresolved', pointer, message: `Undeclared address placeholder ${match}; address_bindings declares: ${[...declared].join(', ') || 'none'}` });
        return match;
      }
      const family = addressKeyOf(ip)?.family;
      if (family && isExecutableParameter(pointer) && isAddressPosition(value, offset, match.length, family)) uses.push({ key: k, pointer, nth: addressOccurrenceIndex(value, offset, resolved), ip });
      return ip;
    }) as unknown as T;
  }
  if (Array.isArray(value)) return value.map((v, i) => substituteAddressTokens(v, resolved, declared, `${pointer}/${i}`, problems, uses)) as unknown as T;
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteAddressTokens(v, resolved, declared, `${pointer}/${k}`, problems, uses)])) as unknown as T;
  return value;
}

const MASK = /\/\d{1,3}$/;
/** An equal address is unchanged. A different key of the same family is a change; a different family is not one this recorder can state. A network of the author, written with its mask, counts by its address. */
function changedLiteral(spec: AddressBindingSpec, ip: string): { from: string; source: string; target: string } | null {
  const from = spec.author_case_literal, source = from ? addressKeyOf(from.replace(MASK, '')) : null, target = addressKeyOf(ip);
  if (!from || !source || !target || source.family !== target.family || source.key === target.key) return null;
  return { from, source: source.key, target: target.key };
}

/**
 * Executable uses become positional rebindings and, when the pairs are one-to-one, replacements.
 * An explicit author literal with no such use stays a rebinding and is not a replacement. So does a network of the author: what checks a position and a replacement compares single addresses.
 * The slot of that row is the author literal: there is no parameter position, and no check reads the slot text.
 */
function appliedBindings(bindings: Record<string, AddressBindingSpec> | undefined, resolved: ReadonlyMap<string, { ip: string }>, uses: readonly AddressUse[]): { replacements: Array<{ case: string; bed: string }>; rebindings: Array<{ slot: string; from: string; to: string; source_of_value: string }>; keys: Record<'replacements' | 'rebindings', string[]> } {
  const rebindings: Array<{ slot: string; from: string; to: string; source_of_value: string; key: string }> = [], pairs: Array<{ case: string; bed: string; key: string }> = [], seen = new Set<string>(), used = new Set<string>();
  for (const use of uses) {
    const spec = bindings?.[use.key], change = spec ? changedLiteral(spec, use.ip) : null;
    if (!spec || !change || MASK.test(change.from)) continue;
    used.add(use.key);
    rebindings.push({ slot: `${use.pointer}#${use.nth}`, from: change.from, to: use.ip, source_of_value: spec.role, key: use.key });
    const pair = `${change.source}\0${change.target}`;
    if (!seen.has(pair)) { seen.add(pair); pairs.push({ case: change.from, bed: use.ip, key: use.key }); }
  }
  const pending = Object.entries(bindings ?? {}).flatMap(([key, spec]) => {
    if (used.has(key)) return [];
    const ip = resolved.get(key)?.ip, change = ip ? changedLiteral(spec, ip) : null;
    return change ? [{ key, spec, from: change.from, to: ip! }] : [];
  }).sort((a, b) => (a.spec.role < b.spec.role ? -1 : a.spec.role > b.spec.role ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  for (const row of pending) rebindings.push({ slot: row.from, from: row.from, to: row.to, source_of_value: row.spec.role, key: row.key });
  const sourceCount = new Map<string, number>(), targetCount = new Map<string, number>();
  for (const row of pairs) {
    const source = addressKeyOf(row.case)!.key, target = addressKeyOf(row.bed)!.key;
    sourceCount.set(source, (sourceCount.get(source) ?? 0) + 1);
    targetCount.set(target, (targetCount.get(target) ?? 0) + 1);
  }
  const replacements = pairs.filter((row) => sourceCount.get(addressKeyOf(row.case)!.key) === 1 && targetCount.get(addressKeyOf(row.bed)!.key) === 1);
  const kept = <T extends { key: string }>(rows: T[]) => rows.map(({ key: _key, ...row }) => row), keys = (rows: Array<{ key: string }>) => rows.map((row) => row.key);
  return { replacements: kept(replacements), rebindings: kept(rebindings), keys: { replacements: keys(replacements), rebindings: keys(rebindings) } };
}

const HASH = /[0-9a-f]{8,64}/g, BY_SHAPE = new WeakMap<ReadonlyMap<string, string>, Map<string, string[]>>();
const shapeOf = (reference: string): string => reference.replace(HASH, '#'), hashesOf = (reference: string): string[] => reference.match(HASH) ?? [];
const shared = (a: string, b: string): number => { let n = 0; while (n < a.length && a[n] === b[n]) n++; return n; };
/**
 * The frozen reference a locator names. Each hash in it may be cut to its leading characters, eight or more, where that still names one reference
 * only: writers copy two hashes of 48 and 64 characters by hand and splice them. Anything else is refused with the closest references; none is
 * put in its place, because that would change what the plan rests on.
 */
function namedReference(typed: string, texts: ReadonlyMap<string, string>): { reference: string } | { message: string } {
  if (texts.has(typed)) return { reference: typed };
  let shapes = BY_SHAPE.get(texts);
  if (!shapes) { shapes = new Map(); for (const key of texts.keys()) { const shape = shapeOf(key), rows = shapes.get(shape); if (rows) rows.push(key); else shapes.set(shape, [key]); } BY_SHAPE.set(texts, shapes); }
  const cut = hashesOf(typed), alike = shapes.get(shapeOf(typed)) ?? [];
  const named = alike.filter((key) => hashesOf(key).every((hash, i) => hash.startsWith(cut[i]!)));
  if (named.length === 1) return { reference: named[0]! };
  const path = (reference: string): string => reference.replace(/^\w+:(?:doc:)?[^/@]*/, '').replace(/@[0-9a-f]*/, '');
  const near = (named.length ? named : alike.length ? alike : path(typed).length > 1 ? [...texts.keys()].filter((key) => path(key) === path(typed)) : [])
    .map((key) => ({ key, score: hashesOf(key).reduce((sum, hash, i) => sum + shared(hash, cut[i] ?? ''), 0) })).sort((a, b) => b.score - a.score).slice(0, 3).map((row) => row.key);
  return { message: `SOURCE_ABSENT: reference ${typed} ${named.length ? `is short for ${named.length} references` : 'not found in frozen knowledge'}.${near.length ? ` The closest: ${near.join(' , ')}. Copy one that says what you quote;` : ' Copy a reference from the brief or a lookup;'} each hash in it may be cut to its first 12 characters` };
}

function resolveQuoteLocator(locator: QuoteLocator | undefined, ctx: PlanLoweringContext, pointer: string, problems: PlanLoweringProblem[]): { reference: string; text: string } | null {
  if (!isRecord(locator)) {
    const received = locator === undefined ? 'missing' : locator === null ? 'null' : Array.isArray(locator) ? 'an array' : typeof locator;
    problems.push({ code: 'invalid_ir', pointer, message: `Quote locator at ${pointer} is ${received}. Expected an object with atom_id or reference.` });
    return null;
  }
  let reference = '', source = '';
  if ('atom_id' in locator) {
    const atom = ctx.atoms?.find((a) => a.atom_id === locator.atom_id);
    if (!atom) { problems.push({ code: 'quote_source_absent', pointer, message: `SOURCE_ABSENT: atom_id ${locator.atom_id} not found; ${ctx.atoms?.length ? `the author's record has ${ctx.atoms.map((a) => a.atom_id).join(', ')}` : "this item has no author's record, use a reference"}` }); return null; }
    reference = atom.reference; source = atom.text;
  } else {
    const found = namedReference(locator.reference, ctx.knowledgeTexts);
    if ('message' in found) { problems.push({ code: 'quote_source_absent', pointer, message: found.message }); return null; }
    reference = found.reference;
    source = ctx.knowledgeTexts.get(reference)!;
    if (locator.line_range) {
      const [s, e] = locator.line_range, lines = source.split(/\r?\n/);
      if (s < 1 || e < s || e > lines.length) { problems.push({ code: 'quote_locator_out_of_range', pointer, message: `line_range [${s}, ${e}] out of range (1..${lines.length})` }); return null; }
      source = lines.slice(s - 1, e).join('\n');
    }
  }
  if (locator.span) {
    const [s, e] = locator.span;
    if (s < 0 || e <= s || e > source.length) { problems.push({ code: 'quote_locator_out_of_range', pointer, message: `span [${s}, ${e}] out of range (0..${source.length})` }); return null; }
    source = source.slice(s, e);
  }
  return { reference, text: source };
}

/** Where in the text of its reference the part begins that a locator picks: the lines first, and the characters of them then. */
function pickedFrom(locator: QuoteLocator, source: string): number {
  const first = 'line_range' in locator && locator.line_range ? locator.line_range[0] - 1 : 0, before = first > 0 ? [...source.matchAll(/\r?\n/g)][first - 1] : undefined;
  return (before ? before.index + before[0].length : 0) + (locator.span?.[0] ?? 0);
}

/** Where a step or a block of a lowered plan comes from in the file, and what the program put it in for where its writer did not write it. */
interface Origin { at: string; added?: string; /** The command of a step that stands nowhere in the file. */ line?: string }
/**
 * What the lowering of a plan keeps for the way back: where each step or block it sends comes from, where the fields of a call stand that it sends
 * at another place of the call, the binding of each recorded address and the locator of each quote.
 */
interface WayBack { list: 'steps' | 'blocks'; origins: readonly Origin[]; written: ReadonlyMap<string, string>; bindings: Record<'replacements' | 'rebindings', string[]>; quotedAt: readonly string[] }
const WIDENS = 'in front of this one to widen the terminal of its host', CARRIES = 'to carry a part of this file', UNDOES = 'to undo this command';
const CALL_FIELDS: ReadonlySet<string> = new Set(['object', 'method', 'args', 'keywords']), QUOTING: ReadonlySet<string> = new Set(['steps', 'blocks', 'expects', 'criteria', 'block_context']);
/** The fields a lowered plan has in the place of others, each with those of the file it may be made from. The literal of a criterion is only ever the writer's. */
const MADE_FROM: Readonly<Record<string, readonly string[]>> = { quote: ['locator'], precondition_source: ['precondition_locator'], text: ['literal', 'locator'], literal: ['locator'], op: ['count'] };

function placesIn(ir: ModelPlanIr, { list: sentList, origins, written, bindings, quotedAt }: WayBack): (pointer: string) => WrittenPlace {
  const inFile = (path: string): boolean => path.split('/').slice(1).reduce<unknown>((node, key) => (typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[key] : undefined), ir) !== undefined;
  // A field made from another one of the same item is named by the one that stands in the file; one that stands nowhere keeps its name.
  const asWritten = (at: string, fields: readonly string[]): WrittenPlace => {
    let path = at;
    for (const field of fields) {
      const source = inFile(`${path}/${field}`) || field === 'literal' && path.startsWith('/criteria/') ? undefined : MADE_FROM[field]?.find((name) => inFile(`${path}/${name}`)) ?? (field === 'quote' ? 'locator' : undefined);
      if (source !== undefined) return { pointer: `${path}/${source}`, made: field };
      path += `/${field}`;
    }
    return { pointer: path };
  };
  return (pointer) => {
    const [list = '', n = '', ...fields] = pointer.split('/').slice(1), origin = list === sentList && n !== '' ? origins[Number(n)] : undefined;
    if (origin) {
      // The undo a writer gave is a call of its own in the file; a step of the plan is that call itself.
      const at = list === 'steps' && origin.at.startsWith('/manual_cleanup_blocks/') && CALL_FIELDS.has(fields[0] ?? '') ? `${origin.at}/call` : origin.at, path = [at, ...fields].join('/');
      const from = [...written.keys()].find((key) => `${path}/`.startsWith(`${key}/`)), place: WrittenPlace = from === undefined ? asWritten(at, fields) : { pointer: written.get(from)! + path.slice(from.length), made: 'args' };
      return origin.added === undefined ? place : { ...(origin.added !== WIDENS && inFile(place.pointer) ? place : { pointer: origin.at }), added: origin.added, ...(origin.line === undefined ? {} : { line: origin.line }) };
    }
    const binding = list === 'replacements' ? bindings.replacements[Number(n)] : list === 'recomposition' && n === 'rebindings' ? bindings.rebindings[Number(fields[0])] : undefined;
    if (binding !== undefined) return { pointer: `/address_bindings/${binding}/author_case_literal`, made: list };
    if (list === 'recomposition') return { pointer: ['/slot_bindings', ...(n === 'slots' ? fields : [])].join('/'), made: list };
    if (list === 'quotes') return { pointer: quotedAt[Number(n)] ?? '', made: list };
    return QUOTING.has(list) ? asWritten('', pointer.split('/').slice(1)) : { pointer };
  };
}

const PLACES = new WeakMap<object, (pointer: string) => WrittenPlace>();
/**
 * Reads a position of a lowered plan (/blocks/49/call/args/0, /expects/2/quote) back as a position of the file it was made from. The checks see the
 * plan as it is sent, with the steps the program puts in, and their answer goes to a writer who has only the file. Undefined for what no lowering made.
 */
export const writtenPlaces = (payload: object): ((pointer: string) => WrittenPlace) | undefined => PLACES.get(payload);

/**
 * Deterministically lower a validated ModelPlanIr into Hub slots.schema.json shape. addresses: the address that each key of address_bindings got, also where the plan is refused for something else. Its writer cannot work
 * them out: it does not have the seats of the executor.
 */
/** An undo by hand that is not sent: the step that it is written for needs none, and it takes nothing back that the plan made on another device. */
export interface UndoLeftOut { pointer: string; object: string; line: string }
export function lowerPlanIr(rawIr: unknown, ctx: PlanLoweringContext): { ok: true; payload: LoweredPlanPayload; addresses: Record<string, string>; left_out?: UndoLeftOut[] } | { ok: false; problems: PlanLoweringProblem[]; addresses?: Record<string, string> } {
  const guardProblems = assertNoLoweredLiterals(rawIr, { bed: ctx.bed, leases: ctx.leases, now: ctx.now });
  // An address of the environment that is written out keeps nothing else of the plan from being read.
  if (guardProblems.some((row) => row.code !== 'forbidden_bed_literal')) return { ok: false, problems: guardProblems };
  const ir = rawIr as ModelPlanIr;
  if (ir.handling === 'skipped') return { ok: true, payload: { item: ir.item, handling: 'skipped', ...(ir.reason ? { reason: ir.reason } : {}) }, addresses: {} };
  const problems: PlanLoweringProblem[] = [...guardProblems], quotes: Array<{ reference: string; text: string }> = [];
  const addrResult = resolveAddressBindings(ir.address_bindings, ctx);
  problems.push(...addrResult.problems);
  const addresses = Object.fromEntries(Object.keys(ir.address_bindings ?? {}).flatMap((key) => { const got = addrResult.resolved.get(key); return got ? [[key, got.ip]] : []; }));
  const uses: AddressUse[] = [], quotedAt: string[] = [];
  const quoteOf = (locator: unknown, pointer: string, q = resolveQuoteLocator(locator as QuoteLocator, ctx, pointer, problems)) => {
    if (q && !quotes.some((e) => e.reference === q.reference && e.text === q.text)) { quotes.push(q); quotedAt.push(pointer); }
    return q;
  };
  // The checks compare the quote of an assertion with the whole sentence of the case. A part of the sentence that a locator picks is what the assertion looks for where it
  // gives no text of its own. On 2026-12-23 two writers counted characters over 61 turns for spans that were then refused.
  // A cell of the source may have several sentences, each an atom with the reference of the cell, and one can say what another says too: the sentence is the one that the locator names, or that stands where it picks.
  const sentenceOf = (locator: unknown, pointer: string) => {
    const part = resolveQuoteLocator(locator as QuoteLocator, ctx, pointer, problems), held = part && ctx.atoms ? ctx.atoms.filter((a) => a.reference === part.reference && a.text.includes(part.text)) : [];
    const atom = held.length < 2 ? held[0] : isRecord(locator) && 'atom_id' in locator ? held.find((a) => a.atom_id === locator.atom_id) : held.find((a) => holds(a, locator as QuoteLocator, part!.reference)) ?? held[0];
    return { quote: quoteOf(locator, pointer, atom ? { reference: atom.reference, text: atom.text } : part) ?? { reference: '', text: '' }, words: (part?.text ?? '').trim() };
  };
  const holds = (atom: { atom_id: string }, locator: QuoteLocator, reference: string): boolean => {
    const cell = ctx.knowledgeTexts.get(reference) ?? '', at = pickedFrom(locator, cell);
    let from = 0;
    for (const one of ctx.atoms!.filter((a) => a.reference === reference)) { const start = cell.indexOf(one.text, from); if (start < 0) return false; from = start + one.text.length; if (one.atom_id === atom.atom_id) return at >= start && at < from; }
    return false;
  };
  const declaredAddresses = new Set(Object.keys(ir.address_bindings ?? {}));
  const mistaken = mistakenPlaceholders({ steps: ir.steps, blocks: ir.blocks, manual_cleanup_blocks: ir.manual_cleanup_blocks, scripts: ir.scripts }, [...declaredAddresses]);
  problems.push(...mistaken);
  const cleanupMode: CleanupMode = ir.cleanup_mode ?? 'auto', byHand = ir.manual_cleanup_blocks?.length ?? 0;
  if (byHand && cleanupMode !== 'manual') problems.push({ code: 'cleanup_mode_invalid', pointer: '/cleanup_mode', message: `cleanup_mode ${ir.cleanup_mode === undefined ? 'is not written, which means "auto"' : `received ${JSON.stringify(ir.cleanup_mode)}`}: the ${byHand} ${byHand === 1 ? 'entry' : 'entries'} of manual_cleanup_blocks would not be sent. Allowed with manual_cleanup_blocks: "manual"` });
  const sub = <T>(v: T, p: string) => substituteAddressTokens(v, addrResult.resolved, declaredAddresses, p, problems, uses);
  const takeLoc = (obj: Record<string, unknown>, key: string, ptr: string) => (isRecord(obj[key]) ? quoteOf(obj[key], `${ptr}/${key}`) : undefined);
  const isCliCall = (o: string, m: string) => { const a = ctx.profile?.allowed.find((x) => x.object === o && x.method === m); return a ? Object.values(a.parameters).includes('device_cli') : ctx.profile === undefined && !/^(?:sleep|wait|host|shell)$/i.test(m); };
  // The frozen profile ties a session id to its own method. A different inverse method can have its own id for the same identity.
  const sessions = (object: string, method: string) => {
    const allowed = ctx.profile?.allowed.find(a => a.object === object && a.method === method);
    if (allowed?.parameters.context !== 'execution_context') return undefined;
    if (allowed.unsupplied?.includes('context') || !isCliCall(object, method)) return [];
    return ctx.profile?.execution_contexts?.filter(s => s.object === object && s.method === method) ?? [];
  };
  const bindUnique = (call: Record<string, unknown>) => {
    const choices = sessions(String(call.object), String(call.method));
    if (choices?.length === 1 && isRecord(call.keywords) && !Object.hasOwn(call.keywords, 'context'))
      call.keywords = { ...call.keywords, context: choices[0].id };
  };
  /** pointer null: a context that is not allowed is left for the check of the calls to refuse. */
  const sourceSession = (call: Record<string, unknown>, pointer: string | null) => {
    const object = String(call.object), method = String(call.method);
    const id = isRecord(call.keywords) ? call.keywords.context : undefined;
    const available = sessions(object, method);
    if (id === undefined && !available) return undefined;
    const found = (available ?? []).filter(s => s.id === id);
    if (found.length === 1 || pointer === null) return found[0];
    problems.push({ code: 'invalid_ir', pointer: pointer + '/keywords/context', message: `Received context=${JSON.stringify(id)}; the execution contexts allowed for ${object}.${method} are ${JSON.stringify((available ?? []).map(s => s.id))}` });
  };
  /** observed: the command of a block whose output is looked at. */
  type Cleanup = { id: string; object: string; line: string; method: string; refs?: string[]; input_register?: string; session?: Session; observed?: boolean };
  /** A call at the end of the plan, `of` which entry: what the writer gave beside the line, or the prompt of a question. */
  type Undo = Cleanup & { of: number; /** Which entry of manual_cleanup_blocks it is, or answers. */ group?: number; origin: Origin; more?: string[]; keywords?: IrCall['keywords'] };
  const undoCall = (c: Undo): SentCall => ({ object: c.object, method: c.method, args: [c.line, ...(c.more ?? [])], keywords: { ...c.keywords, ...(c.session ? { context: c.session.id } : {}) } });
  // The way from the file to the plan as it is sent, and back. A field of a call that moves is in `sent` by the place it was written at, and in
  // `written` by the place it is sent at.
  const origins: Origin[] = [], written = new Map<string, string>(), sent = new Map<string, string>();
  const moved = (from: string, to: string): void => { if (from !== to) { sent.set(from, to); written.set(to, from); } };
  let leftOut: Array<UndoLeftOut & { session?: string; scope?: boolean }> = [];
  /** calls: the steps or the blocks as they are sent, each with its call. A step that answers a question of the device is no command, and needs no undo. */
  const deriveCleanups = (entries: ReadonlyArray<Cleanup & { ptr: string }>, calls: readonly unknown[]) => {
    const out: Undo[] = [];
    const coveredIds = new Set<string>();
    const sending = calls.flatMap((call, n) => (isRecord(call) ? [n] : [])), answers = new Set([...(ctx.dialogue?.answers(sending.map((n) => calls[n] as SentCall)) ?? [])].map((n) => sending[n]));
    const isAnswer = (e: { ptr: string }): boolean => answers.has(sentIndex[Number(e.ptr.split('/')[2])]);
    const device = entries.filter(e => e.line && !isAnswer(e) && isCliCall(e.object, e.method) && (ctx.requiredInverses || !e.observed)), first = ctx.requiredInverses?.(device);
    const isUnread = (undo: unknown): boolean => isRecord(undo) && 'unread' in undo;
    // What the tree does not read in an observation is left for the check of the commands. It keeps no other command from its undo.
    const cli = device.filter(e => !(e.observed && isUnread(first?.get(e.ptr)))), required = cli.length < device.length ? ctx.requiredInverses!(cli) : first;
    // Whether an undo by hand is sent for a command that needs none in the plan: where it undoes what the executor would clear, and where the tree does not read it, which the check of the commands then says. One that finds
    // nothing to undo, or undoes another command, is left out: it stood in the place of the undo of that one, which the check then called missing, also when the writer wrote it by hand.
    const replayed: CleanupSource[] = [...cli];
    const isSent = (undo: CleanupSource): boolean => {
      const before = ctx.requiredInverses!(replayed, true), after = ctx.requiredInverses!([...replayed, undo], true), gone = [...before.keys()].filter((ptr) => !after.has(ptr));
      if (isUnread(after.get(undo.ptr))) return true;
      if (after.has(undo.ptr) || !gone.length || gone.some((ptr) => required?.has(ptr))) return false;
      replayed.push(undo);
      return true;
    };
    const isOfPeer = (undo: CleanupSource): boolean => !undo.session && ctx.undoesElsewhere?.(cli.filter((e) => !e.session), undo) === true;
    if (cleanupMode === 'manual') {
      const last = new Map<string, { call: IrCall; isSent: boolean; isPeer: boolean }>(), sentKey = (call: { object: string; method: string }, line: string): string => JSON.stringify([call.object, line, ctx.scopeOf?.(call) ?? null]), peersSent = new Set<string>(), peerRows = new Map<string, number>(), ownRows = new Set<string>();
      let group = -1;
      for (const [i, m] of (ir.manual_cleanup_blocks ?? []).entries()) {
        const ptr = `/manual_cleanup_blocks/${i}/call`, call = sub(m.call, ptr);
        const stepId = m.step_or_block_id.replace(/^cleanup_/, '');
        const targets = entries.filter(e => e.id === m.step_or_block_id || e.id === stepId), source = targets[0]?.session;
        const choices = sessions(call.object, call.method);
        let session: Session | undefined;
        if (source || choices || call.keywords?.context !== undefined) {
          const same = (choices ?? []).filter(s => source && s.object === source.object && s.segment === source.segment && s.identity === source.identity);
          if (targets.length !== 1 || same.length !== 1 || (call.keywords?.context !== undefined && call.keywords.context !== same[0].id)) {
            problems.push({ code: 'manual_cleanup_not_allowed', pointer: ptr + '/keywords/context', message: `Received context=${JSON.stringify(call.keywords?.context)}; the execution contexts on the same device, partition and identity as the original operation are ${JSON.stringify(same.map(s => s.id))}` });
            continue;
          }
          session = same[0];
        }
        const needsNone = required !== undefined && targets.length > 0 && targets.every(e => cli.includes(e) && !required.has(e.ptr));
        // The answer to a question of an undo is sent where that undo is.
        const undo = { object: call.object, method: call.method, line: call.args[0] ?? '', input_register: m.input_register, ptr, session }, isAnswer = !!last.get(m.step_or_block_id) && ctx.dialogue?.answers([last.get(m.step_or_block_id)!.call, call]).has(1) === true;
        const asked = isCliCall(call.object, call.method) && ctx.requiredInverses !== undefined && targets.length > 0, foreign = asked && call.object !== targets[0]!.object;
        // The step that it is written for keeps its own undo: one on another device is none of it.
        const goesHere = isAnswer ? last.get(m.step_or_block_id)!.isSent : !foreign && (!needsNone || !isCliCall(call.object, call.method) || isSent(undo));
        // What was made once is taken back once, behind however many steps the undo is written.
        const key = sentKey(undo, undo.line), again = !isAnswer && !goesHere && peersSent.has(key);
        const elsewhere = isAnswer ? last.get(m.step_or_block_id)!.isPeer : asked && !goesHere && !again && isOfPeer(undo), goes = goesHere || elsewhere || !isAnswer && !again && foreign && (!needsNone || isSent(undo));
        if (elsewhere && !isAnswer) peersSent.add(key);
        last.set(m.step_or_block_id, { call, isSent: goes, isPeer: elsewhere });
        if (!goes) { if (!isAnswer) leftOut.push({ pointer: `/manual_cleanup_blocks/${i}`, object: call.object, line: call.args[0] ?? '', session: session?.id, scope: ctx.scopeOf?.(call) }); continue; }
        const cleanId = m.step_or_block_id.startsWith('cleanup_') ? m.step_or_block_id : `cleanup_${m.step_or_block_id}`;
        if (!elsewhere) { coveredIds.add(m.step_or_block_id); coveredIds.add(stepId); }
        // One that takes back what the other device was given is sent once, also where the same line stands here for a step of this device.
        if (!isAnswer) { group = i; if (elsewhere) peerRows.set(key, i); else ownRows.add(key); }
        out.push({ group, id: cleanId, of: targets.length ? entries.indexOf(targets[0]!) : -1, object: call.object, method: call.method, line: call.args[0] ?? '', more: call.args.slice(1), keywords: call.keywords, refs: m.author_step_refs, input_register: m.input_register, session, origin: { at: `/manual_cleanup_blocks/${i}` } });
      }
      const twice = new Set([...peerRows].flatMap(([key, entry]) => (ownRows.has(key) ? [entry] : [])));
      if (twice.size) out.splice(0, out.length, ...out.filter((row) => row.group === undefined || !twice.has(row.group)));
    }
    for (let i = cli.length - 1; i >= 0; i--) {
      const e = cli[i]!;
      // An address that did not resolve is refused as an address; the undo command of a line that cannot be read yet is not a second problem.
      if (coveredIds.has(e.id) || e.line.includes('${addr:') || mistaken.some(({ pointer }) => pointer.startsWith(`${e.ptr}/`))) continue;
      let command: string | null;
      if (required) {
        if (!required.has(e.ptr)) continue;
        const undo = required.get(e.ptr)!;
        if (e.observed && typeof undo !== 'string') continue;
        if (isRecord(undo) && 'no_undo' in undo && undo.needs_none) continue;
        if (isRecord(undo) && 'no_undo' in undo) {
          problems.push({ code: 'cleanup_inverse_unknown', pointer: e.ptr, message: `${e.id} (${e.line}): ${undo.forms.length > 1
            ? `its undo command has more than one form in the locked tree, such as ${undo.forms.map((form) => JSON.stringify(form)).join(' and ')}, and the program does not choose. Write the one that undoes this line into manual_cleanup_blocks, with cleanup_mode "manual"`
            : undo.no_undo}` });
          continue;
        }
        if (isRecord(undo)) {
          problems.push(undo.unread === null
            ? { code: 'command_not_in_tree', pointer: e.ptr, message: `${e.id} (${e.line}) is not a complete command of the locked command tree, so nothing can be said of its undo command. See its syntax with cmd-lookup.ts --check '<command>'` }
            : { code: 'command_not_settled', pointer: e.ptr, message: `${e.id} (${e.line}): ${undo.unread}. So nothing can be said of its undo command` });
          continue;
        }
        command = undo;
      } else {
        if (isReadOnlyCommand(e.line, ctx.policy) || ctx.configures?.(e.line, e.input_register) === false) continue;
        const inv = deriveInverseCommand(e.line, ctx.policy, ctx.catalogPaths);
        if (!inv?.isPaired && (isRunnerCovered(ctx.runnerCleanup, e.object, e.line) || !ctx.policy)) continue;
        command = inv?.command ?? null;
      }
      if (cleanupMode === 'none') { problems.push({ code: 'cleanup_mode_invalid', pointer: e.ptr, message: `${e.id} (${e.line}) modifies configuration and requires cleanup; cannot use cleanup_mode: "none"` }); continue; }
      if (!command) { problems.push({ code: 'cleanup_inverse_unknown', pointer: e.ptr, message: `${e.id} (${e.line}) has no undo command that the product declares and that may be sent on ${e.object}.${e.method}` }); continue; }
      const asked = ctx.dialogue?.asks(e.object, e.method, command), added = (line: string): Undo => ({ id: `cleanup_${e.id}`, of: entries.indexOf(e), object: e.object, method: e.method, line, refs: e.refs, session: e.session, origin: { at: e.ptr, added: UNDOES, line } });
      out.push({ ...added(command), keywords: asked?.prompt, ...(e.input_register && (command.includes('{}') || command.includes('{0}')) ? { input_register: e.input_register } : {}) }, ...(asked ? [added(asked.answer)] : []));
    }
    leftOut = leftOut.filter((undo) => !out.some((one) => one.object === undo.object && one.line === undo.line && one.session?.id === undo.session && ctx.scopeOf?.(one) === undo.scope));
    // What was set up last is undone first, whoever wrote the undo: written ahead of the others, a right one was refused as missing.
    return out.sort((a, b) => b.of - a.of);
  };
  // A step or a block that puts a file on a host becomes the commands that carry it.
  const hostFile = (call: Record<string, unknown>, pointer: string): string[] | null => {
    if (call.file === undefined) return null;
    const file = isRecord(call.file) ? call.file : {}, allowed = ctx.profile?.allowed.find((a) => a.object === call.object && a.method === call.method);
    const problem = ctx.profile && !Object.values(allowed?.parameters ?? {}).includes('host_shell') ? `${String(call.object)}.${String(call.method)} is no shell of a test host; file goes to one`
      : Array.isArray(call.args) && call.args.length ? 'a call with file has args [] (the program writes the command)'
      : file.content === undefined && file.from !== undefined ? `the text of ${JSON.stringify(file.from)}, the file beside the plan that file.from names, was not put into this plan`
      : typeof file.content !== 'string' || !file.content ? 'file.content is the full text of the file, or file.from names the file beside the plan that holds it' : hostFilePathProblem(file.path);
    if (problem) { problems.push({ code: 'host_file_invalid', pointer: `${pointer}/file`, message: problem }); return null; }
    moved(`${pointer}/file`, `${pointer}/args/0`);
    return hostFileLines(String(file.path), String(file.content));
  };
  // Where a written step or block, and an argument of it, stands in the plan as it is sent: a recorded address is looked up there.
  const sentIndex: number[] = [];
  /** One written step becomes the one that widens a terminal, where it needs that, the parts of its file and itself. */
  const sendsAs = (at: string, width: unknown, parts: number): void => {
    if (width) origins.push({ at, added: WIDENS });
    for (let n = 0; n < parts; n++) origins.push({ at, added: CARRIES });
    sentIndex.push(origins.push({ at }) - 1);
  };
  const sentPointer = (pointer: string): string => (sent.get(pointer) ?? pointer).replace(/^\/(steps|blocks)\/(\d+)\//, (_, kind: string, n: string) => `/${kind}/${sentIndex[Number(n)] ?? n}/`);
  // A call of a script may give its arguments by name or by place. The program writes the host and the script as the first two by place, where the
  // executor, the audit and the history of a case read them. The arguments of the script are one text of shell words, the third by place; the program
  // sets it with other quotes where the workbook could not hold it. What stands behind them by place are limits of the call: they get their names.
  const scriptArguments = (call: Record<string, unknown>, pointer: string): void => {
    const roles = Object.entries(ctx.profile?.allowed.find((a) => a.object === call.object && a.method === call.method)?.parameters ?? {}), named = (role: string) => roles.find((entry) => entry[1] === role)?.[0];
    const host = named('script_host'), script = named('script_name'), name = named('script_argument');
    if (host === undefined || script === undefined || !Array.isArray(call.args)) return;
    const args = [...call.args], keywords = isRecord(call.keywords) ? { ...call.keywords } : {};
    for (const [place, key] of [host, script].entries()) if (args.length === place && typeof keywords[key] === 'string') { args.push(keywords[key]); delete keywords[key]; moved(`${pointer}/keywords/${key}`, `${pointer}/args/${place}`); }
    const own = name === undefined ? 2 : 3, limits = roles.filter(([, role]) => role !== 'script_host' && role !== 'script_name' && role !== 'script_argument').map(([key]) => key);
    if (args.length > own && args.length - own <= limits.length && args.slice(own).every((value, n) => typeof value === 'string' && !Object.hasOwn(keywords, limits[n]!))) {
      args.splice(own).forEach((value, n) => { const text = String(value).trim(); keywords[limits[n]!] = /^\d{1,9}$/.test(text) ? Number(text) : text; moved(`${pointer}/args/${own + n}`, `${pointer}/keywords/${limits[n]}`); });
    }
    call.args = args; call.keywords = keywords;
    if (name === undefined) return;
    const [first, second, positional, ...more] = args, { [name]: byName, ...others } = keywords, given = args.length > 2 ? positional : byName;
    if (typeof given !== 'string' || more.length || args.length < 2 || (args.length > 2 && byName !== undefined)) return;
    const text = cellArguments(given.trim());
    call.args = text === '' ? [first, second] : [first, second, text]; call.keywords = others;
    if (args.length === 2) moved(`${pointer}/keywords/${name}`, `${pointer}/args/2`);
  };
  // The first call of the case to each shell of a test host is preceded by the one that widens its terminal.
  const widened = new Set<string>();
  const widthCall = (call: Record<string, unknown>): Record<string, unknown> | null => {
    const key = `${String(call.object)}.${String(call.method)}`;
    if (widened.has(key) || !Object.values(ctx.profile?.allowed.find((a) => a.object === call.object && a.method === call.method)?.parameters ?? {}).includes('host_shell')) return null;
    widened.add(key);
    const context = isRecord(call.keywords) ? call.keywords.context : undefined;
    return { object: call.object, method: call.method, args: [HOST_WIDTH_LINE], keywords: context === undefined ? {} : { context } };
  };
  /** Where each written step ends up: a file takes several commands and a first call one more, and the author counts steps as written. */
  const placed: number[] = [];
  const placedAt = (after: number, pointer: string): number => {
    if (after > placed.length) problems.push({ code: 'after_out_of_range', pointer, message: `after is ${after}, and this file has ${placed.length} ${ir.blocks?.length ? 'blocks with a call' : 'steps'}` });
    return placed[after - 1] ?? after;
  };
  let requirements: typeof ir.execution_requirements;
  let steps: Array<Record<string, unknown>> = [], expects: Array<Record<string, unknown>> = [], blocks: Array<Record<string, unknown>> = [], blockContext: Record<string, unknown> | undefined, criteria: Array<Record<string, unknown>> | undefined;
  if (Array.isArray(ir.blocks) && ir.blocks.length > 0) {
    const cleanTargets: Array<Cleanup & { ptr: string }> = [];
    blocks = sub(ir.blocks, '/blocks').flatMap((b, bi) => {
      const next: Record<string, unknown> = { ...b };
      let parts: string[] = [], width: Record<string, unknown> | null = null;
      if (isRecord(next.call)) {
        const { file: _file, ...call } = next.call as Record<string, unknown>;
        const lines = hostFile(next.call as Record<string, unknown>, `/blocks/${bi}/call`);
        if (lines) { call.args = [lines.at(-1)!]; parts = lines.slice(0, -1); }
        bindUnique(call);
        scriptArguments(call, `/blocks/${bi}/call`);
        next.call = call;
        width = widthCall(call);
        placed.push((placed.at(-1) ?? 0) + parts.length + (width ? 2 : 1));
      }
      sendsAs(`/blocks/${bi}`, width, parts.length);
      if (Array.isArray(next.assertions)) next.assertions = next.assertions.map((a, ai) => {
        if (!isRecord(a)) return a;
        const { locator, ...rest } = a, { quote, words } = sentenceOf(locator, `/blocks/${bi}/assertions/${ai}/locator`);
        return { ...rest, literal: typeof a.literal === 'string' ? a.literal : words, quote };
      });
      // A block that is a check itself serves an expected result like an assertion does.
      const q = isRecord(next.locator) && (next.kind === 'EXPECT_FROM' || next.kind === 'CAPTURE_COMPARE') ? sentenceOf(next.locator, `/blocks/${bi}/locator`).quote : takeLoc(next, 'locator', `/blocks/${bi}`);
      if (q || isRecord(next.locator)) { delete next.locator; next.quote = q ?? { reference: '', text: '' }; }
      // The check of the commands counts a device command whatever its block is for: one in an observation may need an undo, or be the undo of another.
      if (isRecord(next.call) && Array.isArray(next.call.args) && typeof next.call.args[0] === 'string') {
        const observed = next.kind !== 'CONFIG' && (next.kind !== 'STEP' || next.output !== undefined);
        cleanTargets.push({ id: String(next.id), object: String(next.call.object), method: String(next.call.method), line: next.call.args[0], session: sourceSession(next.call, observed ? null : `/blocks/${bi}/call`), input_register: typeof next.input_register === 'string' ? next.input_register : undefined, refs: Array.isArray(next.author_step_refs) ? next.author_step_refs as string[] : undefined, ptr: `/blocks/${bi}`, observed });
      }
      return [...(width ? [{ id: `${String(next.id)}_width`, kind: 'STEP', call: width, description: HOST_WIDTH_TEXT }] : []), ...parts.map((line, n) => ({ id: `${String(next.id)}_part${n + 1}`, kind: 'STEP', call: { ...(next.call as Record<string, unknown>), args: [line] }, ...(next.author_step_refs ? { author_step_refs: next.author_step_refs } : {}), ...(typeof next.description === 'string' ? { description: `${next.description}（第 ${n + 1} 段）` } : {}) })), next];
    });
    for (const c of deriveCleanups(cleanTargets, blocks.map((block) => block.call))) {
      // One command may be undone by more than one call, such as one that asks and its answer.
      let id = c.id; for (let n = 2; blocks.some((block) => block.id === id); n++) id = `${c.id}_${n}`;
      origins.push(c.origin); blocks.push({ id, kind: 'CONFIG', cleanup: true, ...(c.input_register ? { input_register: c.input_register } : {}), call: undoCall(c), ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` });
    }
    if (ir.block_context) {
      const rawCtx = sub(ir.block_context, '/block_context'), mapRow = (arr: Array<Record<string, unknown>> | undefined, p: string) => arr?.map((row, i) => { const r = { ...row }, q = takeLoc(r, 'locator', `${p}/${i}`); if (q) { delete r.locator; r.quote = q; } return r; }) ?? [];
      blockContext = { preconditions: mapRow(rawCtx.preconditions, '/block_context/preconditions'), causal_links: mapRow(rawCtx.causal_links, '/block_context/causal_links'), responders: mapRow(rawCtx.responders, '/block_context/responders') };
    }
    if (Array.isArray(ir.criteria)) criteria = sub(ir.criteria, '/criteria').map((c, ci) => { const next = { ...c }, { quote } = sentenceOf(next.locator, `/criteria/${ci}/locator`); delete next.locator; next.quote = quote; next.scope_root = ctx.knowledgeRoot; return next; });
  } else {
    const cleanTargets: Array<Cleanup & { ptr: string }> = [];
    steps = sub(ir.steps ?? [], '/steps').flatMap((s, si) => {
      const lines = hostFile(s as unknown as Record<string, unknown>, `/steps/${si}`);
      if (lines) s = { ...s, args: [lines.at(-1)!] };
      const width = widthCall(s as unknown as Record<string, unknown>);
      placed.push((placed.at(-1) ?? 0) + (lines?.length ?? 1) + (width ? 1 : 0));
      sendsAs(`/steps/${si}`, width, (lines?.length ?? 1) - 1);
      s = { ...s };
      bindUnique(s);
      scriptArguments(s, `/steps/${si}`);
      const { id, precondition_locator, file: _file, ...rest } = s, pre = precondition_locator ? quoteOf(precondition_locator, `/steps/${si}/precondition_locator`) : undefined;
      if (Array.isArray(s.args) && typeof s.args[0] === 'string' && !Object.values(ctx.profile?.allowed.find((a) => a.object === s.object && a.method === s.method)?.parameters ?? {}).includes('wait')) {
        cleanTargets.push({ id: id ?? `step_${si + 1}`, object: s.object, method: s.method, line: s.args[0], session: sourceSession(s, `/steps/${si}`), refs: s.author_step_refs, ptr: `/steps/${si}` });
      }
      const own = { ...rest, ...(pre ? { precondition_source: pre } : {}) };
      return [...(width ? [{ ...width, description: HOST_WIDTH_TEXT }] : []), ...(lines ?? []).slice(0, -1).map((line, n) => ({ ...own, args: [line], ...(typeof own.description === 'string' ? { description: `${own.description}（第 ${n + 1} 段）` } : {}) })), own];
    });
    for (const c of deriveCleanups(cleanTargets, steps)) { origins.push(c.origin); steps.push({ ...undoCall(c), cleanup: true, ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` }); }
    // How often a text stands in the output is asked by a count alone too.
    expects = sub(ir.expects ?? [], '/expects').map((e, ei) => { const { quote, words } = sentenceOf(e.locator, `/expects/${ei}/locator`), op = e.op ?? (e.count === undefined ? undefined : 'found_times'); return { ...(op ? { op } : {}), ...(e.count === undefined ? {} : { count: e.count }), ...(e.min === undefined ? {} : { min: e.min }), ...(e.max === undefined ? {} : { max: e.max }), ...(e.basis ? { basis: e.basis, rationale: e.rationale } : {}), text: e.text ?? words, quote, after: placedAt(e.after, `/expects/${ei}/after`) }; });
  }
  requirements = ir.execution_requirements?.map((row, i) => ({ ...row, after: placedAt(row.after, `/execution_requirements/${i}/after`) }));
  for (const [i, script] of (Array.isArray(ir.scripts) ? ir.scripts : []).entries()) if (isRecord(script) && script.program === undefined)
    problems.push({ code: 'script_invalid', pointer: `/scripts/${i}`, message: `the program of ${JSON.stringify(script.name) ?? 'a script without a name'} was not put into this plan: a script without program is the file of its name beside the plan` });
  const scripts = sub(ir.scripts, '/scripts');
  if (problems.length) return { ok: false, problems, addresses };
  // The Hub names the assertion of a linear plan by its place; the writer may name it by the id it gave the expectation. Where every name the slots give is an id
  // they are ids. Numbers that are all places are places otherwise, also where the ids are numbers that no longer agree with them.
  const unnamed = ir.blocks?.length ? 0 : (ir.expects ?? []).filter((e) => e.id === undefined).length;
  const nth = new Map(ir.blocks?.length ? [] : (ir.expects ?? []).flatMap((e, i): Array<[string, string]> => (e.id === undefined ? [] : [[e.id, String(i + 1)]])));
  const byId = (ir.slot_bindings ?? []).every((row) => row.assertions.every((id) => nth.has(id)));
  const slotsMap = (ir.slot_bindings ?? (ctx.recomposition?.expected_slots ?? []).map((s) => ({ slot: s, assertions: [] as string[] }))).map((row) => ({ ...row, assertions: !byId && row.assertions.every((id) => /^[1-9]\d*$/.test(id) && Number(id) <= nth.size + unnamed) ? row.assertions : row.assertions.map((id) => nth.get(id) ?? id) }));
  // Two kept values are the same when each is found in the other. The program makes the second of the two checks and names it <id>_reverse, so an entry that names the block has both.
  const twice = new Set((ir.blocks ?? []).flatMap((block) => (block.kind === 'CAPTURE_COMPARE' && block.relation === 'same' ? [block.id] : [])));
  const obligations = ir.obligations ? sub(ir.obligations, '/obligations').map((row) => (Array.isArray(row.assertions) ? { ...row, assertions: [...new Set(row.assertions.flatMap((id) => (twice.has(id) ? [id, `${id}_reverse`] : [id])))] } : row)) : undefined;
  const applied = appliedBindings(ir.address_bindings, addrResult.resolved, uses.map((use) => ({ ...use, pointer: sentPointer(use.pointer) })));
  const data: Record<string, unknown> = {
    bucket: ctx.profileBed, blocks, steps, expects, ...(requirements ? { execution_requirements: requirements } : {}), replacements: applied.replacements,
    ...(blockContext ? { block_context: blockContext } : {}), ...(criteria ? { criteria } : {}),
    ...(obligations ? { obligations } : {}), ...(scripts?.length ? { scripts } : {}),
    ...(ctx.recomposition ? { recomposition: { receipt: ctx.recomposition.receipt, ...(ctx.recomposition.record_sha256 ? { record_sha256: ctx.recomposition.record_sha256 } : {}), case_id: ctx.recomposition.case_id, slots: slotsMap, rebindings: applied.rebindings } } : {}),
  };
  const payload: LoweredPlanPayload = { item: ir.item, handling: 'handled', slots: { plan: [{ text: ir.text ?? '程序由 plan-ir@1 确定性下沉', quotes, data }] } };
  PLACES.set(payload, placesIn(ir, { list: blocks.length ? 'blocks' : 'steps', origins, written, bindings: applied.keys, quotedAt }));
  return { ok: true, payload, addresses, ...(leftOut.length ? { left_out: leftOut.map(({ pointer, object, line }) => ({ pointer, object, line })) } : {}) };
}
