// Story step 02, installing the Hub on a server, as acceptance tests of the target effects (the owner's page, one case per
// test; every test name starts with its case number).
//
//   S02-1  the server is Windows            S02-2  a port is taken, or the machine already has a Hub
//   S02-4  the certificate of an internal address is "not trusted"
//   S02-5  a new version comes out while someone is compiling
//
// install.sh is run for real, with stand-ins for every command that would download or install anything, on a scratch home and
// data directory (support/s02-04/installer.ts); the upgrade runs the deploy flow of hub/platform against an in-memory host. No Hub is
// opened. The password that was lost (S02-3) is tested in step-03-members.test.ts. Synthetic data only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brief } from './support/s02-04/browser.ts';
import { THIS_MACHINE, freePort, openInstallSandbox, realRunUnavailable, takePort } from './support/s02-04/installer.ts';
import { COMPILE_OF_MEMBER_A, COMPILE_OF_MEMBER_B, NEW_RELEASE, OLD_RELEASE, UpgradeHost, errorText, inOrder, upgrade } from './support/s02-04/upgrade-host.ts';

/** A hang is caught by the test's own timeout: every test here runs the installer or a deploy flow. */
const SLOW = { timeout: 240_000 } as const;

const mentions = (text: string, port: number): boolean => new RegExp(`(?<![0-9])${port}(?![0-9])`).test(text);
/** The option written on its own, not as the tail of a longer one (--port is not --https-port). */
const option = (name: string): RegExp => new RegExp(`(?<![\\w-])--${name}(?![\\w-])`);

// ---------------------------------------------------------------------------------------------------------------- S02-1

const WINDOWS = ['MINGW64_NT-10.0-22631', 'MSYS_NT-10.0-19045', 'CYGWIN_NT-10.0-19045', 'Windows_NT'];

test('S02-1 服务器是 Windows：安装前就说明只支持 macOS 和 Linux，什么也没有下载或安装', SLOW, async (t) => {
  const box = await openInstallSandbox(t);
  const before = await box.footprint();
  for (const name of WINDOWS) {
    for (const mode of [[], ['--dry-run']]) {
      const what = `${name} ${mode.join(' ')}`.trim();
      const run = box.run(['--version', '0.3.0', ...mode], { os: name });
      assert.notEqual(run.code, 0, `${what}: 安装要以失败退出`);
      assert.match(run.text, /只支持 macOS 和 Linux/, `${what}: 要说明只支持 macOS 和 Linux`);
      assert.doesNotMatch(run.out, /^(下载 |将下载：|解开发布包|初始化数据目录和数据库|将执行：|将以数据目录的账户执行：)/m, `${what}: 一开头就停下，没有列出安装步骤`);
    }
  }
  assert.deepEqual(await box.attempts(), [], '没有开始下载，也没有安装或改动任何服务');
  assert.deepEqual(await box.footprint(), before, '这台机器的主目录和数据目录里没有留下任何东西');
});

// ---------------------------------------------------------------------------------------------------------------- S02-2

test('S02-2 全新安装而 HTTP 端口被别的程序占用：下载和安装之前就停下，点名端口，给出换端口的办法', { ...SLOW, skip: realRunUnavailable() }, async (t) => {
  const box = await openInstallSandbox(t);
  const busy = await takePort();
  t.after(() => busy.close());
  const before = await box.footprint();
  const run = box.run(['--version', '0.3.0', '--port', String(busy.port), '--https-port', String(await freePort())]);
  assert.deepEqual(await box.attempts(), [], '端口被占用时，下载和安装都不该开始');
  assert.notEqual(run.code, 0, '安装要以失败退出');
  assert.ok(mentions(run.text, busy.port), `输出要点名被占用的端口 ${busy.port}：\n${brief(run.text)}`);
  assert.match(run.text, option('port'), `输出要给出换端口的办法（--port）：\n${brief(run.text)}`);
  assert.deepEqual(await box.footprint(), before, '停下之前没有在这台机器上留下任何东西');
});

