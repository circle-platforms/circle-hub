import '../../../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HOST_FILE_LINE_CHARS, hostFileLines, hostFilePathProblem, hostFileTexts } from './host-file.ts';

const SCRIPT = `import sys\nprint("it's \\"quoted\\" $HOME \`x\` \\\\ 100%", '中文')\n`;

test('a shell that runs the commands ends up with the text as it was written, and says so', () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-file-'));
  try {
    for (const content of [SCRIPT, SCRIPT.repeat(120)]) {
      const lines = hostFileLines('/tmp/case_1.py', content);
      assert.ok(lines.every((line) => line.length <= HOST_FILE_LINE_CHARS && !line.includes('"')));
      let said = '';
      for (const line of lines) { const ran = spawnSync('sh', ['-c', line.replaceAll('/tmp/case_1.py', join(dir, 'case_1.py'))], { encoding: 'utf8' }); assert.equal(ran.status, 0, ran.stderr); said += ran.stdout; }
      assert.equal(readFileSync(join(dir, 'case_1.py'), 'utf8'), content);
      assert.equal(said, 'FILE_OK\n');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a reader is shown the file, once, with the command that completes it; other commands read as they are', () => {
  const lines = hostFileLines('/tmp/case_1.py', SCRIPT.repeat(120)), object = 'server1';
  assert.ok(lines.length > 1);
  const shown = hostFileTexts([{ object, line: 'ss -tln' }, ...lines.map((line) => ({ object, line }))]);
  assert.equal(shown[0], 'ss -tln');
  assert.match(shown[1]!, /a part/);
  assert.ok(shown.at(-1)!.endsWith(SCRIPT.repeat(120)));
  assert.equal(hostFileTexts([{ object, line: lines.at(-1)!.replace(/^printf %s [^ ]+/, 'printf %s !!') }])[0]!.startsWith('printf'), true, 'a command of another form is not guessed at');
});

test('a path is one plain name under /tmp', () => {
  assert.equal(hostFilePathProblem('/tmp/207_client.py'), null);
  for (const path of ['/etc/passwd', '/tmp/../x', '/tmp/a b', '/tmp/a/b', '/tmp/$(x)', 7]) assert.notEqual(hostFilePathProblem(path), null, String(path));
});
