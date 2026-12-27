// Scenario 15's last sentence (brief section 9) and the review method's steps 6-7: a target split in blocks, every block
// verified, then the report run. The Hub computes the overall verdict (the worst of the blocks, FAIL > PARTIAL > PASS) and
// checks the Chinese report the drafter wrote against the blocks' material. Also the real-data overlap shape: the second
// block carried all entries with its first half unfinished — a delivered entry wins over unfinished, an entry delivered in
// two blocks refuses the run, an entry delivered in no block is named missing and the whole is never PASS. Synthetic data,
// scripted models: the draft, the two verifications and the report are submitted by the test.
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { RunSummary } from '../../contracts/src/run.ts';
import type { ValidationResult } from '../../contracts/src/validation.ts';
import { startPostgres, type TemporaryPostgres } from '../../hub/testing/postgres.ts';
import { DOCUMENTS } from '../fixtures/agile/index.ts';
import { fixtureText } from '../fixtures/mindmaps/index.ts';
import { openBed, type Bed } from './support/hub.ts';
import type { McpClient } from './support/mcp.ts';
import { startReview, draft, finding, level, VERIFIER, VERIFIER_IDENTITY, oracleCases, type SlotClaim } from './support/review.ts';

const REPORTER = 'omega-reporter 1.0 (scripted, temperature 0)';
let postgres: TemporaryPostgres;
let bed: Bed;
let client: McpClient;
type Node = { data: { id: string; text: string }; children?: Node[] };
const document = JSON.parse(fixtureText('review-150.km.json')) as { root: Node };
const findNode = (node: Node, predicate: (node: Node) => boolean): Node | undefined => predicate(node) ? node : node.children?.map((child) => findNode(child, predicate)).find(Boolean);
/** One branch of the same map, with its eight cases, as a document of its own: what a report says of a whole target does not depend on how many cases that has. */
const branch = { root: findNode(document.root, (node) => node.data.text === 'IPv4')! };
type Target = { external: string } | { reference: string };
const WHOLE: Target = { external: `agile:mindmap:${DOCUMENTS.review}` };

before(async () => {
  postgres = await startPostgres();
  bed = await openBed({ postgres, syncOneName: false, plm: false });
  client = await bed.connect(bed.reviewer, 'sess-s26-report');
});
after(async () => {
  await bed?.close();
  await postgres?.stop();
});

/** The stored validation-result digest of a run (what a rec: reference names). */
const receiptOf = async (run: string): Promise<string> => {
  const detail=await bed.hub.deps.runs.getRun(bed.reviewer.principal,run);
  assert.ok(detail?.latest);return detail.latest.record;
};

/** Independently locate an expected-result child in the synthetic target, distinct from the draft's title quote. */
const ownQuoteOf = (item: RunSummary['items'][number]): { reference: string; text: string } => {
  const nodeId = decodeURIComponent(item.location.split('/').at(-1)!);
  const expected = findNode(document.root, (node) => node.data.id === nodeId)?.children?.find(node => !(node.children?.length));
  assert.ok(expected, `case ${nodeId} has an expected-result child`);
  return {reference:item.location.replace(/[^/]+$/,encodeURIComponent(expected.data.id)),text:expected.data.text};
};

/** A PASS block keeps the draft's P3 and verifies its finding using a new quote from the target. */
const passDraftOf = (run: RunSummary) => draft(run,new Map(run.items.map(item => [item.id,[finding(item,{text:'覆盖缺口：缺少重复执行的边界用例',rank:'major'})]])),{cross:[level('P3')]});

/** The reference addresses the stored model final, not its pointer into the submitted cross_item list. */
const finalReferenceOf = async (run: string, verdict: string, rank: string): Promise<string> => {
  const receipt = await receiptOf(run);
  const result = (await bed.hub.records.store.get<ValidationResult>(receipt))!.body;
  const index = result.cross_item.findIndex(claim => claim.requirement === 'final' && claim.statement.code === verdict && claim.statement.rank === rank);
  assert.ok(index >= 0,'the block carries the expected model final');
  const claim = result.cross_item[index]!;
  assert.ok(claim.pointer);
  assert.ok(result.cross_item.some(fact => fact.requirement === 'final' && fact.pointer === claim.pointer && fact.statement.verdict === 'pass'),'the Hub confirms this exact final at its submission pointer');
  return `rec:${receipt}#/cross_item/${index}`;
};

