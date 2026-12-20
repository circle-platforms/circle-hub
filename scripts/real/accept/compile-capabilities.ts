// Offline only. Read one or more directories made by case-compile download-run. Optional --maps
// directories are outputs of export-build-inputs. Only a locked case entry can attach an extra map.
// The report describes frozen declarations, never an authorization to dispatch or a device result.
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { CatalogEntry } from '../../../contracts/src/tables.ts';
import { parseReference, treeReference } from '../../../hub/refs/api.ts';
import { kityminderParser } from '../../../packs/skill/mindmap-format/functions/kityminder.ts';
import { readMindmapCases } from '../../../packs/workflow/case-compile/functions/generated/skills/mindmap-format/case-structure/index.ts';
import { commandIdentity, commandLines, compileGrammar, parseCommand, type CommandDefinition } from '../../../packs/workflow/case-compile/functions/generated/skills/command-tools/command-check/grammar.ts';
import { readCommandPolicy, within } from '../../../packs/workflow/case-compile/functions/generated/skills/command-tools/command-check/command-policy.ts';
import { lockedTree } from '../../../packs/workflow/case-compile/functions/generated/skills/command-tools/command-check/catalog-selection.ts';
import { parseRuntimeContract, runtimeMethod, scopeAllows } from '../../../packs/workflow/case-compile/functions/runtime-contract.ts';
import { identityKey, identityOf } from '../../../packs/workflow/case-compile/functions/typed-contract.ts';
import { parseManifest } from '../../../packs/workflow/case-compile/functions/manifest.ts';
import { bookingProblem, parseProfile, templateProblem } from '../../../packs/workflow/case-compile/functions/profile.ts';
import { runtimeBlocks } from '../../../packs/workflow/case-compile/functions/block-runtime.ts';
import { cellMethod, cellSelectionPolicy } from '../../../packs/workflow/case-compile/functions/cell-method.ts';
import { executionContextsOf, sameContext, type ExecutionScope } from '../../../packs/workflow/case-compile/functions/execution-context.ts';
import { accessRefusal, deviceMethodRefusal } from '../../../packs/workflow/case-compile/functions/plan-commands.ts';
import { readSourceManifest } from '../../../packs/workflow/case-compile/functions/source-materials.ts';
import { canonicalJson } from '../../../packs/workflow/case-compile/functions/canonical-json.ts';
import { isRecord } from '../../../packs/workflow/case-compile/functions/text.ts';

type Row = Record<string, unknown>;
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const digest = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/u.test(value);
const named = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const json = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
function check(ok: unknown): asserts ok { if (!ok) throw new Error(); }

async function bytes(dir: string, file: string): Promise<Buffer> {
  const parts = file.split('/');
  check(parts.every(p => p && p !== '.' && p !== '..' && !p.includes('\\')));
  for (const piece of parts.slice(0, -1)) {
    dir = join(dir, piece);
    check((await lstat(dir)).isDirectory());
  }
  const path = join(dir, parts.at(-1)!);
  check((await lstat(path)).isFile());
  return readFile(path);
}

