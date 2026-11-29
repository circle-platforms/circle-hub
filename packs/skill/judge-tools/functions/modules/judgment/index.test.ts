import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type * as HubJev from '../../../../../../hub/jev/api.ts';
import { EndpointCircuitBreaker, type ResilienceClock } from '../../generated/skills/run-tools/http-resilience/index.ts';
import { JevJudgmentProvider, PlumbJudgmentProvider, ScriptedJudgmentProvider } from '../../providers.ts';
import {
  UNCALIBRATED_ADVISORY_REASON, computeCalibrationStats, evaluateJudgments,
  type JudgeBatchInput, type JudgeCalibrationRecord, type JevAnswer, type JevJudgmentRecord,
  type JevQuestion, type JevRequest, type JevResponse,
} from './index.ts';

type AssertMutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const _qAligned: AssertMutual<JevQuestion, HubJev.JevQuestion> = true;
const _aAligned: AssertMutual<JevAnswer, HubJev.JevAnswer> = true;
const _rAligned: AssertMutual<JevRequest, HubJev.JevRequest> = true;
const _resAligned: AssertMutual<JevResponse, HubJev.JevResponse> = true;
const _recAligned: AssertMutual<JevJudgmentRecord, HubJev.JevJudgmentRecord> = true;
void (_qAligned && _aAligned && _rAligned && _resAligned && _recAligned);

const fakeClock = (start = 1_700_000_000_000): { clock: ResilienceClock; advance(ms: number): void } => {
  let now = start;
  return { clock: { now: () => now, pause: async (ms: number) => { now += ms; }, random: () => 0.5 }, advance: (ms: number) => { now += ms; } };
};
const tempDirs: string[] = [];
after(async () => { for (const dir of tempDirs) await rm(dir, { recursive: true, force: true }); });

describe('T8.3 calibration metrics and Cohen kappa', () => {
  it('computes precision, recall, F1, confusion matrix, Cohen kappa, and excludes truncated/none/inconc/error from denominator', () => {
    const records: JudgeCalibrationRecord[] = [
      ...Array.from({ length: 4 }, (_, i) => ({ provider: 'plumb' as const, question_type: 'noul' as const, task: 'single_cmd_judge', case_id: `tp-${i}`, predicted_flag: true, actual_outcome: 'fail' as const })),
      ...Array.from({ length: 3 }, (_, i) => ({ provider: 'plumb' as const, question_type: 'noul' as const, task: 'single_cmd_judge', case_id: `tn-${i}`, predicted_flag: false, actual_outcome: 'pass' as const })),
      { provider: 'plumb', question_type: 'choice', task: 'cmd_select', case_id: 'fp-0', predicted_flag: true, actual_outcome: false },
      { provider: 'plumb', question_type: 'choice', task: 'cmd_select', case_id: 'fn-0', predicted_flag: false, actual_outcome: true },
      { provider: 'plumb', question_type: 'score', task: 'sequence', case_id: 'fn-1', gate_action: 'pass', actual_outcome: 'fail' },
      { provider: 'plumb', question_type: 'noul', task: 'single_cmd_judge', case_id: 'excl-1', predicted_flag: true, actual_outcome: 'truncated' },
      { provider: 'plumb', question_type: 'choice', task: 'cmd_select', case_id: 'excl-2', predicted_flag: false, actual_outcome: 'inconc' },
      { provider: 'plumb', question_type: 'score', task: 'sequence', case_id: 'excl-3', predicted_flag: false, actual_outcome: 'none' },
      { provider: 'plumb', question_type: 'score', task: 'sequence', case_id: 'excl-4', predicted_flag: true, actual_outcome: 'error' },
    ];
    const report = computeCalibrationStats(records);
    assert.equal(report.overall.total, 14);
    assert.equal(report.overall.observed, 10);
    assert.equal(report.overall.excluded_unobserved, 4);
    assert.deepEqual({ tp: report.overall.tp, fn: report.overall.fn, fp: report.overall.fp, tn: report.overall.tn }, { tp: 4, fn: 2, fp: 1, tn: 3 });
    assert.equal(report.overall.accuracy, 0.7);
    assert.equal(report.overall.precision, 0.8);
    assert.equal(report.overall.recall, 0.666667);
    assert.equal(report.overall.f1, 0.727273);
    assert.equal(report.overall.cohens_kappa, 0.4);
    assert.deepEqual(report.overall.confusion_matrix, { negative: { negative: 3, positive: 1 }, positive: { negative: 2, positive: 4 } });
    assert.equal(report.by_question_type.noul!.observed, 7);
    assert.equal(report.by_question_type.noul!.excluded_unobserved, 1);
    assert.equal(report.by_task.cmd_select!.observed, 2);
  });

  it('guards degenerate single-class distributions by returning null cohens_kappa instead of NaN', () => {
    const report = computeCalibrationStats([
      { provider: 'jev', question_type: 'noul', task: 'single_cmd_judge', predicted_flag: false, actual_outcome: false },
      { provider: 'jev', question_type: 'noul', task: 'single_cmd_judge', predicted_flag: false, actual_outcome: false },
    ]);
    assert.equal(report.overall.cohens_kappa, null);
    assert.equal(report.overall.precision, null);
    assert.equal(report.overall.recall, null);
  });
});

