import { realpathSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { branchLinesOf } from '../functions/branch-notes.ts';
import { parseSubmittedJson, readSubmittedFileBytes } from '../functions/hub-retry.ts';
import { readFrozenEvidence, readKnowledgeNodes, runLocalChecks, type CheckedOutcome, type KnowledgeNodes } from '../functions/local-checks.ts';
import { recordNotes } from '../functions/record-notes.ts';
import { placeInFile } from '../functions/record-place.ts';
import { CallFailure, englishCallError, englishFact, isRecord, parseCliOptions } from '../functions/text.ts';
import type { CallErrorCategory } from '../functions/generated/vocabulary.ts';
import { assertValidRecomposeShape, boundEvidenceSources, itemSubmission, placeOf, submissionFor } from './submit-records.ts';
import type { Verdict } from '../../../../../contracts/generated/vocabulary.ts';

const OPTIONS: Record<string, boolean> = { file: true, run: false, new: false };
const USAGE = 'node <skill dir>/tools/check-record.ts --file <record JSON or dir> [--run <run dir>] [--new yes]';
const HELP_TEXT = [
  `Usage: ${USAGE}`,
  '',
  'Offline check before submit-records.ts: validates UTF-8 JSON and compact record shape (rejects full recompose-record@2 shape, missing item/method, or duplicate item).',
  'With --run <run dir> (downloaded dir containing run.json and knowledge/nodes.jsonl): checks full item coverage and runs Hub pack checks (record, full_set) against the frozen run and locked command tree.',
  'Without --run: checks shape only (hub_checks.ran is false); passing shape check does not confirm Hub acceptance.',
  'With --new yes: the records are new ones, and branch_conditions that a record leaves out is checked as an empty list. Without it a record may lack the list, as one does that was accepted before there was any.',
].join('\n');

export interface RecordProblem {
  code?: string;
  file?: string;
  item?: string;
  check?: string;
  verdict?: Extract<Verdict, 'fail' | 'inconc'>;
  /** The place in the file that was checked. pointer is the one in the full record built from it. */
  at?: string;
  pointer?: string;
  message: string;
  data?: Record<string, unknown>;
}

export interface CheckedRecordEntry {
  file: string;
  ok: boolean;
  item: string | null;
  method_kind: string | null;
  problems: RecordProblem[];
}

export interface HubChecks {
  ran: boolean;
  run?: string;
  why?: string;
  structure: string[];
  checks: string[];
  not_run: Array<{ check: string; why: string }>;
  assumed: string[];
}

export interface CheckRecordReport {
  ok: boolean;
  mode: 'file' | 'directory';
  target: string;
  checked: number;
  passed: number;
  failed: number;
  items: CheckedRecordEntry[];
  problems: RecordProblem[];
  /** What the checks take and what has no effect all the same, or cannot go into a plan (functions/record-notes.ts). */
  notes?: Array<{ file: string; at: string; message: string }>;
  hub_checks: HubChecks;
}

type RunRow = { [key: string]: any };
interface FrozenRun { run: RunRow; nodes: KnowledgeNodes; boundEvidence: Awaited<ReturnType<typeof readFrozenEvidence>> }

const ASSUMED = ['Catalog completeness: not in run download, assumed complete locally; if the locked root is incomplete, Hub reports the gap separately'];

const RUN_DIRECTORY_FORM = "--run '<run dir>' (directory containing run.json, not run.json itself)";

async function loadFrozenRun(runDir: string): Promise<FrozenRun> {
  const dirStat = await lstat(runDir).catch((error) => { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw error; });
  if (!dirStat) {
    throw new CallFailure("not_found", `--run directory not found: ${runDir}`, "Download the run directory with download-run.ts, then pass it to --run", { legal_form: RUN_DIRECTORY_FORM });
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new CallFailure("invalid_parameters", `--run path ${runDir} is not a regular directory`, "Pass a regular directory containing run.json (no symlink) to --run", { legal_form: RUN_DIRECTORY_FORM });
  }
  const runJsonPath = join(runDir, 'run.json');
  let parsed: unknown;
  try { parsed = parseSubmittedJson('run', 'run.json', await readSubmittedFileBytes(runJsonPath, 'run'), '重新下载运行目录'); }
  catch (error) {
    if (!(error instanceof CallFailure)) throw error;
    // The run is frozen: a run.json that cannot be read is downloaded again, not corrected.
    throw new CallFailure(error.category, englishFact(error), 'Re-download the run directory with download-run.ts, then pass it to --run', { path: runJsonPath, legal_form: RUN_DIRECTORY_FORM });
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.items)) {
    throw new CallFailure("invalid_parameters", 'run.json in --run directory is missing items array', "Re-download full run.json with download-run.ts and re-check");
  }
  return { run: parsed as RunRow, nodes: await readKnowledgeNodes(runDir, parsed), boundEvidence: await readFrozenEvidence(runDir, boundEvidenceSources(parsed)) };
}

