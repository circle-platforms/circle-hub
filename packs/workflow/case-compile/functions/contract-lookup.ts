import FORMAT from '../tables/runtime-contract-format.json' with { type: 'json' };
import { parseManifest, type ManifestBed, type ManifestDevice } from './manifest.ts';
import { parseProfile, type AllowedCall, type RuntimeProfile } from './profile.ts';
import { parseRuntimeContract, refusedAccess, runtimeMethod, sourceDocument, type RuntimeContract, type Problem } from './runtime-contract.ts';
import { commandLine, type Authority, type Effect, type ValueType } from './typed-contract.ts';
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
  exampleChars: 1200,
  kinds: 40,
} as const;

const RETRY = 'Download this run\'s complete run.json, sources.json and sources/ again. Do not splice in files from another run';

export interface SourceFile { file: string; reference: string | null }
export interface MethodSource {
  contract: RuntimeContract;
  profile: RuntimeProfile;
  profileDoc: Row;
  beds: readonly ManifestBed[];
  files: { contract: SourceFile; profile: SourceFile; inventory: SourceFile };
}

const firstProblem = (problems: readonly Problem[]): string => (problems[0] === undefined ? '' : `${problems[0].pointer || '/'} ${problems[0].message}`);

export function methodSourceOf(documents: { contract: unknown; profile: unknown; inventory: unknown }, files: MethodSource['files']): MethodSource {
  const contract = parseRuntimeContract(documents.contract);
  if (!contract.ok) throw new CallFailure('invalid_parameters', `${files.contract.file} is not a valid frozen contract: ${firstProblem(contract.problems)}`, RETRY);
  const manifest = parseManifest(documents.inventory);
  if (!manifest.ok) throw new CallFailure('invalid_parameters', `${files.inventory.file} is not a valid test-bed manifest: ${firstProblem(manifest.problems)}`, RETRY);
  const profile = parseProfile(documents.profile, contract.contract, manifest.beds);
  if (!profile.ok) throw new CallFailure('invalid_parameters', `${files.profile.file} is not a runtime profile consistent with the frozen contract and the manifest: ${firstProblem(profile.problems)}`, RETRY);
  return { contract: contract.contract, profile: profile.profile, profileDoc: documents.profile as Row, beds: manifest.beds, files };
}

type State = 'usable' | 'unopened' | 'candidate' | 'disabled' | 'internal';
const TAG: Readonly<Record<State, string>> = { usable: 'plan-writable', unopened: 'not opened this run', candidate: 'unpromoted candidate', disabled: 'disabled', internal: 'internal' };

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
function limits(cuts: Cuts, shown: string): string {
  return `# Bounds: ${shown}; ${cuts.list.length === 0 ? 'nothing was cut' : `cut: ${cuts.list.join('; ')}`}.`;
}
const METHOD_LIMITS = `at most ${CONTRACT_BOUNDS.parameters} parameters, ${CONTRACT_BOUNDS.effects} effects, ${CONTRACT_BOUNDS.commands} full commands allowed one by one, ${CONTRACT_BOUNDS.literals} literal commands (each at most ${CONTRACT_BOUNDS.literalChars} characters), ${CONTRACT_BOUNDS.addresses} addresses of each family, ${CONTRACT_BOUNDS.methods} methods in a group, ${CONTRACT_BOUNDS.near} names, and ${CONTRACT_BOUNDS.objects} objects`;

