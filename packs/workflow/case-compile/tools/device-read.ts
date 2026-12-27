import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { readTokenFromStdin, requireBearerToken } from '../functions/hub-retry.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { clip, englishCallError, failCall, inEnglish, isRecord, localMinute, parseCliOptions } from '../functions/text.ts';
import { failureOf, kindLine } from '../functions/failure.ts';
import { whyFile, wordsProblem } from '../functions/device-read-lines.ts';
import { commandTokens } from '../functions/generated/skills/command-tools/command-check/grammar.ts';
import { batchOut, type StateView } from '../functions/round-position.ts';
import { hubTools, NotReady, refusalWords, type CallTool, type ToolAnswer } from './open-compile.ts';

// A writer runs this tool itself, and reads English. compile-flow.js runs it for the people who read the workflow (--people yes), and the pipeline reads the files alone.
const USAGE = "device-read.ts --hub <MCP address> --booking <run id of the test-bed booking> --inventory <doc:doc:name> --device <device> --line <read-only command> --out <new file under device-reads/> [--bed <test environment>] [--wait <seconds>]";
/** An answer up to this length is printed as well. A writer opened the file of 10 of its 16 reads in a call of its own; of 184 reads of one compile half had at most 88 characters and 173 at most 2,000. */
export const SHOWN_CHARS = 2_000;
const READ_TIMEOUT_S = 120, READ_TIMEOUT_MOST_S = 1800;

/** How long a read waits for the answer of the Hub: two minutes, or what --wait says. */
export function waitMs(value: string | undefined): number {
  if (value === undefined) return READ_TIMEOUT_S * 1000;
  const seconds = /^[1-9]\d{0,3}$/.test(value) ? Number(value) : 0;
  if (seconds < 1 || seconds > READ_TIMEOUT_MOST_S) failCall('invalid_parameters', `--wait is not a whole number of seconds from 1 to ${READ_TIMEOUT_MOST_S}: ${value.slice(0, 40)}`, 'Correct it or leave it out');
  return seconds * 1000;
}

export interface DeviceRead { read: true; file: string; line: string; device: string; lines: number; chars: number; truncated: boolean }
/** `why` is what a model is told. For people it is in the words of the Hub, and `english` says the same event as a model is told it. */
export interface NoDeviceRead { read: false; why: string; english?: string }
/** The output of a command, empty where it ran and printed nothing. */
export interface ReadOutput { output: string; truncated: boolean; observed: string | null }
/** Why there is no output: `why` in the words of the Hub, for the people who run the bed, and `english` for a model. What only the Hub can say stands in it as a quotation. `unsent`: the Hub sent nothing to the device. */
export interface NotRead { why: string; english: string; unsent?: true }
/** A Hub from before 2026-12-28 refuses a line with another backslash in quotes, and its sentence on that names every other way in which a line can fail. A later one takes the line, as the check here does. */
const olderWords = (line: string, { why }: NotRead): boolean => why.includes('不是一串完整的词') && wordsProblem(line) === null && commandTokens(line) === null;
const quoted = (words: string): string => JSON.stringify(clip(words, 200));
/**
 * What a model is told of a read that brought no output: what was asked, and why it was not read. Where the Hub did not send it while a batch of the compile in the working directory is out, that is told with its times by the files of the compile, and not by the words of the Hub. A time that is past already is left out: this batch takes longer
 * than those before it.
 */
export async function notReadText(on: string, line: string, missed: NotRead): Promise<string> {
  const why = `"${line}" was not read on ${on}: ${missed.english}${olderWords(line, missed) ? '. In quotes this Hub takes a backslash only before the quote or another backslash' : ''}`, state: unknown = missed.unsent ? await readFile('pipeline.json', 'utf8').then((text) => JSON.parse(text) as unknown).catch(() => null) : null;
  const out = isRecord(state) && state.schema === 'compile-pipeline@1' ? await batchOut(state as unknown as StateView).catch(() => null) : null, now = Date.now();
  if (out === null) return why;
  const at = (time: number): string => localMinute(new Date(time)), minutes = (time: number): string => { const n = Math.round(time / 60_000); return `${n} ${n === 1 ? 'minute' : 'minutes'}`; };
  return `${why}. A batch of this compile went out for its test execution at ${at(out.since)}, ${minutes(now - out.since)} ago, and the Hub sends no read until that is over: ${out.until !== undefined && out.until > now ? `about ${at(out.until)}, in ${minutes(out.until - now)}, if its cases take as long as those of the runs before` : `a job may run for ${minutes(out.limit * 1000)} on this executor`}`;
}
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
  return { why: read.map((claim) => claim.text).filter(Boolean).join('；') || 'Hub 的答复里没有这条命令的设备输出', english, ...(data.sent === false ? { unsent: true as const } : {}) };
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
  const people = argv.some((word, at) => word === '--people' && argv[at + 1] === 'yes');
  try {
    const args = parseCliOptions(argv, { hub: true, booking: true, inventory: true, device: true, line: true, out: true, bed: false, wait: false, people: false }, USAGE) as Record<string, string>;
    if (!RUN_ID.test(args.booking)) failCall('invalid_parameters', '--booking 不是声明格式的运行编号', '写 test-bed 预订那次运行的编号后重试', inEnglish(`--booking is not a run id: ${args.booking.slice(0, 80)}`, 'Give the id of the run that booked the test environment'));
    if (/[\u0000-\u001f\u007f]/.test(args.line) || !args.line.trim()) failCall('invalid_parameters', '--line 要是一行普通文字', '写一条只读命令，不带换行和控制字符', inEnglish('--line is empty or holds a control character', 'Write one command that only reads, on one line'));
    const origin = parseHubOrigin(args.hub), timeoutMs = waitMs(args.wait);
    const bearer = await requireBearerToken(readToken);
    const line = args.line.trim(), got = await readDevice(tools(origin, bearer, timeoutMs), { booking: args.booking, device: args.device, line, inventory: args.inventory, ...(args.bed ? { bed: args.bed } : {}) });
    // As for a host (host-read.ts): the reason stands where the output would have been.
    await mkdir(dirname(resolve(args.out)), { recursive: true });
    if ('why' in got) {
      const english = await notReadText(`device ${args.device}`, line, got);
      await writeFile(whyFile(args.out), got.why + '\n', { mode: 0o600 });
      process.stdout.write(JSON.stringify((people ? { read: false, why: got.why, english } : { read: false, why: english }) satisfies NoDeviceRead) + '\n');
      return SYSEXITS.EX_OK;
    }
    const head = `${headOf(got, `Output of device ${args.device} for "${line}"`, 'device')}# It shows only the form and layout of the output. It is not the basis of an expected result value.\n`;
    await writeFile(args.out, head + bodyOf(got), { flag: 'wx', mode: 0o600 });
    process.stdout.write(JSON.stringify({ read: true, file: args.out, line, device: args.device, ...sizeOf(got) } satisfies DeviceRead) + '\n' + (people || got.output.length > SHOWN_CHARS ? '' : bodyOf(got)));
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write((people ? formatClientCallError(error) : englishCallError(error)) + '\n');
    if (people) process.stdout.write(kindLine(failureOf(error)));
    return clientErrorExitCode(error);
  }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
