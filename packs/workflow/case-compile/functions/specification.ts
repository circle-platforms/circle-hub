// The specifications of a compile, for the task of a writer and of a failure analysis. Their files are read in the folder of the recomposition run. Both were once given the digest of one and
// no file, and guessed at the columns and the parameters it explains: what a column shows, whether filters stand in one pair of quotes.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { commandPath, type BriefKnowledge } from './authoring-brief.ts';
import { boundSpecifications, LINE_END, linesIn, specificationText } from './bound-specifications.ts';
import { SCOPES } from './compile-schedule.ts';
import { isManualFile } from './manual-folder.ts';
import { readSourceManifest } from './source-materials.ts';
import { pathOfExternal } from './specification-search.ts';
import { sizeWords } from './subagent-roles.ts';
import { isRecord } from './text.ts';

/** A specification bound to a recomposition run: what the run calls it, its file from the work folder on, and what stands in it, where that is text. `quotable`: a plan can quote it, for the plan run is bound to it as well, which one of an earlier version than 3.49.0 is not. */
export interface Specification { reference: string; document: string | null; path: string; bytes: number; text: string | null; quotable?: boolean }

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

/**
 * The specifications of the recomposition that the plan run in the directory `planRun` takes its cases from. `root` is the work folder. The joint recomposition run of a run of all cases is never downloaded: there they are read in the plan
 * run, which is bound to the same ones.
 */
export async function specificationsOf(root: string, planRun: string): Promise<Specification[]> {
  const sources = rows(await json(join(planRun, 'sources.json'))), recomposition = sources.find((row) => row.slot === 'recomposition_run')?.reference;
  const directory = (typeof recomposition === 'string' ? await recompositionDirectory(root, planRun, recomposition) : null) ?? planRun;
  const run = await json(join(directory, 'run.json')), bound = isRecord(run) ? rows(run.sources) : [], own = boundSpecifications({ sources: sources.filter((row) => typeof row.file === 'string') }), found: Specification[] = [];
  for (const { slot, reference, file, media_type } of await readSourceManifest(directory).catch(() => [])) {
    if (slot !== 'evidence' || file === null) continue;
    const at = join(directory, file), external = bound.find((source) => source.reference === reference)?.external, bytes = await readFile(at), quoted = own.find((one) => one.reference === reference);
    found.push({ reference, document: typeof external === 'string' ? pathOfExternal(external).split('/').at(-1)! : null, path: relative(root, at), bytes: bytes.length, text: media_type === null || media_type.startsWith('text/') ? bytes.toString('utf8') : null,
      ...(quoted !== undefined && specificationText(bytes, quoted.media_type) !== null ? { quotable: true } : {}) });
  }
  return found;
}

/** Lines of a specification, counted from 1 (LINE_END in bound-specifications.ts). */
export interface Passage { from: number; to: number }
interface Named { path: string; line: number; leads: boolean; paragraph: Passage }

const HEADING = /^#{1,6}\s/, ROW = /^\s*\|/, WORD = /[A-Za-z0-9][A-Za-z0-9_.:/-]*/g;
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

/**
 * Where the documents of a compile are and how they are read, the same for whoever recomposes a case, writes its plan or analyses its run. Each looks for himself what he needs in them: the headings of one specification had
 * more room in a task than what it says of the commands of the case. `specifications` has a line for each, or says why there is none; `manual` is the folder with the sections of the manual, or its one file (manual-folder.ts). `text`: one of
 * them at least is a text, which these tools read by its lines. `parts`: what the parts of the manual hold (manualParts).
 */
