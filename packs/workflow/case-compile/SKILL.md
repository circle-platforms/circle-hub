---
name: case-compile
description: Compile a test mind map into an automated test workbook and delivery report via the case-compile workflow, covering recomposition, plan authoring, Hub verification, test execution, and failure rework. Triggers on Chinese phrases like “编译自动化用例”, “把脑图编成自动化用例”, “生成自动化用例 Excel”, or “把测试用例编成自动化脚本”.
---

# Case Compile

## Terms

- **skill directory**: Installed `case-compile` path under home `skills`.
- **work directory**: Relative folder for `scope.md`, run snapshots, plans, returns, and delivery outputs.
- **booking**: `test-bed` reservation for exclusive access to a test environment (`测试环境`).
- **test execution**: Running a submitted workbook on the booked test environment through Hub (`测试执行`).

Pipeline: recomposition, plan authoring, merge, test execution, failure analysis. `compile-flow` (`<skill directory>/workflows/compile-flow.js`) runs it in code. Obtain a booking, start `compile-flow`, follow the returned status, relay its questions and report its result. Don't read tool source or hand-run its commands; `compile-flow` owns state and gates. Models author; Hub verifies and recomputes without generating content or calling models. Don't recall old versions from memory.

Always respond to the user in Chinese.

Install local tools under home `skills` (guard rejects other paths). Use relative work-directory paths only; don't write outside it (no `/tmp`). Single-quote script args on one line (`--flag 'value'`, no `=`). Client expands `%HUB_URL%` and tokens at runtime; don't write tokens to disk. Formal compile and test execution go only via Hub, `test-bed`, or the automation platform—don't connect to target test devices directly from a terminal. Built-in `ssh` is allowed for onboarding or offline jump-host maintenance; if the jump host has no internet access, Circle can `ssh` to it, `scp` the package from the user's local machine, install, and verify its version.

## 1. Before starting

Check beds via the environment component's `bed/match` (`case_requirements`: needed devices, licenses, capabilities). Check `own_bookings` first:

- Exactly one eligible (`eligible: true`) owned booking: use it without asking; don't book another or suggest force-releasing others' beds (`available_count` counts only idle beds). If the user holds other bookings too, pass this `booking` (without `booking_acquired`) so the run opener doesn't pause to ask.
- Multiple eligible owned bookings: ask the user by environment name which to use.
- None owned: if an idle match exists, book one directly without asking; if all matches are occupied, report who holds each and since when, letting the user wait, force-release, or connect another; if none matches, offer connecting an existing addressed environment (`11-1`), building per `hub-doc` `references/env-build-guide.md`, or listing owned environments.

Write `scope.md` in the work directory (required by `compile-flow`): line 1 `# User verbatim scope (recorded by main session)`, body verbatim user scope; append changes verbatim. For a partial first run, also write `scope.json` with `{"words":"<verbatim scope>","cases":["<autoid>",...]}` (`words` matching `scope.md`) and pass its path, `"scope":"scope.json"`. Single-case sections can use `## <autoid>` or `## <item_id>`. Only `User decision: <verbatim>` under `## Global` or `## Case <full_id>` (or `用户决定：`/`使用者决定：` under `## 全局`/`## 用例 <完整ID>`) counts as a user decision; other headings aren't global. When the user rules that the failure of a case is a device defect, record their words under that case's own heading as `User decision (device defect): <verbatim>` (or `用户决定（设备缺陷）：`): once its last run failed, the case is not written or run again, the report says that the user ruled so, and `delivery.json` has the user's words. Remove the line to withdraw the ruling.

Book the full test environment via `test-bed` with the complete device list (reuse a post-install or owned booking). Open recomposition and authoring runs only via `compile-flow`; call `start_run` directly only for `test-bed`. If the mind map isn't on the agile platform, run `mindmap-format` `read-mindmap.ts` (`file` mode `--source '<export>' --normalize-out '<normalized>' --out '<result.json>'`), upload with a neutral filename, both digests, and `客户端规整` in the note without changing content or IDs, and pass the uploaded `src:` as `subject`. Build install: `tools/install-build.md`.

## 2. Starting the workflow

Start once for the entire selection, which remains one compile. Circle sets how many subagents work at once. The workflow merges plans and runs device batches within the compile. Report the final delivery. When it combines several executed workbooks, only the source workbooks were tested. See `tools/scopes.md` for the source records and how earlier compiles with recorded scopes resume.

