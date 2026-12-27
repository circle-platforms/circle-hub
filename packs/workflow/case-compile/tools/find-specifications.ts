// Finds the specifications of a mind map where the user named none (functions/specification-search.ts). The first call reads the list of all specifications into a file and goes by the numbers of the requirements; where
// that is not enough it answers with a task for a subagent, whose picks the second call reads. What was found so far is kept at each step. Nothing here stops a compile: a read that fails counts for itself alone, and
// what was not looked at is said.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHubOrigin } from '../functions/client-cli.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { asListed, boundOf, externalOf, finderTask, hasNumber, headNumber, isSearch, listedPaths, LIST_FILE, MAX_PICKED, missingOf, namesOther, newestOf, requirementNumbers, samePaths, SEARCH_DIRECTORY, SEARCH_FILE, searchResult, sharesWord, SPEC_FILE_NAME, sameFunction, titleOf, titleOfNumber, titleShares, wordsOf,
  type FoundBy, type FoundSpecification, type SpecificationSearch } from '../functions/specification-search.ts';
import { clientErrorExitCode, SYSEXITS } from '../functions/sysexits.ts';
import { clip, englishCallError, failCall, isRecord, parseCliOptions } from '../functions/text.ts';
import { replaceFile } from '../functions/whole-file.ts';
import { hubTools, MAX_SPECS, readSubjectBinding, runOf, sourceUnread, startRunWaiting, type CallTool, type StartRun, type WaitOptions } from './open-compile.ts';

const USAGE = 'find-specifications.ts --hub <MCP address> --subject <mind map> [--picked <base64 of a JSON list of paths> | --refused <base64 of what the Hub said it cannot read>]';
const SCOPE_CHARS = 2_000, LIST = 'manual:spec-list:configured';
/** How long one call waits, and how long after the first one a new one is still sent: the flow gives the command 600 s. After so many calls without an answer a system is asked nothing more. */
const READ_MS = 90_000, WITHIN_MS = 400_000, SILENT_MOST = 2;

