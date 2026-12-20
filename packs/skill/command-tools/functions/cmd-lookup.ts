import type { CommandParseStatus } from '../../../../contracts/generated/vocabulary.ts';
import { CallFailure, clip, isRecord } from './call-error.ts';
import { alternativeLines, inverseLine, readCommandPolicy, signatureAccess, within, writesConfiguration, type CommandPolicy } from './modules/command-check/command-policy.ts';
import { commandIdentity, commandTokens, compileGrammar, parseCommandState, type CommandDefinition, type CommandGrammar } from './modules/command-check/grammar.ts';
import type { LockedTree } from './modules/command-check/catalog-selection.ts';
import { blockPositions, ENTRY_HEADING, entryLines, nodeLines, sourceLines, type BlockPosition, type EntryText } from './modules/command-check/knowledge-text.ts';
import { readValueDomainClaims, TEXT_PARAMETER_TYPES, valueDomainRefusals, type ValueRule } from './modules/command-check/value-domain.ts';

export { blockPositions, type BlockPosition };
type Row = { [key: string]: any };
type Token = { value: string; quoted: boolean; raw: string };

export const LOOKUP_BOUNDS = {
  heads: 60,
  nextWords: 60,
  topWords: 200,
  branchHeads: 12,
  windowEntries: 40,
  windowChars: 8000,
  rowEntries: 12,
  rowChars: 3000,
  examples: 6,
  exampleLines: 8,
  permutations: 8,
  syntaxChars: 400,
  signatures: 8,
} as const;

export interface LookupRun { run: string; root: string; version?: string; product?: string; command_policy?: unknown; value_domains?: unknown }
export interface LookupSource { tree: LockedTree; run: LookupRun; blocks?: ReadonlyMap<string, BlockPosition> }

const COMMANDS = '/commands';
const RETRY = 'Download this run\'s knowledge/nodes.jsonl again, whole. Do not join a command tree from another run';
const isCommandsNode = (path: string): boolean => path === COMMANDS || path.startsWith(`${COMMANDS}/`);
const isDefinition = (entry: Row): boolean => entry.kind === 'definition' && isRecord(entry.data) && Array.isArray(entry.data.signatures);
const formOf = (entry: Row): unknown => (isRecord(entry.data) ? entry.data.form : undefined);
const definitionsOf = (node: Row): Row[] => (node.entries as Row[]).filter(isDefinition);
const childNames = (node: Row): string[] => (node.children as Row[]).map((child) => String(child.name));
const childNode = (tree: LockedTree, node: Row, word: string): Row | undefined => {
  const edge = (node.children as Row[]).find((child) => child.name === word);
  return edge === undefined ? undefined : tree.nodes.get(String(edge.path));
};
const syntaxOf = (entry: Row): string => clip(String(entry.statement).split('\n', 1)[0]!, LOOKUP_BOUNDS.syntaxChars);
const list = (words: readonly string[]): string => words.join(', ');

interface Located { entry: Row; node: Row; at: { source: string; from: number; to: number }; nodeOrder: number; order: number }
interface HeadRow { words: string[]; node: Row; def: Row }
interface Index {
  heads: HeadRow[];
  definitions: CommandDefinition[];
  grammar: CommandGrammar;
  manual: Map<string, Located[]>;
  placed: Located[];
  signatures: Map<string, number[]>;
  drift: Map<string, Located[]>;
  written: Map<string, Located[]>;
  rows: Map<string, Located[]>;
}
const indexes = new WeakMap<LockedTree, Index>();
const into = <K, V>(map: Map<K, V[]>, key: K): V[] => map.get(key) ?? map.set(key, []).get(key)!;

function indexOf(tree: LockedTree): Index {
  const known = indexes.get(tree);
  if (known !== undefined) return known;
  const definitions: CommandDefinition[] = [];
  const index: Index = { heads: [], definitions, grammar: compileGrammar([]), manual: new Map(), placed: [], signatures: new Map(), drift: new Map(), written: new Map(), rows: new Map() };
  let order = 0, nodeOrder = 0;
  for (const node of tree.nodes.values()) {
    nodeOrder++;
    for (const entry of node.entries as Row[]) {
      const at = sourceLines(entry as EntryText);
      const data = isRecord(entry.data) ? entry.data : {};
      if (isCommandsNode(String(node.path))) {
        if (isDefinition(entry) && Array.isArray(data.words) && data.words.every((w: unknown) => typeof w === 'string' && w.length > 0)) {
          const words = data.words as string[];
          index.heads.push({ words, node, def: entry });
          definitions.push({ path: String(node.path), words, signatures: data.signatures as CommandDefinition['signatures'] });
        }
        if (data.form === 'signature' && at !== null) into(index.signatures, at.source).push(at.from);
        continue;
      }
      if (at === null) continue;
      const located: Located = { entry, node, at, nodeOrder, order: order++ };
      if (data.form === 'signature_drift') {
        into(index.signatures, at.source).push(at.from);
        const missing = isRecord(data.drift) && Array.isArray(data.drift.missing) ? data.drift.missing : [];
        for (const words of missing) if (typeof words === 'string') into(index.drift, words).push(located);
        continue;
      }
      into(index.manual, at.source).push(located);
      index.placed.push(located);
      const bold = data.form === 'text' && Array.isArray(data.command_literals) ? /^\*\*([^*\n]+)\*\*/.exec(String(entry.statement)) : null;
      const phrase = bold === null ? null : bold[1]!.trim().replace(/\s+/g, ' ');
      if (phrase !== null && (data.command_literals as unknown[]).includes(phrase)) { into(index.signatures, at.source).push(at.from); into(index.written, phrase).push(located); }
      const parameter = isRecord(data.parameter) ? data.parameter : null;
      if (parameter !== null && Array.isArray(parameter.commands)) for (const cmd of parameter.commands) if (typeof cmd === 'string') into(index.rows, cmd).push(located);
    }
  }
  const byLine = (a: Located, b: Located): number => a.at.from - b.at.from || a.at.to - b.at.to || a.order - b.order;
  for (const rows of index.manual.values()) rows.sort(byLine);
  index.placed.sort((a, b) => a.nodeOrder - b.nodeOrder || byLine(a, b));
  for (const [source, lines] of index.signatures) index.signatures.set(source, [...new Set(lines)].sort((a, b) => a - b));
  index.grammar = compileGrammar(definitions);
  index.grammar.tree_root = tree.root;
  indexes.set(tree, index);
  return index;
}

