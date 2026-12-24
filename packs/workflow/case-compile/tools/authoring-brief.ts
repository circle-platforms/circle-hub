import { placeUnderCommands } from '../functions/generated/skills/command-tools/command-check/knowledge-text.ts';
import { sha256 } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { DEVICE_OUTPUT_NOT_LOCAL, PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON, RECORDS_DIRECTORY,
  authoringBrief,
  buildCompileBrief,
  canonicalPath,
  parameterRows,
  policyOf,
  renderCompileBriefMd,
  type BriefKnowledge,
  type BriefNode,
  type BriefPolicy,
  type CompileBriefMode,
  type CompileBriefV1,
  type PlumbBriefCandidates,
  type PlumbBriefCandidateStep,
} from '../functions/authoring-brief.ts';
import { bedFacts, triggerTypesOf, type BedFacts } from '../functions/bed.ts';
import { scriptGuide, type ScriptGuide } from '../functions/script-method.ts';
import { HISTORY_FILE, olderHistoryFile, parseDeviceHistory, priorDeviceHistory, sessionCommandCount, stepCommands, unavailableHistory, type DeviceHistoryFile, type LocalCaseReturn, type PriorDeviceHistory } from '../functions/device-history.ts';
import { parseManifest } from '../functions/manifest.ts';
import { keptWhileUnchanged } from '../functions/kept-knowledge.ts';
import { boundDocument } from '../functions/source-materials.ts';
import { createFile } from '../functions/whole-file.ts';
import type { Certification } from '../functions/runner-version.ts';
import type { ManagedSession } from '../functions/managed-sessions.ts';
import { parseProfile, type AllowedCall, type ResponderService, type RuntimeProfile } from '../functions/profile.ts';
import { buildCaseIdSet, type PriorAttributionItem, type PriorRoundRecord } from '../functions/rework-history.ts';
import { extractScopeUserRulings } from '../functions/scope.ts';
import type { RunnerCleanup } from '../functions/runtime-contract.ts';
import { parseRuntimeContract } from '../functions/runtime-contract.ts';
import { CallFailure, isRecord } from '../functions/text.ts';
import { checkFrozenItem, recompositionOf, readLateFile, withLate, type RunLate } from '../functions/late.ts';
import { loadCasePriorRounds } from './rework-inputs.ts';
import {
  isInsideRoot,
  resolveExistingFileInsideCwd,
  resolveCwdRoots,
  resolveInsideCwd,
  resolveRunDirectory,
} from './workspace-path.ts';

const parsed = (name: string, text: string): unknown => { try { return JSON.parse(text); } catch { throw new CallFailure("invalid_parameters", `${name} is not valid JSON`, "Re-download the complete JSON for this run and regenerate the brief"); } };

/** The parameter a table row describes, for the commands of the heading above the row: the import may have found the name under an earlier heading. */
const parameterOf = (entry: Record<string, unknown>): { parameter?: { commands: string[]; name: string } } => {
  const stated = isRecord(entry.data) && isRecord(entry.data.parameter) ? entry.data.parameter : null, commands = entry.commands ?? stated?.commands;
  if (!stated || typeof stated.name !== 'string' || !stated.name || !Array.isArray(commands) || !commands.length || !commands.every((command) => typeof command === 'string' && command)) return {};
  return { parameter: { commands: commands as string[], name: stated.name } };
};

