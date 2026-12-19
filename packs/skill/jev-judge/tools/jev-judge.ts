import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { redactSecret } from '../functions/generated/skills/run-tools/http-resilience/index.ts';
import { JevClient, parseJevJson, validateJevRequest } from '../functions/modules/jev-client/index.ts';
import type { JevAnswer, JevRequest, JevResponse, JevTransport } from '../functions/modules/jev-client/index.ts';
import { MAX_KEY_LENGTH } from '../functions/modules/jev-client/client.ts';
import { writeNewPrivateFile } from '../functions/modules/jev-client/files.ts';
import { MAX_BODY_BYTES, isPlainObject } from '../functions/modules/jev-client/validate.ts';

// What the tool reads is bounded by what the client would send: a request file is at most as large as the largest request body, and the
// key is the first line of the standard input, which is at most as long as the longest key, so nothing past that line is read.
const MAX_INPUT_BYTES = MAX_BODY_BYTES;
const MAX_STDIN_LINE_BYTES = MAX_KEY_LENGTH;
// A whole line of the form %NAME%: the client left a placeholder in instead of expanding it.
const PLACEHOLDER_SHAPE = /^%[A-Za-z0-9_]{1,64}%$/;
const MAX_TIMEOUT_MS = 600_000;
const KEY_PLACEHOLDER = '%JEV_API_KEY%';
const VALUE_FLAGS = new Set(['--input', '--out', '--model', '--timeout-ms']);
const BOOLEAN_FLAGS = new Set(['--key-stdin']);
const SECRET_FLAGS = new Set(['--api-key', '--apikey', '--key', '--token', '--secret']);
const INPUT_FIELDS = new Set(['state', 'questions', 'model']);

export interface CliIo {
  /** The standard input as text; read from the process when absent. */
  stdinText?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  /** Stands in for the network, for tests. The command line has no way to set it, and the address stays the fixed one. */
  transport?: JevTransport;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

type CliErrorCategory = 'invalid_parameters' | 'permission_denied' | 'not_found' | 'occupied' | 'temporarily_unavailable';
const CATEGORY_TEXT: Record<CliErrorCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};

const HELP_TEXT = [
  'Usage: node <skill_dir>/tools/jev-judge.ts ask --input <request_json> --out <out_dir> [--model <model>] [--timeout-ms <ms>] --key-stdin',
  '',
  'Subcommand:',
  '  ask    Submit state and yes/no, choice, or score questions to Jev and write answers to --out',
  '',
  'Options (separate option names and values with a space; do not use =):',
  '  --input <file>        Request JSON: {"state": ..., "questions": {...}} (optional "model"); max 32 MiB',
  '  --out <dir>           Write answers.json and audit.jsonl (sizes, digests, status, usage only; no content)',
  '  --model <model>       Override the request file model (default: jev-latest)',
  '  --timeout-ms <ms>     Per-request timeout in ms (default: 30000, max: 600000; timed-out requests are not retried)',
  '  --key-stdin           Read API key from stdin line 1 only (max ' + MAX_STDIN_LINE_BYTES + ' bytes; pass placeholder ' + KEY_PLACEHOLDER + ')',
].join('\n');

/** A refusal in the call-error form: category, fact, next step. */
class ToolFailure extends Error {
  readonly category: CliErrorCategory;
  constructor(category: CliErrorCategory, fact: string, nextAction: string) {
    const f = fact.trim().replace(/[。.]+$/u, ''), n = nextAction.trim().replace(/[。.]+$/u, '');
    super(`${CATEGORY_TEXT[category]}: ${f}. Next: ${n}.`);
    this.name = 'ToolFailure';
    this.category = category;
  }
}

interface Parsed {
  help: boolean;
  flags: Map<string, string | true>;
}

function parseArgs(argv: readonly string[]): Parsed {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') return { help: true, flags: new Map() };
  if (argv[0] !== 'ask') {
    throw new ToolFailure('invalid_parameters', `First argument must be subcommand ask (received ${argv[0]})`, 'Use: ask --input <request_json> --out <out_dir> --key-stdin');
  }
  const flags = new Map<string, string | true>();
  const rest = argv.slice(1);
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!;
    if (token === '--help' || token === '-h') return { help: true, flags: new Map() };
    if (!token.startsWith('--')) {
      throw new ToolFailure('invalid_parameters', `Argument #${index + 2} is not an option`, 'Pass all arguments as --option value');
    }
    const equals = token.indexOf('=');
    const name = equals === -1 ? token : token.slice(0, equals);
    if (SECRET_FLAGS.has(name)) {
      throw new ToolFailure('invalid_parameters', `API keys cannot be passed via CLI flag ${name}`, `Use --key-stdin on stdin line 1 with placeholder ${KEY_PLACEHOLDER}`);
    }
    if (!/^--[a-z][a-z0-9-]{0,30}$/.test(name) || (!VALUE_FLAGS.has(name) && !BOOLEAN_FLAGS.has(name))) {
      throw new ToolFailure('invalid_parameters', /^--[a-z][a-z0-9-]{0,30}$/.test(name) ? `Unsupported option ${name}` : 'Unrecognized option', 'Run --help to list supported options');
    }
    if (equals !== -1) throw new ToolFailure('invalid_parameters', `Option ${name} must not use '='`, `Separate with a space: ${name} <value>`);
    if (flags.has(name)) throw new ToolFailure('invalid_parameters', `Option ${name} was passed more than once`, 'Pass each option only once');
    if (BOOLEAN_FLAGS.has(name)) {
      flags.set(name, true);
      continue;
    }
    const next = rest[index + 1];
    if (next === undefined || next.startsWith('--')) throw new ToolFailure('invalid_parameters', `Option ${name} is missing a value`, 'Provide a value after this option');
    flags.set(name, next);
    index += 1;
  }
  return { help: false, flags };
}

