// Public surface of the generic automation-platform system pack and MCP server.
//
//   node packs/system/automation-platform/api.ts check | sign | stage <directory>
import { fileURLToPath } from 'node:url';

export const PACK_ID = 'automation-platform';
export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));

export * from './functions/reads.ts';
export * from './types.ts';
export { hostReadRefusal } from './readonly-linux.ts';
export { sameProgramDocument } from './environment-documents.ts';
export * from './precheck.ts';
export * from './store.ts';
export * from './mcp-server.ts';
export * from './hub-backing.ts';
export * from './component.ts';

if (import.meta.main) {
  const { packagingCli } = await import('../../workflow/case-review/packaging.ts');
  process.exitCode = await packagingCli({ [PACK_ID]: PACK_DIR }, process.argv.slice(2));
}
