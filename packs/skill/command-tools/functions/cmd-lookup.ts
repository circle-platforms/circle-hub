import type { CommandParseStatus } from '../../../../contracts/generated/vocabulary.ts';
import { CallFailure, clip, formatCallError, isRecord } from './call-error.ts';
import { alternativeLines, fillsPair, inverseLine, isGlobalOnlyCommand, owesNoUndo, readCommandPolicy, undoRules, within, type CommandPolicy, type DestructivePaths } from './modules/command-check/command-policy.ts';
import { commandIdentity, commandTokens, compileGrammar, parseCommandState, type CommandDefinition, type CommandGrammar } from './modules/command-check/grammar.ts';
import { argumentReadings, unreadReason } from './modules/command-check/unread-line.ts';
import { extractSectionPaths, type LockedTree } from './modules/command-check/catalog-selection.ts';
import { alsoDescribes, blockPositions, ENTRY_HEADING, entryLines, inSourceOrder, nodeLines, sourceLines, type BlockPosition, type EntryText } from './modules/command-check/knowledge-text.ts';
import { placeUnderCommands, type ManualHeading, type SourcePlace } from './modules/command-check/manual-headings.ts';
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

/** Where a node of the tree stands among the files of the run. `alone`: in a file of its own, as a section of the manual has it, whose folder shows its subsections and whose text does not name them. */
export interface LookupPosition extends BlockPosition { alone?: true }
export interface LookupRun { run: string; root: string; version?: string; product?: string; command_policy?: unknown; value_domains?: unknown }
/** From the contract of the run. cleared: what a command line begins with that the executor undoes by itself. destructive: the commands that are never sent, by their path, the path above them or a word of it. */
export interface LookupSource { tree: LockedTree; run: LookupRun; blocks?: ReadonlyMap<string, LookupPosition>; cleared?: readonly string[]; destructive?: DestructivePaths }

const COMMANDS = '/commands';
const RETRY = "Re-download this run's full knowledge/nodes.jsonl";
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

interface Located { entry: Row; node: Row; at: SourcePlace | null }
interface HeadRow { words: string[]; node: Row; def: Row }
/** A heading of the manual with the entries beneath it. */
interface Place { heading: ManualHeading; entries: Located[] }
interface Index {
  heads: HeadRow[];
  definitions: CommandDefinition[];
  grammar: CommandGrammar;
  /** Every entry that is no definition of a command, node by node, each node in the order of its source. */
  manual: Located[];
  /** The headings by each command they name, and by the words they are written in. */
  places: Map<string, Place[]>;
  written: Map<string, Place[]>;
  /** The table rows that describe a parameter of a command. */
  rows: Map<string, Located[]>;
  /** What the manual says of a command at the node of the command itself, by the path of the node. */
  beside: Map<string, Located[]>;
  /** The entries that speak of a command beneath the heading of another. */
  elsewhere: Map<string, Located[]>;
}
const indexes = new WeakMap<LockedTree, Index>();
const into = <K, V>(map: Map<K, V[]>, key: K): V[] => map.get(key) ?? map.set(key, []).get(key)!;

/** The number of the block of the manual an entry was taken from, where its source counts blocks and not lines. */
const blockOf = (entry: Row): number => Number(/\/b\/(\d+)(?:\/|$)/.exec(String((Array.isArray(entry.fragments) ? entry.fragments : [])[0] ?? ''))?.[1] ?? 0);

