// Selective verification dispatch: skip unchanged reusable items that passed in an earlier run unless exclusions apply.
import { canonicalBytes, currentProjection, sha256Hex, type ActionBody, type Principal, type RecordsKit, type StoredRecord } from '../records/api.ts';
import { parseReference } from '../refs/api.ts';
import type { RunDetail } from '../ports.ts';
import { readRunJobs } from './read-runs.ts';
import { eventOf } from './journal.ts';
import { object } from './transport.ts';
import type { DispatchService } from './service.ts';
import type { VerificationPort, VerifiedInput } from './proof.ts';

export interface ReusedVerificationItem {
  item: string;
  reportRef: string;
  priorJob: string;
  row: Record<string, unknown>;
}

interface Substitutions {
  subjects: ReadonlyMap<string, string>;
  records: ReadonlyMap<string, string>;
  runs: ReadonlyMap<string, string>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const packBase = (pack: string): string => { const at = pack.indexOf('@'); return at >= 0 ? pack.slice(0, at) : pack; };
const shaOfSrc = (ref: string): string | null => /^src:([0-9a-f]{64})$/.exec(ref)?.[1] ?? null;

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = stripUndefined(v);
  return out;
}

/** Collect hash pairs between two corresponding field subtrees where both hold 64-hex digests at the same path. */
function collectFieldHashes(prev: unknown, curr: unknown, hashes: Map<string, string>): void {
  if (typeof prev === 'string' && typeof curr === 'string') {
    if (/^[0-9a-f]{64}$/.test(prev) && /^[0-9a-f]{64}$/.test(curr) && prev !== curr) hashes.set(prev, curr);
    return;
  }
  if (Array.isArray(prev) && Array.isArray(curr) && prev.length === curr.length) {
    for (let i = 0; i < prev.length; i++) collectFieldHashes(prev[i], curr[i], hashes);
    return;
  }
  if (isRecord(prev) && isRecord(curr)) {
    for (const key of Object.keys(prev)) {
      if (Object.hasOwn(curr, key)) collectFieldHashes(prev[key], curr[key], hashes);
    }
  }
}

function normalizeForPlanCompare(value: unknown, subst: Substitutions, hashes: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    for (const [prevSha, currSha] of subst.subjects) {
      if (value === `src:${prevSha}`) return `src:${currSha}`;
      if (value.startsWith(`src:${prevSha}/`)) return `src:${currSha}${value.slice(4 + prevSha.length)}`;
    }
    if (value.startsWith('rec:')) {
      const rest = value.slice(4);
      const next = subst.records.get(rest);
      if (next !== undefined) return `rec:${next}`;
    }
    if (subst.runs.has(value)) return subst.runs.get(value)!;
    if (hashes.has(value)) return hashes.get(value)!;
    return value;
  }
  if (Array.isArray(value)) return value.map((entry) => normalizeForPlanCompare(entry, subst, hashes));
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = normalizeForPlanCompare(entry, subst, hashes);
  }
  return out;
}

async function buildSubstitutions(records: Pick<RecordsKit, 'store'>, prevRun: RunDetail['run'], currRun: RunDetail['run']): Promise<Substitutions> {
  const subjects = new Map<string, string>();
  const recMap = new Map<string, string>();
  const runs = new Map<string, string>();
  const slotSources = (list: RunDetail['run']['sources']) => {
    const bySlot = new Map<string, string[]>();
    for (const source of list) {
      if (!source.slot) continue;
      const items = bySlot.get(source.slot) ?? [];
      items.push(source.reference);
      bySlot.set(source.slot, items);
    }
    return bySlot;
  };
  const prevBySlot = slotSources(prevRun.sources);
  const currBySlot = slotSources(currRun.sources);
  for (const [slot, currRefs] of currBySlot) {
    const prevRefs = prevBySlot.get(slot);
    if (!prevRefs || prevRefs.length !== 1 || currRefs.length !== 1) continue;
    const prevSha = shaOfSrc(prevRefs[0]), currSha = shaOfSrc(currRefs[0]);
    if (prevSha && currSha && prevSha !== currSha) { subjects.set(prevSha, currSha); continue; }
    let prevParsed: ReturnType<typeof parseReference> | null = null;
    let currParsed: ReturnType<typeof parseReference> | null = null;
    try { prevParsed = parseReference(prevRefs[0]); currParsed = parseReference(currRefs[0]); } catch { /* ignore */ }
    if (prevParsed?.scheme === 'rec' && currParsed?.scheme === 'rec' && prevParsed.record !== currParsed.record) {
      const [pRec, cRec]: [StoredRecord | null, StoredRecord | null] = await Promise.all([records.store.get(prevParsed.record), records.store.get(currParsed.record)]);
      if (pRec && cRec && pRec.kind === cRec.kind) {
        recMap.set(pRec.digest, cRec.digest);
        if (isRecord(pRec.body) && typeof pRec.body.run === 'string' && isRecord(cRec.body) && typeof cRec.body.run === 'string' && pRec.body.run !== cRec.body.run) {
          runs.set(pRec.body.run, cRec.body.run);
        }
      }
    }
  }
  return { subjects, records: recMap, runs };
}

