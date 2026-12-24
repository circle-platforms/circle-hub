import { parseToolCliDeclaration } from './guard-lib.ts';
// Static admission check for digest-pinned client skills. Never imports or executes their code.
import ts from 'typescript';
import { builtinModules } from 'node:module';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep, posix } from 'node:path';

export interface CallReview {
  file: string;
  operation: string;
  call: string;
  snippetSha256: string;
  reviewer: string;
  date: string;
  reason: string;
}
export interface ScriptIssue { file: string; line: number; operation: string; reason: string; call?: string; snippetSha256?: string }
export interface ScriptAudit { files: number; issues: ScriptIssue[]; reviewed: CallReview[] }

/** Only this source fragment was reviewed; no filesystem operation is exempt as a whole. */
export const REVIEWED_SKILL_CALLS: readonly CallReview[] = [{
  file: 'packs/workflow/case-compile/functions/compile-schedule.ts',
  operation: 'rename', call: 'rename(temp, INDEX)',
  snippetSha256: '9a755ff0a714aee8ad10b40d31c000e887bc3de8a5a7a22152709add9296cc24',
  reviewer: 'Claude', date: '2026-12-20',
  reason: '编译范围索引（compile-scopes/index.json）的原子替换：同目录的临时文件刚由本方法用 wx 新建为普通文件，名字是随机编号加 .tmp；rename 只替换这一个索引文件，失败时删除临时文件；不能创建链接，也不改名目录。',
}, {
  file: 'packs/workflow/case-compile/functions/refresh-late.ts',
  operation: 'rename', call: 'rename(staged, target)',
  snippetSha256: '79411553b8a7a0d246b1675da7ae2137bc60233f25676695ce8d44bb602ddcd6',
  reviewer: 'Claude', date: '2026-11-22',
  reason: '临时文件由本方法用 wx 新建为普通文件，rename 只作同目录文件原子替换，失败时删除临时文件；不能创建链接。',
}, {
  file: 'packs/workflow/case-compile/functions/whole-file.ts',
  operation: 'rename', call: 'rename(staged, path)',
  snippetSha256: '8bcfd57e5d136dbef707801728c41c0e260bb784e9b6167439652aa18dcaa025',
  reviewer: 'Claude', date: '2026-12-23',
  reason: '整份替换一个普通文件：临时文件的名字是目标文件名加进程号后缀，与目标同目录；先删掉这个名字上的残留，再用 wx 新建，所以它总是本方法刚写的普通文件，不会经由别人放在那里的链接写出去；rename 只替换这一个文件，失败时删除临时文件；不能创建链接，也不改名目录。用它的是流水线的状态、检查点、写手的计划、就绪的计划和草稿、失败分析的记录、已受理的重组记录、编写简报、创建运行记录、收拢后展开的计划，以及合并状态，路径都是工作目录里编译自己建的。',
}, {
  file: 'packs/workflow/case-compile/tools/assemble-scopes.ts',
  operation: 'rename', call: 'rename(temp, join(KEPT, name))',
  snippetSha256: '57fafea8fcb288a4c1f0e86f247f6d5e58683cfa5f902737977ef24b7dc4c19f',
  reviewer: 'Codex', date: '2026-12-20',
  reason: '编译范围最终交付的恢复记录保存在 compile-scopes/final-reads 内。源文件由函数以随机文件名和 wx 模式创建，目标名固定或由运行编号摘要计算，rename 只做同目录文件替换。',
}, {
  file: 'packs/workflow/case-compile/tools/assemble-scopes.ts',
  operation: 'rename', call: 'rename(temp, out)',
  snippetSha256: '0cd88d177289412e454800d1c4ec086ad205e3db93feed221e802866ea05a3a6',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '最终交付先写入 compile-scopes/final-reads/output.tmp 的新目录并记录全部文件摘要，再将该目录改名为固定相对路径 delivery-final。已有交付先走恢复分支，不删除它，也不创建链接。2026-12-23 复核：同一函数里把没有写成的用例停下时的原话一起带进最后的 delivery.json；rename 调用本身没有变。2026-12-24 复核（决定 403）：同一函数里不再合成一份 Excel，执行通过的各份原样写入同一个临时目录，文件名固定为 case.xlsx、case-1.xlsx 等；rename 调用本身没有变。2026-12-25 复核（3.43.1）：同一函数里改了给用户看的一句话，预订没有释放时给模型的下一步另写在 next，出错时多打印一行失败的种类；rename 调用本身没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/check-plan.ts',
  operation: 'node:child_process.spawnSync', call: "spawnSync('python3', ['-I', '-c', PYTHON_CHECK, ...(module !== undefined && /^[A-Za-z_]\\w*$/.test(module) ? [module] : [])], { input: program, encoding: 'utf8', timeout: 10_000 })",
  snippetSha256: 'f4a29308f2f8b1cd203694bc8af90b666bb9afe00027b085bbe4d79b4a15824a',
  reviewer: 'Claude', date: '2026-12-23',
  reason: '用本机的 python3 看计划里的 Python 程序能不能编译。运行的程序是写死在本文件里的两行：compile 只编译、不执行，find_spec 只查有没有同名的顶层模块，不导入它；名字里有点时 Python 会先导入点前面的包，所以只传由字母、数字和下划线组成的名字，别的名字不问。计划里的程序只从标准输入传入，脚本名只作参数；-I 不读当前目录和环境变量里的模块；不经 shell，10 秒超时；没有 python3 时当作没有问题。',
}, {
  file: 'packs/workflow/case-compile/tools/check-plan.ts',
  operation: 'node:child_process.spawnSync', call: "spawnSync('python3', ['-I', '-c', PYTHON_TREE], { input: program, encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024 })",
  snippetSha256: 'e8027a99477f895a46f53012e37d33e8509fba839248c16def58ba85a5f44a18',
  reviewer: 'Claude', date: '2026-12-24',
  reason: '用本机的 python3 把计划里的 Python 程序读成语法树，好查它用到的名字在测试主机的包里有没有。运行的程序是写死在 functions/script-names.ts 里的 PYTHON_TREE：只导入 Python 自带的模块，对标准输入的文字调用 ast.parse，再输出语法树和自带类的名字；ast.parse 只解析，不编译、不执行，也不导入程序里写的模块。计划里的程序只从标准输入传入；-I 不读当前目录和环境变量里的模块；不经 shell，10 秒超时，输出最多 64 MiB；没有 python3 或输出读不懂时不检查。',
}, {
  file: 'packs/workflow/case-compile/tools/download-run.ts',
  operation: 'node:child_process.spawn', call: "spawn(process.execPath, [fileURLToPath(import.meta.url), ...argv], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })",
  snippetSha256: 'd2890cc44046984363d4ffc72b500de01521879fc23ab465d97d6e832f1d6e56',
  reviewer: 'Claude', date: '2026-11-22',
  reason: '用当前 Node 在后台重跑本脚本自身（同一文件、同一参数），令牌只从标准输入传入，输出丢弃；不经 shell，不运行别的程序。',
}, {
  file: 'packs/workflow/case-compile/tools/download-run.ts',
  operation: 'rename', call: 'rename(staged, input.out)',
  snippetSha256: 'befee86eba24125a1cb28a6a2e5ce6bb6e3f33d30406bc5378c43d3fcbfa7f89',
  reviewer: 'Claude', date: '2026-12-23',
  reason: '下载的运行目录先在旁边的“<目录名>.part”里写齐，再整个改名成 --out。开始前查过 --out 不存在或是空的普通目录（不是链接），否则拒绝；.part 是本工具自己的名字，上次断在半路留下的先删掉再建。只改名这一个目录，不覆盖已有内容，不能创建链接。',
}, {
  file: 'packs/workflow/case-compile/tools/open-compile.ts',
  operation: 'node:child_process.spawn', call: "spawn(process.execPath, [tool, 'hub', '--hub', hub, '--subject', subject], { stdio: ['pipe', 'pipe', 'pipe'] })",
  snippetSha256: 'aa5b27f2e063d19d246119399bf049198a88266701927793ee4cd0ce2f95e895',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '用当前 Node 运行已装技能 mindmap-format 的 tools/read-mindmap.ts，读出整份脑图里有哪些测试用例，好把编译切成编译范围；路径由技能目录和字面的技能名、脚本名拼成，参数是子命令 hub、Hub 地址和脑图标识，不经 shell；令牌只从标准输入传入，输出只读成 JSON；这个脚本在 mindmap-format 包的清单扫描里，不运行别的程序。2026-12-25 复核（3.43.1）：脚本出错时给错误加上失败的种类；运行的程序、参数和传入的输入都没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'node:child_process.spawn', call: "spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { stdio: ['pipe', 'pipe', 'pipe'] })",
  snippetSha256: 'db92333897ef4e415081a10a54406e5e6a5533158dea896b89d0cc702e0bd7a4',
  reviewer: 'Claude', date: '2026-12-20',
  reason: '用当前 Node 运行已装技能 tools 目录里的脚本；调用方只传字面的技能名（case-compile、recompose、plumb）和脚本名，这些脚本都在各自技能包的清单扫描里；令牌和密钥只从标准输入传入，不经 shell。2026-12-20 复核：给子进程的标准输入加了错误处理，子进程在读完输入前结束时只以它自己的退出码和输出为准，不再让流水线进程因写入错误结束；运行的程序、参数和传入的输入都没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'node:child_process.spawn', call: "spawn(process.execPath, [join(skillsRoot, skill, 'tools', tool), ...args], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] })",
  snippetSha256: 'b8632e9b13fde309a37fef6713693333698f04b6866f2b0750bff225bd99f851',
  reviewer: 'Claude', date: '2026-11-22',
  reason: '用当前 Node 在后台运行已装技能 tools 目录里的脚本，输出丢弃；调用方只传字面的技能名和脚本名（现为 case-compile 的 device-read.ts），令牌只从标准输入传入，不经 shell。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: "rename(audits, join('cases', c.k, `audit-${c.attempts.write}-${Date.now()}`))",
  snippetSha256: '9261bd67ed3f7354e914af1d1f5b695e60a556fda7ba9534a6f54bc0d863a552',
  reviewer: 'Claude', date: '2026-12-23',
  reason: '把运行目录下 cases/<两位序号>/audit 改名为同一父目录下的 audit-<次数>-<毫秒>，留存上一版审计；源和目标都是流水线自己建的相对路径，不创建链接，失败即略过。2026-12-19 复核：同类函数内文案统一，并在函数开头加了清理计划目录里多余 .json 文件的调用（只删文件，不改名、不建链接）；rename 调用本身没有变。2026-12-20 复核（并入 wp/claude/fast-regression-1219）：函数末尾改由 taskFor 组装任务，任务多带一个字段 autoid；rename 调用本身没有变。2026-12-20 复核（并入 wp/claude/all-local-swarm-1220）：函数末尾多了读出写者文件字节、留存草稿绑定摘要的几行（只读文件，不改名、不建链接）；rename 调用本身没有变，源和目标仍是流水线自己建的相对路径。2026-12-21 复核：移除同一编写任务的重派及草稿预算。上轮审计仍只在本用例目录内按次数和时间改名。2026-12-23 复核：这一步从 dispatchWrite 里挪成单独的函数 setAuditAside，只剩判断目录在不在和改名两行；rename 调用本身没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: 'rename(file, archive)',
  snippetSha256: '4a81c3a1ee0723abb80938d72c861cc909aec17ffd53341aa520c8deadaf1644',
  reviewer: 'Codex', date: '2026-12-24',
  reason: '核实后到的回执前，保留该序号原有的编写简报和重组记录。两个路径都先检查工作目录边界、数字序号、符号链接与文件类型。只移动独立的普通文件，归档名在原文件名后追加固定文字和时间，留在同一目录。归档名已存在时停止。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: "rename(join(audits, name), join(audits, name.replace(/\\.verdict\\.json$/, '.first-audit.json')))",
  snippetSha256: '6897142caf4393362284faaecf5f611d34bfdf4172f241ac1726fdf965a3a833',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '再请一位审核之前，把第一位审核交回的 *.verdict.json 改名为 *.first-audit.json 留存。名字只来自对这条用例审核目录（cases/<两位序号>/audit）的 readdir，并且以 .verdict.json 结尾；目标只换成这个固定后缀，仍在同一目录，不出目录，不创建链接，也不会覆盖计划或简报。2026-12-24 复核（两位审核都不放行才退回之后）：第一位审核不放行时也先这样改名留存，再请第二位；前一份结果不能用、后一位又不放行时，同名的旧 *.first-audit.json 会被后一份换掉。同日复核（矩阵 421）：同一函数里先把审核的结论写进状态文件，再挪开审核目录；审核目录不在时按没有文件处理。rename 调用本身没有变。同日再次复核（并入只找反例的审核）：同一函数里改了给编写模型的一句说明和给人看的一句记录，rename 调用本身没有变。2026-12-24 复核（写手任务书改正）：同一函数里只改了交给编写模型的说明，先写审核的意见；rename 调用本身没有变。2026-12-24 复核（换包后先重新审核被退回的计划）：同一函数里，审核有了结论就删掉状态里以前版本的审核查出的内容（audit_before）；rename 调用本身没有变。同日复核（用词按决定 262b 统一）：只改了同一函数里给用户看的几句话，调用本身没有变。同日再次复核（审核意见里的编号换算成草稿里的步骤）：同一函数里换算编号时多传了编译状态，rename 调用本身没有变。同日复核（换用例重组包以后沿用审核）：函数末尾把放行的计划写进 ready 的几行移进了 setReady，rename 调用本身没有变。2026-12-24 复核（通过以后又被审核退回的自动化用例）：同一函数里，审核有了结论时改由 judgedAnew 更新状态里以前查出的内容（audit_before、refused_pass）；rename 调用本身没有变。2026-12-25 复核（3.43.1）：同一函数里改了给用户看的几句记录，rename 调用本身没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: 'rename(join(audits, name), kept(name))',
  snippetSha256: '6897142caf4393362284faaecf5f611d34bfdf4172f241ac1726fdf965a3a833',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '在同一审计目录里把列出的 *.verdict.json 改名为 *.plumb-review.json（判断方式为 Jev 时 *.jev-review.json）；kept 只把文件名后缀换成这两个之一，源和目标都在 audits 目录里，不出目录，不创建链接。2026-12-19 复核（合并决定 264 与术语统一）：盲审由当场派出改为等空位再派，仅同类函数内文案统一，调用本身没有变。2026-12-20 复核（并入术语整改）：同一函数里给用户看的停下原因与给写手看的重试说明分成两份，门禁的失败按结构化的错误码判断，调用本身没有变。2026-12-21 复核：审计拒绝后不再派发原任务。独立审计前仍只对该审计目录列出的待复核文件更换固定后缀。2026-12-23 复核：同一函数里停下时多记停下的种类，审计退回后同一轮可带着原因重写一次，就绪计划改用 replaceFile 整份替换；审核工具出错、审核结果不能用时单独说明，不再说成审核退回；rename 调用本身没有变。2026-12-23 再次复核（并入两条文字分支之后）：同一函数里给编写模型的说明改为英文，审核的理由整条带上，通用的话只说一遍；给人看的复核记录限长，每条理由保留结尾。改名的仍只是从这个审计目录读出、能解析成 JSON 的 *.verdict.json，目标仍在同一目录；rename 调用本身没有变。2026-12-24 复核：同一函数里合并审核结果之前，先把计划文件夹里拆成文件的正文放回计划（makeWhole，只写这条用例自己的计划文件、只删已经放回去的正文文件），换包没有做完时审核拿到的才是整份计划；rename 调用本身没有变。2026-12-24 再次复核（并入审核与续编的几支之后）：同一函数里，审核员正常结束却没有写出结果文件、结果不能用、或者认为上机通过过的计划场景变了时，再请一位审核；第二次退回只结束这一轮，不移出编译。多出的一处改名单独登记，见上一条；这一处 rename 调用本身没有变。2026-12-24 第三次复核（两位审核都不放行才退回之后）：同一函数里记下第一位审核的话，退回时把两位的理由一起交给编写模型；这一处改名仍只在判断服务拿不准、还没有请过审核时做，rename 调用本身没有变。同日再次复核（并入只找反例的审核）：同一函数里改了给编写模型的一句说明和给人看的一句记录，rename 调用本身没有变。2026-12-24 复核（写手任务书改正）：同一函数里只改了交给编写模型的说明，先写审核的意见；rename 调用本身没有变。2026-12-24 复核（换包后先重新审核被退回的计划）：同一函数里，审核有了结论就删掉状态里以前版本的审核查出的内容（audit_before）；rename 调用本身没有变。同日复核（用词按决定 262b 统一）：只改了同一函数里给用户看的几句话，调用本身没有变。同日再次复核（审核意见里的编号换算成草稿里的步骤）：同一函数里换算编号时多传了编译状态，rename 调用本身没有变。同日复核（换用例重组包以后沿用审核）：函数末尾把放行的计划写进 ready 的几行移进了 setReady，rename 调用本身没有变。2026-12-24 复核（通过以后又被审核退回的自动化用例）：同一函数里，审核有了结论时改由 judgedAnew 更新状态里以前查出的内容（audit_before、refused_pass）；rename 调用本身没有变。2026-12-25 复核（3.43.1）：同一函数里改了给用户看的几句记录，rename 调用本身没有变。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: 'rename(dir, join(round, `${BOOKING_PREFIX}${n}`, basename(dir)))',
  snippetSha256: '7d2c3ba14712772bf6eed82afb7d8d857e1000bee1f7b02c5dd8305dcda1c699',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '一轮换用新的预订时，把合并好而没有执行的 merge-* 目录和它们的 returns-* 目录挪进同一轮的 booking-<序号> 留存。源只来自对这一轮自己目录的 readdir，名字要整个对上固定前缀加数字（可带 -b 加数字）；目标是刚新建的、序号最小的空目录，名字不变。都在工作目录里，不创建链接，不覆盖已有文件。中途停下时，下次启动挪进下一个序号。',
}, {
  file: 'packs/workflow/case-compile/tools/pipeline.ts',
  operation: 'rename', call: 'rename(name, join(into, name))',
  snippetSha256: '3fe110a6a095fbad0a24672dce3fdc6646113660c358908b2fd442a8f1eba5d4',
  reviewer: 'Claude', date: '2026-12-25',
  reason: '决定 232 的 set-aside：把工作目录里一份编译自己的文件和目录（开运行记录、状态、检查点、两份下载的运行和按名字、按前缀列出的目录）挪进同一目录下新建的 previous-compile-<n>；名字先规整，绝对路径和以 .. 开头的拒绝，目的地只在当前工作目录里，不删除、不覆盖。2026-12-15 复核（决定 252）：清单多了开运行记录旁各批运行的登记文件和各批的重组记录提交目录，都进同一份规整和拒绝，调用本身没有变。2026-12-20 复核（并入 wp/claude/fin-p-1220）：清单多了 compile-scopes（分成编译范围的编译把第二个起各范围的文件放在这个目录里，目录存在时整个挪进去），名字照旧先规整，绝对路径和以 .. 开头的拒绝，目的地只在当前工作目录里，调用本身没有变。2026-12-20 复核：编译范围索引经 validateSchedule 检查，首个范围的交付目录只能是工作目录下的 delivery-N；该目录与固定名称 delivery-final 一并挪入归档，保留索引的相对路径；其他交付目录照旧留在原处。新增目录通过原有规整和拒绝，仍不创建链接或覆盖文件。决定 382 的两份重派记录和一次性令牌登记目录均使用固定名称，一并归档。2026-12-21 复核：旧代理记录只按原固定文件名归档。移动前仍检查规范化后的相对路径，目标仍在新建的归档目录下。2026-12-23 复核：换过用例重组运行的编译，重组记录目录取最早那一份（recompose_history 第一项），后来各份在 renew-<n> 里随轮次目录一起挪；名字照旧先规整，绝对路径和以 .. 开头的拒绝，调用本身没有变。2026-12-25 复核（3.43.1）：清单多了记着每次为什么停下的 compile-stops.jsonl，和状态文件在同一个目录里，走同一份规整和拒绝，调用本身没有变。',
}, {
  file: 'packs/workflow/recompose/tools/download-run.ts',
  operation: 'rename', call: 'rename(staged, args.out)',
  snippetSha256: 'a2aa0f82c291c909d4becc2743a7cbca15bc4e774e43c3f2e16889bf4eda5b8c',
  reviewer: 'Claude', date: '2026-12-23',
  reason: '与 case-compile 的 download-run.ts 同样的做法：下载的运行目录先在“<目录名>.part”里写齐，再整个改名成 --out。开始前查过 --out 不存在或是空的普通目录（不是链接），否则拒绝；.part 是本工具自己的名字，上次断在半路留下的先删掉再建。只改名这一个目录，不覆盖已有内容，不能创建链接。2026-12-23 复核（并入文字分支之后）：同一函数里 --run 不合法时的说明改为给人看的中文、另带给模型的英文；rename 调用本身没有变。',
}, {
  file: 'packs/workflow/knowledge-contribution/tools/jev/lib/local.ts',
  operation: 'rename', call: 'rename(temp,file)',
  snippetSha256: 'dc941d04ec92bda8153e6a625b5e427ee2ca266a07e3cca8fb069d3025bda418',
  reviewer: '集成者', date: '2026-10-24',
  reason: '临时文件由此方法刚用 wx 新建为普通文件，rename 只作文件原子替换；不能创建软链接，目标是目录时替换失败。',
}, {
  file: 'packs/workflow/knowledge-contribution/tools/operation-capture/lib/state.ts',
  operation: 'rename', call: 'rename(join(path, owner.name), quarantine)',
  snippetSha256: '6ca827ad47560d51bd91ce0a26cf31973accf5220c881b349012caf1b1ad43e3',
  reviewer: 'Codex', date: '2026-11-02',
  reason: '仅隔离私有锁目录内已核对的所有者文件，源名限 owner.json 或十六进制隔离名，目标是同一锁目录内的随机名；不移动锁目录或外部目录、不创建链接。移动后逐字核对所有者再删除，变化或缺失即保留并重试，避免复制后删除误删新所有者。',
}];
const digest = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const dynamicEntrypoints = new Set(['eval', 'Function', 'globalThis.eval', 'global.eval', 'globalThis.Function', 'global.Function', 'node:process.binding', 'node:process._linkedBinding', 'node:process.dlopen', 'node:process.execve', 'node:module.register', 'node:module.registerHooks']);
const filesystemMutations = new Set(['symlink', 'symlinkSync', 'link', 'linkSync', 'rename', 'renameSync', 'cp', 'cpSync']);
const moduleName = (value: string) => value.startsWith('node:') ? value : builtinModules.includes(value) ? 'node:' + value : value;
const unwrap = (node: ts.Expression): ts.Expression => ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node) ? unwrap(node.expression) : node;

