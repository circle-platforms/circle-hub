# 自动化测试平台与环境使用指南

本文档对应 `hub-doc` 中关于**自动化测试平台配置（清单、装构建档案、执行器）**与**测试环境检索、登记、预订、共享、构建安装、释放及设备报障**的操作与约束规则。所有步骤均依托仓库现有工作流包（`test-bed`、`bed-install`、`case-compile`）和 `circle-hub` 管理命令。

---

## 一、管理员准备：清单、装构建档案与执行器

成员调用 `test-bed`、`bed-install` 或 `case-compile` 之前，管理员需在 Hub 侧发布运行依据并登记对应执行器：

1. **发布自动化测试环境清单（`doc:doc:bed-topology`）**
   ```sh
   circle-hub doc put bed-topology <清单.json>
   ```
   - 文档形状为 `test-bed-manifest@1`，列出每个环境 `name`（小写字母、数字、连字符）、`devices[]`（每台设备含 `name`、`type` 属于 `load-balancer` / `router` / `client` / `server` / `console`，以及至少一个有效 `ipv4` 或 `ipv6` 带前缀接口地址，如 `192.0.2.10/26`）、`services[]`、`reserved[]` 与可选 `baseline[]`。
   - 一份清单最多 200 套环境、每套最多 100 台设备、每台每族最多 16 个接口地址。没有任何 `ipv4`/`ipv6` 的占位设备会在导入时被整份拒绝。
2. **发布装构建档案（`doc:doc:bed-install-profile`）**
   ```sh
   circle-hub doc put bed-install-profile <装构建档案.json>
   ```
   - 文档形状为 `bed-install-profile@1`，声明 `upgrade_cases`（按清单内派发目标设备顺序一一对应升级用例号）和 `image_extensions`（升级用例认可的镜像扩展名列表）。
3. **登记并核对执行器（连接真实网关与测试环境）**
   ```sh
   circle-hub executor add --name=<稳定名字> <执行器定义.json>
   circle-hub executor assign <执行器> (--team=<团队名或ID> | --user=<账户>)
   circle-hub job conformance --executor <执行器>
   circle-hub job precheck --executor <执行器> [--booking <运行>]
   ```
   - **重要联动**：工作流（`case-compile`、`bed-install`）发布新版本时，启用中的执行器指定的核验函数（`/proof/warrant_id`）随之改到新版本，发布的输出逐台写明；输出里写“登记没有改”的执行器（新版本没有它指定的检查，或新版本要求登记的输入槽文档名它没有登记），按那一行写的命令补齐：先用 `circle-hub executor warrant <执行器> <核验函数@版本>` 改指定的核验函数，再用 `circle-hub executor documents <执行器> <槽位>=<文档名>` 登记输入槽文档（`circle-hub executor show <执行器>` 读出现在登记着的），都不用整份定义文件，补齐后用 `circle-hub executor list` 核对；`bed-topology` 更新后，绑定了旧清单摘要的环境变量或定义也须一并更新并运行 `circle-hub executor list` 核对。
   - **工作流授权**：向使用成员或团队分配 `test-bed`、`bed-install`、`case-compile`（`circle-hub pack assign <工作流> --team=<团队名或ID>`）。

---

## 二、开始前无测试环境时的三条处理路径

在准备编译却尚未持有可用预订时，引导成员确认后按三类情况分流：

1. **查看名下及 Hub 内可用环境**：先调用 `test-bed` 的 `action: "search"`（注意：`test-bed` **不绑定产品线**，`start_run` 不要传 `product`、`version`、`build`）。若已有归属于该成员且空闲的合适环境，直接用 `acquire` 预订即可。
2. **接入已有但未登记的现成环境**：若用户已有物理/网络环境但尚未登记入 Hub，须先由管理员完成 `bed-topology` 清单更新、执行器登记与授权，再由用户用 `test-bed` `register` 登记到本人名下并 `acquire`；如果成员缺少相关工作流或执行器权限，则明确提示联系 Hub 管理员分配。
3. **从头搭建新环境**：向用户询问需要准备的细节，并按环境搭建文档逐步说明与核对（当随身包 `references/` 中已收录对应搭建参考文件时先用 `get_nodes` 读取，否则明确说明随身文档尚未收录搭建参考）。

---

## 三、搜索、自主选床与预订规则（`test-bed`）

### 1. 请求与选床原则

