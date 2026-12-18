import type { Certification } from './runner-version.ts';
import { actorFromPlan, sameContext, unnamedSegment } from './execution-context.ts';
import { matchesClaim, requiredContext, type ManagedSession } from './managed-sessions.ts';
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
export interface BriefPolicy { inverse_rules: Array<{ source_prefix: string; inverse_prefix: string; leading_parameters?: number }>; inverse_alternatives: string[][]; read_only: string[]; configuration_access?: string[]; credentials?: Array<{ command_prefix: string; parameter: number; source: string }>; global_only_prefixes?: string[]; global_only_sections?: string[][] }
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
  const globalOnlyPrefixes = Array.isArray(value.global_only_prefixes)
    ? value.global_only_prefixes.filter((prefix): prefix is string => typeof prefix === 'string' && Boolean(pathSegments(prefix)))
    : [];
  const globalOnlySections = Array.isArray(value.global_only_sections)
    ? value.global_only_sections.filter((sp): sp is string[] => Array.isArray(sp) && sp.length >= 1 && sp.length <= 16 && sp.every((part) => typeof part === 'string' && part.length >= 1 && part.length <= 64 && !/[\r\n]/.test(part))).map((sp) => [...sp])
    : [];
  return {
    inverse_rules: rules,
    inverse_alternatives: pairs,
    read_only: value.read_only.filter((prefix): prefix is string => typeof prefix === 'string'),
    ...(levels?.length ? { configuration_access: levels } : {}),
    ...(secrets.length ? { credentials: secrets } : {}),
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

function isSegmentScoped(execution: ReturnType<typeof executionFacts>, authoredExecutionContext?: unknown): boolean {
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
        if (Array.isArray(p.values) && p.values.length) bits.push(`可选 ${p.values.map(String).join('|')}`);
        if (p.minimum !== undefined || p.maximum !== undefined) bits.push(`范围 ${p.minimum ?? ''}..${p.maximum ?? ''}`);
        if (p.minLength !== undefined || p.maxLength !== undefined) bits.push(`长度 ${p.minLength ?? 0}..${p.maxLength ?? ''}`);
        if (p.default !== undefined && p.default !== '') bits.push(`默认 ${JSON.stringify(p.default)}`);
        if (bits.length) parts.push(`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`);
      }
      if (parts.length) out.push(`参数取值范围：${parts.join('；')}`);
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
  const tailText = cleanup.order?.tail.length ? `；以下动作放收尾末尾：${cleanup.order.tail.join('、')}` : '';
  const beforeText = cleanup.order?.before.length ? `；顺序约束：${cleanup.order.before.map(([a, b]) => `${a} 先于 ${b}`).join('、')}` : '';
  return `执行器自动清理（${cleanup.source}@${cleanup.sha256.slice(0, 12)}）：对清配对象 ${cleanup.objects.join('、')}，自第 2 条用例开始前及整本关闭连接时按已发出的配置命令行逐条比前缀、第一条命中即用（共 ${cleanup.rules.length} 条规则${tailText}${beforeText}）。已声明枚举或同级命令互逆取值的配置仍须先在 cleanup:true 写同设备逆操作，再交运行器清除，不能以自动清理替代互逆状态转换。未命中规则或不在清配对象列表上的设备改动仍须在 cleanup:true 手写同设备逆序逆操作；运行器自己的收尾清除或保存命令禁止写入 cleanup:true（需在用例中执行时只写进 main）。`;
}
function runnerCleanupRuleNote(cleanup: RunnerCleanup, hit: RunnerCleanupBriefHit): string {
  const clearsText = hit.clears?.length ? `，触发清理命令 ${hit.clears.map((c) => `“${c}”`).join('、')}` : '';
  const tailText = hit.inTail ? '，收尾阶段末尾执行' : '';
  return `清配对象 ${cleanup.objects.join('、')} 命中规则 ${hit.rule + 1}${hit.line !== null ? `（${cleanup.source} 第 ${hit.line} 行）` : ''}，前缀“${hit.prefix}”${clearsText}${tailText}`;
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
  let inverse: NamedCommandEntry['inverse'] = { kind: 'none_declared', detail: '产品没有为这条命令声明唯一的逆操作规则。', node_block: [] };
  const readOnlyForms: Array<{ prefix: string; node_block: string[] }> = [];
  const runnerHit = runnerCleanupMatch(runnerCleanup, cmdWords);
  const runnerNote = runnerHit
    ? `；另受运行器自动清理涵盖（${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}），非已声明互逆取值时，在清配对象上可省略 cleanup:true，禁止把运行器收尾清理或保存命令写入 cleanup:true`
    : '';
  if (policy) {
    const outside = levelsOutsideConfiguration(policy, node);
    if (policy.read_only.some((prefix) => within(path, canonicalPath(prefix)))) {
      inverse = { kind: 'read_only', detail: '这条命令在产品声明的只读前缀下。', node_block: [] };
    } else if (outside) {
      inverse = { kind: 'not_configuration', detail: `这条命令的级别 ${outside.join('、')} 不在产品声明的配置级别里，不需要逆操作。`, node_block: [] };
    } else {
      const paired = pairedSibling(policy, knowledge, path), invRule = paired ? null : inverseOf(policy, path);
      if (paired) {
        inverse = {
          kind: 'paired_sibling',
          detail: `产品声明的互逆取值 ${paired.pair.join('/')}：同级的另一条命令${runnerHit ? `；${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}；仍须先在 cleanup:true 执行同设备逆操作，再交运行器清除` : ''}`,
          node_block: nodeBlock(paired.node),
        };
      } else if (invRule) {
        const carried = invRule.rule.leading_parameters === undefined ? '' : `，逆操作带这条命令的前 ${invRule.rule.leading_parameters} 个参数`;
        const target = knowledge.nodes.get(invRule.path);
        inverse = {
          kind: 'prefix_rule',
          detail: `产品规则 ${invRule.rule.source_prefix} → ${invRule.rule.inverse_prefix}${carried}${runnerNote}`,
          node_block: target?.entries.length ? nodeBlock(target) : [],
        };
      } else if (runnerHit) {
        inverse = {
          kind: 'runner_cleanup',
          detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}；不要求手写 cleanup:true，禁止把运行器收尾清理或保存命令放入 cleanup:true（需在用例过程内执行时只写进 main）。`,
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
      detail: `${runnerCleanupRuleNote(runnerCleanup!, runnerHit)}；不要求手写 cleanup:true，禁止把运行器收尾清理或保存命令放入 cleanup:true（需在用例过程内执行时只写进 main）。`,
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
      where: parent ? `用 cmd-lookup.ts --heads '${words(canonicalPath(parent.path))}' 查询` : '用 cmd-lookup.ts --heads 查询',
      total: siblings.length,
      shown: siblings.slice(0, SIBLINGS).map((s) => syntaxLine(s) ?? `${words(canonicalPath(s.path))} …（下面有 ${s.children.length} 个子节点）`),
      truncated: Math.max(0, siblings.length - SIBLINGS),
    },
  };
}

function commandExtrasLines(cmd: Pick<NamedCommandEntry, 'parameter_bounds' | 'value_domains' | 'parameters'>): string[] {
  const out: string[] = [...(cmd.parameter_bounds ?? [])];
  if (cmd.value_domains?.length) {
    out.push(`手册取值限制（value_domains，共 ${cmd.value_domains.length} 条）：`);
    for (const v of cmd.value_domains) out.push(`· 引用 ${v.reference}`, v.row);
  }
  if (cmd.parameters.length) {
    out.push(`手册对这条命令各参数的说明（${cmd.parameters.length} 行，原文）：`);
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
  const lines = facts.path.length ? ['原始用例路径 ' + JSON.stringify(facts.path)] : [];
  if (facts.claims.length) lines.push('重组中的范围引文 ' + JSON.stringify(facts.claims));
  if (facts.scope === null) lines.push(facts.calls?.length ? '由脚本按原文范围选择的受管调用 ' + JSON.stringify(facts.calls) : '原始用例的执行身份尚未核实。');
  if (facts.scope) lines.push('执行范围 ' + JSON.stringify(facts.scope), '运行环境中与该范围匹配的调用 ' + JSON.stringify(facts.calls));
  return lines;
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

function captureLines(captureObjects?: readonly string[]): string[] {
  if (!captureObjects?.length) return [];
  return [
    `抓包方法（对象 ${captureObjects.join('、')} 已放行成对的 capture_start / capture_stop）：发流前调用 capture_start(handle, interface, bpf='', *, count=..., timeout=..., flags='') 开启抓包，发流后调用 capture_stop(handle, *, wait=0) 结束并返回抓包原文（可写入 H 列寄存器，经 check_point 断言或取格）；不要通过 cmd_enable 发送交互式抓包 CLI 命令。`,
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
  const dutDevices = new Set<string>(
    (params.execution?.calls ?? []).map((call) => seatDeviceOf(call.object)).filter((d): d is string => Boolean(d)),
  );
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

function responderServiceLines(responders?: readonly ResponderBriefFact[]): string[] {
  if (!responders?.length) return [];
  return [
    '任务内应答者服务（托管在非被测主座位上；涉及这些服务及其代理/TLS/证书配置时，应在对应应答者座位的受管会话上配置，不要配在被测主座位上）：',
    ...responders.map((row) => {
      const seatText = row.seat_objects.length ? `座位 ${row.seat_objects.join('、')}` : '未映射座位对象';
      const addrs = [...(row.ip ? [row.ip] : []), ...(row.target_addresses ?? [])];
      const addrText = addrs.length ? `；地址 ${[...new Set(addrs)].join('、')}` : '';
      const callsText = row.calls?.length ? `；受管调用 ${row.calls.map((c) => `${c.object}.${c.method}(context=${c.keywords.context})`).join('、')}` : '';
      return `  · 服务 ${row.name}：托管设备 ${row.host}（${seatText}${addrText}${callsText}）`;
    }),
  ];
}

function serviceLines(services: BedFacts['services']) {
  if (!services?.length) return [];
  const hasAuth = services.some((row) => row.authentication);
  return [
    hasAuth
      ? '清单登记的服务与文件（可用性由预检核对；authentication=true 的服务在目标匹配该服务精确地址与端口且命令未带 :password 时由执行器注入受管凭据，显式写出的 user:password 按原文发送）'
      : '清单登记的服务与文件（可用性由预检核对）',
    ...services.map((row) => JSON.stringify(row)),
  ];
}

export function authoringBrief(item: unknown, index: string, knowledge: BriefKnowledge, policy: BriefPolicy | null, bed: string | null = null, runnerCleanup: RunnerCleanup | null = null, sessions: readonly ManagedSession[] = [], certification?: Certification, services?: BedFacts['services'], options?: { allowedCalls?: ReadonlyArray<{ object: string; method: string }>; responderServices?: ReadonlyArray<ResponderService>; seats?: RuntimeProfile['seats'] }): AuthoringBrief | null {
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
  const dedup = (path: string, lines: string[]): string[] => { const c = canonicalPath(path); if (shown.has(c)) return [`（${path} 的条目已在上文）`]; shown.add(c); return lines; };
  const out: string[] = [
    `# 编写简报 ${index}：${typeof fields.title === 'string' ? fields.title : ''}`,
    '',
    `下载运行时由程序从 items/${index}.json、run.json 和锁定命令树预选摘出，只有事实，没有判断，也不是计划：本条重组点到的命令在锁定命令树里的条目、参数取值范围与 value_domains 限制、手册对各参数的说明、产品声明的逆操作、只读前缀下同样的词走到的命令、同级命令语法，点到的其它引用摘录，最后是计划文件外壳。重组记录全文在 ${RECORDS_DIRECTORY}/${index}.json，与外壳里的回执同时取出；不用再读 late.json：它是全部条目的合集，里面的 receipt 每受理一条都会变，只披露、不核对。缺项通过 cmd-lookup.ts --param/--heads 查询，严禁整文件读取或搜索原始 knowledge/*.txt。每个条目前有一行“· 引用 tree:…”，那是标注，不是原文，引用照抄它；它下面到下一个“· 引用”行或“# ”行之前才是原文，一字不差（含全角标点和 ** 标记），引文只从这些行里连续复制，不带标注，不自加省略号。标注行末尾有“源 <文件号> 行 <起>-<止>”时，同一节点的条目就按这个原文行号排列，行号挨着就是原文挨着；没有“源”的条目按 Hub 的排列（类别、原文）列出，不是手册里的先后。`,
    '',
    `条目 ${String(item.id ?? '')}；锁定根 ${knowledge.root}。`,
    '',
    '设备方法须保持原始用例的调用方式和执行身份。expects/criterion 用模型判断时取设备实际逐字原文并写 rationale。长度占位的展开是确定的（{{domain:N|前缀|后缀}}、{{name:N|前缀|后缀}} 在自检与提交前确定展开）；动态生成值先 CAPTURE / SELECT_CELL 取格再以 {} 引用，取不到时不猜值。',
  ];
  out.push(...executionLines(execution), ...serviceLines(services), ...responderServiceLines(responders), ...captureLines(captureObjects));
  if (policy) out.push(`产品声明的命令规则（run.json 的 command_policy）：只读前缀 ${policy.read_only.join('、') || '无'}；互逆取值 ${policy.inverse_alternatives.map((pair) => pair.join('/')).join('、') || '无'}。`
    + (policy.inverse_alternatives.length ? '核验认逆操作的顺序：命令的枚举参数取了互逆取值之一时，逆操作是同一条命令取另一个值；命令的末词是互逆取值之一、同级又有另一个取值的命令时，逆操作是那条同级命令；都不是时按前缀规则。' : ''));
  else out.push('run.json 里没有产品声明的命令规则（command_policy），下面不列逆操作和只读命令。');
  if (runnerCleanup) out.push(runnerCleanupSummaryText(runnerCleanup));
  out.push('', `## 重组记录点到的命令（${commands.length} 条）`);
  if (!commands.length) out.push('', '重组记录没有点到命令树里的命令；需要命令写法时调用 cmd-lookup.ts --heads \'<命令词前缀>\' 与 --param \'<命令词>\' 查询，不搜原始 knowledge/ 文件。');
  for (const path of commands) {
    const cmd = buildNamedCommandEntry(path, knowledge, policy, runnerCleanup, { excludeGlobalOnly: segmentScoped });
    out.push('', `### ${cmd.words}`, ...dedup(path, cmd.node_block), ...commandExtrasLines(cmd));
    for (const secret of policy?.credentials ?? []) if (within(path, secret.command_prefix)) out.push(`口令位：这条命令的第 ${secret.parameter + 1} 个参数是产品声明的口令位（依据：${secret.source}），带这个参数的命令不发到设备。`);
    const invLabel = cmd.inverse.kind === 'read_only' || cmd.inverse.kind === 'not_configuration' ? cmd.inverse.detail
      : cmd.inverse.kind === 'runner_cleanup' ? `执行器收尾（无需手写 cleanup:true）：${cmd.inverse.detail.replace('不要求手写 cleanup:true，禁止把运行器收尾清理或保存命令放入 cleanup:true', '禁止写入 cleanup:true')}`
      : cmd.inverse.kind === 'none_declared' ? cmd.inverse.detail
      : `逆操作（${cmd.inverse.detail}）：`;
    if (cmd.inverse.kind === 'paired_sibling') out.push(invLabel, ...dedup(pairedSibling(policy!, knowledge, path)!.node.path, cmd.inverse.node_block));
    else if (cmd.inverse.kind === 'prefix_rule') {
      const inv = inverseOf(policy!, path)!;
      out.push(invLabel, ...(cmd.inverse.node_block.length ? dedup(inv.path, cmd.inverse.node_block) : [`按这条规则算出的 ${decodeURI(inv.path)} 不在锁定命令树里。`]));
    } else out.push(invLabel);
    for (const ro of cmd.read_only_forms) {
      const form = readOnlyForm(knowledge, canonicalPath(ro.prefix), path);
      out.push(`只读前缀 ${ro.prefix} 下同样的词走到的命令：`, ...(form ? dedup(form.path, ro.node_block) : ro.node_block));
    }
    if (cmd.sibling_syntaxes.total > 0) {
      out.push(`同级命令（${cmd.sibling_syntaxes.parent_path} 下另有 ${cmd.sibling_syntaxes.total} 个，${cmd.sibling_syntaxes.where}）：`);
      for (const s of cmd.sibling_syntaxes.shown) out.push(`· ${s}`);
      if (cmd.sibling_syntaxes.truncated > 0) out.push(`（还有 ${cmd.sibling_syntaxes.truncated} 个未列出；用 --heads 列出）`);
    }
  }
  out.push('', `## 重组记录点到的其它节点（${others.length} 个）`);
  let quoted = 0;
  for (const path of others) {
    const node = knowledge.nodes.get(path)!, text = nodeBlock(node);
    if (quoted < QUOTED_BLOCKS && Buffer.byteLength(text.join('\n')) <= QUOTED_BYTES) { quoted++; out.push('', '预选摘录（锁定知识树引用）：', ...dedup(node.path, text)); }
    else out.push('', `# ${node.path}`, '（超出简报内联字节上限；缺项请用 cmd-lookup.ts 查询，严禁整文件读或 grep 原始 knowledge/*.txt）');
  }
  if (missing.length) out.push('', '## 记录点到、锁定根里没有的路径', ...missing.map((path) => `- ${decodeURI(path)}`));
  const envelope = planEnvelope(item, bed);
  if (envelope) out.push('', '## 这条用例的计划文件外壳',
    '',
    `一个条目一份 JSON 文件。Hub 收的形状是：plan 槽是只有一条陈述的列表，陈述是 {text, quotes, data}，计划内容都在 data 里（字段一览见技能目录 tools/plan-fields.md 与 slots.schema.json，示例见 examples/submit-result.json）。已预填条目号、期望原句与引用、${bed === null ? '' : 'bucket（本运行配置选定的自动化测试环境）、'}重组回执、用例号和判断依据；空着的由编写模型填写（写成 plan-ir@1 时由程序下沉成这个形状，它的字段一览见技能目录 tools/plan-ir.md），空着的不填会被拒。删除/无残留用 op:"not_found"，模型检查点仅在期望节点无字面时使用。`,
    '',
    '```json', JSON.stringify(envelope, null, 2), '```');
  return { text: out.join('\n') + '\n', commands, others, missing };
}

export const COMPILE_BRIEF_SCHEMA = 'compile-brief@1';
export const COMPILE_BRIEF_MAX_BYTES = 512 * 1024;
export const PRIOR_DEVICE_HISTORY_DISCLAIMER =
  '以下是同一条原始用例此前上机的记录：别的计划在当时的构建上跑出来的设备原话，只说明设备当时怎么回答，不是本次期望值的依据。';
export const PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON =
  '运行目录里没有 history.json：下载这次运行时没有向 Hub 取历次上机验证的记录。';
const priorVerdictLabel = (verdict: string): string => (VERDICT as readonly string[]).includes(verdict) ? `（${labelOf('verdict', verdict as Verdict)}）` : '';
export const PREREQ_SCAN_REASON =
  '当前简报未从重组记录与产品目录提取到前置；这不证明没有其他前置。编写前仍须核对同构建预选摘录与 cmd-lookup.ts 查询到的前置及示例（禁止整文件读取或搜索原始 knowledge/*.txt）。';
export const PREREQ_PARTIAL_RECOMPOSE_REASON = '已从用例重组记录（record.preconditions）提取如下已知前置（已由绑定执行上下文或清单登记服务满足的前提由运行环境提供，不为它们补无断言的探测命令）；当前简报未提取产品目录前置，仍须按预选摘录与 cmd-lookup.ts 查询确认其他前置条件。';
export const PREREQ_STATES_UNREADABLE_REASON =
  '读不到重组记录的 preconditions（预期是数组）；不能据此断定没有前置。请核对重组返回的记录形状后再开编写。';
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
  const body = [missing, reason].filter(Boolean).join('；说明：');
  if (atom || body || nextAction || audience || due) {
    const prefix = atom ? `[原子 ${atom}] ` : '';
    const details: string[] = [];
    if (nextAction) details.push(`下一步：${nextAction}`);
    if (audience) details.push(`对象：${audience}`);
    if (due) details.push(`截止：${due}`);
    if (body && details.length > 0) return `${prefix}${body}（${details.join('；')}）`;
    if (body) return `${prefix}${body}`;
    return `${prefix}${details.join('；')}`;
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
    original_case: { execution?: ReturnType<typeof executionFacts>; items_file: string; atoms: CompileBriefAtom[]; recomposition: { receipt: string; case_id: string; equivalence_notes: string[]; unresolved_unknowns: string[]; expectation_slots: Array<{ slot: string; quote_ref: string; text: string }> } };
    commands_and_manual: {
      policy_present: boolean; declared_policy: BriefPolicy | null;
      runner_cleanup?: { source: string; sha256: string; objects: string[]; rule_count: number; order?: RunnerCleanup['order'] };
      named_commands: Array<{ path: string; words: string; node_block: string[]; parameters: BriefParameter[]; parameter_bounds?: string[]; value_domains?: Array<{ parameter: string; reference: string; row: string }>; inverse: { kind: 'paired_sibling' | 'prefix_rule' | 'read_only' | 'not_configuration' | 'runner_cleanup' | 'none_declared'; detail: string; node_block: string[] }; read_only_forms: Array<{ prefix: string; node_block: string[] }>; sibling_syntaxes: { parent_path: string; where: string; total: number; shown: string[]; truncated: number } }>;
      referenced_other_nodes: Array<{ path: string; where: string; included: boolean; node_block: string[] }>;
      missing_paths: string[]; plumb_candidates?: PlumbBriefCandidates;
    };
    prerequisites: { status: 'extracted' | 'partial_recompose_only' | 'none_declared_or_found_in_recompose' | 'recompose_states_unreadable'; from_recompose_states: Array<{ atom: string; reason: string; prerequisites: string[]; state: string; origin: typeof RECOMPOSE_STATES_ORIGIN }>; from_product_catalog: string[]; ancestor_command_hints: string[]; manual_scan_required: boolean; scan_reason: string };
    bed_facts: { bed_name: string | null; facts_status: 'extracted_from_frozen_manifest' | 'manifest_unavailable'; segments: BedFacts['segments']; listeners: BedFacts['listeners']; blind: BedFacts['blind']; backends: BedFacts['backends']; unknowns: BedFacts['unknowns']; trigger_types: string[]; forbidden_combinations: string[];
      services?: BedFacts['services'];
      responder_services?: ResponderBriefFact[];
      capture_objects?: string[];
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
    return { path, where: '锁定知识树引用', included, node_block: included ? blockLines : [] };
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
    directives.push(`最后一次机会（第 ${round}/${attemptLimit} 轮）：已达本案重试上限，务必核对全部前置与期望实现。`);
  }
  if (streak.varyFormRequired || repeatedGateCodes.length > 0) {
    directives.push('失败分析已冻结或机械规则连续同码未受理，本轮须核查手册命令形态与前置条件，禁止仅微调字词重复同一失败写法。');
  }
  if (repeatedGateCodes.length > 0) {
    directives.push(`机械规则错码 ${repeatedGateCodes.join('、')} 连续多轮未受理，须对照路径与字段要求逐项消除。`);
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
        prior_attribution: latestAttribution ? { round: latestAttribution.round, round_recorded: latestAttribution.roundRecorded ?? latestAttribution.round !== null, ...attrBase(latestAttribution, '以下失败分析仅是失败分析子代理或交接记录提出的未确认假设；编写前须自行核对上述原始设备输出再采纳或推翻。') } : null,
        ...(unrecordedAttr ? { unrecorded_attribution: { round: null as null, round_recorded: false as const, ...attrBase(unrecordedAttr, '该分析来自未记录轮次的交付备注/失败分析文件，归作未确认假设，不代表第 1 轮结论。') } } : {}),
        rounds: priorRounds,
        streak,
      };
    })(),
  };

  return { ...bodyWithoutSha, brief_sha256: computeCompileBriefSha256(bodyWithoutSha) };
}

