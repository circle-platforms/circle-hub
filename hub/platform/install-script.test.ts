// install.sh (decision 123) without touching the machine: its syntax under bash, and --dry-run plans for macOS and Linux
// on both architectures, which say every step and change nothing; refusals for other systems and architectures and for
// contradictory options. The real installation runs in .github/workflows/release.yml on a fresh runner. The helpers of
// tools/build-bundle.ts are checked here too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test, type TestContext } from 'node:test';
import { access, mkdir, mkdtemp, readFile, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUNDLED_NODE, hydratePostgresLinks, nodeTarball, npmTarget, shasumOf } from '../../tools/build-bundle.ts';
import { DEFAULT_ADMIN_NAME } from '../records/api.ts';
import { freePort } from './test-support.ts';

const SCRIPT = fileURLToPath(new URL('../../install.sh', import.meta.url));

/** Execute the installer's actual settings-to-bootstrap flow with a synthetic CLI, without machine setup or services. */
async function administratorFixture(t: TestContext) {
  const dir=await mkdtemp(join(tmpdir(),'circle-hub-install-admin-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const source=await readFile(SCRIPT,'utf8');
  const functions=source.split('# BEGIN administrator bootstrap\n')[1]?.split('# END administrator bootstrap')[0];
  assert.ok(functions,'the isolated bootstrap functions exist');
  const start=source.indexOf('\nSETTINGS="${DATA}/config/platform.json"'),end=source.indexOf('\nsay "安装命令 circle-hub');
  assert.ok(start>0&&end>start);const main=source.slice(start,end);
  const cli=join(dir,'synthetic-cli.mjs'), calls=join(dir,'calls.jsonl');
  await mkdir(join(dir,'config'));await writeFile(join(dir,'config','platform.json'),'{}');
  await mkdir(join(dir,'current'));await writeFile(join(dir,'current','release.json'),'{}');
  await writeFile(join(dir,'users.json'),'[]');
  // On Linux the bundle's Node sits in the service account's private data root: only as_hub may run it.
  const node=join(dir,'service-node');
  await writeFile(node,`#!/bin/sh\n[ "$SYNTHETIC_AS_SERVICE" = 1 ] || { echo "$0: Permission denied" >&2; exit 126; }\nexec "${process.execPath}" "$@"\n`,{mode:0o755});
  await writeFile(cli,`import {readFileSync,writeFileSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
const root=process.env.CIRCLE_HUB_DATA_DIR, args=process.argv.slice(2);
if((args[0]==='key'||args[0]==='tls')&&args[1]==='status')process.exit(0);
if(args.join(' ')==='user list --json'){
  if(process.env.SYNTHETIC_QUERY_ERROR==='1')process.exit(1);
  process.stdout.write(process.env.SYNTHETIC_BAD_LIST==='1'?'invalid':readFileSync(join(root,'users.json'),'utf8'));
}else if(args[0]==='init-admin'&&args[2]==='--password-stdin'){
  const input=readFileSync(0,'utf8');appendFileSync(join(root,'calls.jsonl'),JSON.stringify({args,input})+'\\n');
  if(process.env.SYNTHETIC_INIT_ERROR==='1')process.exit(1);
  writeFileSync(join(root,'users.json'),JSON.stringify([{name:args[1],role:'admin'}]));
  console.log('管理员已创建');
}else process.exit(2);
`);
  return {dir,calls,run:(options:{name?:string;stdin?:boolean;input?:string;interactive?:boolean;tty?:string;env?:NodeJS.ProcessEnv;after?:string}={})=>{
    const script=`set -euo pipefail\n${functions}
say() { printf '%s\\n' "$*"; }
fail() { printf '错误：%s\\n' "$*" >&2; exit 1; }
as_hub() { SYNTHETIC_AS_SERVICE=1 "$@"; }
hub() { as_hub "$NODE" "$SETUP_HUB" "$@"; }
run_as_hub() { as_hub "$@"; }
commit_in() { printf 'synthetic-current'; }
${options.tty!==undefined?`HUB_INSTALL_TTY='${options.tty}'`:`installer_has_terminal() { return ${options.interactive?0:1}; }`}
${options.interactive&&options.tty===undefined?'installer_prompt_admin() { HUB_INSTALL_ADMIN_NAME="synthetic-prompt-admin"; HUB_INSTALL_ADMIN_PASSWORD="synthetic-prompt-password"; }':''}
${main}
${options.after??''}`;
    const result=spawnSync('bash',['-c',script],{encoding:'utf8',timeout:10_000,input:options.input??'',env:{
      PATH:process.env.PATH,DATA:dir,BUNDLE:dir,NODE:node,SETUP_HUB:cli,DRY_RUN:'0',HUB_INSTALL_ADMIN_NAME:options.name??'',
      RUNTIME:dir,BUNDLE_DIR_NAME:'synthetic-bundle',HUB_INSTALL_BUNDLE_COMMIT:'a'.repeat(40),
      HUB_INSTALL_PASSWORD_STDIN:options.stdin?'1':'0',...options.env}});
    return {code:result.status??-1,out:result.stdout,err:result.stderr};
  }};
}

test('administrator bootstrap retries after init-admin failed with settings already present and leaves existing accounts alone',async t=>{
  const f=await administratorFixture(t), password='synthetic-installer-password';
  const failed=f.run({name:'synthetic-admin',stdin:true,input:password+'\n',env:{SYNTHETIC_INIT_ERROR:'1'}});
  assert.equal(failed.code,1);assert.match(failed.err,/管理员初始化未完成.*circle-hub init-admin.*circle-hub setup-code/);
  await access(join(f.dir,'config','platform.json'));
  const retry=f.run({interactive:true});assert.equal(retry.code,0,retry.err);
  const calls=(await readFile(f.calls,'utf8')).trim().split('\n').map(line=>JSON.parse(line));
  assert.equal(calls.length,2);assert.deepEqual(calls[1],{args:['init-admin','synthetic-prompt-admin','--password-stdin'],input:'synthetic-prompt-password\n'});
  assert.ok(!JSON.stringify(calls[0].args).includes(password));assert.ok(!failed.out.includes(password));
  const existing=f.run({stdin:true,input:'synthetic-unused-password\n',after:'IFS= read -r remaining; printf "stdin-left=%s\\n" "$remaining"'});
  assert.equal(existing.code,0,existing.err);assert.match(existing.out,/stdin-left=synthetic-unused-password\n$/);
  assert.ok(!existing.out.includes('管理员已创建'));
  assert.equal((await readFile(f.calls,'utf8')).trim().split('\n').length,2,'an existing administrator is never reinitialized');
});

test('administrator bootstrap without a terminal names both recovery commands and supports an explicit username',async t=>{
  const f=await administratorFixture(t);
  const refused=f.run();assert.equal(refused.code,1);assert.match(refused.err,/没有终端.*--admin-user.*circle-hub init-admin.*circle-hub setup-code/);
  await assert.rejects(access(f.calls));
  const explicit=f.run({name:'synthetic-admin'});assert.equal(explicit.code,0,explicit.err);
  assert.deepEqual(JSON.parse((await readFile(f.calls,'utf8')).trim()),{args:['init-admin','synthetic-admin','--password-stdin'],input:'\n'});
});

test('the installer prompt offers the default administrator name, an empty answer takes it and --admin-user skips the prompt',async t=>{
  const source=await readFile(SCRIPT,'utf8');
  assert.match(source,new RegExp(`\\nHUB_INSTALL_DEFAULT_ADMIN_NAME=${DEFAULT_ADMIN_NAME}\\n`),'install.sh keeps the default of hub/records/api.ts');
  const cases:{answer:string|null;name:string}[]=[{answer:'',name:DEFAULT_ADMIN_NAME},{answer:'synthetic-typed-admin',name:'synthetic-typed-admin'},{answer:null,name:'synthetic-flag-admin'}];
  for(const {answer,name} of cases){
    const f=await administratorFixture(t),tty=join(f.dir,'synthetic-tty');
    // A scratch file stands in for the terminal: the prompts are appended to it, each read takes its first line.
    await writeFile(tty,answer===null?'':`${answer}\n`);
    const run=f.run({tty,stdin:true,input:'synthetic-installer-password\n',...(answer===null?{name}:{})});
    assert.equal(run.code,0,run.err);
    assert.deepEqual(JSON.parse((await readFile(f.calls,'utf8')).trim()),{args:['init-admin',name,'--password-stdin'],input:'synthetic-installer-password\n'});
    const shown=await readFile(tty,'utf8');
    if(answer===null)assert.equal(shown,'','an explicit --admin-user asks nothing');
    else assert.ok(shown.endsWith(`管理员用户名（默认 ${DEFAULT_ADMIN_NAME}，直接回车即用）：`),shown);
  }
});

test('administrator bootstrap refuses unreadable account listings instead of assuming there is no administrator',async t=>{
  const f=await administratorFixture(t);
  for(const env of [{SYNTHETIC_QUERY_ERROR:'1'},{SYNTHETIC_BAD_LIST:'1'}]){
    const refused=f.run({name:'synthetic-admin',env});assert.equal(refused.code,1);assert.match(refused.err,/管理员账户|管理员账户列表/);
    await assert.rejects(access(f.calls));
  }
});

function install(args: string[], os: string, arch = 'arm64', extra: NodeJS.ProcessEnv = {}): { code: number; out: string; err: string } {
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 60_000,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: join(tmpdir(), 'circle-hub-synthetic-home'), CIRCLE_HUB_INSTALL_OS: os, CIRCLE_HUB_INSTALL_ARCH: arch, CIRCLE_HUB_DATA_DIR: '/srv/synthetic-hub', ...extra },
  });
  return { code: result.status ?? -1, out: result.stdout, err: result.stderr };
}