function tokensOf(text: string, label: string, usageText: string): Token[] {
  const tokens = commandTokens(text);
  if (tokens === null) throw new CallFailure('invalid_parameters', `${label} is not one complete command line (a quote is not closed, the value contains a newline, or it is over 2000 characters)`, `Write one line, and close every quoted parameter. ${usageText}`);
  if (tokens.length === 0) throw new CallFailure('invalid_parameters', `${label} is empty`, `Write the command words. ${usageText}`);
  return tokens;
}
const leadingWords = (tokens: readonly Token[]): string[] => {
  const words: string[] = [];
  for (const token of tokens) { if (token.quoted) break; words.push(token.value); }
  return words;
};

interface Walk { nodes: Row[]; stopped: string | null }
function walkWords(tree: LockedTree, words: readonly string[]): Walk {
  const top = tree.nodes.get(COMMANDS);
  if (top === undefined) throw new CallFailure('invalid_parameters', 'The locked command tree has no /commands node', RETRY);
  const nodes: Row[] = [];
  let current = top;
  for (const word of words) {
    const next = childNode(tree, current, word);
    if (next === undefined) return { nodes, stopped: word };
    nodes.push(next);
    current = next;
  }
  return { nodes, stopped: null };
}
const deepestHead = (walk: Walk): { node: Row; depth: number } | null => {
  for (let at = walk.nodes.length - 1; at >= 0; at--) if (definitionsOf(walk.nodes[at]!).length > 0) return { node: walk.nodes[at]!, depth: at + 1 };
  return null;
};
function headAt(tree: LockedTree, line: string): { node: Row; def: Row } | null {
  const tokens = commandTokens(line);
  if (tokens === null || tokens.length === 0 || tokens.some((token) => token.quoted)) return null;
  const walk = walkWords(tree, tokens.map((token) => token.value));
  const node = walk.nodes.at(-1), def = node === undefined ? undefined : definitionsOf(node)[0];
  return walk.stopped !== null || node === undefined || def === undefined ? null : { node, def };
}
function subtreeHeads(tree: LockedTree, node: Row, found: Array<{ node: Row; def: Row }> = [], seen = new Set<string>()): Array<{ node: Row; def: Row }> {
  if (seen.has(String(node.path))) return found;
  seen.add(String(node.path));
  const def = definitionsOf(node)[0];
  if (def !== undefined) found.push({ node, def });
  for (const child of node.children as Row[]) { const next = tree.nodes.get(String(child.path)); if (next !== undefined) subtreeHeads(tree, next, found, seen); }
  return found;
}

function nextWordsLines(tree: LockedTree, node: Row, owner: string, options: { typed?: string; counts: boolean }): string[] {
  const names = childNames(node);
  if (names.length === 0) return [];
  const shown = names.slice(0, LOOKUP_BOUNDS.nextWords).map((name) => (options.counts ? `${name}(${subtreeHeads(tree, childNode(tree, node, name)!).length})` : name));
  const size = names.length > shown.length ? `${names.length}, showing the first ${shown.length}` : `${names.length}`;
  const out = [`# Next words under ${owner} (${size}${options.counts ? '; the count in parentheses is the command heads under that word' : ''}): ${list(shown)}.`];
  if (options.typed !== undefined) {
    const starts = names.filter((name) => name.startsWith(options.typed!));
    out.push(`# Next words starting with ${options.typed}: ${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.nextWords)) : 'none'}.`);
  }
  return out;
}

const caseLines = (names: readonly string[], typed: string): string[] => {
  const same = names.filter((name) => name !== typed && name.toLowerCase() === typed.toLowerCase());
  return same.length === 0 ? [] : [`# Command words are case-sensitive and are not folded: the tree has ${list(same)}, and this query wrote ${typed}.`];
};

function samewordHeads(index: Index, words: readonly string[]): HeadRow[] {
  if (words.length < 2) return [];
  const wanted = new Map<string, number>();
  for (const word of words) wanted.set(word, (wanted.get(word) ?? 0) + 1);
  const found: Array<{ extra: number; head: HeadRow }> = [];
  for (const head of index.heads) {
    const extra = head.words.length - words.length;
    if (extra < 0 || extra > 1 || (extra === 0 && head.words.every((w, at) => w === words[at]))) continue;
    const have = new Map<string, number>();
    for (const w of head.words) have.set(w, (have.get(w) ?? 0) + 1);
    if ([...wanted].every(([w, c]) => (have.get(w) ?? 0) >= c)) found.push({ extra, head });
  }
  const text = (h: HeadRow): string => h.words.join(' ');
  found.sort((a, b) => a.extra - b.extra || (text(a.head) < text(b.head) ? -1 : text(a.head) > text(b.head) ? 1 : 0));
  return found.slice(0, LOOKUP_BOUNDS.permutations).map((r) => r.head);
}

function missLines(source: LookupSource, index: Index, kind: 'param' | 'heads', words: readonly string[], walk: Walk): string[] {
  const tree = source.tree, shown = words.join(' '), noun = kind === 'param' ? 'command' : 'command head', out: string[] = [];
  const same = samewordHeads(index, words);
  if (walk.nodes.length === 0) {
    const names = childNames(tree.nodes.get(COMMANDS)!), typed = walk.stopped ?? '', starts = names.filter((n) => n.startsWith(typed));
    out.push(`# The command tree has no ${noun} ${shown}.`, `# The first word ${typed} is not a top-level command word. Top-level words starting with ${typed}: ${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.topWords)) : 'none'}.`, ...caseLines(names, typed));
    if (same.length === 0) out.push(`# Top-level command words, ${names.length}: ${list(names.slice(0, LOOKUP_BOUNDS.topWords))}${names.length > LOOKUP_BOUNDS.topWords ? ` (only the first ${LOOKUP_BOUNDS.topWords})` : ''}.`);
  } else if (walk.stopped === null) {
    const reached = walk.nodes.at(-1)!, heads = subtreeHeads(tree, reached);
    out.push(`# The command tree has no ${noun} ${shown}: it is a branch, not a complete command. It has ${heads.length} command heads${heads.length > LOOKUP_BOUNDS.branchHeads ? `; only the first ${LOOKUP_BOUNDS.branchHeads} are listed (--heads '${shown}' lists up to the limit)` : ''}:`);
    for (const head of heads.slice(0, LOOKUP_BOUNDS.branchHeads)) out.push(syntaxOf(head.def));
    out.push(...nextWordsLines(tree, reached, shown, { counts: true }));
  } else {
    const reached = walk.nodes.at(-1)!, owner = words.slice(0, walk.nodes.length).join(' ');
    out.push(`# The command tree has no ${noun} ${shown}.`, `# Reached ${owner}; the next word ${walk.stopped} is not one of its next words.`, ...nextWordsLines(tree, reached, owner, { typed: walk.stopped, counts: false }), ...caseLines(childNames(reached), walk.stopped));
  }
  const missing = index.drift.get(shown) ?? [];
  if (missing.length > 0) {
    out.push('# The manual has a paragraph signed with this line, and the command tree has no such command (a command check uses the locked command tree; a manual signature line does not stand in for it):');
    for (const located of missing.slice(0, 3)) out.push(...blockLines(source, located.node, [located.entry]));
  }
  if (same.length > 0) {
    out.push('# Command heads with the same words in another order, or one extra word (recorded as the tree has them, not a recommendation):');
    for (const head of same) out.push(`  ${syntaxOf(head.def)}`);
  }
  out.push("# Next: --heads '<prefix>' lists the command heads under a prefix; --param '<command words>' shows the definition, the manual window and the undo command.");
  out.push(`# Limits: at most ${LOOKUP_BOUNDS.nextWords} next words, and at most ${LOOKUP_BOUNDS.branchHeads} command heads under a branch. Nothing was truncated this time.`);
  return out;
}

