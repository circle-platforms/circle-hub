# 自建工作流包与通用技能包开发指南（`05-6`）

本文档面向需要在 Hub 上开发、校验、发布和更新 **工作流包（`workflow`）** 与 **通用技能包（`skill`）** 的作者与管理员。所有命令以 `circle-hub` CLI 与包目录工具为准；所有声明文件均为严格闭集结构（未声明字段会被发布校验直接拒绝）。

---

## 一、四类包与 Agent Skills 目录规范

### 1. 四种包归属（`kind`）

| `kind` | 目录约定 | 必需文件（`REQUIRED_FILES`） | 典型用途 |
| --- | --- | --- | --- |
| `workflow` | `packs/workflow/<id>/` | `workflow.json`、`requirements.json`、`checks.json`、`slots.schema.json`、`SKILL.md` | 业务任务流水线、条目投射、核对规则与门禁交付 |
| `skill` | `packs/skill/<id>/` | `skill.json`、`SKILL.md` | 通用格式解析器、可内嵌复用函数与通用操作文档指南 |
| `product` | `packs/product/<id>/` | `product.json` | 特定产品线知识目录同步配方、构建选择与生产器 |
| `system` | `packs/system/<id>/` | `system.json` | 外部业务系统只读适配器（详见 `references/authoring-system-adapters.md`） |

### 2. Agent Skills 目录与 `SKILL.md <= 500` 行规则

1. **合法路径范围（`PackPath`）**：仅允许顶层必需声明文件以及单层规范目录（如 `references/`、`scripts/`、`tools/`、`functions/`、`tables/`、`policies/`、`samples/positive/`、`samples/negative/` 等）；分段名不可包含 `..`、前导点或空白，单个包内文件列表须写入 `pack.json`。`README.md`、`api.ts`、`testing/` 与 `*.test.ts` 属于开发辅助文件，不收入 `pack.json` 的 `files`。
2. **`SKILL.md` Frontmatter 与长度上限**：
   - 文件开头必须有标准 YAML frontmatter，声明精确匹配的 `name: <包ID>`。`description` 是给模型的，写英文，说明何时使用；`pack.json` 的 `title` 和 `description` 是成员在控制台看到的，仍写中文：
     ```md
     ---
     name: my-pack
     description: Use this skill to verify that an automated test preserves the original steps and expected results.
     ---
     ```
   - `description` 是给模型的一句清楚的英文，点明要做的事和对象。可以写成 “Use this skill to verify that an automated test preserves the original steps and expected results.” 优先把这件事说完，不必并成一个很长的从句。最长 1024 个字符。不要求它含「时使用」「用于」或「内嵌使用」。
   - 整个 `SKILL.md` **严格不超过 `500` 行**（推荐 `100`~`300` 行）：入口只保留目的、红线、参考索引与关键流程，复杂字段说明、参数表与操作细节拆入单层 `references/<主题>.md`，按需用 `get_nodes` 逐篇读取。

---

## 二、核心清单与声明契约

### 1. `pack.json`（`pack@1`）

```json
{
  "schema": "pack@1",
  "id": "example-workflow",
  "version": "1.0.0",
  "kind": "workflow",
  "title": "示例核对工作流",
  "description": "面向特定审查场景的工作流包说明",
  "dependencies": [],
  "embeds": [],
  "files": [
    { "path": "SKILL.md", "sha256": "<64位小写hex>", "size": 512 }
  ]
}
```

- `id` 与 `version` 组成 `<id>@<version>`：语义版本号**禁止前导零**（如 `01.0.0` 非法），引用总长不可超过 Hub 限制。
- `files` 必须按 `path` 字典序升序列出包内所有非测试合法包文件，**绝不能把 `pack.json` 自身列进 `files`**；实际维护时用包自带工具自动重算，勿手改摘要。
- 若使用通用技能模块或声明技能依赖：可声明 `dependencies`（要求目标通用技能已发布）与 `embeds`（列出内嵌的通用技能模块名及版本，发布时会核对内嵌字节与对应技能版本一致性）。

### 2. `skill.json`（`skill@1`）

