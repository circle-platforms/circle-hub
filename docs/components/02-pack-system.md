---
title: 2. 任务包体系
parent: 组件开发指南
nav_order: 2
---

# 2. 任务包体系（Workflow / Skill / Product / System）

> 核心源码入口：[`contracts/src/pack.ts`](https://github.com/circle-platforms/circle-hub/blob/main/contracts/src/pack.ts) · 打包与清单工具：[`tools/prepare-packs.ts`](https://github.com/circle-platforms/circle-hub/blob/main/tools/prepare-packs.ts) · 运行时包注册表：[`hub/runs/api.ts`](https://github.com/circle-platforms/circle-hub/blob/main/hub/runs/api.ts)

在 Hub 里，内核只提供通用抽象机制；所有面向业务的工作流程、复用工具、产品知识以及外部系统连接器，一律以**任务包（Pack）**的形式放在仓库 `packs/` 目录下版本化维护与发布。

---

## 一、内容的四个“家”与四类归属（C01 / C02）

开发新功能前，首先对照通用模型（[通用模型](../design/generic-model.md)）确认每份内容该放进核心还是任务包，以及放入哪一类包：

| 包类型 | 目录前缀 | 归属类（C02） | 放什么内容（C01） | 生效与分配方式 |
|---|---|---|---|---|
| **工作流包**（`workflow`） | `packs/workflow/<id>` | 工作流专用 | 场景入口、`workflow.json`、`requirements.json`、`slots.schema.json`、场景校验 `functions/*.ts`、客户端 `tools/*.ts` 与 `SKILL.md` | 管理员 `pack assign` 授权给指定成员或团队；**发布新版本后，新运行自动取最新版** |
| **通用 skill包**（`skill`） | `packs/skill/<id>` | 通用方法 | 可跨工作流复用的解析器、检查算法、本地格式化/校验工具（如 `xml-format`、`runbook-format`） | `pack publish` 后可用 `pack install <id>@<ver>` 启用；可被工作流通过 `embeds` **按精确版本号静态内嵌** |
| **产品包**（`product`） | `packs/product/<id>` | 产品专用知识 | 某产品线各版本的知识树生产器（命令行语法树、手册分段生产器、参数域与清洗规则） | 管理员 `pack activate <id>` 激活，随后执行 `knowledge sync --product <id>` 同步生成知识树根 |
| **系统包**（`system`） | `packs/system/<id>` | 外部系统适配器 | 对接外部系统的只读 HTTP 路由声明与响应投影函数（绝不包含主机地址与密钥） | 由管理员建资源（`resource add/update --system-pack <id>`）注入真实端点与 Vault 凭据引用 |

> **一条红线**：核心代码（`hub/*`）绝不命名任何产品包、业务命令或客户系统。若某段校验逻辑依赖某个特定产品的 CLI 语法或格式规约，它必须留在 `packs/product/*` 或 `packs/workflow/*` 里。

---

## 二、标准工作流包的目录结构

以贯穿示例中的 `packs/workflow/runbook-compile/` 为例，一个完整的编译型工作流包结构如下（真实包的清单由 `PACK_FILE_PATHS` 约束，禁止把未在 `pack.json` 列出的文件带入已发布包）：

```text
packs/workflow/runbook-compile/
├── pack.json                  # 包清单：id、kind、version、embeds、sha256 文件摘要表
├── SKILL.md                   # 发给客户端代理的运行指南与操作规程
├── workflow.json              # 输入槽位、参数定义、输出字段及运行策略（轮次、增量提交）
├── requirements.json          # 校验要求项清单（每项绑定 static/dynamic 检查函数或判断角色）
├── slots.schema.json          # submit_result 提交体 item.slots.plan 的严格 JSON Schema
├── functions/                 # 在 Hub 规则沙箱中执行的纯函数（Node 24 可擦除类型 TS）
│   ├── check-commands.ts      # default export pure check
│   ├── check-addresses.ts
│   └── generated/skills/      # 由 npm run gen:contracts 从 embeds 技能拷贝的只读内嵌代码
├── tools/                     # 随 local_tools 分发到客户端机器执行的本地校验与产物生成工具
│   ├── check-plan.ts          # 客户端离线自检（与 Hub 同函数核对）
│   └── generate-bundle.ts     # 依据已受理回执生成确定性产物 runbook.bundle.json
├── samples/                   # 正向与反向发布自检样例（发布时 Hub 会重跑验证判别力）
└── README.md                  # 仅开发期文档（不打包进 --stage 发布产物）
```

### 示例 `pack.json`（工作流与内嵌技能）

```json
{
  "schema": "pack@1",
  "id": "runbook-compile",
  "kind": "workflow",
  "version": "2.1.0",
  "title": "变更规程编译",
  "embeds": [
    {
      "pack": "runbook-format",
      "version": "1.0.2",
      "module": "functions/format.ts",
      "into": "functions/generated/skills/runbook-format/format.ts"
    }
  ],
  "local_tools": {
    "entry": "tools/",
    "runtime": "node>=24"
  },
  "files": {
    "SKILL.md": "<sha256>",
    "workflow.json": "<sha256>",
    "requirements.json": "<sha256>",
    "slots.schema.json": "<sha256>"
  }
}
```

---

## 三、开发、版本号升级与发布闭环

Hub 对包版本执行严格的**内容不可变约束**：同一个 `<pack_id>@<version>` 一旦发布过，用修改后的字节以原版本号重发会被立即拒绝（`publish.version_reused`）。

标准开发与迭代流程（更详尽的跨包内嵌升级步骤另见 [改一个工作流或技能怎么做](../edit-pack.md)）：

```bash
# 1. 升级版本号（必须用 3 段 SemVer，如 2.1.0 -> 2.1.1）并修改包内代码或规则
# 2. 刷新 pack.json 的文件摘要与签名
node tools/prepare-packs.ts packs/workflow/runbook-compile

# 3. 如果升级了被 embeds 内嵌的通用技能（如 runbook-format），
#    务必在宿主包更新 embeds 版本后执行契约与生成文件同步检查：
npm run gen:contracts
node tools/prepare-packs.ts packs/workflow/runbook-compile

# 4. 本地运行包单元测试（含发布样例正反判别力校验）
node --test "packs/workflow/runbook-compile/**/*.test.ts"

# 5. 发布前试运行（--stage 只打包 manifest 声明的运行文件，剔除 *.test.ts 与 README.md）
export CIRCLE_HUB_DATA_DIR=/tmp/ch-demo/d
./bin/circle-hub pack publish packs/workflow/runbook-compile --stage --dry-run

# 6. 正式发布并按包类型生效
./bin/circle-hub pack publish packs/workflow/runbook-compile --stage
# 若是第一次发布工作流，需授权成员或团队使用：
./bin/circle-hub pack assign runbook-compile --team platform-ops
```

> **为什么发布时强制验证 `samples/`？**  
> Hub 的任务包注册表在收到 `pack publish` 时，会在服务端规则沙箱里自动重跑每个 `blocking` 检查声明的正/反样例。只有“正向样例全 `pass`、反向样例至少命中对应拒绝码”的包才会进入 `已发布` 状态，防止带着无效规则或退化正则的新版本上线。

---

**下一章**：[3. 运行引擎与状态机](03-runs-and-state.md) —— 如何声明 `workflow.json`、`requirements.json`、四值终态、多阶段 `predecessor` 串联及异构模型独立盲审。
