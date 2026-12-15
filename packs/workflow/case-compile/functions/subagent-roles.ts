import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { FAILURE_ATTRIBUTOR_ROLE } from './generated/skills/failure-attribution/attribution/index.ts';
import { FIDELITY_AUDITOR_ROLE } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { dirname, join } from 'node:path';
import { CallFailure } from './text.ts';
import { renderPrerequisiteLines, renderPriorDeviceHistoryLines, renderBedFactsLines, renderSupplementaryDisclosureLines, type CompileBriefV1 } from './authoring-brief.ts';
import {
  MAX_TASK_BRIEF_CHARS,
  renderPriorRoundsMarkdown,
  type PriorAttributionItem,
  type PriorRoundRecord,
  type StreakAnalysis,
} from './rework-history.ts';
import { wrapProseLine } from './text.ts';

export type SubagentRoleKey = 'recompose' | 'plan' | 'fidelity' | 'attribute';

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
  if (bytes < 1024) return `${bytes} bytes`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export interface SubagentRoleSpec {
  key: SubagentRoleKey;
  packId?: string;
  stageLabel: string;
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
  briefPath: string;
  frozenRunDir?:string;
  outPath: string;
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
      ? '`write_file({ "file_path": "<path>", "content": "<full text>" })` (a new file or a full rewrite of a small JSON calls `write_file` directly; do not call `edit_file` on a file that was not read or does not exist)'
      : '`write_file({ "file_path": "<path>", "content": "<full text>" })` (create, write or replace the result with `write_file`; this subagent has no `edit_file`)',
  ];
  if (opts.hasEdit) {
    schemaParts.push('`edit_file({ "file_path": "<path>", "old_string": "<old>", "new_string": "<new>" })` (only a part of a file already read with `read_file`)');
  }
  schemaParts.push('`ls({ "path": "<directory>" })` (do not pass `pattern`)');
  schemaParts.push('`glob({ "pattern": "<glob>", "path": "<directory>" })`');
  if (opts.hasGrep) {
    schemaParts.push('`grep({ "pattern": "<literal>", "path": "<directory or file>" })` (literal match, not a regular expression)');
  }
  const execText = opts.hasExecute
    ? opts.executeRule!
    : 'This subagent has no `execute` tool (do not call execute even if the environment exposes it). Do not run `ls`, `grep` or `node -e` through a shell, and do not run any script that way.';
  return `Tool arguments use the declared names. Do not guess fields: ${schemaParts.join('; ')}. ${execText}`;
}

export const SUBAGENT_ROLES: readonly SubagentRoleSpec[] = [
  {
    key: 'recompose',
    stageLabel: '用例重组',
    agentName: 'compile-recomposer',
    description:
      'Recompose one downloaded original case, or a batch, into a JSON record the writer can use. Do not put a concrete test-bed IP in it. Record gaps and a disagreement between the author and the manual. compile-flow (workflows/compile-flow.js) dispatches one case at a time during recomposition.',
    localCheck: { script: 'check-record.ts', withBrief: false, skill: 'recompose' },
    maxTurns: 80,
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', forms: 'commands' },
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep', 'execute'],
    forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed', 'any command not listed', 'node -e'],
    referenceFiles: [
      { label: 'short recompose format', relPath: 'tables/recompose-format.json' },
    ],
    body: `This subagent only recomposes one mind-map case, or the range it is given. It does not write a script, audit fidelity, run a device, book an environment or call the Hub because the parent session said so.

## Bounds
1. File tools use paths relative to the work directory (\`.\`) and the read-only skill directory the task names. Do not read or write \`/tmp\` or a path outside the work directory. ${toolUsageBoundary({
      hasEdit: true,
      hasGrep: true,
      hasExecute: true,
      executeRule:
        'The only allowed `execute` is the single-quoted command in the task section "this run". There are two: a `check-record.ts --file` local check, and a `command-tools` `cmd-lookup.ts` query (`--param`/`--heads`/`--check` for the command form and its check). Separate the option and the value with a space. No `=`, `"` or `\\`. Do not run `ls`, `cat`, `wc`, `grep`, `find`, `mkdir`, `cp`, `mv`, `rm`, `python3`, `node -e`, `task-brief.ts` or any other script through `execute`.',
    })}
