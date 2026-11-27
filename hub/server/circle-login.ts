// Direct Circle Hub-extension login endpoint (step 07-1 / Q14): exchanges username and password for a direct member
// access token marked plugin_login without OAuth ROPC, redirects, or disk persistence of credentials.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { formatCallError } from '../../contracts/generated/protocol.ts';
import { LimitError, type PasswordCheck, type Principals } from '../records/api.ts';
import { sameOrigin } from './console/console-http.ts';
import type { SessionStore } from './console/session.ts';
import { mediaTypeOf, readBody, sendJson } from './http.ts';

export const CIRCLE_LOGIN_PATH = '/api/circle-login/v1';
const LOGIN_JSON_LIMIT = 8 * 1024;
const INVALID_CREDENTIALS_MESSAGE = '用户名或密码无效，或账号不可用';
const ACCOUNT_DISABLED_MESSAGE = formatCallError('permission_denied', '这个账号已停用', '请联系管理员');

export interface CircleLoginOptions {
  principals: Principals;
  sessions: SessionStore;
  ownOrigins: () => ReadonlySet<string>;
  maxRequestBytes: number;
}

async function evaluatePassword(principals: Principals, name: string, password: string): Promise<PasswordCheck> {
  if (principals.checkPassword) return principals.checkPassword(name, password);
  const verified = await principals.verifyPassword(name, password);
  return verified ? { status: 'ok', ...verified } : { status: 'invalid' };
}

/** Handles `POST /api/circle-login/v1` with JSON credentials and shared console rate limiting. */
export async function handleCircleLogin(
  request: IncomingMessage,
  response: ServerResponse,
  options: CircleLoginOptions,
): Promise<void> {
  if (request.method !== 'POST') {
    request.resume();
    return sendJson(response, 405, { error: 'method_not_allowed', message: '只接受 POST' }, { allow: 'POST' });
  }
  const fetchSite = request.headers['sec-fetch-site'];
  if (!sameOrigin(request, options.ownOrigins()) || (typeof fetchSite === 'string' && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
    request.resume();
    return sendJson(response, 403, { error: 'forbidden', message: '登录请求来源不受允许' });
  }
  if (mediaTypeOf(request) !== 'application/json') {
    request.resume();
    return sendJson(response, 415, { error: 'unsupported_media_type', message: '只接受 application/json 请求体' });
  }
  const body = await readBody(request, Math.min(LOGIN_JSON_LIMIT, options.maxRequestBytes));
  if (!body.ok) {
    if (body.reason === 'aborted') {
      response.destroy();
      return;
    }
    if (body.reason === 'busy') {
      return sendJson(response, 503, { error: 'temporarily_unavailable', message: '服务忙，请稍后重试' });
    }
    return sendJson(response, 413, { error: 'invalid_request', message: '登录请求过大' });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.bytes.toString('utf8'));
  } catch {
    return sendJson(response, 400, { error: 'invalid_request', message: '登录请求不是有效的 JSON' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return sendJson(response, 400, { error: 'invalid_request', message: '登录请求的格式不对' });
  }
  const { username, password, label } = parsed as { username?: unknown; password?: unknown; label?: unknown };
  if (typeof username !== 'string' || typeof password !== 'string' || (label !== undefined && typeof label !== 'string')) {
    return sendJson(response, 400, { error: 'invalid_request', message: '登录请求缺少用户名或密码' });
  }
  const cleanLabel = label === undefined ? '' : label.trim();
  if ([...cleanLabel].length > 100 || /\p{Cc}/u.test(cleanLabel)) {
    return sendJson(response, 400, { error: 'invalid_request', message: '设备名称不能超过 100 个字符且不能包含控制字符' });
  }
  const rawName = username.trim();
  const name = rawName.length <= 200 && [...rawName].length <= 100 ? rawName : '';
  const peerKey = 'peer:' + (request.socket.remoteAddress ?? 'unknown');
  const accountKey = 'account:' + name;
  if (!options.sessions.takeLoginAttempt(accountKey) || !options.sessions.takeLoginAttempt(peerKey, 50)) {
    return sendJson(response, 429, { error: 'rate_limited', message: '登录失败次数过多，请在 15 分钟后重试' });
  }
  let check: PasswordCheck;
  try {
    check = await evaluatePassword(options.principals, name, password);
  } catch (error) {
    if (error instanceof LimitError) {
      return sendJson(response, 429, { error: 'rate_limited', message: '密码校验繁忙，请稍后重试' });
    }
    throw error;
  }
  if (check.status === 'disabled') {
    return sendJson(response, 403, { error: 'account_disabled', message: ACCOUNT_DISABLED_MESSAGE });
  }
  if (check.status === 'invalid') {
    return sendJson(response, 401, { error: 'invalid_credentials', message: INVALID_CREDENTIALS_MESSAGE });
  }
  options.sessions.clearLoginAttempts(accountKey);
  options.sessions.clearLoginAttempts(peerKey);
  if (check.mustChange) {
    return sendJson(response, 403, {
      error: 'must_change_password',
      must_change_password: true,
      message: '首次登录或管理员重置后必须先修改密码，请通过网页登录后再连接',
    });
  }
  const issued = options.principals.issuePluginToken
    ? await options.principals.issuePluginToken(check.user.id, check.revision, cleanLabel)
    : null;
  if (issued === null) {
    return sendJson(response, 401, { error: 'invalid_credentials', message: INVALID_CREDENTIALS_MESSAGE });
  }
  return sendJson(response, 200, {
    token: issued.token,
    token_id: issued.id,
    username: check.user.name,
    user_id: check.user.id,
    expires_at: null,
  });
}
