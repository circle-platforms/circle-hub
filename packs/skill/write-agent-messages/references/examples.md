# 编写和验收示例

以下示例展示如何沿代码验证一句话。场景中的字段名和版式只属于该示例。实际改动沿用所在接口的契约。

## 导出已受理，文件还没生成

假设接收请求的服务只登记导出作业并返回编号。成员能在“导出记录”查进度。模型可以凭原回执编号读取同一项作业。

在这个合成接口中，已获读取权限的原账户可用下面的编号查询进度。该接口约定 `accepted` 表示申请已登记。

```json
{"request_id":"example-17","accepted":true}
```

| 写在哪里 | 可以直接采用的表达或处理 |
|---|---|
| 工具的英文用途说明 | Request an export. Keep the returned request_id to check its progress using the same authorized account. A download becomes available when the file is ready. |
| 调用后的程序返回 | 传回实际登记的状态和原回执编号。下载地址只在文件可用且当前账户有权下载时给出。 |
| 成员点了导出 | 已收到导出申请。可在“导出记录”查看进度。 |
| 后来确实读到可下载的文件 | 导出文件已生成，可以下载。 |

下载入口应指向实际读回的文件。检查以下四种变化。只登记作业，界面就不应称文件已生成。文件已生成但通知未送达，仍能报告文件可用。写入答复丢失，按契约查原请求后再决定是否重发。另一个账户访问这个编号时，状态和附件都须遵守其读权。测试这些结果时分别观察作业记录、可读文件和送达记录。

若回执只有汇总“2 项已保存、1 项因单项上限被拒”，成员可以看到“已保存 2 项。另有 1 项超过单项上限，没有保存。”仅凭这些计数无法认出被拒的是第几项。对换输入顺序，结论应相同。取得能对应到具体条目的回执后，再点名该条，并按原授权决定是否重交。

## 一页没有结果，整个查询有没有结果

这一例的函数只接收**成功读到、匹配数确为零的页面**。查询按同一身份和筛选范围分页。调用方已经按契约核对游标。有下一页时它是非空字符串，末页是 `null`。首句各自是一条完整的中文消息。这里的函数是写法示例，项目代码沿用已有的分页类型和本地化设施。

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

调用方按照原始返回的游标翻页，显示层负责这几句中文。分别检查首末页恰为同一页、空页带有效游标，以及先前有结果而最后一页为空。把“还有下一页”润色为“可以继续查看”，程序发起的下一次请求应当相同。读取失败走原有错误分支，不能把失败产生的空数组传进这个函数。

## 谁能处理一次被拒的读取

已确认成员有权使用某个共享系统，且该系统拒绝了所用服务账户的读取时，可以向成员写“外部系统拒绝了这次读取，目前取不到资料。请联系该系统的权限维护者核对读取许可。”给实际维护者的诊断应指明获准透露的系统、操作和被拒的授权范围，先核对当前许可，按批准范围调整后再用原账户重读同一对象。重新读取有了结果，才能报告这次问题是否解决。

将同一读取请求分别置于三种条件下核对。第一种是成员未获分配该系统，第二种是外部系统拒绝了已分配的服务账户，第三种涉及他人的私人资料。前两者的拒绝方和处理人不同。私人对象是否存在受保护时，给当前账户和代表它工作的模型同样的中性结果，连详情链接和错误元数据也要核对。任何一种拒绝都不能单凭提示文字宣告“已通知管理员”。

## 读者只问一个数

一次调用、一笔被受理的请求、一份已经保存的内容，是三种计数单位。要数已保存的文件，先用能对应这笔请求的写入成功记录或持久化读回来确认保存，再按已核实的内容身份去重。只读到部分记录时说明覆盖。缺写入结果时，给已确认的下限或说明尚无法确定。

小结果可以直接交给模型。多页关联适合让程序计算，把计数单位、覆盖、缺口和可复查的出处交给下一步。若此接口约定同一请求重放时返回同一受理身份，读到同一回执两遍，只能算一笔受理。两笔独立请求都已受理、输入字节相同，只能确认两笔受理、一种输入。若两笔写入后来均被拒，此次成功保存为零。若其中一笔有可归属的保存回执，则至少有一份内容已保存。相同文件名不构成内容相同的证据。

## Terms a member reads

Do not copy the label list into a new table. The words are already written down:

