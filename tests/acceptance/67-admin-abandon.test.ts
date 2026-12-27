import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ActionBody } from '../../hub/records/api.ts';
import { createRequestService } from '../../hub/requests/api.ts';
import { casesBytes, ITEM, stagePack, stageSubmission } from '../../hub/runs/engine/testing/late-packs.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { main } from '../../hub/server/cli.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { connect, type McpClient } from './support/mcp.ts';

let postgres: TemporaryPostgres, hub: TestHub, root: string;
/** How far the Hub's clock is ahead of the real one. */
let ahead = 0;
before(async () => {
  postgres = await startPostgres({ socket: true, passwordless: true });
  root = await mkdtemp(join(tmpdir(), 'hub-abandon-'));
  hub = await createTestHub({
    postgres, repositoryPacks: false, stubs: false, packs: [await writePack(root, stagePack())], requireOsIsolation: false, now: () => new Date(Date.now() + ahead),
    mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false,
  });
});
after(async () => {
  await hub?.close();
  await postgres?.stop();
  if (root !== undefined) await rm(root, { recursive: true, force: true });
});

/** A member with the workflow, his client, and how he starts a run of it on the same cases. */
async function runner(name: string): Promise<{ member: TestUser; client: McpClient; cases: string; start(predecessor?: string): Promise<string> }> {
  const member = await hub.createUser(name);
  await hub.assignPack(member.principal, 'toy-stage');
  const client = await connect(hub, member.token);
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  return {
    member, client, cases,
    async start(predecessor) {
      const reply = await client.call('start_run', { pack: 'toy-stage', ...(predecessor === undefined ? {} : { predecessor }), inputs: { cases: { reference: cases } } });
      assert.equal(reply.out.call_result, 'ok', reply.text);
      return reply.out.run!.run;
    },
  };
}

