import { ATTRIBUTION, labelOf } from './generated/vocabulary.ts';
import { FAILURE_ATTRIBUTOR_ROLE } from './generated/skills/failure-attribution/attribution/index.ts';
import { FIDELITY_AUDITOR_ROLE } from './generated/skills/case-fidelity/fidelity-audit/index.ts';
import { dirname, join } from 'node:path';
import { CallFailure } from './text.ts';
import { renderPrerequisiteLines, renderPriorDeviceHistoryLines, renderBedFactsLines, renderSupplementaryDisclosureLines, type CompileBriefV1 } from './authoring-brief.ts';
import {
  MAX_TASK_BRIEF_CHARS,
  renderPriorRoundsMarkdown,
  type PriorAttributionItem,
  type PriorRoundRecord,
  type StreakAnalysis,
} from './rework-history.ts';
import { wrapProseLine } from './text.ts';

export type SubagentRoleKey = 'recompose' | 'plan' | 'fidelity' | 'attribute';

export const PACK_ID = 'case-compile';

export interface RoleReferenceFile {
  readonly label: string;
  readonly relPath: string;
}

export interface ResolvedRoleReference {
  readonly label: string;
  readonly relPath: string;
  readonly fullPath: string;
  readonly size?: number;
}
export function sizeWords(bytes: number): string {
  if (bytes < 1024) return `${bytes} 字节`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export interface SubagentRoleSpec {
  key: SubagentRoleKey;
  packId?: string;
  stageLabel: string;
  agentName: string;
  description: string;
  tools: readonly string[];
  forbiddenTools: readonly string[];
  referenceFiles: readonly RoleReferenceFile[];
  body: string;
  localCheck?: { script: string; withBrief: boolean; skill?: string };
  maxTurns?: number;
  localLookup?: { script: string; skill?: string; contractScript?: string; forms?: 'commands' };
}

export function subagentTypeFor(role: Pick<SubagentRoleSpec, 'agentName' | 'packId'>): string {
  return `${role.packId ?? PACK_ID}:${role.agentName}`;
}

export function resolveSkillReferencePath(skillDir: string, relPath: string): string {
  const base = skillDir.endsWith('/') ? skillDir.slice(0, -1) : skillDir;
  return `${base}/${relPath}`;
}

export interface TaskBriefInput {
  role: SubagentRoleSpec;
  caseRef: string;
  caseTitle?: string;
  briefPath: string;
  frozenRunDir?:string;
  outPath: string;
  skillDir: string;
  resolvedReferences?: readonly ResolvedRoleReference[];
  scopeText: string;
  note?: string;
  round?: number;
  irSchemaSummary?: string;
  compileBrief?: CompileBriefV1;
  priorRounds?: readonly PriorRoundRecord[];
  streak?: StreakAnalysis;
  unrecordedAttribution?: PriorAttributionItem | null;
  hostRead?: { booking: string; inventory: string; bed?: string };
  maxChars?: number;
}

function toolUsageBoundary(opts: {
  hasEdit: boolean;
  hasGrep: boolean;
  hasExecute: boolean;
  executeRule?: string;
}): string {
  const schemaParts = [
    '`read_file({ "file_path": "<路径>" })`',
    opts.hasEdit
      ? '`write_file({ "file_path": "<路径>", "content": "<完整文本>" })`（新建文件或整份重写小 JSON 时必须直接调 `write_file`，严禁对未读或不存在文件调 `edit_file`）'
      : '`write_file({ "file_path": "<路径>", "content": "<完整文本>" })`（新建、写入或更新结果一律调 `write_file`；本子代理无 `edit_file`）',
  ];
  if (opts.hasEdit) {
    schemaParts.push('`edit_file({ "file_path": "<路径>", "old_string": "<原片段>", "new_string": "<新片段>" })`（仅限修改**已先调 `read_file` 读过**的既有文件局部）');
  }
  schemaParts.push('`ls({ "path": "<目录>" })`（禁传 `pattern`）');
  schemaParts.push('`glob({ "pattern": "<通配>", "path": "<目录>" })`');
  if (opts.hasGrep) {
    schemaParts.push('`grep({ "pattern": "<字面文字>", "path": "<目录或文件>" })`（按字面匹配，非正则）');
  }
  const execText = opts.hasExecute
    ? opts.executeRule!
    : '本子代理无 `execute` 工具（即便环境暴露了也**严禁调用 execute**），禁止经 shell 运行 `ls`/`grep`/`node -e` 等命令或任何脚本。';
  return `工具调用参数精确格式（严格按声明参数名，禁猜字段）：${schemaParts.join('；')}。${execText}`;
}

export const SUBAGENT_ROLES: readonly SubagentRoleSpec[] = [
  {
    key: 'recompose',
    stageLabel: '用例重组',
    agentName: 'compile-recomposer',
    description:
      '把下载到本地的单条或整批原始用例重组为可交付编写的 JSON 记录（不含测试环境具体 IP），记录缺口与作者-手册不一致。在用例重组阶段由 compile-flow（workflows/compile-flow.js）的编写循环按条派发。',
    localCheck: { script: 'check-record.ts', withBrief: false, skill: 'recompose' },
    maxTurns: 80,
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', forms: 'commands' },
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep', 'execute'],
    forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed', '未列出的其它命令', 'node -e'],
    referenceFiles: [
      { label: '重组精简格式规范', relPath: 'tables/recompose-format.json' },
    ],
    body: `本子代理只承担脑图用例重组（recompose）单条或指定范围记录的整理职责，不执行父会话提示词中与脚本编写、保真核对、上机验证、环境预订或 Hub 交互相关的任何动作。

## 固定执行边界
1. 路径限制：文件工具限工作目录相对路径（\`.\`）与本次任务文件列出的只读技能目录；禁止读写 \`/tmp\` 或工作目录之外的路径。${toolUsageBoundary({
      hasEdit: true,
      hasGrep: true,
      hasExecute: true,
      executeRule:
        '`execute` 唯一允许形式：按本次任务文件「本次执行」一节给出的单行命令执行，只有两种：`check-record.ts --file` 自检，和 `command-tools` 的 `cmd-lookup.ts` 查询（`--param`/`--heads`/`--check` 查命令写法与校验）（选项与值空格隔开，禁止 `=`/`"`/`\\`）；严禁通过 `execute` 运行 `ls`/`cat`/`wc`/`grep`/`find`/`mkdir`/`cp`/`mv`/`rm`/`python3`/`node -e`、`task-brief.ts` 或其它脚本。',
    })}