- The screen wording is the 文字 section of `docs/design/circle-design-system/README.md`.
- Decision 110 and decision 158, including which rows were not changed, are in `docs/hub-r4-progress.md`. The thirty-nine-row comparison is the historical record of decision 158. A later decision wins.
- A registered label is `labelOf`. The interface word, when one exists, is `uiLabelOf`. Read the axis with `node tools/show-element.ts --vocab <axis>`. `docs/design/generic-model.md` says which of the two a screen shows and which a model is given.

`labelOf('attribution','data_gap')` is 数据缺口. The axis name is 原因归类. Do not write the interface word in place of that label.

`terminalLabel` names one verdict: 通过, 未通过, 无结论, 未运行, 检查出错. `caseParts` writes a different sentence for each recorded branch. A missing record is not a record that the case did not run. 未运行 is only `terminalLabel('none')`.

- Passed, `status` accepted: 原始用例 17 下载文件：上机验证通过。
- The expectation and the device output disagree (`device_defect`, one run on the device): 原始用例 17 下载文件：上机 1 次，原始用例的期望与设备输出不一致（模型的判断，未经确认）。原因：期望“下载完成”，设备实际输出“第 3 步断言没有命中”。下一步：由使用者核对原始用例、手册和设备输出后裁定。
- The reception record is missing, and `not_executed` was not recorded. The verdict is 无结论. That gap does not say the case never ran: 原始用例 17 下载文件：无结论。缺少文件服务器的接收记录，无法确认请求是否到达。
- `not_executed` is recorded because an earlier case stopped the workbook: 原始用例 17 下载文件：没有在设备上执行，无结论。原因：同一份自动化用例 Excel 中排在前面的原始用例 16 登录 在第 9 步出现异常，运行器中止了整本，本条没有在设备上执行。下一步：修正前一条后重新上机；本次不算本条的一次上机。

## The sentence a model reads

The table above does not choose a branch. The program branches on registered fields and vocabulary values, then shows the words that reader may see.

A skill description is one clear English sentence that names the task and the object. A usable shape is "Use this skill to [action] [object] when [trigger]." Prefer that to a long compound clause.

| Where | Example |
|---|---|
| Skill | Use this skill to verify that an automated test preserves the original steps and expected results. |
| Tool | Use cmd-lookup to read the declared parameters and the inverse of one command from the locked command tree when the command words come from the case. |
| Parameter | `--build` is the build the operator already named, and it locks the run. |
| Role | Use this role to judge whether an automated case keeps the original steps and expected results when the brief is the only input. |

`refusalText` always includes `what` and `next`. When `--run` is not a frozen-run object, the sentence is `--run 读到的不是冻结运行；位置：--run；看到：顶层不是 JSON 对象；下一步：--run 指向本次计划运行下载的运行目录（目录里的 run.json 是冻结运行），不是计划、判断或别的 JSON；重新下载，不手写`.

`list_task_packs` refuses `kind` with the schema sentence, and the allowed values are the whole `pack_kind` axis: 参数无效：/kind 收到的是 "plugin"；允许的取值只有 product、workflow、system、skill.

Decision 220 is the limit on adding a warning or a next step: without a record that real use reaches the state, and without an action that cannot be taken back, a lost result, or a reader with no way on, do not add one. A protocol marker and a search hit stay in their own fields.

## A duty the model acts on, and the words a member hears

The English entry states the duty. A sentence the member must be told stays the established Chinese, inside that English entry, and is not translated beside it.

A command that was removed is not a command whose definition changed. The removed one cannot run: rewrite the automated case to a replacement from the new version's command tree, or retire it and tell the member. The changed one remains: rewrite it against the field differences, and do not stop after reading them. Those automated cases of the previous version are changed only after case-compile recompiles them on the new version. The difference list the member hears still says 「另有 M 处」.

A jump host with no external network is not a formal device run. Circle may use its own ssh, and scp the program from the member's computer onto the jump host, then install it. 上机验证 still runs only through the Hub. Do not open a terminal straight to the device under test for that run.

| Before | After |
|---|---|
| A glance is not enough. | Rewrite it against those differences. Do not stop after reading them. |
| A jump host may use its own ssh. With no external network, Circle uses ssh and scp from the member's machine, then checks the installed version. | When that jump host has no external network and the program cannot be installed there, Circle connects with ssh and copies the program from the member's computer onto the jump host with scp, then installs it and checks the version. |
| 正式编译与上机验证仅经 Hub 触发，禁止绕过 Hub 用终端直连被测设备 | A formal compile and 上机验证 run only through the Hub. Do not bypass the Hub by opening a terminal straight to the device under test. |
