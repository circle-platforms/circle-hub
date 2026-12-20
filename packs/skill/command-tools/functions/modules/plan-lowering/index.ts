// Deterministic lowering and literal-leak guard for model-authored execution plan IR (plan-ir@1).
import BASE_IR_SCHEMA from './plan-ir.schema.json' with { type: 'json' };

export const PLAN_IR_SCHEMA_VERSION = 'plan-ir@1';
export { BASE_IR_SCHEMA };

export type AddressBindingRole = 'dut_interface' | 'backend_server' | 'client_host' | 'leased_ip' | 'custom';
export type AddressFamily = 'ipv4' | 'ipv6';
export type CleanupMode = 'auto' | 'none' | 'manual';
export interface AddressServiceSelector { proto: 'tcp' | 'udp'; port: number; name?: string; application?: string }
export interface AddressBindingSpec { role: AddressBindingRole; family: AddressFamily; device?: string; same_subnet_as?: string; exclude_seats?: string[]; literal?: string; author_case_literal?: string; service?: AddressServiceSelector }
export type QuoteLocator = { reference: string; line_range?: [number, number]; span?: [number, number] } | { atom_id: string; span?: [number, number] };
export interface IrCall { object: string; method: string; args: string[]; keywords: Record<string, string | number> }
export interface ManualCleanupSpec { step_or_block_id: string; call: IrCall; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator; reason: string; rationale: string }
export interface ModelPlanIr {
  schema: 'plan-ir@1'; item: string; handling: string; reason?: string; text?: string;
  address_bindings?: Record<string, AddressBindingSpec>; cleanup_mode?: CleanupMode; manual_cleanup_blocks?: ManualCleanupSpec[]; slot_bindings?: Array<{ slot: string; assertions: string[] }>;
  steps?: Array<{ id?: string; object: string; method: string; args: string[]; keywords: Record<string, string | number>; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator }>;
  execution_requirements?: Array<{ after: number; expectation: string; criterion: string }>;
  expects?: Array<{ id?: string; op?: 'not_found' | 'equals'; after: number; text?: string; locator: QuoteLocator; basis?: 'model_judgment'; rationale?: string }>;
  blocks?: Array<Record<string, unknown>>; block_context?: { preconditions?: Array<Record<string, unknown>>; causal_links?: Array<Record<string, unknown>>; responders?: Array<Record<string, unknown>> };
  criteria?: Array<Record<string, unknown>>; obligations?: Array<Record<string, unknown>>;
}
export interface LoweringPolicy { read_only: string[]; inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives?: string[][] }
export interface LoweringRunnerCleanup { objects: string[]; rules: Array<{ prefixes: string[]; clears?: string[] }> }
export interface LoweringIface { family: AddressFamily; address: string; value: bigint; prefix: number; subnet: string }
export interface LoweringDevice { name: string; type: string; ipv4: LoweringIface[]; ipv6: LoweringIface[] }
export interface LoweringBed { name: string; devices: LoweringDevice[]; services: Array<{ host: string; ip: string; proto: string; port: number; name?: string; application?: string }> }
export interface LoweringLease { key: string; until: string | null; mine?: boolean }
interface Session { id: string; object: string; method: string; segment: string | null; identity: string }
export interface LoweringProfile { execution_contexts?: readonly Session[]; block_model?: boolean; bed: string; seats: Array<{ object: string; device: string; ordinal: number }>; allowed: Array<{ object: string; method: string; parameters: Record<string, string>; unsupplied?: string[] }> }
export interface LoweringContract { enabled: Array<{ object: string; method: string; parameters: Array<{ name: string; kind: string; required: boolean; redacted?: boolean }> }>; block_model?: { operators?: Array<{ op: string }>; relations?: string[]; cell_table_formats?: string[]; cell_methods?: Array<{ object: string; method: string }>; cell_inputs?: boolean; capture_registers?: boolean; output_methods?: Array<{ object: string; method: string; output: string }> } }
export interface CleanupSource { object: string; method: string; line: string; ptr: string; input_register?: string; session?: Session }
export interface PlanLoweringContext {
  knowledgeRoot: string; profileBed: string; profile?: LoweringProfile; bed?: LoweringBed; leases?: readonly LoweringLease[]; now?: string; knowledgeTexts: ReadonlyMap<string, string>;
  atoms?: ReadonlyArray<{ atom_id: string; text: string; reference: string }>; recomposition?: { receipt: string; record_sha256?: string; case_id: string; expected_slots?: string[] };
  policy?: LoweringPolicy | null; runnerCleanup?: LoweringRunnerCleanup | null; catalogPaths?: ReadonlySet<string>;
  /** Whether a device line writes configuration, read from the locked catalog's declared access levels; false makes the line owe no cleanup. Absent: every line outside read_only does. */
  configures?: (line: string, inputRegister?: string) => boolean;
  /** Only live operations are returned, by original pointer. A null inverse is unresolved. */
  requiredInverses?: (operations: readonly CleanupSource[]) => ReadonlyMap<string, string | null>;
}
export interface PlanLoweringProblem { code: string; pointer: string; message: string }
export interface PlanReviewFlag { block_id: string; code: string; status: 'unconfirmed'; reason: string }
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
const isRfc3849Literal = (text: string): boolean => { const v6 = parseV6(text); return v6 !== null && (v6 >> 96n) === 0x20010db8n; };
const extractIpTokens = (text: string): string[] => [...text.matchAll(/(?<![0-9a-fA-F:.])((?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)(?![0-9a-fA-F:.])/g)].map((m) => m[1]!).filter(Boolean);
const splitTokens = (line: string): string[] => [...line.trim().matchAll(/'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g)].map((m) => m[1] ?? (m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1') : m[3]!));
const formatTokens = (tokens: readonly string[]): string => tokens.map((t) => (/[\s"'\\]/.test(t) || t === '' ? `"${t.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"` : t)).join(' ');
const pathFromPrefix = (prefix: string): string[] => prefix.split('/').slice(2).map((s) => decodeURIComponent(s));
const isReadOnlyCommand = (line: string, policy: LoweringPolicy | null | undefined): boolean => Boolean(policy?.read_only.some((prefix) => { const w = pathFromPrefix(prefix), t = splitTokens(line); return w.length > 0 && t.length >= w.length && w.every((x, i) => t[i] === x); }));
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
    return { type: 'object', additionalProperties: false, required: ['object', 'method', 'args', 'keywords'], properties: { object: { const: allowed.object }, method: { const: allowed.method }, args: { type: 'array', items: { type: 'string' } }, keywords: { type: 'object', additionalProperties: false, properties: kwProps, ...(requiredKw.length ? { required: requiredKw } : {}) } } };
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
    }
    if (ops?.length && isRecord(blocks.op)) blocks.op.enum = ops;
    if (ops?.length && isRecord(blocks.assertions) && isRecord(blocks.assertions.items) && isRecord(blocks.assertions.items.properties) && isRecord(blocks.assertions.items.properties.op)) blocks.assertions.items.properties.op.enum = ops;
    if (isRecord(blocks.relation)) blocks.relation.enum = [...rels];
    if (isRecord(blocks.table) && isRecord(blocks.table.properties) && isRecord(blocks.table.properties.format)) blocks.table.properties.format.enum = [...fmts];
  }
  const crit = isRecord(props.criteria) && isRecord(props.criteria.items) && isRecord(props.criteria.items.properties) ? props.criteria.items.properties : null;
  if (crit && ops?.length && isRecord(crit.operator)) crit.operator.enum = ops;
  return out;
}

/** Fail closed if model IR leaks RFC 3849 literals, bed IP literals, runtime metadata, quote.text, or rule-derivable manual cleanup. */
export function assertNoLoweredLiterals(ir: unknown, options: { bed?: LoweringBed; leases?: readonly LoweringLease[]; now?: string; policy?: LoweringPolicy | null; runnerCleanup?: LoweringRunnerCleanup | null; catalogPaths?: ReadonlySet<string> } = {}): PlanLoweringProblem[] {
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
      if (k === 'author_case_literal') continue;
      if (k === 'scope_root') push('forbidden_runtime_metadata', `${ptr}/scope_root`, 'scope_root is populated by lowering; omit it from model IR');
      else if (k === 'cleanup' && ir.cleanup_mode !== 'manual') push('forbidden_manual_cleanup', `${ptr}/cleanup`, 'cleanup_mode is auto/none; omit per-step cleanup fields');
      else scan(v, `${ptr}/${k}`, checkBed && !(ptr.startsWith('/address_bindings') && k === 'literal' && node.role === 'custom'));
    }
  };
  for (const [k, checkBed] of [['address_bindings', true], ['steps', true], ['expects', true], ['blocks', true], ['criteria', false], ['manual_cleanup_blocks', true], ['block_context', false]] as const) {
    if (ir[k] !== undefined) scan(ir[k], `/${k}`, checkBed);
  }
  if (ir.cleanup_mode === 'manual' && Array.isArray(ir.manual_cleanup_blocks)) {
    const targets = new Map<string, { object: string; line: string }>();
    (Array.isArray(ir.steps) ? ir.steps : []).forEach((s, i) => { if (isRecord(s) && Array.isArray(s.args)) targets.set(typeof s.id === 'string' ? s.id : `step_${i + 1}`, { object: String(s.object ?? ''), line: typeof s.args[0] === 'string' ? s.args[0] : '' }); });
    for (const b of Array.isArray(ir.blocks) ? ir.blocks : []) if (isRecord(b) && typeof b.id === 'string' && isRecord(b.call) && Array.isArray(b.call.args)) targets.set(b.id, { object: String(b.call.object ?? ''), line: typeof b.call.args[0] === 'string' ? b.call.args[0] : '' });
    ir.manual_cleanup_blocks.forEach((m, idx) => {
      const t = isRecord(m) && typeof m.step_or_block_id === 'string' ? targets.get(m.step_or_block_id) : undefined;
      if (!t?.line) return;
      if (isReadOnlyCommand(t.line, options.policy) || deriveInverseCommand(t.line, options.policy, options.catalogPaths) !== null || isRunnerCovered(options.runnerCleanup, t.object, t.line)) {
        push('manual_cleanup_not_allowed', `/manual_cleanup_blocks/${idx}`, `${m.step_or_block_id} already has a rule-derived undo command or executor cleanup; manual cleanup does not apply`);
      }
    });
  }
  return problems;
}

