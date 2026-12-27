import { clientOnlyActions } from '../functions/partition-route.ts';
import { hostTimeProblems, leftRunning } from '../functions/host-time.ts';
import { historyReferences } from '../functions/host-history.ts';
import { turnedNetworks } from '../functions/turned-networks.ts';
import { readAgainNote, repeatedInTree } from '../functions/repeat-read.ts';
import {frozenRunProblem,planBoundary,refusedShape,type HubCheckCoverage} from '../functions/plan-boundary.ts';
import { absentOnly } from '../functions/absent-only.ts';
import { callStrings, lengthAdvice, planAdvice } from '../functions/plan-advice.ts';
import { escapedTexts, ownTextAdvice, unusedReadings } from '../functions/idle-checks.ts';
import { deviceCommandLines } from '../functions/plan-commands.ts';
import {lockedTree,type LockedTree} from '../functions/generated/skills/command-tools/command-check/catalog-selection.ts';
import {parseRuntimeContract} from '../functions/runtime-contract.ts';
import {hostShellOf,parseProfile} from '../functions/profile.ts';
import {parseManifest,type ManifestBed} from '../functions/manifest.ts';
import { CallFailure, englishCallError, englishFact } from '../functions/text.ts';
import { planStateOf } from '../functions/plan-state.ts';
import { blockPositions, type BlockPosition } from '../functions/generated/skills/command-tools/command-check/knowledge-text.ts';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { hostFileTexts } from '../functions/generated/skills/command-tools/plan-lowering/host-file.ts';
import { namesScript } from '../functions/generated/skills/command-tools/plan-lowering/host-script.ts';
import { writtenPlaces, type UndoLeftOut, type WrittenPlace } from '../functions/generated/skills/command-tools/plan-lowering/index.ts';
import { fileURLToPath } from 'node:url';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { writeOwnedRegularFile } from '../functions/source-cache.ts';
import { keptWhileUnchanged } from '../functions/kept-knowledge.ts';
/** With the texts of the specifications that the run is bound to: a plan can quote them. */
export { loadRunObjects };
import { expandValue, expansionsInEnglish } from '../functions/length-literals.ts';
import { isItemHandling, ITEM_HANDLING, type ItemHandling } from '../functions/generated/vocabulary.ts';
import { assertionTarget, timesInCommand } from '../functions/block-runtime.ts';
import { blockPointer } from '../functions/blocks.ts';
import { listedEnglish, listed, PLAN_DATA } from '../functions/refusal-form.ts';
import { readSlots, type PlanSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { expandForRun, formProblems, isPlanIr, loadRunLoweringInputs as loadRunObjects, lowerPlanIrRecord } from '../functions/plan-ir.ts';
import { gather, unnamedBeside, wholeBytes, type Gathered } from '../functions/plan-files.ts';
import { isRecord, parseCliOptions, readObjectByRef } from '../functions/text.ts';
import { parsedPlanFile } from './submit-plans.ts';
import { resolveCwdRoots, resolveExistingFileInsideCwd, resolveRun } from './workspace-path.ts';
import { LATE_FILE, readLateFile, recompositionRecordOf, type RunLate } from '../functions/late.ts';
import { authorStepCoverage, fidelityScope, fidelityState, fidelityJudgmentProblems, isFidelityBrief, problemsForModel, uncoveredAuthorStepText, unknownAuthorStepRefs, type FidelityBrief, type FidelityState } from '../functions/fidelity.ts';
import { extractPriorDeviceRejections, repeatedDeviceRejections, repeatedRejectionNote, type CallTarget, type PriorDeviceRejection } from '../functions/rework-history.ts';
import { checkReturnsFormat } from '../functions/returns-format.ts';
import { SCOPES } from '../functions/compile-schedule.ts';
import { canonicalPath, commandPath, policyOf, type BriefKnowledge, type BriefNode } from '../functions/authoring-brief.ts';
import { returnsDigest } from '../functions/device-runs.ts';
import { absencesSeen, askedOf, outputTrial, pastRunsIn, toldOfThem, withinRoom, type PastRun, type Places } from '../functions/output-trial.ts';
import { resolvePlanWithRunDir } from '../functions/plan-ir.ts';
import { refusedSoFar, sentAt, type RefusedFact } from '../functions/refused-each-time.ts';
import { missingText, namesTaken, PYTHON_TREE, type ReadScript } from '../functions/script-names.ts';
import { pythonHosts, type PythonHosts } from './host-packages.ts';
import type {Verdict} from '../../../../contracts/generated/vocabulary.ts';

const OPTIONS: Record<string, boolean> = { file: true, brief: false, run: false };
const USAGE = "node '<skill dir>/tools/check-plan.ts' --file '<plan or verdict JSON>' [--brief '<brief JSON>'] [--run '<run dir>']";
const CHECK_CACHE_FILE = 'check-plan-cache.json';
const CHECK_CACHE_SCHEMA = 'case-check-plan-cache@1';
const CHECK_CACHE_MAX = 64;
/**
 * The digest of the code that gave a kept answer. A check runs functions, tables and policies of the whole pack and the declarations beside
 * pack.json, so an answer kept under the digest of one file outlived a change of any other. It is taken of the files themselves, since pack.json
 * names their digests as they were when it was last written.
 */
export function codeDigest(pack: URL): string {
  const files = [...readdirSync(pack), ...['functions', 'policies', 'tables', 'tools']
    .flatMap((directory) => readdirSync(new URL(`${directory}/`, pack), { recursive: true }).map((name) => `${directory}/${String(name)}`))]
    .filter((name) => (name.includes('/') ? /\.(?:ts|json)$/ : /\.json$/).test(name) && !name.endsWith('.test.ts')).sort();
  return sha256(JSON.stringify(files.map((name) => [name, sha256(readFileSync(new URL(name, pack)))])));
}
// Null keeps no answer and reads none.
const CODE_DIGEST = (() => {
  try { return codeDigest(new URL('../', import.meta.url)); } catch { return null; }
})();

export interface CheckProblem {
  code?: string;
  verdict?: Extract<Verdict, 'fail' | 'inconc'>;
  requested?:import('../functions/call-boundaries.ts').CallBoundaryGap['requested'];
  allowed_calls?:import('../functions/call-boundaries.ts').CallBoundaryGap['allowed_calls'];
  allowed_seats?:string[];
  requested_output?:string;
  allowed_output_ids?:string[];
  expected_output?:string;
  step_pointer?:string;
  pointer: string;
  message: string;
}

export interface PlanCheckResult {
  hub_checks?:HubCheckCoverage[];
  cleanup_checked?:boolean;
  structure_ok?:boolean;
  authority_checked?:boolean;
  disclosure?:string;
  ok: boolean;
  file: string;
  item: string | null;
  handling: string | null;
  kind: 'flat' | 'blocks' | 'skipped' | null;
  ir_lowered?: boolean;
  /** The address that each key of address_bindings got. */
  addresses?: Record<string, string>;
  expansions: string[];
  counts: {
    blocks: number;
    steps: number;
    expects: number;
    cleanup_steps: number;
    replacements: number;
  } | null;
  advice?: string[];
  /** What this plan looks for and the devices never printed in the earlier runs of the compile (functions/output-trial.ts). */
  past_outputs?: string[];
  /** Which commands of this plan the devices have refused in other cases of the compile, in how many they were refused and in how many carried out, with what the devices answered (functions/refused-each-time.ts). */
  refused_before?: string[];
  /** The places in the locked tree of those that were refused each time, as far as they are told: by them the pipeline tells a case of each once. A writer is not given them (main). */
  refused_places?: string[];
  /** How often a text that the plan expects to be absent has stood in the answers other cases got: for the auditor of the plan, who reads it in the task. A writer is not given it (main). */
  absent_seen?: string[];
  /** Which addresses the plan puts on the other side of a network of the author (functions/turned-networks.ts): for the auditor as well. A writer reads it in advice. */
  turned_networks?: string[];
  /** Which blocks of this plan the executor reads again until their texts are there (functions/repeat-read.ts): for the auditor, whose brief has the plan alone. A writer is not given it (main). */
  read_again?: string[];
  problems: CheckProblem[];
}
/** The plans as they are sent, each with what says a place of it in the terms of its file. */
const plansRead = new WeakMap<PlanCheckResult, { slots: PlanSlots; named(pointer: string): string }>();

function parseOptions(argv: string[]): { file: string; brief?: string;run?:string } {
  const values = parseCliOptions(argv, OPTIONS, USAGE);
  return {file:values.file!,...(values.brief!==undefined?{brief:values.brief}:{}),...(values.run!==undefined?{run:values.run}:{})};
}

export function readyPlansBeside(file: string): Array<{ path: string; text: string }> {
  const planDir = dirname(resolve(file)), caseDir = dirname(planDir), casesDir = dirname(caseDir);
  if (basename(planDir) !== 'plan' || basename(casesDir) !== 'cases') return [];
  const found: Array<{ path: string; text: string }> = [];
  try {
    for (const other of readdirSync(casesDir).sort()) {
      if (other === basename(caseDir)) continue;
      let names: string[]; try { names = readdirSync(join(casesDir, other, 'ready')).filter((name) => name.endsWith('.json')).sort(); } catch { continue; }
      for (const name of names) { try { found.push({ path: ['cases', other, 'ready', name].join('/'), text: readFileSync(join(casesDir, other, 'ready', name), 'utf8') }); } catch { } }
    }
  } catch { return []; }
  return found;
}

/** Recover the calls of a rejection written before 50f2408a6a from its own case's kept plan and device returns.
 * An unreadable round keeps the original command-only comparison. */
export async function recoverPriorRejectionCalls(recorded: readonly PriorDeviceRejection[], prior: readonly Record<string, unknown>[],
  caseIds: ReadonlySet<string>, planIndex: string, root = process.cwd()): Promise<PriorDeviceRejection[]> {
  if (recorded.every(row => row.sent_through) || !/^\d+$/.test(planIndex)) return [...recorded];
  const cwd = resolveCwdRoots(root), again: PriorDeviceRejection[] = [];
  for (const [at, row] of prior.entries()) {
    if (typeof row.plans !== 'string' || typeof row.returns !== 'string') continue;
    try {
      const plan = resolveExistingFileInsideCwd(cwd, join(row.plans, planIndex + '.json'), '--prior-plans').canonical;
      const returned = resolveExistingFileInsideCwd(cwd, join(row.returns, 'index.json'), '--prior-returns').canonical;
      const returnsIndex: unknown = JSON.parse(await readFile(returned, 'utf8'));
      checkReturnsFormat(returnsIndex, returned);
      again.push(...extractPriorDeviceRejections({ returnsIndex, caseIds, priorPlanRaw: JSON.parse(await readFile(plan, 'utf8')), round: at + 1 }));
    } catch { /* No recovered call without the round's own files. */ }
  }
  return recorded.map(row => {
    if (row.sent_through) return row;
    const calls = new Map<string, CallTarget>();
    for (const same of again) if (same.source === row.source && same.normalized_command === row.normalized_command)
      for (const call of same.sent_through ?? []) calls.set(`${call.object}\u0000${call.method}`, call);
    return calls.size ? { ...row, sent_through: [...calls.values()] } : row;
  });
}

export async function priorRejectionsBeside(file: string, parsedItem: string | null, runDir?: string): Promise<PriorDeviceRejection[]> {
  const planDir = dirname(resolve(file)), caseDir = dirname(planDir), casesDir = dirname(caseDir);
  if (basename(planDir) !== 'plan' || basename(casesDir) !== 'cases') return [];
  const caseK = basename(caseDir), root = realpathSync(dirname(casesDir));
  // A later scope's writers still write under the shared cases/<k>/plan. Its frozen run directory tells which scope
  // holds that case's state; the first scope's pipeline must not supply or omit the prior rejections of the later case.
  const parts = runDir === undefined ? [] : relative(root, realpathSync(runDir)).split('/');
  const scope = parts[0] === SCOPES && /^[1-9][0-9]*$/.test(parts[1] ?? '') && Number(parts[1]) >= 2 ? join(SCOPES, parts[1]!) : '';
  const pipelinePath = join(root, scope, 'pipeline.json');
  const info = await lstat(pipelinePath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink()) return [];
  let state: unknown;
  try { state = JSON.parse(await readFile(pipelinePath, 'utf8')); } catch { return []; }
  if (!isRecord(state) || state.schema !== 'compile-pipeline@1' || !Array.isArray(state.cases)) return [];
  const cases = state.cases.filter(isRecord);
  const matchesItem = (row: Record<string, unknown>, item: string): boolean =>
    (isRecord(row.plan) && typeof row.plan.item === 'string' && row.plan.item === item) ||
    (typeof row.autoid === 'string' && row.autoid === item);
  let target = cases.find((row) => row.k === caseK && (parsedItem === null || !isRecord(row.plan) || typeof row.plan.item !== 'string' || matchesItem(row, parsedItem)));
  if (!target && parsedItem !== null) target = cases.find((row) => matchesItem(row, parsedItem));
  if (!target) return [];
  // Where the kept analysis attributes the failure to the device (decision 218), the command is sent again on purpose.
  const prior = Array.isArray(target.prior) ? target.prior.filter(isRecord) : [];
  if (prior.at(-1)?.attribution === 'target_side') return [];
  if (!Array.isArray(target.prior_rejections)) return [];
  const out: PriorDeviceRejection[] = [];
  for (const r of target.prior_rejections) {
    if (!isRecord(r)) continue;
    if (typeof r.round !== 'number' || typeof r.command !== 'string' || typeof r.normalized_command !== 'string' || typeof r.device_reply !== 'string') continue;
    if (r.source !== 'syntax_rejected' && r.source !== 'execution_refused') continue;
    const refs = Array.isArray(r.author_step_refs) ? r.author_step_refs.filter((v): v is string => typeof v === 'string') : [];
    const calls = Array.isArray(r.sent_through) && r.sent_through.length > 0 && r.sent_through.every(call => isRecord(call) && typeof call.object === 'string' && call.object !== '' && typeof call.method === 'string' && call.method !== '')
      ? r.sent_through.map(call => ({ object: call.object as string, method: call.method as string })) : undefined;
    const priorSetup = Array.isArray(r.prior_setup) && r.prior_setup.every((seq) => Array.isArray(seq) && seq.every((s) => typeof s === 'string'))
      ? (r.prior_setup as string[][])
      : undefined;
    out.push({
      round: r.round,
      command: r.command,
      normalized_command: r.normalized_command,
      source: r.source,
      device_reply: r.device_reply,
      author_step_refs: refs,
      ...(r.echo_cut === true ? { echo_cut: true as const } : {}),
      ...(calls ? { sent_through: calls } : {}),
      ...(priorSetup ? { prior_setup: priorSetup } : {}),
    });
  }
  const planIndex = isRecord(target.plan) && typeof target.plan.index === 'string' ? target.plan.index : '';
  const caseIds = new Set([target.autoid, isRecord(target.plan) ? target.plan.item : null, isRecord(target.recompose) ? target.recompose.item : null].filter((value): value is string => typeof value === 'string' && value !== ''));
  return recoverPriorRejectionCalls(out, prior, caseIds, planIndex, root);
}

const PATH = String.raw`(?:\/(?:[\w~-]+|<[^<>]*>))`;
/** A pointer into the plan as it is sent, with or without the way to the data of the submission. */
const PLAN_POINTER = String.raw`(?:(?:\/slots\/plan\/0(?:\/data)?(?=\/)|\/data(?=\/(?:steps|blocks|expects|criteria|block_context|replacements|recomposition|obligations|scripts|execution_requirements)\b))${PATH}+|\/(?:steps|blocks|expects|criteria|block_context|replacements|recomposition)\b${PATH}*)`;
/** What a text of the checks names a place of the plan by: its pointer, or the number of a step or a block. */
const NAMED_PLACE = new RegExp(String.raw`(?<![\w.~-])${PLAN_POINTER}|第 (\d+) (步|块)|\bstep (\d+)\b`, 'g'), ONE_POINTER = new RegExp(`^${PLAN_POINTER}$`);
const TO_DATA = /^(?:\/slots\/plan\/0(?:\/data)?|\/data|\/slots(?:\/plan)?)(?=\/|$)/;
/** Problems whose message names no place of the plan: a number or a path in one is quoted from a command, from what a check looks for or from what the device said. */
const NAMES_NO_PLACE: ReadonlySet<string> = new Set(['text_already_escaped', 'host_command_open', 'host_command_left_running', 'host_history_reference', 'reading_unused']);
const stringsIn = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(stringsIn) : isRecord(value) ? Object.values(value).flatMap(stringsIn) : []);
export interface WriterTerms { nameOf(step: number): string; pointer(pointer: string): string; text(message: string): string; problems(found: readonly CheckProblem[]): CheckProblem[] }
/**
 * Says what the checks say of a plan the program expanded in the terms of the file its writer has. The checks count the steps of the plan as it is
 * sent, where the program puts steps of its own: of 36 blocks a writer had written, /blocks/49 was refused. `lists` has the texts that go through all
 * steps, each with the one that goes through those of the file. `source` is what the author and the record of the recomposition say, which a text may
 * quote as well as the plan. Null for a plan that was not expanded, which is told as it stands.
 */
