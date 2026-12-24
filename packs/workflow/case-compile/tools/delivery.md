# Test Execution and Failure Analysis

After the first test execution, use this guide to run failure analysis, rework plans, and assemble the delivery directory without asking the user to choose routine implementation details mid-run. Each delivered workbook must have passed test execution as a whole. When batches pass separately, deliver the original workbooks separately and check each one's digest. List the other test cases separately.

`workflows/compile-flow.js` automates the entire flow: it polls returns with `tools/download-returns.ts` (`--wait 420`), dispatches `failure-attributor` per sections 2–3, records notes via `pipeline.ts note`, and builds delivery via `assemble-delivery.ts --state`. Manual invocation examples follow below (including `--wait 3600`).

## 1. Test execution

```sh
# Keep the command and <<'EOF' on the same line (no newline before <<'EOF')
node '<skill directory>/tools/download-returns.ts' --hub %HUB_URL% --run '<merge run id>' --out '<new dir>' --wait 3600 <<'EOF'
%HUB_TOKEN%
EOF
```

For manual long waits, start `download-returns.ts` with `background` and no `timeout` (foreground calls cap at 600s; on timeout the tool prints an AIP-151 long-running summary, exits with a `sysexits` retry code without writing files, and resumes cleanly when re-run). Follow the outcome: if all cases pass, assemble delivery (Section 5); if any case fails or the report is incomplete, analyze failures and run `pipeline.ts rework` (Sections 2 and 4).

- `outcome=not_dispatched` does not count as a test-execution round. Read `missing_facts` and `next_action` (the workflow submits the same plans again by itself, at most 3 times and 3 minutes apart, and then stops with those facts; once resolved, restarting the workflow with the same arguments has it resubmit once via `submit-plans.ts` and poll returns without manual resubmission or re-merging).
- When a step aborts the whole workbook, the tool marks unstarted downstream items `verdict: "none"` and `not_executed` (recording `aborted_by` and step number) and marks the job `aborted` (`by`, step number, `next_action`). Keep items unknown when no rule covers them instead of guessing from log text.
- If device output matches an executor failure phrase while no expected-result check inspected that line, keep delivery review unknown and deduplicate by summary; don't quote raw machine fields verbatim to the user.

## 2. Failure analysis

Read returns `index.json` (including `execution_refused` and `syntax_rejected`) and cross-check with session transcripts and `log.txt` (client commands appear in `log.txt` only when paired with a checkpoint). Check in order: build consistency, config activation, manual prerequisites (including peer symmetry), shared root causes, and device issues:

- When `^` rejects syntax, fix command syntax and prompt first. When device output contains an executor-declared execution-refusal phrase, don't attribute blame to model or device from that phrase alone—compare raw device output against the manual's parameter specification before changing anything.
- To check the length of a long name in a command or device output, read the returns index `index.json` under `syntax_rejected` and `execution_refused` at `names[].chars` (present when a name reaches 64 characters). `chars` counts only the characters of the name itself, excluding surrounding quotes, parentheses, and trailing sentence punctuation; if a dot follows the name, that entry carries `final_dot: true` and the dot is excluded from `chars` (a sentence period and a trailing FQDN dot look identical in prose, so judge from the command syntax whether it counts). Don't eyeball character counts or assume what the plan intended.
- If an interrupted session leaves cleanup incomplete, name the device and unfinished cleanup steps, and don't execute the next workbook until residual state is verified clean via read-only `tools/device-read.ts` through `test-bed` (the workflow runs this automatically when cleanup rules match); record unresolved residue in the report.
- On a repeat failure, verify first that your prior fix actually landed in the executed workbook. If the change landed and the exact same device output recurs, discard the prior hypothesis—it is falsified, so switch to a different mechanism or command form instead of repeating the same edit. Whenever the same-build locked manual with its examples, the bound specification or the device output of this compile supports an untried feasible hypothesis and rework rounds remain, test it (keep fixing and re-testing even on the last remaining round). Once the rounds of a case are spent, don't open another; the task file gives the current round and the limit. Classify a case as `缺资料` only when these, the command tree and the environment declarations contain no basis for any untried hypothesis. Use `check-plan.ts`'s `advice` to check round-over-round diffs.

Read the manual's parameter specification before reworking. Every authored parameter value needs to stay within the manual's documented range, length, character set, and allowed values. Any value generated only at device runtime needs to be captured earlier in the same automated test case—don't hardcode device-generated names, don't copy values from a prior run's device output, and don't rely on pre-existing state on the device. Use only methods declared by the runner contract for that device to configure and observe state; give slow device commands enough read time within the test-environment cap.

Rework preserves the full scope and every expected result of the test case—don't drop or weaken assertions to force a pass. `pipeline.ts rework` opens a fresh plan-authoring run via `open-compile.ts` (reusing the booking and recomposition) and carries over passing plans and fidelity judgments verbatim via `functions/carry-plans.ts`; don't submit edits into an already locked run or merge run. When stopped or refused items are excluded, `pipeline.ts reopen` opens a fresh run and carries the independently ready items the same way. The rejected authoring task retains its recorded outcome.

