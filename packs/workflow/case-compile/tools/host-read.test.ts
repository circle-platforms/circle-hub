import '../../../../hub/testing/own-folder.ts';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import project from '../../test-bed/functions/project.ts';
import { assertEnglish } from '../testing/english.ts';
import { main } from './host-read.ts';
import { NotReady, type CallTool, type ToolAnswer } from './open-compile.ts';

function hostReadProjection(args: Record<string, unknown>) {
  assert.equal(args.pack, 'test-bed');
  const { inventory } = args.inputs as { inventory: { external: string } };
  assert.equal(inventory.external, 'doc:doc:bed-topology');
  const parameters = args.parameters as { booking: string; action: string; device: string; line: string };
  assert.equal(args.predecessor, parameters.booking);
  const model = {
    schema: 'test-bed-manifest@1',
    beds: [{
      name: 'bed-a',
      devices: [
        { name: 'dev0', type: 'load-balancer', ipv4: ['192.0.2.10/26'], ipv6: [] },
        { name: 'client0', type: 'client', ipv4: ['192.0.2.20/26'], ipv6: [] },
      ],
      services: [],
      reserved: [],
    }],
  };
  const output = project({
    inputs: [{ slot: 'inventory', external: inventory.external, parser: 'json@1', sha256: 'a'.repeat(64), model }],
    parameters,
    context: { leases: { now: '2026-10-22T02:00:00.000Z', entries: [{ key: 'bed/bed-a/client0', until: null, mine: true }] } },
  });
  assert.ok(!('error' in output), JSON.stringify(output));
  assert.deepEqual(output.items.map((row) => row.fields.action), ['read']);
}

const BOOKING = 'run_0' + 'a'.repeat(25);
const observation = (output: string | null, truncated = false) => ({
  run: {
    run: 'run_0' + 'b'.repeat(25),
    device_reads: [{
      statement: {
        text: '在 bed-a/client0 上读“uname -sr”：设备输出 2 行',
        data: { label: 'bed-a/client0', line: 'uname -sr', has_output: output !== null, output, truncated, withheld: false },
      },
      qualifier: { epistemic: 'verified', provenance: 'observed', marks: ['target_reported', 'local_ops_not_excluded'], collected_at: '2026-01-02T03:04:05.000Z' },
    }],
  },
});

async function capture(run: () => Promise<number>) {
  const write = process.stdout.write.bind(process.stdout);
  const err = process.stderr.write.bind(process.stderr);
  let out = '', errors = '';
  process.stdout.write = ((chunk: string) => { out += chunk; return true; }) as typeof process.stdout.write;
  process.stderr.write = ((chunk: string) => { errors += chunk; return true; }) as typeof process.stderr.write;
  try {
    return { code: await run(), out, errors };
  } finally {
    process.stdout.write = write;
    process.stderr.write = err;
  }
}

const answering = (answer: ToolAnswer | Error, seen: Array<{ name: string; args: Record<string, unknown> }> = []) => (): CallTool => async (name, args) => {
  seen.push({ name, args });
  hostReadProjection(args);
  if (answer instanceof Error) throw answer;
  return answer;
};

test('host-read calls test-bed read action, creates host-reads directory with 0600 file, and never leaks token', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-'));
  const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  const line = 'uname -sr; which curl nghttp; ss -tlnp | grep "80\\|443" ; echo "a b" ; ip route get 192.0.2.1';
  const got = await capture(() => main(
    ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', ` ${line} `, '--out', 'host-reads/env-client0.txt', '--bed', 'bed-a'],
    async () => 'synthetic-token-1234',
    answering({ failed: false, text: '合成', envelope: observation('Linux 6.6\n/usr/bin/curl', true) }, seen),
    dir,
  ));
  assert.equal(got.code, 0, got.errors);
  assert.deepEqual(seen, [{
    name: 'start_run',
    args: {
      pack: 'test-bed',
      inputs: { inventory: { external: 'doc:doc:bed-topology' } },
      predecessor: BOOKING,
      parameters: { action: 'read', booking: BOOKING, device: 'client0', line, bed: 'bed-a' },
    },
  }]);
  const [head, ...rest] = got.out.split('\n');
  assert.deepEqual(rest, ['Linux 6.6', '/usr/bin/curl', ''], 'a short answer is printed as well');
  assert.deepEqual(JSON.parse(head!), {
    read: true,
    file: 'host-reads/env-client0.txt',
    host: 'client0',
    line,
    lines: 2,
    chars: 23,
    truncated: true,
  });
  const outPath = join(dir, 'host-reads', 'env-client0.txt');
  const kept = await readFile(outPath, 'utf8');
  assert.equal((await stat(outPath)).mode & 0o777, 0o600);
  assert.deepEqual(['client0', '"' + line + '"', '2026-01-02T03:04:05.000Z', 'cut'].filter((fact) => !kept.split('\n')[0]!.includes(fact)), [], kept);
  assert.ok(kept.endsWith('Linux 6.6\n/usr/bin/curl\n'));
  assert.equal(got.out.includes('synthetic-token-1234') || kept.includes('synthetic-token-1234'), false);
});

