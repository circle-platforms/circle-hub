import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { envelopeOf } from '../functions/envelope.ts';
import { currentTargetBuilds, givenBookingOf, hubRunReader, hubTools, main, NotReady, openCompileToFile, OpenWait, roundBooking, settledBooking, startRunWaiting, versionBeingRead, type CallTool, type ReadRun, type ToolAnswer, type WaitOptions } from './open-compile.ts';
import { BED_DOCS, OTHER_BED_DOCS, bookingRow, compileMindmap, compileProjection } from '../testing/tool-projection.ts';
import { makeSkills } from '../testing/tool-skills.ts';
import { SCOPED_REOPEN } from '../testing/scoped-reopen.ts';
import { agentsAtOnce } from '../functions/agents-at-once.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { assertEnglish } from '../testing/english.ts';
import { neededProblems } from '../pack-files.ts';
import { MANIFEST_DOC } from '../functions/test-support.ts';
import { INTERNAL, pausedClock, scriptedHub } from '../testing/scripted-hub.ts';

const BOOKING = 'run_01bookingbookingbooking0', BOOKING_B = 'run_01bookingbookingbooking1', RECOMPOSE = 'run_01recomposerecompose00', PLAN = 'run_01planplanplanplanplan00';
const said = (envelope: Record<string, unknown>, failed = false): ToolAnswer => ({ failed, text: `合成答复\n供模型引用\n${JSON.stringify(envelope)}`, envelope });
function hub(answers: Partial<Record<string, ToolAnswer>>, autoids = SCOPED_REOPEN.scope.cases) {
  const project = compileProjection(autoids), calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const call: CallTool = async (name, args) => {
    calls.push({ name, args });
    const key = name === 'start_run' ? `start_run:${String(args.pack)}` : name;
    const answer = answers[key];
    if (!answer) throw new Error(`unexpected call ${key}`);
    if (name === 'start_run' && args.pack !== 'source-read' && !answer.failed) return said({ ...answer.envelope, run: { ...(answer.envelope!.run as { run: string }), items: project(args) } });
    return answer;
  };
  return { calls, connect: () => call };
}
const packs = (cc = '3.22.0', rc = '1.3.0', rows: unknown[] = [bookingRow()], extra: Record<string, unknown> = {}) => said({ call_result: 'ok', booking_documents: rows, packs: [{ pack: `case-compile@${cc}`, id: 'case-compile', version: cc, products: ['widget'] }, { pack: `recompose@${rc}`, id: 'recompose', version: rc, products: ['widget'] }], ...extra });
const RECOMPOSED = said({ call_result: 'ok', record: 'rec:' + 'a'.repeat(64), run: { run: RECOMPOSE } });
const PLANNED = said({ call_result: 'ok', record: 'rec:' + 'b'.repeat(64), run: { run: PLAN } });
const argv = (out: string, extra: string[] = []) => ['--hub', 'http://127.0.0.1:9/mcp', '--subject', 'agile:mindmap:900001', '--product', 'widget', '--build', 'Fixture_Build_A', '--booking', BOOKING, '--out', out, ...extra];
const modelArgv = (out: string, extra: string[] = []) => argv(out, ['--judge', 'model', ...extra]);
const autoArgv = (out: string, extra: string[] = []) => ['--hub', 'http://127.0.0.1:9/mcp', '--subject', 'agile:mindmap:900001', '--out', out, ...extra];

async function run(args: string[], connect: (o: string, b: string) => CallTool, root: string, stdin: string[] = ['synthetic-token-1234'], readRun?: ReadRun, wait?: WaitOptions) {
  const out: string[] = []; const write = process.stdout.write;
  process.stdout.write = ((text: string) => { out.push(text); return true; }) as typeof process.stdout.write;
  try { return { code: await main(args, async () => stdin, connect, root, readRun, wait), out: out.join('') }; } finally { process.stdout.write = write; }
}
async function setup(versions: Record<string, string> = { 'case-compile': '3.22.0', recompose: '1.3.0' }) {
  const root = await makeSkills(versions), dir = await mkdtemp(join(tmpdir(), 'open-compile-'));
  return { root, dir, at: (name: string) => join(dir, name), read: async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as Record<string, unknown> };
}

test('ready: both runs open in order, the plan run binds the recompose run after the start, and open-compile.json is written', async () => {
  const { root, at, read } = await setup(), h = hub({ list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED });
  const result = await run(argv(at('open-compile.json')), h.connect, root);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, new RegExp(`^就绪：用例重组运行 ${RECOMPOSE}、脚本编写运行 ${PLAN}，共 2 条用例，同时最多派 ${agentsAtOnce()} 个子代理`));
  assert.deepEqual(h.calls.map((c) => c.name + ':' + String(c.args.pack ?? '')), ['list_task_packs:', 'start_run:recompose', 'start_run:case-compile']);
  const plan = h.calls[2]!.args as { predecessor: string; inputs: Record<string, unknown> };
  assert.equal(plan.predecessor, BOOKING);
  assert.deepEqual(plan.inputs.recomposition_run, { reference: 'rec:' + 'a'.repeat(64) });
  assert.deepEqual(plan.inputs.recomposition_result, { run: RECOMPOSE }, 'bound by run id: the Hub binds its result after the start');
  assert.deepEqual([plan.inputs.contract, plan.inputs.inventory, plan.inputs.profile], [BED_DOCS.contract, BED_DOCS.inventory, BED_DOCS.profile].map((external) => ({ external })));
  const written = await read('open-compile.json');
  assert.deepEqual([written.ready, written.plan_run, written.recompose_run, written.estimated_minutes], [true, PLAN, RECOMPOSE, undefined]);
  assert.deepEqual(written.batches, [{ batch: 1, total: 1, count: 2, cases: SCOPED_REOPEN.scope.cases }]);
});

