# case-compile：用例编译

工作流包 `case-compile` 把测试脑图里的测试用例编译成自动化用例 Excel 工作簿，在测试环境测试执行，失败的返工，最后交付通过的工作簿与逐条报告。模型编写，客户端工具生成文件，Hub 只检查并重算，不生成内容、不调用模型；检查通过不证明在真实设备上跑得通。产品命令、手册和设备输出来自运行绑定的产品包、命令树和测试环境，包里不写。

3.35.1 按 KityMinder 节点的原文检查规格书绑定。普通和双重编码的 JSON 均先解码，再分别检查节点文本和备注中的完整需求号。节点之间不拼接，不用编号、时间等元数据替代作者原话。上传原件与摘要不变。

## 流程与判断方式

核对当前构建时，编译工具先核实预订记录、清单版本、原租约和当前持有的设备。能按预订时冻结的清单确认设备角色时，只核对该环境中登记为 `load-balancer` 的被测设备。辅助主机的回执可以没有产品构建号。每台被测设备都必须有且只有一条当前读数，并与指定的目标构建相符。未指定目标时，各台读数须一致。旧预订没有可用的角色声明时，沿用原有检查。

整份编译由工作流 `workflows/compile-flow.js` 跑完；主代理取得预订、启动工作流、回答 `needs_decision` 的问题、读取已记录的结果并决定后续是否继续工作（`SKILL.md`）。每条用例的编写关口由 `tools/pipeline.ts` 推进，子代理由工作流编写循环派发（并发数取 Circle 的 `CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS`，没设置时 6 个）：

1. 创建运行：`tools/open-compile.ts` 从当前账户有效预订、设备版本观察与工作流绑定自动推导参数（支持显式覆盖、`--autoid` 单条、`--scope` 范围与 `--booking-acquired yes`，多有效预订/多产品返回 `open-compile-decision@1`），检查 skill 分配/版本、Plumb/Jev 配置与脑图后创建用例重组与脚本编写运行写入 `open-compile.json`。执行器规则、运行环境配置和设备清单由预订决定：工具检查本次预订所覆盖执行器登记的规则和运行环境配置，以及预订绑定的清单；省略 `--contract`、`--inventory`、`--profile` 即自动选择，显式给出的名字或修订必须与本次选择一致，选定的三份文档以 `doc:doc:名字@摘要` 写入 `open-compile.json`。返工、重新开启和交付用的测试执行沿用首次开编译记录里的规则、配置和清单修订，缺少完整修订时返工会报出对应槽位；脚本合并同样沿用编写运行冻结的修订；同名文档后来发布的新修订由新编译使用。Hub 还没读过这个构建的手册和命令树时（第一次在这个构建上开编译），`start_run` 答复还在读取（`SOURCE_RETRYABLE`，位置 `/build`、`/version` 或 `/product`），读取在 Hub 上继续进行：创建运行工具对用例重组运行和脚本编写运行每 30 秒用同样的参数再问一次，合计最多等 420 秒，每问一次往标准错误写一行 `等待：…`。等不到就什么都不开、不写 `--out`：标准输出第一行是 `暂时不可用：…`，末行是 `open-compile-wait@1`（`waited_seconds`、`said`），退出码 75。工作流见到这个答复就把同一条命令再跑一遍，最多 `OPEN_WAITS`（8）次，期间不释放这次启动自己预订的测试环境；都等不到才照创建运行被拒的老办法停下并释放。工作流读创建运行工具的输出时不看以 `等待：` 开头的行（Circle 把标准错误和标准输出放进同一份输出）。
2. 重组与编写：`compile-recomposer` 提交重组后，`compile-writer` 优先输出 `plan-ir@1` 由 `check-plan.ts`/`pipeline.ts` 自动下沉；`pipeline.ts` 在包内调用自检、`functions/cmd-verify-plumb.ts` 和场景保真（`functions/fidelity-brief.ts`/`fidelity-plumb.ts`/`fidelity-apply.ts`，判不了交独立 skill `case-fidelity:fidelity-auditor` 盲审）并入 `ready`。Python 脚本和较长的主机文件由编写子代理写成计划旁边的文件，不写成 JSON 里的字符串；自检和流水线收下计划时，`functions/plan-files.ts` 把它们并入计划，交回编写时再分开，其余各步和各处留存读到的都是一份完整的计划。
3. 合并与测试执行：`pipeline.ts collect` 收拢就绪计划；`tools/open-merge.ts` 分段执行（每步经 `<out>/merge-state.json` 断点续跑并返 AIP-151 长运行信封）；`tools/download-returns.ts` 分段等回传（仅 `index.json` 有作业到过设备才算数）。
4. 失败分析与返工：`failure-attribution:failure-attributor` 经 JSON Schema 交回结构化结论，各自交回时就由 `pipeline.ts note` 检查写入 `<轮目录>/notes/<序号>.json`，分析代理没有交回可用结论时保留缺少分析的事实，流程继续处理其它用例（决定 388）（另有 `tools/judge-stats.ts` 汇总判断校准与设备结果对比）；`pipeline.ts rework` 新建运行，只放进这一轮要执行的用例：没有通过的重新编写，没有得出结论的由 `functions/carry-plans.ts` 原样结转；已经通过、计划没有变的记下是在哪份回传里通过的（`pipeline.json` 的 `passed_in`），这一轮不再执行。没有要返工的以后，还没有整份通过过的那几份自动化用例 Excel 各整份执行一次；整份通过的不再执行（`whole`），交付的就是那一份原件。此前通过过的计划在整份执行里第一次没有通过时留下，连同它那一份再执行一次；第二次还没有通过时，前 4 次交付执行里还有轮次的重新编写一次（`VOLUMES_WRITTEN_AGAIN`），再随它那一份执行；新计划又没有通过、轮次用完、要等裁定或没有得出结论的，后面的整份执行不再放它。它在返工轮里随一份整份通过的 Excel 通过过、之后没有相反结论时，仍用那一份交付，最后回复的 `excluded` 和各编译范围的汇总都不列它。从第 7 次交付执行起（`VOLUMES_CLOSING`），第一次没有通过就不放进，好让同一份的其余用例整份通过。每条最多 3 轮没有通过的（通过的一轮不计；被独立审核退回两次，或者没有写出通过检查的新计划，因此没有测试执行的一轮也算；交付关闭另按不同计划内容计最多 3 份，同一份计划重跑不增加不同内容份数，没有测试执行就结束的每一轮按一份计；`MAX_ROUNDS`/`MAX_VOLUMES` 由 `functions/delivery.ts` 统一导出，其中 `MAX_ROUNDS` 来自 `failure-attribution` 模块）。`rework-<n>/prior-plans/` 把展开的长名字写回定长占位。
5. 交付：`tools/assemble-delivery.ts --state` 汇总当前编译范围，生成交付目录（工作簿、`delivery_report.md`、`delivery.json` 等）与回复。没有交付的用例，原因是程序记下或查出的写“程序检查”，失败分析给出的写“模型的分析”；`delivery.json` 里两种都在 `model_claims`，其中由程序写的几项列在 `claims_by_program`。只有一个编译范围时继续使用这一交付。多个编译范围时，各范围交付保留预订并登记摘要，全部结束后由 `tools/assemble-scopes.ts` 汇总。工作目录里的编译是在较早一次启动给的预订下开的、这次启动给的是另一个预订时，工作流给 `assemble-delivery.ts` 和 `pipeline.ts stop` 多传 `--booking`（这次自己预订的再传 `--booking-acquired yes`），两份都处理：编译实际测试执行用的那份（创建运行记录里的，由记录说它是不是这次编译自己预订的）在前，这次给的那份（释放用默认的设备清单）在后，各自只在编译或这次启动自己预订时释放，`--keep-booking` / `--release-booking` 对两份都算；给的是记录里的那个预订或没给预订时，仍由创建运行记录说了算。已经释放的预订记在 `compile-checkpoint.json` 的 `released_bookings` 里（交付、停下和结束时的工具写；流程用 `pipeline.ts checkpoint` 整份重写检查点时，文件里已有的照旧保留）：同一份状态再出交付时不再向 Hub 要求释放（Hub 会拒绝“没有持有这个预订”，调用日志里留一条错误），最后回复写“在此前已释放，这次没有再释放”。什么都没交付就结束（所有用例都停下或排除）时，工作流用 `pipeline.ts stop --end nothing_delivered`（不写 `--end` 的 `stop` 是用户要求停下）按同样的规则处理，回复写明结果；创建运行就被拒或失败（没有开出运行）时用 `--end not_opened` 释放这次启动自己预订的那一份，用户自己的预订不释放，停下的下一步写明要先重新预订、再写新的 `booking`。开出运行以后因故障停下不释放：运行挂在预订的血缘下，释放以后接着做，测试执行会被 Hub 拒绝派发，已经做了的编译只能重来；`--end nothing_delivered` 在设备上还有没结束的验证作业或查不清时也不释放。交付带的测试执行（运行和作业都一样）与同目录里较早一份完整交付相同时，最后回复和 `delivery_report.md` 开头写明这次没有再测试执行、沿用的是哪一份、最近一次测试执行何时开始，`delivery.json` 记 `repeats`；较早那份还有 hints、读不出来、或这次多了新的测试执行时不写。test-bed 答复“没有持有这个预订”不当成已经释放（`pipeline.ts stop` 同）：它既可能是预订已经没有持有记录，也可能是别人仍持有（管理员或别的用户拿他的预订去释放），所以由 Hub 的租约视图判断，已无持有记录才写已释放，仍被持有写没有释放，视图读不到写是否已释放未知。

