import { recordSha256 } from './recomposition.ts';
import assert from 'node:assert/strict';
import { findCommandInSession } from './rework-history.ts';
import { decodeHorizontalScrollRedraw } from './terminal-line.ts';
import { SESSION_RETAINED_CHARS } from './failure-packet.ts';
import { test } from 'node:test';
import {
  commandMatchesPlanSet,
  AMBIGUOUS_STEP_MSG,
  analyzeRoundHistory,
  buildCaseIdSet,
  consecutiveRepeatedGateCodes,
  diffPlanSnapshots,
  extractCaseDeviceEvidence,
  extractPriorDeviceRejections,
  repeatedDeviceRejections,
  repeatedRejectionNote,
  rejectedAdaptations,
  MISSING_EVIDENCE_CAVEAT,
  MISSING_STEP_NOT_FOUND_MSG,
  PRINTED_NOTHING_MSG,
  MISSING_STEP_TRUNCATION_MSG,
  parseGateRefusalsFromAnswer,
  parseHubAnswerNotices,
  parsePriorAttribution,
  parsePriorPlanSnapshot,
  renderPriorRoundsMarkdown,
  sanitizeHubAnswerField,
  runnerOwnLogCommands,
  runnerLoggedCommands,
} from './rework-history.ts';
import { buildCompileBrief, renderCompileBriefMd, validateCompileBrief } from './authoring-brief.ts';
import { expandText } from './length-literals.ts';
import { callFacts, type CallFacts } from './step-text.ts';
import { hostFileLines } from './generated/skills/command-tools/plan-lowering/host-file.ts';

const CASE_ID = '990000000000000301';
const OTHER_CASE_ID = '990000000000000399';
const returnsDoc = (runId: string, row: Record<string, unknown>, rowsExtra: Record<string, unknown>[] = [], key: 'verification_run' | 'plan_run' = 'verification_run') => ({
  schema: 'device-returns@1', run: runId, jobs: [{ job: 'e'.repeat(64), [key]: runId, rows: [...rowsExtra, row] }],
});
const sess = (text: string, name = 'dut0.txt') => new Map([[name, { path: name, text }]]);

function makePlan(item: string, cmd1: string, cmd2: string, expectText: string, cleanupCmd?: string) {
  return {
    item, handling: 'handled',
    slots: { plan: [{
      text: '合成测试计划', quotes: [{ reference: 'src:' + '1'.repeat(64) + '/kityminder@1/n/e1', text: '合成期望' }],
      data: {
        bucket: 'bed-a', blocks: [], replacements: [{ case: '192.0.2.50', bed: '192.0.2.10' }],
        steps: [
          { object: 'dut0', method: 'exec', args: [cmd1], keywords: {}, description: '第一步配置' },
          { object: 'dut0', method: 'exec', args: [cmd2], keywords: {}, description: '第二步查询' },
          ...(cleanupCmd ? [{ object: 'dut0', method: 'exec', args: [cleanupCmd], keywords: {}, description: '清理', cleanup: true }] : []),
        ],
        expects: [{ text: expectText, quote: { reference: 'src:' + '1'.repeat(64) + '/kityminder@1/n/e1', text: '合成期望' }, after: 2 }],
      },
    }] },
  };
}

test('plan snapshots refuse cross-case files and compute crisp chronological diffs', () => {
  const ids = buildCaseIdSet(CASE_ID, { id: `case-${CASE_ID}`, fields: { autoid: CASE_ID } });
  const r1 = parsePriorPlanSnapshot(
    makePlan(CASE_ID, 'widget sync to peer-a', 'show widget sync', 'peer-a online', 'no widget sync'),
    ids,
    'plans-r1/00.json',
  );
  const r2 = parsePriorPlanSnapshot(
    makePlan(CASE_ID, 'widget sync to peer_a', 'show widget sync', 'peer_a online', 'no widget sync'),
    ids,
    'plans-r2/00.json',
  );
  assert.equal(r1.steps.length, 3);
  assert.equal(r1.expects.length, 1);

  const diff = diffPlanSnapshots(r1, r2, 1, 2);
  assert.equal(diff.unchanged, false);
  assert.equal(diff.modified.length, 2);
  assert.ok(diff.lines.some((l) => l.includes('peer-a') && l.includes('peer_a')));
  assert.equal(diffPlanSnapshots(r1, r1, 1, 2).unchanged, true);

  assert.throws(
    () => parsePriorPlanSnapshot(makePlan(OTHER_CASE_ID, 'show widget', 'show widget', 'ok'), ids, 'plans-r1/01.json'),
    /cannot mix another case's plan/,
  );
});

test('device evidence extracts matched failing step excerpts and discloses missing steps truncated outside tail 12,000 chars', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot(
    makePlan(CASE_ID, 'widget broken-early-step', 'show widget summary', 'Summary', 'no widget reset'),
    ids,
  );

  const filler = Array.from({ length: 600 }, (_, i) => `seat# noise line ${String(i).padStart(3, '0')} ok`).join('\n');
  const sessionBody = [
    filler,
    'seat#show widget summary',
    'Error: rule missing before summary',
    'seat#no widget reset',
    'seat#',
  ].join('\n');
  const retainedTail = sessionBody.slice(-SESSION_RETAINED_CHARS);
  assert.ok(retainedTail.length <= SESSION_RETAINED_CHARS && !retainedTail.includes('widget broken-early-step'));

  const returnsIndex = returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', {
    item: CASE_ID, verdict: 'fail', runner_verdict: 'fail',
    log: 'c'.repeat(12) + `/cases/${CASE_ID}/log.txt`, sessions: { 'dut0.txt': 'c'.repeat(12) + `/cases/${CASE_ID}/dut0.txt` },
    syntax_rejected: [{ session: 'dut0.txt', command: 'widget broken-early-step', token: 'widget', prompt: 'seat#' }],
    execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: 'show widget summary', reply: ['Error: rule missing before summary'] }],
  }, [{ item: OTHER_CASE_ID, verdict: 'fail', syntax_rejected: [{ session: 'dut0.txt', command: 'secret other case cmd', token: 'secret', prompt: 'seat#' }] }]);
  const ev = extractCaseDeviceEvidence({ round: 1, returnsIndex, caseIds: ids, sessionTexts: sess(retainedTail), logText: 'step 1 dispatched widget broken-early-step\nstep 2 failed: rule missing before summary\n', logPath: 'log.txt', priorPlan: plan })!;

  assert.ok(ev);
  assert.ok(!JSON.stringify(ev).includes('secret other case cmd'), 'other case never leaks');
  assert.ok(ev.inlineTail.length <= 6000);
  assert.match(ev.inlineTail, /^\[dut0\.txt: showing decoded tail \d+ \/ \d+ chars\] \n/, 'the heading names the session');
  assert.ok(ev.anomalyLines.length <= 5);

  const missingStep = ev.stepExcerpts.find((s) => s.commandText === 'widget broken-early-step');
  assert.ok(missingStep);
  assert.equal(missingStep.found, false);
  assert.equal(missingStep.missingNotice, MISSING_STEP_TRUNCATION_MSG);

  const foundStep = ev.stepExcerpts.find((s) => s.commandText === 'show widget summary');
  assert.ok(foundStep && foundStep.found);
  assert.ok(foundStep.excerpt?.includes('Error: rule missing before summary'));
});

test('gate refusals and prior attributions isolate a single case and pin hypothesis confidence', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const answerText = [
    `用例 ${OTHER_CASE_ID} CONFLICTING_CLEANUP：不应该出现`,
    `用例 ${CASE_ID} INVALID_SYNTAX 路径 /slots/plan/0/data/steps/1：命令参数越界`,
    `修复：改按手册范围填写 1..60`,
  ].join('\n');
  const gates = parseGateRefusalsFromAnswer(answerText, ids, 1);
  assert.equal(gates.length, 1);
  assert.equal(gates[0].code, 'INVALID_SYNTAX');
  assert.ok(!gates[0].message.includes(OTHER_CASE_ID));

  const notes = {
    cases: {
      [OTHER_CASE_ID]: { judged: '其他用例失败', remedy: '忽略' },
      [CASE_ID]: { judged: '未生效原因疑为参数字符非法', remedy: '改为字母数字组合', evidence: 'Error: bad arg' },
    },
  };
  const attr = parsePriorAttribution(notes, ids, 1, 'notes-r1.json');
  assert.ok(attr);
  assert.equal(attr.confidence, 'hypothesis');
  assert.equal(attr.round, null, 'notes without `round` never invent a round number from CLI position');
  assert.equal(attr.roundRecorded, false);
  assert.equal(attr.judged, '未生效原因疑为参数字符非法');

  const notesWithRound = {
    round: 2,
    cases: {
      [CASE_ID]: { round: 2, judged: '第二次确认前置顺序有误', cause: '全局开关在建立监听之后才打开', attribution: 'producer_error', remedy: '先开启全局开关' },
    },
  };
  const recordedAttr = parsePriorAttribution(notesWithRound, ids, null, 'notes-r2.json');
  assert.ok(recordedAttr);
  assert.equal(recordedAttr.round, 2);
  assert.equal(recordedAttr.roundRecorded, true);
  assert.deepEqual([recordedAttr.cause, recordedAttr.label], ['全局开关在建立监听之后才打开', 'producer_error']);
  assert.equal(parsePriorAttribution({ item: OTHER_CASE_ID, judged: 'x', remedy: 'y' }, ids, 1, 'other.json'), null);
});

test('consecutive same-error streak counts matching rounds, sets vary_form_required, and renders round changes verbatim', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const p1 = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget mode a-1', 'show widget', 'mode a-1'), ids);
  const p2 = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget mode a_2', 'show widget', 'mode a_2'), ids);

  const rounds = [
    {
      round: 1,
      planSource: 'plans-r1/00.json',
      plan: p1,
      gateRefusals: [],
      errorSignatures: ['exec_refused:show widget:Error: missing rule'],
      attribution: {
        round: 1,
        roundRecorded: true,
        sourceFile: 'notes-r1.json',
        confidence: 'hypothesis' as const,
        judged: '可能缺少初始化',
        remedy: '改为下划线参数',
        evidenceQuotes: ['Error: missing rule'],
      },
    },
    {
      round: 2,
      planSource: 'plans-r2/00.json',
      plan: p2,
      gateRefusals: [],
      errorSignatures: ['exec_refused:show widget:Error: missing rule'],
      attribution: {
        round: 2,
        roundRecorded: true,
        sourceFile: 'notes-r2.json',
        confidence: 'hypothesis' as const,
        judged: '同一错误再次发生',
        remedy: '改查手册前置',
        evidenceQuotes: ['Error: missing rule'],
      },
    },
  ];

  const streak = analyzeRoundHistory({ currentRound: 3, rounds });
  assert.equal(streak.consecutiveSameError, 2);
  assert.deepEqual([streak.currentRound, streak.attemptLimit, streak.remainingAttempts, streak.finalAttempt], [3, 3, 0, true]);
  assert.equal(streak.varyFormRequired, false);
  assert.equal(streak.roundChanges.length, 1);

  const md = renderPriorRoundsMarkdown({ caseRef: CASE_ID, currentRound: 3, rounds, streak });
  assert.ok(md.includes('Current round: 3'));
  assert.ok(md.includes(MISSING_EVIDENCE_CAVEAT));
  assert.ok(md.includes('2 rounds in a row'));
  assert.ok(md.includes('judge independently'));
  assert.ok(md.includes('widget mode a-1') && md.includes('widget mode a_2'));
  assert.ok(md.includes('confidence: "hypothesis"'));

  const frozenRounds = [
    rounds[0],
    { ...rounds[1], attribution: { ...rounds[1].attribution, disposition: 'frozen' } },
  ];
  const frozenStreak = analyzeRoundHistory({ currentRound: 3, rounds: frozenRounds });
  assert.equal(frozenStreak.varyFormRequired, true);
});

test('D1: parseGateRefusalsFromAnswer parses multi-line submit_result JSON cleanly without dumping 500KB payload, and capper omits in fixed order', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const padding = 'x'.repeat(500_000);
  const submitPayload = {
    call_result: 'partial',
    original_cases: [
      { id: 'doc-1:c-1', autoid: CASE_ID, title: '主用例', raw: padding },
      { id: 'doc-1:c-2', autoid: OTHER_CASE_ID, title: '别案', raw: padding },
    ],
    errors: [
      { item: OTHER_CASE_ID, code: 'WRONG_CASE_CODE', pointer: '/slots/plan/0', message: '不应泄露的别案错误', fix: '无' },
      { item: CASE_ID, code: 'UNRESOLVED_COMMAND', pointer: '/slots/plan/0/data/steps/1', message: '命令未命中手册', fix: '改查手册命令节点' },
    ],
    result: {
      partitions: {
        rejected: [
          {
            code: 'PARTITION_REFUSAL',
            items: [{ autoid: CASE_ID, pointer: '/slots/plan/0/data/expects/0', message: '期望缺引用', fix: '补充 quote' }],
          },
        ],
      },
    },
  };
  const multiLineAnswer = [
    `已接收 1 条，拒绝 1 条（用例 ${OTHER_CASE_ID} 拒绝）`,
    `用例 ${CASE_ID} UNRESOLVED_COMMAND /slots/plan/0/data/steps/1`,
    '供模型引用',
    JSON.stringify(submitPayload),
  ].join('\n');

  const gates = parseGateRefusalsFromAnswer(multiLineAnswer, ids, 1);
  assert.equal(gates.length, 2);
  assert.ok(gates.every((g) => g.message.length < 500));
  assert.ok(!JSON.stringify(gates).includes('WRONG_CASE_CODE'));
  assert.ok(!JSON.stringify(gates).includes(OTHER_CASE_ID));

  const cleanPayload = {
    call_result: 'ok',
    original_cases: [{ id: 'doc-1:c-1', autoid: CASE_ID, title: '主用例', raw: padding }],
    errors: [{ item: OTHER_CASE_ID, code: 'OTHER_ERR', message: '其他案错误', fix: '' }],
    result: { partitions: { accepted: [{ autoid: CASE_ID }] } },
  };
  const cleanMultiLine = [`用例 ${CASE_ID} 已接收`, '供模型引用', JSON.stringify(cleanPayload)].join('\n');
  assert.deepEqual(parseGateRefusalsFromAnswer(cleanMultiLine, ids, 1), []);

  const p1 = parsePriorPlanSnapshot(makePlan(CASE_ID, 'cmd one', 'cmd two', 'exp'), ids);
  const mdCapped = renderPriorRoundsMarkdown({
    caseRef: CASE_ID,
    currentRound: 2,
    maxChars: 2400,
    rounds: [
      {
        round: 1,
        planSource: 'p1.json',
        plan: p1,
        gateRefusals: gates,
        errorSignatures: ['gate:UNRESOLVED_COMMAND'],
        deviceEvidence: {
          round: 1,
          verificationRun: 'run_01',
          job: 'j'.repeat(64),
          verdict: 'fail',
          passReview: null,
          logFile: 'log.txt',
          sessionFiles: { 'dut0.txt': 'dut0.txt' },
          sessionLengths: { 'dut0.txt': 11500 },
          syntaxRejected: [],
          executionRefused: [],
          stepExcerpts: [
            { stepIndex: 1, stepSummary: 'cmd one', commandText: 'cmd one', source: 'plan_step', found: true, sessionName: 'dut0.txt', excerpt: 'A'.repeat(1600) },
          ],
          inlineTail: 'T'.repeat(3000),
          logExcerpt: 'L'.repeat(2500),
          anomalyLines: ['#### Fail Num 1: critical line'],
          errorSignatures: ['exec_fail:critical'],
          withheldNotes: [],
        },
        attribution: null,
      },
    ],
    unrecordedAttribution: {
      round: null,
      roundRecorded: false,
      sourceFile: 'notes.json',
      confidence: 'hypothesis',
      judged: '关键归因结论不可被截断',
      remedy: '必须保留归因建议',
      evidenceQuotes: [],
    },
    streak: analyzeRoundHistory({ currentRound: 2, rounds: [] }),
  });
  assert.ok(mdCapped.length <= 2400, `expected <= 2400, got ${mdCapped.length}`);
  assert.ok(mdCapped.includes('History context budget and omissions disclosure'));
  assert.ok(mdCapped.includes('device session tail excerpt'));
  assert.ok(mdCapped.includes('关键归因结论不可被截断'));
  assert.ok(mdCapped.includes(MISSING_EVIDENCE_CAVEAT));
});

