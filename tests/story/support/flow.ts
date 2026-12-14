// The whole compile workflow as a member's client runs it, for the story bed: the workflow script of the staged pack
// (workflows/compile-flow.js) with every command it asks for run for real in a work folder (a shell, as Circle runs
// them, against the story's Hub) and with scripted subagents in the place of the models. Nothing of the pack is stood
// in for: the tools the flow starts, pipeline.ts and the tools it starts in turn (task-brief.ts, check-plan.ts, the
// audit and the brief of a rework), open-merge.ts, download-returns.ts and assemble-delivery.ts are the staged files.
//
// Why it exists: on 2026-12-14 the first compile of more than one batch reached the devices on production and stopped at
// the rework, on a pairing between two tools that every test had run with one of them stood in for. The stories called
// the tools without the flow and without pipeline.ts; the flow's own tests gave it stand-in tools.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sha256Hex } from '../../../hub/records/api.ts';
import { goodData } from '../../../packs/workflow/case-compile/functions/test-support.ts';
import { attachRecompositionFields } from '../../../packs/workflow/case-compile/testing/recompose-hub-helper.ts';
import { GOOD_EXPECTED, GOOD_STEP, mindmapOf, type CaseSpec, type CompileBed } from './compile.ts';

/** A case that the devices fail: the one at `at` (from 0) of batch `batch` (from 1), in its first `rounds` device rounds. */
export interface DeviceFailure { batch: number; at: number; rounds: number }
export interface FlowRun {
  /** The member's work folder. */
  folder: string;
  /** The booking the launches were given. */
  booking: string;
  /** What each launch of the workflow returned, in order. */
  returns: Array<Record<string, unknown>>;
  /** The label and exit code of every command the workflow ran. */
  commands: Array<{ label: string; code: number }>;
  /** The label of every subagent the workflow started. */
  agents: string[];
  /** The original cases the devices were made to fail. */
  failed: string[];
}

const AGAIN = '再启动 compile-flow（参数不变）';
const SAID = (id: string): string => 'synthetic interval was not applied on pool-a ' + id;
const json = (path: string): any => JSON.parse(readFileSync(path, 'utf8'));

/**
 * Compiles a synthetic mind map through the workflow, from the launch to its last return. A launch that stops saying
 * "start again with the same arguments" is started again, as a member's client does, `launches` times at most.
 */
