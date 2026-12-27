// Acceptance: the pack list and the start_run answer disclose the pack digest and the tools/ files of a pack that ships
// them (script-distribution, step 2), with one install command pinned to id@version and digest; the same digest pins a
// real /local-tools download that the local-tools CLI installs and verifies byte for byte. A pack without tools/ says
// nothing. Synthetic pack and fixtures only; no token appears anywhere it is read back.
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '../../hub/records/api.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { localToolsCommand } from '../../hub/server/cli-local-tools.ts';
import { withFiles, workflowPack, writePack, type PackDescription } from '../../hub/runs/packs/testing/builder.ts';
import { createTestHub, type TestHub, type TestUser } from '../../hub/server/testing-real.ts';
import { connect, type McpClient } from './support/mcp.ts';

const PACK = 'demo-local-tools';
/** A workflow without tools, of the same member. */
const PLAIN = 'demo-without-tools';
const TOOL_A = 'import { readFile } from "node:fs/promises";\nvoid readFile;\n';
const TOOL_B = 'export {};\n';

let postgres: TemporaryPostgres;
let hub: TestHub;
let reviewer: TestUser;
let client: McpClient;
let scratch: string;
let installed: string;
let published: { digest: string; version: string };

before(async () => {
  postgres = await startPostgres();
  hub = await createTestHub({ postgres, repositoryPacks: false, stubs: false, mindmapSkill: false, workbookSkill: false, xmlSkill: false, htmlSkill: false });
  reviewer = await hub.createUser('评审人');
  scratch = await mkdtemp(join(tmpdir(), 'circle-hub-local-tools-'));
  installed = join(scratch, 'skills');
  // Neither needs a product: a run of them opens on a Hub that holds none.
  const workflow = (id: string, title: string, files: Record<string, string> = {}): PackDescription =>
    withFiles(workflowPack({ id, title, product: { catalogs: [] } }), { 'knowledge.json': { schema: 'knowledge@1', requires: [] }, ...files });
  const publish = async (pack: PackDescription) => {
    const info = await hub.publishPack((await writePack(join(scratch, pack.id), pack)).dir);
    await hub.assignPack(reviewer.principal, pack.id);
    return { digest: info.digest, version: info.version };
  };
  published = await publish(workflow(PACK, '合成本地工具披露', { 'tools/fetch-run.ts': TOOL_A, 'tools/generate-workbook.ts': TOOL_B }));
  await publish(workflow(PLAIN, '合成无本地工具'));
  client = await connect(hub, reviewer.token, 'demo-local-tools');
});

after(async () => {
  await client?.close();
  await hub?.close();
  await postgres?.stop();
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, stdout: (line: string) => void out.push(line), stderr: (line: string) => void err.push(line), env: {}, cwd: scratch };
};

test('list_task_packs discloses the digest and the tools/ files with one install command, only for packs that ship tools', async () => {
  const answer = await client.call('list_task_packs', {});
  assert.equal(answer.isError, false);
  const mine = answer.out.packs.find((p) => p.id === PACK);
  assert.ok(mine, 'the synthetic pack is listed');
  assert.equal(mine.digest, published.digest);
  assert.equal(mine.local_tools?.count, 2);
  assert.deepEqual(mine.local_tools?.files, [
    { path: 'tools/fetch-run.ts', sha256: sha256Hex(TOOL_A), size: Buffer.byteLength(TOOL_A) },
    { path: 'tools/generate-workbook.ts', sha256: sha256Hex(TOOL_B), size: Buffer.byteLength(TOOL_B) },
  ]);
  assert.equal(mine.local_tools?.install, `circle-hub local-tools install ${PACK}@${published.version} --digest ${published.digest} --into <目录>`);
  assert.doesNotMatch(answer.text, /--digest|circle-hub local-tools install|安装：/);
  const withTools = answer.out.packs.filter((p) => p.local_tools !== undefined);
  assert.ok(withTools.some((p) => p.id === PACK));
  assert.ok(answer.out.packs.some((p) => p.id === PLAIN) && !withTools.some((p) => p.id === PLAIN), 'the workflow without tools says nothing');
  const modelPacks = JSON.parse(answer.raw.content[1].text!.slice('Machine-readable answer\n'.length)).packs as typeof answer.out.packs;
  for (const pack of answer.out.packs) {
    const rows = modelPacks.filter((row) => row.id === pack.id);
    assert.equal(rows.length, 1, 'each pack appears once in the model block');
    assert.equal(rows[0]!.digest, pack.digest);
    assert.deepEqual(rows[0]!.local_tools, pack.local_tools, 'the complete tool metadata stays in the model block');
  }
  const modelIds = modelPacks.filter((pack) => pack.local_tools !== undefined).map((pack) => pack.id).sort();
  assert.deepEqual(modelIds, withTools.map((pack) => pack.id).sort(), 'one install declaration per pack that ships tools, and none for the others');
  assert.equal(new Set(modelIds).size, modelIds.length, 'no pack carries the declaration twice');
});

test('start_run repeats the disclosure for the very version the run froze', async () => {
  const subject = await client.upload(new TextEncoder().encode('{"synthetic":true}\n'), 'subject.json', 'application/json');
  const started = await client.call('start_run', { pack: PACK, inputs: { target: { reference: subject } } });
  assert.equal(started.isError, false);
  assert.equal(started.out.run?.pack, `${PACK}@${published.version}`);
  assert.ok('local_tools' in (started.raw.structuredContent as Record<string, unknown>), 'the raw answer carries local_tools');
  assert.equal(started.out.local_tools?.count, 2);
  assert.equal(
    started.out.local_tools?.install,
    `circle-hub local-tools install ${PACK}@${published.version} --digest ${published.digest} --into <目录>`,
  );
  assert.doesNotMatch(started.text, /--digest|circle-hub local-tools install|安装：/);
  const model = JSON.parse(started.raw.content[1].text!.slice('Machine-readable answer\n'.length));
  assert.equal(model.run.pack, `${PACK}@${published.version}`);
  assert.equal(model.run.pack_digest, published.digest);
  assert.deepEqual(model.local_tools, started.out.local_tools, 'the frozen version keeps its complete install declaration in the model block');
  assert.ok(!started.text.includes(reviewer.token), 'no token in the answer text');
});

test('the disclosed digest pins a real local-tools install and verify against the running Hub', async () => {
  const run = io();
  const code = await localToolsCommand(
    ['install', `${PACK}@${published.version}`, '--digest', published.digest, '--into', installed, '--hub', hub.url],
    run,
    { input: Readable.from([`${reviewer.token}\n`]) },
  );
  assert.equal(code, 0, run.err.join('\n'));
  const target = join(installed, `${PACK}@${published.version}`);
  assert.equal(sha256Hex(await readFile(join(target, 'pack.json'))), published.digest, 'the installed manifest is the pinned digest');
  const verify = io();
  assert.equal(await localToolsCommand(['verify', target, '--digest', published.digest], verify), 0, verify.err.join('\n'));
  assert.ok([...run.out, ...run.err, ...verify.out, ...verify.err].every((line) => !line.includes(reviewer.token)), 'no token in any output');
});
