// Measures the audit of plans on plans whose faults are known: with the text in force and with a new one, before a text of the audit changes. A plan goes back to its writer only when two auditors refuse it,
// so what counts is how many faulty plans two of them send back and how many sound ones. From 23 to 24 December 2026 one rule of the auditors was turned round within 14 hours, without a number.
//   node scripts/real/audit-set.ts run --set <folder> --out <folder> --circle <folder> --home <folder> --model <id> [--tree <checkout>] [--width 12] [--only <id,id>] [--both]
//   node scripts/real/audit-set.ts report --set <folder> --out <folder> [--against <results.json of another text>]
//   node scripts/real/audit-set.ts collect --set <folder> --work <copy of the work folder of a compile> --group <name>
// The set holds real plans and is kept outside the repository: labels.json has {"<id>": {"group", "truth", "why"?}} with "fault", "sound", "disputed" or "passed" for truth; plans/<id>.json has {item, record, plan, fields,
// run_groups, note?}, the note as the pipeline gives it to the auditor; scope.md has the request of the user as an audit task shows it. `collect` adds the plans of a compile that passed on the device, which nobody has
// labelled: people look at those that both auditors refuse. A plan that somebody has labelled stays as it is, with its label. `collect` takes a copy, because the self-check of a plan keeps what it read beside the run.
// --circle is a release folder of Circle (runtime/node, app/dist/cli.js), --home a scratch folder of Circle with the key of the model and no MCP server. The model is a real one. --tree is the checkout whose text is
// measured, this one by default, with its packs prepared. A run that was cut goes on where it stopped.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { outsideGit } from './gold/catalog-marks.ts';

export type Truth = 'fault' | 'sound' | 'disputed' | 'passed';
export interface Label { group: string; truth: Truth; why?: string }
/** One audit: `back` says whether it refused the plan, `why` has the reason in the words of the auditor, and `given_sha256` is of what it was given to read: its role, the brief and the note. */
export interface Audit { id: string; n: number; given_sha256: string; back: boolean; why: string; seconds: number }
export interface Results { schema: 'audit-set-results@1'; pack: string; commit: string; model: string; audits: Audit[] }

/** What becomes of a plan: two auditors that refuse it send it back, one that releases it lets it go, and before either it is open. */
export function outcome(audits: readonly Audit[], id: string): 'back' | 'released' | 'open' {
  const own = audits.filter((one) => one.id === id && one.n <= 2);
  return own.some((one) => !one.back) ? 'released' : own.length >= 2 ? 'back' : 'open';
}
/** The audits that are still to do, those that decide something first: a second one is asked for a plan that the first refused, and for the others only where `both` wants the share of single auditors. */
export function due(ids: readonly string[], audits: readonly Audit[], both: boolean): Array<{ id: string; n: number }> {
  const has = (id: string, n: number): Audit | undefined => audits.find((one) => one.id === id && one.n === n);
  return [...ids.filter((id) => has(id, 1)?.back && !has(id, 2)).map((id) => ({ id, n: 2 })), ...ids.filter((id) => !has(id, 1)).map((id) => ({ id, n: 1 })), ...(both ? ids.filter((id) => has(id, 1)?.back === false && !has(id, 2)).map((id) => ({ id, n: 2 })) : [])];
}
export interface Row { group: string; truth: Truth; plans: number; back: string[]; released: string[]; open: string[]; refused: number; audits: number }
export function tally(labels: Readonly<Record<string, Label>>, audits: readonly Audit[]): Row[] {
  const rows = new Map<string, Row>();
  for (const [id, { group, truth }] of Object.entries(labels)) {
    const row = rows.get(`${group}/${truth}`) ?? { group, truth, plans: 0, back: [], released: [], open: [], refused: 0, audits: 0 }, own = audits.filter((one) => one.id === id && one.n <= 2);
    row.plans++; row[outcome(audits, id)].push(id); row.refused += own.filter((one) => one.back).length; row.audits += own.length;
    rows.set(`${group}/${truth}`, row);
  }
  return [...rows.values()];
}

