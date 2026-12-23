// The open of a compile that may be cut into scopes (open-compile.ts --schedule): what the first open does with the selection, and what the open of a later scope takes from
// the first record and the index. Real files in a temporary work folder; the mind map reader, which starts a run at the Hub and a process, is given as a function that
// answers what the reader answers for a synthetic mind map (the cut itself is functions/compile-scopes.ts).
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initialSchedule, recordDelivery, saveSchedule, scopeFiles, selectionOf, type Schedule } from '../functions/compile-schedule.ts';
import { compileScopes } from '../functions/compile-scopes.ts';
import { namedCases } from '../functions/round-position.ts';
import { SYSEXITS } from '../functions/sysexits.ts';
import { scheduledOpen } from './open-compile.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(990000000000001000n + BigInt(i)));
const run = (name: string) => 'run_' + name.padEnd(26, '0');
const report = (cases: string[]) => ({ schema: 'mindmap-read@1', source_sha256: 'e'.repeat(64), cases: cases.map((autoid) => ({ autoid, excluded: [] })) });
const mindmap = (cases: string[]) => async () => report(cases);
const never = async (): Promise<unknown> => { throw new Error('the mind map reader is not asked for'); };
const inFolder = (): void => { process.chdir(mkdtempSync(join(tmpdir(), 'open-scopes-'))); };
const first = { schedule: 'open-compile.json', out: 'open-compile.json', hub: 'http://192.0.2.1:9/mcp', bearer: 'synthetic-token', subject: 'agile:mindmap:900001', skillsRoot: '.' };
/** What the environment says Circle runs at once, for the length of one call. */
async function circleRuns<T>(agents: string | undefined, call: () => Promise<T>): Promise<T> {
  const before = process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS;
  if (agents === undefined) delete process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS; else process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = agents;
  try { return await call(); } finally { if (before === undefined) delete process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS; else process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = before; }
}
const refusedAt = (path: string) => (error: unknown) => error instanceof Error && (error as { category?: string }).category === 'invalid_parameters' && (error as { path?: string }).path === path;

test('the first open cuts the selection into as many cases to a scope as Circle runs subagents at once, and opens the first scope as a compile of its own', async () => {
  inFolder();
  const cases = ids(75);
  const asked: string[][] = [];
  const reader = async (_root: string, hub: string, subject: string, bearer: string): Promise<unknown> => { asked.push([hub, subject, bearer]); return report(cases); };
  const { given, plan } = await circleRuns(undefined, () => scheduledOpen(first, reader));
  assert.deepEqual(asked, [[first.hub, first.subject, first.bearer]], 'the reader reads the mind map that was named, once');
  assert.deepEqual(given.selection!.groups.map((group) => group.length), [...Array(12).fill(6), 3], 'Circle runs 6 at once where nothing is set: 75 cases are twelve scopes of 6 and one of 3');
  assert.deepEqual([plan, given.selection!.cases, given.source, given.selection!.source, given.selection!.asked], [{ number: 1, total: 13, cases: 75 }, cases, 'src:' + 'e'.repeat(64), 'src:' + 'e'.repeat(64), namedCases({})]);
  assert.deepEqual([given.scope!.cases, 'exclude' in given, given.exclude], [cases.slice(0, 6), true, undefined], 'the first scope is opened with its slice, and the exclusions are in the cut');
  assert.ok(given.scope!.words.length > 0 && given.scope!.words !== given.selection!.words, 'it is opened with words that say which slice it is');
  assert.equal((await circleRuns('12', () => scheduledOpen(first, mindmap(cases)))).given.selection!.groups.length, 7, 'Circle set to 12: seven scopes');
  assert.equal((await circleRuns('1', () => scheduledOpen(first, mindmap(cases)))).given.selection!.groups.length, 75);
  assert.deepEqual(await circleRuns('256', () => scheduledOpen(first, mindmap(cases))), { given: {} }, 'a selection that fits one scope is a plain compile: nothing of the cut is given');
  assert.deepEqual(await circleRuns(undefined, () => scheduledOpen(first, mindmap(cases.slice(0, 6)))), { given: {} });
});