test('S02-2 全新安装而 HTTPS 端口被别的程序占用：下载和安装之前就停下，点名端口，给出换端口的办法', { ...SLOW, skip: realRunUnavailable() }, async (t) => {
  const box = await openInstallSandbox(t);
  const busy = await takePort();
  t.after(() => busy.close());
  const before = await box.footprint();
  const run = box.run(['--version', '0.3.0', '--port', String(await freePort()), '--https-port', String(busy.port)]);
  assert.deepEqual(await box.attempts(), [], '端口被占用时，下载和安装都不该开始');
  assert.notEqual(run.code, 0, '安装要以失败退出');
  assert.ok(mentions(run.text, busy.port), `输出要点名被占用的端口 ${busy.port}：\n${brief(run.text)}`);
  assert.match(run.text, option('https-port'), `输出要给出换端口的办法（--https-port）：\n${brief(run.text)}`);
  assert.deepEqual(await box.footprint(), before, '停下之前没有在这台机器上留下任何东西');
});

test('S02-2 这台机器已经装过：预演的输出说明这次是在原来的基础上升级', SLOW, async (t) => {
  const box = await openInstallSandbox(t);
  await box.markInstalled();
  const run = box.run(['--version', '0.3.0', '--dry-run'], { os: 'Darwin' });
  assert.equal(run.code, 0, brief(run.text));
  assert.match(run.text, /升级/, `输出要说明这是升级：\n${brief(run.text)}`);
  assert.match(run.text, /原来|已有|现有|已经安装|已安装|沿用/, `输出要说明是在已有的部署上升级：\n${brief(run.text)}`);
  assert.deepEqual(await box.attempts(), [], '预演不下载也不安装');
});

test('S02-2 这台机器已经装过：自己占着的端口不算冲突，不拒绝，照样往下按升级走', { ...SLOW, skip: THIS_MACHINE === 'Darwin' ? false : '只有 macOS 的数据目录可以在测试里指定；Linux 上的已安装状态在服务账户自己的数据目录里，测试不能去造' }, async (t) => {
  const box = await openInstallSandbox(t);
  await box.markInstalled();
  const own = await takePort();
  t.after(() => own.close());
  const run = box.run(['--version', '0.3.0', '--port', String(own.port)], { os: 'Darwin' });
  assert.doesNotMatch(run.text, /占用/, `已有部署自己占着的端口不是冲突：\n${brief(run.text)}`);
  assert.match(run.text, /升级/, `输出要说明这是升级：\n${brief(run.text)}`);
  assert.ok((await box.attempts()).some((line) => line.startsWith('curl ')), '安装没有被端口挡住，往下去取新版本');
});

// ---------------------------------------------------------------------------------------------------------------- S02-4

test('S02-4 内网地址用加密连接：安装结束时就说明浏览器会提示证书不受信任，第一次打开网页和第一次用 Circle 连接各确认一次', SLOW, async (t) => {
  const box = await openInstallSandbox(t);
  for (const os of ['Darwin', 'Linux']) {
    const run = box.run(['--version', '0.3.0', '--dry-run', '--https-host', '192.0.2.20'], { os });
    assert.equal(run.code, 0, `${os}: ${brief(run.text)}`);
    assert.match(run.out, /证书/, `${os}: 要提到证书`);
    assert.match(run.out, /确认一次/, `${os}: 要说明各确认一次：\n${brief(run.out)}`);
    assert.match(run.out, /浏览器/, `${os}: 要说明第一次在浏览器里打开要确认`);
    assert.match(run.out, /Circle/, `${os}: 要说明第一次用 Circle 连接要确认`);
  }
});

// ---------------------------------------------------------------------------------------------------------------- S02-5
// The upgrade is the deploy flow of hub/platform. The host below stands for the service, the database and the compiles that
// are running; `activeCompiles` and `note` are the names the deploy flow's host uses for asking about compiles and for
// speaking to the person running the upgrade (support/s02-04/upgrade-host.ts).