const TRUTH: Readonly<Record<Truth, string>> = { fault: '有毛病', sound: '没有毛病', disputed: '有争议', passed: '测试执行通过过，没有标注' };
const names = (ids: readonly string[]): string => (ids.length ? ids.join('、') : '无');
/** For the people who decide on the text: the numbers, the plans where the audit and the label differ with the words of the auditors, and what differs from the text before. */
export function reportLines(labels: Readonly<Record<string, Label>>, results: Results, before?: Results): string[] {
  const rows = tally(labels, results.audits), sum = (truth: Truth, key: 'back' | 'released' | 'open'): number => rows.filter((row) => row.truth === truth).reduce((n, row) => n + row[key].length, 0), wrong = (id: string): Audit[] => results.audits.filter((one) => one.id === id && one.n <= 2);
  const ids = (truth: Truth, key: 'back' | 'released'): string[] => rows.filter((row) => row.truth === truth).flatMap((row) => row[key]), missed = ids('fault', 'released'), returned = ids('sound', 'back'), unlabelled = ids('passed', 'back');
  const single = (truth: Truth): string => { const own = rows.filter((row) => row.truth === truth); return `${own.reduce((n, row) => n + row.refused, 0)}/${own.reduce((n, row) => n + row.audits, 0)}`; };
  const changed = before ? Object.keys(labels).flatMap((id) => { const [then, now] = [outcome(before.audits, id), outcome(results.audits, id)]; return then === now || then === 'open' || now === 'open' ? [] : [`${id}（${TRUTH[labels[id]!.truth]}）：${then === 'back' ? '以前退回，现在放行' : '以前放行，现在退回'}`]; }) : [];
  return [
    `审核文字：${results.pack}，提交 ${results.commit}；模型 ${results.model}；共 ${results.audits.length} 次审核。两位审核子代理都退回，才算退回。`,
    `有毛病的自动化用例：退回 ${sum('fault', 'back')} 份，放行 ${sum('fault', 'released')} 份，没有判完 ${sum('fault', 'open')} 份。单个审核子代理退回 ${single('fault')} 次。`,
    `没有毛病的自动化用例：误退 ${sum('sound', 'back')} 份，放行 ${sum('sound', 'released')} 份，没有判完 ${sum('sound', 'open')} 份。单个审核子代理误退 ${single('sound')} 次。`,
    ...rows.map((row) => `  ${row.group}（${TRUTH[row.truth]}，${row.plans} 份）：退回 ${row.back.length}，放行 ${row.released.length}${row.open.length ? `，没有判完 ${row.open.length}` : ''}；单个审核子代理退回 ${row.refused}/${row.audits}`),
    `有毛病却放行的：${names(missed)}`, `没有毛病却退回的：${names(returned)}`, ...(rows.some((row) => row.truth === 'passed') ? [`测试执行通过过、没有标注，两位都退回的：${names(unlabelled)}`] : []),
    ...(before ? [`和 ${before.pack}（提交 ${before.commit}）相比，结果不同的 ${changed.length} 份：`, ...changed.map((line) => `  ${line}`)] : []),
    ...(missed.length || returned.length || unlabelled.length ? ['请逐份看这些审核子代理的原话，再决定是审核文字不对，还是自动化用例或标注不对：', ...[...missed, ...returned, ...unlabelled].flatMap((id) => wrong(id).map((one) => `  ${id} 第 ${one.n} 位（${one.back ? '退回' : '放行'}）：${one.why}`))] : []),
  ];
}

const ROOT = fileURLToPath(new URL('../../', import.meta.url)), WORKFLOW = 'packs/workflow/case-compile', SKILL = 'packs/skill/case-fidelity', AUDITOR = `${SKILL}/agents/fidelity-auditor.md`;
/** The module with the texts of the audit, and its copy in the workflow pack: a compile makes its briefs from the copy, and so does this script. */
const TEXTS = `${SKILL}/functions/modules/fidelity-audit`, EMBEDDED = `${WORKFLOW}/functions/generated/skills/case-fidelity/fidelity-audit`;
const read = (path: string): any => JSON.parse(readFileSync(path, 'utf8')), sha = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
const write = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); writeFileSync(path, text, { mode: 0o600 }); };
const kept = (out: string): Results | undefined => (existsSync(join(out, 'results.json')) ? (read(join(out, 'results.json')) as Results) : undefined);

/** The files of that module whose copy is another one: who changes a text and does not prepare the packs would measure the text before under the name of the new one. */
export const staleCopies = (tree: string): string[] => readdirSync(join(tree, EMBEDDED)).filter((name) => !readFileSync(join(tree, EMBEDDED, name)).equals(readFileSync(join(tree, TEXTS, name))));
/** Whether two paths lead to one folder, whatever links and whatever case they are written with. */
export function sameFolder(...paths: [string, string]): boolean {
  const [one, other] = paths.map((path) => (existsSync(path) ? statSync(path) : undefined));
  return one !== undefined && other !== undefined && one.dev === other.dev && one.ino === other.ino;
}

