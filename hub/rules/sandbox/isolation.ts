// Command line of the sandboxed child: a CPU-time limit on POSIX (ulimit -t, a backstop if the Hub dies) and the parent's wall-clock limit on every platform, macOS sandbox-exec denying
// network, writes, forks, exec, signals and inspection of other processes, then Node under the permission model with read access
// to the bootstrap, the extracted pack and the declared dependencies only. Node 24's permission model does not restrict the
// network, so the operating-system layer is required unless a caller explicitly accepts running without it.
import { spawn } from 'node:child_process';
import { constants, existsSync, readFileSync, realpathSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DECLARED_DEPENDENCIES, LINUX_LABEL, LINUX_LABEL_UBUNTU26 } from './policy.ts';
import { AA_EXEC, BWRAP, LAUNCH_PROFILE, linuxBubblewrapArgs, linuxToolsPresent } from './linux.ts';

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
// Real paths: the permission model does not follow a symbolic link on the way to a granted file.
export const BOOTSTRAP = realpathSync(fileURLToPath(new URL('./bootstrap.ts', import.meta.url)));
const POLICY = realpathSync(fileURLToPath(new URL('./policy.ts', import.meta.url)));

/** Real path of the Node binary: sandbox-exec matches exec rules against the resolved path. */
export const NODE = realpathSync(process.execPath);

/** sandbox-exec profile (SBPL). Everything not listed stays allowed; the permission model restricts reads. */
export function sandboxProfile(): string {
  const literal = (path: string): string => JSON.stringify(path);
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny process-fork)',
    `(deny process-exec* (require-not (literal ${literal(NODE)})))`,
    '(deny signal (require-not (target self)))',
    '(deny process-info* (require-not (target self)))',
    '(deny file-write* (require-not (literal "/dev/null")))',
  ].join('');
}

/** A probe's answer. A lasting absence (another platform, no sandbox-exec) is kept; a failed run of the probe is retried. */
export type ProbeOutcome = { available: true } | { available: false; lasting: boolean; reason: string };

export interface IsolationProbe {
  available(): Promise<boolean>;
  /** Why the last probe failed, while no success is known; for SANDBOX_UNAVAILABLE details and the admin log. */
  lastFailure(): string | undefined;
}

/** Caches a success and a lasting absence; after a failed probe, answers false without probing again for `retryMs`. */
export function createIsolationProbe(options: { probe: () => Promise<ProbeOutcome>; retryMs: number; now?: () => number }): IsolationProbe {
  const now = options.now ?? Date.now;
  let settled: boolean | undefined;
  let pending: Promise<boolean> | undefined;
  let failedAt: number | undefined;
  let failure: string | undefined;
  return {
    available(): Promise<boolean> {
      if (settled !== undefined) return Promise.resolve(settled);
      if (pending) return pending;
      if (failedAt !== undefined && now() - failedAt < options.retryMs) return Promise.resolve(false);
      pending = options
        .probe()
        .catch((error: unknown): ProbeOutcome => ({ available: false, lasting: false, reason: error instanceof Error ? error.message : String(error) }))
        .then((outcome) => {
          pending = undefined;
          if (outcome.available) {
            settled = true;
            failure = undefined;
          } else {
            failure = outcome.reason;
            if (outcome.lasting) settled = false;
            else failedAt = now();
          }
          return outcome.available;
        });
      return pending;
    },
    lastFailure: () => failure,
  };
}

/** Trusted startup probe: temporary grants must actually be revocable before readiness can be cached. */
export const LINUX_PERMISSION_PROBE = `
if(typeof process.permission?.drop!=='function')process.exit(22);
try {
  if(!process.permission.has('child')||!process.permission.has('fs.write','/dev/null'))process.exit(23);
  process.permission.drop('child');process.permission.drop('fs.write');
  if(process.permission.has('child')||process.permission.has('fs.write','/dev/null'))process.exit(23);
} catch { process.exit(23); }
`;

/** Private startup diagnostics, not protocol or vocabulary codes. */
export function linuxProbeOutcome(code: number | null): ProbeOutcome {
  if (code === 0) return { available: true };
  return { available: false, lasting: false, reason: code === 22 ? 'node_permission_drop_missing' : code === 23 ? 'node_permission_drop_failed' : 'bubblewrap_apparmor_or_user_namespace_unavailable' };
}