function ifaceContains(iface: LoweringIface, family: AddressFamily, value: bigint): boolean {
  if (iface.family !== family) return false;
  const width = family === 'ipv4' ? 32 : 128;
  if (!Number.isInteger(iface.prefix) || iface.prefix < 0 || iface.prefix > width) return false;
  const shift = BigInt(width - iface.prefix);
  return (iface.value >> shift) === (value >> shift);
}

function resolveServiceEndpoint(
  svc: LoweringBed['services'][number],
  family: AddressFamily,
  reqSubnet: string | null,
  bed: LoweringBed,
): { ip: string; subnet: string | null; value: bigint; key: string } | null {
  const svcKey = addressKeyOf(svc.ip);
  if (!svcKey || svcKey.family !== family) return null;
  const hostDev = bed.devices.find((d) => d.name === svc.host);
  if (hostDev) {
    for (const iface of family === 'ipv4' ? hostDev.ipv4 : hostDev.ipv6) {
      const ifaceKey = addressKeyOf(iface.address);
      if (!ifaceKey || ifaceKey.key !== svcKey.key) continue;
      if (reqSubnet !== null && iface.subnet !== reqSubnet) return null;
      return { ip: iface.address, subnet: iface.subnet, value: ifaceKey.value, key: ifaceKey.key };
    }
  }
  const containing: LoweringIface[] = [];
  for (const dev of bed.devices) {
    for (const iface of family === 'ipv4' ? dev.ipv4 : dev.ipv6) {
      if (ifaceContains(iface, family, svcKey.value)) containing.push(iface);
    }
  }
  if (reqSubnet !== null) {
    const matched = containing.find((iface) => iface.subnet === reqSubnet);
    return matched ? { ip: svc.ip, subnet: matched.subnet, value: svcKey.value, key: svcKey.key } : null;
  }
  containing.sort((a, b) => b.prefix - a.prefix || (a.subnet < b.subnet ? -1 : a.subnet > b.subnet ? 1 : 0));
  return { ip: svc.ip, subnet: containing[0]?.subnet ?? null, value: svcKey.value, key: svcKey.key };
}

