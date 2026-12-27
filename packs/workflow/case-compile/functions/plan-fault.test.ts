// What counts as a fault of a plan in the answer to the last question on it: the program finds the step by its name and the lines that show it, and everything else is an answer that names none.
import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { faultNote, faultSaid, keepFault, type PlanFault } from './plan-fault.ts';
import type { Run } from './plan-runs.ts';
import { runsShown } from './analyst-task.ts';
import { stepsOf } from './last-round.ts';
import { parsePriorAttribution, parsePriorPlanSnapshot } from './rework-history.ts';

const cwd = process.cwd();
let root = '';
before(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-fault-'))); process.chdir(root); });
after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });

/** What the task shows of this plan where the plain text of the plan and of the output is not what stands there: a script line with its number, a long name as a length placeholder, a check in words. */
const SHOWN = ['## The runs of this plan', 'This plan ran once on this build. The run is told below.', '## The run', '1  0 s  dut0.cmd_config: widget rule "r1" fast', '    The text of ask.py:', '       1  import socket', '       2  for n in range(5):', '       3      ask(n)', '2  1 s  dut0.cmd: show widget "{{name:64|big-}}"', '    check a number from 45 to 60 directly before "(s)": FAILED'].join('\n');
const PLAN = { item: 'doc:1', slots: { plan: [{ data: { steps: [
  { object: 'dut0', method: 'cmd_config', args: ['widget rule "r1" fast'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} },
  { object: 'dut0', method: 'cmd_config', args: ['no widget rule "r1"'], keywords: {}, cleanup: true }], expects: [{ after: 2, text: 'state "up"' }, { after: 2, text: 'fault', op: 'not_found' }] } }] } };
const OUTPUT = ['2026-12-25 08:00:00 #######   step3: ', '2026-12-25 08:00:00 192.0.2.70 - sends command in enable: show widget', '2026-12-25 08:00:01 rule r1   hits 0', '2026-12-25 08:00:01 state "down"'].join('\n');
let made = 0;
/** What is kept of an answer on this plan. */
async function kept(answer: unknown, author: readonly string[] = [], shown = '', sent: unknown = PLAN) {
  const c = { k: String(++made), plan: { index: '01' } }, plan = join(root, 'plan.json'); writeFileSync(plan, JSON.stringify(sent));
  const run = { plan, work: 'what it sends', steps: stepsOf(parsePriorPlanSnapshot(PLAN, new Set(), 'the plan that ran')) } as Run, { work: _digest, ...fault } = await keepFault(c, answer, { runs: [run], outputs: [OUTPUT], author, shown }) as PlanFault;
  assert.deepEqual((await faultSaid(c, 'what it sends')), { work: _digest, ...fault }); assert.equal(await faultSaid(c, 'another plan'), undefined, 'an answer is about the plan it was given on');
  return fault;
}
const said = (step: unknown, lines: unknown, more: object = {}) => ({ step, lines, why: 'The rule is not hit.', root_cause: '规则的条件写错了。', ...more });

test('a fault counts where its step has that name and one of its lines stands in the plan or in an output, in whatever form the task showed it', async () => {
  const none = { why: 'The rule is not hit.' };
  for (const line of ['widget rule "r1" fast', 'dut0.cmd_config: widget rule "r1" fast', '1  0 s  dut0.cmd_config: widget rule "r1" fast', 'step 1 dut0.cmd_config: widget rule "r1" fast', '`widget rule "r1" fast`', '1  0 s  test-host.cmd_config: widget rule "r1" fast', 'test-host.cmd_config: widget rule "r1" fast', 'rule r1 hits 0', '  12| rule r1   hits 0', 'state "down"', 'check "state \\"up\\""', '- step 2, "state \\"up\\"": not there', 'absence of "fault"'])
    assert.deepEqual(await kept(said('1', [line])), { step: '1', lines: [line], why: 'The rule is not hit.', root_cause: '规则的条件写错了。' }, line);
  // A word for none, and a name that no step of the plan has, name no fault: the report told the makers of a device that step "None" of the plan was wrong, where the answer had said that the plan is sound.
  for (const [step, lines] of [[null, []], ['', ['rule r1 hits 0']], [1, ['rule r1 hits 0']], ['None', ['rule r1 hits 0']], ['无', []], ['9', ['rule r1 hits 0']], ['the first', ['rule r1 hits 0']]] as const) assert.deepEqual(await kept(said(step, lines)), none, JSON.stringify([step, lines]));
  // One that names a fault for which nothing is found counts for nothing either, and is kept as that.
  for (const [step, lines, named] of [['1', [], '1'], ['1', ['rule r2 hits 0'], '1'], ['step 1', ['up'], '1'], ['1', 'rule r1 hits 0', '1'], ['1', [7], '1']] as const)
    assert.deepEqual(await kept(said(step, lines)), { ...none, named }, JSON.stringify([step, lines]));
  // One that is copied wrong takes nothing from one that is there. A quotation mark can have the sign before it that the file of the plan has.
  assert.deepEqual((await kept(said('Step 2', ['rule r2 hits 0', 'state "down"']))).lines, ['state "down"']);
  assert.equal((await kept(said('2', ['state \\"down\\"']))).step, '2');
  // The name can come back with the rest of its line.
  for (const name of ['step 1', '1  0 s  dut0.cmd_config: widget rule "r1" fast', '1:', 'Step 1, the rule']) assert.equal((await kept(said(name, ['rule r1 hits 0']))).step, '1', name);
  for (const answer of [null, 'no fault', [], 7]) assert.deepEqual(await kept(answer), { why: '' });
});

