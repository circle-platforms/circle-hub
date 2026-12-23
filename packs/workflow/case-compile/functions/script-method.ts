// The Python scripts a plan carries, and the runner's two methods that run them on a test host: one runs a script and returns what it prints, the
// other reads what a script in the background has printed so far. Which methods these are, the hosts they reach and the sheet the workbook carries
// the scripts in are what the runner's rule declares; nothing here names a method.
import { bindArguments, hasBalancedCommandText } from './binding.ts';
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { namesScript, type PlanScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { cellTextProblem } from './generated/skills/runner-workbook/workbook-writer/workbook-rows.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import type { KeywordValue, PlanSlots, PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

export type { PlanScript };
export interface ScriptMethod { object: string; method: string; runs: boolean }
export interface ScriptMethods { methods: ScriptMethod[]; hosts: string[]; sheet: string; header: string[]; max_program: number; max_seconds: number; max_output?: number; max_args?: number }
/** message is for the people who read the check on the Hub, english for the model that writes the plan. */
export interface ScriptGap { document: string; pointer: string; message: string; english: string; verdict: 'fail' }

export const SCRIPT_NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,59}\.py$/;
const COLUMNS = 4;
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item !== '');

/** Null where the rule has no such methods, or does not declare them whole: a script is then nothing this runner takes. */
export function scriptMethods(contract: RuntimeContract): ScriptMethods | null {
  const document = sourceDocument(contract), runtime = isRecord(document?.runtime) ? document.runtime : {}, block = isRecord(runtime.block_model) ? runtime.block_model : {};
  if (!Array.isArray(block.script_methods) || !Array.isArray(document?.entries)) return null;
  const methods: ScriptMethod[] = [];
  let effect: Record<string, unknown> | null = null;
  for (const row of block.script_methods) {
    if (!isRecord(row)) return null;
    const entry = runtimeMethod(contract, String(row.object), String(row.method)), raw = document.entries.find((item) => isRecord(item) && item.e === row.object && item.f === row.method);
    if (!entry?.authority || !isRecord(raw) || !isRecord(raw.script_effect)) return null;
    const roles = entry.parameters.map((parameter) => entry.authority!.parameters[parameter.name]?.role);
    if (roles[0] !== 'script_host' || roles[1] !== 'script_name') return null;
    if (effect !== null && JSON.stringify(effect) !== JSON.stringify(raw.script_effect)) return null;
    effect = raw.script_effect;
    methods.push({ object: entry.object, method: entry.method, runs: roles.includes('script_argument') });
  }
  if (effect === null || !methods.some((item) => item.runs) || !texts(effect.hosts) || typeof effect.sheet !== 'string' || !effect.sheet || !texts(effect.headers) || effect.headers.length !== COLUMNS ||
      !Number.isSafeInteger(effect.max_program) || !Number.isSafeInteger(effect.max_seconds)) return null;
  return { methods, hosts: effect.hosts, sheet: effect.sheet, header: effect.headers, max_program: Number(effect.max_program), max_seconds: Number(effect.max_seconds), ...(Number.isSafeInteger(effect.max_output) ? { max_output: Number(effect.max_output) } : {}), ...(Number.isSafeInteger(effect.max_args) ? { max_args: Number(effect.max_args) } : {}) };
}
/** What an option of a script method is when a call leaves it out, as its signature says; undefined where it has none. */
const given = (contract: RuntimeContract, method: { object: string; method: string }, name: string): string | undefined => runtimeMethod(contract, method.object, method.method)?.parameters.some((parameter) => parameter.name === name)
  ? (sourceDocument(contract)!.entries as Array<Record<string, any>>).find((item) => item.e === method.object && item.f === method.method)?.signature?.parameters?.find((parameter: { name?: unknown }) => parameter.name === name)?.default ?? '' : undefined;

