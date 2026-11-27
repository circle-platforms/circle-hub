import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readPackDirectory, validatePack } from '../../../hub/runs/api.ts';
import { scanSkillPack } from '../../../scripts/real/skill-script-safety.ts';
import { verifyCliInvocations } from '../../../scripts/real/verify-tool-cli.ts';
import { manifestProblems, stagePack } from '../../workflow/case-review/packaging.ts';
import * as pack from './api.ts';
import { runJudgmentCli } from './tools/judgment.ts';

const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
let tempRoot = '';
after(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

describe('judgment pack, manifest, safety scan, and CLI declaration', () => {
  it('validates manifest, skill-script safety scan, Hub validatePack, and CLI probes', async () => {
    const manifest = JSON.parse(await readFile(join(PACK_DIR, 'pack.json'), 'utf8')) as { id: string; embeds?: unknown[]; files: Array<{ path: string }> };
    assert.equal(manifest.id, 'judge-tools');
    assert.ok(Array.isArray(manifest.embeds) && manifest.embeds.length === 1);
    assert.deepEqual(await manifestProblems(PACK_DIR), [], 'run node packs/skill/judgment/api.ts sign');
    assert.equal(typeof pack.evaluateJudgments, 'function');
    assert.equal(typeof pack.computeCalibrationStats, 'function');

    const safety = scanSkillPack(PACK_DIR);
    assert.deepEqual(safety.issues, [], JSON.stringify(safety.issues));

    tempRoot = await mkdtemp(join(tmpdir(), 'judgment-pack-'));
    const staged = await stagePack(PACK_DIR, join(tempRoot, 'staged'));
    const read = await readPackDirectory(staged);
    assert.equal(read.ok, true, JSON.stringify(read));
    if (!read.ok) return;
    const valid = await validatePack(read.pack);
    assert.equal(valid.ok, true, JSON.stringify(valid));

    const cliOut: string[] = [];
    assert.equal(await runJudgmentCli(['--help'], { stdout: (l) => cliOut.push(l) }), 0);
    const decl = JSON.parse(await readFile(join(PACK_DIR, 'tools/judgment.cli.json'), 'utf8')) as { options: Array<{ name: string }> };
    const helpOpts = [...new Set([...cliOut.join('\n').matchAll(/--([a-z][a-z0-9-]*)/gu)].map((m) => m[1]!))].sort();
    assert.deepEqual(decl.options.map((o) => o.name).sort(), helpOpts);

    const work = join(tempRoot, 'work');
    await mkdir(work);
    const input = join(work, 'records.json');
    await writeFile(input, JSON.stringify([
      { provider: 'plumb', question_type: 'noul', task: 'single_cmd_judge', predicted_flag: true, actual_outcome: 'fail' },
      { provider: 'plumb', question_type: 'noul', task: 'single_cmd_judge', predicted_flag: false, actual_outcome: 'pass' },
    ]));
    const outFile = join(work, 'stats.json');
    const verified = verifyCliInvocations(staged, new Set<string>(), {
      'tools/judgment.ts': [{
        argv: ['calibrate', '--input', input, '--out', outFile],
        cwd: work,
        subcommand: 'calibrate',
        stdinValues: [],
        complete: { status: 0 },
      }],
    });
    assert.deepEqual(verified, { declarations: 1, invocations: 1, processes: 1 });
    assert.equal(JSON.parse(await readFile(outFile, 'utf8')).overall.cohens_kappa, 1);
  });
});