/** Runs sandbox-exec with the real profile once. */
async function probeSandboxExec(): Promise<ProbeOutcome> {
  if (process.platform === 'linux') {
    if (!linuxToolsPresent()) return { available: false, lasting: false, reason: 'bubblewrap_or_apparmor_tools_missing' };
    let args: string[];
    try {
      const source = `if(typeof process.permission?.drop!=='function')process.exit(22);const fs=require('node:fs'),cp=require('node:child_process');const label=fs.readFileSync(3,'utf8').trim();fs.closeSync(3);if(label!==${JSON.stringify(LINUX_LABEL)}&&label!==${JSON.stringify(LINUX_LABEL_UBUNTU26)})process.exit(20);const child=cp.spawnSync(process.execPath,['-e','process.exit(0)']);if(child.error?.code!=='EACCES')process.exit(21);${LINUX_PERMISSION_PROBE}`;
      args = ['-p', LAUNCH_PROFILE, '--', BWRAP, ...linuxBubblewrapArgs(NODE, ['--permission', '--allow-child-process', '--allow-fs-write=/dev/null', '--no-warnings', '-e', source], [])];
    } catch {
      return { available: false, lasting: false, reason: 'linux_runtime_bindings_unavailable' };
    }
    return new Promise<ProbeOutcome>((resolve) => {
      const child = spawn(AA_EXEC, args, { stdio: 'ignore', env: { TZ: 'UTC' }, timeout: 5_000, killSignal: 'SIGKILL' });
      child.on('error', () => resolve({ available: false, lasting: false, reason: 'bubblewrap_or_apparmor_spawn_failed' }));
      child.on('exit', (code) => resolve(linuxProbeOutcome(code)));
    });
  }
  if (process.platform !== 'darwin') return { available: false, lasting: true, reason: 'platform' };
  try {
    await access(SANDBOX_EXEC, constants.X_OK);
  } catch {
    return { available: false, lasting: true, reason: 'no_sandbox_exec' };
  }
  return new Promise<ProbeOutcome>((resolve) => {
    const child = spawn(SANDBOX_EXEC, ['-p', sandboxProfile(), NODE, '-e', ''], { stdio: 'ignore', env: {} });
    child.on('error', (error) => resolve({ available: false, lasting: false, reason: `spawn_failed: ${(error as NodeJS.ErrnoException).code ?? error.message}` }));
    child.on('exit', (code, signal) =>
      resolve(code === 0 ? { available: true } : { available: false, lasting: false, reason: signal ? `signal ${signal}` : `exit ${code}` }),
    );
  });
}

/** How long a failed probe is believed before sandbox-exec is tried again. */
export const PROBE_RETRY_MS = 5_000;

const probe = createIsolationProbe({ probe: probeSandboxExec, retryMs: PROBE_RETRY_MS });

/** Whether sandbox-exec is present and can apply a profile here (it cannot inside some outer sandboxes). */
export function osIsolationAvailable(): Promise<boolean> {
  return probe.available();
}

/** Why the operating-system isolation is not available, when a probe failed. */
export function osIsolationFailure(): string | undefined {
  return probe.lastFailure();
}

/**
 * A failed probe in the operator's words, with what to do where the probe says it (issue 291: the reason stayed in the
 * error's detail and the message named four possible causes at once).
 */
export function isolationFailureText(reason: string | undefined, node: string = process.version): string {
  switch (reason) {
    case 'node_permission_drop_missing': return `运行 Hub 的 Node（${node}）在权限模型下没有 process.permission.drop；需要 Node 24 及以上，用安装包自带的 Node 运行服务和命令`;
    case 'node_permission_drop_failed': return `运行 Hub 的 Node（${node}）没有按要求收回子进程和写文件的权限`;
    case 'bubblewrap_or_apparmor_tools_missing': return '没有找到 bubblewrap 或 AppArmor 的工具';
    case 'bubblewrap_apparmor_or_user_namespace_unavailable': return 'bubblewrap、AppArmor 配置或用户命名空间不可用';
    case 'linux_runtime_bindings_unavailable': return '读不到 Node 运行库的路径，无法为隔离进程准备只读绑定';
    case 'bubblewrap_or_apparmor_spawn_failed': return '隔离进程无法启动';
    case 'platform': return '这个操作系统没有受支持的隔离方式';
    case 'no_sandbox_exec': return '这台机器上没有 sandbox-exec';
    case undefined: return '操作系统隔离不可用';
    default: return `操作系统隔离的探测没有通过（${reason}）`;
  }
}

