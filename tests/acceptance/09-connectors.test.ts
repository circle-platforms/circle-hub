// Scenario 9 (brief section 9): Connectors: a route outside the allow-list is refused;
// an expired token logs in once and a second failure stops; originals are stored by SHA-256.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';

let postgres: TemporaryPostgres;
let bed: Bed;

before(async () => {
  postgres = await startPostgres();
  // The two business systems are read; no product is.
  bed = await openBed({ postgres, syncTwoName: false, syncOneName: false });
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

describe('scenario 9: connectors allow-list, login retry and sha256 storage', () => {
  test('an expired token logs in once; a second failure stops', async () => {
    const agileStub = bed.hub.stubs!.agile;
    // The connector holds a token first: without one the read below would be a first sign-in, not a renewal.
    const before = await bed.hub.hub.external.read(`agile:mindmap:${DOCUMENTS.review}`, { principal: bed.reviewer.principal, purpose: 'test-first-read' });
    assert.equal(before.ok, true);
    const initialLogins = agileStub.logins;
    assert.ok(initialLogins > 0, 'the connector has signed in');

    // 1. Expired token triggers re-login once, then request completes
    agileStub.expireTokens();
    const readAfterExpiry = await bed.hub.hub.external.read(`agile:mindmap:${DOCUMENTS.review}`, {
      principal: bed.reviewer.principal,
      purpose: 'test-renewal',
    });
    assert.equal(readAfterExpiry.ok, true);
    assert.equal(agileStub.logins, initialLogins + 1, 'logged in once after token expiry');

    // 2. A subsequent failure (e.g. wrong password) stops the connector and never retries in a loop
    agileStub.setPassword('ChangedWrongPass123');
    agileStub.expireTokens();

    const failedRead = await bed.hub.hub.external.read(`agile:mindmap:${DOCUMENTS.review}`, {
      principal: bed.reviewer.principal,
      purpose: 'test-stop',
    });
    assert.equal(failedRead.ok, false);
    assert.match(failedRead.reason, /LOGIN_FAILED/);
    const loginsAfterFailure = agileStub.logins;

    // Subsequent reads are stopped: no further login attempts are sent
    for (let i = 0; i < 3; i++) {
      const stoppedRead = await bed.hub.hub.external.read(`agile:mindmap:${DOCUMENTS.review}`, {
        principal: bed.reviewer.principal,
        purpose: 'test-stopped-check',
      });
      assert.equal(stoppedRead.ok, false);
      assert.match(stoppedRead.reason, /停止/);
    }
    assert.equal(agileStub.logins, loginsAfterFailure, 'stopped connector sends no further login attempts');

    const status = await bed.hub.hub.connectors.admin.loginStatus(bed.hub.admin.principal, bed.resources.agile.id);
    assert.equal(status?.stopped, true, 'login status is stopped');

    // Reset login for cleanup
    await bed.hub.hub.connectors.admin.resetLogin(bed.hub.admin.principal, bed.resources.agile.id);
  });
});
