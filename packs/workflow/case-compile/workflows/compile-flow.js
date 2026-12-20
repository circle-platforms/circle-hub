export const meta = {
  name: 'compile-flow',
  description: 'Compile a test mind map into an automated test workbook and run test execution through delivery: open runs, dispatch recomposition and plan-authoring subagents, merge plans, wait on test execution, analyze failures for rework, assemble delivery, and return done, needs_decision, redispatch or stopped.',
  whenToUse: 'case-compile: start once after writing scope.md and obtaining a test-bed booking (only subject and optional scope are needed; model defaults to the current Circle session model and the run opener derives the rest). On needs_decision, ask the user and restart with the chosen answer; on redispatch, send say and restart with next.args unchanged; on stopped, follow its next step.',
  phases: [{ title: '创建运行' }, { title: '重组' }, { title: '编写' }, { title: '审计' }, { title: '合并' }, { title: '测试执行' }, { title: '失败分析' }, { title: '交付' }],
  commands: [
    'node */tools/open-compile.ts *',
    'node */tools/download-run.ts *',
    'node */tools/pipeline.ts position *',
    'node */tools/pipeline.ts finish-scope *',
    'node */tools/pipeline.ts agent-round *',
    'node */tools/pipeline.ts agent-end *',
    'node */tools/pipeline.ts answer *',
    'node */tools/pipeline.ts set-aside *',
    'node */tools/pipeline.ts inputs *',
    'node */tools/pipeline.ts checkpoint *',
    'node */tools/pipeline.ts init *',
    'node */tools/pipeline.ts resume *',
    'node */tools/pipeline.ts next *',
    'node */tools/pipeline.ts collect *',
    'node */tools/pipeline.ts retry *',
    'node */tools/pipeline.ts rework *',
    'node */tools/pipeline.ts reopen *',
    'node */tools/pipeline.ts renew *',
    'node */tools/pipeline.ts note *',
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
// persist in compile-checkpoint.json via pipeline.ts checkpoint, sysexits & AIP-151 envelopes drive retries and stops.
// What meta declares is what a member would otherwise be asked about call by call: the commands of this script (each of its tools, and the subcommands of pipeline.ts one by one,
// as compile-flow.commands.json lists them), the checks and look-ups the subagents run (the task file of each gives them), the words of the heredoc after the command (Circle reads each
// line of it as a command of its own; Windows uses the corresponding three echo forms for stdin), and the file tools of the subagents. Nothing is declared that the flow does not run.

const EX = { OK: 0, USAGE: 64, DATAERR: 65, UNAVAILABLE: 69, SOFTWARE: 70, TEMPFAIL: 75, NOPERM: 77, CONFIG: 78 }
const LIMIT = 600, MERGE_SUBMIT_WAIT = 480, MERGE_STEPS_MAX = 8, WAIT_SLICE = 420, WAIT_SLICES = 12, OPEN_WAITS = 8
// The longest an agent may take, in whole seconds, that Circle takes as maxDurationMs (at most 2147483647 milliseconds): args.agent_timeout_seconds is passed on as given and has no default.
const AGENT_SECONDS_MAX = 2147483
const REFUSALS_MAX = 2, ANALYSIS_TRIES = 2, GRAPH_STEPS_MAX = 256, RECOMPOSE_DIR = 'recompose-run', PLAN_DIR = 'plan-run'
const WORD = { invalid: '参数无效', missing: '不存在', denied: '无权限', occupied: '已被占用', unavailable: '暂时不可用' }
const CATEGORY_PREFIX = /^(参数无效|无权限|不存在|已被占用|暂时不可用)：/u
const RETRY_NOTE = 'Automatic retry: see the last failure reason before stopping in the task file.'
// For Circle's display: the subagents sent so far by stage, the total last said for each stage, and a subagent's name with its case's mind-map id.
const SENT = { 重组: 0, 编写: 0, 审计: 0, 失败分析: 0 }, SAID = {}
const shown = (label, autoid) => (autoid ? label + ' · ' + autoid : label)
const HAND_BACK = 'Hand the conclusion back as structured output: judged, cause, remedy and evidence are required. judged, cause and remedy are sentences in Chinese for the user\'s report, written with the canonical terms (通过/未通过/没有得出结论, 测试环境, 测试用例, 测试执行, 执行器) and curved quotes “”; judged says that it is the model\'s judgment and not confirmed, as in （模型的判断，未经确认）. Leave out of them internal IDs (run_*, usr_*, exe_*), references (tree:..., src:..., rec:...), file paths and names (delivery.md, log.txt, index.json), digests, excerpt ids, JSON field names (defect_candidate, author_conflict) and English enum words (hypothesis, fail, inconc). evidence names lines of an excerpt of the task file (or of one device output file it lists); do not copy the text. Give defect_candidate or author_conflict only when the task file allows it, and attribution only as one of the listed codes, left out when unsure.'
const again = '再启动 compile-flow（参数不变），它从状态接着做'
const DELIVERY_NEXT = '逐条补齐后' + again + '；交付会写入新的目录，已写出的这个目录不代表收尾完成，测试环境的预订也还没有释放'

const given = args ?? {}
class Stop extends Error { constructor(result) { super(result.reason ?? result.question ?? 'stop'); this.result = result } }
const sentence = (t) => String(t).trim().replace(/[。．.!！;；]+$/u, '') + '。'
// A stop says its fact and then its next step; a next step of null is for a fact that already carries the step that can succeed.
const tail = (next) => (next === null ? '' : sentence(next))
const failure = (word, fact, next, between = '') => new Stop({ status: 'stopped', reason: word + '：' + sentence(fact) + between + tail(next) })
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
const saidBy = (error) => String(error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : error).split('\n')[0].trim()
const windowsPath = (value) => typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || value.includes('\\'))
const windows = () => windowsPath(ctx.skill)
const normalizePath = (value) => windowsPath(value) ? value.replaceAll('\\', '/').replace(/\/+$/, '') : value.replace(/\/+$/, '')
const q = (v) => windows() ? '"' + String(v) + '"' : "'" + String(v) + "'"
const safe = (w, n = 1500) => clip(String(w).replace(/[\r\n\0]+/g, ' ').replace(/'/g, '’').trim(), n)
const within = (dir, name) => (dir === '.' ? name : dir + '/' + name)
const firstLine = (out) => out.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? ''
const lastJson = (out) => { const l = out.split('\n').map((r) => r.trim()).findLast((r) => r.startsWith('{')); if (l === undefined) return null; try { return JSON.parse(l) } catch { return null } }
// A tool that waits says so on stderr, one `等待：` line each time it asks again, and Circle puts stderr and stdout into one output, so those lines come before what the tool concluded. The flow reads the conclusion (its first line, its last JSON line).
const WAIT_NOTE = /^等待：/u
const withoutNotes = (out) => out.split('\n').filter((l) => !WAIT_NOTE.test(l.trim())).join('\n')
const exitWord = (c) => (c === EX.USAGE || c === EX.DATAERR ? WORD.invalid : c === EX.TEMPFAIL ? WORD.occupied : c === EX.NOPERM || c === EX.CONFIG ? WORD.denied : WORD.unavailable)
const idemKey = (scope, node, step) => scope + ':' + node + ':' + step

function text(name, required = false, path = false) {
  const value = given[name]
  if (value === undefined || value === null || value === '') {
    if (required) throw failure(WORD.invalid, 'args.' + name + ' 没有写', '补上这个参数后再启动 compile-flow')
    return undefined
  }
  if (typeof value !== 'string' || !value.trim() || value.includes(path && windowsPath(value) ? '"' : "'") || /[\n\r]/.test(value) || (!path && value.includes('\\'))) throw failure(WORD.invalid, 'args.' + name + (path ? ' 要写成不含引号或换行的路径' : ' 要写成不含单引号、反斜杠和换行的文字'), '改写这个参数后再启动 compile-flow')
  return value
}
function parameters() {
  // A model name of another account would be refused by the service, so only names given by the user are used, in the order given, one for each new attempt of an assignment.
  const retries = given.retry_models ?? []
  if (!Array.isArray(retries)) throw failure(WORD.invalid, 'args.retry_models 收到 ' + clip(String(retries), 80) + '，要写成模型名的数组', '改写这个参数后再启动 compile-flow')
  for (const [i, name] of retries.entries()) {
    if (typeof name !== 'string' || !name.trim() || name !== name.trim() || /[\r\n]/.test(name)) throw failure(WORD.invalid, 'args.retry_models[' + i + '] 收到 ' + clip(String(name), 80) + '，每项要写成非空、不含换行、首尾没有空格的模型名', '改写这个参数后再启动 compile-flow')
  }
  const redispatch = given.redispatch
  if (redispatch !== undefined && (!Number.isSafeInteger(redispatch) || redispatch < 1)) throw failure(WORD.invalid, 'args.redispatch 收到 ' + String(redispatch) + '，允许上次流程 next.args.redispatch 给出的正整数', null)
  // The time one agent may take in all is limited only when the user gives it; Circle 1.26.0 and later stop the agent then (maxDurationMs), and it counts as an agent that gave nothing back.
  const agentSeconds = given.agent_timeout_seconds ?? undefined
  if (agentSeconds !== undefined && (!Number.isSafeInteger(agentSeconds) || agentSeconds < 1 || agentSeconds > AGENT_SECONDS_MAX)) throw failure(WORD.invalid, 'args.agent_timeout_seconds 收到 ' + clip(String(agentSeconds), 40) + '，允许 1 到 ' + AGENT_SECONDS_MAX + ' 的整数（秒）', '改写这个参数后再启动 compile-flow')
  const stop = given.stop === true || given.stop === 'yes' || given.stop === 'true'
  const skill = normalizePath(text('skill', true, true)), judge = text('judge') ?? 'plumb'
  if (!['plumb', 'jev', 'model'].includes(judge)) throw failure(WORD.invalid, 'args.judge 只能写 plumb、jev 或 model', '改写这个参数后再启动 compile-flow')
  const autoid = text('autoid'), scope = text('scope'), exclude = text('exclude')
  if (!stop && text('install_run') && (!text('booking') || !text('build'))) throw failure(WORD.invalid, 'install_run 缺少对应的预订或目标构建', '同时给出 booking、build 和 install_run')
  if (autoid !== undefined && (scope !== undefined || exclude !== undefined)) throw failure(WORD.invalid, 'args.autoid 只编译单条用例，不能和 args.scope 或 args.exclude 一起写', '删掉冲突的参数后再启动 compile-flow')
  return {
    retries, redispatch, scopeSlot: 1, agentLimit: agentSeconds === undefined ? undefined : agentSeconds * 1000, skill, recompose: normalizePath(text('recompose', false, true) ?? skill.replace(/[^/]+\/?$/, 'recompose')), state: text('state') ?? 'pipeline.json', open: text('open') ?? 'open-compile.json',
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

function toolStop(ran, what, next, between = '') {
  const raw = clip(firstLine(ran.output), 800)
  if (!raw) return failure(exitWord(ran.code), what + '没有给出结果（退出码 ' + ran.code + '）', next, between)
  if (CATEGORY_PREFIX.test(raw)) return new Stop({ status: 'stopped', reason: sentence(raw) + between + tail(next) })
  return failure(exitWord(ran.code), raw, next, between)
}

async function sh(command, label) {
  const pipe = windows() ? command.lastIndexOf(' | (echo ') : -1
  const line = pipe < 0 ? command : command.slice(pipe + 3) + ' | ' + command.slice(0, pipe)
  let ran, rejected = false
  try { ran = await execute(line, { timeout: LIMIT, label }) }
  catch (error) { rejected = true; ran = { code: EX.UNAVAILABLE, output: String(error?.message ?? error) } }
  const code = typeof ran?.code === 'number' ? ran.code : (rejected ? EX.UNAVAILABLE : EX.SOFTWARE), output = withoutNotes(String(ran?.output ?? ''))
  return { code, output, timedOut: code !== EX.OK && /Command ended: timeout/i.test(output), rejected }
}
async function runTransient(command, label, maxAttempts = 2) {
  let ran = await sh(command, label)
  for (let n = 1; n < maxAttempts && !ran.rejected && !ran.timedOut && ran.code === EX.UNAVAILABLE; n++) ran = await sh(command, label)
  return ran
}
// The answer of a tool. The client hands a workflow only the beginning of what a command prints (Circle: the first 80,000 bytes), so a tool keeps
// an answer longer than that in files of the work folder and prints where (answer-parts@1): the parts are read back, one command each, and joined.
async function whole(ran, label) {
  const value = lastJson(ran.output)
  if (value === null || value.schema !== 'answer-parts@1') return value
  // Parts of another answer of the same name (a second launch in this folder, a tool run by hand in between) do not join to this one.
  const broken = () => failure(WORD.unavailable, label + '的回答分 ' + value.parts + ' 段存在 ' + value.file + '，读回来拼不成一份', again)
  let text = ''
  for (let n = 1; n <= value.parts; n++) {
    const got = await sh(nodeCmd('pipeline.ts') + ' answer --file ' + q(value.file) + ' --part ' + n, label + '（回答第 ' + n + '/' + value.parts + ' 段）'), part = lastJson(got.output)
    if (got.code !== EX.OK) throw toolStop(got, 'pipeline.ts answer', again)
    if (part === null || part.schema !== 'answer-part@1' || part.part !== n || part.parts !== value.parts || typeof part.text !== 'string') throw broken()
    text += part.text
  }
  if (text.length !== value.chars) throw broken()
  try { return JSON.parse(text) } catch { throw broken() }
}
async function pipeline(words, label, judge) {
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + words + (judge === undefined ? '' : ' ' + services(judge)), label)
  const value = await whole(ran, label)
  if (ran.code !== EX.OK || value === null) throw toolStop(ran, 'pipeline.ts ' + words.split(' ')[0], again)
  return value
}
async function readPosition() {
  const names = [['scope', ctx.scope], ['autoid', ctx.autoid], ['exclude', ctx.exclude]].filter(([, v]) => v !== undefined).map(([k, v]) => ' --' + k + ' ' + q(v)).join('')
  const value = await pipeline('position --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR) + names, '读状态')
  if (value.schema !== 'compile-position@1') throw failure(WORD.unavailable, 'pipeline.ts position 的答复不是 compile-position@1', again)
  const part = value.schedule
  ctx = part ? { ...root, part, scopeSlot: part.number, state: part.state, open: part.open } : root
  return value
}

const emptyCheckpoint = () => ({ schema: 'compile-checkpoint@1', node: 'load_position', idempotency: {}, refusals: 0, batch_refusals: {}, verified: 0, counted_refusals: [], relaunch_resubmits: {}, stopped_unsent: {} })
function normalizeCheckpoint(raw) {
  if (!raw || typeof raw !== 'object' || raw.schema !== 'compile-checkpoint@1') return null
  const cp = emptyCheckpoint()
  if (typeof raw.node === 'string') cp.node = raw.node
  if (typeof raw.refusals === 'number') cp.refusals = raw.refusals
  if (typeof raw.verified === 'number') cp.verified = raw.verified
  if (Array.isArray(raw.counted_refusals)) cp.counted_refusals = [...raw.counted_refusals]
  for (const k of ['idempotency', 'relaunch_resubmits', 'stopped_unsent', 'batch_refusals']) if (raw[k] && typeof raw[k] === 'object') cp[k] = { ...raw[k] }
  // A checkpoint written before the refusals were counted for each batch belongs to a compile of one batch: its count is that batch's.
  if (!raw.batch_refusals && cp.refusals > 0) cp.batch_refusals = { 1: cp.refusals }
  return cp
}
const saveCheckpoint = (cp) => pipeline('checkpoint --state ' + q(ctx.state) + ' --result ' + base64(JSON.stringify(cp)), '写检查点')

async function runStateGraph({ initialNode, state, nodes, edges, onTransition, maxSteps = GRAPH_STEPS_MAX }) {
  let node = initialNode, limit = maxSteps
  for (let steps = 0; steps < limit; steps++) {
    const handler = nodes[node]
    if (typeof handler !== 'function') throw failure(WORD.unavailable, '工作流状态图缺少节点 ' + node, again)
    const out = await handler(state)
    if (state.pos?.schedule) limit = Math.max(limit, maxSteps * state.pos.schedule.total)
    if (out && out.terminal !== undefined) {
      if (onTransition) await onTransition(state, node, 'done', null)
      return out.terminal
    }
    const nextNode = edges[node]?.[out?.event]
    if (!nextNode) throw failure(WORD.unavailable, '工作流状态图没有定义转移：' + node + ' -(' + String(out?.event) + ')-> ?', again)
    if (onTransition) await onTransition(state, node, out.event, nextNode)
    node = nextNode
  }
  throw failure(WORD.unavailable, '工作流状态图超过最大步数 ' + limit + ' 仍未结束', again)
}

// The durable agent-end record belongs to the whole compile, even when ctx names a later scope.
let assignmentHistory = {}, handbackHistory = {}, handedBack = [], launchHandbacks = 0, roundStarted = false
const rootState = () => given.state ?? 'pipeline.json'
const keyForAnalysis = (s, r) => JSON.stringify([s.plan_run, r.k, 'analysis', r.prior.length + 1, r.prior.length + 1, null])
const noteHandBack = (key, type) => {
  handedBack.push({ key, type })
  launchHandbacks += 1
  if (assignmentHistory[key]) assignmentHistory[key].open = false
}
const knownType = (type) => (handbackHistory[type] ?? 0) > 0 || handedBack.some(row => row.type === type)
function chosenModel(key, fallback = undefined) {
  const n = assignmentHistory[key]?.open ? assignmentHistory[key].ends.length : 0
  return (n ? ctx.retries[n - 1] : undefined) ?? fallback
}
async function invokeAgent(prompt, options, key, started, fallback) {
  const model = chosenModel(key, fallback)
  try {
    const value = await agent(prompt, { ...options, ...(ctx.agentLimit !== undefined ? { maxDurationMs: ctx.agentLimit } : {}), ...(model === undefined ? {} : { model }) })
    return { value, key, started, model: model ?? 'circle-session' }
  } catch (error) {
    return { value: null, key, started, model: model ?? 'circle-session', refused: saidBy(error) }
  }
}
async function recordAgentEnd(label, result) {
  return pipeline('agent-end --state ' + q(ctx.state) + ' --slot ' + (ctx.scopeSlot ?? 1) + ' --result ' + base64(JSON.stringify({
    label, key: result.key, model: result.model, started: result.started, task_file: result.taskFile, limit_s: ctx.agentLimit === undefined ? null : ctx.agentLimit / 1000,
    rejected: result.refused !== undefined, ...(result.refused === undefined ? {} : { said: result.refused }),
  })), '记录子代理结束 ' + label)
}
async function settleAgents(stages) {
  const settled = await pipeline('agent-round --state ' + q(ctx.state) + ' --event settle --result ' + base64(JSON.stringify({ stages, handbacks: handedBack, progress: launchHandbacks })), '检查子代理结束状态')
  handedBack = []
  if (settled.status === 'redispatch') throw new Stop({ status: 'redispatch', say: settled.say, ended: settled.ended, next: { start: 'case-compile:compile-flow', args: { ...given, redispatch: settled.token } } })
  if (settled.status === 'stopped') throw new Stop({ status: 'stopped', kind: settled.kind, ended: settled.ended, reason: (settled.kind === 'structural' ? WORD.missing : WORD.unavailable) + '：' + settled.reason })
  assignmentHistory = settled.assignments
  handbackHistory = settled.handbacks
  return settled
}
async function startRound() {
  const opened = await pipeline('agent-round --state ' + q(rootState()) + ' --event start' + (ctx.redispatch === undefined || ctx.stop ? '' : ' --redispatch ' + ctx.redispatch) + (ctx.stop ? ' --stop yes' : ''), '打开子代理轮次')
  roundStarted = true
  ctx.continuing = opened.continuing
  assignmentHistory = opened.assignments
  handbackHistory = opened.handbacks
}
async function endRound(result) {
  if (roundStarted) await pipeline('agent-round --state ' + q(rootState()) + ' --event end --returned ' + result.status, '结束子代理轮次')
  return result
}

async function writeLoop(judge) {
  phase('编写')
  const stateArg = '--state ' + q(ctx.state), run = (words, label) => pipeline(words, label, judge), running = new Map()
  // What Circle shows of the loop. A subagent's name is its stage and the case's number, then the mind map's id of the case. A stage's
  // total is the subagents sent for it so far and the cases that have not reached it: said again only when it changes, and since saying
  // it enters that stage, the loop goes back to its own.
  const totals = (step) => {
    if (!step.pending) return
    let last
    for (const [title, more] of [['重组', step.pending.recompose], ['审计', step.pending.audit], ['编写', step.pending.write]]) {
      const total = SENT[title] + more
      if (SAID[title] !== total) { SAID[title] = total; phase(title, { total }); last = title }
    }
    if (last !== undefined && last !== '编写') phase('编写')
  }
  const composed = new Set(), endedHere = new Set(), blockedTypes = new Set()
  const launch = (action, draft) => {
    if (running.has(action.label) || endedHere.has(action.label) || blockedTypes.has(action.subagent_type)) return
    const stage = action.label.split(' ')[0]
    if (stage in SENT) SENT[stage] += 1
    const prompt = action.description + (draft ? '\nNo writing result has been recorded for this case in this round yet. After reading the task file, read the draft copy at ' + draft + ', check its commands and assertions yourself, then write the result to the original target and run the self-check.' : '')
    running.set(action.label, invokeAgent(prompt, { agentType: action.subagent_type, label: shown(action.label, action.autoid), phase: stage }, action.key, action.at).then(result => {
      const byItself = result.value !== null && result.value !== undefined
      if (byItself && action.subagent_type === 'case-compile:compile-recomposer') composed.add(action)
      return { action, ...result, byItself }
    }))
  }
  const start = (step) => { for (const action of step.actions ?? []) launch(action, step.drafts?.[action.label]); totals(step); return step }
  let step = start(await run('resume ' + stateArg + ' --case all', 'resume')), pauses = 0
  for (;;) {
    if (running.size) {
      const result = await Promise.race([...running.values()]), { action, byItself, refused } = result
      running.delete(action.label)
      if (!byItself) {
        endedHere.add(action.label)
        if (refused !== undefined && !knownType(action.subagent_type)) blockedTypes.add(action.subagent_type)
        await recordAgentEnd(action.label, result)
        // Decision 242: an end frees capacity but sends nothing until another agent hands back its work.
        continue
      }
      const finished = composed.has(action) ? [...composed] : [action]
      for (const [i, done] of finished.entries()) {
        composed.delete(done); running.delete(done.label)
        noteHandBack(done.key, done.subagent_type)
        blockedTypes.delete(done.subagent_type)
        step = start(await run('next ' + stateArg + ' --finished ' + q(done.label) + (i + 1 < finished.length ? ' --defer yes' : ''), '处理 ' + done.label + ' 的结果'))
      }
      pauses = 0
      continue
    }
    if (endedHere.size) {
      const settled = await settleAgents(['recompose', 'write', 'audit'])
      // A duration give-up stops that case. There may be new work to fill that place.
      endedHere.clear()
      if (settled.changed) { step = start(await run('resume ' + stateArg, 'resume')); continue }
    }
    const waiting = (step.waiting ?? []).length
    if ((!waiting && !(step.running ?? []).length) || ++pauses > 40) break
    step = start(await run('resume ' + stateArg + (waiting ? ' --pause 60' : ''), waiting ? '等服务恢复' : 'resume'))
  }
  if (handedBack.length) await settleAgents(['recompose', 'write', 'audit'])
  const { actions, ...result } = step
  log('编写循环结束：就绪 ' + result.ready.length + ' 条，停下 ' + result.stopped.length + ' 条')
  if (!result.all_done) {
    const reasons = (result.waiting ?? []).map((r) => r.label + '：' + clip(String(r.reason), 160)).join('；')
    throw failure(WORD.unavailable, (result.waiting ?? []).length + ' 条用例的关口在等服务恢复，等了一阵仍没有好（' + reasons + '）', '稍后' + again)
  }
  return result
}

async function openCompile() {
  phase('创建运行')
  const judge = ctx.judge
  const flags = (list) => list.filter(([, v]) => v !== undefined).map(([k, v]) => '--' + k + ' ' + q(v))
  // Later opens use the selection, specification and booking sealed on the first open, even if a launch file has changed since.
  const headOpt = ctx.part ? [] : flags([['product', ctx.product], ['build', ctx.build], ['booking', ctx.booking], ['install-run', ctx.installRun]])
  const tailOpt = ctx.part ? [] : flags([['version', ctx.version], ['autoid', ctx.autoid], ['scope', ctx.scope], ['exclude', ctx.exclude], ['spec', ctx.spec], ['contract', ctx.contract], ['inventory', ctx.inventory], ['profile', ctx.profile]])
  const words = [
    HUB, ...(judge === 'plumb' ? ['--plumb %PLUMB_URL%'] : []), '--subject ' + q(ctx.subject), ...headOpt,
    ...(!ctx.part && ctx.bookingAcquired ? ['--booking-acquired yes'] : []), '--out ' + q(ctx.open), ...tailOpt,
    ...(!ctx.part && ctx.autoid ? [] : ['--schedule ' + q(root.open)]),
    ...(judge === 'plumb' ? [] : ['--judge ' + judge]),
  ]
  const command = nodeCmd('open-compile.ts') + ' ' + words.join(' ') + ' ' + THREE()
  let ran = await sh(command, '创建运行')
  // The Hub reads the manuals and the command tree of a build it has not read yet, which takes minutes. The tool waits for it within a budget of its own (below what one command may take) and, when that is not enough, opens nothing,
  // writes nothing and says so: the reading goes on at the Hub, so the same command asked again joins it. That is no refusal, so what this launch took for itself (the booking) stays where it is until the waits are used up.
  for (let waits = 1; waits < OPEN_WAITS && ran.code === EX.TEMPFAIL && lastJson(ran.output)?.schema === 'open-compile-wait@1'; waits++) {
    log('Hub 还在读取这个构建的资料（手册、命令树），这次等了 ' + lastJson(ran.output).waited_seconds + ' 秒还没有读完；读取在 Hub 上继续，再创建一次运行（第 ' + (waits + 1) + '/' + OPEN_WAITS + ' 次）')
    ran = await sh(command, '创建运行：等 Hub 读完资料')
  }
  const line = firstLine(ran.output), dec = lastJson(ran.output)
  if (ran.code === EX.OK && dec?.schema === 'open-compile-ready@1') { log(line); return }
  if (ran.code !== EX.OK && dec?.schema === 'open-compile-decision@1') {
    throw new Stop({ status: 'needs_decision', question: dec.question, options: dec.options, pass_back: dec.pass_back })
  }
  // This launch did not get to open its compile: no run hangs under its booking and there is nothing to go on with, so a booking it took itself is released,
  // and the next step says that a new one is needed. A stop that leaves the booking where it is says what became of it all the same.
  const keepForBuild = ctx.installRun !== undefined || (dec?.keep_booking === true && dec.booking === ctx.booking)
  const closed = !ctx.part && !keepForBuild && ctx.bookingAcquired && ctx.booking !== undefined && !ctx.keepBooking ? await settleBookings('not_opened') : null
  if (closed === null) throw toolStop(ran, 'open-compile.ts', '处理这一行说的问题后' + again)
  throw toolStop(ran, 'open-compile.ts', closed.environment_released === true ? REBOOK_NEXT : '处理这一行说的问题后' + again, closed.lines.join(''))
}

async function mergeSegmented(g, s, plansDir, outDir = s.merge.dir, batchNo = undefined) {
  phase('合并')
  const cmd = nodeCmd('open-merge.ts') + ' ' + HUB + ' --open ' + q(s.open) + ' --plans ' + q(plansDir) + ' --model ' + q(ctx.model) + ' --out ' + q(outDir) + (batchNo !== undefined ? ' --batch ' + batchNo : '') + ' ' + ONE()
  for (let step = 1; step <= MERGE_STEPS_MAX; step++) {
    const ran = await runTransient(cmd, '合并（第 ' + step + ' 步）'), op = await whole(ran, '合并（第 ' + step + ' 步）'), line = firstLine(ran.output)
    if (ran.code === EX.OK) {
      if (op && op.done === false) {
        const meta = op.metadata && typeof op.metadata === 'object' ? op.metadata : {}, stepName = String(meta.step ?? step)
        g.cp.idempotency[idemKey(s.plan_run, 'open_merge', outDir + ':' + stepName)] = String(meta.merge_run ?? stepName)
        g.dirty = true; log('合并进度：' + stepName + (meta.next_step ? ' → ' + meta.next_step : '')); continue
      }
      if (op && op.done === true && op.response) {
        const res = op.response
        g.cp.idempotency[idemKey(s.plan_run, 'open_merge', outDir)] = String(res?.merge_run ?? 'done')
        g.dirty = true; log(res?.merge_run ? ('合并通过：脚本合并运行 ' + res.merge_run) : line); return null
      }
    }
    const errObj = op && typeof op.error === 'object' ? op.error : null, cases = errObj?.cases ?? op?.cases
    if (Array.isArray(cases) && cases.length) return { line: String(errObj?.message ?? line), cases }
    throw toolStop(ran, 'open-merge.ts', again)
  }
  throw failure(WORD.unavailable, '脚本合并超过 ' + MERGE_STEPS_MAX + ' 步仍未完成', again)
}

async function waitReturns(s, run = s.merge.run, outDir = s.returns.dir) {
  phase('测试执行')
  for (let slice = 1, unavailable = 0; slice <= WAIT_SLICES; slice++) {
    const ran = await sh(nodeCmd('download-returns.ts') + ' ' + HUB + ' --run ' + q(run) + ' --out ' + q(outDir) + ' --wait ' + WAIT_SLICE + ' ' + ONE(), '等测试执行结果（第 ' + slice + ' 段）')
    const op = lastJson(ran.output), line = firstLine(ran.output)
    if (ran.code === EX.OK && op) return op.done === true && op.response && typeof op.response === 'object' ? op.response : op
    const fatal = ran.rejected || ran.timedOut || [EX.USAGE, EX.DATAERR, EX.NOPERM, EX.CONFIG, EX.SOFTWARE].includes(ran.code)
    // The exit class says which it is: 75 the tests are still running, 69 the Hub did not answer the polls. Both print an operation that is not done.
    const sliceIncomplete = ran.code === EX.TEMPFAIL || (!fatal && Boolean(op && op.done === false))
    if (ran.code === EX.UNAVAILABLE) {
      if (++unavailable > 2) throw toolStop(ran, 'download-returns.ts', again)
    } else if (!sliceIncomplete) throw toolStop(ran, 'download-returns.ts', again)
    else unavailable = 0
    log('测试执行还没有结束，接着等（第 ' + slice + ' 段）')
  }
  throw failure(WORD.unavailable, '测试执行等了 ' + Math.round((WAIT_SLICES * WAIT_SLICE) / 60) + ' 分钟还没有结束，设备输出尚未保存', again + '，接着等这一轮')
}

// The plans of the merge go to the Hub once more as they are; the merge tool does not run again. The Hub sends a submission it accepts to the devices once, and one it did not send it tries again.
const resubmittable = (s) => typeof s.plans.latest === 'string' && s.plans.latest !== ''
async function resubmitPlans(s, label) {
  const ran = await runTransient(nodeCmd('submit-plans.ts') + ' ' + HUB + ' --run ' + q(s.merge.run) + ' --model ' + q(ctx.model) + ' --plans ' + q(s.plans.latest) + ' --timeout-sec ' + MERGE_SUBMIT_WAIT + ' ' + ONE(), label)
  if (ran.code !== EX.OK) throw toolStop(ran, 'submit-plans.ts', again)
}

const ANALYSIS = {
  type: 'object', additionalProperties: false,
  properties: {
    judged: { type: 'string', description: 'The conclusion for this case and its cause, in one or two Chinese sentences for the user\'s report, as the model judgment it is (not confirmed): say so in the sentence, as in （模型的判断，未经确认）. Use the conclusion words the task file names (通过, 未通过, 没有得出结论) and the canonical terms 测试环境, 测试用例, 测试执行, 执行器, with curved quotes “”. Leave out internal IDs (run_*, usr_*, exe_*), references (tree:..., src:..., rec:...), file names (delivery.md, log.txt, index.json), JSON field names (defect_candidate, author_conflict) and English enum words (hypothesis, fail, inconc).' },
    cause: { type: 'string', description: 'How the device answered and where that differs from the expectation, in one Chinese sentence for the user\'s report. Use the canonical terms and curved quotes “”; leave out internal IDs, references, file names, JSON field names and English enum words.' },
    remedy: { type: 'string', description: 'What happens next and who does it, in Chinese for the user\'s report. When the manual or an example supports a hypothesis that has not been tried yet, name it here. Use the canonical terms and curved quotes “”; leave out internal IDs, references, file names, JSON field names and English enum words.' },
    evidence: { type: 'object', additionalProperties: false, description: 'The passage that shows the failure, named and not copied: an excerpt of the task file by its id, or one device output file of this case by its path, with the first and last line (at most 30 lines). The program takes the text.', properties: { excerpt: { type: 'string', description: 'The id of an excerpt of the task file, such as E1 or S2.' }, file: { type: 'string', description: 'Instead of excerpt: the path of a device output file the task file lists.' }, from_line: { type: 'integer' }, to_line: { type: 'integer' } }, required: ['from_line', 'to_line'] },
    commands_to_check: { type: 'array', items: { type: 'string' }, description: 'Optional. Commands the next writing round should have the manual entry of, each as it is typed, without its values.' },
    read_beyond_packet: { type: 'array', items: { type: 'string' }, description: 'Optional. The files read besides the task file, when its material was not enough.' },
    attribution: { type: 'string', description: 'Optional. The registered code of the cause. Leave it out when unsure.' },
    defect_candidate: { type: 'object', additionalProperties: false, description: 'Optional, only when the device itself is suspected and the task file allows it.', properties: { repro: { type: 'string', description: 'User-facing Chinese reproduction steps using canonical terms.' }, expected: { type: 'string', description: 'Copied verbatim from the test case.' }, actual: { type: 'string', description: 'Copied verbatim from the device output.' } }, required: ['repro', 'expected', 'actual'] },
    author_conflict: { type: 'object', additionalProperties: false, description: 'Optional, only when the test case and the manual of the same build contradict each other.', properties: { author: { type: 'string', description: 'Copied verbatim from the test case.' }, manual: { type: 'string', description: 'Copied verbatim from the manual.' }, reference: { type: 'string', description: 'The manual reference line of the downloaded files.' } }, required: ['author', 'manual', 'reference'] },
  },
  required: ['judged', 'cause', 'remedy', 'evidence'],
}
// The codes come from the position (pipeline.ts reads them from the generated vocabulary): the hand-back takes one of them and nothing else, so
// a cause written in other words is refused where the model writes it and not after the analysis is done.
const analysisSchema = (codes) => (Array.isArray(codes) && codes.length
  ? { ...ANALYSIS, properties: { ...ANALYSIS.properties, attribution: { type: 'string', enum: codes.map((c) => c.code), description: 'Optional. The registered code of the cause: ' + codes.map((c) => c.code + ' (' + c.label + ')').join(', ') + '. Leave it out when unsure.' } } }
  : ANALYSIS)

async function analyze(g, s, rows) {
  phase('失败分析')
  const kept = new Set(), told = new Map(), attempts = new Map(), endedHere = new Set(), ASK = 'failure-attribution:failure-attributor'
  for (const r of rows) {
    const history = assignmentHistory[keyForAnalysis(s, r)]
    if (!history) continue
    attempts.set(r.index, history.ends.length + (history.analysis_refusals?.length ?? 0))
    if (history.analysis_refusals?.length) told.set(r.index, history.analysis_refusals.at(-1))
  }
  let noting = Promise.resolve(), blocked = false, startedAny = false
  for (;;) {
    const todo = rows.filter((r) => (attempts.get(r.index) ?? 0) < ANALYSIS_TRIES && !kept.has(r.index) && !endedHere.has(r.index) && !assignmentHistory[keyForAnalysis(s, r)]?.given_up && !g.cp.idempotency[idemKey(s.round_dir, 'note', r.index + ':' + (r.prior.length + 1))])
    if (!todo.length) break
    const tasks = []
    for (const r of todo) {
      const n = r.prior.length + 1, attempt = (attempts.get(r.index) ?? 0) + 1
      const taskFile = 'tasks/analysis/' + r.k + '-' + n + '-' + attempt + '.md'
      const hist = n === 1 ? '' : ' --round ' + n + ' --prior-plans ' + q(r.prior.map((p) => p.plans).join(',')) + ' --prior-returns ' + q(r.prior.map((p) => p.returns).join(',')) + (r.prior.every((p) => p.notes) ? ' --prior-notes ' + q(r.prior.map((p) => p.notes).join(',')) : '')
      const note = 'Plan executed this round: cases/' + r.k + '/ready/' + r.index + '.json; device returns directory: ' + r.returns + ' (index: index.json)'
      const made = await sh(nodeCmd('task-brief.ts') + ' --role attribution --case ' + q(r.autoid) + ' --brief ' + q(r.log ? r.returns + '/' + r.log : r.returns) + ' --out ' + q(within(s.round_dir, 'analysis/' + r.index + '.json')) + ' --task-file ' + q(taskFile) + ' --run ' + q(s.plan_dir) + ' --item ' + q(r.item_file) + hist + ' --note ' + q(safe(note)), '派失败分析 ' + r.k)
      if (made.code !== EX.OK || firstLine(made.output) === '') throw toolStop(made, 'task-brief.ts', again)
      tasks.push({ row: r, prompt: made.output.trim(), taskFile })
    }
    SENT.失败分析 += tasks.length
    phase('失败分析', { total: SENT.失败分析 })
    // A conclusion is noted as soon as its subagent hands it back, one note at a time: a launch that ends before the others have answered keeps what was noted, and the
    // next one analyses the rest. On 2026-12-15 one subagent of 122 ended without its conclusion, the launch ended, and the next one analysed all 122 again.
    // No more analyses at a time than the pipeline has subagents at work at a time (the position names the number), as the writers are and as the
    // reference engine bounds its attributors. All of them at once went past what the model service gives an account in a minute: on 2026-12-16 it
    // refused 46 of 53, Circle ends an agent the service refuses, and those cases went to the rework without an analysis.
    const waiting = [...tasks], atOnce = Math.max(1, Math.min(Number(s.width) || 1, waiting.length))
    const analyseOne = async ({ row: r, prompt, taskFile }) => {
      const earlier = told.get(r.index), attempt = (attempts.get(r.index) ?? 0) + 1
      attempts.set(r.index, attempt)
      const result = await invokeAgent(prompt + '\n\n' + HAND_BACK + (earlier === undefined ? '' : '\nYour previous conclusion was not accepted: ' + earlier + '. Fix it and hand back again.'), { agentType: ASK, label: shown('失败分析 ' + r.k, r.autoid), phase: '失败分析', schema: analysisSchema(s.attribution_codes) }, keyForAnalysis(s, r), null, earlier !== undefined ? ctx.retries[attempt - 2] : undefined)
      result.taskFile = taskFile
      const answer = result.value
      if (answer === null || answer === undefined) {
        endedHere.add(r.index)
        if (result.refused !== undefined && !knownType(ASK)) blocked = true
        noting = noting.then(() => recordAgentEnd('失败分析 ' + r.k, result))
        await noting
        return false
      }
      noting = noting.then(async () => {
        let refusal
        if (typeof answer !== 'object') refusal = 'No structured conclusion object was returned'
        else {
          try {
            const ran = await sh(nodeCmd('pipeline.ts') + ' note --dir ' + q(s.notes.dir) + ' --autoid ' + q(r.autoid) + ' --index ' + q(r.index) + ' --round ' + (r.prior.length + 1) + ' --returns ' + q(r.returns) + ' --result ' + base64(JSON.stringify(answer)), '记下失败分析 ' + r.k)
            if (ran.code === EX.OK) { kept.add(r.index); g.cp.idempotency[idemKey(s.round_dir, 'note', r.index + ':' + (r.prior.length + 1))] = r.autoid; g.dirty = true }
            else refusal = clip(firstLine(ran.output), 600)
          } catch (error) { refusal = 'Failed to record conclusion: ' + clip(saidBy(error), 300) }
        }
        if (refusal !== undefined) {
          const recorded = await pipeline('agent-round --state ' + q(ctx.state) + ' --event analysis-refused --result ' + base64(JSON.stringify({
            label: '失败分析 ' + r.k, key: result.key, reason: refusal, slot: ctx.scopeSlot ?? 1,
          })), '记录未收下的失败分析 ' + r.k)
          assignmentHistory[result.key] = recorded.assignment
          handbackHistory = recorded.handbacks
          launchHandbacks += 1
          told.set(r.index, refusal)
        } else noteHandBack(result.key, ASK)
        blocked = false
      })
      await noting
      return true
    }
    startedAny = true
    await Promise.all(Array.from({ length: atOnce }, async () => {
      for (let task = waiting.shift(); task !== undefined; task = waiting.shift()) {
        if (!await analyseOne(task) || blocked) break
      }
    }))
    if (endedHere.size) {
      if (g.dirty) { await saveCheckpoint(g.cp); g.dirty = false }
      await settleAgents(['analysis'])
      // More conclusions can be requested only if the ended assignments have been given up.
    }
  }
  if (startedAny && handedBack.length) await settleAgents(['analysis'])
  const left = rows.filter((r) => !kept.has(r.index) && !s.notes.have.includes(r.index)).map((r) => r.k)
  log('失败分析：' + kept.size + ' 条已记下' + (left.length ? '；' + left.join('、') + ' 没有得到可收下的结论，交付说明里只写流水线记下的事实' : ''))
  return kept.size
}

// The open record names the booking of the launch that opened the compile. A later launch in the same work folder carries on from that state and may be given
// another booking (the user asked for the case again and the model booked the environment anew): the closing tools settle the booking this launch was given,
// and the one in the record is not touched. A launch given the record's own booking, or none, leaves it to the record, as every launch did. The delivery has
// the record in hand and passes the booking only when it differs; a stop has not, so it passes the booking it was given and the tool compares.
const launchBooking = (recorded) => (ctx.booking !== undefined && ctx.booking !== recorded ? ['--booking ' + q(ctx.booking), ...(ctx.bookingAcquired ? ['--booking-acquired yes'] : [])] : [])

// The end of a launch that delivers nothing: pipeline.ts stop --end releases the bookings that are this compile's own (the one it ran on and the one this launch was given,
// each only when whoever made it was the compile), leaves the user's own, and says in sentences what became of them. When it does not answer, the user is told that
// what became of the booking is not known.
const settleWords = (end) => ['stop --state ' + q(root.state), HUB, '--open ' + q(root.open), '--end ' + end, ...launchBooking(undefined), ...(ctx.keepBooking ? ['--keep-booking yes'] : end === 'nothing_delivered' && ctx.releaseBooking ? ['--release-booking yes'] : [])]
async function settleBookings(end) {
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + settleWords(end).join(' ') + ' ' + ONE(), '处理测试环境的预订'), value = lastJson(ran.output)
  if (ran.code === EX.OK && value !== null && Array.isArray(value.lines)) { log(String(value.message ?? '已处理测试环境的预订')); return value }
  const said = clip(firstLine(ran.output) || '处理预订的工具没有给出结果（退出码 ' + ran.code + '）', 300).replace(/[。.]+$/u, '')
  return { lines: ['测试环境的预订是否已释放未知：' + said + '。请再要求释放一次，或请管理员检查。'], environment_released: false, booking: null, bookings: [] }
}
const REBOOK_NEXT = '处理这一行说的问题后，先重新预订测试环境，再启动 compile-flow：booking 写新预订的编号，booking_acquired 写 true，其余参数不变'

async function deliver(pos) {
  phase('交付')
  const s = pos.state, rec = pos.opened?.record
  const allRuns = [...new Set(s.merge_runs ?? [])]
  const given = ctx.part ? [] : launchBooking(rec?.booking)
  if (given.length) log('这次启动给的预订不是创建运行记录里的那份：交付后两份预订都处理，各按它是不是这次编译自己预订的来释放')
  const words = [HUB, '--runs ' + q(allRuns.join(',')), '--recompose ' + q(s.recompose_run), '--state ' + q(ctx.state), ...(s.returns.done ? ['--returns ' + q(s.returns.done)] : []), '--open ' + q(s.open), '--out ' + q(s.delivery.dir), ...given, ...(ctx.part ? ['--keep-input yes', '--keep-booking yes'] : ctx.keepBooking ? ['--keep-booking yes'] : ctx.releaseBooking ? ['--release-booking yes'] : [])]
  const ran = await sh(nodeCmd('assemble-delivery.ts') + ' ' + words.join(' ') + ' ' + ONE(), '组交付目录'), value = await whole(ran, '组交付目录')
  if (value !== null && Array.isArray(value.hints)) {
    if (ran.code === EX.OK && value.hints.length === 0) {
      log(String(value.message ?? '交付目录已组好'))
      return {
        ...(ctx.part ? { receipt: value.files?.['delivery.json'] } : {}),
        status: 'done', delivery: value.out, reply: value.reply, totals: value.totals, files: Object.keys(value.files ?? {}), cases: value.cases, booking: value.booking, judge: s.judge, reviewed: s.reviewed, excluded: s.excluded,
        ...(Array.isArray(value.bookings) ? { bookings: value.bookings } : {}),
        ...(value.clarification_batch ? { clarification_batch: value.clarification_batch } : {}),
        ...(typeof rec?.estimated_minutes === 'number' ? { estimated_minutes: rec.estimated_minutes } : {}),
        ...(Array.isArray(rec?.batches) ? { batches: rec.batches } : {}),
      }
    }
    const shown = value.hints.slice(0, 5).map((h) => h.autoid + '：' + h.missing).join('；')
    throw new Stop({ status: 'stopped', reason: sentence(WORD.unavailable + '：交付目录还缺 ' + value.hints.length + ' 项（' + clip(shown, 600) + '）') + sentence(DELIVERY_NEXT + (value.hints[0]?.next_action ? '；第一项的下一步：' + value.hints[0].next_action : '')), hints: value.hints, delivery: value.out })
  }
  throw toolStop(ran, 'assemble-delivery.ts', again)
}

// A complete index is a restart point: no device dispatch, not even when the last attempt stopped during final assembly.
async function assembleScopes(pos) {
  phase('交付')
  const { summary, nothing_delivered } = pos.schedule
  const details = { judge: pos.state?.judge ?? ctx.judge, reviewed: summary.reviewed ?? [], excluded: summary.excluded ?? [] }
  if (nothing_delivered) {
    const closed = await settleBookings('nothing_delivered')
    return { ...details, status: 'done', delivery: null, files: [], cases: summary.cases, totals: summary.totals,
      reply: [summary.reply, ...closed.lines].join('\n'), booking: closed.booking, bookings: closed.bookings }
  }
  const words = [HUB, '--index ' + q(SCHEDULE), '--open ' + q(root.open), '--state ' + q(root.state), '--out ' + q('delivery-final'),
    ...launchBooking(pos.opened.record?.booking), ...(root.keepBooking ? ['--keep-booking yes'] : root.releaseBooking ? ['--release-booking yes'] : [])]
  const ran = await sh(nodeCmd('assemble-scopes.ts') + ' ' + words.join(' ') + ' ' + ONE(), '合并各编译范围的交付')
  const value = await whole(ran, '合并各编译范围的交付')
  if (ran.code !== EX.OK || !value?.out || value.hints?.length !== 0) throw toolStop(ran, 'assemble-scopes.ts', again)
  return { ...details, status: 'done', delivery: value.out, reply: value.reply, totals: value.totals, files: Object.keys(value.files), cases: value.cases,
    booking: value.booking, ...(value.bookings ? { bookings: value.bookings } : {}), ...(value.clarification_batch ? { clarification_batch: value.clarification_batch } : {}) }
}

async function stopCompile() {
  const words = ['stop --state ' + q(ctx.state), HUB, '--open ' + q(ctx.open), ...launchBooking(undefined), ...(ctx.keepBooking ? ['--keep-booking yes'] : ctx.releaseBooking ? ['--release-booking yes'] : [])]
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + words.join(' ') + ' ' + ONE(), '停下编译'), value = lastJson(ran.output)
  if (ran.code !== EX.OK || value === null) throw toolStop(ran, 'pipeline.ts stop', again)
  log(String(value.message ?? '已停下编译'))
  return {
    status: 'stopped',
    stopped_by_user: true,
    stopped_at_step: value.stopped_at_step,
    active_remote_jobs: value.active_remote_jobs ?? [],
    ...(value.active_remote_jobs_unknown ? { active_remote_jobs_unknown: true } : {}),
    environment_released: value.environment_released === true,
    booking: value.booking ?? null,
    ...(Array.isArray(value.bookings) ? { bookings: value.bookings } : {}),
    reason: sentence(String(value.message ?? '已停下编译')),
    message: value.message,
  }
}

// Nothing was delivered and the compile is over: its bookings are settled as a delivery settles them, and the reply says what became of each.
async function nothingDelivered(pos) {
  const s = pos.state, n = s.excluded.length, lines = s.excluded.map((r) => '- 测试用例 ' + r.autoid + ' ' + r.title + '：' + r.reason)
  const closed = await settleBookings('nothing_delivered')
  return {
    status: 'done', delivery: null, reply: ['测试脑图共 ' + n + ' 条测试用例：生成成功 0 条，失败 ' + n + ' 条。', '没有生成成功的用例，没有自动化用例 Excel。', '', '失败的 ' + n + ' 条：', ...lines, ...(closed.lines.length ? ['', ...closed.lines] : [])].join('\n'),
    totals: { cases: n, accepted: 0, failed: 0, unsettled: 0, unrun: n }, files: [], judge: s.judge, reviewed: s.reviewed, excluded: s.excluded,
    ...(closed.booking ? { booking: closed.booking, bookings: closed.bookings } : {}),
  }
}

const refusedTooOften = (w) => failure(WORD.unavailable, 'Hub 一再不接受脚本合并，重新提交 ' + REFUSALS_MAX + ' 次仍没有判正确（' + clip(String(w), 600) + '）', '这几条的写法要用户或维护者看过 Hub 的原话后再定；定好后' + again)
const pendingResidueChecks = (g, s) => (s.residue_checks?.checks ?? []).filter((c) => !g.cp.idempotency[idemKey(s.merge.run ?? s.plan_run, 'residue_check', c.device + ':' + c.line)])
const residueSummary = (g, s) => { const k = (s.merge.run ?? s.plan_run) + ':residue_check:', d = Object.entries(g.cp.idempotency).filter(([x]) => x.startsWith(k)).map(([, v]) => String(v)); return d.length ? '；已只读检查设备残留：' + d.join('，') : '' }
// Each batch has the count of its own refusals: a compile of several batches hands its plans in as many times more, and a batch the Hub refused
// says nothing of the others. A compile of one batch has one count, as it always had.
const countRefusal = async (g, key, line, batch = 1) => {
  if (key && !g.cp.counted_refusals.includes(key)) g.cp.counted_refusals.push(key)
  g.cp.refusals += 1; g.cp.batch_refusals[batch] = (g.cp.batch_refusals[batch] ?? 0) + 1; g.dirty = true
  if (g.cp.batch_refusals[batch] > REFUSALS_MAX) { await saveCheckpoint(g.cp); throw refusedTooOften(line) }
}

const NEXT_SELF = { next: 'load_position' }
const EDGES = {
  load_position: { need_open: 'open_compile', need_init: 'download_and_init', route: 'route_round', inputs_changed: 'set_aside', pack_changed: 'renew' },
  set_aside: NEXT_SELF, renew: NEXT_SELF,
  open_compile: { opened: 'load_position' }, download_and_init: { initialized: 'load_position' },
  route_round: { write_cases: 'write_cases', retry_judge: 'retry_judge', retry_stopped: 'retry_stopped', reopen_stopped: 'reopen_stopped', reopen_refused: 'reopen_refused', merge_step: 'merge_step', wait_returns: 'wait_returns', residue_check: 'residue_check', handle_unsent: 'handle_unsent', relaunch_resubmit: 'relaunch_resubmit', analyze_and_rework: 'analyze_and_rework', deliver: 'deliver' },
  write_cases: NEXT_SELF, retry_judge: NEXT_SELF, retry_stopped: NEXT_SELF, reopen_stopped: NEXT_SELF, reopen_refused: NEXT_SELF, merge_step: NEXT_SELF, wait_returns: NEXT_SELF, residue_check: NEXT_SELF, handle_unsent: NEXT_SELF, relaunch_resubmit: NEXT_SELF, analyze_and_rework: NEXT_SELF, deliver: NEXT_SELF,
}

const setAsideWords = () => 'set-aside --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR)

// Decision 232. A compile is made from what its runs sealed when they were opened: the mind map and the specification as they read then, the manuals and the command tree of the
// build, the product pack and the workflow pack. A launch that finds a compile in the work folder asks the Hub, once, whether a run opened now would seal the same; where it would
// not, the folder's compile is set aside whole and this launch compiles from the start, as a member who asks again after any of these was updated expects. What the Hub cannot tell
// now is not taken for changed: the compile goes on. The bed's documents are not asked about: a compile keeps the revisions it was opened with.
const INPUT_WORDS = { pack: '工作流包', knowledge: '手册和命令树', subject: '脑图', build: '构建', scope: '用例范围', devices: '设备上的构建', evidence: '规格书' }
// One build is written with dots or with underscores, in either case: the Hub takes them for the same name.
const sameBuild = (a, b) => String(a).toLowerCase().replace(/_/g, '.') === String(b).toLowerCase().replace(/_/g, '.')
const inputWord = (what) => INPUT_WORDS[what] ?? (String(what).startsWith('source:') ? (INPUT_WORDS[String(what).slice(7)] ?? '绑定的资料（' + String(what).slice(7) + '）') : String(what))
async function inputsNow() {
  const ran = await sh(nodeCmd('pipeline.ts') + ' inputs --state ' + q(root.state) + ' ' + HUB + ' --open ' + q(root.open) + ' ' + ONE(), '检查资料有没有更新'), value = lastJson(ran.output)
  if (ctx.part && ran.code !== EX.OK) throw toolStop(ran, 'pipeline.ts inputs', again)
  if (ran.code === EX.OK && value !== null && Array.isArray(value.changed) && Array.isArray(value.unknown)) return value
  return { changed: [], unknown: [{ what: 'hub', reason: clip(firstLine(ran.output) || '检查工具没有给出结果（退出码 ' + ran.code + '）', 200) }] }
}

async function compile() {
  if (ctx.stop) return stopCompile()
  phase('创建运行')
  const state = { pos: null, cp: null, cpSynced: false, dirty: false, lastMark: '', lastUnsent: null, inputsAsked: false, changed: [], retryJudge: [] }
  const nodes = {
    async load_position(g) {
      g.pos = await readPosition()
      if (!g.cpSynced) { g.cp = normalizeCheckpoint(g.pos.checkpoint) ?? emptyCheckpoint(); g.cpSynced = true }
      if (!g.pos.scope_card) throw failure(WORD.missing, '工作目录里没有 scope.md（用户的范围原话）', '请主会话先写好 scope.md（首行 # User verbatim scope (recorded by main session)，正文逐字抄录范围）后' + again)
      const first = !g.inputsAsked
      g.inputsAsked = true
      if (first && (g.pos.opened.exists || ctx.part)) {
        // Every launch asks, a compile that waits for the devices too (decision 236): one left waiting when its pack was replaced went on with the old round at each launch and could not compile again.
        // A launch that names another mind map, or another build, than the folder's compile was opened for asks for that compile: the Hub is not asked. So does one that
        // names other cases once the folder's compile has been delivered; a compile still under way goes on with the cases it was opened for.
        const opened = g.pos.launch ?? g.pos.opened.record ?? {}
        const named = [...(ctx.installRun !== undefined && ctx.installRun !== opened.install_run ? ['devices'] : []), ...(typeof opened.subject === 'string' && opened.subject !== ctx.subject ? ['subject'] : []), ...(ctx.build !== undefined && typeof opened.build === 'string' && !sameBuild(opened.build, ctx.build) ? ['build'] : []), ...(g.pos.opened.other_cases === true && (ctx.part?.final || Object.keys(g.cp.idempotency).some((k) => k.startsWith(idemKey('compile', 'deliver', '')))) ? ['scope'] : [])]
        const asked = ctx.continuing ? await inputsNow() : named.length ? { changed: named.map((what) => ({ what })), unknown: [] } : await inputsNow()
        if (ctx.continuing) {
          const other = asked.changed.filter(c => c.what !== 'pack' || c.run !== g.pos.state?.plan_run)
          if (other.length) log('主代理重派沿用已经打开的编译资料（' + [...new Set(other.map(c => inputWord(c.what)))].join('、') + '）')
          asked.changed = asked.changed.filter(c => c.what === 'pack' && c.run === g.pos.state?.plan_run)
        }
        // The compile workflow published again is no changed input of the compile: what the folder holds is kept and judged again under it (renew). The recomposition
        // workflow published again still is one: the recomposed cases would have to be judged again in runs of their own, which is not built.
        if (asked.changed.length) { g.changed = asked.changed; return { event: g.pos.state && asked.changed.every((c) => c.what === 'pack' && c.run === g.pos.state.plan_run) ? 'pack_changed' : 'inputs_changed' } }
        if (!ctx.continuing && opened.install_run && asked.unknown.some(u => u.what === 'devices' || u.what === 'hub')) throw failure(WORD.unavailable, '未能复核安装后的设备构建，保留当前编译与预订', '恢复 Hub 的设备版本读取通道')
        if (asked.unknown.length) log('Hub 现在答不出这份编译用的资料有没有更新（' + clip(asked.unknown.map((u) => inputWord(u.what) + (u.reason ? '：' + u.reason : '')).join('；'), 300) + '）：照原样接着做')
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
      if (first) g.retryJudge = s.stopped.filter(r => r.kind === 'judge_refused').map(r => r.k)
      const mark = JSON.stringify([s.plan_run, s.counts, s.merge, s.returns, s.volume, s.notes, s.stopped, g.cp.relaunch_resubmits, g.cp.stopped_unsent, Object.keys(g.cp.idempotency).filter((k) => k.includes(':residue_check:'))])
      if (mark === g.lastMark) throw failure(WORD.unavailable, '上一步没有让状态往前走', '请维护者看一眼状态文件（' + ctx.state + '）；' + again)
      g.lastMark = mark; return { event: 'route' }
    },
    async set_aside(g) {
      const moved = await pipeline(setAsideWords(), '收起上一次的编译')
      log('这个目录里上一次编译用的资料已经更新（' + [...new Set(g.changed.map((c) => inputWord(c.what)))].join('、') + '）：它的文件已收进 ' + moved.into + '，这次从头重新编译')
      assignmentHistory = {}; handbackHistory = {}; handedBack = []; launchHandbacks = 0
      ctx = root; g.cp = emptyCheckpoint(); g.dirty = false; g.lastMark = ''
      return { event: 'next' }
    },
    // Decision 261: the compile goes on under the pack that is installed now. A plan run is opened anew, every plan that was ready is carried into it
    // and the Hub judges it again; what the pack before had stopped or left out is taken in again. The counts of that pack's refusals start over.
    async renew(g) {
      const s = g.pos.state, recorded = (g.pos.opened.record ?? {}).booking
      const renewed = await pipeline(['renew --state ' + q(ctx.state), '--open ' + q(s.open), ...launchBooking(recorded)].join(' '), '工作流包有了新版本，带着已写好的接着做', s.judge)
      if (typeof renewed.message === 'string') log(renewed.message)
      g.cp = emptyCheckpoint()
      g.dirty = true; g.lastMark = ''
      return { event: 'next' }
    },
    async open_compile(g) { await openCompile(); g.cp.idempotency[idemKey('compile', 'open_compile', '1')] = ctx.open; g.dirty = true; return { event: 'opened' } },
    async download_and_init(g) {
      const r = g.pos.opened.record
      if (r === null || typeof r.recompose_run !== 'string' || typeof r.plan_run !== 'string') throw failure(WORD.invalid, ctx.open + ' 读不出 open-compile.ts 写的记录', '检查这个文件，不手改；它不是这次编译的就另给一个 args.open 名字后' + again)
      if (!g.pos.downloads.recompose) { const ran = await runTransient('node ' + q(ctx.recompose + '/tools/download-run.ts') + ' ' + HUB + ' --run ' + q(r.recompose_run) + ' --out ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' ' + ONE(), '下载重组运行'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts', again) }
      if (!g.pos.downloads.plan) { const ran = await runTransient(nodeCmd('download-run.ts') + ' ' + HUB + ' --run ' + q(r.plan_run) + ' --out ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' ' + ONE(), '下载脚本编写运行'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts', again) }
      await pipeline('init --recompose-run ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' --plan-run ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' --open ' + q(ctx.open) + ' --model ' + q(ctx.model) + ' --state ' + q(ctx.state), '开流水线')
      g.cp.idempotency[idemKey(r.plan_run, 'init', '1')] = ctx.state; g.dirty = true; return { event: 'initialized' }
    },
    async route_round(g) {
      const s = g.pos.state
      if (g.retryJudge.length) return { event: 'retry_judge' }
      if (s.counts.unfinished > 0) return { event: 'write_cases' }
      const refusedJudge = s.stopped.find(r => r.kind === 'judge_refused')
      if (refusedJudge) {
        // The judge's refusal is a failed call, independent of the plan. A later launch tries the gates of the kept plan again.
        await saveCheckpoint(g.cp); g.dirty = false
        throw failure(WORD.denied, refusedJudge.reason, '修复判定服务的配置后' + again)
      }
      if (s.stopped.some((r) => !r.retried)) return { event: 'retry_stopped' }
      if (s.stopped.length) return { event: 'reopen_stopped' }
      if (s.counts.ready === 0) return { event: 'deliver' }
      if (!s.merge.run) return { event: s.merge.refused ? 'reopen_refused' : 'merge_step' }
      if (pendingResidueChecks(g, s).length) return { event: 'residue_check' }
      if (!s.returns.done) {
        // A stop ends its launch, so a launch that finds the stop of an unsent dispatch recorded is a start again, and starting again is how the member says the reason was handled: the plans go to the Hub once more,
        // as they are, before the stored refusal is read again. Once for each returns directory: a launch that finds this directory already resubmitted only waits for what came of it.
        if (s.returns.unsent && g.cp.stopped_unsent[s.merge.run] === s.returns.dir && g.cp.relaunch_resubmits[s.merge.run] !== s.returns.dir && resubmittable(s)) return { event: 'relaunch_resubmit' }
        return { event: s.returns.unsent && g.cp.stopped_unsent[s.merge.run] !== s.returns.dir ? 'handle_unsent' : 'wait_returns' }
      }
      return { event: s.returns.all_passed || s.volume?.result ? 'deliver' : 'analyze_and_rework' }
    },
    async write_cases(g) { await writeLoop(g.pos.state.judge); return { event: 'next' } },
    async retry_judge(g) {
      for (const k of g.retryJudge) await pipeline('retry --state ' + q(ctx.state) + ' --case ' + q(k) + ' --note ' + q('Retry the gates on relaunch with the kept plan.'), '重试判定 ' + k)
      g.retryJudge = []
      return { event: 'next' }
    },
    async retry_stopped(g) { for (const r of g.pos.state.stopped.filter((x) => !x.retried)) await pipeline('retry --state ' + q(ctx.state) + ' --case ' + q(r.k) + ' --note ' + q(RETRY_NOTE), '重做 ' + r.k); return { event: 'next' } },
    async reopen_stopped(g) { const s = g.pos.state; await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open), '排除停下的用例，新建运行', s.judge); return { event: 'next' } },
    async reopen_refused(g) { const s = g.pos.state; if (!g.cp.counted_refusals.includes(s.merge.refused)) await countRefusal(g, s.merge.refused, s.merge.refused, s.merge.batch); await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --refused ' + q(s.merge.refused), '合并被拒，新建运行', s.judge); return { event: 'next' } },
    async merge_step(g) {
      const s = g.pos.state, resume = s.merge.in_progress && typeof s.plans.latest === 'string' && s.plans.latest !== '', plansDir = resume ? s.plans.latest : s.plans.dir
      if (!resume) { await pipeline('collect --state ' + q(ctx.state) + ' --out ' + q(plansDir), '收拢就绪的计划'); g.cp.idempotency[idemKey(s.plan_run, 'collect', plansDir)] = plansDir; g.dirty = true }
      const handleRefused = async (refused) => {
        const refusedFile = (await readPosition()).state.merge.refused
        if (refusedFile) { await countRefusal(g, refusedFile, refused.line, s.merge.batch); return { event: 'next' } }
        await countRefusal(g, null, refused.line, s.merge.batch)
        for (const item of new Set(refused.cases.map((r) => String(r.item)))) {
          const words = refused.cases.filter((r) => String(r.item) === item).map((r) => r.words).join('；')
          await pipeline('retry --state ' + q(ctx.state) + ' --case ' + q(item) + ' --note ' + q(safe('Hub plan-run refusal: ' + words)), '退回 ' + item)
        }
        return { event: 'next' }
      }
      // A compile of more cases than one batch holds is merged and verified a batch at a time: the position names the batch the round is at, and the
      // merge tool opens that batch's own plan run and merge run. The next batch is merged when the device returns of this one are here.
      const refused = await mergeSegmented(g, s, plansDir, s.merge.dir, s.merge.batch)
      if (refused === null) return { event: 'next' }
      return handleRefused(refused)
    },
    async wait_returns(g) {
      const s = g.pos.state
      const waited = await waitReturns(s), unsentOnly = Number(waited?.outcomes?.not_dispatched ?? 0) > 0 && !Number(waited?.outcomes?.effective ?? 0)
      g.lastUnsent = unsentOnly ? waited : null
      if (!unsentOnly) {
        // One device round is counted for all the batches of a compile, when the last of them comes back.
        const closes = !s.returns.batches || s.returns.batches.back + 1 >= s.returns.batches.all
        if (closes && ++g.cp.verified > s.limits.device_rounds + s.limits.volumes) { g.dirty = true; await saveCheckpoint(g.cp); throw failure(WORD.unavailable, '测试执行已经做了 ' + (g.cp.verified - 1) + ' 次，超过了每条测试用例最多 ' + s.limits.device_rounds + ' 轮，再加交付用的测试执行最多 ' + s.limits.volumes + ' 次', '请维护者看一眼状态文件（' + ctx.state + '）；' + again) }
        g.cp.idempotency[idemKey(s.merge.run, 'returns', s.returns.dir)] = 'effective'; g.dirty = true
      }
      return { event: 'next' }
    },
    async residue_check(g) {
      phase('测试执行')
      const s = g.pos.state, rc = s.residue_checks
      for (const chk of pendingResidueChecks(g, s)) {
        const key = idemKey(s.merge.run ?? s.plan_run, 'residue_check', chk.device + ':' + chk.line)
        const ran = await runTransient(nodeCmd('device-read.ts') + ' ' + HUB + ' --booking ' + q(rc.booking) + ' --device ' + q(chk.device) + ' --line ' + q(chk.line) + ' --out ' + q(chk.out) + (rc.bed ? ' --bed ' + q(rc.bed) : '') + (rc.inventory ? ' --inventory ' + q(rc.inventory) : '') + ' ' + ONE(), '只读检查设备残留 ' + chk.device)
        if ([EX.USAGE, EX.NOPERM, EX.CONFIG].includes(ran.code)) throw toolStop(ran, 'device-read.ts', again)
        const res = lastJson(ran.output)
        g.cp.idempotency[key] = res?.read ? String(res.file ?? chk.out) : 'unread:' + String(res?.why ?? clip(firstLine(ran.output), 120))
        g.dirty = true; log('设备残留检查（' + chk.device + '）：' + g.cp.idempotency[key])
      }
      return { event: 'next' }
    },
    async handle_unsent(g) {
      phase('测试执行')
      const s = g.pos.state, raw = s.returns.unsent_facts ?? g.lastUnsent?.missing_facts ?? []
      // The Hub lists a refused job for every submission of the plans and each lists its facts, so a fact it said again for another submission is told once.
      const facts = raw.map((r) => (typeof r === 'string' ? { fact: r, next_action: '' } : { fact: String(r?.fact ?? ''), next_action: String(r?.next_action ?? '') })).filter((r, n, all) => r.fact !== '' && all.findIndex((o) => o.fact === r.fact && o.next_action === r.next_action) === n)
      // Decision 219: nothing is resubmitted by itself. Every reason the Hub gives for not sending a dispatch needs someone to act or time to pass, and
      // whether to send the plans again was once decided from the wording of those reasons. The flow stops with them; starting it again is how the
      // member says the reason is handled, and that start resubmits the plans once (relaunch_resubmit).
      const factText = facts.map((f) => f.fact).join('；'), nextHint = facts.map((f) => f.next_action).filter(Boolean).join('；')
      // A start again resubmits the plans once (relaunch_resubmit): a stop after that says so, so that starting again is not taken for something not tried yet.
      const relaunched = g.cp.relaunch_resubmits[s.merge.run] !== undefined, tried = relaunched ? '重新启动后已原样重新提交 1 次仍未发到设备' : ''
      g.cp.stopped_unsent[s.merge.run] = s.returns.dir; g.dirty = false; await saveCheckpoint(g.cp)
      throw failure(WORD.unavailable, '这次测试执行没有发到设备' + (factText ? '（' + clip(factText, 600) + '）' : '') + residueSummary(g, s), (nextHint ? (relaunched ? tried + '；' : '') + '按这些原因处理（' + clip(nextHint, 300) + '），处理好后' : tried ? tried + '，请检查原因后' : '按这些原因处理后') + again + '；这次不算一轮测试执行，也不返工')
    },
    async relaunch_resubmit(g) {
      phase('测试执行')
      const s = g.pos.state, run = s.merge.run
      // Recorded and saved before the plans go out: this launch sends the plans of this returns directory at most once. A submission that failed is no resubmission, so it is not kept and the next launch
      // sends the plans (if that cannot be saved either, the failure of the submission is still the one reported).
      g.cp.relaunch_resubmits[run] = s.returns.dir; g.dirty = false; await saveCheckpoint(g.cp)
      try { await resubmitPlans(s, '重新启动后原样重新提交计划 ' + run) }
      catch (error) { delete g.cp.relaunch_resubmits[run]; await saveCheckpoint(g.cp).catch(() => {}); throw error }
      log('上次停在没有发到设备的测试执行上，这次重新启动：已原样重新提交 1 次（' + run + '），再读回传'); return { event: 'next' }
    },
    async analyze_and_rework(g) {
      const s = g.pos.state, todo = s.returns.rows.filter((r) => r.output && !s.notes.have.includes(r.index)), written = todo.length ? await analyze(g, s, todo) : 0
      if (g.dirty) { await saveCheckpoint(g.cp); g.dirty = false }
      await pipeline('rework --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --returns ' + q(s.returns.done) + (s.notes.have.length + written > 0 ? ' --notes ' + q(s.notes.dir) : ''), '返工', s.judge)
      return { event: 'next' }
    },
    async deliver(g) {
      const s = g.pos.state
      const empty = s.counts.ready === 0 && s.merge_runs.length === 0
      if (empty && !ctx.part) return { terminal: await nothingDelivered(g.pos) }
      const result = empty ? null : await deliver(g.pos)
      if (result) {
        g.cp.idempotency[idemKey('compile', 'deliver', s.delivery.dir)] = 'done'; g.cp.node = 'deliver'; g.dirty = false; await saveCheckpoint(g.cp)
      }
      if (!ctx.part) return { terminal: result }
      await pipeline('finish-scope --state ' + q(ctx.state) + ' --open ' + q(root.open) + (empty ? '' : ' --out ' + q(s.delivery.dir) + ' --result ' + q(result.receipt)), '登记编译范围的交付')
      g.cpSynced = false; g.dirty = false; g.lastMark = ''; g.lastUnsent = null
      return { event: 'next' }
    },
  }
  return runStateGraph({
    initialNode: 'load_position', state, nodes, edges: EDGES,
    onTransition: async (g, _from, _ev, to) => { if (to) g.cp.node = to; if (g.dirty && g.pos?.opened?.exists) { await saveCheckpoint(g.cp); g.dirty = false } },
  })
}

let outcome
try { root = parameters(); ctx = root; await startRound(); outcome = await compile() }
catch (error) { outcome = error instanceof Stop ? error.result : { status: 'stopped', reason: WORD.unavailable + '：' + sentence(String(error?.message ?? error)) + sentence(again) } }
const done = ctx?.part?.complete ? ctx.part.total : (ctx?.part?.number ?? 1) - 1
if (outcome.status !== 'done' && done > 0) outcome = { ...outcome, completed_scopes: done, partial_delivery: SCHEDULE }
try { return await endRound(outcome) }
catch (error) { return error instanceof Stop ? error.result : { status: 'stopped', reason: WORD.unavailable + '：' + sentence(saidBy(error)) + sentence(again) } }