export interface Dependency {
  name: string;
  /** Real path of the package directory. */
  dir: string;
  /** File URL inside the node_modules directory that holds the package, used as the parent when resolving it. */
  base: string;
}

let dependencyCache: { roots: Dependency[]; reads: string[] } | undefined;

/** Declared dependencies with the directories they need to read (their own dependencies, recursively). */
export function declaredDependencies(): { roots: Dependency[]; reads: string[] } {
  if (dependencyCache) return dependencyCache;
  const reads = new Set<string>();
  const find = (name: string, from: string): string | undefined => {
    for (let dir = from; ; dir = dirname(dir)) {
      const candidate = join(dir, 'node_modules', name);
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
      if (dirname(dir) === dir) return undefined;
    }
  };
  const visit = (dir: string): void => {
    if (reads.has(dir)) return;
    reads.add(dir);
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const found = find(name, dir);
      if (found) visit(found);
    }
  };
  const roots: Dependency[] = [];
  for (const name of DECLARED_DEPENDENCIES) {
    const dir = find(name, dirname(BOOTSTRAP));
    if (!dir) continue;
    visit(dir);
    const container = name.startsWith('@') ? dirname(dirname(dir)) : dirname(dir);
    // Resolve from container's parent so Node 24's permission model probes `<parent>/node_modules/<pkg>` (granted in `reads`) rather than `node_modules/node_modules/<pkg>`.
    roots.push({ name, dir, base: pathToFileURL(join(dirname(container), '__resolve__.js')).href });
  }
  dependencyCache = { roots, reads: [...reads].sort() };
  return dependencyCache;
}

export interface IsolatedCommand {
  command: string;
  args: string[];
  os: boolean;
}

/**
 * The full command line for one child. `entry` is the script Node runs (the bootstrap, or a probe in tests), `reads` the extra
 * paths it may read. The CPU limit is in seconds of processor time across all threads. `heapMb` is V8's heap limit: a backstop
 * set well above the resident limit the parent enforces, because V8 aborts on heap exhaustion (which leaves a crash report).
 */
export function isolatedCommand(options: { entry: string; reads: string[]; heapMb: number; cpuSeconds: number; os: boolean; probeDir?: string }): IsolatedCommand {
  const linuxProbe = options.os && process.platform === 'linux' && options.probeDir !== undefined;
  const node = [
    '--permission',
    // Only the trusted bootstrap receives these temporary grants; it must drop both before it loads a pack.
    ...(linuxProbe ? ['--allow-child-process', '--disable-warning=PERM0002', `--allow-fs-write=${options.probeDir}`] : []),
    ...[options.entry, POLICY, ...options.reads].map((path) => `--allow-fs-read=${path}`),
    `--max-old-space-size=${options.heapMb}`,
    '--disallow-code-generation-from-strings',
    '--no-addons',
    '--no-experimental-websocket',
    options.entry,
  ];
  const program = options.os
    ? process.platform === 'linux'
      ? [AA_EXEC, '-p', LAUNCH_PROFILE, '--', BWRAP, ...linuxBubblewrapArgs(NODE, node, [options.entry, POLICY, ...options.reads], linuxProbe ? [options.probeDir!] : [])]
      : [SANDBOX_EXEC, '-p', sandboxProfile(), NODE, ...node]
    : [NODE, ...node];
  if (!options.os && process.platform === 'win32') return { command: NODE, args: node, os: false };
  return {
    command: '/bin/sh',
    args: ['-c', 'ulimit -t "$1" || exit 70; shift; exec "$@"', 'sh', String(options.cpuSeconds), ...program],
    os: options.os,
  };
}
