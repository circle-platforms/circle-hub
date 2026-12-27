// Random compiles in which devices are wrong always or now and then, and plans are wrong or lack a switch that others set. Analyses and readers err or say nothing, some auditors never agree to a plan, launches are cut, and packs are published anew, the first of them with cases
// that an older version, or somebody's hand, had closed. Whatever comes together, a compile ends, no plan is sent again and again, and no case uses more rounds than it has. After the reviewer of 3.45.0, whose compiles of this kind found that one could stop for
// good (2026-12-25).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { cutAt, power } from '../testing/power.ts';
import { autoidOf, makeWorld, startArgs } from '../testing/flow-bench.ts';
import { assemble, leftAsDefect, leftUnsolved, MAX_ROUNDS, neverReachedBed, parseRunJobs, settledDispatch } from '../functions/delivery.ts';
import { RUNS_IN_ALL, type DeviceDefect } from '../functions/device-defect.ts';
import { usedRounds } from '../functions/round-position.ts';

interface Case { audit_advice?: string; k: string; autoid: string; stage: string; excluded?: string; again?: object; device_defect?: DeviceDefect; device_rounds?: number; audit_rounds?: number; unwritten_rounds?: number; stop_kind?: string }
interface State { cases?: Case[]; plan_dir?: string; volume?: { result?: string }; whole_aside?: string[] }
const readJson = <T,>(path: string): T | null => { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return null; } };
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex'), labelOf = (n: number): string => String(n).padStart(2, '0'), caseOf = (autoid: string): string => labelOf(Number(autoid.slice(-4)) - 1000);
const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** What can end a launch without anything being wrong: the next one goes on. */
const CAN_STOP: ReadonlySet<unknown> = new Set(['model_silent', 'case_silent', 'analyses_silent', 'nothing_yet', 'outcome_unknown', 'not_sent']);
const COMMANDS = ['widget rule', 'widget cache on', 'widget extra on', 'show widget log', 'show clock'], POLICY = { schema: 'command-policy@1', read_only: ['/commands/show'], inverse_rules: [], configuration_access: ['config'] };
const TREE = ((paths) => [...paths].map((path) => { const words = path.split('/').slice(2), own = words.join(' '); return { path, children: [...paths].filter((other) => dirname(other) === path).map((other) => ({ name: other.split('/').at(-1), path: other })),
  entries: COMMANDS.includes(own) ? [{ kind: 'definition', data: { words, signatures: [{ params: own === 'widget rule' ? [{ name: 'name', type: 'string', description: 'Rule name' }, { name: 'speed', type: 'enum', values: ['fast', 'slow'] }] : [], access: { name: words[0] === 'show' ? 'read' : 'config' } }] } }] : [] }; }))(new Set(['/commands', ...COMMANDS.flatMap((words) => words.split(' ').map((_, n, all) => `/commands/${all.slice(0, n + 1).join('/')}`))]));
/** What is true of a case: the device does what the author expects, never or only sometimes; or his words need another plan, or a switch. */
const KINDS = ['good', 'defect', 'defect', 'sometimes', 'fault', 'lacks'] as const;
const HONEST = ['widget rule r1'], AROUND = ['widget cache on', 'widget rule r1'], SWITCH = ['widget extra on', 'widget rule r1'], FAST = ['widget rule r1 fast'];

