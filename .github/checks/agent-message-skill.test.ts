import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const name = 'write-agent-messages';
const source = join(repo, '.agents', 'skills', name);
const tool = join(repo, 'tools', 'skills', 'export-agent-messages.ts');

test('the discoverable skill and portable archive contain the same source files', () => {
  assert.equal(realpathSync(join(repo, 'tools', 'skills', name)), realpathSync(source));
  const archive = unzipSync(execFileSync(process.execPath, [tool, 'zip']));
  const paths = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => join(entry.parentPath, entry.name).slice(source.length + 1))
    .sort();
  assert.deepEqual(Object.keys(archive).sort(), paths.map(path => `${name}/${path}`));
  for (const path of paths) {
    assert.deepEqual(Buffer.from(archive[`${name}/${path}`]!), readFileSync(join(source, path)), path);
  }
});

test('the text-only form carries the instructions and reference pages without a skill loader', () => {
  const entry = readFileSync(join(source, 'SKILL.md'), 'utf8').split(/\r?\n---\r?\n/u)[1]!.trim();
  const flat = execFileSync(process.execPath, [tool, 'markdown'], { encoding: 'utf8' });
  assert.ok(flat.startsWith(entry.split('\n')[0]!));
  assert.doesNotMatch(flat, /\]\(references\//u);
  for (const line of entry.split('\n').filter(line => !line.includes('](references/'))) {
    assert.ok(flat.includes(line), line);
  }
  for (const file of readdirSync(join(source, 'references'))) {
    const reference = readFileSync(join(source, 'references', file), 'utf8').trim();
    assert.ok(flat.includes(reference), file);
  }
});
