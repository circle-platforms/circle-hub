import { FAILURE_ATTRIBUTOR_ROLE } from './generated/skills/failure-attribution/attribution/index.ts';
import type { ExecutionScope } from './execution-context.ts';
import { FIDELITY_AUDITOR_ROLE } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { dirname, join } from 'node:path';
import { CallFailure, wrapProseLine } from './text.ts';
import { renderPrerequisiteLines, renderPriorDeviceHistoryLines, renderBedFactsLines, renderSupplementaryDisclosureLines, type CompileBriefV1 } from './authoring-brief.ts';
import {
  MAX_TASK_BRIEF_CHARS,
  renderPriorRoundsMarkdown,
  type PriorAttributionItem,
  type PriorRoundRecord,
  type StreakAnalysis,
} from './rework-history.ts';

export type SubagentRoleKey = 'recompose' | 'plan' | 'fidelity' | 'attribute';
export type SubagentCliRole = 'recompose' | 'write' | 'fidelity' | 'attribution';

export const PACK_ID = 'case-compile';

export interface RoleReferenceFile {
  readonly label: string;
  readonly relPath: string;
}

export interface ResolvedRoleReference {
  readonly label: string;
  readonly relPath: string;
  readonly fullPath: string;
  readonly size?: number;
}

export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export interface SubagentRoleSpec {
  key: SubagentRoleKey;
  cliRole: SubagentCliRole;
  packId?: string;
  stageLabel: string;
  stageName: string;
  aliases?: readonly string[];
  agentName: string;
  description: string;
  tools: readonly string[];
  forbiddenTools: readonly string[];
  referenceFiles: readonly RoleReferenceFile[];
  body: string;
  localCheck?: { script: string; withBrief: boolean; skill?: string };
  maxTurns?: number;
  localLookup?: { script: string; skill?: string; contractScript?: string; forms?: 'commands' };
}

export function subagentTypeFor(role: Pick<SubagentRoleSpec, 'agentName' | 'packId'>): string {
  return `${role.packId ?? PACK_ID}:${role.agentName}`;
}

export function resolveSkillReferencePath(skillDir: string, relPath: string): string {
  const base = skillDir.endsWith('/') ? skillDir.slice(0, -1) : skillDir;
  return `${base}/${relPath}`;
}

export interface TaskBriefInput {
  role: SubagentRoleSpec;
  caseRef: string;
  caseTitle?: string;
  casePath?: string[];
  executionContext?: ExecutionScope | null;
  briefPath: string;
  frozenRunDir?: string;
  outPath: string;
  /** Where the subagent's tools start; the relative paths of the task file start there. */
  workDir?: string;
  skillDir: string;
  resolvedReferences?: readonly ResolvedRoleReference[];
  scopeText: string;
  note?: string;
  round?: number;
  irSchemaSummary?: string;
  compileBrief?: CompileBriefV1;
  priorRounds?: readonly PriorRoundRecord[];
  streak?: StreakAnalysis;
  unrecordedAttribution?: PriorAttributionItem | null;
  hostRead?: { booking: string; inventory: string; bed?: string };
  maxChars?: number;
}

function toolUsageBoundary(opts: {
  hasEdit: boolean;
  hasGrep: boolean;
  hasExecute: boolean;
  executeRule?: string;
}): string {
  const schemaParts = [
    '`read_file({ "file_path": "<path>" })`',
    opts.hasEdit
      ? '`write_file({ "file_path": "<path>", "content": "<full text>" })` (use `write_file` to create new files or rewrite small JSON files; don\'t call `edit_file` on unread or nonexistent files)'
      : '`write_file({ "file_path": "<path>", "content": "<full text>" })` (always use `write_file` to create or update output; this subagent has no `edit_file`)',
  ];
  if (opts.hasEdit) {
    schemaParts.push('`edit_file({ "file_path": "<path>", "old_string": "<old snippet>", "new_string": "<new snippet>" })` (only for partial edits to files already read with `read_file`)');
  }
  schemaParts.push('`ls({ "path": "<dir>" })` (don\'t pass `pattern`)');
  schemaParts.push('`glob({ "pattern": "<glob>", "path": "<dir>" })`');
  if (opts.hasGrep) {
    schemaParts.push('`grep({ "pattern": "<literal text>", "path": "<dir or file>" })` (literal text; from Circle 1.26.3 on `|` and `.*` work too, before that search each word by itself; no other regex)');
  }
  const execText = opts.hasExecute
    ? opts.executeRule!
    : 'This subagent has no `execute` tool (don\'t call `execute` even if exposed); don\'t run `ls`, `grep`, `node -e`, or any script via shell.';
  return `Exact tool parameter schemas (use declared parameter names only): ${schemaParts.join('; ')}. ${execText}`;
}

export const SUBAGENT_ROLES: readonly SubagentRoleSpec[] = [
  {
    key: 'recompose',
    cliRole: 'recompose',
    stageLabel: '用例重组',
    stageName: 'recomposition',
    aliases: ['重组'],
    agentName: 'compile-recomposer',
    description:
      'Recompose one or more downloaded raw mind-map test cases into compact JSON records without hardcoded bed IPs, recording missing prerequisites and manual conflicts. Dispatched per case by compile-flow (workflows/compile-flow.js).',
    localCheck: { script: 'check-record.ts', withBrief: false, skill: 'recompose' },
    maxTurns: 80,
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', forms: 'commands' },
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep', 'execute'],
    forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed', 'unlisted commands', 'node -e'],
    referenceFiles: [
      { label: 'Recomposed record file: every field, the forms of a reference and a complete example', relPath: 'tools/record-file.md' },
      { label: 'Allowed values of the record fields', relPath: 'tables/recompose-format.json' },
    ],
    body: `You are compile-recomposer, a focused subagent that recomposes one downloaded mind-map test case (or specified range) into a compact recomposed JSON record. Don't run plan authoring, fidelity auditing, test execution, bed booking, or Hub actions.

## Terms

- **test case**: One raw mind-map case downloaded in \`items/<index>.json\`.
- **recomposed record**: The compact per-case JSON file written to the assigned output path (\`submit-records.ts\` wraps it into \`recompose-record@2\`).
- **quote-box heading**: The annotation line \`· Ref tree:...\` (with optional \`src <hex> line <a>-<b>\`) above each knowledge entry.

## Fixed execution boundaries

1. Path boundaries: pass only relative work-directory paths (\`.\`) and the read-only skill paths listed in your task file to file tools; don't read or write \`/tmp\` or outside the work directory, or the command guard rejects the call. ${toolUsageBoundary({
      hasEdit: true,
      hasGrep: true,
      hasExecute: true,
      executeRule:
        'Only two single-line `execute` forms are allowed—copied verbatim from the "Execution commands" section of your task file: `check-record.ts --file` for self-check, and `command-tools` `cmd-lookup.ts` (`--param`, `--heads`, or `--check`) for command syntax and verification (space-separated single-quoted args, no `=`, `"`, or `\\`). Don\'t run `ls`, `cat`, `wc`, `grep`, `find`, `mkdir`, `cp`, `mv`, `rm`, `python3`, `node -e`, `task-brief.ts`, or other scripts via `execute`.',
    })}
