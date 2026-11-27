import {submissionOrigin} from './independence.ts';
// Carry-over (C08 R[4], W07 F[1], F[6], acceptance scenario 10). start_run offers ItemProjection.reuse for an item the
// predecessor delivered when the predecessor is an earlier revision of the same work (same pack content and root, no handover
// of its record), its latest accepted result came from a submission (a production result holds no judgment to carry), the item
// digest is unchanged, the item's slot record was written per item with a context digest (a slot record written in one go is
// marked no_reuse and cannot be reused: decision row 18 (b)), and every source its judgments cite is unchanged: a fragment of
// the predecessor's judged source has the same text at the same selector in this run's judged source, any other source is
// bound to this run. At submit the offer is checked again and the predecessor's judgments come along with judge and model of
// their record; the checks re-run on this run's boundary.
import type { Claim } from '../../../contracts/src/claim.ts';
import { SlotClaim } from '../../../contracts/src/pack.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { ItemProjection, RunRecord } from '../../../contracts/src/run.ts';
import { Submission, type ItemSubmission } from '../../../contracts/src/submission.ts';
import type { ItemResult, ValidationResult } from '../../../contracts/src/validation.ts';
import type { LoadedWorkflow } from '../../ports.ts';
import { parseReference, recReference, srcFragment, type Reference } from '../../refs/api.ts';
import { canonicalBytes, sha256Hex, type Principal, type StoredRecord } from '../../records/api.ts';
import type { EngineContext } from './deps.ts';
import { emptyEvidence, resolveSlots, type ItemEvidence, type QuotePlace, type Resolver, type RunScope } from './exact.ts';
import type { ProducerOrigin } from './independence.ts';
import type { CarriedItem } from './evaluate.ts';
import { actionOfResult, latestAccepted, runById, submissionByDigest } from './store.ts';
import { isObject, pointerOf, valueAt } from './util.ts';

/** Every reference a judgment claim cites: grounds and the referents of its exact values. */
function citedBy(claim: Claim): string[] {
  return [...claim.grounds, ...(claim.resolutions ?? []).flatMap((r) => r.references)];
}

const judgmentsOf = (item: ItemResult): Claim[] => item.requirements.flatMap((r) => r.claims.filter((c) => c.warrant.producer === 'model'));

function parsed(reference: string): Reference | null {
  try {
    return parseReference(reference);
  } catch {
    return null;
  }
}

/** A workflow whose items carry judgments a model fills: only then is there anything to carry over. */
export function hasItemJudgments(workflow: LoadedWorkflow): boolean {
  const keys = new Set(Object.keys(workflow.slots.item));
  return workflow.requirements.some((t) => t.target === 'item' && t.accepted_producer !== 'fact' && keys.has(t.key));
}

export interface InputSubstitution {
  currRecord: string;
  prevRun?: string;
  currRun?: string;
}

export interface OfferContext {
  ctx: EngineContext;
  user: Principal;
  predecessor: RunRecord;
  workflow: LoadedWorkflow;
  packDigest: string;
  root: string | null;
  unversionedRoot?: string | null;
  /** Digests of the sources bound to the new run (inputs and expected sources), and its subject sources. */
  boundShas: ReadonlySet<string>;
  boundRecords: ReadonlySet<string>;
  subjectShas: readonly string[];
  /** Bound record/run replacements at matching input slots from predecessor to current run. */
  inputSubstitutions?: ReadonlyMap<string, InputSubstitution>;
  /** The text of a fragment for the boundary (consumer function), or null. */
  fragmentText: (reference: string) => Promise<string | null>;
  /** Prepare cited old/new fragments together before checking individual carried claims. */
  prefetchFragments?: (references: readonly string[]) => Promise<void>;
}

/** The same fragment in the new judged source (one source in the subject slot), by parser, selector and range. */
function moved(reference: Extract<Reference, { scheme: 'src' }>, to: readonly string[]): string | null {
  if (to.length !== 1 || reference.parser === undefined || reference.selector === undefined) return null;
  return srcFragment(to[0], reference.parser, reference.selector, reference.range);
}

const shaOfSrc = (reference: string): string | null => /^src:([0-9a-f]{64})$/.exec(reference)?.[1] ?? null;

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = stripUndefined(entry);
  }
  return out;
}

interface SubstitutionTables {
  subj: { prev: string; curr: string } | null;
  byDigest: ReadonlyMap<string, string>;
  byRun: ReadonlyMap<string, string>;
}

