// The specifications of a compile, for the task of a writer and of a failure analysis. They are bound to the recomposition run, not to the plan run, so both were given the digest of one and
// no file, and guessed at the columns and the parameters it explains: what a column shows, whether filters stand in one pair of quotes.
import { lstat, readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { commandPath, type BriefKnowledge } from './authoring-brief.ts';
import { SCOPES } from './compile-schedule.ts';
import { readSourceManifest } from './source-materials.ts';
import { placeIn } from './specification-quote.ts';
import { sizeWords } from './subagent-roles.ts';
import { isRecord } from './text.ts';

/** A specification bound to a recomposition run: what the run calls it, its file from the work folder on, and what stands in it, where that is text. */
export interface Specification { reference: string; document: string | null; path: string; bytes: number; text: string | null }

const json = async (path: string): Promise<unknown> => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const rows = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** The directory of the recomposition run with this reference, of those that the states of the compile name and the one beside the plan run. */
async function recompositionDirectory(root: string, planRun: string, reference: string): Promise<string | null> {
  const directories = [join(dirname(planRun), 'recompose-run')];
  for (const file of ['pipeline.json', ...(await readdir(join(root, SCOPES)).catch(() => [] as string[])).map((name) => join(SCOPES, name, 'pipeline.json'))]) {
    const state = await json(join(root, file));
    if (isRecord(state)) for (const dir of [state.recompose_dir, ...rows(state.recompose_history).map((row) => row.dir)]) if (typeof dir === 'string' && !dir.split('/').includes('..')) directories.push(join(root, dir));
  }
  for (const directory of new Set(directories)) { const held = await json(join(directory, 'references.json')); if (isRecord(held) && held.run_reference === reference) return directory; }
  return null;
}

/** The specifications of the recomposition that the plan run in the directory `planRun` takes its cases from. `root` is the work folder. */
export async function specificationsOf(root: string, planRun: string): Promise<Specification[]> {
  const recomposition = rows(await json(join(planRun, 'sources.json'))).find((row) => row.slot === 'recomposition_run')?.reference;
  const directory = typeof recomposition === 'string' ? await recompositionDirectory(root, planRun, recomposition) : null;
  if (directory === null) return [];
  const run = await json(join(directory, 'run.json')), bound = isRecord(run) ? rows(run.sources) : [], found: Specification[] = [];
  for (const { slot, reference, file, media_type } of await readSourceManifest(directory).catch(() => [])) {
    if (slot !== 'evidence' || file === null) continue;
    const at = join(directory, file), external = bound.find((source) => source.reference === reference)?.external;
    found.push({ reference, document: typeof external === 'string' ? external.split('/').at(-1)! : null, path: relative(root, at), bytes: (await lstat(at)).size, text: media_type === null || media_type.startsWith('text/') ? await readFile(at, 'utf8') : null });
  }
  return found;
}

/** Lines of a specification, counted from 1 as the client's file reader counts them. */
export interface Passage { from: number; to: number }
interface Named { path: string; line: number; leads: boolean; paragraph: Passage }

const LINE_END = /\r\n|\n|\r/, HEADING = /^#{1,6}\s/, ROW = /^\s*\|/, WORD = /[A-Za-z0-9][A-Za-z0-9_.:/-]*/g;
/** A line without what its markup adds to the words. */
const plain = (line: string): string => line.replace(/\\(?=[^\w\s])/g, '').replace(/[*`]/g, '');
/** Whether nothing but a list mark stands before a word in its line, or in its cell of a table. */
const leading = (before: string): boolean => /^\s*(?:\d+[.)]\s+)?[^\p{L}\p{N}]*$/u.test(before.split('|').at(-1)!);

/** Every place that names a command of the locked tree. A command of one word is taken only where it begins its line: "write" is a word of any text. */
function commandsNamed(lines: readonly string[], knowledge: BriefKnowledge): Named[] {
  const first = new Set((knowledge.nodes.get('/commands')?.children ?? []).map((child) => child.name)), paragraphs: Passage[] = [];
  // A row of a table is a paragraph of its own: its words do not go on in the next one.
  lines.forEach((line, at) => {
    const last = paragraphs.at(-1);
    if (last?.to === at && line.trim() && !line.includes('|') && !lines[at - 1]!.includes('|')) last.to++;
    else if (line.trim()) paragraphs.push({ from: at + 1, to: at + 1 });
  });
  return paragraphs.flatMap((paragraph) => {
    const words = lines.slice(paragraph.from - 1, paragraph.to).map(plain).flatMap((line, at) => [...line.matchAll(WORD)].map((hit) => ({ word: hit[0].replace(/[.:/-]+$/, ''), line: paragraph.from + at, leads: leading(line.slice(0, hit.index)) })));
    let behind = 0;
    return words.flatMap(({ word, line, leads }, at): Named[] => {
      const path = at >= behind && first.has(word) ? commandPath(knowledge, words.slice(at, at + 12).map((one) => one.word).join(' ')) : null, length = path === null ? 0 : path.split('/').length - 2;
      behind = Math.max(behind, at + length);
      return path !== null && (length > 1 || leads) ? [{ path, line, leads, paragraph }] : [];
    });
  });
}

/**
 * Where a specification describes the commands of the locked tree, by their place in it. A command that begins a line is described from there to the next one that does, or to the next
 * heading; commands that follow one another without a text between them share the text after them, but a row of a table has its own. One that begins no line has the paragraphs that name it.
 */
export function commandPassages(text: string, knowledge: BriefKnowledge): Map<string, Passage[]> {
  const lines = text.split(LINE_END), named = commandsNamed(lines, knowledge), begun = named.filter((one) => one.leads), described = new Set(begun.map((one) => one.path));
  const commands = new Set(begun.map((one) => one.line)), starts = new Set([...commands, ...lines.flatMap((line, at) => (HEADING.test(line) ? [at + 1] : []))]), passages = new Map<string, Passage[]>();
  const end = (from: number): number => {
    let to = from;
    while (to < lines.length && !starts.has(to + 1)) to++;
    const next = to + 1;
    while (to > from && !lines[to - 1]!.trim()) to--;
    return to === from && commands.has(next) && !ROW.test(lines[from - 1]!) ? end(next) : to;
  };
  for (const { path, line, leads, paragraph } of named) {
    if (described.has(path) && !leads) continue;
    const kept = passages.get(path) ?? [], passage = leads ? { from: line, to: end(line) } : paragraph;
    if (!kept.some((one) => one.from === passage.from)) passages.set(path, [...kept, passage]);
  }
  return passages;
}

/** The headings of a text in Markdown, each behind the line it starts at. */
function headingsOf(text: string): Array<{ level: number; said: string }> {
  let code = false;
  return text.split(LINE_END).flatMap((line, at) => {
    if (/^\s*(?:```|~~~)/.test(line)) code = !code;
    const title = code || !HEADING.test(line) ? '' : plain(line).replace(/^#+|#+\s*$/g, '').trim();
    return title ? [{ level: line.search(/[^#]/), said: `${at + 1} ${title}` }] : [];
  });
}
/**
 * For each text a line with its headings, for a reader who looks for something that no command names: as many levels from the top as `room` characters hold for all the texts together. Null
 * where a text has fewer than two of them, or where no room is left for those of its first level.
 */
export function headingLines(texts: ReadonlyArray<string | null>, room: number): Array<string | null> {
  const found = texts.map((text) => (text === null ? [] : headingsOf(text)));
  const downTo = (level: number): Array<string | null> => found.map((all) => {
    const shown = all.filter((one) => one.level <= level);
    return shown.length < 2 ? null : `Its headings${shown.length === all.length ? '' : ` of level 1${level > 1 ? ` to ${level}` : ''}`}, by line: ${shown.map((one) => one.said).join('; ')}`;
  });
  for (let level = 6; level > 1; level--) { const lines = downTo(level); if (lines.reduce((sum, line) => sum + (line?.length ?? 0), 0) <= room) return lines; }
  let left = room;
  return downTo(1).map((line) => { left -= line?.length ?? 0; return left < 0 ? null : line; });
}

const PLACES = 4, HEADINGS_CHARS = 1_100;
/** The specifications with their files and headings, and the lines where they describe these commands, which are given by their place in the locked tree. */
export function specificationLines(specifications: readonly Specification[], commands: readonly string[], knowledge: BriefKnowledge, headingsChars = HEADINGS_CHARS): string[] {
  if (!specifications.length) return [];
  const places = new Map<string, string[]>(), wanted = new Set(commands);
  for (const { path: file, text } of specifications) for (const [command, passages] of text === null ? [] : commandPassages(text, knowledge)) {
    if (!wanted.has(command)) continue;
    const said = passages.slice(0, PLACES).map(({ from, to }) => (from === to ? `line ${from}` : `lines ${from}-${to}`)).join(', ');
    places.set(command, [...(places.get(command) ?? []), `${file} ${said}${passages.length > PLACES ? ` and ${passages.length - PLACES} more` : ''}`]);
  }
  const headings = headingLines(specifications.map((one) => one.text), headingsChars);
  return ['## Specifications bound to this compile', ...specifications.flatMap(({ path, bytes, document, reference }, at) => [`- ${path} (${[...(document === null ? [] : [`the file of ${document}`]), sizeWords(bytes)].join(', ')}), cited as ${reference}`, ...(headings[at] === null ? [] : [`  ${headings[at]}`])]),
    ...(places.size ? ['Where they describe the commands of this case:', ...[...places].map(([command, at]) => `- ${decodeURIComponent(command.split('/').slice(2).join(' '))}: ${at.join('; ')}`)] : [])];
}

/** What the specifications say of these commands, each in the first passage that describes it, as far as `room` characters go, for the first `count` of them. */
export function commandWords(specifications: readonly Specification[], commands: readonly string[], knowledge: BriefKnowledge, count: number, room: number): string[] {
  const quotes = specifications.flatMap(({ path, text }) => {
    const passages = text === null ? null : commandPassages(text, knowledge), lines = text?.split(LINE_END) ?? [];
    return [...new Set(commands)].flatMap((command) => (passages?.get(command) ?? []).slice(0, 1).map((passage) => ({ command, path, ...passage, rows: lines.slice(passage.from - 1, passage.to) })));
  });
  return quotes.slice(0, count).flatMap(({ command, path, from, to, rows }) => {
    let size = 0;
    const said = rows.map((line) => line.replace(/\s+/g, ' ').trimEnd()).filter((line) => /[\p{L}\p{N}]/u.test(line)), kept = said.filter((line) => (size += line.length) <= room);
    return [`On \`${decodeURIComponent(command.split('/').slice(2).join(' '))}\`, ${path} lines ${from}-${to}${kept.length < said.length ? ', the first of them' : ''}:`, ...kept.map((line) => `  ${line}`)];
  });
}

const ASKED = 2, ASKED_CHARS = 900;
/** The same for an analysis, which looks for what no command of the case names too: one level of headings more, and the words on the commands in question (`asked`), which every analyst read. */
export async function specificationSection(task: { root: string; planRun: string; commands: readonly string[]; asked: readonly string[]; knowledge: BriefKnowledge }): Promise<string[]> {
  const specifications = await specificationsOf(task.root, task.planRun), asked = [...new Set(task.asked)].slice(0, ASKED);
  return [...specificationLines(specifications, task.commands.filter((one) => !asked.includes(one)), task.knowledge, 2 * HEADINGS_CHARS), ...commandWords(specifications, asked, task.knowledge, ASKED, ASKED_CHARS)];
}

/** The commands that a specification describes where a passage of it begins; null where it describes none there. */
export function commandsDescribedAt(text: string, passage: string, knowledge: BriefKnowledge): string[] | null {
  const line = placeIn(text, passage)?.line ?? 0, found = [...commandPassages(text, knowledge)].flatMap(([command, passages]) => (passages.some(({ from, to }) => from <= line && line <= to) ? [command] : []));
  return found.length ? found : null;
}
