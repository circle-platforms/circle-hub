export const meta = {
  name: 'compile-flow',
  description: 'Compile a test mind map into an automated test workbook and run test execution through delivery: open runs, dispatch recomposition and plan-authoring subagents, merge plans, wait on test execution, analyze failures for rework, assemble delivery, and return done, needs_decision or stopped.',
  whenToUse: 'case-compile: start once after writing scope.md and obtaining a test-bed booking (only subject and optional scope are needed; model defaults to the current Circle session model and the run opener derives the rest). On needs_decision, ask the user and restart with the chosen answer; on stopped, report its reason to the user.',
  phases: [{ title: '创建运行' }, { title: '用例重组' }, { title: '脚本编写' }, { title: '审核' }, { title: '脚本合并' }, { title: '测试执行' }, { title: '失败分析' }, { title: '交付' }],
  commands: [
    'node */tools/open-compile.ts *',
    'node */tools/download-run.ts *',
    'node */tools/pipeline.ts position *',
    'node */tools/pipeline.ts finish-scope *',
    'node */tools/pipeline.ts answer *',
    'node */tools/pipeline.ts set-aside *',
    'node */tools/pipeline.ts inputs *',
    'node */tools/pipeline.ts checkpoint *',
    'node */tools/pipeline.ts init *',
    'node */tools/pipeline.ts resume *',
    'node */tools/pipeline.ts next *',
    'node */tools/pipeline.ts collect *',
    'node */tools/pipeline.ts stop-case *',
    'node */tools/pipeline.ts resume-judge *',
    'node */tools/pipeline.ts rework *',
    'node */tools/pipeline.ts apart *',
    'node */tools/pipeline.ts whole *',
    'node */tools/pipeline.ts reopen *',
    'node */tools/pipeline.ts renew *',
    'node */tools/pipeline.ts booking *',
    'node */tools/pipeline.ts rebook *',
    'node */tools/pipeline.ts compare *',
    'node */tools/pipeline.ts note *',
    'node */tools/pipeline.ts in-force *',
    'node */tools/pipeline.ts left-open *',
    'node */tools/pipeline.ts stop *',
    'node */tools/open-merge.ts *',
    'node */tools/download-returns.ts *',
    'node */tools/submit-plans.ts *',
    'node */tools/device-read.ts *',
    'node */tools/host-read.ts *',
    'node */tools/task-brief.ts *',
    'node */tools/assemble-delivery.ts *',
    'node */tools/assemble-scopes.ts *',
    'node */tools/check-plan.ts --file *',
    'node */tools/check-record.ts --file *',
    'node */tools/cmd-lookup.ts --run *',
    'node */tools/contract-lookup.ts --run *',
    '%HUB_TOKEN%',
    '%PLUMB_API_KEY%',
    '%JEV_API_KEY%',
    'echo %HUB_TOKEN%',
    'echo %PLUMB_API_KEY%',
    'echo %JEV_API_KEY%',
    'EOF',
  ],
  tools: ['read_file', 'write_file', 'edit_file', 'ls', 'glob', 'grep'],
}
// Durable deterministic state graph for one compile inside the workflow VM: side effects go through CLI tools, checkpoints
// persist in compile-checkpoint.json via pipeline.ts checkpoint, sysexits & AIP-151 envelopes drive state transitions and stops.
// What meta declares is what a member would otherwise be asked about call by call: the commands of this script (each of its tools, and the subcommands of pipeline.ts one by one,
// as compile-flow.commands.json lists them), the checks and look-ups the subagents run (the task file of each gives them), the words of the heredoc after the command (Circle reads each
// line of it as a command of its own; Windows uses the corresponding three echo forms for stdin), and the file tools of the subagents. Nothing is declared that the flow does not run.

const EX = { OK: 0, USAGE: 64, DATAERR: 65, UNAVAILABLE: 69, SOFTWARE: 70, TEMPFAIL: 75, NOPERM: 77, CONFIG: 78 }
const LIMIT = 600, MERGE_SUBMIT_WAIT = 480, MERGE_STEPS_MAX = 12, WAIT_SLICE = 420, OPEN_WAITS = 8, UNSENT_TRIES = 3, UNSENT_WAIT = 180
// A test execution is waited for as long as a job may run on the executor (job_seconds of the position), and 44 minutes more for what comes before and after it.
const waitSlices = (s) => Math.ceil((s.job_seconds + 2640) / WAIT_SLICE)
const GRAPH_STEPS_MAX = 256, RECOMPOSE_DIR = 'recompose-run', PLAN_DIR = 'plan-run'
// The pause before a merge the Hub gave no judgement of is handed in once more.
const UNJUDGED_WAIT = 120
// For Circle's display: the subagents sent so far by stage, and the total last said for each stage.
const SENT = { 重组: 0, 编写: 0, 审计: 0, 失败分析: 0 }, SAID = {}
// The cases of those of them that handed back no result, by the same stages, for the last reply.
const LOST = { 重组: [], 编写: [], 审计: [], 失败分析: [] }
// How many of them brought an answer, and how many calls in a row have brought none since: several tell of the model service, one does not.
let answered = 0, inARow = 0
// Circle rejects the call of a subagent with a schema that has used up its model requests, with a message and no code. The message names the field of the role that sets their number, and by that name it is known here.
const REQUESTS_USED_UP = '(maxTurns)'
// What people see of a stage: the title of its phase, what a subagent of it does with a case, and what is then done with the result. The name of every step, of a command and of a subagent, says what is being
// done and begins with 正在. Circle takes that word off a step that is over, so the rest has to read well alone. The stage and the task keep the pipeline's own names in commands and in the state.
const SHOWN = {
  重组: { title: '用例重组', doing: (k) => '正在重组 ' + k + ' 号', ended: (k) => '正在检查 ' + k + ' 号的用例重组记录' },
  编写: { title: '脚本编写', doing: (k) => '正在编写 ' + k + ' 号', ended: (k) => '正在检查 ' + k + ' 号的自动化用例' },
  审计: { title: '审核', doing: (k) => '正在审核 ' + k + ' 号', ended: (k) => '正在记录 ' + k + ' 号的审核结果' },
  失败分析: { title: '失败分析', doing: (k) => '正在分析 ' + k + ' 号为什么没有通过' },
}
// A subagent is named with the mind map's id of its case.
const named = (name, autoid) => (autoid ? name + ' · ' + autoid : name)
const shown = (label, autoid) => { const [stage, k] = label.split(' '); return named(SHOWN[stage].doing(k), autoid) }
const shownEnd = (label) => { const [stage, k] = label.split(' '); return SHOWN[stage].ended(k) }
// The pipeline's name of a task as people say it, in the reason of a stop.
const taskName = (label) => label.replace(/^审计/, '审核')
/** Who does a task of the pipeline, in what a model reads. */
const ROLE = { 重组: 'recomposer', 编写: 'writer', 审计: 'auditor', 失败分析: 'analyst' }
// The workbook that the round is at: the one of all cases, its number where the compile has several, or the only one.
const ofAll = (s) => s.whole?.under_way === true && s.whole.books === 1
const bookOf = (s) => (ofAll(s) ? '全部用例' : s.merge.batch !== undefined ? '第 ' + s.merge.batch + ' 份' : '自动化用例')
const excelOf = (s) => bookOf(s) + (ofAll(s) ? '的' : '') + ' Excel'
// What is done under new versions of the workflows or the manuals with what the compile has.
const ALONG = '正在沿用已做好的内容，交给 Hub 重新检查'
// Cases as the report names them: by the number of the mind map, and by the title too where they are one or two.
const caseOf = (c) => (c.autoid || c.k) + (c.title ? ' ' + clip(String(c.title).replace(/\s+/g, ' ').trim(), 24) : '')
const casesOf = (list, n = list.length) => '用例 ' + (n < 3 ? list.map(caseOf) : list.slice(0, 5).map((c) => c.autoid || c.k)).join('、') + (n > 5 ? ' 等 ' + n + ' 条' : '')
// What people read while a launch runs. Circle shows the last line of the log until there is another one, for half an hour and more: a line on what is over, or on why the flow waits, left them without a word on what was being
// done. So each place of the work has its words for what goes on there, and a line has those of all places: a batch can be on the devices while cases are written. What is over stands in front of them and never alone.
const GOING = { step: '', write: '', device: '', ahead: '' }
let ended = [], lastGoing = ''
const showLine = (last) => {
  const goes = last ?? Object.values(GOING).filter(Boolean).join('；')
  if (goes && (goes !== lastGoing || ended.length)) { log([...ended, goes].join('。')); ended = []; lastGoing = goes }
}
/** What goes on at a place from here on; without words nothing does any more. */
const now = (place, words = '') => { GOING[place] = words; showLine() }
/** What is over, and the place where it went on. It is said with what goes on elsewhere, or with what is begun next. */
const over = (words, place) => { if (place !== undefined) GOING[place] = ''; ended.push(String(words).trim().replace(/[。；]+$/u, '')); showLine() }
/** A step of the graph begins, and nothing of the one before it goes on. */
const begin = (words) => { for (const place of Object.keys(GOING)) GOING[place] = ''; now('step', words) }
// Said to a subagent that hands its result back through a schema. What the fields hold is said in the schema alone, and what an analyst writes in them in its role.
const HAND_BACK = 'Hand the task back with structured_output, not with a reply. The call ends your work on this case.'
const WRITER_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['outcome', 'reason'],
  properties: {
    outcome: { type: 'string', enum: ['written', 'blocked'], description: 'written: the plan file holds the plan you hand in, and its self-check has run. blocked: an obstacle keeps you from handing in a plan.' },
    reason: { type: 'string', description: 'When blocked, the obstacle you observed, in one or two Chinese sentences without credentials or command output. When written, empty.' },
    leaves_out: { type: 'string', description: 'Optional, with outcome written: what the plan does not do of what the author asks for, or does not do any more that an earlier plan of this case did for it, and why, in one or two Chinese sentences for the user.' },
  },
}
// The pipeline names the kinds of checks that a plan can have and the executor of the run does not, from the contract of the run. Only where there are any can a writer hand one back.
const writerSchema = (lacks) => (lacks?.length ? { ...WRITER_SCHEMA, properties: { ...WRITER_SCHEMA.properties, lacking_check: { type: 'string', enum: lacks, description: 'Optional, and only with outcome blocked: the check that an expected result of the author needs and this executor does not have.' } } } : WRITER_SCHEMA)
// What a step of the pipeline brought, in fields (`came`, tools/pipeline.ts), in words for people. What a tool prints is for a model, and no line here repeats it.
const some = (of) => casesOf(of.cases, of.n)
const APART = (f) => (f.passed ? '已经全部通过的 ' + f.passed + ' 份照这样交付，其余用例' : '') + (f.to_run ? '各份分开执行，通过后交付' : '用各份分开执行时通过的 Excel 交付')
/** Why the cases do not run in one workbook. */
const NOT_WHOLE = {
  time: (f) => (f.workbooks ? '全部用例要分成 ' + f.workbooks + ' 份，其中一份' : '全部用例合在一起') + '要执行' + (f.more ? ' ' + Math.ceil(f.seconds / 60) + ' 分钟以上' : '约 ' + Math.ceil(f.seconds / 60) + ' 分钟') + '，超过这套测试环境一次执行的时限 ' + Math.floor(f.limit / 60) + ' 分钟',
  cut: (f) => '全部用例合在一起执行，到了这套测试环境一次执行的时限 ' + Math.floor(f.limit / 60) + ' 分钟还没有执行完', rows: () => '一份 Excel 放不下全部用例',
  refused: () => '全部用例合在一起的 Excel 没有通过检查', unsent: () => '全部用例合在一起的 Excel 没有发到设备',
}
const CAME = {
  all_passed: (f) => f.cases + ' 条用例都已经通过' + (f.left_out ? '，' + f.left_out.n + ' 条不再执行（' + some(f.left_out) + '）' : ''),
  whole_begun: (f) => '第 ' + f.n + ' 次把全部用例合在一起执行：' + f.cases + ' 条用例合成 ' + f.books + ' 份 Excel' + (f.rewritten ? '；上次没有通过的 ' + f.rewritten.n + ' 条先重新编写（' + some(f.rewritten) + '）' : '')
    + (f.left_out ? '；' + f.left_out.n + ' 条不放进（' + some(f.left_out) + '）' : '') + (f.passed ? '；' + f.passed + ' 条所在的 Excel 已经全部通过，不再执行' : ''),
  whole_passed: (f) => f.cases + ' 条用例合在一起执行，全部通过',
  whole_failed: (f) => (f.n ? '第 ' + f.n + ' 次把全部用例合在一起执行，' + [...(f.failed ? [f.failed.n + ' 条没有通过（' + some(f.failed) + '）'] : []), ...(f.not_proven ? [f.not_proven + ' 条没有得出结论'] : []), ...(f.not_reached ? [f.not_reached + ' 条没有执行到'] : [])].join('，') + '；' : '') + '不再合在一起执行，' + APART(f),
  whole_ended: (f) => NOT_WHOLE[f.why](f) + '；' + APART(f),
  whole_not_again: (f) => '这些用例以前合在一起执行过 ' + f.times + ' 次，没有一次全部通过；不再合在一起执行，' + APART(f),
  whole_records: () => '全部用例的重组结果已经合到一起',
  nothing_to_run: (f) => (f.cases ? f.cases.n + ' 条没有可以执行的自动化用例（' + some(f.cases) + '）；' : '') + '不再合在一起执行，' + APART(f),
  plans_refused: (f) => f.cases.n + ' 条新写的自动化用例没有通过 Hub 检查，要重新编写（' + some(f.cases) + '）',
  split: (f) => 'Hub 两次都没有给出第 ' + f.batch + ' 份的检查结论，分成' + f.parts.map((part) => '第 ' + part.batch + ' 份（' + part.cases + ' 条）').join('和') + '分别检查',
  unjudged: (f) => 'Hub 两次都没有给出' + some(f.cases) + ' 的检查结论，先放下' + (f.beside ? '，和它同一份的其余 ' + f.beside.n + ' 条也没有结论，一起放下（' + some(f.beside) + '）' : '') + '；继续处理其他用例',
  still_waiting: (f) => '先放下的 ' + f.cases + ' 条这次不处理，还有 ' + f.others + ' 条用例所在的 Excel 没有全部通过',
  ruled: (f) => f.cases.n + ' 条您已认定是设备的缺陷，不再重新编写（' + some(f.cases) + '）',
  none_waiting: () => '没有先放下的用例',
  taken_up: (f) => ['其他用例都已结束', ...(f.waited ? ['先放下的 ' + f.waited.n + ' 条继续处理（' + some(f.waited) + '）'] : []), ...(f.withdrawn ? ['您不再认定是设备缺陷的 ' + f.withdrawn.n + ' 条重新编写（' + some(f.withdrawn) + '）'] : []),
    ...(f.decided ? ['您写了决定的 ' + f.decided.n + ' 条照决定重新编写（' + some(f.decided) + '）'] : [])].join('；'),
  device_defects: (f) => f.cases.n + ' 条是设备缺陷，不再执行（' + some(f.cases) + '）',
  runs_again: (f) => f.cases.n + ' 条后来通过的自动化用例绕开了设备出错的地方，换回原来没有通过的那一份再执行，不重新编写（' + some(f.cases) + '）',
  later_stands: (f) => f.cases.n + ' 条原来的自动化用例再执行以后，没有确认是设备缺陷，仍用后来通过的那一份（' + some(f.cases) + '）',
  nothing_to_compile: (f) => '没有需要继续编译的用例：' + [...(f.ruled ? [f.ruled + ' 条您已认定是设备的缺陷'] : []), ...(f.defects ? [f.defects + ' 条是设备缺陷'] : []), ...(f.unsupported ? [f.unsupported + ' 条设备不支持，手册或规格书也这样写明'] : []), ...(f.lacking ? [f.lacking + ' 条要等执行器有需要的检查'] : []),
    ...(f.conflicts ? [f.conflicts + ' 条用例和手册或规格书不一致，已经放弃'] : [])].join('，'),
  same_manuals: () => '手册和命令树没有变化，继续原来的编译',
  same_documents: () => '测试环境的规则和配置只换了编号，内容没有变化，继续原来的编译',
  rebooked: () => '原来的测试环境预订已经到期或者释放，改用新的预订',
  renewed: (f) => (f.recompose
    ? '手册、命令树或用例重组工作流已更新：' + (f.taken ?? 0) + ' 条用例沿用重组结果并重新检查，其中 ' + (f.plans ?? 0) + ' 条的自动化用例也沿用' + (f.recomposed_again ? '；' + f.recomposed_again + ' 条重新做用例重组' : '')
    : (f.documents ? '测试环境的' + (f.documents.map((slot) => DOCUMENTS[slot]).join('、') || '规则或配置') + '有了新版本：' : '编译工作流已更新：') + (f.carried ?? 0) + ' 条写好的自动化用例沿用' + (f.audited_again && f.audited_again === f.carried ? '，重新检查和审核' : '并重新检查' + (f.audited_again ? '，其中 ' + f.audited_again + ' 条重新审核' : '')))
    + (f.passed_before ? '；' + (f.recompose ? f.passed_before + ' 条以前' : f.passed_before === f.carried ? '以前都' : '其中 ' + f.passed_before + ' 条以前') + '已经通过，交付前再执行一次' : '') + (f.back ? '；以前停下或没有放进编译的 ' + f.back + ' 条重新加入' : '') + (f.corrected ? '，其中' + some(f.corrected) + ' 引用的手册原文已经改了' : '')
    + (f.checks_now ? '，其中' + some(f.checks_now) + ' 需要的检查执行器现在有了' : '') + (f.withdrawn ? '，其中' + some(f.withdrawn) + ' 您不再认定是设备的缺陷' : '') + (f.conflicts ? '；' + f.conflicts.n + ' 条用例和手册或规格书不一致，放弃（' + some(f.conflicts) + '）' : '')
    + (f.defects ? '；' + f.defects.n + ' 条是设备缺陷，不再编写（' + some(f.defects) + '）' : '')
    + (f.runs_again ? '；' + f.runs_again.n + ' 条后来通过的自动化用例绕开了设备出错的地方，换回原来没有通过的那一份再执行（' + some(f.runs_again) + '）' : '')
    + (f.unsupported ? '；' + f.unsupported.n + ' 条设备不支持，手册或规格书也这样写明，不再编写（' + some(f.unsupported) + '）' : '') + (f.ruled ? '；' + f.ruled.n + ' 条您已认定是设备的缺陷，不再重新编写（' + some(f.ruled) + '）' : '')
    + (f.lacking ? '；' + f.lacking.n + ' 条需要执行器还没有的检查，不再编写（' + some(f.lacking) + '）' : '') + (f.to_write ? '；' + f.to_write + ' 条要编写' + (f.rewritten ? '，其中 ' + f.rewritten + ' 条按上次的设备输出和分析重新编写' : '') : ''),
}
const sayCame = (step) => { for (const fact of step.came ?? []) over(CAME[fact.what](fact), 'step') }
const onHosts = ({ n, first }) => '测试主机上有这次编译的用例留下的 ' + n + ' 个进程，可能影响后面的用例。工作流不会结束它们，请测试环境管理员处理：'
  + first.map((one) => one.host + ' 的进程 ' + one.pid + '（已运行 ' + one.age + '，用例 ' + one.cases.join('、') + ' 的文件 ' + one.file + '）：' + one.command).join('；') + (n > first.length ? '；另有 ' + (n - first.length) + ' 个' : '')
