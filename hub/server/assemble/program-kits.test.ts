import '../../testing/own-folder.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { ProgramDownloads, alteredFile, bootstrapScript, handleProgramKit, loadProgramKits, programCommand, programKitLabel, programKitTarget, type ProgramKit } from './program-kits.ts';

const sha = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** A kit directory with two files and its manifest; the callback edits the manifest before it is written. */
async function kitIn(root: string, id: string, change: (manifest: Record<string, unknown>) => void = () => undefined): Promise<string> {
  const directory = join(root, id);
  await mkdir(directory, { recursive: true });
  const script = '#!/bin/bash\necho "RECEIPT {}"\n';
  const payload = 'synthetic payload';
  await writeFile(join(directory, 'install.sh'), script);
  await writeFile(join(directory, 'payload.bin'), payload);
  const manifest: Record<string, unknown> = {
    schema: 'program-kit@1',
    id,
    title: '合成验证程序',
    script: 'install.sh',
    files: [{ name: 'install.sh', sha256: sha(script), size: Buffer.byteLength(script) }, { name: 'payload.bin', sha256: sha(payload), size: Buffer.byteLength(payload) }],
    executor: { schema: 'executor@1', environment: 'test' },
  };
  change(manifest);
  await writeFile(join(directory, 'kit.json'), JSON.stringify(manifest));
  return directory;
}

async function scratch(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'program-kits-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('a kit is its manifest and its files; what cannot be used is named to the operator and left out', async (t) => {
  const root = await scratch(t);
  await kitIn(root, 'good');
  await kitIn(root, 'other-id', (manifest) => { manifest.id = 'another'; });
  await kitIn(root, 'no-script', (manifest) => { manifest.script = 'absent.sh'; });
  await kitIn(root, 'short-file', (manifest) => { (manifest.files as Array<{ size: number }>)[1]!.size += 1; });
  await kitIn(root, 'extra-member', (manifest) => { manifest.command = 'rm -rf /'; });
  await mkdir(join(root, 'empty'));
  await mkdir(join(root, 'Not_A_Kit'));
  await mkdir(join(root, 'not-json'));
  await writeFile(join(root, 'not-json', 'kit.json'), '{');
  // A link to a kit elsewhere is not followed, and a file beside the kits is no kit: both are said.
  const outside = await scratch(t);
  await kitIn(outside, 'linked-kit');
  await symlink(join(outside, 'linked-kit'), join(root, 'linked-kit'));
  await writeFile(join(root, 'notes.txt'), 'x');
  const { kits, problems } = await loadProgramKits(root);
  assert.deepEqual(kits.map((kit) => kit.id), ['good']);
  assert.equal(kits[0]!.directory, join(root, 'good'));
  // What a jump host is handed decides the content of a kit: the same files under another title are the same content, and a file with
  // another digest is another content under the same id.
  const [retitled, refilled] = [await scratch(t), await scratch(t)];
  await kitIn(retitled, 'good', (manifest) => { manifest.title = '换了名字的合成验证程序'; });
  await kitIn(refilled, 'good', (manifest) => { (manifest.files as Array<{ sha256: string }>)[1]!.sha256 = sha('another payload'); });
  assert.match(kits[0]!.content, /^[0-9a-f]{64}$/);
  assert.equal((await loadProgramKits(retitled)).kits[0]!.content, kits[0]!.content);
  assert.notEqual((await loadProgramKits(refilled)).kits[0]!.content, kits[0]!.content);
  assert.equal(problems.length, 9);
  for (const name of ['other-id', 'no-script', 'short-file', 'extra-member', 'empty', 'Not_A_Kit', 'not-json', 'linked-kit', 'notes.txt']) assert.ok(problems.some((line) => line.startsWith(name + ':')), name);
  assert.ok(!problems.join('\n').includes('rm -rf'), 'a problem names where the manifest is wrong, never what it holds');
});

