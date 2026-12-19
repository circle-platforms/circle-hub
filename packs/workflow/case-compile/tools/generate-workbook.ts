// Thin CLI wrapper over ../functions/generate-workbook.ts kept per Ruling 1 for external verification harnesses.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatClientCallError } from '../functions/client-cli.ts';
import { parseCliOptions } from '../functions/text.ts';
import { SYSEXITS, clientErrorExitCode } from '../functions/sysexits.ts';
import {
  contractFailureMarkers,
  generateWorkbookFile,
  passReviewInputs,
  satisfiedRecipe,
  satisfiedRecipes,
  type GeneratedWorkbookResult,
} from '../functions/generate-workbook.ts';

export { contractFailureMarkers, generateWorkbookFile, passReviewInputs, satisfiedRecipe, satisfiedRecipes, type GeneratedWorkbookResult };

export async function main(argv: string[]): Promise<number> {
  try {
    const args = parseCliOptions(argv, { run: true, result: true, submission: true, out: true, contract: false, profile: false, inventory: false }, 'node <skill目录>/tools/generate-workbook.ts --run <运行目录> --result <运行目录>/result.json --submission <运行目录>/submission.json --out <目标.xlsx>');
    const out = await generateWorkbookFile({
      runDir: args.run!,
      resultPath: args.result!,
      submissionPath: args.submission!,
      outPath: args.out!,
      ...(args.contract !== undefined ? { contractPath: args.contract } : {}),
      ...(args.profile !== undefined ? { profilePath: args.profile } : {}),
      ...(args.inventory !== undefined ? { inventoryPath: args.inventory } : {}),
    });
    process.stdout.write(JSON.stringify(out) + '\n');
    return SYSEXITS.EX_OK;
  } catch (error) {
    process.stderr.write(formatClientCallError(error) + '\n');
    return clientErrorExitCode(error);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = await main(process.argv.slice(2));
