import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalBytes, sha256Hex } from '../records/api.ts';
import { BOOKING_NEXT, readConditionFact, releaseMissingFacts, reportMissingFacts, statusDiagnostics } from './reasons.ts';
import { runnerNote } from './accepted.ts';
import type { RunJob } from './read-runs.ts';
import { releaseField } from './release-diagnostics.ts';

const jobId = 'a'.repeat(64), content = 'b'.repeat(64);
function job(extra: Record<string, unknown> = {}): RunJob {
  return { job: jobId, verification_run: 'synthetic-run', plan_run: 'synthetic-plan', verification_item: 'synthetic-item', items: ['synthetic-case'], sha256: content, boundary_refused: false, ended: 'done', status: { job: jobId, phase: 'complete', outcome: 'not_dispatched', frozen: false, events: 3, ...extra } };
}

test('member diagnostics preserve three distinct producer-authored missing facts without administrative details', () => {
  const facts = ['本次测试环境尚未登记基线', '认证所需的证据文件当前不可读取', '本次绑定清单的摘要与可取得原件不一致'];
  const answers = facts.map(fact => statusDiagnostics(job({ missing_fact: 'private administrator detail usr_synthetic', next_action: 'circle-hub executor update exe_synthetic', member_missing_facts: [{ fact, next_action: '联系管理员补齐该事实后重新检查本次环境' }] }), false));
  for (const [index, answer] of answers.entries()) {
    assert.equal(answer.missing_facts[0]?.fact, facts[index]);
    assert.doesNotMatch(JSON.stringify(answer), /usr_synthetic|exe_synthetic|circle-hub/);
  }
  assert.equal(new Set(answers.map(answer => answer.missing_facts[0].fact)).size, 3);
});

test('administrator diagnostics retain the actual corrective action while members do not receive it', () => {
  const source = job({ missing_fact: '缺基线（管理员详情）', next_action: 'circle-hub job baseline list', member_missing_facts: [{ fact: '本次环境缺少登记基线', next_action: '联系管理员登记基线后重新检查' }] });
  assert.equal(statusDiagnostics(source, true).missing_facts[0].next_action, 'circle-hub job baseline list');
  assert.doesNotMatch(JSON.stringify(statusDiagnostics(source, false)), /管理员详情|circle-hub/);
});

test('an unresolved send never becomes not_sent and has no blind retry action', () => {
  const source = job({ outcome: 'unknown', frozen: true, request_id: 'private-request', reason: 'private-host' }); source.ended = 'unknown';
  const note = runnerNote(source);
  assert.equal(note.outcome, 'unknown'); assert.equal(note.not_sent, undefined);
  assert.match(note.next_action!, /不要重新提交/);
  assert.doesNotMatch(JSON.stringify(note), /usr_private|private-request|private-host|circle-hub/);
});

test('a result reference alone never establishes a device verdict', async () => {
  const source = job({ outcome: 'effective', result: `src:${'c'.repeat(64)}` });
  const result = await reportMissingFacts({ objects: { get: async () => null } } as never, source, false);
  assert.equal(result.unresolved, undefined);
  assert.equal(runnerNote(source).unresolved, undefined);
});

test('integrity-checked projected unresolved preserves safe facts and never relays raw administrator prose', async () => {
  const report = { job: jobId, sha256: content, rows: [{ item: 'synthetic-case', verdict: 'inconc', missing_facts: ['owned'], missing_fact: 'usr_private secret-private', next_action: 'circle-hub executor update exe_private' }] };
  const bytes = canonicalBytes(report), source = job({ outcome: 'effective', result: `src:${sha256Hex(bytes)}` });
  const records = { objects: { get: async () => bytes } } as never;
  const member = await reportMissingFacts(records, source, false);
  assert.equal(member.unresolved, true); assert.match(member.missing_facts[0].fact, /归属/);
  assert.doesNotMatch(JSON.stringify(member), /usr_private|secret-private|exe_private|circle-hub/);
  assert.match((await reportMissingFacts(records, source, true)).missing_facts[0].next_action, /executor update/);
});

test('another job or corrupted projected bytes cannot supply a verdict', async () => {
  for (const wrongHash of [false, true]) {
    const bytes = canonicalBytes({ job: wrongHash ? jobId : 'd'.repeat(64), sha256: content, rows: [] });
    const source = job({ outcome: 'effective', result: `src:${wrongHash ? 'e'.repeat(64) : sha256Hex(bytes)}` });
    const result = await reportMissingFacts({ objects: { get: async () => bytes } } as never, source, false);
    assert.equal(result.unresolved, undefined); assert.deepEqual(result.missing_facts, []);
  }
});

test('unknown send evidence takes precedence over an older booking diagnosis',()=>{
  const source=job({outcome:'unknown',frozen:true,booking:{target:'synthetic-bed',coverage_complete:false,required_resources:2,missing_resources:2,declared_device_count:2}});
  source.ended='unknown';
  const note=statusDiagnostics(source,false);
  assert.match(note.next_action,/不要重新提交/);
  assert.doesNotMatch(note.next_action,/先预订|开始新的运行/);
});