- 预订请求为 `start_run({ pack: "test-bed", inputs: { inventory: { external: "doc:doc:bed-topology" } }, parameters: { action: "acquire", bed: "<环境名>", need: { devices: [...], build: "<可选构建名>" }, addresses: { segment: "<可选网段>", count: 2 } } })`。
- `need.devices` 每项必须写成 `{ type, count }`，**严禁把设备名写进 `need.devices`**；若后续要跑 `bed-install` 或 `case-compile` 整台环境，必须按清单把全部设备类型及数量写全。
- **存在多套空闲合适环境时**：模型应综合「完全空闲、所需设备余量合理、在装构建一致优先」直接选定最合适的一套发出 `acquire`，避免不必要的反复询问。
- **不限时长、不设排队**：`hours`、`need.hours`、`extend` 均已移除；预订成功即由本次运行谱系持有，直到显式 `release` 或 `force_release`。
- **目标构建不存在现成匹配时**：`search` 会给出 `unknown` 总结（例如没有设备最近一次观察到目标构建）。此时应去掉 `need.build`，整台 `acquire` 一套设备规格够用的环境，再以该预订为 `predecessor` 调用 `bed-install` 安装目标构建。

### 2. 被他人占用与「不动他人」红线

- **查看占用**：`search` 和 `facts` 只对分配给成员（或他所在团队）的环境写谁占着、自何时起（世界时 UTC，到分钟）和有几个作业没有终态；别的环境只写被占用，不写占用人和起始时刻，哪一句里都没有运行号和作业号（所有者 2026-11-30 的裁定）。所有占用文字一律保持「Hub 记录里…（未排除本地操作）」，不得声称已排除设备本机人工操作。
- **有人占用或正在运行**：明确向成员展示谁在占用、自何时起（可见范围内：分配给他或他所在团队的环境），不设自动排队；由成员选择等待或按强制释放流程处置。成员自己已经预订着符合要求的环境时，用他自己的预订，不建议强制释放别人占用的环境。
- **不干扰他人**：发现目标环境已有他人登记、他人预订或有其他运行/作业未达终态时，**严禁私自覆盖、强占或继续动作**，必须如实停止并报告给成员决定。

---

## 四、登记归属与成员间共享

1. **登记（`register`）**：仅用于将清单内**尚未有主人**的环境登记到本人名下（`parameters: { action: "register", bed: "<环境名>" }`）。**若环境已有主人，必须停止登记并请管理员核对，严禁通过重试冒领。**
2. **管理员纠偏与注销**：冒领纠正使用 `circle-hub lease register <前缀> --owner <用户> --reason <理由>`；本人或管理员注销无占用环境使用 `test-bed` `unregister`（带必填 `reason`）或 `circle-hub lease unregister <前缀> --reason <理由>`。
3. **同事共享**：成员自己搭好并登记环境后，主人或管理员用 `bed/share` 把它分享给同事或团队（写名字或编号都行）；环境绑定了上机验证时，分享就是把环境的执行器分配给他们，同事直接在自己的会话里用组件或 `test-bed` `search` / `acquire` 预订使用，无需重搭一套环境。管理员登记的环境，由管理员通过 `circle-hub executor assign <执行器> --team=<团队或用户>` 与 `pack assign` 授权，同事在组件的列表里也能看到分配给他的环境。

---

## 五、构建升级（`bed-install`）与释放 / 强制释放

### 1. 给整台预订环境安装构建（`bed-install`）

- 必须以 `test-bed` 整台 `acquire` 的运行号为 `predecessor`；`start_run` 的 `product` 和 `build` 填**设备当前在装构建**（`test-bed` 预订回执中「预订时在设备上看到的构建」）。
- 升级前先通过 `source-read` 读构建站（`buildsite:listing:index` → 版本线导航页 → 列表页）获取对应构建条目的镜像文件名，不得要求用户手填镜像名；然后上传 `{"schema":"bed-install@1","build":"<目标构建>","image":"<镜像文件名>"}` 到 `inputs.request`（重复安装须递增 `"attempt"`）。
- `submit_result` 完成后只读进展，严禁猜测已自动装好；若升级某一步失败，按作业返回日志与回显照实写明失败步骤、设备名、未排除本地操作等事实，未用只读探测实测到原版本号前，不得声称环境已自动回滚。

### 2. 正常释放（`release`）与强制释放（`force_release`）

