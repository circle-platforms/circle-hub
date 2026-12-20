import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  EndpointCircuitBreaker,
  classifyHttpRetry,
  computeRetryDelayMs,
  parseRetryAfterMs,
  redactSecret,
} from '../functions/generated/skills/run-tools/http-resilience/index.ts';
import {
  PlumbClient,
  PlumbHttpError,
  writePrivateFile,
  type PlumbBatchQuestion,
  type PlumbCandidate,
  type PlumbJudgeRequest,
  type PlumbMindmapNode,
  type PlumbSystemOneRequest,
  type PlumbTiming,
} from '../functions/modules/plumb-client/index.ts';

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const BOOLEAN_OPTIONS = ['key-stdin', 'claim-code-stdin', 'wait', 'no-cache', 'allow-insecure-http'] as const;
const BOOLEAN_FLAGS = new Set([
  ...BOOLEAN_OPTIONS.map((name) => `--${name}`),
  '--help',
  '-h',
]);
const SECRET_VALUE_FLAGS = new Set(['--api-key', '--claim-code', '--token']);

export interface CliIo {
  stdinText?: string;
  env?: NodeJS.ProcessEnv;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  /** Replaces the clock and the pauses of the client, so that a test does not wait. */
  timing?: PlumbTiming;
}

type CliErrorCategory = 'invalid_parameters' | 'permission_denied' | 'not_found' | 'occupied' | 'temporarily_unavailable';
const CATEGORY_TEXT: Record<CliErrorCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};
class PlumbCliError extends Error {
  readonly category: CliErrorCategory;
  constructor(category: CliErrorCategory, fact: string, nextAction: string) {
    const f = fact.trim().replace(/[。.]+$/u, ''), n = nextAction.trim().replace(/[。.]+$/u, '');
    super(`${CATEGORY_TEXT[category]}: ${f}. Next: ${n}.`);
    this.name = 'PlumbCliError';
    this.category = category;
  }
}

const HELP_TEXT = [
  'Usage: node <skill_dir>/tools/plumb.ts <subcommand> [options]',
  '',
  'Subcommands:',
  '  models                                    List gateway models and default model',
  '  status                                    Show model readiness and deployment status',
  '  wake [--wait] [--timeout-sec <sec>]       Wake an idle backend and optionally wait until ready',
  '  judge (--state-file <path> | --file <path>) [--task <task>] [--candidates-file <path>]',
  '                                            Call /v1/judge (auto-batches when exceeding gateway limits: 32 questions, 256 pairs, 1 MiB)',
  '  ask --file <path>                         Call /v1/systemone for structured judgments',
  '  request-key --name <name> --purpose <why> Request a new API key (returns request_id and claim_code)',
  '  claim-key --request-id <id> --claim-code-stdin',
  '                                            Claim an approved key using the claim code on stdin line 1',
  '',
  'Common options (separate option names and values with a space; do not use =):',
  '  --base-url <url> --ca-file <pem> --ca-sha256 <hex> --model <id>',
  '  --key-stdin --cache-dir <dir> --no-cache --out <audit.jsonl> --result-out <json>',
].join('\n');

const SUBCOMMANDS = new Set(['models', 'status', 'wake', 'judge', 'ask', 'request-key', 'claim-key']);

