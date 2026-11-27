import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runJudgeStats } from './judge-stats.ts';

test('T8.3 judge-stats computes command_judge & fidelity_judge calibration, excludes unobserved outcomes, and returns null kappa on single-class data', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cc-judge-stats-'));
  try {
    const returns = join(dir, 'returns'), verify = join(dir, 'verify'), fidelity = join(dir, 'fidelity'), out = join(dir, 'stats.json');
    await Promise.all([mkdir(returns), mkdir(verify), mkdir(fidelity)]);
    await writeFile(join(returns, 'index.json'), JSON.stringify({
      schema: 'device-returns@1',
      jobs: [{
        outcome: 'effective',
        rows: [
          { item: 'A1', verdict: 'fail' },
          { item: 'A2', verdict: 'pass' },
          { item: 'A3', verdict: 'not_run' },
          { item: 'A4', verdict: 'no_verdict' },
        ],
      }],
    }));
    await writeFile(join(verify, 'cmd.json'), JSON.stringify({
      judge: 'plumb',
      results: [
        { item: 'A1', steps: [{ verdict: 'reject', blocked: true, gate: { action: 'reject' } }] },
        { item: 'A2', steps: [{ verdict: 'pass', blocked: false, gate: { action: 'pass' } }, { verdict: 'unknown', truncated: true }] },
        { item: 'A3', steps: [{ verdict: 'pass', blocked: false, gate: { action: 'pass' } }] },
        { item: 'A4', steps: [{ verdict: 'reject', blocked: true, gate: { action: 'reject' } }] },
      ],
    }));
    await writeFile(join(fidelity, '00.verdict.json'), JSON.stringify({
      item: 'A1', model_disclosure: { prompt_version: 'plumb-choice@1' },
      steps: [{ n: '1', verdict: 'changed', model_judgment: { gate: { action: 'reject' } } }],
    }));
    await writeFile(join(fidelity, '01.verdict.json'), JSON.stringify({
      item: 'A2', model_disclosure: { prompt_version: 'plumb-choice@1' },
      steps: [{ n: '1', verdict: 'preserved', model_judgment: { gate: { action: 'pass' } } }],
    }));

    const res = await runJudgeStats(['--returns', returns, '--verify', verify, '--fidelity', fidelity, '--out', out]);
    assert.equal(res.code, 0, res.stderr);
    const parsed = JSON.parse(await readFile(out, 'utf8'));
    assert.equal(parsed.schema, 'compile-judge-stats@1');
    assert.equal(parsed.stats.overall.observed, 4);
    assert.equal(parsed.stats.overall.excluded_unobserved, 3);
    assert.deepEqual([parsed.stats.overall.tp, parsed.stats.overall.tn, parsed.stats.overall.precision, parsed.stats.overall.recall], [2, 2, 1, 1]);
    assert.equal(parsed.stats.by_task.command_judge.observed, 2);
    assert.equal(parsed.stats.by_task.fidelity_judge.observed, 2);

    // Single-class actual outcomes yield cohens_kappa: null rather than NaN
    const singleDir = join(dir, 'single');
    await mkdir(singleDir);
    await writeFile(join(singleDir, 'cmd.json'), JSON.stringify({ judge: 'jev', results: [{ item: 'A2', steps: [{ verdict: 'pass', blocked: false }] }] }));
    const deg = await runJudgeStats(['--returns', returns, '--verify', singleDir]);
    assert.equal(deg.code, 0, deg.stderr);
    assert.equal(JSON.parse(deg.stdout).stats.overall.cohens_kappa, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