/** What the user is asked when the open tool cannot settle it, and what there is to choose from. */
const QUESTION = { booking: '您有多份测试环境预订，请选择这次编译用哪一份', product: '从脑图和构建看不出这次编译的是哪个产品，请选择' }
const choice = ({ product, beds = [], devices = [], builds = [] }) => product ?? '测试环境 ' + beds.join('、') + '（' + (devices.length ? devices.length + ' 台设备：' + devices.join('、') : '整套环境') + (builds.length ? '；构建 ' + builds.join('、') : '') + '）'
// How a launch stops. People are told in a sentence what happened and, where they can do something, in another what. Both come from one table, by the kind of what happened: a tool names it in a field (functions/failure.ts), and the
// rest the flow knows itself. The line of a tool, or what the client said, is for the model that started the workflow and for whoever maintains the compile: it stands in `detail`, and no sentence for people is made of it.
const LATER = '请过一会儿', MAINTAINER = '请把工作目录交给维护者。'
const WORKFLOW = { recompose: '“用例重组”', 'case-compile': '“用例编译”' }
const SETTING = {
  HUB_TOKEN: ['还没有保存 Hub 令牌', '请输入 /secrets HUB_TOKEN 保存'], PLUMB_API_KEY: ['还没有保存 Plumb 的密钥', '请输入 /secrets PLUMB_API_KEY 保存'],
  JEV_API_KEY: ['还没有保存 Jev 的密钥', '请输入 /secrets JEV_API_KEY 保存'], PLUMB_URL: ['还没有填写 Plumb 的地址', '请输入 /variables PLUMB_URL=<地址> 填写'],
}
const MIND_MAP = { repeated: ['脑图里有重复的用例编号', '请在脑图里改好'], unusable: ['脑图里有写得不对的用例编号', '请在脑图里改好'], not_found: ['在脑图里找不到要编译的用例编号', '请检查用例编号'], no_mind_map: ['给出的文档不是测试脑图', '请换成测试脑图'] }
const SOURCE = { subject: '测试脑图', evidence: '规格书', knowledge: '这个构建的手册和命令树' }
/** Each kind: what happened; what comes before the next start, or null where a start is all there is to do; `end` in the place of both, where a start does not help or has something of its own to say; and what else is to be known. */
const TOLD = {
  hub_silent: () => ['Hub 没有响应', '请检查网络和 Hub 是否在运行'],
  hub_failed: () => ['Hub 出错，没有做完这一步', '请管理员检查 Hub'],
  hub_denied: () => ['Hub 没有接受您的账户的请求', '请检查保存的 Hub 令牌和账户的权限'],
  hub_refused: () => ['Hub 没有接受这一步的请求', null, MAINTAINER],
  key_missing: ({ key }) => SETTING[key] ?? SETTING.HUB_TOKEN,
  booking_none: () => ['您还没有预订测试环境', '请先预订一套'],
  booking_over: () => ['测试环境的预订已经到期或者释放', '请重新预订' + (environment ? '测试环境 ' + environment : '一套测试环境')],
  booking_other: ({ bed, devices }) => ['原来的测试环境预订已经到期或者释放，' + (devices?.length ? '新的预订里没有这次编译用的设备 ' + devices.join('、') : '新的预订是另一套测试环境'), '请重新预订测试环境 ' + bed, undefined, '要换一套测试环境，请用一个新的工作目录重新编译。'],
  booking_no_device: ({ bed }) => ['这份预订只占着测试环境' + (bed ? ' ' + bed + ' ' : '') + '的地址，没有设备', '请换一份包含设备的预订'],
  manuals_reading: ({ minutes }) => ['Hub 还没有读完这个构建的手册和命令树，已经等了约 ' + minutes + ' 分钟', LATER],
  workflow_missing: ({ workflow }) => ['您的账户还不能使用 Hub 上的' + (WORKFLOW[workflow] ?? '') + '工作流', '请管理员分配'],
  workflow_old: ({ workflow, version, needed }) => ['Hub 上的' + (WORKFLOW[workflow] ?? '') + '工作流版本太旧（现在是 ' + version + '，需要 ' + needed + ' 以上）', '请管理员发布新版本'],
  skill_other: ({ workflow, version, needed }) => [version ? '本机的' + (WORKFLOW[workflow] ?? '') + '和 Hub 上的版本不一样（本机 ' + version + '，Hub ' + needed + '）' : '本机还没有安装' + (WORKFLOW[workflow] ?? ''), '请安装 Hub 上的版本 ' + needed],
  builds_differ: ({ builds }) => ['这套测试环境的设备装的构建不一样（' + (builds ?? []).map((one) => one.device + ' 是 ' + one.build).join('，') + '）', '请先装成同一个构建，或者说明按哪个构建编译'],
  build_unread: ({ devices }) => ['没能读到设备' + (devices?.length ? ' ' + devices.join('、') + ' ' : '') + '装的是哪个构建', '请检查设备是否在线'],
  build_other: ({ build }) => ['设备现在装的不是构建 ' + build, '请先在这套测试环境上装好这个构建'],
  install_unproven: () => ['没能确认新构建已经装好', '请管理员检查这次装构建的结果'],
  executor_unset: ({ bed }) => ['测试环境' + (bed ? ' ' + bed + ' ' : '') + '的执行器没有准备好', '请管理员检查执行器的登记'],
  executor_differs: () => ['执行器现在用的规则和登记的不一样', '请管理员检查执行器的登记'],
  mind_map_unreadable: () => ['找不到这份测试脑图，或者您的账户不能读取它', '请检查脑图的编号和权限'],
  mind_map_refused: ({ what }) => MIND_MAP[what] ?? ['Hub 没有接受这份测试脑图', '请检查脑图'],
  source_unread: ({ what }) => ['Hub 这次没有读到' + (SOURCE[what] ?? '编译要用的资料'), LATER],
  product_none: () => ['您的账户没有可以编译的产品', '请管理员分配'],
  spec_unbound: () => ['引用的规格书内容和原文对不上', null, ''],
  arguments: () => ['启动参数不对', null, ''],
  no_scope: () => ['还没有记下这次要编译哪些用例', null, ''],
  record_unreadable: () => ['工作目录里的编译记录读不出来', null, '请换一个新的工作目录重新编译。'],
  pack_changed: () => ['编译过程中，本机的用例编译工作流更新了', null],
  workbook_full: () => ['有一份 Excel 放不下要放进去的用例', null, '请把脑图拆成几份，分别编译。'],
  judge_down: ({ judge }) => [judge + ' 现在不能用，写好的自动化用例都保留着', '请等 ' + judge + ' 恢复'],
  judge_denied: ({ judge }) => [judge + ' 没有接受这次请求，写好的自动化用例都保留着', '请检查 ' + judge + ' 的密钥和证书设置'],
  model_silent: ({ n }) => ['模型服务没有回答（连续 ' + n + ' 个子代理）', '请等模型服务恢复'],
  case_silent: ({ about }) => [about + '没有得到回答，没有别的用例可以继续', LATER],
  analyses_silent: ({ n }) => [n + ' 条用例的失败分析都没有得到回答', '请等模型服务恢复'],
  unfinished: ({ n }) => [n + ' 条用例还没有检查完', LATER],
  nothing_yet: ({ n }) => ['还没有可以交付的用例，' + n + ' 条没有得到回答或者检查结论', LATER],
  merge_unfinished: ({ book }) => [book + '还没有提交完', null],
  not_started: () => ['Hub 还没有开始这次测试执行', null],
  still_running: ({ minutes }) => ['测试执行等了 ' + minutes + ' 分钟还没有结束', null, '再启动一次编译，会继续等结果。'],
  outcome_unknown: () => ['测试执行的结果不明，Hub 没有查清设备执行到了哪一步', '请管理员在 Hub 上处理这次测试执行', undefined, '处理以前，这套测试环境不能再执行测试。'],
  // The Hub writes these facts, and what to do about them, for people.
  not_sent: ({ tries, why, todo }) => ['测试执行没有发到设备' + (tries ? '，重新提交 ' + tries + ' 次仍然不行' : '') + (why ? '。原因：' + bare(clip(why, 200)) : ''), todo ? '请先处理：' + bare(clip(todo, 160)) : '请先处理这个原因'],
  delivery_incomplete: ({ hints }) => ['报告里还缺 ' + hints.length + ' 条用例的内容（' + casesOf(hints) + '），交付没有完成', null, MAINTAINER + '测试环境的预订还没有释放。'],
  not_run: () => ['Circle 没有执行这一步的命令', '请确认允许执行编译用的命令'],
  timed_out: () => ['这一步超过 ' + LIMIT / 60 + ' 分钟没有做完', null],
  fault: () => ['编译工作流内部出错', null, MAINTAINER],
}
// What the next start needs beside the same arguments, for the model.
const ANEW = ' The other arguments stay the same.', BOOK_ANEW = 'Book a test environment and start compile-flow again with booking set to the new booking and booking_acquired true.' + ANEW
const BOOK_THE_SAME = 'A compile goes on only on the test environment that it began on. Book the one that reason names and start compile-flow again with booking set to the new booking and booking_acquired true.' + ANEW
const NEXT = {
  booking_none: BOOK_ANEW, booking_over: BOOK_ANEW, booking_other: BOOK_THE_SAME, booking_no_device: 'Start compile-flow again with booking set to a booking that has devices.' + ANEW,
  build_other: 'Keep this booking, install the build on it with bed-install, and start compile-flow again with install_run set to that run.' + ANEW,
  arguments: 'Correct the argument that detail names and start compile-flow again.', spec_unbound: 'Correct the quotes in the file of args.spec after both texts, or leave spec out, and start compile-flow again.',
  no_scope: 'Write scope.md in the work directory: line 1 is "# User verbatim scope (recorded by main session)", then the scope in the words of the user. Then start compile-flow again.',
}
/** Whether the folder has a compile that is under way: a launch has not begun one before that, and goes on with it after. The step that the launch is at. The test environment that the compile is written for. */
let begun = false, atStep = 'load_position', environment
/** Where a stop tells what the flow was doing: what the Hub or the client did not do says little without it. */
const AT_STEP = new Set(['hub_silent', 'hub_failed', 'hub_refused', 'not_run', 'timed_out', 'fault'])
const bare = (words) => String(words).trim().replace(/[。．.!！;；]+$/u, '')
/** The name of a command as part of a sentence: without 正在, and without what stands behind it. A name with the compile's own number of a case says nothing to people. */
const during = (label) => { const name = label.replace(/^正在/, '').split(/[，：（]/)[0]; return /\d 号/.test(name) ? '' : name + (/[A-Za-z0-9]$/.test(name) ? ' 时，' : '时，') }
/** What happened, in a line on something that this launch leaves for later. */
const why = (error) => (error instanceof Stop ? '（' + error.fact + '）' : '')
class Stop extends Error { constructor(result) { super(result.reason ?? result.question ?? 'stop'); this.result = result } }
/** `facts`: what the sentence of the kind names. `between`: what became of the bookings of a launch that did not get to open its compile; `rebook`: the one it had taken itself is released. */
function stopOf(kind, { facts = {}, detail = '', label, between = '', rebook = false, ...more } = {}) {
  const [what, first, end, note = ''] = (TOLD[kind] ?? TOLD.fault)(facts), books = kind.startsWith('booking_')
  const todo = rebook && !books ? (first ? first + (first === LATER ? '' : '，') : '请') + '重新预订测试环境' : first
  const start = end ?? (todo ? todo + (todo === LATER ? '再' : '，然后再') : '再') + '启动一次编译' + (begun ? '，会从停下的地方继续' : '') + '。'
  const next = rebook ? BOOK_ANEW : kind === 'booking_over' && environment ? BOOK_THE_SAME : NEXT[kind]
  const stop = new Stop({ status: 'stopped', kind, reason: (begun ? '编译停下了：' : '编译没有开始：') + (begun && label && AT_STEP.has(kind) ? during(label) : '') + what + '。' + between + start + note, detail, ...(next ? { next } : {}), ...more })
  stop.fact = what
  return stop
}

const given = args ?? {}
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
const saidBy = (error) => String(error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : error).split('\n')[0].trim()
const windowsPath = (value) => typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || value.includes('\\'))
const windows = () => windowsPath(ctx.skill)
const normalizePath = (value) => windowsPath(value) ? value.replaceAll('\\', '/').replace(/\/+$/, '') : value.replace(/\/+$/, '')
const q = (v) => windows() ? '"' + String(v) + '"' : "'" + String(v) + "'"
const safe = (w, n = 1500) => clip(String(w).replace(/[\r\n\0]+/g, ' ').replace(/'/g, '’').trim(), n)
const within = (dir, name) => (dir === '.' ? name : dir + '/' + name)
const firstLine = (out) => out.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? ''
/** What kind of failure a tool named: in a line of its own, before its answer where it has one. */
const failureIn = (out) => { const l = out.split('\n').map((r) => r.trim()).findLast((r) => r.startsWith('{"schema":"tool-failure@1"')); if (l === undefined) return null; try { return JSON.parse(l) } catch { return null } }
const lastJson = (out) => { const l = out.split('\n').map((r) => r.trim()).findLast((r) => r.startsWith('{')); if (l === undefined) return null; try { return JSON.parse(l) } catch { return null } }
// A tool that waits says so on stderr, one `等待：` line each time it asks again, and Circle puts stderr and stdout into one output, so those lines come before what the tool concluded.
const WAIT_NOTE = /^等待：/u
const withoutNotes = (out) => out.split('\n').filter((l) => !WAIT_NOTE.test(l.trim())).join('\n')
const idemKey = (scope, node, step) => scope + ':' + node + ':' + step

function text(name, required = false, path = false) {
  const value = given[name]
  if (value === undefined || value === null || value === '') {
    if (required) throw stopOf('arguments', { detail: 'args.' + name + ' is missing.' })
    return undefined
  }
  if (typeof value !== 'string' || !value.trim() || value.includes(path && windowsPath(value) ? '"' : "'") || /[\n\r]/.test(value) || (!path && value.includes('\\'))) throw stopOf('arguments', { detail: 'args.' + name + (path ? ' has to be a path without quotation marks and line breaks.' : ' has to be a text without single quotes, backslashes and line breaks.') })
  return value
}
function parameters() {
  const stop = given.stop === true || given.stop === 'yes' || given.stop === 'true'
  const skill = normalizePath(text('skill', true, true)), judge = text('judge') ?? 'plumb'
  if (!['plumb', 'jev', 'model'].includes(judge)) throw stopOf('arguments', { detail: 'args.judge has to be plumb, jev or model.' })
  const autoid = text('autoid'), scope = text('scope'), exclude = text('exclude')
  if (!stop && text('install_run') && (!text('booking') || !text('build'))) throw stopOf('arguments', { detail: 'args.install_run needs args.booking and args.build beside it.' })
  if (autoid !== undefined && (scope !== undefined || exclude !== undefined)) throw stopOf('arguments', { detail: 'args.autoid compiles one case and does not go with args.scope or args.exclude.' })
  return {
    skill, recompose: normalizePath(text('recompose', false, true) ?? skill.replace(/[^/]+\/?$/, 'recompose')), state: text('state') ?? 'pipeline.json', open: text('open') ?? 'open-compile.json',
    subject: text('subject', !stop), product: text('product'), build: text('build'), booking: text('booking'), installRun: text('install_run'), model: text('model') ?? 'circle-session',
    version: text('version'), autoid, scope, exclude, spec: text('spec'), contract: text('contract'), inventory: text('inventory'), profile: text('profile'),
    bookingAcquired: given.booking_acquired === true, keepBooking: given.keep_booking === true, releaseBooking: given.release_booking === true, stop,
    judge,
  }
}
// Keep launch arguments separate from the paths of the active scope. A restart always starts by reading the root.
let root, ctx
const SCHEDULE = 'compile-scopes/index.json'

const nodeCmd = (name) => 'node ' + q(ctx.skill + '/tools/' + name)
const stdinKeys = (keys) => windows()
  ? '| (echo ' + keys.map((key) => '%' + key + '%').join(' & echo ') + ')'
  : "<<'EOF'\n" + keys.map((key) => '%' + key + '%').join('\n') + '\nEOF'
const HUB = '--hub %HUB_URL%', THREE = () => stdinKeys(['HUB_TOKEN', 'PLUMB_API_KEY', 'JEV_API_KEY']), ONE = () => stdinKeys(['HUB_TOKEN'])
const services = (judge) => HUB + ' ' + (judge === 'plumb' ? '--plumb %PLUMB_URL% ' : '') + THREE()

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function base64(value) {
  const bytes = []
  let whole = ''
  for (const ch of String(value)) whole += ch.length === 1 && /[\uD800-\uDFFF]/.test(ch) ? '\uFFFD' : ch
  for (const p of encodeURIComponent(whole).split(/(%[0-9A-F]{2})/)) {
    if (p.length === 3 && p.startsWith('%')) bytes.push(parseInt(p.slice(1), 16))
    else for (let i = 0; i < p.length; i++) bytes.push(p.charCodeAt(i))
  }
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[n & 63] : '=')
  }
  return out
}

// A tool of another pack names no kind. Those that the flow runs speak to the Hub alone, and their exit code says whether that answered.
const BY_EXIT = { [EX.UNAVAILABLE]: 'hub_silent', [EX.NOPERM]: 'hub_denied', [EX.CONFIG]: 'key_missing' }
function toolStop(ran, what, more = {}) {
  const told = failureIn(ran.output), waited = lastJson(ran.output)?.schema === 'open-compile-wait@1', line = clip(told?.english ?? firstLine(ran.output), 800)
  // The flow puts every command together itself. The arguments of the launch are those of the open tool alone.
  const named = told?.kind === 'arguments' && what !== 'open-compile.ts' ? 'fault' : told?.kind
  const kind = ran.rejected ? 'not_run' : waited ? 'manuals_reading' : ran.timedOut ? 'timed_out' : named ?? BY_EXIT[ran.code] ?? 'fault'
  return stopOf(kind, { facts: { minutes: ran.minutes, ...told }, label: ran.label, detail: what + ', exit code ' + ran.code + ': ' + (line || 'no output'), ...more })
}