### 编译范围与最终交付（决定 376、383、388、390）

当原始 Plan IR 把整数运行器选项写成纯十进制字符串时，只有在冻结合约和当前配置都已登记同一个运行器选项、参数可绑定且值满足整数类型与范围时，编译工具才按原数值传入。保留有前导零的文本及非整数参数原样，沿用工作簿的精确往返检查。

编写子代理通过 Circle 的 `structured_output` 交回 `written`（计划写好了）或 `blocked`（没有写成，写明障碍）。流水线看它留下的文件：有新的计划就照常检查和审核。文件没有改动时才看它交回什么：`blocked` 和没有交回一样，算没有写；`written` 是把上一轮的计划原样交回，只有失败分析把原因归到设备或临时故障，或者那次的检查读到的是别的命令的输出时才收，再测试执行一次（决定 218），编写任务里写明可以这样交。没有写出新计划时，同一轮再派一个编写子代理，告诉它前一个怎么结束、没有留下新的计划，前一个收到的说明也一起给它。它写的障碍不进命令，也不进日志，在 Circle 里这个子代理的结果中看。

原文没有声明执行身份、重组依据原文路径明确全局执行并将执行者留给计划时，旧执行器可按登记的全局方法确定执行路径。必须由原动作关联的实际调用选中设备，配置、查询和清理均在同一设备核对。受管会话、认证、具名身份及分区仍按各自要求核对。执行路径不提供设备登录身份或上机成功的证明。

在已经选定全局执行设备的计划中，额外的工程级读取须关联原文动作，并在同一设备上执行。对这条命令逐项核对当前构建的唯一签名、权限等级、产品只读声明、执行器合约、允许的方法和效果。清理动作、切换会话或写配置的命令不能充当这种读取。工作簿独立核验时从已锁定资料重算。

新编译把全部选中的用例放进同一个队列。默认选整份脑图，也可用 `args.scope`、`args.autoid` 或 `args.exclude` 选择用例。工作流只用 Circle 客户端的 `CIRCLE_WORKFLOW_MAX_CONCURRENT_AGENTS` 控制并发。有空位时继续取下一条可做的任务，无需等前面的用例上机。执行器按工作簿容量和执行身份划分测试执行作业，保持各自的记录与证据。

编译包把同一条原句的多项前置条件按原顺序保存在 `preconditions[].parts`，总状态取仍有冲突、尚未确定、缺少前置条件、已确认中的最优先一项。各项的状态、来源与说明分别交给写手。相容的多条改写保存在 `adaptation.parts`，命令按原顺序连接，保留重复项及每段依据。重组校验逐项核对汇总状态、命令和依据。单项沿用原格式。

以下多范围步骤仅用于恢复已经有编译范围索引的旧工作目录。

多个范围共用已有预订、构建、产品及首次锁定的脑图原件。首个范围仍在工作目录根，其后依次为 `compile-scopes/2/`、`compile-scopes/3/`。每个范围有各自的运行记录、流水线状态、检查点、测试执行轮次和返工。后续范围从首个创建记录取得输入和知识根依据，用例序号保留在整个选定用例列表中的位置。`compile-scopes/index.json`（`compile-scopes@1`）记录范围顺序、每个范围交付的路径与摘要，以及全体范围的结束状态。

各范围先完成自己的测试执行和交付，`assemble-delivery.ts --keep-input yes --keep-booking yes` 保留报告输入与预订。随后 `pipeline.ts finish-scope` 检查并登记交付摘要。如果全部用例均被排除且没有交付，登记各条用例的原因。工作流在同一次编译中前进到下一个未登记的范围。中断后从 `pipeline.ts position` 给出的当前范围继续，并保留此前的各份交付。如果没有一个范围形成交付，返回逐条结论及预订状态。

全部范围结束后，`assemble-scopes.ts` 从各范围的 `delivery.json`、`delivery-input.json` 与 Hub 保存的测试执行记录核对各份工作簿及其中用例。只有一份已通过测试执行的工作簿时，`case.xlsx` 是那份实际执行的文件。多份时，从 Hub 保存的相应编写运行重新生成各份原件并校验摘要，再生成一份合并的 `case.xlsx`。报告列出来源范围、工作簿和执行情况，机读记录 `pass_volume.executed_as_whole: false` 与 `composed_of` 明确表示合并的文件没有整份测试执行。原件留在各范围目录，`delivery-final/` 只存最终成功与未成功 Excel（有可生成内容时）以及报告文件。未成功 Excel 没有再次测试执行。未完成的用例或缺少执行依据的用例保留相应的未执行或未知状态。

最终组装写入临时目录，完整写成后再生成 `delivery-final`。`booking_acquired` 的预订在最后交付后按原策略处理（`--keep-booking yes` / `--release-booking yes`）。组装中断恢复时按摘要核对已生成的文件，无需重复派发已通过的工作簿。全过程的工具入口和登记字段见 [编译范围工具说明](tools/scopes.md)。

**测试执行前清理由测试环境的运行环境配置声明**（`runtime-profile@1` 的可选字段 `preparation`，`functions/profile.ts`）：一组发给座位对象的设备调用（`object`、`method`、`args`，可选 `keywords`），必须是这份配置允许的带设备命令参数的组合。未认证独立初始化的环境沿用旧格式，生成工具把这些调用写在第一条用例的开头（`functions/generate.ts` 的 `preparationRows`），步骤号从 `tables/workbook-format.json` 的 `preparation_statement` 起，说明写 `preparation_description`，这条用例自己的步骤号和说明不变。执行器只在用例内执行行，初始化行在每条用例之前都重放，所以不写成初始化行；整份工作簿里这些调用只执行一次。`workbook_verified` 照同一份配置逐行回读（`functions/workbook.ts`），配置也在工作簿的配方摘要里。这些调用不是计划里的步骤，不经计划的命令检查，写什么由管理这份配置的人负责；编写简报里历次测试执行发过的命令不含这个号段的行（`functions/device-history.ts`）。不声明就没有这些行。

**取得预订时先用用户自己已有的**（`SKILL.md` 第 1 节；`tools/open-compile.ts` 的 `preflightAutomationEnvironment`）：自动化环境管理组件把用户自己预订着的环境标出来（`bed/match` 的 `own_bookings`，每套环境的 `occupancy.held_by_caller`）。符合这次要求的恰好一套，就沿用这一份：`preflightAutomationEnvironment` 选它（`selection_mode: 'own_booking'`，带它的 `booking_id`），不再订别的，不问用户；启动时 `booking` 写它，不传 `booking_acquired`（它不是这次编译订的，流程不释放它）。有几套符合，答 `several_own_bookings`，由用户选。一套也不符合时才照空闲的匹配环境往下走，匹配的环境都被别人占着才提强制释放：他自己有符合要求的预订时不提。创建运行工具在用户有几份预订、又没写 `booking` 时问的是全部预订，不分符合不符合，所以符合的那一份要写出来。

### 判断方式（可选：`plumb` / `jev` / `model`）

默认用 Plumb。选 `--judge jev` 或 `--judge model` 时由 `open-compile.ts` 冻结到 `open-compile.json` 和 `pipeline.json`，整批后续运行沿用。需要密钥的工具（`open-compile.ts`、`pipeline.ts` 的 `resume`/`next`/`rework`/`reopen`）从标准输入按声明读取三行（`%HUB_TOKEN%`、`%PLUMB_API_KEY%`、`%JEV_API_KEY%`）。`delivery_report.md` 开头与 `reply` 写明判断方式。

- **Jev**（`--judge jev`）：使用包内嵌 `judge-tools`（配 `run-tools/http-resilience`）直接请求 TypeSafe（`jev-noul@command-v1`、`jev-choice@fidelity-v2`），预算 `32768` 估算 token；所有结论均属未确认且落 `review` 区（场景保真另存 `*.jev-review.json` 交 `case-fidelity:fidelity-auditor` 盲审，答案摘要缓存在 `*.answers.jsonl` 避免重复计费，拒答记 `jev_no_opinion`）。判断服务拒绝调用时保留已有计划与关口状态。实际问题修复后，明确的新启动可以重新核对原有计划。
- **model**（`--judge model`）：命令验证仅做命令树程序检查（`--tree-only`），未覆盖步骤标未知；场景保真直接经 `case-fidelity:fidelity-auditor` 盲审（独立性弱于 Plumb）。

