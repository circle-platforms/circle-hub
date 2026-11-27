import { open, readdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeCalibrationStats,
  type CalibrationOutcome,
  type JudgeCalibrationRecord,
} from '../functions/generated/skills/judge-tools/judgment/index.ts';
import { isDynamicTerminal } from '../functions/generated/vocabulary.ts';
import { ExitFailure, SYSEXITS, clientErrorExitCode, type SysExitCode } from '../functions/sysexits.ts';
import { isRecord, parseCliOptions } from '../functions/text.ts';

const USAGE = 'judge-stats.ts --returns <回传目录> (--state <pipeline.json> | --verify <目录或文件> [--fidelity <目录>]) [--out <输出文件>]';

async function readJsonSafe(path: string): Promise<unknown> {
  const h = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try { return JSON.parse(await h.readFile('utf8')) as unknown; } finally { await h.close(); }
}

const toOutcome = (raw: unknown): CalibrationOutcome => (isDynamicTerminal(raw) ? raw : 'not_run');

async function loadDeviceOutcomes(returnsDir: string): Promise<Map<string, CalibrationOutcome>> {
  const raw = await readJsonSafe(join(returnsDir, 'index.json')).catch(() => {
    throw new ExitFailure('not_found', `读不出回传目录 ${returnsDir}/index.json`, USAGE, { exitCode: SYSEXITS.EX_DATAERR });
  });
  if (!isRecord(raw) || !Array.isArray(raw.jobs)) {
    throw new ExitFailure('invalid_parameters', `${returnsDir}/index.json 不是有效的回传索引`, USAGE, { exitCode: SYSEXITS.EX_DATAERR });
  }
  const map = new Map<string, CalibrationOutcome>();
  const jobs = raw.jobs.filter(isRecord);
  const preferred = jobs.filter((j) => j.outcome === 'effective');
  for (const job of [...jobs.filter((j) => j.outcome !== 'effective'), ...preferred]) {
    for (const row of Array.isArray(job.rows) ? job.rows.filter(isRecord) : []) {
      if (typeof row.item === 'string' && row.item) map.set(row.item, toOutcome(row.verdict));
    }
  }
  return map;
}

function collectVerifyRecords(report: unknown, outcomes: ReadonlyMap<string, CalibrationOutcome>, caseAutoids: ReadonlyMap<string, string>): JudgeCalibrationRecord[] {
  if (!isRecord(report) || !Array.isArray(report.results)) return [];
  const provider = report.judge === 'jev' ? 'jev' : 'plumb';
  const records: JudgeCalibrationRecord[] = [];
  for (const r of report.results.filter(isRecord)) {
    const itemId = typeof r.item === 'string' ? r.item : '';
    const autoid = caseAutoids.get(itemId) ?? (typeof r.autoid === 'string' ? r.autoid : itemId);
    const actualBase = outcomes.get(autoid) ?? outcomes.get(itemId) ?? 'not_run';
    for (const step of Array.isArray(r.steps) ? r.steps.filter(isRecord) : []) {
      const verdict = typeof step.verdict === 'string' ? step.verdict : 'unknown';
      const gateAction = isRecord(step.gate) && (step.gate.action === 'pass' || step.gate.action === 'review' || step.gate.action === 'reject')
        ? step.gate.action
        : (step.blocked === true || verdict === 'reject' ? 'reject' : verdict === 'pass' ? 'pass' : 'review');
      const truncated = step.truncated === true || verdict === 'unknown';
      records.push({
        provider,
        question_type: 'noul',
        task: 'command_judge',
        case_id: autoid || undefined,
        predicted_flag: step.blocked === true || verdict === 'reject',
        gate_action: gateAction,
        actual_outcome: truncated ? 'truncated' : actualBase,
      });
    }
  }
  return records;
}

