# 业务系统接入包（`system@1`）与只读数据源开发指南（`06-4`）

本文档说明当公司存在既有系统之外的自研或内部数据系统时，如何开发符合 Hub 安全边界的 **`system@1` 只读业务系统包** 或对接标准 **MCP `resources/*`** 只读服务，并完成发布、“尝试连接（`06-2`）”试读验证与正式接入。

---

## 一、设计红线与总体架构

1. **严格只读（禁止写路由进包）**：Hub 连接器对外部系统仅发出声明过的只读请求，每条路由必须写明 `"read": true`；任何写入、修改、删改接口不能列入 `routes`。
2. **同源与白名单双重门禁**：所有出站请求在发送前，由传输层按路由清单匹配路径模板、参数模式与对应角色的基准地址；未列入路由表（`ROUTE_REFUSED`）或跨出配置同源（`ORIGIN_REFUSED`）直接在 Hub 发出前拦截。
3. **凭据不入包、不落日志**：账号、口令、Token 只保存在管理员维护的 Hub 保管库，配置仅通过 `--credential <凭据项>=<密钥名>` 引用；响应触发敏感正则会扣留进保留档位，不会流进模型对话与工作流产物。
4. **单次登录防锁号（`D01 R[9]`）**：无论保存连接还是“尝试连接”，认证交换在失效前最多发送一次；登录失败或被外部系统拒绝立即停用并记录保护标记，**绝不自动连环重试**。

---

## 二、`system@1` 包目录与 `system.json` 完整契约

系统包必需文件仅包含 `pack.json`（`kind: "system"`）与 `system.json`（`schema: "system@1"`）；若使用自定义读取规划或数据投射函数，则放在 `functions/*.ts` 并通过沙箱纯函数导入扫描（仅允许 `SANDBOX_IMPORT_POLICY` 白名单模块，禁网、禁读盘）。

### 1. 角色划分（`roles`）与路由白名单（`routes`）

- **`roles`**：按基地址域名或端口拆分服务角色。若登录接口与业务查询接口地址不同，必须拆成独立角色（如 `auth-role` 与 `api-role`），接入时分别用 `--origin <角色>=<地址>` 指定。
  - 默认只允许 `https://`；内网环境若确须使用 `http://` 且该角色携带凭据，必须在 `circle-hub resource add` 显式加 `--allow-plaintext <角色>`（否则发出前触发 `PLAINTEXT_REFUSED`）。
- **`routes`（`RouteDeclaration`）**：
  - `method` 仅允许 **`GET`**、**`POST`**、**`PROPFIND`**。
  - **关键安全约束**：凡是用 **`POST`** 执行的只读查询接口，`path` **必须是字面常量路径，不能包含 `{name}` 或 `{name*}` 参数**，防止路径参数注入写操作前缀；只有 `GET`/`PROPFIND` 允许带模板参数。
  - **`params` / `query` / `body`**：须用封闭 JSON Schema 子集声明（`object` 必须写 `"additionalProperties": false`，`string` 必写 `maxLength`，`array` 必写 `maxItems`；`object` 可写 `minProperties`，要求至少带几项）；若带有 `{name*}` 通配段落的角色同时携带凭据，必须给该参数配线性正则 `pattern`（如 `^[A-Za-z0-9_.-]+$`）。禁止任何方法覆写字段（如 `_method`、`x-http-method-override`）及由传输层管理的保留请求头（如 `cookie`、`host`、`x-forwarded-*` 等）。查询的条件各自可选、但至少要带一个时（如不分页的列表），在查询的 `object` 上写 `"minProperties": 1`：连接验证和尝试连接不会替这样的路由发没有条件的请求。
  - **`response` 与上限**：声明 `json` / `text` / `xml` / `html` / `bytes` 之一与必填 `max_bytes`（上限 `268435456` 即 256 MiB；响应超出即以 `RESPONSE_TOO_LARGE` 中止读取，**绝不静默截断**）。按需加 `timeout_ms`、`pagination: { max_pages }`、`redirects: { same_origin: true, max_hops }`（未声明跳转或跨源跳转一律触发 `SOURCE_REDIRECT_REFUSED` 拒绝跟随）、`envelope`（`true`/`false`/`"when_present"`）与 `keep`（JSON Pointer 列表）。