function pickAddressCandidate(spec: AddressBindingSpec, reqSubnet: string | null, ctx: PlanLoweringContext, seatOrdinal: ReadonlyMap<string, number>): { ip: string; subnet: string | null } | null {
  if (spec.role === 'custom') {
    const p = spec.literal && !isRfc3849Literal(spec.literal) ? addressKeyOf(spec.literal) : null;
    return p && p.family === spec.family ? { ip: spec.literal!, subnet: null } : null;
  }
  if (!ctx.bed) return null;
  const excluded = new Set(spec.exclude_seats ?? []);
  if (spec.role === 'leased_ip') {
    const prefix = `bed/${ctx.bed.name}/ip/`, nowMs = Date.parse(ctx.now ?? new Date(0).toISOString());
    const cands = (ctx.leases ?? []).filter((l) => l.mine === true && (l.until === null || Date.parse(l.until) > nowMs) && l.key.startsWith(prefix))
      .map((l) => ({ ip: l.key.slice(prefix.length), parsed: addressKeyOf(l.key.slice(prefix.length)) }))
      .filter((c): c is { ip: string; parsed: NonNullable<ReturnType<typeof addressKeyOf>> } => Boolean(c.parsed) && c.parsed!.family === spec.family)
      .sort((a, b) => (a.parsed.value < b.parsed.value ? -1 : a.parsed.value > b.parsed.value ? 1 : 0));
    return cands[0] ? { ip: cands[0].ip, subnet: reqSubnet } : null;
  }
  const cands: Array<{ ordinal: number; device: string; value: bigint; ip: string; subnet: string | null }> = [];
  for (const dev of ctx.bed.devices) {
    if ((spec.device && dev.name !== spec.device) || excluded.has(dev.name)) continue;
    const okRole = spec.role === 'dut_interface' ? dev.type === 'load-balancer' : spec.role === 'backend_server' ? dev.type === 'server' : dev.type !== 'load-balancer' && dev.type !== 'console';
    if (!okRole) continue;
    for (const iface of spec.family === 'ipv4' ? dev.ipv4 : dev.ipv6) if (!reqSubnet || iface.subnet === reqSubnet) cands.push({ ordinal: seatOrdinal.get(dev.name) ?? 9999, device: dev.name, value: iface.value, ip: iface.address, subnet: iface.subnet });
  }
  if (spec.role === 'backend_server') {
    const addServices = (nonServerOnly: boolean) => {
      for (const svc of ctx.bed!.services) {
        if (svc.proto === 'local') continue;
        if ((spec.device && svc.host !== spec.device) || excluded.has(svc.host)) continue;
        const hostDev = ctx.bed!.devices.find((d) => d.name === svc.host);
        const isServerHost = !hostDev || hostDev.type === 'server';
        if (nonServerOnly ? isServerHost : !isServerHost) continue;
        const ep = resolveServiceEndpoint(svc, spec.family, reqSubnet, ctx.bed!);
        if (ep) cands.push({ ordinal: seatOrdinal.get(svc.host) ?? 9999, device: svc.host, value: ep.value, ip: ep.ip, subnet: ep.subnet });
      }
    };
    addServices(false);
    if (spec.device !== undefined || cands.length === 0) addServices(true);
  }
  cands.sort((a, b) => a.ordinal - b.ordinal || (a.device < b.device ? -1 : a.device > b.device ? 1 : 0) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  return cands[0] ? { ip: cands[0].ip, subnet: cands[0].subnet } : null;
}

function pickServiceAddress(
  key: string,
  spec: AddressBindingSpec,
  reqSubnet: string | null,
  ctx: PlanLoweringContext,
): { ok: true; pick: { ip: string; subnet: string | null } } | { ok: false; problem: PlanLoweringProblem } {
  const svcSpec = spec.service!;
  const pointer = `/address_bindings/${key}/service`;
  if (spec.role !== 'backend_server') {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `service 仅适用于 role 为 backend_server 的地址绑定（当前为 ${spec.role}）`,
      },
    };
  }
  const excluded = new Set(spec.exclude_seats ?? []);
  const byKey = new Map<string, { ip: string; subnet: string | null; value: bigint }>();
  for (const svc of ctx.bed?.services ?? []) {
    if (svc.proto !== svcSpec.proto || svc.port !== svcSpec.port) continue;
    if (svcSpec.name !== undefined && svc.name !== svcSpec.name) continue;
    if (svcSpec.application !== undefined && svc.application !== svcSpec.application) continue;
    if (excluded.has(svc.host) || (spec.device && svc.host !== spec.device)) continue;
    const ep = ctx.bed ? resolveServiceEndpoint(svc, spec.family, reqSubnet, ctx.bed) : null;
    if (!ep) continue;
    const prev = byKey.get(ep.key);
    if (!prev || (prev.subnet === null && ep.subnet !== null) || (prev.subnet === ep.subnet && ep.ip < prev.ip)) {
      byKey.set(ep.key, { ip: ep.ip, subnet: ep.subnet, value: ep.value });
    }
  }
  const distinct = [...byKey.values()].sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  const qualifiers = [
    ...(spec.device ? [`device=${spec.device}`] : []),
    `${svcSpec.proto}/${svcSpec.port}`,
    ...(svcSpec.name ? [`name=${svcSpec.name}`] : []),
    ...(svcSpec.application ? [`application=${svcSpec.application}`] : []),
  ].join(' ');
  if (distinct.length === 0) {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `SOURCE_ABSENT: no registered service address matches ${qualifiers} (${spec.family}${reqSubnet ? `, subnet ${reqSubnet}` : ''})`,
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

function resolveAddressBindings(bindings: Record<string, AddressBindingSpec> | undefined, ctx: PlanLoweringContext) {
  const resolved = new Map<string, { ip: string; subnet: string | null }>(), replacements: Array<{ case: string; bed: string }> = [], problems: PlanLoweringProblem[] = [];
  if (!bindings) return { resolved, replacements, problems };
  const remaining = new Set(Object.keys(bindings).sort()), seatOrdinal = new Map((ctx.profile?.seats ?? []).map((s) => [s.device, s.ordinal]));
  while (remaining.size > 0) {
    let progressed = false;
    for (const key of [...remaining]) {
      const spec = bindings[key]!;
      if (spec.same_subnet_as && remaining.has(spec.same_subnet_as)) continue;
      if (spec.same_subnet_as && !resolved.has(spec.same_subnet_as)) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/same_subnet_as`, message: `same_subnet_as target ${spec.same_subnet_as} is undeclared or cyclic` });
      else {
        const reqSubnet = spec.same_subnet_as ? resolved.get(spec.same_subnet_as)!.subnet : null;
        let pick: { ip: string; subnet: string | null } | null = null;
        if (spec.service !== undefined) {
          const svcRes = pickServiceAddress(key, spec, reqSubnet, ctx);
          if (!svcRes.ok) problems.push(svcRes.problem);
          else pick = svcRes.pick;
        } else {
          pick = pickAddressCandidate(spec, reqSubnet, ctx, seatOrdinal);
          if (!pick) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}`, message: `SOURCE_ABSENT: no available test-environment address for ${spec.role}/${spec.family}${reqSubnet ? ` (subnet ${reqSubnet})` : ''}` });
        }
        if (pick) {
          resolved.set(key, pick);
          if (spec.author_case_literal) {
            const ak = addressKeyOf(spec.author_case_literal), bk = addressKeyOf(pick.ip);
            if (ak && bk && ak.family === bk.family) {
              const existing = replacements.find((r) => addressKeyOf(r.case)?.key === ak.key);
              if (!existing) replacements.push({ case: spec.author_case_literal, bed: pick.ip });
              else if (addressKeyOf(existing.bed)?.key !== bk.key) {
                problems.push({
                  code: 'address_binding_unresolved',
                  pointer: `/address_bindings/${key}/author_case_literal`,
                  message: `同一作者原地址 ${spec.author_case_literal} 不能同时映射到两个不同目标地址（${existing.bed} 与 ${pick.ip}）`,
                });
              }
            }
          }
        }
      }
      remaining.delete(key); progressed = true;
    }
    if (!progressed) { for (const k of remaining) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${k}`, message: 'address_bindings contains a same_subnet_as dependency cycle' }); break; }
  }
  return { resolved, replacements, problems };
}

function substituteAddressTokens<T>(value: T, resolved: ReadonlyMap<string, { ip: string }>, declared: ReadonlySet<string>, pointer: string, problems: PlanLoweringProblem[]): T {
  if (typeof value === 'string') return value.replace(/\$\{addr:([a-zA-Z0-9_]+)\}/g, (m, k: string) => {
    const hit = resolved.get(k);
    if (hit) return hit.ip;
    if (!declared.has(k)) problems.push({ code: 'address_binding_unresolved', pointer, message: `Undeclared address placeholder \${addr:${k}}` });
    return m;
  }) as unknown as T;
  if (Array.isArray(value)) return value.map((v, i) => substituteAddressTokens(v, resolved, declared, `${pointer}/${i}`, problems)) as unknown as T;
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substituteAddressTokens(v, resolved, declared, `${pointer}/${k}`, problems)])) as unknown as T;
  return value;
}

function resolveQuoteLocator(locator: QuoteLocator, ctx: PlanLoweringContext, pointer: string, problems: PlanLoweringProblem[]): { reference: string; text: string } | null {
  let reference = '', source = '';
  if ('atom_id' in locator) {
    const atom = ctx.atoms?.find((a) => a.atom_id === locator.atom_id);
    if (!atom) { problems.push({ code: 'quote_source_absent', pointer, message: `SOURCE_ABSENT: atom_id ${locator.atom_id} not found` }); return null; }
    reference = atom.reference; source = atom.text;
  } else {
    reference = locator.reference;
    const raw = ctx.knowledgeTexts.get(reference);
    if (raw === undefined) { problems.push({ code: 'quote_source_absent', pointer, message: `SOURCE_ABSENT: reference ${reference} not found in frozen knowledge` }); return null; }
    source = raw;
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

/** Deterministically lower a validated ModelPlanIr into Hub slots.schema.json shape + review_flags. */
export function lowerPlanIr(rawIr: unknown, ctx: PlanLoweringContext): { ok: true; payload: LoweredPlanPayload; review_flags: PlanReviewFlag[] } | { ok: false; problems: PlanLoweringProblem[] } {
  const guardProblems = assertNoLoweredLiterals(rawIr, { bed: ctx.bed, leases: ctx.leases, now: ctx.now, policy: ctx.policy, runnerCleanup: ctx.runnerCleanup, catalogPaths: ctx.catalogPaths });
  if (guardProblems.length) return { ok: false, problems: guardProblems };
  const ir = rawIr as ModelPlanIr;
  if (ir.handling === 'skipped') return { ok: true, payload: { item: ir.item, handling: 'skipped', ...(ir.reason ? { reason: ir.reason } : {}) }, review_flags: [] };
  const problems: PlanLoweringProblem[] = [], quotes: Array<{ reference: string; text: string }> = [], review_flags: PlanReviewFlag[] = [];
  const addrResult = resolveAddressBindings(ir.address_bindings, ctx);
  problems.push(...addrResult.problems);
  const addQuote = (q: { reference: string; text: string } | null) => { if (q && !quotes.some((e) => e.reference === q.reference && e.text === q.text)) quotes.push(q); };
  const declaredAddresses = new Set(Object.keys(ir.address_bindings ?? {}));
  const cleanupMode: CleanupMode = ir.cleanup_mode ?? 'auto', sub = <T>(v: T, p: string) => substituteAddressTokens(v, addrResult.resolved, declaredAddresses, p, problems);
  const takeLoc = (obj: Record<string, unknown>, key: string, ptr: string) => { if (!isRecord(obj[key])) return undefined; const q = resolveQuoteLocator(obj[key] as QuoteLocator, ctx, `${ptr}/${key}`, problems); addQuote(q); return q; };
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
  const sourceSession = (call: Record<string, unknown>, pointer: string) => {
    const object = String(call.object), method = String(call.method);
    const id = isRecord(call.keywords) ? call.keywords.context : undefined;
    const available = sessions(object, method);
    if (id === undefined && !available) return undefined;
    const found = (available ?? []).filter(s => s.id === id);
    if (found.length === 1) return found[0];
    problems.push({ code: 'invalid_ir', pointer: pointer + '/keywords/context', message: `Received context=${JSON.stringify(id)}; the execution contexts allowed for ${object}.${method} are ${JSON.stringify((available ?? []).map(s => s.id))}` });
  };
  type Cleanup = { id: string; object: string; line: string; method: string; refs?: string[]; input_register?: string; session?: Session };
  const cleanupKeywords = (c: Cleanup) => c.session ? { context: c.session.id } : {};
  const deriveCleanups = (entries: ReadonlyArray<Cleanup & { ptr: string }>) => {
    const out: Cleanup[] = [];
    const coveredIds = new Set<string>();
    if (cleanupMode === 'manual') {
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
        const cleanId = m.step_or_block_id.startsWith('cleanup_') ? m.step_or_block_id : `cleanup_${m.step_or_block_id}`;
        coveredIds.add(m.step_or_block_id);
        coveredIds.add(stepId);
        out.push({ id: cleanId, object: call.object, method: call.method, line: call.args[0] ?? '', refs: m.author_step_refs, session });
        review_flags.push({ block_id: cleanId, code: 'manual_inverse_unverified', status: 'unconfirmed', reason: m.reason });
      }
    }
    const cli = entries.filter(e => e.line && isCliCall(e.object, e.method));
    const required = ctx.requiredInverses?.(cli);
    for (let i = cli.length - 1; i >= 0; i--) {
      const e = cli[i]!;
      if (coveredIds.has(e.id)) continue;
      let command: string | null;
      if (required) {
        if (!required.has(e.ptr)) continue;
        command = required.get(e.ptr)!;
      } else {
        if (isReadOnlyCommand(e.line, ctx.policy) || ctx.configures?.(e.line, e.input_register) === false) continue;
        const inv = deriveInverseCommand(e.line, ctx.policy, ctx.catalogPaths);
        if (!inv?.isPaired && (isRunnerCovered(ctx.runnerCleanup, e.object, e.line) || !ctx.policy)) continue;
        command = inv?.command ?? null;
      }
      if (cleanupMode === 'none') { problems.push({ code: 'cleanup_mode_invalid', pointer: e.ptr, message: `${e.id} (${e.line}) modifies configuration and requires cleanup; cannot use cleanup_mode: "none"` }); continue; }
      if (!command) { problems.push({ code: 'cleanup_inverse_unknown', pointer: e.ptr, message: `${e.id} (${e.line}) has no declared undo rule or executor cleanup; declare a product rule or use cleanup_mode: "manual"` }); continue; }
      out.push({ id: `cleanup_${e.id}`, object: e.object, method: e.method, line: command, refs: e.refs, session: e.session,
        ...(e.input_register && (command.includes('{}') || command.includes('{0}')) ? { input_register: e.input_register } : {}) });
    }
    return out;
  };
  let steps: Array<Record<string, unknown>> = [], expects: Array<Record<string, unknown>> = [], blocks: Array<Record<string, unknown>> = [], blockContext: Record<string, unknown> | undefined, criteria: Array<Record<string, unknown>> | undefined;
  if (Array.isArray(ir.blocks) && ir.blocks.length > 0) {
    const cleanTargets: Array<Cleanup & { ptr: string }> = [];
    blocks = sub(ir.blocks, '/blocks').map((b, bi) => {
      const next = { ...b };
      if (isRecord(next.call)) {
        const call = { ...next.call };
        bindUnique(call);
        next.call = call;
      }
      if (Array.isArray(next.assertions)) next.assertions = next.assertions.map((a, ai) => {
        if (!isRecord(a)) return a;
        const { locator, ...rest } = a, q = resolveQuoteLocator(locator as QuoteLocator, ctx, `/blocks/${bi}/assertions/${ai}/locator`, problems); addQuote(q);
        return { ...rest, literal: typeof a.literal === 'string' ? a.literal : (q?.text ?? ''), quote: q ?? { reference: '', text: '' } };
      });
      const q = takeLoc(next, 'locator', `/blocks/${bi}`);
      if (q || isRecord(next.locator)) { delete next.locator; next.quote = q ?? { reference: '', text: '' }; }
      if ((next.kind === 'CONFIG' || (next.kind === 'STEP' && next.output === undefined)) && isRecord(next.call) && Array.isArray(next.call.args) && typeof next.call.args[0] === 'string') {
        cleanTargets.push({ id: String(next.id), object: String(next.call.object), method: String(next.call.method), line: next.call.args[0], session: sourceSession(next.call, `/blocks/${bi}/call`), input_register: typeof next.input_register === 'string' ? next.input_register : undefined, refs: Array.isArray(next.author_step_refs) ? next.author_step_refs as string[] : undefined, ptr: `/blocks/${bi}` });
      }
      return next;
    });
    for (const c of deriveCleanups(cleanTargets)) blocks.push({ id: c.id, kind: 'CONFIG', cleanup: true, ...(c.input_register ? { input_register: c.input_register } : {}), call: { object: c.object, method: c.method, args: [c.line], keywords: cleanupKeywords(c) }, ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` });
    if (ir.block_context) {
      const rawCtx = sub(ir.block_context, '/block_context'), mapRow = (arr: Array<Record<string, unknown>> | undefined, p: string) => arr?.map((row, i) => { const r = { ...row }, q = takeLoc(r, 'locator', `${p}/${i}`); if (q) { delete r.locator; r.quote = q; } return r; }) ?? [];
      blockContext = { preconditions: mapRow(rawCtx.preconditions, '/block_context/preconditions'), causal_links: mapRow(rawCtx.causal_links, '/block_context/causal_links'), responders: mapRow(rawCtx.responders, '/block_context/responders') };
    }
    if (Array.isArray(ir.criteria)) criteria = sub(ir.criteria, '/criteria').map((c, ci) => { const next = { ...c }, q = takeLoc(next, 'locator', `/criteria/${ci}`); delete next.locator; next.quote = q ?? { reference: '', text: '' }; next.scope_root = ctx.knowledgeRoot; return next; });
  } else {
    const cleanTargets: Array<Cleanup & { ptr: string }> = [];
    steps = sub(ir.steps ?? [], '/steps').map((s, si) => {
      bindUnique(s);
      const { id, precondition_locator, ...rest } = s, pre = precondition_locator ? resolveQuoteLocator(precondition_locator, ctx, `/steps/${si}/precondition_locator`, problems) : undefined;
      if (pre) addQuote(pre);
      if (Array.isArray(s.args) && typeof s.args[0] === 'string' && !Object.values(ctx.profile?.allowed.find((a) => a.object === s.object && a.method === s.method)?.parameters ?? {}).includes('wait')) {
        cleanTargets.push({ id: id ?? `step_${si + 1}`, object: s.object, method: s.method, line: s.args[0], session: sourceSession(s, `/steps/${si}`), refs: s.author_step_refs, ptr: `/steps/${si}` });
      }
      return { ...rest, ...(pre ? { precondition_source: pre } : {}) };
    });
    for (const c of deriveCleanups(cleanTargets)) steps.push({ object: c.object, method: c.method, args: [c.line], keywords: cleanupKeywords(c), cleanup: true, ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` });
    expects = sub(ir.expects ?? [], '/expects').map((e, ei) => { const q = resolveQuoteLocator(e.locator, ctx, `/expects/${ei}/locator`, problems); addQuote(q); return { ...(e.op ? { op: e.op } : {}), ...(e.basis ? { basis: e.basis, rationale: e.rationale } : {}), text: e.text ?? (q?.text ?? ''), quote: q ?? { reference: '', text: '' }, after: e.after }; });
  }
  if (problems.length) return { ok: false, problems };
  const slotsMap = ir.slot_bindings ?? (ctx.recomposition?.expected_slots ?? []).map((s) => ({ slot: s, assertions: [] }));
  const data: Record<string, unknown> = {
    bucket: ctx.profileBed, blocks, steps, expects, ...(ir.execution_requirements ? { execution_requirements: ir.execution_requirements } : {}), replacements: addrResult.replacements,
    ...(blockContext ? { block_context: blockContext } : {}), ...(criteria ? { criteria } : {}),
    ...(ir.obligations ? { obligations: sub(ir.obligations, '/obligations') } : {}),
    ...(ctx.recomposition ? { recomposition: { receipt: ctx.recomposition.receipt, ...(ctx.recomposition.record_sha256 ? { record_sha256: ctx.recomposition.record_sha256 } : {}), case_id: ctx.recomposition.case_id, slots: slotsMap, rebindings: [] } } : {}),
  };
  return { ok: true, payload: { item: ir.item, handling: 'handled', slots: { plan: [{ text: ir.text ?? '程序由 plan-ir@1 确定性下沉', quotes, data }] } }, review_flags };
}