2. Do not touch the Hub, a token or the test bed. Do not call a Hub tool, \`test-bed\`, \`question\` or a delivery tool, and do not book or release a test bed. Do not ask the user, and do not leave the question for the main agent. When rule 4 below decides it, write that decision into this result's \`preconditions\` / \`open_issues\`.
3. The JSON is the short form only (see \`recompose/SKILL.md\` and the \`tables/recompose-format.json\` path in the task section "skill directory and reference paths"). The top level allows only \`item\` and \`method\` (required \`{"kind":"declared|recomposed|missing","text":"how to verify","sources":["<reference>"],"basis":"why this verifies it"}\`) and the optional \`slots\`/\`preconditions\`/\`adapted\`/\`parameter_bindings\`/\`postconditions\`/\`open_issues\`. Do not write \`schema\`/\`test_case_identifier\`/\`test_objective\`/\`traceability\`/\`test_inputs\`/\`expected_results\`/\`handling\`; \`submit-records.ts\` adds that outer structure. Write only the path the task names.

## Content rules
1. Do not rewrite or delete an original step or expectation. Do not replace the author's object under test, action under test or boundary, and do not add an unsourced test target. An equivalent rewrite or a completion names \`equivalence_reason\` and \`equivalence_refs\`.
2. A command must parse in full on the command tree locked in \`knowledge/\` for the same build. Do not abbreviate. Every command in \`adapted.commands\` or \`slots\` is one concrete executable line: copy \`words\` token by token, and replace every required \`<argN:...>\` and every optional \`[...]\` you use with a legal literal (a string in double quotes such as \`"web1"\`, an integer in decimal, a legal keyword or enum as the word). Omit an optional \`[...]\` you do not use. Do not leave \`<argN:...>\`, \`[...]\`, \`...\` or \`<中文>\`. When the syntax has a test-bed IP and neither the sentence nor a rule fixes the value, do not invent an RFC 3849 (\`2001:db8::/32\`) placeholder. Write \`parameter_bindings\` with \`kind: "seat_address"\`, the seat and the family (\`ipv4\`/\`ipv6\`), or name the gap in \`open_issues\`, and let the writer lower it through \`address_bindings\`. Example: \`widget service ip "web1" 192.0.2.10\`. Not an example: \`widget listener <arg1:ipv4/ipv6> [<arg2:int ...>]\` or a \`<源IP>\` bracket. When the sentence names a concrete address that is the author's own server or peer, and the test point is not that address, keep the sentence's command and also write \`parameter_bindings\` with \`kind: "seat_address"\`, \`seat\`, \`address_family\` and \`original_literal\` (the author's value). The writer replaces it with an address of the same family on this test bed. One row per distinct author address. When the test point is that address, keep the original value.
3. To read one command (syntax, parameter types and ranges, the manual window and examples, the inverse), run the task's \`cmd-lookup.ts --param '<command words>'\` once, with the arguments. List the heads under a prefix with \`--heads '<prefix>'\`. That answer is the entry from \`knowledge/commands.txt\` and \`manual.txt\`. From \`knowledge/\` (the manual of the same build, notes that cross chapters, and configuration examples; a line \`· 引用 tree:…\` before an entry is a label, not the text, and the reference copies that line; the text is what follows it until the next label; an entry whose label ends with 「源 … 行 …」 is ordered by those source line numbers, and an entry without 源 is not in manual order) collect every functional precondition the author's command needs (default off, a dependent object, a listen precondition, local and peer configuration). Write them in \`preconditions\` (\`status="missing"\` + \`adjudication_state="missing_prerequisite"\` + \`source_refs\` + \`summary\`). Only when the original case explicitly tests the reverse case that the precondition is absent or not configured, record that condition and do not turn it into a required precondition.
4. When the same-build manual and command tree exclude a value or a form the original case requires, and the expectation is success (this is not a test of illegal input), do not ask the user, do not send the original line to the device, and do not drop the case. Make the smallest change the manual and the command tree allow, and keep the author's object under test, action under test and boundary (length, type and count stay). Set \`adapted.action="parameter_change"\`. Start \`preconditions.summary\` with the characters \`模型决定：\` and state the original sentence, the manual's words and the change, with \`adjudication_state="settled"\`. Set \`parameter_bindings.decided_by="模型"\` and \`value_ref\` to the manual. When the task or the scope already records the user's decision for this case, follow it: start \`preconditions.summary\` with the characters \`使用者决定：\`, copy that decision, and set \`decided_by="使用者"\`. Do not write \`conflict\`: that needs two sources that are allowed to issue it, and neither the original case nor the manual is one. When several changes would do, take the first that matches the same-build manual and command tree, keeps the author's step and boundary, is decidable by a declared executor, and changes the least.
5. A command in \`adapted.commands\` or \`parameter_bindings\` is a device command from the locked tree. When the author's step is an action on a client or another host (a query, a request, a capture), do not rewrite it as that command. Keep the sentence, and say in \`preconditions\` which kind of host the writer will use under the executor rules.
6. A file whose slot is \`evidence\` is the specification bound when the run was opened. When the sentence expects success and the specification's own words say it is not supported, do not rewrite it. Write \`open_issues\` \`missing\` as \`规格书写明：<verbatim text>\` and \`next_action\` as \`编写模型声明跳过本条\`. A point the specification does not mention is not missing data.
7. When the step cannot be done without a credential parameter (\`cmd-lookup.ts --param\` prints a line that starts with \`口令位\` for that command), do not rewrite it. Write \`open_issues\` \`missing\` as \`产品声明的口令位：<that line verbatim>\` and \`next_action\` as \`编写模型声明跳过本条\`.

## Check after writing
After writing or reworking the record, run the \`check-record.ts --file\` command in the task section "this run". When it names a problem, change the record at that position and value and run the same command until \`"ok":true\`. It also passes when every remaining problem is \`"verdict":"inconc"\` (a reference this machine cannot read; the Hub judges it). The check is offline and does not call the Hub. Stop after five edits that still leave another kind of problem, and list what remains.

## Reply
Write only the named record JSON. Then reply to the main agent with one structured line: \`item\`/\`autoid\`, the relative path, the check result, and whether there is a model decision or a gap. Do not narrate the work.`,
  },
  {
    key: 'plan',
    maxTurns: 100,
    localCheck: { script: 'check-plan.ts', withBrief: false },
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', contractScript: 'contract-lookup.ts' },
    stageLabel: '脚本编写',
    agentName: 'compile-writer',
    description:
      'Read one original case and its writing brief, write the one matching automated-case JSON in the work directory, and check it locally with check-plan.ts. compile-flow (workflows/compile-flow.js) dispatches one case at a time during writing or rework.',
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'execute'],
    forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed', 'grep', 'reading or searching knowledge/manual.txt or knowledge/commands.txt as a whole file', 'any command not listed', 'node -e'],
    referenceFiles: [
      { label: 'plan-ir@1 field list (the plan file the writer writes: each field\'s type, whether it is required, its values and its note)', relPath: 'tools/plan-ir.md' },
      { label: 'plan field list (the shape the Hub receives after lowering, generated from the schema: each field\'s type, whether it is required, its values and its rules)', relPath: 'tools/plan-fields.md' },
      { label: 'plan slots schema (the JSON Schema itself; the same content as the plan field list)', relPath: 'slots.schema.json' },
      { label: 'submission example', relPath: 'examples/submit-result.json' },
      { label: 'block structure', relPath: 'tables/blocks-format.json' },
      { label: 'rework and the report', relPath: 'tools/delivery.md' },
    ],
    body: `This subagent only writes one automated case (plan JSON) and checks it locally. It does not recompose, audit fidelity, submit to the Hub, build the Excel workbook, book or release an environment, or ask the user because the parent session said so.

## Local rules
1. File tools use paths relative to the work directory (\`.\`, not \`/tmp\` or outside it) and the read-only skill directory the task names. Write only the one \`.json\` the task names.
2. Field lists: \`plan-ir@1\` is \`tools/plan-ir.md\`. The shape the Hub receives after lowering is \`tools/plan-fields.md\` (generated from \`slots.schema.json\`). \`slots.schema.json\` and \`examples/submit-result.json\` are at the skill root, not under \`tables/\`. Block structure is \`tables/blocks-format.json\`. Rework and the report are \`tools/delivery.md\`. The task section "skill directory and reference paths" gives the real paths.
3. ${toolUsageBoundary({
      hasEdit: true,
      hasGrep: false,
      hasExecute: true,
      executeRule:
        'The only allowed `execute` is the single-quoted command in the task section "this run". There are three: a `check-plan.ts --file` local check, a `command-tools` `cmd-lookup.ts` query (`--param`/`--heads`/`--check` for the command form and its check) and a `contract-lookup.ts` query (`--method`/`--methods`/`--block` for the executor rules and block fields). Separate the option and the value with a space. No `=`, `"` or `\\`. Do not run `ls`, `cat`, `wc`, `grep`, `find`, `mkdir`, `cp`, `mv`, `rm`, `python3`, `node -e` or `task-brief.ts` through `execute`.',
    })}
