---
name: case-compile
description: Turn the original cases of a test mind map into an automated-case workbook by recomposing, writing the script, letting the Hub check it, running it on the test bed, reworking failures, and delivering the workbook and the report; needs the mind map's document number on the agile platform and a test-bed booking.
---

# Automated cases

Steps: 用例重组, 脚本编写, 脚本合并, 上机验证, 失败分析. `compile-flow` (`<技能目录>/workflows/compile-flow.js`) starts runs, dispatches subagents, runs gates, merges, waits, analyzes, reworks, and assembles delivery. The lead only obtains the booking, starts the workflow, answers it, and reports. It does not read tool source or type the workflow's commands. The model writes. The Hub checks and recomputes. It does not generate or call a model. Do not fill an old version from memory.

Tools live in `<技能目录>`, installed into this home's `skills` (a guard elsewhere refuses). Paths are relative to the work directory. Do not write outside it (`/tmp` included). One local command line, single quotes, no `=`. The client expands `%HUB_URL%` and the token; the token is not stored. A formal compile and 上机验证 run only through the Hub, `test-bed`, or the automation platform.
Do not bypass the Hub by opening a terminal straight to the device under test for that formal run.
A jump host used for access or offline maintenance may use Circle's own `ssh`.
When that jump host has no external network and the program cannot be installed there, Circle connects with `ssh` and copies the program from the member's computer onto the jump host with `scp`, then installs it and checks the version.

## 1. Before starting

`bed/match` (`case_requirements`: devices, licences, capabilities). Read `own_bookings` first. Exactly one booked environment with `eligible` true: use it. Do not ask, do not book another, do not suggest force-release. `available_count` is idle only; 0 is not "none usable". Other bookings too: pass this `booking` and not `booking_acquired`, or the tool asks about every booking. Several eligible: ask which name. Do not choose. None eligible and one idle match: take it, no picker. All matches held by others: say who and since when; the member waits, force-releases, or connects another. None usable: `11-1`, or `hub-doc` `references/env-build-guide.md`, or list the member's environments.

Write `scope.md`. First line `# 使用者原话，由主会话记录`. Body and later changes are verbatim. Without it, `compile-flow` does not start. A partial first run also writes `{"words":"<范围原话>","cases":["<autoid>",...]}` (`words` = `scope.md`) and passes `scope`. One case may be `## <autoid>` or `## <item_id>`. A decision counts only under `## 全局` or `## 用例 <完整ID>`, as `使用者决定：<原话>`. Any other heading is not global.

`test-bed` for the whole environment; list every device. Keep a booking still held after an install. Recompose and script runs open only through `compile-flow`. `start_run` opens only `test-bed`. Off the agile platform: `mindmap-format` `read-mindmap.ts` file `--source '<导出文件>' --normalize-out '<规整文件>' --out '<结果.json>'`, upload a neutral name, note both digests and 「客户端规整」, do not change content or ids. `subject` is the uploaded `src:`.

## 2. Starting

```
workflow({"name":"case-compile:compile-flow","args":{"skill":"<技能目录>","subject":"agile:mindmap:<文档号>"}})
```

Only `subject` (or `src:`). The tool derives `booking`, `build`, `product`/`version`, `inventory`/`contract`/`profile` from the account's booking, the device version, and the binding. `model` defaults to the Circle session. `needs_decision` only when bookings or products cannot be told apart. `booking_acquired:true` only if this compile booked it. Kept through rework; released after a complete delivery. Nothing delivered: a booking this start made is released, and the reply says so. The member's own booking is not released. A later start with another booking handles both, each by who booked it; an already released one is not released again. A delivered 上机验证 is not repeated; the reply names which delivery was kept. Optional: `autoid`/`scope`/`exclude`, `spec`, `keep_booking:true`, `release_booking:true`, `model`, and `needs_decision` fields. Release at another time only if the member asked: `{"pack":"test-bed","inputs":{"inventory":{"external":"doc:doc:bed-topology"}},"predecessor":"<预订号>","parameters":{"action":"release","booking":"<同一预订号>"}}`. It runs in the background. Do not poll. `Result` is one of the three below.

