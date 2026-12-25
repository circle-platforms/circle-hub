# 脑图格式通用 skill 包

当前版本 1.0.33（T15 + `08-4`/`08-5`；XMind 标签与 KityMinder 的 `resource` 同义）：统一支持 KityMinder、XMind（Zen `content.json` / 老版 `content.xml`）及 Markdown 脑图读取，集成规整、结构读取、有限工作区扫描与多选/未命中检索披露报告，不绑定调用方流程，也不调用任何模型。

## 职责与契约

- **模块边界**（`functions/modules/case-structure/`）：`normalizeMindmap`（去 KityMinder 导出头 `U+FFFF U+FEFF`/`U+FFFF U+FFFF` 与单元素数组包装，保留长数字原文）、`rootDocumentId`、`documentIdOf`、`readMindmapCases`（单遍 DFS 输出 `mindmap-read@1`，含用例、步骤、预期结果、`autoid`、按模块计数 `modules[]`、节点定位问题 `problems[]`）及 `analyzeStructure`。作者写在用例之外、标为前置条件（`priority` 为 3）或声明为注记（`compile_role: note`）的叶子，是写给它所在分支的：原话放进这个分支下每条用例的 `branch_notes`。带不带标签不影响判断；写了编号、自动化标记或别的角色的叶子仍按那个身份处理。什么都没标的叶子，以及标为前置条件、但所在分支下没有用例的叶子，仍列在 `unclassified`。步骤末尾和预期结果开头的标签写在方括号里，半角 `[check1]` 和全角 `【check1】` 都认，只认字母、数字、下划线和连字符；全角方括号里也会写小标题（例如 `【IPv6】`），所以全角的只有同一条用例里步骤末尾和预期结果开头都有它时才是标签，别的照正文读；一格里每个带标签的预期各算一条，按标签对应步骤。内部 `import` 不离开该目录，通过 `api.ts` 向外导出。
- **多格式读取与工作区线索（`08-4`：`functions/xmind.ts` + `tools/workspace-scan.ts`）**：使用仓库现有 `fflate`（ZIP 体积/条目上限与路径穿越拦截）与 `saxes` 解析 `.xmind`（多画布/备注/标签/优先级标记）及 Markdown 脑图并转换为 `KityMinderModel` 接入统一 `readMindmapCases`，输出 `source_format` 与 `platform_enrichment`（`defects`/`stories`/`products`/`commands`）线索供 Hub 平台二次补全；同一张脑图在两种格式里读出同样的用例：XMind 的标签（labels）和 KityMinder 的 `resource` 是同一回事，只有 `autoid:`、`auto:`、`compile_role:`、`compile_layout:`、`step_ref:`、`priority:`、`negative:` 这类 键:值 写法的标签写入节点字段，其余标签（包括裸词 `negative`）原样留作标签；`readWorkspaceMindmaps` 在限定相对工作区目录内安全扫描 `.km`/`.json`/`.xmind`/`.md`。
- **检索披露报告（`08-5`：`functions/search-report.ts`）**：`buildMindmapSearchReport`（`tables/mindmap-search-report.schema.json` -> `mindmap-search-report@1`）遵循不按关键词打分截断原则：多份命中返回完整候选清单（`multiple_matches`）待用户选择，零命中或局部故障返回 `no_match`/`partial_failure` 并如实列出 `searched_locations` 与 `query_terms`。
- **输入输出 Schema**：`tables/read-mindmap.input.schema.json`（`mindmap-read-input@1`）、`tables/read-mindmap.output.schema.json`（`mindmap-read@1`）与 `tables/mindmap-search-report.schema.json`（`mindmap-search-report@1`）。失败统一输出 `<类别词>：<事实>。<下一步>。`。
- **解析与跨度**：`skill.json` 声明 `kityminder@1` 沙箱解析入口（`functions/parse.ts`）；`fragments` 超过 4 MiB 时由 `locate` 按需分批读取（上限 256）。`tools/parse-model.ts` 与 `tools/locate-quotes.ts` 提供原文模型与字节跨度定位。

## 独立使用示例

```sh
# 1. 本地 KityMinder / XMind / Markdown 文件读取（同时写出供上传的规整 KityMinder 副本）
node packs/skill/mindmap-format/tools/read-mindmap.ts file --source export.km.json --normalize-out normalized.json --out report.json

# 2. 工作区相对路径有限扫描
node packs/skill/mindmap-format/tools/read-mindmap.ts workspace --workspace-path workspace --out scan.json

# 3. 按敏捷平台文档号读取（经 Hub source-read，标准输入传 %HUB_TOKEN%）
node packs/skill/mindmap-format/tools/read-mindmap.ts hub --hub https://192.0.2.10:7420/mcp --id 900001 --out report.json <<'EOF'
<HUB_TOKEN>
EOF
```

```ts
import { buildMindmapSearchReport, readMindmapDocumentBytes, readWorkspaceMindmaps } from './packs/skill/mindmap-format/api.ts';

const doc = readMindmapDocumentBytes(rawBytes, { rule: 'marked', autoidPattern: '^[0-9]{18}$' });
const scan = await readWorkspaceMindmaps({ workspaceRoot: '.', workspacePath: 'workspace' });
const report = buildMindmapSearchReport({ query_terms: ['demo'], searched_locations: [{ location_kind: 'circle_workspace', name: 'workspace', outcome: 'searched' }], candidates: [] });
```

## 签名、发布与验证

- 签名校验与暂存：`node packs/skill/mindmap-format/api.ts sign | check | stage <目录>`。
- 管理员以 `circle-hub pack publish <目录>` 发布并以 `circle-hub pack install mindmap-format@1.0.29` 安装；工作流可在 `pack.json` 声明依赖或内嵌 `case-structure`（改模块须升本包版本、同步宿主 `embeds`、运行 `npm run gen:contracts` 并重签）。
- 测试范围：`functions/kityminder.test.ts`、`functions/migration.test.ts`、`functions/xmind.test.ts`、`functions/modules/case-structure/index.test.ts`、`tools/cli-declarations.test.ts`、`tools/read-mindmap.test.ts`、`tools/locate-quotes.test.ts` 与 `hub/refs/skills.test.ts`（全部使用合成数据与回环服务）。
