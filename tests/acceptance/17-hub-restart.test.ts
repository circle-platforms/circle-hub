// Scenario 17 (brief section 9 & task acceptance.md):
// Restart: stop the Hub process object, start a new one on the same data, previous runs and results are intact.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { RunSummary } from '../../contracts/src/run.ts';
import { createApp } from '../../hub/server/app.ts';
import { assembleHub } from '../../hub/server/assemble/hub.ts';
import { type ToolCallResult } from '../../hub/server/testing-real.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { openBed, type Bed } from './support/hub.ts';
import { checkAnswer, type McpClient } from './support/mcp.ts';
import { draft, finding, resultOf, runOf, startReview } from './support/review.ts';

let postgres: TemporaryPostgres;
let bed: Bed;
let client1: McpClient;
let consoleClient: ConsoleClient;

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncOneName: false, plm: false });
  client1 = await bed.connect(bed.reviewer, 'sess-s17-before');
  consoleClient = await openConsole(bed.hub, bed.reviewer.token);
});
after(async () => {
  await bed?.close().catch(() => {});
  await postgres?.stop().catch(() => {});
});

describe('scenario 17: hub process restart preserves runs and results', () => {
  let run1: RunSummary;
  let resultDigest: string;

  test('before restart: start a review run and submit result to completion', async () => {
    run1 = await startReview(client1, {
      product: bed.product.names[0],
      version: bed.site.LINE,
      inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.tiny}` } },
    });
    assert.ok(run1.run);

    const submission = draft(run1);
    const answer = await client1.call('submit_result', submission);
    assert.equal(answer.isError, false);
    assert.equal(answer.out.acceptance, 'accepted');

    const result = resultOf(answer);
    assert.equal(result.partitions.accepted.length, run1.items.length);

    // Stored validation result
    const stored = await bed.hub.records.store.find({ key: 'runs.result.run', value: run1.run });
    assert.equal(stored.items.length, 1);
    resultDigest = stored.items[0].digest;
  });

  test('stop the Hub process object, start a new one on the same data; runs and results are intact', async () => {
    // 1. Close first client and stop the initial Hub process object
    await client1.close().catch(() => {});
    await bed.hub.app.close();

    // 2. Start a fresh Hub assembly and app on the EXACT same records (same postgres database and vault)
    const config = {
      dataDir: bed.hub.records.dataDir,
      logDir: `${bed.hub.records.dataDir}/logs`,
      host: '127.0.0.1',
      port: 0,
      database: bed.hub.records.database,
      limits: { ...bed.hub.records.config.limits },
    };

    const reassembledHub = await assembleHub(config, bed.hub.records, {
      requireOsIsolation: false,
      requireVaultKey: false,
      resourceCacheMs: 0,
      extractDir: `${bed.hub.records.dataDir}/extracted`,
    });

    const restartedApp = createApp(reassembledHub.deps, {
      codeRoot: bed.hub.records.dataDir,
      closeTimeoutMs: 5000,
    });
    const info = await restartedApp.listen();

    // 3. Connect a new MCP client to the restarted Hub process on its new port
    const transport = new StreamableHTTPClientTransport(new URL(`http://${info.host}:${info.port}/mcp`), {
      requestInit: {
        headers: {
          authorization: `Bearer ${bed.reviewer.token}`,
          'circle-session-id': 'sess-s17-after',
        },
      },
    });
    const mcpSdkClient = new Client({ name: 'hub-client-restart-test', version: '1.0.0' });
    await mcpSdkClient.connect(transport);
    await mcpSdkClient.listTools();

    const client2: McpClient = {
      async call(name, args) {
        const raw = (await mcpSdkClient.callTool({ name, arguments: args })) as unknown as ToolCallResult;
        return checkAnswer(name, raw);
      },
      async upload(bytes, name, mediaType = 'application/json') {
        const answer = await client2.call('upload_file', {
          file_path: Buffer.from(bytes).toString('base64'),
          name,
          media_type: mediaType,
        });
        return answer.out.reference!;
      },
      close: () => mcpSdkClient.close(),
    };

    try {
      // 4. Verify previous runs and results are completely intact
      const runDetail = await reassembledHub.runs.getRun(bed.reviewer.principal, run1.run);
      assert.ok(runDetail, 'previous run is intact after restart');
      assert.equal(runDetail.run.run, run1.run);
      assert.equal(runDetail.submissions.length, 1);
      assert.equal(runDetail.submissions[0].acceptance, 'accepted');
      assert.equal(runDetail.latest?.record, resultDigest, 'latest result record digest matches');

      // Verify reading result by reference through MCP get_nodes on the restarted server
      const readResult = await client2.call('get_nodes', { reference: `rec:${resultDigest}` });
      assert.equal(readResult.isError, false);
      const storedResult=JSON.parse(readResult.out.content!.text!);
      assert.equal(storedResult.run,run1.run);
      assert.ok(run1.items.every(item=>readResult.text.includes(`Item ${item.id} `)));

      // Console on restarted Hub
      const reconnectedConsole = await openConsole(
        {
          ...bed.hub,
          port: info.port,
          app: restartedApp,
        },
        bed.reviewer.token,
      );
      const page = await reconnectedConsole.task(run1.run);
      assert.equal(page.status, 200);
      assert.ok(page.body.includes(run1.run));
    } finally {
      await client2.close().catch(() => {});
      await restartedApp.close().catch(() => {});
    }
  });

  // On 2026-12-16 the 24 plans of a batch were refused whole under a rule the next release of the Hub replaced. The member's client
  // handed the same bytes in again after the upgrade and got, in three seconds, the refusal the old release had stored: a repeated
  // submit_result is answered from the stored result (D05 R[5]), so the new rule never saw them, and the tools, which send no session
  // id, had no way to ask again. A refusal of the whole hand-in is the stored answer only for the release that gave it. The release
  // is the one release.json of the code root names, as a deploy writes it: the engine and /healthz read the same file.
  test('a hand-in refused whole is answered from the stored result by the release that refused it, and judged again by the next ones', async () => {
    const codeRoot = (id: string | null): string => {
      const dir = mkdtempSync(join(tmpdir(), 'hub-release-'));
      if (id !== null) writeFileSync(join(dir, 'release.json'), JSON.stringify({ schema: 'circle-hub-release@1', id }));
      return dir;
    };
    const hubOf = async (id: string | null) => {
      const root = codeRoot(id);
      const hub = await assembleHub({
        dataDir: bed.hub.records.dataDir, logDir: `${bed.hub.records.dataDir}/logs`, host: '127.0.0.1', port: 0,
        database: bed.hub.records.database, limits: { ...bed.hub.records.config.limits },
      }, bed.hub.records, { requireOsIsolation: false, requireVaultKey: false, resourceCacheMs: 0, extractDir: `${bed.hub.records.dataDir}/extracted`, codeRoot: root });
      const app = createApp(hub.deps, { codeRoot: root, closeTimeoutMs: 5000 });
      const info = await app.listen();
      const health = await (await fetch(`http://${info.host}:${info.port}/healthz`)).json() as { release: string | null };
      assert.equal(health.release, id, 'the process serves the release its code root names');
      const sdk = new Client({ name: 'hub-client-release-test', version: '1.0.0' });
      await sdk.connect(new StreamableHTTPClientTransport(new URL(`http://${info.host}:${info.port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bed.reviewer.token}` } } }));
      const call: McpClient['call'] = async (name, args) => checkAnswer(name, (await sdk.callTool({ name, arguments: args })) as unknown as ToolCallResult);
      return { call, close: async () => { await sdk.close().catch(() => {}); await app.close().catch(() => {}); } };
    };
    const results = async (run: string) => (await bed.hub.records.store.find({ key: 'runs.result.run', value: run })).items.length;
    const submissions = async (run: string) => (await bed.hub.records.store.find({ key: 'runs.submission.run', value: run })).items.length;
    // a finding that quotes a source file the run did not bind: the exact value does not resolve, and the whole hand-in is refused (T03 R[3])
    const unbound = (run: RunSummary, at: number) => { const item = run.items[at]!; return draft(run, new Map([[item.id, [finding(item, { quotes: [{ reference: 'src:' + 'f'.repeat(64), text: item.label }] })]]])); };

    // the release that refused it kept no release with its results, as every release before this rule: the shape the refusal of 2026-12-16 has
    let run: RunSummary, refused: ReturnType<typeof draft>, stored: number, firstRounds: unknown;
    const older = await hubOf(null);
    try {
      run = runOf(await older.call('start_run', { pack: 'case-review', product: bed.product.names[0], version: bed.site.LINE, inputs: { subject: { external: `agile:mindmap:${DOCUMENTS.untagged}` } } }));
      refused = unbound(run, 0);
      const first = await older.call('submit_result', refused);
      assert.deepEqual([first.out.acceptance, first.out.errors[0]?.code], ['not_accepted', 'REFERENCE_UNRESOLVED'], first.text.slice(0, 800));
      firstRounds = resultOf(first).rounds;
      stored = await results(run.run);
      const again = await older.call('submit_result', refused);
      assert.deepEqual([again.out.acceptance, again.out.errors, await results(run.run)], ['not_accepted', first.out.errors, stored], 'the release that refused it answers from what it stored');
    } finally {
      await older.close();
    }

    const next = await hubOf('b'.repeat(12));
    try {
      const judged = await next.call('submit_result', refused);
      assert.deepEqual([judged.out.acceptance, judged.out.errors[0]?.code], ['not_accepted', 'REFERENCE_UNRESOLVED'], 'this release refuses it for the same thing');
      assert.deepEqual([await results(run.run), await submissions(run.run)], [stored + 1, 1], 'the next release judged the same hand-in again, and it is still kept once');
      assert.deepEqual(resultOf(judged).rounds, firstRounds, 'being judged again used no repair round');
      await next.call('submit_result', refused);
      assert.equal(await results(run.run), stored + 1, 'and it answers from its own result from then on');
      // another hand-in with the same kind of mistake: the one before it counts as one repair round, however many releases judged it
      const second = await next.call('submit_result', unbound(run, 1));
      assert.deepEqual([second.out.acceptance, resultOf(second).rounds.used], ['not_accepted', 1], second.text.slice(0, 800));
    } finally {
      await next.close();
    }

    // a release after that one: the refusal now names a release, and it is not this one
    const later = await hubOf('c'.repeat(12));
    try {
      const before = await results(run.run);
      await later.call('submit_result', refused);
      assert.equal(await results(run.run), before + 1, 'a refusal another release recorded as its own is judged again as well');
      const accepted = await later.call('submit_result', draft(run));
      assert.equal(accepted.out.acceptance, 'accepted', accepted.text.slice(0, 800));
    } finally {
      await later.close();
    }
  });
});
