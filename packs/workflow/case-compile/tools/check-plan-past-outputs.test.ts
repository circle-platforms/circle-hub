import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { forWriter, refusedInPlans, runCheckPlan } from './check-plan.ts';
import { buildTaskBrief } from './task-brief.ts';
import { keptRuns } from '../functions/device-runs.ts';
import { EXPECTED, EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import type { FlatCatalog } from '../testing/locked-tree.ts';

const RUN = join('rework-2', 'plan-run'), KEPT = join(RUN, 'past-outputs.json'), PLAN = join('cases', '00', 'plan', '00.json');
/** The log of a synthetic runner for one case: the answer to a read stands under the check that searched it. */
const logOf = (id: string, set: number, line: string): string => [`#######   step1: set`, `192.0.2.70 - sends command in config: demo set ${set}`, '#######   step2: read', '192.0.2.70 - sends command in enable: demo show', '#### Success Num 1: successed to find links in : ', 'demo show', line, 'ORBIT#', `#######   end case: ${id}`].map((text) => `2026-12-19 07:00:00 ${text}`).join('\n');
const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value)); };
const returned = async (dir: string, lines: ReadonlyArray<readonly [id: string, set: number, line: string]>): Promise<void> => {
  await put(join(dir, 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: lines.map(([item]) => ({ item, verdict: 'pass', log: `${item}.txt`, sessions: {} })) }] });
  for (const [id, set, line] of lines) await put(join(dir, `${id}.txt`), logOf(id, set, line));
};

test('an accepted plan is told what the command it reads has printed in the earlier runs, from what is read once for the plan run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-past-outputs-')), back = process.cwd(), f = fixture(), docs = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const twelve = Array.from({ length: 12 }, (_, n) => [`c${n}`, 10 + n, `links: ${20 + n} of 9, set ${10 + n}`] as const);
  const step = (object: string, method: string, line: string) => ({ object, method, args: [line], keywords: {}, description: '合成步骤' }), judged = { locator: { reference: EXPECTED_REF }, basis: 'model_judgment', rationale: '合成依据' };
  const check = async (text: string | null, change: (plan: Record<string, any>) => unknown = (plan) => plan) => {
    const plan = { schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', steps: [step('ORBIT_0', 'command', 'demo set 5'), step('ORBIT_0', 'command', 'demo show'), step('client', 'shell', 'echo SYNTHETIC_READY')], expects: [{ after: 3, locator: { reference: EXPECTED_REF } }, ...(text === null ? [] : [{ after: 2, text, ...judged }])] };
    await put(PLAN, change(plan) ?? plan);
    const { code, stdout } = await runCheckPlan(['--file', PLAN, '--run', RUN]);
    return { code, said: JSON.parse(stdout) as { ok: boolean; past_outputs?: string[]; problems: unknown[] } };
  };
  try {
    process.chdir(root);
    await writeDownload(RUN, frozenRun({ groups: [docs.group], sources: docs.sources, root: f.catalog.root, command_policy: f.catalog.policy, items: [{ id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: f.fields }] }), f.catalog as unknown as FlatCatalog, docs.objects);
    for (const dir of ['.', 'rework-2']) await put(join(dir, 'open-compile.json'), { schema: 'open-compile@1', build: 'build-1' });
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: RUN, plan_history: [{ run: 'r1', dir: 'plan-run' }], cases: twelve.map(([id], n) => ({ k: `${n}`, autoid: id, plan: { item: `n/${id}`, index: `${n}` } })) });
    assert.deepEqual((await check('links: 7 of 8, set 5')).said.past_outputs, undefined, 'nothing has come back yet');
    await returned('returns-1', twelve);
    assert.deepEqual([(await check(null, (plan) => { plan.steps[1].object = 'ORBIT_9'; })).said.ok, existsSync(KEPT)], [false, false], 'a plan that is refused and reads no such output has nothing to be read for');
    assert.deepEqual([(await check(null)).said.past_outputs, existsSync(KEPT)], [undefined, true], 'what an accepted one sends is looked for in the runs');

    const told = await check('links: 7 of 8, set 5');
    assert.deepEqual([told.code, told.said.ok, told.said.problems, told.said.past_outputs?.length], [0, true, [], 1]);
    const [fact] = told.said.past_outputs!;
    assert.ok(fact!.startsWith('/expects/1 ') && fact!.includes('12 outputs of "demo show"') && fact!.endsWith(' 12 have its form with the names, addresses and numbers of their own runs, and another value in the place of "8".'), fact);
    assert.equal((await check('links: 7 of 9, set 5')).said.past_outputs, undefined, 'how many links there are is new in every case, and what was set is shown');

    await rm('returns-1/c3.txt');
    assert.ok((await check('links: 7 of 6, set 5')).said.past_outputs?.[0]?.includes('12 outputs'), 'the logs are read once');
    // The file is sent in several steps, and the writer knows its place in the plan by the blocks it wrote.
    const { description: _shown, ...file } = { ...step('client', 'shell', ''), args: [], file: { path: '/tmp/a.py', content: 'x = 1\n'.repeat(700) } }, locator = { reference: EXPECTED_REF };
    const blocks = await check('', ({ steps, expects: _none, ...plan }) => ({ ...plan, blocks: [{ id: 'put', kind: 'STEP', call: file }, ...steps.slice(0, 2).map(({ description: _said, ...call }: Record<string, unknown>, n: number) => (n ? { id: 'see', kind: 'OBSERVE_ASSERT', call, assertions: [{ id: 'seen', output: 'see', op: 'abs_found', literal: EXPECTED, expectation: EXPECTED_REF, locator }] } : { id: 'set', kind: 'CONFIG', call }))],
      block_context: { preconditions: [], causal_links: [{ from: 'set', to: 'see', locator }], responders: [] }, obligations: [{ expectation: EXPECTED_REF, status: 'asserted', assertions: ['seen'] }] }));
    assert.deepEqual([blocks.said.problems, blocks.said.past_outputs?.map((one) => one.split(' ', 1)[0])], [[], ['/blocks/2/assertions/0']]);
    const refused = await check('links: 7 of 8, set 5', (plan) => { plan.steps[1].object = 'ORBIT_9'; });
    assert.deepEqual([refused.code, refused.said.past_outputs], [1, undefined]);
    await returned('returns-1-b2', [['c1', 11, 'links: 21 of 8, set 11']]);
    assert.equal((await check('links: 7 of 8, set 5')).said.past_outputs, undefined, 'a run that came back since is read too, and the answer before it is not kept');
  } finally { process.chdir(back); await rm(root, { recursive: true, force: true }); }
});

