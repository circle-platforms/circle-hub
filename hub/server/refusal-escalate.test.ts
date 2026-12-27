import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GetNodesInput,
  ListTaskPacksInput,
  ResolveReferenceInput,
  StartRunInput,
  SubmitResultInput,
  UploadFileInput,
} from '../../contracts/src/tools.ts';
import { PUBLISHED } from './tools.ts';
import { CALL_ERROR_CATEGORY } from '../../contracts/generated/vocabulary.ts';
import { ProtocolError } from '../../contracts/src/common.ts';
import {
  buildEscalation,
  categoryCloseOf,
  checkedExampleFromInputSchema,
  checkedPackDeclaredExample,
  countsTowardEscalation,
  escalateProtocolErrors,
  escalationIdentityOf,
  escalationTier,
  isPackScopedCode,
  isEscalatedError,
  REFUSAL_ESCALATION_WARRANT,
  occurrenceOf,
  withEscalatedFix,
} from './refusal-escalate.ts';

const TOOL_INPUTS = {
  list_task_packs: ListTaskPacksInput,
  upload_file: UploadFileInput,
  start_run: StartRunInput,
  get_nodes: GetNodesInput,
  resolve_reference: ResolveReferenceInput,
  submit_result: SubmitResultInput,
} as const;

test('SOURCE_UNAVAILABLE, internal and cancel codes do not escalate; SOURCE_RETRYABLE is a category', () => {
  assert.equal(countsTowardEscalation('SOURCE_UNAVAILABLE'), false);
  assert.equal(countsTowardEscalation('SOURCE_RETRYABLE'), true);
  assert.equal(countsTowardEscalation('INTERNAL_ERROR'), false);
  assert.equal(countsTowardEscalation('CANCELLED'), false);
  assert.equal(countsTowardEscalation('REQUEST_CANCELLED'), false);
  assert.equal(countsTowardEscalation(null), false);
  assert.equal(countsTowardEscalation('EFFECT_UNKNOWN_DISPOSED'), false);
  assert.equal(countsTowardEscalation('SUBMISSION_SCHEMA_VIOLATION'), true);
  assert.equal(countsTowardEscalation('SOURCE_NOT_PERMITTED'), true);
});

test('escalationIdentityOf: invalid parameters need a path; the others an object or a request digest', () => {
  assert.equal(escalationIdentityOf('SUBMISSION_SCHEMA_VIOLATION', {}), null);
  assert.deepEqual(escalationIdentityOf('SUBMISSION_SCHEMA_VIOLATION', { path: '/pack' }), { path: '/pack' });
  assert.equal(escalationIdentityOf('SOURCE_RETRYABLE', {}), null);
  assert.deepEqual(escalationIdentityOf('SOURCE_RETRYABLE', { objectKey: 'plm:bug:31057' }), {
    objectKey: 'plm:bug:31057',
  });
  assert.deepEqual(escalationIdentityOf('SOURCE_ABSENT', { requestDigest: 'sha256:ab' }), {
    requestDigest: 'sha256:ab',
  });
});

test('without identity facts, occurrence is null and escalate appends nothing', async () => {
  let called = 0;
  const callLog = {
    countRecentErrors: async () => {
      called += 1;
      return 9;
    },
  };
  const published = PUBLISHED.get('start_run')!;
  assert.equal(
    await occurrenceOf({
      callLog,
      userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
      tool: 'start_run',
      errorCode: 'SUBMISSION_SCHEMA_VIOLATION',
    }),
    null,
  );
  const retryable = {
    code: 'SOURCE_RETRYABLE',
    message: '连不上来源',
    fix: '稍后用同样参数重新开始；仍失败请管理员检查资源地址与网络',
  };
  const out = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'start_run',
    errors: [retryable],
    input: StartRunInput,
    inputSchema: published.inputSchema,
  });
  assert.equal(out[0].fix, retryable.fix);
  assert.equal(called, 0);
});

test('with synthetic identity facts, 2nd/3rd escalate; /items omits useless whole-tool example', async () => {
  const priors = new Map<string, number>();
  const callLog = {
    countRecentErrors: async (query: { path?: string; objectKey?: string; requestDigest?: string; errorCode: string }) => {
      const key = `${query.errorCode}|${query.path ?? ''}|${query.objectKey ?? ''}|${query.requestDigest ?? ''}`;
      return priors.get(key) ?? 0;
    },
  };
  const published = PUBLISHED.get('submit_result')!;
  const base = {
    code: 'SUBMISSION_SCHEMA_VIOLATION',
    message: '/items/0/slots/findings/0/commands/0 要的是对象',
    fix: '/items/0/slots/findings/0/commands/0 要的是对象 {"command": "<string>", "present"?: <boolean>}，收到的是字符串',
    path: '/items/0/slots/findings/0/commands/0',
  };
  const key = `${base.code}|${base.path}||`;

  priors.set(key, 0);
  const first = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'submit_result',
    errors: [base],
    input: SubmitResultInput,
    inputSchema: published.inputSchema,
  });
  assert.equal(first[0].fix, base.fix);

  priors.set(key, 1);
  const second = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'submit_result',
    errors: [base],
    input: SubmitResultInput,
    inputSchema: published.inputSchema,
  });
  assert.equal(second[0].fix, `${base.fix}. The same error has come 2 times within an hour.`, 'no example of the whole tool for one place deep in a submission');

  priors.set(key, 2);
  const third = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'submit_result',
    errors: [base],
    input: SubmitResultInput,
    inputSchema: published.inputSchema,
  });
  assert.equal(third[0].fix, `${base.fix}. The same error has come 3 times within an hour.`);
});

