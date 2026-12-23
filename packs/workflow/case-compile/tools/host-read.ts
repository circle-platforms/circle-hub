import { realpathSync } from 'node:fs';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { readonlyLinuxProblem } from '../functions/readonly-linux.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { failCall, parseCliOptions } from '../functions/text.ts';
import { whyFile } from '../functions/device-read-lines.ts';
import { readDevice } from './device-read.ts';
import { hubTools, NotReady, type CallTool } from './open-compile.ts';
import { resolveCwdRoots, resolveInsideCwd } from './workspace-path.ts';

const USAGE = "host-read.ts --hub <MCP地址> --booking <test-bed 预订号> --inventory <doc:doc:名字> --host <测试主机名> --line <只读 Linux 命令> --out <host-reads/下相对路径> [--bed <测试环境名>]";
const READ_TIMEOUT_MS = 120_000;

export interface HostRead { read: true; file: string; host: string; line: string; lines: number; chars: number; truncated: boolean }
export interface NoHostRead { read: false; why: string }

export async function main(
  argv: string[],
  readToken: () => Promise<string> = readTokenFromStdin,
  tools: (origin: string, bearer: string) => CallTool = (origin, bearer) => hubTools(origin, bearer, READ_TIMEOUT_MS),
  cwd?: string,
): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, booking: true, inventory: true, host: true, line: true, out: true, bed: false }, USAGE) as Record<string, string>;
    if (!RUN_ID.test(args.booking)) failCall('invalid_parameters', '--booking 不是声明格式的运行编号', '写 test-bed 预订那次运行的编号后重试');
    const host = args.host.trim();
    if (!host || /[\u0000-\u001f\u007f]/.test(args.host)) failCall('invalid_parameters', '--host 必须是非空单行测试主机名', '写清单里的测试主机名后重试');
    const lineProblem = readonlyLinuxProblem(args.line);
    if (lineProblem !== null) failCall('invalid_parameters', lineProblem, '改写为白名单内的单行只读 Linux 命令后重试');
    const cwdRoots = resolveCwdRoots(cwd);
    const target = resolveInsideCwd(cwdRoots, args.out, '--out', '写工作目录下的相对路径（如 host-reads/env-clientc.txt）');
    if (target.relative === '.') failCall('invalid_parameters', '--out 必须指向工作目录下的具体文件路径', '写成如 host-reads/env-clientc.txt 后重试');
    let probePath = target.lexical;
    while (probePath !== cwdRoots.canonical && probePath !== cwdRoots.lexical) {
      const existing = await lstat(probePath).catch(() => null);
      if (existing?.isSymbolicLink()) failCall('invalid_parameters', `--out 路径 ${args.out} 不能包含符号链接`, '改用工作目录内的普通文件路径后重试');
      if (probePath === target.lexical && existing?.isDirectory()) failCall('invalid_parameters', `--out 路径 ${args.out} 是目录，必须写具体文件名`, '补充文件名（如 host-reads/env-clientc.txt）后重试');
      const parent = dirname(probePath);
      if (parent === probePath) break;
      probePath = parent;
    }
    const origin = parseHubOrigin(args.hub);
    const bearer = await requireBearerToken(readToken);
    const line = args.line.trim();
    let got: Awaited<ReturnType<typeof readDevice>>;
    try {
      got = await readDevice(tools(origin, bearer), {
        booking: args.booking,
        device: host,
        line,
        inventory: args.inventory,
        ...(args.bed ? { bed: args.bed } : {}),
      });
    } catch (error) {
      if (!(error instanceof NotReady)) throw error;
      got = error.message.split('\n')[0]!.replace(/[：:]\s*$/, '').slice(0, 300);
    }
    if (typeof got === 'string') {
      // The pipeline starts this read and does not wait for its answer: the reason stands where the output would have been.
      await mkdir(dirname(target.canonical), { recursive: true });
      await writeFile(whyFile(target.canonical), got + '\n', { mode: 0o600 });
      process.stdout.write(JSON.stringify({ read: false, why: got } satisfies NoHostRead) + '\n');
      return SYSEXITS.EX_OK;
    }
    await mkdir(dirname(target.canonical), { recursive: true });
    const head = `# Read-only output of host ${host} for "${line}"${got.observed ? ` (read ${got.observed})` : ''}. The host reports it itself; local actions on it are not ruled out${got.truncated ? '. The output was too long and is cut' : ''}\n# It shows the tools, ports and services of the host as they are. It does not take the place of a test result.\n`;
    await writeFile(target.canonical, head + got.output + (got.output.endsWith('\n') ? '' : '\n'), { mode: 0o600 });
    process.stdout.write(
      JSON.stringify({
        read: true,
        file: args.out,
        host,
        line,
        lines: got.output.split('\n').length,
        chars: got.output.length,
        truncated: got.truncated,
      } satisfies HostRead) + '\n',
    );
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(formatClientCallError(error) + '\n');
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
