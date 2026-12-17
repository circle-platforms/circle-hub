// The authorization page of the MCP standard authorization (decision 125, the "授权" board of the design canvas): the
// authorization endpoint (hub/server/oauth.ts) sends the browser here with an open request. The account is that of the
// browser's console session, and the page always names it; a browser without a session signs in first and comes back
// (decision 212). Approving sends the browser to the client's redirect URI with a one-time code, refusing with
// access_denied; both end the request. The page carries only the fixed theme script. The confirm page allows its form to lead to the redirect URI's origin (CSP form-action).
import {evidence,technical} from './presentation.ts';
import {UNREPORTED_CLIENT} from './client-provenance.ts';
import type { AuthorizationRequest } from '../oauth.ts';
import { AUTHORIZATION_REQUEST_TTL_MS, DEVICE_PAGE, UNNAMED_CLIENT, formatUserCode, redirectIsLocal } from '../oauth.ts';
import { errorLine, postForm, submitButton } from './components.ts';
import { CONTENT_SECURITY_POLICY, code, definitions, html, page, type Html } from './html.ts';
import { stepper } from './ui.ts';
import { BASE } from 'circle-design/base';
import { dotClass } from 'circle-design/components/badge';
import { inputClass, FIELD_PARTS } from 'circle-design/components/text-field';

const CONFIRM_STEPS = ['确认连接', '完成'] as const;
const DEVICE_STEPS = ['设备码', ...CONFIRM_STEPS] as const;
/** The steps of a request: on its way, at 确认连接; approved, all done; denied, 确认连接 is the step that failed. */
const steps = (request: AuthorizationRequest): Html => {
  const names = request.device ? DEVICE_STEPS : CONFIRM_STEPS;
  return request.ended === 'approved' ? stepper(names, names.length) : stepper(names, names.indexOf('确认连接'), { failed: request.ended === 'denied' });
};
/** User codes one sender may type on the device page in 15 minutes, right or wrong. */
export const MAX_DEVICE_CODE_ATTEMPTS = 10;

const chrome = (title: string, hint?: string, heading?: Html) => ({ title, hint, heading, user: null, csrf: null, wide: true });

/**
 * The page title names the client by the name it registered (client_name), shown exactly as recorded; a client that
 * registered none is 客户端. The document title stays generic, so a recorded name never reaches the browser tab unmarked.
 */
const named = (request: AuthorizationRequest): boolean => request.client.name !== UNNAMED_CLIENT && request.client.name !== '';
function allowChrome(request: AuthorizationRequest, hint: string) {
  return chrome('允许客户端连接', hint, named(request) ? html`允许 ${evidence(request.client.name)} 连接` : undefined);
}
/** The client's name as it registered it, or 客户端. */
const clientName = (request: AuthorizationRequest): Html => named(request) ? html`<b data-evidence>${request.client.name}</b>` : html`<b>${UNREPORTED_CLIENT}</b>`;

/** Where the redirect URI is, for the page: the origin of an http(s) URI, the scheme of a private-use one. */
export function redirectTarget(uri: string): string {
  const url = new URL(uri);
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : url.protocol;
}

/**
 * What the page says about where the code goes: nothing for a loopback address of this machine; for an https URI that it
 * leaves the machine; for a private-use scheme, that the app registered for it on this machine receives it.
 */
function redirectNotice(uri: string, account: string): Html | '' {
  // A device request has no redirect URI: the code goes nowhere, the client's own poll picks up the decision.
  if (uri === '' || redirectIsLocal(uri)) return '';
  const target = redirectTarget(uri);
  if (target.startsWith('https://')) return callout('warn', html`<span><b>回调地址不在这台电脑上。</b>确认后，连接码发送到 ${target}；该地址的服务可凭它以 ${evidence(account)} 的身份连接本 Hub。仅在确认该服务可信时允许连接。</span>`);
  return callout('info', html`<span>连接码交给这台电脑上处理 ${target} 链接的应用；仅在确认该应用可信时允许连接。</span>`);
}

/** The console's policy with form-action widened to the redirect URI, so the approval may lead there; unchanged without one. */
export function authorizeSecurityPolicy(uri: string): string {
  if (uri === '') return CONTENT_SECURITY_POLICY;
  const target = redirectTarget(uri);
  return CONTENT_SECURITY_POLICY.replace("form-action 'self'", `form-action 'self' ${target}`);
}

