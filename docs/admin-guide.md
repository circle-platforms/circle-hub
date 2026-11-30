---
nav_order: 3
---

# 管理员手册：成员授权、新增能力、升级和降级

> **适用范围与基线声明**：本手册面向部署并日常管理 Circle Hub 的管理员，基于 `wp/codex/integration` 收口基线编写（核对至冻结提交 `777fee3752`，含第一、二批实装控制台界面、平滑退场与基线 1 服务模型；参见[兼容矩阵](compatibility.md)）。注：对照实测中前半（步 1–14）运行在较早基线 `9d842b79e7ee` 上，后续管理员重做、平滑退场与重启核对运行在 `7c5f72c600` 上，文中对新旧行为差异与尚未实测重走的部分均已注明。控制台现已补齐工作流批量分配、通用技能安装/卸载、产品知识来源启用/停用、成员账户内联表单与视角预览，以及测试环境清单与执行器上传登记；但须特别留意：**测试环境按团队/账户的分配只决定成员的「我能做的事」与 `list_task_packs` 列出哪些测试环境，不作为预订或上机许可——谁能预订和上机按工作流的分配和预订规则判断，已获分配 `test-bed` 工作流的成员均可按既有规则预订测试环境**；在途请求平滑退场已支持（未入场请求返回 `503` 与 `Retry-After`，已受理请求及运行资料响应在预算内等待发完），且本版维持基线 1（未合入 `upgrade-production` / M2 自动升级路径），跨不兼容库结构仍走 `/console/rebuild` 与 `reset` 重建规程。

如果还没有搭起实例、初始化首个管理员并建立基本配置，先走[十分钟上手](quickstart.md)完成初始化（或使用发行版 `install.sh` 一键安装 + `/console/setup` 完成首次初始化）。本手册接在「服务已启动、管理员已登录」之后，讲清楚日常最常做的四件事：