const nodeLine = (source: LookupSource, node: Row): string => {
  const at = source.blocks?.get(String(node.path));
  return `# ${node.path}${at === undefined ? '' : `  (from line ${at.line} of knowledge/${at.file})`}`;
};
const blockLines = (source: LookupSource, node: Row, entries: readonly Row[]): string[] =>
  [nodeLine(source, node), ...entries.flatMap((entry) => entryLines(entry as EntryText))];
function headingPosition(source: LookupSource, located: Located): BlockPosition | null {
  const at = source.blocks?.get(String(located.node.path));
  if (at === undefined) return null;
  const heading = `${ENTRY_HEADING}${located.entry.reference}`;
  let offset = 0;
  for (const element of nodeLines(String(located.node.path), childNames(located.node), located.node.entries as EntryText[])) {
    if (element.startsWith(heading)) return { file: at.file, line: at.line + offset };
    offset += element.split('\n').length;
  }
  return null;
}
function groupedLines(source: LookupSource, entries: readonly Located[]): string[] {
  const out: string[] = [];
  let node: Row | null = null;
  for (const located of entries) {
    if (located.node !== node) { out.push(nodeLine(source, located.node)); node = located.node; }
    out.push(...entryLines(located.entry as EntryText));
  }
  return out;
}
interface Cut { shown: Located[]; hidden: Located[]; byChars: boolean }
function bounded(entries: readonly Located[], maxEntries: number, maxChars: number): Cut {
  const shown: Located[] = [];
  let chars = 0, byChars = false;
  for (const located of entries) {
    const size = entryLines(located.entry as EntryText).join('\n').length;
    if (shown.length >= maxEntries) break;
    if (shown.length > 0 && chars + size > maxChars) { byChars = true; break; }
    shown.push(located);
    chars += size;
  }
  return { shown, hidden: entries.slice(shown.length), byChars };
}
const sourceName = (source: string, line: number): string => `source ${source.slice(0, 12)} line ${line}`;
function leftOut(source: LookupSource, what: string, all: readonly Located[], cut: Cut, cuts: string[]): string[] {
  if (cut.hidden.length === 0) return [];
  const first = cut.hidden[0]!, last = cut.shown.at(-1)!, position = headingPosition(source, first);
  cuts.push(`${what}: ${all.length} entries, showing ${cut.shown.length}${cut.byChars ? ' (character limit)' : ''}`);
  const where = position === null ? `from ${sourceName(first.at.source, first.at.from)} (find that entry's node block under knowledge/)` : `from line ${position.line} of knowledge/${position.file} (read_file offset is that line, limit 200)`;
  return [`# ${cut.hidden.length} entries not shown start ${where}, and the source line numbers continue after ${sourceName(last.at.source, last.at.to)}.`];
}

function policyLines(source: LookupSource, head: { node: Row; def: Row; words: string[] }): string[] {
  const raw = source.run.command_policy;
  if (raw === undefined || raw === null) return ['# run.json has no command rules declared by the product (command_policy), so undo commands and read-only commands are not listed.'];
  const policy: CommandPolicy | null = readCommandPolicy(raw);
  if (policy === null) return ['# command_policy in run.json cannot be read (it is not command-policy@1), so undo commands and read-only commands are not listed; syntax and the definition are checked against the command tree only.'];
  const pairs = policy.inverse_alternatives ?? [];
  const out = [`# Command rules the product declares (command_policy): read-only prefixes ${policy.read_only.join(', ') || 'none'}; paired values ${pairs.map((pair) => pair.join('/')).join(', ') || 'none'}.`];
  const path = String(head.node.path), line = head.words.join(' '), readOnly = policy.read_only.find((prefix) => within(path, prefix));
  const levels = outsideConfigurationLevels(policy, path, head.def);
  for (const secret of policy.credentials ?? []) if (within(path, secret.command_prefix)) out.push(`# 口令位：这条命令的第 ${secret.parameter + 1} 个参数是产品声明的口令位（依据：${secret.source}），带这个参数的命令不发到设备。`);
  if (readOnly !== undefined) out.push(`# This command is under the read-only prefix ${readOnly} the product declares.`);
  else if (levels !== null) out.push(`# This command's levels ${levels.join(', ')} are not among the configuration levels the product declares, so it needs no undo command.`);
  else {
    const siblings = alternativeLines(policy, [line]);
    for (const sibling of siblings) {
      const swapped = sibling.split(' ').at(-1)!;
      const pair = pairs.find((candidate) => candidate.includes(swapped) && head.words.some((w) => candidate.includes(w)));
      const label = `paired values the product declares, ${pair === undefined ? swapped : pair.join('/')}`;
      const partner = headAt(source.tree, sibling);
      if (partner === null) out.push(`# Undo command (${label}): the sibling command ${sibling} is not in the locked command tree.`);
      else out.push(`# Undo command (${label}: the sibling command ${sibling}):`, ...blockLines(source, partner.node, [partner.def]));
    }
    if (siblings.length === 0) {
      const inverse = inverseLine(policy, line), target = inverse === null ? null : headAt(source.tree, inverse);
      if (inverse === null) out.push('# Undo command: the product declares no single undo rule for this command.');
      else if (target === null) out.push(`# Undo command (product rule: ${inverse}): the command that rule produces is not in the locked command tree.`);
      else out.push(`# Undo command (product rule: ${inverse}):`, ...blockLines(source, target.node, [target.def]));
    }
    const enumerated = ((Array.isArray(head.def.data.signatures) ? head.def.data.signatures : []) as Row[]).some((sig) => isRecord(sig) && Array.isArray(sig.params) && (sig.params as Row[]).some((p) => isRecord(p) && Array.isArray(p.values) && p.values.some((v: unknown) => pairs.some((pair) => pair.includes(String(v))))));
    if (siblings.length > 0 || enumerated) out.push('# Order in which a check accepts an undo command: when an enumerated parameter takes one of a declared pair, the undo command is the same command with the other value; when the last word is one of a pair and a sibling command has the other value, the undo command is that sibling; otherwise the prefix rule applies.');
  }
  for (const conf of policy.confirmations ?? []) if (within(path, conf.command_prefix)) out.push(`# Confirmation prompt (declared by the product): prompt ${conf.prompt}, answer ${conf.answer}.`);
  return out;
}