describe('T8.4 evaluateJudgments iron rule, cache/audit, and providers', () => {
  const sampleInput = (calibrated: boolean, provider: JudgeBatchInput['provider'] = 'scripted'): JudgeBatchInput => ({
    provider, task: 'single_cmd_judge', model: 'synthetic-judge-v1',
    questions: {
      q1: { state: { command: 'widget health interval 10', doc: '1..300' }, question: { type: 'noul', instructions: '命令是否合规' } },
      q2: { state: 'pick', question: { type: 'choice', instructions: '选最匹配', criteria: { a: 'opt a', none: 'neither' } } },
    },
    budget: { maxEstTokens: 4_000, maxBytes: 1_048_576, maxConcurrency: 2, timeoutMs: 30_000 },
    calibration: { provider, question_type: 'noul', task: 'single_cmd_judge', calibrated },
  });

  it('unconditionally overrides gates to review + advisory_only when calibration.calibrated is false', async () => {
    const { clock } = fakeClock(), breaker = new EndpointCircuitBreaker({}, clock);
    const provider = new ScriptedJudgmentProvider({
      advisoryOnly: false,
      handler: () => ({
        provider: 'scripted', model_version: 'synthetic-judge-v1', advisory_only: false, unanswered: {},
        results: {
          q1: { answer: { type: 'noul', noul: 0.99 }, gate: { action: 'pass', advisory_only: false }, disclosure: { status: '未确认', decided_by: '模型', model_version: 'synthetic-judge-v1' } },
          q2: { answer: { type: 'choice', choice: 'a', confidence: 0.98, probabilities: { a: 0.98, none: 0.02 } }, gate: { action: 'reject', advisory_only: false }, disclosure: { status: '未确认', decided_by: '模型', model_version: 'synthetic-judge-v1' } },
        },
      }),
    });
    const uncal = await evaluateJudgments(provider, sampleInput(false), breaker, { now: () => new Date(clock.now()) });
    assert.equal(uncal.advisory_only, true);
    assert.deepEqual(uncal.results.q1!.gate, { action: 'review', advisory_only: true, reason: UNCALIBRATED_ADVISORY_REASON });
    assert.deepEqual(uncal.results.q2!.gate, { action: 'review', advisory_only: true, reason: UNCALIBRATED_ADVISORY_REASON });
    const cal = await evaluateJudgments(provider, sampleInput(true), breaker);
    assert.equal(cal.advisory_only, false);
    assert.equal(cal.results.q1!.gate.action, 'pass');
    assert.equal(cal.results.q2!.gate.action, 'reject');
  });

  it('integrates Plumb/Jev HTTP providers with resilience, cache, redacted audit, and breaker gating', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'judgment-eval-')); tempDirs.push(dir);
    const auditPath = join(dir, 'audit.jsonl'), cachePath = join(dir, 'cache.json'), secret = 'sk_test_super_secret_token_999';
    const { clock } = fakeClock(), breaker = new EndpointCircuitBreaker({ failureThreshold: 2, openCooldownMs: 30_000, halfOpenMaxProbes: 1 }, clock);
    let plumbCalls = 0;
    const plumb = new PlumbJudgmentProvider({
      baseUrl: 'http://127.0.0.1:9100', apiKey: secret, clock, retryPolicy: { maxElapsedMs: 10_000, baseDelayMs: 500, maxDelayMs: 2_000, jitter: 'full', maxZeroDelayRetries: 1 },
      fetch: async () => ++plumbCalls === 1 ? new Response('busy', { status: 503, headers: { 'Retry-After': '1' } }) : new Response(JSON.stringify({ status: '未确认', decided_by: '模型', model_version: 'plumb-synthetic-1', answers: { q1: { type: 'noul', noul: 0.91 }, q2: { type: 'choice', choice: 'a', confidence: 0.85, probabilities: { a: 0.85, none: 0.15 } } } }), { status: 200 }),
    });
    const input: JudgeBatchInput = { ...sampleInput(true, 'plumb'), model: 'plumb-synthetic-1', auditPath, answersCachePath: cachePath };
    assert.equal((await evaluateJudgments(plumb, input, breaker, { now: () => new Date(clock.now()), redactSecrets: [secret] })).results.q1!.gate.action, 'pass');
    assert.equal(plumbCalls, 2);
    assert.equal((await evaluateJudgments(plumb, input, breaker, { now: () => new Date(clock.now()) })).results.q1!.disclosure.model_version, 'plumb-synthetic-1');
    assert.equal(plumbCalls, 2);
    const auditRaw = await readFile(auditPath, 'utf8'), auditLines = auditRaw.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    assert.deepEqual(auditLines.map((l) => l.cache_hit), [false, true]);
    assert.ok(!auditRaw.includes(secret) && !auditRaw.includes('命令是否合规'));

    let jevCalls = 0;
    const jev = new JevJudgmentProvider({
      apiKey: secret, endpoint: 'https://127.0.0.1:9443/v1/systemone', clock,
      fetch: async () => ++jevCalls === 1 ? new Response('rate limit', { status: 429, headers: { 'Retry-After': '1' } }) : new Response(JSON.stringify({ model: 'jev-1.14.0', answers: { q1: { type: 'noul', noul: 0.88 }, q2: { type: 'choice', choice: 'a', confidence: 0.9, probabilities: { a: 0.9, none: 0.1 } } }, usage: { input_tokens: 10, output_tokens: 4 } }), { status: 200 }),
    });
    const jevOut = await evaluateJudgments(jev, sampleInput(false, 'jev'), breaker);
    assert.equal(jevCalls, 2); assert.equal(jevOut.advisory_only, true); assert.equal(jevOut.results.q1!.gate.action, 'review');
    assert.equal(JSON.parse(await readFile(cachePath, 'utf8')).schema, 'judgment-cache@1');
    await writeFile(join(dir, 'extra.json'), '{}');

    const jevAnsFile = join(dir, 'jev-single.answers.jsonl'), jevSingleAudit = join(dir, 'jev-single-audit.jsonl');
    const badVer = new JevJudgmentProvider({ apiKey: secret, singleQuestionMode: true, enforceExactVersion: true, transport: async () => ({ status: 200, headers: {}, body: JSON.stringify({ model: 'jev-latest', answers: { q1: { type: 'noul', noul: 0.7 } } }) }) });
    await assert.rejects(() => badVer.judgeBatch(sampleInput(false, 'jev'), breaker), /确切版本/);

    let sCalls = 0;
    const singleJev = new JevJudgmentProvider({
      apiKey: secret, singleQuestionMode: true, enforceExactVersion: true, answersFile: jevAnsFile, auditOut: jevSingleAudit,
      httpFetch: async (u, init, opts) => { const first = await (opts.fetch ?? fetch)(u, init); return first.status === 429 ? (opts.fetch ?? fetch)(u, init) : first; },
      transport: async ({ body }) => {
        sCalls += 1; const req = JSON.parse(body) as { questions: { q1: { type: string } } };
        if (sCalls === 1) return { status: 429, headers: { 'retry-after': '0' } as Record<string, string>, body: '' };
        if (req.questions.q1.type === 'choice') return { status: 422, headers: {} as Record<string, string>, body: JSON.stringify({ error: { type: 'max_tokens_exceeded' } }) };
        return { status: 200, headers: {} as Record<string, string>, body: JSON.stringify({ model: 'jev-2.0.1', answers: { q1: { type: 'noul', noul: 0.85 } }, usage: { input_tokens: 11, output_tokens: 3 } }) };
      },
    });
    const singleOut = await singleJev.judgeBatch(sampleInput(false, 'jev'), breaker);
    assert.equal(singleOut.model_version, 'jev-2.0.1'); assert.ok(singleOut.results.q1 && !singleOut.results.q2); assert.equal(singleOut.unanswered.q2?.code, 'context_too_long');

    let resumeCalls = 0;
    const resumedOut = await new JevJudgmentProvider({
      apiKey: secret, singleQuestionMode: true, enforceExactVersion: true, answersFile: jevAnsFile,
      transport: async () => { resumeCalls += 1; return { status: 200, headers: {}, body: JSON.stringify({ model: 'jev-2.0.1', answers: { q2: { type: 'choice', choice: 'a', confidence: 0.9 } } }) }; },
    }).judgeBatch(sampleInput(false, 'jev'), breaker);
    assert.equal(resumeCalls, 1); assert.ok(resumedOut.results.q1 && resumedOut.results.q2);

    const badShape = new JevJudgmentProvider({ apiKey: secret, singleQuestionMode: true, transport: async () => ({ status: 200, headers: {}, body: JSON.stringify({ model: 'jev-2.0.1', answers: { q1: { type: 'choice', choice: 'x', probabilities: { x: 1 }, confidence: 1 } } }) }) });
    await assert.rejects(() => badShape.judgeBatch(sampleInput(false, 'jev'), breaker), /invalid_response/);

    const jevErrBreaker = new EndpointCircuitBreaker({ failureThreshold: 10 }, clock);
    for (const [tag, runner, codeRe] of [
      ['401', async () => ({ status: 401, headers: {}, body: '{}' }), /unauthorized/],
      ['403', async () => ({ status: 403, headers: {}, body: '{}' }), /forbidden/],
      ['echo', async () => ({ status: 500, headers: {}, body: `Bearer ${secret}` }), /invalid_response/],
      ['drop', async () => { throw Object.assign(new Error(`hangup ${secret}`), { code: 'ECONNRESET' }); }, /connection_lost/],
    ] as const) {
      const p = new JevJudgmentProvider({ apiKey: secret, singleQuestionMode: true, auditOut: jevSingleAudit, transport: runner });
      await assert.rejects(() => p.judgeBatch({ ...sampleInput(false, 'jev'), questions: { q1: sampleInput(false, 'jev').questions.q1! } }, jevErrBreaker), codeRe, tag);
    }
    assert.equal((await stat(jevSingleAudit)).mode & 0o777, 0o600);
    const jevAuditText = await readFile(jevSingleAudit, 'utf8');
    assert.ok(!jevAuditText.includes(secret) && jevAuditText.includes('connection_lost'));
  });
});