## 编排：compile-flow

`workflows/compile-flow.js` 是确定性可恢复状态机（`runStateGraph` + `<工作目录>/compile-checkpoint.json` 幂等键 `<run_or_round>:<node>:<step>`，通过 `pipeline.ts checkpoint` 持久化），只用 `agent()`、`execute()`、`log()`、`phase()`，不手改文件、不泄漏密钥，工具统一按 `sysexits` 返回与分派。

- **输入与返回**：`args` 传 `skill`、`subject`（`product`、`build`、`booking`、`model` 可选；`model` 默认沿用当前会话模型；另支持 `autoid`、`scope`、`exclude`、`judge`、`booking_acquired`/`keep_booking`/`release_booking` 等；`autoid` 与 `scope`/`exclude` 互斥）。返回 JSON，`status` 为 `done`、`needs_decision`（有效 `booking` 或产品多选）或 `stopped`（`<类别词>：<事实>。<下一步>。`）。
- **幂等与断点恢复**：每步通过 `pipeline.ts position` 读取状态并路由下一节点。编写循环并发依 Circle 设置。子代理调用返回后检查其产物一次，记录拒收或没有交回结果的事实，再处理其它可以继续的用例。最后回复按角色写明这次启动里有几个子代理没有交回结果，一个也没有时不写。
- **代理重试的归属（决定 388）**：用例重组、脚本编写、审计和失败分析的同一任务由工作流派发一次；用例重组、审计和失败分析只有没有得到回答时才再问（见下面“没有得到判断的用例”和“失败分析的并发”）；一位审核没有放行的计划另请一位审核（见下面“独立审核退回的用例”）。代理运行中的通用模型请求、任务状态和结构化结果重试由 Circle 运行时处理。暂停或失败的编译记录留在状态文件中，主代理读取实际结果后决定是否开展后续工作。除此之外，编译包不重新派发同一失败任务，不重置编写预算，不规定代理时长或备用模型，也不通过 hook 强制启动工作流。`args.redispatch`、`args.retry_models` 和 `args.agent_timeout_seconds` 已由本轮候选移除。
- **已就绪与未完成的用例**：重组、脚本编写或审核的任务未交回可用结果时，以 `pipeline.ts stop-case` 记录事实，保留未完成状态，仍可处理并交付独立的就绪用例。失败分析没有结论或结论未被接受时保持缺少分析资料；设备测试执行的观测结论继续保留，不生成替代分析。新设备观察支持的返工与输入变化后的核对沿用现有业务流程。
- **没有得到判断的用例**：只有真正作出的判断才结束一条用例。
  - **Hub 没有得出结论，不是拒收**：要求的状态是未决、声明里有出错或未知而没有不通过，或者整份提交只因 Hub 自己的检查出错、来源读不到而没有受理（`functions/answer-statuses.ts` 的 `failed`、`uncheckedWhole`，按登记的状态和错误码判断，不看文字）。脚本合并时 `open-merge.ts` 记下交过一次，工作流隔 120 秒原样再交一次；还没有结论，就把 Hub 的话存入合并目录的 `unjudged.json`（`merge-unjudged@1`），由 `pipeline.ts apart` 把这一批拆开：Hub 判正确的归一份、其余的归另一份，一条都没有判断时对半拆，直到单独一条。
  - **整批都没有结论，不逐条问到底**：对半拆能找出弄坏检查的那一条，也能找出检查还装得下的大小；检查对每一条都坏时，拆到底只是白等：24 条要交 141 次，放下以后再接着做又是 141 次，光是两次提交之间的等待就有 3 个小时。所以这一批（`of` 相同的各份）还没有一份合并通过时，下一次再拆先拿出单独一条，各轮拿出的不是同一条；第二条单独交也没有结论，这一批剩下的就不再逐条交，全部放下。这样 24 条交 18 次。有一份通过了，就照常对半拆。
  - **拆出的一份就是一批**：批号接在已有的后面，记在这一轮的创建运行记录里（`of` 是 Hub 切出的那一批的批号，`without` 是那一批里不在这一份的用例，`functions/batch-runs.ts` 的 `withParts`）；合并时开自己的脚本编写运行（参数 `batch` 加 `exclude`），目录照批号命名，以后各轮也照这样分，各自是一份自动化用例 Excel。别的批次和它们的回传不动，已经测试执行过的不再执行。3.39 写的创建运行记录没有这两个字段，照原样读。
  - **单独一条也没有结论**：这一条放下（`hub_unjudged`），写好的计划留着，报告里写 Hub 的原话，其余的接着做。重组记录也是再交一次，仍没有结论的以 `record_unjudged` 放下；交出以后没有收到 Hub 的答复（进程中断、Hub 停机）的以 `record_unanswered` 放下，接着做时原样再交。
  - **子代理没有得到回答**：模型服务出错或客户端拒绝调用时，用例留在原来的阶段，等当时在做的其它子代理都结束后再问，一次启动最多 3 次。第一次没有得到回答以后有别的子代理得到了回答，这一条才放下（`recompose_unanswered`、`audit_unanswered`）；一个都没有得到回答时这次启动停下，什么都不放下，下次启动再问（每轮停一次；还有用例没有轮到时每次都停）。审核没有做成，或者两位审核交回的结果都不能用时，写好的计划以 `audit_unfinished` 放下。
  - **放下的接着做**：其余用例都结束以后，以及每次再启动时，`pipeline.ts reopen --waiting yes` 为它们单独开一个运行，从停下的地方接着做：计划或记录再交给 Hub，等审核的重新审核，没有重组的再重组。同一批里别的用例已经随自己的 Excel 通过时，接着做的几条另算一份，两份各交各的。一条都交付不了而有这样的用例时，工作流停下并保留预订，不当成编译结束。
  - 来由：2026-12-23 一次 75 条的编译，第三批 24 条的工作簿在 Hub 上全部检查出错，被当成 24 条都拒收，排除出了编译。
