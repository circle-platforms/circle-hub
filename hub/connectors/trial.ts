// A read-only trial of a system pack with a configuration that is not saved: the console's 尝试连接 before a business system
// is connected. The typed base URLs and credential values reach one HttpSource and nothing else: no resource, no secret, no
// session entry or object. Each completed trial appends a trial-report@1 action, without those values; a login that failed
// leaves its digest, never its values, in TRIAL_LOGIN_STOPS. The configuration is checked by the rules of a saved resource (resource@1 and the
// pack's roles and credentials). The login exchange, when the pack declares one, is sent at most once and never repeated
// after a failure; those values remain stopped, after a restart too, until an administrator explicitly clears that stop, since an
// account may lock after repeated failures. Then every route a request can be made on without arguments (a literal path, no body,
// a query with no required member and no minimum of members, `minProperties`) is requested once, in the declared order, with the
// credential where its role carries it, until TRIAL_ROUTES routes or TRIAL_DEADLINE_MS; the answer is interpreted as a read
// interprets it (status, envelope, JSON) and dropped. A redirect is never followed: on a route declared with same-origin hops its result is unknown, on any other it
// is the refusal a read meets. A route that needs arguments is reported as not tried: no argument is invented. The report names routes, statuses, codes, sizes and times, never a body,
// a header value, a host or a credential; the admin log events pass the redactor.
import { createHash } from 'node:crypto';
import type { DigestRule, Environment } from '../../contracts/generated/vocabulary.ts';
import { ResourceRecord, type HttpMethod, type RouteDeclaration, type SystemProfile } from '../../contracts/src/resources.ts';
import { VariableName } from '../../contracts/src/variables.ts';
import { canonicalBytes, VariableError, VaultReadinessError, type RecordStore, type Vault } from '../records/api.ts';
import { CONNECTOR_ERRORS, ConnectorError, isConnectorErrorCode, type ConnectorErrorCode } from './errors.ts';
import { HttpSource, type ConnectorLog, type FetchLike } from './http.ts';
import { fillTemplate } from './login.ts';
import type { LoadedProfile } from './profiles.ts';
import type { Redactor } from './redact.ts';
import { declaredCredentials, profileProblem, storedCredential } from './resources.ts';
import { TRIAL_REPORT_SCHEMA, TrialRecord } from './trial-report.ts';

/** Routes one trial requests at most; the rest are reported as not tried. */
export const TRIAL_ROUTES = 20;
/** After this long no further route is requested; the rest are reported as not tried. */
export const TRIAL_DEADLINE_MS = 60_000;
/** The vault entry that keeps the digests of the trial logins that failed (`circle-hub secret list` names it). */
export const TRIAL_LOGIN_STOPS = 'login-stop.trial';
export const TRIAL_LOGIN_STOPPED = '同样的凭据此前登录失败，未再次发送；更正凭据后再试';
/** Digests kept; past it the oldest goes, one at a time. An explicit reset removes only its matching digest. */
const REMEMBERED_FAILURES = 10_000;
const DIGEST = /^[0-9a-f]{64}$/;

/** The logins that failed in earlier trials, by digest: the same values are not sent again without an explicit reset. */
export interface FailedLogins {
  /** Rejects when the record of failures cannot be read. */
  has(key: string): Promise<boolean>;
  /** False when only this process remembers it: the vault could not be written. */
  add(key: string): Promise<boolean>;
  forget(key: string): Promise<SystemTrialForget>;
}

export interface SystemTrialForget { found: boolean; cleared: boolean }

/**
 * The failed trial logins, sealed in the vault entry TRIAL_LOGIN_STOPS so that a restart does not forget them: digests of
 * the pack, the login origin and path and the filled body, never the values. Writers take the store's lock on the entry
 * (as CredentialStop does); what this process could not write it still remembers.
 */
export class TrialLoginStops implements FailedLogins {
  readonly #store: Pick<RecordStore, 'withTransaction' | 'lock'>;
  readonly #vault: Pick<Vault, 'getText' | 'put'>;
  readonly #memory = new Map<string, symbol>();
  constructor(store: Pick<RecordStore, 'withTransaction' | 'lock'>, vault: Pick<Vault, 'getText' | 'put'>) {
    this.#store = store;
    this.#vault = vault;
  }