/** The words of a heading before its first parameter, and one line for each word it offers there: "pool mode {on|off}" is asked for as "pool mode" and as "pool mode on". */
function writtenAs(name: string): string[] {
  const [, words = '', offered] = /^([^<\[{]*)(?:\{([^{}]*)\})?/.exec(name)!, base = words.trim();
  return [base, ...(offered ?? '').split('|').filter(Boolean).map((word) => `${base} ${word}`)].filter(Boolean);
}

function indexOf(tree: LockedTree): Index {
  const known = indexes.get(tree);
  if (known !== undefined) return known;
  const definitions: CommandDefinition[] = [];
  const index: Index = { heads: [], definitions, grammar: compileGrammar([]), manual: [], places: new Map(), written: new Map(), rows: new Map(), beside: new Map(), elsewhere: new Map() };
  const headings = placeUnderCommands([...tree.nodes.values()]), located = new Map<unknown, Located>();
  for (const node of tree.nodes.values()) {
    if (isCommandsNode(String(node.path))) {
      for (const entry of definitionsOf(node)) {
        const words = (entry.data as Row).words;
        if (!Array.isArray(words) || !words.every((w: unknown) => typeof w === 'string' && w.length > 0)) continue;
        index.heads.push({ words, node, def: entry });
        definitions.push({ path: String(node.path), words, signatures: entry.data.signatures as CommandDefinition['signatures'] });
      }
      // The tree of some builds has the manual of a command at the node of the command and not in a chapter. A search that passed these by said of eight texts that no entry has them.
      const own = (node.entries as Row[]).filter((entry) => !isDefinition(entry) && formOf(entry) !== 'signature').sort((a, b) => blockOf(a) - blockOf(b));
      for (const entry of own) { const item: Located = { entry, node, at: sourceLines(entry as EntryText) }; index.manual.push(item); into(index.beside, String(node.path)).push(item); for (const { commands } of alsoDescribes(entry, String(node.path))) for (const command of commands) into(index.elsewhere, command).push(item); }
      continue;
    }
    for (const entry of inSourceOrder(node.entries as unknown as EntryText[]) as unknown as Row[]) {
      const item: Located = { entry, node, at: sourceLines(entry as EntryText) }, parameter = isRecord(entry.data) && isRecord(entry.data.parameter) ? entry.data.parameter : null;
      located.set(entry, item); index.manual.push(item);
      for (const { commands } of alsoDescribes(entry, String(node.path))) for (const command of commands) into(index.elsewhere, command).push(item);
      if (parameter !== null) for (const command of (entry.commands ?? parameter.commands ?? []) as unknown[]) if (typeof command === 'string') into(index.rows, command).push(item);
    }
  }
  for (const heading of headings) {
    const place: Place = { heading, entries: heading.entries.flatMap((entry) => located.get(entry) ?? []) };
    for (const command of heading.commands) into(index.places, command).push(place);
    for (const words of writtenAs(heading.name)) into(index.written, words).push(place);
  }
  index.grammar = compileGrammar(definitions);
  indexes.set(tree, index);
  return index;
}

function tokensOf(text: string, label: string, usageText: string): Token[] {
  const tokens = commandTokens(text);
  if (tokens === null) throw new CallFailure('invalid_parameters', `${label} must be a single valid command line (closed quotes, no newlines, max 2000 chars)`, `Rewrite as a single line with matched quotes. ${usageText}`);
  if (tokens.length === 0) throw new CallFailure('invalid_parameters', `${label} is empty`, `Provide command words. ${usageText}`);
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
  if (top === undefined) throw new CallFailure('invalid_parameters', 'Locked command tree has no /commands node', RETRY);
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

type RefKind = CommandQaOutput['references'][number]['kind'];
type RefCollector = (reference: string, kind: RefKind) => void;
const VALID_TREE_OR_SRC_REF = /^(?:tree|src):[0-9a-f]{64}\//;
function refCollector(): { list: CommandQaOutput['references']; add: RefCollector } {
  const seen = new Set<string>(), list: CommandQaOutput['references'] = [];
  return {
    list,
    add(reference, kind) {
      if (!VALID_TREE_OR_SRC_REF.test(reference) || seen.has(reference)) return;
      seen.add(reference);
      list.push({ reference, kind });
    },
  };
}
interface LookupStructuredResult {
  text: string;
  matched: boolean;
  /** The command tree or the manual has something of these words, also where they are no command. */
  evidence: boolean;
  truncated: boolean;
  notes: string[];
  references: CommandQaOutput['references'];
}

function nextWordsLines(tree: LockedTree, node: Row, owner: string, options: { typed?: string; counts: boolean }): string[] {
  const names = childNames(node);
  if (names.length === 0) return [];
  const shown = names.slice(0, LOOKUP_BOUNDS.nextWords).map((name) => (options.counts ? `${name}(${subtreeHeads(tree, childNode(tree, node, name)!).length})` : name));
  const size = names.length > shown.length ? `${shown.length}/${names.length}` : `${names.length}`;
  const out = [`# Next words under ${owner} (${size}): ${list(shown)}.`];
  if (options.typed !== undefined) {
    const starts = names.filter((name) => name.startsWith(options.typed!));
    out.push(`# Starting with '${options.typed}': ${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.nextWords)) : 'none'}.`);
  }
  return out;
}

const caseLines = (names: readonly string[], typed: string): string[] => {
  const same = names.filter((name) => name !== typed && name.toLowerCase() === typed.toLowerCase());
  return same.length === 0 ? [] : [`# Case mismatch: command tree is case-sensitive (tree has ${list(same)}, got ${typed}).`];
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

/** Words that are no command of the tree: the commands that begin with them, a heading of the manual that has them, or how many of its entries do. */
function missResult(source: LookupSource, index: Index, words: readonly string[], walk: Walk): LookupStructuredResult {
  const tree = source.tree, shown = words.join(' '), out: string[] = [], used = new Set<string>(), cuts: string[] = [], refs = refCollector();
  const same = samewordHeads(index, words);
  if (walk.nodes.length === 0) {
    const names = childNames(tree.nodes.get(COMMANDS)!), typed = walk.stopped ?? '', starts = names.filter((n) => n.startsWith(typed));
    out.push(`# Not in command tree: ${shown}.`, `# Top-level word '${typed}' not found (starting with '${typed}': ${starts.length ? list(starts.slice(0, LOOKUP_BOUNDS.topWords)) : 'none'}).`, ...caseLines(names, typed));
    if (same.length === 0) out.push(`# Top-level words (${names.length > LOOKUP_BOUNDS.topWords ? `${LOOKUP_BOUNDS.topWords}/${names.length}` : names.length}): ${list(names.slice(0, LOOKUP_BOUNDS.topWords))}.`);
  } else if (walk.stopped === null) {
    const reached = walk.nodes.at(-1)!, heads = subtreeHeads(tree, reached), shownHeads = heads.slice(0, LOOKUP_BOUNDS.branchHeads);
    out.push(`# Not in command tree: ${shown} (branch only; ${heads.length > shownHeads.length ? `showing ${shownHeads.length}/${heads.length} heads, run --heads '${shown}'` : `${heads.length} heads`}):`);
    for (const head of shownHeads) out.push(syntaxOf(head.def));
    out.push(...nextWordsLines(tree, reached, shown, { counts: true }));
  } else {
    const reached = walk.nodes.at(-1)!, owner = words.slice(0, walk.nodes.length).join(' ');
    out.push(`# Not in command tree: ${shown}.`, `# Stopped after '${owner}': '${walk.stopped}' is not a valid next word.`, ...nextWordsLines(tree, reached, owner, { typed: walk.stopped, counts: false }), ...caseLines(childNames(reached), walk.stopped));
  }
  const written = index.written.get(shown) ?? [], absent = written.filter((place) => place.heading.commands.length === 0);
  if (absent.length > 0) out.push('# Manual drift: present as manual signature but absent from locked command tree:');
  const room = manualRoom();
  for (const place of [...absent, ...written.filter((one) => !absent.includes(one))].slice(0, 3)) out.push(...placeLines(source, place, room, used, cuts, refs.add));
  if (same.length > 0) {
    out.push('# Same-word command heads in tree:');
    for (const head of same) out.push(`  ${syntaxOf(head.def)}`);
  }
  const { hits, chapters } = written.length > 0 || walk.stopped === null ? { hits: [], chapters: [] } : withText(tree, index, shown);
  if (hits.length > 0) out.push(`# Manual text: ${hits.length} of ${index.manual.length} entries have these words; --text '${shown}' prints them.`);
  out.push(...chapterLines(chapters));
  return { text: `${out.join('\n')}\n`, matched: false, evidence: walk.stopped === null || written.length > 0 || hits.length > 0 || chapters.length > 0, truncated: cuts.length > 0, notes: cuts, references: refs.list };
}

/** The text of an entry without its markup and blanks: a line break may stand anywhere in it. */
const squeezed = (text: string): string => text.replaceAll(/[\s*\\]+/g, '').toLowerCase();
/** The entries of the manual that have a text as it is written, or else each of its words, and the chapters that have it in their title. */
function withText(tree: LockedTree, index: Index, text: string): { hits: Located[]; asWritten: boolean; chapters: string[] } {
  const whole = squeezed(text), words = text.trim().split(/\s+/).map(squeezed).filter(Boolean);
  if (!whole) return { hits: [], asWritten: true, chapters: [] };
  const chapters = [...tree.nodes.values()].filter((node) => !isCommandsNode(String(node.path)) && squeezed(String(node.name ?? '')).includes(whole)).map((node) => String(node.path));
  const rows = index.manual.map((located) => ({ located, statement: squeezed(String(located.entry.statement)) }));
  const having = (wanted: readonly string[]): Located[] => rows.filter((row) => wanted.every((word) => row.statement.includes(word))).map((row) => row.located);
  const written = having([whole]);
  return written.length || words.length < 2 ? { hits: written, asWritten: true, chapters } : { hits: having(words), asWritten: false, chapters };
}
const chapterLines = (chapters: readonly string[]): string[] => {
  const most = LOOKUP_BOUNDS.rowEntries, count = chapters.length > most ? `the first ${most} of ${chapters.length}` : chapters.length;
  return chapters.length ? [`# Chapters with these words in their title (${count}): ${list(chapters.slice(0, most))}. --node '${chapters[0]}' prints one.`] : [];
};

const nodeLine = (source: LookupSource, node: Row): string => {
  const at = source.blocks?.get(String(node.path));
  return `# ${node.path}${at === undefined ? '' : ` (knowledge/${at.file}:${at.line})`}`;
};
const blockLines = (source: LookupSource, node: Row, entries: readonly Row[]): string[] =>
  [nodeLine(source, node), ...entries.flatMap((entry) => entryLines(entry as EntryText))];
function headingPosition(source: LookupSource, located: Located): BlockPosition | null {
  const at = source.blocks?.get(String(located.node.path));
  if (at === undefined) return null;
  const heading = `${ENTRY_HEADING}${located.entry.reference}`;
  let offset = 0;
  for (const element of nodeLines(String(located.node.path), at.alone ? [] : childNames(located.node), located.node.entries as EntryText[])) {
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
/** Where entries of several nodes stand that had no room: each node by the first of them, from which --node goes on. A sentence that is declared for a whole chapter leaves dozens out, and the reference of an entry has two hashes. */
function omittedPlaces(hidden: readonly Located[]): string {
  const nodes = [...Map.groupBy(hidden, (l) => l.node).values()], shown = nodes.slice(0, LOOKUP_BOUNDS.rowEntries), rest = nodes.slice(shown.length);
  return `${shown.map((own) => `'${own[0]!.entry.reference}'${own.length > 1 ? ` (${own.length} entries from there on)` : ''}`).join(', ')}${rest.length ? ` and ${rest.flat().length} more in ${rest.length} other nodes` : ''}`;
}
function leftOut(what: string, all: readonly Located[], cut: Cut, cuts: string[]): string[] {
  if (cut.hidden.length === 0) return [];
  cuts.push(`${what} ${cut.shown.length}/${all.length}${cut.byChars ? ' (char limit)' : ''}`);
  return [`# Omitted ${cut.hidden.length} entries: --node '${cut.hidden[0]!.entry.reference}' goes on from there.`];
}
/** Tells whether a text has the words of a command as they stand, whatever markup or line break is between them, and not those of a longer command. */
function mentions(command: string, longer: readonly string[]): (statement: string) => boolean {
  const exact = (word: string): string => word.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&'), words = command.split(' ');
  const named = new RegExp(`(?<![\\w-])${words.map(exact).join('\\s+')}(?![\\w-]${longer.length ? `|\\s+(?:${longer.map(exact).join('|')})(?![\\w-])` : ''})`);
  return (statement) => statement.includes(words[0]!) && named.test(statement.replaceAll(/[*\\]/g, ''));
}
interface Room { entries: number; chars: number }
/** What the manual has beneath one of its headings, as far as there is room for it. The name of the heading stands above the entries once. */
function placeLines(source: LookupSource, { heading, entries }: Place, room: Room, used: Set<string>, cuts: string[], addRef: RefCollector): string[] {
  const win = entries.filter((l) => !used.has(String(l.entry.reference))).map((l) => (l.entry.under === heading.name ? { ...l, entry: { ...l.entry, under: undefined } } : l)), cut = bounded(win, room.entries, room.chars);
  for (const l of win) used.add(String(l.entry.reference));
  for (const l of cut.shown) { addRef(String(l.entry.reference), 'manual'); room.entries--; room.chars -= entryLines(l.entry as EntryText).join('\n').length; }
  return [`# Manual under ${heading.name} (${[heading.manual, ...heading.section].filter(Boolean).join(' > ') || 'manual'}, ${cut.shown.length}/${win.length} entries):`, ...groupedLines(source, cut.shown), ...leftOut('manual window', win, cut, cuts)];
}
const manualRoom = (): Room => ({ entries: LOOKUP_BOUNDS.windowEntries, chars: LOOKUP_BOUNDS.windowChars });

/**
 * The manual on one command. Several headings may name it: one for the command, and one for each value of an argument. The heading for the values that the
 * question gives comes first, then that of the command; the others follow while there is room, and are named where there is none.
 */
function commandPlaces(source: LookupSource, index: Index, path: string, head: string, longer: readonly string[], given: readonly string[], used: Set<string>, cuts: string[], addRef: RefCollector): string[] {
  const all = index.places.get(head) ?? [], headings = all.some((place) => !place.heading.inText) ? all.filter((place) => !place.heading.inText) : all;
  if (!headings.length) {
    const own = index.beside.get(path) ?? [];
    if (own.length) {
      const cut = bounded(own, LOOKUP_BOUNDS.windowEntries, LOOKUP_BOUNDS.windowChars);
      for (const l of own) used.add(String(l.entry.reference));
      for (const l of cut.shown) addRef(String(l.entry.reference), 'manual');
      return [`# Manual at this command (${cut.shown.length}/${own.length} entries):`, ...groupedLines(source, cut.shown), ...leftOut('manual window', own, cut, cuts)];
    }
    // The manual may write as a parameter what the tree has as a word: its heading is shorter than the command, and no command itself.
    const words = head.split(' '), shorter = words.flatMap((_, at) => index.written.get(words.slice(0, -1 - at).join(' ')) ?? []).find((place) => !place.heading.commands.length);
    if (shorter !== undefined) return [`# Manual: no heading names this command. The heading "${shorter.heading.name}", which it begins with, is no command of the tree:`, ...placeLines(source, shorter, manualRoom(), used, cuts, addRef)];
    const has = mentions(head, longer), named = index.manual.filter((l) => l.entry.commands?.includes(head) || has(String(l.entry.statement)));
    const why = index.manual.length > 0 && index.manual.every((l) => l.at === null) ? 'the entries of this run have no line numbers, so what stands beneath a heading is not known' : 'no heading names this command';
    if (!named.length) return [`# Manual: ${why}, and none of the ${index.manual.length} entries has its words.`];
    const cut = bounded(named, LOOKUP_BOUNDS.rowEntries, LOOKUP_BOUNDS.rowChars);
    for (const l of cut.shown) { used.add(String(l.entry.reference)); addRef(String(l.entry.reference), 'manual'); }
    return [`# Manual: ${why}. Entries that have its words (${cut.shown.length}/${named.length}):`, ...groupedLines(source, cut.shown), ...(cut.hidden.length ? [`# Omitted ${cut.hidden.length} entries: --text '${head}' prints them.`] : [])];
  }
  const fixed = (place: Place): boolean => place.heading.values.some((value) => value !== null);
  const asked = headings.filter((place) => fixed(place) && place.heading.values.every((value, at) => value === null || (given[at] !== undefined && value.includes(given[at]!))));
  const others = headings.filter((place) => fixed(place) && !asked.includes(place)), room = manualRoom(), out: string[] = [], named: string[] = [];
  for (const place of [...asked, ...headings.filter((one) => !fixed(one)), ...others]) {
    if (others.includes(place) && (asked.length > 0 || room.entries <= 0 || room.chars <= 0)) named.push(place.heading.name);
    else out.push(...placeLines(source, place, room, used, cuts, addRef));
  }
  if (named.length) {
    cuts.push(`headings ${headings.length - named.length}/${headings.length}`);
    out.push(`# More headings of this command, each for a value (${named.length}): ${named.map((name) => (name.startsWith(`${head} `) ? name.slice(head.length + 1) : name)).join('; ')}. The value brings its text, as in --param '${named[0]}'.`);
  }
  return out;
}

/** At 44 of the 222 places where the briefs of one compile told the undo of a command there was none in the tree, for four commands in all, and seven writers thought 53,000 characters on whether they had to write one. */
const CLEARED = 'the executor clears it by itself';
/** Undefined where the run does not say what the executor clears, as one of a recomposition. */
const isCleared = (source: Pick<LookupSource, 'cleared'>, line: string): boolean | undefined => source.cleared?.some((start) => line.startsWith(start));
/** Of 26 writers whose plan was refused for such a command, 19 had looked it up before: they had been told OK, or that the tree does not have the undo, and not what follows from it. */
const BY_HAND = 'in manual_cleanup_blocks, with cleanup_mode "manual"';
/** What a plan does with a command that the product gives no undo for. `named`: the tree has the command of the rule, which takes more or other arguments than the line has. `pair`: that is the other side of a declared pair, and the line may be the undo of that one. */
const byPlan = (policy: CommandPolicy, path: string, cleared: boolean | undefined, named = false, pair = false): string => {
  const undoes = pair || undoRules(policy).some((rule) => within(path, rule.inverse_prefix)), unless = [...(undoes ? ['the line takes back what the plan has set before'] : []), ...(cleared === undefined ? ['the executor clears it by itself, which this run does not say'] : [])].map((one, n) => (n ? ` or ${one}` : `, unless ${one}`)).join('');
  return named ? `a plan has to give that command with all its arguments ${BY_HAND}${unless}` : `a plan has to give its own ${BY_HAND}${unless}`;
};
const signaturesOf = (def: Row): Row[] => (Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[];
/** Given the two words alone, 7 writers of a compile thought in 43 requests on what a plan does with them. */
const confirmText = ({ prompt, answer }: { prompt: string; answer: string }): string => `the device asks ${JSON.stringify(prompt)}. A plan gives that text as the prompt parameter of the call, and the very next step, on the same object with the same method, holds only the answer ${JSON.stringify(answer)}`;

function policyLines(source: LookupSource, head: { node: Row; def: Row; words: string[] }, addRef: RefCollector, compact = false): string[] {
  const raw = source.run.command_policy;
  if (raw === undefined || raw === null) return ['# Policy: none in run.json; undo/read-only omitted.'];
  const policy: CommandPolicy | null = readCommandPolicy(raw);
  if (policy === null) return ['# Policy: invalid command_policy in run.json; undo/read-only omitted.'];
  const pairs = policy.inverse_alternatives ?? [];
  const out: string[] = compact ? [] : [`# Policy: read-only [${policy.read_only.join(', ') || 'none'}]; inverse pairs [${pairs.map((pair) => pair.join('/')).join(', ') || 'none'}].`];
  const path = String(head.node.path), line = head.words.join(' '), none = owesNoUndo(policy, path, signaturesOf(head.def), source.destructive);
  if (none?.kind === 'never_sent') out.push(`# Undo: none; ${none.says}.`);
  else if (none?.kind === 'read_only') out.push(`# Read-only under ${none.prefix}; no undo needed.`);
  else if (none?.kind === 'nothing_to_undo') out.push(`# No undo needed; ${none.says}`);
  else if (none) out.push(`# Access level ${none.levels!.join(', ')} is non-configuration; no undo needed.`);
  else {
    const siblings: string[] = [], pairOf = (sibling: string): string => { const swapped = sibling.split(' ').at(-1)!; return pairs.find((candidate) => candidate.includes(swapped) && head.words.some((w) => candidate.includes(w)))?.join('/') ?? swapped; };
    // The other side of a pair can want more arguments than any line of this command has: then the line does not say what its undo is.
    let unfilled: string | undefined;
    for (const sibling of alternativeLines(policy, [line])) { const partner = headAt(source.tree, sibling); if (partner !== null) { if (fillsPair(signaturesOf(head.def), signaturesOf(partner.def))) siblings.push(sibling); else unfilled = sibling; } }
    for (const sibling of siblings) {
      const label = `inverse pair ${pairOf(sibling)}`;
      const partner = headAt(source.tree, sibling)!;
      out.push(`# Undo (${label}: ${sibling}):`, ...blockLines(source, partner.node, [partner.def])); addRef(String(partner.def.reference), 'inverse');
    }
    if (siblings.length === 0) {
      const inverse = inverseLine(policy, line), target = inverse === null ? null : headAt(source.tree, inverse);
      if (target === null && isCleared(source, line)) out.push(`# Undo: none; ${CLEARED}.`);
      else if (target === null && unfilled !== undefined) {
        const partner = headAt(source.tree, unfilled)!;
        out.push(`# Undo: the product gives none that this command can fill: "${unfilled}", the other side of its declared pair ${pairOf(unfilled)}, takes more arguments; ${byPlan(policy, path, isCleared(source, line), true, true)}:`, ...blockLines(source, partner.node, [partner.def])); addRef(String(partner.def.reference), 'inverse');
      } else if (target === null) out.push(`# Undo: the product gives none (${inverse === null ? 'no unique rule declared' : `its rule makes "${inverse}", which is not in the locked command tree`}); ${byPlan(policy, path, isCleared(source, line))}.`);
      else {
        out.push(`# Undo (rule: ${inverse}):`, ...blockLines(source, target.node, [target.def])); addRef(String(target.def.reference), 'inverse');
        if (isCleared(source, line)) out.push('# The executor clears it by itself, so a plan needs no undo for it.');
      }
    }
    const enumerated = ((Array.isArray(head.def.data.signatures) ? head.def.data.signatures : []) as Row[]).some((sig) => isRecord(sig) && Array.isArray(sig.params) && (sig.params as Row[]).some((p) => isRecord(p) && Array.isArray(p.values) && p.values.some((v: unknown) => pairs.some((pair) => pair.includes(String(v))))));
    if (compact && enumerated) out.push(`# Inverse enum values ${pairs.map(pair => pair.join('/')).join(', ')}`);
    if (siblings.length > 0 || enumerated) out.push('# Undo precedence: inverse enum value on same command > inverse sibling command > prefix rule.');
  }
  if (globalOnly(policy, head.node)) out.push(`# Scope: ${GLOBAL_ONLY}.`);
  for (const conf of policy.confirmations ?? []) if (within(path, conf.command_prefix)) out.push(`# Confirm: ${confirmText(conf)}.`);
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
  return [...found].map(([name, values]) => `# Unchecked constraint on ${name}${values.length ? ` (${values.join(', ')})` : ''}.`);
}

const PROMPT = /^\s*[\w.-]+(?:\([\w.-]*\))?[#>]\s*/u;
function startsWithCommand(line: string, words: readonly string[], longer: ReadonlySet<string>): boolean {
  // Only the first words count: an argument may hold what a command line cannot, such as "\r\n", or go on in the next line.
  const written = line.replace(PROMPT, '').trim().split(/\s+/, words.length + 1);
  return words.every((word, at) => written[at] === word) && !longer.has(written[words.length] ?? '');
}
function exampleLines(located: Located, words: readonly string[], longer: ReadonlySet<string>): { lines: string[]; long: boolean } {
  const statement = String(located.entry.statement).split('\n'), rendered = entryLines(located.entry as EntryText);
  if (statement.length <= LOOKUP_BOUNDS.exampleLines) return { lines: rendered, long: false };
  const matching = statement.filter((line) => startsWithCommand(line, words, longer));
  const count = `${Math.min(matching.length, LOOKUP_BOUNDS.exampleLines)}${matching.length > LOOKUP_BOUNDS.exampleLines ? `/${matching.length}` : ''}`;
  return { lines: [rendered[0]!, ...matching.slice(0, LOOKUP_BOUNDS.exampleLines), `# (Excerpt: ${count} matching line(s) of ${statement.length}; --node with the reference above prints the whole entry.)`], long: true };
}

const usage = (flag: string, shape: string): string => `Usage: ${flag} '${shape}'`;

const RULE_LABELS: Record<ValueRule['kind'], (r: any) => string> = {
  max_bytes: (r) => `max ${r.limit} bytes`,
  max_characters: (r) => `max ${r.limit} chars`,
  part_max_characters: (r) => `max ${r.limit} chars per "${r.separator}" segment`,
  allowed_specials: (r) => `alphanumeric + ${r.characters.join(' ')}`,
  forbidden_characters: (r) => `forbids ${r.characters.join(' ')}`,
  not_at_start: (r) => `cannot start with ${r.characters.join(' ')}`,
  not_at_end: (r) => `cannot end with ${r.characters.join(' ')}`,
  wildcard: (r) => `wildcard ${r.character} at start only`,
  reserved_words: (r) => `reserved words: ${r.words.join(', ')}`,
  no_whitespace: () => 'no whitespace',
};

function signatureParamLines(def: Row): string[] {
  const sigs = (Array.isArray(def.data?.signatures) ? def.data.signatures : []) as Row[];
  return sigs.slice(0, LOOKUP_BOUNDS.signatures).flatMap((sig) => {
    const parts = ((isRecord(sig) && Array.isArray(sig.params) ? sig.params : []) as Row[]).flatMap((p) => {
      if (!isRecord(p) || typeof p.name !== 'string') return [];
      const bits = [
        Array.isArray(p.values) && p.values.length ? `values ${p.values.map(String).join('|')}` : '',
        p.minimum !== undefined || p.maximum !== undefined ? `range ${p.minimum ?? ''}..${p.maximum ?? ''}` : '',
        p.minLength !== undefined || p.maxLength !== undefined ? `len ${p.minLength ?? 0}..${p.maxLength ?? ''}` : '',
        p.default !== undefined && p.default !== '' ? `default ${JSON.stringify(p.default)}` : '',
      ].filter(Boolean);
      return bits.length ? [`${p.name}(${typeof p.type === 'string' ? p.type : 'any'}: ${bits.join(', ')})`] : [];
    });
    return parts.length ? [`# Parameters: ${parts.join('; ')}.`] : [];
  });
}

function valueDomainLines(source: LookupSource, head: string, addRef: RefCollector): string[] {
  const claims = readValueDomainClaims(source.run.value_domains ?? []).filter((c) => c.commands.includes(head));
  if (claims.length === 0) return [];
  for (const c of claims) addRef(c.reference, 'value_domain');
  return [
    `# Value constraints (${claims.length}):`,
    ...claims.flatMap((c) => [`# · ${c.parameter}: ${c.rules.map((r) => RULE_LABELS[r.kind](r)).join('; ')}`, `${ENTRY_HEADING}${c.reference}`, c.row]),
  ];
}

function lookupParamData(source: LookupSource, query: string): LookupStructuredResult {
  const tokens = tokensOf(query, '--param', usage('--param', '<command words>'));
  const words = leadingWords(tokens);
  if (words.length === 0) throw new CallFailure('invalid_parameters', '--param must start with a command word, not a quoted argument', usage('--param', '<command words>'));
  const index = indexOf(source.tree), walk = walkWords(source.tree, words), found = deepestHead(walk), refs = refCollector(), cuts: string[] = [];
  if (found === null) return missResult(source, index, words, walk);
  const headWords = words.slice(0, found.depth), head = headWords.join(' '), def = definitionsOf(found.node)[0]!;
  const signatures = (found.node.entries as Row[]).filter((e) => formOf(e) === 'signature').map((e) => ({ entry: e, at: sourceLines(e as EntryText) })).sort((a, b) => (a.at === null ? 1 : b.at === null ? -1 : a.at.source < b.at.source ? -1 : a.at.source > b.at.source ? 1 : a.at.from - b.at.from));
  const out: string[] = [`# Command: ${head}`];
  const rest = tokens.slice(found.depth);
  if (rest.length > 0) {
    const next = rest[0]!, below = childNames(found.node), rawRest = rest.map((t) => t.raw).join(' ');
    if (!next.quoted && below.includes(next.value)) out.push(`# Extra tokens (${rawRest}): '${head} ${next.value}' is a branch; run --heads '${head} ${next.value}'.`);
    else if (!next.quoted && below.length > 0) { const starts = below.filter((n) => n.startsWith(next.value)); out.push(`# Extra tokens (${rawRest}): treated as args ('${next.value}' is not a subcommand; next words: ${list(below.slice(0, LOOKUP_BOUNDS.nextWords))}${starts.length ? `; prefix matches: ${list(starts)}` : ''}).`); }
    else out.push(`# Extra tokens (${rawRest}): treated as args.`);
  }
  const shownSigs = signatures.slice(0, LOOKUP_BOUNDS.signatures);
  out.push(...blockLines(source, found.node, [def, ...shownSigs.map((r) => r.entry)]));
  refs.add(String(def.reference), 'definition');
  for (const r of shownSigs) refs.add(String(r.entry.reference), 'definition');
  if (signatures.length > LOOKUP_BOUNDS.signatures) {
    cuts.push(`signatures ${LOOKUP_BOUNDS.signatures}/${signatures.length}`);
    out.push(`# Signatures: showing ${LOOKUP_BOUNDS.signatures}/${signatures.length}.`);
  }
  const forms = (def.data.signatures as unknown[]).length;
  if (forms > 1) out.push(`# Forms: ${forms} merged signatures.`);
  out.push(...uncheckedLines(def), ...signatureParamLines(def), ...valueDomainLines(source, head, refs.add));
  const below = subtreeHeads(source.tree, found.node).length - 1;
  if (below > 0) out.push(`# Subcommands (${below}): ${list(childNames(found.node).slice(0, 12))}${childNames(found.node).length > 12 ? '...' : ''}; run --heads '${head}'.`);
  out.push(...policyLines(source, { node: found.node, def, words: headWords }, refs.add));
  const used = new Set<string>();
  out.push(...commandPlaces(source, index, String(found.node.path), head, childNames(found.node), rest.map((token) => token.value), used, cuts, refs.add));
  // What a command leaves off by default can stand with the one that turns it on. The answer on the first had no word of that, and 15 of 19 plans of one compile that made such an object never turned it on.
  // Two books can have the same sentence, which is told once. A place that has more is told whole: the head of a table can be that of another one too.
  const said = new Set<string>(), places = Map.groupBy((index.elsewhere.get(head) ?? []).filter((l, n, all) => !used.has(String(l.entry.reference)) && all.findIndex((one) => one.entry === l.entry) === n), (l) => JSON.stringify([l.node.path, l.entry.under]));
  const elsewhere = [...places.values()].flatMap((place) => { const texts = place.map((l) => String(l.entry.statement)), more = texts.some((text) => !said.has(text)); for (const text of texts) said.add(text); return more ? place : []; });
  if (elsewhere.length > 0) {
    const cut = bounded(elsewhere, LOOKUP_BOUNDS.rowEntries, LOOKUP_BOUNDS.rowChars);
    for (const l of elsewhere) used.add(String(l.entry.reference));
    for (const l of cut.shown) refs.add(String(l.entry.reference), 'manual');
    out.push(`# The manual on this command beneath other headings (${cut.shown.length}/${elsewhere.length} entries):`, ...groupedLines(source, cut.shown), ...(cut.hidden.length ? [`# Omitted ${cut.hidden.length} entries; --node prints each: ${omittedPlaces(cut.hidden)}.`] : []));
    if (cut.hidden.length) cuts.push(`other headings ${cut.shown.length}/${elsewhere.length}`);
  }
  // Rows that the import linked to the command and that stand beneath none of its headings.
  const beneath = new Set((index.places.get(head) ?? []).flatMap((place) => place.entries)), linked = (index.rows.get(head) ?? []).filter((l) => !used.has(String(l.entry.reference)) && !beneath.has(l));
  if (linked.length > 0) {
    const cut = bounded(linked, LOOKUP_BOUNDS.rowEntries, LOOKUP_BOUNDS.rowChars);
    for (const l of linked) used.add(String(l.entry.reference));
    for (const l of cut.shown) refs.add(String(l.entry.reference), 'manual');
    out.push(`# Parameter notes (${cut.shown.length}/${linked.length}):`, ...groupedLines(source, cut.shown), ...leftOut('parameter notes', linked, cut, cuts));
  }
  const longer = new Set(childNames(found.node));
  const examples = index.manual.filter((l) => !used.has(String(l.entry.reference)) && String(l.entry.statement).split('\n').some((line) => startsWithCommand(line, headWords, longer)));
  if (examples.length === 0) out.push('# Examples: none outside manual window.');
  else {
    const shownExamples = examples.slice(0, LOOKUP_BOUNDS.examples), where: BlockPosition[] = [];
    out.push(`# Examples (${shownExamples.length}/${examples.length}):`);
    let node: Row | null = null, long = 0;
    for (const l of shownExamples) {
      if (l.node !== node) { out.push(nodeLine(source, l.node)); node = l.node; }
      const shown = exampleLines(l, headWords, longer);
      out.push(...shown.lines);
      refs.add(String(l.entry.reference), 'manual');
      if (shown.long) long++;
      const pos = headingPosition(source, l);
      if (pos !== null) where.push(pos);
    }
    if (where.length > 0) out.push(`# Example locations: ${where.map((a) => `knowledge/${a.file}:${a.line}`).join(', ')}.`);
    if (long > 0) cuts.push(`${long} long example(s) excerpted`);
    if (examples.length > shownExamples.length) { cuts.push(`examples ${shownExamples.length}/${examples.length}`); out.push(`# Omitted ${examples.length - shownExamples.length} examples.`); }
  }
  if (cuts.length > 0) out.push(`# Truncated: ${cuts.join('; ')}.`);
  return { text: `${out.join('\n')}\n`, matched: true, evidence: true, truncated: cuts.length > 0, notes: cuts, references: refs.list };
}

export function lookupParam(source: LookupSource, query: string): string {
  return lookupParamData(source, query).text;
}

function lookupHeadsData(source: LookupSource, prefix: string): LookupStructuredResult {
  const tokens = tokensOf(prefix, '--heads', usage('--heads', '<command prefix>'));
  if (tokens.some((token) => token.quoted)) throw new CallFailure('invalid_parameters', '--heads accepts command words only, not quoted arguments', usage('--heads', '<command prefix>'));
  const words = tokens.map((t) => t.value), walk = walkWords(source.tree, words);
  if (walk.stopped !== null) return missResult(source, indexOf(source.tree), words, walk);
  const node = walk.nodes.at(-1)!, heads = subtreeHeads(source.tree, node), shown = heads.slice(0, LOOKUP_BOUNDS.heads), owner = words.join(' ');
  const cuts = heads.length > shown.length ? [`heads ${shown.length}/${heads.length}`] : [];
  const out: string[] = [heads.length === 0 ? `# Heads under ${owner}: none (branch only).` : `# Heads under ${owner} (${shown.length}/${heads.length}):`];
  for (const head of shown) out.push(syntaxOf(head.def));
  if (heads.length > shown.length) out.push(`# Omitted ${heads.length - shown.length} heads: narrow with --heads '${owner} <next word>'.`);
  out.push(...nextWordsLines(source.tree, node, owner, { counts: true }));
  if (cuts.length > 0) out.push(`# Truncated: ${cuts.join('; ')}.`);
  return { text: `${out.join('\n')}\n`, matched: heads.length > 0, evidence: true, truncated: cuts.length > 0, notes: cuts, references: [] };
}

export function lookupHeads(source: LookupSource, prefix: string): string {
  return lookupHeadsData(source, prefix).text;
}

/** The entries of the manual that have a text, each with its reference and the command it is about. */
function lookupTextData(source: LookupSource, query: string): LookupStructuredResult {
  if (!squeezed(query)) throw new CallFailure('invalid_parameters', '--text is empty', usage('--text', '<words of the manual>'));
  const index = indexOf(source.tree), { hits, asWritten, chapters } = withText(source.tree, index, query), cut = bounded(hits, LOOKUP_BOUNDS.windowEntries, LOOKUP_BOUNDS.windowChars), refs = refCollector(), all = index.manual.length;
  for (const l of cut.shown) refs.add(String(l.entry.reference), 'manual');
  const cuts = cut.hidden.length ? [`entries ${cut.shown.length}/${hits.length}`] : [];
  const out = [
    !hits.length ? `# Manual text: none of the ${all} entries has "${query}", nor all of its words.` : `# Manual text: ${hits.length} of ${all} entries have ${asWritten ? `"${query}"` : `each word of "${query}", none has it as written`}${cut.hidden.length ? `; the first ${cut.shown.length}` : ''}:`,
    ...groupedLines(source, cut.shown), ...(cut.hidden.length ? [`# Omitted ${cut.hidden.length} entries: more words narrow the search.`] : []), ...chapterLines(chapters),
  ];
  return { text: `${out.join('\n')}\n`, matched: hits.length + chapters.length > 0, evidence: hits.length + chapters.length > 0, truncated: cuts.length > 0, notes: cuts, references: refs.list };
}

/** The node of a path, written as an answer prints it or with the names as they are ("A/B" for "A%2FB"). Where there is none, the last node on the path. */
function nodeAt(tree: LockedTree, path: string): { node: Row | undefined; left: string } {
  const exact = tree.nodes.get(path);
  if (exact !== undefined) return { node: exact, left: '' };
  let node = tree.nodes.get('/'), left = path.replaceAll(/^\/+|\/+$/g, '');
  while (node !== undefined && left) {
    const named = (node.children as Row[]).flatMap((child) => [String(child.name), String(child.path).split('/').at(-1)!].filter((name) => left === name || left.startsWith(`${name}/`)).map((name) => ({ name, path: String(child.path) })));
    const next = named.sort((a, b) => b.name.length - a.name.length)[0], below = next === undefined ? undefined : tree.nodes.get(next.path);
    if (below === undefined) break;
    node = below; left = left.slice(next!.name.length + 1);
  }
  return { node, left };
}

/** One node with its entries, from the start or from the entry that a reference names: an answer that is cut off goes on this way. The hashes of a reference may be cut as in a plan. */
function lookupNodeData(source: LookupSource, query: string): LookupStructuredResult {
  // Without the slash that a path begins with it is one too where the root has a node of its first name.
  const asked = query.trim(), given = /^(?:\/|tree:)/.test(asked) || String(nodeAt(source.tree, `/${asked}`).node?.path ?? '/') === '/' ? asked : `/${asked}`;
  const reference = /^tree:([0-9a-f]{8,64})(\/[^@]*)(?:@([0-9a-f]{8,64}))?$/.exec(given), path = reference?.[2] ?? given, root = source.tree.root;
  if (!path.startsWith('/')) throw new CallFailure('invalid_parameters', `--node got ${JSON.stringify(given)}, which is no path and no reference`, `Give the path behind "# " or the reference behind "${ENTRY_HEADING.trim()}" as an answer prints it. ${usage('--node', '/manual/<chapter>')}`);
  if (reference !== null && !root.startsWith(reference[1]!)) throw new CallFailure('not_found', `the reference is of the root ${reference[1]!.slice(0, 12)}, and this run holds the root ${root.slice(0, 12)}`, `Look up the path in this run: --node '${path}'`);
  indexOf(source.tree);
  const { node, left } = nodeAt(source.tree, path);
  if (node === undefined || left) throw new CallFailure('not_found', `this run has no node ${path}`, node === undefined ? RETRY : `${node.path} has these nodes below it: ${list(childNames(node).slice(0, LOOKUP_BOUNDS.nextWords)) || 'none'}`);
  const entries = inSourceOrder(node.entries as unknown as EntryText[]).map((entry): Located => ({ entry: entry as unknown as Row, node, at: sourceLines(entry) })), start = reference?.[3] === undefined ? 0 : entries.findIndex((l) => String(l.entry.reference).split('@').at(-1)!.startsWith(reference[3]!));
  if (start < 0) throw new CallFailure('not_found', `the node ${node.path} has no entry ${reference![3]!.slice(0, 12)}`, `Look up the whole node: --node '${node.path}'`);
  const cuts: string[] = [], refs = refCollector(), from = entries.slice(start), cut = bounded(from, LOOKUP_BOUNDS.windowEntries, LOOKUP_BOUNDS.windowChars), names = childNames(node);
  for (const l of cut.shown) refs.add(String(l.entry.reference), isCommandsNode(String(node.path)) ? 'definition' : 'manual');
  const out = [nodeLine(source, node), ...(start === 0 && names.length ? [`  children (${names.length}): ${list(names)}`] : []), entries.length ? `# Entries ${start + 1}-${start + cut.shown.length} of ${entries.length}:` : '# No entry stands at this node itself.',
    ...cut.shown.flatMap((l) => entryLines(l.entry as EntryText)), ...leftOut('entries', from, cut, cuts)];
  return { text: `${out.join('\n')}\n`, matched: true, evidence: true, truncated: cuts.length > 0, notes: cuts, references: refs.list };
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
  /** The product runs this command in the global session only; true for a case that works in a partition as well. */
  global_only?: true;
  diagnostic?: string;
}

const GLOBAL_ONLY = 'runs in the global session only: a device refuses it inside a partition';
const globalOnly = (policy: CommandPolicy | null, node: Row): boolean => isGlobalOnlyCommand(policy, String(node.path), extractSectionPaths((Array.isArray(node.entries) ? node.entries as Row[] : []).map((entry) => entry.data))) !== null;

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

/** The undo of a line by the rule of the product: its forms that the tree reads as a whole command, which has as many of the first arguments as the rule says, or any number of them where it says none. */
function ruleForms(tree: LockedTree, policy: CommandPolicy, path: string, headWords: readonly string[], line: string): UndoCandidate[] {
  const head = inverseLine(policy, headWords.join(' ')), target = head === null ? null : headAt(tree, head);
  if (target === null) return [];
  const rule = policy.inverse_rules.filter((one) => within(path, one.source_prefix)).sort((a, b) => b.source_prefix.length - a.source_prefix.length)[0]!;
  const args = (commandTokens(line, policy.lexer) ?? []).slice(headWords.length).map((token) => token.raw), counts = rule.leading_parameters === undefined ? [...args.keys(), args.length] : [rule.leading_parameters];
  return counts.filter((count) => count <= args.length).map((count) => [head, ...args.slice(0, count)].join(' '))
    .filter((form) => parseCommandState(indexOf(tree).grammar, form, policy.lexer ? { lexer: policy.lexer } : undefined).status === 'parsed').map((form) => ({ line: form, in_tree: true, reference: String(target.def.reference) }));
}

/**
 * The undo of a line by a pair that the product declares, as the check of a plan reads it (command-obligations.ts of the compile): the other value in the same command, or else the command whose last word is the other one, with as many of the
 * arguments as the tree reads. `unfilled`: the tree has that command, and it takes more than the line says. Up to 1.8.1 the bare words of it were given as the undo, which "link on" is not of "link off h1".
 */
function pairedUndo(tree: LockedTree, policy: CommandPolicy, headWords: readonly string[], def: Row, line: string): { forms: UndoCandidate[]; unfilled?: string; several?: true } {
  const pairs = policy.inverse_alternatives ?? [], args = (commandTokens(line, policy.lexer) ?? []).slice(headWords.length), signatures = ((Array.isArray(def.data.signatures) ? def.data.signatures : []) as Row[]).filter(isRecord);
  const reads = (form: string, path?: string): boolean => { const state = parseCommandState(indexOf(tree).grammar, form, policy.lexer ? { lexer: policy.lexer } : undefined); return state.status === 'parsed' && (path === undefined || state.path === path); };
  const otherOf = (word: string, taken: (pair: readonly string[]) => boolean): string | undefined => { const pair = pairs.find((one) => one.includes(word) && taken(one)); return pair && (pair[0] === word ? pair[1] : pair[0]); };
  const swapped = args.flatMap((arg, at) => {
    const other = otherOf(arg.value, (pair) => signatures.some((one) => { const values = Array.isArray(one.params) && isRecord(one.params[at]) ? one.params[at].values : undefined; return Array.isArray(values) && pair.every((word) => values.includes(word)); }));
    const form = [...headWords, ...args.map((one, n) => (n === at ? other : one.raw))].join(' ');
    return other !== undefined && reads(form) ? [{ line: form, in_tree: true, reference: String(def.reference) }] : [];
  });
  if (swapped.length > 0) return { forms: swapped.length > 1 ? [] : swapped, ...(swapped.length > 1 ? { several: true } : {}) };
  const other = otherOf(headWords.at(-1)!, () => true), sibling = other === undefined ? '' : [...headWords.slice(0, -1), other].join(' '), partner = sibling ? headAt(tree, sibling) : null;
  if (partner === null) return { forms: [] };
  for (let count = args.length; count >= 0; count--) {
    const form = [sibling, ...args.slice(0, count).map((one) => one.raw)].join(' ');
    if (reads(form, String(partner.node.path))) return { forms: [{ line: form, in_tree: true, reference: String(partner.def.reference) }] };
  }
  return { forms: [], unfilled: sibling };
}

/** signatures: the one that the line has. */
function resolveUndo({ tree, destructive }: LookupSource, policy: CommandPolicy | null, path: string, headWords: string[], def: Row, signatures: readonly Row[], line: string, cleared: boolean | undefined): VerifyCommandResult['undo'] {
  const none = owesNoUndo(policy, path, signatures, destructive);
  if (none !== null) return { kind: 'none_needed', candidates: [], note: none.kind === 'read_only' ? 'read-only prefix' : none.kind === 'not_configuration' ? `non-configuration access level ${none.levels!.join(', ')}` : none.says };
  if (policy === null) return { kind: 'unknown', candidates: [], note: 'missing valid command_policy' };
  const headLine = headWords.join(' '), paired = pairedUndo(tree, policy, headWords, def, line);
  if (paired.forms.length > 0) return { kind: 'alternative', candidates: paired.forms };
  if (paired.several) return { kind: 'unknown', candidates: [], note: 'two values of this line are of declared pairs of opposite values, which gives no single undo command, and the check of a plan takes none' };
  const forms = ruleForms(tree, policy, path, headWords, line), inverse = inverseLine(policy, line);
  if (forms.length > 0) return { kind: 'inverse_rule', candidates: forms, ...(cleared ? { note: `${CLEARED}, so a plan needs none` } : {}) };
  if (cleared) return { kind: 'none_needed', candidates: [], note: CLEARED };
  if (paired.unfilled !== undefined) return { kind: 'alternative', candidates: [{ line: paired.unfilled, in_tree: false, reference: null }], note: `the product gives none: "${paired.unfilled}", the other side of its declared pair, takes more than this line says; ${byPlan(policy, path, cleared, true, true)}` };
  if (inverse === null) return { kind: 'unknown', candidates: [], note: `the product declares no undo rule for it; ${byPlan(policy, path, cleared)}` };
  return { kind: 'inverse_rule', candidates: [{ line: inverse, in_tree: false, reference: null }], note: `the product gives none: its rule makes "${inverse}", which the locked command tree does not read as a whole command; ${byPlan(policy, path, cleared, headAt(tree, inverseLine(policy, headLine) ?? '') !== null)}` };
}

export function verifyCommands(source: LookupSource, lines: readonly string[], options?: { segmentScope?: boolean }): VerifyCommandResult[] {
  if (lines.length === 0) throw new CallFailure('invalid_parameters', 'Command list is empty', 'Provide at least one command to check');
  const index = indexOf(source.tree);
  const policy = readCommandPolicy(source.run.command_policy);
  const claims = readValueDomainClaims(source.run.value_domains ?? []);
  const grammarOptions = policy?.lexer ? { lexer: policy.lexer, ...(options?.segmentScope ? { segmentScope: true } : {}) } : undefined;
  return lines.map((rawLine) => {
    const line = String(rawLine);
    const tokens = commandTokens(line, policy?.lexer);
    if (tokens === null || tokens.length === 0) {
      const lexState = policy?.lexer ? parseCommandState(index.grammar, line, grammarOptions) : null;
      return { line, matched: false, status: 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: lexState?.lexer_refusal ?? 'not a single non-empty command line' };
    }
    const state = parseCommandState(index.grammar, line, grammarOptions);
    if (state.status !== 'parsed' || state.path === null) {
      return { line, matched: false, status: state.status === 'parameters_unchecked' ? 'parameters_unchecked' : 'not_command', path: null, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: unreadReason(index.grammar, line, grammarOptions) ?? 'did not match any command and signature in locked command tree' };
    }
    if (!commandIdentity(index.grammar, line, grammarOptions) && argumentReadings(index.grammar, line, grammarOptions).length > 1) {
      return { line, matched: false, status: 'parameters_unchecked', path: state.path, signature: null, parameters: [], value_domain_violations: [], read_only: null, undo: { kind: 'unknown', candidates: [] }, confirmations: [], references: [], diagnostic: unreadReason(index.grammar, line, grammarOptions)! };
    }
    const node = source.tree.nodes.get(state.path)!;
    const def = definitionsOf(node)[0]!;
    const headWords = (def.data.words as string[]) ?? leadingWords(tokens);
    const identity = commandIdentity(index.grammar, line, grammarOptions);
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
    const undo = resolveUndo(source, policy, state.path, headWords, def, definitionsOf(node).flatMap(signaturesOf).filter((one) => isRecord(one) && one.reference === sigRef), line, isCleared(source, line));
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
      ...(globalOnly(policy, node) ? { global_only: true as const } : {}),
      ...(valid ? {} : { diagnostic: valueViolations.map((v) => `${v.parameter}: ${v.message}`).join('; ') }),
    };
  });
}

export function formatVerifyReport(results: readonly VerifyCommandResult[]): string {
  const out: string[] = [];
  for (const row of results) {
    if (row.matched) {
      const undoText = row.undo.kind === 'none_needed'
        ? (row.read_only === true ? 'none (read-only)' : `none (${row.undo.note ?? 'non-configuration'})`)
        : row.undo.kind === 'unknown' ? `unknown (${row.undo.note ?? 'no rule'})`
        : row.undo.candidates.some((c) => c.in_tree) ? row.undo.candidates.map((c) => c.line).join(' / ') + (row.undo.note === undefined ? '' : ` (${row.undo.note})`) : row.undo.note;
      out.push(`# OK: ${row.line}`, `  path: ${row.path}; undo: ${undoText}; refs: ${row.references.join(', ')}`);
      if (row.global_only) out.push(`  scope: ${GLOBAL_ONLY}`);
      for (const conf of row.confirmations) out.push(`  confirm: ${confirmText(conf)}`);
    } else {
      out.push(`# Invalid (${row.status}): ${row.line}`, `  reason: ${row.diagnostic ?? 'failed command-tree check'}`);
    }
  }
  return `${out.join('\n')}\n`;
}

export type CommandEvidenceStatus = 'found' | 'not_in_manual' | 'partial_search';
export interface SearchedScope { tree_root: string; complete_manual_searched: boolean; sources: string[] }

export interface CommandQaOutput {
  schema: 'command-qa@1';
  mode: 'param' | 'heads' | 'text' | 'node' | 'verify';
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
const VERIFY_CITATION_TAIL = /(?:; refs: (?:(?:tree|src):[0-9a-f]{64}[^;\n]*(?:, )?)+|；引用：(?:(?:tree|src):[0-9a-f]{64}[^；\n]*、?)+)/g;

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

/** disclosure_rule and member_text are for the person who asked; disclosure is the same sentence for the model that runs the lookup. */
export function buildDualTrackAnswer(input: {
  text: string;
  references: Readonly<CommandQaOutput['references']>;
  evidenceStatus: CommandEvidenceStatus;
  searchedScope: SearchedScope;
  /** The sources of searchedScope by their English names; without it they are named as they stand there. */
  searchedSources?: readonly string[];
  /** How many entries of the manual were searched for the words; absent where its text was not searched. */
  entriesSearched?: number;
  versionLabel?: string;
}): { member_text: string; provenance_refs: string[]; disclosure_rule?: string; disclosure?: string } {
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
  const searched = (input.searchedSources ?? input.searchedScope.sources).join(', ') || 'the locked knowledge tree and manual';
  if (input.evidenceStatus === 'not_in_manual') {
    const label = input.versionLabel?.trim(), root = input.searchedScope.tree_root.slice(0, 12), ver = label || `当前锁定版本（${root}）`;
    const n = input.entriesSearched, disclosure_rule = `${ver} 的命令树里没有这条命令，${n === undefined ? `手册里也没有和它对应的条目（已检索：${scopeDesc}）；手册正文没有全文检索。` : `手册正文的 ${n} 条里也没有这几个词（已检索：${scopeDesc}）。`}不能凭经验猜测或编造未在命令树与手册中出现的命令或参数。`;
    return {
      member_text: `${disclosure_rule}\n\n${clean}`.trim(),
      provenance_refs,
      disclosure_rule,
      disclosure: `the command tree of ${label || `the locked version (${root})`} has no command of these words, and ${n === undefined ? `no entry of the manual is linked to them (searched: ${searched}). The text of the manual was not searched.` : `none of the ${n} entries of the manual has them (searched: ${searched}).`} Do not guess or make up a command or a parameter that stands in neither.`,
    };
  }
  if (input.evidenceStatus === 'partial_search') {
    const disclosure_rule = `仅检索了部分资料（已检索：${scopeDesc}），其余范围未在本次锁定下载内，不能断言全手册无此内容。`;
    return {
      member_text: `${disclosure_rule}\n\n${clean}`.trim(),
      provenance_refs,
      disclosure_rule,
      disclosure: `only a part of the material was searched (${searched}). The rest is not in this download, so this does not show that the manual lacks it.`,
    };
  }
  return { member_text: clean, provenance_refs };
}

function buildSearchedScope(source: LookupSource, override?: { complete_manual_searched?: boolean; sources?: readonly string[] }): { scope: SearchedScope; english: string[] } {
  const idx = indexOf(source.tree);
  const hasCommands = source.tree.nodes.has(COMMANDS);
  const hasManual = source.tree.nodes.has('/manual') || idx.manual.length > 0;
  const blockFiles = source.blocks ? [...new Set([...source.blocks.values()].map((b) => `knowledge/${b.alone ? `${b.file.split('/', 1)[0]}/` : b.file}`))] : [];
  const named = (commands: string, manual: string): string[] => [...new Set((override?.sources ?? [...(hasCommands ? [commands] : []), ...(hasManual ? [manual] : []), ...blockFiles]).filter(Boolean))];
  return {
    scope: {
      tree_root: source.tree.root,
      complete_manual_searched: override?.complete_manual_searched ?? (hasCommands && hasManual),
      sources: named('命令树(/commands)', '命令手册(/manual)'),
    },
    english: named('the command tree (/commands)', 'the manual (/manual)'),
  };
}

const LOOKUPS = { param: lookupParamData, heads: lookupHeadsData, text: lookupTextData, node: lookupNodeData } as const;

export function lookupCommandQa(
  source: LookupSource,
  request: { mode: 'param' | 'heads' | 'text' | 'node' | 'verify'; query?: string; commands?: readonly string[]; segmentScope?: boolean; searched_scope?: { complete_manual_searched?: boolean; sources?: readonly string[] } },
): CommandQaOutput {
  const { scope: searched_scope, english: searchedSources } = buildSearchedScope(source, request.searched_scope);
  const versionLabel = typeof source.run.version === 'string' && source.run.version.trim()
    ? `${typeof source.run.product === 'string' && source.run.product.trim() ? `${source.run.product.trim()} ` : ''}${source.run.version.trim()}`
    : undefined;
  if (request.mode === 'verify') {
    const results = verifyCommands(source, request.commands ?? [], request.segmentScope ? { segmentScope: true } : undefined);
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
    const dual = buildDualTrackAnswer({ text: baseText, references: refs, evidenceStatus: evidence_status, searchedScope: searched_scope, searchedSources, ...(versionLabel ? { versionLabel } : {}) });
    const text = dual.disclosure ? `${baseText}# Disclosure: ${dual.disclosure}\n` : baseText;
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
  // Command words never begin with "/" or "tree:": a path or a reference asked for as a command is meant as a node.
  const query = request.query ?? '', mode = request.mode === 'param' && /^\s*(?:\/|tree:)/.test(query) ? 'node' : request.mode;
  const res = LOOKUPS[mode](source, query);
  const evidence_status: CommandEvidenceStatus = res.evidence
    ? 'found'
    : searched_scope.complete_manual_searched
      ? 'not_in_manual'
      : 'partial_search';
  // The answer to a search of the text says itself what was searched.
  const dual = buildDualTrackAnswer({ text: res.text, references: res.references, evidenceStatus: mode === 'text' ? 'found' : evidence_status, searchedScope: searched_scope, searchedSources, entriesSearched: indexOf(source.tree).manual.length, ...(versionLabel ? { versionLabel } : {}) });
  const text = dual.disclosure ? `${res.text}# Disclosure: ${dual.disclosure}\n` : res.text;
  return {
    schema: 'command-qa@1',
    mode,
    run: source.run.run,
    root: source.tree.root,
    query,
    matched: res.matched,
    evidence_status,
    references: res.references,
    provenance_refs: dual.provenance_refs,
    searched_scope,
    ...(dual.disclosure_rule ? { disclosure_rule: dual.disclosure_rule } : {}),
    bounds: { truncated: res.truncated, notes: res.notes },
    member_text: dual.member_text,
    text,
  };
}

export interface LookupRequest { mode: 'param' | 'heads' | 'text' | 'node'; query: string }

// Work only from the locked commands subtree. In particular, a miss here says nothing about presence in a manual.
function lookupSummary(source: LookupSource, { mode, query }: LookupRequest): string {
  const tokens = tokensOf(query, '--' + mode, usage('--' + mode, '<command words>'));
  const words = leadingWords(tokens);
  if (!words.length || (mode === 'heads' && words.length !== tokens.length)) {
    throw new CallFailure('invalid_parameters', `--${mode} needs command words`, usage('--' + mode, '<command words>'));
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
    if (!heads.length) return 'No command head under this prefix; the manual was not read.';
    const shown = heads.slice(0, LOOKUP_BOUNDS.branchHeads);
    const below = childNames(node).map((name) => `${name}(${subtreeHeads(source.tree, childNode(source.tree, node, name)!).length})`);
    lines.push(`${words.join(' ')}: ${heads.length} command heads${shown.length < heads.length ? ', first ' + shown.length + ' listed' : ''}`, ...shown.map(h => syntax(h.def)),
      ...(shown.length < heads.length ? [`${heads.length - shown.length} more are not listed. All next words, with their number of commands: ${list(below)}. Ask again with --heads '${words.join(' ')} <next word>', or with this prefix alone to list up to ${LOOKUP_BOUNDS.heads}.`] : []));
  } else if (mode === 'param' && head) {
    const def = definitionsOf(head.node)[0]!, kept = words.slice(0, head.depth);
    lines.push(syntax(def), '· Ref ' + def.reference);
    if (head.depth !== tokens.length) lines.push(`Only the first ${head.depth} command words matched; the later parameters were not checked.`);
    if (def.data.signatures.length > LOOKUP_BOUNDS.signatures) lines.push(`${def.data.signatures.length} signatures; the parameter ranges of the first ${LOOKUP_BOUNDS.signatures} are listed.`);
    lines.push(...uncheckedLines(def), ...signatureParamLines(def), ...valueDomainLines(source, kept.join(' '), () => {}),
      ...policyLines(source, { node: head.node, def, words: kept }, () => {}, true));
  } else {
    const reached = walk.nodes.at(-1);
    if (!reached) return 'The command tree has no match; the manual was not read.';
    const names = childNames(reached);
    return `The command tree has no match; the manual was not read. Reached ${reached.path}; ${names.length} next words${names.length > LOOKUP_BOUNDS.nextWords ? `, ${LOOKUP_BOUNDS.nextWords} listed` : ''}: ${list(names.slice(0, LOOKUP_BOUNDS.nextWords))}`;
  }
  if (clipped) lines.push(`Syntax lines are cut at ${LOOKUP_BOUNDS.syntaxChars} characters.`);
  return lines.join('\n');
}

/** Reserve space for a visible result or refusal for every argument. Never split a reference or a JSON record. */
export function lookupBatch(source: LookupSource, requests: readonly LookupRequest[], json = false): { text: string; failed: boolean } {
  const count = requests.length, limit = LOOKUP_BOUNDS.windowChars;
  if (!count) throw new CallFailure('invalid_parameters', 'No query was received', 'Pass --param, --heads, --text or --node on the same line');
  if (count === 1) {
    const one = lookupCommandQa(source, requests[0]!);
    return { text: json ? JSON.stringify(one, null, 2) + '\n' : one.text, failed: false };
  }
  const prefix = json ? '[' : `# Locked command tree ${source.tree.root}: ${count} summaries; look up one item alone for the full evidence.\n`;
  const suffix = json ? ']\n' : `\n# End of the summaries: ${count} items.\n`;
  const separator = json ? ',' : '\n';
  const labels = requests.map((r, i) => `[${i + 1}/${count} --${r.mode}]`);
  const note = `This batch holds at most ${limit} characters and the full result of this item does not fit, so it is left out; look it up alone.`;
  const rows = requests.map(({mode}, i) => json
    ? JSON.stringify({ position: i + 1, mode, bounds: { truncated: true, notes: [note] } })
    : labels[i] + ' ' + note);
  let remaining = limit - prefix.length - suffix.length - rows.join(separator).length, failed = false;
  for (const [i, request] of requests.entries()) {
    let row: string;
    try {
      row = json ? JSON.stringify(lookupCommandQa(source, request)) : `${labels[i]} ${request.mode === 'param' || request.mode === 'heads' ? lookupSummary(source, request) : lookupCommandQa(source, request).text.trimEnd()}`;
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