test('not ready: installed skill mismatch, refused starts and bad arguments stop cleanly', async () => {
  const { root, at } = await setup({ 'case-compile': '3.21.7', recompose: '1.3.0' });
  const h = hub({ list_task_packs: packs() }), r0 = await run(argv(at('o.json')), h.connect, root);
  assert.equal(r0.code, 69); assert.equal(r0.out.split('\n')[0], '无法编译：本机 case-compile skill 是 3.21.7，Hub 发布的是 3.22.0；下一步：重装 3.22.0 再开编译'); assert.deepEqual(JSON.parse(r0.out.trimEnd().split('\n').at(-1)!).code, 'not_ready'); assert.equal(h.calls.length, 1);

  const s2 = await setup();
  const refused = said({ call_result: 'error', errors: [{ code: 'case-compile.profile_invalid', message: '运行环境配置有 1 个问题，整份拒绝：/bed：运行环境配置属于自动化测试环境 bed-a，本谱系预订的是 bed-b', fix: '/bed：绑定属于 bed-b 的运行环境配置命名文档', path: '/inputs/profile' }] }, true);
  const h2 = hub({ list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': refused }), r1 = await run(argv(s2.at('o.json')), h2.connect, s2.root);
  assert.equal(r1.code, 65); assert.equal(r1.out, `无法编译：运行环境配置有 1 个问题，整份拒绝：/bed：运行环境配置属于自动化测试环境 bed-a，本谱系预订的是 bed-b（位置 /inputs/profile）；下一步：/bed：绑定属于 bed-b 的运行环境配置命名文档。已开的用例重组运行 ${RECOMPOSE} 没有用到，不影响下一次\n` + kindLine({ kind: 'hub_refused' })); assert.equal(h2.calls.filter((c) => c.name === 'start_run').length, 2, 'no rebinding and no retry');

  const h3 = hub({ list_task_packs: packs(), 'start_run:recompose': said({ call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', message: '敏捷平台上没有文档 900001', path: '/inputs/subject', fix: '核对文档号' }] }, true) }), r2 = await run(argv(s2.at('o2.json')), h3.connect, s2.root);
  assert.equal(r2.code, 65); assert.equal(r2.out, '无法编译：用例重组运行开不起来：敏捷平台上没有文档 900001（位置 /inputs/subject）；下一步：核对文档号\n' + kindLine({ kind: 'mind_map_unreadable' }));
  // A specification that the Hub cannot read is named: the user corrects its path, and neither the key nor the maintainer has to do with it.
  await writeFile(s2.at('spec.json'), JSON.stringify([{ file: 'manual:file:spec/one.md' }, { file: 'manual:file:spec/two.md' }]));
  const h4 = hub({ list_task_packs: packs(), 'start_run:recompose': said({ call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', message: '手册库里没有这个文件', path: '/inputs/evidence/1', fix: '核对路径' }] }, true) }), r3 = await run([...argv(s2.at('o3.json')), '--spec', s2.at('spec.json')], h4.connect, s2.root);
  assert.equal(r3.code, 65); assert.ok(r3.out.endsWith('下一步：核对路径\n' + kindLine({ kind: 'specification_unreadable', what: 'spec/two.md' })), r3.out);
  assert.deepEqual((h4.calls.at(-1)!.args.inputs as Record<string, unknown>).evidence, [{ external: 'manual:file:spec/one.md' }, { external: 'manual:file:spec/two.md' }]);
  await writeFile(s2.at('exists.json'), '{}'); const again = hub({});
  const out = await run(argv(s2.at('exists.json')), again.connect, s2.root);
  assert.equal(out.code, 75); assert.match(out.out, /^无法编译：--out .+ 已经存在，不覆盖/); assert.equal(again.calls.length, 0);
  const badDoc = await run(argv(s2.at('n.json'), ['--profile', 'runtime-profile']), hub({ list_task_packs: packs() }).connect, s2.root);
  assert.match(badDoc.out, /^参数无效：--profile/); assert.ok(badDoc.out.includes(BED_DOCS.profile));
});

test('the machine part of a tool answer is the JSON after the marker', () => {
  assert.deepEqual(envelopeOf('文字\n供模型引用\n{"call_result":"ok"}'), { call_result: 'ok' });
  assert.deepEqual(envelopeOf('Text {\nMachine-readable answer\n{"call_result":"ok"}', { marked: true }), { call_result: 'ok' }, 'the heading the Hub will have');
  assert.deepEqual(envelopeOf('{"call_result":"error"}'), { call_result: 'error' });
  assert.equal(envelopeOf('没有机器部分'), null);
  // A kept file that may not be an answer at all is read only under the heading, and what follows the object is not part of it.
  assert.equal(envelopeOf('{"call_result":"error"}', { marked: true }), null);
  assert.deepEqual(envelopeOf('文字\n供模型引用\n{"a":{"b":1}}\n合成尾部', { marked: true }), { a: { b: 1 } });
});

/** A booking of the whole of bed-a as the Hub keeps it, what the Hub lists of it, and what it answers of its devices now. The answers have the shape of real ones: a device that was not read has no row, and `reason` says which and whom to ask. */
const WHOLE_BED = (() => {
  const bed = MANIFEST_DOC.beds[0]!, manifest = { ...MANIFEST_DOC, beds: [bed, { ...bed, name: 'bed-b' }] }, inventory = '3'.repeat(64);
  const held = bed.devices.map(device => ({ mine: true, run: BOOKING, key: `bed/bed-a/${device.name}`, until: null }));
  const run = { run: BOOKING, pack: 'test-bed@1.0.0', groups: [{ action: 'acquire', bed: 'bed-a', inventory, manifest }], sources: [{ slot: 'inventory', external: BED_DOCS.inventory, reference: 'src:' + inventory }], leases: [{ keys: held.map(row => row.key), lease: 'lease_synthetic', until: null }] };
  const rows = ['dut0', 'dut1', 'client0', 'router0', 'server0'].map((name) => ({ label: 'bed-a/' + name, build: name.startsWith('dut') ? 'Fixture_Build_A' : null, base: null }));
  const without = (...names: string[]) => rows.filter((row) => !names.some((name) => row.label === 'bed-a/' + name));
  return { held, run, rows, without, envelope: { booking_documents: [bookingRow()], context: { leases: [{ prefix: 'bed/', held }] } },
    answer: (now: Array<{ label: string; build: string | null; base: null }> = rows, reason?: string, changed: boolean | null = null) => ({ schema: 'run-inputs@1', run: BOOKING, devices: { sealed: 'Fixture_Build_A', now, changed, ...(reason === undefined ? {} : { reason }) } }) };
})();
const NOT_REACHED = (name: string): string => `bed-a/${name} 这次没能连上设备（原因在管理员记录里），请找这套环境的主人 合成主人 维修`;

test('the current build of a typed booking is that of each device under test: what was not read of the others stops nothing and is told, and a device under test without a build is named', () => {
  const { run: booking, rows, without, envelope, answer, held } = WHOLE_BED;
  const read = (fresh: ReturnType<typeof answer>, of: Record<string, unknown> | null = booking) => currentTargetBuilds(BOOKING, envelope, fresh, of);
  const builds = ['dut0', 'dut1'].map((name) => ({ label: 'bed-a/' + name, build: 'Fixture_Build_A' })), off = NOT_REACHED('client0'), UNUSABLE = { builds: null, missing: [] };
  assert.deepEqual(read(answer()), { builds }, 'a test host names no build');
  assert.deepEqual(read(answer(without('client0'), off)), { builds, unread: off }, 'one test host is switched off');
  const uncovered = 'bed-a/client0、bed-a/router0、bed-a/server0 共 3 台不接收命令，未读取构建版本';
  assert.deepEqual(read(answer(without('client0', 'router0', 'server0'), uncovered)), { builds, unread: uncovered }, 'the registration that read the hosts was taken out after the booking');
  assert.deepEqual(read(answer(rows, off)), { builds, unread: off }, 'a reason beside a row for every device');
  assert.deepEqual(read(answer(without('client0', 'router0', 'server0'))), { builds }, 'no comparison and no reason');
  assert.deepEqual(read(answer(without('dut1'), NOT_REACHED('dut1'))), { builds: null, missing: ['bed-a/dut1'], unread: NOT_REACHED('dut1') });
  assert.deepEqual(read(answer([{ ...rows[0]!, build: null }, ...rows.slice(1)])), { builds: null, missing: ['bed-a/dut0'] }, 'a device under test that names no build');
  assert.deepEqual(read(answer([], '这次没能读到设备上的构建')), { builds: null, missing: ['bed-a/dut0', 'bed-a/dut1'], unread: '这次没能读到设备上的构建' });
  assert.deepEqual(read(answer([{ ...rows[0]!, build: 'Different_Build' }, ...rows.slice(1)])), { builds: [{ label: 'bed-a/dut0', build: 'Different_Build' }, builds[1]] }, 'a different target version reaches the build comparison');

  assert.deepEqual(read(answer([...rows, rows[0]!])), UNUSABLE, 'ambiguous target');
  assert.deepEqual(read(answer([{ ...rows[0]!, label: 'bed-b/dut0' }, ...rows.slice(1)])), UNUSABLE, 'another bed');
  assert.deepEqual(currentTargetBuilds(BOOKING, { ...envelope, context: { leases: [{ prefix: 'bed/', held: held.slice(1) }] } }, answer(without('dut0')), booking), UNUSABLE, 'lost target lease');
  assert.deepEqual(read(answer(), { ...booking, leases: [{ ...booking.leases[0]!, keys: held.slice(1).map(row => row.key) }] }), UNUSABLE, 'target absent from acquisition');
  const onlyOne = answer(rows.slice(0, 1), undefined, false);
  for (const conflict of [
    { ...booking, sources: [{ ...booking.sources[0]!, reference: 'src:' + 'a'.repeat(64) }] },
    { ...booking, groups: [{ ...booking.groups[0], action: 'facts' }] },
    { ...booking, groups: [{ ...booking.groups[0], manifest: { ...booking.groups[0]!.manifest, beds: [] } }] },
    { ...booking, groups: [...booking.groups, ...booking.groups] },
  ]) assert.deepEqual(read(onlyOne, conflict), UNUSABLE, 'a binding conflict cannot select legacy readings');
  // Which devices of an older booking are under test is not known: every one has to be read there.
  assert.deepEqual(read(answer(), null), UNUSABLE, 'unknown role');
  assert.deepEqual(read(answer(rows.slice(0, 2), undefined, false), null), { builds }, 'the legacy complete-reading path remains available');
  assert.deepEqual(read(answer(rows.slice(0, 2), off, false), null), { ...UNUSABLE, unread: off });
  assert.deepEqual(read(answer(rows.slice(0, 2), undefined, false), { ...booking, run: BOOKING_B }), UNUSABLE, 'another booking cannot qualify for the legacy path');
});

// Until 3.43.1 a reason in the answer stopped every opening, whichever device it spoke of: with one test host of a booking switched off no compile was opened, reworked or renewed on it (matrix row 584).
test('a compile is opened, and goes on under a renewal, where every device under test was read, and says which test hosts were not; without the build of a device under test nothing is opened, and it is named', async (t) => {
  const { root, at, read } = await setup(), { run: booking, rows, without, envelope, answer } = WHOLE_BED, off = NOT_REACHED('client0'), gone = NOT_REACHED('dut1');
  for (const [way, more] of [['launch', []], ['renewal', ['--booking-fallback', 'yes', '--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64)]]] as const) for (const [name, fresh, unread] of [
    ['all read', answer(), undefined], ['one host missing', answer(without('client0'), off), off], ['a reason and every device', answer(rows, off), off], ['one device under test missing', answer(without('dut1'), gone), null],
  ] as const) {
    const planned = { groups: [{ batches: [{ batch: 1, total: 1, count: 2, cases: SCOPED_REOPEN.scope.cases }] }] };
    const hub = await scriptedHub(t, (args) => ({ says: args.pack === 'recompose' ? RECOMPOSED.envelope! : args.pack === 'case-compile' ? PLANNED.envelope! : { ...packs().envelope!, ...envelope } }),
      { [`/run-export/${BOOKING}/inputs`]: fresh, [`/run-export/${BOOKING}/run`]: { run: booking }, [`/run-export/${BOOKING}/successors`]: { schema: 'run-successors@1', run: BOOKING, successors: [] }, [`/run-export/${PLAN}/run`]: { run: { run: PLAN, ...planned } } });
    const file = `${way} ${name}.json`, result = await run(argv(at(file), [...more]).map((word) => (word === 'http://127.0.0.1:9/mcp' ? hub.hub : word)), hubTools, root), started = hub.starts.filter((args) => args.pack !== undefined).length;
    if (unread === null) {
      assert.deepEqual([result.code, result.out.split('\n')[0], started, existsSync(at(file))], [69, `暂时不可用：没有读到被测设备 bed-a/dut1 的构建：${gone}。检查设备读取通道。`, 0, false], `${way}, ${name}`);
      continue;
    }
    assert.equal(result.code, 0, `${way}, ${name}: ${result.out}`);
    assert.deepEqual([started, (await read(file)).builds_unread, JSON.parse(result.out.trimEnd().split('\n').at(-1)!).notes], [way === 'launch' ? 2 : 1, unread, unread && [`测试主机没有都读到：${unread}`]], `${way}, ${name}`);
  }
});

// Matrix row 588: until 3.43.2 a round went on under the booking that it was opened with, whatever the next launch was given.
test('a round can go on under another booking where its own is over and the other holds the same devices with the same build; else the launch is told which devices, or which build, are not there', async () => {
  const { run: old, rows, envelope, held } = WHOLE_BED, open = { booking: BOOKING, build: 'Fixture_Build_A', ...BED_DOCS }, gone = said({ call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', path: '/booking/run', message: '合成：这次预订没有当前账户持有的有效租约' }] }, true);
  const mine = held.map((row) => ({ ...row, run: BOOKING_B })), other = { ...old, run: BOOKING_B, leases: [{ ...old.leases[0]!, keys: [...old.leases[0]!.keys, 'bed/bed-a/ip/192.0.2.66'] }] };
  const here = { ...packs().envelope!, ...envelope, context: { leases: [{ prefix: 'bed/', held: mine }] } };
  const asked: string[] = [];
  const ask = (more: { old?: ToolAnswer; now?: ToolAnswer; run?: Record<string, unknown>; builds?: typeof rows; open?: Record<string, unknown> } = {}) => roundBooking(async (name, args) => {
    const of = (args.booking as { run: string; workflow: string } | undefined);
    asked.push(name + ' ' + of?.run + ' ' + of?.workflow);
    return of?.run === BOOKING ? more.old ?? gone : more.now ?? said(here);
  }, { ...open, ...more.open }, BOOKING_B, async (run) => (run === BOOKING ? { ...old, leases: [{ ...old.leases[0]!, keys: [...old.leases[0]!.keys, 'bed/bed-a/ip/192.0.2.99'] }] } : more.run ?? other), async () => ({ schema: 'run-inputs@1', run: BOOKING_B, devices: { sealed: null, now: more.builds ?? rows, changed: null } }));

  assert.deepEqual(await ask(), { schema: 'round-booking@1', over: true }, 'the addresses that a booking took beside the devices are others each time');
  assert.deepEqual(asked, [BOOKING, BOOKING_B].map((run) => `list_task_packs ${run} case-compile`));
  // As long as the round's own booking holds, also one that the executor has left behind, nothing is asked about the other.
  asked.length = 0;
  const behind = { code: 'SOURCE_READ_FAILED', path: '/booking/run', message: '合成：这次预订用的是旧修订', fix: '合成：请重新预订' };
  assert.deepEqual(await ask({ old: said(here) }), { schema: 'round-booking@1', over: false });
  assert.deepEqual(await ask({ old: said({ call_result: 'error', errors: [behind] }, true) }), { schema: 'round-booking@1', over: false, refused: { fact: behind.message, next_action: behind.fix } }, 'why the Hub has no documents for it is said in its words');
  assert.equal(asked.length, 2);
  // The rules of the executor were registered anew since the round was opened, or both were.
  const contract = BED_DOCS.contract.replace(/[0-9a-f]{64}$/, '8'.repeat(64)), profile = BED_DOCS.profile.replace(/[0-9a-f]{64}$/, '9'.repeat(64)), anew = (inputs: object) => said({ ...here, booking_documents: [{ ...bookingRow(), inputs: { ...bookingRow().inputs, ...inputs } }] });
  assert.deepEqual(await ask({ old: anew({ contract }) }), { schema: 'round-booking@1', over: false, newer: [{ slot: 'contract', document: contract }] });
  assert.deepEqual((await ask({ old: anew({ contract, profile }) })).newer, [{ slot: 'contract', document: contract }, { slot: 'profile', document: profile }]);
  assert.deepEqual(await ask({ now: anew({ contract }) }), { schema: 'round-booking@1', over: true, newer: [{ slot: 'contract', document: contract }] }, 'those of the new booking are told where the round goes on under it as it is');
  // Other documents for these devices, by revision for the list of devices and by name for the two others, whose later revisions a compile does not take up.
  const documents = (manifest: string, contract = BED_DOCS.contract) => said({ ...here, booking_documents: [{ ...bookingRow(), manifest, inputs: { ...bookingRow().inputs, contract } }] });
  for (const [open, documentsOther] of [[{ inventory: BED_DOCS.inventory.replace(/3{64}$/, '4'.repeat(64)) }, true], [{ contract: 'doc:doc:other-contract@' + '2'.repeat(64) }, true], [{ profile: BED_DOCS.profile.replace(/[0-9a-f]{64}$/, '9'.repeat(64)) }, undefined]] as const) assert.equal((await ask({ open })).documents, documentsOther, JSON.stringify(open));
  assert.equal((await ask({ now: documents(BED_DOCS.inventory) })).documents, undefined);

  const failed = async (more: Parameters<typeof ask>[0]) => { const error = await ask(more).then(() => assert.fail('it can'), (cause: unknown) => cause); return failureOf(error); };
  assert.deepEqual(await failed({ now: gone }), { kind: 'booking_over' });
  const keys = old.leases[0]!.keys, onBed = (names: string[]) => ({ ...other, leases: [{ ...other.leases[0]!, keys: names }] });
  assert.deepEqual(await failed({ run: onBed(keys.filter((key) => key !== 'bed/bed-a/dut1')) }), { kind: 'booking_other', bed: 'bed-a', devices: ['bed-a/dut1'] });
  assert.deepEqual(await failed({ run: onBed(keys.map((key) => key.replace('bed-a', 'bed-b'))) }), { kind: 'booking_other', bed: 'bed-a' });
  assert.deepEqual(await failed({ old: said({ call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', path: '/booking/workflow', message: '合成：没有分配' }] }, true) }), { kind: 'booking_over' });
});

test('a rework plan run reuses the accepted recompose run, and scope/exclude/autoid persist faithfully', async () => {
  const { root, at, read } = await setup();
  const h = hub({ list_task_packs: packs(), 'start_run:case-compile': PLANNED }), result = await run(argv(at('r.json'), ['--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64)]), h.connect, root);
  assert.equal(result.code, 0, result.out); assert.deepEqual(h.calls.map((c) => c.name + ':' + String(c.args.pack ?? '')), ['list_task_packs:', 'start_run:case-compile']);
  const inputs = (h.calls[1]!.args as { inputs: Record<string, unknown> }).inputs;
  assert.deepEqual([inputs.recomposition_run, inputs.recomposition_result], [{ reference: 'rec:' + 'c'.repeat(64) }, { run: RECOMPOSE }]);
  assert.match((await run(argv(at('s.json'), ['--recompose-run', RECOMPOSE]), h.connect, root)).out, /^无法编译：--recompose-run 和 --recompose-record 要一起写/);

  const answers = { list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED };
  const scope = { words: '只编这两条：“改密码”和 "退出"，a\\b（第二行\n还有一行 ）', cases: ['990000000000000001', '990000000000000002', '990000000000000008', '990000000000000009'] };
  await writeFile(at('scope.json'), JSON.stringify({ ...scope, note: 'a field the tool does not read' }));
  const scopedHub = hub(answers, scope.cases), given = await run(argv(at('open-compile.json'), ['--scope', at('scope.json'), '--exclude', ' 990000000000000009 , 990000000000000008,']), scopedHub.connect, root);
  assert.equal(given.code, 0, given.out);
  const written = await read('open-compile.json');
  assert.deepEqual([written.scope, written.exclude], [scope, ['990000000000000009', '990000000000000008']]);
  assert.deepEqual(JSON.parse(given.out.trimEnd().split('\n')[1]!), written);
  assert.deepEqual(JSON.parse(given.out.trimEnd().split('\n').at(-1)!), { schema: 'open-compile-ready@1', recompose_run: RECOMPOSE, plan_run: PLAN, cases: 2, batches: 1 });
  assert.deepEqual(scopedHub.calls.filter((c) => c.name === 'start_run').map((c) => c.args.parameters), [{ scope }, { scope, exclude: ['990000000000000009', '990000000000000008'] }]);

  for (const [name, flags, count] of [['scope-only', ['--scope', at('scope.json')], 4], ['exclude-only', ['--exclude', scope.cases[0]!], 3]] as const) {
    const opened = await run(argv(at(name), [...flags]), hub(answers, scope.cases).connect, root);
    assert.equal(opened.code, 0, opened.out); assert.equal((await read(name)).items, count);
  }
  assert.equal((await run(argv(at('uploaded')).map((v) => (v === 'agile:mindmap:900001' ? `src:${compileMindmap(SCOPED_REOPEN.scope.cases).sha256}` : v)), hub(answers).connect, root)).code, 0);
  for (const [name, extra] of [['plain.json', []], ['blank.json', ['--exclude', ' , ']]] as const) {
    assert.equal((await run(argv(at(name), [...extra]), hub(answers).connect, root)).code, 0);
    const rec = await read(name); assert.deepEqual(['scope' in rec, 'exclude' in rec], [false, false], name);
  }
  const again = hub(answers); await writeFile(at('scope-again.json'), JSON.stringify(SCOPED_REOPEN.scope));
  const reopened = await run(argv(at('again.json'), ['--scope', at('scope-again.json'), '--exclude', SCOPED_REOPEN.exclude.join(','), '--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64)]), again.connect, root);
  assert.equal(reopened.code, 0, reopened.out); assert.deepEqual(again.calls[1]!.args.parameters, SCOPED_REOPEN);
  assert.match((await run(argv(at('bad.json'), ['--scope', at('missing.json')]), hub(answers).connect, root)).out, /^无法编译：--scope 文件 .*missing\.json 读不出 JSON/);
  // A launch gave the content where the path of a file belongs, and was told to write the content it had written.
  const content = await run(argv(at('bad.json'), ['--scope', JSON.stringify(scope)]), hub(answers).connect, root);
  assert.deepEqual([content.code, /文件的路径/.test(content.out), content.out.includes(scope.cases[0]!)], [64, true, false], content.out);
  assert.equal(existsSync(at('bad.json')), false);
});

test('the plan run is bound by their digests to the specifications of the recomposition run, of one that has just been opened and of one that is gone on with, and to none where that run has none or cannot be read', async () => {
  const { root, at } = await setup(), spec = { reference: 'src:' + '6'.repeat(64), artifact: '7'.repeat(64) }, sources = [{ slot: 'subject', reference: 'src:' + '5'.repeat(64), media_type: 'application/json' }, { ...spec, slot: 'evidence', role: 'expected', media_type: 'text/markdown; charset=utf-8', external: 'manual:file:spec.md' }];
  const evidence = async (name: string, flags: string[], opened: Record<string, unknown>, readRun?: ReadRun): Promise<unknown> => {
    const h = hub({ list_task_packs: packs(), 'start_run:recompose': said({ ...RECOMPOSED.envelope, run: { run: RECOMPOSE, ...opened } }), 'start_run:case-compile': PLANNED }), result = await run(argv(at(name), flags), h.connect, root, undefined, readRun);
    assert.equal(result.code, 0, result.out);
    return (h.calls.at(-1)!.args.inputs as Record<string, unknown>).evidence;
  };
  const goOn = ['--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64)], reads = (held: Record<string, unknown> | null): ReadRun => async (id) => (id === RECOMPOSE ? held : null);
  assert.deepEqual([await evidence('new.json', [], { sources }), await evidence('on.json', goOn, {}, reads({ run: RECOMPOSE, sources }))], [[spec], [spec]]);
  // The run of all cases has the plans of the run before it, which quote what that one was bound to. The file in the store was changed since, and the new recomposition run is bound to what it is now.
  const before = 'run_01' + 'b'.repeat(24), changed = [{ ...sources[1]!, reference: 'src:' + '9'.repeat(64) }];
  const whole = async (name: string, readRun: ReadRun, comes: { whole?: string; quoted?: string } = { whole: before }): Promise<unknown> => {
    const h = hub({ list_task_packs: packs(), 'start_run:case-compile': PLANNED });
    await openCompileToFile({ hub: 'http://127.0.0.1:9/mcp', bearer: 'synthetic-token-1234', subject: 'agile:mindmap:900001', product: 'widget', build: 'Fixture_Build_A', booking: BOOKING, out: at(name), reuse: { run: RECOMPOSE, record: 'rec:' + 'c'.repeat(64) }, ...comes }, h.connect, root, readRun);
    return (h.calls.at(-1)!.args.inputs as Record<string, unknown>).evidence;
  };
  const joint = { run: RECOMPOSE, sources: changed };
  assert.deepEqual([await whole('whole.json', async (id) => (id === before ? { run: before, sources } : id === RECOMPOSE ? joint : null)), await whole('whole-unread.json', async (id) => (id === RECOMPOSE ? joint : null))], [[spec], [{ ...spec, reference: 'src:' + '9'.repeat(64) }]]);
  // So has every run that goes on with plans after that one, also where the run of all cases was given up. One whose plan run had none is bound to those of its recomposition run.
  const goesOn = (id: string, held: Record<string, unknown>): ReadRun => async (asked) => (asked === id ? held : asked === RECOMPOSE ? joint : null);
  assert.deepEqual([await whole('later.json', goesOn(before, { run: before, sources }), { quoted: before }), await whole('later-bare.json', goesOn(before, { run: before, sources: sources.slice(0, 1) }), { quoted: before })], [[spec], [{ ...spec, reference: 'src:' + '9'.repeat(64) }]]);
  assert.deepEqual([await evidence('bare.json', [], { sources: sources.slice(0, 1) }), await evidence('on-bare.json', goOn, {}, reads({ run: RECOMPOSE, sources: sources.slice(0, 1) })), await evidence('unread.json', goOn, {}, reads(null))], [undefined, undefined, undefined]);
});

test('each booking supplies its own documents, and wrong documents, absent declarations or ambiguous rows stop', async () => {
  const { root, at, read } = await setup();
  for (const [i, docs] of [BED_DOCS, OTHER_BED_DOCS].entries()) {
    const booking = i ? BOOKING_B : BOOKING, h = hub({ list_task_packs: packs(undefined, undefined, [bookingRow(docs)]), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED });
    const flags = i ? ['--contract', docs.contract.split('@')[0]!, '--profile', docs.profile, '--version', '3.2'] : [];
    const result = await run(argv(at(String(i)), flags).map((v) => (v === BOOKING ? booking : v)), h.connect, root);
    assert.equal(result.code, 0, result.out); assert.deepEqual(h.calls[0]!.args, { booking: { run: booking, workflow: 'case-compile' } });
    const plan = h.calls.at(-1)!.args, rec = await read(String(i));
    for (const slot of ['contract', 'inventory', 'profile'] as const) { assert.deepEqual((plan.inputs as Record<string, unknown>)[slot], { external: docs[slot] }); assert.equal(rec[slot], docs[slot]); }
    if (i) assert.equal(plan.version, '3.2');
  }
  for (const slot of ['contract', 'inventory', 'profile'] as const) {
    const h = hub({ list_task_packs: packs() }), result = await run(argv(at('bad'), ['--' + slot, OTHER_BED_DOCS[slot]]), h.connect, root);
    assert.equal(result.code, 65); assert.match(result.out, /^参数无效：/); assert.ok(result.out.includes(BED_DOCS[slot]));
    assert.deepEqual(h.calls.map((c) => c.name), ['list_task_packs'], 'a named document that is not the booked one is refused before either start');
  }
  for (const [slot, value] of [['contract', OTHER_BED_DOCS.contract], ['profile', 'doc:doc:runtime-profile@short'], ['inventory', 'doc:doc:bed-topology@' + '9'.repeat(64)]] as const) {
    const h = hub({ list_task_packs: packs() }), result = await run(argv(at('bad2'), ['--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64), '--' + slot, value]), h.connect, root);
    assert.equal(result.code, 65); assert.match(result.out, /^参数无效：/); assert.ok(result.out.includes(BED_DOCS[slot]));
    assert.deepEqual(h.calls.map((c) => c.name), ['list_task_packs'], 'a reuse of the recomposition does not make a different document acceptable');
  }
  for (const rows of [[], [{ inputs: {}, manifest: BED_DOCS.inventory }], [bookingRow(), bookingRow(OTHER_BED_DOCS)]]) {
    const h = hub({ list_task_packs: packs(undefined, undefined, rows) }), result = await run(argv(at('bad3')), h.connect, root);
    assert.equal(result.code, 69); assert.match(result.out, /^暂时不可用：/); assert.deepEqual(h.calls.map((c) => c.name), ['list_task_packs']);
  }
});

test('a booking whose executor registers no rule or configuration document is refused with the environment named and the administrator\'s command written out, without the name of a slot beyond the command', async () => {
  const { root, at } = await setup();
  const held = { leases: [{ prefix: 'bed/', packs: ['test-bed@1.0.0'], registrations: [], held: [{ key: 'bed/bed-a/dut0', since: '2026-11-26T00:00:00.000Z', until: null, run: BOOKING, jobs: [], mine: true }] }], observations: [] };
  const COMMAND = '请管理员在 Hub 所在的机器上运行 circle-hub executor documents <执行器> contract=<文档名> profile=<文档名>（<执行器> 写覆盖这套测试环境的执行器的名字），或在控制台的“连接”页填写，再开编译。';
  for (const [name, row, missing, extra] of [
    ['both', { inputs: {}, manifest: BED_DOCS.inventory }, '执行器规则和测试环境配置', { context: held }],
    ['the rule', { inputs: { profile: BED_DOCS.profile }, manifest: BED_DOCS.inventory }, '执行器规则', { context: held }],
    ['the configuration', { inputs: { contract: BED_DOCS.contract }, manifest: BED_DOCS.inventory }, '测试环境配置', { context: held }],
    ['no lease to name the environment by', { inputs: {}, manifest: BED_DOCS.inventory }, '执行器规则和测试环境配置', {}],
  ] as const) {
    const h = hub({ list_task_packs: packs(undefined, undefined, [row], extra) }), result = await run(argv(at(name)), h.connect, root);
    assert.equal(result.code, 69, name);
    assert.equal(result.out, `暂时不可用：${name.startsWith('no lease') ? '这次预订的测试环境' : '测试环境 bed-a'}的执行器没有登记${missing}的文档。${COMMAND}\n` + kindLine({ kind: 'executor_unset', ...(name.startsWith('no lease') ? {} : { bed: 'bed-a' }) }), name);
    assert.ok(!/槽位|slot|inputs/.test(result.out), `${name}: no internal name in the sentence`);
    assert.deepEqual(h.calls.map((c) => c.name), ['list_task_packs'], `${name}: nothing was opened`);
  }
});

// The owner, 2026-12-25: neither Plumb nor Jev judges a plan any more.
test('the model is the one judge: a compile is opened for it with the Hub token alone, and another judge is refused before the Hub is asked', async () => {
  const { root, at, read } = await setup();
  const answers = { list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED };
  for (const [name, words] of [['m.json', ['--judge', 'model']], ['p.json', []]] as const) {
    const opened = await run(argv(at(name), [...words]), hub(answers).connect, root);
    assert.equal(opened.code, 0, opened.out); assert.equal((await read(name)).judge, 'model', name);
  }
  for (const judge of ['plumb', 'jev', 'gpt']) {
    const asked = hub(answers), refused = await run(argv(at('a.json'), ['--judge', judge]), asked.connect, root);
    assert.deepEqual([refused.code, refused.out, asked.calls.length], [64, `无法编译：--judge 收到 ${judge}，只能写 model，不写也是 model：编译不再使用 Plumb 和 Jev，自动化用例都由通用大模型审核\n` + kindLine({ kind: 'arguments' }), 0]);
  }

  const events: string[] = [], ho = hub(answers);
  const ordered = await run(argv(at('ord.json')), () => async (name, args) => { events.push(`hub ${name}${name === 'start_run' ? ` ${String(args.pack)}` : ''}`); return ho.connect()(name, args); }, root);
  assert.equal(ordered.code, 0); assert.deepEqual(events, ['hub list_task_packs', 'hub start_run recompose', 'hub start_run case-compile']);

  const mod = new URL('./open-compile.ts', import.meta.url).href;
  const readPos = (input: string) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', `import { readStdinByPosition } from ${JSON.stringify(mod)}; console.log(JSON.stringify(await readStdinByPosition()));`], { input, encoding: 'utf8' }).stdout) as string[];
  assert.deepEqual([readPos('tok\none\ntwo\n'), readPos('tok\n\ntwo\n'), readPos('tok\n  one \r\n\r\n'), readPos('')], [['tok', 'one', 'two'], ['tok', '', 'two'], ['tok', 'one', ''], []]);
});

test('not ready preconditions report in deterministic order without running anything', async () => {
  const s1 = await setup({ 'case-compile': '3.21.7' });
  const h1 = hub({ list_task_packs: said({ call_result: 'ok', packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0' }] }) });
  const r1 = await run(argv(s1.at('o.json')), h1.connect, s1.root, ['synthetic-token-1234']);
  assert.equal(r1.code, 69);
  assert.equal(r1.out.split('\n')[0], ['无法编译：当前账户没有分配 recompose 工作流；下一步：请管理员为该账户或所在团队分配 recompose（Hub 上还没有发布时先发布）', '本机 case-compile skill 是 3.21.7，Hub 发布的是 3.22.0；下一步：重装 3.22.0 再开编译'].join('；另：'));
  assert.equal(JSON.parse(r1.out.trimEnd().split('\n').at(-1)!).code, 'not_ready');
  assert.equal(existsSync(s1.at('o.json')), false);

  const s2 = await setup({ recompose: '1.2.0' });
  const r2 = await run(argv(s2.at('p.json')), hub({ list_task_packs: packs() }).connect, s2.root);
  assert.equal(r2.out.split('\n')[0], ['无法编译：本机 recompose skill 是 1.2.0，Hub 发布的是 1.3.0；下一步：重装 1.3.0 再开编译', `本机没有装 case-compile skill（${join(s2.root, 'case-compile')}）；下一步：用户用客户端的 skill 安装从 Hub 装上 case-compile skill 3.22.0（Hub 发布的版本），再开编译`].join('；另：'));
  assert.equal(JSON.parse(r2.out.trimEnd().split('\n').at(-1)!).code, 'not_ready');

  const s3 = await setup({ 'case-compile': '3.22.0' });
  const r3 = await run(argv(s3.at('c.json')), hub({ list_task_packs: packs() }).connect, s3.root);
  assert.equal(r3.out.split('\n')[0], `无法编译：本机没有装 recompose skill（${join(s3.root, 'recompose')}）；下一步：用户用客户端的 skill 安装从 Hub 装上 recompose skill 1.3.0（Hub 发布的版本），再开编译`);
  assert.equal(JSON.parse(r3.out.trimEnd().split('\n').at(-1)!).code, 'not_ready');
  assert.equal((await run(modelArgv(s1.at('m.json')), hub({ list_task_packs: packs() }).connect, s1.root, ['synthetic-token-1234'])).code, 69);
  assert.equal((await run(argv(s3.at('none.json')), hub({ list_task_packs: said({ call_result: 'ok', packs: [] }) }).connect, (await setup({})).root)).out.includes('当前账户没有分配 case-compile 工作流'), true);
});

test('a recompose pack older than the one that case-compile needs stops the compile with both versions, before a run is opened', async () => {
  const s = await setup({ 'case-compile': '3.22.0', recompose: '1.5.8' }), needs = async (version: string) => { await mkdir(join(s.root, 'case-compile', 'tables'), { recursive: true }); await writeFile(join(s.root, 'case-compile', 'tables', 'needed-packs.json'), JSON.stringify({ recompose: version })); };
  await needs('1.5.12');
  const stopped = hub({ list_task_packs: packs('3.22.0', '1.5.8') }), refused = await run(argv(s.at('old.json')), stopped.connect, s.root);
  assert.equal(refused.out.split('\n')[0], '无法编译：Hub 发布的 recompose 是 1.5.8，本机 case-compile 3.22.0 至少需要 recompose 1.5.12；下一步：请管理员在 Hub 上发布 recompose 1.5.12 或更新的版本，重装 recompose skill 后再开编译');
  assert.deepEqual([refused.code, JSON.parse(refused.out.trimEnd().split('\n').at(-1)!).code, stopped.calls.map((c) => c.name), existsSync(s.at('old.json'))], [69, 'not_ready', ['list_task_packs'], false]);
  // The published version decides, compared by its numbers; a newer one is as good as the one named.
  for (const enough of ['1.5.8', '1.5.7', '1.4.10']) {
    await needs(enough);
    assert.equal((await run(argv(s.at(enough + '.json')), hub({ list_task_packs: packs('3.22.0', '1.5.8'), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED }).connect, s.root)).code, 0, enough);
  }
  // The pack itself carries the table among its published files. What it needs is raised by hand: a recompose pack that is raised beside it and not published yet stops no launch, and one that does not exist cannot be asked for.
  const own = JSON.parse(await readFile(new URL('../tables/needed-packs.json', import.meta.url), 'utf8')), manifest = JSON.parse(await readFile(new URL('../pack.json', import.meta.url), 'utf8'));
  assert.match(own.recompose, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.files.some((file: { path: string }) => file.path === 'tables/needed-packs.json'));
  const beside = async (needed: string, version: string): Promise<string[]> => {
    for (const [path, value] of [['tables/needed-packs.json', { recompose: needed }], ['recompose/pack.json', { version }]] as const) { await mkdir(dirname(s.at(path)), { recursive: true }); await writeFile(s.at(path), JSON.stringify(value)); }
    return await neededProblems(s.dir);
  };
  assert.deepEqual([await beside('1.5.12', '1.5.12'), await beside('1.5.9', '1.5.12'), await beside('1.5.13', '1.5.12')], [[], [], ['tables/needed-packs.json asks for recompose 1.5.13, and the one beside this pack is 1.5.12']]);
});

test('booking_acquired and --autoid persist as declared', async () => {
  const { root, at, read } = await setup(), answers = { list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED };
  const taken = await run(argv(at('taken.json'), ['--booking-acquired', 'yes']), hub(answers).connect, root);
  assert.equal(taken.code, 0); assert.equal((await run(argv(at('reused.json')), hub(answers).connect, root)).code, 0);
  const [withFlag, withoutFlag] = [await read('taken.json'), await read('reused.json')];
  assert.deepEqual([withFlag.booking, withFlag.booking_acquired, withFlag.schema, Object.hasOwn(withoutFlag, 'booking_acquired'), (JSON.parse(taken.out.split('\n')[1]!) as Record<string, unknown>).booking_acquired], [BOOKING, true, 'open-compile@1', false, true]);
  assert.deepEqual(Object.keys(withFlag).filter((k) => k !== 'booking_acquired'), Object.keys(withoutFlag));
  for (const value of ['true', 'no', 'YES']) assert.equal((await run(argv(at(`${value}.json`), ['--booking-acquired', value]), hub({}).connect, root)).code, 64);
  assert.match((await run(argv(at('twice.json'), ['--booking-acquired', 'yes', '--booking-acquired', 'yes']), hub({}).connect, root)).out, /^无法编译：创建运行工具的参数不对（选项 --booking-acquired 必须只写一次且紧跟一个值）/);

  const single = SCOPED_REOPEN.scope.cases[0]!, ha = hub(answers);
  assert.equal((await run(argv(at('single.json'), ['--autoid', single]), ha.connect, root)).code, 0);
  assert.deepEqual([ha.calls[1]!.args.parameters, ha.calls[2]!.args.parameters, (await read('single.json')).autoid], [{ scope: { words: `单条测试用例 ${single}`, cases: [single] } }, { autoid: single }, single]);
  await writeFile(at('scope.json'), JSON.stringify(SCOPED_REOPEN.scope));
  assert.equal((await run(argv(at('bad1.json'), ['--autoid', single, '--scope', at('scope.json')]), hub({ list_task_packs: packs() }).connect, root)).code, 64);
  assert.equal((await run(argv(at('bad2.json'), ['--autoid', single, '--exclude', SCOPED_REOPEN.exclude.join(',')]), hub({ list_task_packs: packs() }).connect, root)).code, 64);
});

test('zero-manual-arg resolution derives booking, build, product and documents deterministically and rejects/decides ambiguity safely', async () => {
  const { root, at, read } = await setup();
  const leaseCtx = (held: unknown[], obs: unknown[] = []) => ({ leases: [{ prefix: 'bed/', packs: ['test-bed@1.0.0'], registrations: [], held }], observations: obs });
  const heldRow = (runId: string, key: string, mine = true, until: string | null = '2099-01-01T00:00:00.000Z') => ({ key, since: '2026-11-26T00:00:00.000Z', until, run: runId, jobs: [], mine });
  const runBody: Record<string, unknown> = {
    run: BOOKING, leases: [{ keys: ['bed/bed-a/dut0', 'bed/bed-a/ip/192.0.2.10'], lease: 'lease_01', until: null }],
    groups: [{ inventory: 'inv_hash', manifest: { beds: [{ name: 'bed-a', devices: [{ name: 'dut0' }] }] } }],
    device_observations: [{ qualifier: { provenance: 'observed', collected_at: '2026-11-26T08:00:00Z' }, statement: { data: { inventory: 'inv_hash', device: '/beds/0/devices/0', build: 'Build_From_Booking' } } }],
  };
  const hAuto = hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0'), heldRow(BOOKING, 'bed/bed-a/ip/192.0.2.10'), heldRow(BOOKING_B, 'bed/bed-b/dut9', false), heldRow('run_01expiredexpired000', 'bed/bed-c/dut8', true, '2020-01-01T00:00:00Z')]) }), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED });
  const ok = await run(autoArgv(at('auto.json')), hAuto.connect, root, ['synthetic-token-1234'], async (r) => (r === BOOKING ? runBody : null));
  assert.equal(ok.code, 0, ok.out);
  assert.deepEqual(hAuto.calls.map((c) => c.name), ['list_task_packs', 'list_task_packs', 'start_run', 'start_run']);
  assert.deepEqual([hAuto.calls[2]!.args.product, hAuto.calls[2]!.args.build, 'version' in hAuto.calls[2]!.args, hAuto.calls[3]!.args.predecessor], ['widget', 'Build_From_Booking', false, BOOKING]);
  const rec = await read('auto.json');
  assert.deepEqual([rec.booking, rec.product, rec.build, rec.contract, rec.inventory, rec.profile, 'version' in rec], [BOOKING, 'widget', 'Build_From_Booking', BED_DOCS.contract, BED_DOCS.inventory, BED_DOCS.profile, false]);

  // Fallback to context.observations when readRun returns null, and reuse run supplies product + version cleanly.
  const hObs = hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0')], [{ label: 'bed-a/dut0', build: 'Build_From_Obs', base: null, observed_at: '2026-11-26T09:00:00Z', packs: [] }]) }), 'start_run:case-compile': PLANNED });
  const rReuse = await run(autoArgv(at('reuse.json'), ['--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64)]), hObs.connect, root, ['synthetic-token-1234'], async (r) => (r === RECOMPOSE ? { product: 'reused-prod', version: 'v4' } : null));
  assert.equal(rReuse.code, 0, rReuse.out);
  assert.deepEqual([hObs.calls[2]!.args.product, hObs.calls[2]!.args.version, hObs.calls[2]!.args.build], ['reused-prod', 'v4', 'Build_From_Obs']);

  // 0 active bookings -> not_found refusal; >=2 active bookings -> structured decision without picking silently.
  const none = await run(autoArgv(at('none.json')), hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0', false)]) }) }).connect, root);
  assert.equal(none.code, 65); assert.match(none.out, /^不存在：当前账户名下没有生效的测试环境预订/);
  const multiBook = await run(autoArgv(at('mb.json')), hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0'), heldRow(BOOKING_B, 'bed/bed-b/dut1')], [{ label: 'bed-a/dut0', build: 'B1', base: null, observed_at: 't1', packs: [] }]) }) }).connect, root);
  assert.equal(multiBook.code, 65);
  const mbDec = JSON.parse(multiBook.out.trimEnd().split('\n').at(-1)!);
  assert.deepEqual([mbDec.schema, mbDec.decision, mbDec.options], ['open-compile-decision@1', 'booking', [{ booking: BOOKING, beds: ['bed-a'], devices: ['dut0'], builds: ['B1'] }, { booking: BOOKING_B, beds: ['bed-b'], devices: ['dut1'], builds: [] }]]);
  assertEnglish(multiBook.out);

  // 0 builds -> unavailable; inconsistent device builds -> invalid_parameters naming devices & builds; 0 / >=2 products -> refused / decision.
  const noBuild = await run(autoArgv(at('nb.json')), hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0')]) }) }).connect, root);
  assert.equal(noBuild.code, 69); assert.match(noBuild.out, /^暂时不可用：当前预订下的设备还没有上报在装构建版本/);
  const splitBuild = await run(autoArgv(at('sb.json')), hub({ list_task_packs: packs(undefined, undefined, [bookingRow()], { context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0'), heldRow(BOOKING, 'bed/bed-a/dut1')], [{ label: 'bed-a/dut0', build: 'B1', base: null, observed_at: '2026-11-26T08:00Z', packs: [] }, { label: 'bed-a/dut1', build: 'B2', base: null, observed_at: '2026-11-26T08:01Z', packs: [] }]) }) }).connect, root);
  assert.equal(splitBuild.code, 65); assert.match(splitBuild.out, /^参数无效：.*bed-a\/dut0=B1.*bed-a\/dut1=B2/);

  const twoProds = said({ call_result: 'ok', booking_documents: [bookingRow()], context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0')], [{ label: 'bed-a/dut0', build: 'B1', base: null, observed_at: 't', packs: [] }]), packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0', products: ['alpha', 'beta'] }, { pack: 'recompose@1.3.0', id: 'recompose', version: '1.3.0', products: ['alpha', 'beta'] }] });
  // Two names and nothing in the source to choose by: the Hub is asked first, with the build and without a product. When it answers
  // that the line is not settled, the user chooses, and nothing else has been opened.
  const UNSETTLED = said({ call_result: 'error', errors: [{ code: 'REFERENCE_UNRESOLVED', path: '/product', message: '有 2 条产品线都能用，请用 product 参数指定一条', options: ['alpha', 'beta'], fix: '用 product 参数写明产品名称' }] }, true);
  const hAsk = hub({ list_task_packs: twoProds, 'start_run:recompose': UNSETTLED });
  const mp = await run(autoArgv(at('mp.json')), hAsk.connect, root);
  assert.equal(mp.code, 65);
  const mpDec = JSON.parse(mp.out.trimEnd().split('\n').at(-1)!);
  assert.deepEqual([mpDec.decision, mpDec.options.map((o: any) => o.product)], ['product', ['alpha', 'beta']]);
  assert.match(mpDec.pass_back, /product/); assertEnglish(mp.out);
  const asked = hAsk.calls.filter((c) => c.name === 'start_run');
  assert.deepEqual(asked.map((c) => [c.args.pack, 'product' in c.args, c.args.build]), [['recompose', false, 'B1']], 'one question to the Hub, with the build and no product');
  // The Hub settles the line (one line stands behind the names, or only one of the lines has this build): the run it opens names
  // the line, the second run and the record use it, and the user is not asked.
  const hSettled = hub({ list_task_packs: twoProds, 'start_run:recompose': said({ call_result: 'ok', record: 'rec:' + 'a'.repeat(64), run: { run: RECOMPOSE, product: 'alpha-line' } }), 'start_run:case-compile': PLANNED });
  const settled = await run(autoArgv(at('settled.json')), hSettled.connect, root);
  assert.equal(settled.code, 0, settled.out);
  assert.deepEqual(hSettled.calls.filter((c) => c.name === 'start_run').map((c) => [c.args.pack, c.args.product, c.args.build]), [['recompose', undefined, 'B1'], ['case-compile', 'alpha-line', 'B1']]);
  assert.equal((await read('settled.json')).product, 'alpha-line');
  // Any other refusal of that first run is not a question about the line: it is said as it is.
  const hRefused = hub({ list_task_packs: twoProds, 'start_run:recompose': said({ call_result: 'error', errors: [{ code: 'REFERENCE_UNRESOLVED', path: '/build', message: '产品线 alpha-line 里没有名字或别名是“B1”的构建' }] }, true) });
  const refused = await run(autoArgv(at('refused.json')), hRefused.connect, root);
  assert.equal(refused.code, 65, refused.out);
  assert.match(refused.out, /用例重组运行开不起来/);
  assert.doesNotMatch(refused.out, /open-compile-decision@1/);
  const noProd = said({ call_result: 'ok', booking_documents: [bookingRow()], context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0')], [{ label: 'bed-a/dut0', build: 'B1', base: null, observed_at: 't', packs: [] }]), packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0', products: [] }, { pack: 'recompose@1.3.0', id: 'recompose', version: '1.3.0', products: [] }] });
  const np = await run(autoArgv(at('np.json')), hub({ list_task_packs: noProd }).connect, root);
  assert.equal(np.code, 77); assert.match(np.out, /^无权限：当前账户名下没有绑定可用产品线/);

  const srcSub = 'src:' + compileMindmap(SCOPED_REOPEN.scope.cases).sha256;
  const subArgv = (sub: string, outPath: string) => ['--hub', 'http://127.0.0.1:9/mcp', '--subject', sub, '--out', outPath];
  const twoPacks = (rows: unknown[] = [{ ...bookingRow(), workflow: 'case-compile', run: BOOKING }]) => packs('3.22.0', '1.3.0', rows, {
    context: leaseCtx([heldRow(BOOKING, 'bed/bed-a/dut0')], [{ label: 'bed-a/dut0', build: 'Build_Obs', base: null, observed_at: '2026-11-26T09:00:00Z', packs: [] }]),
    packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0', products: ['alpha', 'widget'] }, { pack: 'recompose@1.3.0', id: 'recompose', version: '1.3.0', products: ['alpha', 'widget'] }, { pack: 'source-read@1.0.0', id: 'source-read', version: '1.0.0' }],
  });
  const hSrc = hub({
    list_task_packs: twoPacks(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED,
    get_nodes: said({ reference: srcSub, content: { reference: srcSub, readable: true, structure: { product: 'widget', version: '10.6', meta: { root: { title: 'Widget' } } } } }),
  });
  const srcOk = await run(subArgv(srcSub, at('src-ok.json')), hSrc.connect, root);
  assert.equal(srcOk.code, 0, srcOk.out);
  const srcPlan = hSrc.calls.find((c) => c.name === 'start_run' && c.args.pack === 'case-compile')!.args;
  assert.equal(srcPlan.product, 'widget');
  assert.equal(srcPlan.version, '10.6');
  assert.equal((await read('src-ok.json')).ready, true);

  // An uploaded mind map file has members of its own in its JSON (the top-level `version` is the version of the file format). They
  // say nothing of the product line or the version line of the compile: only what the Hub says of the source does.
  const hFile = hub({
    list_task_packs: twoPacks(), 'start_run:recompose': said({ call_result: 'ok', record: 'rec:' + 'a'.repeat(64), run: { run: RECOMPOSE, product: 'widget-line' } }), 'start_run:case-compile': PLANNED,
    get_nodes: said({ reference: srcSub, content: { reference: srcSub, readable: true, text: JSON.stringify({ root: { data: { text: '合成脑图', product: 'alpha' }, children: [] }, template: 'default', theme: 'fresh-blue', version: '1.4.43', product: 'alpha' }) } }),
  });
  const fileOk = await run(subArgv(srcSub, at('file-ok.json')), hFile.connect, root);
  assert.equal(fileOk.code, 0, fileOk.out);
  assert.deepEqual(hFile.calls.filter((c) => c.name === 'start_run').map((c) => [c.args.pack, 'version' in c.args, c.args.product]), [['recompose', false, undefined], ['case-compile', false, 'widget-line']], 'neither the version of the file format nor a member named product is taken from the document');
  assert.equal('version' in (await read('file-ok.json')), false);

  const srcDeny = await run(subArgv(srcSub, at('src-deny.json')), hub({
    list_task_packs: twoPacks(),
    get_nodes: said({ reference: srcSub, content: { reference: srcSub, readable: true, product: 'gamma' } }),
  }).connect, root);
  assert.equal(srcDeny.code, 77); assert.match(srcDeny.out, /gamma/);

  const hAg = hub({
    list_task_packs: twoPacks(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED,
    'start_run:source-read': said({ call_result: 'ok', run: { run: 'sr_1', sources: [{ slot: 'mindmap', reference: srcSub, label: 'widget' }] }, sources: [{ slot: 'mindmap', reference: srcSub, label: 'widget' }] }),
    get_nodes: said({ reference: srcSub, content: { reference: srcSub, readable: true, structure: { meta: { root: { title: 'widget' } } } } }),
  });
  const agOk = await run(subArgv('agile:mindmap:900001', at('agile-ok.json')), hAg.connect, root);
  assert.equal(agOk.code, 0, agOk.out);
  assert.equal(hAg.calls.some((c) => c.name === 'start_run' && c.args.pack === 'source-read'), true);
  assert.equal(hAg.calls.find((c) => c.name === 'start_run' && c.args.pack === 'case-compile')!.args.product, 'widget');

  const srcFallbackRun = {
    ...runBody,
    groups: [{ inventory: BED_DOCS.inventory, manifest: { beds: [{ name: 'bed-a', devices: [{ name: 'dut0' }] }] } }],
    device_observations: [{ qualifier: { provenance: 'observed', collected_at: '2026-11-26T08:00:00Z' }, statement: { data: { inventory: BED_DOCS.inventory, device: '/beds/0/devices/0', build: 'Build_From_Booking' } } }],
    sources: [{ slot: 'inventory', external: BED_DOCS.inventory }],
  };
  const hFb = hub({
    list_task_packs: twoPacks([{ workflow: 'case-compile', run: BOOKING, inputs: { contract: BED_DOCS.contract, profile: BED_DOCS.profile } }]),
    'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED,
    get_nodes: said({ reference: srcSub, content: { reference: srcSub, readable: true, product: 'widget' } }),
  });
  const fbOk = await run(subArgv(srcSub, at('fb-ok.json')), hFb.connect, root, undefined, async () => srcFallbackRun as never);
  assert.equal(fbOk.code, 0, fbOk.out);
  const fbPlan = hFb.calls.find((c) => c.name === 'start_run' && c.args.pack === 'case-compile')!.args as { build: string; inputs: { inventory: { external: string } } };
  assert.equal(fbPlan.inputs.inventory.external, BED_DOCS.inventory);
  assert.equal(fbPlan.build, 'Build_From_Booking');

  const srv = createServer((req, res) => {
    if (req.url === `/run-export/${BOOKING}/run`) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ schema: 'run-export@1', run: runBody })); }
    else { res.writeHead(404); res.end('not found'); }
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const reader = hubRunReader(`http://127.0.0.1:${(srv.address() as { port: number }).port}`, 'synthetic-token-1234');
    assert.equal((await reader(BOOKING))?.run, BOOKING);
    assert.equal(await reader(BOOKING_B), null);
  } finally { srv.close(); }
});

test('preflightAutomationEnvironment: enforces 09-1 guidance, 09-2 auto-selection & non-queued occupancy, 09-4 capability gaps, 11-3 precheck & T13 rules_identity', async () => {
  const { preflightAutomationEnvironment } = await import('./open-compile.ts');
  const none = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 0, beds: [], capability_gaps: [] }) });
  assert.equal(none.ready, false); assert.equal(none.reason, 'no_authorized_environments'); assert.match(none.message, /按搭建指南新建测试环境/); assert.doesNotMatch(none.message, /09-1|11-1|env-build-guide\.md/);
  const gap = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 0, beds: [{ bed_id: 'bed-1', ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: [], eligible: false, occupancy: null }], capability_gaps: [{ bed_id: 'bed-1', missing_devices: ['load-balancer（需要 2 台，现有 1 台）'], missing_licenses: ['LIC_WAF'], blocked_autoids: ['TC-2'] }] }) });
  assert.equal(gap.ready, false); assert.equal(gap.reason, 'capability_gap'); assert.match(gap.message, /LIC_WAF.*TC-2/);
  const occupied = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 0, beds: [{ bed_id: 'bed-1', ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: ['LIC_HTTP2'], eligible: true, occupancy: { holder: '成员甲', since: '2026-11-27T08:00:00Z', duration_seconds: 120 } }], capability_gaps: [] }) });
  assert.equal(occupied.ready, false); assert.equal(occupied.reason, 'all_occupied'); assert.match(occupied.message, /成员甲.*120 秒/);
  const idMismatch = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 1, beds: [{ bed_id: 'bed-free', ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: ['LIC_HTTP2'], eligible: true, occupancy: null }], capability_gaps: [] }), recheck: async (bedId) => ({ bed_id: bedId, rules_changed: false, rules_identity_sha256: 'b'.repeat(64), diffs: [] }) }, { expectedRulesIdentitySha256: 'a'.repeat(64) });
  assert.equal(idMismatch.ready, false); assert.equal(idMismatch.reason, 'rules_identity_mismatch');
  const precheckFail = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 1, beds: [{ bed_id: 'bed-free', ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: ['LIC_HTTP2'], eligible: true, occupancy: null }], capability_gaps: [] }), recheck: async (bedId) => ({ bed_id: bedId, rules_changed: false, rules_identity_sha256: 'a'.repeat(64), diffs: [] }), precheck: async (bedId, layer) => ({ schema: 'env-precheck-contract@1', bed_id: bedId, layer, ready: false, findings: [{ key: 'result_channel', title_zh: '上机结果回读通道', severity: '严重问题', evidence: '双通道不可达', next_action: '恢复通道后重试' }] }) });
  assert.equal(precheckFail.ready, false); assert.equal(precheckFail.reason, 'precheck_failed'); assert.match(precheckFail.message, /上机结果回读通道/); assert.equal(precheckFail.message.includes('result_channel'), false);
  const ready = await preflightAutomationEnvironment({ match: async () => ({ schema: 'automation-bed-match-output@1', available_count: 1, beds: [{ bed_id: 'bed-free', ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: ['LIC_HTTP2'], eligible: true, occupancy: null }], capability_gaps: [] }), recheck: async (bedId) => ({ bed_id: bedId, rules_changed: false, rules_identity_sha256: 'a'.repeat(64), diffs: [] }), precheck: async (bedId, layer) => ({ schema: 'env-precheck-contract@1', bed_id: bedId, layer, ready: true, findings: [] }) }, { expectedRulesIdentitySha256: 'a'.repeat(64) });
  assert.equal(ready.ready, true); assert.equal(ready.selected_bed_id, 'bed-free'); assert.equal(ready.selection_mode, 'model_auto_select');
});

// What the component answers for a member who already holds an environment (bed/match: his booking in own_bookings and in the occupancy of the
// environment), as the compile's preflight reads it. The member's own booking is not somebody else's: it is the environment to use.
const BED = (bed: string, eligible: boolean, occupancy: { holder: string; since: string; duration_seconds: number; held_by_caller?: boolean; booking_id?: string } | null) => ({ bed_id: bed, ips: ['192.0.2.20'], installed_builds: ['b1'], licenses: ['LIC_HTTP2'], eligible, occupancy });
const SINCE = '2026-11-29T08:00:00.000Z';
const HELD_BY_ME = (booking: string) => ({ holder: '成员甲', since: SINCE, duration_seconds: 7200, held_by_caller: true, booking_id: booking });
const HELD_BY_OTHER = { holder: '成员乙', since: SINCE, duration_seconds: 3600 };
const OWN = (bed: string, booking: string, eligible: boolean) => ({ bed_id: bed, booking_id: booking, since: SINCE, eligible });
const MATCH = (beds: ReturnType<typeof BED>[], own?: ReturnType<typeof OWN>[]) => ({ schema: 'automation-bed-match-output@1' as const, available_count: beds.filter((bed) => bed.eligible && bed.occupancy === null).length, beds, ...(own === undefined ? {} : { own_bookings: own }), capability_gaps: [] });
const FORCING = /强放|强制释放|force_release/;

test('preflightAutomationEnvironment: exactly one fitting environment is already booked by the member: his booking is used, nothing is asked, nothing else is taken and no forced release is suggested', async () => {
  const { preflightAutomationEnvironment } = await import('./open-compile.ts');
  const asked: string[] = [];
  const rechecked = async (bedId: string) => { asked.push('recheck ' + bedId); return { bed_id: bedId, rules_changed: false, rules_identity_sha256: null, diffs: [] }; };
  const prechecked = async (bedId: string, layer: 'pre_compile_19' | 'pre_dispatch_bed_6') => { asked.push('precheck ' + bedId); return { schema: 'env-precheck-contract@1' as const, bed_id: bedId, layer, ready: true, findings: [] }; };
  // The answer the preflight used to call "all occupied": his own booking is the only one that fits, the other one that fits is held by somebody else.
  const onlyHis = MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_OTHER)], [OWN('bed-a', BOOKING, true)]);
  const taken = await preflightAutomationEnvironment({ match: async () => onlyHis, recheck: rechecked, precheck: prechecked });
  assert.equal(taken.ready, true, taken.message);
  assert.deepEqual([taken.selected_bed_id, taken.selection_mode, taken.booking_id, taken.reason], ['bed-a', 'own_booking', BOOKING, undefined]);
  assert.deepEqual(asked, ['recheck bed-a', 'precheck bed-a'], 'the checks before the compile are made on his environment and no other');
  assert.match(taken.message, /沿用这份预订/);
  assert.doesNotMatch(taken.message, FORCING);
  assert.doesNotMatch(taken.message, /run_/, 'the number of the booking is in the data and not in the sentence');
  // A component that gives no list of bookings still marks his booking in the occupancy of the environment.
  const marked = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_OTHER)]) });
  assert.deepEqual([marked.ready, marked.selected_bed_id, marked.selection_mode, marked.booking_id], [true, 'bed-a', 'own_booking', BOOKING]);
  // A free environment that fits does not make him book another one: he holds one that fits.
  const withFree = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING)), BED('bed-c', true, null)], [OWN('bed-a', BOOKING, true)]) });
  assert.deepEqual([withFree.ready, withFree.selected_bed_id, withFree.selection_mode, withFree.booking_id], [true, 'bed-a', 'own_booking', BOOKING]);
  // A list that leaves his booking out while the occupancy of the environment says it is his is read as his.
  const left = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_OTHER)], []) });
  assert.deepEqual([left.ready, left.selected_bed_id, left.booking_id], [true, 'bed-a', BOOKING]);
  // Of the bookings he holds, the one that does not fit is not the one used.
  const mixed = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', false, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_ME(BOOKING_B))], [OWN('bed-a', BOOKING, false), OWN('bed-b', BOOKING_B, true)]) });
  assert.deepEqual([mixed.ready, mixed.selected_bed_id, mixed.booking_id], [true, 'bed-b', BOOKING_B]);
});

