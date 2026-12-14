import {completeKnowledgeView,parseViewId} from '../../knowledge/api.ts';
import {defectIndexKeys,mergeIndexBindings,narrowIndexId} from './index-default.ts';
// Binding the start_run inputs to the workflow's input slots (W02 F[8], P02, A03): a reference the caller may read (an
// upload_file result, or a Hub record reference, B03 R[4]) or an external object read through its system pack as the
// caller. Each source is parsed with the core parser for its media type; required slots must be given and the media type or
// external type must be one the slot accepts. A record bound as input is a source whose provenance is the record: its
// canonical JSON is stored as a generated artifact so that fragments of it can be cited.
import type { SourceRole } from '../../../contracts/generated/vocabulary.ts';
import {Sha256} from '../../../contracts/src/common.ts';
import type { ProtocolError } from '../../../contracts/src/common.ts';
import type { BoundInput, WorkflowInput } from '../../../contracts/src/pack.ts';
import { ExternalObjectId } from '../../../contracts/src/reference.ts';
import type { InputBinding, SourceBinding } from '../../../contracts/src/run.ts';
import { disclosedExistence, recordExistence, sha256Hex, type Principal, type VariableSnapshot } from '../../records/api.ts';
import { EXTERNAL_ARTIFACT, type LoadedWorkflow, type ExternalReadContext } from '../../ports.ts';
import { ReferenceSyntaxError, parseReference, parserKey, recognizeAsync, type ParseOptions, type Reference } from '../../refs/api.ts';
import type { EngineContext } from './deps.ts';
import { Refusal, missingError, protocolError, unavailableError } from './errors.ts';
import { recordBytes } from './exact.ts';
import { identityOf, runOfRecord } from './readers.ts';
import {isPersonalSpace,personalExternalAllowed,personalCapabilityError} from '../packs/personal-capabilities.ts';
import {guardedRecords} from './grounds.ts';
import { essence, isObject } from './util.ts';

export interface BoundSource {
  slot: string;
  role: SourceRole;
  binding: SourceBinding;
  input: BoundInput;
  sha256: string;
  /** The Hub record the source was bound by, and the run that record belongs to (a handover when it is the predecessor). */
  record: { digest: string; run: string | null } | null;
  sourceRecord?:string;metaSource?:string;metaRecord?:string;readManifest?:string;requested?:string;
  /** The input is bound to the observation that its system has no such object: said in the answer as an evidence gap. */
  absence?:{code:'SOURCE_ABSENT'|'SOURCE_PENDING_REVIEW';message:string};
}

interface Read {
  bytes: Uint8Array;
  mediaType: string;
  sha256: string;
  binding: Omit<SourceBinding, 'role' | 'slot'>;
  external: string | null;
  meta: Record<string, unknown> | null;
  record: { digest: string; run: string | null } | null;
  sourceRecord?:string;metaSource?:string;metaRecord?:string;readManifest?:string;requested?:string;
  absence?:BoundSource['absence'];
}

const mediaAccepted = (slot: WorkflowInput, mediaType: string): boolean => slot.accepts.filter((a) => a.includes('/')).some((a) => a.toLowerCase() === essence(mediaType));
const externalType = (id: string): string => id.split(':').slice(0, 2).join(':');

/** A trailing revision of an external object id: a root or a root pair (the knowledge views), the shape views.ts splitRevision cuts. */
const TRAILING_REVISION = /@([0-9a-f]{64}(?:\.\.[0-9a-f]{64})?)$/;

/** The observation of an absent object, as D05 R[3] words it. */
export const absenceLabel=(absent:{system:string;object:string;observed_at:string}):string=>`系统 ${absent.system} 里没有 ${absent.object}（读于 ${absent.observed_at}）`;

/** The external identity with the revision the Hub read, when it can carry one (SourceBinding.external). */
export function withRevision(id: string, revision: string | null): string {
  // Already pinned: a trailing root or root pair, or exactly the revision that was read — never pinned twice.
  if (revision === null || TRAILING_REVISION.test(id) || id.endsWith(`@${revision}`)) return id;
  // A literal @ inside the id (the catalog name of a knowledge view) is percent-escaped, so the identity with its
  // revision still fits system:type:id[@revision]; the view parser percent-decodes the value back to the same catalog.
  const full = `${id.replaceAll('@', '%40')}@${revision}`;
  return ExternalObjectId.safeParse(full).success ? full : id;
}

