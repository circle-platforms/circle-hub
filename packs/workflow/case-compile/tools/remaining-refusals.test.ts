import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { CallFailure, callFailureData } from '../functions/text.ts';
import { canonicalJson } from '../functions/canonical-json.ts';
import { parsePriorPlanSnapshot } from '../functions/rework-history.ts';
import { parseCommaRoundList } from './rework-inputs.ts';
import { readKnowledge } from './authoring-brief.ts';

const invalid = (error: unknown): boolean => error instanceof CallFailure && error.category === 'invalid_parameters' && error.next_action.length > 0;

test('prior-round input validation is typed regardless of source-label prose', () => {
  assert.throws(() => parseCommaRoundList('', 2, '--prior-plans'), invalid);
  assert.throws(() => parseCommaRoundList('a,b,c', 2, '--prior-plans'), invalid);
  assert.throws(() => parsePriorPlanSnapshot({ items: [] }, new Set(['synthetic']), 'network permission denied'), invalid);
  assert.throws(() => parsePriorPlanSnapshot({ item: 'other', steps: [] }, new Set(['synthetic'])), invalid);
});

test('canonical JSON reports malformed Unicode and excessive depth as typed input errors', () => {
  for (const value of ['\ud800', Infinity, undefined]) assert.throws(() => canonicalJson(value), invalid);
  let nested: unknown = null; for (let index = 0; index < 1002; index++) nested = [nested];
  assert.throws(() => canonicalJson(nested), invalid);
  try { canonicalJson('\ud800'); } catch (error) { assert.equal(callFailureData(error).category, 'invalid_parameters'); }
});

test('knowledge brief parsing supplies a concrete typed recovery instead of a neutral fallback', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'typed-knowledge-')); t.after(() => rm(scratch, { recursive: true, force: true }));
  await mkdir(join(scratch, 'knowledge')); await writeFile(join(scratch, 'knowledge', 'nodes.jsonl'), '{"schema":"wrong","root":"synthetic"}\n');
  await assert.rejects(readKnowledge(scratch), (error: unknown) => invalid(error) && error instanceof CallFailure && error.next_action.includes('run-knowledge@1'));
});
