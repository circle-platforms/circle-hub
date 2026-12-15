---
name: recompose
description: Recompose original cases on their own, or as section 1 of case-compile. Turn original cases into recomposed cases, keeping the original meaning and sentences, the rewritten steps, the concrete values and what is missing. Handle the whole set or a given range. Needs the mind map document number on the agile platform.
---

# Recomposition

An original case goes through 用例重组 and becomes a recomposed case, which is then handed to 脚本编写. This moves the original text. It does not create content, and it does not add an object or an action the original case did not write. A missing precondition that has a source is written in `preconditions`, for 脚本编写 to supply and to pair with the inverse cleanup. The Hub has already read the original case's intent, action and expectation from the mind-map position. It does not call a model.

Inside case-compile, `open-compile.ts` opens the run, and `pipeline.ts` dispatches and runs each case's recomposition, check and submission. The `start_run`, download and submit commands below are only for doing 用例重组 on its own.

Local tools are in the `<技能目录>` the client gives. A command and a file use only a path relative to the work directory (not `/tmp` or another directory outside it). `execute` runs only one line, `node '<技能目录>/tools/<script>.ts' --option 'value'` (a space between them). The client expands `%HUB_URL%` and `%HUB_TOKEN%` when it runs the command. A tool that needs the token does not write the token on the command line or in a file. It takes three lines of standard input at the end of the command: `<<'EOF'` / `%HUB_TOKEN%` / `EOF`.

One sentence per original case, with the id, the title and the conclusion. The conclusion uses only 通过, 未通过, 无结论. A judgment that is the model's own says it is the model's judgment and is not confirmed. 无结论 is not written as 通过 or 未通过. Write a cause and a next step only for 未通过 or 无结论. The cause uses only the attribution labels from the generated vocabulary: 缺资料, 原始用例的问题, 编写模型的问题, 临时故障, 设备的问题, 还没查清. Evidence and who decided go last. Who decided is 程序, 模型 or 使用者. A tool parameter and an internal reference stay in the machine-readable part.

## Reading the original cases

Handle the range, or the whole set, once, and close the batch. When the member asks from the start to do only some cases, pass the same `parameters.scope` from the first `recompose` run as the later `case-compile` (`scope.md` and `parameters.scope.words` are the same original words; the whole mind map is still downloaded as context; the Hub projects items only for the cases in `scope.cases` and closes the batch in `full_set` against the frozen whole set; a later `case-compile` range must be a subset of those frozen items; the range is fixed at the first `start_run`; changing or widening it mid-way requires a new `start_run` that opens `recompose` again). When `scope` is omitted, handle every original case in the document that has an `autoid` and is not declared non-automated (a slice cannot close the whole batch by itself; a later 脚本编写 that excludes with `parameters.exclude` does not excuse closing the whole batch; a missing case blocks the close). Use the same build's manual and command tree as the later 脚本编写. Download the whole set first, then read each original case and the manual and command tree locally. Do not fetch the Hub case by case or page by page.

```text
start_run: pack=recompose; inputs.subject=<the same mind map>
product/build/version: top level of start_run, the same as the later case-compile
parameters.scope: {"words":"<范围原话>","cases":["<autoid>",...]} (optional; the same original words as scope.md and case-compile; the whole mind map is still downloaded as context; omit it and the selection is every original case in the document that has an autoid and is not declared non-automated)
local original cases: fields.atoms in items/<index>.json
local sources: sources.json, sources/<digest> (including the whole mind map); manual and command tree: knowledge/
Copy the reference from the "· 引用" line in the downloaded file; do not assemble it. That line is a label, not the text. An entry whose label carries "源 … 行 …" is ordered by those source line numbers. An entry without 源 is not in manual order.
```

```sh
node '<技能目录>/tools/download-run.ts' --hub %HUB_URL% --run '<用例重组编号>' --out '<新目录>' <<'EOF'
%HUB_TOKEN%
EOF
```

## Writing the recomposed case

Keep the intent and the expectation as the original case's own sentences. The tool takes them verbatim. Do not retype them. A verification method or a result written in the wrong place may be moved to the right place. Do not rephrase it. Keep a negation, a condition, a difference and a command. A command may change a parameter. Do not delete or replace the author's object under test, action under test or boundary, and do not add an unsourced test target. A functional precondition the author's command needs in order to hold on the device must be collected from the manual in step 2 and written in `preconditions` (`status="missing"` / `source_refs`).