export function writerTerms(payload: unknown, slots: PlanSlots | null, lists: ReadonlyArray<readonly [string, string]> = [], source: unknown = null): WriterTerms | null {
  const places = isRecord(payload) ? writtenPlaces(payload) : undefined;
  if (places === undefined) return null;
  const place = (pointer: string): WrittenPlace => { const inData = pointer.replace(TO_DATA, ''); return places(slots === null ? inData : blockPointer(slots, inData)); };
  // An English text names a step by its pointer: the numbers of a file count from 1 and its pointers from 0. The numbers of a Chinese one are those of the file.
  const named = ({ pointer, added }: WrittenPlace, chinese?: string): string => {
    const [, list, at] = pointer.split('/'), n = Number(at) + 1;
    if (chinese === undefined) return added === undefined ? `/${list}/${at}` : `the step the program added for /${list}/${at}`;
    const it = list === 'steps' ? `第 ${n} 步` : list === 'blocks' ? `第 ${n} 块` : `${list} 第 ${n} 条`;
    return added === undefined ? it : `程序为${it}加的一${chinese}`;
  };
  // A text may list the ids of all blocks, cut off at some length: the writer is given those of the blocks that are in the file.
  const blocks = (slots?.steps ?? []).flatMap((step, i) => (step.id === undefined ? [] : [{ id: step.id, from: place(`/steps/${i}`) }])), ids = blocks.map((block) => block.id);
  const own = blocks.filter(({ from }) => from.added === undefined && from.pointer.startsWith('/blocks/')).map((block) => block.id);
  const ownList = (message: string): readonly [string, string] | undefined => {
    for (let n = own.length < ids.length ? ids.length : 0; n > 0; n--) for (const list of [listedEnglish, listed]) if (message.includes(list(ids, n))) return [list(ids, n), list(own, n)];
    return lists.find(([sent]) => message.includes(sent));
  };
  // A text may quote the plan, and a number in such a quotation is the writer's own: it is known by the words in front of it. The pointers of the
  // recorded addresses are the program's.
  let quotable: string[] | undefined;
  const isQuoted = (message: string, words: string, at: number): boolean => (quotable ??= stringsIn({ ...(planDataOf(payload as Record<string, unknown>) as object), recomposition: null, source }).filter((text) => text.search(NAMED_PLACE) >= 0)).some((text) => {
    for (let found = text.indexOf(words); found >= 0; found = text.indexOf(words, found + 1)) {
      const before = text.slice(Math.max(0, found - 12), found);
      if (before === '' ? /["'`“‘]/.test(message[at - 1] ?? '') : message.slice(at - before.length, at) === before) return true;
    }
    return false;
  });
  const renumbered = (message: string): string => message.replace(NAMED_PLACE, (words: string, n: string | undefined, unit: string | undefined, step: string | undefined, at: number) => (isQuoted(message, words, at) ? words
    : n !== undefined ? named(place(`/${unit === '块' ? 'blocks' : 'steps'}/${Number(n) - 1}`), unit) : step !== undefined ? named(place(`/steps/${Number(step) - 1}`)) : place(words).pointer));
  const text = (message: string): string => { const list = ownList(message); return list === undefined ? renumbered(message) : message.split(list[0]).map(renumbered).join(list[1]); };
  const inFields = (value: unknown): unknown => (typeof value === 'string' ? (ONE_POINTER.test(value) ? place(value).pointer : value) : Array.isArray(value) ? value.map(inFields) : isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, inFields(inner)])) : value);
  return {
    nameOf: (step) => { const from = place(`/steps/${step}`), id = slots?.steps[step]?.id; return id !== undefined && own.includes(id) ? id : named(from); },
    pointer: (pointer) => place(pointer).pointer,
    text,
    problems: (found) => {
      const rows = found.map((row) => {
        const { pointer, added, made, line } = place(row.pointer), said = NAMES_NO_PLACE.has(row.code ?? '') ? row.message : text(row.message), speaks = made !== undefined && new RegExp(`(?<![\\w/])${made}(?![\\w/])`).test(said);
        const message = `${added === undefined ? '' : line === undefined ? `In a step the program added ${added}: ` : `In the step ${line}, which the program added ${added}: `}${speaks ? `The program makes ${made} from this field. ` : ''}${said}`;
        return { problem: { ...(inFields(row) as CheckProblem), pointer, message }, added, same: JSON.stringify([row.code, pointer, said]) };
      });
      // The steps the program makes with a written one have its call, its references and its prerequisite: what is wrong with these is said once.
      const written = new Set(rows.filter((row) => row.added === undefined).map((row) => row.same)), said = new Set<string>();
      return rows.filter(({ added, same }) => !(said.has(same) || added !== undefined && written.has(same)) && said.add(same)).map((row) => row.problem);
    },
  };
}

