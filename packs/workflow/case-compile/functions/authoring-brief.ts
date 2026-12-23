import { criterionTakes, type Certification } from './runner-version.ts';
import { actorFromPlan, sameContext, unnamedSegment } from './execution-context.ts';
import { matchesClaim, requiredContext, type ManagedSession } from './managed-sessions.ts';
import { isLegacyRoute } from './partition-route.ts';
import type { ResponderService, RuntimeProfile } from './profile.ts';
import { recompositionOf, recompositionRecordOf } from './late.ts';
import { createHash } from 'node:crypto';
import type { BedFacts } from './bed.ts';
import type { RunnerCleanup } from './runtime-contract.ts';
import { canonicalJson } from './canonical-json.ts';
import { selectedCatalog, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { isGlobalOnlyCommand, pathSegments, within, type CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import { entryLines, nodeLines } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { readValueDomainClaims, type ValueDomainClaim } from './generated/skills/command-tools/command-check/value-domain.ts';
import {
  analyzeRoundHistory,
  consecutiveRepeatedGateCodes,
  INLINE_TAIL_CHARS,
  MAX_ANOMALY_LINES,
  renderPriorRoundsMarkdown,
  type PriorAttributionItem,
  type PriorRoundRecord,
  type StreakAnalysis,
} from './rework-history.ts';
import { MAX_ROUNDS } from './delivery.ts';
import { scriptGuideLines, type ScriptGuide } from './script-method.ts';
import { isRecord, wrapProseLine, CallFailure } from './text.ts';
import { SCOPE_RULINGS_ORIGIN } from './scope.ts';

export interface BriefNode { path: string; children: Array<{ name: string; path: string }>; entries: Array<{ kind?: string; statement: string; reference: string; applicability?: string; fragments?: string[]; under?: string; unsettled?: string; parameter?: { commands: string[]; name: string }; data?: Record<string, unknown> }> }
export interface BriefPolicy { inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives: string[][]; read_only: string[]; configuration_access?: string[]; global_only_prefixes?: string[]; global_only_sections?: string[][] }
export interface BriefParameter { name: string; statement: string; reference: string }
export interface BriefKnowledge { root: string; nodes: Map<string, BriefNode>; lines: Map<string, { file: string; line: number; count: number }>; parameters?: Map<string, BriefParameter[]>; valueDomains?: readonly unknown[] }

/** The rows of the manual on the parameters of each command, a text once: a manual repeats a row beneath every heading of a command. */
export function parameterRows(nodes: Iterable<BriefNode>): Map<string, BriefParameter[]> {
  const out = new Map<string, BriefParameter[]>();
  for (const node of nodes) for (const entry of node.entries) {
    if (!entry.parameter) continue;
    for (const command of entry.parameter.commands) {
      const rows = out.get(command) ?? [];
      if (!rows.some((row) => row.statement === entry.statement)) rows.push({ name: entry.parameter.name, statement: entry.statement, reference: entry.reference });
      out.set(command, rows);
    }
  }
  return out;
}

const COMMANDS = '/commands';
const SIBLINGS = 8, QUOTED_BYTES = 3000, QUOTED_BLOCKS = 4;

const segments = (path: string): string[] => path.split('/').slice(1);
const decoded = (segment: string): string => { try { return decodeURIComponent(segment); } catch { return segment; } };
export const canonicalPath = (path: string): string => '/' + segments(path).map((segment) => encodeURIComponent(decoded(segment))).join('/');
const words = (path: string): string => segments(path).slice(1).map(decoded).join(' ');

const WHOLE = /^tree:([0-9a-f]{64})(\/[^@]*)(?:@[0-9a-f]{64})?$/;
const QUOTED = /tree:([0-9a-f]{64})(\/[^@\s"]+)@[0-9a-f]{64}/g;
export function referencedPaths(value: unknown, root: string): string[] {
  const found = new Set<string>();
  const visit = (current: unknown): void => {
    if (typeof current === 'string') {
      const whole = WHOLE.exec(current);
      if (whole) { if (whole[1] === root) found.add(canonicalPath(whole[2])); return; }
      for (const match of current.matchAll(QUOTED)) if (match[1] === root) found.add(canonicalPath(match[2]));
    } else if (Array.isArray(current)) current.forEach(visit);
    else if (isRecord(current)) Object.values(current).forEach(visit);
  };
  visit(value);
  return [...found];
}

export function commandPath(knowledge: BriefKnowledge, line: string): string | null {
  const top = knowledge.nodes.get(COMMANDS);
  if (!top) return null;
  let node: BriefNode = top;
  for (const token of line.trim().split(/\s+/)) {
    const child: { name: string; path: string } | undefined = node.children.find((candidate) => candidate.name === token);
    const next: BriefNode | undefined = child ? knowledge.nodes.get(canonicalPath(child.path)) : undefined;
    if (!next) break;
    node = next;
  }
  return node.entries.length && node !== top ? canonicalPath(node.path) : null;
}

export function inverseOf(policy: BriefPolicy, path: string): { path: string; rule: BriefPolicy['inverse_rules'][number] } | null {
  const matches = policy.inverse_rules.filter((rule) => within(path, canonicalPath(rule.source_prefix))).sort((a, b) => segments(b.source_prefix).length - segments(a.source_prefix).length);
  const rule = matches[0];
  if (!rule || (matches[1] && canonicalPath(matches[1].source_prefix) === canonicalPath(rule.source_prefix))) return null;
  return { path: canonicalPath(rule.inverse_prefix) + path.slice(canonicalPath(rule.source_prefix).length), rule };
}

export function pairedSibling(policy: BriefPolicy, knowledge: BriefKnowledge, path: string): { pair: string[]; node: BriefNode } | null {
  const parts = segments(path), leaf = decoded(parts.at(-1) ?? '');
  const pair = policy.inverse_alternatives.find((members) => members.length === 2 && members.includes(leaf));
  if (!pair) return null;
  const node = knowledge.nodes.get(canonicalPath('/' + [...parts.slice(0, -1), pair[0] === leaf ? pair[1] : pair[0]].join('/')));
  return node?.entries.length ? { pair, node } : null;
}

export function policyOf(value: unknown): BriefPolicy | null {
  if (!isRecord(value) || value.schema !== 'command-policy@1' || !Array.isArray(value.inverse_rules) || !Array.isArray(value.read_only)) return null;
  const rules = value.inverse_rules.filter(isRecord).filter((rule) => typeof rule.source_prefix === 'string' && typeof rule.inverse_prefix === 'string')
    .map((rule) => ({ source_prefix: rule.source_prefix as string, inverse_prefix: rule.inverse_prefix as string, ...(typeof rule.leading_parameters === 'number' ? { leading_parameters: rule.leading_parameters } : {}) }));
  const pairs = Array.isArray(value.inverse_alternatives) ? value.inverse_alternatives.filter((pair): pair is string[] => Array.isArray(pair) && pair.every((member) => typeof member === 'string')) : [];
  const levels = Array.isArray(value.configuration_access) ? value.configuration_access.filter((level): level is string => typeof level === 'string') : null;
  const globalOnlyPrefixes = Array.isArray(value.global_only_prefixes)
    ? value.global_only_prefixes.filter((prefix): prefix is string => typeof prefix === 'string' && Boolean(pathSegments(prefix)))
    : [];
  const globalOnlySections = Array.isArray(value.global_only_sections)
    ? value.global_only_sections.filter((sp): sp is string[] => Array.isArray(sp) && sp.length >= 1 && sp.every((part) => typeof part === 'string' && part.length >= 1 && !/[\r\n]/.test(part))).map((sp) => [...sp])
    : [];
  return {
    inverse_rules: rules,
    inverse_alternatives: pairs,
    read_only: value.read_only.filter((prefix): prefix is string => typeof prefix === 'string'),
    ...(levels?.length ? { configuration_access: levels } : {}),
    ...(globalOnlyPrefixes.length ? { global_only_prefixes: globalOnlyPrefixes } : {}),
    ...(globalOnlySections.length ? { global_only_sections: globalOnlySections } : {}),
  };
}

function nodeSectionPaths(node: BriefNode | undefined): string[][] {
  if (!node) return [];
  const out: string[][] = [];
  const seen = new Set<string>();
  const add = (candidate: unknown): void => {
    if (!Array.isArray(candidate) || !candidate.length || !candidate.every((s): s is string => typeof s === 'string' && s.length > 0)) return;
    const norm = candidate.map((s) => s.normalize('NFC'));
    const key = JSON.stringify(norm);
    if (!seen.has(key)) { seen.add(key); out.push(norm); }
  };
  for (const entry of node.entries) {
    if (!isRecord(entry.data)) continue;
    add(entry.data.section_path);
    if (Array.isArray(entry.data.section_paths)) for (const sp of entry.data.section_paths) add(sp);
  }
  return out;
}

function policyForGlobalCheck(policy: BriefPolicy | null): CommandPolicy | null {
  if (!policy || (!policy.global_only_prefixes?.length && !policy.global_only_sections?.length)) return null;
  return {
    schema: 'command-policy@1',
    read_only: policy.read_only,
    inverse_rules: policy.inverse_rules,
    ...(policy.global_only_prefixes ? { global_only_prefixes: policy.global_only_prefixes } : {}),
    ...(policy.global_only_sections ? { global_only_sections: policy.global_only_sections } : {}),
  };
}

function isGlobalOnlyInBrief(policy: BriefPolicy | null, knowledge: BriefKnowledge, path: string): boolean {
  const full = policyForGlobalCheck(policy);
  if (!full) return false;
  const canonical = canonicalPath(path);
  return isGlobalOnlyCommand(full, canonical, nodeSectionPaths(knowledge.nodes.get(canonical))) !== null;
}

export function isSegmentScoped(execution: ReturnType<typeof executionFacts>, authoredExecutionContext?: unknown): boolean {
  if (!execution || authoredExecutionContext === null) return false;
  const scope = execution.scope;
  if (Array.isArray(scope)) return scope.length > 0 && scope.every((part) => part.segment !== null);
  if (scope) return scope.segment !== null;
  if (execution.claims.length > 0) {
    return execution.claims.every((claim) => unnamedSegment(claim.segment) || (typeof claim.segment === 'string' && claim.segment.length > 0));
  }
  return false;
}

function candidateCommandPath(knowledge: BriefKnowledge, candidate: { command: string; path: string }): string | null {
  if (candidate.path) {
    const c = canonicalPath(candidate.path);
    if (within(c, COMMANDS)) return c;
  }
  return commandPath(knowledge, candidate.command);
}

function filterGlobalOnlyPlumbCandidates(
  plumb: PlumbBriefCandidates,
  policy: BriefPolicy | null,
  knowledge: BriefKnowledge,
): PlumbBriefCandidates {
  if (!policyForGlobalCheck(policy)) return plumb;
  return {
    ...plumb,
    steps: plumb.steps.map((step) => {
      const candidates = step.candidates.filter((c) => {
        const p = candidateCommandPath(knowledge, c);
        return !p || !isGlobalOnlyInBrief(policy, knowledge, p);
      });
      const selectedPath = step.selected ? candidateCommandPath(knowledge, step.selected) : null;
      const selectedFiltered = Boolean(selectedPath && isGlobalOnlyInBrief(policy, knowledge, selectedPath));
      const selected = selectedFiltered ? null : step.selected;
      return {
        ...step,
        selected,
        candidates,
        ...(selectedFiltered ? { none_selected: candidates.length === 0 ? true : step.none_selected } : {}),
      };
    }),
  };
}

/** The access levels of a command node's signatures when the product declares configuration levels and every signature states a level
 * outside them: such a command leaves no configuration behind. Null otherwise. */
function levelsOutsideConfiguration(policy: BriefPolicy, node: BriefNode): string[] | null {
  if (!policy.configuration_access) return null;
  const levels = new Set<string>();
  let signatures = 0;
  for (const entry of node.entries) for (const sig of isRecord(entry.data) && Array.isArray(entry.data.signatures) ? entry.data.signatures : []) {
    signatures++;
    const access = isRecord(sig) && isRecord(sig.access) && typeof sig.access.name === 'string' ? sig.access.name : null;
    if (access === null || policy.configuration_access.includes(access)) return null;
    levels.add(access);
  }
  return signatures ? [...levels] : null;
}

export function nodeBlock(node: BriefNode): string[] {
  return nodeLines(node.path, node.children.map((child) => child.name), node.entries);
}
const syntaxLine = (node: BriefNode): string | null => (node.entries.find((entry) => entry.kind === 'definition') ?? node.entries[0])?.statement.split('\n', 1)[0] ?? null;

function readOnlyForm(knowledge: BriefKnowledge, prefix: string, path: string): BriefNode | null {
  const base = segments(path), under = segments(prefix);
  if (under[0] !== base[0]) return null;
  for (let length = base.length - 1; length >= 1; length--) {
    const node = knowledge.nodes.get(canonicalPath('/' + [...under, ...base.slice(1, 1 + length)].join('/')));
    if (node) return node.entries.length ? node : null;
  }
  return null;
}

/**
 * The draft of one case before its writer: plan-ir@1 with the item, the expected results and their slots. What the plan of the Hub has beside
 * these is written when the draft is lowered. `observed`: the managed calls of the run carry criteria of their own, and the program binds the
 * expected results to those.
 */
export function planShell(item: unknown, observed = false): Record<string, unknown> | null {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : null;
  if (!isRecord(item) || typeof item.id !== 'string' || !fields) return null;
  const record = recompositionRecordOf(item), rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
  const references = observed ? [] : expectedNodes(fields).map((node) => node.reference);
  const atoms = rows(isRecord(record) && isRecord(record.traceability) ? record.traceability.source_atoms : null);
  const slots = observed ? [] : rows(isRecord(record) && isRecord(record.expected_results) ? record.expected_results.slots : null).filter((slot) => typeof slot.slot_id === 'string');
  // In a plan with steps the id of an assertion is its position in expects.
  const assertions = (slot: Record<string, unknown>): string[] => {
    const said = atoms.find((atom) => atom.id === slot.atom_id)?.quote_ref;
    return references.flatMap((reference, at) => reference === said ? [String(at + 1)] : []);
  };
  return {
    schema: 'plan-ir@1', item: item.id, handling: 'handled', text: '', address_bindings: {}, cleanup_mode: 'auto', steps: [],
    expects: references.map((reference) => ({ locator: { reference } })),
    ...(slots.length ? { slot_bindings: slots.map((slot) => ({ slot: slot.slot_id, assertions: assertions(slot) })) } : {}),
  };
}

const expectedNodes = (fields: Record<string, unknown>): Array<{ reference: string; text: string }> =>
  (Array.isArray(fields.expected_nodes) ? fields.expected_nodes : []).filter(isRecord)
    .flatMap((node) => typeof node.reference === 'string' && typeof node.text === 'string' ? [{ reference: node.reference, text: node.text }] : []);
const observedCalls = (execution: ReturnType<typeof executionFacts>): boolean => Boolean(execution?.calls?.some((call) => call.observations?.length));

const PLAN_SHELL_HEADING = '## Plan file shell for this test case';
function planShellLines(shell: Record<string, unknown>, nodes: ReadonlyArray<{ reference: string; text: string }>, bed: string | null): string[] {
  const expects = (Array.isArray(shell.expects) ? shell.expects : []) as Array<{ locator: { reference: string } }>;
  const said = expects.map((row, at) => [String(at + 1), ...nodes.filter((node) => node.reference === row.locator.reference).slice(0, 1).map((node) => JSON.stringify(node.text))].join(' '));
  return [
    `One JSON file per item: a draft in the format plan-ir@1 (fields in tools/plan-ir.md). check-plan.ts makes of it the plan that the Hub takes and writes bucket (the test environment${bed === null ? '' : ` ${bed}`}), recomposition, replacements, quote.text and cleanup into that; a draft with one of these fields is refused.${
      said.length ? ` Filled in are the item, one entry of expects for each expected result (${said.join(', ')}) and the slots these answer. Still empty are text (one sentence on the plan), address_bindings and steps, and an entry of expects needs after, the number of the step whose output it checks. An assertion id in slot_bindings is the position in expects; in a plan with blocks it is the id of the assertion.` : ' Filled in is the item; text is one sentence on the plan.'
    } Use op:"not_found" for absence/no-residue checks, and model checkpoints only when an expected node has no literal declaration.`,
    '',
    '```json', JSON.stringify(shell, null, 2), '```',
  ];
}

function toLockedTree(knowledge: BriefKnowledge): LockedTree {
  const nodes = new Map<string, { [key: string]: unknown }>();
  for (const [key, node] of knowledge.nodes) {
    const cmdPath = canonicalPath(node.path);
    const isCmd = within(cmdPath, COMMANDS) && cmdPath !== COMMANDS;
    nodes.set(node.path, {
      path: node.path,
      children: node.children,
      entries: node.entries.map((e) =>
        isCmd && e.kind === 'definition' && (!isRecord(e.data) || !Array.isArray(e.data.words))
          ? { ...e, data: { words: words(cmdPath).split(' ').filter(Boolean), signatures: [] } }
          : e,
      ),
    });
  }
  return { root: knowledge.root, complete: false, nodes };
}

function signatureBounds(node: BriefNode): string[] {
  const out: string[] = [];
  for (const entry of node.entries) {
    const sigs = isRecord(entry.data) && Array.isArray(entry.data.signatures) ? entry.data.signatures : [];
    for (const sig of sigs.slice(0, 6)) {
      if (!isRecord(sig) || !Array.isArray(sig.params)) continue;
      const parts: string[] = [];
      for (const p of sig.params) {
        if (!isRecord(p) || typeof p.name !== 'string') continue;
        const bits: string[] = [];
        if (Array.isArray(p.values) && p.values.length) bits.push(`allowed ${p.values.map(String).join('|')}`);
        if (p.minimum !== undefined || p.maximum !== undefined) bits.push(`range ${p.minimum ?? ''}..${p.maximum ?? ''}`);
        if (p.minLength !== undefined || p.maxLength !== undefined) bits.push(`length ${p.minLength ?? 0}..${p.maxLength ?? ''}`);
        if (p.default !== undefined && p.default !== '') bits.push(`default ${JSON.stringify(p.default)}`);
        if (bits.length) parts.push(`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`);
      }
      if (parts.length) out.push(`Parameter bounds: ${parts.join('; ')}`);
    }
  }
  return [...new Set(out)];
}

/** `words` are the command words of `commands`, in the same order: what the brief's heading of each cited command says. */
export interface AuthoringBrief { text: string; commands: string[]; words: string[]; others: string[]; missing: string[] }

/** Keep the original order and positions of parts; the enclosing row is the aggregate of them. */
function recordParts(row: Record<string, unknown>, path: string): Array<{ row: Record<string, unknown>; path?: string }> {
  return Array.isArray(row.parts)
    ? row.parts.flatMap((part, index) => isRecord(part) ? [{ row: part, path: `${path}/parts/${index}` }] : [])
    : [{ row }];
}
const textList = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.length > 0) : [];

function adaptationRows(record: Record<string, unknown>): Array<{ atom: string; row: Record<string, unknown>; path?: string }> {
  const actions = isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  return actions.flatMap((action, index) => {
    if (!isRecord(action) || !isRecord(action.adaptation)) return [];
    const atom = typeof action.atom_id === 'string' ? action.atom_id : '';
    return recordParts(action.adaptation, `/test_inputs/actions/${index}/adaptation`).map(part => ({ atom, ...part }));
  });
}

function adaptationPartsOf(rows: ReturnType<typeof adaptationRows>): BriefAdaptationPart[] {
  return rows.flatMap(({ atom, row, path }) => path === undefined ? [] : [{
    atom, path, action: typeof row.action === 'string' ? row.action : '',
    ...(typeof row.adapted_text === 'string' ? { adapted_text: row.adapted_text } : {}),
    commands: textList(row.commands), ...(Array.isArray(row.command_refs) ? { command_refs: textList(row.command_refs) } : {}),
    equivalence_reason: typeof row.equivalence_reason === 'string' ? row.equivalence_reason : '', equivalence_refs: textList(row.equivalence_refs),
    load_bearing: row.load_bearing === true, conditions: textList(row.conditions),
    ...(typeof row.source_of_value === 'string' ? { source_of_value: row.source_of_value } : {}),
    ...(typeof row.authority === 'string' ? { authority: row.authority } : {}),
    ...(Array.isArray(row.changes) ? { changes: row.changes.filter(isRecord).flatMap(change =>
      typeof change.role === 'string' && typeof change.from_ref === 'string' && typeof change.to_ref === 'string' ? [{ role: change.role, from_ref: change.from_ref, to_ref: change.to_ref }] : []) } : {}),
  }]);
}

export type CarriedOver = Pick<BriefAdaptationPart, 'atom' | 'action' | 'adapted_text' | 'commands' | 'command_refs' | 'equivalence_refs' | 'conditions'>;
/** How a record carries the author's words over: the parts of each adaptation, or the adaptation itself where it has none. adaptation_parts of a brief holds the parts alone, and 36 records of a compile of 75 had none. */
export function carriedOver(record: unknown): CarriedOver[] {
  return isRecord(record) ? adaptationPartsOf(adaptationRows(record).map((one) => ({ ...one, path: one.path ?? '' }))) : [];
}

function preconditionRows(record: Record<string, unknown>): Array<{ row: Record<string, unknown>; path?: string }> {
  return (Array.isArray(record.preconditions) ? record.preconditions : []).flatMap((row, index) => isRecord(row) ? recordParts(row, `/preconditions/${index}`) : []);
}

function preconditionOf(st: Record<string, unknown>, path?: string): BriefPrecondition | null {
  const atom = typeof st.atom_id === 'string' ? st.atom_id : '';
  const reason = typeof st.summary === 'string' ? st.summary : '';
  const state = typeof st.adjudication_state === 'string' ? st.adjudication_state : '';
  const prerequisites = textList(st.source_refs);
  if (path === undefined && state !== 'missing_prerequisite' && st.status !== 'missing' && prerequisites.length === 0) return null;
  return { atom, reason, prerequisites, state, origin: RECOMPOSE_STATES_ORIGIN,
    ...(path === undefined ? {} : { part: { path,
      ...(typeof st.id === 'string' ? { id: st.id } : {}),
      ...(typeof st.status === 'string' ? { status: st.status } : {}),
      ...(typeof st.missing_fact === 'string' ? { missing_fact: st.missing_fact } : {}),
      ...(typeof st.next_action === 'string' ? { next_action: st.next_action } : {}),
      ...(typeof st.adjudicated_by === 'string' || st.adjudicated_by === null ? { adjudicated_by: st.adjudicated_by } : {}),
      ...(Array.isArray(st.conflicts) ? { conflicts: textList(st.conflicts) } : {}),
      ...(typeof st.conflict_field === 'string' ? { conflict_field: st.conflict_field } : {}),
      ...(st.exit === null ? { exit: null } : isRecord(st.exit) ? { exit: Object.fromEntries(Object.entries(st.exit).filter(([key, value]) => ['action', 'object', 'owner', 'due'].includes(key) && typeof value === 'string')) as Record<string, string> } : {}),
    } }),
  };
}

function collectKnowledgeSets(
  recomposition: Record<string, unknown>,
  record: Record<string, unknown>,
  knowledge: BriefKnowledge,
  extraLines: readonly string[] = [],
): { commands: string[]; others: string[]; missing: string[] } {
  const named = new Set<string>(referencedPaths(recomposition, knowledge.root));
  const topWords = new Set((knowledge.nodes.get(COMMANDS)?.children ?? []).map((c) => c.name));
  const candidates: string[] = [...extraLines];
  for (const { row } of adaptationRows(record)) {
    for (const line of textList(row.commands)) if (line.trim()) candidates.push(line);
  }
  const sourceAtoms = isRecord(record.traceability) && Array.isArray(record.traceability.source_atoms) ? record.traceability.source_atoms : [];
  for (const atom of sourceAtoms) {
    if (!isRecord(atom)) continue;
    const txt = typeof atom.text === 'string' ? atom.text : typeof atom.content === 'string' ? atom.content : null;
    if (!txt) continue;
    for (const raw of txt.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const first = line.split(/\s+/, 1)[0]!;
      if (topWords.has(first)) candidates.push(line);
      else {
        const path = commandPath(knowledge, line);
        if (path) named.add(path);
      }
    }
  }
  const uniqueLines = [...new Set(candidates)].slice(0, 128);
  if (uniqueLines.length > 0 && knowledge.nodes.has(COMMANDS)) {
    const selected = selectedCatalog(toLockedTree(knowledge), { base: COMMANDS, lines: uniqueLines }, { allowMissingSignatures: true });
    if ('entries' in selected) {
      for (const entry of selected.entries) {
        if (!Array.isArray(entry.words) || entry.words.length === 0) continue;
        const path = canonicalPath(`${COMMANDS}/${entry.words.join('/')}`);
        if (knowledge.nodes.has(path)) named.add(path);
      }
    }
  }
  for (const line of uniqueLines) {
    const path = commandPath(knowledge, line);
    if (path) named.add(path);
  }
  const commands = [...named].filter((path) => within(path, COMMANDS) && knowledge.nodes.get(path)?.entries.length).sort();
  const others = [...named].filter((path) => knowledge.nodes.has(path) && !commands.includes(path)).sort();
  const missing = [...named].filter((path) => !knowledge.nodes.has(path)).sort();
  return { commands, others, missing };
}

interface RunnerCleanupBriefHit {
  rule: number;
  prefix: string;
  clears?: string[];
  line: number | null;
  inTail: boolean;
}
function runnerCleanupMatch(cleanup: RunnerCleanup | null | undefined, cmdWords: string): RunnerCleanupBriefHit | null {
  if (!cleanup) return null;
  for (const [rule, row] of cleanup.rules.entries()) {
    const prefix = row.prefixes.find((p) => cmdWords === p || cmdWords.startsWith(p));
    if (prefix === undefined) continue;
    const inTail = Boolean(cleanup.order?.tail.some((t) => row.clears?.includes(t) || t.startsWith(prefix)));
    return { rule, prefix, ...(row.clears ? { clears: row.clears } : {}), line: row.line, inTail };
  }
  return null;
}
/** Both brief formats say it with these words, and they are those of the writer's role: a draft has no place for an undo command that a rule gives. */
function runnerCleanupSummaryText(cleanup: Pick<RunnerCleanup, 'source' | 'sha256' | 'objects' | 'order'>, rules: number): string {
  const tailText = cleanup.order?.tail.length ? `; tail actions run last: ${cleanup.order.tail.join(', ')}` : '';
  const beforeText = cleanup.order?.before.length ? `; ordering: ${cleanup.order.before.map(([a, b]) => `${a} before ${b}`).join(', ')}` : '';
  return `Executor auto-cleanup (${cleanup.source}@${cleanup.sha256.slice(0, 12)}): for cleanup objects ${cleanup.objects.join(', ')}, before case 2+ and on workbook close, issued config lines match prefixes first-match-wins (${rules} rules${tailText}${beforeText}). What it clears needs no undo. The program writes the undo of every other state-changing device command, and of a mutually inverse one always, at the end of the plan in reverse order; a draft has no cleanup field. Where the undo command has more than one form in the locked tree, the right one stands in manual_cleanup_blocks, with cleanup_mode "manual".`;
}
function runnerCleanupRuleNote(cleanup: RunnerCleanup, hit: RunnerCleanupBriefHit): string {
  const clearsText = hit.clears?.length ? `, triggers ${hit.clears.map((c) => `"${c}"`).join(', ')}` : '';
  const tailText = hit.inTail ? ', runs in tail stage' : '';
  return `cleanup objects ${cleanup.objects.join(', ')} match rule ${hit.rule + 1}${hit.line !== null ? ` (${cleanup.source} line ${hit.line})` : ''}, prefix "${hit.prefix}"${clearsText}${tailText}`;
}

type NamedCommandEntry = CompileBriefV1['materials']['commands_and_manual']['named_commands'][number];

export function buildNamedCommandEntry(
  path: string,
  knowledge: BriefKnowledge,
  policy: BriefPolicy | null,
  runnerCleanup: RunnerCleanup | null | undefined,
  options: { excludeGlobalOnly?: boolean } = {},
): NamedCommandEntry {
  const node = knowledge.nodes.get(path)!, cmdWords = words(path);
  const parameters = [...(knowledge.parameters?.get(cmdWords) ?? [])];
  const parameterBounds = signatureBounds(node);
  const claims = readValueDomainClaims(knowledge.valueDomains ?? []).filter((c) => c.commands.includes(cmdWords));
  const valueDomains = claims.map((c) => ({ parameter: c.parameter, reference: c.reference, row: c.row }));
  let inverse: NamedCommandEntry['inverse'] = { kind: 'none_declared', detail: 'No unique product-declared undo rule for this command.', node_block: [] };
  const readOnlyForms: Array<{ prefix: string; node_block: string[] }> = [];
  const runnerHit = runnerCleanupMatch(runnerCleanup, cmdWords);
  const runnerNote = runnerHit
    ? `; also cleared by the executor (${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}): on those objects the program writes its undo only where a parameter takes one value of a mutually inverse pair`
    : '';
  if (policy) {
    const outside = levelsOutsideConfiguration(policy, node);
    if (policy.read_only.some((prefix) => within(path, canonicalPath(prefix)))) {
      inverse = { kind: 'read_only', detail: 'Command is under a product-declared read-only prefix.', node_block: [] };
    } else if (outside) {
      inverse = { kind: 'not_configuration', detail: `Command access level (${outside.join(', ')}) is outside declared configuration levels; no undo needed.`, node_block: [] };
    } else {
      const paired = pairedSibling(policy, knowledge, path), invRule = paired ? null : inverseOf(policy, path);
      if (paired) {
        inverse = {
          kind: 'paired_sibling',
          detail: `Product-declared mutually inverse pair ${paired.pair.join('/')}: sibling command${runnerHit ? `; ${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; the program writes this undo too, before the executor clears` : ''}`,
          node_block: nodeBlock(paired.node),
        };
      } else if (invRule) {
        const carried = invRule.rule.leading_parameters === undefined ? '' : `, carrying the first ${invRule.rule.leading_parameters} parameter(s)`;
        const target = knowledge.nodes.get(invRule.path);
        inverse = {
          kind: 'prefix_rule',
          detail: `Product rule ${invRule.rule.source_prefix} -> ${invRule.rule.inverse_prefix}${carried}${runnerNote}`,
          node_block: target?.entries.length ? nodeBlock(target) : [],
        };
      } else if (runnerHit) {
        inverse = {
          kind: 'runner_cleanup',
          detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; it needs no undo. A save or clear command that the case itself needs is an ordinary step.`,
          node_block: [],
        };
      }
      for (const prefix of policy.read_only) {
        const form = readOnlyForm(knowledge, canonicalPath(prefix), path);
        if (form && !(options.excludeGlobalOnly && isGlobalOnlyInBrief(policy, knowledge, form.path))) {
          readOnlyForms.push({ prefix, node_block: nodeBlock(form) });
        }
      }
    }
  } else if (runnerHit) {
    inverse = {
      kind: 'runner_cleanup',
      detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; it needs no undo. A save or clear command that the case itself needs is an ordinary step.`,
      node_block: [],
    };
  }
  const parent = knowledge.nodes.get(path.slice(0, path.lastIndexOf('/')));
  const siblings = (parent?.children ?? [])
    .filter((child) => canonicalPath(child.path) !== path && !(options.excludeGlobalOnly && isGlobalOnlyInBrief(policy, knowledge, canonicalPath(child.path))))
    .map((child) => knowledge.nodes.get(canonicalPath(child.path)))
    .filter((sibling): sibling is BriefNode => sibling !== undefined);
  return {
    path,
    words: cmdWords,
    node_block: nodeBlock(node),
    parameters,
    ...(parameterBounds.length ? { parameter_bounds: parameterBounds } : {}),
    ...(valueDomains.length ? { value_domains: valueDomains } : {}),
    inverse,
    read_only_forms: readOnlyForms,
    sibling_syntaxes: {
      parent_path: parent?.path ?? '',
      where: parent ? `query with cmd-lookup.ts --heads '${words(canonicalPath(parent.path))}'` : 'query with cmd-lookup.ts --heads',
      total: siblings.length,
      shown: siblings.slice(0, SIBLINGS).map((s) => syntaxLine(s) ?? `${words(canonicalPath(s.path))} ... (${s.children.length} child node(s))`),
      truncated: Math.max(0, siblings.length - SIBLINGS),
    },
  };
}

function commandExtrasLines(cmd: Pick<NamedCommandEntry, 'parameter_bounds' | 'value_domains' | 'parameters'>): string[] {
  const out: string[] = [...(cmd.parameter_bounds ?? [])];
  if (cmd.value_domains?.length) {
    out.push(`Manual value constraints (value_domains, ${cmd.value_domains.length}):`);
    for (const v of cmd.value_domains) out.push(`· Ref ${v.reference}`, v.row);
  }
  if (cmd.parameters.length) {
    out.push(`Manual parameter descriptions (${cmd.parameters.length} line(s), verbatim):`);
    for (const row of cmd.parameters) out.push(...entryLines(row));
  }
  return out;
}

export const RECORDS_DIRECTORY = 'records';
// Both writer formats use the same frozen path, scope and method declarations.
function executionFacts(fields:Record<string,unknown>, recomposition:unknown, sessions:readonly ManagedSession[], cert?:Certification) {
  const scope = requiredContext(fields.execution_context, recomposition, sessions);
  const path = Array.isArray(fields.path) && fields.path.every(t => typeof t === 'string') ? [...fields.path] as string[] : [];
  const record = isRecord(recomposition) && isRecord(recomposition.record) ? recomposition.record : {};
  const citations = Array.isArray(record.execution_parts) ? record.execution_parts : [record.execution_context];
  const claims = citations.filter(isRecord).map(row => Object.fromEntries(
    ['atom_id','segment','depth','quote','identity','identity_depth','identity_quote']
      .filter(key => row[key] !== undefined).map(key => [key,row[key]])));
  const deferred = fields.execution_context === undefined && claims.some(row => actorFromPlan(row.identity) || unnamedSegment(row.segment));
  const calls = sessions.flatMap(session => {
    if (isLegacyRoute(scope)) return [];
    if (scope ? !(Array.isArray(scope) ? scope : [scope]).some(part => sameContext(part, session))
      : !deferred || !claims.some(row => matchesClaim(row, session))) return [];
    const {object,method,id,channel} = session;
    const approved = cert?.methods.find(m => m.object === object && m.method === method);
    if (cert && (!approved || !Object.hasOwn(approved.contexts,id))) return [];
    return [{object,method,keywords:{context:id},...(deferred ? { segment:session.segment,identity:session.identity } : {}),...(channel ? {channel} : {}),
      ...(approved ? {parameters:Object.keys(approved.parameters),observations:approved.observations} : {})}];
  });
  if (!path.length && !claims.length && scope === undefined && !sessions.length) return;
  return {path,claims,...(scope !== undefined || sessions.length ? {scope:scope ?? null,calls} : {})};
}

function executionLines(facts:ReturnType<typeof executionFacts>) {
  if (!facts) return [];
  const lines = facts.path.length ? ['Path of the original test case ' + JSON.stringify(facts.path)] : [];
  if (facts.claims.length) lines.push('Scope quotes in the recomposition ' + JSON.stringify(facts.claims));
  if (facts.scope === null) lines.push(...(facts.calls?.length ? ['Managed calls that fit the scope of the original test case:', ...managedCallLines(facts.calls)] : ['The execution identity of the original test case is not yet confirmed.']));
  if (facts.scope) lines.push('Execution scope ' + JSON.stringify(facts.scope), facts.calls?.length ? 'Calls in the run environment that match this scope:' : 'No call in the run environment matches this scope.', ...managedCallLines(facts.calls ?? []));
  return lines;
}
/** Each managed call in a line, and each criterion the runner measures on their results once: as one line of JSON they came to 24,000 characters, with the same criteria under every call. */
export function managedCallLines(calls: NonNullable<NonNullable<ReturnType<typeof executionFacts>>['calls']>): string[] {
  const rules = new Map(calls.flatMap((call) => ('observations' in call ? call.observations ?? [] : []).map((rule) => [rule.id, rule] as const)));
  const of = (call: (typeof calls)[number]): string[] => [
    ...('segment' in call ? [`partition ${call.segment ?? 'none (global)'}, identity ${call.identity}`] : []), ...('channel' in call && call.channel ? [`channel ${call.channel}`] : []),
    ...('parameters' in call && call.parameters ? [`parameters ${call.parameters.join(', ')}`, `criteria ${call.observations?.map((rule) => rule.id).join(', ') || 'none'}`] : []),
  ];
  return [
    ...calls.map((call) => `  · ${call.object}.${call.method}(context=${call.keywords.context})${of(call).map((part) => `; ${part}`).join('')}`),
    ...(rules.size ? ['Criteria that the executor measures on the result of these calls, each on the service it names. They count only where execution_requirements binds them, one entry for every original expectation: {after: the number of the step, expectation: its reference in expected_nodes, criterion: the id}. Such a plan has expects: [] and no slot_bindings, criteria or obligations; any other plan has an assertion for every expectation:', ...[...rules.values()].map((rule) => `  · ${rule.id}${rule.resource ? ` (service ${rule.resource})` : ''}: ${criterionTakes(rule)}`)] : []),
  ];
}

export interface ResponderBriefFact {
  name: string;
  host: string;
  seat_objects: string[];
  ip?: string;
  target_addresses?: string[];
  temporary_tls_endpoint?: boolean;
  calls?: Array<{ object: string; method: string; keywords: { context: string }; segment: string | null; identity: string }>;
}

export function captureObjectsOf(allowed?: ReadonlyArray<{ object: string; method: string }>): string[] {
  if (!allowed?.length) return [];
  const methods = new Map<string, Set<string>>();
  for (const call of allowed) {
    const set = methods.get(call.object) ?? new Set<string>();
    set.add(call.method);
    methods.set(call.object, set);
  }
  return [...methods.entries()]
    .filter(([, set]) => set.has('capture_start') && set.has('capture_stop'))
    .map(([object]) => object)
    .sort();
}

export function captureLines(captureObjects?: readonly string[]): string[] {
  if (!captureObjects?.length) return [];
  return [
    `Capture methods (objects ${captureObjects.join(', ')} allow the paired capture_start / capture_stop): call capture_start(handle, interface, bpf='', *, count=..., timeout=..., flags='') before sending the traffic and capture_stop(handle, *, wait=0) after it, which ends the capture and returns the capture text (it can be written to a column H register and asserted or cut into a cell through check_point); never send an interactive capture CLI command through cmd_enable.`,
  ];
}

function responderServiceFacts(params: {
  services?: BedFacts['services'];
  responderServices?: ReadonlyArray<ResponderService>;
  seats?: RuntimeProfile['seats'];
  sessions?: readonly ManagedSession[];
  execution?: ReturnType<typeof executionFacts>;
}): ResponderBriefFact[] {
  const byName = new Map<string, { name: string; host: string; ip?: string; target_addresses?: string[]; temporary_tls_endpoint?: boolean }>();
  for (const svc of params.services ?? []) {
    if (svc.provisioned_in_task !== true && svc.temporary_tls_endpoint !== true) continue;
    byName.set(svc.name, {
      name: svc.name,
      host: svc.host,
      ...(svc.ip ? { ip: svc.ip } : {}),
      ...(svc.target_addresses?.length ? { target_addresses: [...svc.target_addresses] } : {}),
      ...(svc.temporary_tls_endpoint ? { temporary_tls_endpoint: true } : {}),
    });
  }
  for (const svc of params.responderServices ?? []) {
    const existing = byName.get(svc.name);
    const bedMatch = (params.services ?? []).find((row) => row.name === svc.name);
    const ip = svc.ip ?? existing?.ip ?? bedMatch?.ip;
    const targetAddresses = svc.target_addresses ?? existing?.target_addresses ?? bedMatch?.target_addresses;
    const tempTls = svc.temporary_tls_endpoint ?? existing?.temporary_tls_endpoint;
    byName.set(svc.name, {
      name: svc.name,
      host: svc.host,
      ...(ip ? { ip } : {}),
      ...(targetAddresses?.length ? { target_addresses: [...targetAddresses] } : {}),
      ...(tempTls !== undefined ? { temporary_tls_endpoint: tempTls } : {}),
    });
  }
  if (!byName.size) return [];
  const seats = params.seats ?? [];
  const seatDeviceOf = (object: string): string | undefined => seats.find((s) => s.object === object)?.device;
  // The calls of a case in the global scope are those of every seat; the device under test is the one of the main seat.
  const called = (params.execution?.calls ?? []).map((call) => seatDeviceOf(call.object)).filter((d): d is string => Boolean(d)), main = seats.find((seat) => seat.ordinal === 0)?.device;
  const dutDevices = new Set<string>(main !== undefined && called.includes(main) ? [main] : called);
  const out: ResponderBriefFact[] = [];
  for (const svc of [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (dutDevices.has(svc.host)) continue;
    const seatObjects = [...new Set(seats.filter((s) => s.device === svc.host).map((s) => s.object))].sort();
    const calls = (params.sessions ?? [])
      .filter((s) => seatObjects.includes(s.object))
      .map((s) => ({ object: s.object, method: s.method, keywords: { context: s.id }, segment: s.segment, identity: s.identity }));
    out.push({
      name: svc.name,
      host: svc.host,
      seat_objects: seatObjects,
      ...(svc.ip ? { ip: svc.ip } : {}),
      ...(svc.target_addresses?.length ? { target_addresses: svc.target_addresses } : {}),
      ...(svc.temporary_tls_endpoint !== undefined ? { temporary_tls_endpoint: svc.temporary_tls_endpoint } : {}),
      ...(calls.length ? { calls } : {}),
    });
  }
  return out;
}

export function responderServiceLines(responders?: readonly ResponderBriefFact[]): string[] {
  if (!responders?.length) return [];
  return [
    'Responder services of this task (hosted on a seat other than the main seat under test; configure these services and their proxy, TLS and certificate settings in the managed session of the matching responder seat, not on the main seat under test). Where a line says so, nothing answers at the addresses until steps of this plan have configured the service at one of them, and the precheck does not look for it:',
    ...responders.map((row) => {
      const seatText = row.seat_objects.length ? `seat ${row.seat_objects.join(', ')}` : 'no seat object mapped';
      const addrs = [...(row.ip ? [row.ip] : []), ...(row.target_addresses ?? [])];
      const addrText = addrs.length ? `; address ${[...new Set(addrs)].join(', ')}` : '';
      const callsText = row.calls?.length ? `; managed calls ${row.calls.map((c) => `${c.object}.${c.method}(context=${c.keywords.context})`).join(', ')}` : '';
      return `  · service ${row.name}: hosted on device ${row.host} (${seatText}${addrText}${callsText})${row.temporary_tls_endpoint ? '; set up by this plan' : ''}`;
    }),
  ];
}

export function serviceLines(services: BedFacts['services']) {
  if (!services?.length) return [];
  const hasAuth = services.some((row) => row.authentication);
  return [
    hasAuth
      ? 'Services and files registered in the inventory (availability is checked by the precheck, except for a responder service that this plan sets up; for a service with authentication=true the executor injects managed credentials when the target matches the exact address and port of that service and the command carries no :password, and an explicitly written user:password is sent as written. Write the account the author names. Where this list registers another account for that service and the account itself is not what the case tests, use the registered one, as you do with an address, and say so in the description of the step)'
      : 'Services and files registered in the inventory (availability is checked by the precheck, except for a responder service that this plan sets up)',
    ...services.map((row) => JSON.stringify(row)),
  ];
}

export function authoringBrief(item: unknown, index: string, knowledge: BriefKnowledge, policy: BriefPolicy | null, bed: string | null = null, runnerCleanup: RunnerCleanup | null = null, sessions: readonly ManagedSession[] = [], certification?: Certification, services?: BedFacts['services'], options?: { allowedCalls?: ReadonlyArray<{ object: string; method: string }>; responderServices?: ReadonlyArray<ResponderService>; seats?: RuntimeProfile['seats']; scripts?: ScriptGuide | null }): AuthoringBrief | null {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : null;
  const recomposition = fields ? recompositionOf(item) ?? null : null;
  const record = recomposition && isRecord(recomposition.record) ? recomposition.record : null;
  if (!isRecord(item) || !fields || !record) return null;
  const execution = executionFacts(fields, recomposition, sessions, certification);
  const captureObjects = captureObjectsOf(options?.allowedCalls);
  const responders = responderServiceFacts({ services, responderServices: options?.responderServices, seats: options?.seats, sessions, execution });
  const segmentScoped = isSegmentScoped(execution, fields.execution_context);
  const collected = collectKnowledgeSets(recomposition!, record, knowledge);
  const commands = segmentScoped
    ? collected.commands.filter((path) => !isGlobalOnlyInBrief(policy, knowledge, path))
    : collected.commands;
  const { others, missing } = collected;
  const shown = new Set<string>();
  const dedup = (path: string, lines: string[]): string[] => { const c = canonicalPath(path); if (shown.has(c)) return [`(entries for ${path} already shown above)`]; shown.add(c); return lines; };
  const out: string[] = [
    `# Authoring Brief ${index}: ${typeof fields.title === 'string' ? fields.title : ''}`,
    '',
    `Pre-selected programmatically during download from items/${index}.json, run.json, and the locked command tree (not a plan). The recomposition conditions and open issues below are sentences the recomposition model wrote; adjudicated_by: null says that nobody has confirmed the condition. The rest was selected by the program and stands word for word: locked command-tree entries referenced by recomposition, parameter bounds and value_domains, verbatim manual parameter descriptions, product-declared undo rules, matching read-only forms, sibling syntaxes, other cited excerpts, and the plan file shell. Full recomposition record is in ${RECORDS_DIRECTORY}/${index}.json of the run directory, beside briefs/ (don't read late.json—it holds all items and its receipt changes per acceptance). Look up anything missing via cmd-lookup.ts --param/--heads instead of reading or searching raw knowledge/*.txt. Each entry begins with a "· Ref tree:..." heading line—that line is an annotation, not manual text; copy tree:... from it. Verbatim source text runs from the line below until the next "· Ref" or "# " line (preserving full-width punctuation and **); copy quotes contiguously from those text lines without annotations or ellipses. When a heading ends with "src <hex> line <a>-<b>", entries under that node follow source line order (adjacent lines are adjacent in the manual); entries without "src" follow Hub sort order rather than manual order.`,
    '',
    `Item ${String(item.id ?? '')}; locked root ${knowledge.root}.`,
    '',
    'Device methods must keep the call style and execution identity of the original test case; when expects/criterion uses model_judgment, match verbatim device output and state rationale. Fixed-length placeholders ({{domain:N|prefix|suffix}}, {{name:N|prefix|suffix}}) expand deterministically during self-check and submit; capture runtime-generated values via CAPTURE / SELECT_CELL and reference with {} instead of guessing.',
  ];
  out.push(...executionLines(execution), ...serviceLines(services), ...responderServiceLines(responders), ...captureLines(captureObjects), ...scriptGuideLines(options?.scripts));
  if (policy) out.push(`Product command policy (run.json command_policy): read-only prefixes ${policy.read_only.join(', ') || 'none'}; mutually inverse pairs ${policy.inverse_alternatives.map((pair) => pair.join('/')).join(', ') || 'none'}.`
    + (policy.inverse_alternatives.length ? ' Undo precedence: if an enum parameter takes one member of a mutually inverse pair, undo uses the other value on the same command; if the final command word is one member and a sibling command holds the other, undo uses the sibling command; otherwise apply prefix rules.' : ''));
  else out.push('run.json has no product command_policy; undo rules and read-only forms are omitted below.');
  if (runnerCleanup) out.push(runnerCleanupSummaryText(runnerCleanup, runnerCleanup.rules.length));
  const groupedConditions = preconditionRows(record).flatMap(({ row, path }) => path === undefined ? [] : [preconditionOf(row, path)!]);
  if (groupedConditions.length) out.push('', '## Individual recomposition conditions', ...renderPreconditionRows(groupedConditions));
  out.push(...renderAdaptationParts(adaptationPartsOf(adaptationRows(record))));
  out.push('', `## Commands cited by recomposition (${commands.length})`);
  if (!commands.length) out.push('', 'Recomposition cited no command-tree entries; query syntax with cmd-lookup.ts --heads \'<prefix>\' and --param \'<command words>\' instead of searching raw knowledge/ files.');
  const commandWords: string[] = [];
  for (const path of commands) {
    const cmd = buildNamedCommandEntry(path, knowledge, policy, runnerCleanup, { excludeGlobalOnly: segmentScoped });
    commandWords.push(cmd.words);
    out.push('', `### ${cmd.words}`, ...dedup(path, cmd.node_block), ...commandExtrasLines(cmd));
    const invLabel = cmd.inverse.kind === 'read_only' || cmd.inverse.kind === 'not_configuration' ? cmd.inverse.detail
      : cmd.inverse.kind === 'runner_cleanup' ? `Cleared by the executor: ${cmd.inverse.detail}`
      : cmd.inverse.kind === 'none_declared' ? cmd.inverse.detail
      : `Undo (${cmd.inverse.detail}):`;
    if (cmd.inverse.kind === 'paired_sibling') out.push(invLabel, ...dedup(pairedSibling(policy!, knowledge, path)!.node.path, cmd.inverse.node_block));
    else if (cmd.inverse.kind === 'prefix_rule') {
      const inv = inverseOf(policy!, path)!;
      out.push(invLabel, ...(cmd.inverse.node_block.length ? dedup(inv.path, cmd.inverse.node_block) : [`Computed undo path ${decodeURI(inv.path)} is not in the locked command tree.`]));
    } else out.push(invLabel);
    for (const ro of cmd.read_only_forms) {
      const form = readOnlyForm(knowledge, canonicalPath(ro.prefix), path);
      out.push(`Read-only command under prefix ${ro.prefix}:`, ...(form ? dedup(form.path, ro.node_block) : ro.node_block));
    }
    if (cmd.sibling_syntaxes.total > 0) {
      out.push(`Sibling commands (${cmd.sibling_syntaxes.total} more under ${cmd.sibling_syntaxes.parent_path}; ${cmd.sibling_syntaxes.where}):`);
      for (const s of cmd.sibling_syntaxes.shown) out.push(`· ${s}`);
      if (cmd.sibling_syntaxes.truncated > 0) out.push(`(${cmd.sibling_syntaxes.truncated} more omitted; list with --heads)`);
    }
  }
  out.push('', `## Other nodes cited by recomposition (${others.length})`);
  let quoted = 0;
  for (const path of others) {
    const node = knowledge.nodes.get(path)!, text = nodeBlock(node);
    if (quoted < QUOTED_BLOCKS && Buffer.byteLength(text.join('\n')) <= QUOTED_BYTES) { quoted++; out.push('', 'Pre-selected excerpt (locked knowledge-tree reference):', ...dedup(node.path, text)); }
    else out.push('', `# ${node.path}`, `(not printed here; cmd-lookup.ts --node '${node.path}' prints it)`);
  }
  if (missing.length) out.push('', '## Cited paths absent from locked root', ...missing.map((path) => `- ${decodeURI(path)}`));
  const shell = planShell(item, observedCalls(execution));
  if (shell) out.push('', PLAN_SHELL_HEADING, '', ...planShellLines(shell, expectedNodes(fields), bed));
  return { text: out.join('\n') + '\n', commands, words: commandWords, others, missing };
}

export const COMPILE_BRIEF_SCHEMA = 'compile-brief@1';
export const COMPILE_BRIEF_MAX_BYTES = 512 * 1024;
export const PRIOR_DEVICE_HISTORY_DISCLAIMER =
  'Prior test-execution records for this same test case: verbatim device outputs from earlier plans on earlier builds; they show only how the device responded then and are not authoritative for current expected values.';
export const PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON =
  'history.json is absent from the run directory: prior test-execution records were not fetched from Hub when downloading this run.';
export const DEVICE_OUTPUT_NOT_LOCAL = 'Device outputs from this test execution were not downloaded locally';
export const PREREQ_SCAN_REASON =
  'No prerequisites were extracted from recomposition or the product catalog; this does not prove none exist. Check same-build excerpts and cmd-lookup.ts prerequisites/examples before authoring (don\'t read or search raw knowledge/*.txt).';
export const PREREQ_PARTIAL_RECOMPOSE_REASON = 'Known prerequisites below came from record.preconditions (a prerequisite already met by a bound execution context or by a service registered in the inventory is provided by the run environment; don\'t add probe commands without assertions for it); none were extracted from the product catalog, so verify other prerequisites via pre-selected excerpts and cmd-lookup.ts.';
export const PREREQ_STATES_UNREADABLE_REASON =
  'Cannot read record.preconditions (expected an array); this does not mean no prerequisites exist. Inspect the recomposition record shape before authoring.';
export const RECOMPOSE_STATES_ORIGIN = 'record.preconditions' as const;

export function formatRecomposeUnknown(u: unknown): string {
  if (typeof u === 'string') return u;
  if (!isRecord(u)) return '';
  const atom = typeof u.atom === 'string' && u.atom ? u.atom : '';
  const missing = typeof u.missing === 'string' && u.missing ? u.missing : '';
  const reason = typeof u.reason === 'string' && u.reason ? u.reason : '';
  const nextAction = typeof u.next_action === 'string' && u.next_action ? u.next_action : '';
  const audience = typeof u.audience === 'string' && u.audience ? u.audience : '';
  const due = typeof u.due === 'string' && u.due ? u.due : '';
  const body = [missing, reason].filter(Boolean).join('; note: ');
  if (atom || body || nextAction || audience || due) {
    const prefix = atom ? `[atom ${atom}] ` : '';
    const details: string[] = [];
    if (nextAction) details.push(`next: ${nextAction}`);
    if (audience) details.push(`owner: ${audience}`);
    if (due) details.push(`due: ${due}`);
    if (body && details.length > 0) return `${prefix}${body} (${details.join('; ')})`;
    if (body) return `${prefix}${body}`;
    return `${prefix}${details.join('; ')}`;
  }
  return JSON.stringify(u);
}

export type CompileBriefMode = 'initial' | 'rework_gate' | 'rework_device' | 'fidelity_fix';

export interface CompileBriefAtom {
  atom_id: string;
  kind: string;
  text: string;
  quote_ref: string;
}

export interface PlumbBriefCandidateStep {
  step_index: number; step_text: string; recalled_count: number;
  selected: { command: string; path: string; definition: string } | null;
  none_selected: boolean; review_required: boolean; rejected: boolean; note?: string;
  candidates: Array<{ command: string; path: string; summary: string }>;
}
export interface PlumbBriefCandidates { status: 'unconfirmed'; decided_by: 'model'; model_version: string | null; source_file?: string; steps: PlumbBriefCandidateStep[] }

interface BriefAdaptationPart {
  atom: string; path: string; action: string; adapted_text?: string;
  commands: string[]; command_refs?: string[]; equivalence_reason: string; equivalence_refs: string[];
  load_bearing: boolean; conditions: string[]; source_of_value?: string; authority?: string;
  changes?: Array<{ role: string; from_ref: string; to_ref: string }>;
}
interface BriefPrecondition {
  atom: string; reason: string; prerequisites: string[]; state: string; origin: typeof RECOMPOSE_STATES_ORIGIN;
  part?: { path: string; id?: string; status?: string; missing_fact?: string; next_action?: string; adjudicated_by?: string | null; conflicts?: string[]; conflict_field?: string; exit?: Record<string, string> | null };
}

export interface CompileBriefV1 {
  schema: typeof COMPILE_BRIEF_SCHEMA; brief_sha256: string;
  identity: { autoid: string; item_id: string; index: string; title: string; product: string; version: string; build: string; run: string; knowledge_root: string; round: number; attempt_limit: number; remaining_attempts: number; created_at: string };
  task: { mode: CompileBriefMode; target_plan_path: string; plan_exists: boolean; final_attempt: boolean; vary_form_required: boolean; directives: string[]; user_rulings: Array<{ source: string; target: string; ruling: string; from_scope?: true }>; exclusions: string[] };
  materials: {
    original_case: { execution?: ReturnType<typeof executionFacts>; items_file: string; atoms: CompileBriefAtom[]; recomposition: { receipt: string; case_id: string; equivalence_notes: string[]; adaptation_parts?: BriefAdaptationPart[]; unresolved_unknowns: string[]; expectation_slots: Array<{ slot: string; quote_ref: string; text: string }> } };
    commands_and_manual: {
      policy_present: boolean; declared_policy: BriefPolicy | null;
      runner_cleanup?: { source: string; sha256: string; objects: string[]; rule_count: number; order?: RunnerCleanup['order'] };
      named_commands: Array<{ path: string; words: string; node_block: string[]; parameters: BriefParameter[]; parameter_bounds?: string[]; value_domains?: Array<{ parameter: string; reference: string; row: string }>; inverse: { kind: 'paired_sibling' | 'prefix_rule' | 'read_only' | 'not_configuration' | 'runner_cleanup' | 'none_declared'; detail: string; node_block: string[] }; read_only_forms: Array<{ prefix: string; node_block: string[] }>; sibling_syntaxes: { parent_path: string; where: string; total: number; shown: string[]; truncated: number } }>;
      referenced_other_nodes: Array<{ path: string; where: string; included: boolean; node_block: string[] }>;
      missing_paths: string[]; plumb_candidates?: PlumbBriefCandidates;
    };
    prerequisites: { status: 'extracted' | 'partial_recompose_only' | 'none_declared_or_found_in_recompose' | 'recompose_states_unreadable'; from_recompose_states: BriefPrecondition[]; from_product_catalog: string[]; ancestor_command_hints: string[]; manual_scan_required: boolean; scan_reason: string };
    bed_facts: { bed_name: string | null; facts_status: 'extracted_from_frozen_manifest' | 'manifest_unavailable'; segments: BedFacts['segments']; listeners: BedFacts['listeners']; blind: BedFacts['blind']; backends: BedFacts['backends']; unknowns: BedFacts['unknowns']; trigger_types: string[]; forbidden_combinations: string[];
      services?: BedFacts['services'];
      responder_services?: ResponderBriefFact[];
      capture_objects?: string[];
      scripts?: ScriptGuide;
      execution_failure_markers: string[];
      max_wait_seconds?: number;
      plan_envelope: Record<string, unknown> | null;
    };
  };
  prior_device_history: {
    status: 'unavailable_from_hub' | 'none_found' | 'available';
    unavailable_reason?: string;
    disclaimer: string;
    match_key: 'autoid';
    max_entries: 6;
    entries: Array<{
      verification_run: string;
      plan_run: string | null;
      build: string | null;
      ended_at: string | null;
      verdict: string;
      log: string | null;
      sessions: string[];
      device_commands: number | null;
      execution_refused: { total: number; shown: Array<{ command: string; reply: string }> };
      passed_commands?: { total: number; shown: string[] };
      syntax_rejected: { total: number; shown: Array<{ command: string; token?: string }> };
      files_missing?: string;
    }>;
  };
  round_history: {
    status: 'first_round_no_history' | 'has_prior_rounds';
    gate_refusals: PriorRoundRecord['gateRefusals'];
    accepted_notices?: PriorRoundRecord['acceptedNotices'];
    repeated_gate_codes: string[];
    device_evidence: {
      verification_run: string;
      job: string;
      verdict: string;
      runner_verdict?: string;
      pass_review_audit: { where: string; line: string } | null;
      syntax_rejected: Array<{ session?: string; prompt?: string; command: string; token?: string }>;
      execution_refused: Array<{ session?: string; prompt: string; command: string; reply: string[]; echo_cut?: true }>;
      step_excerpts: Array<{
        step_index?: number;
        source: string;
        command: string;
        found: boolean;
        session?: string;
        missing_notice?: string;
        excerpt?: string;
      }>;
      inline_tail: string;
      anomaly_lines: string[];
      log_file: string | null;
      session_files: Record<string, string | null>;
    } | null;
    prior_attribution: {
      round: number | null;
      round_recorded?: boolean;
      source_file: string;
      confidence: 'hypothesis';
      note: string;
      layer?: string;
      disposition?: string;
      judged: string;
      fix_direction: string;
      evidence_quotes: string[];
    } | null;
    unrecorded_attribution?: {
      round: null;
      round_recorded: false;
      source_file: string;
      confidence: 'hypothesis';
      note: string;
      layer?: string;
      disposition?: string;
      judged: string;
      fix_direction: string;
      evidence_quotes: string[];
    } | null;
    rounds: PriorRoundRecord[];
    streak: StreakAnalysis;
  };
}

export interface BuildCompileBriefInput {
  item: unknown;
  index: string;
  knowledge: BriefKnowledge;
  policy: BriefPolicy | null;
  runMeta?: {
    run?: string;
    product?: string;
    version?: string;
    build?: string;
    exclusions?: string[];
  };
  bedFacts?: BedFacts | null;
  triggerTypes?: readonly string[];
  forbiddenCombinations?: readonly string[];
  executionFailureMarkers?: readonly string[];
  maxWaitSeconds?: number | null;
  scripts?: ScriptGuide | null;
  runnerCleanup?: RunnerCleanup | null;
  sessions?: readonly ManagedSession[];
  certification?: Certification;
  allowedCalls?: ReadonlyArray<{ object: string; method: string }>;
  responderServices?: ReadonlyArray<ResponderService>;
  seats?: RuntimeProfile['seats'];
  round?: number;
  attemptLimit?: number;
  mode?: CompileBriefMode;
  targetPlanPath?: string;
  planExists?: boolean;
  priorRounds?: readonly PriorRoundRecord[];
  unrecordedAttribution?: PriorAttributionItem | null;
  scopeRulings?: ReadonlyArray<{target: string; ruling: string}>;
  scopeRulingsSource?: string;
  plumbCandidates?: PlumbBriefCandidates;
  priorDeviceHistory?: CompileBriefV1['prior_device_history'];
  createdAt?: string;
}

const KNOWN_TOP_KEYS = new Set([
  'schema',
  'brief_sha256',
  'identity',
  'task',
  'materials',
  'prior_device_history',
  'round_history',
]);

export function extractOriginalAtoms(item: unknown): CompileBriefAtom[] {
  if (!isRecord(item) || !isRecord(item.fields)) return [];
  const rec = recompositionRecordOf(item) ?? null;
  const sourceAtoms = rec && isRecord(rec.traceability) && Array.isArray(rec.traceability.source_atoms) ? rec.traceability.source_atoms : [];
  if (sourceAtoms.length) {
    return sourceAtoms.filter(isRecord).map((atom, i) => ({
      atom_id: typeof atom.id === 'string' ? atom.id : typeof atom.atom_id === 'string' ? atom.atom_id : `atom_${i + 1}`,
      kind: typeof atom.kind === 'string' ? atom.kind : 'action',
      text: typeof atom.text === 'string' ? atom.text : typeof atom.content === 'string' ? atom.content : '',
      quote_ref: typeof atom.reference === 'string' ? atom.reference : typeof atom.quote_ref === 'string' ? atom.quote_ref : '',
    }));
  }
  return [];
}

export function computeCompileBriefSha256(brief: Omit<CompileBriefV1, 'brief_sha256'> & { brief_sha256?: string }): string {
  const { brief_sha256: _ignored, ...rest } = brief;
  return createHash('sha256').update(canonicalJson(rest), 'utf8').digest('hex');
}

export function buildCompileBrief(input: BuildCompileBriefInput): CompileBriefV1 | null {
  const fields = isRecord(input.item) && isRecord(input.item.fields) ? input.item.fields : null;
  const recomposition = fields ? recompositionOf(input.item) ?? null : null;
  const record = recomposition && isRecord(recomposition.record) ? recomposition.record : null;
  if (!isRecord(input.item) || !fields || !record) return null;

  const execution = executionFacts(fields,recomposition,input.sessions ?? [],input.certification);
  const captureObjects = captureObjectsOf(input.allowedCalls);
  const responderBriefServices = responderServiceFacts({
    services: input.bedFacts?.services,
    responderServices: input.responderServices,
    seats: input.seats,
    sessions: input.sessions,
    execution,
  });
  const segmentScoped = isSegmentScoped(execution, fields.execution_context);
  const round = input.round ?? 1;
  const attemptLimit = input.attemptLimit ?? MAX_ROUNDS;
  const mode: CompileBriefMode = input.mode ?? (round > 1 ? 'rework_device' : 'initial');
  const priorRounds = [...(input.priorRounds ?? [])].sort((a, b) => a.round - b.round);
  const unrecordedAttr: PriorAttributionItem | null = input.unrecordedAttribution ?? null;
  const streak = analyzeRoundHistory({
    currentRound: round,
    attemptLimit,
    rounds: priorRounds,
    unrecordedAttribution: unrecordedAttr,
  });

  const policy = input.policy;
  const filteredPlumbCandidates = segmentScoped && input.plumbCandidates
    ? filterGlobalOnlyPlumbCandidates(input.plumbCandidates, policy, input.knowledge)
    : input.plumbCandidates;
  const extraCommands = (filteredPlumbCandidates?.steps ?? []).flatMap((s) => [
    ...(s.selected?.command ? [s.selected.command] : []),
    ...s.candidates.map((c) => c.command),
  ]);
  const collected = collectKnowledgeSets(recomposition!, record, input.knowledge, extraCommands);
  const commands = segmentScoped
    ? collected.commands.filter((path) => !isGlobalOnlyInBrief(policy, input.knowledge, path))
    : collected.commands;
  const { others, missing } = collected;

  const namedCommands = commands.map((path) => buildNamedCommandEntry(path, input.knowledge, policy, input.runnerCleanup, { excludeGlobalOnly: segmentScoped }));

  let quotedCount = 0;
  const referencedOtherNodes = others.map((path) => {
    const node = input.knowledge.nodes.get(path)!;
    const blockLines = nodeBlock(node);
    const included = quotedCount < QUOTED_BLOCKS && Buffer.byteLength(blockLines.join('\n')) <= QUOTED_BYTES;
    if (included) quotedCount++;
    return { path, where: 'locked knowledge-tree reference', included, node_block: included ? blockLines : [] };
  });

  const adaptations = adaptationRows(record);
  const equivalenceNotes: string[] = [];
  for (const { row } of adaptations) {
    if (typeof row.equivalence_reason === 'string' && row.equivalence_reason.trim()) {
      equivalenceNotes.push(row.equivalence_reason.trim());
    }
  }
  const adaptationParts = adaptationPartsOf(adaptations);
  const unresolvedUnknowns = Array.isArray(record.open_issues)
    ? record.open_issues
        .map(formatRecomposeUnknown)
        .filter((s) => s.length > 0)
    : [];

  const sourceAtoms = isRecord(record.traceability) && Array.isArray(record.traceability.source_atoms) ? record.traceability.source_atoms.filter(isRecord) : [];
  const rawSlots = isRecord(record.expected_results) && Array.isArray(record.expected_results.slots) ? record.expected_results.slots : [];
  const expectationSlots = rawSlots
    .filter(isRecord)
    .filter((slot) => typeof slot.slot_id === 'string')
    .map((slot) => {
      const atom = typeof slot.atom_id === 'string' ? sourceAtoms.find((a) => a.id === slot.atom_id) : undefined;
      return {
        slot: String(slot.slot_id),
        quote_ref: typeof atom?.quote_ref === 'string' ? atom.quote_ref : typeof slot.reference === 'string' ? slot.reference : '',
        text: typeof atom?.text === 'string' ? atom.text : typeof slot.text === 'string' ? slot.text : '',
      };
    });

  const statesReadable = Array.isArray(record.preconditions);
  const fromRecomposeStates: BriefPrecondition[] = [];
  let userRulings: Array<{ source: string; target: string; ruling: string }> = [];
  for (const { row: st, path } of preconditionRows(record)) {
    const atom = typeof st.atom_id === 'string' ? st.atom_id : '';
    const reason = typeof st.summary === 'string' ? st.summary : '';
    const state = typeof st.adjudication_state === 'string' ? st.adjudication_state : '';
    const condition = preconditionOf(st, path);
    if (condition) fromRecomposeStates.push(condition);
    if (state === 'settled' && matchUserDecisionPrefix(reason) !== null) {
      userRulings.push({ source: RECOMPOSE_STATES_ORIGIN, target: atom, ruling: reason });
    }
  }
  userRulings = mergeScopeRulings(userRulings, input.scopeRulings ?? [], new Set([input.item.id, fields.autoid, isRecord(record?.test_case_identifier) ? record.test_case_identifier.id : undefined]), input.scopeRulingsSource ?? SCOPE_RULINGS_ORIGIN);
  const prerequisitesBlock: CompileBriefV1['materials']['prerequisites'] = !statesReadable
    ? {
        status: 'recompose_states_unreadable',
        from_recompose_states: [],
        from_product_catalog: [],
        ancestor_command_hints: [],
        manual_scan_required: true,
        scan_reason: PREREQ_STATES_UNREADABLE_REASON,
      }
    : {
        status: fromRecomposeStates.length > 0 ? 'partial_recompose_only' : 'none_declared_or_found_in_recompose',
        from_recompose_states: fromRecomposeStates,
        from_product_catalog: [],
        ancestor_command_hints: [],
        manual_scan_required: true,
        scan_reason: fromRecomposeStates.length ? PREREQ_PARTIAL_RECOMPOSE_REASON : PREREQ_SCAN_REASON,
      };

  const allGateRefusals = priorRounds.flatMap((r) => r.gateRefusals);
  const allAcceptedNotices = priorRounds.flatMap((r) => r.acceptedNotices ?? []);
  const repeatedGateCodes = consecutiveRepeatedGateCodes(priorRounds);

  const latestDevice = [...priorRounds].reverse().find((r) => r.deviceEvidence)?.deviceEvidence ?? null;
  const latestAttribution: PriorAttributionItem | null = [...priorRounds].reverse().find((r) => r.attribution)?.attribution ?? null;

  const directives: string[] = [];
  if (streak.finalAttempt) {
    directives.push(`Final test-execution round (${round}/${attemptLimit}).`);
  }
  if (streak.varyFormRequired || repeatedGateCodes.length > 0) {
    directives.push('Prior attribution is frozen or the same mechanical gate code recurred across rounds—inspect manual command forms and prerequisites instead of repeating the same failing approach.');
  }
  if (repeatedGateCodes.length > 0) {
    directives.push(`Recurring mechanical gate code(s) ${repeatedGateCodes.join(', ')}: resolve each reported path and field requirement explicitly.`);
  }

  const caseId = record && isRecord(record.test_case_identifier) && typeof record.test_case_identifier.id === 'string' ? record.test_case_identifier.id : '';
  const autoid = typeof fields.autoid === 'string' ? fields.autoid : String(input.item.id ?? '');
  const bedName = input.bedFacts?.bed ?? null;

  const bodyWithoutSha: Omit<CompileBriefV1, 'brief_sha256'> = {
    schema: COMPILE_BRIEF_SCHEMA,
    identity: {
      autoid,
      item_id: String(input.item.id ?? ''),
      index: input.index,
      title: typeof fields.title === 'string' ? fields.title : '',
      product: input.runMeta?.product ?? '',
      version: input.runMeta?.version ?? '',
      build: input.runMeta?.build ?? '',
      run: input.runMeta?.run ?? '',
      knowledge_root: input.knowledge.root,
      round,
      attempt_limit: attemptLimit,
      remaining_attempts: streak.remainingAttempts,
      created_at: input.createdAt ?? new Date().toISOString(),
    },
    task: {
      mode,
      target_plan_path: input.targetPlanPath ?? `plans/${input.index}.json`,
      plan_exists: input.planExists ?? priorRounds.some((r) => Boolean(r.plan)),
      final_attempt: streak.finalAttempt,
      vary_form_required: streak.varyFormRequired,
      directives,
      user_rulings: userRulings,
      exclusions: [...(input.runMeta?.exclusions ?? [])],
    },
    materials: {
      original_case: {
        ...(execution ? {execution} : {}),
        items_file: `items/${input.index}.json`,
        atoms: extractOriginalAtoms(input.item),
        recomposition: {
          receipt: typeof recomposition!.receipt === 'string' ? recomposition!.receipt : '',
          case_id: caseId,
          equivalence_notes: equivalenceNotes,
          ...(adaptationParts.length ? { adaptation_parts: adaptationParts } : {}),
          unresolved_unknowns: unresolvedUnknowns,
          expectation_slots: expectationSlots,
        },
      },
      commands_and_manual: {
        policy_present: policy !== null,
        declared_policy: policy,
        ...(input.runnerCleanup
          ? {
              runner_cleanup: {
                source: input.runnerCleanup.source,
                sha256: input.runnerCleanup.sha256,
                objects: [...input.runnerCleanup.objects],
                rule_count: input.runnerCleanup.rules.length,
                ...(input.runnerCleanup.order ? { order: input.runnerCleanup.order } : {}),
              },
            }
          : {}),
        named_commands: namedCommands,
        referenced_other_nodes: referencedOtherNodes,
        missing_paths: missing.map((p) => decodeURI(p)),
        ...(filteredPlumbCandidates ? { plumb_candidates: filteredPlumbCandidates } : {}),
      },
      prerequisites: prerequisitesBlock,
      bed_facts: {
        bed_name: bedName,
        facts_status: input.bedFacts ? 'extracted_from_frozen_manifest' : 'manifest_unavailable',
        segments: input.bedFacts?.segments ?? [],
        listeners: input.bedFacts?.listeners ?? [],
        blind: input.bedFacts?.blind ?? [],
        backends: input.bedFacts?.backends ?? [],
        ...(input.bedFacts?.services ? { services: input.bedFacts.services } : {}),
        ...(responderBriefServices.length ? { responder_services: responderBriefServices } : {}),
        ...(captureObjects.length ? { capture_objects: captureObjects } : {}),
        ...(input.scripts ? { scripts: input.scripts } : {}),
        unknowns: input.bedFacts?.unknowns ?? [],
        trigger_types: [...(input.triggerTypes ?? [])],
        forbidden_combinations: [...(input.forbiddenCombinations ?? [])],
        execution_failure_markers: [...(input.executionFailureMarkers ?? [])],
        ...(input.maxWaitSeconds ? { max_wait_seconds: input.maxWaitSeconds } : {}),
        plan_envelope: planShell(input.item, observedCalls(execution)),
      },
    },
    prior_device_history: input.priorDeviceHistory ?? {
      status: 'unavailable_from_hub',
      unavailable_reason: PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON,
      disclaimer: PRIOR_DEVICE_HISTORY_DISCLAIMER,
      match_key: 'autoid',
      max_entries: 6,
      entries: [],
    },
    round_history: (() => {
      const attrBase = (attr: PriorAttributionItem, note: string) => ({
        source_file: attr.sourceFile, confidence: 'hypothesis' as const, note,
        ...(attr.layer ? { layer: attr.layer } : {}), ...(attr.disposition ? { disposition: attr.disposition } : {}),
        judged: attr.judged, fix_direction: attr.remedy || attr.fixDirection || '', evidence_quotes: attr.evidenceQuotes,
      });
      return {
        status: (round <= 1 && priorRounds.length === 0 && !unrecordedAttr ? 'first_round_no_history' : 'has_prior_rounds') as 'first_round_no_history' | 'has_prior_rounds',
        gate_refusals: allGateRefusals,
        ...(allAcceptedNotices.length > 0 ? { accepted_notices: allAcceptedNotices } : {}),
        repeated_gate_codes: repeatedGateCodes,
        device_evidence: latestDevice
          ? {
              verification_run: latestDevice.verificationRun, job: latestDevice.job, verdict: latestDevice.verdict,
              ...(latestDevice.runnerVerdict ? { runner_verdict: latestDevice.runnerVerdict } : {}),
              pass_review_audit: latestDevice.passReview, syntax_rejected: latestDevice.syntaxRejected, execution_refused: latestDevice.executionRefused,
              step_excerpts: latestDevice.stepExcerpts.map((s) => ({
                ...(s.stepIndex !== undefined ? { step_index: s.stepIndex } : {}), source: s.source, command: s.commandText, found: s.found,
                ...(s.sessionName ? { session: s.sessionName } : {}), ...(s.missingNotice ? { missing_notice: s.missingNotice } : {}), ...(s.excerpt ? { excerpt: s.excerpt } : {}),
              })),
              inline_tail: latestDevice.inlineTail, anomaly_lines: latestDevice.anomalyLines, log_file: latestDevice.logFile, session_files: latestDevice.sessionFiles,
            }
          : null,
        prior_attribution: latestAttribution ? { round: latestAttribution.round, round_recorded: latestAttribution.roundRecorded ?? latestAttribution.round !== null, ...attrBase(latestAttribution, 'The failure attribution below is an unconfirmed hypothesis from a prior attributor or handoff note; verify it against the raw device outputs above before adopting or discarding it.') } : null,
        ...(unrecordedAttr ? { unrecorded_attribution: { round: null as null, round_recorded: false as const, ...attrBase(unrecordedAttr, 'This attribution came from a note or analysis file without a recorded round; treat it as an unconfirmed hypothesis, not a round-1 fact.') } } : {}),
        rounds: priorRounds,
        streak,
      };
    })(),
  };

  return { ...bodyWithoutSha, brief_sha256: computeCompileBriefSha256(bodyWithoutSha) };
}

export function validateCompileBrief(value: unknown, expectedItem?: unknown): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!isRecord(value)) return { ok: false, problems: ['Brief is not a JSON object'] };
  for (const key of Object.keys(value)) if (!KNOWN_TOP_KEYS.has(key)) problems.push(`Undeclared top-level field: ${key}`);
  if (value.schema !== COMPILE_BRIEF_SCHEMA) problems.push(`schema expects ${COMPILE_BRIEF_SCHEMA}`);

  const serializedBytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (serializedBytes > COMPILE_BRIEF_MAX_BYTES) problems.push(`Brief size ${serializedBytes} bytes exceeds cap ${COMPILE_BRIEF_MAX_BYTES} bytes`);

  const identity = isRecord(value.identity) ? value.identity : null;
  const task = isRecord(value.task) ? value.task : null;
  const materials = isRecord(value.materials) ? value.materials : null;
  const priorHistory = isRecord(value.prior_device_history) ? value.prior_device_history : null;
  const roundHistory = isRecord(value.round_history) ? value.round_history : null;
  if (!identity || !task || !materials || !priorHistory || !roundHistory) {
    problems.push('Missing required top-level section(s) (identity/task/materials/prior_device_history/round_history)');
    return { ok: false, problems };
  }

  const round = typeof identity.round === 'number' ? identity.round : -1;
  const limit = typeof identity.attempt_limit === 'number' ? identity.attempt_limit : -1;
  const remaining = typeof identity.remaining_attempts === 'number' ? identity.remaining_attempts : -1;
  if (!Number.isInteger(round) || round < 1) problems.push('identity.round expects a positive integer');
  if (!Number.isInteger(limit) || limit < 1) problems.push('identity.attempt_limit expects a positive integer');
  if (round >= 1 && limit >= 1 && remaining !== Math.max(0, limit - round)) problems.push('identity.remaining_attempts does not equal max(0, attempt_limit - round)');

  if (typeof value.brief_sha256 !== 'string') problems.push('Missing brief_sha256');
  else {
    try { if (value.brief_sha256 !== computeCompileBriefSha256(value as unknown as CompileBriefV1)) problems.push('brief_sha256 does not match canonical digest (brief may be stale or hand-edited)'); }
    catch { problems.push('brief_sha256 calculation failed: brief contains invalid JSON value'); }
  }

  const orig = isRecord(materials.original_case) ? materials.original_case : null;
  const atoms = orig && Array.isArray(orig.atoms) ? orig.atoms : null;
  if (!atoms) problems.push('materials.original_case.atoms expects an array');
  else if (expectedItem !== undefined) {
    const expectedAtoms = extractOriginalAtoms(expectedItem);
    if (isRecord(expectedItem) && isRecord(expectedItem.fields)) {
      const basis = executionFacts(expectedItem.fields,recompositionOf(expectedItem),[]);
      const actual = isRecord(orig?.execution) ? orig.execution : {};
      if (canonicalJson(actual.path ?? []) !== canonicalJson(basis?.path ?? []) ||
          canonicalJson(actual.claims ?? []) !== canonicalJson(basis?.claims ?? []))
        problems.push('original_case.execution does not match the source item path or recomposition quotes');
    }
    if (atoms.length !== expectedAtoms.length) problems.push(`original_case.atoms count (${atoms.length}) does not match source item (${expectedAtoms.length})`);
    else {
      for (let i = 0; i < expectedAtoms.length; i++) {
        const a = isRecord(atoms[i]) ? atoms[i] : {};
        if (a.text !== expectedAtoms[i].text || a.quote_ref !== expectedAtoms[i].quote_ref) { problems.push(`original_case.atoms[${i}] does not match source item text or quote_ref`); break; }
      }
    }
  }

  // A grouped record carries each original condition and adaptation, with its own evidence. A brief
  // saved before the grouping was read must not be used as if it disclosed the complete record.
  const adaptationParts = isRecord(orig?.recomposition) ? orig.recomposition.adaptation_parts : undefined;
  if (adaptationParts !== undefined && (!Array.isArray(adaptationParts) || adaptationParts.some(part => !isRecord(part) ||
      typeof part.atom !== 'string' || typeof part.path !== 'string' || typeof part.action !== 'string' ||
      typeof part.equivalence_reason !== 'string' || typeof part.load_bearing !== 'boolean' ||
      [part.commands, part.equivalence_refs, part.conditions].some(values => !Array.isArray(values) || values.some(value => typeof value !== 'string'))))) {
    problems.push('original_case.recomposition.adaptation_parts has invalid shape');
  }
  const sourceRecord = expectedItem === undefined ? null : recompositionRecordOf(expectedItem);
  if (isRecord(sourceRecord)) {
    const expected = adaptationPartsOf(adaptationRows(sourceRecord));
    if (canonicalJson(adaptationParts ?? []) !== canonicalJson(expected)) problems.push('original_case.recomposition.adaptation_parts do not match the recorded adaptations');
  }

  const cmdManual = isRecord(materials.commands_and_manual) ? materials.commands_and_manual : null;
  const rootHex = typeof identity.knowledge_root === 'string' && /^[0-9a-f]{64}$/.test(identity.knowledge_root) ? identity.knowledge_root : '';
  if (cmdManual) {
    for (const nc of Array.isArray(cmdManual.named_commands) ? cmdManual.named_commands : []) {
      if (!isRecord(nc)) continue;
      if (isRecord(nc.sibling_syntaxes) && Array.isArray(nc.sibling_syntaxes.shown) && nc.sibling_syntaxes.shown.length > SIBLINGS) problems.push(`sibling_syntaxes.shown exceeds ${SIBLINGS}-item cap`);
      if (rootHex && Array.isArray(nc.node_block) && nc.node_block.some((line) => typeof line === 'string' && (line.includes('Ref tree:') || line.includes('引用 tree:')) && !line.includes(`tree:${rootHex}/`))) {
        problems.push(`Command node reference is not anchored to knowledge_root ${rootHex}`);
      }
    }
    const includedOthers = (Array.isArray(cmdManual.referenced_other_nodes) ? cmdManual.referenced_other_nodes : []).filter((n) => isRecord(n) && n.included === true);
    if (includedOthers.length > QUOTED_BLOCKS) problems.push(`referenced_other_nodes included count exceeds ${QUOTED_BLOCKS}`);
    for (const n of includedOthers) if (isRecord(n) && Array.isArray(n.node_block) && Buffer.byteLength(n.node_block.join('\n')) > QUOTED_BYTES) problems.push(`referenced_other_nodes block exceeds ${QUOTED_BYTES} bytes`);
    if (cmdManual.plumb_candidates !== undefined) {
      const pc = isRecord(cmdManual.plumb_candidates) ? cmdManual.plumb_candidates : null;
      if (!pc || (pc.status !== 'unconfirmed' && pc.status !== '未确认') || (pc.decided_by !== 'model' && pc.decided_by !== '模型') || !Array.isArray(pc.steps)) problems.push('commands_and_manual.plumb_candidates requires status=unconfirmed, decided_by=model, and steps[]');
    }
  }

  const prereqs = isRecord(materials.prerequisites) ? materials.prerequisites : null;
  if (!prereqs) problems.push('Missing materials.prerequisites');
  else {
    const hasRecomp = Array.isArray(prereqs.from_recompose_states) && prereqs.from_recompose_states.length > 0;
    const hasCatalog = Array.isArray(prereqs.from_product_catalog) && prereqs.from_product_catalog.length > 0;
    if (!hasRecomp && !hasCatalog) {
      if (prereqs.status === 'recompose_states_unreadable') {
        if (prereqs.manual_scan_required !== true || typeof prereqs.scan_reason !== 'string' || !prereqs.scan_reason.includes('preconditions')) problems.push('If preconditions is unreadable, prerequisites.status requires recompose_states_unreadable and scan_reason naming preconditions');
      } else if (prereqs.status !== 'none_declared_or_found_in_recompose' || prereqs.manual_scan_required !== true) problems.push('If prerequisites are empty, prerequisites.status requires none_declared_or_found_in_recompose and manual_scan_required === true');
    }
    if (hasRecomp && !hasCatalog && (prereqs.status !== 'partial_recompose_only' || prereqs.manual_scan_required !== true)) problems.push('If only recomposition prerequisites exist, prerequisites.status requires partial_recompose_only and manual_scan_required === true');
    if (hasCatalog && prereqs.status !== 'extracted') problems.push('If product-catalog prerequisites exist, prerequisites.status requires extracted');
    if (isRecord(sourceRecord)) {
      const expected = preconditionRows(sourceRecord).flatMap(({ row, path }) => path === undefined ? [] : [preconditionOf(row, path)!]);
      const actual = (Array.isArray(prereqs.from_recompose_states) ? prereqs.from_recompose_states : []).filter(row => isRecord(row) && row.part !== undefined);
      if (canonicalJson(actual) !== canonicalJson(expected)) problems.push('materials.prerequisites.from_recompose_states do not match the recorded condition parts');
    }
  }

  const entries = Array.isArray(priorHistory.entries) ? priorHistory.entries : null;
  if (!entries || entries.length > 6) problems.push('prior_device_history.entries expects an array of at most 6 items');
  if (priorHistory.match_key !== 'autoid') problems.push('prior_device_history.match_key expects autoid');
  if (priorHistory.disclaimer !== PRIOR_DEVICE_HISTORY_DISCLAIMER) problems.push('prior_device_history.disclaimer does not match current version');
  if (!['unavailable_from_hub', 'none_found', 'available'].includes(String(priorHistory.status))) problems.push('prior_device_history.status expects unavailable_from_hub, none_found, or available');
  if (entries && (entries.length === 0) !== (priorHistory.status !== 'available')) problems.push('prior_device_history.entries requires >= 1 item when status is available, and 0 items otherwise');
  const counted = (v: unknown): boolean => isRecord(v) && Number.isInteger(v.total) && Array.isArray(v.shown) && v.shown.every((r) => isRecord(r) && typeof r.command === 'string');
  for (const [at, entry] of (entries ?? []).entries()) {
    if (!isRecord(entry) || typeof entry.verification_run !== 'string' || typeof entry.verdict !== 'string' || !(entry.log === null || typeof entry.log === 'string') || !Array.isArray(entry.sessions) || !entry.sessions.every((name) => typeof name === 'string')
      || !(entry.device_commands === null || Number.isInteger(entry.device_commands)) || !counted(entry.execution_refused) || !counted(entry.syntax_rejected)) {
      problems.push(`prior_device_history.entries[${at}] has invalid shape: requires verification_run, verdict, log, sessions, device_commands, execution_refused, and syntax_rejected`);
    }
    if (isRecord(entry) && entry.passed_commands !== undefined && !(isRecord(entry.passed_commands) && Number.isInteger(entry.passed_commands.total) && Array.isArray(entry.passed_commands.shown) && entry.passed_commands.shown.every((line) => typeof line === 'string'))) problems.push(`prior_device_history.entries[${at}].passed_commands requires integer total and string[] shown`);
  }

  if (isRecord(roundHistory.device_evidence)) {
    const tail = typeof roundHistory.device_evidence.inline_tail === 'string' ? roundHistory.device_evidence.inline_tail : '';
    const anomalies = Array.isArray(roundHistory.device_evidence.anomaly_lines) ? roundHistory.device_evidence.anomaly_lines : [];
    if (tail.length > INLINE_TAIL_CHARS) problems.push(`device_evidence.inline_tail exceeds ${INLINE_TAIL_CHARS}-char cap`);
    if (anomalies.length > MAX_ANOMALY_LINES) problems.push(`device_evidence.anomaly_lines exceeds ${MAX_ANOMALY_LINES}-line cap`);
  }
  for (const key of ['prior_attribution', 'unrecorded_attribution'] as const) {
    const attr = roundHistory[key];
    if (isRecord(attr) && attr.confidence !== 'hypothesis') problems.push(`round_history.${key}.confidence expects hypothesis`);
  }

  if (round > 1 && (task.mode === 'rework_device' || task.mode === 'rework_gate')) {
    if (roundHistory.status !== 'has_prior_rounds') problems.push('On round 2+ rework, round_history.status cannot be first_round_no_history');
    const gateCount = Array.isArray(roundHistory.gate_refusals) ? roundHistory.gate_refusals.length : 0;
    const roundsList = Array.isArray(roundHistory.rounds) ? roundHistory.rounds : [];
    const hasUnrecorded = isRecord(roundHistory.unrecorded_attribution);
    if (gateCount === 0 && roundHistory.device_evidence === null && roundsList.length === 0 && !hasUnrecorded) problems.push('Round 2+ rework brief requires at least one of prior gate refusals, device evidence, prior rounds, or unrecorded attribution');
    const streak = isRecord(roundHistory.streak) ? roundHistory.streak : null;
    const repeatedCodes = Array.isArray(roundHistory.repeated_gate_codes) ? roundHistory.repeated_gate_codes.length : 0;
    const hasFrozen =
      roundsList.some((r) => isRecord(r) && isRecord(r.attribution) && r.attribution.disposition === 'frozen') ||
      (isRecord(roundHistory.unrecorded_attribution) && roundHistory.unrecorded_attribution.disposition === 'frozen');
    if ((repeatedCodes > 0 || hasFrozen || streak?.varyFormRequired === true) && task.vary_form_required !== true) {
      problems.push('If a gate code repeats or attribution is frozen, task.vary_form_required requires true');
    }
  }

  return { ok: problems.length === 0, problems };
}

const USER_DECISION_PREFIXES = ['User decision: ', '用户决定：', '使用者决定：'] as const;
function matchUserDecisionPrefix(text: string): string | null {
  for (const prefix of USER_DECISION_PREFIXES) {
    if (text.startsWith(prefix)) return prefix;
  }
  return null;
}

function mergeScopeRulings(existing: CompileBriefV1['task']['user_rulings'], rulings: ReadonlyArray<{target:string;ruling:string}>, targets: ReadonlySet<unknown>, source: string): CompileBriefV1['task']['user_rulings'] {
  const result = [...existing];
  for (const row of rulings) {
    const prefix = matchUserDecisionPrefix(row.ruling);
    if (!targets.has(row.target) || prefix === null || !row.ruling.slice(prefix.length).trim()) throw new CallFailure('invalid_parameters', 'Ruling from scope.md is not bound to this case ID or lacks a user-decision prefix', 'Fix the case ID and user-decision prefix in scope.md, then retry');
    if (!result.some(old => old.target === row.target && old.ruling === row.ruling)) result.push({source,...row,from_scope:true});
  }
  return result;
}

export function withScopeUserRulings(brief: CompileBriefV1, rulings: ReadonlyArray<{target:string;ruling:string}>, source = SCOPE_RULINGS_ORIGIN): CompileBriefV1 {
  const result = structuredClone(brief);
  const targets = new Set([brief.identity.item_id, brief.identity.autoid, brief.materials.original_case.recomposition.case_id]);
  result.task.user_rulings = mergeScopeRulings(result.task.user_rulings.filter(row => row.from_scope !== true && row.source !== SCOPE_RULINGS_ORIGIN), rulings, targets, source);
  result.brief_sha256 = computeCompileBriefSha256(result);
  return result;
}

/** What to do about prerequisites is said to the writer alone: an analyst has no look-up tool, and was told not to search the files that hold the manual. */
export function renderPrerequisiteLines(prereqs: CompileBriefV1['materials']['prerequisites'], forWriter = true): string[] {
  const explanation = !forWriter ? (prereqs.from_recompose_states.length || prereqs.from_product_catalog.length ? 'Those that the recomposition or the product catalog declares stand below, and there can be others. One that a bound execution context or a registered service meets is provided by the run environment.' : 'The recomposition and the product catalog declare none that could be read, which does not prove that there is none.')
    : prereqs.status === 'recompose_states_unreadable' ? PREREQ_STATES_UNREADABLE_REASON
    : prereqs.from_product_catalog.length ? `Extracted ${prereqs.from_product_catalog.length} prerequisite(s) from the product catalog; still check same-build manual text and examples.`
    : prereqs.from_recompose_states.length ? PREREQ_PARTIAL_RECOMPOSE_REASON : PREREQ_SCAN_REASON;
  const out: string[] = [...wrapProseLine(`- Prerequisite check status (${prereqs.status}): `, explanation)];
  out.push(...renderPreconditionRows(prereqs.from_recompose_states));
  for (const item of prereqs.from_product_catalog) out.push(...wrapProseLine('  · Source: product catalog: ', item));
  for (const hint of prereqs.ancestor_command_hints) out.push(...wrapProseLine('  · Source: ancestor command hint: ', hint));
  return out;
}

/** What a condition of a record is to the writer: something to set up, something the recomposer takes as settled, or neither. A condition without a state says it by its status. */
export const conditionKind = (row: BriefPrecondition): 'to_set_up' | 'settled' | 'open' =>
  row.state === 'missing_prerequisite' || row.state === '' && row.part?.status === 'missing' ? 'to_set_up' : row.state === 'settled' ? 'settled' : 'open';
function renderPreconditionRows(rows: readonly BriefPrecondition[]): string[] {
  const out: string[] = [];
  for (const pre of rows) {
    const part = pre.part, detail = part ? `, ${part.path}${part.id ? `, id ${part.id}` : ''}${part.status ? `, status ${part.status}` : ''}` : '';
    out.push(...wrapProseLine(`  · Source: recomposition record (${pre.origin ?? RECOMPOSE_STATES_ORIGIN})${pre.state ? `, state ${pre.state}` : ''}, atom ${pre.atom}${detail}: `, pre.reason || 'Declared prerequisite'));
    for (const line of pre.prerequisites) out.push(...wrapProseLine('    - ', line));
    if (part) for (const [field, value] of Object.entries(part)) {
      if (field !== 'path' && field !== 'id' && field !== 'status') out.push(...wrapProseLine(`    ${field}: `, typeof value === 'string' ? value : JSON.stringify(value)));
    }
  }
  return out;
}

function renderAdaptationParts(parts: readonly BriefAdaptationPart[]): string[] {
  if (parts.length === 0) return [];
  const out = [`- Individual recomposition adaptations (${parts.length}, in recorded order):`];
  for (const { atom, path, ...part } of parts) {
    out.push(`  · Atom ${atom}, ${path}`);
    for (const [field, value] of Object.entries(part)) {
      if (Array.isArray(value)) {
        out.push(`    ${field} (${value.length}):`);
        for (const [index, entry] of value.entries()) out.push(...wrapProseLine(`      ${index + 1}. `, typeof entry === 'string' ? entry : JSON.stringify(entry)));
      } else out.push(...wrapProseLine(`    ${field}: `, String(value)));
    }
  }
  return out;
}

export function renderPriorDeviceHistoryLines(priorHistory: CompileBriefV1['prior_device_history'], opts: { prefixKey?: string } = {}): string[] {
  const statusLabel = opts.prefixKey ? `${opts.prefixKey}=${priorHistory.status}` : priorHistory.status;
  if (priorHistory.status === 'unavailable_from_hub') return wrapProseLine(`- Prior test-execution history (${statusLabel}): `, `Unavailable. ${priorHistory.unavailable_reason ?? PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON}`);
  if (priorHistory.status === 'none_found' || priorHistory.entries.length === 0) return wrapProseLine(`- Prior test-execution history (${statusLabel}): `, `None of the test executions that the Hub listed when this compile began is of this case (matched by ${priorHistory.match_key}, 0 entries).`);
  const out: string[] = [...wrapProseLine(`- Prior test-execution history (${statusLabel}, ${priorHistory.entries.length} entries matched by ${priorHistory.match_key}): `, priorHistory.disclaimer)];
  const folderOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1), nameOf = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  for (const entry of priorHistory.entries) {
    const facts = [`run ${entry.verification_run}`, entry.plan_run ? `plan ${entry.plan_run}` : 'plan unrecorded', entry.build ? `build ${entry.build}` : 'build unrecorded', entry.ended_at ? `ended ${entry.ended_at}` : 'end time unrecorded', `verdict ${entry.verdict}`].join(' | ');
    const parts: string[] = [];
    if (entry.log) parts.push(`run log ${entry.log}`);
    if (entry.sessions.length) {
      const folder = folderOf(entry.sessions[0]!), together = entry.sessions.every((p) => folderOf(p) === folder);
      parts.push(together ? `${entry.sessions.length} session file(s) in ${folder}: ${entry.sessions.map(nameOf).join(', ')}` : `sessions ${entry.sessions.join(', ')}`);
    }
    if (!entry.log && !entry.sessions.length) parts.push(entry.files_missing ?? DEVICE_OUTPUT_NOT_LOCAL);
    if (entry.device_commands !== null) parts.push(`${entry.device_commands} device command(s) issued in session (full text in log and sessions)`);
    if (entry.execution_refused.total > 0) parts.push(`${entry.execution_refused.total} execution refusal(s)${entry.execution_refused.total > entry.execution_refused.shown.length ? ` (first ${entry.execution_refused.shown.length} shown)` : ''}: ${entry.execution_refused.shown.map((r) => `"${r.command}" -> "${r.reply}"`).join('; ')}`);
    if (entry.syntax_rejected.total > 0) parts.push(`${entry.syntax_rejected.total} syntax rejection(s)${entry.syntax_rejected.total > entry.syntax_rejected.shown.length ? ` (first ${entry.syntax_rejected.shown.length} shown)` : ''}: ${entry.syntax_rejected.shown.map((r) => `"${r.command}"${r.token ? ` (at ${r.token})` : ''}`).join('; ')}`);
    out.push(...wrapProseLine(`  · [${facts}] `, parts.join('; ')));
    if (entry.passed_commands?.shown.length) {
      const { total, shown } = entry.passed_commands;
      out.push(`    Commands sent step-by-step by this passing plan (${total} in log${total > shown.length ? `, first ${shown.length} shown` : ''}; prefixes only—full text in run log above):`);
      shown.forEach((line, at) => out.push(`      ${at + 1}. ${line}`));
    }
  }
  return out;
}

/** The trigger hosts that share no segment with a device under test in an address family, with their addresses in it. In one compile 32 to 37 of the 71 first-round failures were a missing route back to such a host. */
export function hostsAway(bf: Pick<CompileBriefV1['materials']['bed_facts'], 'segments' | 'trigger_types'>): Array<{ device: string; addresses: string[] }> {
  const away: Array<{ device: string; addresses: string[] }> = [];
  for (const family of ['ipv4', 'ipv6']) {
    const segments = bf.segments.filter((segment) => segment.family === family), near = new Set<string>(), all = new Map<string, string[]>();
    if (!segments.some((segment) => segment.members.some((m) => m.type === 'load-balancer'))) continue;
    for (const segment of segments) for (const member of segment.members) {
      if (!bf.trigger_types.includes(member.type)) continue;
      all.set(member.device, [...(all.get(member.device) ?? []), member.address]);
      if (segment.members.some((m) => m.type === 'load-balancer')) near.add(member.device);
    }
    for (const [device, addresses] of all) if (!near.has(device)) away.push({ device, addresses });
  }
  return away;
}

export function renderBedFactsLines(bf: CompileBriefV1['materials']['bed_facts'], opts: { heading?: boolean } = {}): string[] {
  const out: string[] = [];
  if (bf.facts_status === 'manifest_unavailable') {
    if (opts.heading) out.push('## Test-environment facts (manifest_unavailable)');
    out.push(...wrapProseLine(`- Test-environment facts (${bf.bed_name ?? 'unspecified'} / manifest_unavailable): `, 'Frozen inventory manifest is missing or profile selected no usable environment; segments, listeners, and blind zones cannot be listed—check environment config instead of guessing addresses.'));
  } else {
    if (opts.heading) out.push(`## Test-environment facts (${bf.bed_name ?? 'unknown'})`);
    const segDesc = bf.segments.length > 0 ? bf.segments.map((s) => `${s.subnet}(${s.family})[${s.members.map((m) => `${m.device}(${m.type})@${m.address}`).join(', ')}]`).join('; ') : 'none';
    out.push(...wrapProseLine(opts.heading ? `- Segments (${bf.segments.length}): ` : `- Test environment ${bf.bed_name ?? 'unknown'} (${bf.segments.length} segment(s)): `, segDesc));
    out.push(...wrapProseLine('  · Listeners (in parentheses: same-subnet trigger hosts): ', bf.listeners.map((l) => `${l.device}@${l.address}${Array.isArray(l.triggers) && l.triggers.length > 0 ? ` (${l.triggers.map((t) => `${t.device}@${t.address}`).join(', ')})` : ''}`).join('; ') || 'none'));
    out.push(...wrapProseLine('  · Blind addresses (don\'t use as listener/trigger targets): ', bf.blind.map((b) => `${b.device}@${b.address}`).join(', ') || 'none'));
    const away = hostsAway(bf);
    if (away.length) out.push(...wrapProseLine('  · Hosts on no segment of the device: ', `${away.map((h) => `${h.device}@${h.addresses.join('/')}`).join(', ')}. The inventory states no route between them and the device: a request from such a host may reach it through a router, and the device cannot answer it without a route back to that host's segment.`));
    out.push(...wrapProseLine('  · Backend services/servers (backends): ', bf.backends.map((b) => `${b.device}@${b.address}${b.service ? `(${b.service})` : ''}`).join(', ') || 'none'));
    if (bf.unknowns.length > 0) out.push(...wrapProseLine('  · Devices with unknown interfaces (unknowns): ', bf.unknowns.map((u) => `${u.device} (${u.reason})`).join('; ')));
  }
  if (bf.facts_status === 'extracted_from_frozen_manifest') out.push(...serviceLines(bf.services));
  out.push(...responderServiceLines(bf.responder_services), ...captureLines(bf.capture_objects), ...scriptGuideLines(bf.scripts));
  if (bf.max_wait_seconds) out.push(`  · Longest wait step and longest keywords.timeout of the executor (max_wait_seconds): ${bf.max_wait_seconds} s`);
  if (bf.trigger_types.length > 0) out.push(...wrapProseLine('  · Trigger device types (trigger_types): ', bf.trigger_types.join(', ')));
  if (bf.forbidden_combinations.length > 0) out.push(...wrapProseLine('  · Disallowed combinations (forbidden_combinations): ', bf.forbidden_combinations.join('; ')));
  if (bf.execution_failure_markers.length > 0) out.push(...wrapProseLine('  · Declared execution failure markers: ', bf.execution_failure_markers.join(' | ')));
  return out;
}

export function renderSupplementaryDisclosureLines(brief: CompileBriefV1): string[] {
  const out: string[] = [];
  out.push(...executionLines(brief.materials.original_case.execution));
  const { unresolved_unknowns: unknowns, equivalence_notes: eqNotes } = brief.materials.original_case.recomposition;
  if (unknowns.length > 0) {
    out.push(`- Unresolved recomposition open issues (unresolved_unknowns, ${unknowns.length}):`);
    for (const u of unknowns) {
      out.push(...wrapProseLine('  · ', u));
    }
  }
  if (eqNotes.length > 0) {
    out.push(`- Recomposition equivalence notes (equivalence_notes, ${eqNotes.length}):`);
    for (const note of eqNotes) {
      out.push(...wrapProseLine('  · ', note));
    }
  }
  out.push(...renderAdaptationParts(brief.materials.original_case.recomposition.adaptation_parts ?? []));
  if (brief.task.exclusions.length > 0) {
    out.push(...wrapProseLine('- Run-level exclusions: ', brief.task.exclusions.join(', ')));
  }
  if (brief.materials.commands_and_manual.missing_paths.length > 0) {
    out.push(
      ...wrapProseLine(
        '- Missing knowledge-tree paths (look up via cmd-lookup.ts --heads/--param; don\'t read or search raw knowledge/*.txt): ',
        brief.materials.commands_and_manual.missing_paths.join(', '),
      ),
    );
  }
  return out;
}

export function renderCompileBriefMd(brief: CompileBriefV1): string {
  const { identity, task, materials, prior_device_history: priorHistory, round_history: roundHistory } = brief;
  const out: string[] = [
    `# Authoring Brief ${identity.index} (test-execution round ${identity.round}/${identity.attempt_limit}, mode ${task.mode}): ${identity.title}`,
    '',
    `- Item: ${identity.item_id} (autoid: ${identity.autoid}); locked knowledge root: ${identity.knowledge_root}; brief digest: ${brief.brief_sha256.slice(0, 12)}`,
    `- Target plan file: ${task.target_plan_path}; remaining test-execution rounds: ${identity.remaining_attempts}${task.final_attempt ? ' (final test-execution round)' : ''}`,
    '',
  ];

  if (task.directives.length > 0) {
    out.push('## Deterministic round directives');
    for (const d of task.directives) out.push(`- ${d}`);
    out.push('');
  }

  if (task.user_rulings.length) out.push('## User decisions and provenance', ...task.user_rulings.map(row => `- [${row.target}] (${row.source}): ${row.ruling}`), '');

  out.push('## Prerequisites and prior history disclosure');
  out.push(...renderPrerequisiteLines(materials.prerequisites), ...renderPriorDeviceHistoryLines(priorHistory), ...renderBedFactsLines(materials.bed_facts, {heading:true}), ...renderSupplementaryDisclosureLines(brief), '');

  if (roundHistory.status === 'has_prior_rounds' && (roundHistory.rounds.length > 0 || roundHistory.unrecorded_attribution)) {
    const ua = roundHistory.unrecorded_attribution
      ? {
          round: null,
          roundRecorded: false,
          sourceFile: roundHistory.unrecorded_attribution.source_file,
          confidence: 'hypothesis' as const,
          judged: roundHistory.unrecorded_attribution.judged,
          remedy: roundHistory.unrecorded_attribution.fix_direction,
          ...(roundHistory.unrecorded_attribution.layer ? { layer: roundHistory.unrecorded_attribution.layer } : {}),
          ...(roundHistory.unrecorded_attribution.disposition ? { disposition: roundHistory.unrecorded_attribution.disposition } : {}),
          evidenceQuotes: roundHistory.unrecorded_attribution.evidence_quotes,
        }
      : undefined;
    out.push(
      renderPriorRoundsMarkdown({
        caseRef: identity.autoid || identity.item_id,
        currentRound: identity.round,
        rounds: roundHistory.rounds,
        streak: roundHistory.streak,
        ...(ua ? { unrecordedAttribution: ua } : {}),
      }),
      '',
    );
  }

  out.push(`## Original test-case atoms (${materials.original_case.atoms.length}, verbatim)`);
  for (const atom of materials.original_case.atoms) {
    out.push(`- [${atom.atom_id} | ${atom.kind}] ${atom.text}${atom.quote_ref ? ` (${atom.quote_ref})` : ''}`);
  }

  out.push('', `## Commands cited by recomposition (${materials.commands_and_manual.named_commands.length})`);
  const rc = materials.commands_and_manual.runner_cleanup;
  if (rc) out.push(`- ${runnerCleanupSummaryText(rc, rc.rule_count)}`);
  for (const cmd of materials.commands_and_manual.named_commands) {
    out.push('', `### ${cmd.words}`, ...cmd.node_block, ...commandExtrasLines(cmd));
    out.push(`Undo (${cmd.inverse.kind}: ${cmd.inverse.detail}):`, ...cmd.inverse.node_block);
  }

  const pc = materials.commands_and_manual.plumb_candidates;
  if (pc && pc.steps.length > 0) {
    out.push(
      '',
      `## Plumb pre-selected command candidates (status: ${pc.status}, decided_by: ${pc.decided_by}${pc.model_version ? `, model: ${pc.model_version}` : ''})`,
      'Candidates below are unconfirmed retrieval hints only; verify syntax and parameter specs against the locked command tree and manual before authoring.',
    );
    for (const st of pc.steps) {
      const sel = st.selected ? `${st.selected.command} (${st.selected.path})` : (st.none_selected ? 'none' : 'none');
      const warn = st.rejected ? ' [rejected]' : st.review_required ? ' [review required: Plumb choice in review band]' : '';
      out.push(`- Step ${st.step_index} (${st.step_text}): candidate \`${sel}\`${warn}${st.selected?.definition ? `; syntax: ${st.selected.definition.split('\n')[0]}` : ''}`);
    }
  }

  if (materials.bed_facts.plan_envelope) out.push('', PLAN_SHELL_HEADING, '', ...planShellLines(materials.bed_facts.plan_envelope, materials.original_case.atoms.map((atom) => ({ reference: atom.quote_ref, text: atom.text })), materials.bed_facts.bed_name));
  return out.join('\n') + '\n';
}
