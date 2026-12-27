import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chmod, link, mkdir, mkdtemp, readdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gather, isPlan, planDigest, planText, spread } from './plan-files.ts';
import { MAX_BYTES, sha256 } from './generated/skills/run-tools/hub-client/index.ts';

const HOLD = { name: 'hold.py', purpose: '保持连接', program: "import peer\nprint('holds “it” \\\\ \\x41', '\t')\r\n" }, PEER = '# 帧格式 <&> "x"\n'.repeat(400);
const step = (file: Record<string, unknown>, object = 'host0') => ({ object, method: 'shell', args: [], keywords: {}, file });
const plan = (over: Record<string, unknown>) => ({ schema: 'plan-ir@1', item: 'SYN:1', handling: 'handled', ...over });
type Rows = { scripts: Array<Record<string, unknown>>; steps: Array<{ file: Record<string, unknown> }>; blocks: Array<{ call?: { file: Record<string, unknown> } }> };

/** Runs in a case's folder of its own; put writes what spread gives, the way the pipeline does. */
async function inFolder(use: (folder: string, put: (files: ReadonlyMap<string, string>) => Promise<void>) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'plan-files-')), folder = join(root, 'plan');
  await mkdir(folder);
  try { await use(folder, async (files) => { for (const [name, text] of files) await writeFile(join(folder, name), text); }); } finally { await rm(root, { recursive: true, force: true }); }
}

test('a plan that is spread and gathered is the same plan, byte for byte in every text, and a second time as well', () => inFolder(async (folder, put) => {
  const whole = plan({ scripts: [HOLD, { name: 'peer.py', purpose: '对端', program: PEER }], steps: [step({ path: '/tmp/1_serve.sh', content: 'exit 0\n' }), step({ path: '/tmp/1_big.sh', content: 'echo 1\n'.repeat(400) })],
    blocks: [{ id: 'put', kind: 'STEP', call: step({ path: '/tmp/1_big.py', content: `x = 1\n${PEER}` }) }, { id: 'wait', kind: 'SLEEP' }] });
  const { plan: given, files } = spread(whole);
  assert.deepEqual([...files.keys()], ['hold.py', 'peer.py', '1_big.sh', '1_big.py']);
  assert.deepEqual((given as Rows).scripts, [{ name: 'hold.py', purpose: '保持连接' }, { name: 'peer.py', purpose: '对端' }]);
  assert.deepEqual([(given as Rows).steps.map((row) => row.file), (given as Rows).blocks[0]!.call!.file], [[{ path: '/tmp/1_serve.sh', content: 'exit 0\n' }, { path: '/tmp/1_big.sh', from: '1_big.sh' }], { path: '/tmp/1_big.py', from: '1_big.py' }], 'a short text stays in the plan');
  await put(files);
  const got = await gather(given, folder);
  assert.deepEqual([got.plan, got.files, got.problems, got.advice], [whole, [...files.keys()], [], []]);
  const again = spread(got.plan);
  assert.deepEqual([again.plan, [...again.files]], [given, [...files]]);
  assert.equal(planText((await gather(again.plan, folder)).plan), planText(got.plan), 'the digests taken of it stay');
}));

test('a plan that has everything in it, a plan as it is sent and any other record are given back as the very value they are', () => inFolder(async (folder) => {
  for (const value of [plan({ steps: [step({ path: '/tmp/a.sh', content: 'x' })] }), { item: 'SYN:1', slots: { plan: [{ data: { scripts: [{ name: 'gone.py', purpose: 'x' }] } }] } }, null, 'text']) {
    assert.equal((await gather(value, folder)).plan, value);
    assert.equal(spread(value).plan, value);
  }
}));

