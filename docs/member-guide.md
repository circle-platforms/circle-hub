---
nav_order: 4
---

# 用户手册：登录、看能力、占用环境与运行工作流

本手册写给作为普通用户连接 Circle Hub 的开发者与协作者：如何完成账号改密与客户端授权登录、在控制台和 MCP 工具里查看当前授权能力、通过互斥租约占用共享运行环境，以及通过标准 MCP 六工具发起工作流与读取受理结果。

用户使用 Hub 只需要两样东西：**管理员分配给你的账户（用户名 + 一次性初始密码）**，以及 **Hub 连接地址**（客户端不支持浏览器 OAuth 登录时，另请管理员签发个人访问令牌）。日常操作全部经标准 MCP 协议与 Web 控制台完成，无需登录 Hub 宿主机服务器。

---

## 一、登录：控制台与 MCP 客户端

### 1. 首次登录网页控制台并修改初始密码

1. 在浏览器打开管理员提供的 Hub 控制台地址（本机实验示例为 `http://127.0.0.1:7420/console/login`；若部署启用了内置 HTTPS，则打开 `https://<Hub主机>/console/login`，并先按管理员提供的根证书步骤信任证书）。
2. 使用管理员提供的 **用户名** 与 **一次性初始密码** 登录。
3. 首次登录会强制跳转到修改密码页（`/console/password`），设置自己的登录密码（12 至 256 个字符）。**改密完成后当前登录会话会立刻作废并使初始密码失效**，使用新密码重新登录即可进入控制台。
4. “设置”的第一个标签是“个人”：可以填写姓名，团队页和侧边栏会把它显示在用户名旁边；管理员启用企业微信机器人或开通扫码登录以后，也在这里绑定企业微信：在企业微信里给机器人发一句话，它会回你一个 6 位绑定码，10 分钟内填在这里，点“绑定”；配了扫码登录的，也可以扫码。绑定以后可以在这里解除。

### 2. 在 Circle 中添加 MCP 服务器

1. 从 Hub 控制台“设置”的“我的客户端”标签（`/console/settings?tab=clients`）复制“连接新的客户端”卡片里的配置（地址协议与端口以部署方提供为准）。
2. 将配置写入客户端设置并在终端或面板重载（`/mcp reload`），保留 `placeholders` 供技能附带的本地检查工具自动展开使用：

```json
{
  "mcpServers": {
    "Hub": {
      "type": "http",
      "url": "https://hub.example.lan/mcp",
      "placeholders": { "url": "HUB_URL", "token": "HUB_TOKEN" }
    }
  }
}
```

#### 网页授权并确认连接

- 客户端发起连接后浏览器打开 Hub，按三步完成绑定：
  1. 若尚未登录控制台，先用你的**用户名和密码**登录；
  2. 到设备码页核对（或输入）客户端显示的**设备码**并点击 **继续**；
  3. 在授权确认页核对账号、客户端名称、设备码与访问范围后点击 **允许连接**，客户端即自动取得长期 MCP 连接凭证。
- **“我的机器人”权限独立控制**：能不能使用个人机器人页，只取决于管理员是否在控制台为你启用了个人机器人（未启用时访问机器人入口返回 `503` `BOT_DISABLED`，不影响 `/mcp` 与 `/local-tools/*` 正常使用）。
- **不支持标准 OAuth 授权的客户端兼容做法**：请管理员签发个人访问令牌并保存在受保护的客户端密钥变量 `CIRCLE_HUB_TOKEN`（请求头 `Bearer ${secret:CIRCLE_HUB_TOKEN}`）；切勿把明文令牌写入普通文件或 Git。

### 3. 在 Claude Code 等其他 MCP 客户端里连接

Hub 遵循通用 Streamable HTTP MCP 规范，任何标准 MCP 客户端都可接入：

- **HTTPS 与自签根证书**：若客户端强制要求 HTTPS OAuth（如 Claude Code），先向管理员索取根证书 `ca.crt` 并配置 `NODE_EXTRA_CA_CERTS`，然后运行客户端登录命令（如 `/mcp`）在浏览器完成授权。
- **Hub 提供的组件**：自动化环境管理的 `bed/*` 工具不在 `/mcp` 上，而在组件自己的入口 `<Hub 地址>/components/automation-platform/mcp`。Circle 连接 Hub 后自动带上；其他客户端把这个地址再加成一个 MCP 条目，登录方式与 Hub 的条目相同（控制台“连接新的客户端”卡片下方列着地址）。
- **本地工具分发**：当所运行的工作流声明了 `local_tools` 时，`start_run` 返回的回执中会附带给代理使用的短期令牌（`client_token`，默认 12 小时有效，可在控制台 `/console/settings` 自助吊销）以及二进制清单；客户端从 Hub `/local-tools/*` 拉取并逐一校验 SHA-256 摘要，无需额外手动传静态密码。

