import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerStatuses, refusedContent, uncheckedWhole } from './answer-statuses.ts';

const claim = (text: string, verdict: string, english = 'A synthetic check passed.') => ({ pointer: '/steps/3', statement: { text, verdict, code: 'unknown_command', data: { large: true, english } } });
const whole = {
  acceptance: 'accepted',
  result: { partitions: {
    accepted: [{ item: 'case-1', requirements: [{ requirement: 'plan', status: 'satisfied', claims: [claim('合成说明：计划通过', 'pass')] }] }],
    rejected: [],
    quarantined: [],
    pending: [{ item: 'case-2', requirements: [{ requirement: 'plan', status: 'unsatisfied', claims: [claim('合成说明：命令不在命令树里', 'fail', 'The command is not in the tree.'), claim('合成说明：通过的一条', 'pass')] }, { requirement: 'workbook_verified', status: 'pending', claims: [] }] }],
  } },
};
const minimal = {
  acceptance: 'accepted',
  item_statuses: [
    { item: 'case-1', disposition: 'accepted', requirements: [{ requirement: 'plan', status: 'satisfied' }] },
    { item: 'case-2', disposition: 'pending', requirements: [{ requirement: 'plan', status: 'unsatisfied', statements: [{ text: '合成说明：命令不在命令树里', verdict: 'fail', code: 'unknown_command' }] }, { requirement: 'workbook_verified', status: 'pending' }] },
  ],
};

test('an answer says the same of each item whether it carries the item statuses or the whole result; for a model the whole one has the English of a check that failed and its place, and the other its code', () => {
  const expected = (...english: string[]) => [
    { item: 'case-1', disposition: 'accepted', requirements: [{ requirement: 'plan', status: 'satisfied', failed: false, statements: [], english: [] }] },
    { item: 'case-2', disposition: 'pending', requirements: [{ requirement: 'plan', status: 'unsatisfied', failed: true, statements: ['合成说明：命令不在命令树里'], english }, { requirement: 'workbook_verified', status: 'pending', failed: false, statements: [], english: [] }] },
  ];
  assert.deepEqual(answerStatuses(minimal), expected('unknown_command'));
  assert.deepEqual(answerStatuses(whole), expected('/steps/3: The command is not in the tree.'));
  assert.deepEqual(answerStatuses(null), []);
  assert.deepEqual(answerStatuses({ acceptance: 'not_accepted', errors: [] }), [], 'an answer with no result names no item');
});

// The shapes are those of the answers kept in the work folders of real compiles until 2026-12-23: every requirement a check had failed for was unsatisfied with a verdict fail, and the one time a check broke
// it was pending with a verdict error and the reason check_error.
test('a requirement has failed where a check of it ran and failed, whatever its other checks came to; one whose checks broke or found something missing has not', () => {
  const rows: Array<[string, Array<{ text: string; verdict?: string; reason?: string }>, boolean]> = [
    ['unsatisfied', [{ text: '合成：不等于', verdict: 'fail' }], true],
    ['pending', [{ text: '合成：检查没有做完', verdict: 'error', reason: 'check_error' }], false],
    ['pending', [{ text: '合成：缺输入', verdict: 'inconc', reason: 'missing_input' }], false],
    ['pending', [{ text: '合成：检查没有做完', verdict: 'error', reason: 'check_error' }, { text: '合成：不等于', verdict: 'fail' }], true],
    ['pending', [{ text: '合成：编写模型的一句话' }], false],
    ['pending', [], false],
  ];
  const requirement = ([status, statements]: (typeof rows)[number], n: number) => ({ requirement: `r${n}`, status, statements });
  const listed = { item_statuses: [{ item: 'case-1', disposition: 'accepted', requirements: rows.map(requirement) }] };
  const result = { result: { partitions: { accepted: [{ item: 'case-1', requirements: rows.map(requirement).map(({ statements, ...rest }) => ({ ...rest, claims: statements.map((statement) => ({ statement })) })) }] } } };
  for (const answer of [listed, result]) assert.deepEqual(answerStatuses(answer)[0]!.requirements.map((row) => row.failed), rows.map((row) => row[2]));
});

test('a hand-in refused as a whole was not judged where every error of the Hub is of its own checks or sources', () => {
  const refused = (...codes: string[]) => ({ call_result: 'error', acceptance: 'not_accepted', errors: codes.map((code) => ({ code, message: '合成' })) });
  assert.deepEqual([refused('check_error'), refused('SOURCE_READ_FAILED', 'SOURCE_READ_FAILED'), refused('SOURCE_READ_LIMIT'), refused('SOURCE_RETRYABLE')].map(uncheckedWhole), [true, true, true, true]);
  assert.deepEqual([refused('QUOTE_MISMATCH'), refused('check_error', 'QUOTE_MISMATCH'), refused('RUN_SUPERSEDED'), refused(), { acceptance: 'accepted', errors: [{ code: 'check_error' }] }, null].map(uncheckedWhole), [false, false, false, false, false, false]);
});

test('a refusal is of the content where every error has a code for content and names a place in it; a lease, a source that is read again, a document of the environment and another run are none', () => {
  const refused = (...errors: Array<[code: string, path?: string]>) => refusedContent({ errors: errors.map(([code, path]) => ({ code, message: 'synthetic', ...(path === undefined ? {} : { path }) })) });
  for (const content of [['SUBMISSION_SCHEMA_VIOLATION', '/inputs/workbook'], ['SUBMISSION_SCHEMA_VIOLATION', '/inputs/subject'], ['case-compile.synthetic', '/inputs/plan_result/0'], ['QUOTE_MISMATCH', '/items/3/slots/plan/0/quotes/0/text'], ['CREDENTIAL_IN_UPLOAD', '/file_path'], ['SUBMISSION_SCHEMA_VIOLATION', '/parameters/scope']] as Array<[string, string]>) assert.equal(refused(content), true, content.join(' '));
  for (const around of [['LEASE_EXPIRED'], ['LEASE_UNAVAILABLE', '/inputs/subject'], ['SOURCE_RETRYABLE', '/inputs/subject'], ['SOURCE_READ_FAILED', '/inputs/workbook'], ['SUBMISSION_SCHEMA_VIOLATION', '/inputs/profile'], ['SUBMISSION_SCHEMA_VIOLATION', '/pack'], ['SUBMISSION_SCHEMA_VIOLATION'], ['RUN_SUPERSEDED', '/run']] as Array<[string, string?]>) assert.equal(refused(around), false, around.join(' '));
  assert.deepEqual([refused(['QUOTE_MISMATCH', '/items/0'], ['LEASE_EXPIRED']), refused(), refusedContent(null)], [false, false, false]);
});