interface IndexedCase { source: string; ids: Set<string | null>; modules: Set<string | null> }
function directory(rows: unknown[], run: Row, index: unknown) {
  const head = rows[0];
  check(isRecord(head) && digest(run.root) && isRecord(index));
  const compositions = new Set((Array.isArray(run.target_basis) ? run.target_basis : []).flatMap(c => {
    const d = c?.statement?.data;
    return d?.root === run.root && digest(d.composition) ? [d.composition] : [];
  }));
  check(compositions.size === 1 && compositions.has(head.composition) && index.composition === head.composition);
  const tree = lockedTree(rows, { run: run.run, root: run.root });
  check(typeof tree !== 'string' && tree.nodes.size === head.nodes && index.nodes === head.nodes && index.run === run.run && index.root === run.root);
  const cases = new Map<string, IndexedCase>(), definitions: CommandDefinition[] = [], commands: CatalogEntry[] = [];
  let entries = 0, invalidCaseEntries = 0, invalidCommands = 0;
  for (const [path, node] of tree.nodes) {
    check(node.reference === treeReference(run.root, path));
    for (const entry of node.entries) {
      entries++;
      check(isRecord(entry) && digest(entry.entry) && entry.reference === treeReference(run.root, path, entry.entry));
      const d = entry.data;
      if (entry.kind === 'case') {
        if (!isRecord(d) || !digest(d.source_sha256) || !named(d.case_location)) { invalidCaseEntries++; continue; }
        let ref;
        try { ref = parseReference(d.case_location); } catch { invalidCaseEntries++; continue; }
        if (ref.scheme !== 'src' || ref.sha256 !== d.source_sha256 || ref.parser !== 'kityminder@1' || !ref.selector || ref.range) { invalidCaseEntries++; continue; }
        const row = cases.get(d.case_location) ?? { source: d.source_sha256, ids: new Set<string | null>(), modules: new Set<string | null>() };
        row.ids.add(named(d.autoid) ? d.autoid : null);
        row.modules.add(named(d.module) ? d.module : null);
        cases.set(d.case_location, row);
      }
      if (entry.kind !== 'definition' || !path.startsWith('/commands/') || !isRecord(d) || d.form === 'signature') continue;
      const read = CatalogEntry.safeParse({ words: d.words, signatures: d.signatures, reference: entry.reference });
      if (!read.success || path !== '/commands/' + read.data.words.map(encodeURIComponent).join('/')) { invalidCommands++; continue; }
      commands.push(read.data);
      definitions.push({ path, words: read.data.words, signatures: read.data.signatures });
    }
  }
  check(head.entries === entries && index.entries === entries);
  const grammar = compileGrammar(definitions);
  const byPath = Map.groupBy(definitions, row => row.path);
  return { composition: String(head.composition), cases, grammar, byPath, catalog: { root: run.root, entries: commands, complete: false }, invalidCaseEntries, invalidCommands };
}

function environment(run: Row, contractValue: unknown, inventory: unknown, profileValue: unknown) {
  const contractRead = parseRuntimeContract(contractValue), beds = parseManifest(inventory);
  if (!contractRead.ok || !beds.ok || !isRecord(profileValue)) return null;
  const contract = contractRead.contract;
  const read = parseProfile(profileValue, contract, beds.beds);
  const group = Array.isArray(run.groups) && run.groups.find(g => g.kind === 'case-compile');
  if (!read.ok || !group || group.bed !== read.profile.bed || bookingProblem(profileValue, group.leases) || templateProblem(profileValue)) return null;
  const profile = read.profile;
  const device = profile.allowed.filter(c => Object.values(c.parameters).includes('device_cli') &&
    profile.seats.some(s => s.object === c.object) && runtimeMethod(contract, c.object, c.method)?.authority && !deviceMethodRefusal(contract, profile, c.object, c.method));
  const cellDeclarations = runtimeBlocks(contract)?.cell_methods;
  let cellCandidates = 0, cellOpen = 0, cellUnclassified = 0, cellConflicts = 0;
  if (profile.block_model) for (const { object, method } of contract.enabled) {
    const call = cellMethod(contract, object, method);
    if (!call || !cellSelectionPolicy(contract, object, method) || !profile.seats.some(s => s.object === object)) continue;
    const allowed = profile.allowed.find(a => a.object === object && a.method === method);
    const unopened = Array.isArray(profileValue.unopened) && profileValue.unopened.some(a => isRecord(a) && a.object === object && a.method === method);
    if (allowed) {
      if (unopened || !Object.entries(call.parameters).every(([name, role]) => allowed.parameters[name] === role)) cellConflicts++;
      else cellOpen++;
    } else if (unopened) cellCandidates++;
    else cellUnclassified++;
  }
  return { contract, profile, device, summary: { synthetic: profile.synthetic, seats: profile.seats.length,
    enabled_methods: contract.enabled.length, allowed_methods: profile.allowed.length, device_methods: device.length,
    managed_sessions: profile.execution_contexts?.length ?? 0, cell_method_declarations: Array.isArray(cellDeclarations) ? cellDeclarations.length : null,
    cell_methods_open: cellOpen, cell_methods_unopened_candidates: cellCandidates,
    cell_methods_unclassified_candidates: cellUnclassified, cell_method_conflicts: cellConflicts } };
}

