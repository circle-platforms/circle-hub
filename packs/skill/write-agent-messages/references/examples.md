# Writing and Verification Examples

The synthetic examples below show how to trace and verify a single sentence against code. Field names and layouts belong to these examples only; live changes follow the owning interface's contract.

## Export accepted, file not generated yet

Suppose a service only registers an export job and returns a request ID. Users can inspect progress on the “导出记录” page, and a model can poll the same job using the original receipt ID under the same authorized account. Here `accepted` means the request was registered.

```json
{"request_id":"example-17","accepted":true}
```

| Surface | Recommended wording or handling |
|---|---|
| English tool description | `Request an export. Keep the returned request_id to check its progress using the same authorized account. A download becomes available when the file is ready.` |
| Programmatic return | Return the registered job state and original `request_id`. Include a download URL only after the file exists and the current account is authorized to download it. |
| User clicked export | `已收到导出申请。可在“导出记录”查看进度。` |
| Downloadable file actually read back | `导出文件已生成，可以下载。` |

Point the download control to the file actually read back. Verify four cases: (1) registering a job never claims the file is ready; (2) when the file is generated but notification delivery failed, the UI still reports file availability accurately; (3) after a lost write response, query the original request per contract before deciding whether to resend; (4) another account querying this ID obeys its own read permissions on both status and attachment. Observe job records, readable files, and delivery logs separately.

When a receipt gives only an aggregate summary (`2 项已保存、1 项因单项上限被拒`), show the user `已保存 2 项。另有 1 项超过单项上限，没有保存。` Counts alone cannot identify which item was rejected; swapping input order must yield the same conclusion. Name a specific item and decide whether to resubmit under original authorization only after obtaining a per-item receipt.

## An empty page vs. an empty query

The example function below receives only a **successfully fetched page with zero matching records** under one identity and filter scope. The caller has already validated the cursor per contract: a nonempty string means another page follows, and `null` marks the final page. Each return string is a complete Chinese opening sentence; production code uses the project's existing pagination types and helpers.

```ts
function emptyPageMessage(firstPage: boolean, next: string | null): string {
  if (next !== null) {
    return '这一页没有匹配记录，还有下一页。';
  }
  return firstPage
    ? '在当前筛选范围内没有找到记录。'
    : '这一页没有匹配记录，已到最后一页。';
}
```

The caller paginates strictly from the raw cursor, while the display layer renders the Chinese text. Test three cases: first-and-last page empty, empty page with a valid next cursor, and earlier results followed by an empty final page. Rephrasing `还有下一页` into `可以继续查看` must leave the program's next request identical. Read failures stay on the error branch and never pass a synthetic empty array into this function.

## Who can fix a refused read

When a user is confirmed authorized to use a shared external system, and that external system rejects the service account's read, tell the user: `外部系统拒绝了这次读取，目前取不到资料。请联系该系统的权限维护者检查读取许可。` Diagnostics for the actual maintainer state the disclosable system, operation, and refused scope; the maintainer inspects current permissions, adjusts them within approved scope, and re-reads the same object with the original account. Report the issue resolved only after the re-read succeeds.

Test the same read under three conditions: (1) the user has not been assigned the system in Hub; (2) the external system rejects the assigned service account; (3) the target is another user's private content. Cases (1) and (2) have different refusing parties and owners. In case (3), return the same neutral result to both the caller and any model acting for it, checking detail links and error metadata as well. None of the three branches may claim `已通知管理员` from text alone.

## When the reader asks for one count

A tool call, an accepted request, and a persisted artifact are three distinct counting units. To count saved files, verify persistence through a request-linked write success record or durable read-back, then deduplicate by verified content identity. Report coverage whenever only partial records were read; when write outcomes are missing, report a verified lower bound or state that the total is still unknown.

Small results can be inspected directly by a model; multi-page joins belong in authorized code that passes the model computed counts, coverage, gaps, and checkable provenance. If replaying one request returns the same acceptance ID, reading that receipt twice counts as one acceptance. Two independent accepted requests with identical input bytes establish two acceptances and one distinct input—not two saved files. If both writes were later rejected, saved count is zero; if one has an attributable persistence receipt, at least one artifact was saved. Matching filenames alone do not prove identical content.

## Terms a user reads

Do not copy a label list into a new table; the words are already written down:

