// The check of a publication asks whether someone is compiling with the pack (story S05-5): the load is refused and says who. A run
// past its submission deadline is over whatever else it holds, and the deadline is a field of the run record the check already has
// in hand, so the check must read nothing more of such a run: not its results, its actions or its successors. In the load of 41
// packs on 2026-12-20 every check read the results of every run that had used the pack, and listed all runs for a skill, a product
// pack and a system pack (no run names a system pack); a folder of packs is checked, then checked again as it is published.
//
// The case rebuilds that shape on synthetic packs: a workflow that needs a skill, with runs that ended and runs that were left open,
// all past their deadline; then a folder with a new version of the workflow, of a system pack, of a product pack and of the skill,
// checked with `circle-hub pack publish --dry-run` and loaded with `circle-hub pack publish`, at two sizes of history. It counts
// reads of the record store (counts of queries and of runs, never time): neither command reads a run past its deadline, nor a result, an
// action or a successor of one. Each run carries all its cases, and on 2026-12-25 seven packs took twenty minutes to publish because
// every check read every run. A run stored before runs were indexed by their deadline is read once, for that entry. Beside the counts it
// pins that no answer changed: a run still inside its deadline refuses the load of the workflow and of the skill, is named, and is read;
// the load goes through once that run has its accepted result.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import pg from 'pg';
import { PgRecordStore } from '../../hub/records/store.ts';
import { casesBytes, ITEM, stagePack, stageSubmission } from '../../hub/runs/engine/testing/late-packs.ts';
import { productPack, systemPack, writePack, type PackDescription } from '../../hub/runs/packs/testing/builder.ts';
import { memoryOperatorTokens } from '../../hub/server/assemble/operator-token.ts';
import { adminCommands } from '../../hub/server/cli-admin.ts';
import { createCommandBridge, type CommandRun } from '../../hub/server/command-bridge.ts';
import { createTestHub } from '../../hub/server/testing-real.ts';
import { startPostgres } from '../../hub/testing/postgres.ts';
import { connect } from './support/mcp.ts';

const SKILL = 'synthetic-format';
const SYSTEM = 'synthetic-tracker';
const PRODUCT = 'synthetic-line';
const FLOW = 'synthetic-stage';
const HOUR = 3600_000;

const skillPack = (version: string): PackDescription => ({
  id: SKILL,
  version,
  kind: 'skill',
  title: '合成 skill',
  description: '测试用的合成 skill',
  files: { 'SKILL.md': '# 合成 skill\n\n仅用于测试。\n', 'skill.json': { schema: 'skill@1', parsers: [] } },
});

/** The synthetic stage workflow of the engine's tests, with the skill as its dependency. */
function flowPack(version: string): PackDescription {
  const spec = stagePack();
  const files: PackDescription['files'] = {};
  for (const [path, file] of Object.entries(spec.files)) {
    if (typeof file === 'string') files[path] = file;
    else if ('json' in file) files[path] = file.json as Record<string, unknown>;
    else throw new Error(`${path} is a function file of the engine's test packs`);
  }
  return { id: FLOW, version, kind: 'workflow', title: spec.title, description: spec.description, dependencies: [{ pack: SKILL }], files };
}

type Reads = ReadonlyMap<string, number>;

const RESULTS = 'find validation_result runs.result.run';
const ACTIONS = 'find action runs.action.run';
const SUCCESSORS = 'find run runs.predecessor';
const BY_PACK = 'find run runs.pack';
const ALL_RUNS = 'list run';
/** Runs handed out with their bodies: those whose deadline is in this hour or later, and those that have no entry for their deadline. */
const OPEN = 'runs that are open';
const UNINDEXED = 'runs without the entry';

const count = (reads: Reads, name: string): number => reads.get(name) ?? 0;