test('the sentence for the user is kept where he can read it, and the next writer is given the fault as the cause of the run', async () => {
  const cause = async (root_cause: unknown, author: readonly string[] = []) => (await kept(said('1', ['rule r1 hits 0'], { root_cause }), author)).root_cause, unsaid = '自动化用例有错，没有改好。';
  assert.deepEqual([await cause('规则的条件写错了。'), await cause('The condition is wrong.'), await cause(''), await cause(undefined), await cause('脚本的条件写错了。'), await cause('脚本的条件写错了。', ['运行脚本，查看输出。'])], ['规则的条件写错了。', unsaid, unsaid, unsaid, unsaid, '脚本的条件写错了。']);
  // Nor does an id that the writer gave a block say anything to him.
  const blocks = structuredClone(PLAN) as any; blocks.slots.plan[0].data.blocks = [{ id: 'b_ask', kind: 'STEP', call: { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} } }];
  const told = async (sent: unknown) => (await kept(said('1', ['rule r1 hits 0'], { root_cause: 'b_ask 少写了端口。' }), [], '', sent)).root_cause;
  assert.equal(await told(blocks), unsaid);
  assert.equal(await told(PLAN), 'b_ask 少写了端口。');
  const { step, lines, why, root_cause } = await kept(said('1', ['rule r1 hits 0', 'state "down"']));
  assert.deepEqual(faultNote({ work: '', step: step!, lines: lines!, why: why!, root_cause: root_cause! }), { judged: 'A model that read this plan, its runs and the documents says that the plan is at fault, and names step 1: that step is wrong, or one is missing before it. The lines that it quotes: "rule r1 hits 0", "state \\"down\\"".', cause: 'The rule is not hit.', root_cause: '规则的条件写错了。', remedy: '-', evidence: 'rule r1 hits 0\nstate "down"', attribution: 'producer_error' });
  // He proposes nothing, and the program does not do it for him.
  assert.equal(parsePriorAttribution({ round: 1, cases: { a: faultNote({ work: '', step: '1', lines: ['x'] }) } }, new Set(['a']), 1, 'notes/1.json')?.remedy, '');
});

test('the last answer on a plan is the one that holds, and those on other plans of the case stay beside it', async () => {
  const c = { k: 'many', plan: { index: '01' } }, plan = join(root, 'plan.json'), steps = stepsOf(parsePriorPlanSnapshot(PLAN, new Set(), 'the plan that ran')), about = (work: string) => ({ runs: [{ plan, work, steps } as Run], outputs: [OUTPUT], author: [] });
  await keepFault(c, said('1', ['rule r1 hits 0']), about('a')); await keepFault(c, said(null, []), about('b')); await keepFault(c, said('2', ['rule r1 hits 0']), about('a'));
  assert.deepEqual([(await faultSaid(c, 'a'))?.step, (await faultSaid(c, 'b'))?.step, await faultSaid(c, 'c')], ['2', undefined, undefined]);
  assert.equal((JSON.parse(readFileSync(join('cases', 'many', 'plan-fault', 'answers.json'), 'utf8')) as unknown[]).length, 3);
});

// The review of 3.46.0 found that a reader who copies a script line as his task shows it, with its number before it, was taken for one who had found no fault (2026-12-25).
test('a line that is copied from the task counts in the form that it has there: a script line with its number, a name shown by its length, a check in words', async () => {
  for (const line of ['2  for n in range(5):', '       2  for n in range(5):', '`3      ask(n)`', '2  1 s  dut0.cmd: show widget "{{name:64|big-}}"', 'check a number from 45 to 60 directly before "(s)": FAILED']) {
    assert.equal((await kept(said('2', [line]), [], SHOWN)).step, '2', line);
    assert.equal((await kept(said('2', [line]))).named, '2', 'only the task has it so');
  }
  const task = ['# The plan of test case 1', '', 'The question?', '', '## What the case has to show', 'words of the author', '', SHOWN.replace('\n## The run\n', '\n\n## The run\n'), '', '## The commands whose output a failed check read, and those the device did not take', '- `show widget`: words of a document', ''].join('\n');
  assert.deepEqual([runsShown(task), runsShown('# Another task\n')], [SHOWN, '']);
});

test('an answer that names a fault without a line that is found is not kept but for the last one, and says what was not found', async () => {
  const c = { k: 'again', plan: { index: '01' } }, plan = join(root, 'plan.json'), about = { runs: [{ plan, work: 'w', steps: stepsOf(parsePriorPlanSnapshot(PLAN, new Set(), 'the plan that ran')) } as Run], outputs: [OUTPUT], author: [], last: false };
  assert.deepEqual(await keepFault(c, said('1', ['rule r2 hits 0']), about), { unfound: 'none of the lines that it quotes stands in the plan or in an output of its runs: ["rule r2 hits 0"]' });
  assert.deepEqual(await keepFault(c, said('b7', ['rule r1 hits 0']), about), { unfound: 'the plan has no step with the name "b7"' });
  assert.equal(await faultSaid(c, 'w'), undefined);
  // One that names none, or one whose line is there, is kept at once.
  assert.equal((await keepFault(c, said(null, []), about) as PlanFault).step, undefined); assert.equal((await keepFault(c, said('1', ['rule r1 hits 0']), about) as PlanFault).step, '1');
});