test('equal texts share one file, a name that is taken gets another one, and a text that can be no file of its name stays in the plan', () => {
  const big = (sign: string) => sign.repeat(2_001), at = (path: string, content: string) => step({ path, content });
  const { plan: given, files } = spread(plan({ scripts: [HOLD, { ...HOLD, program: 'other' }, { ...HOLD, name: 'Hold.py' }, { ...HOLD, name: '../up.py' }, { name: 'none.py', purpose: 'x', program: '' }],
    steps: [at('/tmp/a.py', big('a')), at('/tmp/b.py', big('a')), at('/srv/a.py', big('b')), at('/tmp/hold.py', big('c')), at('/tmp/NONE.py', big('d')), at('/tmp/plan.json', big('e')), at('/tmp/.x', big('f')), at('/tmp/half.txt', `${big('g')}\ud800`), step({ content: big('h') }), at('/tmp/server.pem', big('i'))] }));
  assert.deepEqual([...files].map(([name, text]) => [name, text.slice(0, 5)]), [['hold.py', 'impor'], ['a.py', 'aaaaa'], ['a_2.py', 'bbbbb'], ['hold_2.py', 'ccccc'], ['NONE_2.py', 'ddddd'], ['plan.json.txt', 'eeeee'], ['server.pem.txt', 'iiiii']], 'a name the file tools of the client refuse, or that is taken for another plan, ends in .txt');
  assert.deepEqual((given as Rows).scripts.map((row) => row.program !== undefined), [false, true, true, true, true], 'the disk of a Mac holds hold.py and Hold.py as one');
  assert.deepEqual((given as Rows).steps.map((row) => row.file.from), ['a.py', 'a.py', 'a_2.py', 'hold_2.py', 'NONE_2.py', 'plan.json.txt', undefined, undefined, undefined, 'server.pem.txt']);
  assert.ok((given as Rows).steps.slice(6, 9).every((row) => typeof row.file.content === 'string'));
});

test('a file that a step names and nobody wrote keeps its name: the long text of another step gets another one', () => {
  const { plan: given, files } = spread(plan({ steps: [step({ path: '/tmp/900001_a.py', from: 'a.py' }), step({ path: '/tmp/a.py', content: 'b'.repeat(2_001) })] }));
  assert.deepEqual([(given as Rows).steps.map((row) => row.file.from), [...files.keys()]], [['a.py', 'a_2.py'], ['a_2.py']]);
});

test('what cannot be read beside the plan is said at its place with the path that was looked for, the rest is put in, and nothing outside the folder is read', () => inFolder(async (folder) => {
  const outside = join(folder, '..', 'secret.py'), at = (name: string) => join(folder, name);
  await writeFile(outside, "TOKEN = 'outside'\n"); await writeFile(at('good.py'), 'print(1)\n');
  await symlink(outside, at('link.py')); await symlink(at('gone'), at('dangling.py')); await mkdir(at('folder.py')); await writeFile(at('twin.py'), 'x'); await link(at('twin.py'), at('twin_2.py'));
  await writeFile(at('open.py'), 'x'); await chmod(at('open.py'), 0o666); await writeFile(at('latin.py'), Buffer.from([0x78, 0xe9])); await writeFile(at('big.py'), ''); await truncate(at('big.py'), MAX_BYTES + 1); await writeFile(at('plan.json'), '{}');
  const names = ['good.py', 'gone.py', 'link.py', 'dangling.py', 'folder.py', 'twin.py', 'open.py', 'latin.py', 'big.py', '../secret.py', outside, 'plan.json', '.hidden.py'];
  const got = await gather(plan({ scripts: names.map((name) => ({ name, purpose: 'x' })), steps: [step({ path: '/tmp/a.py', from: 'gone.py' }), step({ path: '/tmp/b.py' })], blocks: [{ id: 'b', kind: 'STEP', call: step({ path: '/tmp/a.py', from: 'link.py' }) }] }), folder);
  assert.deepEqual([(got.plan as Rows).scripts[0], got.files], [{ name: 'good.py', purpose: 'x', program: 'print(1)\n' }, ['good.py']]);
  const own = 'is not a plain file with one link that only you can write', named = 'up to 100 letters, digits, "_", "-" and ".", not beginning with "-" or ".", not ending in .json';
  const why = [`there is no file ${at('gone.py')}`, `${at('link.py')} is a symbolic link`, `${at('dangling.py')} is a symbolic link`, `${at('folder.py')} ${own}`, `${at('twin.py')} ${own}`, `${at('open.py')} ${own}`, `${at('latin.py')} is not UTF-8 text`,
    `${at('big.py')} has ${MAX_BYTES + 1} bytes, and at most ${MAX_BYTES} are read`, ...['../secret.py', outside, 'plan.json', '.hidden.py'].map((name) => `${JSON.stringify(name)} is no name for a file in ${folder}: ${named}`)];
  assert.deepEqual(got.problems, [...why.map((words, i) => ({ code: 'script_invalid', pointer: `/scripts/${i + 1}`, message: `the program of ${JSON.stringify(names[i + 1])} is not in the plan, and ${words}` })),
    { code: 'host_file_invalid', pointer: '/steps/0/file', message: `the content of this file is not in the plan, and ${why[0]}` }, { code: 'host_file_invalid', pointer: '/blocks/0/call/file', message: `the content of this file is not in the plan, and ${why[1]}` }]);
  assert.ok(!JSON.stringify(got).includes('TOKEN'));
  assert.deepEqual((got.plan as Rows).steps.map((row) => row.file), [{ path: '/tmp/a.py', from: 'gone.py' }, { path: '/tmp/b.py' }], 'a file that names no text at all is for the lowering to refuse');
}));