test('a kit may carry further definitions of the same program, each proving something else; two that prove the same thing, or one that names no proof, make the kit unusable (decision 223)', async (t) => {
  const root = await scratch(t);
  const proving = (workflow: string, requirement: string) => ({ schema: 'executor@1', environment: 'test', proof: { package: workflow, requirement } });
  await kitIn(root, 'two-workflows', (manifest) => { manifest.executor = proving('synthetic-compile', 'verified'); manifest.also = [proving('synthetic-install', 'installed')]; });
  await kitIn(root, 'same-twice', (manifest) => { manifest.executor = proving('synthetic-compile', 'verified'); manifest.also = [proving('synthetic-compile', 'verified')]; });
  await kitIn(root, 'first-unnamed', (manifest) => { manifest.also = [proving('synthetic-install', 'installed')]; });
  await kitIn(root, 'further-unnamed', (manifest) => { manifest.executor = proving('synthetic-compile', 'verified'); manifest.also = [{ schema: 'executor@1', environment: 'test' }]; });
  const { kits, problems } = await loadProgramKits(root);
  assert.deepEqual(kits.map((kit) => [kit.id, kit.also?.length]), [['two-workflows', 1]]);
  assert.deepEqual(problems, ['first-unnamed', 'further-unnamed', 'same-twice'].map((name) => name + ': kit.json does not fit program-kit@1 at /also'));
});

test('no directory of kits is no kit, not an error', async (t) => {
  const root = await scratch(t);
  assert.deepEqual(await loadProgramKits(join(root, 'absent')), { kits: [], problems: [] });
});

test('a file that is a link is no file of a kit', async (t) => {
  const root = await scratch(t);
  const directory = await kitIn(root, 'linked');
  await rm(join(directory, 'payload.bin'));
  const outside = await scratch(t);
  await writeFile(join(outside, 'elsewhere'), 'synthetic payload');
  await symlink(join(outside, 'elsewhere'), join(directory, 'payload.bin'));
  const { kits, problems } = await loadProgramKits(root);
  assert.equal(kits.length, 0);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /^linked: the file payload\.bin/);
});

test('a file whose bytes changed after the manifest was written is found before anything is handed out', async (t) => {
  const root = await scratch(t);
  const directory = await kitIn(root, 'kit');
  const [kit] = (await loadProgramKits(root)).kits;
  assert.equal(await alteredFile(kit!), null);
  await writeFile(join(directory, 'payload.bin'), 'synthetic payloae');
  assert.equal(await alteredFile(kit!), 'payload.bin');
});

const kitOf = async (t: TestContext): Promise<ProgramKit> => {
  const root = await scratch(t);
  await kitIn(root, 'kit');
  return (await loadProgramKits(root)).kits[0]!;
};

test('a grant is found by its code until it expires, and an environment has one at a time', async (t) => {
  const kit = await kitOf(t);
  let now = Date.parse('2026-12-02T00:00:00.000Z');
  const downloads = new ProgramDownloads({ now: () => new Date(now), ttlMs: 60_000 });
  const first = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: { PROGRAM_ENVIRONMENT: 'bed-a' } });
  assert.match(first.code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(downloads.find(first.code), first);
  assert.equal(downloads.of('bed-a'), first);
  assert.equal(downloads.find('not-a-code'), null);
  const second = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: {} });
  assert.notEqual(second.code, first.code);
  assert.equal(downloads.find(first.code), null, 'the earlier command of the environment stops working');
  const other = downloads.open({ kit, environment: 'bed-b', owner: 'usr_b', origin: 'http://192.0.2.1:7420', facts: {} });
  assert.equal(downloads.find(second.code), second);
  now += 60_000;
  assert.equal(downloads.find(second.code), null);
  assert.equal(downloads.of('bed-a'), null);
  assert.equal(downloads.find(other.code), null);
});

test('the command and the script quote what they are given, so that no value of an environment is read as shell', async (t) => {
  const kit = await kitOf(t);
  const downloads = new ProgramDownloads({ now: () => new Date('2026-12-02T00:00:00.000Z') });
  const hostile = "x'; touch /tmp/owned; echo '";
  const grant = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: { PROGRAM_ENVIRONMENT: 'bed-a', PROGRAM_DEVICES: JSON.stringify([{ name: hostile }]) } });
  const script = bootstrapScript(grant);
  const command = programCommand(grant);
  assert.ok(command.startsWith('S="$(curl -fsSk \'http://192.0.2.1:7420/program-kits/' + grant.code + '/bootstrap.sh\')" && '), command);
  assert.ok(command.includes("= '" + sha(script) + "' ]"), 'the command carries the digest of the script it runs');
  assert.ok(command.endsWith('&& bash -c "$S"'));
  assert.ok(!script.endsWith('\n'), 'the script ends without a newline, as the command reads it');
  assert.ok(script.includes("fetch 'install.sh' '" + kit.files[0]!.sha256 + "'"));
  assert.ok(script.includes("fetch 'payload.bin' '" + kit.files[1]!.sha256 + "'"));
  assert.ok(script.includes("export PROGRAM_ENVIRONMENT='bed-a'"));
  assert.ok(script.includes('exec bash "$D/"\'install.sh\' install'));
  // The hostile value stays inside single quotes: every quote in it is closed, escaped and opened again.
  const line = script.split('\n').find((one) => one.startsWith('export PROGRAM_DEVICES='))!;
  assert.ok(line.includes("'\\''"), line);
  assert.equal(line.replaceAll("'\\''", '').split("'").length - 1, 2, 'exactly the opening and the closing quote remain');
});