const PYTHON_CHECK = 'import importlib.util, sys\ncompile(sys.stdin.read(), "file", "exec")\nif sys.argv[1:] and importlib.util.find_spec(sys.argv[1]): sys.exit("NameTaken")';
/** What Python has against a program: that it does not compile, or that a script beside it would import it in place of Python's own module. Null for nothing, and where there is no python3 here. */
function pythonProblem(program: string, module?: string): string | null {
  // Only a plain name is looked up: of a name with a dot Python would import, and so run, what stands before the dot. A script with such a name is refused by its shape.
  const ran = spawnSync('python3', ['-I', '-c', PYTHON_CHECK, ...(module !== undefined && /^[A-Za-z_]\w*$/.test(module) ? [module] : [])], { input: program, encoding: 'utf8', timeout: 10_000 });
  const said = String(ran.stderr ?? '').trim().split('\n'), last = said.at(-1) ?? '';
  if (ran.error || ran.status === 0) return null;
  if (last === 'NameTaken') return `Python has a module ${module} of its own, and a script that imports it would get this file; give the script another name`;
  return /^(?:SyntaxError|IndentationError|TabError)\b/.test(last) ? `does not compile: ${said.slice(-4).map((line) => line.trim()).join(' | ')}` : null;
}
const callsOf = (ir: Record<string, unknown>) => [...(Array.isArray(ir.steps) ? ir.steps.map((step, i) => [step, `/steps/${i}`] as const) : []), ...(Array.isArray(ir.blocks) ? ir.blocks.map((block, i) => [isRecord(block) ? block.call : null, `/blocks/${i}/call`] as const) : [])];
/** The Python a plan sends to a test host, compiled here first: an error the host would report costs a device round. */
function hostFileProblems(ir: Record<string, unknown>): CheckProblem[] {
  const calls = callsOf(ir);
  const scripts = (Array.isArray(ir.scripts) ? ir.scripts : []).flatMap((script, i) => {
    if (!isRecord(script) || typeof script.program !== 'string' || typeof script.name !== 'string') return [];
    const problem = pythonProblem(script.program, script.name.replace(/\.py$/, ''));
    return problem === null ? [] : [{ code: 'script_invalid', verdict: 'fail' as const, pointer: `/scripts/${i}`, message: `${script.name}: ${problem}` }];
  });
  return [...scripts, ...calls.flatMap(([call, pointer]) => {
    const given = isRecord(call) && isRecord(call.file) ? call.file : null;
    if (!given || typeof given.path !== 'string' || !given.path.endsWith('.py') || typeof given.content !== 'string') return [];
    const problem = pythonProblem(given.content);
    return problem === null ? [] : [{ code: 'host_file_syntax', verdict: 'fail' as const, pointer: `${pointer}/file/content`, message: `${given.path} ${problem}` }];
  })];
}

/** A command that runs another Python than python3 of the host, or gives it packages from other folders. */
const OTHER_PYTHON = /(?<![\w./~-])(?!(?:\/usr\/bin\/)?python3(?![\w.]))[\w./~-]*python[\d.]*(?![\w./-])|\bPYTHON(?:PATH|HOME)=|\bactivate\b/;
/**
 * The names that the Python of a plan takes from packages which do not have them on the test host it runs on (functions/script-names.ts), and in `open` one sentence on those that were compared with nothing: until 3.48.0 a script with such names
 * passed like one whose names are all there.
 */
