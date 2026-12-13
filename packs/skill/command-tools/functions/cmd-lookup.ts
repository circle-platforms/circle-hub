import type { CommandParseStatus } from '../../../../contracts/generated/vocabulary.ts';
import { CallFailure, clip, formatCallError, isRecord } from './call-error.ts';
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
  queries: 8,
} as const;

export interface LookupRun { run: string; root: string; version?: string; product?: string; command_policy?: unknown; value_domains?: unknown }
export interface LookupSource { tree: LockedTree; run: LookupRun; blocks?: ReadonlyMap<string, BlockPosition> }

const COMMANDS = '/commands';
const RETRY = '重新下载本次运行完整的 knowledge/nodes.jsonl，不拼接其他运行的命令树';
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
const list = (words: readonly string[]): string => words.join('、');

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
  if (tokens === null) throw new CallFailure('invalid_parameters', `${label} 的值不是一行完整的命令写法（引号没有闭合、含换行或超过 2000 字符）`, `改写成单行，带引号的参数用成对的引号。${usageText}`);
  if (tokens.length === 0) throw new CallFailure('invalid_parameters', `${label} 的值是空的`, `写出命令词。${usageText}`);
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
  if (top === undefined) throw new CallFailure('invalid_parameters', '锁定命令树里没有 /commands 节点', RETRY);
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
  const size = names.length > shown.length ? `${names.length} 个，显示前 ${shown.length} 个` : `${names.length} 个`;
  const out = [`# ${owner} 之下的下一词（${size}${options.counts ? '，括号内是它之下的命令头数' : ''}）：${list(shown)}。`];
  if (options.typed !== undefined) {
    const starts = names.filter((name) => name.startsWith(options.typed!));
    out.push(`# 以 ${options.typed} 开头的下一词：${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.nextWords)) : '无'}。`);
  }
  return out;
}

const caseLines = (names: readonly string[], typed: string): string[] => {
  const same = names.filter((name) => name !== typed && name.toLowerCase() === typed.toLowerCase());
  return same.length === 0 ? [] : [`# 命令词区分大小写，命令树不折叠：这里的词是 ${list(same)}，写的是 ${typed}。`];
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
  const tree = source.tree, shown = words.join(' '), noun = kind === 'param' ? '命令' : '命令头', out: string[] = [];
  const same = samewordHeads(index, words);
  if (walk.nodes.length === 0) {
    const names = childNames(tree.nodes.get(COMMANDS)!), typed = walk.stopped ?? '', starts = names.filter((n) => n.startsWith(typed));
    out.push(`# 命令树里没有${noun} ${shown}。`, `# 第 1 个词 ${typed} 不是命令树的顶层命令词。以 ${typed} 开头的顶层词：${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.topWords)) : '无'}。`, ...caseLines(names, typed));
    if (same.length === 0) out.push(`# 顶层命令词共 ${names.length} 个：${list(names.slice(0, LOOKUP_BOUNDS.topWords))}${names.length > LOOKUP_BOUNDS.topWords ? `（只列前 ${LOOKUP_BOUNDS.topWords} 个）` : ''}。`);
  } else if (walk.stopped === null) {
    const reached = walk.nodes.at(-1)!, heads = subtreeHeads(tree, reached);
    out.push(`# 命令树里没有${noun} ${shown}：它是分支，不是完整命令。它之下有 ${heads.length} 条命令头${heads.length > LOOKUP_BOUNDS.branchHeads ? `，只列前 ${LOOKUP_BOUNDS.branchHeads} 条（--heads '${shown}' 列到上限）` : ''}：`);
    for (const head of heads.slice(0, LOOKUP_BOUNDS.branchHeads)) out.push(syntaxOf(head.def));
    out.push(...nextWordsLines(tree, reached, shown, { counts: true }));
  } else {
    const reached = walk.nodes.at(-1)!, owner = words.slice(0, walk.nodes.length).join(' ');
    out.push(`# 命令树里没有${noun} ${shown}。`, `# 走到 ${owner}，下一个词 ${walk.stopped} 不是它的下一词。`, ...nextWordsLines(tree, reached, owner, { typed: walk.stopped, counts: false }), ...caseLines(childNames(reached), walk.stopped));
  }
  const missing = index.drift.get(shown) ?? [];
  if (missing.length > 0) {
    out.push('# 手册有以它为签名行的段落，命令树没有这条命令（核对命令以锁定命令树为准，手册签名行不能代替）：');
    for (const located of missing.slice(0, 3)) out.push(...blockLines(source, located.node, [located.entry]));
  }
  if (same.length > 0) {
    out.push('# 词相同、顺序不同或多一个词的命令头（命令树里原样记载，不是推荐）：');
    for (const head of same) out.push(`  ${syntaxOf(head.def)}`);
  }
  out.push("# 下一步：--heads '<命令词前缀>' 列出某个前缀下的命令头；--param '<完整命令词>' 看定义、手册原文窗和逆操作。");
  out.push(`# 上限：下一词最多列 ${LOOKUP_BOUNDS.nextWords} 个，分支下的命令头最多列 ${LOOKUP_BOUNDS.branchHeads} 条；本次没有截断。`);
  return out;
}