test('preflightAutomationEnvironment: several fitting environments are already booked by the member: which one is his to say, and nothing is checked or booked until he has', async () => {
  const { preflightAutomationEnvironment } = await import('./open-compile.ts');
  const asked: string[] = [];
  const match = async () => MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_ME(BOOKING_B)), BED('bed-c', true, HELD_BY_OTHER), BED('bed-d', true, null)], [OWN('bed-a', BOOKING, true), OWN('bed-b', BOOKING_B, true)]);
  const several = await preflightAutomationEnvironment({ match, recheck: async (bed) => { asked.push(bed); throw new Error('not asked'); }, precheck: async (bed) => { asked.push(bed); throw new Error('not asked'); } });
  assert.equal(several.ready, false);
  assert.equal(several.reason, 'several_own_bookings');
  assert.deepEqual(several.own_bookings?.map((own) => [own.bed_id, own.booking_id]), [['bed-a', BOOKING], ['bed-b', BOOKING_B]]);
  assert.equal(several.selected_bed_id, undefined, 'nothing is chosen for him');
  assert.deepEqual(asked, []);
  assert.match(several.message, /2 套符合这次需求的测试环境：bed-a.*bed-b/);
  assert.match(several.message, /请用户选这次用哪一套，不替他选/);
  assert.doesNotMatch(several.message, FORCING);
  assert.doesNotMatch(several.message, /run_|bed-c|bed-d/, 'the sentence names the environments he holds and no number of a booking');
});

