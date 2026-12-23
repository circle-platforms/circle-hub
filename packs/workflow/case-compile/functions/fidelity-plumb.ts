import { SYSEXITS } from './sysexits.ts';
import { CallFailure, englishCallError, inEnglish, type BothTexts } from './text.ts';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildFidelityVerdictDocument, fidelityPromptOf, mapPlumbSequenceToFidelityRow, type BoundStepDecision } from './fidelity-bind.ts';
import { FIDELITY_MAX_EST_TOKENS, partitionFidelityBlocks, renderFidelityStepState, type LiteralSubstitution, type PartitionedFidelityBlocks } from './fidelity.ts';
import {
  createCaseJudge,
  extractPlumbCliOptions,
  formatPlumbCallError,
  plumbGateErrorResult,
  plumbGatePayloadError,
  JEV_STATE_BUDGET_EST_TOKENS,
  judgeOf,
  normalizeJudgeAnswer,
  parseFlagMap,
  plumbFailure,
  sha256Hex,
  SHARED_PLUMB_BOOL_FLAGS,
  SHARED_PLUMB_VALUE_FLAGS,
  stableStringify,
  writePrivateFile,
  type JudgeName,
  type PlumbBatchQuestion,
  type PlumbToolIo,
} from './plumb-cli.ts';
import { writeNew } from './generated/skills/run-tools/hub-client/index.ts';
import { briefFile, planCases, verdictFile, type PlanCase } from './fidelity-brief.ts';

const USAGE =
  'fidelity-plumb --run <run dir> --plans <plansDir> --briefs <briefsDir> --base-url <url> [--model <id>] [--ca-file <pem>] [--ca-sha256 <hex>] [--cache-dir <dir>] [--no-cache] [--audit-out <jsonl>] [--strict-review] [--judge <plumb|jev>] [--out <summary.json>] [--key-stdin]';

const VALUE_FLAGS = new Set(['--run', '--plans', '--briefs', '--out', '--judge', ...SHARED_PLUMB_VALUE_FLAGS]);
const BOOL_FLAGS = new Set(['--strict-review', ...SHARED_PLUMB_BOOL_FLAGS]);

interface PendingStepQuery { qid: string; caseIdx: number; stepIdx: number; state: string; requestSha256: string; substitutions: LiteralSubstitution[] }
interface OverBudgetCase { file: string; item: string; brief: string; verdict: string; verdict_present: boolean; steps: Array<{ n: string; est_tokens: number; reduced_est_tokens: number | null; command_blocks: number; exemptions: number }> }
interface PendingCaseContext { planCase: PlanCase; briefPath: string; verdictPath: string; partitioned: PartitionedFidelityBlocks; steps: PendingStepQuery[] }

const readTextOrNull = async (path: string): Promise<string | null> => { try { return await readFile(path, 'utf8'); } catch { return null; } };
// What one step's state may weigh for Plumb vs Jev; truncation and literal folding order are identical.
const stateBudgetOf = (judge: JudgeName): number => (judge === 'jev' ? JEV_STATE_BUDGET_EST_TOKENS : FIDELITY_MAX_EST_TOKENS);

function overBudgetStop(waiting: readonly OverBudgetCase[], judgedByPlumb: number, judge: JudgeName = 'plumb'): BothTexts {
  const name = judge === 'jev' ? 'Jev' : 'Plumb';
  const describe = (c: OverBudgetCase): string => {
    const shown = c.steps.slice(0, 6).map((st) => `${st.n} 约 ${st.est_tokens}`).join('、') + (c.steps.length > 6 ? ` 等共 ${c.steps.length} 步` : '');
    const w = c.steps.reduce((a, b) => (b.est_tokens > a.est_tokens ? b : a));
    const reduced = w.reduced_est_tokens === null ? '没有逐字重复的长字面量可换名' : `重复的长字面量换成名字后仍约 ${w.reduced_est_tokens}`;
    return `${c.file}（步骤 ${shown} token；候选命令块约 ${w.command_blocks}、豁免依据约 ${w.exemptions}，${reduced}；简报 ${c.brief}）`;
  };
  const exceeded = judge === 'jev' ? `超过给 Jev 的题面预算（${JEV_STATE_BUDGET_EST_TOKENS} 个估算 token，取自 InfoTest 给 Jev 题面定的预算，不是实测的服务上限）` : `超过 Plumb 的 ${FIDELITY_MAX_EST_TOKENS} token 上限`;
  const fact = `${waiting.length} 条自动化用例的保真检查题面${exceeded}，工具不在命令块中间截断，这些用例没有交给 ${name}：${waiting.map(describe).join('；')}${judgedByPlumb > 0 ? `。其余 ${judgedByPlumb} 条已由 ${name} 检查并写入检查目录` : ''}`;
  const next = [
    `这些用例改走独立模型盲审：对上面每份简报运行 node '<skill dir>/tools/task-brief.ts' --role 'fidelity' --case '<case file>' --brief '<brief>' --out '<same-prefix .verdict.json>' --task-file '<task file>'，派 fidelity-auditor 写出判断（只用这种单条形式，不要对整个检查目录用 --batch，它会覆盖 ${name} 已写的判断）`,
    '写完后由 pipeline.ts 并入自动化用例', '也可以缩短这些用例的命令块后重新运行本工具',
  ].join('；');
  const told = waiting.map((c) => `${c.file} ${c.steps.map((st) => `${st.n} (${st.reduced_est_tokens ?? st.est_tokens})`).join(', ')}`).join('; ');
  const english = englishCallError(new CallFailure('invalid_parameters', `the question about these test steps is longer than the ${stateBudgetOf(judge)} tokens ${name} is given, and is not cut, so ${name} did not judge the plan: ${told}`, 'The question holds the commands of the plan that belong to the step, and the reasons for what was added; the plan can say them in fewer or shorter commands'));
  return { message: formatPlumbCallError('参数无效', fact, next), english };
}