const nodeLine = (source: LookupSource, node: Row): string => {
  const at = source.blocks?.get(String(node.path));
  return `# ${node.path}${at === undefined ? '' : `  （knowledge/${at.file} 第 ${at.line} 行起）`}`;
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
const sourceName = (source: string, line: number): string => `源 ${source.slice(0, 12)} 行 ${line}`;
function leftOut(source: LookupSource, what: string, all: readonly Located[], cut: Cut, cuts: string[]): string[] {
  if (cut.hidden.length === 0) return [];
  const first = cut.hidden[0]!, last = cut.shown.at(-1)!, position = headingPosition(source, first);
  cuts.push(`${what} ${all.length} 条只显示 ${cut.shown.length} 条${cut.byChars ? '（字数上限）' : ''}`);
  const where = position === null ? `${sourceName(first.at.source, first.at.from)} 起（在 knowledge/ 里该条所在的节点块里找）` : `knowledge/${position.file} 第 ${position.line} 行起（read_file 的 offset 填这个行号，limit 填 200）`;
  return [`# 没有显示的 ${cut.hidden.length} 条从 ${where}，原文行号接着${sourceName(last.at.source, last.at.to)}。`];
}

function policyLines(source: LookupSource, head: { node: Row; def: Row; words: string[] }, compact = false): string[] {
  const raw = source.run.command_policy;
  if (raw === undefined || raw === null) return ['# run.json 里没有产品声明的命令规则（command_policy），不列逆操作和只读命令。'];
  const policy: CommandPolicy | null = readCommandPolicy(raw);
  if (policy === null) return ['# run.json 的 command_policy 读不出来（不符合 command-policy@1），不列逆操作和只读命令；只按命令树本身核对语法与定义。'];
  const pairs = policy.inverse_alternatives ?? [];
  const out: string[] = compact ? [] : [`# 产品声明的命令规则（command_policy）：只读前缀 ${policy.read_only.join('、') || '无'}；互逆取值 ${pairs.map((pair) => pair.join('/')).join('、') || '无'}。`];
  const path = String(head.node.path), line = head.words.join(' '), readOnly = policy.read_only.find((prefix) => within(path, prefix));
  const levels = outsideConfigurationLevels(policy, path, head.def);
  for (const secret of policy.credentials ?? []) if (within(path, secret.command_prefix)) out.push(`# 口令位：这条命令的第 ${secret.parameter + 1} 个参数是产品声明的口令位（依据：${secret.source}），带这个参数的命令不发到设备。`);
  if (readOnly !== undefined) out.push(`# 这条命令在产品声明的只读前缀 ${readOnly} 下。`);
  else if (levels !== null) out.push(`# 这条命令的级别 ${levels.join('、')} 不在产品声明的配置级别里，不需要逆操作。`);
  else {
    const siblings = alternativeLines(policy, [line]);
    for (const sibling of siblings) {
      const swapped = sibling.split(' ').at(-1)!;
      const pair = pairs.find((candidate) => candidate.includes(swapped) && head.words.some((w) => candidate.includes(w)));
      const label = `产品声明的互逆取值 ${pair === undefined ? swapped : pair.join('/')}`;
      const partner = headAt(source.tree, sibling);
      if (partner === null) out.push(`# 逆操作（${label}）：同级的另一条命令 ${sibling} 不在锁定命令树里。`);
      else out.push(`# 逆操作（${label}：同级的另一条命令 ${sibling}）：`, ...blockLines(source, partner.node, [partner.def]));
    }
    if (siblings.length === 0) {
      const inverse = inverseLine(policy, line), target = inverse === null ? null : headAt(source.tree, inverse);
      if (inverse === null) out.push('# 逆操作：产品没有为这条命令声明唯一的逆操作规则。');
      else if (target === null) out.push(`# 逆操作（产品规则：${inverse}）：按这条规则算出的这条命令不在锁定命令树里。`);
      else out.push(`# 逆操作（产品规则：${inverse}）：`, ...blockLines(source, target.node, [target.def]));
    }
    const enumerated = ((Array.isArray(head.def.data.signatures) ? head.def.data.signatures : []) as Row[]).some((sig) => isRecord(sig) && Array.isArray(sig.params) && (sig.params as Row[]).some((p) => isRecord(p) && Array.isArray(p.values) && p.values.some((v: unknown) => pairs.some((pair) => pair.includes(String(v))))));
    if (compact && enumerated) out.push(`# 枚举互逆取值 ${pairs.map(pair => pair.join('/')).join('、')}`);
    if (siblings.length > 0 || enumerated) out.push('# 核验认逆操作的顺序：命令的枚举参数取了互逆取值之一时，逆操作是同一条命令取另一个值；命令的末词是互逆取值之一、同级又有另一个取值的命令时，逆操作是那条同级命令；都不是时按前缀规则。');
  }
  for (const conf of policy.confirmations ?? []) if (within(path, conf.command_prefix)) out.push(`# 确认提示（产品声明）：提示符 ${conf.prompt}，应答 ${conf.answer}。`);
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
  return [...found].map(([name, values]) => `# 参数 ${name} 带有命令树没有解读的约束${values.length ? `（写法 ${values.join('、')}）` : ''}，这一项不由命令树核对。`);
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
  const where = position === null ? `见 ${sourceName(located.at.source, located.at.from)} 所在的节点块` : `在 knowledge/${position.file} 第 ${position.line} 行起`;
  const count = `${Math.min(matching.length, LOOKUP_BOUNDS.exampleLines)}${matching.length > LOOKUP_BOUNDS.exampleLines ? `（共 ${matching.length}）` : ''}`;
  return { lines: [rendered[0]!, ...matching.slice(0, LOOKUP_BOUNDS.exampleLines), `# （上一条共 ${statement.length} 行，上面只列其中以这条命令开头的 ${count} 行，它们在原文里不一定相邻；全文${where}。）`], long: true };
}

const usage = (flag: string, shape: string): string => `写法：${flag} '${shape}'`;

const RULE_LABELS: Record<ValueRule['kind'], (r: any) => string> = {
  max_bytes: (r) => `不超过 ${r.limit} 字节`,
  max_characters: (r) => `不超过 ${r.limit} 字符`,
  part_max_characters: (r) => `按“${r.separator}”分段每段不超过 ${r.limit} 字符`,
  allowed_specials: (r) => `仅允许字母数字及 ${r.characters.join(' ')}`,
  forbidden_characters: (r) => `禁用字符 ${r.characters.join(' ')}`,
  not_at_start: (r) => `不能以 ${r.characters.join(' ')} 开头`,
  not_at_end: (r) => `不能以 ${r.characters.join(' ')} 结尾`,
  wildcard: (r) => `通配符 ${r.character} 仅限首位`,
  reserved_words: (r) => `禁用保留字 ${r.words.join('、')}`,
  no_whitespace: () => '禁止空白字符',
};

function signatureParamLines(def: Row): string[] {
  const sigs = (Array.isArray(def.data?.signatures) ? def.data.signatures : []) as Row[];
  return sigs.slice(0, LOOKUP_BOUNDS.signatures).flatMap((sig) => {
    const parts = ((isRecord(sig) && Array.isArray(sig.params) ? sig.params : []) as Row[]).flatMap((p) => {
      if (!isRecord(p) || typeof p.name !== 'string') return [];
      const bits = [
        Array.isArray(p.values) && p.values.length ? `可选 ${p.values.map(String).join('|')}` : '',
        p.minimum !== undefined || p.maximum !== undefined ? `范围 ${p.minimum ?? ''}..${p.maximum ?? ''}` : '',
        p.minLength !== undefined || p.maxLength !== undefined ? `长度 ${p.minLength ?? 0}..${p.maxLength ?? ''}` : '',
        p.default !== undefined && p.default !== '' ? `默认 ${JSON.stringify(p.default)}` : '',
      ].filter(Boolean);
      return bits.length ? [`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`] : [];
    });
    return parts.length ? [`# 参数取值范围：${parts.join('；')}。`] : [];
  });
}

function valueDomainLines(source: LookupSource, head: string): string[] {
  const claims = readValueDomainClaims(source.run.value_domains ?? []).filter((c) => c.commands.includes(head));
  return claims.length ? [`# 参数取值限制（value_domains，共 ${claims.length} 条）：`, ...claims.flatMap((c) => [`# · 参数 ${c.parameter}：${c.rules.map((r) => RULE_LABELS[r.kind](r)).join('；')}`, `· 引用 ${c.reference}`, c.row])] : [];
}

export function lookupParam(source: LookupSource, query: string): string {
  const tokens = tokensOf(query, '--param', usage('--param', '<命令词>'));
  const words = leadingWords(tokens);
  if (words.length === 0) throw new CallFailure('invalid_parameters', '--param 的第一个词是带引号的参数，不是命令词', usage('--param', '<命令词>'));
  const index = indexOf(source.tree), walk = walkWords(source.tree, words), found = deepestHead(walk);
  if (found === null) return `${missLines(source, index, 'param', words, walk).join('\n')}\n`;
  const headWords = words.slice(0, found.depth), head = headWords.join(' '), def = definitionsOf(found.node)[0]!;
  const signatures = (found.node.entries as Row[]).filter((e) => formOf(e) === 'signature').map((e) => ({ entry: e, at: sourceLines(e as EntryText) })).sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.source < b.at.source ? -1 : a.at.source > b.at.source ? 1 : a.at.from - b.at.from));
  const cuts: string[] = [];
  const out: string[] = [`# 命令 ${head}：锁定命令树里有这条命令；下面是它的定义、手册原文窗、逆操作和示例。`, '# 条目写法同 knowledge/*.txt：标注行下面到下一个标注行或「# 」行之前是原文，引用照抄标注。'];
  const rest = tokens.slice(found.depth);
  if (rest.length > 0) {
    const next = rest[0]!, below = childNames(found.node), given = `其余 ${rest.length} 个词（${rest.map((t) => t.raw).join(' ')}）`;
    if (!next.quoted && below.includes(next.value)) out.push(`# ${given}：${next.value} 是 ${head} 的下一命令词，但 ${head} ${next.value} 在命令树里是分支，没有定义；下面只有 ${head} 本身的定义，--heads '${head} ${next.value}' 列出它之下的命令头。`);
    else if (!next.quoted && below.length > 0) { const starts = below.filter((n) => n.startsWith(next.value)); out.push(`# ${given}按参数处理，不参与查找；其中 ${next.value} 不是 ${head} 的下一命令词（它之下的下一命令词：${list(below.slice(0, LOOKUP_BOUNDS.nextWords))}；以 ${next.value} 开头的：${starts.length ? list(starts) : '无'}），若它是参数请忽略这句。`); }
    else out.push(`# ${given}按参数处理，不参与查找。`);
  }
  out.push(...blockLines(source, found.node, [def, ...signatures.slice(0, LOOKUP_BOUNDS.signatures).map((r) => r.entry)]));
  if (signatures.length > LOOKUP_BOUNDS.signatures) out.push(`# 手册签名条目共 ${signatures.length} 条，只显示前 ${LOOKUP_BOUNDS.signatures} 条。`);
  const forms = (def.data.signatures as unknown[]).length;
  if (forms > 1) out.push(`# 命令树有 ${forms} 种参数形式，合并写在上面的一条签名里（同一位置的不同类型用 / 连接）。`);
  out.push(...uncheckedLines(def), ...signatureParamLines(def), ...valueDomainLines(source, head));
  const below = subtreeHeads(source.tree, found.node).length - 1;
  if (below > 0) out.push(`# ${head} 之下还有 ${below} 条命令头（下一词 ${list(childNames(found.node).slice(0, 12))}${childNames(found.node).length > 12 ? '…' : ''}）：--heads '${head}' 列出它们的语法行。`);
  out.push(...policyLines(source, { node: found.node, def, words: headWords }));
  const used = new Set<string>();
  const anchors = [...signatures.flatMap((r) => (r.at === null ? [] : [{ entry: r.entry, at: r.at }])), ...(index.written.get(head) ?? []).map((l) => ({ entry: l.entry, at: l.at }))].sort((a, b) => (a.at.source < b.at.source ? -1 : a.at.source > b.at.source ? 1 : a.at.from - b.at.from)).filter((a, at, all) => at === 0 || a.at.source !== all[at - 1]!.at.source || a.at.from !== all[at - 1]!.at.from);
  if (signatures.length === 0 && anchors.length === 0) out.push('# 手册：锁定树里没有这条命令的手册签名条目（命令树的定义是仅有的一份参数说明）。');
  else if (anchors.length === 0) out.push('# 手册：签名条目没有行号定位，读不出原文窗。');
  for (const anchor of anchors) {
    const next = (index.signatures.get(anchor.at.source) ?? []).find((line) => line > anchor.at.from);
    const win = (index.manual.get(anchor.at.source) ?? []).filter((l) => l.at.from >= anchor.at.from && (next === undefined || l.at.from < next) && !used.has(String(l.entry.reference)));
    const cut = bounded(win, LOOKUP_BOUNDS.windowEntries, LOOKUP_BOUNDS.windowChars);
    for (const l of win) used.add(String(l.entry.reference));
    const data = isRecord(anchor.entry.data) ? anchor.entry.data : {};
    const place = [typeof data.manual_name === 'string' ? data.manual_name : '', ...(Array.isArray(data.section_path) ? data.section_path.map(String) : [])].filter(Boolean).join(' > ');
    out.push(`# 手册原文窗（${place || '手册'}）：按原文行号排列，从${sourceName(anchor.at.source, anchor.at.from)} 的签名行起，到同源下一条命令签名行${next === undefined ? '（没有）即这份源文件末尾' : `（行 ${next}）`}之前；共 ${win.length} 条，${cut.hidden.length === 0 ? '全部显示' : `显示前 ${cut.shown.length} 条`}。`, ...groupedLines(source, cut.shown), ...leftOut(source, '手册原文窗', win, cut, cuts));
  }
  const linked = (index.rows.get(head) ?? []).filter((l) => !used.has(String(l.entry.reference)));
  if (linked.length > 0) {
    const cut = bounded(linked, LOOKUP_BOUNDS.rowEntries, LOOKUP_BOUNDS.rowChars);
    for (const l of linked) used.add(String(l.entry.reference));
    out.push(`# 手册对这条命令各参数的说明里不在上面的窗口里的（${linked.length} 行，${cut.hidden.length === 0 ? '全部显示' : `显示前 ${cut.shown.length} 行`}）：`, ...groupedLines(source, cut.shown), ...leftOut(source, '参数说明行', linked, cut, cuts));
  }
  const longer = new Set(childNames(found.node));
  const examples = index.placed.filter((l) => !used.has(String(l.entry.reference)) && String(l.entry.statement).split('\n').some((line) => startsWithCommand(line, headWords, longer)));
  if (examples.length === 0) out.push('# 手册里没有以这条命令开头的示例行（窗口之外）。');
  else {
    const shownExamples = examples.slice(0, LOOKUP_BOUNDS.examples), where: BlockPosition[] = [];
    out.push(`# 手册里以这条命令开头的示例行（窗口之外，共 ${examples.length} 条，${examples.length > shownExamples.length ? `显示前 ${shownExamples.length} 条` : '全部显示'}；按节点路径、原文行号排）：`);
    let node: Row | null = null, long = 0;
    for (const l of shownExamples) {
      if (l.node !== node) { out.push(nodeLine(source, l.node)); node = l.node; }
      const shown = exampleLines(source, l, headWords, longer);
      out.push(...shown.lines);
      if (shown.long) long++;
      const pos = headingPosition(source, l);
      if (pos !== null) where.push(pos);
    }
    if (where.length > 0) out.push(`# 这些示例的标注行在 ${list([...new Set(where.map((a) => `knowledge/${a.file}`))])} 的第 ${list(where.map((a) => String(a.line)))} 行；要上下文就从这些行附近往前后读。`);
    if (long > 0) cuts.push(`示例里 ${long} 条长条目只列命令行`);
    if (examples.length > shownExamples.length) { cuts.push(`示例 ${examples.length} 条只显示 ${shownExamples.length} 条`); out.push(`# 还有 ${examples.length - shownExamples.length} 条示例没有列出；节点块的位置见上面各节点行，按行读。`); }
  }
  out.push(`# 上限：手册原文窗最多 ${LOOKUP_BOUNDS.windowEntries} 条或 ${LOOKUP_BOUNDS.windowChars} 字，参数说明行最多 ${LOOKUP_BOUNDS.rowEntries} 条，示例最多 ${LOOKUP_BOUNDS.examples} 条；${cuts.length === 0 ? '本次没有截断' : `本次截断：${cuts.join('；')}`}。`);
  return `${out.join('\n')}\n`;
}

