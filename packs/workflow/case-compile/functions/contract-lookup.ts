import { scriptGuide, scriptGuideLines } from './script-method.ts';
import FORMAT from '../tables/runtime-contract-format.json' with { type: 'json' };
import NOTES from '../tables/plan-ir-notes.json' with { type: 'json' };
import { BASE_IR_SCHEMA } from './generated/skills/command-tools/plan-lowering/index.ts';
import { planIrOutline } from './schema-outline.ts';
import { parseManifest, type ManifestBed, type ManifestDevice } from './manifest.ts';
import { parseProfile, type AllowedCall, type RuntimeProfile } from './profile.ts';
import { blockChecks } from './block-runtime.ts';
import { isNumberOp } from './number-check.ts';
import { CELL_FORMATS_UNLISTED } from './cell-selection.ts';
import { isRepeatMethod } from './repeat-method.ts';
import { parseRuntimeContract, refusedAccess, runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import { commandLine, type Authority, type Effect, type ValueType } from './typed-contract.ts';
import { planText } from './plan-files.ts';
import { CallFailure, clip, isRecord } from './text.ts';

type Row = { [key: string]: any };

export const CONTRACT_BOUNDS = {
  parameters: 32,
  effects: 8,
  commands: 12,
  literals: 40,
  literalChars: 300,
  addresses: 8,
  sources: 24,
  unopenedRows: 6,
  reasonChars: 400,
  textChars: 600,
  methods: 60,
  near: 12,
  objects: 60,
  fields: 40,
  fieldChars: 900,
  exampleChars: 2400,
  kinds: 40,
} as const;

const RETRY = 'Re-download run.json, sources.json, and sources/ for this run without mixing files across runs';

export interface SourceFile { file: string; reference: string | null }
export interface MethodSource {
  contract: RuntimeContract;
  profile: RuntimeProfile;
  profileDoc: Row;
  beds: readonly ManifestBed[];
  files: { contract: SourceFile; profile: SourceFile; inventory: SourceFile };
}

/** What is wrong with a frozen document, as the model that asks is told it: the Chinese text beside it is for the people of the Hub. */
const firstProblem = ([first]: ReadonlyArray<{ pointer: string; english: string }>): string => (first === undefined ? '' : `${first.pointer || '/'} ${first.english}`);

export function methodSourceOf(documents: { contract: unknown; profile: unknown; inventory: unknown }, files: MethodSource['files']): MethodSource {
  const contract = parseRuntimeContract(documents.contract);
  if (!contract.ok) throw new CallFailure('invalid_parameters', `${files.contract.file} is not a valid frozen contract: ${firstProblem(contract.problems)}`, RETRY);
  const manifest = parseManifest(documents.inventory);
  if (!manifest.ok) throw new CallFailure('invalid_parameters', `${files.inventory.file} is not a valid test-environment inventory: ${firstProblem(manifest.problems)}`, RETRY);
  const profile = parseProfile(documents.profile, contract.contract, manifest.beds);
  if (!profile.ok) throw new CallFailure('invalid_parameters', `${files.profile.file} is not a test-environment profile consistent with the frozen contract and inventory: ${firstProblem(profile.problems)}`, RETRY);
  return { contract: contract.contract, profile: profile.profile, profileDoc: documents.profile as Row, beds: manifest.beds, files };
}

type State = 'usable' | 'unopened' | 'candidate' | 'disabled' | 'internal';
const STATE_TAG: Readonly<Record<State, string>> = {
  usable: 'usable',
  unopened: 'unopened in profile',
  candidate: 'unpromoted candidate',
  disabled: 'disabled',
  internal: 'internal',
};
const stateTag = (state: State): string => STATE_TAG[state];

interface Method { object: string; name: string; index: number; entry: Row; state: State }
interface ObjectRow { name: string; raw: Row; methods: Method[] }
interface Index {
  objects: ObjectRow[];
  byName: Map<string, ObjectRow>;
  byMethod: Map<string, Method[]>;
  allowed: Map<string, { call: AllowedCall; index: number }>;
  unopened: Map<string, { row: Row; index: number }>;
  promotions: Map<string, { row: Row; index: number }>;
}
const indexes = new WeakMap<MethodSource, Index>();
const pair = (object: string, method: string): string => JSON.stringify([object, method]);
const list = (words: readonly string[]): string => words.join(', ');
const into = <K, V>(map: Map<K, V[]>, key: K): V[] => map.get(key) ?? map.set(key, []).get(key)!;

function indexOf(source: MethodSource): Index {
  const known = indexes.get(source);
  if (known !== undefined) return known;
  const doc = sourceDocument(source.contract) ?? {};
  const index: Index = { objects: [], byName: new Map(), byMethod: new Map(), allowed: new Map(), unopened: new Map(), promotions: new Map() };
  for (const raw of (Array.isArray(doc.objects) ? doc.objects : []) as Row[]) {
    if (!isRecord(raw)) continue;
    const name = String(raw.e ?? raw.name);
    const row: ObjectRow = { name, raw, methods: [] };
    index.objects.push(row);
    index.byName.set(name, row);
  }
  for (const [at, rawAllowed] of ((Array.isArray(source.profileDoc.allowed) ? source.profileDoc.allowed : []) as Row[]).entries()) {
    const call = source.profile.allowed.find((candidate) => candidate.object === rawAllowed?.object && candidate.method === rawAllowed?.method);
    if (call !== undefined) index.allowed.set(pair(call.object, call.method), { call, index: at });
  }
  for (const [at, row] of ((Array.isArray(source.profileDoc.unopened) ? source.profileDoc.unopened : []) as Row[]).entries()) if (isRecord(row)) index.unopened.set(pair(String(row.object), String(row.method)), { row, index: at });
  for (const [at, row] of ((Array.isArray(doc.promotions) ? doc.promotions : []) as Row[]).entries()) if (isRecord(row)) index.promotions.set(pair(String(row.object), String(row.method)), { row, index: at });
  for (const [at, entry] of ((Array.isArray(doc.entries) ? doc.entries : []) as Row[]).entries()) {
    if (!isRecord(entry)) continue;
    const object = String(entry.e), name = String(entry.f);
    // A method that no plan calls: the program writes it into the rows of a workbook (repeat-read.ts).
    if (isRepeatMethod(source.contract, { object, method: name })) continue;
    const status = String(entry.status);
    const state: State = status === 'disabled' ? 'disabled' : status === 'internal' ? 'internal' : runtimeMethod(source.contract, object, name) === null ? 'candidate' : index.allowed.has(pair(object, name)) ? 'usable' : 'unopened';
    const method: Method = { object, name, index: at, entry, state };
    index.byName.get(object)?.methods.push(method);
    into(index.byMethod, name).push(method);
  }
  indexes.set(source, index);
  return index;
}

class Cuts {
  readonly list: string[] = [];
  note(text: string): void { this.list.push(text); }
}
function truncationLines(cuts: Cuts): string[] {
  return cuts.list.length === 0 ? [] : [`# Truncated: ${cuts.list.join('; ')}.`];
}

const WORD = /^[^\s'"`.]+$/u;

const sourceAt = (file: SourceFile, pointer: string): string => `${file.file} ${pointer}${file.reference === null ? '' : ` (${file.reference}/json@1/p${pointer})`}`;

function sameStart<T>(items: readonly T[], name: (item: T) => string, typed: string): { starts: T[]; caseOnly: string[] } {
  const starts = items.filter((item) => name(item).startsWith(typed));
  const caseOnly = [...new Set(items.map(name))].filter((word) => word !== typed && word.toLowerCase() === typed.toLowerCase());
  return { starts, caseOnly };
}

function objectsLine(index: Index, cuts: Cuts): string {
  const names = index.objects.map((row) => row.name);
  const shown = names.slice(0, CONTRACT_BOUNDS.objects);
  if (names.length > shown.length) cuts.note(`${names.length} objects, showing ${shown.length}`);
  return `# Contract objects (${names.length}): ${list(shown)}${names.length > shown.length ? ` (first ${shown.length} shown)` : ''}.`;
}

function objectLine(row: ObjectRow): string {
  const status = String(row.raw.status);
  const type = typeof row.raw.python_type === 'string' ? `type ${row.raw.python_type}, ` : '';
  const reason = status !== 'enabled' && typeof row.raw.reason === 'string' && row.raw.reason !== '' ? `: ${clip(row.raw.reason, CONTRACT_BOUNDS.reasonChars)}` : '';
  return `# Object ${row.name}: ${type}contract status ${status}${reason}.`;
}

const addressesOf = (device: ManifestDevice, cuts: Cuts): string => {
  const parts: string[] = [];
  for (const [family, label] of [[device.ipv4, 'IPv4'], [device.ipv6, 'IPv6']] as const) {
    const shown = family.slice(0, CONTRACT_BOUNDS.addresses).map((address) => `${address.address}/${address.prefix}`);
    parts.push(...shown);
    if (family.length > shown.length) cuts.note(`${device.name} ${label} addresses: ${family.length}, showing ${shown.length}`);
  }
  return parts.length === 0 ? 'no registered addresses' : list(parts);
};
const deviceOf = (source: MethodSource, name: string): { device: ManifestDevice; bed: number; at: number } | null => {
  const bed = source.beds.findIndex((candidate) => candidate.name === source.profile.bed);
  if (bed < 0) return null;
  const at = source.beds[bed]!.devices.findIndex((candidate) => candidate.name === name);
  return at < 0 ? null : { device: source.beds[bed]!.devices[at]!, bed, at };
};
const buildOf = (device: ManifestDevice): string => (device.installed === null ? '' : `, installed build ${device.installed.build}`);

interface Seat { line: string; cites: string[] }
function seatOf(source: MethodSource, object: string, method: string | null, cuts: Cuts): Seat[] {
  const out: Seat[] = [];
  const describe = (name: string, extra: string): { text: string; cite: string | null } => {
    const found = deviceOf(source, name);
    if (found === null) return { text: `device ${name}`, cite: null };
    const { device } = found;
    return { text: `device ${name} (${extra}${device.type}${buildOf(device)}); addresses ${addressesOf(device, cuts)}`, cite: `device ${sourceAt(source.files.inventory, `/beds/${found.bed}/devices/${found.at}`)}` };
  };
  const seat = source.profile.seats.findIndex((row) => row.object === object);
  const hostRows = source.profile.hosts.map((row, at) => ({ row, at })).filter(({ row }) => row.object === object && (method === null || row.method === method));
  const bed = source.profile.bed;
  if (seat >= 0 && (method === null || hostRows.length === 0)) {
    const row = source.profile.seats[seat]!;
    const made = describe(row.device, `ordinal ${row.ordinal}, `);
    out.push({ line: `# Seat: object ${object} maps to bed ${bed} ${made.text}.`, cites: [`seat ${sourceAt(source.files.profile, `/seats/${seat}`)}`, ...(made.cite === null ? [] : [made.cite])] });
  }
  for (const { row, at } of hostRows) {
    const made = describe(row.device, row.ordinal === undefined ? '' : `ordinal ${row.ordinal}, `);
    const subject = method === null ? `host method ${object}.${row.method}` : `host method ${object}.${row.method}`;
    out.push({ line: `# Seat: ${subject} maps to bed ${bed} ${made.text}.`, cites: [`host method ${sourceAt(source.files.profile, `/hosts/${at}`)}`, ...(made.cite === null ? [] : [made.cite])] });
  }
  if (out.length === 0) out.push({ line: `# Seat: ${method === null ? `object ${object}` : `${object}.${method}`} is not listed in profile seats or hosts (no bed device mapping).`, cites: [] });
  return out;
}

function typeText(type: ValueType): string {
  const kind = type.address_kind ?? type.declaration.catalog_type;
  const parts: string[] = [];
  if (type.values !== undefined) parts.push(type.values.join('|'));
  if (type.literal !== undefined) parts.push(`literal ${type.literal}`);
  if (type.minimum !== undefined || type.maximum !== undefined) parts.push(`${type.minimum ?? ''}..${type.maximum ?? ''}`);
  if (type.minLength !== undefined || type.maxLength !== undefined) parts.push(`length ${type.minLength ?? ''}..${type.maxLength ?? ''}`);
  if (type.pattern !== undefined) parts.push(`pattern ${type.pattern}`);
  return `${kind}${parts.length ? ` ${parts.join(' ')}` : ''} (contract type ${type.declaration.name})`;
}

function parameterLines(entry: Row, allowed: AllowedCall | undefined, authority: Authority | null | undefined, cuts: Cuts): string[] {
  const parameters = (Array.isArray(entry.signature?.parameters) ? entry.signature.parameters : []) as Row[];
  const shown = parameters.slice(0, CONTRACT_BOUNDS.parameters);
  if (parameters.length > shown.length) cuts.note(`${parameters.length} parameters, showing ${shown.length}`);
  const out = [`# Parameters (${parameters.length}, in signature order; roles from profile, types from typed_authority):`];
  for (const parameter of shown) {
    const name = String(parameter.name);
    const parts = [`${name}: ${parameter.required === true ? 'required' : `optional${parameter.default === null || parameter.default === undefined ? '' : ` (default ${parameter.default})`}`}${parameter.kind === 'positional_or_keyword' ? '' : ` (kind ${parameter.kind})`}`];
    const role = allowed?.parameters[name];
    if (parameter.default === FORMAT.redacted_default) parts.push("masked credential; don't pass in plan");
    else if (allowed?.unsupplied?.includes(name)) parts.push("declared unsupplied in profile; don't pass");
    else if (role !== undefined) parts.push(`role ${role}`);
    const typed = authority?.parameters[name];
    if (typed !== undefined) parts.push(`type ${typeText(typed.type)}`);
    if (typed?.type.declaration.name === 'runner_prompt') parts.push('for a command that asks something on the device: the text of its question, at which the executor goes on. The very next step, on the same object with the same method, holds the answer');
    out.push(`#   ${parts.join('; ')}`);
  }
  return out;
}

function effectLines(source: MethodSource, effect: Effect, cuts: Cuts): string[] {
  const out = [`#   Effect ${effect.id}: no limit on the number of calls in a plan; roles ${list(effect.roles)}.`];
  if (effect.commands !== undefined && (effect.commands.length > 0 || effect.roles.includes('device_cli'))) {
    const lines = effect.commands.map((identity) => commandLine(identity)).filter((line): line is string => line !== null);
    const shown = lines.slice(0, CONTRACT_BOUNDS.commands);
    out.push(`#     Allowed complete commands (commands, ${lines.length}${lines.length > shown.length ? `, first ${shown.length} shown` : ''}):`, ...shown);
    if (lines.length > shown.length) cuts.note(`effect ${effect.id} commands: ${lines.length}, showing ${shown.length}`);
  }
  if (effect.command_scope !== undefined) out.push(`#     Command scope (command_scope): ${list(effect.command_scope)} and descendants`);
  else if (effect.commands === undefined && effect.roles.includes('device_cli')) {
    const destructive = source.contract.destructive;
    out.push(destructive === undefined
      ? '#     No command_scope and no destructive-command declaration: device commands cannot be authorized via command tree.'
      : `#     No command_scope in this contract: beyond the declared destructive commands (exact ${destructive.exact.length}, prefixes ${destructive.prefixes.length}, segments ${destructive.segments.length}) it sets no limit. For managed calls the executor has a list of its own of the commands it sends, which is not in the contract: another command comes back as not_sent and does not reach the device.`);
  }
  if (effect.roles.includes('host_shell')) {
    out.push('#     Host shell (host_shell): accepts a single-line Linux root shell command with balanced quotes and no trailing backslash (pipes, redirections, connectors, subshells, and background syntax allowed; not restricted to literals or program allowlists; no call cap).');
  }
  if (effect.roles.includes('device_readonly_shell')) {
    out.push('#     Device read-only shell (device_readonly_shell): accepts a single-line read-only Linux command with balanced quotes and safe pipes (allowlisted read-only tools only; no write redirection, command substitution, backgrounding, or config/privilege changes; bypasses device CLI tree and has no cleanup obligation).');
  }
  for (const program of effect.allowed_programs ?? []) out.push(`#     Registered program: ${program.program}${program.addressPrefix === undefined ? '' : ` (tokens starting with ${program.addressPrefix} in a static single-line call are checked as addresses)`}`);
  if (effect.allowed_literals.length > 0) {
    const shown = effect.allowed_literals.slice(0, CONTRACT_BOUNDS.literals);
    out.push(`#     Contract reference literal commands (${effect.allowed_literals.length}${effect.allowed_literals.length > shown.length ? `, first ${shown.length} shown` : ''}):`);
    let clipped = 0;
    for (const literal of shown) {
      const text = clip(literal, CONTRACT_BOUNDS.literalChars);
      if (text !== literal) clipped++;
      out.push(text);
    }
    if (clipped > 0) cuts.note(`effect ${effect.id} literal commands: ${clipped} clipped to ${CONTRACT_BOUNDS.literalChars} chars`);
    if (effect.allowed_literals.length > shown.length) {
      out.push(`#     ${effect.allowed_literals.length - shown.length} more omitted: see ${source.files.contract.file} /effects/${effect.id}/allowed_literals from #${shown.length + 1}.`);
      cuts.note(`allowed_literals: ${effect.allowed_literals.length}, showing ${shown.length}`);
    }
  }
  if (effect.command_roles.length > 0) out.push(`#     Command-parameter role bindings: ${effect.command_roles.length} (command_roles for roles ${list([...new Set(effect.command_roles.map((row) => row.role))])})`);
  return out;
}

function blockModelLines(doc: Row, method: Method, firstPositional: string | undefined): string[] {
  const model = isRecord(doc.runtime) && isRecord(doc.runtime.block_model) ? doc.runtime.block_model : null;
  if (model === null) return ['# Cell/output model: contract has no runtime.block_model; plans cannot use blocks.'];
  const out: string[] = [];
  const same = (row: unknown): boolean => isRecord(row) && row.object === method.object && row.method === method.name;
  const output = (Array.isArray(model.output_methods) ? model.output_methods : []).find(same) as Row | undefined;
  if (output === undefined) out.push('# Output: not listed in runtime.block_model.output_methods; cannot be used as an observation block call.');
  else if (output.output === 'raw_text') out.push('# Output: registered as raw_text in runtime.block_model.output_methods; usable as an observation block call.');
  else out.push(`# Output: registered as ${String(output.output)} in runtime.block_model.output_methods.`);
  const cells = (Array.isArray(model.cell_methods) ? model.cell_methods : []).filter(isRecord);
  if (cells.some(same)) out.push('# Cell method: yes (registered in runtime.block_model.cell_methods); use for SELECT_CELL call.');
  else out.push(`# Cell method: no; registered cell methods: ${cells.length === 0 ? 'none' : list(cells.map((row) => `${String(row.object)}.${String(row.method)}`))}.`);
  const effect = method.entry.cell_effect;
  if (isRecord(effect)) {
    const policy = isRecord(effect.value_policy) ? effect.value_policy : {};
    out.push(`# Cell value policy (cell_effect): ${String(policy.schema)}; characters ${String(policy.characters)}; length ${String(policy.min_length)}..${String(policy.max_length)}; budget ${String(effect.budget)}; ${effect.device_calls === false ? 'no device calls (device_calls=false)' : `device_calls=${String(effect.device_calls)}`}.`);
    out.push('# This policy governs only the captured cell value, not the full command line after substitution; capture only the device-generated segment and keep fixed segments in the consuming command.');
  }
  if (firstPositional !== undefined && method.entry.i_semantics !== 'not taken') {
    out.push(model.cell_inputs === true
      ? `# Cell inputs: runtime.block_model.cell_inputs enabled; CONFIG and STEP input_register substitutes the captured cell into {} (or {0}) inside first positional parameter ${firstPositional}.`
      : '# Cell inputs: cell_inputs not enabled; cannot use input_register.');
  }
  return out;
}

function missObjectLines(index: Index, typed: string, cuts: Cuts, next: string): string[] {
  const { starts, caseOnly } = sameStart(index.objects, (row) => row.name, typed);
  const shown = starts.slice(0, CONTRACT_BOUNDS.near);
  if (starts.length > shown.length) cuts.note(`${starts.length} object names, showing ${shown.length}`);
  return [
    `# Object ${typed} not found in contract.`,
    ...(caseOnly.length > 0 ? [`# Object names are case-sensitive: contract has ${list(caseOnly)}, got ${typed}.`] : []),
    `# Objects starting with ${typed}: ${starts.length === 0 ? 'none' : list(shown.map((row) => row.name))}${starts.length > shown.length ? ` (${starts.length} total, first ${shown.length} shown)` : ''}.`,
    objectsLine(index, cuts),
    next,
  ];
}

const NEXT_STEP = (object: string): string => `# Next: run --methods '${object}' to pick an opened method.`;

export function lookupMethod(source: MethodSource, query: string): string {
  const text = query.trim();
  const index = indexOf(source);
  const cuts = new Cuts();
  const usage = "Use --method '<object>.<method>'";
  if (text === '' || /\s/u.test(text) || /['"`]/.test(text) || text.startsWith('.') || text.endsWith('.')) throw new CallFailure('invalid_parameters', `--method expects <object>.<method> without whitespace or quotes (got ${JSON.stringify(query)})`, usage);
  const dot = text.indexOf('.');
  if (dot < 0) {
    const named = index.byMethod.get(text);
    if (named !== undefined) return `${[`# ${text} is not in <object>.<method> form; method ${text} exists on: ${list(named.map((row) => `${row.object} (${stateTag(row.state)})`))}.`, "# Next: run --method '<object>.<method>' to inspect one.", ...truncationLines(cuts)].join('\n')}\n`;
    if (index.byName.has(text)) return `${[`# ${text} is a contract object (expected <object>.<method>); run --methods '${text}' to list its methods.`, ...truncationLines(cuts)].join('\n')}\n`;
    throw new CallFailure('invalid_parameters', `--method expects <object>.<method> (${JSON.stringify(text)} has no dot and matches no contract object or method)`, usage);
  }
  const objectName = text.slice(0, dot), methodName = text.slice(dot + 1);
  const object = index.byName.get(objectName);
  if (object === undefined) return `${[...missObjectLines(index, objectName, cuts, "# Next: run --methods '<object>' to list usable methods on an object."), ...truncationLines(cuts)].join('\n')}\n`;
  const method = object.methods.find((row) => row.name === methodName);
  if (method === undefined) {
    const { starts, caseOnly } = sameStart(object.methods, (row) => row.name, methodName);
    const shown = starts.slice(0, CONTRACT_BOUNDS.near);
    if (starts.length > shown.length) cuts.note(`${starts.length} names, showing ${shown.length}`);
    const lines = [
      `# Object ${objectName} has no method ${methodName}.`,
      ...(caseOnly.length > 0 ? [`# Method names are case-sensitive: contract has ${list(caseOnly)}, got ${methodName}.`] : []),
      `# Methods starting with ${methodName}: ${starts.length === 0 ? 'none' : list(shown.map((row) => `${objectName}.${row.name} (${stateTag(row.state)})`))}${starts.length > shown.length ? ` (${starts.length} total, first ${shown.length} shown)` : ''}.`,
      starts.length === 0 ? `# Next: run --methods '${objectName}' to list usable methods on this object.` : `# Next: run --method '${objectName}.<full method>' to inspect one, or --methods '${objectName}' to list usable methods.`,
      ...truncationLines(cuts),
    ];
    return `${lines.join('\n')}\n`;
  }
  return `${methodLines(source, index, object, method, cuts).join('\n')}\n`;
}

function methodLines(source: MethodSource, index: Index, object: ObjectRow, method: Method, cuts: Cuts): string[] {
  const doc = sourceDocument(source.contract) ?? {};
  const entry = method.entry;
  const key = pair(method.object, method.name);
  const header = Array.isArray(source.profile.workbook.header) ? source.profile.workbook.header : [];
  const column = (at: number, letter: string): string => `Column ${letter}${typeof header[at] === 'string' ? ` (${header[at]})` : ''}`;
  const out: string[] = [`# Method ${method.object}.${method.name} [${stateTag(method.state)}]`, objectLine(object)];
  const status = `# Status authority: ${String(entry.status_authority)}${typeof entry.reason === 'string' && entry.reason !== '' ? `; ${clip(entry.reason, CONTRACT_BOUNDS.reasonChars)}` : ''}`;
  out.push(status);
  const promotion = index.promotions.get(key);
  if (promotion !== undefined && method.state === 'usable') out.push(`# Promoted certification candidate (promotions #${promotion.index + 1}, ${String(promotion.row.status_authority)}): ${clip(String(promotion.row.reason), CONTRACT_BOUNDS.reasonChars)}`);
  const signature = isRecord(entry.signature) ? entry.signature : {};
  const required = (Array.isArray(signature.required) ? signature.required : []) as string[], optional = (Array.isArray(signature.optional) ? signature.optional : []) as string[];

  const cites: string[] = [`contract entry ${sourceAt(source.files.contract, `/entries/${method.index}`)}`];
  const typedSource = isRecord(entry.typed_authority) ? String(entry.typed_authority.source) : null;
  if (method.state !== 'usable') {
    if (method.state === 'unopened') {
      const record = index.unopened.get(key);
      if (record === undefined) out.push('# Not opened in this profile (no reason recorded under profile unopened).');
      else {
        out.push(`# Not opened in this profile (${source.files.profile.file} /unopened/${record.index}):`);
        cites.push(`unopened ${sourceAt(source.files.profile, `/unopened/${record.index}`)}`);
        const rows = (Array.isArray(record.row.parameters) ? record.row.parameters : []).filter(isRecord) as Row[];
        for (const row of rows.slice(0, CONTRACT_BOUNDS.unopenedRows)) out.push(`#   param ${String(row.name)}: ${clip(String(row.missing), CONTRACT_BOUNDS.reasonChars)}; reason: ${clip(String(row.reason), CONTRACT_BOUNDS.reasonChars)}; next: ${clip(String(row.next), CONTRACT_BOUNDS.reasonChars)}`);
        if (rows.length > CONTRACT_BOUNDS.unopenedRows) { out.push(`#   ${rows.length - CONTRACT_BOUNDS.unopenedRows} more parameter rows omitted: see ${source.files.profile.file} /unopened/${record.index}/parameters.`); cuts.note(`unopened parameters: ${rows.length}, showing ${CONTRACT_BOUNDS.unopenedRows}`); }
      }
      if (typedSource === null) out.push('# Contract has no typed_authority for this method.');
    }
    out.push(`# Signature: ${String(signature.text)}; required: ${required.length === 0 ? 'none' : list(required)}, optional: ${optional.length === 0 ? 'none' : list(optional)}.`);
    out.push(`# Dispatch: ${String(entry.dispatch)}; implementation ${String(entry.python_symbol)} (${String(entry.source?.path)} line ${String(entry.source?.line)}).`);
    out.push(NEXT_STEP(method.object), `# Ref: ${cites.join('; ')}.`, ...truncationLines(cuts));
    return out;
  }

  const allowed = index.allowed.get(key)!;
  const runtime = runtimeMethod(source.contract, method.object, method.name);
  const authority = runtime?.authority ?? null;
  out.push(`# Signature: ${String(signature.text)}; required: ${required.length === 0 ? 'none' : list(required)}, optional: ${optional.length === 0 ? 'none' : list(optional)}.`);
  out.push(`# Dispatch: ${String(entry.dispatch)}; implementation ${String(entry.python_symbol)} (${String(entry.source?.path)} line ${String(entry.source?.line)}).`);
  out.push(`# ${column(6, 'G')}: ${clip(String(entry.g_syntax), CONTRACT_BOUNDS.textChars)}`, `# ${column(7, 'H')}: ${clip(String(entry.h_semantics), CONTRACT_BOUNDS.textChars)}`, `# ${column(8, 'I')}: ${clip(String(entry.i_semantics), CONTRACT_BOUNDS.textChars)}`);
  out.push(...parameterLines(entry, allowed.call, authority, cuts));
  const used = new Set<string>(), usedTypes = new Set<string>();
  if (authority === null) out.push('# Contract has no typed_authority for this method.');
  else {
    out.push('# Typed authority (contract typed_authority):');
    const effects = authority.effects.slice(0, CONTRACT_BOUNDS.effects);
    if (authority.effects.length > effects.length) cuts.note(`effects: ${authority.effects.length}, showing ${effects.length}`);
    for (const effect of effects) { out.push(...effectLines(source, effect, cuts)); for (const role of effect.roles) used.add(role); }
    for (const parameter of Object.values(authority.parameters)) { used.add(parameter.role); usedTypes.add(parameter.type.declaration.name); }
  }
  if (authority?.effects.some((effect) => effect.roles.includes('script_name'))) out.push(...scriptGuideLines(scriptGuide(source.contract, source.profile)).map((line) => `# ${line}`));
  out.push(...blockModelLines(doc, method, ((Array.isArray(signature.parameters) ? signature.parameters : []) as Row[]).find((row) => row.kind === 'positional_only' || row.kind === 'positional_or_keyword')?.name));
  const refused = refusedAccess(source.contract, method.object, method.name);
  if (refused.length > 0) out.push(`# Refused command access levels (refused_access, source ${source.contract.refusedAccess!.source}): ${list(refused)}; commands at these levels cannot be sent via this method.`);
  const seats = seatOf(source, method.object, method.name, cuts);
  for (const seat of seats) out.push(seat.line);
  cites.push(`allowed ${sourceAt(source.files.profile, `/allowed/${allowed.index}`)}`);
  for (const seat of seats) cites.push(...seat.cites);
  out.push(`# Ref: ${cites.join('; ')}.`);
  if (authority !== null) {
    const rows: string[] = [];
    if (typedSource !== null) rows.push(`#   typed_authority source: ${typedSource}`);
    for (const effect of authority.effects) rows.push(`#   effect ${effect.id} source: ${effect.source}`);
    for (const role of used) { const declared = authority.roles[role]; if (declared !== undefined) rows.push(`#   role ${role} source: ${declared.source}${declared.bed_member === true ? '; bed_member=true' : ''}`); }
    for (const parameter of Object.values(authority.parameters)) if (usedTypes.delete(parameter.type.declaration.name)) rows.push(`#   type ${parameter.type.declaration.name} declaration: ${parameter.type.declaration.declaration}`);
    const kept = rows.slice(0, CONTRACT_BOUNDS.sources);
    if (rows.length > kept.length) cuts.note(`sources: ${rows.length}, showing ${kept.length}`);
    out.push('# Contract-recorded authority sources (copy verbatim):', ...kept);
  }
  out.push(...truncationLines(cuts));
  return out;
}

const commonPrefix = (words: readonly string[]): string => {
  let prefix = words[0] ?? '';
  for (const word of words) while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
};

export function lookupMethods(source: MethodSource, name: string): string {
  const text = name.trim();
  if (text === '' || !WORD.test(text)) throw new CallFailure('invalid_parameters', `--methods expects a contract object name without dot, whitespace, or quotes (got ${JSON.stringify(name)})`, "Use --methods '<object>'");
  const index = indexOf(source);
  const cuts = new Cuts();
  const object = index.byName.get(text);
  if (object === undefined) return `${[...missObjectLines(index, text, cuts, "# Next: run --methods '<object>' to list usable methods on an object."), ...truncationLines(cuts)].join('\n')}\n`;
  const out: string[] = [objectLine(object), ...seatOf(source, object.name, null, cuts).map((seat) => seat.line)];
  const count = (state: (method: Method) => boolean) => object.methods.filter(state).length;
  const enabled = object.methods.filter((method) => method.state === 'usable' || method.state === 'unopened' || method.state === 'candidate');
  const disabled = count((method) => method.state === 'disabled');
  const internal = count((method) => method.state === 'internal');
  out.push(`# Methods on ${object.name}: ${object.methods.length} total (${enabled.length} enabled, ${disabled} disabled, ${internal} internal).`);
  const groups: Array<{ state: State; title: (n: number, shownCount: number) => string; what: string }> = [
    { state: 'usable', what: 'usable methods', title: (n, k) => `# Usable (${n > k ? `${n} total, first ${k} shown` : `${n}`}):` },
    { state: 'unopened', what: 'unopened methods', title: (n, k) => `# Unopened in profile (${n > k ? `${n} total, first ${k} shown` : `${n}`}; rejected by Hub):` },
    { state: 'candidate', what: 'certification candidates', title: (n, k) => `# Unpromoted candidates (${n > k ? `${n} total, first ${k} shown` : `${n}`}; rejected by Hub):` },
  ];
  for (const group of groups) {
    const rows = object.methods.filter((method) => method.state === group.state);
    if (rows.length === 0) continue;
    const shown = rows.slice(0, CONTRACT_BOUNDS.methods);
    out.push(group.title(rows.length, shown.length));
    for (const method of shown) {
      const signature = clip(String(method.entry.signature?.text), 300);
      const reason = group.state === 'unopened' ? (() => { const record = index.unopened.get(pair(method.object, method.name)); const first = record === undefined ? undefined : (Array.isArray(record.row.parameters) ? record.row.parameters : []).find(isRecord) as Row | undefined; return `  —  ${first === undefined ? 'no reason recorded in profile' : clip(String(first.reason), 200)}`; })() : '';
      out.push(`${method.object}.${method.name} ${signature}  [${String(method.entry.dispatch)}]${reason}`);
    }
    if (rows.length > shown.length) {
      const hidden = rows.slice(shown.length).map((method) => method.name);
      const prefix = commonPrefix(hidden) || hidden[0]![0]!;
      out.push(`# ${rows.length - shown.length} more omitted: search by prefix with --method '${object.name}.${prefix}'.`);
      cuts.note(`${group.what}: ${rows.length}, showing ${shown.length}`);
    }
  }
  if (enabled.length === 0) out.push('# No enabled methods: this object has no usable methods in this profile.');
  out.push(`# ${disabled} disabled and ${internal} internal method(s) omitted; run --method '${object.name}.<method>' to inspect one.`, objectsLine(index, cuts), ...truncationLines(cuts));
  return `${out.join('\n')}\n`;
}

/** A sample plan of the pack that has a block of the kind. */
export interface BlockExample { file: string; data: Row }
export interface BlockSource {
  schema: unknown;
  schemaSha256: string | null;
  table: Row;
  example: (kind: string) => BlockExample | null;
  /** What the executor of this run declares of blocks, and whether the profile of this run turned them on. */
  runtime?: { block_model: Row | null; enabled: boolean; found_times: boolean; allowed: readonly unknown[] } | null;
}

const CLOSED_FIELDS: Readonly<Record<string, string>> = {
  'CAPTURE_COMPARE:relation': 'relations',
  'EXPECT_FROM:op': 'assertion_ops',
  'OBSERVE_ASSERT:assertions.op': 'assertion_ops',
  'block_context:preconditions.state': 'precondition_states',
  'block_context:responders.kind': 'responder_kinds',
  'criteria:kind': 'criterion_kinds',
  'obligations:status': 'obligation_states',
};

const scalar = (node: Row): boolean => ['string', 'integer', 'number', 'boolean'].includes(String(node.type)) && node.enum === undefined;
function bounds(node: Row): string | null {
  const low = node.minItems, high = node.maxItems;
  if (low !== undefined && high !== undefined) return `${low}..${high} items`;
  if (low !== undefined) return `min ${low} items`;
  return high !== undefined ? `max ${high} items` : null;
}
function constraints(node: Row): string[] {
  const out: string[] = [];
  if (Array.isArray(node.enum)) out.push(`values ${list(node.enum.map(String))}`);
  if (node.type === 'string') {
    if (typeof node.maxLength === 'number') out.push(`max ${node.maxLength} chars`);
    if (typeof node.minLength === 'number' && node.minLength > 1) out.push(`min ${node.minLength} chars`);
    if (typeof node.pattern === 'string') out.push(`pattern ${node.pattern}`);
  }
  return out;
}
const scalarWord = (node: Row): string => (node.type === 'string' ? 'string' : node.type === 'boolean' ? 'boolean' : 'integer');
function integerText(node: Row): string {
  const low = node.minimum, high = node.maximum;
  if (low !== undefined && high !== undefined) return ` ${low}..${high}`;
  if (low !== undefined) return ` >=${low}`;
  return high !== undefined ? ` <=${high}` : '';
}

function summarize(node: unknown, level = 0): string {
  if (!isRecord(node)) return 'any';
  if (node.const !== undefined) return `const ${JSON.stringify(node.const)}`;
  const arms = Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : null;
  if (arms !== null) return arms.every((arm) => isRecord(arm) && scalar(arm)) ? arms.map((arm) => summarize(arm, level)).join(' | ') : `one of: ${arms.map((arm, at) => `(${at + 1}) ${summarize(arm, level)}`).join('; ')}`;
  if (node.type === 'string') { const more = constraints(node); return `string${more.length ? `, ${more.join(', ')}` : ''}`; }
  if (node.type === 'integer' || node.type === 'number') return `integer${integerText(node)}`;
  if (node.type === 'boolean') return 'boolean';
  if (node.type === 'array') {
    const items = isRecord(node.items) ? node.items : {};
    const range = bounds(node);
    if (scalar(items)) { const item = constraints(items).filter((text) => !text.startsWith('values')); const parts = [...(range === null ? [] : [range]), ...(item.length ? [`each ${item.join(', ')}`] : [])]; return `${scalarWord(items)} array${parts.length ? ` (${parts.join(', ')})` : ''}`; }
    return `array${range === null ? '' : ` (${range})`} of ${summarize(items, level)}`;
  }
  if (node.type === 'object') {
    const properties = isRecord(node.properties) ? node.properties : {};
    const names = Object.keys(properties);
    if (names.length === 0) return isRecord(node.additionalProperties) ? `object with values of ${summarize(node.additionalProperties, level)}` : node.additionalProperties === true ? 'object (unconstrained)' : 'object';
    if (level >= 2) return `object (${list(names)})`;
    const required = (Array.isArray(node.required) ? node.required : []).filter((name: unknown): name is string => typeof name === 'string' && names.includes(name));
    const optional = names.filter((name) => !required.includes(name));
    const part = (name: string): string => `${name} (${summarize(properties[name], level + 1)})`;
    return `object: ${[required.length ? `required ${list(required.map(part))}` : '', optional.length ? `optional ${list(optional.map(part))}` : ''].filter(Boolean).join('; ')}`;
  }
  return 'any';
}

function nestedDescriptions(node: unknown, path: string, out: Array<[string, string]> = []): Array<[string, string]> {
  if (!isRecord(node)) return out;
  if (node.type === 'array' && isRecord(node.items)) return nestedDescriptions(node.items, `${path}[]`, out);
  for (const arm of Array.isArray(node.anyOf) ? node.anyOf : []) nestedDescriptions(arm, path, out);
  if (isRecord(node.properties)) for (const [name, child] of Object.entries(node.properties)) {
    const here = `${path}.${name}`;
    if (isRecord(child) && typeof child.description === 'string') out.push([here, child.description]);
    nestedDescriptions(child, here, out);
  }
  return out;
}
function fieldPaths(node: unknown, prefix = '', out = new Set<string>()): Set<string> {
  if (!isRecord(node)) return out;
  if (isRecord(node.properties)) for (const [name, child] of Object.entries(node.properties)) { const path = prefix === '' ? name : `${prefix}.${name}`; out.add(path); fieldPaths(child, path, out); }
  if (isRecord(node.items)) fieldPaths(node.items, prefix, out);
  for (const arm of Array.isArray(node.anyOf) ? node.anyOf : []) fieldPaths(arm, prefix, out);
  return out;
}

const KIND = /^[A-Za-z_][A-Za-z0-9_]*$/;

function planOf(schema: unknown): { arms: Map<string, Row>; members: Map<string, Row>; required: string[] } {
  const at = (node: unknown, ...path: string[]): unknown => path.reduce<unknown>((current, key) => (isRecord(current) ? current[key] : undefined), node);
  const data = at(schema, 'properties', 'plan', 'items', 'properties', 'data');
  const arms = at(data, 'properties', 'blocks', 'items', 'anyOf');
  if (!Array.isArray(arms) || !isRecord(at(data, 'properties'))) throw new CallFailure('invalid_parameters', 'Frozen slots.schema in run.json has no plan block-kind definitions (properties.plan.items.properties.data.properties.blocks.items.anyOf)', 'Re-download run.json for a case-compile plan-authoring run');
  const kinds = new Map<string, Row>();
  for (const arm of arms) { const kind = isRecord(arm) ? at(arm, 'properties', 'kind', 'const') : undefined; if (typeof kind === 'string' && isRecord(arm)) kinds.set(kind, arm); }
  const members = new Map<string, Row>();
  for (const [name, node] of Object.entries(at(data, 'properties') as Row)) if (name !== 'blocks' && isRecord(node)) members.set(name, node);
  const required = at(data, 'required');
  return { arms: kinds, members, required: Array.isArray(required) ? required.filter((name): name is string => typeof name === 'string') : [] };
}

/** What the matching mode that a contract declares for an op says of the comparison: the pattern the program writes for it (blocks.ts escapedLiteral), or the text as it is. */
const MATCHING: Readonly<Record<string, string>> = {
  escaped_literal: 'the words are looked for as they stand, and a run of blanks matches any run of blanks',
  literal: 'the text is looked for character for character',
  exact_text: 'the whole output equals the text',
};

/** What the executor of this run can carry out of the closed values: the table of the pack lists what a plan may name, not what runs. */
function executorLines(source: BlockSource, scope: string, properties: Row): string[] {
  const runtime = source.runtime;
  if (!runtime) return [];
  const model = runtime.block_model, out: string[] = [];
  if (!runtime.enabled || model === null) return ['# Executor of this run: declares no blocks, so a plan with blocks is not run; write steps and expects.'];
  const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) as Row[] : []);
  const checks = blockChecks(model, runtime.found_times, runtime.allowed);
  const said = (what: string, runs: string[], all: string[], named = runs): string => {
    const not = all.filter((one) => !runs.includes(one));
    return runs.length ? `# Executor of this run: ${what} runs for ${list(named)}${not.length ? `; not available: ${list(not)}. A plan that uses one of those is refused` : ''}.` : `# Executor of this run: ${scope} is not available. A plan that uses it is refused.`;
  };
  if ('assertions' in properties || scope === 'EXPECT_FROM') {
    // The frozen schema of a run that an earlier version of the pack opened has no place for the range of a number.
    const ranged = fieldPaths({ properties }).has('assertions.min'), runs = scope === 'EXPECT_FROM' ? checks.kept : checks.literal.filter((row) => ranged || !isNumberOp(row.op));
    out.push(said(`op with a ${scope === 'EXPECT_FROM' ? 'captured value' : 'literal'}`, runs.map((row) => row.op), rows(source.table.assertion_ops).map((row) => String(row.op)), runs.map((row) => (isNumberOp(row.op) ? row.op : `${row.op} (${MATCHING[row.matching]})`))));
  }
  if (scope === 'CAPTURE_COMPARE') out.push(said('relation', checks.relations, source.table.relations));
  if (scope === 'SELECT_CELL') {
    const table = properties.table as { properties?: { format?: { enum?: string[] } } } | undefined, cut = Array.isArray(model.cell_table_formats) ? model.cell_table_formats : CELL_FORMATS_UNLISTED;
    const not = (table?.properties?.format?.enum ?? []).filter((one) => !cut.includes(one));
    out.push(`# Executor of this run: cell selection ${rows(model.cell_methods).length ? `runs with ${list(rows(model.cell_methods).map((row) => `${String(row.object)}.${String(row.method)}`))}` : 'is not available'}${not.length ? `; format ${list(not)} is not available` : ''}; a single cell as the input of a later command ${model.cell_inputs === true ? 'runs' : 'is not available'}.`);
  }
  if (scope === 'CAPTURE' && model.capture_registers !== true) out.push('# Executor of this run: captured values are not available.');
  if (scope === 'RESTORE_FROM' && !(model.restore_registers === true && rows(model.restore_methods).length)) out.push('# Executor of this run: restoring a captured value is not available.');
  return out;
}

const NOTED = NOTES.notes as Record<string, string>;
/** What the program writes into a block, or takes from another field of the draft. */
const FILLED_IN: ReadonlySet<string> = new Set(['id', 'output', 'expectation', 'criterion', 'quote']);
/** A kind of block as a writer gives it. The frozen schema has the lowered one: with quote in place of locator, with the undo that the program writes, and with the copies it makes. */
function draftArm(arm: Row): Row {
  const out = structuredClone(arm) as Row, props = out.properties as Row, noted = (name: string, node: Row): Row => { const { description: _was, ...rest } = node, said = NOTED[name]; return said === undefined ? node : { ...rest, description: `${said}.` }; };
  const gone = new Set(['cleanup', 'quote', 'expectation']);
  const named = Object.entries(props).flatMap(([name, node]): Array<[string, Row]> => {
    if (name === 'quote') return [['locator', noted('blocks[].locator', { type: 'object' })]];
    if (gone.has(name)) return [];
    if (name !== 'assertions') return [[name, noted(`blocks[].${name}`, node)]];
    const items = node.items as Row, checks = Object.fromEntries([...Object.entries(items.properties as Row).filter(([field]) => !FILLED_IN.has(field)), ['rationale', { type: 'string' }], ['locator', { type: 'object' }]].map(([field, one]) => [field, noted(`blocks[].assertions[].${String(field)}`, one as Row)]));
    return [[name, { ...node, items: { ...items, required: ['literal'], properties: checks } }]];
  });
  out.properties = Object.fromEntries(named);
  out.required = (Array.isArray(out.required) ? out.required as string[] : []).filter((name) => !gone.has(name));
  return out;
}
/** An example of the pack, which is a lowered block, as a draft has it. */
function draftBlock(block: unknown): unknown {
  if (!isRecord(block)) return block;
  const { cleanup: _undo, quote, expectation: _served, criterion: _copy, ...own } = block, locator = { atom_id: 'a2' };
  return { ...own, ...(quote === undefined ? {} : { locator }), ...(Array.isArray(block.assertions) ? { assertions: block.assertions.map((one) => (isRecord(one) ? { ...Object.fromEntries(Object.entries(one).filter(([field]) => !FILLED_IN.has(field))), rationale: '<one Chinese sentence>', locator } : one)) } : {}) };
}

/**
 * The sample plan around a block, which is a lowered one, as the draft that a writer hands in: without the undo that the program writes and the copies it makes. The case it is made up for has one action, a1, which the block
 * does that a link names as the cause, or else the first one, and one expected result, a2: a draft in which no block names an action is sent back, and so is a check against a kept text without its criterion, the only one that
 * the program does not write.
 */
function draftAround(data: Row): Row {
  const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRecord) : []), context = isRecord(data.block_context) ? data.block_context : {}, links = rows(context.causal_links).map(({ quote: _words, ...link }) => ({ ...link, locator: { reference: '<tree: reference of the manual>' } }));
  const given = rows(data.blocks).filter((block) => block.cleanup !== true), does = rows(context.causal_links)[0]?.from ?? given[0]?.id, kept = given.find((block) => block.kind === 'EXPECT_FROM' || block.kind === 'CAPTURE_COMPARE');
  const blocks = given.map((block) => ({ ...(draftBlock(block) as Row), ...(block === kept ? { criterion: 'c1' } : {}), ...(block.id === does ? { author_step_refs: ['a1'] } : {}) }));
  const criterion = kept && { id: 'c1', expectation: '<reference of the expected result>', locator: { atom_id: 'a2' }, kind: 'capture_relation', operator: 'abs_found', ...(kept.relation === undefined ? {} : { relation: kept.relation }), rationale: '<one Chinese sentence>' };
  return { schema: 'plan-ir@1', item: '<id of the case>', handling: 'handled', text: '<one Chinese sentence>', blocks, ...(criterion ? { criteria: [criterion] } : {}), block_context: { ...context, causal_links: links } };
}