test('the member\'s scope file and exclusions are cut like the whole mind map, and kept as what he asked; a scope file of no more cases than a scope holds starts no reader', async () => {
  inFolder();
  const cases = ids(40), wanted = cases.slice(5, 25), scope = { words: '我的范围', cases: wanted };
  const { given } = await circleRuns(undefined, () => scheduledOpen({ ...first, scope, exclude: [wanted[1]!, wanted[9]!] }, mindmap(cases)));
  assert.deepEqual(given.selection!.cases, wanted.filter((id) => id !== wanted[1] && id !== wanted[9]), 'in mind-map order, less what he left out');
  assert.deepEqual([given.selection!.excluded, given.selection!.words, given.selection!.asked, given.scope!.words], [[wanted[1], wanted[9]], '我的范围', namedCases({ scope, exclude: [wanted[1], wanted[9]] }), '我的范围']);
  assert.deepEqual(await circleRuns(undefined, () => scheduledOpen({ ...first, scope: { words: '六条', cases: cases.slice(0, 6) } }, never)), { given: {} });
  await assert.rejects(circleRuns(undefined, () => scheduledOpen({ ...first, scope: { words: '不存在的', cases: [...cases.slice(0, 7), '990000000009999999'] } }, mindmap(cases))), refusedAt('scope.cases[7]'));
  await assert.rejects(circleRuns(undefined, () => scheduledOpen({ ...first, exclude: ['990000000009999999'] }, mindmap(cases))), refusedAt('exclude[0]'));
});

test('a folder that holds the scopes of an earlier compile is not written over', async () => {
  inFolder();
  mkdirSync('compile-scopes');
  await assert.rejects(circleRuns(undefined, () => scheduledOpen(first, never)), (error: unknown) => (error as { exitCode?: number }).exitCode === SYSEXITS.EX_TEMPFAIL);
});

/** A compile of ten cases cut into scopes of three, whose first scope ended with every case left out: its first record, and the index at the second scope, which is the scope that is next. */
async function opened(more: Record<string, unknown> = {}): Promise<{ index: Schedule; cases: string[] }> {
  inFolder();
  const cases = ids(10), cut = compileScopes({ report: report(cases), scope: { words: '我的范围', cases }, size: 3 });
  const selection = selectionOf(cut, { scope: { words: '我的范围', cases }, asked: namedCases({ scope: { cases } }) });
  const record = {
    schema: 'open-compile@1', ready: true, subject: first.subject, product: 'widget', build: 'Fixture_Build_A', booking: run('booking'), booking_acquired: true, version: 'v1',
    contract: 'doc:doc:runner-contract@' + 'a'.repeat(64), inventory: 'doc:doc:bed-topology@' + 'b'.repeat(64), profile: 'doc:doc:runtime-profile@' + 'c'.repeat(64),
    install_run: run('install'), install_job: 'j'.repeat(64), recompose_run: run('recompose1'), recompose_record: 'rec:' + 'a'.repeat(64), plan_run: run('plan1'), scope: cut.scopes[0], source: cut.source, spec: ['manual:file:规格书.md'], selection, ...more,
  };
  writeFileSync('open-compile.json', JSON.stringify(record));
  const index = recordDelivery(initialSchedule(record, selection), { plan_run: run('plan1'), recompose_run: run('recompose1'), cases: cut.scopes[0]!.cases.map((autoid) => ({ autoid, stage: 'excluded', excluded: '合成原因' })) });
  await saveSchedule(index);
  return { index, cases };
}
const later = { ...first, out: join('compile-scopes', '2', 'open-compile.json') };

test('the open of a later scope takes what the compile was opened with from its first record and its index, and follows the first plan run on the frozen mind map', async () => {
  const { index, cases } = await opened({ judge: 'model' });
  const { given, plan } = await scheduledOpen({ ...later, subject: 'agile:mindmap:another' }, never);
  assert.deepEqual(plan, { number: 2, total: 4, cases: 10 });
  assert.deepEqual(given, {
    subject: first.subject, product: 'widget', build: 'Fixture_Build_A', booking: run('booking'), bookingAcquired: true, version: 'v1',
    contract: 'doc:doc:runner-contract@' + 'a'.repeat(64), inventory: 'doc:doc:bed-topology@' + 'b'.repeat(64), profile: 'doc:doc:runtime-profile@' + 'c'.repeat(64),
    judge: 'model', scope: { words: '我的范围', cases: cases.slice(3, 6) }, exclude: undefined, spec: undefined, installRun: run('install'), bookingFallback: undefined,
    later: { source: index.source, knowledgeOf: run('plan1'), spec: ['manual:file:规格书.md'], offset: 3 },
  }, 'nothing of the launch is asked again: its mind map and its scope are not the compile\'s, and the installation is the one the first open verified');
  await opened();
  assert.equal((await scheduledOpen(later, never)).given.judge, 'plumb', 'a record that names no other judge is a Plumb compile');
});

test('the open of a later scope is refused for another file than the scope\'s own, and for a folder that holds no compile cut into scopes', async () => {
  await opened();
  await assert.rejects(scheduledOpen({ ...later, out: join('compile-scopes', '3', 'open-compile.json') }, never), refusedAt('--out'));
  assert.deepEqual(scopeFiles(1).open, later.out);
  writeFileSync('plain.json', JSON.stringify({ subject: first.subject, product: 'widget' }));
  await assert.rejects(scheduledOpen({ ...later, schedule: 'plain.json' }, never), refusedAt('--schedule'));
});