async function sh(command, label) {
  const pipe = windows() ? command.lastIndexOf(' | (echo ') : -1
  const line = pipe < 0 ? command : command.slice(pipe + 3) + ' | ' + command.slice(0, pipe)
  let ran, rejected = false
  try { ran = await execute(line, { timeout: LIMIT, label }) }
  catch (error) { rejected = true; ran = { code: EX.UNAVAILABLE, output: String(error?.message ?? error) } }
  const code = typeof ran?.code === 'number' ? ran.code : (rejected ? EX.UNAVAILABLE : EX.SOFTWARE), output = withoutNotes(String(ran?.output ?? ''))
  return { code, output, label, timedOut: code !== EX.OK && /Command ended: timeout/i.test(output), rejected }
}
// The answer of a tool. The client hands a workflow only the beginning of what a command prints (Circle: the first 80,000 bytes), so a tool keeps
// an answer longer than that in files of the work folder and prints where (answer-parts@1): the parts are read back, one command each, and joined.
async function whole(ran, label) {
  const value = lastJson(ran.output)
  if (value === null || value.schema !== 'answer-parts@1') return value
  // Parts of another answer of the same name (a second launch in this folder, a tool run by hand in between) do not join to this one.
  const broken = () => stopOf('fault', { label, detail: 'The answer that is kept in ' + value.parts + ' parts under ' + value.file + ' does not join to one.' })
  let text = ''
  for (let n = 1; n <= value.parts; n++) {
    const got = await sh(nodeCmd('pipeline.ts') + ' answer --file ' + q(value.file) + ' --part ' + n, label), part = lastJson(got.output)
    if (got.code !== EX.OK) throw toolStop(got, 'pipeline.ts answer')
    if (part === null || part.schema !== 'answer-part@1' || part.part !== n || part.parts !== value.parts || typeof part.text !== 'string') throw broken()
    text += part.text
  }
  if (text.length !== value.chars) throw broken()
  try { return JSON.parse(text) } catch { throw broken() }
}
// The Hub reads the manuals and the command tree of a build it has not read yet, which takes minutes. A tool that opens a run waits for it within a budget of its own (below what one command may take) and, when that is not enough, opens
// nothing, writes nothing and says so: the reading goes on at the Hub, so the same command asked again joins it. That is no refusal, so what this launch took for itself (the booking) stays where it is until the waits are used up.
async function opening(command, label) {
  let ran = await sh(command, label), waited = 0
  for (let waits = 1; waits < OPEN_WAITS && ran.code === EX.TEMPFAIL && lastJson(ran.output)?.schema === 'open-compile-wait@1'; waits++) {
    waited += Number(lastJson(ran.output).waited_seconds) || 0
    now('step', '正在等 Hub 读完这个构建的手册和命令树：已等约 ' + Math.max(1, Math.round(waited / 60)) + ' 分钟')
    ran = await sh(command, '正在等 Hub 读完手册和命令树')
  }
  return Object.assign(ran, { minutes: Math.max(1, Math.round((waited + (Number(lastJson(ran.output)?.waited_seconds) || 0)) / 60)) })
}
// What a tool tells people beside its answer, a line each. The same line is said once in a launch.
const NOTED = new Set()
const tellNotes = (value) => { for (const line of Array.isArray(value.notes) ? value.notes : []) if (!NOTED.has(line)) { NOTED.add(line); over(String(line)) } }
async function pipeline(words, label, judge, run = sh) {
  const ran = await run(nodeCmd('pipeline.ts') + ' ' + words + (judge === undefined ? '' : ' ' + services(judge)), label)
  const value = await whole(ran, label)
  if (ran.code !== EX.OK || value === null) throw toolStop(ran, 'pipeline.ts ' + words.split(' ')[0])
  tellNotes(value)
  return value
}
/** `batch`: the one batch that is asked about, where the round is at several. */
/** `records`: what the runs on record of all cases ask of a model is read too (findings), as before a renewal. */
async function readPosition(batch = undefined, records = false) {
  const names = [['scope', ctx.scope], ['autoid', ctx.autoid], ['exclude', ctx.exclude]].filter(([, v]) => v !== undefined).map(([k, v]) => ' --' + k + ' ' + q(v)).join('')
  const value = await pipeline('position --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR) + names + (batch === undefined ? '' : ' --batch ' + batch) + (records ? ' --records yes' : ''), batch === undefined ? '正在读取编译进度' : '正在读取第 ' + batch + ' 份的进度')
  if (value.schema !== 'compile-position@1') throw stopOf('fault', { detail: 'pipeline.ts position did not answer with compile-position@1.' })
  const part = value.schedule
  environment = value.state?.bed
  ctx = part ? { ...root, part, state: part.state, open: part.open } : root
  return value
}

const emptyCheckpoint = () => ({ schema: 'compile-checkpoint@1', node: 'load_position', idempotency: {}, relaunch_resubmits: {}, stopped_unsent: {}, unsent_tries: {} })
function normalizeCheckpoint(raw) {
  if (!raw || typeof raw !== 'object' || raw.schema !== 'compile-checkpoint@1') return null
  const cp = emptyCheckpoint()
  if (typeof raw.node === 'string') cp.node = raw.node
  // Old checkpoints may hold refusal counts as historical observations. No transition uses them.
  if (typeof raw.refusals === 'number') cp.refusals = raw.refusals
  if (Array.isArray(raw.counted_refusals)) cp.counted_refusals = [...raw.counted_refusals]
  for (const k of ['idempotency', 'relaunch_resubmits', 'stopped_unsent', 'unsent_tries', 'batch_refusals']) if (raw[k] && typeof raw[k] === 'object') cp[k] = { ...raw[k] }
  return cp
}
// One at a time, each with what the checkpoint holds when its turn comes: a batch can be on the devices while others are written, and both save it.
let saving = Promise.resolve()
const saveCheckpoint = (cp) => { const saved = saving.then(() => pipeline('checkpoint --state ' + q(ctx.state) + ' --result ' + base64(JSON.stringify(cp)), '正在保存进度')); saving = saved.catch(() => {}); return saved }

// The bound ends a launch that goes round without getting on. A round or a batch not reached before is getting on, so the count starts again
// there: a compile whose environment gives each case a batch of its own takes more steps in one round than the bound.
async function runStateGraph({ initialNode, state, nodes, edges, doing, onTransition, reached, maxSteps = GRAPH_STEPS_MAX }) {
  const seen = new Set()
  let node = initialNode
  for (let steps = 0; steps < maxSteps; steps++) {
    const handler = nodes[node]
    if (typeof handler !== 'function') throw stopOf('fault', { detail: 'The state graph has no node ' + node + '.' })
    const words = Object.hasOwn(doing, node) ? doing[node](state) : NO_WORDS
    if (words !== null) begin(words)
    atStep = node
    const out = await handler(state), at = reached(state)
    if (at !== null && !seen.has(at)) { seen.add(at); steps = 0 }
    if (out && out.terminal !== undefined) {
      if (onTransition) await onTransition(state, node, 'done', null)
      return out.terminal
    }
    const nextNode = edges[node]?.[out?.event]
    if (!nextNode) throw stopOf('fault', { detail: 'The state graph has no way from ' + node + ' by ' + String(out?.event) + '.' })
    if (onTransition) await onTransition(state, node, out.event, nextNode)
    node = nextNode
  }
  throw stopOf('fault', { detail: 'The state graph took ' + maxSteps + ' steps without reaching a new round or batch.' })
}

// Circle owns the lifecycle of each agent call, and sends a request to the model again itself (decision 388): what comes back here is the end of it, and the flow starts no subagent once more because it
// got no answer. A result that did not reach the flow stays a fact, never a successful hand-back. The model service answered every request of a subagent that used up its own.
async function invokeAgent(prompt, options) {
  const ended = (value, refused, usedUp = false) => { if (!usedUp && (value === null || value === undefined)) inARow += 1; else { answered += 1; inARow = 0 } return refused === undefined ? { value } : { value, refused, usedUp } }
  try { return ended(await agent(prompt, options)) }
  catch (error) { const refused = saidBy(error); return ended(null, refused, refused.includes(REQUESTS_USED_UP)) }
}
// Called once for each subagent that handed back no result, so it counts them too.
// `fact` is kept with the case and is read in the report; `english` is for the detail of a stop.
const missingResult = (label, autoid, refusal) => {
  const [stage, k] = label.split(' '), who = ROLE[stage] + ' of the case ' + (autoid || k)
  LOST[stage].push(autoid || k)
  return refusal === undefined
    ? { fact: taskName(label) + ' 的子代理没有交回结果', english: 'The ' + who + ' handed back no result.' }
    : { fact: taskName(label) + ' 的子代理调用结束：' + refusal, english: 'The call of the ' + who + ' ended: ' + refusal }
}
// The last reply says how many there were in this launch, in what they were at work, and for which cases; nothing where there were none.
const withLost = (result) => {
  const roles = Object.entries(LOST).filter(([, cases]) => cases.length > 0), n = roles.reduce((sum, [, cases]) => sum + cases.length, 0)
  return n && typeof result.reply === 'string' ? { ...result, reply: result.reply + '\n编译过程中有 ' + n + ' 个子代理没有交回结果（' + roles.map(([stage, cases]) => SHOWN[stage].title + ' ' + cases.length + ' 个').join('、') + '），涉及用例 ' + [...new Set(Object.values(LOST).flat())].join('、') + '；这些用例的结果以上面为准。' } : result
}

/** `told` is given every answer of the pipeline: it says which batches are settled. */
async function writeLoop(g, told) {
  phase('脚本编写')
  const judge = g.pos.state.judge, stateArg = '--state ' + q(ctx.state), run = async (words, label) => { const step = await pipeline(words, label, judge); told(step); return step }, running = new Map()
  // What Circle shows of the loop. A stage's total is the subagents sent for it so far and the cases that have not reached it: said again only when it changes, and since saying it enters that stage, the loop
  // goes back to its own.
  const totals = (step) => {
    if (!step.pending) return
    let last
    for (const [stage, more] of [['重组', step.pending.recompose], ['审计', step.pending.audit], ['编写', step.pending.write]]) {
      const total = SENT[stage] + more
      if (SAID[stage] !== total) { SAID[stage] = total; phase(SHOWN[stage].title, { total }); last = stage }
    }
    if (last !== undefined && last !== '编写') phase('脚本编写')
  }
  const composed = new Set()
  const launch = (action) => {
    if (running.has(action.label) || silent.has(action.label)) return
    const stage = action.label.split(' ')[0]
    if (stage in SENT) SENT[stage] += 1
    const writer = action.subagent_type === 'case-compile:compile-writer'
    const prompt = writer ? action.description + '\n\n' + HAND_BACK : action.description
    running.set(action.label, invokeAgent(prompt, { agentType: action.subagent_type, label: shown(action.label, action.autoid), phase: SHOWN[stage].title, ...(writer ? { schema: writerSchema(action.lacks) } : {}) }).then(result => {
      // What a subagent hands back only ends its call. The pipeline reads and judges the file it left, also that of a writer who says it is blocked.
      const byItself = result.value !== null && result.value !== undefined
      if (byItself && action.subagent_type === 'case-compile:compile-recomposer') composed.add(action)
      return { action, ...result, byItself, since: answered }
    }))
  }
  // How far the round is. It is said again when a tenth of its cases has come further: a line for every case would push the beginning of the launch out of the log.
  let toldAt = -1
  const tellProgress = ({ progress: at }) => {
    if (!at?.of) return
    const mark = Math.floor((at.recomposed + at.written) / Math.ceil(at.of / 10))
    if (mark === toldAt) return
    toldAt = mark
    now('write', at.recomposed < at.of ? '正在做用例重组和脚本编写：共 ' + at.of + ' 条，重组完 ' + at.recomposed + ' 条，写好 ' + at.written + ' 条' : (g.rewriting ? '正在重新编写' : '正在做脚本编写') + '：写好 ' + at.written + ' 条，共 ' + at.of + ' 条')
  }
  const start = (step) => { for (const action of step.actions ?? []) launch(action); totals(step); tellProgress(step); return step }
  const place = (at) => JSON.stringify([at.queued, at.ready.length, at.stopped.length, at.pending])
  // A call that brought no answer says nothing of the case. Nobody is sent for it a second time in the round: the case stays at its stage, and holds its place until another subagent was answered after it
  // (`since`). Then it is put aside with what is finished of it. It goes along with the next round, or is taken up when the others have ended (reopen_waiting) or by the next launch.
  const silent = new Map()
  const putAside = async (label) => { const { fact } = silent.get(label), k = label.split(' ')[1]; silent.delete(label); g.unanswered[k] = (g.unanswered[k] ?? 0) + 1; const step = await pipeline('stop-case ' + stateArg + ' --case ' + q(k) + ' --reason ' + q(safe(fact)), '正在记录 ' + k + ' 号没有做成，稍后再做'); told(step); tellProgress(step); return step }
  // The first command of a launch that finds the compile at this step takes up what the launch before left. Any other hands out what is to be done next.
  const HAND_OUT = '正在安排各条用例的下一步'
  const { unfinished, asked_again: asked } = g.pos.state.counts
  now('write', (g.goesOn ? '正在从上次停下的地方继续：' : '正在安排各条用例的下一步：') + '还有 ' + unfinished + ' 条用例没有写完' + (g.goesOn && asked ? '，其中 ' + asked + ' 条的重组结果上次停下时还没有收到 Hub 的答复，正在重新确认' : ''))
  // What a renewal took along needs no subagent: the records go to the Hub and the plans through the checks, some in each command, beside the subagents. The name of a command says which case it begins with, of how
  // many (`along`, the most that this launch has seen left). After a command that brought nothing further (`tried`: what was left before it) there is another when a subagent has ended, or nobody is at work.
  const alongName = (left) => { g.along = Math.max(g.along, left); return ALONG + '（第 ' + (g.along - left + 1) + ' 条，共 ' + g.along + ' 条）' }
  let tried = Infinity
  let step = start(await run('resume ' + stateArg, g.along ? alongName(g.along) : g.goesOn ? '正在从上次停下的地方接着做' : HAND_OUT))
  for (;;) {
    for (const [label, { since }] of [...silent]) if (answered > since) step = await putAside(label)
    const left = step.to_check ?? 0, more = left > 0 && left < tried
    if (left === 0) { g.along = 0; tried = Infinity }
    now('step', left ? '正在重新检查沿用的内容：还有 ' + left + ' 条，共 ' + Math.max(g.along, left) + ' 条' : '')
    if (running.size || more) {
      // One that has ended comes before the next command.
      const result = await Promise.race([...running.values(), ...(more ? [null] : [])])
      if (result === null) { tried = left; step = start(await run('resume ' + stateArg + ' --meanwhile yes', alongName(left))); continue }
      const { action, byItself, refused, since } = result
      running.delete(action.label); tried = Infinity
      // A writer that used up its requests has had its attempt, and is none of those that got no answer. On 2026-12-24 one worked for 85 minutes, was taken for one of them, and a whole new writer was to follow it in the round.
      const usedUp = result.usedUp === true && action.subagent_type === 'case-compile:compile-writer'
      const lost = byItself || usedUp ? null : missingResult(action.label, action.autoid, refused), fact = lost && lost.fact
      const about = casesOf([{ k: action.label.split(' ')[1], ...action }]) + ' 的' + SHOWN[action.label.split(' ')[0]].title
      if (usedUp) over(about + '用完了次数，已写好的内容照常检查')
      // What the client answered to a call it did not carry out. Where nothing can be delivered for want of these answers, the reason of the stop has it.
      if (refused !== undefined && !usedUp) g.refusedCalls[action.label.split(' ')[1]] = lost.english
      if (action.subagent_type === 'case-compile:compile-writer') {
        // The file tells what the writer left: a plan it finished before its call ended is checked and audited like any other. A file as the writer found it can be the plan of the last
        // round handed in once more, or nothing at all, and only the writer says which. Its reason goes into no command and no log, for it can hold what the writer has read: Circle shows it with the subagent.
        const blocked = byItself && result.value.outcome === 'blocked', lacking = blocked && action.lacks?.includes(result.value.lacking_check) ? result.value.lacking_check : null
        if (blocked) over(casesOf([action]) + ' 没有写成自动化用例，原因在这个子代理的结果里')
        const without = byItself && !blocked && typeof result.value.leaves_out === 'string' ? result.value.leaves_out.trim() : ''
        step = start(await run('next ' + stateArg + ' --finished ' + q(action.label) + (fact === null ? '' : ' --not-returned ' + q(safe(fact))) + (blocked ? ' --blocked yes' : '') + (lacking === null ? '' : ' --lacking-check ' + q(lacking)) + (usedUp ? ' --used-up yes' : '') + (without ? ' --leaves-out ' + base64(without) : ''), shownEnd(action.label)))
        if (!step.nothing_left) { if (fact !== null) over(about + '中断了，已写好的内容照常检查'); continue }
      }
      if (fact !== null) { over(about + '没有得到回答，先放下，后面再做'); silent.set(action.label, { ...lost, about, since }); continue }
      const finished = composed.has(action) ? [...composed] : [action]
      for (const [i, done] of finished.entries()) {
        composed.delete(done); running.delete(done.label)
        step = start(await run('next ' + stateArg + ' --finished ' + q(done.label) + (i + 1 < finished.length ? ' --defer yes' : ''), shownEnd(done.label)))
      }
      continue
    }
    // An empty hand-back can free a slot. Fill it with an independent case only.
    if (!step.all_done && !step.waiting?.length && step.queued) {
      // What the Hub has given no answer for is handed in again too: as long as a command brings some further there is another.
      const before = place(step)
      step = start(await run('resume ' + stateArg, HAND_OUT))
      if (running.size || place(step) !== before) continue
    }
    if (!silent.size) break
    // Nobody is at work, and nobody was answered after these. Several calls in a row without an answer are the model service, where others wait for a place or nobody was answered in the whole launch: the
    // launch stops, and takes nothing out of the round. So it does where nothing else is left to go on with. The next one sends for them. While others wait for their turn a launch stops once for a case in a
    // round: one that brings no answer in the next launch either gives its place to them, or the same few cases would hold every launch up. Else it stops once for a round, and never for the cases that waited
    // and were taken up once more: the others are done and are delivered.
    const key = idemKey(g.pos.state.round_dir, 'subagents_unanswered', 'all'), nobody = inARow > 1 && (step.queued > 0 || !answered), alone = !step.queued && !step.ready.length && !step.stopped.length
    const before = Object.hasOwn(g.cp.idempotency, key) ? g.cp.idempotency[key].split('、') : null, labels = [...silent.keys()], stoppedFor = before !== null && (!step.queued || labels.every((label) => before.includes(label)))
    if (!g.waitingAsked && (nobody || alone) && !stoppedFor) {
      g.cp.idempotency[key] = [...new Set([...(before ?? []), ...labels])].join('、')
      await saveCheckpoint(g.cp); g.dirty = false
      const { english, about } = silent.get(labels[0])
      throw inARow > 1 ? stopOf('model_silent', { facts: { n: inARow }, detail: clip(english, 800) }) : stopOf('case_silent', { facts: { about }, detail: clip(english, 800) })
    }
    if ((nobody || alone) && !step.queued) g.waitingAsked = true
    for (const label of [...silent.keys()]) step = await putAside(label)
  }
  const { actions, ...result } = step
  now('write')
  if (result.all_done) over('脚本编写已结束：写好 ' + (result.progress?.written ?? result.ready.length) + ' 条' + (result.stopped.length ? '，没有写成 ' + result.stopped.length + ' 条' : ''))
  else {
    const held = [...(result.waiting ?? []), ...(result.unanswered ?? [])], byReason = new Map()
    for (const { label, reason } of held) { const said = clip(String(reason), 160); byReason.set(said, [...(byReason.get(said) ?? []), label]) }
    const task = (label) => { const [stage, k] = label.split(' '); return ROLE[stage] + ' ' + k }
    const reasons = [...byReason].map(([reason, labels]) => labels.slice(0, 5).map(task).join(', ') + (labels.length > 5 ? ' and ' + (labels.length - 5) + ' more' : '') + ': ' + reason).join('; ')
    throw stopOf('unfinished', { facts: { n: Math.max(held.length, result.queued ?? 0) }, detail: 'These tasks wait. ' + (reasons || 'No reason is kept.') })
  }
  return result
}

async function openCompile() {
  phase('创建运行')
  const judge = ctx.judge
  const flags = (list) => list.filter(([, v]) => v !== undefined).map(([k, v]) => '--' + k + ' ' + q(v))
  // Later opens use the selection and the specification sealed on the first open, even if a launch file has changed since.
  const headOpt = ctx.part ? [] : flags([['product', ctx.product], ['build', ctx.build], ['booking', ctx.booking], ['install-run', ctx.installRun]])
  const tailOpt = ctx.part ? [] : flags([['version', ctx.version], ['autoid', ctx.autoid], ['scope', ctx.scope], ['exclude', ctx.exclude], ['spec', ctx.spec], ['contract', ctx.contract], ['inventory', ctx.inventory], ['profile', ctx.profile]])
  const words = [
    HUB, ...(judge === 'plumb' ? ['--plumb %PLUMB_URL%'] : []), '--subject ' + q(ctx.subject), ...headOpt,
    ...(!ctx.part && ctx.bookingAcquired ? ['--booking-acquired yes'] : []), '--out ' + q(ctx.open), ...tailOpt,
    ...(ctx.part ? ['--schedule ' + q(root.open), ...launchBooking(undefined)] : []),
    ...(judge === 'plumb' ? [] : ['--judge ' + judge]),
  ]
  const command = nodeCmd('open-compile.ts') + ' ' + words.join(' ') + ' ' + THREE()
  const ran = await opening(command, '正在创建运行')
  const dec = lastJson(ran.output)
  if (ran.code === EX.OK && dec?.schema === 'open-compile-ready@1') {
    over('运行已创建' + (dec.part ? '，第 ' + dec.part.number + ' 部分，共 ' + dec.part.total + ' 部分' : '') + (dec.cases ? '：共 ' + dec.cases + ' 条用例' + (dec.batches > 1 ? '，分 ' + dec.batches + ' 份做测试执行' : '') : ''), 'step')
    if (judge !== 'plumb') over(judge === 'model' ? '自动化用例由通用大模型审核，不使用 Plumb' : '自动化用例由外部服务 Jev 判断，测试步骤、命令和手册片段会发给它')
    tellNotes(dec)
    return
  }
  if (ran.code !== EX.OK && dec?.schema === 'open-compile-decision@1') {
    throw new Stop({ status: 'needs_decision', question: QUESTION[dec.decision], options: dec.options.map((option) => ({ ...(option.booking === undefined ? { product: option.product } : { booking: option.booking }), label: choice(option) })), pass_back: dec.pass_back })
  }
  // This launch did not get to open its compile: no run hangs under its booking and there is nothing to go on with, so a booking it took itself is released,
  // and the next step says that a new one is needed. A stop that leaves the booking where it is says what became of it all the same.
  const keepForBuild = ctx.installRun !== undefined || (dec?.keep_booking === true && dec.booking === ctx.booking)
  const closed = !ctx.part && !keepForBuild && ctx.bookingAcquired && ctx.booking !== undefined && !ctx.keepBooking ? await settleBookings('not_opened') : null
  if (closed === null) throw toolStop(ran, 'open-compile.ts')
  throw toolStop(ran, 'open-compile.ts', { between: closed.lines.join(''), rebook: closed.environment_released === true })
}

/** `without`: the cases of the batch that do not run with it, where it goes to the devices while others are still written. */
const mergeCommand = (s, plansDir, outDir, batchNo, after = 0, without = s.merge.without) => nodeCmd('open-merge.ts') + ' ' + HUB + ' --open ' + q(s.open) + ' --plans ' + q(plansDir) + ' --model ' + q(ctx.model) + ' --out ' + q(outDir) + (batchNo !== undefined ? ' --batch ' + batchNo : '') + (without?.length ? ' --without ' + q(without.join(',')) : '') + (after ? ' --after-sec ' + after : '') + ' ' + ONE()
// While a batch is on the devices the next one is made ready up to its merge run: its plan run, the Hub's judgement of its plans and its workbook need no device. On 2026-12-24 the devices stood
// still for 270 seconds between two batches, and these steps were 100 of them. Nothing here stops the compile: when the batch has its turn, merge_step goes on from what is there, and what the Hub
// refused is dealt with then.
async function mergeAhead(s) {
  const { dir, batch } = s.merge.ahead, book = '第 ' + batch + ' 份'
  now('ahead', '正在准备' + book)
  for (let step = 1; step <= MERGE_STEPS_MAX; step++) {
    const ran = await sh(mergeCommand(s, s.plans.latest, dir, batch, 0, s.merge.ahead.without), '正在准备第 ' + batch + ' 份 Excel（第 ' + step + ' 步）'), op = lastJson(ran.output), meta = op?.done === false && op.metadata && typeof op.metadata === 'object' ? op.metadata : null
    if (ran.code !== EX.OK || meta === null || meta.unjudged) { over(book + '还没有准备好，轮到时接着准备', 'ahead'); return }
    if (meta.next_step === 'start_merge_run') { over(book + '已准备好，排在后面', 'ahead'); return }
  }
  now('ahead')
}
/** What the next step of a merge does, by its name in the answers of the merge tool. The steps before the workbook have the Hub check the plans. */
const merging = (s, next) => (next === 'build_and_upload_workbook' ? '正在生成' + excelOf(s) : next === 'start_merge_run' || next === 'submit_merge' ? '正在提交' + bookOf(s) + '做测试执行' : '正在把' + bookOf(s) + '交给 Hub 检查')
async function mergeSegmented(g, s, plansDir, outDir = s.merge.dir, batchNo = undefined) {
  phase('脚本合并')
  now('device', s.merge.in_progress ? '正在继续提交' + bookOf(s) : merging(s))
  for (let step = 1, after = 0; step <= MERGE_STEPS_MAX; step++) {
    const name = '正在合成' + excelOf(s) + '（第 ' + step + ' 步）', ran = await sh(mergeCommand(s, plansDir, outDir, batchNo, after), name), op = await whole(ran, name), line = firstLine(ran.output)
    after = 0
    if (ran.code === EX.OK) {
      if (op && op.done === false) {
        const meta = op.metadata && typeof op.metadata === 'object' ? op.metadata : {}, stepName = String(meta.step ?? step)
        g.cp.idempotency[idemKey(s.plan_run, 'open_merge', outDir + ':' + stepName)] = String(meta.merge_run ?? stepName)
        // The Hub took the plans and judged none of these cases against: nothing is known of them yet.
        if (meta.unjudged) { after = UNJUDGED_WAIT; now('device', '正在等 ' + UNJUDGED_WAIT / 60 + ' 分钟，然后请 Hub 再检查一次' + bookOf(s) + '：' + meta.unjudged + ' 条自动化用例这次没有检查结论') }
        else now('device', meta.still_judging ? '正在等 Hub 检查完' + bookOf(s) : merging(s, meta.next_step))
        g.dirty = true; continue
      }
      if (op && op.done === true && op.response) {
        const res = op.response
        g.cp.idempotency[idemKey(s.plan_run, 'open_merge', outDir)] = String(res?.merge_run ?? 'done')
        g.dirty = true; return null
      }
    }
    const errObj = op && typeof op.error === 'object' ? op.error : null, cases = errObj?.cases ?? op?.cases
    // Twice without a judgement: no case is refused by that. The position names what the Hub said, and the batch is taken apart (take_apart).
    if (typeof errObj?.unjudged === 'string') return { line, cases: [], unjudged: errObj.unjudged }
    if (Array.isArray(cases) && cases.length) return { line: String(errObj?.message ?? line), cases }
    // What the Hub refused for its content it refuses at every launch. Any other failure may be over by the next one.
    throw Object.assign(toolStop(ran, 'open-merge.ts'), errObj?.turned_down === true ? { turnedDown: String(errObj.message ?? line) } : {})
  }
  throw stopOf('merge_unfinished', { facts: { book: bookOf(s) }, detail: 'The merge into ' + outDir + ' took ' + MERGE_STEPS_MAX + ' steps and is not done.' })
}

// A device run of which the Hub does not know what came of it. It holds the test environment until an administrator settles it: no other run of the compile is sent before that, in whichever launch.
const LOST_WORDS = '的测试执行结果不明，请管理员在 Hub 上处理；处理以前，这套测试环境不能再执行测试'
/** What the devices do with a workbook, and for how long this launch has waited for it. */
const executing = (s, minutes = 0) => '正在做测试执行：' + [ofAll(s) || s.merge.batch === undefined ? '' : bookOf(s), s.merge.cases ? (ofAll(s) ? '全部 ' : '') + s.merge.cases + ' 条用例' : bookOf(s), minutes ? '已等 ' + minutes + ' 分钟' : ''].filter(Boolean).join('，')
/** What came back, by the verdicts of its cases. */
const verdictsOf = ({ pass = 0, fail = 0, ...others } = {}) => { const open = Object.values(others).reduce((sum, n) => sum + Number(n), 0); return ['通过 ' + pass + ' 条', ...(fail ? ['没有通过 ' + fail + ' 条'] : []), ...(open ? ['没有得出结论 ' + open + ' 条'] : [])].join('，') }
/** Whether nothing of what was waited for was sent to the devices. */
const nothingSent = (waited) => Number(waited?.unsent ?? 0) > 0 && !Number(waited?.outcomes?.effective ?? 0)
const cameBack = (s, waited) => bookOf(s) + '的测试执行已结束：' + verdictsOf(waited?.verdicts)
/** `halted`: whether the launch is ending. It then waits for no further slice (null), and the next launch fetches the returns. */
async function waitReturns(s, run = s.merge.run, outDir = s.returns.dir, halted = () => false) {
  phase('测试执行')
  const slices = waitSlices(s)
  let seen = false
  now('device', executing(s))
  for (let slice = 1; slice <= slices; slice++) {
    const ran = await sh(nodeCmd('download-returns.ts') + ' ' + HUB + ' --run ' + q(run) + ' --out ' + q(outDir) + ' --wait ' + WAIT_SLICE + (s.returns.last === undefined ? '' : ' --beside ' + q(s.returns.last)) + ' ' + ONE(), '正在等设备执行' + bookOf(s))
    const op = lastJson(ran.output)
    if (ran.code === EX.OK && op) return op.done === true && op.response && typeof op.response === 'object' ? op.response : op
    // Only a recorded wait on a still-running device job advances the polling window.
    // A failed poll's command already made its own HTTP requests. Return its failure.
    const metadata = op?.metadata
    const running = op?.name === 'operations/device-run/' + run && op.done === false &&
      op.error?.code === EX.TEMPFAIL && metadata?.schema === 'device-returns-operation@1' &&
      metadata.run === run && Array.isArray(metadata.ended) && metadata.ended.includes('running')
    if (ran.rejected || ran.timedOut || ran.code !== EX.TEMPFAIL || !running) {
      const lost = ran.code === EX.TEMPFAIL && metadata?.run === run && Array.isArray(metadata.outcome_unknown) ? metadata.outcome_unknown : []
      const noJob = ran.code === EX.TEMPFAIL && metadata?.run === run && Array.isArray(metadata.ended) && metadata.ended.length === 0, line = String(failureIn(ran.output)?.english || op?.error?.message || firstLine(ran.output) || 'exit code ' + ran.code)
      const stop = lost.length ? stopOf('outcome_unknown', { detail: 'The Hub does not know what came of the job ' + lost.join(', ') + ' of the run ' + run + '. An administrator settles it on the Hub.' }) : noJob ? stopOf('not_started', { detail: 'The Hub has no job of the run ' + run + ': ' + clip(line, 800) }) : toolStop(ran, 'download-returns.ts')
      stop.lost = lost.length > 0
      stop.noJob = noJob
      // What the tool said where no job is known to be at work: it came to nothing, never was, or cannot be read. A command the client did not run says nothing of it, and neither does one read
      // that failed after this launch has seen the job at work: the next launch asks again. That its outcome is not known says the Hub itself, also of a job this launch has seen at work.
      if (lost.length) stop.over = stop.result.detail
      else if (!ran.rejected && !seen && !(Array.isArray(metadata?.ended) && metadata.ended.includes('running'))) stop.over = line
      throw stop
    }
    if (halted()) return null
    seen = true
    now('device', executing(s, Math.round((slice * WAIT_SLICE) / 60)))
  }
  const minutes = Math.round((slices * WAIT_SLICE) / 60), stop = stopOf('still_running', { facts: { minutes }, detail: 'The test execution of the run ' + run + ' had not ended after ' + minutes + ' minutes. Its device output is not here yet.' })
  stop.usedUp = true; stop.over = stop.result.detail
  throw stop
}

// The plans of the merge go to the Hub once more as they are; the merge tool does not run again. The Hub sends a submission it accepts to the devices once, and one it did not send it tries again.
const resubmittable = (s) => typeof s.plans.latest === 'string' && s.plans.latest !== ''
async function resubmitPlans(s, after = 0) {
  // The pause and the submission are one command, and together they stay under what a command may take.
  const ran = await sh(nodeCmd('submit-plans.ts') + ' ' + HUB + ' --run ' + q(s.merge.run) + ' --model ' + q(ctx.model) + ' --plans ' + q(s.plans.latest) + ' --timeout-sec ' + Math.min(MERGE_SUBMIT_WAIT, LIMIT - after - 30) + (after ? ' --after-sec ' + after : '') + ' ' + ONE(), '正在重新提交' + bookOf(s) + '，上次没有发到设备')
  if (ran.code !== EX.OK) throw toolStop(ran, 'submit-plans.ts')
}

const ANALYSIS = {
  type: 'object', additionalProperties: false,
  properties: {
    judged: { type: 'string', description: 'What the device run came to and why, in one or two sentences. The verdict is that of the run, also where its cause is not settled.' },
    cause: { type: 'string', description: 'How the device answered and where that differs from the expectation.' },
    root_cause: { type: 'string', maxLength: 80, description: 'The root cause, for the user: one short Chinese sentence, of about 30 characters, that states one fact, the one that made the case fail, in words the user knows, and no second cause. The plan is called 自动化用例 there.' },
    remedy: { type: 'string', description: 'The change of the plan that a ground supports and no round has tried, as exactly as a writer needs it. Where the next plan cannot test it, and after the last round, how the user can test it.' },
    evidence: { type: 'object', additionalProperties: false, description: 'The output that your conclusion rests on, named and not copied: one file of this run, with the first and the last line by their numbers in that file. The task file has them before the |; the numbers that read_file puts before its lines are others. The program takes whole lines from the first one on, up to 4,000 characters.', properties: { excerpt: { type: 'string', description: 'The name that the task file gives to the file, such as log.' }, file: { type: 'string', description: 'Instead of excerpt: the path of that file.' }, from_line: { type: 'integer' }, to_line: { type: 'integer' } }, required: ['from_line', 'to_line'] },
    commands_to_check: { type: 'array', items: { type: 'string' }, description: 'Optional. Commands the next writing round should have the manual entry of, each as it is typed, without its values.' },
    read_beyond_packet: { type: 'array', items: { type: 'string' }, description: 'Optional. The files read besides the task file.' },
    attribution: { type: 'string', description: 'The registered code of the cause, as your instructions explain them.' },
    defect_candidate: { type: 'object', additionalProperties: false, description: 'Optional, and only with attribution target_side: the manual or a bound specification says the same as the author, or nothing of it, and the device does otherwise.', properties: { repro: { type: 'string', description: 'For the user, who reads it in the report: how to see it again, in Chinese and in words the user knows. The plan is called 自动化用例 there.' }, expected: { type: 'string', description: 'One expected result, copied verbatim from the test case.' }, actual: { type: 'object', additionalProperties: false, description: 'What the device answered, named and not copied, as evidence is.', properties: { excerpt: { type: 'string' }, file: { type: 'string' }, from_line: { type: 'integer' }, to_line: { type: 'integer' } }, required: ['from_line', 'to_line'] }, in_force: { type: ['object', 'null'], additionalProperties: false, description: 'The lines that a device or a test host printed in this run that show the function under test at work, by what it did: named and not copied, as evidence is. A line that sets or lists its configuration shows that it is configured, not that it worked, and the text of a step is no output of the device. null when no line shows it at work.', properties: { excerpt: { type: 'string' }, file: { type: 'string' }, from_line: { type: 'integer' }, to_line: { type: 'integer' } }, required: ['from_line', 'to_line'] } }, required: ['repro', 'expected', 'actual', 'in_force'] },
    author_conflict: { type: 'object', additionalProperties: false, description: 'Optional, when the device follows a line of the manual of the same build, or of a specification bound to this compile, that the test case contradicts.', properties: { author: { type: 'string', description: 'One line, copied verbatim from the test case.' }, manual: { type: 'string', description: 'That line, copied verbatim from the manual entry or the specification.' }, reference: { type: 'string', description: 'The reference alone, without the file name, line number or source printed beside it: tree:…@… of the manual entry, or src:… of the specification.' } }, required: ['author', 'manual', 'reference'] },
  },
  required: ['judged', 'cause', 'root_cause', 'remedy', 'evidence', 'attribution'],
}
// The codes come from the position (pipeline.ts reads them from the generated vocabulary): the hand-back takes one of them and nothing else, so
// a cause written in other words is refused where the model writes it and not after the analysis is done.
const analysisSchema = (codes) => (Array.isArray(codes) && codes.length
  ? { ...ANALYSIS, properties: { ...ANALYSIS.properties, attribution: { ...ANALYSIS.properties.attribution, enum: codes.map((c) => c.code) } } }
  : ANALYSIS)
// The parts for people can have words of the compile's own workings, which the tool that takes a conclusion names by the part (functions/own-words.ts). These parts then go back once, with those words and the conclusion they are
// of, and nothing else. What comes back is taken as it is; where nothing does, the first words stay.
const FOR_PEOPLE = { root_cause: ANALYSIS.properties.root_cause, repro: ANALYSIS.properties.defect_candidate.properties.repro }
const partsOf = (own) => ({ type: 'object', additionalProperties: false, properties: Object.fromEntries(Object.keys(own).map((part) => [part, FOR_PEOPLE[part]])), required: Object.keys(own) })
const sentBack = (r, { judged, cause, root_cause, remedy, attribution, defect_candidate }, own) => 'The conclusion on the failed run of test case ' + r.autoid + ' that was handed in:\n' + JSON.stringify({ judged, cause, root_cause, remedy, attribution, ...(own.repro ? { defect_candidate } : {}) }, null, 1) + '\n\n' + Object.entries(own).map(([part, words]) => 'Its ' + part + ' has ' + words.join(', ') + '.').join(' ') + ' Hand back ' + Object.keys(own).join(' and ') + ' without ' + (Object.values(own).flat().length > 1 ? 'these words' : 'this word') + '; the rest of the conclusion is kept.'
// So does the part that shows that the function took effect, with the reason why it was not taken: what a case can end with as a defect of the device hangs on it (functions/device-defect.ts).
const IN_FORCE = { type: 'object', additionalProperties: false, properties: { in_force: ANALYSIS.properties.defect_candidate.properties.in_force }, required: ['in_force'] }, NOT_TAKEN = 'defect_candidate.in_force: '
const AT_WORK = '正在补 ', atWorkOf = (r) => named(AT_WORK + r.k + ' 号失败分析里的设备输出', r.autoid)
const inForceBack = (prompt, candidate, why) => prompt + '\n\nThis run was analysed, and the conclusion has this defect_candidate:\n' + JSON.stringify(candidate, null, 1) + '\n\nIts in_force was not taken: ' + why + '. Hand back in_force alone; the rest of the conclusion is kept.'
// An analysis that an earlier version of the pack had made was not asked for it. It is given as it is, with nothing else to settle.
const inForceAsked = (r, file, why) => 'Test case ' + r.autoid + ' failed in a run, and the failure was analysed. The analysis stands as it is:\n' + JSON.stringify(r.finding, null, 1) + '\n\nIt was not asked which lines show the function under test at work: in_force. The task file of that run is `' + file + '`, and `read_file` reads it.' + (why === undefined ? '' : ' The in_force that was handed in was not taken: ' + why + '.') + ' Hand back in_force alone.'
// What people call the parts of a conclusion that a check can leave out. The tool names the part in front of each reason.
const PARTS = { cause: '原因', root_cause: '根本原因', evidence: '证据', attribution: '原因归类', defect_candidate: '设备缺陷候选', 'defect_candidate.in_force': '功能起了作用的设备输出', author_conflict: '测试用例与手册或规格书的冲突' }
const partsLeftOut = (left) => [...new Set(left.map((line) => String(line).split(':')[0]))].map((part) => '“' + (PARTS[part] ?? part) + '”').join('、')

/** The rows of a run that an analyst is sent for: they hold output to read and are not analysed yet. What the runner had reported and the Hub could not prove says nothing of the plan (functions/delivery.ts, isUnproven), and a run that confirms a defect of the device is compared by the program (functions/device-defect.ts). */
const toAnalyse = (s, rows) => rows.filter((r) => r.output && !r.unproven && !r.confirms && !s.notes.have.includes(r.index))
const ANALYST = 'failure-attribution:failure-attributor'
/** The command that writes the task of an analyst on the run of a case, with what its rounds before came to, and lays the numbered output of the run into the folder `into`. */
const analystTask = (s, r, into, taskFile) => {
  const n = r.prior.length + 1
  const hist = n === 1 ? '' : ' --round ' + n + (r.round_limit === undefined || r.round_limit === 3 ? '' : ' --round-limit ' + r.round_limit) + ' --prior-plans ' + q(r.prior.map((p) => p.plans).join(',')) + ' --prior-returns ' + q(r.prior.map((p) => p.returns).join(',')) + (r.prior.some((p) => p.notes) ? ' --prior-notes ' + q(r.prior.map((p) => p.notes ?? '-').join(',')) : '')
  return nodeCmd('task-brief.ts') + ' --role attribution --case ' + q(r.autoid) + ' --brief ' + q(r.log ? r.returns + '/' + r.log : r.returns) + ' --out ' + q(within(into, 'analysis/' + r.index + '.json')) + ' --task-file ' + q(taskFile) + ' --run ' + q(r.plan_dir ?? s.plan_dir) + ' --item ' + q(r.item_file) + hist
}
/** `meanwhile`: others are still written. Whether the model service answers nobody is then left for the end of the round, which stops the launch. */
async function analyze(g, s, rows, meanwhile = false) {
  phase('失败分析')
  const place = meanwhile ? 'device' : 'step'
  // Of this launch: the analyses that got no answer, and how many subagents had been answered when analysts were last sent. One is sent once for a run of a case, while others are written or at the end of the
  // round. It is known by the folder that run came back in: the rest of a round can be opened anew in another folder meanwhile.
  const { silent: unanswered } = g.analyses, ranIn = r => r.returns.replace(/\/?[^/]+$/, '') || '.', ofRun = r => r.returns + ':' + r.index
  const kept = new Set()
  const noteKey = r => idemKey(ranIn(r), 'note', r.index + ':' + (r.prior.length + 1))
  const unavailableKey = r => idemKey(ranIn(r), 'analysis_unavailable', r.index + ':' + (r.prior.length + 1))
  // What a tool said is kept in the checkpoint for whoever maintains the compile: the tools a model runs too say it in English.
  const rememberUnavailable = async (r, fact, said) => {
    g.cp.idempotency[unavailableKey(r)] = said === undefined ? fact : fact + '：' + said
    over(casesOf([r]) + ' 的失败分析没有做成，重新编写时不带分析')
    await saveCheckpoint(g.cp)
    g.dirty = false
  }
  const todo = rows.filter(r => !unanswered.has(ofRun(r)) && !Object.hasOwn(g.cp.idempotency, noteKey(r)) && !Object.hasOwn(g.cp.idempotency, unavailableKey(r)))
  const tasks = []
  if (todo.length) now(place, '正在准备 ' + todo.length + ' 条用例的失败分析')
  for (const r of todo) {
    const made = await sh(analystTask(s, r, s.round_dir, 'tasks/analysis/' + r.k + '-' + (r.prior.length + 1) + '-1.md'), '正在准备 ' + r.k + ' 号的失败分析')
    if (made.code !== EX.OK || firstLine(made.output) === '') {
      await rememberUnavailable(r, '失败分析 ' + r.k + ' 的任务简报没有生成', firstLine(made.output) || '工具没有返回任务简报（退出码 ' + made.code + '）')
      continue
    }
    tasks.push({ row: r, prompt: made.output.trim() })
  }
  // Serialize note writes. An actual unavailable or refused conclusion has its failure kept in the
  // existing checkpoint, so reopening the folder does not mistake it for work that never ran.
  let noting = Promise.resolve()
  const analyseOne = async ({ row: r, prompt }) => {
    const label = '失败分析 ' + r.k
    const before = r.whole?.before, rules = r.passed_other_rules ? ' The executor had other rules in that run.' : '', passed = r.whole !== undefined
      ? r.whole.cases + ' cases of this compile stood in one workbook in this run.' + (before ? ' The same plan passed before in a workbook of ' + before + (before === 1 ? ' case.' : ' cases.') + rules + (r.passed_log === undefined ? '' : ' The log of that run: ' + r.passed_log + '.') : '') + '\n\n'
      : r.passed_log === undefined ? '' : 'The same plan passed in another run of this compile.' + rules + ' The log of that run: ' + r.passed_log + '\n\n'
    const result = await invokeAgent(prompt + '\n\n' + passed + HAND_BACK, { agentType: ANALYST, label: shown(label, r.autoid), phase: '失败分析', schema: analysisSchema(s.attribution_codes) })
    const note = (answer) => sh(nodeCmd('pipeline.ts') + ' note --dir ' + q(s.notes.dir) + ' --autoid ' + q(r.autoid) + ' --index ' + q(r.index) + ' --round ' + (r.prior.length + 1) + ' --returns ' + q(r.returns) + ' --item ' + q(r.item_file) + ' --run ' + q(r.plan_dir ?? s.plan_dir) + ' --result ' + base64(JSON.stringify(answer)), '正在保存 ' + r.k + ' 号的失败分析')
    let words, untaken, conclusion = result.value
    noting = noting.then(async () => {
      let refusal, said
      const answer = result.value
      // A call that brought no answer is no analysis of the case and is not recorded as one: the case goes to its rework without one.
      if (answer === null || answer === undefined) { unanswered.set(ofRun(r), missingResult(label, r.autoid, result.refused).english); over(casesOf([r]) + ' 的失败分析没有得到回答'); return }
      if (typeof answer !== 'object') refusal = label + ' 没有交回结构化结论'
      else {
        const ran = await note(answer)
        if (ran.code === EX.OK) {
          kept.add(r.index); g.cp.idempotency[noteKey(r)] = r.autoid; g.dirty = true
          const told = lastJson(ran.output), left = told?.left_out
          words = told?.own_words
          untaken = Array.isArray(left) ? left.find((line) => String(line).startsWith(NOT_TAKEN))?.slice(NOT_TAKEN.length) : undefined
          if (Array.isArray(left) && left.length) over(casesOf([r]) + ' 的失败分析已完成，其中的' + partsLeftOut(left) + '没有通过检查，没有采用')
        }
        else { refusal = label + ' 的结论未收下'; said = firstLine(ran.output) || '退出码 ' + ran.code }
      }
      if (refusal !== undefined) await rememberUnavailable(r, refusal, said)
    })
    await noting
    if (untaken !== undefined) {
      phase('失败分析', { total: SENT.失败分析 += 1 })
      const again = await invokeAgent(inForceBack(prompt, conclusion.defect_candidate, untaken) + '\n\n' + HAND_BACK, { agentType: ANALYST, label: atWorkOf(r), phase: '失败分析', schema: IN_FORCE }), in_force = again.value?.in_force
      if (in_force) { conclusion = { ...conclusion, defect_candidate: { ...conclusion.defect_candidate, in_force } }; noting = noting.then(() => note(conclusion)); await noting }
    }
    if (words === undefined) return
    over(casesOf([r]) + ' 的失败分析要改写一次：“' + [...new Set(Object.values(words).flat())].join('”、“') + '”不好懂')
    phase('失败分析', { total: SENT.失败分析 += 1 })
    const { root_cause, repro } = (await invokeAgent(sentBack(r, conclusion, words) + '\n\n' + HAND_BACK, { agentType: ANALYST, label: named('正在改写 ' + r.k + ' 号失败分析里的一句话', r.autoid), phase: '失败分析', schema: partsOf(words) })).value ?? {}
    if (typeof root_cause !== 'string' && typeof repro !== 'string') { over(casesOf([r]) + ' 的失败分析没有改写成，用原来的话'); return }
    noting = noting.then(() => note({ ...conclusion, ...(typeof root_cause === 'string' ? { root_cause } : {}), ...(typeof repro === 'string' ? { defect_candidate: { ...conclusion.defect_candidate, repro } } : {}) }))
    await noting
  }
  SENT.失败分析 += tasks.length
  phase('失败分析', { total: SENT.失败分析 })
  if (tasks.length) g.analyses.before = answered
  const atOnce = Math.max(1, Math.min(Number(s.width) || 1, tasks.length)), all = tasks.map(({ row }) => row)
  let analysed = 0
  const tell = () => { if (all.length) now(place, all.length === 1 ? '正在分析' + casesOf(all) + ' 为什么没有通过' : '正在分析没有通过的用例：分析完 ' + analysed + ' 条，共 ' + all.length + ' 条') }
  tell()
  await Promise.all(Array.from({ length: atOnce }, async () => { for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) { await analyseOne(task); if (++analysed < all.length) tell() } }))
  // Nobody was answered since they were sent: the model service, not these cases. The launch stops once for a round, so that the round is not spent without its analyses; the next one sends for them. A single
  // one says that only where nobody was answered in the whole launch.
  const silentKey = idemKey(s.round_dir, 'analysis_unanswered', 'all'), silent = rows.flatMap((r) => unanswered.get(ofRun(r)) ?? [])
  if (!meanwhile && silent.length > (answered ? 1 : 0) && answered === g.analyses.before && !Object.hasOwn(g.cp.idempotency, silentKey)) {
    g.cp.idempotency[silentKey] = String(silent.length)
    await saveCheckpoint(g.cp); g.dirty = false
    throw silent.length > 1 ? stopOf('analyses_silent', { facts: { n: silent.length }, detail: clip(silent[0], 800) }) : stopOf('case_silent', { facts: { about: casesOf(rows.filter((r) => unanswered.has(ofRun(r)))) + ' 的失败分析' }, detail: clip(silent[0], 800) })
  }
  const left = rows.filter((r) => !kept.has(r.index) && !s.notes.have.includes(r.index))
  if (rows.length) over('失败分析已结束：' + kept.size + ' 条有结论' + (left.length ? '，' + left.length + ' 条没有（' + casesOf(left) + '）' : ''), place)
  return kept.size
}