test('an administrator can request and confirm abandonment before a deadline without changing technical evidence', async t => {
  const next = await writePack(root, { ...stagePack(), version: '1.0.1' });
  const { member, client, cases, start } = await runner('synthetic-runner');
  t.after(() => client.close());
  async function cli(as: TestUser, args: string[]) {
    const db = hub.records.database;
    const env = { CIRCLE_HUB_PORT: '0', CIRCLE_HUB_HOST: '127.0.0.1', CIRCLE_HUB_DATA_DIR: hub.records.dataDir, CIRCLE_HUB_TOKEN: as.token, CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.socketDir,
      CIRCLE_HUB_DATABASE_PORT: String(db.port), CIRCLE_HUB_DATABASE_NAME: db.database, CIRCLE_HUB_DATABASE_USER: db.user };
    const lines: string[] = [];
    const code = await main(['run', ...args], { io: { env, cwd: root, stdout: s => lines.push(s), stderr: s => lines.push(s) } });
    return { code, text: lines.join('\n') };
  }
  const run = await start();
  const requests = createRequestService(hub.records);
  assert.deepEqual(await requests.all(run), []);
  const open = ['request-abandon', run, '--reason', 'scheduled maintenance'];
  assert.equal((await cli(member, open)).code, 1);
  assert.deepEqual(await requests.all(run), []);
  const [a, b] = await Promise.all([cli(hub.admin, open), cli(hub.admin, open)]);
  assert.equal(a.code, 0, a.text);
  assert.equal(b.code, 0, b.text);
  const [question, ...extra] = await requests.all(run);
  assert.deepEqual(extra, []);
  assert.equal(question.audience, hub.admin.user.id);
  assert.equal(question.answered_by, null);
  assert.ok(a.text.includes(question.record) && b.text.includes(question.record));
  const application = await hub.records.store.get<ActionBody>(question.source);
  assert.deepEqual(application?.body.detail, { abandon_requested_by: hub.admin.user.id, reason: 'scheduled maintenance' });
  assert.equal(application?.body.run, run);
  assert.equal((await cli(hub.admin, ['request-abandon', run, '--reason', 'another reason'])).code, 1);
  assert.equal(await hub.hub.runs.getResult(hub.admin.principal, run), null);
  await assert.rejects(hub.publishPack(next), /publish\.compiling/);
  const confirm = ['abandon', run, '--answer-request', question.record, '--reason', 'release window confirmed'];
  assert.equal((await cli(member, confirm)).code, 1);
  const done = await cli(hub.admin, confirm);
  assert.equal(done.code, 0, done.text);
  const answer = (await requests.inspect(question.record))!.answered_by;
  assert.ok(answer);
  const decision = await hub.records.store.get<ActionBody>(answer);
  assert.equal(decision?.body.detail.decided_by, hub.admin.user.id);
  const result = await hub.hub.runs.getResult(hub.admin.principal, run);
  assert.ok(result);
  assert.equal(result.result.system_input, 'rec:' + answer);
  assert.ok(result.result.partitions.accepted.every(item => item.requirements.every(r => r.unsatisfied_reason === 'abandoned')));
  assert.equal(result.result.verdict_summary?.counts.pass, 0);
  assert.equal((await cli(hub.admin, confirm)).code, 0);
  assert.equal((await requests.inspect(question.record))!.answered_by, answer);
  assert.equal((await hub.hub.runs.getResult(hub.admin.principal, run))?.record, result.record);
  const again = await cli(hub.admin, open);
  assert.equal(again.code, 0, again.text);
  assert.ok(again.text.includes(answer));
  assert.doesNotMatch(again.text, /确认放弃时执行/);
  const late = await client.call('submit_result', stageSubmission(run, [ITEM.one, ITEM.two]));
  assert.ok(late.out.errors.some(e => e.code === 'RUN_ABANDONED'));
  assert.equal((await hub.publishPack(next)).version, '1.0.1');

  const finished = await start();
  assert.equal((await cli(hub.admin, ['request-abandon', finished, '--reason', 'check again'])).code, 0);
  const [pending] = await requests.all(finished);
  const submitted = await client.call('submit_result', stageSubmission(finished, [ITEM.one, ITEM.two]));
  assert.equal(submitted.out.acceptance, 'accepted', submitted.text);
  const before = await hub.hub.runs.getResult(hub.admin.principal, finished);
  const refusal = await cli(hub.admin, ['abandon', finished, '--answer-request', pending.record, '--reason', 'check again']);
  assert.equal(refusal.code, 1, refusal.text);
  assert.equal((await hub.hub.runs.getResult(hub.admin.principal, finished))?.record, before?.record);
  assert.equal((await requests.inspect(pending.record))?.answered_by, before?.record);
  assert.equal((await requests.inspect(pending.record))?.superseded, true);
  const replaced = await start();
  assert.equal((await cli(hub.admin, ['request-abandon', replaced, '--reason', 'release window'])).code, 0);
  const [oldQuestion] = await requests.all(replaced);
  const successor = await client.call('start_run', { pack: 'toy-stage', predecessor: replaced, inputs: { cases: { reference: cases } } });
  assert.equal(successor.out.call_result, 'ok', successor.text);
  const closed = await requests.inspect(oldQuestion.record);
  assert.ok(closed?.superseded);
  assert.equal('rec:' + closed.answered_by, successor.out.record);
  assert.equal((await cli(hub.admin, ['abandon', replaced, '--answer-request', oldQuestion.record, '--reason', 'release window'])).code, 1);
});

// Decision 257 (W06 R[4]): at its submission deadline a run that took no accepted submission is delivered as not covered and its runner is
// asked to dispose of it, unless a later run of the same runner continued it and has an accepted result. A batched compile opens such runs
// by the dozen (decision 241: each batch is checked in the runs that follow it); on 2026-12-15 one run of 26 cases left 184 requests nobody
// had to answer.
test('a run continued by an accepted later run is not asked about at its deadline; one that was not continued still is', async (t) => {
  const { member, client, start } = await runner('synthetic-batch-runner');
  t.after(() => client.close());

  // A batch run that never takes a submission, reopened once without one, and checked in a third run that is accepted.
  const batch = await start();
  const reopened = await start(batch);
  const checked = await start(reopened);
  const accepted = await client.call('submit_result', stageSubmission(checked, [ITEM.one, ITEM.two]));
  assert.equal(accepted.out.acceptance, 'accepted', accepted.text);
  // A run nobody continued.
  const alone = await start();

  ahead += 25 * 3600_000;
  await hub.hub.runs.maintain();

  const requests = createRequestService(hub.records);
  for (const run of [batch, reopened]) {
    assert.deepEqual((await requests.all(run)).filter((one) => one.code === 'not_covered'), [], `${run} is asked about nothing`);
    assert.equal(await hub.hub.runs.getResult(member.principal, run), null, `${run} gets no not-covered delivery`);
  }
  const [question, ...extra] = (await requests.all(alone)).filter((one) => one.code === 'not_covered');
  assert.deepEqual(extra, []);
  assert.equal(question?.audience, member.user.id);
  assert.equal(question?.kind, 'disposition');
  assert.equal((await hub.hub.runs.getResult(member.principal, alone))?.result.coverage?.complete, false);
});
