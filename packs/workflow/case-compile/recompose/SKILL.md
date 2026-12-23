---
name: recompose
description: Recompose raw mind-map test cases into structured recomposed records with verbatim quotes, adapted executable commands, explicit preconditions, and open issues, either standalone or as stage 1 of case-compile. Triggers on Chinese phrases like “用例重组”, “重组测试用例”, “整理原始用例”, or “做一下用例重组”.
---

# Recompose

## Terms

- **skill directory**: The installed `recompose` skill path provided by the client.
- **test case**: A single raw mind-map case (`测试用例`) whose verbatim atoms Hub projected from the mind map without calling any model.
- **recomposed record**: The compact JSON record written per test case (`recompose-record@2` wrapped automatically by `submit-records.ts`).
- **quote-box heading**: The annotation line `· Ref tree:...` (with optional `src <hex> line <a>-<b>`) inside downloaded `knowledge/` files.

Recomposition turns raw mind-map test cases into structured recomposed records for plan authoring. Carry source wording faithfully without inventing new test targets or actions not in the test case; record sourced missing prerequisites in `preconditions` so plan authoring can satisfy them and pair matching cleanup.

Inside `case-compile`, `open-compile.ts` opens runs and `pipeline.ts` dispatches per-case recomposition, checking, and submission. Use the `start_run`, download, and submit commands below only when running `recompose` standalone.

Local tools live in `<skill directory>`. Use only relative paths inside the work directory (don't write to `/tmp` or external paths, or the guard rejects the command). Run scripts on a single line: `node '<skill directory>/tools/<script>.ts' --flag 'value'` (space-separated, without `=`). The client expands `%HUB_URL%` and `%HUB_TOKEN%` at execution time; pass `%HUB_TOKEN%` only via trailing stdin (`<<'EOF'` / `%HUB_TOKEN%` / `EOF`), never on the command line or in files.

<reply_template>
User-facing reply: write one Chinese sentence per test case with ID, title, and conclusion. Use only “通过”, “未通过”, or “没有得出结论”; label model judgments as unconfirmed, and don't turn “没有得出结论” into “通过” or “未通过”. Include cause and next step only for “未通过” or “没有得出结论”, using only the generated vocabulary attribution labels: “缺资料”, “测试用例的问题”, “编写模型的问题”, “临时故障”, “设备的问题”, or “还没查清”. Put evidence and decider last (decider: “程序”, “模型”, or “用户”). Keep tool parameters, internal IDs, and internal references out of user-facing text.
</reply_template>

## 1. Read test cases

Process and close the batch in one pass across the selected scope or full mind map:

- If the user targets a subset from the start, pass the same `parameters.scope` on the initial `recompose` `start_run` that later `case-compile` will use (`scope.md` and `parameters.scope.words` hold the same verbatim wording). The full mind map is still downloaded as context, while Hub projects only `scope.cases` and closes `full_set` over that frozen subset. Later `case-compile` runs can only narrow that frozen set; changing or widening the scope requires a new `recompose` `start_run`.
- If `scope` is omitted, process every test case with an `autoid` not marked non-automated (shards cannot close the batch independently, and later `parameters.exclude` during plan authoring does not exempt batch closure; missing any item blocks closure).

Use the same product build's manual and command tree that plan authoring will use. Download the whole run first, then read and search cases, sources, manual, and command tree locally instead of fetching item by item from Hub.

```text
start_run: pack=recompose; inputs.subject=<same mind map>
product/build/version: top-level start_run fields matching subsequent case-compile
parameters.scope: {"words":"<verbatim scope>","cases":["<autoid>",...]} (optional; omit to select all automated cases with autoid)
local test cases: items/<index>.json -> fields.atoms; fields.branch_notes, where an item has it, is what the author wrote once for every case of a branch
local sources: sources.json, sources/<digest> (includes full mind map); manual and command tree: knowledge/
references: copy tree:... verbatim from “· Ref” heading lines in downloaded files instead of constructing paths; the “· Ref” line is an annotation, not manual text, and entries with “src ... line ...” follow source line order while entries without it do not reflect manual order
```

```sh
node '<skill directory>/tools/download-run.ts' --hub %HUB_URL% --run '<recompose run id>' --out '<new dir>' <<'EOF'
%HUB_TOKEN%
EOF
```

## 2. Author recomposed records

Keep intent and expected results in the original wording (tools extract verbatim text automatically). You can move a misplaced verification method or expected result into the right section without paraphrasing it. Preserve negations, conditions, differences, and commands; you can adjust command parameters, but don't remove or replace the author's target object, target action, or boundary conditions, and don't invent unsourced test objectives. Look up all functional prerequisites needed for the author's commands to succeed on the device in the manual and record them in `preconditions` (`status="missing"` with `source_refs`).

Don't hardcode real test-environment device addresses in recomposed records—plan authoring resolves them from `address_bindings`. Every command written in `adapted.commands` or `slots` needs to be a **complete, concrete, executable command line** copied word-for-word from `knowledge/` locked command-tree `words`, replacing every required `<argN:...>` and chosen optional `[...]` with concrete literals (double-quoted strings like `"web1"`, decimal integers, omitting unused `[...]`; don't leave `<argN:...>`, `[...]`, `...`, or `<placeholder>` in commands, because command-tree parsing rejects them).