Started again, it asks whether the mind map, specification, manual and command tree, product pack, and workflow pack changed. Changed: files go to `previous-compile-<n>` (delivery stays) and this compile starts over. Unchanged: it continues. A different mind map or build at start also puts the old compile away. The member asking to compile again does not move files. No `build`: the tool reads the devices now. A later different device build recompiles for that build.

A requirement id: `source-read` `manual:spec-list:configured`, pick by file name, read `manual:file:<路径>`, use it only if the header id matches the mind map. `spec.json`: `[{"file":"manual:file:<路径>","requirement":"<需求号>","spec_quote":"<规格书里含这个需求号的一行原文>","subject_quote":"<脑图里含这个需求号的一段原文>"}]` (≤3), `spec: "spec.json"`. Both spans are checked verbatim, then bound for 用例重组. None found: omit `spec`.

Usually omit `contract`, `inventory`, `profile`. If given, the tool checks each declared name and this revision. Rework, restart, and delivery 上机验证 keep the frozen name and digest. A republished same name stays on the original revision. A mismatch or incomplete registration: tell the member the answer's document or administrator action. Do not retry with other parameters.

Judge defaults to Plumb. `"judge":"jev"` or `"judge":"model"` only if the member says so. Jev receives steps, written commands, and manual fragments. Its answer is unconfirmed and only a reference: command checks are marked for a person, a command the tree rejects still blocks, and fidelity is an independent blind review. `model` checks only the tree; fidelity is still the blind review. The client expands the three key lines. The lead does not touch them. If Plumb is not ready, do not switch. The member decides.

## 3. What it returns

- `needs_decision`: not started. Ask `question` and each `label` as they stand. Do not choose. Put `answer` in `args` and start again. It continues from files (`pass_back` fills `booking`/`product`).
- `stopped`: tell `reason` as it stands. Do not analyze, ask, or change parameters. After the member acts, or when it says to start again, start with its parameters. If the booking was released, book again, then set `booking`.
- `done`: the reply is `reply` (case count, generated, failed, Excel path, one line per failure, report path, booking result). No extra table. Detail is in the report. If the judge is not Plumb, copy `reviewed`. Empty `delivery`: nothing was ready for a device; `reply` says why each stopped.

Except that one `needs_decision`, nobody asks the member and nobody calls `question`. What can be found is found. What cannot be decided is recorded.

## 4. Rules

- The command tree decides. A rejected command must change. Plumb's refusal of a command the tree accepts is a review mark, not a block. `case-fidelity` judges in a blind review. 保真核对 exempts a sourced precondition and a paired `cleanup:true` via `mechanical.exemptions`.
- If the manual excludes a required value and the expectation is success, make the smallest change and keep the object, action, and boundary. Illegal-input cases are written as they are. Order: same-build manual and tree, author's step and boundary, what the executor can decide, smallest change. `preconditions.summary` starts with `模型决定：`. Follow a decision already in `scope.md`.
- No literal expectation: the model writes a checkpoint, unconfirmed and not reviewed. 上机验证 decides it, and says only that the executor rules were checked. It does not prove a real device.
- Rounds are capped in code. The stop reason and untried hypotheses go to the report. Unclear cause: say it is not clear. A step that still cannot be carried out after the manual rewrite is `author_conflict` as `tools/delivery.md`, with the quotation. Missing executor type, purpose, effect, or range: the maintainer of what the Hub named, and tell the member who supplies what. No named Hub record: do not call a note "named by the Hub". Received is not the same as correct.
- One sentence per case: id, title, conclusion. Conclusions are only 通过, 未通过, 无结论. A model's own judgment says so and is unconfirmed. 无结论 is not 通过 or 未通过. Cause and next step only for 未通过 or 无结论. The cause is only `labelOf` on the `attribution` axis in `functions/generated/vocabulary.ts`. Do not invent a label. Evidence last. Internal references stay in the machine-read part.
