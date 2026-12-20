// Deterministic lowering and literal-leak guard for model-authored execution plan IR (plan-ir@1).
import BASE_IR_SCHEMA from './plan-ir.schema.json' with { type: 'json' };

export const PLAN_IR_SCHEMA_VERSION = 'plan-ir@1';
export { BASE_IR_SCHEMA };

export type AddressBindingRole = 'dut_interface' | 'backend_server' | 'client_host' | 'leased_ip' | 'custom';
export type AddressFamily = 'ipv4' | 'ipv6';
export type CleanupMode = 'auto' | 'none' | 'manual';
export interface AddressServiceSelector { proto: 'tcp' | 'udp'; port: number }
export interface AddressBindingSpec { role: AddressBindingRole; family: AddressFamily; device?: string; same_subnet_as?: string; exclude_seats?: string[]; literal?: string; author_case_literal?: string; service?: AddressServiceSelector }
export type QuoteLocator = { reference: string; line_range?: [number, number]; span?: [number, number] } | { atom_id: string; span?: [number, number] };
export interface IrCall { object: string; method: string; args: string[]; keywords: Record<string, string | number> }
export interface ManualCleanupSpec { step_or_block_id: string; call: IrCall; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator; reason: string; rationale: string }
export interface ModelPlanIr {
  schema: 'plan-ir@1'; item: string; handling: string; reason?: string; text?: string;
  address_bindings?: Record<string, AddressBindingSpec>; cleanup_mode?: CleanupMode; manual_cleanup_blocks?: ManualCleanupSpec[]; slot_bindings?: Array<{ slot: string; assertions: string[] }>;
  steps?: Array<{ id?: string; object: string; method: string; args: string[]; keywords: Record<string, string | number>; description?: string; author_step_refs?: string[]; precondition_locator?: QuoteLocator }>;
  expects?: Array<{ id?: string; op?: 'not_found' | 'equals'; after: number; text?: string; locator: QuoteLocator; basis?: 'model_judgment'; rationale?: string }>;
  blocks?: Array<Record<string, unknown>>; block_context?: { preconditions?: Array<Record<string, unknown>>; causal_links?: Array<Record<string, unknown>>; responders?: Array<Record<string, unknown>> };
  criteria?: Array<Record<string, unknown>>; obligations?: Array<Record<string, unknown>>;
}
export interface LoweringPolicy { read_only: string[]; inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives: string[][] }
export interface LoweringRunnerCleanup { objects: string[]; rules: Array<{ prefixes: string[]; clears?: string[] }> }
export interface LoweringIface { family: AddressFamily; address: string; value: bigint; prefix: number; subnet: string }
export interface LoweringDevice { name: string; type: string; ipv4: LoweringIface[]; ipv6: LoweringIface[] }
export interface LoweringBed { name: string; devices: LoweringDevice[]; services: Array<{ host: string; ip: string; proto: string; port: number }> }
export interface LoweringLease { key: string; until: string | null; mine?: boolean }
export interface LoweringProfile { bed: string; seats: Array<{ object: string; device: string; ordinal: number }>; allowed: Array<{ object: string; method: string; parameters: Record<string, string>; unsupplied?: string[] }> }
export interface LoweringContract { enabled: Array<{ object: string; method: string; parameters: Array<{ name: string; kind: string; required: boolean; redacted?: boolean }> }>; block_model?: { operators?: Array<{ op: string }>; relations?: string[]; cell_table_formats?: string[] } }
export interface PlanLoweringContext {
  knowledgeRoot: string; profileBed: string; profile?: LoweringProfile; bed?: LoweringBed; leases?: readonly LoweringLease[]; now?: string; knowledgeTexts: ReadonlyMap<string, string>;
  atoms?: ReadonlyArray<{ atom_id: string; text: string; reference: string }>; recomposition?: { receipt: string; record_sha256?: string; case_id: string; expected_slots?: string[] };
  policy?: LoweringPolicy | null; runnerCleanup?: LoweringRunnerCleanup | null; catalogPaths?: ReadonlySet<string>;
  /** Whether a device line writes configuration, read from the locked catalog's declared access levels; false makes the line owe no cleanup. Absent: every line outside read_only does. */
  configures?: (line: string) => boolean;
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
const COMMAND_TOKEN = /'([^']*)'|"((?:\\.|[^"\\])*)"|(\S+)/g;
const splitTokens = (line: string): string[] => {
  COMMAND_TOKEN.lastIndex = 0;
  return [...line.trim().matchAll(COMMAND_TOKEN)].map((m) => m[1] ?? (m[2] !== undefined ? m[2].replace(/\\(["\\])/g, '$1') : m[3]!));
};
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
  for (const pair of policy.inverse_alternatives) {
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
  const callVariants = profile.allowed.map((allowed) => {
    const entry = contract.enabled.find((e) => e.object === allowed.object && e.method === allowed.method);
    const omitted = new Set(allowed.unsupplied ?? []), kwProps: Record<string, unknown> = {}, requiredKw: string[] = [];
    for (const p of entry?.parameters ?? []) {
      if (omitted.has(p.name) || p.redacted || allowed.parameters[p.name] === 'executor_return' || p.kind === 'positional_only') continue;
      kwProps[p.name] = allowed.parameters[p.name] === 'wait' ? { type: 'integer', minimum: 1 } : { anyOf: [{ type: 'string' }, { type: 'integer', minimum: 0 }] };
      if (p.required && p.kind === 'keyword_only') requiredKw.push(p.name);
    }
    return { type: 'object', additionalProperties: false, required: ['object', 'method', 'args', 'keywords'], properties: { object: { const: allowed.object }, method: { const: allowed.method }, args: { type: 'array', items: { type: 'string' } }, keywords: { type: 'object', additionalProperties: false, properties: kwProps, ...(requiredKw.length ? { required: requiredKw } : {}) } } };
  });
  if (callVariants.length) defs.call = { oneOf: callVariants };
  const ops = contract.block_model?.operators?.map((r) => r.op).filter((v) => typeof v === 'string');
  const rels = contract.block_model?.relations?.length ? contract.block_model.relations : ['same', 'differs'];
  const fmts = contract.block_model?.cell_table_formats?.length ? contract.block_model.cell_table_formats : ['delimited', 'key_value'];
  const props = isRecord(out.properties) ? out.properties : {}, blocks = isRecord(props.blocks) && isRecord(props.blocks.items) && isRecord(props.blocks.items.properties) ? props.blocks.items.properties : null;
  if (blocks) {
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
  if (!isRecord(ir) || ir.schema !== PLAN_IR_SCHEMA_VERSION) { push('invalid_ir', '', '计划 IR 必须带 schema: "plan-ir@1"'); return problems; }
  for (const key of FORBIDDEN_ROOT_KEYS) if (Object.hasOwn(ir, key)) push('forbidden_runtime_metadata', `/${key}`, `模型 IR 禁止手写运行期字段 ${key}`);
  const bedIps = bedAddressSet(options.bed, options.leases, options.now);
  const scan = (node: unknown, ptr: string, checkBed: boolean): void => {
    if (typeof node === 'string') {
      for (const tok of extractIpTokens(node)) {
        if (isRfc3849Literal(tok)) push('forbidden_rfc3849_literal', ptr, `模型 IR 禁止填写 RFC 3849 保留地址 ${tok}；请改用 address_bindings 与 \${addr:<key>}`);
        else if (checkBed && (() => { const p = addressKeyOf(tok); return p && bedIps.has(p.key); })()) push('forbidden_bed_literal', ptr, `模型 IR 禁止硬编码测试环境地址 ${tok}；请改用 address_bindings 与 \${addr:<key>}`);
      }
      return;
    }
    if (Array.isArray(node)) { node.forEach((v, i) => scan(v, `${ptr}/${i}`, checkBed)); return; }
    if (!isRecord(node)) return;
    if (ptr.endsWith('/quote') && typeof node.text === 'string') push('forbidden_quote_literal', ptr, '模型 IR 禁止手写 quote.text；请改写 locator（QuoteLocator）由程序逐字切片');
    for (const [k, v] of Object.entries(node)) {
      if (k === 'author_case_literal') continue;
      if (k === 'scope_root') push('forbidden_runtime_metadata', `${ptr}/scope_root`, '模型 IR 禁止手写 scope_root');
      else if (k === 'cleanup' && ir.cleanup_mode !== 'manual') push('forbidden_manual_cleanup', `${ptr}/cleanup`, 'cleanup_mode 为 auto/none 时禁止在步骤里手写 cleanup 字段');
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
        push('manual_cleanup_not_allowed', `/manual_cleanup_blocks/${idx}`, `${m.step_or_block_id} 已有规则可推导撤销命令或执行器清理，不能使用 manual cleanup`);
      }
    });
  }
  return problems;
}

/** Same numeric prefix test as the bed helpers: the address is on the interface subnet when the prefix bits match. */
function onInterfaceSubnet(iface: LoweringIface, value: bigint): boolean {
  const hostBits = (iface.family === 'ipv4' ? 32n : 128n) - BigInt(iface.prefix);
  return (iface.value >> hostBits) === (value >> hostBits);
}

/** The one interface subnet that contains the address, or null when none or more than one does. */
function soleInterfaceSubnet(ifaces: readonly LoweringIface[], family: AddressFamily, value: bigint): string | null {
  const found = new Set<string>();
  for (const iface of ifaces) if (iface.family === family && onInterfaceSubnet(iface, value)) found.add(iface.subnet);
  return found.size === 1 ? [...found][0]! : null;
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
  if (!isRecord(selector) || Object.keys(selector).some((name) => name !== 'proto' && name !== 'port')) return refuse('service', 'service takes an object with the fields proto and port only');
  if (selector.proto !== 'tcp' && selector.proto !== 'udp') return refuse('service/proto', `service/proto received ${JSON.stringify(selector.proto)}; allowed: tcp or udp`);
  if (!Number.isInteger(selector.port) || (selector.port as number) < 1 || (selector.port as number) > 65535) return refuse('service/port', `service/port received ${JSON.stringify(selector.port)}; allowed: an integer from 1 to 65535`);
  return null;
}

/** The registered interface addresses a service-qualified backend_server binding can take (on the one subnet when reqSubnet is given): one entry per distinct address, in address order. */
function serviceInterfaces(spec: AddressBindingSpec, ctx: PlanLoweringContext, reqSubnet: string | null): Array<{ ip: string; subnet: string; value: bigint }> {
  const svcSpec = spec.service!;
  const excluded = new Set(spec.exclude_seats ?? []);
  const byKey = new Map<string, { ip: string; subnet: string; value: bigint }>();
  for (const svc of ctx.bed?.services ?? []) {
    if (svc.proto !== svcSpec.proto || svc.port !== svcSpec.port) continue;
    if (excluded.has(svc.host) || (spec.device && svc.host !== spec.device)) continue;
    const svcKey = addressKeyOf(svc.ip);
    if (!svcKey || svcKey.family !== spec.family) continue;
    const hostDev = ctx.bed?.devices.find((d) => d.name === svc.host && d.type === 'server');
    if (!hostDev) continue;
    for (const iface of spec.family === 'ipv4' ? hostDev.ipv4 : hostDev.ipv6) {
      const ifaceKey = addressKeyOf(iface.address);
      if (!ifaceKey || ifaceKey.key !== svcKey.key) continue;
      if (reqSubnet && iface.subnet !== reqSubnet) continue;
      if (!byKey.has(ifaceKey.key)) byKey.set(ifaceKey.key, { ip: iface.address, subnet: iface.subnet, value: ifaceKey.value });
    }
  }
  return [...byKey.values()].sort((a, b) => (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

/**
 * Addresses this binding can use, in the existing seat / device / value order.
 * A service keeps the one subnet of an interface on its host. A lease or a custom literal keeps the one inventory subnet that contains it.
 * A subnet that is not that unique interface subnet stays null and is not asserted.
 * Each binding is listed once; the same_subnet_as choice below does not list it again.
 */
function addressCandidates(spec: AddressBindingSpec, ctx: PlanLoweringContext, seatOrdinal: ReadonlyMap<string, number>): AddressCandidate[] {
  if (spec.service !== undefined) return spec.role === 'backend_server' && serviceSelectorProblem('', spec) === null ? serviceInterfaces(spec, ctx, null).map(({ ip, subnet }) => ({ ip, subnet })) : [];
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
  const cands: Array<{ ordinal: number; device: string; value: bigint; ip: string; subnet: string | null }> = [];
  for (const dev of ctx.bed.devices) {
    if ((spec.device && dev.name !== spec.device) || excluded.has(dev.name)) continue;
    const okRole = spec.role === 'dut_interface' ? dev.type === 'load-balancer' : spec.role === 'backend_server' ? dev.type === 'server' : dev.type !== 'load-balancer' && dev.type !== 'console';
    if (!okRole) continue;
    for (const iface of spec.family === 'ipv4' ? dev.ipv4 : dev.ipv6) cands.push({ ordinal: seatOrdinal.get(dev.name) ?? 9999, device: dev.name, value: iface.value, ip: iface.address, subnet: iface.subnet });
  }
  if (spec.role === 'backend_server') {
    for (const svc of ctx.bed.services) {
      if ((spec.device && svc.host !== spec.device) || excluded.has(svc.host)) continue;
      const hostDev = ctx.bed.devices.find((d) => d.name === svc.host);
      if (hostDev && hostDev.type !== 'server') continue;
      const parsed = addressKeyOf(svc.ip);
      if (!parsed || parsed.family !== spec.family) continue;
      const subnet = soleInterfaceSubnet(hostDev ? (spec.family === 'ipv4' ? hostDev.ipv4 : hostDev.ipv6) : [], spec.family, parsed.value);
      if (subnet === null) continue;
      cands.push({ ordinal: 9999, device: svc.host, value: parsed.value, ip: svc.ip, subnet });
    }
  }
  cands.sort((a, b) => a.ordinal - b.ordinal || (a.device < b.device ? -1 : a.device > b.device ? 1 : 0) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
  return cands.map(({ ip, subnet }) => ({ ip, subnet }));
}

/**
 * One pass over same_subnet_as. A component with a single root shares the intersection of its proved subnets.
 * The root's existing candidate order picks that subnet. A cycle has no root and is left to the dependency loop.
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
    let shared: Set<string> | null = null;
    for (const key of members) {
      const mine = new Set<string>();
      for (const cand of candidates.get(key) ?? []) if (cand.subnet !== null) mine.add(cand.subnet);
      if (shared === null) shared = mine;
      else for (const subnet of [...shared]) if (!mine.has(subnet)) shared.delete(subnet);
    }
    const chosen = (candidates.get(root) ?? []).find((cand) => cand.subnet !== null && shared!.has(cand.subnet));
    for (const key of members) choice.set(key, chosen ? (candidates.get(key) ?? []).find((cand) => cand.subnet === chosen.subnet) ?? null : null);
  }
  return choice;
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
  const malformed = serviceSelectorProblem(key, spec);
  if (malformed !== null) return { ok: false, problem: malformed };
  const distinct = serviceInterfaces(spec, ctx, reqSubnet);
  const prefix = spec.device ? `${spec.device} ` : '';
  if (distinct.length === 0) {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `SOURCE_ABSENT：找不到满足 ${prefix}${svcSpec.proto}/${svcSpec.port}（${spec.family}${reqSubnet ? `，同网段 ${reqSubnet}` : ''}）的已登记后端服务接口地址`,
      },
    };
  }
  if (distinct.length >= 2) {
    return {
      ok: false,
      problem: {
        code: 'address_binding_unresolved',
        pointer,
        message: `存在多个满足 ${prefix}${svcSpec.proto}/${svcSpec.port} 的不同服务地址（${distinct.map((d) => d.ip).join('、')}），缺少唯一区分条件`,
      },
    };
  }
  const match = distinct[0]!;
  return { ok: true, pick: { ip: match.ip, subnet: match.subnet } };
}

function resolveAddressBindings(bindings: Record<string, AddressBindingSpec> | undefined, ctx: PlanLoweringContext) {
  const resolved = new Map<string, { ip: string; subnet: string | null }>(), problems: PlanLoweringProblem[] = [];
  if (!bindings) return { resolved, problems };
  // The one target each author address is bound to: an author address cannot be bound to two different targets.
  const targetOfLiteral = new Map<string, string>();
  const seatOrdinal = new Map((ctx.profile?.seats ?? []).map((s) => [s.device, s.ordinal]));
  const candidates = new Map(Object.keys(bindings).map((key) => [key, addressCandidates(bindings[key]!, ctx, seatOrdinal)]));
  const choice = sameSubnetChoices(bindings, candidates);
  const remaining = new Set(Object.keys(bindings).sort());
  while (remaining.size > 0) {
    let progressed = false;
    for (const key of [...remaining]) {
      const spec = bindings[key]!;
      if (spec.same_subnet_as && remaining.has(spec.same_subnet_as)) continue;
      if (spec.same_subnet_as && !resolved.has(spec.same_subnet_as)) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}/same_subnet_as`, message: `同网段引用 ${spec.same_subnet_as} 未声明或成环` });
      else {
        const reqSubnet = spec.same_subnet_as ? resolved.get(spec.same_subnet_as)!.subnet : null;
        let pick: AddressCandidate | null = null;
        if (spec.service !== undefined) {
          const svcRes = pickServiceAddress(key, spec, reqSubnet, ctx);
          if (!svcRes.ok) problems.push(svcRes.problem);
          else pick = svcRes.pick;
        } else {
          const chosen = choice.get(key) ?? null;
          if (chosen && (reqSubnet === null || chosen.subnet === reqSubnet)) pick = chosen;
          else problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${key}`, message: `SOURCE_ABSENT：找不到满足 ${spec.role}/${spec.family}${reqSubnet ? `（同网段 ${reqSubnet}）` : ''} 的可用测试环境地址` });
        }
        if (pick) {
          resolved.set(key, pick);
          if (spec.author_case_literal) {
            const ak = addressKeyOf(spec.author_case_literal), bk = addressKeyOf(pick.ip);
            if (ak && bk && ak.family === bk.family) {
              const existing = targetOfLiteral.get(ak.key);
              if (existing === undefined) targetOfLiteral.set(ak.key, pick.ip);
              else if (addressKeyOf(existing)?.key !== bk.key) {
                problems.push({
                  code: 'address_binding_unresolved',
                  pointer: `/address_bindings/${key}/author_case_literal`,
                  message: `同一作者原地址 ${spec.author_case_literal} 不能同时映射到两个不同目标地址（${existing} 与 ${pick.ip}）`,
                });
              }
            }
          }
        }
      }
      remaining.delete(key); progressed = true;
    }
    if (!progressed) { for (const k of remaining) problems.push({ code: 'address_binding_unresolved', pointer: `/address_bindings/${k}`, message: 'address_bindings 存在同网段依赖环' }); break; }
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

/** Expand every `${addr:key}` the walker already visits. Record a use only for an address position in an executable parameter. */
function substituteAddressTokens<T>(value: T, resolved: ReadonlyMap<string, { ip: string }>, declared: ReadonlySet<string>, pointer: string, problems: PlanLoweringProblem[], uses: AddressUse[]): T {
  if (typeof value === 'string') {
    return value.replace(/\$\{addr:([a-zA-Z0-9_]+)\}/g, (match, k: string, offset: number) => {
      const ip = resolved.get(k)?.ip;
      if (!ip) {
        if (!declared.has(k)) problems.push({ code: 'address_binding_unresolved', pointer, message: `未声明的地址占位符 \${addr:${k}}` });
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

/** An equal address is unchanged. A different key of the same family is a change; a different family is not one this recorder can state. */
function changedLiteral(spec: AddressBindingSpec, ip: string): { from: string; source: string; target: string } | null {
  const from = spec.author_case_literal, source = from ? addressKeyOf(from) : null, target = addressKeyOf(ip);
  if (!from || !source || !target || source.family !== target.family || source.key === target.key) return null;
  return { from, source: source.key, target: target.key };
}

/**
 * Executable uses become positional rebindings and, when the pairs are one-to-one, replacements.
 * An explicit author literal with no such use stays a rebinding and is not a replacement.
 * The slot of that row is the author literal: there is no parameter position, and no check reads the slot text.
 */
function appliedBindings(bindings: Record<string, AddressBindingSpec> | undefined, resolved: ReadonlyMap<string, { ip: string }>, uses: readonly AddressUse[]): { replacements: Array<{ case: string; bed: string }>; rebindings: Array<{ slot: string; from: string; to: string; source_of_value: string }> } {
  const rebindings: Array<{ slot: string; from: string; to: string; source_of_value: string }> = [], pairs: Array<{ case: string; bed: string }> = [], seen = new Set<string>(), used = new Set<string>();
  for (const use of uses) {
    const spec = bindings?.[use.key], change = spec ? changedLiteral(spec, use.ip) : null;
    if (!spec || !change) continue;
    used.add(use.key);
    rebindings.push({ slot: `${use.pointer}#${use.nth}`, from: change.from, to: use.ip, source_of_value: spec.role });
    const pair = `${change.source}\0${change.target}`;
    if (!seen.has(pair)) { seen.add(pair); pairs.push({ case: change.from, bed: use.ip }); }
  }
  const pending = Object.entries(bindings ?? {}).flatMap(([key, spec]) => {
    if (used.has(key)) return [];
    const ip = resolved.get(key)?.ip, change = ip ? changedLiteral(spec, ip) : null;
    return change ? [{ spec, from: change.from, to: ip! }] : [];
  }).sort((a, b) => (a.spec.role < b.spec.role ? -1 : a.spec.role > b.spec.role ? 1 : a.to < b.to ? -1 : a.to > b.to ? 1 : a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  for (const row of pending) rebindings.push({ slot: row.from, from: row.from, to: row.to, source_of_value: row.spec.role });
  const sourceCount = new Map<string, number>(), targetCount = new Map<string, number>();
  for (const row of pairs) {
    const source = addressKeyOf(row.case)!.key, target = addressKeyOf(row.bed)!.key;
    sourceCount.set(source, (sourceCount.get(source) ?? 0) + 1);
    targetCount.set(target, (targetCount.get(target) ?? 0) + 1);
  }
  const replacements = pairs.filter((row) => sourceCount.get(addressKeyOf(row.case)!.key) === 1 && targetCount.get(addressKeyOf(row.bed)!.key) === 1);
  return { replacements, rebindings };
}

function resolveQuoteLocator(locator: QuoteLocator, ctx: PlanLoweringContext, pointer: string, problems: PlanLoweringProblem[]): { reference: string; text: string } | null {
  let reference = '', source = '';
  if ('atom_id' in locator) {
    const atom = ctx.atoms?.find((a) => a.atom_id === locator.atom_id);
    if (!atom) { problems.push({ code: 'quote_source_absent', pointer, message: `SOURCE_ABSENT：找不到 atom_id ${locator.atom_id}` }); return null; }
    reference = atom.reference; source = atom.text;
  } else {
    reference = locator.reference;
    const raw = ctx.knowledgeTexts.get(reference);
    if (raw === undefined) { problems.push({ code: 'quote_source_absent', pointer, message: `SOURCE_ABSENT：冻结知识里找不到引文 ${reference}` }); return null; }
    source = raw;
    if (locator.line_range) {
      const [s, e] = locator.line_range, lines = source.split(/\r?\n/);
      if (s < 1 || e < s || e > lines.length) { problems.push({ code: 'quote_locator_out_of_range', pointer, message: `line_range [${s}, ${e}] 超出共 ${lines.length} 行` }); return null; }
      source = lines.slice(s - 1, e).join('\n');
    }
  }
  if (locator.span) {
    const [s, e] = locator.span;
    if (s < 0 || e <= s || e > source.length) { problems.push({ code: 'quote_locator_out_of_range', pointer, message: `span [${s}, ${e}] 超出共 ${source.length} 字符` }); return null; }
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
  const uses: AddressUse[] = [];
  const addQuote = (q: { reference: string; text: string } | null) => { if (q && !quotes.some((e) => e.reference === q.reference && e.text === q.text)) quotes.push(q); };
  const declaredAddresses = new Set(Object.keys(ir.address_bindings ?? {}));
  const cleanupMode: CleanupMode = ir.cleanup_mode ?? 'auto', sub = <T>(v: T, p: string) => substituteAddressTokens(v, addrResult.resolved, declaredAddresses, p, problems, uses);
  const takeLoc = (obj: Record<string, unknown>, key: string, ptr: string) => { if (!isRecord(obj[key])) return undefined; const q = resolveQuoteLocator(obj[key] as QuoteLocator, ctx, `${ptr}/${key}`, problems); addQuote(q); return q; };
  const isCliCall = (o: string, m: string) => { const a = ctx.profile?.allowed.find((x) => x.object === o && x.method === m); return a ? Object.values(a.parameters).includes('device_cli') : ctx.profile === undefined && !/^(?:sleep|wait|host|shell)$/i.test(m); };
  const deriveCleanups = (entries: ReadonlyArray<{ id: string; object: string; line: string; method: string; refs?: string[]; ptr: string }>) => {
    const out: Array<{ id: string; object: string; method: string; line: string; refs?: string[] }> = [];
    const coveredIds = new Set<string>();
    if (cleanupMode === 'manual') {
      for (const m of ir.manual_cleanup_blocks ?? []) {
        const call = sub(m.call, '/manual_cleanup_blocks');
        const cleanId = m.step_or_block_id.startsWith('cleanup_') ? m.step_or_block_id : `cleanup_${m.step_or_block_id}`;
        coveredIds.add(m.step_or_block_id);
        coveredIds.add(m.step_or_block_id.replace(/^cleanup_/, ''));
        out.push({ id: cleanId, object: call.object, method: call.method, line: call.args[0] ?? '', refs: m.author_step_refs });
        review_flags.push({ block_id: cleanId, code: 'manual_inverse_unverified', status: 'unconfirmed', reason: m.reason });
      }
    }
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i]!;
      if (coveredIds.has(e.id)) continue;
      if (!e.line || !isCliCall(e.object, e.method) || isReadOnlyCommand(e.line, ctx.policy) || ctx.configures?.(e.line) === false) continue;
      const inv = deriveInverseCommand(e.line, ctx.policy, ctx.catalogPaths), covered = isRunnerCovered(ctx.runnerCleanup, e.object, e.line);
      if (cleanupMode === 'none') { if (inv?.isPaired || (!covered && ctx.policy)) problems.push({ code: 'cleanup_mode_invalid', pointer: e.ptr, message: `${e.id}（${e.line}）存在需清理的配置改动，不能设为 cleanup_mode: "none"` }); continue; }
      if (inv && (inv.isPaired || !covered)) out.push({ id: `cleanup_${e.id}`, object: e.object, method: e.method, line: inv.command, refs: e.refs });
      else if (!inv && !covered && ctx.policy) problems.push({ code: 'cleanup_inverse_unknown', pointer: e.ptr, message: `${e.id}（${e.line}）缺声明撤销命令且未被执行器清理覆盖；请在产品规则声明或改用 cleanup_mode: "manual"` });
    }
    return out;
  };
  let steps: Array<Record<string, unknown>> = [], expects: Array<Record<string, unknown>> = [], blocks: Array<Record<string, unknown>> = [], blockContext: Record<string, unknown> | undefined, criteria: Array<Record<string, unknown>> | undefined;
  if (Array.isArray(ir.blocks) && ir.blocks.length > 0) {
    const cleanTargets: Array<{ id: string; object: string; method: string; line: string; refs?: string[]; ptr: string }> = [];
    blocks = sub(ir.blocks, '/blocks').map((b, bi) => {
      const next = { ...b };
      if (Array.isArray(next.assertions)) next.assertions = next.assertions.map((a, ai) => {
        if (!isRecord(a)) return a;
        const { locator, ...rest } = a, q = resolveQuoteLocator(locator as QuoteLocator, ctx, `/blocks/${bi}/assertions/${ai}/locator`, problems); addQuote(q);
        return { ...rest, literal: typeof a.literal === 'string' ? a.literal : (q?.text ?? ''), quote: q ?? { reference: '', text: '' } };
      });
      const q = takeLoc(next, 'locator', `/blocks/${bi}`);
      if (q || isRecord(next.locator)) { delete next.locator; next.quote = q ?? { reference: '', text: '' }; }
      if ((next.kind === 'CONFIG' || (next.kind === 'STEP' && next.output === undefined)) && isRecord(next.call) && Array.isArray(next.call.args) && typeof next.call.args[0] === 'string') {
        cleanTargets.push({ id: String(next.id), object: String(next.call.object), method: String(next.call.method), line: next.call.args[0], refs: Array.isArray(next.author_step_refs) ? next.author_step_refs as string[] : undefined, ptr: `/blocks/${bi}` });
      }
      return next;
    });
    for (const c of deriveCleanups(cleanTargets)) blocks.push({ id: c.id, kind: 'CONFIG', cleanup: true, call: { object: c.object, method: c.method, args: [c.line], keywords: {} }, ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` });
    if (ir.block_context) {
      const rawCtx = sub(ir.block_context, '/block_context'), mapRow = (arr: Array<Record<string, unknown>> | undefined, p: string) => arr?.map((row, i) => { const r = { ...row }, q = takeLoc(r, 'locator', `${p}/${i}`); if (q) { delete r.locator; r.quote = q; } return r; }) ?? [];
      blockContext = { preconditions: mapRow(rawCtx.preconditions, '/block_context/preconditions'), causal_links: mapRow(rawCtx.causal_links, '/block_context/causal_links'), responders: mapRow(rawCtx.responders, '/block_context/responders') };
    }
    if (Array.isArray(ir.criteria)) criteria = sub(ir.criteria, '/criteria').map((c, ci) => { const next = { ...c }, q = takeLoc(next, 'locator', `/criteria/${ci}`); delete next.locator; next.quote = q ?? { reference: '', text: '' }; next.scope_root = ctx.knowledgeRoot; return next; });
  } else {
    const cleanTargets: Array<{ id: string; object: string; method: string; line: string; refs?: string[]; ptr: string }> = [];
    steps = sub(ir.steps ?? [], '/steps').map((s, si) => {
      const { id, precondition_locator, ...rest } = s, pre = precondition_locator ? resolveQuoteLocator(precondition_locator, ctx, `/steps/${si}/precondition_locator`, problems) : undefined;
      if (pre) addQuote(pre);
      if (Array.isArray(s.args) && typeof s.args[0] === 'string' && !Object.values(ctx.profile?.allowed.find((a) => a.object === s.object && a.method === s.method)?.parameters ?? {}).includes('wait')) {
        cleanTargets.push({ id: id ?? `step_${si + 1}`, object: s.object, method: s.method, line: s.args[0], refs: s.author_step_refs, ptr: `/steps/${si}` });
      }
      return { ...rest, ...(pre ? { precondition_source: pre } : {}) };
    });
    for (const c of deriveCleanups(cleanTargets)) steps.push({ object: c.object, method: c.method, args: [c.line], keywords: {}, cleanup: true, ...(c.refs ? { author_step_refs: c.refs } : {}), description: `清理 ${c.id}` });
    expects = sub(ir.expects ?? [], '/expects').map((e, ei) => { const q = resolveQuoteLocator(e.locator, ctx, `/expects/${ei}/locator`, problems); addQuote(q); return { ...(e.op ? { op: e.op } : {}), ...(e.basis ? { basis: e.basis, rationale: e.rationale } : {}), text: e.text ?? (q?.text ?? ''), quote: q ?? { reference: '', text: '' }, after: e.after }; });
  }
  if (problems.length) return { ok: false, problems };
  const slotsMap = ir.slot_bindings ?? (ctx.recomposition?.expected_slots ?? []).map((s) => ({ slot: s, assertions: [] }));
  const obligations = ir.obligations ? sub(ir.obligations, '/obligations') : undefined;
  const applied = appliedBindings(ir.address_bindings, addrResult.resolved, uses);
  const data: Record<string, unknown> = {
    bucket: ctx.profileBed, blocks, steps, expects, replacements: applied.replacements,
    ...(blockContext ? { block_context: blockContext } : {}), ...(criteria ? { criteria } : {}),
    ...(obligations ? { obligations } : {}),
    ...(ctx.recomposition ? { recomposition: { receipt: ctx.recomposition.receipt, ...(ctx.recomposition.record_sha256 ? { record_sha256: ctx.recomposition.record_sha256 } : {}), case_id: ctx.recomposition.case_id, slots: slotsMap, rebindings: applied.rebindings } } : {}),
  };
  return { ok: true, payload: { item: ir.item, handling: 'handled', slots: { plan: [{ text: ir.text ?? '程序由 plan-ir@1 确定性下沉', quotes, data }] } }, review_flags };
}
