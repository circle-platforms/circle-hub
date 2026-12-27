import { beforeThisCompile, deviceSaid, RUNS_FILE, runsListed, runsOfCase } from '../functions/device-said.ts';
import { strings } from '../functions/plan-fault.ts';
import { HOST_READS_DIRECTORY, printedFor } from '../functions/device-read-lines.ts';
import { HOSTS_LEFT_FILE, keptLeft, leftForModels } from '../functions/host-left.ts';
import { codeDigest, frozenConfig, loadRunObjects } from './check-plan.ts';
import { keptRuns } from '../functions/device-runs.ts';
import { planRunsTold, runsOfThisPlan } from '../functions/same-plan.ts';
import { stepsOf } from '../functions/last-round.ts';
import { askedOf, outputTrial, pastRunsOf } from '../functions/output-trial.ts';
import { readSlots } from '../functions/slots.ts';
import { planDataOf } from '../functions/subject.ts';
import { makeFailurePacket, type FailurePacketBuilt } from './failure-packet-inputs.ts';
import { renderAnalystTask, renderPlanFaultTask, type AnalystTaskInput, type TextFile } from '../functions/analyst-task.ts';
import { WHAT_STAYS_ON_A_HOST } from '../functions/failure-packet.ts';
import { elsewhereLines } from '../functions/manual-elsewhere.ts';
import { documentLines, manualParts, specificationLine, specificationSection, specificationsOf } from '../functions/specification.ts';
import { isManualFile, manualFolder, sectionPlaces } from '../functions/manual-folder.ts';
import { fidelityScope } from '../functions/fidelity.ts';
import { branchNoteLines, branchNotesOf, saidOfLines } from '../functions/branch-notes.ts';
import { withScopeUserRulings } from '../functions/authoring-brief.ts';
import { formatClientCallError } from '../functions/client-cli.ts';
import { documentsOf } from '../functions/recompose-task.ts';
import { CallFailure } from '../functions/text.ts';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPILE_BRIEF_SCHEMA,
  validateCompileBrief,
  carriedOver,
  isGlobalOnlyInBrief,
  seenBy,
  commandPath,
  policyOf,
  extractOriginalAtoms,
  type BriefKnowledge,
  type CompileBriefV1,
} from '../functions/authoring-brief.ts';
import { buildCaseIdSet, type PriorAttributionItem } from '../functions/rework-history.ts';
import { checkFrozenItem, recompositionRecordOf, withLate } from '../functions/late.ts';
import { detectCaseHeadingMarkers, escapeRegExp, extractScopeUserRulings } from '../functions/scope.ts';
import {
  renderTaskBrief,
  resolveSubagentRole,
  subagentTypeFor,
  type ResolvedRoleReference,
  siblingSkillDir,
  sizeWords,
  type SubagentRoleSpec,
} from '../functions/subagent-roles.ts';
import { isRecord, parseCliOptions } from '../functions/text.ts';
import {
  buildSingleCaseStructuredBrief,
  loadPriorDeviceHistory,
  executorFactsOf,
  loadRunStructuredContext,
  type RunStructuredContext,
} from './authoring-brief.ts';
import { checksOfRun } from '../functions/plan-ir.ts';
import { shortReference } from '../functions/plan-defaults.ts';
import type { RefusedPass } from '../functions/last-round.ts';
import { hostShellOf } from '../functions/profile.ts';
import { renderWriterTask, writerTools } from '../functions/writer-task.ts';
import { loadCasePriorRounds } from './rework-inputs.ts';
import { parsedPlanFile } from './submit-plans.ts';
import { askedCommands, heldPlan, hostReads, logOf, sessionsOf } from './writer-task-inputs.ts';
import {
  isInsideRoot,
  resolveCwdRoots,
  resolveExistingDirInsideCwd,
  resolveExistingFileInsideCwd,
  resolveInsideCwd,
  resolveRunDirectory,
  type ResolvedCwd,
} from './workspace-path.ts';

export const TASK_OPTIONS: Record<string, boolean> = {
  role: true,
  case: false,
  brief: false,
  out: false,
  'task-file': false,
  batch: false,
  'task-dir': false,
  'out-dir': false,
  scope: false,
  note: false,
  round: false,
  'round-limit': false,
  run: false,
  rules: false,
  'device-reads': false,
  'brief-json': false,
  item: false,
  'prior-plans': false,
  'prior-returns': false,
  'prior-answers': false,
  'prior-notes': false,
  booking: false,
  inventory: false,
  bed: false,
  given: false,
  held: false,
  'refused-pass': false,
};
const USAGE =
  "node <skill dir>/tools/task-brief.ts --role '<recompose|write|fidelity|attribution|plan-fault>' --case <case or scope> --brief <brief or input path> --out <output file> --task-file <task file> [--scope <scope file>] [--note '<note>'] [--round <round>] [--round-limit <last round>] [--run <run dir>] [--rules <run dir>] [--device-reads <dir>] [--item <item json>] [--brief-json <brief json>] [--prior-plans <paths...>] [--prior-returns <dirs...>] [--prior-answers <paths...>] [--prior-notes <paths...>] [--given '<lines of reference>'] [--held <passed|ran|silent|new>] | --batch <batch manifest or audit dir> --task-dir <audit task dir>";
const DEFAULT_SCOPE = 'scope.md';
const MAX_SCOPE_BYTES = 16_384;
export const VERBATIM_LINE_DISCLOSURE_THRESHOLD = 1_800;
const MAX_DISCLOSED_LONG_LINES = 50;
const DEFAULT_PACK_ROOT = realpathSync(resolve(fileURLToPath(new URL('..', import.meta.url))));
const FIDELITY_BLIND_ERROR = 'fidelity-auditor runs blind: --brief-json, --run, and --prior-* are disallowed';
const RETRY_NEXT = 'Check role, workspace paths, and options, then retry task-brief.ts';

export interface BuildTaskBriefOptions {
  role: string;
  caseRef: string;
  briefPath: string;
  outPath: string;
  scopePath?: string;
  note?: string;
  round?: number | string;
  runDir?: string;
  /** For an auditor, who is told nothing else of it: the run of the plan, whose executor may say in its rules what it does by itself. */
  rulesDir?: string;
  /** For an auditor: the folder of what the program and the writers read of the device. */
  deviceReadsDir?: string;
  briefJsonPath?: string;
  itemPath?: string;
  priorPlans?: string;
  priorReturns?: string;
  priorAnswers?: string;
  priorNotes?: string;
  roundLimit?: string;
  booking?: string;
  inventory?: string;
  bed?: string;
  /** What else the writer of a plan can read, a line each: plans that passed, reads of the device. */
  given?: string;
  /** What became of the plan in the output file (HeldPlan.was): passed, ran, silent or new. */
  held?: string;
  /** Why a plan that had passed came back to a writer (RefusedPass), as JSON. */
  refusedPass?: string;
  cwd?: string;
  packRoot?: string;
}

export interface WriteTaskBriefOptions extends BuildTaskBriefOptions {
  taskFilePath: string;
}

export interface LongBriefLine {
  line: number;
  length: number;
}

export interface WriteTaskBriefResult {
  taskFile: string;
  lineCount: number;
  byteCount: number;
  longLines: LongBriefLine[];
  brief: string;
  dispatchPrompt: string;
}

function parseRoundNumber(raw: number | string | undefined): number {
  if (raw === undefined) return 1;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1) {
      throw new CallFailure('invalid_parameters', `--round expects a positive integer (got ${raw})`, RETRY_NEXT);
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^[1-9][0-9]{0,2}$/.test(trimmed)) {
    throw new CallFailure('invalid_parameters', `--round expects a positive integer (got ${raw})`, RETRY_NEXT);
  }
  return Number(trimmed);
}

function hasMeaningfulScopeText(lines: readonly string[]): boolean {
  return lines.some((line) => {
    const t = line.trim();
    return t.length > 0 && !/^#{1,6}(?:\s|$)/.test(t);
  });
}

