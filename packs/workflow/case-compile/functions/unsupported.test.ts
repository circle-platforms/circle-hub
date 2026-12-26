import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ATTRIBUTION } from './generated/vocabulary.ts';
import type { CaseNote } from './generated/skills/failure-attribution/attribution/index.ts';
import { hostDevices, sessionSyntaxRejected } from './session-rejections.ts';
import { confirmedUnsupported, markedUnsupported, saysUnsupported, shownUnsupported, statedUnsupported, unsupportedRows, type UnsupportedCase } from './unsupported.ts';

// A case the specification says is unsupported (the owner's answer of 2026-12-20, item 8). The mark is a field of the recomposition record,
// the confirmation is made of the row's verdict, the registered cause of the failure analysis and its evidence: nothing here reads the
// words of a sentence written for a reader.

const row = { missing: 'the specification says: the widget does not support interval', next_action: 'author as usual', audience: 'writer', due: 'before authoring' };
const cited = { ...row, specification_unsupported: true, source_ref: 'src:' + 'a'.repeat(64), quote: 'the widget does not support interval' };
const marked = { open_issues: [cited] };
const REFUSAL = 'APV(config)#widget health interval 10\nsynthetic device says the interval is not available here\nAPV(config)#';
const note = (over: Partial<CaseNote> = {}): CaseNote => ({ judged: 'j', remedy: 'r', attribution: 'target_side', evidence: 'synthetic device says the interval is not available here', ...over });
const base = (over: Partial<UnsupportedCase> = {}): UnsupportedCase => ({ record: marked, verdict: 'fail', ran: true, note: note(), deviceTexts: [REFUSAL], ...over });

test('the mark is the registered field of an open_issues row with the place it cites, and nothing else', () => {
  assert.equal(markedUnsupported(marked), true);
  assert.equal(unsupportedRows(marked).length, 1);
  for (const unmarked of [
    { open_issues: [row] },
    { open_issues: [{ ...cited, specification_unsupported: false }] },
    { open_issues: [{ ...cited, specification_unsupported: 'true' }] },
    // Without the place nothing compared it with the specification: of seven such marks in one compile three were wrong.
    { open_issues: [{ ...row, specification_unsupported: true }] }, { open_issues: [{ ...cited, quote: undefined }] }, { open_issues: [{ ...cited, source_ref: ' ' }] },
    { open_issues: [{ ...row, missing: 'the specification states that the function is unsupported' }] },
    { open_issues: [] }, { open_issues: 'specification_unsupported' }, {}, null, undefined, 'specification_unsupported',
  ]) assert.equal(markedUnsupported(unmarked), false, JSON.stringify(unmarked));
  assert.equal(markedUnsupported({ open_issues: [row, cited] }), true, 'one marked row among others');
});

test('what the marked rows say is kept for a report, once each, whatever its words', () => {
  assert.equal(statedUnsupported(marked), row.missing);
  assert.equal(statedUnsupported({ open_issues: [cited, cited, { ...cited, missing: 'another' }, { ...row, missing: 'unmarked' }] }), row.missing + '；another');
  assert.equal(statedUnsupported({ open_issues: [{ ...cited, missing: undefined }] }), '');
  assert.equal(statedUnsupported(null), '');
});

test('the device confirms what the specification says when the case ran and failed and the analysis attributes it to the target with evidence of the device output', () => {
  assert.equal(confirmedUnsupported(base()), true);
  assert.equal(confirmedUnsupported(base({ note: note({ author_conflict: { author: 'a', manual: 'm', reference: `src:${'d'.repeat(64)}` } }) })), true, 'a conflict with the specification says what the record says');
});

test('a host traceback does not overrule the device sessions that establish the refusal', () => {
  const traceback = 'host# python3 probe.py\n  File "probe.py", line 1\n    misspelled source\n    ^\nSyntaxError: invalid syntax';
  const profile = Buffer.from(JSON.stringify({ hosts: [{ device: 'host' }] }));
  const hosts = hostDevices(profile);
  const sessions = [{ name: 'host.txt', text: traceback }, { name: 'device.txt', text: REFUSAL }];
  const syntaxRejected = sessionSyntaxRejected(sessions, hosts);
  assert.equal(syntaxRejected, false);
  const deviceTexts = sessions.map(s => s.text);
  assert.equal(confirmedUnsupported(base({ deviceTexts, syntaxRejected })), true);
  assert.equal(confirmedUnsupported(base({ deviceTexts })), false, 'older callers retain the text check');
  const rejected = sessionSyntaxRejected([...sessions, { name: 'other-device.txt', text: 'device#widget health intervall 10\n                  ^' }], hosts);
  assert.equal(confirmedUnsupported(base({ deviceTexts, syntaxRejected: rejected })), false);
});