/**
 * The positions the frozen policy declares as holding a password (command_policy.credentials). The compile no longer reads them (the owner's answer of 2026-12-20, item 8: a command
 * with a password parameter is neither refused nor rewritten), so a line that carries one is counted in credential_lines as a fact of the declaration and, like every other line,
 * either as a method candidate or as a line without method evidence.
 */
function declaredCredentials(policy: unknown): Array<{ command_prefix: string; parameter: number }> {
  const rows = isRecord(policy) && Array.isArray(policy.credentials) ? policy.credentials : [];
  return rows.flatMap(row => isRecord(row) && typeof row.command_prefix === 'string' && typeof row.parameter === 'number' && Number.isSafeInteger(row.parameter) ? [{ command_prefix: row.command_prefix, parameter: row.parameter }] : []);
}
async function load(dir: string) {
  check((await lstat(dir)).isDirectory());
  const raw = await bytes(dir, 'run.json'), run = json(raw);
  check(isRecord(run) && named(run.run) && named(run.product) && named(run.build) && named(run.version) && digest(run.root) &&
    named(run.pack) && run.pack.startsWith('case-compile@') && Array.isArray(run.sources) && Array.isArray(run.items));
  const basis = Array.isArray(run.target_basis) ? run.target_basis : [];
  for (const name of ['product', 'version', 'build']) {
    const claims = basis.filter(row => row?.statement?.data?.field === name);
    check(claims.length === 1 && claims[0].qualifier?.epistemic === 'verified' && claims[0].validity?.status === 'valid');
    const target = claims[0].statement.data;
    check(target.value === run[name]);
    if (name === 'build') check(target.line === run.version && target.root === run.root && digest(target.composition));
  }
  const manifest = await readSourceManifest(dir), sources: Row[] = run.sources;
  async function source(slot: string) {
    const bound = sources.filter(r => r.slot === slot), matching = manifest.filter(m => m.slot === slot);
    check(bound.length === 1 && matching.length === 1);
    const m = matching[0];
    check(digest(m.sha256) && bound[0].reference === 'src:' + m.sha256 && m.reference === bound[0].reference);
    const content = m.file ? await bytes(dir, m.file) : null;
    check(!content || hash(content) === m.sha256);
    return { digest: m.sha256, content };
  }
  const subject = await source('subject'), contract = await source('contract'), inventory = await source('inventory'), profile = await source('profile');
  const env = contract.content && inventory.content && profile.content ? environment(run, json(contract.content), json(inventory.content), json(profile.content)) : null;
  let tree: ReturnType<typeof directory> | null = null;
  let knowledge: string | null = null, knowledgeFile: string | null = null;
  if ((await readdir(dir)).includes('knowledge')) {
    const index = json(await bytes(dir, 'knowledge/index.json')), nodes = await bytes(dir, 'knowledge/nodes.jsonl');
    check(isRecord(index) && digest(index.sha256) && hash(nodes) === index.sha256);
    knowledgeFile = index.sha256;
    const lines = new TextDecoder('utf-8', { fatal: true }).decode(nodes).split(/\r?\n/).filter(Boolean);
    tree = directory(lines.map(line => JSON.parse(line)), run, index);
    knowledge = hash(lines.slice(1).join('\n'));
  }
  const policy = readCommandPolicy(run.command_policy);
  const declared = isRecord(run.parameters) ? run.parameters.case_rule : undefined;
  check(declared === undefined || declared === 'tagged' || declared === 'marked');
  const rule = declared ?? 'marked';
  const bindings = { case_rule_sha256: hash(rule), workflow_sha256: digest(run.pack_digest) ? run.pack_digest : null, product_sha256: hash(run.product), version_sha256: hash(run.version), build_sha256: hash(run.build), root: run.root,
    composition: tree?.composition ?? null, knowledge_body_sha256: knowledge, contract_sha256: contract.digest, inventory_sha256: inventory.digest, profile_sha256: profile.digest,
    runtime_identity: env?.contract.pinned.identity ?? null, policy_sha256: policy && hash(JSON.stringify(policy)) };
  return { run, runDigest: hash(raw), knowledgeFile, subject, tree, env, policy, credentials: declaredCredentials(run.command_policy), rule, bindings } as const;
}

