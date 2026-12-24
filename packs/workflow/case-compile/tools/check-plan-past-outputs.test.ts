import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { runCheckPlan } from './check-plan.ts';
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
    assert.deepEqual([(await check(null)).said.past_outputs, existsSync(KEPT)], [undefined, false], 'a plan that reads no such output has nothing to be read for');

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
