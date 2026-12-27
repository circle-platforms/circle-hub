import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { placeUnderCommands, sourceLines, type EntryText } from './manual-headings.ts';

export { placeUnderCommands, sourceLines, type EntryText };
export const ENTRY_HEADING = '· Ref ';
export interface BlockPosition { file: string; line: number }
export interface RunKnowledge { root: string; composition: string | null; nodes: number; entries: number; sha256: string; files: string[] }

const isRecord = (v: unknown): v is { [k: string]: unknown } => typeof v === 'object' && v !== null && !Array.isArray(v);
const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');

export function inSourceOrder<T extends EntryText>(entries: readonly T[]): T[] {
  const placed = entries.map((entry) => ({ entry, at: sourceLines(entry) }));
  if (placed.length < 2 || placed.some((row) => row.at === null)) return [...entries];
  const files = new Map<string, number>();
  for (const row of placed) if (!files.has(row.at!.source)) files.set(row.at!.source, files.size);
  return placed.map((row, index) => ({ ...row, index }))
    .sort((a, b) => files.get(a.at!.source)! - files.get(b.at!.source)! || a.at!.from - b.at!.from || a.at!.to - b.at!.to || a.index - b.index)
    .map((row) => row.entry);
}

/**
 * An entry with the line above it that names its reference and its place, the command it is about or why that is not certain, and what it applies to.
 */
export function entryLines(entry: EntryText): string[] {
  const at = sourceLines(entry);
  const source = at === null ? '' : `  src ${at.source.slice(0, 12)} line ${at.from === at.to ? at.from : `${at.from}-${at.to}`}`;
  const cond = typeof entry.applicability === 'string' && entry.applicability ? `  when ${entry.applicability.replace(/\s*[\r\n]+\s*/g, ' ')}` : '';
  const under = typeof entry.under === 'string' && entry.under ? `  under ${entry.under}` : '';
  const unsettled = typeof entry.unsettled === 'string' && entry.unsettled ? `  command not certain: ${entry.unsettled}` : '';
  return [`${ENTRY_HEADING}${entry.reference}${source}${under}${unsettled}${cond}`, entry.statement];
}

/** A passage of an entry that speaks of commands beneath the heading of another, and these commands. */
export interface AlsoDescribed { text: string; commands: string[] }
/** The passages of an entry that speak of commands beside the one it stands with, as the product declares them (`also_describes` of a manual producer). A command whose own heading or node has the entry is left out: there it is read anyway. */
export function alsoDescribes(entry: { data?: unknown; under?: unknown; commands?: unknown }, path: string): AlsoDescribed[] {
  const rows = isRecord(entry.data) ? entry.data.also_describes : undefined, own = new Set<unknown>([standsWith(entry, path), ...(Array.isArray(entry.commands) ? entry.commands : [])]);
  return (Array.isArray(rows) ? rows : []).flatMap((row) => {
    const commands = isRecord(row) && typeof row.text === 'string' && Array.isArray(row.commands) ? row.commands.filter((one): one is string => typeof one === 'string' && !own.has(one)) : [];
    return commands.length ? [{ text: String(row.text), commands }] : [];
  });
}
/** What an entry stands with: the heading that has it (placeUnderCommands), or the command at whose node it is. Null where neither is known. */
export function standsWith(entry: { under?: unknown }, path: string): string | null {
  return path.startsWith('/commands/') ? decodeURIComponent(path.slice('/commands/'.length).replaceAll('/', ' ')) : typeof entry.under === 'string' && entry.under ? entry.under : null;
}

/**
 * A node as the text files and the briefs show it. Its children stand on one line, whose words are the program's; the entries are given as they are.
 * Files written before 2026-12-23 have that line in Chinese: no reader looks at its words, and it is one line in both.
 */
export function nodeLines(path: string, children: readonly string[], entries: readonly EntryText[]): string[] {
  const out = [`# ${path}`];
  if (children.length) out.push(`  children (${children.length}): ${children.join(', ')}`);
  for (const entry of inSourceOrder(entries)) out.push(...entryLines(entry));
  return out;
}

export function blockPositions(file: string, text: string): Map<string, BlockPosition> {
  const found = new Map<string, BlockPosition>(), lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (let at = 0; at < lines.length; at++) if (lines[at]!.startsWith('# /') && !found.has(lines[at]!.slice(2))) found.set(lines[at]!.slice(2), { file, line: at + 1 });
  return found;
}

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2) + '\n');

export function knowledgeFiles(bytes: Uint8Array, run: string): { outputs: Array<{ name: string; bytes: Uint8Array }>; knowledge: RunKnowledge } {
  let lines: unknown[];
  try { lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)); }
  catch { throw new Error('Hub 给的知识根不是逐行的 UTF-8 JSON，什么都没有写入'); }
  const [head, ...nodes] = lines;
  if (!isRecord(head) || head.schema !== 'run-knowledge@1' || head.run !== run || typeof head.root !== 'string' || head.nodes !== nodes.length) throw new Error(`Hub 给的知识根不是 --run 指定的 ${run} 的，或行数与首行不符，什么都没有写入`);
  const texts = new Map<string, string[]>(); let entries = 0;
  placeUnderCommands(nodes.filter(isRecord));
  for (const node of nodes) {
    if (!isRecord(node) || typeof node.path !== 'string' || !node.path.startsWith('/') || !Array.isArray(node.children) || !Array.isArray(node.entries)) throw new Error('Hub 给的知识根里有不合式的节点，什么都没有写入');
    const top = node.path.split('/')[1] ?? '', file = top === '' ? 'root.txt' : `${SAFE_FILE.test(top) ? top : `subtree-${sha256(top).slice(0, 12)}`}.txt`;
    const block = texts.get(file) ?? []; texts.set(file, block);
    const kept: EntryText[] = [];
    for (const entry of node.entries) {
      if (!isRecord(entry) || typeof entry.statement !== 'string' || typeof entry.reference !== 'string') throw new Error('Hub 给的知识根里有不合式的条目，什么都没有写入');
      entries++; kept.push({ reference: entry.reference, statement: entry.statement, applicability: entry.applicability, fragments: entry.fragments, under: entry.under, unsettled: entry.unsettled });
    }
    block.push(...nodeLines(node.path, node.children.filter(isRecord).map((c) => String(c.name)), kept), '');
  }
  const outputs: Array<{ name: string; bytes: Uint8Array }> = [{ name: join('knowledge', 'nodes.jsonl'), bytes }], files: Array<{ file: string; bytes: number }> = [];
  for (const [file, block] of texts) { const text = Buffer.from(block.join('\n') + '\n'); outputs.push({ name: join('knowledge', file), bytes: text }); files.push({ file, bytes: text.length }); }
  const knowledge: RunKnowledge = { root: head.root, composition: typeof head.composition === 'string' ? head.composition : null, nodes: nodes.length, entries, sha256: sha256(bytes), files: files.map((f) => f.file) };
  outputs.push({ name: join('knowledge', 'index.json'), bytes: json({ run, root: knowledge.root, composition: knowledge.composition, nodes: knowledge.nodes, entries, sha256: knowledge.sha256, files }) });
  return { outputs, knowledge };
}