test('install.sh is valid bash', () => {
  const result = spawnSync('bash', ['-n', SCRIPT], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('fresh installation plans username and password initialization without putting a password in argv', () => {
  const {code,out,err}=install(['--dry-run','--version','0.3.0','--admin-user','synthetic-admin','--password-stdin'],'Darwin');
  assert.equal(code,0,err);
  assert.match(out,new RegExp(`管理员用户名（默认 ${DEFAULT_ADMIN_NAME}）和可选密码`));
  assert.match(out,/标准输入.*init-admin --password-stdin/);
  assert.doesNotMatch(out,/设置码（24 小时内有效）/);
});

test('a macOS dry run plans init with HTTPS, key, tls and a bundle deploy with the bundled Node, and changes nothing', () => {
  const { code, out, err } = install(['--dry-run', '--version', '0.3.0'], 'Darwin');
  assert.equal(code, 0, err);
  assert.match(out, /circle-hub-0\.3\.0-darwin-arm64\.tar\.gz/);
  assert.match(out, /releases\/download\/v0\.3\.0\/SHA256SUMS/);
  assert.match(out, /init --environment production --port 7420 --https-port 7443/);
  assert.match(out, /key init/);
  assert.match(out, /tls init/);
  assert.match(out, /deploy --bundle \/srv\/synthetic-hub\/runtime\/bundles\/circle-hub-0\.3\.0-darwin-arm64-<commit> --node \/srv\/synthetic-hub\/runtime\/bundles\/circle-hub-0\.3\.0-darwin-arm64-<commit>\/node\/bin\/node/);
  assert.match(out, /https:\/\/127\.0\.0\.1:7443\/console\//);
  assert.match(out, /首次在浏览器打开和首次在 Circle 连接各确认一次即可.*无需手动导入证书、无需重启.*circle-hub tls status/);
  assert.doesNotMatch(out, /证书颁发机构：/);
  assert.doesNotMatch(out, /部署定义样例：/);
  assert.doesNotMatch(out, /下一步：circle-hub apply/);
  assert.doesNotMatch(out, /useradd|apparmor_parser/, 'no Linux step on macOS');
});

test('a Linux dry run plans the service account, lingering, the sandbox tools, the AppArmor policy and an internal HTTPS address', () => {
  const { code, out, err } = install(['--dry-run', '--version', '0.3.0', '--https-host', '192.0.2.20', '--hostname', 'hub.example'], 'Linux', 'x86_64');
  assert.equal(code, 0, err);
  assert.match(out, /circle-hub-0\.3\.0-linux-x64\.tar\.gz/);
  assert.match(out, /useradd --system --home-dir \/var\/lib\/circle-hub/);
  assert.match(out, /loginctl enable-linger circle-hub/);
  assert.match(out, /apparmor_parser -r/);
  assert.match(out, /CIRCLE_HUB_ALLOWED_HOSTS=192\.0\.2\.20,hub\.example/);
  assert.match(out, /--https-port 7443 --https-host 192\.0\.2\.20/);
  assert.match(out, /https:\/\/192\.0\.2\.20:7443\/console\//);
  assert.match(out, /首次在浏览器打开和首次在 Circle 连接各确认一次即可/, 'the closing words say what to expect of the certificate on an internal address too');
  assert.doesNotMatch(out, /部署定义样例：/);
  assert.doesNotMatch(out, /下一步：circle-hub apply/);
});

test('git archive of the commit includes the quickstart deployment definition the installer may print', async () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const example = fileURLToPath(new URL('../../docs/examples/quickstart-deployment.json', import.meta.url));
  assert.equal(JSON.parse(await readFile(example, 'utf8')).schema, 'deployment@2');
  const listed = spawnSync('git', ['-C', root, 'ls-files', '--', 'docs/examples/quickstart-deployment.json'], { encoding: 'utf8' });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.trim(), 'docs/examples/quickstart-deployment.json');
  const archived = spawnSync('git', ['-C', root, 'archive', '--format=tar', 'HEAD', '--', 'docs/examples/quickstart-deployment.json'], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 });
  assert.equal(archived.status, 0, String(archived.stderr ?? ''));
  const names = spawnSync('tar', ['-tf', '-'], { input: archived.stdout, encoding: 'utf8' });
  assert.equal(names.status, 0, names.stderr);
  assert.match(names.stdout, /(^|\/)docs\/examples\/quickstart-deployment\.json$/m);
  const source = await readFile(SCRIPT, 'utf8');
  assert.match(source, /QUICKSTART_DEFINITION="\$\{DATA\}\/current\/docs\/examples\/quickstart-deployment\.json"/);
  assert.match(source, /QUICKSTART_APPLY="\$\{DATA\}\/quickstart-first-apply\.json"/);
  assert.match(source, /QUICKSTART_PACK_DIR="\$\{DATA\}\/current\/packs\/workflow\/test-bed"/);
  assert.match(source, /HUB_INSTALL_ADMIN_CREATED\}" = 1 \] && as_hub test -f "\$\{QUICKSTART_DEFINITION\}" && as_hub test -d "\$\{QUICKSTART_PACK_DIR\}"/);
  assert.match(source, /下一步：circle-hub apply \\"\$\{QUICKSTART_APPLY\}\\"/);
  assert.doesNotMatch(source, /先改样例里的 user/);
  assert.ok(source.indexOf('把 ${WRAPPER_DIR} 加进 PATH') < source.indexOf('下一步：circle-hub apply'), 'PATH tip before apply tip');
});

test('other systems, other architectures and contradictory options are refused before anything happens', () => {
  for (const [os, arch, pattern] of [['FreeBSD', 'arm64', /只支持 macOS 和 Linux/], ['MINGW64_NT-10.0', 'x86_64', /只支持 macOS 和 Linux/], ['Linux', 'i686', /不支持的处理器架构/]] as const) {
    const { code, err } = install(['--dry-run', '--version', '0.3.0'], os, arch);
    assert.equal(code, 1);
    assert.match(err, pattern);
  }
  for (const [args, pattern] of [
    [['--hostname', 'hub.example'], /--hostname 要和 --https-host 一起用/],
    [['--https-host', '127.0.0.1'], /内网 IP/],
    [['--port', '7443'], /不能相同/],
    [['--environment', 'staging'], /环境类别/],
    [['--frobnicate'], /不认识的选项/],
  ] as const) {
    const { code, err } = install(['--dry-run', '--version', '0.3.0', ...args], 'Darwin');
    assert.equal(code, 1, args.join(' '));
    assert.match(err, pattern);
  }
});

test('CIRCLE_HUB_LIBPQ_BIN names PostgreSQL 18 client tools installed elsewhere; another major version or a relative path is refused', async (t) => {
  const clientTools = async (major: number): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'circle-hub-libpq-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    for (const tool of ['pg_dump', 'pg_restore']) await writeFile(join(dir, tool), `#!/bin/sh\necho '${tool} (PostgreSQL) ${major}.6'\n`, { mode: 0o755 });
    return dir;
  };
  const pg18 = await clientTools(18);
  for (const [os, arch] of [['Darwin', 'arm64'], ['Linux', 'x86_64']] as const) {
    const { code, out, err } = install(['--dry-run', '--version', '0.3.0'], os, arch, { CIRCLE_HUB_LIBPQ_BIN: pg18 });
    assert.equal(code, 0, err);
    const deploy = out.split('\n').find((line) => line.includes(' deploy --bundle '));
    assert.ok(deploy?.includes(`env CIRCLE_HUB_LIBPQ_BIN=${pg18} `), deploy);
    assert.doesNotMatch(out, /brew install libpq|postgresql-client-18/, `${os}: the named tools are used, nothing is installed for them`);
  }
  for (const [dir, pattern] of [[await clientTools(17), /没有 PostgreSQL 18 的 pg_dump 和 pg_restore/], ['relative/bin', /要是绝对路径/]] as const) {
    const { code, err } = install(['--dry-run', '--version', '0.3.0'], 'Darwin', 'arm64', { CIRCLE_HUB_LIBPQ_BIN: dir });
    assert.equal(code, 1, dir);
    assert.match(err, pattern);
  }
});

test('the bundle build names the npm target, the Node tarball and its listed SHA-256', () => {
  assert.deepEqual(npmTarget('linux-arm64'), { os: 'linux', cpu: 'arm64' });
  assert.deepEqual(npmTarget('darwin-x64'), { os: 'darwin', cpu: 'x64' });
  assert.equal(nodeTarball('v24.21.0', 'darwin-arm64'), 'node-v24.21.0-darwin-arm64.tar.gz');
  assert.match(BUNDLED_NODE, /^v24\./);
  const list = `${'a'.repeat(64)}  node-v24.21.0-darwin-arm64.tar.gz\n${'b'.repeat(64)}  node-v24.21.0-linux-x64.tar.gz\n`;
  assert.equal(shasumOf(list, 'node-v24.21.0-linux-x64.tar.gz'), 'b'.repeat(64));
  assert.equal(shasumOf(list, 'node-v24.21.0-linux-arm64.tar.gz'), null);
});

test('the PostgreSQL library links are made when npm skipped the postinstall, kept when right, refused when wrong', async (t) => {
  const app = await mkdtemp(join(tmpdir(), 'circle-hub-hydrate-'));
  t.after(() => rm(app, { recursive: true, force: true }));
  const lib = join(app, 'node_modules', '@embedded-postgres', 'linux-x64', 'native', 'lib');
  await mkdir(lib, { recursive: true });
  await writeFile(join(lib, 'libz.so.1.3.1'), 'synthetic');
  await writeFile(join(lib, '..', 'pg-symlinks.json'), JSON.stringify([{ source: 'native/lib/libz.so.1.3.1', target: 'native/lib/libz.so.1' }, { source: 'native/lib/libz.so.1.3.1', target: 'native/lib/libz.so' }]));
  assert.equal(await hydratePostgresLinks(app, 'linux-x64'), 2);
  assert.equal(await readlink(join(lib, 'libz.so.1')), 'libz.so.1.3.1');
  assert.equal(await hydratePostgresLinks(app, 'linux-x64'), 0, 'links that are already right stay');
  await rm(join(lib, 'libz.so'));
  await symlink('elsewhere', join(lib, 'libz.so'));
  await assert.rejects(hydratePostgresLinks(app, 'linux-x64'), /应为 libz\.so\.1\.3\.1/);
});

async function listenPort(t: TestContext, wildcard = false): Promise<number> {
  const server: Server = createServer();
  await new Promise<void>((resolve) => (wildcard ? server.listen(0, resolve) : server.listen(0, '127.0.0.1', resolve)));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return address.port;
}

// The probe reads this machine's own sockets with this system's own tools (lsof and the BSD nc on macOS, /proc/net on Linux),
// so the script is told the system it really runs on: a Darwin run on a Linux machine has neither tool and finds every port
// free. On a Linux machine that has a Hub installed the installer would upgrade it and ask for sudo, so the probe is not run.
const HOST_SYSTEM: [string, string] = process.platform === 'darwin' ? ['Darwin', 'arm64'] : ['Linux', 'x86_64'];
const hubInstalledHere = process.platform === 'linux' && spawnSync('id', ['circle-hub']).status === 0;

test('fresh installation probes occupied HTTP and HTTPS ports before downloading bundles or installing dependencies', { skip: hubInstalledHere && 'this machine has a circle-hub account: the installer would upgrade that Hub' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'circle-hub-install-ports-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const busyHttp = await listenPort(t);
  const busyHttps = await listenPort(t, true);
  const idlePort = await freePort();
  assert.notEqual(busyHttp, busyHttps);
  assert.notEqual(busyHttps, idlePort);

  const missingBundle = join(dir, 'nonexistent-bundle.tar.gz');
  const httpBlocked = install(['--port', String(busyHttp), '--https-port', String(idlePort), '--bundle', missingBundle], ...HOST_SYSTEM, { CIRCLE_HUB_DATA_DIR: dir });
  assert.equal(httpBlocked.code, 1);
  assert.match(httpBlocked.err, new RegExp(`127\\.0\\.0\\.1:${busyHttp}.*--port.*--https-port.*CIRCLE_HUB_DATA_DIR`), 'fails at preflight before checking --bundle');
  assert.doesNotMatch(httpBlocked.err, /没有这个发布包/);

  const httpsLoopbackBlocked = install(['--port', String(idlePort), '--https-port', String(busyHttps), '--bundle', missingBundle], ...HOST_SYSTEM, { CIRCLE_HUB_DATA_DIR: dir });
  assert.equal(httpsLoopbackBlocked.code, 1);
  assert.match(httpsLoopbackBlocked.err, new RegExp(`127\\.0\\.0\\.1:${busyHttps}`));
  assert.doesNotMatch(httpsLoopbackBlocked.err, /没有这个发布包/);

  const bothBlocked = install(['--port', String(busyHttp), '--https-port', String(busyHttps), '--https-host', '192.0.2.20', '--bundle', missingBundle], ...HOST_SYSTEM, { CIRCLE_HUB_DATA_DIR: dir });
  assert.equal(bothBlocked.code, 1);
  assert.match(bothBlocked.err, new RegExp(`127\\.0\\.0\\.1:${busyHttp}`), 'HTTP port reported');
  assert.match(bothBlocked.err, new RegExp(`192\\.0\\.2\\.20:${busyHttps}`), 'HTTPS port reported');
});

test('rerunning install.sh with an existing platform.json announces in-place upgrade and port-change instructions without failing on its own listening ports', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'circle-hub-install-existing-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'config'), { recursive: true });
  await writeFile(join(dir, 'config', 'platform.json'), '{}');
  const busyPort = await listenPort(t);
  const otherPort = await freePort();
  const missingBundle = join(dir, 'nonexistent-bundle.tar.gz');

  const upgrade = install(['--port', String(busyPort), '--https-port', String(otherPort), '--bundle', missingBundle], 'Darwin', 'arm64', { CIRCLE_HUB_DATA_DIR: dir });
  assert.equal(upgrade.code, 1, 'stops only later when reading the synthetic nonexistent --bundle');
  assert.match(upgrade.out, /检测到已有 Hub 部署.*原地升级.*不覆盖已有数据/);
  assert.match(upgrade.out, /如需更改端口或内网地址.*platform\.json.*circle-hub service install/);
  assert.match(upgrade.err, /没有这个发布包/, 'proceeded past preflight without failing on the existing instance listening port');
});

test('dry-run mentions checking existing deployment and port occupancy for fresh installs', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'circle-hub-install-dryrun-preflight-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { code, out, err } = install(['--dry-run', '--version', '0.3.0', '--https-host', '192.0.2.20'], 'Linux', 'x86_64');
  assert.equal(code, 0, err);
  assert.match(out, /将检查是否已有部署.*platform\.json.*探测端口 127\.0\.0\.1:7420、192\.0\.2\.20:7443/);

  const macDry = install(['--dry-run', '--version', '0.3.0'], 'Darwin', 'arm64', { CIRCLE_HUB_DATA_DIR: dir });
  assert.equal(macDry.code, 0, macDry.err);
  assert.match(macDry.out, /将检查是否已有部署/);
});
