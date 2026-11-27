import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalBytes, newId, sha256Hex } from '../records/api.ts';
import type { Principal, RecordsKit } from '../records/api.ts';
import type { ExportedSuccessor, RunDetail } from '../ports.ts';
import type { VerificationPort, VerifiedInput } from './proof.ts';
import { loadReusedRows, selectDispatchSubset } from './selective.ts';

const admin: Principal = { id: 'usr_admin', name: 'admin', role: 'admin' };

function makeFixture(options: {
  verifyExclude?: readonly string[];
  planExclude?: readonly string[];
  editItem?: string;
  priorTerminal?: Record<string, 'pass' | 'no_verdict' | 'fail'>;
  sameTarget?: boolean;
} = {}) {
  const prevSubj = 'a'.repeat(64), currSubj = 'b'.repeat(64);
  const prevRec = 'c'.repeat(64), currRec = 'd'.repeat(64);
  const jobId = sha256Hex('prior-job'), reportShaPayload = 'e'.repeat(64);
  const prevPlanId = newId('run'), currPlanId = newId('run'), prevVerifyId = newId('run'), currVerifyId = newId('run');
  const ids = ['auto-0', 'auto-1', 'auto-2'];

  const terminalFor = options.priorTerminal ?? { 'auto-0': 'pass', 'auto-1': 'no_verdict', 'auto-2': 'pass' };
  const reportObj = {
    job: jobId,
    sha256: reportShaPayload,
    rows: ids.map((id) => ({
      item: id,
      dynamic_terminal: terminalFor[id],
      limits: [],
    })),
  };
  const reportBytes = canonicalBytes(reportObj);
  const reportRef = `src:${sha256Hex(reportBytes)}`;
  const fieldHash1 = sha256Hex('field-v1'), fieldHash2 = sha256Hex('field-v2');

  const planRunObj = (runId: string, subj: string, rec: string, fHash: string, reused: boolean, exclude?: readonly string[]) => ({
    run: runId,
    pack: 'synthetic-compile@1.0.0',
    started_at: '2026-11-28T00:00:00.000Z',
    ...(reused ? { predecessor: prevPlanId } : {}),
    parameters: { ...(exclude ? { exclude } : {}) },
    sources: [
      { slot: 'subject', role: 'subject', reference: `src:${subj}` },
      { slot: 'upstream', role: 'ground', reference: `rec:${rec}` },
    ],
    items: ids.map((autoid, index) => ({
      id: `item-${index}`,
      label: `Case ${index}`,
      location: `src:${subj}/parser/n${index}`,
      fields: { autoid, digest: fHash },
      ...(reused && autoid !== 'auto-1' ? { reuse: `rec:${prevRec}#/partitions/delivered/${index}` } : {}),
      ...(reused && options.priorTerminal ? { reuse: `rec:${prevRec}#/partitions/delivered/${index}` } : {}),
    })),
  });

  const subObj = (runId: string, subj: string, rec: string, fHash: string, edited?: string) => ({
    run: runId,
    items: ids.map((autoid, index) => ({
      item: `item-${index}`,
      handling: 'handled',
      slots: {
        plan: [{
          quotes: [{ reference: `src:${subj}/parser/expected-${index}`, text: 'ok' }],
          data: {
            step: edited === autoid ? 'edited-step' : `step-${index}`,
            upstream_receipt: `rec:${rec}`,
            record_sha256: fHash,
          },
        }],
      },
    })),
  });

  const currPlan = planRunObj(currPlanId, currSubj, currRec, fieldHash2, true, options.planExclude);
  const prevPlan = planRunObj(prevPlanId, prevSubj, prevRec, fieldHash1, false);
  const currVerify = {
    run: currVerifyId,
    pack: 'synthetic-compile@1.0.0',
    predecessor: currPlanId,
    started_at: '2026-11-28T00:02:00.000Z',
    parameters: { plan_run: currPlanId, ...(options.verifyExclude ? { exclude: options.verifyExclude } : {}) },
    sources: [],
    items: [],
  } as unknown as RunDetail['run'];

  const records = {
    objects: {
      async get(sha: string) {
        return sha === reportRef.slice(4) ? reportBytes : null;
      },
    },
    store: {
      async get(digest: string) {
        if (digest === prevRec) return { digest: prevRec, kind: 'validation_result', body: { run: 'upstream-v1' } };
        if (digest === currRec) return { digest: currRec, kind: 'validation_result', body: { run: 'upstream-v2' } };
        return null;
      },
      async find(q: { kind?: string; key?: string; value?: string }) {
        if (q.key === 'dispatch.phase' && q.value === 'reservation') {
          return {
            items: [{
              digest: sha256Hex('res-page'),
              created_at: '2026-11-28T00:01:00.000Z',
              body: {
                detail: {
                  phase: 'reservation',
                  binding: {
                    job: jobId,
                    input: {
                      run: prevVerifyId,
                      plan_run: prevPlanId,
                      item: 'item-0',
                      items: ids,
                      sha256: reportShaPayload,
                      target: options.sameTarget === false ? 'bed-b' : 'bed-a',
                      manifest_sha256: '1'.repeat(64),
                      build: 'Rel_1',
                    },
                  },
                },
              },
            }],
            next: null,
          };
        }
        return { items: [], next: null };
      },
      async findMany({ key, values }: { key: string; values: string[] }) {
        if (key === 'dispatch.job' && values.includes(jobId)) {
          return [{
            digest: sha256Hex('res-evt'),
            created_at: '2026-11-28T00:01:00.000Z',
            body: {
              detail: {
                phase: 'reservation',
                binding: {
                  job: jobId,
                  input: {
                    run: prevVerifyId,
                    plan_run: prevPlanId,
                    item: 'item-0',
                    items: ids,
                    sha256: reportShaPayload,
                    target: options.sameTarget === false ? 'bed-b' : 'bed-a',
                    manifest_sha256: '1'.repeat(64),
                    build: 'Rel_1',
                  },
                },
              },
            },
          }, {
            digest: sha256Hex('cmp-evt'),
            created_at: '2026-11-28T00:01:30.000Z',
            body: { detail: { phase: 'complete', done: true, outcome: 'effective' } },
          }];
        }
        return [];
      },
    },
  } as unknown as Pick<RecordsKit, 'store' | 'objects'>;

  const runs: VerificationPort = {
    getRun: async () => null,
    exportRun: async (_by, id) => {
      if (id === currPlanId) return { run: currPlan as never, run_reference: 'rec:' + sha256Hex('cp'), accepted_result_reference: null, result: null, submission: subObj(currPlanId, currSubj, currRec, fieldHash2, options.editItem) };
      if (id === prevPlanId) return { run: prevPlan as never, run_reference: 'rec:' + sha256Hex('pp'), accepted_result_reference: null, result: null, submission: subObj(prevPlanId, prevSubj, prevRec, fieldHash1) };
      return null;
    },
    exportSuccessors: async (_by, id): Promise<{ run: string; successors: ExportedSuccessor[] } | null> => {
      if (id !== prevPlanId) return null;
      return {
        run: prevPlanId,
        successors: [{ run: prevVerifyId, pack: 'synthetic-compile@1.0.0', started_at: '2026-11-28T00:01:00.000Z', predecessor: prevPlanId, parameters: { plan_run: prevPlanId }, sources: [] }],
      };
    },
  };

  const service = {
    async status() {
      return {
        job: jobId,
        phase: 'complete',
        outcome: 'effective' as const,
        frozen: false,
        result: reportRef,
        events: 2,
      };
    },
  } as never;

  const input: VerifiedInput = {
    run: currVerifyId,
    user: 'usr_member',
    lineage: currPlanId,
    ancestors: [currVerifyId, currPlanId],
    item: 'item-0',
    items: ids,
    plan_run: currPlanId,
    sha256: reportShaPayload,
    target: 'bed-a',
    manifest_sha256: '1'.repeat(64),
    build: 'Rel_1',
    generator: 'synthetic',
    result: 'rec:' + sha256Hex('vr'),
  };

  return { records, runs, service, currVerify, input, reportRef, reportBytes, jobId };
}