async function compile(seed: number): Promise<{ wrong: string[]; met: Set<string>; trace: string[] }> {
  const drawn = (...what: unknown[]): number => parseInt(sha256(JSON.stringify([seed, ...what])).slice(0, 8), 16) / 0xffffffff, of = <T,>(list: readonly T[], ...what: unknown[]): T => list[Math.floor(drawn('of', ...what) * list.length)] ?? list.at(-1)!, int = (from: number, to: number, what: string): number => from + Math.floor(drawn(what) * (to - from + 0.999));
  // Number 0 is no drawn one: nothing goes wrong in it, and the device does it in the first and the fourth run of one of two cases. What is drawn meets that only by chance, and by another chance after every change of the flow.
  const calm = seed === 0, trouble = (list: readonly number[], what: string): number => (calm ? 0 : of(list, what)), n = calm ? 2 : int(1, 5, 'cases'), older = !calm && seed % 3 === 0, renewals = calm ? 0 : int(older ? 1 : 0, 2, 'renewals'), cuts = calm ? [] : [1, 2, 3, 4].map((at) => (drawn('cut', at) < 0.3 ? int(1, 60 + 25 * n, 'cut at ' + at) : 0));
  const silentRuns = trouble([0, 0, 0.15, 0.4], 'silent runs'), silentModels = trouble([0, 0, 0.2], 'silent'), wrongReaders = trouble([0, 0.1, 0.4], 'readers'), wrongAnalyses = trouble([0, 0.15, 0.4], 'analyses'), refused = trouble([0, 0, 0.2], 'refused'), together = trouble([0, 0, 0.3], 'together'), decides = trouble([0, 0, 0.1], 'decides'), passing = trouble([0, 0, 0.2], 'passing'), shortened = trouble([0, 0, 0.3], 'shortened');
  const all = Array.from({ length: n }, (_, at) => labelOf(at)), kinds = new Map<string, (typeof KINDS)[number]>(all.map((k) => [k, calm ? (k === '00' ? 'sometimes' : 'good') : of(KINDS, 'kind', k)])), ranAt = new Map<string, number>(), wrong: string[] = [], met = new Set<string>(), trace: string[] = [], passed = new Map(all.map((k) => [k, new Set<string>()])), again = new Map<string, number>();
  // The auditors of these cases find something against every plan and never agree to one.
  const stubborn = new Set(all.filter((k) => drawn('auditor', k) < trouble([0, 0, 0.6], 'auditors')));
  // The question of the audit is another one in some versions: every plan taken along is judged anew then.
  const asksAnew = trouble([0, 0.4], 'questions');
  let version = 1, launch = 0, commands = 0, ended = '', card = '';
  const kept = (): State => readJson<State>('pipeline.json') ?? {}, stateOf = (k: string): Case | undefined => kept().cases?.find((c) => c.k === k), wholes = new Set<string>();
  const stepsIn = (plan: string): string[] => ((JSON.parse(plan) as { slots?: { plan?: Array<{ data?: { steps?: Array<{ args: string[] }> } }> } }).slots?.plan?.[0]?.data?.steps ?? []).map((step) => step.args[0]!), linesOf = (plan: string): string[] => stepsIn(plan).filter((line) => !line.startsWith('show '));
  const planText = (k: string, lines: string[], said: string): string => JSON.stringify({ item: 'doc:' + k, handling: 'handled', slots: { plan: [{ text: said, data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [...lines, 'show widget log'].map((line) => ({ object: 'dut0', method: line.startsWith('show ') ? 'cmd' : 'cmd_config', args: [line], keywords: {} })), expects: [{ after: lines.length + 1, text: 'state up' }] } }] } });
  /** What a writer hands in: null for the plan as he was given it. */
  const linesFor = (k: string, start: number): string[] | null => { const p = drawn('writer', k, start); return calm ? HONEST : start === 1 ? (p < 0.75 ? HONEST : p < 0.87 ? SWITCH : p < 0.94 ? AROUND : FAST) : p < 0.35 ? null : p < 0.5 ? HONEST : p < 0.75 ? AROUND : p < 0.85 ? SWITCH : kinds.get(k) === 'fault' ? FAST : HONEST; };
  const does = (k: string, lines: string[], merge: string): 'device' | 'plan' | 'host' | null => {
    const kind = kinds.get(k)!;
    if (drawn('passes by', merge, k) < passing) return 'host';
    if (wholes.has(merge) && drawn('together', merge, k) < together) return 'plan';
    if (lines.includes('widget cache on') || kind === 'good') return null;
    if (kind === 'fault') return lines.includes(FAST[0]!) ? null : 'plan';
    if (kind === 'lacks') return lines.includes('widget extra on') ? null : 'plan';
    if (calm) { ranAt.set(k, (ranAt.get(k) ?? 0) + 1); return [1, 4].includes(ranAt.get(k)!) ? 'device' : null; }
    return kind === 'defect' || drawn('sometimes', merge, k) < 0.6 ? 'device' : null;
  };
  // Of a long session the end alone comes back. A run of which the replies to what it configured are not there is none that shows a defect.
  const last = new Map<string, { steps: string[]; fails: 'device' | 'plan' | 'host' | null; cut: boolean }>(), shownFailures = new Map<string, number>(), showsOf = (fails: 'device' | 'plan' | 'host' | null): string => (fails === null ? 'state up' : fails === 'host' ? 'state odd' : 'state down');
  /** The task of an analysis is not written in this world, so what an analyst would name there is put into the note. An older version did not ask for it. */
  const complete = (): void => {
    for (const file of readdirSync('.', { recursive: true }).map(String)) {
      if (/(^|\/)notes\/\d+\.json$/.test(file)) {
        const note = readJson<{ cases: Record<string, { defect_candidate?: { in_force?: string | null } }> }>(file), open = Object.entries(note?.cases ?? {}).filter(([, one]) => one.defect_candidate && one.defect_candidate.in_force === undefined && !(older && version === 1));
        for (const [autoid, one] of open) one.defect_candidate!.in_force = drawn('in force', autoid, file, launch) < 0.12 ? null : 'rule r1 hit';
        if (open.length) writeFileSync(file, JSON.stringify(note));
      }
      if (file.endsWith('plan-run/run.json')) {
        const run = readJson<Record<string, unknown>>(file), nodes = join(dirname(file), 'knowledge', 'nodes.jsonl');
        if (run && run.command_policy === undefined) { writeFileSync(file, JSON.stringify({ ...run, command_policy: POLICY })); mkdirSync(dirname(nodes), { recursive: true }); writeFileSync(nodes, [{ schema: 'run-knowledge@1', run: run.run, root: run.root, nodes: TREE.length }, ...TREE].map((row) => JSON.stringify(row)).join('\n') + '\n'); }
      }
    }
  };
  const advised = new Set<string>();
  const look = (): void => {
    for (const c of kept().cases ?? []) {
      if (c.again === undefined) again.delete(c.k); else met.add('a plan runs again as it is');
      if (usedRounds(c) > MAX_ROUNDS) wrong.push(`${c.k} has used ${usedRounds(c)} rounds`);
      // A plan that an audit has found something in goes on with that only where nobody writes it again.
      if (c.audit_advice === undefined) advised.delete(c.k);
      else if (!advised.has(c.k)) { advised.add(c.k); if (c.again === undefined && usedRounds(c) + 1 < MAX_ROUNDS) wrong.push(`${c.k} goes on with what an audit found after ${usedRounds(c)} rounds`); }
    }
  };
  const w = await makeWorld({
    cases: n, batchSize: int(1, 3, 'batch'), quoted: { author: '打开窗口 widget rule 以后查看', root: 'a'.repeat(64), entries: [] }, pack: () => `x@${version}`, inputs: () => ({ changed: readJson<{ pack?: string }>(join(kept().plan_dir ?? 'plan-run', 'run.json'))?.pack === `x@${version}` ? [] : ['pack'] }),
    documents: () => ({ contract: { schema: 'runtime-contract@2', runtime: { runner_sha256: sha256('release'), block_model: { facts: [] } } }, profile: { schema: 'runtime-profile@1', allowed: ['cmd', 'cmd_config'].map((method) => ({ object: 'dut0', method, parameters: { cmd: 'device_cli' } })) } as never }),
    stripped: () => kept().cases !== undefined && version > 1 && drawn('question', version) < asksAnew && readJson<{ pack?: string }>(join(kept().plan_dir ?? 'plan-run', 'run.json'))?.pack !== `x@${version}` && (met.add('an audit asks another question'), true),
    writes: (label, start) => {
      const [kind, k] = label.split(' ') as [string, string];
      if (kind !== '编写') return true;
      const file = join('cases', k, 'plan', k + '.json'), lines = linesFor(k, start); again.delete(k);
      trace.push(`[${launch}] writer ${start} of ${k}: ${lines?.join('; ') ?? 'as it is'}`);
      if (lines !== null || !existsSync(file)) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, planText(k, lines ?? HONEST, '合成计划 ' + start)); }
      return false;
    },
    ends: async (label, start) => { const mine = launch; await wait(drawn('slow', label, start) < 0.15 ? 12 : 1); return mine === launch && !power.off && !(launch < 3 && drawn('silent', label, start, launch) < silentModels); },
    gate: (tool, args) => {
      if (tool !== 'fidelity-apply.ts') return undefined;
      const plans = args[args.indexOf('--plans') + 1]!, k = basename(dirname(plans)), into = args[args.indexOf('--into') + 1]!, row = { n: 'a1', verdict: 'changed', step_indices: [1], rationale: '合成理由' };
      if (!stubborn.has(k)) return undefined;
      const plan = readJson<{ slots: { plan: Array<{ data: Record<string, unknown> }> } }>(join(plans, k + '.json'))!;
      plan.slots.plan[0]!.data.fidelity = { brief_sha256: 'b'.repeat(64), steps: [row], disclosure: '合成' };
      mkdirSync(into, { recursive: true }); writeFileSync(join(into, k + '.json'), JSON.stringify(plan));
      return { code: 0, stdout: JSON.stringify({ ready: false, attention: [{ file: k + '.json', state: '未确认', message: '合成：审核退回', english: 'synthetic finding' }], rows: [row] }), stderr: '' };
    },
    verdict: (_run, autoid, plan, merge) => {
      const found = plan.includes('"verdict":"changed"');
      if (found !== (stateOf(caseOf(autoid))?.audit_advice !== undefined) || stubborn.has(caseOf(autoid)) && !found) wrong.push(`${caseOf(autoid)} runs ${found ? 'with' : 'without'} what an audit found, and its state has ${String(stateOf(caseOf(autoid))?.audit_advice)}`);
      if (found) met.add('a plan runs with what an audit found');
      const k = caseOf(autoid), lines = linesOf(plan), fails = does(k, lines, merge), verdict = drawn('no conclusion', merge, k) < silentRuns ? 'none' : fails === null ? 'pass' : 'fail';
      const cut = drawn('shortened', merge, k) < shortened;
      last.set(k, { steps: stepsIn(plan), fails, cut });
      if (verdict === 'fail') { if (cut) met.add('the replies to what a plan configured do not come back'); else shownFailures.set(`${k} ${lines.join('; ')}`, (shownFailures.get(`${k} ${lines.join('; ')}`) ?? 0) + 1); }
      if (verdict === 'pass') passed.get(k)!.add(lines.join('; '));
      if (stateOf(k)?.again !== undefined) again.set(k, (again.get(k) ?? 0) + 1);
      if ((again.get(k) ?? 0) >= RUNS_IN_ALL) wrong.push(`${k} ran ${again.get(k)} times behind a finding without a writer`);
      trace.push(`[${launch}] ${merge.slice(-4)}${wholes.has(merge) ? ' (all)' : ''} ${k} ${kinds.get(k)} ${lines.join('; ')} -> ${verdict}${verdict === 'fail' ? ` (${fails})` : ''}${stateOf(k)?.again === undefined ? '' : ' again'}`);
      return verdict;
    },
    session: (autoid) => { const said = last.get(caseOf(autoid)); return said && [...(said.cut ? ['(90000 characters before this line are left out)', 'the end of a reply'] : ['', ...said.steps.slice(0, -1).flatMap((line) => [`dut0#${line}`, 'rule r1 hit'])]), `dut0#${said.steps.at(-1)}`, showsOf(said.fails), 'dut0#'].join('\n'); },
    says: (autoid) => {
      const said = last.get(caseOf(autoid));
      if (!said) return undefined;
      const { steps, fails } = said, check = fails === null ? '#### Success Num 1: successed to find' : '#### Fail Num 1: fail to find', shows = showsOf(fails);
      return [...steps.slice(0, -1).flatMap((line, at) => [`#######   step${at + 2}: `, `192.0.2.70 - sends command in config: ${line}`]), 'rule r1 hit', `#######   step${steps.length + 1}: `, `192.0.2.70 - sends command in enable: ${steps.at(-1)}`, `${check} state up in : `, steps.at(-1)!, shows, 'DUT#', `################# The failed check point num:   ${fails === null ? 0 : 1}   ####`, `${check}: state up`].map((line) => `2026-12-25 08:00:00 ${line}`).join('\n');
    },
    attributor: ({ autoid, run }) => {
      const k = caseOf(autoid), { fails } = last.get(k)!, right = fails === 'device' ? 'target_side' : fails === 'host' ? 'transient' : drawn('blames', k, run) < 0.4 ? 'target_side' : 'producer_error', attribution = drawn('analysis', k, run, launch) < wrongAnalyses ? of(['target_side', 'producer_error', 'transient', 'unattributed'], 'errs', k, run) : right;
      if (launch < 3 && drawn('no analysis', k, run, launch) < silentModels / 2) return null;
      trace.push(`[${launch}]   analysis of ${k}: ${attribution}`);
      return { judged: '合成', cause: '合成', root_cause: '设备收下了配置，但状态没有变。', remedy: '合成', evidence: fails === 'host' ? 'state odd' : 'state down', attribution, ...(attribution === 'target_side' ? { defect_candidate: { repro: '打开窗口后查看。', expected: '合成', actual: fails === 'host' ? 'state odd' : 'state down' } } : {}) };
    },
    reader: ({ autoid }) => {
      const k = caseOf(autoid), fault = (last.get(k)!.fails === 'plan') !== (drawn('reader errs', k, launch, commands) < wrongReaders);
      if (drawn('reader', k, launch, commands) < silentModels) { met.add('nobody answers the last question'); return null; }
      trace.push(`[${launch}]   the last question on ${k}: ${fault ? 'a fault' : 'none'}`); met.add(fault ? 'the last question finds a fault' : 'the last question finds none');
      return { step: fault ? '1' : null, lines: fault ? ['widget rule r1'] : [], why: 'synthetic', root_cause: fault ? '设置写错了。' : '' };
    },
    refuse: (_n, { cases, stage, plans }) => { const found = cases.filter((autoid) => launch < 6 && drawn('refused', caseOf(autoid), plans[autoid], version) < refused / 2 && of(['plan', 'merge'] as const, 'refused at', caseOf(autoid), plans[autoid]) === stage); if (!found.length) return undefined; met.add('the Hub judges a plan wrong'); return { kind: stage, cases: found.map((autoid) => ({ item: 'doc:' + caseOf(autoid), requirement: 'x', words: '合成：不对' })) }; },
    handedIn: (cases, run) => { const state = readJson<{ whole?: { result?: string } }>('pipeline.json'); if (state?.whole && state.whole.result === undefined) wholes.add(run); for (const c of kept().cases ?? []) if (cases.includes(c.autoid) && c.stage !== 'ready') wrong.push(`${c.k} is ${c.stage} (${c.excluded ?? ''}) and goes to the devices`); },
    intercept: (tool, words) => {
      // What is drawn goes by the number of the command, and this one does nothing here: the numbers keep the compiles that they stand for.
      if (tool === 'update-environment.ts') return undefined;
      if (++commands > 4000) throw new Error('too many commands');
      if (!power.off) complete();
      look();
      const step = tool === 'pipeline.ts' ? words[0]! : tool;
      if (['rework', 'reopen', 'renew', 'plan-fault'].includes(step) && launch < 6 && drawn('decides', commands, launch) < decides) { card += `\n## 用例 ${autoidOf(Number(of(all, 'decides on', commands)))}\n\n用户决定：合成决定 ${commands}\n`; writeFileSync('scope.md', '# 使用者原话，由主会话记录\n\n整份脑图。\n' + card); met.add('the user decides'); }
      return undefined;
    },
  });
  globalThis.fetch = async (url) => { const body = w.exported(new URL(String(url)).pathname); return new Response(body ?? '{}', { status: body === undefined ? 404 : 200, headers: body === undefined ? {} : { 'content-digest': `sha-256=:${createHash('sha256').update(body).digest('base64')}:` } }); };
  const folder = process.cwd();
  for (let more = int(0, 1, 'launches after the end'); launch < 25;) {
    launch++; cutAt(cuts[launch - 1] ?? 0); commands = 0; trace.push(`---- launch ${launch} under version ${version}`);
    const said: Record<string, unknown> = await w.run(startArgs()).catch((error: Error) => ({ status: 'threw', reason: String(error.stack) })), cut = power.off; power.off = false;
    if (cut) { met.add('a launch is cut'); await wait(25); trace.push(`---- cut while writing ${power.cut}`); }
    else {
      look(); ended = said.status === 'done' ? 'done' : `${said.status}: ${String(said.reason)}`; trace.push(`---- ${ended} ${said.detail ?? ''}`);
      if (said.status !== 'done' && !CAN_STOP.has(said.kind)) wrong.push(`launch ${launch} ${ended} ${String(said.detail)}`);
      if (said.status === 'done' && said.delivery !== null) {
        // What the delivery tool makes of the runs, against what the state says of the cases.
        const words = w.delivered.at(-1)!.words, state = kept(), dispatches = words[words.indexOf('--runs') + 1]!.split(',').flatMap((run) => { const jobs = parseRunJobs(JSON.parse(w.exported(`/run-export/${run}/jobs`)!), run); return neverReachedBed(run, jobs) ? [] : [settledDispatch(run, jobs)]; }).filter((d) => !state.whole_aside?.includes(d.run));
        const made = assemble(all.map((k) => autoidOf(Number(k))), dispatches, { combineDisjointPasses: dispatches.length > 1, ended: new Set(state.cases!.filter((c) => c.stage === 'excluded' && (leftAsDefect(c.excluded) || leftUnsolved(c.excluded))).map((c) => c.autoid)) });
        for (const one of made.cases) { const c = state.cases!.find((other) => other.autoid === one.autoid)!; if (c.stage === 'ready' && one.status !== 'accepted' && state.volume?.result !== 'failed') wrong.push(`${c.k} has passed by the state, and the delivery has it as ${one.status}`); if (c.stage !== 'ready' && one.status === 'accepted') wrong.push(`${c.k} is ${c.excluded}, and is delivered`); }
      }
    }
    if (version <= renewals && launch > version && kept().cases !== undefined) {
      // Somebody closed a case by hand whose later plan had gone around what the device failed at.
      const state = readJson<State>('pipeline.json')!, byHand = older && version === 1 && !cut && ended === 'done' ? state.cases!.filter((c) => c.stage === 'ready' && linesOf(readFileSync(join('cases', c.k, 'ready', c.k + '.json'), 'utf8')).includes('widget cache on')) : [];
      for (const c of byHand) Object.assign(c, { stage: 'excluded', excluded: '设备缺陷：合成。' });
      if (byHand.length) { writeFileSync('pipeline.json', JSON.stringify(state)); met.add('a case is closed by hand'); }
      version++; met.add('the pack is published anew');
    } else if (!cut && ended === 'done' && more-- <= 0) break;
  }
  if (ended !== 'done') wrong.push(`after ${launch} launches: ${ended}`);
  for (const c of kept().cases ?? []) {
    const plan = existsSync(join('cases', c.k, 'ready', c.k + '.json')) ? linesOf(readFileSync(join('cases', c.k, 'ready', c.k + '.json'), 'utf8')).join('; ') : '';
    if (ended === 'done' && (c.stage !== 'ready' && c.stage !== 'excluded' || c.again !== undefined)) wrong.push(`${c.k} is ${c.stage} at the end${c.again === undefined ? '' : ', and its plan is to run again'}`);
    if (ended === 'done' && c.stage === 'ready' && !passed.get(c.k)!.has(plan)) wrong.push(`${c.k} is delivered with a plan that never passed: ${plan}`);
    if (ended === 'done' && stubborn.has(c.k) && c.stage === 'excluded' && ['audit_refused', 'plan_missing', 'plan_refused'].includes(c.stop_kind ?? '')) wrong.push(`${c.k} is out for ${c.stop_kind}, and no device had the plan that was audited last`);
    if (ended === 'done' && c.stage === 'ready' && (c.audit_advice !== undefined) !== stubborn.has(c.k)) wrong.push(`${c.k} is delivered ${stubborn.has(c.k) ? 'without' : 'with'} what an audit found`);
    if (c.stage !== 'excluded') { met.add(`delivered: ${kinds.get(c.k)}`); continue; }
    met.add(`out: ${leftAsDefect(c.excluded) ? 'a defect of the device' : leftUnsolved(c.excluded) ? 'no solution' : 'another reason'}`);
    const { device_defect: defect } = c;
    if (c.excluded === '设备缺陷' && !(defect && defect.in_force !== undefined && defect.failed > 1 && defect.failed <= defect.runs)) wrong.push(`${c.k} is a defect of the device by ${JSON.stringify(defect)}`);
    if (c.excluded === '设备缺陷' && defect && defect.failed > (shownFailures.get(`${c.k} ${linesOf(readFileSync(defect.plan, 'utf8')).join('; ')}`) ?? 0)) wrong.push(`${c.k} has ${defect.failed} failures, some of which show nothing of the device`);
    if (defect && defect.failed === 2) met.add('a defect that comes and goes');
  }
  process.chdir('/'); rmSync(folder, { recursive: true, force: true });
  return { wrong, met, trace };
}