function stringFlag(flags: Map<string, string | true>, name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === 'string' ? value : undefined;
}

/**
 * The first line of a stream (or of a text given in a list), without reading past it; null when that line is longer than limit bytes.
 * Leaving the loop at the line end closes the stream, so the rest of the input is never read.
 */
export async function readFirstLine(source: AsyncIterable<Buffer | string> | Iterable<Buffer | string>, limit: number): Promise<string | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    const piece = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    const end = piece.findIndex((byte) => byte === 0x0a || byte === 0x0d);
    const line = end === -1 ? piece : piece.subarray(0, end);
    size += line.length;
    if (size > limit) return null;
    parts.push(line);
    if (end !== -1) break;
  }
  return Buffer.concat(parts).toString('utf8').trim();
}

/** The standard input of the process as chunks; nothing at all when it is a terminal. */
async function* standardInput(): AsyncGenerator<Buffer | string> {
  if (process.stdin.isTTY) return;
  yield* process.stdin;
}

/**
 * Reads a file to its end, or gives null as soon as more than limit bytes have come. The size seen before reading is no bound for a
 * file that grows, so the reading itself is bounded.
 */
export async function readAtMost(handle: Pick<FileHandle, 'read'>, limit: number): Promise<Buffer | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for (;;) {
    const piece = Buffer.allocUnsafe(Math.min(1024 * 1024, limit + 1 - size));
    const { bytesRead } = await handle.read(piece, 0, piece.length, null);
    if (bytesRead === 0) return Buffer.concat(parts, size);
    size += bytesRead;
    if (size > limit) return null;
    parts.push(piece.subarray(0, bytesRead));
  }
}

async function readRegularText(filePath: string, label: string): Promise<string> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile()) throw new ToolFailure('invalid_parameters', `${label} is not a regular file`, 'Specify a real file path');
    const tooLarge = new ToolFailure('invalid_parameters', `${label} exceeds the ${MAX_INPUT_BYTES}-byte request limit`, 'Shorten the request or split it into multiple files');
    if (info.size > MAX_INPUT_BYTES) throw tooLarge;
    const bytes = await readAtMost(handle, MAX_INPUT_BYTES);
    if (bytes === null) throw tooLarge;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ToolFailure('invalid_parameters', `${label} is not valid UTF-8 text`, 'Save the request JSON as UTF-8 and retry');
    }
  } catch (error) {
    if (error instanceof ToolFailure) throw error;
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    throw new ToolFailure(code === 'ENOENT' ? 'not_found' : code === 'EACCES' ? 'permission_denied' : 'invalid_parameters', `Failed to read ${label} (${code ?? 'IO'})`, 'Verify the path exists, is readable, and is not a symlink');
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return false;
    throw error;
  }
}

function describe(id: string, answer: JevAnswer): string {
  if (answer.type === 'noul') return `${id} (noul): P(true)=${answer.noul}`;
  const spread = Object.entries(answer.probabilities).map(([option, p]) => `${option}=${p}`).join(', ');
  if (answer.type === 'choice') return `${id} (choice): selected=${answer.choice} (${answer.probabilities[answer.choice]}); probs=[${spread}]; confidence=${answer.confidence}`;
  return `${id} (score): expected=${answer.score}; probs=[${spread}]; confidence=${answer.confidence}`;
}

function summary(response: JevResponse, answersPath: string, auditPath: string, written: boolean): string[] {
  const ids = Object.keys(response.answers);
  return [
    `Jev judgment complete: ${ids.length} question(s).`,
    `model_version=${response.model_version}; status=${response.status}; decided_by=${response.decided_by}.`,
    ...ids.map((id) => describe(id, response.answers[id]!)),
    `usage (tokens): input=${response.usage.input_tokens}, output=${response.usage.output_tokens}.`,
    written ? `Wrote answers to ${answersPath} and audit log to ${auditPath}.` : `Failed to write ${answersPath}; audit log is at ${auditPath}.`,
    'Unconfirmed model judgment without calibrated thresholds; confidence reflects probability concentration, not correctness; for reference only.',
  ];
}