test('the analysis of a plan that ran and failed is told what the plan looked for and no output has', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-past-outputs-')), f = fixture(), docs = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } }), autoid = '990000000000000009';
  const twelve = Array.from({ length: 12 }, (_, n) => [`c${n}`, 10 + n, `links: ${20 + n} of 9, set ${10 + n}`] as const), at = (path: string): string => join(root, path), step = (line: string) => ({ object: 'ORBIT_0', method: 'command', args: [line], keywords: {}, description: `合成 ${line}` });
  const task = async (text: string): Promise<string> => {
    await put(at('rework-2/plans-1/00.json'), { item: 'synthetic-case', handling: 'handled', slots: { plan: [{ text: '合成计划', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [step('demo set 5'), step('demo show')], expects: [{ text, after: 2, basis: 'model_judgment', rationale: '合成依据', quote: { reference: EXPECTED_REF, text: EXPECTED } }] } }] } });
    return buildTaskBrief({ role: 'attribution', caseRef: autoid, briefPath: 'rework-2/returns-1', outPath: 'rework-2/analysis/00.json', runDir: RUN, itemPath: join(RUN, 'items', '00.json'), cwd: root });
  };
  try {
    const item = { id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: { ...f.fields, autoid } };
    await writeDownload(at(RUN), frozenRun({ groups: [docs.group], sources: docs.sources, root: f.catalog.root, command_policy: f.catalog.policy, items: [item] }), f.catalog as unknown as FlatCatalog, docs.objects);
    await put(at(join(RUN, 'items', '00.json')), item); await put(at('scope.md'), '只做这一条。\n');
    for (const dir of ['.', 'rework-2']) await put(at(join(dir, 'open-compile.json')), { schema: 'open-compile@1', build: 'build-1' });
    await put(at('pipeline.json'), { schema: 'compile-pipeline@1', plan_dir: RUN, plan_history: [{ run: 'r1', dir: 'plan-run' }], cases: [...twelve.map(([id], n) => ({ k: `${n + 1}`, autoid: id, plan: { item: `n/${id}`, index: `${n + 1}` } })), { k: '0', autoid, plan: { item: 'synthetic-case', index: '00' } }] });
    await returned(at('returns-1'), twelve);
    await put(at('rework-2/returns-1/index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: [{ item: autoid, verdict: 'fail', log: 'a.txt', sessions: {}, syntax_rejected: [], execution_refused: [] }] }] });
    await put(at('rework-2/returns-1/a.txt'), logOf(autoid, 5, 'links: 7 of 9, set 5').replace('Success Num 1: successed to find links in', 'Fail Num 1: fail to find links: 7 of 8, set 5 in'));
    const text = await task('links: 7 of 8, set 5');
    assert.match(text, /\n## What the program computed from this run\n### The runs of this very plan\n[^\n]*\n### What the plan asks of an output, tried on those of this compile so far, this run included\n- Step 2 looks for "links: 7 of 8, set 5"\. None of the 13 outputs of "demo show" in the earlier runs \(13 cases, 2 rounds\) has it\. 13 have its form with the names, addresses and numbers of their own runs, and another value in the place of "8"\.\n\n/, 'not what stands there instead, nor a line that shows it');
    assert.doesNotMatch(await task('links: 7 of 9, set 5'), /What the plan asks of an output/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('an accepted plan is told which of its commands the devices refused each time, whether it reads an output or not, and so is a finished one that waits for the devices', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cc-refused-before-')), back = process.cwd(), f = fixture(), docs = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } });
  const step = (object: string, method: string, line: string) => ({ object, method, args: [line], keywords: {}, description: '合成步骤' }), WHY = ['The synthetic seat is locked.', 'Failed to run the synthetic command'];
  const planOf = (line: string, item = 'synthetic-case') => ({ schema: 'plan-ir@1', item, handling: 'handled', text: '合成计划', steps: [step('ORBIT_0', 'command', line), step('client', 'shell', 'echo SYNTHETIC_READY')], expects: [{ after: 2, locator: { reference: EXPECTED_REF } }] });
  const check = async (plan: unknown) => { await put(PLAN, plan); const { code, stdout } = await runCheckPlan(['--file', PLAN, '--run', RUN]); return { code, said: JSON.parse(stdout) as { ok: boolean; refused_before?: string[]; refused_places?: string[]; past_outputs?: string[] }, writer: JSON.parse(forWriter(stdout)) as Record<string, unknown> }; };
  /** The device refused the setting of each of these cases. */
  const refused = async (dir: string, sets: readonly number[]): Promise<void> => {
    await put(join(dir, 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: sets.map((n) => ({ item: `c${n}`, verdict: 'fail', log: `c${n}.txt`, sessions: {}, syntax_rejected: [], execution_refused: [{ session: 'dut0.txt', prompt: 'ORBIT(config)#', command: `demo set ${n}`, reply: WHY }] })) }] });
    for (const n of sets) await put(join(dir, `c${n}.txt`), logOf(`c${n}`, n, 'links: 1 of 2'));
  };
  try {
    process.chdir(root);
    await writeDownload(RUN, frozenRun({ groups: [docs.group], sources: docs.sources, root: f.catalog.root, command_policy: f.catalog.policy, items: [{ id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: f.fields }] }), f.catalog as unknown as FlatCatalog, docs.objects);
    for (const dir of ['.', 'rework-2']) await put(join(dir, 'open-compile.json'), { schema: 'open-compile@1', build: 'build-1' });
    await put('pipeline.json', { schema: 'compile-pipeline@1', plan_dir: RUN, plan_history: [{ run: 'r1', dir: 'plan-run' }], cases: Array.from({ length: 5 }, (_, n) => ({ k: `${n}`, autoid: `c${n}`, plan: { item: `n/c${n}`, index: `${n}` } })) });
    /** What the pack keeps beside a plan run of the runs, and of its answers: the key of each. The third is read for the tasks of writers and analysts. */
    const keys = async (): Promise<string[]> => { await keptRuns({ root, run: RUN, knowledge: null, code: 'code-1' }); const of = async (name: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(join(RUN, name), 'utf8')) as Record<string, unknown>; return [(await of('past-outputs.json')).key as string, (await of('device-runs.json')).key as string, Object.keys((await of('check-plan-cache.json')).entries as object).at(-1)!]; };
    await refused('returns-1', [1]);
    const one = (await check(planOf('demo set 5'))).said;
    assert.match(one.refused_before!.join(), /^The plan sends "demo set 5"\. The device refused "demo set" in the one other case of this compile that has run with it on this build\. /);
    assert.equal(one.refused_places, undefined, 'its writer reads of one case, and no finished plan goes back for it');
    const before = await keys();
    assert.deepEqual([(await check(planOf('demo set 5'))).said, await keys()], [one, before], 'nothing has come back since, and the answer is the one that was kept');
    await refused('returns-1-b2', [2, 3]);
    // The very same plan is asked about again after a batch has come back, and none of the three gives it what was known before.
    const told = await check(planOf('demo set 5')), after = await keys();
    assert.deepEqual(after.map((key, n) => key === before[n]), [false, false, false]);
    const FACT = 'The plan sends "demo set 5". The device refused "demo set" in all 3 other cases of this compile that have run with it on this build. No run on this build so far shows it carried out. The device said "The synthetic seat is locked. / Failed to run the synthetic command" to "ORBIT(config)#demo set 3" (returns-1-b2/c3.txt), and the like in 2 more cases';
    assert.deepEqual([told.code, told.said.ok, told.said.refused_before, told.said.refused_places, told.said.past_outputs], [0, true, [FACT], ['/commands/demo/set'], undefined], 'the plan stays accepted');
    assert.deepEqual([told.writer.refused_before, 'refused_places' in told.writer], [[FACT], false], 'the places are for the pipeline');
    const other = [await check(planOf('demo show')), await check({ ...planOf('demo set 5'), steps: [step('ORBIT_9', 'command', 'demo set 5'), step('client', 'shell', 'echo SYNTHETIC_READY')] })];
    assert.deepEqual(other.map(({ said }) => [said.ok, said.refused_before]), [[true, undefined], [false, undefined]], 'a plan that does not send it, and one that the checks refuse');
    // What a pack of another version has kept, under a key that names its code, is not read for what this one keeps, and neither is what was kept of fewer returns.
    const kept = JSON.parse(await readFile(KEPT, 'utf8')) as { key: string; runs: Array<{ commands?: unknown }> };
    await put(KEPT, { ...kept, key: 'of-another-version', runs: kept.runs.map(({ commands: _none, ...run }) => run) });
    assert.deepEqual((await check(planOf('demo set 6'))).said.refused_before?.map((one) => one.slice(0, 28)), ['The plan sends "demo set 6".']);

    const ready = (k: string): string => join('cases', k, 'ready', '00.json'), OWN = f.fields.autoid;
    await put(ready('00'), planOf('demo set 7')); await put(ready('01'), planOf('demo show')); await put(ready('02'), '{');
    const waiting = ['00', '01', '02', '03'].map((k) => ({ file: ready(k), own: k === '00' ? OWN : `c${Number(k)}` }));
    const found = await refusedInPlans({ run: RUN, plans: waiting });
    assert.deepEqual(found.map(({ own, facts }) => [own, facts.map(({ place, at }) => [place, at])]), [[OWN, [['/commands/demo/set', ['"demo set 7"']]]], ['c1', []]], 'one that cannot be read has nothing to say, and holds up no other');
    assert.deepEqual((await refusedInPlans({ run: RUN, plans: [{ file: ready('00'), own: 'c1' }] })).map(({ facts }) => facts[0]?.said), ['The device refused "demo set" in all 2 other cases of this compile that have run with it on this build. No run on this build so far shows it carried out.'], 'what the case itself met is not counted');
    // A run that came back since and took the command ends it for the finished plans. A writer reads both numbers.
    await returned('returns-1-b3', [['c4', 4, 'links: 1 of 2']]);
    const mixed = (await check(planOf('demo set 5'))).said;
    assert.match(mixed.refused_before!.join(), /Of the 4 other cases of this compile that have run with "demo set" on this build, the device refused it in 3, and /);
    assert.deepEqual([mixed.refused_places, (await refusedInPlans({ run: RUN, plans: waiting.slice(0, 1) })).map(({ facts }) => facts.map((one) => [one.each, /the device refused it in 3, and /.test(one.said)]))], [undefined, [[[false, true]]]]);
    await rm('returns-1', { recursive: true }); await rm('returns-1-b2', { recursive: true }); await rm('returns-1-b3', { recursive: true });
    assert.deepEqual(await refusedInPlans({ run: RUN, plans: waiting }), [], 'nothing has come back');
  } finally { process.chdir(back); await rm(root, { recursive: true, force: true }); }
});
