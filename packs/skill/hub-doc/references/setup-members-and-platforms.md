# 用户、团队、权限与业务系统接入指南

本文档对应 `hub-doc` 中关于**Hub 账号管理、团队授权边界、业务系统接入与只读测试**的操作步骤与参数参考。所有命令行均以服务端管理员工具 `circle-hub` 为准，网页控制台“管理操作”写入同一命令通道。

---

## 一、初始化管理员与添加用户

### 1. 初始化第一位管理员

尚未建管理员前，可任选以下一种方式初始化（缺省用户名 `admin`）：

- **命令行（运行 Hub 的主机）**：
  ```sh
  circle-hub init-admin [<用户名>] [--password-stdin]
  ```
  - 会同时把管理员操作令牌写入私有密钥目录（不在终端显示），并生成初始密码（仅显示一次，首次登录必须修改）。
  - 也可在已有操作权限后用 `circle-hub user create <名字> --role admin` 创建其他管理员。
- **网页控制台**：先运行 `circle-hub setup-code` 取得 24 小时有效、仅使用一次的设置码，在 `/console/setup` 完成首位管理员创建。

### 2. 添加用户与两种连接方式

| 入口 | 操作步骤 | 说明与时效 |
| --- | --- | --- |
| 网页控制台（`/console/operations/member`） | 填“用户名”、选“角色”（普通用户 `user` / 管理员 `admin`）、选“连接方式”、可选填“令牌标签”，提交“添加用户” | 初始密码仅在结果页显示一次，首次密码登录必须修改 |
| CLI 建账号（推荐标准 MCP 客户端） | `circle-hub user create <名字>` | 命令打印初始密码，仅显示这一次；用户在客户端发起 MCP 连接时，在浏览器中用用户名和初始密码登录，修改密码后用新密码重新登录，再确认连接（使用设备码的客户端先输入设备码） |
| CLI 建账号 + 访问令牌（无标准授权确认的客户端） | `circle-hub user create <名字>`，再执行 `circle-hub token issue <用户> [--label <标签>] [--raw]` | 令牌仅显示这一次；撤销用 `circle-hub token revoke <令牌编号>`，列出用 `circle-hub token list [<用户>]` |

### 3. 账号日常维护命令

- 列出账号：`circle-hub user list [--json]`（JSON 不含密码摘要或令牌）
- 停用与恢复账号：运行 `circle-hub user disable <用户>` / `circle-hub user enable <用户>`（停用立即生效）
- 改名与改角色：运行 `circle-hub user rename <用户> <新名字>` / `circle-hub user set-role <用户> <user|admin>`
- 初始登录凭据重置：运行 `circle-hub user password-reset <用户>`（立即使原有控制台会话失效，仅显示一次新初始凭据）
- 删除账号：`circle-hub user delete <用户编号> [--dry-run] [--json]`（先 `--dry-run` 检查清理范围，再按确认命令永久删除）

---

## 二、团队、权限边界与资源分配

### 1. `admin` 与 `user` 权限差异

- **管理员（`admin`）**：可管理用户、团队、业务系统接入、工作流/包发布与密钥；**默认有权读取所有已启用且未停用的共享业务系统资源**，无需逐个资源再分配。
- **普通用户（`user`）**：不能发布包、不能修改业务系统或密钥配置；只能看到并使用已分配给自己或所在团队（或 `--all` 全体用户）的工作流和业务系统。
- **执行环境与工作流边界**：共享业务系统资源虽对管理员默认可读，但工作流包授权及**执行环境/执行器（`executor`）**的派发权限仍按显式授权规则检查。
- **公共空间与团队的区别**：界面上称 Hub 级共享知识空间为“公共空间”（内部标识 `team`）；管理员创建的“团队”仅用于工作流、业务系统与执行器分配，当前不为单个团队单设独立知识空间。

### 2. 团队与分配命令

```sh
# 团队管理
circle-hub team create <名字>
circle-hub team add <团队名或ID> <账户名或ID>
circle-hub team remove <团队名或ID> <账户名或ID>
circle-hub team list
circle-hub team show <团队名或ID>

# 分配工作流与业务系统资源
circle-hub pack assign <用户> <工作流>
circle-hub pack assign <工作流> --team=<团队名或ID>
circle-hub resource assign <资源ID> (--team=<团队名或ID> | --all)
circle-hub resource unassign <资源ID> (--team=<团队名或ID> | --all)
```

---

## 三、接入并测试业务系统