const knowledgeOf = keptWhileUnchanged<BriefKnowledge | null>();
/** The command tree of a run directory as the briefs and the checks read it; shared between the calls of one process. */
export const readKnowledge = (directory: string): Promise<BriefKnowledge | null> => knowledgeOf(directory, '', () => readKnowledgeFiles(directory));
async function readKnowledgeFiles(directory: string): Promise<BriefKnowledge | null> {
  let raw: string;
  try { raw = await readFile(join(directory, 'knowledge', 'nodes.jsonl'), 'utf8'); } catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw error; }
  const [head, ...rows] = raw.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.length > 0).map((line) => parsed('knowledge/nodes.jsonl', line));
  if (!isRecord(head) || head.schema !== 'run-knowledge@1' || typeof head.root !== 'string') throw new CallFailure("invalid_parameters", 'knowledge/nodes.jsonl is not a downloaded run knowledge tree', "Re-download the run knowledge root with the run-knowledge@1 header and locked root");
  const nodes = new Map<string, BriefNode>();
  placeUnderCommands(rows.filter(isRecord));
  for (const row of rows) {
    if (!isRecord(row) || typeof row.path !== 'string' || !Array.isArray(row.children) || !Array.isArray(row.entries)) throw new CallFailure("invalid_parameters", 'knowledge/nodes.jsonl contains a malformed node', "Re-download the complete knowledge root; each node requires path, children[], and entries[]");
    nodes.set(canonicalPath(row.path), {
      path: row.path,
      children: row.children.filter(isRecord).map((child) => ({ name: String(child.name), path: String(child.path) })),
      entries: row.entries.filter(isRecord).filter((entry) => typeof entry.statement === 'string' && typeof entry.reference === 'string').map((entry) => ({
        ...(typeof entry.kind === 'string' ? { kind: entry.kind } : {}), statement: entry.statement as string, reference: entry.reference as string,
        ...(typeof entry.applicability === 'string' && entry.applicability ? { applicability: entry.applicability } : {}),
        ...(Array.isArray(entry.fragments) ? { fragments: entry.fragments.filter((fragment): fragment is string => typeof fragment === 'string') } : {}),
        ...(isRecord(entry.data) ? { data: entry.data } : {}),
        ...(typeof entry.under === 'string' ? { under: entry.under } : {}),
        ...(typeof entry.unsettled === 'string' ? { unsettled: entry.unsettled } : {}),
        ...parameterOf(entry),
      })),
    });
  }
  const lines: BriefKnowledge['lines'] = new Map();
  for (const file of (await readdir(join(directory, 'knowledge'))).filter((name) => name.endsWith('.txt')).sort()) {
    const text = (await readFile(join(directory, 'knowledge', file), 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/);
    const starts: Array<{ path: string; at: number }> = [];
    text.forEach((value, at) => { if (value.startsWith('# /')) { const path = canonicalPath(value.slice(2)); if (nodes.has(path)) starts.push({ path, at }); } });
    starts.forEach((start, order) => {
      if (lines.has(start.path)) return;
      let end = order + 1 < starts.length ? starts[order + 1].at : text.length;
      while (end > start.at + 1 && text[end - 1] === '') end--;
      lines.set(start.path, { file, line: start.at + 1, count: end - start.at });
    });
  }
  return { root: head.root, nodes, lines, parameters: parameterRows(nodes.values()) };
}

/**
 * Beside each brief the writer hands over, as data, the words of the commands that brief cites: briefs/<index>.commands.json.
 * A program that needs those commands reads this file; it never takes them off the sentences or headings of the brief.
 */
export const BRIEF_COMMANDS_SCHEMA = 'brief-commands@1';
const briefCommandsFile = (directory: string, index: string): string => join(directory, 'briefs', `${index}.commands.json`);

export async function writeBriefCommands(directory: string, index: string, words: readonly string[]): Promise<void> {
  await mkdir(join(directory, 'briefs'), { recursive: true, mode: 0o700 });
  await writeFile(briefCommandsFile(directory, index), Buffer.from(JSON.stringify({ schema: BRIEF_COMMANDS_SCHEMA, commands: words }, null, 2) + '\n'), { flag: 'w', mode: 0o600 });
}

/** The command words a brief cites; none when the brief has no such file (a brief written before it existed) or the file is not this format. */
export async function readBriefCommands(directory: string, index: string): Promise<string[]> {
  try {
    const value: unknown = JSON.parse(await readFile(briefCommandsFile(directory, index), 'utf8'));
    return isRecord(value) && value.schema === BRIEF_COMMANDS_SCHEMA && Array.isArray(value.commands) ? value.commands.filter((word): word is string => typeof word === 'string') : [];
  } catch { return []; }
}