### 2. 三类认证策略与 `D01 R[9]` 单次登录保护（`auth`）

| `auth.kind` | 适用方式与必填配置 | 保管库接入与注意要点 |
| --- | --- | --- |
| `none` | 无认证匿名只读：`{ "kind": "none" }` | 接入时无需 `--credential` |
| `static_header` | 固定请求头传递保管库凭据：`header: { name, scheme: "raw" \| "bearer" }`、`roles`（携带该头的角色列表）、`credential`（凭据键名） | 管理员接入时通过 `--credential <凭据项>=<保管库条目名>` 绑定；`Authorization` 以外自定义头不能触犯保留头清单 |
| `login_token` | `header`、`roles`、`credentials`（每项含 `name`、`digest: "plain" \| "sha512_base64"`）、`login`（`role`、`method: "POST"`、字面量 `path`、`body` 用 `"{name}"` 占位、`token`、`expiry` 指针及 `envelope`） | 登录请求路由禁止出现在业务 `routes` 中；`D01 R[9]` 保证登录失败或 `CREDENTIAL_REFUSED` 立即停止并不再重发，须管理员排查解除外部账号锁定后重设密钥并运行 `circle-hub resource reset-login <资源>` |

> 可选顶层 `envelope`：`{ code, ok, expired, message? }`；当 JSON 路由开启信封检查或请求携带凭据返回 `expired` 码时，系统先尝试刷新一次登录并最多重复该请求一次，仍失败立刻停止。

### 3. 读取规划与投影（`reads`）

每条 `ReadDeclaration` 定义一种外部分类对象（`external: "<系统ID>:<对象类型>"`）：

- 必须二选一指定声明式 **`request`**（含 `route` 与精确匹配路径参数的 `params`，可用 `{id}` 占位）或沙箱 **`plan` 函数**（`ReadPlanInput -> ReadPlanOutput`，每轮传入上次结果 `responses`，最多执行 `5` 轮，不能返回未授权路径或越权 `href`）。
- 可选声明 **`project` 函数**（`ReadProjectionInput -> ReadProjectionOutput`），把原文转为供工作流使用的结构化 `artifacts`（每项 `text`/`json`/`response` 三选一）与 `revision`：
  - 若业务系统明确返回不存在：配置 `object_route` / `absent_codes` 或返回 `absent`（`SOURCE_ABSENT`），绝不可把权限拒绝伪装成不存在；
  - 若分页/读取未完全覆盖对象：如实设置 `complete: false`，不能同时声称 `absent`；
  - 若触发 `B02 R[11]` 响应敏感扫描：系统会把原件转入保留档位（`SOURCE_CREDENTIAL`），`project` 拿不到未脱敏原文，切勿在异常消息里回吐响应片段、Token 或主机地址。

---

## 三、标准 MCP `resources/*` 与 HTTP 条件修订检查

### 1. 对接外部 MCP 服务标准资源接口（`resources/*`）

如果待接入的企业数据源本身提供标准 **MCP（Streamable HTTP）** 只读资源接口，遵循标准协议职责边界，优先映射 MCP 资源原语而非自行发明平行工具名称：

| 标准 MCP 方法 / 通知 | 用途与 Hub 适配要点 |
| --- | --- |
| `resources/list` | 枚举外部只读资源 URI、标题与媒体类型清单，用于受控目录发现与配源检查 |
| `resources/templates/list` | 读取参数化资源 URI 模板（结合严格参数白名单约束范围，不随意遍历未授权前缀） |
| `resources/read` | 按精确 URI 只读获取资源原始内容与版本号，并进入 Hub 内容寻址存证与边界扫描 |
| `resources/subscribe` & `notifications/resources/updated` | 订阅目标资源变更通知；仅在收到更新事件或显式重读触发时按需拉取变更文档，避免高频率无差别全量轮询 |

### 2. HTTP 条件请求与缓存修订校验（`ETag` / `If-None-Match` / `If-Modified-Since` / `304`）

