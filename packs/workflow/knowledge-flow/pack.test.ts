import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ChecksFile, PackManifest, RequirementsFile, SlotsFile, WorkflowFile } from '../../../contracts/src/pack.ts';
import { readPackDirectory, runPublishCheck, validatePack } from '../../../hub/runs/api.ts';
import { osIsolationAvailable } from '../../../hub/rules/api.ts';
import project from './functions/project.ts';
import { PACK_DIR, computeManifest, manifestText, packFiles, stage } from './pack-files.ts';

const json = (path: string): unknown => JSON.parse(readFileSync(join(PACK_DIR, path), 'utf8'));
const text = (path: string): string => readFileSync(join(PACK_DIR, path), 'utf8');
const temporary: string[] = [];

after(async () => {
  for (const dir of temporary) await rm(dir, { recursive: true, force: true });
});

describe('knowledge-flow workflow pack files and projection', () => {
  it('pack.json lists exactly the pack files with matching digests', async () => {
    assert.equal(text('pack.json'), manifestText(await computeManifest()));
    const manifest = PackManifest.parse(json('pack.json'));
    assert.deepEqual([manifest.id, manifest.version, manifest.kind], ['knowledge-flow', '1.1.3', 'workflow']);
    const files = await packFiles();
    assert.ok(files.includes('workflow.json') && files.includes('requirements.json') && files.includes('checks.json') && files.includes('slots.schema.json') && files.includes('SKILL.md') && files.includes('functions/project.ts'));
    assert.ok(!files.some((f) => f.endsWith('.test.ts') || f === 'pack-files.ts' || f === 'api.ts'));
  });

  it('declares valid workflow, requirements, checks, and slots schemas', () => {
    const workflow = WorkflowFile.parse(json('workflow.json'));
    assert.equal(workflow.schema, 'workflow@1');
    assert.deepEqual(workflow.product, { catalogs: [] });
    assert.equal(workflow.subject, 'subject');
    assert.equal(workflow.inputs.length, 2);
    // The Hub registers the runner's base from this slot when it accepts a run, and the run needs no model to be accepted.
    assert.deepEqual(workflow.knowledge_flow, { slot: 'subject' });
    assert.deepEqual(RequirementsFile.parse(json('requirements.json')).requirements, []);

    const requirements = RequirementsFile.parse(json('requirements.json'));
    assert.equal(requirements.schema, 'requirements@1');
    assert.deepEqual(requirements.requirements, []);

    const checks = ChecksFile.parse(json('checks.json'));
    assert.deepEqual(checks.checks, []);

    const slotsSchema = SlotsFile.parse(json('slots.schema.json'));
    assert.deepEqual(slotsSchema.schema, 'slots@1');
  });

  it('projects knowledge-flow@1, rag-ingest-batch@1, and manual-fallback-decision@1 cleanly', () => {
    const flowProj = project({
      inputs: [{ slot: 'subject', parser: 'json@1', model: { schema: 'knowledge-flow@1', id: 'my-kb', title: '我的知识库', visibility: 'personal', format: 'markdown', index_mode: 'vector_chunks' } }],
    });
    assert.ok('items' in flowProj);
    assert.equal(flowProj.items[0]?.id, 'flow:my-kb');

    const batchProj = project({
      inputs: [{ slot: 'subject', parser: 'json@1', model: { schema: 'rag-ingest-batch@1', flow_id: 'my-kb', chunks: [{ source_ref: 'src:' + 'a'.repeat(64) }] } }],
    });
    assert.ok('items' in batchProj);
    assert.equal(batchProj.items.length, 1);

    const fallbackProj = project({
      inputs: [{ slot: 'subject', parser: 'json@1', model: { schema: 'manual-fallback-decision@1', product: 'famx', target_build: 'B1', decision: 'force_continue_with_declared_sources' } }],
    });
    assert.ok('items' in fallbackProj);
    assert.equal(fallbackProj.items[0]?.fields.decision, 'force_continue_with_declared_sources');

    const bad = project({ inputs: [] });
    assert.ok('error' in bad);
    assert.equal(bad.error.code, 'knowledge-flow.subject');
  });
});

describe('the staged knowledge-flow pack', { skip: (await osIsolationAvailable()) ? false : 'no OS network isolation on this machine (sandbox-exec)' }, () => {
  it('passes validation and publish check of the pack registry', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knowledge-flow-'));
    temporary.push(dir);
    await stage(dir);
    const read = await readPackDirectory(dir);
    assert.ok(read.ok, read.ok ? '' : JSON.stringify(read.problems, null, 1));
    const validation = await validatePack(read.pack);
    assert.ok(validation.ok, validation.ok ? '' : JSON.stringify(validation.problems, null, 1));
    assert.deepEqual(validation.pack.warnings.map((w) => w.rule), []);
    const report = await runPublishCheck({ pack: validation.pack, packDir: dir });
    assert.deepEqual(report.failures, [], JSON.stringify(report.failures, null, 1));
  });
});
