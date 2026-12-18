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
export { alternativeLines, inverseLine, inverseLines, isGlobalOnlyCommand, isSessionTransitionCommand, readCommandPolicy, within, type CommandLexerPolicy, type CommandPolicy } from './functions/modules/command-check/command-policy.ts';
export { commandIdentity, commandTokens, compileGrammar, lexerParamRefusal, parseCommandState, type CommandDefinition, type CommandGrammar, type CommandGrammarOptions, type CommandLexer } from './functions/modules/command-check/grammar.ts';
export { readValueDomainClaims, valueDomainRefusals, type ValueDomainClaim, type ValueDomainRefusal } from './functions/modules/command-check/value-domain.ts';
export { BASE_IR_SCHEMA, PLAN_IR_SCHEMA_VERSION, assertNoLoweredLiterals, deriveInverseCommand, lowerPlanIr, specializePlanIrSchema, type AddressBindingRole, type AddressBindingSpec, type AddressFamily, type AddressServiceSelector, type CleanupMode, type IrCall, type LoweredPlanPayload, type LoweringBed, type LoweringContract, type LoweringDevice, type LoweringIface, type LoweringLease, type LoweringPolicy, type LoweringProfile, type LoweringRunnerCleanup, type ManualCleanupSpec, type ModelPlanIr, type PlanLoweringContext, type PlanLoweringProblem, type PlanReviewFlag, type QuoteLocator } from './functions/modules/plan-lowering/index.ts';

export const PACK_DIR = fileURLToPath(new URL('./', import.meta.url));
if (import.meta.main) process.exitCode = await packagingCli({ 'command-tools': PACK_DIR }, process.argv.slice(2));