export function extractCaseScopeText(
  scopeText: string,
  caseRef: string,
  caseIds: ReadonlySet<string>,
  options: { allowAll?: boolean; scopeRelative?: string } = {},
): string {
  const normalized = scopeText.replace(/\r\n/g, '\n');
  if (options.allowAll) return normalized;

  const lines = normalized.split('\n');
  interface ScopeSection {
    headingDepth: number;
    caseTokens: string[];
    lines: string[];
  }
  const sections: ScopeSection[] = [];
  let current: ScopeSection = { headingDepth: 0, caseTokens: [], lines: [] };
  let sawCaseSection = false;

  const isGlobalHeading = (text: string): boolean => /^(?:全局|通用|整体|测试范围|使用者原话|用户原话|Global|General|Overall|Test scope|User verbatim)/i.test(text.trim());

  const matchesCaseSet = (tokens: readonly string[], headingText: string): boolean => {
    for (const tok of tokens) {
      if (caseIds.has(tok)) return true;
    }
    for (const id of caseIds) {
      if (id.length >= 2 && new RegExp(`(?:^|[\\s（(\\[：:、/])${escapeRegExp(id)}(?:$|[\\s）)\\]：:、/])`).test(headingText)) {
        return true;
      }
    }
    return false;
  };

  for (const line of lines) {
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const depth = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      const detected = isGlobalHeading(headingText) ? [] : detectCaseHeadingMarkers(headingText);
      const explicitMatch = detected.length > 0 || matchesCaseSet([], headingText);
      const isCaseHeader = !isGlobalHeading(headingText) && (detected.length > 0 || matchesCaseSet(detected, headingText));

      if (current.caseTokens.length > 0 && depth > current.headingDepth && !isCaseHeader) {
        current.lines.push(line);
        continue;
      }

      if (current.lines.length > 0) sections.push(current);
      if (isCaseHeader || explicitMatch) {
        sawCaseSection = true;
        const matchedTokens = detected.length > 0
          ? detected
          : [...caseIds].filter((id) => headingText.includes(id));
        current = { headingDepth: depth, caseTokens: matchedTokens, lines: [line] };
      } else {
        current = { headingDepth: depth, caseTokens: [], lines: [line] };
      }
      continue;
    }
    current.lines.push(line);
  }
  if (current.lines.length > 0) sections.push(current);

  if (!sawCaseSection) {
    return normalized;
  }

  const kept: string[] = [];
  let keptCaseSections = 0;
  for (const sec of sections) {
    if (sec.caseTokens.length === 0) {
      kept.push(...sec.lines);
    } else if (sec.caseTokens.some((tok) => caseIds.has(tok))) {
      keptCaseSections++;
      kept.push(...sec.lines);
    }
  }

  if (!hasMeaningfulScopeText(kept)) {
    const label = options.scopeRelative ?? DEFAULT_SCOPE;
    throw new CallFailure('invalid_parameters', `Scope file ${label} is split by case, with no section for ${caseRef} or global text (matched ${keptCaseSections} case section(s))`, RETRY_NEXT);
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

function readVerifiedScopeText(scopeBytes: Buffer, scopeRelative: string): string {
  if (scopeBytes.byteLength > MAX_SCOPE_BYTES) {
    throw new CallFailure('invalid_parameters', `Scope file ${scopeRelative} exceeds ${MAX_SCOPE_BYTES} bytes (got ${scopeBytes.byteLength}); trim to user verbatim scope`, RETRY_NEXT);
  }
  if (scopeBytes.includes(0)) {
    throw new CallFailure('invalid_parameters', `Scope file ${scopeRelative} contains NUL bytes and is not valid UTF-8 text; rewrite as plain text`, RETRY_NEXT);
  }
  const text = scopeBytes.toString('utf8');
  const meaningful = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^#{1,6}(?:\s|$)/.test(line));
  if (!meaningful.length) {
    throw new CallFailure('invalid_parameters', `Scope file ${scopeRelative} is empty or headings-only; write user verbatim scope first`, RETRY_NEXT);
  }
  return text;
}

function resolveRelativeTarget(cwdRoot: ReturnType<typeof resolveCwdRoots>, value: string, flag: string, hint: string): string {
  const resolved = resolveInsideCwd(cwdRoot, value, flag, hint);
  if (resolved.relative === '.') {
    throw new CallFailure('invalid_parameters', `${flag} requires a file or subpath inside the work directory (${hint})`, RETRY_NEXT);
  }
  return resolved.relative;
}

type ResolvedRoleSpec = NonNullable<ReturnType<typeof resolveSubagentRole>>;

/** The roles whose task is about one run of a case on the devices: `--brief` is its log, or the folder of its returns. */
const aboutRun = (key: ResolvedRoleSpec['key']): boolean => key === 'attribute' || key === 'fault';
async function assertExistingBriefPath(
  cwd: ReturnType<typeof resolveCwdRoots>,
  briefRelative: string,
  roleKey: ResolvedRoleSpec['key'],
): Promise<void> {
  const resolved = resolveInsideCwd(cwd, briefRelative, '--brief');
  let stat: Awaited<ReturnType<typeof lstat>>;
  try {
    stat = await lstat(resolved.canonical);
  } catch {
    const parentRel = dirname(resolved.relative);
    const parentCanonical = dirname(resolved.canonical);
    let entries: string[] | null = null;
    try {
      entries = (await readdir(parentCanonical)).filter((name) => !name.startsWith('.')).sort();
    } catch {
      entries = null;
    }
    const kindLabel = aboutRun(roleKey) ? 'path' : 'file';
    if (entries !== null) {
      const listing = entries.length
        ? entries.slice(0, 10).join(', ') + (entries.length > 10 ? ` (+${entries.length - 10} more, ${entries.length} total)` : '')
        : 'empty directory';
      throw new CallFailure('not_found', `--brief ${kindLabel} not found: ${briefRelative} (${parentRel} contains: ${listing}). Wait for prior generation and check exact filenames (e.g. 0.md when <10 cases)`, RETRY_NEXT);
    }
    throw new CallFailure('not_found', `--brief ${kindLabel} not found: ${briefRelative} (directory ${parentRel} does not exist yet). Run download-run / fidelity-brief / download-returns first`, RETRY_NEXT);
  }
  if (stat.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `--brief path ${briefRelative} cannot be a symlink`, RETRY_NEXT);
  }
  if (stat.isDirectory()) {
    if (!aboutRun(roleKey)) {
      throw new CallFailure('invalid_parameters', `--brief path ${briefRelative} is a directory; pass a file path (e.g. briefs/0.md)`, RETRY_NEXT);
    }
    resolveExistingDirInsideCwd(cwd, briefRelative, '--brief');
    return;
  }
  resolveExistingFileInsideCwd(cwd, briefRelative, '--brief');
}

async function assertValidOutPath(
  cwd: ReturnType<typeof resolveCwdRoots>,
  outRelative: string,
  role: ResolvedRoleSpec,
): Promise<void> {
  const resolved = resolveInsideCwd(cwd, outRelative, '--out');
  const existing = await lstat(resolved.canonical).catch(() => null);
  if (existing?.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `--out path ${outRelative} cannot be a symlink`, RETRY_NEXT);
  }
  if (existing?.isDirectory()) {
    throw new CallFailure('invalid_parameters', `--out points to existing directory ${outRelative}; pass a file path (e.g. plans/0.json)`, RETRY_NEXT);
  }
  if ((role.key === 'recompose' || role.key === 'plan' || role.key === 'fidelity') && !outRelative.endsWith('.json')) {
    throw new CallFailure('invalid_parameters', `--out for ${role.stageName} requires a .json file path (got ${outRelative}, e.g. plans/0.json)`, RETRY_NEXT);
  }
}

async function maybeReadSiblingItem(
  cwd: ResolvedCwd,
  briefRelative: string,
  itemPathArg: string | undefined,
  caseRef: string,
  runDirArg?: string,
): Promise<{ item: unknown; caseIds: Set<string> }> {
  const baseIds = buildCaseIdSet(caseRef);
  if (itemPathArg !== undefined) {
    const resolved = resolveExistingFileInsideCwd(cwd, itemPathArg, '--item');
    const item = parsedPlanFile(resolved.relative, await readFile(resolved.canonical));
    const itemIds = buildCaseIdSet('', item);
    if (itemIds.size > 0 && ![...baseIds].some((id) => itemIds.has(id))) {
      throw new CallFailure('invalid_parameters', `--item ${resolved.relative} does not belong to case ${caseRef}`, RETRY_NEXT);
    }
    return { item, caseIds: buildCaseIdSet(caseRef, item) };
  }

  const idxMatch = /^(\d+)(?:\.round-\d+)?\.(?:md|json)$/.exec(basename(briefRelative));
  const parentDir = dirname(briefRelative);
  if (idxMatch && (basename(parentDir) === 'briefs' || basename(parentDir) === 'items')) {
    const runDir = dirname(parentDir);
    const candidateRel = join(runDir, 'items', `${idxMatch[1]}.json`);
    try {
      const resolved = resolveExistingFileInsideCwd(cwd, candidateRel, 'items');
      const item = parsedPlanFile(resolved.relative, await readFile(resolved.canonical));
      const itemIds = buildCaseIdSet('', item);
      if ([...baseIds].some((id) => itemIds.has(id))) {
        return { item, caseIds: buildCaseIdSet(caseRef, item) };
      }
    } catch {
    }
  }
  if (runDirArg !== undefined) {
    const runDir = resolveRunDirectory(runDirArg, cwd);
    const names = await readdir(join(runDir.canonical, 'items')).catch(() => [] as string[]);
    const matches: unknown[] = [];
    for (const name of names.filter((value) => /^\d+\.json$/.test(value)).sort()) {
      try {
        const resolved = resolveExistingFileInsideCwd(cwd, join(runDir.relative, 'items', name), 'items');
        const item = parsedPlanFile(resolved.relative, await readFile(resolved.canonical));
        if ([...baseIds].some((id) => buildCaseIdSet('', item).has(id))) matches.push(item);
      } catch {
      }
    }
    if (matches.length === 1) return { item: matches[0], caseIds: buildCaseIdSet(caseRef, matches[0]) };
  }
  return { item: undefined, caseIds: baseIds };
}