test('member text omits internal phases and job digests while administrators retain diagnostics',()=>{
  const source=job({phase:'boundary_refused',error_code:'LEASE_UNAVAILABLE',booking:{target:'合成环境',coverage_complete:false,required_resources:2,missing_resources:2,declared_device_count:2},reason:'private resource key',member_missing_facts:[{fact:'测试环境 合成环境 缺少 2 项资源的预订',next_action:'先预订整个测试环境后重新核验'}]});
  source.boundary_refused=true;
  const member=runnerNote(source);
  assert.match(member.text,/^不存在：/);assert.match(member.text,/合成环境.*2 项/);
  assert.equal(member.text.includes(jobId),false);assert.doesNotMatch(member.text,/boundary_refused|private resource key|circle-hub/);
  const administrator=runnerNote(source,false,true);
  assert.ok(administrator.text.includes(jobId));assert.match(administrator.text,/boundary_refused|private resource key/);
});

test('the user sees the reason and action without the runtime fields or the precheck record id', () => {
  const source = job({ not_sent: true, result: 'src:' + content, failed_conditions: [{ pointer: '/runtime/example/source_sha256', operator: 'equals' }] });
  const member = runnerNote(source);
  assert.doesNotMatch(member.text, /src:|source_sha256|circle-hub|核验|派发|作业/);
  assert.match(member.text, /执行器/);
  assert.match(runnerNote(source, false, true).text, /src:/);
});

test('historical read-only condition facts keep the internal path and expected values private',()=>{
  const source=job({not_sent:true,failed_conditions:[{pointer:'/seats',operator:'at_least'}],missing_fact:'private expected values',next_action:'circle-hub job inspect private'});
  const member=runnerNote(source);
  assert.doesNotMatch(member.text,/\/seats/);assert.match(member.text,/请管理员/);
  assert.doesNotMatch(member.text,/private expected values|circle-hub|private/);
  const retried=runnerNote(source,true);
  assert.match(retried.text,/请管理员/);assert.match(retried.text,/这次重新提交 Hub 已再试/);
  assert.doesNotMatch(retried.text,/\/seats/);
});

test('SOURCE_UNAVAILABLE is not forced into a five-category diagnosis by an older failed condition',()=>{
  const source=job({error_code:'SOURCE_UNAVAILABLE',not_sent:true,failed_conditions:[{pointer:'/seats',operator:'at_least'}]});
  const note=runnerNote(source);
  assert.doesNotMatch(note.text,/^(暂时不可用|已被占用|无权限|参数无效|不存在)：/);
  assert.equal(note.error_code,'SOURCE_UNAVAILABLE');
  source.status.call_error_category='occupied';
  assert.doesNotMatch(runnerNote(source).text,/^已被占用：/,'unknown source admission cannot be overridden by an unrelated category');
});


test('the shared classification does not infer occupancy from LEASE_UNAVAILABLE alone',()=>{
  const source=job({error_code:'LEASE_UNAVAILABLE',member_missing_facts:[{fact:'没有可采用的租约事实',next_action:'请管理员只读检查'}]});
  assert.doesNotMatch(runnerNote(source).text,/^已被占用：/);
});

test('missing prerequisites and expired bookings use not_found while confirmed other-holder conflicts use occupied',()=>{
  const missing=job({error_code:'EFFECT_CONTENT_UNVERIFIED',member_missing_facts:[{fact:'这次运行缺少判断为正确的核验结果',next_action:'先完成核验'}]});
  assert.match(runnerNote(missing).text,/^不存在：.*缺少.*核验结果/);
  const expired=job({error_code:'LEASE_EXPIRED',member_missing_facts:[{fact:'原预订已经过期，缺少当前有效预订',next_action:'重新预订后核验'}]});
  assert.match(runnerNote(expired).text,/^不存在：.*过期/);
  const occupied=job({error_code:'LEASE_UNAVAILABLE',call_error_category:'occupied',member_missing_facts:[{fact:'测试环境由另一运行持有',next_action:'等该运行释放后原样重试'}]});
  assert.match(runnerNote(occupied).text,/^已被占用：.*另一运行持有/);
});

test('a member refused at a release check reads the next step of that check, not a call to the administrator',()=>{
  const identity={condition:'proof.executor_identity',label:'核验目标与清单等于执行器声明',satisfied:false,fields:[]};
  const unchecked={condition:'release.parameters.keys',label:'派发参数字段集合与核验事实一致',satisfied:null,fields:[]};
  const [mismatch,waiting]=releaseMissingFacts([identity,unchecked,{...identity,condition:'result.errors',label:'核验结果没有未消除错误',satisfied:true}]);
  assert.equal(mismatch.fact,'检查项目“核验目标与清单等于执行器声明”：本次核验的目标或清单摘要与当前执行器声明不一致');
  assert.match(mismatch.next_action,/^先确认预订的是哪个测试环境，用它对应的运行环境配置重新开始运行并重新核验/);
  assert.equal(waiting.fact,'检查项目“派发参数字段集合与核验事实一致”缺少前置事实，尚未检查');
  assert.match(waiting.next_action,/^请管理员补齐缺失事实/);
  const shown=statusDiagnostics(job({admin_release:[identity]}),false);
  assert.deepEqual(shown.missing_facts,[mismatch]);
  assert.doesNotMatch(JSON.stringify(shown),/联系管理员检查当前环境的清单绑定|circle-hub|脚本合并|脚本编写/);
});