test('D4: step locator avoids 24-char prefix collisions, handles terminal redraws & duplicate occurrences, and flags ambiguous steps', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot({
    item: CASE_ID,
    handling: 'handled',
    slots: {
      plan: [{
        text: 'prefix + redraw + duplicate steps',
        quotes: [],
        data: {
          bucket: 'bed-a',
          blocks: [],
          replacements: [],
          steps: [
            { object: 'dut0', method: 'exec', args: ['show widget record-config -t pool -n alpha.example.test'], keywords: {} },
            { object: 'dut0', method: 'exec', args: ['show widget record-config -t member -n beta.example.test'], keywords: {} },
            { object: 'dut0', method: 'exec', args: ['show widget signing-key 256 KEY2 example.test'], keywords: {} },
            { object: 'dut0', method: 'exec', args: ['check sync status'], keywords: {} },
            { object: 'dut0', method: 'exec', args: ['check sync status'], keywords: {} },
          ],
          expects: [],
        },
      }],
    },
  }, ids);

  const sessionText = [
    'demo#show widget record-config -t pool -n alpha.example.test',
    'pool addr = 192.0.2.10',
    'demo#show widget record-config -t member -n beta.example.test',
    'member target = gw.example.test',
    'demo#show widget signing-key$y 256 KEY2 example.test',
    'KEY2 active',
    'demo#check sync status',
    'first check: sync pending',
    'demo#check sync status',
    'second check: sync done',
    'demo#',
  ].join('\n');

  const ev = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' } }), caseIds: ids, sessionTexts: sess(sessionText), logText: null, logPath: null, priorPlan: plan })!;
  const [s1, s2, s3, s4, s5] = ev.stepExcerpts;
  assert.ok(s1!.found && s1!.excerpt?.includes('pool addr = 192.0.2.10'), 'step 1 matches -t pool, never -t member');
  assert.ok(s2!.found && s2!.excerpt?.includes('member target = gw.example.test'), 'step 2 matches -t member, never -t pool');
  assert.ok(s3!.found && s3!.excerpt?.includes('KEY2 active'), 'step 3 handles terminal $ redraw preserving KEY2 token');
  assert.ok(s4!.found && s4!.excerpt?.includes('first check: sync pending'), 'first duplicate occurrence binds to step 4');
  assert.ok(s5!.found && s5!.excerpt?.includes('second check: sync done'), 'second duplicate occurrence binds to step 5');

  const ambiguousEv = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' } }), caseIds: ids, sessionTexts: sess(`${sessionText}\ndemo#check sync status\nthird check: extra occurrence\ndemo#\n`), logText: null, logPath: null, priorPlan: plan })!;
  const amb4 = ambiguousEv.stepExcerpts.find((s) => s.stepIndex === 4)!;
  assert.equal(amb4.found, false);
  assert.equal(amb4.ambiguous, true);
  assert.equal(amb4.missingNotice, AMBIGUOUS_STEP_MSG);
});

test('D2 & Section 6: short missing steps cite not-found (not 12,000 truncation), ~11,371 truncated session cites 12,000, and plan/returns mismatch throws', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget setup-early', 'show widget summary', 'ok'), ids);
  const shortSession = '\ndemo#show widget summary\nStatus: active\ndemo#\n';
  const rDoc = returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' } });
  const shortEv = extractCaseDeviceEvidence({ round: 1, returnsIndex: rDoc, caseIds: ids, sessionTexts: sess(shortSession), logText: null, logPath: null, priorPlan: plan })!;
  assert.equal(shortEv.stepExcerpts[0]!.found, false);
  assert.equal(shortEv.stepExcerpts[0]!.missingNotice, MISSING_STEP_NOT_FOUND_MSG);

  const near12kBody = Array.from({ length: 505 }, (_, i) => `demo#noise line ${String(i).padStart(3, '0')} ok`).join('\n') + '\ndemo#show widget summary\nStatus: fail\ndemo#\n';
  assert.ok(near12kBody.length >= 11_000 && near12kBody.length < 12_000);
  const nearEv = extractCaseDeviceEvidence({ round: 1, returnsIndex: rDoc, caseIds: ids, sessionTexts: sess(near12kBody), logText: null, logPath: null, priorPlan: plan })!;
  assert.equal(nearEv.stepExcerpts[0]!.missingNotice, MISSING_STEP_TRUNCATION_MSG);

  assert.throws(() => extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01bbbbbbbbbbbbbbbbbbbbbbbb', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' } }), caseIds: ids, sessionTexts: sess('\ndemo#unrelated cmd\nok\ndemo#\n'), logText: null, logPath: null, priorPlan: plan }), /from different runs/);
});

test('the commands a runner types by itself, a mode switch or one its log shows outside the steps, do not make a session look like another run\'s', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget setup-early', 'show widget summary', 'ok'), ids);
  const given = (text: string, logText: string | null) => ({
    round: 1,
    returnsIndex: { schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'e'.repeat(64), verification_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', rows: [{ item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' } }] }] },
    caseIds: ids,
    sessionTexts: new Map([['dut0.txt', { path: 'dut0.txt', text }]]),
    logText,
    logPath: null,
    priorPlan: plan,
  });
  assert.ok(extractCaseDeviceEvidence(given('demo#widget enter\ndemo(config)#widget leave\ndemo#\n', null)), 'a line after which the prompt changes switched the mode');
  assert.ok(extractCaseDeviceEvidence(given('demo#widget enter\ndemo(config)#exit\n', null)), 'a last line after which the session ends left it');
  assert.throws(() => extractCaseDeviceEvidence(given('\ndemo#widget wipe all\nok\n', null)), /from different runs \(untruncated device session matched no plan commands, executed "widget wipe all"\)/, 'a last command that printed output is still a command of the session');
  const log = ['2026-01-01 00:00:01 192.0.2.10 - sends command in config: widget wipe all', '2026-01-01 00:00:02 #######   step1: 合成步骤一', '2026-01-01 00:00:02 192.0.2.10 - sends command in config: widget setup-early'].join('\n');
  assert.ok(extractCaseDeviceEvidence(given('demo#widget wipe all\nok\ndemo#\n', log)), 'the log shows the runner sent it before the first step');
  assert.throws(() => extractCaseDeviceEvidence(given('\ndemo#widget wipe all\nok\ndemo#\n', null)), /from different runs \(untruncated device session matched no plan commands, executed "widget wipe all"\)/, 'without the log nothing says the runner sent it');
});

test('a log that came back without its beginning does not make a refused command of the plan the runner\'s own', () => {
  const ids = buildCaseIdSet(CASE_ID), plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget setup-early', 'show widget summary', 'ok'), ids);
  const steps = ['2026-01-01 00:00:02 192.0.2.10 - sends command in config: widget late', '2026-01-01 00:00:03 #######   step16: 合成步骤', '2026-01-01 00:00:03 192.0.2.10 - sends command in enable: show widget summary'].join('\n');
  const refused = (command: string) => ({ session: 'dut0.txt', command, token: 'widget', prompt: 'demo#' });
  const labels = (logText: string) => extractCaseDeviceEvidence({
    round: 1, caseIds: ids, sessionTexts: new Map(), logText, logPath: null, priorPlan: plan,
    returnsIndex: { schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'e'.repeat(64), rows: [{ item: CASE_ID, verdict: 'fail', sessions: {}, syntax_rejected: [refused('widget setup-early'), refused('widget exit')] }] }] },
  })!.syntaxRejected.map((item) => item.runner_own);
  assert.deepEqual(labels(steps), [undefined, undefined], 'the gateway alone: the first step it shows is not the first');
  assert.deepEqual([...runnerOwnLogCommands(steps)], [], 'what stands before that step is the rest of another');
  assert.deepEqual(labels('(35652 characters before this line are left out)\n\n' + steps.replace('step16', 'step2')), [undefined, undefined], 'the component says so');
  assert.deepEqual(labels('2026-01-01 00:00:01 ***   case discription    ***\n' + steps), [true, true], 'what a whole log does not have, the runner sent by itself');
});

test('a refused command the runner sent by itself, outside the announced steps, is shown as the runner\'s and is not held against the pair of plan and returns', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget setup-early', 'show widget summary', 'ok'), ids);
  const log = [
    '2026-01-01 00:00:01 192.0.2.10 - sends command in config: widget clock 0 0 1',
    '2026-01-01 00:00:02 #######   step1: 合成步骤一',
    '2026-01-01 00:00:02 192.0.2.10 - sends command in config: widget setup-early',
    '2026-01-01 00:00:03 #######   step2: 合成步骤二',
    '2026-01-01 00:00:03 192.0.2.10 - sends command in enable: show widget summary',
    '2026-01-01 00:00:04 192.0.2.11 - sends command in config: widget wipe all',
    '2026-01-01 00:00:05 192.0.2.11 - sends command in config: widget wipe peers',
    '2026-01-01 00:00:06 #######   end case: ' + CASE_ID,
    '2026-01-01 00:00:06 192.0.2.11 - sends command in config: widget of the next case',
  ].join('\n');
  assert.deepEqual([...runnerOwnLogCommands(log)].sort(), ['widget clock 0 0 1', 'widget wipe all', 'widget wipe peers']);
  assert.deepEqual([...runnerOwnLogCommands('no step is announced\n192.0.2.10 - sends command in config: widget wipe all')], []);
  const returnsWith = (row: Record<string, unknown>) => ({ schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'e'.repeat(64), verification_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', rows: [{ item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' }, ...row }] }] });
  const given = (row: Record<string, unknown>, logText: string | null) => ({ round: 1, returnsIndex: returnsWith(row), caseIds: ids, sessionTexts: new Map([['dut0.txt', { path: 'dut0.txt', text: 'demo#show widget summary\nStatus: active\ndemo#\n' }]]), logText, logPath: null, priorPlan: plan });
  const evidence = extractCaseDeviceEvidence(given({ syntax_rejected: [{ session: 'dut0.txt', command: 'widget wipe all', token: 'wipe', prompt: 'demo#' }], execution_refused: [{ session: 'dut0.txt', command: 'widget wipe peers', prompt: 'demo(config)#', reply: ['Failed to execute the command'] }] }, log))!;
  assert.deepEqual(evidence.syntaxRejected.map((item) => [item.command, item.runner_own]), [['widget wipe all', true]]);
  assert.deepEqual(evidence.executionRefused.map((item) => [item.command, item.runner_own]), [['widget wipe peers', true]]);
  assert.throws(() => extractCaseDeviceEvidence(given({ syntax_rejected: [{ session: 'dut0.txt', command: 'widget wipe all', token: 'wipe', prompt: 'demo#' }] }, null)), /from different runs \(syntax_rejected command "widget wipe all" not in plan steps\)/);
  const otherPlan = log.replace('sends command in enable: show widget summary', 'sends command in config: widget from another plan');
  assert.throws(() => extractCaseDeviceEvidence(given({ syntax_rejected: [{ session: 'dut0.txt', command: 'widget from another plan', token: 'from', prompt: 'demo#' }] }, otherPlan)), /from different runs \(syntax_rejected command "widget from another plan" not in plan steps\)/);
  const beneath = extractCaseDeviceEvidence(given({ execution_refused: [{ session: 'dut0.txt', command: 'widget enter', prompt: 'demo#', reply: ['Someone else holds it.', 'Failed to execute the command'] }], syntax_rejected: [{ session: 'dut0.txt', command: 'widget setup-early', token: 'widget', prompt: 'demo#' }] }, log))!;
  assert.deepEqual(beneath.executionRefused.map((item) => [item.command, item.runner_own, item.unlogged]), [['widget enter', true, true]]);
  assert.deepEqual(beneath.syntaxRejected.map((item) => [item.command, item.runner_own, item.unlogged]), [['widget setup-early', undefined, undefined]], 'a step\'s own command stays the plan\'s');
  assert.deepEqual(runnerLoggedCommands(log).slice(0, 3), ['widget clock 0 0 1', 'widget setup-early', 'show widget summary']);
  const ran = (run: string) => parsePriorPlanSnapshot({ ...makePlan(CASE_ID, 'widget setup-early', 'show widget summary', 'ok'), plan_run: run }, ids);
  const job = (run: string, row: Record<string, unknown>) => ({ ...given(row, null), returnsIndex: { schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'e'.repeat(64), plan_run: run, rows: [{ item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' }, ...row }] }] } });
  const unexplained = { syntax_rejected: [{ session: 'dut0.txt', command: 'widget nobody accounts for', token: 'nobody', prompt: 'demo#' }] };
  assert.ok(extractCaseDeviceEvidence({ ...job('run_01cccccccccccccccccccccccc', unexplained), priorPlan: ran('run_01cccccccccccccccccccccccc') }));
  assert.throws(() => extractCaseDeviceEvidence({ ...job('run_01dddddddddddddddddddddddd', unexplained), priorPlan: ran('run_01cccccccccccccccccccccccc') }), /from different runs \(plan_run mismatch: run_01cccccccccccccccccccccccc != run_01dddddddddddddddddddddddd\)/);
  assert.throws(() => extractCaseDeviceEvidence(job('run_01cccccccccccccccccccccccc', unexplained)), /from different runs \(syntax_rejected command "widget nobody accounts for" not in plan steps\)/, 'a plan that does not say its run is still guessed');
  const twice = log.replace('widget wipe all', 'widget setup-early');
  assert.ok(!runnerOwnLogCommands(twice).has('widget setup-early'));
});

test('D5 & D6: error words in benign free text never trigger a false streak, normalized framework/contract failures match across rounds, and unrecorded notes never forge round 1', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget on', 'show widget query', 'NO_ERROR'), ids);

  const benignEv = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' }, log: 'log.txt' }), caseIds: ids, sessionTexts: sess('demo#show widget query\n;; widget status: NO_ERROR, id: 1001\ndemo#\n'), logText: 'dispatched show widget query\n;; widget reply: kind QUERY, status: NO_ERROR, id: 49684, no error found\n', logPath: 'log.txt', priorPlan: plan })!;
  assert.deepEqual(benignEv.anomalyLines, []);
  assert.deepEqual(benignEv.errorSignatures, ['device_verdict:fail']);
  const falseStreakCheck = analyzeRoundHistory({ currentRound: 3, rounds: [{ round: 1, plan, deviceEvidence: benignEv, gateRefusals: [], attribution: null, errorSignatures: benignEv.errorSignatures }, { round: 2, plan, deviceEvidence: benignEv, gateRefusals: [], attribution: null, errorSignatures: benignEv.errorSignatures }] });
  assert.equal(falseStreakCheck.consecutiveSameError, 1);
  assert.equal(falseStreakCheck.varyFormRequired, false);

  const evR1 = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01aaaaaaaaaaaaaaaaaaaaaaaa', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' }, log: 'log.txt' }), caseIds: ids, sessionTexts: sess('demo#show widget query\nfailed\ndemo#\n'), logText: '#### Fail Num 1: assert expect failed at Mon Nov 14 15:00:01 2026 id: 49684 rc=0x1a2b\n', logPath: 'log.txt', priorPlan: plan })!;
  const evR2 = extractCaseDeviceEvidence({ round: 2, returnsIndex: returnsDoc('run_01bbbbbbbbbbbbbbbbbbbbbbbb', { item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'dut0.txt' }, log: 'log.txt' }), caseIds: ids, sessionTexts: sess('demo#show widget query\nfailed\ndemo#\n'), logText: '#### Fail Num 2: assert expect failed at Mon Nov 14 15:08:19 2026 id: 51209 rc=0x1a2b\n', logPath: 'log.txt', priorPlan: plan })!;
  assert.equal(evR1.errorSignatures.length, 1);
  assert.deepEqual(evR1.errorSignatures, evR2.errorSignatures);

  const streak = analyzeRoundHistory({ currentRound: 3, rounds: [{ round: 1, plan, deviceEvidence: evR1, gateRefusals: [], attribution: null, errorSignatures: evR1.errorSignatures }, { round: 2, plan, deviceEvidence: evR2, gateRefusals: [], attribution: null, errorSignatures: evR2.errorSignatures }] });
  assert.equal(streak.consecutiveSameError, 2);
  assert.equal(streak.varyFormRequired, false);

  const streakFrozen = analyzeRoundHistory({ currentRound: 3, rounds: [{ round: 1, plan, deviceEvidence: evR1, gateRefusals: [], attribution: null, errorSignatures: evR1.errorSignatures }, { round: 2, plan, deviceEvidence: evR2, gateRefusals: [], attribution: { round: 2, roundRecorded: true, sourceFile: 'attr-r2.json', disposition: 'frozen', confidence: 'hypothesis', judged: '归因已冻结，需更换做法', remedy: '更换命令形态', evidenceQuotes: [] }, errorSignatures: evR2.errorSignatures }] });
  assert.equal(streakFrozen.varyFormRequired, true);

  const mdUnrecorded = renderPriorRoundsMarkdown({ caseRef: CASE_ID, currentRound: 2, rounds: [], streak: analyzeRoundHistory({ currentRound: 2, rounds: [] }), unrecordedAttribution: { round: null, roundRecorded: false, sourceFile: 'notes.json', confidence: 'hypothesis', judged: '未记录轮次的分析', remedy: '补查接口状态', evidenceQuotes: [] } });
  assert.ok(mdUnrecorded.includes('Latest failure attribution (round unrecorded)'));
  assert.ok(!mdUnrecorded.includes('round 1) failure attribution'));
  assert.ok(!mdUnrecorded.includes('Previous round (round 1)'));
});

function buildScrollLine(prompt: string, fullCmd: string, viewportCols = 60): string {
  const firstSlice = fullCmd.slice(0, viewportCols);
  let out = `${prompt}${firstSlice}`;
  let cursor = firstSlice.length;
  const tailChunkLen = Math.min(24, Math.max(0, fullCmd.length - viewportCols - 5));
  const scrollUntil = fullCmd.length - tailChunkLen;
  while (cursor < scrollUntil) {
    const vis = fullCmd.slice(cursor - (viewportCols - 2), cursor + 1);
    out += '\b'.repeat(viewportCols) + '$' + vis;
    cursor += 1;
  }
  if (tailChunkLen > 0) {
    const frameBody = fullCmd.slice(cursor - (viewportCols - 9), cursor + 1);
    const pad = viewportCols - 1 - frameBody.length;
    out += '\b'.repeat(viewportCols) + '$' + frameBody + ' '.repeat(pad) + '\b'.repeat(pad) + fullCmd.slice(cursor + 1);
  }
  return out;
}