function collectFidelityRecords(doc: unknown, outcomes: ReadonlyMap<string, CalibrationOutcome>, caseAutoids: ReadonlyMap<string, string>): JudgeCalibrationRecord[] {
  if (!isRecord(doc) || !Array.isArray(doc.steps)) return [];
  const disc = isRecord(doc.model_disclosure) ? doc.model_disclosure : {};
  const promptVer = typeof disc.prompt_version === 'string' ? disc.prompt_version : '';
  const provider = promptVer.startsWith('jev') ? 'jev' : 'plumb';
  const itemId = typeof doc.item === 'string' ? doc.item : '';
  const autoid = caseAutoids.get(itemId) ?? (typeof doc.autoid === 'string' ? doc.autoid : itemId);
  const actualBase = outcomes.get(autoid) ?? outcomes.get(itemId) ?? 'not_run';
  const records: JudgeCalibrationRecord[] = [];
  for (const row of doc.steps.filter(isRecord)) {
    const verdict = typeof row.verdict === 'string' ? row.verdict : '';
    const mj = isRecord(row.model_judgment) ? row.model_judgment : {};
    const mjGate = isRecord(mj.gate) && (mj.gate.action === 'pass' || mj.gate.action === 'review' || mj.gate.action === 'reject') ? mj.gate.action : undefined;
    records.push({
      provider,
      question_type: 'choice',
      task: 'fidelity_judge',
      case_id: autoid || undefined,
      predicted_flag: verdict === 'changed' || verdict === 'unrealized',
      gate_action: mjGate ?? (verdict === 'preserved' ? 'pass' : 'reject'),
      actual_outcome: row.truncated === true ? 'truncated' : actualBase,
    });
  }
  return records;
}

async function readJsonDir(dir: string, suffix: string): Promise<unknown[]> {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith(suffix)).sort();
  return await Promise.all(names.map((n) => readJsonSafe(join(dir, n)).catch(() => null)));
}

export async function runJudgeStats(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const args = parseCliOptions([...argv], { returns: true, state: false, verify: false, fidelity: false, out: false }, USAGE);
    if (!args.state && !args.verify && !args.fidelity) throw new ExitFailure('invalid_parameters', '必须传入 --state 或 --verify / --fidelity', USAGE, { exitCode: SYSEXITS.EX_USAGE });
    const outcomes = await loadDeviceOutcomes(args.returns!), caseAutoids = new Map<string, string>(), records: JudgeCalibrationRecord[] = [];
    if (args.state) {
      const state = await readJsonSafe(args.state).catch(() => { throw new ExitFailure('not_found', `读不出状态文件 ${args.state}`, USAGE, { exitCode: SYSEXITS.EX_DATAERR }); });
      if (!isRecord(state) || !Array.isArray(state.cases)) throw new ExitFailure('invalid_parameters', `${args.state} 不是 compile-pipeline@1 状态文件`, USAGE, { exitCode: SYSEXITS.EX_DATAERR });
      for (const c of state.cases.filter(isRecord)) {
        const k = String(c.k ?? ''), autoid = String(c.autoid ?? '');
        if (isRecord(c.plan) && typeof c.plan.item === 'string' && autoid) caseAutoids.set(c.plan.item, autoid);
        for (const sub of ['verify', 'audit']) for (const doc of await readJsonDir(join('cases', k, sub), '.json')) records.push(...collectVerifyRecords(doc, outcomes, caseAutoids));
        for (const doc of await readJsonDir(join('cases', k, 'audit'), '.verdict.json')) records.push(...collectFidelityRecords(doc, outcomes, caseAutoids));
      }
    }
    if (args.verify) {
      const docs = args.verify.endsWith('.json') ? [await readJsonSafe(args.verify)] : await readJsonDir(args.verify, '.json');
      for (const doc of docs) records.push(...collectVerifyRecords(doc, outcomes, caseAutoids));
    }
    if (args.fidelity) for (const doc of await readJsonDir(args.fidelity, '.verdict.json')) records.push(...collectFidelityRecords(doc, outcomes, caseAutoids));
    const report = { schema: 'compile-judge-stats@1', records: records.length, stats: computeCalibrationStats(records) };
    const text = JSON.stringify(report, null, 2) + '\n';
    if (args.out) await writeFile(args.out, text, { flag: 'wx', mode: 0o600 });
    return { code: 0, stdout: text, stderr: '' };
  } catch (error) {
    if (error instanceof ExitFailure) return { code: clientErrorExitCode(error), stdout: '', stderr: `${error.message}\n` };
    return { code: SYSEXITS.EX_SOFTWARE, stdout: '', stderr: `暂时不可用：${error instanceof Error ? error.message : String(error)}。\n` };
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const res = await runJudgeStats(process.argv.slice(2));
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  process.exitCode = res.code as SysExitCode;
}
