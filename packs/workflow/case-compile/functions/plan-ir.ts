import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  BASE_IR_SCHEMA, PLAN_IR_SCHEMA_VERSION, assertNoLoweredLiterals, lowerPlanIr, specializePlanIrSchema,
  type LoweredPlanPayload, type LoweringBed, type LoweringContract, type LoweringProfile,
  type PlanLoweringContext, type PlanLoweringProblem,
} from './generated/skills/command-tools/plan-lowering/index.ts';
import { authorTexts, inverseLines, readCommandPolicy, signatureAccess, writesConfiguration, type CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { commandIdentity, compileGrammar } from './generated/skills/command-tools/command-check/grammar.ts';
import { commandTemplate, isCommandTemplate, resolvedLine, type ResolvedCommand } from './cell-commands.ts';
import { identityKey, valueProblem } from './typed-contract.ts';
import { bindArguments } from './binding.ts';
import { accessRefusal, confirmationOf, confirmationSteps, promptParameter, type CommandCatalog } from './plan-commands.ts';
import { commandDefinitions, proposedInverses, writtenAddresses, type NoUndo, type Operation, type UnreadLine } from './command-obligations.ts';
import { HubReplyError, sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { lockedTree, selectedCatalog, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { fetchBytesRetrying, getRetrying, KNOWLEDGE_MAX_BYTES, MAX_BYTES, type RetryControl } from './hub-retry.ts';
import { knowledgeFiles } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { fetchLate } from './refresh-late.ts';
import { expandValue } from './length-literals.ts';
import { readLateFile, recompositionOf, recompositionRecordOf, type RunLate } from './late.ts';
import { addressKey, parseManifest } from './manifest.ts';
import { draftProblems } from './draft-shape.ts';
import { allowedCall, parseProfile, type RuntimeProfile } from './profile.ts';
import { frozenSourceTexts } from './quote-sources.ts';
import { licensedAddressTexts } from './replacement-source.ts';
import CHECKS from '../tables/blocks-format.json' with { type: 'json' };
import { blockChecks, foundTimes, runtimeBlocks, stepOps } from './block-runtime.ts';
import { STEP_OPS } from './slots.ts';
import { isNumberOp } from './number-check.ts';
import { destructiveHit, parseRuntimeContract, runtimeMethod, scopeAllows, type RuntimeContract } from './runtime-contract.ts';
import { loadRunObjects } from './source-materials.ts';
import { withDefaults } from './plan-defaults.ts';
import { CallFailure, englishFact, inEnglish, isRecord, objectRefSha256, readObjectByRef } from './text.ts';

export { BASE_IR_SCHEMA, PLAN_IR_SCHEMA_VERSION, assertNoLoweredLiterals, specializePlanIrSchema, type LoweredPlanPayload, type PlanLoweringProblem };
export const isPlanIr = (value: unknown): value is Record<string, unknown> => isRecord(value) && value.schema === PLAN_IR_SCHEMA_VERSION;

export function catalogPathsOf(catalog: LockedTree | undefined): ReadonlySet<string> | undefined {
  if (!catalog) return undefined;
  const out = new Set<string>();
  for (const [path, node] of catalog.nodes) if (Array.isArray((node as any).entries) && (node as any).entries.length) out.add(path);
  return out;
}

export function collectKnowledgeTexts(run: Record<string, unknown>, catalog?: LockedTree): Map<string, string> {
  const texts = frozenSourceTexts(run);
  if (catalog) for (const [path, node] of catalog.nodes) {
    const entries = Array.isArray((node as any).entries) ? (node as any).entries as Array<Record<string, unknown>> : [];
    if (entries.length) texts.set(`tree:${catalog.root}${path}`, entries.map((e) => String(e.statement ?? '')).join('\n\n'));
    for (const e of entries) if (typeof e.reference === 'string' && typeof e.statement === 'string') texts.set(e.reference, e.statement);
  }
  return texts;
}

export function resolveGroupInputs(run: Record<string, unknown>, objects?: Readonly<Record<string, unknown>>) {
  const groups = (Array.isArray(run.groups) ? run.groups : []).filter((g) => isRecord(g) && g.kind === 'case-compile');
  const group = groups.length === 1 ? groups[0] as Record<string, unknown> : null;
  if (!group) return null;
  const readObj = (value: unknown) => (typeof value === 'string' ? readObjectByRef(objects, value) : value);
  const rawContract = readObj(group.contract), contract = parseRuntimeContract(rawContract), manifest = parseManifest(readObj(group.manifest));
  const profile = contract.ok && manifest.ok ? parseProfile(readObj(group.profile), contract.contract, manifest.beds) : null;
  return contract.ok && manifest.ok && profile?.ok ? { group, rawContract, contract: contract.contract, beds: manifest.beds, profile: profile.profile } : null;
}

/** Whether a device line writes configuration, when the product declares its configuration access levels: the line is parsed against the
 * locked catalog and its signature's declared level decides. A line the catalog cannot place counts as writing. */
export function configuringLine(policy: CommandPolicy | null, catalog: LockedTree | undefined): PlanLoweringContext['configures'] {
  if (!policy?.configuration_access || !catalog) return undefined;
  return (line, register) => {
    const selected = selectedCatalog(catalog, { base: '/commands', lines: [line] });
    if (!('entries' in selected)) return true;
    const definitions = commandDefinitions({ root: catalog.root, entries: selected.entries });
    const identity = register ? commandTemplate(definitions, line, register) : commandIdentity(compileGrammar(definitions), line);
    if (!identity) return true;
    const signatures = definitions.filter((definition) => definition.path === identity.path).flatMap((definition) => definition.signatures);
    return writesConfiguration(policy, identity.path, signatureAccess(signatures, String(identity.signature)));
  };
}

/** Replay only the original operations. Different managed identities can never discharge one another's cleanup. cleared: also of what the executor clears by itself, which needs no undo in the plan. */
export function requiredInverses(policy: CommandPolicy | null, catalog: LockedTree | undefined, contract: RuntimeContract, profile: RuntimeProfile): NonNullable<PlanLoweringContext['requiredInverses']> {
  return (entries, cleared = false) => {
    const unresolved = () => new Map(entries.map(e => [e.ptr, null]));
    if (!policy || !catalog) return unresolved();
    // Each command is looked up by itself, with its undo command. When one selection had to do for all of them, the largest of 387 real plans took 103 of its 128 lines, and a right plan above them was refused as if none of
    // its commands had an undo command.
    const read = [...new Set(entries.map(e => e.line))].map(line => selectedCatalog(catalog, { base: '/commands', lines: [line, ...inverseLines(policy, [line])] }));
    if (!read.every(one => 'entries' in one)) return unresolved();
    const found = new Map(read.flatMap(one => one.entries).map(entry => [entry.words.join(' '), entry]));
    const groups = new Map<string, Operation[]>();
    for (const e of entries) {
      const key = JSON.stringify([e.object, e.session?.segment, e.session?.identity]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push({ object: e.object, line: e.line, input_register: e.input_register, pointer: e.ptr, cleanup: false });
    }
    const proposed = new Map<string, ResolvedCommand | null | UnreadLine | NoUndo>();
    const raw = { entries: [...found.values()], root: catalog.root, complete: catalog.complete, policy } as CommandCatalog;
    for (const ops of groups.values()) {
      for (const [ptr, inverse] of proposedInverses(ops, raw, cleared ? undefined : contract.cleanup, contract.cellOutputType, (path) => destructiveHit(contract, path) !== null)) proposed.set(ptr, inverse);
    }
    const required = new Map<string, string | null | UnreadLine | NoUndo>();
    for (const { object, method, ptr } of entries) {
      const candidate = proposed.get(ptr);
      if (candidate === undefined) continue;
      if (candidate && ('unread' in candidate || 'no_undo' in candidate)) { required.set(ptr, candidate); continue; }
      const target = runtimeMethod(contract, object, method);
      const first = target?.parameters.find(p => p.kind === 'positional_only' || p.kind === 'positional_or_keyword');
      const permitted = candidate && first && !first.redacted && allowedCall(profile, object, method)?.parameters[first.name] === 'device_cli'
        && target?.authority?.parameters[first.name]?.role === 'device_cli'
        && !accessRefusal(contract, profile, raw, candidate, object, method)
        && target.authority.effects.some(effect => effect.budget > 0 && effect.roles.includes('device_cli') && scopeAllows(contract, effect, candidate.path)
          && (!effect.commands || (!isCommandTemplate(candidate) && effect.commands.some(c => identityKey(c) === identityKey(candidate)))));
      required.set(ptr, permitted && candidate ? resolvedLine(candidate) : null);
    }
    return required;
  };
}

/** Whether a word is a whole command of the tree. */
export function isTreeCommand(catalog: LockedTree | undefined, word: string): boolean {
  const read = catalog && selectedCatalog(catalog, { base: '/commands', lines: [word] });
  return read !== undefined && 'entries' in read && read.entries.some((entry) => entry.words.length === 1);
}

export function buildLoweringContext(params: { run: Record<string, unknown>; item?: Record<string, unknown>; catalog?: LockedTree; late?: RunLate | null; objects?: Readonly<Record<string, unknown>> }): { ctx?: PlanLoweringContext; contract?: RuntimeContract; profile?: RuntimeProfile; problems: PlanLoweringProblem[] } {
  const { run, item, catalog, late, objects } = params, g = resolveGroupInputs(run, objects);
  if (!g) return { problems: [{ code: 'missing_input', pointer: isRecord(run.groups) || Array.isArray(run.groups) ? '/run/groups' : '', message: 'Missing a unique case-compile group or frozen contract/inventory/profile; cannot lower plan-ir@1' }] };
  const bed = g.beds.find((b) => b.name === g.profile.bed), leases = isRecord(g.group.leases) ? g.group.leases : {};
  const recomp = item ? recompositionOf(item, late) : undefined, rec = item ? recompositionRecordOf(item, late) : undefined;
  const rawAtoms = isRecord(item?.fields) && Array.isArray(item!.fields.atoms) ? item!.fields.atoms : isRecord(rec) && isRecord(rec.traceability) && Array.isArray(rec.traceability.source_atoms) ? rec.traceability.source_atoms : [];
  const atoms = rawAtoms.filter(isRecord).map((a, i) => ({
    atom_id: typeof a.id === 'string' ? a.id : typeof a.atom_id === 'string' ? a.atom_id : `a${i + 1}`,
    reference: typeof a.reference === 'string' ? a.reference : typeof a.quote_ref === 'string' ? a.quote_ref : '',
    text: typeof a.text === 'string' ? a.text : typeof a.content === 'string' ? a.content : '',
  }));
  const expectedSlots = isRecord(rec) && isRecord(rec.expected_results) && Array.isArray(rec.expected_results.slots) ? rec.expected_results.slots.filter(isRecord).map((s) => String(s.slot_id ?? '')).filter(Boolean) : undefined;
  const caseId = isRecord(rec) && isRecord(rec.test_case_identifier) && typeof rec.test_case_identifier.id === 'string' ? rec.test_case_identifier.id : '';
  const policy = readCommandPolicy(run.command_policy);
  return {
    problems: [],
    contract: g.contract, profile: g.profile,
    ctx: {
      knowledgeRoot: typeof run.root === 'string' ? run.root : catalog?.root ?? '',
      profileBed: g.profile.bed, profile: g.profile as LoweringProfile, bed: bed as LoweringBed | undefined,
      leases: Array.isArray(leases.entries) ? leases.entries as PlanLoweringContext['leases'] : [],
      now: typeof leases.now === 'string' ? leases.now : undefined,
      knowledgeTexts: collectKnowledgeTexts(run, catalog), atoms,
      ...(recomp && typeof recomp.receipt === 'string' ? { recomposition: { receipt: recomp.receipt, ...(recomp.late === true && typeof recomp.record_sha256 === 'string' ? { record_sha256: recomp.record_sha256 } : {}), case_id: caseId, expected_slots: expectedSlots } } : {}),
      policy, runnerCleanup: g.contract.cleanup, catalogPaths: catalogPathsOf(catalog),
      requiredInverses: requiredInverses(policy, catalog?.root === run.root ? catalog : undefined, g.contract, g.profile),
      dialogue: {
        answers: (steps) => confirmationSteps(g.contract, g.profile, { steps: [...steps] }, policy, (word) => isTreeCommand(catalog, word)).answers,
        asks: (object, method, line) => { const asked = confirmationOf(policy, line), name = promptParameter(g.contract, g.profile, object, method); return asked && name !== undefined ? { prompt: { [name]: asked.prompt }, answer: asked.answer } : undefined; },
      },
    },
  };
}

export function specializePlanSchemaForRun(run: unknown, objects?: Readonly<Record<string, unknown>>): Record<string, unknown> | null {
  if (!isRecord(run)) return null;
  const g = resolveGroupInputs(run, objects);
  if (!g) return null;
  const bm = isRecord(g.rawContract) && isRecord(g.rawContract.runtime) && isRecord(g.rawContract.runtime.block_model) ? g.rawContract.runtime.block_model : undefined;
  return specializePlanIrSchema(BASE_IR_SCHEMA as Record<string, unknown>, g.profile as LoweringProfile, { enabled: g.contract.enabled, ...(bm ? { block_model: bm as LoweringContract['block_model'] } : {}) });
}

// A structured observation uses its source reference as the stable assertion id. Never replace a submitted binding.
export function bindObservationSlots(parsed: Record<string, unknown>, record: unknown): Record<string, unknown> {
  if (parsed.slot_bindings !== undefined || !Array.isArray(parsed.execution_requirements) || !isRecord(record) ||
      !isRecord(record.expected_results) || !Array.isArray(record.expected_results.slots) ||
      !isRecord(record.traceability) || !Array.isArray(record.traceability.source_atoms)) return parsed;
  const rules = parsed.execution_requirements.filter(isRecord);
  const atoms = record.traceability.source_atoms.filter(isRecord);
  const used = new Set<string>();
  const slots = [];
  for (const slot of record.expected_results.slots) {
    if (!isRecord(slot) || typeof slot.slot_id !== 'string') return parsed;
    const sources = atoms.filter(a => a.id === slot.atom_id && a.kind === 'expectation');
    const reference = sources[0]?.quote_ref;
    if (sources.length !== 1 || typeof reference !== 'string' || !reference || used.has(reference)) return parsed;
    const matches = rules.filter(r => r.expectation === reference);
    if (matches.length !== 1 || (slot.criterion_id !== undefined && slot.criterion_id !== matches[0]!.criterion)) return parsed;
    slots.push({slot:slot.slot_id, assertions:[reference]});
    used.add(reference);
  }
  return slots.length ? {...parsed,slot_bindings:slots} : parsed;
}

/** Canonical ASCII decimal spellings represent the same runner integer when the frozen signature and profile explicitly say so. */
export function normalizeRunnerOptionKeywords(parsed: Record<string, unknown>, contract: RuntimeContract, profile: RuntimeProfile): Record<string, unknown> {
  if (!isPlanIr(parsed) || parsed.handling !== 'handled') return parsed;
  const normalize = (candidate: unknown): unknown => {
    if (!isRecord(candidate) || typeof candidate.object !== 'string' || typeof candidate.method !== 'string' ||
      !Array.isArray(candidate.args) || candidate.args.some(value => typeof value !== 'string') || !isRecord(candidate.keywords) ||
      Object.values(candidate.keywords).some(value => typeof value !== 'string' && typeof value !== 'number')) return candidate;
    const entry = runtimeMethod(contract, candidate.object, candidate.method), allowed = allowedCall(profile, candidate.object, candidate.method);
    const authority = entry?.authority;
    if (!entry || !allowed || !authority || !Object.hasOwn(authority.roles, 'runner_option') || authority.roles.runner_option?.bed_member === true ||
      !authority.effects.some(effect => effect.budget > 0 && effect.roles.includes('runner_option'))) return candidate;
    const supplied = { object: candidate.object, method: candidate.method, args: candidate.args as string[],
      keywords: candidate.keywords as Record<string, string | number> };
    const implicit = new Set(Object.entries(allowed.parameters).filter(([, role]) => role === 'executor_return').map(([name]) => name));
    // A duplicate positional/keyword argument or another unresolved binding cannot be repaired by changing its type.
    if (bindArguments(entry, supplied, '', implicit).problems.length) return candidate;
    let keywords = supplied.keywords;
    for (const [name, value] of Object.entries(supplied.keywords)) {
      if (typeof value !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(value)) continue;
      const formal = entry.parameters.find(parameter => parameter.name === name), declared = authority.parameters[name];
      if (!formal || formal.redacted || (formal.kind !== 'positional_or_keyword' && formal.kind !== 'keyword_only') ||
        allowed.parameters[name] !== 'runner_option' || allowed.unsupplied?.includes(name) ||
        declared?.role !== 'runner_option' || declared.type.declaration.catalog_type !== 'int' || declared.type.address_kind !== undefined) continue;
      const n = Number(value);
      if (!Number.isSafeInteger(n) || String(n) !== value || valueProblem(declared.type, n) !== null) continue;
      if (keywords === supplied.keywords) keywords = { ...keywords };
      keywords[name] = n;
    }
    return keywords === supplied.keywords ? candidate : { ...candidate, keywords };
  };
  const steps = Array.isArray(parsed.steps) ? parsed.steps.map(normalize) : undefined;
  const blocks = Array.isArray(parsed.blocks) ? parsed.blocks.map(block => {
    if (!isRecord(block)) return block;
    const call = normalize(block.call);
    return call === block.call ? block : { ...block, call };
  }) : undefined;
  return { ...parsed, ...(steps === undefined ? {} : { steps }), ...(blocks === undefined ? {} : { blocks }) };
}

/**
 * A binding may name the address of the author that it stands for (author_case_literal). One that the author wrote nowhere, such as the address
 * of a manual example, stands for nothing of the case: it is dropped, the binding keeps its own address, and no replacement is recorded that the
 * check of the plan would refuse. Without the author's texts nothing is known of it, and it stays. One that he did write is taken in his own spelling: the brief of the audit looks for it in his words, and a draft
 * with the letters of an IPv6 address in the other case had its replacement left out there.
 */
function withoutForeignLiterals(parsed: Record<string, unknown>, item: Record<string, unknown> | undefined, record: unknown): Record<string, unknown> {
  const texts = authorTexts(item?.fields);
  if (!isRecord(parsed.address_bindings) || !texts.length) return parsed;
  const written = writtenAddresses(texts), licensed = licensedAddressTexts(record, texts);
  return { ...parsed, address_bindings: Object.fromEntries(Object.entries(parsed.address_bindings).map(([key, spec]) => {
    if (!isRecord(spec) || typeof spec.author_case_literal !== 'string') return [key, spec];
    const { author_case_literal, ...rest } = spec, address = addressKey(author_case_literal.trim()), theirs = address === null ? undefined : written.get(address);
    return [key, theirs !== undefined ? { ...spec, author_case_literal: theirs } : address === null || licensed.has(address) ? spec : rest];
  })) };
}

/** What is wrong with a draft whatever its run is: a text that only the program writes, a literal address of the documentation range, and every place that has not the form of a draft. A place is named once. */
export function formProblems(parsed: Record<string, unknown>): PlanLoweringProblem[] {
  const literals = assertNoLoweredLiterals(parsed), named = new Set(literals.map((row) => row.pointer));
  return [...literals, ...draftProblems(parsed).filter((row) => !named.has(row.pointer))];
}

export function lowerPlanIrRecord(parsed: Record<string, unknown>, params: { run: Record<string, unknown>; item?: Record<string, unknown>; catalog?: LockedTree; late?: RunLate | null; objects?: Readonly<Record<string, unknown>> }): { ok: true; value: LoweredPlanPayload; addresses: Record<string, string> } | { ok: false; problems: PlanLoweringProblem[]; addresses?: Record<string, string> } {
  const form = formProblems(parsed);
  if (form.length) return { ok: false, problems: form };
  const built = buildLoweringContext(params);
  if (!built.ctx || !built.contract || !built.profile) return { ok: false, problems: built.problems };
  const record = recompositionRecordOf(params.item, params.late);
  const normalized = normalizeRunnerOptionKeywords(withoutForeignLiterals(parsed, params.item, record), built.contract, built.profile);
  const { plan, problems } = withDefaults(bindObservationSlots(normalized, record), params.item, record);
  const lowered = lowerPlanIr(plan, built.ctx);
  // What the draft does not say of its checks is told with what the lowering finds, each place once.
  if (problems.length) { const named = new Set(problems.map((row) => row.pointer)); return { ok: false, problems: [...problems, ...(lowered.ok ? [] : lowered.problems.filter((row) => !named.has(row.pointer)))], addresses: lowered.addresses }; }
  return lowered.ok ? { ok: true, value: lowered.payload, addresses: lowered.addresses } : lowered;
}

export async function loadRunLoweringInputs(runDirectory: string, run: Record<string, unknown>): Promise<Readonly<Record<string, unknown>>> {
  return loadRunObjects(runDirectory, run);
}

const parseLockedNodes = (text: string, run: Record<string, unknown>): LockedTree | undefined => {
  const tree = lockedTree(text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown), { run: run.run, root: String(run.root ?? '') });
  return typeof tree === 'string' ? undefined : tree;
};

const PLACES_SHOWN = 3;
/**
 * The refusal of a plan that cannot be lowered. What is wrong with it is said in English alone, for its writer; people are told how much there is and where. The tools
 * that hand plans in tell no writer, so they print the English too (failedHandIn of submit-plans.ts).
 */
export class PlanNotLowered extends CallFailure {
  constructor(file: string, problems: ReadonlyArray<{ pointer?: string; message: string }>) {
    const places = [...new Set(problems.map((p) => p.pointer || '/'))];
    super('invalid_parameters', `自动化用例文件 ${file} 展开不成要提交的格式，有 ${problems.length} 处问题（${places.slice(0, PLACES_SHOWN).join('、')}${places.length > PLACES_SHOWN ? ' 等' : ''}）`, '请修正自动化用例文件后重试',
      inEnglish(`${basename(file)} cannot be lowered: ${problems.map((p) => `${p.pointer || '/'}: ${p.message}`).join('; ')}`, 'Correct the plan at these places'));
  }
}
/** The refusal of a length placeholder, with the plan it stands in. */
export const placeholderRefused = (file: string, error: unknown): CallFailure => new CallFailure('invalid_parameters', `${file}：${error instanceof Error ? error.message : String(error)}`, '请修正自动化用例文件后重试',
  inEnglish(`${basename(file)}: ${englishFact(error)}`, 'Correct the placeholder in the plan'));

export async function lowerIrPlansForSubmit(origin: string, bearer: string, runId: string, items: Record<string, unknown>[], retry?: RetryControl): Promise<void> {
  const rawRun = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await getRetrying(`${origin}/run-export/${runId}/run`, bearer, retry)));
  if (!isRecord(rawRun) || rawRun.schema !== 'run-export@1' || !isRecord(rawRun.run)) throw new CallFailure('invalid_parameters', 'Hub 返回的运行导出不完整，自动化用例展开不成要提交的格式', '重试 submit-plans.ts', inEnglish('Incomplete run export from Hub; cannot lower plan-ir@1', 'Retry submit-plans.ts'));
  const runRecord = rawRun.run, late = await fetchLate(origin, bearer, runId, retry);
  let catalog: LockedTree | undefined;
  try {
    const batch = await fetchBytesRetrying(`${origin}/run-export/${runId}/knowledge`, bearer, KNOWLEDGE_MAX_BYTES, retry);
    if (batch.digest !== null && sha256(batch.bytes) === batch.digest) {
      const nodesEntry = knowledgeFiles(batch.bytes, runId).outputs.find((o) => o.name === 'knowledge/nodes.jsonl');
      if (nodesEntry) catalog = parseLockedNodes(new TextDecoder('utf-8').decode(nodesEntry.bytes), runRecord);
    }
  } catch (error) { if (!(error instanceof HubReplyError && error.status === 404)) throw error; }
  const objects: Record<string, unknown> = {};
  const sourceRefs = new Set((Array.isArray(runRecord.sources) ? runRecord.sources : []).filter(isRecord).map((s) => String(s.reference ?? '')));
  const wanted = new Set<string>();
  const walk = (v: unknown): void => {
    const d = objectRefSha256(v);
    if (d !== null && sourceRefs.has(`src:${d}`)) wanted.add(d);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (isRecord(v)) Object.values(v).forEach(walk);
  };
  walk(runRecord.groups);
  for (const digest of wanted) {
    try {
      const fetched = await fetchBytesRetrying(`${origin}/run-export/${runId}/sources/${digest}`, bearer, MAX_BYTES, retry);
      if (sha256(fetched.bytes) === digest) objects[digest] = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(fetched.bytes));
    } catch { }
  }
  const runItems = Array.isArray(runRecord.items) ? runRecord.items.filter(isRecord) : [];
  for (let i = 0; i < items.length; i++) {
    const raw = items[i]!;
    if (!isPlanIr(raw)) continue;
    let expandedIr: unknown = raw;
    try { expandedIr = expandValue(raw).value; } catch (error) { throw placeholderRefused(String(raw.item), error); }
    if (!isRecord(expandedIr)) continue;
    const item = runItems.find((r) => r.id === expandedIr.item), lowered = lowerPlanIrRecord(expandedIr, { run: runRecord, ...(item ? { item } : {}), catalog, late, objects });
    if (!lowered.ok) throw new PlanNotLowered(String(expandedIr.item), lowered.problems);
    items[i] = lowered.value as unknown as Record<string, unknown>;
  }
}