test('preflightAutomationEnvironment: a member who holds nothing that fits is told what he was told before, and a forced release is offered only then', async () => {
  const { preflightAutomationEnvironment } = await import('./open-compile.ts');
  // His booking does not fit and the one that fits is held by somebody else: nothing of his is the environment, so it is all occupied, as before.
  const busy = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', false, HELD_BY_ME(BOOKING)), BED('bed-b', true, HELD_BY_OTHER)], [OWN('bed-a', BOOKING, false)]) });
  assert.equal(busy.ready, false);
  assert.equal(busy.reason, 'all_occupied');
  assert.deepEqual(busy.occupied_beds?.map((bed) => bed.bed_id), ['bed-b'], 'his own booking is not among the environments somebody else holds');
  assert.match(busy.message, /成员乙 自 .* 起，已占 3600 秒/);
  assert.match(busy.message, FORCING);
  assert.doesNotMatch(busy.message, /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/, 'the time is the local time to the minute');
  // A free environment that fits is taken as before, and it is not his own booking.
  const free = await preflightAutomationEnvironment({ match: async () => MATCH([BED('bed-a', false, HELD_BY_ME(BOOKING)), BED('bed-c', true, null)], [OWN('bed-a', BOOKING, false)]) });
  assert.deepEqual([free.ready, free.selected_bed_id, free.selection_mode, free.booking_id], [true, 'bed-c', 'model_auto_select', undefined]);
  // His own booking that fits is checked like any environment: a precheck that does not let it through is told with his environment named.
  const blocked = await preflightAutomationEnvironment({
    match: async () => MATCH([BED('bed-a', true, HELD_BY_ME(BOOKING))], [OWN('bed-a', BOOKING, true)]),
    precheck: async (bedId, layer) => ({ schema: 'env-precheck-contract@1', bed_id: bedId, layer, ready: false, findings: [{ key: 'result_channel', title_zh: '上机结果回读通道', severity: '严重问题', evidence: '双通道不可达', next_action: '恢复通道后重试' }] }),
  });
  assert.deepEqual([blocked.ready, blocked.reason, blocked.selected_bed_id], [false, 'precheck_failed', 'bed-a']);
});

