// The host of the components a Hub hosts in its own process (D06 R[8]): POST /components/<id>/mcp is the MCP endpoint of one component,
// a stateless JSON exchange like /mcp (one JSON-RPC request in a POST, one answer). This module names no component and no product:
// the assembly hands the components over (ServerDeps.components) and each builds its own MCP server for one request of one caller.
//
// What the Hub itself does for every request, so that no component has to and none can leave it out:
//   - the Host and Origin checks, the draining while the app stops, the body budget and the traces: app.ts, before this module;
//   - the caller: what the Bearer header is, made by authenticateCaller as /mcp makes it: an access token, or the credential the Hub gave
//     the bot host for a member (a console session's token is refused, one that does not work gets the one 401 challenge). The component
//     is handed the Principal the token or the credential stands for, and nothing an argument says about who is calling is read here;
//   - the body: bounded by the request cap and the Hub's body budget, UTF-8, one JSON-RPC message, never a batch, never the caller's
//     own token inside it;
//   - the call log: one line for every request of an authenticated caller, as a call of that member, written after the answer is
//     ready and before it is sent. Arguments are kept as a digest and a size; what an error says goes to the admin note.
// A component that throws, in building its server or while it answers, gets a JSON-RPC internal error and a line in the call log;
// the Hub goes on. Not here: the keepalive of long calls (a component answers within the client's own timeout) and sessions
// (nothing is kept between two requests, so no Mcp-Session-Id is issued).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { performance } from 'node:perf_hooks';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { labelOf, type CallResult } from '../../contracts/generated/vocabulary.ts';
import { HOSTED_COMPONENT_ID } from '../../contracts/src/sync.ts';
import type { HostedComponent } from '../ports.ts';
import type { Principal } from '../records/api.ts';
import { currentTrace, setTraceStatus, step, updateTrace } from '../telemetry/api.ts';
import type { ServerDeps } from './api.ts';
import { CONSOLE_TOKEN_REFUSED } from './access-auth.ts';
import { componentEndpointPath } from './component-path.ts';
import { mediaTypeOf, readBody, sendRpcError, setCommonHeaders } from './http.ts';
import {
  BATCH_REFUSED, LOGGED_CODE, TOKEN_IN_REQUEST, UTF8, authenticateCaller, batchStates, headersOf, idKey, isRequest, logCall, sendUnauthenticated, stateOf,
  transportDetail, transportState, type McpOptions,
} from './mcp.ts';
import { clipNote, describeInternalError } from './notes.ts';
import { identifyRequest } from './request-entry.ts';
import { quotedToken } from './token-echo.ts';
import { newTraceId, sessionIdOf, traceIdFrom } from './trace.ts';
import { internalError, type CallState } from './tools.ts';

const NONE: ReadonlyMap<string, HostedComponent> = new Map();
const registries = new WeakMap<readonly HostedComponent[], ReadonlyMap<string, HostedComponent>>();

/**
 * The components of a Hub by id. An id the contract does not allow, a title that is not 1 to 120 characters, or an id two
 * components share is a defect of the assembly that hands them over: it throws, and the Hub never lists or serves such a component.
 */
export function hostedComponents(deps: Pick<ServerDeps, 'components'>): ReadonlyMap<string, HostedComponent> {
  const list = deps.components;
  if (list === undefined || list.length === 0) return NONE;
  let found = registries.get(list);
  if (found === undefined) {
    const map = new Map<string, HostedComponent>();
    for (const component of list) {
      if (typeof component.id !== 'string' || !HOSTED_COMPONENT_ID.test(component.id)) throw new Error(`组件的 id“${String(component.id).slice(0, 80)}”不合要求：只用小写字母、数字和连字符，最多 64 个字符`);
      if (typeof component.title !== 'string' || component.title.length < 1 || component.title.length > 120) throw new Error(`组件“${component.id}”的名称要 1 到 120 个字符`);
      if (map.has(component.id)) throw new Error(`两个组件用了同一个 id“${component.id}”`);
      map.set(component.id, component);
    }
    found = map;
    registries.set(list, found);
  }
  return found;
}

/** What a request of one component's endpoint needs besides the Hub's own MCP options. */
export type ComponentOptions = McpOptions;

const INTERNAL = (trace: string): string => internalError(trace).message;
/** JSON-RPC's code for an error inside the server: what a handler that threw is answered with. */
const INTERNAL_ERROR = -32603;

