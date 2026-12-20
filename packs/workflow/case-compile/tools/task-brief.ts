import { makeFailurePacket, type FailurePacketBuilt } from './failure-packet-inputs.ts';
import { renderCommandEntries } from '../functions/failure-packet.ts';
import { fidelityScope } from '../functions/fidelity.ts';
import { withScopeUserRulings } from '../functions/authoring-brief.ts';
import { formatClientCallError } from '../functions/client-cli.ts';
import { readSourceManifest } from '../functions/source-materials.ts';
import { CallFailure } from '../functions/text.ts';
import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COMPILE_BRIEF_SCHEMA,
  validateCompileBrief,
  type CompileBriefV1,
} from '../functions/authoring-brief.ts';
import { buildCaseIdSet, type PriorAttributionItem } from '../functions/rework-history.ts';
import { checkFrozenItem, withLate } from '../functions/late.ts';
import { detectCaseHeadingMarkers, escapeRegExp, extractScopeUserRulings } from '../functions/scope.ts';
import {
  renderTaskBrief,
  resolveSubagentRole,
  subagentTypeFor,
  type ResolvedRoleReference,
  sizeWords,
  type SubagentRoleSpec,
} from '../functions/subagent-roles.ts';
import { isRecord, parseCliOptions } from '../functions/text.ts';
import {
  buildSingleCaseStructuredBrief,
  loadPlumbCandidates,
  loadPriorDeviceHistory,
  loadRunStructuredContext,
  type RunStructuredContext,
} from './authoring-brief.ts';
import { summarizeRunPlanSchema } from '../functions/plan-ir.ts';
import { loadCasePriorRounds } from './rework-inputs.ts';
import { parsedPlanFile } from './submit-plans.ts';
import {
  isInsideRoot,
  resolveCwdRoots,
  resolveExistingDirInsideCwd,
  resolveExistingFileInsideCwd,
  resolveInsideCwd,
  resolveRunDirectory,
  type ResolvedCwd,
} from './workspace-path.ts';

const OPTIONS: Record<string, boolean> = {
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
  run: false,
  'brief-json': false,
  item: false,
  'prior-plans': false,
  'prior-returns': false,
  'prior-answers': false,
  'prior-notes': false,
  booking: false,
  inventory: false,
  bed: false,
};
const USAGE =
  "node <skill dir>/tools/task-brief.ts --role '<recompose|write|fidelity|attribution>' --case <case or scope> --brief <brief or input path> --out <output file> --task-file <task file> [--scope <scope file>] [--note '<note>'] [--round <round>] [--run <run dir>] [--item <item json>] [--brief-json <brief json>] [--prior-plans <paths...>] [--prior-returns <dirs...>] [--prior-answers <paths...>] [--prior-notes <paths...>] | --batch <batch manifest or audit dir> --task-dir <audit task dir>";
const DEFAULT_SCOPE = 'scope.md';
const MAX_SCOPE_BYTES = 16_384;
export const VERBATIM_LINE_DISCLOSURE_THRESHOLD = 1_800;
const MAX_DISCLOSED_LONG_LINES = 50;
const DEFAULT_PACK_ROOT = realpathSync(resolve(fileURLToPath(new URL('..', import.meta.url))));
const FIDELITY_BLIND_ERROR = '参数无效：保真检查（fidelity-auditor）必须严格盲审，不能传入 --brief-json、--run 或 --prior-* 历史参数';
const BLIND_NEXT = '请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts';