export function validateCompileBrief(value: unknown, expectedItem?: unknown): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!isRecord(value)) return { ok: false, problems: ['简报不是 JSON 对象'] };
  for (const key of Object.keys(value)) if (!KNOWN_TOP_KEYS.has(key)) problems.push(`发现未声明的顶层字段：${key}`);
  if (value.schema !== COMPILE_BRIEF_SCHEMA) problems.push(`schema 必须为 ${COMPILE_BRIEF_SCHEMA}`);

  const serializedBytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (serializedBytes > COMPILE_BRIEF_MAX_BYTES) problems.push(`简报体积 ${serializedBytes} 字节超过上限 ${COMPILE_BRIEF_MAX_BYTES} 字节`);

  const identity = isRecord(value.identity) ? value.identity : null;
  const task = isRecord(value.task) ? value.task : null;
  const materials = isRecord(value.materials) ? value.materials : null;
  const priorHistory = isRecord(value.prior_device_history) ? value.prior_device_history : null;
  const roundHistory = isRecord(value.round_history) ? value.round_history : null;
  if (!identity || !task || !materials || !priorHistory || !roundHistory) {
    problems.push('缺少核心顶层区块（identity/task/materials/prior_device_history/round_history）');
    return { ok: false, problems };
  }

  const round = typeof identity.round === 'number' ? identity.round : -1;
  const limit = typeof identity.attempt_limit === 'number' ? identity.attempt_limit : -1;
  const remaining = typeof identity.remaining_attempts === 'number' ? identity.remaining_attempts : -1;
  if (!Number.isInteger(round) || round < 1) problems.push('identity.round 必须为正整数');
  if (!Number.isInteger(limit) || limit < 1) problems.push('identity.attempt_limit 必须为正整数');
  if (round >= 1 && limit >= 1 && remaining !== Math.max(0, limit - round)) problems.push('identity.remaining_attempts 必须等于 max(0, attempt_limit - round)');

  if (typeof value.brief_sha256 !== 'string') problems.push('缺少 brief_sha256');
  else {
    try { if (value.brief_sha256 !== computeCompileBriefSha256(value as unknown as CompileBriefV1)) problems.push('brief_sha256 与规范序列化摘要不一致（简报可能已陈旧或被手工修改）'); }
    catch { problems.push('brief_sha256 计算失败：简报包含非法 JSON 值'); }
  }

  const orig = isRecord(materials.original_case) ? materials.original_case : null;
  const atoms = orig && Array.isArray(orig.atoms) ? orig.atoms : null;
  if (!atoms) problems.push('materials.original_case.atoms 必须是数组');
  else if (expectedItem !== undefined) {
    const expectedAtoms = extractOriginalAtoms(expectedItem);
    if (isRecord(expectedItem) && isRecord(expectedItem.fields)) {
      const basis = executionFacts(expectedItem.fields,recompositionOf(expectedItem),[]);
      const actual = isRecord(orig?.execution) ? orig.execution : {};
      if (canonicalJson(actual.path ?? []) !== canonicalJson(basis?.path ?? []) ||
          canonicalJson(actual.claims ?? []) !== canonicalJson(basis?.claims ?? []))
        problems.push('执行范围的来源与本条用例的路径或重组引文不一致');
    }
    if (atoms.length !== expectedAtoms.length) problems.push(`original_case.atoms 条数（${atoms.length}）与原始条目不一致（期望 ${expectedAtoms.length}）`);
    else {
      for (let i = 0; i < expectedAtoms.length; i++) {
        const a = isRecord(atoms[i]) ? atoms[i] : {};
        if (a.text !== expectedAtoms[i].text || a.quote_ref !== expectedAtoms[i].quote_ref) { problems.push(`original_case.atoms[${i}] 与原始条目原文或引用不一致`); break; }
      }
    }
  }

  const cmdManual = isRecord(materials.commands_and_manual) ? materials.commands_and_manual : null;
  const rootHex = typeof identity.knowledge_root === 'string' && /^[0-9a-f]{64}$/.test(identity.knowledge_root) ? identity.knowledge_root : '';
  if (cmdManual) {
    for (const nc of Array.isArray(cmdManual.named_commands) ? cmdManual.named_commands : []) {
      if (!isRecord(nc)) continue;
      if (isRecord(nc.sibling_syntaxes) && Array.isArray(nc.sibling_syntaxes.shown) && nc.sibling_syntaxes.shown.length > SIBLINGS) problems.push(`sibling_syntaxes.shown 超过 ${SIBLINGS} 条上限`);
      if (rootHex && Array.isArray(nc.node_block) && nc.node_block.some((line) => typeof line === 'string' && line.includes('引用 tree:') && !line.includes(`tree:${rootHex}/`))) {
        problems.push(`命令节点引用未锚定当前 knowledge_root ${rootHex}`);
      }
    }
    const includedOthers = (Array.isArray(cmdManual.referenced_other_nodes) ? cmdManual.referenced_other_nodes : []).filter((n) => isRecord(n) && n.included === true);
    if (includedOthers.length > QUOTED_BLOCKS) problems.push(`referenced_other_nodes included 条数超过 ${QUOTED_BLOCKS}`);
    for (const n of includedOthers) if (isRecord(n) && Array.isArray(n.node_block) && Buffer.byteLength(n.node_block.join('\n')) > QUOTED_BYTES) problems.push(`referenced_other_nodes 单块字节数超过 ${QUOTED_BYTES}`);
    if (cmdManual.plumb_candidates !== undefined) {
      const pc = isRecord(cmdManual.plumb_candidates) ? cmdManual.plumb_candidates : null;
      if (!pc || pc.status !== '未确认' || pc.decided_by !== '模型' || !Array.isArray(pc.steps)) problems.push('commands_and_manual.plumb_candidates 必须标明 status=未确认、decided_by=模型 且含 steps 数组');
    }
  }

  const prereqs = isRecord(materials.prerequisites) ? materials.prerequisites : null;
  if (!prereqs) problems.push('缺少 materials.prerequisites');
  else {
    const hasRecomp = Array.isArray(prereqs.from_recompose_states) && prereqs.from_recompose_states.length > 0;
    const hasCatalog = Array.isArray(prereqs.from_product_catalog) && prereqs.from_product_catalog.length > 0;
    if (!hasRecomp && !hasCatalog) {
      if (prereqs.status === 'recompose_states_unreadable') {
        if (prereqs.manual_scan_required !== true || typeof prereqs.scan_reason !== 'string' || !prereqs.scan_reason.includes('preconditions')) problems.push('读不到 preconditions 时 prerequisites.status 必须为 recompose_states_unreadable，且 scan_reason 须写明该路径');
      } else if (prereqs.status !== 'none_declared_or_found_in_recompose' || prereqs.manual_scan_required !== true) problems.push('前置为空时 prerequisites.status 必须为 none_declared_or_found_in_recompose 且 manual_scan_required === true');
    }
    if (hasRecomp && !hasCatalog && (prereqs.status !== 'partial_recompose_only' || prereqs.manual_scan_required !== true)) problems.push('仅重组前置要求 partial_recompose_only 且仍须核对手册');
    if (hasCatalog && prereqs.status !== 'extracted') problems.push('已提取产品目录前置要求 extracted');
  }

  const entries = Array.isArray(priorHistory.entries) ? priorHistory.entries : null;
  if (!entries || entries.length > 6) problems.push('prior_device_history.entries 要是不超过 6 条的数组');
  if (priorHistory.match_key !== 'autoid') problems.push('prior_device_history.match_key 只能是 autoid');
  if (priorHistory.disclaimer !== PRIOR_DEVICE_HISTORY_DISCLAIMER) problems.push('prior_device_history.disclaimer 不是这个版本的说明句');
  if (!['unavailable_from_hub', 'none_found', 'available'].includes(String(priorHistory.status))) problems.push('prior_device_history.status 只能是 unavailable_from_hub、none_found 或 available');
  if (entries && (entries.length === 0) !== (priorHistory.status !== 'available')) problems.push('prior_device_history.status 为 available 时 entries 至少一条，其余状态 entries 为空');
  const counted = (v: unknown): boolean => isRecord(v) && Number.isInteger(v.total) && Array.isArray(v.shown) && v.shown.every((r) => isRecord(r) && typeof r.command === 'string');
  for (const [at, entry] of (entries ?? []).entries()) {
    if (!isRecord(entry) || typeof entry.verification_run !== 'string' || typeof entry.verdict !== 'string' || !(entry.log === null || typeof entry.log === 'string') || !Array.isArray(entry.sessions) || !entry.sessions.every((name) => typeof name === 'string')
      || !(entry.device_commands === null || Number.isInteger(entry.device_commands)) || !counted(entry.execution_refused) || !counted(entry.syntax_rejected)) {
      problems.push(`prior_device_history.entries[${at}] 的形状不对：要有 verification_run、verdict、log、sessions、device_commands、execution_refused 和 syntax_rejected`);
    }
    if (isRecord(entry) && entry.passed_commands !== undefined && !(isRecord(entry.passed_commands) && Number.isInteger(entry.passed_commands.total) && Array.isArray(entry.passed_commands.shown) && entry.passed_commands.shown.every((line) => typeof line === 'string'))) problems.push(`prior_device_history.entries[${at}].passed_commands 要有整数 total 和字符串数组 shown`);
  }

  if (isRecord(roundHistory.device_evidence)) {
    const tail = typeof roundHistory.device_evidence.inline_tail === 'string' ? roundHistory.device_evidence.inline_tail : '';
    const anomalies = Array.isArray(roundHistory.device_evidence.anomaly_lines) ? roundHistory.device_evidence.anomaly_lines : [];
    if (tail.length > INLINE_TAIL_CHARS) problems.push(`device_evidence.inline_tail 超过 ${INLINE_TAIL_CHARS} 字符上限`);
    if (anomalies.length > MAX_ANOMALY_LINES) problems.push(`device_evidence.anomaly_lines 超过 ${MAX_ANOMALY_LINES} 条上限`);
  }
  for (const key of ['prior_attribution', 'unrecorded_attribution'] as const) {
    const attr = roundHistory[key];
    if (isRecord(attr) && attr.confidence !== 'hypothesis') problems.push(`round_history.${key}.confidence 必须严格为 hypothesis`);
  }

  if (round > 1 && (task.mode === 'rework_device' || task.mode === 'rework_gate')) {
    if (roundHistory.status !== 'has_prior_rounds') problems.push('第 2 轮及以上返工时 round_history.status 不能为 first_round_no_history');
    const gateCount = Array.isArray(roundHistory.gate_refusals) ? roundHistory.gate_refusals.length : 0;
    const roundsList = Array.isArray(roundHistory.rounds) ? roundHistory.rounds : [];
    const hasUnrecorded = isRecord(roundHistory.unrecorded_attribution);
    if (gateCount === 0 && roundHistory.device_evidence === null && roundsList.length === 0 && !hasUnrecorded) problems.push('第 2 轮及以上返工简报至少应包含上一轮机械规则未受理、设备证据、历轮计划或未记录轮次失败分析之一');
    const streak = isRecord(roundHistory.streak) ? roundHistory.streak : null;
    const repeatedCodes = Array.isArray(roundHistory.repeated_gate_codes) ? roundHistory.repeated_gate_codes.length : 0;
    const hasFrozen =
      roundsList.some((r) => isRecord(r) && isRecord(r.attribution) && r.attribution.disposition === 'frozen') ||
      (isRecord(roundHistory.unrecorded_attribution) && roundHistory.unrecorded_attribution.disposition === 'frozen');
    if ((repeatedCodes > 0 || hasFrozen || streak?.varyFormRequired === true) && task.vary_form_required !== true) {
      problems.push('机械规则连续同码未受理或失败分析已冻结时 task.vary_form_required 必须为 true');
    }
  }

  return { ok: problems.length === 0, problems };
}