const WORD = /^[^\s'"`.]+$/u;

const sourceAt = (file: SourceFile, pointer: string): string => `${file.file} at ${pointer}${file.reference === null ? '' : ` (${file.reference}/json@1/p${pointer})`}`;

function sameStart<T>(items: readonly T[], name: (item: T) => string, typed: string): { starts: T[]; caseOnly: string[] } {
  const starts = items.filter((item) => name(item).startsWith(typed));
  const caseOnly = [...new Set(items.map(name))].filter((word) => word !== typed && word.toLowerCase() === typed.toLowerCase());
  return { starts, caseOnly };
}

function objectsLine(index: Index, cuts: Cuts): string {
  const names = index.objects.map((row) => row.name);
  const shown = names.slice(0, CONTRACT_BOUNDS.objects);
  if (names.length > shown.length) cuts.note(`listed ${shown.length} of ${names.length} objects`);
  return `# Objects in the contract (${names.length}): ${list(shown)}${names.length > shown.length ? ` (first ${shown.length} only)` : ''}.`;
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
    if (family.length > shown.length) cuts.note(`listed ${shown.length} of ${family.length} ${label} addresses on ${device.name}`);
  }
  return parts.length === 0 ? 'no address is registered' : list(parts);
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
    out.push({ line: `# Seat: object ${object} is ${made.text} on test bed ${bed}.`, cites: [`seat ${sourceAt(source.files.profile, `/seats/${seat}`)}`, ...(made.cite === null ? [] : [made.cite])] });
  }
  for (const { row, at } of hostRows) {
    const made = describe(row.device, row.ordinal === undefined ? '' : `ordinal ${row.ordinal}, `);
    const subject = method === null ? `method ${row.method} of object ${object} is a host method:` : `host method ${object}.${row.method} is`;
    out.push({ line: `# Seat: ${subject} ${made.text} on test bed ${bed}.`, cites: [`host method ${sourceAt(source.files.profile, `/hosts/${at}`)}`, ...(made.cite === null ? [] : [made.cite])] });
  }
  if (out.length === 0) out.push({ line: `# Seat: this profile's seats and hosts do not name ${method === null ? `object ${object}` : `${object}.${method}`}, so it is not a device on the test bed.`, cites: [] });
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
  if (parameters.length > shown.length) cuts.note(`listed ${shown.length} of ${parameters.length} parameters`);
  const out = [`# Parameters (${parameters.length}, in signature order; the role comes from this profile, the type from the contract's typed authority):`];
  for (const parameter of shown) {
    const name = String(parameter.name);
    const parts = [`${name}: ${parameter.required === true ? 'required' : `optional${parameter.default === null || parameter.default === undefined ? '' : ` (default ${parameter.default})`}`}${parameter.kind === 'positional_or_keyword' ? '' : ` (kind ${parameter.kind})`}`];
    const role = allowed?.parameters[name];
    if (parameter.default === FORMAT.redacted_default) parts.push('redacted credential; do not write it into the plan');
    else if (allowed?.unsupplied?.includes(name)) parts.push('this profile declares it is never supplied (unsupplied); do not write it');
    else if (role !== undefined) parts.push(`role ${role}`);
    const typed = authority?.parameters[name];
    if (typed !== undefined) parts.push(`type ${typeText(typed.type)}`);
    out.push(`#   ${parts.join('; ')}`);
  }
  return out;
}

const HOST_LINE = 'one static line, with no shell expansion: $, backticks, or unquoted * ? [ ] { } ~ ; | & < >';

function effectLines(source: MethodSource, effect: Effect, cuts: Cuts): string[] {
  const out = [`#   Effect ${effect.id}: budget ${effect.budget} (a plan is refused when the calls of this effect in one plan exceed the budget); roles ${list(effect.roles)}.`];
  if (effect.commands !== undefined && (effect.commands.length > 0 || effect.roles.includes('device_cli'))) {
    const lines = effect.commands.map((identity) => commandLine(identity)).filter((line): line is string => line !== null);
    const shown = lines.slice(0, CONTRACT_BOUNDS.commands);
    out.push(`#     Full commands allowed one by one (commands, ${lines.length} in all${lines.length > shown.length ? `, first ${shown.length} shown` : ''}):`, ...shown);
    if (lines.length > shown.length) cuts.note(`listed ${shown.length} of ${lines.length} commands allowed one by one for effect ${effect.id}`);
  }
  if (effect.command_scope !== undefined) out.push(`#     Command scope (command_scope): ${list(effect.command_scope)} and the commands under them`);
  else if (effect.commands === undefined && effect.roles.includes('device_cli')) {
    const destructive = source.contract.destructive;
    out.push(destructive === undefined
      ? '#     No command scope is declared, and the contract declares no destructive commands, so a device command is not admitted from the command tree.'
      : `#     No command scope is declared: every command in the locked command tree is in scope, except the destructive commands the contract declares (exact ${destructive.exact.length}, prefixes ${destructive.prefixes.length}, segments ${destructive.segments.length}).`);
  }
  for (const program of effect.allowed_programs ?? []) out.push(`#     Allowed program: ${program.program} (${program.addressPrefix === undefined ? '' : `a word that starts with ${program.addressPrefix} must be an address; `}${HOST_LINE})`);
  if (effect.allowed_literals.length > 0) {
    const shown = effect.allowed_literals.slice(0, CONTRACT_BOUNDS.literals);
    out.push(`#     Literal commands allowed verbatim by the contract (a host command may equal one of them in full; ${effect.allowed_literals.length} in all${effect.allowed_literals.length > shown.length ? `, first ${shown.length} shown` : ''}):`);
    let clipped = 0;
    for (const literal of shown) {
      const text = clip(literal, CONTRACT_BOUNDS.literalChars);
      if (text !== literal) clipped++;
      out.push(text);
    }
    if (clipped > 0) cuts.note(`shortened ${clipped} literal commands of effect ${effect.id} that exceed ${CONTRACT_BOUNDS.literalChars} characters`);
    if (effect.allowed_literals.length > shown.length) {
      out.push(`#     ${effect.allowed_literals.length - shown.length} more are not listed. They start at item ${shown.length + 1} of ${source.files.contract.file} /effects/${effect.id}/allowed_literals.`);
      cuts.note(`listed ${shown.length} of ${effect.allowed_literals.length} allowed literal commands`);
    }
  }
  if (effect.command_roles.length > 0) out.push(`#     ${effect.command_roles.length} role declarations on command parameters (command_roles: the command tree's signature plus a position, for roles ${list([...new Set(effect.command_roles.map((row) => row.role))])})`);
  return out;
}