/**
 * What shows the function at work was not asked of an analysis that an earlier version of the pack had made, and what becomes of its case at a renewal hangs on it (functions/device-defect.ts). It is asked now, and it alone: what the analysis said of
 * the cause, of what was expected and of what came back is given and stays as it is. Made anew, an analysis can lay the failure elsewhere, although nothing new is known of the run. Lines that are none are asked for once more. Where nobody answers
 * the launch stops once, as it does for analyses, and after that the next renewal asks.
 */
async function askInForce(g, s, rows) {
  phase('失败分析', { total: SENT.失败分析 += rows.length })
  const waiting = [...rows], silent = []
  let done = 0, found = 0
  const tell = () => now('step', '正在补充以前的失败分析（哪些设备输出证明功能起了作用）：完成 ' + done + ' 条，共 ' + rows.length + ' 条')
  const one = async (r) => {
    const into = r.notes_dir.replace(/[\\/]?[^\\/]+$/, '') || '.', file = 'tasks/in-force/' + r.k + '-' + (r.prior.length + 1) + '.md', made = await sh(analystTask(s, r, into, file), '正在准备 ' + r.k + ' 号要补充的一项')
    if (made.code !== EX.OK) return over(casesOf([r]) + ' 的失败分析没有补充成')
    for (let said; ;) {
      const result = await invokeAgent(inForceAsked(r, file, said) + '\n\n' + HAND_BACK, { agentType: ANALYST, label: atWorkOf(r), phase: '失败分析', schema: IN_FORCE })
      if (result.value?.in_force === undefined) { silent.push(missingResult('失败分析 ' + r.k, r.autoid, result.refused).english); return }
      const ran = await sh(nodeCmd('pipeline.ts') + ' in-force --dir ' + q(r.notes_dir) + ' --autoid ' + q(r.autoid) + ' --index ' + q(r.index) + ' --returns ' + q(r.returns) + ' --result ' + base64(JSON.stringify({ in_force: result.value.in_force })) + (said === undefined ? '' : ' --last yes'), '正在保存 ' + r.k + ' 号补充的一项'), kept = lastJson(ran.output)
      if (ran.code !== EX.OK) return over(casesOf([r]) + ' 的失败分析没有补充成')
      if (kept?.left_out === undefined) { if (result.value.in_force !== null) found++; return }
      if (said !== undefined) return
      said = kept.left_out
    }
  }
  tell()
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Number(s.width) || 1, rows.length)) }, async () => { for (let row = waiting.shift(); row !== undefined; row = waiting.shift()) { await one(row); if (++done < rows.length) tell() } }))
  const key = idemKey(s.round_dir, 'in_force_unanswered', 'all')
  if (silent.length > 1 && silent.length === rows.length && !Object.hasOwn(g.cp.idempotency, key)) {
    g.cp.idempotency[key] = String(silent.length)
    await saveCheckpoint(g.cp); g.dirty = false
    throw stopOf('analyses_silent', { facts: { n: silent.length }, detail: clip(silent[0], 800) })
  }
  over('以前的失败分析已补充：' + rows.length + ' 条里 ' + found + ' 条有证明功能起了作用的设备输出' + (silent.length ? '，' + silent.length + ' 条没有得到回答' : ''), 'step')
}

