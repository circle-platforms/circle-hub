// What this compile left running on the test hosts. A case that is cut off in the middle leaves the process it had started there: a loop of one case of 20756 went on for a day, and its connections
// stood in what the device printed for three others. The checks of a plan refuse a loop without an end, but not a case that was cut off. Other people use the hosts as well: what is found is told,
// and nothing is ended.
import { isRecord } from './text.ts';

/** The one line that is read on a host: the processes whose command names something under /tmp, with their age. What else runs there is other people's. */
export const PROCESS_LINE = 'ps -eo pid,etime,args | grep -F /tmp/';

/** Where what was found is kept, in the directory of the host reads. */
export const HOSTS_LEFT_FILE = 'left.json';

/** A file under /tmp that a plan names on a test host, and the case of the plan. */
export interface HostFile { object: string; file: string; case: string }
const IN_TMP = /\/tmp\/([A-Za-z0-9_][A-Za-z0-9_.-]*[A-Za-z0-9_])/g;
/** The files the host commands of a plan as it was sent (slots.plan) name. A name of fewer than five characters is anybody's, and so is the cache of Python. */
export function filesOnHosts(plan: unknown, autoid: string, onHost: (object: string, method: string) => boolean): HostFile[] {
  const claim = isRecord(plan) && isRecord(plan.slots) && Array.isArray(plan.slots.plan) ? plan.slots.plan[0] : null, data = isRecord(claim) && isRecord(claim.data) ? claim.data : null;
  const calls = [...(Array.isArray(data?.blocks) ? data.blocks : []), ...(Array.isArray(data?.steps) ? data.steps : [])].filter(isRecord).map((one) => (isRecord(one.call) ? one.call : one));
  const found = new Map<string, HostFile>();
  for (const call of calls) {
    const object = String(call.object ?? '');
    if (!object || !onHost(object, String(call.method ?? ''))) continue;
    for (const [, name] of JSON.stringify(call.args ?? []).matchAll(IN_TMP)) {
      const file = name!.replace(/\.b64$/, '');
      if (file.length >= 5 && file !== '__pycache__') found.set(`${object} ${file}`, { object, file, case: autoid });
    }
  }
  return [...found.values()];
}

export interface LeftProcess { host: string; pid: string; age: string; command: string; file: string; cases: string[] }
const PROCESS = /^\s*(\d+)\s+((?:\d+-)?(?:\d+:)?\d+:\d+)\s+(.*\S)\s*$/;
/** The processes in a listing (PROCESS_LINE) of a host whose command names one of these files, the oldest name first. */
export function leftOnHost(host: string, listing: string, files: readonly HostFile[]): LeftProcess[] {
  const cases = Map.groupBy(files, (one) => one.file), names = [...cases.keys()].sort((a, b) => b.length - a.length);
  return listing.split(/\r?\n/).flatMap((line) => {
    const [, pid, age, command] = PROCESS.exec(line) ?? [], file = command === undefined ? undefined : names.find((name) => new RegExp(`(?<![A-Za-z0-9_.-])${name.replace(/[.]/g, '\\.')}(?![A-Za-z0-9_-])`).test(command));
    return file === undefined ? [] : [{ host, pid: pid!, age: age!, command: command!, file, cases: [...new Set(cases.get(file)!.map((one) => one.case))] }];
  });
}

const COMMAND_CHARS = 160, SHOWN = 6;
const clip = (text: string): string => (text.length > COMMAND_CHARS ? `${text.slice(0, COMMAND_CHARS)}...` : text);
/** For the log and the people who run the test environment. */
export const leftForPeople = (left: readonly LeftProcess[]): string => `测试主机上有这次编译的用例留下的 ${left.length} 个进程，可能影响后面的用例。工作流不会结束它们，请测试环境管理员处理：${left.slice(0, SHOWN).map((one) => `${one.host} 的进程 ${one.pid}（已运行 ${one.age}，用例 ${one.cases.join('、')} 的文件 ${one.file}）：${clip(one.command)}`).join('；')}${left.length > SHOWN ? `；另有 ${left.length - SHOWN} 个` : ''}`;
/** What is kept of the round the plan run `run` is of (HOSTS_LEFT_FILE); nothing where the file is of another one. */
export const keptLeft = (kept: unknown, run: string): LeftProcess[] => (isRecord(kept) && kept.schema === 'hosts-left@1' && kept.plan_run === run && Array.isArray(kept.left) ? (kept.left.filter(isRecord) as unknown as LeftProcess[]) : []);
/** For the analysis of a failure of the round. */
export const leftForModels = (left: readonly LeftProcess[]): string[] => (left.length ? ['## Processes that cases of this compile had left on the test hosts', 'They run a file that a plan of this compile had written there, and were running before a batch of this round was sent.',
  ...left.slice(0, SHOWN * 2).map((one) => `- host ${one.host}, pid ${one.pid}, running for ${one.age}, a file of case ${one.cases.join(', ')}: ${clip(one.command)}`)] : []);