function writeProblemStderr(
  category: CallErrorCategory,
  summary: string,
  problems: readonly RecordProblem[],
  nextStep: string,
): void {
  const detail = problems
    .slice(0, 5)
    .map((p) => (p.file ? `${p.file}: ${p.message}` : p.message))
    .join('; ');
  const suffix = problems.length > 5 ? ` (+${problems.length - 5} more in stdout)` : '';
  process.stderr.write(englishCallError(new CallFailure(category, `${summary} (${detail}${suffix})`, nextStep)) + '\n');
}

/** What a check says to people beside its statement, and what the message says already. The recomposer gets the statement in English, which says the same. */
const NOT_REPEATED = new Set(['english', 'missing_fact', 'next_action', 'owner', 'due', 'expected_types', 'found', 'expected_shape']);
function problemOf({ entry, row, submitted }: Partial<CheckedFile>, { check, item, outcome }: CheckedOutcome): RecordProblem {
  const data = isRecord(outcome.data) ? outcome.data : {}, facts = Object.entries(data).filter(([key]) => !NOT_REPEATED.has(key));
  const at = row && submitted ? placeInFile(outcome.pointer, row, submitted.slots.record[0].data) : null;
  const said = at !== null && typeof data.found === 'string' ? `${data.found}; expected ${String(data.expected_shape)}` : typeof data.english === 'string' ? data.english : outcome.missing ?? outcome.statement;
  return {
    code: outcome.code ?? outcome.reason,
    ...(entry !== undefined ? { file: entry.file } : {}),
    ...(item !== null ? { item } : {}),
    check,
    verdict: outcome.verdict,
    ...(at !== null ? { at } : {}),
    ...(typeof outcome.pointer === 'string' ? { pointer: outcome.pointer } : {}),
    message: at === null || said.includes(at) ? said : `${at}: ${said}`,
    ...(facts.length ? { data: Object.fromEntries(facts) } : {}),
  };
}
/** What cannot be read, or what the builder of the record refused: the fact and what is taken. read: the file was, so that the path of the error is a place in it. */
function refusedFile(file: string, error: unknown, read: boolean): RecordProblem {
  if (!(error instanceof CallFailure)) return { file, message: englishFact(error) };
  const { fact, next_action } = error.for_model ?? error;
  return { file, ...(error.path === undefined ? {} : { ...(read ? { at: placeOf(error.path) } : {}), pointer: error.path }), message: `${fact.replace(/[.。]+$/u, '')}. ${next_action}` };
}

interface CheckedFile {
  entry: CheckedRecordEntry;
  row?: RunRow;
  submitted?: { item: string; slots: RunRow };
  notes?: ReturnType<typeof recordNotes>;
}

async function checkFile(name: string, path: string, label: string, frozen: FrozenRun | null, seen: Map<string, string> | null, fresh: boolean): Promise<CheckedFile> {
  const problems: RecordProblem[] = [];
  let itemId: string | null = null;
  let methodKind: string | null = null;
  let submitted: CheckedFile['submitted'], notes: CheckedFile['notes'], read = false;
  let row: RunRow | undefined;
  try {
    const bytes = await readSubmittedFileBytes(path, 'file');
    const parsed = parseSubmittedJson('file', name, bytes, '再做用例重组');
    read = true;
    const validated = assertValidRecomposeShape(parsed, label, true);
    itemId = validated.item as string;
    methodKind = validated.method.kind as string;
    const earlier = seen?.get(itemId);
    if (earlier !== undefined) {
      problems.push({ code: 'duplicate_item', file: name, message: `${earlier} and ${name} share item ${itemId}; keep one file per item` });
    } else {
      seen?.set(itemId, name);
      if (frozen !== null) {
        const items = frozen.run.items as RunRow[], matched = items.find((it) => it.id === itemId);
        if (!matched) {
          const meant = items.find((it) => it.label === itemId || it.fields?.case_id === itemId);
          problems.push({ file: name, at: 'item', pointer: '/item', message: `item is ${JSON.stringify(itemId)}, which is no item of this run. Allowed: the \`id\` of the item file${meant ? `, for this test case ${JSON.stringify(meant.id)}` : items.length ? `, such as ${JSON.stringify(items[0]!.id)}` : ''}` });
        } else {
          row = fresh && branchLinesOf(matched.fields).length ? { branch_conditions: [], ...validated } : validated;
          const built = itemSubmission(matched, row, 'check-record', frozen.run);
          submitted = { item: itemId, slots: built.slots };
          notes = recordNotes(validated, matched);
        }
      }
    }
  } catch (error) {
    problems.push(refusedFile(name, error, read));
  }
  return { entry: { file: name, ok: problems.length === 0, item: itemId, method_kind: methodKind, problems }, ...(problems.length === 0 && submitted !== undefined ? { row, submitted } : {}), ...(notes?.length ? { notes } : {}) };
}

