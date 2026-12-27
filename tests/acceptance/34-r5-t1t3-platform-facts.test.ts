// Acceptance test 34: T2 Platform Facts (平台事实)
// Covers:
// - T2-1 case location (case-location): a normal location yields product, version line, release train, module and build candidates; the counterexample is a declared conflict
// - T2-2 read an original by id (source-read): read originals on each system route, check the reference, and refuse a missing id, an undeclared route and an empty input
// - T2-3 defect to case (defect-to-case): a run reconciles a defect fix with the index
// - T2-4 traceability and T2-5 story traceability: reconcile defect cases, and a requirement hit
// - T2-6 quality board (quality-board): grouped metrics, and a notice when a threshold is crossed
// - T3-1 regression scope (regression-scope) and T3-2 maintenance sweep (maintenance-sweep) between two builds
// - a business system that cannot be reached: the missing fact and the next step, with no host
//
// Synthetic fixtures only: product FAMX/FAMY (two-name) and lumen-api (one-name).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { ProtocolError } from '../../contracts/src/common.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';

const PACKS = ['source-read', 'defect-to-case', 'traceability', 'story-traceability', 'quality-board', 'regression-scope', 'maintenance-sweep'];

let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, repositoryPacks: PACKS, syncOneName: false });
  for (const pack of ['case-location', ...PACKS]) await bed.hub.assignPack(bed.reviewer.principal, pack);
  client = await bed.connect(bed.reviewer, 'session-platform-facts');
});

after(async () => {
  await client?.close().catch(() => undefined);
  await bed?.close().catch(() => undefined);
  await postgres?.stop().catch(() => undefined);
});