export function lookupHeads(source: LookupSource, prefix: string): string {
  const tokens = tokensOf(prefix, '--heads', usage('--heads', '<命令词前缀>'));
  if (tokens.some((token) => token.quoted)) throw new CallFailure('invalid_parameters', '--heads 的值只能是命令词，带了引号词（参数）', usage('--heads', '<命令词前缀>'));
  const index = indexOf(source.tree), words = tokens.map((t) => t.value), walk = walkWords(source.tree, words);
  if (walk.stopped !== null) return `${missLines(source, index, 'heads', words, walk).join('\n')}\n`;
  const node = walk.nodes.at(-1)!, heads = subtreeHeads(source.tree, node), shown = heads.slice(0, LOOKUP_BOUNDS.heads), owner = words.join(' ');
  const cuts = heads.length > shown.length ? [`命令头 ${heads.length} 条只列 ${shown.length} 条`] : [];
  const out: string[] = [heads.length === 0 ? `# 命令树里 ${owner} 之下没有命令头（只有分支）。` : `# 命令头 ${owner}：命令树里共 ${heads.length} 条，${heads.length > shown.length ? `显示前 ${shown.length} 条` : '全部显示'}（含它自己的定义，按命令树顺序）。`];
  for (const head of shown) out.push(syntaxOf(head.def));
  if (heads.length > shown.length) out.push(`# 还有 ${heads.length - shown.length} 条没有列出：用更长的前缀缩小，例如 --heads '${owner} <下一词>'。`);
  out.push(...nextWordsLines(source.tree, node, owner, { counts: true }), "# 看某条命令的定义、手册原文窗和逆操作：--param '<完整命令词>'。", `# 上限：最多列 ${LOOKUP_BOUNDS.heads} 条命令头；${cuts.length === 0 ? '本次没有截断' : `本次截断：${cuts.join('；')}`}。`);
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
  if (readOnly === true) return { kind: 'none_needed', candidates: [], note: '命中产品声明的只读前缀' };
  if (policy === null) return { kind: 'unknown', candidates: [], note: '缺少有效 command_policy，无法确定逆操作' };
  if (access !== null && !writesConfiguration(policy, path, access)) return { kind: 'none_needed', candidates: [], note: `命令级别 ${access} 不在产品声明的配置级别里` };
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
  if (hasEnumPair) return { kind: 'alternative', candidates: [{ line: headLine, in_tree: true, reference: String(def.reference) }], note: '由命令自身的互逆枚举参数取值切回反向状态' };
  const inverse = inverseLine(policy, line);
  if (inverse !== null) {
    const invHead = inverseLine(policy, headLine) ?? inverse;
    const target = headAt(tree, invHead);
    return { kind: 'inverse_rule', candidates: [{ line: inverse, in_tree: target !== null, reference: target ? String(target.def.reference) : null }] };
  }
  void path;
  return { kind: 'unknown', candidates: [], note: '产品未声明对应逆操作规则' };
}