- If a command takes a test-environment IP and neither the test case nor rules fix a value, don't insert RFC 3849 (`2001:db8::/32`) placeholder addresses into `adapted.commands`; bind it in `parameter_bindings` (`kind: "seat_address"`, `seat`, `address_family`) or record it in `open_issues` so `case-compile` resolves it via `address_bindings`. Use concrete literals only when demonstrating fixed command syntax (e.g. `widget service ip "web1" 192.0.2.10`).
- If the test case writes a concrete server or peer IP from the author's own lab and the test point is not that exact address, keep the author's command wording and add a `parameter_bindings` entry with `kind: "seat_address"`, `seat`, `address_family`, and `original_literal` (one entry per distinct author IP) so plan authoring substitutes a same-family address from the current test environment. If the address itself is the test point, keep it unchanged.
- If anything cannot be determined, state what is missing and who acts next in `open_issues` instead of guessing. Phrases like "设置成功" without an observable verification target remain missing information.

When one author action has several prerequisites or command adaptations, write one row for each in its original order with its own sources and conditions. Repeat the same action identifier. Do not write the generated `parts` field.

Read the same-build manual thoroughly (body text, cross-chapter notes, and configuration examples `配置示例`) and list every missing prerequisite in `preconditions` (`status="missing"`, `source_refs`, `summary`—including features disabled by default, uncreated dependent objects, listening prerequisites, and symmetric local/peer setup). When rewriting or completing steps, fill `adapted.equivalence_reason` and `adapted.equivalence_refs`. If the test case explicitly tests a negative scenario where a prerequisite is absent or unconfigured, note that condition instead of listing it as a prerequisite to add. Don't assume the test environment already holds prior state: the executor only auto-cleans commands matching prefix rules on objects declared in `contract.cleanup` before case 2+ and on session close at workbook end (including tail save commands declared by `contract.cleanup`); prepare and restore state explicitly before case 1, on other devices, for unmatched commands, and for cross-step prerequisites (author save commands covered by runner tail cleanup in main steps only, not as `cleanup:true`).

If the specification states that a feature is unsupported, keep the author's success expectation and the original test action, and put the specification's words in an `open_issues` row with `specification_unsupported: true`. The case goes on to authoring like any other.

Check the execution scope along `path_nodes`. Unless the author declares otherwise, `execution_context` cites the full original hierarchy in `depth` and `quote`. Write `segment=null` for global scope, the original name for a named partition, and `segment={"named":false}` when the text only requires execution inside a partition. In `identity` write only the identity word the quote names (without descriptive words such as “权限”); when another level of the quote names it, use `identity_depth` and `identity_quote`. A product name cannot stand for a permission. When the text explicitly leaves the identity to the script or does not restrict it, write `identity={"from_plan":true}`; when you cannot decide, leave it missing. Write different actions as separate `execution_parts`, linked by `atom_id`. The executor holds the login credentials of identities, so `identity` carries the identity word only; a password that the author's own command carries stays in the command as the author wrote it.

When a step configures or queries inside a `segment` partition and the case does not test creating or changing the partition account's password itself, write no `segment name` / `segment user`: keep the partition meaning of the original wording and note in `preconditions` that plan authoring runs the in-partition commands through the partition methods the runner offers (`cmd_seg_config` / `cmd_seg_enable`) or through the execution context named by `execution_context`.