- Decision 110 and decision 158, with the rows that were not changed, are in `docs/hub-r4-progress.md`. A later decision wins.
- A registered label is `labelOf`. The interface word, when one exists, is `uiLabelOf`. Read an axis with `node tools/show-element.ts --vocab <axis>`. `docs/design/generic-model.md` says which of the two a screen shows and which a model is given.

`labelOf('attribution', 'data_gap')` is 数据缺口, and the axis is named 原因归类. A report line says that a case did not run only when the record says so: a missing record is not a record that the case did not run. 未执行 is the interface word of verdict `none` and is written only when `not_executed` is recorded.

- Passed, `status` accepted: 测试用例 17 下载文件：测试执行通过。
- The expectation and the device output disagree (`device_defect`, one test execution): 测试用例 17 下载文件：测试执行 1 次，测试用例的预期与设备输出不一致（模型的判断，未经确认）。原因：预期“下载完成”，设备实际输出“第 3 步断言没有命中”。下一步：由用户复核测试用例、手册和设备输出后裁定。
- The reception record is missing and `not_executed` was not recorded, so the verdict is 没有得出结论 and the line does not say the case never ran: 测试用例 17 下载文件：没有得出结论。缺少文件服务器的接收记录，无法确认请求是否到达。
- `not_executed` is recorded because an earlier case stopped the workbook: 测试用例 17 下载文件：没有在设备上执行，没有得出结论。原因：同一份自动化用例 Excel 中排在前面的测试用例 16 登录 在第 9 步出现异常，执行器中止了整份自动化用例 Excel，本条没有在设备上执行。下一步：修正前一条后重新做测试执行；本次不算本条的一次测试执行。

## The sentence a model reads

The table above does not choose a branch. The program branches on registered fields and vocabulary values, then shows the words that reader may see.

A tool, parameter or role description names what to do and the object, and says where its input comes from.

| Where | Example |
|---|---|
| Tool | Use cmd-lookup to read the declared parameters and the inverse of one command from the locked command tree when the command words come from the case. |
| Parameter | `--build` is the build the operator already named, and it locks the run. |
| Role | Use this role to judge whether an automated case keeps the original steps and expected results when the brief is the only input. |

`refusalText` always includes `what` and `next`. When `--run` is not a frozen-run object, the sentence is `--run 读到的不是冻结运行；位置：--run；看到：顶层不是 JSON 对象；下一步：--run 指向本次计划运行下载的运行目录（目录里的 run.json 是冻结运行），不是计划、判断或别的 JSON；重新下载，不手写`.

`list_task_packs` refuses `kind` with the schema sentence, and the allowed values are the whole `pack_kind` axis: 参数无效：/kind 收到的是 "plugin"；允许的取值只有 product、workflow、system、skill.

Decision 220 is the limit on adding a warning or a next step: without a record that real use reaches the state, and without an action that cannot be taken back, a lost result, or a reader with no way on, do not add one. A protocol marker and a search hit stay in their own fields.

## A duty the model acts on, and the words a user hears

The English entry states the duty. A sentence the user must be told stays the established Chinese, inside that English entry, and is not translated beside it.

A command that was removed is not a command whose definition changed. The removed one cannot run: rewrite the automated case to a replacement from the new version's command tree, or retire it and tell the user. The changed one remains: rewrite it against the field differences, and do not stop after reading them. Those automated cases of the previous version are changed only after case-compile recompiles them on the new version. The difference list the user hears still says “另有 M 处”.

A jump host with no external network is not a formal device run. Circle may use its own ssh, and scp the program from the user's computer onto the jump host, then install it. A test execution still runs only through the Hub. Do not open a terminal straight to the device under test for that run.

| Before | After |
|---|---|
| A glance is not enough. | Rewrite it against those differences. Do not stop after reading them. |
| A jump host may use its own ssh. With no external network, Circle uses ssh and scp from the user's machine, then checks the installed version. | When that jump host has no external network and the program cannot be installed there, Circle connects with ssh and copies the program from the user's computer onto the jump host with scp, then installs it and checks the version. |
| 正式编译与测试执行仅经 Hub 触发，不要绕过 Hub 用终端直连被测设备 | A formal compile and a test execution run only through the Hub. Do not bypass the Hub by opening a terminal straight to the device under test. |

