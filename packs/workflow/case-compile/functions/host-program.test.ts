import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hostProgramLine } from './binding.ts';
import { checkAddresses, checkContractShape } from './checks.ts';
import { hostInput, hostProgramInput } from '../testing/typed-fixtures.ts';

const programs = [{ program: 'probe', address_prefix: '@' }];
const compiled = [{ program: 'probe', addressPrefix: '@' }];
const verdicts = (outcomes: Array<{ verdict: string; code?: string }>) => outcomes.map((row) => row.verdict);
const refused = (outcomes: Array<{ verdict: string; code?: string }>) => outcomes.filter((row) => row.verdict === 'fail');
const name = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;

test('a declared program runs with its own static arguments, a long name and options included', () => {
  for (const line of ['probe @192.0.2.90 example.test', `probe @192.0.2.90 ${name} --short`, `probe @192.0.2.90 ${name} --tcp`]) {
    assert.deepEqual(refused(checkContractShape(hostProgramInput(line, programs))), [], line);
  }
});

test('host_shell accepts arbitrary single-line balanced Linux commands without allowed_literals or allowed_programs', () => {
  const lines = [
    'curl --http2 -k https://192.0.2.90:443/',
    'echo aGVsbG8= | base64 -d >/tmp/case1_s.py && nohup python3 /tmp/case1_s.py >/tmp/case1_s.log 2>&1 </dev/null & sleep 0.5',
    'python3 -c "print(123)" | grep 123',
    'probe @192.0.2.90 example.test; echo DONE=$?',
    'probe @192.0.2.90 $(hostname)',
  ];
  for (const line of lines) {
    assert.deepEqual(refused(checkContractShape(hostProgramInput(line, []))), [], line);
    assert.deepEqual(refused(checkContractShape(hostProgramInput(line, programs))), [], line);
  }
  assert.deepEqual(refused(checkContractShape(hostInput('probe @192.0.2.90 example.test'))), []);
});

test('host_shell still refuses unbalanced quotes, trailing backslash, newlines and leading equals', () => {
  for (const line of ['echo "unclosed', "echo 'unclosed", 'echo ok\\', 'echo a\necho b', '=echo 1']) {
    assert.ok(refused(checkContractShape(hostProgramInput(line, []))).length, line);
  }
});

test('hostProgramLine still restricts static program matching and address prefix parsing for address extraction', () => {
  for (const line of ['probe @192.0.2.90 example.test; reboot', 'probe @192.0.2.90 $(hostname)', 'probe @192.0.2.90 `id`', 'probe @192.0.2.90 example.test > /tmp/x', 'probe @192.0.2.90 example.test | tee x', 'probe @192.0.2.90 example.test && reboot']) {
    assert.equal(hostProgramLine(compiled, line), null, line);
  }
  assert.equal(hostProgramLine(compiled, 'probe @not-an-address example.test'), null);
  assert.deepEqual(hostProgramLine(compiled, 'probe @192.0.2.90 @3ffd::70 example.test')?.addresses, ['192.0.2.90', '3ffd::70']);
});

test('an address in a declared position is checked against the environment like any other', () => {
  assert.deepEqual(refused(checkAddresses(hostProgramInput('probe @192.0.2.90 example.test', programs))), []);
  const off = checkAddresses(hostProgramInput('probe @198.51.100.9 example.test', programs));
  assert.ok(refused(off).some((row) => row.code === 'case-compile.address_off_bed'), JSON.stringify(verdicts(off)));
});

test('a word that only looks like an address is not one unless it sits in the declared position', () => {
  assert.deepEqual(hostProgramLine(compiled, 'probe @192.0.2.90 198.51.100.9.example.test')?.addresses, ['192.0.2.90']);
  assert.deepEqual(hostProgramLine([{ program: 'probe' }], 'probe @198.51.100.9 example.test')?.addresses, []);
});
