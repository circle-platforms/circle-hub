import { secretVersionKey } from './secret-version.ts';
import { isAdmin } from '../records/api.ts';
// Wiring of the connectors: the resource registry, one runtime per enabled resource (HttpSource, and the LoginManager or
// StaticCredential of the resource), the read engine, and the two ports of hub/ports.ts this package provides:
// ExternalReaderPort (accepts, read) and ResourceCatalogPort. A resource uses the system pack version and digest its
// configuration binds, nothing else. The credential handling of a resource is kept while what its session depends on (the
// binding: origins, plaintext declarations, pack version and digest, credentials and their rules) stays the same.
// The reader never throws. A failure the caller may see carries the fixed exit for its code; the reason stays on the admin log.
import { secretNameOf } from '../../contracts/src/variables.ts';
import { CredentialStop } from './credential-stop.ts';
import { callPackFunction, osIsolationAvailable, type SandboxLimits } from '../rules/api.ts';
import { createDefaultRegistry, type ParserRegistry } from '../refs/api.ts';
import { type ExternalRead, type ExternalReadContext, type ExternalReaderPort, type PacksPort, type ResourceCatalogPort, type ResourceListing } from '../ports.ts';
import { canonicalBytes, sha256Hex, VaultReadinessError, type Principal, type RecordsKit } from '../records/api.ts';
import { step } from '../telemetry/api.ts';
import type { ReadDeclaration } from '../../contracts/src/resources.ts';
import { ConnectorError, asConnectorError } from './errors.ts';
import { adminCommand, readExit, secretNamesOf, systemCredentialCallerExit } from './read-exit.ts';
import { HttpSource, type ConnectorLog, type FetchLike } from './http.ts';
import { LoginManager, StaticCredential, type LoginStatus } from './login.ts';
import { ProfileCache, type LoadedProfile } from './profiles.ts';
import { ReadEngine, externalRoutingType, externalSizeReason, parseExternal, type PackFunctionRunner, type ReadArgs, type ReadEngineOptions, type ReadOutcome, type ResourceRuntime } from './read.ts';
import { TrialLoginStops, trialSystem, forgetTrialLogin, verifySystemConnection, type SystemTrialInput, type SystemTrialReport, type SystemTrialForget, type SystemVerifyInput, type SystemVerifyResult } from './trial.ts';
import { Redactor } from './redact.ts';
import { ResourceRegistry, sessionEntry, storedCredential, type AddResourceInput, type ResourceDescription, type ResourceState, type UpdateResourceInput } from './resources.ts';
import { compileRoutes } from './routes.ts';
import type { ResourceRecord } from '../../contracts/src/resources.ts';

type ResourceContextInfo = Pick<ResourceRecord, 'id' | 'name' | 'credentials'>;
const failedSystem = new WeakMap<object, { resource: ResourceContextInfo; systemTitle: string }>();

function formatSystemLabel(resource: Pick<ResourceRecord, 'name'> | null, systemTitle?: string): string {
  const name = resource?.name?.trim() ?? '';
  const title = systemTitle?.trim() ?? '';
  if (name !== '' && title !== '' && name !== title) return `${name}（${title}）`;
  if (name !== '') return name;
  if (title !== '') return title;
  return '该业务系统';
}

/** Attaches the code-keyed caller exit. A retained envelope or a code with no caller row stays on the admin reason. */
function exposeRead(
  id: string,
  outcome: Extract<ReadOutcome, { ok: false }>,
  resource: ResourceContextInfo | null,
  systemTitle?: string,
  redact: (text: string) => string = (text) => text,
): ExternalRead {
  const exit = readExit(outcome.code);
  const command = adminCommand(exit.admin, resource?.id ?? '', resource === null ? [] : secretNamesOf(resource.credentials));
  const reason = outcome.reason.includes('下一步：') ? `${outcome.code}：${outcome.reason}` : `${outcome.code}：${outcome.reason}；下一步：${command}`;
  const retry = outcome.disclosable !== false && outcome.retry ? { retry: outcome.retry } : {};
  if (outcome.disclosable === false || exit.caller === null) return { ok: false, id, manifest: outcome.manifest, reason, ...retry };
  const label = redact(formatSystemLabel(resource, systemTitle));
  const callerExit = systemCredentialCallerExit(outcome.code, label) ?? exit.caller;
  const redirect = outcome.redirect ? { redirect: outcome.redirect } : {};
  // A refused key is told as it was made (the key and the pack's description of valid keys); every other code has its fixed words.
  const refusedKey = outcome.code === 'KEY_INVALID' && typeof outcome.message === 'string' && outcome.message !== '';
  const message = outcome.redirect ? `来源明确给出 HTTP ${outcome.redirect.status} 重定向；本次没有跟随该地址` : refusedKey ? outcome.message! : callerExit.message;
  const protocol = outcome.retry ? 'SOURCE_RETRYABLE' : outcome.redirect ? 'SOURCE_REDIRECT_REFUSED' : callerExit.protocol;
  return { ok: false, id, manifest: outcome.manifest, reason, ...retry, ...redirect, inputError: { code: protocol, message, fix: callerExit.fix } };
}