test('tiers: 1 adds nothing, 2 the count and an example, 3 and more what ends the repeats', () => {
  assert.equal(escalationTier(1), 1);
  assert.equal(escalationTier(2), 2);
  assert.equal(escalationTier(3), 3);
  assert.equal(escalationTier(9), 3);
  const exampleJson = '{"pack":"<value>","inputs":{}}';
  const first = buildEscalation({ occurrence: 1, exampleJson });
  assert.equal(first.fixSuffix, null);
  assert.equal(first.exampleJson, null);
  const second = buildEscalation({ occurrence: 2, exampleJson, category: 'invalid_parameters' });
  assert.equal(second.tier, 2);
  assert.match(second.countLabel, /2 times within an hour/);
  for (const part of [second.countLabel, exampleJson]) assert.ok(second.fixSuffix?.includes(part), part);
  assert.equal(second.categoryClose, null);
  const third = buildEscalation({ occurrence: 3, exampleJson, category: 'invalid_parameters' });
  assert.equal(third.tier, 3);
  for (const part of [third.countLabel, exampleJson, third.categoryClose!]) assert.ok(third.fixSuffix?.includes(part), part);
  // Without an example there is nothing the call could be changed to, so the third time adds the count alone.
  assert.equal(buildEscalation({ occurrence: 3, exampleJson: null, category: 'invalid_parameters' }).categoryClose, null);
});

test('every category ends the repeats; only a failure whose time is known asks for one more', () => {
  for (const category of CALL_ERROR_CATEGORY) assert.match(categoryCloseOf(category)!, /report/i, category);
  assert.match(categoryCloseOf('temporarily_unavailable', 30)!, /Wait 30 seconds and repeat the call once/);
  assert.doesNotMatch(categoryCloseOf('temporarily_unavailable')!, /repeat the call/);
  assert.equal(categoryCloseOf(null), null);
});

test('every emitted tool schema example passes that tool input safeParse and avoids "x"', () => {
  for (const [name, input] of Object.entries(TOOL_INPUTS)) {
    const published = PUBLISHED.get(name);
    assert.ok(published, name);
    const json = checkedExampleFromInputSchema(published.inputSchema, input);
    assert.ok(json !== null, `${name} must yield a schema-checked example`);
    const parsed = JSON.parse(json!);
    assert.equal(input.safeParse(parsed).success, true, name);
    assert.doesNotMatch(json!, /"x"/);
  }
});

test('a refused upload gets no example: nothing stands for the content of a file, and the call of another action is none', () => {
  const { inputSchema } = PUBLISHED.get('upload_file')!;
  for (const given of [{ file_path: '/srv/cases/map.json' }, { memory: { title: 't' } }]) assert.equal(checkedExampleFromInputSchema(inputSchema, UploadFileInput, new Map(Object.entries(given))), null, JSON.stringify(given));
});

test('pack-scoped codes accept only pack-declared examples that pass the tool input', () => {
  assert.equal(isPackScopedCode('case-review.reuse'), true);
  assert.equal(isPackScopedCode('SUBMISSION_SCHEMA_VIOLATION'), false);
  const ok = { pack: 'case-review', inputs: {} };
  assert.equal(checkedPackDeclaredExample(ok, StartRunInput), JSON.stringify(ok));
  assert.equal(checkedPackDeclaredExample({ pack: 1 }, StartRunInput), null);
  assert.equal(checkedPackDeclaredExample(undefined, StartRunInput), null);
});

test('occurrence with path is prior + 1; without identity stays null', async () => {
  const seen: unknown[] = [];
  const callLog = {
    countRecentErrors: async (query: unknown) => {
      seen.push(query);
      return 2;
    },
  };
  assert.equal(
    await occurrenceOf({
      callLog,
      userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
      tool: 'start_run',
      errorCode: 'SUBMISSION_SCHEMA_VIOLATION',
      path: '/pack',
      now: new Date('2026-11-14T03:00:00.000Z'),
    }),
    3,
  );
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], {
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'start_run',
    errorCode: 'SUBMISSION_SCHEMA_VIOLATION',
    since: '2026-11-14T02:00:00.000Z',
    path: '/pack',
  });
  assert.equal(
    await occurrenceOf({
      callLog,
      userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
      tool: 'start_run',
      errorCode: 'SOURCE_UNAVAILABLE',
    }),
    null,
  );
  assert.equal(
    await occurrenceOf({
      callLog,
      userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
      tool: 'start_run',
      errorCode: 'SOURCE_RETRYABLE',
    }),
    null,
  );
});