/** Runs `body` and counts the reads of every record store in this process, by what each asks for. */
async function counted<T>(body: () => Promise<T>): Promise<{ result: T; reads: Reads }> {
  const reads = new Map<string, number>();
  const tally = (name: string): void => void reads.set(name, count(reads, name) + 1);
  type Read = (this: unknown, query: { kind?: string; key?: string }, ...rest: unknown[]) => unknown;
  type Rows = (this: unknown, query: { key: string }, ...rest: unknown[]) => Promise<unknown[]>;
  const prototype = PgRecordStore.prototype as unknown as { find: Read; list: Read; findMany: Rows; findLacking: Rows };
  const original = { find: prototype.find, list: prototype.list, findMany: prototype.findMany, findLacking: prototype.findLacking };
  prototype.find = function (query, ...rest) {
    tally(`find ${query.kind ?? '*'} ${query.key}`);
    return original.find.call(this, query, ...rest);
  };
  prototype.list = function (query, ...rest) {
    tally(`list ${query.kind}`);
    return original.list.call(this, query, ...rest);
  };
  prototype.findMany = async function (query, ...rest) {
    const rows = await original.findMany.call(this, query, ...rest);
    if (query.key === 'runs.due') reads.set(OPEN, count(reads, OPEN) + rows.length);
    return rows;
  };
  prototype.findLacking = async function (query, ...rest) {
    const rows = await original.findLacking.call(this, query, ...rest);
    if (query.key === 'runs.pack') reads.set(UNINDEXED, count(reads, UNINDEXED) + rows.length);
    return rows;
  };
  try {
    return { result: await body(), reads };
  } finally {
    Object.assign(prototype, original);
  }
}

const said = (run: CommandRun): string => [...run.stdout, ...run.stderr].join('\n');