- **已结束的用例重组一起交**：几个用例重组子代理差不多同时结束时，工作流对其中除最后一个以外的每一个运行 `pipeline.ts next --finished '<标签>' --defer yes`（只检查，留下自检时那份记录的字节），对最后一个不带 `--defer`：这时每一批已结束的记录在这一批的用例重组运行里交一次，而不是每条用例交一次、每次再带上这一批已受理的全部记录。还没结束的不交；交出之前进程中断时，再启动的 `resume` 只补交留下的那几份，交的是自检时的字节，记录文件这期间被改写也不影响。
- **执行上下文**：脑图的 `data.execution_context` 同时给出分区和身份，可从祖先节点继承。运行环境的 `execution_contexts` 逐项登记对象、方法、分区和身份的组合。没有匹配项时该要求仍然保留，不能换用全局会话。工作簿中的上下文标识由执行端解析，回执按实际工作簿、用例和行号检查。
- **判断服务配置与恢复（决定 363、373）**：Plumb 的地址和密钥是本地配置。通过 `/variables PLUMB_URL=<地址>` 与 `/secrets PLUMB_API_KEY` 保存管理员提供的地址及已有密钥。私有 CA 按 Circle 的 `trust_cert_files` 配置证书。创建运行仅检查配置是否齐备，实际判断调用时处理密钥、服务与证书的拒绝。判断服务拒绝的已编写用例留在关口，`stop_kind: "judge_refused"`，实际配置修正后明确启动工作流，通过 `pipeline.ts resume-judge` 在原关口复核同一计划，已有编写结果不重新生成。用户的密钥须来自获授权的判断服务提供方。
- **作者与手册或规格书冲突**：失败分析提出测试用例与手册冲突，或与这次编译绑定的规格书冲突时，返工前按同一条用例检查冻结的原句、引用的原文和最近作业的设备输出。规格书按 `src:` 引用从用例重组运行读回，运行绑定了它、摘要也对得上才算。证据齐全的冲突留待作者或用户裁定，不计为通过，也不再改写；无法检查的仍按原返工规则处理。与手册的冲突当场留待裁定。与规格书的冲突要下一轮的失败分析又指出作者的同一句，或者轮次已经用完；只由最后一轮指出的，包升了版本接着做时重新放进来。交付时读不到规格书，引文按没有检查写进报告，交付照常进行。规格书里说“不支持”的一句不算冲突，规格书写明不支持的用例按下面第 8 项处理。依据是 2026-12-24 用真实的失败轮次重做的失败分析：凭一次分析就会停下的 3 条里有 2 条后来通过了，引了“不支持”一句的 3 条后来都通过了。报告写出两段原话，规格书的一段还写文件、行号和所在的标题。
- **设备的问题**：失败分析把原因归为“设备的问题”（`target_side`）时，这条用例照样带着分析返工，直到通过或者轮次用完；轮次用完时，交付报告写出分析的结论。`functions/device-defect.ts` 能检查同一份计划两次执行的回答是否相同、预期有没有出处、这次编译里有没有别的回答含有要找的值，但这条出口现在关着（`pipeline.json` 的 `confirms_defects` 不设）：两次编译的 505 次失败里它只会停下 2 条，而这 2 条都是计划漏了一条命令，同类用例发了这条命令就通过。等程序能和同类通过的用例比较以后再打开。
- **独立审核退回的用例**：一位审核没有放行计划时，另请一位审核看同一份简报，不告诉他前一位的结论；他放行，计划就放行，两位都不放行才退回（Plumb 自己判定改了作者哪一步的，不经审核，直接退回）。下一个编写子代理带着退回原因和原稿重写，每轮一次。第二次仍被退回，或者原稿没有改动，这条用例的这一轮就结束，但它不退出编译：`pipeline.ts reopen` 新建的运行不放它（`pipeline.json` 里 `stage` 是 `excluded`，`next_round` 是 `true`），其余的照常测试执行；下一轮由新的编写子代理带着审核的原话再写。其余的在这一轮全部通过时，`pipeline.ts rework` 也为它再开一轮。这样结束的一轮和没有通过的测试执行合起来算，最多 3 轮（`audit_rounds`，`functions/round-position.ts` 的 `usedRounds`）。一轮里两个编写子代理都没有写出新计划，或者写出的计划没有通过检查时，走同一条路，记在 `unwritten_rounds`，停下的种类是 `plan_missing` 或 `plan_refused`。这一轮没有别的用例可以执行，或者已经在交付用的测试执行里时，不等设备，当场开始它的下一轮：交付用的 Excel 要连同它整份执行。轮数用完才不放进编译，停下的种类是 `audit_refused`，审核的原话在 `delivery.json`。包升了版本接着做时，它和停下的用例一样重新放进来，轮数重新计，旧包审核的话不告诉编写子代理。
- **一轮里有几批已经回来、又要重新开运行时**（合并被拒，或者有用例停下）：已经通过的留到交付时整份再验；没有通过的也不拿同一份计划再执行一次，`failed_in` 记着它失败的那次回传，这一轮结束后和其余没有通过的一起分析、返工。没有别的用例要执行时不开新运行，这一轮就此结束。
- **测试主机上留下的进程**：用例中途断掉时，它在主机上起的后台进程不会停，会混进后面用例的设备输出。每批提交前，`pipeline.ts collect` 在已经执行过的计划用过的主机上只读看一次进程（`ps`，只看命令里有 `/tmp/` 的），命令里带这次编译计划写的文件名的，写进日志、`host-reads/left.json` 和这一轮失败分析的任务书。主机还有别人在用，只报告，不结束进程；读不到主机时照常往下走。
- **脚本合并**：Hub 拒收已提交计划时保留拒收的实际原因和计划依据，不自动重写或重新检查同一失败任务。重新开启用于按已有结果处理仍可继续的用例，测试执行产生了新证据时由 `rework` 建立对应的新运行。已经冻结的计划由其绑定运行核对。 `open-merge.ts` 每段一个步骤落盘 `merge-state.json`，中断恢复使用同一份已保存状态。
- **一批自动化用例能有多大**：Hub 检查自动化用例 Excel 时，为每条用例单独构建一份被检查的对象，一份最多 8 MiB（沙箱的默认上限）；检查它的进程最多运行 10 秒，几份小的对象会进同一个进程。同一批用例共用的内容是 Excel 的解析结果和它所依据的全部计划、命令目录：`functions/project.ts` 把它们一起压缩成一段文字，冻结在运行记录的 `workbook.contents`（`functions/packed.ts`），每份对象带的就是这一段；同一个进程只展开、读取和重新生成一次（`functions/workbook.ts` 的 `sharedWorkbook`）。压缩后超过 `tables/workbook-format.json` 的 `max_contents_bytes`（6 MiB）时，脚本合并运行开不起来，并写明实际大小。2026-12-23 有一批 24 条用例、2.93 MB 计划，每份对象约 9.7 MB，24 条都没有得出结论；现在同一批每份最大 0.74 MB。把这一批的计划加长到 3 倍（8.9 MB，4,797 行）时每份最大 1.9 MB，检查所用的处理器时间与改之前检查 1.4 MB 计划的一批相当。再大先到的是执行器模板的 5,000 行。两种大小的合成样例在 `functions/workbook-size.test.ts`。
- **替换未提交的脚本编写运行（决定 357）**：实际返工已经转入重新开启的小范围后，上一份未提交的运行仍可能占用包发布。重新开启时核对同一用例重组运行与用户持有的预订，把被替换的脚本编写运行作为新运行的前序，由 Hub 的后继关系结束旧运行的占用，并沿用预订。重复请求使用相同的幂等键。没有后继的未提交运行仍按已有的运行处置规则处理。
- **工具回答的长度（决定 246）**：客户端只把一条命令输出的前 80,000 字节交给工作流（Circle 1.22.0）。流水线各子命令和 `assemble-delivery.ts` 的回答由 `functions/answer.ts` 的 `answerLine` 打印：一行不超过 60,000 字节的照原样；更长的切成每段都不超过这个长度的几段，写入工作目录的 `tool-answers/<名字>.<段号>.json`，打印 `answer-parts@1`。工作流的 `whole` 认出它，用 `pipeline.ts answer --file tool-answers/<名字> --part <n>` 逐段读回再拼起来。同名的回答每次重写，不累积。故事的宿主（`tests/story/support/flow.ts`）按同一个 80,000 字节截断输出。
- **整份运行导出分段读（所有者 2026-12-20 的决定）**：`functions/export-bytes.ts` 的 `fetchExportBytes` 读 `GET /run-export/<运行>`（运行记录、最近一次提交和它的已受理结果），每次用 `Range: bytes=<起>-<止>` 取一次普通答复的上限（`MAX_BYTES`，16 MiB），第二段起带第一段答复的 `ETag` 作 `If-Match`。每一段先检查再拷贝（`checkPiece`）：答复是 206，`Content-Range` 正是所问的范围，`ETag` 和 `Repr-Digest` 是整份导出的 SHA-256，`Content-Digest` 是这一段的，各段的 `ETag` 和总长相同，缺哪个头都不收；拼好以后整份的 SHA-256 要等于 `ETag`。读到一半有新结果被受理，Hub 答 412，这一次读停下（“运行导出的分段、长度或摘要不一致”），不拼两份导出的字节；同一命令重新运行就从头读。每个请求保留一次知识读取的时限（`KNOWLEDGE_TIMEOUT_MS`，300 秒）。旧 Hub 不认 `Range`，答 200 和整份导出，在整份导出的上限（`RUN_EXPORT_MAX_BYTES`，256 MiB，决定 247）之内读下来；分段拼起来的总长也受这个数限制。`getRunExport`（`functions/fetch-run.ts`）走它：`fetchRunInputs`、`assemble-delivery.ts` 和最后一步都经过 `getRunExport`。本机文件（`readRunFileBytes`）按原来的上限读，没有记录显示它读失败过，没有改。验收在 `tests/acceptance/62-late-binding.test.ts`（4 MiB 个字符的文本放进结果，导出超过 16 MiB），逐项检查在 `functions/export-bytes.test.ts`。
- **作者写的地址（决定 115、245）**：计划里不在测试环境上的地址，命令树从作者命令里解析成地址参数的，和作者在这条用例的步骤或预期结果里写过的（`functions/command-obligations.ts` 的 `writtenAddresses`，按地址的值比），都照原值保留并披露；别的才以 `address_off_bed` 拒绝。“查询发不到目标”和替换的来源只认前一种。
- **服务限定地址、精确断言与回读一致**：内嵌 `command-tools@1.2.2` 的 `plan-lowering` 支持 `address_bindings.*.service`（`{ proto, port }`）按 `test-bed-manifest@1` 登记服务限定唯一 `backend_server` 地址；`functions/workbook.ts` 的 `readWorkbook` 通过 `planCommands` 与 `prepareRestores` 对 `RESTORE_FROM` 派生锁定输入守卫，与 `generateWorkbook` 保持对称；`functions/block-runtime.ts` 与 `functions/checks.ts` 在执行器规则声明 `output_methods[].command_echo === false` 时跳过“回显命令本身”的误拦（缺省或为 `true` 时仍执行决定 175）；线性 `expects[].op` 与分块 `assertions[].op` 支持 `equals` 并下沉为整段严格相等检查（`matching: "exact_text"`，对应 `case-compile-criterion-review@1.0.5`）。
- **次数断言 `found_times`**：`count` 是从 1 起的整数，这段文字在读到的全部内容里恰好出现这么多次才通过，命令回显里的也算。分块计划的 `assertions[]` 和线性计划的 `expects[]` 都能写，线性计划里只写 `count` 也是次数断言。执行器规则须有算子 `found_times` 以及次数的类型和角色 `checkpoint_count`，测试环境配置须开放这个方法。命令本身已经有 `count` 次时退回（`case-compile.assertion_in_command`），不到时 `check-plan.ts` 在 `advice` 里写明回显占几次。工作簿里 G 是文字的匹配式，H 留空，I 是次数。
- **数的检查 `number_before`、`number_after`**：每次测试执行都会变的数（连接建立了几秒、收到多少字节）写不成固定文字。计划写出一段文字和 `min`、`max` 两个从 0 起的整数，这段文字前面或后面紧挨着的数（中间可以有空格）在两者之间、含两端时通过；文字出现几次时，有一处符合就通过。比较的是数值：60.5 不在 45 到 60 之间，058 就是 58。158、-58、x58、12:58 和地址里的一段都不算 58；数后面可以直接跟单位；逗号隔开的是几个数。分块计划的 `assertions[]` 和线性计划的 `expects[]` 都能写。
  匹配式由程序写（`functions/number-check.ts`），执行器用 Python 查找，自检用 JavaScript 试，两边读法一致。执行器规则里没有这两个算子，它们借用“找到文字”的方法，执行器组件不用为此重新发布；规则须写明算子 `found` 按匹配式查找（`matching` 为 `escaped_literal`），没有写明时退回计划并说明缺哪一项。命令本身就有符合的数时退回（`case-compile.assertion_in_command`）。线性计划的范围不在作者原句里时，须写 `basis: model_judgment` 和 `rationale`。工作簿里 F 是 `found` 所用的方法，G 是匹配式，H、I 留空；交付报告里写的是：“(s)”前面的数在 45 到 60 之间（含 45 和 60）。没有通过时，执行器的日志里只有匹配式，给编写模型和失败分析的任务用文字写明它找的是什么数。