export interface BriefReport { briefs: number; kept: number; without_record: number }
export async function writeBriefs(directory: string, options: { indices?: readonly string[] } = {}): Promise<BriefReport> {
  const report: BriefReport = { briefs: 0, kept: 0, without_record: 0 };
  const itemNames = options.indices !== undefined
    ? [...new Set(options.indices)].filter((value) => /^\d+$/.test(value)).sort().map((value) => `${value}.json`)
    : (await readdir(join(directory, 'items')).catch(() => [] as string[])).filter((value) => /^\d+\.json$/.test(value)).sort();
  if (itemNames.length === 0) return report;
  const run = parsed('run.json', await readFile(join(directory, 'run.json'), 'utf8'));
  const present = new Set(await readdir(join(directory, 'briefs')).catch(() => [] as string[]));
  const late = readLateFile(directory, isRecord(run) && typeof run.run === 'string' ? run.run : undefined);
  const pending: Array<{ index: string; item: unknown }> = [];
  for (const name of itemNames) {
    let itemRaw: string;
    try { itemRaw = await readFile(join(directory, 'items', name), 'utf8'); } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') continue;
      throw error;
    }
    const index = name.slice(0, -'.json'.length);
    const raw = parsed(`items/${name}`, itemRaw);
    checkFrozenItem(isRecord(run) ? run.items : undefined, raw, `items/${name}`);
    const item = withLate(raw, late);
    if (!recompositionOf(item)) { report.without_record++; continue; }
    if (present.has(`${index}.md`)) { report.kept++; continue; }
    pending.push({ index, item });
  }
  if (pending.length === 0) return report;
  const knowledge = await readKnowledge(directory);
  if (!knowledge) return report;
  const runKnowledge: BriefKnowledge = isRecord(run) && Array.isArray(run.value_domains)
    ? { ...knowledge, valueDomains: run.value_domains }
    : knowledge;
  const policy = policyOf(isRecord(run) ? run.command_policy : null);
  const groups = isRecord(run) && Array.isArray(run.groups) ? run.groups.filter(isRecord) : [];
  const bed = groups.map((group) => (typeof group.bed === 'string' ? group.bed : isRecord(group.profile) && typeof group.profile.bed === 'string' ? group.profile.bed : null)).find((value) => value !== null) ?? null;
  const { runnerCleanup, sessions, certification, bedFactsData, allowedCalls, responderServices, seats, scripts } = await loadOptionalBoundSources(directory, bed);
  for (const { index, item } of pending) {
    const brief = authoringBrief(item, index, runKnowledge, policy, bed, runnerCleanup, sessions, certification, bedFactsData?.services, { allowedCalls, responderServices, seats, scripts });
    if (!brief) { report.without_record++; continue; }
    await writeBriefCommands(directory, index, brief.words);
    await mkdir(join(directory, RECORDS_DIRECTORY), { recursive: true, mode: 0o700 });
    await writeFile(join(directory, RECORDS_DIRECTORY, `${index}.json`), Buffer.from(JSON.stringify(recompositionOf(item) ?? null, null, 2) + '\n'), { flag: 'w', mode: 0o600 });
    // The brief is the last of the three, and whole: a case that has one is not given another.
    await createFile(join(directory, 'briefs', `${index}.md`), brief.text);
    report.briefs++;
  }
  return report;
}

async function localCaseReturns(root: string, dir: string, autoid: string): Promise<{ rows: LocalCaseReturn[]; missing?: string }> {
  const base = resolve(root, dir);
  if (!isInsideRoot(base, root)) return { rows: [], missing: `Device output directory ${dir} is outside the work directory` };
  let index: unknown;
  try { index = JSON.parse(await readFile(join(base, 'index.json'), 'utf8')); } catch { return { rows: [], missing: `Cannot read ${join(dir, 'index.json')}` }; }
  const rows: LocalCaseReturn[] = [];
  const here = (name: unknown): string | null => (typeof name === 'string' && name && isInsideRoot(resolve(base, name), base) ? join(dir, name) : null);
  for (const job of isRecord(index) && Array.isArray(index.jobs) ? index.jobs.filter(isRecord) : []) {
    for (const row of Array.isArray(job.rows) ? job.rows.filter(isRecord) : []) {
      if (row.item !== autoid || typeof job.job !== 'string') continue;
      const sessions = (isRecord(row.sessions) ? Object.values(row.sessions) : []).map(here).filter((path): path is string => path !== null);
      let commands: number | null = null;
      for (const path of sessions) {
        const text = await readFile(resolve(root, path), 'utf8').catch(() => null);
        if (text !== null) commands = (commands ?? 0) + sessionCommandCount(text);
      }
      const logPath = here(row.log);
      // A pass that could not be read again (its plan was checked by another version of the pack) stays what the run ended with; one whose log shows a failure, or the reply of another command, does not.
      const verdict = row.runner_verdict === 'pass' && row.missing_fact !== undefined && row.pass_review === undefined && row.misread === undefined ? 'pass' : row.verdict;
      const logText = verdict === 'pass' && logPath ? await readFile(resolve(root, logPath), 'utf8').catch(() => null) : null;
      rows.push({
        job: job.job, plan_run: typeof job.plan_run === 'string' && job.plan_run ? job.plan_run : null, verdict: String(verdict ?? ''),
        ...(logText ? { step_commands: stepCommands(logText) } : {}),
        log: here(row.log), sessions, device_commands: commands,
        execution_refused: (Array.isArray(row.execution_refused) ? row.execution_refused.filter(isRecord) : []).map((refusal) => ({ command: String(refusal.command ?? ''), reply: Array.isArray(refusal.reply) ? refusal.reply.map(String) : [] })),
        syntax_rejected: (Array.isArray(row.syntax_rejected) ? row.syntax_rejected.filter(isRecord) : []).map((rejection) => ({ command: String(rejection.command ?? ''), ...(typeof rejection.token === 'string' && rejection.token ? { token: rejection.token } : {}) })),
      });
    }
  }
  return { rows };
}

