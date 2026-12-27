// The HTTP surface of the Hub: POST /mcp, the console under /console, the MCP standard authorization (the metadata under
// /.well-known and the endpoints under /oauth, hub/server/oauth.ts) and GET /healthz, on a loopback address unless the
// configuration declares the allowed hosts; the same routes also over the built-in HTTPS when it is configured (a second
// listener with the certificate of <data root>/tls). Every request first passes the Host check of the listener it arrived
// on (127.0.0.1:<port>, localhost:<port> and the declared names, against DNS rebinding) and the Origin check (absent, or
// one of this server's own origins); then the route decides. The request target is parsed once and never throws:
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import type { AddressInfo } from 'node:net';
import { isLoopbackAddress } from '../config/index.ts';
import { validAllowedHosts, validListenAddress, validProxyOrigin } from '../listen.ts';
import { isAdmin } from '../records/api.ts';
import type { AppOptions, HubApp, ListenInfo, ServerDeps } from './api.ts';
import { authorizeRefusal, handleConsole } from './console/index.ts';
import { LiveEvents } from './console/live.ts';
import { JobStore } from './console/manage.ts';
import { SESSION_COOKIE, SECURE_SESSION_COOKIE, SessionStore } from './console/session.ts';
import { PackStaging } from './console/staging.ts';
import { BodyBudget, allowedHosts, cookiesOf, hostAllowed, originAllowed, ownOrigins, sendJson, sendRpcError, sendText, setCommonHeaders } from './http.ts';
import { createRebuildHandler } from './rebuild-http.ts';
import { handleLocalTools, localToolsTarget } from './local-tools.ts';
import { handleProgramKit, programKitLabel, programKitTarget } from './assemble/program-kits.ts';
import {handlePersonalSync,personalSyncTarget,SyncAdmission} from './personal-sync.ts';
import { handleRunExport, runExportTarget } from './run-export.ts';
import { IdentityChallenges } from './console/member-identity.ts';
import { bindCodesOf } from './bind-codes.ts';
import {
  botFilesPath,
  cleanupBotRuntimeTempFiles,
  ensureBotRuntimeDir,
  handleBotFile,
  pruneExpiredBotFiles,
} from './bot-files.ts';
import { botError } from './access-auth.ts';
import { certificateSha256Of, createBotDelegationManager } from './bot-delegation.ts';
import { createBotRenewal } from './bot-renewal.ts';
import { botMemberSecretsPath, botSessionsPath, handleBotMemberSecrets, handleBotSessions } from './bot-sync.ts';
import { callBot, chatPath, handleBot, handleBotChannel, isBotEnabled, isBotEnabledForPrincipal, maskVaultSecrets, refreshChannel, syncHostOnStartup } from './personal-bot.ts';
import { CIRCLE_LOGIN_PATH, handleCircleLogin } from './circle-login.ts';
import { handleMcp } from './mcp.ts';
import { componentIdOf } from './component-path.ts';
import { handleComponent, hostedComponents } from './components.ts';
import { closeResourceBroker } from './mcp-resources.ts';
import { AuthorizationStore, RegistrationWindow, handleOAuth, issuerOf, oauthTarget, resourceMetadataUrl } from './oauth.ts';
import { SYNC_DISCOVERY_PATH, handleSyncDiscovery } from './sync-discovery.ts';
import { describeError } from './notes.ts';
import { packageVersion, readReleaseId } from './release.ts';
import { addUsage, consoleStep, setTraceStatus, startTrace, type TraceOptions } from '../telemetry/api.ts';
import { DeclaredClients } from './declared-clients.ts';
import { traceContextFrom } from './trace.ts';
import { beginRequest } from './request-entry.ts';

const REFUSED_HOST = '拒绝：Host 不在此服务允许的主机名单里';
const REFUSED_ORIGIN = '拒绝：Origin 不在此服务允许的来源名单里';
const BAD_TARGET = '请求目标不对：要么是以 / 开头的路径，要么是本服务器的 http 绝对地址';

/** A parsed request target: the URL on this server, and the authority an absolute-form target named (null for a path). */
export interface RequestTarget {
  url: URL;
  authority: string | null;
}

/**
 * The request target, parsed once and without throwing (RFC 9112 3.2). An origin-form target is always a path on this
 * server, so `//x/mcp` stays the path `//x/mcp` and is never read as an authority; an absolute-form target must be http
 * without user information. Anything else (asterisk form, a URL the parser refuses) is null.
 */