function mergeScopeRulings(existing: CompileBriefV1['task']['user_rulings'], rulings: ReadonlyArray<{target:string;ruling:string}>, targets: ReadonlySet<unknown>, source: string): CompileBriefV1['task']['user_rulings'] {
  const result = [...existing];
  for (const row of rulings) {
    if (!targets.has(row.target) || !row.ruling.startsWith('使用者决定：') || !row.ruling.slice('使用者决定：'.length).trim()) throw new CallFailure('invalid_parameters','scope.md 的裁定未绑定本条身份或明确记录标记','按本条完整标识和明确记录标记修正后重试');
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
    : prereqs.from_product_catalog.length ? `已从产品目录提取 ${prereqs.from_product_catalog.length} 条前置；仍须核对同构建手册正文与示例。`
    : prereqs.from_recompose_states.length ? PREREQ_PARTIAL_RECOMPOSE_REASON : PREREQ_SCAN_REASON;
  const out: string[] = [...wrapProseLine(`- 前置检查状态（${prereqs.status}）：`, explanation)];
  for (const pre of prereqs.from_recompose_states) {
    out.push(...wrapProseLine(`  · 出处：用例重组记录（${pre.origin ?? RECOMPOSE_STATES_ORIGIN}）${pre.state ? `，状态 ${pre.state}` : ''}，原子 ${pre.atom}：`, pre.reason || '已声明运行前置'));
    for (const line of pre.prerequisites) out.push(...wrapProseLine('    - ', line));
  }
  for (const item of prereqs.from_product_catalog) out.push(...wrapProseLine('  · 出处：产品目录：', item));
  for (const hint of prereqs.ancestor_command_hints) out.push(...wrapProseLine('  · 出处：命令祖先提示：', hint));
  return out;
}

export function renderPriorDeviceHistoryLines(priorHistory: CompileBriefV1['prior_device_history'], opts: { prefixKey?: string } = {}): string[] {
  const statusLabel = opts.prefixKey ? `${opts.prefixKey}=${priorHistory.status}` : priorHistory.status;
  if (priorHistory.status === 'unavailable_from_hub') return wrapProseLine(`- 同用例历史上机记录（${statusLabel}）：`, `没有取到。${priorHistory.unavailable_reason ?? PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON}`);
  if (priorHistory.status === 'none_found' || priorHistory.entries.length === 0) return wrapProseLine(`- 同用例历史上机记录（${statusLabel}）：`, `Hub 列出的此前上机里，没有哪一次的报告带这一条用例（按 ${priorHistory.match_key} 对，0 条）。`);
  const out: string[] = [...wrapProseLine(`- 同用例历史上机记录（${statusLabel}，共 ${priorHistory.entries.length} 条，按 ${priorHistory.match_key} 对）：`, priorHistory.disclaimer)];
  const folderOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1), nameOf = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
  for (const entry of priorHistory.entries) {
    const facts = [`上机 ${entry.verification_run}`, entry.plan_run ? `计划 ${entry.plan_run}` : '计划未记录', entry.build ? `构建 ${entry.build}` : '构建未记录', entry.ended_at ? `结束 ${entry.ended_at}` : '结束时刻未记录', `结论 ${entry.verdict}${priorVerdictLabel(entry.verdict)}`].join(' | ');
    const parts: string[] = [];
    if (entry.log) parts.push(`运行日志 ${entry.log}`);
    if (entry.sessions.length) {
      const folder = folderOf(entry.sessions[0]!), together = entry.sessions.every((p) => folderOf(p) === folder);
      parts.push(together ? `设备会话 ${entry.sessions.length} 份，在 ${folder}：${entry.sessions.map(nameOf).join('、')}` : `设备会话 ${entry.sessions.join('、')}`);
    }
    if (!entry.log && !entry.sessions.length) parts.push(entry.files_missing ?? '这次上机的设备输出没有下载到本地');
    if (entry.device_commands !== null) parts.push(`会话里发给设备的命令 ${entry.device_commands} 条（命令原文在日志和会话里）`);
    if (entry.execution_refused.total > 0) parts.push(`设备拒绝执行 ${entry.execution_refused.total} 条${entry.execution_refused.total > entry.execution_refused.shown.length ? `（列前 ${entry.execution_refused.shown.length} 条）` : ''}：${entry.execution_refused.shown.map((r) => `“${r.command}” 设备答 “${r.reply}”`).join('；')}`);
    if (entry.syntax_rejected.total > 0) parts.push(`设备没有解析 ${entry.syntax_rejected.total} 条${entry.syntax_rejected.total > entry.syntax_rejected.shown.length ? `（列前 ${entry.syntax_rejected.shown.length} 条）` : ''}：${entry.syntax_rejected.shown.map((r) => `“${r.command}”${r.token ? `（停在 ${r.token}）` : ''}`).join('；')}`);
    out.push(...wrapProseLine(`  · [${facts}] `, parts.join('；')));
    if (entry.passed_commands?.shown.length) {
      const { total, shown } = entry.passed_commands;
      out.push(`    这一次通过的计划按步骤发出的命令（日志里共 ${total} 条${total > shown.length ? `，列前 ${shown.length} 条` : ''}；每条只取开头，全文在上面的运行日志）：`);
      shown.forEach((line, at) => out.push(`      ${at + 1}. ${line}`));
    }
  }
  return out;
}