function scriptNames(ir: Record<string, unknown>, pythons: PythonHosts | null, profile: ParsedProfile | null): { problems: CheckProblem[]; open: string | null } {
  const hosts = pythons?.hosts ?? new Map<string, never>(), calls = callsOf(ir), scripts = (Array.isArray(ir.scripts) ? ir.scripts : []).flatMap((script, i) => (isRecord(script) && typeof script.program === 'string' && typeof script.name === 'string' ? [{ name: script.name, said: script.name, program: script.program, pointer: `/scripts/${i}` }] : []));
  // The executor runs a script with python3. A file is run by a command of the plan.
  const other = calls.some(([call]) => isRecord(call) && [...stringsIn(call.args), ...stringsIn(call.keywords)].some((text) => OTHER_PYTHON.test(text))), files = calls.flatMap(([call, at]) => (isRecord(call) && isRecord(call.file) && typeof call.file.path === 'string' && call.file.path.endsWith('.py') && typeof call.file.content === 'string' ? [{ name: basename(call.file.path), said: call.file.path, program: call.file.content, pointer: `${at}/file/content`, call }] : []));
  // The host a call runs on is the one its object stands for, or one that it names. A script is given its host first (functions/script-method.ts): one behind that is an argument of the script.
  // Null stands for one that was not read.
  const hostsIn = (call: Record<string, unknown>, given: readonly string[]): Array<string | null> => { const known = [profile?.hosts.find((row) => row.object === call.object && row.method === call.method)?.device, call.object, call.method, ...given].filter((word): word is string => typeof word === 'string' && hosts.has(word)); return known.length ? known : [null]; };
  // A script that no step names runs where the script that names it runs.
  const runsOn = (name: string, seen: readonly string[] = []): Array<string | null> => [...calls.flatMap(([call]) => { if (!isRecord(call)) return []; const args = stringsIn(call.args), named = stringsIn(call.keywords); return [...args, ...named].includes(name) ? hostsIn(call, args.length ? args.slice(0, 1) : named) : []; }),
    ...scripts.flatMap((other) => (other.name !== name && !seen.includes(other.name) && namesScript(other.program, name) ? runsOn(other.name, [...seen, name]) : []))];
  const beside = new Set([...scripts, ...files].map(({ name }) => name.replace(/\.py$/, ''))), open: string[] = [];
  /** The other programs of the plan that import this one. */
  const importing = (name: string): string[] => [...scripts, ...files].filter((other) => other.name !== name && new RegExp(`^\\s*(?:from|import)\\b.*(?<![\\w.])${name.replace(/\.py$/, '').replace(/[^\w]/g, '\\$&')}\\b`, 'm').test(other.program)).map((other) => other.program);
  let unread = false;
  const unanswered: string[] = [], problems = [...scripts.map((script) => ({ ...script, on: runsOn(script.name) })), ...files.map((file) => ({ ...file, on: other ? [null] : hostsIn(file.call, [...stringsIn(file.call.args), ...stringsIn(file.call.keywords)]) }))].flatMap(({ name, said, program, pointer, on }) => {
    const found = new Map<string, { text: (hosts: string[]) => string; hosts: string[] }>(), left = new Map<string, Array<string | null>>(), read = /\bimport\b/.test(program) ? scriptTree(program) : null;
    // A program that does not compile is refused for that, and is compared when it does.
    if (read === 'no python3') { unread = true; return []; }
    if (read === 'no answer') { unanswered.push(said); return []; }
    // A script or a listing that this cannot follow is not judged. It is no fault of the plan, and the rest of the check goes on.
    try {
      if (read) for (const host of on.length ? new Set(on) : [null]) {
        const taken = namesTaken(read, host === null ? null : hosts.get(host)!, beside, importing(name)), from = taken.open.join(' and ');
        if (from) left.set(from, [...left.get(from) ?? [], host]);
        for (const one of host === null ? [] : taken.missing) {
          const key = JSON.stringify(one), same = found.get(key);
          if (same) same.hosts.push(host!); else found.set(key, { text: (all) => missingText(one, said, all), hosts: [host!] });
        }
      }
    } catch { left.set('its packages', []); found.clear(); }
    for (const [from, at] of left) open.push(`${said}${open.length ? '' : ' takes'} from ${from}${at.length && !at.includes(null) ? ` on ${at.join(' and ')}` : ''}`);
    return [...found.values()].map(({ text, hosts: all }) => ({ code: 'script_name_missing', verdict: 'fail' as const, pointer, message: text(all) }));
  });
  return { problems, open: unread ? `The names that the scripts take from packages of the test hosts were not compared: ${NO_PYTHON}.`
    : [...(unanswered.length ? [`The names that ${unanswered.join(', ')} take${unanswered.length > 1 ? '' : 's'} from packages of the test hosts were not compared: ${NO_ANSWER} the script${unanswered.length > 1 ? 's' : ''}.`] : []),
      ...(open.length ? [`Names not compared with the packages of the test hosts: those that ${open.join(', ')}. The reads of the hosts do not settle them, or the script says itself where its modules come from.`] : [])].join(' ') || null };
}
/** The undos by hand that are not sent, for their writer: until 3.48.0 one was left out without a word, and the other device kept what it was to take back. */
const leftOutText = (rows: readonly UndoLeftOut[]): string => `Not sent: ${rows.map(({ object, line, pointer }) => `the undo ${JSON.stringify(line)} on ${object} (${pointer})`).join(', ')}. The step that ${rows.length > 1 ? 'each' : 'it'} is written for needs no undo. An undo on another device is sent where it takes back or sets back what a command of the plan made or set on the first, and no command of the plan did the same on that device.`;
/** What this machine did not do for a script. Such an answer is given again only as long as it is so: it is not kept (check-plan-cache.json). */
const NO_PYTHON = 'there is no python3 here to read the scripts', NO_ANSWER = 'the python3 here did not read';
/** The tree that Python makes of a program, which is not run; null of one that does not compile. A python3 that is there can fail for another reason too, or take too long. */
function scriptTree(program: string): ReadScript | null | 'no python3' | 'no answer' {
  const ran = spawnSync('python3', ['-I', '-c', PYTHON_TREE], { input: program, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024 });
  if ((ran.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return 'no python3';
  if (ran.status === 1 && /^(?:SyntaxError|IndentationError|TabError|ValueError)\b/m.test(ran.stderr)) return null;
  try { return ran.status === 0 ? JSON.parse(ran.stdout) as ReadScript : 'no answer'; } catch { return 'no answer'; }
}

/**
 * A plan is checked in three parts, each of which needs what the one before it settles: its form, what the program puts in from it, and the checks of the Hub on the plan as it is sent. Where a part finds a problem the
 * later ones cannot run, and the answer names them. Of 79 kept answers that ended in one of the first two parts, 39 were followed by a problem of a later part, of which the writer had been told nothing.
 */
const LATER_PARTS = { lowering: 'the addresses, sources and undo commands of the plan', hub: 'the local Hub checks' } as const;
const notChecked = (...parts: Array<keyof typeof LATER_PARTS>): string => `Not checked yet: ${parts.map((part) => LATER_PARTS[part]).join(', and ')}.`;
/** notRead: the texts of the plan that its files beside it do not give (functions/plan-files.ts). pythons: what the test hosts have for Python (host-packages.ts). */
export function checkPlanObject(file: string, parsed: unknown, run?:unknown,catalog?:LockedTree,late?:RunLate|null,ready:ReadonlyArray<{path:string;text:string}>=[],objects?:Readonly<Record<string,unknown>>,priorRejections:readonly PriorDeviceRejection[]=[],notRead:Gathered['problems']=[],pythons:PythonHosts|null=null): PlanCheckResult {
  const problems: CheckProblem[] = [];
  let advice: string[] = [];
  if (!isRecord(parsed)) {
    return {
      ok: false,
      file,
      item: null,
      handling: null,
      kind: null,
      expansions: [],
      counts: null,
      problems: [{ pointer: '', message: 'Expected top-level JSON object' }],
    };
  }
  const item = typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null;
  const rawHandling = typeof parsed.handling === 'string' ? parsed.handling : null;
  if (!item) {
    problems.push({ pointer: '/item', message: 'Missing non-empty string item id' });
  }
  if (!isItemHandling(rawHandling)) {
    problems.push({ pointer: '/handling', message: `handling allows only ${ITEM_HANDLING.join(' or ')}` });
    return { ok: false, file, item, handling: rawHandling, kind: null, expansions: [], counts: null, problems };
  }
  const handling: ItemHandling = rawHandling;
  if (!planStateOf(parsed).process) {
    if (typeof parsed.reason !== 'string' || !parsed.reason.trim()) {
      problems.push({ pointer: '/reason', message: 'handling="skipped" requires a non-empty reason' });
    }
    return {
      ok: problems.length === 0,
      file,
      item,
      handling,
      kind: 'skipped',
      expansions: [],
      counts: null,
      problems,
    };
  }

  let expanded: { value: unknown; expansions: ReturnType<typeof expandValue>['expansions'] };
  try {
    expanded = expandForRun(parsed, run, catalog, objects);
  } catch (error) {
    problems.push({
      pointer: error instanceof CallFailure && error.path ? error.path : '/slots/plan',
      message: englishFact(error),
    });
    return { ok: false, file, item, handling, kind: null, expansions: [], counts: null, problems };
  }

  const cfg = frozenConfig(run, objects);
  let turned: string[] = [], again: string[] = [];
  let written: Record<string, unknown> | null = null, author: unknown = null;
  // A script that Python does not take, or a name that a package lacks, does not keep the rest of the plan from being checked. Its place is one of the file as the writer has it.
  // alone: said of a plan that is accepted; a refusal says what is wrong with it.
  let missing: CheckProblem[] = [], open: string | null = null, alone = '';
  const also = (said: string): string => (open === null ? said : `${said} ${open}`);
  let addresses: Pick<PlanCheckResult, 'addresses'> = {};
  if (isPlanIr(expanded.value)) {
    written = expanded.value;
    const preProblems = [...notRead, ...formProblems(expanded.value)];
    const names = scriptNames(expanded.value, pythons, cfg?.profile ?? null);
    missing = [...hostFileProblems(expanded.value), ...names.problems]; open = names.open;
    if (preProblems.length) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, disclosure: also(notChecked('lowering', 'hub')), expansions: expansionsInEnglish(file, expanded.expansions), counts: null, problems: [...preProblems, ...missing].map((p) => ({ code: p.code, verdict: 'fail', pointer: p.pointer, message: p.message })) };
    }
    if (!isRecord(run)) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, expansions: expansionsInEnglish(file, expanded.expansions), counts: null, problems: [...missing, { code: 'missing_input', pointer: '/run', message: 'plan-ir@1 requires --run <run dir> to lower address bindings, quote locators, and undo cleanup' }] };
    }
    const items = Array.isArray(run.items) ? run.items : [];
    const frozenItem = items.find((row) => isRecord(row) && row.id === item) as Record<string, unknown> | undefined;
    const lowered = lowerPlanIrRecord(expanded.value, { run, item: frozenItem, catalog, late, objects });
    if (Object.keys(lowered.addresses ?? {}).length) addresses = { addresses: lowered.addresses };
    if (!lowered.ok) {
      return { ok: false, file, item, handling, kind: null, ir_lowered: true, ...addresses, disclosure: also(notChecked(...(lowered.problems.some((row) => row.code === 'missing_input') ? ['lowering' as const] : []), 'hub')), expansions: expansionsInEnglish(file, expanded.expansions), counts: null, problems: [...lowered.problems, ...missing].map((p) => ({ code: p.code, verdict: 'fail', pointer: p.pointer, message: p.message })) };
    }
    if (lowered.left_out) open = [...(open === null ? [] : [open]), leftOutText(lowered.left_out)].join(' ');
    expanded = { value: lowered.value, expansions: expanded.expansions };
  }

  const expandedRecord = isRecord(expanded.value) ? expanded.value : {};
  const slots = isRecord(expandedRecord.slots) ? expandedRecord.slots : null;
  if (!slots) {
    problems.push({ pointer: '/slots', message: 'Missing slots object when handling="handled"' });
    return {
      ok: false,
      file,
      item,
      handling,
      kind: null,
      expansions: expansionsInEnglish(file, expanded.expansions),
      counts: null,
      problems,
    };
  }
  if (Array.isArray(slots.plan)) {
    if (slots.plan.length !== 1) {
      problems.push({ pointer: '/slots/plan', message: 'slots.plan requires exactly 1 element' });
    }
  } else if (!isRecord(slots.plan)) {
    problems.push({ pointer: '/slots/plan', message: 'Missing slots.plan' });
  }

  const claim = Array.isArray(slots.plan) ? slots.plan[0] : slots.plan;
  const claimQuotes = isRecord(claim) && Array.isArray(claim.quotes) ? claim.quotes.length : 0;
  const planData = planDataOf(expandedRecord);
  const checked = readSlots(planData), lists: Array<readonly [string, string]> = [];
  if (checked.ok) {
    advice = adviceOnTexts(checked.slots, expandedRecord);
  }
  if (run === undefined) {
    if (!checked.ok) {
      for (const p of checked.problems) problems.push({ pointer: p.pointer, message: p.english });
      return { ok: false, file, item, handling, kind: null, expansions: expansionsInEnglish(file, expanded.expansions), counts: null, problems };
    }
    problems.push({ code: 'missing_input', pointer: '/run', message: 'Missing frozen run authority inputs; re-run with --run <downloaded run dir>. Passing structure alone does not authorize calls' });
    return result(checked.slots, { structureOk: true, authorityChecked: false, cleanupChecked: false, coverage: undefined });
  }

  if (checked.ok && cfg?.valid) {
    const at = (step: number): string => checked.slots.steps[step]!.origin ?? `/steps/${step}`, isShell = hostShellOf(cfg.profile!);
    for (const { step, message } of hostTimeProblems(checked.slots.steps, isShell)) problems.push({ code: 'host_command_open', verdict: 'fail', pointer: at(step), message });
    for (const { step, message } of leftRunning(checked.slots.steps, isShell)) problems.push({ code: 'host_command_left_running', verdict: 'fail', pointer: at(step), message });
    for (const { step, message } of historyReferences(checked.slots.steps, isShell)) problems.push({ code: 'host_history_reference', verdict: 'fail', pointer: at(step), message });
    const escapes = (expect: PlanSlots['expects'][number]): boolean => ['escaped_literal', 'literal'].includes(String(assertionTarget(cfg.contract!, cfg.profile!, expect)?.matching));
    const asked = (expect: number): string => `/slots/plan/0/data${checked.slots.expects[expect]!.origin ?? `/expects/${expect}`}`;
    for (const { expect, message } of escapedTexts(checked.slots.expects, checked.slots.steps, escapes)) problems.push({ code: 'text_already_escaped', verdict: 'fail', pointer: asked(expect), message });
    for (const { expect, message } of unusedReadings(checked.slots.expects, checked.slots.steps)) problems.push({ code: 'reading_unused', verdict: 'fail', pointer: asked(expect), message });
  }
  const items = isRecord(run) && Array.isArray(run.items) ? run.items : [];
  let coverage: HubCheckCoverage[] | undefined, structureOk = checked.ok, authorityChecked = false, cleanupChecked = false;
  if (!isRecord(run) || !cfg?.hasGroup || !items.some(row => isRecord(row) && row.id === item)) {
    problems.push(frozenRunProblem(run, item));
  } else {
    if (!cfg.valid) problems.push({ pointer: '/run/groups', message: 'Frozen contract, inventory, or profile is invalid; re-download run.json without hand-editing' });
    if (cfg.valid && catalog === undefined) problems.push({ code: 'missing_input', pointer: '/run/knowledge', message: 'Missing locked command tree for this run root; keep knowledge/nodes.jsonl alongside run.json to check command identity, undo rules, and executor cleanup' });
    const frozenItem = items.find(row => isRecord(row) && row.id === item);
    if (late == null && isRecord(frozenItem) && isRecord(frozenItem.fields) && isRecord(frozenItem.fields.recomposition_late)) problems.push(lateMissingProblem(String(frozenItem.fields.recomposition_late.run)));
    const boundary = planBoundary({ run, item: item!, slots: expandedRecord.slots, catalog, late, objects });
    problems.push(...boundary.problems);
    if (isRecord(frozenItem)) author = [frozenItem.fields, recompositionRecordOf(frozenItem, late ?? null)];
    if (isRecord(frozenItem) && isRecord(planData)) {
      const { fidelity: _judged, ...authored } = planData, record = recompositionRecordOf(frozenItem, late ?? null);
      const brief = fidelityState(item!, record, authored, fidelityScope(frozenItem.fields, run));
      turned = turnedNetworks(record, authored);
      if (brief && written !== null) lists.push(...stepLists(brief, authored, written));
      if (brief) for (const ref of unknownAuthorStepRefs(brief, authored)) problems.push({ pointer: ref.pointer, message: `author_step_refs has "${ref.value}", but this case's author step ids are ${brief.author_steps.map((step) => step.n).join(', ')}; set it to the matching step id or omit author_step_refs if this step does not map to an author step` });
    }
    coverage = boundary.coverage;
    structureOk = checked.ok && boundary.structure_ok;
    authorityChecked = cfg.valid && coverage.some(row => row.check === 'contract_shape' && row.ran);
    cleanupChecked = cfg.valid && cfg.contract!.cleanup !== undefined && catalog !== undefined && catalog.root === run.root && run.command_policy !== undefined && structureOk && authorityChecked;
    if (cfg.valid && checked.ok && catalog !== undefined) again = readAgainNote(checked.slots, repeatedInTree(cfg.contract!, cfg.profile!, checked.slots, catalog, run.command_policy).keys());
    if (cfg.valid && checked.ok) advice = [...adviceForRun(checked.slots, cfg.contract!, cfg.profile!, cfg.beds!, ready), ...advice];
    const recomposed = isRecord(frozenItem) ? recompositionRecordOf(frozenItem, late ?? null) : null, scopes = isRecord(recomposed) ? (isRecord(recomposed.record) ? recomposed.record : recomposed).execution_parts : undefined;
    const byClient = cfg.valid && checked.ok && Array.isArray(scopes) && !cfg.profile!.execution_contexts?.length ? clientOnlyActions(cfg.contract!, cfg.profile!, checked.slots.steps, scopes) : [];
    if (byClient.length) alone = ` No line of this plan is sent inside the partition, and no call on a device names ${byClient.join(', ')}.`;
  }
  advice = [...turned, ...adviceOnRepeats(expandedRecord, priorRejections), ...advice];
  return result(checked.ok ? checked.slots : null, { structureOk, authorityChecked, cleanupChecked, coverage });

  function result(slots: PlanSlots | null, state: { structureOk: boolean; authorityChecked: boolean; cleanupChecked: boolean; coverage: HubCheckCoverage[] | undefined }): PlanCheckResult {
    const terms = writerTerms(expandedRecord, slots, lists, author);
    if (terms !== null) {
      problems.splice(0, problems.length, ...terms.problems(problems));
      state.coverage = state.coverage?.map((row) => ({ ...row, ...(row.refused !== undefined ? { why: refusedShape(row.refused.map((one) => ({ ...one, pointer: terms.pointer(one.pointer) }))) } : row.why === undefined ? {} : { why: terms.text(row.why) }), ...(row.unread === undefined ? {} : { unread: row.unread.map((one) => ({ ...one, pointer: terms.text(one.pointer) })) }) }));
    }
    problems.push(...missing);
    state.coverage = state.coverage?.map(({ refused: _places, ...row }) => row);
    const cleanupSteps = slots === null ? 0 : slots.steps.filter((step) => step.cleanup === true).length + slots.blocks.filter((b) => isRecord(b) && b.kind === 'CLEANUP').length;
    const ranNames = (state.coverage ?? []).filter((row) => row.ran).map((row) => `${row.check}${row.why !== undefined ? ` (${row.why})` : ''}`);
    const notRun = new Map<string, string[]>();
    for (const row of state.coverage ?? []) if (!row.ran) notRun.set(String(row.why), [...(notRun.get(String(row.why)) ?? []), row.check]);
    const made: PlanCheckResult = {
      ok: problems.length === 0,
      file,
      item,
      handling,
      kind: slots === null ? null : slots.blocks.length > 0 ? 'blocks' : 'flat',
      ...(written !== null ? { ir_lowered: true, ...addresses } : {}),
      expansions: expansionsInEnglish(file, expanded.expansions),
      ...(state.coverage !== undefined ? { hub_checks: state.coverage } : {}),
      cleanup_checked: state.cleanupChecked,
      structure_ok: state.structureOk,
      authority_checked: state.authorityChecked,
      disclosure: also(state.coverage !== undefined
        ? `Checked slot structure and local Hub checks (${ranNames.join(', ') || 'none'}) against the frozen run; deferred to Hub: ${[...notRun].map(([why, checks]) => `${checks.join(', ')} (${why})`).join('; ') || 'none'}${claimQuotes > 0 ? `; ${claimQuotes} top-level claim quote(s) are checked by Hub on submission` : ''}.`
        : 'Structure checked only; frozen run authority not checked — pass --run <downloaded run dir> to run local Hub checks.') + (problems.length ? '' : alone),
      counts: slots === null ? null : { blocks: slots.blocks.length, steps: slots.steps.length, expects: slots.expects.length, cleanup_steps: cleanupSteps, replacements: slots.replacements.length },
      ...(advice.length > 0 ? { advice } : {}),
      ...(turned.length > 0 ? { turned_networks: turned } : {}),
      ...(again.length > 0 ? { read_again: again } : {}),
      problems,
    };
    if (slots !== null) plansRead.set(made, { slots, named: (pointer) => terms?.pointer(pointer) ?? pointer });
    return made;
  }
}
/** What says where a command stands in the tree of a run, and the earlier runs of its compile, which are read when they are first asked for. Null where the run does not say which commands only read. */
function beforeNow(key: string, root: string, directory: string, run: unknown, catalog: LockedTree): { places: Places; runs: () => Promise<PastRun[]> } | null {
  const policy = policyOf(isRecord(run) ? run.command_policy : undefined);
  if (!policy) return null;
  const knowledge: BriefKnowledge = { root: catalog.root, nodes: new Map([...catalog.nodes.values()].map((node) => [canonicalPath(node.path), node as BriefNode])), lines: new Map() };
  const places = { of: (command: string) => commandPath(knowledge, command), reads: (place: string) => policy.read_only.some((prefix) => place === prefix || place.startsWith(`${prefix}/`)) };
  return { places, runs: () => pastRunsIn({ root, run: directory, key, knowledge, places }) };
}
/**
 * What a plan looks for in the output of a read-only device command, or expects to be absent from it, tried on what the devices printed for that command in the earlier runs of the compile, and which of its commands they refused each time. The runs are
 * read only for a plan that has such an assertion or cell, or that is accepted and sends a command.
 */
