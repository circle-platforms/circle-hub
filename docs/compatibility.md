# 兼容矩阵

英文译文在 [compatibility.en.md](compatibility.en.md)，两者有出入以中文为准。

三个仓库各自版本化：circle（agent）、circle-hub（MCP 服务器）、circle-packs（包）。谁依赖谁、以什么为准，都写在这里；改动任何一行都是一次有意识的升级，不是顺手为之。

## 现状（2026-12-21）

| 部件 | 版本 / 提交 | 以什么为准 | 说明 |
|---|---|---|---|
| circle-hub | 正式版本 **0.5.36**（2026-12-21，`a2d4055b8f`） | [Hub r4 进度](hub-r4-progress.md) | macOS 和 Linux 安装包、自带 HTTPS、网页控制台与管理命令、个人机器人入口和管理、托管通用组件、个人知识空间和公共空间、团队分配、密钥库、声明式部署（`circle-hub apply` / `export`）和重置重建（`circle-hub reset`）。由 main 部署（决定 145），团队用于分配。旧库不兼容时按[重置和重建](reset.md)处理 |
| 合约 | 通用模型第 109 版（`MODEL_VERSION`，B04 R[1]，决定 364） | `contracts/model.json`、`contracts/codes.json`、`contracts/src`，生成物在 `contracts/generated` | 已启用资源按其绑定的未撤回系统包版本读取。数据库迁移仍为 1–8。执行器的受管执行身份、运行前检查、登记服务探测、执行进度和结果证据按合约声明。运行创建时可用 `knowledge_of` 沿用已有的知识根，`get_nodes` 的 `observability` 为可选字段。由 `npm run verify:contracts` 检查生成物，已发布的 schema 与 MCP 工具输入由 `contract-schema-freeze`、`tool-input-stability` 检查，例外见 `.github/checks/exceptions.json` |
| MCP | `@modelcontextprotocol/sdk` 1.32.2 | 根 `package.json` | Hub 自己的 `/mcp` 是六个工具和只读的资源（`resources`：列出、读取、订阅），streamable HTTP；托管的组件各在 `/components/<id>/mcp` 有自己的一组工具，认证（访问令牌，或 Hub 交给个人机器人宿主的凭据）、401 质询和调用日志与 `/mcp` 相同；MCP 标准授权（授权码或设备码）或 Bearer 令牌 |
| Circle | 已发布 **1.26.0**，1.26.1 已合并 #717 尚未发布，1.26.2 为本轮候选 | MCP 协议、工具 schema 与工作流运行时 | Hub 的工具显示为标准 MCP 工具，专用界面仅有 Hub 扩展与个人机器人对话页（D06 R[1]）。托管组件按发现文档各自连接（D06 R[8]）。`compile-flow` 使用客户端工作流、子代理与已声明的命令。早期版本从 1.19.0 起支持该命令运行机制。本轮客户端默认同时运行 6 个子代理，编译范围沿用该设置（决定 383） |
| circle-design | **0.23.0**，组件库发布页的包 | 根 `package.json` 与 `package-lock.json` 的完整性校验值 | 控制台的样式（决定 271–348）和按钮、状态标签、对话框、表格、空状态、字段列表、页签、筛选、字段、悬停提示、页头、位置、分区、列表行、来源块、活动记录、框架、详情栏、导航、统计数字、图表、提示条、通知和代码块的标记（决定 270、274–278、280–283、285–291、293）取自它；状态标签、按钮、图标按钮、空状态、字段列表、页签、筛选、主题切换、对话框、字段、悬停提示、表格、页头、位置、分区、列表行、来源块、活动记录、框架、详情栏、导航、统计数字、图表、提示条、通知和代码块已是组件库的写法，组件库里控制台的旧样式已删掉；本仓库不再存规范的副本 |
| `foundation/circle` | Circle **1.0.4** 源基线，冻结 | `references/README.md` 的来源记录 | 只是源码参考，不装、不跑它的安装器；不是 hub 的运行依赖 |
| circle-packs | 见其 CHANGELOG | circle-packs 仓库 | 存放已退役服务器用的包（`modules.json`、`product-line/1`、`hub-*/1`），重建后的 Hub 不读取它们；第一个里程碑不改这个仓库 |
| 执行器网关 | **0.6.12**，已发布 | compile-excel-server 的发布记录、绑定的执行器规则与文档 | 设备编号维持原值，主机编号随设备数量，网关支持主机名查询，并按明确的只读选项检查主机命令。测试环境中实际运行的程序版本由登记与预检确认，本轮目标环境在 Excel 交付后再升级（决定 368） |
| 编译及依赖包 | `automation-platform` 1.3.2、`case-compile` 3.45.0、`command-tools` 1.8.0、`case-fidelity` 1.8.0、`runner-workbook` 1.2.3、`failure-attribution` 1.6.0、`run-tools` 1.0.8、`judge-tools` 1.0.5、`jev-judge` 1.0.5、`plumb` 1.0.9、`recompose` 1.5.13、`recompose-authority` 1.2.8、`recompose-adjudication` 1.2.9、`test-bed` 1.5.1 | [CHANGELOG](https://github.com/circle-platforms/circle-hub/blob/main/CHANGELOG.md)、各包的发布清单 | 当前清单版本。Hub 0.5.36 发布时的编译工作流包为 3.37.3 |
| 会话回放 | Circle Harness **1.17.0、1.22.0、1.25.0、1.26.0、1.26.1、1.26.2** | `scripts/real/replay`、冻结的历史资料及回放报告 | 匹配记录版本及候选版本的回放结果分别记录。真实设备结果仍用测试执行记录验证（决定 387） |

## 包函数的隔离

按 [Hub r4 架构](hub-r4-architecture.md)，工作流或技能里的函数在受限的子进程里运行（由 rules 包实现，待复核）：Node 权限模型禁止写文件和起子进程，只许读解压后的包；架构简报记录了在 Node 24.17 上核实过权限模型不限制网络，所以子进程另在 macOS `sandbox-exec` 下运行并禁止网络；另有时间、内存和输入输出大小的限制。在 Linux 上，这一层是 bubblewrap 加管理员装载的 Hub AppArmor 策略（见 [rules 包说明](https://github.com/circle-platforms/circle-hub/blob/main/hub/rules/README.md)）。没有可用的操作系统隔离的地方默认拒绝运行包内函数（`SANDBOX_UNAVAILABLE`）。其他平台上的等价隔离尚未确定。

公开 CI 在 Ubuntu 上运行。拉取请求只跑快的检查（`Types`、`Generated contracts match the model`、`Docs and CI checks`；其中 `Docs and CI checks` 以完整 Git 历史 `fetch-depth: 0` 运行 `npm run test:docs`，包含 `package-boundaries`、`package-cycles`、`core-names-no-pack`、`no-compat-paths`、`doc-set`、`contract-schema-freeze`、`tool-input-stability`、`test-suites`、`address-id-check` 和遇到浅克隆就失败的 `pack-version` 检查；另跑 `Reference archive`）；完整的测试由合并队列在将成为 main 的那个提交上运行，每次推送到 main 也再跑一遍。改到 `hub/server/console`、`package.json`、`package-lock.json` 或 `.github/workflows/console.yml` 的拉取请求另跑 `Console tests`：类型检查和控制台单元测试，草稿跳过，不是必需检查（#440）。在拉取请求上，各分片和汇总它们的检查（`Unit tests`、`Acceptance on a temporary PostgreSQL`、`Linux isolation`）都跳过，必需检查把跳过算作通过；在合并队列和 main 上，每个汇总检查要求它的所有分片都通过。默认单元测试（`npm run test:unit`）只纳入 `scripts/real` 里守卫、Circle 主目录、预检和工具声明的十一个测试；其余 `scripts/real` 测试（真实系统验收、数据转换和诊断脚本）在 `.github/checks/test-suites.ts` 里列为不在默认测试集，需要时用 `node --test` 直接运行；单元测试任务从 PostgreSQL 的 apt 源安装 18 版客户端，所以备份、恢复和部署的用例在那里运行。包内函数的沙箱用例，包括对真实监听的本机服务器验证的断网，由 `Linux isolation` 任务运行：合并队列和每次推送到 main 都会触发，它安装 bubblewrap 和 AppArmor，为本任务的 Node 生成并装载 Hub 的 AppArmor 策略，隔离不可用就直接失败，然后运行按跳过条件从源码选出的单元和验收测试文件。它不改 `kernel.apparmor_restrict_unprivileged_userns`，启动器策略自带的 `userns` 规则已经够用。其他单元和验收任务没有隔离，这些用例在那里跳过。Ubuntu 上没有 `sandbox-exec`、plutil 和 launchd，所以 `sandbox-exec` 本身、plutil 和 launchd 的检查在 Ubuntu 上跳过；密钥文件在每个平台上都一样，它们的用例在那里运行。这些用例由 `macOS-only paths` 工作流在 `macos-15` 上运行，沙箱用例也在那里经 `sandbox-exec` 再跑一遍：每次推送到 main、每晚一次，也可以手动触发；拉取请求不触发它，它也不是必需检查。所以合并队列的检查是 bubblewrap 与 AppArmor 下沙箱的证据，但不是 `sandbox-exec`、plutil 和 launchd 的证据；拉取请求自己的检查对两者都不是证据。跳过不算通过；每个阶段仍在本机 macOS 上完整运行一次，命令、计数和跳过的用例记在 [Hub r4 进度](hub-r4-progress.md)里。CI 的任务摘要列出每个跳过的用例。

## 密钥存放

所有者 2026-11-03 定下（决定 137）：Hub 不再使用 macOS 钥匙串。macOS 和 Linux 一样，密钥库主密钥和操作令牌各是数据根 `keys` 目录下的一个 32 字节文件（目录 0700，文件 0600，属于服务账户），不进备份。`CIRCLE_HUB_KEYCHAIN_SERVICE` 和 `CIRCLE_HUB_KEYCHAIN_ACCOUNT` 已停用：进程里设了其中任何一个（空值也算）就不启动，并说明密钥现在在哪里。部署设置保留 `keychain_service` 和 `keychain_account` 两个字段，现在用来给密钥文件命名，所以回滚到的发布读的还是同一份设置文件。密钥还在钥匙串里的 macOS 部署，在运行含这项改动的发布之前先把它移出来：用先前发布的 `circle-hub key export --confirm` 通过管道交给新发布的 `circle-hub key import`，然后运行 `circle-hub operator-token reissue`。

密钥的各个版本、摘要规则、长度、设置者和设置时间存在数据根的 `vault/` 里，由密钥库认证，不在记录库里；重置重建时 `keys/` 和 `vault/` 都保留。

## 合约

|---|---|---|
| 通用模型 | `contracts/model.json` | 生成器 `tools/gen-contracts.ts`；`tools/show-element.ts` |
| 词表、协议码与核心违规码、引用形式、记录种类 | `contracts/generated/vocabulary.ts` 与 `protocol.ts`，由模型和 `contracts/codes.json` 生成 | Hub 的全部包；标签只经 `labelOf` 取得 |
| 记录、结果、包文件与表的 JSON Schema（键为 `name@major`，全部登记在 `SCHEMA_REGISTRY`） | `contracts/src/*.ts`，其中 `pack`、`knowledge`、`resources`、`tables` 四份由拥有它们的包编写，改了之后由该包运行 `npm run gen:contracts`，把生成物和改动一起交，合约包复核生成的差异；生成到 `contracts/generated/schemas` | Hub；工作流与技能作者；任何读取校验结果的客户端 |
| 六个 MCP 工具的输入、输出与注解 | `contracts/src/tools.ts`，生成到 `contracts/generated/tools.json` | 任何 MCP 客户端 |
| 工作流与技能包的文件布局 | 模型格式提案里的包文件清单（`PACK_FILE_PATHS`） | 工作流与技能作者；Hub 的发布校验 |

## 发布顺序

1. Hub 先：模型或合约变化时提升对应 schema 的主版本（`name@major`）并更新本页；发布需要所有者另行决定。
2. Circle 不随 Hub 同步发布：它只是 MCP 客户端，依赖的是 MCP 协议和工具的 schema。
3. 工作流与技能各自带版本，上传时自动跑包内的正例与反例（发布校验），不过不发布。

升级 `foundation/circle` 基线和各仓库的标识改名都是单独的决定，各留一条记录在本页的“历史”里。

## 已退役

下列内容属于已退役的任务与审批服务器（截至 0.2.0），对重建后的 Hub 不再成立或不再相关，原表见 Git 提交 `ca66002fb6bfc3220547d0fdd895bfae83345943` 的本页：验收用的 Circle 运行时 fd8524a 及 `CIRCLE_BIN` / `CIRCLE_COMMIT` 门禁；Circle 发行绑定 v1.7.3 和 hub 扩展的目标基线；hub 扩展所用的客户端接口（客户端接口交接，见 Git 历史）；hub 验收用的 circle-packs 原件，以及 circle-packs CI 固定的 hub 依赖集；执行网关 cexg；产品包 Tool/Hook 的 macOS seatbelt 进程隔离及其验收路径；`circle-packs/modules/1`、`product-line/1`、`hub-*/1` 与 `/mcp` 端点这些 schema 和契约；“hub 先、circle 的 hub 扩展随后、packs 最后”的旧发布顺序。


同时退役并移除：控制台 `/console/packs`（含 `/console/packs/<id>` 与 `/console/packs/-/publish`）和第二处管理入口 `/console/admin`、`/console/admin/packs`、`/console/admin/resources`、`/console/admin/secrets`、`/console/admin/knowledge`、`/console/admin/calls`（工作流在 `/console/workflows`，通用 skill在 `/console/skills`，团队在 `/console/team` 与 `/console/teams`）；控制台的 JSON 读写接口（`/console/api/*` 下只留 `GET /console/api/stream`）和一次性登录链接（`POST /console/api/login-links` 与 `/console/login/<code>`）；密钥的用户与发送地址登记，以及以记录库为密钥值与版本权威的做法；1–33 号增量迁移（新库只有一个 `baseline` 迁移）、只为旧库升级的测试、`skill bind-legacy` 与 `pack bind-skills` 两个命令；旧库自动升级的设计（`circle-hub upgrade` 从未合入，改为重置重建）。2026-11-21 起退役：运行环境配置 `runtime-profile@1` 的 `runtime.contract_sha256`（规则身份只由工作簿身份行带）。2026-12-02 起退役：邀请码（`circle-hub user invite`、连接确认页的邀请码一步、控制台的“签发邀请码”和 `invitations` 表；决定 212）。

## 历史

- 2026-12-25 场景保真 1.8.0（下一版编译工作流内置它，先发布它）：审核多看一件事：测试步骤要设备做的事，设备是不是真的做了才得到结果。自动化用例把这个结果直接配在设备上的，退回重新编写。作者写给整个分支的说明按条件看，测试步骤另有说明的除外：换成作者没有写过的做法，退回；只漏掉一部分的照旧放行，在审核说明里写明。输入输出的格式不变。用 1.7.0 记下的审核结论在 Hub 上仍然有效；编译换到内置这一版的编译工作流时，沿用的自动化用例重新审核一次。执行器和 Hub 都不用升级。
- 2026-12-25 编译工作流 3.45.0 与 `failure-attribution` 1.6.0、`runner-workbook` 1.2.3（其余的包不变，先发布后面两个）：同一处满三次没有通过、分析又证明被测功能起了作用的用例，以设备缺陷结束，不再请用户决定；少设的开关还没有排除时不算。轮次用完的写“模型未找到解决方案”，和手册或规格书不一致的写“放弃”。`delivery.json` 多了 `device_defect`、`open_settings`、`failed_before` 和 `leaves_out`。再启动一份编译时，执行器规则或测试环境的配置有了新的内容，编译就按新的接着做，和工作流更新时一样；只换了摘要和发布编号的不算。用例只在一个分区里执行时，产品规定只能在全局会话里执行的命令可以放在同一台设备的全局会话里，读取、配置和撤销都可以。工作簿 D 列对每条用例都用同一种写法说明每一步做什么，不再照抄自动化用例里的说明，第一行不再写运行编号；自动化用例本身不变，已经通过的仍算通过。其余的输入输出格式不变。3.39.0 起开始的编译可以换到这一版接着做，以前因为这一条没有写成的用例会重新编写。Hub 和执行器都不用升级。
- 2026-12-25 编译工作流 3.44.0、用例重组 1.5.13 和 `workbook-format` 1.0.28：执行器规则可以多写一项 `runtime.block_model.facts`，旧版本会忽略它；一份 Excel 最多 10,000 行，实际以测试环境配置里的模板为准（决定 408、409）。编译可以用占着同样设备的新预订接着做（决定 410）。Hub 没能证实的测试执行结果不算没有通过（决定 411）。先发这三个包，再登记超过 5,000 行的模板；次序反了，旧版检查对任何一份 Excel 都判不合格。执行器登记的 `max_bytes` 在 Excel 超过约 6.2 MB 时要改到 8,388,608。Hub 不用升级。
- 2026-12-25 编译工作流 3.44.1：自动化用例先读过一次某个命令、没有用到，后面只拿其中的数和一个范围比的，自查会报出来，退回重新编写（决定 412）。输入输出的格式不变；从 3.43 或 3.44.0 接着编译时，已经通过的自动化用例也按这一条检查，别的不受影响。
- 2026-12-25 编译工作流 3.43.2（其余的包不变）：每条用例都通过以后直接合成一份整份执行，各份不再先单独再执行；执行器的规则登记了 `repeat_methods` 时，只读的设备命令读到为止，最多 10 次、60 秒（决定 404 到 406）。没有登记的执行器照旧使用，生成的 Excel 不变。3.39.0 起开始的编译可以换到这一版接着做。Hub 不用升级。
- 2026-12-24 编译工作流 3.43.0 与用例重组 1.5.12、命令工具 1.8.0、场景保真 1.7.0、失败分析 1.5.0、`runner-workbook` 1.2.2：作者的一条预期点了几件事，每件都要检查到；作者写过的地址都可以换成测试环境的；各份都通过以后，全部用例合成一份 Excel 再从头到尾执行一次，交付的就是这一份（决定 402、403）。运行档案（`runtime-profile@1`）可以多写一项 `job_seconds`，是执行器一次作业的时限，不写按 2,400 秒；旧版本会忽略它。3.39.0 起开始的编译可以换到这一版接着做：用例重组换了版本，少数用例重新重组；以前放行的自动化用例重新审核一次。发布次序是先用例重组，再各 skill，最后编译工作流，中间不要启动编译；次序反了，启动时会停下并写明两边的版本。执行器和 Hub 都不用升级。
- 2026-12-24 编译工作流 3.42.2：检查的退回都用两种语言写，给人看的是中文，给模型看的是英文；作者在步骤或预期里写过的地址都可以替换；被遮住口令的输出能认出来，设备没有打印内容的命令照实说明（其余的包不变）。3.39.0 起开始的编译可以换到这一版接着做。Hub 不用升级。
- 2026-12-24 编译工作流 3.42.1 与场景保真 1.6.1、失败分析 1.4.2：没有通过的用例只写一句根本原因；用户在 `scope.md` 里写明是设备缺陷的，以及手册写明不支持、设备也说不支持的，不再重新编写；自动化用例可以比较两次读数的差，需要声明了这项能力的执行器，其他执行器照旧使用（决定 401）。3.39.0 起开始的编译可以换到这一版接着做。Hub 不用升级。
- 2026-12-24 编译工作流 3.42.0 与命令工具 1.7.0、场景保真 1.6.0：审核子代理多知道四件事实（预期的理解、环境里登记的服务、作者的地址在这里是哪个、要求没有的文字别处出现过几次）；脚本用到的名字在测试主机的包里没有时，检查会指出（决定 400）。3.39.0 起开始的编译可以换到这一版接着做；3.41.0 的审核放行过的自动化用例不再重审。执行器和 Hub 都不用升级。
- 2026-12-24 编译工作流 3.41.0 与命令工具 1.6.0、场景保真 1.5.0、失败分析 1.4.0、运行工具 1.0.8（同时发布 `judge-tools` 1.0.6、`jev-judge` 1.0.6、`plumb` 1.0.10、`mindmap-format` 1.0.32 和判据复核包 1.0.5）：审核只问一个问题，两位审核都不放行才退回；编写子代理的说明减到原来的两成；自动化用例可以检查一个数是否在两个整数之间（决定 399）。3.39.0 起开始的编译可以换到这一版接着做；审核材料换了写法，沿用的自动化用例会重新审核一次，换版以前测试执行正确、自动化用例没有改的用例不再单独执行一轮。执行器和 Hub 都不用升级。
- 2026-12-24 编译工作流 3.40.1（3.40.0 发布后几分钟内由它接替，只改正检查对照以往输出时的几句说明）与命令工具 1.5.0、场景保真 1.4.0、失败分析 1.3.0、`runner-workbook` 1.2.1 把一份编译里已经有的事实交给编写子代理和失败分析子代理，并且不再因为停下、升级工作流或没有做成的检查丢掉已完成的用例（决定 398）。3.39.0 开始的编译可以换到这一版接着做；审核材料的写法有变，沿用的自动化用例会重新审核一次；换版以前测试执行正确、自动化用例没有改的用例不再单独执行一轮，交付时整份验证。
- 2026-12-23 编译工作流 3.39.0 与命令工具 1.4.0、场景保真 1.3.0、失败分析 1.2.0、`runner-workbook` 1.2.0 让自动化用例带 Python 脚本，由执行器在测试主机上运行（决定 397）。需要规则里声明了这类方法的执行器，其他执行器照旧使用，生成的 Excel 不变。规则多一项 `interface`，写明还接受哪些旧版本的 Excel。编译工作流 3.38 及更早版本把这一项算进接口身份，所以装上新规则之前要先升级编译工作流。
- 2026-12-23 编译工作流 3.38.2（代替 3.38.0，后者会把从旧版沿用的自动化用例退回重写）与命令工具 1.3.0、场景保真 1.2.0、失败分析 1.1.0 修正三次完整编译记录里查出的问题。编译工作流按大版本接受用例重组工作流，可以和用例重组工作流 1.5.8 一起使用，进行中的编译不必重做用例重组。命令策略多了可选的 `no_undo`，声明它的产品包需要带同一契约的 Hub，编译工作流 3.37 及更早版本不认识这一项。
- 2026-12-22 命令工具 1.2.3 与编译包 3.37.16 逐项指出缺失断言引文定位的位置。重组包 1.5.10 和两个配套裁定包 1.2.7 同步更新版本引用。
- 2026-12-22 编译包 3.37.15 更正平铺计划的步骤编号说明。`expects[].after` 从 1 开始，等待步骤占用编号，断言指向产生输出的命令。执行器的编号规则不变。
- 2026-12-22 编译包 3.37.14 与重组包 1.5.9、两个配套裁定包 1.2.6 统一使用运行冻结的命令词法。没有声明词法规则的历史输入沿用原行为。未确定执行范围且两种解析结果不同，命令身份保留为未知。

- 2026-12-22 编译包 3.37.13 对既有全局执行路径上的辅助读取逐条复核。只接受同一设备上已授权、关联原文动作且锁定命令签名和只读语义均可核实的工程级查询。分区路径和具名会话的要求不变。

- 2026-12-22 编译包 3.37.12 在 Circle 工作流中使用结构化编写回执，继续核对计划原件。对没有受管会话的旧执行器，核对未指定执行者的全局调用与清理方法。具名身份和分区要求保留。

- 2026-12-22 编译包 3.37.11、用例重组 1.5.8、重组依据与独立裁定 1.2.5（决定 390）在 `recompose-record@2` 中增加可选的 `parts`，保留单条记录格式。编译和重组包配套更新。新编译的并发取自 Circle，移除 `pipeline.ts init --width`。已有范围索引仍可续跑。

- 2026-12-21 离线会话回放适配器增加 Circle 1.26.2，保留既有 1.26.1 与更早版本的应用身份和 PreToolUse 协议处理。1.26.2 实际 Harness 的验证在候选应用构建后单独记录。

- 2026-12-21 编译包 3.37.10 候选（决定 389）依据预订所绑定的设备清单区分被测设备与辅助主机。核对构建时，每台被测设备都需要有当前的明确读数。
- 2026-12-21 编译包 3.37.8、`recompose` 1.5.7、`recompose-authority` 与 `recompose-adjudication` 1.2.4 候选（决定 388）。取消编译包的自动编写次数、失败任务重派协议、强制重启 hook、`args.retry_models`、`args.agent_timeout_seconds` 和重派参数。已交付的设备依据、失败的实际状态、新设备输出支持的返工，以及新启动后对已保留计划的判断关口复核均保留。通用模型请求、代理、工作流与结构化结果的重试由 Circle 实现。Circle 1.26.1 已合并 #717，尚未发布，拟在 1.26.2 完成本轮调整。候选版本的实际回归、发布与现场验收另行确认。

- 2026-12-21 离线会话回放适配器增加 Circle 1.26.1，沿用 PreToolUse 协议和应用文件摘要检查。Hub 服务和工作流包不变。

- 2026-12-21 编译工作流包 `case-compile` 3.37.6 在测试用例未指名分区、执行身份交由脚本选择时，核对旧执行器已登记的分区方法。受管会话仍须核对已登记的身份。Hub 服务仍为 0.5.36。

- 2026-12-21 编译工作流包 `case-compile` 3.37.4 的重派钩子兼容 Circle 1.26.0 的两种工作流参数写法，可传对象或表示该对象的 JSON 字符串。两种写法检查同一个一次性返回编号。需要更新编译工作流包，Hub 服务仍为 0.5.36。

- 2026-12-21 发布并部署 Hub v0.5.36（决定 357–387，PR #476，`a2d4055b8f`）。通用模型第 109 版，已启用资源按绑定的未撤回版本读取。增加执行器受管执行的声明和证据字段、`GET /run-export/<运行>` 字节范围读取、可选 `GET /run-export/<运行>/jobs?version=2`（`run-jobs@2`）。文件原件读取、预订与连接检查得到修正。编译采用各范围执行与合并交付，主代理重派按决定 382。移除 `args.retry_delay_seconds`，保留 `args.retry_models` 与可选的子代理时长。合并 Excel 由各范围成功的实际执行记录提供依据，`executed_as_whole` 披露是否整份执行。会话回放区分记录版本、候选版本及守卫对比。44 个变更包的版本见 CHANGELOG 的 0.5.36 记录。Linux 隔离验收按六个分片运行，单元测试按两个分片运行，全部通过的队列为 50665419702。Circle 1.26.0、circle-design 0.23.1、网关 0.6.12 已发布，Hub 的组件库依赖仍是 0.23.0。本页按决定 371 重启历史，过去的记录留在 Git 历史，具体部署与验证记录见 [Hub r4 进度](hub-r4-progress.md)。