test('a text in the plan is taken before its file, and the writer is told where the two differ', () => inFolder(async (folder, put) => {
  await put(new Map([['hold.py', 'print(2)\n'], ['same.py', 'print(1)\n'], ['a.sh', 'echo 2'], ['b.sh', 'echo 2'], ['read.sh', 'echo 3']]));
  const script = (name: string) => ({ name, purpose: 'x', program: 'print(1)\n' });
  const got = await gather(plan({ scripts: [script('hold.py'), script('same.py'), script('alone.py')], steps: [step({ path: '/tmp/a.sh', content: 'echo 1' }), step({ path: '/tmp/x.sh', content: 'echo 1', from: 'b.sh' }), step({ path: '/tmp/read.sh', from: 'read.sh' }), step({ path: '/srv/read.sh', content: 'echo 1' })] }), folder);
  const says = (at: string, field: string, name: string) => `${at}: ${field} stands in the plan, and ${join(folder, name)} holds another text. The one in the plan is taken`;
  assert.deepEqual([got.advice, got.problems, got.files], [[says('/scripts/0', 'program', 'hold.py'), says('/steps/0/file', 'content', 'a.sh'), says('/steps/1/file', 'content', 'b.sh')], [], ['read.sh']]);
  assert.deepEqual((got.plan as Rows).steps.map((row) => row.file), [{ path: '/tmp/a.sh', content: 'echo 1' }, { path: '/tmp/x.sh', content: 'echo 1' }, { path: '/tmp/read.sh', content: 'echo 3' }, { path: '/srv/read.sh', content: 'echo 1' }]);
  assert.deepEqual(got.over, ['hold.py', 'a.sh', 'b.sh'], 'the files that were passed over are named: they go with the plan that is taken');
  assert.deepEqual((await readdir(folder)).sort(), ['a.sh', 'b.sh', 'hold.py', 'read.sh', 'same.py'], 'reading changes nothing');
}));

test('a plan is the same plan in another order, with other blanks and with what its writer could not settle, and by the digest of its bytes that an earlier pack took', () => {
  const draft = plan({ steps: [step({ path: '/tmp/a.sh', content: 'x' })] }), bytes = (value: unknown, blanks?: number) => Buffer.from(JSON.stringify(value, null, blanks)), as = planDigest(bytes(draft));
  const { schema, ...rest } = draft, said = { ...rest, schema, unsettled: ['合成：没有查到单位'] };
  for (const one of [bytes(draft, 3), Buffer.from(planText(draft)), bytes(said, 1)]) assert.ok(isPlan(as, one), one.toString());
  assert.ok(!isPlan(as, bytes({ ...said, item: 'SYN:2' })) && !isPlan(undefined, bytes(draft)));
  assert.ok(isPlan(sha256(bytes(draft, 3)), bytes(draft, 3)));
  // What a writer left unfinished is told apart by its bytes.
  assert.deepEqual(['{"schema":', 'null'].map((text) => planDigest(Buffer.from(text))), [sha256('{"schema":'), sha256('null')]);
});

test('a plan is written with two blanks to a level, so that the blank read_file shows before a line is not taken for one of them, and what fits on a line stands on one', () => {
  const long = '说明'.repeat(60), plan = { steps: [{ object: 'dut0', method: 'command', args: ['show widget'], keywords: { timeout: 20 }, description: long }, { object: 'dut0', args: [] }] };
  assert.equal(planText(plan), ['{', '  "steps": [', '    {', '      "object": "dut0",', '      "method": "command",', '      "args": ["show widget"],', '      "keywords": {"timeout": 20},', `      "description": "${long}"`, '    },', '    {"object": "dut0", "args": []}', '  ]', '}', ''].join('\n'));
  assert.deepEqual(JSON.parse(planText(plan)), plan);
});
