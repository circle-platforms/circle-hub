import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadPriorDeviceHistory } from '../tools/authoring-brief.ts';
import { olderHistoryFile } from './device-history.ts';
import { latestReturns } from './round-position.ts';
import { RETURNS_FORMAT, checkReturnsFormat } from './returns-format.ts';
import { assembleRecompose } from './seal-recompose.ts';
import { CallFailure } from './text.ts';

// What a compile that was going on when the Hub and the pack were upgraded finds in its folder: files the previous version wrote.
// They are not read as if they were current, and not converted either; the tool says which file is older and what to do.

const refused = (fact: RegExp, next: RegExp) => (error: unknown) => error instanceof CallFailure && fact.test(error.fact) && next.test(error.next_action);

test('the returns of an older download are refused with the file and the next step; the current ones, and files that are no returns, pass', () => {
  assert.equal(RETURNS_FORMAT, 3);
  assert.throws(() => checkReturnsFormat({ schema: 'device-returns@1', format: 2, jobs: [] }, 'returns-1/index.json'), refused(/returns-1\/index\.json 是升级前的包下载的测试执行返还（format 2，现行是 3）/, /用 download-returns 把这次测试执行的返还重新下载到新的目录/));
  assert.throws(() => checkReturnsFormat({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: '1', verdict: 'no_verdict' }] }] }, 'x/index.json'), refused(/format 没有写/, /download-returns/), 'no mark and rows in the retired words');
  assert.throws(() => checkReturnsFormat({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: '1', dynamic_terminal: 'pass' }] }] }, 'x/index.json'), refused(/format 没有写/, /download-returns/));
  checkReturnsFormat({ schema: 'device-returns@1', jobs: [{ outcome: 'effective', rows: [{ item: '1', verdict: 'pass' }, { item: '2', verdict: 'inconc' }] }] }, 'x/index.json');
  assert.throws(() => checkReturnsFormat({ schema: 'device-returns@1', format: 4, jobs: [] }, 'x/index.json'), refused(/format 4/, /download-returns/), 'another mark is not the current one either');
  checkReturnsFormat({ schema: 'device-returns@1', format: RETURNS_FORMAT, jobs: [] }, 'x/index.json');
  checkReturnsFormat({ schema: 'something-else@1' }, 'x/index.json');
  checkReturnsFormat(null, 'x/index.json');
});

test('a compile that looks for its latest device returns does not take the ones of the previous version for them', async t => {
  const round = await mkdtemp(join(tmpdir(), 'older-returns-'));
  t.after(() => rm(round, { recursive: true, force: true }));
  const attempt = join(round, 'returns-1');
  await mkdir(attempt, { recursive: true });
  const job = { outcome: 'effective', job: 'a'.repeat(64), rows: [{ item: '1', verdict: 'no_verdict' }] };
  await writeFile(join(attempt, 'index.json'), JSON.stringify({ schema: 'device-returns@1', format: 2, run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', jobs: [job] }));
  await assert.rejects(() => latestReturns(round), refused(/是升级前的包下载的测试执行返还/, /重新下载/));
  await writeFile(join(attempt, 'index.json'), JSON.stringify({ schema: 'device-returns@1', format: RETURNS_FORMAT, run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', jobs: [job] }));
  assert.ok(await latestReturns(round), 'the same folder written by this version is read');
});

test('a recompose record of the first schema is refused as such, not as a record that does not belong to its case', () => {
  const run = { run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', items: [{ id: 'i1', fields: { source_ref: 's', node: 'n', case_id: 'c' } }] };
  const part = { run: run.run, items: [{ item: 'i1', slots: { record: [{ data: { schema: 'recompose-record@1', case: 'c' } }] } }] };
  assert.throws(() => assembleRecompose(run, [part], 'model@1'), refused(/测试用例 i1 的重组记录是升级前的 recompose-record@1/, /在新版 recompose 上重新做这次用例重组/));
});

test('a history file the previous version wrote is named as one', async t => {
  const older = { schema: 'device-history@1', run: 'run_01jacd5z8q3w7v9h2k4m6n8p0r', status: 'fetched', answer: { schema: 'run-history@1', runs: [{ run: 'run_01jacd5z8q3w7v9h2k4m6n8p0q', jobs: [{ job: 'a'.repeat(64), rows: [{ item: '1', dynamic_terminal: 'no_verdict' }] }] }] }, returns: [] };
  assert.equal(olderHistoryFile(older), true);
  assert.equal(olderHistoryFile({ ...older, answer: { runs: [{ jobs: [{ rows: [{ item: '1', verdict: 'inconc' }] }] }] } }), false);
  assert.equal(olderHistoryFile(null), false);
  const directory = await mkdtemp(join(tmpdir(), 'older-history-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'history.json'), JSON.stringify(older));
  const prior = await loadPriorDeviceHistory(directory, '1001', directory);
  assert.equal(prior.status, 'unavailable_from_hub');
  assert.deepEqual(prior.entries, []);
  assert.ok(prior.unavailable_reason?.includes('history.json') && prior.unavailable_reason.includes('download-run'), 'it names the file and the tool that fetches it again');
  const unreadable = await mkdtemp(join(tmpdir(), 'unreadable-history-'));
  t.after(() => rm(unreadable, { recursive: true, force: true }));
  await writeFile(join(unreadable, 'history.json'), JSON.stringify({ schema: 'something-else' }));
  const other = await loadPriorDeviceHistory(unreadable, '1001', unreadable);
  assert.equal(other.status, 'unavailable_from_hub');
  assert.notEqual(other.unavailable_reason, prior.unavailable_reason, 'a file an older pack wrote is told apart from one that cannot be read at all');
});
