import { fileURLToPath } from 'node:url';
import { packagingCli } from '../../workflow/case-review/packaging.ts';

export {
  blockPositions,
  buildDualTrackAnswer,
  formatVerifyReport,
  LOOKUP_BOUNDS,
  lookupCommandQa,
  lookupHeads,
  lookupParam,
  stripInlineProvenanceTags,
  verifyCommands,
  type BlockPosition,
  type CommandEvidenceStatus,
  type CommandQaOutput,
  type LookupRun,
  type LookupSource,
  type SearchedScope,
  type VerifyCommandResult,
} from './functions/cmd-lookup.ts';
export { lockedTree, selectedCatalog, SELECTION_LIMIT, UNREADABLE_PATH, type LockedTree, type SelectedCatalog } from './functions/modules/command-check/catalog-selection.ts';
export { ENTRY_HEADING, entryLines, inSourceOrder, knowledgeFiles, nodeLines, sourceLines, type EntryText, type RunKnowledge } from './functions/modules/command-check/knowledge-text.ts';
export { alternativeLines, inverseLine, inverseLines, readCommandPolicy, within, type CommandPolicy } from './functions/modules/command-check/command-policy.ts';
export { commandIdentity, commandTokens, compileGrammar, parseCommandState, type CommandDefinition, type CommandGrammar } from './functions/modules/command-check/grammar.ts';
export { readValueDomainClaims, valueDomainRefusals, type ValueDomainClaim, type ValueDomainRefusal } from './functions/modules/command-check/value-domain.ts';

export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
if (import.meta.main) process.exitCode = await packagingCli({ 'command-tools': PACK_DIR }, process.argv.slice(2));