async function triedOnPast(res: PlanCheckResult, key: string, root: string, directory: string, run: unknown, catalog: LockedTree, objects?: Readonly<Record<string, unknown>>): Promise<Pick<PlanCheckResult, 'past_outputs' | 'refused_before' | 'refused_places' | 'absent_seen'>> {
  const plan = plansRead.get(res), cfg = plan && frozenConfig(run, objects), before = beforeNow(key, root, directory, run, catalog);
  if (!plan || !cfg?.valid || !before || !isRecord(run)) return {};
  const { places } = before, asked = askedOf(plan.slots, cfg.contract, cfg.profile, places), sent = res.ok ? sentAt(plan.slots, cfg.contract, cfg.profile, places.of) : [], item = (Array.isArray(run.items) ? run.items : []).find((row) => isRecord(row) && row.id === res.item);
  if (!(res.ok && (asked.texts.length || asked.cells.length)) && !asked.absent.length && !sent.length) return {};
  const runs = await before.runs(), own = isRecord(item) && isRecord(item.fields) ? String(item.fields.autoid) : undefined, facts = res.ok ? outputTrial(asked, runs, own, plan.named) : [], refused = refusedSoFar(sent, runs, own), told = refused.slice(0, toldOfThem(refused)), seen = absencesSeen(asked, runs, own);
  return { ...(facts.length ? { past_outputs: facts } : {}), ...(refused.length ? { refused_before: withinRoom(refused) } : {}), ...(told.some((one) => one.each) ? { refused_places: told.flatMap((one) => (one.each ? [one.place] : [])) } : {}), ...(seen.length ? { absent_seen: seen } : {}) };
}

