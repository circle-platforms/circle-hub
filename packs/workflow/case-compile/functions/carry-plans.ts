import { CallFailure, isRecord } from './text.ts';
import { planStateOf } from './plan-state.ts';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { canonicalJson } from './canonical-json.ts';
import { fidelityScope, fidelityBrief, fidelityProblems, fidelityJudgmentProblems } from './fidelity.ts';
import { RUN_ID } from './generated/skills/run-tools/hub-client/index.ts';
import { planDataOf } from './subject.ts';
import { overlayOf, readLateFile, recompositionRecordOf } from './late.ts';
import { briefFile, verdictFile } from './fidelity-brief.ts';
import { parsedPlanFile } from '../tools/submit-plans.ts';
import {
  resolveCwdRoots,
  resolveExistingDirInsideCwd,
  resolveExistingFileInsideCwd,
  resolveInsideCwd,
  type ResolvedCwd,
} from '../tools/workspace-path.ts';

export interface CarryPlansOptions {
  source: string;
  target: string;
  plans: string;
  sourcePlans?: string;
  briefs?: string;
  sourceBriefs?: string;
  rework?: readonly string[];
  exclude?: readonly string[];
}

export interface CarryManifest {
  schema: 'carry-plans@1';
  source_run: string;
  target_run: string;
  carried: Array<Record<string, unknown>>;
  needs_recheck: string[];
  skipped: {
    rework: string[];
    excluded: string[];
    out_of_scope: string[];
    spec_changed: string[];
    missing_in_target: string[];
  };
  written: number;
}

export interface CarryIo {
  readBack?: (path: string) => Promise<Uint8Array>;
  writeExclusive?: (path: string, bytes: Uint8Array) => Promise<void>;
}

interface RunItemEntry {
  id: string;
  autoid: string | null;
  fields: Record<string, unknown>;
  late?: Record<string, unknown>;
}

interface ParsedRun {
  run: string;
  groups: unknown;
  product: string | null;
  build: string | null;
  scopeCases: Set<string> | null;
  excluded: Set<string>;
  items: RunItemEntry[];
  byId: Map<string, RunItemEntry>;
}

