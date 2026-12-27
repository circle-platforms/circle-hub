import type { IncomingMessage, ServerResponse } from 'node:http';
import type { TokenScope } from '../../contracts/generated/vocabulary.ts';
import {
  callErrorCategory,
  formatCallError,
  formatCallErrorEnglish,
  PROTOCOL_CODES,
  type ProtocolCode,
} from '../../contracts/generated/protocol.ts';
import type { Principal, Principals } from '../records/api.ts';
import { sendJson } from './http.ts';

export const BOT_INSUFFICIENT_SCOPE_HEADER = 'Bearer error="insufficient_scope", scope="bot"';

export function canAccessBot(_access: { client_id: string | null; scope?: readonly TokenScope[] }): boolean {
  return true;
}

export function sendBotInsufficientScope(response: ServerResponse): void {
  sendBotJson(
    response,
    503,
    botError(
      'BOT_DISABLED',
      '机器人尚未启用',
      '请管理员在控制台“Bot 管理”页配置模型并启用当前用户后重试',
    ),
  );
}

export function botError(
  code: ProtocolCode,
  fact?: string,
  nextAction?: string,
): { code: ProtocolCode; message: string } {
  const category = callErrorCategory(code)!;
  return {
    code,
    message: formatCallError(category, fact ?? PROTOCOL_CODES[code].when, nextAction ?? PROTOCOL_CODES[code].fix),
  };
}

export function sendBotJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  if (response.headersSent || response.writableEnded || response.destroyed) return;
  sendJson(response, status, body, headers);
}

/** The refusal of a console session where a model or a program calls: the tools, the components, the downloads of a run and of local tools. */
export const CONSOLE_TOKEN_REFUSED = formatCallErrorEnglish(callErrorCategory('BOT_CLIENT_FORBIDDEN')!, 'The sign-in of the console is no access token', 'Send an access token');

export const CONSOLE_SESSION_REFUSED = formatCallError(
  callErrorCategory('BOT_CLIENT_FORBIDDEN')!,
  '控制台登录凭证不能用于此入口',
  '请使用访问令牌',
);

/**
 * What a route that does not take a token handed to the model (R01 R[16]) says to it. That token is for the tools of a run and the
 * files they name; every other route, the interfaces of the member himself (bot, sync) first of all, takes his own token only.
 */
export const MODEL_TOKEN_FACT = '发给模型的短期令牌只用于一次运行的工具和本地工具，不能用于此入口';
export const MODEL_TOKEN_NEXT = '请使用用户自己的访问令牌';
export const MODEL_TOKEN_REFUSED = formatCallError(callErrorCategory('BOT_CLIENT_FORBIDDEN')!, MODEL_TOKEN_FACT, MODEL_TOKEN_NEXT);

export type AccessAuthResult =
  | { ok: true; principal: Principal; token_id: string | null; client_id: string | null; scope: readonly TokenScope[]; model?: boolean }
  | { ok: false; reason: 'unauthenticated' | 'console_session' | 'model_token' };

/**
 * What a route does with a token handed to the model. The default is to refuse it ('model_token'): the token grants nothing beyond
 * what the model already does through MCP (R01 R[16]), so only the routes where the model acts as the member or fetches what its
 * tools need say 'accept' (ACCEPT_MODEL_TOKEN): /mcp, /components/<id>/mcp, /local-tools and /run-export. A route added later
 * refuses it until somebody decides otherwise here, in one place.
 */
export interface AccessAuthOptions {
  modelToken?: 'accept';
}
export const ACCEPT_MODEL_TOKEN = { modelToken: 'accept' } as const satisfies AccessAuthOptions;

export async function authenticateAccessOnly(
  principals: Principals,
  authorization: string | null | undefined,
  options: AccessAuthOptions = {},
): Promise<AccessAuthResult> {
  if (principals.authenticateAccessToken) {
    const access = await principals.authenticateAccessToken(authorization);
    if (access) {
      if (access.model === true && options.modelToken !== 'accept') return { ok: false, reason: 'model_token' };
      return {
        ok: true,
        principal: access.principal,
        token_id: access.token_id,
        client_id: access.client_id,
        scope: access.scope ?? [],
        ...(access.model === true ? { model: true } : {}),
      };
    }
    if (typeof authorization === 'string' && authorization.length > 0) {
      const any = principals.identify ? await principals.identify(authorization) : await principals.authenticate(authorization);
      if (any) return { ok: false, reason: 'console_session' };
    }
    return { ok: false, reason: 'unauthenticated' };
  }
  const principal = await principals.authenticate(authorization);
  return principal
    ? { ok: true, principal, token_id: null, client_id: null, scope: [] }
    : { ok: false, reason: 'unauthenticated' };
}

export interface BotGate {
  enabled: (principal?: Principal) => Promise<boolean>;
  disabledBody: () => { code: ProtocolCode; message: string };
}

/**
 * The answer of a bot interface (and of the member's own sync of sessions and saved secrets) to a credential it does not take, sent
 * before any body is read: a console session's token and a token handed to the model are 403, anything else 401.
 */
export function refuseBotCredential(
  request: IncomingMessage,
  response: ServerResponse,
  reason: 'unauthenticated' | 'console_session' | 'model_token',
): void {
  request.resume();
  if (reason === 'console_session') {
    sendBotJson(response, 403, botError('BOT_CLIENT_FORBIDDEN', '控制台登录凭证不能用于此入口', '请使用访问令牌'));
  } else if (reason === 'model_token') {
    sendBotJson(response, 403, botError('BOT_CLIENT_FORBIDDEN', MODEL_TOKEN_FACT, MODEL_TOKEN_NEXT));
  } else {
    sendBotJson(response, 401, botError('BOT_UNAUTHENTICATED'), { 'www-authenticate': 'Bearer' });
  }
}

/** The member behind the access token of a bot interface, or null after the refusal was sent (never a token handed to the model). */
export async function requireMemberAccessBearer(
  request: IncomingMessage,
  response: ServerResponse,
  principals: Principals,
): Promise<Principal | null> {
  const access = await authenticateAccessOnly(principals, request.headers.authorization ?? null);
  if (!access.ok) {
    refuseBotCredential(request, response, access.reason);
    return null;
  }
  return access.principal;
}

export async function requireDirectAccessBearer(
  request: IncomingMessage,
  response: ServerResponse,
  principals: Principals,
  botGate: BotGate,
): Promise<Principal | null> {
  const access = await authenticateAccessOnly(principals, request.headers.authorization ?? null);
  if (!access.ok) {
    refuseBotCredential(request, response, access.reason);
    return null;
  }
  if (!canAccessBot(access)) {
    request.resume();
    sendBotJson(response, 503, botGate.disabledBody());
    return null;
  }
  return access.principal;
}