export function documentLines(specifications: readonly string[], manual: string | null, { bound = specifications.length > 0, text = bound, parts = [] }: { bound?: boolean; text?: boolean; parts?: readonly string[] } = {}): string[] {
  if (!specifications.length && manual === null) return [];
  return ['## The specification and the manual', ...(specifications.length ? specifications : [NO_SPECIFICATION]),
    ...(text ? ['In a specification, grep "# " with output_mode content lists the headings with their line numbers, and read_file reads from any line on.'] : []),
    ...(manual === null ? [] : [`- Manual of this build: ${isManualFile(manual) ? `the file ${manual}. A section starts with its place, "# /manual/..."; grep finds words in it, and read_file reads from any line on` : `the folder ${manual}. The text of a section is <section>.txt, and its subsections are in the folder <section>. ls lists them; grep finds words in all of it`}. The line above a passage has its reference, tree:...${parts.length > 1 ? ` Its parts: ${parts.join('; ')}.` : ''}`]),
    ...(bound && manual !== null ? ['Where the two do not agree, the specification takes precedence over the manual.'] : [])];
}
/** The command lines of an example in the manual: what stands behind the prompt of a device. */
export const examples = (text: string): string[] => text.split('\n').flatMap((line) => /^\s*\S{1,40}(?:\([\w-]+\))?[#>]\s*(\S.*)$/.exec(line)?.[1] ?? []);
/** The parts of a manual, such as the books it is made of, by what tells them apart for whoever looks for a command: one describes each command under its heading, and another tells how a function is set up, with examples. */
export function manualParts(knowledge: BriefKnowledge): string[] {
  const parts = new Map<string, { sections: number; headings: Set<unknown>; lines: number }>();
  for (const [path, node] of knowledge.nodes) {
    const name = path.startsWith('/manual/') ? decodeURIComponent(path.split('/')[2]!) : null;
    if (name === null || !node.entries.length) continue;
    const part = parts.get(name) ?? { sections: 0, headings: new Set(), lines: 0 };
    parts.set(name, part); part.sections++;
    for (const entry of node.entries) { if (entry.under) part.headings.add(entry.under); part.lines += examples(entry.statement).filter((line) => commandPath(knowledge, line) !== null).length; }
  }
  const count = (n: number, one: string): string => `${n === 0 ? 'no' : n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
  return [...parts].map(([name, { sections, headings, lines }]) => `${name} has ${count(sections, 'section')}, with ${count(headings.size, 'heading')} of commands and ${count(lines, 'example command line')}`);
}
export const NO_SPECIFICATION = '- Specification: none is bound to this compile.';
/** The line of a specification in it. `cited`: what stands behind the file on how it is cited. */
export const specificationLine = ({ path, document, bytes, reference }: Pick<Specification, 'path' | 'document' | 'bytes' | 'reference'>, cited = `, reference ${reference}`): string => `- Specification: ${path} (${[...(document === null ? [] : [document]), sizeWords(bytes)].join(', ')})${cited}`;

const PLACES = 4, OF_THE_CASE = '## What the specifications say of the commands of this case';
/** The lines where the specifications describe these commands, which are given by their place in the locked tree. */
export function specificationPlaces(specifications: readonly Specification[], commands: readonly string[], knowledge: BriefKnowledge): string[] {
  const places = new Map<string, string[]>(), wanted = new Set(commands);
  for (const { path: file, text } of specifications) for (const [command, passages] of text === null ? [] : commandPassages(text, knowledge)) {
    if (!wanted.has(command)) continue;
    const said = passages.slice(0, PLACES).map(({ from, to }) => (from === to ? `line ${from}` : `lines ${from}-${to}`)).join(', ');
    places.set(command, [...(places.get(command) ?? []), `${file} ${said}${passages.length > PLACES ? ` and ${passages.length - PLACES} more` : ''}`]);
  }
  return places.size ? ['Where they describe the commands of this case:', ...[...places].map(([command, at]) => `- ${decodeURIComponent(command.split('/').slice(2).join(' '))}: ${at.join('; ')}`)] : [];
}
/** These lines under their heading; none where there are none. */
export const underHeading = (lines: readonly string[]): string[] => (lines.length ? [OF_THE_CASE, ...lines] : []);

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
/** The same for an analysis, with the places of the commands of the case and the words on the commands in question (`asked`), which every analyst read. */
export function specificationSection(task: { specifications: readonly Specification[]; commands: readonly string[]; asked: readonly string[]; knowledge: BriefKnowledge }): string[] {
  const asked = [...new Set(task.asked)].slice(0, ASKED);
  return underHeading([...specificationPlaces(task.specifications, task.commands.filter((one) => !asked.includes(one)), task.knowledge), ...commandWords(task.specifications, asked, task.knowledge, ASKED, ASKED_CHARS)]);
}

/** The commands that a specification describes where a passage of it begins; null where it describes none there. */
export function commandsDescribedAt(text: string, passage: string, knowledge: BriefKnowledge): string[] | null {
  const at = text.indexOf(passage), line = at < 0 ? 0 : linesIn(text).findLastIndex(([from]) => from <= at) + 1, found = [...commandPassages(text, knowledge)].flatMap(([command, passages]) => (passages.some(({ from, to }) => from <= line && line <= to) ? [command] : []));
  return found.length ? found : null;
}
