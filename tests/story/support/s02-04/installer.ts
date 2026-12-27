// A scratch machine for install.sh: the script is run as a person runs it (bash, a restricted PATH, a scratch home and data
// directory), but every command that would download or install something, or change a service, is a stand-in that only writes
// down that it was called and fails. A run therefore shows what the installer tried to do without doing any of it, and an
// installer that goes past a refusal it should have made leaves a line in `attempts()`. No network is reached.
import '../../../../hub/testing/own-folder.ts';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';

export const INSTALL_SCRIPT = fileURLToPath(new URL('../../../../install.sh', import.meta.url));

/** The installer's own name for the operating system this machine really is, or null where the Hub is not supported at all. */
export const THIS_MACHINE: 'Darwin' | 'Linux' | null = process.platform === 'darwin' ? 'Darwin' : process.platform === 'linux' ? 'Linux' : null;

const STAND_INS = ['curl', 'wget', 'brew', 'apt-get', 'sudo', 'runuser', 'useradd', 'loginctl', 'systemctl', 'launchctl', 'apparmor_parser'] as const;

/**
 * Why the installer cannot be run for real (not as a dry run) on this machine in a test, or false. On Linux the data root is
 * the service account's own, under the system state directory, and the service manager must be systemd: a machine without
 * systemd, or one that already has a real Hub installed, is not a scratch machine.
 */
export function realRunUnavailable(): string | false {
  if (THIS_MACHINE === null) return '安装脚本只支持 macOS 和 Linux';
  if (THIS_MACHINE === 'Linux' && !existsSync('/run/systemd/system')) return '这台 Linux 没有运行 systemd：安装脚本在检查端口之前就会拒绝';
  if (THIS_MACHINE === 'Linux' && existsSync(join('/var', 'lib', 'circle-hub'))) return '这台 Linux 上已经有 Hub 的数据目录，不是一台干净的机器';
  return false;
}

export interface InstallRun {
  code: number;
  out: string;
  err: string;
  /** What the person at the terminal saw: standard output and standard error. */
  text: string;
}

export interface InstallSandbox {
  readonly dir: string;
  readonly home: string;
  /** The data directory of a macOS install (CIRCLE_HUB_DATA_DIR). */
  readonly data: string;
  /** Makes the machine look like one that has a Hub installed: the deployment settings and the current release record. */
  markInstalled(): Promise<void>;
  run(args: string[], options?: { os?: string; arch?: string; env?: Record<string, string> }): InstallRun;
  /** Every attempt of the installer to download or install something or to change a service, one line each. */
  attempts(): Promise<string[]>;
  /** Everything under the scratch home and data directory, as relative paths: unchanged means the installer wrote nothing. */
  footprint(): Promise<string[]>;
}

async function listing(root: string): Promise<string[]> {
  const names: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
      const path = join(directory, entry.name);
      names.push(relative(root, path));
      if (entry.isDirectory()) await walk(path);
    }
  };
  await walk(root);
  return names.sort();
}

export async function openInstallSandbox(t: TestContext): Promise<InstallSandbox> {
  const dir = await mkdtemp(join(tmpdir(), 'story-install-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stubs = join(dir, 'stand-ins');
  const home = join(dir, 'home');
  const data = join(dir, 'data');
  const scratchTmp = join(dir, 'tmp');
  const libpq = join(dir, 'libpq');
  const log = join(dir, 'attempts.log');
  for (const folder of [stubs, home, scratchTmp, libpq]) await mkdir(folder);
  for (const name of STAND_INS) {
    await writeFile(join(stubs, name), '#!/bin/sh\nprintf \'%s %s\\n\' "$(basename "$0")" "$*" >> "$STORY_ATTEMPT_LOG"\nexit 22\n', { mode: 0o755 });
  }
  // The backup tools of PostgreSQL 18 the installer looks for, so that it never reaches for a package manager to get them.
  for (const tool of ['pg_dump', 'pg_restore']) await writeFile(join(libpq, tool), `#!/bin/sh\necho '${tool} (PostgreSQL) 18.6'\n`, { mode: 0o755 });
  const sandbox: InstallSandbox = {
    dir,
    home,
    data,
    async markInstalled() {
      await mkdir(join(data, 'config'), { recursive: true });
      await mkdir(join(data, 'current'), { recursive: true });
      await writeFile(join(data, 'config', 'platform.json'), '{}\n');
      await writeFile(join(data, 'current', 'release.json'), `{"commit":"${'a'.repeat(40)}"}\n`);
    },
    run(args, options = {}) {
      const result = spawnSync('/bin/bash', [INSTALL_SCRIPT, ...args], {
        encoding: 'utf8',
        timeout: 60_000,
        env: {
          PATH: `${stubs}:/usr/bin:/bin:/usr/sbin:/sbin`,
          HOME: home,
          TMPDIR: scratchTmp,
          STORY_ATTEMPT_LOG: log,
          CIRCLE_HUB_INSTALL_OS: options.os ?? THIS_MACHINE ?? 'Linux',
          CIRCLE_HUB_INSTALL_ARCH: options.arch ?? 'arm64',
          CIRCLE_HUB_DATA_DIR: data,
          CIRCLE_HUB_LIBPQ_BIN: libpq,
          ...options.env,
        },
      });
      const out = result.stdout ?? '';
      const err = result.stderr ?? '';
      return { code: result.status ?? -1, out, err, text: `${out}${err}` };
    },
    async attempts() {
      return (await readFile(log, 'utf8').catch(() => '')).split('\n').filter((line) => line !== '');
    },
    async footprint() {
      return [...(await listing(home)).map((name) => `home/${name}`), ...(await listing(data)).map((name) => `data/${name}`), ...(await listing(scratchTmp)).map((name) => `tmp/${name}`)];
    },
  };
  return sandbox;
}

/** A program that is listening on a loopback port, so that the port is taken. */
export interface TakenPort {
  port: number;
  close(): Promise<void>;
}

export async function takePort(): Promise<TakenPort> {
  const server: Server = createServer((socket) => {
    socket.on('error', () => undefined);
    socket.end();
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { port: address.port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** A port nothing listens on now. */
export async function freePort(): Promise<number> {
  const taken = await takePort();
  const { port } = taken;
  await taken.close();
  return port;
}
