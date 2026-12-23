// The Python scripts a plan carries, and the runner's two methods that run them on a test host: one runs a script and returns what it prints, the
// other reads what a script in the background has printed so far. Which methods these are, the hosts they reach and the sheet the workbook carries
// the scripts in are what the runner's rule declares; nothing here names a method.
import { bindArguments, hasBalancedCommandText } from './binding.ts';
import { importsScript, type PlanScript } from './generated/skills/command-tools/plan-lowering/host-script.ts';
import { runtimeMethod, sourceDocument, type RuntimeContract } from './runtime-contract.ts';
import type { RuntimeProfile } from './profile.ts';
import type { PlanSlots, PlanStep } from './slots.ts';
import { isRecord } from './text.ts';

export type { PlanScript };
export interface ScriptMethod { object: string; method: string; runs: boolean }
export interface ScriptMethods { methods: ScriptMethod[]; hosts: string[]; sheet: string; header: string[]; max_program: number; max_seconds: number }
export interface ScriptGap { document: string; pointer: string; message: string; verdict: 'fail' }

export const SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,59}\.py$/;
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
  return { methods, hosts: effect.hosts, sheet: effect.sheet, header: effect.headers, max_program: Number(effect.max_program), max_seconds: Number(effect.max_seconds) };
}

export interface ScriptCall { host: string; script: string; args: string; runs: boolean; background: boolean; seconds: number | null; wait: number | null; pointer: (name: string) => string }
/** What a step asks of a script, or null for any other step. */
export function scriptCall(contract: RuntimeContract, step: PlanStep, at: string, declared: ScriptMethods | null = scriptMethods(contract)): ScriptCall | null {
  const method = declared?.methods.find((item) => item.object === step.object && item.method === step.method), entry = method && runtimeMethod(contract, step.object, step.method);
  if (!method || !entry) return null;
  const bound = bindArguments(entry, step, at).values, value = (name: string) => bound.find((item) => item.name === name);
  const number = (name: string): number | null => { const text = String(value(name)?.value ?? ''); return /^\d{1,9}$/.test(text) ? Number(text) : null; };
  const [host, script, ...rest] = entry.parameters.map((parameter) => parameter.name), args = rest.find((name) => entry.authority!.parameters[name]?.role === 'script_argument');
  return {
    host: String(value(host!)?.value ?? ''), script: String(value(script!)?.value ?? ''), args: args === undefined ? '' : String(value(args)?.value ?? ''), runs: method.runs,
    background: number('background') === 1, seconds: number('timeout'), wait: number('wait'), pointer: (name) => value(name === 'host' ? host! : name === 'script' ? script! : name === 'args' ? args ?? '' : name)?.pointer ?? at,
  };
}

/** What is wrong with the scripts of a plan and the calls of them, found before any host is touched. The runner checks the same once more on its side. */
export function scriptGaps(contract: RuntimeContract, profile: RuntimeProfile, slots: PlanSlots): ScriptGap[] {
  const gaps: ScriptGap[] = [], note = (pointer: string, message: string) => gaps.push({ document: 'contract', pointer, message, verdict: 'fail' });
  const scripts = slots.scripts ?? [], declared = scriptMethods(contract);
  if (declared === null) {
    if (scripts.length) note('/scripts', '这个测试环境的执行器不能运行 Python 脚本：规则里没有这类方法。请改用主机命令，或把脚本写成 file 送到主机');
    return gaps;
  }
  const names = new Set<string>();
  for (const [i, script] of scripts.entries()) {
    if (!SCRIPT_NAME.test(script.name)) note(`/scripts/${i}/name`, `脚本名“${script.name}”不对：只用字母、数字、_ 和 -，以 .py 结尾，最长 63 个字符`);
    if (names.has(script.name)) note(`/scripts/${i}/name`, `脚本名 ${script.name} 重复`);
    names.add(script.name);
    if (script.program.length > declared.max_program) note(`/scripts/${i}/program`, `${script.name} 有 ${script.program.length} 个字符，最多 ${declared.max_program} 个；拆成几个脚本，互相 import`);
  }
  const reach = new Set(profile.hosts.map((host) => host.device).filter((host) => declared.hosts.includes(host))), started = new Set<string>(), used = new Set<string>();
  const have = [...names].join('、') || '空';
  for (const [index, step] of slots.steps.entries()) {
    const at = `/steps/${index}`, call = scriptCall(contract, step, at, declared);
    if (!call) continue;
    if (!reach.has(call.host)) note(call.pointer('host'), `没有测试主机“${call.host}”；可以运行脚本的有：${[...reach].join('、')}`);
    if (!names.has(call.script)) note(call.pointer('script'), `scripts 里没有“${call.script}”；现有：${have}`);
    used.add(call.script);
    const key = JSON.stringify([call.host, call.script]);
    if (!call.runs) {
      if (!started.has(key)) note(at, `前面没有在 ${call.host} 上后台运行 ${call.script}；先用 background 为 1 的一步启动它`);
      if (Object.hasOwn(step.keywords, 'wait') && (call.wait === null || call.wait > declared.max_seconds)) note(call.pointer('wait'), `wait 是 0 到 ${declared.max_seconds} 的整数秒`);
      continue;
    }
    if (!hasBalancedCommandText(call.args)) note(call.pointer('args'), '参数里的引号没有成对');
    if (Object.hasOwn(step.keywords, 'timeout') && (call.seconds === null || call.seconds < 1 || call.seconds > declared.max_seconds)) note(call.pointer('timeout'), `timeout 是 1 到 ${declared.max_seconds} 的整数秒`);
    if (Object.hasOwn(step.keywords, 'background') && !['0', '1'].includes(String(step.keywords.background))) note(call.pointer('background'), 'background 只写 0 或 1');
    if (call.background) started.add(key);
  }
  for (const [i, script] of scripts.entries()) {
    if (!used.has(script.name) && !scripts.some((other) => other !== script && importsScript(other.program, script.name))) note(`/scripts/${i}`, `没有步骤运行 ${script.name}，也没有别的脚本 import 它；删掉它，或补上运行它的步骤`);
  }
  return gaps;
}