/** fresh: the records are new. One that was accepted before there was branch_conditions looks like a new one that leaves it out, and is handed in again to a new run like that. Only whoever has them checked knows which it is. */
export async function checkRecordTarget(options: { file: string; run?: string; fresh?: boolean }): Promise<CheckRecordReport> {
  const targetStat = await lstat(options.file).catch((error) => { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw error; });
  if (!targetStat) {
    throw new CallFailure("not_found", `--file path not found: ${options.file}`, "Write the recomposed record JSON or directory first, then pass it to --file");
  }
  if (targetStat.isSymbolicLink()) {
    throw new CallFailure("invalid_parameters", `--file path ${options.file} is a symlink`, "Pass a regular file or directory (no symlink) to --file");
  }
  const frozen = options.run !== undefined ? await loadFrozenRun(options.run) : null;
  const directory = targetStat.isDirectory();
  if (!directory && !targetStat.isFile()) {
    throw new CallFailure("invalid_parameters", `--file path ${options.file} is not a regular .json file or directory`, "Pass a regular .json file or directory of recomposed records to --file");
  }

  let names: string[];
  if (directory) {
    names = (await readdir(options.file)).filter((name) => name.endsWith('.json')).sort();
    if (names.length === 0) {
      throw new CallFailure("not_found", `No .json files in --file directory ${options.file}`, "Write one .json recomposed record per test case in --file directory, then re-check");
    }
  } else {
    names = [basename(options.file)];
  }
  const seen = directory ? new Map<string, string>() : null;
  const files: CheckedFile[] = [];
  for (const name of names) files.push(await checkFile(name, directory ? join(options.file, name) : options.file, directory ? `--file/${name}` : `record ${name}`, frozen, seen, options.fresh === true));

  const dirProblems: RecordProblem[] = [];
  let hub: CheckRecordReport['hub_checks'] = { ran: false, why: 'Without --run: checked compact shape only; Hub checks did not run and acceptance is unconfirmed. Re-run with --run <run dir>', structure: [], checks: [], not_run: [], assumed: [] };
  if (frozen !== null) {
    let complete: true | string;
    if (!directory) complete = 'Single-file mode checks one item only; use directory mode for batch closure check';
    else if (files.some((file) => !file.entry.ok)) complete = 'Earlier file checks failed; skipped batch closure check';
    else {
      complete = true;
      try {
        submissionFor(frozen.run, files.map((file) => file.row!), 'check-record');
      } catch (error) {
        dirProblems.push({ message: englishFact(error) });
        complete = 'Missing recomposed records for some test cases; skipped batch closure check';
      }
    }
    const result = await runLocalChecks({ run: frozen.run, nodes: frozen.nodes, boundEvidence: frozen.boundEvidence, items: files.flatMap((file) => (file.submitted ? [file.submitted] : [])), complete });
    for (const checked of result.outcomes) {
      if (checked.outcome.verdict === 'pass') continue;
      const owner = checked.item === null ? undefined : files.find((file) => file.entry.item === checked.item && file.submitted !== undefined);
      if (owner !== undefined) {
        owner.entry.problems.push(problemOf(owner, checked));
        owner.entry.ok = false;
      } else {
        dirProblems.push(problemOf({}, checked));
      }
    }
    hub = { ran: true, run: String(frozen.run.run), structure: result.structure, checks: result.checks, not_run: result.not_run, assumed: ASSUMED };
  }

  const items = files.map((file) => file.entry), notes = files.flatMap((file) => (file.notes ?? []).map((row) => ({ file: file.entry.file, ...row })));
  const failedItems = items.filter((entry) => !entry.ok);
  const allProblems: RecordProblem[] = [...dirProblems, ...failedItems.flatMap((entry) => entry.problems)];
  return {
    ok: allProblems.length === 0,
    mode: directory ? 'directory' : 'file',
    target: options.file,
    checked: items.length,
    passed: items.length - failedItems.length,
    failed: failedItems.length,
    items,
    problems: allProblems,
    ...(notes.length ? { notes } : {}),
    hub_checks: hub,
  };
}

export async function main(argv: string[]): Promise<number> {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      process.stdout.write(HELP_TEXT + '\n');
      return 0;
    }
    const args = parseCliOptions(argv, OPTIONS, USAGE);
    if (args.new !== undefined && args.new !== 'yes') throw new CallFailure('invalid_parameters', `--new is ${JSON.stringify(args.new.slice(0, 40))}`, 'Allowed: --new yes, or no --new');
    const report = await checkRecordTarget({
      file: args.file!,
      ...(args.run !== undefined ? { run: args.run } : {}),
      fresh: args.new === 'yes',
    });
    process.stdout.write(JSON.stringify(report) + '\n');
    if (!report.ok) {
      const onlyDuplicate =
        report.problems.length > 0 && report.problems.every((p) => p.code === 'duplicate_item');
      writeProblemStderr(
        onlyDuplicate ? 'occupied' : 'invalid_parameters',
        onlyDuplicate
          ? `Multiple files in ${args.file} share the same item`
          : `Recomposed record check failed for ${report.mode} ${args.file}`,
        report.problems,
        onlyDuplicate
          ? 'Keep one file per test case, then re-check'
          : 'Fix each reported location and value, then re-check',
      );
      return 1;
    }
    return 0;
  } catch (error) {
    process.stderr.write(englishCallError(error) + '\n');
    return 1;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