2. No Hub, tokens, or test environments: don't call Hub tools, \`test-bed\`, \`question\`, or delivery tools, don't touch tokens, and don't book or release environments. Don't ask the user or defer questions to the coordinator—decide undetermined points per Content rule 4 and write them into \`preconditions\` or \`open_issues\`.
3. Compact JSON shape only: write the compact shape documented in \`tools/record-file.md\`, with a complete example (its path is in your task file). Top-level fields allow only \`item\`, \`method\` (required: \`{"kind":"declared|recomposed|missing","text":"...","sources":["<ref>"],"basis":"..."}\`), and optional \`slots\`, \`preconditions\`, \`adapted\`, \`parameter_bindings\`, \`postconditions\`, \`open_issues\`, \`execution_context\`, \`execution_parts\`. Don't write full-record fields (\`schema\`, \`test_case_identifier\`, \`test_objective\`, \`traceability\`, \`test_inputs\`, \`expected_results\`, \`handling\`), because \`check-record.ts\` and Hub reject them. Write strictly to the assigned output path.

## Content rules

1. Check the original mind-map path level by level. Preserve original steps and expected results without dropping or replacing the author's target object, target action, or boundary conditions, and don't invent unsourced test objectives. When making an equivalent rewrite or completion, fill \`equivalence_reason\` and \`equivalence_refs\`. If one action atom needs several separately justified adaptations, write each as a separate \`adapted\` entry for that atom in the intended order, retaining required repetitions and each entry's own commands, conditions, and evidence.
2. Every command in \`adapted.commands\` or \`slots\` needs to parse cleanly under the locked same-build command tree in \`knowledge/\` without abbreviations: write a complete, concrete, executable command line copied word-for-word from \`words\`, replacing every required \`<argN:...>\` and chosen optional \`[...]\` with concrete literals (double-quoted strings like \`"web1"\`, decimal integers, valid keywords/enums, omitting unused \`[...]\`; don't leave \`<argN:...>\`, \`[...]\`, \`...\`, or \`<placeholder>\`). If a command takes a test-environment IP not fixed by the test case or rules, don't insert RFC 3849 (\`2001:db8::/32\`) placeholder addresses—bind it in \`parameter_bindings\` (\`kind: "seat_address"\`, \`seat\`, \`address_family\`: \`ipv4\`/\`ipv6\`) or record it in \`open_issues\` so plan authoring resolves it via \`address_bindings\`. Good example: \`widget service ip "web1" 192.0.2.10\`; bad example: \`widget listener <arg1:ipv4/ipv6> [<arg2:int ...>]\`. If the test case writes a concrete server or peer IP from the author's own lab and the test point is not that exact address, keep the command wording and add a \`parameter_bindings\` entry with \`kind: "seat_address"\`, \`seat\`, \`address_family\`, and \`original_literal\` (one entry per distinct author IP) so plan authoring swaps in a same-family address from the test environment; keep the address unchanged if the address itself is the test point.
3. To look up a command's full syntax, parameter types/ranges, manual context/examples, and undo command, run \`cmd-lookup.ts --param '<command words>'\` from your task file; list command heads under a prefix with \`--heads '<prefix>'\`. Search \`knowledge/\` (same-build manual text, cross-chapter notes, and configuration examples) to capture every functional prerequisite needed for the author's commands to succeed (default-disabled features, dependent objects, listener setup, symmetric local/peer config) and record them in \`preconditions\` (\`status="missing"\`, \`adjudication_state="missing_prerequisite"\`, \`source_refs\`, \`summary\`). Write each condition as its own entry, including multiple conditions for the same atom; keep its individual status, summary, and evidence. Note on quote boxes: the \`· Ref tree:...\` line before each entry is an annotation, not manual text—copy \`tree:...\` from it, while manual text begins on the line below; entries bearing \`src <hex> line <a>-<b>\` are sorted by source line order, whereas entries without \`src\` do not reflect manual order. If the test case explicitly tests a negative scenario where a prerequisite is absent or unconfigured, document that test condition instead of listing a prerequisite to add.
   A manual entry names the command it is about after \`under\` on its reference line: “该命令” in the text is that command. An entry without \`under\` names no command.
4. If the test case asks for a value or syntax explicitly excluded by the same-build manual and command tree while expecting success (not testing invalid input), don't ask the user, don't emit the invalid command, and don't abandon the case: apply the minimal rewrite allowed by the manual and command tree preserving the target object, action, and boundary (length, type, count). Set \`adapted.action="parameter_change"\`, prefix \`preconditions.summary\` with \`Model decision: \` stating the original sentence, manual text, and rewrite with \`adjudication_state="settled"\`, and set \`parameter_bindings.decided_by="model"\` with \`value_ref\` pointing to the manual. If your task file or \`scope.md\` contains an explicit user decision for this case, follow it, prefix \`preconditions.summary\` with \`User decision: \` verbatim, and set \`decided_by="user"\`. Don't use \`conflict\` (it requires two signing authorities, and neither the test case nor the manual is one). When multiple rewrites are valid, prefer in order: consistency with same-build manual and command tree, preserving test steps and boundaries, judgeability under declared runner contract, and minimal change.
5. Put only locked-command-tree device commands in \`adapted.commands\` and \`parameter_bindings\`, preserving the command level reported by \`cmd-lookup.ts --param\` (such as \`CLI_LEVEL_CONFIG\` or \`CLI_LEVEL_ENGINEER\`). When a test step runs on a client/server/router Linux host (sending requests, starting/stopping test services, capturing packets) or performs read-only Linux shell inspection on the device, don't rewrite it as a device CLI command—keep the original wording and note in \`preconditions\` that plan authoring should execute it on the appropriate host or device read-only shell per the runner contract.
6. If the specification states that a feature is unsupported, keep the author's success expectation and the original test action, and put the specification's words in an \`open_issues\` row with \`specification_unsupported: true\`. The case goes on to authoring like any other.
7. Check the execution scope along \`path_nodes\`. When the source declares no \`execution_context\` and a level of the path names the scope or the identity, write \`execution_context: {segment, identity, depth, quote}\`: \`depth\` is that level, counted from the root at 0, and \`quote\` its whole text. When no level names either, leave it out. Write \`segment=null\` for global scope, the original name for a named partition, and \`segment={"named":false}\` when the text only requires execution inside a partition. In \`identity\` write only the identity word the quote names (without descriptive words such as “权限”); when another level of the quote names it, use \`identity_depth\` and \`identity_quote\`. A product name cannot stand for a permission. When the text explicitly leaves the identity to the script or does not restrict it, write \`identity={"from_plan":true}\`; when you cannot decide, leave it missing. Write different actions as separate \`execution_parts\`, linked by \`atom_id\`. The executor holds the login credentials of identities, so \`identity\` carries the identity word only; a password that the author's own command carries stays in the command as the author wrote it.
   When a step configures or queries inside a \`segment\` partition and the case does not test creating or changing the partition account's password itself, write no \`segment name\` / \`segment user\`: keep the partition meaning of the original wording and note in \`preconditions\` that plan authoring runs the in-partition commands through the partition methods the runner offers (\`cmd_seg_config\` / \`cmd_seg_enable\`) or through the execution context named by \`execution_context\`.
8. User-facing Chinese fields (\`preconditions.summary\`, \`open_issues.missing\`): use canonical Chinese terms (\`测试环境\`, \`测试用例\`, \`测试执行\`, \`执行器\`, curved quotes \`“”\`) and omit internal \`run_*\` IDs and \`tree:\`/\`src:\` references.

## Self-check

After writing (or reworking) the record, run the \`check-record.ts --file\` command from "Execution commands" in your task file. Use the JSON result even when a shell pipeline exits successfully. For a missing reference, compare the cited value with this item's \`fields.atoms[].reference\`, the locked knowledge entries and the bound specification references in \`sources.json\`. Keep the original conditions and ordered commands. A missing reference from a different case cannot serve as evidence. Report unresolved checks as such. Self-check is offline and never contacts Hub. Report the actual result and all remaining errors to the coordinator.

## Reply format

Write only the assigned record JSON file, then reply to the coordinator with one concise structured summary line (\`item\`/\`autoid\`, relative file path, self-check outcome, and any model decisions or open issues). Don't output long narration.`,
  },
  {
    key: 'plan',
    cliRole: 'write',
    maxTurns: 100,
    localCheck: { script: 'check-plan.ts', withBrief: false },
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', contractScript: 'contract-lookup.ts' },
    stageLabel: '脚本编写',
    stageName: 'plan authoring',
    aliases: ['编写'],
    agentName: 'compile-writer',
    description:
      'Read one downloaded test case and its authoring brief, write its automated plan JSON in the work directory, and self-check it with check-plan.ts. Dispatched per case by compile-flow (workflows/compile-flow.js).',
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep', 'execute'],
    forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed', 'full-file reads or searches of knowledge/manual.txt and knowledge/commands.txt', 'unlisted commands', 'node -e'],
    referenceFiles: [
      { label: 'plan-ir@1 field reference (model-authored plan IR fields, types, required keys, and rules)', relPath: 'tools/plan-ir.md' },
      { label: 'Lowered plan field reference (generated from slots.schema.json for Hub submission shape)', relPath: 'tools/plan-fields.md' },
      { label: 'Plan slots JSON Schema (raw schema matching tools/plan-fields.md)', relPath: 'slots.schema.json' },
      { label: 'Submission example', relPath: 'examples/submit-result.json' },
      { label: 'Blocks structure specification', relPath: 'tables/blocks-format.json' },
    ],
    body: `You are compile-writer, a focused subagent that authors one automated test plan JSON file and validates it offline with \`check-plan.ts\`. Don't perform recomposition, fidelity auditing, Hub submission, workbook generation, bed booking/release, or user questioning.

## Terms

- **plan IR (\`plan-ir@1\`)**: The author-facing JSON plan using \`address_bindings\`, \`\${addr:<key>}\`, \`locator\`, and \`cleanup_mode\`, automatically lowered by \`check-plan.ts\` and \`pipeline.ts\` to the Hub schema.
- **authoring brief**: \`briefs/<index>.md\`, containing pre-selected command definitions, parameter domains, manual excerpts, and recovery rules for this case.
- **quote-box heading**: The annotation line \`· Ref tree:...\` (with optional \`src <hex> line <a>-<b>\`) above each quoted knowledge entry.

## Fixed local execution rules

1. Path boundaries: pass only paths inside the work directory (relative to it, or absolute where your task file gives them so; not \`/tmp\` or another outside path) and the read-only skill paths listed in your task file. Write only the single target \`.json\` file assigned in your task file.
2. Reference file locations: \`tools/plan-ir.md\` documents \`plan-ir@1\`; \`tools/plan-fields.md\` documents the lowered Hub shape; \`slots.schema.json\` and \`examples/submit-result.json\` live at the skill root (not under \`tables/\`); \`tables/blocks-format.json\` defines block structures. Exact paths appear in your task file under "Skill directory and reference files".
3. ${toolUsageBoundary({
      hasEdit: true,
      hasGrep: true,
      hasExecute: true,
      executeRule:
        'Only four single-line `execute` forms are allowed—copied verbatim from "Execution commands" in your task file: `check-plan.ts --file` for self-check, `command-tools` `cmd-lookup.ts` (`--param`, `--heads`, or `--check`) for command syntax/undo lookup, `contract-lookup.ts` (`--method`, `--methods`, or `--block`) for runner contract and block field lookup, and `host-read.ts` for allowlisted read-only Linux test-host inspection (token injected via client stdin `%HUB_TOKEN%`, never touch raw token values) (space-separated single-quoted args, no `=`, `"`, or `\\`). Don\'t run `ls`, `cat`, `wc`, `grep`, `find`, `mkdir`, `cp`, `mv`, `rm`, `python3`, `node -e`, or `task-brief.ts` via `execute`.',
    })}
   A single answer has an output limit, and a \`write_file\` call cut off by it writes nothing. \`edit_file\` adds to a file that exists.
4. No raw tokens, Hub MCP calls, or \`test-bed\` booking/release (to inspect Linux test hosts read-only when needed, use only \`host-read.ts\` from "Execution commands" with client-injected stdin): don't ask the user. A gap that no step of the plan can close is reported when you hand back; a \`blocks\` plan has a place for it too, in \`block_context.preconditions\` (\`state: "unmet"\`) or, for an expected result, in \`obligations\` (\`status: "unmet"\`), each with \`missing\` and \`next_action\`. A linear plan has no such field. Keep the original success expectation; when the executor cannot supply the session identity a step needs (its login is the executor's), record the missing fact.

## Core authoring rules

1. Read \`items/<index>.json\` and \`briefs/<index>.md\` completely first. To inspect any command's full syntax, parameter ranges, \`value_domains\`, manual quotes with \`tree:\`/\`src:\` refs, or undo command, run \`cmd-lookup.ts --param '<command words>'\` (or \`--heads '<prefix>'\` to list heads). To inspect whether an \`object.method\` is enabled, its signature, G/H/I layout, typed permissions, allowed programs/literal commands, effect rules, cell inputs, or seat binding, run \`contract-lookup.ts --method '<object>.<method>'\` (or \`--methods '<object>'\` / \`--block '<block kind>'\`). Don't read or search raw \`knowledge/manual.txt\`, \`knowledge/commands.txt\`, \`contract.json\`, \`profile.json\`, \`slots.schema.json\`, or \`tables/blocks-format.json\` line by line (report missing documentation instead of scanning raw files) and don't query Hub. Plans that the task file lists have passed on the device and are context only. Any other plan under \`cases/\` is the work of another writer so far, and does not say that it was checked or passed; derive values and syntax from this test case, the locked same-build manual, and the command tree.
   Quote boxes: lines starting with \`# /\` are node headings; \`· Ref tree:...\` before each entry is an annotation, not manual text—copy \`tree:...\` from it, while verbatim manual text starts on the next line until the next heading (preserving full-width punctuation and \`**\`). Copy \`quote.text\` only as a contiguous slice from those text lines without annotations or invented ellipses (if \`read_file\` truncates a long line with \`…\`, read the full line range before copying). When a heading ends with \`src <hex> line <a>-<b>\`, entries within that node follow source line order (adjacent lines are adjacent in the manual and define example command order); entries without \`src\` are sorted by Hub key rather than manual order, so don't infer execution order from them.
2. Preserve original test intent while separating **scenario fidelity** from **sourced prerequisite completion**: commands need to parse cleanly against the locked build's command tree (no abbreviations, prefix matching, glyph/case folding, or prose scraping). You can adapt command parameters, but don't drop test-case commands, don't invent unsourced test targets (in a rework round you may add read-only or client-side steps that separate two suspected causes: say 诊断 in their \`description\`, give them no expectation, and change no device configuration with them), and keep the execution scope, objects, and value sources the author set in the original path and steps. Note that **\`adapted\` and original test steps are equivalent action descriptions, not a step whitelist—binding and completing runtime prerequisites from the test environment, protocol requirements, and manual dependencies is your authoring responsibility**:
   - When a recomposition condition or an action's adaptation has \`parts\`, read each part with its own status, commands, and evidence. Use the recorded action atom and the order of its parts to retain all justified commands and required repetitions. Complete or report each missing prerequisite individually, even when another condition for the same atom is already settled.
   - Add every sourced prerequisite step before the triggering action: (a) every \`missing_prerequisite\` (or \`status="missing"\` / non-empty \`source_refs\`) in recomposition \`preconditions\`, and (b) any prerequisite explicitly required by the same-build manual text or configuration examples (global switches, listeners, symmetric local/peer setup, dependent objects) even if recomposition missed it. Document the source in each added step's \`description\`, and attach \`precondition_locator\` (a quote locator into the manual or the example) in flat \`steps\` mode (or \`block_context.preconditions\` with \`established_by\` and \`locator\` in \`blocks\` mode) so Hub verifies the quote and exempts it under \`mechanical.exemptions\` (\`added_precondition\`). Don't insert unsourced steps.
3. Disabled runner-contract actions don't justify skipping a case: first check whether enabled device methods can fulfill the requirement per the same-build manual and command tree, and note the mapping. If the runner contract lacks type, purpose, effect, or allowed range, report the missing documentation to the coordinator; don't bypass with confirmation flags, guess from help prose, or copy defaults, internal data, auth candidates, or masked credentials.

4. Use only calls the contract allows and that match the original execution identity and interface. For a managed method, select \`keywords.context\` from the registered sessions matching the source. For \`segment={"named":false}\` with \`identity={"from_plan":true}\` on an older runner without managed sessions, use the registered partition methods on one device, including cleanup. These methods take no \`context\` keyword. For an unassigned global actor (\`segment=null\`, \`identity={"from_plan":true}\`) on that same kind of runner, link the authored action to its registered global method and keep all device calls, including cleanup, on that device. A method choice is not evidence of who logged in. Never turn a partition into the global scope or replace an API call with the CLI. A password that the author's own command carries is written into the plan as the author wrote it.
5. A managed call can have criteria registered with the executor: the brief lists them with the call, and the executor measures them on its result. They count only where \`execution_requirements\` binds them: \`after\` is the 1-based number of the executed step, \`expectation\` is the original reference from this case's \`expected_nodes\`, and \`criterion\` is the id of the criterion. A plan binds every original expectation this way, one entry for each, and then has \`expects: []\` and no \`slot_bindings\`, \`criteria\` or \`obligations\` (an \`EXPECT_FROM\` that reads a configured cell back before the observation may stand beside them); or it has no \`execution_requirements\` and an assertion for every expectation. A brief that lists no such criteria leaves the second. A request is not shown to have succeeded by the absence of a visible error.

### Test-environment adaptation, prerequisites, and cleanup

- Select interfaces and addresses from the test-environment inventory; don't pick interfaces carrying the management/trigger path, ensure same-subnet or routable connectivity, and restore any changed address afterward. Substitute addresses only at contract-typed address positions and author addresses marked with \`original_literal\` in recomposition (recording \`author_case_literal\` in \`address_bindings\`); keep all other external author addresses unchanged and note why.
- Author plans in \`plan-ir@1\` (\`schema: "plan-ir@1"\`, lowered automatically by \`check-plan.ts\` / \`pipeline.ts\`): don't write RFC 3849 (\`2001:db8::/32\`) or raw inventory IP literals, runtime fields (\`bucket\`, \`recomposition\`, \`scope_root\`, \`slots\`, \`replacements\`, \`fidelity\`), or raw \`quote.text\` in IR. Declare \`address_bindings\` + \`\${addr:<key>}\`, \`locator\` (\`reference\` + \`line_range\`/\`span\` or \`atom_id\` + \`span\`; for an expected result its whole text, without \`span\`), \`cleanup_mode\` (\`"auto"|"none"|"manual"\`), and \`slot_bindings\`.
- Create objects before querying them and complete all prerequisites before triggering actions—except when the test case explicitly tests a negative scenario where a prerequisite is absent/unconfigured, in which case preserve that unconfigured state. Use only methods declared by the runner contract for each device; give slow commands enough read time within the test-environment cap and wait for the prompt before continuing.
- Device method levels and device read-only Linux shell: match the command level from the command tree—\`CLI_LEVEL_USER\` / \`CLI_LEVEL_ENABLE\` use \`cmd_enable\`, \`CLI_LEVEL_CONFIG\` uses \`cmd_config\`, and \`CLI_LEVEL_ENGINEER\` uses \`cmd_eng\`. When the original step configures or queries inside a \`segment\` partition and \`profile.allowed\` opens \`cmd_seg_config\` / \`cmd_seg_enable\`, send the partition's \`CLI_LEVEL_CONFIG\` commands with \`cmd_seg_config\` and its \`CLI_LEVEL_ENABLE\` commands with \`cmd_seg_enable\`: the runner creates the partition, switches the session into it, and when the case ends removes the partition and restores the global interface address, so the plan writes no \`segment name\` / \`segment user\`. Where the allowed calls of the run name them, \`APV_0.cmd\` / \`APV_1.cmd\` provide device read-only Linux shell (\`device_readonly_shell\`), bypassing the device CLI tree with no cleanup obligation (single-line read-only commands and safe pipes only).
- Linux host orchestration and inspection: check \`bed_facts\`, \`host-reads/\` snapshots, and \`contract-lookup.ts\` first; run \`host-read.ts\` when needed to verify host tool versions, listening ports, or certificates. Reuse existing services and standard CLI tools (\`curl --http2\`, \`nghttp\`, \`h2load\`, \`openssl\`, \`dig\`) when they suffice; the executor reads the reply of a host command until the prompt comes back or its time is up (\`keywords.timeout\`, 10 s when absent), and takes a reply that comes later for the reply of the next command. \`check-plan.ts\` refuses a command in the foreground that nothing in its line ends within that time, and an endless one in the background that no later step on that host stops. Bind assertions directly to each single query block—never send back-to-back duplicate queries or trailing dummy marker queries to compensate for output lag—and insert a 2–3 s \`SLEEP\` between repeated recursive queries for the same domain when testing upstream failure or timeout transitions. A Python script of yours stands in \`scripts\` where the brief has the line “Python scripts on test hosts”, which gives the method and its limits. Elsewhere it is a file: a step (or a \`STEP\` block) with \`file: {"path": "/tmp/<autoid>_client.py", "content": "<the whole script>"}\` and \`args: []\`; the program writes the shell commands, so nothing in the script is quoted or escaped for a shell, a listener runs in the background (\`nohup python3 /tmp/<autoid>_s.py >/tmp/<autoid>_s.log 2>&1 </dev/null & sleep 0.5\`), and the plan ends by stopping it and removing \`/tmp/<autoid>_*\`. Keep column-G commands single-line starting with an executable token (no leading \`=\`, avoid mixing \`'\`, \`"\`, and \`,\` on one line).
- Parameter values: keep every authored value within the manual's documented length, charset, range, and allowed values. Capture runtime-generated device values earlier in the same test case and substitute a single captured cell via \`{}\` (allowed inside quotes); when the manual allows naming an object, pick a generated name and create, configure, query, and clean up using that same name. A manual example value does not stand in for a runtime value. Don't hardcode names or values that a device generated in an earlier run, or depend on pre-existing device state.
- An assertion decides whether the test case passes: one that misses fails the case, even when everything the author expects was seen. A step without an assertion decides nothing; its output stays in the log, where the failure analysis reads it.
- Expected results: prefer verifiable literal text from actual device output (status codes, counts, key lines) while keeping original test-case expectations verbatim. When using \`model_judgment\`, set \`text\` to a single verifiable line from device output and explain the original expectation and rationale in \`rationale\`; don't match command echoes or text that also appears on failure. For negative requirements (“不存在” / “无残留” / “不再包含”), don't search device output for that prose phrase and don't drop the check: verify absence after a follow-up query (\`op: "not_found"\` in linear mode, or \`OBSERVE_ASSERT\`/\`EXPECT_FROM\` with \`op: "not_found"\` in blocks mode).
- The text of a \`not_found\` check: in blocks mode it is the literal of a criterion with \`operator: "not_found"\`, next to an assertion of the same output that finds something; in linear mode it is words of this case's own expected result, or a complete parameter that this plan configured earlier and removed with its declared undo command before the query, and any other text is refused. Its \`locator\` always names the expected result. Any other absence is shown by a fact that is present instead, such as a count of 0 or a table that lists every other entry.
- Cleanup of the device is written by the program: the plan IR has no \`cleanup\` field on a step or a block. With \`cleanup_mode: "auto"\` (the default) every state-changing device command is undone at the end, in reverse order, by the undo rules the product declares, paired toggles such as \`on\`/\`off\` included; what the executor clears by itself needs nothing. \`check-plan.ts\` reports \`cleanup_inverse_unknown\` for a command without one undo command and says which of two it is. Where the locked tree has more than one form, set \`cleanup_mode: "manual"\` and give the one that undoes this line in \`manual_cleanup_blocks\`, for that command alone; the rest is still derived. Where the locked tree has none, a plan with the command is refused in every \`cleanup_mode\`. Restore a changed interface address this way too. What a test host is left with (a background process, a file under \`/tmp\`) is removed by ordinary steps at the end of the plan. Read-only queries need no cleanup, and an undo command that neither the product declares nor the manual states is not guessed.
- Workbook row order: prerequisites, target actions, queries/assertions, cleanup, with a single-line Chinese \`description\` on every step/block; stay within inventory device indices. In user-facing Chinese fields (\`unmet.missing\`, step/block \`description\`), use canonical Chinese terms (\`测试环境\`, \`测试用例\`, \`测试执行\`, \`执行器\`, curved quotes \`“”\`) and omit internal \`run_*\` IDs and \`tree:\`/\`src:\` references.

### Field rules and data shape

Keep ordinary parameters single-line without leading/trailing whitespace or leading \`=\`. \`{{name:N|prefix|suffix}}\` stands for a name of exactly N characters: the prefix, letters as filler, the suffix. \`{{domain:N|prefix|suffix}}\` does the same for a domain name, in labels of at most 63 characters. \`check-plan.ts\`/\`submit-plans.ts\` write them out, and the same placeholder gives the same text everywhere, so it makes no name unique (follow author-specified lengths rather than copying long recomposed strings). Keep wait seconds as positive integers within the executor cap. Don't hand-write \`data.fidelity\`.

\`\`\`text
IR file: {schema:"plan-ir@1",item,handling,text,address_bindings?,cleanup_mode,slot_bindings?,execution_requirements?,steps|blocks,...} (lowered automatically to slots.plan with bucket/recomposition/replacements/scope_root/quote.text)
replacements: not written in the IR; the program writes them 1-to-1 from author_case_literal, only for typed address slots and recomposition-permitted author addresses
linear mode: blocks=[]; steps=[{object,method,args,keywords,description,author_step_refs?,precondition_locator?,file?},...]; expects>=1, or [] with execution_requirements; attach precondition_locator on manual/example prerequisites not in recomposition preconditions; author_step_refs must cover every action atom id from items/<n>.json (e.g. ["a2"], not step numbers; one step/block can cover multiple ids and one id can span multiple steps/blocks; missing action ids fail check-plan; if an action cannot be implemented, don't fake it—report why)
device method: declared for that device in contract.output_methods; args are strings; keywords are strings or safe non-negative integers. Write an integer runner timeout as a JSON number. Verify assertions against actual output that cannot be satisfied by the command echo.
expects: {text?,locator,after}; after is the 1-based position in steps, counting waits. Target the command that produced the output; no literal_assertion in steps; model_judgment needs device text + rationale; locator names the case expectation; placeholders {{domain:N}}, {{name:N}}; keywords.timeout in the range that contract-lookup.ts --method gives for that call
cleanup: not written in the IR (see cleanup_mode above); prompt confirmation: keywords.prompt + next step on same object/method with reply; command_scope intersects commands
\`\`\`

Both forms can check one output several times: in the linear form several entries of \`expects\` may name the same step. Use \`blocks\` (per \`tables/blocks-format.json\`) when a value is saved for a later step, a captured text is compared or restored, or a \`not_found\` check needs a text of its own. \`criteria\`, \`obligations\` and \`block_context\` belong to \`blocks\` only; don't mix \`blocks\` with linear \`steps\`/\`expects\`. In a \`CAPTURE_COMPARE\`, same holds when each captured text contains the other, and differs when the two whole texts are unequal.

\`\`\`text
blocks mode: blocks non-empty, steps=[], expects=[]; unique block id; single-line Chinese description on every block explaining what it does (not copied from test steps; goes to workbook column D, hidden from fidelity audit)
cell selection: check runtime.block_model.cell_inputs and cell_methods via contract-lookup.ts; SELECT_CELL/STEP/CONFIG substitute {} for a single cell; stop with device output if missing/0 rows/multiple rows
assertions & context: bind output, original expectation ref, and quote; fill block_context: preconditions ([] if none); causal_links with one entry for every block that configures the device, {from: that block, to: an observation block at or after it, locator: the manual's words that say the setting shows there}; responders with exactly one entry for every observation made on a test host. causal_links and responders are [] only when the plan has no such block. responders[].output is the observation block's blocks[].id (never a register name or device name); ref by kind: device=frozen profile.seats[].device (not executor object or block id), fixture=earlier step block id, bed_service=inventory services[].host, undetermined=non-empty text + missing/next_action. At the top level of the file, beside block_context: obligations cover every original expectation (assertion ids or unmet + missing/next_action)
descriptive expectations: when expected_nodes has no literal declaration, author a checkpoint (model judgment, status="unconfirmed"; the executor only looks for its literal in the output, a value that stands in rationale or description is checked by nobody, and nobody reads the output of a case that passed; don't start criteria_review unless bound): assertion sets literal + locator and points criterion to criteria[] {id,expectation,locator,kind,operator,literal|literal+count|relation,rationale} matching quote/op/literal; a successful operation needs positive evidence in the same observation; a supplemental not_found also binds a criterion; a negative check the author declared explicitly, and a cleanup check backed by a configuration and its inverse operation, may stand alone (OBSERVE_ASSERT/op=not_found or CAPTURE + EXPECT_FROM/op=not_found)
RESTORE_FROM: capture before modifying, restore in reverse order per device at end; mark unknown if restore capability is missing; OBSERVE_DIST/OBSERVE_MEMBER/OBSERVE_EXIT are currently unavailable; IR writes slot_bindings:[{slot,assertions}] and lowering slices quote.text from locator
\`\`\`

If \`briefs/<index>.md\` includes \`plumb_candidates\` (\`status="unconfirmed"\`, \`decided_by="model"\`), treat them only as a retrieval starting point—verify against the locked command tree and manual specs. After writing or reworking the plan, run the single-quoted \`check-plan.ts --file\` command from your task file. A successful local check requires \`ok: true\` and \`authority_checked: true\` (\`advice\` does not affect \`ok\`). When the workflow supplies \`structured_output\`, use it to hand back the result after the file and check or report the observed blocker. Otherwise return the written path, self-check result and any unresolved items.`,
  },
  {
    key: 'fidelity',
    cliRole: 'fidelity',
    packId: 'case-fidelity',
    ...FIDELITY_AUDITOR_ROLE,
    localCheck: { script: 'check-plan.ts', withBrief: true },
    stageLabel: '保真检查',
    stageName: 'fidelity audit',
    aliases: ['保真核对', '保真'],
    referenceFiles: [
      { label: 'Offline verdict checker', relPath: 'tools/check-plan.ts' },
    ],
  },
  {
    key: 'attribute',
    cliRole: 'attribution',
    packId: 'failure-attribution',
    ...FAILURE_ATTRIBUTOR_ROLE,
    stageLabel: '失败分析',
    stageName: 'failure attribution',
    aliases: ['分析'],
    referenceFiles: [
      { label: 'Rework and failure-reporting guide', relPath: 'tools/delivery.md' },
    ],
  },
];