type Snapshot = Awaited<ReturnType<typeof load>>;
function command(tree: NonNullable<Snapshot['tree']>, line: string) {
  const path = parseCommand(tree.grammar, line);
  return path ? identityOf(commandIdentity({ ...tree.grammar, definitions: tree.byPath.get(path) }, line)) : null;
}
function candidate(snapshot: Snapshot, identity: NonNullable<ReturnType<typeof command>>, scope: ExecutionScope | null | undefined) {
  const { env, policy, tree } = snapshot;
  if (!tree || !env || !policy || scope === null || tree.invalidCommands) return false;
  const parts = scope === undefined ? [] : Array.isArray(scope) ? scope : [scope];
  return env.device.some(c => {
    if (parts.length ? !parts.some(part => env.profile.execution_contexts?.some(s => s.object === c.object && s.method === c.method && sameContext(s, part)))
        : c.parameters.context === 'execution_context') return false;
    if (accessRefusal(env.contract, env.profile, tree.catalog, identity, c.object, c.method)) return false;
    return runtimeMethod(env.contract, c.object, c.method)?.authority?.effects.some(effect =>
      scopeAllows(env.contract, effect, identity.path) && (!effect.commands || effect.commands.some(i => identityKey(i) === identityKey(identity))));
  });
}

const counters = () => ({
  cases: 0, selected: 0, excluded: 0, missing_autoid: 0, duplicate_autoid: 0, malformed_autoid: 0, incomplete_structure: 0,
  context_undeclared: 0, context_conflict: 0, context_matched: 0, context_no_matching_session: 0, context_unknown: 0,
  action_lines: 0, exact_command_lines: 0, credential_lines: 0, method_candidates: 0, no_method_evidence: 0, unknown_action_lines: 0,
});
type Counts = ReturnType<typeof counters>;
function add(to: Counts, from: Counts) { for (const k of Object.keys(from) as (keyof Counts)[]) to[k] += from[k]; }
function bucket() { return { counts: counters(), ids: new Set<string>() }; }
function include(group: ReturnType<typeof bucket>, id: string | null, counts: Counts) {
  add(group.counts, counts);
  if (id) group.ids.add(id);
}
interface OriginalId {
  documents: Set<string>; locations: Set<string>; forms: Set<string>; modules: Set<string>;
  missingModule: boolean; conflictingModule: boolean; valid: boolean; profileUnknown: boolean;
  duplicateInDocument: boolean; eligible: boolean; selected: boolean;
}

function productInventory() {
  return { subjects: new Set<string>(), documents: new Set<string>(), locations: new Map<string, string | null>(),
    ids: new Map<string, OriginalId>(), directories: 0, snapshotCases: 0 };
}
type ProductInventory = ReturnType<typeof productInventory>;

// A source can be locked by many runs. A changed path or authored subtree for one autoid
// is a different observed form, not a second case or a claim that two tests mean the same thing.
function recordId(product: ProductInventory, id: string, source: string, location: string, form: string,
  counts: Counts, module: string | null, conflictingModule: boolean, valid: boolean | null, eligible: boolean) {
  const seen = product.ids.get(id) ?? {
    documents: new Set<string>(), locations: new Set<string>(), forms: new Set<string>(), modules: new Set<string>(),
    missingModule: false, conflictingModule: false, valid: false, profileUnknown: false,
    duplicateInDocument: false, eligible: false, selected: false,
  };
  seen.documents.add(source);
  seen.locations.add(location);
  seen.forms.add(form);
  if (module !== null) seen.modules.add(module);
  else if (conflictingModule) seen.conflictingModule = true;
  else seen.missingModule = true;
  seen.valid ||= valid === true;
  seen.profileUnknown ||= valid === null;
  seen.duplicateInDocument ||= counts.duplicate_autoid > 0;
  seen.eligible ||= eligible;
  seen.selected ||= valid === true && counts.selected > 0;
  product.ids.set(id, seen);
}

