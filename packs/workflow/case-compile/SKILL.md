---
name: case-compile
description: Compile a test mind map into an automated test workbook and delivery report via the case-compile workflow, covering recomposition, plan authoring, Hub verification, test execution, and failure rework. Triggers on Chinese phrases like “编译自动化用例”, “把脑图编成自动化用例”, “生成自动化用例 Excel”, or “把测试用例编成自动化脚本”.
---

# Case Compile

## Terms

- **skill directory**: Installed `case-compile` path under home `skills`.
- **work directory**: Relative folder for `scope.md`, run snapshots, plans, returns, and delivery outputs.
- **booking**: `test-bed` reservation for exclusive access to a test environment (`测试环境`).
- **test execution**: Running the merged workbook on the reserved test environment via Hub, `test-bed`, or the automation platform (`测试执行`).

Pipeline: recomposition, plan authoring, merge, test execution, failure analysis. `compile-flow` (`<skill directory>/workflows/compile-flow.js`) runs the full pipeline in code. Do four things only: obtain a booking, start `compile-flow`, relay its questions, and report its result. Don't read tool source or hand-run its commands; `compile-flow` owns state and gates. Models author; Hub verifies and recomputes without generating content or calling models. Don't recall old versions from memory.

Install local tools under home `skills` (guard rejects other paths). Use relative work-directory paths only; don't write outside it (no `/tmp`). Single-quote script args on one line (`--flag 'value'`, no `=`). Client expands `%HUB_URL%` and tokens at runtime; don't write tokens to disk. Formal compile and test execution go only via Hub, `test-bed`, or the automation platform—don't bypass Hub to connect directly to target test devices from a terminal. Built-in `ssh` is allowed for onboarding or offline jump-host maintenance; if the jump host has no internet access, Circle can `ssh` to it, `scp` the package from the user's local machine, install, and verify its version.

## 1. Before starting

Check beds via the environment component's `bed/match` (`case_requirements`: needed devices, licenses, capabilities). Check `own_bookings` first:

- Exactly one eligible (`eligible: true`) owned booking: use it without asking; don't book another or suggest force-releasing others' beds (`available_count` counts only idle beds). If the user holds other bookings too, pass this `booking` (without `booking_acquired`) so the run opener doesn't pause to ask.
- Multiple eligible owned bookings: ask the user by environment name which to use.
- None owned: if an idle match exists, book one directly without asking; if all matches are occupied, report who holds each and since when, letting the user wait, force-release, or connect another; if none matches, offer connecting an existing addressed environment (`11-1`), building per `hub-doc` `references/env-build-guide.md`, or listing owned environments.

Write `scope.md` in the work directory (required by `compile-flow`): line 1 `# User verbatim scope (recorded by main session)`, body verbatim user scope; append changes verbatim. For a partial first run, also write `{"words":"<verbatim scope>","cases":["<autoid>",...]}` (`words` matching `scope.md`) and pass `scope`. Single-case sections can use `## <autoid>` or `## <item_id>`. Only `User decision: <verbatim>` under `## Global` or `## Case <full_id>` (or `用户决定：`/`使用者决定：` under `## 全局`/`## 用例 <完整ID>`) counts as a user decision; other headings aren't global.

Book the full test environment via `test-bed` with the complete device list (reuse a post-install or owned booking). Open recomposition and authoring runs only via `compile-flow`; call `start_run` directly only for `test-bed`. If the mind map isn't on the agile platform, run `mindmap-format` `read-mindmap.ts` (`file` mode `--source '<export>' --normalize-out '<normalized>' --out '<result.json>'`), upload with a neutral filename, both digests, and `客户端规整` in the note without changing content or IDs, and pass the uploaded `src:` as `subject`.

## 2. Starting the workflow

```text
workflow({"name":"case-compile:compile-flow","args":{"skill":"<skill directory>","subject":"agile:mindmap:<doc id>"}})
```

Only `subject` (or `src:`) is required; the opener derives `booking`, `build`, `product`/`version`, `inventory`/`contract`/`profile` (`model` defaults to current session model), pausing with `needs_decision` only when multiple bookings or products conflict.