async function loadValidatedCompileBrief(
  cwd: ResolvedCwd,
  briefJsonArg: string,
  caseIds: ReadonlySet<string>,
  expectedItem?: unknown,
): Promise<CompileBriefV1> {
  const resolved = resolveExistingFileInsideCwd(cwd, briefJsonArg, '--brief-json');
  const raw = parsedPlanFile(resolved.relative, await readFile(resolved.canonical));
  if (!isRecord(raw) || raw.schema !== COMPILE_BRIEF_SCHEMA) {
    throw new CallFailure('invalid_parameters', `${resolved.relative} is not a ${COMPILE_BRIEF_SCHEMA} structured brief`, RETRY_NEXT);
  }
  const checked = validateCompileBrief(raw, expectedItem);
  if (!checked.ok) {
    throw new CallFailure('invalid_parameters', `Structured brief ${resolved.relative} failed validation: ${checked.problems.join('; ')}`, RETRY_NEXT);
  }
  const brief = raw as unknown as CompileBriefV1;
  const briefIds = [brief.identity.item_id, brief.identity.autoid].filter((v) => v.length > 0);
  if (caseIds.size > 0 && briefIds.length > 0 && !briefIds.some((id) => caseIds.has(id))) {
    throw new CallFailure('invalid_parameters', `Structured brief ${resolved.relative} belongs to case ${briefIds[0]}, not --case`, RETRY_NEXT);
  }
  return brief;
}

function inferItemIndex(
  briefRelative: string,
  itemPathArg: string | undefined,
  siblingItem: unknown,
): string {
  const fromBrief = /^(\d+)(?:\.round-\d+)?\.(?:md|json)$/.exec(basename(briefRelative));
  if (fromBrief) return fromBrief[1];
  if (itemPathArg) {
    const fromItem = /^(\d+)\.json$/.exec(basename(itemPathArg));
    if (fromItem) return fromItem[1];
  }
  if (isRecord(siblingItem) && typeof siblingItem.index === 'string' && siblingItem.index.trim()) {
    return siblingItem.index.trim();
  }
  return '01';
}

async function resolveOptionalRunContext(cwd: ResolvedCwd, options: BuildTaskBriefOptions, briefRelative: string): Promise<RunStructuredContext | null> {
  if (options.runDir !== undefined) {
    const resolved = resolveRunDirectory(options.runDir, cwd), ctx = await loadRunStructuredContext(resolved.canonical);
    if (!ctx) throw new CallFailure('not_found', `--run directory ${resolved.relative} is missing knowledge/nodes.jsonl; cannot load structured brief context`, RETRY_NEXT);
    return ctx;
  }
  const candidateDirs: string[] = [], briefParent = dirname(briefRelative);
  if (basename(briefParent) === 'briefs') candidateDirs.push(dirname(briefParent));
  if (options.itemPath !== undefined) {
    const itemParent = dirname(resolveInsideCwd(cwd, options.itemPath, '--item').relative);
    if (basename(itemParent) === 'items') candidateDirs.push(dirname(itemParent));
  }
  for (const relDir of candidateDirs) { try { const ctx = await loadRunStructuredContext(resolveRunDirectory(relDir, cwd).canonical); if (ctx) return ctx; } catch { } }
  return null;
}