const VIEW_ID_FIX = '照该输入槽说明里的写法逐字填视图标识：knowledge:<视图>:<产品>:<构建>?<参数>=<取值>；错误里点名的参数必须写上，取值不要自己编；改好后重新开始运行';

function recordMeta(digest: string, record: { kind: string; schema: string; created_at: string }, pointer: string | undefined, source: string): Record<string, unknown> {
  return { record: digest, kind: record.kind, schema: record.schema, created_at: record.created_at, ...(pointer !== undefined ? { pointer } : {}), source };
}

/**
 * The limits a record of this Hub is parsed with when a run reads it as an input. A parser's own limits (16 MiB for JSON) bound
 * a file somebody uploads; a record is bounded where it is stored (CIRCLE_HUB_MAX_RECORD_BYTES, at most 256 MiB), and what the Hub
 * stored a later run must be able to read: on 2026-12-14 the result a merge run binds was 7.7 MB for a batch of small cases and
 * about 20 MB for a batch of large ones (decision 247). The node and selector limits grow by the same sixteen times.
 */
export const RECORD_PARSE_LIMITS: ParseOptions = { maxBytes: 256 * 1024 * 1024 + 64 * 1024, maxNodes: 32_000_000, maxSelectorChars: 1024 * 1024 * 1024 };

export async function recordInput(ctx: EngineContext, slot: string, digest: string, record: { kind: string; schema: string; provenance: string; created_at: string; body: unknown }): Promise<BoundInput | null> {
  const bytes = recordBytes(record, undefined);
  if (bytes === null) return null;
  const parsed = await recognizeAsync(ctx.parsers, bytes, 'application/json', RECORD_PARSE_LIMITS);
  if (parsed === null) return null;
  const sha256 = sha256Hex(bytes);
  return { slot, external: null, sha256, media_type: 'application/json', parser: parserKey(parsed.parser), model: parsed.document.model, meta: recordMeta(digest, record, undefined, sha256) };
}

