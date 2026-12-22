import assert from 'node:assert/strict';
import { test } from 'node:test';
import { misreadChecks, replyOwner } from './host-reply.ts';

const FIRST = 'dig @192.0.2.70 www.example.test A +tcp +time=5 +tries=1', SECOND = 'dig @192.0.2.70 www.example.test A +time=5 +tries=1';
const answer = (command: string) => `${command}\n\n; <<>> DiG 9.16.1-Ubuntu <<>> ${command.slice(4)}\n;; ANSWER SECTION:\nroot@host1:/home/test# `;
// What an 80-column terminal sends for a command that fills its line: the line is drawn again, prompt and all, before the program has run.
const redrawn = (command: string) => `${command} \r\n\x1b[A\x00\x00root@host1:/home/test# ${command.slice(0, -1)}\x1b[K\x00\x00${command.slice(-1)}`;

test('the owner of a reply is told by what the program says of itself, then by the echo it begins with', () => {
  assert.deepEqual(replyOwner(answer(SECOND), [FIRST, SECOND]), { kind: 'own' });
  assert.deepEqual(replyOwner(answer(FIRST), [FIRST, SECOND]), { kind: 'other', command: FIRST });
  assert.deepEqual(replyOwner(`${SECOND}\n${answer(FIRST)}`, [FIRST, SECOND]), { kind: 'other', command: FIRST }, 'the echo is this one\'s, the answer behind it the earlier one\'s');
  assert.deepEqual(replyOwner(redrawn(FIRST), [FIRST]), { kind: 'none' });
  assert.deepEqual(replyOwner('ls /tmp/a\nfile\nroot@host1:/home/test# ', ['ls /tmp/a', 'cat /tmp/a']), { kind: 'other', command: 'ls /tmp/a' });
  assert.deepEqual(replyOwner('caat /tmp/a\nroot@host1:/home/test# ', ['ls /tmp/a', 'cat /tmp/a']), { kind: 'own' }, 'a wrapped echo carries the character at the edge twice');
  for (const text of ['', 'connection reset by peer']) assert.deepEqual(replyOwner(text, ['ls /tmp/a', 'cat /tmp/a']), { kind: 'unknown' });
  assert.deepEqual(replyOwner(answer('dig +subnet @192.0.2.70 a.test').replace(/^dig [^\n]*/, 'dig +subnet=192.0.2.0/24 @192.0.2.70 a.test'), ['dig +subnet=192.0.2.0/24 @192.0.2.70 a.test']), { kind: 'own' }, 'dig prints this option without its value');
});

test('the failed checks of a log that were given the reply of another command are named once, and those of a device or of their own reply are not', () => {
  const at = '2026-12-16 12:00:00 ', log = [
    `${at}host1 executes command: ${FIRST}`, `${at}#### Fail Num 1: fail to find A in : `, ...redrawn(FIRST).split('\n').map((line) => at + line),
    `${at}host1 executes command: ${SECOND}`, `${at}#### Fail Num 2: fail to find B in : `, ...answer(FIRST).split('\n').map((line) => at + line),
    `${at}192.0.2.70 - sends command in enable: show widget`, `${at}#### Fail Num 3: fail to find C in : `, `${at}show widget`,
    `${at}host1 executes command: cat /tmp/a`, `${at}#### Fail Num 4: fail to find D in : `, `${at}cat /tmp/a`,
    `${at}####### The failed check point num: 4`, `${at}#### Fail Num 2: fail to find B in : `, `${at}${FIRST}`,
  ].join('\n');
  assert.deepEqual(misreadChecks(log), [{ n: 1, command: FIRST }, { n: 2, command: FIRST }]);
});