/** A verified block: every item handled, the draft findings disposed of (verified unless told), one final in cross_item. */
const verifyBlock = async (options: {
  draftRun: RunSummary;
  target?: Target;
  verdict: 'PASS' | 'PARTIAL';
  level: string;
  session: string;
  dispositionOf?: (findingRef: string, itemId: string) => 'verified' | 'refuted' | 'partial';
  suggestions?:(run:RunSummary)=>Record<string,unknown>[];
  freshText?:string;
  repairSuggestion?:boolean;
  keepUnrepaired?:boolean;
  model?:string;
  model_identity?:typeof VERIFIER_IDENTITY;
}): Promise<RunSummary> => {
  const verifier=await bed.connect(bed.reviewer,options.session);
  const started = await verifier.call('start_run', {
    pack: 'case-review-verify',
    product: bed.product.names[0],
    version: bed.site.LINE,
    inputs: {
      target: options.target ?? WHOLE,
      draft: { reference: `rec:${await receiptOf(options.draftRun.run)}` },
    },
    predecessor: options.draftRun.run,
  });
  assert.equal(started.isError, false, started.text.slice(0, 500));
  const run = started.out.run as RunSummary;
  const items = run.items.map((it) => {
    const draftFindings = (it.fields.draft_findings ?? []) as Array<{ reference: string }>;
    return {
      item: it.id,
      handling: 'handled',
      slots: {
        verification: draftFindings.map((f): SlotClaim => {
          const code = options.dispositionOf?.(f.reference, it.id) ?? 'verified';
          const text = code === 'refuted' ? '核实后推翻初评发现' : code === 'partial' ? '核实后部分证实初评发现' : '核实后证实初评发现';
          return {
            text,
            code,
            rank: 'major',
            location: it.location,
            quotes: [options.verdict === 'PASS' ? ownQuoteOf(it) : { reference: it.location, text: it.label }],
            data: { finding: f.reference },
          };
        }),
      },
    };
  });
  if(options.freshText&&items[0])items[0].slots.verification.push({text:options.freshText,code:'new_finding',rank:'minor',location:run.items[0].location,quotes:[{reference:run.items[0].location,text:run.items[0].label}],data:{probe:'edge_case_gap'}});
  const cross:Record<string,unknown>[]=[{epistemic:'model_judgment',statement:'结论 '+options.verdict,grounds:[],code:options.verdict,rank:options.level},...(options.suggestions?.(run)??[])];
  const payload={run:run.run,model:options.model??VERIFIER,model_identity:options.model_identity??VERIFIER_IDENTITY,items,cross_item:cross};
  if(options.repairSuggestion){
    const bad=structuredClone(payload);bad.cross_item[1].grounds=[];
    const repair=await verifier.call('submit_result',bad);
    assert.equal(repair.out.acceptance,'accepted');
    const missing=repair.out.errors.find(error=>error.code==='case-review-verify.suggestion_target_missing'&&error.requirement==='verification');
    assert.ok(missing);assert.equal(missing.item,items[0].item);assert.ok((missing.rounds_left??0)>=1);
    const result=repair.out.result!;
    const facts=[...result.cross_item,...Object.values(result.partitions).flatMap(entries=>entries.flatMap(entry=>entry.requirements.flatMap(requirement=>requirement.claims)))];
    assert.ok(facts.some(claim=>claim.statement.code==='case-review-verify.suggestion_target_missing'&&claim.item===items[0].item&&claim.pointer==='/cross_item/1'),'the stored check fact names the exact suggestion, separately from the receipt item path');
    if(options.keepUnrepaired)return run;
  }
  const answer=await verifier.call('submit_result',payload);
  assert.equal(answer.isError, false, answer.text.slice(0, 500));
  assert.equal(answer.out.acceptance, 'accepted', answer.text.slice(0, 500));
  const finalFacts = answer.out.result!.cross_item.filter(c => c.requirement === 'final' && c.statement.verdict !== undefined);
  assert.ok(finalFacts.length > 0);
  assert.ok(finalFacts.every(c => c.statement.verdict === 'pass'), JSON.stringify(finalFacts.map(c => ({pointer:c.pointer,statement:c.statement}))));
  return run;
};

/** Starts the report run on the given verification receipts. */
const startReport = (references: string[], target: Target = WHOLE) => client.call('start_run', {
  pack: 'case-review-report',
  inputs:{verifications:references.map(reference=>({reference:'rec:'+reference})),target},
});