test('the compile and the component together: the booking the member holds is the one the compile opens under, without a question; the open tool asks only when it is left to pick among several', async () => {
  const { preflightAutomationEnvironment } = await import('./open-compile.ts');
  const { AutomationPlatformStore } = await import('../../../system/automation-platform/store.ts');
  const ME = { user_id: 'usr_me', display_name: '成员甲', teams: [], is_admin: false }, OTHER = { user_id: 'usr_other', display_name: '成员乙', teams: [], is_admin: false };
  const inventory = (bed: string, licenses: string[]) => ({
    schema: 'automation-bed-inventory@1' as const, bed_id: bed, jump_host: '192.0.2.50', gateway_endpoint: 'http://192.0.2.50:8443/mcp',
    devices: [{ name: 'dut0', role: 'dut', model: 'M-1', management_ip: '192.0.2.20', interfaces: ['192.0.2.20/26'], installed_build: 'Rel_SYN_1', dispatch_target: true, health: 'healthy' as const }],
    capabilities: { labels: {}, licenses }, reserved_ips: [],
  });
  const store = new AutomationPlatformStore({ now: () => new Date(SINCE) });
  const seat = (bed: string, licenses: string[], holder: typeof ME | null, booking: string) => store.seed({
    inventory: inventory(bed, licenses), owner: { user_id: ME.user_id, display_name: ME.display_name }, visibility: 'shared', shared_users: [OTHER.user_id], shared_teams: [],
    rules_identity_sha256: null, active_remote_jobs: [], foreign_activity: [], residual_items: [],
    occupancy: holder === null ? null : { holder_id: holder.user_id, holder_display: holder.display_name, since: SINCE, booking_id: booking },
  });
  // bed-a fits and he holds it; bed-b fits and somebody else holds it; bed-c is his too, and lacks the licence the cases need.
  seat('bed-a', ['LIC_X'], ME, BOOKING); seat('bed-b', ['LIC_X'], OTHER, 'run_01otherotherotherother00'); seat('bed-c', [], ME, BOOKING_B);
  const client = { match: async (input: { target_build?: string; case_requirements?: unknown[] }) => store.match(ME, input as never).data as never };
  const need = { caseRequirements: [{ autoid: 'TC-1', licenses: ['LIC_X'] }] };
  const decided = await preflightAutomationEnvironment(client as never, need);
  assert.equal(decided.ready, true, decided.message);
  assert.deepEqual([decided.selected_bed_id, decided.selection_mode, decided.booking_id], ['bed-a', 'own_booking', BOOKING]);
  assert.doesNotMatch(decided.message, FORCING);

  // The open tool, given that booking, opens the compile under it and asks nothing; left to pick among his two bookings it asks, naming both.
  const { root, at } = await setup();
  const held = (run: string, key: string) => ({ key, since: '2026-11-26T00:00:00.000Z', until: '2099-01-01T00:00:00.000Z', run, jobs: [], mine: true });
  const listed = () => packs(undefined, undefined, [bookingRow()], { context: { leases: [{ prefix: 'bed/', packs: ['test-bed@1.0.0'], registrations: [], held: [held(BOOKING, 'bed/bed-a/dut0'), held(BOOKING_B, 'bed/bed-c/dut0')] }], observations: [] } });
  const given = hub({ list_task_packs: listed(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED });
  const opened = await run(argv(at('own.json')).map((word) => (word === BOOKING ? decided.booking_id! : word)), given.connect, root);
  assert.equal(opened.code, 0, opened.out);
  assert.equal(given.calls.find((call) => call.name === 'start_run' && call.args.pack === 'case-compile')?.args.predecessor, BOOKING, 'the compile hangs under the booking he holds');
  assert.equal(opened.out.includes('open-compile-decision'), false, 'nothing was asked');
  const left = hub({ list_task_packs: listed() });
  const asked = await run(autoArgv(at('asked.json')), left.connect, root);
  assert.equal(asked.code, 65);
  assert.deepEqual(JSON.parse(asked.out.trimEnd().split('\n').at(-1)!).options.map((option: { booking: string }) => option.booking), [BOOKING, BOOKING_B]);
});


test('a launch settles the booking it was given when the open record names another, and the record\'s when it was given none or the record\'s own; the options that give it are read whole or refused', () => {
  const recorded = { run: BOOKING, acquired: true, inventory: 'doc:doc:other-topology' };
  assert.deepEqual(settledBooking(recorded, null), recorded);
  assert.deepEqual(settledBooking(recorded, { run: BOOKING, acquired: false }), recorded, 'the record\'s own booking: the record says whether the compile took it, whatever the launch says');
  // Another booking is the launch's own: it says whether it took the booking itself, and the release names the default inventory, not the record\'s.
  assert.deepEqual(settledBooking(recorded, { run: BOOKING_B, acquired: true }), { run: BOOKING_B, acquired: true, inventory: 'doc:doc:bed-topology' });
  assert.deepEqual(settledBooking(recorded, { run: BOOKING_B, acquired: false }), { run: BOOKING_B, acquired: false, inventory: 'doc:doc:bed-topology' });
  assert.deepEqual([settledBooking(null, null), settledBooking(null, { run: BOOKING_B, acquired: true })], [null, { run: BOOKING_B, acquired: true, inventory: 'doc:doc:bed-topology' }]);
  assert.deepEqual(givenBookingOf({}), { given: null });
  assert.deepEqual(givenBookingOf({ booking: BOOKING_B }), { given: { run: BOOKING_B, acquired: false } });
  assert.deepEqual(givenBookingOf({ booking: BOOKING_B, 'booking-acquired': 'yes' }), { given: { run: BOOKING_B, acquired: true } });
  for (const values of [{ 'booking-acquired': 'yes' }, { booking: BOOKING_B, 'booking-acquired': 'true' }, { 'booking-acquired': 'no' }, { booking: 'nope' }, { booking: 'RUN_01X' }]) assert.ok('problem' in givenBookingOf(values), JSON.stringify(values));
});

// The Hub is still reading the manuals and the command tree of the build: start_run's refusal at the build, the version line or the product line, which says since when and when it reads next.
const READING_MESSAGE = '缺少构建 Fixture_Build_A 的资料（手册、命令树）：Hub 自 2026-12-02T08:00:00.000Z 起在从来源系统读取，还没有读完；下一次重读时间 2026-12-02T08:05:00.000Z';
const READING_FIX = '读取在 Hub 上继续进行，不需要重新发起；到这个时刻后用同样的参数再调用 start_run';
const READING = (path = '/build', code = 'SOURCE_RETRYABLE') => said({ call_result: 'error', errors: [{ code, path, message: READING_MESSAGE, fix: READING_FIX }] }, true);
const READING_WORDS = (path = '/build') => `${READING_MESSAGE}（位置 ${path}）；下一步：${READING_FIX}`;
const WAIT_LINE = (seconds: number) => `等待：Hub 正在读取资料（手册、命令树），已等 ${seconds} 秒`;
/** A clock that moves only when the tool sleeps or the scripted Hub takes its time: the budget is counted on it and nothing really sleeps. */
function clock() {
  let at = 0;
  const slept: number[] = [], lines: string[] = [];
  const wait: WaitOptions = { now: () => at, sleep: async (ms) => { slept.push(ms); at += ms; }, say: (line) => { lines.push(line); } };
  return { wait, slept, lines, pass: (ms: number) => { at += ms; }, now: () => at };
}
/** A scripted Hub whose first answers to the start_run of a pack are the given ones; its own answers follow. */
function readingFirst(answers: Parameters<typeof hub>[0], first: Record<string, ToolAnswer[]>) {
  const scripted = hub(answers), inner = scripted.connect(), queues = new Map(Object.entries(first).map(([pack, rows]) => [pack, [...rows]]));
  const call: CallTool = async (name, args) => {
    const next = name === 'start_run' ? queues.get(String(args.pack))?.shift() : undefined;
    if (next === undefined) return inner(name, args);
    scripted.calls.push({ name, args });
    return next;
  };
  return { calls: scripted.calls, connect: () => call };
}
const startsOf = (calls: Array<{ name: string; args: Record<string, unknown> }>, pack: string) => calls.filter((c) => c.name === 'start_run' && c.args.pack === pack);
async function stderrOf<T>(body: () => Promise<T>): Promise<{ value: T; text: string[] }> {
  const text: string[] = [], write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { text.push(String(chunk)); return true; }) as typeof process.stderr.write;
  try { return { value: await body(), text }; } finally { process.stderr.write = write; }
}