function labelsOf(set: string): Record<string, Label> {
  const labels = read(join(set, 'labels.json')) as Record<string, Label>, without = Object.keys(labels).filter((id) => !existsSync(join(set, 'plans', `${id}.json`)));
  if (without.length) throw new Error(`题目集里没有这些自动化用例：${without.join('、')}`);
  return labels;
}

interface RunOptions { set: string; out: string; circle: string; home: string; model: string; tree: string; width: number; only?: string[]; both: boolean }
async function run(options: RunOptions): Promise<void> {
  const { set, out, circle, home, model, tree, width, both } = options, labels = labelsOf(set), ids = Object.keys(labels).filter((id) => !options.only || options.only.includes(id));
  const unknown = options.only?.filter((id) => !Object.hasOwn(labels, id)) ?? [], [node, cli] = [join(circle, 'runtime/node'), join(circle, 'app/dist/cli.js')], stale = staleCopies(tree);
  if (unknown.length) throw new Error(`题目集里没有 --only 写的这些编号：${unknown.join('、')}`);
  if (!Number.isInteger(width) || width < 1) throw new Error(`--width 要写正整数，这次是 ${width}`);
  if (![node, cli].every(existsSync)) throw new Error(`--circle 里没有 runtime/node 或 app/dist/cli.js：${circle}。请写 Circle 的发布目录`);
  if (stale.length) throw new Error(`工作流内嵌的审核模块和 skill 里的不一样（${stale.join('、')}），审核子代理读到的是内嵌的那一份。请先运行 node tools/prepare-packs.ts ${SKILL} ${WORKFLOW}`);
  if (sameFolder(home, join(homedir(), '.circle'))) throw new Error('--home 不能是您自己的 Circle 目录，请另建一个试验用的');
  if (!existsSync(join(home, 'settings.json'))) throw new Error(`--home 里没有 settings.json：${home}。请写配置好模型的 Circle 目录`);
  const servers = Object.keys(read(join(home, 'settings.json')).mcpServers ?? {});
  if (servers.length) throw new Error(`--home 里配置了 MCP 服务端（${servers.join('、')}）。审核只看题目，请先去掉`);
  const auditor = readFileSync(join(tree, AUDITOR), 'utf8'), says = auditor.split('---').slice(2).join('---').trim() + '\n', tools = /^tools: (.+)$/m.exec(auditor)![1]!.replaceAll(' ', '');
  const { fidelityBrief, fidelityScope, briefText, fidelityJudgmentProblems } = await import(pathToFileURL(join(tree, WORKFLOW, 'functions/fidelity.ts')).href) as typeof import('../../packs/workflow/case-compile/functions/fidelity.ts');
  const briefs = new Map(Object.keys(labels).map((id) => {
    const one = read(join(set, 'plans', `${id}.json`)), note = one.note as string | undefined, brief = fidelityBrief(one.item, one.record, one.plan, fidelityScope(one.fields, { groups: one.run_groups }))!;
    return [id, { note, brief, given_sha256: sha(JSON.stringify([says, note ?? null, brief.brief_sha256])) }];
  }));
  // What was measured before counts only where an auditor would be given the same to read today. A digest of the source would change with a comment, and miss the copy that the briefs are made from.
  const before = kept(out), others = before?.audits.filter((one) => briefs.has(one.id) && briefs.get(one.id)!.given_sha256 !== one.given_sha256) ?? [];
  if (before && before.model !== model) throw new Error(`${out} 里是模型 ${before.model} 的结果，请换一个 --out`);
  if (others.length) throw new Error(`${out} 里有 ${others.length} 次审核读的不是现在的审核文字，或者自动化用例后来改过，请换一个 --out`);
  const manifest = read(join(tree, WORKFLOW, 'pack.json')) as { files: Array<{ path: string }> };
  const git = (...args: string[]): string => spawnSync('git', ['-C', tree, ...args], { encoding: 'utf8' }).stdout.trim(), skill = read(join(tree, SKILL, 'pack.json')) as { id: string; version: string };
  const results: Results = before ?? { schema: 'audit-set-results@1', pack: `${skill.id}@${skill.version}`, commit: `${git('rev-parse', '--short=10', 'HEAD')}${git('status', '--porcelain', '--', 'packs') ? '（另有未提交的改动）' : ''}`, model, audits: [] };
  // An auditor works with the files of the pack as they are published, not with a checkout and its tests.
  const pack = join(out, 'pack'), role = join(out, 'role.md');
  if (!before) for (const { path } of [...manifest.files, { path: 'pack.json' }]) { mkdirSync(dirname(join(pack, path)), { recursive: true }); copyFileSync(join(tree, WORKFLOW, path), join(pack, path)); }
  write(role, says);

  const audit = async (id: string, n: number): Promise<Audit | null> => {
    const { brief, note, given_sha256 } = briefs.get(id)!, folder = join(out, 'audits', `${id}-${n}`), file = `cases/1/audit/1.${brief.brief_sha256.slice(0, 8)}.brief.json`, verdict = file.replace('.brief.', '.verdict.'), started = Date.now();
    write(join(folder, file), briefText(brief)); write(join(folder, 'scope.md'), existsSync(join(set, 'scope.md')) ? readFileSync(join(set, 'scope.md'), 'utf8') : 'Compile this case.\n'); mkdirSync(join(folder, 'tasks/audit'), { recursive: true });
    const task = spawnSync(process.execPath, [join(pack, 'tools/task-brief.ts'), '--role', 'fidelity', '--case', '1.json', '--brief', file, '--out', verdict, '--task-file', 'tasks/audit/1-1-1.md', ...(note ? ['--note', note] : [])], { cwd: folder, encoding: 'utf8' });
    if (task.status !== 0) throw new Error(`${id} 的审核任务没有生成：${task.stderr.slice(-300)}`);
    const child = spawn(node, [cli, '-p', task.stdout.trim(), '--session-id', `audit-set-${sha(folder).slice(0, 8)}-${started}`, '--system-prompt', role, '--no-context-files', '--tools', tools, '--yolo', '--trust', '-m', model],
      { cwd: folder, env: { ...process.env, HOME: join(out, 'user'), CIRCLE_HOME: home, CIRCLE_NO_MODELS_REFRESH: '1', CIRCLE_NO_UPDATE_CHECK: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part: Buffer) => { said += part.toString(); });
    await new Promise((done) => { child.on('close', done); child.on('error', (error) => { said += String(error); done(error); }); });
    write(join(folder, 'reply.txt'), said);
    let judged: unknown;
    try { judged = read(join(folder, verdict)); } catch { return null; }
    const { problems, rows } = fidelityJudgmentProblems(brief, judged);
    if (problems.some((one) => !['scenario_changed', 'author_step_unrealized'].includes(one.code))) return null;
    const refused = rows.filter((row) => row.verdict !== 'preserved');
    return { id, n, given_sha256, back: refused.length > 0, why: refused.length ? refused.map((row) => row.rationale).join(' ') : String((judged as { disclosure: string }).disclosure), seconds: Math.round((Date.now() - started) / 1000) };
  };

  mkdirSync(join(out, 'user'), { recursive: true, mode: 0o700 });
  const busy = new Set<string>(), without = new Set<string>(), key = ({ id, n }: { id: string; n: number }): string => `${id}-${n}`;
  const work = async (): Promise<void> => {
    for (;;) {
      const next = due(ids, results.audits, both).find((one) => !busy.has(key(one)) && !without.has(key(one)));
      if (!next) { if (!busy.size) return; await new Promise((done) => setTimeout(done, 1_000)); continue; }
      busy.add(key(next));
      const done = await audit(next.id, next.n).catch((error: unknown) => { console.error(String(error)); return null; });
      busy.delete(key(next));
      if (done) { results.audits.push(done); write(join(out, 'results.json'), JSON.stringify(results, null, 1) + '\n'); } else without.add(key(next));
      console.log(`${new Date().toTimeString().slice(0, 5)} ${next.id} 第 ${next.n} 位：${done ? `${done.back ? '退回' : '放行'}，${Math.round(done.seconds / 6) / 10} 分钟` : '没有得到可用的结论'}；已完成 ${results.audits.length}`);
    }
  };
  await Promise.all(Array.from({ length: width }, work));
  if (without.size) console.log(`${without.size} 次审核没有得到可用的结论：${[...without].join('、')}。再运行一次同样的命令，会接着做这些`);
}

async function collect(set: string, work: string, group: string, tree: string): Promise<void> {
  const from = <T>(path: string): Promise<T> => import(pathToFileURL(join(tree, WORKFLOW, path)).href) as Promise<T>;
  const { readLateFile, recompositionRecordOf } = await from<typeof import('../../packs/workflow/case-compile/functions/late.ts')>('functions/late.ts'), { planDataOf } = await from<typeof import('../../packs/workflow/case-compile/functions/subject.ts')>('functions/subject.ts');
  const { runCheckPlan } = await from<typeof import('../../packs/workflow/case-compile/tools/check-plan.ts')>('tools/check-plan.ts'), { absentNote } = await from<typeof import('../../packs/workflow/case-compile/functions/output-trial.ts')>('functions/output-trial.ts');
  process.chdir(work);
  const state = read('pipeline.json'), dirs = [state.plan_dir, ...(state.plan_history ?? []).map((one: { dir: string }) => one.dir).reverse()] as string[], labels = existsSync(join(set, 'labels.json')) ? (read(join(set, 'labels.json')) as Record<string, Label>) : {};
  const runs = dirs.filter((dir) => existsSync(join(dir, 'run.json'))).map((dir) => { const run = read(join(dir, 'run.json')); return { dir, run, late: readLateFile(dir, run.run) }; });
  let added = 0, stayed = 0;
  for (const c of state.cases) {
    const file = join('cases', c.k, 'ready', `${c.plan.index}.json`), at = runs.find(({ run }) => run.items.some((one: { id: string }) => one.id === c.plan.item));
    if (c.device_passed !== true || !at || !existsSync(file)) continue;
    const id = `${group}-${c.k}`, item = at.run.items.find((one: { id: string }) => one.id === c.plan.item), { fidelity: _judged, ...plan } = planDataOf(read(file)) as Record<string, unknown>;
    // Somebody has read this plan and labelled it: the label is about the plan as it stands in the set.
    if (Object.hasOwn(labels, id) && labels[id]!.truth !== 'passed') { stayed++; continue; }
    const [note] = absentNote((JSON.parse((await runCheckPlan(['--file', file, '--run', at.dir])).stdout || '{}') as { absent_seen?: string[] }).absent_seen);
    const some = (value: Record<string, unknown>, ...keys: string[]): Record<string, unknown> => Object.fromEntries(keys.filter((key) => value[key] !== undefined).map((key) => [key, value[key]]));
    write(join(set, 'plans', `${id}.json`), JSON.stringify({ id, item: c.plan.item, record: recompositionRecordOf(item, at.late), plan, fields: some(item.fields, 'path', 'execution_context', 'branch_notes'), run_groups: at.run.groups.filter((one: { kind: string }) => one.kind === 'case-compile').map((one: Record<string, unknown>) => some(one, 'kind', 'execution_contexts', 'execution_criteria', 'services')), ...(note ? { note } : {}) }) + '\n');
    labels[id] = { group, truth: 'passed' }; added++;
  }
  write(join(set, 'labels.json'), JSON.stringify(labels, null, 1) + '\n');
  console.log(`加进 ${added} 份测试执行通过过的自动化用例；这份编译共 ${state.cases.length} 条用例${stayed ? `。另有 ${stayed} 份已经有人标注，标注和自动化用例都没有动` : ''}`);
}

export async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv, options = new Map<string, string>();
  for (let i = 0; i < rest.length; i++) { const name = rest[i]!.replace(/^--/, ''); options.set(name, name === 'both' ? 'yes' : rest[++i] ?? ''); }
  const need = (name: string): string => { const value = options.get(name); if (!value) throw new Error(`缺少参数 --${name}`); return resolve(value); };
  const outside = (name: string): string => { const path = need(name); try { return outsideGit(path); } catch { throw new Error(`--${name} 不能放在 Git 仓库里：里面是真实的自动化用例`); } };
  try {
    if (command === 'collect') { await collect(outside('set'), need('work'), options.get('group') || basename(need('work')), resolve(options.get('tree') ?? ROOT)); return 0; }
    if (command === 'run') await run({ set: need('set'), out: outside('out'), circle: need('circle'), home: need('home'), model: options.get('model') ?? (() => { throw new Error('缺少参数 --model'); })(), tree: resolve(options.get('tree') ?? ROOT), width: Number(options.get('width') ?? 12), ...(options.has('only') ? { only: options.get('only')!.split(',') } : {}), both: options.has('both') });
    else if (command !== 'report') throw new Error('子命令是 run、report 或 collect');
    const results = kept(need('out'));
    if (!results) throw new Error(`${need('out')} 里没有结果，请先用 run 量一遍`);
    for (const line of reportLines(labelsOf(need('set')), results, options.has('against') ? (read(need('against')) as Results) : undefined)) console.log(line);
    return 0;
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); return 1; }
}
if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