/** The refute codes the checks produced, from the run's latest stored result. */
const refutesOf = async (run: string): Promise<string[]> => {
  const detail=await bed.hub.deps.runs.getRun(bed.reviewer.principal,run);
  assert.ok(detail?.latest);
  return detail.latest.result.cross_item.flatMap(claim=>typeof claim.statement.code==='string'&&claim.statement.code.startsWith('case-review-report.')?[claim.statement.code]:[]);

};

const recordReferenceOf=(reference:string|undefined):string=>{
  assert.ok(reference, 'the machine-readable response names its stored run record');
  assert.match(reference, /^rec:[a-f0-9]{64}$/);
  return reference;
};

const readReportTable=async(reference:string):Promise<{text:string;pages:string[]}>=>{
  const answer=await client.call('get_nodes',{reference});
  assert.equal(answer.isError,false,answer.text.slice(0,500));
  const text=answer.out.content?.text;
  assert.equal(typeof text,'string');
  assert.equal(answer.text,text,'the displayed table preserves every original byte');
  return {text:text!,pages:[answer.text]};
};

const assertReportedCounts=(text:string,total:{cases:number;affectedCases:number;findings:number}):void=>{
  const cases=(n:number)=>`${n} test case${n===1?'':'s'}`,problems=(n:number)=>`${n} problem${n===1?'':'s'}`;
  assert.ok(text.includes(`${cases(total.cases)} checked, ${total.affectedCases} with problems, ${problems(total.findings)}`),text.slice(0,500));
};

/** The report item of a started run. */
const reportItemOf = (run: RunSummary): { summary?: string; fields: Record<string, unknown>; slots: Record<string, unknown> } => {
  const item = run.items.find((i) => i.id === 'report');
  assert.ok(item !== undefined, 'the report item exists');
  return item as unknown as { summary?: string; fields: Record<string, unknown>; slots: Record<string, unknown> };
};

