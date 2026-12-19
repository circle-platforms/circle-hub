import { constants } from 'node:fs';
import { open, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { formatCallError } from '../functions/generated/skills/run-tools/http-resilience/index.ts';
import {
  computeCalibrationStats,
  type JudgeCalibrationRecord,
} from '../functions/modules/judgment/index.ts';

const MAX_INPUT_BYTES = 16 * 1024 * 1024;
const HELP = [
  '用法: node <skill_dir>/tools/judgment.ts calibrate --input <records_json> [--out <stats_json>]',
  '',
  '选项（带值选项使用空格分隔，不用 = 连接）:',
  '  --input <records_json>   含判断与设备实测结局记录数组的 JSON 文件（只读）',
  '  --out <stats_json>       可选输出文件（不存在时以 0600 新建）',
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
    if (!info.isFile()) throw new Error(formatCallError('参数无效', '--input 不是常规文件', '请传入真实文件路径'));
    if (info.size > MAX_INPUT_BYTES) throw new Error(formatCallError('参数无效', '--input 超过 16 MiB 上限', '请拆分输入文件后重试'));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await handle.readFile());
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (error instanceof Error && error.message.includes('：')) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    throw new Error(formatCallError(
      code === 'ENOENT' ? '不存在' : code === 'EACCES' ? '无权限' : '参数无效',
      `无法读取或解析 --input（${code ?? 'JSON'}）`,
      '请检查文件路径及 UTF-8 JSON 格式后重试',
    ));
  } finally {
    await handle?.close().catch(() => {});
  }
}

function parseRecords(raw: unknown): JudgeCalibrationRecord[] {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'object' && raw !== null && Array.isArray((raw as { records?: unknown }).records) ? (raw as { records: unknown[] }).records : null);
  if (!list) throw new Error(formatCallError('参数无效', '--input 须为记录数组或 {"records":[...]}', '请修正记录结构后重试'));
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
      throw new Error(formatCallError('参数无效', `未知子命令 ${argv[0]}`, '请使用 calibrate --input <records_json>'));
    }
    let inputPath: string | undefined;
    let outPath: string | undefined;
    for (let i = 1; i < argv.length; i += 1) {
      const tok = argv[i]!;
      if (tok === '--help' || tok === '-h') {
        out(HELP);
        return 0;
      }
      if (tok.includes('=')) throw new Error(formatCallError('参数无效', `选项 ${tok} 不允许使用 = 连接`, '请改用 --选项 值'));
      const val = argv[i + 1];
      if ((tok !== '--input' && tok !== '--out') || !val || val.startsWith('--')) {
        throw new Error(formatCallError('参数无效', `无效选项或缺少值：${tok}`, '请使用 --input <records_json> [--out <stats_json>]'));
      }
      if (tok === '--input') inputPath = val;
      else outPath = val;
      i += 1;
    }
    if (!inputPath) throw new Error(formatCallError('参数无效', '缺少 --input <records_json>', '请传入判断标定记录文件路径'));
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