- 必填 `schema: "skill@1"` 与 `parsers` 数组（无解析器时写 `[]`）。
- 每个 parser 声明 `parser`（如 `"my-fmt@1"`，整数主版本不可重复）、`media_types`、`limits`（`maxBytes`/`maxDepth`/`maxNodes` 等正整数上限）、`function`（`{ "module": "functions/...", "export": "..." }`）及可选 `locate` 片段定位函数。
- 可选 `modules` 声明对其他包暴露的 `{ "id": "...", "title": "...", "family": "..." }`。

### 3. 工作流四件套：`workflow.json`、`requirements.json`、`checks.json`、`slots.schema.json`

| 声明文件 | 契约标识 | 关键字段与跨文件约束 |
| --- | --- | --- |
| `workflow.json` | `workflow@1` | `inputs`（`slot`/`role`/`accepts`/`required`/`many`，可选 `default_from_predecessor`、`from_runs`（带 `after_start: true` 时必须同时声明 `refresh`）、`index_default`、`unknown_entries: "disclose"`）；`parameters`；`product`（`catalogs` 与可选固定 `id`）；可选 `context`（`builds`/`leases`/`observations`）；`subject`（须匹配某个 `inputs.slot`）；`projection`；可选 `expected_sources`、`leases`（`prefix` 须以 `/` 结尾且申请 `leases` 上下文，请求 `observations` 上下文时必须声明 `leases`）。 |
| `requirements.json` | `requirements@1` | 每条要求项含 `key`、`name`、`description`、`target`（`item`/`run`）、`required`、`done_rule`、`layers`（`static`/`dynamic`）、`accepted_producer`（`fact`/`judgment`/`independent_judgment`）、`checks`（静态事实层在发布边界必须至少绑定一个检查，动态事实层必须声明 `observation`）、`error_handling`（`code` 或 `reason` 二选一；`action: "reject"` 仅限待判定产物上的 `blocking` 检查码）、`repetition`（仅 `dynamic` 层可设 `1..10` 次与聚合方式）、可选 `effects`。 |
| `checks.json` | `checks@1` | 每项检查必须二选一指定 `interpreter` + `table`（表位于 `tables/` 或 `policies/`）或 `function`（包纯函数）；指定 `applies`（`item`/`run`）、`judges` 角色、`tier`、`basis`（`blocking` 档必填依据条文）、`limits`（不超过沙箱上限如 `timeoutMs <= 120000`、`memoryMb <= 4096`）、`reads`（含可选 `narrow` 缩窄）。每条阻断型或政策相关检查应在 `samples/positive/*.json` 与 `samples/negative/*.json` 备齐正反样例。 |
| `slots.schema.json` | `slots@1` | `item` 与 `run` 必须与 `requirements.json` 中的模型判定型要求项**严格一一对应**（`fact` 型要求项**绝不可**写入 `slots.schema.json`）；`run` 级要求项必须凭各自独享的 `codes` 闭集区分归属，不能与 `item` 级或其它 `run` 级码重叠。每项可限制 `min`/`max`、`codes`/`ranks`（`ClosedSet` `{ code, label }`）、`data` 闭集模式及 `evidence: true`（强制每条陈述带可解析引文或原话）。 |

> **关键原则**：任何依赖人工或外部判定尚未拿到的信息，一律标记为 **未知（`unknown`）**，不得静默当成「未发现」或「通过」继续流转。

---

## 三、五类调用错误文案与 `PackError` 规范

### 1. 五类标准错误类别词（`CALL_ERROR_CATEGORY`）

所有工具与预检拒绝消息必须映射至唯一 5 个闭集类别之一，并按 **`<类别词>：<已核实的事实>。<可执行的下一步>。`** 输出：

| 类别代码 | 中文类别词 | 适用场景 | 禁止事项 |
| --- | --- | --- | --- |
| `invalid_parameters` | `参数无效` | 必填参数缺失、格式损坏、模式不匹配、非标准版本写法 | 禁止把底层堆栈或整段输入模板直接抛给用户 |
| `permission_denied` | `无权限` | 非作者修改他人私空间知识、Hub 未分配资源或无发布权 | **禁止把外部 HTTP 403 误报为 Hub 未分配资源** |
| `not_found` | `不存在` | 目标包/运行/版本/文档在授权范围内确认缺席 | 未知或无权读取时**禁止报 `不存在`** |
| `occupied` | `已被占用` | 目标租约/环境已登记他人占用、知识索引正在并发重建 | 禁止绕过占用或自动强夺，应给出确认与释放步骤 |
| `temporarily_unavailable` | `暂时不可用` | 外部来源超时、不可达或登录停用等待处理 | 对调用方隐去主机、端口、凭据与本机绝对路径 |

