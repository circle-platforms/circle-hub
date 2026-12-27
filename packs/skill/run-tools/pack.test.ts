import '../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readPackDirectory, validatePack } from '../../../hub/runs/api.ts';
import { scanSkillPack } from '../../../scripts/real/skill-script-safety.ts';
import { manifestProblems, stagePack } from '../../workflow/case-review/packaging.ts';
import * as pack from './api.ts';

const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
let tempRoot = '';
after(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

describe('run-tools pack and modules', () => {
  it('passes manifestProblems, skill safety scan, and Hub validatePack on staged copy', async () => {
    const manifest = JSON.parse(await readFile(join(PACK_DIR, 'pack.json'), 'utf8')) as { id: string; version: string; files: Array<{ path: string }> };
    assert.equal(manifest.id, 'run-tools');
    assert.deepEqual(await manifestProblems(PACK_DIR), [], 'run node packs/skill/run-tools/api.ts sign');
    assert.ok(manifest.files.some((f) => f.path === 'functions/modules/http-resilience/index.ts'));
    assert.equal(typeof pack.EndpointCircuitBreaker, 'function');
    assert.equal(typeof pack.fetchWithResilience, 'function');
    const safety = scanSkillPack(PACK_DIR);
    assert.deepEqual(safety.issues, [], JSON.stringify(safety.issues));
    tempRoot = await mkdtemp(join(tmpdir(), 'run-tools-pack-'));
    const staged = await stagePack(PACK_DIR, join(tempRoot, 'staged'));
    const read = await readPackDirectory(staged);
    assert.equal(read.ok, true, JSON.stringify(read));
    if (!read.ok) return;
    const valid = await validatePack(read.pack);
    assert.equal(valid.ok, true, JSON.stringify(valid));
  });
});
