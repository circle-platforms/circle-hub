// Scenario 7 (brief section 9): Call log: one line per call with trace id and session id;
// argument digest and size only.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { openConsole, type ConsoleClient } from './support/console.ts';
import { connect, type ConnectOptions, type McpClient } from './support/mcp.ts';

let postgres: TemporaryPostgres;
let hub: TestHub;
let reviewer: TestUser;
let client: McpClient;
let consoleClient: ConsoleClient;

const clients: McpClient[] = [];
/** A connection of the reviewer. */
async function open(options?: ConnectOptions): Promise<McpClient> {
  const opened = await connect(hub, reviewer.token, options);
  clients.push(opened);
  return opened;
}
/** Publishes the inventory of one synthetic environment under a name; its devices are clients with these names. */
async function inventory(name: string, devices: string[]): Promise<void> {
  const beds = [{ name: 'synthetic', services: [], reserved: [], devices: devices.map((device) => ({ name: device, type: 'client', ipv4: ['192.0.2.10/26'], ipv6: [] })) }];
  await hub.hub.docs.put(hub.admin.principal, name, Buffer.from(JSON.stringify({ schema: 'test-bed-manifest@1', beds })), { fileName: 'synthetic.json' });
}

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const TRACEPARENT = `00-${TRACE_ID}-00f067aa0ba902b7-01`;
const SESSION_ID = 'sess-s07-trace';