async function served(t: TestContext, downloads: ProgramDownloads | undefined): Promise<string> {
  const server: Server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    assert.ok(programKitTarget(pathname));
    void handleProgramKit(request, response, pathname, downloads);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
}

test('the jump host fetches the script and the files of its grant by the code, and nothing else', async (t) => {
  const kit = await kitOf(t);
  let now = Date.parse('2026-12-02T00:00:00.000Z');
  const downloads = new ProgramDownloads({ now: () => new Date(now), ttlMs: 60_000 });
  const base = await served(t, downloads);
  const grant = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: base, facts: { PROGRAM_ENVIRONMENT: 'bed-a' } });
  const at = base + '/program-kits/' + grant.code;
  assert.equal((await fetch(at + '/bootstrap.sh', { method: 'HEAD' })).status, 200);
  assert.deepEqual(grant.fetchedFrom, [], 'asking for the head of the script is not fetching it');
  const script = await fetch(at + '/bootstrap.sh');
  assert.equal(script.status, 200);
  assert.equal(await script.text(), bootstrapScript(grant));
  assert.deepEqual(grant.fetchedFrom, ['127.0.0.1'], 'the Hub keeps where the script was fetched from');
  const file = await fetch(at + '/files/payload.bin');
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-length'), String(kit.files[1]!.size));
  assert.equal(sha(new Uint8Array(await file.arrayBuffer())), kit.files[1]!.sha256);
  assert.equal((await fetch(at + '/files/payload.bin', { method: 'HEAD' })).status, 200);
  // The manifest, a file the manifest does not list, a path out of the directory, another method, another code: none is served.
  for (const path of ['/files/kit.json', '/files/absent', '/files/..%2Fkit.json', '/files/payload.bin/extra', '/kit.json', '']) {
    const response = await fetch(at + path);
    assert.equal(response.status, 404, path);
    await response.arrayBuffer();
  }
  assert.equal((await fetch(at + '/bootstrap.sh', { method: 'POST', body: 'x' })).status, 405);
  assert.equal((await fetch(base + '/program-kits/' + 'A'.repeat(43) + '/bootstrap.sh')).status, 404);
  now += 60_000;
  const late = await fetch(at + '/bootstrap.sh');
  assert.equal(late.status, 404);
  assert.match(await late.text(), /has expired/);
});

test('a Hub that hosts no component serves no kit', async (t) => {
  const base = await served(t, undefined);
  assert.equal((await fetch(base + '/program-kits/' + 'A'.repeat(43) + '/bootstrap.sh')).status, 404);
});

test('only a new grant makes room among valid ones, and looking a grant up evicts none', async (t) => {
  const kit = await kitOf(t);
  const downloads = new ProgramDownloads({ now: () => new Date('2026-12-02T00:00:00.000Z') });
  const first = downloads.open({ kit, environment: 'bed-0', owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: {} });
  for (let at = 1; at < 256; at++) downloads.open({ kit, environment: 'bed-' + at, owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: {} });
  assert.equal(downloads.of('bed-0'), first, 'the first of 256 valid grants is still there after a look-up');
  assert.equal(downloads.find(first.code), first);
  downloads.open({ kit, environment: 'bed-256', owner: 'usr_a', origin: 'http://192.0.2.1:7420', facts: {} });
  assert.equal(downloads.find(first.code), null, 'the 257th takes the place of the oldest');
});

test('a file of a kit that cannot be served is said to the operator without the code, and the jump host is answered as for an unknown code', async (t) => {
  const root = await scratch(t);
  const directory = await kitIn(root, 'kit');
  const kit = (await loadProgramKits(root)).kits[0]!;
  const downloads = new ProgramDownloads();
  const lines: string[] = [];
  const server: Server = createServer((request, response) => void handleProgramKit(request, response, new URL(request.url ?? '/', 'http://127.0.0.1').pathname, downloads, (line) => lines.push(line)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const grant = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: base, facts: {} });
  await rm(join(directory, 'payload.bin'));
  const response = await fetch(base + '/program-kits/' + grant.code + '/files/payload.bin');
  assert.equal(response.status, 404);
  await response.arrayBuffer();
  assert.equal(lines.length, 1);
  assert.match(lines[0]!, /payload\.bin 读不到/);
  assert.ok(!lines[0]!.includes(grant.code));
});

