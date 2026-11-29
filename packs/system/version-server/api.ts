// Public surface of the generic version-server system pack and MCP/upgrade runtime.
//
//   node packs/system/version-server/api.ts check | sign | stage <directory>
import { fileURLToPath } from 'node:url';

export const PACK_ID = 'version-server';
export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));

export * from './functions/reads.ts';
export * from './types.ts';
export * from './catalog.ts';
export * from './mcp-server.ts';
export * from './upgrade.ts';

if (import.meta.main) {
  const { packagingCli } = await import('../../workflow/case-review/packaging.ts');
  process.exitCode = await packagingCli({ [PACK_ID]: PACK_DIR }, process.argv.slice(2));
}