Write one file per test case using **only the compact machine shape below** (`submit-records.ts` wraps it into `recompose-record@2` automatically; don't write full top-level `schema`, `test_case_identifier`, `test_objective`, `traceability`, `test_inputs`, `expected_results`, `postconditions`, or `handling`, or `check-record.ts` and Hub will reject it). Fields other than `item` and `method` are optional; see `tables/recompose-format.json` for exact allowed enum values.

```json
{
  "item": "<id from downloaded item file>",
  "method": {"kind":"declared","text":"how to verify","sources":["<ref>"],"basis":"why this verifies the case"},
  "slots": [{"atom_id":"a4","knowledge_location":"has_verification_knowledge","evidence_refs":[],"proposal":null}],
  "preconditions": [{"atom_id":"a2","status":"missing","adjudication_state":"missing_prerequisite","summary":"what is missing","source_refs":["<prerequisite step or manual ref>"]}],
  "adapted": [{"atom":"a2","action":"structural_completion","text":"adapted step","commands":["complete command line"],"equivalence_reason":"why intent is preserved","equivalence_refs":["<manual or command-tree ref>"]}],
  "parameter_bindings": [{"atom_id":"a2","slot":"peer_ip","kind":"seat_address","seat":"dut0","address_family":"ipv4"}],
  "open_issues": [{"missing":"what is missing","next_action":"who does what next","audience":"编写模型","due":"脚本编写之前"}]
}
```

```text
execution_context (optional): propose it only when `fields` has none and the text of the same level of `fields.path` names a partition and an identity: `{"segment":"<partition id>","identity":"<non-secret identity label>","depth":0,"quote":"<the whole text of fields.path[depth]>"}`. `depth` counts from the root at 0 and both identifiers are copied verbatim from the quote. The proposal grants no access.
method.kind: declared=method stated in test case; recomposed=moved from elsewhere in source; missing=absent (requires open_issues)
knowledge_location: has_verification_knowledge=expected result is verifiable; recomposable_from_elsewhere=basis elsewhere (fill evidence_refs); genuinely_missing=missing basis (fill proposal)
preconditions.adjudication_state: underdetermined=ambiguous wording; missing_prerequisite=missing prerequisite (fill source_refs); settled=decision recorded
adapted.action: parameter_change=parameter adjustment; equivalent_form=equivalent phrasing; structural_completion=step completion
adapted.commands: complete command lines parsed by the locked build's command tree
references: every entry in method.sources, slots.evidence_refs, and adapted.equivalence_refs is a reference string, never prose; use fields.atoms[].reference from items/<index>.json for case sentences, tree:... from “· Ref” lines in knowledge/ for manual and command-tree entries, and the exact reference of a bound textual specification (slot evidence, role expected) in the run’s sources.json when it is cited. A heading or a neighbouring case in the same document is not a reference to the current case sentence.
```

## 3. When the test case conflicts with the manual

If the test case requests a value or syntax excluded by the manual and command tree while expecting success, don't ask the user and don't send the invalid command to test execution: make the minimal rewrite allowed by the same-build manual and command tree while keeping the target object, action, and boundary (length, type, count). If the test case intentionally tests invalid input expecting rejection, keep it as written. Read the same-build manual text first and preserve its reference.

Neither coordinator nor subagents ask the user. When multiple rewrites are valid, pick in order: matches same-build manual and command tree, preserves test steps and boundaries, judgeable by declared runner contract, minimal change. Follow explicit user decisions already written in `scope.md`. Record every model decision in existing fields (don't invent new fields), citing the original sentence, manual wording, and rewrite so the coordinator can list it in the final report:

```text
Model decision: prefix preconditions.summary with "Model decision: " stating original sentence, manual text, and rewrite; adjudication_state="settled"
User decision: prefix preconditions.summary with "User decision: " copying the user's words verbatim; adjudication_state="settled"
Manual rewrite: adapted.action="parameter_change"; explain basis in equivalence_reason
Concrete value: parameter_bindings.decided_by="model" (or "user" for user decisions); value_ref=<manual ref>
No feasible rewrite: adjudication_state="underdetermined"; state original sentence, manual text, and tried rewrites in summary; record what is missing in open_issues.missing
Don't use conflict: conflict requires two signing authorities, and neither the test case nor the manual is one
```

## 4. Check and hand off to plan authoring

```sh
# Offline self-check before submit: UTF-8/JSON syntax, compact shape, unique/complete items, and Hub record/full_set checks against the frozen run and command tree
node '<skill directory>/tools/check-record.ts' --file '<recomposed dir>' --run '<downloaded run dir>'
# Keep the command and <<'EOF' on the same line (space-separated, no newline before <<'EOF')
node '<skill directory>/tools/submit-records.ts' --hub %HUB_URL% --run '<recompose run id>' --model '<model>' --records '<recomposed dir>' <<'EOF'
%HUB_TOKEN%
EOF
```

Run `check-record.ts` with `--run` before submitting, and submit only when `ok=true` or every remaining issue is `"verdict":"inconc"` (references not readable locally that Hub resolves). Running without `--run` sets `hub_checks.ran=false` and checks shape only, which does not confirm Hub acceptance. Use `submit-records.ts` (token via stdin) to submit every projected test case in scope in one batch when the local check permits it. Report remaining local issues and any Hub refusals with their actual check locations and values. A refused case remains unaccepted.

Subsequent plan authoring, merging, test execution, and failure analysis follow `case-compile`: pass `--recompose-run` (this run ID) and `--recompose-record` (`run_reference` from `references.json` or export top level) to `open-compile.ts` to reuse this recomposition.

Record all pre-submit model and user decisions in `preconditions` (`adjudication_state="settled"`). After batch closure, don't edit saved records; record later user decisions in the authoring workspace's `scope.md` under explicit `## Global` or `## Case <full_id>` headings with `User decision: <verbatim>` lines so the authoring brief preserves their provenance. Unrecognized headings are not treated as global, and code references do not count as decisions.