export async function loadPriorDeviceHistory(directory: string, autoid: string, cwd: string = process.cwd()): Promise<PriorDeviceHistory> {
  let raw: string;
  try { raw = await readFile(join(directory, HISTORY_FILE), 'utf8'); } catch { return unavailableHistory(PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON); }
  let file: DeviceHistoryFile | null = null, older = false;
  try { const value: unknown = JSON.parse(raw); older = olderHistoryFile(value); file = parseDeviceHistory(value); } catch { file = null; }
  if (file === null && older) return unavailableHistory(`${HISTORY_FILE} in the run directory was written by an older pack version (legacy verdict terms) and is not read or converted; re-fetch prior test-execution returns with download-run --replace and continue.`);
  if (file === null) return unavailableHistory(`Cannot read ${HISTORY_FILE} in the run directory (not device-history@1).`);
  if (!autoid) return unavailableHistory('This test case has no autoid to match prior test-execution report rows.');
  const root = realpathSync(cwd);
  if (file.status !== 'fetched' && file.pending) {
    const kept = resolve(root, file.pending.shared, HISTORY_FILE);
    if (isInsideRoot(kept, root)) {
      try { const since = parseDeviceHistory(JSON.parse(await readFile(kept, 'utf8'))); if (since && !since.pending) file = since; } catch { }
    }
  }
  const held = new Map<string, { rows: LocalCaseReturn[]; missing?: string }>();
  for (const entry of file.returns) {
    held.set(entry.run, entry.dir === null
      ? { rows: [], missing: `${DEVICE_OUTPUT_NOT_LOCAL}${entry.reason ? `: ${entry.reason}` : ''}` }
      : await localCaseReturns(root, entry.dir, autoid));
  }
  return priorDeviceHistory(file, autoid, (run) => held.get(run) ?? { rows: [] }, PRIOR_DEVICE_HISTORY_UNAVAILABLE_REASON);
}

const VALID_MODES = new Set<CompileBriefMode>(['initial', 'rework_gate', 'rework_device', 'fidelity_fix']);

export interface WriteStructuredBriefsOptions {
  runDir: string;
  cwd?: string;
  round?: number;
  mode?: CompileBriefMode;
  priorPlans?: string;
  returns?: string;
  answers?: string;
  attributions?: string;
  briefOut?: string;
  caseFilter?: string;
}

export interface RunStructuredContext {
  directory: string;
  frozenItems?: unknown[];
  knowledge: BriefKnowledge;
  policy: BriefPolicy | null;
  runMeta: {
    run: string;
    product: string;
    version: string;
    build: string;
    exclusions: string[];
  };
  bedFactsData: BedFacts | null;
  triggerTypes: string[];
  failureMarkers: string[];
  /** What the rules of the executor say that it does by itself (RuntimeContract.facts). */
  executorFacts: string[];
  runnerCleanup: RunnerCleanup | null;
  sessions?: readonly ManagedSession[];
  certification?: Certification;
  allowedCalls?: readonly AllowedCall[];
  responderServices?: readonly ResponderService[];
  seats?: RuntimeProfile['seats'];
  scripts?: ScriptGuide | null;
  maxWaitSeconds?: number | null;
  late?: RunLate | null;
}