### 1. 通用规则与安全限制

1. **只读接入**：Hub 对业务系统只通过白名单 `GET`/只读路由读取，绝不修改外部系统数据。
2. **凭据不落明文配置**：敏感凭据必须通过 `circle-hub secret set --name <密钥名>`（或网页表单中的“凭据名称/凭据内容”）写入密钥库；页面、模型和日志中只出现密钥名称。
3. **明文 HTTP 须显式允许**：若某个角色地址采用 `http://`，命令行必须附加 `--allow-plaintext <角色>`，网页则在“允许明文 http 的角色”中填写该角色名。
4. **当场验证与禁止登录重试**：
   - 保存接入（`resource add` 或网页“接入”）前，Hub 会**当场用真实目标做一次只读可达性与最多一次登录检查**，失败则报错并拒绝保存，**绝不自动重试失败登录**（防止触发外部账号锁定）。
   - 网页 `/console/operations/system` 提供**“尝试连接”**按钮，只试读接口并记录结果，不保存配置与凭据。
   - 若因登录失败停止，需先确认外部系统账户已解锁，再用 `circle-hub secret set --name <密钥名>` 修正凭据，并执行 `circle-hub resource reset-login <资源>`（或网页“清除这组凭据的失败记录”）。

### 2. 仓库现有业务系统接入参考表

| 系统包 ID | 中文名称 | `--origin` 角色名 | 认证方式与 `--credential` 项 | 关键 `settings` 说明 | 读取前缀 |
| --- | --- | --- | --- | --- | --- |
| `plm` | PLM 查询服务 | `plm-oauth`、`plm-api` | `login_token`：`username`（明文）、`password`（标准输入传**明文密码**，命令行加 `--digest <密钥名>=sha512_base64` 由 Hub 存摘要；**勿手工预散列为 `Base64(SHA-512)` 避免二次摘要**） | 可选 `build_story_field`、`bug_fix_field`、`bug_fix_actions`（须按真实返回字段核实后填，勿猜默认名） | `plm:bug`、`plm:bugs`、`plm:bug-list`、`plm:story`、`plm:stories`、`plm:products`、`plm:builds` |
| `agile-platform` | 敏捷测试平台 | `agile-oauth`、`agile-api` | `login_token`：`username`（明文）、`password`（标准输入传**明文密码**，加 `--digest <密钥名>=sha512_base64`） | `roots`（配置的根目录列表，取前 10 个枚举目录） | `agile:tree`、`agile:mindmap`、`agile:case`、`agile:search` |
| `openkm` | 文档库（OpenKM） | `openkm`（WebDAV 根，OpenKM 是 `/OpenKM/webdav/okm:root`） | `static_header`（原始 Authorization 头）：`authorization` | `folders`（`openkm:file` 只能读的目录，例如 `["DEV_DOCS","QA_DOCS"]`）、`spec_folders`（建议显式配置可读规格目录数组）、`qa_folder` | `openkm:file`（原件按字节保存，DOCX 由 `docx-format` 解析）、`openkm:spec-search`、`openkm:qa-search`、`openkm:spec-list` |
| `manual-store` | 手册库 | `manual-store` | `none`（匿名只读，无凭据） | `folders`、`spec_folders`、`cli_folder`、`app_folder`、`qa_folder`、`cli_file`、`app_file` | `manual:file`、`manual:cli`、`manual:app`、`manual:spec-search`、`manual:qa-search`、`manual:spec-list` |
| `svn` | SVN 只读仓库 | `svn` | `static_header`（原始 Authorization 头）：`authorization` | **必填** `repository_path`（服务器 `href` 中仓库根的绝对路径，如 `/synthetic-repository`，不含协议或主机） | `svn:directory`、`svn:file`、`svn:directory-at` |
| `build-site` | 构建站 | `build-site` | `none`（匿名明文 HTTP，内网 `http://` 需配 `--allow-plaintext build-site`） | 可选 `index_page`（默认 `index.html`） | `buildsite:listing`、`buildsite:file` |
| `wecom-robot` | 企业微信智能机器人 | `wecom-api` | `static_header`（Bearer 头）：`access_token` | 回调与外发由执行器/bot 宿主另外配置 | `wecom:user`、`wecom:chat` |
| `version-server` | 版本服务器（只读构建源） | `version-server` | `static_header`（Bearer 头）：`access_token` | 无额外 `settings`，仅走 GET 只读 XML 目录与构件字节下载（投射验证 `sha256` 与 `size_bytes`）；支持 `/version/index.xml` 无参探活 | `versionserver:catalog`、`versionserver:artifact` |
| `automation-platform` | 自动化平台管理（第 5 个通用平台，只用于接**别处另外运行的实例**；这个 Hub 自带的组件不用接，见 `references/automation-platform-guide.md` 第七节） | `automation-api` | `static_header`（Bearer 头）：`access_token` | 实例提供只读状态路由；支持 `/automation/beds` 无参探活 | `automation:beds`、`automation:bed` |