type Source = { text: string | null; reference: string } | { absent: true } | { why: string };
/** Reads one object of another system through the Hub. `unread`: the Hub did not come to read it this time. */
export async function readObject(call: CallTool, start: StartRun, slot: string, external: string): Promise<{ source: Source; unread: boolean }> {
  const read = await start({ pack: 'source-read', inputs: { [slot]: { external } } }), unread = sourceUnread(read);
  const source = Array.isArray(runOf(read)?.sources) ? (runOf(read)!.sources as unknown[]).filter(isRecord).find((one) => one.slot === slot) : undefined;
  if (read.failed || typeof source?.reference !== 'string') return { source: { why: clip(read.text.replace(/\s+/g, ' '), 300) }, unread };
  const got = await call('get_nodes', { reference: source.reference }), content = isRecord(got.envelope?.content) ? got.envelope.content : null, text = typeof content?.text === 'string' ? content.text : null;
  if (got.failed) return { source: { why: clip(got.text.replace(/\s+/g, ' '), 300) }, unread };
  // An object that is not there is bound as this observation, and the run is no refusal.
  try { const said: unknown = JSON.parse(text ?? ''); if (isRecord(said) && said.code === 'SOURCE_ABSENT') return { source: { absent: true }, unread }; } catch { /* It is a text of its own. */ }
  return { source: { text, reference: source.reference }, unread };
}
/** Reads objects of other systems through the Hub, one after the other. */
class Reader {
  /** A call had no answer, was not sent any more, or had the answer that the source could not be read this time. */
  broken = false;
  /** By system: where that of the requirements hangs, the store of the manuals still answers. */
  readonly #silent = new Map<string, number>();
  readonly #read = new Map<string, Source>();
  readonly #call: CallTool; readonly #start: StartRun; readonly #since: number; readonly #now: () => number;
  constructor(call: CallTool, wait: WaitOptions) { this.#now = wait.now ?? Date.now; this.#since = this.#now(); this.#call = call; this.#start = startRunWaiting(call, wait); }
  async source(slot: string, external: string): Promise<Source> {
    const system = external.split(':')[0]!, silent = this.#silent.get(system) ?? 0, before = this.#read.get(external);
    if (before !== undefined) return before;
    if (silent >= SILENT_MOST || this.#now() - this.#since > WITHIN_MS) { this.broken = true; return { why: 'not asked any more' }; }
    try {
      const { source, unread } = await readObject(this.#call, this.#start, slot, external);
      if (unread) this.broken = true;
      if ('reference' in source) this.#read.set(external, source);
      return source;
    } catch (error) { this.#silent.set(system, silent + 1); this.broken = true; return { why: clip(error instanceof Error ? error.message : String(error), 300) }; }
  }
  /** The titles that the system of requirements has under a number: of the story, of the defect, or of both where nobody said which it is. `unread`: it could not be asked for one of them. */
  async titles(number: string, kind?: 'story' | 'defect'): Promise<{ titles: string[]; unread: boolean }> {
    const titles: string[] = [];
    let unread = false;
    for (const slot of kind === undefined ? ['story', 'defect'] as const : [kind]) {
      const got = await this.source(slot, `plm:${slot === 'story' ? 'story' : 'bug'}:${number}`);
      if ('absent' in got) continue;
      if ('why' in got) { unread = true; continue; }
      try { const value: unknown = JSON.parse(got.text ?? ''); if (isRecord(value) && typeof value.title === 'string' && value.title.trim()) titles.push(value.title.replace(/\s+/g, ' ').trim()); } catch { /* It has no title to go by. */ }
    }
    return { titles, unread };
  }
}

/** The user's words, without the headings that the main session puts over them. */
const userWords = async (): Promise<string> => (await readFile('scope.md', 'utf8').catch(() => '')).split('\n').filter((line) => !/^#{1,6}\s/.test(line)).join('\n').trim();
const inFolder = (name: string): string => join(SEARCH_DIRECTORY, name);
const listLines = async (): Promise<string[]> => (await readFile(inFolder(LIST_FILE), 'utf8').catch(() => '')).split('\n').filter(Boolean);
const more = (list: readonly string[] | undefined, ...names: readonly string[]): string[] => [...new Set([...list ?? [], ...names])];

/** Keeps the search with the files that the compile is bound to as it stands, and the file that the opener reads them from. */
async function keep(search: SpecificationSearch, reader?: Reader): Promise<SpecificationSearch> {
  const { over: _over, ...rest } = search, { found, over } = boundOf(search, MAX_SPECS), kept: SpecificationSearch = { ...rest, found, ...(over.length ? { over } : {}), ...(reader?.broken ? { broken: true as const } : {}) };
  await mkdir(SEARCH_DIRECTORY, { recursive: true });
  await rm(inFolder(SPEC_FILE_NAME), { force: true });
  if (found.length) await replaceFile(inFolder(SPEC_FILE_NAME), JSON.stringify(found.map(({ path }) => ({ file: externalOf(path) })), null, 2) + '\n');
  await replaceFile(inFolder(SEARCH_FILE), JSON.stringify(kept, null, 2) + '\n');
  return kept;
}
/** Reads one file that was found `by` this, for the numbers in `open`, and adds it to the candidates, or says why not. A file with the bytes of another one is that one. */
async function take(search: SpecificationSearch, reader: Reader, path: string, by: FoundBy, open: readonly string[]): Promise<void> {
  const name = titleOf(path), known = search.candidates.find((one) => one.path === path);
  if (known || search.unreadable?.includes(name)) return;
  const got = await reader.source('manual_file', externalOf(path));
  if (!('reference' in got) || got.text === null && by !== 'name') { search.unreadable = more(search.unreadable, name); return; }
  if (search.candidates.some((one) => one.reference === got.reference)) return;
  const text = got.text ?? '', [others, all] = [true, false].map((other) => search.numbers.filter((one) => namesOther(name, one.number, one.kind) === other).map(({ number }) => number)) as [string[], string[]];
  const own = all.filter((number) => hasNumber(name, number) || headNumber(text, number)), below = all.filter((number) => !own.includes(number) && hasNumber(text, number)), further = below.filter((number) => open.includes(number));
  // It is that of the defect with this number, and the mind map speaks of the story, or the other way round.
  if (others.length && !own.length && !further.length) { search.other = more(search.other, name); return; }
  const mentions = (numbers: readonly string[]): { mentions?: string[] } => { const others = below.filter((number) => !numbers.includes(number)); return others.length ? { mentions: others } : {}; };
  const rows: Record<FoundBy, FoundSpecification | null> = {
    name: { path, name, by, numbers: own, ...mentions([]) }, title: own.length || further.length ? { path, name, by, numbers: [...own, ...further], ...mentions(further) } : null, pick: { path, name, by, numbers: [] },
    head: own.length ? { path, name, by: 'head', numbers: own, ...mentions([]) } : further.length ? { path, name, by: 'text', numbers: further, ...mentions(further) } : null, text: null };
  const row = rows[by];
  if (row === null) search.without = more(search.without, name); else search.candidates.push({ ...row, reference: got.reference });
}

/** Goes by the numbers. What it leaves open needs somebody who reads titles. The list is written, and the search is not: the one before it may stand. */
async function begin(call: CallTool, reader: Reader, subject: string, words: string, digest: string): Promise<SpecificationSearch> {
  let titles: string[] = [];
  try { titles = (await readSubjectBinding(call, subject, [{ id: 'source-read' }])).titles.map((title) => title.replace(/\s+/g, ' ').trim()).filter((title, at, all) => all.indexOf(title) === at); } catch { reader.broken = true; }
  const got = await reader.source('spec_list', LIST), list = 'text' in got ? listedPaths(got.text ?? '') : null, unread = 'why' in got ? got.why : list === null ? 'the list of specifications has another form' : list.complete ? undefined : 'the Hub could not read all folders of specifications';
  const search: SpecificationSearch = { schema: 'specification-search@1', subject, words: digest, done: false, titles, numbers: [], listed: list?.paths.length ?? 0, ...(unread === undefined ? {} : { unread }), found: [], candidates: [] };
  if (!search.listed) return search;
  await mkdir(SEARCH_DIRECTORY, { recursive: true });
  await replaceFile(inFolder(LIST_FILE), list!.paths.map(({ path, title }) => (title === undefined ? path : `${path}\t${title}`)).join('\n') + '\n');
  const lines = await listLines(), paths = list!.paths.map(({ path }) => path), common = wordsOf(titles, lines), looked = new Map<string, Awaited<ReturnType<Reader['titles']>>>(), files = new Map<string, ReturnType<typeof newestOf>>();
  for (const { number, from, kind, amount } of requirementNumbers(titles, words, [subject.split(':').at(-1)!])) {
    const having = list!.paths.filter(({ path, title }) => hasNumber(titleOf(path), number) || hasNumber(title ?? '', number)).map(({ path }) => path), others = having.filter((path) => namesOther(titleOf(path), number, kind));
    let mine = having.filter((path) => !others.includes(path)), unread = false;
    // One that nothing calls that of a requirement can be a port, a build or a limit. It counts where the requirement system has a title under it, or the list a name with it, that has a word of the title of the mind map.
    if (from !== 'marked') {
      const has = await reader.titles(number, kind);
      looked.set(number, has); unread = has.unread;
      if (!has.titles.some((title) => titleShares(common, title) || sameFunction(titles, title))) {
        mine = mine.filter((path) => sharesWord(common, lines[paths.indexOf(path)]!) || sameFunction(titles, titleOf(path)));
        // One with a unit behind it is an amount then, and nobody has to hear of it.
        if (!mine.length && (!unread || amount)) { if (!amount) search.unknown = more(search.unknown, number); continue; }
      }
    }
    if (others.length) search.other = more(search.other, ...others.map(titleOf));
    files.set(number, newestOf(mine));
    search.numbers.push({ number, ...(kind === undefined ? {} : { kind }), ...(unread && !mine.length ? { unsure: true as const } : {}) });
  }
  for (const row of search.numbers) {
    let by: FoundBy = 'name', found = files.get(row.number)!;
    if (!found.newest.length) {
      if (search.candidates.some((one) => one.numbers.includes(row.number))) continue;
      const has = looked.get(row.number) ?? await reader.titles(row.number, row.kind);
      Object.assign(row, titleOfNumber(has.titles, common));
      if (has.unread && !has.titles.length) row.unread = true;
      by = 'title'; found = newestOf(row.title === undefined ? [] : samePaths(row.title, paths));
    }
    for (const path of found.newest) await take(search, reader, path, by, [row.number]);
    if (found.older.length) search.older = more(search.older, ...found.older.map(titleOf));
  }
  return search;
}
/** Whether every number has its file, so that nobody has to look at titles. */
const complete = (search: SpecificationSearch): boolean => search.numbers.length > 0 && !missingOf({ numbers: search.numbers, found: search.candidates }).length;
/** What the subagent picked: with numbers still open those files that have one of them, without any number the first that share a word with the title of the mind map. */
async function settle(search: SpecificationSearch, reader: Reader, given: unknown): Promise<SpecificationSearch> {
  const lines = await listLines(), lineOf = new Map(lines.map((line) => [line.split('\t')[0]!, line]));
  const paths = new Set(lineOf.keys()), picked = [...new Set((Array.isArray(given) ? given : []).filter((one): one is string => typeof one === 'string').flatMap((one) => asListed(one, paths) ?? []))].slice(0, MAX_PICKED);
  const open = missingOf({ numbers: search.numbers, found: search.candidates }), { newest, older } = newestOf(picked), unasked: string[] = [];
  if (older.length) search.older = more(search.older, ...older.map(titleOf));
  // A number that nothing confirmed is that of the requirement after all where a picked file has it as its own.
  if (!search.numbers.length && search.unknown?.length) {
    const own: SpecificationSearch = { ...search, numbers: search.unknown.map((number) => ({ number })) };
    for (const path of newest) await take(own, reader, path, 'head', []);
    const confirmed = own.numbers.filter(({ number }) => own.candidates.some((one) => one.numbers.includes(number)));
    if (confirmed.length) {
      const { unknown, ...rest } = own, left = unknown!.filter((number) => !confirmed.some((one) => one.number === number));
      return keep({ ...rest, numbers: confirmed, ...(left.length ? { unknown: left } : {}), done: true }, reader);
    }
  }
  if (search.numbers.length) for (const path of newest) await take(search, reader, path, 'head', open);
  else {
    const words = wordsOf(search.titles, lines), held = newest.filter((path) => sharesWord(words, lineOf.get(path)!) || sameFunction(search.titles, titleOf(path))), apart = newest.filter((path) => !held.includes(path));
    if (apart.length) search.apart = apart.map(titleOf);
    for (const path of held) if (search.candidates.length < MAX_SPECS) await take(search, reader, path, 'pick', []); else unasked.push(titleOf(path));
  }
  return keep({ ...search, done: true, ...(unasked.length ? { unasked } : {}) }, reader);
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, connect: (origin: string, bearer: string) => CallTool = (origin, bearer) => hubTools(origin, bearer, READ_MS), wait: WaitOptions = {}): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, subject: true, picked: false, refused: false }, USAGE) as Record<string, string>;
    const words = await userWords(), digest = createHash('sha256').update(words).digest('hex'), found: unknown = JSON.parse(await readFile(inFolder(SEARCH_FILE), 'utf8').catch(() => 'null'));
    // A search goes by the mind map and by the words of the user as they stand now.
    const kept = isSearch(found) && found.subject === args.subject && found.words === digest ? found : null, given = (flag: 'picked' | 'refused'): string => Buffer.from(args[flag]!, 'base64').toString('utf8');
    const call = connect(parseHubOrigin(args.hub), await requireBearerToken(readToken)), reader = new Reader(call, { ...wait, say: () => undefined });
    let search: SpecificationSearch;
    if (args.refused !== undefined) {
      if (kept === null) failCall('invalid_parameters', '--refused goes with a search that has found something', 'Run the command without --refused first');
      const said = given('refused'), named = kept!.found.filter(({ path }) => said.includes(path)), gone = named.length ? named : kept!.found;
      search = await keep({ ...kept!, candidates: kept!.candidates.filter((one) => !gone.some(({ path }) => path === one.path)), unreadable: more(kept!.unreadable, ...gone.map(({ name }) => name)) });
    } else if (args.picked !== undefined) {
      if (kept === null || kept.done) failCall('invalid_parameters', '--picked goes with a search that waits for it', 'Run the command without --picked first');
      search = await settle(kept!, reader, JSON.parse(given('picked')));
    // One in which something was not read is begun again, as long as the compile has no runs.
    } else if (kept !== null && kept.unread === undefined && !kept.broken) search = kept;
    else {
      const anew = await begin(call, reader, args.subject, words, digest), missing = missingOf({ numbers: anew.numbers, found: anew.candidates });
      // The Hub can be silent this time, or the subagent. What was found before stands for what is not found now, and is looked for again the next time.
      if (kept !== null && !anew.listed && kept.listed) search = await keep({ ...kept, broken: true });
      else {
        const before = (kept?.candidates ?? []).filter((one) => !anew.candidates.some(({ path }) => path === one.path) && (one.by === 'pick' ? !anew.numbers.length : one.numbers.some((number) => missing.includes(number))));
        anew.candidates.push(...before);
        const unreadable = anew.unreadable?.filter((name) => !before.some((one) => one.name === name));
        if (unreadable?.length) anew.unreadable = unreadable; else delete anew.unreadable;
        search = await keep({ ...anew, done: anew.listed ? complete(anew) : anew.unread === undefined }, reader);
      }
    }
    process.stdout.write(JSON.stringify({ ...searchResult(search), ...(search.found.length ? { spec: inFolder(SPEC_FILE_NAME) } : {}), ...(search.done || !search.listed ? {} : { task: finderTask({ ...search, found: search.candidates }, clip(words, SCOPE_CHARS), await listLines(), MAX_SPECS) }) }) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(englishCallError(error) + '\n');
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
