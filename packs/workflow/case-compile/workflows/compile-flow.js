export const meta = {
  name: 'compile-flow',
  description: '把一份脑图编成自动化用例 Excel 并上机验证到交付：开运行、用例重组和脚本编写（子代理）、脚本合并、上机验证、失败分析与返工、组交付目录，最后返回一份结果（done、needs_decision 或 stopped）',
  whenToUse: 'case-compile：写好 scope.md 且已有 test-bed 预订后启动一次（只需给 subject 和可选用例范围；model 默认沿用 Circle 当前会话模型，其余由工具自动推导）；返回 needs_decision 时问使用者，带着答复再启动一次；返回 stopped 照它的下一步办',
  phases: [{ title: '开运行' }, { title: '重组' }, { title: '编写' }, { title: '审计' }, { title: '合并' }, { title: '上机' }, { title: '失败分析' }, { title: '交付' }],
  commands: [
    'node */tools/open-compile.ts *',
    'node */tools/download-run.ts *',
    'node */tools/pipeline.ts position *',
    'node */tools/pipeline.ts finish-scope *',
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
    'node */tools/pipeline.ts note *',
    'node */tools/pipeline.ts stop *',
    'node */tools/open-merge.ts *',
    'node */tools/download-returns.ts *',
    'node */tools/submit-plans.ts *',
    'node */tools/device-read.ts *',
    'node */tools/task-brief.ts *',
    'node */tools/assemble-delivery.ts *',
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
const REFUSALS_MAX = 2, ANALYSIS_TRIES = 2, GRAPH_STEPS_MAX = 256, RECOMPOSE_DIR = 'recompose-run', PLAN_DIR = 'plan-run'
const WORD = { invalid: '参数无效', missing: '不存在', denied: '无权限', occupied: '已被占用', unavailable: '暂时不可用' }
const CATEGORY_PREFIX = /^(参数无效|无权限|不存在|已被占用|暂时不可用)：/u
const RETRY_NOTE = '自动重做这一条：上一次停下的原因见任务文件里“停下前最后一次没有通过”'
const PLUMB_NOT_READY = /Plumb 判定服务没有就绪|问不到 Plumb 状态/
const HAND_BACK = '交回 judged、cause、remedy、evidence。本轮 index.json 若列出本条的 execution_evidence（命令及答复）或 reply_evidence（回显截断，只能证明答复），可选符合判断的一段填入 evidence。也可填 {source, first_line, last_line}，source 照抄本条 log 或 sessions 路径，按 LF 从 1 起选连续行，含首尾。也可连续复制一段原话。仅在有依据时填 defect_candidate 或 author_conflict。attribution 只填列出的代码，拿不准就不填。'
const again = '再启动 compile-flow（参数不变），它从状态接着做'
// What the delivery tool says when the generator that checked the compile's plans is not the one installed now: it names the step that can succeed.
const VERSION_MISMATCH = /自动化用例 Excel 的生成工具与脚本编写所用的工具版本不符/
const DELIVERY_NEXT = '逐条补齐后' + again + '；交付会写进新的目录，已写出的这个目录不代表收尾完成，测试环境的预订也还没有释放'

const given = args ?? {}
class Stop extends Error { constructor(result) { super(result.reason ?? result.question ?? 'stop'); this.result = result } }
const sentence = (t) => String(t).trim().replace(/[。．.!！;；]+$/u, '') + '。'
// A stop says its fact and then its next step; a next step of null is for a fact that already carries the step that can succeed.
const tail = (next) => (next === null ? '' : sentence(next))
const failure = (word, fact, next, between = '') => new Stop({ status: 'stopped', reason: word + '：' + sentence(fact) + between + tail(next) })
const clip = (t, n) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
const saidBy = (error) => String(error !== null && typeof error === 'object' && typeof error.message === 'string' ? error.message : error).split('\n')[0].trim()
// The subagent types of this flow are `<skill>:<agent>`: the skill before the colon is what a Circle must have installed.
const missingAgent = (type, label, said) => failure(WORD.missing, '这台 Circle 派不出子代理 ' + type + '（' + label + '）：' + clip(said, 200), '这个子代理由技能 ' + String(type).split(':')[0] + ' 提供：Hub 上安装这个技能以后（发布依赖它的工作流时 Hub 会一并安装），Circle 连上 Hub 会自己把它装到本机；装好后' + again)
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
  if (given.max_items !== undefined && (!Number.isSafeInteger(given.max_items) || given.max_items < 1)) throw failure(WORD.invalid, 'args.max_items 收到 ' + String(given.max_items), '写正整数或省略')
  const width = given.width, retryDelay = given.retry_delay_seconds === undefined ? 0 : given.retry_delay_seconds
  if (width !== undefined && (!Number.isSafeInteger(width) || width < 1 || width > 20)) throw failure(WORD.invalid, 'args.width 收到 ' + String(width) + '，允许 1 到 20 的整数', null)
  if (!Number.isSafeInteger(retryDelay) || retryDelay < 0 || retryDelay > 300) throw failure(WORD.invalid, 'args.retry_delay_seconds 收到 ' + String(retryDelay) + '，允许 0 到 300 的整数', null)
  const duration = given.agent_timeout_seconds ?? 1800
  if (!Number.isSafeInteger(duration) || duration < 1 || duration > 86400) throw failure(WORD.invalid, 'args.agent_timeout_seconds 收到 ' + String(duration) + '，允许 1 到 86400 的整数', again)
  const retries = given.retry_models ?? []
  if (!Array.isArray(retries) || retries.length > 5) throw failure(WORD.invalid, 'args.retry_models 收到 ' + String(retries) + '，允许最多 5 个模型名的数组', again)
  for (const [i, name] of retries.entries()) {
    if (typeof name !== 'string' || !name.trim() || name !== name.trim() || /[\r\n]/.test(name)) throw failure(WORD.invalid, 'args.retry_models[' + i + '] 收到 ' + String(name) + '，允许非空单行模型名', again)
  }
  const stop = given.stop === true || given.stop === 'yes' || given.stop === 'true'
  const skill = normalizePath(text('skill', true, true)), judge = text('judge') ?? 'plumb', answer = text('answer')
  if (!['plumb', 'jev', 'model'].includes(judge)) throw failure(WORD.invalid, 'args.judge 只能写 plumb、jev 或 model', '改写这个参数后再启动 compile-flow')
  if (answer !== undefined && !['wait', 'jev', 'model'].includes(answer)) throw failure(WORD.invalid, 'args.answer 收到 ' + clip(String(answer), 40) + '，可用的只有 wait、jev、model', '改成其中一个，或去掉 args.answer 后再启动 compile-flow')
  const autoid = text('autoid'), scope = text('scope'), exclude = text('exclude')
  if (autoid !== undefined && (scope !== undefined || exclude !== undefined)) throw failure(WORD.invalid, 'args.autoid 只编译单条用例，不能和 args.scope 或 args.exclude 一起写', '删掉冲突的参数后再启动 compile-flow')
  return {
    agentLimit: duration * 1000, retries, width, retryDelay, maxItems: given.max_items, skill, recompose: normalizePath(text('recompose', false, true) ?? skill.replace(/[^/]+\/?$/, 'recompose')), state: text('state') ?? 'pipeline.json', open: text('open') ?? 'open-compile.json',
    subject: text('subject', !stop), product: text('product'), build: text('build'), booking: text('booking'), model: text('model') ?? 'circle-session',
    version: text('version'), autoid, scope, exclude, spec: text('spec'), contract: text('contract'), inventory: text('inventory'), profile: text('profile'),
    recomposeRun: text('recompose_run'), recomposeRecord: text('recompose_record'),
    bookingAcquired: given.booking_acquired === true, keepBooking: given.keep_booking === true, releaseBooking: given.release_booking === true, stop,
    judge: answer === 'jev' || answer === 'model' ? answer : judge, answer,
  }
}
let ctx, root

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
async function pipeline(words, label, judge) {
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + words + (judge === undefined ? '' : ' ' + services(judge)), label)
  const value = lastJson(ran.output)
  if (ran.code !== EX.OK || value === null) throw toolStop(ran, 'pipeline.ts ' + words.split(' ')[0], again)
  return value
}
async function readPosition() {
  const value = await pipeline('position --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR), '读状态')
  if (value.schema !== 'compile-position@1') throw failure(WORD.unavailable, 'pipeline.ts position 的答复不是 compile-position@1', again)
  const part = value.schedule
  ctx = part ? { ...root, part, state: part.state, open: part.open, keepBooking: root.keepBooking || part.number < part.total } : root
  return value
}

const emptyCheckpoint = () => ({ schema: 'compile-checkpoint@1', node: 'load_position', idempotency: {}, refusals: 0, verified: 0, counted_refusals: [], relaunch_resubmits: {}, stopped_unsent: {} })
function normalizeCheckpoint(raw) {
  if (!raw || typeof raw !== 'object' || raw.schema !== 'compile-checkpoint@1') return null
  const cp = emptyCheckpoint()
  if (typeof raw.node === 'string') cp.node = raw.node
  if (typeof raw.refusals === 'number') cp.refusals = raw.refusals
  if (typeof raw.verified === 'number') cp.verified = raw.verified
  if (Array.isArray(raw.counted_refusals)) cp.counted_refusals = [...raw.counted_refusals]
  for (const k of ['idempotency', 'relaunch_resubmits', 'stopped_unsent']) if (raw[k] && typeof raw[k] === 'object') cp[k] = { ...raw[k] }
  return cp
}
const saveCheckpoint = (cp) => pipeline('checkpoint --state ' + q(ctx.state) + ' --result ' + base64(JSON.stringify(cp)), '写检查点')

async function runStateGraph({ initialNode, state, nodes, edges, onTransition, maxSteps = GRAPH_STEPS_MAX }) {
  let node = initialNode, limit = maxSteps
  for (let steps = 0; steps < limit; steps++) {
    const handler = nodes[node]
    if (typeof handler !== 'function') throw failure(WORD.unavailable, '工作流状态图缺少节点 ' + node, again)
    const out = await handler(state)
    // Each extra batch visits merge and wait separately, each preceded by load and route, in each allowed device round.
    const s = state.pos?.state
    if (state.pos?.schedule) limit = Math.max(limit, maxSteps * state.pos.schedule.total)
    if (s?.batches?.length) limit = Math.max(limit, maxSteps + 6 * (s.batches.length - 1) * (s.limits.device_rounds + s.limits.volumes))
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

async function writeLoop(judge) {
  phase('编写')
  const stateArg = '--state ' + q(ctx.state), run = (words, label) => pipeline(words, label, judge), running = new Map()
  // When a call is refused or retries are exhausted, stop assigning work. Finish recording the calls already
  // in flight so a restart only needs the outstanding assignments.
  const composed = new Set(), delayed = new Map(), settled = new Set()
  let savedDuringDelay = false, retryPause = 0
  const writer = (action) => action.subagent_type === 'case-compile:compile-writer'
  const reassign = (actions) => {
    const cases = actions.filter(writer).map(action => action.label.split(' ')[1])
    return cases.length ? ' --case ' + q(safe(cases.join(','))) : ''
  }
  const launch = (action, retry = 0, draft) => {
    if (retry) log(action.label + ' 没有交回结果，使用 ' + ctx.retries[retry - 1] + ' 重试')
    const prompt = action.description + (draft ? '\n本轮尚未记录这条用例的编写结果。读完任务文件后，请读草稿副本 ' + draft + '，自行核对命令和断言，再写回原目标并自检。' : '')
    running.set(action.label, agent(prompt, { maxDurationMs: ctx.agentLimit, ...(retry > 0 ? { model: ctx.retries[retry - 1] } : {}), agentType: action.subagent_type, label: action.label, phase: action.label.split(' ')[0] }).then((v) => {
      settled.add(action)
      const byItself = v !== null && v !== undefined
      if (byItself && action.subagent_type === 'case-compile:compile-recomposer') composed.add(action)
      return { action, byItself, retry }
    }, (error) => {
      settled.add(action)
      return { action, byItself: false, refused: saidBy(error) }
    }))
  }
  let interrupted, unmade
  const start = (step, afterPause = false) => {
    if (!interrupted && !unmade && (!delayed.size || afterPause)) {
      for (const action of step.actions ?? []) {
        if (running.has(action.label) || (afterPause && !step.running.includes(action.label))) continue
        const pending = delayed.get(action.label)
        const same = pending && pending.action.description === action.description && pending.action.subagent_type === action.subagent_type
        launch(action, same ? pending.retry : 0, step.drafts?.[action.label])
      }
    }
    return step
  }
  let step = start(await run('resume ' + stateArg + ' --case all', 'resume')), broken = 0
  for (let pauses = 0; ; ) {
    // All writes to the pipeline stay serial. Once a sibling has been saved, a slow agent
    // can keep working during the retry delay. Drain results that arrived during the wait
    // before assigning any work from a fresh reading, without charging the delay twice.
    if (delayed.size && !interrupted && !unmade && !settled.size && (!retryPause || !running.size || savedDuringDelay)) {
      const current = await run('resume ' + stateArg + reassign([...delayed.values()].map(row => row.action)) + (retryPause ? ' --pause ' + retryPause : ''), 'resume')
      retryPause = 0
      if (settled.size) continue
      step = start(current, true)
      delayed.clear()
      savedDuringDelay = false
      continue
    }
    if (running.size) {
      const { action, byItself, refused, retry } = await Promise.race([...running.values()])
      settled.delete(action)
      const label = action.label
      if (refused !== undefined) { unmade ??= { action, refused }; running.delete(label); continue }
      if (!byItself) {
        if (interrupted || unmade) { running.delete(label); continue }
        // Only an explicit same-endpoint model list can change the model of a failed assignment.
        if (retry < ctx.retries.length) {
          if (ctx.retryDelay || writer(action)) {
            running.delete(label)
            delayed.set(label, { action, retry: retry + 1 })
            retryPause = ctx.retryDelay
          }
          else launch(action, retry + 1)
          continue
        }
        // Preserve the pending assignment. Another launch resumes this scope without spending a case attempt on a service failure.
        if (ctx.part || retry) interrupted = '子代理没有跑成（模型服务出错，或被停下），没有一条用例为此耗次数'
        else if (++broken >= 6) interrupted = '子代理连续 ' + broken + ' 次没有跑成（模型服务出错，或被停下），没有一条用例为此耗次数'
        if (interrupted) { running.delete(label); continue }
        running.delete(label)
        step = start(await run('resume ' + stateArg + reassign([action]) + ' --pause ' + Math.min(60 * broken, 300), label + ' 没有跑成，稍后再派'))
        continue
      }
      // Snapshot only normal completions already observed. Never wait for another agent or consume a label twice.
      broken = 0
      const finished = composed.has(action) ? [...composed] : [action]
      for (const [i, done] of finished.entries()) {
        composed.delete(done); settled.delete(done); running.delete(done.label)
        step = start(await run('next ' + stateArg + ' --finished ' + q(done.label) + (i + 1 < finished.length ? ' --defer yes' : ''), '处理 ' + done.label + ' 的结果'))
      }
      if (delayed.size) savedDuringDelay = true
      pauses = 0; continue
    }
    if (interrupted || unmade) break
    const waiting = (step.waiting ?? []).length
    if ((!waiting && !(step.running ?? []).length) || ++pauses > 40) break
    step = start(await run('resume ' + stateArg + (waiting ? ' --pause 60' : ''), waiting ? '等服务恢复' : 'resume'))
  }
  if (unmade) throw missingAgent(unmade.action.subagent_type, unmade.action.label, unmade.refused)
  const { actions, ...result } = step
  log(interrupted ?? '编写循环结束：就绪 ' + result.ready.length + ' 条，停下 ' + result.stopped.length + ' 条')
  if (interrupted) throw failure(WORD.unavailable, interrupted, '服务恢复后' + again)
  if (!result.all_done) {
    const reasons = (result.waiting ?? []).map((r) => r.label + '：' + clip(String(r.reason), 160)).join('；')
    throw failure(WORD.unavailable, (result.waiting ?? []).length + ' 条用例的关口在等服务恢复，等了一阵仍没有好（' + reasons + '）', '稍后' + again)
  }
  return result
}

async function openCompile() {
  phase('开运行')
  const judge = ctx.judge
  const flags = (list) => list.filter(([, v]) => v !== undefined).map(([k, v]) => '--' + k + ' ' + q(v))
  const headOpt = flags([['product', ctx.product], ['build', ctx.build], ['booking', ctx.booking]])
  const tailOpt = flags([['version', ctx.version], ['autoid', ctx.autoid], ['scope', ctx.scope], ['exclude', ctx.exclude], ['spec', ctx.spec], ['contract', ctx.contract], ['inventory', ctx.inventory], ['profile', ctx.profile]])
  const words = [
    HUB, ...(judge === 'plumb' ? ['--plumb %PLUMB_URL%'] : []), '--subject ' + q(ctx.subject), ...headOpt,
    ...(ctx.bookingAcquired ? ['--booking-acquired yes'] : []), '--out ' + q(ctx.open), ...tailOpt,
    ...(ctx.autoid || ctx.recomposeRun ? [] : ['--schedule ' + q(root.open), ...(ctx.maxItems ? ['--max-items ' + q(ctx.maxItems)] : [])]),
    ...(ctx.recomposeRun !== undefined && ctx.recomposeRecord !== undefined ? ['--recompose-run ' + q(ctx.recomposeRun), '--recompose-record ' + q(ctx.recomposeRecord)] : []),
    ...(judge === 'plumb' ? [] : ['--judge ' + judge]),
  ]
  const command = nodeCmd('open-compile.ts') + ' ' + words.join(' ') + ' ' + THREE()
  let ran = await sh(command, '开运行')
  // The Hub reads the manuals and the command tree of a build it has not read yet, which takes minutes. The tool waits for it within a budget of its own (below what one command may take) and, when that is not enough, opens nothing,
  // writes nothing and says so: the reading goes on at the Hub, so the same command asked again joins it. That is no refusal, so what this launch took for itself (the booking) stays where it is until the waits are used up.
  for (let waits = 1; waits < OPEN_WAITS && ran.code === EX.TEMPFAIL && lastJson(ran.output)?.schema === 'open-compile-wait@1'; waits++) {
    log('Hub 还在读取这个构建的资料（手册、命令树），这次等了 ' + lastJson(ran.output).waited_seconds + ' 秒还没有读完；读取在 Hub 上继续，再开一次运行（第 ' + (waits + 1) + '/' + OPEN_WAITS + ' 次）')
    ran = await sh(command, '开运行：等 Hub 读完资料')
  }
  const line = firstLine(ran.output), dec = lastJson(ran.output)
  if (ran.code === EX.OK && line.startsWith('就绪：')) { log(line); return }
  if (ran.code !== EX.OK && dec?.schema === 'open-compile-decision@1') {
    throw new Stop({ status: 'needs_decision', question: dec.question, options: dec.options, pass_back: dec.pass_back })
  }
  // Plumb not ready requires a user choice; returning needs_decision leaves no open-compile.json so re-entry re-runs cleanly.
  if (judge === 'plumb' && ran.code !== EX.OK && line !== '' && line.split('；另：').every((p) => PLUMB_NOT_READY.test(p))) {
    throw new Stop({
      status: 'needs_decision', question: 'Plumb 判定服务现在没有就绪，这次编译还没有开始（工具的原话：' + clip(line, 500) + '）。这次怎么办？',
      options: [
        { answer: 'wait', label: '等 Plumb 就绪后再试：判断方式仍是 Plumb' },
        { answer: 'jev', label: '这次改用 Jev 判断：原始用例的步骤、写出的命令和手册片段会发到 TypeSafe，Jev 的回答只作参考，未经确认' },
        { answer: 'model', label: '这次不经 Plumb，改用通用大模型判断：命令核验只做命令树的程序核对，场景保真由独立盲审判断，独立性比 Plumb 弱' },
      ],
      pass_back: '把使用者的选择写成 answer（wait、jev 或 model），其余参数不变，再启动 compile-flow',
    })
  }
  // This launch did not get to open its compile: no run hangs under its booking and there is nothing to go on with, so a booking it took itself is released,
  // and the next step says that a new one is needed. A stop that leaves the booking where it is says what became of it all the same.
  const closed = !ctx.part && ctx.bookingAcquired && ctx.booking !== undefined && !ctx.keepBooking ? await settleBookings('not_opened') : null
  if (closed === null) throw toolStop(ran, 'open-compile.ts', '处理这一行说的问题后' + again)
  throw toolStop(ran, 'open-compile.ts', closed.environment_released === true ? REBOOK_NEXT : '处理这一行说的问题后' + again, closed.lines.join(''))
}

async function mergeSegmented(g, s, plansDir, outDir = s.merge.dir, batchNo = undefined) {
  phase('合并')
  const cmd = nodeCmd('open-merge.ts') + ' ' + HUB + ' --open ' + q(s.open) + ' --plans ' + q(plansDir) + ' --model ' + q(ctx.model) + ' --out ' + q(outDir) + (batchNo !== undefined ? ' --batch ' + batchNo : '') + ' ' + ONE()
  for (let step = 1; step <= MERGE_STEPS_MAX; step++) {
    const ran = await runTransient(cmd, '合并（第 ' + step + ' 步）'), op = lastJson(ran.output), line = firstLine(ran.output)
    if (ran.code === EX.OK) {
      if (op && op.done === false) {
        const meta = op.metadata && typeof op.metadata === 'object' ? op.metadata : {}, stepName = String(meta.step ?? step)
        g.cp.idempotency[idemKey(s.plan_run, 'open_merge', outDir + ':' + stepName)] = String(meta.merge_run ?? stepName)
        g.dirty = true; log('合并进度：' + stepName + (meta.next_step ? ' → ' + meta.next_step : '')); continue
      }
      if ((op && op.done === true && op.response) || line.startsWith('合并通过：')) {
        const res = op?.response ?? op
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
  phase('上机')
  for (let slice = 1, unavailable = 0; slice <= WAIT_SLICES; slice++) {
    const ran = await sh(nodeCmd('download-returns.ts') + ' ' + HUB + ' --run ' + q(run) + ' --out ' + q(outDir) + ' --wait ' + WAIT_SLICE + ' ' + ONE(), '等上机结果（第 ' + slice + ' 段）')
    const op = lastJson(ran.output), line = firstLine(ran.output)
    if (ran.code === EX.OK && op) return op.done === true && op.response && typeof op.response === 'object' ? op.response : op
    const fatal = ran.rejected || ran.timedOut || [EX.USAGE, EX.DATAERR, EX.NOPERM, EX.CONFIG, EX.SOFTWARE].includes(ran.code)
    const sliceIncomplete = ran.code === EX.TEMPFAIL || (!fatal && ((op && op.done === false) || line === '' || /还没有结束/.test(line)))
    if (ran.code === EX.UNAVAILABLE && !(op && op.done === false && /还没有结束/.test(String(op.error?.message ?? line)))) {
      if (++unavailable > 2) throw toolStop(ran, 'download-returns.ts', again)
    } else if (!sliceIncomplete) throw toolStop(ran, 'download-returns.ts', again)
    else unavailable = 0
    log('上机验证还没有结束，接着等（第 ' + slice + ' 段）')
  }
  throw failure(WORD.unavailable, '上机验证等了 ' + Math.round((WAIT_SLICES * WAIT_SLICE) / 60) + ' 分钟还没有结束，设备输出尚未保存', again + '，接着等这一轮')
}

// The plans of the merge go to the Hub once more as they are; the merge tool does not run again. The Hub sends a submission it accepts to the devices once, and one it did not send it tries again.
const resubmittable = (s) => typeof s.plans.latest === 'string' && s.plans.latest !== ''
const resubmitPlans = (s, run, label) => sh(nodeCmd('submit-plans.ts') + ' ' + HUB + ' --run ' + q(run) + ' --model ' + q(ctx.model) + ' --plans ' + q(s.plans.latest) + ' --timeout-sec ' + MERGE_SUBMIT_WAIT + ' ' + ONE(), label)

const ANALYSIS = {
  type: 'object', additionalProperties: false,
  properties: {
    judged: { type: 'string', description: 'The conclusion for this case and its cause, in one or two sentences, as the model judgment it is (not confirmed). Use the conclusion words the task file names.' },
    // readNotes drops CR and trims. One non-space alone, or two ends with at most 198 characters between them.
    // Keeping the last non-space explicit avoids rescanning long trailing whitespace. The note also checks UTF-16 length.
    cause: { type: 'string', pattern: /^\s*\S(?:(?:\r*[^\r\n]){0,198}\r*\S)?\s*$/.source, description: 'One line, at most 200 characters, without line breaks: how the device answered and where that differs from the expectation.' },
    remedy: { type: 'string', description: 'What happens next and who does it. When the manual or an example supports a hypothesis that has not been tried yet, name it here.' },
    evidence: {
      // Circle coerces scalar arguments. A boolean cannot stand for a passage.
      not: { enum: [false, true, null] },
      anyOf: [
        {
          type: 'object', additionalProperties: false, required: ['source', 'first_line', 'last_line'],
          properties: {
            source: { type: 'string', minLength: 1, description: 'The exact log or session path from this case in the current returns index.json.' },
            first_line: { type: 'integer', minimum: 1, description: 'First line of the passage, starting at 1.' },
            last_line: { type: 'integer', minimum: 1, description: 'Last line of the passage, inclusive.' },
          },
        },
        { type: 'string', minLength: 1, description: 'One contiguous passage copied verbatim from this case’s log or a single device session in this round.' },
      ],
    },
    attribution: { type: 'string', description: 'Optional. The registered code of the cause. Leave it out when unsure.' },
    defect_candidate: { type: 'object', additionalProperties: false, description: 'Optional, only when the device itself is suspected and the task file allows it.', properties: { repro: { type: 'string' }, expected: { type: 'string', description: 'Copied verbatim from the original case.' }, actual: { type: 'string', description: 'Copied verbatim from the device output.' } }, required: ['repro', 'expected', 'actual'] },
    author_conflict: { type: 'object', additionalProperties: false, description: 'Optional, only when the original case and the manual of the same build contradict each other.', properties: { author: { type: 'string', description: 'Copied verbatim from the original case.' }, manual: { type: 'string', description: 'Copied verbatim from the manual.' }, reference: { type: 'string', description: 'The manual reference line of the downloaded files.' } }, required: ['author', 'manual', 'reference'] },
  },
  required: ['judged', 'cause', 'remedy', 'evidence'],
}
// The codes come from the position (pipeline.ts reads them from the generated vocabulary): the hand-back takes one of them and nothing else, so
// a cause written in other words is refused where the model writes it and not after the analysis is done.
const analysisSchema = (codes, choices) => {
  const properties = { ...ANALYSIS.properties }
  if (Array.isArray(codes) && codes.length) {
    properties.attribution = { type: 'string', enum: codes.map((c) => c.code), description: 'Optional. The registered code of the cause: ' + codes.map((c) => c.code + ' (' + c.label + ')').join(', ') + '. Leave it out when unsure.' }
  }
  if (choices) {
    const lines = ANALYSIS.properties.evidence.anyOf[0], fields = lines.properties
    const maximum = Math.max(...choices.map(c => c.lines))
    properties.evidence = { ...lines, properties: {
      source: { ...fields.source, enum: choices.map(c => c.source) },
      first_line: { ...fields.first_line, maximum },
      last_line: { ...fields.last_line, maximum },
    } }
  }
  return { ...ANALYSIS, properties }
}

// Only the note tool can offer verified files. A previous client or a different refusal leaves the normal hand-back intact.
function evidenceChoices(ran, row) {
  if (ran.code !== EX.DATAERR || ran.rejected || ran.timedOut) return
  const value = lastJson(ran.output)
  if (value?.path !== '/evidence' || value.autoid !== row.autoid || value.index !== row.index || value.round !== row.prior.length + 1) return
  const sources = value.sources
  if (!Array.isArray(sources) || !sources.length) return
  const seen = new Set()
  for (const choice of sources) {
    if (typeof choice?.source !== 'string' || !Number.isSafeInteger(choice.lines) || choice.lines < 1 || seen.has(choice.source)) return
    const file = /^[a-f0-9]{12}\/cases\/([A-Za-z0-9_-]{1,64})\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.exec(choice.source)
    if (!file || file[1] !== row.autoid) return
    if (choice.replies !== undefined && (!Array.isArray(choice.replies) || choice.replies.length > 3 || choice.replies.some(r =>
      !Number.isSafeInteger(r?.first_line) || !Number.isSafeInteger(r.last_line) || r.first_line < 2 ||
      r.last_line < r.first_line || r.last_line > choice.lines))) return
    seen.add(choice.source)
  }
  return sources
}

async function analyze(g, s, rows) {
  phase('失败分析')
  const kept = new Set(), told = new Map(), selections = new Map()
  for (let attempt = 1; attempt <= ANALYSIS_TRIES; attempt++) {
    const todo = rows.filter((r) => !kept.has(r.index) && !g.cp.idempotency[idemKey(s.round_dir, 'note', r.index + ':' + (r.prior.length + 1))])
    if (!todo.length) break
    const tasks = []
    for (const r of todo) {
      const n = r.prior.length + 1
      const hist = n === 1 ? '' : ' --round ' + n + ' --prior-plans ' + q(r.prior.map((p) => p.plans).join(',')) + ' --prior-returns ' + q(r.prior.map((p) => p.returns).join(',')) + (r.prior.every((p) => p.notes) ? ' --prior-notes ' + q(r.prior.map((p) => p.notes).join(',')) : '')
      const dir = r.returns_dir ?? s.returns.done
      const note = '这一轮跑的计划在 cases/' + r.k + '/ready/' + r.index + '.json，这一轮的设备回传在 ' + dir + '（索引 index.json）'
      const made = await sh(nodeCmd('task-brief.ts') + ' --role attribute --case ' + q(r.autoid) + ' --brief ' + q(r.log ? dir + '/' + r.log : dir) + ' --out ' + q(within(s.round_dir, 'analysis/' + r.index + '.json')) + ' --task-file ' + q('tasks/analysis/' + r.k + '-' + n + '-' + attempt + '.md') + ' --run ' + q(s.plan_dir) + ' --item ' + q(r.item_file) + hist + ' --note ' + q(safe(note)), '派失败分析 ' + r.k)
      if (made.code !== EX.OK || firstLine(made.output) === '') throw toolStop(made, 'task-brief.ts', again)
      tasks.push({ row: r, prompt: made.output.trim() })
    }
    let unmade
    const analyzeOne = async ({ row: r, prompt }) => {
      const earlier = told.get(r.index), choices = selections.get(r.index)
      const handBack = choices
        ? '上次的设备引文与原文不符。交回 judged、cause、remedy，evidence 用 {source, first_line, last_line}。在 ' + (r.returns_dir ?? s.returns.done) + ' 里读本条的一个文件，source 选下列相对路径，按换行符 LF 从 1 起选连续行，含首尾两行，所选原文最多 4000 字符。\n' +
          choices.map(c => c.source + '（' + c.lines + ' 行）' + (c.replies?.length ? ' 仅含答复的行段，命令回显截断 ' + c.replies.map(r => r.first_line + '–' + r.last_line).join('、') : '')).join('\n')
        : HAND_BACK + (earlier === undefined ? '' : '\n上一次交回的结论没有被收下：' + earlier + '。请改正后再交回。')
      try { return await agent(prompt + '\n\n' + handBack, { maxDurationMs: ctx.agentLimit, ...(earlier && ctx.retries[attempt - 2] ? { model: ctx.retries[attempt - 2] } : {}), agentType: 'failure-attribution:failure-attributor', label: '失败分析 ' + r.k, phase: '失败分析', schema: analysisSchema(s.attribution_codes, choices) }) } catch (error) { unmade = { label: '失败分析 ' + r.k, refused: saidBy(error) }; return null }
    }
    // Without the option keep the original fan-out. On resume the pipeline's saved width takes precedence.
    const width = ctx.width === undefined ? tasks.length : s.width ?? ctx.width, answers = []
    let next = 0
    await Promise.all(tasks.slice(0, width).map(async () => {
      while (!unmade && next < tasks.length) {
        const index = next++
        answers[index] = await analyzeOne(tasks[index])
      }
    }))
    for (const [index, answer] of answers.entries()) {
      const r = tasks[index].row
      if (answer === null || typeof answer !== 'object') { told.set(r.index, '没有收到结构化的结论'); continue }
      const ran = await sh(nodeCmd('pipeline.ts') + ' note --dir ' + q(s.notes.dir) + ' --autoid ' + q(r.autoid) + ' --index ' + q(r.index) + ' --round ' + (r.prior.length + 1) + ' --returns ' + q(r.returns_dir ?? s.returns.done) + ' --result ' + base64(JSON.stringify(answer)), '记下失败分析 ' + r.k)
      if (ran.code === EX.OK) { kept.add(r.index); g.cp.idempotency[idemKey(s.round_dir, 'note', r.index + ':' + (r.prior.length + 1))] = r.autoid; g.dirty = true }
      else {
        if (attempt === 1 && typeof answer.evidence === 'string') selections.set(r.index, evidenceChoices(ran, r))
        told.set(r.index, clip(firstLine(ran.output.split('\n').filter(line => !line.trimStart().startsWith('{')).join('\n')), 600))
      }
    }
    if (unmade) throw missingAgent('failure-attribution:failure-attributor', unmade.label, unmade.refused)
  }
  const left = rows.filter((r) => !kept.has(r.index) && !s.notes.have.includes(r.index)).map((r) => r.k)
  log('失败分析：' + kept.size + ' 条已记下' + (left.length ? '；' + left.join('、') + ' 没有得到可收下的结论，交付说明里只写流水线记下的事实' : ''))
  return kept.size
}

// The open-merge and returns files can have reached disk before the checkpoint. The next batch comes from those files.
const pendingBatch = (s) => s.batches?.find((b) => !b.effective)
const currentMerge = (s) => pendingBatch(s)?.merge_run ?? s.merge.run

// The open record names the booking of the launch that opened the compile. A later launch in the same work folder carries on from that state and may be given
// another booking (the user asked for the case again and the model booked the environment anew): the closing tools settle the booking this launch was given,
// and the one in the record is not touched. A launch given the record's own booking, or none, leaves it to the record, as every launch did. The delivery has
// the record in hand and passes the booking only when it differs; a stop has not, so it passes the booking it was given and the tool compares.
const launchBooking = (recorded) => (ctx.booking !== undefined && ctx.booking !== recorded ? ['--booking ' + q(ctx.booking), ...(ctx.bookingAcquired ? ['--booking-acquired yes'] : [])] : [])

// The end of a launch that delivers nothing: pipeline.ts stop --end releases the bookings that are this compile's own (the one it ran on and the one this launch was given,
// each only when whoever made it was the compile), leaves the user's own, and says in sentences what became of them. When it does not answer, the user is told that
// what became of the booking is not known.
const settleWords = (end) => ['stop --state ' + q(ctx.state), HUB, '--open ' + q(ctx.open), '--end ' + end, ...launchBooking(undefined), ...(ctx.keepBooking ? ['--keep-booking yes'] : end === 'nothing_delivered' && ctx.releaseBooking ? ['--release-booking yes'] : [])]
async function settleBookings(end) {
  const ran = await sh(nodeCmd('pipeline.ts') + ' ' + settleWords(end).join(' ') + ' ' + ONE(), '处理测试环境的预订'), value = lastJson(ran.output)
  if (ran.code === EX.OK && value !== null && Array.isArray(value.lines)) { log(String(value.message ?? '已处理测试环境的预订')); return value }
  const said = clip(firstLine(ran.output) || '处理预订的工具没有给出结果（退出码 ' + ran.code + '）', 300).replace(/[。.]+$/u, '')
  return { lines: ['测试环境的预订是否已释放未知：' + said + '。请再要求释放一次，或请管理员核对。'], environment_released: false, booking: null, bookings: [] }
}
const REBOOK_NEXT = '处理这一行说的问题后，先重新预订测试环境，再启动 compile-flow：booking 写新预订的编号，booking_acquired 写 true，其余参数不变'

async function deliver(pos) {
  phase('交付')
  const s = pos.state, rec = pos.opened?.record
  const allRuns = [...new Set(s.merge_runs)]
  const given = launchBooking(rec?.booking)
  if (given.length) log('这次启动给的预订不是开运行记录里的那份：交付后两份预订都处理，各按它是不是这次编译自己预订的来释放')
  const words = [HUB, '--runs ' + q(allRuns.join(',')), '--recompose ' + q(s.recompose_run), '--state ' + q(ctx.state), ...(s.returns.done ? ['--returns ' + q(s.returns.done)] : []), '--open ' + q(s.open), '--out ' + q(s.delivery.dir), ...given, ...(ctx.keepBooking ? ['--keep-booking yes'] : ctx.releaseBooking ? ['--release-booking yes'] : [])]
  const ran = await sh(nodeCmd('assemble-delivery.ts') + ' ' + words.join(' ') + ' ' + ONE(), '组交付目录'), value = lastJson(ran.output)
  if (value !== null && Array.isArray(value.hints)) {
    if (ran.code === EX.OK && value.hints.length === 0) {
      log(String(value.message ?? '交付目录已组好'))
      return {
        status: 'done', delivery: value.out, ...(ctx.part ? { receipt: value.files?.['delivery.json'] } : {}), reply: value.reply, totals: value.totals, files: Object.keys(value.files ?? {}), cases: value.cases, booking: value.booking, judge: s.judge, reviewed: s.reviewed, excluded: s.excluded,
        ...(Array.isArray(value.bookings) ? { bookings: value.bookings } : {}),
        ...(value.clarification_batch ? { clarification_batch: value.clarification_batch } : {}),
        ...(typeof rec?.estimated_minutes === 'number' ? { estimated_minutes: rec.estimated_minutes } : {}),
        ...(Array.isArray(rec?.batches) ? { batches: rec.batches } : {}),
      }
    }
    const shown = value.hints.slice(0, 5).map((h) => h.autoid + '：' + h.missing).join('；')
    throw new Stop({ status: 'stopped', reason: sentence(WORD.unavailable + '：交付目录还缺 ' + value.hints.length + ' 项（' + clip(shown, 600) + '）') + sentence(DELIVERY_NEXT + (value.hints[0]?.next_action ? '；第一项的下一步：' + value.hints[0].next_action : '')), hints: value.hints, delivery: value.out })
  }
  // The tool's own words say what a launch again does when the compile's tool version is not the installed one: it compiles from the start. They are the whole of the stop.
  throw toolStop(ran, 'assemble-delivery.ts', VERSION_MISMATCH.test(ran.output) ? null : again)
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
  const s = pos.state, n = s.excluded.length, lines = s.excluded.map((r) => '- 原始用例 ' + r.autoid + ' ' + r.title + '：' + r.reason)
  const closed = await settleBookings('nothing_delivered')
  return {
    status: 'done', delivery: null, reply: ['原始脑图共 ' + n + ' 条用例：生成成功 0 条，失败 ' + n + ' 条。', '没有生成成功的用例，没有自动化用例 Excel。', '', '失败的 ' + n + ' 条：', ...lines, ...(closed.lines.length ? ['', ...closed.lines] : [])].join('\n'),
    totals: { cases: n, accepted: 0, failed: 0, unsettled: 0, unrun: n }, files: [], judge: s.judge, reviewed: s.reviewed, excluded: s.excluded,
    ...(closed.booking ? { booking: closed.booking, bookings: closed.bookings } : {}),
  }
}

const refusedTooOften = (w) => failure(WORD.unavailable, 'Hub 一再不接受脚本合并，重交 ' + REFUSALS_MAX + ' 次仍没有判正确（' + clip(String(w), 600) + '）', '这几条的写法要使用者或维护者看过 Hub 的原话后再定；定好后' + again)
const pendingResidueChecks = (g, s) => (s.residue_checks?.checks ?? []).filter((c) => !g.cp.idempotency[idemKey(s.merge.run ?? s.plan_run, 'residue_check', c.device + ':' + c.line)])
const residueSummary = (g, s) => { const k = (s.merge.run ?? s.plan_run) + ':residue_check:', d = Object.entries(g.cp.idempotency).filter(([x]) => x.startsWith(k)).map(([, v]) => String(v)); return d.length ? '；已只读核对设备残留：' + d.join('，') : '' }
const countRefusal = async (g, key, line) => {
  if (key && !g.cp.counted_refusals.includes(key)) g.cp.counted_refusals.push(key)
  g.cp.refusals += 1; g.dirty = true
  if (g.cp.refusals > REFUSALS_MAX) { await saveCheckpoint(g.cp); throw refusedTooOften(line) }
}

const NEXT_SELF = { next: 'load_position' }
const EDGES = {
  load_position: { need_open: 'open_compile', need_init: 'download_and_init', route: 'route_round', inputs_changed: 'set_aside' },
  set_aside: NEXT_SELF,
  open_compile: { opened: 'load_position' }, download_and_init: { initialized: 'load_position' },
  route_round: { write_cases: 'write_cases', retry_stopped: 'retry_stopped', reopen_stopped: 'reopen_stopped', reopen_refused: 'reopen_refused', merge_step: 'merge_step', wait_returns: 'wait_returns', residue_check: 'residue_check', handle_unsent: 'handle_unsent', relaunch_resubmit: 'relaunch_resubmit', analyze_and_rework: 'analyze_and_rework', deliver: 'deliver' },
  write_cases: NEXT_SELF, retry_stopped: NEXT_SELF, reopen_stopped: NEXT_SELF, reopen_refused: NEXT_SELF, merge_step: NEXT_SELF, wait_returns: NEXT_SELF, residue_check: NEXT_SELF, handle_unsent: NEXT_SELF, relaunch_resubmit: NEXT_SELF, analyze_and_rework: NEXT_SELF, deliver: NEXT_SELF,
}

const setAsideWords = () => 'set-aside --state ' + q(root.state) + ' --open ' + q(root.open) + ' --recompose-run ' + q(RECOMPOSE_DIR) + ' --plan-run ' + q(PLAN_DIR)

// Decision 232. A compile is made from what its runs sealed when they were opened: the mind map and the specification as they read then, the manuals and the command tree of the
// build, the product pack and the workflow pack. A launch that finds a compile in the work folder asks the Hub, once, whether a run opened now would seal the same; where it would
// not, the folder's compile is set aside whole and this launch compiles from the start, as a member who asks again after any of these was updated expects. What the Hub cannot tell
// now is not taken for changed: the compile goes on. The bed's documents are not asked about: a compile keeps the revisions it was opened with.
const INPUT_WORDS = { scope: '编译范围', pack: '工作流包', knowledge: '手册和命令树', subject: '脑图', build: '构建', devices: '设备上的构建', evidence: '规格书' }
// One build is written with dots or with underscores, in either case: the Hub takes them for the same name.
const sameBuild = (a, b) => String(a).toLowerCase().replace(/_/g, '.') === String(b).toLowerCase().replace(/_/g, '.')
const inputWord = (what) => INPUT_WORDS[what] ?? (String(what).startsWith('source:') ? (INPUT_WORDS[String(what).slice(7)] ?? '绑定的资料（' + String(what).slice(7) + '）') : String(what))
async function inputsNow() {
  const selection = ['scope', 'exclude', 'spec', 'autoid'].filter(k => root[k] !== undefined).map(k => ' --' + k + ' ' + q(root[k])).join('')
  const ran = await sh(nodeCmd('pipeline.ts') + ' inputs --state ' + q(root.state) + ' ' + HUB + ' --open ' + q(root.open) + selection + ' ' + ONE(), '核对资料有没有更新'), value = lastJson(ran.output)
  if (ran.code === EX.OK && value !== null && Array.isArray(value.changed) && Array.isArray(value.unknown)) return value
  if (ctx.part) throw toolStop(ran, 'pipeline.ts inputs', again)
  return { changed: [], unknown: [{ what: 'hub', reason: clip(firstLine(ran.output) || '核对的工具没有给出结果（退出码 ' + ran.code + '）', 200) }] }
}

async function compile() {
  if (ctx.stop) return stopCompile()
  phase('开运行')
  const state = { pos: null, cp: null, cpSynced: false, dirty: false, lastMark: '', lastUnsent: null, inputsAsked: false, changed: [] }
  const nodes = {
    async load_position(g) {
      g.pos = await readPosition()
      if (!g.cpSynced) { g.cp = normalizeCheckpoint(g.pos.checkpoint) ?? emptyCheckpoint(); g.cpSynced = true }
      if (!g.pos.scope_card) throw failure(WORD.missing, '工作目录里没有 scope.md（使用者的范围原话）', '请主会话先写好 scope.md（首行 # 使用者原话，由主会话记录，正文逐字抄录范围）后' + again)
      const first = !g.inputsAsked
      g.inputsAsked = true
      if (first && (g.pos.opened.exists || ctx.part)) {
        // Every launch asks, a compile that waits for the devices too (decision 236): one left waiting when its pack was replaced went on with the old round at each launch and could not compile again.
        // A launch that names another mind map, or another build, than the folder's compile was opened for asks for that compile: the Hub is not asked.
        const opened = g.pos.opened.record ?? {}
        const named = [...(typeof opened.subject === 'string' && opened.subject !== ctx.subject ? ['subject'] : []), ...(ctx.build !== undefined && typeof opened.build === 'string' && !sameBuild(opened.build, ctx.build) ? ['build'] : [])]
        const asked = named.length ? { changed: named.map((what) => ({ what })), unknown: [] } : await inputsNow()
        if (asked.changed.length) { g.changed = asked.changed; return { event: 'inputs_changed' } }
        if (asked.unknown.length) log('Hub 现在答不出这份编译用的资料有没有更新（' + clip(asked.unknown.map((u) => inputWord(u.what) + (u.reason ? '：' + u.reason : '')).join('；'), 300) + '）：照原样接着做')
      }
      if (ctx.part?.summary) return { terminal: { status: 'done', ...ctx.part.summary } }
      if (!g.pos.opened.exists) return { event: 'need_open' }
      if (!g.pos.state) return { event: 'need_init' }
      const s = g.pos.state
      const mark = JSON.stringify([s.plan_run, s.counts, s.merge, s.batches, s.returns, s.volume, s.notes, s.stopped, g.cp.relaunch_resubmits, g.cp.stopped_unsent, Object.keys(g.cp.idempotency).filter((k) => k.includes(':residue_check:'))])
      if (mark === g.lastMark) throw failure(WORD.unavailable, '上一步没有让状态往前走', '请维护者看一眼状态文件（' + ctx.state + '）；' + again)
      g.lastMark = mark; return { event: 'route' }
    },
    async set_aside(g) {
      const moved = await pipeline(setAsideWords(), '收起上一次的编译')
      log('这个目录里上一次编译用的资料已经更新（' + [...new Set(g.changed.map((c) => inputWord(c.what)))].join('、') + '）：它的文件已收进 ' + moved.into + '，这次从头重新编译')
      ctx = root; g.cp = emptyCheckpoint(); g.dirty = false; g.lastMark = ''
      return { event: 'next' }
    },
    async open_compile(g) { await openCompile(); g.cp.idempotency[idemKey('compile', 'open_compile', '1')] = ctx.open; g.dirty = true; return { event: 'opened' } },
    async download_and_init(g) {
      const r = g.pos.opened.record
      if (r === null || typeof r.recompose_run !== 'string' || typeof r.plan_run !== 'string') throw failure(WORD.invalid, ctx.open + ' 读不出 open-compile.ts 写的记录', '核对这个文件，不手改；它不是这次编译的就另给一个 args.open 名字后' + again)
      if (!g.pos.downloads.recompose) { const ran = await runTransient('node ' + q(ctx.recompose + '/tools/download-run.ts') + ' ' + HUB + ' --run ' + q(r.recompose_run) + ' --out ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' ' + ONE(), '下载重组运行'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts', again) }
      if (!g.pos.downloads.plan) { const ran = await runTransient(nodeCmd('download-run.ts') + ' ' + HUB + ' --run ' + q(r.plan_run) + ' --out ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' ' + ONE(), '下载脚本编写运行'); if (ran.code !== EX.OK) throw toolStop(ran, 'download-run.ts', again) }
      // Only initialization chooses the width. A restart uses the assignments and width in the saved state.
      await pipeline('init --recompose-run ' + q(ctx.part?.recomposeDir ?? RECOMPOSE_DIR) + ' --plan-run ' + q(ctx.part?.planDir ?? PLAN_DIR) + ' --open ' + q(ctx.open) + ' --model ' + q(ctx.model) + ' --state ' + q(ctx.state) + (ctx.width === undefined ? '' : ' --width ' + ctx.width), '开流水线')
      g.cp.idempotency[idemKey(r.plan_run, 'init', '1')] = ctx.state; g.dirty = true; return { event: 'initialized' }
    },
    async route_round(g) {
      const s = g.pos.state
      if (s.counts.unfinished > 0) return { event: 'write_cases' }
      if (s.stopped.some((r) => !r.retried)) return { event: 'retry_stopped' }
      if (s.stopped.length) return { event: 'reopen_stopped' }
      if (s.counts.ready === 0) return { event: 'deliver' }
      if (s.merge.refused) return { event: 'reopen_refused' }
      const batch = pendingBatch(s)
      if (batch ? !batch.merge_run : !s.merge.run) return { event: 'merge_step' }
      if (pendingResidueChecks(g, s).length) return { event: 'residue_check' }
      if (batch || !s.returns.done) {
        const run = currentMerge(s), unsent = batch ? batch.unsent : s.returns.unsent
        // A stop ends its launch, so a launch that finds the stop of an unsent dispatch recorded is a start again, and starting again is how the member says the reason was handled: the plans go to the Hub once more,
        // as they are, before the stored refusal is read again. Once for each returns directory: a launch that finds this directory already resubmitted only waits for what came of it.
        if (unsent && g.cp.stopped_unsent[run] === s.returns.dir && g.cp.relaunch_resubmits[run] !== s.returns.dir && resubmittable(s)) return { event: 'relaunch_resubmit' }
        return { event: unsent && g.cp.stopped_unsent[run] !== s.returns.dir ? 'handle_unsent' : 'wait_returns' }
      }
      // Count a round once, only after position has matched every returned batch to its merge and plan.
      const keys = s.batches?.length ? s.batches.map((b) => idemKey(b.merge_run, 'returns', b.returns_dir)) : [idemKey(s.merge.run, 'returns', s.returns.done)]
      if (!keys.every((key) => g.cp.idempotency[key] === 'effective')) {
        for (const key of keys) g.cp.idempotency[key] = 'effective'
        g.cp.verified++; g.dirty = true
      }
      if (g.cp.verified > s.limits.device_rounds + s.limits.volumes) { await saveCheckpoint(g.cp); throw failure(WORD.unavailable, '上机验证已经做了 ' + (g.cp.verified - 1) + ' 次，超过了每条用例最多 ' + s.limits.device_rounds + ' 轮，再加交付用的上机验证最多 ' + s.limits.volumes + ' 次', '请维护者看一眼状态文件（' + ctx.state + '）；' + again) }
      return { event: s.returns.all_passed || s.volume?.result ? 'deliver' : 'analyze_and_rework' }
    },
    async write_cases(g) { await writeLoop(g.pos.state.judge); return { event: 'next' } },
    async retry_stopped(g) { for (const r of g.pos.state.stopped.filter((x) => !x.retried)) await pipeline('retry --state ' + q(ctx.state) + ' --case ' + q(r.k) + ' --note ' + q(RETRY_NOTE), '重做 ' + r.k); return { event: 'next' } },
    async reopen_stopped(g) { const s = g.pos.state; await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open), '排除停下的用例，新开运行', s.judge); return { event: 'next' } },
    async reopen_refused(g) { const s = g.pos.state; if (!g.cp.counted_refusals.includes(s.merge.refused)) await countRefusal(g, s.merge.refused, s.merge.refused); await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open) + ' --refused ' + q(s.merge.refused), '合并被拒，新开运行', s.judge); return { event: 'next' } },
    async merge_step(g) {
      const s = g.pos.state, batch = pendingBatch(s), resume = s.merge.in_progress && resubmittable(s), plansDir = resume ? s.plans.latest : s.plans.dir
      if (!resume) {
        const gathered = await pipeline('collect --state ' + q(ctx.state) + ' --out ' + q(plansDir) + (g.pos.opened.record?.scope_source ? ' --open ' + q(root.open) : ''), '收拢就绪的计划')
        if (gathered.split) {
          const reopened = await pipeline('reopen --state ' + q(ctx.state) + ' --open ' + q(s.open), '核对已提交的计划和上机记录', s.judge)
          if (reopened.split) { g.cpSynced = false; g.dirty = false; g.lastMark = '' }
          return { event: 'next' }
        }
        g.cp.idempotency[idemKey(s.plan_run, 'collect', plansDir)] = plansDir; g.dirty = true
      }
      const handleRefused = async (refused) => {
        const refusedFile = (await readPosition()).state.merge.refused
        if (refusedFile) { await countRefusal(g, refusedFile, refused.line); return { event: 'next' } }
        await countRefusal(g, null, refused.line)
        for (const item of new Set(refused.cases.map((r) => String(r.item)))) {
          const words = refused.cases.filter((r) => String(r.item) === item).map((r) => r.words).join('；')
          await pipeline('retry --state ' + q(ctx.state) + ' --case ' + q(item) + ' --note ' + q(safe('Hub 在脚本编写运行里的原话：' + words)), '退回 ' + item)
        }
        return { event: 'next' }
      }
      const refused = await mergeSegmented(g, s, plansDir, batch?.dir, batch?.batch)
      if (refused === null) return { event: 'next' }
      return handleRefused(refused)
    },
    async wait_returns(g) {
      const s = g.pos.state, batch = pendingBatch(s)
      // A download never overwrites an occupied directory. Start the next attempt at the first batch and read
      // existing jobs back into it; the only submission of an unsent batch belongs to relaunch_resubmit.
      const fresh = batch?.unsent || batch?.incomplete
      g.lastUnsent = fresh ? await waitReturns(s, s.batches[0].merge_run) : await waitReturns(s, batch?.merge_run, batch?.returns_dir)
      return { event: 'next' }
    },
    async residue_check(g) {
      phase('上机')
      const s = g.pos.state, rc = s.residue_checks
      for (const chk of pendingResidueChecks(g, s)) {
        const key = idemKey(s.merge.run ?? s.plan_run, 'residue_check', chk.device + ':' + chk.line)
        const ran = await runTransient(nodeCmd('device-read.ts') + ' ' + HUB + ' --booking ' + q(rc.booking) + ' --device ' + q(chk.device) + ' --line ' + q(chk.line) + ' --out ' + q(chk.out) + (rc.bed ? ' --bed ' + q(rc.bed) : '') + (rc.inventory ? ' --inventory ' + q(rc.inventory) : '') + ' ' + ONE(), '只读核查设备残留 ' + chk.device)
        if ([EX.USAGE, EX.NOPERM, EX.CONFIG].includes(ran.code)) throw toolStop(ran, 'device-read.ts', again)
        const res = lastJson(ran.output)
        g.cp.idempotency[key] = res?.read ? String(res.file ?? chk.out) : 'unread:' + String(res?.why ?? clip(firstLine(ran.output), 120))
        g.dirty = true; log('设备残留核查（' + chk.device + '）：' + g.cp.idempotency[key])
      }
      return { event: 'next' }
    },
    async handle_unsent(g) {
      phase('上机')
      const s = g.pos.state, run = currentMerge(s), raw = pendingBatch(s)?.unsent_facts ?? s.returns.unsent_facts ?? g.lastUnsent?.missing_facts ?? []
      // The Hub lists a refused job for every submission of the plans and each lists its facts, so a fact it said again for another submission is told once.
      const facts = raw.map((r) => (typeof r === 'string' ? { fact: r, next_action: '' } : { fact: String(r?.fact ?? ''), next_action: String(r?.next_action ?? '') })).filter((r, n, all) => r.fact !== '' && all.findIndex((o) => o.fact === r.fact && o.next_action === r.next_action) === n)
      // Decision 219: nothing is resubmitted by itself. Every reason the Hub gives for not sending a dispatch needs someone to act or time to pass, and
      // whether to send the plans again was once decided from the wording of those reasons. The flow stops with them; starting it again is how the
      // member says the reason is handled, and that start resubmits the plans once (relaunch_resubmit).
      const factText = facts.map((f) => f.fact).join('；'), nextHint = facts.map((f) => f.next_action).filter(Boolean).join('；')
      // A start again resubmits the plans once (relaunch_resubmit): a stop after that says so, so that starting again is not taken for something not tried yet.
      const relaunched = g.cp.relaunch_resubmits[run] !== undefined, tried = relaunched ? '重新启动后已原样重交 1 次仍未发到设备' : ''
      g.cp.stopped_unsent[run] = s.returns.dir; g.dirty = false; await saveCheckpoint(g.cp)
      throw failure(WORD.unavailable, '这次上机验证没有发到设备' + (factText ? '（' + clip(factText, 600) + '）' : '') + residueSummary(g, s), (nextHint ? (relaunched ? tried + '；' : '') + '按这些原因处理（' + clip(nextHint, 300) + '），处理好后' : tried ? tried + '，请核对原因后' : '按这些原因处理后') + again + '；这次不算一轮上机，也不返工')
    },
    async relaunch_resubmit(g) {
      phase('上机')
      const s = g.pos.state, run = currentMerge(s)
      // Only a definite refusal clears the attempt. After a lost response the next launch must read the jobs first.
      g.cp.relaunch_resubmits[run] = s.returns.dir; g.dirty = false; await saveCheckpoint(g.cp)
      const ran = await resubmitPlans(s, run, '重新启动后原样重交计划 ' + run)
      if (ran.code !== EX.OK) {
        if (!ran.timedOut && [EX.USAGE, EX.DATAERR, EX.NOPERM, EX.CONFIG].includes(ran.code)) {
          delete g.cp.relaunch_resubmits[run]; await saveCheckpoint(g.cp).catch(() => {})
        }
        throw toolStop(ran, 'submit-plans.ts', again)
      }
      log('上次停在没有发到设备的上机验证上，这次重新启动：已原样重交 1 次（' + run + '），再读回传'); return { event: 'next' }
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
      const result = empty ? await nothingDelivered(g.pos) : await deliver(g.pos)
      if (!empty) {
        g.cp.idempotency[idemKey('compile', 'deliver', s.delivery.dir)] = 'done'; g.cp.node = 'deliver'; g.dirty = false; await saveCheckpoint(g.cp)
      }
      if (!ctx.part) return { terminal: result }
      const finished = await pipeline('finish-scope --state ' + q(ctx.state) + ' --open ' + q(root.open) + (empty ? '' : ' --out ' + q(s.delivery.dir) + ' --result ' + q(result.receipt)), '登记分批交付')
      if (finished.complete) return { terminal: { status: 'done', ...finished.summary, booking: result.booking, bookings: result.bookings, judge: result.judge } }
      log(result.reply)
      g.cpSynced = false; g.dirty = false; g.lastMark = ''
      return { event: 'next' }
    },
  }
  return runStateGraph({
    initialNode: 'load_position', state, nodes, edges: EDGES,
    onTransition: async (g, _from, _ev, to) => { if (to) g.cp.node = to; if (g.dirty && g.pos?.opened?.exists) { await saveCheckpoint(g.cp); g.dirty = false } },
  })
}

try { root = parameters(); ctx = root; return await compile() }
catch (error) {
  const result = error instanceof Stop ? error.result : { status: 'stopped', reason: WORD.unavailable + '：' + sentence(String(error?.message ?? error)) + sentence(again) }
  return ctx?.part?.number > 1 ? { ...result, completed_scopes: ctx.part.number - 1, partial_delivery: 'compile-scopes/index.json' } : result
}