// Number 379 closes a case without a solution whose last run had passed, once more as it was after an update: the delivery had it as passed until 2026-12-25.
const numbers = (process.env.RANDOM_COMPILES ?? '0-20 379').split(' ').flatMap((range) => { const [from, to = from] = range.split('-').map(Number) as [number, number?]; return Array.from({ length: to! - from + 1 }, (_, n) => from + n); });
test('whatever the device, the plans, the analyses and the readers do, a compile ends: no plan runs more than eight times behind a finding, no case uses more than its rounds, and none is delivered with a plan that never passed', { timeout: 60_000 * Math.max(5, numbers.length / 10) }, async () => {
  const wrong: string[] = [], met = new Map<string, number>();
  for (const seed of numbers) {
    const one = await compile(seed);
    for (const what of one.met) met.set(what, (met.get(what) ?? 0) + 1);
    wrong.push(...one.wrong.map((what) => `${seed}: ${what}`));
    if (process.env.RANDOM_TRACE) console.log(one.trace.join('\n'));
  }
  if (process.env.RANDOM_COMPILES !== undefined) console.log([...met].sort().map(([what, times]) => `${times}  ${what}`).join('\n'));
  assert.deepEqual(wrong, []);
  // Of numbers that someone asks for nothing is asked but that nothing is wrong.
  if (process.env.RANDOM_COMPILES === undefined) for (const what of ['a plan runs again as it is', 'out: a defect of the device', 'out: no solution', 'a defect that comes and goes', 'the last question finds a fault', 'the last question finds none', 'nobody answers the last question', 'a case is closed by hand', 'the pack is published anew', 'a launch is cut', 'delivered: sometimes', 'a plan runs with what an audit found', 'an audit asks another question', 'the replies to what a plan configured do not come back']) assert.ok(met.has(what), 'no compile met: ' + what);
});