export async function runCompileFlow(bed: CompileBed, options: { cases: CaseSpec[]; only?: string[]; folder?: string; booking?: string; fail?: DeviceFailure[]; launches?: number }): Promise<FlowRun> {
  const folder = options.folder ?? mkdtempSync(join(bed.scratch, 'flow-'));
  const skill = join(bed.scratch, 'case-compile'), commandTools = join(bed.scratch, 'command-tools');
  // the member's machine has the skills side by side; the bed stages the workflow and its recompose pack, the command skill comes from the repository
  if (!existsSync(commandTools)) cpSync(join(import.meta.dirname, '..', '..', '..', 'packs', 'skill', 'command-tools'), commandTools, { recursive: true });
  const original = mindmapOf(options.cases), token = bed.member.token, hubUrl = bed.world.hub.mcpUrl;
  // the member's words, kept as the main session keeps them: a later launch in the same folder adds its words below the earlier ones
  const words = options.only ? `把这份合成脑图里的这 ${options.only.length} 条用例编成自动化用例并上机验证：${options.only.join('、')}` : '把这份合成脑图的全部用例编成自动化用例并上机验证。';
  const card = join(folder, 'scope.md');
  writeFileSync(card, (existsSync(card) ? readFileSync(card, 'utf8') : '# 使用者原话，由主会话记录\n') + '\n' + words + '\n');
  const scopeFile = options.only ? `scope-${readdirSync(folder).filter((name) => /^scope-\d+\.json$/.test(name)).length + 1}.json` : undefined;
  if (scopeFile) writeFileSync(join(folder, scopeFile), JSON.stringify({ words, cases: options.only }));
  const subject = await (await bed.connect(bed.member)).upload(original, 'synthetic-cases.json');
  // a launch that goes on with a compile still under way gives the booking that compile holds
  const booking = options.booking ?? await (async () => { const booked = await bed.book(); assert.equal(booked.answer.isError, false, '预订：' + booked.answer.text); return booked.run; })();

  // The devices: a case named to fail does so each time it is sent, for its first rounds; the batches are known once the compile is open.
  const failing = new Map<string, number>();
  class ByRound extends Map<string, 'good' | 'bad'> {
    override get(id: string): 'good' | 'bad' | undefined {
      const rounds = failing.get(id);
      if (rounds === undefined) return super.get(id);
      return bed.gateway.submissions.filter((one) => one.ids.includes(id)).length <= rounds ? 'bad' : 'good';
    }
  }
  bed.gateway.behaviour.verdict = new ByRound();
  const chooseFailing = (): void => {
    if (failing.size || !options.fail?.length || !existsSync(join(folder, 'open-compile.json'))) return;
    const batches = json(join(folder, 'open-compile.json')).batches as Array<{ batch: number; cases: string[] }> | undefined;
    if (!Array.isArray(batches)) return;
    for (const one of options.fail) {
      const id = batches.find((b) => b.batch === one.batch)?.cases[one.at];
      assert.ok(id, `第 ${one.batch} 批没有第 ${one.at} 条用例`);
      failing.set(id, one.rounds);
      bed.gateway.behaviour.log.set(id, SAID(id));
    }
  };

  const commands: FlowRun['commands'] = [], agents: string[] = [];
  const expand = (command: string): string => command.replaceAll('%HUB_URL%', hubUrl).replaceAll('%HUB_TOKEN%', token).replaceAll('%PLUMB_URL%', 'http://127.0.0.1:9');
  const execute = (command: string, opts: { timeout?: number; label?: string } = {}): Promise<{ code: number; output: string }> => new Promise((done) => {
    chooseFailing();
    const child = spawn('/bin/sh', ['-c', 'exec 2>&1\n' + expand(command) + '\n'], { cwd: folder, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, TZ: 'UTC' } });
    let out = '', timedOut = false;
    child.stdout.on('data', (chunk) => { out += chunk; });
    const timer = setTimeout(() => { timedOut = true; out += '\nCommand ended: timeout'; child.kill('SIGKILL'); }, (opts.timeout ?? 600) * 1000);
    child.on('close', (code) => {
      clearTimeout(timer);
      const exit = timedOut ? 124 : (code ?? 1);
      commands.push({ label: opts.label ?? '', code: exit });
      done({ code: exit, output: out.trimEnd() });
    });
  });

  const state = (): any => json(join(folder, 'pipeline.json'));
  const caseOf = (k: string): any => state().cases.find((one: any) => one.k === k);
  const named = (prompt: string, pattern: RegExp): string | undefined => pattern.exec(prompt)?.[0];
  const put = (path: string, value: unknown): void => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), JSON.stringify(value)); };
  const agent = async (prompt: string, opts: { agentType?: string; label?: string } = {}): Promise<unknown> => {
    const label = opts.label ?? '';
    agents.push(label);
    const [kind, k] = label.split(' ') as [string, string];
    if (kind === '重组') {
      // the lite record the story's recomposition is made from (compile.ts startCompile)
      const c = caseOf(k), item = json(join(folder, state().recompose_dir, 'items', c.recompose.index + '.json'));
      const atoms = Array.isArray(item.fields?.atoms) ? item.fields.atoms : [];
      put(named(prompt, /records\/\d+\.json/) ?? join(state().records_dir, c.recompose.index + '.json'), { item: item.id, method: { kind: 'declared', text: '配置健康检查命令后核对预期输出', sources: [atoms[0]?.reference ?? item.location], basis: '作者步骤已给出可执行命令和预期输出' } });
      return 'done';
    }
    if (kind === '编写') {
      // the plan the story hands in for a case (compile.ts planOf), with the recomposition the work folder holds for it
      const c = caseOf(k), st = state(), item = json(join(folder, st.plan_dir, 'items', (c.run_index ?? c.plan.index) + '.json'));
      const spec = options.cases.find((one) => one.autoid === item.fields?.autoid)!;
      const late = join(folder, st.plan_dir, 'late.json');
      const proof: any = item.fields?.recomposition ?? (existsSync(late) ? json(late).items?.find((row: any) => row.id === item.id)?.late?.recomposition : undefined);
      assert.ok(proof, label + '：工作目录里有这条用例的重组');
      const data: any = goodData(), step = spec.step ?? GOOD_STEP;
      data.steps[0].args = [step];
      data.steps.push({ object: 'widget-seat', method: 'configure', args: ['no ' + step.split(' ').slice(0, -1).join(' ')], keywords: {}, cleanup: true });
      const expectation = (proof.record?.traceability?.source_atoms ?? []).find((a: any) => a.kind === 'expectation');
      data.expects[0].text = spec.expected ?? GOOD_EXPECTED;
      data.expects[0].quote = expectation ? { reference: expectation.quote_ref, text: expectation.text } : { reference: 'src:' + sha256Hex(original) + '/kityminder@1/n/expected-' + spec.key, text: spec.expected ?? GOOD_EXPECTED };
      const plan: any = { text: '合成计划', quotes: [data.expects[0].quote], data };
      attachRecompositionFields({ id: item.id, fields: { recomposition: proof } }, proof.receipt, plan.data);
      if (proof.late === true && plan.data.recomposition) plan.data.recomposition.record_sha256 = proof.record_sha256;
      delete plan.data.fidelity; // the fidelity audit writes it, never the writer
      put(named(prompt, /cases\/\d+\/plan\/\d+\.json/) ?? join('cases', k, 'plan', c.plan.index + '.json'), { item: item.id, handling: 'handled', context: sha256Hex('context of ' + item.id + ' ' + JSON.stringify(plan.data)), slots: { plan: [plan] } });
      return 'done';
    }
    if (kind === '审计') {
      const audits = join('cases', k, 'audit'), names = readdirSync(join(folder, audits));
      const pending = names.filter((name) => name.endsWith('.brief.json') && !names.includes(name.replace(/\.brief\.json$/, '.verdict.json'))).sort();
      assert.ok(pending.length, label + '：有一份还没有结论的审计简报');
      for (const name of pending) {
        const brief = json(join(folder, audits, name));
        put(join(audits, name.replace(/\.brief\.json$/, '.verdict.json')), { steps: (brief.author_steps as Array<{ n: string }>).map((one) => ({ n: one.n, verdict: 'preserved', step_indices: [brief.blocks[0].index], rationale: '合成审计：计划实现了作者这一步' })), disclosure: '合成审计：作者步骤逐条保住。' });
      }
      return 'done';
    }
    if (kind === '失败分析') {
      // as a model does: the task file the dispatch names says where the device output is; the evidence is a line of it, word for word
      const taskFile = /任务文件：(\S+\.md)/.exec(prompt)?.[1];
      assert.ok(taskFile, label + '：派发里写着任务文件');
      const logPath = /输入 \/ 简报路径：(\S+)/.exec(readFileSync(join(folder, taskFile), 'utf8'))?.[1];
      assert.ok(logPath, label + '：任务文件里写着设备输出的路径');
      const lines = readFileSync(logPath.startsWith('/') ? logPath : join(folder, logPath), 'utf8').split('\n');
      return { judged: '无结论：设备上这一条的健康检查间隔没有生效（模型的判断，未经确认）', cause: '设备输出里没有看到间隔生效', remedy: '由编写模型改写自动化用例后重新上机', evidence: lines.find((line) => line.includes('synthetic interval was not applied')) ?? lines.find((line) => line.trim() !== '') ?? '' };
    }
    throw new Error('no script for the subagent ' + label);
  };

  // the workflow script as the client loads it: one async function of what Circle gives it
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...names: string[]) => (...values: unknown[]) => Promise<unknown>;
  const body = new AsyncFunction('agent', 'execute', 'args', 'log', 'phase', readFileSync(join(skill, 'workflows', 'compile-flow.js'), 'utf8').replace(/^export const meta = /, 'const meta = '));
  const args = { skill, subject, product: bed.product.names[0], build: bed.site.RELEASED, booking, booking_acquired: true, judge: 'model', model: 'synthetic-scripted-model', ...(scopeFile ? { scope: scopeFile } : {}) };
  const returns: FlowRun['returns'] = [];
  for (let launch = 1; launch <= (options.launches ?? 3); launch++) {
    const result = (await body(agent, execute, args, () => undefined, () => undefined)) as Record<string, unknown>;
    returns.push(result);
    if (!(result.status === 'stopped' && typeof result.reason === 'string' && result.reason.includes(AGAIN))) break;
  }
  return { folder, booking, returns, commands, agents, failed: [...failing.keys()] };
}