Keep two limits separate: (1) test-execution rework rounds—at most 3 rework rounds per test case under one version of the pack; a case written again under a newer version gets new rounds, and its numbering goes on (`not_dispatched`, `not_executed`, and unattributed unknown entries don't count); if the last round still fails, stop executing that case and run `pipeline.ts rework` excluding it from the delivery workbook (Section 4), without opening another round; (2) delivery verification distinct-plan budget—at most 3 distinct plan contents for delivery closure (re-running identical plan content does not increase the count). Write `还没查清` when no attribution holds. Stop early only when complete evidence proves a device or source conflict. Route formal test execution only through Hub, `test-bed`, or the automation platform—don't bypass Hub to connect directly to target devices over a terminal; for onboarding or offline jump-host maintenance, built-in `ssh` and `scp` bundle transfer/install/version-check are allowed.

For negative requirements (absent / no residue / no longer present), don't search device output for the prose sentence and don't drop the check: assert absence in device output (`OBSERVE_ASSERT` with `op="not_found"`). A `not_found` beside an assertion of the same output that finds something needs no criterion; alone it stands only for a check the author declared, or for a cleanup backed by a configuration and its inverse operation. Writing a report does not require halting unknown cases early; unresolved author conflicts or pending decisions can be excluded with `parameters.exclude`, and every undelivered case goes into the per-case report with missing facts left unknown. Record `defect_candidate` or `author_conflict` only after verbatim quote verification passes.

## 3. Writing per-case notes

<reply_template>
For each test case that did not pass, `root_cause` is all that people are shown of it: one plain Chinese sentence of about 30 characters that states the root cause as a fact which holds beyond this run. `judged`, `cause`, `remedy` and a verbatim contiguous single-file `evidence` excerpt go to `delivery.json` and to the next writer, without internal IDs.
</reply_template>

Before attributing `设备的问题`, rule out syntax mistakes, missing prerequisites, and rejected commands. If the test case asks for a value excluded by the manual, attribute `测试用例的问题` rather than `设备的问题`.

`pipeline.ts note` writes `{cases:{<autoid>:{round,judged,cause,root_cause,remedy,evidence}},batch}` into `<round dir>/notes/<index>.json`:

- Optional `defect_candidate`: `{repro,expected,actual}`. An analysis names `actual` by lines (`excerpt` or `file`, with `from_line` and `to_line`); the program puts the passage in.
- Optional `author_conflict`: `{"author":"<verbatim test-case sentence>","manual":"<verbatim manual text or line of a bound specification>","reference":"tree:…@… or src:…"}` (the bare reference of the manual entry or the specification, without a file name or a line number), only when the test case conflicts with it. Verifying quote existence does not prove the model's interpretation is right. A case with `author_conflict` can await author or user ruling regardless of round count or whether test execution ran; don't combine with `defect_candidate`; don't use when the test case intentionally tests invalid input; omit `round` and `evidence` if test execution has not run.
- A case whose recomposition record carries an `open_issues` row with `specification_unsupported: true` (the specification states its function unsupported) is not reworked after the round in which it failed, and keeps its fact, when the analysis of that round gives `attribution` `target_side` with the device's refusal as `evidence` and no `defect_candidate` or `author_conflict`, and no command of the case was refused with `^`. Without that analysis it is reworked like any other case.
- A case whose analysis lays the failure on the test case or the device (`author_input`, `target_side`), with an `author_conflict` whose `manual` quote says that it is not supported and an `evidence` in which the device says so too, is not reworked after that round either; both quotes are checked word for word. `delivery.json` has it as `closing` `unsupported` with both quotes.
- A case with `User decision (device defect): <verbatim>` (or `用户决定（设备缺陷）：`) under its own heading in `scope.md` is not reworked after a failed run, whatever its analysis says. `delivery.json` has it as `closing` `ruled_defect` with `ruling.words`, the user's words. `said_before` is the device output of the last run of a case that has not run since the pack was updated.
- Record manual intervention and uncleared device residue in `batch`.

## 4. Final delivery test execution

The executed workbook of each delivery or compile scope must retain the exact bytes tested together, with every included case passing and uncontradicted by later observations. The final delivery of several scopes combines those workbooks as described in section 6. If the last round did not pass completely or the report is incomplete, run `pipeline.ts rework` to open a delivery run: it excludes failing cases, opens a fresh plan-authoring run (don't submit changes to the locked previous run), carries passing plans and existing fidelity judgments verbatim, and merges for test execution (stop when `pipeline.ts rework` reports that the delivery test executions are used up; the pipeline holds that number).

## 5. Assembling the delivery directory

```sh
# Keep the command and <<'EOF' on the same line (no newline before <<'EOF')
node '<skill directory>/tools/assemble-delivery.ts' --hub %HUB_URL% --runs '<merge run id>,<merge run id>' --recompose '<recompose run id>' --state 'pipeline.json' --open 'open-compile.json' --out '<new dir>' <<'EOF'
%HUB_TOKEN%
EOF
```

`--open` is required; the tool reads the judge mode (default Plumb) and scope from it and verifies consistency across all rounds. Passing `--state` summarizes the final report directly and discovers every run under the same recomposition (listing `not_dispatched` runs separately without counting them as rounds). It writes `case.xlsx`, `unsuccessful_cases.xlsx`, `delivery_report.md`, `unsuccessful_cases.md`, `junit.xml` and `delivery.json` (the two workbooks only when the corresponding workbook exists; a managed run has `unsuccessful-<n>.xlsx` in place of `unsuccessful_cases.xlsx`, each the workbook in which cases that did not pass were executed last). `--keep-input yes` also writes `delivery-input.json`, the report input the delivery was made from, and records its digest in `delivery.json` (`input`); the scopes of a compile cut into scopes are delivered this way (section 6). `delivery_report.md` says how many cases passed and how many did not, why each of those did not in one sentence, what each file is, and what to know before relying on the result; `unsuccessful_cases.md` holds the table of the cases that did not pass. The reply and `junit.xml` have the same sentence, and `delivery.json` has it as `root_cause`, with `root_cause_by` (`program` or `model`). The program has a fixed sentence for what it recorded itself. Otherwise the sentence is the `root_cause` of the analysis; an analysis of an earlier version gives the first sentence of its `cause` where that is short, or else the sentence of its attribution code. All that the sentence rests on is in `delivery.json`, by case: the analysis (`model_claims`, with `claims_by_program` for the texts that the program wrote), `author_steps`, `device_output`, `model_checkpoints`, `model_rewrites`, `address_replacements`, `accounts_of_environment`, `unmet_preconditions`, `suspected_before`, and `stopped` for a case that stopped before it ran.

When exit code is `0` and `hints` is empty, use `reply` verbatim and release the booking according to `open-compile.json`'s `booking_acquired` (override with `--keep-booking yes` or `--release-booking yes`; release outcome goes into `booking` and the final line; non-empty `hints` skips release). If this invocation passed a different booking than `open-compile.json`, the workflow passes `--booking` (plus `--booking-acquired yes` if acquired in this run) so that booking is kept or released without touching the earlier one. If delivery reuses the same test-execution run as an earlier complete delivery in the same directory, `reply` and `delivery_report.md` begin with “这次没有再测试执行” (or the tool's reuse sentence, naming which delivery was reused and when that test execution started) and `delivery.json` records `repeats`. For a case with `author_conflict`, the user decisions that `scope.md` names for it are kept as `user_rulings`.

## 6. The final delivery of a compile cut into scopes

A compile cut into scopes (`compile-scopes/index.json` exists) delivers each scope as in section 5 with `--keep-input yes`, into the delivery directory of that scope. When every scope has its delivery, one delivery is made over all of them:

```sh
# Keep the command and <<'EOF' on the same line (no newline before <<'EOF')
node '<skill directory>/tools/assemble-scopes.ts' --hub %HUB_URL% --index 'compile-scopes/index.json' --open 'open-compile.json' --state 'pipeline.json' --out 'delivery-final' <<'EOF'
%HUB_TOKEN%
EOF
```

Run it in the work folder. `--out` is always `delivery-final`. `--keep-booking yes`, `--release-booking yes`, `--booking` and `--booking-acquired yes` mean what they mean in section 5, and the answer has the shape of `assemble-delivery.ts`. It refuses until every scope has its delivery, and it trusts only the Hub: each executed workbook of a scope is checked against the Hub's record of its test execution (the digest of the file, the cases the job ran, that all of them passed), and a refusal names the file and the scope.

`delivery-final` holds `case.xlsx`, `unsuccessful_cases.xlsx` (when a case did not pass), `delivery_report.md`, `unsuccessful_cases.md`, `junit.xml` and `delivery.json`, and no copy of a file of a scope: the report says where each executed workbook stays; `source.delivery` and `composed_of[].delivery` in `delivery.json` give its directory relative to the work folder. With one executed workbook, `case.xlsx` is that workbook byte for byte and was tested as a whole. With several, `case.xlsx` is made from the Hub's plan runs of those workbooks (each regenerated and compared with the digest of what ran), the cases in the order of the mind map; it was not executed as a whole and the report says so. `unsuccessful_cases.xlsx` is never executed. What the generator or the Hub refuses (a case in two workbooks, execution identities that differ, more rows than the template holds, a plan run made under another version of the pack) ends the command with that refusal and leaves nothing under `delivery-final`.

A flow command is stopped after 600 seconds. The plan inputs are kept in `compile-scopes/final-reads`, so a second call can reuse those downloads while reading the jobs of the executed workbooks from the Hub again. The directory is written as a unit; its file digests and answer are saved before the directory is renamed. If a command ends after the rename, the next call checks those digests and completes the record without changing the delivered files. A later call checks the recorded files and settles bookings according to the current arguments, as in section 5, retaining the recorded results.