export async function runJevJudgeCli(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const out = io.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const errOut = io.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));
  let key: string | undefined;
  try {
    const { help, flags } = parseArgs(argv);
    if (help) {
      out(HELP_TEXT);
      return 0;
    }
    const inputPath = stringFlag(flags, '--input');
    const outDir = stringFlag(flags, '--out');
    if (inputPath === undefined) throw new ToolFailure('invalid_parameters', 'Missing --input <request_json>', 'Pass a JSON file with state and questions');
    if (outDir === undefined) throw new ToolFailure('invalid_parameters', 'Missing --out <out_dir>', 'Specify an output directory for answers and audit logs');
    if (flags.get('--key-stdin') !== true) {
      throw new ToolFailure('invalid_parameters', 'Missing --key-stdin (API key is only read from stdin line 1)', `Pass --key-stdin and supply ${KEY_PLACEHOLDER} via heredoc`);
    }
    let timeoutMs: number | undefined;
    const timeoutText = stringFlag(flags, '--timeout-ms');
    if (timeoutText !== undefined) {
      timeoutMs = /^\d{1,7}$/.test(timeoutText) ? Number(timeoutText) : 0;
      if (timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) throw new ToolFailure('invalid_parameters', `--timeout-ms must be an integer between 1 and ${MAX_TIMEOUT_MS}`, 'Pass a valid timeout in milliseconds');
    }

    const line = await readFirstLine(io.stdinText === undefined ? standardInput() : [io.stdinText], MAX_STDIN_LINE_BYTES);
    // Every refusal of the key in this block is a check made here: nothing has been sent and the service has refused nothing.
    const local = 'local check only; no request sent';
    const fixKey = `Pass JEV_API_KEY on stdin line 1 using placeholder ${KEY_PLACEHOLDER}`;
    if (line === null) throw new ToolFailure('invalid_parameters', `stdin line 1 exceeds ${MAX_STDIN_LINE_BYTES} bytes (${local})`, fixKey);
    if (line === '') throw new ToolFailure('invalid_parameters', `--key-stdin was passed but stdin line 1 is empty (${local})`, fixKey);
    if (PLACEHOLDER_SHAPE.test(line)) {
      throw new ToolFailure(
        'permission_denied',
        `stdin line 1 is still the unexpanded placeholder ${line} (${local})`,
        line === KEY_PLACEHOLDER ? 'Store JEV_API_KEY via /secrets JEV_API_KEY and retry' : `Use the placeholder ${KEY_PLACEHOLDER} and retry`,
      );
    }
    key = line;

    const parsedInput = parseJevJson(await readRegularText(inputPath, '--input'));
    if (!parsedInput.ok) {
      throw new ToolFailure('invalid_parameters', parsedInput.problem === 'duplicate_key' ? '--input contains duplicate keys in an object' : '--input is not valid JSON', 'Fix the input file and retry');
    }
    const body = parsedInput.value;
    if (!isPlainObject(body)) throw new ToolFailure('invalid_parameters', '--input must be a JSON object', 'Provide {"state": ..., "questions": {...}}');
    if (Object.keys(body).some((name) => !INPUT_FIELDS.has(name))) {
      throw new ToolFailure('invalid_parameters', '--input contains unrecognized fields (allowed: state, questions, model)', 'Remove extra fields; never place API keys in the request file');
    }
    const model = stringFlag(flags, '--model') ?? body.model;
    const request = { state: body.state, questions: body.questions, ...(model === undefined ? {} : { model }) } as JevRequest;
    validateJevRequest(request);

    if (await exists(outDir)) {
      if (!(await lstat(outDir)).isDirectory()) throw new ToolFailure('invalid_parameters', '--out exists and is not a directory', 'Choose a directory path for --out');
    }
    const answersPath = join(outDir, 'answers.json');
    const auditPath = join(outDir, 'audit.jsonl');
    if (await exists(answersPath)) {
      throw new ToolFailure('occupied', '--out already contains answers.json', 'Use a different --out directory or move the existing answers.json');
    }

    const client = new JevClient({
      apiKey: key,
      auditPath,
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(io.transport === undefined ? {} : { transport: io.transport }),
      ...(io.now === undefined ? {} : { now: io.now }),
      ...(io.sleep === undefined ? {} : { sleep: io.sleep }),
    });
    const response = await client.ask(request);
    let writeFailure: unknown;
    try {
      await writeNewPrivateFile(answersPath, `${JSON.stringify(response, null, 2)}\n`);
    } catch (error) {
      writeFailure = error;
    }
    for (const line of summary(response, answersPath, auditPath, writeFailure === undefined)) out(redactSecret(line, [key]));
    if (writeFailure !== undefined) {
      const taken = (writeFailure as NodeJS.ErrnoException | undefined)?.code === 'EEXIST';
      throw new ToolFailure(taken ? 'occupied' : 'temporarily_unavailable', taken ? 'answers.json appeared while writing results' : 'Answers were received but could not be written to answers.json', 'Answers are printed above; do not resend immediately—choose a new --out directory or fix permissions');
    }
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errOut(redactSecret(message, [key]));
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await runJevJudgeCli(process.argv.slice(2));
}
