import { fileURLToPath } from 'node:url';
import { packagingCli } from '../../workflow/case-review/packaging.ts';

export * from './functions/modules/judgment/index.ts';
export const PACK_ID = 'judge-tools';
export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
if (import.meta.main) process.exitCode = await packagingCli({ 'judge-tools': PACK_DIR }, process.argv.slice(2));