export function verifyCommands(source: LookupSource, lines: readonly string[]): VerifyCommandResult[] {
  if (lines.length === 0) throw new CallFailure('invalid_parameters', '待核验命令列表是空的', '至少提供一条待核验命令后重试');
  const index = indexOf(source.tree);
  const policy = readCommandPolicy(source.run.command_policy);
  const claims = readValueDomainClaims(source.run.value_domains ?? []);
  return lines.map((rawLine) => {
    const line = String(rawLine);
    const tokens = commandTokens(line);
    if (tokens === null || tokens.length === 0) {
      return { line, matched: false, status: 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: '不是单行非空命令语法' };
    }
    const state = parseCommandState(index.grammar, line);
    if (state.status !== 'parsed' || state.path === null) {
      return { line, matched: false, status: state.status === 'parameters_unchecked' ? 'parameters_unchecked' : 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: state.missing ?? '未匹配到锁定命令树中的完整命令与参数签名' };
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
      const undoText = row.undo.kind === 'none_needed' ? (row.read_only === true ? '只读无需逆操作' : `无需逆操作（${row.undo.note ?? ''}）`) : row.undo.candidates.length ? `逆操作：${row.undo.candidates.map((c) => `${c.line}${c.in_tree ? '' : '（不在命令树内）'}`).join(' / ')}` : `逆操作未知（${row.undo.note ?? '无规则'}）`;
      out.push(`# 核对正确：${row.line}`, `  路径：${row.path}；${undoText}；引用：${row.references.join('、')}`);
      for (const conf of row.confirmations) out.push(`  确认提示：${conf.prompt} -> ${conf.answer}`);
    } else {
      out.push(`# 核对未通过（${row.status}）：${row.line}`, `  事实：${row.diagnostic ?? '未通过命令树校验'}`);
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
const HEADING_PROVENANCE_LINE = /^· 引用 (?:tree|src|rec):[0-9a-f]{64}[^\n]*\n?/gm;
const VERIFY_CITATION_TAIL = /；引用：(?:(?:tree|src):[0-9a-f]{64}[^；\n]*、?)+/g;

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
    const disclosure_rule = `${ver} 的现有手册和命令树里没有写这个问题（已检索：${scopeDesc}）。禁止凭经验猜测或编造未在命令树与手册中出现的命令或参数。`;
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
    if (line.startsWith('# 参数取值限制')) section = 'value_domain';
    else if (line.startsWith('# 逆操作')) section = 'inverse';
    else if (line.startsWith('# 手册')) section = 'default';
    const tree = /^· 引用 ((?:tree|src):[0-9a-f]{64}\S+)/.exec(line)?.[1];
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
    const text = dual.disclosure_rule ? `${baseText}# 未命中披露：${dual.disclosure_rule}\n` : baseText;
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
  const miss = baseText.startsWith('# 命令树里没有') || baseText.includes('之下没有命令头');
  const evidence_status: CommandEvidenceStatus = !miss
    ? 'found'
    : searched_scope.complete_manual_searched
      ? 'not_in_manual'
      : 'partial_search';
  const cutMatch = /本次截断：([^\n]+)。/m.exec(baseText);
  const refs = extractTextCitations(baseText);
  const dual = buildDualTrackAnswer({ text: baseText, references: refs, evidenceStatus: evidence_status, searchedScope: searched_scope, ...(versionLabel ? { versionLabel } : {}) });
  const text = dual.disclosure_rule ? `${baseText}# 未命中披露：${dual.disclosure_rule}\n` : baseText;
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

export interface LookupRequest { mode: 'param' | 'heads'; query: string }

// Work only from the locked commands subtree. In particular, a miss here says nothing about presence in a manual.
function lookupSummary(source: LookupSource, { mode, query }: LookupRequest): string {
  const tokens = tokensOf(query, '--' + mode, usage('--' + mode, '<命令词>'));
  const words = leadingWords(tokens);
  if (!words.length || (mode === 'heads' && words.length !== tokens.length)) {
    throw new CallFailure('invalid_parameters', `--${mode} 需要命令词`, usage('--' + mode, '<命令词>'));
  }
  const walk = walkWords(source.tree, words), head = deepestHead(walk);
  const lines: string[] = [];
  let clipped = false;
  const syntax = (def: Row) => {
    const first = String(def.statement).split('\n', 1)[0]!;
    if (first.length > LOOKUP_BOUNDS.syntaxChars) clipped = true;
    return syntaxOf(def);
  };
  if (mode === 'heads' && walk.stopped === null) {
    const node = walk.nodes.at(-1)!, heads = subtreeHeads(source.tree, node);
    if (!heads.length) return '该前缀下没有命令头，未查手册。';
    const shown = heads.slice(0, LOOKUP_BOUNDS.branchHeads);
    lines.push(`${words.join(' ')} 共 ${heads.length} 条命令头${shown.length < heads.length ? '，仅列前 ' + shown.length + ' 条' : ''}`, ...shown.map(h => syntax(h.def)));
  } else if (mode === 'param' && head) {
    const def = definitionsOf(head.node)[0]!, kept = words.slice(0, head.depth);
    lines.push(syntax(def), '· 引用 ' + def.reference);
    if (head.depth !== tokens.length) lines.push(`只命中前 ${head.depth} 个命令词，未核对后续参数。`);
    if (def.data.signatures.length > LOOKUP_BOUNDS.signatures) lines.push(`共 ${def.data.signatures.length} 个签名，仅列前 ${LOOKUP_BOUNDS.signatures} 个的参数范围。`);
    lines.push(...uncheckedLines(def), ...signatureParamLines(def), ...valueDomainLines(source, kept.join(' ')),
      ...policyLines(source, { node: head.node, def, words: kept }, true));
  } else {
    const reached = walk.nodes.at(-1);
    if (!reached) return '命令树未命中，未查手册。';
    const names = childNames(reached);
    return `命令树未命中，未查手册。已到 ${reached.path}，下一词共 ${names.length} 个，列出 ${Math.min(names.length, LOOKUP_BOUNDS.branchHeads)} 个：${list(names.slice(0, LOOKUP_BOUNDS.branchHeads))}`;
  }
  if (clipped) lines.push(`语法行超过 ${LOOKUP_BOUNDS.syntaxChars} 字符的部分已省略。`);
  return lines.join('\n');
}

/** Reserve space for a visible result or refusal for every argument. Never split a reference or a JSON record. */
export function lookupBatch(source: LookupSource, requests: readonly LookupRequest[], json = false): { text: string; failed: boolean } {
  const count = requests.length, limit = LOOKUP_BOUNDS.windowChars;
  if (!count || count > LOOKUP_BOUNDS.queries) throw new CallFailure('invalid_parameters', `收到 ${count} 项查询，每批允许 1 到 ${LOOKUP_BOUNDS.queries} 项`, '同一行使用 --param 或 --heads');
  if (count === 1) {
    const one = lookupCommandQa(source, requests[0]!);
    return { text: json ? JSON.stringify(one, null, 2) + '\n' : one.text, failed: false };
  }
  const prefix = json ? '[' : `# 锁定命令树 ${source.tree.root}，共 ${count} 项摘要，完整证据请单查。\n`;
  const suffix = json ? ']\n' : `\n# 摘要结束，共 ${count} 项。\n`;
  const separator = json ? ',' : '\n';
  const labels = requests.map((r, i) => `[${i + 1}/${count} --${r.mode}]`);
  const note = `本批最多 ${limit} 字符，本项完整结果放不下，已省略，请单查。`;
  const rows = requests.map(({mode}, i) => json
    ? JSON.stringify({ position: i + 1, mode, bounds: { truncated: true, notes: [note] } })
    : labels[i] + ' ' + note);
  let remaining = limit - prefix.length - suffix.length - rows.join(separator).length, failed = false;
  for (const [i, request] of requests.entries()) {
    let row: string;
    try {
      row = json ? JSON.stringify(lookupCommandQa(source, request)) : labels[i] + ' ' + lookupSummary(source, request);
    } catch (error) {
      if (!(error instanceof CallFailure)) throw error;
      failed = true;
      row = json ? JSON.stringify({ position: i + 1, mode: request.mode, error: { category: error.category, fact: error.fact, next_action: error.next_action } })
        : labels[i] + ' ' + formatCallError(error);
    }
    const delta = row.length - rows[i]!.length;
    if (delta > remaining) { failed = true; continue; }
    rows[i] = row;
    remaining -= delta;
  }
  return { text: prefix + rows.join(separator) + suffix, failed };
}