export interface ScriptCall { host: string; script: string; args: string; runs: boolean; background: boolean; option: (name: string) => KeywordValue | undefined; pointer: (name: string) => string }
/** What a step asks of a script, or null for any other step. */
export function scriptCall(contract: RuntimeContract, step: PlanStep, at: string, declared: ScriptMethods | null = scriptMethods(contract)): ScriptCall | null {
  const method = declared?.methods.find((item) => item.object === step.object && item.method === step.method), entry = method && runtimeMethod(contract, step.object, step.method);
  if (!method || !entry) return null;
  const bound = bindArguments(entry, step, at).values, value = (name: string) => bound.find((item) => item.name === name);
  const [host, script, ...rest] = entry.parameters.map((parameter) => parameter.name), args = rest.find((name) => entry.authority!.parameters[name]?.role === 'script_argument');
  return {
    host: String(value(host!)?.value ?? ''), script: String(value(script!)?.value ?? ''), args: args === undefined ? '' : String(value(args)?.value ?? ''), runs: method.runs,
    background: String(value('background')?.value) === '1', option: (name) => value(name)?.value, pointer: (name) => value(name === 'host' ? host! : name === 'script' ? script! : name === 'args' ? args ?? '' : name)?.pointer ?? at,
  };
}

/** Whether an option a call gives, by its name or by its place, is a whole number of seconds in these bounds. */
const seconds = (given: KeywordValue, from: number, to: number): boolean => /^\d{1,9}$/.test(String(given)) && Number(given) >= from && Number(given) <= to;
/** What is wrong with the scripts of a plan and the calls of them, found before any host is touched. The runner checks the same once more on its side. */
export function scriptGaps(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots): ScriptGap[] {
  const gaps: ScriptGap[] = [], note = (pointer: string, message: string, english: string) => gaps.push({ document: 'contract', pointer, message, english, verdict: 'fail' });
  const scripts = slots.scripts ?? [], declared = scriptMethods(contract);
  if (declared === null) {
    if (scripts.length) note('/scripts', '这个测试环境的执行器不能运行 Python 脚本：规则里没有这类方法。请改用主机命令，或把脚本写成 file 送到主机', 'the executor of this test environment runs no Python scripts: its rule has no such method. Use host commands, or send the script to the host as a file');
    return gaps;
  }
  const names = new Set<string>();
  for (const [i, script] of scripts.entries()) {
    if (!SCRIPT_NAME.test(script.name)) note(`/scripts/${i}/name`, `脚本名“${script.name}”不对：只用字母、数字、_ 和 -，不以 - 开头，以 .py 结尾，最长 63 个字符`, `"${script.name}" is no script name: letters, digits, _ and -, not beginning with -, ending in .py, at most 63 characters`);
    if (names.has(script.name)) note(`/scripts/${i}/name`, `脚本名 ${script.name} 重复`, `two scripts are named ${script.name}`);
    names.add(script.name);
    if (script.program.length > declared.max_program) note(`/scripts/${i}/program`, `${script.name} 有 ${script.program.length} 个字符，最多 ${declared.max_program} 个；拆成几个脚本，互相 import`, `${script.name} has ${script.program.length} characters, at most ${declared.max_program} are taken: split it into scripts that import each other`);
    // Both stand in a cell of the workbook. One cell that cannot hold its text keeps every case of the batch from its workbook.
    for (const [field, what] of [['purpose', '用途'], ['program', '程序']] as const) {
      const problem = cellTextProblem(script[field], FORMAT.max_cell_chars);
      if (!script[field].trim()) note(`/scripts/${i}/${field}`, `${script.name} 没有${field === 'purpose' ? '写用途' : '程序'}`, `${script.name} has no ${field}`);
      else if (problem && !(field === 'program' && script.program.length > declared.max_program)) note(`/scripts/${i}/${field}`, `${script.name} 的${what}${problem.message}`, `the ${field} of ${script.name} ${problem.english}`);
    }
  }
  const reach = new Set(profile.hosts.map((host) => host.device).filter((host) => declared.hosts.includes(host))), started = new Map<string, number>(), used = new Set<string>();
  const have = [...names].join('、') || '空', reads = declared.methods.filter((method) => !method.runs);
  for (const [index, step] of slots.steps.entries()) {
    const at = `/steps/${index}`, call = scriptCall(contract, step, at, declared);
    if (!call) continue;
    if (!reach.has(call.host)) note(call.pointer('host'), `没有测试主机“${call.host}”；可以运行脚本的有：${[...reach].join('、')}`, `there is no test host "${call.host}"; scripts run on ${[...reach].join(', ')}`);
    if (!names.has(call.script)) note(call.pointer('script'), `scripts 里没有“${call.script}”；现有：${have}`, `scripts has no "${call.script}"; it has ${[...names].join(', ') || 'none'}`);
    used.add(call.script);
    const key = JSON.stringify([call.host, call.script]), wait = call.option('wait'), timeout = call.option('timeout'), background = call.option('background'), times = started.get(key) ?? 0;
    if (!call.runs) {
      // The runner reads 0, its default, as no start named.
      const given = call.option('start'), start = Number(given ?? 0) === 0 ? undefined : given;
      if (!times) note(at, `前面没有在 ${call.host} 上后台运行 ${call.script}；先用 background 为 1 的一步启动它`, `no step before this one runs ${call.script} in the background on ${call.host}: start it with background 1`);
      else if (start !== undefined && !(Number.isSafeInteger(Number(start)) && Number(start) >= 1 && Number(start) <= times)) note(call.pointer('start'), `start 写的是 ${String(start)}；前面在 ${call.host} 上后台运行过 ${call.script} ${times} 次，写 1 到 ${times}`, `start is ${String(start)}, and ${call.script} was started in the background on ${call.host} ${times} time(s) before this step: give 1 to ${times}`);
      else if (times > 1 && start === undefined) note(at, `前面在 ${call.host} 上后台运行过 ${call.script} ${times} 次；用 start 写明读第几次的内容，从 1 起`, `${call.script} was started in the background on ${call.host} ${times} times before this step: say with start which one is read, from 1`);
      if (wait !== undefined && !seconds(wait, 0, declared.max_seconds)) note(call.pointer('wait'), `wait 是 0 到 ${declared.max_seconds} 的整数秒`, `wait is a whole number of seconds from 0 to ${declared.max_seconds}`);
      continue;
    }
    if (!hasBalancedCommandText(call.args)) note(call.pointer('args'), '参数里的引号没有成对', 'a quote in the arguments is not closed');
    if (declared.max_args !== undefined && call.args.length > declared.max_args) note(call.pointer('args'), `参数有 ${call.args.length} 个字符，最多 ${declared.max_args} 个；长的内容放到脚本里`, `the arguments have ${call.args.length} characters, at most ${declared.max_args} are taken: longer content belongs in the script`);
    if (timeout !== undefined && !seconds(timeout, 1, declared.max_seconds)) note(call.pointer('timeout'), `timeout 是 1 到 ${declared.max_seconds} 的整数秒`, `timeout is a whole number of seconds from 1 to ${declared.max_seconds}`);
    if (background !== undefined && !['0', '1'].includes(String(background))) note(call.pointer('background'), 'background 只写 0 或 1', 'background is 0 or 1');
    // The runner ends a script in the background at its limit and says nothing of it to the case. Of 81 starts in real plans 39 named no limit and were still needed after the one they got.
    if (call.background && timeout === undefined) note(at, `后台运行的 ${call.script} 没有写 timeout：到 ${given(contract, step, 'timeout') || '默认的'} 秒就停止。写上它要运行多少秒，最多 ${declared.max_seconds}`, `${call.script} runs in the background without a timeout: the runner stops it after ${given(contract, step, 'timeout') || 'its default number of'} seconds. Give the seconds it has to run, at most ${declared.max_seconds}`);
    if (call.background && times && !reads.some((method) => given(contract, method, 'start') !== undefined)) note(at, `前面已经在 ${call.host} 上后台运行过 ${call.script}，读取内容时分不清是哪一次；给第二个脚本另起一个名字`, `${call.script} already runs in the background on ${call.host} in this case, and this executor cannot tell the two outputs apart: give the second script another name`);
    if (call.background) started.set(key, times + 1);
  }
  for (const [i, script] of scripts.entries()) {
    if (!used.has(script.name) && !scripts.some((other) => other !== script && namesScript(other.program, script.name))) note(`/scripts/${i}`, `没有步骤运行 ${script.name}，别的脚本里也没有它的名字；删掉它，或补上运行它的步骤`, `no step runs ${script.name}, and no other script has its name: remove it, or add the step that runs it`);
  }
  return gaps;
}

