import type { IncomingMessage, ServerResponse } from 'node:http';
import { uiLabelOf } from '../../../contracts/generated/vocabulary.ts';
import { memoReadPort, readScopeValue, type Principal, type Principals } from '../../records/api.ts';
import type { ServerDeps } from '../api.ts';
import type { CommandBridge } from '../command-bridge.ts';
import { mediaTypeOf, readBody, setCommonHeaders } from '../http.ts';
import type { AuthorizationStore } from '../oauth.ts';
import { errorLine } from './components.ts';
import { CONTENT_SECURITY_POLICY, secureConsoleResponse, html, page, type Html, type PageChrome } from './html.ts';
import type { HealthPageSources } from './health.ts';
import type { LiveEvents } from './live.ts';
import type { Form, JobStore } from './manage.ts';
import type { PageContext } from './context.ts';
import type { RebuildNeeded } from './reset.ts';
import type { HubFacts } from './settings.ts';
import { safeNext, type ConsoleSession, type SessionStore } from './session.ts';
import type { IdentityChallenges } from './member-identity.ts';
import type { BindCodes } from '../bind-codes.ts';
import type { PackStaging } from './staging.ts';

export interface ConsoleOptions {
  deps: ServerDeps;
  sessions: SessionStore;
  ownOrigins: () => ReadonlySet<string>;
  secureRequest: (request: IncomingMessage) => boolean;
  log: (line: string) => void;
  bridge?: CommandBridge;
  jobs: JobStore;
  staging: PackStaging;
  live?: LiveEvents;
  hub?: HubFacts;
  rebuildNeeded?: RebuildNeeded | null;
  observation?: HealthPageSources;
  authorizations?: AuthorizationStore;
  identityChallenges?: IdentityChallenges;
  bindCodes?: BindCodes;
}

export const LOGIN_FORM_LIMIT = 8 * 1024;
export const ACTION_FORM_LIMIT = 64 * 1024;
export const SETUP_COOKIE = 'circle_hub_setup';
export const SECURE_SETUP_COOKIE = '__Secure-circle_hub_setup';
export const ENDED_COOKIE = 'circle_hub_ended';
export const SECURE_ENDED_COOKIE = '__Secure-circle_hub_ended';
export const HOME = '/console/overview';

export function sendHtml(response: ServerResponse, status: number, body: Html, headers: Record<string, string | string[]> = {}): void {
  setCommonHeaders(response);
  const custom = headers['content-security-policy'];
  const secured = secureConsoleResponse(body, typeof custom === 'string' ? custom : CONTENT_SECURITY_POLICY), text = secured.text;
  response.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cross-origin-opener-policy': 'same-origin',
    'content-length': String(Buffer.byteLength(text)),
    ...headers,
    'content-security-policy': secured.policy,
  });
  response.end(text);
}

export function redirect(response: ServerResponse, location: string, cookies: string[] = []): void {
  setCommonHeaders(response);
  response.writeHead(303, { location, 'content-length': '0', ...(cookies.length > 0 ? { 'set-cookie': cookies } : {}) });
  response.end();
}

export const anonymous = (title: string): PageChrome => ({ title, user: null, csrf: null });

export async function hasAdmin(deps: ServerDeps): Promise<boolean> {
  try {
    return (await deps.records.principals.list()).some((user) => user.role === 'admin');
  } catch {
    return true;
  }
}

/**
 * The address of the sign-in that leads back to `back`, passed through safeNext: a path of this console, with its query.
 * Anything else, and the overview, is no way back and leaves the address bare.
 */
export function signInAddress(back: string | null | undefined): string {
  const next = safeNext(back);
  return next === HOME ? '/console/login' : `/console/login?next=${encodeURIComponent(next)}`;
}

/** The refusal of a form; `back` is the page the form was for, which signing in again leads back to. */
export function forbidden(response: ServerResponse, message: string, back: string | null = null): void {
  sendHtml(response, 403, page(anonymous('拒绝'), html`${errorLine(message)}<p><a href="${signInAddress(back)}">重新登录</a></p>`));
}

export function sameOrigin(request: IncomingMessage, own: ReadonlySet<string>): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  if (typeof origin !== 'string' || !own.has(origin) || typeof request.headers.host !== 'string') return false;
  try { return new URL(origin).host === request.headers.host.toLowerCase(); } catch { return false; }
}

export async function formOf(request: IncomingMessage, limit = LOGIN_FORM_LIMIT): Promise<URLSearchParams | 'too_large' | 'wrong_type' | 'aborted'> {
  if (mediaTypeOf(request) !== 'application/x-www-form-urlencoded') {
    request.resume();
    return 'wrong_type';
  }
  const body = await readBody(request, limit);
  if (!body.ok) return body.reason === 'aborted' ? 'aborted' : 'too_large';
  return new URLSearchParams(body.bytes.toString('utf8'));
}