function parseCliArgs(argv: readonly string[]): {
  subcommand: string;
  flags: Map<string, string | true>;
} {
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    return { subcommand: '--help', flags: new Map() };
  }
  const [subcommand, ...rest] = argv;
  if (subcommand.startsWith('-')) {
    throw new PlumbCliError('invalid_parameters', `First argument must be a subcommand (received ${subcommand})`, 'Specify one of: models, status, wake, judge, ask, request-key, claim-key');
  }
  if (!SUBCOMMANDS.has(subcommand)) {
    throw new PlumbCliError('invalid_parameters', `Unknown subcommand ${subcommand}`, 'Supported subcommands: models, status, wake, judge, ask, request-key, claim-key');
  }
  const flags = new Map<string, string | true>();
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith('-')) {
      throw new PlumbCliError('invalid_parameters', `Unexpected positional argument ${token}`, 'Pass all arguments as --option value');
    }
    const eqIndex = token.indexOf('=');
    const flagName = eqIndex === -1 ? token : token.slice(0, eqIndex);
    if (SECRET_VALUE_FLAGS.has(flagName)) {
      throw new PlumbCliError(
        'invalid_parameters',
        `Secrets and claim codes cannot be passed via CLI flag ${flagName}`,
        'Use --key-stdin or --claim-code-stdin on stdin line 1, or set PLUMB_API_KEY',
      );
    }
    if (eqIndex !== -1) {
      throw new PlumbCliError('invalid_parameters', `Option ${token} must not use '='`, 'Separate option name and value with a space: --option value');
    }
    if (BOOLEAN_FLAGS.has(token)) {
      flags.set(token, true);
      continue;
    }
    const next = rest[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new PlumbCliError('invalid_parameters', `Option ${token} is missing a value`, 'Provide a value after this option');
    }
    flags.set(token, next);
    i += 1;
  }
  return { subcommand, flags };
}

function stringFlag(flags: Map<string, string | true>, name: string): string | undefined {
  const val = flags.get(name);
  return typeof val === 'string' ? val : undefined;
}

function hasFlag(flags: Map<string, string | true>, name: string): boolean {
  return flags.get(name) === true;
}

function intFlag(flags: Map<string, string | true>, name: string): number | undefined {
  const raw = stringFlag(flags, name);
  if (raw === undefined) return undefined;
  if (!/^\d+$/u.test(raw)) {
    throw new PlumbCliError('invalid_parameters', `Option ${name} requires a non-negative integer (received ${raw})`, 'Pass a valid non-negative integer');
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) {
    throw new PlumbCliError('invalid_parameters', `Option ${name} integer is out of safe range`, 'Pass a smaller integer');
  }
  return n;
}

async function readRegularText(filePath: string, label: string): Promise<string> {
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new PlumbCliError('invalid_parameters', `${label} is not a regular file`, 'Specify a real file path');
    }
    if (info.size > MAX_INPUT_BYTES) {
      throw new PlumbCliError('invalid_parameters', `${label} exceeds the ${MAX_INPUT_BYTES}-byte limit`, 'Split the input file and retry');
    }
    return await handle.readFile({ encoding: 'utf8' });
  } catch (error) {
    if (error instanceof PlumbCliError) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new PlumbCliError(
      code === 'ENOENT' ? 'not_found' : code === 'EACCES' ? 'permission_denied' : 'invalid_parameters',
      `Failed to read ${label} (${code ?? 'IO'})`,
      'Verify the path exists, is readable, and is not a symlink',
    );
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function readJsonFile(filePath: string, label: string): Promise<unknown> {
  const text = await readRegularText(filePath, label);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new PlumbCliError('invalid_parameters', `${label} is not valid JSON`, 'Fix the file JSON syntax and retry');
  }
}

