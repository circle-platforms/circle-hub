// The shapes of a knowledge base built by a member (08-12, 15-4): a workflow that builds knowledge bases names the slot of its document, an
// administrator's decision says who may use a base, and the top of a version's knowledge carries the sources the reader set for it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOWLEDGE_FLOW_VISIBILITY_SCHEMA, KnowledgeFlowVisibilityDecision, schemas } from './knowledge.ts';
import { WorkflowFile } from './pack.ts';
import { GetNodesOutput } from './tools.ts';

const input = (extra: Record<string, unknown> = {}) => ({ slot: 'subject', role: 'subject', description: '一份 JSON 文档', accepts: ['application/json'], required: true, many: false, ...extra });
const workflow = (extra: Record<string, unknown>, inputs = [input()]) => ({ schema: 'workflow@1', inputs, parameters: [], product: { catalogs: [] }, subject: 'subject', projection: { module: 'functions/project.ts' }, ...extra });

test('a workflow declares the one JSON slot whose document the Hub registers as a knowledge base', () => {
  assert.ok(WorkflowFile.safeParse(workflow({ knowledge_flow: { slot: 'subject' } })).success);
  assert.ok(WorkflowFile.safeParse(workflow({})).success, 'a workflow that declares nothing builds nothing');
  for (const [what, file] of [
    ['an unknown slot', workflow({ knowledge_flow: { slot: 'absent' } })],
    ['a slot that holds several documents', workflow({ knowledge_flow: { slot: 'subject' } }, [input({ many: true })])],
    ['a slot that does not accept JSON', workflow({ knowledge_flow: { slot: 'subject' } }, [input({ accepts: ['text/plain'] })])],
    ['more than the slot', workflow({ knowledge_flow: { slot: 'subject', extra: true } })],
  ] as const) {
    assert.equal(WorkflowFile.safeParse(file).success, false, what);
  }
});

test('the decision of an administrator names the base, the maintainer it was made for, who may use it and who decided', () => {
  const decision = { schema: KNOWLEDGE_FLOW_VISIBILITY_SCHEMA, flow: 'kb-one', maintainer: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t', visibility: 'public', decided_by: 'usr_01jacd5z8q3w7v9h2k4m6n8p0t', decided_at: '2026-11-28T00:00:00.000Z' };
  assert.ok(KnowledgeFlowVisibilityDecision.safeParse(decision).success);
  assert.ok(schemas[KNOWLEDGE_FLOW_VISIBILITY_SCHEMA]!.safeParse({ ...decision, visibility: 'personal', reason: '合成：收回' }).success, 'registered with the record shapes');
  assert.deepEqual(KnowledgeFlowVisibilityDecision.shape.visibility.options, ['personal', 'public']);
  for (const wrong of [{ visibility: 'team' }, { flow: 'Not A Slug' }, { decided_by: 'someone' }, { decided_at: 'yesterday' }, { reason: '' }, { extra: 1 }]) {
    assert.equal(KnowledgeFlowVisibilityDecision.safeParse({ ...decision, ...wrong }).success, false, JSON.stringify(wrong));
  }
});

test('get_nodes may carry the sources a reader set for a version beside the nodes, never in an error answer', () => {
  const root = 'a'.repeat(64);
  const trace = 'b'.repeat(32);
  const supplement = { flow: 'kb-spec', title: '研发 spec', sources: [{ label: 'spec.md', reference: 'src:' + 'c'.repeat(64), text: '合成规格', truncated: false, unread: null }, { label: 'gone.md', reference: null, text: null, truncated: false, unread: '这个来源现在读不出' }] };
  const answer = { call_result: 'ok', errors: [], trace, root, nodes: [], coverage: { complete: true, examined: 0, total: 0 }, next: null, supplements: [supplement] };
  assert.ok(GetNodesOutput.safeParse(answer).success);
  assert.ok(GetNodesOutput.safeParse({ ...answer, supplements: undefined }).success, 'optional');
  assert.equal(GetNodesOutput.safeParse({ ...answer, supplements: [{ ...supplement, sources: [{ ...supplement.sources[0], reference: 'rec:x' }] }] }).success, false, 'a reference is a reference');
  assert.equal(GetNodesOutput.safeParse({ ...answer, supplements: [{ ...supplement, surplus: 1 }] }).success, false);
  assert.equal(GetNodesOutput.safeParse({ call_result: 'error', errors: [{ code: 'SOURCE_UNAVAILABLE', message: '对你不可用' }], trace, supplements: [supplement] }).success, false, 'an error answer carries none');
});