test('S02-5 升级时有人正在编译：先说明有哪些编译在进行，编译没结束就不停服务（等它结束，或者拒绝）', { timeout: 60_000 }, async () => {
  const host = new UpgradeHost({ compiles: [COMPILE_OF_MEMBER_A], endsAfterAsks: 3 });
  const { report, error } = await upgrade(host);
  assert.equal(host.stoppedWhileCompiling, false, '服务不能在编译还在跑的时候被停掉');
  const said = `${host.toldBeforeStop ?? host.told()}\n${errorText(error)}`;
  assert.ok(said.includes(COMPILE_OF_MEMBER_A.run ?? ''), `升级要先说明正在进行的编译（运行 ${COMPILE_OF_MEMBER_A.run}）：\n${said}`);
  if (report !== undefined) {
    assert.equal(report.release, NEW_RELEASE.id, '等到编译结束以后照常升级');
    assert.equal(host.current?.id, NEW_RELEASE.id);
    assert.equal(host.data, `data@${NEW_RELEASE.id}`);
  } else {
    assert.equal(host.current?.id, OLD_RELEASE.id, '拒绝时当前版本没动');
    assert.equal(host.loaded, true, '拒绝时服务还在运行');
    assert.equal(host.data, 'data@v1', '拒绝时数据没动');
  }
});

test('S02-5 编译一直不结束：升级不会停服务打断它，服务、数据和当前版本都不动，并说明是哪些编译', { timeout: 60_000 }, async () => {
  const host = new UpgradeHost({ compiles: [COMPILE_OF_MEMBER_A, COMPILE_OF_MEMBER_B], endsAfterAsks: null, interruptAfterAsks: 6 });
  const { report, error } = await upgrade(host);
  assert.equal(report, undefined, '编译还在跑，升级不能完成');
  assert.ok(error !== undefined);
  assert.equal(host.stoppedWhileCompiling, false, '服务不能在编译还在跑的时候被停掉');
  assert.deepEqual(host.calls.filter((call) => /^(stopService|unloadService|backup|migrate|switchCurrent|stopDatabase)/.test(call)), [], '没有开始停服务、备份或迁移');
  assert.equal(host.loaded, true);
  assert.equal(host.current?.id, OLD_RELEASE.id);
  assert.equal(host.data, 'data@v1');
  const said = `${host.told()}\n${errorText(error)}`;
  for (const compile of [COMPILE_OF_MEMBER_A, COMPILE_OF_MEMBER_B]) assert.ok(said.includes(compile.run ?? ''), `要说明正在进行的编译（运行 ${compile.run}）：\n${said}`);
});

test('S02-5 没有编译在进行：照常升级，升级前的数据先备份，迁到新版，服务用新版重新启动', { timeout: 60_000 }, async () => {
  const host = new UpgradeHost();
  const { report, error } = await upgrade(host);
  assert.equal(error, undefined, errorText(error));
  assert.ok(report !== undefined);
  assert.equal(report.release, NEW_RELEASE.id);
  assert.equal(report.previous, OLD_RELEASE.id);
  assert.equal(host.current?.id, NEW_RELEASE.id);
  assert.equal(host.loaded, true);
  assert.equal(host.data, `data@${NEW_RELEASE.id}`, '数据迁到了新版');
  assert.equal(host.backups.get(report.backup), 'data@v1', '升级前的数据保存在备份里');
  assert.ok(inOrder(host.calls, ['stopService', 'backup:', 'migrate:', 'startService:', 'waitHealthy:']), `步骤的顺序：${host.calls.join(' → ')}`);
});

test('S02-5 升级失败：退回上一版，升级前的数据回来，服务用上一版继续运行', { timeout: 60_000 }, async () => {
  const host = new UpgradeHost({ newReleaseUnhealthy: true });
  const { report, error } = await upgrade(host);
  assert.equal(report, undefined, '新版起不来，升级不算完成');
  assert.ok(error !== undefined);
  assert.equal(host.current?.id, OLD_RELEASE.id, '当前版本退回上一版');
  assert.equal(host.data, 'data@v1', '数据回到升级前');
  assert.equal(host.loaded, true, '服务在上一版上继续运行');
  assert.ok(host.calls.includes(`startService:${OLD_RELEASE.id}`));
});
