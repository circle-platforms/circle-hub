# 上机验证与失败分析

第一次上机验证后按这里完成失败分析、重新编写和交付目录，不在中途让使用者替模型选择常规写法。要交付的自动化用例必须放在同一份自动化用例 Excel 中上机验证，每条都正确；其余原始用例另写 Excel 并逐条说明原因和下一步。

整份编译由 `workflows/compile-flow.js` 跑完：它调用 `tools/download-returns.ts` 分段等回传（`--wait 420`），按第 2–3 节派 `failure-attributor` 写失败分析并用 `pipeline.ts note` 记入说明，再由 `assemble-delivery.ts --state` 组交付。手工运行示例见下（包括 `--wait 3600`）。

## 1. 上机验证

```sh
# 命令行与 <<'EOF' 写在同一行，切勿在 <<'EOF' 前换行
node '<技能目录>/tools/download-returns.ts' --hub %HUB_URL% --run '<脚本合并编号>' --out '<新目录>' --wait 3600 <<'EOF'
%HUB_TOKEN%
EOF
```

手工长等待时**必须用 `background` 启动、不给 `timeout`**（前台限 600 秒，到点未完写 AIP-151 长运行摘要并以 `sysexits` 重试码退出、不落盘，同一命令重试继续等）。结束后按答复推进：全过组交付（第 5 节），未过或报告不完整在分析后跑 `pipeline.ts rework`（第 2、4 节）。

- `outcome=not_dispatched` 不算一轮上机；读 `missing_facts` 与 `next_action`（工作流不自己重交，带着这些事实停下；处理好原因后同样的参数再启动工作流，它先用 `submit-plans.ts` 原样重交 1 次再读回传，不必手工重交，也不重跑合并工具）。
- 某步异常中止整本工作簿时，工具把未开跑的后续条目记为 `verdict: "none"`、`not_executed`（含 `aborted_by` 与步骤号），作业记 `aborted`（`by`、步骤号与 `next_action`）；未声明规则时保留“未知”，不凭字样自判。
- 设备输出命中执行器失败原话而期望未核对到这一行时，交付复核保持“未知”并按摘要合并去重；机器字段不逐字转述给使用者。

## 2. 失败分析

读清回传 `index.json`（含 `execution_refused`、`syntax_rejected`）并与会话和 `log.txt` 互校（客户端命令需挂检查点才进 `log.txt`），依次查构建一致性、配置生效、手册前置（含对端配对）、共因及设备问题：

- 用 `^` 拒命令先修写法与提示符；设备输出包含执行器规则声明的执行失败原话时，不单凭它判定原因属于模型或设备，须对照原始返回和手册对参数说明后再改。
- 命令或设备输出里长名字的长度，读设备输出索引 `index.json` 里 `syntax_rejected`、`execution_refused` 各条的 `names[].chars`（名字达 64 字符才有这个字段）。`chars` 数的是名字本身的字符，不含名字外面的引号、括号和句末标点；名字后面带着点的，这一项另有 `final_dot: true`，那个点没有算进 `chars`（句末的点和绝对域名末尾的点在文字里看不出区别，要不要算进长度，对照命令的写法自己判断）。不凭眼估，也不按计划本意假定。
- 会话中断导致清理未完时，说明设备名字和哪些清理没做，残留没核清之前不上机验证下一份自动化用例 Excel：经 test-bed 运行只读 `tools/device-read.ts` 核清（工作流命中清理规则时自动运行），核不清写进报告。
- 再次错误时，先确认上次修改已进本次自动化用例 Excel；已经改了而同一句设备输出又出现，就换解释（上一轮假设已证伪，必须改换不同机制或命令形式，不重复同一种改法）。只要同构建锁定手册正文或示例支持尚未试过的可行假设且尚有轮次就必须试（即使“剩一次机会”也必须继续修改重测）；轮次已用完时不开第 4 轮，仅当锁定手册、示例、命令树和环境声明全无依据才写“缺资料”。`check-plan.ts` 的 `advice` 助核对同轮差异。

返工先读手册对各参数的说明。参数取值：写进命令的每个值都要在手册对该参数的说明之内（范围/长度/字符/可选值）。只有设备执行时才产生的值，要在同一条自动化用例里先取出再用；不写死设备生成的名字，不从上一次上机验证的设备输出抄值，也不沿用设备上已有的东西。设备上的配置和观察都用执行器规则为该设备声明的方法；要跑很久的设备命令，在那一步给足读取时间，秒数不超过测试环境上限。

重新编写要保住原始用例的范围和每一项期望，不删弱检查换“通过”。`pipeline.ts rework` 用 `open-compile.ts` 新开一次脚本编写运行（沿用预订与重组），并调用 `functions/carry-plans.ts` 原样结转通过的计划与保真判断；禁止往已锁定旧运行或合并运行交改动。合并被拒或排除停下条目时由 `pipeline.ts reopen` 同样新开结转。