export async function resolvePlanWithRunDir(parsed: unknown, runDirectory: string, givenRun?: Record<string, unknown>, givenLate?: RunLate | null): Promise<{ ok: true; value: Record<string, unknown>; wasIr: boolean } | { ok: false; problems: PlanLoweringProblem[] }> {
  if (!isPlanIr(parsed)) return { ok: true, value: isRecord(parsed) ? parsed : {}, wasIr: false };
  const literalProblems = assertNoLoweredLiterals(parsed);
  if (parsed.handling === 'skipped') return literalProblems.length ? { ok: false, problems: literalProblems } : { ok: true, value: { item: parsed.item, handling: 'skipped', ...(parsed.reason ? { reason: parsed.reason } : {}) }, wasIr: true };
  const run = givenRun ?? (JSON.parse(await readFile(join(runDirectory, 'run.json'), 'utf8')) as Record<string, unknown>);
  const late = givenLate !== undefined ? givenLate : readLateFile(runDirectory, typeof run.run === 'string' ? run.run : undefined);
  let catalog: LockedTree | undefined;
  try { catalog = parseLockedNodes(await readFile(join(runDirectory, 'knowledge', 'nodes.jsonl'), 'utf8'), run); } catch { }
  const objects = await loadRunLoweringInputs(runDirectory, run), item = (Array.isArray(run.items) ? run.items : []).find((r) => isRecord(r) && r.id === parsed.item) as Record<string, unknown> | undefined;
  const lowered = lowerPlanIrRecord(parsed, { run, item, catalog, late, objects });
  return lowered.ok ? { ok: true, value: lowered.value as unknown as Record<string, unknown>, wasIr: true } : lowered;
}