function uncheckedLines(def: Row): string[] {
  const found = new Map<string, string[]>();
  for (const sig of (Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[]) {
    for (const param of (isRecord(sig) && Array.isArray(sig.params) ? sig.params : []) as Row[]) {
      if (!isRecord(param) || !Array.isArray(param.unchecked_constraints) || param.unchecked_constraints.length === 0) continue;
      const values = found.get(String(param.name)) ?? [];
      for (const gap of param.unchecked_constraints) if (isRecord(gap) && typeof gap.source_value === 'string' && !values.includes(gap.source_value)) values.push(gap.source_value);
      found.set(String(param.name), values);
    }
  }
  return [...found].map(([name, values]) => `# Parameter ${name} has a constraint the command tree does not interpret${values.length ? ` (written ${values.join(', ')})` : ''}, so the command tree does not check that item.`);
}

const PROMPT = /^\s*[\w.-]+(?:\([\w.-]*\))?[#>]\s*/u;
function startsWithCommand(line: string, words: readonly string[], longer: ReadonlySet<string>): boolean {
  if (!line.includes(words[0]!)) return false;
  const tokens = commandTokens(line.replace(PROMPT, ''));
  if (tokens === null || tokens.length < words.length) return false;
  for (let at = 0; at < words.length; at++) if (tokens[at]!.quoted || tokens[at]!.value !== words[at]) return false;
  const next = tokens[words.length];
  return next === undefined || next.quoted || !longer.has(next.value);
}
function exampleLines(source: LookupSource, located: Located, words: readonly string[], longer: ReadonlySet<string>): { lines: string[]; long: boolean } {
  const statement = String(located.entry.statement).split('\n'), rendered = entryLines(located.entry as EntryText);
  if (statement.length <= LOOKUP_BOUNDS.exampleLines) return { lines: rendered, long: false };
  const matching = statement.filter((line) => startsWithCommand(line, words, longer));
  const position = headingPosition(source, located);
  const where = position === null ? `see the node block at ${sourceName(located.at.source, located.at.from)}` : `from line ${position.line} of knowledge/${position.file}`;
  const count = `${Math.min(matching.length, LOOKUP_BOUNDS.exampleLines)}${matching.length > LOOKUP_BOUNDS.exampleLines ? ` of ${matching.length}` : ''}`;
  return { lines: [rendered[0]!, ...matching.slice(0, LOOKUP_BOUNDS.exampleLines), `# (The entry above has ${statement.length} lines. Only ${count} lines that start with this command are listed, and they are not necessarily adjacent in the source. The whole entry is ${where}.)`], long: true };
}

const usage = (flag: string, shape: string): string => `Write ${flag} '${shape}'`;

const RULE_LABELS: Record<ValueRule['kind'], (r: any) => string> = {
  max_bytes: (r) => `at most ${r.limit} bytes`,
  max_characters: (r) => `at most ${r.limit} characters`,
  part_max_characters: (r) => `each part split on "${r.separator}" is at most ${r.limit} characters`,
  allowed_specials: (r) => `only letters, digits, and ${r.characters.join(' ')}`,
  forbidden_characters: (r) => `forbidden characters ${r.characters.join(' ')}`,
  not_at_start: (r) => `must not start with ${r.characters.join(' ')}`,
  not_at_end: (r) => `must not end with ${r.characters.join(' ')}`,
  wildcard: (r) => `wildcard ${r.character} only in the first position`,
  reserved_words: (r) => `forbidden reserved words ${r.words.join(', ')}`,
  no_whitespace: () => 'no whitespace',
};

function signatureParamLines(def: Row): string[] {
  const sigs = (Array.isArray(def.data?.signatures) ? def.data.signatures : []) as Row[];
  return sigs.slice(0, LOOKUP_BOUNDS.signatures).flatMap((sig) => {
    const parts = ((isRecord(sig) && Array.isArray(sig.params) ? sig.params : []) as Row[]).flatMap((p) => {
      if (!isRecord(p) || typeof p.name !== 'string') return [];
      const bits = [
        Array.isArray(p.values) && p.values.length ? `one of ${p.values.map(String).join('|')}` : '',
        p.minimum !== undefined || p.maximum !== undefined ? `range ${p.minimum ?? ''}..${p.maximum ?? ''}` : '',
        p.minLength !== undefined || p.maxLength !== undefined ? `length ${p.minLength ?? 0}..${p.maxLength ?? ''}` : '',
        p.default !== undefined && p.default !== '' ? `default ${JSON.stringify(p.default)}` : '',
      ].filter(Boolean);
      return bits.length ? [`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`] : [];
    });
    return parts.length ? [`# Parameter ranges: ${parts.join('; ')}.`] : [];
  });
}

function valueDomainLines(source: LookupSource, head: string): string[] {
  const claims = readValueDomainClaims(source.run.value_domains ?? []).filter((c) => c.commands.includes(head));
  return claims.length ? [`# Parameter value limits (value_domains, ${claims.length}):`, ...claims.flatMap((c) => [`# · parameter ${c.parameter}: ${c.rules.map((r) => RULE_LABELS[r.kind](r)).join('; ')}`, `${ENTRY_HEADING}${c.reference}`, c.row])] : [];
}

export function lookupParam(source: LookupSource, query: string): string {
  const tokens = tokensOf(query, '--param', usage('--param', '<command words>'));
  const words = leadingWords(tokens);
  if (words.length === 0) throw new CallFailure('invalid_parameters', 'The first word of --param is a quoted parameter, not a command word', usage('--param', '<command words>'));
  const index = indexOf(source.tree), walk = walkWords(source.tree, words), found = deepestHead(walk);
  if (found === null) return `${missLines(source, index, 'param', words, walk).join('\n')}\n`;
  const headWords = words.slice(0, found.depth), head = headWords.join(' '), def = definitionsOf(found.node)[0]!;
  const signatures = (found.node.entries as Row[]).filter((e) => formOf(e) === 'signature').map((e) => ({ entry: e, at: sourceLines(e as EntryText) })).sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.source < b.at.source ? -1 : a.at.source > b.at.source ? 1 : a.at.from - b.at.from));
  const cuts: string[] = [];
  const out: string[] = [`# Command ${head}: the locked command tree has this command. Below are its definition, the manual window, the undo command and examples.`, '# An entry is written as in knowledge/*.txt: the text under a label line, up to the next label line or a line that starts with "# ", is the original. Copy the reference from the label.'];
  const rest = tokens.slice(found.depth);
  if (rest.length > 0) {
    const next = rest[0]!, below = childNames(found.node), given = `The other ${rest.length} words (${rest.map((t) => t.raw).join(' ')})`;
    if (!next.quoted && below.includes(next.value)) out.push(`# ${given}: ${next.value} is the next command word of ${head}, but ${head} ${next.value} is a branch in the command tree and has no definition. Only the definition of ${head} itself is below. --heads '${head} ${next.value}' lists the command heads under it.`);
    else if (!next.quoted && below.length > 0) { const starts = below.filter((n) => n.startsWith(next.value)); out.push(`# ${given} are treated as parameters and are not part of the lookup. ${next.value} is not the next command word of ${head} (next command words under it: ${list(below.slice(0, LOOKUP_BOUNDS.nextWords))}; starting with ${next.value}: ${starts.length ? list(starts) : 'none'}). Ignore this sentence when that word is a parameter.`); }
    else out.push(`# ${given} are treated as parameters and are not part of the lookup.`);
  }
  out.push(...blockLines(source, found.node, [def, ...signatures.slice(0, LOOKUP_BOUNDS.signatures).map((r) => r.entry)]));
  if (signatures.length > LOOKUP_BOUNDS.signatures) out.push(`# Manual signature entries: ${signatures.length}; only the first ${LOOKUP_BOUNDS.signatures} are shown.`);
  const forms = (def.data.signatures as unknown[]).length;
  if (forms > 1) out.push(`# The command tree has ${forms} parameter forms, written together in the one signature above (different types in the same position are joined with /).`);
  out.push(...uncheckedLines(def), ...signatureParamLines(def), ...valueDomainLines(source, head));
  const below = subtreeHeads(source.tree, found.node).length - 1;
  if (below > 0) out.push(`# ${below} more command heads under ${head} (next words ${list(childNames(found.node).slice(0, 12))}${childNames(found.node).length > 12 ? '…' : ''}): --heads '${head}' lists their syntax lines.`);
  out.push(...policyLines(source, { node: found.node, def, words: headWords }));
  const used = new Set<string>();
  const anchors = [...signatures.flatMap((r) => (r.at === null ? [] : [{ entry: r.entry, at: r.at }])), ...(index.written.get(head) ?? []).map((l) => ({ entry: l.entry, at: l.at }))].sort((a, b) => (a.at.source < b.at.source ? -1 : a.at.source > b.at.source ? 1 : a.at.from - b.at.from)).filter((a, at, all) => at === 0 || a.at.source !== all[at - 1]!.at.source || a.at.from !== all[at - 1]!.at.from);
  if (signatures.length === 0 && anchors.length === 0) out.push('# Manual: the locked tree has no manual signature entry for this command (the command tree\'s definition is the only parameter description).');
  else if (anchors.length === 0) out.push('# Manual: the signature entry has no line number, so there is no source window.');
  for (const anchor of anchors) {
    const next = (index.signatures.get(anchor.at.source) ?? []).find((line) => line > anchor.at.from);
    const win = (index.manual.get(anchor.at.source) ?? []).filter((l) => l.at.from >= anchor.at.from && (next === undefined || l.at.from < next) && !used.has(String(l.entry.reference)));
    const cut = bounded(win, LOOKUP_BOUNDS.windowEntries, LOOKUP_BOUNDS.windowChars);
    for (const l of win) used.add(String(l.entry.reference));
    const data = isRecord(anchor.entry.data) ? anchor.entry.data : {};
    const place = [typeof data.manual_name === 'string' ? data.manual_name : '', ...(Array.isArray(data.section_path) ? data.section_path.map(String) : [])].filter(Boolean).join(' > ');
    out.push(`# Manual window (${place || 'manual'}): in source line order, from the signature line at ${sourceName(anchor.at.source, anchor.at.from)}, up to the next command signature in the same source ${next === undefined ? '(there is none, so through the end of that source file)' : `(line ${next})`}; ${win.length} entries, ${cut.hidden.length === 0 ? 'all shown' : `the first ${cut.shown.length} shown`}.`, ...groupedLines(source, cut.shown), ...leftOut(source, 'Manual window', win, cut, cuts));
  }
  const linked = (index.rows.get(head) ?? []).filter((l) => !used.has(String(l.entry.reference)));
  if (linked.length > 0) {
    const cut = bounded(linked, LOOKUP_BOUNDS.rowEntries, LOOKUP_BOUNDS.rowChars);
    for (const l of linked) used.add(String(l.entry.reference));
    out.push(`# Manual notes on this command's parameters that are outside the window above (${linked.length} lines, ${cut.hidden.length === 0 ? 'all shown' : `the first ${cut.shown.length} shown`}):`, ...groupedLines(source, cut.shown), ...leftOut(source, 'Parameter notes', linked, cut, cuts));
  }
  const longer = new Set(childNames(found.node));
  const examples = index.placed.filter((l) => !used.has(String(l.entry.reference)) && String(l.entry.statement).split('\n').some((line) => startsWithCommand(line, headWords, longer)));
  if (examples.length === 0) out.push('# Manual: no example line outside the window starts with this command.');
  else {
    const shownExamples = examples.slice(0, LOOKUP_BOUNDS.examples), where: BlockPosition[] = [];
    out.push(`# Manual: example lines outside the window that start with this command (${examples.length}; ${examples.length > shownExamples.length ? `the first ${shownExamples.length} shown` : 'all shown'}; ordered by node path, then source line):`);
    let node: Row | null = null, long = 0;
    for (const l of shownExamples) {
      if (l.node !== node) { out.push(nodeLine(source, l.node)); node = l.node; }
      const shown = exampleLines(source, l, headWords, longer);
      out.push(...shown.lines);
      if (shown.long) long++;
      const pos = headingPosition(source, l);
      if (pos !== null) where.push(pos);
    }
    if (where.length > 0) out.push(`# The label lines of these examples are in ${list([...new Set(where.map((a) => `knowledge/${a.file}`))])} at lines ${list(where.map((a) => String(a.line)))}. Read around those lines for context.`);
    if (long > 0) cuts.push(`${long} long example entries list only the command lines`);
    if (examples.length > shownExamples.length) { cuts.push(`examples: ${examples.length}, showing ${shownExamples.length}`); out.push(`# ${examples.length - shownExamples.length} more examples are not listed. The node-block positions are on the node lines above; read by line.`); }
  }
  out.push(`# Limits: a manual window is at most ${LOOKUP_BOUNDS.windowEntries} entries or ${LOOKUP_BOUNDS.windowChars} characters, parameter notes at most ${LOOKUP_BOUNDS.rowEntries}, examples at most ${LOOKUP_BOUNDS.examples}. ${cuts.length === 0 ? 'Nothing was truncated this time' : `Truncated this time: ${cuts.join('; ')}`}.`);
  return `${out.join('\n')}\n`;
}