const RUN_ID_RE = /^run_[a-z0-9]+$/;
const safeCliText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && !/[\r\n\0'"]/.test(value);

async function readLocalJsonInsideCwd(cwd: ResolvedCwd, fullPath: string): Promise<Record<string, unknown> | null> {
  if (!isInsideRoot(fullPath, cwd.canonical)) return null;
  const st = await lstat(fullPath).catch(() => null);
  if (!st || !st.isFile() || st.isSymbolicLink()) return null;
  try {
    const parsed: unknown = JSON.parse(await readFile(fullPath, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function resolveHostReadConfig(
  cwd: ResolvedCwd,
  options: BuildTaskBriefOptions,
  irRunDir: string | undefined,
  compileBrief: CompileBriefV1 | undefined,
): Promise<{ booking: string; inventory: string; bed?: string } | undefined> {
  let booking = safeCliText(options.booking) ? options.booking.trim() : undefined;
  let inventory = safeCliText(options.inventory) ? options.inventory.trim() : undefined;
  let bed = safeCliText(options.bed) ? options.bed.trim() : undefined;

  const openCandidates: string[] = [];
  if (irRunDir) openCandidates.push(join(dirname(irRunDir), 'open-compile.json'));
  const rootOpen = join(cwd.canonical, 'open-compile.json');
  if (!openCandidates.includes(rootOpen)) openCandidates.push(rootOpen);

  for (const candidate of openCandidates) {
    const open = await readLocalJsonInsideCwd(cwd, candidate);
    if (!open) continue;
    if (!booking && safeCliText(open.booking) && RUN_ID_RE.test(open.booking.trim())) booking = open.booking.trim();
    if (!inventory && safeCliText(open.inventory)) inventory = open.inventory.trim();
    if (!bed && safeCliText(open.bed)) bed = open.bed.trim();
  }

  if (irRunDir && (!booking || !inventory || !bed)) {
    const runMeta = await readLocalJsonInsideCwd(cwd, join(irRunDir, 'run.json'));
    if (runMeta) {
      if (!booking) {
        const direct = safeCliText(runMeta.booking) && RUN_ID_RE.test(runMeta.booking.trim()) ? runMeta.booking.trim()
          : safeCliText(runMeta.predecessor) && RUN_ID_RE.test(runMeta.predecessor.trim()) ? runMeta.predecessor.trim()
          : undefined;
        if (direct) booking = direct;
      }
      if (!inventory && Array.isArray(runMeta.sources)) {
        const inv = runMeta.sources.find((s): s is Record<string, unknown> => isRecord(s) && s.slot === 'inventory');
        if (inv && safeCliText(inv.external)) inventory = inv.external.trim();
      }
      if (!bed && Array.isArray(runMeta.groups)) {
        for (const group of runMeta.groups) {
          if (!isRecord(group)) continue;
          const candidateBed = safeCliText(group.bed) ? group.bed.trim()
            : isRecord(group.profile) && safeCliText(group.profile.bed) ? group.profile.bed.trim()
            : undefined;
          if (candidateBed) { bed = candidateBed; break; }
        }
      }
    }
    if (!bed) {
      const profile = await readLocalJsonInsideCwd(cwd, join(irRunDir, 'sources', 'profile.json'));
      if (profile && safeCliText(profile.bed)) bed = profile.bed.trim();
    }
  }
  if (!bed && safeCliText(compileBrief?.materials.bed_facts.bed_name)) {
    bed = compileBrief!.materials.bed_facts.bed_name.trim();
  }
  if (!booking || !RUN_ID_RE.test(booking) || !inventory) return undefined;
  return { booking, inventory, ...(bed ? { bed } : {}) };
}

async function readVerifiedRoleReferences(packReal: string, role: SubagentRoleSpec): Promise<ResolvedRoleReference[]> {
  const resolved: ResolvedRoleReference[] = [];
  for (const ref of role.referenceFiles) {
    const fullPath = join(ref.skill === undefined ? packReal : siblingSkillDir(packReal, ref.skill), ref.relPath), st = await lstat(fullPath).catch(() => null);
    if (!st || !st.isFile() || st.isSymbolicLink()) throw new Error(`Missing skill reference file ${ref.relPath} (at ${fullPath}); reinstall or check the skill directory`);
    await readFile(fullPath, 'utf8');
    resolved.push({ label: ref.label, relPath: ref.relPath, fullPath, size: st.size });
  }
  return resolved;
}

/**
 * What the plan that ran asks of a device output, tried on the outputs of the compile, in the words of the self-check of a plan. The writer may have been told it and kept his text, and an analyst was not told
 * it. An analysis goes out without it where it cannot be computed.
 */
async function triedOnOutputs(cwd: ResolvedCwd, context: RunStructuredContext, run: FailurePacketBuilt['run'], own: string): Promise<string[]> {
  const { knowledge, directory } = context, plan = run.record.plan;
  try {
    const frozen: unknown = JSON.parse(await readFile(join(directory, 'run.json'), 'utf8')), config = frozenConfig(frozen, await loadRunObjects(directory, frozen)), policy = policyOf(isRecord(frozen) ? frozen.command_policy : undefined), read = readSlots(planDataOf(JSON.parse(await readFile(join(cwd.canonical, run.record.planSource!), 'utf8'))));
    if (!config?.valid || !policy || !knowledge || !plan || !read.ok) return [];
    const places = { of: (command: string) => commandPath(knowledge, command), reads: (place: string) => policy.read_only.some((prefix) => place === prefix || place.startsWith(`${prefix}/`)) }, steps = stepsOf(plan);
    const named = (pointer: string): string => { const [, kind, n] = /^\/(blocks|steps|expects)\/(\d+)/.exec(pointer) ?? [], step = kind === 'expects' ? steps.find((one) => one.at === read.slots.expects[Number(n)]?.after) : steps[Number(n)]; return step ? `Step ${step.own ?? step.name}` : 'A step'; };
    const runs = await keptRuns({ root: cwd.canonical, run: directory, knowledge, code: codeDigest(new URL('../', import.meta.url)) });
    return outputTrial(askedOf(read.slots, config.contract, config.profile, places), pastRunsOf(runs, places).map((one, n) => ({ ...one, returns: runs[n]!.returns })), own, named);
  } catch { return []; }
}

/** For each command the lines at which the file of the command tree has it, and the file of the first section of the manual that describes it, or else names it. An analyst has no look-up tool, and searched ten times for what one look-up of a writer prints. */
function commandPlaces(knowledge: BriefKnowledge, commands: readonly string[], folder: boolean): string[] {
  const words = (path: string): string => decodeURIComponent(path.split('/').slice(2).join(' ')), manual = [...(folder ? knowledge.nodes : [])].filter(([path]) => !path.startsWith('/commands')).map(([path, node]) => ({ path, about: new Set(node.entries.flatMap((entry) => [entry.under, ...(entry.parameter?.commands ?? [])])), text: node.entries.map((entry) => entry.statement.replace(/[*\\]/g, '')).join('\n') }));
  const places = sectionPlaces(manual.map(({ path }) => path));
  const at = (path: string): string[] => { const place = knowledge.lines.get(path), section = places.get(path); return section !== undefined ? [`${section}.txt`] : place ? [`tree ${place.line}-${place.line + place.count - 1}`] : []; };
  return [...new Set(commands)].flatMap((path) => { const found = [...at(path), ...[...manual.filter((section) => section.about.has(words(path))), ...manual.filter((section) => !section.about.has(words(path)) && section.text.includes(words(path)))].slice(0, 1).flatMap((section) => at(section.path))]; return found.length ? [`\`${words(path)}\` ${found.join(', ')}`] : []; });
}
/** The files an analyst searches beside the manual: it has no look-up tool. */
async function lookUpFiles(cwd: ResolvedCwd, run: RunStructuredContext | null, commands: readonly string[], manual: string | null): Promise<string[]> {
  if (!run) return [];
  const sized = async (path: string): Promise<string | null> => { const st = await lstat(path).catch(() => null); return st?.isFile() ? `${relative(cwd.canonical, path)} (${sizeWords(st.size)})` : null; };
  const tree = await sized(join(run.directory, 'knowledge', 'commands.txt')), hosts = (await readdir(join(cwd.canonical, HOST_READS_DIRECTORY)).catch(() => [] as string[]));
  const product = [run.runMeta.product, run.runMeta.version].filter(Boolean).join(' '), folder = manual !== null && !isManualFile(manual);
  return [...(run.runMeta.build ? [`The locked build is ${run.runMeta.build}${product ? ` (${product})` : ''}.`] : []), ...(tree ? [`Its command tree, with the parameters and the level of each command: ${tree}.`] : []),
    ...((places) => (places.length ? [`The commands of this plan, by the lines of the command tree that have them${folder ? ` and the files of the manual, beneath ${manual}/` : ''}: ${places.join('; ')}.`] : []))(run.knowledge ? commandPlaces(run.knowledge, commands, folder) : []),
    // Of a read that brought nothing there is only a note on why (whyFile). An earlier pack left what a host has under env-.
    ...((kinds) => (kinds.length ? [`Of the test hosts: ${kinds.map(([name, what]) => `${HOST_READS_DIRECTORY}/${name}-<host>.txt, ${what}`).join('; ')}.`] : []))(([['host', 'its programs, ports and routes'], ['env', 'its programs and ports'], ['python', 'the packages of its python3']] as const).filter(([name]) => hosts.some((one) => one.startsWith(`${name}-`) && one.endsWith('.txt'))))];
}

/** What was read of the device in `folder` for the commands of the plan in an auditor's brief. The look for what a case left (round-position.ts) is no such read. */
async function readsForBrief(folder: string, brief: string): Promise<string[]> {
  const plan = parsedPlanFile(brief, await readFile(brief)), names = (await readdir(folder)).filter((name) => name.endsWith('.txt') && !name.startsWith('cleanup-')).sort();
  return printedFor(new Set(isRecord(plan) ? strings(plan.blocks).map((text) => text.trim()) : []), await Promise.all(names.map(async (name) => ({ name, text: await readFile(join(folder, name), 'utf8').catch(() => '') }))));
}

async function buildTaskBriefWithMeta(options: BuildTaskBriefOptions): Promise<{
  brief: string;
  cwd: ResolvedCwd;
  role: ResolvedRoleSpec;
  caseRef: string;
  round: number;
  briefPath: string;
  outPath: string;
  scopeRelative: string;
  skillDir: string;
  packet: FailurePacketBuilt | null;
  /** Texts the task names by a file of their own. */
  texts: TextFile[];
}> {
  const role = resolveSubagentRole(options.role);
  if (!role) {
    throw new CallFailure('invalid_parameters', `Unknown subagent role ${options.role}; valid roles: recompose, write, fidelity, attribution, plan-fault`, RETRY_NEXT);
  }
  const caseRef = options.caseRef.trim();
  if (!caseRef || /[\0\r\n]/.test(options.caseRef)) {
    throw new CallFailure('invalid_parameters', '--case expects a non-empty single-line case or scope identifier', RETRY_NEXT);
  }
  if (options.note !== undefined && /[\0]/.test(options.note)) {
    throw new CallFailure('invalid_parameters', '--note cannot contain NUL bytes', RETRY_NEXT);
  }

  const hasExplicitPriorArgs =
    options.priorPlans !== undefined
    || options.priorReturns !== undefined
    || options.priorAnswers !== undefined
    || options.priorNotes !== undefined;
  if (role.key === 'fidelity' && (options.briefJsonPath !== undefined || options.runDir !== undefined || hasExplicitPriorArgs)) {
    throw new CallFailure('invalid_parameters', FIDELITY_BLIND_ERROR, RETRY_NEXT);
  }

  let round = parseRoundNumber(options.round);
  const cwd = resolveCwdRoots(options.cwd);
  const packReal = realpathSync(options.packRoot ?? DEFAULT_PACK_ROOT);
  const briefPath = resolveRelativeTarget(cwd, options.briefPath, '--brief', 'e.g. briefs/01.md');
  const outPath = resolveRelativeTarget(cwd, options.outPath, '--out', 'e.g. plans/01.json');
  const scopeResolved = resolveExistingFileInsideCwd(
    cwd,
    options.scopePath ?? DEFAULT_SCOPE,
    '--scope',
    'Create scope.md in the work directory with user verbatim scope first',
  );
  const scopeBytes = await readFile(scopeResolved.canonical);
  const rawScopeText = readVerifiedScopeText(scopeBytes, scopeResolved.relative);
  await assertExistingBriefPath(cwd, briefPath, role.key);
  await assertValidOutPath(cwd, outPath, role);

  const { item: readItem, caseIds } = await maybeReadSiblingItem(cwd, briefPath, options.itemPath, caseRef, options.runDir);

  const runCtx = role.key === 'plan' || aboutRun(role.key)
    ? await resolveOptionalRunContext(cwd, options, briefPath)
    : null;
  const allowAllScope = role.key === 'recompose' && /^(?:all|全部|整份|整批)$/i.test(caseRef);
  if (role.key === 'recompose' && !allowAllScope && options.runDir !== undefined) {
    const dir = resolveRunDirectory(options.runDir, cwd);
    const frozen = resolveExistingFileInsideCwd(cwd, join(dir.relative, 'run.json'), '--run');
    const run = parsedPlanFile(frozen.relative, await readFile(frozen.canonical));
    checkFrozenItem(isRecord(run) ? run.items : undefined, readItem, options.itemPath ?? briefPath);
  } else if (role.key === 'plan' || readItem !== undefined) {
    checkFrozenItem(runCtx?.frozenItems, readItem, options.itemPath ?? briefPath);
  }
  const siblingItem = withLate(readItem, runCtx?.late ?? null);
  if (siblingItem !== readItem) for (const id of buildCaseIdSet('', siblingItem)) caseIds.add(id);

  let compileBrief: CompileBriefV1 | undefined;
  const briefJsonTarget = options.briefJsonPath ?? (role.key !== 'fidelity' && briefPath.endsWith('.json') ? briefPath : undefined);
  if (briefJsonTarget) {
    const candidateResolved = resolveExistingFileInsideCwd(cwd, briefJsonTarget, '--brief-json');
    const peek = parsedPlanFile(candidateResolved.relative, await readFile(candidateResolved.canonical));
    if (options.briefJsonPath !== undefined || (isRecord(peek) && peek.schema === COMPILE_BRIEF_SCHEMA)) {
      compileBrief = await loadValidatedCompileBrief(cwd, briefJsonTarget, caseIds, siblingItem);
      if (compileBrief.identity.item_id) caseIds.add(compileBrief.identity.item_id);
      if (compileBrief.identity.autoid) caseIds.add(compileBrief.identity.autoid);
      if (options.round === undefined) round = compileBrief.identity.round;
    }
  }

  let priorRounds = compileBrief?.round_history.rounds;
  let streak = compileBrief?.round_history.streak;
  let unrecordedAttribution: PriorAttributionItem | null = compileBrief?.round_history.unrecorded_attribution
    ? {
        round: null,
        roundRecorded: false,
        sourceFile: compileBrief.round_history.unrecorded_attribution.source_file,
        confidence: 'hypothesis' as const,
        judged: compileBrief.round_history.unrecorded_attribution.judged,
        remedy: compileBrief.round_history.unrecorded_attribution.fix_direction,
        evidenceQuotes: compileBrief.round_history.unrecorded_attribution.evidence_quotes,
      }
    : null;

  if (hasExplicitPriorArgs) {
    if (options.round === undefined) {
      throw new CallFailure('invalid_parameters', 'Passing --prior-plans/--prior-returns/--prior-answers/--prior-notes requires --round <2|3|...>', RETRY_NEXT);
    }
    const markers = compileBrief?.materials.bed_facts.execution_failure_markers ?? runCtx?.failureMarkers;
    const loaded = await loadCasePriorRounds({
      cwd,
      round,
      caseIds,
      priorPlansArg: options.priorPlans,
      priorReturnsArg: options.priorReturns,
      priorAnswersArg: options.priorAnswers,
      priorNotesArg: options.priorNotes,
      ...(options.roundLimit === undefined ? {} : { roundLimit: parseRoundNumber(options.roundLimit) }),
      markers,
      ...(runCtx ? { planRun: runCtx.directory } : {}),
    });
    priorRounds = loaded.rounds;
    streak = loaded.streak;
    unrecordedAttribution = loaded.unrecordedAttribution;
  }

  if (round >= 2 && (role.key === 'plan' || role.key === 'attribute') && (!priorRounds || priorRounds.length === 0) && !unrecordedAttribution) {
    throw new CallFailure('invalid_parameters', `Round ${round} ${role.stageName} requires prior history (--brief-json or --prior-plans/--prior-returns/--prior-answers/--prior-notes); cannot dispatch without history`, RETRY_NEXT);
  }

  if (!compileBrief && runCtx && siblingItem !== undefined && (role.key === 'plan' || aboutRun(role.key))) {
    const inferredMode = options.priorAnswers && !options.priorReturns
      ? 'rework_gate'
      : round > 1
        ? 'rework_device'
        : 'initial';
    const idx = inferItemIndex(briefPath, options.itemPath, siblingItem);
    const siblingAutoid = isRecord(siblingItem) && isRecord(siblingItem.fields) && typeof siblingItem.fields.autoid === 'string' ? siblingItem.fields.autoid : '';
    const priorDeviceHistory = await loadPriorDeviceHistory(runCtx.directory, siblingAutoid, cwd.canonical);
    const built = buildSingleCaseStructuredBrief({
      priorDeviceHistory,
      ctx: runCtx,
      item: siblingItem,
      index: idx,
      round,
      ...(options.roundLimit === undefined ? {} : { roundLimit: parseRoundNumber(options.roundLimit) }),
      mode: inferredMode,
      targetPlanPath: outPath,
      ...(priorRounds ? { priorRounds } : {}),
      ...(unrecordedAttribution ? { unrecordedAttribution } : {}),
    });
    if (built) {
      compileBrief = built;
      if (compileBrief.identity.item_id) caseIds.add(compileBrief.identity.item_id);
      if (compileBrief.identity.autoid) caseIds.add(compileBrief.identity.autoid);
    }
  }

  if (compileBrief && role.key !== 'fidelity') compileBrief = withScopeUserRulings(compileBrief, extractScopeUserRulings(rawScopeText, new Set([compileBrief.identity.item_id, compileBrief.identity.autoid, compileBrief.materials.original_case.recomposition.case_id]), compileBrief.identity.autoid || compileBrief.identity.item_id), scopeResolved.relative);

  const scopeText = extractCaseScopeText(rawScopeText, caseRef, caseIds, {
    allowAll: allowAllScope,
    scopeRelative: scopeResolved.relative,
  });

  const siblingFields = isRecord(siblingItem) && isRecord(siblingItem.fields) ? siblingItem.fields : {};
  const caseTitle = [compileBrief?.identity.title, siblingFields.title, isRecord(siblingItem) ? siblingItem.label : undefined].find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const scope = role.key === 'fidelity' ? undefined : fidelityScope(siblingFields);
  // What a case has shown the others is in their returns alone: 75 cases read the same dozen commands, and each writer guessed at their words from its own last run.
  const runs = runCtx ? await keptRuns({ root: cwd.canonical, run: runCtx.directory, knowledge: runCtx.knowledge, code: codeDigest(new URL('../', import.meta.url)) }) : [], listed = runsListed(runs, caseIds);
  const deviceWords = async (over: { passed?: false } = {}): Promise<string[]> => (runCtx ? deviceSaid({ root: cwd.canonical, run: runCtx.directory, caseIds, knowledge: runCtx.knowledge, runs, ...over }) : []);
  const before = role.key === 'fidelity' ? [] : await beforeThisCompile(cwd.canonical);
  const executorFacts = runCtx?.executorFacts ?? (options.rulesDir === undefined ? [] : await executorFactsOf(resolveExistingDirInsideCwd(cwd, options.rulesDir, '--rules').canonical));
  let brief = '', packet: FailurePacketBuilt | null = null, texts: TextFile[] = [];
  const add = (lines: readonly string[]): void => { if (lines.length) brief += '\n\n' + lines.join('\n'); };
  const record = recompositionRecordOf(siblingItem, runCtx?.late ?? null), branch = saidOfLines(branchNotesOf(siblingFields), record);
  // A locator takes a short reference, and what an analysis cites is read by one too (recordNote in pipeline.ts).
  const documents = role.key === 'plan' || aboutRun(role.key) ? runCtx : null, specifications = documents ? await specificationsOf(cwd.canonical, documents.directory) : [], folder = documents ? await manualFolder(documents.directory, shortReference) : null, manual = folder && relative(cwd.canonical, folder);
  if (role.key === 'plan') {
    const itemId = compileBrief?.identity.item_id ?? (isRecord(siblingItem) && typeof siblingItem.id === 'string' ? siblingItem.id : caseRef), latest = priorRounds?.at(-1);
    const runArg = options.runDir === undefined ? runCtx?.directory : resolveRunDirectory(options.runDir, cwd).relative;
    const hostRead = await resolveHostReadConfig(cwd, options, options.runDir === undefined ? runCtx?.directory : resolveRunDirectory(options.runDir, cwd).canonical, compileBrief), calls = runCtx?.allowedCalls ?? [], knowledge = runCtx?.knowledge ?? null;
    const bed = runCtx?.bedFactsData, devices = new Set([...(bed?.segments ?? []).flatMap((segment) => segment.members), ...(bed?.unknowns ?? [])].map((one) => one.device));
    // A case whose plan passed after the last round of its history has no failure to mend.
    const { last: passed, passes } = runCtx ? await runsOfCase({ root: cwd.canonical, run: runCtx.directory, caseIds, knowledge, runs, failed: (priorRounds ?? []).map((one) => one.deviceEvidence?.logFile ?? null) }) : { last: null, passes: [] };
    const sent = passed ? passed.sent : latest?.plan ? [...latest.plan.steps, ...latest.plan.blocks].filter((step) => Object.values(calls.find((call) => call.object === step.object && call.method === step.method)?.parameters ?? {}).includes('device_cli')).map((step) => step.commandText ?? '') : [];
    brief = renderWriterTask({
      autoid: compileBrief?.identity.autoid || caseRef, item: itemId, path: scope?.path ?? (caseTitle === undefined ? [] : [caseTitle]), branchNotes: branchNoteLines(siblingFields, shortReference), atoms: compileBrief?.materials.original_case.atoms ?? extractOriginalAtoms(siblingItem), round, out: outPath,
      held: await heldPlan(cwd.canonical, outPath, options.held), passes, ...(passed ? { passed: passed.section } : {}), ...(options.refusedPass ? { refusedPass: JSON.parse(options.refusedPass) as RefusedPass } : {}), ...(options.note?.trim() ? { note: options.note.trim() } : {}), rulings: (compileBrief?.task.user_rulings ?? []).map((row) => row.ruling),
      brief: compileBrief ?? null, knowledge, carried: carriedOver(record), seen: seenBy(record), branch, rounds: priorRounds ?? [], logs: await Promise.all((priorRounds ?? []).map((one) => logOf(cwd.canonical, one.deviceEvidence?.logFile))), sessions: await sessionsOf(cwd.canonical, latest?.deviceEvidence), unrecorded: unrecordedAttribution,
      specifications, manual, reads: await hostReads(cwd.canonical, devices, hostShellOf({ allowed: calls })), calls, executorFacts, globalOnly: (path) => runCtx !== null && runCtx !== undefined && isGlobalOnlyInBrief(runCtx.policy, runCtx.knowledge, path), destructive: runCtx?.destructive, checks: runCtx ? await checksOfRun(runCtx.directory) : null, references: (options.given ?? '').split('\n').map((line) => line.trim()).filter(Boolean),
      tools: writerTools({ skillDir: packReal, run: runArg ?? '<run dir>', out: outPath, host: hostRead }),
      workDir: cwd.canonical, scope: scopeText, lines: [...sent, ...await askedCommands(cwd.canonical, options.priorNotes, outPath)],
    }, (line) => (knowledge === null || line.trim() === '' ? null : commandPath(knowledge, line)));
    const said = await deviceWords(passed === null ? {} : { passed: false });
    if (said.length) add(['## How a test execution runs', ...WHAT_STAYS_ON_A_HOST]);
    add(said);
    add(listed?.said ?? []);
    add(before);
  } else if (aboutRun(role.key)) {
    // Decision 263. The analysis is handed its run: what the program can establish from the device returns of this round, checked against the files.
    const packName = 'case-compile@' + String(JSON.parse(await readFile(join(packReal, 'pack.json'), 'utf8').catch(() => '{}')).version ?? '');
    const made = await makeFailurePacket({ cwd: cwd.canonical, returnsHint: briefPath, outPath, caseIds, round, pack: packName, knowledge: runCtx?.knowledge ?? null, priorRounds: priorRounds ?? [], ...(runCtx ? { markers: runCtx.failureMarkers } : {}) });
    if (!('skipped' in made)) packet = made;
    const commands = [...(compileBrief?.materials.commands_and_manual.named_commands ?? []), ...(packet?.packet.commands ?? [])].map((command) => command.path);
    const others = role.key === 'fault' ? [] : await deviceWords();
    const input: AnalystTaskInput = {
      autoid: compileBrief?.identity.autoid || caseRef, path: scope?.path ?? (caseTitle === undefined ? [] : [caseTitle]), branchNotes: branchNoteLines(siblingFields, shortReference), atoms: compileBrief?.materials.original_case.atoms ?? extractOriginalAtoms(siblingItem),
      rulings: (compileBrief?.task.user_rulings ?? []).map((row) => row.ruling), round, limit: compileBrief?.identity.attempt_limit ?? streak?.attemptLimit ?? 0, brief: compileBrief ?? null, branch, run: packet?.run ?? null, ...('skipped' in made ? { skipped: `${made.skipped}. The task was asked for ${briefPath}. In the index.json of device returns the row of a case names its \`log\` and its \`sessions\`, and has what the device did not take in \`syntax_rejected\` and \`execution_refused\`, with the measured length of a long name in \`names[].chars\`` } : {}), ...(options.note?.trim() ? { note: options.note.trim() } : {}),
      rounds: priorRounds ?? [], logs: await Promise.all((priorRounds ?? []).map((one) => logOf(cwd.canonical, one.deviceEvidence?.logFile))), texts: join(dirname(outPath), `${basename(outPath, '.json')}.texts`), said: [...others, ...(others.length && listed ? [''] : []), ...(listed?.said ?? [])], ofPlan: packet ? await runsOfThisPlan(cwd.canonical, runs, caseIds, briefPath) : [], tried: runCtx && packet ? await triedOnOutputs(cwd, runCtx, packet.run, packet.packet.case.autoid) : [], workDir: cwd.canonical, scope: scopeText,
      documents: documentLines(specifications.map((one) => specificationLine(one)), manual, { text: specifications.some((one) => one.text !== null), parts: runCtx?.knowledge ? manualParts(runCtx.knowledge) : [] }),
      specifications: runCtx ? specificationSection({ specifications, commands, asked: (packet?.run.asked ?? []).map((one) => one.path), knowledge: runCtx.knowledge }) : [], before,
      elsewhere: runCtx?.knowledge ? elsewhereLines(runCtx.knowledge, commands) : [],
      left: runCtx ? leftForModels(keptLeft(await readFile(join(cwd.canonical, HOST_READS_DIRECTORY, HOSTS_LEFT_FILE), 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null), runCtx.runMeta.run)) : [],
      executorFacts, files: await lookUpFiles(cwd, runCtx, (packet?.packet.commands ?? []).map((command) => command.path), manual),
    }, told = role.key === 'fault' ? renderPlanFaultTask(input, await planRunsTold(cwd.canonical, runs, caseIds, briefPath)) : renderAnalystTask(input);
    brief = told.text; texts = told.files;
  } else {
    const resolvedReferences = await readVerifiedRoleReferences(packReal, role);
    const frozenRunDir = options.runDir !== undefined && role.key === 'recompose' ? resolveRunDirectory(options.runDir, cwd).canonical : undefined;
    brief = renderTaskBrief({
      ...(caseTitle === undefined ? {} : { caseTitle }),
      casePath: scope?.path, executionContext: scope?.execution_context, ...(scope ? { branchNotes: branchNoteLines(siblingFields) } : {}),
      role,
      ...(frozenRunDir === undefined ? {} : { frozenRunDir }),
      caseRef,
      briefPath,
      outPath,
      workDir: cwd.canonical,
      skillDir: packReal,
      resolvedReferences,
      scopeText,
      note: options.note,
      round,
      ...(compileBrief ? { compileBrief } : {}),
      ...(priorRounds && streak ? { priorRounds, streak } : {}),
      ...(unrecordedAttribution ? { unrecordedAttribution } : {}),
      executorFacts,
      ...(role.key === 'fidelity' && options.deviceReadsDir !== undefined ? { deviceReads: await readsForBrief(resolveExistingDirInsideCwd(cwd, options.deviceReadsDir, '--device-reads').canonical, join(cwd.canonical, briefPath)) } : {}),
      ...(role.key === 'recompose' && options.runDir !== undefined ? await documentsOf(resolveRunDirectory(options.runDir, cwd)) : {}),
    });
    add(before);
  }
  if (listed && role.key !== 'fault') texts = [...texts, { path: RUNS_FILE, text: listed.text }];
  return {
    brief,
    cwd,
    role,
    caseRef,
    round,
    briefPath,
    outPath,
    scopeRelative: scopeResolved.relative,
    skillDir: packReal,
    packet,
    texts,
  };
}

export async function buildTaskBrief(options: BuildTaskBriefOptions): Promise<string> {
  return (await buildTaskBriefWithMeta(options)).brief;
}

async function assertValidTaskFilePath(
  cwd: ResolvedCwd,
  taskFileArg: string,
  protectedPaths: readonly (string | undefined)[],
): Promise<{ relative: string; canonical: string }> {
  const resolved = resolveInsideCwd(cwd, taskFileArg, '--task-file', 'e.g. briefs/0.task.md');
  if (resolved.relative === '.') {
    throw new CallFailure('invalid_parameters', '--task-file requires a .md file path inside the work directory (e.g. briefs/0.task.md)', RETRY_NEXT);
  }
  let probePath = resolved.lexical;
  while (probePath !== cwd.canonical && probePath !== cwd.lexical) {
    const st = await lstat(probePath).catch(() => null);
    if (st?.isSymbolicLink()) {
      throw new CallFailure('invalid_parameters', `--task-file path contains symlink ${probePath.slice(probePath.lastIndexOf('/') + 1)}`, RETRY_NEXT);
    }
    if (probePath === resolved.lexical && st?.isDirectory()) {
      throw new CallFailure('invalid_parameters', `--task-file points to existing directory ${resolved.relative}; pass a .md file path`, RETRY_NEXT);
    }
    const parent = dirname(probePath);
    if (parent === probePath) break;
    probePath = parent;
  }
  const rel = resolved.relative;
  if (!rel.endsWith('.md')) {
    throw new CallFailure('invalid_parameters', `--task-file requires a .md file path (got ${rel}, e.g. briefs/0.task.md)`, RETRY_NEXT);
  }
  const normalizedProtected = new Set(
    protectedPaths
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
      .map((p) => resolveInsideCwd(cwd, p, '--task-file').relative),
  );
  if (normalizedProtected.has(rel)) {
    throw new CallFailure('invalid_parameters', `--task-file path ${rel} cannot collide with brief, scope, or output path`, RETRY_NEXT);
  }
  return resolved;
}

export function formatTaskBriefFileContent(rawBrief: string): {
  content: string;
  lineCount: number;
  longLines: LongBriefLine[];
} {
  const bodyWithNewline = rawBrief.endsWith('\n') ? rawBrief : `${rawBrief}\n`;
  const rawLines = bodyWithNewline.slice(0, -1).split('\n');
  const longIndices: number[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i]!.length > VERBATIM_LINE_DISCLOSURE_THRESHOLD) longIndices.push(i);
  }
  if (longIndices.length === 0) {
    return { content: bodyWithNewline, lineCount: rawLines.length, longLines: [] };
  }
  const shown = longIndices.slice(0, MAX_DISCLOSED_LONG_LINES);
  const omitted = longIndices.length - shown.length;
  const headerCount = 1 + shown.length + (omitted > 0 ? 1 : 0) + 1;
  const headerLines: string[] = [
    `> Note: this task file contains ${longIndices.length} verbatim line(s) longer than ${VERBATIM_LINE_DISCLOSURE_THRESHOLD} chars (unwrapped, preserved byte-for-byte). \`read_file\` shows the first 2000 chars of a line and reads on from \`char_offset\`. The lines, counted from 1:`,
  ];
  const longLines: LongBriefLine[] = [];
  for (const idx of shown) {
    const lineNo = headerCount + idx + 1;
    const len = rawLines[idx]!.length;
    longLines.push({ line: lineNo, length: len });
    headerLines.push(`- Line ${lineNo} (${len} chars)`);
  }
  if (omitted > 0) {
    const maxOmitted = Math.max(...longIndices.slice(shown.length).map((idx) => rawLines[idx]!.length));
    headerLines.push(`- ${omitted} additional line(s) also exceed ${VERBATIM_LINE_DISCLOSURE_THRESHOLD} chars (max ${maxOmitted} chars)`);
  }
  headerLines.push('');
  return {
    content: `${headerLines.join('\n')}\n${bodyWithNewline}`,
    lineCount: headerCount + rawLines.length,
    longLines,
  };
}

export function renderTaskDispatchPrompt(params: {
  subagentType: string;
  roleStageLabel: string;
  caseRef: string;
  round: number;
  taskFile: string;
  outPath: string;
  lineCount: number;
  longLineCount: number;
  skillDir?: string;
  handBack?: boolean;
  /** The output is a plan, whose programs and long texts are files beside it. */
  plan?: boolean;
}): string {
  const longHint = params.longLineCount > 0
    ? `; includes ${params.longLineCount} verbatim line(s) > ${VERBATIM_LINE_DISCLOSURE_THRESHOLD} chars—see line numbers at file top`
    : '';
  return [
    `Run round ${params.round} ${params.roleStageLabel} for \`${params.caseRef}\` using \`subagent_type="${params.subagentType}"\`.`,
    `- Task file: ${params.taskFile} (${params.lineCount} lines${longHint})`,
    ...(params.handBack ? [`Read \`${params.taskFile}\` completely with \`read_file\`, then hand back the structured conclusion. Write no file.`] : [`- Output file: ${params.outPath}`, `Read \`${params.taskFile}\` completely with \`read_file\`, write only \`${params.outPath}\`${params.plan ? ' and the files beside it that it names.' : ', and reply concisely with the path.'}`]),
  ].join('\n');
}

async function stageTaskBrief(options: WriteTaskBriefOptions): Promise<{
  canonical: string;
  bytes: Buffer;
  beside: Array<{ canonical: string; bytes: Buffer }>;
  result: WriteTaskBriefResult;
}> {
  const meta = await buildTaskBriefWithMeta(options);
  const taskResolved = await assertValidTaskFilePath(meta.cwd, options.taskFilePath, [
    meta.briefPath,
    meta.outPath,
    meta.scopeRelative,
    options.briefJsonPath,
    options.itemPath,
  ]);
  const formatted = formatTaskBriefFileContent(meta.brief);
  const bytes = Buffer.from(formatted.content, 'utf8');
  const dispatchPrompt = meta.role.key === 'fault' ? `Answer the question of the task file \`${taskResolved.relative}\` (${formatted.lineCount} lines). Read it completely with \`read_file\` first. Write no file.` : renderTaskDispatchPrompt({
    subagentType: subagentTypeFor(meta.role),
    roleStageLabel: meta.role.stageName,
    caseRef: meta.caseRef,
    round: meta.round,
    taskFile: taskResolved.relative,
    outPath: meta.outPath,
    lineCount: formatted.lineCount,
    longLineCount: formatted.longLines.length,
    skillDir: meta.skillDir,
    handBack: meta.role.key === 'attribute',
    plan: meta.role.key === 'plan',
  });
  return {
    canonical: taskResolved.canonical,
    bytes,
    beside: [...(meta.packet === null ? [] : [{ path: meta.packet.file, text: JSON.stringify(meta.packet.packet, null, 1) + '\n' }]), ...meta.texts].map(({ path, text }) => ({ canonical: join(meta.cwd.canonical, path), bytes: Buffer.from(text, 'utf8') })),
    result: {
      taskFile: taskResolved.relative,
      lineCount: formatted.lineCount,
      byteCount: bytes.byteLength,
      longLines: formatted.longLines,
      brief: formatted.content,
      dispatchPrompt,
    },
  };
}

export async function writeTaskBrief(options: WriteTaskBriefOptions): Promise<WriteTaskBriefResult> {
  const staged = await stageTaskBrief(options);
  await mkdir(dirname(staged.canonical), { recursive: true });
  await writeFile(staged.canonical, staged.bytes);
  // The list of the runs is one file for all tasks and may be read at this moment: it is written where it says something else.
  for (const { canonical, bytes } of staged.beside) { if (await readFile(canonical).then((old) => old.equals(bytes), () => false)) continue; await mkdir(dirname(canonical), { recursive: true }); await writeFile(canonical, bytes); }
  return staged.result;
}

function optionalTaskField(entry: Record<string, unknown>, key: string): string | undefined {
  const val = entry[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'string' || !val.trim()) {
    throw new CallFailure('invalid_parameters', `Batch item field ${key} expects a non-empty string`, RETRY_NEXT);
  }
  return val;
}

async function resolveBatchItems(
  args: Partial<Record<string, string>>,
  cwd: ResolvedCwd,
  packReal: string,
): Promise<WriteTaskBriefOptions[]> {
  const role = resolveSubagentRole(args.role!);
  if (!role) {
    throw new CallFailure('invalid_parameters', `Unknown subagent role ${args.role}; valid roles: recompose, write, fidelity, attribution, plan-fault`, RETRY_NEXT);
  }
  const batchTarget = resolveInsideCwd(cwd, args.batch!, '--batch');
  const st = await lstat(batchTarget.lexical).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      throw new CallFailure('not_found', `--batch path not found: ${args.batch}`, RETRY_NEXT);
    }
    throw err;
  });
  if (st.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `--batch path ${args.batch} cannot be a symlink`, RETRY_NEXT);
  }

  const baseDefaults = {
    ...(args.scope !== undefined ? { scopePath: args.scope } : {}),
    ...(args.note !== undefined ? { note: args.note } : {}),
    ...(args.round !== undefined ? { round: args.round } : {}),
    ...(args.run !== undefined ? { runDir: args.run } : {}),
    ...(args.rules !== undefined ? { rulesDir: args.rules } : {}),
    ...(args['device-reads'] !== undefined ? { deviceReadsDir: args['device-reads'] } : {}),
    packRoot: packReal,
    cwd: cwd.canonical,
  };

  if (st.isDirectory()) {
    if (role.key !== 'fidelity') {
      throw new CallFailure('invalid_parameters', 'Directory --batch is supported only for --role fidelity (scanning *.brief.json); pass a batch manifest JSON for write/recompose', RETRY_NEXT);
    }
    if (!args['task-dir']) {
      throw new CallFailure('invalid_parameters', 'Directory --batch requires --task-dir <audit task dir>', RETRY_NEXT);
    }
    if (args.run !== undefined || args['brief-json'] !== undefined || args['prior-plans'] !== undefined || args['prior-returns'] !== undefined || args['prior-answers'] !== undefined || args['prior-notes'] !== undefined) {
      throw new CallFailure('invalid_parameters', FIDELITY_BLIND_ERROR, RETRY_NEXT);
    }
    const batchDir = resolveExistingDirInsideCwd(cwd, args.batch!, '--batch');
    const taskDir = resolveInsideCwd(cwd, args['task-dir'], '--task-dir');
    const outDir = args['out-dir'] ? resolveInsideCwd(cwd, args['out-dir'], '--out-dir') : batchDir;
    const files = (await readdir(batchDir.canonical)).filter((n) => n.endsWith('.brief.json')).sort();
    if (!files.length) {
      throw new CallFailure('not_found', `No .brief.json files in --batch directory ${batchDir.relative}; run fidelity-brief.ts first`, RETRY_NEXT);
    }
    const jobs: WriteTaskBriefOptions[] = [];
    for (const fileName of files) {
      const briefFile = resolveExistingFileInsideCwd(cwd, join(batchDir.relative, fileName), '--batch');
      const parsed = parsedPlanFile(fileName, await readFile(briefFile.canonical));
      if (!isRecord(parsed)) {
        throw new CallFailure('invalid_parameters', `${briefFile.relative} is not a valid JSON object; regenerate the .brief.json file`, RETRY_NEXT);
      }
      const stem = fileName.slice(0, -'.brief.json'.length);
      const caseStem = stem.replace(/\.[0-9a-f]{8}$/, '');
      const caseRef =
        typeof parsed.autoid === 'string' && parsed.autoid
          ? parsed.autoid
          : typeof parsed.item === 'string' && parsed.item
            ? parsed.item
            : caseStem;
      jobs.push({
        ...baseDefaults,
        role: args.role!,
        caseRef,
        briefPath: briefFile.relative,
        outPath: join(outDir.relative, `${stem}.verdict.json`),
        taskFilePath: join(taskDir.relative, `${stem}.task.md`),
      });
    }
    return jobs;
  }

  if (!st.isFile()) {
    throw new CallFailure('invalid_parameters', `--batch ${args.batch} requires a regular JSON file or fidelity audit directory`, RETRY_NEXT);
  }
  const batchFile = resolveExistingFileInsideCwd(cwd, args.batch!, '--batch');
  const parsed = parsedPlanFile(basename(batchFile.canonical), await readFile(batchFile.canonical));
  let rawTasks: unknown[];
  let fileDefaults: Record<string, unknown> = {};
  if (Array.isArray(parsed)) {
    rawTasks = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.tasks)) {
    rawTasks = parsed.tasks;
    if (isRecord(parsed.defaults)) fileDefaults = parsed.defaults;
  } else {
    throw new CallFailure('invalid_parameters', `--batch manifest ${batchFile.relative} expects a task array or object with a tasks array`, RETRY_NEXT);
  }
  if (!rawTasks.length) {
    throw new CallFailure('invalid_parameters', `--batch manifest ${batchFile.relative} is empty; add at least one task`, RETRY_NEXT);
  }
  return rawTasks.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new CallFailure('invalid_parameters', `--batch item #${idx + 1} expects a JSON object`, RETRY_NEXT);
    }
    const merged: Record<string, unknown> = { ...fileDefaults, ...entry };
    const caseRef = optionalTaskField(merged, 'case');
    const briefPath = optionalTaskField(merged, 'brief');
    const outPath = optionalTaskField(merged, 'out');
    const taskFilePath = optionalTaskField(merged, 'task_file');
    if (!caseRef || !briefPath || !outPath || !taskFilePath) {
      throw new CallFailure('invalid_parameters', `--batch item #${idx + 1} requires case, brief, out, and task_file fields`, RETRY_NEXT);
    }
    const roundRaw = merged.round;
    const round =
      typeof roundRaw === 'number' || typeof roundRaw === 'string'
        ? roundRaw
        : baseDefaults.round;
    return {
      ...baseDefaults,
      role: typeof merged.role === 'string' && merged.role ? merged.role : args.role!,
      caseRef,
      briefPath,
      outPath,
      taskFilePath,
      ...(optionalTaskField(merged, 'scope') !== undefined ? { scopePath: optionalTaskField(merged, 'scope') } : {}),
      ...(optionalTaskField(merged, 'note') !== undefined ? { note: optionalTaskField(merged, 'note') } : {}),
      ...(round !== undefined ? { round } : {}),
      ...(optionalTaskField(merged, 'run') !== undefined ? { runDir: optionalTaskField(merged, 'run') } : {}),
      ...(optionalTaskField(merged, 'brief_json') !== undefined ? { briefJsonPath: optionalTaskField(merged, 'brief_json') } : {}),
      ...(optionalTaskField(merged, 'item') !== undefined ? { itemPath: optionalTaskField(merged, 'item') } : {}),
      ...(optionalTaskField(merged, 'prior_plans') !== undefined ? { priorPlans: optionalTaskField(merged, 'prior_plans') } : {}),
      ...(optionalTaskField(merged, 'prior_returns') !== undefined ? { priorReturns: optionalTaskField(merged, 'prior_returns') } : {}),
      ...(optionalTaskField(merged, 'prior_answers') !== undefined ? { priorAnswers: optionalTaskField(merged, 'prior_answers') } : {}),
      ...(optionalTaskField(merged, 'prior_notes') !== undefined ? { priorNotes: optionalTaskField(merged, 'prior_notes') } : {}),
    };
  });
}