每条原始用例最多编写并上机 3 轮（同一份重跑及 `not_executed` 条目不计入轮次）。第 3 轮仍未过即停止该条上机，跑 `pipeline.ts rework` 不放进交付用的自动化用例 Excel（第 4 节），严禁第 4 轮；无归因写还没查清。只有设备与原句冲突证据齐备才可提前下结论；正式上机验证只能经 Hub、`test-bed` 或自动化平台到达，禁止绕过 Hub 用终端直连被测设备跑测试；接入或离线运维跳板机可使用自带 `ssh` 与 `scp` 传包安装并校验版本。

否定要求（不存在/无残留/不再包含）不把这句话当设备输出去找，也不删掉这项检查；检查设备输出里没有对应记录（常量用 `OBSERVE_ASSERT/op=not_found`，动态值先 `CAPTURE` 再 `EXPECT_FROM/op=not_found`。仅作者已声明的否定检查和有配置及逆操作依据的清理检查可免填 `criteria`）。报告存在不意味着未知条目必须提前停止编写；作者冲突或未决定项可用 `parameters.exclude 排除尚未决定的原始用例`，未交付条目均进逐条报告、缺失事实保留未知。缺陷候选或作者冲突仅在原句逐字核对通过后记录。

## 3. 写每条结论

未交付用例写 ID、标题和结论（只用`通过`、`未通过`、`无结论`；模型判断标注未经确认；原因取生成词表或写还没查清，配单行 <=200 字 `cause`、`remedy` 与逐字连续单一文件 `evidence`，不拼文件、不泄内部号）。怀疑设备问题须先排除写法错误、缺失前置与被拒命令；原始用例要的取值被手册排除时，写原始用例的问题，不写设备的问题。`pipeline.ts note` 把 `{cases:{<autoid>:{round,judged,cause,remedy,evidence}},batch}` 写入 `<轮目录>/notes/<序号>.json`，可附 `defect_candidate`（仅无 `syntax_rejected` 时写 `{repro,expected,actual}`）；author_conflict 仅在原始用例与手册不一致时填写：`{"author":"原始用例原句","manual":"手册原话","reference":"<下载文件中的手册引用>"}`（核原句存在不证明模型对两句话的理解正确；不论编写几轮、是否上机，均可等待作者或使用者决定，不再为它上机；不和 defect_candidate 同写；原始用例本来就测非法输入时不用这一项；未上机不写 `round`/`evidence`；人工介入与设备残留未清记入 `batch`）。

## 4. 最后一次上机验证

交付用的自动化用例 Excel 必须是整份一起上机验证、逐条正确且未被后续观察推翻的原工作簿。若最后一轮未全过或报告不完整，由 `pipeline.ts rework` 开交付用的上机验证：它排除没通过的条目、新开一次脚本编写运行（禁止往已锁定的上一轮运行提交变更）、把通过的自动化用例连同已有的保真判断原样结转，随后合并上机（最多 2 次，仍失败即停下）。

## 5. 组交付目录

```sh
# 命令行与 <<'EOF' 写在同一行，切勿在 <<'EOF' 前换行
node '<技能目录>/tools/assemble-delivery.ts' --hub %HUB_URL% --runs '<脚本合并编号>,<脚本合并编号>' --recompose '<用例重组编号>' --state 'pipeline.json' --open 'open-compile.json' --out '<新目录>' <<'EOF'
%HUB_TOKEN%
EOF
```

`--open` 必填，工具从中读取判断方式（缺省为 Plumb）与范围并严格核对各轮一致；工作流传入 `--state` 直接汇总最终说明，自动发现同重组下的全部运行（未派发运行单列、不计轮次）。对应的自动化用例 Excel 存在时才写出 `case.xlsx`、`unsuccessful_cases.xlsx`、`delivery_report.md`、`unsuccessful_cases.md`、`delivery.json`；模型检查点在报告单列“需要复核的检查点”，回复仅报条数；用例重组时登记的改参数（`adapted.action=parameter_change`）在报告单列“需要复核的改写”（原句、改写后的步骤、模型的理由），回复仅报条数，`delivery.json` 记 `model_rewrites`。

退出码 0 且 `hints` 为空时直接采用 `reply`，并按 `open-compile.json` 的 `booking_acquired` 释放本次取得的预订（保留传 `--keep-booking yes`，释放沿用传 `--release-booking yes`；释放结果入 `booking` 与末行，有 hints 不释放）。这次启动给的预订不是 `open-compile.json` 里的那份时，工作流多传 `--booking`（这次自己预订的再传 `--booking-acquired yes`），保留或释放的就是这份，开运行记录里的不碰。交付带的上机验证与同目录里较早一份完整交付的相同时，`reply` 和 `delivery_report.md` 开头有「这次没有再上机验证」一句（沿用哪一份、最近一次上机验证何时开始），`delivery.json` 记 `repeats`。`author_conflict` 会读取 `scope.md` 中具名使用者决定写“等作者裁定原始用例”并留机器 `user_rulings`。