function facts(request: AuthorizationRequest): Html {
  const values = [
    ['客户端', clientName(request)],
    request.device ? ['设备码', code(formatUserCode(request.device.userCode))] : ['回调地址', code(request.redirectUri)],
    // The token an approval gives is the member's Hub token, which every MCP endpoint of the Hub takes: the six tools and the hosted components alike,
    // whichever of them the client asked for (D06 R[8]). The row says both, so that nobody approves less than he gives.
    ['访问范围', '本 Hub 的 MCP 服务和本 Hub 提供的组件（请求的地址：' + request.resource + '）'],
    ['有效期', `连接请求 ${AUTHORIZATION_REQUEST_TTL_MS / 60_000} 分钟内有效`],
  ];
  return html`${definitions(values.map(([label,value])=>[label,value] as const))}${technical(definitions([['名称来源', named(request) ? 'OAuth client_name' : '未报告'], ['已登记的客户端', code(request.client.id)]]))}`;
}

function callout(tone: 'info' | 'warn', body: Html): Html {
  return html`<p class="${BASE.meta}" role="note"><span class="${dotClass({ tone })}" aria-hidden="true"></span>${body}</p>`;
}

/**
 * The confirm step for `account`, the one signed in to the console. The form names the account, and the approval is
 * refused when it is no longer the one the page showed.
 */
export function confirmPage(request: AuthorizationRequest, account: { id: string; name: string; role: string }, csrf: string, error: string | null, _botEnabled = false): Html {
  const decide = postForm({
    action: `/console/authorize/${request.id}`,
    csrf,
    formClass: BASE.actions,
    fields: html`<input type="hidden" name="step" value="decide"><input type="hidden" name="account" value="${account.id}">`,
    actions: html`${submitButton('拒绝', { secondary: true, name: 'decision', value: 'deny' })}
${submitButton('允许连接', { name: 'decision', value: 'approve' })}`,
  });
  return page(allowChrome(request, '管理员在团队页管理连接，断开时由管理员生成命令执行；成员在设置页查看并断开本人的客户端。'), html`${steps(request)}
${error === null ? '' : errorLine(error)}
<p>以 <b data-evidence>${account.name}</b>（${account.role}）的身份允许 ${clientName(request)} 连接本 Hub。</p>
<section class="hub-stack">${facts(request)}</section>
${redirectNotice(request.redirectUri, account.name)}
${!request.device ? '' : callout('warn', html`<span>只在上面的设备码与客户端显示的一致、且连接由本人发起时允许；他人发来的设备码请拒绝。</span>`)}
${callout('info', html`<span>确认后，该客户端可以 ${evidence(account.name)} 的身份调用 Hub 的工具，权限与该账号相同。</span>`)}
${decide}`);
}

/** A request that already ended (the browser came back to it). */
export function endedPage(request: AuthorizationRequest): Html {
  const approved = request.ended === 'approved';
  const next = request.device ? '客户端随后自动完成连接，可关闭本页。' : '可关闭本页。';
  return page(chrome(approved ? '已允许连接' : '已拒绝'), html`${steps(request)}
<p>${approved ? html`已允许 ${clientName(request)} 连接本 Hub，${next}` : html`已拒绝 ${clientName(request)} 的连接请求，该客户端未获连接。`}</p>`);
}

/** The device page: the user code a client shows is typed here (RFC 8628 3.3); `typed` is kept after a wrong code. */
export function deviceCodePage(typed: string, nonce: string, error: string | null): Html {
  return page(chrome('连接客户端', '输入客户端显示的设备码，下一步确认连接。'), html`${stepper(DEVICE_STEPS, 0)}
${error === null ? '' : errorLine(error)}
${postForm({
    action: DEVICE_PAGE,
    csrf: nonce,
    fields: html`<div class="${FIELD_PARTS.field}"><label class="${FIELD_PARTS.label}" for="user-code">设备码</label><div class="${inputClass()}"><input id="user-code" name="user_code" value="${typed}" autocomplete="off" autocapitalize="characters" spellcheck="false" size="12" maxlength="20" required placeholder="XXXX-XXXX"></div></div>`,
    submit: '继续',
  })}
<p class="${BASE.meta}">设备码 ${AUTHORIZATION_REQUEST_TTL_MS / 60_000} 分钟内有效，Hub 重启后失效。</p>`);
}

/** A request that does not exist for this browser (expired, a restart, another browser's). */
export function expiredPage(message = `连接请求已过期、不存在，或不是由本浏览器发起的。连接请求 ${AUTHORIZATION_REQUEST_TTL_MS / 60_000} 分钟内有效，Hub 重启后失效。`): Html {
  return page(chrome('连接请求已失效'), html`<p>${message}</p><p class="${BASE.meta}">请在客户端中重新连接，浏览器将打开新的连接确认页。</p>`);
}

/** An authorization request the endpoint cannot answer at a redirect URI (unknown client, mismatched redirect URI). */
export function refusedPage(message: string): Html {
  return page(chrome('连接请求无效'), errorLine(message));
}