const HELP_TEXT = [
  `Usage: ${USAGE}`,
  '',
  'Available roles (--role):',
  '  recompose     Generate task brief for single or batch recomposition (--out must end in .json)',
  '  write         Generate task brief for single-case plan authoring (--out must end in .json; alias: plan)',
  '  fidelity      Generate blind scenario-fidelity audit task brief (--out must end in .json; disallows --brief-json/--run/--prior-*)',
  '                --rules <run dir> puts what the rules of the executor of that run say of it into the audit task, and nothing else of the run',
  '  attribution   Generate task brief for single-case test-execution failure attribution (alias: attribute)',
  '  plan-fault    Generate the task of the last question on a plan before its case ends as a defect of the device; --brief is the log or the returns of the last run that failed',
  '',
  'Batch mode:',
  '  --batch <manifest.json>                              Generate task files for multiple cases and emit task-brief-batch@1 JSON on stdout',
  '  --role fidelity --batch <audit dir> --task-dir <dir> Generate blind audit task files for every .brief.json in <audit dir> (optional --out-dir for .verdict.json)',
  '',
  'Notes:',
  '  1. All paths must stay inside the current work directory without symlinks; --task-file must be a non-conflicting .md path.',
  '  2. Input files (--brief, --scope) must already exist on disk; check exact filenames before calling (e.g. 0.md when <10 cases).',
  '  3. The full task brief is written to --task-file (verbatim lines > 1800 chars are preserved unwrapped with 1-based line notices at the top); stdout prints only a short dispatch prompt.',
  '  4. Round 2+ rework (write / attribution) requires --round <n> together with --brief-json or --prior-* history arguments.',
  '  5. Single-quote values with spaces; Chinese stage aliases (用例重组/重组, 脚本编写/编写, 保真检查/保真核对/保真, 失败分析/分析) are also accepted.',
].join('\n');

