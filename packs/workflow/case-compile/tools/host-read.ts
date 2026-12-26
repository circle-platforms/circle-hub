import { existsSync, realpathSync } from 'node:fs';
import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { parseHubOrigin } from '../functions/client-cli.ts';
import { readonlyLinuxRefusal } from '../functions/readonly-linux.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { englishCallError, failCall, parseCliOptions } from '../functions/text.ts';
import { HOST_READS_DIRECTORY, readFileName, whyFile, wordsProblem } from '../functions/device-read-lines.ts';
import { bodyOf, headOf, notReadText, readDevice, sizeOf, waitMs } from './device-read.ts';
import { hubTools, type CallTool } from './open-compile.ts';
import { resolveCwdRoots, resolveInsideCwd } from './workspace-path.ts';

// Only the writer of a plan reads what this tool prints: the pipeline starts it too and reads the files alone.
const USAGE = "host-read.ts --hub <MCP address> --booking <run id of the test-bed booking> --inventory <doc:doc:name> --host <test host> --line <read-only Linux command> --out <path under host-reads/> [--bed <test environment>] [--wait <seconds>]";

/** An answer up to this length is printed as well. A writer opened the file of 10 of its 16 reads in a call of its own; of 184 reads of one compile half had at most 88 characters and 173 at most 2,000. */
const SHOWN_CHARS = 2_000;
export interface HostRead { read: true; file: string; host: string; line: string; lines: number; chars: number; truncated: boolean }
export interface NoHostRead { read: false; why: string }

export async function main(
  argv: string[],
  readToken: () => Promise<string> = readTokenFromStdin,
  tools: (origin: string, bearer: string, timeoutMs: number) => CallTool = hubTools,
  cwd?: string,
): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, booking: true, inventory: true, host: true, line: true, out: true, bed: false, wait: false }, USAGE) as Record<string, string>;
    if (!RUN_ID.test(args.booking)) failCall('invalid_parameters', `--booking is not a run id: ${args.booking}`, 'Give the id of the run that booked the test environment');
    const host = args.host.trim();
    if (!host || /[\u0000-\u001f\u007f]/.test(args.host)) failCall('invalid_parameters', '--host is empty or holds a control character', 'Give the name of a test host as the inventory has it');
    const refused = readonlyLinuxRefusal(args.line), cwdRoots = resolveCwdRoots(cwd), packages = join(HOST_READS_DIRECTORY, readFileName(`python-${host}`));
    // The refusal named this file also of a host that could not be read: it was said 7 times, and there was none.
    if (refused !== null) failCall('invalid_parameters', `--line is refused: ${refused.english}${refused.program !== undefined && existsSync(join(cwdRoots.canonical, packages)) ? ` ${packages} lists the packages of python3 on this host.` : ''}`, 'Write one line of read-only Linux commands from the list');
    const words = wordsProblem(args.line.trim());
    if (words !== null) failCall('invalid_parameters', `--line is refused: ${words}`, 'Write one line that the Hub can read as words');
    const target = resolveInsideCwd(cwdRoots, args.out, '--out', 'for example host-reads/17-routes.txt');
    if (target.relative === '.') failCall('invalid_parameters', '--out names the working directory itself instead of a file in it', 'Give the path of a file, for example host-reads/17-routes.txt');
    let probePath = target.lexical;
    while (probePath !== cwdRoots.canonical && probePath !== cwdRoots.lexical) {
      const existing = await lstat(probePath).catch(() => null);
      if (existing?.isSymbolicLink()) failCall('invalid_parameters', `The path --out has a symbolic link: ${args.out}`, 'Give the path of a regular file inside the working directory');
      if (probePath === target.lexical && existing?.isDirectory()) failCall('invalid_parameters', `--out is a directory: ${args.out}`, 'Add the name of a file, for example host-reads/17-routes.txt');
      const parent = dirname(probePath);
      if (parent === probePath) break;
      probePath = parent;
    }
    const origin = parseHubOrigin(args.hub), timeoutMs = waitMs(args.wait);
    const bearer = await requireBearerToken(readToken);
    const line = args.line.trim();
    const got = await readDevice(tools(origin, bearer, timeoutMs), { booking: args.booking, device: host, line, inventory: args.inventory, ...(args.bed ? { bed: args.bed } : {}) });
    await mkdir(dirname(target.canonical), { recursive: true });
    if ('why' in got) {
      // The words of the Hub stand where the output would have been, for the people who run the bed.
      await writeFile(whyFile(target.canonical), got.why + '\n', { mode: 0o600 });
      process.stdout.write(JSON.stringify({ read: false, why: notReadText(`test host ${host}`, line, got) } satisfies NoHostRead) + '\n');
      return SYSEXITS.EX_OK;
    }
    const head = `${headOf(got, `Read-only output of host ${host} for "${line}"`, 'host')}# It shows the tools, ports and services of the host as they are. It does not take the place of a test result.\n`;
    await writeFile(target.canonical, head + bodyOf(got), { mode: 0o600 });
    process.stdout.write(JSON.stringify({ read: true, file: args.out, host, line, ...sizeOf(got) } satisfies HostRead) + '\n' + (got.output.length <= SHOWN_CHARS ? bodyOf(got) : ''));
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(englishCallError(error) + '\n');
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  process.exitCode = await main(process.argv.slice(2));
}