test('N1: horizontal-scroll \\x08/$ redraws match >=220-char commands and keep readable error excerpts', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const prefix = 'set synthetic param alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey xray yankee zulu ';
  const cmdOne = `${prefix}token-one token-two mode ONE tail-check`;
  const cmdTwo = `${prefix}token-one token-two mode TWO tail-check`;
  assert.ok(cmdOne.length > 220);

  const rawLineKsk = buildScrollLine('Dut0(config)#', cmdOne);
  assert.ok(rawLineKsk.length > 1000, 'raw terminal redraw stream exceeds naive excerpt cap');
  const decoded = decodeHorizontalScrollRedraw(rawLineKsk);
  assert.equal(decoded, `Dut0(config)#${cmdOne}`);
  const tsLogLine = buildScrollLine('2026-11-14 09:52:52 ', cmdOne, 75);
  assert.equal(decodeHorizontalScrollRedraw(tsLogLine), `2026-11-14 09:52:52 ${cmdOne}`);

  const session = [
    'Dut0(config)#echo start',
    rawLineKsk,
    '% Error: Unrecognized parameter near token tail-check',
    buildScrollLine('Dut0(config)#', cmdTwo),
    '% Info: Applied TWO variant',
  ].join('\n');

  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, cmdOne, cmdTwo, 'TWO succeeded'), ids);
  assert.ok(plan);

  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01bbbbbbbbbbbbbbbbbbbbbbbb', { item: CASE_ID, verdict: 'fail', runner_verdict: 'fail', sessions: { 'dut0.log': 'd'.repeat(12) + `/cases/${CASE_ID}/dut0.log` } }), caseIds: ids, sessionTexts: sess(session, 'dut0.log'), priorPlan: plan })!;

  assert.ok(evidence);
  assert.equal(evidence.stepExcerpts.length, 2);
  assert.equal(evidence.stepExcerpts[0].found, true);
  assert.equal(evidence.stepExcerpts[1].found, true);
  assert.ok(evidence.stepExcerpts[0].excerpt?.includes('mode ONE tail-check'));
  assert.ok(evidence.stepExcerpts[0].excerpt?.includes('% Error: Unrecognized parameter'));
  assert.ok(!evidence.stepExcerpts[0].excerpt?.includes('mode TWO tail-check'));
  assert.ok(!evidence.stepExcerpts[0].excerpt?.includes('\b'));
  assert.ok(!evidence.inlineTail.includes('\b'), 'inlineTail must decode scroll redraws without raw BS bytes');
  assert.ok(evidence.inlineTail.includes(cmdOne), 'inlineTail preserves the decoded long command');
  assert.ok(evidence.stepExcerpts[1].excerpt?.includes('% Info: Applied TWO variant'));
});

test('N2: MISSING_STEP_TRUNCATION_MSG only triggers before first retained anchor in >=11k session when cmd absent', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const cmd1 = 'configure missing-pre-anchor step alpha';
  const cmd2 = 'show retained-middle status';
  const cmd3 = 'show missing-post-anchor status';
  const plan = { item: CASE_ID, handling: 'handled', slots: { plan: [{ text: 'N2 test', quotes: [{ reference: 'src:' + '2'.repeat(64) + '/kityminder@1/n/e1', text: 'synth' }], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [cmd1, cmd2, cmd3].map((c) => ({ object: 'dut0', method: 'exec', args: [c], keywords: {} })), expects: [{ text: 'ok', after: 3 }] } }] } };
  const snapshot = parsePriorPlanSnapshot(plan, ids);
  assert.ok(snapshot);

  const filler = 'R'.repeat(11_400);
  const longSession = `${filler}\nDut0#${cmd2}\nok-middle\nDut0#`;
  const ev = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc('run_01cccccccccccccccccccccccc', { item: CASE_ID, verdict: 'fail', runner_verdict: 'fail', sessions: { 'dut0.log': 'e'.repeat(12) + `/cases/${CASE_ID}/dut0.log` } }), caseIds: ids, sessionTexts: sess(longSession, 'dut0.log'), priorPlan: snapshot })!;

  assert.ok(ev);
  assert.ok((ev.sessionLengths['dut0.log'] ?? 0) >= 11_000);
  assert.equal(ev.stepExcerpts[0].found, false);
  assert.equal(ev.stepExcerpts[0].missingNotice, MISSING_STEP_TRUNCATION_MSG);
  assert.equal(ev.stepExcerpts[1].found, true);
  assert.equal(ev.stepExcerpts[2].found, false);
  assert.equal(ev.stepExcerpts[2].missingNotice, MISSING_STEP_NOT_FOUND_MSG);
});

test('N3 & N4: accepted missing_input splits from gate refusals, strips internal IDs, and avoids duplication', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const fullMissingMsg = '尚未取得本检查所需的事实：缺少自动化用例 Excel（含规则；细节）。';
  const acceptedRaw = JSON.stringify({
    acceptance: 'accepted',
    errors: [
      {
        code: 'missing_input',
        item: CASE_ID,
        path: '/items/0',
        message: fullMissingMsg,
        fix:
          `补齐点名的事实后重交；缺失事实：${fullMissingMsg}；请补充具体 Mbps 数值，请求 rec:`
          + 'f'.repeat(64)
          + '，受众 usr_worker01，期限 2026-11-14T07:12:34.567Z：运行者用 upload_file 补齐',
        requirement: 'workbook_verified',
      },
    ],
  });

  const notAcceptedRaw = JSON.stringify({
    acceptance: 'not_accepted',
    gate: 'plan_schema',
    code: 'missing_field',
    pointer: `plans/${CASE_ID}.json#/slots/plan/0/steps/0`,
    message: '缺少必需字段 ref usr_admin02 2026-11-14T08:00:00.123Z rec:' + 'a'.repeat(64),
    fix: '补充真实引用节点路径',
  });

  const parsedAccepted = parseHubAnswerNotices(acceptedRaw, ids, 1);
  assert.equal(parsedAccepted.acceptanceParsed, true);
  assert.equal(parsedAccepted.acceptance, 'accepted');
  assert.equal(parsedAccepted.refusals.length, 0);
  assert.equal(parsedAccepted.acceptedNotices.length, 1);
  assert.equal(parseGateRefusalsFromAnswer(acceptedRaw, ids, 1).length, 0);

  const parsedEmpty = parseHubAnswerNotices('', ids, 1);
  assert.deepEqual(parsedEmpty, { acceptanceParsed: false, acceptance: null, refusals: [], acceptedNotices: [] });
  const parsedPlainMissingAcc = parseHubAnswerNotices(`${CASE_ID} BAD_INPUT 缺少关键字段`, ids, 1);
  assert.equal(parsedPlainMissingAcc.acceptanceParsed, false);
  assert.equal(parsedPlainMissingAcc.acceptance, null);
  assert.equal(parsedPlainMissingAcc.refusals.length, 1);

  const sanitizedFix = parsedAccepted.acceptedNotices[0].fix ?? '';
  assert.ok(!/rec:[0-9a-f]{16,64}/i.test(sanitizedFix));
  assert.ok(!/\busr_[A-Za-z0-9_-]+/.test(sanitizedFix));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z/.test(sanitizedFix));
  assert.ok(sanitizedFix.includes('2026-11-14 07:12 UTC'), 'ms timestamp rounded to minute UTC');
  assert.ok(!sanitizedFix.includes('缺失事实：'), 'duplicate middle 缺失事实：<message> stripped whole from fix');
  assert.ok(!sanitizedFix.includes('（含规则；细节）'), 'multi-clause duplicate message stripped without leaving fragments');
  assert.ok(sanitizedFix.includes('请补充具体 Mbps 数值'));

  assert.equal(
    sanitizeHubAnswerField('hello usr_abc rec:' + 'b'.repeat(64) + ' at 2026-11-14T07:00:00.000Z'),
    'hello at 2026-11-14 07:00 UTC',
  );

  const plan = parsePriorPlanSnapshot(makePlan(CASE_ID, 'cmd1', 'cmd2', 'expect ok'), ids);
  assert.ok(plan);

  const r1AcceptedRaw = JSON.stringify({
    acceptance: 'accepted',
    errors: [
      {
        code: 'missing_input',
        item: CASE_ID,
        path: '/items/0',
        message: '缺失第一轮前置材料。',
        fix: '请补充第一轮旧缺失参数',
      },
    ],
  });
  const parsedR1Acc = parseHubAnswerNotices(r1AcceptedRaw, ids, 1);

  const r1Accepted: PriorRoundRecordLike = {
    round: 1,
    plan,
    gateRefusals: [],
    acceptedNotices: parsedR1Acc.acceptedNotices,
    errorSignatures: [],
  };
  const r2Accepted: PriorRoundRecordLike = {
    round: 2,
    plan,
    gateRefusals: [],
    acceptedNotices: parsedAccepted.acceptedNotices,
    errorSignatures: [],
  };

  const streakAcc = analyzeRoundHistory({ currentRound: 3, rounds: [r1Accepted, r2Accepted] });
  assert.equal(streakAcc.varyFormRequired, false);
  assert.equal(consecutiveRepeatedGateCodes([r1Accepted, r2Accepted]).length, 0);

  const mdAccepted = renderPriorRoundsMarkdown({
    caseRef: CASE_ID,
    currentRound: 3,
    rounds: [r1Accepted, r2Accepted],
    streak: streakAcc,
  });
  assert.ok(mdAccepted.includes('Hub accepted with pending items'));
  assert.ok(!mdAccepted.includes('Hub 门禁拒绝'));
  assert.ok(!mdAccepted.includes('Hub did not accept'));
  assert.ok(!mdAccepted.includes('vary_form_required'));
  assert.ok(!/rec:[0-9a-f]{16,64}/i.test(mdAccepted));
  assert.ok(mdAccepted.includes('请补充第一轮旧缺失参数'));
  const occurrences = mdAccepted.split('请补充具体 Mbps 数值').length - 1;
  assert.equal(occurrences, 1, 'latest round Hub notice should not repeat verbatim in both summary and 上一轮 section');

  const item = {
    id: CASE_ID,
    autoid: 'autoid-n3',
    reference: 'src:' + '3'.repeat(64) + '/kityminder@1/n/case1',
    fields: {
      title: '合成 N3 案例',
      recomposition: {
        record: {
          kept: [],
          dropped: [],
          moved: [],
          added: [],
          notes: '',
        },
      },
    },
    text: '合成 N3 案例',
    handling: 'handled',
    slots: { plan: [{ reference: 'src:' + '3'.repeat(64) + '/kityminder@1/n/e1', text: '合成规则', quotes: [] }] },
  };
  const emptyKnowledge = { root: 'root', nodes: new Map(), lines: new Map() };

  const briefAccepted = buildCompileBrief({
    item,
    index: CASE_ID,
    knowledge: emptyKnowledge,
    policy: null,
    round: 3,
    priorRounds: [r1Accepted, r2Accepted],
    createdAt: '2026-11-14T16:00:00Z',
  });
  assert.ok(briefAccepted);
  assert.deepEqual(briefAccepted.round_history.repeated_gate_codes, []);
  assert.equal(briefAccepted.task.vary_form_required, false);
  assert.ok(!briefAccepted.task.directives.some((d) => d.includes('Recurring mechanical gate code')));
  assert.equal(validateCompileBrief(briefAccepted, item).ok, true);
  const mdBriefAcc = renderCompileBriefMd(briefAccepted);
  assert.ok(mdBriefAcc.includes('Hub accepted with pending items'));
  assert.ok(!mdBriefAcc.includes('vary_form_required'));

  const parsedNotAcc = parseHubAnswerNotices(notAcceptedRaw, ids, 1);
  assert.equal(parsedNotAcc.acceptanceParsed, true);
  assert.equal(parsedNotAcc.acceptance, 'not_accepted');
  assert.equal(parsedNotAcc.refusals.length, 1);
  assert.equal(parsedNotAcc.acceptedNotices.length, 0);

  const notAcceptedEnvelope = JSON.stringify({
    call_result: 'error',
    acceptance: 'not_accepted',
    errors: [
      {
        code: 'RUN_SUPERSEDED',
        path: '/run',
        message: '运行已被新修订取代 usr_admin02 rec:' + 'c'.repeat(64),
        fix: '对新运行提交',
      },
    ],
  });
  const parsedEnvelope = parseHubAnswerNotices(notAcceptedEnvelope, ids, 2);
  assert.equal(parsedEnvelope.acceptanceParsed, true);
  assert.equal(parsedEnvelope.acceptance, 'not_accepted');
  assert.equal(parsedEnvelope.refusals.length, 1);
  assert.equal(parsedEnvelope.refusals[0].code, 'RUN_SUPERSEDED');
  assert.ok(!/usr_|rec:/.test(parsedEnvelope.refusals[0].message));

  const r1Ref: PriorRoundRecordLike = { round: 1, plan, gateRefusals: parsedNotAcc.refusals, errorSignatures: ['gate:missing_field'] };
  const r2Ref: PriorRoundRecordLike = { round: 2, plan, gateRefusals: parsedNotAcc.refusals, errorSignatures: ['gate:missing_field'] };
  const briefRefused = buildCompileBrief({
    item,
    index: CASE_ID,
    knowledge: emptyKnowledge,
    policy: null,
    round: 3,
    priorRounds: [r1Ref, r2Ref],
    createdAt: '2026-11-14T16:00:00Z',
  });
  assert.ok(briefRefused);
  assert.deepEqual(briefRefused.round_history.repeated_gate_codes, ['missing_field']);
  assert.equal(briefRefused.task.vary_form_required, true);
  const gateDirective = briefRefused.task.directives.find((d) => d.includes('Recurring mechanical gate code(s) missing_field'));
  assert.ok(gateDirective?.includes('path and field requirement'));
  assert.equal(validateCompileBrief(briefRefused, item).ok, true);
  const mdRefused = renderCompileBriefMd(briefRefused);
  assert.ok(mdRefused.includes('Hub did not accept'));
  assert.ok(!mdRefused.includes('Hub 门禁拒绝'));
});

type PriorRoundRecordLike = Parameters<typeof analyzeRoundHistory>[0]['rounds'][number];

test('a round whose dispatch did not reach the case is no device error: it makes no signature and no streak, and the brief says why', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const reason = '同一份自动化用例 Excel 中排在前面的原始用例 990000000000000300 合成用例 300 在第 9 步出现异常，运行器中止了整本，本条没有在设备上执行';
  const next_action = '修正前一条后重新上机；本次不算本条的一次上机';
  const returnsIndex = { schema: 'device-returns@1', run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', jobs: [{ job: 'j'.repeat(64), verification_run: 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', rows: [{ item: CASE_ID, verdict: 'none', not_executed: { reason, next_action, aborted_by: { item: '990000000000000300', step: 9 } }, log: null, sessions: {} }] }] };
  const ev = extractCaseDeviceEvidence({ round: 1, returnsIndex, caseIds: ids, sessionTexts: new Map(), logText: null, logPath: null })!;
  assert.deepEqual(ev.errorSignatures, [], 'no device_verdict:none for a case the device never saw');
  const told = { reason: 'the executor ended the workbook at test case 990000000000000300, step 9, which stands before this one', next_action: 'execute this test case again when that one is corrected' };
  assert.deepEqual(ev.notExecuted, told, 'the sentence of the index is for people');
  const rounds = [{ round: 1, deviceEvidence: ev, gateRefusals: [], acceptedNotices: [], attribution: null, errorSignatures: [...ev.errorSignatures] }];
  const streak = analyzeRoundHistory({ currentRound: 2, rounds });
  assert.equal(streak.consecutiveSameError, 0);
  const md = renderPriorRoundsMarkdown({ caseRef: CASE_ID, currentRound: 2, rounds, streak });
  assert.ok(md.includes('Not executed on device (does not count as a test-execution round)') && md.includes(told.reason) && md.includes(told.next_action) && !md.includes(reason), md);
  assert.ok(!md.includes('device_verdict'));
  const ran = { ...returnsIndex, jobs: [{ ...returnsIndex.jobs[0], rows: [{ item: CASE_ID, verdict: 'fail', log: null, sessions: {} }] }] };
  const failed = extractCaseDeviceEvidence({ round: 1, returnsIndex: ran, caseIds: ids, sessionTexts: new Map(), logText: null, logPath: null })!;
  assert.deepEqual([failed.errorSignatures, failed.notExecuted], [['device_verdict:fail'], undefined]);
});