function blockModelLines(doc: Row, method: Method, firstPositional: string | undefined): string[] {
  const model = isRecord(doc.runtime) && isRecord(doc.runtime.block_model) ? doc.runtime.block_model : null;
  if (model === null) return ['# Cell methods and output: this contract has no runtime.block_model, so a plan cannot use blocks.'];
  const out: string[] = [];
  const same = (row: unknown): boolean => isRecord(row) && row.object === method.object && row.method === method.name;
  const output = (Array.isArray(model.output_methods) ? model.output_methods : []).find(same) as Row | undefined;
  if (output === undefined) out.push('# Output: the executor rules do not register it as producing full raw output, so it cannot be the call of an observe block.');
  else if (output.output === 'raw_text') out.push('# Output: the executor rules (runtime.block_model.output_methods) record its return as raw_text, so it can be the call of an observe block (a block that needs the raw output).');
  else out.push(`# Output: the executor rules (runtime.block_model.output_methods) record its return as ${String(output.output)}.`);
  const cells = (Array.isArray(model.cell_methods) ? model.cell_methods : []).filter(isRecord);
  if (cells.some(same)) out.push('# Cell method: yes (registered in runtime.block_model.cell_methods). A SELECT_CELL block uses it as call.');
  else out.push(`# Cell method: no. Cell methods this executor registers: ${cells.length === 0 ? 'none' : list(cells.map((row) => `${String(row.object)}.${String(row.method)}`))}.`);
  const effect = method.entry.cell_effect;
  if (isRecord(effect)) {
    const policy = isRecord(effect.value_policy) ? effect.value_policy : {};
    out.push(`# Cell-value policy (contract cell_effect): ${String(policy.schema)}; allowed characters ${String(policy.characters)}; length ${String(policy.min_length)}..${String(policy.max_length)}; budget ${String(effect.budget)}; ${effect.device_calls === false ? 'it does not call a device (device_calls is false)' : `device_calls is ${String(effect.device_calls)}`}.`);
    out.push('# This policy covers only the selected cell. The command after the cell is filled back in is not limited by it. The selected cell may be only the device-generated segment of a name; write the known segments in the command that uses the cell.');
  }
  if (firstPositional !== undefined) {
    out.push(model.cell_inputs === true
      ? `# Single-cell input: the executor rules register cell_inputs. input_register on a CONFIG or STEP block may fill {} (or {0}) in the first positional parameter with the selected cell. This method's first positional parameter is ${firstPositional}.`
      : '# Single-cell input: the executor rules do not register single-cell input (cell_inputs), so input_register cannot be used.');
  }
  return out;
}

function missObjectLines(index: Index, typed: string, cuts: Cuts, next: string): string[] {
  const { starts, caseOnly } = sameStart(index.objects, (row) => row.name, typed);
  const shown = starts.slice(0, CONTRACT_BOUNDS.near);
  if (starts.length > shown.length) cuts.note(`listed ${shown.length} of ${starts.length} object names`);
  return [
    `# The contract has no object ${typed}.`,
    ...(caseOnly.length > 0 ? [`# Object names are case-sensitive; the contract does not fold case. The contract's name is ${list(caseOnly)}; the query wrote ${typed}.`] : []),
    `# Objects starting with ${typed}: ${starts.length === 0 ? 'none' : list(shown.map((row) => row.name))}${starts.length > shown.length ? ` (${starts.length} in all; first ${shown.length} only)` : ''}.`,
    objectsLine(index, cuts),
    next,
  ];
}

const NEXT_STEP = (object: string): string => `# Next: --methods '${object}' lists the methods this profile opens for this object. Meet the original requirement with an opened method, and write the correspondence into the plan notes.`;

const stateSentence = (state: State): string => {
  switch (state) {
    case 'usable': return 'The contract enables it, this profile opens it, and a plan may call it.';
    case 'unopened': return 'The contract enables it, but this profile does not open it. The Hub refuses a plan that calls it, because the method is outside the set both the contract and the published profile allow.';
    case 'candidate': return 'The contract lists it as a certification candidate (certification_candidate) and has not promoted it. The Hub does not treat it as an enabled method, and refuses a plan that calls it.';
    case 'disabled': return 'The contract disables it. A plan may not call it.';
    case 'internal': return 'The contract marks it internal. A plan may not call it.';
  }
};