const has = (tool: string): boolean => spawnSync('sh', ['-c', 'command -v ' + tool], { stdio: 'ignore' }).status === 0;
const shellTools = has('bash') && has('curl') && has('sha256sum');

test('the command runs the kit\'s script with the facts of the environment, and runs nothing when the script it received is not the one the Hub made', { skip: shellTools ? false : 'needs bash, curl and sha256sum (a jump host has them; macOS has no sha256sum)' }, async (t) => {
  const root = await scratch(t);
  const directory = join(root, 'kit');
  await mkdir(directory);
  const script = '#!/bin/bash\nprintf \'RECEIPT {"environment":"%s","host":"%s","kit":"%s"}\\n\' "$PROGRAM_ENVIRONMENT" "$PROGRAM_HOST" "$(ls "$PROGRAM_KIT" | tr "\\n" ",")"\n';
  await writeFile(join(directory, 'install.sh'), script);
  await writeFile(join(directory, 'kit.json'), JSON.stringify({ schema: 'program-kit@1', id: 'kit', title: '合成验证程序', script: 'install.sh', files: [{ name: 'install.sh', sha256: sha(script), size: Buffer.byteLength(script) }], executor: {} }));
  const kit = (await loadProgramKits(root)).kits[0]!;
  const downloads = new ProgramDownloads();
  const base = await served(t, downloads);
  const home = await scratch(t);
  const grant = downloads.open({ kit, environment: 'bed-a', owner: 'usr_a', origin: base, facts: { PROGRAM_ENVIRONMENT: 'bed-a', PROGRAM_HOST: '192.0.2.7' } });
  // Not a synchronous call: the server the command fetches from runs in this process.
  const run = (command: string) => new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    execFile('bash', ['-c', command], { env: { PATH: process.env.PATH ?? '', HOME: home }, encoding: 'utf8' }, (error, stdout, stderr) => resolve({ status: error === null ? 0 : typeof error.code === 'number' ? error.code : null, stdout, stderr }));
  });
  const done = await run(programCommand(grant));
  assert.equal(done.status, 0, done.stderr);
  assert.equal(done.stdout.trim().split('\n').at(-1), 'RECEIPT {"environment":"bed-a","host":"192.0.2.7","kit":"install.sh,"}');
  assert.equal(await readFile(join(home, '.cache', 'circle-hub-program-kits', 'kit', 'install.sh'), 'utf8'), script);
  // The same command with another digest in it: what arrives is not what the command names, and nothing runs.
  const altered = await run(programCommand(grant).replace(/= '[0-9a-f]{64}' \]/, "= '" + '0'.repeat(64) + "' ]"));
  assert.notEqual(altered.status, 0);
  assert.ok(!altered.stdout.includes('RECEIPT'));
  assert.match(altered.stdout, /STOP: the install script was not fetched from the Hub, or has another digest than the Hub gave/);
});

// ---------------------------------------------------------------- the script, run as a jump host runs it

/** The command, run by bash as the account of the jump host, under a home of its own; what it printed and how it ended. */
function onJumpHost(command: string, home: string): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    child.once('close', (status) => resolve({ status, stdout, stderr }));
  });
}

