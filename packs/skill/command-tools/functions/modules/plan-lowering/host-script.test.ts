import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellArguments, namesScript, planScripts, scriptCall, scriptLine, scriptTexts, shellWords, type PlanScript } from './host-script.ts';

const script = (name: string, program: string): PlanScript => ({ name, purpose: `${name} 的用途`, program });
const CLIENT = script('client.py', 'import sys, wire\nprint(wire.ask(sys.argv[1]))\n'), WIRE = script('wire.py', 'from frames import build\n'), FRAMES = script('frames.py', 'def build(): pass\n'), ALONE = script('alone.py', 'print(1)  # import client\n');
const ALL = [CLIENT, WIRE, FRAMES, ALONE], call = (...args: unknown[]) => ({ args, keywords: {} });

test('a reader is shown a script and what it imports once, with the first call that needs it', () => {
  const texts = scriptTexts([call('ls'), call('host1', 'client.py', '192.0.2.1'), call('host2', 'client.py', '192.0.2.2'), { args: ['host1'], keywords: { script: 'alone.py' } }, call('host1', 'frames.py')], ALL);
  assert.deepEqual(texts.map((text) => [...text.matchAll(/^(\S+\.py), /gm)].map((m) => m[1])), [[], ['client.py', 'wire.py', 'frames.py'], [], ['alone.py'], []]);
  assert.equal(texts[3], 'alone.py, alone.py 的用途. Its text:\nprint(1)  # import client');
});

test('a script is used where its file name or its module name stands in the program of another one, however that one starts it', () => {
  for (const program of ['subprocess.run([sys.executable, "-c", "import wire; wire.go()"])', "code = 'import os\\\\nimport wire'", 'import os, \\\n  wire', '  import wire as w', 'from wire import x', 'import os, wire', 'x = 1; import wire', "importlib.import_module('wire')", "subprocess.run([sys.executable, 'wire.py'])", "os.system('python3 ./wire.py 80 &')", "runpy.run_path(HERE + '/wire.py')"]) assert.equal(namesScript(program, 'wire.py'), true, program);
  for (const program of ['import wireless', 'import my_wire', "open('wire-2.py')", "open('h2-wire.py')", 'WIRE = 1', '', 'wire, _ = s.accept()', '# the wire of the peer', 'wire = (a, b)', 'print("on the wire")']) assert.equal(namesScript(program, 'wire.py'), false, program);
  assert.equal(namesScript("import_module('h2-wire')", 'h2-wire.py'), true);
  const main = script('main.py', "import subprocess, sys\nsubprocess.run([sys.executable, 'worker.py'])\n"), worker = script('worker.py', "import importlib\nimportlib.import_module('frames')\n");
  assert.deepEqual(scriptTexts([call('host1', 'main.py')], [FRAMES, worker, main, ALONE]).map((text) => [...text.matchAll(/^(\S+\.py), /gm)].map((m) => m[1])), [['main.py', 'worker.py', 'frames.py']]);
});

test('two scripts that import each other are each shown once', () => {
  const a = script('a.py', 'import b'), b = script('b.py', 'import a');
  assert.deepEqual(scriptTexts([call('host1', 'b.py')], [a, b]).map((text) => [...text.matchAll(/^(\S+\.py), /gm)].map((m) => m[1])), [['b.py', 'a.py']]);
});

test('the line the runner types and the call of the plan read the same, however either sets its quotes', () => {
  const typed = (words: string) => `python3 /tmp/circle-py-1a2b3c4d/py ${words}`;
  for (const [args, line] of [['192.0.2.1 80', "run 1-9c12ab34 30 client.py 192.0.2.1 80"], ['"a b" \'c d\'', "run 12-9c12ab34 600 client.py 'a b' 'c d'"], [`"it's" "$HOME; x"`, `start 2-9c12ab34 30 client.py 'it'"'"'s' '$HOME; x'`], ['', 'show 2-9c12ab34 0 client.py']] as const) {
    assert.equal(scriptLine(typed(line)), scriptCall(call('host1', 'client.py', ...(args ? [args] : [])), ALL), line);
  }
  assert.equal(scriptLine('python3 <internal-path> run 1-9c12ab34 30 client.py 192.0.2.1'), 'client.py 192.0.2.1', 'as the gateway gives it back');
  assert.equal(scriptCall({ args: ['host1', 'client.py'], keywords: { args: '192.0.2.1', timeout: 5 } }, ALL), 'client.py 192.0.2.1');
  for (const own of [typed('stop 9c12ab34'), 'shopt -s checkwinsize; stty cols 4000']) assert.equal(scriptLine(own), '', own);
  for (const other of ['python3 /tmp/x.py run 1 30 client.py', 'cat /tmp/a', 'python3 client.py 192.0.2.1', '']) assert.equal(scriptLine(other), null, other);
  assert.equal(scriptCall(call('host1', 'none.py'), ALL), null);
  assert.equal(scriptCall(call('host1', 'client.py', '192.0.2.1 80', '30', '1'), ALL), 'client.py 192.0.2.1 80', 'the time limit and the background are no arguments of the script');
});

test('a plan of any age is read: one without scripts has none, and what is no script is left out', () => {
  assert.deepEqual([planScripts(null), planScripts({}), planScripts({ scripts: 'x' }), planScripts({ scripts: [CLIENT, { name: 'a.py' }, null] })], [[], [], [], [CLIENT]]);
});

test('the words of a line are those of Python\'s shlex, and of bash where the runner typed it', () => {
  for (const [line, words] of [['a  "b c" \'d e\' f"g"h', ['a', 'b c', 'd e', 'fgh']], [`"a\\"b" 'c\\d' e\\ f "\\n"`, ['a"b', 'c\\d', 'e f', '\\n']], ['"" x \'\'', ['', 'x', '']], ['  ', []], ["a$'x'", ['a$x']]] as const) assert.deepEqual(shellWords(line), words, line);
  for (const open of ['"a', "'a", 'a\\']) assert.equal(shellWords(open), null, open);
  assert.deepEqual(shellWords("$'\\xe4\\xb8\\xad\\x09x' 'cost $' 'y'", true), ['中\tx', 'cost $', 'y']);
  assert.equal(scriptLine("python3 /tmp/circle-py-1a2b3c4d/py run 1-9c12ab34 30 client.py $'\\xe4\\xb8\\xad' '\"q\"'"), scriptCall({ args: ['host1', 'client.py', '中 \'"q"\''] }, ALL));
});

test('arguments are set so that a cell can hold them, with the same words', () => {
  for (const line of [`'{"a": 1, "b": [2,3]}' x`, `'it'"'"'s' "p,q"`, `"" 'x=1'`, `"a b" 'c d'`]) {
    const set = cellArguments(line);
    assert.deepEqual(shellWords(set), shellWords(line), set); assert.equal(set.includes('"') && set.includes("'"), false, set);
  }
  for (const line of ['a b', `"it's, so"`, `'{"a": 1}'`.slice(1, -1), `'say "x"' "it's"`, '"open']) assert.equal(cellArguments(line).includes('"') && cellArguments(line).includes("'") ? line : cellArguments(line), cellArguments(line), line);
  assert.equal(cellArguments(`"a b" c`), `"a b" c`, 'what is well stays as it is written');
});