function productSummary(product_sha256: string, product: ProductInventory) {
  const ids = [...product.ids.values()];
  const valid = ids.filter(row => row.valid);
  const unambiguous = valid.filter(row => row.forms.size === 1 && !row.duplicateInDocument);
  const modules = new Map<string, number>();
  let missing = 0, conflicts = 0;
  for (const row of valid) {
    if (row.conflictingModule || row.modules.size > 1) conflicts++;
    else if (row.missingModule || row.modules.size === 0) missing++;
    else {
      const [id] = row.modules;
      modules.set(id, (modules.get(id) ?? 0) + 1);
    }
  }
  // A ceiling on the supplied, decoded input. It says nothing about execution or delivery.
  const undetermined = ids.filter(row => !row.valid && row.profileUnknown).length;
  const upper = Math.min(100, valid.length + undetermined);
  const mapped = [...product.locations.values()].filter(module => module !== null).length;
  return { product_sha256, input_directories: product.directories, distinct_subjects: product.subjects.size,
    repeated_subjects: product.directories - product.subjects.size, distinct_documents: product.documents.size,
    distinct_case_locations: product.locations.size, repeated_snapshot_cases: product.snapshotCases - product.locations.size,
    case_locations_with_module: mapped, case_locations_without_unique_module: product.locations.size - mapped,
    distinct_autoids: ids.length, autoids_in_multiple_documents: ids.filter(row => row.documents.size > 1).length,
    duplicate_autoids_within_document: ids.filter(row => row.duplicateInDocument).length,
    repeated_autoids: ids.filter(row => row.locations.size > 1).length,
    conflicting_autoids: ids.filter(row => row.forms.size > 1).length,
    valid_unique_autoids: valid.length, unknown_autoid_validity: undetermined,
    valid_autoids_without_conflicts: unambiguous.length,
    valid_selected_autoids: valid.filter(row => row.selected).length,
    unambiguous_eligible_autoids: unambiguous.filter(row => row.eligible).length,
    target_100_input_upper_bound: upper, target_100_input_shortfall: 100 - upper,
    target_100_known_valid_ceiling: Math.min(100, valid.length),
    valid_autoids_with_module: valid.length - missing - conflicts,
    valid_autoids_missing_module: missing, valid_autoids_conflicting_module: conflicts,
    modules: [...modules].map(([module_sha256, unique_cases]) => ({ module_sha256, unique_cases }))
      .sort((a, b) => a.module_sha256.localeCompare(b.module_sha256)) };
}