/** The digest covers the whole enclosing function/method, including the source of temporary-file arguments. */
export function callSnippet(source: ts.SourceFile, call: ts.CallExpression | ts.NewExpression): string {
  for (let owner: ts.Node | undefined = call.parent; owner; owner = owner.parent) if (ts.isFunctionLike(owner)) return owner.getText(source);
  return call.parent.getText(source);
}

export function scanSkillScripts(files: ReadonlyMap<string, string>, reviews: readonly CallReview[] = REVIEWED_SKILL_CALLS): ScriptAudit {
  const virtual = '/skill-static-check';
  const virtualFile = (...parts: string[]): string => posix.join(virtual, ...parts);
  const sources = new Map([...files].map(([file, text]) => [virtualFile(file), ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS)]));
  const program = ts.createProgram([...sources.keys()], { noLib: true, noResolve: true, allowJs: true, checkJs: true, target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext }, {
    getSourceFile: file => sources.get(file), getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => virtual,
    getDirectories: () => [], fileExists: file => sources.has(file), readFile: file => sources.get(file)?.text,
    getCanonicalFileName: file => file, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
  });
  const checker = program.getTypeChecker(); const issues: ScriptIssue[] = [], approved: CallReview[] = [];
  const reviewUses = new Map<CallReview, number>();
  const add = (file: string, source: ts.SourceFile, node: ts.Node, operation: string, reason: string, site?: { call: string; snippetSha256: string }) => issues.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, operation, reason, ...site });
  for (const [file] of files) {
    const source = sources.get(virtualFile(file))!;
    const literal = (node: ts.Expression | undefined, seen = new Set<ts.Node>()): string | null => {
      if (!node || seen.has(node)) return null; seen.add(node); node = unwrap(node);
      if (ts.isStringLiteralLike(node)) return node.text;
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) { const a = literal(node.left, seen), b = literal(node.right, seen); return a === null || b === null ? null : a + b; }
      if (ts.isIdentifier(node)) { const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration; if (declaration && ts.isVariableDeclaration(declaration)) return literal(declaration.initializer, seen); }
      return null;
    };
    const origin = (value: ts.Expression, seen = new Set<ts.Node>()): string => {
      const node = unwrap(value); if (seen.has(node)) return ''; seen.add(node);
      if (ts.isIdentifier(node)) {
        const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
        for (const declaration of declarations) {
          if (ts.isImportSpecifier(declaration)) {
            const imported = declaration.parent.parent.parent;
            if (ts.isImportDeclaration(imported) && ts.isStringLiteral(imported.moduleSpecifier)) return moduleName(imported.moduleSpecifier.text) + '.' + (declaration.propertyName ?? declaration.name).text;
          }
          if (ts.isNamespaceImport(declaration) || ts.isImportClause(declaration)) {
            const imported = ts.isNamespaceImport(declaration) ? declaration.parent.parent : declaration.parent;
            if (ts.isImportDeclaration(imported) && ts.isStringLiteral(imported.moduleSpecifier)) return moduleName(imported.moduleSpecifier.text);
          }
          if (ts.isVariableDeclaration(declaration) && declaration.initializer) return origin(declaration.initializer, seen);
          if (ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent)) {
            const variable = declaration.parent.parent;
            if (ts.isVariableDeclaration(variable) && variable.initializer) return origin(variable.initializer, seen) + '.' + (declaration.propertyName ?? declaration.name).getText(source).replace(/^['"]|['"]$/g, '');
          }
        }
        return node.text === 'require' ? '@require' : node.text === 'process' ? 'node:process' : node.text;
      }
      if (ts.isPropertyAccessExpression(node)) return origin(node.expression, seen) + '.' + node.name.text;
      if (ts.isElementAccessExpression(node)) return origin(node.expression, seen) + '.' + (literal(node.argumentExpression) ?? '<dynamic>');
      if (ts.isCallExpression(node)) {
        const callee = origin(node.expression, seen);
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword || callee === '@require' || callee === 'node:process.getBuiltinModule') return moduleName(literal(node.arguments[0]) ?? '<dynamic-module>');
        if (callee === 'node:module.createRequire') return '@require';
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'bind') return origin(node.expression.expression, seen);
      }
      return '';
    };
    const mutation = (name: string): string | null => {
      const parts = name.split('.');
      if (name.startsWith('node:fs')) return parts.find(part => filesystemMutations.has(part)) ?? null;
      const last = parts.at(-1)!; return filesystemMutations.has(last) ? last : null;
    };
    const copyDereferences = (call: ts.CallExpression | ts.NewExpression): boolean => {
      const options = call.arguments?.[2]; if (!options || !ts.isObjectLiteralExpression(options)) return false;
      let dereferences = false;
      for (const property of options.properties) {
        if (!ts.isPropertyAssignment(property)) return false;
        const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name) ? property.name.text : null;
        if (name === null) return false;
        if (name === 'dereference') { if (property.initializer.kind !== ts.SyntaxKind.TrueKeyword) return false; dereferences = true; }
        if (name === 'verbatimSymlinks' && property.initializer.kind !== ts.SyntaxKind.FalseKeyword) return false;
      }
      return dereferences;
    };
    const dependency = (node: ts.Node, name: string | null) => {
      if (name !== null && moduleName(name).startsWith('node:')) return;
      if (name !== null && name.startsWith('.') && (name.endsWith('.json') || sources.has(virtualFile(file, '..', name)))) return;
      add(file, source, node, 'import', '代码依赖不在已核对的清单内或模块名是动态值；请使用清单内自包含脚本并重新检查');
    };
    const requireReview = (node: ts.CallExpression | ts.NewExpression, operation: string, reason: string) => {
      const call = node.getText(source), snippetSha256 = digest(callSnippet(source, node));
      const review = reviews.find(row => row.file === file && row.operation === operation && row.call === call && row.snippetSha256 === snippetSha256 && row.reviewer && /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.reason);
      if (review) { reviewUses.set(review, (reviewUses.get(review) ?? 0) + 1); approved.push(review); }
      else add(file, source, node, operation, reason, { call, snippetSha256 });
    };
    for (const diagnostic of program.getSyntacticDiagnostics(source)) issues.push({ file, line: source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1, operation: 'parse', reason: '源码未能完整静态解析；请修正发布源码后重新检查' });
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) && node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) {
        const bindings = node.importClause?.namedBindings;
        if (!(bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every(value => value.isTypeOnly))) dependency(node, ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null);
      }
      if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) {
        const name = ts.isStringLiteral(node.moduleSpecifier) ? node.moduleSpecifier.text : null; dependency(node, name);
        if (name !== null && moduleName(name).startsWith('node:fs')) add(file, source, node, 'export', '不能把文件系统接口转交给未核对的调用点；请在清单内使用明确的直接调用');
      }
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const name = origin(node.expression), operation = mutation(name);
        if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || name === '@require' || name === 'node:process.getBuiltinModule')) dependency(node, literal(node.arguments[0]));
        if (operation && !((operation === 'cp' || operation === 'cpSync') && copyDereferences(node))) {
          requireReview(node, operation, '此调用能创建链接或改名目录；请集成者逐调用点复核源码片段后决定，不按函数名整体放行');
        } else if (name.startsWith('node:child_process.')) {
          requireReview(node, name, '子进程运行的程序不在本检查范围内；请集成者逐调用点复核源码片段后决定，不按函数名整体放行');
        } else if (name.startsWith('node:vm.') || name.startsWith('node:wasi.') || name.startsWith('node:worker_threads.') || name.startsWith('node:cluster.') || name.split('.').includes('constructor') || dynamicEntrypoints.has(name)) {
          add(file, source, node, name, '动态代码或原生入口未被本检查覆盖；请改为清单内可静态核对的实现');
        } else if (name.startsWith('node:fs') && name.includes('<dynamic>')) add(file, source, node, name, '不能静态核对动态文件系统调用；请使用明确的接口后重跑检查');
      }
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
        const name = origin(node); const operation = name.startsWith('node:fs') ? mutation(name) : null;
        let expression: ts.Node = node;
        while (expression.parent && (ts.isPropertyAccessExpression(expression.parent) || ts.isElementAccessExpression(expression.parent) || ts.isParenthesizedExpression(expression.parent) || ts.isAsExpression(expression.parent) || ts.isNonNullExpression(expression.parent))) expression = expression.parent;
        const parent = expression.parent;
        const callee = parent && (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.expression === expression;
        const declaration = node.parent && (ts.isImportSpecifier(node.parent) || ts.isImportClause(node.parent) || ts.isNamespaceImport(node.parent) || ts.isBindingElement(node.parent) && node.parent.name === node || ts.isVariableDeclaration(node.parent) && node.parent.name === node);
        if ((operation || name.startsWith('node:fs') && name.includes('<dynamic>') || dynamicEntrypoints.has(name) || name.startsWith('node:child_process.') || name.startsWith('node:vm.') || name.startsWith('node:wasi.') || name.startsWith('node:worker_threads.') || name.startsWith('node:cluster.') || name.split('.').includes('constructor')) && !callee && !declaration) add(file, source, node, operation ?? name, '链接或改名接口被传递为值，调用点无法封闭核对；请改成明确的直接调用后交集成者复核');
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  for (const review of reviews) if (files.has(review.file) && reviewUses.get(review) !== 1) issues.push({ file: review.file, line: 1, operation: review.operation, reason: '已复核调用点不存在、片段变动或不唯一；请集成者重新核对并更新登记' });
  return { files: files.size, issues, reviewed: approved };
}