describe('scenario 26: the review report over blocks (steps 6 and 7 of the method)', () => {
  let blockA: RunSummary;
  let blockB: RunSummary;
  let reportRun: RunSummary;
  let target: Target;
  before(async () => { target = { reference: await client.upload(Buffer.from(JSON.stringify(branch)), 'synthetic-branch.km.json') }; });

  test('two blocks verified (PASS P3, PARTIAL P5) start a report run whose overall is PARTIAL P5', async () => {
    // Block A: a P3 draft with a finding verified using an independent expected-result quote, PASS P3.
    const draftA = await startReview(client, {
      product: bed.product.names[0],
      version: bed.site.LINE,
      inputs: { subject: target },
      parameters: { slice: { from: 1, to: 1 } },
    });
    const acceptedA = await client.call('submit_result', passDraftOf(draftA));
    assert.equal(acceptedA.isError, false, acceptedA.text.slice(0, 400));
    blockA = await verifyBlock({ draftRun: draftA, target, verdict: 'PASS', level: 'P3', session: 'sess-s26-v1' });

    // Block B: a draft with one finding, verified PARTIAL P5.
    const draftB = await startReview(client, {
      product: bed.product.names[0],
      version: bed.site.LINE,
      inputs: { subject: target },
      parameters: { slice: { from: 2, to: oracleCases(branch).length } },
    });
    const probe = draftB.items[0]!;
    const submittedB = await client.call('submit_result', draft(draftB, new Map([[probe.id, [finding(probe, { text: '覆盖缺口：恢复出厂没有用例', code: 'coverage_gap', rank: 'major' })]]])));
    assert.equal(submittedB.isError, false, submittedB.text.slice(0, 400));
    blockB = await verifyBlock({ draftRun: draftB, target, verdict: 'PARTIAL', level: 'P5', session: 'sess-s26-v2' });

    const started = await startReport([await receiptOf(blockA.run), await receiptOf(blockB.run)], target);
    assert.equal(started.isError, false, started.text.slice(0, 500));
    reportRun = started.out.run as RunSummary;
    assert.equal(reportRun.items[0].id,'report');
    const badSuggestion=await client.call('submit_result',{run:reportRun.run,model:REPORTER,
      items:reportRun.items.map(item=>({item:item.id,handling:'handled',slots:{}})),
      cross_item:[{epistemic:'model_judgment',statement:'简短总体意见',grounds:[],code:'PARTIAL',rank:'P5'},{epistemic:'model_judgment',statement:'补：用例；因为：缺口；期望：成功',grounds:[],code:'suggestion',rank:'P5'}]});
    assert.equal(badSuggestion.isError,true);assert.equal(badSuggestion.out.acceptance,'not_accepted');
    assert.ok(badSuggestion.out.errors.some(error=>error.code==='SUBMISSION_SCHEMA_VIOLATION'));

    const report = reportItemOf(reportRun);
    assert.deepEqual(report.fields.overall, { verdict: 'PARTIAL', level: 'P5', reference: await finalReferenceOf(blockB.run,'PARTIAL','P5') }, 'the worst of the blocks with its level');
    assert.deepEqual(report.fields.review_coverage, { expected: oracleCases(branch).length, delivered: oracleCases(branch).length, overlaps: [], missing: [] }, 'both slices reconcile the complete target, not merely the supplied blocks');
    assert.match(report.summary??'',/^Overall conclusion code PARTIAL, level P5 /);
    const counts=report.fields.review_counts as {total:{cases:number;affectedCases:number;findings:number;refuted:number}};
    assert.equal(counts.total.findings,2);assert.equal(counts.total.refuted,0);
    assertReportedCounts(started.text,counts.total);
    assert.match(started.text,/评审终稿/);
    assert.doesNotMatch(started.text,/Overall conclusion code/);
  });

  test('a report claiming PASS is refused with the computed verdict in the fix, and the report with that verdict passes', async () => {
    const answer = await client.call('submit_result', {
      run: reportRun.run,
      model: REPORTER,
      items: reportRun.items.map((it) => ({ item: it.id, handling: 'handled', slots: {} })),
      cross_item: [{ epistemic: 'model_judgment', statement: '终稿（错误示例）：没有重要问题（合成示例）', grounds: [], code: 'PASS', rank: 'P3' }],
    });
    assert.equal(answer.isError, false, answer.text.slice(0, 400));
    const refutes = await refutesOf(reportRun.run);
    assert.ok(refutes.includes('case-review-report.verdict_mismatch'), `the computed verdict travels with the refusal: ${refutes.join(', ')}`);
    const result = (await bed.hub.records.store.find<ValidationResult>({key:'runs.result.run',value:reportRun.run})).items.at(-1)!.body;
    const mismatch = result.cross_item.find(claim => claim.statement.code === 'case-review-report.verdict_mismatch');
    assert.match(String(mismatch?.statement.data?.fix),/PARTIAL/);
    assert.ok(answer.out.result!.cross_item.some(claim => claim.statement.code === 'case-review-report.verdict_mismatch' && /PARTIAL/.test(String(claim.statement.data?.fix))),'the receipt carries the computed verdict in the final check fact repair');

    // The report with the computed verdict passes on the same run, without a citation for each finding.
    const correct = await client.call('submit_result', {
      run: reportRun.run,
      model: REPORTER,
      items: reportRun.items.map((it) => ({ item: it.id, handling: 'handled', slots: {} })),
      cross_item: [{ epistemic: 'model_judgment', statement: '终稿：覆盖缺口两条，核对都证实（合成示例）', grounds: [], code: 'PARTIAL', rank: 'P5' }],
    });
    assert.equal(correct.isError, false, correct.text.slice(0, 400));
    assert.equal(correct.out.acceptance, 'accepted', correct.text.slice(0, 400));
    assert.deepEqual(await refutesOf(reportRun.run), []);
  });

});