test('escalateProtocolErrors with path facts syncs 1st / 2nd / 3rd shapes', async () => {
  let prior = 0;
  const callLog = { countRecentErrors: async () => prior };
  const published = PUBLISHED.get('start_run')!;
  const base = {
    code: 'SUBMISSION_SCHEMA_VIOLATION',
    message: '/pack is missing. It has to be a string',
    fix: 'Give at /pack a pack that list_task_packs returns',
    path: '/pack',
  };
  const first = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'start_run',
    errors: [base],
    input: StartRunInput,
    inputSchema: published.inputSchema,
  });
  assert.equal(first[0].fix, base.fix);

  prior = 1;
  const second = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'start_run',
    errors: [base],
    input: StartRunInput,
    inputSchema: published.inputSchema,
  });
  assert.ok(second[0].fix!.startsWith(`${base.fix}. `), 'the step of the refusal itself comes first');
  assert.match(second[0].fix!, /2 times within an hour/);
  const example = /with placeholders: (\{.*\})\.$/.exec(second[0].fix!);
  assert.ok(example);
  assert.equal(StartRunInput.safeParse(JSON.parse(example[1]!)).success, true);

  prior = 2;
  const third = await escalateProtocolErrors({
    callLog,
    userId: 'usr_01jacd5z8q3w7v9h2k4m6n8p0a',
    tool: 'start_run',
    errors: [base],
    input: StartRunInput,
    inputSchema: published.inputSchema,
  });
  assert.match(third[0].fix!, /3 times within an hour/);
  assert.ok(third[0].fix!.includes(categoryCloseOf('invalid_parameters')!));
});

test('withEscalatedFix preserves error facts and identifies the recommendation component', () => {
  const parts = buildEscalation({ occurrence: 2, exampleJson: '{"pack":"<value>","inputs":{}}', category: 'not_found' });
  const error = withEscalatedFix(
    { code: 'SOURCE_ABSENT', message: 'The Hub has no workflow or skill named “toy”', fix: 'Check the name' },
    parts,
  );
  assert.equal(error.recommendation_warrant, REFUSAL_ESCALATION_WARRANT);
  assert.equal(error.warrant, undefined);
  assert.equal(error.code, 'SOURCE_ABSENT');
  assert.equal(error.message, 'The Hub has no workflow or skill named “toy”');
  assert.ok(error.fix?.startsWith('Check the name. '));
  assert.ok(error.fix?.includes(parts.countLabel));
  // A refusal without a step of its own gets the count alone, not a sentence about the step that is missing.
  assert.equal(withEscalatedFix({ code: 'SOURCE_ABSENT', message: 'a' }, parts).fix, parts.fixSuffix);
});

test('escalation recognition uses the independent recommendation warrant and survives protocol serialization', () => {
  const original = { code: 'SUBMISSION_SCHEMA_VIOLATION', message: '合成输入事实', fix: '合成修正步骤', path: '/pack' };
  const first = withEscalatedFix(original, buildEscalation({ occurrence: 1, exampleJson: null, category: 'invalid_parameters' }));
  assert.equal(first, original);
  assert.equal(isEscalatedError(first), false);
  const second = withEscalatedFix(original, buildEscalation({ occurrence: 2, exampleJson: null, category: 'invalid_parameters' }));
  assert.equal(second.recommendation_warrant, REFUSAL_ESCALATION_WARRANT);
  assert.equal(second.warrant, undefined);
  const parsed = ProtocolError.parse(JSON.parse(JSON.stringify(second)));
  assert.equal(isEscalatedError(parsed), true);
  assert.equal(isEscalatedError({ ...original, message: 'The same error has come 3 times within an hour' }), false);
  assert.equal(isEscalatedError({ ...original, recommendation_warrant: REFUSAL_ESCALATION_WARRANT + '.other' }), false);
  assert.equal(isEscalatedError({ ...original, warrant: REFUSAL_ESCALATION_WARRANT }), false);
  assert.equal(withEscalatedFix(parsed, buildEscalation({ occurrence: 3, exampleJson: null, category: 'invalid_parameters' })), parsed);
});

test('the source warrant is retained independently when its recommendation is escalated', () => {
  const original = { code: 'SUBMISSION_SCHEMA_VIOLATION', message: '合成输入事实', fix: '合成修正步骤', path: '/pack', warrant: 'synthetic-source@1' };
  const answer = withEscalatedFix(original, buildEscalation({ occurrence: 2, exampleJson: null, category: 'invalid_parameters' }));
  assert.notEqual(answer, original);
  assert.equal(answer.recommendation_warrant, REFUSAL_ESCALATION_WARRANT);
  assert.equal(answer.warrant, 'synthetic-source@1');
  assert.equal(isEscalatedError(answer), true);
  assert.equal(ProtocolError.parse(JSON.parse(JSON.stringify(answer))).warrant, original.warrant);
  assert.equal(Object.hasOwn(original, 'recommendation_warrant'), false);
});