- **正常释放**：调用 `test-bed` `action: "release"` 时，`predecessor` 与 `parameters.booking` 必须填同一个预订运行号；释放前须确认该预订谱系下的全部作业都已到达终态（`case-compile` 交付完整后会自动释放本轮自取预订，沿用已有预订默认保留）。
- **强制释放（`force_release`）**：参数 `bed`、必填 `reason`（可选 `devices`）。在现有 `test-bed` 实现中仅限该环境的登记主人或管理员调用；执行前须先向使用者说明当前谁在占用、自何时起，经用户明确确认并按原话填写 `reason`。
- **存在未终态作业时的阻断**：当设备上还有未终态网关作业时，Hub 会拒绝释放，因为本地释放不会中止远端设备正在运行的作业。须先等待或用 `circle-hub job status <作业摘要>` 查明远端状态，必要时由管理员用 `circle-hub job dispose <作业摘要> ...` 或 `circle-hub bed hold clear <执行器> --reason <理由>` 处置。

---

## 六、设备交互边界与设备坏了找谁

1. **禁止绕过 Hub 跑正式用例**：任何正式测试用例子句/步骤的上机执行与结果裁定，严禁通过 `ssh`、`telnet` 或本地终端脚本直连设备执行，必须走 Hub 核对和派发（`case-compile` / `bed-install`）。
2. **本人预订设备上的只读调试**：可调用 `test-bed` 的 `action: "help"`（问命令行某位置语法，不按回车不执行）或 `action: "read"`（按执行器白名单读一条单行只读输出），回答需保留「目标自报」「未排除本地操作」限定，不得把设备自报输出抄作断言预期。
3. **设备故障上报**：如遇到设备不可达、死机、网关或硬件异常，汇报时必须点明**环境名（`bed`）**、**具体设备名（`device.name`）**、报错与阶段，并提醒联系该环境的**登记主人**（其他成员可请 Hub 管理员从登记记录核对主人）检修，不能只泛泛提示「环境连不上」。

---

## 七、Hub 自带的自动化环境管理组件（`automation-platform`）与版本升级协同（`version-server`）

### 1. 它在哪里，成员怎么用上

- **装好的 Hub 自己带着它，管理员不用做任何事。** 它跑在 Hub 自己的进程里，入口是 `<Hub 地址>/components/automation-platform/mcp`，用成员自己的 Hub 令牌调用（和 `/mcp` 是同一种令牌；控制台登录得到的会话令牌不行）。Hub 的发现文档（`/.well-known/knowledge-sync`）的 `components` 里列着它。
- **工具怎么出现。** 成员的 Circle 用 Hub 的地址连上 Hub（`/hub <Hub 地址>`）以后，这个组件的工具作为一个 MCP 服务器条目自己出现，不用再填地址，也不用再登录一次。Hub 自己的 `/mcp` 仍然只有 6 个工具，`bed/*` 不在其中。
- **工具没有出现时。** 说明这次连接 Hub 没有带上它（连接是旧的，或 Circle 太旧）：请使用者用 Hub 的地址重新连接 Hub。不要自己编地址，不要把 `/components/...` 拼进配置，也不要让管理员 `resource add`（那是接外部实例用的，见第 3 条）。
- **控制台上。** 管理员在「连接」页的「业务系统」页签能看到「本 Hub 提供的组件」一栏：只读，不用填地址和账号。

### 2. 现有 13 个工具（`bed/*`）和谁能做什么

