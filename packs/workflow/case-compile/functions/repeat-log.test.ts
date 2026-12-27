// A command that was read again, as the log and the session of its run have it, and what is told of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderAnalystTask, type AnalysedRun } from './analyst-task.ts';
import { deliveryReport, type CaseOutcome, type ReportInput } from './delivery.ts';
import { stepsOfLog } from './device-runs.ts';
import { buildFailurePacket, checkedStep, failedChecksOfLog, stepSeconds } from './failure-packet.ts';
import { lastRoundLines } from './last-round.ts';
import { laterReads, placedRuns, repeatRuns, repeatWords, withoutRepeatWords } from './repeat-log.ts';
import { extractCaseDeviceEvidence, parsePriorPlanSnapshot } from './rework-history.ts';
import { AGAIN, runRepeat } from '../testing/repeat.ts';

const ITEM = 'doc-1:c-1', CASE = '990000000000000008', LINE = 'show widget', STAMP = '2026-12-25 10:00:0', UNTIL = ['w1[ \\t]+up', 'w2[ \\t]+up'], CALL = { args: [LINE, ...UNTIL], keywords: { by: 'enable', times: 10, pause: 2, timeout: 15 } };
const TOLD = [{ text: 'w1 up', after: 2 }, { text: 'w2 up', after: 2 }, { text: 'broken', op: 'not_found', after: 2 }];
/** One command that a plan reads three times, the second time until both widgets are up: with the log and the session that such a run leaves. cut: what the executor writes where a read does not come to its end. */
function ran(outputs: readonly string[], cut?: string) {
  const { text, log, session } = runRepeat(CALL, outputs), printed = (body: string): string[] => body.split('\n').map((line) => `${STAMP}9 ${line}`), sent = (at: number, n: number, said: string): string[] => [`${STAMP}${at} #######   step${n}: ${said}`, ...(n === 3 ? [] : [`${STAMP}${at} 192.0.2.1 - sends command in enable: ${LINE}`])];
  const results = [...UNTIL.map((pattern) => ({ pattern, holds: new RegExp(pattern).test(text), found: true })), { pattern: 'broken', holds: !text.includes('broken'), found: false }];
  let [failed, held] = [0, 0];
  const checks = results.flatMap(({ pattern, holds, found }) => [`${STAMP}9 #### ${holds ? 'Success' : 'Fail'} Num ${holds ? ++held : ++failed}: ${holds === found ? 'successed' : 'fail'} to find ${pattern} in : `, ...printed(text)]);
  const own = cut === undefined ? [] : [`${STAMP}9 #### Fail Num ${++failed}: fail to find ${AGAIN}: every read ends at its prompt in : `, ...printed(cut)];
  const logText = [`${STAMP}0 ***   case discription    ***`, ...sent(1, 2, '先看一眼'), ...sent(3, 3, '等部件启动' + repeatWords(10, 2)), ...log.map(line => line.replace(/^\S+ \S+ /, STAMP + '8 ')), ...own, ...checks, ...sent(9, 7, '再看一眼')].join('\n');
  const sessionText = [`DUT#${LINE}`, 'before', ...session.slice(0, -1).map((one) => one.replace('ORBIT#', 'DUT#')).flatMap((one) => one.split('\n')), `DUT#${LINE}`, 'behind', 'DUT#'].join('\r\n');
  const step = (description: string) => ({ object: 'dut0', method: 'enable', args: [LINE], keywords: {}, description }), quote = { reference: `src:${'1'.repeat(64)}/kityminder@1/n/e1`, text: '合成期望' };
  const plan = parsePriorPlanSnapshot({ item: ITEM, handling: 'handled', slots: { plan: [{ text: '合成', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: ['先看一眼', '等部件启动', '再看一眼'].map(step), expects: TOLD.map((one) => ({ ...one, quote })) } }] } }, new Set([ITEM, CASE]));
  const index = { jobs: [{ job: 'j', plan_run: null, rows: [{ item: CASE, verdict: 'fail', log: 'j/log.txt', sessions: { 'dut0.txt': 'j/dut0.txt' }, syntax_rejected: [], execution_refused: [] }] }] };
  const deviceEvidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: index, caseIds: new Set([CASE]), sessionTexts: new Map([['dut0.txt', { path: 'j/dut0.txt', text: sessionText }]]), logText, logPath: 'j/log.txt', priorPlan: plan })!;
  const packet = buildFailurePacket({ pack: 'case-compile@test', autoid: CASE, round: 1, verificationRun: 'run_synthetic', job: 'j', verdict: 'fail', log: { file: 'j/log.txt', text: logText }, sessions: [{ file: 'j/dut0.txt', text: sessionText }], rejected: [], plan: null, sent: { steps: plan.steps.map((one, n) => ({ number: `[${n + 1}]`, description: one.description!, command: `dut0.enable: ${LINE}` })), expects: TOLD }, programs: [], commands: [], batch: null, rounds: [] });
  const run: AnalysedRun = { packet, record: { round: 1, plan, deviceEvidence, gateRefusals: [], errorSignatures: [] }, log: logText, sessions: { 'dut0.txt': { path: 'j/dut0.txt', text: sessionText } } };
  const task = renderAnalystTask({ autoid: CASE, path: [], atoms: [], rulings: [], round: 1, limit: 3, brief: null, run, rounds: [], logs: [], texts: 'texts', ofPlan: [], tried: [], said: [], specifications: [], left: [], before: [], files: [], workDir: '/work', scope: '' }).text;
  return { logText, plan, deviceEvidence, run, task };
}
const DOWN = 'w1  down\nw2  down', HALF = 'w1  up\nw2  down', UP = 'w1  up\nw2  up';