test('each registered condition is needed', () => {
  const refused: Array<[string, Partial<UnsupportedCase>]> = [
    ['the record carries no mark', { record: { open_issues: [row] } }],
    ['the case did not run on a device', { ran: false }],
    ...['pass', 'inconc', 'none', 'error', 'unknown'].map((verdict): [string, Partial<UnsupportedCase>] => ['the verdict is ' + verdict, { verdict }]),
    ['a command was refused with a caret', { deviceTexts: ['APV(config)#widget health intervall 10\n                    ^\n' + REFUSAL] }],
    ['no analysis of the round', { note: undefined }],
    ['the analysis was not handed back', { note: note({ absent: true }) }],
    ...ATTRIBUTION.filter((code) => code !== 'target_side').map((code): [string, Partial<UnsupportedCase>] => ['the analysis attributes it to ' + code, { note: note({ attribution: code }) }]),
    ['the analysis names no cause', { note: note({ attribution: undefined }) }],
    ['the analysis proposes a defect candidate', { note: note({ defect_candidate: { repro: 'r', expected: 'e', actual: 'a' } }) }],
    ['the analysis names an author conflict', { note: note({ author_conflict: { author: 'a', manual: 'm', reference: 'tree:x' } }) }],
    ['the analysis cites no evidence', { note: note({ evidence: undefined }) }],
    ['the evidence is empty', { note: note({ evidence: '' }) }],
    ['the evidence is not in the device output', { note: note({ evidence: 'synthetic device says the interval is available here' }) }],
    ['there is no device output', { deviceTexts: [] }],
  ];
  for (const [why, over] of refused) assert.equal(confirmedUnsupported(base(over)), false, why);
});

test('what the analysis and the device say in words decides nothing beyond the evidence being there', () => {
  // the judged, cause and remedy sentences of the analysis, and the words of the device reply, are free: only the registered fields count
  for (const words of ['the function is not supported', 'the function is supported and works', '', '设备明确拒绝', '设备没有拒绝']) {
    assert.equal(confirmedUnsupported(base({ note: note({ judged: words || 'x', cause: words || 'x', remedy: words || 'x' }) })), true, words);
  }
  for (const reply of ['not supported', 'ok, done', 'interval 10 applied']) {
    assert.equal(confirmedUnsupported(base({ note: note({ evidence: reply }), deviceTexts: ['APV(config)#widget health interval 10\n' + reply + '\nAPV(config)#'] })), true, reply);
  }
});

test('an analysis shows a case unsupported by a line of the manual and one of the device that both say so, where it does not lay the failure on the plan', () => {
  const author_conflict = { author: '配置合成间隔 61', manual: '目前，该命令不支持大于 60 的间隔。', reference: 'tree:x' }, evidence = 'Intervals over 60 are not supported.', shown = (over: Partial<CaseNote>) => shownUnsupported(note({ author_conflict, evidence, ...over }));
  for (const attribution of ATTRIBUTION) assert.equal(shown({ attribution }), attribution === 'author_input' || attribution === 'target_side', attribution);
  assert.equal(shown({ attribution: undefined }), false);
  for (const [why, over] of [
    ['the manual gives a range', { author_conflict: { ...author_conflict, manual: '间隔只可取 1 到 60' } }], ['the device says something else', { evidence: 'Interval out of range.' }],
    ['no line of the manual', { author_conflict: undefined }], ['no output of the device', { evidence: undefined }], ['a defect of the device is proposed', { defect_candidate: { repro: 'r', expected: 'e', actual: 'a' } }],
  ] as Array<[string, Partial<CaseNote>]>) assert.equal(shown({ attribution: 'target_side', ...over }), false, why);
  assert.equal(shownUnsupported(undefined), false);
});

test('a line that says something is not supported is told by its words', () => {
  assert.deepEqual(['当前行为不支持自定义间隔', '不 支持分区，但可以查看', 'Intervals are not supported', 'The widget doesn’t support intervals', 'unsupported in this release'].map(saysUnsupported), [true, true, true, true, true]);
  assert.deepEqual(['支持自定义间隔', '超过上限后，不报错', 'supports intervals from 1 to 60'].map(saysUnsupported), [false, false, false]);
});
