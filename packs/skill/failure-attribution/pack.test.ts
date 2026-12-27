import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PackManifest } from '../../../contracts/src/pack.ts';
import { scanSkillPack } from '../../../scripts/real/skill-script-safety.ts';
import { verifyCliInvocations } from '../../../scripts/real/verify-tool-cli.ts';
import { manifestProblems, readManifest, stagePack } from '../../workflow/case-review/packaging.ts';
import { FAILURE_ATTRIBUTOR_ROLE, renderAttributorAgentDefinition } from './functions/modules/attribution/agent.ts';
import { runFailureAttributionCli } from './tools/attribute-failure.ts';

const DIR = fileURLToPath(new URL('./', import.meta.url));
const FORBIDDEN_CALLER_WORDS = /(?<![a-z])case-compile(?![a-z])|(?<![a-z])compile-|tools\/delivery\.md|编译/;

test('failure-attribution manifest, schemas, role spec, and caller-agnostic CLI hold', async () => {
  assert.deepEqual(await manifestProblems(DIR), []);
  const manifest = await readManifest(DIR);
  assert.equal(PackManifest.parse(manifest).id, 'failure-attribution');
  assert.equal(JSON.parse(readFileSync(join(DIR, 'skill.json'), 'utf8')).modules[0].id, 'attribution');

  for (const name of readdirSync(join(DIR, 'tables')).filter((name) => name !== 'english.json')) {
    const schema = JSON.parse(readFileSync(join(DIR, 'tables', name), 'utf8'));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
  }
  for (const { path } of manifest.files) {
    assert.doesNotMatch(readFileSync(join(DIR, path), 'utf8'), FORBIDDEN_CALLER_WORDS, `${path} must stay caller-agnostic`);
  }
  const agentMd = readFileSync(join(DIR, 'agents/failure-attributor.md'), 'utf8');
  assert.equal(agentMd, renderAttributorAgentDefinition(FAILURE_ATTRIBUTOR_ROLE));

  const temp = await mkdtemp(join(tmpdir(), 'failure-attr-stage-'));
  try {
    const staged = await stagePack(DIR, temp);
    assert.deepEqual(scanSkillPack(staged).issues, []);
    const work = join(temp, 'work');
    await mkdir(work);
    await writeFile(join(work, 'session.txt'), 'seat#widget sync to peer-b\n     ^\nError: refused\n');
    await writeFile(join(work, 'notes.json'), JSON.stringify({ cases: { 'c-1': { judged: '未通过', remedy: '改写参数', evidence: 'Error: refused', attribution: 'producer_error' } } }));
    let out = '', err = '';
    const eCode = await runFailureAttributionCli(['extract', '--session', 'session.txt', '--markers', '["Error: refused"]', '--out', 'extracted.json'], { cwd: work, out: (s) => { out += s; }, err: (s) => { err += s; } });
    assert.equal(eCode, 0, err);
    assert.equal(JSON.parse(await readFile(join(work, 'extracted.json'), 'utf8')).syntax_rejected.length, 1);
    out = ''; err = '';
    const cCode = await runFailureAttributionCli(['check', '--device-text', 'session.txt', '--item', 'c-1', '--notes', 'notes.json'], { cwd: work, out: (s) => { out += s; }, err: (s) => { err += s; } });
    assert.equal(cCode, 0, err);
    assert.equal(JSON.parse(out).ok, true);

    const cliCheck = verifyCliInvocations(staged, new Set(), {
      'tools/attribute-failure.ts': [
        { argv: ['extract', '--session', 'session.txt', '--out', 'extracted2.json'], cwd: work, subcommand: 'extract', stdinValues: [], complete: { status: 0 } },
        { argv: ['check', '--device-text', 'session.txt', '--item', 'c-1', '--notes', 'notes.json'], cwd: work, subcommand: 'check', stdinValues: [], complete: { status: 0 } },
      ],
    });
    assert.equal(cliCheck.declarations, 1);
    assert.equal(await runFailureAttributionCli(['check', '--item', 'c-1', '--notes', 'missing.json'], { cwd: work, out: () => {}, err: (s) => { err = s; } }), 66);
    assert.match(err, /^Not found: .*\. Next: /);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('the check command cannot join two device quotes across a terminal carriage return', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'failure-quote-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(join(cwd, 'session.txt'), 'progress 10%\rprogress 100%\r\nready\r\n');
  for (const [evidence, expected] of [
    ['progress 10%progress 100%', false], ['progress 10%\nprogress 100%', false],
    ['progress 10%\rprogress 100%', true], ['progress 100%\nready', true],
  ] as const) {
    await writeFile(join(cwd, 'notes.json'), JSON.stringify({ cases: { c1: { judged: '合成判断', remedy: '复核', evidence } } }));
    let result = '';
    const code = await runFailureAttributionCli(['check', '--device-text', 'session.txt', '--item', 'c1', '--notes', 'notes.json'], { cwd, out: line => { result += line; } });
    assert.equal(code, expected ? 0 : 1, JSON.stringify(evidence));
    assert.equal(JSON.parse(result).ok, expected);
  }
});