export interface StructuredBriefReport {
  directory: string;
  round: number;
  mode: CompileBriefMode;
  json_files: string[];
  md_files: string[];
  kept: number;
  without_record: number;
}

async function loadOptionalBoundSources(
  directory: string,
  bedHint: string | null,
): Promise<{
  bedFactsData: BedFacts | null;
  triggerTypes: string[];
  failureMarkers: string[];
  executorFacts: string[];
  runnerCleanup: RunnerCleanup | null;
  sessions?: readonly ManagedSession[];
  certification?: Certification;
  allowedCalls?: readonly AllowedCall[];
  responderServices?: readonly ResponderService[];
  seats?: RuntimeProfile['seats'];
  scripts?: ScriptGuide | null;
  maxWaitSeconds?: number | null;
}> {
  let rawSources: unknown;
  try {
    rawSources = parsed('sources.json', await readFile(join(directory, 'sources.json'), 'utf8'));
  } catch {
    return { bedFactsData: null, triggerTypes: [], failureMarkers: [], executorFacts: [], runnerCleanup: null };
  }
  if (!Array.isArray(rawSources)) return { bedFactsData: null, triggerTypes: [], failureMarkers: [], executorFacts: [], runnerCleanup: null };

  const root = realpathSync(directory);
  const readSlotJson = async (slot: string): Promise<unknown> => {
    const matching = rawSources.filter((v) => isRecord(v) && v.slot === slot);
    const row = matching[0];
    if (matching.length !== 1 || !isRecord(row) || typeof row.file !== 'string') return null;
    try {
      const target = resolve(root, row.file);
      if (!isInsideRoot(target, root) || !isInsideRoot(realpathSync(target), root)) return null;
      const bytes=await readFile(target);
      const digest=sha256(bytes);
      if (row.reference !== undefined && row.reference !== 'src:' + digest) return null;
      if (row.sha256 !== undefined && row.sha256 !== digest) return null;
      return boundDocument(bytes, digest);
    } catch {
      return null;
    }
  };

  const [invRaw, contractRaw, profileRaw] = await Promise.all([
    readSlotJson('inventory'),
    readSlotJson('contract'),
    readSlotJson('profile'),
  ]);

  const parsedInv = invRaw ? parseManifest(invRaw) : null;
  const beds = parsedInv?.ok ? parsedInv.beds : [];
  const parsedContract = contractRaw ? parseRuntimeContract(contractRaw) : null;
  const contract = parsedContract?.ok ? parsedContract.contract : null;
  const failureMarkers = contract?.failureMarkers?.lines ? [...contract.failureMarkers.lines] : [];

  const parsedProf = contract && profileRaw ? parseProfile(profileRaw, contract, beds) : null;
  const profile = parsedProf?.ok ? parsedProf.profile : null;
  const selectedBedName = profile?.bed ?? bedHint;
  const manifestBed = selectedBedName ? beds.find((b) => b.name === selectedBedName) ?? null : null;
  const triggerSet = triggerTypesOf(profile?.trigger_types);
  const bedFactsData = manifestBed ? bedFacts(manifestBed, triggerSet) : null;

  return {
    bedFactsData,
    triggerTypes: [...triggerSet].sort(),
    failureMarkers,
    executorFacts: contract?.facts ?? [],
    runnerCleanup: contract?.cleanup ?? null,
    sessions: profile?.execution_contexts,
    certification: profile?.certification,
    allowedCalls: profile?.allowed,
    responderServices: profile?.responder_services,
    seats: profile?.seats,
    scripts: contract && profile ? scriptGuide(contract, profile) : null,
    maxWaitSeconds: profile?.max_wait_seconds ?? null,
  };
}

/** The one thing an auditor is told of a run: what the rules of its executor say that it does by itself. */
export const executorFactsOf = async (directory: string): Promise<string[]> => (await loadOptionalBoundSources(directory, null)).executorFacts;