export async function runFidelityPlumb(argv: readonly string[], io: PlumbToolIo = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  let activeJudge: JudgeName | undefined;
  try {
    const parsed = parseFlagMap(argv, { booleanFlags: BOOL_FLAGS, valueFlags: VALUE_FLAGS, usage: USAGE });
    if (parsed.help) return { code: 0, stdout: `${USAGE}\n`, stderr: '' };
    const getReq = (flag: string): string => {
      const val = parsed.flags.get(flag);
      if (typeof val !== 'string' || !val.trim()) throw plumbFailure('参数无效', `缺少必填参数 ${flag}`, `用法：${USAGE}`);
      return val.trim();
    };
    const runDirectory = getReq('--run'), plansDir = getReq('--plans'), briefsDir = getReq('--briefs');
    const outSummary = typeof parsed.flags.get('--out') === 'string' ? (parsed.flags.get('--out') as string).trim() : '';
    const plumbOptions = extractPlumbCliOptions(parsed.flags), judge = judgeOf(plumbOptions);
    activeJudge = judge;
    // Jev answers only advise: a review gate never releases a step, so every Jev step goes to blind audit.
    const strictReview = parsed.flags.get('--strict-review') === true || judge === 'jev';
    const promptVersion = fidelityPromptOf(judge), stateBudget = stateBudgetOf(judge);
    const { cases, skipped } = await planCases(runDirectory, plansDir);
    await mkdir(briefsDir, { recursive: true, mode: 0o700 });

    const reused: Array<{ file: string; item: string; verdict: string }> = [], pendingCases: PendingCaseContext[] = [], overBudget: OverBudgetCase[] = [];
    for (const [caseIdx, planCase] of cases.entries()) {
      const bPath = briefFile(briefsDir, planCase.base, planCase.brief.brief_sha256), vPath = verdictFile(briefsDir, planCase.base, planCase.brief.brief_sha256);
      if ((await readTextOrNull(bPath)) === null) await writeNew(bPath, Buffer.from(JSON.stringify(planCase.brief, null, 2) + '\n'));
      const partitioned = partitionFidelityBlocks(planCase.brief), stepQueries: PendingStepQuery[] = [], tooBig: OverBudgetCase['steps'] = [];
      for (const [stepIdx, authorStep] of planCase.brief.author_steps.entries()) {
        const rendered = renderFidelityStepState(planCase.brief, stepIdx, partitioned, stateBudget);
        if (rendered.overBudget) { tooBig.push({ n: authorStep.n, est_tokens: rendered.estTokensPlain, reduced_est_tokens: rendered.reducedEstTokens, command_blocks: rendered.parts?.commandBlocks ?? 0, exemptions: rendered.parts?.exemptions ?? 0 }); continue; }
        stepQueries.push({ qid: `${caseIdx}:${authorStep.n}`, caseIdx, stepIdx, state: rendered.state, requestSha256: sha256Hex(stableStringify({ task: 'sequence', state: rendered.state })), substitutions: rendered.substitutions });
      }
      const saved = await readTextOrNull(vPath);
      if (tooBig.length > 0) { overBudget.push({ file: planCase.file, item: planCase.item, brief: resolve(bPath), verdict: resolve(vPath), verdict_present: saved !== null, steps: tooBig }); continue; }
      if (saved !== null) {
        const doc = JSON.parse(saved), digest = sha256Hex(stepQueries.map((step) => step.requestSha256).join(','));
        if (doc.model_disclosure?.prompt_version !== promptVersion || doc.model_disclosure?.request_sha256 !== digest) {
          throw new CallFailure('invalid_parameters', judge === 'jev' ? '已有判断不是 Jev 按本版题目写的（判断方式或题目版本不同）；不能复用另一种判断方式或旧题目的判断' : '已有判断没有绑定本版完整豁免题目；不能复用旧题目的判断', '保留旧文件，改用新的 --briefs 目录重新检查', inEnglish(`the audit folder holds a judgment of ${planCase.file} that was made with another question or by another judge, and it is not taken over`, 'The audit is made again in a new folder; the plan is not at fault'));
        }
        reused.push({ file: planCase.file, item: planCase.item, verdict: resolve(vPath) });
        continue;
      }
      pendingCases.push({ planCase, briefPath: resolve(bPath), verdictPath: resolve(vPath), partitioned, steps: stepQueries });
    }

    const written: Array<{ file: string; item: string; verdict: string; preserved: number; changed: number; unrealized: number; review_required: string[]; literal_substitutions: Array<{ step: string } & LiteralSubstitution> }> = [];
    const noOpinion: Array<{ file: string; item: string; steps: Array<{ n: string; code: string; reason: string }> }> = [];
    let modelVersion: string | undefined, jevRequests: number | null = null;

    if (pendingCases.length > 0) {
      const auditOut = plumbOptions.auditOut ?? (judge === 'jev' ? join(briefsDir, 'jev-audit.jsonl') : undefined);
      const { client, jev } = await createCaseJudge({ ...plumbOptions, ...(judge === 'jev' && auditOut ? { auditOut, jevAnswers: `${auditOut.replace(/\.jsonl$/u, '')}.answers.jsonl` } : {}) }, io);
      const questions: Record<string, PlumbBatchQuestion> = {};
      for (const ctx of pendingCases) {
        for (const sq of ctx.steps) questions[sq.qid] = { task: 'sequence', state: sq.state, step_n: sq.stepIdx + 1, ...(judge === 'jev' ? { metadata: { author_step: ctx.planCase.brief.author_steps[sq.stepIdx]!.n } } : {}) };
      }
      const batchRes = await client.judgeBatched({ task: 'sequence', questions });
      modelVersion = batchRes.model_version ?? undefined;
      jevRequests = jev ? jev.requests : null;

      for (const ctx of pendingCases) {
        const lacking = ctx.steps.filter((sq) => batchRes.unanswered?.[sq.qid] !== undefined);
        if (lacking.length > 0) { noOpinion.push({ file: ctx.planCase.file, item: ctx.planCase.item, steps: lacking.map((sq) => ({ n: ctx.planCase.brief.author_steps[sq.stepIdx]!.n, code: batchRes.unanswered![sq.qid]!.code, reason: batchRes.unanswered![sq.qid]!.reason })) }); continue; }
        const decisions: BoundStepDecision[] = ctx.steps.map((sq) => {
          const itemAns = batchRes.answers[sq.qid];
          if (!itemAns) throw plumbFailure('暂时不可用', `${judge === 'jev' ? 'Jev' : 'Plumb'} 批量结果缺少步骤 ${sq.qid}`, `请重试 ${judge === 'jev' ? 'Jev' : 'Plumb'} 保真检查`);
          return mapPlumbSequenceToFidelityRow({ brief: ctx.planCase.brief, authorStep: ctx.planCase.brief.author_steps[sq.stepIdx]!, partitioned: ctx.partitioned, plumb: normalizeJudgeAnswer(itemAns), modelVersion: itemAns.model_version ?? batchRes.model_version ?? '', requestSha256: sq.requestSha256, strictReview, judge });
        });
        const batchDigest = sha256Hex(ctx.steps.map((s) => s.requestSha256).join(','));
        const substitutions = ctx.steps.flatMap((sq) => sq.substitutions.map((sub) => ({ step: ctx.planCase.brief.author_steps[sq.stepIdx]!.n, ...sub })));
        await writeNew(ctx.verdictPath, Buffer.from(JSON.stringify(buildFidelityVerdictDocument({ brief: ctx.planCase.brief, decisions, partitioned: ctx.partitioned, modelVersion: batchRes.model_version ?? '', requestSha256: batchDigest, literalSubstitutions: substitutions, judge }), null, 2) + '\n'));
        const countVerdict = (v: string) => decisions.filter((d) => d.row.verdict === v).length;
        written.push({ file: ctx.planCase.file, item: ctx.planCase.item, verdict: ctx.verdictPath, preserved: countVerdict('preserved'), changed: countVerdict('changed'), unrealized: countVerdict('unrealized'), review_required: decisions.filter((d) => d.reviewRequired).map((d) => d.row.n), literal_substitutions: substitutions });
      }
    }

    const summary = { status: 'unconfirmed', decided_by: 'model', judge, model_version: modelVersion ?? null, ...(jevRequests !== null ? { jev_requests: jevRequests } : {}), strict_review: strictReview, checked: cases.length, reused, written, ...(noOpinion.length > 0 ? { jev_no_opinion: noOpinion } : {}), over_budget: overBudget, skipped };
    const serialized = JSON.stringify(summary, null, 2) + '\n';
    if (outSummary) await writePrivateFile(outSummary, serialized);
    const waiting = overBudget.filter((c) => !c.verdict_present);
    if (waiting.length === 0) return { code: 0, stdout: serialized, stderr: '' };
    const stop = overBudgetStop(waiting, written.length + reused.length, judge);
    return plumbGatePayloadError('invalid_parameters', SYSEXITS.EX_DATAERR, stop.message, serialized, stop.english);
  } catch (error) {
    return plumbGateErrorResult(error, activeJudge);
  }
}