export interface BuildTaskBriefOptions {
  role: string;
  caseRef: string;
  briefPath: string;
  outPath: string;
  scopePath?: string;
  note?: string;
  round?: number | string;
  runDir?: string;
  briefJsonPath?: string;
  itemPath?: string;
  priorPlans?: string;
  priorReturns?: string;
  priorAnswers?: string;
  priorNotes?: string;
  booking?: string;
  inventory?: string;
  bed?: string;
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
      throw new CallFailure('invalid_parameters', `参数无效：--round 必须是正整数（收到 ${raw}）`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    return raw;
  }
  const trimmed = raw.trim();
  if (!/^[1-9][0-9]{0,2}$/.test(trimmed)) {
    throw new CallFailure('invalid_parameters', `参数无效：--round 必须是正整数（收到 ${raw}）`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：范围文件 ${label} 按用例分节后，未找到当前用例 ${caseRef} 所属章节或全局正文（命中单用例分节 ${keptCaseSections} 个）`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  return kept.join('\n').replace(/\n{3,}/g, '\n\n');
}

function readVerifiedScopeText(scopeBytes: Buffer, scopeRelative: string): string {
  if (scopeBytes.byteLength > MAX_SCOPE_BYTES) {
    throw new CallFailure('invalid_parameters', `参数无效：范围文件 ${scopeRelative} 超过 ${MAX_SCOPE_BYTES} 字节上限（实际 ${scopeBytes.byteLength} 字节）。请精简为用户原话后重试`, BLIND_NEXT);
  }
  if (scopeBytes.includes(0)) {
    throw new CallFailure('invalid_parameters', `参数无效：范围文件 ${scopeRelative} 包含空字节，不是有效 UTF-8 文本。请改写纯文本范围文件后重试`, BLIND_NEXT);
  }
  const text = scopeBytes.toString('utf8');
  const meaningful = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^#{1,6}(?:\s|$)/.test(line));
  if (!meaningful.length) {
    throw new CallFailure('invalid_parameters', `参数无效：范围文件 ${scopeRelative} 为空或只有标题，缺少用户原话。请先逐字写入用户的范围原话后再派发`, BLIND_NEXT);
  }
  return text;
}

function resolveRelativeTarget(cwdRoot: ReturnType<typeof resolveCwdRoots>, value: string, flag: string, hint: string): string {
  const resolved = resolveInsideCwd(cwdRoot, value, flag, hint);
  if (resolved.relative === '.') {
    throw new CallFailure('invalid_parameters', `参数无效：${flag} 必须指向工作目录下的具体文件或子路径（${hint}）。请修改参数后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  return resolved.relative;
}

type ResolvedRoleSpec = NonNullable<ReturnType<typeof resolveSubagentRole>>;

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
    const kindLabel = roleKey === 'attribute' ? '路径' : '文件';
    if (entries !== null) {
      const listing = entries.length
        ? entries.slice(0, 10).join('、') + (entries.length > 10 ? ` 等 ${entries.length} 项` : '')
        : '目录为空';
      throw new CallFailure('not_found', `不存在：找不到 --brief ${kindLabel} ${briefRelative}（目录 ${parentRel} 下实际有：${listing}）。请先等待前置下载或生成完成，并用 ls 检查真实文件名（如总数不足 10 条时为 0.md 而非 00.md）后再调用 task-brief`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    throw new CallFailure('not_found', `不存在：找不到 --brief ${kindLabel} ${briefRelative}（所在目录 ${parentRel} 尚未生成）。请先完成前置 download-run / fidelity-brief / download-returns 步骤并确认文件落盘后再派发`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if (stat.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `参数无效：--brief 路径 ${briefRelative} 不能是符号链接`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if (stat.isDirectory()) {
    if (roleKey !== 'attribute') {
      throw new CallFailure('invalid_parameters', `参数无效：--brief 路径 ${briefRelative} 是目录，必须指向具体文件（如 briefs/0.md）。请检查文件路径后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：--out 路径 ${outRelative} 不能是符号链接`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if (existing?.isDirectory()) {
    throw new CallFailure('invalid_parameters', `参数无效：--out 指向了已存在的目录 ${outRelative}，必须写具体输出文件路径（如 plans/0.json）。请补充文件名后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if ((role.key === 'recompose' || role.key === 'plan' || role.key === 'fidelity') && !outRelative.endsWith('.json')) {
    throw new CallFailure('invalid_parameters', `参数无效：${role.stageLabel} 的 --out 必须是 .json 文件路径（当前收到 ${outRelative}，如 plans/0.json），不要只写目录名`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
      throw new CallFailure('invalid_parameters', `参数无效：--item ${resolved.relative} 不属于目标用例 ${caseRef}`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：${resolved.relative} 不是 ${COMPILE_BRIEF_SCHEMA} 结构化简报`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  const checked = validateCompileBrief(raw, expectedItem);
  if (!checked.ok) {
    throw new CallFailure('invalid_parameters', `参数无效：结构化简报 ${resolved.relative} 校验未通过：${checked.problems.join('；')}`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  const brief = raw as unknown as CompileBriefV1;
  const briefIds = [brief.identity.item_id, brief.identity.autoid].filter((v) => v.length > 0);
  if (caseIds.size > 0 && briefIds.length > 0 && !briefIds.some((id) => caseIds.has(id))) {
    throw new CallFailure('invalid_parameters', `参数无效：结构化简报 ${resolved.relative} 属于用例 ${briefIds[0]}，与 --case 不一致`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    if (!ctx) throw new CallFailure('not_found', `不存在：--run 目录 ${resolved.relative} 中缺少 knowledge/nodes.jsonl，无法加载结构化简报上下文`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    const fullPath = join(packReal, ref.relPath), st = await lstat(fullPath).catch(() => null);
    if (!st || !st.isFile() || st.isSymbolicLink()) throw new Error(`不存在：找不到 skill 包参考文件 ${ref.relPath}（目标路径 ${fullPath}）。请重新安装或检查 skill 包目录后再派发`);
    await readFile(fullPath, 'utf8');
    resolved.push({ label: ref.label, relPath: ref.relPath, fullPath, size: st.size });
  }
  return resolved;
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
}> {
  const role = resolveSubagentRole(options.role);
  if (!role) {
    throw new CallFailure('invalid_parameters', `参数无效：未知子代理角色 ${options.role}。可用角色为 recompose（用例重组）、write（脚本编写）、fidelity（保真检查）、attribution（失败分析）`, BLIND_NEXT);
  }
  const caseRef = options.caseRef.trim();
  if (!caseRef || /[\0\r\n]/.test(options.caseRef)) {
    throw new CallFailure('invalid_parameters', '参数无效：--case 必须为非空单行用例或范围标识。请检查后重试', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if (options.note !== undefined && /[\0]/.test(options.note)) {
    throw new CallFailure('invalid_parameters', '参数无效：--note 不能包含空字节。请修改补充说明后重试', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }

  const hasExplicitPriorArgs =
    options.priorPlans !== undefined
    || options.priorReturns !== undefined
    || options.priorAnswers !== undefined
    || options.priorNotes !== undefined;
  if (role.key === 'fidelity' && (options.briefJsonPath !== undefined || options.runDir !== undefined || hasExplicitPriorArgs)) {
    throw new CallFailure('invalid_parameters', FIDELITY_BLIND_ERROR, BLIND_NEXT);
  }

  let round = parseRoundNumber(options.round);
  const cwd = resolveCwdRoots(options.cwd);
  const packReal = realpathSync(options.packRoot ?? DEFAULT_PACK_ROOT);
  const briefPath = resolveRelativeTarget(cwd, options.briefPath, '--brief', '如 briefs/01.md');
  const outPath = resolveRelativeTarget(cwd, options.outPath, '--out', '如 plans/01.json');
  const scopeResolved = resolveExistingFileInsideCwd(
    cwd,
    options.scopePath ?? DEFAULT_SCOPE,
    '--scope',
    '请主会话先在当前工作目录创建 scope.md 并逐字写入用户的范围原话后重试',
  );
  const scopeBytes = await readFile(scopeResolved.canonical);
  const rawScopeText = readVerifiedScopeText(scopeBytes, scopeResolved.relative);
  await assertExistingBriefPath(cwd, briefPath, role.key);
  await assertValidOutPath(cwd, outPath, role);

  const { item: readItem, caseIds } = await maybeReadSiblingItem(cwd, briefPath, options.itemPath, caseRef, options.runDir);

  const runCtx = role.key === 'plan' || role.key === 'attribute'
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
      throw new CallFailure('invalid_parameters', '参数无效：传入 --prior-plans/--prior-returns/--prior-answers/--prior-notes 时必须同时指定 --round <2|3|...>', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
      markers,
    });
    priorRounds = loaded.rounds;
    streak = loaded.streak;
    unrecordedAttribution = loaded.unrecordedAttribution;
  }

  if (round >= 2 && (role.key === 'plan' || role.key === 'attribute') && (!priorRounds || priorRounds.length === 0) && !unrecordedAttribution) {
    throw new CallFailure('invalid_parameters', `参数无效：第 ${round} 轮 ${role.stageLabel} 必须提供上一轮计划、测试执行回传或机械规则/失败分析历史（--brief-json 或 --prior-plans/--prior-returns/--prior-answers/--prior-notes），不能无历史重派`, BLIND_NEXT);
  }

  if (!compileBrief && runCtx && siblingItem !== undefined && (role.key === 'plan' || role.key === 'attribute')) {
    const inferredMode = options.priorAnswers && !options.priorReturns
      ? 'rework_gate'
      : round > 1
        ? 'rework_device'
        : 'initial';
    const idx = inferItemIndex(briefPath, options.itemPath, siblingItem);
    const siblingItemId = isRecord(siblingItem) && typeof siblingItem.id === 'string' ? siblingItem.id : undefined;
    const plumbCandidates = await loadPlumbCandidates(runCtx.directory, idx, siblingItemId);
    const siblingAutoid = isRecord(siblingItem) && isRecord(siblingItem.fields) && typeof siblingItem.fields.autoid === 'string' ? siblingItem.fields.autoid : '';
    const priorDeviceHistory = await loadPriorDeviceHistory(runCtx.directory, siblingAutoid, cwd.canonical);
    const built = buildSingleCaseStructuredBrief({
      priorDeviceHistory,
      ctx: runCtx,
      item: siblingItem,
      index: idx,
      round,
      mode: inferredMode,
      targetPlanPath: outPath,
      ...(plumbCandidates ? { plumbCandidates } : {}),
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
  const resolvedReferences = await readVerifiedRoleReferences(packReal, role);
  const frozenRunDir = options.runDir !== undefined && (role.key === 'plan' || role.key === 'recompose') ? resolveRunDirectory(options.runDir, cwd).canonical : undefined;
  const irRunDir = role.key === 'plan' ? (frozenRunDir ?? runCtx?.directory) : undefined;
  const irSchemaSummary = irRunDir ? await summarizeRunPlanSchema(irRunDir) : null;
  const hostRead = role.key === 'plan' ? await resolveHostReadConfig(cwd, options, irRunDir, compileBrief) : undefined;
  const scope = role.key === 'fidelity' ? undefined : fidelityScope(siblingFields);
  let brief = renderTaskBrief({
    ...(caseTitle === undefined ? {} : { caseTitle }),
    casePath: scope?.path, executionContext: scope?.execution_context,
    role,
    ...(frozenRunDir === undefined ? {} : { frozenRunDir }),
    ...(irSchemaSummary ? { irSchemaSummary } : {}),
    ...(hostRead ? { hostRead } : {}),
    caseRef,
    briefPath,
    outPath,
    skillDir: packReal,
    resolvedReferences,
    scopeText,
    note: options.note,
    round,
    ...(compileBrief ? { compileBrief } : {}),
    ...(priorRounds && streak ? { priorRounds, streak } : {}),
    ...(unrecordedAttribution ? { unrecordedAttribution } : {}),
  });
  if (role.key === 'attribute' && runCtx?.runMeta.build) {
    const product = [runCtx.runMeta.product, runCtx.runMeta.version].filter(Boolean).join(' ');
    brief += `\n\n## Locked build for this run\n\`${runCtx.runMeta.build}\`${product ? ` (${product})` : ''}: this is the \`build\` recorded in run.json—compare device-reported versions against it.`;
  }
  if (options.runDir !== undefined) {
    const sourceDir = resolveRunDirectory(options.runDir, cwd);
    const manifestStat = await lstat(join(sourceDir.canonical, 'sources.json')).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (manifestStat) {
      const materials = await readSourceManifest(sourceDir.canonical);
      const sized = async (path: string | null): Promise<{ bytes?: number }> => { if (path === null) return {}; const st = await lstat(join(cwd.canonical, path)).catch(() => null); return st?.isFile() ? { bytes: st.size } : {}; };
      const rows: string[] = [];
      for (const material of materials) {
        const path = material.file === null ? null : join(sourceDir.relative, material.file);
        rows.push(JSON.stringify({ slot: material.slot, reference: material.reference, path, ...(await sized(path)), sha256: material.sha256, ...(material.withheld ? { missing: material.withheld } : {}) }));
      }
      const record = await sized(join(sourceDir.relative, 'run.json'));
      brief += '\n\n## Verified source files\n' + rows.join('\n') + (record.bytes === undefined ? '' : `\nRun record ${join(sourceDir.relative, 'run.json')} is ${sizeWords(record.bytes)} (full Hub frozen snapshot for programmatic checks); everything needed for this case is in the listed input files and lookup tool output.`);
    } else brief += '\n\n## Missing source manifest\nsources.json is missing; don\'t guess local filenames from slot names. The coordinator needs to supply this run\'s source manifest.';
  }
  // Decision 263. The failure analysis is handed its material: what the program can establish from the device returns of this round is in the
  // task file, checked against the files. The writer of a rework is handed the entries of the commands the plan that ran sends, and of
  // those the analysis asked to be looked at, so that it looks up only what is new.
  let packet: FailurePacketBuilt | null = null;
  const packName = 'case-compile@' + String(JSON.parse(await readFile(join(packReal, 'pack.json'), 'utf8').catch(() => '{}')).version ?? '');
  if (role.key === 'attribute') {
    const made = await makeFailurePacket({ cwd: cwd.canonical, returnsHint: briefPath, outPath, caseIds, round, pack: packName, knowledge: runCtx?.knowledge ?? null, priorRounds: priorRounds ?? [] });
    if ('skipped' in made) brief += '\n\n## Material of this failure\nNot attached: ' + made.skipped + '. Read the device returns named above.';
    else { packet = made; brief += '\n\n' + made.rendered; }
  }
  if (role.key === 'plan' && options.priorReturns !== undefined && options.priorReturns.trim() !== '') {
    const lastReturns = options.priorReturns.split(',').map((p) => p.trim()).filter(Boolean).at(-1)!, lastNotes = options.priorNotes?.split(',').map((p) => p.trim()).filter(Boolean).at(-1);
    const hints = lastNotes === undefined ? null : await readFile(join(cwd.canonical, dirname(lastNotes), 'analysis', basename(outPath, '.json') + '.hints.json'), 'utf8').then((t) => JSON.parse(t) as { commands_to_check?: unknown }).catch(() => null);
    const asked = Array.isArray(hints?.commands_to_check) ? hints.commands_to_check.filter((c): c is string => typeof c === 'string') : [];
    const made = await makeFailurePacket({ cwd: cwd.canonical, returnsHint: lastReturns, outPath, caseIds, round: round - 1, pack: packName, knowledge: runCtx?.knowledge ?? null, extraCommands: asked });
    if (!('skipped' in made) && made.packet.commands.length) brief += '\n\n' + renderCommandEntries(made.packet.commands, made.packet.unknown.filter((u) => u.includes('command tree')));
  }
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
  const resolved = resolveInsideCwd(cwd, taskFileArg, '--task-file', '如 briefs/0.task.md');
  if (resolved.relative === '.') {
    throw new CallFailure('invalid_parameters', '参数无效：--task-file 必须指向工作目录下的具体 .md 文件（如 briefs/0.task.md）。请修改参数后重试', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  let probePath = resolved.lexical;
  while (probePath !== cwd.canonical && probePath !== cwd.lexical) {
    const st = await lstat(probePath).catch(() => null);
    if (st?.isSymbolicLink()) {
      throw new CallFailure('invalid_parameters', `参数无效：--task-file 路径包含符号链接 ${probePath.slice(probePath.lastIndexOf('/') + 1)}`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    if (probePath === resolved.lexical && st?.isDirectory()) {
      throw new CallFailure('invalid_parameters', `参数无效：--task-file 指向了已存在的目录 ${resolved.relative}，必须写具体 .md 文件路径`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    const parent = dirname(probePath);
    if (parent === probePath) break;
    probePath = parent;
  }
  const rel = resolved.relative;
  if (!rel.endsWith('.md')) {
    throw new CallFailure('invalid_parameters', `参数无效：--task-file 必须是 .md 文件路径（当前收到 ${rel}，如 briefs/0.task.md）`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  const normalizedProtected = new Set(
    protectedPaths
      .filter((p): p is string => typeof p === 'string' && p.length > 0)
      .map((p) => resolveInsideCwd(cwd, p, '--task-file').relative),
  );
  if (normalizedProtected.has(rel)) {
    throw new CallFailure('invalid_parameters', `参数无效：--task-file 路径 ${rel} 不能与输入、范围或目标输出文件相同`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    `> Note: this task file contains ${longIndices.length} verbatim line(s) longer than ${VERBATIM_LINE_DISCLOSURE_THRESHOLD} chars (unwrapped, preserved byte-for-byte). \`read_file\` shows only the first 2000 chars of a line; to read truncated lines in full, inspect these 1-based line numbers or the source file within allowed paths:`,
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
}): string {
  const longHint = params.longLineCount > 0
    ? `; includes ${params.longLineCount} verbatim line(s) > ${VERBATIM_LINE_DISCLOSURE_THRESHOLD} chars—see line numbers at file top`
    : '';
  return [
    `Run round ${params.round} ${params.roleStageLabel} for \`${params.caseRef}\` using \`subagent_type="${params.subagentType}"\`.`,
    `- Task file: ${params.taskFile} (${params.lineCount} lines${longHint})`,
    ...(params.handBack ? [`Read \`${params.taskFile}\` completely with \`read_file\`, then hand back the structured conclusion. Write no file.`] : [`- Output file: ${params.outPath}`, `Read \`${params.taskFile}\` completely with \`read_file\`, write only \`${params.outPath}\`, and reply concisely with the path.`]),
  ].join('\n');
}

async function stageTaskBrief(options: WriteTaskBriefOptions): Promise<{
  canonical: string;
  bytes: Buffer;
  packet: { canonical: string; bytes: Buffer } | null;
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
  const dispatchPrompt = renderTaskDispatchPrompt({
    subagentType: subagentTypeFor(meta.role),
    roleStageLabel: meta.role.stageName,
    caseRef: meta.caseRef,
    round: meta.round,
    taskFile: taskResolved.relative,
    outPath: meta.outPath,
    lineCount: formatted.lineCount,
    longLineCount: formatted.longLines.length,
    skillDir: meta.skillDir,
    handBack: meta.packet !== null,
  });
  return {
    canonical: taskResolved.canonical,
    bytes,
    packet: meta.packet === null ? null : { canonical: join(meta.cwd.canonical, meta.packet.file), bytes: Buffer.from(JSON.stringify(meta.packet.packet, null, 1) + '\n', 'utf8') },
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
  if (staged.packet) { await mkdir(dirname(staged.packet.canonical), { recursive: true }); await writeFile(staged.packet.canonical, staged.packet.bytes); }
  return staged.result;
}

function optionalTaskField(entry: Record<string, unknown>, key: string): string | undefined {
  const val = entry[key];
  if (val === undefined) return undefined;
  if (typeof val !== 'string' || !val.trim()) {
    throw new CallFailure('invalid_parameters', `参数无效：批量任务项字段 ${key} 必须是非空字符串。请修改批量清单后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：未知子代理角色 ${args.role}。可用：recompose、write、fidelity、attribution`, BLIND_NEXT);
  }
  const batchTarget = resolveInsideCwd(cwd, args.batch!, '--batch');
  const st = await lstat(batchTarget.lexical).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') {
      throw new CallFailure('not_found', `不存在：找不到 --batch 路径 ${args.batch}。请检查路径并确认文件或目录已生成后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    throw err;
  });
  if (st.isSymbolicLink()) {
    throw new CallFailure('invalid_parameters', `参数无效：--batch 路径 ${args.batch} 不能是符号链接。请改用工作目录内的真实路径后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }

  const baseDefaults = {
    ...(args.scope !== undefined ? { scopePath: args.scope } : {}),
    ...(args.note !== undefined ? { note: args.note } : {}),
    ...(args.round !== undefined ? { round: args.round } : {}),
    ...(args.run !== undefined ? { runDir: args.run } : {}),
    packRoot: packReal,
    cwd: cwd.canonical,
  };

  if (st.isDirectory()) {
    if (role.key !== 'fidelity') {
      throw new CallFailure('invalid_parameters', '参数无效：目录形式的 --batch 目前仅支持保真检查（--role fidelity，扫描 *.brief.json）；脚本编写/重组请传入批量任务清单 JSON', BLIND_NEXT);
    }
    if (!args['task-dir']) {
      throw new CallFailure('invalid_parameters', '参数无效：使用目录形式的 --batch 时必须同时指定 --task-dir <检查任务目录>', BLIND_NEXT);
    }
    if (args.run !== undefined || args['brief-json'] !== undefined || args['prior-plans'] !== undefined || args['prior-returns'] !== undefined || args['prior-answers'] !== undefined || args['prior-notes'] !== undefined) {
      throw new CallFailure('invalid_parameters', FIDELITY_BLIND_ERROR, BLIND_NEXT);
    }
    const batchDir = resolveExistingDirInsideCwd(cwd, args.batch!, '--batch');
    const taskDir = resolveInsideCwd(cwd, args['task-dir'], '--task-dir');
    const outDir = args['out-dir'] ? resolveInsideCwd(cwd, args['out-dir'], '--out-dir') : batchDir;
    const files = (await readdir(batchDir.canonical)).filter((n) => n.endsWith('.brief.json')).sort();
    if (!files.length) {
      throw new CallFailure('not_found', `不存在：--batch 目录 ${batchDir.relative} 下没有 .brief.json 文件。请先运行 fidelity-brief.ts 生成检查目录后再试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    const jobs: WriteTaskBriefOptions[] = [];
    for (const fileName of files) {
      const briefFile = resolveExistingFileInsideCwd(cwd, join(batchDir.relative, fileName), '--batch');
      const parsed = parsedPlanFile(fileName, await readFile(briefFile.canonical));
      if (!isRecord(parsed)) {
        throw new CallFailure('invalid_parameters', `参数无效：${briefFile.relative} 不是合法的 JSON 对象。请检查并重新生成该 .brief.json 后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：--batch ${args.batch} 必须是普通 JSON 文件或保真检查目录。请检查 --batch 路径后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
    throw new CallFailure('invalid_parameters', `参数无效：--batch 清单 ${batchFile.relative} 必须是任务数组或含 tasks 数组的对象。请修改清单格式后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  if (!rawTasks.length) {
    throw new CallFailure('invalid_parameters', `参数无效：--batch 清单 ${batchFile.relative} 为空。请至少填入一项任务后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
  }
  return rawTasks.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new CallFailure('invalid_parameters', `参数无效：--batch 第 ${idx + 1} 项必须是对象。请修改批量清单后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    const merged: Record<string, unknown> = { ...fileDefaults, ...entry };
    const caseRef = optionalTaskField(merged, 'case');
    const briefPath = optionalTaskField(merged, 'brief');
    const outPath = optionalTaskField(merged, 'out');
    const taskFilePath = optionalTaskField(merged, 'task_file');
    if (!caseRef || !briefPath || !outPath || !taskFilePath) {
      throw new CallFailure('invalid_parameters', `参数无效：--batch 第 ${idx + 1} 项必须包含 case、brief、out、task_file 字段。请补齐必填字段后重试`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
  '  attribution   Generate task brief for single-case test-execution failure attribution (alias: attribute)',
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

export async function main(argv: string[]): Promise<number> {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      process.stdout.write(HELP_TEXT + '\n');
      return 0;
    }
    const args = parseCliOptions(argv, OPTIONS, USAGE);
    if (args.batch !== undefined) {
      if (args.case !== undefined || args.brief !== undefined || args.out !== undefined || args['task-file'] !== undefined) {
        throw new CallFailure('invalid_parameters', '参数无效：--batch 模式不能同时传入单条参数 --case/--brief/--out/--task-file', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
      }
      const cwd = resolveCwdRoots();
      const jobSpecs = await resolveBatchItems(args, cwd, DEFAULT_PACK_ROOT);
      const stagedList: Array<Awaited<ReturnType<typeof stageTaskBrief>>> = [];
      const seenTaskFiles = new Set<string>();
      for (const spec of jobSpecs) {
        const staged = await stageTaskBrief(spec);
        if (seenTaskFiles.has(staged.canonical)) {
          throw new CallFailure('invalid_parameters', `参数无效：批量任务中存在重复的目标任务文件 ${staged.result.taskFile}`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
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
      throw new CallFailure('invalid_parameters', '参数无效：--task-dir 与 --out-dir 只能配合 --batch 使用', "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }
    const missingSingle = (['case', 'brief', 'out', 'task-file'] as const).filter((k) => !args[k]);
    if (missingSingle.length) {
      throw new CallFailure('invalid_parameters', `参数无效：缺少 ${missingSingle.map((k) => '--' + k).join('、')}。用法：${USAGE}`, "请检查当前角色、工作目录内的输入输出路径和任务参数后重试 task-brief.ts");
    }

    const written = await writeTaskBrief({
      role: args.role!,
      caseRef: args.case!,
      briefPath: args.brief!,
      outPath: args.out!,
      taskFilePath: args['task-file']!,
      ...(args.scope !== undefined ? { scopePath: args.scope } : {}),
      ...(args.note !== undefined ? { note: args.note } : {}),
      ...(args.round !== undefined ? { round: args.round } : {}),
      ...(args.run !== undefined ? { runDir: args.run } : {}),
      ...(args['brief-json'] !== undefined ? { briefJsonPath: args['brief-json'] } : {}),
      ...(args.item !== undefined ? { itemPath: args.item } : {}),
      ...(args['prior-plans'] !== undefined ? { priorPlans: args['prior-plans'] } : {}),
      ...(args['prior-returns'] !== undefined ? { priorReturns: args['prior-returns'] } : {}),
      ...(args['prior-answers'] !== undefined ? { priorAnswers: args['prior-answers'] } : {}),
      ...(args['prior-notes'] !== undefined ? { priorNotes: args['prior-notes'] } : {}),
      ...(args.booking !== undefined ? { booking: args.booking } : {}),
      ...(args.inventory !== undefined ? { inventory: args.inventory } : {}),
      ...(args.bed !== undefined ? { bed: args.bed } : {}),
    });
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
