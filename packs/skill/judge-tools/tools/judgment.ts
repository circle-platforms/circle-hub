import { constants } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  computeCalibrationStats,
  type JudgeCalibrationRecord,
} from '../functions/modules/judgment/index.ts';

const MAX_INPUT_BYTES = 16 * 1024 * 1024;
type CliErrorCategory = 'invalid_parameters' | 'permission_denied' | 'not_found' | 'occupied' | 'temporarily_unavailable';
const CATEGORY_TEXT: Record<CliErrorCategory, string> = {
  invalid_parameters: 'Invalid parameters', permission_denied: 'Permission denied', not_found: 'Not found', occupied: 'Occupied', temporarily_unavailable: 'Temporarily unavailable',
};
class JudgmentCliError extends Error {
  readonly category: CliErrorCategory;
  constructor(category: CliErrorCategory, fact: string, nextAction: string) {
    const f = fact.trim().replace(/[。.]+$/u, ''), n = nextAction.trim().replace(/[。.]+$/u, '');
    super(`${CATEGORY_TEXT[category]}: ${f}. Next: ${n}.`);
    this.name = 'JudgmentCliError';
    this.category = category;
  }
}

const HELP = [
  'Usage: node <skill_dir>/tools/judgment.ts calibrate --input <records_json> [--out <stats_json>]',
  '',
  'Options (separate option names and values with a space; do not use =):',
  '  --input <records_json>   JSON file containing judgment and observed outcome records (read-only)',
  '  --out <stats_json>       Optional output file (created with mode 0600 if absent)',
].join('\n');

export interface JudgmentCliIo {
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

async function readRegularJson(filePath: string): Promise<unknown> {
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile()) throw new JudgmentCliError('invalid_parameters', '--input is not a regular file', 'Pass a real file path');
    if (info.size > MAX_INPUT_BYTES) throw new JudgmentCliError('invalid_parameters', '--input exceeds the 16 MiB limit', 'Split the input file and retry');
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile());
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof JudgmentCliError) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new JudgmentCliError(
      code === 'ENOENT' ? 'not_found' : code === 'EACCES' ? 'permission_denied' : 'invalid_parameters',
      `Failed to read or parse --input (${code ?? 'JSON'})`,
      'Check the file path and UTF-8 JSON syntax and retry',
    );
  } finally {
    await handle?.close().catch(() => {});
  }
}

function parseRecords(raw: unknown): JudgeCalibrationRecord[] {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'object' && raw !== null && Array.isArray((raw as { records?: unknown }).records) ? (raw as { records: unknown[] }).records : null);
  if (!list) throw new JudgmentCliError('invalid_parameters', '--input must be a record array or {"records":[...]}', 'Fix the record structure and retry');
  return list as JudgeCalibrationRecord[];
}

export async function runJudgmentCli(argv: readonly string[], io: JudgmentCliIo = {}): Promise<number> {
  const out = io.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const errOut = io.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));
  try {
    if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
      out(HELP);
      return 0;
    }
    if (argv[0] !== 'calibrate') {
      throw new JudgmentCliError('invalid_parameters', `Unknown subcommand ${argv[0]}`, 'Use: calibrate --input <records_json>');
    }
    let inputPath: string | undefined;
    let outPath: string | undefined;
    for (let i = 1; i < argv.length; i += 1) {
      const tok = argv[i]!;
      if (tok === '--help' || tok === '-h') {
        out(HELP);
        return 0;
      }
      if (tok.includes('=')) throw new JudgmentCliError('invalid_parameters', `Option ${tok} must not use '='`, 'Separate option name and value with a space');
      const val = argv[i + 1];
      if ((tok !== '--input' && tok !== '--out') || !val || val.startsWith('--')) {
        throw new JudgmentCliError('invalid_parameters', `Invalid option or missing value: ${tok}`, 'Use: --input <records_json> [--out <stats_json>]');
      }
      if (tok === '--input') inputPath = val;
      else outPath = val;
      i += 1;
    }
    if (!inputPath) throw new JudgmentCliError('invalid_parameters', 'Missing --input <records_json>', 'Pass the calibration records JSON file path');
    const report = computeCalibrationStats(parseRecords(await readRegularJson(inputPath)));
    const jsonText = `${JSON.stringify(report, null, 2)}\n`;
    if (outPath) await writeFile(outPath, jsonText, { flag: 'wx', mode: 0o600 });
    out(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    errOut(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main ?? process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await runJudgmentCli(process.argv.slice(2));
}