```text
workflow({"name":"case-compile:compile-flow","args":{"skill":"<skill directory>","subject":"agile:mindmap:<doc id>"}})
```

Only `subject` (or `src:`) is required; the opener derives `booking`, `build`, `product`/`version`, `inventory`/`contract`/`profile` (`model` defaults to current session model), pausing with `needs_decision` only when multiple bookings or products conflict.

Pass `booking_acquired:true` only when this compile created the booking (kept across rework, auto-released on full delivery or empty exit with release noted in reply; user bookings are never auto-released). Optional args: `autoid`/`scope`/`exclude`, `spec`, `keep_booking`, `release_booking`, `model`. Runs in background; read `Result` on completion. Read `tools/restart.md` for a restart or booking release.

If the mind map cites a requirement ID, check `manual:spec-list:configured` via `source-read`, read candidate `manual:file:<path>`, match the header ID, write `spec.json` (`[{"file":"manual:file:<path>","requirement":"<id>","spec_quote":"<spec line>","subject_quote":"<mindmap segment>"}]`, up to 3), and pass `spec: "spec.json"`; omit if unmatched.

Omit `contract`/`inventory`/`profile` normally (derived from booking). A start takes up newer rules of the executor and a newer configuration of the test environment where they say something new (`tools/restart.md`). After a document mismatch or an incomplete registration don't start again before an administrator has acted: `detail` of the result has the document or the command for them.

Default judge is Plumb. Pass `"judge":"jev"` or `"judge":"model"` only on explicit user request. Jev sends steps, commands, and manual excerpts to TypeSafe; its answers are unconfirmed model judgments for reference only (steps flagged for review, command-tree failures block, fidelity uses blind audit). `model` checks commands against the command tree only and uses blind audit. Client expands stdin keys; don't touch keys.

## 3. Handling results

- `needs_decision`: Present `question` and `options[].label` verbatim without choosing; restart with chosen `booking`/`product` per `pass_back` keeping other args unchanged.
- `stopped`: Report `reason` verbatim and keep the recorded results. `reason` is written for the user; `detail` has the words of the tool, the client or the model service, for you and for a maintainer. `next`, here or beside `reply`, says what is left for you to do or what the next launch needs.
- `done`: Send `reply` verbatim (counts, Excel path, one sentence of root cause per case that did not pass, report path, booking result) without extra tables or per-case repeats; if judge isn't Plumb, include `reviewed` notes. Empty `delivery` means that no workbook went to the devices since the compile was opened or went on under a newer version, and `reply` says what became of each case; the own words of the tool, the Hub or the model that stopped a case are in `excluded[].said` (with a delivery, also in `stopped` of the case in `delivery.json`).

Outside `needs_decision`, don't call `question`; subagents don't ask either—they look up what they can, decide the rest, and record decisions.

## 4. Compilation rules

- Command tree is authoritative: fix command-tree failures; Plumb rejections passing the command tree are flagged for review without blocking. Scenario fidelity uses blind audit (`case-fidelity`): it looks for a wrong device that the plan would still pass.
- If a test case requests a manual-excluded value/syntax while expecting success, make the minimal manual-compliant rewrite preserving target object, action, and boundary (keep intentional invalid-input tests as written). Tie-break: same-build manual/command tree, test steps/boundaries, declared contract judgeability, minimal change. `delivery.json` has every such rewrite with the author's sentence (`model_rewrites`). A decision of the user in `scope.md` overrides it.
- Model-authored checkpoints (when no literal expected result exists) carry `status="unconfirmed"`: the executor checks only the assertion, a value that stands in `rationale` or `description` is checked by nobody, and nobody reads the output of a case that passed; don't start `criteria_review` unless bound. Test execution verifies against synthetic or published contracts only, not production behavior.
- Separate two per-case limits: (1) execution rework rounds (at most 3, code-enforced); (2) delivery verification distinct-plan budget (at most 3 distinct plan contents; re-runs don't count). Record unresolvable conflicts with the manual or a bound specification as `author_conflict` per `tools/delivery.md`. When runner contract lacks specs, report Hub's named missing facts (don't call unrecorded notes "Hub-named"). Hub acceptance doesn't prove full correctness.

<reply_template>
给用户看的文字：没有通过的用例，每条只写编号、标题和一句根本原因，用 `reply` 里的原句，不补次数、步骤、引文和下一步。通过的只写条数。原因是模型的判断，这句话对全部用例只说一次。内部引用、工具参数只进机读部分。
</reply_template>
