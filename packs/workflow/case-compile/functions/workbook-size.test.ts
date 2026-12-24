// A merge run asks the Hub for one object a case. While each of them held the workbook and all the plans, the Hub refused those of all 24 cases of a batch with 2.93 MB of plans (2026-12-23), and of 75 cases with 8 MB
// of plans 17 did not get through their check in the ten seconds of a process (2026-12-24). The run judges the workbook when it is opened, and the object of a case holds no plan but its own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { callPackFunction, osIsolationAvailable } from '../../../../hub/rules/api.ts';
import { CHECK_SANDBOX, RUN_SANDBOX } from '../../../../hub/runs/engine/deps.ts';
import { callOverInputs } from '../../../../hub/runs/engine/function-batches.ts';
import DISPATCH from '../policies/dispatch.json' with { type: 'json' };
import FORMAT from '../tables/workbook-format.json' with { type: 'json' };
import { largeMerge, type LargeMerge } from '../testing/large-merge.ts';
import { mindmapSubject } from '../testing/parsed-mindmap.ts';
import { generationFixture } from '../testing/workbook.ts';
import { coreModel } from '../testing/workbook-model.ts';
import dispatchPolicy from './dispatch-policy.ts';
import { generateWorkbook } from './generate.ts';
import { projectItems } from './project.ts';
import { workbookSubject } from './subject.ts';
import { AUTOID, CONTRACT_DOC, MANIFEST_DOC, PROFILE_DOC } from './test-support.ts';
import type { Outcome } from './text.ts';
import check from './workbook.ts';

const packDir = fileURLToPath(new URL('../', import.meta.url)), isolated = await osIsolationAvailable();
const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
const wire = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
/** The most the sandbox gives, in place of what the Hub gives: how fast a runner is says nothing about the pack. */
const TIME = { timeoutMs: 120_000 };

/** Every input through a function of the pack as the engine calls it: several to a child, eight children at a time. */
async function throughHub(run: LargeMerge, module: string, exportName: string, inputs: unknown[], limits = {}): Promise<unknown[]> {
  const options = () => ({ objects: run.objects });
  const answered = await callOverInputs({ target: { packDir, module, export: exportName }, inputs, limits, shared: options, alone: options });
  return answered.map((one) => { if (!one.ok) throw one.error; return one.result.output; });
}

// The plans of that batch, three times as much, and the cases of a whole compile in one workbook. The last two have about the most rows that the template of an executor has.
for (const [cases, planBytes] of [[DISPATCH.batch_items, 3_000_000], [DISPATCH.batch_items, 9_000_000], [75, 8_600_000]] as const) test(`the Hub opens the merge run of ${cases} cases with ${planBytes / 1e6} MB of plans, and builds and judges all ${cases} objects`, { skip: isolated ? false : 'no OS isolation on this machine (sandbox-exec, bubblewrap)' }, async () => {
  const run = largeMerge(cases, planBytes);
  assert.ok(run.planBytes > planBytes * 0.97, `${run.planBytes} bytes of plans`);
  const opened = (await callPackFunction({ packDir, module: 'functions/project.ts' }, run.start, { ...RUN_SANDBOX, ...TIME })).output as { groups: Array<{ workbook: unknown }> };
  assert.deepEqual(opened.groups[0]!.workbook, wire(run.group.workbook));
  const subjects = await throughHub(run, 'functions/subject.ts', 'workbookSubject', run.inputs), all = subjects.reduce<number>((sum, subject) => sum + bytesOf(subject), 0);
  assert.equal(subjects.length, cases); assert.ok(all < planBytes * 1.5, `the objects have ${all} bytes together, so they hold the plans more than once`);
  for (const [module, table] of [['functions/workbook.ts', null], ['functions/dispatch-policy.ts', DISPATCH]] as const) {
    const outcomes = await throughHub(run, module, 'default', subjects.map((subject) => ({ subject, table })), { ...CHECK_SANDBOX, ...TIME }) as Outcome[][];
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

test('every case of a run says what its workbook was judged to be when the run was opened, right or wrong', () => {
  const run = largeMerge(3, 30_000);
  type Slot = { slot: string; sha256?: string; model: any };
  type Given = { workbook: Slot; accepted: Array<Record<string, any>>; handedIn: Array<Record<string, any>> };
  const changes: Array<[string, RegExp, (given: Given) => void]> = [
    ['as it is', /逐行一致，重新生成的文件也一致/, () => {}],
    ['another file', /与重新生成的文件不一致/, ({ workbook }) => { workbook.sha256 = 'f'.repeat(64); }],
    ['a cell of another case', /执行行逐个回读后与槽位或原文字段不一致/, ({ workbook }) => { type Row = { cells: Array<{ reference: string; text: string }> }; const called = ({ cells }: Row) => cells.filter(({ reference, text }) => /^[EFG]/.test(reference) && text !== '').length === 3; (workbook.model.sheets[0].rows as Row[]).findLast(called)!.cells.find((cell) => cell.reference.startsWith('G'))!.text += '0'; }],
    ['another accepted plan of another case', /工作簿没有绑定当前完整槽位/, ({ accepted }) => { accepted[2]!.steps[0].args = ['widget health interval 61']; }],
    ['an accepted plan of another case that is not whole', /自动化用例不完整/, ({ accepted }) => { delete accepted[2]!.bucket; }],
    ['another plan handed in', /已受理版本不一致/, ({ handedIn }) => { for (const plan of handedIn) plan.steps.at(-1).args = ['2']; }],
  ];
  for (const [name, words, change] of changes) {
    const start = structuredClone(run.start) as { inputs: Slot[] }, slot = (id: string): Slot => start.inputs.find((one) => one.slot === id)!, inputs = structuredClone(run.inputs) as Array<Record<string, any>>;
    change({ workbook: slot('workbook'), accepted: slot('plan_result').model.body.partitions.accepted.map((row: any) => row.requirements[0].claims[0].statement.data), handedIn: inputs.map((input) => input.slots.plan[0].data) });
    const { workbook } = (projectItems(start) as { groups: Array<{ workbook: unknown }> }).groups[0]!;
    const outcomes = inputs.map((input) => {
      input.context.groups[0].workbook = workbook;
      const subject = wire(workbookSubject({ ...input, objects: run.objects })), [said, dispatched] = [check, dispatchPolicy].map((verify) => verify({ subject, objects: run.objects, table: DISPATCH }));
      assert.deepEqual(dispatched!.map(({ data: _parameters, ...outcome }) => outcome), said!.map(({ data: _facts, ...outcome }) => outcome), name);
      return said!;
    });
    for (const said of outcomes.slice(0, 2)) assert.match(said.map((outcome) => outcome.statement).join('\n'), words, name);
  }
});

test('one process that checks the cases of two runs tells each case of its own run', () => {
  const [one, other] = [largeMerge(2, 20_000), largeMerge(2, 24_000)] as const;
  const judge = (run: LargeMerge, k: number) => check({ subject: wire(workbookSubject({ ...run.inputs[k]!, objects: run.objects })), objects: run.objects })[0]!;
  const first = judge(one, 0), second = judge(one, 1), foreign = judge(other, 0), again = judge(one, 0);
  assert.deepEqual([first, second, foreign, again].map((outcome) => outcome.verdict), ['pass', 'pass', 'pass', 'pass']);
  assert.deepEqual([second.data, foreign.data!.sha256, again], [first.data, other.sha256, first]); assert.notEqual(other.sha256, one.sha256);
});
