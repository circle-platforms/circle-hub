---
nav_order: 7
---

# 改一个工作流或技能怎么做

这篇说明写给维护工作流（`workflow`）与通用 skill（`skill`）的开发者：当你修改了一个包里的规范文档（如 `SKILL.md`）、检查规则或函数模块时，如何正确升版本号、刷新清单摘要、处理跨包 `embeds` 内嵌依赖并让 Hub 在线切换到新版。

---

## 两条必须先记住的规则

1. **已发布的版本号内容不可变**：一旦某个 `<包ID>@<版本>` 发布到 Hub，再次用同一版本号发布不同内容会被校验拒绝（`publish.version_reused`）；仓库检查 `.github/checks/pack-version.ts` 也会拦截“文件或清单摘要变了但包声明版本号没变”的提交。
2. **发布务必带 `--stage`**：包的源码目录通常包含 `README.md`、`*.test.ts`、`testing/`、`pack-files.ts` 等开发期文件，不带 `--stage` 直接发布源码目录会因为多出未列出文件而被拒绝。

---

## 一、先分清包的版本号维护方式

仓库里的任务包按清单维护方式分成两类（大多数顶层包走统一入口 `tools/prepare-packs.ts`；四段路径下的嵌套子包用各自 `api.ts`）：

| 维护方式 | 怎么一眼认出 | 改版本号改哪里 | 清单刷新与校验脚本 |
|---|---|---|---|
| **A 类：`pack-files.ts` 管理** | 包目录下存在 `pack-files.ts`（声明了包内文件清单与构建参数） | **改 `pack-files.ts` 里的 `version`**（不要只改 `pack.json`，工具会按 `pack-files.ts` 重写覆盖） | `node tools/prepare-packs.ts <包目录>`；检查：`node <包目录>/pack-files.ts --check` |
| **B 类：`pack.json` + `api.ts` 管理** | 目录里没有 `pack-files.ts`，而是 `api.ts` 调用打包辅助器 | **直接改 `pack.json` 里的 `"version"`** | 顶层包：`node tools/prepare-packs.ts <包目录>`；嵌套子包：`node <包目录>/api.ts sign`；检查：`node <包目录>/api.ts check` |

> **注意**：`tools/prepare-packs.ts` 只接受三段顶层路径 `packs/<类型>/<包ID>`（如 `packs/workflow/<工作流ID>` 或 `packs/skill/<技能ID>`）。如果包下存在四段路径的子包，直接运行子包目录下的 `api.ts sign` 与 `api.ts check`。

---

## 二、标准改包七步（以工作流 `sandbox-lease` 或通用 skill为例）

### 1. 修改目标文件

编辑要改的文档、规则或纯函数文件，例如 `packs/workflow/<工作流ID>/SKILL.md` 或 `functions/check.ts`。

### 2. 升版本号，并顺手搜包内是否写了旧版本号

- **A 类包**：把 `packs/workflow/<工作流ID>/pack-files.ts` 中的 `version` 升一位（遵守三段 SemVer，例如 `'1.3.2'` → `'1.3.3'`）。
- **B 类包**：把 `packs/<类型>/<包ID>/pack.json` 中的 `"version"` 升一位。
- **同步别处声明的版本号**：下一步的 `prepare-packs` 会自动更新同包测试里约定的版本字面量及快速开始示例引用的 `<包ID>@<版本>`；若包内的表文件、样例或自定义测试另行引用了旧版本号，用搜索检查一并更新。

### 3. 重算 `pack.json` 清单与 SHA-256 摘要

按路径层级运行刷新工具（或用 `--changed <基线提交>` 一次刷新相对某次提交改过的全部顶层包）：

```bash
# 顶层三段包（A 类 / B 类通用）
node tools/prepare-packs.ts packs/workflow/<工作流ID>
# 或：node tools/prepare-packs.ts packs/skill/<技能ID>
# 一次更新全部包的派生文件（内嵌副本、角色文件、字段表、清单）：
node tools/prepare-packs.ts --all
# 只检查、不改动，逐个点名哪一份没有跟着更新：
node tools/prepare-packs.ts --check

# 若属于四段路径嵌套子包，改用子包各自 api.ts sign：
# node packs/workflow/<工作流ID>/<子包名>/api.ts sign
```

### 4. 本地自检与跑包内测试

```bash
# A 类包检查清单新鲜度：
node packs/workflow/<工作流ID>/pack-files.ts --check
# B 类包检查清单新鲜度：
# node packs/<类型>/<包ID>/api.ts check

# 跑这个包自己的单元测试（确保正反样例均保持判别力）：
node --test "packs/workflow/<工作流ID>/**/*.test.ts"
```