export function lookupMethod(source: MethodSource, query: string): string {
  const text = query.trim();
  const index = indexOf(source);
  const cuts = new Cuts();
  const usage = "Form: --method '<对象>.<方法>'";
  if (text === '' || /\s/u.test(text) || /['"`]/.test(text) || text.startsWith('.') || text.endsWith('.')) throw new CallFailure('invalid_parameters', `--method must be <对象>.<方法>, with no space and no quote (received ${JSON.stringify(query)})`, usage);
  const dot = text.indexOf('.');
  if (dot < 0) {
    const named = index.byMethod.get(text);
    if (named !== undefined) return `${[`# ${text} is not <对象>.<方法>. Method ${text} exists on: ${list(named.map((row) => `${row.object} (${TAG[row.state]})`))}.`, "# Next: --method '<对象>.<方法>' reads one of them.", limits(cuts, METHOD_LIMITS)].join('\n')}\n`;
    if (index.byName.has(text)) return `${[`# ${text} is an object in the contract. The form is <对象>.<方法>. --methods '${text}' lists its methods.`, limits(cuts, METHOD_LIMITS)].join('\n')}\n`;
    throw new CallFailure('invalid_parameters', `--method must be <对象>.<方法> (${JSON.stringify(text)} has no dot, and it is neither an object in the contract nor a method name on any object)`, usage);
  }
  const objectName = text.slice(0, dot), methodName = text.slice(dot + 1);
  const object = index.byName.get(objectName);
  if (object === undefined) return `${[...missObjectLines(index, objectName, cuts, "# Next: --methods '<对象>' lists the methods this profile opens for one object."), limits(cuts, METHOD_LIMITS)].join('\n')}\n`;
  const method = object.methods.find((row) => row.name === methodName);
  if (method === undefined) {
    const { starts, caseOnly } = sameStart(object.methods, (row) => row.name, methodName);
    const shown = starts.slice(0, CONTRACT_BOUNDS.near);
    if (starts.length > shown.length) cuts.note(`listed ${shown.length} of ${starts.length} method names`);
    const lines = [
      `# Object ${objectName} has no method ${methodName}.`,
      ...(caseOnly.length > 0 ? [`# Method names are case-sensitive; the contract does not fold case. This object's name is ${list(caseOnly)}; the query wrote ${methodName}.`] : []),
      `# Methods starting with ${methodName}: ${starts.length === 0 ? 'none' : list(shown.map((row) => `${objectName}.${row.name} (${TAG[row.state]})`))}${starts.length > shown.length ? ` (${starts.length} in all; first ${shown.length} only)` : ''}.`,
      starts.length === 0 ? `# Next: --methods '${objectName}' lists the methods this profile opens for this object.` : `# Next: --method '${objectName}.<完整方法名>' reads one method. --methods '${objectName}' lists the methods this profile opens for this object.`,
      limits(cuts, METHOD_LIMITS),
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
  const column = (at: number, letter: string): string => `column ${letter}${typeof header[at] === 'string' ? ` (${header[at]})` : ''}`;
  const out: string[] = [`# Method ${method.object}.${method.name}: ${stateSentence(method.state)}`, objectLine(object)];
  const status = `# Status source: ${String(entry.status_authority)}${typeof entry.reason === 'string' && entry.reason !== '' ? `; ${clip(entry.reason, CONTRACT_BOUNDS.reasonChars)}` : ''}`;
  out.push(status);
  const promotion = index.promotions.get(key);
  if (promotion !== undefined && method.state === 'usable') out.push(`# This is a certification candidate the contract promoted (promotions item ${promotion.index + 1}, ${String(promotion.row.status_authority)}): ${clip(String(promotion.row.reason), CONTRACT_BOUNDS.reasonChars)}`);
  const signature = isRecord(entry.signature) ? entry.signature : {};
  const required = (Array.isArray(signature.required) ? signature.required : []) as string[], optional = (Array.isArray(signature.optional) ? signature.optional : []) as string[];

  const cites: string[] = [`contract entry ${sourceAt(source.files.contract, `/entries/${method.index}`)}`];
  const typedSource = isRecord(entry.typed_authority) ? String(entry.typed_authority.source) : null;
  if (method.state !== 'usable') {
    if (method.state === 'unopened') {
      const record = index.unopened.get(key);
      if (record === undefined) out.push('# This profile does not open it, and unopened records no reason.');
      else {
        out.push(`# This profile does not open it (${source.files.profile.file} at /unopened/${record.index}):`);
        cites.push(`unopened record ${sourceAt(source.files.profile, `/unopened/${record.index}`)}`);
        const rows = (Array.isArray(record.row.parameters) ? record.row.parameters : []).filter(isRecord) as Row[];
        for (const row of rows.slice(0, CONTRACT_BOUNDS.unopenedRows)) out.push(`#   Parameter ${String(row.name)}: ${clip(String(row.missing), CONTRACT_BOUNDS.reasonChars)}; reason: ${clip(String(row.reason), CONTRACT_BOUNDS.reasonChars)}; next: ${clip(String(row.next), CONTRACT_BOUNDS.reasonChars)}`);
        if (rows.length > CONTRACT_BOUNDS.unopenedRows) { out.push(`#   ${rows.length - CONTRACT_BOUNDS.unopenedRows} more parameter records are not listed: ${source.files.profile.file} at /unopened/${record.index}/parameters.`); cuts.note(`listed ${CONTRACT_BOUNDS.unopenedRows} of ${rows.length} parameters in the unopened record`); }
      }
      if (typedSource === null) out.push('# The contract gives it no typed authority (typed_authority).');
    }
    out.push(`# Signature: ${String(signature.text)}; required ${required.length === 0 ? 'none' : list(required)}; optional ${optional.length === 0 ? 'none' : list(optional)}.`);
    out.push(`# Dispatch: ${String(entry.dispatch)}; implementation ${String(entry.python_symbol)} (${String(entry.source?.path)} line ${String(entry.source?.line)}).`);
    out.push(NEXT_STEP(method.object), `# Sources: ${cites.join('; ')}.`, limits(cuts, METHOD_LIMITS));
    return out;
  }

  const allowed = index.allowed.get(key)!;
  const runtime = runtimeMethod(source.contract, method.object, method.name);
  const authority = runtime?.authority ?? null;
  out.push(`# Signature: ${String(signature.text)}; required ${required.length === 0 ? 'none' : list(required)}; optional ${optional.length === 0 ? 'none' : list(optional)}.`);
  out.push(`# Dispatch: ${String(entry.dispatch)}; implementation ${String(entry.python_symbol)} (${String(entry.source?.path)} line ${String(entry.source?.line)}).`);
  out.push(`# ${column(6, 'G')}: ${clip(String(entry.g_syntax), CONTRACT_BOUNDS.textChars)}`, `# ${column(7, 'H')}: ${clip(String(entry.h_semantics), CONTRACT_BOUNDS.textChars)}`, `# ${column(8, 'I')}: ${clip(String(entry.i_semantics), CONTRACT_BOUNDS.textChars)}`);
  out.push(...parameterLines(entry, allowed.call, authority, cuts));
  const used = new Set<string>(), usedTypes = new Set<string>();
  if (authority === null) out.push('# The contract gives it no typed authority (typed_authority).');
  else {
    out.push('# Typed authority (contract typed_authority):');
    const effects = authority.effects.slice(0, CONTRACT_BOUNDS.effects);
    if (authority.effects.length > effects.length) cuts.note(`listed ${effects.length} of ${authority.effects.length} effects`);
    for (const effect of effects) { out.push(...effectLines(source, effect, cuts)); for (const role of effect.roles) used.add(role); }
    for (const parameter of Object.values(authority.parameters)) { used.add(parameter.role); usedTypes.add(parameter.type.declaration.name); }
  }
  out.push(...blockModelLines(doc, method, ((Array.isArray(signature.parameters) ? signature.parameters : []) as Row[]).find((row) => row.kind === 'positional_only' || row.kind === 'positional_or_keyword')?.name));
  const refused = refusedAccess(source.contract, method.object, method.name);
  if (refused.length > 0) out.push(`# Access levels this method's prompt refuses (contract refused_access, source ${source.contract.refusedAccess!.source}): ${list(refused)}. A command whose level in the command tree is one of these cannot be sent with this method.`);
  const seats = seatOf(source, method.object, method.name, cuts);
  for (const seat of seats) out.push(seat.line);
  cites.push(`opened entry ${sourceAt(source.files.profile, `/allowed/${allowed.index}`)}`);
  for (const seat of seats) cites.push(...seat.cites);
  out.push(`# Sources: ${cites.join('; ')}.`);
  if (authority !== null) {
    const rows: string[] = [];
    if (typedSource !== null) rows.push(`#   Source of the typed authority: ${typedSource}`);
    for (const effect of authority.effects) rows.push(`#   Source of effect ${effect.id}: ${effect.source}`);
    for (const role of used) { const declared = authority.roles[role]; if (declared !== undefined) rows.push(`#   Source of role ${role}: ${declared.source}${declared.bed_member === true ? '; bed_member is true' : ''}`); }
    for (const parameter of Object.values(authority.parameters)) if (usedTypes.delete(parameter.type.declaration.name)) rows.push(`#   Declaration of type ${parameter.type.declaration.name}: ${parameter.type.declaration.declaration}`);
    const kept = rows.slice(0, CONTRACT_BOUNDS.sources);
    if (rows.length > kept.length) cuts.note(`listed ${kept.length} of ${rows.length} sources`);
    out.push('# Sources the contract itself records for these grounds (quotations copied as written):', ...kept);
  }
  out.push(limits(cuts, METHOD_LIMITS));
  return out;
}

const commonPrefix = (words: readonly string[]): string => {
  let prefix = words[0] ?? '';
  for (const word of words) while (!word.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix;
};

export function lookupMethods(source: MethodSource, name: string): string {
  const text = name.trim();
  if (text === '' || !WORD.test(text)) throw new CallFailure('invalid_parameters', `--methods takes one object name, with no dot, space, or quote (received ${JSON.stringify(name)})`, "Form: --methods '<对象>'");
  const index = indexOf(source);
  const cuts = new Cuts();
  const object = index.byName.get(text);
  if (object === undefined) return `${[...missObjectLines(index, text, cuts, "# Next: --methods '<对象>' lists the methods this profile opens for one object."), limits(cuts, METHOD_LIMITS)].join('\n')}\n`;
  const out: string[] = [objectLine(object), ...seatOf(source, object.name, null, cuts).map((seat) => seat.line)];
  const count = (state: (method: Method) => boolean) => object.methods.filter(state).length;
  const enabled = object.methods.filter((method) => method.state === 'usable' || method.state === 'unopened' || method.state === 'candidate');
  const methodWord = object.methods.length === 1 ? 'method' : 'methods';
  out.push(`# The contract lists ${object.methods.length} ${methodWord} on ${object.name}: ${enabled.length} enabled, ${count((method) => method.state === 'disabled')} disabled, ${count((method) => method.state === 'internal')} internal. The ${enabled.length} enabled methods, split by this profile:`);
  const countPhrase = (n: number, k: number): string => (n > k ? `${n}, first ${k} shown` : `${n}`);
  const groups: Array<{ state: State; title: (n: number, shownCount: number) => string; what: string }> = [
    { state: 'usable', what: 'methods a plan may call', title: (n, k) => `# May be written into the plan (the contract enables them and this profile opens them, ${countPhrase(n, k)}):` },
    { state: 'unopened', what: 'methods this profile does not open', title: (n, k) => `# Enabled by the contract but not opened by this profile (${countPhrase(n, k)}; a plan that calls them is refused):` },
    { state: 'candidate', what: 'certification candidates', title: (n, k) => `# Certification candidates the contract has not promoted (${countPhrase(n, k)}; the Hub does not treat them as enabled methods):` },
  ];
  for (const group of groups) {
    const rows = object.methods.filter((method) => method.state === group.state);
    if (rows.length === 0) continue;
    const shown = rows.slice(0, CONTRACT_BOUNDS.methods);
    out.push(group.title(rows.length, shown.length));
    for (const method of shown) {
      const signature = clip(String(method.entry.signature?.text), 300);
      const reason = group.state === 'unopened' ? (() => { const record = index.unopened.get(pair(method.object, method.name)); const first = record === undefined ? undefined : (Array.isArray(record.row.parameters) ? record.row.parameters : []).find(isRecord) as Row | undefined; return `  —  ${first === undefined ? 'the profile records no reason' : clip(String(first.reason), 200)}`; })() : '';
      out.push(`${method.object}.${method.name} ${signature}  [${String(method.entry.dispatch)}]${reason}`);
    }
    if (rows.length > shown.length) {
      const hidden = rows.slice(shown.length).map((method) => method.name);
      const prefix = commonPrefix(hidden) || hidden[0]![0]!;
      out.push(`# ${rows.length - shown.length} more are not listed. --method '${object.name}.<前缀>' finds them by prefix, for example --method '${object.name}.${prefix}'.`);
      cuts.note(`listed ${shown.length} of ${rows.length} ${group.what}`);
    }
  }
  if (enabled.length === 0) out.push('# No enabled method: this object has no method a plan may call in this run.');
  out.push(`# Disabled (${count((method) => method.state === 'disabled')}) and internal (${count((method) => method.state === 'internal')}) methods are not listed one by one. --method '${object.name}.<方法>' reads one method's status and reason.`, objectsLine(index, cuts), limits(cuts, METHOD_LIMITS));
  return `${out.join('\n')}\n`;
}

export interface BlockExample { file: string; index: number; count: number; block: unknown }
export interface BlockSource {
  schema: unknown;
  schemaSha256: string | null;
  table: Row;
  example: (kind: string) => BlockExample | null;
}

const BLOCK_LIMITS = `at most ${CONTRACT_BOUNDS.fields} fields, ${CONTRACT_BOUNDS.fieldChars} characters of each field note, ${CONTRACT_BOUNDS.exampleChars} characters of the example, and ${CONTRACT_BOUNDS.kinds} block kinds`;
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
  const noun = (n: unknown): string => (Number(n) === 1 ? 'item' : 'items');
  if (low !== undefined && high !== undefined) return `${low}..${high} ${noun(high)}`;
  if (low !== undefined) return `at least ${low} ${noun(low)}`;
  return high !== undefined ? `at most ${high} ${noun(high)}` : null;
}
function constraints(node: Row): string[] {
  const out: string[] = [];
  if (Array.isArray(node.enum)) out.push(`one of ${list(node.enum.map(String))}`);
  if (node.type === 'string') {
    if (typeof node.maxLength === 'number') out.push(`at most ${node.maxLength} characters`);
    if (typeof node.minLength === 'number' && node.minLength > 1) out.push(`at least ${node.minLength} characters`);
    if (typeof node.pattern === 'string') out.push(`pattern ${node.pattern}`);
  }
  return out;
}
const scalarWord = (node: Row): string => (node.type === 'string' ? 'string' : node.type === 'boolean' ? 'boolean' : node.type === 'number' ? 'number' : 'integer');
function integerText(node: Row): string {
  const low = node.minimum, high = node.maximum;
  if (low !== undefined && high !== undefined) return ` ${low}..${high}`;
  if (low !== undefined) return ` ≥${low}`;
  return high !== undefined ? ` ≤${high}` : '';
}

function summarize(node: unknown, level = 0): string {
  if (!isRecord(node)) return 'any value';
  if (node.const !== undefined) return `fixed as ${JSON.stringify(node.const)}`;
  const arms = Array.isArray(node.anyOf) ? node.anyOf : Array.isArray(node.oneOf) ? node.oneOf : null;
  if (arms !== null) return arms.every((arm) => isRecord(arm) && scalar(arm)) ? arms.map((arm) => summarize(arm, level)).join(' or ') : `one of: ${arms.map((arm, at) => `(${at + 1}) ${summarize(arm, level)}`).join('; ')}`;
  if (node.type === 'string') { const more = constraints(node); return `string${more.length ? `, ${more.join(', ')}` : ''}`; }
  if (node.type === 'integer') return `integer${integerText(node)}`;
  if (node.type === 'number') return `number${integerText(node)}`;
  if (node.type === 'boolean') return 'boolean';
  if (node.type === 'array') {
    const items = isRecord(node.items) ? node.items : {};
    const range = bounds(node);
    if (scalar(items)) { const item = constraints(items).filter((text) => !text.startsWith('one of')); const parts = [...(range === null ? [] : [range]), ...(item.length ? [`each item ${item.join(', ')}`] : [])]; return `${scalarWord(items)} array${parts.length ? ` (${parts.join(', ')})` : ''}`; }
    return `array${range === null ? '' : ` (${range})`}, each item ${summarize(items, level)}`;
  }
  if (node.type === 'object') {
    const properties = isRecord(node.properties) ? node.properties : {};
    const names = Object.keys(properties);
    if (names.length === 0) return isRecord(node.additionalProperties) ? `object, values ${summarize(node.additionalProperties, level)}` : node.additionalProperties === true ? 'object (any content)' : 'object';
    if (level >= 2) return `object (${list(names)})`;
    const required = (Array.isArray(node.required) ? node.required : []).filter((name: unknown): name is string => typeof name === 'string' && names.includes(name));
    const optional = names.filter((name) => !required.includes(name));
    const part = (name: string): string => `${name} (${summarize(properties[name], level + 1)})`;
    return `object: ${[required.length ? `required ${list(required.map(part))}` : '', optional.length ? `optional ${list(optional.map(part))}` : ''].filter(Boolean).join('; ')}`;
  }
  return 'any value';
}

function nestedDescriptions(node: unknown, path: string, out: Array<[string, string]> = []): Array<[string, string]> {
  if (!isRecord(node)) return out;
  if (node.type === 'array' && isRecord(node.items)) return nestedDescriptions(node.items, `${path}, each item's`, out);
  for (const arm of Array.isArray(node.anyOf) ? node.anyOf : []) nestedDescriptions(arm, path, out);
  if (isRecord(node.properties)) for (const [name, child] of Object.entries(node.properties)) {
    const here = path.endsWith("'s") ? `${path} ${name}` : `${path}.${name}`;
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
  if (!Array.isArray(arms) || !isRecord(at(data, 'properties'))) throw new CallFailure('invalid_parameters', 'The slots.schema frozen in run.json has no block-kind definition for plan (properties.plan.items.properties.data.properties.blocks.items.anyOf)', 'Download this run\'s complete run.json again. Only a case-compile script-writing run has this definition');
  const kinds = new Map<string, Row>();
  for (const arm of arms) { const kind = isRecord(arm) ? at(arm, 'properties', 'kind', 'const') : undefined; if (typeof kind === 'string' && isRecord(arm)) kinds.set(kind, arm); }
  const members = new Map<string, Row>();
  for (const [name, node] of Object.entries(at(data, 'properties') as Row)) if (name !== 'blocks' && isRecord(node)) members.set(name, node);
  const required = at(data, 'required');
  return { arms: kinds, members, required: Array.isArray(required) ? required.filter((name): name is string => typeof name === 'string') : [] };
}

export function lookupBlock(source: BlockSource, query: string): string {
  const typed = query.trim();
  if (!KIND.test(typed)) throw new CallFailure('invalid_parameters', `--block is a block-kind name or a plan-member name (letters, digits, underscore; received ${JSON.stringify(query)})`, "Form: --block '<块种类>', for example --block 'CAPTURE_COMPARE', or --block 'block_context'");
  const { arms, members, required: planRequired } = planOf(source.schema);
  const rows = (Array.isArray(source.table.kinds) ? source.table.kinds : []).filter(isRecord) as Row[];
  const declared = (kind: string): Row | undefined => rows.find((row) => row.kind === kind);
  const cuts = new Cuts();
  const frozen = 'The plan structure frozen for this run';
  const where = `${frozen} (run.json slots.schema${source.schemaSha256 === null ? '' : `, digest ${source.schemaSha256.slice(0, 12)}`})`;
  const kind = arms.get(typed);
  const member = kind === undefined ? members.get(typed) : undefined;
  if (kind === undefined && member === undefined) {
    const kinds = [...arms.keys()], names = [...members.keys()];
    const found = sameStart(kinds, (name) => name, typed), foundMembers = sameStart(names, (name) => name, typed);
    const caseOnly = [...found.caseOnly, ...foundMembers.caseOnly];
    const told = (what: string, starts: readonly string[]): string => {
      const shown = starts.slice(0, CONTRACT_BOUNDS.near);
      if (starts.length > shown.length) cuts.note(`listed ${shown.length} of ${starts.length} ${what}`);
      const label = `${what.charAt(0).toUpperCase()}${what.slice(1)}`;
      return `# ${label} starting with ${typed}: ${starts.length === 0 ? 'none' : list(shown)}${starts.length > shown.length ? ` (${starts.length} in all; first ${shown.length} only)` : ''}.`;
    };
    const all = kinds.slice(0, CONTRACT_BOUNDS.kinds);
    if (kinds.length > all.length) cuts.note(`listed ${all.length} of ${kinds.length} block kinds`);
    const lines = [
      `# ${frozen} has no block kind or plan member ${typed}.`,
      ...(caseOnly.length > 0 ? [`# Names are case-sensitive; the plan structure does not fold case. The name here is ${list(caseOnly)}; the query wrote ${typed}.`] : []),
      told('block kinds', found.starts),
      told('plan members', foundMembers.starts),
      `# All block kinds (${kinds.length}): ${list(all.map((name) => (declared(name)?.enabled === false ? `${name} (not enabled)` : name)))}.`,
      `# All plan members (${names.length}): ${list(names)}.`,
      "# Next: --block '<块种类或计划成员>' reads its required and optional fields.",
      limits(cuts, BLOCK_LIMITS),
    ];
    return `${lines.join('\n')}\n`;
  }

  const out: string[] = [];
  let node: Row, scope: string;
  if (kind !== undefined) {
    const row = declared(typed);
    out.push(`# Block kind ${typed}: ${where} includes it. The block table (tables/blocks-format.json) ${row === undefined ? 'does not declare it, so whether it is enabled is unknown' : row.enabled === false ? 'marks it not enabled' : 'marks it enabled'}.`);
    if (row?.enabled === false) out.push(`# Reason recorded in the block table: ${String(row.missing)}. Next: ${String(row.next_action)}.`, '# A plan that writes it is recorded as unknown and names what is missing. That is not a refusal. To meet this expectation, use an enabled block kind.');
    node = kind;
    scope = typed;
  } else {
    node = member!;
    scope = typed;
    out.push(`# Plan member ${typed}: ${where} includes it. It is ${planRequired.includes(typed) ? 'a required' : 'an optional'} member of plan data.`);
    const items = isRecord(node.items) ? node.items : null;
    const range = bounds(node);
    out.push(`# Shape: ${node.type === 'array' ? `array${range === null ? '' : ` (${range})`}, each item ${items !== null && items.type === 'object' ? 'is an object' : summarize(items)}` : node.type === 'object' ? 'object' : summarize(node)}`);
    if (typeof node.description === 'string') out.push(`# Description: ${clip(node.description, CONTRACT_BOUNDS.fieldChars)}`);
    node = node.type === 'array' && isRecord(node.items) ? node.items : node;
    if (!isRecord(node.properties)) out.push(`# Each item has no per-field declaration: ${summarize(node)}`);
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
  if (required.length + optional.length > CONTRACT_BOUNDS.fields) cuts.note(`listed ${CONTRACT_BOUNDS.fields} of ${required.length + optional.length} fields`);
  if (clippedCount > 0) cuts.note(`shortened ${clippedCount} field notes to ${CONTRACT_BOUNDS.fieldChars} characters`);
  if (node.additionalProperties === false && Object.keys(properties).length > 0) out.push('# No field outside these is accepted (the plan schema sets additionalProperties to false).');
  const closed: string[] = [];
  for (const path of fieldPaths(node)) {
    const table = CLOSED_FIELDS[`${scope}:${path}`];
    const values = table === undefined ? undefined : source.table[table];
    if (Array.isArray(values) && values.length > 0) closed.push(`${path}: ${list(values.map((value) => (isRecord(value) ? String(value.op) : String(value))))}`);
  }
  if (closed.length > 0) out.push(`# Closed values from the block table: ${closed.join('; ')}.`);
  if (kind !== undefined) {
    const example = source.example(typed);
    if (example === null) out.push('# The pack has no example of this block kind.');
    else {
      const line = JSON.stringify(example.block);
      out.push(`# Example (synthetic sample ${example.file} in the pack, block ${example.index} of ${example.count}; the object, the command and the references are made up; read how the fields are written, do not copy them):`, clip(line, CONTRACT_BOUNDS.exampleChars));
      if (line.length > CONTRACT_BOUNDS.exampleChars) cuts.note(`showed ${CONTRACT_BOUNDS.exampleChars} of ${line.length} characters of the example`);
    }
  }
  out.push(limits(cuts, BLOCK_LIMITS));
  return `${out.join('\n')}\n`;
}
