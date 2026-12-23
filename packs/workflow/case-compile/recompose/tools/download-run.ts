import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { downloadRunRetrying, getRetrying, readTokenFromStdin, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import { CallFailure, inEnglish, isRecord, parseCliOptions } from '../functions/text.ts';

async function saveRunReference(origin: string, bearer: string, run: string, out: string, retry?: RetryControl): Promise<string | undefined> {
  const bytes = await getRetrying(`${origin}/run-export/${run}/run`, bearer, retry);
  let exported: unknown;
  try { exported = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw new CallFailure('temporarily_unavailable', 'Hub 返回的运行导出不是合法的 UTF-8 JSON', '请维护者恢复这个运行的导出后重试', inEnglish('Run reference response is not valid UTF-8 JSON', 'Ask maintainer to restore run export, then retry reading run_reference')); }
  if (!isRecord(exported) || typeof exported.run_reference !== 'string' || !exported.run_reference) return undefined;
  await writeFile(join(out, 'references.json'), Buffer.from(JSON.stringify({ schema: 'run-references@1', run, run_reference: exported.run_reference }, null, 2) + '\n'), { flag: 'wx', mode: 0o600 });
  return exported.run_reference;
}

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, retry?: RetryControl): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, run: true, out: true }, 'download-run.ts --hub <MCP URL> --run <run ID> --out <new empty dir>') as Record<string, string>;
    if (!RUN_ID.test(args.run)) throw new CallFailure("invalid_parameters", '--run 不是运行的编号', '用用例重组运行的编号写 --run 后重试', inEnglish('--run is not a valid run ID', 'Pass the recomposition run ID as --run and retry'));
    const origin = parseHubOrigin(args.hub);
    const bearer = await requireBearerToken(readToken);
    const { files, ...report } = await downloadRunRetrying(origin, bearer, args.run, args.out, retry);
    const runReference = await saveRunReference(origin, bearer, args.run, args.out, retry);
    process.stdout.write(JSON.stringify({ ...report, ...(runReference ? { run_reference: runReference } : {}), written: Object.keys(files).length + (runReference ? 1 : 0) }) + '\n'); return 0;
  } catch (error) { process.stderr.write(formatClientCallError(error) + '\n'); return 1; }
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