/** The options of one task, from its command line. The pipeline makes its tasks in its own process and reads them here too: an option that only one of the two knew was lost without a word. */
export function taskOptions(argv: readonly string[] | Record<string, string | undefined>): WriteTaskBriefOptions {
  const args = Array.isArray(argv) ? (parseCliOptions(argv as string[], TASK_OPTIONS, USAGE) as Record<string, string | undefined>) : (argv as Record<string, string | undefined>);
  const missingSingle = (['case', 'brief', 'out', 'task-file'] as const).filter((k) => !args[k]);
  if (missingSingle.length) throw new CallFailure('invalid_parameters', `Missing ${missingSingle.map((k) => '--' + k).join(', ')}. Usage: ${USAGE}`, RETRY_NEXT);
  return {
    role: args.role!,
    caseRef: args.case!,
    briefPath: args.brief!,
    outPath: args.out!,
    taskFilePath: args['task-file']!,
    ...(args.scope !== undefined ? { scopePath: args.scope } : {}),
    ...(args.note !== undefined ? { note: args.note } : {}),
    ...(args.round !== undefined ? { round: args.round } : {}),
    ...(args.run !== undefined ? { runDir: args.run } : {}),
    ...(args.rules !== undefined ? { rulesDir: args.rules } : {}),
    ...(args['device-reads'] !== undefined ? { deviceReadsDir: args['device-reads'] } : {}),
    ...(args['brief-json'] !== undefined ? { briefJsonPath: args['brief-json'] } : {}),
    ...(args.item !== undefined ? { itemPath: args.item } : {}),
    ...(args['prior-plans'] !== undefined ? { priorPlans: args['prior-plans'] } : {}),
    ...(args['prior-returns'] !== undefined ? { priorReturns: args['prior-returns'] } : {}),
    ...(args['prior-answers'] !== undefined ? { priorAnswers: args['prior-answers'] } : {}),
    ...(args['prior-notes'] !== undefined ? { priorNotes: args['prior-notes'] } : {}),
    ...(args['round-limit'] !== undefined ? { roundLimit: args['round-limit'] } : {}),
    ...(args.booking !== undefined ? { booking: args.booking } : {}),
    ...(args.inventory !== undefined ? { inventory: args.inventory } : {}),
    ...(args.bed !== undefined ? { bed: args.bed } : {}),
    ...(args.given !== undefined ? { given: args.given } : {}),
    ...(args.held !== undefined ? { held: args.held } : {}),
    ...(args['refused-pass'] !== undefined ? { refusedPass: args['refused-pass'] } : {}),
  };
}