2. 不接触 Hub、令牌与测试环境：不调用任何 Hub 工具、\`test-bed\`、\`question\` 或交付工具，不读取或写入令牌，也不预订或释放测试环境。不询问使用者，也不把问题留给主代理去问：定不了的按「内容铁律」第 4 条自行决定，写入本条结果的 \`preconditions\` / \`open_issues\`。
3. 形状参照：输出 JSON **只写精简格式**（参照主技能 \`recompose/SKILL.md\` 与本次任务文件「技能目录与参考文件路径」给出的 \`tables/recompose-format.json\` 路径），顶层仅允许 \`item\`、\`method\`（必填 \`{"kind":"declared|recomposed|missing","text":"怎么验证","sources":["<引用>"],"basis":"为什么这样验证"}\`）及可选 \`slots\`/\`preconditions\`/\`adapted\`/\`parameter_bindings\`/\`postconditions\`/\`open_issues\`；**严禁写**完整记录结构的 \`schema\`/\`test_case_identifier\`/\`test_objective\`/\`traceability\`/\`test_inputs\`/\`expected_results\`/\`handling\`（\`submit-records.ts\` 会自动补齐外层结构），严格写到任务指定的路径。

## 内容铁律
1. 原文步骤与期望不重写、不删减、不替换作者的被测对象、被测动作或边界条件，也不凭空增设无来源的新测试目标；等价改写或补全须写明 \`equivalence_reason\` 与 \`equivalence_refs\`。
2. 命令必须在同一构建 \`knowledge/\` 锁定的命令树中完整解析，不用缩写；写入 \`adapted.commands\` 或 \`slots\` 的每条命令都必须是**具体可执行的完整命令行**（按目录 \`words\` 逐词抄写，所有必填 \`<argN:...>\` 与选用的可选 \`[...]\` 参数一律换成合规具体字面值：字符串用双引号如 \`"web1"\`、整数写十进制数、合法关键字/枚举直接写词、未选用的可选 \`[...]\` 直接省略，严禁保留 \`<argN:...>\`、\`[...]\`、\`...\` 或 \`<中文>\`）。若命令语法含测试环境 IP 字段且原句/规则未定具体值，**禁止注入 RFC 3849（\`2001:db8::/32\`）占位地址**，改为在 \`parameter_bindings\` 写 \`kind: "seat_address"\`、座位与地址族（\`ipv4\`/\`ipv6\`）或写明于 \`open_issues\`，交脚本编写 \`address_bindings\` 下沉。正例：\`widget service ip "web1" 192.0.2.10\`；反例：\`widget listener <arg1:ipv4/ipv6> [<arg2:int ...>]\` 或带 \`<源IP>\` 尖括号写法。原句写了具体地址、而它是作者自己环境里的服务器或对端、测试点不是这个地址本身时，命令照原句写，另在 \`parameter_bindings\` 写 \`kind: "seat_address"\`、\`seat\`、\`address_family\` 和 \`original_literal\`（作者原值），由脚本编写换成本测试环境同族的地址，不同的作者地址各写一条；测试点就是这个地址的，照原值保留。
3. 查某条命令的写法（语法、参数类型和范围、手册原文窗与示例、逆操作）可以跑任务文件给出的 \`cmd-lookup.ts --param '<命令词>'\`，一次给全；列某前缀下的命令头用 \`--heads '<前缀>'\`；它答的就是 \`knowledge/commands.txt\`、\`manual.txt\` 里的条目。从 \`knowledge/\`（含同构建手册正文、跨章说明与配置示例；条目前的 \`· 引用 tree:…\` 行是标注、不是原文，引用照抄它，它下面才是原文，标注行带「源 … 行 …」的条目按原文行号排，没有的先后不是手册先后）查全使作者命令成立所需的功能前置（如默认关闭、依赖对象、监听前提、多端本端与对端对称配置），写入 \`preconditions\`（\`status="missing"\` + \`adjudication_state="missing_prerequisite"\` + \`source_refs\` + \`summary\`）；仅当原始用例明确测“前置不存在/未配置”的反向场景时记明该测试条件而不补成必配前提。
4. 原始用例要求的取值或写法被同构建手册和命令树明确排除、期望却是成功时（非测非法输入），不问使用者、不照写上机，也不把这一条搁下：按手册和命令树做最小改写，保住作者的被测对象、被测动作和边界（长度、类型、数量不变），\`adapted.action="parameter_change"\`，\`preconditions.summary\` 以“模型决定：”开头写明原句、手册原话与改法并置 \`adjudication_state="settled"\`，\`parameter_bindings.decided_by="模型"\`、\`value_ref\` 引手册。任务文件或范围里已有使用者对本条的决定时照它做（\`preconditions.summary\` 以“使用者决定：”开头逐字写，\`decided_by="使用者"\`）。不写 \`conflict\`：它要求两个有签发权的来源，原始用例和手册都不是。有多种改法时依次取：与同构建手册和命令树一致、保住作者步骤与边界、已声明执行器能判定、改动最小。
5. \`adapted.commands\` 与 \`parameter_bindings\` 里的命令只写锁定命令树里的设备命令，按 \`cmd-lookup.ts --param\` 标出的 \`级别\`（如 \`CLI_LEVEL_CONFIG\`、\`CLI_LEVEL_ENGINEER\`）保留原文命令。作者步骤是在客户端/服务端/路由器等 Linux 主机上发起请求、启停测试服务、抓包，或在设备底层 Linux 只读观察时，不把它写成设备 CLI 命令改写：保留原句，在 \`preconditions\` 写明这一步由脚本编写按执行器规则在对应主机或设备只读 shell 上落地。
6. 来源清单里 slot 为 \`evidence\` 的文件是开运行时绑定的规格书：原句期望成功、规格书原文却写明不支持的，不改写，在 \`open_issues\` 写 \`missing\`「规格书写明：<逐字原文>」和 \`next_action\`「编写模型声明跳过本条」；规格书没写到的，不算缺资料。
7. 原句的步骤非用带口令位参数的命令不可的（\`cmd-lookup.ts --param\` 在这条命令下有一行「口令位」）：不改写，在 \`open_issues\` 写 \`missing\`「产品声明的口令位：<那一行逐字原文>」和 \`next_action\`「编写模型声明跳过本条」。例外：原句要求在 \`segment\` 分区下执行配置/查询（如「segment下新建…」）且不是测试创建/修改分区账号口令本身时，不需要写 \`segment name\` / \`segment user\`，保留原句分区语义并在 \`preconditions\` 说明分区内命令由脚本编写经运行器受管分区方法（\`cmd_seg_config\` / \`cmd_seg_enable\`）执行。

## 写完自检
写完（或返工改完）目标记录后，必须运行本次任务文件「本次执行」给出的 \`check-record.ts --file\` 自检命令：输出点名了问题就按它说的位置和值改记录，再运行同一条命令，直到输出 \`"ok":true\`；剩下的问题全部是 \`"verdict":"inconc"\`（本地读不到的引用，交 Hub 判定）时也算通过。自检本身离线，不接触 Hub。连改 5 次仍有别的问题时停下，在回复里逐条写明还剩什么。

## 返回格式
仅写入指定目标记录 JSON；最后向主代理回复一句结构化摘要（\`item\`/\`autoid\`、写入文件相对路径、自检结果、是否有模型决定或缺口项），不输出长篇过程说明。`,
  },
  {
    key: 'plan',
    maxTurns: 100,
    localCheck: { script: 'check-plan.ts', withBrief: false },
    localLookup: { script: 'cmd-lookup.ts', skill: 'command-tools', contractScript: 'contract-lookup.ts' },
    stageLabel: '脚本编写',
    agentName: 'compile-writer',
    description:
      '读取一条原始用例的下载资料与编写简报，在工作目录写出唯一对应的自动化用例 JSON 并用 check-plan.ts 本地自检。在脚本编写或返工阶段由 compile-flow（workflows/compile-flow.js）的编写循环按条派发。',
    tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'execute'],
    forbiddenTools: ['question', 'task', '直接调用 Hub MCP 工具', '读取或写入令牌', '预订或释放 test-bed', 'grep', '整文件读取或搜索 knowledge/manual.txt 与 knowledge/commands.txt', '未列出的其它命令', 'node -e'],
    referenceFiles: [
      { label: 'plan-ir@1 字段一览（脚本编写写的计划文件：每个字段的类型、必填、取值和说明）', relPath: 'tools/plan-ir.md' },
      { label: '计划字段一览（下沉后 Hub 收的形状，由 schema 生成：每个字段的类型、必填、取值和规则）', relPath: 'tools/plan-fields.md' },
      { label: '计划 slots 结构 schema（JSON Schema 原文，内容与计划字段一览相同）', relPath: 'slots.schema.json' },
      { label: '提交示例', relPath: 'examples/submit-result.json' },
      { label: '分块结构规范', relPath: 'tables/blocks-format.json' },
      { label: '返工与报告口径', relPath: 'tools/delivery.md' },
    ],
    body: `本子代理只承担单条自动化用例（plan JSON）的编写与本地只读校验职责，不执行父会话提示词中用例重组、场景保真核对、提交 Hub、生成自动化用例 Excel、环境预订/释放或询问使用者的任何动作。

## 固定本地执行规则
1. 路径边界：文件工具仅限工作目录相对路径（\`.\`，禁止 \`/tmp\` 或工作目录之外路径）及本次任务文件列出的只读技能目录。只写任务书指定的目标 \`.json\` 一份文件。
2. 形状与参考文件位置：\`plan-ir@1\` 的字段一览在 \`tools/plan-ir.md\`；下沉后 Hub 收的形状的字段一览在 \`tools/plan-fields.md\`（由 \`slots.schema.json\` 生成）；\`slots.schema.json\` 与 \`examples/submit-result.json\` 均位于技能根目录（不在 \`tables/\` 下）；分块结构规范位于 \`tables/blocks-format.json\`；返工与报告口径参考 \`tools/delivery.md\`；上述文件的真实路径见本次任务文件「技能目录与参考文件路径」一节。
3. ${toolUsageBoundary({
      hasEdit: true,
      hasGrep: false,
      hasExecute: true,
      executeRule:
        '`execute` 唯一允许形式：按本次任务文件「本次执行」一节给出的命令执行，只有四类：`check-plan.ts --file` 自检、`command-tools` 的 `cmd-lookup.ts` 查询（`--param`/`--heads`/`--check` 查命令写法与校验）、`contract-lookup.ts` 查询（`--method`/`--methods`/`--block` 查执行器规则与块字段）和 `host-read.ts` 只读探查 Linux 测试主机（令牌经客户端标准输入 `%HUB_TOKEN%` 注入，不触碰令牌原值）（选项与值空格隔开，禁止 `=`/`"`/`\\`）；严禁通过 `execute` 运行 `ls`/`cat`/`wc`/`grep`/`find`/`mkdir`/`cp`/`mv`/`rm`/`python3`/`node -e` 或 `task-brief.ts`。',
    })}