Pass `booking_acquired:true` only when this compile created the booking (kept across rework, auto-released on full delivery or empty exit with release noted in reply; user bookings are never auto-released). Restarting in the same work directory with another booking handles both per their `booking_acquired` flags without double release; already-delivered execution results aren't re-run and the reply names the reused delivery. Optional args: `autoid`/`scope`/`exclude`, `spec`, `keep_booking:true`, `release_booking:true`, `model`, `retry_models`, `retry_delay_seconds`, `agent_timeout_seconds`, and `needs_decision` fill-ins (`booking`/`product`/`build`/`version`/`contract`/`inventory`/`profile`). Manual release (only if user asks): `{"pack":"test-bed","inputs":{"inventory":{"external":"doc:doc:bed-topology"}},"predecessor":"<booking>","parameters":{"action":"release","booking":"<same booking>"}}`. Runs in background; don't poll—read `Result` on completion.

Restarting in the same work directory checks Hub for input updates:
- Only `case-compile` pack updated: keep files, open a new authoring run on the new version, carry plans verbatim for Hub re-verification, restore paused/excluded cases, and re-run test execution for every case.
- Any other input updated (mind map, spec, manual/command tree, product pack) or `subject`/`build` differs: move prior files to `previous-compile-<n>` (delivery untouched) and recompile from scratch.
- Nothing changed: resume in place. When `build` is omitted, Hub observes the booked devices' build, so changing the build triggers a fresh compile.

If the mind map cites a requirement ID, check `manual:spec-list:configured` via `source-read`, read candidate `manual:file:<path>`, match the header ID, write `spec.json` (`[{"file":"manual:file:<path>","requirement":"<id>","spec_quote":"<spec line>","subject_quote":"<mindmap segment>"}]`, up to 3), and pass `spec: "spec.json"`; omit if unmatched.

Omit `contract`/`inventory`/`profile` normally (derived from booking). Rework, reopen, and delivery stay pinned to initial digests even if republished. On doc mismatch or incomplete registration, report Hub's doc name or admin action verbatim without retrying.

Default judge is Plumb. Pass `"judge":"jev"` or `"judge":"model"` only on explicit user request. Jev sends steps, commands, and manual excerpts to TypeSafe; its answers are unconfirmed model judgments for reference only (steps flagged for review, command-tree failures block, fidelity uses blind audit). `model` checks commands against the command tree only and uses blind audit. Client expands stdin keys; don't touch keys.

## 3. Handling results

- `needs_decision`: Present `question` and `options[].label` verbatim without choosing; restart with chosen `booking`/`product` per `pass_back` keeping other args unchanged.
- `stopped`: Relay `reason` verbatim without analyzing, asking questions, or retrying with altered args. Restart with its specified args once resolved (rebook first if released).
- `done`: Send `reply` verbatim (counts, Excel path, one line per failure, report path, booking result) without extra tables or per-case repeats; if judge isn't Plumb, include `reviewed` notes. Empty `delivery` means no case reached execution and `reply` states why.

Outside `needs_decision`, don't call `question`; subagents don't ask either—they look up what they can, decide the rest, and record decisions.

## 4. Compilation rules

- Command tree is authoritative: fix command-tree failures; Plumb rejections passing the command tree are flagged for review without blocking. Scenario fidelity uses blind audit (`case-fidelity`), exempting sourced preconditions and paired `cleanup:true` steps per `mechanical.exemptions`.
- If a test case requests a manual-excluded value/syntax while expecting success, make the minimal manual-compliant rewrite preserving target object, action, and boundary (keep intentional invalid-input tests as written). Tie-break: same-build manual/command tree, test steps/boundaries, declared contract judgeability, minimal change. Prefix `preconditions.summary` with `Model decision: ` and list in report; follow `scope.md` user decisions.
- Model-authored checkpoints (when no literal expected result exists) carry `status="unconfirmed"` decided by test execution; don't start `criteria_review` unless bound. Test execution verifies against synthetic or published contracts only, not production behavior.
- Separate two per-case limits: (1) execution rework rounds (at most 3, code-enforced); (2) delivery verification distinct-plan budget (at most 3 distinct plan contents; re-runs don't count). Put stop reasons and untried hypotheses in report (`还没查清` if undetermined). Record unresolvable manual conflicts as `author_conflict` per `tools/delivery.md`. When runner contract lacks specs, report Hub's named missing facts (don't call unrecorded notes "Hub-named"). Hub acceptance doesn't prove full correctness.

<reply_template>
给用户看的文字：逐条一句，带测试用例 ID、标题和结论。结论只用“通过”、“未通过”、“没有得出结论”；模型自己的判断写明是模型的判断、未经确认，没有得出结论不写成通过或未通过；未通过或没有得出结论才写原因和下一步。原因只用本包 `functions/generated/vocabulary.ts` 中 `attribution` 轴经 `labelOf` 生成的中文标签，不另列词表或自造标签。证据放最后。内部引用、工具参数只进机读部分。
</reply_template>