### 2. 包内拒收与 `PackError`

- 包函数拒绝整次调用时返回 `{ error: { code, message, fix, pointer? }, warnings }`（`PackFailure`）：
  - `code` 必须使用 `<本包ID>.<错误码>` 或已注册的核心违规码/协议码，禁止临时自造未登记全局码；
  - `message` 精确陈述中文核实事实，`fix` 给出唯一明确、可执行的下一步指令。

---

## 四、沙箱纯函数限制（`callPackFunction` & 发布静态扫描）

所有声明在 `workflow.json`、`checks.json`、`skill.json`、`product.json` 或 `system.json` 中的 JS/TS 函数都会在 `hub/rules` 受限沙箱中执行，并在发布时由静态扫描提前阻断违规：

1. **导出与模块格式**：
   - 使用 ES 模块语法（`.ts`/`.mts`/`.js`/`.mjs`），Node 24 可直接类型擦除（**禁止 `enum`、命名空间 `namespace`、类参数属性**；相对导入须带 `.ts`/`.js` 扩展名）。
   - 默认导出签名：`export default function (input: unknown): unknown`（或按声明 `export` 名导出纯函数），不得维护跨调用全局可变状态。
2. **严格受限的导入白名单（`SANDBOX_IMPORT_POLICY`）**：
   - **仅允许 4 个第三方 npm 包**：`saxes`（流式 XML 解析）、`parse5`（HTML 解析）、`fflate`（ZIP/deflate 处理，无原生依赖）、`zod`（模式校验）。
   - **仅允许纯计算内建模块**：`assert`、`assert/strict`、`buffer`、`crypto`、`events`、`path`、`path/posix`、`path/win32`、`querystring`、`stream`、`stream/consumers`、`stream/promises`、`stream/web`、`string_decoder`、`timers`、`timers/promises`、`url`、`util`、`util/types`、`zlib`。
   - **严禁**：`node:fs`、`node:child_process`、`node:http`/`https`/`net`/`dgram`、动态 `import(非字面量)`、`createRequire`、`eval` / `new Function` 等一切网络、文件系统或子进程访问。
3. **凭据与变量保护**：
   - 发布前会对除 `product.json` 外所有包文件及 `pack.json` 标题描述运行 `scanForCredentials` 扫描，也禁止在工作流/技能文件中出现 `var:` / `secret:` 运行期美元符花括号引用语法；敏感配置只允许走 Hub 保管库，不可写进包代码或文本。

---

## 五、组合包发布依赖闭环（`05-5`）与单版本不可变、一个包只有一个版本在用的规则（`05-2`）

### 1. 组合包发布（`05-5`）

当待发布目录包含多个关联包（工作流包、所依赖或内嵌的通用技能包、产品包或上游运行引用 `from_runs`）时，可直接将整个根目录交给发布命令：

```sh
circle-hub pack publish <组合包根目录> --stage --dry-run
circle-hub pack publish <组合包根目录> --stage
```

- Hub 服务端通过 `discoverPackBundle` / `planPackBundle` 递归扫描最多 8 层（上限 128 个包），校验证明 `dependencies`、`embeds` 与 `from_runs` 依赖闭包完整；
- 若出现**重复版本**、**循环依赖**或**缺失未发布的依赖包**，整批发布在预检阶段直接拒收；
- 验证通过后按被依赖包优先的拓扑顺序先行逐个完成预检（任一不通过则全部回滚不写入），全部无误后再依次落盘发布。工作流在 `pack.json` 的 `dependencies` 里写明它依赖的通用技能（例如它派的子代理来自哪个技能）：发布工作流时，Hub 把这些已发布但没安装的技能一并装上；已经安装的通用技能，发布更高的版本时安装随之换到新版本。不被任何工作流依赖、要单独给成员用的通用技能，第一次发布后运行 `circle-hub pack install <通用技能>@<版本>`。