export function parseTarget(target: string | undefined): RequestTarget | null {
  if (typeof target !== 'string' || target.length === 0) return null;
  try {
    if (target.startsWith('/')) return { url: new URL(`http://127.0.0.1${target}`), authority: null };
    if (/^http:\/\//i.test(target)) {
      const url = new URL(target);
      if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') return null;
      return { url, authority: url.host.toLowerCase() };
    }
  } catch {
    return null;
  }
  return null;
}

/** True for a request that arrived over the built-in TLS listener. */
function encrypted(request: IncomingMessage): boolean {
  return (request.socket as TLSSocket).encrypted === true;
}

/** Where a request enters (B08): MCP and sync by their paths; everything else is the Hub's web surface, under the console. */
function requestEntry(pathname: string | undefined): Pick<TraceOptions, 'name' | 'origin'> {
  // A plain exchange until it gets its call-log line (mcp.ts): a GET, a notification or a refused token never does.
  if (pathname === '/mcp' || componentIdOf(pathname) !== null) return { name: 'serve-http', origin: 'mcp' };
  if (pathname !== undefined && personalSyncTarget(pathname)) return { name: 'serve-sync', origin: 'sync' };
  if (pathname === '/console' || pathname?.startsWith('/console/')) return { name: consoleStep(pathname), origin: 'console' };
  return { name: 'serve-http', origin: 'console' };
}

/** What a finished request adds to its root step: the size of the answer and a status other than success. */
function noteAnswer(response: ServerResponse): void {
  const length = Number(response.getHeader('content-length'));
  if (Number.isFinite(length)) addUsage('answer.bytes', length);
  const status = response.statusCode;
  if (status >= 500) setTraceStatus('error', `HTTP ${status}`);
  else if (status >= 400) setTraceStatus('warning', `HTTP ${status}`);
}

/** A target for the operator's log: at most 200 characters, controls replaced. */
function printable(target: string | undefined): string {
  return String(target ?? '').slice(0, 200).replace(/[\u0000-\u001f\u007f]/g, '?');
}

export const DEFAULT_REQUEST_RECEIVE_TIMEOUT_MS = 120_000;
export const DEFAULT_BOT_FILE_UPLOAD_RECEIVE_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_BOT_RETENTION_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export interface BotAppTimeoutOptions {
  requestTimeoutMs?: number;
  botFileUploadTimeoutMs?: number;
  channelSyncIntervalMs?: number;
  /** How long the credential the bot host acts as a member with lives; fifteen minutes by default. */
  botCredentialTtlMs?: number;
  /** How long after the own last call of a member the Hub still renews his credential for a request that runs on; twenty-four hours by default. */
  botRenewalCapMs?: number;
  /** How often the Hub asks the host who has a request queued or running and renews for each; a third of the credential's life by default. */
  botRenewalIntervalMs?: number;
}

