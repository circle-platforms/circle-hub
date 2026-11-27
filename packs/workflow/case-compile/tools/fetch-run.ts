// Thin CLI wrapper over ../functions/fetch-run.ts kept per Ruling 1 for external verification harnesses.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failCall, parseCliOptions } from '../functions/text.ts';
import { RUN_ID } from '../functions/generated/skills/run-tools/hub-client/index.ts';
import { formatClientCallError, parseHubOrigin } from '../functions/client-cli.ts';
import { downloadRetryControl, readTokenFromStdin, requireBearerToken, type RetryControl } from '../functions/hub-retry.ts';
import { assertEmptySourceOutput } from '../functions/source-materials.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import { fetchRunInputs, fetchRunToDir, type RunInputs } from '../functions/fetch-run.ts';

export { fetchRunInputs, fetchRunToDir, type RunInputs };

export async function main(argv: string[], readToken: () => Promise<string> = readTokenFromStdin, retry?: RetryControl): Promise<number> {
  try {
    const args = parseCliOptions(argv, { hub: true, run: true, out: true }, 'fetch-run.ts --hub <MCP地址> --run <运行编号> --out <新的空目录>') as Record<string, string>;
    if (!RUN_ID.test(args.run)) failCall('invalid_parameters', '--run 不是声明格式的运行编号', '请使用本次用例重组或脚本编写的编号后重试');
    const origin = parseHubOrigin(args.hub);
    await assertEmptySourceOutput(args.out);
    const bearer = await requireBearerToken(readToken);
    const out = await fetchRunToDir({ origin, bearer, run: args.run, out: args.out }, downloadRetryControl(args.out, retry));
    process.stdout.write(JSON.stringify(out) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(formatClientCallError(error) + '\n');
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