/** The call result of an answer, and what the admin note keeps of an error: never what the caller sent. */
function outcomeOf(text: string, id: string | number): { result: CallResult; code: string | null; note: string | null; internal: boolean } {
  let parsed: unknown;
  try {
    parsed = text.length === 0 ? null : JSON.parse(text);
  } catch {
    return { result: 'error', code: null, note: 'the answer of the component is not JSON', internal: false };
  }
  const answers = Array.isArray(parsed) ? parsed : [parsed];
  const answer = answers.find((item): item is Record<string, unknown> => typeof item === 'object' && item !== null && idKey((item as { id?: unknown }).id) === idKey(id));
  if (answer === undefined) return { result: 'error', code: null, note: 'the component gave no answer to the request', internal: false };
  if (answer.error !== undefined) {
    const { code, message } = (answer.error ?? {}) as { code?: unknown; message?: unknown };
    return { result: 'error', code: null, note: typeof message === 'string' ? clipNote(message, 300) : 'a JSON-RPC error without a message', internal: code === INTERNAL_ERROR };
  }
  const result = answer.result as { isError?: unknown; structuredContent?: { code?: unknown }; content?: Array<{ type?: unknown; text?: unknown }> } | null | undefined;
  if (result?.isError !== true) return { result: 'ok', code: null, note: null, internal: false };
  const code = result.structuredContent?.code;
  const first = Array.isArray(result.content) ? result.content.find((block) => block?.type === 'text' && typeof block.text === 'string') : undefined;
  return { result: 'error', code: typeof code === 'string' && LOGGED_CODE.test(code) ? code : null, note: typeof first?.text === 'string' ? clipNote(first.text, 300) : null, internal: false };
}

/**
 * Serves one request of the endpoint /components/<id>/mcp. The caller is authenticated before anything else is read; the request
 * is then answered by a server the component builds for that caller alone.
 */
export async function handleComponent(request: IncomingMessage, response: ServerResponse, options: ComponentOptions, limit: number, id: string): Promise<void> {
  const started = performance.now();
  const { deps } = options;
  const component = hostedComponents(deps).get(id);
  if (component === undefined) {
    request.resume();
    sendRpcError(response, 404, -32000, `Not found: this Hub hosts no component “${id}”. The discovery document lists the addresses of its components.`);
    return;
  }
  const authorization = request.headers.authorization;
  const access = await step('authenticate', () => authenticateCaller(options, typeof authorization === 'string' ? authorization : null), { type: 'guardrail' });
  if (!access.ok) {
    request.resume();
    if (access.reason === 'console_session') sendRpcError(response, 403, -32001, CONSOLE_TOKEN_REFUSED, { connection: 'close' });
    // The challenge names the metadata of this endpoint, not of /mcp: a client that knows only this address signs in for it (RFC 9728).
    else sendUnauthenticated(request, response, authorization, options.resourceMetadata, componentEndpointPath(id));
    return;
  }
  const principal = access.principal;
  const headerTrace = traceIdFrom(request.headers.traceparent);
  const traceId = headerTrace ?? currentTrace()?.traceId ?? newTraceId();
  const sessionId = sessionIdOf(request.headers['circle-session-id']);
  updateTrace({ userId: principal.id, sessionId });
  identifyRequest(request, { traceId, userId: principal.id });
  const logAll = async (states: readonly CallState[], own?: CallState): Promise<void> => {
    for (const state of states) await logCall(options, principal, traceId, sessionId, state, access.token_id, null, state === own ? currentTrace()?.rootSpanId : undefined);
  };
  /** A refusal before any component ran: its call-log line (one transport_failure line by default), then the JSON-RPC error. */
  const refuse = async (status: number, code: number, message: string, reason: string, headers: Record<string, string> = {}, states?: CallState[]): Promise<void> => {
    setTraceStatus('warning', labelOf('call_result', 'transport_failure'));
    await logAll(states ?? [transportState(reason, started)]);
    sendRpcError(response, status, code, message, headers);
  };

  if (request.method !== 'POST') {
    request.resume();
    const message = 'Only POST is served: a component is stateless, answers JSON and has no SSE stream';
    // A GET is the streamable HTTP client's probe for the optional server stream; the specification prescribes 405 for a server
    // without one, so it is the expected answer and not a failed call.
    if (request.method === 'GET') return sendRpcError(response, 405, -32000, message, { allow: 'POST' });
    return refuse(405, -32000, message, `HTTP method ${clipNote(request.method, 20)} is not served (stateless JSON mode, no SSE stream)`, { allow: 'POST' });
  }
  if (mediaTypeOf(request) !== 'application/json') {
    request.resume();
    return refuse(415, -32000, 'Content-Type has to be application/json', `media type ${clipNote(mediaTypeOf(request) || '(none)', 100)} is not application/json`);
  }
  const hold = options.budget.hold();
  try {
    const body = await readBody(request, limit, hold);
    if (!body.ok) {
      if (body.reason === 'too_large') return await refuse(413, -32000, `The request body is over the limit of ${limit} bytes and was not read`, `request body over ${limit} bytes`, { connection: 'close' });
      if (body.reason === 'busy') return await refuse(503, -32000, 'The Hub is busy: it holds as many request bodies as it can. Try again later', `request bodies in flight reached the budget of ${options.budget.capacity} bytes`, { 'retry-after': '5', connection: 'close' });
      // The client went away before its body was complete: nobody is left to answer.
      await logAll([transportState('the request body was not received completely (aborted)', started)]);
      response.destroy();
      return;
    }
    let text: string;
    try {
      text = UTF8.decode(body.bytes);
    } catch {
      return await refuse(400, -32700, 'Parse error: the request body is no JSON in UTF-8', 'request body is not UTF-8');
    }
    // The caller's own token in the body refuses all of it, before anything in it is handled or stored; so does a token the Hub
    // handed him for the model (R01 R[16]).
    const quoted = await quotedToken(deps, principal, authorization, text);
    if (quoted !== null) return await refuse(400, -32602, TOKEN_IN_REQUEST, quoted);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return await refuse(400, -32700, 'Parse error: the request body is no JSON', 'request body is not JSON');
    }
    if (Array.isArray(parsed)) return await refuse(400, -32600, BATCH_REFUSED, 'JSON-RPC batch refused', {}, batchStates(parsed, started));
    await answer(request, response, { options, component, principal, tokenId: access.token_id, traceId, sessionId, parsed, started, logAll });
  } finally {
    hold.release();
  }
}