test('checking a publication reads nothing of a run past its deadline, and still names a run inside it', { timeout: 300_000 }, async (t) => {
  let clock = Date.parse('2026-12-20T00:00:00.000Z');
  const postgres = await startPostgres({ socket: true, passwordless: true });
  const root = await mkdtemp(join(tmpdir(), 'hub-publish-reads-'));
  const hub = await createTestHub({
    postgres,
    repositoryPacks: false,
    stubs: false,
    mindmapSkill: false,
    workbookSkill: false,
    xmlSkill: false,
    htmlSkill: false,
    requireOsIsolation: false,
    now: () => new Date(clock),
    packs: await Promise.all([skillPack('1.0.0'), systemPack({ id: SYSTEM, version: '1.0.0' }), productPack({ id: PRODUCT, version: '1.0.0' }), flowPack('1.0.0')].map(async (pack) => (await writePack(join(root, 'first', pack.id), pack)).dir)),
  });
  t.after(async () => {
    await hub.close();
    await postgres.stop();
    await rm(root, { recursive: true, force: true });
  });

  // `circle-hub pack publish` as the administrator, on the clock of the Hub and against its database.
  const database = hub.records.database;
  const bridge = createCommandBridge({
    cwd: root,
    env: {
      CIRCLE_HUB_DATA_DIR: hub.records.dataDir,
      CIRCLE_HUB_LOG_DIR: join(hub.records.dataDir, 'logs'),
      CIRCLE_HUB_HOST: '127.0.0.1',
      CIRCLE_HUB_PORT: '0',
      CIRCLE_HUB_DATABASE_SOCKET_DIR: postgres.socketDir,
      CIRCLE_HUB_DATABASE_PORT: String(database.port),
      CIRCLE_HUB_DATABASE_NAME: database.database,
      CIRCLE_HUB_DATABASE_USER: database.user,
    },
    overrides: { now: () => new Date(clock), keyProvider: () => hub.records.keyProvider, operatorTokens: () => memoryOperatorTokens(null, 'synthetic empty token store') },
    adminCommands: ({ readSecret }) => adminCommands({ readSecret, assembly: { requireOsIsolation: false, resourceCacheMs: 0, now: () => new Date(clock) } }),
  });
  const publish = (...argv: string[]) => counted(() => bridge.run(['pack', 'publish', ...argv], { token: hub.admin.token }));
  /** The folder of one version of the four packs, as an administrator hands it to the command. */
  const folder = async (version: string): Promise<string> => {
    const dir = join(root, `folder-${version}`);
    for (const pack of [skillPack(version), systemPack({ id: SYSTEM, version }), productPack({ id: PRODUCT, version }), flowPack(version)]) await writePack(join(dir, pack.id), pack);
    return dir;
  };

  const member = await hub.createUser('synthetic-compiler');
  await hub.assignPack(member.principal, FLOW);
  const client = await connect(hub, member.token);
  const cases = await client.upload(casesBytes(), 'synthetic-cases.json');
  const start = async (): Promise<string> => {
    const reply = await client.call('start_run', { pack: FLOW, inputs: { cases: { reference: cases } } });
    assert.equal(reply.out.call_result, 'ok', reply.text);
    return reply.out.run!.run;
  };
  const finish = async (run: string): Promise<void> => {
    const reply = await client.call('submit_result', stageSubmission(run, [ITEM.one, ITEM.two]));
    assert.equal(reply.out.acceptance, 'accepted', reply.text);
  };
  const inUse = async (): Promise<string[]> => (await client.call('list_task_packs', { pack_id: FLOW })).out.packs.filter((row) => row.id === FLOW).map((row) => row.pack);
  const latest = async (id: string): Promise<string | null> => (await hub.hub.registry.latestVersion(id))?.version ?? null;

  // The history: runs that ended with an accepted result and runs that were left open, then a day and an hour, so that every one
  // of them is past its submission deadline (24 hours after its start).
  let runs = 0;
  let current = '1.0.0';
  for (const [version, finished, open] of [['1.0.1', 2, 2], ['1.0.2', 6, 6]] as const) {
    for (let n = 0; n < finished; n++) await finish(await start());
    for (let n = 0; n < open; n++) await start();
    runs += finished + open;
    clock += 25 * HOUR;

    const dir = await folder(version);
    const preflight = await publish('--dry-run', dir);
    assert.equal(preflight.result.code, 0, said(preflight.result));
    assert.deepEqual(await inUse(), [`${FLOW}@${current}`], 'a dry run publishes nothing');
    const load = await publish(dir);
    assert.equal(load.result.code, 0, said(load.result));
    assert.deepEqual(await inUse(), [`${FLOW}@${version}`], 'the new version of the workflow is the one in use');
    current = version;

    for (const [what, reads] of [['dry run', preflight.reads], ['load', load.reads]] as const) {
      const label = `${runs} runs, ${what}`;
      assert.equal(count(reads, RESULTS), 0, `${label}: no result of a run past its deadline is read`);
      assert.equal(count(reads, ACTIONS), 0, `${label}: no action of a run past its deadline is read`);
      assert.equal(count(reads, SUCCESSORS), 0, `${label}: no successor of a run past its deadline is read`);
      assert.deepEqual([BY_PACK, ALL_RUNS, OPEN, UNINDEXED].map((name) => count(reads, name)), [0, 0, 0, 0], `${label}: no run past its deadline is read`);
    }
  }

  // The answer is the one it was: a run inside its deadline, among the old ones, refuses the load of the workflow and of the skill
  // and is named; the load goes through once that run has its accepted result, and the check reads it.
  const live = await start();
  const next = await folder('1.0.3');
  // As after the upgrade to this version: the runs of before have no entry for their deadline.
  const direct = new pg.Client({ ...postgres.config, database: database.database, ssl: false });
  await direct.connect();
  try {
    await direct.query("SET session_replication_role = 'replica'");
    assert.equal((await direct.query("DELETE FROM record_index WHERE key = 'runs.due'")).rowCount, runs + 1);
  } finally { await direct.end(); }
  let unindexed = runs + 1;
  for (const [what, argv] of [
    ['the skill, dry run', ['--dry-run', join(next, SKILL)]],
    ['the skill', [join(next, SKILL)]],
    ['the workflow', [join(next, FLOW)]],
  ] as const) {
    const { result: refusal, reads } = await publish(...argv);
    const text = said(refusal);
    assert.equal(refusal.code, 1, `${what} is refused while a run is inside its deadline:\n${text}`);
    assert.ok(text.includes('publish.compiling'), `${what}: the refusal is the one for a pack someone compiles with:\n${text}`);
    assert.ok(text.includes(live) && text.includes(member.user.name), `${what}: the refusal names the run and who compiles:\n${text}`);
    assert.equal(count(reads, UNINDEXED), unindexed, `${what}: the runs without the entry are read at the first check and not again`);
    unindexed = 0;
    // The control of the zero counts above: a read under these keys is counted where it does happen.
    assert.ok(count(reads, OPEN) > 0, `${what}: the run inside its deadline is read`);
    assert.ok(count(reads, ACTIONS) > 0, `${what}: the actions of a run inside its deadline are read`);
    assert.ok(count(reads, SUCCESSORS) > 0, `${what}: the successors of a run inside its deadline are read`);
  }
  assert.deepEqual(await inUse(), [`${FLOW}@1.0.2`], 'a refused load changes nothing');
  assert.equal(await latest(SKILL), '1.0.2');

  await finish(live);
  const done = await publish(next);
  assert.equal(done.result.code, 0, said(done.result));
  assert.deepEqual(await inUse(), [`${FLOW}@1.0.3`]);
  assert.ok(count(done.reads, RESULTS) > 0, 'a run inside its deadline is still read');
});