test('a long answer is kept in its file alone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-long-'));
  const got = await capture(() => main(
    ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'ss -tln', '--out', 'host-reads/ports.txt'],
    async () => 'synthetic-token-1234',
    answering({ failed: false, text: '合成', envelope: observation('x'.repeat(2_001)) }),
    dir,
  ));
  assert.deepEqual([got.code, (JSON.parse(got.out) as { chars: number }).chars], [0, 2_001], got.errors);
  assert.ok((await readFile(join(dir, 'host-reads', 'ports.txt'), 'utf8')).endsWith('x'.repeat(2_001) + '\n'));
});

// The writer of a plan runs this tool. It was told "the Hub returned no output of it" and had to find the reason in a file that the answer did not name.
test('a host that was not read leaves the words of the Hub where its output would have been, and tells the writer in English what was not read and why', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-why-')), said = '没有读设备：bed-a/client0：合成原因。下一步：合成下一步';
  const got = await capture(() => main(
    ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'host-reads/env-client0.txt'],
    async () => 'synthetic-token-1234',
    answering({ failed: false, text: said, envelope: { run: { device_reads: [{ statement: { text: said, data: { sent: false, missing_fact: 'bed-a/client0：合成原因', next_action: '合成下一步' } } }] } } }),
    dir,
  ));
  assert.deepEqual([got.code, JSON.parse(got.out)], [0, { read: false, why: '"uname -sr" was not read on test host client0: the Hub did not send it: "bed-a/client0：合成原因"' }], got.errors);
  assert.equal(await readFile(join(dir, 'host-reads', 'env-client0.txt.why'), 'utf8'), said + '\n');
  // Of 352 reads of one compile a Hub refused 40 for a backslash in quotes, and named every other reason.
  const fact = 'bed-a/client0：这一行不是一串完整的词（引号没有闭合、闭合引号后紧跟字符，或超过 2000 个字符或 320 个词）', older = await capture(() => main(
    ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'ss -tln | grep "80\\|443"', '--out', 'host-reads/ports.txt'],
    async () => 'synthetic-token-1234',
    answering({ failed: false, text: fact, envelope: { run: { device_reads: [{ statement: { text: fact, data: { sent: false, missing_fact: fact, next_action: '合成' } } }] } } }),
    dir,
  ));
  assert.match((JSON.parse(older.out) as { why: string }).why, /takes a backslash only before the quote or another backslash$/, older.errors);
  await assert.rejects(stat(join(dir, 'host-reads', 'env-client0.txt')));
});

test('a command that printed nothing was read: its file is there and says so', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-nothing-'));
  const got = await capture(() => main(
    ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'ss -tlnp | grep 8443', '--out', 'host-reads/port.txt'],
    async () => 'synthetic-token-1234',
    answering({ failed: false, text: '合成', envelope: observation(null) }),
    dir,
  ));
  assert.deepEqual([got.code, JSON.parse(got.out)], [0, { read: true, file: 'host-reads/port.txt', host: 'client0', line: 'ss -tlnp | grep 8443', lines: 0, chars: 0, truncated: false }], got.errors);
  const kept = (await readFile(join(dir, 'host-reads', 'port.txt'), 'utf8')).split('\n');
  assert.deepEqual([kept.length, kept[0]!.endsWith('The command printed nothing'), kept[2]], [3, true, '']);
  assert.equal(existsSync(join(dir, 'host-reads', 'port.txt.why')), false);
});

test('host-read refuses mutating commands and workspace escapes locally before any Hub call', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-bad-'));
  await mkdir(join(dir, 'existing-dir'), { recursive: true });
  await writeFile(join(dir, 'real.txt'), 'x\n');
  await symlink(join(dir, 'real.txt'), join(dir, 'link.txt'));
  const seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  const cases: Array<[string[], number, string]> = [
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'rm -rf /tmp/x', '--out', 'host-reads/a.txt'], 65, 'rm is not on the read-only list'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr > /tmp/x', '--out', 'host-reads/a.txt'], 65, 'only 2>&1 is allowed'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'echo "x" > /tmp/x', '--out', 'host-reads/a.txt'], 65, 'only 2>&1 is allowed'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', '../outside.txt'], 65, 'outside the working directory: ../outside.txt'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'existing-dir'], 65, '--out is a directory: existing-dir'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'link.txt'], 65, 'symbolic link: link.txt'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', 'nope', '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'host-reads/a.txt'], 65, 'not a run id: nope'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client\t0', '--line', 'uname -sr', '--out', 'host-reads/a.txt'], 65, '--host'],
    [['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', '.'], 65, 'instead of a file'],
    [['--hub', '%HUB_URL%', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'host-reads/a.txt'], 64, 'not an absolute URL'],
    [['--hub', 'ftp://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'host-reads/a.txt'], 64, 'ftp:'],
    [['--hub', 'https://hub.example.invalid/mcp', '--host', 'client0'], 64, 'required option --booking'],
  ];
  for (const [argv, code, says] of cases) {
    const got = await capture(() => main(argv, async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('ok') }, seen), dir));
    assert.equal(got.code, code, argv.join(' '));
    assert.match(got.errors, /^Invalid parameters: /); assertEnglish(got.errors); assert.ok(got.errors.includes(says), `${says} in ${got.errors}`);
  }
  assert.deepEqual(seen, []);
});

