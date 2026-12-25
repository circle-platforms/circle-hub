// What counts as a fault of a plan in the answer to the last question on it: the program finds the step by its name and the lines that show it, and everything else is an answer that names none.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { faultNote, faultSaid, keepFault } from './plan-fault.ts';
import type { Run } from './plan-runs.ts';
import { stepsOf } from './last-round.ts';
import { parsePriorPlanSnapshot } from './rework-history.ts';

const cwd = process.cwd();
let root = '';
before(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'plan-fault-'))); process.chdir(root); });
after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });

const PLAN = { item: 'doc:1', slots: { plan: [{ data: { steps: [
  { object: 'dut0', method: 'cmd_config', args: ['widget rule "r1" fast'], keywords: {} }, { object: 'dut0', method: 'cmd', args: ['show widget'], keywords: {} },
  { object: 'dut0', method: 'cmd_config', args: ['no widget rule "r1"'], keywords: {}, cleanup: true }], expects: [{ after: 2, text: 'state "up"' }, { after: 2, text: 'fault', op: 'not_found' }] } }] } };
const OUTPUT = ['2026-12-25 08:00:00 #######   step3: ', '2026-12-25 08:00:00 192.0.2.70 - sends command in enable: show widget', '2026-12-25 08:00:01 rule r1   hits 0', '2026-12-25 08:00:01 state "down"'].join('\n');
let made = 0;
/** What is kept of an answer on this plan. */
async function kept(answer: unknown, author: readonly string[] = []) {
  const c = { k: String(++made), plan: { index: '01' } }, plan = join(root, 'plan.json'); writeFileSync(plan, JSON.stringify(PLAN));
  const run = { plan, work: 'what it sends', steps: stepsOf(parsePriorPlanSnapshot(PLAN, new Set(), 'the plan that ran')) } as Run, { work: _digest, ...fault } = await keepFault(c, answer, { runs: [run], outputs: [OUTPUT], author });
  assert.deepEqual((await faultSaid(c, 'what it sends')), { work: _digest, ...fault }); assert.equal(await faultSaid(c, 'another plan'), undefined, 'an answer is about the plan it was given on');
  return fault;
}
const said = (step: unknown, lines: unknown, more: object = {}) => ({ step, lines, why: 'The rule is not hit.', root_cause: '规则的条件写错了。', ...more });

test('a fault counts where its step has that name and one of its lines stands in the plan or in an output, in whatever form the task showed it', async () => {
  const none = { why: 'The rule is not hit.' };
  for (const line of ['widget rule "r1" fast', 'dut0.cmd_config: widget rule "r1" fast', '1  0 s  dut0.cmd_config: widget rule "r1" fast', 'step 1 dut0.cmd_config: widget rule "r1" fast', '`widget rule "r1" fast`', 'rule r1 hits 0', '  12| rule r1   hits 0', 'state "down"', 'check "state \\"up\\""', '- step 2, "state \\"up\\"": not there', 'absence of "fault"'])
    assert.deepEqual(await kept(said('1', [line])), { step: '1', lines: [line], why: 'The rule is not hit.', root_cause: '规则的条件写错了。' }, line);
  for (const [step, lines] of [[null, []], ['', ['rule r1 hits 0']], ['9', ['rule r1 hits 0']], ['the first', ['rule r1 hits 0']], [1, ['rule r1 hits 0']], ['1', []], ['1', ['rule r2 hits 0']], ['1', ['up']], ['1', 'rule r1 hits 0'], ['1', [7]]] as const)
    assert.deepEqual(await kept(said(step, lines)), none, JSON.stringify([step, lines]));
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
  const { step, lines, why, root_cause } = await kept(said('1', ['rule r1 hits 0', 'state "down"']));
  assert.deepEqual(faultNote({ work: '', step: step!, lines: lines!, why: why!, root_cause: root_cause! }), { judged: 'The plan has a fault of its own at step 1.', cause: 'The rule is not hit.', root_cause: '规则的条件写错了。', remedy: 'Put step 1 right, by the cause and the lines that show it, and keep the rest of the plan.', evidence: 'rule r1 hits 0\nstate "down"', attribution: 'producer_error' });
  assert.equal(faultNote({ work: '', step: '1', lines: ['x'] }).cause, 'The fault is at step 1.');
});

test('the last answer on a plan is the one that holds, and those on other plans of the case stay beside it', async () => {
  const c = { k: 'many', plan: { index: '01' } }, plan = join(root, 'plan.json'), steps = stepsOf(parsePriorPlanSnapshot(PLAN, new Set(), 'the plan that ran')), about = (work: string) => ({ runs: [{ plan, work, steps } as Run], outputs: [OUTPUT], author: [] });
  await keepFault(c, said('1', ['rule r1 hits 0']), about('a')); await keepFault(c, said(null, []), about('b')); await keepFault(c, said('2', ['rule r1 hits 0']), about('a'));
  assert.deepEqual([(await faultSaid(c, 'a'))?.step, (await faultSaid(c, 'b'))?.step, await faultSaid(c, 'c')], ['2', undefined, undefined]);
  assert.equal((JSON.parse(readFileSync(join('cases', 'many', 'plan-fault', 'answers.json'), 'utf8')) as unknown[]).length, 3);
});