test('the Hub answering that it is still reading the manuals and the command tree is told from the structure of the answer: SOURCE_RETRYABLE at the build, the version line or the product line, and nothing else', () => {
  for (const path of ['/build', '/version', '/product']) assert.equal(versionBeingRead(READING(path)), true, path);
  // Another place of the same code, another code at the same place, an answer that did not fail, and answers that have none of the structure: none of them is the Hub reading.
  for (const path of ['/inputs/subject', '/inputs/contract', '/builds', '/product/x', '/Build', 'build', '']) assert.equal(versionBeingRead(READING(path)), false, path);
  for (const code of ['SOURCE_ABSENT', 'SOURCE_UNAVAILABLE', 'SOURCE_NOT_PERMITTED', 'REFERENCE_UNRESOLVED', 'source_retryable']) assert.equal(versionBeingRead(READING('/build', code)), false, code);
  assert.equal(versionBeingRead(said({ call_result: 'ok', errors: [{ code: 'SOURCE_RETRYABLE', path: '/build' }] })), false, 'an answer that did not fail');
  for (const envelope of [null, {}, { errors: 'SOURCE_RETRYABLE /build' }, { errors: [null, 'x', 3, { code: 'SOURCE_RETRYABLE' }, { path: '/build' }, { code: 'SOURCE_RETRYABLE', path: 7 }, { code: 'SOURCE_RETRYABLE', path: ['/build'] }] }]) {
    assert.equal(versionBeingRead({ failed: true, text: `${READING_MESSAGE} SOURCE_RETRYABLE /build`, envelope }), false, JSON.stringify(envelope));
  }
  // One of several errors is enough.
  assert.equal(versionBeingRead(said({ call_result: 'error', errors: [{ code: 'REFERENCE_UNRESOLVED', path: '/inputs/subject', message: 'x' }, { code: 'SOURCE_RETRYABLE', path: '/version', message: 'y' }] }, true)), true);
});