/** The rows of the sheet of scripts, the cases in the order of the workbook. */
export const scriptRows = (cases: ReadonlyArray<{ autoid: string; scripts?: readonly PlanScript[] }>): string[][] => cases.flatMap(({ autoid, scripts }) => (scripts ?? []).map((script) => [autoid, script.name, script.purpose, script.program]));

/** What the writer of a plan is told of the scripts this environment runs: its own names, hosts and limits. */
export interface ScriptGuide { runs: string; signature: string; reads: string | null; hosts: string[]; max_program: number; max_seconds: number }
export function scriptGuide(contract: RuntimeContract, profile: RuntimeProfile): ScriptGuide | null {
  const declared = scriptMethods(contract), open = (method: ScriptMethod): boolean => profile.allowed.some((call) => call.object === method.object && call.method === method.method);
  const runs = declared?.methods.find((method) => method.runs && open(method)), reads = declared?.methods.find((method) => !method.runs && open(method)), hosts = profile.hosts.map((host) => host.device);
  if (!declared || !runs) return null;
  const entry = (sourceDocument(contract)!.entries as Array<Record<string, unknown>>).find((item) => item.e === runs.object && item.f === runs.method)!;
  return { runs: `${runs.object}.${runs.method}`, signature: isRecord(entry.signature) ? String(entry.signature.text) : '', reads: reads ? `${reads.object}.${reads.method}` : null,
    hosts: declared.hosts.filter((host) => hosts.includes(host)), max_program: declared.max_program, max_seconds: declared.max_seconds };
}
export function scriptGuideLines(guide: ScriptGuide | null | undefined): string[] {
  if (!guide) return [];
  const call = (name: string, args: string[], keywords: Record<string, number>): string => { const at = name.lastIndexOf('.'); return JSON.stringify({ object: name.slice(0, at), method: name.slice(at + 1), args, keywords }); };
  const [host = 'host'] = guide.hosts, seconds = Math.min(60, guide.max_seconds);
  return [
    `Python scripts on test hosts: ${guide.runs}${guide.signature} runs a script of the plan on ${guide.hosts.join(', ')}. Write a script for what no standard tool of the host does in one command: a server that answers in a given way, a client that keeps connections open, a count over many replies.`,
    `  · The program stands in the top-level scripts: [{"name": "hold.py", "purpose": "<one Chinese sentence for the people who read the workbook>", "program": "<the whole text, at most ${guide.max_program} characters>"}]. It has Python 3 and its standard library; host-reads/ tells which other packages a host has. A script may import another one of the case. Its place in the plan is not a step's file, and no shell command carries it.`,
    `  · A step runs it by its name: ${call(guide.runs, [host, 'hold.py', '${addr:vip} 80 20'], { timeout: seconds })}. The third argument is one string, split into sys.argv as a shell splits words, with nothing in it expanded. A text that holds both kinds of quotes belongs in the program.`,
    '  · The result is what the script prints, errors included, without an echo or a prompt: assertions read it directly. Print one line for each fact an assertion needs, with its number, such as "responses=20". A device may send requests of its own (health checks): a server that counts tells the requests of the case by a path or a header of their own.',
    `  · timeout is the longest time the script may run, in seconds, up to ${guide.max_seconds}. A script that reaches it, or ends with an exit status other than 0, fails the case, whatever the assertions find. End with 0 when the script did its work, also when the device answered otherwise than expected, and print what was seen.`,
    ...(guide.reads ? [`  · "background": 1 returns after one second with what is printed so far, and the script runs on: for a server, or for a client that stands while the device is queried. timeout then ends it, which is no failure. ${call(guide.reads, [host, 'hold.py'], { wait: 5 })} returns all it has printed by then; wait is the longest time to wait for its end. A script that is read while it runs prints its numbers whenever they change, not only at its end.`] : []),
    '  · When the case ends the executor stops what the scripts started and removes them: the plan has no cleanup step for them.',
  ];
}