function matchPlanItem(items: RunDetail['run']['items'], dispatchId: string) {
  return items.find((item) => {
    if (item.id === dispatchId || item.label === dispatchId) return true;
    if (isRecord(item.fields)) {
      for (const value of Object.values(item.fields)) if (value === dispatchId) return true;
    }
    return false;
  });
}

async function readPassingReportRows(
  records: Pick<RecordsKit, 'objects'>,
  jobId: string,
  expectedSha256: string,
  reference: string,
): Promise<Map<string, Record<string, unknown>> | null> {
  if (!/^src:[0-9a-f]{64}$/.test(reference)) return null;
  const bytes = await records.objects.get(reference.slice(4));
  if (!bytes || sha256Hex(bytes) !== reference.slice(4)) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  parsed = currentProjection(parsed, reference.slice(4));
  if (!isRecord(parsed) || parsed.job !== jobId || parsed.sha256 !== expectedSha256 || !Array.isArray(parsed.rows)) return null;
  const passing = new Map<string, Record<string, unknown>>();
  for (const row of parsed.rows) {
    if (isRecord(row) && typeof row.item === 'string' && row.verdict === 'pass') passing.set(row.item, row);
  }
  return passing;
}

/**
 * Determine which verification items already passed under an unchanged plan of the predecessor plan run and may be
 * carried into the current verification projection without dispatching them to the gateway again.
 */