- **自检通过后对照以往的设备输出**：计划要在只读设备命令的输出里找的文字、次数和数，要取的一格，`check-plan.ts` 按执行器的规则在这次编译以往各轮的输出里试一遍（`functions/output-trial.ts`），写在 `past_outputs`，不影响 `ok`。内容只有事实：这段文字在多少份输出里都没有出现，同一个位置实际是什么，实际出现几次，是哪条用例哪一轮的哪一行；要取的那一格会是什么，执行器收不收。比较时，名字、地址和端口换成那次运行自己的，只因名字不同而找不到的不写。计划用以往没有用例执行过的命令设置的值和文字，以往的输出说明不了，也不写。次数和行数只与同一条命令（参数也相同）的输出比较。各条用例都不一样的位置、执行过的用例太少而说明不了什么的命令，以及断言“没有出现”的文字，同样不写。读到的运行留在脚本编写运行目录的 `past-outputs.json`，设备返回有变化时才重新读取。
- **分批之后的返工（决定 243）**：返工时每条未通过的用例，上一轮的计划写入 `rework-<轮>/prior-plans/`，盖上判过这份计划的那个运行：这一轮的合并记录（`open-merge@1`）里这次合并的 `batch_plan_run`，不分批时是编译的脚本编写运行（`functions/round-position.ts` 的 `judgedPlanRun`）。设备回传里的作业记的也是这个运行，任务工具按它把计划和设备回传配成一对，配不上的拒绝。编写任务生成不了时，这一条以“编写任务没有生成：…”停下并带任务工具的原话，流水线照常保存状态、接着做其余的（`tools/pipeline.ts` 的 `fill`）。
- **失败分析的并发（决定 259，3.30.32）**：`workflows/compile-flow.js` 派失败分析时排队，同时在做的不超过流水线的并发数（状态文件的 `width`，由 `pipeline.ts position` 给出），与脚本编写一样；一次全部启动会超过模型服务每分钟的额度，被拒绝的子代理 Circle 直接记为失败（2026-12-16：53 个里 46 个）。排了队仍会有没有得到回答的：一次编译里先后有 34 条和 10 条没有本轮的分析就返工了。所以没有得到回答的，等这一轮其余的分析都结束后再问，最多再问两次（`ANALYSIS_ASKS`）。三次都没有回答的，照旧不带本轮分析返工；整轮没有一条得到回答时，这次启动停一次，下次启动再问。交回来而没有收下的结论不再问，已经记下的也不再问，中途停下再启动时同样如此。
- **不再比较知识根与结转输入摘要（决定 260，3.30.32、3.30.33）**：所有者 2026-12-16 的规矩：没有拦住过真实错误、只会让流程停下的限制删掉。删掉的是：检查点的适用根要等于检查运行的根（`functions/block-expected.ts`），重组运行的根要等于本运行的根（`functions/recomposition.ts`、`functions/project.ts`），结转计划时两个运行的根与输入槽摘要要相同（`functions/carry-plans.ts`；3.30.33 起连同 `contract`/`inventory`/`profile`/`subject` 的摘要相等限制一并删掉，逐条检查交由目标运行在脚本合并时由 Hub 重检），本地引文预检里“引用的根不是本运行锁定的”（`functions/quote-sources.ts`，现在列为没有读到，由 Hub 按内容检查）。`criteria[].scope_root` 仍由下沉程序填写，只作记录。内嵌的 `failure-attribution` 1.0.5 不再要求“一句话原因”不超过 200 字、不换行（说明每一项 4,000 字的上限没有动）。产品包版本相同的比较、引文逐字检查和下载的完整性比较都保留。
- **一次编译只读一棵知识树（决定 258，3.30.32）**：这次编译里后开的每个运行都在 `start_run` 里带 `knowledge_of`，Hub 让它锁定点名的运行锁定的一对根；沿用不了时照常创建运行，依据里写明（决定 260）。脚本编写运行点名用例重组运行（`tools/open-compile.ts`，开编时和返工新开时都带）；各批的用例重组运行和脚本编写运行（`functions/open-batch.ts`）、脚本合并时的检查运行和脚本合并运行（`tools/open-merge.ts`）点名这次编译的脚本编写运行。一批的运行被 Hub 拒绝时，这一批的用例带着 Hub 的原话停下；Hub 答的是稍后再问（`SOURCE_RETRYABLE`）或者连不上时才等待重问（`notOpened`，`tools/pipeline.ts` 的进程内调用原样传出 `NotReady` 的话和退出码；此前这些话被丢掉、一律当成暂时不可用，被拒绝的创建运行会一直重问）。需要 Hub 0.5.33 起：更早的 Hub 把 `knowledge_of` 当未知字段，开编时第一个脚本编写运行就开不出来。同一版本：收起一次编译时 `analysis/` 一并收走（`functions/round-position.ts`）。
- **真实编译暴露的三处（决定 242）**：每个编译范围只开、只用自己的用例重组运行，`compile-flow` 不收 `recompose_run`、`recompose_record`（给了别处的运行，流水线会把每条重新重组并交进那个运行；返工、重开和分批时给下一个脚本编写运行绑定的仍是本次编译自己的用例重组运行：第一批是创建运行时的那一个，第二批起是这一批自己的，见决定 252）。脚本编写写的是 `plan-ir@1`，它的字段一览是 `tools/plan-ir.md`：由 `functions/schema-outline.ts` 的 `planIrOutline` 把 `tables/plan-ir-notes.json` 里的说明套到 `plan-ir.schema.json` 上生成，说明对不上字段或顶层字段没有说明时生成不出来；`pack-files.ts --write` 连同 `tools/plan-fields.md`（下沉后 Hub 收的形状）一起重新生成，`--check` 在过期时报出。任务文件只把要读的文件列为参考文件，工具给命令行；脚本编写的任务由 `functions/writer-task.ts` 生成，不列参考文件：字段用 `contract-lookup.ts --field <字段>` 查，手册的一节用 `cmd-lookup.ts --node <路径或引用>` 查。编写循环记录失败的子代理任务，并保留其它子代理交回的结果。模型服务的临时错误与工作流子代理的无输出状态由 Circle 的通用运行机制处理（决定 388）。
- **用例多于一批（决定 241）**：一批放多少条由 Hub 一侧定（`policies/dispatch.json` 的 `max_items`，24）：一份工作簿要在执行器一个作业的运行窗口里跑完，一批计划的检查结果要读得回。创建运行工具从脚本编写运行的记录里读各批的用例（`start_run` 的答复不带），自己不算。用例都写好以后一批一批地做：`pipeline.ts position` 给出这一轮做到的那一批（设备回传还没到的第一批），`open-merge.ts --batch <批号>` 先为这一批单独开一个脚本编写运行（参数 `batch`；第二批起，第一次用的是这一批开用例重组运行时一起开的那一个，见决定 252），计划在这个运行里检查，工作簿由它的结果生成，脚本合并运行接在它后面；这一批的回传到了再做下一批。开编译时的那个脚本编写运行只用来写计划，不收提交。目录：第 1 批（或只有一批时）是 `merge-<n>`、`returns-<n>`，第 k 批是 `merge-<n>-b<k>`、`returns-<n>-b<k>`，各批各自编号。每一批都回来以后才有这一轮的逐条结果；返工、失败分析和交付读这一轮所有批的回传。返工的一轮只有还没有通过的用例，所以可以只有其中几批，批号不变。交付时一条用例取自最近一次测试执行过它、整份通过、此后没有被推翻的那份工作簿：各批都整份通过时分别保留每份测试执行的原文件；某一批没有整份通过时，这一批的用例都不交付，别的批照常。**限制**：每批的条数是定数，不按计划的大小和设备上的用时算；一批计划的提交要在 `open-merge.ts` 等待的 480 秒里检查完；多于一批的编译用真实模型和真实设备走到交付，写这一条时还没有发生过。
- **用例重组按批创建运行（决定 252）**：只有一批的编译不变。多于一批时，第一批沿用创建运行时的两个运行；从第二批起，流水线在这一批的第一条用例提交之前，用 `functions/open-batch.ts` 开这一批自己的两个运行：一个 `recompose` 运行（`parameters.scope.cases` 是这一批的用例），一个 `case-compile` 运行（前序是编译的脚本编写运行，参数 `batch`，晚绑定到这一批的用例重组运行）。两个运行登记在创建运行记录旁的 `<创建运行记录名>.batches.json`（`functions/batch-runs.ts`，`compile-batch-runs@1`，写明属于哪一次编译，别的编译留下的不读），重复调用或中途中断都不会开第二遍：两次 `start_run` 各带一个由这次编译、批号和参数算出的客户端键，回答丢了的那次调用再发一遍，一天之内得到的是它已经开出的运行。这一批的重组记录只提交到它自己的用例重组运行（目录 `records-submit-b<批号>`，一次提交带上同批已受理的）；脚本编写读的重组记录由 `refresh-late.ts --from <这一批的脚本编写运行>` 并进编译的脚本编写运行目录的 `late.json`（`functions/refresh-late.ts` 的 `mergeLate`）；`open-merge.ts --batch <批号>` 把这一批的自动化用例对着这一批的用例重组运行检查，这一批的脚本编写运行后面还没有后续运行、离提交期限还有一小时以上时，第一次就在它里面检查，之后各轮新开的检查运行绑定同一个用例重组运行；登记里没有这一批时（第一批，或用例都提交在创建运行时那个用例重组运行里的目录）照旧对着创建运行时的用例重组运行检查。批在排除之前切（`functions/project.ts`），重开或返工时一条用例不换批；一次编译是否分批看批的 `total` 和批号（`inBatches`），所以只剩后面某一批的一轮仍带 `--batch`。重开和返工新开的创建运行记录带着这份登记；组交付目录时认同一次编译各批的用例重组运行。**限制**：各批的运行在这一批第一条用例提交时才开，锁定的是当时的包版本（知识根从 3.30.32 起沿用开编时的，决定 258），脑图按名字再读一次；批不随排除重排，排除很多用例之后批数不减少；没有用于脚本合并的各批脚本编写运行，到提交期限时和开编译时的那个脚本编写运行一样，被 Hub 的维护记下处置请求。
- **规格书写明不支持的用例（所有者 2026-12-20，第 8 项）**：这样的用例照常重组、编写，测试执行一次。重组员在 `open_issues` 的一行里写规格书的原话，并带登记字段 `specification_unsupported: true`；程序只认这个字段，不认原话（`functions/unsupported.ts`）。这一轮测试执行之后，下面几条都成立，这条用例就不再返工，事实留在交付里：用例没通过；没有命令被设备用 `^` 拒绝；这一轮的失败分析把原因归为“设备的问题”（`target_side`：设备明确拒绝，并引了设备输出），没有缺陷候选和作者冲突；证据逐字在这条用例的设备输出里。`pipeline.ts rework` 把它排除（原因 `CLOSING.unsupported`），`closeFailed` 在交付时用同一条规则把它记为 `unsupported`；报告写“规格书写明不支持，设备输出与此一致”（模型的判断，未经确认），带设备原话（已逐字检查）和重组员抄下的规格书原话（没有对照规格书检查）。有一条不成立，就照常返工。**限制**：设备有没有“明确拒绝”是失败分析的判断，程序不读设备回答的字眼；还没有真实的失败分析照着 `failure-attribution` 里新加的那一句选过 `target_side`。
- **带口令参数的命令（所有者 2026-12-20，第 8 项）**：不拦截，不改写，重组员和编写模型照作者的用例写参数和口令。产品包 `command_policy.credentials` 不再被读：计划核对（`functions/command-obligations.ts`）、逆操作的提出、取格的绑定（`functions/cell-runtime.ts`）、编写简报（`functions/authoring-brief.ts`）和 `cmd-lookup.ts` 都不再认它；字段留在合约里，因为已发布的产品包和冻结的知识根带着它。没有变的：受管会话的登录凭据由执行器保管；执行器规则里默认值被掩码的方法参数（`param_sensitive`）计划里仍不能写。
- **包升了版本以后（决定 261）**：自动化用例 Excel 由检查计划时用的那个版本的生成工具重新生成并和已测试执行过的字节比较，所以一个运行锁定哪个版本，它的脚本合并和交付就由哪个版本的工具做。`case-compile` 发布了新版本以后在同一个工作目录里再启动，工作流不收起这份编译，带着目录里已有的产物接着做（`pipeline.ts renew`，目录 `renew-<n>`）：按现在的包新建脚本编写运行（用例重组沿用，各批自己的运行沿用），就绪的计划从写它的那个脚本编写运行原样结转过去，由 Hub 在脚本合并时重新检查；此前停下、没有放进编译、测试执行几轮未通过而放下的用例都重新放进来，有就绪计划的结转，没有的重新编写；正在编写的重新编写。设备的判定是对旧运行的自动化用例 Excel 说的，交付不用它：在现在这个构建上最近一次测试执行正确、计划以后没有人改过的用例只重新审核，审核都结束以后留在接下来的几轮外面（`passed_before`，由 `reopen` 移出这一轮），交付用的测试执行里和别的用例一起整份再验一次；其余的重新测试执行。轮数和交付用的测试执行次数重新计，交付只收这之后的脚本合并运行。用户启动时就排除的用例照旧不放进来。已经交付测试执行、结果还没有取回的那一批先取回：作业还在设备上执行时照常等它结束（一批要二三十分钟），没有通过的先做失败分析，再走 `renew`。作业没有发到设备、根本没有建立、结果未知或者读不出来时不等。确知作业还在执行、而这次启动等满了时限或者 Hub 没有应答时，照常停下，下次启动接着等；第二次等满时限就不再等，因为 Hub 失去联系的作业在管理员处理之前一直显示为正在执行。取回用的是新版本的工具，它不能重读旧版本检查过的通过结论，带块的计划在 `index.json` 里因此没有判定（`missing_fact`）；读一轮的结果时（`functions/round-position.ts` 的 `asItEnded`）仍按执行器报的通过算，不当成没有通过。`recompose` 工作流包、产品包、手册或命令树变了，也不收起（`renew --recompose yes`）：用例重组运行也新开一个，已受理的重组记录逐条比较它引用的手册原文（`functions/carry-knowledge.ts`：同一位置、同样的原句和参数声明就算没变，Hub 给资料维护者的批注不算），都没变的把引用换到现在的知识根，过现在的自检，重新交给 Hub 受理，不再经过模型；它的计划同样换根、换上新记录的 `record_sha256`，重新过计划自检和审核。原文变了的、自检或 Hub 不再接受的，交回重组模型，旧记录和旧计划留在原处作底稿。一条命令只干五分钟，剩下的由下一条命令接着做（流程给每条命令十分钟）。构建、脑图、规格书、用例范围、设备上的构建变了，以及分成几个编译范围的旧编译，仍按下一条收起重编。检查的版本和现在装的不一样、而 Hub 发布的还是原来那个版本时（本机装的不是 Hub 现在发布的版本），脚本合并和交付在这一步停下，写明两个版本，下一步是装上 Hub 现在发布的版本再启动；目录里已有完整的交付时点名它，它不受影响。
- **同一个工作目录里重新编译（决定 232）**：用户一直在同一个工作目录里用，目录里留着上一次编译的文件。一份编译是用它的运行开出时封存的输入做出来的（脑图和规格书当时的内容、构建的手册和命令树、产品包、工作流包），所以再启动、发现目录里有编译时，工作流先用 `pipeline.ts inputs` 问 Hub 一次（`/run-export/<运行>/inputs`，用例重组运行和当前的脚本编写运行各问一次，多范围编译还核对首个范围冻结的输入和已交付范围的访问）：现在创建运行会不会封存同样的输入。只有工作流包、产品包、手册或命令树变了（知识正在重读也算变了），接着做（上一条，决定 261）；别的哪一项变了，就用 `pipeline.ts set-aside` 把那份编译的文件（创建运行记录和它旁边各批运行的登记、状态和检查点、`compile-scopes/`、两份下载的运行、`cases`、`tasks`、`records*`、`notes`、`history`、`device-reads`、`host-reads`、`tool-answers` 和各轮的 `plans-<n>`、`merge-<n>`、`returns-<n>`、`rework-<n>`、`reopen-<n>`、`deliver-<n>`）挪进 `previous-compile-<n>`，不删任何东西，`scope.md`、`spec.json` 和首个范围的交付目录留在原处，各后续范围的原件随其目录一起保留，这一次启动从头重新编译，日志写明哪几项更新了；都没变就接着做。启动时给的脑图不是目录里那份编译的脑图，或者给了构建而它不是那份编译的构建（点和下划线、大小写不同算同一个），不问 Hub，直接收起。那份编译已经交付、这次启动写的用例和它创建运行时的不同，也直接收起（决定 244）：比的是 `autoid`、范围文件里的 `cases`、`exclude` 合起来指的那些用例，顺序、重复和范围原话不算，三样都不写就是整份脑图，范围文件读不出来不当成不同（`functions/round-position.ts` 的 `namedCases`，`pipeline.ts position` 答复里的 `opened.other_cases`）。还没有交付的编译不因为这一项收起，接着做它创建运行时的那些用例。问 Hub 的答复里还有一项“设备”：Hub 当场重读这份预订下设备上的构建，和这份编译锁定的构建不一样就算变了。创建运行时没有给构建，创建运行工具也先问 Hub 这份预订（`/run-export/<预订运行>/inputs`），按当场读到的构建开；Hub 读不到设备、或旧 Hub 没有这一项时，退回预订时看到的构建。两处不问：这次启动自己开的编译；测试环境的执行器规则、环境配置和设备清单（编译按创建运行时的修订继续）。正在等测试执行回传的编译也问（决定 236；原先不问，一份停在等回传的编译在工作流包更新以后每次启动都接着旧的那一轮，开不了新的）。Hub 答不出（读不到、连不上，或旧 Hub 没有这个问法）不当成变了，照原样接着做并在日志里写明。用户的决定（`scope.md`）、设备输出和以往的测试执行结果不在输入里。
- **命令和工具的声明**：`meta.commands` 和 `meta.tools`（Circle 1.19.0 起，见它的 `docs/workflows.md`）写明脚本自己运行的命令（`compile-flow.commands.json` 里的每个工具，`pipeline.ts` 一个子命令一条）、子代理运行的自检和查询（任务文件里给的那四条）、命令后面 heredoc 的各行（Circle 把每一行当一条命令来对声明）和子代理用的文件工具；不声明整个 `execute`。`compile-flow.test.ts` 用 `testing/circle-approval.ts`（照 Circle 的规则写的匹配）逐条检查：脚本和子代理运行的每条命令都被批准，每条声明都有命令要用它，没有声明的命令不被批准。**限制**：Circle 1.19.0 拿“已把密钥的值放进去”的命令去对声明（`src/harness.ts` 里 `runCall` 调 `extraAllowed(tool.name, resolved)`；它自己的批准规则对的是写着 `%NAME%` 的那一份），标准输入带 `%HUB_TOKEN%` 的命令（heredoc 里的几行是密钥的值）因此仍逐条问用户；不带密钥的命令、子代理的自检和查询、文件工具现在就不再问。要整份生效，要么 Circle 对声明也按 `%NAME%` 那一份匹配，要么这些工具不再从标准输入读密钥。
- **确定性自动化**：`not_dispatched` 时工作流每隔 3 分钟把计划原样重新提交一次，每个合并运行最多 3 次（用户 2026-12-23 改了决定 219：环境检查会有一时没过的时候；不从原因的字眼里判断。次数在提交前记进 `compile-checkpoint.json` 的 `unsent_tries`，提交失败不记）；3 次仍没有发到设备，才带着 Hub 给的原因和下一步停下；停下以后再启动 compile-flow（参数不变）就是告诉它原因已处理：它先用 `submit-plans.ts` 把计划原样重新提交 1 次再读回传，不再只重读 Hub 存着的那份旧拒绝（每个停下的回传目录最多 1 次，记在 `compile-checkpoint.json` 的 `relaunch_resubmits`，提交失败不记；重新提交后 Hub 仍没有发到设备时，停下的话写明“重新启动后已原样重新提交 1 次仍未发到设备”，再启动一次就再重新提交一次，同一个回传目录不会重新提交两次）；运行中止（`aborted`）或失败/阻塞命中执行器清理探测规则时，工作流自动只读运行 `tools/device-read.ts` 并把结果写入归因事实与 checkpoint。非确定性缺口（作者冲突缺引文、需首次交 Hub 取具名请求等）仍以 `stopped` 交还处理。