export function lookupHeads(source: LookupSource, prefix: string): string {
  const tokens = tokensOf(prefix, '--heads', usage('--heads', '<prefix>'));
  if (tokens.some((token) => token.quoted)) throw new CallFailure('invalid_parameters', '--heads takes command words only; a quoted word is a parameter', usage('--heads', '<prefix>'));
  const index = indexOf(source.tree), words = tokens.map((t) => t.value), walk = walkWords(source.tree, words);
  if (walk.stopped !== null) return `${missLines(source, index, 'heads', words, walk).join('\n')}\n`;
  const node = walk.nodes.at(-1)!, heads = subtreeHeads(source.tree, node), shown = heads.slice(0, LOOKUP_BOUNDS.heads), owner = words.join(' ');
  const cuts = heads.length > shown.length ? [`command heads: ${heads.length}, listing ${shown.length}`] : [];
  const out: string[] = [heads.length === 0 ? `# The command tree has no command head under ${owner} (only a branch).` : `# Command heads ${owner}: ${heads.length} in the command tree, ${heads.length > shown.length ? `the first ${shown.length} shown` : 'all shown'} (including its own definition, in tree order).`];
  for (const head of shown) out.push(syntaxOf(head.def));
  if (heads.length > shown.length) out.push(`# ${heads.length - shown.length} more are not listed. Use a longer prefix, for example --heads '${owner} <next word>'.`);
  out.push(...nextWordsLines(source.tree, node, owner, { counts: true }), "# For one command's definition, manual window and undo command: --param '<command words>'.", `# Limit: at most ${LOOKUP_BOUNDS.heads} command heads. ${cuts.length === 0 ? 'Nothing was truncated this time' : `Truncated this time: ${cuts.join('; ')}`}.`);
  return `${out.join('\n')}\n`;
}

