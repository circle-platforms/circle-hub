// Packaging entrypoint of the bundled hub-doc skill pack.
//
//   node packs/skill/hub-doc/api.ts check | sign | stage <directory>
import { fileURLToPath } from 'node:url';

export const PACK_ID = 'hub-doc';
/** Absolute path of the pack's source directory, with a trailing separator. */
export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));

if (import.meta.main) {
  const { packagingCli } = await import('../../workflow/case-review/packaging.ts');
  process.exitCode = await packagingCli({ [PACK_ID]: PACK_DIR }, process.argv.slice(2));
}