test('the script fetches the files, checks each against the digest the Hub named, runs the script of the kit with the facts, keeps what it fetched for the account alone, and stops on a file that is not the one named and on a command that has expired', { skip: shellTools ? false : 'needs bash, curl and sha256sum (a jump host has them; macOS has no sha256sum)' }, async (t) => {
  const root = await scratch(t);
  const home = await scratch(t);
  const directory = join(root, 'kit');
  await mkdir(directory);
  // The script of the kit prints what it was given: the facts, the directory the files are in, and the line a successful installation ends with.
  const script = '#!/bin/bash\nset -eu\necho "for $PROGRAM_ENVIRONMENT on $PROGRAM_HOST"\necho "key digest $PROGRAM_KEY_SHA256"\necho "devices $PROGRAM_DEVICES"\necho "payload $(cat "$PROGRAM_KIT/payload.bin")"\necho \'RECEIPT {"ok":true}\'\n';
  const payload = "synthetic payload with a ' quote";
  await writeFile(join(directory, 'install.sh'), script);
  await writeFile(join(directory, 'payload.bin'), payload);
  await writeFile(join(directory, 'kit.json'), JSON.stringify({
    schema: 'program-kit@1', id: 'kit', title: '合成验证程序', script: 'install.sh',
    files: [{ name: 'install.sh', sha256: sha(script), size: Buffer.byteLength(script) }, { name: 'payload.bin', sha256: sha(payload), size: Buffer.byteLength(payload) }],
    executor: {},
  }));
  const [kit] = (await loadProgramKits(root)).kits;
  let now = Date.parse('2026-12-02T00:00:00.000Z');
  const downloads = new ProgramDownloads({ now: () => new Date(now), ttlMs: 60_000 });
  const fetched: string[] = [];
  const server: Server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    fetched.push(pathname.split('/').slice(3).join('/'));
    void handleProgramKit(request, response, pathname, downloads);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const grant = downloads.open({ kit: kit!, environment: 'bed-a', owner: 'usr_a', origin, facts: { PROGRAM_ENVIRONMENT: 'bed-a', PROGRAM_HOST: '192.0.2.50', PROGRAM_KEY_SHA256: sha('a key'), PROGRAM_DEVICES: JSON.stringify([{ name: "it's", type: null }]) } });
  const command = programCommand(grant);
  const cached = join(home, '.cache', 'circle-hub-program-kits', 'kit');

  // The first run: the script and both files are fetched, the script of the kit runs with the facts as they were written, and what it printed ends with the receipt.
  const first = await onJumpHost(command, home);
  assert.equal(first.status, 0, first.stdout + first.stderr);
  assert.deepEqual(first.stdout.trimEnd().split('\n'), ['for bed-a on 192.0.2.50', 'key digest ' + sha('a key'), 'devices [{"name":"it\'s","type":null}]', 'payload ' + payload, 'RECEIPT {"ok":true}']);
  assert.deepEqual(fetched, ['bootstrap.sh', 'files/install.sh', 'files/payload.bin']);
  assert.deepEqual(grant.fetchedFrom, ['127.0.0.1'], 'the Hub saw it fetched');
  assert.deepEqual((await readdir(cached)).sort(), ['install.sh', 'payload.bin'], 'no half-fetched file is left');
  assert.equal(await readFile(join(cached, 'payload.bin'), 'utf8'), payload);
  for (const name of ['', 'install.sh', 'payload.bin']) assert.equal((await stat(join(cached, name))).mode & 0o077, 0, 'what is kept is the account\'s alone: ' + name);

  // The same command again, while it lives: the files that are there and are the ones named are not fetched again.
  fetched.length = 0;
  const second = await onJumpHost(command, home);
  assert.equal(second.status, 0, second.stdout + second.stderr);
  assert.deepEqual(fetched, ['bootstrap.sh']);

  // A file that is no longer the one the manifest names (the same size): the script stops with its own words, runs nothing of the kit, and keeps nothing of the file.
  await rm(cached, { recursive: true });
  await writeFile(join(directory, 'payload.bin'), payload.replace('payload', 'payloae'));
  const tampered = await onJumpHost(command, home);
  assert.equal(tampered.status, 3);
  assert.equal(tampered.stdout, 'STOP: the file payload.bin has another digest than the Hub gave, and was not used\n');
  assert.deepEqual(await readdir(cached), ['install.sh'], 'the file that was not the one named is not kept, and the kit was not run');

  // The command of an environment whose time has run out fetches nothing and runs nothing, and says why.
  await rm(cached, { recursive: true });
  now += 60_000;
  fetched.length = 0;
  const late = await onJumpHost(command, home);
  assert.notEqual(late.status, 0);
  assert.doesNotMatch(late.stdout, /for bed-a|RECEIPT/);
  assert.match(late.stdout, /^STOP: the install script was not fetched from the Hub, or has another digest than the Hub gave/);
  assert.match(late.stderr, /404/);
  assert.deepEqual(fetched, ['bootstrap.sh']);
  await assert.rejects(readdir(cached), /ENOENT/);
});

test('what a log line may hold of a request for a kit is its path without the code, which is a credential', () => {
  const code = 'A'.repeat(43);
  assert.equal(programKitLabel('/program-kits/' + code + '/bootstrap.sh'), '/program-kits/…/bootstrap.sh');
  assert.equal(programKitLabel('/program-kits/' + code + '/files/payload.bin'), '/program-kits/…/files/payload.bin');
  assert.equal(programKitLabel('/program-kits/' + code), '/program-kits/…');
  // What follows the code is cut, so that a long path is no long line.
  const long = programKitLabel('/program-kits/' + code + '/files/' + 'x'.repeat(500));
  assert.ok(long.startsWith('/program-kits/…/files/xxx') && long.length < 200 && !long.includes(code), long.length + '');
});