1. [加成员和分权限](#一加成员和分权限)
2. [加一个技能、工作流、测试环境](#二加一个技能工作流测试环境)
3. [升级和降级](#三升级和降级)
4. [机器人（bot-runtime）配置、备份、清理与配额边界](#四机器人bot-runtime配置备份清理与配额边界)

---

## 前置核对：第一次发布包与获取管理员控制台会话

1. **登录管理员控制台**：访问 `http://<Hub地址>/console/login`（启用内置 HTTPS 时访问 `https://<地址>/console/login`，并先让客户端系统信任 Hub 根证书）。首次使用初始密码登录时，页面会自动要求到 `/console/password` 改密。
2. **确认维护人有发布权**：即便是 `init-admin` 或 `/console/setup` 建出来的首位管理员，发布任何团队工作流或技能前也必须先有发布权；若尚未授予，在运行 Hub 的机器上执行：
   ```bash
   ./bin/circle-hub pack grant-publish <管理员用户名>
   ```
3. **环境变量与操作令牌习惯**：当直接在本机 CLI 执行变更命令时，命令会自动读取 `<数据根>/keys` 下的私有操作令牌文件；而在终端准备启动 `./bin/circle-hub serve` 前，确认环境里没有残留 `CIRCLE_HUB_TOKEN`（`unset CIRCLE_HUB_TOKEN`），否则服务端会按安全边界拒绝启动。

---

## 一、加成员和分权限

### 先分清两个概念：团队 vs 公共空间

- **团队（`tm_…`）**：用来做**成员分组与授权范围**。一个成员可以同时加入多个团队，能用的工作流与业务系统取**所属团队与直接授权的并集**；删除团队会一并撤回该团队名下的工作流分配与资源分配，按原记录不可随同名新建团队复活。
- **公共空间（内部标识 `team`）**：全员共享的公共知识空间，与某个具体团队不同。普通成员在 `/console/team` 只能看到自己所属团队的名字，不会看到其他团队和管理员专属页面。

### 1. 在控制台添加成员并签发首次连接凭据

打开管理页 `/console/operations/member`（从顶部或团队管理入口进入）：

1. 填写 **用户名**（在控制台、记录和客户端中显示）。
2. 选择 **角色**：日常使用者选普通成员；仅运维管理者选管理员。
3. 选择 **连接方式**：
   - **邀请码（MCP 标准连接确认，推荐）**：适合支持标准 MCP 授权的客户端（例如 Circle）。提交后在结果页得到：
     - 成员控制台**初始密码**（仅显示一次；无过期倒计时，但首次登录 `/console/login` 必须到 `/console/password` 改密，改密后当前会话失效须用新密码重登）；
     - 24 小时有效的**一次性邀请码**（仅显示一次，用过一次即作废）；
     - 一段 `mcpServers` 示例片段。
     - 给 Circle 成员发送 `mcpServers` 配置片段。保留 `placeholders`，让技能工具能使用 `%HUB_URL%` 和 `%HUB_TOKEN%`。成员在 MCP 连接授权页输入邀请码；确认页上只有「允许连接」和「拒绝」，没有机器人的选项：成员能否使用「我的机器人」由管理员决定（「Bot 管理」页，或 `circle-hub bot member-enable <用户>`），不看这个客户端怎么登录。已启用的成员，他的 OAuth 登录令牌和直连令牌一样可读写本人与机器人的私聊及附件；没有启用的，机器人接口答 `503`（`BOT_DISABLED`），`/mcp` 与 `/local-tools/*` 不受影响。
   - **访问令牌**：仅在客户端不支持标准 MCP 连接确认时选用（填「令牌标签」方便区分多台设备），提交后同样仅显示一次完整令牌。
4. 把初始密码、MCP 地址、一次性邀请码及上述连接提示发给成员本人（实测建议先写入权限设为 `0600` 的临时交接文件，成员登录改密后再删除，切勿写进仓库、群公共日志或命令行参数历史）；同时按客户端类型附带实测避坑提示：
   - **Circle 桌面版**：在 MCP 服务器页面添加连接，按提示打开授权页。
   - **Circle 终端版**：按[成员手册](member-guide.md)配置 `mcpServers`，运行 `/mcp reload` 后按提示登录。

### 2. 邀请码过期、补发令牌、停用或改密

- 在 `/console/team`（默认展示「团队」页签，管理员可切到 `?tab=members`「成员」或 `?tab=clients`「已连接的客户端」页签）查看成员列表、所属团队与启用状态。
- **在网页控制台直接操作**：点开某个成员进入详情页 `/console/team/<成员>`，新版控制台已在页面内提供以下内联表单卡片（注：较早基线 `9d842b79` 实测时控制台尚无重发邀请码/重置密码表单，当时需上主机执行 CLI；新版 `7c5f72c6+` 代码已合入下列表单，但在近期管理员重做测试中尚未单独复测一遍）：
  - **启用 / 停用账户**（停用后该成员现有令牌与登录会话立即失效）；
  - **签发邀请码**（为已有成员重新签发 24 小时一次性邀请码，仅在结果页显示一次）；
  - **签发客户端访问令牌**（可填写设备标签，仅在结果页显示一次）；
  - **重置密码**（为成员重设控制台登录密码）；
  - **加入 / 移出使用范围**（直接向该成员个人分配或取消工作流）；
  - **按这个成员的视角看**（跳转到 `/console/me?user=<id>`，以管理员身份预览该成员实际可见的团队、工作流、通用技能、连接与分配给该成员的测试环境）。
- 仅「调整发布权」（`pack grant-publish` / `revoke-publish`）与「删除成员」（须先确认预览再按 `usr_…` 永久删除）在详情页仍以命令行弹窗给出指引；若需脚本化或在运行 Hub 的主机执行，也可使用对应 CLI 命令：
  ```bash
  # 重新签发一次 24 小时一次性邀请码（仅标准输出显示一次）
  ./bin/circle-hub user invite <用户名>

  # 签发独立访问令牌
  ./bin/circle-hub token issue <用户名> --label "workstation" --raw

  # 重置控制台密码 / 停用成员
  ./bin/circle-hub user password-reset <用户名>
  ./bin/circle-hub user disable <用户名>
  ```

### 3. 建团队、拉成员并按团队分配能力

从控制台 `/console/teams` 建好团队、加入成员，或通过 CLI 一次完成：

```bash
# 1) 建团队；后面的命令用团队的名字指代它（也接受团队编号）
./bin/circle-hub team create 研发一组
./bin/circle-hub team list

# 2) 把成员加进团队（同一成员可加入多个团队）
./bin/circle-hub team add <团队名> <用户名>
./bin/circle-hub team show <团队名>
```

> **控制台与 CLI 实测说明**：
> - 管理操作结果页现已把 `usr_…`、`tm_…`、`exe_…`、`res_…` 等内部编号脱敏替换为可读名称；
> - 进入 `/console/teams/<团队ID>`（或 `/console/team/<团队ID>`）后，页面下方提供 **`批量分配工作流`** 多选卡片，可一次勾选多个工作流分配给该团队，列表中也可单行直接「分配 / 撤回」工作流或撤回团队业务系统连接；
> - 欲从控制台核对某成员最终实际拿到的工作流、连接与环境预览，点击 `/console/team/<成员>` 的 **按这个成员的视角看**（`/console/me?user=<id>`）；
> - 在运行 Hub 的主机上使用管理员操作令牌时，只读 CLI 命令（如 `resource list --as <成员>`）会被拒绝（有令牌时只按令牌所属账户读取）；`team list` 只显示名字，查看绑定明细用 `team show <团队名>`；命令里要写团队的地方都可以写名字，有重名的团队时到控制台操作。

> **给新成员一次配齐一项工作**：一项工作往往要用到几个工作流（脑图编译至少要 `test-bed`、`recompose`、`case-compile`，再加上部署里与它们配套的复核和裁定工作流），少分一个，成员要做到那一步才被告知缺它。把这些工作流都分配给同一个团队，新成员加入这个团队就全有了，不必逐个分给个人；撤回某个人的个人分配不影响他经团队得到的工作流。工作流依赖的通用技能（`pack.json` 的 `dependencies`；`case-compile` 的是 `mindmap-format`、`workbook-format`、`case-fidelity`、`failure-attribution`）随工作流的发布装上：发布工作流的现行版本时，Hub 把依赖里已发布而从没安装过的通用技能装上，输出里逐个写明；装不上的写明原因和要执行的 `pack install`，还没发布的点名，先发布它再把这个版本重新发布一次；以后发布更高的版本，已安装的技能随之换到新版本（决定 204）。不是任何工作流的依赖、只给成员单独用的技能（例如判断方式选 Plumb 时本机要有的 `plumb`），第一次发布后仍要 `pack install` 精确版本，否则成员在客户端装不上。成员一侧还需要的 Plumb 地址、模型名和密钥，或者 Jev 密钥，由管理员发放，见[成员手册](member-guide.md)的「开始之前」。`case-compile` 还内嵌几个通用技能的客户端模块（`pack.json` 的 `embeds` 逐个写明技能、版本和模块：`mindmap-format`、`run-tools`、`runner-workbook`、`command-tools`、`judge-tools`、`case-fidelity`、`failure-attribution`），这些版本要先在这个 Hub 上发布，并且各自是在用的版本（即最后发布的那个），否则发布 `case-compile` 被拒（`embeds.skill_missing`，写明缺哪一个）；把它们放在一个目录里用 `pack publish <目录>` 一次发布时，Hub 按依赖顺序发布，不用自己排顺序。成员不用安装 `jev-judge`，选 Jev 时只要有客户端密钥 `JEV_API_KEY`：Jev 的客户端是 `judge-tools` 的模块，随 `case-compile` 内嵌；`jev-judge` 技能的命令行工具即使装了，客户端的守卫也不放行。选 Jev 的编译会把原始用例的步骤、写出的命令和手册片段发到 TypeSafe（所有者 2026-11-23 定，只限编译的命令核验和场景保真审计）；Jev 密钥是成员自己的客户端密钥，Hub 不保存也不使用它。

随后按团队需求分别分配能力（成员具体怎么使用见[成员手册](member-guide.md)）：

| 能力类别 | 分配/启用做法（控制台 + CLI） | 当前限制与说明 |
|---|---|---|
| **工作流（`workflow`）** | 控制台 `/console/teams/<团队ID>` 支持 **`批量分配工作流`**，工作流详情页 `/console/workflows/<工作流ID>` 与发布结果页支持「分配给团队」；或 CLI：<br>`./bin/circle-hub pack assign <工作流ID> --team=<团队名>`<br>（也可直接分给个人：`pack assign <用户名> <工作流ID>`） | 例如 `test-bed`、`case-compile`、`case-compile-criterion-review` 等；不传 `@版本号`，成员自动看到在架版本；控制台工作流详情页「使用范围」现已直接显示 `团队 <名>` |
| **通用技能（`skill`）** | 发布结果页可点 **立即安装**，或进入 `/console/skills/<技能ID>` 在「安装这个版本」卡片点 **安装** /「卸载通用技能」卡片点 **卸载**；也可主机 CLI：<br>`./bin/circle-hub pack install <技能ID>@<版本>` | 第一次要 `install` 精确版本才生效；已经安装的技能，发布更高的版本时安装随之换到新版本（决定 204）。**当前仍不支持按团队分配，一经安装对全站所有成员可见**（如格式化等通用技能无团队隔离） |
| **业务系统连接（`system`）** | 控制台 `/console/operations/system` 接入时选「使用对象：某个团队 / 全体 / 先不分配」，或在 `/console/teams/<团队ID>` 分配/撤回团队连接；或 CLI 先 `./bin/circle-hub secret set --name …` 再执行：<br>`./bin/circle-hub resource add … --team=<团队名>`<br>`./bin/circle-hub resource assign <资源ID> (--team=<团队名> \| --all)` | 保存前都会当场做一次只读可达性与至多一次登录检查（允许公用或个人账号，登录失败绝不重试；连不上、密码错、未放行明文 HTTP 直接报错并拒绝保存）。新建连接默认先不分配；**防坑提醒**：若连接已分给**全体**（`--all`），再追加分配给某团队**不会产生隔离效果**（未加入该团队的成员照样可见可用），且控制台当前**尚无「撤回全体（`--all`）」表单**，团队页仅能撤回单个团队授权，撤回 `--all` 仍须在主机执行 `./bin/circle-hub resource unassign <资源ID> --all` |
| **产品知识库（`product`）** | 发布结果页可点 **启用** 并跳转 `/console/operations/knowledge` 导入，或从 `/console/knowledge/products` 点开对应产品（`/console/workflows/<产品ID>`）点 **启用产品知识来源 / 停用产品知识来源**；也可主机 CLI：<br>`./bin/circle-hub pack activate <产品ID>`<br>`./bin/circle-hub knowledge sync --product <产品ID>` | 产品包 `activate` 对**整个 Hub 生效**（不支持按团队隔离）；必须先启用后才会出现在知识导入页面的产品下拉里 |
| **自动化测试环境（`executor` / `bed`）** | 控制台 `/console/connections?tab=environments` 已提供上传 `bed-topology`（`doc-put`）、上传新增执行器（`executor-add`）及按目标分组分配（`executor-assign`）表单；普通变量 `var set`、修改/停用执行器、租约前缀 `lease register` 与干净基线 `bed baseline record` 见下节主机 CLI 步骤 | **测试环境的分配只决定成员的「我能做的事」和能力投影列出哪些测试环境，不按环境分配限制或授予预订权**：谁能预订和上机按工作流的分配和预订规则判断——**已获分配 `test-bed` 工作流的成员均可按既有租约归属与基线/就绪核对规则预订任何可用测试环境**（不能靠环境分配控制权限） |

---

## 二、加一个技能、工作流、测试环境

本节面向「我要新增一套工作流或技能或新接入一台测试环境上线给团队用」的场景；如果你是要修改仓库里已有工作流或技能的文字/规则并升级版本，请同步对照[改一个工作流或技能怎么做](edit-pack.md)。

### 1. 新增一个通用技能（`skill`）或工作流（`workflow`）

#### 第一步：准备包目录与校验清单

1. **目录与必须文件**：
   - **通用技能（`skill`）**：至少含合法的 `pack.json`（`schema: "pack@1"`、`kind: "skill"`、`id`、`version`、`title`、`description`、`files`）与 `SKILL.md` 及对应声明文件；
   - **工作流（`workflow`）**：含 `pack.json`（`kind: "workflow"`）、`workflow.json`、`requirements.json`、`checks.json`、`slots.schema.json`、`SKILL.md`、`functions/`、`samples/{positive,negative}/` 等（且 `files` 列齐所有运行期文件及其精确 SHA-256 与字节数）。
2. **若在仓库内新增或修改包**，用仓库工具刷写并自检清单：
   ```bash
   node tools/prepare-packs.ts packs/<类型>/<包ID>
   node --test "packs/<类型>/<包ID>/**/*.test.ts"
   ```

#### 第二步：通过网页控制台上传发布（或本机 CLI 发布）

- **方式 A — 网页控制台上传 `.zip`**：
  1. 打压缩包：两种打包方式均可——把 `pack.json` 与文件直接放在 `.zip` 根目录，**或者**把整个包文件夹直接压成只含一个顶层目录的 `.zip`（macOS Finder「压缩」与 `zip -r` 默认格式，`unpackZip` 会自动剥离顶层目录并忽略 `__MACOSX`）；**禁止**加密 zip、ZIP64 与符号链接。
  2. 打开 `/console/operations/pack?kind=skill`（或 `?kind=workflow`），选择 `.zip` 上传，点击 **上传并校验**（试校验，暂存 30 分钟且仅提交人可见）。
  3. 试校验显示样例与结构全部通过后，点击页面下方 **发布** 按钮完成入库。
- **方式 B — 运行 Hub 的主机直接 `--stage` 发布**：
  ```bash
  ./bin/circle-hub pack publish <包目录> --stage --dry-run
  ./bin/circle-hub pack publish <包目录> --stage
  ```
  > 务必带 `--stage`（若包目录里留有 `README.md`、`*.test.ts` 或打包脚本，不带 `--stage` 会因目录有清单未列出的文件而被拒绝）。

#### 第三步：切记完成「发布后生效动作」（仅 `publish` 不会自动可用）

在网页控制台 `/console/operations/pack` 点击发布后，**结果页现已直接提供对应的后续动作表单/入口**（也可以稍后到包详情页或主机 CLI 执行）：

- **通用技能（`skill`）→ 必须安装精确版本**：发布结果页直接提供 **立即安装** 按钮，或在 `/console/skills/<技能ID>` 的「安装这个版本」卡片点击 **安装**（需要下线时同页在「卸载通用技能」卡片点击 **卸载**）；主机 CLI 等价命令：
  ```bash
  ./bin/circle-hub pack install <技能ID>@<版本>
  ```
- **工作流（`workflow`）→ 首次须分配给团队；升版就是发布新版本，并核对执行器 `proof.warrant_id`**：发布结果页直接提供 **分配给团队** 下拉表单，也可到 `/console/workflows/<工作流ID>` 分配，或在 `/console/teams/<团队ID>` 批量勾选多个工作流；主机 CLI 等价命令：
  ```bash
  # 首次上线分给团队（之后升新小版不用重复 assign，已获权团队自动可见新版）
  ./bin/circle-hub pack assign <工作流ID> --team=<团队名>
  ```

  升版不用另做什么：发布新版本就换版，同一时间只有最后发布的版本供新运行使用，旧版本不再能按名字取到，已有的运行照常可看、可结束；没有退役命令，团队包的控制台页上也没有退役按钮。团队包的所有者是最后发布它的人：有发布权的启用管理员可以在任何团队包上发布新版本并成为所有者，其他有发布权的成员只能更新自己的包；要把包交给另一位启用的成员，执行 `./bin/circle-hub pack transfer <工作流ID> <用户> [--reason=<理由>]`。
  > **升版必查（核验函数身份与执行器同步）**：若新版工作流更改了版本号（如 `case-compile` 从 `3.19.1` 升到 `3.20.1`），Hub 产出的核验事实主张携带 `warrant.id = "<包ID>.<检查ID>@<版本号>"`（例如 `case-compile.workbook_verified@3.20.1`），自动上机放行阶段会严格比对「核验函数身份等于执行器指定身份」（`hub/dispatch/proof.ts`）。若执行器定义里的 `proof.warrant_id` 仍钉在旧版本上，成员脚本合并后会被放行门禁直接拦下；请同步到主机用 `./bin/circle-hub executor update <exe_…> <新定义.json>` 更新对应执行器（如约束了生成器也一并更新 `effects` 条件）。`pack publish` 发布工作流后会逐个列出仍指定别的版本的启用执行器（写明是哪个测试环境）和该改成的身份，`executor list` 也会列出；因此被拒的上机验证，管理员读到的答复写明执行器指定的版本、这次核验所用的版本和要执行的命令，成员读到的写哪一侧落后、该找谁。
- **产品知识库（`product`）→ 先启用再导入知识**：发布结果页提供 **启用** 按钮与 **去导入公共知识** 链接（`/console/operations/knowledge`），从 `/console/knowledge/products` 进入产品详情页（`/console/workflows/<产品ID>`）也提供 **启用产品知识来源 / 停用产品知识来源** 按钮。
- **业务系统适配器（`system`）→ 接入实例**：发布结果页提供 **立即接入** 按钮，直接带 `system_pack` 参数跳转到 `/console/operations/system`。发布的是现行版本时，用旧版本接入的启用中的资源随之换到新版本（先用它已有的地址和密钥做一次连接验证，每个资源一行）；**有启用中的资源没换成时，发布已经完成，但命令的退出码是 1**，按那一行写的命令处理（改正原因后执行 `./bin/circle-hub resource update <资源> --system-pack <包>@<版本>`）；在这些资源换成以前，经它们的读取都会失败。停用的资源不随发布换，也不算没换成：要继续用它，先执行 `resource update <资源> --system-pack <包>@<版本>`（停用的资源也能改，和别的更新一样先做一次连接验证，改完仍是停用的），再执行 `resource enable <资源>`。直接对停用的、版本已被换掉的资源执行 `resource enable` 会被拒绝，答复里写着先更新、再启用。
- 完成后可用控制台对应列表页或 `./bin/circle-hub pack list` 核对状态（已发布 / 已安装 / 已退役）与使用范围。

### 2. 新增一个自动化测试环境

> **成员自己登记的环境不走这一节。** 装好的 Hub 自带自动化环境管理组件（入口 `/components/automation-platform/mcp`，管理员不用做任何事）：成员的 Circle 用 Hub 的地址连上 Hub，就能用自己的令牌登记自己搭的环境、分享给同事或团队、预订和释放，谁占着以租约表为准，与 `test-bed` 工作流共用同一批设备租约；管理员在控制台「连接」页的「业务系统」页签能看到这个组件（只读，不用填地址和账号）。下面这些步骤（清单、执行器、租约前缀主人、干净基线）是给 `test-bed`、`bed-install` 和上机验证用的：派发上机需要执行器，Hub 自己没有读写设备的通道，所以环境登记在组件里不等于可以上机验证。别处另外运行的自动化环境管理实例，才用 `circle-hub resource add automation-platform` 接入（见 hub-doc 的说明）。
>
> **让成员登记的环境能上机验证（管理员一次性的工作）。** 成员登记环境时写的 `gateway_endpoint` 只用来说他指的是哪个验证程序：Hub 不会把任何凭据发到成员写的地址，只绑定管理员登记过的验证程序。验证程序是一份停用的、不带设备的执行器登记：用 `circle-hub executor add` 登记，写 `enabled: false`、`resources: []`、`manifest_sha256: null`，地址、凭据引用、`input_documents`（先用 `doc put` 发布运行规则和运行环境配置两份文档）、探针和条件与能派发的执行器一样写全。成员的环境写了这个地址，Hub 就替他做出这一套环境自己的执行器、清单文档（`member-bed-<环境名>`）和两份文档的副本（`member-<槽位>-<环境名>`），记在第一个在职管理员名下、备注写明成员，并把这个执行器分配给他；一个验证程序只绑一套环境，所以每套要上机验证的环境要有各自的验证程序，各登记在不同的地址。没有登记过的地址，环境照样登记成功，回答会写明现在还不能上机验证、缺什么、该谁来补；这样的环境也能分享，只是被分享的人不能经 `test-bed` 工作流预订它，也不能用它编译。`circle-hub lease list` 末尾会列出登记人从没有被分配到覆盖他前缀的执行器的登记，请核对是否该登记。以 `member-` 开头的命名文档是 Hub 为成员的环境做的，不要手工改。 Hub 为成员环境写的清单文档（`member-bed-<环境名>`）和程序文档副本，只有能用这套环境的账户和管理员能读；别的成员把它写成自己运行的输入会被拒绝。

自动化测试环境由「命名清单文档 `bed-topology` + 命名密钥/普通变量 + 执行器 `executor` + 租约前缀 + 干净基线」共同组成。在当前基线上：**上传环境清单、上传新增执行器、上传整份定义更新或停用既有执行器、只改执行器的输入槽文档、下载执行器的定义、设置命名密钥以及分配执行器，都已可直接通过网页控制台完成，无需登录 Hub 主机**；而普通变量（`var set`）、登记租约前缀主人、录制干净基线与解除冻结仍须通过主机 CLI 执行（或按详情页命令指引复制执行）。注：全套准备流程（不含仅预览的环境分配、重复试错及 `grant-publish`）共约十余项逻辑动作，完成后只要成员已被分配 `test-bed` 工作流即可发起预订（无需也不能以环境分配放权）。

#### 第一步：上传并登记测试环境清单（`doc:doc:bed-topology`）

在 `<清单.json>` 中按 `test-bed-manifest@1` 格式写好该环境（参考仓库 `packs/workflow/test-bed/examples/bed-topology.json`，使用 `192.0.2.0/24` 文档网段或实机可核对网段）：包含环境 `name`、`devices[]`（每台设备的 `name`、`type`、网口地址 `ipv4`/`ipv6`）、`services[]` 与保留段 `reserved[]`（不要靠清单声明的 `installed` 当现行构建，实机构建由探针观察得出）。

- **方式 A — 网页控制台上传（无需上主机）**：打开 `/console/connections?tab=environments`，在 **登记或更新环境清单** 卡片保持文档名为 `bed-topology`，选择本地 `<清单.json>` 点击 **登记清单**（表单会先经已有上传入口转为原件引用后交给命令桥，不在服务器落地临时文件，也不要求填写主机路径）。
- **方式 B — 主机 CLI**：
  ```bash
  ./bin/circle-hub doc put bed-topology <清单.json>
  ./bin/circle-hub doc list
  ```

更新一份已经登记的清单时，仍然用上面的命令（控制台的登记清单表单执行的是同一条命令）。清单换了修订之后，`doc put` 会逐个列出登记着上一个修订、仍然启用的执行器；`./bin/circle-hub executor list` 也会列出登记着旧修订的执行器和现行修订的摘要。按提示把执行器引用的清单摘要变量改成现行修订（`var set`），清单摘要直接写在定义里的用 `executor update` 重新登记。没有更新时，用现行清单核验的运行在那台执行器上不会开始上机验证，答复里写的是“请管理员按清单的现行修订重新登记执行器”。

#### 第二步：写入执行器引用的命名密钥与普通变量

如果执行器定义 JSON 里使用了 `${secret:<大写密钥名>}` 或 `${var:<变量名>}`，先写入：

- **命名密钥（控制台或主机 CLI）**：可在 `/console/settings`「凭据」页签下方的 **设置凭据** 卡片填写（内容仅进密钥库，不进命令参数与页面），或在主机上经标准输入喂入：
  ```bash
  # 密文通过标准输入喂入，不写进命令行参数
  printf '%s\n' '<合成口令>' | ./bin/circle-hub secret set --name <大写密钥名> --reason "register test environment"
  ```
- **普通变量（主机 CLI）**：如果执行器引用了普通变量（如绑定清单 SHA-256），控制台暂不直接配置变量值，请在主机 CLI 执行：
  ```bash
  printf '%s\n' '<值>' | ./bin/circle-hub var set <变量名> --text --not-secret --reason "bind manifest"
  ```

#### 第三步：上传登记执行器（及按目标分配）

准备好执行器定义 JSON（参照仓库 `hub/dispatch/testing/` 夹具写法：声明目标网关地址、写操作开关、只读版本探针、基线探针、前提认证证据、以及对齐当前工作流版本的 `proof.warrant_id` 等；若网关采用 `https://` 端点必须同时配置固定 CA 证书——新版 `7c5f72c6+` 校验失败时已会指出 `/endpoint`、`/ca` 等具体字段路径并附 CLI 用法，如在更早基线上未带路径则逐项核对）：

脑图编译使用的执行器在定义里填写 `input_documents`，按槽位登记命名文档的字面名字。例如 `{"contract":"rules-a","profile":"profile-a"}`。先发布声明这些输入槽的工作流版本和两份命名文档，再用下列登记命令或 `circle-hub executor update` 更新现有登记。设备清单仍由 `manifest_sha256` 指定。预订绑定的清单必须对应这个摘要；每个测试环境使用自己的登记。规则和配置文档按同名重新发布后，新开的编译使用新修订，已开运行保留原修订。

- **方式 A — 网页控制台首次上传新增（无需上主机）**：在 `/console/connections?tab=environments` 的 **登记测试环境执行器** 卡片上传 `<执行器定义.json>` 并点击 **登记执行器**。页面下方会按环境 `target` 分组展示已登记执行器（**注意**：每组下方的「分配所选」表单可把同组多个执行器分给同一团队或账户；**分配只决定成员的「我能做的事」列出哪些测试环境，成员能否预订和上机按工作流的分配和预订规则判断**）。
  > **防坑警告（控制台重填会新增第二个同名执行器！）**：控制台的「登记测试环境执行器」卡片是**新增（`add`）**而不是覆盖更新。如果对已有环境在控制台再上传一次，会在该环境下面**多出第二个同名执行器记录**，而原执行器保持不变！登记错了或需要改定义（例如换 `endpoint`/`ca`、修变量引用），请直接上主机用下面的 `executor update`（并按需用 `executor disable` 停掉多余记录）；升版后只要同步 `proof.warrant_id` 或输入槽文档名，用下面的 `executor warrant`、`executor documents`，不必备整份定义文件。
- **方式 B — 主机 CLI 登记与后续更新/停用（改定义只能走这里）**：
  ```bash
  ./bin/circle-hub executor add <执行器定义.json> --name=<管理员明确指定的执行器名字>
  ./bin/circle-hub executor list
  ```
  确认输出里 `启用 1`、`具备派发登记 1` 且无缺失变量/密钥（同时留意同一 `target` 下没有误建重复记录）。需要修改已有执行器定义或停用执行器时，在主机执行 `./bin/circle-hub executor update <exe_…> <新定义.json>` 或 `./bin/circle-hub executor disable <exe_…>`；控制台 `/console/connections?environment=<exe_…>` 的运行环境详情有「更新」（上传整份定义）和「停用」，执行的是同一条命令。

**只改登记里的一处，不用整份定义文件**（升版后核验函数或输入槽文档名没跟上时用）：

```bash
./bin/circle-hub executor show <exe_…> [--json]
./bin/circle-hub executor documents <exe_…> <槽位>=<文档名> [<槽位>=<文档名> …] [--remove=<槽位> …]
./bin/circle-hub executor warrant <exe_…> <核验函数@版本>
```

- `show` 读出登记着的定义：不带 `--json` 列出核对用的几项（测试环境、工作流、指定的核验函数、输入槽文档、凭据引用）；带 `--json` 给整份定义，可以存成文件，改过后用 `executor update` 登记。读出来的是存着的原文：凭据只是 `${secret:名字}`、普通变量只是 `${var:名字}` 的引用，没有密钥的值，也不是解析后的定义。
- `documents` 只改定义里的 `/input_documents`：写出的槽位登记或改成这个文档名，没写的槽位不动，`--remove` 去掉一个槽位；`warrant` 只改 `/proof/warrant_id`。两条命令都读出现在的定义、改这一处、按 `executor update` 的同样检查核对后写入，定义的其余部分不变；写入只在定义还是读出的那一份时成立，读出以后有人改过（例如一次发布刚改了指定的核验函数）就拒绝，重做即可。内容没有变时只说“没有改”，什么也不写。
- **先改核验函数，再改输入槽文档**：输入槽按执行器指定的核验函数所属的那个工作流版本核对；它指着的版本已被新版本换掉时，`documents` 会答“未找到：没有已发布的工作流 …”，先用 `warrant` 改成现行版本，再用 `documents` 登记（发布工作流时写“登记没有改”的那一行就是这个顺序）。指定的核验函数不是 `<工作流>.<检查>@<版本>` 的写法时，`warrant` 照写，并提示发布时它不会随版本更新。
- 控制台里同样的事：运行环境详情列出登记着的输入槽文档和指定的核验函数；**更新输入槽文档**表单每行写 `槽位=文档名`，另一栏每行写要去掉的槽位，执行的就是 `executor documents`；**下载定义**给出 `executor show --json` 的内容（文件，不含密钥的值）。

#### 第四步：在主机登记租约前缀主人（按需指定强释与归属）

若该环境归指定责任人管理归属与强制释放权，控制台环境页目前未单独挂出该表，请在运行 Hub 的主机执行：

```bash
./bin/circle-hub lease register bed/<环境名>/ --owner <责任人用户名> --reason "initial bed registration"
./bin/circle-hub lease list --prefix bed/
```

#### 第五步：确认现场干净并在主机录制环境基线

确认物理测试环境与网关就绪且**设备上没有残余测试配置**后，在主机上为声明了基线探针的执行器录制干净基线（控制台当前同样未挂出单独基线表单）：

```bash
./bin/circle-hub bed baseline record <exe_…> --probe <探针id> --reason "clean baseline verified"
```

> 漏录基线或密钥/清单变量对不上时，成员在预订或脚本合并触发自动上机阶段会被拦下；若之前残留占用导致状态在 `/console/connections?tab=environments` 显示「已冻结」，可在环境详情里点开 **确认已恢复…** / **处置派发结果…** 命令指引对话框，并在现场核清恢复设备后到主机执行 `./bin/circle-hub bed hold clear <exe_…> --reason "<理由>"` 或 `job dispose`。

---

## 三、升级和降级

Hub 当前明确区分「**同一数据库结构基线内的部署切换 / 回退**」与「**跨不兼容基线（`needsRebuild`）的重建**」两条路线。操作前务必先确认新旧版本的[兼容矩阵](compatibility.md)与变更日志是否涉及结构变更。

> **重要现状诚实说明（`wp/codex/integration` 收口基线）**：
> - **已合入的平滑退场能力**：服务端关停时会在关闭预算（`closeTimeoutMs` 默认 `10` 秒 + `closeGraceMs` 默认 `15` 秒）内等待已受理的 MCP 请求和运行资料响应完整发送，会主动关闭装配持有的租约连接池（实测等待进行中的 `start_run` 答完共用 `5.2` 秒即退出），并在关停期间对尚未进入入场流程的新请求返回 **`HTTP 503` 与 `Retry-After`**；
> - **仍未改变的边界**：不宣称进程被任意强杀后或真实测试设备状态能跨重启自动恢复；在进程真正退出的短暂 `ECONNREFUSED` 切换窗口内，仅 `case-compile 3.19.2+`（`recompose 1.2.4+`）本地工具对读类调用与明确未执行的 `503` 会自动退避最多 `60` 秒，更早版本或跨超最大等待窗口的调用仍需重跑；**本版维持数据库基线 1（未启用 `upgrade-production` / M2 自动升级），涉及数据库结构变化的版本不支持跨版原地升级或降级**，仍走 `/console/rebuild`（`needsRebuild`）与 `reset` 重建规程。请尽量在无活跃长时上机写入前安排切换。

### 1. 先核清当前实例的部署方式，再选升级命令

**重要前置事实（来自实机切换核查）**：`./bin/circle-hub deploy` 与 `./bin/circle-hub rollback` **只适用于由平台命令本身部署管理、且使用平台用户级服务单元的单机实例**：
- 若用 `./bin/circle-hub status` 查得「`当前发布：没有`」且数据根下 `releases/` 为空（例如实例是通过手写系统级 systemd 单元指定外部发布目录部署的），**不要直接运行 `circle-hub deploy`**：`deploy` 会将其当成全新首次部署，尝试在同一系统账户下另建固定名字的用户级单元（`io.github.circle-platforms.circle-hub`）去争抢同一端口并执行全库备份；同时同一操作系统账户只能托管一个平台管理单元（且平台生成单元的 Node 堆内存上限为 8 GB，手写大内存单元不可直接盲替）。
- 平台的 `rollback` 也是按 `deploy` 留下的**升级前备份**还原数据并切回旧版，**不是**「保持升级后数据不动直接装回上一版程序」，无 `deploy` 历史记录时会直接拒绝。

#### 停写前核查在途运行与作业（所有部署方式必做）

```bash
./bin/circle-hub run list
./bin/circle-hub lease list
./bin/circle-hub job list --executor <exe_…>
```

如果有未终态或处于 `unknown` 的上机作业，先等其结束或通过 `job status <摘要>` / `job dispose <摘要> …` 处置闭环（或按需核对远端网关作业）；通知成员暂缓新开需要长时派发的上机编译。

#### 路线 A：平台命令托管的单机实例（支持平台：macOS / Linux）

使用发行版 `install.sh` / `circle-hub deploy` 建立的单机部署，按平台流程重复执行新版安装/部署即进入标准升级：流程会停服务 → 在停机窗口做 pre-deploy 备份 → 切换 `current` → 迁移并拉起服务，若迁移或 `/healthz` 失败自动回滚。

#### 路线 B：系统级 systemd 单元 + 独立发布目录的同结构切换（无数据库迁移时）

1. 先核对新旧版本[兼容矩阵](compatibility.md)确认**无结构迁移 / 不涉及 `needsRebuild`**，保留原有服务单元文件文本副本、数据目录、数据库与密钥库均不动；
2. 停止服务（`systemctl stop <服务单元>`；新版本会在 `closeTimeoutMs` 默认 `10` 秒 + `closeGraceMs` 默认 `15` 秒窗口内等在途请求答完并主动释放数据库连接池——实测等进行中的 `start_run` 仅耗时 `5.2` 秒即退出；**注**：旧版 `9d842b79` 曾出现的约 30 秒停机并非等待在途请求，而是 `pg.Pool` 空闲超时 `idleTimeoutMillis: 30_000` 未关闭所致）；
3. 确认环境变量不含 `CIRCLE_HUB_TOKEN`，将单元内 `WorkingDirectory` 与 `ExecStart` 指向新版本发布目录（若该版带包内迁移可先核对状态/`--migrate-only`）；
4. 执行 `systemctl daemon-reload && systemctl start <服务单元>`。

#### 升级后核验清单与成员侧预期

```bash
curl -sS http://127.0.0.1:7420/healthz
./bin/circle-hub status
./bin/circle-hub pack list
./bin/circle-hub executor list
./bin/circle-hub records verify --shape
```

- **升级后核对旧记录能读成现行形状**（通用模型第 97 版起；决定 206）：`records verify --shape`（可加 `--kind <run|submission|validation_result|claim|action|result_summary>` 只核一类，`--vault` 同时核密钥库）把升级前写下的记录经 Hub 读记录的同一道边界逐类读一遍——旧记录在这里换算成现行写法，存下的字节和摘要不动——再按现行形状核对，按类别报「读取、换算、已是现行、拒绝」各多少条（同一类里按其他格式保存的记录不在核对范围，另报一个数；存储列出来却读不出的记录算拒绝），并点名最先几条被拒绝的记录（记录编号、摘要、原因）。只读：不写任何记录，不输出正文。有拒绝时退出码非零：被拒绝的记录同时有两套用词，或带着一个旧值而记录里没有写明换成哪个现行值（Hub 不猜），读它的操作也会被拒绝；按列出的编号从备份恢复，或把摘要交给维护者补换算规则，修好后重跑，通过以前不要放行。升级前发布的任务包版本不换算：带检查函数的（它的函数还用旧词答）用它开运行或向它的运行提交时被拒绝并点名包版本，要把这个包的新版本载入；只用核心解释器的旧包照常能用。

- 确认 `/healthz` 返回的 `release` 与目标提交/版本一致；若改动了工作流或通用技能版本，执行 `pack publish --stage`。发布把后面两步带上（决定 204）：已安装的通用技能换到新版本；工作流的新版本发布后，启用中的执行器指定的核验函数（`proof.warrant_id`，例如 `case-compile.workbook_verified@<新版本>`）随之改到新版本，输出里逐台写明“指定的核验函数由 … 改为 …”。**输出里写“登记没有改”的执行器要管理员处理**：新版本没有它指定的检查，或者新版本要求登记的输入槽文档名（`/input_documents`）它没有登记；按那一行写的命令补齐（`executor warrant` 改指定的核验函数，`executor documents` 登记输入槽文档名，不用整份定义文件；先改核验函数，再改输入槽文档），用 `executor list` 核对。`executor list` 随时列出仍指着旧版本的执行器。
- **服务停机与重启期间影响预期**：在服务进入关闭阶段到重新拉起期间，Hub 会在关闭预算内等待已受理请求与正在传输的运行资料响应发完，未入场的新请求会收到 `HTTP 503` 与 `Retry-After`；进程真正切换的 `ECONNREFUSED` 短暂窗口内，`case-compile 3.19.2+` / `recompose 1.2.4+` 本地工具对读类调用与明确未执行的 `503` 会自动退避最多 `60` 秒，更早版本仍会报错须等服务恢复后重跑。服务拉起后首轮读取会短暂变慢，随后恢复正常；**成员已持有的访问令牌全部有效、已连接的 Circle 会话无需重新登录或重新连接（仅内存中的控制台网页登录会话会被清空，网页端需重新登录）**。

### 2. 同结构降级 / 回退边界

- **由平台 `deploy` 管理的实例**：按升级前 `pre-deploy` 备份恢复到上一版后，再检查 `/healthz`、`./bin/circle-hub records verify`（核对记录摘要）及 `--vault`（核对密库加解密）。
- **手写系统单元在不改数据结构的前提下原地回退**：
  1. **不能在数据库结构已发生变化的情况下直接拿旧版程序读写新库**；若两版数据库结构完全兼容（例如回退两版仅界面或文字差异），停写并停服务后将单元的 `WorkingDirectory` 与 `ExecStart` 改回上一版发布目录、`daemon-reload` 并重启即可（不动库与密钥库，也不用 `rollback` 覆盖新产生的数据）；
  2. 若回退目标是旧数据库快照且期间已有新增写入：先用 `run list`、`job list` 与 `original list` 对账切分，确认要丢弃增量恢复旧备份还是保留现有库继续往前修，切忌把两套时间线混成双写；
  3. 仅依赖恢复旧数据库备份时，同时核对 `keys/` 与 `vault/` 是否改动、在旧备份时刻之后新发布的工作流或技能是否仍存在于对象存储。

### 3. 若遇不兼容变更进入「需要重建（`needsRebuild`）」

如果新版本改变了数据库结构或基线版本，启动时会进入只读的「需要重建」提示页（`/console/rebuild`）。此时不要强行降级或手改数据库表，按[重置和重建](reset.md)执行标准路线：

- **同一基线保留配置重装**：`./bin/circle-hub reset --scope <history|knowledge|packs|all> --keep-config`（导出受保护快照并在新库恢复；注意 `--scope` 必填，见[reset.md 说明](reset.md#每个范围清掉什么、留下什么)）；
- **跨不兼容基线正式三步恢复**：
  1. `./bin/circle-hub reset --scope all`（保留 `keys/` 与 `vault/` 不删）
  2. `./bin/circle-hub init-admin <管理员> --password-stdin`（原子替换失效操作令牌文件）
  3. `./bin/circle-hub apply <部署定义.json>`，然后按 [reset.md — 重建之后要补登记的东西（F1–F13）](reset.md#重建之后要补登记的东西) 逐项补写 `doc put`、历史证据原件、`bed baseline record` 并重发成员客户端邀请。

---

## 四、机器人（`bot-runtime`）配置、备份、清理与配额边界

- **管理命令与配置槽位（`circle-hub bot`）**：提供十个子命令——`set`、`disable`、`test`、`identity-set`、`identity-remove`、`identity-unbind <用户> [--issuer]`、`channel-set`、`channel-remove`、`channel-start`、`channel-stop`。执行 `bot set` 或 `bot disable` 保存或停用机器人模型配置时，Hub 会自动清除历史遗留的 `personal-bot.reviewer` 槽位。
- **机器人接口不看 OAuth 范围，只看管理员有没有对这个成员启用机器人**（模型第 95 版取消了原来的 `scope=bot` 同意框）：授权确认页没有机器人的选项，客户端申请的 `bot` 范围被忽略（令牌响应里写 `"scope": ""`），两份 OAuth 元数据也不再公布 `scopes_supported`。`POST /api/bot/v1` 与 `GET`/`PUT /api/bot/v1/files/<sha256>` 接受成员本人的任何访问令牌，直连的和 OAuth 登录签出的一样；这个成员没有被启用时（本部署没有配置并启用机器人模型，或 Bot 使用范围是「仅已启用成员可用」而没有启用他：`circle-hub bot member-enable <用户>`，或在「Bot 管理」页启用）答 `503`（`BOT_DISABLED`），不影响 `/mcp` 与 `/local-tools/*`；控制台登录凭证仍被拒为 `403`（`BOT_CLIENT_FORBIDDEN`）。旧版本签出、带 `bot` 范围的令牌照旧可用，控制台 `/console/team?tab=clients` 与 `/console/connections` 仍把它们标为「允许使用机器人」，管理员按既有撤销按钮一键收回并同步终止其全部入口。
- **管理员扫码登录的开关**：绑定了外部身份的管理员账号默认不能用扫码登录控制台，扫码后得到 `403` 和「无权限：这个部署没有开启管理员账号的扫码登录。请使用账号和密码登录。」；普通成员不受影响，管理员仍然可以绑定本人的外部身份，用于私聊通道。要允许，在「设置 › 机器人 › 扫码登录应用」勾选「允许管理员账号用扫码登录控制台」后保存（保存时要重新填登录应用密钥），或在 `circle-hub bot identity-set` 的 JSON 里写 `"adminLogin": true`；不写和写 `false` 都是不允许（决定 194）。关掉开关不会结束已经用扫码打开的管理员会话，它们照常在 12 小时内过期；要立刻结束，重置该管理员的密码。
- **运行目录自动建权（`0700`）**：`<数据目录>/bot-runtime` 会在服务启动或首次使用时以权限 `0700` 自动创建；发送密钥或文件传输前会通过 `lstat` 核对路径非符号链接、为目录、权限 `0700` 且属主为当前服务账户（不符时以 `503 BOT_UPSTREAM_UNAVAILABLE` 拒绝）。
- **标准备份与恢复边界（`backup` / `restore`）**：`circle-hub backup` 与 `circle-hub restore` 仅覆盖数据库、`objects/`、`vault/` 与 `config/`，**不包含** `<数据目录>/bot-runtime`（含机器人私聊附件 `bot-runtime/files/<sha256(userId)>`、通道入站暂存 `bot-runtime/channel-staging` 与运行套接字）。执行 `backup` / `restore` 时终端会明确打印该提示。后果如下：`vault/` 会备份并恢复模型、登录应用和私聊通道的加密配置，但已上传的机器人私聊附件不会随备份恢复，如需跨机迁移或长期留存请另行归档 `<数据目录>/bot-runtime/files`，否则恢复后需重新上传；此外，恢复备份后 Hub 服务启动（`listen`）时会自动向正在运行的 `circle remote-bot` 宿主发送恢复后的机器人配置通知，使宿主改用恢复出来的配置并覆盖其内存中可能更高的 `configVersion`。
- **成员删除与外部身份清理（`user delete`）**：删除前检查会统计待删成员在 `bot-runtime/files` 与 `bot-runtime/channel-staging` 中的 `bot_files` 数量与字节数（不影响既有的 `member-deletion@1` 计数与模式兼容性）；执行完成删除时，Hub 会清理该成员在 `<数据目录>/bot-runtime/files/<sha256(userId)>` 与 `<数据目录>/bot-runtime/channel-staging/<sha256(userId)>` 下的目录，并在同一事务内解除该成员的全部外部身份绑定（写入带密钥 HMAC 摘要的 `member-external-identity@1` 记录，`reason: "deleted"`）。
- **重置清理边界（`reset`）**：以 `--scope all` 或 `--scope config`（且未传 `--keep-config`）清空成员账户时，会在重启成功后清理 `<数据目录>/bot-runtime/files` 与 `channel-staging`（若重建中止，恢复流程可从 `set-aside` 阶段目录还原这两个目录），同时保留 `keys/` 与 `vault/`；仅清理 `history`、`knowledge`、`packs` 或使用 `--keep-config` 时保留 `bot-runtime/`（详见 [reset.md](reset.md)）。
- **机器人私聊附件配额与 30 天清理**：单次文件上传上限 **`100 MiB`**，单成员在 `bot-runtime/files` 中累计至多保留 **`256 份`** 或总容量 **`512 MiB`**，文件保留期限 **`30 天`**。Hub 在每次上传或暂存提升前，以及服务启动和每小时的定时清扫任务中都会执行 30 天过期清理（同时对残留 `.part` 与 `channel-staging` 临时文件按 `15` 分钟门槛清理）；过期清理后仍超出成员文件数或总容量配额时接口以 `BOT_QUOTA_EXCEEDED` 拒绝。

---

## 五、成员建的知识库：只给自己用，或者设成通用

成员用「知识库」工作流建的知识库，谁建谁维护。刚建好时只有维护人自己读得到、问得到；管理员也读不到里面的内容，只看得到有哪些、谁维护、来源是什么、谁能用。是否设成通用（大家按各自读产品的权限用），由管理员决定；维护人在定义里写的「通用」只是申请，不改变谁能用，页面和命令里会写明「维护人申请设成通用，等你决定」。

- **控制台**：打开「知识库」页，在「知识、记忆、原文、产品知识来源」那一排标签的最后，管理员会多一个 **成员建的知识库**（地址 `/console/knowledge/flows`，成员看不到这个标签，直接打开地址也像没有这个页面）。每个知识库一行：标题和标识、维护人、来源、谁能用，以及 **设成通用** 或 **改回只给维护人自己用** 按钮。按钮经命令通道运行下面的命令，页面上显示命令的答复。
- **命令行**（管理员令牌）：
  ```bash
  ./bin/circle-hub knowledge flows [--json]
  ./bin/circle-hub knowledge flow-set <知识库标识> <personal|public> [--reason <一行原因>]
  ```
  `personal` 是只给维护人自己用，`public` 是通用。每次决定追加一条记录，记着是谁、什么时候、什么理由；要收回就再设一次 `personal`。
- 设成通用以后，大家按各自读产品的权限读得到、问得到它，里面的内容也就公开了：设之前先和维护人确认。维护人的账户停用期间，他设成通用的知识库暂停给别人用，启用后恢复。

---

## 六、Hub 托管的组件：在控制台看，用命令列

装好的 Hub 会在自己的进程里托管一些通用组件（现在是「自动化环境管理」）。每个组件是一个标准 MCP 服务器，入口是 `/components/<组件编号>/mcp`，成员用自己的 Hub 令牌调用；成员的客户端连接这个 Hub 时自己加上这些入口，不用手填，也不用管理员配置。随 Hub 启动哪些组件由装配决定，管理员只能看，不能开关。

- **控制台**：管理员的导航里有「组件」（`/console/components`；成员的导航里没有，成员直接打开这个地址，得到和其他管理员页面一样的结果）。每个组件一块：名称、编号、入口地址（按正在用的地址写；成员连接 Hub 用的是哪个地址，入口就在哪个地址后面）、是否在服务。没有启动的组件也列出来，并写明原因记在管理员日志里：找带「第 N 个托管组件没有启动」的那一行，Hub 的其余部分照常服务。在服务的组件还列出三样：组件自己报告的几项数字（自动化环境管理报告已登记的环境数和现在被占用的环境数；读不到的显示未知，不显示 0）；它的工具，每个工具写着自己的说明，以及只读、会改动，还是要先问使用者；每个工具近 24 小时的调用次数和出错次数，来自调用日志，旁边的链接打开记录页上这个工具的调用。次数按工具名统计，同名的工具算在一起。没有托管组件的 Hub，这一页写「这个 Hub 没有托管组件」。「连接」页的「本 Hub 提供的组件」每个组件一行，链接到这一页。
- **命令行**（管理员令牌，只读）：
  ```bash
  ./bin/circle-hub component list [--json] [--as <管理员>]
  ```
  列出同样的内容，只是没有工具那一项：名称、编号、入口地址、是否在服务和组件自己报告的几项数字。这条命令是单独的进程，不托管任何组件：是否在服务，按配置里的监听地址问运行中的 Hub 的发现文档（`/.well-known/knowledge-sync`），问不到就写未知并说明为什么；组件自己报告的数字，是命令临时启动组件、读 Hub 的记录和租约得到的，不影响运行中的 Hub。
- **组件没有启动时**：看管理员日志里「第 N 个托管组件没有启动」那一行写的错误类别，修好原因再重启 Hub；控制台和命令都不能单独开关一个组件。

---

## 相关页面

- [十分钟上手](quickstart.md)：零起步初始化实验目录、系统接入与最小跑通
- [改一个工作流或技能怎么做](edit-pack.md)：包内版本号、摘要重算与内嵌技能联动
- [重置和重建](reset.md)：四作用域重置、三步恢复路径与重建后 F1–F13 补登清单
- [成员手册](member-guide.md)：普通成员如何登录、看权限、占测试环境与完成用例编译
