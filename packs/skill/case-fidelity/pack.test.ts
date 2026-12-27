import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PackManifest } from '../../../contracts/src/pack.ts';
import { scanSkillPack } from '../../../scripts/real/skill-script-safety.ts';
import { verifyCliInvocations } from '../../../scripts/real/verify-tool-cli.ts';
import { manifestProblems, readManifest, stagePack } from '../../workflow/case-review/packaging.ts';
import { FIDELITY_AUDITOR_ROLE, renderAuditorAgentDefinition } from './functions/modules/fidelity-audit/agent.ts';
import { runFidelityAuditCli } from './tools/fidelity-audit.ts';

const DIR = fileURLToPath(new URL('./', import.meta.url));
const FORBIDDEN_CALLER_WORDS = /(?<![a-z])case-compile(?![a-z])|(?<![a-z])compile-|编译/;

test('case-fidelity manifest, schemas, role spec, and caller-agnostic isolation hold', async () => {
  assert.deepEqual(await manifestProblems(DIR), []);
  const manifest = await readManifest(DIR);
  assert.equal(PackManifest.parse(manifest).id, 'case-fidelity');
  assert.equal(JSON.parse(readFileSync(join(DIR, 'skill.json'), 'utf8')).modules[0].id, 'fidelity-audit');

  for (const name of readdirSync(join(DIR, 'tables')).filter((name) => name !== 'english.json')) {
    const schema = JSON.parse(readFileSync(join(DIR, 'tables', name), 'utf8'));
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema', name);
  }
  for (const { path } of manifest.files) {
    const text = readFileSync(join(DIR, path), 'utf8');
    assert.doesNotMatch(text, FORBIDDEN_CALLER_WORDS, `${path} must stay caller-agnostic`);
  }
  const agentMd = readFileSync(join(DIR, 'agents/fidelity-auditor.md'), 'utf8');
  assert.equal(agentMd, renderAuditorAgentDefinition(FIDELITY_AUDITOR_ROLE));

  const temp = await mkdtemp(join(tmpdir(), 'case-fidelity-stage-'));
  try {
    const staged = await stagePack(DIR, temp);
    assert.deepEqual(scanSkillPack(staged).issues, []);
    const work = join(temp, 'work');
    await (await import('node:fs/promises')).mkdir(work);
    await writeFile(join(work, 'orig.json'), JSON.stringify({ intent: '验证配置', author_steps: ['配置接口 eth0'] }));
    await writeFile(join(work, 'impl.json'), JSON.stringify({ steps: [{ object: 'dut0', method: 'cmd_config', args: ['interface eth0'], keywords: {}, author_step_refs: ['1'] }] }));
    let out = '', err = '';
    const bCode = await runFidelityAuditCli(['brief', '--original', 'orig.json', '--plan', 'impl.json', '--out', 'audit.brief.json'], { cwd: work, out: (s) => { out += s; }, err: (s) => { err += s; } });
    assert.equal(bCode, 0, err);
    const brief = JSON.parse(await readFile(join(work, 'audit.brief.json'), 'utf8'));
    await writeFile(join(work, 'audit.verdict.json'), JSON.stringify({ steps: [{ n: '1', verdict: 'preserved', step_indices: [1], rationale: '一致' }], disclosure: '步骤 1 已保留' }));
    out = ''; err = '';
    const cCode = await runFidelityAuditCli(['check', '--file', 'audit.verdict.json', '--brief', 'audit.brief.json'], { cwd: work, out: (s) => { out += s; }, err: (s) => { err += s; } });
    assert.equal(cCode, 0, err);
    assert.equal(JSON.parse(out).preserved, 1);

    const cliCheck = verifyCliInvocations(staged, new Set(), {
      'tools/fidelity-audit.ts': [
        { argv: ['check', '--file', 'audit.verdict.json', '--brief', 'audit.brief.json'], cwd: work, subcommand: 'check', stdinValues: [], complete: { status: 0 } },
        { argv: ['brief', '--original', 'orig.json', '--plan', 'impl.json', '--out', 'audit.brief2.json'], cwd: work, subcommand: 'brief', stdinValues: [], complete: { status: 0 } },
      ],
    });
    assert.equal(cliCheck.declarations, 1);
    assert.equal(await runFidelityAuditCli(['check', '--file', 'missing.json', '--brief', 'audit.brief.json'], { cwd: work, out: () => {}, err: (s) => { err = s; } }), 66);
    assert.match(err, /^Not found: .*\. Next: /);
    assert.equal(brief.brief_sha256.length, 64);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
