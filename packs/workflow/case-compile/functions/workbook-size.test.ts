// A merge run asks the Hub for one object a case, and what the cases share stands in each of them. The Hub refuses an object of more than 8 MiB: on 2026-12-23 it
// refused those of all 24 cases of a batch with 2.93 MB of plans, and no case was judged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_LIMITS, osIsolationAvailable } from '../../../../hub/rules/api.ts';
import { CHECK_SANDBOX } from '../../../../hub/runs/engine/deps.ts';
import { callOverInputs } from '../../../../hub/runs/engine/function-batches.ts';
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { largeMerge, type LargeMerge } from '../testing/large-merge.ts';
import { mindmapSubject } from '../testing/parsed-mindmap.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel } from '../testing/workbook-model.ts';
import dispatchPolicy from './dispatch-policy.ts';
import { generateWorkbook } from './generate.ts';
import { packed, unpacked } from './packed.ts';
import { projectItems } from './project.ts';
import { workbookSubject } from './subject.ts';
import { AUTOID, CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from './test-support.ts';
import type { Outcome } from './text.ts';
import check from './workbook.ts';

const packDir = fileURLToPath(new URL('../', import.meta.url)), isolated = await osIsolationAvailable();
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Every input through a function of the pack as the engine calls it: several to a child, eight children at a time. */
async function throughHub(run: LargeMerge, module: string, exportName: string, inputs: unknown[], limits = {}): Promise<unknown[]> {
  const options = () => ({ objects: run.objects });
  const answered = await callOverInputs({ target: { packDir, module, export: exportName }, inputs, limits, shared: options, alone: options });
  return answered.map((one) => { if (!one.ok) throw one.error; return one.result.output; });
}

// The plans of that batch, and three times as much, which is also about the most rows the template of an executor has.
for (const planBytes of [3_000_000, 9_000_000]) test(`the Hub builds and judges all 24 objects of a batch with ${planBytes / 1e6} MB of plans`, { skip: isolated ? false : 'no OS isolation on this machine (sandbox-exec, bubblewrap)' }, async () => {
  const run = largeMerge(DISPATCH.max_items, planBytes);
  assert.ok(run.planBytes > planBytes * 0.97, `${run.planBytes} bytes of plans`);
  const subjects = await throughHub(run, 'functions/subject.ts', 'workbookSubject', run.inputs), largest = Math.max(...subjects.map(bytesOf));
  assert.equal(subjects.length, 24); assert.ok(largest * 2 < DEFAULT_LIMITS.outputBytes, `the largest object has ${largest} bytes`);
  // Two minutes, the most the sandbox gives, stand for the ten seconds of the Hub: how fast a runner is says nothing about the pack.
  for (const [module, table, cases] of [['functions/workbook.ts', null, 24], ['functions/dispatch-policy.ts', DISPATCH, 2]] as const) {
    const outcomes = await throughHub(run, module, 'default', subjects.slice(0, cases).map((subject) => ({ subject, table })), { ...CHECK_SANDBOX, timeoutMs: 120_000 }) as Outcome[][];
    assert.equal(outcomes.length, cases);
    for (const [k, [outcome, ...more]] of outcomes.entries()) {
      assert.deepEqual([outcome!.verdict, outcome!.item, more.length], ['pass', (run.inputs[k]!.item as { id: string }).id, 0], outcome!.statement);
      assert.equal(outcome!.data!.sha256, run.sha256); assert.deepEqual(outcome!.data!.autoids, run.recipes.map((recipe) => recipe.fields.autoid));
    }
  }
});

test('a workbook too large for the object of a case is refused at the start of the run, with its size and what fits', () => {
  const input = generationFixture(), subject = mindmapSubject([{ id: 'case-1', autoid: AUTOID, title: '合成用例', step: '配置健康检查间隔', expect: '健康检查间隔设置成功' }]);
  let state = 5; const letters = () => Array.from({ length: 30_000 }, () => ((state = Math.imul(state ^ state >>> 15, 2246822519) + 1013904223 >>> 0) % 36).toString(36)).join('');
  const start = (rows: number) => {
    const model = coreModel(generateWorkbook(input)); for (const row of model.sheets[0]!.rows.slice(-rows)) row.cells = [{ reference: `G${row.number}`, type: 'inlineStr', text: letters() + letters() + letters() + letters(), formula: false, style: null }];
    return projectItems({ inputs: [{ slot: 'subject', ...subject }, { slot: 'contract', model: CONTRACT_DOC }, { slot: 'inventory', model: MANIFEST_DOC }, { slot: 'profile', model: PROFILE_DOC }, { slot: 'workbook', parser: 'xlsx@1', sha256: 'b'.repeat(64), model }], parameters: { autoid: AUTOID, plan_run: input.plan_run }, context: { build: input.build } }) as { error?: { code: string; message: string; pointer?: string }; groups?: Array<{ workbook: { sha256: string } }> };
  };
  assert.equal(start(10).groups?.[0]!.workbook.sha256, 'b'.repeat(64));
  const refused = start(70).error!, sizes = /压缩后有 (\d+) 字节，超过检查一条用例时能带的 (\d+) 字节/.exec(refused.message)!;
  assert.deepEqual([refused.code, refused.pointer], ['case-compile.workbook_input', '/inputs/workbook']);
  assert.equal(Number(sizes[2]), FORMAT.max_contents_bytes); assert.ok(Number(sizes[1]) > FORMAT.max_contents_bytes);
});

test('an object that carries the workbook packed is judged as one that carries it plainly, right or wrong', () => {
  const run = largeMerge(3, 30_000), given = run.inputs.map((input) => wire(workbookSubject({ ...input, objects: run.objects })) as Record<string, any>);
  type Contents = { model: { sheets: Array<{ rows: Array<{ cells: Array<{ reference: string; text: string }> }> }> }; plan_set: Array<Record<string, any>> };
  const changes: Array<[string, RegExp, (contents: Contents, subject: Record<string, any>) => void]> = [
    ['as it is', /逐行一致，重新生成的文件也一致/, () => {}],
    ['another file', /与重新生成的文件不一致/, (_contents, subject) => { subject.workbook.sha256 = 'f'.repeat(64); }],
    ['a cell of another case', /执行行逐个回读后与槽位或原文字段不一致/, (contents) => { contents.model.sheets[0]!.rows.at(-3)!.cells.find((cell) => cell.reference.startsWith('G'))!.text += '0'; }],
    ['a frozen plan of another case', /工作簿没有绑定当前完整槽位/, (contents) => { contents.plan_set[2]!.plan.steps[0].args = ['widget health interval 61']; }],
    ['a frozen plan that is not whole', /自动化用例不完整/, (contents) => { delete contents.plan_set[2]!.plan.bucket; }],
    ['a case that is not in the set', /已受理版本不一致/, (contents) => { contents.plan_set[0]!.item = 'another'; }],
    ['another plan handed in', /已受理版本不一致/, (_contents, subject) => { subject.data.steps.at(-1).args = ['2']; }],
  ];
  for (const [name, words, change] of changes) for (const verify of [check, dispatchPolicy]) {
    const outcomes = given.map((subject) => {
      const contents = unpacked(subject.workbook.contents) as Contents, changed = structuredClone(subject); change(contents, changed);
      const apart = { ...changed, workbook: { model: contents.model, sha256: changed.workbook.sha256 }, plan_set: contents.plan_set }, together = { ...changed, workbook: { ...changed.workbook, contents: packed(contents) } };
      const plain = verify({ subject: apart, objects: run.objects, table: DISPATCH }), carried = verify({ subject: together, objects: run.objects, table: DISPATCH });
      assert.deepEqual(wire(carried), wire(plain), name); return carried;
    });
    assert.match(outcomes[0]!.map((outcome) => outcome.statement).join('\n'), words, name);
  }
});

test('one process reads and makes a workbook once for the cases it judges, and takes nothing over from another run', () => {
  const [one, other] = [largeMerge(2, 20_000), largeMerge(2, 24_000)] as const;
  const judge = (run: LargeMerge, k: number) => check({ subject: wire(workbookSubject({ ...run.inputs[k]!, objects: run.objects })), objects: run.objects })[0]!;
  const first = judge(one, 0), second = judge(one, 1), foreign = judge(other, 0), again = judge(one, 0);
  assert.deepEqual([first, second, foreign, again].map((outcome) => outcome.verdict), ['pass', 'pass', 'pass', 'pass']);
  assert.equal(second.data!.autoids, first.data!.autoids, 'the second case has the reading of the first');
  assert.equal(foreign.data!.sha256, other.sha256); assert.notEqual(foreign.data!.sha256, first.data!.sha256);
  assert.deepEqual(again, first); assert.notEqual(again.data!.autoids, first.data!.autoids, 'after another run it is read again');
});
