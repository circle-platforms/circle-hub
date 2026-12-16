import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createRequestService } from '../../hub/requests/api.ts';
import { casesBytes, ITEM, stagePack, stageSubmission } from '../../hub/runs/engine/testing/late-packs.ts';
import { writePack } from '../../hub/runs/engine/testing/packs.ts';
import { createTestHub } from '../../hub/server/testing-real.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';
import { connect } from './support/mcp.ts';

// Decision 257 (W06 R[4]): at its submission deadline a run that took no accepted submission is delivered as not covered and its runner is
// asked to dispose of it, unless a later run of the same runner continued it and has an accepted result. A batched compile opens such runs
// by the dozen (decision 241: each batch is checked in the runs that follow it); on 2026-12-15 one run of 26 cases left 184 requests nobody
// had to answer.
test('a run continued by an accepted later run is not asked about at its deadline; one that was not continued still is', async (t) => {
  let clock = Date.parse('2026-12-16T00:00:00.000Z');
  const postgres = await startPostgres();
  const root = await mkdtemp(join(tmpdir(), 'hub-continued-'));
  const hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, packs: [await writePack(root, stagePack())], requireOsIsolation: false, now: () => new Date(clock) });
  t.after(async () => { await hub.close(); await postgres.stop(); await rm(root, { recursive: true, force: true }); });
  const member = await hub.createUser('synthetic-runner');
  await hub.assignPack(member.principal, 'toy-stage');
  const client = await connect(hub, member.token);
  t.after(() => client.close());
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const start = async (predecessor?: string): Promise<string> => {
    const reply = await client.call('start_run', { pack: 'toy-stage', ...(predecessor === undefined ? {} : { predecessor }), inputs: { cases: { reference: cases } } });
    assert.equal(reply.out.call_result, 'ok', reply.text);
    return reply.out.run!.run;
  };

  // A batch run that never takes a submission, reopened once without one, and checked in a third run that is accepted.
  const batch = await start();
  const reopened = await start(batch);
  const checked = await start(reopened);
  const accepted = await client.call('submit_result', stageSubmission(checked, [ITEM.one, ITEM.two]));
  assert.equal(accepted.out.acceptance, 'accepted', accepted.text);
  // A run nobody continued.
  const alone = await start();

  clock += 25 * 3600_000;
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
