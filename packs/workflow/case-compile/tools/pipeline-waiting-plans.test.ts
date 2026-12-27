// What has come back is held against the finished plans that wait for the devices (hear): on 2026-12-26 the devices had refused one command in every case of the first batch that sent it, and 136 of the 139 plans that waited sent the same.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { MAX_ROUNDS } from '../functions/delivery.ts';
import { batchesToSend, plansWaiting, usedRounds } from '../functions/round-position.ts';
import { EXPECTED_REF, fixture } from '../testing/blocks.ts';
import { draftRun } from '../testing/flow-bench.ts';
import { caseGroup, frozenRun, writeDownload } from '../testing/frozen-run.ts';
import type { FlatCatalog } from '../testing/locked-tree.ts';
import { collect, initState, main, next, positionOf, resume, withUnheard, type CaseState, type Gates, type PipelineState, type RunTool, type ToolRun } from './pipeline.ts';

process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '6';
const ok = (value: unknown = { ok: true }): ToolRun => ({ code: 0, stdout: JSON.stringify(value), stderr: '' });
const put = async (path: string, value: unknown): Promise<void> => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value)); };
const flagOf = (args: readonly string[], name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const two = (n: number): string => String(n).padStart(2, '0'), autoidOf = (n: number): string => `99000000000000${1000 + n}`;
const START = '/commands/widget/start', RULE = '/commands/widget/rule', OPEN = 'open-compile.json';
const FACT = (place: string): string => `The plan sends "${place.split('/').slice(2).join(' ')}". The device refused it in all 5 other cases of this compile that have run with it.`;

/** A compile with batches of two cases, whose plans say which places of the tree they send to. */
async function world(cases: number, sends: (n: number) => string[] = () => [START]) {
  process.chdir(await mkdtemp(join(tmpdir(), 'pipeline-waiting-')));
  for (let n = 0; n < cases; n++) {
    await put(join('recompose-run', 'items', `${two(n)}.json`), { id: `n/r${two(n)}`, fields: { case_id: autoidOf(n), node: `n/${two(n)}` } });
    await put(join('plan-run', 'items', `${two(n)}.json`), { id: `doc:${two(n)}`, fields: { autoid: autoidOf(n), title: `合成用例 ${two(n)}` }, location: { selector: `n/${two(n)}` } });
    await put(join('plan-run', 'briefs', `${two(n)}.md`), '合成简报');
  }
  const open = { plan_run: 'run_01planplanplanplanplan00', recompose_run: 'run_01recomposerecompose00', batches: Array.from({ length: Math.ceil(cases / 2) }, (_, b) => ({ batch: b + 1, total: Math.ceil(cases / 2), cases: [2 * b, 2 * b + 1].filter((n) => n < cases).map(autoidOf) })) };
  await put(OPEN, open); await put('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n');
  const state = await initState('recompose-run', 'plan-run', open, 'synthetic-model'); state.open = OPEN;
  for (const [n, c] of state.cases.entries()) {
    const plan = JSON.stringify({ plan: `${c.k} finished`, sends: sends(n) });
    Object.assign(c, { stage: 'ready', attempts: { recompose: 1, write: 1 }, record_accepted: true, ready_sha256: createHash('sha256').update(plan).digest('hex') });
    for (const dir of ['ready', 'plan']) await put(join('cases', c.k, dir, `${c.k}.json`), plan);
  }
  await put('pipeline.json', state);
  // What the devices have refused each time by now, and whether the check, the audit and the look of the program do their work.
  const now = { each: true, fact: FACT, refused: new Set<string>(), check: (_plan: string): object | undefined => undefined, sentBack: (_plan: string): boolean => false, look: true, task: true }, calls: Array<{ tool: string; args: string[] }> = [];
  const places = (file: string): string[] => ((JSON.parse(readFileSync(file, 'utf8')) as { sends?: string[] }).sends ?? []).filter((place) => now.refused.has(place));
  const run: RunTool = async (_skill, tool, args) => {
    calls.push({ tool, args });
    if (tool === 'task-brief.ts') return now.task || flagOf(args, '--role') !== 'write' ? ok('合成任务') : { code: 1, stdout: '', stderr: '合成：任务没有生成' };
    if (tool === 'refused-in-plans.ts') return now.look ? ok((JSON.parse(flagOf(args, '--plans')!) as Array<{ file: string; own: string }>).map(({ file, own }) => ({ own, facts: places(file).map((place) => ({ place, each: now.each, at: [place], heads: [now.fact(place).split('. ')[0]], said: now.fact(place).split('. ').slice(1).join('. '), lines: [] })) }))) : { code: 1, stdout: '', stderr: '合成：读不到' };
    if (tool === 'check-plan.ts') { const file = flagOf(args, '--file')!, found = places(file), problems = now.check(readFileSync(file, 'utf8')); return problems ? { ...ok({ mode: 'plan', ok: false, problems: [problems] }), code: 1 } : ok({ mode: 'plan', ok: true, problems: [], ...(found.length ? { refused_before: found.map(FACT), refused_places: found } : {}) }); }
    if (tool === 'fidelity-brief.ts') { const plans = flagOf(args, '--plans')!; for (const name of (await readdir(plans)).filter((one) => one.endsWith('.json'))) if (!readFileSync(join(plans, name), 'utf8').includes('"fidelity"')) await put(join(flagOf(args, '--out')!, name.replace('.json', '.aaaa1111.brief.json')), {}); return ok(); }
    if (tool === 'fidelity-apply.ts') {
      const plans = flagOf(args, '--plans')!, name = (await readdir(plans)).find((one) => one.endsWith('.json'))!, text = readFileSync(join(plans, name), 'utf8'), plan = JSON.parse(text) as object;
      if (now.sentBack(text)) { await put(join(flagOf(args, '--into')!, name), { ...plan, advised: true }); return ok({ ready: false, attention: [{ file: name, state: '未确认', message: '合成', english: 'synthetic finding' }], rows: [{ n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成' }] }); }
      await put(join(plans, name), { ...plan, fidelity: { by: 'synthetic' } }); return ok();
    }
    return ok();
  };
  const g: Gates = { run, hub: 'http://127.0.0.1:9/mcp', token: 'synthetic-token-1234', notes: [] };
  /** The batch came back, and with it the devices refused each time what `refused` names. */
  const back = async (batch: number, ...refused: string[]): Promise<void> => {
    const rows = open.batches[batch - 1]!.cases.map((item) => ({ item, verdict: 'fail', log: 'x.txt', sessions: {} }));
    await put(join(batch === 1 ? 'returns-1' : `returns-1-b${batch}`, 'index.json'), { schema: 'device-returns@1', format: 3, run: `run_m${batch}`, jobs: [{ outcome: 'effective', plan_run: 'run_p', rows }] });
    for (const place of refused) now.refused.add(place);
  };
  const merged = (batch: number, what: object, name = 'open-merge.json', n = 1): Promise<void> => put(join(batch === 1 ? `merge-${n}` : `merge-${n}-b${batch}`, name), { schema: name === 'open-merge.json' ? 'open-merge@1' : 'open-merge-state@1', plan_run: open.plan_run, ...what });
  const at = (n: number): CaseState => state.cases[n]!, ready = (n: number): string => readFileSync(join('cases', two(n), 'ready', `${two(n)}.json`), 'utf8'), writes = (n: number, plan: object | string): Promise<void> => put(join('cases', two(n), 'plan', `${two(n)}.json`), plan);
  const where = async (batch?: number) => { await put('pipeline.json', state); return (await positionOf({ state: 'pipeline.json', open: OPEN, recomposeDir: 'recompose-run', planDir: 'plan-run', ...(batch === undefined ? {} : { batch }) }, {})).state!; };
  /** Every auditor that is asked for the case does its work. */
  const audited = async (n: number): Promise<void> => {
    for (let asked = 0; at(n).stage === 'auditing' && asked < 6; asked++) {
      for (const name of await readdir(join('cases', two(n), 'audit'))) if (name.endsWith('.brief.json')) await put(join('cases', two(n), 'audit', name.replace('.brief.', '.verdict.')), {});
      await next(state, `审计 ${two(n)}`, g);
    }
  };
  const asked = (): string[][] => calls.filter((call) => call.tool === 'refused-in-plans.ts').map(({ args }) => (JSON.parse(flagOf(args, '--plans')!) as Array<{ own: string }>).map(({ own }) => two(Number(own.slice(-4)) - 1000)));
  const notes = (n: number): string[] => calls.filter((call) => call.tool === 'task-brief.ts' && flagOf(call.args, '--case') === autoidOf(n) && flagOf(call.args, '--role') === 'write').map(({ args }) => flagOf(args, '--note') ?? '');
  return { state, g, now, calls, back, merged, at, ready, writes, where, audited, asked, notes };
}
const stages = (state: PipelineState): string => state.cases.map((c) => c.stage).join(' ');
const rounds = (c: CaseState): unknown[] => [c.device_rounds, c.audit_rounds, c.unwritten_rounds, c.prior?.length];

test('what came back is held once against every finished plan that waits for the devices, and the ones that send what was refused each time go to a writer first, with none of their rounds used', async () => {
  const { state, g, back, merged, at, ready, where, asked, notes } = await world(12, (n) => (n === 3 ? [RULE] : [START]));
  // Batch 1 is back; batch 5 is out, and one of its cases was still written when it went. The others do not run now: they passed, run again as they are, or are left out.
  await merged(1, { merge_run: 'run_m1' }); await merged(5, { merge_run: 'run_m5', without: [autoidOf(9)] }); await back(1, START);
  Object.assign(at(4), { stage: 'auditing', audits: 1, action: { label: '审计 04', subagent_type: 'case-fidelity:fidelity-auditor', description: 'x' } });
  Object.assign(at(5), { again: {} }); Object.assign(at(6), { passed_before: 'returns-0', device_passed: true }); Object.assign(at(7), { passed_in: 'returns-0' }); Object.assign(at(10), { stage: 'excluded', excluded: 'x' }); Object.assign(at(11), { device_passed: true });
  assert.deepEqual((await plansWaiting(state)).map((c) => c.k), ['02', '03', '09', '11']);
  const before = ready(2), digest = (await where()).unheard;
  assert.match(String(digest), /^[0-9a-f]{64}$/, 'the position says that there is something to hear');
  const step = await resume(state, g, true);
  assert.deepEqual([asked(), stages(state)], [[['02', '03', '09']], 'ready ready writing ready auditing ready ready ready ready writing excluded ready'], 'one reading for all of them, and nobody is asked of the others');
  assert.deepEqual([step.actions.map((a) => a.label), step.came], [['编写 02', '编写 09'], [{ what: 'refused_elsewhere', cases: { n: 2, cases: [2, 9].map((n) => ({ autoid: autoidOf(n), title: `合成用例 ${two(n)}` })) } }]]);
  assert.deepEqual(notes(2), [`The plan in the plan file is finished and waits for the devices. The runs of other cases that have come back say this of its commands: ${FACT(START)} The plan may be handed in as it is, or it may be changed.`]);
  assert.deepEqual(at(2).review, ['第 1 版自动化用例里有命令，在以前执行过的其他用例里多次被设备拒绝，先由编写子代理决定要不要改']);
  assert.deepEqual([rounds(at(2)), at(2).attempts.write, at(2).told_refused, at(2).ready_sha256, ready(2)], [[undefined, undefined, undefined, undefined], 2, [START], undefined, before], 'a case that is shown to a writer again uses none of its rounds, and its finished plan stays where it is; the number of its writers goes on, for plans and tasks are named by it');
  assert.deepEqual([(await where()).unheard, asked().length], [undefined, 1]);
  await resume(state, g, true);
  assert.equal(asked().length, 1, 'nothing has come back since');
  // The one that was at its audit when the batch came back is asked about as soon as it waits.
  await audited4();
  assert.deepEqual([asked().at(-1), at(4).stage], [['04'], 'writing']);
  async function audited4(): Promise<void> { await put(join('cases', '04', 'audit', '04.aaaa1111.brief.json'), {}); await put(join('cases', '04', 'audit', '04.aaaa1111.verdict.json'), {}); await next(state, '审计 04', g); }
});

test('its writer may hand the plan in as it was: it waits for the devices again at once, without another audit, and is not shown to anybody for that command again, however much comes back', async () => {
  const { state, g, back, at, ready, where, asked, notes, calls, writes } = await world(8, (n) => (n === 2 ? [START, RULE] : n === 3 ? [RULE] : []));
  const draft = { schema: 'plan-ir@1', item: 'doc:02', handling: 'handled', text: '合成', steps: [], expects: [], sends: [START, RULE] };
  await writes(2, draft); await put(join('cases', '02', 'source', '02.json'), draft); at(2).told = ['用户决定：合成']; at(2).unsettled_rounds = 1;
  await back(1, START); await resume(state, g, true);
  const before = ready(2);
  assert.deepEqual([stages(state).split(' ').slice(2, 4), at(2).told, asked()], [['writing', 'ready'], undefined, [['02', '03', '04', '05', '06', '07']]]);
  // He says in it what he could not settle: it is the same plan all the same, and what he says is kept with its draft.
  await writes(2, { ...JSON.parse(readFileSync(join('cases', '02', 'plan', '02.json'), 'utf8')) as object, unsettled: ['合成：没有弄清'] });
  await next(state, '编写 02', g);
  assert.deepEqual([at(2).stage, ready(2), at(2).finished, at(2).carry, rounds(at(2))], ['ready', before, undefined, undefined, [undefined, undefined, undefined, undefined]]);
  assert.match(readFileSync(join('cases', '02', 'source', '02.json'), 'utf8'), /没有弄清/);
  assert.deepEqual([at(2).review!.at(-1), at(2).told, at(2).unsettled_rounds], ['编写子代理决定不改，原来写好的那一份照样测试执行', ['用户决定：合成'], 1], 'what the state said of that plan it says again');
  assert.deepEqual([calls.filter((call) => call.tool === 'fidelity-brief.ts').length, (await where()).unheard, asked().length], [0, undefined, 1]);
  await back(3);
  assert.match(String((await where()).unheard), /^[0-9a-f]{64}$/);
  await resume(state, g, true);
  assert.deepEqual([asked().at(-1), at(2).stage, notes(2).length], [['02', '03', '06', '07'], 'ready', 1], 'it is held against the new returns, and nobody is told again what the case was told');
  // Another command that the devices refuse is news.
  await back(4, RULE); await resume(state, g, true);
  assert.deepEqual([at(2).stage, at(3).stage, at(2).told_refused, notes(2).length], ['writing', 'writing', [START, RULE], 2]);
  assert.ok(notes(2)[1]!.includes(FACT(RULE)) && !notes(2)[1]!.includes(FACT(START)), notes(2)[1]);
  assert.deepEqual([rounds(at(2)), usedRounds(at(2))], [[undefined, undefined, undefined, undefined], 0]);
});

test('a second review followed by a changed plan no longer reports using the earlier plan', async () => {
  const { state, g, back, at, ready, writes, audited } = await world(8, n => n === 2 ? [START, RULE] : []);
  await back(1, START); await resume(state, g, true);
  await next(state, '编写 02', g);
  const earlier = at(2).review!.at(-1)!;
  await back(3, RULE); await resume(state, g, true);
  await writes(2, { plan: 'changed', sends: [] }); await next(state, '编写 02', g); await audited(2);
  assert.equal(JSON.parse(ready(2)).plan, 'changed');
  assert.ok(!at(2).review?.includes(earlier));
});

test('a writer may change it: the new plan goes through the checks and the audit, and a workbook that was made ready with the plan before does not go to the devices', async () => {
  const { state, g, back, merged, at, ready, where, audited, writes } = await world(6);
  await merged(1, { merge_run: 'run_m1' }); await collect(state, 'plans-1');
  await merged(2, { step: 'start_merge_run', plans: 'plans-1' }, 'merge-state.json'); await merged(3, { step: 'start_merge_run', plans: 'plans-1' }, 'merge-state.json');
  await back(1); await resume(state, g, true);
  assert.deepEqual(await Promise.all([2, 3].map(async (batch) => { const { merge } = await where(batch); return [merge.dir, merge.in_progress]; })), [['merge-1-b2', true], ['merge-1-b3', true]], 'nothing speaks against these plans');
  await back(1, START); await put('returns-1/index.json', { ...JSON.parse(readFileSync('returns-1/index.json', 'utf8')) as object, again: 1 });
  Object.assign(at(4), { told_refused: [START] }); Object.assign(at(5), { told_refused: [START] });
  await resume(state, g, true);
  assert.equal(stages(state), 'ready ready writing writing ready ready');
  assert.deepEqual([(await where(2)).merge.in_progress, (await where(3)).merge.in_progress], [undefined, true], 'the batch whose plans stay goes on with what was made ready');
  assert.deepEqual(await batchesToSend(state), { settled: [3], partly: [] });
  // The other batch goes out meanwhile, from a collection that these two are not in.
  await collect(state, 'plans-2', true);
  assert.deepEqual((await readdir('plans-2')).sort(), ['00.json', '01.json', '04.json', '05.json']);
  await writes(2, { plan: '02 another', sends: [] }); await next(state, '编写 02', g); await audited(2);
  await next(state, '编写 03', g);
  assert.deepEqual([stages(state), JSON.parse(ready(2)).plan, JSON.parse(ready(3)).plan, at(2).finished, at(2).attempts.write], ['ready ready ready ready ready ready', '02 another', '03 finished', undefined, 2]);
  const { merge, plans } = await where(2);
  assert.deepEqual([merge.dir, merge.in_progress, plans.dir], ['merge-2-b2', undefined, 'plans-3'], 'it is merged anew from the plans as they are now, also for the case whose plan stayed');
  await collect(state, 'plans-3'); await merged(2, { step: 'start_merge_run', plans: 'plans-3' }, 'merge-state.json', 2);
  assert.deepEqual([(await where(2)).merge.dir, (await where(2)).merge.in_progress, JSON.parse(readFileSync('plans-3/02.json', 'utf8')).plan], ['merge-2-b2', true, '02 another']);
});

test('where no writer leaves another plan that goes to the devices, the finished one goes there as it was: the case loses neither its run nor a round by having been told', async () => {
  const blocked = async (w: Awaited<ReturnType<typeof world>>): Promise<void> => { for (let n = 0; n < 2; n++) await next(w.state, '编写 02', w.g, false, undefined, true, false, undefined, '合成：写不成'); };
  const ways: Array<{ name: string; words: RegExp; rounds?: number; does(w: Awaited<ReturnType<typeof world>>): Promise<unknown> }> = [
    { name: 'two writers in a row are blocked', words: /^编写没有交出新的自动化用例，改用原来写好的那一份测试执行$/, does: blocked },
    { name: 'the checks refuse what two writers leave', words: /^写好的自动化用例没有通过检查，改用原来写好的/, does: async (w) => { w.now.check = (plan) => (plan.includes('another') ? { pointer: '/steps/0', message: 'synthetic' } : undefined); for (const n of [1, 2]) { await w.writes(2, { plan: `02 another ${n}`, sends: [] }); await next(w.state, '编写 02', w.g); } } },
    { name: 'the audit sends both back, and the case has a round left after this one', words: /^写好的自动化用例没有通过审核，改用原来写好的/, does: async (w) => { w.now.sentBack = (plan) => plan.includes('another'); for (const n of [1, 2]) { await w.writes(2, { plan: `02 another ${n}`, sends: [] }); await next(w.state, '编写 02', w.g); await w.audited(2); } } },
    { name: 'the writer leaves the case out', words: /^合成：不写，改用原来写好的/, does: async (w) => { await w.writes(2, { handling: 'skipped', reason: '合成：不写。', sends: [] }); await next(w.state, '编写 02', w.g); } },
    { name: 'the writer names a check that the executor lacks', words: /^执行器还不能比较前后两次读数，改用原来写好的/, does: async (w) => { await draftRun(w.state.plan_run, 4); await next(w.state, '编写 02', w.g, false, undefined, true, false, 'same', '合成：要比较两次读数'); } },
    { name: 'the task of the writer cannot be made', words: /^给编写子代理的任务没有生成，改用原来写好的/, does: async () => undefined },
    { name: 'the call brings no answer', words: /^编写没有交回结果，也没有留下新的自动化用例，改用原来写好的/, does: async (w) => { await put('pipeline.json', w.state); const write = process.stdout.write; process.stdout.write = (() => true) as typeof write; try { assert.equal(await main(['stop-case', '--state', 'pipeline.json', '--case', '02', '--reason', '合成：没有回答'], async () => [], w.g.run), 0); } finally { process.stdout.write = write; } Object.assign(w.state, JSON.parse(readFileSync('pipeline.json', 'utf8'))); } },
  ];
  for (const { name, words, does } of ways) for (const last of [false, true]) {
    const w = await world(4, (n) => (n === 2 ? [START] : [])), used = last ? { device_rounds: MAX_ROUNDS - 1 } : {}, before = w.ready(2);
    Object.assign(w.at(2), used); if (name.startsWith('the task')) w.now.task = false;
    await w.back(1, START); await resume(w.state, w.g, true);
    await does(w);
    const c = w.state.cases[2]!;
    // In its last round the newest plan goes with what the audit found in it, as without this (the owner's rule of 2026-12-25).
    if (last && name.startsWith('the audit sends')) { assert.deepEqual([c.stage, JSON.parse(w.ready(2)).plan, c.finished], ['ready', '02 another 2', undefined], name); continue; }
    assert.deepEqual([c.stage, w.ready(2), readFileSync(join('cases', '02', 'plan', '02.json'), 'utf8'), c.finished, c.stopped, c.stop_kind, c.carry], ['ready', before, before, undefined, undefined, undefined, undefined], `${name}${last ? ', in the last round' : ''}`);
    assert.match(c.review!.at(-1)!, words, name);
    assert.equal(usedRounds(c), last ? MAX_ROUNDS - 1 : 0, name);
    // It does not come back for what it was told, and nothing holds its batch.
    await resume(w.state, w.g, true);
    assert.deepEqual([c.stage, (await w.where(2)).unheard, stages(w.state)], ['ready', undefined, 'ready ready ready ready'], name);
  }
});

test('a plan whose writer was at work when the batch came back is held against it as well, for nothing says that he has read it', async () => {
  const { state, g, back, at, notes, writes, audited, now } = await world(6, () => []);
  Object.assign(at(2), { stage: 'accepted' }); await resume(state, g);
  assert.equal(at(2).stage, 'writing');
  now.refused.clear(); await back(1, START);
  await writes(2, { plan: '02 another', sends: [START] }); await next(state, '编写 02', g); await audited(2);
  assert.deepEqual([at(2).stage, at(2).told_refused, notes(2).length, notes(2)[1]!.includes(FACT(START))], ['writing', [START], 2, true]);
  // The next one was sent with these returns there: his own check has told him.
  await writes(2, { plan: '02 a third one', sends: [START] }); await next(state, '编写 02', g); await audited(2); await resume(state, g, true);
  assert.deepEqual([at(2).stage, notes(2).length, usedRounds(at(2))], ['ready', 2, 0]);
});

test('a case that waited for a place is told what the runs say when its writer is sent, and not what they said when it was heard', async () => {
  const { state, g, now, back, merged, at, notes } = await world(8, (n) => (n > 1 ? [START, ...(n === 3 ? [RULE] : [])] : []));
  await merged(1, { merge_run: 'run_m1' }); state.width = 1; process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '1';
  try {
    await back(1, START); await resume(state, g, true);
    assert.deepEqual([notes(2).length, notes(3).length, at(3).stage, at(3).carry!.includes(FACT(START))], [1, 0, 'accepted', true]);
    // Meanwhile a batch is back that was carried out with it, and another command was refused.
    now.fact = (place) => `The plan sends "${place}". The device refused it in 5, and carried it out in 2.`;
    await back(3, RULE); await next(state, '编写 02', g);
    assert.deepEqual([at(3).stage, notes(3).length], ['writing', 1]);
    assert.ok(notes(3)[0]!.includes(now.fact(START)) && !notes(3)[0]!.includes(FACT(START)) && !notes(3)[0]!.includes(now.fact(RULE)), notes(3)[0]);
    // Where the look cannot be had he reads what is known.
    now.look = false; await back(4); await next(state, '编写 03', g);
    assert.ok(notes(4)[0]?.includes(FACT(START)), notes(4)[0]);
  } finally { process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '6'; }
});

test('plans that do not send the command are held up by none that do: their batches go to the devices without these, however many wait for a writer, also where a workbook was made ready with one of them', async () => {
  const { state, g, back, merged, at, where } = await world(20, (n) => (n > 1 && (n % 6 === 2 || n % 6 === 4) ? [START] : []));
  // Six cases in each batch, two of which send it: six go back in all, and there are fewer places for writers.
  const open = JSON.parse(readFileSync(OPEN, 'utf8')) as { batches: Array<{ cases: string[] }> }, of = (from: number, to: number): string[] => Array.from({ length: to - from }, (_, n) => autoidOf(from + n));
  open.batches = [of(0, 2), of(2, 8), of(8, 14), of(14, 20)].map((cases, n) => ({ batch: n + 1, total: 4, cases })) as never;
  await put(OPEN, open);
  for (const [n, c] of state.cases.entries()) if (n > 1) c.batch = n < 8 ? 2 : n < 14 ? 3 : 4;
  await merged(1, { merge_run: 'run_m1' }); await collect(state, 'plans-1'); await merged(2, { step: 'start_merge_run', plans: 'plans-1' }, 'merge-state.json');
  state.width = 2; process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '2';
  try {
    await back(1, START); await resume(state, g, true);
    const late = state.cases.filter((c) => c.finished !== undefined).map((c) => c.k), waiting = state.cases.filter((c) => c.stage === 'accepted').length;
    assert.ok(waiting > 0 && late.length <= 6 && late.length > 2, stages(state));
    assert.deepEqual((await batchesToSend(state)).partly.toSorted(), [2, 3, 4], stages(state));
    assert.deepEqual([(await where(2)).merge.dir, (await where(2)).merge.can_go], ['merge-2-b2', true]);
    // Where the plans beside them had gone back too the batch goes as one, as long as others wait for a place.
    for (const n of [9, 11]) at(n).told_refused = [START];
    assert.deepEqual((await batchesToSend(state)).partly.toSorted(), [2, 4], stages(state));
    for (const n of [9, 11]) delete at(n).told_refused;
    // A case that is written for the first time holds its batch as before.
    Object.assign(at(9), { stage: 'accepted' });
    assert.deepEqual((await batchesToSend(state)).partly.toSorted(), [2, 4]);
  } finally { process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '6'; }
});

test('a collection that was made while a case went back to its writer has the plan before, whatever number was noted: nothing is merged from it', async () => {
  const { state, g, back, merged, at, ready, where, audited, writes } = await world(6, (n) => (n === 2 ? [START] : []));
  await merged(1, { merge_run: 'run_m1' }); await back(1, START); await resume(state, g, true);
  // The number was read before the collection was there, and the collection has the plan that the case had until then.
  await put(join('plans-1', '02.json'), ready(2)); for (const n of [0, 1, 3, 4, 5]) await put(join('plans-1', `${two(n)}.json`), ready(n)); at(2).uncollected = 0;
  await merged(2, { step: 'start_merge_run', plans: 'plans-1' }, 'merge-state.json');
  await writes(2, { plan: '02 another', sends: [] }); await next(state, '编写 02', g); await audited(2);
  assert.deepEqual([at(2).stage, (await where(2)).merge.in_progress, (await where(2)).merge.dir], ['ready', undefined, 'merge-2-b2']);
  await collect(state, 'plans-2'); await merged(2, { step: 'start_merge_run', plans: 'plans-2' }, 'merge-state.json', 2);
  assert.equal((await where(2)).merge.in_progress, true, 'what was collected since has it');
});

test('a new plan that the checks took and whose audit was not made stays: neither a lost answer nor another version of the pack puts the finished one back over it', async () => {
  const { state, g, back, at, ready, writes } = await world(6);
  await back(1, START); await resume(state, g, true);
  await writes(2, { plan: '02 another', sends: [] }); await next(state, '编写 02', g);
  assert.equal(at(2).stage, 'auditing');
  await put('pipeline.json', state); const write = process.stdout.write; process.stdout.write = (() => true) as typeof write;
  try { assert.equal(await main(['stop-case', '--state', 'pipeline.json', '--case', '02', '--reason', '合成：没有回答'], async () => [], g.run), 0); } finally { process.stdout.write = write; }
  const c = (JSON.parse(readFileSync('pipeline.json', 'utf8')) as PipelineState).cases[2]!;
  assert.deepEqual([c.stage, c.stop_kind, JSON.parse(readFileSync(join('cases', '02', 'plan', '02.json'), 'utf8')).plan, JSON.parse(ready(2)).plan, usedRounds(c)], ['stopped', 'audit_unanswered', '02 another', '02 finished', 0]);
});

test('the new plan of a case that had used its second try of the round has one of its own, and where the finished plan comes back so does the mark', async () => {
  const { state, g, now, back, at, ready, writes, audited } = await world(6);
  at(2).audit_rewrite = 1; at(3).audit_rewrite = 1; at(3).write_again = 1;
  await back(1, START); await resume(state, g, true);
  assert.deepEqual([at(2).audit_rewrite, at(3).write_again], [undefined, undefined]);
  now.sentBack = (plan) => plan.includes('another one');
  await writes(2, { plan: '02 another one', sends: [] }); await next(state, '编写 02', g); await audited(2);
  assert.equal(at(2).stage, 'writing', 'sent back once, and written once more');
  await writes(2, { plan: '02 a third', sends: [] }); await next(state, '编写 02', g); await audited(2);
  assert.deepEqual([at(2).stage, JSON.parse(ready(2)).plan], ['ready', '02 a third']);
  await next(state, '编写 03', g);
  assert.deepEqual([at(3).stage, at(3).audit_rewrite, at(3).write_again], ['ready', 1, 1]);
});

test('a finished plan whose audit ends while the position is read is no plan that has been heard: the position asks for it before its batch goes', async () => {
  const { state, back } = await world(6);
  await back(1, START);
  const waiting = state.cases.filter((c) => c.stage === 'ready' && c.device_passed !== true), save = (stage: CaseState['stage']): Promise<void> => { for (const c of waiting) c.stage = stage; return writeFile('pipeline.json', JSON.stringify(state)); };
  assert.ok(waiting.length > 0);
  const read = (between: () => Promise<void>) => withUnheard('pipeline.json', async () => { await between(); return { state: {} } as unknown as Awaited<ReturnType<typeof positionOf>>; });
  await save('auditing');
  assert.equal((await read(async () => undefined)).state!.unheard, undefined, 'nobody waits');
  assert.match(String((await read(() => save('ready'))).state!.unheard), /^[0-9a-f]{64}$/);
});

test('what a case is owed it is told once, also where a run has passed with the command by then: a plan that was not finished when the batch came back is asked about when it is', async () => {
  const { state, g, now, back, at, notes, audited } = await world(8, (n) => (n > 1 ? [START] : []));
  await put(join('cases', '04', 'audit', '04.aaaa1111.brief.json'), {}); Object.assign(at(4), { stage: 'auditing', audits: 1, action: { label: '审计 04', subagent_type: 'case-fidelity:fidelity-auditor', description: 'x' } });
  await back(1, START); await resume(state, g, true);
  assert.deepEqual([at(4).owed_refused, at(2).owed_refused], [[START], undefined]);
  // A batch passes with it: the command counts as refused each time no longer.
  now.each = false; now.fact = (place) => `The plan sends "${place}". The device refused it in 5, and in 7 more the case passed.`;
  await back(4); await audited(4);
  assert.deepEqual([at(4).stage, at(4).owed_refused, at(4).told_refused, notes(4).length], ['writing', undefined, [START], 1]);
  assert.ok(notes(4)[0]!.includes(now.fact(START)));
  // One that is owed nothing is not sent back for it any more.
  delete at(5).told_refused; delete at(5).heard; Object.assign(at(5), { stage: 'ready' }); delete at(5).finished; await resume(state, g, true);
  assert.equal(notes(5).length, 1, 'only for what it was told when the batch came back');
});

test('a case in its last round goes to a writer too, one that has used them all does not, and nobody is asked in a run for delivery; where the look cannot be had the plans go as they would without it', async () => {
  const { state, g, back, at, asked, where } = await world(8);
  at(2).device_rounds = MAX_ROUNDS - 1; at(3).device_rounds = MAX_ROUNDS;
  state.volume = { n: 1 }; await back(1, START);
  assert.deepEqual([await plansWaiting(state), (await where()).unheard], [[], undefined]);
  delete state.volume; await resume(state, g, true);
  assert.deepEqual([at(2).stage, at(3).stage, asked().length, (await where()).unheard], ['writing', 'ready', 1, undefined], 'and the one that nobody writes for has been heard');
  const w = await world(4);
  w.now.look = false; await w.back(1, START);
  const step = await resume(w.state, w.g, true);
  assert.deepEqual([stages(w.state), step.came, w.g.notes, (await w.where()).unheard], ['ready ready ready ready', undefined, ['没能用取回的设备输出检查还没有执行的自动化用例，它们照样测试执行'], undefined]);
});

test('no plan goes round for ever: as many commands as are refused bring a case back at most so often, and each time its batch goes on', async () => {
  const PLACES = Array.from({ length: 6 }, (_, n) => `/commands/widget/p${n}`), { state, g, back, at, asked, writes, audited, where } = await world(14, (n) => (n === 2 || n === 3 ? PLACES : []));
  let wrote = 0;
  for (const [n, place] of PLACES.entries()) {
    // Another batch comes back each time, and with it one more command that was refused each time. The writer of 02 hands its plan in as it is, that of 03 writes another one that sends the same.
    await back(n === 0 ? 1 : n + 2, place);
    await resume(state, g, true);
    assert.deepEqual([at(2).stage, at(3).stage], ['writing', 'writing'], place);
    await next(state, '编写 02', g); await writes(3, { plan: `03 another ${++wrote}`, sends: PLACES }); await next(state, '编写 03', g); await audited(3);
    assert.deepEqual([at(2).stage, at(3).stage, (await where(2)).unheard, (await batchesToSend({ ...state, cases: [...state.cases, { ...at(13), stage: 'writing' }] })).settled.includes(2)], ['ready', 'ready', undefined, true], place);
  }
  for (let n = 0; n < 3; n++) { await put('returns-1/index.json', { ...JSON.parse(readFileSync('returns-1/index.json', 'utf8')) as object, again: n }); await resume(state, g, true); }
  assert.deepEqual([at(2).stage, at(3).stage, at(2).told_refused!.length, usedRounds(at(2)), usedRounds(at(3))], ['ready', 'ready', 6, 0, 0]);
  assert.ok(asked().length <= 9, `${asked().length}`);
});

test('the command reads the plans and the returns by itself: the position asks for it before a batch is merged, and not after it', async () => {
  process.chdir(await mkdtemp(join(tmpdir(), 'pipeline-waiting-')));
  const f = fixture(), docs = caseGroup({ contract: f.contractDoc, profile: f.profileDoc, manifest: f.inventory }, { leases: { now: '2026-10-23T02:00:00.000Z', entries: [] } }), own = f.fields.autoid, step = (object: string, method: string, line: string) => ({ object, method, args: [line], keywords: {}, description: '合成步骤' });
  await writeDownload('plan-run', frozenRun({ run: 'run_01planplanplanplanplan00', groups: [docs.group], sources: docs.sources, root: f.catalog.root, command_policy: f.catalog.policy, items: [{ id: 'synthetic-case', label: '合成', location: EXPECTED_REF, fields: f.fields }] }), f.catalog as unknown as FlatCatalog, docs.objects);
  await put(OPEN, { schema: 'open-compile@1', build: 'build-1', plan_run: 'run_01planplanplanplanplan00', batches: [{ batch: 1, total: 2, cases: ['c1', 'c2'] }, { batch: 2, total: 2, cases: [own, 'c4'] }] });
  const plan = JSON.stringify({ schema: 'plan-ir@1', item: 'synthetic-case', handling: 'handled', text: '合成计划', steps: [step('ORBIT_0', 'command', 'demo set 5'), step('client', 'shell', 'echo SYNTHETIC_READY')], expects: [{ after: 2, locator: { reference: EXPECTED_REF } }] });
  for (const dir of ['ready', 'plan']) await put(join('cases', '00', dir, '00.json'), plan);
  const one = (k: string, autoid: string, item: string, stage: string): object => ({ k, autoid, title: '合成', recompose: { index: k, item: `n/r${k}` }, plan: { index: k, item }, stage, attempts: { recompose: 1, write: 1 }, record_accepted: true });
  // The one place is taken, so nobody is sent yet.
  await put('pipeline.json', { schema: 'compile-pipeline@1', width: 1, model: 'synthetic-model', recompose_run: 'run_01recomposerecompose00', plan_run: 'run_01planplanplanplanplan00', recompose_dir: 'recompose-run', plan_dir: 'plan-run', records_dir: 'records', open: OPEN, judge: 'model', cases: [one('00', own, 'synthetic-case', 'ready'), one('01', 'c1', 'n/c1', 'ready'), one('02', 'c2', 'n/c2', 'ready'), { ...one('04', 'c4', 'n/c4', 'writing'), action: { label: '编写 04', subagent_type: 'case-compile:compile-writer', description: 'x' } }] });
  await put(join('returns-1', 'index.json'), { schema: 'device-returns@1', format: 3, run: 'run_m1', jobs: [{ outcome: 'effective', plan_run: 'run_p', rows: ['c1', 'c2'].map((item, n) => ({ item, verdict: 'fail', log: `${item}.txt`, sessions: {}, syntax_rejected: [], execution_refused: [{ session: 'dut0.txt', prompt: 'ORBIT(config)#', command: `demo set ${n}`, reply: ['The synthetic seat is locked.'] }] })) }] });
  for (const [n, item] of ['c1', 'c2'].entries()) await put(join('returns-1', `${item}.txt`), `2026-12-19 07:00:00 #######   step1: set\n2026-12-19 07:00:00 192.0.2.70 - sends command in config: demo set ${n}\n`);
  const asks = async (): Promise<boolean> => (await positionOf({ state: 'pipeline.json', open: OPEN, recomposeDir: 'recompose-run', planDir: 'plan-run' }, {})).state!.unheard !== undefined, before = process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS, write = process.stdout.write, said: string[] = [];
  assert.equal(await asks(), true);
  process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = '1'; process.stdout.write = ((text: string) => { said.push(text); return true; }) as typeof write;
  try { assert.equal(await main(['resume', '--state', 'pipeline.json', '--meanwhile', 'yes', '--hub', 'http://127.0.0.1:9/mcp'], async () => ['synthetic-token-1234']), 0); } finally { process.stdout.write = write; process.env.CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS = before; }
  const c = (JSON.parse(readFileSync('pipeline.json', 'utf8')) as PipelineState).cases[0]!, answer = JSON.parse(said.join('')) as { came: unknown[]; actions: unknown[] };
  assert.deepEqual([answer.came, answer.actions, c.stage, c.told_refused, await asks()], [[{ what: 'refused_elsewhere', cases: { n: 1, cases: [{ autoid: own, title: '合成' }] } }], [], 'accepted', ['/commands/demo/set'], false]);
  assert.equal(c.carry, 'The plan in the plan file is finished and waits for the devices. The runs of other cases that have come back say this of its commands: The plan sends "demo set 5". The device refused "demo set" in all 2 other cases of this compile that have run with it on this build. No run on this build so far shows it carried out. The device said "The synthetic seat is locked." to "ORBIT(config)#demo set 1" (returns-1/c2.txt), and the like in 1 more case. The plan may be handed in as it is, or it may be changed.');
});