/** Static relative modules a client script names. Dynamic specifiers stay in the scan of the file that names them. */
function relativeModules(file: string, text: string): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  const names: string[] = [];
  const specifier = (node: ts.Expression | undefined) => { if (node && ts.isStringLiteralLike(node) && node.text.startsWith('.')) names.push(node.text); };
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) specifier(node.moduleSpecifier);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || ts.isIdentifier(node.expression) && node.expression.text === 'require')) specifier(node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return names;
}

/**
 * Client entry points are the tools tree and inline hooks. Hub sandbox modules under functions/ ship in the same
 * manifest but run only inside the Hub, so they are scanned when a client script actually imports them.
 */
export function clientSkillSources(files: ReadonlyMap<string, string>): Map<string, string> {
  const virtual = '/skill-static-check';
  const virtualFile = (...parts: string[]): string => posix.join(virtual, ...parts);
  const byResolved = new Map([...files].map(([file]) => [virtualFile(file), file]));
  const included = new Set<string>();
  const visit = (file: string): void => {
    if (included.has(file) || !files.has(file)) return;
    included.add(file);
    for (const name of relativeModules(file, files.get(file)!)) {
      const target = byResolved.get(virtualFile(file, '..', name));
      if (target) visit(target);
    }
  };
  for (const file of files.keys()) if (file.includes('/tools/') || file.includes('#')) visit(file);
  return new Map([...files].filter(([file]) => included.has(file)));
}