export interface ConnectorsOptions {
  records: Pick<RecordsKit, 'store' | 'objects' | 'artifacts' | 'vault' | 'principals' | 'authorizations' | 'variables' | 'masking'>;
  /** Provided by runs: published packs (the system pack of each resource). */
  packs: PacksPort;
  /** Injectable for tests; default the global fetch. */
  fetch?: FetchLike;
  /** Asks a named administrator for the review a reader was just told is awaited (B02 R[4]); set by the assembly. */
  readRetrySleep?:(ms:number)=>Promise<void>;
  now?: () => Date;
  /** Admin log sink. Every string it receives has been redacted. */
  log?: ConnectorLog;
  sandbox?: {
    /** Default true; synthetic test environments without sandbox-exec may pass false (see hub/rules). */
    requireOsIsolation?: boolean;
    plan?: Partial<SandboxLimits>;
    project?: Partial<SandboxLimits>;
  };
  /** Replaces the sandbox call (tests wrap the real one). */
  callFunction?: PackFunctionRunner;
  parsers?: ParserRegistry;
  login?: {
    /** No login is attempted for this long after one that never reached the source, default 30 minutes. */
    cooldownMs?: number;
    /** A token whose known expiry is closer than this is renewed before use, default 1 minute. */
    expiryMarginMs?: number;
  };
  /** Nested reads (folder trees, for example) are served from memory this long, default 1 hour. */
  nestedCacheMs?: number;
  /** Bytes of stored artifacts the nested-read cache keeps at most, default 64 MiB. */
  nestedCacheBytes?: number;
  /** The resource list is reused this long before the records are read again, default 5 s. */
  resourceCacheMs?: number;
}

export interface ResourceAdmin {
  addResource(by: Principal, input: AddResourceInput): Promise<ResourceRecord>;
  updateResource(by: Principal, id: string, changes: UpdateResourceInput): Promise<ResourceRecord>;
  listResources(by: Principal): Promise<ResourceListing[]>;
  /**
   * Admins only: one resource, enabled or not, with each named reference, wire rule and current storage metadata
   * and whether an entry is present (never a value). Needs neither the system pack nor the vault key. Null for an id that is not
   * a resource.
   */
  describe(by: Principal, id: string): Promise<ResourceDescription | null>;
  disable(by: Principal, id: string, note?: string | null): Promise<void>;
  enable(by: Principal, id: string, note?: string | null): Promise<void>;
  /**
   * Admins only: whether a token is cached, its expiry, a cool-down and whether logins are stopped (never the token), after
   * reading the session entry again (a reset another process made shows at once).
   */
  loginStatus(by: Principal, id: string): Promise<LoginStatus | null>;
  /**
   * Admins only: ends a stop (or cool-down) of the login or the static credential of a resource without changing the
   * credential, so the next read that needs it makes one attempt. Setting a credential does the same. Either removes the
   * session entry, so a running Hub in another process ends the stop it holds at its next read that needs the credential.
   */
  resetLogin(by: Principal, id: string, note?: string | null): Promise<void>;
  /**
   * Admins only: a read-only trial of a system pack with a configuration that is not saved (trial.ts): one login at most,
   * the routes that need no arguments, outcomes recorded without the configuration. Throws for an unusable input.
   */
  trial(by: Principal, input: SystemTrialInput): Promise<SystemTrialReport>;
  /** Clears only the stop of the typed login, without making a request or saving its configuration. */
  forgetTrialLogin(by: Principal, input: SystemTrialInput): Promise<SystemTrialForget>;
  /** Admins only: read-only reachability and single-attempt login verification run before adding or updating a resource. */
  verifyConnection(by: Principal, input: SystemVerifyInput): Promise<SystemVerifyResult>;
}