## 输入、检查与工具

`workflow.json` 输入含 `subject`、`contract`、`inventory`、`profile`、`workbook`、`plan_result`、`recomposition_run`/`recomposition_result` 及可选 `case_index`、`criteria_review*`；计划支持顺序 `steps`/`expects` 与分块 `blocks`（`tables/blocks-format.json`）。检查覆盖 `plan`、`contract_methods`、`bed_addresses`、`commands_catalog`、`expected_sources`、`expected_quotes`、`author_step_coverage`、`scenario_fidelity`、`workbook_verified`。

对模型和脚本公开的 CLI 在 `tools/`（每工具旁有 `.cli.json`，声明清单见 `workflows/compile-flow.commands.json`）；纯内部逻辑（`carry-plans`、`check-brief`、`cmd-select-plumb`、`cmd-verify-plumb`、`command-domain-precheck`、`export-bytes`、`fetch-run`、`fidelity-apply`、`fidelity-brief`、`fidelity-plumb`、`generate-workbook`、`refresh-late`、`seal-recompose`）收于 `functions/` 供 `pipeline.ts` 与 `open-merge.ts` 包内调用（`tools/fetch-run.ts` 与 `tools/generate-workbook.ts` 保留薄 CLI 入口供外部直接验证）：

| 工具 | 做什么 |
| --- | --- |
| `open-compile.ts` | 就绪判定，开重组与脚本编写运行（含 `--autoid`） |
| `download-run.ts` | 下载一次运行，按 `format` 复用或清理 `history/` |
| `pipeline.ts` | 流水线控制：`init`、`resume`、`next`、`collect`、`rework`、`apart`、`reopen`、`renew`、`position`、`note`、`checkpoint`、`stop`、`finish-scope`、`stop-case`、`resume-judge` |
| `task-brief.ts` | 生成四类子代理任务文件，输出派发提示 |
| `contract-lookup.ts` | 查对象/方法（`--method`/`--methods`）与块种类（`--block`）；命令查询已归并 `command-tools` `cmd-lookup.ts` |
| `check-plan.ts` | 用冻结运行离线检查计划结构、命名长度 `advice` 与边界，并对照以往的设备输出（`past_outputs`） |
| `submit-plans.ts` | 展开定长占位后将计划提交给 Hub |
| `fetch-run.ts`、`generate-workbook.ts` | 薄 CLI 入口，分别调用 `functions/fetch-run.ts` 与 `functions/generate-workbook.ts` |
| `open-merge.ts` | 分段提交计划、生成并上传工作簿、开合并运行并提交（AIP-151 LRO） |
| `download-returns.ts` | 分段等待并下载设备回传写 `index.json`（含长名统计与 `aborted`/`not_executed` 标记） |
| `device-read.ts` | 经 test-bed 在预订设备上读一条只读命令 |
| `assemble-delivery.ts` | 汇总一个编译范围。`--keep-input yes` 留存报告输入及摘要 |
| `assemble-scopes.ts` | 核对各编译范围交付的执行依据，组装最终目录并处理预订 |