before(async () => {
  postgres = await startPostgres();
  // One workflow whose input is a named document: no product, no business system.
  hub = await createTestHub({ postgres, repositoryPacks: ['test-bed'], stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  reviewer = await hub.createUser('评审人');
  await hub.assignPack(reviewer.principal, 'test-bed');
  client = await open({ sessionId: SESSION_ID, traceparent: TRACEPARENT });
  consoleClient = await openConsole(hub, hub.admin.token);
});
after(async () => {
  for (const one of clients) await one.close().catch(() => undefined);
  await hub?.close();
  await postgres?.stop();
});

describe('scenario 7: call log', () => {
  test('one line per call with trace id and session id; argument digest and size only', async () => {
    // Make 3 distinct MCP calls with the client configured with traceparent & session
    const listAnswer = await client.call('list_task_packs', {});
    assert.equal(listAnswer.isError, false);
    assert.equal(listAnswer.out.trace, TRACE_ID, 'list_task_packs answer trace matches traceparent');

    const uploadAnswer = await client.call('upload_file', {
      file_path: Buffer.from(JSON.stringify({ test: 'content' })).toString('base64'),
      name: 'test.json',
      media_type: 'application/json',
    });
    assert.equal(uploadAnswer.isError, false);
    assert.equal(uploadAnswer.out.trace, TRACE_ID);

    await inventory('synthetic-one', ['client']);
    const startAnswer = await client.call('start_run', {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:synthetic-one' } },
      parameters: { action: 'search' },
    });
    assert.equal(startAnswer.isError, false, startAnswer.text);
    assert.equal(startAnswer.out.trace, TRACE_ID);

    // Query call log for this user
    const logPage = await hub.records.callLog.query(hub.admin.principal, {
      userId: reviewer.user.id,
      newestFirst: false,
    });

    const userCalls = logPage.items.filter(
      (entry) => entry.tool === 'list_task_packs' || entry.tool === 'upload_file' || entry.tool === 'start_run',
    );

    assert.equal(userCalls.length, 3, 'exactly one line per tool call');

    for (const call of userCalls) {
      assert.equal(call.trace_id, TRACE_ID, 'trace_id matches W3C traceparent trace id');
      assert.equal(call.session, SESSION_ID, 'session id matches Circle-Session-Id header');
      assert.match(call.args_digest, /^[0-9a-f]{64}$/, 'args_digest is sha256 hex');
      assert.ok(typeof call.args_size === 'number' && call.args_size > 0, 'args_size is positive byte count');
      assert.equal(call.call_result, 'ok', 'call_result is ok');
      assert.equal(call.user, reviewer.user.id, 'user id is recorded');
      assert.ok(typeof call.duration_ms === 'number' && call.duration_ms >= 0, 'duration_ms is recorded');

      // The full raw arguments must NOT be stored in the call log entry
      assert.equal((call as unknown as Record<string, unknown>).arguments, undefined);
    }

    const callsHtml = await consoleClient.get('/console/records');
    assert.equal(callsHtml.status, 200);
    assert.ok(callsHtml.body.includes('list_task_packs'), 'console calls page contains tool name');
    // The list names the call; its trace and session are read in the pane a row opens (decision 151: technical values
    // stand in the technical details, not in columns of every row).
    assert.ok(!callsHtml.body.includes(TRACE_ID), 'the list of calls carries no trace id');
    assert.ok(callsHtml.body.includes('call=' + userCalls[0].digest), 'each row links to its call');
    const oneCall = await consoleClient.get('/console/records?call=' + userCalls[0].digest);
    assert.equal(oneCall.status, 200);
    assert.ok(oneCall.body.includes(TRACE_ID), 'the selected call shows its trace id');
    assert.ok(oneCall.body.includes(SESSION_ID), 'and its session id');
  });

  test('a rejected pack function has a private argument preview and the code and path of each returned error', async () => {
    const { logsCommand } = await import('../../hub/server/cli.ts');
    // Two devices with one address: the pack's own function refuses the inventory.
    await inventory('synthetic-log', ['a', 'b']);
    const member = await open();
    const answer = await member.call('start_run', { pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:synthetic-log' } }, parameters: { action: 'search' } });
    assert.equal(answer.out.errors[0].code, 'test-bed.manifest_invalid');
    const lines: string[] = [];
    const io = { cwd: hub.records.dataDir, env: { CIRCLE_HUB_TOKEN: hub.admin.token }, stdout: (s: string) => lines.push(s), stderr: (s: string) => assert.fail(s) };
    assert.equal(await logsCommand(['export', '--tool', 'start_run'], {
      io, records: async () => hub.records, config: () => assert.fail('the supplied token authenticates directly'), deps: async () => hub.deps, actingAdmin: async () => hub.admin.principal,
    }, { io }), 0);
    const row = lines.join('\n').split('\n').map(s => JSON.parse(s)).find(row => row.trace_id === answer.out.trace);
    const reasons: string[] = row.admin_reasons ?? [];
    const preview = reasons.find(reason => reason.startsWith('参数预览 '));
    assert.ok(preview, 'administrator export has a redacted preview');
    const args = JSON.parse(preview.slice('参数预览 '.length));
    assert.equal(args.pack, 'test-bed');
    assert.equal(args.inputs.inventory.external, 'doc:doc:synthetic-log');
    assert.deepEqual(Object.keys(args.parameters), ['action']);
    assert.equal(args.parameters.action.type, 'string');
    assert.ok(!preview.includes('search'));
    const errors = reasons.filter(reason => reason.startsWith('调用错误 ')).map(reason => JSON.parse(reason.slice('调用错误 '.length)));
    assert.deepEqual(errors, answer.out.errors.map(({ code, path }) => path === undefined ? { code } : { code, path }));
    const inspector = await consoleClient.get('/console/records?call=' + row.digest);
    assert.ok(inspector.body.includes('参数预览') && inspector.body.includes(answer.out.errors[0].code));
    assert.ok(!inspector.body.includes(answer.out.errors[0].message));
    assert.ok(answer.out.errors[0].fix && !inspector.body.includes(answer.out.errors[0].fix));
    assert.equal(row.args_preview, null);
    const publicReceipt = await hub.records.store.get(row.digest);
    const memberRow = (await hub.records.callLog.query(reviewer.principal, { traceId: answer.out.trace })).items[0];
    const observation = await member.call('get_nodes', { observability: { calls: { trace: answer.out.trace } } });
    for (const view of [publicReceipt, memberRow, observation.out]) {
      assert.doesNotMatch(JSON.stringify(view), /synthetic-log|参数预览|manifest_invalid.*自动化测试环境清单/);
    }
    const success = await member.call('list_task_packs', {});
    const okRow = (await hub.records.callLog.query(hub.admin.principal, { traceId: success.out.trace })).items[0];
    assert.equal(okRow.call_result, 'ok');
    assert.equal(okRow.args_preview, null);
    assert.ok(!okRow.admin_reasons?.some(reason => reason.startsWith('参数预览 ')));
  });

  test('a refusal that repeats its input to the caller leaves it out of the administrator reasons: a local path, wrapped base64, a parameter', async () => {
    await inventory('synthetic-count', ['client']);
    const member = await open();
    const encoded = Buffer.from('合成文件内容，用于核对被拒上传。').toString('base64');
    for (const [label, marker, call] of [
      ['local path', 'synthetic-local-marker', () => member.call('upload_file', { file_path: 'folder/synthetic-local-marker/file.txt' })],
      ['wrapped base64', encoded.slice(0, 16), () => member.call('upload_file', { file_path: encoded.slice(0, 16) + '\n' + encoded.slice(16) })],
      ['parameter', 'synthetic-count-text', () => member.call('start_run', {
        pack: 'test-bed', inputs: { inventory: { external: 'doc:doc:synthetic-count' } },
        parameters: { addresses: { segment: '192.0.2.0/26', count: 'synthetic-count-text' } },
      })],
    ] as const) {
      const answer = await call();
      assert.equal(answer.isError, true, label);
      const errors = answer.out.errors;
      assert.ok(errors.some((error) => error.message.includes(marker)), label + ': the caller receives the reason including its input');
      const [row] = (await hub.records.callLog.query(hub.admin.principal, { traceId: answer.out.trace })).items;
      const reasons = row.admin_reasons ?? [];
      assert.ok(reasons.some((reason) => reason.startsWith('参数预览 ')), label);
      assert.ok(!reasons.join('\n').includes(marker), label + ': administrator reasons omit the echoed input');
      const diagnostics = reasons.filter((reason) => reason.startsWith('调用错误 ')).map((reason) => JSON.parse(reason.slice('调用错误 '.length)));
      assert.deepEqual(diagnostics, errors.map(({ code, path }) => path === undefined ? { code } : { code, path }), label);
    }
  });

});
