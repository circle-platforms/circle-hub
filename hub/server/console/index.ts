// 设置, and 运行状况 for administrators) and the four management operations of proposal decision 6 (2026-10-31), which post to the actions of owner
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Principal } from '../../records/api.ts';
import { step, updateTrace } from '../../telemetry/api.ts';
import { identifyRequest } from '../request-entry.ts';
import { cookiesOf, sendJson } from '../http.ts';
import { sendConsoleAsset } from './assets.ts';
import { authorizePage, authorizeRefusal, devicePage } from './authorize-page.ts';
import { api } from './console-api-http.ts';
import { type ConsoleOptions, ENDED_COOKIE, SECURE_ENDED_COOKIE, HOME, sendHtml, redirect, anonymous, pageContext, principalOfConsoleSession, signInAddress } from './console-http.ts';
import { MEMBER_POSTS, handleAuthenticatedConsole } from './console-posts.ts';
import { FAVICON_SVG, countingTipIds, html, page } from './html.ts';
import { login, loginPage, logout, passwordPage, setup, setupPage } from './login-pages.ts';
import { handleIdentity } from './member-identity.ts';
import { SESSION_COOKIE, SECURE_SESSION_COOKIE, cookie, safeNext } from './session.ts';

export type { ConsoleOptions } from './console-http.ts';
export { authorizeRefusal };

/** Handles every path under /console. */
/** Every request counts its own tooltip ids, so the ids of one page never repeat (html.ts, tipId). */
export function handleConsole(request: IncomingMessage, response: ServerResponse, url: URL, options: ConsoleOptions): Promise<void> {
  return countingTipIds(() => handleConsoleRequest(request, response, url, options));
}

