import { programOf } from './environment-binding.ts';
import { currentExecutorDefinition, isAdmin, RecordsError } from '../records/api.ts';
import type { WorkflowInput } from '../../contracts/src/pack.ts';
import { packWarrant } from './warrant-version.ts';
import { docPointerName, documentRevisions, parseDocId } from '../refs/api.ts';
import type { RunRecord } from '../../contracts/src/run.ts';
import type { BookingDocuments } from '../../contracts/src/tools.ts';
import type { ProtocolError } from '../../contracts/src/common.ts';
import type { LeaseService } from '../leases/api.ts';
import { VariableError, WHOLE_HUB, canonicalBytes, canonicalize, newId, scanForCredentials, sha256Hex, type Principal, type RecordsKit, type VariableSnapshot, type AuthorizationRecord, type ActionBody, type RecordStore, type Transaction, type SecretWrite } from '../records/api.ts';
import { VariableInputError, secretNameOf, referencesIn, resolve as maskReferences } from '../../contracts/src/variables.ts';
import { Journal, isDone, isFrozen } from './journal.ts';
import { ExecutorDefinition } from './definition.ts';
import { ExecutorStableName } from '../../contracts/api.ts';
import { ExecutorNames } from './executor-names.ts';
import { UPDATE_MANIFEST } from './refusal-text.ts';
import { ExecutorSource, resolveExecutor, checkedReferences } from './source.ts';
export { ExecutorSource } from './source.ts';
export interface ExecutorBinding {
    id: string;
    target: string;
    enabled: boolean;
    resources: string[];
    /** The named documents it declares for the workflow's executor slots (input_documents), by name. */
    documents: string[];
    /** The digest of its inventory document; null when it names none. */
    manifest: string | null;
    /** The verification program it was made from for one environment (environment-binding.ts); null for an executor an administrator wrote. */
    program: string | null;
}
export type BookingDocumentLookup = BookingDocuments[] | ProtocolError;

export type RegisteredExecutor = {
    id: string;
    digest: string;
    source: ExecutorSource;
    definition: ExecutorDefinition;
    resolved_digest: string;
    variables: import('../../contracts/src/variables.ts').OrdinaryVariableUse[];
};
export class ExecutorAccessError extends Error {
    readonly next_action: string;
    constructor(message: string, next: string) { super(message); this.next_action = next; }
}
export class ExecutorCredentialError extends ExecutorAccessError {
    constructor(id: string, name?: string, fact?:string) { super(fact??(name ? `密钥 ${name} 没有可用的当前设置；未发请求` : `执行器 ${id} 还没有 credential 引用；未发请求`), name ? `circle-hub secret set --name ${name}，然后重做原操作` : `在定义里加 credential 引用后 circle-hub executor update ${id} <定义文件>；原来的钥匙会迁移过去`); }
}
/** An executor describes how to reach the bed, not which build it should run (decision 120): the build the devices run is what
 * they report, and only a run's locked build is compared against it. Refused when written; a definition registered before the
 * rule still reads, and the dispatcher never takes these values from it. */