export async function loadRunStructuredContext(directory: string): Promise<RunStructuredContext | null> {
  const knowledge = await readKnowledge(directory);
  if (!knowledge) return null;

  const runRaw = parsed('run.json', await readFile(join(directory, 'run.json'), 'utf8'));
  const runRec = isRecord(runRaw) ? runRaw : {};
  const policy = policyOf(runRec.command_policy ?? null);
  const groups = Array.isArray(runRec.groups) ? runRec.groups.filter(isRecord) : [];
  const bedHint =
    groups.map((g) => (typeof g.bed === 'string' ? g.bed : isRecord(g.profile) && typeof g.profile.bed === 'string' ? g.profile.bed : null)).find((v) => v !== null) ?? null;

  const { bedFactsData, triggerTypes, failureMarkers, executorFacts, runnerCleanup, sessions, certification, allowedCalls, responderServices, seats, scripts, maxWaitSeconds } = await loadOptionalBoundSources(directory, bedHint);
  const params = isRecord(runRec.parameters) ? runRec.parameters : {};
  const exclusions = Array.isArray(params.exclude) ? params.exclude.filter((v): v is string => typeof v === 'string') : [];
  const runMeta = {
    run: typeof runRec.run === 'string' ? runRec.run : '',
    product: typeof runRec.product === 'string' ? runRec.product : '',
    version: typeof runRec.version === 'string' ? runRec.version : '',
    build: typeof runRec.build === 'string' ? runRec.build : '',
    exclusions,
  };

  const runKnowledge: BriefKnowledge = Array.isArray(runRec.value_domains)
    ? { ...knowledge, valueDomains: runRec.value_domains }
    : knowledge;

  return {
    directory,
    ...(Array.isArray(runRec.items) ? { frozenItems: runRec.items } : {}),
    knowledge: runKnowledge,
    policy,
    runMeta,
    late: readLateFile(directory, runMeta.run || undefined),
    bedFactsData,
    triggerTypes,
    failureMarkers, executorFacts,
    runnerCleanup, sessions, certification, allowedCalls, responderServices, seats, scripts, maxWaitSeconds,
  };
}

export async function loadPlumbCandidates(
  directory: string,
  index: string,
  expectedItemId?: string,
): Promise<PlumbBriefCandidates | undefined> {
  const root = realpathSync(directory);
  const stems = [...new Set([index, index.padStart(2, '0'), ...( /^\d+$/.test(index) ? [String(Number(index))] : [])])];
  for (const stem of stems) {
    const rel = join('plumb', 'cmd_candidates', `${stem}.json`);
    const target = resolve(root, rel);
    if (!isInsideRoot(target, root)) continue;
    const st = await lstat(target).catch(() => null);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    try {
      const raw = parsed(rel, await readFile(target, 'utf8'));
      if (
        !isRecord(raw)
        || raw.schema !== 'plumb-cmd-candidates@1'
        || (raw.status !== 'unconfirmed' && raw.status !== '未确认')
        || (raw.decided_by !== 'model' && raw.decided_by !== '模型')
        || !Array.isArray(raw.steps)
      ) {
        continue;
      }
      if (expectedItemId && typeof raw.item === 'string' && raw.item !== expectedItemId) continue;
      const steps: PlumbBriefCandidateStep[] = raw.steps.filter(isRecord).map((s) => ({
        step_index: typeof s.step_index === 'number' ? s.step_index : 0,
        step_text: typeof s.step_text === 'string' ? s.step_text : '',
        recalled_count: typeof s.recalled_count === 'number' ? s.recalled_count : 0,
        selected: isRecord(s.selected) && typeof s.selected.command === 'string' && typeof s.selected.path === 'string'
          ? {
              command: s.selected.command,
              path: s.selected.path,
              definition: typeof s.selected.definition === 'string' ? s.selected.definition : '',
            }
          : null,
        none_selected: s.none_selected === true,
        review_required: s.review_required === true,
        rejected: s.rejected === true,
        ...(typeof s.note === 'string' && s.note ? { note: s.note } : {}),
        candidates: Array.isArray(s.candidates)
          ? s.candidates
              .filter(isRecord)
              .filter((c) => typeof c.command === 'string' && typeof c.path === 'string')
              .map((c) => ({
                command: String(c.command),
                path: String(c.path),
                summary: typeof c.summary === 'string' ? c.summary : '',
              }))
          : [],
      }));
      return {
        status: 'unconfirmed',
        decided_by: 'model',
        model_version: typeof raw.model_version === 'string' ? raw.model_version : null,
        source_file: rel,
        steps,
      };
    } catch {
      continue;
    }
  }
  return undefined;
}