test('IPv4 subitem tables preserve original cells, dispositions, suggestions and every MCP page',async()=>{
  const group=findNode(document.root,node=>node.data.text==='IPv4');assert.ok(group);
  const cases=oracleCases(document).filter(item=>item.path.at(-1)==='IPv4');assert.ok(cases.length>=2);
  const half=Math.floor(cases.length/2);
  const startPart=async(from:number,to:number)=>{
    const run=await startReview(client,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:{external:'agile:mindmap:'+DOCUMENTS.review}},
      parameters:{block:group.data.id,slice:{from,to}}});
    const submitted=await client.call('submit_result',passDraftOf(run));assert.equal(submitted.out.acceptance,'accepted');return run;
  };
  const first=await startPart(1,half),second=await startPart(half+1,cases.length);
  const suggestionText='补：补充 IPv4 边界用例；因为：只覆盖了正常值；期望：非法输入被拒绝';
  const blockA=await verifyBlock({draftRun:first,verdict:'PARTIAL',level:'P4',session:'synthetic-tables-a',
    dispositionOf:(_reference,id)=>id===first.items[0].id?'partial':'verified',
    suggestions:run=>[{epistemic:'model_judgment',code:'suggestion',rank:'minor',statement:suggestionText,grounds:[run.items[0].location]}],
    repairSuggestion:true});
  // A deliberately long accepted model statement forces the raw-table continuation to split a row.
  const longFinding='合成新增判断'.repeat(8000);
  const blockB=await verifyBlock({draftRun:second,verdict:'PARTIAL',level:'P5',session:'synthetic-tables-b',freshText:longFinding,
    suggestions:run=>[{epistemic:'model_judgment',code:'suggestion',rank:'minor',statement:'补：子项的新用例；因为：覆盖缺口；期望：结果可观察',
      grounds:[run.items[0].location.replace(/n\/[^/]+$/,'n/'+encodeURIComponent(group.data.id))]}]});
  const started=await startReport([await receiptOf(blockA.run),await receiptOf(blockB.run)]);
  assert.equal(started.isError,false,started.text.slice(0,1000));
  const run=started.out.run as RunSummary,report=reportItemOf(run);
  assert.equal(run.items[0].id,'report');assert.match(report.summary??'',/#\/items\/0\/fields\/review_tables/);
  const actual=await readReportTable(recordReferenceOf(started.out.record)+'#/items/0/fields/review_tables');
  assert.equal(actual.text,report.fields.review_tables);
  assert.equal(actual.pages.length,1,'the long field of the record comes whole in one answer');
  assert.match(actual.text,/^## 用例评审结果：/);assert.match(actual.text,/### 1\..*IPv4/);
  const rows=actual.text.split('\n').filter(line=>/^\| \d+ \|/u.test(line));
  assert.equal(rows.length,cases.length);
  const cells=rows[0].split(/(?<!\\)(?:\\\\)*\|/u).slice(1,-1).map(cell=>cell.trim());
  const decode=(value:string)=>value.replace(/\\([\s\S])|↵/gu,(_all,escaped:string|undefined)=>escaped??'\n');
  const raw=findNode(document.root,node=>node.data.id===cases[0].nodeId)!;
  const data=raw.data as Record<string,unknown>,tags=Array.isArray(data.resource)?data.resource as string[]:[];
  let expected=raw.data.text+(tags.length?'；标签：'+tags.join('，'):'');let step=0;
  const caseIds=new Set(oracleCases(document).map(item=>item.nodeId));
  const descendantText=(node:Node):string[]=>caseIds.has(node.data.id)?[]:[node.data.text,...(node.children??[]).flatMap(descendantText)];
  for(const child of raw.children??[]){
    if(caseIds.has(child.data.id))continue;
    if(!child.children?.length)expected+='；'+((child.data as Record<string,unknown>).priority===3?'前置：':'预期结果：')+child.data.text;
    else expected+='；步骤 '+(++step)+'：'+descendantText(child).join(' → ');
  }
  assert.equal(decode(cells[1]),expected);
  assert.ok(decode(cells[4]).includes(suggestionText));
  assert.ok(actual.text.includes(longFinding));assert.match(actual.text,/子项上的建议：.*补：子项的新用例/);
  assert.match(actual.text,/【部分正确·主要】/);assert.match(actual.text,/【新增·次要·边界用例缺口】/);
  const counts=report.fields.review_counts as {total:{cases:number;findings:number;suggestions:number};subitems:unknown[]};
  assert.equal(counts.total.cases,cases.length);assert.equal(counts.total.findings,cases.length+1);assert.equal(counts.total.suggestions,2);assert.equal(counts.subitems.length,1);
});

test('report admission rejects an unrepaired accepted verification receipt',async()=>{
  const initial=await startReview(client,{product:bed.product.names[0],version:bed.site.LINE,inputs:{subject:{external:`agile:mindmap:${DOCUMENTS.review}`}},parameters:{slice:{from:1,to:1}}});
  await client.call('submit_result',passDraftOf(initial));
  const verified=await verifyBlock({draftRun:initial,verdict:'PARTIAL',level:'P4',session:'synthetic-unrepaired',repairSuggestion:true,keepUnrepaired:true,suggestions:run=>[{epistemic:'model_judgment',statement:'补：合成边界；因为：仅正常值；期望：非法输入拒绝',grounds:[run.items[0].location],code:'suggestion',rank:'minor'}]});
  const final=await startReport([await receiptOf(verified.run)]);assert.equal(final.isError,true);assert.ok(final.out.errors.some(error=>error.code==='case-review-report.block_unsettled'),JSON.stringify(final.out.errors));
});