test('the refusal of a program names the list of the Python packages of the host where that was read, and is silent where the host could not be read', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-packages-'));
  const refusal = async (host: string, line: string): Promise<string> => (await capture(() => main(['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', host, '--line', line, '--out', 'host-reads/a.txt'], async () => 'synthetic-token-1234', answering({ failed: false, text: '合成', envelope: observation('ok') }, []), dir))).errors;
  await mkdir(join(dir, 'host-reads'), { recursive: true });
  await writeFile(join(dir, 'host-reads', 'python-client0.txt'), 'x\n');
  await writeFile(join(dir, 'host-reads', 'python-client1.txt.why'), 'x\n');
  assert.match(await refusal('client0', 'pip list'), /pip is not on the read-only list[^\n]* host-reads\/python-client0\.txt lists the packages of python3 on this host\./);
  assert.doesNotMatch(await refusal('client1', 'pip list'), /python-client1/);
  assert.doesNotMatch(await refusal('client0', 'uname -sr > /tmp/x'), /python-client0/, 'only a program that is not on the list may have been run for that');
});

test('a writer whose read has no token is told so in English, and nothing is sent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-token-')), seen: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const [token, says] of [['%HUB_TOKEN%', 'Permission denied: Circle holds no secret HUB_TOKEN'], ['', 'Invalid parameters: There is no token on standard input'], ['two words', 'Invalid parameters: There is no token on standard input']] as const) {
    const got = await capture(() => main(
      ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', 'host-reads/a.txt'],
      async () => token,
      answering({ failed: false, text: '合成', envelope: observation('ok') }, seen),
      dir,
    ));
    assert.deepEqual([got.code, got.out], [78, ''], token);
    assertEnglish(got.errors, token); assert.ok(got.errors.startsWith(says), got.errors);
  }
  assert.deepEqual(seen, []);
});

test('host-read reports Hub failures or timeouts as {read:false, why} with exit 0 and writes no file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-err-'));
  for (const [name, answer, pattern, reason] of [
    ['refused', { failed: true, text: '运行没有开出来', envelope: { errors: [{ code: 'test-bed.not_holder', message: '这台主机不是当前账户预订的', fix: '先预订' }] } }, /这台主机不是当前账户预订的/, 'the Hub refused the call: "这台主机不是当前账户预订的；下一步：先预订"'],
    ['timeout', new NotReady('Hub 45 秒内没有答复 start_run', undefined, undefined, 'the Hub did not answer within 45 seconds'), /^Hub 45 秒内没有答复 start_run/, 'the Hub did not answer within 45 seconds'],
  ] as Array<[string, ToolAnswer | Error, RegExp, string]>) {
    const rel = `host-reads/${name}.txt`;
    const got = await capture(() => main(
      ['--hub', 'https://hub.example.invalid/mcp', '--booking', BOOKING, '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -sr', '--out', rel],
      async () => 'synthetic-token-1234',
      answering(answer),
      dir,
    ));
    assert.equal(got.code, 0, name);
    const parsed = JSON.parse(got.out) as { read: boolean; why: string };
    assert.equal(parsed.read, false);
    assertEnglish(parsed.why, name); assert.equal(parsed.why, `"uname -sr" was not read on test host client0: ${reason}`);
    assert.match(await readFile(join(dir, `${rel}.why`), 'utf8'), pattern);
    assert.equal(existsSync(join(dir, rel)), false, name);
  }
});

test('a read waits two minutes for the Hub, or as long as --wait says', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'host-read-wait-')), waits: number[] = [];
  const args = ['--hub', 'http://127.0.0.1:1/mcp', '--booking', 'run_01bookingbookingbooking0', '--inventory', 'doc:doc:bed-topology', '--host', 'client0', '--line', 'uname -a', '--out', 'host-reads/a.txt'];
  const ask = (more: string[]) => main([...args, ...more], async () => 'synthetic-token', (_origin, _bearer, timeoutMs) => { waits.push(timeoutMs); return async () => { throw new NotReady('no answer'); }; }, dir);
  assert.equal(await ask([]), 0);
  assert.equal(await ask(['--wait', '540']), 0);
  assert.deepEqual(waits, [120_000, 540_000]);
  for (const wrong of ['0', '1801', '5m', '-3', '1.5']) assert.notEqual(await ask(['--wait', wrong]), 0, wrong);
  assert.equal(waits.length, 2, 'a wrong wait asks nothing');
});