- 连接器在每次 HTTP 响应都会解析校验格式合法的 **`etag`** 并写入 `ReadResponse` 与读取清单供派生层记录修订标识。
- 在适配文档站、手册仓或知识同步源时，支持在受控条件重读流程带上 **`If-None-Match`**（比对上次存证 `ETag`）或 **`If-Modified-Since`**（比对上次修订时间）：
  - 上游返回 **`304 Not Modified`** 时，说明原件字节未变化，直接复用现有内容寻址摘要（`source_sha256`），免去重复下载与重算派生索引；
  - 上游返回 **`200`** 新内容且 `ETag` 或 `sha256` 发生变化时，立即存证新摘要并使关联的派生命令树/切片索引失效重算。

---

## 四、错误分流与五类调用文案（`D05 R[3]` / `06-3` / `08-6`）

所有读取失败按固定错误码映射表返回调用者，遵循 `<类别词>：<事实>。<下一步>。` 格式：

| 故障归因 | 对应协议 / 返回特征 | 面向调用者的准确提示与责任归属 |
| --- | --- | --- |
| Hub 尚未配置或未分配 | 未配启用资源 / 未分给本团队 | `无权限` 或 `不存在`：请 **Hub 管理员**接入资源或运行 `circle-hub resource assign <资源ID> (--team=<团队> \| --all)` |
| 外部系统拒绝访问（HTTP 403） | `SOURCE_FORBIDDEN` -> `SOURCE_NOT_PERMITTED` | 明确指出“Hub 已允许读取该业务系统，但该外部系统对 Hub 所用账号拒绝访问（没有权限）”，**下一步由该外部系统维护者**开通只读权限，不归咎 Hub 管理员 |
| 登录停用 / 凭据错误或缺失 | `LOGIN_FAILED`、`CREDENTIAL_REFUSED`、`CREDENTIAL_MISSING`、`SOURCE_LOGIN_EXPIRED` -> `SOURCE_UNAVAILABLE` | 仅向调用者提示“业务系统 <系统名> 登录失败/凭据无效，当前无法读取；请联系 Hub 管理员更新或重置凭据”；真实细节与 `circle-hub resource reset-login <资源>` 命令**仅写入管理员调用日志** |
| 目标确实不存在 | 公共/产品或明确允许对象路由确认缺失 -> `SOURCE_ABSENT` | `不存在`：仅在确认已有读取权限且目标确无记录时报告；个人空间他人物料或受控凭证故障一律保持中性 `SOURCE_UNAVAILABLE` |
| 上游超时或暂不可达 | `SOURCE_TIMEOUT` / `SOURCE_UNREACHABLE` -> `SOURCE_RETRYABLE` | `暂时不可用`：说明超时或连不上来源，稍后用同样参数重试，连续失败由管理员检查网络与路由 |

---

## 五、最小 `system@1` 示例与“尝试连接（`06-2`）”上线全流程

### 1. 最小可校验包示例

**`pack.json`**（`files` 中的 `sha256` 与 `size` 由 `sign` 工具按实际字节自动生成）：

```json
{
  "schema": "pack@1",
  "id": "custom-kb",
  "version": "1.0.0",
  "kind": "system",
  "title": "内部知识检索只读接口",
  "description": "最小 system@1 只读业务系统包示例：包含单个带参数限制的 GET 查询路由",
  "files": []
}
```

**`system.json`**：

```json
{
  "schema": "system@1",
  "title": "内部知识检索只读接口",
  "description": "仅暴露公开或只读条目查询 GET 路由",
  "roles": [
    {
      "name": "kb-api",
      "description": "内部只读知识接口基地址"
    }
  ],
  "auth": {
    "kind": "none"
  },
  "routes": [
    {
      "id": "get-doc",
      "role": "kb-api",
      "method": "GET",
      "path": "/api/docs/{doc_id}",
      "params": {
        "doc_id": {
          "type": "string",
          "maxLength": 64,
          "pattern": "^[A-Za-z0-9_-]+$"
        }
      },
      "response": "json",
      "max_bytes": 1048576,
      "timeout_ms": 15000,
      "read": true,
      "description": "按编号只读获取单份知识条目"
    }
  ],
  "reads": [
    {
      "name": "doc",
      "external": "custom-kb:doc",
      "description": "读取指定编号的知识条目",
      "request": {
        "route": "get-doc",
        "params": {
          "doc_id": "{id}"
        }
      }
    }
  ]
}
```

### 2. 从本地打包校验到尝试连接与上线步骤

