// Scenario 21 (brief section 9): hand-ins of a shape that could break the checker itself, nested too deep, resting on a circular
// reference, or with a command written as a string. Each is refused with a fix of its own, and none is an internal error.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import { type McpClient } from './support/mcp.ts';
import { draft, finding, startReview } from './support/review.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncOneName: false, plm: false });
  client = await bed.connect(bed.reviewer, 'sess-s21-violations');
});

after(async () => {
  await bed?.close().catch(() => {});
  await postgres?.stop().catch(() => {});
});

describe('scenario 21: model violations handling and error routing', () => {
  test('deep nesting, reference cycle, and command string violations are refused with specific fixes without internal error', async () => {
    const run = await startReview(client, {
      product: bed.product.names[0],
      version: bed.site.LINE,
      inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.review}` } },
    });
    assert.ok(run.run);

    const item0 = run.items[0];

    // Case A: deep nesting (> 64 layers) is refused with SUBMISSION_SCHEMA_VIOLATION and fix "嵌套超过 64 层"
    const nest = (levels: number): Record<string, unknown> => {
      let value: Record<string, unknown> = { leaf: true };
      for (let i = 0; i < levels; i++) value = { d: value };
      return value;
    };
    const deepFinding = finding(item0, {
      data: nest(70),
    });
    const deepSub = draft(run, new Map([[item0.id, [deepFinding]]]));
    const deepAnswer = await client.call('submit_result', deepSub);
    assert.equal(deepAnswer.isError, true);
    assert.equal(deepAnswer.out.call_result, 'error');
    assert.equal(deepAnswer.out.acceptance, 'not_accepted');
    const deepErr = deepAnswer.out.errors.find((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION');
    assert.ok(deepErr, `expected SUBMISSION_SCHEMA_VIOLATION, got: ${JSON.stringify(deepAnswer.out.errors)}`);
    assert.match(deepErr.fix ?? '', /nested more than 64 levels deep/);

    // Case B: commands written as strings gets specific fix naming expected shape
    const cmdFinding = finding(item0, {
      commands: ['zone show' as unknown as { command: string }],
    });
    const cmdSub = draft(run, new Map([[item0.id, [cmdFinding]]]));
    const cmdAnswer = await client.call('submit_result', cmdSub);
    assert.equal(cmdAnswer.isError, true);
    assert.equal(cmdAnswer.out.call_result, 'error');
    assert.equal(cmdAnswer.out.acceptance, 'not_accepted');
    const cmdErr = cmdAnswer.out.errors.find((e) => e.code === 'SUBMISSION_SCHEMA_VIOLATION');
    assert.ok(cmdErr, `expected SUBMISSION_SCHEMA_VIOLATION, got: ${JSON.stringify(cmdAnswer.out.errors)}`);
    assert.equal(cmdErr.path, '/items/0/slots/findings/0/commands/0');
    assert.equal(
      cmdErr.fix,
      '/items/0/slots/findings/0/commands/0: expected object {"command": "<string>", "present"?: <boolean>}, received string',
    );

    // Case C: reference cycle in grounds is refused with REFERENCE_UNRESOLVED and a fix naming the cyclic reference
    const originalTreeReader = bed.hub.deps.knowledge.treeReader.bind(bed.hub.deps.knowledge);
    const cyclicRef = `tree:${run.root}/cyclic`;
    bed.hub.deps.knowledge.treeReader = (lock) => {
      const real = originalTreeReader(lock);
      return {
        ...real,
        read: async (root, path, entry, reader) => {
          if (path === '/cyclic') {
            return {
              readTier: 'model_readable',
              mediaType: 'text/plain',
              text: 'cyclic node',
              grounds: [`tree:${root}/cyclic`],
              validity: null,
            };
          }
          return real.read(root, path, entry, reader);
        },
      };
    };
    try {
      const cycleFinding = finding(item0, {
        grounds: [cyclicRef],
      });
      const cycleSub = draft(run, new Map([[item0.id, [cycleFinding]]]));
      const cycleAnswer = await client.call('submit_result', cycleSub);
      assert.equal(cycleAnswer.isError, true);
      assert.equal(cycleAnswer.out.call_result, 'error');
      assert.equal(cycleAnswer.out.acceptance, 'not_accepted');
      const cycleErr = cycleAnswer.out.errors.find((e) => e.code === 'REFERENCE_UNRESOLVED');
      assert.ok(cycleErr, `expected REFERENCE_UNRESOLVED, got: ${JSON.stringify(cycleAnswer.out.errors)}`);
      assert.equal(cycleErr.path, '/items/0/slots/findings/0/grounds/0');
      assert.ok(cycleErr.fix?.startsWith(`The reference is circular: ${cyclicRef}`), cycleErr.fix);
      const request=/Request rec:([0-9a-f]{64})/.exec(cycleErr.fix??'');assert.ok(request,'exhausted work names its durable repair request');
      const stored=await bed.hub.records.store.get<{run:string;kind:string;audience:string}>(request[1]);
      assert.ok(stored);assert.equal(stored.kind,'request');assert.equal(stored.body.run,run.run);assert.equal(stored.body.kind,'repair');
      assert.equal(stored.body.audience,bed.reviewer.principal.id);
    } finally {
      bed.hub.deps.knowledge.treeReader = originalTreeReader;
    }
  });
});
