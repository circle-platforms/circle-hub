import assert from 'node:assert/strict';
import { test } from 'node:test';
import { misreadChecks } from './host-reply.ts';
import { failedChecksOfLog } from './failure-packet.ts';
import { stepCommands } from './device-history.ts';
import { extractCaseDeviceEvidence, parsePriorPlanSnapshot, runnerOwnLogCommands } from './rework-history.ts';
import { fidelityBrief } from './generated/skills/case-fidelity/fidelity-audit/core.ts';
import { HELPER, SERVER } from '../testing/scripts.ts';

const AT = '2026-12-23 12:00:00 ', PY = 'python3 /tmp/circle-py-1a2b3c4d/py', ITEM = 'SYN:scripts';
const CLIENT = { name: 'client.py', purpose: '客户端：发一次请求', program: 'import sys\nprint("ANSWER", sys.argv[1])\n' };
const PLAN = { item: ITEM, handling: 'handled', plan_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', slots: { plan: [{ text: 'x', quotes: [], data: {
  bucket: 'bed-a', blocks: [], replacements: [], scripts: [SERVER, HELPER, CLIENT],
  steps: [{ object: 'seat', method: 'command', args: ['demo show'], keywords: {}, description: '查询' }, { object: 'bench', method: 'launch', args: ['host2', 'answer.py', '18612'], keywords: { background: 1 }, description: '启动应答端' },
    { object: 'bench', method: 'launch', args: ['host1', 'client.py', '"a b" 80'], keywords: { timeout: 5 }, description: '请求一次' }, { object: 'bench', method: 'printed', args: ['host2', 'answer.py'], keywords: {}, description: '读应答端' }],
  expects: [{ text: 'ANSWER pong', after: 3, quote: { reference: 'src:x', text: 'x' } }] } }] } };
const LOG = [`${AT}####### begin case: 1`, `${AT}####### step2 : 查询`, `${AT}192.0.2.1 - sends command in enable: demo show`,
  `${AT}####### step3 : 启动应答端`, `${AT}host2 executes command: shopt -s checkwinsize; stty cols 4000`, `${AT}host2 executes command: ${PY} start 1-9c12ab34 30 answer.py 18612`,
  `${AT}####### step4 : 请求一次`, `${AT}host1 executes command: shopt -s checkwinsize; stty cols 4000`, `${AT}host1 executes command: ${PY} run 1-77ab12cd 5 client.py 'a b' 80`,
  `${AT}#### Fail Num 1: fail to find ANSWER pong in : `, `${AT}demo show`, `${AT}ANSWER a b`,
  `${AT}####### step5 : 读应答端`, `${AT}host2 executes command: ${PY} show 1-9c12ab34 0 answer.py`, `${AT}####### end case: 1`, `${AT}host2 executes command: ${PY} stop 0a0b0c0d`].join('\n');

test('a log says of a script step what the plan says, and leaves out what the runner sends for itself', () => {
  assert.deepEqual(stepCommands(LOG).map((row) => [row.step, row.by, row.command]), [[2, '192.0.2.1', 'demo show'], [3, 'host2', 'answer.py 18612'], [4, 'host1', 'client.py a b 80'], [5, 'host2', 'answer.py']]);
  assert.deepEqual([...runnerOwnLogCommands(LOG)], []);
  const [check] = failedChecksOfLog(LOG).checks;
  assert.deepEqual([check!.n, check!.command, check!.late], [1, 'client.py a b 80', undefined]);
});

test('what a script printed is never taken for the reply of another command, and a command after it still can be', () => {
  const log = [`${AT}host1 executes command: cat /tmp/a`, `${AT}host1 executes command: ${PY} run 1-77ab12cd 5 client.py x`, `${AT}#### Fail Num 1: fail to find A in : `, `${AT}cat /tmp/a`, `${AT}B`,
    `${AT}host1 executes command: uptime`, `${AT}#### Fail Num 2: fail to find C in : `, `${AT}cat /tmp/a`, `${AT}B`].join('\n');
  assert.deepEqual(misreadChecks(log), [{ n: 2, command: 'cat /tmp/a' }]);
  assert.deepEqual(failedChecksOfLog(log).checks.map((check) => check.late), [undefined, 'cat /tmp/a']);
});

test('the plan of a round shows each script once with its text, and the reply of its step is found in the session of the host', () => {
  const plan = parsePriorPlanSnapshot(PLAN, new Set([ITEM]));
  assert.deepEqual(plan.steps.map((step) => step.commandText), ['demo show', 'answer.py 18612', 'client.py a b 80', 'answer.py']);
  assert.match(plan.steps[1]!.summary, /answer\.py, 应答端：收到什么就回 pong\. Its text:\n {6}\| import socket, sys\n[\s\S]*helper\.py, 应答内容\. Its text:/);
  assert.ok(plan.steps[2]!.summary.includes('| print("ANSWER", sys.argv[1])') && !plan.steps[3]!.summary.includes('Its text'));
  const session = ['root@host1:<user-home># shopt -s checkwinsize; stty cols 4000', `root@host1:<user-home># ${PY} run 1-77ab12cd 5 client.py 'a b' 80`, 'ANSWER a b', '[client.py exit 0, call 1-77ab12cd]', 'root@host1:<user-home># '].join('\n');
  const returnsIndex = { jobs: [{ job: 'job_1', plan_run: PLAN.plan_run, rows: [{ item: ITEM, verdict: 'fail', runner_verdict: 'fail', log: 'log.txt', sessions: { 'host1.txt': 'host1.txt' } }] }] };
  for (const run of [PLAN.plan_run, null]) { // without the run on both sides, the commands of the log and the plan are held against each other
    const found = extractCaseDeviceEvidence({ round: 1, returnsIndex: { jobs: [{ ...returnsIndex.jobs[0], plan_run: run }] }, caseIds: new Set([ITEM]), sessionTexts: new Map([['host1.txt', { path: 'host1.txt', text: session }]]), logText: LOG, logPath: 'log.txt', priorPlan: plan });
    const step = found?.stepExcerpts.find((row) => row.stepIndex === 3);
    assert.ok(step?.found, JSON.stringify(found).slice(0, 1500)); assert.match(step.excerpt!, /ANSWER a b\n\[client\.py exit 0/);
  }
});

test('an audit is shown the program a block runs, and what it imports, without the writer\'s word of what it is for', () => {
  const original = { intent: 'x', steps: [{ n: 'a1', text: '请求一次' }], expectations: [{ expectation_id: 'e1', text: 'ANSWER' }] }, data = PLAN.slots.plan[0]!.data;
  const text = JSON.stringify(fidelityBrief(ITEM, original, data));
  assert.ok(text.includes('import helper') && text.includes('def reply():') && text.includes('sys.argv[1]') && !text.includes('收到什么就回') && !text.includes('应答内容'), text.slice(0, 1500));
  assert.equal(text.split('import helper').length, 2, 'once');
  // One script may start another one by its file name, or load it: the auditor reads that one too, and none that no other names.
  const started = { name: 'worker.py', purpose: '', program: 'print("WORKER RAN")\n' }, starts = { ...CLIENT, program: 'import subprocess, sys\nsubprocess.run([sys.executable, "worker.py"])\n' }, idle = { name: 'idle.py', purpose: '', program: 'print("NOBODY ASKS")\n' };
  const nested = JSON.stringify(fidelityBrief(ITEM, original, { ...data, scripts: [SERVER, HELPER, starts, started, idle] }));
  assert.ok(nested.includes('WORKER RAN') && !nested.includes('NOBODY ASKS'));
});