function hasCliEntrypointAst(file: string, text: string): boolean {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS);
  let hasExport = false;
  let hasCliHook = false;
  const visit = (node: ts.Node): void => {
    if (hasCliHook) return;
    if (
      ts.isExportDeclaration(node) ||
      ts.isExportAssignment(node) ||
      (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword))
    ) {
      hasExport = true;
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'process' && node.name.text === 'argv') ||
        (ts.isMetaProperty(node.expression) && node.name.text === 'main'))
    ) {
      hasCliHook = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hasCliHook || !hasExport;
}

function validateCliJsonBytes(bytes: Buffer): string | null {
  try { parseToolCliDeclaration(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); return null; }
  catch (error) { return error instanceof Error ? error.message : '工具声明 .cli.json 无效'; }
}

/** Reads the exact published bytes, including helpers and inline skill hooks; never follows a source link. */
export function scanSkillPack(directory: string, reviews: readonly CallReview[] = REVIEWED_SKILL_CALLS): ScriptAudit {
  const root = realpathSync(directory), manifest = JSON.parse(readFileSync(join(root, 'pack.json'), 'utf8')) as { id?: unknown; kind?: unknown; files?: Array<{ path: string; size: number; sha256: string }> };
  if (typeof manifest.id !== 'string' || typeof manifest.kind !== 'string' || !Array.isArray(manifest.files)) throw new Error('缺少可核对的包清单；请提供已发布目录和 pack.json 后重跑');
  const files = new Map<string, string>(), paths = new Set<string>();
  const cliDecls = new Set<string>(), cliIssues: ScriptIssue[] = [];
  for (const entry of manifest.files) {
    if (typeof entry.path !== 'string' || isAbsolute(entry.path) || entry.path.includes('\\') || entry.path.split('/').some(part => !part || part === '.' || part === '..') || paths.has(entry.path)) throw new Error('包清单含重复或越界路径；请重新取得已发布包后重跑');
    paths.add(entry.path); const target = resolve(root, entry.path);
    let parent = root;
    for (const part of relative(root, target).split(sep)) { parent = join(parent, part); if (lstatSync(parent).isSymbolicLink()) throw new Error('包清单文件经过软链接；请使用按摘要核对的真实发布目录'); }
    const bytes = readFileSync(target); if (bytes.length !== entry.size || digest(bytes) !== entry.sha256) throw new Error('包文件与清单摘要或长度不符；请重新取得原件后重跑，不扫描改过的副本');
    const file = `packs/${manifest.kind}/${manifest.id}/${entry.path}`;
    if (/\.[cm]?[jt]sx?$/.test(entry.path)) files.set(file, new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (entry.path.startsWith('tools/') && entry.path.endsWith('.cli.json')) {
      cliDecls.add(entry.path);
      const problem = validateCliJsonBytes(bytes);
      if (problem) cliIssues.push({ file, line: 1, operation: 'cli-declaration', reason: problem });
    }
    if (entry.path.endsWith('hooks.json')) {
      const hooks = JSON.parse(bytes.toString()).hooks;
      for (const [event, entries] of Object.entries(hooks ?? {})) {
        if (!Array.isArray(entries)) throw new Error('技能钩子声明不可读；请集成者核对发布清单');
        for (const [index, hook] of entries.entries()) {
          const match = typeof hook.command === 'string' ? /^node --input-type=module -e '([^']*)'$/.exec(hook.command) : null;
          if (!match) throw new Error('技能钩子命令尚不能静态核对；请改为可核对的内联 Node 源码或补充检查后重跑');
          files.set(`${file}#${event}/${index}`, match[1]);
        }
      }
    }
  }
  for (const declPath of cliDecls) {
    const toolPath = declPath.slice(0, -'.cli.json'.length) + '.ts';
    if (!paths.has(toolPath)) {
      cliIssues.push({ file: `packs/${manifest.kind}/${manifest.id}/${declPath}`, line: 1, operation: 'cli-declaration', reason: `找不到对应的工具脚本 ${toolPath}` });
    }
  }
  if (cliDecls.size > 0) {
    for (const rel of paths) {
      if (!rel.startsWith('tools/') || !rel.endsWith('.ts') || rel.endsWith('.test.ts')) continue;
      const full = `packs/${manifest.kind}/${manifest.id}/${rel}`;
      if (!hasCliEntrypointAst(full, files.get(full) ?? '')) continue;
      const expectedDecl = rel.slice(0, -'.ts'.length) + '.cli.json';
      if (!cliDecls.has(expectedDecl)) {
        cliIssues.push({ file: full, line: 1, operation: 'cli-declaration', reason: `缺少工具标准输入声明文件 ${expectedDecl}` });
      }
    }
  }
  const audit = scanSkillScripts(clientSkillSources(files), reviews);
  if (cliIssues.length > 0) return { ...audit, issues: [...audit.issues, ...cliIssues] };
  return audit;
}

if (import.meta.main) {
  try {
    const directories = process.argv.slice(2);
    if (!directories.length) throw new Error('缺少发布目录');
    let failed = false;
    for (const directory of directories) {
      const audit = scanSkillPack(directory);
      process.stdout.write(`静态检查：脚本 ${audit.files}；逐调用点复核 ${audit.reviewed.length}；未通过 ${audit.issues.length}\n`);
      for (const issue of audit.issues) process.stdout.write(`${issue.file}:${issue.line} ${issue.operation}：${issue.reason}${issue.snippetSha256 ? `（调用 ${issue.call}；片段摘要 ${issue.snippetSha256}）` : ''}\n`);
      failed ||= audit.issues.length > 0;
    }
    if (failed) process.exitCode = 1;
  } catch {
    process.stderr.write('技能脚本静态检查未完成；请提供与 pack.json 字节一致的完整发布目录，核对路径、清单和钩子格式后重跑\n');
    process.exitCode = 1;
  }
}