export function fields(get: (name: string) => string | null | undefined): Form {
  return { get: (name) => (name === 'value' || name === 'password' || name === 'current' || name === 'confirm' || /^value_[0-9]$/.test(name) ? (get(name) ?? '') : (get(name) ?? '').trim()) };
}

export function mcpOrigin(request: IncomingMessage, secure: boolean): string {
  return `${secure ? 'https' : 'http'}://${request.headers.host ?? '127.0.0.1'}`;
}

export const bridgeRun = (options: ConsoleOptions, session: ConsoleSession) => (options.bridge === undefined ? null : (argv: string[]) => options.bridge!.run(argv, { token: session.token }));

export async function principalOfConsoleSession(principals: Principals, token: string): Promise<Principal | null> {
  return principals.authenticateConsoleSession
    ? principals.authenticateConsoleSession(`Bearer ${token}`)
    : principals.authenticate(`Bearer ${token}`);
}

export function pageContext(options: ConsoleOptions, request: IncomingMessage, url: URL, principal: Principal, session: ConsoleSession, secure: boolean, fullName: string | null = null): PageContext {
  const notice = request.method === 'GET' && request.headers['circle-hub-refresh'] !== 'live' ? session.notice : undefined;
  if (notice) session.notice = undefined;
  const labelOf = (user: { name: string; deleted_at?: string | null } | null | undefined, id: string) =>
    user?.deleted_at ? uiLabelOf('account_display_name', 'deleted_member') : user?.name ?? id;
  const cache = () => readScopeValue(options.deps.records.principals, 'console:userNames', () => new Map<string, Promise<string>>(), (m) => m.clear());
  let pending = new Map<string, Array<(name: string) => void>>();
  const resolveBatch = async (ids: readonly string[]): Promise<Map<string, string>> => {
    const principals = memoReadPort(options.deps.records.principals, ['get', 'list']);
    try {
      const found = principals.some
        ? new Map((await principals.some(ids)).map((u) => [u.id, u]))
        : new Map((await Promise.all(ids.map(async (id) => [id, await principals.get(id)] as const))).filter((p): p is [string, NonNullable<typeof p[1]>] => p[1] !== null));
      return new Map(ids.map((id) => [id, labelOf(found.get(id), id)]));
    } catch {
      return new Map(await Promise.all(ids.map(async (id) => [id, await principals.get(id).then((u) => labelOf(u, id), () => id)] as const)));
    }
  };
  const flush = async () => {
    const batch = pending;
    pending = new Map();
    if (!batch.size) return;
    const names = await resolveBatch([...batch.keys()]);
    for (const [id, resolvers] of batch) for (const resolve of resolvers) resolve(names.get(id) ?? id);
  };
  const userName = (userId: string | null | undefined): Promise<string> => {
    if (userId === null || userId === undefined) return Promise.resolve('未记录');
    const c = cache(), hit = c?.get(userId);
    if (hit) return hit;
    const p = new Promise<string>((resolve) => {
      const waiters = pending.get(userId) ?? [];
      waiters.push(resolve);
      pending.set(userId, waiters);
      if (pending.size === 1 && waiters.length === 1) queueMicrotask(() => { void flush(); });
    });
    c?.set(userId, p);
    return p;
  };
  const userNames = async (ids: readonly (string | null | undefined)[]): Promise<void> => {
    const c = cache(), missing = [...new Set(ids.filter((id): id is string => typeof id === 'string' && !c?.has(id)))];
    if (!missing.length) return;
    const loaded = resolveBatch(missing);
    await Promise.all(missing.map((id) => {
      const p = loaded.then((names) => names.get(id) ?? id);
      c?.set(id, p);
      return p;
    }));
  };
  return {
    deps: options.deps,
    principal,
    admin: principal.role === 'admin',
    url,
    csrf: session.csrf,
    secure,
    origin: mcpOrigin(request, secure),
    ...(options.hub === undefined ? {} : { hub: options.hub }),
    ...(options.rebuildNeeded === undefined ? {} : { rebuildNeeded: options.rebuildNeeded }),
    ...(options.bindCodes === undefined ? {} : { bindCodes: options.bindCodes }),
    chrome: (title, extra = {}) => ({ title, notice, user: { name: principal.name, role: uiLabelOf('permission_role', principal.role), admin: principal.role === 'admin', ...(fullName === null ? {} : { fullName }) }, csrf: session.csrf, ...extra }),
    userName,
    userNames,
  };
}