/**
 * A plan passed without coming to the place at which the device had failed in an earlier run of its case. Two subagents beside each other read both plans, and each says whether the later one still tests that: that it does not counts where both say so.
 * The tool holds the steps they quote against the plans (functions/plan-comparison.ts), and an answer that does not hold is asked for once more. A case can have more than one such place, and the tool gives them one after the other. A case of which
 * nobody gave an answer (`compared`) goes on as one that passed, and the next launch asks again.
 */
async function comparePlans(g, s, rows) {
  phase('失败分析', { total: SENT.失败分析 += 2 * rows.length })
  const waiting = [...rows]
  let done = 0
  const tell = () => now('write', done < rows.length ? '正在比较前后两份自动化用例：比较完 ' + done + ' 条，共 ' + rows.length + ' 条' : '')
  const one = async ({ k, autoid }) => {
    const words = 'compare --state ' + q(ctx.state) + ' --case ' + q(k)
    for (;;) {
      const task = await pipeline(words, '正在准备比较 ' + k + ' 号的两份自动化用例')
      if (!task.prompt) return
      const ask = async (n, why) => (await invokeAgent(task.prompt + (why ? '\n\nThe answer that was handed in does not count: ' + why + '.' : '') + '\n\n' + HAND_BACK, { agentType: task.subagent_type, label: named((n ? '正在另外比较 ' : '正在比较 ') + k + ' 号的两份自动化用例', autoid), phase: '失败分析', schema: task.schema })).value ?? null
      const keep = (answers, last = '') => pipeline(words + ' --result ' + base64(JSON.stringify(answers)) + last, '正在保存 ' + k + ' 号的比较结果')
      let answers = await Promise.all([0, 1].map((n) => ask(n))), kept = await keep(answers)
      if (kept.again) { answers = await Promise.all(answers.map((one, n) => (kept.again[n] === null ? one : ask(n, one === null ? '' : kept.again[n])))); kept = await keep(answers, ' --last yes') }
      if (!kept.kept) { g.compared.add(k); over(casesOf([{ k, autoid }]) + ' 的两份自动化用例没有比较出结果'); return }
    }
  }
  tell()
  await Promise.all(Array.from({ length: Math.max(1, Math.min(Math.floor((Number(s.width) || 1) / 2), rows.length)) }, async () => {
    for (let row = waiting.shift(); row !== undefined; row = waiting.shift()) { try { await one(row) } catch (error) { g.compared.add(row.k); over(casesOf([row]) + ' 的两份自动化用例没有比较成' + why(error)) } done++; tell() }
  }))
}
const toCompare = (g, s) => (s.findings?.compare ?? []).filter(({ k }) => !g.compared.has(k))

// The open record names the booking of the launch that opened the compile, or the one its first round goes on under (rebook). A later launch in the same work folder carries on from that state and may be given
// another booking (the user asked for the case again and the model booked the environment anew): the closing tools settle the booking this launch was given,
// and the one in the record is not touched. A launch given the record's own booking, or none, leaves it to the record, as every launch did. The delivery has
// the record in hand and passes the booking only when it differs; a stop has not, so it passes the booking it was given and the tool compares.
const launchBooking = (recorded) => (ctx.booking !== undefined && ctx.booking !== recorded ? ['--booking ' + q(ctx.booking), ...(ctx.bookingAcquired ? ['--booking-acquired yes'] : [])] : [])