test('start_run waits while the Hub reads: the same arguments again every 30 s with a line per ask, the budget is the tool\'s whichever run waits, and any other answer is returned at once', async () => {
  const args = { pack: 'recompose', product: 'widget', build: 'Fixture_Build_A', inputs: { subject: { external: 'agile:mindmap:900001' } } };
  const c = clock(), queue = [READING('/build'), READING('/version'), RECOMPOSED], seen: Array<Record<string, unknown>> = [];
  const call: CallTool = async (name, given) => { assert.equal(name, 'start_run'); seen.push(given); return queue.shift()!; };
  assert.equal(await startRunWaiting(call, c.wait)(args), RECOMPOSED);
  assert.deepEqual(seen, [args, args, args]);
  assert.deepEqual([c.slept, c.lines], [[30_000, 30_000], [WAIT_LINE(0), WAIT_LINE(30)]]);
  for (const answer of [RECOMPOSED, READING('/inputs/subject', 'SOURCE_NOT_PERMITTED'), READING('/build', 'SOURCE_ABSENT')]) {
    const quiet = clock(), asked: unknown[] = [];
    assert.equal(await startRunWaiting(async (_name, given) => { asked.push(given); return answer; }, quiet.wait)(args), answer);
    assert.deepEqual([asked.length, quiet.slept, quiet.lines], [1, [], []]);
  }

  // A source that the Hub did not come to read this time is asked for again, twice, and what it says then is the answer. That spends nothing of the budget.
  for (const code of ['SOURCE_RETRYABLE', 'SOURCE_READ_FAILED']) for (const [failures, answered, slept] of [[1, RECOMPOSED, [5_000]], [2, RECOMPOSED, [5_000, 15_000]], [3, undefined, [5_000, 15_000]]] as const) {
    const quick = clock(), unread = READING('/inputs/subject', code), replies: unknown[] = [];
    assert.equal(await startRunWaiting(async (_name, given) => { replies.push(given); return replies.length > failures ? RECOMPOSED : unread; }, { ...quick.wait, budgetMs: 0 })(args), answered ?? unread);
    assert.deepEqual([replies.every((given) => given === args), quick.slept, quick.lines.length], [true, slept, slept.length], `${code} ${failures}`);
  }

  // The budget is the tool's: what the first run waited is spent for the second. 100 s, asked every 30 s from the first answer of the Hub.
  const budget = clock(), script = [READING('/build'), READING('/build'), RECOMPOSED], asks: string[] = [];
  const waiter = startRunWaiting(async (_name, given) => { asks.push(String(given.pack)); return script.shift() ?? READING('/product'); }, { ...budget.wait, budgetMs: 100_000 });
  assert.equal(await waiter({ pack: 'recompose' }), RECOMPOSED);
  const error = await waiter({ pack: 'case-compile' }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof OpenWait && error instanceof NotReady);
  assert.deepEqual([error.exitCode, error.payload, error.message], [75, { schema: 'open-compile-wait@1', waiting_for: 'version_knowledge', waited_seconds: 90, said: READING_WORDS('/product') }, `Hub 还在读取这个构建的资料（手册、命令树），这次等了 90 秒还没有读完；${READING_WORDS('/product')}`]);
  assert.deepEqual([asks, budget.slept], [['recompose', 'recompose', 'recompose', 'case-compile', 'case-compile'], [30_000, 30_000, 30_000]]);
  assert.deepEqual(budget.lines, [WAIT_LINE(0), WAIT_LINE(30), WAIT_LINE(60)]);

  // A budget of nothing never waits: the first answer of the Hub reading is the wait.
  const none = clock(), once: unknown[] = [];
  await assert.rejects(startRunWaiting(async (_name, given) => { once.push(given); return READING('/version'); }, { ...none.wait, budgetMs: 0 })(args), (e: unknown) => e instanceof OpenWait && e.payload.waited_seconds === 0);
  assert.deepEqual([once.length, none.slept, none.lines], [1, [], []]);
});

test('a start_run that the Hub itself failed to carry out is sent again where it carries a client key, and only there: a second one without a key could open another run', async (t) => {
  for (const [key, starts, paused, code] of [['synthetic-key', 2, [5_000], undefined], [undefined, 1, [], 65]] as const) {
    const hub = await scriptedHub(t, (_args, before) => (before ? { says: PLANNED.envelope! } : INTERNAL)), clock = pausedClock();
    const answer = await startRunWaiting(hubTools(hub.origin, 'synthetic-token-1234'), { now: clock.timing.now, sleep: clock.timing.pause })({ pack: 'case-compile', ...(key ? { client_key: key } : {}) }).catch((error: unknown) => error as NotReady);
    assert.deepEqual([hub.starts.length, clock.paused, answer instanceof NotReady ? answer.exitCode : undefined], [starts, paused, code], String(key));
  }
});

test('open-compile asks the Hub again while it reads the manuals and the command tree, opens the compile when it has read them, and says nothing of the waiting on the standard output', async () => {
  const { root, at, read } = await setup(), c = clock();
  const answers = { list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': PLANNED };
  const h = readingFirst(answers, { recompose: [READING('/build'), READING('/version')] });
  const result = await run(argv(at('open-compile.json')), h.connect, root, undefined, undefined, c.wait);
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, new RegExp(`^就绪：用例重组运行 ${RECOMPOSE}、脚本编写运行 ${PLAN}，共 2 条用例`));
  assert.ok(!result.out.includes('等待：'), 'the first line of the standard output is the one the flow reads, and the waiting is not on it');
  assert.deepEqual(h.calls.map((call) => call.name + ':' + String(call.args.pack ?? '')), ['list_task_packs:', 'start_run:recompose', 'start_run:recompose', 'start_run:recompose', 'start_run:case-compile']);
  assert.deepEqual([h.calls[2]!.args, h.calls[3]!.args], [h.calls[1]!.args, h.calls[1]!.args], 'the same arguments each time');
  assert.deepEqual([c.slept, c.lines], [[30_000, 30_000], [WAIT_LINE(0), WAIT_LINE(30)]]);
  const written = await read('open-compile.json');
  assert.deepEqual([written.ready, written.recompose_run, written.plan_run], [true, RECOMPOSE, PLAN]);

  // The plan run waits as well, on the same budget: what the first run waited is spent when the second asks.
  const both = readingFirst(answers, { recompose: [READING('/product')], 'case-compile': [READING('/build'), READING('/version')] }), cb = clock();
  const second = await run(argv(at('both.json')), both.connect, root, undefined, undefined, cb.wait);
  assert.equal(second.code, 0, second.out);
  const plans = startsOf(both.calls, 'case-compile');
  assert.deepEqual([startsOf(both.calls, 'recompose').length, plans.length, plans[1]!.args, plans[2]!.args], [2, 3, plans[0]!.args, plans[0]!.args]);
  assert.deepEqual([cb.slept, cb.lines], [[30_000, 30_000, 30_000], [WAIT_LINE(0), WAIT_LINE(30), WAIT_LINE(60)]]);

  // Where the line goes by default: to stderr, one per ask, and never to the standard output.
  const quiet = clock(), asked = await stderrOf(() => run(argv(at('stderr.json')), readingFirst(answers, { recompose: [READING('/build')] }).connect, root, undefined, undefined, { now: quiet.wait.now, sleep: quiet.wait.sleep }));
  assert.deepEqual([asked.value.code, asked.text, asked.value.out.includes('等待：')], [0, [WAIT_LINE(0) + '\n'], false]);
});