子代理角色（`agents/*.md`）与独立扩展的编写提示（`tools/case-writers/extension.ts` 内的 `CASE_PLAN_WRITER_SPEC` 区块）均由 `functions/subagent-roles.ts` 统一生成并由 `pack-files.ts` 校验一致；分块结构 schema 由 `testing/gen-block-schema.ts` 生成，子包 `recompose/`（用例重组）、`authority/`（重组规范基线）、`adjudicate/`（重组分歧裁定）、`review/`（编译判据独立复核）的共享规则与 schema 由 `testing/gen-recompose.ts` / `testing/gen-block-schema.ts` 同步并接入 `pack-files.ts`；内嵌 skill 副本在 `functions/generated/skills/`，由 `npm run gen:contracts` 生成。

## 包外需要、发布与测试

- `functions/manifest.ts` 暂留 `test-bed` 清单精简副本，待包间共享模块后合并；`functions/quote.ts`（配 `quote-width.ts` Unicode 17.0.0 表）在沙箱执行 `quote@1` 并用 `hub/rules/quote-vectors.json` 对拍；`tables/runtime-contract-format.json` 与执行器同步。
- `pack.json` 及派生文件（`agents/*.md`、`tools/case-writers/extension.ts` 提示块、分块与重组 schema、`tools/plan-fields.md`、`tools/plan-ir.md` 与样例工作簿）均由 `node packs/workflow/case-compile/pack-files.ts --write` 维护（`--check` 校验、`--stage` 暂存）；测试只用合成数据，沙箱无系统网络隔离时跳过、跳过不算通过：`node --test "packs/workflow/case-compile/**/*.test.ts"`、`npx tsc --noEmit -p .`。