test('a typed block gives its command to the plan-versus-returns check, and a back-filled command matches what the device echoed, whole or cut', () => {
  const ids = buildCaseIdSet(CASE_ID, { id: `case-${CASE_ID}`, fields: { autoid: CASE_ID } });
  const plan = parsePriorPlanSnapshot({ item: `case-${CASE_ID}`, handling: 'handled', slots: { plan: [{ data: { steps: [], blocks: [
    { id: 'b1', kind: 'CONFIG', call: { object: 'DUT_0', method: 'cmd_config', args: ['widget key publish "example.test" "example.test.key.{}.pub"'], keywords: {} }, input_register: 'key_id' },
    { id: 'b2', kind: 'CONFIG', call: { object: 'DUT_0', method: 'cmd_config', args: ['widget seal "example.test"'], keywords: {} } },
  ] } }] } }, ids, 'plans-r1/00.json');
  const norms = plan.blocks.map((block) => block.commandText ?? '');
  assert.deepEqual(norms, ['widget key publish "example.test" "example.test.key.{}.pub"', 'widget seal "example.test"'], 'the command of a typed block is read, so a refused command of the block is not foreign to the plan');
  assert.equal(commandMatchesPlanSet('widget key publish "example.test" "example.test.key.34332.pub"', norms, norms, false), true, 'the captured value in place of {}');
  assert.equal(commandMatchesPlanSet('widget key publish "example.te', norms, norms, true), true, 'an echo cut before the placeholder');
  assert.equal(commandMatchesPlanSet('widget key publish "example.test" "example.test.key.343', norms, norms, true), true, 'an echo cut inside the captured value');
  assert.equal(commandMatchesPlanSet('widget key revoke "example.test" "example.test.key.34332.pub"', norms, norms, false), false);
  assert.equal(commandMatchesPlanSet('widget reseal "example.te', norms, norms, true), false);
});

test('a prior plan that holds length placeholders is matched to the device by the names it sent and said by the placeholders it was written with', () => {
  const ids = buildCaseIdSet(CASE_ID);
  const sent = expandText('{{domain:200|pfx|sfx}}').text, longer = expandText('{{domain:204|pfx|sfx}}').text;
  const written = makePlan(CASE_ID, 'widget host {{domain:200|pfx|sfx}}', 'show widget host', 'Host', 'no widget host {{domain:200|pfx|sfx}}');
  const plan = parsePriorPlanSnapshot(written, ids, 'rework-2/prior-plans/00.json');
  assert.deepEqual(plan.steps.map((step) => step.commandText), [`widget host ${sent}`, 'show widget host', `no widget host ${sent}`], 'the commands are the ones that were sent');
  assert.equal(plan.steps[0]!.args[0], `widget host ${sent}`);
  assert.equal(plan.steps[0]!.summary, '[1] dut0.exec("widget host {{domain:200|pfx|sfx}}") // 第一步配置', 'and the summary is the plan as it was written');
  assert.ok(plan.steps.every((step) => !step.summary.includes(sent)));

  // the device printed the names it was sent; the plan is not taken for another run's, and its steps are found
  const session = ['seat#show widget host', 'Host: ok', `seat#widget host ${sent}`, 'Error: name too long', `seat#no widget host ${sent}`, 'seat#'].join('\n');
  const returnsIndex = { schema: 'device-returns@1', jobs: [{ job: 'c'.repeat(64), rows: [{ item: CASE_ID, verdict: 'fail', sessions: { 'dut0.txt': 'c/dut0.txt' }, syntax_rejected: [], execution_refused: [{ session: 'dut0.txt', prompt: 'seat#', command: `widget host ${sent}`, reply: ['Error: name too long'] }] }] }] };
  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex, caseIds: ids, sessionTexts: new Map([['dut0.txt', { path: 'dut0.txt', text: session }]]), logText: '', logPath: null, priorPlan: plan })!;
  const refused = evidence.stepExcerpts.find((step) => step.commandText === `widget host ${sent}`);
  assert.ok(refused?.found, 'the step is found in the device text by the name that was sent');
  assert.equal(refused?.source, 'execution_refused');
  const literal = parsePriorPlanSnapshot(makePlan(CASE_ID, `widget host ${sent}`, 'show widget host', 'Host', `no widget host ${sent}`), ids);
  assert.deepEqual(literal.steps.map((step) => step.commandText), plan.steps.map((step) => step.commandText), 'a plan that holds the names is read the same');
  assert.ok(literal.steps[0]!.summary.includes(sent), 'and said as it was written');

  // a name of another length is another placeholder in the rounds' changes
  const second = parsePriorPlanSnapshot(makePlan(CASE_ID, 'widget host {{domain:204|pfx|sfx}}', 'show widget host', 'Host', 'no widget host {{domain:204|pfx|sfx}}'), ids);
  const diff = diffPlanSnapshots(plan, second, 1, 2);
  assert.ok(diff.lines.some((line) => line.includes('{{domain:204|pfx|sfx}}')) && diff.lines.every((line) => !line.includes(longer)), diff.lines.join('\n'));
  const md = renderPriorRoundsMarkdown({ caseRef: CASE_ID, currentRound: 3, rounds: [{ round: 1, planSource: 'p1.json', plan, deviceEvidence: null, gateRefusals: [], errorSignatures: [], attribution: null }, { round: 2, planSource: 'p2.json', plan: second, deviceEvidence: null, gateRefusals: [], errorSignatures: [], attribution: null }], streak: analyzeRoundHistory({ currentRound: 3, rounds: [{ round: 1, plan, gateRefusals: [], errorSignatures: [], attribution: null }, { round: 2, plan: second, gateRefusals: [], errorSignatures: [], attribution: null }] }) });
  assert.ok(md.includes('widget host {{domain:204|pfx|sfx}}') && !md.includes(sent) && !md.includes(longer), 'the brief reads the names by what they stand for');
});

test('a refused command whose echo the device cut is known by its beginning when the next plan sends it again', () => {
  // The shapes of the real compile of 2026-12-03: the plan holds the long name as its length placeholder in a block's `call`, the device was sent
  // the name written out (more than 260 characters) and echoed the first 67 of the command.
  const written = 'widget host name {{domain:253|www|com}}', sent = expandText(written).text;
  assert.ok(sent.length > 260 && !sent.includes('{{'));
  const planOf = (command: string) => ({ item: 'doc:00', slots: { plan: [{ data: { blocks: [{ id: 'b_add', kind: 'STEP', call: { object: 'dut0', method: 'cmd_config', args: [command], keywords: {} }, author_step_refs: ['1'] }], steps: [], expects: [] } }] } });
  const row = (refused: unknown) => ({ schema: 'device-returns@1', jobs: [{ job: 'c'.repeat(64), outcome: 'effective', rows: [{ item: CASE_ID, verdict: 'fail', syntax_rejected: [], execution_refused: [refused] }] }] });
  const prior = extractPriorDeviceRejections({ returnsIndex: row({ session: 'dut0.txt', prompt: 'seat(config)#', command: sent.slice(0, 67), reply: ['Exceeded the maximum length (128) of domain name.', 'Failed to execute the command'], echo_cut: true }), caseIds: new Set([CASE_ID]), priorPlanRaw: planOf(written), round: 1 });
  assert.equal(prior.length, 1);
  assert.equal(prior[0]!.echo_cut, true);
  assert.deepEqual(prior[0]!.author_step_refs, ['1'], 'the cut echo is tied to the step that sent the command');
  assert.equal(prior[0]!.normalized_command, sent, 'the cut echo is resolved to the one command of the plan that begins with it');
  assert.equal(repeatedDeviceRejections(planOf(written), prior)[0]?.round, 1, 'the same command written again is recognised');
  assert.equal(repeatedDeviceRejections(planOf('widget host name "' + sent.slice('widget host name '.length) + '"'), prior)[0]?.round, 1, 'and so is the same name written out in quotes');
  assert.deepEqual(repeatedDeviceRejections(planOf('widget host alias {{domain:253|www|com}}'), prior), [], 'another command is not');
  // The device said the name is too long: a shorter name is the change it points to, and begins with the same 67 characters.
  assert.deepEqual(repeatedDeviceRejections(planOf('widget host name {{domain:128|www|com}}'), prior), [], 'a name of another length is another command');
  // Two commands of the plan begin with the echo: which one was refused is not known, so nothing is taken for a repetition.
  const twoSteps = { item: 'doc:00', slots: { plan: [{ data: { blocks: [planOf(written).slots.plan[0]!.data.blocks[0]!, { ...planOf('widget host name {{domain:200|www|com}}').slots.plan[0]!.data.blocks[0]!, id: 'b_other' }], steps: [], expects: [] } }] } };
  const unsure = extractPriorDeviceRejections({ returnsIndex: row({ session: 'dut0.txt', prompt: 'seat(config)#', command: sent.slice(0, 67), reply: ['Failed to execute the command'], echo_cut: true }), caseIds: new Set([CASE_ID]), priorPlanRaw: twoSteps, round: 1 });
  assert.equal(unsure[0]!.normalized_command, sent.slice(0, 67));
  assert.deepEqual(repeatedDeviceRejections(planOf(written), unsure), []);
  // An echo that was not cut is compared whole, as before: a longer command that only begins like it is another command.
  const whole = extractPriorDeviceRejections({ returnsIndex: row({ session: 'dut0.txt', prompt: 'seat(config)#', command: 'widget host name www.short.example', reply: ['Failed to execute the command'] }), caseIds: new Set([CASE_ID]), priorPlanRaw: planOf('widget host name www.short.example'), round: 1 });
  assert.equal(whole[0]!.echo_cut, undefined);
  assert.deepEqual(repeatedDeviceRejections(planOf('widget host name www.short.example.org'), whole), []);
});

test('a command the device rejected for its syntax is another command once the word it marked is written in quotes', () => {
  // The shape of the real compile of 2026-12-15: the author's command holds a wildcard, the plan sent it as written, the device marked the wildcard word and
  // took nothing; the commands of the cases that had passed carry such an argument in quotes.
  const planOf = (command: string) => ({ item: 'doc:00', slots: { plan: [{ data: { blocks: [{ id: 'b_add', kind: 'STEP', call: { object: 'dut0', method: 'cmd_config', args: [command], keywords: {} }, author_step_refs: ['1'] }], steps: [], expects: [] } }] } });
  const sent = 'widget filter record r1 2 *.example 2';
  const row = { schema: 'device-returns@1', jobs: [{ job: 'c'.repeat(64), outcome: 'effective', rows: [{ item: CASE_ID, verdict: 'fail', syntax_rejected: [{ session: 'dut0.txt', prompt: 'seat(config)#', command: sent, token: '*.example' }], execution_refused: [] }] }] };
  const prior = extractPriorDeviceRejections({ returnsIndex: row, caseIds: new Set([CASE_ID]), priorPlanRaw: planOf(sent), round: 1 });
  assert.deepEqual(prior.map((one) => [one.source, one.normalized_command]), [['syntax_rejected', sent]]);
  assert.equal(repeatedDeviceRejections(planOf(sent), prior)[0]?.round, 1, 'the command sent again as it was is a repetition');
  assert.equal(repeatedDeviceRejections(planOf('widget  filter record r1 2 *.example 2'), prior)[0]?.round, 1, 'and so is the same command with other spacing');
  assert.deepEqual(repeatedDeviceRejections(planOf('widget filter record r1 2 "*.example" 2'), prior), [], 'with the marked word in quotes it is the change the rejection asks for');
});

test('a command the device rejected through one call is another command when the plan sends it through another call', () => {
  // The shape of the first real compile on Hub 0.5.34 (2026-12-20): round 1 sent an enable-level show command through the partition's enable method
  // and the device read the line at its config prompt and marked a word; the writer sent the same line through the global enable method, and the plan was
  // sent back four times as the same command sent again.
  const planOf = (...calls: Array<[string, string, string]>) => ({ item: 'doc:00', slots: { plan: [{ data: { blocks: calls.map(([object, method, command], at) => ({ id: `b${at}`, kind: 'OBSERVE_ASSERT', call: { object, method, args: [command], keywords: {} }, author_step_refs: ['a1'] })), steps: [], expects: [] } }] } });
  const sent = 'show widget stats';
  const returned = (rejection: Record<string, unknown>) => ({ schema: 'device-returns@1', jobs: [{ job: 'c'.repeat(64), outcome: 'effective', rows: [{ item: CASE_ID, verdict: 'fail', syntax_rejected: rejection.token ? [rejection] : [], execution_refused: rejection.token ? [] : [rejection] }] }] });
  const prior = extractPriorDeviceRejections({ returnsIndex: returned({ session: 'dut0.txt', prompt: 'seat(config)#', command: sent, token: 'stats' }), caseIds: new Set([CASE_ID]), priorPlanRaw: planOf(['dut0', 'cmd_seg_enable', sent]), round: 1 });
  assert.equal(prior.length, 1);
  assert.deepEqual(repeatedDeviceRejections(planOf(['dut0', 'cmd_enable', sent]), prior), [], 'the line through another method of the same object is another call');
  assert.deepEqual(repeatedDeviceRejections(planOf(['dut1', 'cmd_seg_enable', sent]), prior), [], 'and so is the line through the same method of another object');
  assert.equal(repeatedDeviceRejections(planOf(['dut0', 'cmd_seg_enable', sent]), prior)[0]?.round, 1, 'the line through the call that sent it is a repetition');
  assert.deepEqual(repeatedDeviceRejections(planOf(['dut0', 'cmd_enable', sent], ['dut0', 'cmd_seg_enable', sent]), prior)[0]?.via, { object: 'dut0', method: 'cmd_seg_enable' }, 'one repeated call in the plan is enough, and the gate names it');
  assert.deepEqual(prior[0]!.sent_through, [{ object: 'dut0', method: 'cmd_seg_enable' }], 'the record keeps the call that sent the command');
  // A record written before the call was kept, or from a plan that does not say it, is compared by its command alone.
  const { sent_through: _kept, ...older } = prior[0]!;
  assert.equal(repeatedDeviceRejections(planOf(['dut0', 'cmd_enable', sent]), [older])[0]?.round, 1, 'a record without its call compares the command alone');
  const twice = repeatedRejectionNote([...repeatedDeviceRejections(planOf(['dut0', 'cmd_seg_enable', sent]), prior), ...repeatedDeviceRejections(planOf(['dut0', 'cmd_enable', sent]), [older])]);
  assert.match(twice, /^The device has rejected 2 command\(s\) of this plan before, sent in the same way: round 1, ".+" through dut0\.cmd_seg_enable, device reply: .+; round 1, "[^"]+", device reply: /);
  const unsaid = extractPriorDeviceRejections({ returnsIndex: returned({ session: 'dut0.txt', prompt: 'seat(config)#', command: sent, token: 'stats' }), caseIds: new Set([CASE_ID]), priorPlanRaw: { item: 'doc:00', slots: { plan: [{ data: { blocks: [], steps: [{ args: [sent] }], expects: [] } }] } }, round: 1 });
  assert.equal(unsaid[0]!.sent_through, undefined, 'a step that names no object and method leaves the call unknown');
  // The same holds for a command the device refused at execution.
  const refused = extractPriorDeviceRejections({ returnsIndex: returned({ session: 'dut0.txt', prompt: 'seat(config)#', command: sent, reply: ['Failed to execute the command'] }), caseIds: new Set([CASE_ID]), priorPlanRaw: planOf(['dut0', 'cmd_config', sent]), round: 1 });
  assert.deepEqual(refused.map((one) => [one.source, one.sent_through]), [['execution_refused', [{ object: 'dut0', method: 'cmd_config' }]]]);
  assert.deepEqual(repeatedDeviceRejections(planOf(['dut0', 'cmd_enable', sent]), refused), []);
  assert.equal(repeatedDeviceRejections(planOf(['dut0', 'cmd_config', sent]), refused)[0]?.round, 1);
});