export async function main(argv: string[]): Promise<number> {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      process.stdout.write(HELP_TEXT + '\n');
      return 0;
    }
    const args = parseCliOptions(argv, TASK_OPTIONS, USAGE);
    if (args.batch !== undefined) {
      if (args.case !== undefined || args.brief !== undefined || args.out !== undefined || args['task-file'] !== undefined) {
        throw new CallFailure('invalid_parameters', '--batch cannot be combined with single-task options --case/--brief/--out/--task-file', RETRY_NEXT);
      }
      const cwd = resolveCwdRoots();
      const jobSpecs = await resolveBatchItems(args, cwd, DEFAULT_PACK_ROOT);
      const stagedList: Array<Awaited<ReturnType<typeof stageTaskBrief>>> = [];
      const seenTaskFiles = new Set<string>();
      for (const spec of jobSpecs) {
        const staged = await stageTaskBrief(spec);
        if (seenTaskFiles.has(staged.canonical)) {
          throw new CallFailure('invalid_parameters', `Duplicate --task-file target in batch: ${staged.result.taskFile}`, RETRY_NEXT);
        }
        seenTaskFiles.add(staged.canonical);
        stagedList.push(staged);
      }
      for (const staged of stagedList) {
        await mkdir(dirname(staged.canonical), { recursive: true });
        await writeFile(staged.canonical, staged.bytes);
      }
      const firstRole = resolveSubagentRole(args.role!)!;
      process.stdout.write(
        JSON.stringify(
          {
            schema: 'task-brief-batch@1',
            role: firstRole.agentName,
            subagent_type: subagentTypeFor(firstRole),
            skill_dir: DEFAULT_PACK_ROOT,
            written: stagedList.length,
            tasks: stagedList.map((s, index) => ({
              case: jobSpecs[index]!.caseRef,
              out: jobSpecs[index]!.outPath,
              task_file: s.result.taskFile,
              line_count: s.result.lineCount,
              byte_count: s.result.byteCount,
              dispatch_prompt: s.result.dispatchPrompt,
            })),
          },
          null,
          2,
        ) + '\n',
      );
      return 0;
    }

    if (args['task-dir'] !== undefined || args['out-dir'] !== undefined) {
      throw new CallFailure('invalid_parameters', '--task-dir and --out-dir require --batch', RETRY_NEXT);
    }
    const written = await writeTaskBrief(taskOptions(args));
    process.stdout.write(`${written.dispatchPrompt}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(formatClientCallError(error) + '\n');
    return 1;
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
