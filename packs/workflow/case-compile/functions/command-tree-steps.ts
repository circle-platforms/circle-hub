// The device commands of finished plans against the command tree that their run has locked, step by step: whether each stands in it, and whether it can be sent as the plan has it. The program decides, and no model is asked.
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { downloadedTree, loadRunObjects, writerTerms } from '../tools/check-plan.ts';
import { resolveRunDirectory } from '../tools/workspace-path.ts';
import { commandTreeAnswer, commandTreeCheck, type TreeAnswer } from './command-tree-verdict.ts';
import { readCommandPolicy, type CommandPolicy } from './generated/skills/command-tools/command-check/command-policy.ts';
import type { LockedTree } from './generated/skills/command-tools/command-check/catalog-selection.ts';
import { sha256 } from './generated/skills/run-tools/hub-client/index.ts';
import { readLateFile } from './late.ts';
import { expandValue } from './length-literals.ts';
import { parseManifest } from './manifest.ts';
import { confirmationSteps, deviceCommandLines } from './plan-commands.ts';
import { isPlanIr, isTreeCommand, lowerPlanIrRecord, PlanNotLowered } from './plan-ir.ts';
import { parseProfile, type RuntimeProfile } from './profile.ts';
import { parseRuntimeContract, type RuntimeContract } from './runtime-contract.ts';
import { readSlots, type PlanStep } from './slots.ts';
import { boundDocument } from './source-materials.ts';
import { CallFailure, englishFact, inEnglish, isRecord, type BothTexts } from './text.ts';

/** `undecided`: how many steps the tree has no conclusion on, which nobody else looks at. `steps` counts those with a device command, and `plans` the plans that are not declared as skipped. */
export interface CommandTreeSteps { plans: number; steps: number; undecided: number }
interface Executor { contract: RuntimeContract; profile: RuntimeProfile; commandPolicy: CommandPolicy | null }

const read = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8')) as unknown;
/** What tells the commands to a device from what goes to a host, and the answers of a dialogue from commands. Null where the run does not have it. */
async function executorOf(run: string, policy: unknown): Promise<Executor | null> {
  try {
    const sources = await read(join(run, 'sources.json')), fileOf = (slot: string): string | undefined => { const row = Array.isArray(sources) ? sources.find((one) => isRecord(one) && one.slot === slot && typeof one.file === 'string') : undefined; return isRecord(row) ? String(row.file) : undefined; };
    const document = async (name: string): Promise<unknown> => { const bytes = await readFile(join(run, name)); return boundDocument(bytes, sha256(bytes)); };
    const [contractFile, profileFile, inventory] = [fileOf('contract'), fileOf('profile'), fileOf('inventory')];
    if (contractFile === undefined || profileFile === undefined) return null;
    const contract = parseRuntimeContract(await document(contractFile)), beds = inventory === undefined ? null : parseManifest(await document(inventory));
    if (!contract.ok) return null;
    const profile = parseProfile(await document(profileFile), contract.contract, beds?.ok ? beds.beds : []);
    return profile.ok ? { contract: contract.contract, profile: profile.profile, commandPolicy: readCommandPolicy(policy) } : null;
  } catch { return null; }
}
async function itemsOf(run: string): Promise<Map<string, Record<string, unknown>>> {
  const items = new Map<string, Record<string, unknown>>();
  for (const name of (await readdir(join(run, 'items')).catch(() => [] as string[])).filter((one) => one.endsWith('.json')).sort()) { const item = await read(join(run, 'items', name)).catch(() => null); if (isRecord(item) && typeof item.id === 'string') items.set(item.id, item); }
  return items;
}
const FORM = '请先用 check-plan.ts 修正自动化用例的格式', IN_FORM = 'Write the plan in the shape check-plan.ts takes';