### 2. 单版本不可变与一个包同一时间只有一个版本在用（`05-2`）

- **单版本不可变（禁止就地覆盖）**：一个 `<包ID>@<版本>` 一旦发布成功即生成不可变摘要（`pack_version` 记录）。
  - 用完全相同的字节内容重新发布同一版本：幂等返回现有已发布版本，不产生重复记录；
  - 修改了任意字节却仍沿用旧版本号发布：**强制报错 `publish.version_reused` 拒收**，必须递增语义版本号后作为新版本发布。
- **一个包同一时间只有一个版本在用**：最后发布的那一个，不论版本号大小。发布新版本就替换在用的版本，没有退役命令，团队包的控制台页上也没有退役按钮。更早的版本不再能按名字取到：新发起的运行、`list_task_packs`、包页和别的包的 `dependencies` 与 `embeds` 都只认在用的版本（所以被内嵌的通用技能，在宿主工作流发布时必须是它在用的版本，否则 `embeds.skill_missing`）；**所有已在途的运行及历史记录**仍绑定其启动时冻结的内容摘要照常读取、裁定与完成交付，绝不因换版或技能卸载而半途中止。
- **谁能发布，谁能转手**：有发布权的所有者发布自己包的新版本；有发布权的启用管理员可以在任何团队包上发布新版本，并成为它的所有者；管理员用 `circle-hub pack transfer <包> <用户> [--reason=<理由>]` 把有在用版本的包转给另一个启用的账号。
- **不再供新运行选用**：通用技能可执行 `circle-hub pack uninstall <通用技能>`，产品知识来源停用可执行 `circle-hub pack deactivate <产品知识来源>`，工作流不再分配可执行 `circle-hub pack unassign ...`。
- **已撤销的版本（`withdrawn`）**：成员自己的个人包可以退役一个版本，产品包发布时撞了别的产品名或产品线号会被撤回。已撤销的版本号永久用掉，不能再用同一版本号发布别的内容（个人包报 `publish.version_withdrawn`）；新发起的运行与新建包依赖不再选用它；已在途的运行及历史记录仍按冻结的摘要读取，绝不因版本撤销半途中止。

---

## 六、本地打包校验与 Hub 发布上线命令清单

按顺序执行下列步骤，确保未通过本地校验的包不会流入 Hub：

1. **签名与核对包清单摘要**（每次修改包内任意文件后必跑）：
   ```sh
   # 以具体包自带的打包入口为准，例如 packs/skill/<包ID>/api.ts
   node packs/skill/<包ID>/api.ts sign
   node packs/skill/<包ID>/api.ts check
   ```
   （打包工具也可将可发布文件集合复制到临时目录：`node packs/skill/<包ID>/api.ts stage <目标目录>`。）
2. **运行包自身单元测试**（验证结构、`SKILL.md` 长度、纯函数与样例预期）：
   ```sh
   node --test "packs/<分类>/<包ID>/**/*.test.ts"
   ```
3. **授予发布权**（若由普通成员甲自建发布，先由管理员授权）：
   ```sh
   circle-hub pack grant-publish <用户名或ID>
   ```
4. **Hub 试运行全量校验（`--dry-run --stage`，不写数据库）**：
   ```sh
   circle-hub pack publish <包或组合包目录> --stage --dry-run
   ```
   检查全部 JSON Schema、跨文件引用一致性、沙箱导入扫描、凭据扫描、正反例实跑及依赖拓扑序是否 `0` 问题。
5. **正式发布与授权启用**：
   ```sh
   circle-hub pack publish <包或组合包目录> --stage
   # 按包类型完成后续启用/分配：
   circle-hub pack install <通用技能>@<版本>              # 通用技能（第一次安装；以后发布更高的版本，安装随之更换）
   circle-hub pack activate <产品包ID>                    # 产品包（对 Hub 启用）
   circle-hub pack assign <工作流ID> --team=<团队名或ID>  # 工作流分配给团队
   circle-hub pack assign <用户名> <工作流ID>             # 工作流分配给个人
   circle-hub pack list                                   # 查看已发布清单与启用状态
   circle-hub pack shapes <工作流ID>                      # 查看运行中待管理员裁定的形状
   ```