/** Of the field list of a draft (tools/plan-ir.md), the part on one field: at its top, or wherever a field of that name stands inside another one. */
export function lookupField(query: string): string {
  const typed = query.trim(), [head, ...sections] = planIrOutline(BASE_IR_SCHEMA, NOTES).split('\n## ');
  const fields = new Map<string, string[]>(), inside: Array<{ name: string; path: string; lines: string[] }> = [], open: Array<{ depth: number; path: string; lines: string[] }> = [];
  for (const line of head!.split('\n')) {
    const [, indent = '', name] = /^( *)(\w+)\*?: /.exec(line) ?? [], depth = name === undefined ? line.search(/\S/) : indent.length;
    if (depth < 0) continue;
    while (open.length && open.at(-1)!.depth >= depth) open.pop();
    for (const one of open) one.lines.push(line);
    if (name === undefined) continue;
    const path = [...open.slice(-1).map((one) => one.path), name].join('.'), lines = [line];
    open.push({ depth, path, lines });
    if (depth === 0) fields.set(name, lines); else inside.push({ name, path, lines });
  }
  for (const section of sections) fields.set(Object.entries(NOTES.titles).find(([, title]) => section.startsWith(`${title}\n`))?.[0] === 'hostFile' ? 'file' : 'locator', [`## ${section.trimEnd()}`]);
  const withSections = (text: string): string => [text, ...sections.filter((section) => Object.values(NOTES.titles).some((title) => section.startsWith(`${title}\n`) && text.includes(`${title} (see section below)`))).map((section) => `## ${section.trimEnd()}`)].join('\n');
  const found = fields.get(typed);
  if (found !== undefined) return `# Field ${typed} of a draft (plan-ir@1); * = required.\n${withSections(found.join('\n'))}\n`;
  // "assertions" and "responders" were asked for by their own names, and the answer that a draft has no such field at its top sent the asker on without saying where they stand.
  // What the program writes itself is no place for a writer to look at.
  const last = typed.split(/[.[\]]+/).filter(Boolean).at(-1), left = (path: string): boolean => NOTED[path.split('.')[0]!]?.startsWith('Leave it out') === true;
  const deeper = inside.filter(({ name, path }) => name === last && !left(path) && (typed === last || path.endsWith(typed.replaceAll('[]', ''))));
  if (deeper.length) return `# Field ${last} of a draft (plan-ir@1) stands in ${list([...new Set(deeper.map(({ path }) => path.slice(0, -last!.length - 1)))])}; * = required.\n${withSections(deeper.map(({ lines }) => lines.join('\n')).join('\n'))}\n`;
  return `# A draft (plan-ir@1) has no field ${JSON.stringify(typed)}. At its top it has: ${list([...fields.keys()])}.\n`;
}