| 工具 | 标注 | 谁能做，做什么 |
| --- | --- | --- |
| `bed/list`、`bed/match` | 只读（`readOnlyHint: true`） | 任何成员；只列调用者能用的环境：自己登记的、别人分享给他或他所在团队的，管理员全部。给出每台设备的 IP、版本、许可，和现在谁占着、自何时起（本地时间到分钟）；不给跳板机和网关的地址。他自己预订着的环境会标出来：`occupancy.held_by_caller` 为 true，并带着他那份预订的 `booking_id`（别人的预订号从不给）；`bed/match` 另在 `own_bookings` 里列出他预订着的环境（预订号、自何时起、是否符合这次的要求），`available_count` 只数空闲的，是 0 不等于没有可用环境。`bed/match` 把环境和需求对照，缺设备或缺许可时写明缺什么、哪些原始用例因此编不了 |
| `bed/recheck`、`bed/precheck` | 只读 | 能用这套环境的人。Hub 自己没有通道读设备：需要读设备才能知道的项目，除非调用里带着 Circle 读到的结果，答案是「未知」并写明缺什么，不写成正常或干净；`bed/precheck` 返回 `env-precheck-contract@1` 逐项结论。一项只在读到了才算正常。`probe.layer` 为 `pre_dispatch_bed_6` 时，已装版本、空闲地址池、执行器规则匹配、规则身份四项都拿调用里带来的读数去比（`probe.bed_probe` 的 `target_build`、`free_ip_pool`、`executor_rules_match`、`observed_rules_identity_sha256`；需要的规则身份在环境登记里，或由 `expected_rules_identity_sha256` 带来），没带读数的那一项答「未知」并写明缺什么，各项各看各的读数；接口地址是拿环境登记的数据核对的。开编译之前（`pre_compile_19`）清单有 19 项，其中命令树、手册、规格书、知识文件等十项由知识库一侧检查，组件读不到：要把知识库一侧的检查结果放进 `probe.extra_findings` 一起交给组件（每一项一条，`owner_component` 写 `knowledge_flow`）；没交的写成「没有检查过，由知识库一侧检查」，答案是「未知」，开始不放行（`ready: false`）。串口复位通道有没有配好也要调用里说（`probe.serial_reset_configured`）。这些「正常」都不表示 Hub 读过设备，回答使用者时要这样说 |
| `bed/register` | 变更 | 任何成员把环境登记到自己名下。环境名和设备名只用小写字母、数字、点、下划线和连字符（租约的键就是 `bed/<环境>/<设备>`），设备名不重复，否则当场写明哪个名字不行。已有主人的环境不能重新登记，管理员也一样；发现外来活动或拓扑差异，先经使用者确认再登记 |
| `bed/share` | 变更 | 只有环境主人或管理员；按 `user` 或 `team` 做 `grant` 或 `revoke`（`target_kind` 可以不写）。`target_id` 写账号或团队的编号，也可以直接写名字：名字没有对上任何人时答「不存在」、什么也没分享；名字既是成员又是团队时会问是哪一个（写 `target_kind`）；对上的是另一种（写了 `user` 却只有团队叫这个名字）时会说明。环境绑定了上机验证（有启用的执行器覆盖它）时，分享就是把这些执行器分配给他或他的团队，撤回就是取消分配，`test-bed` 工作流和编译也按同一份分配判断；没有绑定的环境，分享只在组件里生效：被分享的人能经组件占用它，不能经 `test-bed` 工作流预订，也不能用它编译 |
| `bed/acquire` | 变更 | 能用这套环境的人预订空闲的环境：不限时、不排队。环境绑定了上机验证时，预订是以这位成员为发起人的一次 `test-bed` 预订运行（成员不用被分配 `test-bed`，Hub 只让组件开这一种运行、只做 `acquire`、`release`、`force_release`），预订号就是这次运行的号（`run_…`），租约在它名下，重启以后不变，编译的开始工具能凭它找到环境的执行器和文档；没有绑定的环境按租约行预订，预订号由组件给出。调用里不能自己写 `booking_id`。这套环境已经是他自己预订着的，答复就是他那份预订（`already_held: true`，预订号不变），没有再订、没有开运行；别人占着时写明谁占着、自何时起（本地时间到分钟）、占了多久，由使用者决定等，或用 `bed/force_release`。不能用这套环境的成员被拒绝时，回答写明这套环境是谁的、现在谁占着（不写占了多久），请他找主人分享或找管理员分配 |
| `bed/release` | 变更 | 占用人本人。仍有未结束的上机作业时拒绝：本地释放停不了设备上的作业，先等作业结束或查清作业状态 |
| `bed/force_release` | 破坏性；不是每次调用都问使用者，标明由使用者决定的参数是 `confirmed`（`circle/confirmationArguments`） | 能用这套环境的人都可以：环境主人、被分享的成员或团队成员、管理员；不止主人和管理员。先把谁占着、占了多久告诉使用者，他确认以后带 `confirmed: true` 和释放的理由（`reason`，必填）再调用。确认只算他看到过的那一次占用：调用里一开始就写了 `confirmed: true`、他还没有被告知，或者占用的人在他确认之前变了，组件不释放，只回答谁占着、占了多久（`confirmation_required: true`）；别的成员看到的不算他的。仍有未结束的上机作业时直接拒绝，不问他 |
| `bed/repair`、`bed/clean` | `bed/clean` 破坏性；只列出设备上有什么的那一次调用不问使用者，由使用者决定的参数是 `confirmed` 和 `residual_cleanup_confirmed` | 能用这套环境的人。清理只清使用者看过清单、同意了的那几项；Hub 现在读不了也清不了设备，答复「未知」并写明缺什么，什么也不清，不说设备干净 |
| `bed/onboarding_progress` | 变更 | 每个成员对每个环境名各存一份接入进度（`get`、`set`、`reset`），换了会话或 Hub 重启以后接着做；别人的进度读不到也改不了 |
| `bed/upgrade` | 破坏性；不是每次调用都问使用者，标明由使用者决定的参数是 `confirmed`（`circle/confirmationArguments`） | 装版本。第一次调用不装，只说要多久、会改动哪些设备（`confirmation_required: true`）。设备上装的不是要测的版本、要把它装上，这不用使用者决定：回答里给出这次安装的计划编号（`plan`），把要多久告诉使用者以后，带上这个 `plan` 再调用就开始装，不写 `confirmed`。一套环境要轮流跑几个版本、换版本时（调用里写 `multi_version_switch: true`，或者这次占用里已经装过另一个版本）是使用者自己的决定：回答里没有 `plan`，要问他是否装，他确认以后带 `confirmed: true` 调用。调用里一开始就写了 `confirmed: true` 或带了 `plan`、这个成员还没有被告知，或者要装的和告知的不一样，仍然不装，只回答要多久。装失败时回答写明停在哪台设备、哪一步，设备现在是什么状态，要找这套环境的主人或管理员；没有从设备上读回原版本，不说已经退回。Hub 自带的组件现在没有接版本服务，答复「暂时不可用」并说明缺的是版本服务；别处另外运行、接了版本服务的实例，先从 `version-server` 读取 XML 目录并核验构件的 `sha256` 与 `size_bytes`，执行前披露预计耗时，设备失联或校验失败立即中止 |