/** The rows of the sheet of scripts, the cases in the order of the workbook. */
export const scriptRows = (cases: ReadonlyArray<{ autoid: string; scripts?: readonly PlanScript[] }>): string[][] => cases.flatMap(({ autoid, scripts }) => (scripts ?? []).map((script) => [autoid, script.name, script.purpose, script.program]));

/** What the writer of a plan is told of the scripts this environment runs: its own names, hosts and limits. */
export interface ScriptGuide { runs: string; signature: string; reads: string | null; hosts: string[]; max_program: number; max_seconds: number; max_output?: number; max_args?: number; again?: boolean; background_seconds?: string }
export function scriptGuide(contract: RuntimeContract, profile: RuntimeProfile): ScriptGuide | null {
  const declared = scriptMethods(contract), open = (method: ScriptMethod): boolean => profile.allowed.some((call) => call.object === method.object && call.method === method.method);
  const runs = declared?.methods.find((method) => method.runs && open(method)), reads = declared?.methods.find((method) => !method.runs && open(method)), hosts = profile.hosts.map((host) => host.device);
  if (!declared || !runs) return null;
  const entry = (sourceDocument(contract)!.entries as Array<Record<string, unknown>>).find((item) => item.e === runs.object && item.f === runs.method)!;
  return { runs: `${runs.object}.${runs.method}`, signature: isRecord(entry.signature) ? String(entry.signature.text) : '', reads: reads ? `${reads.object}.${reads.method}` : null,
    hosts: declared.hosts.filter((host) => hosts.includes(host)), max_program: declared.max_program, max_seconds: declared.max_seconds, ...(declared.max_output === undefined ? {} : { max_output: declared.max_output }), ...(declared.max_args === undefined ? {} : { max_args: declared.max_args }), ...(reads && given(contract, reads, 'start') !== undefined ? { again: true } : {}) };
}
export function scriptGuideLines(guide: ScriptGuide | null | undefined): string[] {
  if (!guide) return [];
  const call = (name: string, args: string[], keywords: Record<string, number>): string => { const at = name.lastIndexOf('.'); return JSON.stringify({ object: name.slice(0, at), method: name.slice(at + 1), args, keywords }); };
  const [host = 'host'] = guide.hosts, seconds = Math.min(60, guide.max_seconds);
  return [
    `Python scripts on test hosts: ${guide.runs}${guide.signature} runs a script of the plan on ${guide.hosts.join(', ')}.`,
    `  · The program is a file of its own beside the plan file, of at most ${guide.max_program} characters, and the top-level list scripts names it: [{"name": "hold.py", "purpose": "<one Chinese sentence for the people who read the workbook>"}]. It has Python 3 and its standard library; host-reads/python-<host>.txt lists the other packages of a host. A script may import another one of the case.`,
    `  · A step runs it by its name: ${call(guide.runs, [host, 'hold.py', '${addr:vip} 80 20'], { timeout: seconds })}. The third argument is one string, split into sys.argv as a shell splits words, with nothing in it expanded${guide.max_args === undefined ? '' : `, of at most ${guide.max_args} characters`}.`,
    `  · The result is what the script prints, errors included, without an echo or a prompt${guide.max_output === undefined ? '' : `: the last ${guide.max_output} bytes of it, under a line that says so when there was more`}.`,
    `  · timeout is the longest time the script may run, in seconds, up to ${guide.max_seconds}. A script that reaches it, or ends with an exit status other than 0, fails the case, whatever the assertions find.`,
    ...(guide.reads ? [`  · "background": 1 returns after one second with what is printed so far, and the script runs on until its timeout, which is then no failure and has to be given. ${call(guide.reads, [host, 'hold.py'], { wait: 5 })} returns all it has printed by then; wait is the longest time to wait for its end. ${guide.again ? 'Where a case started a script of one name on a host more than once, "start" says which start is read, from 1.' : 'In one case a host runs a script of one name in the background once.'}`] : []),
    '  · When the case ends the executor stops what the scripts started and removes them.',
  ];
}
