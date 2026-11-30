// What an administrator does with the stored definition of one executor without having the whole definition file: read it
// out (`executor show`) and change the one field a repair is about (`executor documents`, `executor warrant`). Until now the
// definition could not be read out and every change took a whole file (`executor update`), so a registration that lacked the
// name of one document could be repaired only by someone who had the file (open item of 2026-11-30).
//
// `show` prints the source definition the registry stores, never the definition it resolves to. In the source a credential
// is a reference to a named secret (`${secret:NAME}`) and an ordinary variable stays a reference (`${var:NAME}`); the
// registry refuses to read a definition that holds anything that looks like a credential (`readSource` checks every one it
// reads), so no value of a secret reaches the output.
//
// `documents` and `warrant` change `/input_documents` and `/proof/warrant_id` and nothing else. The new source is read, checked
// and written as `executor update` does it (`ExecutorRegistry.amend`), and the write holds only while the definition is still
// the one the change was made on, so a change made meanwhile (by a publication that moved the verification function, say) is
// never taken back.
import { ExecutorSource, packWarrant, type ExecutorRegistry, type RegisteredExecutor } from '../dispatch/api.ts';
import { canonicalize, RecordsError, type Principal } from '../records/api.ts';
import { jsonSafe } from './assemble/terminal.ts';
import { CliError, UsageError } from './errors.ts';

interface Output {
  out(line: string): void;
  err(line: string): void;
}

/** What each command needs of the registry: the source in force, and the checked change of one part of it. */
type Registry = Pick<ExecutorRegistry, 'readSource' | 'amend'>;

/** Prints what the command did to the registration, as `executor update` prints it. */
type Report = (executor: RegisteredExecutor) => Promise<void>;

// The shapes are the schema's: the slot and the document name are written here as the registration checks them.
const documentsField = ExecutorSource.shape.input_documents;
const slotWritten = (slot: string): boolean => documentsField.safeParse({ [slot]: 'x' }).success;
const nameWritten = (name: string): boolean => documentsField.safeParse({ x: name }).success;
const WARRANT = /^[^\s\u0000-\u001f\u007f]{1,300}$/u;

const listed = (documents: Readonly<Record<string, string>>): string => Object.entries(documents).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([slot, name]) => `${slot}=${name}`).join('、') || '没有登记';
const notFound = (id: string): CliError => new CliError(`未找到：没有执行器 ${id}。`, '先用 circle-hub executor list 核对执行器编号。');

/** `executor show`: the stored definition as JSON (`--json`), or what a repair looks at, with the way to read the rest. */
export async function showExecutor(output: Output, registry: Pick<ExecutorRegistry, 'readSource'>, id: string, json: boolean): Promise<void> {
  const current = await registry.readSource(id);
  if (current === null) throw notFound(id);
  const { source } = current;
  if (json) {
    // One printed line per line of the JSON, which the console joins into the file it offers; jsonSafe keeps the JSON a JSON.
    for (const line of jsonSafe(JSON.stringify(source, null, 2)).split('\n')) output.out(line);
    return;
  }
  output.out(`执行器编号 ${id}；定义摘要 ${current.digest}；启用 ${Number(source.enabled)}`);
  output.out(`测试环境 ${source.target}；工作流 ${source.proof.package}`);
  output.out(`指定的核验函数 ${source.proof.warrant_id ?? '没有指定'}`);
  output.out(`输入槽文档 ${listed(source.input_documents ?? {})}`);
  output.out(`凭据引用 ${source.credential ?? '没有引用密钥'}`);
  output.out(`整份定义用 circle-hub executor show ${id} --json 读出；凭据和变量在里面只是引用，没有密钥的值。`);
}

/** The words of `executor documents` after the executor: `<slot>=<document>` to register or change a slot, `--remove` to drop one. */
export function documentChange(words: readonly string[], remove: readonly string[]): { set: Record<string, string>; remove: string[] } {
  if (words.length === 0 && remove.length === 0) throw new UsageError('参数无效：没有给出要改的输入槽。每个输入槽写成 <槽位>=<文档名>，去掉一个输入槽用 --remove=<槽位>。');
  const set: Record<string, string> = {};
  for (const word of words) {
    const at = word.indexOf('=');
    const slot = word.slice(0, at), name = word.slice(at + 1);
    if (at <= 0 || name === '') throw new UsageError(`参数无效：「${word.slice(0, 80)}」不是 <槽位>=<文档名>。请逐个写成 <槽位>=<文档名>。`);
    if (!slotWritten(slot)) throw new UsageError(`参数无效：输入槽「${slot.slice(0, 80)}」的写法不对。槽位以小写字母开头，只用小写字母、数字和下划线。`);
    if (!nameWritten(name)) throw new UsageError(`参数无效：文档名「${name.slice(0, 80)}」的写法不对。文档名以小写字母开头，只用小写字母、数字和连字符，至多 64 个字符。`);
    if (Object.hasOwn(set, slot)) throw new UsageError(`参数无效：输入槽 ${slot} 写了两次。每个输入槽只写一次。`);
    set[slot] = name;
  }
  for (const slot of remove) {
    if (Object.hasOwn(set, slot)) throw new UsageError(`参数无效：输入槽 ${slot} 既要登记又要去掉。只留一种。`);
  }
  return { set, remove: [...new Set(remove)] };
}

