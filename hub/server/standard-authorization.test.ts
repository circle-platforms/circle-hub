// The MCP standard authorization end to end (decision 125): the official SDK client discovers the Hub's metadata from the
// 401, registers, is sent to the authorization page, and after the sign-in and the approval exchanges the code
// for a token it then calls tools with (decision 212: the account is the one signed in). Also: every refusal of the
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { sharedValidator } from '../testing/shared-validator.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { TOKEN_SCOPE } from '../../contracts/generated/vocabulary.ts';
import { AUTHORIZATION_CODE_TTL_MS, AUTHORIZATION_REQUEST_TTL_MS, AuthorizationStore, DEVICE_CODE_GRANT, RegistrationWindow, normalizeUserCode } from './oauth.ts';
import { disableBot, setBotProfile } from './personal-bot.ts';
import { testConsoleCredentials, createTestServer, type TestServer, type TestUser } from './testing.ts';

const BOT_FIXTURE = { name: '合成机器人', protocol: 'openai', endpoint: 'http://127.0.0.1:1234', model: 'demo', key: 'fixture-bot-secret' } as const;

let server: TestServer;
let clock = Date.parse('2026-11-01T09:00:00.000Z');
let counter = 0;

before(async () => {
  server = await createTestServer({ now: () => new Date(clock) });
  await setBotProfile(server.records.vault, BOT_FIXTURE);
});
after(async () => {
  await server?.close();
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function send(path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port: server.port, path, method: options.method ?? 'GET', headers: { host: `127.0.0.1:${server.port}`, ...options.headers }, setHost: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (options.body !== undefined) req.write(options.body);
    req.end();
  });
}

const origin = (): string => `http://127.0.0.1:${server.port}`;
const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString();
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };
const valueOf = (header: string | undefined): string => (header ?? '').split(';')[0].split('=').slice(1).join('=');
const cookieOf = (reply: Reply, name: string): string | undefined => ([] as string[]).concat(reply.headers['set-cookie'] ?? []).find((value) => value.startsWith(`${name}=`));
const csrfOf = (body: string): string => /name="csrf" value="([^"]+)"/.exec(body)![1];
/** The approval of a confirm page: its CSRF token and the account the page names. */
const approval = (body: string): Record<string, string> => ({ csrf: csrfOf(body), step: 'decide', decision: 'approve', account: /name="account" value="([^"]+)"/.exec(body)![1] });
const pathOf = (location: string | string[] | undefined): string => new URL(String(location), origin()).pathname;

async function member(): Promise<TestUser> {
  counter += 1;
  return server.createUser(`授权成员${counter}`);
}

/** Signs in; with `next`, as a browser the page at `next` sent to sign in, which the sign-in leads back to. */
async function signIn(token: string, next?: string): Promise<string> {
  const page = await send(next === undefined ? '/console/login' : `/console/login?next=${encodeURIComponent(next)}`);
  const reply = await send('/console/login', {
    method: 'POST',
    headers: { ...FORM, cookie: `circle_hub_login=${valueOf(cookieOf(page, 'circle_hub_login'))}`, origin: origin() },
    body: form({ ...testConsoleCredentials(token), csrf: csrfOf(page.body), ...(next === undefined ? {} : { next }) }),
  });
  assert.equal(reply.status, 303, reply.body);
  if (next !== undefined) assert.equal(reply.headers.location, next);
  return `circle_hub_session=${valueOf(cookieOf(reply, 'circle_hub_session'))}`;
}
const toSignIn = (path: string): string => `/console/login?next=${encodeURIComponent(path)}`;
const unescapeHtml = (text: string): string => text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
/** The page a form of the console leads back to: its hidden field `next`, which a browser posts with the form. */
const nextOf = (body: string): string | undefined => {
  const found = /<input type="hidden" name="next" value="([^"]*)">/.exec(body);
  return found === null ? undefined : unescapeHtml(found[1]);
};
/** The first link to the sign-in a page offers, as the browser follows it. */
const signInLinkOf = (body: string): string => unescapeHtml(/href="(\/console\/login[^"]*)"/.exec(body)![1]);
/** Posts the sign-in form of `page` (the sign-in page, or the refusal that shows it again) as a browser does: its own nonce, its own `next`. */
function postSignIn(page: Reply, username: string, password: string): Promise<Reply> {
  const next = nextOf(page.body);
  return send('/console/login', {
    method: 'POST',
    headers: { ...FORM, cookie: `circle_hub_login=${valueOf(cookieOf(page, 'circle_hub_login'))}`, origin: origin() },
    body: form({ username, password, csrf: csrfOf(page.body), ...(next === undefined ? {} : { next }) }),
  });
}
/** Posts the password form of `page` for a browser holding `session`: its own CSRF token, its own `next`. */
function postPassword(page: Reply, session: string, fields: { current: string; password: string; confirm: string }): Promise<Reply> {
  const next = nextOf(page.body);
  return send('/console/password', {
    method: 'POST',
    headers: { ...FORM, cookie: session, origin: origin() },
    body: form({ ...fields, csrf: csrfOf(page.body), ...(next === undefined ? {} : { next }) }),
  });
}
const boundOf = (cookie: string): string => cookie.split('; ').find((part) => part.startsWith('circle_hub_authorize='))!;