/** Refused where the tree refuses a command: people are told of it by its place in the plan as it is sent, the writer by the place in the file that he wrote, in which the steps of the program do not stand. */
export async function checkCommandTree(input: { plans: string; run: string }): Promise<CommandTreeSteps> {
  const run = resolveRunDirectory(input.run).lexical, frozen = await read(join(run, 'run.json')).then((value) => (isRecord(value) ? value : null), () => null), executor = await executorOf(run, frozen?.command_policy), items = await itemsOf(run);
  const objects = frozen === null ? undefined : await loadRunObjects(run, frozen).catch(() => undefined), late = frozen === null ? undefined : readLateFile(run, typeof frozen.run === 'string' ? frozen.run : undefined);
  let catalog: LockedTree | undefined, catalogProblem: { why: string; english: string } | undefined;
  if (frozen !== null) try { catalog = await downloadedTree(run, frozen); } catch (error) { catalogProblem = { why: `这次运行下载的命令树读不出来：${error instanceof Error ? error.message : String(error)}`, english: `the downloaded command tree cannot be read: ${englishFact(error)}` }; }
  const folder = resolve(input.plans), files = (await readdir(folder)).filter((name) => name.endsWith('.json') && !name.startsWith('.')).sort(), refused: BothTexts[] = [], found: CommandTreeSteps = { plans: 0, steps: 0, undecided: 0 };
  if (!files.length) throw new CallFailure('invalid_parameters', `目录 ${folder} 下没有自动化用例文件 (.json)`, '请先编写自动化用例再重试');
  for (const file of files) {
    const plan = await read(join(folder, file));
    if (!isRecord(plan)) throw new CallFailure('invalid_parameters', `自动化用例文件 ${file} 顶层必须是 JSON 对象`, '请修正自动化用例文件后重试', inEnglish(`${file} is no JSON object`, 'Write the plan as one JSON object'));
    if (plan.handling === 'skipped') continue;
    found.plans++;
    const id = String(plan.item ?? ''), item = items.get(id), bound = { ...(catalog === undefined ? {} : { catalog }), ...(late === undefined ? {} : { late }), ...(objects === undefined ? {} : { objects }) };
    let sent = expandValue(plan).value;
    if (isPlanIr(sent)) {
      if (frozen === null) throw new CallFailure('not_found', `${input.run} 里没有这次运行的 run.json，自动化用例 ${file} 展开不成要提交的格式`, '重新下载这次脚本编写运行后重试');
      const lowered = lowerPlanIrRecord(sent, { run: frozen, ...(item === undefined ? {} : { item }), ...bound });
      if (!lowered.ok) throw new PlanNotLowered(file, lowered.problems);
      sent = lowered.value;
    }
    const first: unknown = isRecord(sent) && isRecord(sent.slots) && Array.isArray(sent.slots.plan) ? sent.slots.plan[0] : undefined;
    if (!isRecord(sent) || !isRecord(sent.slots) || first === undefined) throw new CallFailure('invalid_parameters', `自动化用例文件 ${file} 缺少 slots.plan[0]`, FORM, inEnglish(`${file} has no slots.plan[0]`, IN_FORM));
    const slots = readSlots(isRecord(first) ? first.data : null);
    if (!slots.ok) throw new CallFailure('invalid_parameters', `自动化用例文件 ${file} 的结构检查没有通过：${slots.problems.map((one) => one.message).join('；')}`, FORM, inEnglish(`the structure of ${file} is refused: ${slots.problems.map((one) => `${one.pointer || '/'}: ${one.english}`).join('; ')}`, IN_FORM));
    const terms = writerTerms(sent, slots.slots), dialogue = executor ? confirmationSteps(executor.contract, executor.profile, slots.slots, executor.commandPolicy, (word) => isTreeCommand(catalog, word)).answers : new Set<number>();
    const toDevice = executor ? new Set(deviceCommandLines(executor.contract, executor.profile, slots.slots, dialogue).map(({ pointer }) => pointer.split('/')[2])) : null;
    const check = commandTreeCheck({ run: frozen, item: id, slots: sent.slots, ...bound, ...(catalogProblem === undefined ? {} : { catalogProblem }) });
    for (const [n, step] of slots.slots.steps.entries()) {
      const command = dialogue.has(n) || toDevice !== null && !toDevice.has(String(n)) ? undefined : commandOf(step), pointer = step.origin ?? `/steps/${n}`;
      if (command === undefined) continue;
      const answer: TreeAnswer = commandTreeAnswer(check, pointer), problem = answer.status === 'refused' ? answer.problems?.[0] : undefined;
      found.steps++;
      if (answer.status !== 'refused') { if (answer.status !== 'accepted') found.undecided++; continue; }
      const english = problem?.english ?? problem?.message ?? 'the command tree check refuses it', told = terms?.problems([{ pointer: problem?.pointer ?? pointer, message: english }])[0] ?? { pointer: problem?.pointer ?? pointer, message: english };
      refused.push({ message: `${file}:${pointer} 命令树检查未通过（${command}；${problem?.message ?? '没有说明'}）`, english: `${file} ${told.pointer}, ${JSON.stringify(command)}: ${told.message}` });
    }
  }
  if (refused.length) throw new CallFailure('invalid_parameters', `命令验证未通过（阻断 ${refused.length} 处）：${refused.map((one) => one.message).join('；')}`, '请按所列问题修正这些命令（check-plan.ts 的 commands_catalog 报同样的问题）',
    inEnglish(`${refused.length} command(s) did not pass the command check: ${refused.map((one) => one.english).join('; ')}`, 'Correct these commands as the check says; check-plan.ts names the same under commands_catalog'));
  return found;
}
/** The first line that a step sends to its device; undefined where it sends none. */
function commandOf(step: PlanStep): string | undefined {
  return step.block_kind === 'SLEEP' || step.block_kind === 'SELECT_CELL' ? undefined : step.args.flatMap((one) => (typeof one === 'string' ? one.split(/\r?\n/) : [])).map((line) => line.trim()).find(Boolean);
}