test('an execution_refused command is allowed once its preceding setup sequence changes, while unchanged setup or read-only padding and syntax_rejected stay blocked', () => {
  // Exact shape of real compile #08 (2026-12-19): R1 ran `ssl start "https-vs1"` before `ssl host virtual`,
  // device refused with `Host "https-vs1" isn't configured`; R2 moved `slb`/`ssl host virtual` before `ssl start`.
  const makeStepsPlan = (steps: Array<Record<string, unknown>>) => ({
    item: 'doc:03',
    handling: 'handled',
    slots: { plan: [{ data: { blocks: [], steps, expects: [] } }] },
  });
  const sImportKey = { object: 'APV_1', method: 'importKey', args: ['https-vs1', 'cert/1024rsa.key'], keywords: {} };
  const sImportCert = { object: 'APV_1', method: 'importCert', args: ['https-vs1', 'cert/1024rsa.crt'], keywords: {} };
  const sSlbVs = { object: 'APV_1', method: 'cmd_config', args: ['slb virtual https "https-vs1" 192.0.2.71 443'], keywords: { context: 'global.config' }, author_step_refs: ['a2'] };
  const sSlbRs = { object: 'APV_1', method: 'cmd_config', args: ['slb real http "http-rs1" 192.0.2.90 18080 0 none'], keywords: { context: 'global.config' }, author_step_refs: ['a2'] };
  const sSlbPol = { object: 'APV_1', method: 'cmd_config', args: ['slb policy static "https-vs1" "http-rs1"'], keywords: { context: 'global.config' }, author_step_refs: ['a2'] };
  const sSslHost = { object: 'APV_1', method: 'cmd_config', args: ['ssl host virtual "https-vs1" "https-vs1"'], keywords: { context: 'global.config' }, author_step_refs: ['a2'] };
  const sSslStart = { object: 'APV_1', method: 'cmd_config', args: ['ssl start "https-vs1"'], keywords: { context: 'global.config' } };
  const sCurl = { object: 'APV_0', method: 'cmd_enable', args: ['curl "https://192.0.2.71/b.txt -kv"'], keywords: { context: 'global.enable', timeout: 120 }, author_step_refs: ['a3'] };
  const sCleanup = { object: 'APV_1', method: 'cmd_config', args: ['ssl stop "https-vs1"'], keywords: { context: 'global.config' }, cleanup: true };

  const r1Plan = makeStepsPlan([sImportKey, sImportCert, sSslStart, sSlbVs, sSlbRs, sSlbPol, sSslHost, sCurl, sCleanup]);
  const r1Returns = {
    schema: 'device-returns@1',
    jobs: [{
      job: 'd'.repeat(64),
      outcome: 'effective',
      rows: [{
        item: CASE_ID,
        verdict: 'fail',
        syntax_rejected: [],
        execution_refused: [{ session: 'APV_1.txt', prompt: '[APV](config)#', command: 'ssl start "https-vs1"', reply: ['Host "https-vs1" isn\'t configured', 'Failed to execute the command'] }],
      }],
    }],
  };

  const prior = extractPriorDeviceRejections({ returnsIndex: r1Returns, caseIds: new Set([CASE_ID]), priorPlanRaw: r1Plan, round: 1 });
  assert.equal(prior.length, 1);
  assert.equal(prior[0]!.prior_setup?.length, 1);

  // R2a: identical preceding setup (only changing a step AFTER ssl start) -> still blocked
  const r2OnlyAfterChanged = makeStepsPlan([sImportKey, sImportCert, sSslStart, sSlbVs, sSlbRs, sSlbPol, sSslHost, { ...sCurl, keywords: { context: 'global.enable', timeout: 60 } }, sCleanup]);
  assert.equal(repeatedDeviceRejections(r2OnlyAfterChanged, prior)[0]?.round, 1, 'changing only steps after execution_refused is still a repeat');

  // R2a2: inserting read-only show or sleep before ssl start -> still blocked
  const r2Padding = makeStepsPlan([
    sImportKey,
    sImportCert,
    { object: 'APV_1', method: 'cmd_config', args: ['show ssl host'], keywords: { context: 'global.config' } },
    { object: 'APV_1', method: 'sleep', args: ['2'], keywords: {} },
    sSslStart,
    sSlbVs, sSlbRs, sSlbPol, sSslHost, sCurl, sCleanup,
  ]);
  assert.equal(repeatedDeviceRejections(r2Padding, prior)[0]?.round, 1, 'read-only show or wait padding does not count as changed setup');

  // R2b: moving slb + ssl host virtual BEFORE ssl start -> allowed!
  const r2Reordered = makeStepsPlan([sImportKey, sImportCert, sSlbVs, sSlbRs, sSlbPol, sSslHost, sSslStart, sCurl, sCleanup]);
  assert.deepEqual(repeatedDeviceRejections(r2Reordered, prior), [], 'behind a setup in another order the command is not sent as it was');

  // R2c: changing execution context or seat on the refused step itself -> allowed
  const r2OtherContext = makeStepsPlan([sImportKey, sImportCert, { ...sSslStart, keywords: { context: 'segment.seg0.config' } }, sCleanup]);
  assert.deepEqual(repeatedDeviceRejections(r2OtherContext, prior), [], 'nor in another context');

  // Legacy prior_rejection without prior_setup stays backward-compatible (blocks by command literal)
  const legacyPrior = [{ ...prior[0]!, prior_setup: undefined }];
  assert.equal(repeatedDeviceRejections(r2Reordered, legacyPrior)[0]?.round, 1, 'a checkpoint without prior_setup compares the command alone');

  // syntax_rejected remains blocked even when preceding setup steps change
  const syntaxReturns = {
    schema: 'device-returns@1',
    jobs: [{
      job: 'e'.repeat(64),
      outcome: 'effective',
      rows: [{
        item: CASE_ID,
        verdict: 'fail',
        syntax_rejected: [{ session: 'APV_1.txt', prompt: '[APV](config)#', command: 'ssl start "https-vs1"', token: 'start' }],
        execution_refused: [],
      }],
    }],
  };
  const syntaxPrior = extractPriorDeviceRejections({ returnsIndex: syntaxReturns, caseIds: new Set([CASE_ID]), priorPlanRaw: r1Plan, round: 1 });
  assert.equal(syntaxPrior[0]!.prior_setup, undefined);
  assert.equal(repeatedDeviceRejections(r2Reordered, syntaxPrior)[0]?.round, 1, 'a syntax rejection is of the line, whatever the setup before it');
});

test('rejected adaptation positions are confined to the same frozen record and full commands', () => {
  const record = { status: 'pass', test_case_identifier: { id: 'case-1', source_ref: 'subject' },
    test_inputs: { actions: [{ text: 'widget bad cmd' }, { adaptation: { commands: [
      'widget bad cmd', 'widget bad cmd more', 'widget other', 'widget "bad" cmd',
    ] } }] } };
  const proof = { run: 'r', source: 'subject', record, record_sha256: recordSha256(record) };
  const rejected = { command: 'widget bad cmd', normalized_command: 'widget bad cmd', source: 'syntax_rejected' as const, device_reply: 'reply', round: 1, author_step_refs: [] };
  assert.deepEqual(rejectedAdaptations(proof, 'r', 'case-1', [rejected]), [
    { pointer: '/record/test_inputs/actions/1/adaptation/commands/0', round: 1 },
    { pointer: '/record/test_inputs/actions/1/adaptation/commands/3', round: 1 },
  ]);
  for (const altered of [null, { ...proof, run: 'other' }, { ...proof, source: 'other' }, { ...proof, record_sha256: '0'.repeat(64) }]) {
    assert.deepEqual(rejectedAdaptations(altered, 'r', 'case-1', [rejected]), []);
  }
  assert.deepEqual(rejectedAdaptations(proof, 'r', 'case-2', [rejected]), []);
  assert.deepEqual(rejectedAdaptations(proof, 'r', 'case-1', [{ ...rejected, echo_cut: true }]), []);
});

test('a host step is found by its prompt line, with the paths the gateway hides and with a line that scrolled sideways; an echo ahead of its prompt is not it', () => {
  const script = "printf 'x=1\\n' >>/tmp/c1.py && python3 -m py_compile /tmp/c1.py && printf 'GATE_%s\\n' OK";
  const session = ['host1# cat /x', 'ss -tln | grep 18080', 'old output', 'host1# ss -tln | grep 18080', 'LISTEN 0 5 192.0.2.1:18080', 'host1# \r<_compile <internal-path> && printf \'GATE_%s\\n\' OK', 'GATE_OK', 'host1# cat <internal-path>', 'BACKEND_CONN=1', 'host1# '].join('\n');
  const at = (command: string, competingCommands: string[] = []) => findCommandInSession(session, command, { competingCommands });
  assert.match(at('ss -tln | grep 18080').excerpt!, /192\.0\.2\.1:18080/);
  assert.match(at(script).excerpt!, /GATE_OK/);
  assert.doesNotMatch(at('ss -tln | grep 18080').excerpt!, /GATE/, 'the reply ends where the next command begins, scrolled as it is');
  assert.match(at('cat /tmp/c1.log').excerpt!, /BACKEND_CONN=1/);
  assert.equal(at('cat /tmp/c1.log', ['cat /tmp/c1.log', 'cat /tmp/c2.log']).ambiguous, true, 'two commands that differ in a hidden path only');
  assert.equal(at('pkill -f c1.py').found, false);
});

test('the first command to a host, whose prompt was read at the login, is found below the line that says that parts further down are left out', () => {
  const session = ['ss -tln', 'State  Local', '(900 characters left out)', 'LISTEN 192.0.2.1:18080', 'host1# cat /x', 'old output', 'host1# '].join('\n'), below = '(900 characters are left out below, each place says how many) What is missing: the middle of long answers.\n\n', before = '(4000 characters before this line are left out) Commands and their answers are missing there.\n\n';
  const found = (text: string) => findCommandInSession(text, 'ss -tln', { competingCommands: ['ss -tln', 'cat /x'] });
  for (const text of [session, below + session]) assert.match(found(text).excerpt ?? '', /^ss -tln\nState  Local\n\(900 characters left out\)\nLISTEN 192\.0\.2\.1:18080$/);
  // Of a session without its beginning the first line is the rest of an output, whatever it reads.
  for (const text of [before + session, before + below + session]) assert.equal(found(text).found, false);
});

test('a packet that a step prints as text is no prompt and does not end the reply; a prompt is one whatever its mode', () => {
  const session = ['host1# tcpdump -r /tmp/a.pcap -nn -A', '08:00:01 IP 192.0.2.1.80 > 192.0.2.9.4000: length 60', 'E...j.........#F..#....Pu"', 'GET / HTTP/1.1', 'E..<v.@.>rest', 'last line', 'host1# echo done', 'done', 'host1# '].join('\n');
  assert.match(findCommandInSession(session, 'tcpdump -r /tmp/a.pcap -nn -A').excerpt!, /GET \/ HTTP\/1\.1\nE\.\.<v\.@\.>rest\nlast line$/);
  for (const prompt of ['DUT#', 'DUT(config)#', '[DUT:Standalone Mode](config)#', 'dut-1.example#', 'root@host1:/tmp#']) assert.doesNotMatch(findCommandInSession(`${prompt}show widget\nw1 up\n${prompt}show other\nother`, 'show widget').excerpt!, /other/, prompt);
});

const RUN = 'run_01aaaaaaaaaaaaaaaaaaaaaaaa', PY = 'python3 <internal-path>', PACKED = /[A-Za-z0-9+/=]{300}/;
const call = (object: string, method: string, args: string[], keywords: Record<string, unknown> = {}, description = '合成步骤') => ({ object, method, args, keywords, description });
const asBlocks = (steps: Array<ReturnType<typeof call>>) => ({ blocks: steps.map(({ description, ...rest }, at) => ({ id: `b${at + 1}`, kind: 'STEP', description, call: rest })) });
/** A script of so many lines, each of which stands in no other script. */
const program = (name: string, lines: number, first = 'import socket') => [first, ...Array.from({ length: lines }, (_, n) => `print("${name} line ${n}", ${n} * 7)`)].join('\n') + '\n';
const times = (text: string, part: string): number => text.split(part).length - 1;
/** One round of a case: the plan that ran, and the sessions and the log it left. */
function ranRound(round: number, data: Record<string, unknown>, sessions: Record<string, string>, logText = '', refused: Array<Record<string, unknown>> = [], deviceLine?: (object: string, method: string) => boolean, facts?: CallFacts) {
  const ids = buildCaseIdSet(CASE_ID), names = Object.keys(sessions);
  const plan = parsePriorPlanSnapshot({ item: CASE_ID, handling: 'handled', plan_run: RUN, slots: { plan: [{ text: '合成计划', quotes: [], data: { bucket: 'bed-a', blocks: [], replacements: [], steps: [], expects: [], ...data } }] } }, ids);
  const deviceEvidence = extractCaseDeviceEvidence({ round, returnsIndex: { jobs: [{ job: 'j', plan_run: RUN, rows: [{ item: CASE_ID, verdict: 'fail', log: 'log.txt', sessions: Object.fromEntries(names.map((name) => [name, name])), execution_refused: refused }] }] }, caseIds: ids,
    sessionTexts: new Map(names.map((name) => [name, { path: name, text: sessions[name]! }])), logText, logPath: 'log.txt', priorPlan: plan, ...(deviceLine ? { deviceLine } : {}), ...(facts ? { facts } : {}) })!;
  return { round, planSource: `prior/${round}.json`, plan, deviceEvidence, gateRefusals: [], acceptedNotices: [], errorSignatures: ['runner_fail:x'],
    attribution: { round, sourceFile: `notes/${round}.json`, confidence: 'hypothesis' as const, judged: `合成结论 ${round}`, remedy: '改顺序', evidenceQuotes: [] } };
}
const historyOf = (rounds: Array<ReturnType<typeof ranRound>>, maxChars = 0) => renderPriorRoundsMarkdown({ caseRef: CASE_ID, currentRound: rounds.length + 1, rounds, streak: analyzeRoundHistory({ currentRound: rounds.length + 1, attemptLimit: 7, rounds }), maxChars });
const session = (host: string, ...answers: Array<[string, ...string[]]>): string => answers.map(([line, ...reply]) => `${host}# ${[line, ...reply].join('\n')}\n`).join('') + `${host}# `;
const hidden = (line: string): string => line.replace(/\/tmp\/[^\s;]*/g, '<internal-path>');

test('a reply that does not end its line is the reply of its command and no silence', () => {
  const steps = ['cat /data/a', 'cat /data/b', 'date'].map((line) => call('host1', 'shell', [line]));
  const md = historyOf([ranRound(1, { steps }, { 'host1.txt': 'host1# cat /data/a\nBE_200host1# cat /data/b\nokhost1# date\nWed\nhost1# ' })]);
  assert.ok(!/no output/.test(md), md);
  for (const [line, reply] of [['cat /data/a', 'BE_200'], ['cat /data/b', 'ok'], ['date', 'Wed']]) assert.ok(md.includes(`host1# ${line}\n${reply}\n\`\`\``), `${line}\n${md}`);
});

test('commands that differ only in a path the gateway hides get their replies by their order, and none where one of them is missing', () => {
  const steps = ['cat /tmp/one', 'date', 'cat /tmp/two'].map((line) => call('host1', 'shell', [line]));
  const both = historyOf([ranRound(1, { steps }, { 'host1.txt': session('host1', ['cat <internal-path>', 'FIRST'], ['date', 'Wed'], ['cat <internal-path>', 'SECOND']) })]);
  const at = (text: string, command: string): string => text.slice(text.indexOf(`\`${command}\``)).split('```')[1] ?? '';
  assert.ok(at(both, 'cat /tmp/one').includes('FIRST') && at(both, 'cat /tmp/two').includes('SECOND'), both);
  const cut = historyOf([ranRound(1, { steps: [steps[0]!, steps[2]!] }, { 'host1.txt': session('host1', ['cat <internal-path>', 'SECOND']) })]);
  assert.equal(times(cut, AMBIGUOUS_STEP_MSG), 2, cut);
});

// The step and its refusal were looked for as two commands in the one line of the session, and neither was told.
test('a refused command that the gateway returned with a part hidden is the one of its step', () => {
  const steps = ['fetch "file:///tmp/crash/b.txt"', 'fetch "scp://u@192.0.2.9:22/tmp/test-data/a.tgz -v"'].map((line) => call('dut0', 'exec', [line])), shown = ['fetch "file://<internal-path>"', 'fetch "scp://u@192.0.2.9:22****-data/a.tgz -v"'];
  const md = historyOf([ranRound(1, { steps }, { 'dut0.txt': session('dut0', [shown[0]!, 'REFUSED ONE'], [shown[1]!, 'REFUSED TWO']) }, '', shown.map((command, n) => ({ session: 'dut0.txt', command, reply: [['REFUSED ONE', 'REFUSED TWO'][n]] })))]);
  assert.ok(!md.includes(AMBIGUOUS_STEP_MSG) && !/not found in retained/.test(md), md);
  for (const [n, line] of steps.entries()) assert.ok(md.slice(md.indexOf(`\`${line.args[0]}\``)).split('```')[1]?.includes(['REFUSED ONE', 'REFUSED TWO'][n]!), md);
});