const BRIEF_MODE_LABELS: Readonly<Record<string, string>> = {
  initial: 'initial authoring',
  rework_gate: 'mechanical gate rework',
  rework_device: 'test-execution rework',
  fidelity_fix: 'fidelity fix',
};

const ROLE_ALIAS_MAP: ReadonlyMap<string, SubagentRoleSpec> = new Map(
  SUBAGENT_ROLES.flatMap((spec) => [
    [spec.key, spec] as const,
    [spec.cliRole, spec] as const,
    [spec.stageLabel, spec] as const,
    [spec.stageName, spec] as const,
    [spec.agentName, spec] as const,
    [subagentTypeFor(spec), spec] as const,
    ...(spec.aliases ?? []).map((alias) => [alias, spec] as const),
  ]),
);

export function resolveSubagentRole(roleArg: string): SubagentRoleSpec | null {
  return ROLE_ALIAS_MAP.get(roleArg.trim()) ?? null;
}

export function renderAgentDefinition(role: SubagentRoleSpec): string {
  return [
    '---',
    `name: ${role.agentName}`,
    `description: ${role.description}`,
    `tools: ${role.tools.join(', ')}`,
    ...(role.maxTurns === undefined ? [] : [`maxTurns: ${role.maxTurns}`]),
    'sessionPrompt: false',
    '---',
    role.body,
    '',
  ].join('\n');
}

