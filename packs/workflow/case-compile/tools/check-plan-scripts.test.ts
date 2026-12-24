import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkPlanObject } from './check-plan.ts';

const python = spawnSync('python3', ['-c', '']).status === 0;
// Without a run the check says that one is missing as well.
const problems = (scripts: Array<{ name: string; program: string }>) => checkPlanObject('x.json', { schema: 'plan-ir@1', item: 'SYN:1', handling: 'handled', steps: [], expects: [], scripts: scripts.map((script) => ({ purpose: '用途', ...script })) }).problems.filter((problem) => problem.code !== 'missing_input');

test('a script that Python cannot compile, or that would stand in for a module of Python, is refused before any host sees it', { skip: python ? false : 'no python3 here' }, () => {
  const found = problems([{ name: 'good.py', program: 'import socket\nprint(1)\n' }, { name: 'bad.py', program: 'def f(:\n  pass\n' }, { name: 'socket.py', program: 'print(1)\n' }, { name: 'tab.py', program: 'if 1:\n\tx = 1\n        y = 2\n' }]);
  assert.deepEqual(found.map((problem) => [problem.code, problem.pointer]), [['script_invalid', '/scripts/1'], ['script_invalid', '/scripts/2'], ['script_invalid', '/scripts/3']]);
  assert.match(found[0]!.message, /^bad\.py: does not compile: .*SyntaxError/); assert.match(found[1]!.message, /^socket\.py: Python has a module socket of its own/); assert.match(found[2]!.message, /TabError|IndentationError/);
  assert.deepEqual(problems([{ name: 'good.py', program: 'print(1)\n' }]), []);
});

test('Python is asked of a plain name only: of a name with a dot it would run the module that stands before the dot', { skip: process.platform === 'win32' ? 'no shell script stands in for python3 here' : false }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'cc-python-')), log = join(dir, 'asked'), before = process.env.PATH;
  writeFileSync(join(dir, 'python3'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\n`, { mode: 0o755 });
  process.env.PATH = `${dir}:${before}`;
  try { problems([{ name: 'this.helper.py', program: 'print(1)\n' }, { name: 'plain_name.py', program: 'print(1)\n' }]); } finally { process.env.PATH = before; }
  const asked = readFileSync(log, 'utf8');
  assert.deepEqual([asked.includes('this.helper'), asked.includes('plain_name')], [false, true]);
});