A recomposed case does not carry a concrete device or a real address of the test environment. At 脚本编写 the program chooses it from `address_bindings` for the test environment. Every command written in `adapted.commands` or `slots` must be one concrete executable command line (copy `words` from the command tree locked in `knowledge/`, token by token; replace every required `<argN:...>` and every optional `[...]` you use with a legal literal: a string in double quotes such as `"web1"`, an integer in decimal; omit an optional `[...]` you do not use; do not leave `<argN:...>`, `[...]`, `...` or `<中文>`). When the syntax has a test-environment IP and neither the sentence nor a rule fixes the value, do not write an RFC 3849 (`2001:db8::/32`) placeholder in `adapted.commands`. Bind the seat and the address family instead (`parameter_bindings` with `kind: "seat_address"`, `seat` and `address_family`, or name it in `open_issues`), and let case-compile lower it through `address_bindings`. Write a concrete literal only when showing a definite command (for example `widget service ip "web1" 192.0.2.10`. Not an example: `widget listener <arg1:ipv4/ipv6> [<arg2:int ...>]` or a `<源IP>` bracket). When the sentence names a concrete address that is the author's own server or peer, and the test point is not that address, keep the sentence's command and also write `parameter_bindings` with `kind: "seat_address"`, `seat`, `address_family` and `original_literal` (the author's value). 脚本编写 replaces it with an address of the same family on this test environment. One row per distinct author address. When the test point is that address, keep the original value. When it cannot be said, write what is missing and who does what next. Do not invent an answer. A statement that only says the setting succeeded, with no observation that can be judged, is still 缺资料.

Read the manual (the manual text of the same build, notes that cross chapters, and configuration examples). Write every precondition the original case needs in order to hold, in `preconditions` (`status="missing"` + `source_refs` + `summary`: a feature that defaults to off, a dependent object that was not created, a listen precondition, a local side and a peer side). When an original action was rewritten as an equivalent, or a step was completed, write `equivalence_reason` and `equivalence_refs` on `adapted`. When the original case explicitly tests the reverse case that the precondition is absent or not configured, record that the precondition is the test condition. Do not turn it into a precondition that must be supplied. Do not assume the test environment already has it. The runner automatically cleans, before case 2 and later and when the whole workbook closes the connection, only configuration that was sent on an object `contract.cleanup` names and that matches a prefix rule (a closing command includes a save, and that rule declares it too). Before case 1, on any other device, for a command that matched no rule, and for a precondition that spans steps, prepare and restore explicitly (a save or similar command the runner's closing covers is written only as a main step, not as `cleanup:true`).

A file whose slot is `evidence` in the source list is the specification bound when the run was opened. When the sentence expects success and the specification's own words say it is not supported, do not rewrite it. Write `open_issues` `missing` as `规格书写明：<verbatim text>` and `next_action` as `编写模型声明跳过本条`. A point the specification does not mention is not 缺资料.

When the step cannot be done without a command that has a credential parameter (`cmd-lookup.ts --param` prints a line that starts with `口令位` for that command), do not rewrite it. Write `open_issues` `missing` as `产品声明的口令位：<that line verbatim>` and `next_action` as `编写模型声明跳过本条`.

One file per original case. Only the short machine shape below is accepted (`submit-records` wraps it as `recompose-record@2`. Do not write a full `schema` / `test_case_identifier` / `test_objective` / `traceability` / `test_inputs` / `expected_results` / `postconditions` or `handling`, or it is refused). Anything after the first two may be omitted. A sentence that raised no question stays as it is. Field values (for example `method.kind` allows `declared`, `recomposed` and `missing`) follow `tables/recompose-format.json`.

```json
{
  "item": "<id in the downloaded file>",
  "method": {"kind":"declared","text":"how to verify","sources":["<reference>"],"basis":"why this verifies it"},
  "slots": [{"atom_id":"a4","knowledge_location":"has_verification_knowledge","evidence_refs":[],"proposal":null}],
  "preconditions": [{"atom_id":"a2","status":"missing","adjudication_state":"missing_prerequisite","summary":"what is missing","source_refs":["<what to do first, or a manual reference>"]}],
  "adapted": [{"atom":"a2","action":"structural_completion","text":"the rewritten step","commands":["a complete command line"],"equivalence_reason":"why the meaning is kept","equivalence_refs":["<a manual or command-tree reference>"]}],
  "parameter_bindings": [{"atom_id":"a2","slot":"peer_ip","kind":"seat_address","seat":"dut0","address_family":"ipv4"}],
  "open_issues": [{"missing":"what is missing","next_action":"who does what next","audience":"the writing model","due":"before 脚本编写"}]
}
```

```text
method.kind: declared = the original case wrote the method; recomposed = the method was moved from elsewhere; missing = there really is none, and open_issues is required
knowledge_location: has_verification_knowledge = the expectation can be judged; recomposable_from_elsewhere = the basis is elsewhere, write evidence_refs; genuinely_missing = the basis is missing, write proposal
preconditions.adjudication_state: underdetermined = the form is not clear; missing_prerequisite = a precondition is missing, write source_refs; settled = there is already a decision
adapted.action: parameter_change = a parameter changed; equivalent_form = an equivalent form; structural_completion = the structure was completed
adapted.commands: a complete command line, parsed by that build's command tree
reference: every item of method.sources, slots.evidence_refs and adapted.equivalence_refs is a reference, not the sentence. This case's sentence is fields.atoms[].reference in items/<index>.json. The manual and the command tree take the tree: on the "· 引用" line in knowledge/
```

## When the original case and the manual disagree

When the manual and the command tree exclude a value or a form the original case requires, and the expectation is success, do not ask the member and do not send the original line to the device. Make the smallest change the manual and the command tree allow, and keep the object under test, the action under test and the boundary (length, type and count stay). When the original case is itself a test of illegal input and the expectation is that it is refused, this is not that problem. Write it as it is. Read the same build's manual first, and keep its reference.

Neither the main agent nor a subagent asks the member. When there is more than one change, take them in this order: it matches the same-build manual and command tree, it keeps the author's step and boundary, a declared executor can decide it, and it changes the least. Follow a decision the member already wrote in scope.md.

Save the decision in the fields that already exist. Do not invent a structure. Each model decision states the original sentence, the manual's words and the change, and the main agent lists it in the final report.

```text
Model decision: preconditions.summary starts with "模型决定：", and states the original sentence, the manual's words and the change; adjudication_state=settled
The member already decided: preconditions.summary starts with "使用者决定：", and copies the member's words; adjudication_state=settled
Rewritten from the manual: adapted.action=parameter_change; equivalence_reason states the basis
A value that is decided: parameter_bindings.decided_by="模型" (a member's decision writes "使用者"); value_ref=<manual reference>
A rewrite from the manual still cannot be carried out: adjudication_state=underdetermined; summary states the original sentence, the manual's words and the changes that were tried; open_issues.missing states what is missing
Do not use conflict: it requires two sources that are allowed to issue it, and neither the original case nor the manual is one
```

## Handing it to script writing

```sh
# Before submitting, check offline: UTF-8 and JSON syntax, the one short form, item unique and complete, and the Hub's check of a recomposition record against the frozen run and command tree (one file or a directory; it does not contact the Hub)
node '<技能目录>/tools/check-record.ts' --file '<重组后的用例目录>' --run '<下载运行目录>'
# The command and <<'EOF' are one line (a space between them; do not break the line before <<'EOF')
node '<技能目录>/tools/submit-records.ts' --hub %HUB_URL% --run '<用例重组编号>' --model '<模型>' --records '<重组后的用例目录>' <<'EOF'
%HUB_TOKEN%
EOF
```

Run `check-record.ts` before submitting, and always pass `--run`. Submit only when the output is `ok=true`, or every remaining problem is `"verdict":"inconc"` (a reference this machine cannot read; the Hub judges it). Offline, it finds an encoding or syntax error, a misuse of a full-schema field, a missing `item` or `method`, or the same `item` twice, and it runs the Hub's check of a recomposition record (`record`, `full_set`) against the same frozen run and command tree. A problem the Hub would refuse (a reference written as the sentence, a value outside the declared range, a rewritten command the command tree does not accept) is reported here too. Change it at the position and the value that were reported, then submit. Without `--run`, `hub_checks.ran` in the result is `false`: only the shape was checked, and that is not the Hub accepting it. `submit-records.ts` then takes the token from standard input, fills in what a rule can decide, and hands the recomposed cases in this range to the Hub in one submission (the whole document, when `scope` was not set). Every projected original case has a file. Correct what the answer points at and submit again. It is finished only when every check is correct.

The later 脚本编写, 脚本合并, 上机验证 and 失败分析 follow the case-compile skill. Its `open-compile.ts` adds `--recompose-run` (this recomposition's run id) and `--recompose-record` (`references.json` in the download directory, or `run_reference` at the top of the export) and keeps this recomposition.

A model decision and a member's decision made before submission are both written on a settled `preconditions` entry and its summary. After the recomposition batch is closed, do not change a record that was saved. In the later writing work directory, record them line by line in `scope.md` under an explicit `## 全局` or `## 用例 <完整ID>` heading, as `使用者决定：<原话>`. The writing brief keeps the source. An unknown heading is not treated as global. A code reference is not a decision.