function refuseBuildBaseline(input: unknown): void {
    const context = input !== null && typeof input === 'object' ? (input as Record<string, unknown>).precheck_context : undefined;
    for (const key of ['build', 'build_base']) if (context !== null && typeof context === 'object' && Object.hasOwn(context, key))
        throw new Error(`执行器定义不带构建：删掉 precheck_context.${key}。设备装的构建以设备自述为准，只有运行锁定的构建才拿来比对（决定 120）`);
}
interface UpdateGuard {
    digest: string;
    source: ExecutorSource;
    target: string;
    rebind: boolean;
}
/** One order for configuration, reservation and intent locks; no network I/O while holding them. */
export async function lockExecutorConfiguration(store: RecordStore, tx: Transaction, id: string, resources: readonly string[], targets: readonly string[], origins: readonly string[]) {
    const keys = ['dispatch-config:executor:' + id, ...resources.map(v => 'dispatch-config:resource:' + sha256Hex(v)), ...targets.map(v => 'dispatch-config:target:' + sha256Hex(v)), ...origins.map(v => 'dispatch-config:origin:' + sha256Hex(v))];
    for (const key of [...new Set(keys)].sort())
        await store.lock(key, tx);
}
async function assertUnused(store: RecordStore, tx: Transaction, id: string, guard: UpdateGuard) {
    const rows = new Map<string, import('./journal.ts').Event>();
    const queries = [{ key: 'dispatch.executor', values: [id] }, { key: 'dispatch.resource', values: guard.source.resources.map(v => sha256Hex(v)) }, { key: 'dispatch.scope.target', values: [sha256Hex(guard.target)] }, { key: 'dispatch.scope.origin', values: [sha256Hex(new URL(guard.source.endpoint).origin)] }];
    for (const query of queries)
        for (const row of await store.findMany<ActionBody>({ ...query, kind: 'action' }, tx))
            rows.set(row.digest, row);
    const jobs = new Map<string, import('./journal.ts').Event[]>();
    for (const row of rows.values()) {
        const id = String(row.body.detail.job);
        const list = jobs.get(id) ?? [];
        list.push(row);
        jobs.set(id, list);
    }
    const blocked = [];
    for (const [job, history] of jobs) {
        const reservation = history.find(e => e.body.detail.phase === 'reservation');
        if (reservation && reservation.body.detail.read_only !== true && (!isDone(history) || isFrozen(history)))
            blocked.push(job);
    }
    if (blocked.length)
        throw new Error(`执行器身份或资源仍被作业 ${blocked.join('、')} 占用；先 circle-hub job dispose ${blocked[0]} … 完成具名处置`);
}
type WorkflowInputsReader = (ref: string) => Promise<readonly Pick<WorkflowInput, 'slot' | 'executor_document'>[] | null>;

/**
 * A booking freezes the inventory document it was made from, as one revision, in the run that took it; an executor declares the
 * digest of its inventory. When no source of the booking carries the declared digest the two may still be revisions of one named
 * document, and which of them is behind decides who can put it right: `booking` when the declared digest is the document's current
 * revision (the booking is released and taken again), `executor` when the booking holds the current revision and the declared digest
 * is an older revision of the same document (the administrator registers the executor on the current one). Anything else is not this
 * state and is left as it was. The error the two comparisons catch is the recorded one (2026-12-20): a booking taken on one revision of the
 * inventory document, then the document and its executor moved to the next; the compile read the booking's own old inventory and was
 * refused at dispatch (proof.executor_identity), after all its work.
 */
interface BookingBehind { side: 'booking' | 'executor'; document: string; booked: string; declared: string }
async function bookingBehind(records: Pick<RecordsKit, 'pointers'>, sources: RunRecord['sources'], declared: string): Promise<BookingBehind | null> {
    const frozen = sources.flatMap(bound => {
        const doc = bound.external ? parseDocId(bound.external) : null;
        return doc?.sha256 && bound.reference === 'src:' + doc.sha256 ? [{ name: doc.name, sha256: doc.sha256 }] : [];
    });
    for (const { name, sha256 } of frozen) {
        const head = await records.pointers.get(docPointerName(name));
        if (head === null) continue;
        if (head.target === declared) return { side: 'booking', document: name, booked: sha256, declared };
        if (head.target === sha256 && (await documentRevisions(records.pointers, name)).has(declared)) return { side: 'executor', document: name, booked: sha256, declared };
    }
    return null;
}
/** What a client that asks for the documents of a booking is told when the booking and the executor are on two revisions of one document: the read failure of the booking, naming the document and both revisions. */
function bookingBehindRefusal(behind: BookingBehind): ProtocolError {
    const booked = behind.booked.slice(0, 12), declared = behind.declared.slice(0, 12);
    return behind.side === 'booking'
        ? { code: 'SOURCE_READ_FAILED', path: '/booking/run', message: `这次预订用的是测试环境清单“${behind.document}”的旧修订 ${booked}，执行器登记的是现行修订 ${declared}`, fix: '请释放这次预订，重新预订这套测试环境，再用新预订重新开始' }
        : { code: 'SOURCE_READ_FAILED', path: '/booking/run', message: `这次预订用的是测试环境清单“${behind.document}”的现行修订 ${booked}，执行器登记的还是旧修订 ${declared}`, fix: UPDATE_MANIFEST };
}