export function lookupBlock(source: BlockSource, query: string): string {
  const typed = query.trim();
  if (!KIND.test(typed)) throw new CallFailure('invalid_parameters', `--block expects a block kind or plan member name (letters, digits, underscores; got ${JSON.stringify(query)})`, "Use --block '<block kind>', e.g. --block 'CAPTURE_COMPARE' or --block 'block_context'");
  const { arms, members, required: planRequired } = planOf(source.schema);
  const rows = (Array.isArray(source.table.kinds) ? source.table.kinds : []).filter(isRecord) as Row[];
  const declared = (kind: string): Row | undefined => rows.find((row) => row.kind === kind);
  const cuts = new Cuts();
  const frozen = 'frozen plan schema';
  const where = `${frozen} (run.json slots.schema${source.schemaSha256 === null ? '' : `, sha256 ${source.schemaSha256.slice(0, 12)}`})`;
  const kind = arms.get(typed);
  const member = kind === undefined ? members.get(typed) : undefined;
  if (kind === undefined && member === undefined) {
    const kinds = [...arms.keys()], names = [...members.keys()];
    const found = sameStart(kinds, (name) => name, typed), foundMembers = sameStart(names, (name) => name, typed);
    const caseOnly = [...found.caseOnly, ...foundMembers.caseOnly];
    const told = (what: string, starts: readonly string[]): string => {
      const shown = starts.slice(0, CONTRACT_BOUNDS.near);
      if (starts.length > shown.length) cuts.note(`${what}: ${starts.length}, showing ${shown.length}`);
      return `# ${what} starting with ${typed}: ${starts.length === 0 ? 'none' : list(shown)}${starts.length > shown.length ? ` (${starts.length} total, first ${shown.length} shown)` : ''}.`;
    };
    const all = kinds.slice(0, CONTRACT_BOUNDS.kinds);
    if (kinds.length > all.length) cuts.note(`block kinds: ${kinds.length}, showing ${all.length}`);
    const lines = [
      `# ${typed} not found in ${frozen}.`,
      ...(caseOnly.length > 0 ? [`# Names are case-sensitive: schema has ${list(caseOnly)}, got ${typed}.`] : []),
      told('Block kinds', found.starts),
      told('Plan members', foundMembers.starts),
      `# All block kinds (${kinds.length}): ${list(all.map((name) => (declared(name)?.enabled === false ? `${name} (disabled)` : name)))}.`,
      `# All plan members (${names.length}): ${list(names)}.`,
      "# Next: run --block '<block kind or plan member>' to inspect its required and optional fields.",
      ...truncationLines(cuts),
    ];
    return `${lines.join('\n')}\n`;
  }

  const out: string[] = [];
  let node: Row, scope: string;
  if (kind !== undefined) {
    const row = declared(typed), does = (NOTES.kinds as Record<string, string>)[typed];
    out.push(`# Block kind ${typed}: present in ${where}; tables/blocks-format.json marks it ${row === undefined ? 'undeclared (status unknown)' : row.enabled === false ? 'disabled' : 'enabled'}.`);
    if (does !== undefined) out.push(`# ${does}`);
    if (row?.enabled === false) out.push(`# Disabled reason: ${String(row.english)}.`, '# Using this kind yields unknown (not refusal) with named missing facts; use an enabled block kind to realize this expectation.');
    out.push('# Its fields in a draft (plan-ir@1):');
    node = draftArm(kind);
    scope = typed;
  } else {
    node = member!;
    scope = typed;
    out.push(`# Plan member ${typed}: present in ${where}; ${planRequired.includes(typed) ? 'required' : 'optional'} member of plan data.`);
    const items = isRecord(node.items) ? node.items : null;
    const range = bounds(node);
    out.push(`# Shape: ${node.type === 'array' ? `array${range === null ? '' : ` (${range})`} of ${items !== null && items.type === 'object' ? 'objects' : summarize(items)}` : node.type === 'object' ? 'object' : summarize(node)}`);
    if (typeof node.description === 'string') out.push(`# Description: ${clip(node.description, CONTRACT_BOUNDS.fieldChars)}`);
    node = node.type === 'array' && isRecord(node.items) ? node.items : node;
    if (!isRecord(node.properties)) out.push(`# Item schema has no named properties: ${summarize(node)}`);
  }
  const properties = isRecord(node.properties) ? node.properties : {};
  const required = (Array.isArray(node.required) ? node.required : []).filter((name: unknown): name is string => typeof name === 'string' && name in properties);
  const optional = Object.keys(properties).filter((name) => !required.includes(name));
  let room = CONTRACT_BOUNDS.fields, clippedCount = 0;
  const clipped = (text: string): string => { const made = clip(text, CONTRACT_BOUNDS.fieldChars); if (made !== text) clippedCount++; return made; };
  const field = (name: string): string[] => {
    const child = properties[name] as Row;
    const lines = [`#   ${name}: ${summarize(child)}${typeof child.description === 'string' ? `. ${clipped(child.description)}` : ''}`];
    for (const [path, text] of nestedDescriptions(child, name)) lines.push(`#     ${path}: ${clipped(text)}`);
    return lines;
  };
  for (const [title, group] of [['Required fields', required], ['Optional fields', optional]] as const) {
    if (group.length === 0) continue;
    out.push(`# ${title} (${group.length}):`);
    for (const name of group) { if (room-- > 0) out.push(...field(name)); }
  }
  if (required.length + optional.length > CONTRACT_BOUNDS.fields) cuts.note(`fields: ${required.length + optional.length}, showing ${CONTRACT_BOUNDS.fields}`);
  if (clippedCount > 0) cuts.note(`${clippedCount} field description(s) clipped to ${CONTRACT_BOUNDS.fieldChars} chars`);
  if (node.additionalProperties === false && Object.keys(properties).length > 0) out.push('# Extra fields disallowed (additionalProperties: false).');
  const closed: string[] = [];
  for (const path of fieldPaths(node)) {
    const table = CLOSED_FIELDS[`${scope}:${path}`];
    const values = table === undefined ? undefined : source.table[table];
    if (Array.isArray(values) && values.length > 0) closed.push(`${path}: ${list(values.map((value) => (isRecord(value) ? String(value.op) : String(value))))}`);
  }
  if (kind === undefined && [...fieldPaths(node)].some((path) => /(?:^|\.)(?:quote|cleanup)$/.test(path))) out.push('# These are the fields after check-plan.ts has lowered a draft. A plan-ir@1 draft has locator in place of quote, ${addr:<key>} in place of an address, and no cleanup field: the program writes the undo of device commands.');
  if (closed.length > 0) out.push(`# Closed values from tables/blocks-format.json: ${closed.join('; ')}.`);
  out.push(...executorLines(source, `${scope}`, properties));
  if (kind !== undefined) {
    const example = source.example(typed);
    if (example === null) out.push('# No synthetic example for this block kind in the pack.');
    else {
      const text = planText(draftAround(example.data)).trimEnd();
      out.push('# A whole draft with it, for the form alone; its objects, commands and references are made up:', clip(text, CONTRACT_BOUNDS.exampleChars));
      if (text.length > CONTRACT_BOUNDS.exampleChars) cuts.note(`example: ${text.length} chars, showing ${CONTRACT_BOUNDS.exampleChars}`);
    }
  }
  out.push(...truncationLines(cuts));
  return `${out.join('\n')}\n`;
}