---

## 二、查看授权能力与控制台视图

### 1. 在网页控制台上看

- **用户能力总览 `/console/me`（“我能做的事”，推荐入口）**：一页查看你当前的账号、所属团队、已分配的工作流、全站已安装技能、授权使用的只读业务系统连接、可见测试环境占用与当前缺口提示；右上角的「接入客户端」到复制连接配置的地方。
- **所属团队 `/console/team`**：查看本人所属团队；用户无权修改其他团队或用户配置。
- **工作流与技能 `/console/workflows`、`/console/skills`**：列出分配给你的工作流以及可搭配使用的通用 skill。
- **会话 `/console/sessions`**：一次会话里客户端和 Hub 做了什么：创建了哪些任务、各走到哪一步，读了多少次知识、上传了哪些文件。客户端没有报会话编号时，同一次连接算一个会话。
- **任务 `/console/runs`**：你发起或共享给你的任务。列表只写走到哪一步（进行中、已交付……），结果在任务自己的页面上：每项检查和每个条目的结论，点一个条目在旁边看依据；“查看完整过程”有执行时间线、每次提交和调用日志。
- **知识库 `/console/knowledge`**：“公共空间”与个人空间里的知识、记忆和原文。
- **连接与测试环境 `/console/connections`**：用户可查看“客户端”（`?tab=clients`）和“测试环境”（`?tab=environments`）页签——在测试环境页签展示的是本地只读就绪状态与限制说明（不泄露系统凭据原文）。

### 2. 在 MCP 会话中通过只读工具检查

连上 Hub 后，直接让代理调用标准只读工具了解当前账号可用工作流（**不要**用 shell `curl $HUB_URL` 探测未展开变量，也不要在只查询状态时误开写状态运行）：

1. **查看可用包列表**：调用 `list_task_packs`（参数 `{}`），返回已分配工作流/技能清单（`pack: "<id>@<version>"`、`digest`、`inputs`、参数声明与 `local_tools` 安装信息）及同源 `member_capabilities` 能力投影。若 Hub 上存在尚未分配给你所在团队的包，回应会明确告知存在未分配包但保密名称；若直接对未分配工作流调用 `start_run`，会收到 `SOURCE_NOT_PERMITTED`。
2. **阅读工作流规程**：调用 `get_nodes`（参数 `{"pack": "<包ID>"}`）读取目标工作流的 `SKILL.md`、输入槽位要求与检查规则说明。

---

## 三、占用共享环境与安装本地工具

当工作流需要对共享的预发沙箱、设备池或测试基础设施进行独占访问时，用户必须先取得分布式互斥租约（由管理员配置的租约管理工作流如 `sandbox-lease` 统一受理；底层原理见 [8. 分布式租约与任务派发](components/08-leases-and-dispatch.md)）。

### 1. 探测环境实时观察与空闲状态

调用 `start_run`（只读查询动作）核对各共享环境的当前占用及探针实际观察到的软件版本：

```json
{
  "pack": "sandbox-lease",
  "inputs": { "inventory": { "external": "doc:doc:sandbox-topology" } },
  "parameters": { "action": "facts" }
}
```

- **构建版本以探针实时观察为准**，不轻信过期静态文本；
- **占用与持有人可见性**：对于未分配给你所属团队的环境，仅展示是否被占用；只有分配给本人或所属团队的环境才会显示持有者与起始时刻（UTC）。

### 2. 独占预订（`acquire`）与释放（`release`）

选中空闲环境后发起独占租约请求，并务必记住回执里的运行号 `<lease_run>`（形如 `run_…`）：

```json
{
  "pack": "sandbox-lease",
  "inputs": { "inventory": { "external": "doc:doc:sandbox-topology" } },
  "parameters": {
    "action": "acquire",
    "bed": "<环境名>",
    "need": {
      "devices": [{ "type": "gateway", "count": 1 }]
    }
  }
}
```

- 租约从 `acquire` 开始持续持有，**直到你通过同一谱系（`predecessor: "<lease_run>"`）显式执行 `release` 释放为止**。所有依赖该环境的编译或执行运行都应通过 `predecessor` 挂在同一租约链下。
- 如果订到一份尚未登记执行器或缺少基线的环境，立即执行 `release` 释放并联系管理员在控制台补齐配置。
- 任务全部结束并取回终态后，显式释放租约供其他用户复用：

