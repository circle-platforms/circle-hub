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
   - **重要联动**：工作流（`case-compile`、`bed-install`）升版后，须用 `circle-hub executor update` 把执行器定义的 `/proof/warrant_id` 更新到现行版本；`bed-topology` 更新后，绑定了旧清单摘要的环境变量或定义也须一并更新并运行 `circle-hub executor list` 核对。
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

- **查看占用**：`search` 对所有人公开占用运行号、取得时刻和未终态作业号；登记人本人和管理员另可看到持有人名字。所有占用文字一律保持「Hub 记录里…（未排除本地操作）」，不得声称已排除设备本机人工操作。
- **有人占用或正在运行**：明确向成员展示谁在占用（可见范围内）、占用运行号与起始时间，不设自动排队；由成员选择等待或按强制释放流程处置。
- **不干扰他人**：发现目标环境已有他人登记、他人预订或有其他运行/作业未达终态时，**严禁私自覆盖、强占或继续动作**，必须如实停止并报告给成员决定。

---

## 四、登记归属与成员间共享

1. **登记（`register`）**：仅用于将清单内**尚未有主人**的环境登记到本人名下（`parameters: { action: "register", bed: "<环境名>" }`）。**若环境已有主人，必须停止登记并请管理员核对，严禁通过重试冒领。**
2. **管理员纠偏与注销**：冒领纠正使用 `circle-hub lease register <前缀> --owner <用户> --reason <理由>`；本人或管理员注销无占用环境使用 `test-bed` `unregister`（带必填 `reason`）或 `circle-hub lease unregister <前缀> --reason <理由>`。
3. **同事共享**：成员自己搭好并登记环境后，同事能否使用取决于工作流与执行器分配：由管理员通过 `circle-hub executor assign <执行器> --team=<团队或用户>` 与 `pack assign` 授权给同事或其所在团队后，同事直接在自己的会话里调用 `test-bed` `search` / `acquire` 预订使用，无需重搭一套环境。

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

## 七、通用自动化平台 MCP 与版本升级协同（`automation-platform` + `version-server`）

除 Hub 内的 `doc put` / `test-bed` 协同入口外，第 5 个通用平台 `automation-platform` 通过标准 Streamable HTTP MCP 服务端暴露以下 10 个 `bed/*` 工具，并与只读 `version-server`（XML 版本索引 `versionserver:catalog` 与构件下载 `versionserver:artifact`）协同工作：

| 工具名 | 权限与标注 | 核心约束 |
| --- | --- | --- |
| `bed/list`、`bed/match` | 只读（`readOnlyHint: true`、`destructiveHint: false`） | 仅返回当前调用方可见环境；`bed/match` 返回「已确认」「未确认」「未知」状态 |
| `bed/recheck`、`bed/precheck` | 只读（`readOnlyHint: true`、`destructiveHint: false`） | 核对网关规则标识（`rules_identity_sha256`）、设备 IP/版本变更与连通性；`bed/precheck` 返回 `env-precheck-contract@1` 结构化结论 |
| `bed/register`、`bed/share` | 变更（需授权） | `bed/register` 若发现外来活动或拓扑差异须先经用户确认再登记；`bed/share` 按 `user` 或 `team` 执行 `grant`/`revoke` |
| `bed/acquire`、`bed/release` | 预订/释放 | `bed/acquire` 仅可预订空闲且已授权环境（无超时、无排队）；`bed/release` 在仍有在途任务时拒绝释放 |
| `bed/force_release` | 破坏性且须交互确认（`destructiveHint: true`、`_meta['circle/requiresUserInteraction']: true`） | 仅授权主人或管理员可强放，须先展示当前占用者与原因（`reason`）并获 `confirmed: true` |
| `bed/upgrade` | 破坏性且须交互确认（`destructiveHint: true`、`_meta['circle/requiresUserInteraction']: true`） | 先从 `version-server` 读取 XML 目录并核验构建构件的 `sha256` 与 `size_bytes`；执行前披露预计耗时，跨多版本切换或要求确认时停在确认节点；一旦发生设备失联或校验失败立即中止保护现场，不继续后续设备阶段 |