async function readStdinAll(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function firstLine(text: string): string {
  const line = text.replace(/\r\n?/gu, '\n').split('\n')[0] ?? '';
  return line.trim();
}

export async function runPlumbCli(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const out = io.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const errOut = io.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));
  const env = io.env ?? process.env;
  let loadedSecret: string | undefined;

  try {
    const { subcommand, flags } = parseCliArgs(argv);
    if (subcommand === '--help' || hasFlag(flags, '--help') || hasFlag(flags, '-h')) {
      out(HELP_TEXT);
      return 0;
    }

    const needsKeyStdin = hasFlag(flags, '--key-stdin');
    const needsClaimStdin = hasFlag(flags, '--claim-code-stdin');
    let stdinValue: string | undefined = io.stdinText;
    if ((needsKeyStdin || needsClaimStdin) && stdinValue === undefined) {
      stdinValue = await readStdinAll();
    }

    let apiKey: string | undefined;
    if (needsKeyStdin) {
      const line = firstLine(stdinValue ?? '');
      if (!line) {
        throw new PlumbCliError('invalid_parameters', '--key-stdin was passed but stdin line 1 is empty', 'Pass PLUMB_API_KEY on stdin line 1');
      }
      apiKey = line;
    }
    loadedSecret = apiKey ?? env.PLUMB_API_KEY;

    const timing = io.timing ?? { now: () => Date.now(), pause: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) };
    const clock = { now: timing.now, pause: timing.pause, random: Math.random };
    const retryPolicy = { maxElapsedMs: 60_000, baseDelayMs: 1_000, maxDelayMs: 16_000, jitter: 'full' as const, maxZeroDelayRetries: 2 };
    const breaker = new EndpointCircuitBreaker({}, clock);
    const client = new PlumbClient(
      PlumbClient.configFromEnv(
        {
          baseUrl: stringFlag(flags, '--base-url'),
          apiKey,
          model: stringFlag(flags, '--model'),
          caFile: stringFlag(flags, '--ca-file'),
          caSha256: stringFlag(flags, '--ca-sha256'),
          allowInsecureHttp: hasFlag(flags, '--allow-insecure-http'),
          cacheDir: stringFlag(flags, '--cache-dir'),
          noCache: hasFlag(flags, '--no-cache'),
          auditOut: stringFlag(flags, '--out'),
          timeoutMs: intFlag(flags, '--timeout-ms'),
          timing: io.timing,
          resilience: {
            parseRetryAfterMs: (h, now) => parseRetryAfterMs(h, now, 60_000),
            classifyStatus: classifyHttpRetry,
            computeDelayMs: (attempt, retryAfterMs) => computeRetryDelayMs(attempt, retryAfterMs, retryPolicy, clock),
            breaker,
          },
        },
        env,
      ),
    );

    let result: unknown;
    switch (subcommand) {
      case 'models': {
        result = await client.models();
        break;
      }
      case 'status': {
        result = await client.status(stringFlag(flags, '--model'));
        break;
      }
      case 'wake': {
        const wait = hasFlag(flags, '--wait');
        if (wait) {
          const timeoutSec = intFlag(flags, '--timeout-sec') ?? 720;
          const pollSec = intFlag(flags, '--poll-sec') ?? 5;
          result = await client.wakeAndWait({
            model: stringFlag(flags, '--model'),
            timeoutMs: timeoutSec * 1000,
            pollIntervalMs: pollSec * 1000,
          });
        } else {
          result = await client.wake(stringFlag(flags, '--model'));
        }
        break;
      }
      case 'request-key': {
        const name = stringFlag(flags, '--name') ?? '';
        const purpose = stringFlag(flags, '--purpose') ?? '';
        const contact = stringFlag(flags, '--contact');
        result = await client.requestKey({ name, purpose, contact });
        break;
      }
      case 'claim-key': {
        if (!needsClaimStdin) {
          throw new PlumbCliError('invalid_parameters', 'claim-key requires --claim-code-stdin', 'Pass the claim code on stdin line 1');
        }
        const claimCode = firstLine(stdinValue ?? '');
        const requestId = stringFlag(flags, '--request-id') ?? '';
        const claimed = await client.claimKey({ requestId, claimCode });
        if (typeof claimed.api_key === 'string') loadedSecret = claimed.api_key;
        result = claimed;
        break;
      }
      case 'ask': {
        const filePath = stringFlag(flags, '--file');
        if (!filePath) {
          throw new PlumbCliError('invalid_parameters', 'ask requires --file <path>', 'Pass a JSON file containing the systemone request body');
        }
        const payload = await readJsonFile(filePath, '--file');
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
          throw new PlumbCliError('invalid_parameters', 'ask request body must be a JSON object', 'Check the input file contents');
        }
        const body: PlumbSystemOneRequest = { ...(payload as PlumbSystemOneRequest) };
        const modelOverride = stringFlag(flags, '--model');
        if (modelOverride) body.model = modelOverride;
        result = await client.ask(body);
        break;
      }
      case 'judge': {
        const filePath = stringFlag(flags, '--file');
        const stateFile = stringFlag(flags, '--state-file');
        const nodeFile = stringFlag(flags, '--node-file');
        const candidatesFile = stringFlag(flags, '--candidates-file');
        const taskOverride = stringFlag(flags, '--task');
        const modelOverride = stringFlag(flags, '--model');
        const commandOverride = stringFlag(flags, '--command');
        const definitionOverride = stringFlag(flags, '--definition');

        if (filePath) {
          const payload = await readJsonFile(filePath, '--file');
          if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
            throw new PlumbCliError('invalid_parameters', '--file must contain a JSON object', 'Pass a /v1/judge request JSON object');
          }
          const reqObj = { ...(payload as PlumbJudgeRequest) };
          if (taskOverride) reqObj.task = taskOverride;
          if (modelOverride) reqObj.model = modelOverride;
          if (reqObj.questions && client.exceedsRequestLimits(reqObj)) {
            result = await client.judgeBatched({
              model: reqObj.model,
              task: reqObj.task,
              state: reqObj.state,
              questions: reqObj.questions as Record<string, PlumbBatchQuestion>,
            });
          } else {
            result = await client.judge(reqObj);
          }
        } else {
          if (!taskOverride) {
            throw new PlumbCliError('invalid_parameters', '--task is required when --file is not set', 'Specify a task name such as match, choice, or sequence');
          }
          if (!stateFile && !nodeFile) {
            throw new PlumbCliError('invalid_parameters', 'Missing --state-file or --node-file', 'Provide one of --state-file or --node-file');
          }
          if (stateFile && nodeFile) {
            throw new PlumbCliError('invalid_parameters', 'Cannot specify both --state-file and --node-file', 'Gateway requires state and node to be mutually exclusive');
          }
          const reqObj: PlumbJudgeRequest = {
            task: taskOverride,
            ...(modelOverride ? { model: modelOverride } : {}),
            ...(commandOverride !== undefined ? { command: commandOverride } : {}),
            ...(definitionOverride !== undefined ? { definition: definitionOverride } : {}),
          };
          if (stateFile) {
            const rawText = await readRegularText(stateFile, '--state-file');
            if (stateFile.endsWith('.json')) {
              try {
                reqObj.state = JSON.parse(rawText) as string | Record<string, unknown> | unknown[];
              } catch {
                throw new PlumbCliError('invalid_parameters', '--state-file ends in .json but is not valid JSON', 'Fix the JSON syntax');
              }
            } else {
              reqObj.state = rawText;
            }
          }
          if (nodeFile) {
            const rawNode = await readJsonFile(nodeFile, '--node-file');
            if (typeof rawNode !== 'object' || rawNode === null || Array.isArray(rawNode)) {
              throw new PlumbCliError('invalid_parameters', '--node-file must contain a JSON object', 'Pass an object with { line, module, path, title }');
            }
            reqObj.node = rawNode as PlumbMindmapNode;
          }
          if (candidatesFile) {
            const rawCands = await readJsonFile(candidatesFile, '--candidates-file');
            if (!Array.isArray(rawCands)) {
              throw new PlumbCliError('invalid_parameters', '--candidates-file must contain a JSON array', 'Pass an array of candidate commands or options');
            }
            reqObj.candidates = rawCands as PlumbCandidate[];
          }
          result = await client.judge(reqObj);
        }
        break;
      }
      default:
        throw new PlumbCliError('invalid_parameters', `Unknown subcommand ${subcommand}`, 'Supported subcommands: models, status, wake, judge, ask, request-key, claim-key');
    }

    const resultOutPath = stringFlag(flags, '--result-out');
    const serialized = `${JSON.stringify(result, null, 2)}\n`;
    if (resultOutPath) {
      await writePrivateFile(resultOutPath, serialized);
    }
    const redactList = subcommand === 'claim-key' ? [] : [loadedSecret];
    out(redactSecret(JSON.stringify(result, null, 2), redactList));
    return 0;
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : String(error);
    const codeTag = error instanceof PlumbHttpError
      ? (error.status > 0 ? `[HTTP ${error.status}/${error.code}] ` : error.code ? `[${error.code}] ` : '')
      : '';
    errOut(`${codeTag}${redactSecret(rawMsg, [loadedSecret])}`);
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await runPlumbCli(process.argv.slice(2));
}