// The end of a launch that delivers nothing: pipeline.ts stop --end releases the bookings that are this compile's own (the one it ran on and the one this launch was given,
// each only when whoever made it was the compile), leaves the user's own, and says in sentences what became of them. When it does not answer, the user is told that
// what became of the booking is not known.
const settleWords = (end) => ['stop --state ' + q(root.state), HUB, '--open ' + q(root.open), '--end ' + end, ...launchBooking(undefined), ...(ctx.keepBooking ? ['--keep-booking yes'] : end === 'nothing_delivered' && ctx.releaseBooking ? ['--release-booking yes'] : [])]
async function settleBookings(end) {
  now('step', '正在处理测试环境的预订')
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + settleWords(end).join(' ') + ' ' + ONE(), '正在处理测试环境的预订'), value = lastJson(ran.output)
  if (ran.code === EX.OK && value !== null && Array.isArray(value.lines)) return value
  return { lines: ['没能确认测试环境的预订有没有释放。请再要求释放一次，或请管理员检查。'], environment_released: false, booking: null, bookings: [], detail: 'pipeline.ts stop, exit code ' + ran.code + ': ' + clip(failureIn(ran.output)?.english ?? (firstLine(ran.output) || 'no output'), 300) }
}

// A case can be left out of the later runs and still be delivered: a round ran it in a workbook of its own that passed as a whole, and no later run says otherwise.
const leftOut = (excluded, cases) => { const delivered = new Set((cases ?? []).filter((c) => c.status === 'accepted').map((c) => c.autoid)); return excluded.filter((r) => !delivered.has(r.autoid)) }

const endWhole = async (s, how, end = 'refused') => sayCame(await pipeline('whole --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --end ' + end + how, '正在结束全部用例的整份执行', s.judge))

/**
 * What cases without a solution lack beside passed ones of their kind (functions/open-settings.ts), for the user alone. The program tells no writer, analyst or auditor of it, and these find every file of the work folder: so it is in none, and stands in the
 * last reply. A compile that is cut into scopes has the reply of its final step, which reads no state.
 */
async function otherSettings(s) {
  if (ctx.part || !s.excluded.length) return []
  const ran = await sh(nodeCmd('pipeline.ts') + ' left-open --state ' + q(ctx.state), '正在和已通过的用例比较设置'), cases = ran.code === EX.OK ? lastJson(ran.output)?.cases ?? [] : []
  return cases.length ? ['', '下面的用例没有证实是设备缺陷。已通过的同类用例还做了这些设置，它们没有做，可能因此没有通过：', ...cases.map((c) => '- ' + c.autoid + ' ' + c.title + '：' + c.settings.map(({ line, objects }) => line + '（' + objects.join('、') + '）').join('；'))] : []
}

async function deliver(pos) {
  phase('交付')
  const s = pos.state, rec = pos.opened?.record
  const allRuns = [...new Set(s.merge_runs ?? [])]
  const given = ctx.part ? [] : launchBooking(rec?.booking)
  if (given.length) now('step', '正在写交付报告和自动化用例 Excel，然后处理两份测试环境的预订：编译自己预订的释放，您预订的保留')
  const words = [HUB, '--runs ' + q(allRuns.join(',')), '--recompose ' + q(s.recompose_run), '--state ' + q(ctx.state), ...(s.returns.done ? ['--returns ' + q(s.returns.done)] : []), '--open ' + q(s.open), '--out ' + q(s.delivery.dir), ...given, ...(ctx.part ? ['--keep-input yes', '--keep-booking yes'] : ctx.keepBooking ? ['--keep-booking yes'] : ctx.releaseBooking ? ['--release-booking yes'] : [])]
  const name = '正在生成交付文件', ran = await sh(nodeCmd('assemble-delivery.ts') + ' ' + words.join(' ') + ' ' + ONE(), name), value = await whole(ran, name)
  if (value !== null && Array.isArray(value.hints)) {
    if (ran.code === EX.OK && value.hints.length === 0) {
      return {
        ...(ctx.part ? { receipt: value.files?.['delivery.json'] } : {}),
        status: 'done', delivery: value.out, reply: [value.reply, ...await otherSettings(s)].join('\n'), totals: value.totals, files: Object.keys(value.files ?? {}), cases: value.cases, booking: value.booking, judge: s.judge, reviewed: s.reviewed, excluded: leftOut(s.excluded, value.cases),
        ...(Array.isArray(value.bookings) ? { bookings: value.bookings } : {}), ...(value.next ? { next: value.next } : {}),
        ...(value.clarification_batch ? { clarification_batch: value.clarification_batch } : {}),
        ...(typeof rec?.estimated_minutes === 'number' ? { estimated_minutes: rec.estimated_minutes } : {}),
        ...(Array.isArray(rec?.batches) ? { batches: rec.batches } : {}),
      }
    }
    throw stopOf('delivery_incomplete', { facts: { hints: value.hints }, detail: clip('What the report lacks: ' + value.hints.map((h) => h.autoid + ': ' + h.missing).join('; '), 800), hints: value.hints, delivery: value.out })
  }
  throw toolStop(ran, 'assemble-delivery.ts')
}

// A complete index is a restart point: no device dispatch, not even when the last attempt stopped during final assembly.
async function assembleScopes(pos) {
  phase('交付')
  begin('正在合并各部分的交付文件')
  const { summary, nothing_delivered } = pos.schedule
  const details = { judge: pos.state?.judge ?? ctx.judge, reviewed: summary.reviewed ?? [], excluded: summary.excluded ?? [] }
  if (nothing_delivered) {
    const closed = await settleBookings('nothing_delivered')
    return { ...details, status: 'done', delivery: null, files: [], cases: summary.cases, totals: summary.totals,
      reply: [summary.reply, ...closed.lines].join('\n'), booking: closed.booking, bookings: closed.bookings }
  }
  const words = [HUB, '--index ' + q(SCHEDULE), '--open ' + q(root.open), '--state ' + q(root.state), '--out ' + q('delivery-final'),
    ...launchBooking(pos.opened.record?.booking), ...(root.keepBooking ? ['--keep-booking yes'] : root.releaseBooking ? ['--release-booking yes'] : [])]
  const name = '正在合并各个编译范围的交付文件', ran = await sh(nodeCmd('assemble-scopes.ts') + ' ' + words.join(' ') + ' ' + ONE(), name)
  const value = await whole(ran, name)
  if (ran.code !== EX.OK || !value?.out || value.hints?.length !== 0) throw toolStop(ran, 'assemble-scopes.ts')
  return { ...details, status: 'done', delivery: value.out, reply: value.reply, totals: value.totals, files: Object.keys(value.files), cases: value.cases,
    booking: value.booking, ...(value.bookings ? { bookings: value.bookings } : {}), ...(value.next ? { next: value.next } : {}), ...(value.clarification_batch ? { clarification_batch: value.clarification_batch } : {}) }
}

/** Where the compile stood, by the step that pipeline.ts stop names. */
const STOOD = {
  before_opening: '创建运行之前', opened: '创建运行以后', writing: '用例重组和脚本编写', written: '脚本编写完成以后',
  open_compile: '创建运行', download_and_init: '创建运行', set_aside: '创建运行', renew: '创建运行', rebook: '创建运行', write_cases: '用例重组和脚本编写', reopen_stopped: '脚本编写', reopen_refused: '脚本编写', reopen_waiting: '脚本编写', resume_judge: '审核',
  merge_step: '脚本合并', take_apart: '脚本合并', run_whole: '脚本合并', wait_returns: '测试执行', residue_check: '测试执行', handle_unsent: '测试执行', relaunch_resubmit: '测试执行', analyze_and_rework: '失败分析', deliver: '交付',
}
const onDevices = ({ active_remote_jobs: active = [], lost_remote_jobs: lost, active_remote_jobs_unknown: unread }) => (active.length ? '设备上还有 ' + active.length + ' 个测试执行没有做完。它们结束以后再启动一次编译，会取回结果并继续。'
  : lost ? '有 ' + lost + ' 个测试执行的结果不明，请管理员在 Hub 上处理。' : unread ? '没能向 Hub 查清设备上还有没有测试执行在做。' : '设备上没有正在做的测试执行。')
/** How far the compile is, in one sentence: what a stop, by the user or by an error, says of its cases (functions/round-position.ts, howFar). */
const howFar = ({ cases, passed, out, together }) => {
  const left = cases - passed - out
  return '共 ' + cases + ' 条用例：' + [passed ? '已经通过 ' + passed + ' 条' : '还没有用例通过', ...(out ? ['不再编译 ' + out + ' 条'] : []), ...(left ? ['还有 ' + left + ' 条没有做完'] : [])].join('，')
    + (together && !left ? '；全部用例合在一起的测试执行还没有通过' : '') + '。'
}
async function stopCompile() {
  begin('正在停下编译')
  const words = ['stop --state ' + q(ctx.state), HUB, '--open ' + q(ctx.open), ...launchBooking(undefined), ...(ctx.keepBooking ? ['--keep-booking yes'] : ctx.releaseBooking ? ['--release-booking yes'] : [])]
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + words.join(' ') + ' ' + ONE(), '正在保存现场并停下'), value = lastJson(ran.output)
  if (ran.code !== EX.OK || value === null) throw toolStop(ran, 'pipeline.ts stop')
  return {
    status: 'stopped',
    stopped_by_user: true,
    stopped_at_step: value.stopped_at_step,
    active_remote_jobs: value.active_remote_jobs ?? [],
    ...(value.active_remote_jobs_unknown ? { active_remote_jobs_unknown: true } : {}), ...(value.lost_remote_jobs ? { lost_remote_jobs: value.lost_remote_jobs } : {}),
    environment_released: value.environment_released === true,
    booking: value.booking ?? null,
    ...(Array.isArray(value.bookings) ? { bookings: value.bookings } : {}),
    reason: '已按您的要求停下编译，停在' + (STOOD[value.stopped_at_step] ?? '当前这一步') + '。' + (value.far ? howFar(value.far) : '') + onDevices(value) + (value.lines ?? []).join(''),
  }
}

// Nothing was delivered and the compile is over: its bookings are settled as a delivery settles them, and the reply says what became of each. There is no delivery.json then:
// what the tool, the Hub or the model said of a case that stopped is in `excluded` alone.
async function nothingDelivered(pos) {
  // A case that a fault of the compile itself kept from a result is told apart from the others, as in a delivery (causeLists of functions/delivery.ts). No workbook has gone
  // out since the compile was opened or last went on under a newer pack: a delivery calls such cases not executed.
  // One that ran before that did not pass, and what its runs showed of the device is told of it.
  const s = pos.state, n = s.excluded.length, faults = s.excluded.filter((r) => r.compile_fault), own = s.excluded.filter((r) => !r.compile_fault), failed = own.filter((r) => r.ran), idle = own.filter((r) => !r.ran), defects = failed.filter((r) => r.device_defect).length
  const list = (name, rows) => (rows.length ? ['', name + ' ' + rows.length + ' 条：', ...rows.map((r) => '- ' + r.autoid + ' ' + r.title + '：' + (r.device_defect ? '设备缺陷。' : '') + r.cause + (r.device_defect?.runs ? '最近 ' + r.device_defect.runs + ' 次走到同一处的执行里，有 ' + r.device_defect.failed + ' 次和预期不符。' : '')), ...(rows.some((r) => r.judged) ? ['', '这些原因没有经过人工确认。'] : [])] : [])
  const closed = await settleBookings('nothing_delivered')
  return {
    status: 'done', delivery: null, reply: ['这次编译了 ' + n + ' 条测试用例：通过 0 条' + (failed.length ? '，没有通过 ' + failed.length + ' 条' + (defects ? '，其中设备缺陷 ' + defects + ' 条' : '') : '') + (idle.length ? '，没有执行 ' + idle.length + ' 条' : '') + (faults.length ? '，因为编译工作流的问题没有做完 ' + faults.length + ' 条' : '') + '。', '没有用例通过，所以没有自动化用例 Excel。',
      ...list('没有通过的', failed), ...list('没有执行的', idle), ...list('编译工作流的问题', faults), ...(closed.lines.length ? ['', ...closed.lines] : [])].join('\n'),
    totals: { cases: n, accepted: 0, failed: failed.length, unsettled: 0, unrun: n - failed.length }, files: [], judge: s.judge, reviewed: s.reviewed, excluded: s.excluded,
    ...(closed.booking ? { booking: closed.booking, bookings: closed.bookings } : {}), ...(closed.detail ? { detail: closed.detail } : {}),
  }
}

const pendingResidueChecks = (g, s) => (s.residue_checks?.checks ?? []).filter((c) => !g.cp.idempotency[idemKey(s.merge.run ?? s.plan_run, 'residue_check', c.device + ':' + c.line)])
const residueSummary = (g, s) => { const k = (s.merge.run ?? s.plan_run) + ':residue_check:', d = Object.entries(g.cp.idempotency).filter(([x]) => x.startsWith(k)).map(([, v]) => String(v)); return d.length ? ' Configuration left on the devices was looked for: ' + d.join(', ') : '' }
// The step the returns of the batch the round is at are waiting for.
function returnsStep(g, s) {
  // A stop ends its launch, so a launch that finds the stop of an unsent dispatch recorded is a start again, and starting again is how the member says the reason was handled: the plans go to the Hub once more,
  // as they are, before the stored refusal is read again. Once for each returns directory: a launch that finds this directory already resubmitted only waits for what came of it.
  if (g.cp.stopped_unsent[s.merge.run] === s.returns.dir && g.cp.relaunch_resubmits[s.merge.run] !== s.returns.dir && resubmittable(s)) return 'relaunch_resubmit'
  // The plans went in again for this returns directory, by a start again or by the flow itself: what comes of it is read first.
  return s.returns.unsent && g.cp.stopped_unsent[s.merge.run] !== s.returns.dir && g.cp.unsent_tries[s.merge.run]?.dir !== s.returns.dir ? 'handle_unsent' : 'wait_returns'
}
/** The merge runs that the Hub has made no job of, and those whose job it has lost sight of, as this launch has read. */
const NO_JOB = new Set(), LOST_JOB = new Set()
/** What people are told of a batch that has gone to the devices and whose returns are not here, where the launch ends beside it. Null where there is none, or where the files cannot be read any more. */
async function batchOut(g) {
  const s = (await readPosition().catch(() => null))?.state, sent = s?.merge.run ?? s?.merge.started
  if (!sent || NO_JOB.has(sent) || s.returns.done || returnsStep(g, s) !== 'wait_returns') return null
  return '第 ' + (s.merge.batch ?? 1) + ' 份' + (LOST_JOB.has(sent) ? LOST_WORDS : '已经提交测试执行，可能还在设备上执行；下次启动会取回结果')
}
const NEXT_SELF = { next: 'load_position' }
// Whatever was taken out of the round, what is done is the same.
const REOPEN = '正在为剩下的用例新建运行'
const EDGES = {
  load_position: { need_open: 'open_compile', need_init: 'download_and_init', route: 'route_round', inputs_changed: 'set_aside', pack_changed: 'renew' },
  set_aside: NEXT_SELF, renew: NEXT_SELF, rebook: NEXT_SELF,
  open_compile: { opened: 'load_position' }, download_and_init: { initialized: 'load_position' },
  route_round: { rebook: 'rebook', pack_changed: 'renew', write_cases: 'write_cases', resume_judge: 'resume_judge', reopen_stopped: 'reopen_stopped', reopen_refused: 'reopen_refused', take_apart: 'take_apart', reopen_waiting: 'reopen_waiting', merge_step: 'merge_step', wait_returns: 'wait_returns', residue_check: 'residue_check', handle_unsent: 'handle_unsent', relaunch_resubmit: 'relaunch_resubmit', analyze_and_rework: 'analyze_and_rework', run_whole: 'run_whole', deliver: 'deliver' },
  write_cases: NEXT_SELF, resume_judge: NEXT_SELF, reopen_stopped: NEXT_SELF, reopen_refused: NEXT_SELF, take_apart: NEXT_SELF, reopen_waiting: NEXT_SELF, merge_step: NEXT_SELF, wait_returns: NEXT_SELF, residue_check: NEXT_SELF, handle_unsent: NEXT_SELF, relaunch_resubmit: NEXT_SELF, analyze_and_rework: NEXT_SELF, run_whole: NEXT_SELF, deliver: NEXT_SELF,
}
/** What needs no booking of the devices, as what is due: the results of a run that is out are fetched by its number, and the delivery reads what is there. */
const WITHOUT_BOOKING = new Set(['resume_judge', 'wait_returns', 'deliver'])
/** What people read of a step that has nothing of its own to say. */
const NO_WORDS = '正在继续编译'
/** What people read when a step of the graph begins. A step that does several things, or waits, says them itself and has none here (''), and null leaves the line that is there. */
const DOING = {
  load_position: () => null, route_round: () => null,
  set_aside: () => '正在收起上一次编译的文件',
  renew: (g) => '正在按更新后的' + changedWords(g) + '继续编译',
  open_compile: () => '正在创建运行：读取脑图、手册和测试环境',
  download_and_init: () => '正在下载测试用例和手册',
  write_cases: () => '', merge_step: () => '', wait_returns: () => '', residue_check: () => '', handle_unsent: () => '',
  resume_judge: (g) => '正在继续检查上次没有检查完的 ' + g.resumeJudge.length + ' 条自动化用例',
  reopen_stopped: () => '正在为剩下的用例创建运行', reopen_refused: () => '正在为剩下的用例创建运行',
  take_apart: ({ pos }) => '正在安排' + bookOf(pos.state) + '的下一步：Hub 没有给出检查结论',
  reopen_waiting: () => '正在为先放下的用例创建运行', rebook: () => '正在改用新的测试环境预订',
  relaunch_resubmit: ({ pos }) => '正在重新提交' + bookOf(pos.state) + '：上次没有发到设备',
  analyze_and_rework: () => '',
  run_whole: ({ pos }) => (pos.state.whole?.due ? '正在准备把全部用例合在一起执行' : '正在准备交付'),
  deliver: () => '正在写交付报告和自动化用例 Excel',
}

const setAsideWords = () => 'set-aside --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR)

// Decision 232. A compile is made from what its runs sealed when they were opened: the mind map and the specification as they read then, the manuals and the command tree of the
// build, the product pack and the workflow pack. A launch that finds a compile in the work folder asks the Hub, once, whether a run opened now would seal the same. Where a workflow
// pack, the manuals or the command tree are other ones, the compile goes on and is judged again case by case (renew); where the mind map, the specification, the build or the scope is
// another, it is set aside whole and this launch compiles from the start. What the Hub cannot tell now is not taken for changed: the compile goes on. Newer rules of the executor, or
// another configuration of the environment, are taken up when something is to be done under them (route_round).
/** The documents that are registered for the devices of a test environment, in the words of a sentence that names the environment. */
const DOCUMENTS = { contract: '执行器规则', profile: '配置', inventory: '设备清单' }
const INPUT_WORDS = { pack: '编译工作流', knowledge: '手册和命令树', contract: '执行器规则', profile: '测试环境配置', inventory: '设备清单', subject: '脑图', build: '构建', scope: '用例范围', devices: '设备上的构建', evidence: '规格书' }
// One build is written with dots or with underscores, in either case: the Hub takes them for the same name.
const sameBuild = (a, b) => String(a).toLowerCase().replace(/_/g, '.') === String(b).toLowerCase().replace(/_/g, '.')
const changedWords = (g) => [...new Set(g.changed.map((c) => inputWord(c.what)))].join('、')
const inputWord = (what) => INPUT_WORDS[what] ?? (String(what).startsWith('source:') ? (INPUT_WORDS[String(what).slice(7)] ?? '绑定的资料（' + String(what).slice(7) + '）') : String(what))
async function inputsNow() {
  const ran = await sh(nodeCmd('pipeline.ts') + ' inputs --state ' + q(root.state) + ' ' + HUB + ' --open ' + q(root.open) + ' ' + ONE(), '正在检查脑图、手册和工作流有没有更新'), value = lastJson(ran.output)
  if (ctx.part && ran.code !== EX.OK) throw toolStop(ran, 'pipeline.ts inputs')
  if (ran.code === EX.OK && value !== null && Array.isArray(value.changed) && Array.isArray(value.unknown)) { tellNotes(value); return value }
  return { changed: [], unknown: [{ what: 'hub', reason: clip(firstLine(ran.output) || '检查工具没有给出结果（退出码 ' + ran.code + '）', 200) }] }
}