interface PlannedWrite {
  canonical: string;
  relative: string;
  bytes: Buffer;
  sha256: string;
  dirCanonical: string;
}

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function parseIdList(raw: readonly string[] | undefined, flag: string): Set<string> {
  if (raw === undefined) return new Set();
  const tokens = raw.map((s) => s.trim());
  if (tokens.some((s) => !s)) {
    throw new CallFailure('invalid_parameters', `参数无效：${flag} 必须是非空标识列表`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试结转");
  }
  return new Set(tokens);
}

function optionalStringField(obj: Record<string, unknown>, key: string): string | null {
  const val = obj[key];
  if (val === undefined || val === null) return null;
  if (typeof val !== 'string' || !val.trim()) {
    throw new CallFailure('invalid_parameters', `参数无效：run.json 字段 ${key} 格式无效`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  return val;
}

async function readRunRecord(cwd: ResolvedCwd, dirRel: string, label: string): Promise<ParsedRun> {
  const file = resolveExistingFileInsideCwd(cwd, join(dirRel, 'run.json'), `${label}/run.json`);
  const raw = parsedPlanFile(`${label}/run.json`, await readFile(file.canonical));
  if (!isRecord(raw) || typeof raw.run !== 'string' || !RUN_ID.test(raw.run) || !Array.isArray(raw.items)) {
    throw new CallFailure('invalid_parameters', `参数无效：${label}/run.json 不是有效的运行记录`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  const params = isRecord(raw.parameters) ? raw.parameters : {};
  const excluded = new Set<string>(
    Array.isArray(params.exclude) ? params.exclude.filter((v): v is string => typeof v === 'string' && v.length > 0) : [],
  );
  let scopeCases: Set<string> | null = null;
  if (params.scope !== undefined) {
    if (
      !isRecord(params.scope) ||
      !Array.isArray(params.scope.cases) ||
      !params.scope.cases.length ||
      params.scope.cases.some((c) => typeof c !== 'string' || !c)
    ) {
      throw new CallFailure('invalid_parameters', `参数无效：${label}/run.json 的 parameters.scope 无效`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
    }
    scopeCases = new Set(params.scope.cases as string[]);
  }
  const items: RunItemEntry[] = [];
  const byId = new Map<string, RunItemEntry>();
  const seenAutoids = new Set<string>();
  const late = readLateFile(dirname(file.canonical), raw.run);
  for (const item of raw.items) {
    if (!isRecord(item) || typeof item.id !== 'string' || !item.id) {
      throw new CallFailure('invalid_parameters', `参数无效：${label}/run.json 中存在缺少 id 的条目`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
    }
    if (byId.has(item.id)) {
      throw new CallFailure('invalid_parameters', `参数无效：${label}/run.json 存在重复条目 ${item.id}`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
    }
    const fields = isRecord(item.fields) ? item.fields : {};
    const autoid =
      typeof fields.autoid === 'string' && fields.autoid
        ? fields.autoid
        : typeof fields.case_id === 'string' && fields.case_id
          ? fields.case_id
          : null;
    if (autoid) {
      if (seenAutoids.has(autoid)) {
        throw new CallFailure('invalid_parameters', `参数无效：${label}/run.json 存在重复 autoid ${autoid}`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
      seenAutoids.add(autoid);
    }
    const overlay = overlayOf(late, item.id);
    const entry: RunItemEntry = { id: item.id, autoid, fields, ...(overlay !== undefined ? { late: overlay } : {}) };
    items.push(entry);
    byId.set(item.id, entry);
  }
  return {
    run: raw.run,
    groups: raw.groups,
    product: optionalStringField(raw, 'product'),
    build: optionalStringField(raw, 'build'),
    scopeCases,
    excluded,
    items,
    byId,
  };
}

function assertCompatibleRuns(source: ParsedRun, target: ParsedRun): void {
  if (source.run === target.run) {
    throw new CallFailure('invalid_parameters', `参数无效：--source 与 --target 指向同一个运行 ${source.run}，同一运行直接重新提交即可，无需结转`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  if (source.product !== target.product) {
    throw new CallFailure('invalid_parameters', `参数无效：--source（product=${source.product ?? '无'}）与 --target（product=${target.product ?? '无'}）产品不一致，拒绝结转`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  if (source.build !== target.build) {
    throw new CallFailure('invalid_parameters', `参数无效：--source（build=${source.build ?? '无'}）与 --target（build=${target.build ?? '无'}）构建不一致，拒绝结转`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
}

function recompositionOf(item: RunItemEntry): unknown {
  return recompositionRecordOf(item);
}

function itemSpecEqual(source: RunItemEntry, target: RunItemEntry): boolean {
  return (
    canonicalJson(recompositionOf(source) ?? null) === canonicalJson(recompositionOf(target) ?? null) &&
    canonicalJson(source.fields.execution_context ?? null) === canonicalJson(target.fields.execution_context ?? null) &&
    canonicalJson(source.fields.path ?? null) === canonicalJson(target.fields.path ?? null) &&
    canonicalJson(source.fields.steps ?? null) === canonicalJson(target.fields.steps ?? null) &&
    canonicalJson(source.fields.expected_nodes ?? null) === canonicalJson(target.fields.expected_nodes ?? null)
  );
}

function cloneWithoutFidelity(data: unknown): Record<string, unknown> {
  if (!isRecord(data)) return {};
  const { fidelity: _dropped, ...rest } = data;
  return rest;
}

function stripFidelityFromPlan(parsed: Record<string, unknown>): Buffer {
  const slots = isRecord(parsed.slots) ? parsed.slots : {};
  const planList = Array.isArray(slots.plan) ? slots.plan : [];
  const nextPlan = planList.map((entry, idx) => {
    if (idx !== 0 || !isRecord(entry) || !isRecord(entry.data)) return entry;
    const { fidelity: _dropped, ...cleanData } = entry.data;
    return { ...entry, data: cleanData };
  });
  return Buffer.from(JSON.stringify({ ...parsed, slots: { ...slots, plan: nextPlan } }, null, 2) + '\n');
}

function normalizeDisclosureFields(obj: Record<string, unknown>): { value: Record<string, unknown>; changed: boolean } {
  let changed = false;
  const next: Record<string, unknown> = { ...obj };
  if (next.status === '未确认') { next.status = 'unconfirmed'; changed = true; }
  if (next.decided_by === '模型') { next.decided_by = 'model'; changed = true; }
  return { value: changed ? next : obj, changed };
}

function normalizeFidelityRecord(raw: unknown): { value: unknown; changed: boolean } {
  if (!isRecord(raw)) return { value: raw, changed: false };
  let changed = false;
  const next: Record<string, unknown> = { ...raw };
  if (isRecord(raw.model_disclosure)) {
    const md = normalizeDisclosureFields(raw.model_disclosure);
    if (md.changed) { next.model_disclosure = md.value; changed = true; }
  }
  if (Array.isArray(raw.steps)) {
    let stepsChanged = false;
    const nextSteps = raw.steps.map((step) => {
      if (!isRecord(step) || !isRecord(step.model_judgment)) return step;
      const mj = normalizeDisclosureFields(step.model_judgment);
      if (!mj.changed) return step;
      stepsChanged = true;
      return { ...step, model_judgment: mj.value };
    });
    if (stepsChanged) { next.steps = nextSteps; changed = true; }
  }
  return { value: changed ? next : raw, changed };
}

function normalizePlanFidelityBytes(parsed: Record<string, unknown>, rawBytes: Buffer): Buffer {
  const slots = isRecord(parsed.slots) ? parsed.slots : null;
  if (!slots || !Array.isArray(slots.plan) || !slots.plan.length) return rawBytes;
  const first = slots.plan[0];
  if (!isRecord(first) || !isRecord(first.data) || first.data.fidelity === undefined) return rawBytes;
  const norm = normalizeFidelityRecord(first.data.fidelity);
  if (!norm.changed) return rawBytes;
  const nextPlan = slots.plan.map((entry, idx) =>
    idx === 0 && isRecord(entry) && isRecord(entry.data)
      ? { ...entry, data: { ...entry.data, fidelity: norm.value } }
      : entry,
  );
  return Buffer.from(JSON.stringify({ ...parsed, slots: { ...slots, plan: nextPlan } }, null, 2) + '\n');
}

async function verifySourceBriefPair(
  cwd: ResolvedCwd,
  sourceBriefsRel: string,
  base: string,
  brief: NonNullable<ReturnType<typeof fidelityBrief>>,
): Promise<{ briefBytes: Buffer; verdictBytes: Buffer; briefName: string; verdictName: string } | null> {
  const briefPathStr = briefFile(sourceBriefsRel, base, brief.brief_sha256);
  const verdictPathStr = verdictFile(sourceBriefsRel, base, brief.brief_sha256);
  let resolvedBrief: ReturnType<typeof resolveExistingFileInsideCwd>;
  let resolvedVerdict: ReturnType<typeof resolveExistingFileInsideCwd>;
  try {
    resolvedBrief = resolveExistingFileInsideCwd(cwd, briefPathStr, '--source-briefs');
    resolvedVerdict = resolveExistingFileInsideCwd(cwd, verdictPathStr, '--source-briefs');
  } catch {
    return null;
  }
  const briefBytes = await readFile(resolvedBrief.canonical);
  const verdictBytes = await readFile(resolvedVerdict.canonical);
  let parsedBrief: unknown;
  let parsedVerdict: unknown;
  try {
    parsedBrief = parsedPlanFile(basename(briefPathStr), briefBytes);
    parsedVerdict = parsedPlanFile(basename(verdictPathStr), verdictBytes);
  } catch {
    return null;
  }
  if (canonicalJson(parsedBrief) !== canonicalJson(brief)) return null;
  if (fidelityJudgmentProblems(brief, parsedVerdict).problems.length > 0) return null;
  const normalizedVerdict = normalizeFidelityRecord(parsedVerdict);
  const outVerdictBytes = normalizedVerdict.changed
    ? Buffer.from(JSON.stringify(normalizedVerdict.value, null, 2) + '\n')
    : Buffer.from(verdictBytes);
  return {
    briefBytes: Buffer.from(briefBytes),
    verdictBytes: outVerdictBytes,
    briefName: basename(briefPathStr),
    verdictName: basename(verdictPathStr),
  };
}

async function stageWrite(
  cwd: ResolvedCwd,
  dirRelative: string,
  dirCanonical: string,
  fileName: string,
  bytes: Buffer,
  stagedPaths: Set<string>,
): Promise<PlannedWrite> {
  const relArg = join(dirRelative, fileName);
  const target = resolveInsideCwd(cwd, relArg, '输出目标');
  if (stagedPaths.has(target.canonical)) {
    throw new CallFailure('occupied', `已被占用：两个条目要写同一个输出文件 ${target.relative}。请检查来源条目后重试`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  stagedPaths.add(target.canonical);
  const existing = await lstat(target.lexical).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing !== null) {
    throw new CallFailure('occupied', `已被占用：输出文件 ${target.relative} 已存在，不覆盖。请另选新目录或清理后再结转`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
  }
  return {
    canonical: target.canonical,
    relative: target.relative,
    bytes,
    sha256: sha256Hex(bytes),
    dirCanonical,
  };
}

async function resolveDestDir(cwd: ResolvedCwd, arg: string, label: string): Promise<{ canonical: string; relative: string }> {
  const checked = resolveInsideCwd(cwd, arg, label);
  const st = await lstat(checked.lexical).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (st !== null) {
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new CallFailure('invalid_parameters', `参数无效：${label} ${arg} 必须是普通目录且不能是符号链接`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
    }
  }
  return { canonical: checked.canonical, relative: checked.relative };
}

export async function carryPlansRun(input: CarryPlansOptions, io: CarryIo = {}): Promise<CarryManifest> {
  if ((input.briefs !== undefined) !== (input.sourceBriefs !== undefined)) {
    throw new CallFailure('invalid_parameters', '参数无效：传入 briefs 与 sourceBriefs 时必须成对提供', "请检查源目标运行的身份、范围和计划对应关系，修正后重试结转");
  }

  const cwd = resolveCwdRoots();
  const sourceDir = resolveExistingDirInsideCwd(cwd, input.source, 'source');
  const targetDir = resolveExistingDirInsideCwd(cwd, input.target, 'target');
  if (sourceDir.canonical === targetDir.canonical) {
    throw new CallFailure('invalid_parameters', '参数无效：source 与 target 不能是同一个目录', "请检查源目标运行的身份、范围和计划对应关系，修正后重试结转");
  }

  const sourcePlansArg = input.sourcePlans ?? join(sourceDir.relative, 'plans');
  const sourcePlans = resolveExistingDirInsideCwd(cwd, sourcePlansArg, 'sourcePlans');
  const destPlans = await resolveDestDir(cwd, input.plans, 'plans');
  if (sourcePlans.canonical === destPlans.canonical) {
    throw new CallFailure('invalid_parameters', '参数无效：sourcePlans 与 plans 不能是同一个目录', "请检查源目标运行的身份、范围和计划对应关系，修正后重试结转");
  }

  const sourceBriefs = input.sourceBriefs
    ? resolveExistingDirInsideCwd(cwd, input.sourceBriefs, 'sourceBriefs')
    : null;
  const destBriefs = input.briefs ? await resolveDestDir(cwd, input.briefs, 'briefs') : null;
  if (sourceBriefs && destBriefs && sourceBriefs.canonical === destBriefs.canonical) {
    throw new CallFailure('invalid_parameters', '参数无效：sourceBriefs 与 briefs 不能是同一个目录', "请检查源目标运行的身份、范围和计划对应关系，修正后重试结转");
  }

  const sourceRun = await readRunRecord(cwd, sourceDir.relative, '--source');
  const targetRun = await readRunRecord(cwd, targetDir.relative, '--target');
  assertCompatibleRuns(sourceRun, targetRun);

  const extraExcluded = parseIdList(input.exclude, 'exclude');
  const excluded = new Set([...targetRun.excluded, ...extraExcluded]);
  const rework = parseIdList(input.rework, 'rework');

    const names = (await readdir(sourcePlans.canonical)).filter((n) => n.endsWith('.json')).sort();
    if (!names.length) {
      throw new CallFailure('not_found', `不存在：${sourcePlans.relative} 中没有任何自动化用例 .json 文件`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
    }

    const seenSourceItems = new Set<string>();
    const stagedPaths = new Set<string>();
    const plannedWrites: PlannedWrite[] = [];
    const needsRecheck: string[] = [];
    const skipped = {
      rework: [] as string[],
      excluded: [] as string[],
      out_of_scope: [] as string[],
      spec_changed: [] as string[],
      missing_in_target: [] as string[],
    };

    interface StagedRecord {
      item: string;
      autoid: string | null;
      sourceFile: string;
      planWrite: PlannedWrite;
      fidelity: 'reused' | 'stripped' | 'not_needed';
      briefWrite?: PlannedWrite;
      verdictWrite?: PlannedWrite;
    }
    const records: StagedRecord[] = [];

    for (const fileName of names) {
      const planRel = join(sourcePlans.relative, fileName);
      const srcFile = resolveExistingFileInsideCwd(cwd, planRel, '--source-plans');
      const rawBytes = Buffer.from(await readFile(srcFile.canonical));
      const parsed = parsedPlanFile(fileName, rawBytes);
      if (!isRecord(parsed) || typeof parsed.item !== 'string' || !parsed.item || typeof parsed.handling !== 'string') {
        throw new CallFailure('invalid_parameters', `参数无效：${srcFile.relative} 不是合法的单条自动化用例 JSON`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
      if (seenSourceItems.has(parsed.item)) {
        throw new CallFailure('invalid_parameters', `参数无效：--source-plans 中条目 ${parsed.item} 存在多份自动化用例文件。请只保留一份后重试`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
      seenSourceItems.add(parsed.item);

      const sourceItem = sourceRun.byId.get(parsed.item);
      const targetItem = targetRun.byId.get(parsed.item);
      if (!targetItem) {
        skipped.missing_in_target.push(sourceItem?.autoid ?? parsed.item);
        continue;
      }
      if (sourceItem && sourceItem.autoid !== targetItem.autoid) {
        throw new CallFailure('invalid_parameters', `参数无效：条目 ${parsed.item} 在源/目标运行间的 autoid 不一致`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
      const key = targetItem.autoid ?? targetItem.id;

      if (excluded.has(key) || !planStateOf(parsed, excluded).process && parsed.handling !== 'skipped') {
        skipped.excluded.push(key);
        continue;
      }
      if (targetRun.scopeCases && (!targetItem.autoid || !targetRun.scopeCases.has(targetItem.autoid))) {
        skipped.out_of_scope.push(key);
        continue;
      }
      if (rework.has(key) || rework.has(targetItem.id)) {
        skipped.rework.push(key);
        continue;
      }
      if (!sourceItem || !itemSpecEqual(sourceItem, targetItem)) {
        skipped.spec_changed.push(key);
        continue;
      }

      if (!planStateOf(parsed).process) {
        const planWrite = await stageWrite(cwd, destPlans.relative, destPlans.canonical, fileName, rawBytes, stagedPaths);
        records.push({ item: parsed.item, autoid: targetItem.autoid, sourceFile: srcFile.relative, planWrite, fidelity: 'not_needed' });
        plannedWrites.push(planWrite);
        continue;
      }

      const data = planDataOf(parsed);
      const cleanData = cloneWithoutFidelity(data);
      const brief = fidelityBrief(targetItem.id, recompositionOf(targetItem), cleanData, fidelityScope(targetItem.fields, targetRun));
      if (brief === null) {
        const hadStrayFidelity = isRecord(data) && data.fidelity !== undefined;
        const outBytes = hadStrayFidelity ? stripFidelityFromPlan(parsed) : rawBytes;
        const planWrite = await stageWrite(cwd, destPlans.relative, destPlans.canonical, fileName, outBytes, stagedPaths);
        records.push({
          item: parsed.item,
          autoid: targetItem.autoid,
          sourceFile: srcFile.relative,
          planWrite,
          fidelity: hadStrayFidelity ? 'stripped' : 'not_needed',
        });
        plannedWrites.push(planWrite);
        continue;
      }

      const embeddedFidelity = isRecord(data) ? data.fidelity : undefined;
      let fidelityOk =
        isRecord(embeddedFidelity) &&
        embeddedFidelity.brief_sha256 === brief.brief_sha256 &&
        fidelityProblems(brief, embeddedFidelity).problems.length === 0;

      let briefPair: Awaited<ReturnType<typeof verifySourceBriefPair>> = null;
      if (fidelityOk && sourceBriefs) {
        const base = basename(fileName, '.json');
        briefPair = await verifySourceBriefPair(cwd, sourceBriefs.relative, base, brief);
        if (!briefPair) fidelityOk = false;
      }

      if (fidelityOk) {
        const outBytes = normalizePlanFidelityBytes(parsed, rawBytes);
        const planWrite = await stageWrite(cwd, destPlans.relative, destPlans.canonical, fileName, outBytes, stagedPaths);
        plannedWrites.push(planWrite);
        let briefWrite: PlannedWrite | undefined;
        let verdictWrite: PlannedWrite | undefined;
        if (briefPair && destBriefs) {
          briefWrite = await stageWrite(cwd, destBriefs.relative, destBriefs.canonical, briefPair.briefName, briefPair.briefBytes, stagedPaths);
          verdictWrite = await stageWrite(cwd, destBriefs.relative, destBriefs.canonical, briefPair.verdictName, briefPair.verdictBytes, stagedPaths);
          plannedWrites.push(briefWrite, verdictWrite);
        }
        records.push({
          item: parsed.item,
          autoid: targetItem.autoid,
          sourceFile: srcFile.relative,
          planWrite,
          fidelity: 'reused',
          briefWrite,
          verdictWrite,
        });
      } else {
        const strippedBytes = stripFidelityFromPlan(parsed);
        const planWrite = await stageWrite(cwd, destPlans.relative, destPlans.canonical, fileName, strippedBytes, stagedPaths);
        plannedWrites.push(planWrite);
        needsRecheck.push(planWrite.relative);
        records.push({
          item: parsed.item,
          autoid: targetItem.autoid,
          sourceFile: srcFile.relative,
          planWrite,
          fidelity: 'stripped',
        });
      }
    }

    const dirsToEnsure = new Set(plannedWrites.map((w) => w.dirCanonical));
    for (const dir of dirsToEnsure) {
      await mkdir(dir, { recursive: true });
    }

    const writeExclusive = io.writeExclusive ?? (async (path: string, bytes: Uint8Array) => {
      await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    });
    const readBack = io.readBack ?? (async (path: string) => readFile(path));

    for (const write of plannedWrites) {
      await writeExclusive(write.canonical, write.bytes);
      const st = await lstat(write.canonical);
      if (st.isSymbolicLink() || !st.isFile()) {
        throw new CallFailure('temporarily_unavailable', `暂时不可用：写入后重读发现 ${write.relative} 不是普通文件。请检查目标磁盘与目录状态后重试`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
      const diskBytes = await readBack(write.canonical);
      if (
        diskBytes.byteLength !== write.bytes.byteLength ||
        Buffer.compare(Buffer.from(diskBytes), write.bytes) !== 0 ||
        sha256Hex(diskBytes) !== write.sha256
      ) {
        throw new CallFailure('temporarily_unavailable', `暂时不可用：写入后重读 ${write.relative} 的字节或 SHA-256 与预期不符。请检查目标磁盘与目录状态后重试`, "请检查源目标运行的身份、范围和计划对应关系，修正后重试 carry-plans.ts");
      }
    }

    return {
      schema: 'carry-plans@1',
      source_run: sourceRun.run,
      target_run: targetRun.run,
      carried: records.map((r) => ({
        item: r.item,
        autoid: r.autoid,
        source_file: r.sourceFile,
        file: r.planWrite.relative,
        bytes: r.planWrite.bytes.byteLength,
        sha256: r.planWrite.sha256,
        verified: true,
        fidelity: r.fidelity,
        ...(r.briefWrite ? { brief_file: r.briefWrite.relative, brief_sha256: r.briefWrite.sha256, brief_verified: true } : {}),
        ...(r.verdictWrite ? { verdict_file: r.verdictWrite.relative, verdict_sha256: r.verdictWrite.sha256, verdict_verified: true } : {}),
      })),
      needs_recheck: needsRecheck,
      skipped,
      written: plannedWrites.length,
    };
}
