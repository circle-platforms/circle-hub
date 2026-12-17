// The admin call log of a refused call shows identifiers as they were written and masks free text (rejectedDiagnostics). The run a
// start_run names with knowledge_of is an identifier like its predecessor: the refusal at /knowledge_of is read against it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rejectedDiagnostics } from './call-diagnostics.ts';

test('the runs a refused start_run names are shown in the admin preview as they were written', () => {
  const before = 'run_01m0000000000000000000000a', beside = 'run_01m0000000000000000000000b';
  const reasons = rejectedDiagnostics('start_run', { pack: 'demo-pack', predecessor: before, knowledge_of: beside }, [{ code: 'SUBMISSION_SCHEMA_VIOLATION', path: '/knowledge_of', message: 'synthetic' }], false);
  const preview = reasons.find((reason) => reason.startsWith('参数预览 '));
  assert.ok(preview, JSON.stringify(reasons));
  const shown = JSON.parse(preview.slice('参数预览 '.length)) as Record<string, unknown>;
  assert.deepEqual([shown.predecessor, shown.knowledge_of], [before, beside]);
});