export interface Connectors {
  redactor: Redactor;
  primeSecrets():Promise<void>;
  reader: ExternalReaderPort;
  catalog: ResourceCatalogPort;
  admin: ResourceAdmin;
  /** One read through one enabled resource by read name (the brief's executeRead). Never throws. */
  executeRead(resource: string, readName: string, args: ReadArgs, reader: ExternalReadContext): Promise<ReadOutcome>;
  /** Forgets cached profiles, resources and nested reads (after a publication or a withdrawal). */
  refresh(): void;
}

const DEFAULT_PLAN_LIMITS: Partial<SandboxLimits> = { timeoutMs: 10_000, outputBytes: 4 * 1024 * 1024, inputBytes: 96 * 1024 * 1024 };
const DEFAULT_PROJECT_LIMITS: Partial<SandboxLimits> = { timeoutMs: 20_000, outputBytes: 48 * 1024 * 1024, inputBytes: 96 * 1024 * 1024 };

export function createConnectors(options: ConnectorsOptions): Connectors {
  const { records } = options;
  const now = options.now ?? (() => new Date());
  const redactor = new Redactor();
  const profiles = new ProfileCache(options.packs, () => now().getTime());
  const runtimes = new Map<string, { key: string; runtime: ResourceRuntime }>();
  /** The credential handling of each resource, kept while its binding stays the same (one per session, never two). */
  const guards = new Map<string, { binding: string; login: LoginManager | null; credential: StaticCredential | null }>();
  const loginOptions = { cooldownMs: 30 * 60_000, expiryMarginMs: 60_000, ...options.login };

  const registry = new ResourceRegistry({
    store: records.store,
    objects: records.objects,
    variables: records.variables,
    authorizations: records.authorizations,
    principals: records.principals,
    vault: records.vault,
    profiles,
    redactor,
    now,
    log: options.log,
    cacheMs: options.resourceCacheMs,
    // The session is forgotten here and its entry removed; another process holding a stop (the running Hub, when this is
    // the CLI) reads the removal as the end of it.
    onCredentialChange: async (resource) => {
      const guard = guards.get(resource);
      if (guard?.login) await guard.login.reset();
      else if (guard?.credential) await guard.credential.reset();
      else await records.vault.remove(sessionEntry(resource));
    },
  });

  /**
   * The profile of the exact pack content a resource binds; other published content under that version is not used. Only the
   * version in use resolves by name. When a newer one has replaced the version the resource names, the resource goes on reading
   * through the content it was configured with, found by its digest, until it is moved or that version is withdrawn (B04 R[1]).
   */
  async function loadBound(state: ResourceState): Promise<LoadedProfile> {
    const { system_pack: ref, system_pack_digest: digest } = state.resource;
    let loaded: LoadedProfile;
    try {
      loaded = await profiles.load(ref);
    } catch (error) {
      if (!(error instanceof ConnectorError) || error.code !== 'PACK_UNAVAILABLE') throw error;
      const replaced = await profiles.loadByDigest(digest);
      if (replaced === null) throw error;
      return replaced;
    }
    if (loaded.pack.digest !== digest) {
      throw new ConnectorError('PACK_UNAVAILABLE', `系统包 ${ref} 现在的内容与资源配置绑定的不同；需要管理员重新配置`, { detail: { pack: ref } });
    }
    return loaded;
  }

  const callFunction: PackFunctionRunner =
    options.callFunction ??
    (async (target, input, kind) => {
      const limits = kind === 'plan' ? { ...DEFAULT_PLAN_LIMITS, ...options.sandbox?.plan } : { ...DEFAULT_PROJECT_LIMITS, ...options.sandbox?.project };
      const result = await callPackFunction(target, input, limits, { requireOsIsolation: options.sandbox?.requireOsIsolation ?? true });
      return result.output;
    });

  async function runtimeOf(state: ResourceState, loaded: Awaited<ReturnType<ProfileCache['load']>>, context?: ExternalReadContext): Promise<ResourceRuntime> {
    let recent;
    try { recent = await records.variables.recentSecrets(); }
    catch (error) {
      if (error instanceof VaultReadinessError) context?.adminNote?.(error.adminMessage);
      throw error;
    }
    for (const material of recent) redactor.add(material.value);
    const resolved = await records.variables.resolveVariables(state.resource.settings,state.resource.id,context?.variables);
    resolved.uses=resolved.uses.map(u=>({...u,at:u.at.replace('#/','#/settings/')}));
    const original = state.resource;
    const requests = Object.entries(original.credentials).map(([item,entry])=>{
      const name=secretNameOf(entry);
      if(!name)throw new ConnectorError('CREDENTIAL_MISSING',`资源 ${original.id} 的凭据还是旧写法：用 circle-hub resource update ${original.id} --credential ${item}=<密钥名> 改成引用，原值会迁移过去`);
      return {name};
    });
    let materials;
    try {materials=await records.variables.readSecrets(requests);}catch(error) {throw new ConnectorError('CREDENTIAL_MISSING',error instanceof Error ? error.message : '密钥未设置；请 secret set');}
    const values=new Map<string,string>();
    for(const [index,item] of Object.keys(original.credentials).entries()) {
      const m=materials[index],rule=original.credential_digests[item];
      if(m.metadata.digest_rule!=='plain'&&m.metadata.digest_rule!==rule)throw new ConnectorError('CREDENTIAL_MISSING',`密钥 ${m.name} 的摘要规则不合：换一个名字并 secret set`);
      const value=m.metadata.digest_rule===rule?m.value:storedCredential(m.value,rule);
      redactor.addSent(value);values.set(original.credentials[item]+'#'+item,value);
    }
    const gate=materials.length?new CredentialStop(records.store,records.vault,materials.map(secretVersionKey),materials.map(m=>m.name),original.id):null;
    const epoch=await gate?.epoch() ?? '';
    const dependencies=resolved.uses.map(u=>u.decision);
    const secretVersions=materials.map(secretVersionKey);
    const vault=new Proxy(records.vault,{get(target,key){if(key==='getText')return async (entry:string)=>values.has(entry)?values.get(entry)!:target.getText(entry);const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
    const credentials=Object.fromEntries(Object.entries(original.credentials).map(([item,entry])=>[item,entry+'#'+item]));
    state={...state,resource:{...original,settings:resolved.value as Record<string,unknown>}};
    const key = `${state.bound}|${state.decision}|${loaded.pack.digest}|${dependencies.join("|")}|${JSON.stringify(secretVersions)}|${epoch}`;
    const known = runtimes.get(state.resource.id);
    if (known !== undefined && known.key === key) return known.runtime;
    const { resource } = state;
    const { profile } = loaded;
    const auth = profile.auth;
    const http = new HttpSource({
      resource: resource.id,
      origins: resource.origins,
      allowPlaintext: resource.allow_plaintext,
      routes: profile.routes,
      envelope: profile.envelope ?? null,
      login: auth.kind === 'login_token' ? auth.login : null,
      limits: resource.limits,
      fetch: options.fetch,
      log: options.log,
      redactor,
      now: () => now().getTime(),
    });
    // What the session depends on: a stored token, stop or cool-down never carries over to another binding.
    const binding = sha256Hex(
      canonicalBytes({
        origins: resource.origins,
        allow_plaintext: resource.allow_plaintext,
        system_pack: resource.system_pack,
        system_pack_digest: resource.system_pack_digest,
        credentials: resource.credentials,
        credential_digests: resource.credential_digests,
        dependencies, secretVersions, epoch,
      }),
    );
    let guard = guards.get(resource.id);
    if (guard === undefined || guard.binding !== binding) {
      guard = {
        binding,
        login:
          auth.kind === 'login_token'
            ? new LoginManager({
                resource: resource.id,
                login: auth.login,
                credentials,
                sessionEntry: sessionEntry(resource.id),
                binding,
                vault,
                http,
                now: () => now().getTime(),
                cooldownMs: loginOptions.cooldownMs,
                expiryMarginMs: loginOptions.expiryMarginMs,
                redactor,
                log: options.log,
              })
            : null,
        credential:
          auth.kind === 'static_header' && resource.credentials[auth.credential] !== undefined
            ? new StaticCredential({
                resource: resource.id,
                credential: auth.credential,
                entry: credentials[auth.credential],
                header: auth.header,
                sessionEntry: sessionEntry(resource.id),
                binding,
                vault,
                now: () => now().getTime(),
                redactor,
                log: options.log,
              })
            : null,
      };
      guards.set(resource.id, guard);
    } else {
      // Same session, new transport (limits may have changed).
      guard.login?.useHttp(http);
    }
    const runtime: ResourceRuntime = {
      resource,
      variables:[...resolved.uses,...materials.map((m,i)=>({at:resource.id+'#/credentials/'+Object.keys(original.credentials)[i].replaceAll('~','~0').replaceAll('/','~1'),kind:'secret' as const,name:m.name,version:m.version,sealed_sha256:m.sealed_sha256}))],
      dependencies,
      gate,
      decision: state.decision,
      pack: loaded.pack,
      profile,
      routes: compileRoutes(profile.routes),
      http,
      login: guard.login,
      credential: guard.credential,
    };
    runtimes.set(resource.id, { key, runtime });
    return runtime;
  }

  async function requireAdmin(by: Principal, message?: string) {
    const viewer = typeof by?.id === 'string' ? await records.principals.get(by.id) : null;
    if (viewer === null || viewer.disabled || !isAdmin(viewer)) throw new ConnectorError('ACCESS_DENIED', message);
    return viewer;
  }

  function noteBindingFailure(resourceId: string, error: unknown, context?: ExternalReadContext): void {
    const failed = asConnectorError(error, 'PACK_UNAVAILABLE');
    const reason = redactor.text(`资源 ${resourceId} 的绑定不可读：${failed.code}：${failed.message}；缺少原包的核验结果，请管理员恢复原包或重新配置`);
    event('resource_binding_failed', { resource: resourceId, code: failed.code, reason });
    context?.adminNote?.(reason);
  }

  /** Enabled resources whose system pack declares the external type, distinguishing authorized vs unassigned resources. */
  async function resolveResources(
    type: string,
    context?: ExternalReadContext,
  ): Promise<{
    allowed: { runtime: ResourceRuntime; read: ReadDeclaration }[];
    unassigned: { resource: ResourceContextInfo; systemTitle: string }[];
  }> {
    registry.invalidate();
    const allowed: { runtime: ResourceRuntime; read: ReadDeclaration }[] = [];
    const unassigned: { resource: ResourceContextInfo; systemTitle: string }[] = [];
    for (const state of await registry.states()) {
      if (!state.enabled) continue;
      let loaded;
      try { loaded = await loadBound(state); }
      catch (error) {
        if (context && !await records.authorizations.canUseResource(context.principal.id, state.resource.id)) continue;
        noteBindingFailure(state.resource.id, error, context);
        continue;
      }
      const read = loaded.profile.reads.find((r) => r.external === type);
      if (read === undefined) continue;
      if (context && !await records.authorizations.canUseResource(context.principal.id, state.resource.id)) {
        unassigned.push({ resource: state.resource, systemTitle: loaded.profile.title });
        continue;
      }
      try {
        allowed.push({ runtime: await runtimeOf(state, loaded, context), read });
      } catch (error) {
        if (typeof error === 'object' && error !== null) {
          failedSystem.set(error, { resource: state.resource, systemTitle: loaded.profile.title });
        }
        throw error;
      }
    }
    return { allowed, unassigned };
  }

  async function resolve(type: string, context?: ExternalReadContext): Promise<{ runtime: ResourceRuntime; read: ReadDeclaration }[]> {
    return (await resolveResources(type, context)).allowed;
  }

  const engine = new ReadEngine({
    store: records.store,
    artifacts: records.artifacts,
    principals: records.principals,
    parsers: options.parsers ?? createDefaultRegistry(),
    callFunction,
    resolve,
    redactor,
    now,
    log: options.log,
    readRetrySleep:options.readRetrySleep,
    nestedCacheMs: options.nestedCacheMs,
    nestedCacheBytes: options.nestedCacheBytes,
    // The dictionary lives with the records; a kit without one (a fake) replaces nothing.
    ...(records.masking === undefined ? {} : { masking: () => records.masking!.compiled() }),
  });

  function event(name: string, detail: Record<string, unknown>): void {
    if (options.log === undefined) return;
    try {
      options.log({ at: now().toISOString(), event: name, resource: typeof detail.resource === 'string' ? detail.resource : null, ...(redactor.value(detail) as Record<string, unknown>) });
    } catch {
      // A failing log sink never fails a read.
    }
  }

  const reader: ExternalReaderPort = {
    async accepts(id: string,context?:ExternalReadContext): Promise<boolean> {
      try {
        const type = typeof id === 'string' ? externalRoutingType(id) : null;
        if (type === null) return false;
        registry.invalidate();
        for(const state of await registry.states()) if(state.enabled) {
          if(context && !await records.authorizations.canUseResource(context.principal.id, state.resource.id))continue;
          try {if((await loadBound(state)).profile.reads.some(r=>r.external===type))return true;}
          catch(error){noteBindingFailure(state.resource.id, error, context);}
        }
        return false;
      } catch (error) {
        event('accepts_failed', { reason: asConnectorError(error, 'RESOURCE_UNAVAILABLE').message });
        return false;
      }
    },
    async acceptedTypes(principal: Principal): Promise<string[]> {
      try {
        registry.invalidate();
        const types = new Set<string>();
        for (const state of await registry.states()) {
          if (!state.enabled) continue;
          if (!(await records.authorizations.canUseResource(principal.id, state.resource.id))) continue;
          try {
            for (const read of (await loadBound(state)).profile.reads) types.add(read.external);
          } catch {
            // Skip resources whose bound system pack cannot be loaded cleanly.
          }
        }
        return [...types].sort();
      } catch {
        return [];
      }
    },
    async describeExternalTypes(principal: Principal): Promise<Record<string, string>> {
      try {
        registry.invalidate();
        const labels: Record<string, string> = {};
        for (const state of await registry.states()) {
          if (!state.enabled) continue;
          if (!(await records.authorizations.canUseResource(principal.id, state.resource.id))) continue;
          try {
            const loaded = await loadBound(state);
            const label = redactor.text(formatSystemLabel(state.resource, loaded.profile.title));
            for (const read of loaded.profile.reads) {
              labels[read.external] ??= label;
              const prefix = read.external.split(':')[0];
              if (prefix) labels[prefix] ??= label;
            }
          } catch {
            // Skip resources whose bound system pack cannot be loaded cleanly.
          }
        }
        return labels;
      } catch {
        return {};
      }
    },
    async read(id: string, context: ExternalReadContext): Promise<ExternalRead> {
      const shown = typeof id === 'string' ? id : String(id);
      try {
        const readerId = context?.principal?.id;
        const account = typeof readerId === 'string' ? await records.principals.get(readerId) : null;
        if (account === null || account.disabled || account.deleted_at) throw new ConnectorError('READER_INVALID', '读取者不是有效的 Hub 账号');
        context={...context,variables:context.variables??await records.variables.snapshot()};
        const sizeReason = typeof id === 'string' ? externalSizeReason(id) : null;
        if (sizeReason !== null) {
          return { ok: false, id: shown, reason: sizeReason,
            ...(account !== null && !account.disabled ? { inputError: {message:sizeReason,fix:'缩短读取键后重读'} } : {}) };
        }
        const subject = typeof id === 'string' ? parseExternal(id) : null;
        if (subject === null) return { ok: false, id: shown, reason: `${redactor.text(shown)} 不是外部对象标识` };
        const externalType = `${subject.system}:${subject.type}`;
        const { allowed: candidates, unassigned } = await resolveResources(externalType, context);
        if (candidates.length === 0 && unassigned.length > 0) {
          const ids = unassigned.map((u) => u.resource.id);
          const names = unassigned.map((u) => redactor.text(formatSystemLabel(u.resource, u.systemTitle))).join('、');
          const reason = `当前用户没有权限读取声明外部类型 ${externalType} 的已启用资源 ${ids.join('、')}；下一步：${ids.map((r) => `circle-hub resource assign ${r} --team <团队名>`).join('；')}`;
          event('read_unresolved', { external: subject.id, reason });
          return {
            ok: false,
            id: subject.id,
            reason,
            inputError: {
              code: 'SOURCE_NOT_PERMITTED',
              message: `当前账户尚未在 Hub 获分配使用业务系统 ${names}（${externalType}），没有读取权限`,
              fix: '请联系管理员在 Hub 把该业务系统资源分配给你或你所在的团队后再重新开始',
            },
          };
        }
        if (candidates.length !== 1) {
          const ids = candidates.map((c) => c.runtime.resource.id);
          const reason =
            ids.length === 0
              ? `没有启用的资源声明外部类型 ${externalType}（或其系统包不可用）`
              : `${ids.length} 个启用的资源都声明了外部类型 ${externalType}：${ids.join('、')}`;
          event('read_unresolved', { external: subject.id, reason });
          const exit = readExit('RESOURCE_UNAVAILABLE');
          const command = ids.length === 0 ? adminCommand('list', '') : ids.map((resource) => adminCommand('show', resource)).join('；');
          return { ok: false, id: subject.id, reason: `${reason}；下一步：${command}`, ...(exit.caller ? { inputError: { code: exit.caller.protocol, message: exit.caller.message, fix: exit.caller.fix } } : {}) };
        }
        const [{ runtime, read }] = candidates;
        const outcome = await step('read-source', () => engine.top(runtime, read, subject, context), { type: 'retriever' });
        if (!outcome.ok) return exposeRead(subject.id, outcome, runtime.resource, runtime.profile.title, (text) => redactor.text(text));
        return { ok: true, id: subject.id, revision: outcome.revision, artifacts: outcome.artifacts, manifest: outcome.manifest,coverage:outcome.coverage,...(outcome.absent?{absent:outcome.absent}:{}),...(outcome.http_meta?{http_meta:outcome.http_meta}:{}) };
      } catch (error) {
        const failure = asConnectorError(error, 'STORE_FAILED');
        const failed = typeof error === 'object' && error !== null ? failedSystem.get(error) : undefined;
        event('read_failed',{...(failed ? { resource: failed.resource.id } : {}), reason:failure.message});
        return exposeRead(shown, { ok: false, external: shown, code: failure.code, reason: redactor.text(failure.message), manifest: null }, failed?.resource ?? null, failed?.systemTitle, (text) => redactor.text(text));
      }
    },
  };

  async function resourceList(by:Principal):Promise<ResourceListing[]> {
    const rows=await registry.list(by);
    const user=await records.principals.get(by.id);
    if(!user||!isAdmin(user) || user.disabled)return rows;
    for(const row of rows) {
      const state=await registry.get(row.id);
      if(!state)continue;
      try {await loadBound(state);}
      catch(error) {
        const failed=asConnectorError(error,'PACK_UNAVAILABLE');
        row.binding_error={code:failed.code,message:redactor.text(failed.message),fix:'缺少绑定原包的核验结果；请管理员恢复原包或重新配置该资源'};
      }
    }
    return rows;
  }

  const catalog: ResourceCatalogPort = {
    async list(user: Principal): Promise<ResourceListing[]> {
      try {
        const viewer = typeof user?.id === 'string' ? await records.principals.get(user.id) : null;
        if (viewer === null || viewer.disabled || !isAdmin(viewer)) return [];
        return await resourceList(viewer);
      } catch {
        return [];
      }
    },
  };

  // Login values that failed in a trial of this process (digests only): never sent again by a trial.
  const failedTrialLogins = new TrialLoginStops(records.store, records.vault);
  const admin: ResourceAdmin = {
    async trial(by, input) {
      const viewer = await requireAdmin(by, '只有管理员能尝试连接业务系统');
      return trialSystem({ store: records.store, load: (ref) => profiles.load(ref), redactor, now, ...(options.fetch ? { fetch: options.fetch } : {}), ...(options.log ? { log: options.log } : {}), failedLogins: failedTrialLogins }, input, viewer.id);
    },
    async forgetTrialLogin(by, input) {
      const viewer = await requireAdmin(by, '只有管理员能清除登录失败记录');
      return forgetTrialLogin({ load: (ref) => profiles.load(ref), redactor, now, failedLogins: failedTrialLogins }, input, viewer.id);
    },
    async verifyConnection(by, input) {
      const viewer = typeof by?.id === 'string' ? await records.principals.get(by.id) : null;
      if (viewer === null || viewer.disabled || !isAdmin(viewer)) throw new ConnectorError('ACCESS_DENIED', '只有管理员能验证并接入业务系统');
      return verifySystemConnection({
        store: records.store,
        load: (ref) => profiles.load(ref),
        redactor,
        now,
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.log ? { log: options.log } : {}),
        failedLogins: failedTrialLogins,
        resolveSecret: async (name) => {
          const [material] = await records.variables.readSecrets([{ name }]);
          redactor.add(material.value);
          return { value: material.value, digest_rule: material.metadata.digest_rule };
        },
      }, input, viewer.id);
    },
    addResource: (by, input) => registry.add(by, input),
    // Nested reads cached under the old definition are not served after a change (they are keyed by it as well).
    updateResource: async (by, id, changes) => { const record = await registry.update(by, id, changes); engine.clearCache(); return record; },
    listResources: (by) => resourceList(by),
    describe: (by, id) => registry.describe(by, id),
    disable: async (by, id, note) => { await registry.disable(by, id, note); engine.clearCache(); },
    enable: async (by, id, note) => { await registry.enable(by, id, note); engine.clearCache(); },
    async loginStatus(by, id) {
      await requireAdmin(by, '只有管理员能看登录状态');
      const state = await registry.get(id);
      if (state === null) return null;
      const runtime = await runtimeOf(state, await loadBound(state));
      const status = (await (runtime.login ?? runtime.credential)?.status()) ?? null;
      const shared = await runtime.gate?.status();
      return status && shared?.stopped ? { ...status, stopped: true, cooldownUntil: null, failure: status.failure ?? shared.code ?? 'LOGIN_FAILED' } : status;
    },
    resetLogin: async (by, id, note) => {
      await requireAdmin(by);
      registry.invalidate();
      const state = await registry.get(id);
      if (state) {
        const names = Object.values(state.resource.credentials).map(secretNameOf).filter((name): name is string => name !== null);
        const versions = (await Promise.all(names.map((name) => records.vault.secretIdentity(name)))).filter((id) => id !== null).map(secretVersionKey);
        if (versions.length) await new CredentialStop(records.store, records.vault, versions, names, id).reset();
      }
      await registry.resetLogin(by, id, note);
    },
  };

  return {
    redactor,
    async primeSecrets(){for(const material of await records.variables.recentSecrets())redactor.add(material.value);},
    reader,
    catalog,
    admin,
    async executeRead(resource: string, readName: string, args: ReadArgs, context: ExternalReadContext): Promise<ReadOutcome> {
      const external = `${String(resource)}/${String(readName)}`;
      try {
        context={...context,variables:context.variables??await records.variables.snapshot()};
        registry.invalidate();
        const state = await registry.get(resource);
        if (state === null || !state.enabled) return { ok: false, external, code: 'RESOURCE_UNAVAILABLE', reason: `资源 ${redactor.text(String(resource))} 不存在或已停用`, manifest: null };
        if (!await records.authorizations.canUseResource(context.principal.id, resource)) return { ok: false, external, code: 'ACCESS_DENIED', reason: '没有读取该资源的权限', manifest: null };
        const loaded = await loadBound(state);
        const read = loaded.profile.reads.find((r) => r.name === readName);
        if (read === undefined) return { ok: false, external, code: 'READ_UNDECLARED', reason: `系统包没有读取 ${redactor.text(String(readName))}`, manifest: null };
        return await engine.execute(await runtimeOf(state, loaded, context), read, args, context);
      } catch (error) {
        const failure = asConnectorError(error, 'STORE_FAILED');
        return { ok: false, external, code: failure.code, reason: redactor.text(failure.message), manifest: null };
      }
    },
    refresh(): void {
      profiles.clear();
      registry.invalidate();
      engine.clearCache();
    },
  };
}

/** ExternalReaderPort of hub/ports.ts. */
export function createExternalReader(connectors: Connectors): ExternalReaderPort {
  return connectors.reader;
}

/** ResourceCatalogPort of hub/ports.ts: admins get the listing with origins and plaintext declarations, anyone else nothing. */
export function createResourceCatalog(connectors: Connectors): ResourceCatalogPort {
  return connectors.catalog;
}

/** True where pack functions can run with operating-system isolation (sandbox-exec); tests pass the opposite as requireOsIsolation. */
export { osIsolationAvailable };
