import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFailurePacket, evidenceOf, failedChecksOfLog, packetProblems, renderFailurePacket, windowsAround, type FailurePacketInput } from './failure-packet.ts';

// A synthetic runner log in the shape the real ones have: a failed check is written where it happened and again in the closing list.
const LOG = [
  ...Array.from({ length: 60 }, (_, n) => 'line ' + (n + 1)),
  '####### step 7: widget show pool p1',
  'pool p1 members 1',
  '  member 192.0.2.11 state down (health check failed)',
  '#### Fail Num 1: fail to find: member 192.0.2.11 state up',
  ...Array.from({ length: 90 }, (_, n) => 'later ' + (n + 1)),
  '#### Fail Num 1: fail to find member 192.0.2.11 state up in:',
  '################# The failed check point num:   1   ####',
].join('\n');
const SESSION = ['WidgetOS# show widget pool p1', 'pool p1 members 1', '  member 192.0.2.11 state down (health check failed)'].join('\n');
const input = (): FailurePacketInput => ({
  pack: 'case-compile@test', autoid: '900001', round: 1, verificationRun: 'run_synthetic', job: 'job-1', verdict: 'fail',
  log: { file: 'returns-1/job/cases/900001/log.txt', text: LOG }, sessions: [{ file: 'returns-1/job/cases/900001/widget_1.txt', text: SESSION }],
  rejected: [], plan: { file: 'cases/01/ready/01.json', text: '{"slots":{}}', summary: 'block verify-pool: show widget pool p1' },
  commands: [{ command: 'show widget pool', path: '/commands/show/widget/pool', text: 'show widget pool <name>' }, { command: 'widget frobnicate', path: null, text: '' }],
  batch: { of: 23, failed: 3 }, rounds: [],
});
const files = new Map([[input().log!.file, LOG], [input().sessions[0]!.file, SESSION], ['cases/01/ready/01.json', '{"slots":{}}']]);
const read = (file: string): string | null => files.get(file) ?? null;

test('a failed check is one number however often the log writes it, and the count is the one the log declares', () => {
  const found = failedChecksOfLog(LOG);
  assert.deepEqual([found.checks.length, found.declared, found.checks[0]!.lines, found.checks[0]!.step, found.checks[0]!.check], [1, 1, [64, 155], 7, 'expected_text_missing']);
  assert.deepEqual(windowsAround([64, 155], 156), [{ from: 24, to: 104 }, { from: 115, to: 156 }]);
});

test('a packet holds against the files it names, says what it left out and what it could not establish, and stops holding when a file changes', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(packetProblems(packet, read), []);
  assert.deepEqual(packet.excerpts.map((e) => [e.id, e.from_line, e.to_line]), [['E1', 1, 156], ['S1', 1, 3]]);
  assert.deepEqual([packet.checks.failed, packet.checks.declared_failed, packet.failed_checks[0]!.excerpts], [1, 1, ['E1']]);
  assert.deepEqual(packet.omitted, []);
  const long = buildFailurePacket({ ...input(), log: { file: input().log!.file, text: LOG + '\n' + Array.from({ length: 600 }, (_, n) => 'tail ' + n).join('\n') }, sessions: [] });
  assert.deepEqual([long.excerpts.map((e) => [e.from_line, e.to_line]), long.omitted.map((o) => o.lines)], [[[24, 104], [115, 195]], ['1-23, 105-114, 196-756']]);
  assert.deepEqual(packet.unknown, ['"widget frobnicate" is not in the command tree this run locked']);
  assert.deepEqual(packet.commands.map((c) => c.path), ['/commands/show/widget/pool']);
  const text = renderFailurePacket(packet);
  assert.ok(text.includes('excerpt E1 (returns-1/job/cases/900001/log.txt lines 1-156 of 156)') && text.includes('   63    member 192.0.2.11 state down (health check failed)'));
  assert.ok(packetProblems(packet, (file) => (file.endsWith('log.txt') ? LOG + '\nappended' : read(file))).some((p) => p.includes('is not the file the excerpt was taken from')));
});

test('evidence is taken by its reference: lines of an excerpt or of a device output file of the case; a reference that does not stand is answered with what it may name', () => {
  const packet = buildFailurePacket(input());
  assert.deepEqual(evidenceOf(packet, { excerpt: 'E1', from_line: 62, to_line: 63 }, read), { text: 'pool p1 members 1\n  member 192.0.2.11 state down (health check failed)' });
  assert.deepEqual(evidenceOf(packet, { file: 'returns-1/job/cases/900001/widget_1.txt', from_line: 3, to_line: 3 }, read), { text: '  member 192.0.2.11 state down (health check failed)' });
  const unknownId = evidenceOf(packet, { excerpt: 'E9', from_line: 1, to_line: 2 }, read);
  assert.ok('problem' in unknownId && unknownId.problem.includes('"E9"') && unknownId.next.includes('E1 (lines 1-156)'));
  const outside = evidenceOf(packet, { excerpt: 'S1', from_line: 2, to_line: 5 }, read);
  assert.ok('problem' in outside && outside.next === 'give from_line and to_line within 1-3');
  assert.deepEqual(evidenceOf({ ...packet, excerpts: [{ ...packet.excerpts[1]!, text: 'a\u001b[1mb\u0007\tc' }] }, { excerpt: 'S1', from_line: 1, to_line: 1 }, read), { text: 'ab\tc' });
  const tooLong = evidenceOf(packet, { excerpt: 'E1', from_line: 24, to_line: 104 }, read);
  assert.ok('problem' in tooLong && tooLong.problem === '/evidence spans 81 lines');
  const otherFile = evidenceOf(packet, { file: 'cases/01/ready/01.json', from_line: 1, to_line: 1 }, read);
  assert.ok('problem' in otherFile && otherFile.problem.includes('not a device output file of this case'));
  assert.ok('problem' in evidenceOf(null, { excerpt: 'E1', from_line: 1, to_line: 1 }, read));
});
