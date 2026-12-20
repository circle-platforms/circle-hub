import type { DispatchNote } from '../../dispatch/api.ts';
import {groundParses,groundsAudience,groundsOf,resultReadableBy,runReadableBy} from './grounds.ts';

import {firstDeclarationGrowth,unknownOnlyRequirement} from './incremental.ts';
import {effectiveSubmission,submissionOrigin,type EffectiveSubmission} from './independence.ts';
import {publishCriterionRequests,answerCriterionReview,criterionReviewVisible} from './criterion-changes.ts';
import { abandonDecision } from './management.ts';
import { isReason } from '../../../contracts/generated/vocabulary.ts';
import { step } from '../../telemetry/api.ts';
import { applyDispatchResults } from './dispatch-results.ts';
import { recordResultRequests, answerRepairedRequests, supersedeEarlierRequests } from './requests.ts';
import { CAPTURED_GROUND, ContributionRefusal, KnowledgeError, type ContributionAppendPlan, type ContributionScope, type PreparedContribution } from '../../knowledge/api.ts';
import { getInterpreter, type CheckOutcome } from '../../rules/api.ts';
// submit_result (W07, W08, T03, A04): the arguments are stored exactly as received before anything else; a repeat of the same
// (run, submission digest) observed at the same session and declared model returns the stored result without re-running
// anything. A different session or model is a different judge of that body and is validated again, so a drafter cannot
// receive the verifier's receipt by resubmitting it. A stored result that refused the whole hand-in is that answer only for
// the release that gave it: after another release is installed the same bytes are validated again (D05 R[5], decision 256). A run superseded by a newer revision of
// its own runner answers RUN_SUPERSEDED. Arguments the records cannot hold as checked JSON (a lone surrogate, nesting past the
// bound, a body over the record limit) are kept verbatim as an object and answered not accepted before anything reads them.
// Otherwise the structure, the item projection and the exact values are checked: any violation keeps the whole submission
// from being accepted (T03 R[3]) and the checks still run on the entries that parse and the items whose values resolved, so
// their item-level refutations come back as fix notes (W08 R[1]); otherwise the Hub recomputes everything and partitions the
// items. Every call that reaches a run gets a stored receipt: a result too large for one record is answered not accepted.
import type { z } from 'zod';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import { Ground } from '../../../contracts/src/reference.ts';
import type { RunRecord } from '../../../contracts/src/run.ts';
import { CrossItemSubmission, ItemSubmission, Submission } from '../../../contracts/src/submission.ts';
import type { SubmitResultOutput } from '../../../contracts/src/tools.ts';
import { PROTOCOL_CODES } from '../../../contracts/generated/protocol.ts';
import { DELIVERY_DISPOSITION, type Acceptance } from '../../../contracts/generated/vocabulary.ts';
import { deliveryCountsOf, summarizeVerdicts, type DeliveryDispositions, type ValidationResult } from '../../../contracts/src/validation.ts';
import { CanonicalizationError, LimitError, canonicalize, isAdmin, recordExistence, sha256Hex, type Principal, type StoredRecord } from '../../records/api.ts';
import type { LateInputRow } from '../../../contracts/src/validation.ts';
import { resolveLateInputs } from './late-inputs.ts';
import type { CallContext, LoadedWorkflow, Untraced } from '../../ports.ts';
import { ReferenceSyntaxError, normalizeReference, parseReference, recReference } from '../../refs/api.ts';
import type { EngineContext } from './deps.ts';
import { describe, missingError, protocolError, unavailableError } from './errors.ts';
import { outOfDateRefusal, outOfDateText, retiredVocabularyOf } from './old-pack.ts';
import { evaluate, type RuntimeAdmission } from './evaluate.ts';
import { buildScope, createResolver, recordBytes, resolveSubmission } from './exact.ts';
import type { AuthorOrigin, ProducerOrigin } from './independence.ts';
import { authorOriginOf, packIdOf } from './lineage.ts';
import { canSeeRun } from './readers.ts';
import { HubReadFailure } from './retry-read.ts';
import { carriedItems } from './reuse.ts';
import { issuesOf, requirementAt, slotProblems, slotSchemaOf } from './slots.ts';
import {INDEX,actionsOf,isVerbatimObject,keyOwner,latestAccepted,putAction,putSubmission,resultFor,runById,submissionByDigest,successorsOf,type VerbatimObjectBody} from './store.ts';
import {saveResult} from './result-summary.ts';
import { repairRounds, isUnsettled } from './terminals.ts';
import { clipPointer, clipText, isObject, pointerOf, receivedDigest, sessionOf, tooDeep, unique, wellFormed } from './util.ts';

export type SubmitAnswer = Omit<Untraced<z.infer<typeof SubmitResultOutput>>, 'dispatch'> & { dispatch?: DispatchNote[] };

/** Deepest nesting a submission may have (the root is level 0); slot data sits six levels down (`/items/<n>/slots/<key>/<j>/data`). */
export const MAX_SUBMISSION_DEPTH = 64;

/** Stands in for an undeclared model while the entries of a submission that does not parse are checked; never stored. */
const UNDECLARED_MODEL = '(未声明的模型)';

export function answerOf(result: ValidationResult): SubmitAnswer {
  if (result.acceptance === 'accepted') return { call_result: 'ok', acceptance: 'accepted', errors: result.errors, result, counts: deliveryCountsOf(result.partitions) };
  return { call_result: 'error', acceptance: 'not_accepted', errors: result.errors, result };
}

function emptyPartitions(): DeliveryDispositions {
  return Object.fromEntries(DELIVERY_DISPOSITION.map((p) => [p, []])) as unknown as DeliveryDispositions;
}

function transitional(result:ValidationResult):boolean{
  return Object.values(result.partitions).flat().some(item=>item.requirements.some(r=>r.layers.some(l=>isUnsettled(l)||(l.gaps?.length??0)>0)))||result.cross_item.some(c=>c.statement.verdict==='inconc'||c.statement.verdict==='error'||c.statement.verdict==='none');
}

const sameLate = (a: unknown, b: readonly LateInputRow[] | null): boolean => canonicalize(a ?? null) === canonicalize(b ?? null);

/** A stored result the same submission reads instead of a new validation; unread names the result when nobody has read it yet. */
interface StoredAnswer { body: ValidationResult; unread: string | null }

