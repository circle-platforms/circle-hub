import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { clip, failCall, isRecord, parseCliOptions } from '../functions/text.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { whyFile } from '../functions/device-read-lines.ts';
import { hubTools, NotReady, refusalWords, type CallTool, type ToolAnswer } from './open-compile.ts';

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
/** The output of a command, empty where it ran and printed nothing. */
export interface ReadOutput { output: string; truncated: boolean; observed: string | null }
/** Why there is no output: `why` in the words of the Hub, for the people who run the bed, and `english` for a model. What only the Hub can say stands in it as a quotation. */
export interface NotRead { why: string; english: string }
const quoted = (words: string): string => JSON.stringify(clip(words, 200));
/** What a model is told of a read that brought no output: what was asked, and why it was not read. */
export const notReadText = (on: string, line: string, missed: NotRead): string => `"${line}" was not read on ${on}: ${missed.english}`;
/** The header of a kept output, what is said of it behind the name of the command. */
export const headOf = (got: ReadOutput, of: string, itself: string): string => `# ${of}${got.observed ? ` (read ${got.observed})` : ''}. The ${itself} reports it itself; local actions on it are not ruled out${got.output === '' ? '. The command printed nothing' : got.truncated ? '. The output was too long and is cut' : ''}\n`;
/** The kept output below its header, and how much of it there is. */
export const bodyOf = ({ output }: ReadOutput): string => (output === '' || output.endsWith('\n') ? output : output + '\n');
export const sizeOf = ({ output, truncated }: ReadOutput): { lines: number; chars: number; truncated: boolean } => ({ lines: output === '' ? 0 : output.split('\n').length, chars: output.length, truncated });

export function readClaim(envelope: Record<string, unknown> | null): ReadOutput | NotRead {
  const run = isRecord(envelope) && isRecord(envelope.run) ? envelope.run : null;
  const claims = run && Array.isArray(run.device_reads) ? run.device_reads.filter(isRecord) : [];
  const read = claims.map((claim) => {
    const statement = isRecord(claim.statement) ? claim.statement : {}, data = isRecord(statement.data) ? statement.data : {}, qualifier = isRecord(claim.qualifier) ? claim.qualifier : {};
    return { data, text: typeof statement.text === 'string' ? statement.text : '', observed: typeof qualifier.collected_at === 'string' ? qualifier.collected_at : null };
  });
  // A search that finds nothing prints nothing: that is an answer of the host, and no failure to read it.
  for (const { data, observed } of read) if (typeof data.output === 'string' || data.has_output === false) return { output: typeof data.output === 'string' ? data.output : '', truncated: data.truncated === true, observed };
  const { data = {}, text = '' } = read[0] ?? {}, fact = typeof data.missing_fact === 'string' ? data.missing_fact : text;
  const english = data.withheld === true ? 'there is an output, and the Hub holds it back because its scan for credentials found something in it'
    : typeof data.sent === 'boolean' ? `${data.sent ? 'the Hub sent it and got no output that it can show' : 'the Hub did not send it'}${fact ? `: ${quoted(fact)}` : ''}`
      : `the answer of the Hub has no output of it${fact ? `: ${quoted(fact)}` : ''}`;
  return { why: read.map((claim) => claim.text).filter(Boolean).join('；') || 'Hub 的答复里没有这条命令的设备输出', english };
}

/** One read by the read action of the test bed. A call that the Hub does not answer is a read that brought nothing too. */
export async function readDevice(call: CallTool, options: { booking: string; device: string; line: string; inventory: string; bed?: string }): Promise<ReadOutput | NotRead> {
  let answer: ToolAnswer;
  try { answer = await call('start_run', { pack: 'test-bed', inputs: { inventory: { external: options.inventory } }, predecessor: options.booking, parameters: { action: 'read', booking: options.booking, device: options.device, line: options.line, ...(options.bed ? { bed: options.bed } : {}) } }); }
  catch (error) {
    if (!(error instanceof NotReady)) throw error;
    const why = error.message.split('\n')[0]!.replace(/[：:]\s*$/, '').slice(0, 300);
    return { why, english: error.english ?? quoted(why) };
  }
  if (!answer.failed) return readClaim(answer.envelope);
  const why = refusalWords(answer).slice(0, 300);
  return { why, english: `the Hub refused the call: ${quoted(why)}` };
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, tools: (origin: string, bearer: string, timeoutMs: number) => CallTool = hubTools): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, booking: true, device: true, line: true, out: true, bed: false, inventory: true, wait: false }, USAGE) as Record<string, string>;
    if (!RUN_ID.test(args.booking)) failCall('invalid_parameters', '--booking 不是声明格式的运行编号', '写 test-bed 预订那次运行的编号后重试');
    if (/[\u0000-\u001f\u007f]/.test(args.line) || !args.line.trim()) failCall('invalid_parameters', '--line 要是一行普通文字', '写一条只读命令，不带换行和控制字符');
    const origin = parseHubOrigin(args.hub), timeoutMs = waitMs(args.wait);
    const bearer = await requireBearerToken(readToken);
    const line = args.line.trim(), got = await readDevice(tools(origin, bearer, timeoutMs), { booking: args.booking, device: args.device, line, inventory: args.inventory, ...(args.bed ? { bed: args.bed } : {}) });
    // As for a host (host-read.ts): the reason stands where the output would have been.
    if ('why' in got) { await writeFile(whyFile(args.out), got.why + '\n', { mode: 0o600 }); process.stdout.write(JSON.stringify({ read: false, why: got.why, english: notReadText(`device ${args.device}`, line, got) } satisfies NoDeviceRead) + '\n'); return SYSEXITS.EX_OK; }
    const head = `${headOf(got, `Output of device ${args.device} for "${line}"`, 'device')}# It shows only the form and layout of the output. It is not the basis of an expected result value.\n`;
    await writeFile(args.out, head + bodyOf(got), { flag: 'wx', mode: 0o600 });
    process.stdout.write(JSON.stringify({ read: true, file: args.out, line, device: args.device, ...sizeOf(got) } satisfies DeviceRead) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); process.stdout.write(kindLine(failureOf(error))); return clientErrorExitCode(error); }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