export function buildSingleCaseStructuredBrief(params: {
  ctx: RunStructuredContext;
  item: unknown;
  index: string;
  round: number;
  /** The last round this case may have, where its compile went on under a new pack: rounds of the earlier pack are behind it. */
  roundLimit?: number;
  mode?: CompileBriefMode;
  targetPlanPath?: string;
  planExists?: boolean;
  priorRounds?: readonly PriorRoundRecord[];
  unrecordedAttribution?: PriorAttributionItem | null;
  scopeText?: string;
  plumbCandidates?: PlumbBriefCandidates;
  priorDeviceHistory?: PriorDeviceHistory;
}): CompileBriefV1 | null {
  const mode: CompileBriefMode = params.mode ?? (params.round > 1 ? 'rework_device' : 'initial');
  const item = withLate(params.item, params.ctx.late);
  const ids = buildCaseIdSet('', item);
  const itemFields = isRecord(item) && isRecord(item.fields) ? item.fields : {};
  const target = typeof itemFields.autoid === 'string' ? itemFields.autoid : isRecord(item) ? String(item.id) : '';
  return buildCompileBrief({
    item,
    index: params.index,
    knowledge: params.ctx.knowledge,
    policy: params.ctx.policy,
    runMeta: params.ctx.runMeta,
    bedFacts: params.ctx.bedFactsData,
    triggerTypes: params.ctx.triggerTypes,
    executionFailureMarkers: params.ctx.failureMarkers,
    scripts: params.ctx.scripts,
    maxWaitSeconds: params.ctx.maxWaitSeconds,
    ...(params.scopeText === undefined ? {} : {scopeRulings: extractScopeUserRulings(params.scopeText, ids, target)}),
    runnerCleanup: params.ctx.runnerCleanup,
    sessions: params.ctx.sessions, certification: params.ctx.certification,
    allowedCalls: params.ctx.allowedCalls, responderServices: params.ctx.responderServices, seats: params.ctx.seats,
    round: params.round,
    ...(params.roundLimit === undefined ? {} : { attemptLimit: params.roundLimit }),
    mode,
    ...(params.targetPlanPath !== undefined ? { targetPlanPath: params.targetPlanPath } : {}),
    ...(params.planExists !== undefined ? { planExists: params.planExists } : {}),
    ...(params.priorRounds ? { priorRounds: params.priorRounds } : {}),
    ...(params.unrecordedAttribution ? { unrecordedAttribution: params.unrecordedAttribution } : {}),
    ...(params.plumbCandidates ? { plumbCandidates: params.plumbCandidates } : {}),
    ...(params.priorDeviceHistory ? { priorDeviceHistory: params.priorDeviceHistory } : {}),
  });
}