/** A fact of a finished plan, with the place in the locked tree that it is about. */
export type { RefusedFact } from '../functions/refused-each-time.ts';
/**
 * For the pipeline: which commands of these finished plans the devices refused so far, and which of them each time, by the case (`own`), the tree and the runs read once for all of them. A plan that is not in the form in which it is sent is lowered first, and one that cannot
 * be read has none.
 */
export async function refusedInPlans(input: { run: string; plans: ReadonlyArray<{ file: string; own: string }> }): Promise<Array<{ own: string; facts: RefusedFact[] }>> {
  const { directory, file } = resolveRun(input.run), run = parsedPlanFile('run.json', await readFile(file.lexical)), root = resolveCwdRoots().canonical;
  const [past, catalog, objects] = [await returnsDigest(root), await downloadedTree(directory.lexical, run), await loadRunObjects(directory.lexical, run)], cfg = frozenConfig(run, objects);
  const before = past === null || catalog === undefined || CODE_DIGEST === null ? null : beforeNow(sha256(JSON.stringify([CODE_DIGEST, past])), root, directory.canonical, run, catalog);
  if (!before || !cfg?.valid) return [];
  const runs = await before.runs(), out: Array<{ own: string; facts: RefusedFact[] }> = [];
  for (const { file: path, own } of input.plans) try {
    const sent = await resolvePlanWithRunDir(expandValue(parsedPlanFile(basename(path), await readFile(path))).value, input.run, run as Record<string, unknown>), read = sent.ok ? readSlots(planDataOf(sent.value)) : null;
    if (read?.ok) out.push({ own, facts: refusedSoFar(sentAt(read.slots, cfg.contract, cfg.profile, before.places.of), runs, own) });
  } catch { /* The merge says what is wrong with it. */ }
  return out;
}

const treeOf=keptWhileUnchanged<LockedTree|undefined>();
/** The locked command tree of a run directory; shared between the calls of one process. */
export async function downloadedTree(runDirectory:string,run:unknown):Promise<LockedTree|undefined>{
 if(!isRecord(run)||typeof run.root!=='string')return undefined;
 const root=run.root;
 return treeOf(runDirectory,JSON.stringify([run.run??null,root]),()=>readTree(runDirectory,{run:run.run,root}));
}
async function readTree(runDirectory:string,run:{run:unknown;root:string}):Promise<LockedTree|undefined>{
 let bytes:string;try{bytes=await readFile(join(runDirectory,'knowledge','nodes.jsonl'),'utf8');}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
 const tree=lockedTree(bytes.replace(/^\uFEFF/,'').split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line) as unknown),run);
 if(typeof tree==='string')throw new CallFailure('invalid_parameters',tree,'Re-download knowledge/nodes.jsonl for this run without mixing command trees across runs');
 let positions:ReadonlyMap<string,BlockPosition>|undefined;
 return {...tree,blocks:()=>positions??=textFilePositions(join(runDirectory,'knowledge'))};
}
function textFilePositions(knowledge:string):ReadonlyMap<string,BlockPosition>{
 const found=new Map<string,BlockPosition>();
 let names:string[];try{names=readdirSync(knowledge).filter(name=>name.endsWith('.txt')).sort();}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return found;throw error;}
 for(const name of names)for(const [path,at] of blockPositions(name,readFileSync(join(knowledge,name),'utf8')))if(!found.has(path))found.set(path,at);
 return found;
}

function lateMissingProblem(run: string): CheckProblem {
  return { code: 'missing_input', pointer: '/run/late.json', message: `Recomposition record was bound after run start, but ${LATE_FILE} is missing in --run directory (at --run/${LATE_FILE}; got missing). Next: re-download with download-run.ts after recompose run ${run} accepts this item, then re-check.` };
}

function looksLikeVerdict(filePath: string, parsed: unknown): boolean {
  if (basename(filePath).endsWith('.verdict.json')) return true;
  return (
    isRecord(parsed) &&
    !('item' in parsed) &&
    !('handling' in parsed) &&
    ('brief_sha256' in parsed || ('steps' in parsed && 'disclosure' in parsed))
  );
}

const concernsRun = (problem: CheckProblem): boolean => problem.pointer === '/run' || problem.pointer.startsWith('/run/');
const PLAN_NEXT_STEP = 'Change the plan at the places that problems names';
export function planNextStep(problems: readonly CheckProblem[]): string {
  return problems.some(concernsRun) ? `Provide valid frozen --run inputs first; ${PLAN_NEXT_STEP}` : PLAN_NEXT_STEP;
}

function formatProblemError(
  category: import('../functions/generated/vocabulary.ts').CallErrorCategory,
  summary: string,
  problems: readonly CheckProblem[],
  nextStep: string,
): string {
  const detail = problems
    .slice(0, 5)
    .map((p) => (p.pointer ? `${p.pointer}: ${p.message}` : p.message).replace(/\.$/, ''))
    .join('; ');
  const suffix = problems.length > 5 ? ` (${problems.length - 5} more in stdout)` : '';
  return englishCallError(new CallFailure(category, `${summary} (${detail}${suffix})`, nextStep, { path: problems[0]?.pointer }));
}

type CachedCheckReply = { code: number; stdout: string; stderr: string };
async function readPlanCache(cachePath: string): Promise<Record<string, CachedCheckReply>> {
  const info = await lstat(cachePath).catch(() => null);
  if (!info?.isFile() || info.isSymbolicLink() || (process.platform !== 'win32' && info.uid !== process.getuid!()) || info.size > 1024 * 1024) return {};
  try {
    const parsed = JSON.parse(await readFile(cachePath, 'utf8'));
    if (!isRecord(parsed) || parsed.schema !== CHECK_CACHE_SCHEMA || !isRecord(parsed.entries)) return {};
    return parsed.entries as Record<string, CachedCheckReply>;
  } catch { return {}; }
}
async function writePlanCache(cachePath: string, key: string, value: CachedCheckReply): Promise<void> {
  try {
    const current = await readPlanCache(cachePath);
    delete current[key];
    current[key] = value;
    const keys = Object.keys(current);
    while (keys.length > CHECK_CACHE_MAX) delete current[keys.shift()!];
    await writeOwnedRegularFile(cachePath, JSON.stringify({ schema: CHECK_CACHE_SCHEMA, entries: current }));
  } catch { }
}

type ParsedContract = Extract<ReturnType<typeof parseRuntimeContract>, { ok: true }>['contract'];
type ParsedProfile = Extract<NonNullable<ReturnType<typeof parseProfile>>, { ok: true }>['profile'];
export function frozenConfig(run: unknown, objects?: Readonly<Record<string, unknown>>) {
  if (!isRecord(run)) return null;
  const groups = (Array.isArray(run.groups) ? run.groups : []).filter((g) => isRecord(g) && g.kind === 'case-compile');
  const group = groups.length === 1 ? groups[0] : null;
  if (!isRecord(group)) return { hasGroup: false, valid: false as const, contract: null, profile: null, beds: null };
  const contract = parseRuntimeContract(readObjectByRef(objects, group.contract)), manifest = parseManifest(readObjectByRef(objects, group.manifest));
  const profile = contract.ok && manifest.ok ? parseProfile(readObjectByRef(objects, group.profile), contract.contract, manifest.beds) : null;
  return contract.ok && manifest.ok && profile?.ok === true
    ? { hasGroup: true, valid: true as const, contract: contract.contract, profile: profile.profile, beds: manifest.beds }
    : { hasGroup: true, valid: false as const, contract: null, profile: null, beds: null };
}
/**
 * What the device said of commands this plan sends again as they were sent before. Until 2026-12-23 such a plan was refused: of 18 refusals 2 were right. The others were of
 * a line that only its setup, its call or its quotes had kept from working, or of the author's own words, which the writer then changed.
 */