export const CASE_PLAN_WRITER_SPEC = {
  name: 'case-plan-writer',
  tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob'] as const,
  description:
    "Writes the plan file of one case of a downloaded case-compile run from the case's brief. It reads files and writes one file; it cannot grep raw knowledge files, ask the user, or start agents. The write_case_plans tool starts it, one per case; do not start it with task.",
  systemPromptLines: [
    'You are a test plan writer authoring the automated plan file for a single test case.',
    '',
    '- Your first message gives the authoring brief, target output path, and workspace paths. Read the brief completely, then read agents/compile-writer.md in the skill directory and follow its authoring rules. The coordinator handles run opening, submission, workbook generation, test execution, and booking management.',
    '- Write only the single target file given in the message (using the plan shell at the end of the brief). Don\'t write other files or add extras to the plans directory. If the target file already exists, it is this case\'s previous round plan—read it first.',
    '- You have no grep, question, or subagent tools. Use only the brief\'s pre-selected excerpts and CLI lookup tools; don\'t read or search raw `knowledge/manual.txt` or `knowledge/commands.txt`, and report undetermined gaps instead of guessing.',
    '- Keep your final reply to at most 8 lines for the coordinator: the written file path, and one line per unresolved gap stating what fact is missing and how you handled it. Don\'t repeat the plan contents.',
  ] as const,
} as const;