export function renderBedFactsLines(bf: CompileBriefV1['materials']['bed_facts'], opts: { heading?: boolean } = {}): string[] {
  const out: string[] = [];
  if (bf.facts_status === 'manifest_unavailable') {
    if (opts.heading) out.push('## 测试环境事实（manifest_unavailable）');
    out.push(...wrapProseLine(`- 测试环境事实（${bf.bed_name ?? '未指定'} / manifest_unavailable）：`, '当前运行目录未提供冻结环境清单或 profile 未选定可用测试环境，无法列出网段、监听候选与盲区；编写前须核对实际测试环境配置，禁止猜测地址。'));
  } else {
    if (opts.heading) out.push(`## 测试环境事实（${bf.bed_name ?? '未知'}）`);
    const segDesc = bf.segments.length > 0 ? bf.segments.map((s) => `${s.subnet}(${s.family})[${s.members.map((m) => `${m.device}(${m.type})@${m.address}`).join(', ')}]`).join('；') : '无';
    out.push(...wrapProseLine(opts.heading ? `- 网段数 ${bf.segments.length}：` : `- 测试环境 ${bf.bed_name ?? '未知'}（网段数 ${bf.segments.length}）：`, segDesc));
    out.push(...wrapProseLine('  · 监听候选（listeners；括号里是同网段能直接向它发起访问的主机）：', bf.listeners.map((l) => `${l.device}@${l.address}${Array.isArray(l.triggers) && l.triggers.length > 0 ? `（${l.triggers.map((t) => `${t.device}@${t.address}`).join('、')}）` : ''}`).join('；') || '无'));
    out.push(...wrapProseLine('  · 盲区禁用（blind，禁用作监听/触发目标）：', bf.blind.map((b) => `${b.device}@${b.address}`).join('、') || '无'));
    out.push(...wrapProseLine('  · 后端服务/服务器（backends）：', bf.backends.map((b) => `${b.device}@${b.address}${b.service ? `(${b.service})` : ''}`).join('、') || '无'));
    if (bf.unknowns.length > 0) out.push(...wrapProseLine('  · 未知接口设备（unknowns）：', bf.unknowns.map((u) => `${u.device}（${u.reason}）`).join('；')));
  }
  if (bf.facts_status === 'extracted_from_frozen_manifest') out.push(...serviceLines(bf.services));
  out.push(...responderServiceLines(bf.responder_services), ...captureLines(bf.capture_objects));
  if (bf.trigger_types.length > 0) out.push(...wrapProseLine('  · 可用触发设备类型（trigger_types）：', bf.trigger_types.join('、')));
  if (bf.forbidden_combinations.length > 0) out.push(...wrapProseLine('  · 禁止组合（forbidden_combinations）：', bf.forbidden_combinations.join('；')));
  if (bf.execution_failure_markers.length > 0) out.push(...wrapProseLine('  · 声明的执行失败标志原话：', bf.execution_failure_markers.join(' | ')));
  return out;
}