export async function selectDispatchSubset(
  records: Pick<RecordsKit, 'store' | 'objects'>,
  runs: VerificationPort,
  service: DispatchService,
  by: Principal,
  verificationRun: RunDetail['run'],
  input: VerifiedInput,
): Promise<{ dispatchItems: string[]; reused: ReusedVerificationItem[] }> {
  const full = { dispatchItems: [...input.items], reused: [] as ReusedVerificationItem[] };
  if (input.execution_contexts || verificationRun.parameters?.exclude !== undefined) return full;
  if (!runs.exportRun || !runs.exportSuccessors) return full;

  const currPlan = await runs.exportRun(by, input.plan_run);
  if (!currPlan?.run.predecessor) return full;
  if (currPlan.run.parameters?.exclude !== undefined || currPlan.run.parameters?.autoid !== undefined) return full;

  const prevPlan = await runs.exportRun(by, currPlan.run.predecessor);
  if (!prevPlan || packBase(prevPlan.run.pack) !== packBase(currPlan.run.pack)) return full;

  const { successors } = (await runs.exportSuccessors(by, prevPlan.run.run)) ?? { successors: [] };
  const verifyPack = packBase(verificationRun.pack);
  const candidates = successors
    .filter((s) => packBase(s.pack) === verifyPack && s.predecessor === prevPlan.run.run && s.parameters?.plan_run === prevPlan.run.run && s.parameters?.exclude === undefined)
    .sort((a, b) => (a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0));

  const priorPass = new Map<string, { row: Record<string, unknown>; reportRef: string; priorJob: string }>();
  for (const cand of candidates) {
    const jobs = [...await readRunJobs(records, service, by, cand.run)].reverse();
    for (const job of jobs) {
      if (job.status.outcome !== 'effective' || job.status.frozen || !job.status.result) continue;
      const events = await records.store.findMany<ActionBody>({ kind: 'action', key: 'dispatch.job', values: [job.job] });
      const res = eventOf(events, 'reservation');
      const priorInput = isRecord(res?.body.detail.binding) && isRecord(res.body.detail.binding.input) ? res.body.detail.binding.input : null;
      if (!priorInput || priorInput.target !== input.target || priorInput.manifest_sha256 !== input.manifest_sha256 || priorInput.build !== input.build) continue;
      const passing = await readPassingReportRows(records, job.job, job.sha256, job.status.result);
      if (!passing) continue;
      for (const [id, row] of passing) {
        if (input.items.includes(id) && !priorPass.has(id)) priorPass.set(id, { row, reportRef: job.status.result, priorJob: job.job });
      }
    }
  }
  if (!priorPass.size) return full;

  const subst = await buildSubstitutions(records, prevPlan.run, currPlan.run);
  const currEntries = new Map<string, Record<string, unknown>>();
  const prevEntries = new Map<string, Record<string, unknown>>();
  if (isRecord(currPlan.submission) && Array.isArray(currPlan.submission.items)) {
    for (const entry of currPlan.submission.items) if (isRecord(entry) && typeof entry.item === 'string') currEntries.set(entry.item, entry);
  }
  if (isRecord(prevPlan.submission) && Array.isArray(prevPlan.submission.items)) {
    for (const entry of prevPlan.submission.items) if (isRecord(entry) && typeof entry.item === 'string') prevEntries.set(entry.item, entry);
  }

  const reusable: ReusedVerificationItem[] = [];
  for (const id of input.items) {
    const prior = priorPass.get(id);
    if (!prior) continue;
    const currItem = matchPlanItem(currPlan.run.items, id);
    const prevItem = matchPlanItem(prevPlan.run.items, id);
    if (!currItem || currItem.reuse === undefined || !prevItem || prevItem.id !== currItem.id) continue;
    const currEntry = currEntries.get(currItem.id);
    const prevEntry = prevEntries.get(prevItem.id);
    if (!currEntry || currEntry.handling !== 'handled') continue;
    if (currEntry.reuse !== undefined) {
      reusable.push({ item: id, ...prior });
      continue;
    }
    if (currEntry.slots === undefined || !prevEntry || prevEntry.handling !== 'handled' || prevEntry.slots === undefined) continue;
    const hashes = new Map<string, string>();
    collectFieldHashes(prevItem.fields, currItem.fields, hashes);
    const normalizedPrev = stripUndefined(normalizeForPlanCompare(prevEntry.slots, subst, hashes));
    const normalizedCurr = stripUndefined(currEntry.slots);
    if (Buffer.compare(canonicalBytes(normalizedPrev), canonicalBytes(normalizedCurr)) === 0) {
      reusable.push({ item: id, ...prior });
    }
  }

  const reusedIds = new Set(reusable.map((r) => r.item));
  const dispatchItems = input.items.filter((id) => !reusedIds.has(id));
  if (dispatchItems.length === 0 || dispatchItems.length === input.items.length) return full;
  return { dispatchItems, reused: reusable };
}

/** Load integrity-checked passing rows referenced by an intent's `reused_items`. */
export async function loadReusedRows(
  records: Pick<RecordsKit, 'objects'>,
  raw: unknown,
): Promise<{ rows: Map<string, Record<string, unknown>>; reportRefs: string[] }> {
  const rows = new Map<string, Record<string, unknown>>();
  const refs: string[] = [];
  if (!Array.isArray(raw)) return { rows, reportRefs: refs };
  const cache = new Map<string, Record<string, unknown> | null>();
  for (const item of raw) {
    if (!object(item) || typeof item.item !== 'string' || typeof item.report !== 'string' || typeof item.job !== 'string') continue;
    const reportRef = item.report;
    if (!/^src:[0-9a-f]{64}$/.test(reportRef)) continue;
    let parsed = cache.get(reportRef);
    if (parsed === undefined) {
      const bytes = await records.objects.get(reportRef.slice(4));
      if (bytes && sha256Hex(bytes) === reportRef.slice(4)) {
        let v: unknown = null;
        try { v = JSON.parse(new TextDecoder().decode(bytes)); } catch { v = null; }
        parsed = isRecord(v) ? currentProjection(v, reportRef.slice(4)) as Record<string, unknown> : null;
      } else {
        parsed = null;
      }
      cache.set(reportRef, parsed);
    }
    if (!parsed || parsed.job !== item.job || !Array.isArray(parsed.rows)) continue;
    const found = parsed.rows.find((row) => isRecord(row) && row.item === item.item && row.verdict === 'pass');
    if (found && isRecord(found)) {
      rows.set(item.item, found);
      if (!refs.includes(reportRef)) refs.push(reportRef);
    }
  }
  return { rows, reportRefs: refs };
}
