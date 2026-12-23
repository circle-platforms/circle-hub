import { placeUnderCommands } from './knowledge-text.ts';
import { commandTokens } from './grammar.ts';

type Row = { [key: string]: any };
export interface LockedTree { root: string; complete: boolean; nodes: ReadonlyMap<string, Row>; blocks?: () => ReadonlyMap<string, { file: string; line: number }> }
export type SelectedCatalog = { entries: Row[] } | { missing: string };
export interface SelectCatalogOptions { allowMissingSignatures?: boolean }

// These are read by the model that wrote the commands: this selection runs only where it checks its own file. The Hub selects with a function of its
// own, which refuses at the same bounds in the Chinese words that people read there.
export const SELECTION_LIMIT = 'these commands are more than one selection from the command tree takes: at most 128 complete commands of at most 8192 bytes each; use fewer or shorter commands, then check again';
export const UNREADABLE_PATH = 'a path of the locked command tree that these commands need cannot be read; an administrator repairs the reading of the tree, then submit again without a change; the whole tree is no substitute';
const TOO_MANY_WORDS = 'one command has more than 128 tokens; shorten it, then check again';
const TOO_MANY_NODES = 'the paths of these commands pass more than 4096 nodes of the command tree; use fewer commands, then check again';
const TOO_MANY_ENTRIES = 'the paths of these commands hold more than 512 entries of the command tree; use fewer commands, then check again';
const TOO_MANY_BYTES = 'the entries selected from the command tree take more than 1 MiB; use fewer commands, then check again';
const isRecord = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const validSigs = (v: unknown): v is Row[] => Array.isArray(v) && !v.some((s) => !isRecord(s) || !Array.isArray(s.params) || Object.keys(s).some((k) => !['id', 'params', 'reference', 'access'].includes(k)));
const compareSectionPath = (a: readonly string[], b: readonly string[]): number => {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i]! < b[i]!) return -1;
    if (a[i]! > b[i]!) return 1;
  }
  return a.length - b.length;
};
export function extractSectionPaths(datas: readonly unknown[]): string[][] {
  const unique = new Map<string, string[]>();
  for (const data of datas) {
    if (!isRecord(data)) continue;
    const raw = data.section_path;
    if (!Array.isArray(raw) || raw.length === 0) continue;
    if (!raw.every((s): s is string => typeof s === 'string' && s.length >= 1)) continue;
    const norm = raw.map((s) => s.normalize('NFC'));
    if (!norm.every((s) => s.length >= 1)) continue;
    const key = JSON.stringify(norm);
    if (!unique.has(key)) unique.set(key, norm);
  }
  return [...unique.values()].sort(compareSectionPath);
}
function mergeSectionPaths(...lists: Array<readonly (readonly string[])[] | undefined>): string[][] {
  const unique = new Map<string, string[]>();
  for (const list of lists) {
    if (!list) continue;
    for (const sp of list) {
      const norm = sp.map((s) => s.normalize('NFC'));
      const key = JSON.stringify(norm);
      if (!unique.has(key)) unique.set(key, norm);
    }
  }
  return [...unique.values()].sort(compareSectionPath);
}

export function lockedTree(rows: readonly unknown[], run: { run: unknown; root: string }): LockedTree | string {
  const [head, ...nodes] = rows;
  if (!isRecord(head) || head.schema !== 'run-knowledge@1' || head.run !== run.run || head.root !== run.root || head.nodes !== nodes.length) return 'Command tree download does not match the frozen run, root, or node count';
  const byPath = new Map<string, Row>();
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.path !== 'string' || !Array.isArray(node.children) || !Array.isArray(node.entries)) return 'Command tree download contains a malformed node';
    byPath.set(node.path, node);
  }
  placeUnderCommands([...byPath.values()]);
  return { root: run.root, complete: false, nodes: byPath };
}