function summarize(snapshot: Snapshot, selected: Set<string>, docs: Map<string, Uint8Array>, product: ProductInventory) {
  const { tree, env } = snapshot;
  const total = bucket(), modules = new Map<string, ReturnType<typeof bucket>>(), paths = new Map<string, ReturnType<typeof bucket>>();
  const unresolved = new Set(tree?.cases.keys()), matchedPaths = new Set<string>();
  let missingModule = 0, conflictingModule = 0, mismatchedIndex = 0, unclassified = 0, selectedMatched = 0, unreadableMaps = 0;
  for (const [sha, bytes] of docs) {
    let model, report;
    try {
      model = kityminderParser.parse(bytes).model;
      report = readMindmapCases({ model, sha256: sha, rule: snapshot.rule, autoid_pattern: env?.profile.workbook.autoid_pattern });
    } catch { unreadableMaps++; continue; }
    product.documents.add(sha);
    const inRule = new Set(report.cases.map(row => row.node));
    const contextOf = executionContextsOf(model);
    const subtree = (i: number): unknown => {
      const node = model.nodes[i];
      return [node.data, node.extra, node.children.map(subtree)];
    };
    unclassified += report.problems.filter(row => row.code === 'leaf_unclassified').length;
    const duplicates = new Set(report.duplicate_autoids), malformed = new Set(report.malformed_autoids.map(row => row.selector));
    for (const c of report.structure.cases) {
      const n = counters(), id = c.autoid, location = 'src:' + sha + '/kityminder@1/' + c.selector;
      product.snapshotCases++;
      const indexed = tree?.cases.get(location);
      const context = contextOf(c.node);
      n.cases++;
      if (id && selected.has(JSON.stringify([location, id]))) { n.selected++; selectedMatched++; }
      if (c.excluded.length) n.excluded++;
      if (c.missing.length) n.incomplete_structure++;
      if (malformed.has(c.selector)) n.malformed_autoid++;
      if (!id) n.missing_autoid++;
      else if (duplicates.has(id)) n.duplicate_autoid++;
      if (context.execution_context === undefined) n.context_undeclared++;
      else if (!context.execution_context) n.context_conflict++;
      else if (!env) n.context_unknown++;
      else if ((Array.isArray(context.execution_context) ? context.execution_context : [context.execution_context]).every(part => env.profile.execution_contexts?.some(s => sameContext(s, part)))) n.context_matched++;
      else n.context_no_matching_session++;
      for (const atom of c.atoms) if (atom.kind === 'action') for (const { text } of commandLines(atom.text)) {
        if (!text) continue;
        n.action_lines++;
        const exact = tree && command(tree, text);
        if (!exact) { n.unknown_action_lines++; continue; }
        n.exact_command_lines++;
        matchedPaths.add(exact.path);
        if (snapshot.credentials.some(row => within(exact.path, row.command_prefix) && exact.parameters.some(parameter => parameter.position === row.parameter))) n.credential_lines++;
        if (candidate(snapshot, exact, context.execution_context)) n.method_candidates++;
        else n.no_method_evidence++;
      }
      const ancestors = [];
      for (let i = model.nodes[c.node].parent; i !== null; i = model.nodes[i].parent) ancestors.unshift(model.nodes[i].text);
      const path = hash(JSON.stringify(ancestors));
      const pathGroup = paths.get(path) ?? bucket();
      paths.set(path, pathGroup);
      include(pathGroup, id, n);
      let moduleDigest: string | null = null, moduleConflict = false;
      if (indexed && (!id || indexed.ids.size !== 1 || !indexed.ids.has(id))) mismatchedIndex++;
      else if (indexed) {
        unresolved.delete(location);
        const [module] = indexed.modules;
        if (indexed.modules.size !== 1) { conflictingModule++; moduleConflict = true; }
        else if (module) {
          moduleDigest = hash(module);
          const group = modules.get(module) ?? bucket();
          modules.set(module, group);
          include(group, id, n);
        } else missingModule++;
      } else missingModule++;
      const previous = product.locations.get(location);
      product.locations.set(location, previous !== undefined && previous !== moduleDigest ? null : moduleDigest);
      if (id) {
        const selectable = inRule.has(c.node) && !c.excluded.length && !duplicates.has(id) && report.imprecise_autoids.length === 0;
        const valid = !selectable ? false : env ? !malformed.has(c.selector) : null;
        const form = hash(canonicalJson([ancestors, context, subtree(c.node)]));
        recordId(product, id, sha, location, form, n, moduleDigest, moduleConflict, valid, valid === true && c.eligible);
      }
      include(total, id, n);
    }
  }
  const indexedOnly = new Map<string, number>();
  for (const key of unresolved) {
    const row = tree!.cases.get(key)!;
    const [module] = row.modules;
    if (row.modules.size === 1 && module) { modules.set(module, modules.get(module) ?? bucket()); indexedOnly.set(module, (indexedOnly.get(module) ?? 0) + 1); }
  }
  const rows = (group: ReturnType<typeof bucket>) => ({ ...group.counts, unique_cases: group.ids.size });
  return { ...snapshot.bindings, ...rows(total), environment: env?.summary ?? null,
    documents: docs.size, source_sha256: [...docs.keys()].sort(), unreadable_maps: unreadableMaps, unmatched_selected: selected.size - selectedMatched, unclassified_nodes: unclassified,
    missing_module: missingModule, conflicting_module: conflictingModule, mismatched_index: mismatchedIndex,
    indexed_cases: tree?.cases.size ?? null, invalid_case_entries: tree?.invalidCaseEntries ?? null, unmatched_indexed_cases: tree ? unresolved.size : null,
    catalog_commands: tree?.byPath.size ?? null, invalid_commands: tree?.invalidCommands ?? null, matched_commands: tree ? matchedPaths.size : null,
    modules: [...modules].map(([name, group]) => ({ module_sha256: hash(name), ...rows(group), unmatched_entries: indexedOnly.get(name) ?? 0 })),
    author_paths: [...paths].map(([path_sha256, group]) => ({ path_sha256, ...rows(group) })) };
}