test('what the runner measured for a criterion is told with its facts, and not only as a file of so many characters', () => {
  const record = JSON.stringify({ item: 'x', judged: false, method: 'exec', object: 'dut0', observations: [{ complete: true, facts: { exit_code: 7, request_complete: false }, id: 'small@1', resource: 'small' }], row: 31 });
  const md = historyOf([ranRound(1, { steps: [call('dut0', 'exec', ['fetch a'])] }, { 'cli-31.txt': 'dut0# fetch a\nREFUSED\n', '31.txt': record })]);
  assert.match(md, /· small@1 on dut0\.exec: exit_code=7, request_complete=false\n/);
  // The file of one step ends with the reply.
  assert.match(md, /REFUSED\n```/);
});

test('a command with a login that came back masked is the one of its step, and one that is sent twice is found for each step in the file of its row', () => {
  const steps = ['fetch "scp://u:pw@192.0.2.9:22/a.tgz -v"', 'fetch "http://192.0.2.9/b"', 'show widget', 'fetch "http://192.0.2.9/b"'].map((line) => call('dut0', 'exec', [line]));
  const md = historyOf([ranRound(1, { steps }, { 'cli-34.txt': 'dut0# fetch "http://192.0.2.9/b"\nSECOND\n', 'cli-31.txt': 'dut0# fetch "scp://<redacted>@192.0.2.9:22/a.tgz -v"\nREFUSED\n', 'cli-32.txt': 'dut0# fetch "http://192.0.2.9/b"\nFIRST\n', 'cli-33.txt': 'dut0# show widget\nup\n' })]);
  for (const [n, reply] of ['REFUSED', 'FIRST', 'up', 'SECOND'].entries()) assert.ok(md.includes(`· Step ${n + 1} dut0.exec `) && md.slice(md.indexOf(`· Step ${n + 1} dut0.exec `)).split('```')[1]!.includes(reply), `${n + 1}\n${md}`);
});

// An executor with a file for each step writes none for a command that printed nothing. Its writers and analysts read "not found" as lost output, and read the same empty table once more in the next round.
test('a device command without a file between steps that have theirs ran and printed nothing, unless a diagnosis, a measurement or another file belongs there', () => {
  const steps = ['show widget', 'widget on w1', 'show widget w1', 'widget off w1'].map((line) => call('dut0', 'exec', [line])), files = { 'cli-31.txt': 'dut0# show widget\nnone\n', 'cli-33.txt': 'dut0# show widget w1\nup\n' };
  const typed = (object: string, method: string): boolean => object === 'dut0' && method === 'exec', notices = (more: Record<string, string>, deviceLine?: typeof typed) => ranRound(1, { steps }, { ...files, ...more }, '', [], deviceLine).deviceEvidence.stepExcerpts.map((step) => step.missingNotice);
  assert.deepEqual(notices({}, typed), [undefined, PRINTED_NOTHING_MSG, undefined, MISSING_STEP_NOT_FOUND_MSG], 'whether the last step was reached is not known');
  for (const name of ['diag-32.txt', '32.txt', 'cli-32.txt']) assert.equal(notices({ [name]: 'another text' }, typed)[1], MISSING_STEP_NOT_FOUND_MSG, name);
  assert.equal(notices({})[1], MISSING_STEP_NOT_FOUND_MSG, 'a call that is not known to type into the command line of a device');
  assert.match(historyOf([ranRound(1, { steps }, files, '', [], typed)]), /Step 2 dut0\.exec `widget on w1`: the device ran this command and printed nothing\n/);
});

test('a difference in the cell that is read, in a count, or in a file of the same name on another host is told as what it is', () => {
  const cell = (column: number) => ({ blocks: [{ id: 'list', kind: 'STEP', call: call('dut0', 'exec', ['show gadget']) }, { id: 'pick', kind: 'SELECT_CELL', from: 'list', register: 'r', table: { separator: ',', columns: 3, header: false }, column, select: { row: 4 } }] });
  const picked = historyOf([ranRound(1, cell(1), {}), ranRound(2, cell(2), {})]);
  assert.ok(picked.includes('column=2 select={"row":4}') && !picked.includes('(no diff in steps'), picked);
  const counted = (count: number) => ({ steps: [call('dut0', 'exec', ['show gadget'])], expects: [{ text: 'up', after: 1, op: 'found_times', count }] });
  assert.ok(!historyOf([ranRound(1, counted(3), {}), ranRound(2, counted(5), {})]).includes('(no diff in steps'));
  const aged = (max: number) => ({ steps: [call('dut0', 'exec', ['show gadget'])], expects: [{ text: '(s)', after: 1, op: 'number_before', min: 45, max }] }), wider = historyOf([ranRound(1, aged(60), {}), ranRound(2, aged(90), {})]);
  assert.ok(!wider.includes('(no diff in steps') && wider.includes('op=number_before, min=45, max=90'), wider);
  const twoHosts = { steps: ['host1', 'host2'].flatMap((host) => hostFileLines('/tmp/peer.py', program(host, 3)).map((line) => call(host, 'shell', [line]))) };
  const same = historyOf([ranRound(1, twoHosts, {}), ranRound(2, twoHosts, {})]);
  assert.ok(same.includes('(no diff in steps') && !same.includes('changed text'), same);
});

test('a log that went before a longer part of the history comes back where there is room for it after all', () => {
  const long = (n: number) => ({ steps: Array.from({ length: 60 }, (_, i) => call('dut0', 'exec', [`widget name "${'x'.repeat(200)}-${n}-${i}"`])) });
  const log = ['####### step2: a', '#### Fail Num 1: fail to find LOGWORD in : ', 'nothing'].map((line) => `2026-12-23 12:00:00 ${line}`).join('\n');
  const rounds = [ranRound(1, long(1), {}), ranRound(2, long(2), {}, log)], whole = historyOf(rounds).length;
  const md = historyOf(rounds, whole - 200);
  assert.ok(md.length <= whole - 200 && md.includes('- log.txt excerpt:') && /Omitted\/trimmed: plan changes of round/.test(md), md.slice(-600));
});

test('the writer is given the cause each analysis named, of the last round and of the rounds before it', () => {
  const rounds = [1, 2, 3].map((round) => { const ran = ranRound(round, { steps: [call('host1', 'shell', ['date'])] }, { 'host1.txt': session('host1', ['date', 'x']) }); return { ...ran, attribution: { ...ran.attribution, cause: `合成原因 ${round}`, label: 'producer_error' } }; });
  const md = historyOf(rounds);
  for (const round of [1, 2]) assert.match(md, new RegExp(`failure analysis then \\(producer_error\\) \\(a model's judgment, unconfirmed\\): 合成原因 ${round} / 改顺序`));
  assert.equal(times(md, '合成原因 3'), 1); assert.match(md, /- Cause it names \(unconfirmed\): 合成原因 3\n- Where it puts the cause: producer_error/);
  assert.match(historyOf([ranRound(1, {}, {}), ranRound(2, {}, {})]), /unconfirmed\): 合成结论 1 \/ 改顺序/, 'a note without a cause gives its conclusion');
});

test('every step of the last round has the second at which it began, in a plan of steps and in one of blocks, and every round its log', () => {
  const steps = [call('dut0', 'exec', ['widget on "w1"'], {}, '开启'), call('host1', 'shell', ['run-client &'], {}, '起请求端'), call('time', 'sleep', ['30'], {}, '等待应答'), call('host1', 'shell', ['cat c.log'], {}, '读日志')];
  const log = [['00:10', 2, '开启'], ['00:11', 3, '起请求端'], ['00:14', 5, '等待应答'], ['00:44', 6, '读日志']].map(([at, step, words]) => `2026-12-23 12:${at} #######   step${step}: ${words}`).join('\n');
  const answers = { 'dut0.txt': session('dut0', ['widget on "w1"', 'on']), 'host1.txt': session('host1', ['run-client &', '[1] 77'], ['cat c.log', 'STATUS 200']) };
  for (const data of [{ steps }, asBlocks(steps)]) {
    const md = historyOf([ranRound(1, data, answers), ranRound(2, data, answers, log)]);
    for (const [step, at, line] of [[1, 0, 'widget on "w1"'], [2, 1, 'run-client &'], [4, 34, 'cat c.log']]) assert.match(md, new RegExp(`· (?:Step ${step}|Block ${step} b${step}) at ${at} s \\S+ \`${line}\``), md);
    assert.match(md, /"at N s" is when a call began by the log, counted from the first call that is in it/);
    assert.match(md, /The sessions of the devices and the test hosts in a round stand beside its log\.\n- Round 1 \(plan prior\/1\.json, log log\.txt\): errors/);
  }
  assert.doesNotMatch(historyOf([ranRound(1, { steps }, answers)]), /at \d+ s /, 'a log without its steps gives no time');
});

test('an analysis is told as the judgement it is, under the rules of its reader, and its evidence is not printed twice', () => {
  const ran = ranRound(1, { steps: [call('host1', 'shell', ['cat c.log'])] }, { 'host1.txt': session('host1', ['cat c.log', 'ROW ONE', 'ROW TWO', 'ROW THREE']) });
  const told = (evidence: string): string => historyOf([{ ...ran, attribution: { ...ran.attribution, evidenceQuotes: [evidence] } } as unknown as typeof ran]);
  const above = told('2026-12-23 12:00:01 ROW ONE\n2026-12-23 12:00:01 ROW TWO\n2026-12-23 12:00:01 ROW THREE\n2026-12-23 12:00:01 host1# ');
  assert.equal(times(above, 'ROW TWO'), 1, above);
  assert.ok(above.includes('- Evidence quote: (3 lines that stand above, from "ROW ONE")\n2026-12-23 12:00:01 host1# '), above);
  assert.ok(told('ROW THREE\nROW TWO\nROW ONE').includes('- Evidence quote: ROW THREE\nROW TWO\nROW ONE'), 'lines that stand above, but not together, are no passage above');
  assert.match(above, /Where its next step asks for something that your own rules do not allow, your rules hold\./);
  assert.match(above, /- Current round: 2\. Up to 5 more can follow it \(test-execution round limit 7\)\./);
});

test('a step that only sends a file is one short line of the plan and no step whose output is looked for; what the file did not compile to is shown', () => {
  const text = program('peer', 160), sent = hostFileLines('/tmp/peer.py', text);
  assert.ok(sent.length > 3, `${sent.length} parts`);
  const steps = [...sent.map((line) => call('host1', 'shell', [line], { timeout: 20 })), call('host1', 'shell', ['python3 /tmp/peer.py 18612 | tail -1'])];
  for (const data of [{ steps }, asBlocks(steps)]) {
    const answered = (last: string[]) => session('host1', ...sent.map((line, n): [string, ...string[]] => [hidden(line), ...(n < sent.length - 1 ? [] : last)]), [hidden('python3 /tmp/peer.py 18612 | tail -1'), 'GOT 5 REQUESTS']);
    const good = ranRound(1, data, { 'host1.txt': answered(['FILE_OK']) }), md = historyOf([good]);
    assert.ok(!PACKED.test(md), 'no line of the history carries the packed file');
    assert.deepEqual(good.deviceEvidence.stepExcerpts.filter((step) => /base64|printf/.test(step.commandText)).map((step) => step.found), [], 'a file that came over whole is no output to read');
    assert.ok(md.includes('GOT 5 REQUESTS') && md.includes('/tmp/peer.py'));
    assert.equal(times(md, 'print("peer line 7",'), 1, 'its text stands once, a line of the program on a line of its own');
    assert.ok(md.split('\n').some((line) => line.endsWith('| print("peer line 7", 7 * 7)')), md.slice(0, 3000));
    const bad = historyOf([ranRound(1, data, { 'host1.txt': answered(['  File "<internal-path>", line 3', 'SyntaxError: invalid syntax']) })]);
    assert.ok(bad.includes('SyntaxError: invalid syntax') && !PACKED.test(bad), 'a file that does not compile is told by what the host said');
    assert.ok(historyOf([ranRound(1, data, { 'host1.txt': answered([]) })]).split('\n').some((line) => line.includes('/tmp/peer.py') && line.endsWith('no output')), 'and one that does not say it came over is no file that did');
  }
});

test('the text of a script stands once in the history of a case, whatever the rounds and the hosts that ran it; of an older text what is gone since', () => {
  const client = (timeout: number) => program('client', 30, `TIMEOUT = ${timeout}`), scripts = (timeout: number) => [{ name: 'client.py', purpose: '请求端', program: client(timeout) }, { name: 'answer.py', purpose: '应答端', program: program('answer', 30) }];
  const steps = [call('bench', 'launch', ['host1', 'answer.py', '18612'], { background: 1 }), call('bench', 'launch', ['host2', 'client.py', '192.0.2.1 80'])];
  const sessions = { 'host1.txt': session('host1', [`${PY} start 1-9c12ab34 30 answer.py 18612`, 'READY']), 'host2.txt': session('host2', [`${PY} run 1-77ab12cd 30 client.py 192.0.2.1 80`, 'NO ANSWER']) };
  const rounds = [ranRound(1, { steps, scripts: scripts(5) }, sessions), ranRound(2, { steps, scripts: scripts(9) }, sessions), ranRound(3, { steps: [call('dut0', 'exec', ['widget on']), ...steps], scripts: scripts(9) }, sessions)];
  const md = historyOf(rounds);
  assert.deepEqual([times(md, '"client line 3"'), times(md, '"answer line 3"'), times(md, 'TIMEOUT = 9'), times(md, 'TIMEOUT = 5')], [1, 1, 1, 1], md);
  assert.equal(times(md.slice(md.indexOf('- Round 3 '), md.indexOf('### Previous round (round 3) full plan')), 'answer.py'), 0, 'a step that only moved down by one is no difference between the rounds');
  const twice = hostFileLines('/tmp/a.py', program('peer', 30)), again = hostFileLines('/tmp/b.py', program('peer', 30));
  const both = historyOf([ranRound(1, { steps: [...twice.map((line) => call('host1', 'shell', [line])), ...again.map((line) => call('host2', 'shell', [line]))] }, {})]);
  assert.deepEqual([times(both, '"peer line 3"'), both.includes('/tmp/a.py'), both.includes('/tmp/b.py')], [1, true, true], 'one text sent to two hosts');
});

test('when the history is too long the differences of the older rounds go first and the outputs of the last round last, and what is left out is said', () => {
  const steps = (round: number) => [call('bench', 'launch', ['host1', 'client.py', `192.0.2.${round} 80`]), ...Array.from({ length: 12 }, (_, n) => call('dut0', 'exec', [`widget set r${round} n${n}`]))];
  const rounds = [1, 2, 3, 4].map((round) => ranRound(round, { steps: steps(round), scripts: [{ name: 'client.py', purpose: '请求端', program: program('client', 400, `ROUND = ${round}`) }] },
    { 'host1.txt': session('host1', [`${PY} run 1-77ab12cd 30 client.py 192.0.2.${round} 80`, `KEY EVIDENCE ${round}`]), 'dut0.txt': session('dut0', ...Array.from({ length: 12 }, (_, n): [string, string] => [`widget set r${round} n${n}`, `reply r${round} n${n}`])) }));
  // What each part of the history is known by, in the order they are to go, and the budget at which each is gone.
  const parts = { 'the plan of round 1': 'initial step', 'what round 2 changed': 'r1 n11', 'what round 3 changed': 'r2 n11', 'what round 4 changed': 'r3 n11', 'the text of the script': '"client line 200"', 'the plan that ran last': 'full plan summary', 'its outputs': 'reply r4 n5' };
  const whole = historyOf(rounds), gone = new Map<string, number>();
  for (const [part, words] of Object.entries(parts)) assert.ok(whole.includes(words), part);
  for (let budget = whole.length; budget >= 4_000; budget -= 100) {
    const md = historyOf(rounds, budget);
    assert.ok(md.length <= budget && !/truncated \d+ chars/.test(md), `${md.length} of ${budget}: nothing is cut off at the end`);
    for (const [part, words] of Object.entries(parts)) if (!md.includes(words) && !gone.has(part)) gone.set(part, budget);
    for (const words of ['KEY EVIDENCE 4', 'reply r4 n0', 'reply r4 n11', '合成结论 4']) assert.ok(md.includes(words), `${budget}: ${words}`);
    assert.equal(md.includes('omissions disclosure'), budget < whole.length, 'what is left out is said');
  }
  assert.deepEqual([...gone.keys()], Object.keys(parts).slice(0, -1), JSON.stringify([...gone]));
});

test('a step of a host is looked for in the session of that host only, and a script step is of the host it is given', () => {
  const start = (host: string) => call('bench', 'launch', [host, 'answer.py', '18612'], { background: 1 }), read = (host: string) => call('bench', 'printed', [host, 'answer.py']), client = call('bench', 'launch', ['host1', 'client.py', '1']);
  const scripts = [{ name: 'answer.py', purpose: '应答端', program: 'print(1)\n' }, { name: 'client.py', purpose: '请求端', program: 'print(2)\n' }];
  const running = (host: string, id: string, got: string) => [[`${PY} start 1-${id} 30 answer.py 18612`, `READY ON ${host}`, `[answer.py running, call 1-${id}]`], [`${PY} show 1-${id} 0 answer.py`, got, `[answer.py running, call 1-${id}]`]] as Array<[string, ...string[]]>;
  const steps = [client, start('host1'), start('host2'), read('host1'), read('host2'), call('host1', 'shell', ['cat /tmp/one.log']), call('host2', 'shell', ['cat /tmp/two.log'])];
  const sessions = { 'host1.txt': session('host1', [`${PY} run 1-5512ab34 30 client.py 1`, 'OK'], ...running('host1', '9c12ab34', 'GOT 5'), ['cat <internal-path>', 'LOG ONE']), 'host2.txt': session('host2', ...running('host2', '77ab12cd', 'GOT 0'), ['cat <internal-path>', 'LOG TWO']) };
  for (const data of [{ steps, scripts }, { ...asBlocks(steps), scripts }]) {
    const { deviceEvidence } = ranRound(1, data, sessions);
    assert.deepEqual(deviceEvidence.stepExcerpts.map((step) => [step.sessionName, /READY ON \w+|GOT \d|LOG \w+|OK/.exec(step.excerpt ?? '')?.[0]]),
      [['host1.txt', 'OK'], ['host1.txt', 'READY ON host1'], ['host2.txt', 'READY ON host2'], ['host1.txt', 'GOT 5'], ['host2.txt', 'GOT 0'], ['host1.txt', 'LOG ONE'], ['host2.txt', 'LOG TWO']]);
    // The call on the second host never reached its terminal, and then its session did not come back at all.
    for (const [without, host2] of [['typed nothing', { 'host2.txt': 'host2# ' }], ['no session', {}]] as const) {
      const round = ranRound(1, data, { 'host1.txt': sessions['host1.txt'], ...host2 }), last = round.deviceEvidence.stepExcerpts[4]!;
      assert.deepEqual([last.found, last.excerpt], [false, undefined], `${without}: what the first host printed is not the output of the second`);
      const said = historyOf([round]).split('\n').filter((line) => line.startsWith('  · ') && line.includes('answer.py'));
      assert.equal(said.filter((line) => line.includes('host2')).length, 2, `${without}: a step whose output is missing names its host\n${said.join('\n')}`);
    }
  }
});