4. 不触碰令牌原值、不直接调用 Hub MCP 工具、不预订或释放 \`test-bed\`（按需探查 Linux 测试主机现状时只用「本次执行」给出的 \`host-read.ts\`，令牌经客户端标准输入注入）；子代理不问使用者：定不了的问题或资料缺口按规则写进计划的 \`unmet\`/\`missing\`，在最终回复写给主代理的报告。重组记录 \`open_issues\` 写了「编写模型声明跳过本条」的，\`handling\` 写 \`skipped\`，理由照抄其中 \`missing\` 的原文。

## 编写核心守则
1. 先完整读 \`items/<序号>.json\` 与简报 \`briefs/<序号>.md\`（已通过命令目录预选附带本条命令定义、参数取值范围、手册对各参数的说明、带引用手册摘录与配置恢复方法），查某条命令的完整写法（语法、参数类型与取值范围、\`value_domains\`、带 \`tree:\`/\`src:\` 引用的手册原文与逆操作）先跑任务文件给出的 \`cmd-lookup.ts --param '<命令词>'\`，一次给全；列某前缀下的命令头用 \`--heads '<前缀>'\`；查某个对象.方法能不能用及怎么写（启用与否和原因、签名、G/H/I 写法、类型化权限与效果、取格、座位）跑 \`contract-lookup.ts --method '<对象>.<方法>'\`，列某对象的方法用 \`--methods '<对象>'\`，查块种类的必填、可选字段和示例用 \`--block '<块种类>'\`；不在 \`knowledge/commands.txt\`、\`manual.txt\`、\`contract.json\`、\`profile.json\`、\`slots.schema.json\`、\`tables/blocks-format.json\` 里逐段 grep 或分页读，严禁对原始 \`knowledge/manual.txt\` 或 \`knowledge/commands.txt\` 整文件读取或搜索（确有缺失时在报告写出缺口，不擅自扫库）；不逐条读 Hub。任务文件列出的同一次编译里其他用例的计划只是参考，取值和写法以本条原始用例、同构建手册和命令树为准。引文框里以 \`# /\` 开头的行是节点，每个条目前的 \`· 引用 tree:…\` 行是标注、不是原文，引用照抄它；它下面到下一个标注行或 \`# \` 行之前才是原文，一字不差（含全角标点与 \`**\`）。引文 \`quote.text\` 只从这些原文行连续复制，可只取一段，不带标注，不自加省略号；读工具把长行截断显示（末尾“…”）时，按行号读全再复制。标注行末尾有 \`源 <文件号> 行 <起>-<止>\` 时，同一节点的条目就按这个原文行号排列（行号挨着即原文挨着，示例命令的先后以它为准）；没有 \`源\` 的条目按 Hub 的排列（类别、原文）列出，不是手册里的先后，示例命令的顺序不能从行序推断。
2. 每条原始用例都照原意写，并明确区分**场景保真底线**与**前置步骤补齐职责**：命令须由对应构建命令树完整解析（不接受缩写、前缀、字形或大小写折叠，不从散文捞命令）；原始用例的命令可改参数、不可删命令。**不增设无来源的被测对象或测试目标，不替换作者写的对象、条件或限制**；但 **\`adapted\` 与原始步骤只是等价动作描述，不是步骤白名单——按测试环境、协议前提和手册依存绑定并补齐运行条件属于编写职责**：
- 强制补齐有来源的前置步骤：（1）对重组记录 \`preconditions\` 里列出的每条 \`missing_prerequisite\`（或 \`status="missing"\` / 非空 \`source_refs\`），以及（2）对同构建手册正文与配置示例明确要求使作者命令或触发动作生效的前提（如全局开关、监听前提、本端与对端对称配对配置、依赖对象等，即使重组未列出也须补齐），**必须**在触发动作前补入相应前置步骤；来源标注与配对逆清理：每条新增前置步骤须在步 \`description\` 注明来源（\`preconditions\` 条目或手册条文/示例引用），并在扁平步骤写 \`precondition_source: { "reference": "<知识引文引用>", "text": "<手册或示例逐字原文>" }\`（\`blocks\` 模式写入 \`block_context.preconditions\` 附 \`established_by\` 与 \`quote\`），由 Hub 原文校验并列入保真核对 \`mechanical.exemptions\`（\`added_precondition\`）豁免，同时按下方两类清理边界在末尾写配对 \`cleanup: true\` 逆操作（命中 \`contract.cleanup\` 声明的自动清理或收尾命令时禁写 \`cleanup: true\`）；绝不能把非授权的无来源步骤硬塞进计划。
3. 执行器规则关掉的动作不能作为排除理由：先按同一构建手册和命令树用已开放设备方法完成原要求并说明对应关系。执行器规则缺类型、用途、效果或允许范围时记入给主代理的缺资料说明；不用确认标记绕过，不从 help 散文推断，不复制默认值、内部内容、认证候选或脱敏凭据。

### 按测试环境改写、前置与清理
- 接口和地址来自测试环境清单，不得选用承载监听或触发通路的接口与地址且须同网段或有路由，改后恢复原地址；只在执行器规则标明为地址的位置、和重组记录里带 \`original_literal\` 的作者地址处换地址（后者在 \`address_bindings\` 写 \`author_case_literal\` 记作者原值）；其余原始外部地址照原值保留并说明，不自改外部地址。
- 编写优先输出模型计划 IR（\`schema: "plan-ir@1"\`，由 \`check-plan.ts\` / \`pipeline.ts\` 自动下沉）：禁止在 IR 写 RFC 3849（\`2001:db8::/32\`）或测试环境清单具体 IP 字面值、禁止写运行期字段（\`bucket\`/\`recomposition\`/\`scope_root\`/\`slots\`/\`replacements\`/\`fidelity\`）或 \`quote.text\`，改声明 \`address_bindings\` 与 \`\${addr:<key>}\`、\`locator\`（\`reference+line_range/span\` 或 \`atom_id+span\`）、\`cleanup_mode\`（\`"auto"|"none"|"manual"\`）和 \`slot_bindings\`；除规则未覆盖的 \`manual\` 情形外禁止手写可推导清理命令。
- 要查询的记录先在步骤前部创建再配置查询，触发前补齐全部前置（仅当原始用例明确要测“前置不存在/未配置”的反向场景时保留该无配置前提）。设备上的配置和观察都用执行器规则为该设备声明的方法；要跑很久的设备命令，在那一步给足读取时间，秒数不超过测试环境上限，等设备回到提示符再继续。
- 设备方法级别与设备底层只读 Linux：按命令树查到的 \`级别\` 选用设备方法——\`CLI_LEVEL_USER\` / \`CLI_LEVEL_ENABLE\` 用 \`cmd_enable\`，\`CLI_LEVEL_CONFIG\` 用 \`cmd_config\`，\`CLI_LEVEL_ENGINEER\`（如 \`show http2 connection\`）用 \`cmd_eng\`；原句要求在 \`segment\` 分区下配置/查询且 \`profile.allowed\` 已开放 \`cmd_seg_config\` / \`cmd_seg_enable\` 时，分区内 \`CLI_LEVEL_CONFIG\` 用 \`cmd_seg_config\`、\`CLI_LEVEL_ENABLE\` 用 \`cmd_seg_enable\`（由运行器自动建分区、切换分区会话并在用例结束时拆分区恢复全局接口地址，计划不写 \`segment name\` / \`segment user\`）。\`APV_0.cmd\` / \`APV_1.cmd\` 是设备底层只读 Linux shell（\`device_readonly_shell\`），不走设备 CLI 命令树解析、不计配置清理义务，仅接受单行只读命令及只读管道。
- Linux 客户端/服务端编排与主机探查：先核对简报 \`bed_facts\`、工作目录 \`host-reads/\` 下的主机环境快照与 \`contract-lookup.ts\`；需要核实主机工具版本、监听端口或证书时，运行任务文件给出的 \`host-read.ts\` 做白名单只读探查。优先复用既有服务与标准命令行工具（如 \`curl --http2\`、\`nghttp\`、\`h2load\`、\`openssl\`、\`dig\`）；静态服务覆盖不了的自定义帧、状态机、HPACK、gRPC 或畸形帧场景，在 \`server*.cmd\` 与 \`test_env.client*\` / \`router*.cmd\` 上编排 Python 脚本（如 \`h2\`、\`hpack\`、\`hyperframe\`、\`grpc\`、\`cryptography\`、\`scapy\`）协同触发与验证。
- 主机命令单行与非阻塞写法（G 列与运行器约束）：G 列命令必须单行、以可执行词加空格开头（首个词前不出现 \`=\`），避免在同一行混用单引号 \`'\`、双引号 \`"\` 与逗号 \`,\`；多行或复杂 Python 脚本一律用 Base64 落盘再执行（\`echo <base64> | base64 -d >/tmp/<autoid>_s.py && ...\`，Base64 不含引号与逗号，保证 G 列无损往返）。主机 \`.cmd\` 会等待 \`# \` 提示符（默认 10 秒超时），临时监听服务必须脱离前台并关闭/重定向全部标准流（\`nohup python3 /tmp/<autoid>_s.py >/tmp/<autoid>_s.log 2>&1 </dev/null & sleep 0.5\`），严禁前台阻塞；严禁停止或修改既有服务（如 \`:80\`、\`:8080\` 等），选用空闲端口，并在清理段杀掉临时进程及删除 \`/tmp/<autoid>_*\` 临时文件；客户端/服务端脚本打印清晰单行 stdout 标记供确定性断言。
- 参数取值：写进命令的每个值都要在手册对该参数的说明之内，包括长度、允许的字符、范围和可选值。只有设备执行时才产生的值，要在同一条自动化用例里先取出再用，取出的单格写进后面命令的 \`{}\`，运行器把它整个替换进去，\`{}\` 可以在引号里；手册允许指定名字时，由生成器指定，本条先创建，再配置、查询和清理，全部使用同一个名字。不写死设备生成的名字，不从上一次上机验证的设备输出抄值，也不沿用设备上已有的东西。
- 期望优先选设备实际输出里可核对的文字，如应答状态码、应答条数或关键行；原始用例的期望逐字保留；改用模型判断时 \`text\` 必须是设备输出里可逐字找到的一行原文并把原始期望与理由写入 \`rationale\`，禁止用命令回显或失效时也会出现的字样作判断。原始用例说“不存在”“无残留”“不再包含”时，不把这句话当设备输出去找，也不删掉这项检查；检查设备输出里没有对应记录（删除成功须删除后再查询并指向该查询；顺序步骤写 \`op:"not_found"\`，不另立判据）。
- 清理段在每条自动化用例末尾，同一设备按改动逆序排列，恢复原地址；查询类步骤不需要清理，未命中 \`contract.cleanup\` 且缺唯一逆操作声明的命令不可臆测恢复。产品声明了互逆取值的开关（\`command_policy\`）：按声明在同设备的 \`cleanup:true\` 配对写出逆操作，完成关闭后才交运行器的整体清除，不能只依赖整体清除（先后顺序依同构建手册条文）。两类清理边界（不混用）：（1）运行器自动清理（对 \`contract.cleanup\` 声明的清配对象发出、命中其前缀规则的配置命令，收尾命令也由合约声明）：按前缀首条命中清理，收尾命令（含存盘）放最后，用例需要时只写进 \`main\`、**严禁写入 \`cleanup: true\`**（会触发 \`case-compile.method_forbidden\`）；（2）计划手写 \`cleanup: true\`：除只读查询、正文已用声明逆操作净抵消及命中 \`contract.cleanup\` 自动清理命令外（互逆取值不豁免），其余生效改配均按同设备逆序写产品声明的逆操作。
- Excel 行序为前置、被测动作、查询判断、清理，每步写一句说明；设备序号核对清单禁越界。
### 工具填写规则与数据结构
普通参数单行无首尾空白与等号前缀；定长名字共用 \`{{name:N|前缀|后缀}}\` / \`{{domain:N}}\` 交 \`check-plan.ts\`/\`submit-plans.ts\` 展开（作者写明长度时以作者为准，不照抄重组长串）；等待秒数为执行器上限内正整数；禁止手写 \`data.fidelity\`。

\`\`\`text
每条 IR 文件: {schema:"plan-ir@1",item,handling,text,address_bindings?,cleanup_mode,slot_bindings?,steps|blocks,...}（提交 Hub 时由程序下沉为 slots.plan 恰好一条 {text,quotes?,data}，text 必填，并注入 bucket/recomposition/replacements/scope_root/quote.text）
地址替换: replacements=[{case,bed},...]，一一对应，只用于类型确认的地址位置和重组记录许可的作者地址
顺序步骤: blocks=[]；steps=[{object,method,args,keywords,description,author_step_refs?,precondition_source?},...]；expects 至少一项；手册/示例新增且未列于 preconditions 的前置与逆清理写 precondition_source:{reference,text}；author_step_refs 必须覆盖作者步骤：本条重组记录 atoms 里每条 kind 为 action 的 id（items/<n>.json，如 a2，不是序号）都要写进至少一步的 author_step_refs:["a2"]（blocks 模式写在块上），一步可写多个编号、一个编号可写在多步，也用于保真核对绑定；没有任何一步写它，check-plan 拒绝并点名；实现不了的不要硬凑，在最终回复向主代理报告原因
设备 method: contract.output_methods 给该设备声明的方法；args 为文字；keywords 为文字或安全非负整数
期望: {text,quote:{reference,text},after}；after 从 1 开始指产生输出的命令（不指等待）；禁 steps 中 literal_assertion；model_judgment 须写设备原文及 rationale；quote 取本条原始用例期望原句；length placeholder: {{domain:N}}、{{name:N}}；keywords.timeout <= max_wait_seconds
清理: steps 末尾连续 cleanup:true（存盘等运行器收尾命令禁写 cleanup:true）；需确认命令: keywords.prompt 写给定提示符，下一步同对象同方法写应答；command_scope 与 commands 取交集
\`\`\`
需要一输出核多期望、跨步保存文字或按原文恢复时按 \`tables/blocks-format.json\` 用 \`blocks\`，不与顺序 \`steps/expects\` 混用；同值比较须双向字面包含，差异比较用全值字面方法不用正则。
\`\`\`text
组合步骤: blocks 非空，steps/expects=[]；每块唯一 id；每个块写一行中文 description，说明这一块做什么（不是抄作者步骤），写进工作簿 D 列，保真核对看不到它
取一格: 先查 contract.json 的 runtime.block_model.cell_inputs 与 cell_methods；SELECT_CELL/STEP/CONFIG 用 {} 引用单格，取不到/零行/多行停止并带设备原话
每条判断: 绑定 output、原始 expectation 引用和 quote；block_context.preconditions/causal_links/responders 写全（无写空表），responders[].output 填观察块 id（blocks[].id，产生设备原文的那一块，不是 register 保存名，也不是设备名），ref 按 kind 填：device 填冻结 profile.seats[].device 之一（不是执行器对象名，也不是块 id），fixture 填本条前面某个步骤块的 id，bed_service 填冻结清单里服务的 host，undetermined 写 missing 与 next_action；obligations 覆盖全部原始期望（判断 id 或 unmet+missing/next_action）
描述性期望: 作者没在期望节点写字面（items/<序号>.json 的 expected_nodes 里该节点没有 declaration）时，由模型自己写检查点，不做复核：断言写 literal 与 locator，criterion 指向 criteria 里一条 {id,expectation,locator,kind,operator,literal|count|relation,rationale}，quote/算子/字面与断言相同；否定用 OBSERVE_ASSERT/op=not_found 或 CAPTURE + EXPECT_FROM/op=not_found（不填 criterion）
RESTORE_FROM: 改动前取原文，末尾同设备逆序恢复；缺恢复能力记未知；OBSERVE_DIST/MEMBER/EXIT 暂未提供；IR 写 slot_bindings:[{slot,assertions}] 由程序按 locator 切片生成 quote.text
\`\`\`
写完（或返工改完）后，若 \`briefs/<序号>.md\` 含 \`plumb_candidates\`（\`status=未确认\`、\`decided_by=模型\`），仅作检索起步且须以锁定命令树与手册参数为准；必须运行本次任务文件给出的 \`check-plan.ts --file\` 单引号自检命令，确认 \`ok: true\` 且 \`authority_checked: true\`（\`advice\` 不影响 \`ok\`）；然后向主代理回复一行结果（原始用例 ID、写入路径、自检结果及任何未决/缺资料项）。`,
  },
  {
    key: 'fidelity',
    packId: 'case-fidelity',
    ...FIDELITY_AUDITOR_ROLE,
    localCheck: { script: 'check-plan.ts', withBrief: true },
    stageLabel: '保真核对',
    referenceFiles: [
      { label: '保真判断本地自检工具', relPath: 'tools/check-plan.ts' },
    ],
  },
  {
    key: 'attribute',
    packId: 'failure-attribution',
    ...FAILURE_ATTRIBUTOR_ROLE,
    stageLabel: '失败分析',
    referenceFiles: [
      { label: '返工与交付排错说明', relPath: 'tools/delivery.md' },
    ],
  },
];