/** What the booking of this launch is to the round (tools/open-compile.ts, roundBooking), which may have another: null as long as that of the round holds; else whether the round needs new runs for it (`documents`), or why it cannot go on under it (`stop`).
    `unsent`: a workbook of the round did not reach the devices. Then it counts too which newer documents the Hub has for them, and why it has none for the booking. */
async function bookingNow(round, unsent = false) {
  try {
    const found = await pipeline('booking --open ' + q(round.open) + ' --booking ' + q(ctx.booking ?? round.booking) + ' ' + HUB + ' ' + ONE(), '正在检查测试环境的预订')
    if (found.over || unsent && found.newer) return found
    // The Hub writes this fact, and what to do about it, for people.
    return unsent && found.refused ? { stop: stopOf('not_sent', { facts: { tries: 0, why: found.refused.fact, todo: found.refused.next_action }, detail: 'The Hub has no documents for the devices of the booking ' + round.booking + ' and sends them no workbook. ' + clip(found.refused.fact, 600) }) } : null
  }
  // A Hub that did not answer has said nothing of the bookings. The round goes on as it is, and what needs the devices meets the Hub again.
  catch (error) { if (!(error instanceof Stop)) throw error; return ['hub_silent', 'hub_failed', 'not_run', 'timed_out'].includes(error.result.kind) ? null : { stop: error } }
}