### 5. 发布前试运行（`--dry-run`）与正式发布

先试运行看增量变更对比和发布样例自检结果（确认没有 `publish.version_reused` 报错，且变更文件符合预期）：

```bash
export CIRCLE_HUB_DATA_DIR=/tmp/ch-demo/d
./bin/circle-hub pack publish packs/workflow/<工作流ID> --stage --dry-run
```

确认无误后去掉 `--dry-run` 正式发布：

```bash
./bin/circle-hub pack publish packs/workflow/<工作流ID> --stage
```

### 6. 按包类型让新版生效

这一步各包类型不同，不要漏做：

| 改的是哪类包 | 发布后必须怎么做 |
|---|---|
| **工作流（`workflow`）** | 团队/用户分配绑定的是包 ID，新版本发布后已分配的用户新开运行时自动取最新版，无需重复执行 `pack assign`。同一个包同时只有最新发布版本供新运行使用（已开启的旧运行仍按其当时锁定摘要继续读取与完成）。 |
| **通用 skill（`skill`）** | 若该技能已在站点安装，发布更高版本会自动升级安装并在输出说明变更版本；若从未安装过，执行 `./bin/circle-hub pack install <技能ID>@<新版本>`。<br>如果该技能还被某个宿主工作流通过 `embeds` 静态内嵌，继续看下文**第三节**。 |
| **产品包（`product`）** | 若产品尚未启用，执行 `./bin/circle-hub pack activate <产品ID>`；若生产器或目录规则变更，按需执行 `./bin/circle-hub knowledge sync --product <产品ID>`。 |
| **系统包（`system`）** | 系统包发布新版后，需将已配置的连接器资源重绑到新版：`./bin/circle-hub resource update <资源ID或名字> --system-pack <系统包ID>`。 |

### 7. 验证上线结果

在服务端终端与客户端分别确认：

```bash
./bin/circle-hub pack list
```

确认新版状态为 `已发布`（旧版本不再列为活动版本）。在接入 Hub 的 MCP 客户端上调用 `list_task_packs`（可传入 `{"pack_id":"<包ID>"}`），确认返回的已是新版本号。

---

## 三、特例：修改被工作流 `embeds` 内嵌的通用 skill

为了保证沙箱内检查函数的依赖彻底自包含、运行零跨包动态解析，工作流可以通过 `pack.json` 中的 `"embeds"` 按**精确版本号**把某个通用 skill的纯函数模块内嵌拷贝进自身的 `functions/generated/skills/` 目录。

当你改动了被 `embeds` 引用的通用 skill（比如把 `packs/skill/runbook-format` 从 `1.0.1` 升到 `1.0.2`）时，请按以下顺序联动升级：

1. **先改技能并刷新技能清单**：
   改好技能源码与 `pack.json` 版本号后，运行：
   ```bash
   node tools/prepare-packs.ts packs/skill/runbook-format
   ```
   此时运行 `node tools/gen-contracts.ts --check` 会报错并列出哪些宿主工作流包的 `embeds` 还停留在旧版本。

2. **同步升级宿主工作流自身版本与 `embeds` 引用**：
   - 同时提升宿主工作流包（及其依赖此技能的子包）的自身版本号，并把 `"embeds"` 里的技能版本改到 `1.0.2`；
   - 若宿主包的样例或表文件里声明了宿主版本，一并同步。

3. **按“刷宿主清单 → 同步内嵌字节 → 重算宿主摘要”顺序执行**：
   `gen:contracts` 依据宿主清单里的 `embeds` 复制技能文件字节，因此按三步走：
   ```bash
   # 1) 让宿主 pack.json 先反映新的 embeds 与宿主版本号
   node tools/prepare-packs.ts packs/workflow/runbook-compile

   # 2) 按新 embeds 同步与校验内嵌技能源码字节
   npm run gen:contracts

   # 3) 若生成的内嵌文件有改动，重新刷新宿主清单文件摘要
   node tools/prepare-packs.ts packs/workflow/runbook-compile
   ```

4. **全量自检并按依赖顺序发布**：
   ```bash
   node tools/gen-contracts.ts --check
   node --test "packs/skill/runbook-format/**/*.test.ts" "packs/workflow/runbook-compile/**/*.test.ts"
   ```
   发布时把通用 skill与宿主工作流一并发布到 Hub（若放在同一 staging 目录批量 `pack publish`，Hub 会自动按依赖拓扑先发布技能再发布宿主工作流）。

---

## 相关页面

- 按 9 个核心组件理解任务包运行原理：[组件开发指南总览](components/README.md) · [2. 任务包体系](components/02-pack-system.md)
- 从零部署、建团队、配置连接与首次运行：[十分钟上手](quickstart.md)
