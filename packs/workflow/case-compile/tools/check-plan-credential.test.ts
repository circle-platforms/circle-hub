import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { main } from './check-plan.ts';

// The owner's answer of 2026-12-20 (item 8): the plan check of the tool a writer runs accepts a command written with a parameter the product declares
// as a credential. Until then it refused it, naming the position of the parameter and the product's statement (decision 235, rule one).
async function runCli(argv: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const out: string[] = [], err: string[] = [];
  const stdoutWrite = process.stdout.write.bind(process.stdout), stderrWrite = process.stderr.write.bind(process.stderr);
  process.stdout.write = ((chunk: string | Uint8Array) => { out.push(String(chunk)); return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string | Uint8Array) => { err.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { return { code: await main(argv), stdout: out.join(''), stderr: err.join('') }; }
  finally { process.stdout.write = stdoutWrite; process.stderr.write = stderrWrite; }
}

const SOURCE = 'the synthetic manual row of demo pool add: the second parameter is the passphrase of the pool';

async function checked(declaredPosition: number | null): Promise<{ code: number; report: { ok: boolean; problems?: Array<{ code?: string; message: string }> } }> {
  const dir = await mkdtemp(join(tmpdir(), 'plan-credential-'));
  try {
    const { fixture, cleanup, policy } = await import('../testing/inverse-alternatives.ts');
    const { frozenRun, groupFromSubject, writeSources } = await import('../testing/frozen-run.ts');
    const { treeLines } = await import('../testing/locked-tree.ts');
    const { QUOTE } = await import('../functions/test-support.ts');
    const declared = declaredPosition === null ? policy : { ...policy, credentials: [{ command_prefix: '/commands/demo/pool/add', parameter: declaredPosition, source: SOURCE }] };
    const value = fixture(['demo pool add one 10', cleanup('no demo pool add one')], declared);
    const catalog = value.subject.command_catalog as any, runId = 'run_synthetic_credential', cg = groupFromSubject(value);
    const run = frozenRun({ run: runId, root: catalog.root, command_policy: catalog.policy, groups: [cg.group], sources: cg.sources, items: [{ id: 'synthetic-item' }] });
    const plan = { item: 'synthetic-item', handling: 'handled', slots: { plan: [{ text: '合成计划', data: { ...(value.subject.data as Record<string, unknown>), expects: [{ text: QUOTE.text, quote: { ...QUOTE }, after: 1 }] } }] } };
    const file = join(dir, 'plan.json');
    await writeFile(file, JSON.stringify(plan));
    await writeFile(join(dir, 'run.json'), JSON.stringify(run));
    await writeSources(dir, cg.sources, cg.objects);
    await mkdir(join(dir, 'knowledge'));
    await writeFile(join(dir, 'knowledge', 'nodes.jsonl'), treeLines(catalog, runId).map((row) => JSON.stringify(row)).join('\n') + '\n');
    const answer = await runCli(['--file', file, '--run', dir]);
    return { code: answer.code, report: JSON.parse(answer.stdout) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('check-plan.ts accepts a command written with a parameter the product declares as a credential, as it accepts the same command with no declaration', async () => {
  const plain = await checked(null);
  assert.deepEqual([plain.code, plain.report.ok], [0, true], JSON.stringify(plain.report.problems));
  for (const position of [1, 0, 5]) {
    const declared = await checked(position);
    assert.deepEqual([declared.code, declared.report.ok, declared.report.problems ?? []], [0, true, plain.report.problems ?? []], 'position ' + position);
  }
});