async function compile() {
  if (ctx.stop) return stopCompile()
  phase('创建运行')
  begin('正在检查工作目录里已有的进度')
  const state = { pos: null, cp: null, cpSynced: false, dirty: false, lastMark: '', lastUnsent: null, inputsAsked: false, goesOn: false, along: 0, changed: [], resumeJudge: [], waitingAsked: false, takenUp: new Set(), booking: null, newer: [], compare: false, unanswered: {}, refusedCalls: {}, analyses: { silent: new Map(), before: 0 }, compared: new Set() }
  /** The folder of the plans of a merge: the one it was begun with, or a new one with the plans that are ready now. `meanwhile`: others are still written. */
  async function plansFor(g, s, meanwhile = false) {
    const resume = s.merge.in_progress && typeof s.plans.latest === 'string' && s.plans.latest !== '', plansDir = resume ? s.plans.latest : s.plans.dir
    now('device', '正在准备提交' + bookOf(s))
    // A merge that is under way has its plans. Until its merge run is open nothing of it can be on the devices, and the hosts are looked at as they are now.
    if (!resume || s.merge.started === undefined) {
      // It looks at the test hosts too: what a case that was cut off left running there stands in the output of the next ones. It is told and nothing is ended.
      const got = await pipeline('collect --state ' + q(ctx.state) + (resume ? '' : ' --out ' + q(plansDir) + (meanwhile ? ' --meanwhile yes' : '')) + ' ' + HUB + ' ' + ONE(), resume ? '正在检查测试主机上有没有留下的进程' : '正在收集写好的自动化用例')
      if (got.hosts_left) over(onHosts(got.hosts_left))
      if (Array.isArray(got.hosts_unread) && got.hosts_unread.length && !state.hostsUnread) { state.hostsUnread = true; over('没能检查测试主机上有没有留下的进程，编译继续') }
      if (!resume) { g.cp.idempotency[idemKey(s.plan_run, 'collect', plansDir)] = plansDir; g.dirty = true }
    }
    return plansDir
  }
  // Batches whose cases are all done go to the devices while others are still written. In six rounds of two compiles the devices had stood still for 42 to 82 minutes beside finished batches. The state of the
  // compile has no lock and belongs to the loop of the writers: nothing here changes it. What stops a batch here stops neither the writing nor the launch: the round meets the batch as it was left when the writing
  // is over, and deals with it then.
  async function sendSettled(g, writing) {
    const sent = new Set()
    while (!writing.over) {
      // A batch of which only the last cases are still written goes without them at once where no other is there for the devices: they run when the writing is over, in a run of their own.
      const batch = [...writing.settled, ...writing.partly].find((n) => !sent.has(n))
      if (batch === undefined) { await writing.news; continue }
      sent.add(batch)
      if (await sendBatch(g, writing, batch) === 'not now') { sent.delete(batch); await writing.news }
    }
  }
  async function sendBatch(g, writing, batch) {
    const h = Object.assign(Object.create(g), { meanwhile: true, halted: () => writing.halted })
    for (let before; !writing.halted;) {
      h.pos = await readPosition(batch)
      const s = h.pos.state, out = s.merge.run !== null || s.merge.started !== undefined
      if (s.returns.back) {
        const rows = toAnalyse(s, s.returns.so_far ?? [])
        if (rows.length) await analyze(h, s, rows, true)
        if (h.dirty) g.dirty = true
        return
      }
      if (s.merge.refused || s.unjudged || !out && writing.over) return
      if (!out && !s.merge.can_go) return 'not now'
      const at = JSON.stringify([s.merge, s.returns, pendingResidueChecks(h, s).length, g.cp.unsent_tries, g.cp.stopped_unsent, g.cp.relaunch_resubmits])
      if (at === before) return
      before = at
      if (s.merge.run === null) {
        if (!out && s.merge.unwritten) over('第 ' + batch + ' 份先做测试执行，还在编写的 ' + s.merge.unwritten.length + ' 条写好后另外执行')
        if (await mergeSegmented(h, s, await plansFor(h, s, true), s.merge.dir, batch) !== null) return
      } else if (pendingResidueChecks(h, s).length) await nodes.residue_check(h)
      else await nodes[returnsStep(h, s)](h)
      if (h.dirty) g.dirty = true
    }
  }
  /** The cases that are out and that the user has decided on since, or ruled a defect of the device. */
  const decidedNow = (s) => [...(s.ruled_since ?? []), ...(s.waiting ?? []).filter((c) => c.decided).map((c) => c.k)]
  /** What is due now, by what the files say. */
  async function dueNow(g) {
    const s = g.pos.state
    if (g.resumeJudge.length) return { event: 'resume_judge' }
    if (s.counts.unfinished > 0) return { event: 'write_cases' }
    const refusedJudge = s.stopped.find(r => r.kind === 'judge_refused')
    if (refusedJudge) {
      // The judge's refusal is a failed call, independent of the plan. A later launch tries the gates of the kept plan again.
      await saveCheckpoint(g.cp); g.dirty = false
      // The step that the compile stands at is what the stop is told with.
      atStep = 'resume_judge'
      const { code, reason } = refusedJudge, denied = ['permission_denied', 'jev_key_refused', 'jev_key_unusable'].includes(code)
      throw stopOf(code === undefined || code === 'temporarily_unavailable' ? 'judge_down' : denied ? 'judge_denied' : 'fault', { facts: { judge: s.judge === 'jev' ? 'Jev' : 'Plumb' }, detail: 'The judge gave no verdict on a finished plan: ' + clip(reason, 800) })
    }
    // A batch that went to the devices while others were written is seen to its end first: in a run opened anew its cases would run once more.
    const out = !s.returns.done && (s.merge.run !== null || s.merge.started !== undefined)
    // What passed before a renewal does not run in this round. The run for delivery has it in its workbook, and verifies it there.
    if (!out && (s.stopped.length || s.counts.passed_already || s.counts.left_over)) return { event: 'reopen_stopped' }
    // The others have ended: what waits for an answer or a judgement is taken up again first, once in a launch, and not at all where nobody answered. A case that the user has decided on, or ruled on, is taken up whenever it is out, each once in
    // a launch: until 3.43.2 one that left after the first of them had been taken up waited for the next launch.
    const over = { event: decidedNow(s).some((k) => !g.takenUp.has(k)) || s.waiting?.length && !g.waitingAsked ? 'reopen_waiting' : s.whole?.due ? 'run_whole' : 'deliver' }, together = s.whole?.under_way === true
    // Nothing is left to deliver, or every case that is left has passed.
    if (s.counts.ready === 0 || s.counts.in_run === 0) return over
    if (s.unjudged) return { event: together ? 'run_whole' : 'take_apart' }
    if (!s.merge.run && !s.returns.done) return { event: s.merge.refused ? (together ? 'run_whole' : 'reopen_refused') : 'merge_step' }
    if (pendingResidueChecks(g, s).length) return { event: 'residue_check' }
    if (!s.returns.done) return { event: returnsStep(g, s) }
    if (s.whole?.cut) return { event: 'run_whole' }
    return s.returns.all_passed && !toCompare(g, s).length && !s.findings?.around.length || s.volume?.result ? over : { event: 'analyze_and_rework' }
  }
  const nodes = {
    async load_position(g) {
      g.pos = await readPosition()
      begun = Boolean(g.pos.opened.exists || ctx.part)
      if (!g.cpSynced) { g.cp = normalizeCheckpoint(g.pos.checkpoint) ?? emptyCheckpoint(); g.cpSynced = true }
      if (!g.pos.scope_card) throw stopOf('no_scope', { detail: 'There is no scope.md in the work directory.' })
      const first = !g.inputsAsked
      g.inputsAsked = true; g.goesOn = first && Boolean(g.pos.state)
      if (first && (g.pos.opened.exists || ctx.part)) {
        // Every launch asks, a compile that waits for the devices too (decision 236): one left waiting when its pack was replaced went on with the old round at each launch and could not compile again.
        // A launch that names another mind map, or another build, than the folder's compile was opened for asks for that compile: the Hub is not asked. So does one that
        // names other cases once the folder's compile has been delivered; a compile still under way goes on with the cases it was opened for.
        const opened = g.pos.launch ?? g.pos.opened.record ?? {}, round = g.pos.state
        if (ctx.booking !== undefined && round?.booking !== undefined && ctx.booking !== round.booking) g.booking = await bookingNow(round)
        const named = [...(typeof opened.subject === 'string' && opened.subject !== ctx.subject ? ['subject'] : []), ...(ctx.build !== undefined && typeof opened.build === 'string' && !sameBuild(opened.build, ctx.build) ? ['build'] : []), ...(g.pos.opened.other_cases === true && (ctx.part?.final || Object.keys(g.cp.idempotency).some((k) => k.startsWith(idemKey('compile', 'deliver', '')))) ? ['scope'] : [])]
        if (!named.length) now('step', '正在检查脑图、手册和工作流有没有更新')
        const asked = named.length ? { changed: named.map((what) => ({ what })), unknown: [] } : await inputsNow()
        // The Hub reads the devices of the booking that is over. Those of the new one have just been read.
        if (g.booking) for (const kind of ['changed', 'unknown']) asked[kind] = asked[kind].filter((one) => one.what !== 'devices')
        g.newer = asked.documents ?? []
        // A workflow pack or the manuals published again end no compile: what the folder holds is kept and judged again under them, case by case (renew). Any other
        // changed input is another compile. One cut into scopes keeps its recomposition: its later scopes follow the first.
        if (asked.changed.length) { g.changed = asked.changed; return { event: g.pos.state && asked.changed.every((c) => c.what === 'pack' && c.run === g.pos.state.plan_run || !ctx.part && (c.what === 'pack' || c.what === 'knowledge')) ? 'pack_changed' : 'inputs_changed' } }
        if (opened.install_run && asked.unknown.some(u => u.what === 'devices' || u.what === 'hub')) throw stopOf('build_unread', { detail: 'The Hub cannot say whether the devices still have the build of install_run ' + opened.install_run + ': ' + clip(asked.unknown.map((u) => u.what + (u.reason ? ' ' + u.reason : '')).join('; '), 600) })
        if (asked.unknown.length) over('这次没能向 Hub 确认资料有没有更新，按原来的资料继续', 'step')
      }
      if (ctx.part?.complete) {
        const terminal = await assembleScopes(g.pos)
        if (ctx.part.nothing_delivered) {
          g.cp.idempotency[idemKey('compile', 'deliver', 'nothing')] = 'done'
          g.cp.node = 'deliver'
          await saveCheckpoint(g.cp)
        }
        return { terminal }
      }
      if (!g.pos.opened.exists) return { event: 'need_open' }
      if (!g.pos.state) return { event: 'need_init' }
      const s = g.pos.state
      if (first) g.resumeJudge = s.stopped.filter(r => r.kind === 'judge_refused' && r.resume_judge === true).map(r => r.k)
      const mark = JSON.stringify([s.plan_run, s.booking, s.counts, s.merge, s.returns, s.volume, s.whole, s.notes, s.stopped, s.unjudged, s.waiting, s.findings, [...g.compared], g.cp.relaunch_resubmits, g.cp.stopped_unsent, g.cp.unsent_tries, Object.keys(g.cp.idempotency).filter((k) => k.includes(':residue_check:'))])
      if (mark === g.lastMark) throw stopOf('fault', { detail: 'The last step (' + g.cp.node + ') changed nothing in ' + ctx.state + ', and the flow would take it again.' })
      g.lastMark = mark; return { event: 'route' }
    },
    async set_aside(g) {
      await pipeline(setAsideWords(), '正在收起上一次的编译')
      over(changedWords(g) + '已更新，从头重新编译；上一次编译的文件都留着', 'step')
      ctx = root; g.cp = emptyCheckpoint(); g.dirty = false; g.lastMark = ''; g.booking = null; g.newer = []
      return { event: 'next' }
    },
    // Decision 261: the compile goes on under the pack that is installed now. A plan run is opened anew, every plan that was ready is carried into it
    // and the Hub judges it again; what the pack before had stopped or left out is taken in again. Where the manuals, the command tree or the recomposition
    // pack are new, a recomposition run is opened too and the records are handed in again; only a case whose manual texts changed is recomposed anew.
    async renew(g) {
      g.booking = null; g.newer = []
      // A batch that went to the devices has up to half an hour of their time in it: while its job is at work it is waited for, as in any round, and what it brought is taken along like the rest of the round.
      // A job that came to nothing, never reached a device or cannot be read holds the renewal up no longer: one that could not be read once kept a compile from ever going on (decision 236).
      const at = g.pos.state, sent = at.merge.run ?? at.merge.started
      if (sent && !at.returns.done && returnsStep(g, at) === 'wait_returns') {
        over(changedWords(g) + '已更新；先等上一份测试执行的结果，再按更新后的继续', 'step')
        try { const waited = await waitReturns(at, sent); if (nothingSent(waited)) GOING.device = ''; else over(cameBack(at, waited), 'device') }
        catch (error) {
          // The Hub shows a job it has lost sight of as running, or as one whose outcome it does not know, until an administrator takes it up. A launch that has used up its wait, or is told so, stops as in any round, but only
          // once: no batch measured took more than 34 minutes.
          const waited = idemKey(sent, 'renewal_wait', at.returns.dir), stops = (error?.usedUp || error?.lost) && !Object.hasOwn(g.cp.idempotency, waited)
          if (stops) { g.cp.idempotency[waited] = error.over; await saveCheckpoint(g.cp); g.dirty = false }
          if (stops || !error?.over) throw error
          over('这一份测试执行没有结果，不再等', 'device')
        }
        g.pos = await readPosition()
      }
      const s = g.pos.state, recorded = (g.pos.opened.record ?? {}).booking, recompose = g.changed.some((c) => !Object.hasOwn(DOCUMENTS, c.what) && (c.what !== 'pack' || c.run !== s.plan_run)), documents = g.changed.every((c) => c.what === 'contract' || c.what === 'profile')
      // The failures of the round that is back, whole or in part, are analysed first, as a rework would have done: their writers are given what the analysis kept.
      const todo = toAnalyse(s, [...s.returns.rows, ...(s.returns.so_far ?? [])]).filter((r) => r.failed)
      if (todo.length) await analyze(g, s, todo)
      // The runs on record can end a case with the renewal. What they ask of a model for that is asked before it.
      let { findings } = (await readPosition(undefined, true)).state
      // Two plans are compared only where the finding on the first one holds. An older analysis is asked first what shows that.
      if (findings?.in_force.length) { await askInForce(g, s, findings.in_force); findings = (await readPosition(undefined, true)).state.findings }
      if (findings?.compare.length) await comparePlans(g, s, findings.compare)
      now('step', DOING.renew(g)); g.rewriting = false
      const renewed = await pipeline(['renew --state ' + q(ctx.state), '--open ' + q(s.open), '--opened ' + q(ctx.open), ...(recompose ? ['--recompose yes'] : []), ...(documents ? (g.compare ? ['--documents yes'] : []) : launchBooking(recorded))].join(' '), ALONG + '（' + s.counts.cases + ' 条）', s.judge, opening)
      sayCame(renewed)
      g.along = renewed.to_check ?? 0
      g.lastMark = ''
      if (renewed.kept) return { event: 'next' }
      g.cp = emptyCheckpoint()
      g.dirty = true
      return { event: 'next' }
    },
    async open_compile(g) { await openCompile(); begun = true; g.cp.idempotency[idemKey('compile', 'open_compile', '1')] = ctx.open; g.dirty = true; return { event: 'opened' } },
    async download_and_init(g) {
      const r = g.pos.opened.record
      if (r === null || typeof r.recompose_run !== 'string' || typeof r.plan_run !== 'string') throw stopOf('record_unreadable', { detail: ctx.open + ' does not hold what open-compile.ts writes.' })
      if (!g.pos.downloads.recompose) { const ran = await sh('node ' + q(ctx.recompose + '/tools/download-run.ts') + ' ' + HUB + ' --run ' + q(r.recompose_run) + ' --out ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' ' + ONE(), '正在下载用例重组的资料'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts') }
      if (!g.pos.downloads.plan) { const ran = await sh(nodeCmd('download-run.ts') + ' ' + HUB + ' --run ' + q(r.plan_run) + ' --out ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' ' + ONE(), '正在下载脚本编写的资料'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts') }
      await pipeline('init --recompose-run ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' --plan-run ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' --open ' + q(ctx.open) + ' --model ' + q(ctx.model) + ' --state ' + q(ctx.state), '正在准备每条用例的任务')
      g.cp.idempotency[idemKey(r.plan_run, 'init', '1')] = ctx.state; g.dirty = true; return { event: 'initialized' }
    },
    async route_round(g) {
      const next = await dueNow(g), s = g.pos.state, unsent = s.returns.unsent || s.returns.rows.some((r) => r.verdict === 'not_dispatched')
      if (WITHOUT_BOOKING.has(next.event)) return next
      // A workbook that did not reach the devices may have had no booking any more, or was bound to documents that the Hub does not take any more. Neither passes, so it is asked before the plans go in again, and before the cases of a batch leave for it.
      if (g.booking === null && unsent) g.booking = await bookingNow(s, true)
      if (g.booking?.stop) { atStep = next.event; throw g.booking.stop }
      // The booking of the round is over. What needs none was done first: the results of a run that is out are fetched, and a compile with nothing left to run is delivered.
      if (g.booking?.over && !g.booking.documents) return { event: 'rebook' }
      if (g.booking?.over) { g.changed = [{ what: 'inventory' }]; return { event: 'pack_changed' } }
      // The rules of the executor or the configuration of the environment were registered anew: the compile goes on under them, as under a newer pack. At a start that is done where they say something new; the Hub names no reason that a program could read
      // where it does not send a workbook, so after that any newer revision is taken up.
      const newer = unsent ? g.booking?.newer ?? [] : g.newer.filter((one) => !(s.same_documents ?? []).includes(one.document))
      if (!newer.length) return next
      g.changed = newer.map((one) => ({ what: one.slot })); g.compare = !unsent
      return { event: 'pack_changed' }
    },
    async rebook(g) {
      const s = g.pos.state
      sayCame(await pipeline(['rebook --state ' + q(ctx.state), '--open ' + q(s.open), ...launchBooking(undefined), ...(ctx.installRun === undefined ? [] : ['--install-run ' + q(ctx.installRun)])].join(' '), '正在改用新的测试环境预订'))
      g.newer = g.booking?.newer ?? []; g.booking = null
      return { event: 'next' }
    },
    async write_cases(g) {
      const writing = { settled: [], partly: [], over: false, halted: false }, tell = () => { const go = writing.go; writing.news = new Promise((resolve) => { writing.go = resolve }); if (go) go() }
      tell()
      const sending = sendSettled(g, writing).catch((error) => over('有一份测试执行没有做完' + why(error) + '，脚本编写结束后再做', 'device'))
      let stop
      try { await writeLoop(g, (step) => { writing.settled = step.settled ?? []; writing.partly = step.partly ?? []; tell() }) }
      catch (error) { stop = error; writing.halted = true }
      // The launch does not end before the command that is at work on a batch: the next one would begin the same step beside it.
      writing.over = true; tell()
      await sending
      if (stop === undefined) return { event: 'next' }
      // The user reads the reason of the stop alone, and may take the test environment for free.
      const out = await batchOut(g)
      if (out === null) throw stop
      const told = stop instanceof Stop ? stop.result : unexpected(stop).result
      throw new Stop({ ...told, reason: told.reason + out + '。' })
    },
    async resume_judge(g) {
      for (const k of g.resumeJudge) await pipeline('resume-judge --state ' + q(ctx.state) + ' --case ' + q(k), '正在继续检查 ' + k + ' 号的自动化用例')
      g.resumeJudge = []
      return { event: 'next' }
    },
    async reopen_stopped(g) { const s = g.pos.state; sayCame(await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open), REOPEN, s.judge)); return { event: 'next' } },
    async reopen_refused(g) { const s = g.pos.state; sayCame(await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --refused ' + q(s.merge.refused), REOPEN, s.judge)); return { event: 'next' } },
    async take_apart(g) {
      const s = g.pos.state, apart = await pipeline('apart --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --unjudged ' + q(s.unjudged), '正在安排' + bookOf(s) + '的下一步，Hub 没有给出检查结论')
      sayCame(apart)
      return { event: 'next' }
    },
    // A run that cannot be opened now (the booking is over, the Hub does not answer) holds back nothing: the others are delivered, and the next launch takes these up again.
    async reopen_waiting(g) {
      const s = g.pos.state, waiting = s.waiting ?? []
      g.waitingAsked = true; for (const k of decidedNow(s)) g.takenUp.add(k)
      g.rewriting = false; g.lastMark = ''
      // Those that brought no answer in this launch when they had been taken up already are for the next one.
      if (!s.ruled_since?.length && waiting.every((c) => g.unanswered[c.k] > 1)) return { event: 'next' }
      try { sayCame(await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --waiting yes', '正在为留下的用例新建运行', s.judge, opening)) }
      catch (error) { if (!(error instanceof Stop)) throw error; g.notTakenUp = error; over('先放下的 ' + waiting.length + ' 条这次没有处理' + why(error) + '，下次启动编译时再处理', 'step') }
      return { event: 'next' }
    },
    async merge_step(g) {
      const s = g.pos.state, plansDir = await plansFor(g, s)
      const handleRefused = async (refused) => {
        const refusedFile = (await readPosition()).state.merge.refused
        if (refusedFile) return { event: 'next' }
        for (const item of new Set(refused.cases.map((r) => String(r.item)))) {
          const rows = refused.cases.filter((r) => String(r.item) === item), english = rows.map((r) => r.english).filter(Boolean).join('; ')
          await pipeline('stop-case --state ' + q(ctx.state) + ' --case ' + q(item) + ' --reason ' + q(safe(rows.map((r) => r.words).join('；'))) + (english ? ' --english ' + base64(english) : ''), '正在记录 Hub 没有收下的 ' + item.replace(/^.*:/, '') + ' 号')
        }
        return { event: 'next' }
      }
      // A compile of more cases than one batch holds is merged and verified a batch at a time: the position names the batch the round is at, and the
      // merge tool opens that batch's own plan run and merge run. The next batch is made ready meanwhile (mergeAhead) and handed in when the device returns of this one are here.
      // The cases have passed before: where the Hub does not take the workbook of all of them, that ends the whole run and not the compile. A refusal that is kept in a file is met again at the next step (run_whole).
      const notTaken = async (said) => { await endWhole(s, ' --said ' + q(safe(said, 600))); return { event: 'next' } }
      let refused
      try { refused = await mergeSegmented(g, s, plansDir, s.merge.dir, s.merge.batch) }
      catch (error) {
        if (!s.whole?.under_way) throw error
        // What the batches take was put together from the workbooks they ran in (functions/whole-run.ts), and one of these may not have been there any more.
        if (error?.result?.kind === 'workbook_full') { await endWhole(s, '', 'full'); return { event: 'next' } }
        if (error?.turnedDown === undefined) throw error
        return notTaken(error.turnedDown)
      }
      if (refused === null || refused.unjudged) return { event: 'next' }
      // Only a plan that was written since the first whole run can be at fault itself: every other one has been judged and has passed.
      if (s.whole?.under_way && !refused.cases.every((r) => s.whole.written?.includes(String(r.item)))) return (await readPosition()).state.merge.refused ? { event: 'next' } : notTaken(refused.line)
      return handleRefused(refused)
    },
    async wait_returns(g) {
      const s = g.pos.state, ahead = s.merge.ahead ? mergeAhead(s) : undefined
      let waited
      try { waited = await waitReturns(s, undefined, undefined, g.halted) }
      catch (error) {
        if (error?.noJob) NO_JOB.add(s.merge.run)
        if (error?.lost) LOST_JOB.add(s.merge.run)
        // The Hub refused the dispatch before it made a job of it: the next launch hands the plans in again, as after a refused job.
        if (error?.noJob && !g.meanwhile) { g.cp.stopped_unsent[s.merge.run] = s.returns.dir; delete g.cp.relaunch_resubmits[s.merge.run]; g.dirty = false; await saveCheckpoint(g.cp) }
        throw error
      }
      finally { await ahead }
      if (waited === null) return { event: 'next' }
      const unsentOnly = nothingSent(waited)
      g.lastUnsent = unsentOnly ? waited : null
      if (!unsentOnly) {
        g.cp.idempotency[idemKey(s.merge.run, 'returns', s.returns.dir)] = 'effective'; g.dirty = true
        over(cameBack(s, waited), 'device')
      }
      return { event: 'next' }
    },
    async residue_check(g) {
      phase('测试执行')
      const s = g.pos.state, rc = s.residue_checks
      for (const chk of pendingResidueChecks(g, s)) {
        const key = idemKey(s.merge.run ?? s.plan_run, 'residue_check', chk.device + ':' + chk.line)
        now('device', '正在检查设备 ' + chk.device + ' 上有没有残留配置')
        const ran = await sh(nodeCmd('device-read.ts') + ' ' + HUB + ' --booking ' + q(rc.booking) + ' --device ' + q(chk.device) + ' --line ' + q(chk.line) + ' --out ' + q(chk.out) + (rc.bed ? ' --bed ' + q(rc.bed) : '') + (rc.inventory ? ' --inventory ' + q(rc.inventory) : '') + ' ' + ONE(), '正在检查 ' + chk.device + ' 上有没有留下的配置')
        if ([EX.USAGE, EX.NOPERM, EX.CONFIG].includes(ran.code)) throw toolStop(ran, 'device-read.ts')
        const res = lastJson(ran.output)
        g.cp.idempotency[key] = res?.read ? String(res.file ?? chk.out) : 'unread:' + String(res?.why ?? clip(firstLine(ran.output), 120))
        g.dirty = true; over((res?.read ? '已检查设备 ' : '没能检查设备 ') + chk.device + ' 上有没有残留配置', 'device')
      }
      return { event: 'next' }
    },
    async handle_unsent(g) {
      phase('测试执行')
      const s = g.pos.state, raw = s.returns.unsent_facts ?? g.lastUnsent?.missing_facts ?? []
      // The Hub lists a refused job for every submission of the plans and each lists its facts, so a fact it said again for another submission is told once.
      const facts = raw.map((r) => (typeof r === 'string' ? { fact: r, next_action: '' } : { fact: String(r?.fact ?? ''), next_action: String(r?.next_action ?? '') })).filter((r, n, all) => r.fact !== '' && all.findIndex((o) => o.fact === r.fact && o.next_action === r.next_action) === n)
      const factText = facts.map((f) => f.fact).join('；'), nextHint = [...new Set(facts.map((f) => f.next_action))].filter(Boolean).join('；')
      // Decision 219, changed by the owner on 2026-12-23: a reading of the environment can fail for a moment (one did, two hours into a compile nobody watched, and the same
      // plans passed ten minutes later), so the flow hands in again what reached no device, three times at most for a merge run and some minutes apart, whatever reasons the
      // Hub gave. Counted and saved before the plans go out, as in relaunch_resubmit. Only then does it stop with the reasons: starting it again is how the member says they
      // are handled, and that start resubmits the plans once (relaunch_resubmit).
      const run = s.merge.run, before = g.cp.unsent_tries[run], tries = before?.n ?? 0
      if (tries < UNSENT_TRIES && resubmittable(s)) {
        now('device', '正在等 ' + UNSENT_WAIT / 60 + ' 分钟，然后重新提交' + bookOf(s) + '（第 ' + (tries + 1) + ' 次，最多 ' + UNSENT_TRIES + ' 次）；上次没有发到设备')
        g.cp.unsent_tries[run] = { dir: s.returns.dir, n: tries + 1 }; g.dirty = false; await saveCheckpoint(g.cp)
        try { await resubmitPlans(s, UNSENT_WAIT) }
        catch (error) { if (before) g.cp.unsent_tries[run] = before; else delete g.cp.unsent_tries[run]; await saveCheckpoint(g.cp).catch(() => {}); throw error }
        return { event: 'next' }
      }
      // What was tried already is said, so that it is not taken for something still to try. A start again has handed the plans in once.
      const tried = g.cp.relaunch_resubmits[run] !== undefined ? 1 : tries
      // While others are written nothing stops, so no stop is recorded. The round comes to this batch again when the writing is over, maybe an hour later, and hands it in as often as any other: the reason may
      // be long over, and a launch that ended meanwhile has told its user nothing of it. If the Hub refuses it then too, the launch stops.
      if (g.meanwhile) delete g.cp.unsent_tries[run]; else g.cp.stopped_unsent[run] = s.returns.dir
      g.dirty = false; await saveCheckpoint(g.cp)
      throw stopOf('not_sent', { facts: { tries: tried, why: factText, todo: nextHint }, detail: 'The Hub did not send the test execution of the run ' + run + (s.returns.unsent_job ? ' (job ' + s.returns.unsent_job + ')' : '') + '. The same plans were handed in again ' + tried + ' times. It is no device round, and nothing is written again for it.' + (factText ? ' Facts: ' + clip(factText, 600) : '') + residueSummary(g, s) })
    },
    async relaunch_resubmit(g) {
      phase('测试执行')
      const s = g.pos.state, run = s.merge.run
      // Recorded and saved before the plans go out: this launch sends the plans of this returns directory at most once. A submission that failed is no resubmission, so it is not kept and the next launch
      // sends the plans (if that cannot be saved either, the failure of the submission is still the one reported).
      g.cp.relaunch_resubmits[run] = s.returns.dir; g.dirty = false; await saveCheckpoint(g.cp)
      try { await resubmitPlans(s) }
      catch (error) { delete g.cp.relaunch_resubmits[run]; await saveCheckpoint(g.cp).catch(() => {}); throw error }
      return { event: 'next' }
    },
    async analyze_and_rework(g) {
      const s = g.pos.state, todo = toAnalyse(s, s.returns.rows), pairs = toCompare(g, s), [written] = await Promise.all([todo.length ? analyze(g, s, todo) : 0, pairs.length ? comparePlans(g, s, pairs) : undefined])
      // What came of the comparisons is with the files. Where every case has passed there is nothing else to do here.
      if (s.returns.all_passed && pairs.length) return { event: 'next' }
      const wrong = s.returns.rows.filter((r) => r.failed).length, open = s.returns.rows.length - wrong
      now('step', wrong || open ? '正在安排' + [...(wrong ? ['没有通过的 ' + wrong + ' 条'] : []), ...(open ? ['没有得出结论的 ' + open + ' 条'] : [])].join('和') + '用例的下一步' : '正在准备交付前的测试执行：同一份 Excel 里的用例要一起通过')
      if (g.dirty) { await saveCheckpoint(g.cp); g.dirty = false }
      const made = await pipeline('rework --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --returns ' + q(s.returns.done) + (s.notes.have.length + written > 0 ? ' --notes ' + q(s.notes.dir) : ''), '正在准备下一轮编写', s.judge)
      g.rewriting = Array.isArray(made.reworked) && made.reworked.length > 0
      sayCame(made)
      return { event: 'next' }
    },
    // Every case has passed: all of them go into one workbook, which runs from its beginning to its end and is then delivered. Or a run of it is over without one that every case passes (functions/whole-run.ts).
    async run_whole(g) {
      const s = g.pos.state
      g.rewriting = false
      if (!s.whole.due) await endWhole(s, s.whole.cut ? '' : (s.merge.refused ? ' --refused ' + q(s.merge.refused) : '') + (s.unjudged ? ' --unjudged ' + q(s.unjudged) : ''), s.whole.cut ? 'cut' : 'refused')
      else sayCame(await pipeline('whole --state ' + q(ctx.state) + ' --open ' + q(s.open), '正在准备全部用例的整份执行', s.judge, opening))
      return { event: 'next' }
    },
    async deliver(g) {
      const s = g.pos.state
      const empty = s.counts.ready === 0 && s.merge_runs.length === 0
      // Nothing can be delivered. What the user has decided on has been taken up before this step, unless no run could be opened for it: then the user is told why.
      if (s.counts.ready === 0 && !ctx.part && g.notTakenUp && s.waiting?.some((c) => c.decided)) throw g.notTakenUp
      // Nothing can be delivered, and some cases wait for a judgement: the compile is not over, and it keeps its booking for the launch that takes them up. A scope gives way to the next one.
      const refusedCall = (s.waiting ?? []).map((c) => g.refusedCalls[c.k]).find(Boolean)
      if (empty && s.waiting?.length && !ctx.part) throw stopOf('nothing_yet', { facts: { n: s.waiting.length }, detail: 'The first of the cases that wait: ' + clip(s.waiting[0].reason, 400) + (refusedCall ? '. ' + clip(refusedCall, 300) : '') })
      if (empty && !ctx.part) return { terminal: await nothingDelivered(g.pos) }
      const result = empty ? null : await deliver(g.pos)
      if (result) {
        g.cp.idempotency[idemKey('compile', 'deliver', s.delivery.dir)] = 'done'; g.cp.node = 'deliver'; g.dirty = false; await saveCheckpoint(g.cp)
      }
      if (!ctx.part) return { terminal: result }
      await pipeline('finish-scope --state ' + q(ctx.state) + ' --open ' + q(root.open) + (empty ? '' : ' --out ' + q(s.delivery.dir) + ' --result ' + q(result.receipt)), '正在登记这个编译范围的交付')
      g.cpSynced = false; g.dirty = false; g.lastMark = ''; g.lastUnsent = null; g.waitingAsked = false; g.takenUp = new Set(); g.booking = null; g.newer = []
      return { event: 'next' }
    },
  }
  return runStateGraph({
    initialNode: 'load_position', state, nodes, edges: EDGES, doing: DOING,
    // Rounds are bounded by the device rounds of a case and batches by the compile, so the positions that start the count again are too.
    reached: ({ pos }) => pos?.state ? JSON.stringify([pos.state.round_dir, pos.state.merge.batch ?? 1, pos.state.returns.batches?.back ?? 0]) : null,
    onTransition: async (g, _from, _ev, to) => { if (to) g.cp.node = to; if (g.dirty && g.pos?.opened?.exists) { await saveCheckpoint(g.cp); g.dirty = false } },
  })
}

const unexpected = (error) => stopOf('fault', { detail: 'The workflow threw: ' + clip(String(error?.message ?? error), 800) })
/** Why a launch stopped is kept in the work folder too (compile-stops.jsonl), for whoever is given the folder. A client that runs no command cannot write it. The answer says how far the compile is, and people are told both. */
async function noted(result) {
  if (result.status !== 'stopped' || !root || result.kind === 'not_run') return result
  try {
    const { far } = await pipeline('checkpoint --state ' + q(root.state) + ' --stopped ' + base64(JSON.stringify({ step: atStep, kind: result.kind, reason: result.reason, detail: result.detail })), '正在保存停下的原因')
    // The files of the first part of a compile that an earlier version cut into parts say nothing of the others.
    if (far && begun && !ctx.part) return { ...result, reason: result.reason + (STOOD[atStep] ? '停在' + STOOD[atStep] + '，' : '') + howFar(far) }
  } catch { /* The result has it. */ }
  return result
}
/** The last line of a launch says how it ended. Nothing goes on any more. */
function closing(result) {
  const { accepted = 0, failed = 0, unsettled = 0, unrun = 0 } = result.totals ?? {}
  showLine(result.status === 'needs_decision' ? '等您选择：' + result.question : result.status !== 'done' ? result.reason : result.delivery === null ? '编译已结束：没有可以交付的用例'
    : '交付已完成：' + ['通过 ' + accepted + ' 条', ...[['没有通过', failed], ['没有得出结论', unsettled], ['没有执行', unrun]].flatMap(([name, n]) => (n ? [name + ' ' + n + ' 条'] : []))].join('，'))
  return result
}

try { root = parameters(); ctx = root; return closing(withLost(await compile())) }
catch (error) { return closing(await noted((error instanceof Stop ? error : unexpected(error)).result)) }