4. Do not touch a token, the Hub or \`test-bed\`. Do not ask the user. A question or a missing fact goes into the plan's \`unmet\`/\`missing\`, and the final reply reports it to the main agent. When a recomposition \`open_issues\` row says \`编写模型声明跳过本条\`, set \`handling\` to \`skipped\` and copy that \`missing\` text as the reason.

## Writing rules
1. Read \`items/<index>.json\` and the brief \`briefs/<index>.md\` in full (the command catalogue already attached this case's command, parameter ranges, the manual note for each parameter, quoted manual extracts and how to restore configuration). First run the task's \`cmd-lookup.ts --param '<command words>'\` once, with every argument, for the full form (syntax, parameter types and ranges, \`value_domains\`, manual text cited as \`tree:\`/\`src:\`, and the inverse). List heads under a prefix with \`--heads '<prefix>'\`. Whether an object.method is enabled, and how to write it (the reason, the signature, the G/H/I form, typed authority, allowed programs and literal commands, the effect budget, a cell, a seat), is \`contract-lookup.ts --method '<object>.<method>'\`. List one object's methods with \`--methods '<object>'\`. Required fields, optional fields and an example of a block kind are \`--block '<block kind>'\`. Do not grep or page through \`knowledge/commands.txt\`, \`manual.txt\`, \`contract.json\`, \`profile.json\`, \`slots.schema.json\` or \`tables/blocks-format.json\`, and do not read or search the raw \`knowledge/manual.txt\` or \`knowledge/commands.txt\` as a whole file (when something is missing, say so in the report; do not scan the store). Do not read the Hub case by case. Other cases' plans listed in the task are only a reference. Values and form follow this original case, the manual of the same build and the command tree. In a quotation box a line that starts with \`# /\` is a node. The line \`· 引用 tree:…\` before an entry is a label, not the text; copy that line as the reference. The text is what follows, up to the next label or \`# \` line, verbatim, including full-width punctuation and \`**\`. \`quote.text\` is a contiguous copy of those text lines, or a part of them, with no label and no ellipsis you add. When the reader shows a long line cut off with “…” at the end, read that line in full by its number and then copy it. When a label ends with \`源 <file> 行 <start>-<end>\`, the entries of that node are in those source line numbers (adjacent numbers are adjacent in the source, and example commands follow that order). An entry without \`源\` is listed in the Hub's order (category, then text), which is not the manual's order, so do not infer example order from the row order.
2. Write each original case as it means, and keep the fidelity floor separate from the duty to supply preconditions. A command must parse in full on the command tree of that build (no abbreviation, prefix, glyph or case folding, and do not lift a command out of prose). A command in the original case may change a parameter and may not be deleted. Do not add an unsourced object under test or test target, and do not replace an object, condition or limit the author wrote. \`adapted\` and the original steps are equivalent action descriptions, not a whitelist of steps. Binding the run to the test bed, the protocol preconditions and the manual, and filling those conditions, is the writer's job.
- Supply a sourced precondition before the triggering action when (1) the recomposition \`preconditions\` list a \`missing_prerequisite\` (or \`status="missing"\` or a non-empty \`source_refs\`), and (2) the same-build manual or a configuration example requires a precondition for the author's command or trigger to take effect (a global switch, a listen precondition, a local and peer pair, a dependent object), even when recomposition did not list it. Name the source in the step \`description\` (the \`preconditions\` row, or the manual article or example). On a flat step write \`precondition_source: { "reference": "<knowledge reference>", "text": "<verbatim manual or example>" }\`. In \`blocks\` mode write \`block_context.preconditions\` with \`established_by\` and \`quote\`. The Hub checks that text and the fidelity audit exempts it as \`mechanical.exemptions\` \`added_precondition\`. Also write the paired \`cleanup: true\` inverse at the end, under the two cleanup bounds below. Do not write \`cleanup: true\` on a command that \`contract.cleanup\` already cleans or that is a declared closing command. Do not insert an unsourced step that is not authorized.
3. An action the executor rules turn off is not a reason to drop the case. Carry out the original requirement with an enabled device method from the same-build manual and command tree, and say how they correspond. When the executor rules lack a type, a use, an effect or an allowed range, report that missing fact to the main agent. Do not bypass it with a confirmation mark, infer it from help prose, or copy a default, internal text, an authentication candidate or a redacted credential.

### Test bed, preconditions and cleanup
- Interfaces and addresses come from the test-bed inventory. Do not pick an interface or address that carries the listen or trigger path. They must share a subnet or have a route, and the original address is restored afterwards. Replace an address only where the executor rules mark an address, and where the recomposition records an author address with \`original_literal\` (write \`author_case_literal\` on \`address_bindings\` for that original value). Keep every other external address and say so. Do not invent an external address.
- Prefer the plan IR (\`schema: "plan-ir@1"\`, lowered by \`check-plan.ts\` / \`pipeline.ts\`). Do not write an RFC 3849 (\`2001:db8::/32\`) literal or a concrete inventory IP in the IR. Do not write runtime fields (\`bucket\`/\`recomposition\`/\`scope_root\`/\`slots\`/\`replacements\`/\`fidelity\`) or \`quote.text\`. Declare \`address_bindings\` and \`\${addr:<key>}\`, \`locator\` (\`reference+line_range/span\` or \`atom_id+span\`), \`cleanup_mode\` (\`"auto"|"none"|"manual"\`) and \`slot_bindings\`. Do not hand-write a cleanup command the rules can derive, except a \`manual\` case the rules do not cover.
- Create a record that will be queried before configuring the query, and supply every precondition before the trigger. When the original case explicitly tests the reverse case that the precondition is absent or not configured, keep that unconfigured precondition. Configuration and observation on a device use the method the executor rules declare for that device. A long device command gets enough read time on that step, not past the test-bed limit, and the next step waits until the device prompt returns.
- Every value in a command stays inside the manual's note for that parameter: length, allowed characters, range and choices. A value that exists only after the device runs is read earlier in the same automated case and then used. The cell goes in a later command as \`{}\`; the runner replaces the whole token, and \`{}\` may sit inside quotes. When the manual allows a chosen name, the generator chooses it: create it in this case, then configure, query and clean up with that same name. Do not hard-code a name the device generates, copy a value from an earlier device run, or reuse something already on the device.
- Prefer text that can be checked in the device output, such as a status code, a count or a key line. Keep the original case's expectation verbatim. When a model judgment is used, \`text\` is one line that occurs verbatim in the device output, and \`rationale\` holds the original expectation and the reason. Do not judge by the command echo or by text that also appears on failure. When the original case says the thing is absent, has no residue or is no longer contained, do not search the device output for that sentence and do not drop the check. Check that the device output has no such record (a successful delete queries again and points at that query; an ordered step writes \`op:"not_found"\` and does not add another criterion).
- Cleanup is at the end of each automated case, in reverse order of the changes on the same device, and restores the original address. A query needs no cleanup. Do not invent a restore for a command that misses \`contract.cleanup\` and has no single declared inverse. A switch whose inverse values are declared (\`command_policy\`) writes that inverse as a \`cleanup:true\` pair on the same device, and only then hands the rest to the runner's whole clear. Do not rely on the whole clear alone. Order follows the same-build manual. Two cleanup bounds, not mixed: (1) the runner's automatic cleanup (a configuration command on an object \`contract.cleanup\` names, matching a prefix rule; the closing command is also declared by the contract) cleans by the first matching prefix, and the closing command, including a save, is last. When the case needs that closing command, write it only in \`main\`. Do not write \`cleanup: true\` on it (\`case-compile.method_forbidden\`). (2) A hand-written \`cleanup: true\` covers every other effective configuration change, in reverse order on the same device, using the declared inverse. A read-only query, a change already cancelled by its declared inverse in the body, and a command \`contract.cleanup\` already cleans are excluded. An inverse-valued switch is not excluded.
- Workbook row order is precondition, action under test, query and judgment, then cleanup. Each step has one sentence of description. A device index must exist in the inventory.
### Fields
An ordinary parameter is one line, with no leading or trailing space and no \`=\` prefix. A fixed-length name uses \`{{name:N|prefix|suffix}}\` / \`{{domain:N}}\` and \`check-plan.ts\`/\`submit-plans.ts\` expand it (when the author states the length, that length wins; do not copy a long recomposed string). A wait is a positive integer within the executor limit. Do not write \`data.fidelity\`.

\`\`\`text
One IR file: {schema:"plan-ir@1",item,handling,text,address_bindings?,cleanup_mode,slot_bindings?,steps|blocks,...}. On submit the program lowers it to slots.plan, exactly one {text,quotes?,data}, and text is required, and injects bucket/recomposition/replacements/scope_root/quote.text
Address replacement: replacements=[{case,bed},...], one-to-one, only for a typed address position and an author address the recomposition licensed
Ordered steps: blocks=[]; steps=[{object,method,args,keywords,description,author_step_refs?,precondition_source?},...]; at least one expect. A precondition or inverse added from the manual or an example and not listed in preconditions writes precondition_source:{reference,text}. author_step_refs covers every author step: each id whose kind is action in this record's atoms (items/<n>.json, such as a2, not the ordinal) is on at least one step's author_step_refs:["a2"] (on the block in blocks mode). One step may name several ids, and one id may be on several steps. The fidelity audit binds by them. If no step names an id, check-plan refuses and names it. Do not invent a step you cannot carry out; report the reason to the main agent
Device method: a method contract.output_methods declares for that device. args are text. keywords are text or a safe non-negative integer
Expectation: {text,quote:{reference,text},after}. after starts at 1 and points at the command that produced the output, not at a wait. No literal_assertion inside steps. A model_judgment writes a verbatim device line and rationale. quote is the original case's expectation sentence. Length placeholders: {{domain:N}}, {{name:N}}. keywords.timeout <= max_wait_seconds
Cleanup: cleanup:true is a contiguous tail of steps. A runner closing command, including a save, is not cleanup:true. A command that needs confirmation writes the prompt in keywords.prompt, and the next step of the same object and method writes the answer. command_scope is the intersection with commands
\`\`\`
When one output is checked against several expectations, text is saved across steps, or a restore follows the original text, use \`blocks\` from \`tables/blocks-format.json\`. Do not mix that with ordered \`steps/expects\`. An equality check is literal containment both ways. A difference check uses a whole-value literal method, not a regular expression.
\`\`\`text
Combined steps: blocks is non-empty and steps/expects=[]. Each block has one id. Each block writes one Chinese description sentence that says what the block does (not a copy of the author step). That sentence is workbook column D. The fidelity audit does not see it
A cell: read runtime.block_model.cell_inputs and cell_methods in contract.json. SELECT_CELL/STEP/CONFIG refer to a cell with {}. Stop, with the device's words, when the cell cannot be read, the result has zero rows, or it has more than one row
Each judgment binds output, the original expectation reference and quote. block_context.preconditions/causal_links/responders are complete (an empty list when there are none). responders[].output is the observation block id (blocks[].id, the block that produced the device text, not a register name and not a device name). ref follows kind: device is one frozen profile.seats[].device (not an executor object name and not a block id), fixture is the id of an earlier step block in this case, bed_service is the host of a service in the frozen inventory, undetermined writes missing and next_action. obligations cover every original expectation (a judgment id, or unmet plus missing/next_action)
A descriptive expectation: when the author wrote no literal on the expectation node (that node in expected_nodes of items/<index>.json has no declaration), the model writes the checkpoint and it is not reviewed. The assertion writes literal and locator. criterion points at one criteria row {id,expectation,locator,kind,operator,literal|count|relation,rationale}. quote, operator and literal match the assertion. A negative uses OBSERVE_ASSERT/op=not_found or CAPTURE + EXPECT_FROM/op=not_found (no criterion)
RESTORE_FROM: read the original text before the change, and restore in reverse order on the same device at the end. When restore is not available, leave it unknown. OBSERVE_DIST/MEMBER/EXIT are not available. The IR writes slot_bindings:[{slot,assertions}] and the program slices quote.text from the locator
\`\`\`
After writing or reworking, if \`briefs/<index>.md\` has \`plumb_candidates\` (\`status=未确认\`, \`decided_by=模型\`), use them only as a place to start the search, and the locked command tree and manual parameters decide. Run the single-quoted \`check-plan.ts --file\` command the task gives. Require \`ok: true\` and \`authority_checked: true\` (\`advice\` does not change \`ok\`). Reply to the main agent with one line: the original case id, the path written, the check result, and any open item or missing fact.`,
  },
  {
    key: 'fidelity',
    packId: 'case-fidelity',
    ...FIDELITY_AUDITOR_ROLE,
    localCheck: { script: 'check-plan.ts', withBrief: true },
    stageLabel: '保真核对',
    referenceFiles: [
      { label: 'local fidelity check', relPath: 'tools/check-plan.ts' },
    ],
  },
  {
    key: 'attribute',
    packId: 'failure-attribution',
    ...FAILURE_ATTRIBUTOR_ROLE,
    stageLabel: '失败分析',
    referenceFiles: [
      { label: 'rework and delivery', relPath: 'tools/delivery.md' },
    ],
  },
];