- **调用者永远是令牌的主人。** 调用里写的 `caller` 与令牌的主人不一致时被拒绝（无权限），不会按调用里写的人去做。
- **谁占着是租约说了算。** 组件每次被问到都从 Hub 的租约表读谁占着，不另存一份副本：在 `test-bed` 里预订的同一批设备（租约的键是 `bed/<环境>/<设备>`），组件当场看到被占用，反过来也一样；管理员在命令行释放了，下一次提问就是空闲。Hub 读不了租约时答复「未知」，不会按旧的记忆说空闲。
- **做过什么留在 Hub 里。** 登记、分享、预订、释放、强制释放、核对、清理、修复、升级和接入进度都带着是谁做的留在 Hub 的记录里，重启以后还在；被拒绝的操作不算做过。
- **成员登记的环境怎样接上机验证（管理员一次性的工作）。** 成员登记时写的 `gateway_endpoint` 只用来说他指的是哪个验证程序：Hub 不会把任何凭据发到成员写的地址，只绑定管理员登记过的验证程序。验证程序是一份停用的、不带设备的执行器登记（`circle-hub executor add`，写 `enabled: false`、`resources: []`、`manifest_sha256: null`，地址、凭据引用、`input_documents`、探针和条件与能派发的执行器一样写全；`input_documents` 指向先 `doc put` 发布的运行规则和运行环境配置）。成员的环境写了这个地址，Hub 就替他做出这一套环境自己的执行器、清单文档（`member-bed-<环境名>`）和两份文档的副本（`member-<槽位>-<环境名>`；运行环境配置里的环境名换成他的，座位和主机点名的设备必须是他环境里有的），记在第一个在职管理员名下、备注写明成员，并把这个执行器分配给他。一个验证程序只绑一套环境。没有登记过的地址、验证程序已绑给别的环境、运行环境配置点名了环境里没有的设备、验证程序的登记还缺东西，环境照样登记成功，回答会写明现在还不能上机验证、缺什么、该管理员来补。`circle-hub lease list` 的末尾列出登记人从没有被分配到覆盖他前缀的执行器的登记，请核对。以 `member-` 开头的命名文档是 Hub 为成员的环境做的，不要手工改。
- **Hub 不读也不写设备。** 清理、升级、修复这类要动设备的事，现在组件只会如实说明做不了和缺什么；使用者在自己的电脑上让 Circle 去读、去做，读到什么放进调用里交给组件。

### 3. 接外部实例（`resource add automation-platform`）

只有一种情况用：自动化环境管理服务不是这个 Hub 带的，而是别处另外运行的一个实例（它提供只读状态路由 `/automation/beds`），要把它当第 5 个业务系统读进 Hub。步骤和示例见 `references/setup-members-and-platforms.md`。这个 Hub 自带的组件不需要，也不要对它做 `resource add`。

### 4. 版本升级协同（`version-server`）

`version-server` 是只读的构建源：XML 版本索引（`versionserver:catalog`）和构件下载（`versionserver:artifact`）。`bed/upgrade` 用它给设备升级版本，前提是组件接了版本服务（见上表）；没有接时，升级这件事如实说「暂时不可用」，不要说成已经装好。