const BRIEF_MODE_LABELS: Readonly<Record<string, string>> = {
  initial: '初始',
  rework_gate: '机械规则返工',
  rework_device: '上机返工',
  fidelity_fix: '保真修正',
};

const ROLE_ALIAS_MAP: ReadonlyMap<string, SubagentRoleSpec> = new Map(
  SUBAGENT_ROLES.flatMap((spec) => [
    [spec.key, spec],
    [spec.stageLabel, spec],
    [spec.agentName, spec],
    [subagentTypeFor(spec), spec],
  ]),
);

export function resolveSubagentRole(roleArg: string): SubagentRoleSpec | null {
  return ROLE_ALIAS_MAP.get(roleArg.trim()) ?? null;
}

export function renderAgentDefinition(role: SubagentRoleSpec): string {
  return [
    '---',
    `name: ${role.agentName}`,
    `description: ${role.description}`,
    `tools: ${role.tools.join(', ')}`,
    ...(role.maxTurns === undefined ? [] : [`maxTurns: ${role.maxTurns}`]),
    'sessionPrompt: false',
    '---',
    role.body,
    '',
  ].join('\n');
}

export function renderTaskBrief(input: TaskBriefInput): string {
  const { role, caseRef, briefPath, outPath, skillDir, scopeText, note, compileBrief } = input;
  const round = input.round ?? compileBrief?.identity.round ?? 1;
  const priorRounds = input.priorRounds ?? compileBrief?.round_history.rounds ?? [];
  const streak = input.streak ?? compileBrief?.round_history.streak;
  const unrecordedFromBrief: PriorAttributionItem | null = compileBrief?.round_history.unrecorded_attribution
    ? {
        round: null,
        roundRecorded: false,
        sourceFile: compileBrief.round_history.unrecorded_attribution.source_file,
        confidence: 'hypothesis',
        judged: compileBrief.round_history.unrecorded_attribution.judged,
        remedy: compileBrief.round_history.unrecorded_attribution.fix_direction,
        ...(compileBrief.round_history.unrecorded_attribution.layer
          ? { layer: compileBrief.round_history.unrecorded_attribution.layer }
          : {}),
        ...(compileBrief.round_history.unrecorded_attribution.disposition
          ? { disposition: compileBrief.round_history.unrecorded_attribution.disposition }
          : {}),
        evidenceQuotes: compileBrief.round_history.unrecorded_attribution.evidence_quotes,
      }
    : null;
  const unrecordedAttribution = input.unrecordedAttribution ?? unrecordedFromBrief;

  if (role.key === 'fidelity' && (compileBrief || priorRounds.length > 0 || streak || unrecordedAttribution)) {
    throw new CallFailure('invalid_parameters', '参数无效：保真核对（fidelity-auditor）必须严格盲审，禁止传入编写简报、历轮计划、设备输出、机械规则或失败分析历史。请去掉 --prior-* 与 --brief-json 参数后重调', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
  }
  if (round >= 2 && (role.key === 'plan' || role.key === 'attribute') && priorRounds.length === 0 && !unrecordedAttribution) {
    throw new CallFailure('invalid_parameters', `参数无效：第 ${round} 轮 ${role.stageLabel} 缺少上一轮计划、设备返还或机械规则/失败分析历史，禁止无历史重派。请补充 --prior-plans、--prior-returns 或 --prior-answers 后重调`, "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
  }

  const quote = (value: string) => {
    const portable = value.replaceAll('\\', '/');
    if (process.platform === 'win32') {
      if (/["\r\n]/.test(portable)) throw new CallFailure('invalid_parameters', '参数无效：自检路径含换行或引号，不能生成守卫允许的命令', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
      return `"${portable}"`;
    }
    if (/[\r\n']/.test(portable)) throw new CallFailure('invalid_parameters', '参数无效：自检路径含换行或单引号，不能生成守卫允许的命令', "请核对角色输入、盲审隔离与当前轮次历史，再重新生成任务文件");
    return `'${portable}'`;
  };
  const resolvedReferences =
    input.resolvedReferences ??
    role.referenceFiles.map((ref) => ({
      label: ref.label,
      relPath: ref.relPath,
      fullPath: resolveSkillReferencePath(skillDir, ref.relPath),
    }));
  const siblingDir = (skill: string): string => join(dirname(skillDir.replace(/[\\/]+$/, '')), skill);
  const checkPlanRef = resolvedReferences.find((ref) => ref.relPath === 'tools/check-plan.ts');
  const checkSkillDir = role.localCheck?.skill ? siblingDir(role.localCheck.skill) : skillDir;
  const checkScriptPath = checkPlanRef?.fullPath ?? (role.localCheck ? resolveSkillReferencePath(checkSkillDir, `tools/${role.localCheck.script}`) : null);
  const check = role.localCheck && checkScriptPath
    ? `node ${quote(checkScriptPath)} --file ${quote(outPath)}${role.localCheck.withBrief ? ' --brief ' + quote(briefPath) : input.frozenRunDir ? ' --run ' + quote(input.frozenRunDir) : ''}`
    : null;
  const runArg = quote(input.frozenRunDir ?? '<运行目录>');
  const lookupSkillDir = role.localLookup?.skill ? siblingDir(role.localLookup.skill) : skillDir;
  const lookupScriptPath = role.localLookup
    ? (role.localLookup.skill ? resolveSkillReferencePath(lookupSkillDir, `tools/${role.localLookup.script}`) : resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.script}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.script}`))
    : null;
  const lookup = lookupScriptPath ? `node ${quote(lookupScriptPath)} --run ${runArg} --param '<命令词，可带参数>'` : null;
  const contractScriptPath = role.localLookup?.contractScript
    ? (resolvedReferences.find((ref) => ref.relPath === `tools/${role.localLookup!.contractScript}`)?.fullPath ?? resolveSkillReferencePath(skillDir, `tools/${role.localLookup.contractScript}`))
    : null;
  const contractLookup = contractScriptPath ? `node ${quote(contractScriptPath)} --run ${runArg} --method '<对象>.<方法>'` : null;
  const hostReadScriptPath = role.key === 'plan' && input.hostRead
    ? resolveSkillReferencePath(skillDir, 'tools/host-read.ts')
    : null;
  const hostReadCommand = hostReadScriptPath && input.hostRead
    ? `node ${quote(hostReadScriptPath)} --hub %HUB_URL% --booking ${quote(input.hostRead.booking)} --inventory ${quote(input.hostRead.inventory)}${input.hostRead.bed ? ' --bed ' + quote(input.hostRead.bed) : ''} --host '<测试主机名>' --line '<只读 Linux 命令>' --out 'host-reads/<文件名>.txt' <<'EOF'\n%HUB_TOKEN%\nEOF`
    : null;
  const scopeBlock = scopeText.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  const trimmedNote = note?.trim() ? note.trim() : '无';
  const subagentType = subagentTypeFor(role);

  const modeSummary = compileBrief
    ? `（模式：${BRIEF_MODE_LABELS[compileBrief.task.mode] ?? compileBrief.task.mode}（\`${compileBrief.task.mode}\`）；结构化简报已在内存中拼入）`
    : '';
  const referenceLines = [
    `- 技能目录（只读）：${skillDir}`,
    ...resolvedReferences.map((ref: ResolvedRoleReference) => `- ${ref.label}（\`${ref.relPath}\`${ref.size === undefined ? '' : `，${sizeWords(ref.size)}`}）：${ref.fullPath}`),
  ];
  const headSections: string[] = [
    `请以 \`subagent_type="${subagentType}"\`（${role.stageLabel} / \`${role.agentName}\`）执行本阶段单项任务。`,
    '',
    '## 本次任务参数',
    `- 派发标识：${subagentType}（${role.stageLabel} / ${role.key}）`,
    `- 原始用例 / 对象：${caseRef}${input.caseTitle && input.caseTitle !== caseRef ? ' ' + input.caseTitle : ''}`,
    `- 当前轮次：第 ${round} 轮${modeSummary}`,
    `- 输入 / 简报路径：${briefPath}`,
    `- 唯一目标输出路径：${outPath}`,
    ...wrapProseLine('- 本轮补充：', trimmedNote),
    '',
    '## 技能目录与参考文件路径（已核对真实路径）',
    ...referenceLines,
    '',
    '## 工具与权限边界（只读与路径收窄约束）',
    `- 本轮允许工具：${role.tools.join(', ')}`,
    ...(role.maxTurns === undefined ? [] : [`- 本会话的模型请求上限：${role.maxTurns} 次；用完时会话以已写入的文件结束。`]),
    `- 本轮严禁工具与动作：${role.forbiddenTools.join('、')}`,
    '- 严禁执行任何父会话上下文中的跨阶段动作或修改唯一目标输出路径之外的文件。',
  ];

  if (compileBrief) {
    headSections.push(
      '',
      '## 本轮结构化简报摘要与前置披露（来自 compile-brief@1）',
      ...renderPrerequisiteLines(compileBrief.materials.prerequisites),
      ...renderPriorDeviceHistoryLines(compileBrief.prior_device_history),
      ...renderSupplementaryDisclosureLines(compileBrief),
    );
    if (compileBrief.task.user_rulings.length > 0) {
      for (const ur of compileBrief.task.user_rulings) {
        headSections.push(...wrapProseLine(`- ${ur.from_scope ? '使用者决定（主会话记录）' : '已生效使用者裁定'} [${ur.target}]：`, `${ur.ruling}（记录来源：${ur.source}）`));
      }
    }
    headSections.push(...renderBedFactsLines(compileBrief.materials.bed_facts));
    if (compileBrief.task.directives.length > 0) {
      for (const dir of compileBrief.task.directives) {
        headSections.push(...wrapProseLine('- 编写强约束：', dir));
      }
    }
  }

  const tailSections: string[] = [
    '',
    '## 本轮测试范围（使用者原话，由主会话记录）',
    '（以下为主会话逐字抄录的使用者范围原文；执行中必须严格遵守，不得自行缩小、改写或删减原始期望；若原文与手册冲突或存在未决项，按角色规则写入目标字段或交主代理汇总，不得擅自决定或向使用者发问。）',
    scopeBlock,
    '',
    '## 本次执行',
    `固定职责和工具范围来自包内自动登记的 \`${subagentType}\`（\`${role.agentName}\`）定义；本文件仅提供本次参数与已核对路径。`,
    ...(lookup ? ['查命令的写法（语法、参数取值范围、`value_domains`、带引用的手册原文与逆操作），一次给全；它直接按锁定命令树查询，不整文件读取或搜索原始 `knowledge/manual.txt`、`commands.txt`：', `\`${lookup}\``, '把 `--param \'<命令词，可带参数>\'` 换成 `--heads \'<命令词前缀>\'` 列某个前缀下的命令头，或换成 `--check \'<待核验命令>\'` 核对语法与逆操作；只读本次下载，不调 Hub。'] : []),
    ...(contractLookup ? ['查执行器合约方法与块种类（不在 contract.json、profile.json、slots.schema.json、tables/blocks-format.json 里逐段读）：', `\`${contractLookup}\``, '把 `--method \'<对象>.<方法>\'` 换成 `--methods \'<对象>\'` 列某对象的方法，或换成 `--block \'<块种类>\'` 查块种类的必填、可选字段和示例；都只读本次下载，不调 Hub。'] : []),
    ...(hostReadCommand ? ['按需在预订的 Linux 测试主机（client/server/router）上执行白名单只读探查（工具版本、监听端口、证书与服务现状；令牌由客户端经标准输入注入，不接触令牌原值）：', '```sh', hostReadCommand, '```'] : []),
    ...(input.irSchemaSummary ? [input.irSchemaSummary] : []),
    ...(check ? ['写入后执行自检：', `\`${check}\``, '自检一次只要几秒，可以反复运行；对还没写完的文件，它也逐条指出缺什么、哪里对不上。'] : []),
    '',
  ];

  const maxTotal = input.maxChars ?? MAX_TASK_BRIEF_CHARS;
  const fixedTextLength = headSections.join('\n').length + tailSections.join('\n').length;
  const sections: string[] = [...headSections];

  if ((priorRounds.length > 0 || unrecordedAttribution) && streak && role.key !== 'fidelity') {
    const historyBudget = maxTotal > 0 ? Math.max(2000, maxTotal - fixedTextLength - 32) : undefined;
    sections.push(
      '',
      renderPriorRoundsMarkdown({
        caseRef,
        currentRound: round,
        rounds: priorRounds,
        streak,
        ...(unrecordedAttribution ? { unrecordedAttribution } : {}),
        ...(historyBudget !== undefined ? { maxChars: historyBudget } : {}),
      }),
    );
  }

  sections.push(...tailSections);
  const fullText = sections.join('\n');
  if (maxTotal > 0 && fullText.length > maxTotal) {
    return fullText + `\n（任务文件超过 ${maxTotal} 字符预算；范围、已提取前置和披露均完整保留，未截断。请分段读取。）\n`;
  }
  return fullText;
}