async function register(redirect = 'http://127.0.0.1:43123/callback', name = 'MacBook 上的 Circle'): Promise<string> {
  const reply = await send('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) });
  assert.equal(reply.status, 201, reply.body);
  return JSON.parse(reply.body).client_id as string;
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizeUrl(client: string, challenge: string, extra: Record<string, string> = {}, redirect = 'http://127.0.0.1:43123/callback'): string {
  return `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'st-1', resource: `${origin()}/mcp`, ...extra })}`;
}

/**
 * Opens the authorization page of `url` as a browser with `session` (a console session cookie, or none): the console
 * path, the page, and the browser's cookies from then on (the session and the request's own cookie).
 */
async function openPage(url: string, session = ''): Promise<{ path: string; page: Reply; cookie: string }> {
  const start = await send(url, { headers: session ? { cookie: session } : {} });
  assert.equal(start.status, 303, start.body);
  const path = pathOf(start.headers.location);
  assert.match(path, /^\/console\/authorize\/[A-Za-z0-9_-]{43}$/);
  const bound = cookieOf(start, 'circle_hub_authorize');
  assert.match(bound ?? '', new RegExp(`^circle_hub_authorize=[A-Za-z0-9_-]{43}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=600$`));
  const cookie = [session, `circle_hub_authorize=${valueOf(bound)}`].filter(Boolean).join('; ');
  return { path, page: await send(path, { headers: { cookie } }), cookie };
}

async function post(path: string, fields: Record<string, string>, cookie = ''): Promise<Reply> {
  return send(path, { method: 'POST', headers: { ...FORM, origin: origin(), ...(cookie ? { cookie } : {}) }, body: form(fields) });
}

/** A browser without a session is sent to sign in, comes back to the request and approves; the redirect to the client with its code. */
async function approveAfterSignIn(url: string, token: string): Promise<URL> {
  const { path, page, cookie } = await openPage(url);
  assert.equal(page.status, 303, page.body);
  assert.equal(page.headers.location, toSignIn(path));
  const signedIn = `${await signIn(token, path)}; ${cookie}`;
  const confirm = await send(path, { headers: { cookie: signedIn } });
  assert.match(confirm.body, /的身份允许/);
  assert.doesNotMatch(confirm.body, /邀请码/);
  const approved = await post(path, approval(confirm.body), signedIn);
  assert.equal(approved.status, 303, approved.body);
  return new URL(String(approved.headers.location));
}

/** A signed-in browser approves a new request of `client`; the code. */
async function approvedCode(client: string, challenge: string, session: string): Promise<string> {
  const { path, page, cookie } = await openPage(authorizeUrl(client, challenge), session);
  const approved = await post(path, approval(page.body), cookie);
  assert.equal(approved.status, 303, approved.body);
  return new URL(String(approved.headers.location)).searchParams.get('code')!;
}

async function exchange(fields: Record<string, string>): Promise<Reply> {
  return send('/oauth/token', { method: 'POST', headers: FORM, body: form(fields) });
}

/**
 * A new member (initial password) walks from `link`, the page a browser was sent away from, to the page again: the sign-in
 * with two wrong passwords, the forced change with a refused and a mismatching new password, the sign-out the change is, and
 * a second sign-in that first mistypes the old password. Every form is the one the page before it showed, so `link` is
 * checked wherever a browser would keep it; the session cookie of the second sign-in, whose reply leads to `link`.
 */
async function signInThroughForcedChange(name: string, initial: string, changed: string, link: string): Promise<string> {
  assert.equal((await send(link)).headers.location, toSignIn(link), 'a browser without a session is sent to sign in');
  let page = await send(toSignIn(link));
  assert.equal(nextOf(page.body), link, 'the sign-in page carries the page to return to');
  for (const wrong of ['synthetic-wrong-one', 'synthetic-wrong-two']) {
    const refused = await postSignIn(page, name, wrong);
    assert.equal(refused.status, 401, refused.body);
    assert.equal(nextOf(refused.body), link, 'a wrong password shows the sign-in again with the page to return to');
    page = refused;
  }
  const first = await postSignIn(page, name, initial);
  const change = `/console/password?next=${encodeURIComponent(link)}`;
  assert.equal(first.headers.location, change, 'the initial password leads to its change before anything else');
  const forced = `circle_hub_session=${valueOf(cookieOf(first, 'circle_hub_session'))}`;
  let passwordPage = await send(change, { headers: { cookie: forced } });
  assert.equal(nextOf(passwordPage.body), link, 'the password page carries the page to return to');
  for (const [password, confirm, problem] of [['aaaaaaaaaaaa', 'aaaaaaaaaaaa', /同一个字符/], [changed, `${changed}-other`, /两次输入的新密码不一致/]] as const) {
    const refused = await postPassword(passwordPage, forced, { current: initial, password, confirm });
    assert.equal(refused.status, 400, refused.body);
    assert.match(refused.body, problem);
    assert.equal(nextOf(refused.body), link, 'a refused new password shows the form again with the page to return to');
    passwordPage = refused;
  }
  const done = await postPassword(passwordPage, forced, { current: initial, password: changed, confirm: changed });
  assert.equal(done.status, 200, done.body);
  assert.match(done.body, /密码已修改，请用新密码重新登录/);
  assert.equal(valueOf(cookieOf(done, 'circle_hub_session')), '', 'the change signs the browser out');
  assert.equal(signInLinkOf(done.body), toSignIn(link), 'the link to sign in again leads back to the page');
  let again = await send(signInLinkOf(done.body));
  assert.equal(nextOf(again.body), link, 'the sign-in page the link opens carries the page to return to');
  const stale = await postSignIn(again, name, initial);
  assert.equal(stale.status, 401, 'the initial password no longer signs in');
  assert.equal(nextOf(stale.body), link, 'the old password shows the sign-in again with the page to return to');
  again = stale;
  const signed = await postSignIn(again, name, changed);
  assert.equal(signed.status, 303, signed.body);
  assert.equal(signed.headers.location, link, 'the sign-in with the new password leads to the page that was asked for');
  return `circle_hub_session=${valueOf(cookieOf(signed, 'circle_hub_session'))}`;
}

class ScriptedProvider implements OAuthClientProvider {
  readonly redirectUrl = 'http://127.0.0.1:43123/callback';
  readonly clientMetadata: OAuthClientMetadata = { client_name: 'MacBook 上的 Circle', redirect_uris: [this.redirectUrl], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
  information: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier = '';
  authorization: URL | null = null;
  state(): string {
    return 'sdk-state';
  }
  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.information;
  }
  saveClientInformation(information: OAuthClientInformationMixed): void {
    this.information = information;
  }
  tokens(): OAuthTokens | undefined {
    return this.saved;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.saved = tokens;
  }
  redirectToAuthorization(url: URL): void {
    this.authorization = url;
  }
  saveCodeVerifier(verifier: string): void {
    this.verifier = verifier;
  }
  codeVerifier(): string {
    return this.verifier;
  }
}

describe('the MCP standard authorization', () => {
  test('the metadata names this Hub as the resource /mcp and as its authorization server', async () => {
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const reply = await send(path);
      assert.equal(reply.status, 200);
      assert.deepEqual(JSON.parse(reply.body), { resource: `${origin()}/mcp`, authorization_servers: [origin()], bearer_methods_supported: ['header'], resource_name: 'circle-hub' });
    }
    const server_ = JSON.parse((await send('/.well-known/oauth-authorization-server')).body);
    assert.equal(server_.issuer, origin());
    assert.equal(server_.authorization_endpoint, `${origin()}/oauth/authorize`);
    assert.equal('scopes_supported' in server_, false);
    assert.deepEqual(server_.code_challenge_methods_supported, ['S256']);
    assert.deepEqual(server_.grant_types_supported, ['authorization_code', 'urn:ietf:params:oauth:grant-type:device_code']);
    assert.equal(server_.device_authorization_endpoint, `${origin()}/oauth/device_authorization`);
    assert.deepEqual(server_.token_endpoint_auth_methods_supported, ['none']);
    assert.equal((await send('/.well-known/oauth-authorization-server', { method: 'POST', body: '' })).status, 405);
  });

  test('the SDK client registers, the browser signs in and approves, and the client calls tools with the token it got', async () => {
    const user = await member();
    const provider = new ScriptedProvider();
    const first = new Client({ name: 'scripted-circle', version: '1.0.0' }, sharedValidator);
    await assert.rejects(first.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl), { authProvider: provider })), UnauthorizedError);
    assert.ok(provider.information?.client_id.startsWith('cli_'), 'the SDK registered dynamically');
    const authorization = provider.authorization!;
    assert.equal(authorization.origin, origin());
    assert.equal(authorization.searchParams.get('resource'), `${origin()}/mcp`);

    const redirect = await approveAfterSignIn(`${authorization.pathname}${authorization.search}`, user.token);
    assert.equal(`${redirect.origin}${redirect.pathname}`, provider.redirectUrl);
    assert.equal(redirect.searchParams.get('state'), 'sdk-state');
    assert.equal(redirect.searchParams.get('iss'), origin());
    const code = redirect.searchParams.get('code')!;

    const transport = new StreamableHTTPClientTransport(new URL(server.mcpUrl), { authProvider: provider });
    await transport.finishAuth(code);
    assert.equal(provider.saved?.token_type, 'Bearer');
    assert.equal(provider.saved?.refresh_token, undefined, 'no refresh token: the access token is revocable instead');
    const client = new Client({ name: 'scripted-circle', version: '1.0.0' }, sharedValidator);
    await client.connect(new StreamableHTTPClientTransport(new URL(server.mcpUrl), { authProvider: provider }));
    const tools = await client.listTools();
    assert.equal(tools.tools.length, 6);
    await client.close();

    const [token] = await server.records.principals.tokens(user.user.id).then((all) => all.filter((t) => t.client !== null));
    assert.equal(token.client, provider.information!.client_id);
    assert.equal(token.label, 'MacBook 上的 Circle');
    assert.notEqual(token.last_used_at, null);

    // The code was used; presented again it is refused and the token it gave is revoked (RFC 6749 4.1.2).
    const again = await exchange({ grant_type: 'authorization_code', code, client_id: provider.information!.client_id, redirect_uri: provider.redirectUrl, code_verifier: provider.verifier });
    assert.equal(again.status, 400);
    assert.equal(JSON.parse(again.body).error, 'invalid_grant');
    assert.equal(await server.records.principals.authenticate(`Bearer ${provider.saved!.access_token}`), null);
  });

  test('a browser signed in to the console approves for its own account', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();
    const { verifier, challenge } = pkce();
    const { path, page, cookie } = await openPage(authorizeUrl(client, challenge), session);
    assert.equal(page.status, 200);
    assert.match(page.body, new RegExp(`以 <b data-evidence>${user.user.name}</b>`));
    assert.match(String(page.headers['content-security-policy']), /form-action 'self' http:\/\/127\.0\.0\.1:43123(;|$)/);
    assert.doesNotMatch(page.body, /邀请码|以其他账号连接/);
    assert.doesNotMatch(page.body, /回调地址不在这台电脑上/, 'a loopback redirect stays on this machine');
    // A redirect URI on another host is named as such before anyone approves.
    const remote = await register('https://192.0.2.30/callback', '远程服务');
    const away = await openPage(authorizeUrl(remote, challenge, {}, 'https://192.0.2.30/callback'), session);
    assert.match(away.page.body, /回调地址不在这台电脑上。<\/b>确认后，连接码发送到 https:\/\/192\.0\.2\.30/);
    const approved = await post(path, approval(page.body), cookie);
    const redirect = new URL(String(approved.headers.location));
    const reply = await exchange({ grant_type: 'authorization_code', code: redirect.searchParams.get('code')!, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: verifier, resource: `${origin()}/mcp` });
    assert.equal(reply.status, 200, reply.body);
    assert.equal(reply.headers['cache-control'], 'no-store');
    const issued = JSON.parse(reply.body);
    assert.deepEqual(await server.records.principals.authenticate(`Bearer ${issued.access_token}`), user.principal);
    // The browser comes back to the page: it says the request ended.
    assert.match((await send(path, { headers: { cookie } })).body, /已允许/);

    // RFC 7009: the holder revokes the token; the Hub then refuses it.
    const revoked = await send('/oauth/revoke', { method: 'POST', headers: FORM, body: form({ token: issued.access_token }) });
    assert.equal(revoked.status, 200);
    assert.equal(await server.records.principals.authenticate(`Bearer ${issued.access_token}`), null);
    assert.equal((await send('/oauth/revoke', { method: 'POST', headers: FORM, body: form({ token: 'unknown' }) })).status, 200, 'an unknown token is answered the same way');
  });

  test('a request the endpoint refuses gets a page and never a redirect to a URI the client chose; refusing on the page goes back', async () => {
    const client = await register();
    const { challenge } = pkce();
    const refusals: [Record<string, string>, string, RegExp][] = [
      [{ client_id: 'cli_00000000000000000000000000' }, 'http://127.0.0.1:43123/callback', /客户端未在本 Hub 登记/],
      [{}, 'http://127.0.0.1:43123/other', /回调地址/],
      [{ code_challenge_method: 'plain' }, 'http://127.0.0.1:43123/callback', /PKCE/],
      [{ code_challenge: 'short' }, 'http://127.0.0.1:43123/callback', /PKCE/],
      [{ response_type: 'token' }, 'http://127.0.0.1:43123/callback', /response_type=code/],
      [{ resource: 'http://192.0.2.10/mcp' }, 'http://127.0.0.1:43123/callback', /访问范围/],
    ];
    for (const [extra, redirect, message] of refusals) {
      const reply = await send(authorizeUrl(client, challenge, extra, redirect));
      assert.equal(reply.status, 400, JSON.stringify(extra));
      assert.equal(reply.headers.location, undefined, 'no open redirector (RFC 9700 4.11)');
      assert.match(reply.body, message);
    }

    // A loopback redirect URI matches whatever port the client listens on this time (RFC 8252 7.3).
    const moved = await send(authorizeUrl(client, challenge, {}, 'http://127.0.0.1:50000/callback'));
    assert.equal(moved.status, 303);
    assert.match(pathOf(moved.headers.location), /^\/console\/authorize\//);

    // Refusing on the page, after the person saw the client and its redirect URI, sends access_denied back.
    const { path, page, cookie } = await openPage(authorizeUrl(client, challenge), await signIn((await member()).token));
    const denied = await post(path, { csrf: csrfOf(page.body), step: 'decide', decision: 'deny' }, cookie);
    const location = new URL(String(denied.headers.location));
    assert.equal(location.searchParams.get('error'), 'access_denied');
    assert.equal(location.searchParams.get('state'), 'st-1');
    assert.equal(location.searchParams.get('iss'), origin());
  });

  test('a request belongs to the browser that opened it: another browser can neither see nor finish it', async () => {
    const victim = await member();
    const client = await register();
    const { challenge } = pkce();
    // Whoever opens a request holds its cookie; a browser sent a link to that request does not.
    const { path, page, cookie } = await openPage(authorizeUrl(client, challenge), await signIn(victim.token));
    const unsigned = await send(path);
    assert.equal(unsigned.status, 303);
    assert.equal(unsigned.headers.location, toSignIn(path), 'a browser without a session is sent to sign in');
    const elsewhere = await signIn((await member()).token);
    const seen = await send(path, { headers: { cookie: elsewhere } });
    assert.equal(seen.status, 410);
    assert.ok(!seen.body.includes('MacBook') && !seen.body.includes(client), 'nothing of the request is shown to another browser');
    assert.equal((await post(path, approval(page.body), elsewhere)).status, 410, 'an approval cannot be posted into a request another browser opened');
    const other = await openPage(authorizeUrl(client, challenge), elsewhere);
    assert.equal((await send(path, { headers: { cookie: other.cookie } })).status, 410, 'the cookie of another request does not open this one');
    assert.equal((await post(path, approval(page.body), cookie)).status, 303, 'only the browser that opened it approves');
  });

  test('registration accepts public clients with https, loopback http or private-use redirect URIs only', async () => {
    const attempt = (body: unknown, type = 'application/json') => send('/oauth/register', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    for (const uri of ['http://192.0.2.10/callback', 'javascript:alert(1)', 'https://192.0.2.10/cb#x', 'https://user:pw@192.0.2.10/cb', 'not a uri']) {
      const reply = await attempt({ redirect_uris: [uri] });
      assert.equal(reply.status, 400, uri);
      assert.equal(JSON.parse(reply.body).error, 'invalid_redirect_uri', uri);
    }
    // RFC 7591 3.2.1: what the Hub does not support is replaced, not refused: a client asking for a secret is public.
    const confidential = JSON.parse((await attempt({ redirect_uris: ['https://192.0.2.10/cb'], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token', 'client_credentials'] })).body);
    assert.equal(confidential.token_endpoint_auth_method, 'none');
    assert.equal(confidential.client_secret, undefined);
    assert.deepEqual(confidential.grant_types, ['authorization_code']);
    assert.equal(JSON.parse((await attempt({ redirect_uris: ['https://192.0.2.10/cb'], grant_types: ['client_credentials'] })).body).error, 'invalid_client_metadata', 'a client that cannot use the authorization code is refused');
    // Stored, shown and matched as sent, so a redirect URI is what a URL parser writes, and an https host is a plain name.
    for (const uri of ['https://192.0.2.10/c\u0000b', ' https://192.0.2.10/cb', 'https://192.0.2.10/c\tb', 'https://HUB.example/cb', 'https://a;b.example/cb', 'https://a,b.example/cb']) {
      const reply = await attempt({ redirect_uris: [uri] });
      assert.equal(reply.status, 400, JSON.stringify(uri));
      assert.equal(JSON.parse(reply.body).error, 'invalid_redirect_uri', JSON.stringify(uri));
    }
    assert.equal(JSON.parse((await attempt('[]')).body).error, 'invalid_client_metadata');
    assert.equal(JSON.parse((await attempt('redirect_uris=x', 'application/x-www-form-urlencoded')).body).error, 'invalid_client_metadata');
    for (const uri of ['ms-msdt:/id', 'search-ms:query=x', 'tel:1', 'intent://x', 'cursor://anysphere/callback']) {
      assert.equal(JSON.parse((await attempt({ redirect_uris: [uri] })).body).error, 'invalid_redirect_uri', `${uri}: a private-use scheme is a reversed domain name`);
    }
    for (const uri of ['https://192.0.2.10/cb', 'http://[::1]:8080/cb', 'http://localhost/cb', 'com.example.circle:/callback']) assert.equal((await attempt({ redirect_uris: [uri] })).status, 201, uri);
    const spoofed = JSON.parse((await attempt({ redirect_uris: ['http://127.0.0.1/cb'], client_name: 'Circle\u202e\u0007 上的设备' })).body);
    assert.equal(spoofed.client_name, 'Circle 上的设备', 'control and format characters are dropped from a self-chosen name');
    const unnamed = JSON.parse((await attempt({ redirect_uris: ['http://127.0.0.1/cb'] })).body);
    assert.equal(unnamed.client_name, '未命名的客户端');
    assert.deepEqual(unnamed.grant_types, ['authorization_code']);
  });

  test('the token endpoint refuses a wrong verifier, redirect URI, client or resource, and an expired code', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();
    const other = await register();
    const codeFor = (challenge: string): Promise<string> => approvedCode(client, challenge, session);
    const base = { grant_type: 'authorization_code', client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback' };
    const cases: [Record<string, string>, string][] = [
      [{ code_verifier: 'x'.repeat(43) }, 'invalid_grant'],
      [{ redirect_uri: 'http://127.0.0.1:43123/elsewhere' }, 'invalid_grant'],
      [{ client_id: other }, 'invalid_grant'],
      [{ resource: 'http://192.0.2.10/mcp' }, 'invalid_target'],
    ];
    for (const [change, error] of cases) {
      const { verifier, challenge } = pkce();
      const reply = await exchange({ ...base, code: await codeFor(challenge), code_verifier: verifier, ...change });
      assert.equal(reply.status, 400, JSON.stringify(change));
      assert.equal(JSON.parse(reply.body).error, error, JSON.stringify(change));
    }
    assert.equal((await exchange({ ...base, client_id: 'cli_00000000000000000000000000', code: 'x', code_verifier: 'x' })).status, 401);
    assert.equal(JSON.parse((await exchange({ ...base, grant_type: 'refresh_token', refresh_token: 'x' })).body).error, 'unsupported_grant_type');
    assert.equal(JSON.parse((await send('/oauth/token', { method: 'POST', headers: FORM, body: 'grant_type=authorization_code&grant_type=authorization_code' })).body).error, 'invalid_request');
    const { verifier, challenge } = pkce();
    const late = await codeFor(challenge);
    clock += AUTHORIZATION_CODE_TTL_MS;
    assert.equal(JSON.parse((await exchange({ ...base, code: late, code_verifier: verifier })).body).error, 'invalid_grant');
  });

  test('an authorization request ends after its lifetime; a forged or foreign form, or an invitation step, is refused', async () => {
    const session = await signIn((await member()).token);
    const client = await register();
    const { challenge } = pkce();
    const { path, cookie } = await openPage(authorizeUrl(client, challenge), session);
    clock += AUTHORIZATION_REQUEST_TTL_MS;
    const expired = await send(path, { headers: { cookie } });
    assert.equal(expired.status, 410);
    assert.match(expired.body, /连接请求已过期/);

    const other = await openPage(authorizeUrl(client, challenge), session);
    assert.equal((await post(other.path, { ...approval(other.page.body), csrf: 'forged' }, other.cookie)).status, 403);
    const foreign = await send(other.path, { method: 'POST', headers: { ...FORM, origin: 'http://192.0.2.20', cookie: other.cookie }, body: form(approval(other.page.body)) });
    assert.equal(foreign.status, 403);
    const invitation = await post(other.path, { csrf: csrfOf(other.page.body), step: 'identity', code: 'AAAA-BBBB-CCCC' }, other.cookie);
    assert.equal(invitation.status, 400, 'the page has no invitation step');
    assert.match(invitation.body, /请求不正确/);
    assert.equal((await post(other.path, approval(other.page.body), other.cookie)).status, 303, 'the request is still open');
  });
});

describe('code replay and request floods', () => {
  test('a code presented again while its first exchange is under way leaves no live token', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();
    for (let i = 0; i < 10; i++) {
      const { verifier, challenge } = pkce();
      const code = await approvedCode(client, challenge, session);
      const fields = { grant_type: 'authorization_code', code, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: verifier };
      const replies = await Promise.all([exchange(fields), exchange({ ...fields, code_verifier: 'y'.repeat(43) })]);
      assert.equal(replies[1].status, 400);
      for (const reply of replies.filter((r) => r.status === 200)) {
        assert.equal(await server.records.principals.authenticate(`Bearer ${JSON.parse(reply.body).access_token}`), null, 'the replay revoked the token the code gave');
      }
    }
  });

  test('a code replayed after its account was disabled is refused and its token stays revoked when the account returns', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();
    const { verifier, challenge } = pkce();
    const fields = { grant_type: 'authorization_code', code: await approvedCode(client, challenge, session), client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: verifier };
    const first = await exchange(fields);
    assert.equal(first.status, 200, first.body);
    await server.records.principals.setDisabled(server.admin.principal, user.user.id, true);
    const replay = await exchange(fields);
    assert.equal(replay.status, 400, replay.body);
    assert.equal(JSON.parse(replay.body).error, 'invalid_grant');
    await server.records.principals.setDisabled(server.admin.principal, user.user.id, false);
    assert.equal(await server.records.principals.authenticate(`Bearer ${JSON.parse(first.body).access_token}`), null);
  });

  test('a flood of requests never evicts a request another client opened; one client keeps at most ten open', async () => {
    const victim = await register();
    const flooder = await register('http://127.0.0.1:43123/callback', 'flood');
    const { challenge } = pkce();
    const session = await signIn((await member()).token);
    const { path, cookie } = await openPage(authorizeUrl(victim, challenge), session);
    for (let i = 0; i < 1000; i++) await send(authorizeUrl(flooder, challenge));
    assert.equal((await send(path, { headers: { cookie } })).status, 200, 'the victim\'s request is still open');
    const own = [];
    for (let i = 0; i < 11; i++) own.push(await openPage(authorizeUrl(victim, challenge), session));
    assert.equal((await send(path, { headers: { cookie } })).status, 410, 'the eleventh request of a client ends its oldest');
    assert.equal((await send(own[10].path, { headers: { cookie: own[10].cookie } })).status, 200);
  });
});

describe('decisions, names and limits', () => {
  test('a double submit of the approval gets the same redirect, and one token comes of it', async () => {
    const user = await member();
    const client = await register();
    const { verifier, challenge } = pkce();
    const { path, page, cookie } = await openPage(authorizeUrl(client, challenge), await signIn(user.token));
    const fields = approval(page.body);
    const [first, second] = await Promise.all([post(path, fields, cookie), post(path, fields, cookie)]);
    assert.equal(first.status, 303, first.body);
    assert.equal(second.status, 303, second.body);
    assert.equal(first.headers.location, second.headers.location, 'the browser keeps whichever answer it shows: both carry the code');
    const code = new URL(String(first.headers.location)).searchParams.get('code')!;
    const exchanged = await exchange({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: verifier });
    assert.equal(exchanged.status, 200, exchanged.body);
    assert.equal((await server.records.principals.tokens(user.user.id)).filter((token) => token.client === client).length, 1);
  });

  test('the approval names the account the page showed; another account signed in meanwhile is refused', async () => {
    const first = await member();
    const second = await member();
    const client = await register();
    const { challenge } = pkce();
    const opened = await openPage(authorizeUrl(client, challenge), await signIn(first.token));
    const fields = approval(opened.page.body);
    assert.equal(fields.account, first.user.id);
    // The same browser signs in as someone else in another tab; the old page is submitted.
    const switched = `${await signIn(second.token)}; ${boundOf(opened.cookie)}`;
    const refused = await post(opened.path, fields, switched);
    assert.equal(refused.status, 409);
    assert.match(refused.body, new RegExp(`以 <b data-evidence>${second.user.name}</b>`), 'the page now names the account that is signed in');
    const approved = await post(opened.path, approval(refused.body), switched);
    assert.equal(approved.status, 303);
  });

  test('a client name of astral characters still gets its token, and a request without redirect_uri needs none at the token', async () => {
    const name = '\u{1F600}'.repeat(100);
    const reply = await send('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: name, redirect_uris: ['http://127.0.0.1:43123/callback'] }) });
    const client = JSON.parse(reply.body).client_id as string;
    const user = await member();
    const session = await signIn(user.token);
    const { verifier, challenge } = pkce();
    // The request leaves out redirect_uri (the client has one), so the token request may leave it out too.
    const url = `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client, code_challenge: challenge, code_challenge_method: 'S256', state: 's' })}`;
    const { path, page, cookie } = await openPage(url, session);
    const approved = await post(path, approval(page.body), cookie);
    const code = new URL(String(approved.headers.location)).searchParams.get('code')!;
    const exchanged = await exchange({ grant_type: 'authorization_code', code, client_id: client, code_verifier: verifier });
    assert.equal(exchanged.status, 200, exchanged.body);
    const [token] = (await server.records.principals.tokens(user.user.id)).filter((t) => t.client === client);
    assert.equal(token.label, name, 'a hundred characters, counted as code points');
  });

  test('a private-use redirect is said to go to the app that handles its scheme on this machine', async () => {
    const client = await register('com.example.circle:/callback');
    const { challenge } = pkce();
    const { page } = await openPage(authorizeUrl(client, challenge, {}, 'com.example.circle:/callback'), await signIn((await member()).token));
    assert.match(page.body, /连接码交给这台电脑上处理 com\.example\.circle: 链接的应用/);
    assert.doesNotMatch(page.body, /回调地址不在这台电脑上/);
  });

  test('one sender registers at most twenty clients in ten minutes and holds at most a hundred open requests', () => {
    let now = 0;
    const window = new RegistrationWindow(() => now);
    for (let i = 0; i < 20; i++) assert.equal(window.take('192.0.2.1'), true);
    assert.equal(window.take('192.0.2.1'), false);
    assert.equal(window.take('192.0.2.2'), true, 'another sender is not affected');
    now += 10 * 60 * 1000;
    assert.equal(window.take('192.0.2.1'), true, 'the window moves on');

    const store = new AuthorizationStore(() => 0);
    const opened = (client: string, peer: string) => store.open({ client: { id: client, name: client }, redirectUri: 'http://127.0.0.1/cb', redirectSent: true, device: null, state: null, challenge: 'c'.repeat(43), peer, resource: 'http://127.0.0.1/mcp', issuer: 'http://127.0.0.1', secure: false })!;
    const victim = opened('cli_victim', '192.0.2.9');
    const flood = [];
    for (let i = 0; i < 101; i++) flood.push(opened(`cli_${i}`, '192.0.2.1'));
    assert.equal(store.get(flood[0].id), null, 'the sender\'s hundred-and-first request ends its oldest');
    assert.notEqual(store.get(flood[100].id), null);
    assert.notEqual(store.get(victim.id), null, 'another sender\'s request stays');
  });
});

describe('console sign-in return path', () => {
  test('a page without a session sends the browser to sign in and back', async () => {
    const user = await member();
    const away = await send('/console/runs?phase=completed');
    assert.equal(away.status, 303);
    assert.equal(away.headers.location, `/console/login?next=${encodeURIComponent('/console/runs?phase=completed')}`);
    const page = await send(String(away.headers.location));
    assert.match(page.body, /name="next" value="\/console\/runs\?phase=completed"/);
    const reply = await send('/console/login', {
      method: 'POST',
      headers: { ...FORM, cookie: `circle_hub_login=${valueOf(cookieOf(page, 'circle_hub_login'))}`, origin: origin() },
      body: form({ ...testConsoleCredentials(user.token), csrf: csrfOf(page.body), next: '/console/runs?phase=completed' }),
    });
    assert.equal(reply.headers.location, '/console/runs?phase=completed');
  });

  test('a new member of an authorization-code request keeps the way back to its confirm page through the forced change', async () => {
    counter += 1;
    const initial = 'synthetic-initial-password', changed = 'synthetic-changed-password';
    const user = await server.records.principals.createUser(server.admin.principal, `授权新成员${counter}`, 'user', { password: initial, mustChange: true });
    const client = await register();
    const { verifier, challenge } = pkce();
    const { path, page, cookie } = await openPage(authorizeUrl(client, challenge));
    assert.equal(page.headers.location, toSignIn(path));
    const session = `${await signInThroughForcedChange(user.name, initial, changed, path)}; ${cookie}`;
    const confirm = await send(path, { headers: { cookie: session } });
    assert.equal(confirm.status, 200, confirm.body);
    assert.match(confirm.body, new RegExp(`以 <b data-evidence>${user.name}</b>`));
    const approved = await post(path, approval(confirm.body), session);
    assert.equal(approved.status, 303, approved.body);
    const code = new URL(String(approved.headers.location)).searchParams.get('code')!;
    const issued = await exchange({ grant_type: 'authorization_code', code, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: verifier });
    assert.equal(issued.status, 200, issued.body);
    assert.equal((await server.records.principals.authenticate(`Bearer ${JSON.parse(issued.body).access_token}`))?.id, user.id);
  });

  test('a sign-in form that expired still leads back to the page, and so does a password form', async () => {
    const link = '/console/device?user_code=BCDF-GHJK';
    const page = await send(toSignIn(link));
    clock += 15 * 60 * 1000;
    const expired = await postSignIn(page, '授权成员甲', 'synthetic-password');
    assert.equal(expired.status, 403);
    assert.match(expired.body, /表单已过期/);
    assert.equal(signInLinkOf(expired.body), toSignIn(link), 'the link to sign in again carries the page that was asked for');

    const initial = 'synthetic-initial-password';
    counter += 1;
    const user = await server.records.principals.createUser(server.admin.principal, `授权新成员${counter}`, 'user', { password: initial, mustChange: true });
    const fresh = await send(toSignIn(link));
    const first = await postSignIn(fresh, user.name, initial);
    const forced = `circle_hub_session=${valueOf(cookieOf(first, 'circle_hub_session'))}`;
    const passwordPage = await send(String(first.headers.location), { headers: { cookie: forced } });
    const forged = await send('/console/password', { method: 'POST', headers: { ...FORM, cookie: forced, origin: origin() }, body: form({ csrf: 'forged', current: initial, password: 'synthetic-changed-password', confirm: 'synthetic-changed-password', next: nextOf(passwordPage.body)! }) });
    assert.equal(forged.status, 403);
    assert.equal(signInLinkOf(forged.body), toSignIn(link), 'a password form that is refused leads back to the page too');
  });

  test('the password page without a session sends the browser to sign in and back to the page it was for', async () => {
    const link = '/console/authorize/synthetic-request';
    const shown = await send(`/console/password?next=${encodeURIComponent(link)}`);
    assert.equal(shown.status, 303);
    assert.equal(shown.headers.location, toSignIn(link));
    const posted = await send('/console/password', { method: 'POST', headers: { ...FORM, origin: origin() }, body: form({ csrf: 'none', current: 'x', password: 'y', confirm: 'y', next: link }) });
    assert.equal(posted.status, 303);
    assert.equal(posted.headers.location, toSignIn(link));
    assert.equal((await send('/console/password')).headers.location, '/console/login', 'no page to return to is no next');
  });

  test('a retired one-time login path and its JSON twin are absent', async () => {
    assert.equal((await send(`/console/login/${'x'.repeat(43)}`)).status, 404);
    const user = await member();
    assert.equal((await send('/console/api/login-links', {
      method: 'POST',
      headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' },
      body: '{}',
    })).status, 405);
    assert.equal((await send('/console/api/login-links', { headers: { cookie: await signIn(user.token) } })).status, 404);
  });
});

interface DeviceCodes { device_code: string; user_code: string; verification_uri: string; verification_uri_complete: string; expires_in: number; interval: number }
async function deviceCodes(client: string, extra: Record<string, string> = {}): Promise<DeviceCodes> {
  const reply = await send('/oauth/device_authorization', { method: 'POST', headers: FORM, body: form({ client_id: client, ...extra }) });
  assert.equal(reply.status, 200, reply.body);
  assert.equal(reply.headers['cache-control'], 'no-store');
  return JSON.parse(reply.body) as DeviceCodes;
}
const poll = (client: string, deviceCode: string, extra: Record<string, string> = {}): Promise<Reply> => exchange({ grant_type: DEVICE_CODE_GRANT, device_code: deviceCode, client_id: client, ...extra });
const errorOf = (reply: Reply): string => JSON.parse(reply.body).error as string;
/** Types `typed` on the device page as a browser signed in with `session` (a console session cookie). */
async function typeCodeAs(typed: string, session: string): Promise<Reply> {
  const pageReply = await send(`/console/device?user_code=${encodeURIComponent(typed)}`, { headers: { cookie: session } });
  assert.equal(pageReply.status, 200, pageReply.body);
  const nonce = cookieOf(pageReply, 'circle_hub_device');
  assert.match(nonce ?? '', /^circle_hub_device=[A-Za-z0-9_-]{43}; Path=\/console\/device; HttpOnly; SameSite=Strict; Max-Age=900$/);
  return post('/console/device', { csrf: csrfOf(pageReply.body), user_code: typed }, `${session}; circle_hub_device=${valueOf(nonce)}`);
}
/** A typed code leads to an authorization page bound to this browser; the page and the browser's cookies. */
async function devicePage(typed: string, session: string): Promise<{ path: string; page: Reply; cookie: string }> {
  const reply = await typeCodeAs(typed, session);
  assert.equal(reply.status, 303, reply.body);
  const path = pathOf(reply.headers.location);
  assert.match(path, /^\/console\/authorize\/[A-Za-z0-9_-]{43}$/);
  const bound = cookieOf(reply, 'circle_hub_authorize');
  assert.match(bound ?? '', new RegExp(`^circle_hub_authorize=[A-Za-z0-9_-]{43}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=600$`));
  const cookie = `${session}; circle_hub_authorize=${valueOf(bound)}`;
  return { path, page: await send(path, { headers: { cookie } }), cookie };
}
// Codes typed count per sender for fifteen minutes: each test starts a new window.
const newWindow = (): void => {
  clock += 16 * 60 * 1000;
};

describe('the device authorization grant (RFC 8628)', () => {

  test('user codes are eight letters of twenty consonants, typed in any case with a space or a dash', () => {
    assert.equal(normalizeUserCode('bcdf-ghjk'), 'BCDFGHJK');
    assert.equal(normalizeUserCode(' BCDF GHJK '), 'BCDFGHJK');
    for (const typed of ['BCDF-GHJ', 'BCDF-GHJKL', 'ABCD-EFGH', 'BCDF-GHJ1', '', 'B'.repeat(65)]) assert.equal(normalizeUserCode(typed), null, typed);
  });

  test('a browser without a session signs in, types the code and approves, and the next poll gets the token once', async () => {
    newWindow();
    const user = await member();
    const client = await register(undefined, '终端里的 Circle');
    const codes = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'not used here' });
    assert.match(codes.user_code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
    assert.match(codes.device_code, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(codes.verification_uri, `${origin()}/console/device`);
    assert.equal(codes.verification_uri_complete, `${origin()}/console/device?user_code=${codes.user_code}`);
    assert.equal(codes.expires_in, AUTHORIZATION_REQUEST_TTL_MS / 1000);
    assert.equal(codes.interval, 5);
    // Nobody approved yet: pending, and a poll sooner than the interval slows the client down by five seconds.
    assert.equal(errorOf(await poll(client, codes.device_code)), 'authorization_pending');
    assert.equal(errorOf(await poll(client, codes.device_code)), 'slow_down');
    clock += 10_000;
    assert.equal(errorOf(await poll(client, codes.device_code)), 'authorization_pending');

    // The link the client shows leads to the sign-in and back to the device page, for a GET and for a typed code alike.
    const link = `/console/device?user_code=${codes.user_code}`;
    const unsigned = await send(link);
    assert.equal(unsigned.status, 303);
    assert.equal(unsigned.headers.location, toSignIn(link));
    const typedUnsigned = await post('/console/device', { csrf: 'x', user_code: codes.user_code });
    assert.equal(typedUnsigned.status, 303);
    assert.equal(typedUnsigned.headers.location, toSignIn('/console/device'));
    const session = await signIn(user.token, link);
    const prefilled = await send(link, { headers: { cookie: session } });
    assert.match(prefilled.body, new RegExp(`name="user_code" value="${codes.user_code}"`));
    assert.doesNotMatch(prefilled.body, /邀请码/);

    // The code typed in lower case with a space; the page names the account signed in and the code.
    const { path, page: confirm, cookie } = await devicePage(codes.user_code.toLowerCase().replace('-', ' '), session);
    assert.match(confirm.body, new RegExp(`以 <b data-evidence>${user.user.name}</b>`));
    assert.doesNotMatch(confirm.body, /邀请码/);
    assert.match(confirm.body, new RegExp(`<dt>设备码</dt><dd><code>${codes.user_code}</code>`));
    assert.match(confirm.body, /与客户端显示的一致/);
    assert.doesNotMatch(confirm.body, /回调地址/);
    assert.doesNotMatch(String(confirm.headers['content-security-policy']), /form-action 'self' http/, 'the approval leads nowhere else');
    const approved = await post(path, approval(confirm.body), cookie);
    assert.equal(approved.status, 303, approved.body);
    assert.equal(pathOf(approved.headers.location), path, 'the browser stays here: nothing is sent to the client');
    assert.match((await send(path, { headers: { cookie } })).body, /客户端随后自动完成连接/);

    clock += 10_000;
    const reply = await poll(client, codes.device_code, { resource: `${origin()}/mcp` });
    assert.equal(reply.status, 200, reply.body);
    assert.equal(reply.headers['cache-control'], 'no-store');
    const issued = JSON.parse(reply.body);
    assert.equal(issued.token_type, 'Bearer');
    assert.deepEqual(await server.records.principals.authenticate(`Bearer ${issued.access_token}`), user.principal);
    const [token] = (await server.records.principals.tokens(user.user.id)).filter((t) => t.client === client);
    assert.equal(token.label, '终端里的 Circle');
    clock += 10_000;
    assert.equal(errorOf(await poll(client, codes.device_code)), 'invalid_grant', 'the approval is answered once');
  });

  test('a new member changes the initial password, is signed out, signs in with the new one and then types the code', async () => {
    newWindow();
    counter += 1;
    const initial = 'synthetic-initial-password', changed = 'synthetic-changed-password';
    const user = await server.records.principals.createUser(server.admin.principal, `授权新成员${counter}`, 'user', { password: initial, mustChange: true });
    const client = await register();
    const codes = await deviceCodes(client);
    const link = `/console/device?user_code=${codes.user_code}`;
    const login = async (password: string): Promise<Reply> => {
      const page = await send(toSignIn(link));
      return send('/console/login', { method: 'POST', headers: { ...FORM, cookie: `circle_hub_login=${valueOf(cookieOf(page, 'circle_hub_login'))}`, origin: origin() }, body: form({ username: user.name, password, csrf: csrfOf(page.body), next: link }) });
    };
    const first = await login(initial);
    const change = `/console/password?next=${encodeURIComponent(link)}`;
    assert.equal(first.headers.location, change, 'the initial password leads to its change before anything else');
    const forced = `circle_hub_session=${valueOf(cookieOf(first, 'circle_hub_session'))}`;
    assert.equal((await send(link, { headers: { cookie: forced } })).headers.location, change, 'no device page before the change');
    const page = await send(change, { headers: { cookie: forced } });
    const done = await send('/console/password', { method: 'POST', headers: { ...FORM, cookie: forced, origin: origin() }, body: form({ csrf: csrfOf(page.body), current: initial, password: changed, confirm: changed, next: link }) });
    assert.equal(done.status, 200, done.body);
    assert.match(done.body, /密码已修改，请用新密码重新登录/);
    assert.ok(done.body.includes(`href="${toSignIn(link).replaceAll('&', '&amp;')}"`), 'the sign-in link leads back to the device page');
    assert.equal(valueOf(cookieOf(done, 'circle_hub_session')), '', 'the change signs the browser out');
    assert.equal((await send(link, { headers: { cookie: forced } })).headers.location, toSignIn(link), 'the session of the initial password ended');
    assert.equal((await login(initial)).status, 401);

    const again = await login(changed);
    assert.equal(again.headers.location, link);
    const session = `circle_hub_session=${valueOf(cookieOf(again, 'circle_hub_session'))}`;
    const confirm = await devicePage(codes.user_code, session);
    assert.match(confirm.page.body, new RegExp(`以 <b data-evidence>${user.name}</b>`));
    assert.equal((await post(confirm.path, approval(confirm.page.body), confirm.cookie)).status, 303);
    const reply = await poll(client, codes.device_code);
    assert.equal(reply.status, 200, reply.body);
    assert.equal((await server.records.principals.authenticate(`Bearer ${JSON.parse(reply.body).access_token}`))?.id, user.id);
  });

  test('a new member who mistypes the password and the new password still comes back to the device page with the user code', async () => {
    newWindow();
    counter += 1;
    const initial = 'synthetic-initial-password', changed = 'synthetic-changed-password';
    const user = await server.records.principals.createUser(server.admin.principal, `授权新成员${counter}`, 'user', { password: initial, mustChange: true });
    const client = await register();
    const codes = await deviceCodes(client);
    const link = `/console/device?user_code=${codes.user_code}`;
    const session = await signInThroughForcedChange(user.name, initial, changed, link);
    const prefilled = await send(link, { headers: { cookie: session } });
    assert.equal(prefilled.status, 200, prefilled.body);
    assert.match(prefilled.body, new RegExp(`name="user_code" value="${codes.user_code}"`), 'the user code of the address is still typed in');
    const confirm = await devicePage(codes.user_code, session);
    assert.match(confirm.page.body, new RegExp(`以 <b data-evidence>${user.name}</b>`));
    assert.equal((await post(confirm.path, approval(confirm.page.body), confirm.cookie)).status, 303);
    const reply = await poll(client, codes.device_code);
    assert.equal(reply.status, 200, reply.body);
    assert.equal((await server.records.principals.authenticate(`Bearer ${JSON.parse(reply.body).access_token}`))?.id, user.id);
  });

  test('a signed-in browser approves for its own account; a refusal answers the next poll with access_denied, once', async () => {
    newWindow();
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();
    const first = await deviceCodes(client);
    const { path, page, cookie } = await devicePage(first.user_code, session);
    assert.match(page.body, new RegExp(`以 <b data-evidence>${user.user.name}</b>`));
    assert.doesNotMatch(page.body, /邀请码|以其他账号连接/);
    assert.equal((await post(path, approval(page.body), cookie)).status, 303);
    const reply = await poll(client, first.device_code);
    assert.equal(reply.status, 200, reply.body);
    assert.deepEqual(await server.records.principals.authenticate(`Bearer ${JSON.parse(reply.body).access_token}`), user.principal);

    const second = await deviceCodes(client);
    const other = await devicePage(second.user_code, session);
    assert.equal((await post(other.path, { ...approval(other.page.body), decision: 'deny' }, other.cookie)).status, 303);
    assert.match((await send(other.path, { headers: { cookie: other.cookie } })).body, /已拒绝/);
    assert.equal(errorOf(await poll(client, second.device_code)), 'access_denied');
    assert.equal(errorOf(await poll(client, second.device_code)), 'invalid_grant', 'a refusal is answered once');
    const late = await typeCodeAs(second.user_code, session);
    assert.equal(late.status, 400);
    assert.match(late.body, /设备码不正确或已过期/);
  });

  test('two browsers that typed the same code: the first decision counts', async () => {
    newWindow();
    const user = await member();
    const session = await signIn(user.token);
    const someone = await member();
    const client = await register();
    const codes = await deviceCodes(client);
    const mine = await devicePage(codes.user_code, session);
    const theirs = await devicePage(codes.user_code, await signIn(someone.token));
    assert.notEqual(mine.path, theirs.path);
    assert.equal((await post(mine.path, approval(mine.page.body), mine.cookie)).status, 303);
    const refused = await post(theirs.path, approval(theirs.page.body), theirs.cookie);
    assert.equal(refused.status, 409);
    assert.match(refused.body, /设备码已过期或已在其他页面处理/);
    assert.equal((await server.records.principals.tokens(someone.user.id)).filter((token) => token.client === client).length, 0);
    const reply = await poll(client, codes.device_code);
    assert.equal(reply.status, 200, reply.body);
    assert.deepEqual(await server.records.principals.authenticate(`Bearer ${JSON.parse(reply.body).access_token}`), user.principal);
  });

  test('the device page and the endpoints refuse wrong, expired, foreign and forged requests, and too many typed codes', async () => {
    newWindow();
    const session = await signIn((await member()).token);
    const typeCode = (typed: string): Promise<Reply> => typeCodeAs(typed, session);
    const client = await register();
    const other = await register();
    const codes = await deviceCodes(client);
    assert.equal((await typeCode('BBBB-BBBB')).status, 400, 'a code nobody was given');
    assert.equal((await post('/console/device', { csrf: 'forged', user_code: codes.user_code }, session)).status, 403, 'a form without the page nonce');
    const crossSite = await send('/console/device', { method: 'POST', headers: { ...FORM, origin: 'http://192.0.2.66', cookie: session }, body: form({ csrf: 'x', user_code: codes.user_code }) });
    assert.equal(crossSite.status, 403, 'a form from another origin');
    assert.equal(errorOf(await poll(other, codes.device_code)), 'invalid_grant', "another client's poll");
    assert.equal(errorOf(await poll(client, codes.device_code, { resource: 'http://192.0.2.1/mcp' })), 'invalid_target');
    assert.equal(errorOf(await exchange({ grant_type: DEVICE_CODE_GRANT, client_id: client })), 'invalid_request');
    assert.equal(errorOf(await exchange({ grant_type: 'password', client_id: client })), 'unsupported_grant_type');
    assert.equal((await send('/oauth/device_authorization', { method: 'POST', headers: FORM, body: form({ client_id: 'cli_unknown' }) })).status, 401);
    assert.equal(errorOf(await send('/oauth/device_authorization', { method: 'POST', headers: FORM, body: form({ client_id: client, resource: 'http://192.0.2.1/mcp' }) })), 'invalid_target');
    assert.equal((await send('/oauth/device_authorization')).status, 405);
    // After its lifetime the poll says the code expired, and the page no longer takes it.
    clock += AUTHORIZATION_REQUEST_TTL_MS;
    assert.equal(errorOf(await poll(client, codes.device_code)), 'expired_token');
    assert.equal((await typeCode(codes.user_code)).status, 400);
    // Ten codes from one sender in fifteen minutes, right or wrong: the eleventh is refused even when it is right.
    for (let typed = 2; typed < 10; typed += 1) assert.equal((await typeCode('CCCC-CCCC')).status, 400);
    const fresh = await deviceCodes(client);
    const limited = await typeCode(fresh.user_code);
    assert.equal(limited.status, 429);
    assert.match(limited.body, /输入次数过多/);
    newWindow();
    const later = await deviceCodes(client);
    assert.equal((await typeCode(later.user_code)).status, 303, 'a new window takes codes again');
  });

  test('a client asks for the device grant when it registers; one that does not still gets the authorization code only', async () => {
    const asked = await send('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: '设备码客户端', redirect_uris: ['http://127.0.0.1:43123/callback'], grant_types: ['authorization_code', DEVICE_CODE_GRANT] }) });
    assert.equal(asked.status, 201, asked.body);
    assert.deepEqual(JSON.parse(asked.body).grant_types, ['authorization_code', DEVICE_CODE_GRANT]);
    const plain = await send('/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: '浏览器客户端', redirect_uris: ['http://127.0.0.1:43123/callback'] }) });
    assert.deepEqual(JSON.parse(plain.body).grant_types, ['authorization_code']);
  });

  test('device authorization never shows a bot consent box, ignores a forged scope_bot and issues tokens that record no scope (the answer says scope is empty when bot was asked for)', async () => {
    newWindow();
    const user = await member();
    const session = await signIn(user.token);
    const client = await register(undefined, '终端里的 Circle');

    const unscopedReq = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'mcp profile' });
    const unscopedPage = await devicePage(unscopedReq.user_code, session);
    assert.doesNotMatch(unscopedPage.page.body, /name="scope_bot"/);
    assert.doesNotMatch(unscopedPage.page.body, /允许这个客户端使用我的机器人/);
    assert.equal((await post(unscopedPage.path, { ...approval(unscopedPage.page.body), scope_bot: '1' }, unscopedPage.cookie)).status, 303);
    const unscopedTok = await poll(client, unscopedReq.device_code, { resource: `${origin()}/mcp` });
    assert.equal(unscopedTok.status, 200, unscopedTok.body);
    assert.equal(JSON.parse(unscopedTok.body).scope, undefined);

    const declinedReq = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'mcp bot extra' });
    const declinedPage = await devicePage(declinedReq.user_code, session);
    assert.doesNotMatch(declinedPage.page.body, /name="scope_bot"/);
    assert.doesNotMatch(declinedPage.page.body, /允许这个客户端使用我的机器人/);
    assert.equal((await post(declinedPage.path, approval(declinedPage.page.body), declinedPage.cookie)).status, 303);
    const declinedTok = await poll(client, declinedReq.device_code, { resource: `${origin()}/mcp`, scope: 'bot' });
    assert.equal(declinedTok.status, 200, declinedTok.body);
    const declinedJson = JSON.parse(declinedTok.body);
    assert.equal(declinedJson.scope, '');
    assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${declinedJson.access_token}`))?.scope, []);

    const consentedReq = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'bot' });
    const consentedPage = await devicePage(consentedReq.user_code, session);
    assert.doesNotMatch(consentedPage.page.body, /name="scope_bot"/);
    assert.equal((await post(consentedPage.path, { ...approval(consentedPage.page.body), scope_bot: '1' }, consentedPage.cookie)).status, 303);
    const consentedTok = await poll(client, consentedReq.device_code, { resource: `${origin()}/mcp` });
    assert.equal(consentedTok.status, 200, consentedTok.body);
    const consentedJson = JSON.parse(consentedTok.body);
    assert.equal(consentedJson.scope, '');

    const tokens = (await server.records.principals.tokens(user.user.id)).filter((t) => t.client === client);
    assert.equal(tokens.length, 3);
    assert.deepEqual(tokens.map((t) => t.scope), [[], [], []]);
    assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${consentedJson.access_token}`))?.scope, []);
  });
});