/** One count per document and source selector in each distinct frozen environment, even across retried or scoped runs. */
export async function compileCapabilities(dirs: string[], maps: string[] = []) {
  const originals = new Map<string, { dir: string; file: string }>(), linked = new Set<string>();
  for (const dir of maps) {
    check((await lstat(dir)).isDirectory());
    for (const file of await readdir(dir)) if (/^map-[1-9][0-9]*\.json$/u.test(file)) {
      const data = await bytes(dir, file);
      originals.set(hash(data), { dir, file });
    }
  }
  const groups = new Map<string, { snapshot: Snapshot; docs: Map<string, Uint8Array>; selected: Set<string>; runs: Set<string>; knowledgeFiles: Set<string> }>();
  const products = new Map<string, ProductInventory>();
  let invalid = 0, withheld = 0;
  for (const dir of dirs) {
    try {
      const snapshot = await load(dir);
      const key = JSON.stringify(snapshot.bindings);
      const group = groups.get(key) ?? { snapshot, docs: new Map<string, Uint8Array>(), selected: new Set<string>(), runs: new Set<string>(), knowledgeFiles: new Set<string>() };
      const { run, subject } = snapshot;
      const items = (run.items as Row[]).map(row => {
        check(named(row.location) && isRecord(row.fields) && named(row.fields.autoid));
        return JSON.stringify([row.location, row.fields.autoid]);
      });
      const product = products.get(snapshot.bindings.product_sha256) ?? productInventory();
      product.directories++;
      product.subjects.add(subject.digest);
      products.set(snapshot.bindings.product_sha256, product);
      if (!subject.content) withheld++;
      else group.docs.set(subject.digest, subject.content);
      for (const id of items) group.selected.add(id);
      group.runs.add(snapshot.runDigest);
      if (snapshot.knowledgeFile) group.knowledgeFiles.add(snapshot.knowledgeFile);
      groups.set(key, group);
    } catch { invalid++; }
  }
  const snapshots = [];
  for (const { snapshot, docs, selected, runs, knowledgeFiles } of groups.values()) {
    for (const c of snapshot.tree?.cases.values() ?? []) {
      const source = originals.get(c.source);
      if (source) {
        if (!docs.has(c.source)) {
          const data = await bytes(source.dir, source.file);
          check(hash(data) === c.source);
          docs.set(c.source, data);
        }
        linked.add(c.source);
      }
    }
    snapshots.push({ run_sha256: [...runs].sort(), knowledge_sha256: [...knowledgeFiles].sort(), ...summarize(snapshot, selected, docs, products.get(snapshot.bindings.product_sha256)!) });
  }
  return { input_directories: dirs.length, invalid_directories: invalid, withheld_subjects: withheld,
    unlinked_maps: originals.size - linked.size, snapshots,
    products: [...products].map(([product, inventory]) => productSummary(product, inventory))
      .sort((a, b) => a.product_sha256.localeCompare(b.product_sha256)) };
}

if (import.meta.main) {
  const args = process.argv.slice(2), dirs: string[] = [], maps: string[] = [];
  try {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--maps') { check(named(args[i + 1])); maps.push(args[++i]); }
      else { check(!args[i].startsWith('-')); dirs.push(args[i]); }
    }
    check(dirs.length);
    const report = await compileCapabilities(dirs, maps);
    process.stdout.write(JSON.stringify(report) + '\n');
    if (report.invalid_directories || report.withheld_subjects || report.unlinked_maps || report.snapshots.some(row => !row.environment || !row.knowledge_sha256.length || row.unmatched_selected || row.unreadable_maps)) process.exitCode = 1;
  } catch {
    process.stderr.write('缺少可检查的编译导出目录。用法 node scripts/real/accept/compile-capabilities.ts [--maps 原件目录] 计划运行目录...\n');
    process.exitCode = 2;
  }
}