function substitutionTables(offer: OfferContext): SubstitutionTables {
  const prevSubjectShas = offer.predecessor.sources
    .filter((s) => s.slot === offer.workflow.workflow.subject)
    .map((s) => shaOfSrc(s.reference))
    .filter((sha): sha is string => sha !== null);
  const subj = prevSubjectShas.length === 1 && offer.subjectShas.length === 1 && prevSubjectShas[0] !== offer.subjectShas[0]
    ? { prev: prevSubjectShas[0], curr: offer.subjectShas[0] }
    : null;
  const byDigest = new Map<string, string>();
  const byRun = new Map<string, string>();
  if (offer.inputSubstitutions) {
    for (const [prevDigest, sub] of offer.inputSubstitutions) {
      byDigest.set(prevDigest, sub.currRecord);
      if (sub.prevRun && sub.currRun && sub.prevRun !== sub.currRun) byRun.set(sub.prevRun, sub.currRun);
    }
  }
  return { subj, byDigest, byRun };
}

function normalizeProjectedFields(
  value: unknown,
  tables: SubstitutionTables,
  collectedFragments: Map<string, string>,
): unknown {
  if (typeof value === 'string') {
    if (tables.subj) {
      if (value === `src:${tables.subj.prev}`) return `src:${tables.subj.curr}`;
      if (value.startsWith(`src:${tables.subj.prev}/`)) {
        const next = `src:${tables.subj.curr}${value.slice(4 + tables.subj.prev.length)}`;
        collectedFragments.set(value, next);
        return next;
      }
    }
    if (value.startsWith('rec:')) {
      const next = tables.byDigest.get(value.slice(4));
      if (next !== undefined) return `rec:${next}`;
    }
    if (tables.byRun.has(value)) return tables.byRun.get(value)!;
    return value;
  }
  if (Array.isArray(value)) return value.map((entry) => normalizeProjectedFields(entry, tables, collectedFragments));
  if (!isObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = normalizeProjectedFields(entry, tables, collectedFragments);
  }
  // Update sibling canonical digests whose referenced subtree was only re-bound to moved sources.
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string' || !/^[0-9a-f]{64}$/.test(entry)) continue;
    for (const [siblingKey, siblingVal] of Object.entries(value)) {
      if (siblingKey === key || siblingVal === undefined || (!isObject(siblingVal) && !Array.isArray(siblingVal))) continue;
      try {
        if (sha256Hex(canonicalBytes(stripUndefined(siblingVal))) === entry) {
          out[key] = sha256Hex(canonicalBytes(out[siblingKey]));
          break;
        }
      } catch { /* ignore non-canonical siblings */ }
    }
  }
  return out;
}

/**
 * Whether every source a set of judgments cites is unchanged for the new run: a source still bound to it, or a fragment whose
 * text is the same at the same place of the new judged source (a revision of the target, also several carry-overs back); a
 * tree reference into the same root; a record bound to the new run.
 */
async function unchanged(offer: OfferContext, claims: readonly Claim[]): Promise<boolean> {
  for (const reference of new Set(claims.flatMap(citedBy))) {
    const ref = parsed(reference);
    if (ref === null) return false;
    if (ref.scheme === 'src') {
      if (offer.boundShas.has(ref.sha256)) continue;
      const target = moved(ref, offer.subjectShas);
      if (target === null) return false;
      const [old, now] = await Promise.all([offer.fragmentText(reference), offer.fragmentText(target)]);
      if (old === null || now === null || old !== now) return false;
    } else if (ref.scheme === 'tree') {
      if (![offer.root, offer.unversionedRoot].includes(ref.root)) return false;
    } else if (ref.scheme === 'rec') {
      if (!offer.boundRecords.has(ref.record)) return false;
    } else return false;
  }
  return true;
}