function adviceOnRepeats(record: unknown, rejections: readonly PriorDeviceRejection[]): string[] {
  const hits = repeatedDeviceRejections(record, rejections);
  return hits.length ? [repeatedRejectionNote(hits)] : [];
}
/** The observations of a plan with blocks that are checked for nothing but a text that is not there. Such a plan was refused until 3.47.0, while one with steps never was; the report lists both. */
function absenceAdvice(slots: PlanSlots): string[] {
  const read = slots.blocks.length ? [...new Set(absentOnly(slots).map(({ object, command }) => `${JSON.stringify(command)} on ${object}`))] : [];
  return read.length ? [`Of the output of ${read.join(', ')} it is only checked that a text is not there, which holds for an empty output too.`] : [];
}
/** What is said of the texts of a plan whatever its run is: names of a fixed length that differ only in it, and checks that find what the plan wrote itself. */
function adviceOnTexts(slots: PlanSlots, record: Record<string, unknown>): string[] {
  const terms = writerTerms(record, slots), strings = callStrings(slots, record);
  return [...absenceAdvice(slots), ...lengthAdvice(terms ? strings.map((one) => ({ ...one, pointer: terms.pointer(one.pointer) })) : strings), ...ownTextAdvice(slots.expects, terms ? slots.steps.map((step, i) => ({ ...step, id: terms.nameOf(i) })) : slots.steps)];
}
/** The texts that list the steps of a plan for an action of the author no step carries out, each with the text that lists those of the file. */
function stepLists(brief: FidelityState, sent: unknown, written: Record<string, unknown>): Array<readonly [string, string]> {
  const list = (Array.isArray(written.blocks) && written.blocks.length ? written.blocks : Array.isArray(written.steps) ? written.steps : []).filter(isRecord);
  const own = { ...brief, blocks: list.map((row, i) => ({ index: i + 1, ...(typeof row.id === 'string' ? { id: row.id } : {}) })) }, coverage = authorStepCoverage(brief, sent), inFile = authorStepCoverage(own, written);
  return coverage.uncovered.map((step) => [uncoveredAuthorStepText(brief, coverage, step), uncoveredAuthorStepText(own, inFile, step).replace(PLAN_DATA, '')] as const);
}
function adviceForRun(slots: PlanSlots, contract: ParsedContract, profile: ParsedProfile, beds: readonly ManifestBed[], ready: ReadonlyArray<{ path: string; text: string }>): string[] {
  const device = deviceCommandLines(contract, profile, slots), deviceSteps = new Set(device.map((r) => /^\/steps\/(\d+)/.exec(r.pointer)?.[1]));
  const texts = hostFileTexts(slots.steps.map((step) => ({ object: step.object, line: typeof step.args[0] === 'string' ? step.args[0] : '' })));
  // The host a step runs on: the one its object stands for, or the one a method that takes the host names first.
  const ownOf = (step: PlanSlots['steps'][number]): string[] => { const host = profile.hosts.find((row) => row.object === step.object && row.method === step.method)?.device ?? step.args[0], found = beds.find((bed) => bed.name === profile.bed)?.devices.find((row) => row.name === host); return found ? [...found.ipv4, ...found.ipv6].map((iface) => iface.address.toLowerCase()) : []; };
  const other = [...slots.steps.flatMap((step, i) => (deviceSteps.has(String(i)) ? [] : [texts[i]!, ...step.args.slice(1).filter((v): v is string => typeof v === 'string')].filter(Boolean).map((text) => ({ text, own: ownOf(step) })))), ...(slots.scripts ?? []).map((script) => { const calls = slots.steps.filter((step) => step.args.includes(script.name)); return { text: script.program, own: (calls.length ? calls : slots.steps).flatMap(ownOf) }; })];
  const siblings = ready.flatMap((s) => { try { const p = readSlots(planDataOf(JSON.parse(s.text))); return p.ok ? [{ path: s.path, device: deviceCommandLines(contract, profile, p.slots).map((r) => r.line) }] : []; } catch { return []; } });
  const counted = slots.expects.flatMap((expect) => {
    const { after, count, text } = expect, step = slots.steps[after - 1], echoed = step && count !== undefined ? timesInCommand(contract, profile, step, expect) : 0;
    return echoed > 0 && echoed < count! ? [`The output of ${step!.id ?? `/steps/${after - 1}`} begins with the echo of its command, and the command holds ${JSON.stringify(text)} ${echoed} time(s): with count ${count} the check passes when the rest of the output holds it ${count! - echoed} time(s).`] : [];
  });
  return [...counted, ...planAdvice({ device: device.map((r) => r.line), other, siblings })];
}