/**
 * The checks the executor of a run carries out, by the op that a draft gives them, and the relations it tells between two kept outputs. Without an op the text is found. cells: it takes a cell out of a kept output, and a later command can have it.
 * lacks: the kinds of checks that a plan can name, an op or a relation, and that this executor carries out nowhere, by its contract and its profile alone.
 */
export interface RunChecks { steps: string[]; blocks: string[]; relations: string[]; cells?: boolean; lacks?: string[] }
export async function checksOfRun(runDirectory: string): Promise<RunChecks | null> {
  try {
    const run: unknown = JSON.parse(await readFile(join(runDirectory, 'run.json'), 'utf8'));
    if (!isRecord(run)) return null;
    const inputs = resolveGroupInputs(run, await loadRunLoweringInputs(runDirectory, run));
    if (!inputs) return null;
    const model = (inputs.profile.block_model === true && runtimeBlocks(inputs.contract)) || {}, able = blockChecks(model, foundTimes(inputs.contract), inputs.profile.allowed);
    const cells = model.capture_registers === true && model.cell_inputs === true && (Array.isArray(model.cell_methods) ? model.cell_methods : []).some((row: unknown) => isRecord(row) && inputs.profile.allowed.some((call) => call.object === row.object && call.method === row.method));
    // A run that an earlier version of the pack opened froze a schema of the plan that has no place for a count, or for a range, in expects.
    const frozen = ['slots', 'schema', 'properties', 'plan', 'items', 'properties', 'data', 'properties', 'expects', 'items', 'properties'].reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), run), has = (field: string): boolean => isRecord(frozen) && field in frozen, taken = (op: string): boolean => !isNumberOp(op) || has('min');
    const steps = stepOps(inputs.contract, inputs.profile), runs = new Set([...steps, ...able.literal.map((row) => row.op), ...able.relations]);
    return { steps: steps.filter((op) => taken(op) && (op !== 'found_times' || has('count'))), blocks: able.literal.map((row) => row.op).filter(taken), relations: able.relations, cells, lacks: [...STEP_OPS, ...CHECKS.relations].filter((kind) => !runs.has(kind)) };
  } catch { return null; }
}