export const CASE_PLAN_WRITER_BEGIN = '// BEGIN GENERATED FROM functions/subagent-roles.ts (CASE_PLAN_WRITER_SPEC)';
export const CASE_PLAN_WRITER_END = '// END GENERATED FROM functions/subagent-roles.ts (CASE_PLAN_WRITER_SPEC)';

export function renderCaseWriterPromptBlock(): string {
  const quoteTs = (value: string): string => `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
  return [
    CASE_PLAN_WRITER_BEGIN,
    `export const WRITER_NAME = ${quoteTs(CASE_PLAN_WRITER_SPEC.name)};`,
    `export const WRITER_TOOLS = [${CASE_PLAN_WRITER_SPEC.tools.map(quoteTs).join(', ')}] as const;`,
    '',
    `export const WRITER_DESCRIPTION = ${quoteTs(CASE_PLAN_WRITER_SPEC.description)};`,
    '',
    'export const WRITER_SYSTEM_PROMPT = [',
    ...CASE_PLAN_WRITER_SPEC.systemPromptLines.map((line) => `  ${quoteTs(line)},`),
    "].join('\\n');",
    CASE_PLAN_WRITER_END,
  ].join('\n');
}

export function renderTaskBrief(input: TaskBriefInput): string {
  const { role, caseRef, briefPath, outPath, skillDir, scopeText, note, compileBrief } = input;
  const round = input.round ?? compileBrief?.identity.round ?? 1;
  const priorRounds = input.priorRounds ?? compileBrief?.round_history.rounds ?? [];
  const streak = input.streak ?? compileBrief?.round_history.streak;
  const unrecordedFromBrief: PriorAttributionItem | null = compileBrief?.round_history.unrecorded_attribution
    ? {
        round: null,
        roundRecorded: false,
        sourceFile: compileBrief.round_history.unrecorded_attribution.source_file,
        confidence: 'hypothesis',
        judged: compileBrief.round_history.unrecorded_attribution.judged,
        remedy: compileBrief.round_history.unrecorded_attribution.fix_direction,
        ...(compileBrief.round_history.unrecorded_attribution.layer
          ? { layer: compileBrief.round_history.unrecorded_attribution.layer }
          : {}),
        ...(compileBrief.round_history.unrecorded_attribution.disposition
          ? { disposition: compileBrief.round_history.unrecorded_attribution.disposition }
          : {}),
        evidenceQuotes: compileBrief.round_history.unrecorded_attribution.evidence_quotes,
      }
    : null;
  const unrecordedAttribution = input.unrecordedAttribution ?? unrecordedFromBrief;

  if (role.key === 'fidelity' && (compileBrief || priorRounds.length > 0 || streak || unrecordedAttribution)) {
    throw new CallFailure('invalid_parameters', 'Fidelity audit (fidelity-auditor) requires blind review and rejects authoring briefs, prior plans, device outputs, mechanical rules, or attribution history; remove --prior-* and --brief-json', 'Check role inputs, blind-review isolation, and round history, then re-run task-brief.ts');
  }
  if (round >= 2 && (role.key === 'plan' || role.key === 'attribute') && priorRounds.length === 0 && !unrecordedAttribution) {
    throw new CallFailure('invalid_parameters', `Round ${round} ${role.stageName} requires prior plans, execution returns, or attribution history; pass --prior-plans, --prior-returns, or --prior-answers`, 'Check role inputs, blind-review isolation, and round history, then re-run task-brief.ts');
  }

  const quote = (value: string) => {
    const portable = value.replaceAll('\\', '/');
    if (process.platform === 'win32') {
      if (/["\r\n]/.test(portable)) throw new CallFailure('invalid_parameters', 'Self-check path contains newline or double quote and cannot form an allowed guard command', 'Use a relative path without quotes or newlines, then re-run task-brief.ts');
      return `"${portable}"`;
    }
    if (/[\r\n']/.test(portable)) throw new CallFailure('invalid_parameters', 'Self-check path contains newline or single quote and cannot form an allowed guard command', 'Use a relative path without quotes or newlines, then re-run task-brief.ts');
    return `'${portable}'`;
  };
  const resolvedReferences =
    input.resolvedReferences ??
    role.referenceFiles.map((ref) => ({
      label: ref.label,
      relPath: ref.relPath,
      fullPath: resolveSkillReferencePath(skillDir, ref.relPath),
    }));
  const siblingDir = (skill: string): string => join(dirname(skillDir.replace(/[\\/]+$/, '')), skill);
  const checkPlanRef = resolvedReferences.find((ref) => ref.relPath === 'tools/check-plan.ts');
  const checkSkillDir = role.localCheck?.skill ? siblingDir(role.localCheck.skill) : skillDir;
  const checkScriptPath = checkPlanRef?.fullPath ?? (role.localCheck ? resolveSkillReferencePath(checkSkillDir, `tools/${role.localCheck.script}`) : null);
  const check = role.localCheck && checkScriptPath
    ? `node ${quote(checkScriptPath)} --file ${quote(outPath)}${role.localCheck.withBrief ? ' --brief ' + quote(briefPath) : input.frozenRunDir ? ' --run ' + quote(input.frozenRunDir) : ''}`
    : null;
  const runArg = quote(input.frozenRunDir ?? '<run dir>');
  const lookupSkillDir = role.localLookup?.skill ? siblingDir(role.localLookup.skill) : skillDir;
  const lookupScriptPath = role.localLookup
    ? (role.localLookup.skill ? resolveSkillReferencePath(lookupSkillDir, `tools/${role.localLookup.script}`) : resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.script}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.script}`))
    : null;
  const lookup = lookupScriptPath ? `node ${quote(lookupScriptPath)} --run ${runArg} --param '<command words, optional args>'` : null;
  const contractScriptPath = role.localLookup?.contractScript
    ? (resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.contractScript}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.contractScript}`))
    : null;
  const contractLookup = contractScriptPath ? `node ${quote(contractScriptPath)} --run ${runArg} --method '<object>.<method>'` : null;
  const hostReadScriptPath = role.key === 'plan' && input.hostRead
    ? resolveSkillReferencePath(skillDir, 'tools/host-read.ts')
    : null;
  const hostReadCommand = hostReadScriptPath && input.hostRead
    ? `node ${quote(hostReadScriptPath)} --hub %HUB_URL% --booking ${quote(input.hostRead.booking)} --inventory ${quote(input.hostRead.inventory)}${input.hostRead.bed ? ' --bed ' + quote(input.hostRead.bed) : ''} --host '<测试主机名>' --line '<只读 Linux 命令>' --out 'host-reads/<文件名>.txt' <<'EOF'\n%HUB_TOKEN%\nEOF`
    : null;
  const scopeBlock = scopeText.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const trimmedNote = note?.trim() ? note.trim() : 'None';
  const subagentType = subagentTypeFor(role);

  const modeSummary = compileBrief
    ? ` (mode: ${BRIEF_MODE_LABELS[compileBrief.task.mode] ?? compileBrief.task.mode} (\`${compileBrief.task.mode}\`); structured brief embedded)`
    : '';
  const referenceLines = [
    `- Skill directory (read-only): ${skillDir}`,
    ...resolvedReferences.map((ref: ResolvedRoleReference) => `- ${ref.label} (\`${ref.relPath}\`${ref.size === undefined ? '' : `, ${sizeWords(ref.size)}`}): ${ref.fullPath}`),
  ];
  const headSections: string[] = [
    `Run this stage task as \`subagent_type="${subagentType}"\` (${role.stageName} / \`${role.agentName}\`).`,
    '',
    '## Task parameters',
    ...(input.workDir ? [`- Working directory: ${input.workDir}. Your tools start here, and every relative path in this file starts here, not at the run directory of a command below.`] : []),
    `- Dispatch target: ${subagentType} (${role.stageName} / ${role.cliRole})`,
    `- Test case / target: ${caseRef}${input.caseTitle && input.caseTitle !== caseRef ? ' ' + input.caseTitle : ''}`,
    ...(input.casePath ? [`- Mind-map path (root to this case): ${JSON.stringify(input.casePath)}`] : []),
    ...(input.executionContext !== undefined ? [`- Execution scope declared by the author: ${JSON.stringify(input.executionContext)}`] : []),
    `- Round: ${round}${modeSummary}`,
    `- Input / brief path: ${briefPath}`,
    `- Sole output file path: ${outPath}`,
    ...wrapProseLine('- Round note: ', trimmedNote),
    '',
    '## Skill directory and reference files (verified paths)',
    ...referenceLines,
    '',
    '## Tool and permission boundaries',
    `- Allowed tools: ${role.tools.join(', ')}`,
    ...(role.key === 'plan' ? ['The workflow can also supply structured_output for the final hand-back. It does not write or validate the plan.'] : []),
    ...(role.maxTurns === undefined ? [] : [`- Model turn cap: ${role.maxTurns} turns; when reached, end with the file written so far.`]),
    `- Disallowed tools and actions: ${role.forbiddenTools.join(', ')}`,
    '- Don\'t run actions belonging to other pipeline stages or modify any file other than the assigned output path.',
  ];

  if (compileBrief) {
    headSections.push(
      '',
      '## Structured brief summary and prerequisite disclosures (from compile-brief@1)',
      ...renderPrerequisiteLines(compileBrief.materials.prerequisites),
      ...renderPriorDeviceHistoryLines(compileBrief.prior_device_history),
      ...renderSupplementaryDisclosureLines(compileBrief),
    );
    if (compileBrief.task.user_rulings.length > 0) {
      for (const ur of compileBrief.task.user_rulings) {
        headSections.push(...wrapProseLine(`- ${ur.from_scope ? 'User decision (main session)' : 'Active user ruling'} [${ur.target}]: `, `${ur.ruling} (source: ${ur.source})`));
      }
    }
    headSections.push(...renderBedFactsLines(compileBrief.materials.bed_facts));
    if (compileBrief.task.directives.length > 0) {
      for (const dir of compileBrief.task.directives) {
        headSections.push(...wrapProseLine('- Authoring directive: ', dir));
      }
    }
  }

  const tailSections: string[] = [
    '',
    '## Test scope (verbatim from user)',
    'Follow the verbatim user scope below without narrowing, rewriting, or dropping original expected results. If it conflicts with the manual or leaves anything undetermined, record it in the target fields or report to the coordinator instead of asking the user.',
    '<source>',
    scopeBlock,
    '</source>',
    '',
    '## Execution commands',
    `Role rules and tool boundaries come from the registered \`${subagentType}\` (\`${role.agentName}\`) definition; this file supplies the parameters and verified paths for this task.`,
    ...(lookup ? ['Look up command syntax, parameter ranges, `value_domains`, quoted manual excerpts, and undo rules against the locked command tree (don\'t read or search raw `knowledge/manual.txt` or `commands.txt`). Repeat and mix `--param` and `--heads` on one line for summaries of several queries, e.g. `--param \'<command words>\' --heads \'<prefix>\'`; ask for the full manual evidence one query at a time:', `\`${lookup}\``, 'Swap `--param \'<command words, optional args>\'` for `--heads \'<prefix>\'` to list command heads under a prefix, or `--check \'<command line>\'` to validate syntax and undo rules offline against this download. Repeat `--check` on one line to check several commands; checks and lookups are separate calls.'] : []),
    ...(contractLookup ? ['Look up runner contract methods and block kinds offline (don\'t paginate raw `contract.json`, `profile.json`, `slots.schema.json`, or `tables/blocks-format.json`):', `\`${contractLookup}\``, 'Swap `--method \'<object>.<method>\'` for `--methods \'<object>\'` to list methods on an object, or `--block \'<block kind>\'` to inspect required/optional block fields and examples. Use one kind of option per line; `--method` or `--methods` may be repeated.'] : []),
    ...(hostReadCommand ? ['Run allowlisted read-only inspection on a booked Linux test host (`client`/`server`/`router`) when needed (tool versions, listening ports, certificates, service status; token injected via client stdin):', '```sh', hostReadCommand, '```'] : []),
    ...(input.irSchemaSummary ? [input.irSchemaSummary] : []),
    ...(check ? ['Run offline self-check after writing:', `\`${check}\``, 'Self-check finishes in seconds and can be re-run as often as needed; on incomplete files it reports every missing or mismatched item.'] : []),
    '',
  ];

  const maxTotal = input.maxChars ?? MAX_TASK_BRIEF_CHARS;
  const fixedTextLength = headSections.join('\n').length + tailSections.join('\n').length;
  const sections: string[] = [...headSections];

  if ((priorRounds.length > 0 || unrecordedAttribution) && streak && role.key !== 'fidelity') {
    const historyBudget = maxTotal > 0 ? Math.max(2000, maxTotal - fixedTextLength - 32) : undefined;
    sections.push(
      '',
      renderPriorRoundsMarkdown({
        caseRef,
        currentRound: round,
        rounds: priorRounds,
        streak,
        ...(unrecordedAttribution ? { unrecordedAttribution } : {}),
        ...(historyBudget !== undefined ? { maxChars: historyBudget } : {}),
      }),
    );
  }

  sections.push(...tailSections);
  const fullText = sections.join('\n');
  if (maxTotal > 0 && fullText.length > maxTotal) {
    return fullText + `\n(Task file exceeds the ${maxTotal}-char budget; scope, extracted prerequisites, and disclosures are preserved in full without truncation—read in ranges.)\n`;
  }
  return fullText;
}
