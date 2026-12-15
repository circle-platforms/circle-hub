import { recompositionOf, recompositionRecordOf } from './late.ts';
import { createHash } from 'node:crypto';
import type { BedFacts } from './bed.ts';
import type { RunnerCleanup } from './runtime-contract.ts';
import { canonicalJson } from './canonical-json.ts';
import { selectedCatalog, type LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { within } from './generated/skills/command-tools/command-check/command-policy.ts';
import { entryLines, nodeLines } from './generated/skills/command-tools/command-check/knowledge-text.ts';
import { readValueDomainClaims, type ValueDomainClaim } from './generated/skills/command-tools/command-check/value-domain.ts';
import { VERDICT, labelOf, type Verdict } from './generated/vocabulary.ts';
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
import { isRecord, wrapProseLine, CallFailure } from './text.ts';
import { SCOPE_RULINGS_ORIGIN } from './scope.ts';

export interface BriefNode { path: string; children: Array<{ name: string; path: string }>; entries: Array<{ kind?: string; statement: string; reference: string; applicability?: string; fragments?: string[]; parameter?: { commands: string[]; name: string }; data?: Record<string, unknown> }> }
export interface BriefPolicy { inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives: string[][]; read_only: string[]; configuration_access?: string[]; credentials?: Array<{ command_prefix: string; parameter: number; source: string }> }
export interface BriefParameter { name: string; statement: string; reference: string }
export interface BriefKnowledge { root: string; nodes: Map<string, BriefNode>; lines: Map<string, { file: string; line: number; count: number }>; parameters?: Map<string, BriefParameter[]>; valueDomains?: readonly unknown[] }

export function parameterRows(nodes: Iterable<BriefNode>): Map<string, BriefParameter[]> {
  const out = new Map<string, BriefParameter[]>();
  for (const node of nodes) for (const entry of node.entries) {
    if (!entry.parameter) continue;
    for (const command of entry.parameter.commands) {
      const rows = out.get(command) ?? [];
      if (!rows.some((row) => row.reference === entry.reference)) rows.push({ name: entry.parameter.name, statement: entry.statement, reference: entry.reference });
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
  const secrets = (Array.isArray(value.credentials) ? value.credentials : []).filter(isRecord).filter((row) => typeof row.command_prefix === 'string' && typeof row.parameter === 'number' && typeof row.source === 'string')
    .map((row) => ({ command_prefix: row.command_prefix as string, parameter: row.parameter as number, source: row.source as string }));
  return { inverse_rules: rules, inverse_alternatives: pairs, read_only: value.read_only.filter((prefix): prefix is string => typeof prefix === 'string'), ...(levels?.length ? { configuration_access: levels } : {}), ...(secrets.length ? { credentials: secrets } : {}) };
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

export function planEnvelope(item: unknown, bed: string | null): Record<string, unknown> | null {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : null;
  if (!isRecord(item) || typeof item.id !== 'string' || !fields) return null;
  const recomposition = recompositionOf(item) ?? null;
  const record = recomposition && isRecord(recomposition.record) ? recomposition.record : null;
  const quotes = (Array.isArray(fields.expected_nodes) ? fields.expected_nodes : []).filter(isRecord)
    .filter((node) => typeof node.reference === 'string' && typeof node.text === 'string').map((node) => ({ reference: node.reference, text: node.text }));
  const slots = (record && isRecord(record.expected_results) && Array.isArray(record.expected_results.slots) ? record.expected_results.slots : []).filter(isRecord).filter((slot) => typeof slot.slot_id === 'string').map((slot) => ({ slot: slot.slot_id, assertions: [] }));
  const caseId = record && isRecord(record.test_case_identifier) && typeof record.test_case_identifier.id === 'string' ? record.test_case_identifier.id : '';
  return {
    item: item.id, handling: 'handled',
    slots: { plan: [{
      text: '', quotes,
      data: {
        bucket: bed ?? '', blocks: [], replacements: [], steps: [], expects: [],
        ...(record ? { recomposition: { receipt: typeof recomposition!.receipt === 'string' ? recomposition!.receipt : '', ...(recomposition!.late === true && typeof recomposition!.record_sha256 === 'string' ? { record_sha256: recomposition!.record_sha256 } : {}), case_id: caseId, slots, rebindings: [] } } : {}),
      },
    }] },
  };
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
        if (Array.isArray(p.values) && p.values.length) bits.push(`one of ${p.values.map(String).join('|')}`);
        if (p.minimum !== undefined || p.maximum !== undefined) bits.push(`range ${p.minimum ?? ''}..${p.maximum ?? ''}`);
        if (p.minLength !== undefined || p.maxLength !== undefined) bits.push(`length ${p.minLength ?? 0}..${p.maxLength ?? ''}`);
        if (p.default !== undefined && p.default !== '') bits.push(`default ${JSON.stringify(p.default)}`);
        if (bits.length) parts.push(`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`);
      }
      if (parts.length) out.push(`Parameter ranges: ${parts.join('; ')}`);
    }
  }
  return [...new Set(out)];
}

export interface AuthoringBrief { text: string; commands: string[]; others: string[]; missing: string[] }
function collectKnowledgeSets(
  recomposition: Record<string, unknown>,
  record: Record<string, unknown>,
  knowledge: BriefKnowledge,
  extraLines: readonly string[] = [],
): { commands: string[]; others: string[]; missing: string[] } {
  const named = new Set<string>(referencedPaths(recomposition, knowledge.root));
  const topWords = new Set((knowledge.nodes.get(COMMANDS)?.children ?? []).map((c) => c.name));
  const candidates: string[] = [...extraLines];
  const actions = isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  for (const action of actions) {
    const row = isRecord(action) && isRecord(action.adaptation) ? action.adaptation : null;
    if (row && Array.isArray(row.commands)) {
      for (const line of row.commands) if (typeof line === 'string' && line.trim()) candidates.push(line);
    }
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
function runnerCleanupSummaryText(cleanup: RunnerCleanup): string {
  const tailText = cleanup.order?.tail.length ? `; these actions run at the end of cleanup: ${cleanup.order.tail.join(', ')}` : '';
  const beforeText = cleanup.order?.before.length ? `; order: ${cleanup.order.before.map(([a, b]) => `${a} before ${b}`).join(', ')}` : '';
  return `Runner cleanup (${cleanup.source}@${cleanup.sha256.slice(0, 12)}): for cleanup objects ${cleanup.objects.join(', ')}, before case 2 and when the workbook closes, compare each sent configuration line with the prefixes and use the first hit (${cleanup.rules.length} rules${tailText}${beforeText}). A configuration whose enumeration or sibling command is a declared pair still writes that same-device inverse in cleanup:true first, then leaves the rest to the runner. Runner cleanup does not replace that pair. A change that hits no rule, or is not on a cleanup object, still writes its same-device inverse in cleanup:true, in reverse order. Do not write the runner's own closing clear or save command in cleanup:true; when the case itself must run it, write it only in main.`;
}
function runnerCleanupRuleNote(cleanup: RunnerCleanup, hit: RunnerCleanupBriefHit): string {
  const clearsText = hit.clears?.length ? `, cleanup command ${hit.clears.map((c) => `"${c}"`).join(', ')}` : '';
  const tailText = hit.inTail ? ', runs at the end of cleanup' : '';
  return `cleanup objects ${cleanup.objects.join(', ')} hit rule ${hit.rule + 1}${hit.line !== null ? ` (${cleanup.source} line ${hit.line})` : ''}, prefix "${hit.prefix}"${clearsText}${tailText}`;
}

type NamedCommandEntry = CompileBriefV1['materials']['commands_and_manual']['named_commands'][number];

export function buildNamedCommandEntry(
  path: string,
  knowledge: BriefKnowledge,
  policy: BriefPolicy | null,
  runnerCleanup: RunnerCleanup | null | undefined,
): NamedCommandEntry {
  const node = knowledge.nodes.get(path)!, cmdWords = words(path);
  const parameters = [...(knowledge.parameters?.get(cmdWords) ?? [])];
  const parameterBounds = signatureBounds(node);
  const claims = readValueDomainClaims(knowledge.valueDomains ?? []).filter((c) => c.commands.includes(cmdWords));
  const valueDomains = claims.map((c) => ({ parameter: c.parameter, reference: c.reference, row: c.row }));
  let inverse: NamedCommandEntry['inverse'] = { kind: 'none_declared', detail: 'The product declares no single inverse rule for this command.', node_block: [] };
  const readOnlyForms: Array<{ prefix: string; node_block: string[] }> = [];
  const runnerHit = runnerCleanupMatch(runnerCleanup, cmdWords);
  const runnerNote = runnerHit
    ? `; also covered by runner cleanup (${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}). Unless the value is a declared pair, cleanup:true may be omitted on a cleanup object. Do not write the runner's closing clear or save command in cleanup:true`
    : '';
  if (policy) {
    const outside = levelsOutsideConfiguration(policy, node);
    if (policy.read_only.some((prefix) => within(path, canonicalPath(prefix)))) {
      inverse = { kind: 'read_only', detail: 'This command is under a read-only prefix the product declares.', node_block: [] };
    } else if (outside) {
      inverse = { kind: 'not_configuration', detail: `This command's levels ${outside.join(', ')} are not configuration levels the product declares, so it needs no inverse.`, node_block: [] };
    } else {
      const paired = pairedSibling(policy, knowledge, path), invRule = paired ? null : inverseOf(policy, path);
      if (paired) {
        inverse = {
          kind: 'paired_sibling',
          detail: `Paired values the product declares, ${paired.pair.join('/')}: the sibling command${runnerHit ? `; ${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; still write the same-device inverse in cleanup:true first, then leave the rest to the runner` : ''}`,
          node_block: nodeBlock(paired.node),
        };
      } else if (invRule) {
        const carried = invRule.rule.leading_parameters === undefined ? '' : `, and the inverse keeps the first ${invRule.rule.leading_parameters} parameters of this command`;
        const target = knowledge.nodes.get(invRule.path);
        inverse = {
          kind: 'prefix_rule',
          detail: `Product rule ${invRule.rule.source_prefix} → ${invRule.rule.inverse_prefix}${carried}${runnerNote}`,
          node_block: target?.entries.length ? nodeBlock(target) : [],
        };
      } else if (runnerHit) {
        inverse = {
          kind: 'runner_cleanup',
          detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; cleanup:true is not required. Do not put the runner's closing clear or save command in cleanup:true (when the case itself must run it, write it only in main).`,
          node_block: [],
        };
      }
      for (const prefix of policy.read_only) {
        const form = readOnlyForm(knowledge, canonicalPath(prefix), path);
        if (form) readOnlyForms.push({ prefix, node_block: nodeBlock(form) });
      }
    }
  } else if (runnerHit) {
    inverse = {
      kind: 'runner_cleanup',
      detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}; cleanup:true is not required. Do not put the runner's closing clear or save command in cleanup:true (when the case itself must run it, write it only in main).`,
      node_block: [],
    };
  }
  const parent = knowledge.nodes.get(path.slice(0, path.lastIndexOf('/')));
  const siblings = (parent?.children ?? [])
    .filter((child) => canonicalPath(child.path) !== path)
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
      shown: siblings.slice(0, SIBLINGS).map((s) => syntaxLine(s) ?? `${words(canonicalPath(s.path))} … (${s.children.length} child nodes below)`),
      truncated: Math.max(0, siblings.length - SIBLINGS),
    },
  };
}

function commandExtrasLines(cmd: Pick<NamedCommandEntry, 'parameter_bounds' | 'value_domains' | 'parameters'>): string[] {
  const out: string[] = [...(cmd.parameter_bounds ?? [])];
  if (cmd.value_domains?.length) {
    out.push(`Manual value limits (value_domains, ${cmd.value_domains.length}):`);
    for (const v of cmd.value_domains) out.push(`· 引用 ${v.reference}`, v.row);
  }
  if (cmd.parameters.length) {
    out.push(`Manual notes on this command's parameters (${cmd.parameters.length} lines, verbatim):`);
    for (const row of cmd.parameters) out.push(...entryLines(row));
  }
  return out;
}

function inverseHeading(cmd: { inverse: { kind: string; detail: string } }): string {
  if (cmd.inverse.kind === 'read_only' || cmd.inverse.kind === 'not_configuration' || cmd.inverse.kind === 'none_declared') return cmd.inverse.detail;
  if (cmd.inverse.kind === 'runner_cleanup') return `Runner cleanup (do not hand-write cleanup:true): ${cmd.inverse.detail.replace('cleanup:true is not required. Do not put the runner\'s closing clear or save command in cleanup:true (when the case itself must run it, write it only in main).', 'Do not write it in cleanup:true.')}`;
  return `Inverse (${cmd.inverse.detail}):`;
}

export const RECORDS_DIRECTORY = 'records';
export function authoringBrief(item: unknown, index: string, knowledge: BriefKnowledge, policy: BriefPolicy | null, bed: string | null = null, runnerCleanup: RunnerCleanup | null = null): AuthoringBrief | null {
  const fields = isRecord(item) && isRecord(item.fields) ? item.fields : null;
  const recomposition = fields ? recompositionOf(item) ?? null : null;
  const record = recomposition && isRecord(recomposition.record) ? recomposition.record : null;
  if (!isRecord(item) || !fields || !record) return null;
  const { commands, others, missing } = collectKnowledgeSets(recomposition!, record, knowledge);
  const shown = new Set<string>();
  const dedup = (path: string, lines: string[]): string[] => { const c = canonicalPath(path); if (shown.has(c)) return [`(${path} is already above)`]; shown.add(c); return lines; };
  const out: string[] = [
    `# Writing brief ${index}: ${typeof fields.title === 'string' ? fields.title : ''}`,
    '',
    `The download runtime extracts this from items/${index}.json, run.json and the locked command tree. It is facts only: not a judgment and not a plan. It holds the locked-tree entries for the commands this recomposition names, parameter ranges and value_domains limits, the manual note for each parameter, the inverses the product declares, the commands the same words reach under a read-only prefix, sibling command syntax, the other cited extracts, and the plan-file shell. The full recomposition record is ${RECORDS_DIRECTORY}/${index}.json, taken together with the receipt in the shell. Do not read late.json again: it is the collection of every item, and its receipt changes every time one is accepted. It is disclosed and not checked. What is missing is queried with cmd-lookup.ts --param/--heads. Do not read or search the raw knowledge/*.txt files whole. Each entry is preceded by a line "· 引用 tree:…". That line is a label, not the text; copy the reference from it. The text is what follows, up to the next "· 引用" line or "# " line, verbatim, including full-width punctuation and **. A quotation is a contiguous copy of those text lines, with no label and no ellipsis you add. When a label ends with "源 <file> 行 <start>-<end>", the entries of that node are ordered by those source line numbers; adjacent numbers are adjacent in the source. An entry without "源" is listed in the Hub's order (category, then text), which is not the manual's order.`,
    '',
    `Item ${String(item.id ?? '')}. Locked root ${knowledge.root}.`,
    '',
    'An action the executor rules turn off is written with a device command method this build has open, and the correspondence is stated. When expects or a criterion is a model judgment, take the device\'s own words and write the rationale. A length placeholder expands deterministically ({{domain:N|prefix|suffix}} and {{name:N|prefix|suffix}} are expanded before the local check and before submission). A value made at run time is taken with CAPTURE or SELECT_CELL and then named with {}; do not guess a value that was not taken.',
  ];
  if (policy) out.push(`Command rules the product declares (command_policy in run.json): read-only prefixes ${policy.read_only.join(', ') || 'none'}; paired values ${policy.inverse_alternatives.map((pair) => pair.join('/')).join(', ') || 'none'}.`
    + (policy.inverse_alternatives.length ? ' Order in which a check accepts an inverse: when an enumerated parameter takes one of a declared pair, the inverse is the same command with the other value; when the last word is one of a pair and a sibling command has the other value, the inverse is that sibling; otherwise the prefix rule applies.' : ''));
  else out.push('run.json has no command rules declared by the product (command_policy), so inverses and read-only commands are not listed below.');
  if (runnerCleanup) out.push(runnerCleanupSummaryText(runnerCleanup));
  out.push('', `## Commands the recomposition names (${commands.length})`);
  if (!commands.length) out.push('', 'The recomposition names no command in the locked tree. For a command form, run cmd-lookup.ts --heads \'<prefix>\' and --param \'<command words>\'. Do not search the raw knowledge/ files.');
  for (const path of commands) {
    const cmd = buildNamedCommandEntry(path, knowledge, policy, runnerCleanup);
    out.push('', `### ${cmd.words}`, ...dedup(path, cmd.node_block), ...commandExtrasLines(cmd));
    for (const secret of policy?.credentials ?? []) if (within(path, secret.command_prefix)) out.push(`口令位：这条命令的第 ${secret.parameter + 1} 个参数是产品声明的口令位（依据：${secret.source}），带这个参数的命令不发到设备。`);
    const invLabel = inverseHeading(cmd);
    if (cmd.inverse.kind === 'paired_sibling') out.push(invLabel, ...dedup(pairedSibling(policy!, knowledge, path)!.node.path, cmd.inverse.node_block));
    else if (cmd.inverse.kind === 'prefix_rule') {
      const inv = inverseOf(policy!, path)!;
      out.push(invLabel, ...(cmd.inverse.node_block.length ? dedup(inv.path, cmd.inverse.node_block) : [`The command this rule produces, ${decodeURI(inv.path)}, is not in the locked command tree.`]));
    } else out.push(invLabel);
    for (const ro of cmd.read_only_forms) {
      const form = readOnlyForm(knowledge, canonicalPath(ro.prefix), path);
      out.push(`The same words under the read-only prefix ${ro.prefix}:`, ...(form ? dedup(form.path, ro.node_block) : ro.node_block));
    }
    if (cmd.sibling_syntaxes.total > 0) {
      out.push(`Sibling commands (${cmd.sibling_syntaxes.total} more under ${cmd.sibling_syntaxes.parent_path}; ${cmd.sibling_syntaxes.where}):`);
      for (const s of cmd.sibling_syntaxes.shown) out.push(`· ${s}`);
      if (cmd.sibling_syntaxes.truncated > 0) out.push(`(${cmd.sibling_syntaxes.truncated} more are not listed; list them with --heads)`);
    }
  }
  out.push('', `## Other nodes the recomposition names (${others.length})`);
  let quoted = 0;
  for (const path of others) {
    const node = knowledge.nodes.get(path)!, text = nodeBlock(node);
    if (quoted < QUOTED_BLOCKS && Buffer.byteLength(text.join('\n')) <= QUOTED_BYTES) { quoted++; out.push('', 'Quoted extract (locked knowledge tree):', ...dedup(node.path, text)); }
    else out.push('', `# ${node.path}`, '(Over the inline byte limit. Query the gap with cmd-lookup.ts. Do not read or grep the raw knowledge/*.txt files whole.)');
  }
  if (missing.length) out.push('', '## Paths the record names that the locked root does not hold', ...missing.map((path) => `- ${decodeURI(path)}`));
  const envelope = planEnvelope(item, bed);
  if (envelope) out.push('', '## Plan-file shell for this case',
    '',
    `One JSON file for one item. The shape the Hub accepts: the plan slot is a list of one statement, the statement is {text, quotes, data}, and the plan is in data (the field list is <技能目录>/tools/plan-fields.md and slots.schema.json; an example is examples/submit-result.json). The item number, the original expectation and its reference, ${bed === null ? '' : 'bucket (the automated test environment this run selected), '}the recomposition receipt, the case number and the grounds of the judgment are already filled. The writing model fills what is empty (a plan-ir@1 is lowered into this shape; its field list is <技能目录>/tools/plan-ir.md). An empty required field is refused. A deletion or an absence uses op:"not_found". A model checkpoint is used only when the expectation node has no literal.`,
    '',
    '```json', JSON.stringify(envelope, null, 2), '```');
  return { text: out.join('\n') + '\n', commands, others, missing };
}

export const COMPILE_BRIEF_SCHEMA = 'compile-brief@1';
export const COMPILE_BRIEF_MAX_BYTES = 512 * 1024;
export const PRIOR_DEVICE_HISTORY_DISCLAIMER =
  'These are earlier device runs of the same original case: device text from other plans on the build of that time. It shows how the device answered then. It is not the basis of this run\'s expectation.';
export const PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON =
  'The run directory has no history.json: this download did not ask the Hub for earlier device-run records.';
export const DEVICE_OUTPUT_NOT_LOCAL = 'This run\'s device output was not downloaded locally';
const priorVerdictLabel = (verdict: string): string => (VERDICT as readonly string[]).includes(verdict) ? `（${labelOf('verdict', verdict as Verdict)}）` : '';
export const PREREQ_SCAN_REASON =
  'This brief extracted no preconditions from the recomposition record or the product catalogue. That does not show there are no others. Before writing, still check the preselected extracts for this build and the preconditions and examples cmd-lookup.ts returns. Do not read or search the raw knowledge/*.txt files whole.';
export const PREREQ_PARTIAL_RECOMPOSE_REASON = 'Known preconditions below were extracted from the recomposition record (record.preconditions). This brief did not extract product-catalogue preconditions. Still confirm the others from the preselected extracts and cmd-lookup.ts.';
export const PREREQ_STATES_UNREADABLE_REASON =
  'The recomposition record\'s preconditions could not be read (an array was expected). That does not show there are no preconditions. Check the shape of the recomposition record before writing.';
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
  const body = [missing, reason].filter(Boolean).join('; reason: ');
  if (atom || body || nextAction || audience || due) {
    const prefix = atom ? `[atom ${atom}] ` : '';
    const details: string[] = [];
    if (nextAction) details.push(`next: ${nextAction}`);
    if (audience) details.push(`who: ${audience}`);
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
export interface PlumbBriefCandidates { status: '未确认'; decided_by: '模型'; model_version: string | null; source_file?: string; steps: PlumbBriefCandidateStep[] }

export interface CompileBriefV1 {
  schema: typeof COMPILE_BRIEF_SCHEMA; brief_sha256: string;
  identity: { autoid: string; item_id: string; index: string; title: string; product: string; version: string; build: string; run: string; knowledge_root: string; round: number; attempt_limit: number; remaining_attempts: number; created_at: string };
  task: { mode: CompileBriefMode; target_plan_path: string; plan_exists: boolean; final_attempt: boolean; vary_form_required: boolean; directives: string[]; user_rulings: Array<{ source: string; target: string; ruling: string; from_scope?: true }>; exclusions: string[] };
  materials: {
    original_case: { items_file: string; atoms: CompileBriefAtom[]; recomposition: { receipt: string; case_id: string; equivalence_notes: string[]; unresolved_unknowns: string[]; expectation_slots: Array<{ slot: string; quote_ref: string; text: string }> } };
    commands_and_manual: {
      policy_present: boolean; declared_policy: BriefPolicy | null;
      runner_cleanup?: { source: string; sha256: string; objects: string[]; rule_count: number; order?: RunnerCleanup['order'] };
      named_commands: Array<{ path: string; words: string; node_block: string[]; parameters: BriefParameter[]; parameter_bounds?: string[]; value_domains?: Array<{ parameter: string; reference: string; row: string }>; inverse: { kind: 'paired_sibling' | 'prefix_rule' | 'read_only' | 'not_configuration' | 'runner_cleanup' | 'none_declared'; detail: string; node_block: string[] }; read_only_forms: Array<{ prefix: string; node_block: string[] }>; sibling_syntaxes: { parent_path: string; where: string; total: number; shown: string[]; truncated: number } }>;
      referenced_other_nodes: Array<{ path: string; where: string; included: boolean; node_block: string[] }>;
      missing_paths: string[]; plumb_candidates?: PlumbBriefCandidates;
    };
    prerequisites: { status: 'extracted' | 'partial_recompose_only' | 'none_declared_or_found_in_recompose' | 'recompose_states_unreadable'; from_recompose_states: Array<{ atom: string; reason: string; prerequisites: string[]; state: string; origin: typeof RECOMPOSE_STATES_ORIGIN }>; from_product_catalog: string[]; ancestor_command_hints: string[]; manual_scan_required: boolean; scan_reason: string };
    bed_facts: { bed_name: string | null; facts_status: 'extracted_from_frozen_manifest' | 'manifest_unavailable'; segments: BedFacts['segments']; listeners: BedFacts['listeners']; blind: BedFacts['blind']; backends: BedFacts['backends']; unknowns: BedFacts['unknowns']; trigger_types: string[]; forbidden_combinations: string[];
      execution_failure_markers: string[];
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
  runnerCleanup?: RunnerCleanup | null;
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

  const extraCommands = (input.plumbCandidates?.steps ?? []).flatMap((s) => [
    ...(s.selected?.command ? [s.selected.command] : []),
    ...s.candidates.map((c) => c.command),
  ]);
  const { commands, others, missing } = collectKnowledgeSets(recomposition!, record, input.knowledge, extraCommands);
  const policy = input.policy;

  const namedCommands = commands.map((path) => buildNamedCommandEntry(path, input.knowledge, policy, input.runnerCleanup));

  let quotedCount = 0;
  const referencedOtherNodes = others.map((path) => {
    const node = input.knowledge.nodes.get(path)!;
    const blockLines = nodeBlock(node);
    const included = quotedCount < QUOTED_BLOCKS && Buffer.byteLength(blockLines.join('\n')) <= QUOTED_BYTES;
    if (included) quotedCount++;
    return { path, where: 'locked knowledge-tree quotation', included, node_block: included ? blockLines : [] };
  });

  const actions = isRecord(record.test_inputs) && Array.isArray(record.test_inputs.actions) ? record.test_inputs.actions : [];
  const equivalenceNotes: string[] = [];
  for (const action of actions) {
    const row = isRecord(action) && isRecord(action.adaptation) ? action.adaptation : null;
    if (row && typeof row.equivalence_reason === 'string' && row.equivalence_reason.trim()) {
      equivalenceNotes.push(row.equivalence_reason.trim());
    }
  }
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
  const statesSource: unknown[] = Array.isArray(record.preconditions) ? record.preconditions : [];
  const fromRecomposeStates: Array<{
    atom: string;
    reason: string;
    prerequisites: string[];
    state: string;
    origin: typeof RECOMPOSE_STATES_ORIGIN;
  }> = [];
  let userRulings: Array<{ source: string; target: string; ruling: string }> = [];
  for (const st of statesSource.filter(isRecord)) {
    const atom = typeof st.atom_id === 'string' ? st.atom_id : '';
    const reason = typeof st.summary === 'string' ? st.summary : '';
    const state = typeof st.adjudication_state === 'string' ? st.adjudication_state : '';
    const prereqs = Array.isArray(st.source_refs) ? st.source_refs.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    if (state === 'missing_prerequisite' || st.status === 'missing' || prereqs.length > 0) {
      fromRecomposeStates.push({ atom, reason, prerequisites: prereqs, state, origin: RECOMPOSE_STATES_ORIGIN });
    }
    if (state === 'settled' && reason.startsWith('使用者决定：')) {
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
    directives.push(`Last attempt this case has (round ${round}/${attemptLimit}): the retry limit for this case is reached. Check every precondition and every expectation before you submit again.`);
  }
  if (streak.varyFormRequired || repeatedGateCodes.length > 0) {
    directives.push('Failure analysis is frozen, or the same mechanical-rule code was not accepted across rounds. This round must check the manual\'s command form and the preconditions. Do not resubmit the same failed wording with only a small edit.');
  }
  if (repeatedGateCodes.length > 0) {
    directives.push(`Mechanical-rule codes ${repeatedGateCodes.join(', ')} were not accepted across rounds. Clear each one against its path and field requirements.`);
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
        items_file: `items/${input.index}.json`,
        atoms: extractOriginalAtoms(input.item),
        recomposition: {
          receipt: typeof recomposition!.receipt === 'string' ? recomposition!.receipt : '',
          case_id: caseId,
          equivalence_notes: equivalenceNotes,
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
        ...(input.plumbCandidates ? { plumb_candidates: input.plumbCandidates } : {}),
      },
      prerequisites: prerequisitesBlock,
      bed_facts: {
        bed_name: bedName,
        facts_status: input.bedFacts ? 'extracted_from_frozen_manifest' : 'manifest_unavailable',
        segments: input.bedFacts?.segments ?? [],
        listeners: input.bedFacts?.listeners ?? [],
        blind: input.bedFacts?.blind ?? [],
        backends: input.bedFacts?.backends ?? [],
        unknowns: input.bedFacts?.unknowns ?? [],
        trigger_types: [...(input.triggerTypes ?? [])],
        forbidden_combinations: [...(input.forbiddenCombinations ?? [])],
        execution_failure_markers: [...(input.executionFailureMarkers ?? [])],
        plan_envelope: planEnvelope(input.item, bedName),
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
        prior_attribution: latestAttribution ? { round: latestAttribution.round, round_recorded: latestAttribution.roundRecorded ?? latestAttribution.round !== null, ...attrBase(latestAttribution, 'The failure analysis below is an unconfirmed hypothesis from the failure-analysis subagent or a handoff note. Before you adopt or reject it, check it against the device output above.') } : null,
        ...(unrecordedAttr ? { unrecorded_attribution: { round: null as null, round_recorded: false as const, ...attrBase(unrecordedAttr, 'This analysis comes from a delivery note or a failure-analysis file whose round was not recorded. It is an unconfirmed hypothesis. It is not the conclusion of round 1.') } } : {}),
        rounds: priorRounds,
        streak,
      };
    })(),
  };

  return { ...bodyWithoutSha, brief_sha256: computeCompileBriefSha256(bodyWithoutSha) };
}

export function validateCompileBrief(value: unknown, expectedItem?: unknown): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!isRecord(value)) return { ok: false, problems: ['The brief is not a JSON object'] };
  for (const key of Object.keys(value)) if (!KNOWN_TOP_KEYS.has(key)) problems.push(`Undeclared top-level field: ${key}`);
  if (value.schema !== COMPILE_BRIEF_SCHEMA) problems.push(`schema must be ${COMPILE_BRIEF_SCHEMA}`);

  const serializedBytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (serializedBytes > COMPILE_BRIEF_MAX_BYTES) problems.push(`The brief is ${serializedBytes} bytes, over the limit of ${COMPILE_BRIEF_MAX_BYTES}`);

  const identity = isRecord(value.identity) ? value.identity : null;
  const task = isRecord(value.task) ? value.task : null;
  const materials = isRecord(value.materials) ? value.materials : null;
  const priorHistory = isRecord(value.prior_device_history) ? value.prior_device_history : null;
  const roundHistory = isRecord(value.round_history) ? value.round_history : null;
  if (!identity || !task || !materials || !priorHistory || !roundHistory) {
    problems.push('Missing a core top-level block (identity/task/materials/prior_device_history/round_history)');
    return { ok: false, problems };
  }

  const round = typeof identity.round === 'number' ? identity.round : -1;
  const limit = typeof identity.attempt_limit === 'number' ? identity.attempt_limit : -1;
  const remaining = typeof identity.remaining_attempts === 'number' ? identity.remaining_attempts : -1;
  if (!Number.isInteger(round) || round < 1) problems.push('identity.round must be a positive integer');
  if (!Number.isInteger(limit) || limit < 1) problems.push('identity.attempt_limit must be a positive integer');
  if (round >= 1 && limit >= 1 && remaining !== Math.max(0, limit - round)) problems.push('identity.remaining_attempts must equal max(0, attempt_limit - round)');

  if (typeof value.brief_sha256 !== 'string') problems.push('brief_sha256 is missing');
  else {
    try { if (value.brief_sha256 !== computeCompileBriefSha256(value as unknown as CompileBriefV1)) problems.push('brief_sha256 does not match the canonical serialization (the brief is stale or was edited by hand)'); }
    catch { problems.push('brief_sha256 could not be computed: the brief holds a value JSON cannot encode'); }
  }

  const orig = isRecord(materials.original_case) ? materials.original_case : null;
  const atoms = orig && Array.isArray(orig.atoms) ? orig.atoms : null;
  if (!atoms) problems.push('materials.original_case.atoms must be an array');
  else if (expectedItem !== undefined) {
    const expectedAtoms = extractOriginalAtoms(expectedItem);
    if (atoms.length !== expectedAtoms.length) problems.push(`original_case.atoms has ${atoms.length} rows; the original item has ${expectedAtoms.length}`);
    else {
      for (let i = 0; i < expectedAtoms.length; i++) {
        const a = isRecord(atoms[i]) ? atoms[i] : {};
        if (a.text !== expectedAtoms[i].text || a.quote_ref !== expectedAtoms[i].quote_ref) { problems.push(`original_case.atoms[${i}] does not match the original item's text or quotation`); break; }
      }
    }
  }

  const cmdManual = isRecord(materials.commands_and_manual) ? materials.commands_and_manual : null;
  const rootHex = typeof identity.knowledge_root === 'string' && /^[0-9a-f]{64}$/.test(identity.knowledge_root) ? identity.knowledge_root : '';
  if (cmdManual) {
    for (const nc of Array.isArray(cmdManual.named_commands) ? cmdManual.named_commands : []) {
      if (!isRecord(nc)) continue;
      if (isRecord(nc.sibling_syntaxes) && Array.isArray(nc.sibling_syntaxes.shown) && nc.sibling_syntaxes.shown.length > SIBLINGS) problems.push(`sibling_syntaxes.shown is over the limit of ${SIBLINGS}`);
      if (rootHex && Array.isArray(nc.node_block) && nc.node_block.some((line) => typeof line === 'string' && line.includes('引用 tree:') && !line.includes(`tree:${rootHex}/`))) {
        problems.push(`A command-node quotation is not anchored to the current knowledge_root ${rootHex}`);
      }
    }
    const includedOthers = (Array.isArray(cmdManual.referenced_other_nodes) ? cmdManual.referenced_other_nodes : []).filter((n) => isRecord(n) && n.included === true);
    if (includedOthers.length > QUOTED_BLOCKS) problems.push(`referenced_other_nodes included is over the limit of ${QUOTED_BLOCKS}`);
    for (const n of includedOthers) if (isRecord(n) && Array.isArray(n.node_block) && Buffer.byteLength(n.node_block.join('\n')) > QUOTED_BYTES) problems.push(`One referenced_other_nodes block is over ${QUOTED_BYTES} bytes`);
    if (cmdManual.plumb_candidates !== undefined) {
      const pc = isRecord(cmdManual.plumb_candidates) ? cmdManual.plumb_candidates : null;
      if (!pc || pc.status !== '未确认' || pc.decided_by !== '模型' || !Array.isArray(pc.steps)) problems.push('commands_and_manual.plumb_candidates must set status=未确认, decided_by=模型, and a steps array');
    }
  }

  const prereqs = isRecord(materials.prerequisites) ? materials.prerequisites : null;
  if (!prereqs) problems.push('materials.prerequisites is missing');
  else {
    const hasRecomp = Array.isArray(prereqs.from_recompose_states) && prereqs.from_recompose_states.length > 0;
    const hasCatalog = Array.isArray(prereqs.from_product_catalog) && prereqs.from_product_catalog.length > 0;
    if (!hasRecomp && !hasCatalog) {
      if (prereqs.status === 'recompose_states_unreadable') {
        if (prereqs.manual_scan_required !== true || typeof prereqs.scan_reason !== 'string' || !prereqs.scan_reason.includes('preconditions')) problems.push('When preconditions cannot be read, prerequisites.status must be recompose_states_unreadable and scan_reason must name that path');
      } else if (prereqs.status !== 'none_declared_or_found_in_recompose' || prereqs.manual_scan_required !== true) problems.push('When no precondition is listed, prerequisites.status must be none_declared_or_found_in_recompose and manual_scan_required === true');
    }
    if (hasRecomp && !hasCatalog && (prereqs.status !== 'partial_recompose_only' || prereqs.manual_scan_required !== true)) problems.push('Recomposition preconditions alone require partial_recompose_only, and the manual still has to be checked');
    if (hasCatalog && prereqs.status !== 'extracted') problems.push('Product-catalogue preconditions require status extracted');
  }

  const entries = Array.isArray(priorHistory.entries) ? priorHistory.entries : null;
  if (!entries || entries.length > 6) problems.push('prior_device_history.entries must be an array of at most 6');
  if (priorHistory.match_key !== 'autoid') problems.push('prior_device_history.match_key must be autoid');
  if (priorHistory.disclaimer !== PRIOR_DEVICE_HISTORY_DISCLAIMER) problems.push('prior_device_history.disclaimer is not this version\'s sentence');
  if (!['unavailable_from_hub', 'none_found', 'available'].includes(String(priorHistory.status))) problems.push('prior_device_history.status must be unavailable_from_hub, none_found or available');
  if (entries && (entries.length === 0) !== (priorHistory.status !== 'available')) problems.push('prior_device_history.status available needs at least one entry; every other status needs an empty entries array');
  const counted = (v: unknown): boolean => isRecord(v) && Number.isInteger(v.total) && Array.isArray(v.shown) && v.shown.every((r) => isRecord(r) && typeof r.command === 'string');
  for (const [at, entry] of (entries ?? []).entries()) {
    if (!isRecord(entry) || typeof entry.verification_run !== 'string' || typeof entry.verdict !== 'string' || !(entry.log === null || typeof entry.log === 'string') || !Array.isArray(entry.sessions) || !entry.sessions.every((name) => typeof name === 'string')
      || !(entry.device_commands === null || Number.isInteger(entry.device_commands)) || !counted(entry.execution_refused) || !counted(entry.syntax_rejected)) {
      problems.push(`prior_device_history.entries[${at}] has the wrong shape: it needs verification_run, verdict, log, sessions, device_commands, execution_refused and syntax_rejected`);
    }
    if (isRecord(entry) && entry.passed_commands !== undefined && !(isRecord(entry.passed_commands) && Number.isInteger(entry.passed_commands.total) && Array.isArray(entry.passed_commands.shown) && entry.passed_commands.shown.every((line) => typeof line === 'string'))) problems.push(`prior_device_history.entries[${at}].passed_commands needs an integer total and a shown array of strings`);
  }

  if (isRecord(roundHistory.device_evidence)) {
    const tail = typeof roundHistory.device_evidence.inline_tail === 'string' ? roundHistory.device_evidence.inline_tail : '';
    const anomalies = Array.isArray(roundHistory.device_evidence.anomaly_lines) ? roundHistory.device_evidence.anomaly_lines : [];
    if (tail.length > INLINE_TAIL_CHARS) problems.push(`device_evidence.inline_tail is over the limit of ${INLINE_TAIL_CHARS} characters`);
    if (anomalies.length > MAX_ANOMALY_LINES) problems.push(`device_evidence.anomaly_lines is over the limit of ${MAX_ANOMALY_LINES}`);
  }
  for (const key of ['prior_attribution', 'unrecorded_attribution'] as const) {
    const attr = roundHistory[key];
    if (isRecord(attr) && attr.confidence !== 'hypothesis') problems.push(`round_history.${key}.confidence must be hypothesis`);
  }

  if (round > 1 && (task.mode === 'rework_device' || task.mode === 'rework_gate')) {
    if (roundHistory.status !== 'has_prior_rounds') problems.push('From round 2, a rework brief\'s round_history.status must not be first_round_no_history');
    const gateCount = Array.isArray(roundHistory.gate_refusals) ? roundHistory.gate_refusals.length : 0;
    const roundsList = Array.isArray(roundHistory.rounds) ? roundHistory.rounds : [];
    const hasUnrecorded = isRecord(roundHistory.unrecorded_attribution);
    if (gateCount === 0 && roundHistory.device_evidence === null && roundsList.length === 0 && !hasUnrecorded) problems.push('From round 2, a rework brief needs one of: the previous round\'s mechanical-rule refusal, device evidence, a prior plan, or a failure analysis whose round was not recorded');
    const streak = isRecord(roundHistory.streak) ? roundHistory.streak : null;
    const repeatedCodes = Array.isArray(roundHistory.repeated_gate_codes) ? roundHistory.repeated_gate_codes.length : 0;
    const hasFrozen =
      roundsList.some((r) => isRecord(r) && isRecord(r.attribution) && r.attribution.disposition === 'frozen') ||
      (isRecord(roundHistory.unrecorded_attribution) && roundHistory.unrecorded_attribution.disposition === 'frozen');
    if ((repeatedCodes > 0 || hasFrozen || streak?.varyFormRequired === true) && task.vary_form_required !== true) {
      problems.push('task.vary_form_required must be true when the same mechanical-rule code was not accepted across rounds or failure analysis is frozen');
    }
  }

  return { ok: problems.length === 0, problems };
}

function mergeScopeRulings(existing: CompileBriefV1['task']['user_rulings'], rulings: ReadonlyArray<{target:string;ruling:string}>, targets: ReadonlySet<unknown>, source: string): CompileBriefV1['task']['user_rulings'] {
  const result = [...existing];
  for (const row of rulings) {
    if (!targets.has(row.target) || !row.ruling.startsWith('使用者决定：') || !row.ruling.slice('使用者决定：'.length).trim()) throw new CallFailure('invalid_parameters','A ruling in scope.md is not bound to this case\'s identity, or it does not start with 使用者决定：','Correct it with this case\'s full identity and an explicit recorded mark, then retry');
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

export function renderPrerequisiteLines(prereqs: CompileBriefV1['materials']['prerequisites']): string[] {
  const explanation = prereqs.status === 'recompose_states_unreadable' ? PREREQ_STATES_UNREADABLE_REASON
    : prereqs.from_product_catalog.length ? `${prereqs.from_product_catalog.length} preconditions were extracted from the product catalogue. Still check the manual text and examples for this build.`
    : prereqs.from_recompose_states.length ? PREREQ_PARTIAL_RECOMPOSE_REASON : PREREQ_SCAN_REASON;
  const out: string[] = [...wrapProseLine(`- Precondition check (${prereqs.status}): `, explanation)];
  for (const pre of prereqs.from_recompose_states) {
    out.push(...wrapProseLine(`  · From the recomposition record (${pre.origin ?? RECOMPOSE_STATES_ORIGIN})${pre.state ? `, state ${pre.state}` : ''}, atom ${pre.atom}: `, pre.reason || 'a run precondition is declared'));
    for (const line of pre.prerequisites) out.push(...wrapProseLine('    - ', line));
  }
  for (const item of prereqs.from_product_catalog) out.push(...wrapProseLine('  · From the product catalogue: ', item));
  for (const hint of prereqs.ancestor_command_hints) out.push(...wrapProseLine('  · Command-ancestor hint: ', hint));
  return out;
}

export function renderPriorDeviceHistoryLines(priorHistory: CompileBriefV1['prior_device_history'], opts: { prefixKey?: string } = {}): string[] {
  const statusLabel = opts.prefixKey ? `${opts.prefixKey}=${priorHistory.status}` : priorHistory.status;
  if (priorHistory.status === 'unavailable_from_hub') return wrapProseLine(`- Earlier device runs of this case (${statusLabel}): `, `not retrieved. ${priorHistory.unavailable_reason ?? PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON}`);
  if (priorHistory.status === 'none_found' || priorHistory.entries.length === 0) return wrapProseLine(`- Earlier device runs of this case (${statusLabel}): `, `none of the earlier device runs the Hub lists has a report for this case (matched on ${priorHistory.match_key}, 0).`);
  const out: string[] = [...wrapProseLine(`- Earlier device runs of this case (${statusLabel}, ${priorHistory.entries.length}, matched on ${priorHistory.match_key}): `, priorHistory.disclaimer)];
  const folderOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1), nameOf = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  for (const entry of priorHistory.entries) {
    const facts = [`device run ${entry.verification_run}`, entry.plan_run ? `plan ${entry.plan_run}` : 'plan not recorded', entry.build ? `build ${entry.build}` : 'build not recorded', entry.ended_at ? `ended ${entry.ended_at}` : 'end time not recorded', `verdict ${entry.verdict}${priorVerdictLabel(entry.verdict)}`].join(' | ');
    const parts: string[] = [];
    if (entry.log) parts.push(`run log ${entry.log}`);
    if (entry.sessions.length) {
      const folder = folderOf(entry.sessions[0]!), together = entry.sessions.every((p) => folderOf(p) === folder);
      const sessions = entry.sessions.length;
      parts.push(together ? `${sessions} device session${sessions === 1 ? '' : 's'} in ${folder}: ${entry.sessions.map(nameOf).join(', ')}` : `device sessions ${entry.sessions.join(', ')}`);
    }
    if (!entry.log && !entry.sessions.length) parts.push(entry.files_missing ?? DEVICE_OUTPUT_NOT_LOCAL);
    if (entry.device_commands !== null) parts.push(`${entry.device_commands} commands sent to the device in the session (the command text is in the log and the sessions)`);
    if (entry.execution_refused.total > 0) parts.push(`the device refused ${entry.execution_refused.total}${entry.execution_refused.total > entry.execution_refused.shown.length ? ` (first ${entry.execution_refused.shown.length} listed)` : ''}: ${entry.execution_refused.shown.map((r) => `"${r.command}" the device answered "${r.reply}"`).join('; ')}`);
    if (entry.syntax_rejected.total > 0) parts.push(`the device did not parse ${entry.syntax_rejected.total}${entry.syntax_rejected.total > entry.syntax_rejected.shown.length ? ` (first ${entry.syntax_rejected.shown.length} listed)` : ''}: ${entry.syntax_rejected.shown.map((r) => `"${r.command}"${r.token ? ` (stopped at ${r.token})` : ''}`).join('; ')}`);
    out.push(...wrapProseLine(`  · [${facts}] `, parts.join('; ')));
    if (entry.passed_commands?.shown.length) {
      const { total, shown } = entry.passed_commands;
      out.push(`    Commands the plan that passed this time sent, in step order (${total} in the log${total > shown.length ? `, first ${shown.length} listed` : ''}; each line is only the start, and the full text is in the run log above):`);
      shown.forEach((line, at) => out.push(`      ${at + 1}. ${line}`));
    }
  }
  return out;
}

export function renderBedFactsLines(bf: CompileBriefV1['materials']['bed_facts'], opts: { heading?: boolean } = {}): string[] {
  const out: string[] = [];
  if (bf.facts_status === 'manifest_unavailable') {
    if (opts.heading) out.push('## Test-bed facts (manifest_unavailable)');
    out.push(...wrapProseLine(`- Test-bed facts (${bf.bed_name ?? 'not named'} / manifest_unavailable): `, 'This run directory has no frozen environment inventory, or the profile has not selected a usable test bed, so subnets, listener candidates and blind ranges cannot be listed. Check the real test-bed configuration before writing. Do not guess an address.'));
  } else {
    if (opts.heading) out.push(`## Test-bed facts (${bf.bed_name ?? 'unknown'})`);
    const segDesc = bf.segments.length > 0 ? bf.segments.map((s) => `${s.subnet}(${s.family})[${s.members.map((m) => `${m.device}(${m.type})@${m.address}`).join(', ')}]`).join('; ') : 'none';
    out.push(...wrapProseLine(opts.heading ? `- Subnets ${bf.segments.length}: ` : `- Test bed ${bf.bed_name ?? 'unknown'} (subnets ${bf.segments.length}): `, segDesc));
    out.push(...wrapProseLine('  · Listener candidates (listeners; a host in parentheses is on the same subnet and can open a connection to it): ', bf.listeners.map((l) => `${l.device}@${l.address}${Array.isArray(l.triggers) && l.triggers.length > 0 ? ` (${l.triggers.map((t) => `${t.device}@${t.address}`).join(', ')})` : ''}`).join('; ') || 'none'));
    out.push(...wrapProseLine('  · Blind ranges (blind; do not use as a listener or a trigger target): ', bf.blind.map((b) => `${b.device}@${b.address}`).join(', ') || 'none'));
    out.push(...wrapProseLine('  · Back-end services (backends): ', bf.backends.map((b) => `${b.device}@${b.address}${b.service ? `(${b.service})` : ''}`).join(', ') || 'none'));
    if (bf.unknowns.length > 0) out.push(...wrapProseLine('  · Unknown interface devices (unknowns): ', bf.unknowns.map((u) => `${u.device} (${u.reason})`).join('; ')));
  }
  if (bf.trigger_types.length > 0) out.push(...wrapProseLine('  · Trigger device types that may be used (trigger_types): ', bf.trigger_types.join(', ')));
  if (bf.forbidden_combinations.length > 0) out.push(...wrapProseLine('  · Forbidden combinations (forbidden_combinations): ', bf.forbidden_combinations.join('; ')));
  if (bf.execution_failure_markers.length > 0) out.push(...wrapProseLine('  · Declared execution-failure markers, verbatim: ', bf.execution_failure_markers.join(' | ')));
  return out;
}

export function renderSupplementaryDisclosureLines(brief: CompileBriefV1): string[] {
  const out: string[] = [];
  const { unresolved_unknowns: unknowns, equivalence_notes: eqNotes } = brief.materials.original_case.recomposition;
  if (unknowns.length > 0) {
    out.push(`- Recomposition unknowns (unresolved_unknowns, ${unknowns.length}):`);
    for (const u of unknowns) {
      out.push(...wrapProseLine('  · ', u));
    }
  }
  if (eqNotes.length > 0) {
    out.push(`- Equivalence notes from the recomposition (equivalence_notes, ${eqNotes.length}):`);
    for (const note of eqNotes) {
      out.push(...wrapProseLine('  · ', note));
    }
  }
  if (brief.task.exclusions.length > 0) {
    out.push(...wrapProseLine('- Run-parameter exclusions (exclusions): ', brief.task.exclusions.join(', ')));
  }
  if (brief.materials.commands_and_manual.missing_paths.length > 0) {
    out.push(
      ...wrapProseLine(
        '- Paths the locked tree does not hold (query a gap with cmd-lookup.ts --heads/--param; do not read or grep the raw knowledge/*.txt files whole): ',
        brief.materials.commands_and_manual.missing_paths.join(', '),
      ),
    );
  }
  return out;
}

export function renderCompileBriefMd(brief: CompileBriefV1): string {
  const { identity, task, materials, prior_device_history: priorHistory, round_history: roundHistory } = brief;
  const out: string[] = [
    `# Writing brief ${identity.index} (round ${identity.round}/${identity.attempt_limit}, mode ${task.mode}): ${identity.title}`,
    '',
    `- Original item: ${identity.item_id} (autoid: ${identity.autoid}); locked knowledge root: ${identity.knowledge_root}; brief digest: ${brief.brief_sha256.slice(0, 12)}`,
    `- Plan file: ${task.target_plan_path}; submissions left: ${identity.remaining_attempts}${task.final_attempt ? ' (last attempt this case has)' : ''}`,
    '',
  ];

  if (task.directives.length > 0) {
    out.push('## What the program states for this round');
    for (const d of task.directives) out.push(`- ${d}`);
    out.push('');
  }

  if (task.user_rulings.length) out.push('## Member decisions and where they are recorded', ...task.user_rulings.map(row => `- [${row.target}] (${row.source}): ${row.ruling}`), '');

  out.push('## Preconditions and what history is available');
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

  out.push(`## Original actions and expectations in the recomposition (${materials.original_case.atoms.length}, verbatim)`);
  for (const atom of materials.original_case.atoms) {
    out.push(`- [${atom.atom_id} | ${atom.kind}] ${atom.text}${atom.quote_ref ? ` (${atom.quote_ref})` : ''}`);
  }

  out.push('', `## Commands the recomposition names (${materials.commands_and_manual.named_commands.length})`);
  const rc = materials.commands_and_manual.runner_cleanup;
  if (rc) {
    const tailText = rc.order?.tail.length ? `; these actions run at the end of cleanup: ${rc.order.tail.join(', ')}` : '';
    const beforeText = rc.order?.before.length ? `; order: ${rc.order.before.map(([a, b]) => `${a} before ${b}`).join(', ')}` : '';
    out.push(
      `- Runner cleanup (${rc.source}@${rc.sha256.slice(0, 12)}): for cleanup objects ${rc.objects.join(', ')}, before case 2 and when the workbook closes, compare each sent configuration line with the prefixes and use the first hit (${rc.rule_count} rules${tailText}${beforeText}). A change that hits no rule, or is not on a cleanup object, still writes its same-device inverse in cleanup:true, in reverse order. Do not write the runner's own closing clear or save command in cleanup:true; when the case itself must run it, write it only in main.`,
    );
  }
  for (const cmd of materials.commands_and_manual.named_commands) {
    out.push('', `### ${cmd.words}`, ...cmd.node_block, ...commandExtrasLines(cmd));
    out.push(inverseHeading(cmd), ...cmd.inverse.node_block);
  }

  const pc = materials.commands_and_manual.plumb_candidates;
  if (pc && pc.steps.length > 0) {
    out.push(
      '',
      `## Plumb command candidates (status ${pc.status}, decided by ${pc.decided_by}${pc.model_version ? `, model ${pc.model_version}` : ''})`,
      'These candidates are a starting point for lookup. Before you write, still check them against the locked command tree and the manual\'s parameter notes.',
    );
    for (const st of pc.steps) {
      const sel = st.selected ? `${st.selected.command} (${st.selected.path})` : (st.none_selected ? 'none of these' : 'none');
      const warn = st.rejected ? ' [in the reject band]' : st.review_required ? ' [needs a person to review: the Plumb choice is in the review band]' : '';
      out.push(`- Step ${st.step_index} (${st.step_text}): suggested \`${sel}\`${warn}${st.selected?.definition ? `; syntax: ${st.selected.definition.split('\n')[0]}` : ''}`);
    }
  }

  if (materials.bed_facts.plan_envelope) {
    out.push('', '## Plan-file shell for this case', '', '```json', JSON.stringify(materials.bed_facts.plan_envelope, null, 2), '```');
    const irSlots = materials.original_case.recomposition.expectation_slots.map((s) => ({ slot: s.slot, assertions: [] }));
    const irEnv = { schema: 'plan-ir@1', item: brief.identity.item_id, handling: 'handled', text: '', address_bindings: {}, cleanup_mode: 'auto', ...(irSlots.length ? { slot_bindings: irSlots } : {}), steps: [], expects: [] };
    out.push('', '### Plan IR the model writes (check-plan and the pipeline lower it into the shell above)', '', '```json', JSON.stringify(irEnv, null, 2), '```');
  }
  return out.join('\n') + '\n';
}