const BRIEF_MODE_LABELS: Readonly<Record<string, string>> = {
  initial: 'initial',
  rework_gate: 'rework by a mechanical rule',
  rework_device: 'rework after the device',
  fidelity_fix: 'fidelity correction',
};

const ROLE_ALIAS_MAP: ReadonlyMap<string, SubagentRoleSpec> = new Map(
  SUBAGENT_ROLES.flatMap((spec) => [
    [spec.key, spec],
    [spec.stageLabel, spec],
    [spec.agentName, spec],
    [subagentTypeFor(spec), spec],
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
    throw new CallFailure('invalid_parameters', '参数无效：保真核对（fidelity-auditor）必须严格盲审，禁止传入编写简报、历轮计划、设备输出、机械规则或失败分析历史。请去掉 --prior-* 与 --brief-json 参数后重调', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
  }
  if (round >= 2 && (role.key === 'plan' || role.key === 'attribute') && priorRounds.length === 0 && !unrecordedAttribution) {
    throw new CallFailure('invalid_parameters', `参数无效：第 ${round} 轮 ${role.stageLabel} 缺少上一轮计划、设备返还或机械规则/失败分析历史，禁止无历史重派。请补充 --prior-plans、--prior-returns 或 --prior-answers 后重调`, "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
  }

  const quote = (value: string) => {
    const portable = value.replaceAll('\\', '/');
    if (process.platform === 'win32') {
      if (/["\r\n]/.test(portable)) throw new CallFailure('invalid_parameters', '参数无效：自检路径含换行或引号，不能生成守卫允许的命令', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
      return `"${portable}"`;
    }
    if (/[\r\n']/.test(portable)) throw new CallFailure('invalid_parameters', '参数无效：自检路径含换行或单引号，不能生成守卫允许的命令', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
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
  const runArg = quote(input.frozenRunDir ?? '<运行目录>');
  const lookupSkillDir = role.localLookup?.skill ? siblingDir(role.localLookup.skill) : skillDir;
  const lookupScriptPath = role.localLookup
    ? (role.localLookup.skill ? resolveSkillReferencePath(lookupSkillDir, `tools/${role.localLookup.script}`) : resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.script}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.script}`))
    : null;
  const lookup = lookupScriptPath ? `node ${quote(lookupScriptPath)} --run ${runArg} --param '<命令词，可带参数>'` : null;
  const contractScriptPath = role.localLookup?.contractScript
    ? (resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.contractScript}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.contractScript}`))
    : null;
  const contractLookup = contractScriptPath ? `node ${quote(contractScriptPath)} --run ${runArg} --method '<对象>.<方法>'` : null;
  const scopeBlock = scopeText.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const trimmedNote = note?.trim() ? note.trim() : 'none';
  const subagentType = subagentTypeFor(role);

  const modeSummary = compileBrief
    ? ` (mode: ${BRIEF_MODE_LABELS[compileBrief.task.mode] ?? compileBrief.task.mode} (\`${compileBrief.task.mode}\`); the structured brief is already joined in memory)`
    : '';
  const referenceLines = [
    `- Skill directory (read-only): ${skillDir}`,
    ...resolvedReferences.map((ref: ResolvedRoleReference) => `- ${ref.label} (\`${ref.relPath}\`${ref.size === undefined ? '' : `, ${sizeWords(ref.size)}`}): ${ref.fullPath}`),
  ];
  const headSections: string[] = [
    `Run this stage's one task as \`subagent_type="${subagentType}"\` (${role.stageLabel} / \`${role.agentName}\`).`,
    '',
    '## Parameters for this task',
    `- Dispatch id: ${subagentType} (${role.stageLabel} / ${role.key})`,
    `- Original case / object: ${caseRef}${input.caseTitle && input.caseTitle !== caseRef ? ' ' + input.caseTitle : ''}`,
    `- Round: ${round}${modeSummary}`,
    `- Input / brief path: ${briefPath}`,
    `- The only output path: ${outPath}`,
    ...wrapProseLine('- Note for this round: ', trimmedNote),
    '',
    '## Skill directory and reference paths (the paths were checked)',
    ...referenceLines,
    '',
    '## Tools and permission (read-only, and paths stay narrow)',
    `- Tools allowed this round: ${role.tools.join(', ')}`,
    ...(role.maxTurns === undefined ? [] : [`- Model-request limit for this session: ${role.maxTurns}. When it is used up, the session ends with the files already written.`]),
    `- Tools and actions forbidden this round: ${role.forbiddenTools.join(', ')}`,
    '- Do not run a cross-stage action from the parent session, and do not modify a file other than the only output path.',
  ];

  if (compileBrief) {
    headSections.push(
      '',
      '## Structured brief summary and precondition disclosure for this round (from compile-brief@1)',
      ...renderPrerequisiteLines(compileBrief.materials.prerequisites),
      ...renderPriorDeviceHistoryLines(compileBrief.prior_device_history),
      ...renderSupplementaryDisclosureLines(compileBrief),
    );
    if (compileBrief.task.user_rulings.length > 0) {
      for (const ur of compileBrief.task.user_rulings) {
        headSections.push(...wrapProseLine(`- ${ur.from_scope ? "Member's decision (recorded by the main session)" : 'Member ruling already in effect'} [${ur.target}]: `, `${ur.ruling} (recorded in: ${ur.source})`));
      }
    }
    headSections.push(...renderBedFactsLines(compileBrief.materials.bed_facts));
    if (compileBrief.task.directives.length > 0) {
      for (const dir of compileBrief.task.directives) {
        headSections.push(...wrapProseLine('- Writing constraint: ', dir));
      }
    }
  }

  const tailSections: string[] = [
    '',
    '## This round\'s range (使用者原话，由主会话记录)',
    '(The text below is the member\'s range, copied verbatim by the main session. Follow it. Do not narrow, rewrite or delete an original expectation. When the original conflicts with the manual, or something is undecided, write it into the target field by the role\'s rules, or hand it to the main agent to collect. Do not decide it yourself and do not ask the member.)',
    scopeBlock,
    '',
    '## This run',
    `The fixed duty and the tool range come from the registered \`${subagentType}\` (\`${role.agentName}\`) definition. This file only gives this run's parameters and the paths that were checked.`,
    ...(lookup ? ['How to write a command (syntax, parameter ranges, `value_domains`, the manual\'s original text with its reference, and the inverse), all at once. It queries the locked command tree directly. Do not read or search the raw `knowledge/manual.txt` or `commands.txt` as a whole file:', `\`${lookup}\``, 'Replace `--param \'<命令词，可带参数>\'` with `--heads \'<命令词前缀>\'` to list the command heads under a prefix, or with `--check \'<待核验命令>\'` to check the syntax and the inverse. It only reads this download. It does not call the Hub.'] : []),
    ...(contractLookup ? ['Look up an executor-contract method and a block kind (do not read contract.json, profile.json, slots.schema.json or tables/blocks-format.json piece by piece):', `\`${contractLookup}\``, 'Replace `--method \'<对象>.<方法>\'` with `--methods \'<对象>\'` to list one object\'s methods, or with `--block \'<块种类>\'` to read a block kind\'s required fields, optional fields and an example. Each only reads this download. It does not call the Hub.'] : []),
    ...(input.irSchemaSummary ? [input.irSchemaSummary] : []),
    ...(check ? ['After writing, run the check:', `\`${check}\``, 'One check takes a few seconds and can be run again. On a file that is not finished, it still says, item by item, what is missing and what does not match.'] : []),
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
    return fullText + `\n(The task file is over the ${maxTotal} character budget. The range, the extracted preconditions and the disclosures are kept in full and were not cut. Read it in parts.)\n`;
  }
  return fullText;
}