describe('bot scope removal in authorization code flow', () => {
  test('never renders scope_bot checkbox and leaves per-client token scope empty while granting MCP access', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register();

    const plainPair = pkce();
    const plainOpened = await openPage(authorizeUrl(client, plainPair.challenge), session);
    assert.doesNotMatch(plainOpened.page.body, /name="scope_bot"/);
    assert.doesNotMatch(plainOpened.page.body, /允许这个客户端使用我的机器人/);
    const forgedApproved = await post(plainOpened.path, { ...approval(plainOpened.page.body), scope_bot: '1' }, plainOpened.cookie);
    const forgedCode = new URL(String(forgedApproved.headers.location)).searchParams.get('code')!;
    const forgedExchanged = await exchange({ grant_type: 'authorization_code', code: forgedCode, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: plainPair.verifier });
    assert.equal(forgedExchanged.status, 200, forgedExchanged.body);
    assert.equal(JSON.parse(forgedExchanged.body).scope, undefined);
    assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${JSON.parse(forgedExchanged.body).access_token}`))?.scope, []);

    const otherPair = pkce();
    const otherOpened = await openPage(authorizeUrl(client, otherPair.challenge, { scope: 'mcp openid' }), session);
    assert.doesNotMatch(otherOpened.page.body, /name="scope_bot"/);

    const noConsentPair = pkce();
    const noConsentOpened = await openPage(authorizeUrl(client, noConsentPair.challenge, { scope: 'mcp bot unknown' }), session);
    assert.doesNotMatch(noConsentOpened.page.body, /name="scope_bot"/);
    assert.doesNotMatch(noConsentOpened.page.body, /允许这个客户端使用我的机器人/);
    const noConsentApproved = await post(noConsentOpened.path, approval(noConsentOpened.page.body), noConsentOpened.cookie);
    const noConsentCode = new URL(String(noConsentApproved.headers.location)).searchParams.get('code')!;
    const noConsentExchanged = await exchange({ grant_type: 'authorization_code', code: noConsentCode, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: noConsentPair.verifier, scope: 'bot' });
    assert.equal(noConsentExchanged.status, 200, noConsentExchanged.body);
    const noConsentJson = JSON.parse(noConsentExchanged.body);
    assert.equal(noConsentJson.scope, '');
    assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${noConsentJson.access_token}`))?.scope, []);

    const consentPair = pkce();
    const consentOpened = await openPage(authorizeUrl(client, consentPair.challenge, { scope: 'bot' }), session);
    assert.doesNotMatch(consentOpened.page.body, /name="scope_bot"/);
    const consentApproved = await post(consentOpened.path, { ...approval(consentOpened.page.body), scope_bot: '1' }, consentOpened.cookie);
    const consentCode = new URL(String(consentApproved.headers.location)).searchParams.get('code')!;
    const consentExchanged = await exchange({ grant_type: 'authorization_code', code: consentCode, client_id: client, redirect_uri: 'http://127.0.0.1:43123/callback', code_verifier: consentPair.verifier });
    assert.equal(consentExchanged.status, 200, consentExchanged.body);
    const consentJson = JSON.parse(consentExchanged.body);
    assert.equal(consentJson.scope, '');
    assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${consentJson.access_token}`))?.scope, []);
  });
});

describe('bot scope gating when bot is disabled, toggled, or unreadable', () => {
  const normalizeConfirmHtml = (htmlBody: string, reqPath: string): string => {
    const id = reqPath.split('/').pop()!;
    return htmlBody.replaceAll(id, 'REQ_ID').replace(/name="csrf" value="[^"]+"/g, 'name="csrf" value="CSRF"').replace(/nonce="[^"]+"/g, 'nonce="NONCE"');
  };

  test('omits scopes_supported from metadata and ignores requested bot scope across auth-code and device flows when bot is disabled', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register(undefined, '无机器人客户端');
    await disableBot(server.records.vault);
    try {
      for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server']) {
        const reply = await send(path);
        assert.equal(reply.status, 200, path);
        const doc = JSON.parse(reply.body) as Record<string, unknown>;
        assert.equal('scopes_supported' in doc, false, `${path} must omit scopes_supported per RFC 8414/9728 when disabled`);
      }

      const plainPair = pkce();
      const plainOpened = await openPage(authorizeUrl(client, plainPair.challenge), session);
      const botPair = pkce();
      const botOpened = await openPage(authorizeUrl(client, botPair.challenge, { scope: 'mcp bot' }), session);
      assert.doesNotMatch(botOpened.page.body, /name="scope_bot"/);
      assert.doesNotMatch(botOpened.page.body, /允许这个客户端使用我的机器人/);
      assert.equal(
        normalizeConfirmHtml(botOpened.page.body, botOpened.path),
        normalizeConfirmHtml(plainOpened.page.body, plainOpened.path),
      );
      const botApproved = await post(botOpened.path, { ...approval(botOpened.page.body), scope_bot: '1' }, botOpened.cookie);
      assert.equal(botApproved.status, 303);
      const botCode = new URL(String(botApproved.headers.location)).searchParams.get('code')!;
      const botExchanged = await exchange({
        grant_type: 'authorization_code',
        code: botCode,
        client_id: client,
        redirect_uri: 'http://127.0.0.1:43123/callback',
        code_verifier: botPair.verifier,
      });
      assert.equal(botExchanged.status, 200, botExchanged.body);
      const botTokJson = JSON.parse(botExchanged.body) as { access_token: string; scope?: string };
      assert.equal(botTokJson.scope, '');
      assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${botTokJson.access_token}`))?.scope, []);
      assert.equal(
        (await send('/mcp', {
          method: 'POST',
          headers: { authorization: `Bearer ${botTokJson.access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'c', version: '1.0.0' } } }),
        })).status,
        200,
      );

      newWindow();
      const devPlain = await deviceCodes(client, { resource: `${origin()}/mcp` });
      const devPlainPage = await devicePage(devPlain.user_code, session);
      const devBot = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'bot' });
      const devBotPage = await devicePage(devBot.user_code, session);
      assert.doesNotMatch(devBotPage.page.body, /name="scope_bot"/);
      assert.doesNotMatch(devBotPage.page.body, /允许这个客户端使用我的机器人/);
      assert.equal(
        normalizeConfirmHtml(devBotPage.page.body, devBotPage.path).replace(devBot.user_code, 'USER_CODE'),
        normalizeConfirmHtml(devPlainPage.page.body, devPlainPage.path).replace(devPlain.user_code, 'USER_CODE'),
      );
      assert.equal((await post(devBotPage.path, { ...approval(devBotPage.page.body), scope_bot: '1' }, devBotPage.cookie)).status, 303);
      const devTok = await poll(client, devBot.device_code, { resource: `${origin()}/mcp` });
      assert.equal(devTok.status, 200, devTok.body);
      const devTokJson = JSON.parse(devTok.body) as { access_token: string; scope?: string };
      assert.equal(devTokJson.scope, '');
      assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${devTokJson.access_token}`))?.scope, []);
    } finally {
      await setBotProfile(server.records.vault, BOT_FIXTURE);
    }
  });

  test('ignores bot enablement toggles in auth-code and device flows without rendering scope_bot', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register(undefined, '切换竞态客户端');
    try {
      const pair1 = pkce();
      const opened1 = await openPage(authorizeUrl(client, pair1.challenge, { scope: 'bot' }), session);
      assert.doesNotMatch(opened1.page.body, /name="scope_bot"/);
      await disableBot(server.records.vault);
      const approved1 = await post(opened1.path, { ...approval(opened1.page.body), scope_bot: '1' }, opened1.cookie);
      const code1 = new URL(String(approved1.headers.location)).searchParams.get('code')!;
      const tok1 = JSON.parse((await exchange({
        grant_type: 'authorization_code',
        code: code1,
        client_id: client,
        redirect_uri: 'http://127.0.0.1:43123/callback',
        code_verifier: pair1.verifier,
      })).body) as { access_token: string; scope?: string };
      assert.equal(tok1.scope, '');
      assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${tok1.access_token}`))?.scope, []);

      await setBotProfile(server.records.vault, BOT_FIXTURE);
      newWindow();
      const dev1 = await deviceCodes(client, { resource: `${origin()}/mcp`, scope: 'bot' });
      const devPage1 = await devicePage(dev1.user_code, session);
      assert.doesNotMatch(devPage1.page.body, /name="scope_bot"/);
      await disableBot(server.records.vault);
      assert.equal((await post(devPage1.path, { ...approval(devPage1.page.body), scope_bot: '1' }, devPage1.cookie)).status, 303);
      const devTok1 = JSON.parse((await poll(client, dev1.device_code, { resource: `${origin()}/mcp` })).body) as { access_token: string; scope?: string };
      assert.equal(devTok1.scope, '');
      assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${devTok1.access_token}`))?.scope, []);
    } finally {
      await setBotProfile(server.records.vault, BOT_FIXTURE);
    }
  });

  test('falls back to disabled without failing metadata or authorization when bot vault entry is unreadable or vault fails', async () => {
    const user = await member();
    const session = await signIn(user.token);
    const client = await register(undefined, '密钥库异常客户端');
    const origGet = server.records.vault.get.bind(server.records.vault);
    try {
      // Corrupt profile payload in vault: readBotProfile throws, metadata & authorize treat as disabled.
      await server.records.vault.put('personal-bot.model', '{not-valid-json');
      for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
        const reply = await send(path);
        assert.equal(reply.status, 200, path);
        assert.equal('scopes_supported' in (JSON.parse(reply.body) as Record<string, unknown>), false);
      }
      const corruptPair = pkce();
      const corruptOpened = await openPage(authorizeUrl(client, corruptPair.challenge, { scope: 'bot' }), session);
      assert.equal(corruptOpened.page.status, 200);
      assert.doesNotMatch(corruptOpened.page.body, /name="scope_bot"/);
      const corruptApproved = await post(corruptOpened.path, { ...approval(corruptOpened.page.body), scope_bot: '1' }, corruptOpened.cookie);
      const corruptCode = new URL(String(corruptApproved.headers.location)).searchParams.get('code')!;
      const corruptTok = JSON.parse((await exchange({
        grant_type: 'authorization_code',
        code: corruptCode,
        client_id: client,
        redirect_uri: 'http://127.0.0.1:43123/callback',
        code_verifier: corruptPair.verifier,
      })).body) as { access_token: string; scope?: string };
      assert.equal(corruptTok.scope, '');
      assert.deepEqual((await server.records.principals.authenticateAccessToken?.(`Bearer ${corruptTok.access_token}`))?.scope, []);

      // Vault I/O failure: get() rejects; metadata & authorize still succeed as disabled.
      server.records.vault.get = async () => {
        throw new Error('vault unavailable');
      };
      for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
        const reply = await send(path);
        assert.equal(reply.status, 200, path);
        assert.equal('scopes_supported' in (JSON.parse(reply.body) as Record<string, unknown>), false);
      }
      const errPair = pkce();
      const errOpened = await openPage(authorizeUrl(client, errPair.challenge, { scope: 'bot' }), session);
      assert.equal(errOpened.page.status, 200);
      assert.doesNotMatch(errOpened.page.body, /name="scope_bot"/);
      const errApproved = await post(errOpened.path, { ...approval(errOpened.page.body), scope_bot: '1' }, errOpened.cookie);
      const errCode = new URL(String(errApproved.headers.location)).searchParams.get('code')!;
      const errTok = JSON.parse((await exchange({
        grant_type: 'authorization_code',
        code: errCode,
        client_id: client,
        redirect_uri: 'http://127.0.0.1:43123/callback',
        code_verifier: errPair.verifier,
      })).body) as { access_token: string; scope?: string };
      assert.equal(errTok.scope, '');
    } finally {
      server.records.vault.get = origGet;
      await setBotProfile(server.records.vault, BOT_FIXTURE);
    }
  });
});