test('a command into which the executor put a value that the plan took before is found in the session, and stands with that value', () => {
  // 76 steps of one real case were "not found: what they printed, and whether they were carried out, is not known", though the session had each. The gateway hides the paths of a host too, so two commands that differ in one read alike.
  const add = (file: string) => call('host1', 'shell', [`echo {} >> /tmp/x_${file}.txt`], { input_register: 'n' }), steps = [add('base'), add('base'), add('after'), add('after'), call('host1', 'shell', ["awk '{{print $1}}' /tmp/a.txt; echo {}"], { input_register: 'n' })];
  const sends = (shown: (path: string) => string, last = 'echo 13 >>') => session('host1', [`echo 3 >> ${shown('/tmp/x_base.txt')}`], [`echo 5 >> ${shown('/tmp/x_base.txt')}`], [`echo 8 >> ${shown('/tmp/x_after.txt')}`], [`${last} ${shown('/tmp/x_after.txt')}`], [`awk '{print $1}' ${shown('/tmp/a.txt')}; echo 21`, 'one']);
  for (const data of [{ steps }, asBlocks(steps)]) for (const shown of [(path: string) => path, () => '<internal-path>']) {
    const { deviceEvidence } = ranRound(1, data, { 'host1.txt': sends(shown) });
    assert.deepEqual(deviceEvidence.stepExcerpts.map((step) => [step.rows?.[0], step.sent]), [[1, 'echo 3 >> /tmp/x_base.txt'], [2, 'echo 5 >> /tmp/x_base.txt'], [3, 'echo 8 >> /tmp/x_after.txt'], [4, 'echo 13 >> /tmp/x_after.txt'], [5, "awk '{print $1}' /tmp/a.txt; echo 21"]]);
    // A line that differs elsewhere is no send of it.
    assert.equal(ranRound(1, data, { 'host1.txt': sends(shown, 'echo 13 >') }).deviceEvidence.stepExcerpts[3]!.found, false);
  }
});

test('the first command after a login stands without a prompt, and a line that scrolled sideways may begin inside a path: both are found, and a host whose session did not come back is named', () => {
  const stop = 'pkill -f peer.py; rm -f /tmp/peer.py /tmp/peer.log', start = 'nohup python3 /tmp/peer.py 192.0.2.1 18612 >/tmp/peer.log 2>&1 </dev/null &', read = 'cat /tmp/peer.log';
  const seen = (line: string, from: string): string => `\r<${hidden(line.slice(line.indexOf(from)))}\r`, steps = [stop, start, read, stop].map((line) => call('host1', 'shell', [line]));
  const replies = (data: typeof steps, lines: string[]) => ranRound(1, { steps: data }, { 'host1.txt': lines.join('\n') }).deviceEvidence.stepExcerpts.map((step) => step.excerpt?.split('\n').slice(1).join('|'));
  for (const first of [seen(stop, 'm -f /tmp/peer.py'), hidden(stop)])
    assert.deepEqual(replies(steps, [first, 'GONE ONE', `host1# ${seen(start, 'eer.py 192')}`, '[1] 4711', `host1# ${hidden(read)}`, ...Array.from({ length: 30 }, (_, n) => `GOT ${n}`), `host1# ${seen(stop, 'm -f /tmp/peer.py')}`, 'GONE TWO', 'host1# ']),
      ['GONE ONE', '[1] 4711', Array.from({ length: 30 }, (_, n) => `GOT ${n}`).join('|'), 'GONE TWO'], first);
  const [list, wait] = ['ss -tln', 'sleep 1'].map((line) => call('host1', 'shell', [line])) as [typeof steps[0], typeof steps[0]];
  assert.deepEqual(replies([list, wait], ['ss -tln', 'sleep 1', 'host1# another', '[1]+  Done', 'host1# ss -tln', 'LISTEN 18612', 'host1# sleep 1', 'host1# ']), ['LISTEN 18612', ''], 'an echo ahead of its prompt is no run of its own');
  assert.deepEqual(replies([list, wait, list], ['ss -tln', 'LISTEN 1', 'host1# sleep 1', 'host1# ss -tln', 'LISTEN 2', 'host1# ']), ['LISTEN 1', '', 'LISTEN 2'], 'and a first command that is sent again later is two');
  assert.deepEqual(replies([start, start.replace('192.0.2.1', '192.0.2.2')].map((line) => call('host1', 'shell', [line])), ['host1# true', `host1# ${seen(start, '18612 >')}`, 'ONE OF TWO', 'host1# ']), [undefined, undefined], 'a visible part that two commands end with tells neither');
  // Output that does not end its line leaves the next prompt in the middle of one; and of what stands without a space behind a path the gateway hides an "&&" with it.
  const [code, gate] = ["curl -s -w '%{http_code}' http://192.0.2.1/", "python3 -m py_compile /tmp/peer.py&&printf 'GATE_%s\\n' OK"].map((line) => call('host1', 'shell', [line])) as [typeof steps[0], typeof steps[0]];
  assert.deepEqual(replies([code, steps[2]!, gate], [`host1# ${code.args[0]}`, `200host1# ${hidden(read)}`, 'READY', `host1# python3 -m py_compile <internal-path> 'GATE_%s\\n' OK`, 'GATE_OK', 'host1# ']), ['200', 'READY', 'GATE_OK']);
  // The log says that a host ran a command. Of a name it does not say that of, nobody can tell whose session is missing.
  const notice = (log: string) => ranRound(1, { steps: [call('bench', 'host2', [read]), call('host1', 'shell', ['ss -tln'])] }, { 'host1.txt': session('host1', ['ss -tln', 'LISTEN']), 'front_192.0.2.9.txt': 'dut0# ' }, log).deviceEvidence.stepExcerpts[0]!.missingNotice!;
  assert.deepEqual([/host2/.test(notice(`2026-01-01 00:00:01 host2 executes command: ${hidden(read)}`)), /host2/.test(notice(''))], [true, false]);
});

test('a long reply keeps its beginning and its end and says what is between them, a step that printed nothing says so, and a long command does not take the place of its reply', () => {
  const reply = Array.from({ length: 200 }, (_, n) => `counter ${n} is ${n * 3}`), long = `printf '${'x'.repeat(2000)}' | wc -c`;
  const md = historyOf([ranRound(1, { steps: [call('dut0', 'exec', ['show widget counters']), call('dut0', 'exec', ['widget off']), call('dut0', 'exec', [long]), call('dut0', 'exec', ['show widget end'])] },
    { 'dut0.txt': session('dut0', ['show widget counters', ...reply], ['widget off'], [long, 'COUNTED 2000'], ['show widget end', 'END']) })]).split('- Device session tail excerpt')[0]!;
  assert.ok(md.includes('counter 0 is 0') && md.includes('counter 199 is 597') && !md.includes('counter 100 is'), md);
  assert.match(md, /\d+ lines, \d+ characters left out/);
  assert.ok(md.includes('COUNTED 2000'));
  assert.equal(md.split('\n').filter((line) => line.startsWith('  · ') && line.includes('widget off') && line.endsWith('no output')).length, 1);
});

test('how often a text stands in a reply is counted in the whole of it, for the excerpt is shortened in its middle, in a plan of steps and in one of blocks', () => {
  const rows = (count: number, name: string) => Array.from({ length: count }, (_, n) => `198.51.100.${n} -> 80(${name})  idle  ${n + 20}(s)`), list = 'show gadget links';
  const steps = [call('dut0', 'exec', [list]), call('dut0', 'exec', [`${list} 9`])], sessions = { 'dut0.txt': session('dut0', [list, ...rows(99, 'w1'), ...rows(1, 'w2')], [`${list} 9`, ...rows(9, 'w1')]) };
  const checks = [{ text: '(w1)', op: 'found_times', count: 100 }, { text: 'w1)  idle', op: 'found' }, { text: '(s)', op: 'number_before', min: 1, max: 9 }], blocks = asBlocks(steps).blocks.map((block, n) => ({ ...block, assertions: n ? [] : checks.map(({ text, ...check }, at) => ({ id: `a${at}`, output: block.id, literal: text, ...check })) }));
  for (const data of [{ steps, expects: checks.map((check) => ({ ...check, after: 1 })) }, { blocks }]) {
    const { deviceEvidence } = ranRound(1, data, sessions), [count, number] = deviceEvidence.counted!;
    assert.deepEqual(count, { expect: 1, times: 99 }); assert.deepEqual([number, deviceEvidence.counted!.length], [{ expect: 3, times: 100, numbers: ['20', '118'], different: 99 }, 2]);
    assert.ok(times(deviceEvidence.stepExcerpts[0]!.excerpt!, '(w1)') < 99, 'the excerpt has fewer');
  }
  assert.equal(ranRound(1, { steps, expects: [{ text: '(w1)', after: 1 }] }, sessions).deviceEvidence.counted, undefined, 'a plan without such a check has nothing to count');
  // What a script printed is read without its echo and the line that closes it, and the terminal shows only the end of a long one.
  const script = { steps: [call('bench', 'launch', ['host1', 'w1.py', '9'])], scripts: [{ name: 'w1.py', purpose: '请求端', program: 'print(1)\n' }], expects: [{ text: 'w1', op: 'found_times', count: 5, after: 1 }] };
  const printed = (...lines: string[]) => ranRound(1, script, { 'host1.txt': session('host1', [`${PY} run 1-77ab12cd 30 w1.py 9`, ...lines, '[w1.py exit 0, call 1-77ab12cd]']) }).deviceEvidence.counted;
  assert.deepEqual([printed('w1 up', 'w1 up'), printed('[the last 5000 characters]', 'w1 up')], [[{ expect: 1, times: 2 }], undefined]);
  assert.deepEqual(ranRound(1, script, { 'host1.txt': [`${PY} run 1-77ab12cd 30 w1.py 9`, 'w1 up', '[w1.py exit 0, call 1-77ab12cd]', 'host1# '].join('\n') }).deviceEvidence.counted, [{ expect: 1, times: 1 }], 'also where the script is the first that is sent to the host, without a prompt before it');
  // Two prompts within what was taken for one reply, a line that reads like one, or a gap: where the reply ends, or all that it has, is not known.
  for (const within of [`dut0# ${list} 9 \r9\r`, 'E..j#..', '(700 characters before this line are left out)']) assert.equal(ranRound(1, { steps, expects: [{ ...checks[0], after: 1 }] }, { 'dut0.txt': `dut0# ${list}\n(w1)\n${within}\n(w1)\n(w1)\ndut0# ` }).deviceEvidence.counted, undefined, within);
});

test('the part that came back of a session without its beginning is the end of the answer to the step before the first one that is there; it is laid to no step where that is not certain', () => {
  const list = 'show gadget links', steps = [list, list, `${list} 5`, 'show clock'].map((line) => call('dut0', 'exec', [line])), expects = [1, 2, 3].map((after) => ({ text: '(w1)', op: 'found_times', count: 7, after }));
  const counted = (part: readonly string[], notice = '(4000 characters before this line are left out)\n\n') => ranRound(1, { steps, expects }, { 'dut0.txt': notice + part.join('\n') }).deviceEvidence.counted;
  const part = ['a (w1)', 'b (w1)', 'dut0# exit', 'bye', 'dut0# show clock', '10:00', 'dut0# '];
  assert.deepEqual(counted(part), [{ expect: 3, times: 2, cut: true }], 'and of the steps before it nothing is known');
  // The gateway alone keeps the end of a session and says nothing of it.
  assert.deepEqual(counted(['', ...Array.from({ length: 750 }, () => 'a (w1)  filler'), ...part.slice(2)], ''), [{ expect: 3, times: 750, cut: true }]);
  assert.equal(counted(['nothing of it', ...part.slice(2)]), undefined, 'the end of an answer without the text may be that of another command');
  assert.equal(ranRound(1, { steps, expects: [...expects, { text: '10:00', after: 4 }] }, { 'dut0.txt': '(4000 characters before this line are left out)\n\n' + part.join('\n') }).deviceEvidence.counted, undefined, 'the step behind it is read until its text is there, and the end may be that of an earlier read');
  for (const [what, lines] of [['its command stands in the part without a prompt', ['a (w1)', `${list} 5`, 'b (w1)', ...part.slice(2)]], ['its command was drawn over', ['a (w1)', `dut0# ${list} 5\r5`, 'b (w1)', ...part.slice(2)]], ['of a line that scrolled too little is seen to tell whose it is', ['a (w1)', 'dut0# \r<ks 5', 'b (w1)', ...part.slice(2)]],
    ['a prompt with nothing behind it: the next command was sent ahead', ['a (w1)', 'dut0# ', 'b (w1)', ...part.slice(4)]], ['a line of the output reads like a prompt', ['a (w1)', 'E..j#..', 'b (w1)', ...part.slice(2)]], ['another gap behind it', [...part.slice(0, 4), '(500 characters before this line are left out)', ...part.slice(4)]], ['no step is there', part.slice(0, 4)]] as const) assert.equal(counted(lines), undefined, what);
});

const CUT = '(4000 characters before this line are left out)';
/** A log that names the device of each step, in the form of 2026-12-26: `to` has the address that a step went to, by its place. */
const logOf = (steps: Array<ReturnType<typeof call>>, to: readonly string[], checks: readonly number[] = []): string => { let n = 2; return steps.flatMap((step, at) => { const lines = [`#######   step${n}: ${step.description}`, `${to[at]} - sends command in config: ${step.args[0]}`]; n += 1 + (checks[at] ?? 0); return lines; }).map((line) => `2026-12-26 08:00:00 ${line}`).join('\n'); };

test('an exact per-step echo owns its file before a masked login can claim it', () => {
  const commands = ['fetch user-one@service', 'fetch user-two@service'];
  const steps = commands.map(line => call('dut0', 'exec', [line]));
  const masked = 'dut0# fetch <redacted>@service\ndenied\n', exact = 'dut0# fetch user-two@service\nwelcome\n';
  const read = (files: Record<string, string>) => ranRound(1, { steps }, files).deviceEvidence.stepExcerpts.map(row => row.found ? row.sessionName : null);
  assert.deepEqual(read({ 'cli-2.txt': masked, 'cli-3.txt': exact }), ['cli-2.txt', 'cli-3.txt']);
  assert.deepEqual(read({ 'cli-2.txt': masked }), [null, null]);
});

test('a multipart transfer delimits the previous reply at the first file command in a cut session', () => {
  const lines = hostFileLines('/tmp/example.py', program('data', 70));
  const steps = ['list ports', ...lines].map(line => call('host1', 'shell', [line]));
  const file = [CUT, 'port 1', 'port 2', ...lines.map(line => 'host1# ' + hidden(line)), 'FILE_OK', 'host1#'].join('\n');
  const first = ranRound(1, { steps }, { 'host1.txt': file }).deviceEvidence.stepExcerpts[0]!;
  assert.equal(first.ending, true);
});

test('a wrapped host command with a redrawn edge leaves only the answer in its output rows', () => {
  const line = 'list ' + 'abcdefghij'.repeat(8) + ' --all';
  const steps = [call('host1', 'shell', [line])];
  const file = ['host1# ' + line.slice(0, 57), line.slice(54), 'one answer', 'host1# '].join('\r\n');
  const row = ranRound(1, { steps }, { 'host1.txt': file }).deviceEvidence.stepExcerpts[0]!;
  assert.deepEqual([row.found, row.rows, row.excerpt?.split('\n').at(-1)], [true, [2, 3], 'one answer']);
});

test('an echo after an anchor cannot stand for a missing earlier copy in a truncated host or device session', () => {
  for (const host of [true, false]) {
    const line = 'list ' + 'abcdef'.repeat(12);
    const steps = [line, 'anchor', line].map(cmd => call(host ? 'host1' : 'dut0', host ? 'shell' : 'exec', [cmd]));
    const name = host ? 'host1.txt' : 'front_192.0.2.1.txt';
    const file = [CUT, 'reply tail', session(host ? 'host1' : 'dut0', ['anchor', 'second'], [line, 'third'])].join('\n');
    const log = host ? steps.map((s, i) => '####### step' + (i + 2) + ': call\nhost1 executes command: ' + s.args[0]).join('\n') : logOf(steps, steps.map(() => '192.0.2.1'));
    const rows = ranRound(1, { steps }, { [name]: file }, log).deviceEvidence.stepExcerpts;
    assert.equal(rows[0]?.missingNotice, MISSING_STEP_TRUNCATION_MSG);
    assert.equal(rows[2]?.found, true);
  }
});