## 受管对象和执行分份

### TODO · 继续验证

- [ ] 在原工作目录恢复中断的编译。先按运行号和摘要检查预订、输入、已受理重组和未完成草稿，避免重复派发。
- [ ] 用同一批原件验证分区、API 及混合身份的重组和脚本选择。逐项记录已生成、已发送、设备原判、独立验证、恢复和可交付状态。身份未核实的用例仍保留编号。
- [ ] 补齐虚拟服务、证书、设备侧受管文件传输和抓包的实机证据。对明确拒绝、初始化失败、无读数和未派发分别归因。
- [ ] 检查取格方法的实际实现位置和执行器导出来源。新登记须重新计算来源摘要，保留旧运行绑定。
- [ ] 对历史上缺少作业预留记录或快照不同的事件补齐原始依据。只在真实副作用与恢复结果可复核后删除重复处理。

### 执行规则

3.36.0 将编写所需的服务名、应用、地址、端口、文件和认证要求从预订原件逐项取出。共用同一监听地址的服务和本机文件各自保留。简报只列出是否需要认证。实际凭据和登录结果由执行器管理。

首次重组提出的身份在本次运行配置中没有对应项时，流程在提交前交回重组检查原文。复核仍明确要求该身份时保留这项要求。已受理的身份与运行配置不匹配，且编写自检只缺该会话时，流程保留草稿和原因，结束本条的重复编写。

重组保留作者的路径引文。原文没有限制执行身份时，模型可明确交给脚本选择。在有受管会话的测试环境中，脚本按对象、方法和显式 `context` 选择已登记的分区会话，混合场景逐个动作检查。存在冲突、没有匹配项或者只有清理行的声明时，身份仍未核实。作者已经指定的身份、分区必须原样保留。

3.37.6 在没有受管会话和认证的旧执行器上保留分区方法。只有重组引文要求未指名分区、身份由脚本选择，且原件没有另行声明时，脚本才可用同一台设备上已登记的 `cmd_seg_config` 和 `cmd_seg_enable`。程序逐条核对方法、参数和命令，清理也在检查范围内。只有产品规则同时指定全局专用和只读的命令才可走已登记的全局读取方法。工作簿按用例记录方法选择。这项检查不能证明实际登录的账号、所在分区或测试结果。

原始期望唯一对应已登记的结构化判据时，编写者可以省略 `slot_bindings`。程序用每条原始期望的引用作为对应的断言标识，已有显式声明按原样检查。重组检查原始引用和槽位归属，编译和工作簿回读另行检查判据、资源、步骤和原始期望。缺少其中任何一项都无法据此交付。

3.35.0 随预订读取本机文件声明。设备本机文件绑定设备、接口地址、文件路径、字节数和摘要，在网络后端候选中不占端口。多个网络服务共用一个接口时，各个监听端口分别保留。

3.34.0 在读取计划块后按运行环境、设备、身份与判据引用的资源分份。`runtime-profile@1` 可以用 `managed_seats` 为一个已有设备登记另一个 Excel 对象。`object` 指向该对象，`seat` 与 `ordinal` 指向原座位及其序号。绑定关系、调用身份和通道必须与执行器规则登记相符。对象共享物理设备，每次执行仍分别检查实际身份。

类型化的执行器规则可用 `runtime.cell_output_type` 限定取格结果为 `ipv4` 或 `ipv6`。只有明确声明了地址族，才可用它区分命令树中的地址参数，并去掉取值两侧的空格和制表符。配置读回时，`EXPECT_FROM` 可以用同一对象上选出并写入配置的变量作 `abs_found` 检查。原始期望仍须在后续请求上绑定独立的结构化判据。

## 目标构建与安装回执

3.33.2 支持先预订、后接入读设备通道的情况。原预订没有版本基线时，仅在 Hub 为每台目标设备重新取得带原件和时间的读数、安装作业与全部目标判定也已检查时，才确认当前构建。是否发生了变化仍然未知。没有回读时不能把空列表解释为版本没有变化。

3.33.1 按安装用例号关联设备，不依赖回执顺序。判定完整且能与请求唯一对应时，启动检查会分别列出各台的安装用例结果。有缺失事实、冲突或未执行记录时保留未确认状态。

3.33.0 在开编译前查询原预订的后继运行。只有一个装构建运行时自动检查，多次安装时由调用方用 `install_run` 指定。开编译工具只读这些运行，装构建仍由同一预订下的 `bed-install` 工作流执行。它检查预订、设备清单、目标构建、请求摘要、升级用例和已结束的作业，再通过原预订读取设备版本。辅助设备的版本与被测设备分别处理。共享设备的执行器报告保留原有的限定，不能替代版本回读。装构建未就绪时不开重组、不派发、不自动释放当前预订。

## 工作目录中的旧版本文件（模型 97）

Hub 与包升级时，正在进行的编译会在工作目录里遇到上一版本写下的文件。这些文件既不按当前格式读取，也不自动转换：`device-returns@1` 现为 format 3（`functions/returns-format.ts`；`download-run.ts` 遇到其它格式的目录会重新下载，`round-position.ts`、`rework-inputs.ts` 与 `assemble-delivery.ts` 按文件拒绝，并给出下一步：重新下载设备回传，Hub 会按当前词表返回各行）；含 `dynamic_terminal` 的 `history.json` 由 `authoring-brief.ts` 点名为旧版本文件；`seal-recompose.ts` 收到 `recompose-record@1` 时直接拒绝（须按新版本重做编译：以原运行为前驱调用 `start_run`）。

## 工作簿、执行要求和交付

运行环境配置的 `runtime.minimum_version` 仍标识底层接口。另行提供 `runtime.certification` 才使用 `ist.excel.runtime@2`。该声明绑定 `interface_sha256`、已认证的实现版本与来源摘要映射 `runners`、基础版本 `minimum`、异常恢复版本 `recovery`，以及按需使用的 `initialization`、`registers`、`cleanup`、`checkpoint`。每个 methods 条目按 object、method 指定 minimum、parameters、contexts 和 observations。执行器规则原有的禁用、凭据位置、命令权限和参数类型检查仍然生效。

生成器按使用的方法、参数、身份、判据和运行能力取最高最低版本，写入隐藏的 H1。执行表仍为九列。可见的“执行要求”表按用例和物理行保存原始期望的来源与文字摘要、执行身份引用、清理标记，以及适用的版本化判据和资源名。该表不保存登录材料、账号目录或接口地址。Hub 解析实际行，独立计算版本并检查执行要求，再比较整份工作簿的重建字节。旧的执行器规则保留单表路径。

`execution_requirements` 逐项绑定 after、expectation 和 criterion，引用受管操作及其认证的观察规则。没有实体检查点的计划须覆盖全部原始期望，不能替换作者声明的字面算子。规则选择是否符合原意仍属编写判断。设备行的对象、实际通道、账号和分区分开保存。显式全局身份的 segment 为 null。唯一授权由 Plan IR 下沉填写，有多个授权时须指定 context。作者声明的多部分动作按 atom_id 和身份逐项对应。单独的范围引文不能证明账号已经取得。

执行身份在原件中已确定时，先按身份集合分份，再应用每份容量限制和排除项。环境中有多种身份且开运行时范围尚未确定，或存在多个待选资源时，逐条分份，避免后续判断改变原批次归属。工作簿不得跨运行环境或混用不相容的身份。交付保留各份整份通过且仍有效的原件，按原始编号区分编译、执行、执行器报告、独立证据和交付。有交集的工作簿按最近的有效结果保留整份，不能裁掉旧的自动化用例 Excel 中的某几行。受管工作簿没有通过时仍按条目保留记录。最终编译范围合并时仍保存各份原件的执行证据，合并文件的整份执行状态另行披露。历史补偿在真实对照验证之前继续保留。

### 受管执行和中断

`case-compile` 3.32.0 的初次编写和返工简报保留原始路径、重组范围引文、相符的授权调用与认证判据。执行器在派发前返回本机公开身份映射的摘要，Hub 逐项检查工作簿实际需要的映射。判据的 `equals` 要求观察值相同，`ranges` 声明有效读数和通过范围，`reject_when` 声明足以判定失败的布尔观察。缺读数保持没有得出结论。

运行环境认证可声明 `initialization` 最低版本和 `initialization_sha256`。摘要是按登记顺序排列的 `[object,method,args,keywords]` 数组的规范 JSON 的 SHA-256。此时执行要求表开头的工作簿初始化行使用行号 0，H 列保存单个调用的摘要，I 列保存参数。准备调用须与运行环境批准的整组操作一致，仍受命令和凭据检查。执行表没有重复的准备行。原有 C 列为 1 的行仍按用例执行。

`run-jobs@1` 保留执行器原判和受管检查结果。声明了 `result.execution_progress` 的执行器可在中断后提供按物理行排列的阶段摘要。只有开始记录时，是否发出命令仍然未知。观察到会话恢复与观察到命令发送分别记录。没有完整回执的工作簿不交付。