async function handleConsoleRequest(request: IncomingMessage, response: ServerResponse, url: URL, options: ConsoleOptions): Promise<void> {
  if (url.pathname.startsWith('/console/assets/')) return sendConsoleAsset(request, response, url);
  const segments = url.pathname.split('/').slice(2).filter((s) => s.length > 0);
  const secure = options.secureRequest(request);
  const cookieValue = cookiesOf(request).get(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE);
  // The live updates' own requests (the stream and the page fetches of script.ts) are not activity: an unattended page
  // still reaches the idle limit of its session.
  const automatic = request.headers['circle-hub-refresh'] === 'live' || (segments.length === 2 && segments[0] === 'api' && segments[1] === 'stream');
  const session = automatic ? options.sessions.peek(cookieValue, secure) : options.sessions.get(cookieValue, secure);
  if (segments[0] === 'identity') return handleIdentity(request, response, url, options, session);
  // The console's icon: static, the same for everyone, signed in or not.
  if (segments.length === 1 && segments[0] === 'favicon.svg') {
    request.resume();
    if (request.method !== 'GET' && request.method !== 'HEAD') return sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>只接受 GET</p>`), { allow: 'GET, HEAD' });
    response.writeHead(200, {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=86400',
      'content-security-policy': `default-src 'none'; style-src 'sha256-${createHash('sha256').update(/<style>([\s\S]*?)<\/style>/.exec(FAVICON_SVG)![1]).digest('base64')}'`,
      'x-content-type-options': 'nosniff',
    });
    response.end(request.method === 'HEAD' ? undefined : FAVICON_SVG);
    return;
  }
  if (segments[0] === 'login') {
    if (segments.length !== 1) return sendHtml(response, 404, page(anonymous('没有这个页面'), html`<p>没有这个页面</p>`));
    if (request.method === 'GET') return loginPage(options, response, 200, null, secure, cookiesOf(request).get(secure ? SECURE_ENDED_COOKIE : ENDED_COOKIE) === '1', url.searchParams.get('next'));
    if (request.method === 'POST') return login(request, response, options);
    request.resume();
    return sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>只接受 GET 和 POST</p>`), { allow: 'GET, POST' });
  }
  if (segments[0] === 'setup') {
    if (segments.length !== 1) return sendHtml(response, 404, page(anonymous('没有这个页面'), html`<p>没有这个页面</p>`));
    if (request.method === 'GET') return setupPage(options, response, 200, null, secure, (url.searchParams.get('code') ?? '').slice(0, 64));
    if (request.method === 'POST') return setup(request, response, options);
    request.resume();
    return sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>只接受 GET 和 POST</p>`), { allow: 'GET, POST' });
  }
  if (segments[0] === 'logout' && segments.length === 1) {
    if (request.method === 'POST') return logout(request, response, options, session);
    request.resume();
    return sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>退出只接受 POST</p>`), { allow: 'POST' });
  }
  const signedIn = session === null ? null : await step('authenticate', () => principalOfConsoleSession(options.deps.records.principals, session.token), { type: 'guardrail' });
  if (signedIn !== null) {
    updateTrace({ userId: signedIn.id });
    identifyRequest(request, { userId: signedIn.id });
  }
  const passwordState = signedIn === null ? null : await options.deps.records.principals.passwordState?.(signedIn.id);
  if (segments[0] === 'password') return passwordPage(request, response, url, options, session, signedIn, secure, segments.slice(1));
  if (passwordState?.mustChange) {
    request.resume();
    if (segments[0] === 'api') return sendJson(response, 403, { code: null, message: '首次登录必须修改密码', fix: '前往 /console/password 修改密码' });
    return redirect(response, '/console/password?next=' + encodeURIComponent(safeNext(url.pathname + url.search)));
  }
  // A session cookie the store no longer knows, or one whose token stopped working: the login page says the sign-in ended.
  // `back` is the page the browser asked for (signInAddress passes it through safeNext), or null where no page is a way back.
  const toLogin = (back: string | null): void => {
    if (session !== null) options.sessions.close(session.token);
    const sent = cookiesOf(request).get(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE) !== undefined;
    const cookies = sent ? [cookie(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE, '', '/console', 0, secure), cookie(secure ? SECURE_ENDED_COOKIE : ENDED_COOKIE, '1', '/console/login', 120, secure)] : [];
    redirect(response, signInAddress(back), cookies);
  };
  if (segments[0] === 'authorize' || (segments[0] === 'device' && segments.length === 1)) {
    if (signedIn === null) {
      request.resume();
      return toLogin(`${url.pathname}${url.search}`);
    }
    return segments[0] === 'authorize' ? authorizePage(request, response, options, signedIn, secure, segments.slice(1)) : devicePage(request, response, url, options, secure);
  }
  if (segments[0] === 'api') return api(request, response, url, options, session, secure, segments.slice(1));
  const isAction = segments.length === 3 && segments[0] === 'admin' && segments[1] === 'do';
  const isKnowledgeAction = segments.length === 3 && (segments[0] === 'knowledge' || segments[0] === 'workflows' || segments[0] === 'skills') && segments[1] === 'do';
  const isMemberPost = segments.length === 2 && segments[0] === 'settings' && MEMBER_POSTS.has(segments[1]);
  if (isAction || isKnowledgeAction || isMemberPost ? request.method !== 'POST' : request.method !== 'GET') {
    request.resume();
    return isAction || isKnowledgeAction || isMemberPost
      ? sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>表单操作只接受 POST</p>`), { allow: 'POST' })
      : sendHtml(response, 405, page(anonymous('方法不允许'), html`<p>这个页面只接受 GET</p>`), { allow: 'GET' });
  }
  const principal: Principal | null = session === null ? null : await principalOfConsoleSession(options.deps.records.principals, session.token);
  if (principal === null) {
    if (isAction || isKnowledgeAction || isMemberPost) request.resume();
    // After signing in, a page leads back to itself (an action to its page, not to the form's target).
    return toLogin(isAction || isKnowledgeAction || isMemberPost || segments.length === 0 ? null : `${url.pathname}${url.search}`);
  }
  if (segments.length === 0) return redirect(response, principal.role === 'admin' ? HOME : '/console/me');
  // The full name the account wrote on its personal settings, shown with the account at the foot of the navigation.
  const fullName = (await options.deps.records.principals.fullNames?.([principal.id]).catch(() => null))?.get(principal.id) ?? null;
  const ctx = pageContext(options, request, url, principal, session!, secure, fullName);
  return handleAuthenticatedConsole(request, response, url, options, ctx, session!, principal, segments, isAction, isKnowledgeAction);
}