test('selectDispatchSubset skips unchanged passed items when continuing without exclude', async () => {
  const f = makeFixture();
  const selected = await selectDispatchSubset(f.records, f.runs, f.service, admin, f.currVerify, f.input);
  assert.deepEqual(selected.dispatchItems, ['auto-1']);
  assert.deepEqual(selected.reused.map((r) => r.item), ['auto-0', 'auto-2']);

  // Verify loadReusedRows integrity checks both valid and tampered reports.
  const loaded = await loadReusedRows(f.records, [{ item: 'auto-0', report: f.reportRef, job: f.jobId }, { item: 'auto-0', report: f.reportRef, job: 'wrong-job' }]);
  assert.equal(loaded.rows.size, 1);
  assert.equal(loaded.rows.get('auto-0')?.dynamic_terminal, 'pass');
});

test('selectDispatchSubset dispatches everything when exclude is set, an item plan was edited, or target differs', async () => {
  for (const patch of [{ verifyExclude: ['auto-1'] }, { planExclude: ['auto-1'] }, { sameTarget: false }] as const) {
    const f = makeFixture(patch);
    const selected = await selectDispatchSubset(f.records, f.runs, f.service, admin, f.currVerify, f.input);
    assert.deepEqual(selected.dispatchItems, f.input.items, JSON.stringify(patch));
  }

  const edited = makeFixture({ editItem: 'auto-0', priorTerminal: { 'auto-0': 'pass', 'auto-1': 'pass', 'auto-2': 'no_verdict' } });
  const editedSelected = await selectDispatchSubset(edited.records, edited.runs, edited.service, admin, edited.currVerify, edited.input);
  assert.deepEqual(editedSelected.dispatchItems, ['auto-0', 'auto-2'], 'edited auto-0 must re-dispatch alongside unpassed auto-2');
});