async function resultForObserver(ctx: EngineContext, run: string, submission: string, session: string | null, model: string | null, late: readonly LateInputRow[] | null = null): Promise<StoredAnswer | null> {
  const store = ctx.deps.records.store;
  // Results a caller that was still there has read back since they were written, and whether a later validation of this
  // same submission has been passed over on the way down.
  const read = new Set<string>();
  let newer = false;
  for (const action of (await actionsOf(store, run)).reverse()) {
    if (!isObject(action.body.detail) || action.body.detail.production === true) continue;
    const detail = action.body.detail;
    if (detail.submission !== submission || typeof detail.result !== 'string') continue;
    if (action.body.action === 'read_back') { if (detail.caller_gone !== true) read.add(detail.result); continue; }
    if (action.body.action !== 'validate') continue;
    const priorSession = detail.session === null || typeof detail.session === 'string' ? detail.session : undefined;
    const priorModel = detail.model === null || typeof detail.model === 'string' ? detail.model : undefined;
    // A validation another observer or another set of late inputs got is passed over, and it is newer than every result below it.
    if (priorSession === undefined || priorModel === undefined || priorSession !== session || priorModel !== model) { newer = true; continue; }
    if (!sameLate(detail.late, late)) { newer = true; continue; }
    const record = await store.get<ValidationResult>(detail.result);
    if (record === null || record.kind !== 'validation_result') continue;
    // Authorization can change without changing the submission. Re-evaluate a prior audience refusal.
    if(record.body.errors.some(error=>error.code==='RESULT_GROUNDS_UNREADABLE'))return null;
    // D05 R[5]: a hand-in the Hub refused whole is answered from the stored result only by the release that refused it. Another
    // release judges the same bytes again: what they were refused for may be what that release changed. On 2026-12-16 the plans
    // of a batch were refused under a rule the next release replaced, and went on getting the refusal the old one had stored.
    // A process with no release record (a checkout) answers from the stored result as it always did.
    const judgedBy=typeof detail.release==='string'?detail.release:null;
    if(ctx.release!==null&&record.body.acceptance!=='accepted'&&judgedBy!==ctx.release){
      ctx.log({traceId:null,run,what:'submit_result',detail:`the stored refusal of submission ${submission} was given by release ${judgedBy??'(none recorded)'}; release ${ctx.release} judges it again`});
      return null;
    }
    if(!transitional(record.body)){
      // An accepted result whose caller had gone before it was written, and that no caller has read since, is read back once while it is still the newest result of the
      // run: another session or a background check can already have replaced it, even when the bytes of the submission are the same.
      if(!newer&&record.body.acceptance==='accepted'&&detail.caller_gone===true&&!read.has(detail.result)){
        const query={key:INDEX.resultRun,value:run,kind:'validation_result',limit:1,newestFirst:true} as const;
        const current=store.findDigests?(await store.findDigests(query)).items[0]:(await store.find(query)).items[0]?.digest;
        if(current===record.digest)return {body:record.body,unread:detail.result};
      }
      return {body:record.body,unread:null};
    }
    // An unsettled result is worked out again when its submission comes back. The one exception is the newest result of the
    // submission when nobody has read it: its caller had gone before it was written, and no caller has read it back since.
    if(!newer&&detail.caller_gone===true&&!read.has(detail.result))return {body:record.body,unread:detail.result};
    newer=true;
  }
  return null;
}

