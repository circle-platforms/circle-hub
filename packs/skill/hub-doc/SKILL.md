---
name: hub-doc
description: Answer questions about adding Hub users, teams, and permissions, connecting and testing read-only business systems, configuring or using the automation test platform and test environments, building a test environment from scratch with device-gap evaluation, or authoring workflow, skill, and system packs; read the bundled reference files with get_nodes before answering and never fabricate details. Triggers on Chinese phrases like “怎么添加 Hub 用户”, “怎么接入业务系统”, “怎么搭建测试环境”, “自动化测试平台怎么用”, or “怎么开发工作流包”.
---

# Hub 通用文档 skill

本 skill 随 Hub 内置提供，解答“添加 Hub 用户与团队授权”“接入与测试业务系统”“配置与使用自动化测试平台”“测试环境从头搭建与差异评估”以及“自建工作流/skill 包与新增业务系统只读适配”通用问题。

## 必遵守规则：先查后答、不要编造

1. **必须先读再答**：回答前先调用 `list_task_packs`（`pack_id: "hub-doc"`）确认版本，再调用 `get_nodes`（例如 `{"pack":"hub-doc","file":"references/setup-members-and-platforms.md"}`）逐字读取对应参考文件，不能跳过查读直接凭借训练记忆回答。
2. **不要编造细节**：命令名、子命令参数、系统接入角色名、凭据项、声明字段、设备角色限制与配置键名，一律以参考文件实际写明的内容为准；不能猜测未出现在文档里的参数、端口、路径、硬件参数或私有地址。
3. **如实说明缺口与按需展开**：搭环境与开发指南应按用户追问的粒度逐步展开（问到多细就对照文档讲到多细）；若用户追问的具体步骤、字段、型号参数或功能在已读取的参考文件中**没有记载**，必须直接说明“随身文档未记载该项”，并说明现有文档覆盖到了哪一步，不能补写貌似合理的答案。
4. **示例地址占位**：文档中的所有网络示例使用文档保留网段（如 `192.0.2.20`、`192.0.2.0/26`、`2001:db8:1::/64`），实际接入与搭环境时须填写用户环境的真实地址，不可将示例地址直接写入配置。

## 参考文件导航（按需读取）

| 问题类型 | 要读取的文件（`get_nodes.file`） | 涵盖内容 |
| --- | --- | --- |
| 用户、团队与权限；业务系统接入与测试 | `references/setup-members-and-platforms.md` | 初始化管理员；创建用户；登录确认与访问令牌连接；团队创建与成员分配；`admin`/`user` 权限边界；`plm`、`agile-platform`、`openkm`、`manual-store`、`svn`、`build-site`、`wecom-robot`、`version-server`、`automation-platform` 接入步骤、凭据与连接试读；HTTP 403 与 Hub 未分配故障分流 |
| 自动化测试平台配置与环境使用 | `references/automation-platform-guide.md` | 管理员发布清单/档案与登记执行器；无环境时的三条去路；`test-bed` 搜索、自主选床、登记归属、`acquire`/`release`/`force_release` 规则；`bed-install` 装构建；共用分配、不动他人、禁止直连跑正式用例与设备报障找谁；**Hub 自带的自动化环境管理组件**（`/components/automation-platform/mcp`）在哪里、它的 `bed/*` 工具怎么到会话里（Circle 连上 Hub 后自动带上；其他 MCP 客户端把组件的地址加成一个 MCP 服务器条目）、谁能做什么（包括谁能强制释放） |
| 测试环境从头搭建与差异设备评估 | `references/env-build-guide.md` | 跳板机前置条件（系统与工具、内网全角色可达、有外网在线与无外网 `scp` 离线分支）；五类角色与接线规则（触发器-监听器与盲地址规避）；IP/子网/网关/保留段规划；少设备、异构型号或少许可时的逐条可编译性评估规程 |
| 自建工作流包与通用 skill 包开发、校验与发布 | `references/authoring-packs.md` | Agent Skills 目录与 `SKILL.md <= 500` 行规范；`pack@1`、`skill@1`、`workflow@1`、`requirements@1`、`checks@1`、`slots@1` 严格契约；五类调用错误文案；沙箱纯函数与 `SANDBOX_IMPORT_POLICY` 限制；组合包依赖闭环；单版本不可变与已下线版本隔离；`api.ts sign/check` 与 `circle-hub pack publish --dry-run` 校验上线全流程 |
| 新增 `system@1` 只读业务系统包与 MCP 资源适配 | `references/authoring-system-adapters.md` | `system@1` 角色拆分、只读路由白名单与参数/体封闭模式；`auth`（`none`/`static_header`/`login_token`）与 `D01 R[9]` 单次登录保护；`reads` 规划/投影与 `B02 R[11]` 响应敏感隔离；标准 MCP `resources/*` 与 HTTP `ETag`/`If-None-Match`/`If-Modified-Since`/304 条件检查；`D05 R[3]` 报错分流；最小 `system@1` 示例与“尝试连接（`06-2`）”试连上线全流程 |

## 核心边界速览

- **职责分离**：Hub 只做只读读取、规则检查、记录追溯与派发登记，不代调大模型、不修改业务系统数据，也不绕过检查下发设备执行。
- **团队与公共空间**：Hub 级共享知识空间界面称“公共空间”（内部标识 `team`）；管理员创建的“团队”用于工作流、业务系统与执行器的分配，目前不按单个团队另建独立知识空间。
- **业务系统只读与单次登录**：接入前 Hub 会当场做一次只读可达性与最多一次登录验证，失败绝不自动重试；普通用户仅能访问获分配给本人团队或全体用户的业务系统，管理员默认可读已启用共享业务系统资源。
- **测试环境**：预订不限时长、不设排队；`register` 不能对已有主人环境重试冒领；正式用例执行与裁定不要用终端工具直连设备，须经 Hub 检查后派发。
- **Hub 自带的自动化环境管理组件**：装好的 Hub 自己带着，管理员不用做任何事；它和 `test-bed` 用同一套设备租约，谁占着以租约为准，Hub 现在读不了也写不了设备。组件的 `bed/*` 工具不在 Hub 自己的 6 个工具里，而在组件自己的 MCP 入口上（`<Hub 地址>/components/automation-platform/mcp`）：Circle 连上 Hub 以后自动带上这个条目，其他 MCP 客户端要把这个地址再加成一个 MCP 服务器条目。环境绑定了管理员登记的验证程序时，预订就是用户自己的一次 `test-bed` 预订运行，分享就是执行器的分配（见 `references/automation-platform-guide.md`）。