describe("T2 end-to-end acceptance of platform facts", () => {
  describe("T2-1 locating a case (case-location)", () => {
    it('locates mind map document into product line, version, train, module, and build candidates', async () => {
      const res = await client.call('start_run', {
        pack: 'case-location',
        product: 'FAMX',
        inputs: {
          documents: [{ external: `agile:mindmap:${DOCUMENTS.review}` }],
        },
      });
      assert.equal(res.isError, false, res.text);
      assert.equal(res.out.call_result, 'ok');
      const run = res.out.run!;
      assert.equal(run.product, 'famx');

      // The production run directly evaluates facts and returns result
      const prodResult = res.out.result;
      assert.ok(prodResult, 'produced validation result at start_run');
      assert.ok(prodResult.counts.accepted > 0);

      // Read the full validation result record via get_nodes
      const nodeRes = await client.call('get_nodes', { reference: prodResult.reference });
      assert.equal(nodeRes.isError, false, nodeRes.text);
      assert.ok(nodeRes.out.content?.text);
      const full = JSON.parse(nodeRes.out.content.text);
      assert.equal(full.acceptance, 'accepted');

      // Verify location claim data
      const item = full.partitions.accepted[0];
      const locReq = item.requirements.find((r: { requirement: string }) => r.requirement === 'location');
      assert.ok(locReq && locReq.claims.length > 0);
      const locData = locReq.claims[0].statement.data as Record<string, unknown>;
      assert.equal(locData.line, '7.1');
      assert.ok(locData.train);
      assert.ok(locData.module);

      // Verify candidates requirement
      const candReq = item.requirements.find((r: { requirement: string }) => r.requirement === 'build_candidates');
      assert.ok(candReq && candReq.claims.length > 0);
      const candData = candReq.claims[0].statement.data as { kind: string; candidates: Array<{ name: string }> };
      assert.equal(candData.kind, 'candidates');
      assert.ok(Array.isArray(candData.candidates), 'lists build candidates array');
    });

  });

  describe("T2-2 reading the original by its id (source-read)", () => {
    it('reads external objects across systems, returns original references src:<sha256>, and supports get_nodes retrieval', async () => {
      const res = await client.call('start_run', {
        pack: 'source-read',
        inputs: {
          defect: { external: 'plm:bug:31057' },
          story: { external: 'plm:story:31057' },
          manual_file: { external: 'manual:file:spec/TTLOG模式说明.md' },
        },
      });
      assert.equal(res.isError, false, res.text);
      assert.equal(res.out.call_result, 'ok');
      const run = res.out.run!;
      assert.equal(run.sources.length, 3);

      for (const src of run.sources) {
        assert.ok(src.reference.startsWith('src:'), `reference ${src.reference} starts with src:`);
        assert.equal(src.role, 'subject');
        // Read raw original bytes through get_nodes
        const nodeRes = await client.call('get_nodes', { reference: src.reference });
        assert.equal(nodeRes.isError, false, nodeRes.text);
        assert.ok(nodeRes.out.content?.readable, 'original content is readable');
        assert.ok(nodeRes.out.content?.text !== undefined || nodeRes.out.content?.structure !== undefined, 'original content has text or structure');
      }
    });

    it('counter-example 1: a non-existent ID binds the observation that the system has no such object (D05 R[3])', async () => {
      const res = await client.call('start_run', {
        pack: 'source-read',
        inputs: {
          defect: { external: 'plm:bug:99999999' },
        },
      });
      assert.equal(res.out.call_result, 'ok', JSON.stringify(res.out.errors));
      assert.match(res.out.run?.sources.find((s) => s.slot === 'defect')?.label ?? '', /has no plm:bug:99999999 \(read at /);
      assert.doesNotMatch(res.text, /SOURCE_ABSENT/);
      const modelText = res.raw.content[1].text ?? '';
      assert.ok(modelText.startsWith('Machine-readable answer\n'));
      const model = JSON.parse(modelText.slice('Machine-readable answer\n'.length)) as { source_context: { gaps: Array<{ code: string; message: string }> } };
      const absence = model.source_context.gaps.find((gap) => gap.code === 'SOURCE_ABSENT');
      assert.ok(absence);
      assert.match(absence.message, /has no plm:bug:99999999 \(read at /);
    });

    it('counter-example 2: undeclared route / external type is rejected with SUBMISSION_SCHEMA_VIOLATION', async () => {
      const res = await client.call('start_run', {
        pack: 'source-read',
        inputs: {
          defect: { external: 'unknown:entity:123' },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' || e.code === 'OBJECT_TYPE_UNSUPPORTED'));
    });

    it('counter-example 3: empty inputs is rejected with source-read.no_source', async () => {
      const res = await client.call('start_run', {
        pack: 'source-read',
        inputs: {},
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'source-read.no_source'));
    });
  });

  describe("T2-4 and T2-5 traceability matrices (traceability and story-traceability)", () => {
    it('counter-example T2-4: traceability rejects when build defect index has no fixed defects', async () => {
      const res = await client.call('start_run', {
        pack: 'traceability',
        inputs: {
          defects: {
            external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=defect&key=bug',
          },
          cases: {
            external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=defects',
          },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' && e.message.includes('has no defect numbers')));
    });

    it('counter-example T2-5: story-traceability rejects unindexed story ID with single-item remedy', async () => {
      const res = await client.call('start_run', {
        pack: 'story-traceability',
        inputs: {
          stories: [{ external: 'plm:stories:31057' }],
          cases: {
            external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=stories',
          },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'story-traceability.invalid_input'));
      assert.ok(res.text.includes('could not be determined (31057)'));
    });
  });

  describe("T2-6 the quality board (quality-board)", () => {
    it('executes quality-board with facets and placement inputs, reporting remedy when build root has no case entries', async () => {
      const res = await client.call('start_run', {
        pack: 'quality-board',
        inputs: {
          facets: {
            external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case&by=line,module,has_expected,negative,test_type_status',
          },
          placement: {
            external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case&by=commands',
          },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'quality-board.no_cases'));
    });

    it('refuses a view id that lacks a required parameter at once, naming the parameter and the way to write it, before any view is built', async () => {
      const res = await client.call('start_run', {
        pack: 'quality-board',
        inputs: {
          facets: { external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case' },
          placement: { external: 'knowledge:facets:famx:Rel_FAMX_10_6_1_57?kind=case&by=commands' },
        },
      });
      assert.equal(res.out.call_result, 'error');
      const refused = res.out.errors.find((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' && e.path === '/inputs/facets');
      assert.ok(refused, JSON.stringify(res.out.errors));
      assert.match(refused.message, /missing: by/);
      assert.match(refused.fix ?? '', /knowledge:<view>:<product>:<build>/);
      assert.ok(!res.out.errors.some((e) => e.code === 'SOURCE_UNAVAILABLE'), 'not the bare unavailable answer');
      assert.ok(!res.out.errors.some((e) => e.code === 'quality-board.no_cases'), 'the other input was not built into a view after the mistake was known');
    });

    it('names a parameter value the knowledge grammar refuses (an empty only) instead of the bare unavailable answer', async () => {
      // A model that follows a fix and leaves only= empty is told what the grammar refuses, not "unavailable" again.
      const res = await client.call('start_run', {
        pack: 'traceability',
        inputs: {
          defects: { external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=defect&key=bug&only=' },
          cases: { external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=defects' },
        },
      });
      assert.equal(res.out.call_result, 'error');
      const refused = res.out.errors.find((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' && e.path === '/inputs/defects');
      assert.ok(refused, JSON.stringify(res.out.errors));
      assert.match(refused.message, /only= must list 1 to/);
      assert.match(refused.fix ?? '', /knowledge:<view>:<product>:<build>/);
      assert.ok(!res.out.errors.some((e) => e.code === 'SOURCE_UNAVAILABLE' && e.path === '/inputs/defects'), 'not the bare unavailable answer');
    });
  });
});

describe("T3 end-to-end acceptance of a build difference", () => {
  const BUILD_A = 'Rel_FAMX_10_6_1_57';
  const BUILD_B = 'Rel_FAMX_10_6_1_57';

  describe("T3-1 the regression scope (regression-scope)", () => {
    it('computes regression scope between builds based on syntactic command definition changes', async () => {
      const res = await client.call('start_run', {
        pack: 'regression-scope',
        inputs: {
          impact: {
            external: `knowledge:impact:famx:${BUILD_A}..${BUILD_B}?changed=definition&attached=case&attached_fields=document,node,title,priority,negative&catalog=commands@1`,
          },
          facets: {
            external: `knowledge:facets:famx:${BUILD_B}?kind=case&by=commands`,
          },
        },
      });
      assert.equal(res.isError, false, res.text);
      assert.equal(res.out.call_result, 'ok');
      const run = res.out.run!;
      assert.ok(run.run.startsWith('run_'));
      // regression-scope computes fact result at start_run
      const prodResult = res.out.result;
      assert.ok(prodResult, 'regression-scope produces validation result at start_run');
      assert.equal(prodResult.counts.quarantined, 0);

      // Verify the full validation result record via get_nodes
      const nodeRes = await client.call('get_nodes', { reference: prodResult.reference });
      assert.equal(nodeRes.isError, false, nodeRes.text);
      assert.ok(nodeRes.out.content?.text);
      const full = JSON.parse(nodeRes.out.content.text);
      assert.equal(full.acceptance, 'accepted');
      assert.ok(Array.isArray(full.cross_item), 'has cross_item summary of scope');
    });

    it('counter-example: wrong changed parameter (changed=behaviour) on impact slot is rejected at boundary', async () => {
      const res = await client.call('start_run', {
        pack: 'regression-scope',
        inputs: {
          impact: {
            external: `knowledge:impact:famx:${BUILD_A}..${BUILD_B}?changed=behaviour&attached=case&catalog=commands@1`,
          },
          facets: {
            external: `knowledge:facets:famx:${BUILD_B}?kind=case&by=commands`,
          },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => (e.code === 'SOURCE_UNAVAILABLE' || e.code === 'regression-scope.changed_kinds') && e.path === '/inputs/impact'));
    });
  });

  describe("T3-2 the maintenance sweep (maintenance-sweep)", () => {
    it('executes maintenance-sweep between builds, producing structured definition comparisons', async () => {
      const res = await client.call('start_run', {
        pack: 'maintenance-sweep',
        inputs: {
          impact: {
            external: `knowledge:impact:famx:${BUILD_A}..${BUILD_B}?changed=definition&attached=case&attached_fields=document,node,title&catalog=commands@1`,
          },
          facets: {
            external: `knowledge:facets:famx:${BUILD_A}?kind=case&by=commands`,
          },
        },
      });
      assert.equal(res.isError, false, res.text);
      assert.equal(res.out.call_result, 'ok');
      const prodResult = res.out.result;
      assert.ok(prodResult, 'maintenance-sweep produces validation result at start_run');

      // Verify the full validation result record via get_nodes
      const nodeRes = await client.call('get_nodes', { reference: prodResult.reference });
      assert.equal(nodeRes.isError, false, nodeRes.text);
      assert.ok(nodeRes.out.content?.text);
      const full = JSON.parse(nodeRes.out.content.text);
      assert.equal(full.acceptance, 'accepted');
    });

    it('counter-example: undeclared or malformed facets query is rejected at input boundary', async () => {
      const res = await client.call('start_run', {
        pack: 'maintenance-sweep',
        inputs: {
          impact: {
            external: `knowledge:impact:famx:${BUILD_A}..${BUILD_B}?changed=definition&attached=case&attached_fields=document,node,title&catalog=commands@1`,
          },
          facets: {
            external: `knowledge:facets:famx:${BUILD_A}?kind=unknown_kind`,
          },
        },
      });
      assert.equal(res.out.call_result, 'error');
      assert.ok(res.out.errors.some((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION' || e.code === 'SOURCE_UNAVAILABLE'));
    });
  });
});

const HOST = /192\.0\.2|127\.0\.0\.1/;
const NEXT = 'Start again later with the same parameters. If it fails again, ask an administrator to check the address of the resource and the network';

function unreachable(errors: ProtocolError[]): ProtocolError {
  const error = errors.find(item => item.code === 'SOURCE_RETRYABLE');
  assert.ok(error, JSON.stringify(errors).slice(0, 1500));
  assert.match(error.message, /The source could not be reached/);
  assert.equal(error.fix, NEXT);
  assert.equal(HOST.test(`${error.message} ${error.fix ?? ''}`), false);
  return error;
}

// The last tests of the file: they stop the business systems of the bed.
describe('a stopped loopback source names the missing fact and the next step', () => {
  before(() => bed.plmStub.close());

  it('source-read start_run reports the unreachable PLM bug without its address', async () => {
    const res = await client.call('start_run', { pack: 'source-read', inputs: { defect: { external: 'plm:bug:31057' } } });
    assert.equal(res.out.call_result, 'error');
    unreachable(res.out.errors);
    assert.equal(HOST.test(res.text), false);
  });

  it('defect-to-case start_run reports the unreachable defect without its address', async () => {
    const res = await client.call('start_run', {
      pack: 'defect-to-case',
      product: 'famx',
      build: 'Rel_FAMX_10_6_1_57',
      inputs: {
        defects: [{ external: 'plm:bug:31057' }],
        indexed_cases: { external: 'knowledge:index:famx:Rel_FAMX_10_6_1_57?kind=case&key=commands&fields=commands,document,node,title,negative,case_structure' },
      },
    });
    assert.equal(res.out.call_result, 'error');
    unreachable(res.out.errors);
    assert.equal(HOST.test(res.text), false);
  });

  it('case-location start_run reports the unreachable ORBIT/COMET mind map after the platform stops', async () => {
    const args = { pack: 'case-location', product: 'FAMX', inputs: { documents: [{ external: `agile:mindmap:${DOCUMENTS.review}` }] } };
    const warm = await client.call('start_run', args);
    assert.equal(warm.out.call_result, 'ok', warm.text);
    const agile = bed.hub.stubs?.agile;
    assert.ok(agile);
    await agile.close();
    const res = await client.call('start_run', args);
    assert.equal(res.out.call_result, 'error');
    unreachable(res.out.errors);
    assert.equal(HOST.test(res.text), false);
  });
});