test('open-compile gives up when the Hub has not read the manuals and the command tree within its budget: exit code 75, the first line and the payload last, nothing written, and no run beyond the one that waited', async () => {
  const { root, at } = await setup(), c = clock();
  const h = hub({ list_task_packs: packs(), 'start_run:recompose': READING('/build') });
  const result = await run(argv(at('o.json')), h.connect, root, undefined, undefined, c.wait);
  const payload = { schema: 'open-compile-wait@1', waiting_for: 'version_knowledge', waited_seconds: 420, said: READING_WORDS('/build') };
  assert.equal(result.code, 75);
  assert.equal(result.out, `暂时不可用：Hub 还在读取这个构建的资料（手册、命令树），这次等了 420 秒还没有读完；${READING_WORDS('/build')}\n${JSON.stringify(payload)}\n`);
  assert.equal(existsSync(at('o.json')), false, 'nothing is written to --out, so the same command can be run again');
  assert.deepEqual([startsOf(h.calls, 'recompose').length, startsOf(h.calls, 'case-compile').length], [15, 0], 'asked every 30 s over the 420 s of the budget, and no plan run was opened');
  assert.deepEqual([c.slept, c.lines.length], [Array.from({ length: 14 }, () => 30_000), 14]);

  // Each ask takes what the Hub takes to answer (it waits 45 s itself before it says it is still reading): the tool is over at its budget and says how long it waited.
  const slow = clock(), inner = hub({ list_task_packs: packs(), 'start_run:recompose': READING('/version') }), connect = () => async (name: string, args: Record<string, unknown>) => { if (name === 'start_run') slow.pass(45_000); return inner.connect()(name, args); };
  const late = await run(argv(at('late.json')), connect, root, undefined, undefined, slow.wait);
  assert.equal(late.code, 75);
  assert.deepEqual([JSON.parse(late.out.trimEnd().split('\n').at(-1)!).waited_seconds, startsOf(inner.calls, 'recompose').length, slow.slept.length, slow.now()], [420, 6, 5, 420_000]);
  assert.equal(existsSync(at('late.json')), false);
});

test('a refusal of another code is not waited for, a source that the Hub did not come to read is asked for twice more, and a Hub that is reading while the product line is not settled is waited for and not turned into a question for the user', async () => {
  const { root, at } = await setup();
  // SOURCE_RETRYABLE at the subject of the run is refused in the end with the words of the Hub, other codes at the places the Hub reads for a build at the first answer.
  for (const [n, answer, path, pauses, failure] of [[1, READING('/inputs/subject'), '/inputs/subject', [5_000, 15_000], { kind: 'source_unread', what: 'subject' }], [2, READING('/build', 'SOURCE_ABSENT'), '/build', [], { kind: 'hub_refused' }], [3, READING('/version', 'REFERENCE_UNRESOLVED'), '/version', [], { kind: 'hub_refused' }]] as const) {
    const c = clock(), h = hub({ list_task_packs: packs(), 'start_run:recompose': answer });
    const refused = await run(argv(at(`refused-${n}.json`)), h.connect, root, undefined, undefined, c.wait);
    assert.equal(refused.code, 65, path);
    assert.equal(refused.out, `无法编译：用例重组运行开不起来：${READING_WORDS(path)}\n` + kindLine(failure));
    assert.deepEqual([startsOf(h.calls, 'recompose').length, c.slept, c.lines.length], [1 + pauses.length, pauses, pauses.length], path);
  }
  const cp = clock(), plan = hub({ list_task_packs: packs(), 'start_run:recompose': RECOMPOSED, 'start_run:case-compile': READING('/inputs/contract') });
  const planRefused = await run(argv(at('plan.json')), plan.connect, root, undefined, undefined, cp.wait);
  assert.equal(planRefused.code, 65);
  assert.equal(planRefused.out, `无法编译：${READING_WORDS('/inputs/contract')}。已开的用例重组运行 ${RECOMPOSE} 没有用到，不影响下一次\n` + kindLine({ kind: 'source_unread', what: 'documents' }));
  assert.deepEqual([startsOf(plan.calls, 'case-compile').length, cp.slept], [3, [5_000, 15_000]]);

  // The line of the compile is not settled (two lines carry the names) and the Hub is still reading: that is no question for the user. The tool waits, and the Hub's next answer settles the line.
  const held = [{ key: 'bed/bed-a/dut0', since: '2026-11-26T00:00:00.000Z', until: '2099-01-01T00:00:00.000Z', run: BOOKING, jobs: [], mine: true }];
  const twoLines = said({ call_result: 'ok', booking_documents: [bookingRow()], context: { leases: [{ prefix: 'bed/', packs: ['test-bed@1.0.0'], registrations: [], held }], observations: [{ label: 'bed-a/dut0', build: 'B1', base: null, observed_at: 't', packs: [] }] }, packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0', products: ['alpha', 'beta'] }, { pack: 'recompose@1.3.0', id: 'recompose', version: '1.3.0', products: ['alpha', 'beta'] }] });
  const settled = said({ call_result: 'ok', record: 'rec:' + 'a'.repeat(64), run: { run: RECOMPOSE, product: 'alpha-line' } });
  const cl = clock(), reading = readingFirst({ list_task_packs: twoLines, 'start_run:recompose': settled, 'start_run:case-compile': PLANNED }, { recompose: [READING('/product')] });
  const opened = await run(autoArgv(at('line.json')), reading.connect, root, undefined, undefined, cl.wait);
  assert.equal(opened.code, 0, opened.out);
  assert.ok(!opened.out.includes('open-compile-decision@1'));
  assert.deepEqual(startsOf(reading.calls, 'recompose').map((call) => ['product' in call.args, call.args.build]), [[false, 'B1'], [false, 'B1']]);
  assert.deepEqual(startsOf(reading.calls, 'case-compile').map((call) => call.args.product), ['alpha-line']);
  // Still reading when the budget is used up: the answer is the wait, never the question.
  const endless = await run(autoArgv(at('line-2.json')), hub({ list_task_packs: twoLines, 'start_run:recompose': READING('/product') }).connect, root, undefined, undefined, clock().wait);
  assert.equal(endless.code, 75);
  assert.deepEqual([JSON.parse(endless.out.trimEnd().split('\n').at(-1)!).schema, endless.out.includes('open-compile-decision@1')], ['open-compile-wait@1', false]);
});

test('open-compile --booking-fallback yes falls back to the active booking when the recorded booking is absent and clears booking_acquired', async () => {
  const { root, at, read } = await setup();
  const held = [{ key: 'bed/bed-a/dut0', since: '2026-11-26T00:00:00.000Z', until: '2099-01-01T00:00:00.000Z', run: BOOKING_B, jobs: [], mine: true }];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const inner = hub({ list_task_packs: packs(), 'start_run:case-compile': PLANNED }).connect();
  const connect = () => async (name: string, args: Record<string, unknown>): Promise<ToolAnswer> => {
    calls.push({ name, args });
    if (name === 'list_task_packs') {
      const booking = (args.booking as { run?: string } | undefined)?.run;
      if (booking === BOOKING) return said({ call_result: 'error', errors: [{ code: 'SOURCE_ABSENT', path: '/booking/run', message: '预订已释放' }] }, true);
      if (booking === undefined) return said({ call_result: 'ok', packs: [{ pack: 'case-compile@3.22.0', id: 'case-compile', version: '3.22.0', products: ['widget'] }, { pack: 'recompose@1.3.0', id: 'recompose', version: '1.3.0', products: ['widget'] }], context: { leases: [{ prefix: 'bed/', packs: ['test-bed@1.0.0'], registrations: [], held }], observations: [{ label: 'bed-a/dut0', build: 'Fixture_Build_A', base: null, observed_at: 't', packs: [] }] } });
      assert.equal(booking, BOOKING_B);
      return packs();
    }
    return inner(name, args);
  };
  const result = await run(argv(at('fallback.json'), ['--booking-acquired', 'yes', '--booking-fallback', 'yes', '--recompose-run', RECOMPOSE, '--recompose-record', 'rec:' + 'c'.repeat(64), '--contract', OTHER_BED_DOCS.contract, '--inventory', OTHER_BED_DOCS.inventory, '--profile', OTHER_BED_DOCS.profile]), connect, root);
  assert.equal(result.code, 0, result.out);
  const written = await read('fallback.json');
  assert.equal(written.booking, BOOKING_B);
  assert.deepEqual([written.contract, written.inventory, written.profile], [BED_DOCS.contract, BED_DOCS.inventory, BED_DOCS.profile], 'fallback onto another booking resolves that booking\'s bed documents instead of pinning the released booking\'s revisions');
  assert.equal(Object.hasOwn(written, 'booking_acquired'), false, 'booking_acquired of the released booking is not copied onto the fallback booking');
  assert.deepEqual(calls.filter((c) => c.name === 'list_task_packs').map((c) => c.args), [{ booking: { run: BOOKING, workflow: 'case-compile' } }, {}, { booking: { run: BOOKING_B, workflow: 'case-compile' } }]);
  const badFlag = await run(argv(at('bad-fallback.json'), ['--booking-fallback', 'no']), connect, root);
  assert.equal(badFlag.code, 64);
  assert.match(badFlag.out, /--booking-fallback 只能写 yes，收到 no/);
});

async function whyNotOpened(connect: ReturnType<typeof hub>['connect']) {
  const { root, at } = await setup(), before = process.cwd();
  const result = await run(argv(at('open.json'), ['--version', '3.2']), connect, root);
  assert.notEqual(result.code, 0);
  const { makeWorld, startArgs } = await import('../testing/flow-bench.ts');
  try {
    const w = await makeWorld({ cases: 1, intercept: tool => tool === 'open-compile.ts' ? { code: result.code, output: result.out } : undefined });
    return await w.run(startArgs({ booking_acquired: false }));
  } finally { process.chdir(before); }
}

test('an unresolved build tells the user which build and version the Hub could not match', async () => {
  const refused = said({ call_result: 'error', errors: [{ code: 'REFERENCE_UNRESOLVED', path: '/build', message: 'internal detail' }] }, true);
  const reply = await whyNotOpened(hub({ list_task_packs: packs(), 'start_run:recompose': refused }).connect);
  assert.equal(reply.kind, 'hub_refused');
  const reason = String(reply.reason);
  assert.ok(reason.includes('Fixture_Build_A') && reason.includes('3.2'), reason);
  assert.doesNotMatch(reason, /internal detail|\/build/);
});

test('a booking without an enabled executor identifies what is missing from the environment', async () => {
  const reply = await whyNotOpened(hub({ list_task_packs: packs(undefined, undefined, []) }).connect);
  assert.equal(reply.kind, 'executor_unset');
  const unregistered = await whyNotOpened(hub({ list_task_packs: packs(undefined, undefined, [{ inputs: {}, manifest: BED_DOCS.inventory }]) }).connect);
  assert.equal(unregistered.kind, 'executor_unset');
  assert.notEqual(reply.reason, unregistered.reason);
});

test('opening a compile reports an unconfirmed manual once from either run and ignores unrelated notices', async () => {
  const { root, at } = await setup();
  const notice = 'The Hub could not confirm whether the manual is up to date. This run uses the material already in the Hub.';
  const withNotice = (answer: ToolAnswer, warn: boolean) => said({ ...answer.envelope, notices: ['Other material', ...(warn ? [notice] : [])] });
  for (const flags of [0, 1, 2, 3]) {
    const h = hub({ list_task_packs: packs(), 'start_run:recompose': withNotice(RECOMPOSED, !!(flags & 1)), 'start_run:case-compile': withNotice(PLANNED, !!(flags & 2)) });
    const result = await run(argv(at('open-' + flags + '.json')), h.connect, root);
    assert.equal(result.code, 0, result.out);
    const notes = JSON.parse(result.out.trim().split('\n').at(-1)!).notes ?? [];
    assert.equal(notes.length, flags ? 1 : 0);
    if (flags) assert.match(notes[0], /手册.*最新/);
  }
});
