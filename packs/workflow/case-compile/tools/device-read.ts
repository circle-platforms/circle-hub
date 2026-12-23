import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { failCall, isRecord, parseCliOptions } from '../functions/text.ts';
import { whyFile } from '../functions/device-read-lines.ts';
import { hubTools, NotReady, refusalWords, type CallTool } from './open-compile.ts';

const USAGE = "device-read.ts --hub <MCP地址> --booking <test-bed 预订号> --device <设备名> --line <只读命令> --inventory <doc:doc:名字> --out <新文件> [--bed <测试环境名>] [--wait <seconds>]";
const READ_TIMEOUT_S = 120, READ_TIMEOUT_MOST_S = 1800;

/** How long a read waits for the answer of the Hub: two minutes, or what --wait says. */
export function waitMs(value: string | undefined): number {
  if (value === undefined) return READ_TIMEOUT_S * 1000;
  const seconds = /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 0;
  if (seconds < 1 || seconds > READ_TIMEOUT_MOST_S) failCall('invalid_parameters', `--wait is not a whole number of seconds from 1 to ${READ_TIMEOUT_MOST_S}: ${value.slice(0, 40)}`, 'Correct it or leave it out');
  return seconds * 1000;
}

export interface DeviceRead { read: true; file: string; line: string; device: string; lines: number; chars: number; truncated: boolean }
/** compile-flow.js runs this tool and puts `why`, the words of the Hub, into what people read; `english` says the same event to a model that runs it. */
export interface NoDeviceRead { read: false; why: string; english: string }
/** What a model is told of a read that brought no output: what was asked, and that it was not read. The reason lies in whyFile, for the people who run the bed. */
export const notReadText = (on: string, line: string): string => `"${line}" was not read on ${on}: the Hub returned no output of it`;

export function readClaim(envelope: Record<string, unknown> | null): { output: string; truncated: boolean; observed: string | null } | string {
  const run = isRecord(envelope) && isRecord(envelope.run) ? envelope.run : null;
  const claims = run && Array.isArray(run.device_reads) ? run.device_reads.filter(isRecord) : [];
  for (const claim of claims) {
    const statement = isRecord(claim.statement) ? claim.statement : {}, data = isRecord(statement.data) ? statement.data : {};
    const qualifier = isRecord(claim.qualifier) ? claim.qualifier : {};
    if (typeof data.output === 'string') return { output: data.output, truncated: data.truncated === true, observed: typeof qualifier.collected_at === 'string' ? qualifier.collected_at : null };
  }
  const said = claims.map((claim) => (isRecord(claim.statement) && typeof claim.statement.text === 'string' ? claim.statement.text : '')).filter(Boolean).join('；');
  return said || 'Hub 的答复里没有这条命令的设备输出';
}

export async function readDevice(call: CallTool, options: { booking: string; device: string; line: string; inventory: string; bed?: string }): Promise<{ output: string; truncated: boolean; observed: string | null } | string> {
  const answer = await call('start_run', { pack: 'test-bed', inputs: { inventory: { external: options.inventory } }, predecessor: options.booking, parameters: { action: 'read', booking: options.booking, device: options.device, line: options.line, ...(options.bed ? { bed: options.bed } : {}) } });
  if (answer.failed) return refusalWords(answer).slice(0, 300);
  return readClaim(answer.envelope);
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, tools: (origin: string, bearer: string, timeoutMs: number) => CallTool = hubTools): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, booking: true, device: true, line: true, out: true, bed: false, inventory: true, wait: false }, USAGE) as Record<string, string>;
    if (!RUN_ID.test(args.booking)) failCall('invalid_parameters', '--booking 不是声明格式的运行编号', '写 test-bed 预订那次运行的编号后重试');
    if (/[\u0000-\u001f\u007f]/.test(args.line) || !args.line.trim()) failCall('invalid_parameters', '--line 要是一行普通文字', '写一条只读命令，不带换行和控制字符');
    const origin = parseHubOrigin(args.hub), timeoutMs = waitMs(args.wait);
    const bearer = await requireBearerToken(readToken);
    let got: Awaited<ReturnType<typeof readDevice>>;
    try { got = await readDevice(tools(origin, bearer, timeoutMs), { booking: args.booking, device: args.device, line: args.line.trim(), inventory: args.inventory, ...(args.bed ? { bed: args.bed } : {}) }); }
    catch (error) { if (!(error instanceof NotReady)) throw error; got = error.message.split('\n')[0]!.replace(/[：:]\s*$/, '').slice(0, 300); }
    // As for a host (host-read.ts): the reason stands where the output would have been.
    if (typeof got === 'string') { await writeFile(whyFile(args.out), got + '\n', { mode: 0o600 }); process.stdout.write(JSON.stringify({ read: false, why: got, english: notReadText(`device ${args.device}`, args.line.trim()) } satisfies NoDeviceRead) + '\n'); return SYSEXITS.EX_OK; }
    const head = `# Output of device ${args.device} for "${args.line.trim()}"${got.observed ? ` (read ${got.observed})` : ''}. The device reports it itself; local actions on it are not ruled out${got.truncated ? '. The output was too long and is cut' : ''}\n# It shows only the form and layout of the output. It is not the basis of an expected result value.\n`;
    await writeFile(args.out, head + got.output + (got.output.endsWith('\n') ? '' : '\n'), { flag: 'wx', mode: 0o600 });
    process.stdout.write(JSON.stringify({ read: true, file: args.out, line: args.line.trim(), device: args.device, lines: got.output.split('\n').length, chars: got.output.length, truncated: got.truncated } satisfies DeviceRead) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); return clientErrorExitCode(error); }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