`version-server` 与**外部**的 `automation-platform` 实例的 CLI 接入示例（同样适用 `--values`、`disable|enable`、`assign --team` 或 `--all`）。这个 Hub 自带的自动化环境管理组件不用这样接：它的 `bed/*` 工具在组件自己的 MCP 入口上，Circle 用 Hub 的地址连上 Hub 以后自动带上，其他 MCP 客户端把入口地址加成一个 MCP 服务器条目（见 `references/automation-platform-guide.md` 第七节）；下面第二条 `resource add automation-platform` 只在自动化环境管理服务是别处另外运行的实例时用：

```sh
printf '%s\n' '<version-server-bearer>' | circle-hub secret set --name VERSION_TOKEN --reason '接入版本服务器凭据'
printf '%s\n' '<automation-platform-bearer>' | circle-hub secret set --name AP_TOKEN --reason '接入自动化平台凭据'

circle-hub resource add version-server \
  --name 'VERSION-PROD' \
  --environment production \
  --origin version-server=https://192.0.2.25 \
  --credential access_token=VERSION_TOKEN \
  --all

circle-hub resource add automation-platform \
  --name 'AP-PROD' \
  --environment production \
  --origin automation-api=https://192.0.2.26 \
  --credential access_token=AP_TOKEN \
  --all
```

### 3. CLI 接入示例（`plm` 为例，地址使用文档示例网段）

```sh
# 1. 从标准输入写入明文凭据（--reason 必填；password 加 --digest 由 Hub 按包要求转为 sha512_base64 存入）
printf '%s\n' '<plm-account>' | circle-hub secret set --name PLM_USER --reason '接入 PLM 服务账号'
printf '%s\n' '<plm-password>' | circle-hub secret set --name PLM_CRED --digest PLM_CRED=sha512_base64 --reason '接入 PLM 服务密码'

# 2. 添加并当场验证 PLM 资源（--environment 取 test / shared / production 之一），分配给全体用户（或用 --team=<团队名或ID>）
circle-hub resource add plm \
  --name 'PLM-PROD' \
  --environment production \
  --origin plm-oauth=https://192.0.2.20 \
  --origin plm-api=https://192.0.2.21 \
  --credential username=PLM_USER \
  --credential password=PLM_CRED \
  --all
```

常用运维命令：`circle-hub resource list`、`circle-hub resource show <资源> [--values]`、`circle-hub resource update ...`、`circle-hub resource disable|enable <资源>`。

---

## 四、权限与连接失败排查分流

遇到业务系统读取失败时，严格按 Hub 返回说明区分责任方，不能把外部系统权限错误指派给 Hub 管理员：

| 现象或报错特征 | 真实原因归属 | 正确处理动作与责任人 |
| --- | --- | --- |
| 提示“还没有配置已启用的……资源” | Hub 侧尚未接入或未启用该系统 | 请 **Hub 管理员**通过 `resource add`（或网页 `/console/operations/system`）接入并启用 |
| 提示“当前账户尚未在 Hub 获分配使用业务系统……” | Hub 已接入资源，但未分配给当前用户或其团队 | 请 **Hub 管理员**执行 `circle-hub resource assign <资源ID> --team=<团队>` 或 `--all`（管理员自身默认可读已启用共享资源） |
| 提示“Hub 已允许读取业务系统……，但该外部系统对 Hub 所用账号拒绝访问（没有权限）” | **外部系统（HTTP 403）**拒绝了 Hub 使用的账号 | 请找**对应外部系统（如 PLM）维护者**为该服务账号开通目标对象读取权限，再原参数重试；不要让 Hub 管理员重复分配资源 |
| 提示凭据未设置 / 凭据被拒绝 / 登录已停止 | 凭据缺失、过期或失败次数达到保护上限 | 请 **Hub 管理员**检查外部账号未锁后，用 `circle-hub secret set` 重设凭据并执行 `circle-hub resource reset-login <资源>` |