test('the log says how often a command was read, what stood in each output and why the reads ended', () => {
  const late = ran([DOWN, HALF, UP]).logText;
  assert.deepEqual(repeatRuns(late), [{ step: 3, command: LINE, sends: 3, of: 10, reads: [[], [1], [1, 2]], end: 'found', seconds: 4 }]);
  assert.deepEqual([laterReads(late), laterReads(ran([UP]).logText), laterReads(ran([HALF]).logText)], [[{ step: 3, read: 3, of: 10, texts: 2 }], [], []], 'what never stood there is no later read, and neither is the first one');
  const [one] = repeatRuns(ran([HALF]).logText); assert.deepEqual([one!.sends, one!.end, one!.reads.every((read) => read.join() === '1')], [10, 'times', true]);
  assert.deepEqual(laterReads(late.replace(/step3.*/, '$&\n#### (90 characters left out)')), [{ read: 3, of: 10, texts: 2 }], 'behind a place where something is left out the last number of a step is not that of this one');
  // A log that was shortened may have the last line alone, and one that lost its beginning may begin between two reads.
  for (const [left, more] of [['', []], [`${STAMP}3 192.0.2.1 - sends command in enable: ${LINE}\n${STAMP}5 #### ${AGAIN} 3/10 at=2026-12-25T10:00:05 lines=2 until=1\n`, []], [`${late}\n`, laterReads(late)]] as const) {
    const lost = `#### (900 characters left out)\n${left}#### ${AGAIN} end=found reads=4 seconds=7\n${STAMP}9 #### Success Num 1: successed to find w1 in : `;
    assert.deepEqual(laterReads(lost), [...more, { read: 4 }]);
    assert.deepEqual([...placedRuns([LINE, LINE].map((command) => ({ command, checks: 3 })), repeatRuns(lost), true).keys()], more.map(() => 1));
  }
  // A session that ends before a read printed anything leaves the command in the log and no line of that read.
  const lines = late.split('\n'), broken = [...lines.slice(0, lines.findIndex((line) => line.includes(` ${AGAIN} 2/10 `))), `${STAMP}9 #### ${AGAIN} end=session reads=1 seconds=2`].join('\n');
  assert.deepEqual(repeatRuns(broken).map(({ sends, reads, end }) => [sends, reads.length, end]), [[2, 1, 'session']]);
});

test('a step is known by the words of the plan, although its row says that it is read again', () => {
  const { logText } = ran([HALF]), words = ['先看一眼', '等部件启动', '再看一眼'];
  assert.equal(withoutRepeatWords('等部件启动' + repeatWords(10, 2)), '等部件启动');
  assert.deepEqual([...stepSeconds(logText, words)], [[0, 0], [1, 2], [2, 8]]);
  const [failed] = failedChecksOfLog(logText).checks;
  assert.equal(checkedStep(failed!, { steps: words.map((description, n) => ({ description, command: `${n}` })), expects: TOLD })?.command, '1');
});