export async function writeStructuredBriefs(options: WriteStructuredBriefsOptions): Promise<StructuredBriefReport> {
  const cwd = resolveCwdRoots(options.cwd);
  const runResolved = resolveRunDirectory(options.runDir, cwd);
  const directory = runResolved.canonical;
  const ctx = await loadRunStructuredContext(directory);
  if (!ctx) {
    throw new CallFailure("not_found", 'knowledge/nodes.jsonl is missing in the run directory; cannot generate structured authoring brief', "Download the run knowledge root to knowledge/nodes.jsonl, then retry");
  }

  const round = options.round ?? 1;
  if (!Number.isInteger(round) || round < 1) {
    throw new CallFailure("invalid_parameters", `--round expects a positive integer (got ${round})`, "Set --round to an integer >= 1; omit prior history on round 1");
  }
  const mode: CompileBriefMode = options.mode ?? (round > 1 ? 'rework_device' : 'initial');
  if (!VALID_MODES.has(mode)) {
    throw new CallFailure("invalid_parameters", '--mode expects initial|rework_gate|rework_device|fidelity_fix', "Set --mode to initial, rework_gate, rework_device, or fidelity_fix");
  }

  const outRel = options.briefOut ? resolveInsideCwd(cwd, options.briefOut, '--brief-out').relative : join(runResolved.relative, 'briefs');
  const outDir = resolveInsideCwd(cwd, outRel, '--brief-out').canonical;
  await mkdir(outDir, { recursive: true, mode: 0o700 });
  const existing = new Set(await readdir(outDir).catch(() => [] as string[]));

  const report: StructuredBriefReport = {
    directory: outDir,
    round,
    mode,
    json_files: [],
    md_files: [],
    kept: 0,
    without_record: 0,
  };

  let scopeText: string | undefined;
  const scopeInfo = await lstat(join(cwd.canonical, 'scope.md')).catch((error: NodeJS.ErrnoException) => {if (error.code === 'ENOENT') return null; throw error;});
  if (scopeInfo) {
    const scope = resolveExistingFileInsideCwd(cwd, 'scope.md', '--scope');
    const bytes = await readFile(scope.canonical);
    if (bytes.length > 16_384 || bytes.includes(0)) throw new CallFailure('invalid_parameters', 'scope.md exceeds 16384 bytes or contains NUL bytes', 'Provide valid user verbatim scope within the size limit and retry');
    try {scopeText = new TextDecoder('utf-8',{fatal:true}).decode(bytes);} catch {throw new CallFailure('invalid_parameters', 'scope.md is not valid UTF-8', 'Restore valid UTF-8 scope.md and retry');}
  }

  const caseFilter = options.caseFilter?.trim();
  for (const name of (await readdir(join(directory, 'items'))).filter((value) => /^\d+\.json$/.test(value)).sort()) {
    const index = name.slice(0, -'.json'.length);
    const raw = parsed(`items/${name}`, await readFile(join(directory, 'items', name), 'utf8'));
    checkFrozenItem(ctx.frozenItems, raw, `items/${name}`);
    const item = withLate(raw, ctx.late);
    const caseIds = buildCaseIdSet('', item);
    if (caseFilter && index !== caseFilter && !caseIds.has(caseFilter)) {
      continue;
    }

    let priorRounds: PriorRoundRecord[] = [];
    let unrecordedAttribution: PriorAttributionItem | null = null;
    const hasPriorInput =
      options.priorPlans !== undefined
      || options.returns !== undefined
      || options.answers !== undefined
      || options.attributions !== undefined;

    if (round >= 2 && hasPriorInput) {
      const loaded = await loadCasePriorRounds({
        cwd,
        round,
        caseIds,
        priorPlansArg: options.priorPlans,
        priorReturnsArg: options.returns,
        priorAnswersArg: options.answers,
        priorNotesArg: options.attributions,
        markers: ctx.failureMarkers,
      });
      priorRounds = loaded.rounds;
      unrecordedAttribution = loaded.unrecordedAttribution;
    }

    const itemId = isRecord(item) && typeof item.id === 'string' ? item.id : undefined;
    const plumbCandidates = await loadPlumbCandidates(runResolved.canonical, index, itemId);
    const itemFields = isRecord(item) && isRecord(item.fields) ? item.fields : {};
    const priorDeviceHistory = await loadPriorDeviceHistory(directory, typeof itemFields.autoid === 'string' ? itemFields.autoid : '', cwd.canonical);
    const compiled = buildSingleCaseStructuredBrief({
      priorDeviceHistory,
      ...(scopeText === undefined ? {} : {scopeText}),
      ctx,
      item,
      index,
      round,
      mode,
      priorRounds,
      unrecordedAttribution,
      ...(plumbCandidates ? { plumbCandidates } : {}),
    });
    if (!compiled) {
      report.without_record++;
      continue;
    }

    const jsonName = `${index}.round-${round}.json`;
    const mdName = `${index}.round-${round}.md`;
    if (existing.has(jsonName) || existing.has(mdName)) {
      report.kept++;
      continue;
    }

    await writeFile(join(outDir, jsonName), Buffer.from(JSON.stringify(compiled, null, 2) + '\n'), { flag: 'wx', mode: 0o600 });
    await writeFile(join(outDir, mdName), Buffer.from(renderCompileBriefMd(compiled)), { flag: 'wx', mode: 0o600 });
    report.json_files.push(join(outDir, jsonName));
    report.md_files.push(join(outDir, mdName));
  }

  return report;
}