export class ExecutorRegistry {
    readonly records: RecordsKit;
    private readonly workflowInputs?: WorkflowInputsReader;
    private readonly checked = new Map<string, ExecutorSource>();
    constructor(records: RecordsKit, workflowInputs?: WorkflowInputsReader) {
      this.records = records;
      this.workflowInputs = workflowInputs;
    }
    private async checkDocumentSlots(source: ExecutorSource): Promise<void> {
      const named = Object.keys(source.input_documents ?? {});
      if (!named.length) return;
      const warrant = packWarrant(source.proof.warrant_id);
      const ref = warrant?.pack === source.proof.package ? warrant.pack + '@' + warrant.version : source.proof.package;
      const inputs = await this.workflowInputs?.(ref);
      if (!inputs) throw new RecordsError(`未找到：没有已发布的工作流 ${ref}。请先发布这个版本，再登记执行器。`, {code:'SOURCE_ABSENT'});
      const allowed = inputs.filter(input => input.executor_document === true).map(input => input.slot);
      const invalid = named.filter(slot => !allowed.includes(slot));
      if (invalid.length) throw new RecordsError(`参数无效：input_documents 中的 ${invalid.join('、')} 未被工作流 ${ref} 声明为执行器文档槽。可声明的槽位：${allowed.join('、') || '无'}。`, {code:'SUBMISSION_SCHEMA_VIOLATION'});
    }
    async admin(by: Principal) { const user = await this.records.principals.get(by.id); if (!user || user.disabled || !isAdmin(user))
        throw new Error('只有启用中的管理员能操作执行器和作业'); }
    async add(by: Principal, input: unknown, name?: string, note?: string): Promise<RegisteredExecutor> {
      await this.admin(by);
      refuseBuildBaseline(input);
      const explicit = name === undefined ? undefined : ExecutorStableName.parse(name);
      const source = this.validate({ ...input as object, id: newId('exe') });
      await this.checkDocumentSlots(source);
      return this.configure(by,source,undefined,undefined,explicit,note);
    }
    async update(by: Principal, id: string, input: unknown, note?: string): Promise<RegisteredExecutor> {
        return (await this.replace(by, id, () => input, note))!;
    }
    /**
     * Changes one part of a registered executor's stored definition and nothing else: `change` is given a copy of the source
     * in force and returns the new source, or null when there is nothing to change. The new source is read, checked and written
     * as `update` does, and the write holds only while the definition is still the one `change` was given (the guard of
     * `update`), so a change made meanwhile is never taken back. Returns the source it started from and the registration it
     * wrote, null when `change` had nothing to change.
     */
    async amend(by: Principal, id: string, change: (source: ExecutorSource) => ExecutorSource | null, note?: string): Promise<{ before: ExecutorSource; after: RegisteredExecutor | null }> {
        let before: ExecutorSource | undefined;
        const after = await this.replace(by, id, (current) => {
            before = structuredClone(current);
            return change(structuredClone(current));
        }, note);
        return { before: before!, after };
    }
    private async replace(by: Principal, id: string, make: (current: ExecutorSource) => unknown, note?: string): Promise<RegisteredExecutor | null> {
        await this.admin(by);
        const current = await this.readSource(id);
        if (!current)
            throw new Error('执行器对当前账户不可用');
        const input = make(current.source);
        if (input === null)
            return null;
        refuseBuildBaseline(input);
        const source = this.validate({ ...input as object, id });
        await this.checkDocumentSlots(source);
        const rebind = current.source.target !== source.target || current.source.endpoint !== source.endpoint || current.source.ca !== source.ca || canonicalize([...current.source.resources].sort()) !== canonicalize([...source.resources].sort());
        let previousTarget = current.source.target;
        if (rebind) {
            const old = await resolveExecutor(this.records, current.source).catch(() => null);
            previousTarget = old?.definition.target ?? current.source.target;
            const blocked = await new Journal(this.records, () => new Date()).blockers(id, previousTarget, new URL(current.source.endpoint).origin, current.source.resources);
            if (blocked.length)
                throw new Error(`执行器身份或资源仍被作业 ${blocked.join('、')} 占用；先 circle-hub job dispose ${blocked[0]} … 完成具名处置`);
        }
        let migration: SecretWrite | undefined;
        const name = source.credential ? secretNameOf(source.credential) : null;
        if (!current.source.credential && name) {
            const value = await this.records.vault.getText(`executor.${id}.bearer`);
            if (value !== null) {
                const previous = await this.records.vault.readSecret(name);
                if (previous) {
                    const old = previous.value;
                    if (previous.metadata.digest_rule !== 'plain' || old !== value)
                        throw new Error('旧执行器密钥与已有名字的值或规则不同：请换一个名字');
                }
                migration = { name, value, short: true };
            }
        }
        const result = await this.configure(by, source, migration, { digest: current.digest, source: current.source, target: previousTarget, rebind }, undefined, note);
        try {
            if (source.credential) {
                await this.records.vault.remove(`executor.${id}.bearer`);
            }
        }
        catch {
            throw new Error(`执行器新定义${migration?'与迁移密钥决定':''}已提交，旧条目清理未完成；修复密钥库权限后重跑同一 executor update 清理，不重新输入值`);
        }
        return result;
    }
    async disable(by: Principal, id: string) { await this.admin(by); const current = await this.readSource(id); if (!current)
        throw new Error('执行器对当前账户不可用'); return this.configure(by, { ...current.source, enabled: false }, undefined, { digest: current.digest, source: current.source, target: current.source.target, rebind: false }); }
    async readSource(id: string): Promise<{
        id: string;
        digest: string;
        source: ExecutorSource;
    } | null> {
        if (!/^exe_[0-9a-hjkmnp-tv-z]{26}$/.test(id))
            return null;
        const auth = await this.records.authorizations.resourceConfig(`executor.${id}`);
        if (!auth?.body.bound)
            return null;
        const bytes = await this.records.objects.get(auth.body.bound);
        if (!bytes)
            throw new Error('执行器源定义字节缺失');
        const source = this.checkedOnce(auth.body.bound, bytes);
        if (source.id !== id)
            throw new Error('执行器源定义身份不符');
        return { id, digest: auth.body.bound, source };
    }
    async get(id: string, snapshot?: VariableSnapshot): Promise<RegisteredExecutor | null> { const current = await this.readSource(id); if (!current)
        return null; const resolved = await resolveExecutor(this.records, current.source, snapshot); return { ...current, ...resolved, resolved_digest: sha256Hex(canonicalBytes(resolved.definition)) }; }
    async sources(by: Principal) {await this.admin(by);return this.internalSources();}
    /** Minimal non-secret bindings of configured executors: target, lease resources, the documents each names and the program it was made from. */
    async bindings(): Promise<ExecutorBinding[]> {
        // A target, the keys or the inventory digest may be written through ordinary variables: a binding has the values, and the
        // source's own text only for a registration whose variables cannot be read now.
        return Promise.all((await this.internalSources()).map(async (entry) => {
            const resolved = await resolveExecutor(this.records, entry.source).then((found) => found.definition, () => null);
            const manifest = resolved !== null ? resolved.manifest_sha256 : entry.source.manifest_sha256;
            return {
                id: entry.id,
                target: resolved?.target ?? entry.source.target,
                enabled: entry.source.enabled,
                resources: resolved?.resources ?? entry.source.resources,
                documents: Object.values((resolved !== null ? resolved.input_documents : entry.source.input_documents) ?? {}),
                manifest: typeof manifest === 'string' && manifest !== '' ? manifest : null,
                program: programOf(entry.source),
            };
        }));
    }
    /**
     * What the console's pages list of each executor (administrators only): the target, the address and the keys as values. A
     * registration may write them through ordinary variables; its own text is listed only while those cannot be read. The
     * named documents it declares for the workflow's input slots and the verification function it names are literal in every
     * registration (no variable stands there), so they are listed as registered.
     */
    async views(by: Principal): Promise<Array<{ id: string; target: string; endpoint: string; enabled: boolean; resources: string[]; documents: Record<string, string>; warrant: string | null }>> {
        await this.admin(by);
        return Promise.all((await this.internalSources()).map(async (entry) => {
            const resolved = await resolveExecutor(this.records, entry.source).then((found) => found.definition, () => null);
            return {
                id: entry.id, target: resolved?.target ?? entry.source.target, endpoint: resolved?.endpoint ?? entry.source.endpoint, enabled: entry.source.enabled, resources: [...(resolved?.resources ?? entry.source.resources)],
                documents: { ...(entry.source.input_documents ?? {}) }, warrant: entry.source.proof.warrant_id,
            };
        }));
    }
    /** Every enabled executor that declares version probes and an inventory, read without borrowing a caller's privileges: for the Hub's own device observations (decision 112). */
    async probed(): Promise<RegisteredExecutor[]> { const sources = await this.internalSources(); const entries = await Promise.all(sources.map(e => this.get(e.id))); return entries.filter((e): e is RegisteredExecutor => e !== null && e.definition.enabled && e.definition.probes !== undefined && typeof e.definition.manifest_sha256 === 'string'); }
    private async internalSources() { const ids = new Set<string>(); let cursor: string | null = null; do {
        const page = await this.records.authorizations.history({ permission: 'resource_config', limit: 500, cursor });
        for (const r of page.items)
            if (r.body.object.startsWith('executor.'))
                ids.add(r.body.object.slice(9));
        cursor = page.next;
    } while (cursor); const entries = await Promise.all([...ids].sort().map(id => this.readSource(id))); return entries.filter((e): e is NonNullable<typeof e> => e !== null); }
    /** Internal start_run snapshot; no secret value is loaded and no caller privileges are borrowed. */
    async snapshot(variables:VariableSnapshot):Promise<string> {
      const entries:Record<string,string>={};
      for(const source of await this.internalSources()) {
        const resolved=await this.get(source.id,variables);
        if(!resolved)throw new Error('执行器登记在取快照时改变；请管理员检查配置后重开运行');
        const object=await this.records.objects.put(canonicalBytes(resolved.definition),'application/json');
        if(object.sha256!==resolved.resolved_digest)throw new Error('执行器规范摘要不一致；请管理员检查对象库后重开运行');
        entries[resolved.id]=object.sha256;
      }
      return (await this.records.objects.put(canonicalBytes(entries),'application/json')).sha256;
    }
    async bookingDocuments(by: Principal, booking: RunRecord, workflow: string, leases: Pick<LeaseService, 'holderSnapshot'>, now: Date, adminNote: (note: string) => void): Promise<BookingDocumentLookup> {
      const found = await this.bookingExecutors(by, booking, workflow, leases, now, adminNote);
      if (!Array.isArray(found)) return found;
      return [...new Map(found.map(({ documents }) => [canonicalize(documents), documents])).values()];
    }
    /** The caller's live booking selects the executor, among those of one workflow or, for null, of all. Only its document bindings leave this package. */
    async bookingExecutors(by: Principal, booking: RunRecord, workflow: string | null, leases: Pick<LeaseService, 'holderSnapshot'>, now: Date, adminNote: (note: string) => void): Promise<Array<{ documents: BookingDocuments; executor: RegisteredExecutor }> | ProtocolError> {
      const noLease: ProtocolError = {code:'SOURCE_ABSENT', path:'/booking/run', message:'这次预订没有当前账户持有的有效租约', fix:'请重新预订测试环境'};
      if (booking.runner !== by.id) return noLease;
      const grants = new Map((booking.leases ?? []).flatMap(grant =>
        grant.op === undefined || grant.op === 'acquire' ? grant.keys.map(key => [key, grant.lease] as const) : []));
      if (!grants.size) return noLease;
      const holders = await leases.holderSnapshot([...grants.keys()]);
      const keys = new Set(holders.filter(h => !h.released && h.user === by.id && h.run === booking.run
        && h.lease === grants.get(h.key) && (h.expires_at === null || Date.parse(h.expires_at) > now.getTime())).map(h => h.key));
      if (!keys.size) return noLease;
      const candidates: Array<{ documents: BookingDocuments; executor: RegisteredExecutor }> = [];
      // The inventory digests the executors that cover this booking declare, in the order of their registrations.
      const declared = new Set<string>();
      let unresolved = false;
      for (const entry of await this.internalSources()) {
        const source = entry.source;
        if (!source.enabled || workflow !== null && source.proof.package !== workflow || !source.resources.length || !source.resources.every(key => keys.has(key))) continue;
        let resolved: Awaited<ReturnType<typeof resolveExecutor>>;
        try {
          resolved = await resolveExecutor(this.records, source);
        } catch (error) {
          unresolved = true;
          const variables = referencesIn(source).filter(ref => ref.kind === 'var').map(ref => ref.name+'（'+ref.at+'）');
          adminNote(`执行器 ${entry.id} 缺少可用的解析后定义：${error instanceof Error ? error.message : '解析失败'}${variables.length ? '；引用的普通变量 '+[...new Set(variables)].join('、') : ''}`);
          continue;
        }
        const { definition } = resolved;
        if (typeof definition.manifest_sha256 === 'string' && definition.manifest_sha256 !== '') declared.add(definition.manifest_sha256);
        const originals = new Set(booking.sources.flatMap(bound => {
          const doc = bound.external ? parseDocId(bound.external) : null;
          return doc?.sha256 && doc.sha256 === definition.manifest_sha256 && bound.reference === 'src:' + doc.sha256 ? [bound.external!] : [];
        }));
        const inputs: Record<string,string> = {};
        for (const [slot, name] of Object.entries(definition.input_documents ?? {})) {
          const head = await this.records.pointers.get(docPointerName(name));
          inputs[slot] = 'doc:doc:' + name + (head ? '@' + head.target : '');
        }
        const identity = definition.precheck_context.document_identity;
        const documents = { inputs, manifest: originals.size === 1 ? [...originals][0]! : null, ...(identity ? { document_identity: { slot: identity.slot } } : {}) };
        candidates.push({ documents, executor: { ...entry, ...resolved, resolved_digest: sha256Hex(canonicalBytes(definition)) } });
      }
      const matching = candidates.filter(row => row.documents.manifest !== null);
      if (!matching.length && unresolved) return {code:'SOURCE_READ_FAILED',path:'/booking/run',message:'本次预订没有可用的执行器登记',fix:'请管理员检查执行器登记'};
      // No executor declares the inventory the booking froze: when that is another revision of the same document, the client is told now
      // and not by the refusal of the dispatch that comes after the work done on the old inventory.
      if (!matching.length) for (const digest of declared) {
        const behind = await bookingBehind(this.records, booking.sources, digest);
        if (behind !== null) return bookingBehindRefusal(behind);
      }
      return matching.length ? matching : candidates;
    }
    async list(by: Principal): Promise<RegisteredExecutor[]> { const sources = await this.sources(by); const entries = await Promise.all(sources.map(e => this.get(e.id))); return entries.filter((e): e is RegisteredExecutor => e !== null); }
    async material(id: string, definition: ExecutorDefinition) { const current = await this.readSource(id); if (!current?.source.enabled)
        throw new ExecutorAccessError('执行器已禁用或不可用；未发请求', '管理员检查源定义并用 executor update 启用后重做原操作'); const name = definition.credential ? secretNameOf(definition.credential) : null; if (!name)
        throw new ExecutorCredentialError(id); try {
        const [m] = await this.records.variables.readSecrets([{ name }]);
        if (m.metadata.digest_rule !== 'plain')
            throw new ExecutorCredentialError(id,name,`密钥 ${name} 当前登记只存摘要；执行器需要原值，未发请求`);
        return m;
    }
    catch (error) {
        if (error instanceof VariableError)
            throw new ExecutorCredentialError(id,name,error.message);
        throw error;
    } }
    /** The bytes under a digest never change, so each registered source is checked once; a list of the environments reads every one of them several times. The caller gets a copy of his own. */
    private checkedOnce(digest: string, bytes: Uint8Array): ExecutorSource {
        let source = this.checked.get(digest);
        if (source === undefined) {
            source = this.validate(currentExecutorDefinition(JSON.parse(Buffer.from(bytes).toString()), digest));
            if (this.checked.size >= 200) this.checked.delete(this.checked.keys().next().value!);
            this.checked.set(digest, source);
        }
        return structuredClone(source);
    }
    private validate(input: unknown): ExecutorSource { let parsed; try {
        checkedReferences(input);
        parsed = ExecutorSource.safeParse(input);
    }
    catch(error) {
        if(error instanceof VariableInputError)throw new Error(error.message);
        throw new Error('执行器源定义无效；检查结构和引用的位置');
    } if (!parsed.success)
        throw new Error('执行器源定义无效：检查端点、固定 CA、引用位置、调用和必需字段'); let bytes: Uint8Array; try {
        bytes = canonicalBytes(maskReferences(parsed.data, () => null));
    }
    catch {
        throw new Error('执行器源定义不是可规范化的 JSON；检查结构和取值');
    } if (scanForCredentials(bytes).findings.length)
        throw new Error('执行器定义不能含凭据原文；请使用 credential 密钥引用'); return structuredClone(parsed.data); }
    private async configure(by: Principal, source: ExecutorSource, migration?: SecretWrite, guard?: UpdateGuard, name?:string, note?: string): Promise<RegisteredExecutor> {
        const names = referencesIn(source).filter(ref => ref.kind === 'secret').map(ref => ref.name);
        for (const m of await this.records.variables.recentSecrets(names))
            if (containsSecret(source, m.value))
                throw new Error('执行器定义不能含所引用密钥的当前或上一版原文');
        const snapshot = await this.records.variables.snapshot(), resolved = await resolveExecutor(this.records, source, snapshot);
        for (const m of await this.records.variables.recentSecrets(names))
            if (containsSecret(resolved.definition, m.value))
                throw new Error('解析后的执行器定义不能包含所引用密钥的当前或上一版原文');
        const prepared = migration ? await this.records.variables.prepareSecrets(by, [migration], `从执行器 ${source.id} 迁移来`) : undefined;
        const configured=await this.records.store.withTransaction(async (tx) => {
            await lockExecutorConfiguration(this.records.store, tx, source.id!, [...source.resources, ...(guard?.source.resources ?? [])], [resolved.definition.target, ...(guard ? [guard.target] : [])], [new URL(source.endpoint).origin, ...(guard ? [new URL(guard.source.endpoint).origin] : [])]);
            if (guard) {
                const current = await this.records.store.find<AuthorizationRecord['body']>({ key: 'authz.key', value: `resource_config|${WHOLE_HUB}|executor.${source.id}`, kind: 'authorization', newestFirst: true, limit: 1 }, tx);
                if (current.items[0]?.body.revoked || current.items[0]?.body.bound !== guard.digest)
                    throw new Error('执行器定义在更新期间已变；请按当前源定义重做 update');
                if (guard.rebind)
                    await assertUnused(this.records.store, tx, source.id!, guard);
            }
            const refs = referencesIn(source);
            await this.records.variables.lockNames(refs.filter(r=>r.kind==='var').map(r => r.name), tx);
            for (const ref of refs.filter(r => r.kind === 'var')) {
                const rows = await this.records.store.find<AuthorizationRecord['body']>({ key: 'authz.key', value: `resource_config|${WHOLE_HUB}|var:${ref.name}`, kind: 'authorization', newestFirst: true, limit: 1 }, tx);
                if (rows.items[0]?.body.revoked || rows.items[0]?.digest !== snapshot.get(ref.name))
                    throw new Error('引用的变量在配置时已变；请先 var set 后重做 executor update');
            }
            const names=name===undefined?undefined:new ExecutorNames(this.records);
            if(names)await names.checkInTransaction(by,source.id!,name!,tx);
            const stored=await this.records.objects.put(canonicalBytes(source),'application/json',tx);
            const pinned=await this.records.objects.put(canonicalBytes(resolved.definition),'application/json',tx);
            if (prepared)
                await this.records.variables.commitSecrets(by, prepared, tx);
            await this.records.authorizations.configureResourceInTransaction(by, 'executor.' + source.id, stored.sha256, note ?? '执行器定义配置', tx);
            if(names)await names.assignInTransaction(by,source.id!,name!,tx);
            return {stored,pinned};
        });
        return { id: source.id!, digest: configured.stored.sha256, source, ...resolved, resolved_digest: configured.pinned.sha256 };
    }
}
export function containsSecret(value: unknown, secret: string): boolean { if (typeof value === 'string')
    return secret.length >= 8 ? value.includes(secret) : value === secret; if (Array.isArray(value))
    return value.some(v => containsSecret(v, secret)); if (value && typeof value === 'object')
    return Object.entries(value).some(([k, v]) => (secret.length >= 8 ? k.includes(secret) : k === secret) || containsSecret(v, secret)); return false; }
