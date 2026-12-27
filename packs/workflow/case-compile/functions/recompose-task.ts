import { lstat, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { manualFolder } from './manual-folder.ts';
import { readSourceManifest } from './source-materials.ts';
import { documentLines } from './specification.ts';
import { pathOfExternal } from './specification-search.ts';
import { isRecord, wrapProseLine } from './text.ts';

/** A file of the recomposition run, with its path from the working directory: null where the download does not hold it. `document` is its name where the run was given it. */
interface RunFile { path: string | null; document?: string; bytes?: number; missing?: string }
export interface RecomposeSource extends RunFile { slot: string | null; reference: string; media_type?: string | null }
export interface RecomposeTask {
  role: string; caseRef: string; caseTitle?: string; itemPath: string; outPath: string; workDir?: string; recordPage?: string;
  /** The documents bound to the run; null where the download does not say which they are. */
  sources?: readonly RecomposeSource[] | null;
  /** The folder with the sections of the manual, or its one file (manual-folder.ts). */
  manual?: string | null; declaredScope?: unknown; note?: string; maxTurns?: number;
  lookup: string | null; check: string | null; scope: string;
}

/** The documents of a downloaded recomposition run. The folder of its manual gives the references whole: a record takes no short one. */
export async function documentsOf(run: { canonical: string; relative: string }): Promise<Pick<RecomposeTask, 'sources' | 'manual'>> {
  const found = async (name: string): Promise<number | undefined> => { const stat = await lstat(join(run.canonical, name)).catch(() => null); return stat?.isFile() ? stat.size : undefined; };
  const listed = await found('sources.json') === undefined ? null : await readSourceManifest(run.canonical), manual = await manualFolder(run.canonical);
  const frozen: unknown = await readFile(join(run.canonical, 'run.json'), 'utf8').then(JSON.parse).catch(() => null), bound = isRecord(frozen) && Array.isArray(frozen.sources) ? frozen.sources.filter(isRecord) : [];
  const sources = listed && await Promise.all(listed.map(async ({ slot, reference, file, media_type, withheld }): Promise<RecomposeSource> => {
    const bytes = file === null ? undefined : await found(file), external = bound.find((source) => source.reference === reference)?.external;
    return { slot, reference, media_type, path: file === null ? null : join(run.relative, file), ...(typeof external === 'string' ? { document: pathOfExternal(external).split('/').at(-1)! } : {}), ...(bytes === undefined ? {} : { bytes }), ...(withheld ? { missing: withheld } : {}) };
  }));
  return { sources, manual: manual && join(run.relative, relative(run.canonical, manual)) };
}

/**
 * The task file of a recomposer: the files and the commands of one case. Its role says what the work is and tools/record-file.md of the recompose skill, the page that is published with the check, what a record holds: neither
 * stands here again. Which document is the specification is said by the program: in a run without one, recomposers took the title of the mind map for it.
 */
export function renderRecomposeTask(task: RecomposeTask, sizeWords: (bytes: number) => string): string {
  const file = ({ path, document, bytes, missing }: RunFile): string => {
    const about = [...(document === undefined ? [] : [document]), ...(path === null ? missing ? [missing] : [] : bytes === undefined ? [] : [sizeWords(bytes)])];
    return `${path ?? 'not in the download'}${about.length ? ` (${about.join(', ')})` : ''}`;
  };
  const evidence = task.sources?.filter((source) => source.slot === 'evidence') ?? [], map = task.sources?.find((source) => source.slot === 'subject');
  return [
    `Recompose one test case, as \`${task.role}\`.`,
    '',
    ...(task.workDir ? [`- Working directory: ${task.workDir}. The relative paths below start there.`] : []),
    `- Test case: ${task.caseRef}${task.caseTitle && task.caseTitle !== task.caseRef ? ` ${task.caseTitle}` : ''}`,
    `- Item file: ${task.itemPath}`,
    `- Record to write: ${task.outPath}`,
    ...(task.recordPage ? [`- Page on the record: ${task.recordPage}`] : []),
    ...(map ? [`- Whole mind map: ${file({ ...map, document: undefined })}`] : []),
    ...(task.declaredScope !== undefined ? [`- Execution scope declared by the author: ${JSON.stringify(task.declaredScope)}. The record does not repeat it`] : []),
    ...(task.note ? wrapProseLine('- Note on this assignment: ', task.note) : []),
    ...(task.maxTurns === undefined ? [] : [`- Model turn cap: ${task.maxTurns} turns; when reached, end with the file written so far.`]),
    '',
    ...((lines) => (lines.length ? [...lines, ''] : lines))(documentLines(task.sources === null ? ['- Specification: not known, because sources.json is missing from the download of the run'] : evidence.map((source) => `- Specification: ${file(source)}, reference ${source.reference}`), task.manual ?? null, { bound: evidence.length > 0, text: evidence.some(({ path, media_type }) => path !== null && (media_type == null || media_type.startsWith('text/'))) })),
    '## Commands',
    ...(task.lookup ? [
      'Look up a command: its forms, the values it takes, the manual text that stands under it and its undo command.', `\`${task.lookup}\``,
      'In place of `--param`, `--heads \'<first words>\'` lists the commands that begin so, `--text \'<words>\'` finds passages of the manual by their words, and `--check \'<whole line>\'` says whether a line fits the command tree. Several on one line give a summary of each, without the text of the manual; `--check` stands alone.',
    ] : []),
    ...(task.check ? ['The check of the record:', `\`${task.check}\``] : []),
    '',
    '## What the user asked of this compile, word for word',
    'A decision of the user about this case holds over the author\'s words. The writer of the plan gets it without the record.',
    '<source>',
    task.scope,
    '</source>',
    '',
  ].join('\n');
}