  async #read(): Promise<string[]> {
    const text = await this.#vault.getText(TRIAL_LOGIN_STOPS);
    if (text === null) return [];
    const kept: unknown = JSON.parse(text);
    const failed = typeof kept === 'object' && kept !== null && (kept as { v?: unknown }).v === 1 ? (kept as { failed?: unknown }).failed : undefined;
    if (Array.isArray(failed) && failed.every((key) => typeof key === 'string' && DIGEST.test(key))) return failed;
    throw new ConnectorError('STORE_FAILED', '尝试连接的登录失败记录不可读');
  }

  async has(key: string): Promise<boolean> {
    return this.#memory.has(key) || (await this.#read()).includes(key);
  }

  async add(key: string): Promise<boolean> {
    this.#memory.set(key, Symbol());
    try {
      await this.#store.withTransaction(async (tx) => {
        await this.#store.lock(TRIAL_LOGIN_STOPS, tx);
        const failed = (await this.#read()).filter((kept) => kept !== key);
        failed.push(key);
        await this.#vault.put(TRIAL_LOGIN_STOPS, canonicalBytes({ v: 1, failed: failed.slice(-REMEMBERED_FAILURES) }));
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Removes only this digest. A concurrent new failure retains its stop, including when its vault write fails. */
  async forget(key: string): Promise<SystemTrialForget> {
    const remembered = this.#memory.get(key);
    let found = false, cleared = false;
    await this.#store.withTransaction(async (tx) => {
      await this.#store.lock(TRIAL_LOGIN_STOPS, tx);
      const failed = await this.#read();
      found = failed.includes(key) || this.#memory.has(key);
      if (!found || this.#memory.get(key) !== remembered) return;
      await this.#vault.put(TRIAL_LOGIN_STOPS, canonicalBytes({ v: 1, failed: failed.filter((kept) => kept !== key) }));
      cleared = true;
    });
    if (cleared && this.#memory.get(key) === remembered) this.#memory.delete(key);
    else if (this.#memory.get(key) !== remembered) cleared = false;
    return { found, cleared };
  }
}

export interface SystemTrialInput {
  /** `id` or `id@x.y.z` of a published system pack. */
  system_pack: string;
  environment: Environment;
  /** Role of the system pack -> base URL, as a resource would give them. */
  origins: Record<string, string>;
  /** Origins (scheme://host[:port]) whose plain HTTP may carry credentials. */
  allow_plaintext?: string[];
  /** Credential name of the pack -> the value as typed; never kept. */
  credentials?: Record<string, string>;
}

export interface SystemTrialRoute {
  route: string;
  role: string;
  method: HttpMethod;
  /** The route's path template as the pack declares it. */
  path: string;
  tried: boolean;
  /** Why it was not tried, when it was not. */
  reason: string | null;
  /** Whether the answer was a good one, when tried. */
  ok: boolean | null;
  status: number | null;
  /** The connector code of a failure. */
  code: string | null;
  message: string | null;
  ms: number | null;
  bytes: number | null;
}

export interface SystemTrialReport {
  system_pack: { id: string; version: string; digest: string };
  environment: Environment;
  auth: {
    /** The pack's authentication: none, a static header, or a login exchange. */
    kind: SystemProfile['auth']['kind'];
    /** Whether a login exchange was sent. */
    sent: boolean;
    /** Whether authentication succeeded, as far as the trial knows: null when nothing judged it. */
    ok: boolean | null;
    /** Why no login was sent, or how authentication is checked. */
    reason: string | null;
    code: string | null;
    message: string | null;
    ms: number | null;
  };
  routes: SystemTrialRoute[];
  started_at: string;
  ended_at: string;
  /** Always false: no resource configuration or credential content is saved. The trial action is recorded separately. */
  saved: false;
}

export interface SystemVerifyInput extends SystemTrialInput {
  /** Vault secret names referenced by credential items (`--credential item=NAME` or console field). */
  credential_names?: Record<string, string>;
}

export interface SystemVerifyResult {
  ok: boolean;
  reason: string | null;
  hint: string | null;
  code: ConnectorErrorCode | null;
  stopped: boolean;
  report: SystemTrialReport | null;
}

export interface SystemTrialOptions {
  store: Pick<RecordStore, 'put'>;
  load: (ref: string) => Promise<LoadedProfile>;
  redactor: Redactor;
  now: () => Date;
  fetch?: FetchLike;
  log?: ConnectorLog;
  /** The logins that failed in earlier trials, by digest (TrialLoginStops). */
  failedLogins: FailedLogins;
}

export interface SystemVerifyOptions extends SystemTrialOptions {
  /** Reads and redacts a stored secret from the vault when raw values are not supplied inline. */
  resolveSecret?: (name: string) => Promise<{ value: string; digest_rule: DigestRule }>;
}

const PLACEHOLDER_RESOURCE = `res_${'0'.repeat(26)}`;
const PLACEHOLDER_USER = `usr_${'0'.repeat(26)}`;
const PLACEHOLDER_SECRET = '${secret:TRIAL}';

function issuesOf(error: { issues: readonly { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.slice(0, 3).map((issue) => `/${issue.path.map(String).join('/')}: ${issue.message}`).join('; ');
}

/**
 * What a failure says in the report: its generic text, the HTTP status, a short envelope code and the cause's text, never
 * the error's own message, which may quote what the source answered.
 */
function failure(error: ConnectorError): string {
  const detail = error.detail;
  const parts: string[] = [];
  if (typeof detail.status === 'number') parts.push(`HTTP ${detail.status}`);
  if (typeof detail.envelope_code === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(detail.envelope_code)) parts.push(`信封码 ${detail.envelope_code}`);
  if (isConnectorErrorCode(detail.cause)) parts.push(CONNECTOR_ERRORS[detail.cause]);
  const base = error.code === 'LOGIN_FAILED' ? '登录未成功' : CONNECTOR_ERRORS[error.code];
  return parts.length > 0 ? `${base}（${parts.join('，')}）` : base;
}

/** Whether a request can be made on `route` without arguments: a literal path, no body, a query with no required member and no minimum of members (`minProperties`). */
function argumentFree(route: RouteDeclaration): string | null {
  if (/\{[^}]+\}/.test(route.path)) return '路径含参数，尝试读取时没有可用的取值';
  if (route.body !== undefined) return '需要请求体，尝试读取时没有可用的取值';
  const query = route.query as { required?: readonly string[]; minProperties?: number } | undefined;
  if (query !== undefined && ((query.required ?? []).length > 0 || (query.minProperties ?? 0) > 0)) return '需要查询参数，尝试读取时没有可用的取值';
  return null;
}

/** Validate and transform typed login material identically for a trial and a targeted reset, without making a request. */
async function prepareTrial(options: Pick<SystemTrialOptions, 'load' | 'now' | 'redactor'>, input: SystemTrialInput, by: string) {
  const started = options.now();
  const loaded = await options.load(String(input?.system_pack));
  const { pack, profile } = loaded;
  const declared = declaredCredentials(profile);
  const parsed = ResourceRecord.safeParse({
    schema: 'resource@1',
    id: PLACEHOLDER_RESOURCE,
    system_pack: `${pack.id}@${pack.version}`,
    system_pack_digest: pack.digest,
    name: '尝试读取',
    environment: input.environment,
    origins: input.origins,
    allow_plaintext: input.allow_plaintext ?? [],
    credentials: Object.fromEntries(declared.map((c) => [c.name, PLACEHOLDER_SECRET])),
    credential_digests: Object.fromEntries(declared.map((c) => [c.name, c.digest])),
    settings: {},
    created_by: /^usr_[0-9a-z]{26}$/.test(by) ? by : PLACEHOLDER_USER,
    created_at: started.toISOString(),
  });
  if (!parsed.success) throw new ConnectorError('RESOURCE_INVALID', `尝试连接的配置不符合资源的规则：${issuesOf(parsed.error)}`);
  const problem = profileProblem(parsed.data, profile);
  if (problem !== null) throw new ConnectorError('RESOURCE_INVALID', problem);
  const typed = input.credentials ?? {};
  for (const name of Object.keys(typed)) {
    if (!declared.some((c) => c.name === name)) throw new ConnectorError('RESOURCE_INVALID', `系统包没有声明凭据 ${name}`);
  }
  // Every value the trial may send is masked in whatever this process logs from now on.
  const values: Record<string, string> = {};
  for (const credential of declared) {
    const value = typed[credential.name];
    if (typeof value !== 'string' || value === '') continue;
    options.redactor.add(value);
    values[credential.name] = storedCredential(value, credential.digest);
    options.redactor.addSent(values[credential.name]);
  }
  return { started, pack, profile, declared, resource: parsed.data, values };
}

/** The existing failed-login identity, shared by sending and forgetting. No input value is returned or stored. */
function trialLoginKey(pack: string, origin: string, path: string, body: unknown): string {
  return createHash('sha256').update(canonicalBytes({ pack, origin, path, body })).digest('hex');
}

/** The caller rechecks the administrator; this only clears a stop and never sends a login or route request. */
export async function forgetTrialLogin(options: Pick<SystemTrialOptions, 'load' | 'now' | 'redactor' | 'failedLogins'>, input: SystemTrialInput, by: string): Promise<SystemTrialForget> {
  const { pack, profile, declared, resource, values } = await prepareTrial(options, input, by);
  if (profile.auth.kind !== 'login_token') return { found: false, cleared: false };
  if (declared.some((credential) => values[credential.name] === undefined)) throw new ConnectorError('RESOURCE_INVALID', '登录凭据未填写完整，未清除失败记录');
  const login = profile.auth.login;
  const key = trialLoginKey(pack.id, resource.origins[login.role], login.path, fillTemplate(login.body, values));
  try {
    return await options.failedLogins.forget(key);
  } catch {
    throw new ConnectorError('STORE_FAILED', '登录失败记录未能清除');
  }
}

/** Runs one trial. The caller has checked that `by` is an administrator. */
export async function trialSystem(options: SystemTrialOptions, input: SystemTrialInput, by: string): Promise<SystemTrialReport> {
  const { started, pack, profile, declared, resource, values } = await prepareTrial(options, input, by);
  const event = (name: string, detail: Record<string, unknown>) => {
    if (options.log === undefined) return;
    try {
      options.log({ at: options.now().toISOString(), event: name, resource: null, ...(options.redactor.value(detail) as Record<string, unknown>) });
    } catch {
      // A failing log sink never fails a trial.
    }
  };
  const { answer } = await executeProbe(options, { started, pack, profile, declared, resource, values, event }, false);
  await saveTrialRecord(options.store, by, pack, input.environment, answer, event);
  return answer;
}

function verifyHint(code: string | null): string {
  switch (code) {
    case 'PLAINTEXT_REFUSED':
      return '请改用 https:// 地址，或在配置中明确为该角色允许明文 HTTP。';
    case 'LOGIN_FAILED':
      return '请检查用户名、密码与登录地址（可用公用或个人账号）；同一组失败凭据不会自动重试。';
    case 'CREDENTIAL_MISSING':
      return '请填写凭据内容，或先用 circle-hub secret set 设置密钥并通过 --credential 关联。';
    case 'CREDENTIAL_REFUSED':
    case 'SOURCE_LOGIN_EXPIRED':
      return '请检查凭据内容、摘要规则或账号权限后重试。';
    case 'SOURCE_UNREACHABLE':
    case 'SOURCE_TIMEOUT':
    case 'ORIGIN_REFUSED':
      return '请检查访问地址（协议、主机、端口）、网络连通性与 TLS 证书后重试。';
    default:
      return '请根据错误信息修正配置或目标系统状态后再试。';
  }
}

async function saveTrialRecord(
  store: Pick<RecordStore, 'put'>,
  by: string,
  pack: LoadedProfile['pack'],
  environment: Environment,
  answer: SystemTrialReport,
  event: (name: string, detail: Record<string, unknown>) => void,
): Promise<void> {
  try {
    const body = TrialRecord.parse({
      action: 'trial', run: null, item: null, inputs: [], component: 'connectors@1', lease: null,
      started_at: answer.started_at, ended_at: answer.ended_at, result: 'completed', error_code: null,
      principal: by, system_pack: { id: pack.id, version: pack.version }, environment,
      auth: { sent: answer.auth.sent, ok: answer.auth.ok, code: answer.auth.code },
      routes: answer.routes.map(({ route, tried, ok, status, code, ms }) => ({ route, tried, ok, status, code, ms })),
    });
    await store.put({ kind: 'action', schema: TRIAL_REPORT_SCHEMA, provenance: 'observed', body,
      index: [{ key: 'action.kind', value: body.action }, { key: 'action.user', value: by }],
    });
  } catch {
    event('resource_trial_record_failed', { code: 'STORE_FAILED' });
  }
}

interface PreparedProbe {
  started: Date;
  pack: LoadedProfile['pack'];
  profile: SystemProfile;
  declared: { name: string; digest: DigestRule }[];
  resource: ReturnType<typeof ResourceRecord.parse>;
  values: Record<string, string>;
  event: (name: string, detail: Record<string, unknown>) => void;
}

async function executeProbe(options: SystemTrialOptions, prepared: PreparedProbe, enforcePlaintextEarly: boolean): Promise<{
  answer: SystemTrialReport;
  http: HttpSource;
  header: { name: string; value: string } | null;
  carriers: Set<string>;
  probedRoles: Set<string>;
  loginStopped: boolean;
}> {
  const { started, pack, profile, declared, resource, values, event } = prepared;
  const auth = profile.auth;
  event('resource_trial', { system_pack: `${pack.id}@${pack.version}`, environment: resource.environment });
  const http = new HttpSource({
    resource: 'trial',
    origins: resource.origins,
    allowPlaintext: resource.allow_plaintext,
    routes: profile.routes,
    envelope: profile.envelope ?? null,
    login: auth.kind === 'login_token' ? auth.login : null,
    fetch: options.fetch,
    log: options.log,
    redactor: options.redactor,
    now: () => options.now().getTime(),
  });

  const report: SystemTrialReport['auth'] = { kind: auth.kind, sent: false, ok: null, reason: null, code: null, message: null, ms: null };
  let header: { name: string; value: string } | null = null;
  let carriers = new Set<string>();
  const probedRoles = new Set<string>();
  let loginStopped = false;

  // Check plaintext rules on all credential-carrying roles before sending any login request.
  if (enforcePlaintextEarly && auth.kind !== 'none') {
    const checkedRoles = auth.kind === 'login_token' ? [...new Set([auth.login.role, ...auth.roles])] : auth.roles;
    for (const role of checkedRoles) {
      const originUrl = new URL(resource.origins[role]);
      if (originUrl.protocol === 'http:' && !resource.allow_plaintext.includes(originUrl.origin)) {
        report.ok = false;
        report.code = 'PLAINTEXT_REFUSED';
        report.message = CONNECTOR_ERRORS.PLAINTEXT_REFUSED;
        report.reason = `角色 ${role} 的地址是明文 HTTP，资源没有为它声明允许明文`;
        const answer: SystemTrialReport = {
          system_pack: { id: pack.id, version: pack.version, digest: pack.digest },
          environment: resource.environment,
          auth: report,
          routes: [],
          started_at: started.toISOString(),
          ended_at: options.now().toISOString(),
          saved: false,
        };
        return { answer, http, header, carriers, probedRoles, loginStopped };
      }
    }
  }

  if (auth.kind === 'none') {
    report.reason = '系统包声明不需要认证';
  } else if (auth.kind === 'static_header') {
    carriers = new Set(auth.roles);
    const value = values[auth.credential];
    if (value === undefined) report.reason = `凭据 ${auth.credential} 未填写，带凭据的接口未尝试读取`;
    else {
      header = { name: auth.header.name, value: auth.header.scheme === 'bearer' ? `Bearer ${value}` : value };
      report.reason = '固定凭据随第一个带凭据的接口一并检验';
    }
  } else {
    carriers = new Set(auth.roles);
    const missing = declared.filter((c) => values[c.name] === undefined).map((c) => c.name);
    if (missing.length > 0) {
      report.reason = `凭据 ${missing.join('、')} 未填写，未登录`;
    } else {
      const body = fillTemplate(auth.login.body, values);
      const key = trialLoginKey(pack.id, resource.origins[auth.login.role], auth.login.path, body);
      // A record of failures that cannot be read may hold these very values: the login is not sent.
      const failedBefore = await options.failedLogins.has(key).catch(() => null);
      if (failedBefore !== false) {
        if (enforcePlaintextEarly) report.code = failedBefore === true ? 'LOGIN_FAILED' : 'STORE_FAILED';
        report.reason = failedBefore === true ? TRIAL_LOGIN_STOPPED : '登录失败记录不可读，未登录';
        loginStopped = failedBefore === true;
      } else {
        const sentAt = options.now().getTime();
        probedRoles.add(auth.login.role);
        try {
          const answer = await http.login(auth.login, body);
          report.sent = true;
          report.ok = true;
          header = { name: auth.header.name, value: auth.header.scheme === 'bearer' ? `Bearer ${answer.token}` : answer.token };
        } catch (error) {
          if (!(error instanceof ConnectorError)) throw error;
          // ORIGIN_REFUSED and PLAINTEXT_REFUSED come before any I/O: nothing was sent.
          const sent = error.code === 'LOGIN_FAILED';
          report.sent = sent;
          report.ok = false;
          report.code = error.code;
          report.message = failure(error);
          // A login the source may have judged is never sent again with the same values; one that provably never reached
          // the source (no connection) may be.
          if (sent && error.detail.delivered !== false) {
            loginStopped = true;
            if (!(await options.failedLogins.add(key))) event('resource_trial_failure_unkept', {});
          }
        }
        report.ms = options.now().getTime() - sentAt;
      }
    }
  }

  const routes: SystemTrialRoute[] = [];
  let tried = 0;
  for (const route of profile.routes) {
    const row: SystemTrialRoute = { route: route.id, role: route.role, method: route.method, path: route.path, tried: false, reason: null, ok: null, status: null, code: null, message: null, ms: null, bytes: null };
    routes.push(row);
    const needs = argumentFree(route);
    if (needs !== null) {
      row.reason = needs;
      continue;
    }
    const carries = carriers.has(route.role);
    if (carries && header === null) {
      row.reason = auth.kind === 'login_token' ? '需要登录，登录未成功或未发送' : '需要凭据，凭据未填写';
      continue;
    }
    if (tried >= TRIAL_ROUTES) {
      row.reason = `每次尝试连接最多尝试读取 ${TRIAL_ROUTES} 个接口`;
      continue;
    }
    if (options.now().getTime() - started.getTime() >= TRIAL_DEADLINE_MS) {
      row.reason = `尝试连接已用时超过 ${TRIAL_DEADLINE_MS / 1000} 秒，其余接口未尝试读取`;
      continue;
    }
    tried += 1;
    row.tried = true;
    probedRoles.add(route.role);
    const sentAt = options.now().getTime();
    try {
      // No `received` hook: the answer is interpreted in memory and dropped, never stored.
      const reply = await http.request({ route: route.id, method: route.method, path: route.path, query: {}, credential: carries ? header : null });
      row.ok = true;
      row.status = reply.status;
      row.bytes = reply.bytes.byteLength;
      row.ms = reply.endedAt - reply.startedAt;
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      row.code = error.code;
      row.status = typeof error.detail.status === 'number' ? error.detail.status : null;
      row.ms = options.now().getTime() - sentAt;
      // A read plans the hop of a route declared with same-origin redirects; the trial does not, so it cannot tell.
      const declaredHop = error.code === 'SOURCE_REDIRECT_REFUSED' && route.redirects !== undefined;
      row.ok = declaredHop ? null : false;
      row.message = declaredHop ? `应答要求同源跳转${row.status === null ? '' : `（HTTP ${row.status}）`}，尝试读取不跟随跳转` : failure(error);
      // A static credential the source refused is checked by this route: the trial says so.
      if (auth.kind === 'static_header' && carries && (error.code === 'CREDENTIAL_REFUSED' || error.code === 'SOURCE_LOGIN_EXPIRED')) report.ok = false;
    }
    if (auth.kind === 'static_header' && carries && row.ok === true && report.ok === null) report.ok = true;
  }
  const ended = options.now();
  event('resource_trial_done', { system_pack: `${pack.id}@${pack.version}`, login: report.ok, tried, routes: routes.length });
  const answer: SystemTrialReport = {
    system_pack: { id: pack.id, version: pack.version, digest: pack.digest },
    environment: resource.environment,
    auth: report,
    routes,
    started_at: started.toISOString(),
    ended_at: ended.toISOString(),
    saved: false,
  };
  return { answer, http, header, carriers, probedRoles, loginStopped };
}

/**
 * Verifies target reachability and single-attempt authentication right before adding or updating a resource.
 * Never retries a failed login and never saves resource configuration or credential contents on failure.
 */
export async function verifySystemConnection(options: SystemVerifyOptions, input: SystemVerifyInput, by: string): Promise<SystemVerifyResult> {
  const fail = (code: ConnectorErrorCode | null, reason: string, hint: string | null = verifyHint(code), stopped = false, report: SystemTrialReport | null = null): SystemVerifyResult => ({
    ok: false, reason, hint, code, stopped, report,
  });
  const started = options.now();
  const safeBy = /^usr_[0-9a-z]{26}$/.test(by) ? by : PLACEHOLDER_USER;
  const event = (name: string, detail: Record<string, unknown>) => {
    if (options.log === undefined) return;
    try {
      options.log({ at: options.now().toISOString(), event: name, resource: null, ...(options.redactor.value(detail) as Record<string, unknown>) });
    } catch {
      // A failing log sink never fails verification.
    }
  };
  let loaded: LoadedProfile;
  try {
    loaded = await options.load(String(input?.system_pack));
  } catch (error) {
    const code = error instanceof ConnectorError ? error.code : 'PACK_UNAVAILABLE';
    return fail(code, `连接失败：${error instanceof ConnectorError ? error.message : '业务系统接入不可用'}。`);
  }
  const { pack, profile } = loaded;
  const declared = declaredCredentials(profile);
  const parsed = ResourceRecord.safeParse({
    schema: 'resource@1',
    id: PLACEHOLDER_RESOURCE,
    system_pack: `${pack.id}@${pack.version}`,
    system_pack_digest: pack.digest,
    name: '连接验证',
    environment: input.environment,
    origins: input.origins,
    allow_plaintext: input.allow_plaintext ?? [],
    credentials: Object.fromEntries(declared.map((c) => [c.name, PLACEHOLDER_SECRET])),
    credential_digests: Object.fromEntries(declared.map((c) => [c.name, c.digest])),
    settings: {},
    created_by: safeBy,
    created_at: started.toISOString(),
  });
  if (!parsed.success) return fail('RESOURCE_INVALID', `连接失败：配置不符合资源规则（${issuesOf(parsed.error)}）。`);
  const problem = profileProblem(parsed.data, profile);
  if (problem !== null) return fail('RESOURCE_INVALID', `连接失败：${problem}。`);
  const typed = input.credentials ?? {};
  const named = input.credential_names ?? {};
  for (const name of [...Object.keys(typed), ...Object.keys(named)]) {
    if (!declared.some((c) => c.name === name)) return fail('RESOURCE_INVALID', `连接失败：系统包没有声明凭据 ${name}。`);
  }
  const values: Record<string, string> = {};
  for (const credential of declared) {
    const inline = typed[credential.name];
    if (typeof inline === 'string' && inline !== '') {
      options.redactor.add(inline);
      values[credential.name] = storedCredential(inline, credential.digest);
      options.redactor.addSent(values[credential.name]);
      continue;
    }
    const secretName = named[credential.name];
    if (typeof secretName !== 'string' || secretName.trim() === '') {
      return fail('CREDENTIAL_MISSING', `连接失败：缺少凭据“${credential.name}”。`, `请先设置密钥并用 --credential ${credential.name}=<密钥名> 关联，或在控制台填写凭据名称与内容后再接入。`);
    }
    const validName = VariableName.safeParse(secretName.trim());
    if (!validName.success) {
      return fail('RESOURCE_INVALID', `连接失败：凭据“${credential.name}”的密钥名称不合法。`);
    }
    if (options.resolveSecret === undefined) {
      return fail('CREDENTIAL_MISSING', `连接失败：凭据“${credential.name}”关联的密钥 ${validName.data} 无法在当前上下文读取。`);
    }
    let material: { value: string; digest_rule: DigestRule };
    try {
      material = await options.resolveSecret(validName.data);
    } catch (error) {
      const safe = error instanceof ConnectorError || error instanceof VaultReadinessError || error instanceof VariableError
        ? error.message
        : '密钥还没有设置或密钥库不可读';
      return fail('CREDENTIAL_MISSING', `连接失败：凭据“${credential.name}”的密钥 ${validName.data} 不可用（${safe}）。`, `请先执行 circle-hub secret set --name ${validName.data} 并确认密钥库可用后再接入。`);
    }
    if (material.digest_rule !== 'plain' && material.digest_rule !== credential.digest) {
      return fail('CREDENTIAL_MISSING', `连接失败：密钥 ${validName.data} 的摘要规则与系统包声明不一致。`, '请改用新的密钥名重新设置并调整摘要规则后接入。');
    }
    options.redactor.add(material.value);
    const wire = material.digest_rule === credential.digest ? material.value : storedCredential(material.value, credential.digest);
    options.redactor.addSent(wire);
    values[credential.name] = wire;
  }

  const probe = await executeProbe(options, { started, pack, profile, declared, resource: parsed.data, values, event }, true);
  const { answer, http, header, carriers, probedRoles, loginStopped } = probe;

  if (answer.auth.code === 'PLAINTEXT_REFUSED') {
    await saveTrialRecord(options.store, safeBy, pack, parsed.data.environment, answer, event);
    return fail('PLAINTEXT_REFUSED', `连接失败：${answer.auth.reason ?? CONNECTOR_ERRORS.PLAINTEXT_REFUSED}。`, verifyHint('PLAINTEXT_REFUSED'), false, answer);
  }
  if (profile.auth.kind === 'login_token' && answer.auth.ok !== true) {
    await saveTrialRecord(options.store, safeBy, pack, parsed.data.environment, answer, event);
    const rawReason = answer.auth.reason === TRIAL_LOGIN_STOPPED ? TRIAL_LOGIN_STOPPED : (answer.auth.message ?? answer.auth.reason ?? '登录失败');
    const reason = rawReason.replace(/^登录未成功/, '登录失败');
    return fail(isConnectorErrorCode(answer.auth.code) ? answer.auth.code : 'LOGIN_FAILED', `连接失败：${reason}。`, verifyHint(answer.auth.code ?? 'LOGIN_FAILED'), loginStopped, answer);
  }
  const failedRoute = answer.routes.find((r) => r.tried && r.ok === false);
  if (failedRoute !== undefined) {
    await saveTrialRecord(options.store, safeBy, pack, parsed.data.environment, answer, event);
    const code = isConnectorErrorCode(failedRoute.code) ? failedRoute.code : null;
    return fail(code, `连接失败：接口 ${failedRoute.route} 验证未通过（${failedRoute.message ?? code ?? '请求失败'}）。`, verifyHint(code), false, answer);
  }
  for (const role of profile.roles) {
    if (probedRoles.has(role.name)) continue;
    try {
      await http.probeRole(role.name, carriers.has(role.name) ? header : null);
      if (profile.auth.kind === 'static_header' && carriers.has(role.name) && answer.auth.ok === null) answer.auth.ok = true;
    } catch (error) {
      if (!(error instanceof ConnectorError)) throw error;
      if (profile.auth.kind === 'static_header' && carriers.has(role.name) && (error.code === 'CREDENTIAL_REFUSED' || error.code === 'SOURCE_LOGIN_EXPIRED')) {
        answer.auth.ok = false;
        answer.auth.code = error.code;
        answer.auth.message = failure(error);
      }
      await saveTrialRecord(options.store, safeBy, pack, parsed.data.environment, answer, event);
      return fail(error.code, `连接失败：角色“${role.name}”${failure(error)}。`, verifyHint(error.code), false, answer);
    }
  }
  await saveTrialRecord(options.store, safeBy, pack, parsed.data.environment, answer, event);
  return { ok: true, reason: null, hint: null, code: null, stopped: false, report: answer };
}