test('a member refused because the executor names another version of the verification function is told which side is behind',()=>{
  const warrant=(expected:string,actual:string,plain=true)=>({condition:'proof.claims.warrant_id',label:'核验函数身份等于执行器指定身份',satisfied:false,fields:[releaseField('proof.claims.0.warrant.id',expected,actual,false,plain?{expected,actual}:undefined)]});
  const [behind]=releaseMissingFacts([warrant('synthetic-flow.sheet_verified@3.20.4','synthetic-flow.sheet_verified@3.26.8')]);
  assert.equal(behind.fact,'检查项目“核验函数身份等于执行器指定身份”：这次核验所用的工作流版本和执行器指定的不一致');
  assert.match(behind.next_action,/^请管理员把这个测试环境的执行器更新到这次核验所用的版本；更新后再发起测试执行，自动化用例不用改$/);
  const [stale]=releaseMissingFacts([warrant('synthetic-flow.sheet_verified@3.26.8','synthetic-flow.sheet_verified@3.20.4')]);
  assert.match(stale.next_action,/^重新开始运行并重新核验，再发起测试执行；重新开始后仍然这样被拒，请管理员检查这个测试环境的执行器指定的版本$/);
  const [other]=releaseMissingFacts([warrant('synthetic-flow.sheet_verified@3.26.8','private-source-marker@1',false)]);
  assert.equal(other.fact,'检查项目“核验函数身份等于执行器指定身份”尚未满足');
  assert.match(other.next_action,/^请管理员检查这个测试环境的执行器指定的核验函数/);
  assert.doesNotMatch(JSON.stringify([behind,stale,other]),/circle-hub|private-source-marker|exe_/);
});

test('a run without the whole booking is told to book it and start the run again, in one wording',()=>{
  const diagnosed=statusDiagnostics(job({booking:{target:'合成环境',coverage_complete:false,required_resources:2,missing_resources:2,declared_device_count:2}}),false);
  assert.equal(diagnosed.next_action,BOOKING_NEXT);
  assert.doesNotMatch(BOOKING_NEXT,/脚本合并|脚本编写/);
});

test('a precheck without a name of its own is told to a member by its place, and without what it read', () => {
  const told = (step: string) => statusDiagnostics({ job: 'j', ended: 'done', boundary_refused: false, status: { job: 'j', outcome: 'not_dispatched', frozen: false, failed_checks: [{ step, missing_fact: 'admin only', next_action: 'admin only' }] } } as unknown as Parameters<typeof statusDiagnostics>[0], false).missing_facts.map((row) => row.fact);
  assert.deepEqual(['precheck.0', 'precheck.12', 'precheck.execution', 'precheck.failure', 'other'].map((step) => told(step)[0]), ['测试执行前的第 1 项环境只读检查没有通过', '测试执行前的第 13 项环境只读检查没有通过', '执行器的运行状态没有读成，或与登记的不一致', '测试执行前的环境检查没有读成', '测试执行前的环境检查没有通过']);
  assert.ok(!JSON.stringify(told('precheck.0')).includes('admin only'));
});

test('a runner that was replaced without its registration is told as that, for each of the digests it states of itself', () => {
  for (const name of ['interface_sha256', 'source_sha256', 'version']) {
    const told = readConditionFact({ pointer: `/runtime/case_submit_cell/${name}`, operator: 'equals' });
    assert.match(told.fact, /执行器/);
    assert.doesNotMatch(told.fact + told.next_action, /runtime|sha256|circle-hub/);
    assert.match(told.next_action, /管理员/);
  }
  assert.doesNotMatch(readConditionFact({ pointer: '/seats/0/version', operator: 'equals' }).fact, /执行器|seats/);
});

test('a fact about state left on a device says so in a field, for a member and for an administrator', () => {
  const failed = (check: string) => ({ step: 'device_probe', seat: 'unit-a', check, missing_fact: check + ' admin only', next_action: 'admin only' });
  const source = job({ not_sent: true, failed_checks: [failed('version'), failed('residue-1')] });
  for (const check of ['version', 'interfaces', 'residue-1']) {
    const facts = statusDiagnostics(job({ not_sent: true, failed_checks: [failed(check), { ...failed(check), seat: 'unit-b' }] }), false).missing_facts;
    assert.deepEqual(facts.map(row => row.fact.includes('unit-a') ? 'a' : row.fact.includes('unit-b') ? 'b' : null), ['a', 'b']);
  }
  for (const admin of [false, true]) assert.deepEqual(statusDiagnostics(source, admin).missing_facts.map((row) => row.residue), [undefined, true]);
  assert.deepEqual(statusDiagnostics(job({ not_sent: true, failed_checks: [failed('interfaces')] }), false).missing_facts.map((row) => row.residue), [undefined]);
});