function catalogEntry(row: Row, allowMissingSignatures: boolean): { words: string[]; signatures: Row[]; reference: string } | null {
  if (row.kind !== 'definition' || !isRecord(row.data) || row.data.form === 'signature') return null;
  const { words, signatures } = row.data;
  if (typeof row.reference !== 'string' || !Array.isArray(words) || words.length === 0 || words.some((w) => typeof w !== 'string' || w.length === 0)) return null;
  if (allowMissingSignatures) { const norm = signatures ?? []; return validSigs(norm) ? { words, signatures: norm, reference: row.reference } : null; }
  return Array.isArray(signatures) ? { words, signatures, reference: row.reference } : null;
}

export function selectedCatalog(tree: LockedTree, selection: unknown, options: SelectCatalogOptions = {}): SelectedCatalog {
  if (!isRecord(selection) || typeof selection.base !== 'string' || !Array.isArray(selection.lines) || selection.lines.length > 128
    || selection.lines.some((line) => typeof line !== 'string' || Buffer.byteLength(line) > 8192)) return { missing: SELECTION_LIMIT };
  const start = tree.nodes.get(selection.base), visited = new Set<string>(), passed = new Set<string>();
  for (const line of new Set(selection.lines as string[])) {
    const tokens = commandTokens(line) ?? commandTokens(line, { quote_chars: ['"', "'"], backslash_escape: false });
    if (!tokens) continue;
    if (tokens.length > 128) return { missing: TOO_MANY_WORDS };
    let current = start;
    for (const token of tokens) {
      if (!current || token.quoted) break;
      const edge = (current.children as Row[] | undefined)?.find((child) => child.name === token.value);
      if (!edge) break;
      const id = typeof edge.digest === 'string' ? edge.digest : String(edge.path);
      if (!visited.has(id)) { if (visited.size >= 4096) return { missing: TOO_MANY_NODES }; visited.add(id); }
      const next = tree.nodes.get(edge.path);
      if (next === undefined) return { missing: UNREADABLE_PATH };
      current = next;
      if (Array.isArray(next.entries) && next.entries.length > 0) passed.add(next.path);
    }
  }
  const selected = new Map<string, NonNullable<ReturnType<typeof catalogEntry>> & { section_paths?: string[][] }>(); let bytes = 0;
  for (const path of passed) {
    const allEntries = tree.nodes.get(path)!.entries as Row[];
    const kept = allEntries.filter((row) => row.kind === 'definition');
    if (selected.size + kept.length > 512) return { missing: TOO_MANY_ENTRIES };
    const sectionPaths = extractSectionPaths(allEntries.map((row) => row.data));
    for (const row of kept) {
      const entry = catalogEntry(row, Boolean(options.allowMissingSignatures));
      if (entry === null) continue;
      const full = sectionPaths.length > 0 ? { ...entry, section_paths: sectionPaths } : entry;
      bytes += Buffer.byteLength(JSON.stringify(full));
      if (bytes > 1024 * 1024) return { missing: TOO_MANY_BYTES };
      selected.set(`${path}@${row.entry}`, full);
    }
  }
  const merged = new Map<string, Row>();
  for (const entry of selected.values()) {
    const words = entry.words.map((w) => w.normalize('NFC')), key = words.join('\0'), same = merged.get(key);
    if (same) {
      same.signatures.push(...entry.signatures);
      const sectionPaths = mergeSectionPaths(same.section_paths, entry.section_paths);
      if (sectionPaths.length > 0) same.section_paths = sectionPaths;
    } else {
      const { section_paths: rawSectionPaths, ...rest } = entry;
      const sectionPaths = mergeSectionPaths(rawSectionPaths);
      merged.set(key, { ...rest, words, signatures: [...entry.signatures], ...(sectionPaths.length > 0 ? { section_paths: sectionPaths } : {}) });
    }
  }
  const head = (e: Row) => (e.words as string[]).join(' ');
  return { entries: [...merged.values()].sort((a, b) => (head(a) < head(b) ? -1 : head(a) > head(b) ? 1 : 0)) };
}