// Matrix row 761: of a pair 30 of 43 steps "could not be uniquely located", and steps of one device had what the other had printed.
test('the steps of an object are looked for in the session of the device that the log says it is, also where another device was sent the same and where one session is without its beginning', () => {
  const steps = ['widget on', 'widget on', 'show widget', 'show widget', 'widget off', 'widget off'].map((line, n) => call(n % 2 ? 'dut1' : 'dut0', 'exec', [line])), to = steps.map((_, n) => `192.0.2.${1 + n % 2}`), [one, two] = ['front_192.0.2.1.txt', 'front_192.0.2.2.txt'] as const;
  const of = (name: string) => ['', `${name}#widget on`, `ON ${name}`, `${name}#show widget`, `UP ${name}`, `${name}#widget off`, `OFF ${name}`, `${name}#`], sessions = { [one]: of('a').join('\n'), [two]: of('b').join('\n') };
  const told = (files: Record<string, string>, log: string, refused: Array<Record<string, unknown>> = []) => ranRound(1, { steps, expects: [{ text: 'x', after: 1 }] }, files, log, refused).deviceEvidence.stepExcerpts.map((step) => (step.found ? step.excerpt!.split('\n').at(-1) : step.missingNotice === MISSING_STEP_TRUNCATION_MSG ? `before ${step.sessionName}` : step.missingNotice)), log = logOf(steps, to, [1]);
  assert.deepEqual(told(sessions, log), ['ON a', 'ON b', 'UP a', 'UP b', 'OFF a', 'OFF b']);
  assert.deepEqual(told(sessions, ''), Array(6).fill(AMBIGUOUS_STEP_MSG), 'without the log nobody knows it');
  assert.deepEqual(told({ ...sessions, [two]: [CUT, 'the end', ...of('b').slice(3)].join('\n') }, log), ['ON a', `before ${two}`, 'UP a', 'UP b', 'OFF a', 'OFF b']);
  // The log came back without its beginning too, and has the last steps alone.
  assert.deepEqual(told(sessions, log.split('\n').slice(-4).join('\n')), ['ON a', 'ON b', 'UP a', 'UP b', 'OFF a', 'OFF b']);
  assert.deepEqual(told(sessions, log.replace(/192\.0\.2\.2( - sends command in config: show widget)/, '192.0.2.1$1')), ['ON a', AMBIGUOUS_STEP_MSG, 'UP a', AMBIGUOUS_STEP_MSG, 'OFF a', AMBIGUOUS_STEP_MSG], 'an object whose steps went to two devices is none of them');
  // Each of the two refused the same command: what it said stands at its own step.
  const both = ranRound(1, { steps, expects: [{ text: 'x', after: 1 }] }, sessions, log, [two, one].map((session) => ({ session, command: 'widget on', prompt: '#', reply: ['no'] }))).deviceEvidence.stepExcerpts;
  assert.deepEqual(both.slice(0, 2).map((step) => [step.source, step.sessionName]), [['execution_refused', one], ['execution_refused', two]]);
});

// A refusal in the clean-up of the executor was told as the reply to a step of the plan, and a read of a later step as that of an earlier one: in 26 of 187 real sessions that were cut short for a trial.
test('in a session without its beginning a command is laid to the step whose send it is: what the executor sent behind the plan is no reply to it, and where that cannot be told nothing is', () => {
  const lines = ['widget sync off', 'show widget', 'widget on', 'show widget'], steps = lines.map((line) => call('dut0', 'exec', [line])), name = 'front_192.0.2.1.txt', sent = logOf(steps, lines.map(() => '192.0.2.1')), own = ['clear widget', 'widget sync "off"', 'show widget'].map((line) => `2026-12-26 08:00:09 192.0.2.1 - sends command in config: ${line}`), log = [sent, ...own].join('\n');
  const behind = ['dut0# enable', 'dut0# clear widget', 'dut0# widget sync "off"', 'Refused.', 'dut0# show widget', 'none', 'dut0# '];
  const told = (part: readonly string[], text = log) => ranRound(1, { steps, expects: [] }, { [name]: [CUT, 'the end', ...part].join('\n') }, text).deviceEvidence.stepExcerpts.map((step) => (step.found ? step.excerpt!.split('\n').at(-1) : step.missingNotice === MISSING_STEP_TRUNCATION_MSG ? 'before' : step.missingNotice));
  assert.deepEqual(told(['dut0# widget on', 'dut0# show widget', 'w2', ...behind]), ['before', 'before', 'dut0# widget on', 'w2']);
  assert.deepEqual(told(['dut0# show widget', 'w1', 'dut0# widget on', 'dut0# show widget', 'w2', ...behind]), ['before', 'w1', 'dut0# widget on', 'w2']);
  assert.deepEqual(told(behind.slice(1)), ['before', 'before', 'before', 'before'], 'all that came back is of the executor');
  assert.deepEqual(told(['dut0# widget on', 'dut0# show widget', 'w2', ...behind], log.split('\n').slice(-5).join('\n')), [AMBIGUOUS_STEP_MSG, AMBIGUOUS_STEP_MSG, 'dut0# widget on', AMBIGUOUS_STEP_MSG], 'the log came back without its beginning too');
  assert.deepEqual(told(['dut0# widget on', 'dut0# show widget', 'w2', 'dut0# '], sent), ['before', 'before', 'dut0# widget on', 'w2'], 'the executor sent nothing');
});

test('an answer that is typed at the question of a command is found within the reply to that, and one that no question asked for is not', () => {
  const steps = ['widget drop', 'YES', 'show widget'].map((line) => call('dut0', 'exec', [line])), log = logOf(steps, steps.map(() => '192.0.2.1'));
  const told = (...reply: string[]) => ranRound(1, { steps, expects: [] }, { 'front_192.0.2.1.txt': ['', 'dut0# widget drop', ...reply, 'dut0# show widget', 'none', 'dut0# '].join('\n') }, log).deviceEvidence.stepExcerpts.map((step) => (step.found ? step.excerpt!.split('\n').at(-1) : step.missingNotice));
  assert.deepEqual([told('It cannot be undone.', 'Type YES to go on, NO to stop: YES', 'Dropped.'), told('Go on? [YES/(NO)]: ', 'YES', 'Dropped.')], Array(2).fill(['Dropped.', 'Dropped.', 'none']));
  assert.equal(told('Dropped.', 'The answer YES is not needed.')[1], MISSING_STEP_NOT_FOUND_MSG);
});

test('the text that a session without its beginning begins with is laid to a step only where nothing else can have printed it', () => {
  const lines = ['show gadget', 'show widget'], ask = (line: string, method = 'exec') => call('dut0', method, [line]), part = [CUT, 'w9  up', 'dut0# show widget', 'w1  up', 'dut0# '];
  const ending = (steps: readonly object[], session: readonly string[] = part, more: { expects?: object[]; log?: string; typed?: (object: string, method: string) => boolean } = {}) => ranRound(1, { steps, expects: more.expects ?? [] }, { 'dut0.txt': session.join('\n') }, more.log ?? '', [], more.typed).deviceEvidence.stepExcerpts.map((step) => step.ending === true);
  const two = lines.map((line) => ask(line)), waits = [{ text: 'w1', after: 2 }];
  assert.deepEqual(ending(two), [true, false]);
  assert.deepEqual(ending([two[0]!, call('time', 'sleep', ['5']), two[1]!]), [true, false], 'a wait between them sends nothing');
  // The command behind it is read until its text is there: the log says how often, or it is not known.
  const reads = (n: number) => ['2026-12-26 08:00:00 #######   step3: 合成步骤', ...Array.from({ length: n }, (_, at) => `2026-12-26 08:00:00 192.0.2.1 - sends command in enable: show widget\n2026-12-26 08:00:00 #### repeat_read ${at + 1}/10 at=2026-12-26T08:00:00 lines=2 until=1`), `2026-12-26 08:00:00 #### repeat_read end=found reads=${n} seconds=1`].join('\n');
  assert.deepEqual([ending(two, part, { expects: waits }), ending(two, part, { expects: [{ ...waits[0], op: 'not_found' }] }), ending(two, part, { expects: waits, log: reads(1) }), ending(two, part, { expects: waits, log: reads(2) }), ending(two, part, { expects: waits, typed: () => false })], [[false, false], [true, false], [true, false], [false, false], [true, false]]);
  for (const [what, steps, session] of [['another call, before which the executor sends commands of its own', [ask(lines[0]!, 'config'), two[1]!], part], ['a command of its own stands there', two, [CUT, 'w9  up', 'dut0# exit', ...part.slice(2)]], ['a step that the program added to undo something', [two[0]!, { ...two[1]!, cleanup: true }], part],
    ['a line between them of which nothing is looked for', [two[0]!, ask('shopt -s checkwinsize; stty cols 4000'), two[1]!], part], ['no step is seen', two, part.slice(0, 2)], ['the session is whole', two, ['', 'w9  up', ...part.slice(2)]]] as const) assert.deepEqual(ending(steps, session).slice(0, 1), [false], what);
});

test('the steps that configure a device and whose replies did not come back are named: those before the part of a cut session, and all where there is no session', () => {
  const steps = [call('dut0', 'bring', ['w1.key']), call('dut0', 'exec', ['widget on']), call('dut0', 'exec', ['widget pool "p1"']), call('dut0', 'exec', ['show widget']), call('dut0', 'exec', ['widget cache on']), call('host1', 'shell', ['probe 192.0.2.1']), { ...call('dut0', 'exec', ['no widget on']), cleanup: true }];
  const facts = callFacts([['dut0', 'bring', 'file'], ['dut0', 'exec', 'device_cli'], ['host1', 'shell', 'host_shell']].map(([object, method, role]) => ({ object: object!, method: method!, parameters: { line: role } })), { read_only: ['/commands/show'] });
  const said = ['', 'dut0# load key w1.key', 'OK', 'dut0# widget on', 'dut0# widget pool "p1"', 'dut0# show widget', 'w1  up', 'dut0# widget cache on', 'dut0# no widget on', 'dut0# '], host = { 'host1.txt': 'host1# probe 192.0.2.1\nPONG\nhost1# ' };
  const unanswered = (from: number | null, more: { expects?: object[]; facts?: CallFacts | null; ahead?: string[] } = {}) => ranRound(1, { steps, expects: more.expects ?? [] }, from === null ? host : { ...host, 'dut0.txt': (from ? [CUT, 'the end', ...said.slice(from)] : said).join('\n') }, '', [], undefined, more.facts === null ? undefined : facts).deviceEvidence.unanswered;
  assert.deepEqual([unanswered(0), unanswered(4), unanswered(5), unanswered(7), unanswered(8), unanswered(null)], [undefined, [1, 2], [1, 2, 3], [1, 2, 3], [1, 2, 3, 5], [1, 2, 3, 5]], 'a read, a command to a host and an undo are none of them');
  assert.deepEqual([unanswered(7, { expects: [{ text: 'ok', after: 2 }] }), unanswered(7, { facts: null })], [[1, 3], undefined], 'one with a check is known by that, and without the profile of the run nobody knows what a call does');
  // What such a call types stands in no plan: that it is not seen in the part that came back does not say that it stood before that.
  const notices = (from: number) => ranRound(1, { steps }, { ...host, 'dut0.txt': [CUT, 'the end', ...said.slice(from)].join('\n') }, '', [], undefined, facts).deviceEvidence.stepExcerpts.slice(0, 2).map((step) => step.missingNotice);
  assert.deepEqual([notices(3), notices(5)], [[MISSING_STEP_NOT_FOUND_MSG, undefined], [MISSING_STEP_TRUNCATION_MSG, MISSING_STEP_TRUNCATION_MSG]]);
  // The run broke off: a step behind the last one that is seen may not have been sent.
  assert.deepEqual(ranRound(1, { steps: steps.slice(1, 5), expects: [{ text: 'w1', after: 3 }] }, { 'dut0.txt': [CUT, 'the end', 'dut0# show widget', 'w1', 'dut0# show widget', 'w1'].join('\n') }, '').deviceEvidence.stepExcerpts.map((step) => step.missingNotice), [MISSING_STEP_TRUNCATION_MSG, MISSING_STEP_TRUNCATION_MSG, AMBIGUOUS_STEP_MSG, MISSING_STEP_NOT_FOUND_MSG]);
});

test('two plans are compared by what they send and what they expect of it, whatever their steps are called, where they stand and in which form they are written', () => {
  const ids = buildCaseIdSet(CASE_ID), snapshot = (data: Record<string, unknown>) => parsePriorPlanSnapshot({ item: CASE_ID, slots: { plan: [{ data: { steps: [], blocks: [], expects: [], ...data } }] } }, ids);
  const steps = [call('dut0', 'exec', ['widget on']), call('dut0', 'exec', ['widget pool "p1"']), call('host1', 'shell', ['probe 192.0.2.1'], { timeout: 20 }), call('time', 'sleep', ['5']), call('dut0', 'exec', ['show widget pool'])];
  const inSteps = (list: typeof steps, reads: Record<string, string>) => snapshot({ steps: list, expects: Object.entries(reads).map(([text, command]) => ({ text, after: list.findIndex((step) => step.args[0] === command) + 1 })) });
  const first = inSteps(steps, { 'p1 up': 'show widget pool', PONG: 'probe 192.0.2.1' });
  const blocks = asBlocks(steps).blocks.map((block) => ({ ...block, id: `${block.id}_again`, assertions: { 'show widget pool': [{ id: 'a1', output: `${block.id}_again`, op: 'found', literal: 'p1 up' }], 'probe 192.0.2.1': [{ id: 'a2', output: `${block.id}_again`, op: 'found', literal: 'PONG' }] }[block.call.args[0]!] ?? [] }));
  assert.equal(diffPlanSnapshots(first, snapshot({ blocks: [blocks[2], ...blocks.filter((_, at) => at !== 2)] }), 1, 2).lines.length, 1, 'a step that moved is one difference, and what is expected of it none');
  const changed = diffPlanSnapshots(first, inSteps([steps[0]!, call('dut0', 'exec', ['widget pool "p2"']), steps[2]!, call('time', 'sleep', ['9']), steps[4]!, call('dut0', 'exec', ['widget off'])], { 'p2 up': 'show widget pool', PONG: 'probe 192.0.2.1' }), 1, 2);
  assert.deepEqual([changed.modified.length, changed.added.length, changed.removed.length], [3, 1, 0], changed.lines.join('\n'));
  const long = (tail: string) => inSteps([call('host1', 'shell', [`printf '${'x'.repeat(900)}${tail}${'y'.repeat(900)}' >/tmp/a`])], {});
  const [line] = diffPlanSnapshots(long('OLD_VALUE'), long('NEW_VALUE'), 1, 2).lines;
  assert.ok(line!.includes('OLD_VALUE') && line!.includes('NEW_VALUE') && line!.length < 900, line);
});

test('the command the framework logs in to a host with is the runner\'s own, and the script after it the command of the step, also in the last step of a case', () => {
  const at = '2026-01-01 00:00:01 ', run = 'python3 /tmp/circle-py-1a2b3c4d/py run 1-77ab12cd 5 client.py 80';
  const log = ['#######   step2: 查询', '192.0.2.1 - sends command in enable: show widget', '#######   step3: 请求一次', 'host1 executes command: true', 'host1 executes command: shopt -s checkwinsize; stty cols 4000', `host1 executes command: ${run}`, '#######   end case: 1'].map((line) => at + line).join('\n');
  assert.deepEqual([...runnerOwnLogCommands(log)], ['true']);
  const plan = parsePriorPlanSnapshot({ item: CASE_ID, slots: { plan: [{ data: { blocks: [], scripts: [{ name: 'client.py', purpose: '请求端', program: 'print(1)\n' }], steps: [call('dut0', 'exec', ['show widget']), call('bench', 'launch', ['host1', 'client.py', '80'])], expects: [] } }] } }, buildCaseIdSet(CASE_ID));
  // Neither side says the run: the commands of the log are held against the plan, and the framework's own is not another run's.
  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: { jobs: [{ job: 'j', rows: [{ item: CASE_ID, verdict: 'fail', log: 'log.txt', sessions: { 'host1.txt': 'host1.txt' } }] }] }, caseIds: buildCaseIdSet(CASE_ID), sessionTexts: sess(session('host1', ['true'], [`${PY} run 1-77ab12cd 5 client.py 80`, 'ANSWER']), 'host1.txt'), logText: log, logPath: 'log.txt', priorPlan: plan });
  assert.match(evidence!.stepExcerpts.find((step) => step.stepIndex === 2)!.excerpt!, /ANSWER/);
});

test('of a long log the writer is given the lines that say what a failed check read, and not the beginning of the case', () => {
  const step = (n: number) => [`#######   step${n}: 第 ${n} 步`, `192.0.2.1 - sends command in config: widget set ${n}`], lines = [...Array.from({ length: 40 }, (_, n) => step(n + 2)).flat(),
    '#######   step42: 读应答端', 'host1 executes command: python3 /tmp/circle-py-1a2b3c4d/py show 1-9c12ab34 0 answer.py', '#### Fail Num 1: fail to find SCRIPT_ENDED in : ', 'host1 上的 answer.py：脚本以退出码 1 结束', ...step(43), '################# The failed check point num:   1   ####', '#### Fail Num 1: fail to find: SCRIPT_ENDED'];
  const evidence = extractCaseDeviceEvidence({ round: 1, returnsIndex: returnsDoc(RUN, { item: CASE_ID, verdict: 'fail', log: 'log.txt', sessions: {} }), caseIds: buildCaseIdSet(CASE_ID), sessionTexts: new Map(), logText: lines.map((line) => `2026-01-01 00:00:01 ${line}`).join('\n'), logPath: 'log.txt' })!;
  assert.deepEqual(evidence.logExcerpt.split('\n').map((line) => line.slice(20)), [lines[80], lines[81], lines[82]!.trim(), lines[83]]);
});