export function renderSupplementaryDisclosureLines(brief: CompileBriefV1): string[] {
  const out: string[] = [];
  out.push(...executionLines(brief.materials.original_case.execution));
  const { unresolved_unknowns: unknowns, equivalence_notes: eqNotes } = brief.materials.original_case.recomposition;
  if (unknowns.length > 0) {
    out.push(`- 重组未决项（unresolved_unknowns，共 ${unknowns.length} 条）：`);
    for (const u of unknowns) {
      out.push(...wrapProseLine('  · ', u));
    }
  }
  if (eqNotes.length > 0) {
    out.push(`- 重组等价替换说明（equivalence_notes，共 ${eqNotes.length} 条）：`);
    for (const note of eqNotes) {
      out.push(...wrapProseLine('  · ', note));
    }
  }
  if (brief.task.exclusions.length > 0) {
    out.push(...wrapProseLine('- 运行参数排除项（exclusions）：', brief.task.exclusions.join('、')));
  }
  if (brief.materials.commands_and_manual.missing_paths.length > 0) {
    out.push(
      ...wrapProseLine(
        '- 知识树未命中路径（缺项用 cmd-lookup.ts --heads/--param 查询，严禁整文件读或 grep 原始 knowledge/*.txt）：',
        brief.materials.commands_and_manual.missing_paths.join('、'),
      ),
    );
  }
  return out;
}