```json
{
  "pack": "sandbox-lease",
  "predecessor": "<lease_run>",
  "inputs": { "inventory": { "external": "doc:doc:sandbox-topology" } },
  "parameters": { "action": "release", "booking": "<lease_run>" }
}
```

> **重要提醒**：只有资源登记主人可带原话理由发起 `force_release`；若远端仍有未终态作业，本地中断会话或强释不会自动停掉远端作业，请先等作业终态或由管理员通过 `circle-hub job status` / `job dispose` 处置。

### 3. 本地工具校验（`local_tools`）

支持自动安装的 MCP 宿主在连接或刷新 Hub 工具时会按 `list_task_packs` 提供的 SHA-256 自动同步工作流随附工具；若需要手动安装或校验摘要完整性，可运行：

```bash
circle-hub local-tools install <包ID>@<版本> --digest <包摘要> --into <本地技能目录>
circle-hub local-tools verify <本地技能目录> --digest <包摘要>
```

---

## 四、发起工作流运行与查看回执

<a id="compile-judge-setup"></a>

### 开始之前：用例编译的判断服务

本工作流默认使用 Plumb。由获授权的服务管理员提供网关地址和可用的 API 密钥。Circle 客户端支持保存和更换已有密钥。

1. 在 Circle 输入 `/variables PLUMB_URL=https://plumb.example.invalid`，把示例地址替换为管理员提供的 HTTPS 地址。
2. 输入 `/secrets PLUMB_API_KEY`，在随后出现的遮蔽输入卡中填入已获授权的密钥。不要把密钥直接写入命令或对话正文。
3. 如果服务使用私有 CA，由管理员提供相应的 PEM 证书文件。在当前 Circle 数据目录的 `settings.json` 中把该 PEM 文件路径追加到 `trust_cert_files` 列表，保留已有配置，然后重新启动 Circle，使信任证书传递给它启动的本地工具。服务证书仍须与实际网关地址匹配。

用例编译使用内嵌的判断客户端。发起编译时检查 Plumb 的地址及密钥是否已经配置，实际判断调用时核对服务响应。密钥或证书被拒绝时，编译保留已有计划和判断步骤；更新配置后可以从同一工作目录重新启动。Hub 不保存或使用用户的 Plumb 密钥，也没有为用户签发 Plumb 密钥的入口。

如果您明确选择 Jev，在 Circle 输入 `/secrets JEV_API_KEY` 保存已有密钥。使用 Jev 的命令核验与场景保真审计可能向 TypeSafe 发送用例步骤、编写的命令和手册片段，模型判断未经确认。选择 `model` 时仅做命令树的程序核验及独立场景保真审核。判断方式由启动参数确定，后续编译沿用该选择。

在通用 MCP 客户端中发起一次完整的编译或核验运行，通常按以下四步循环推进：

1. **上传原件（`upload_file`）**：把本地输入文件上传为不可变的 `src:<sha256>` 引用（Hub 自动做凭据扫描与确定性格式识别），或直接绑定工作流允许的 `external` 只读连接器数据源。
2. **开启运行（`start_run`）**：指定 `pack`、`inputs`（如 `subject`）与可选 `predecessor` / `parameters`。Hub 立即锁定知识树版本根、冻结合约文档并返回待处理条目列表、检查要求项（`requirements`）与输入约束简报。
3. **试探引用与提交结果（`resolve_reference` → `submit_result`）**：代理先读取锁定的 `tree:` 节点并构造合规结果，提交前可用 `resolve_reference` 做只读预览核对；准备就绪后通过 `submit_result` 提交 `model_identity` 与各条目结构化结果。Hub 在边界沙箱重算全部确定性函数与 `quote@1` 引文，返回：
   - **受理回执（`rec:<sha256>`）** 与交付分区（`accepted` / `rejected` / `quarantined` / `pending`）；
   - 每个条目的逐项终态（`pass` / `fail` / `inconc` / `error`，缺失输入诚实保持 `inconc`）；
   - 剩余修复轮次（`rounds`）及可读的指针定位报错。
4. **读取记录与控制台复核**：需要提取完整核验结果（如 `validation@1` 回执与绑定清单）生成本地交付产物时，调用 `get_nodes` 读取 `rec:` 引用（如遇分页，按末尾续读提示读完），也可随时在 Web 控制台 `/console/runs` 回看完整运行详情与追踪耗时。

---

## 相关页面

- 从零搭建与首次运行：[十分钟上手](quickstart.md)
- 按平台组件开发工作流、沙箱检查规则与托管扩展组件：[组件开发指南](components/README.md)
- 请管理员协助分配团队权限、安装技能、登记环境或处理异常冻结：[管理员手册](admin-guide.md)