export function createApp(deps: ServerDeps, options: AppOptions & BotAppTimeoutOptions = {}): HubApp {
  const host = deps.config.host;
  const declared = deps.config.allowedHosts;
  const refusedHost = declared ? REFUSED_HOST : '拒绝：Host 必须是本机地址 127.0.0.1:<端口> 或 localhost:<端口>';
  const refusedOrigin = declared ? REFUSED_ORIGIN : '拒绝：Origin 不是本机来源';
  /** The same for an MCP client. */
  const refusedToClient = (header: 'Host' | 'Origin'): string => `Refused: the header ${header} ${declared ? 'is not on the list of those that this service allows' : 'does not name this machine (127.0.0.1 or localhost, with the port)'}`;
  const proxyOrigin = deps.config.proxyOrigin;
  const proxyPeer = deps.config.proxyPeer;
  if (!validListenAddress(host) || (declared && !validAllowedHosts(declared)) || (!isLoopbackAddress(host) && !declared) || (proxyOrigin && !validProxyOrigin(proxyOrigin, declared, deps.config.port)) || Boolean(proxyOrigin) !== Boolean(proxyPeer) || (proxyPeer && !validListenAddress(proxyPeer))) throw new Error('监听地址、允许主机或可信代理无效');
  const proxyAuthority = proxyOrigin ? new URL(proxyOrigin).host : null;
  const https = deps.config.https;
  if (https && (!validListenAddress(https.host) || (!isLoopbackAddress(https.host) && !declared) || proxyOrigin)) throw new Error('内置 HTTPS 的监听地址无效，或与 HTTPS 代理同时配置');
  if (https && !options.tls) throw new Error('配置了内置 HTTPS，但没有给证书和私钥');
  hostedComponents(deps);
  const release = readReleaseId(options.codeRoot);
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const closeTimeoutMs = options.closeTimeoutMs ?? 10_000;
  const closeGraceMs = options.closeGraceMs ?? 15_000;
  const clock = deps.now ?? (() => new Date());
  const sessions = new SessionStore(() => clock().getTime());
  const authorizations = new AuthorizationStore(() => clock().getTime());
  const registrations = new RegistrationWindow(() => clock().getTime());
  const staging = new PackStaging(() => clock().getTime());
  const syncAdmission=new SyncAdmission();
  const budget = new BodyBudget(options.maxInflightBodyBytes ?? 4 * deps.config.limits.maxRequestBytes);
  let hosts = allowedHosts(host, deps.config.port, declared);
  let secureHosts = https ? allowedHosts(https.host, https.port, declared, 443) : new Set<string>();
  let origins = new Set([...ownOrigins(hosts), ...ownOrigins(secureHosts, 'https')]);
  if (proxyOrigin) { hosts.add(new URL(proxyOrigin).host); origins.add(proxyOrigin); }
  let server: Server | null = null;
  let secureServer: Server | null = null;
  let stopping = false;
  let closing: Promise<void> | null = null;
  const inflight = new Set<Promise<void>>();

  // Forwarded headers never establish the HTTPS channel; only the built-in TLS listener, or the configured proxy authority
  // and peer, do.
  const secureRequest = (request: IncomingMessage): boolean => encrypted(request) || (proxyAuthority !== null
    && request.headers.host?.toLowerCase() === proxyAuthority
    && request.socket.remoteAddress?.replace(/^::ffff:/, '') === proxyPeer);
  const clients = new DeclaredClients(deps);
  // Defer reading deps.records until verification so listener checks can build an app without records.
  // The bot host uses a delegated credential at this request's own origin (the issuer OAuth uses), when that is one of the Hub's own
  // origins; the certificate the Hub serves goes with it only when the request arrived on the Hub's own HTTPS listener.
  const hostCertificate = options.tls === undefined ? null : certificateSha256Of(options.tls.cert);
  const botDelegation = createBotDelegationManager({ get: (id: string) => deps.records.principals.get(id) }, {
    now: clock,
    ...(options.botCredentialTtlMs === undefined ? {} : { ttlMs: options.botCredentialTtlMs }),
    ...(options.botRenewalCapMs === undefined ? {} : { renewalCapMs: options.botRenewalCapMs }),
    endpoint: (request) => {
      const origin = issuerOf(request, secureRequest(request));
      if (!origins.has(origin)) return null;
      return { url: `${origin}/mcp`, ...(encrypted(request) && hostCertificate !== null ? { certificateSha256: hostCertificate } : {}) };
    },
  });
  // While a request of a member is queued or running on the bot host the Hub renews his credential, with no call of his (hub/server/
  // bot-renewal.ts). Who may still use his bot is decided as for his own calls: his account is active and the bot is enabled for him.
  const botRenewal = createBotRenewal({
    delegation: botDelegation,
    callHost: (frame) => callBot(deps.config.dataDir, frame),
    mayUse: async (memberId) => {
      const account = await deps.records.principals.get(memberId);
      return account !== null && !account.disabled && !account.deleted_at && (await isBotEnabledForPrincipal(deps, memberId));
    },
    log,
  });
  const mcpOptions = { deps, traces: options.observation?.traces, serverVersion: packageVersion(), log, budget, clients, resourceMetadata: (request: IncomingMessage, path?: string) => resourceMetadataUrl(request, secureRequest(request), path), origin: (request: IncomingMessage) => issuerOf(request, secureRequest(request)), ...(options.keepalive ? { keepalive: options.keepalive } : {}), ...(options.health ? { sessions: options.health.sessions } : {}), verifyBotDelegation: botDelegation.verify };
  // Read when a request comes: an app may be created before its records are (the listener checks build one without).
  const oauthOptions = { get principals() { return deps.records.principals; }, botEnabled: () => isBotEnabled(deps.records?.vault), store: authorizations, registrations, secureRequest, components: () => hostedComponents(deps), log };
  const jobs = new JobStore(clock);
  const live = new LiveEvents({ records: deps.records, sessions, log }, options.live);
  jobs.watch((job) => live.publish({ name: 'import.progress', data: { job: job.id } }));
  let channelTimer: ReturnType<typeof setInterval> | undefined;
  let channelSync: Promise<unknown> | undefined;
  let lastChannelFailureKey: string | null = null;
  let retentionTimer: ReturnType<typeof setInterval> | undefined;
  let retentionSweep: Promise<void> | undefined;
  let renewalTimer: ReturnType<typeof setInterval> | undefined;
  let renewalRound: Promise<unknown> | undefined;
  // The bind codes the chat bot gives a sender nobody is bound to and the member types on their personal settings (decision 230):
  // one store for the channel door that issues them and the console that takes them, per assembly.
  const bindCodes = bindCodesOf(deps, clock);
  const consoleOptions = {
    deps, sessions, ownOrigins: () => origins, log, jobs, live,
    staging,
    ...(deps.rebuildNeeded === undefined ? {} : { rebuildNeeded: deps.rebuildNeeded }),
    hub: { release, startedAt: clock(), certificate: options.tls?.cert ?? null },
    ...(options.observation ? { observation: options.observation } : {}),
    ...(options.bridge ? { bridge: options.bridge } : {}),
    authorizations, secureRequest,
    identityChallenges: new IdentityChallenges(),
    bindCodes,
  };

  let resetHandler: Promise<ReturnType<typeof createRebuildHandler>> | undefined;
  const handleReset = async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const reset = options.reset;
    if (!reset) return sendText(response, 503, '重建执行端口未装配，请使用本机受控命令');
    resetHandler ??= (async () => createRebuildHandler({
      dataDir: deps.config.dataDir, rebuildNeeded: null, bridge: await reset.bridge(), render: reset.render,
      originAllowed: request => originAllowed(request, origins), log, now: clock,
      authenticateAdmin: async request => {
        const secure = secureRequest(request);
        const session = sessions.get(cookiesOf(request).get(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE), secure);
        if (!session) return null;
        const principal = await (deps.records.principals.authenticateConsoleSession?.('Bearer ' + session.token) ?? deps.records.principals.authenticate('Bearer ' + session.token));
        if (!principal || !isAdmin(principal)) return null;
        const password = await deps.records.principals.passwordState?.(principal.id);
        if (password?.mustChange) return null;
        return { session, principalId: principal.id };
      },
    }))();
    return (await resetHandler)(request, response, url);
  };

  const isBotPath = (pathname: string | undefined): boolean => pathname !== undefined && pathname.startsWith('/api/bot');

  const route = async (request: IncomingMessage, response: ServerResponse, target: RequestTarget | null): Promise<void> => {
    if (stopping) response.setHeader('connection', 'close');
    // Each listener answers only to its own authorities: an HTTPS name sent over plain HTTP (or the reverse) is refused.
    const listenerHosts = encrypted(request) ? secureHosts : hosts;
    const isMcp = target?.url.pathname === '/mcp';
    const component = componentIdOf(target?.url.pathname);
    // Both are JSON-RPC endpoints: their refusals before the route are JSON-RPC errors.
    const isRpc = isMcp || component !== null;
    const isBot = isBotPath(target?.url.pathname);
    const isCircleLogin = target?.url.pathname === CIRCLE_LOGIN_PATH;
    // An absolute-form target names an authority too: it must be this server, like the Host header.
    const usesProxy = proxyAuthority !== null && (request.headers.host?.toLowerCase() === proxyAuthority || target?.authority === proxyAuthority || request.headers.origin === proxyOrigin);
    const peer = request.socket.remoteAddress?.replace(/^::ffff:/, '');
    const hostOk = hostAllowed(request, listenerHosts) && (target === null || target.authority === null || listenerHosts.has(target.authority)) && (!usesProxy || peer === proxyPeer);
    if (!hostOk || !originAllowed(request, declared ? origins : undefined)) {
      request.resume();
      const message = hostOk ? refusedOrigin : refusedHost;
      if (isRpc) sendRpcError(response, 403, -32000, refusedToClient(hostOk ? 'Origin' : 'Host'), { connection: 'close' });
      else if(target&&personalSyncTarget(target.url.pathname))sendJson(response,403,{code:'SOURCE_UNAVAILABLE'},{connection:'close'});
      else if (isCircleLogin) sendJson(response, 403, { error: 'forbidden', message }, { connection: 'close' });
      else if (isBot) {
        const nextAction = hostOk
          ? '请确认请求来源在允许名单内后重试'
          : '请使用本部署允许的访问地址与端口后重试';
        sendJson(response, 403, botError('BOT_CLIENT_FORBIDDEN', message, nextAction), { connection: 'close' });
      }
      else sendText(response, 403, message, { connection: 'close' });
      return;
    }
    if (target === null) {
      request.resume();
      return sendText(response, 400, BAD_TARGET, { connection: 'close' });
    }
    if (stopping) {
      request.resume();
      // A client asks the header whether the call was executed.
      const headers = { connection: 'close', 'retry-after': '5', 'circle-hub-call': 'not-executed' };
      if (isRpc) return sendRpcError(response, 503, -32000, 'The Hub is restarting. This call was not executed (这次调用没有执行). Next: send the same call again in a few seconds', headers);
      const message = 'Hub 正在重启，这次调用没有执行，稍后原样重试';
      if (isCircleLogin) return sendJson(response, 503, { error: 'temporarily_unavailable', message }, headers);
      if (isBot) return sendJson(response, 503, botError('BOT_UPSTREAM_UNAVAILABLE', message, '请等待 Hub 重启完成后原样重试'), headers);
      return sendText(response, 503, message, headers);
    }
    const url = target.url;
    if (url.pathname === botSessionsPath || url.pathname.startsWith(botSessionsPath + '/')) return handleBotSessions(request, response, deps, budget, url);
    if (url.pathname === botMemberSecretsPath || url.pathname.startsWith(botMemberSecretsPath + '/')) return handleBotMemberSecrets(request, response, deps, budget, url);
    if (url.pathname.startsWith(botFilesPath)) return handleBotFile(request, response, deps, url.pathname.slice(botFilesPath.length), (p) => isBotEnabledForPrincipal(deps, p?.id));
    if (url.pathname.startsWith('/api/bot-channel/v1/files/')) return handleBotChannel(request, response, deps, budget, url.pathname.slice('/api/bot-channel/v1/files/'.length), botDelegation, bindCodes);
    if (url.pathname === '/api/bot-channel/v1') return handleBotChannel(request, response, deps, budget, undefined, botDelegation, bindCodes);
    if (url.pathname === chatPath) return handleBot(request, response, deps, budget, botDelegation);
    if (isBot) {
      request.resume();
      return sendJson(response, 404, botError('BOT_NOT_FOUND', '没有这个机器人接口地址', '请检查请求路径后重试'));
    }
    if (localToolsTarget(request.url)) return handleLocalTools(request, response, deps, log);
    // The files of an installable verification program, fetched by the jump host of one environment with the code the Hub made for it.
    if (programKitTarget(url.pathname)) return handleProgramKit(request, response, url.pathname, deps.programDownloads, log);
    if (runExportTarget(request.url)) return handleRunExport(request, response, deps, log);
    if (url.pathname === '/healthz') {
      request.resume();
      if (request.method !== 'GET' && request.method !== 'HEAD') return sendText(response, 405, '只接受 GET', { allow: 'GET, HEAD' });
      return sendJson(response, 200, { status: 'ok', release });
    }
    if(personalSyncTarget(url.pathname))return handlePersonalSync(request,response,url,{deps,budget,admission:syncAdmission,origins,log,clients,issuer:r=>issuerOf(r,secureRequest(r))});
    if(url.pathname===SYNC_DISCOVERY_PATH)return handleSyncDiscovery(request,response,issuerOf(request,secureRequest(request)),{...(deps.config?.minCircleVersion!==undefined?{minCircleVersion:deps.config.minCircleVersion}:{}),components:[...hostedComponents(deps).values()]});
    if (isMcp) return handleMcp(request, response, mcpOptions, deps.config.limits.maxRequestBytes);
    if (component !== null) return handleComponent(request, response, mcpOptions, deps.config.limits.maxRequestBytes, component);
    if (isCircleLogin) return handleCircleLogin(request, response, { principals: deps.records.principals, sessions, ownOrigins: () => origins, maxRequestBytes: deps.config.limits.maxRequestBytes });
    if (oauthTarget(url.pathname)) return handleOAuth(request, response, url, oauthOptions, authorizeRefusal);
    if (url.pathname === '/console/rebuild' || url.pathname.startsWith('/console/rebuild/') || url.pathname.startsWith('/console/reset/status/') || url.pathname === '/console/admin/do/reset') return handleReset(request, response, url);
    if (url.pathname === '/console' || url.pathname.startsWith('/console/')) return handleConsole(request, response, url, consoleOptions);
    request.resume();
    // The Hub's address opened in a browser: nothing lives at the root, and the console is where a person goes (the owner,
    // 2026-12-07, met the bare 404 here when given the address alone).
    if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
      setCommonHeaders(response);
      response.writeHead(303, { location: '/console' });
      return void response.end();
    }
    sendText(response, 404, '没有这个地址');
  };

  /** The last resort of a request: logs and answers 500 (or drops the connection); never throws. */
  const fail = (request: IncomingMessage, response: ServerResponse, label: string, error: unknown, isBot = false): void => {
    setTraceStatus('error', 'Hub 内部错误');
    try {
      log(`请求处理出错（${printable(request.method)} ${label}）：${describeError(error)}`);
    } catch {
      // The operator's log itself failed; the answer below still goes out.
    }
    try {
      if (!response.headersSent) {
        sendJson(
          response,
          500,
          isBot
            ? botError('BOT_UPSTREAM_UNAVAILABLE', '机器人请求处理发生内部错误', '请稍后重试，若持续出现请联系管理员检查服务日志')
            : { error: 'Hub 内部错误' },
          { connection: 'close' },
        );
      } else {
        response.destroy();
      }
    } catch {
      response.destroy();
    }
  };

  const scheduleTimeout = options.scheduleReceiveTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));

  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    const target = parseTarget(request.url);
    // What a log line may hold of the address: the code of a download grant is a credential and is left out.
    const label = target&&personalSyncTarget(target.url.pathname)?'/api/sync':target&&programKitTarget(target.url.pathname)?programKitLabel(target.url.pathname):target === null ? printable(request.url) : printable(target.url.pathname);
    const finished = beginRequest(options.health?.requests, request, target?.url.pathname ?? null);
    const pathname = target?.url.pathname ?? '';
    const isBot = isBotPath(pathname);
    const isBotFileUpload =
      request.method === 'PUT' &&
      (pathname.startsWith(botFilesPath) || pathname.startsWith('/api/bot-channel/v1/files/'));
    const receiveTimeoutMs = isBotFileUpload
      ? (options.botFileUploadTimeoutMs ?? DEFAULT_BOT_FILE_UPLOAD_RECEIVE_TIMEOUT_MS)
      : (options.requestTimeoutMs ?? DEFAULT_REQUEST_RECEIVE_TIMEOUT_MS);
    let receiveDone = request.complete;
    let receiveTimer: ReturnType<typeof setTimeout> | undefined;
    const cleanupReceiveListeners = () => {
      request.off('end', onReceiveEnd);
      request.socket?.off('close', onSocketClose);
    };
    const markReceiveDone = () => {
      if (receiveDone) return;
      receiveDone = true;
      if (receiveTimer !== undefined) {
        clearTimeout(receiveTimer);
        receiveTimer = undefined;
      }
      cleanupReceiveListeners();
    };
    const onReceiveEnd = () => markReceiveDone();
    const onSocketClose = () => markReceiveDone();
    if (!receiveDone) {
      request.once('end', onReceiveEnd);
      request.socket?.once('close', onSocketClose);
      receiveTimer = scheduleTimeout(() => {
        receiveTimer = undefined;
        if (receiveDone || request.complete) {
          markReceiveDone();
          return;
        }
        receiveDone = true;
        cleanupReceiveListeners();
        const destroyIncoming = () => {
          try {
            request.destroy();
          } catch {}
          try {
            request.socket?.destroy();
          } catch {}
        };
        try {
          if (!response.headersSent && !response.writableEnded && !response.destroyed) {
            response.once('finish', destroyIncoming);
            response.once('close', destroyIncoming);
            sendJson(
              response,
              408,
              isBot ? botError('BOT_REQUEST_TIMEOUT') : { error: '请求处理超时' },
              { connection: 'close' },
            );
            if (response.writableFinished) destroyIncoming();
          } else {
            destroyIncoming();
          }
        } catch {
          destroyIncoming();
          try {
            response.destroy();
          } catch {}
        }
      }, receiveTimeoutMs);
      receiveTimer?.unref?.();
    }
    // `task` never rejects: fail() catches everything, so no request can leave a rejection nobody handles. Its trace ends
    // with it, the last-resort 500 included.
    const remote = traceContextFrom(request.headers.traceparent);
    const answered = new Promise<void>(resolve => {
      const done = () => {
        response.off('finish', done);
        response.off('close', done);
        resolve();
      };
      response.once('finish', done);
      response.once('close', done);
      if (response.writableFinished || response.destroyed) done();
    });
    const task: Promise<void> = startTrace({ ...requestEntry(target?.url.pathname), traceId: remote?.traceId, parentSpanId: remote?.parentSpanId }, () =>
      route(request, response, target).catch((error: unknown) => fail(request, response, label, error, isBot)).finally(() => noteAnswer(response))).then(() => answered);
    inflight.add(task);
    void task.finally(() => { finished(); inflight.delete(task); }).catch(() => {});
  };

  /** Waits until no request is in flight (new ones arriving meanwhile included); false when `ms` ran out first. */
  const drained = async (ms: number): Promise<boolean> => {
    const end = Date.now() + ms;
    while (inflight.size > 0) {
      const left = end - Date.now();
      if (left <= 0) return false;
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, left);
        timer.unref();
      });
      await Promise.race([Promise.allSettled([...inflight]), deadline]);
      clearTimeout(timer);
    }
    return true;
  };

  const listen = async (): Promise<ListenInfo> => {
    if (server !== null) throw new Error('already listening');
    if (closing !== null) throw new Error('the app is closed');
    if (typeof deps.config.dataDir === 'string' && deps.config.dataDir.length > 0) {
      await ensureBotRuntimeDir(deps.config.dataDir);
      await cleanupBotRuntimeTempFiles(deps.config.dataDir, { now: clock().getTime() });
      await pruneExpiredBotFiles(deps.config.dataDir, { now: clock().getTime() });
      if (typeof deps.records?.vault?.getText === 'function') {
        await syncHostOnStartup(deps.config.dataDir, deps.records.vault, log);
      }
    }
    const created = createServer({ requestTimeout: 0, headersTimeout: 30_000, keepAliveTimeout: 5_000 }, handler);
    await new Promise<void>((resolve, reject) => {
      created.once('error', reject);
      created.listen(deps.config.port, host, () => {
        created.off('error', reject);
        resolve();
      });
    });
    server = created;
    const port = (created.address() as AddressInfo).port;
    let secure: ListenInfo['https'];
    if (https && options.tls) {
      const tls = createSecureServer({ cert: options.tls.cert, key: options.tls.key, minVersion: 'TLSv1.2', requestTimeout: 0, headersTimeout: 30_000, keepAliveTimeout: 5_000 }, handler);
      try {
        await new Promise<void>((resolve, reject) => {
          tls.once('error', reject);
          tls.listen(https.port, https.host, () => {
            tls.off('error', reject);
            resolve();
          });
        });
      } catch (error) {
        await new Promise<void>(resolve => created.close(() => resolve()));
        server = null;
        throw error;
      }
      secureServer = tls;
      const securePort = (tls.address() as AddressInfo).port;
      secureHosts = allowedHosts(https.host, securePort, declared, 443);
      const secureLiteral = https.host.includes(':') ? `[${https.host}]` : https.host;
      secure = { host: https.host, port: securePort, url: `https://${secureLiteral}:${securePort}` };
    }
    if (proxyOrigin && !validProxyOrigin(proxyOrigin, declared, port)) {
      await new Promise<void>(resolve => created.close(() => resolve()));
      server = null;
      throw new Error('HTTPS 代理来源不能与实际 HTTP 监听权威相同');
    }
    hosts = allowedHosts(host, port, declared);
    origins = new Set([...ownOrigins(hosts), ...ownOrigins(secureHosts, 'https')]);
    if (proxyOrigin) { hosts.add(new URL(proxyOrigin).host); origins.add(proxyOrigin); }
    if (typeof deps.config.dataDir === 'string' && deps.config.dataDir.length > 0) {
      const sweepRetention = () => {
        retentionSweep ??= (async () => {
          await cleanupBotRuntimeTempFiles(deps.config.dataDir, { now: clock().getTime() });
          await pruneExpiredBotFiles(deps.config.dataDir, { now: clock().getTime() });
        })()
          .catch((error) => {
            log(`机器人私聊附件过期清理失败：${describeError(error)}`);
          })
          .finally(() => {
            retentionSweep = undefined;
          });
      };
      retentionTimer = setInterval(
        sweepRetention,
        options.botRetentionSweepIntervalMs ?? DEFAULT_BOT_RETENTION_SWEEP_INTERVAL_MS,
      );
      retentionTimer.unref();
      const renewBotCredentials = () => {
        renewalRound ??= botRenewal
          .round()
          .catch((error: unknown) => log(`续机器人宿主的凭据出错：${describeError(error)}`))
          .finally(() => {
            renewalRound = undefined;
          });
      };
      renewalTimer = setInterval(renewBotCredentials, options.botRenewalIntervalMs ?? botDelegation.renewEveryMs);
      renewalTimer.unref();
    }
    if (typeof deps.records?.vault?.has === 'function') {
      const reportChannelFailure = async (key: string, detail: string) => {
        if (lastChannelFailureKey === key) return;
        lastChannelFailureKey = key;
        const safeDetail = await maskVaultSecrets(deps.records.vault, detail).catch(() => detail);
        log(`机器人通道同步失败（refreshChannel）：${safeDetail}`);
      };
      const syncChannel = () => {
        channelSync ??= (async () => {
          try {
            const result = await refreshChannel(deps.config.dataDir, deps.records.vault, origins);
            if (result === undefined) {
              lastChannelFailureKey = null;
              return;
            }
            if (result.status !== 200) {
              const rawMsg =
                result.adminDetail ??
                (result.body &&
                typeof result.body === 'object' &&
                typeof (result.body as { message?: unknown }).message === 'string'
                  ? (result.body as { message: string }).message
                  : '通道适配器未返回成功状态');
              await reportChannelFailure(`status:${result.status}:${rawMsg}`, `状态 ${result.status}：${rawMsg}`);
              return;
            }
            if (lastChannelFailureKey !== null) {
              lastChannelFailureKey = null;
              log('机器人通道同步已恢复（refreshChannel）');
            }
          } catch (error) {
            const msg = describeError(error);
            await reportChannelFailure(`throw:${msg}`, msg);
          }
        })().finally(() => {
          channelSync = undefined;
        });
      };
      syncChannel();
      channelTimer = setInterval(syncChannel, options.channelSyncIntervalMs ?? 30_000);
      channelTimer.unref();
    }
    const literal = host.includes(':') ? `[${host}]` : host;
    return { host, port, url: `http://${literal}:${port}`, ...(secure ? { https: secure } : {}) };
  };

  const close = (): Promise<void> =>
    (closing ??= (async () => {
      stopping = true;
      clearInterval(channelTimer);
      clearInterval(retentionTimer);
      clearInterval(renewalTimer);
      await channelSync;
      await retentionSweep;
      await renewalRound;
      // An event stream is a request in flight that never ends by itself.
      live.close();
      closeResourceBroker(deps);
      const current = server;
      const listeners = [server, secureServer].filter((s): s is Server => s !== null);
      if (current !== null) {
        const completed = await drained(closeTimeoutMs) || await drained(closeGraceMs);
        const closed = Promise.all(listeners.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
        if (completed) {
          for (const s of listeners) s.closeIdleConnections();
        } else {
          for (const s of listeners) s.closeAllConnections();
          log(`停止预算已用完，还有 ${inflight.size} 个请求没有结束；连接已断开，结果未知，调用日志可能写不进去；不要盲目重发，请按运行号、提交摘要或作业号检查`);
        }
        await closed;
      } else {
        await Promise.allSettled([...inflight]);
      }
      sessions.clear();
      authorizations.clear();
      registrations.clear();
      await staging.clear();
    })());

  return { handler, listen, close, release, consoleStreams: () => live.streams };
}