export async function runCheckPlan(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  let stdout = '', stderr = '';
  try {
    const args = parseOptions(argv);
    const targetInfo = await stat(args.file);
    const frozen=args.run!==undefined?resolveRun(args.run):undefined;
    const runBytes = frozen!==undefined ? await readFile(frozen.file.lexical) : undefined;
    const run=runBytes!==undefined?parsedPlanFile('run.json',runBytes):undefined;
    const catalog=frozen!==undefined?await downloadedTree(frozen.directory.lexical,run):undefined;
    const late=frozen!==undefined?readLateFile(frozen.directory.lexical,isRecord(run)&&typeof run.run==='string'?run.run:undefined):undefined;
    const objects=frozen!==undefined?await loadRunObjects(frozen.directory.lexical,run):undefined;
    const root = resolveCwdRoots().canonical, pythons = frozen !== undefined ? await pythonHosts(root, frozen.directory.canonical).catch(() => null) : null;

    if (targetInfo.isDirectory()) {
      if (args.brief !== undefined) {
        throw new CallFailure('invalid_parameters', '--brief applies only to a single .verdict.json file, not a directory', 'Pass a .verdict.json file to --file when using --brief');
      }
      const entries = (await readdir(args.file)).filter((name) => name.endsWith('.json')).sort();
      if (!entries.length) {
        throw new CallFailure('not_found', `No .json files found in directory ${args.file}`, 'Check the plan directory path or write plan files first');
      }
      const results: PlanCheckResult[] = [];
      const seenItems = new Map<string, string>();
      const dirProblems: CheckProblem[] = [];

      for (const name of entries) {
        const fullPath = join(args.file, name);
        let parsed: unknown;
        try {
          parsed = parsedPlanFile(name, await readFile(fullPath));
        } catch (error) {
          results.push({
            ok: false,
            file: name,
            item: null,
            handling: null,
            kind: null,
            expansions: [],
            counts: null,
            problems: [{ pointer: '', message: englishFact(error) }],
          });
          continue;
        }
        const itemPrior = await priorRejectionsBeside(fullPath, isRecord(parsed) && typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null, frozen?.directory.lexical);
        const whole = await gather(parsed, args.file);
        const res = checkPlanObject(name, whole.plan, run, catalog, late, [], objects, itemPrior, whole.problems, pythons);
        if (whole.advice.length) res.advice = [...whole.advice, ...res.advice ?? []];
        if (res.item) {
          const earlier = seenItems.get(res.item);
          if (earlier !== undefined) {
            const msg = `${earlier} and ${name} target the same test case ${res.item}`;
            res.problems.push({ code: 'duplicate_item', pointer: '/item', message: msg });
            res.ok = false;
            dirProblems.push({ code: 'duplicate_item', pointer: `/${name}`, message: msg });
          } else {
            seenItems.set(res.item, name);
          }
        }
        results.push(res);
      }

      const failedItems = results.filter((r) => !r.ok);
      const passedCount = results.length - failedItems.length;
      const allProblems = [
        ...dirProblems,
        ...failedItems.flatMap((r) =>
          r.problems.map((p) => ({
            ...p,
            pointer: p.pointer ? `${r.file}${p.pointer}` : r.file,
            message: p.message,
          })),
        ),
      ];
      const ok = failedItems.length === 0;
      stdout =
        JSON.stringify({
          ok,
          mode: 'directory',
          directory: args.file,
          checked: results.length,
          passed: passedCount,
          failed: failedItems.length,
          items: results,
          problems: allProblems,
        }) + '\n';
      if (!ok) {
        const onlyDuplicate =
          allProblems.length > 0 && allProblems.every((p) => p.code === 'duplicate_item');
        stderr = formatProblemError(
          onlyDuplicate ? 'occupied' : 'invalid_parameters',
          onlyDuplicate
            ? `Directory ${args.file} contains duplicate files for the same test case`
            : `Directory ${args.file} has ${failedItems.length} file(s) failing checks`,
          allProblems,
          onlyDuplicate ? 'Keep a single plan file per test case and re-check' : 'Fix the files listed in stdout problems and re-check',
        ) + '\n';
        return { code: 1, stdout, stderr };
      }
      return { code: 0, stdout, stderr };
    }

    if (!targetInfo.isFile()) {
      throw new CallFailure('invalid_parameters', `${args.file} is neither a regular file nor a directory`, 'Pass a plan JSON file, .verdict.json file, or plan directory to --file');
    }

    const name = basename(args.file);
    const bytes = await readFile(args.file);
    let parsed: unknown;
    try {
      parsed = parsedPlanFile(name, bytes);
    } catch (error) {
      const problem: CheckProblem = { pointer: '', message: englishFact(error) };
      stdout =
        JSON.stringify({ ok: false, mode: args.brief || name.endsWith('.verdict.json') ? 'verdict' : 'plan', file: args.file, problems: [problem] }) + '\n';
      stderr = englishCallError(error) + '\n';
      return { code: 1, stdout, stderr };
    }

    if (args.brief !== undefined || looksLikeVerdict(args.file, parsed)) {
      let brief: FidelityBrief | null = null;
      if (args.brief !== undefined) {
        const briefInfo = await stat(args.brief);
        if (!briefInfo.isFile()) {
          throw new CallFailure('invalid_parameters', `--brief target ${args.brief} is not a regular file`, 'Pass a .brief.json file generated by fidelity-brief.ts to --brief');
        }
        const read = parsedPlanFile(basename(args.brief), await readFile(args.brief));
        if (!isFidelityBrief(read)) {
          throw new CallFailure('invalid_parameters', `--brief target ${args.brief} is not a valid scenario-fidelity brief`, 'Pass a .brief.json file generated by fidelity-brief.ts to --brief');
        }
        brief = read;
      }
      // What an auditor concludes is no fault of its file. Told that the check failed for an honest "changed", one of the seven that said so in the records up to
      // 2026-12-23 wrote "preserved" in its place, and the check was content.
      const checked = fidelityJudgmentProblems(brief, parsed), problems = problemsForModel(checked.problems.filter((problem) => !['scenario_changed', 'author_step_unrealized'].includes(problem.code)));
      const back = checked.rows.filter((row) => row.verdict !== 'preserved').map((row) => row.n), ok = problems.length === 0;
      stdout =
        JSON.stringify({
          ok,
          mode: 'verdict',
          file: args.file,
          brief: args.brief ?? null,
          steps: checked.rows.length,
          rows: checked.rows,
          problems,
          ...(ok && back.length ? { result: `The file is complete. Its verdict on ${back.join(', ')} sends the plan back to the writer, with the rationale` } : {}),
        }) + '\n';
      if (!ok) {
        stderr = formatProblemError(
          'invalid_parameters',
          brief ? `${name} failed checks against ${basename(args.brief!)}` : `${name} failed structure checks`,
          problems,
          brief ? 'Fix the verdict file per stdout problems or regenerate the brief with fidelity-brief.ts' : 'Fix .verdict.json per stdout problems and re-check',
        ) + '\n';
        return { code: 1, stdout, stderr };
      }
      return { code: 0, stdout, stderr };
    }

    // The programs and texts beside the plan are checked in their places of it. The pipeline puts the same bytes in the place of the plan, and finds this answer under them.
    const whole = await gather(parsed, dirname(args.file)), planBytes = wholeBytes(bytes, parsed, whole.plan);
    // The folder of a writer has the files of one plan alone. In any other they may be those of another plan. It is said last: the next round takes the first lines of the advice along (keepRan).
    const left = basename(dirname(resolve(args.file))) === 'plan' ? await unnamedBeside(parsed, dirname(args.file)) : [], unnamed = left.length ? [`Nothing in the plan names ${left.join(', ')} beside it, so ${left.length > 1 ? 'they are' : 'it is'} not sent.`] : [];
    parsed = whole.plan;
    // Not kept with the answer, whose key does not say what lies beside the plan.
    const told = (reply: CachedCheckReply): CachedCheckReply => {
      if (!whole.advice.length && !unnamed.length) return reply;
      const payload = JSON.parse(reply.stdout) as Record<string, unknown>;
      return { ...reply, stdout: JSON.stringify({ ...payload, advice: [...whole.advice, ...(Array.isArray(payload.advice) ? payload.advice : []), ...unnamed] }) + '\n' };
    };
    const ready = readyPlansBeside(args.file);
    const parsedItem = isRecord(parsed) && typeof parsed.item === 'string' && parsed.item.trim() ? parsed.item.trim() : null;
    const priorRejections = await priorRejectionsBeside(args.file, parsedItem, frozen?.directory.lexical);
    const past = frozen !== undefined && catalog !== undefined ? await returnsDigest(root) : null;
    let cachePath: string | null = null, cacheKey: string | null = null;
    if (frozen !== undefined && runBytes !== undefined && CODE_DIGEST !== null && !whole.problems.length) {
      const kDir = join(frozen.directory.lexical, 'knowledge');
      const kNames = (await readdir(kDir).catch(() => [] as string[])).filter((n) => n === 'nodes.jsonl' || n.endsWith('.txt')).sort();
      const kHashes = await Promise.all(kNames.map(async (n) => [n, sha256(await readFile(join(kDir, n)))] as const));
      const lateBytes = await readFile(join(frozen.directory.lexical, LATE_FILE)).catch(() => null);
      cachePath = join(frozen.directory.lexical, CHECK_CACHE_FILE);
      // Key Hub checks solely on frozen inputs + plan bytes so parallel sibling ready-plans do not invalidate the Hub check cache.
      cacheKey = sha256(JSON.stringify({ code: CODE_DIGEST, file: name, plan: sha256(planBytes), run: sha256(runBytes), knowledge: kHashes, late: lateBytes ? sha256(lateBytes) : null, objects: objects ? Object.keys(objects).sort() : [], ...(past === null ? {} : { past }), ...(pythons === null ? {} : { pythons: pythons.digest }), ...(priorRejections.length > 0 ? { prior_rejections: priorRejections } : {}) }));
      const cached = (await readPlanCache(cachePath))[cacheKey];
      if (cached && typeof cached.code === 'number' && typeof cached.stdout === 'string' && typeof cached.stderr === 'string') {
        if (ready.length === 0) return told(cached);
        const cfg = frozenConfig(run, objects);
        if (cfg?.valid && catalog !== undefined && isRecord(run)) {
          try {
            const exp = expandForRun(parsed, run, catalog, objects);
            let rec: Record<string, unknown> = isRecord(exp.value) ? exp.value : {};
            if (isPlanIr(rec)) {
              const items = Array.isArray(run.items) ? run.items : [];
              const fi = items.find((r) => isRecord(r) && r.id === rec.item) as Record<string, unknown> | undefined;
              const lowered = lowerPlanIrRecord(rec, { run, item: fi, catalog, late, objects });
              if (lowered.ok) rec = lowered.value as unknown as Record<string, unknown>;
            }
            const slots = readSlots(planDataOf(rec));
            if (slots.ok) {
              const payload = JSON.parse(cached.stdout) as Record<string, unknown>;
              const recomputed = [...(Array.isArray(payload.turned_networks) ? payload.turned_networks.map(String) : []), ...adviceOnRepeats(rec, priorRejections), ...adviceForRun(slots.slots, cfg.contract!, cfg.profile!, cfg.beds!, ready), ...adviceOnTexts(slots.slots, rec)];
              if (recomputed.length > 0) payload.advice = recomputed; else delete payload.advice;
              return told({ code: cached.code, stdout: JSON.stringify(payload) + '\n', stderr: cached.stderr });
            }
          } catch { }
        }
      }
    }
    const res = checkPlanObject(name, parsed, run, catalog, late, ready, objects, priorRejections, whole.problems, pythons);
    let compared = true;
    if (past !== null && CODE_DIGEST !== null) {
      // Facts for the writer and for the auditor, no part of the check: where they cannot be had, the plan is accepted all the same, and the next check asks for them again. The auditor's are looked up for a refused
      // plan too: one that has passed goes to its auditor although a check that came later refuses it.
      try { Object.assign(res, await triedOnPast(res, sha256(JSON.stringify([CODE_DIGEST, past])), root, frozen!.directory.canonical, run, catalog!, objects)); }
      catch (error) { compared = false; res.disclosure = `${res.disclosure ?? ''} The earlier device outputs were not compared: ${englishFact(error)}.`.trim(); }
    }
    stdout = JSON.stringify({ mode: 'plan', ...res }) + '\n';
    const reply: CachedCheckReply = res.ok
      ? { code: 0, stdout, stderr: '' }
      : { code: 1, stdout, stderr: formatProblemError('invalid_parameters', `${name} failed local checks`, res.problems, planNextStep(res.problems)) + '\n' };
    if (cachePath !== null && cacheKey !== null && compared && ![NO_PYTHON, NO_ANSWER].some((why) => res.disclosure?.includes(why))) await writePlanCache(cachePath, cacheKey, reply);
    return told(reply);
  } catch (error) {
    return { code: 1, stdout, stderr: englishCallError(error) + '\n' };
  }
}

/**
 * The answer as a writer reads it: what is wrong stands first. What is for the auditor or for the pipeline is left out, and so is the list of the checks, whose names and results disclosure has too: it was half of an answer without a problem.
 * The counts of a draft are those of the plan as it is sent, with the steps that the program adds, and are left out too. A pointer has /steps/15 where `after` has 16, which is said where an answer names a step so: the two
 * cost eight writers and analysts of 3.42.1 21,500 characters of thinking.
 */
export function forWriter(stdout: string): string {
  const said = JSON.parse(stdout) as PlanCheckResult & { mode?: string };
  if (said.mode !== 'plan') return stdout;
  const { mode, ok, problems, counts, absent_seen: _forTheAuditor, read_again: _forTheAuditorToo, turned_networks: _inAdvice, refused_places: _forThePipeline, hub_checks: _inDisclosure, ...rest } = said, at = /\/steps\/(\d+)/.exec(JSON.stringify([problems, rest]))?.[1];
  return JSON.stringify({ mode, ok, problems, ...(at === undefined ? {} : { places: `A pointer counts from 0 and \`after\` from 1: /steps/${at} is step ${Number(at) + 1}.` }), ...rest, ...(said.ir_lowered ? {} : { counts }) }) + '\n';
}

export async function main(argv: string[]): Promise<number> {
  const res = await runCheckPlan(argv);
  if (res.stdout) process.stdout.write(forWriter(res.stdout));
  if (res.stderr) process.stderr.write(res.stderr);
  return res.code;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