export interface BoundParameterOutput { position: number; name: string; raw: string; catalog_type: string | null; value: string }
export interface ValueViolationOutput { parameter: string; value: string; message: string; rule_quote: string; reference: string }
export interface UndoCandidate { line: string; in_tree: boolean; reference: string | null }
export interface VerifyCommandResult {
  line: string;
  matched: boolean;
  status: CommandParseStatus | 'value_domain_violation';
  path: string | null;
  signature: string | null;
  parameters: BoundParameterOutput[];
  value_domain_violations: ValueViolationOutput[];
  read_only: boolean | null;
  undo: { kind: 'none_needed' | 'alternative' | 'inverse_rule' | 'unknown'; candidates: UndoCandidate[]; note?: string };
  confirmations: Array<{ prompt: string; answer: string }>;
  references: string[];
  diagnostic?: string;
}

function bindPositionalFallback(def: Row, tokens: readonly Token[], headWords: readonly string[]): BoundParameterOutput[] {
  const args = tokens.slice(headWords.length);
  for (const sig of (Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[]) {
    if (!isRecord(sig) || !Array.isArray(sig.params)) continue;
    const params = sig.params as Row[];
    if (args.length <= params.length && args.every((_, i) => i < params.length)) {
      const optionalCount = params.length - args.length;
      if (params.slice(args.length).every((p) => isRecord(p) && p.optional === true)) {
        return args.map((arg, i) => ({ position: i, name: String(params[i]!.name ?? `arg${i + 1}`), raw: arg.raw, catalog_type: typeof params[i]!.type === 'string' ? params[i]!.type : null, value: arg.value }));
      }
      if (optionalCount === 0) {
        return args.map((arg, i) => ({ position: i, name: String(params[i]!.name ?? `arg${i + 1}`), raw: arg.raw, catalog_type: typeof params[i]!.type === 'string' ? params[i]!.type : null, value: arg.value }));
      }
    }
  }
  return [];
}

/** The access levels of a command's signatures when every one of them is a level the product does not declare as configuration; null
 * when the product declares no configuration levels, a signature states no level, or one of them is a configuration level. */
function outsideConfigurationLevels(policy: CommandPolicy, path: string, def: Row): string[] | null {
  if (!policy.configuration_access) return null;
  const signatures = (Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[];
  const levels = new Set<string>();
  for (const signature of signatures) {
    const access = typeof signature.reference === 'string' ? signatureAccess(signatures, signature.reference) : null;
    if (access === null || writesConfiguration(policy, path, access)) return null;
    levels.add(access);
  }
  return levels.size ? [...levels] : null;
}

function resolveUndo(tree: LockedTree, policy: CommandPolicy | null, path: string, headWords: string[], def: Row, line: string, readOnly: boolean | null, access: string | null = null): VerifyCommandResult['undo'] {
  if (readOnly === true) return { kind: 'none_needed', candidates: [], note: 'under a read-only prefix the product declares' };
  if (policy === null) return { kind: 'unknown', candidates: [], note: 'no usable command_policy, so the undo command is not determined' };
  if (access !== null && !writesConfiguration(policy, path, access)) return { kind: 'none_needed', candidates: [], note: `level ${access} is not a configuration level the product declares` };
  const pairs = policy.inverse_alternatives ?? [];
  const headLine = headWords.join(' ');
  const siblings = alternativeLines(policy, [headLine]);
  if (siblings.length > 0) {
    return {
      kind: 'alternative',
      candidates: siblings.map((candidate) => {
        const partner = headAt(tree, candidate);
        return { line: candidate, in_tree: partner !== null, reference: partner ? String(partner.def.reference) : null };
      }),
    };
  }
  const hasEnumPair = ((Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[]).some((s) => isRecord(s) && Array.isArray(s.params) && (s.params as Row[]).some((p) => isRecord(p) && Array.isArray(p.values) && p.values.some((v: unknown) => pairs.some((pair) => pair.includes(String(v))))));
  if (hasEnumPair) return { kind: 'alternative', candidates: [{ line: headLine, in_tree: true, reference: String(def.reference) }], note: 'the command\'s own paired enumeration selects the other value' };
  const inverse = inverseLine(policy, line);
  if (inverse !== null) {
    const invHead = inverseLine(policy, headLine) ?? inverse;
    const target = headAt(tree, invHead);
    return { kind: 'inverse_rule', candidates: [{ line: inverse, in_tree: target !== null, reference: target ? String(target.def.reference) : null }] };
  }
  void path;
  return { kind: 'unknown', candidates: [], note: 'the product declares no undo rule for it' };
}

export function verifyCommands(source: LookupSource, lines: readonly string[]): VerifyCommandResult[] {
  if (lines.length === 0) throw new CallFailure('invalid_parameters', 'The list of commands to check is empty', 'Give at least one command to check, then run it again');
  const index = indexOf(source.tree);
  const policy = readCommandPolicy(source.run.command_policy);
  const claims = readValueDomainClaims(source.run.value_domains ?? []);
  return lines.map((rawLine) => {
    const line = String(rawLine);
    const tokens = commandTokens(line);
    if (tokens === null || tokens.length === 0) {
      return { line, matched: false, status: 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: 'not one non-empty command line' };
    }
    const state = parseCommandState(index.grammar, line);
    if (state.status !== 'parsed' || state.path === null) {
      return { line, matched: false, status: state.status === 'parameters_unchecked' ? 'parameters_unchecked' : 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: state.missing ?? 'no complete command and parameter signature in the locked command tree' };
    }
    const node = source.tree.nodes.get(state.path)!;
    const def = definitionsOf(node)[0]!;
    const headWords = (def.data.words as string[]) ?? leadingWords(tokens);
    const identity = commandIdentity(index.grammar, line);
    const parameters: BoundParameterOutput[] = identity
      ? (identity.parameters as Array<{ position: number; name: string; raw: string; type: { catalog_type?: string }; parsed: { value: unknown } }>).map((p) => ({
          position: p.position, name: p.name, raw: p.raw, catalog_type: typeof p.type?.catalog_type === 'string' ? p.type.catalog_type : null,
          value: typeof p.parsed?.value === 'string' ? p.parsed.value : String(p.parsed?.value ?? ''),
        }))
      : bindPositionalFallback(def, tokens, headWords);
    const boundForDomain = parameters.map((p) => ({ name: p.name, text: p.catalog_type !== null && TEXT_PARAMETER_TYPES.includes(p.catalog_type) ? p.value : null }));
    const valueViolations = valueDomainRefusals(headWords.join(' '), boundForDomain, claims).flatMap((r) =>
      r.violations.map((v) => ({ parameter: r.parameter, value: r.value, message: v.message, rule_quote: v.rule_quote, reference: v.claim.reference }))
    );
    const sigRef = identity ? String(identity.signature) : typeof (def.data.signatures as Row[])[0]?.reference === 'string' ? String((def.data.signatures as Row[])[0]!.reference) : null;
    const readOnly = policy === null ? null : policy.read_only.some((prefix) => within(state.path!, prefix));
    const access = sigRef === null ? null : signatureAccess(definitionsOf(node).flatMap((entry) => (Array.isArray(entry.data.signatures) ? entry.data.signatures : []) as Row[]), sigRef);
    const undo = resolveUndo(source.tree, policy, state.path, headWords, def, line, readOnly, access);
    const confirmations = (policy?.confirmations ?? []).filter((c) => within(state.path!, c.command_prefix)).map((c) => ({ prompt: c.prompt, answer: c.answer }));
    const refs = [...new Set([String(def.reference), ...(sigRef ? [sigRef] : []), ...undo.candidates.flatMap((c) => (c.reference ? [c.reference] : [])), ...valueViolations.map((v) => v.reference)])];
    const valid = valueViolations.length === 0;
    return {
      line,
      matched: valid,
      status: valid ? 'parsed' : 'value_domain_violation',
      path: state.path,
      signature: sigRef,
      parameters,
      value_domain_violations: valueViolations,
      read_only: readOnly,
      undo,
      confirmations,
      references: refs,
      ...(valid ? {} : { diagnostic: valueViolations.map((v) => `${v.parameter}: ${v.message}`).join('；') }),
    };
  });
}

export function formatVerifyReport(results: readonly VerifyCommandResult[]): string {
  const out: string[] = [];
  for (const row of results) {
    if (row.matched) {
      const undoText = row.undo.kind === 'none_needed' ? (row.read_only === true ? 'read-only, no undo command needed' : `no undo command needed (${row.undo.note ?? ''})`) : row.undo.candidates.length ? `undo command: ${row.undo.candidates.map((c) => `${c.line}${c.in_tree ? '' : ' (not in the command tree)'}`).join(' / ')}` : `undo command unknown (${row.undo.note ?? 'no rule'})`;
      out.push(`# Check passed: ${row.line}`, `  path: ${row.path}; ${undoText}; references: ${row.references.join(', ')}`);
      for (const conf of row.confirmations) out.push(`  confirmation: ${conf.prompt} -> ${conf.answer}`);
    } else {
      out.push(`# Check did not pass (${row.status}): ${row.line}`, `  fact: ${row.diagnostic ?? 'did not pass the command tree check'}`);
    }
  }
  return `${out.join('\n')}\n`;
}

export type CommandEvidenceStatus = 'found' | 'not_in_manual' | 'partial_search';
export interface SearchedScope { tree_root: string; complete_manual_searched: boolean; sources: string[] }

export interface CommandQaOutput {
  schema: 'command-qa@1';
  mode: 'param' | 'heads' | 'verify';
  run: string;
  root: string;
  query?: string;
  matched: boolean;
  evidence_status: CommandEvidenceStatus;
  all_valid?: boolean;
  references: Array<{ reference: string; kind: 'definition' | 'signature' | 'manual' | 'inverse' | 'value_domain' }>;
  provenance_refs: string[];
  searched_scope: SearchedScope;
  disclosure_rule?: string;
  bounds: { truncated: boolean; notes: string[] };
  verify_results?: VerifyCommandResult[];
  member_text: string;
  text: string;
}

const INLINE_PROVENANCE_TAG = /\s*\[(?:src|tree|rec):[0-9a-f]{64}[^\]]*\]/g;
const HEADING_PROVENANCE_LINE = /^· (?:Ref|引用) (?:tree|src|rec):[0-9a-f]{64}[^\n]*\n?/gm;
const VERIFY_CITATION_TAIL = /; references: (?:(?:tree|src):[0-9a-f]{64}[^;\n]*,? ?)+/g;

/** Remove inline provenance tags for clean member-facing responses while keeping full refs separately. */
export function stripInlineProvenanceTags(raw: string): string {
  return raw
    .replace(HEADING_PROVENANCE_LINE, '')
    .replace(INLINE_PROVENANCE_TAG, '')
    .replace(VERIFY_CITATION_TAIL, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildDualTrackAnswer(input: {
  text: string;
  references: Readonly<CommandQaOutput['references']>;
  evidenceStatus: CommandEvidenceStatus;
  searchedScope: SearchedScope;
  versionLabel?: string;
}): { member_text: string; provenance_refs: string[]; disclosure_rule?: string } {
  const provenance_refs: string[] = [];
  const seen = new Set<string>();
  for (const row of input.references) {
    if (!seen.has(row.reference)) {
      seen.add(row.reference);
      provenance_refs.push(row.reference);
    }
  }
  const clean = stripInlineProvenanceTags(input.text);
  const scopeDesc = input.searchedScope.sources.length > 0 ? input.searchedScope.sources.join('、') : '当前锁定知识树与手册';
  if (input.evidenceStatus === 'not_in_manual') {
    const ver = input.versionLabel?.trim() || `当前锁定版本（${input.searchedScope.tree_root.slice(0, 12)}）`;
    const disclosure_rule = `${ver} 的现有手册和命令树里没有写这个问题（已检索：${scopeDesc}）。不能凭经验猜测或编造未在命令树与手册中出现的命令或参数。`;
    return {
      member_text: `${disclosure_rule}\n\n${clean}`.trim(),
      provenance_refs,
      disclosure_rule,
    };
  }
  if (input.evidenceStatus === 'partial_search') {
    const disclosure_rule = `仅检索了部分资料（已检索：${scopeDesc}），其余范围未在本次锁定下载内，不能断言全手册无此内容。`;
    return {
      member_text: `${disclosure_rule}\n\n${clean}`.trim(),
      provenance_refs,
      disclosure_rule,
    };
  }
  return { member_text: clean, provenance_refs };
}

function buildSearchedScope(source: LookupSource, override?: { complete_manual_searched?: boolean; sources?: readonly string[] }): SearchedScope {
  const idx = indexOf(source.tree);
  const hasCommands = source.tree.nodes.has(COMMANDS);
  const hasManual = source.tree.nodes.has('/manual') || idx.manual.size > 0;
  const blockFiles = source.blocks ? [...new Set([...source.blocks.values()].map((b) => `knowledge/${b.file}`))] : [];
  const defaultSources = [
    ...(hasCommands ? ['命令树(/commands)'] : []),
    ...(hasManual ? ['命令手册(/manual)'] : []),
    ...blockFiles,
  ];
  return {
    tree_root: source.tree.root,
    complete_manual_searched: override?.complete_manual_searched ?? (hasCommands && hasManual),
    sources: [...new Set((override?.sources ?? defaultSources).filter(Boolean))],
  };
}

function extractTextCitations(text: string): CommandQaOutput['references'] {
  const seen = new Set<string>(), out: CommandQaOutput['references'] = [];
  let section: 'default' | 'inverse' | 'value_domain' = 'default';
  for (const line of text.split('\n')) {
    if (line.startsWith('# Parameter value limits')) section = 'value_domain';
    else if (line.startsWith('# Undo command')) section = 'inverse';
    else if (line.startsWith('# Manual')) section = 'default';
    const tree = /^· (?:Ref|引用) ((?:tree|src):[0-9a-f]{64}\S+)/.exec(line)?.[1];
    if (tree && !seen.has(tree)) {
      seen.add(tree);
      out.push({ reference: tree, kind: section === 'value_domain' ? 'value_domain' : section === 'inverse' ? 'inverse' : tree.includes('/commands/') ? 'definition' : 'manual' });
    }
  }
  return out;
}

export function lookupCommandQa(
  source: LookupSource,
  request: { mode: 'param' | 'heads' | 'verify'; query?: string; commands?: readonly string[]; searched_scope?: { complete_manual_searched?: boolean; sources?: readonly string[] } },
): CommandQaOutput {
  const searched_scope = buildSearchedScope(source, request.searched_scope);
  const versionLabel = typeof source.run.version === 'string' && source.run.version.trim()
    ? `${typeof source.run.product === 'string' && source.run.product.trim() ? `${source.run.product.trim()} ` : ''}${source.run.version.trim()}`
    : undefined;
  if (request.mode === 'verify') {
    const results = verifyCommands(source, request.commands ?? []);
    const allValid = results.every((r) => r.matched);
    const anyTreeHit = results.some((r) => r.path !== null);
    const allTreeHit = results.every((r) => r.path !== null);
    const evidence_status: CommandEvidenceStatus = allTreeHit
      ? 'found'
      : anyTreeHit || !searched_scope.complete_manual_searched
        ? 'partial_search'
        : 'not_in_manual';
    const refs: CommandQaOutput['references'] = [];
    const seen = new Set<string>();
    for (const row of results) {
      for (const r of row.references) {
        if (seen.has(r)) continue;
        seen.add(r);
        refs.push({ reference: r, kind: row.undo.candidates.some((c) => c.reference === r) ? 'inverse' : row.value_domain_violations.some((v) => v.reference === r) ? 'value_domain' : r.startsWith('src:') ? 'signature' : 'definition' });
      }
    }
    const baseText = formatVerifyReport(results);
    const dual = buildDualTrackAnswer({ text: baseText, references: refs, evidenceStatus: evidence_status, searchedScope: searched_scope, ...(versionLabel ? { versionLabel } : {}) });
    const text = dual.disclosure_rule ? `${baseText}# Not found: ${dual.disclosure_rule}\n` : baseText;
    return {
      schema: 'command-qa@1',
      mode: 'verify',
      run: source.run.run,
      root: source.tree.root,
      matched: allValid,
      evidence_status,
      all_valid: allValid,
      references: refs,
      provenance_refs: dual.provenance_refs,
      searched_scope,
      ...(dual.disclosure_rule ? { disclosure_rule: dual.disclosure_rule } : {}),
      bounds: { truncated: false, notes: [] },
      verify_results: results,
      member_text: dual.member_text,
      text,
    };
  }
  const query = request.query ?? '';
  const baseText = request.mode === 'param' ? lookupParam(source, query) : lookupHeads(source, query);
  const miss = baseText.startsWith('# The command tree has no') || baseText.includes('has no command head under');
  const evidence_status: CommandEvidenceStatus = !miss
    ? 'found'
    : searched_scope.complete_manual_searched
      ? 'not_in_manual'
      : 'partial_search';
  const cutMatch = /Truncated this time: ([^\n]+)\./m.exec(baseText);
  const refs = extractTextCitations(baseText);
  const dual = buildDualTrackAnswer({ text: baseText, references: refs, evidenceStatus: evidence_status, searchedScope: searched_scope, ...(versionLabel ? { versionLabel } : {}) });
  const text = dual.disclosure_rule ? `${baseText}# Not found: ${dual.disclosure_rule}\n` : baseText;
  return {
    schema: 'command-qa@1',
    mode: request.mode,
    run: source.run.run,
    root: source.tree.root,
    query,
    matched: !miss,
    evidence_status,
    references: refs,
    provenance_refs: dual.provenance_refs,
    searched_scope,
    ...(dual.disclosure_rule ? { disclosure_rule: dual.disclosure_rule } : {}),
    bounds: { truncated: Boolean(cutMatch), notes: cutMatch ? [cutMatch[1]!] : [] },
    member_text: dual.member_text,
    text,
  };
}