1. **生成清单 `files` 签名并校验摘要**（独立包目录无需额外 `api.ts`，可直接用 Node 计算除 `pack.json`、`README.md`、`api.ts`、`*.test.ts` 外全部包文件的 `sha256` 与 `size` 并写入 `pack.json`；若为仓库内置包并已自带 `api.ts`，也可跑 `node packs/system/<包ID>/api.ts sign && check`）：
   ```sh
   node --input-type=module -e "import { createHash } from 'node:crypto'; import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'; const dir = process.argv[1], mode = process.argv[2], walk = (p, b = '') => readdirSync(p).sort().flatMap(n => { const f = join(p, n), r = b ? b + '/' + n : n; if (statSync(f).isDirectory()) return walk(f, r); return ['pack.json', 'README.md', 'api.ts'].includes(r) || r.endsWith('.test.ts') ? [] : [{ path: r, buf: readFileSync(f) }]; }); const files = walk(dir).map(({ path, buf }) => ({ path, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.byteLength })); const m = JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')); if (mode === 'check') { if (JSON.stringify(m.files) !== JSON.stringify(files)) throw new Error('pack.json files mismatch'); } else writeFileSync(join(dir, 'pack.json'), JSON.stringify({ ...m, files }, null, 2) + '\n');" packs/system/custom-kb sign
   node --input-type=module -e "import { createHash } from 'node:crypto'; import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'; import { join } from 'node:path'; const dir = process.argv[1], mode = process.argv[2], walk = (p, b = '') => readdirSync(p).sort().flatMap(n => { const f = join(p, n), r = b ? b + '/' + n : n; if (statSync(f).isDirectory()) return walk(f, r); return ['pack.json', 'README.md', 'api.ts'].includes(r) || r.endsWith('.test.ts') ? [] : [{ path: r, buf: readFileSync(f) }]; }); const files = walk(dir).map(({ path, buf }) => ({ path, sha256: createHash('sha256').update(buf).digest('hex'), size: buf.byteLength })); const m = JSON.parse(readFileSync(join(dir, 'pack.json'), 'utf8')); if (mode === 'check') { if (JSON.stringify(m.files) !== JSON.stringify(files)) throw new Error('pack.json files mismatch'); } else writeFileSync(join(dir, 'pack.json'), JSON.stringify({ ...m, files }, null, 2) + '\n');" packs/system/custom-kb check
   ```
2. **Hub 试运行预检并发布系统包**：
   ```sh
   circle-hub pack publish packs/system/custom-kb --stage --dry-run
   circle-hub pack publish packs/system/custom-kb --stage
   ```
3. **录入所需凭据**（若 `auth.kind` 为 `static_header` 或 `login_token`，从标准输入写入密钥库并附 `--reason`）：
   ```sh
   printf '%s\n' '<secret-value>' | circle-hub secret set --name CUSTOM_KB_KEY --reason '接入自定义知识库凭据'
   ```
4. **先试后存——网页控制台“尝试连接（`06-2`）”**：
   - 登录 Hub 管理控制台进入 `/console/operations/system`，选定刚发布的系统包并填写环境（`test` / `shared` / `production`）、`--origin` 地址与密钥名，点击 **“尝试连接”**。
   - 该动作不保存资源与凭据记录，仅按同源/明文策略与 `D01 R[9]` 单次登录限制，逐一探测无参字面路径只读路由并写入 `trial-report@1`（含 HTTP 状态、内容类型、大小、耗时，绝不落盘响应正文或密钥）。需参数的路由（路径含参数、有请求体、查询有必填项或写了 `minProperties`）如实报告“未尝试”。
5. **当场检查保存并授权使用**：
   ```sh
   circle-hub resource add custom-kb \
     --name 'CUSTOM-KB-PROD' \
     --environment production \
     --origin kb-api=https://192.0.2.30 \
     --all
   # 验证配置与单次试读（可传资源唯一名称或编号）、查看管理员调用事件：
   circle-hub resource show CUSTOM-KB-PROD
   circle-hub resource read CUSTOM-KB-PROD doc DOC-001 --events
   ```
   - 如后续调整了用户归属或需更换密钥，使用 `circle-hub resource assign|unassign`、`circle-hub resource update` 与 `circle-hub resource reset-login`。