/** `executor documents`: registers, changes or drops the named documents of some input slots; every other slot and field stays. */
export async function changeDocuments(output: Output, registry: Registry, by: Principal, id: string, words: readonly string[], remove: readonly string[], report: Report): Promise<void> {
  const wanted = documentChange(words, remove);
  const found = await registry.readSource(id);
  if (found === null) throw notFound(id);
  let changed;
  try {
    changed = await amendDocuments(registry, by, id, wanted);
  } catch (error) {
    // The slots are checked against the version of the workflow the executor's verification function names; a newer version
    // replaced it when the Hub no longer has it, and the function has to move first.
    if (error instanceof RecordsError && error.code === 'SOURCE_ABSENT' && error.message.startsWith('未找到：没有已发布的工作流')) {
      throw new CliError(error.message, `这台执行器指定的核验函数是 ${found.source.proof.warrant_id ?? '没有指定'}。它指着的版本已被新版本换掉的话，先执行 circle-hub executor warrant ${id} <现行版本的核验函数>，再执行这条命令。`);
    }
    throw error;
  }
  const { before, after } = changed;
  const was = before.input_documents ?? {};
  if (after === null) {
    output.out(`输入槽文档没有改：已经是 ${listed(was)}`);
    return;
  }
  const now = after.source.input_documents ?? {};
  for (const slot of [...new Set([...Object.keys(was), ...Object.keys(now)])].sort()) {
    if (was[slot] === now[slot]) continue;
    output.out(!Object.hasOwn(now, slot) ? `输入槽 ${slot}：去掉（原来是 ${was[slot]}）` : !Object.hasOwn(was, slot) ? `输入槽 ${slot}：登记 ${now[slot]}` : `输入槽 ${slot}：由 ${was[slot]} 改为 ${now[slot]}`);
  }
  await report(after);
  output.out(`输入槽文档 ${listed(now)}`);
}

/** The checked change of `/input_documents` alone: the slots to register or change, then the slots to drop. */
function amendDocuments(registry: Registry, by: Principal, id: string, wanted: { set: Record<string, string>; remove: string[] }) {
  return registry.amend(by, id, (source) => {
    const registered = source.input_documents ?? {};
    const missing = wanted.remove.filter((slot) => !Object.hasOwn(registered, slot));
    if (missing.length > 0) throw new CliError(`参数无效：输入槽 ${missing.join('、')} 没有登记，不能去掉。`, `这台执行器登记的输入槽文档：${listed(registered)}。`);
    const next: Record<string, string> = { ...registered, ...wanted.set };
    for (const slot of wanted.remove) delete next[slot];
    if (canonicalize(next) === canonicalize(registered)) return null;
    const { input_documents: _replaced, ...rest } = source;
    return Object.keys(next).length === 0 ? rest : { ...rest, input_documents: next };
  }, '管理员用 executor documents 只改输入槽文档');
}

/** `executor warrant`: names another verification function (`/proof/warrant_id`); every other field stays. */
export async function changeWarrant(output: Output, registry: Registry, by: Principal, id: string, warrant: string, report: Report): Promise<void> {
  if (!WARRANT.test(warrant)) throw new UsageError('参数无效：核验函数的写法不对。写成 <工作流>.<检查>@<版本>，例如 flow-a.check_b@1.2.3。');
  if ((await registry.readSource(id)) === null) throw notFound(id);
  const { before, after } = await registry.amend(by, id, (source) => (source.proof.warrant_id === warrant ? null : { ...source, proof: { ...source.proof, warrant_id: warrant } }), '管理员用 executor warrant 只改指定的核验函数');
  if (after === null) {
    output.out(`指定的核验函数没有改：已经是 ${warrant}`);
    return;
  }
  // A function of a workflow follows the workflow's versions with each publication; any other identity stays as it is written.
  if (packWarrant(warrant) === null) output.err(`注意：${warrant.slice(0, 120)} 不是 <工作流>.<检查>@<版本> 的写法，发布工作流的新版本时不会随版本更新。`);
  output.out(`指定的核验函数由 ${before.proof.warrant_id ?? '没有指定'} 改为 ${warrant}`);
  await report(after);
}