interface Exchange {
  options: ComponentOptions;
  component: HostedComponent;
  principal: Principal;
  tokenId: string | null;
  traceId: string;
  sessionId: string | null;
  parsed: unknown;
  started: number;
  logAll(states: readonly CallState[], own?: CallState): Promise<void>;
}

/** Hands the one JSON-RPC message to the SDK transport in front of the component's server, logs its line and sends the answer. */
async function answer(request: IncomingMessage, response: ServerResponse, exchange: Exchange): Promise<void> {
  const { component, principal, parsed, started, traceId } = exchange;
  const own = isRequest(parsed) ? stateOf(parsed, started) : null;
  const states = own === null ? [] : [own];
  let server: Server | null = null;
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    try {
      server = await component.serverFor(principal, exchange.options.origin === undefined ? undefined : { origin: exchange.options.origin(request) });
      await server.connect(transport);
    } catch (error) {
      // The component could not build its server: an internal error, whose cause is the admin's, never the caller's.
      const state = own ?? transportState('a message without an id reached a component that could not build its server', started);
      state.callResult = 'error';
      state.notes.push(describeInternalError(error));
      setTraceStatus('error', labelOf('call_result', 'error'));
      await exchange.logAll([state], state);
      sendRpcError(response, 500, -32603, INTERNAL(traceId));
      return;
    }
    const host = typeof request.headers.host === 'string' ? request.headers.host : '127.0.0.1';
    const webRequest = new Request(`http://${host}${componentEndpointPath(component.id)}`, { method: 'POST', headers: headersOf(request) });
    let reply: Response;
    let text: string;
    try {
      reply = await transport.handleRequest(webRequest, { parsedBody: parsed });
      text = await reply.text();
    } catch (error) {
      const state = own ?? transportState('a message without an id made a component throw', started);
      state.callResult = 'error';
      state.notes.push(describeInternalError(error));
      setTraceStatus('error', labelOf('call_result', 'error'));
      await exchange.logAll([state], state);
      sendRpcError(response, 500, -32603, INTERNAL(traceId));
      return;
    }
    if (reply.status >= 400) {
      // The transport refused the message before the component's handlers ran (a missing Accept, a malformed message).
      const reason = `the transport answered HTTP ${reply.status}${transportDetail(text)}`;
      if (states.length === 0) states.push(transportState(reason, started));
      for (const state of states) {
        state.callResult ??= 'transport_failure';
        state.notes.push(reason);
      }
    } else if (own !== null) {
      const outcome = outcomeOf(text, (parsed as { id: string | number }).id);
      own.callResult = outcome.result;
      if (outcome.code !== null) own.errorCode = outcome.code;
      if (outcome.note !== null) own.notes.push(outcome.note);
      // What a handler that threw says is for the administrator's note: the caller gets the trace to quote, as on /mcp.
      if (outcome.internal) text = JSON.stringify({ jsonrpc: '2.0', id: (parsed as { id: string | number }).id, error: { code: INTERNAL_ERROR, message: INTERNAL(traceId) } });
    }
    if (own !== null && own.callResult !== 'ok') setTraceStatus('error', own.errorCode ?? labelOf('call_result', own.callResult ?? 'error'));
    await exchange.logAll(states, own ?? undefined);
    setCommonHeaders(response);
    const headers: Record<string, string> = {};
    reply.headers.forEach((value, name) => {
      headers[name] = value;
    });
    if (own?.method === 'tools/list') headers['cache-control'] = 'private, no-store';
    headers['content-length'] = String(Buffer.byteLength(text));
    response.writeHead(reply.status, headers);
    response.end(text);
  } finally {
    await transport.close().catch(() => {});
    await server?.close().catch(() => {});
  }
}