/** Repair rounds each requirement used in the run's earlier submissions (one per distinct submission with a problem for it). */
export async function roundsUsedOf(ctx: EngineContext, run: string, currentSubmission?: string): Promise<Map<string, number>> {
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  for (const action of await actionsOf(ctx.deps.records.store, run)) {
    if (action.body.action !== 'validate' || !isObject(action.body.detail)) continue;
    if (action.body.detail.hub_error === true || action.body.detail.refusal === 'session_missing' || action.body.detail.refusal === 'RUN_ABANDONED' || action.body.detail.refusal === 'dispatch_in_flight') continue;
    const { submission, repair } = action.body.detail;
    if (typeof submission !== 'string' || submission === currentSubmission || seen.has(submission) || !Array.isArray(repair)) continue;
    seen.add(submission);
    for (const key of repair) if (typeof key === 'string') counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** How the arguments were kept: verbatim as a record, or as an object the record names (`why` says what kept them out). */
interface Kept {
  record: StoredRecord<unknown>;
  why: 'canonical' | 'too_large' | null;
}

/**
 * Stores the arguments as received. Arguments canonical JSON cannot carry (a lone surrogate, nesting past 1000 levels), or
 * whose body a record cannot hold, are kept as their JSON text in the object store and the record names the object, its
 * SHA-256 and size and the refused path (records decision 3); when even the object store refuses them only digest and size
 * are kept, like an upload refused for a credential (B05 R[3]).
 */
async function storeReceived(
  ctx: EngineContext,
  traceId: string,
  run: string,
  args: Record<string, unknown>,
  received: ReturnType<typeof receivedDigest>,
  parses: boolean,
  at: string,
): Promise<Kept> {
  const { store, objects } = ctx.deps.records;
  if (received.canonical) {
    try {
      return { record: await putSubmission(store, { run, digest: received.digest, body: args, parses, createdAt: at }), why: null };
    } catch (error) {
      if (!(error instanceof LimitError)) throw error;
      ctx.log({ traceId, run, what: 'submit_result', detail: `arguments kept as an object: ${describe(error)}` });
    }
  }
  let jsonText: string;
  try {
    jsonText = JSON.stringify(args);
  } catch {
    jsonText = '{"non_canonical":true}';
  }
  const bytes = new TextEncoder().encode(jsonText);
  let object: string | null = null;
  try {
    object = (await objects.put(bytes, 'application/json')).sha256;
  } catch (error) {
    if (!(error instanceof LimitError)) throw error;
    ctx.log({ traceId, run, what: 'submit_result', detail: `arguments kept by digest only: ${describe(error)}` });
  }
  const body: VerbatimObjectBody = {
    received: { ...(object !== null ? { object } : {}), sha256: sha256Hex(bytes), size: bytes.length, non_canonical_path: clipPointer(received.nonCanonicalPath ?? ''), run },
  };
  return { record: await putSubmission(store, { run, digest: received.digest, body, parses: false, createdAt: at }), why: received.canonical ? 'too_large' : 'canonical' };
}

/**
 * The next step after a check of a submission that the Hub could not finish. The answer used to say every time that the Hub validates again
 * by itself and that the submission needs no change, so a model whose submission was the cause resubmitted for ever (a member's real use of
 * 2026-12-02). The sentence now carries its own stop: once more, then stop.
 */
export function interruptedNext(kept: boolean): string {
  return kept
    ? '提交已保存，这次检查没有做完。约一分钟后原样重新提交一次读取结果；再得到这个答复就停下，请用户联系管理员'
    : '提交没有保存，也没有检查。原样重新提交一次；再得到这个答复就停下，请用户联系管理员';
}

export async function submitResult(ctx: EngineContext, user: Principal, args: Record<string, unknown>, call: CallContext, refresh = false): Promise<SubmitAnswer> {
  const store = ctx.deps.records.store;
  const runId = isObject(args) && typeof args.run === 'string' ? args.run : null;
  const stored = runId === null ? null : await runById(store, runId);
  if (stored === null || !canSeeRun(user, stored.body)) {
    const named = runId === null ? null : clipText(runId, 64);
    ctx.log({ traceId: call.traceId, run: named, what: 'submit_result', detail: named === null ? 'no run id in the arguments' : `run ${named} is unknown or not visible to ${user.id}` });
    if (named === null) return { call_result: 'error', acceptance: 'not_accepted', errors: [protocolError('SUBMISSION_SCHEMA_VIOLATION', '提交里没有运行号 run', { path: '/run', fix: '写上 start_run 返回的运行号后重新提交' })] };
    // A run of another account's personal workflow stays neutral (D05 R[3]).
    if (stored !== null && await recordExistence(store, user.id, stored) === 'neutral') return { call_result: 'error', acceptance: 'not_accepted', errors: [unavailableError('/run')] };
    return { call_result: 'error', acceptance: 'not_accepted', errors: [missingError(stored !== null, '/run', `运行 ${named}`, stored !== null ? '只能向你自己的运行提交；要接着做，用 start_run 开你自己的运行' : '检查运行号；运行号来自 start_run 的回答')] };
  }
  return ctx.lock(`submit:${stored.body.run}`, async () => {
    try{return await submitLocked(ctx,user,args,call,stored,refresh);}
    catch(error){
      const at=ctx.now().toISOString();
      ctx.log({traceId:call.traceId,run:stored.body.run,what:'submit_result interrupted',detail:describe(error)});
      const received=receivedDigest(args);
      const record=await submissionByDigest(ctx.deps.records.store,stored.body.run,received.digest);
      const parsed=Submission.safeParse(args),effective=parsed.success?effectiveSubmission(parsed.data,stored.body,sessionOf(call)):null;
      const declaredModel=effective?.model??(typeof args.model==='string'?args.model:null);
      if(error instanceof HubReadFailure){
        if(record!==null)await putAction(ctx.deps.records.store,{action:'validate',run:stored.body.run,inputs:[recReference(record.digest)],submissionRecord:record.digest,startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:[error.reason],result:'error',errorCode:error.reason,detail:{hub_error:true,source:error.reference,reason:error.reason,retry_attempts:error.attempts,submission:received.digest,session:sessionOf(call),model:declaredModel,repair:[],result:null,fix:error.fix}});
        return {call_result:'error',acceptance:'not_accepted',errors:[protocolError('SOURCE_UNAVAILABLE',error.message,{fix:error.fix})]};
      }
      const fix=interruptedNext(record!==null);
      if(record!==null)await putAction(ctx.deps.records.store,{action:'validate',run:stored.body.run,inputs:[recReference(record.digest)],submissionRecord:record.digest,startedAt:at,endedAt:ctx.now().toISOString(),acceptance:null,codes:['check_error'],result:'error',errorCode:'check_error',detail:{hub_error:true,submission:received.digest,session:sessionOf(call),model:declaredModel,repair:[],result:null,fix}});
      return {call_result:'error',acceptance:'not_accepted',errors:[{code:'check_error',message:'未校验（中断）',fix}]};
    }
  });
}

async function submitLocked(ctx: EngineContext, user: Principal, args: Record<string, unknown>, call: CallContext, stored: StoredRecord<RunRecord>, refresh = false): Promise<SubmitAnswer> {
  let parserError:ProtocolError|null=null;
  if(ctx.parsers.forRun)try{ctx={...ctx,parsers:await ctx.parsers.forRun(stored.body.run)};}catch{parserError=protocolError('SOURCE_UNAVAILABLE','运行锁定的通用 skill 暂不可读取',{fix:'个人 skill 由所有者补齐使用授权；团队 skill 由管理员恢复冻结版本后重试'});}
  const store = ctx.deps.records.store;
  const run = stored.body;
  const received = receivedDigest(args);
  const sessionNow = sessionOf(call);
  const startedAt = ctx.now().toISOString();
  // Arguments canonical JSON cannot carry are never parsed: nothing built from them could be stored.
  const parsed = received.canonical ? step('validate-submission', () => Submission.safeParse(args), { type: 'guardrail' }) : null;
  const effective = parsed?.success ? effectiveSubmission(parsed.data,run,sessionNow) : null;
  const modelNow = typeof args.model === 'string' ? wellFormed(args.model) : effective?.model ?? null;
  const existing = await submissionByDigest(store, run.run, received.digest);
  const kept: Kept =
    existing !== null
      ? { record: existing, why: isVerbatimObject(existing) ? (received.canonical ? 'too_large' : 'canonical') : null }
      : await step('append-record', () => storeReceived(ctx, call.traceId, run.run, args, received, parsed?.success === true, startedAt));
  const record = kept.record;

  const management=await abandonDecision(ctx,run.run);
  const owner = keyOwner(run);
  const successors = (await successorsOf(store, run.run)).filter((s) => packIdOf(s.body.pack) === packIdOf(run.pack) && keyOwner(s.body) === owner);
  const eligible=!refresh&&parserError===null&&management===null&&successors.length===0;
  const frozenWorkflow=eligible&&sessionNow===null?await ctx.deps.workflows.byDigest(run.pack_digest,run.pack_space).catch((error:unknown)=>{if(outOfDateRefusal(error)!==null)return undefined;throw error;}):undefined;
  const useCached=eligible&&(sessionNow!==null||frozenWorkflow!==undefined&&frozenWorkflow!==null&&frozenWorkflow.requirements.every(t=>t.independent_of===undefined));
  const late = await resolveLateInputs(ctx, run);
  const repeat = !useCached ? null : await resultForObserver(ctx, run.run, received.digest, sessionNow, modelNow, late);
  if(repeat!==null){
    const refusal=repeat.body.acceptance==='accepted'?await groundsAudience(ctx,run,repeat.body,{recorded:true,submitter:user}):null;
    // A result nobody had read is read here once: the reading is recorded, and the submission that comes after it is validated
    // again. One this reader may not have is validated again now.
    if(repeat.unread===null)return refusal?{call_result:'error',acceptance:'not_accepted',errors:[refusal]}:withDispatch(ctx, run, answerOf(repeat.body), call.traceId, user);
    if(refusal===null){
      // The result was written while its caller was gone: the reader's access is read again now, not taken from the start of the call.
      const reader = await ctx.deps.records.principals.get(user.id);
      if (!reader || !canSeeRun(reader, run) || !await runReadableBy(ctx, reader, run) || !await resultReadableBy(ctx, run, repeat.body, reader) || !await criterionReviewVisible(ctx, reader, run)) {
        return { call_result: 'error', acceptance: 'not_accepted', errors: [unavailableError()] };
      }
      await putAction(store,{action:'read_back',run:run.run,inputs:[recReference(repeat.unread)],startedAt,endedAt:ctx.now().toISOString(),acceptance:null,codes:[],detail:{submission:received.digest,session:sessionNow,model:modelNow,result:repeat.unread,...(call.signal?.aborted===true?{caller_gone:true}:{})}});
      // The record is named here: looking up the submission again could name a validation that came after it.
      // A reading is not an explicit submission: it reports the jobs the run has and does not dispatch again.
      return { ...(await withDispatch(ctx, run, answerOf(repeat.body), call.traceId, reader, true)), record: recReference(repeat.unread) };
    }
  }
  const previous=useCached?await resultFor(store,run.run,received.digest):null;
  if (useCached && effective !== null && previous !== null && previous.body.acceptance==='accepted' && !transitional(previous.body) && sameLate(previous.body.locks.late?.inputs, late) && (previous.body.contributions !== undefined || (frozenWorkflow??await ctx.deps.workflows.byDigest(run.pack_digest,run.pack_space))?.workflow.contribution !== undefined)) {const refusal=await groundsAudience(ctx,run,previous.body,{recorded:true,submitter:user});return refusal?{call_result:'error',acceptance:'not_accepted',errors:[refusal]}:withDispatch(ctx, run, answerOf(previous.body), call.traceId, user);}

  const model = parsed?.success ? effective?.model ?? null : typeof args.model === 'string' ? wellFormed(args.model) : null;
  const session = sessionOf(call);
  const action = (input: { acceptance: Acceptance | null; codes: string[]; repair: string[]; result: string | null; actionResult?: 'error'; errorCode?: string; extra?: Record<string, unknown> }) =>
    putAction(store, {
      action: 'validate',
      run: run.run,
      inputs: [recReference(record.digest)],
      startedAt,
      endedAt: ctx.now().toISOString(),
      acceptance: input.acceptance,
      result: input.actionResult, errorCode: input.errorCode,
      codes: input.codes,
      detail: { submission: received.digest, session, model, ...(input.extra?.refusal === 'session_missing' ? {} : {repair: input.repair}), result: input.result, ...(late !== null ? { late } : {}), ...(ctx.release !== null ? { release: ctx.release } : {}), ...(input.extra ?? {}), ...(call.signal?.aborted === true ? { caller_gone: true } : {}) },
      submissionRecord: record.digest,
    });

  if(parserError){await action({acceptance:'not_accepted',codes:[parserError.code],repair:[],result:null});return {call_result:'error',acceptance:'not_accepted',errors:[parserError]};}

  if (packIdOf(run.pack) !== 'knowledge-contribution') {
    for (const binding of run.sources) {
      const ref = parseReference(binding.reference);
      if (ref.scheme !== 'src') continue;
      const original = binding.artifact !== undefined
        ? await store.get<import('../../records/api.ts').SourceArtifactBody>(binding.artifact)
        : (await ctx.deps.records.artifacts.source(user, ref.sha256, { consumer: 'function' })
          ?? await ctx.deps.records.artifacts.sourceForRun(user, ref.sha256, run.run, { consumer: 'function' }))?.artifact;
      if (original?.kind !== 'source_artifact' || original.body.provenance_type !== 'client_captured') continue;
      const refusal = protocolError('SUBMISSION_SCHEMA_VIOLATION', CAPTURED_GROUND, { path: '/run' });
      await action({ acceptance: 'not_accepted', codes: [refusal.code], repair: [], result: null, extra: { refusal: 'captured_ground' } });
      return { call_result: 'error', acceptance: 'not_accepted', errors: [refusal] };
    }
  }

  // W06 R[1]: superseded by a newer revision of the same work, the runner's own (another runner's run of this pack that
  // names this run is a branch of theirs; a run of another pack, such as the verification, continues it).
  if (successors.length > 0) {
    await action({ acceptance: 'not_accepted', codes: ['RUN_SUPERSEDED'], repair: [], result: null, extra: { superseded_by: successors.map((s) => s.body.run) } });
    return { call_result: 'error', acceptance: 'not_accepted', errors: [protocolError('RUN_SUPERSEDED', `这次运行已有后续的运行 ${successors[successors.length - 1].body.run}，不再接受提交`, { path: '/run' })] };
  }
  if(management!==null){
    const refusal=protocolError('RUN_ABANDONED',PROTOCOL_CODES.RUN_ABANDONED.when,{path:'/run'});
    const result:ValidationResult={schema:'validation@1',run:run.run,submission:received.digest,acceptance:'not_accepted',errors:[refusal],rounds:{used:0,max:0},partitions:emptyPartitions(),cross_item:[],coverage:{complete:false,examined:0,total:run.items.length,note:'已放弃运行的新输入仍原样保存，不重新核验'},locks:{...(run.skills?{skills:run.skills}:{}),...(run.feeding_offset?{feeding_offset:run.feeding_offset}:{}),pack:run.pack,pack_digest:run.pack_digest,...(run.root?{root:run.root}:{})},trace:call.traceId};
    const saved=await saveResult(store,result,ctx.now().toISOString());
    await action({acceptance:'not_accepted',codes:['RUN_ABANDONED'],repair:[],result:saved.digest,extra:{refusal:'RUN_ABANDONED'}});
    return answerOf(saved.body);
  }
  let workflow: Awaited<ReturnType<typeof ctx.deps.workflows.byDigest>>;
  try { workflow = frozenWorkflow===undefined?await ctx.deps.workflows.byDigest(run.pack_digest,run.pack_space):frozenWorkflow; } catch (error) {
    const refusal = outOfDateRefusal(error);
    if (refusal === null) throw error;
    await action({ acceptance: 'not_accepted', codes: ['SUBMISSION_SCHEMA_VIOLATION'], repair: [], result: null, extra: { refusal: 'pack_out_of_date' } });
    return { call_result: 'error', acceptance: 'not_accepted', errors: refusal.errors.map((row) => ({ ...row, path: '/run' })) };
  }
  if (workflow === null) {
    ctx.log({ traceId: call.traceId, run: run.run, what: 'submit_result', detail: `pack version ${run.pack} (${run.pack_digest}) is no longer loadable` });
    await action({ acceptance: 'not_accepted', codes: ['SOURCE_READ_FAILED'], repair: [], result: null });
    return { call_result: 'error', acceptance: 'not_accepted', errors: [protocolError('SOURCE_READ_FAILED', `运行 ${run.run} 锁定的任务包版本 ${run.pack} 读不出来`, { path: '/run', fix: '请管理员从备份恢复这个任务包版本后原样重新提交' })] };
  }
  const retired = retiredVocabularyOf(workflow);
  if (retired !== null) {
    const text = outOfDateText(run.pack, retired, run.run);
    await action({ acceptance: 'not_accepted', codes: ['SUBMISSION_SCHEMA_VIOLATION'], repair: [], result: null, extra: { refusal: 'pack_out_of_date' } });
    return { call_result: 'error', acceptance: 'not_accepted', errors: [protocolError('SUBMISSION_SCHEMA_VIOLATION', text.message, { path: '/run', fix: text.fix })] };
  }
  // A job of the run that has not ended verifies the run's latest accepted result again before its submit. While it runs,
  // the same submission reads progress from the stored result, and a different one is kept as received but not validated,
  // so the job goes on.
  if (!refresh && workflow.effects?.some((row) => row.trigger === 'hub_template') && ctx.deps.dispatch?.inFlight) {
    const flight = await ctx.deps.dispatch.inFlight(run.run, user);
    if (flight !== null) {
      const dispatched = await latestAccepted(store, run.run);
      if (dispatched !== null && dispatched.body.submission === received.digest) return { ...answerOf(dispatched.body), dispatch: flight.notes };
      await action({ acceptance: 'not_accepted', codes: ['IDEMPOTENCY_MISMATCH'], repair: [], result: null, extra: { refusal: 'dispatch_in_flight', jobs: flight.jobs } });
      return { call_result: 'error', acceptance: 'not_accepted', dispatch: flight.notes, errors: [protocolError('IDEMPOTENCY_MISMATCH', `运行 ${run.run} 的派发作业 ${flight.jobs.join('、')} 还在进行；这次提交与派发所用的那次不同，已原样保存但没有核验，派发不受影响`, { path: '/run', fix: '读进展：逐字原样重新提交派发时的那次提交；要改内容，等作业结束后开新的核验运行' })] };
    }
  }
  if(!await criterionReviewVisible(ctx,user,run))return {call_result:'error',acceptance:'not_accepted',errors:[missingError(true,'/inputs','这次判据复核的来源记录','请复核请求的发起人或管理员把来源分享给你')]};
  const priorMaterial=workflow.workflow.incremental_submissions===true&&existing===null?(await store.find({key:INDEX.submissionRun,value:run.run,kind:'submission',newestFirst:true,limit:2})).items.find(r=>r.digest!==record.digest)?.body??null:null;
  const incrementalGrowth=workflow.workflow.incremental_submissions===true&&existing===null&&parsed?.success===true&&firstDeclarationGrowth(priorMaterial,args);
  const roundsUsed = await roundsUsedOf(ctx, run.run, received.digest);
  const base: Basis = { ctx, user, call, run, workflow, digest: received.digest, submissionRecord:record.digest, roundsUsed, ...(late !== null ? { late } : {}) };
  const early = earlyProblem(kept, received, args);
  let outcome: Validated;
  try {
    if (early !== null) {
      const errors = withRounds(workflow, args, [early], roundsUsed);
      outcome = { result: notAccepted(base, errors), problems: requirementsOf(errors) };
    } else if (parsed?.success === true && effective === null) {
      const error=protocolError('SUBMISSION_SCHEMA_VIOLATION','本次提交没有可沿用或显式声明的模型身份',{path:'/model_identity',fix:'本会话显式声明 model_identity，或带原先声明身份的同一 Circle 会话重新提交'});
      outcome={result:notAccepted(base,[error]),problems:new Set()};
    } else if (parsed?.success === true && effective !== null) outcome = await validate(base, effective, [], null);
    else outcome = await validatePartial(base, args, parsed?.error ?? null);
  } catch (error) {
    if (!(error instanceof HubReadFailure)) throw error;
    await action({ acceptance: null, codes: [error.reason], repair: [], result: null,
      actionResult: 'error', errorCode: error.reason,
      extra: { hub_error: true, source: error.reference, reason: error.reason, retry_attempts: error.attempts,
        message: error.message, fix: error.fix } });
    return { call_result: 'error', acceptance: 'not_accepted', errors: [protocolError('SOURCE_READ_FAILED', error.message, { fix: error.fix })] };
  }
  const sessionMissing = session === null && workflow.requirements.some(t => t.independent_of !== undefined&&!t.independence_by_account);
  if (sessionMissing) {
    outcome = { ...outcome, result: notAccepted(base, [protocolError('SUBMISSION_SCHEMA_VIOLATION', '独立复核缺少本会话的 id，整份提交未受理', {path:'', fix:'在请求头 Circle-Session-Id 里带上本会话的 id（1 到 200 个可打印 ASCII 字符），把同一份提交原样再交'}), ...outcome.result.errors]), problems: new Set() };
  }
  // A reference the parser refuses is an exact value that does not resolve (T03 R[3]). The checks have run all the same, and
  // what they found stays in the answer (W08 R[1]). A result the checks accepted is refused only for a string it would carry as
  // a ground, so a submission that was accepted before reads the same when it is validated again, and that refusal counts as
  // a repair round of the requirement the string is in. One that is refused anyway is told of every such string, except where
  // the exact checks already reported it.
  if (early === null && parsed?.success === true && effective !== null) {
    if (outcome.result.acceptance === 'accepted') {
      const loose = new Set(groundsOf(outcome.result).filter((reference) => !groundParses(reference)));
      const told = loose.size === 0 ? [] : withRounds(workflow, args, malformedReferences(args, loose), roundsUsed);
      if (told.length > 0) {
        const firm = requirementsOf(told);
        const result = notAccepted(base, [...told, ...outcome.result.errors]);
        if (outcome.result.locks.late !== undefined) result.locks.late = outcome.result.locks.late;
        outcome = { result, problems: new Set([...firm, ...outcome.problems]), waiting: new Set([...(outcome.waiting ?? [])].filter((key) => !firm.has(key))), ...(outcome.retryAttempts === undefined ? {} : { retryAttempts: outcome.retryAttempts }) };
      }
    } else {
      const told = new Set(outcome.result.errors.filter((error) => error.code === 'REFERENCE_UNRESOLVED').map((error) => error.path));
      const added = withRounds(workflow, args, malformedReferences(args).filter((error) => error.path === '' || !told.has(error.path)), roundsUsed);
      // Told only: the refusal they join keeps its own count of repair rounds (a submission without a session id counts none).
      if (added.length > 0) outcome = { ...outcome, result: { ...outcome.result, errors: [...outcome.result.errors, ...added] } };
    }
  }
  if(outcome.result.acceptance==='accepted'){const refusal=await groundsAudience(ctx,run,outcome.result,{submitter:user});if(refusal)outcome={result:notAccepted(base,[refusal]),problems:new Set()};}
  if(outcome.result.acceptance==='accepted')await applyDispatchResults(ctx,run,outcome.result);
  await recordResultRequests(ctx,run,outcome.result,roundsUsed,args);
  for(const error of outcome.result.errors)if(error.requirement&&isReason(error.code))outcome.problems.add(error.requirement);
  if(incrementalGrowth&&outcome.result.acceptance==='accepted')for(const key of [...outcome.problems])if(unknownOnlyRequirement(outcome.result,key))outcome.problems.delete(key);
  for(const key of outcome.waiting??[])outcome.problems.delete(key);
  const saved = await keepResult(base, outcome);
  await answerRepairedRequests(ctx,run,saved.result.body,saved.result.digest);
  await supersedeEarlierRequests(ctx,run,saved.result.body,saved.result.digest);
  await action({
    acceptance: saved.result.body.acceptance,
    codes: saved.result.body.acceptance === 'not_accepted' ? unique(saved.result.body.errors.map((e) => e.code)) : [],
    repair: [...saved.problems].sort(),
    result: saved.result.digest,
    extra: { ...(saved.result.body.acceptance==='accepted' && outcome.runtimeAdmission?.length ? {admission:outcome.runtimeAdmission} : {}), reevaluation:refresh,...(incrementalGrowth?{first_material_growth:true}:{}),retry_attempts: saved.retryAttempts,...(outcome.parentObservedSuccess?{parent_observed_success:true}:{}), ...(sessionMissing ? {refusal:'session_missing'} : {}) },
  });
  return withDispatch(ctx, run, answerOf(saved.result.body), call.traceId, user);
}

/** Decision 105 (W03, D06): an accepted run whose pack declares a hub_template effect row carries the jobs the Hub dispatched
 * for it. An accepted answer whose result is ready lets the Hub dispatch when the run has no job yet; a repeat of the same
 * submission reads the jobs' progress. Ready is every item accepted without error with every release requirement of the
 * hub_template rows that the item lists satisfied, so a run whose artifact is not verified yet (a plan run) does not try. */
async function withDispatch(ctx: EngineContext, run: RunRecord, answer: SubmitAnswer, traceId: string | null, user: Principal, readOnly = false): Promise<SubmitAnswer> {
  if (answer.acceptance !== 'accepted' || !answer.result || !ctx.deps.dispatch?.accepted) return answer;
  const workflow = await ctx.deps.workflows.byDigest(run.pack_digest);
  const rows = workflow?.effects?.filter((row) => row.trigger === 'hub_template') ?? [];
  if (!rows.length) return answer;
  const result = answer.result;
  const release = new Set(rows.flatMap((row) => row.release.requirements));
  const released = result.partitions.accepted.every((item) => item.requirements.every((row) => !release.has(row.requirement) || row.status === 'satisfied'));
  const ready = result.errors.length === 0 && Object.entries(result.partitions).every(([key, list]) => key === 'accepted' || list.length === 0) && result.partitions.accepted.length === run.items.length && released;
  try {
    const notes = await ctx.deps.dispatch.accepted(run.run, !readOnly && ready, user);
    return notes.length ? { ...answer, dispatch: notes } : answer;
  } catch (error) {
    ctx.log({ traceId, run: run.run, what: 'hub dispatch', detail: describe(error) });
    const current=await ctx.deps.records.principals.get(user.id).catch(()=>null);
    const next=current&&!current.disabled&&isAdmin(current)?`circle-hub run show ${run.run} --json`:'不要重新发送或另开运行重发；稍后原样重新提交原提交只读记录，或联系管理员检查';
    return { ...answer, dispatch: [{ outcome: 'unknown', missing_facts: [{fact:'本次调用未能取得可验证的作业状态',next_action:next}], next_action:next, text:'测试执行状态尚未确认：本次未取得可验证的作业状态；不要重新发送或另开运行重发；下一步：'+next }] };
  }
}

/** What a validation of one submission is made from. */
interface Basis {
  submissionRecord: string;
  ctx: EngineContext;
  user: Principal;
  call: CallContext;
  run: RunRecord;
  workflow: LoadedWorkflow;
  /** Digest of the submission as received. */
  digest: string;
  roundsUsed: Map<string, number>;
  late?: LateInputRow[];
}

interface Validated {
  criterionChanges?:import('./exact.ts').AcceptedCriterionChange[];
  runtimeAdmission?:RuntimeAdmission[];
  result: ValidationResult;
  /** Requirements whose problems in this submission count as a repair round. */
  problems: Set<string>;
  waiting?: Set<string>;
  retryAttempts?: Array<Record<string, unknown>>;
  parentObservedSuccess?:boolean;
  prepared?: Map<string, PreparedContribution>;
  refusals?:Map<string,string>;
  model?: string;
}

const requirementsOf = (errors: readonly ProtocolError[]): Set<string> => new Set(errors.flatMap((e) => (e.requirement !== undefined ? [e.requirement] : [])));

/** Arguments the Hub keeps but does not read: not canonical JSON, too large for a record, nested past MAX_SUBMISSION_DEPTH. */
function earlyProblem(kept: Kept, received: ReturnType<typeof receivedDigest>, args: unknown): ProtocolError | null {
  if (kept.why === 'canonical') {
    return protocolError('SUBMISSION_SCHEMA_VIOLATION', '提交里有规范 JSON 表示不了的值（孤立的代理字符，或嵌套超过 1000 层）：已原样保存，没有检查', {
      path: clipPointer(received.nonCanonicalPath ?? ''),
      fix: '把这个值改成完整的 Unicode 文本（不要截断在代理对中间）、减少嵌套后重新提交',
    });
  }
  if (kept.why === 'too_large') {
    return protocolError('SUBMISSION_SCHEMA_VIOLATION', '提交超过 Hub 一条记录的大小上限：已原样保存为对象，没有检查', {
      path: '',
      fix: '把被判对象分块（每块分别开运行），或缩短陈述和引文后重新提交',
    });
  }
  const deep = tooDeep(args, MAX_SUBMISSION_DEPTH);
  if (deep !== null) {
    return protocolError('SUBMISSION_SCHEMA_VIOLATION', `提交嵌套超过 ${MAX_SUBMISSION_DEPTH} 层：已原样保存，没有检查`, {
      path: clipPointer(deep),
      fix: `嵌套超过 ${MAX_SUBMISSION_DEPTH} 层`,
    });
  }
  return null;
}

/** How many malformed references one answer names; the others are counted in a last line, so the answer stays bounded. */
const MAX_NAMED_REFERENCES = 32;

/**
 * Strings of a submission that the contract takes for a ground (src, tree or rec) and the reference parser refuses: an
 * escape where none is needed, an escape that is not UTF-8. Such a string cites nothing, while the grounds of a result are
 * read from these same strings (ground-extraction.ts). Each one is an error of the submission, with where it is and, when
 * its target is plain, how it is spelled; `only` keeps the search to the strings named in it.
 */
function malformedReferences(args: unknown, only?: ReadonlySet<string>): ProtocolError[] {
  const found: ProtocolError[] = [];
  let more = 0;
  const stack: { value: unknown; path: string }[] = [{ value: args, path: '' }];
  while (stack.length > 0) {
    const top = stack.pop()!;
    if (typeof top.value === 'string') {
      if (!top.value.includes(':') || (only !== undefined && !only.has(top.value)) || !Ground.safeParse(top.value).success) continue;
      try {
        parseReference(top.value);
      } catch (error) {
        if (!(error instanceof ReferenceSyntaxError)) throw error;
        if (found.length >= MAX_NAMED_REFERENCES) { more++; continue; }
        let canonical: string | null = null;
        try { canonical = normalizeReference(top.value); } catch (again) { if (!(again instanceof ReferenceSyntaxError)) throw again; }
        found.push(protocolError('REFERENCE_UNRESOLVED', `引用格式不对：${error.message}`, { path: clipPointer(top.path), ...(canonical === null ? {} : { fix: `按规范写法改写这条引用：${canonical}` }) }));
      }
    } else if (Array.isArray(top.value)) {
      for (let i = top.value.length - 1; i >= 0; i--) stack.push({ value: top.value[i], path: `${top.path}/${i}` });
    } else if (top.value !== null && typeof top.value === 'object') {
      const entries = Object.entries(top.value);
      for (let i = entries.length - 1; i >= 0; i--) stack.push({ value: entries[i][1], path: `${top.path}${pointerOf(entries[i][0])}` });
    }
  }
  if (more > 0) found.push(protocolError('REFERENCE_UNRESOLVED', `另有 ${more} 处引用同样不是规范写法`, { path: '', fix: '按 get_nodes、resolve_reference 给出的引用原样改写' }));
  return found;
}

/** Rounds left on whole-rejection errors inside a requirement's statements (scenario 2: the receipt carries the rounds left). */
function withRounds(workflow: LoadedWorkflow, submission: unknown, errors: ProtocolError[], roundsUsed: ReadonlyMap<string, number>): ProtocolError[] {
  return errors.map((e) => {
    const key = e.requirement ?? requirementAt(workflow, submission, e.path);
    const template = key === null ? undefined : workflow.requirements.find((t) => t.key === key);
    if (template === undefined) return e;
    const rounds = repairRounds(template);
    return { ...e, requirement: template.key, ...(rounds > 0 ? { rounds_left: Math.max(0, rounds - (roundsUsed.get(template.key) ?? 0)) } : {}) };
  });
}

function notAccepted(base: Basis, errors: ProtocolError[]): ValidationResult {
  const { run, workflow, roundsUsed } = base;
  const max = workflow.requirements.reduce((m, t) => Math.max(m, repairRounds(t)), 0);
  const used = Math.min(max, workflow.requirements.reduce((m, t) => Math.max(m, Math.min(roundsUsed.get(t.key) ?? 0, repairRounds(t))), 0));
  return {
    schema: 'validation@1',
    run: run.run,
    submission: base.digest,
    acceptance: 'not_accepted',
    errors,
    rounds: { used, max },
    partitions: emptyPartitions(),
    cross_item: [],
    coverage: { complete: false, examined: 0, total: run.items.length, note: '提交未受理，没有分区' },
    locks: { ...(base.late !== undefined ? { late: { inputs: base.late, refresh: null } } : {}), ...(run.skills?{skills:run.skills}:{}),...(run.feeding_offset?{feeding_offset:run.feeding_offset}:{}),...(run.unversioned_root ? { unversioned_root: run.unversioned_root } : {}), pack: run.pack, pack_digest: run.pack_digest, ...(run.root !== undefined ? { root: run.root } : {}) },
    trace: base.call.traceId,
  };
}

/**
 * Stores the result. A result a record cannot hold (over the record limit, or nesting canonical JSON refuses) is answered not
 * accepted with SUBMISSION_SCHEMA_VIOLATION and the fix to split the target, so that every call still gets a receipt.
 */
async function keepResult(base: Basis, outcome: Validated): Promise<{ result: StoredRecord<ValidationResult>; problems: Set<string>; retryAttempts: Array<Record<string, unknown>> }> {
  const { ctx } = base;
  const store = ctx.deps.records.store;
  try {
    const save = async () => {
      const criteria=outcome.criterionChanges??[];
      if(outcome.result.acceptance!=='accepted')return saveResult(store,outcome.result,ctx.now().toISOString());
      if(outcome.prepared===undefined&&!criteria.length&&!base.run.criterion_review)return saveResult(store,outcome.result,ctx.now().toISOString());
      // What storing the contributions reads is read now, before the transaction holds its locks (issue #104).
      const plans=new Map<string,ContributionAppendPlan|null>();
      if(outcome.prepared!==undefined){
        const accepted=new Set(outcome.result.partitions.accepted.filter(item => item.requirements.length > 0 && item.requirements.every(r => r.status === 'satisfied')).map(item => item.item));
        for(const [item,prepared] of outcome.prepared)if(accepted.has(item))plans.set(item,await ctx.deps.knowledge.layers!.contributions.planAppend(prepared,{run:base.run.run}));
      }
      return store.withTransaction(async tx => {
        await publishCriterionRequests(ctx,base.run,base.submissionRecord,criteria,outcome.result,tx);
        if(outcome.prepared===undefined){const stored=await saveResult(store,outcome.result,ctx.now().toISOString(),tx);await answerCriterionReview(ctx,base.run,stored,tx);return stored;}

        const receipt: NonNullable<ValidationResult['contributions']> = { submitted: outcome.prepared!.size+(outcome.refusals?.size??0), stored: [], not_stored: [...(outcome.refusals??new Map())].map(([item,reason])=>({item,reason})) };
        const eligible = new Set(outcome.result.partitions.accepted.filter(item => item.requirements.length > 0 && item.requirements.every(r => r.status === 'satisfied')).map(item => item.item));
        const layer = ctx.deps.knowledge.layers!.contributions;
        await layer.lockIdentities([...outcome.prepared!].filter(([item]) => eligible.has(item)).map(([, prepared]) => prepared), tx);
        for (const [item, prepared] of outcome.prepared!) {
          if (!eligible.has(item)) {
            const state = Object.values(outcome.result.partitions).flat().find(row => row.item === item);
            const missing = state?.requirements.filter(r => r.status !== 'satisfied').map(r => r.requirement).join('、') ?? '';
            receipt.not_stored.push({ item, reason: `要求尚未全部满足，未入回注层：${missing}；按本回执的要求和修正说明修复后，用 submit_result 重新提交本次运行` });
            continue;
          }
          const record = await layer.append(prepared, {run:base.run.run,submission:base.digest,session:sessionOf(base.call),model:outcome.model!}, tx, plans.get(item) ?? null);
          receipt.stored.push({ item, record });
        }
        return saveResult(store, { ...outcome.result, contributions: receipt }, ctx.now().toISOString(), tx);
      });
    };
    return { result: await save(), problems: outcome.problems, retryAttempts: outcome.retryAttempts ?? [] };
  } catch (error) {
    if (!(error instanceof LimitError) && !(error instanceof CanonicalizationError)) throw error;
    ctx.log({ traceId: base.call.traceId, run: base.run.run, what: 'submit_result', detail: `validation result not stored: ${describe(error)}` });
    const size = error instanceof LimitError && typeof error.detail.size === 'number' ? error.detail.size : null;
    const limit = error instanceof LimitError && typeof error.detail.limit === 'number' ? error.detail.limit : null;
    const message =
      size !== null && limit !== null
        ? `这次提交的校验结果有 ${size} 字节，超过 Hub 一条记录的上限 ${limit} 字节，存不下，没有受理`
        : '这次提交的校验结果超出 Hub 一条记录能存的范围，存不下，没有受理';
    const tooLarge = protocolError('SUBMISSION_SCHEMA_VIOLATION', message, {
      path: '',
      fix: size !== null && limit !== null ? `把被判对象分成至少 ${Math.ceil(size / limit)} 块（每块分别开运行），或缩短陈述和引文后重新提交` : '把被判对象分块（每块分别开运行），或缩短陈述和引文后重新提交',
    });
    return { result: await saveResult(store, notAccepted(base, [tooLarge]), ctx.now().toISOString()), problems: new Set(), retryAttempts: outcome.retryAttempts ?? [] };
  }
}

/** Where each entry of a checked submission stands in the arguments (W08 R[1] checks the entries that parse on their own). */
interface Positions {
  items: number[];
  cross: number[];
}

function remap(path: string | undefined, positions: Positions | null): string | undefined {
  if (path === undefined || positions === null) return path;
  const m = /^\/(items|cross_item)\/([0-9]+)(.*)$/.exec(path);
  if (m === null) return path;
  const original = (m[1] === 'items' ? positions.items : positions.cross)[Number(m[2])];
  return original === undefined ? path : `/${m[1]}/${original}${m[3]}`;
}

/**
 * W08 R[1] for arguments that do not parse as submission@1: their issues are the whole-rejection codes, and the entries that
 * parse on their own (items[] and cross_item[], each kept once, none an issue points into) are checked like a submission, so
 * the not-accepted receipt also names their causes and item-level refutations.
 */
async function validatePartial(base: Basis, args: Record<string, unknown>, error: z.ZodError | null): Promise<Validated> {
  const slotSchema = slotSchemaOf(base.workflow)?.schema as Record<string, unknown> | undefined;
  const issues = error === null ? [] : withRounds(base.workflow, args, issuesOf(error, '', slotSchema), base.roundsUsed);
  const pointed = (field: string): Set<number> =>
    new Set((error?.issues ?? []).flatMap((i) => (i.path[0] === field && typeof i.path[1] === 'number' ? [i.path[1]] : [])));
  const badItems = pointed('items');
  const badCross = pointed('cross_item');
  const positions: Positions = { items: [], cross: [] };
  const items: Submission['items'] = [];
  const seen = new Set<string>();
  if (Array.isArray(args.items)) {
    args.items.forEach((raw, i) => {
      const entry = badItems.has(i) ? null : ItemSubmission.safeParse(raw);
      if (entry === null || !entry.success || seen.has(entry.data.item)) return;
      seen.add(entry.data.item);
      items.push(entry.data);
      positions.items.push(i);
    });
  }
  const cross: NonNullable<Submission['cross_item']> = [];
  if (Array.isArray(args.cross_item)) {
    args.cross_item.forEach((raw, j) => {
      const entry = badCross.has(j) ? null : CrossItemSubmission.safeParse(raw);
      if (entry === null || !entry.success) return;
      // A premise is a position in the arguments; in the checked entries it would point elsewhere.
      cross.push(entry.data.epistemic === 'model_judgment' ? { ...entry.data, premises: [] } : entry.data);
      positions.cross.push(j);
    });
  }
  const model = typeof args.model === 'string' && args.model.length > 0 ? args.model : UNDECLARED_MODEL;
  const partial: EffectiveSubmission = { run: base.run.run, model, items, ...(cross.length > 0 ? { cross_item: cross } : {}) };
  const checked = await validate(base, partial, issues.length > 0 ? issues : [protocolError('SUBMISSION_SCHEMA_VIOLATION', '提交的结构不对', { path: '' })], positions);
  return checked;
}

/** Whole-submission boundary; an unruled interpreter is preserved but never executed. */
export function runtimeCheckProblems(workflow: LoadedWorkflow, items: readonly {id:string}[], submission: Submission): ProtocolError[] {
  const errors: ProtocolError[] = [];
  const add = (path:string,message:string) => errors.push(protocolError('SUBMISSION_SCHEMA_VIOLATION',message,{path,fix:'按要求的 run_table 和已发布的裁定清单修正；样例必须引用本运行的条目后重新提交'}));
  for (const [i,check] of (submission.checks ?? []).entries()) {
    const at = pointerOf('checks',i);
    const requirement = workflow.requirements.find(r=>r.key===check.requirement);
    if (!requirement?.run_table) add(at+'/requirement','要求没有声明允许运行内的表');
    if (workflow.ledger?.shapes.some(row=>row.requirement===check.requirement && row.interpreter===check.interpreter)) {
      const interpreter = getInterpreter(check.interpreter);
      if (!interpreter || interpreter.validateTable(check.table).length) add(at+'/table','表不符合裁定清单允许的解释器格式');
    }
    check.samples.forEach((sample,j)=>{
      if (!items.some(item=>item.id===sample.item)) add(at+`/samples/${j}/item`,'样例不在本运行的条目中');
    });
  }
  return errors;
}

async function validate(base: Basis, submission: EffectiveSubmission, before: ProtocolError[], positions: Positions | null): Promise<Validated> {
  const { ctx, user, call, run, workflow, roundsUsed } = base;
  const capability=workflow.workflow.contribution;
  const attribute=(errors:ProtocolError[])=>errors.map(error=>{
    const tokens=error.path?.split('/');
    return capability!==undefined&&tokens?.[1]==='items'&&tokens[3]==='slots'&&tokens[4]===capability.slot?{...error,requirement:capability.requirement}:error;
  });
  const structure = attribute([...slotProblems(workflow, run.items, submission), ...runtimeCheckProblems(workflow,run.items,submission)]);
  if(submission.criterion_changes?.length&&!run.submission_due)structure.push(protocolError('SUBMISSION_SCHEMA_VIOLATION','历史运行缺少提交期限，不能建立判据复核请求',{path:'/criterion_changes',fix:'以本运行为 predecessor 开新修订，取得明确提交期限后重新提交声明'}));
  const exactAttempts: Array<Record<string, unknown>> = [];
  const scope = await buildScope(ctx, run, workflow, user, 'function', exactAttempts, base.late);
  const resolver = createResolver(ctx, scope, 'function', exactAttempts);
  const carried = await carriedItems(ctx, scope, resolver, workflow, run, submission);
  for (const p of carried.problems) structure.push(protocolError('SUBMISSION_SCHEMA_VIOLATION', p.message, { path: p.path, item: p.item }));
  const prepared = workflow.workflow.contribution === undefined ? undefined : new Map<string, PreparedContribution>();
  const refusals=new Map<string,string>();
  const admission=capability===undefined?undefined:{requirement:capability.requirement,outcomes:new Map<string,CheckOutcome[]>()};
  const contributionScope: ContributionScope = {run:run.run,classifications:workflow.workflow.feeding?.classifications,
          additionalRoots: run.unversioned_root ? [{ root: run.unversioned_root, composition: (()=>{const value=run.target_basis.find(c=>c.statement.data?.field==='unversioned_root')?.statement.data?.composition;return typeof value==='string'?value:null;})() }] : [],
          model:submission.model,session:sessionOf(call),
          composition:(()=>{const value=run.target_basis.find(c=>c.statement.data?.field==='build'&&c.statement.data?.root===run.root)?.statement.data?.composition;return typeof value==='string'?value:null;})(),
          root:run.root ?? null, product:run.product ?? null, resolve:async reference => {
            // K03 R[5]: this layer takes the originals of the locked roots as they are written; one written as of another root is refused.
            const resolved = await resolver.resolve(reference, { sameRoot: true });
            if (!resolved.ok) return resolved;
            const ref = parseReference(reference);
            if (ref.scheme !== 'rec') return resolved;
            const record = await ctx.deps.records.store.get(ref.record);
            const bytes = record === null ? null : recordBytes(record, ref.pointer);
            return record === null || bytes === null ? resolved : {ok:true as const,value:{...resolved.value,recordSource:{sha256:sha256Hex(bytes),record:record.digest,provenance:record.provenance,kind:record.kind,schema:record.schema}}};
          },
  };
  if (prepared !== undefined) {
    const slot = workflow.workflow.contribution!.slot;
    const layer = ctx.deps.knowledge.layers?.contributions;
    for (const [i, item] of submission.items.entries()) {
      if (item.handling !== 'handled') continue;
      const claims = item.slots?.[slot];
      const at = pointerOf('items', i, 'slots', slot);
      if (layer === undefined || !Array.isArray(claims) || claims.length !== 1) {
        structure.push(protocolError('SUBMISSION_SCHEMA_VIOLATION', layer === undefined ? '回注层尚未接通' : '每个回注条目必须有且只有一条回注产物', {path:at,item:item.item}));
        continue;
      }
      const claim = claims[0];
      try {
        const value = await layer.prepare(user, { ...(isObject(claim.data) ? claim.data : {}), kind:claim.code, statement:claim.text }, contributionScope);
        prepared.set(item.item, value);
      } catch(error) {
        if(error instanceof ContributionRefusal){
          const statement=`${error.message}；${error.fix}`;
          refusals.set(item.item,statement);
          admission!.outcomes.set(item.item,[{verdict:'fail',code:error.admissionCode,statement,grounds:[],tier:'blocking',pointer:`/slots/${slot}/0`,data:{fix:error.fix}}]);
          ctx.log({traceId:call.traceId,run:run.run,what:'contribution.admission',detail:JSON.stringify({code:error.admissionCode,...error.detail})});
          continue;
        }
        if (!(error instanceof KnowledgeError)) throw error;
        structure.push(protocolError(error.code ?? 'SUBMISSION_SCHEMA_VIOLATION', error.message, {path:at,item:item.item,fix:error.message,requirement:capability!.requirement}));
      }
    }
  }
  const declarations = new Set((run.outputs?.tasks ?? []).map(output => output.id));
  for (const [i, output] of (submission.task_outputs ?? []).entries()) if (!declarations.has(output.output)) structure.push(protocolError('SUBMISSION_SCHEMA_VIOLATION', '按任务的产出未在任务包里声明', {path:pointerOf('task_outputs',i,'output'),fix:'请任务包维护人在 workflow.outputs.tasks 声明该产出，或从 task_outputs 移除后重新提交'}));
  const exact = await resolveSubmission(scope, resolver, workflow, run.items, submission);
  const origin: ProducerOrigin = submissionOrigin(submission,[run.session ?? null, sessionOf(call)],run,sessionOf(call));
  const author: AuthorOrigin | null = await authorOriginOf(ctx, run);
  const moved = (errors: ProtocolError[]): ProtocolError[] => errors.map((e) => (positions === null || e.path === undefined ? e : { ...e, path: remap(e.path, positions) }));
  // Partial-schema errors already carry original argument positions and rounds.
  const prior = before.map(error => { const attributed = attribute([error])[0]; return attributed.requirement === error.requirement ? error : withRounds(workflow, submission, [attributed], roundsUsed)[0]; });
  const rejection = [...prior, ...moved(withRounds(workflow, submission, attribute([...structure, ...exact.errors]), roundsUsed))];
  const input = {
    run,
    workflow,
    submission,
    submissionDigest: base.digest,
    submissionRecord:base.submissionRecord,
    exact,
    carried: carried.carried,
    roundsUsed,
    origin,
    author,
    traceId: call.traceId,
    ...(admission===undefined?{}:{admission}),
    ...(base.late !== undefined ? { late: { inputs: base.late } } : {}),
  };
  if (rejection.length === 0) {
    const evaluation = await evaluate(ctx, input);
    evaluation.result.errors.push(...(exact.criterionRefusals??[]));
    const firmCriteria = requirementsOf(exact.criterionRefusals ?? []);
    const waiting = new Set([...evaluation.waiting].filter((key) => !firmCriteria.has(key)));
    return { criterionChanges:exact.criterionChanges, runtimeAdmission:evaluation.runtimeAdmission, result: evaluation.result, problems: new Set([...evaluation.problems, ...evaluation.uncovered]), waiting, retryAttempts: [...exactAttempts, ...evaluation.retryAttempts],parentObservedSuccess:evaluation.parentObservedSuccess, ...(prepared === undefined ? {} : {prepared,refusals,model:submission.model}) };
  }
  // W08 R[1]: the checks still run on the items whose own values resolved; their refutations are the fix notes.
  const failed = new Set<string>([...exact.failedItems, ...structure.flatMap((e) => (e.item !== undefined ? [e.item] : []))]);
  const evaluation = await evaluate(ctx, { ...input, exclude: failed });
  const notes = moved(evaluation.errors.filter((e) => e.code !== 'core.coverage.shortfall'));
  const result = notAccepted(base, [...rejection, ...notes]);
  if (evaluation.result.locks.late !== undefined) result.locks.late = evaluation.result.locks.late;
  if (prepared !== undefined) {
    const items = submission.items.filter(item => item.handling === 'handled');
    result.contributions = {
      submitted: items.length, stored: [], not_stored: items.map(item => ({item:item.item,
        reason: refusals.get(item.item) ?? (rejection.filter(error => error.item === item.item).map(error => error.fix ?? error.message).join('；')
          || '整份提交未受理，未入回注层；按边界修正说明修复后，用 submit_result 重新提交本次运行')})),
    };
  }
  const firm = requirementsOf(rejection);
  return {
    result,
    problems: new Set([...firm, ...evaluation.problems]),
    waiting: new Set([...evaluation.waiting].filter((key) => !firm.has(key))),
    retryAttempts: [...exactAttempts, ...evaluation.retryAttempts],
  };
}