/** ItemProjection.reuse for each item the predecessor delivered unchanged (by item id). */
export async function reuseOffers(offer: OfferContext, items: readonly ItemProjection[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const p = offer.predecessor;
  if (!hasItemJudgments(offer.workflow)) return out;
  if (p.pack_digest !== offer.packDigest || (p.root ?? null) !== offer.root || (p.unversioned_root ?? null) !== (offer.unversionedRoot ?? null)) return out;
  const latest = await latestAccepted(offer.ctx.deps.records.store, p.run);
  if (latest === null) return out;
  const views: SubmissionViews = new Map();
  if ((await submissionView(offer.ctx, latest, views)) === null) return out;
  const previous = new Map(p.items.map((it) => [it.id, it]));
  const delivered = latest.body.partitions.delivered;
  const tables = substitutionTables(offer);
  const canNormalize = tables.subj !== null || tables.byDigest.size > 0 || tables.byRun.size > 0;
  const candidates: Array<{ item: ItemProjection; n: number; claims: Claim[]; fragments: Map<string, string> }> = [];
  const referenced = new Set<string>();
  for (const item of items) {
    const before = previous.get(item.id);
    if (before === undefined) continue;
    const fragments = new Map<string, string>();
    if (before.digest === undefined || before.digest !== item.digest) {
      if (!canNormalize || before.label !== item.label) continue;
      const beforeLocationRef = parsed(before.location);
      const movedLoc = beforeLocationRef?.scheme === 'src' && tables.subj ? moved(beforeLocationRef, [tables.subj.curr]) : before.location;
      if (movedLoc !== item.location) continue;
      if (before.location !== item.location) fragments.set(before.location, item.location);
      const normalized = normalizeProjectedFields(before.fields, tables, fragments);
      if (Buffer.compare(canonicalBytes(normalized), canonicalBytes(stripUndefined(item.fields))) !== 0) continue;
    }
    const n = delivered.findIndex((d) => d.item === item.id);
    if (n < 0) continue;
    const original = await originalSlots(offer.ctx, latest, item.id, views);
    if (original === null || original.context === null) continue;
    const claims = judgmentsOf(delivered[n]);
    for (const [oldRef, newRef] of fragments) {
      referenced.add(oldRef);
      referenced.add(newRef);
    }
    for (const reference of claims.flatMap(citedBy)) {
      const ref = parsed(reference);
      if (ref?.scheme !== 'src' || offer.boundShas.has(ref.sha256)) continue;
      const target = moved(ref, offer.subjectShas);
      if (target !== null) {
        referenced.add(reference);
        referenced.add(target);
      }
    }
    candidates.push({ item, n, claims, fragments });
  }
  await offer.prefetchFragments?.([...referenced]);
  for (const { item, n, claims, fragments } of candidates) {
    let fieldFragmentsMatch = true;
    for (const [oldRef, newRef] of fragments) {
      const [oldText, nowText] = await Promise.all([offer.fragmentText(oldRef), offer.fragmentText(newRef)]);
      if (oldText === null || nowText === null || oldText !== nowText) {
        fieldFragmentsMatch = false;
        break;
      }
    }
    if (!fieldFragmentsMatch) continue;
    if (!(await unchanged(offer, claims))) continue;
    out.set(item.id, recReference(latest.digest, pointerOf('partitions', 'delivered', n)));
  }
  return out;
}

/** The parsed submission behind a validation result, with its producer origin; memoized per result within one call. */
interface SubmissionView {
  entries: Map<string, ItemSubmission>;
  origin: ProducerOrigin;
}
type SubmissionViews = Map<string, Promise<SubmissionView | null>>;

function submissionView(ctx: EngineContext, result: StoredRecord<ValidationResult>, views: SubmissionViews): Promise<SubmissionView | null> {
  let view = views.get(result.digest);
  if (view === undefined) {
    view = (async () => {
      const store = ctx.deps.records.store;
      const submission = await submissionByDigest(store, result.body.run, result.body.submission);
      if (submission === null) return null;
      const parsedSubmission = Submission.safeParse(submission.body);
      if (!parsedSubmission.success) return null;
      const action = await actionOfResult(store, submission.digest, result.digest);
      const detail = isObject(action?.body.detail) ? action.body.detail : {};
      const run = await runById(store, result.body.run);
      const sessions = [run?.body.session ?? null, typeof detail.session === 'string' ? detail.session : null];
      return { entries: new Map(parsedSubmission.data.items.map((e) => [e.item, e])), origin: submissionOrigin(parsedSubmission.data,sessions,run?.body,typeof detail.session === 'string' ? detail.session : null) };
    })();
    views.set(result.digest, view);
  }
  return view;
}

/**
 * The slot record an item was judged with in a run: its own slots, or, for an item carried over, those of the run it came
 * from; with the producer of that record and the context digest it was written with (null: written in one go).
 */
async function originalSlots(
  ctx: EngineContext,
  result: StoredRecord<ValidationResult>,
  itemId: string,
  views: SubmissionViews,
  depth = 0,
): Promise<{ slots: Record<string, unknown>; origin: ProducerOrigin; context: string | null } | null> {
  if (depth > 20) return null;
  const view = await submissionView(ctx, result, views);
  const entry = view?.entries.get(itemId);
  if (view === null || entry === undefined || entry.handling !== 'handled') return null;
  if (entry.slots !== undefined) return { slots: entry.slots, origin: view.origin, context: entry.context ?? null };
  if (entry.reuse === undefined) return null;
  const ref = parsed(entry.reuse);
  if (ref === null || ref.scheme !== 'rec') return null;
  const earlier = await ctx.deps.records.store.get<ValidationResult>(ref.record);
  if (earlier === null || earlier.kind !== 'validation_result') return null;
  return originalSlots(ctx, earlier, itemId, views, depth + 1);
}

/**
 * The carried items of a submission: each reuse equal to the offer, its fragment read back from the predecessor's result,
 * the judgments it carries, the original slot record (for the re-run checks, references in canonical form) with the evidence
 * of its values. A reuse that no longer reads back is reported in `problems` (path, message), never silently dropped.
 */
export async function carriedItems(
  ctx: EngineContext,
  scope: RunScope,
  resolver: Resolver,
  workflow: LoadedWorkflow,
  run: RunRecord,
  submission: Submission,
): Promise<{ carried: Map<string, CarriedItem>; problems: { path: string; item: string; message: string }[] }> {
  const carried = new Map<string, CarriedItem>();
  const problems: { path: string; item: string; message: string }[] = [];
  const byId = new Map(run.items.map((it) => [it.id, it]));
  const store = ctx.deps.records.store;
  const views: SubmissionViews = new Map();
  await resolver.prefetch(submission.items.flatMap(entry=>entry.handling==='handled'&&entry.reuse!==undefined&&byId.get(entry.item)?.reuse===entry.reuse?[byId.get(entry.item)!.location]:[]));
  // Only immutable slots from an actually offered and verified predecessor are
  // eligible for unscoped resolution. Prepare them together before rechecking
  // each item so one old source does not start one sandbox per carried item.
  const ahead: string[] = [];
  const inspected = new Map<number, { original: NonNullable<Awaited<ReturnType<typeof originalSlots>>>; fragment: unknown } | string>();
  for (const [i, entry] of submission.items.entries()) {
    if (entry.handling !== 'handled' || entry.reuse === undefined || byId.get(entry.item)?.reuse !== entry.reuse) continue;
    const ref = parsed(entry.reuse);
    if (ref?.scheme !== 'rec' || ref.pointer === undefined) { inspected.set(i, '沿用引用读不回来'); continue; }
    const record = await store.get<ValidationResult>(ref.record);
    const fragment = record === null ? undefined : valueAt(record.body, ref.pointer);
    if (record === null || record.kind !== 'validation_result' || !isObject(fragment) || fragment.item !== entry.item) { inspected.set(i, '沿用引用读不回来：前驱的校验结果里没有这个条目'); continue; }
    const original = await originalSlots(ctx, record, entry.item, views);
    if (original === null) { inspected.set(i, '沿用引用读不回来：找不到前驱提交里这个条目的槽位记录'); continue; }
    inspected.set(i, { original, fragment });
    for (const key of Object.keys(workflow.slots.item)) {
      const values = original.slots[key];
      if (!Array.isArray(values)) continue;
      for (const value of values) {
        const claim = SlotClaim.safeParse(value);
        if (!claim.success) continue;
        if (claim.data.location !== undefined) ahead.push(claim.data.location);
        ahead.push(...(claim.data.grounds ?? []), ...(claim.data.quotes ?? []).map((quote) => quote.reference));
      }
    }
  }
  await resolver.prefetch(ahead, { scoped: false });
  for (const [i, entry] of submission.items.entries()) {
    if (entry.handling !== 'handled' || entry.reuse === undefined) continue;
    const item = byId.get(entry.item);
    const path = pointerOf('items', i, 'reuse');
    const fail = (message: string): void => { problems.push({ path, item: entry.item, message }); };
    if (item === undefined || item.reuse !== entry.reuse) continue; // reported by the structure check
    const loaded = inspected.get(i);
    if (typeof loaded === 'string' || loaded === undefined) { fail(loaded ?? '沿用引用读不回来'); continue; }
    const { original, fragment } = loaded;
    const claims = new Map<string, Claim[]>();
    for (const requirement of (fragment as unknown as ItemResult).requirements) {
      claims.set(requirement.requirement, requirement.claims.filter((c) => c.warrant.producer === 'model'));
    }
    // The original values are re-resolved without the scope check: they are the predecessor's, cited as they were.
    const evidence: ItemEvidence = emptyEvidence();
    const places: QuotePlace[] = [];
    const own = await resolver.resolve(item.location);
    if (own.ok && own.value.text !== null) {
      evidence.texts.set(item.location, own.value.text);
      places.push({ reference: item.location, text: own.value.text });
    }
    const errors: ProtocolError[] = [];
    evidence.slots = await resolveSlots(scope, resolver, workflow, original.slots, i, entry.item, evidence, places, errors, false);
    if (errors.length > 0) {
      fail(`沿用的陈述现在解析不出：${errors[0].message}`);
      continue;
    }
    carried.set(entry.item, { reuse: entry.reuse, slots: original.slots, claims, evidence, origin: original.origin });
  }
  return { carried, problems };
}