export function renderCompileBriefMd(brief: CompileBriefV1): string {
  const { identity, task, materials, prior_device_history: priorHistory, round_history: roundHistory } = brief;
  const out: string[] = [
    `# 编写简报 ${identity.index}（第 ${identity.round}/${identity.attempt_limit} 轮，模式 ${task.mode}）：${identity.title}`,
    '',
    `- 原始条目：${identity.item_id}（autoid: ${identity.autoid}）；锁定知识根：${identity.knowledge_root}；简报摘要：${brief.brief_sha256.slice(0, 12)}`,
    `- 目标计划文件：${task.target_plan_path}；剩余重交机会：${identity.remaining_attempts}${task.final_attempt ? '（最后一次机会）' : ''}`,
    '',
  ];

  if (task.directives.length > 0) {
    out.push('## 本轮程序提示（确定性事实与约束）');
    for (const d of task.directives) out.push(`- ${d}`);
    out.push('');
  }

  if (task.user_rulings.length) out.push('## 使用者决定与记录来源', ...task.user_rulings.map(row => `- [${row.target}]（${row.source}）：${row.ruling}`), '');

  out.push('## 前置条件与历史可用性（诚实披露）');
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

  out.push(`## 重组记录原始动作与期望（共 ${materials.original_case.atoms.length} 条，原样保留）`);
  for (const atom of materials.original_case.atoms) {
    out.push(`- [${atom.atom_id} | ${atom.kind}] ${atom.text}${atom.quote_ref ? ` (${atom.quote_ref})` : ''}`);
  }

  out.push('', `## 重组记录点到的命令（${materials.commands_and_manual.named_commands.length} 条）`);
  const rc = materials.commands_and_manual.runner_cleanup;
  if (rc) {
    const tailText = rc.order?.tail.length ? `；以下动作放收尾末尾：${rc.order.tail.join('、')}` : '';
    const beforeText = rc.order?.before.length ? `；顺序约束：${rc.order.before.map(([a, b]) => `${a} 先于 ${b}`).join('、')}` : '';
    out.push(
      `- 执行器自动清理（${rc.source}@${rc.sha256.slice(0, 12)}）：对清配对象 ${rc.objects.join('、')}，自第 2 条用例开始前及整本关闭连接时按已发出的配置命令行逐条比前缀、第一条命中即用（共 ${rc.rule_count} 条规则${tailText}${beforeText}）；未命中规则或不在清配对象上的设备改动仍须在 cleanup:true 手写同设备逆序逆操作，运行器自己的收尾清除或保存命令禁止写入 cleanup:true（需在用例中执行时只写进 main）。`,
    );
  }
  for (const cmd of materials.commands_and_manual.named_commands) {
    out.push('', `### ${cmd.words}`, ...cmd.node_block, ...commandExtrasLines(cmd));
    out.push(`逆操作（${cmd.inverse.kind}：${cmd.inverse.detail}）：`, ...cmd.inverse.node_block);
  }

  const pc = materials.commands_and_manual.plumb_candidates;
  if (pc && pc.steps.length > 0) {
    out.push(
      '',
      `## Plumb 预筛命令候选（状态：${pc.status}，决定者：${pc.decided_by}${pc.model_version ? `，模型：${pc.model_version}` : ''}）`,
      '以下候选仅供参考与检索起步，编写前仍须按锁定命令树语法与手册参数说明核对。',
    );
    for (const st of pc.steps) {
      const sel = st.selected ? `${st.selected.command} (${st.selected.path})` : (st.none_selected ? '都不是' : '无');
      const warn = st.rejected ? ' [落入 reject 区]' : st.review_required ? ' [需人工复核：Plumb choice 落入 review 区]' : '';
      out.push(`- 步骤 ${st.step_index}（${st.step_text}）：推荐 \`${sel}\`${warn}${st.selected?.definition ? `；语法：${st.selected.definition.split('\n')[0]}` : ''}`);
    }
  }

  if (materials.bed_facts.plan_envelope) {
    out.push('', '## 这条用例的计划文件外壳', '', '```json', JSON.stringify(materials.bed_facts.plan_envelope, null, 2), '```');
    const structured = materials.original_case.execution?.calls?.some(call => call.observations?.length);
    const irSlots = structured ? [] : materials.original_case.recomposition.expectation_slots.map((s) => ({ slot: s.slot, assertions: [] }));
    const irEnv = { schema: 'plan-ir@1', item: brief.identity.item_id, handling: 'handled', text: '', address_bindings: {}, cleanup_mode: 'auto', ...(irSlots.length ? { slot_bindings: irSlots } : {}), steps: [], expects: [] };
    out.push('', '### 模型计划 IR 输入模板（由 check-plan / pipeline 下沉为上壳）', '', '```json', JSON.stringify(irEnv, null, 2), '```');
  }
  return out.join('\n') + '\n';
}
