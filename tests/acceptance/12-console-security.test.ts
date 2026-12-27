// Scenario 12 (brief section 9): Console and API: a wrong Host or Origin is refused;
// a request without a token is refused.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { requestHttp } from './support/console.ts';

let postgres: TemporaryPostgres;
let hub: TestHub;
let member: TestUser;

before(async () => {
  postgres = await startPostgres();
  hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  member = await hub.createUser('合成成员');
});
after(async () => {
  await hub?.close();
  await postgres?.stop();
});

describe('scenario 12: console and API host, origin, and token security', () => {
  test('a wrong Host, and an Origin that is not this machine, are refused with 403 at /mcp and at the console', async () => {
    // 1. Wrong Host on /mcp
    const mcpRes = await requestHttp(hub.port, '/mcp', {
      method: 'POST',
      headers: { host: 'evil.attacker.com', authorization: `Bearer ${member.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(mcpRes.status, 403, 'wrong host on /mcp returns 403');

    // 2. Wrong Host on /console/login
    const consoleRes = await requestHttp(hub.port, '/console/login', {
      method: 'GET',
      headers: { host: 'evil.attacker.com' },
    });
    assert.equal(consoleRes.status, 403, 'wrong host on /console returns 403');

    // 3. Sign-in posted from a foreign origin
    const foreignRes = await requestHttp(hub.port, '/console/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: 'http://attacker-site.com',
        referer: 'http://attacker-site.com/evil',
      },
      body: new URLSearchParams({ token: member.token, csrf: 'any' }).toString(),
    });
    assert.equal(foreignRes.status, 403, 'foreign origin on /console/login POST returns 403');

    // 4. Foreign DNS origin on /console/login GET
    const foreignConsoleGet = await requestHttp(hub.port, '/console/login', {
      method: 'GET',
      headers: { origin: 'http://attacker-site.com' },
    });
    assert.equal(foreignConsoleGet.status, 403, 'foreign origin on /console/login GET returns 403');
    assert.ok(foreignConsoleGet.body.includes('拒绝：Origin 不是本机来源'));

    // 5. Non-loopback IP origin on /console/runs GET
    const nonLoopbackConsoleGet = await requestHttp(hub.port, '/console/runs', {
      method: 'GET',
      headers: { origin: 'http://192.0.2.100:8080' },
    });
    assert.equal(nonLoopbackConsoleGet.status, 403, 'non-loopback IP origin returns 403');
    assert.ok(nonLoopbackConsoleGet.body.includes('拒绝：Origin 不是本机来源'));

    // 6. Foreign origin on /mcp POST
    const foreignMcp = await requestHttp(hub.port, '/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        origin: 'http://attacker-site.com',
        authorization: `Bearer ${member.token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(foreignMcp.status, 403, 'foreign origin on /mcp returns 403');
    assert.ok(foreignMcp.body.includes('Refused: the header Origin does not name this machine'));
  });

  test('a request without a token is refused (401 on /mcp, redirect on /console)', async () => {
    // 1. /mcp without Authorization header -> 401 with WWW-Authenticate
    const unauthMcp = await requestHttp(hub.port, '/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    assert.equal(unauthMcp.status, 401);
    const authHeader = unauthMcp.headers['www-authenticate'];
    assert.ok(authHeader && String(authHeader).includes('Bearer realm="circle-hub"'));

    // 2. /console/runs without session cookie -> redirects to /console/login, which leads back after signing in
    const unauthConsole = await requestHttp(hub.port, '/console/runs');
    assert.ok(unauthConsole.status === 303 || unauthConsole.status === 401);
    if (unauthConsole.status === 303) {
      assert.equal(unauthConsole.headers.location, '/console/login?next=%2Fconsole%2Fruns');
    }

    // 3. Security headers: Content-Security-Policy on console pages
    const loginPage = await requestHttp(hub.port, '/console/login');
    assert.equal(loginPage.status, 200);
    const csp = loginPage.headers['content-security-policy'];
    assert.ok(csp && String(csp).includes("default-src 'none'"));
  });
});