test('the reads of one step are told from other reads of the same command, in the session and in a log without its beginning', () => {
  const { deviceEvidence: { stepExcerpts }, logText } = ran([DOWN, HALF]);
  assert.deepEqual(stepExcerpts.map(({ found, excerpt }) => [found, excerpt!.split('\n').slice(1).join('\n')]), [[true, 'before'], [true, HALF], [true, 'behind']], 'of a step that is read again its last output is the one the checks saw');
  assert.deepEqual([stepExcerpts[1]!.again!.rows!.length, stepExcerpts[0]!.again], [10, undefined]);
  const run = repeatRuns(logText)[0]!, steps = [LINE, LINE, 'show other', LINE].map((command, n) => ({ command, checks: n ? 1 : 0 })), placed = (step: number, cut: boolean): number[] => [...placedRuns(steps, [{ ...run, step }], cut).keys()];
  assert.deepEqual([placed(3, false), placed(7, false), placed(4, false), placed(4, true)], [[1], [3], [1], [3]], 'by the number of the step, or in their order where the executor counts in another way');
  assert.deepEqual(stepsOfLog(logText)!.map((step) => step.reply).filter(Boolean), [HALF], 'the log prints the output that was checked and no other');
});

test('an analysis is told how often the command was read, and of each check that did not hold in which outputs its text stood', () => {
  const { task } = ran([DOWN, HALF, DOWN]), lines = task.split('\n');
  for (const line of ['    The executor read it 10 times in 18 s, at most 10: no output had all that its checks look for. The checks see the last output alone. Those before it stand in dut0 lines 4-29.',
    '    check "w1 up": FAILED; its text stood in the output of read 2 of 10', '    check "w2 up": FAILED; its text stood in none of the 10 outputs', '    check absence of "broken": held']) assert.ok(lines.includes(line), `${line}\n${task}`);
  assert.ok(!ran([UP]).task.includes('The executor read it'), 'a command that was read once is read as always');
  assert.ok(ran([DOWN, `${UP}\nbroken`]).task.includes('The executor read it 2 times in 2 s, at most 10: the last output had all that its checks look for.'));
});

test('a read that does not come to its end is told as that, and its reason is no output of the device', () => {
  const { task, logText, run } = ran([DOWN], 'read 3/10: no prompt within 15 s'), said = 'step 2: the output of its command did not come whole, and the executor did not go on: read 3/10: no prompt within 15 s';
  assert.ok(task.includes(`- ${said} (log line`), task); assert.ok(lastRoundLines({ record: run.record, log: logText }).includes(`- ${said}`));
  assert.ok(!stepsOfLog(logText)!.some((step) => step.reply.includes('no prompt within')));
});

test('the report says how many steps held at a later read alone, and in which cases', () => {
  const outcome = (autoid: string, status: CaseOutcome['status']): CaseOutcome => ({ autoid, status, history: [{ ordinal: 1, run: 'r', job: 'j', verdict: status === 'accepted' ? 'pass' : 'fail' }] });
  const report = (later_reads?: ReportInput['later_reads']): string => deliveryReport({ name: 'synthetic', generatedAt: 'synthetic', build: null, assembly: { cases: [outcome('a', 'accepted'), outcome('b', 'accepted'), outcome('c', 'failed')], totals: { cases: 3, accepted: 2 }, pass: { items: ['a', 'b'] }, unsuccessful: null }, notes: { cases: {} }, originals: {}, excluded: [], files: { pass: null, unsuccessful: null }, logs: {}, ...(later_reads ? { later_reads } : {}) } as unknown as ReportInput);
  const one = { step: 3, read: 4, of: 10, texts: 1 };
  assert.ok(report({ a: [one, { ...one, step: 9, texts: 2 }], b: [one], c: [one] }).split('\n').includes('- 有 3 个步骤，第一次读设备输出时要找的文字还没有出齐，隔几秒再读才出齐，用例编号：a、b。'));
  assert.ok(!report().includes('再读'));
});
