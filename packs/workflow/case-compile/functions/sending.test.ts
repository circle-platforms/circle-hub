import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { roundUnsentBatches } from './round-position.ts';
import { keepUnsent, sendingOf } from './sending.ts';

test('what the Hub says of sending a workbook is read from the fields of its last note', () => {
  const run = 'run_synthetic', text = '合成', facts = [{ fact: '合成：环境被占用', next_action: '合成：等它空出来' }];
  // As the answers to the hand-ins of 25344 have it (2026-12-26).
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: null, run }] }), { sending: 'checking' });
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: 'done', outcome: 'not_dispatched', job: 'a'.repeat(64), run }, { text, ended: null, run }] }), { sending: 'checking' }, 'a job before it is no answer');
  assert.deepEqual(sendingOf({ dispatch: [{ text, ended: null, job: 'a'.repeat(64), run }] }), { sending: 'job' });
  assert.deepEqual(sendingOf({ dispatch: [{ text, outcome: 'not_dispatched', missing_facts: facts, run }] }), { sending: 'refused', missing_facts: facts });
  // A job that is over and never was on a device is none to wait for.
  for (const outcome of ['not_dispatched', 'target_rejected', 'proven_not_executed']) assert.deepEqual(sendingOf({ dispatch: [{ text, ended: 'done', outcome, job: 'a'.repeat(64), missing_facts: facts, run }] }), { sending: 'refused', missing_facts: facts, job: 'a'.repeat(64), outcome, ...(outcome === 'not_dispatched' ? { last_check: true } : {}) }, outcome);
  assert.equal(sendingOf({ dispatch: [{ text, ended: 'done', outcome: 'not_dispatched', not_sent: true, job: 'a'.repeat(64), missing_facts: facts, run }] })?.last_check, undefined, 'the Hub tries such a one again');
  assert.deepEqual(['effective', 'unknown'].map((outcome) => sendingOf({ dispatch: [{ text, ended: 'done', outcome, job: 'a'.repeat(64), run }] })), [{ sending: 'job' }, { sending: 'job' }]);
  for (const nothing of [null, {}, { dispatch: [] }, { dispatch: [{ text, run }] }, { dispatch: [{ text, outcome: 'unknown', missing_facts: facts, run }] }]) assert.equal(sendingOf(nothing), null);
});

test('what the Hub did not send without a new job is kept as the returns of the hand-in, and a new job is left to be fetched', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'unsent-')), run = 'run_synthetic', at = (name: string): string => join(dir, name), missing_facts = [{ fact: '合成：环境被占用', next_action: '合成：等它空出来' }], refused = { sending: 'refused', missing_facts } as const;
  const job = 'a'.repeat(64), jobs = { schema: 'run-jobs@1', run, jobs: [{ job }] };
  await mkdir(at('returns-1')); await writeFile(join(at('returns-1'), 'jobs.json'), JSON.stringify(jobs));
  assert.equal(await keepUnsent(refused, { run, returns: at('returns-2') }), true);
  assert.deepEqual([...await roundUnsentBatches(dir)].map(([batch, one]) => [batch, one.dir, one.reason]), [[1, at('returns-2'), '合成：环境被占用']]);
  // The Hub names the job that had come back before: nothing new is there to fetch either. The next wait has to know that job.
  assert.equal(await keepUnsent({ ...refused, job, outcome: 'target_rejected' }, { run, returns: at('returns-3'), beside: at('returns-1') }), true);
  assert.deepEqual([JSON.parse(await readFile(join(at('returns-3'), 'jobs.json'), 'utf8')), JSON.parse(await readFile(join(at('returns-3'), 'index.json'), 'utf8')).jobs.map((one: { job: string; outcome: string }) => [one.job, one.outcome])], [jobs, [[job, 'target_rejected']]]);
  for (const said of [{ ...refused, job: 'b'.repeat(64), outcome: 'not_dispatched' }, { sending: 'checking' }, { sending: 'job' }, null] as const) assert.equal(await keepUnsent(said, { run, returns: at('returns-4'), beside: at('returns-1') }), false);
  assert.ok(!existsSync(at('returns-4')));
  // One that was refused at the last check and is named at two hand-ins after it has no attempt behind it, and gets none. At the first of them the Hub may only have read what came of the one before.
  const over = { ...refused, job, outcome: 'not_dispatched', last_check: true } as const, noMore = (name: string): unknown => (JSON.parse(readFileSync(join(at(name), 'index.json'), 'utf8')) as { sent_no_more?: true }).sent_no_more;
  for (const [to, beside] of [['returns-4', 'returns-1'], ['returns-5', 'returns-4']] as const) assert.equal(await keepUnsent(over, { run, returns: at(to), beside: at(beside) }), true);
  assert.deepEqual(['returns-2', 'returns-3', 'returns-4', 'returns-5'].map(noMore), [undefined, undefined, undefined, true]);
  // Neither one of another run, nor one after which the job was another or could be met by a new attempt.
  const other = 'c'.repeat(64);
  await writeFile(join(at('returns-4'), 'jobs.json'), JSON.stringify({ ...jobs, jobs: [{ job }, { job: other }] }));
  assert.equal(await keepUnsent({ ...over, job: other }, { run, returns: at('returns-6'), beside: at('returns-4') }), true);
  assert.equal(await keepUnsent(over, { run: 'run_other', returns: at('returns-7'), beside: at('returns-4') }), true);
  assert.equal(await keepUnsent({ ...refused, job, outcome: 'not_dispatched' }, { run, returns: at('returns-8'), beside: at('returns-4') }), true);
  assert.equal(await keepUnsent(over, { run, returns: at('returns-9'), beside: at('returns-8') }), true);
  assert.deepEqual(['returns-6', 'returns-7', 'returns-8', 'returns-9'].map(noMore), [undefined, undefined, undefined, undefined]);
});