export async function bindInputs(
  ctx: EngineContext,
  user: Principal,
  workflow: LoadedWorkflow,
  inputs: Record<string, InputBinding | InputBinding[]>,
  runId: string,
  traceId: string,
  composition?: string | null,
  build?:string,
  variables?:VariableSnapshot,
  unversioned?: ExternalReadContext['unversioned'],
  feeding?:import('../../knowledge/api.ts').FeedingScope&{feeding_offset?:ExternalReadContext['feeding_offset']},
  late: ReadonlySet<string> = new Set(),
): Promise<BoundSource[]> {
  const { artifacts, store } = ctx.deps.records;
  const errors: ProtocolError[] = [];
  const notes: string[] = [];
  const out: BoundSource[] = [];
  const slots = new Map(workflow.workflow.inputs.map((s) => [s.slot, s]));
  const schemaError = (path: string, message: string, fix?: string): void => {
    errors.push(protocolError('SUBMISSION_SCHEMA_VIOLATION', message, { path, ...(fix ? { fix } : {}) }));
  };
  // The neutral answer is for the credential and login classes only (D05 R[3]): held bytes, a refused Hub account.
  const gone = (path: string, note: string): void => {
    errors.push(unavailableError(path));
    notes.push(`${path}: ${note}`);
  };
  // Not found or no permission (decision 112): the caller is told which, the admin note keeps the detail.
  const missingAt = (exists: boolean, path: string, what: string, note: string, fix?: string): void => {
    errors.push(missingError(exists, path, what, fix));
    notes.push(`${path}: ${note}`);
  };
  const readFailed = (path: string, message: string, fix: string, note: string): void => {
    errors.push(protocolError('SOURCE_READ_FAILED', message, { path, fix }));
    notes.push(`${path}: ${note}`);
  };
  for (const name of Object.keys(inputs)) {
    if (!slots.has(name)) schemaError(`/inputs/${name}`, `任务包没有输入槽 ${name}（有：${[...slots.keys()].join('、')}）`);
  }
  // Cheap checks first. A knowledge view id that lacks a required parameter is a deterministic caller mistake: say so at once,
  // with the way to write it, instead of building another input's large view first and reporting it behind a bare "unavailable".
  for (const [name, given] of Object.entries(inputs)) {
    if (!slots.has(name)) continue;
    const list = Array.isArray(given) ? given : [given];
    for (const [k, binding] of list.entries()) {
      if (!('external' in binding) || !binding.external.startsWith('knowledge:')) continue;
      // Only a missing required parameter is certain to fail at the read: other grammar problems are left to the reader.
      const parsed = parseViewId(binding.external);
      if (!parsed.ok && parsed.missing !== undefined) schemaError(Array.isArray(given) ? `/inputs/${name}/${k}` : `/inputs/${name}`, parsed.reason, VIEW_ID_FIX);
    }
  }

  const readReference = async (slot: WorkflowInput, path: string, text: string, artifact?: string): Promise<Read | null> => {
    let ref: Reference;
    try {
      ref = parseReference(text);
    } catch (error) {
      if (!(error instanceof ReferenceSyntaxError)) throw error;
      schemaError(path, `引用格式不对：${error.message}`);
      return null;
    }
    if (ref.scheme === 'src') {
      if (ref.selector !== undefined) {
        schemaError(path, '输入要引用整份源文件（src:<sha256>），不是其中的片段');
        return null;
      }
      if (artifact !== undefined) {
        const pinned = await store.get<{sha256?:unknown}>(artifact);
        if (pinned?.kind !== 'source_artifact' || pinned.body.sha256 !== ref.sha256) {
          schemaError(path, 'artifact 与 src 字节摘要或原件记录不符；从同一次 upload_file 回执复制这两个字段');
          return null;
        }
      }
      const source = await artifacts.source(user, ref.sha256, { consumer: 'function', ...(artifact ? {record:artifact} : {}) })??await ctx.deps.knowledge?.spaces?.spaceSource(user,ref.sha256,undefined,'function',artifact)??null;
      if (source === null) {
        // Another account's personal upload is answered neutrally (D05 R[3]); team and system originals say which.
        // Without a way to look the source up, the answer stays neutral.
        const existence = typeof artifacts.records === 'function' ? disclosedExistence(user.id, await artifacts.records(ref.sha256)) : 'neutral';
        if (existence === 'neutral') { gone(path, 'source absent or not readable by the caller'); return null; }
        const exists = existence === 'exists';
        missingAt(exists, path, `原件 src:${ref.sha256}`, exists ? 'source not readable by the caller' : 'no such source', exists ? '请上传者或管理员把这份原件分享给你，或换一份你能读的原件' : '核对摘要；先用 upload_file 上传，再用它返回的引用');
        return null;
      }
      if (source.bytes === null) {
        gone(path, `bytes withheld (${source.readTier})`);
        return null;
      }
      if(isPersonalSpace(workflow.pack?.space)&&'read' in source.artifact.body.origin&&!await ctx.deps.knowledge?.spaces?.mayReadSource(user,ref.sha256,undefined,'function',source.artifact.digest)){
        errors.push(personalCapabilityError(path));return null;
      }
      if (!mediaAccepted(slot, source.mediaType)) {
        schemaError(path, `输入槽 ${slot.slot} 不接受媒体类型 ${source.mediaType}（接受：${slot.accepts.join('、')}）`);
        return null;
      }
      if (source.artifact.body.provenance_type === 'client_captured' && workflow.pack.id !== 'knowledge-contribution') {
        schemaError(path, '客户端捕获的原件只能随操作记录进入回注层，不能作其他工作流的输入或核验根据（决定 73）');
        return null;
      }
      return {
        bytes: source.bytes,
        mediaType: source.mediaType,
        sha256: ref.sha256,
        sourceRecord:source.artifact.digest,
        binding: { reference: `src:${ref.sha256}`,artifact:source.artifact.digest,...(await artifacts.mayDeclareUpload?.(user,source.artifact.digest)?{upload_declaration:{by:user.id}}:{}),media_type: source.mediaType, ...(source.artifact.body.name ? { label: source.artifact.body.name } : {}) },
        external: null,
        meta: null,
        record: null,
      };
    }
    if (artifact !== undefined) {
      schemaError(path, 'artifact 只能与整份 src 原件引用一起使用；rec 引用本身已确定记录');
      return null;
    }
    if (ref.scheme === 'rec') {
      const record = await guardedRecords(ctx).read(ref.record, identityOf(user));
      if (record === null) {
        const stored = await store.get(ref.record);
        const existence = await recordExistence(store, user.id, stored);
        if (existence === 'neutral') { gone(path, 'record not visible to the caller'); return null; }
        const exists = existence === 'exists';
        missingAt(exists, path, `记录 rec:${ref.record}`, exists ? 'record not visible to the caller' : 'no such record', exists ? '请记录所在运行的运行者分享给你，或换一条你能读的记录' : '核对记录摘要');
        return null;
      }
      if(record.kind==='source_artifact'){
        const artifact=await store.get(ref.record);
        if(!artifact||!await artifacts.canRead(user,artifact as import('../../records/api.ts').SourceArtifact)){gone(path,'source metadata absent or not readable by the caller');return null;}
      }
      if (record.provenance === 'client_captured' && workflow.pack.id !== 'knowledge-contribution') {
        schemaError(path, '客户端捕获的原件只能随操作记录进入回注层，不能作其他工作流的输入或核验根据（决定 73）');
        return null;
      }
      const bytes = recordBytes(record, ref.pointer);
      if (bytes === null) {
        schemaError(path, 'JSON Pointer 在这条记录里指不到任何值');
        return null;
      }
      if (!mediaAccepted(slot, 'application/json')) {
        schemaError(path, `输入槽 ${slot.slot} 不接受 Hub 记录（application/json）`);
        return null;
      }
      const reference = text;
      const artifact = await artifacts.ingest({
        bytes,
        mediaType: 'application/json',
        origin: { generated: { generator: 'runs.record@1', inputs: [reference] } },
        author: { user: user.id },
        provenanceType: record.provenance,
        visibility: { readers: [user.id], admins: true, packs: [], shareable: false },
        name: `${record.kind}-${ref.record.slice(0, 12)}.json`,
        run: runId,
      });
      const run = runOfRecord(record);
      return {
        bytes,
        mediaType: 'application/json',
        sha256: artifact.body.sha256,
        binding: { reference, media_type: 'application/json', label: `${record.kind} ${ref.record.slice(0, 12)}` },
        external: null,
        meta: recordMeta(ref.record, record, ref.pointer, artifact.body.sha256),
        record: { digest: ref.record, run },
      };
    }
    schemaError(path, '输入只能是上传得到的 src: 引用、Hub 记录引用 rec: 或外部对象');
    return null;
  };

  const readExternal = async (slot: WorkflowInput, path: string, id: string): Promise<Read | null> => {
    if(isPersonalSpace(workflow.pack?.space)&&!personalExternalAllowed(id)){errors.push(personalCapabilityError(path));return null;}
    // The run will be refused anyway once an input is known to be wrong: do not build a large knowledge view for another one.
    if (errors.length > 0 && id.startsWith('knowledge:')) return null;
    if (!slot.accepts.includes(externalType(id)) && !slot.accepts.includes('*:*')) {
      schemaError(path, `输入槽 ${slot.slot} 不接受 ${externalType(id)} 类型的外部对象（接受：${slot.accepts.join('、')}）`);
      return null;
    }
    if (!(await ctx.deps.external.accepts(id,{principal:user,run:runId,purpose:`运行输入 ${slot.slot}`,adminNote:reason=>notes.push(`${path}: ${reason}`)}))) {
      // Distinguish "no enabled resource reads this type in the Hub" from "enabled resource(s) exist, not assigned to caller" (D05 R[3]).
      const configured = !id.startsWith('knowledge:') && !id.startsWith('doc:') && await ctx.deps.external.accepts(id);
      if (!configured) {
        readFailed(path, `Hub 没有能读 ${externalType(id)} 的已启用资源`, '请管理员配置能读这类外部对象的资源（circle-hub resource list）后，用同样参数重新开始', `no enabled resource reads ${externalType(id)}`);
        return null;
      }
    }
    const readContext={ feeding_offset:feeding?.feeding_offset,principal: user, run: runId, variables, purpose: `运行输入 ${slot.slot}`,adminNote:(reason:string)=>notes.push(`${path}: ${reason}`), ...(composition !== undefined ? {composition} : {}),...(build!==undefined?{build}:{}),...(unversioned!==undefined?{unversioned}:{}) };
    const records = {artifacts,store};
    let requestId = id;
    let merged: Awaited<ReturnType<typeof mergeIndexBindings>> | null = null;
    if(id.startsWith('knowledge:') && slot.index_default !== undefined){
      const scoped = await narrowIndexId(slot,id,inputs,defectId => defectIndexKeys(defectId,readContext,ctx.deps.external,records));
      if(!scoped.ok){schemaError(path,scoped.message,scoped.fix);return null;}
      if(scoped.ids.length === 1)requestId = scoped.ids[0];
      else merged = await mergeIndexBindings(scoped.ids,scoped.label,readContext,ctx.deps.external,records,{unknownEntries:slot.unknown_entries});
    }
    const read = merged ?? (requestId.startsWith('knowledge:') ? await completeKnowledgeView(requestId,readContext,ctx.deps.external,records,{unknownEntries:slot.unknown_entries}) : await ctx.deps.external.read(requestId,{...readContext,bindPending:!slot.required&&workflow.requirements.length===0}));
    if (!read.ok) {
      if(read.retry) {
        const step = read.inputError?.fix;
        const message = step === undefined
          ? `缺少输入 ${id} 的读取结果；下一次重读时间 ${read.retry.at}，按原输入重读`
          : `${read.inputError?.message ?? `缺少输入 ${id} 的读取结果`}；下一次重读时间 ${read.retry.at}，${step}`;
        errors.push(protocolError('SOURCE_RETRYABLE', message, {path, ...(step === undefined ? {} : {fix: step})}));
        notes.push(`${path}: ${read.reason}`);
        return null;
      }
      if (read.inputError !== undefined) {
        // The reader's claim fields (grounds, qualifier, missing fact) stay on the answer (D05 R[8]).
        const { code, message, fix, ...claim } = read.inputError;
        if(code)errors.push(protocolError(code,message,{path,fix,...claim}));
        else errors.push(protocolError('SUBMISSION_SCHEMA_VIOLATION', message, { path, ...(fix ? { fix } : {}), ...claim }));
        notes.push(`${path}: ${read.reason}`);
        return null;
      }
      gone(path, read.reason);
      return null;
    }
    let absence:Read['absence'];
    if(read.absent) {
      const observation=read.absent;
      // The same number can name another kind of object of that system: what else this workflow reads there is the next step.
      const others=workflow.workflow.inputs.filter(input=>input.slot!==slot.slot).flatMap(input=>input.accepts).filter(type=>type.startsWith(observation.system+':'));
      const next=others.length?`核对编号或名称；同一个编号可能是这个系统的另一类对象，这个工作流还能读：${others.join('、')}`:null;
      // D05 R[3]: the absence is a determined observation and can be bound. A run that only reads keeps it for an input it can
      // do without; an input the run needs, or a run with requirements to judge, cannot go on without the object.
      if(slot.required||workflow.requirements.length>0) {
        errors.push(protocolError('SOURCE_ABSENT',`输入 ${observation.object} 不在 ${observation.system} 里（读于 ${observation.observed_at}）`,{path,...(next?{fix:next}:{})}));
        return null;
      }
      absence={code:'SOURCE_ABSENT',message:absenceLabel(observation)+(next?`；${next}`:'')};
    }
    const chosen = read.artifacts.find((a) => a.name === EXTERNAL_ARTIFACT.content) ?? read.artifacts.find((a) => a.name === EXTERNAL_ARTIFACT.original);
    if (chosen === undefined) {
      readFailed(path, `读取 ${id} 没有给出原件或内容件`, '由系统包负责人核对这类外部对象的读取声明和投影后重读', 'the read gave no original or content artifact');
      return null;
    }
    const source = await artifacts.source(user, chosen.artifact.body.sha256, { consumer: 'function',record:chosen.artifact.digest });
    if (source === null) {
      missingAt(true, path, `${id} 的原件`, 'read artifact not readable by the caller', '请资源管理员把这份原件分享给你');
      return null;
    }
    if (source.bytes === null) {
      gone(path, `bytes withheld (${source.readTier})`);
      return null;
    }
    let meta: Record<string, unknown> | null = null;
    const metaArtifact = read.artifacts.find((a) => a.name === EXTERNAL_ARTIFACT.meta);
    if (metaArtifact !== undefined) {
      const metaSource = await artifacts.source(user, metaArtifact.artifact.body.sha256, { consumer: 'function',record:metaArtifact.artifact.digest });
      if (metaSource?.bytes) {
        try {
          const value: unknown = JSON.parse(new TextDecoder().decode(metaSource.bytes));
          if (isObject(value)) meta = value;
        } catch {
          notes.push(`${path}: meta artifact is not JSON`);
        }
      }
    }
    const external = withRevision(read.id, read.revision);
    const title = read.absent ? absenceLabel(read.absent) : meta !== null && typeof meta.title === 'string' && meta.title !== '' ? meta.title : null;
    return {
      bytes: source.bytes,
      mediaType: source.mediaType,
      sha256: source.sha256,
      binding: { reference: `src:${source.sha256}`, artifact:chosen.artifact.digest,...(Sha256.safeParse(read.manifest).success?{read_manifest:read.manifest}:{}),...(metaArtifact?{meta_artifact:metaArtifact.artifact.digest}:{}),external, media_type: source.mediaType,...(read.coverage?{coverage:read.coverage}:{}), ...(title !== null ? { label: title } : {}) },
      external,
      meta,
      sourceRecord:chosen.artifact.digest,metaSource:metaArtifact?.artifact.body.sha256,metaRecord:metaArtifact?.artifact.digest,readManifest:read.manifest,requested:id,
      record: null,
      ...(absence?{absence}:{}),
    };
  };

  for (const slot of workflow.workflow.inputs) {
    const given = inputs[slot.slot];
    const list = given === undefined ? [] : Array.isArray(given) ? given : [given];
    if (list.length === 0) {
      if (slot.required && !late.has(slot.slot)) schemaError(`/inputs/${slot.slot}`, `缺少必需的输入 ${slot.slot}：${slot.description}`, slot.from_runs?`在 inputs.${slot.slot} 给出 ${slot.from_runs.pack} 的运行编号，或给出 predecessor 由其血缘缺省；也可以直接给出已受理结果的 rec:`:slot.default_from_predecessor?.slot!==undefined?`在 predecessor 中给出 ${slot.default_from_predecessor.pack} 的运行编号，或在 inputs.${slot.slot} 给出与前驱冻结输入相同的对象`:slot.default_from_predecessor?`在 predecessor 中给出 ${slot.default_from_predecessor.pack} 的运行编号，或在 inputs.${slot.slot} 显式给出有权读取的完整 rec: 结果引用`:`在 inputs.${slot.slot} 里给出 upload_file 的引用或外部对象`);
      continue;
    }
    if (!slot.many && list.length > 1) {
      schemaError(`/inputs/${slot.slot}`, `输入槽 ${slot.slot} 只接受一个源文件，给了 ${list.length} 个`);
      continue;
    }
    for (const [k, binding] of list.entries()) {
      const path = Array.isArray(given) ? `/inputs/${slot.slot}/${k}` : `/inputs/${slot.slot}`;
      let read: Read | null;
      if ('reference' in binding) read = await readReference(slot, path, binding.reference, binding.artifact);
      else if ('external' in binding) read = await readExternal(slot, path, binding.external);
      else { schemaError(path, '输入只能是上传得到的 src: 引用、Hub 记录引用 rec: 或外部对象'); continue; }
      if (read === null) continue;
      let refusal: ProtocolError | null = null;
      const parsed = await recognizeAsync(ctx.parsers, read.bytes, read.mediaType, read.record !== null ? RECORD_PARSE_LIMITS : {}, (error) => {
        refusal = protocolError('SOURCE_UNPARSEABLE', `${error.parser}：${error.message}`, { path, fix: error.fix });
      });
      if (parsed === null) {
        errors.push(refusal ?? protocolError('SOURCE_UNPARSEABLE', `媒体类型 ${read.mediaType} 没有可用的核心解析器`, { path }));
        continue;
      }
      if(ctx.deps.knowledge?.feeding)await ctx.deps.knowledge?.feeding.observeSourceBounded(user,read.sha256,{...feeding,sourceRecord:read.sourceRecord,metaSource:read.metaSource,metaRecord:read.metaRecord,readManifest:read.readManifest,requested:read.requested});
      out.push({
        slot: slot.slot,
        role: slot.role,
        binding: { ...read.binding, role: slot.role, slot: slot.slot },
        input: {
          slot: slot.slot,
          external: read.external,
          sha256: read.sha256,
          media_type: read.mediaType,
          parser: parserKey(parsed.parser),
          model: parsed.document.model,
          meta: read.meta,
        },
        sha256: read.sha256,
        record: read.record,
        ...(read.absence?{absence:read.absence}:{}),
      });
    }
  }
  if (errors.length > 0) throw new Refusal(errors, notes.length > 0 ? notes.join('; ') : null);
  return out;
}
