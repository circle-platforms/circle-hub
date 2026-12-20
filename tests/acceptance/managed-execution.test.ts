import { Projection, exportedJobRow } from '../../hub/runs/engine/dispatch-results.ts';
import { assemble, deliveryEvidence, failed } from '../../packs/workflow/case-compile/functions/delivery.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '../../hub/records/api.ts';
import { setup } from '../../hub/dispatch/testing/context.ts';
import { probesWithResidue } from '../../hub/dispatch/testing/probes.ts';
import { type ContextProvider } from '../../packs/system/automation-platform/runner/managed.ts';

import { openManagedWorkbook } from '../../scripts/real/convert/managed-workbook.ts';
import { fixture, required as target, session as route } from '../../packs/workflow/case-compile/testing/managed.ts';
import { generateWorkbook } from '../../packs/workflow/case-compile/functions/generate.ts';
import { workbookCheckInput } from '../../packs/workflow/case-compile/testing/workbook-model.ts';
import check from '../../packs/workflow/case-compile/functions/workbook.ts';

const { recipe, input } = fixture();
const bytes = generateWorkbook(recipe);
const item = recipe.fields.autoid;
const raw = String(recipe.slots.steps[0].args[0]);
const base = { segment: null, identity: 'operator' };
const subject = { ...workbookCheckInput(bytes).subject, ...input.subject, fields: recipe.fields };
const checked = check({subject,objects:input.objects});
assert.equal(checked[0].verdict,'pass');
const contexts = checked[0].data!.execution_contexts as Record<string, Array<{ row: number }>>;

test('A leased bed read verifies the registered runner and all target tables independently of service availability', async t => {
  const source = sha256Hex('synthetic runner'), api = sha256Hex('synthetic interface'), version = '20260203-1';
  const runtime = { protocol:'synthetic', minimum:version, interface_sha256:api, runners:{[version]:source}, services:[] };
  let returns = ['peers:\nDEMO#', 'DEMO#', 'retained item\nDEMO#', 'DEMO#'];
  let observed = source;
  const c = await setup({readOnly:['inspect_slot','inspect_bound_seat'], alter(name, value) {
    if (name === 'inspect_slot') return { ...value, services:[], runner:{protocol:runtime.protocol, version, interface_sha256:api, source_sha256:observed} };
    if (name === 'inspect_bound_seat') return { output: returns.shift() };
    return value;
  }});
  t.after(() => c.close());
  const d = c.executor.definition;
  const probes = {...probesWithResidue, call:{...probesWithResidue.call, tool:'inspect_bound_seat'}};
  await c.registry.update(c.admin, c.executor.id, {...d, probes, execution_precheck:{runtime:'/runner',services:'/services'},
    precheck_context:{execution_runtime:runtime}});
  const scope = { manifest: d.manifest_sha256!, resources:d.resources, targets:probes.seats.map(s => ({seat:s.seat, device:s.manifest.device})) };
  for (const changed of [{manifest:sha256Hex('different inventory')}, {targets:scope.targets.slice(1)}, {resources:scope.resources.slice(1)}]) {
    const mismatch = await c.service.readTargetServices(c.admin,d.target,[],{...scope,...changed});
    assert.equal(mismatch?.coverage,false);
  }
  assert.equal(c.calls.length,0);
  const read = await c.service.readTargetServices(c.admin,d.target,[],scope);
  assert.ok(read?.reference && read.check && read.coverage);
  assert.equal(read.observed, source);
  assert.equal(read.pin, source);
  assert.deepEqual(read.scan?.map(r=>[r.seat,r.references.length,r.leftovers.length]), [['synthetic-0',2,0],['synthetic-1',2,1]]);
  assert.ok(!JSON.stringify(read).includes('retained item'));
  observed = sha256Hex('replaced');
  returns = ['DEMO#','DEMO#','peers:', 'DEMO#'];
  const partial = await c.service.readTargetServices(c.admin,d.target,[],scope);
  assert.equal(partial?.check,false);
  assert.equal(partial?.scan,undefined);
  assert.equal(returns.length,0);
  assert.equal(c.submitted.length,0);
  assert.equal(c.calls.filter(call=>call==='close_slot').length,2);
});

for (const variant of ['complete','invalid initial identity','missing','wrong actor','restore','wrong request','wrong row','different version','unregistered']) {
  test('A scoped operation needs the certified session and matching execution receipt: '+variant, async t=>{
    const commands:string[] = [], opened:string[] = [];
    let restored = 0, closed = 0, entries = 0;
    const provider:ContextProvider = {
      async open(object,method,context) {
        assert.deepEqual([object,method,context],[route.object,route.method,route.id]);
        opened.push(context);
        let entered = false;
        return {
          async observe() { return entered ? { ...target, identity:variant==='wrong actor'?'other':target.identity } : variant === 'invalid initial identity' ? { ...base, identity: '' } : base; },
          async enter() { entries++; entered = true; },
          async execute(command) { commands.push(command); return {identity:target,executed_sha256:sha256Hex(command)}; },
          async restore() { restored++; if (variant!=='restore') entered=false; },
          async close() { closed++; },
        };
      },
    };
    const c=await setup({payload:bytes,items:[item],alter:async(name,value)=>{
      if(name!=='read_blob')return value;
      const session=openManagedWorkbook(provider,{recipes:[recipe],bytes,sha256:String(value.digest),request_id:String(value.request),autoid:item,readOutput:()=>null});
      assert.ok(session);
      await session.run(contexts[item][0].row);
      const observation = session.receipt();
      if (observation && variant==='wrong request') observation.request_id+='-other';
      if (observation && variant==='wrong row') observation.rows[0].row++;
      return {...value,ownership:'owned',ownership_reason:null,rows:[{id:item,outcome:'good',log:'SYNTHETIC_END',observation:variant==='missing'?null:observation}]};
    }});
    t.after(()=>c.close());
    const source=await c.kit.artifacts.ingest({bytes:Buffer.from('synthetic version evidence'), mediaType:'text/plain',
      origin:{upload:{session:'synthetic'}},author:{user:c.admin.id},provenanceType:'declared',visibility:{readers:[c.admin.id],admins:true,packs:[],shareable:false}});
    const proof={version:'1',evidence:['src:'+source.body.sha256]};
    await c.registry.update(c.admin,c.executor.id,{...c.executor.definition,
      premises:{result_ownership:proof,...(variant==='unregistered'?{}:{execution_contexts:{...proof,version:variant==='different version'?'2':'1'}})},
      result:{...c.executor.definition.result,ownership:{pointer:'/ownership',value:'owned',reason:'/ownership_reason'},request_id:'/request',
        log:'/log',closing_marker:'SYNTHETIC_END',execution_contexts:'/observation'}});
    const claim=c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0];
    Object.assign(claim.statement.data as object,{execution_contexts:contexts});
    await c.freezeExecutor();
    const result=await c.service.dispatch(c.admin,c.run,c.executor.id);
    if (variant==='different version'||variant==='unregistered') {
      assert.equal(c.submitted.length,0);
      assert.equal(result.outcome,'not_dispatched');
      return;
    }
    assert.equal(c.submitted.length,1);
    assert.equal(opened.length,1);
    const validInitial = variant !== 'invalid initial identity';
    assert.deepEqual(commands, validInitial && variant !== 'wrong actor' ? [raw] : []);
    assert.equal(entries, validInitial ? 1 : 0);
    assert.equal(restored, entries);
    assert.equal(closed, 1);
    const report=await c.kit.artifacts.source(c.owner,result.result!.slice(4));
    assert.ok(report?.bytes);
    const row = JSON.parse(new TextDecoder().decode(report.bytes)).rows[0];
    assert.equal(row.reported_verdict,'pass');
    assert.equal(row.verdict,variant==='complete'?'pass':'inconc');
    assert.equal(row.execution_contexts.checked,variant==='complete');
    assert.ok(row.execution_contexts.source);
  });
}

for (const variant of ['matched','old','file','unknown','source','service','actor','business','missing observation','wrong binding','interrupted','wrong progress']) {
  test('The runtime and resource check precedes dispatch and the receipt cannot replace the measurement: '+variant,async t=>{
    const pin = sha256Hex('interface'), file = {bytes:32,sha256:sha256Hex('file')};
    const sourceHash = sha256Hex('runner'), binding = sha256Hex('service');
    const observed = { bindings:[binding],protocol:'synthetic@2',version:'20260101-10',source_sha256:sourceHash,interface_sha256:pin };
    const expected = {minimum:observed.version, runners:{'20260101-9':sourceHash,[observed.version]:sourceHash},interface_sha256:pin};
    const service = {name:'fixture',binding_sha256:binding,authenticated:true,file};
    const requirement = {...contexts[item][0],runtime:expected,observations:[{id:'file@1',resource:'fixture',equals:file}]};
    const c = await setup({payload:bytes, items:[item],alter:(name,value)=>{
      if(name==='inspect_slot')return {...value,runner:{...observed,
          ...(variant==='wrong binding'?{bindings:[pin]}:{}),...(variant==='old'?{version:'20260101-9'}:{}),...(variant==='source'?{source_sha256:pin}:{})},
        services:variant==='unknown'?undefined:[{...service,ok:true,available:true,
          ...(variant==='file'?{file:{...file,bytes:8}}:{}),...(variant==='service'?{binding_sha256:pin}:{})}]};
      if(name!=='read_blob')return value;
      const row = {...contexts[item][0]} as Record<string,unknown>;
      delete row.identity;
      delete row.segment;
      if (variant==='interrupted' || variant==='wrong progress') return {
        ...value, ownership:'owned',ownership_reason:null,complete:false,rows:[],
        device_down:{device:'fixture',since:new Date(0).toISOString()},
        partial:{task_id:'synthetic-remote',request_id:variant==='interrupted'?value.request:'other',sha256:value.digest,
          rows:[{item,row:row.row,started_sha256:pin,sent_sha256:sourceHash,command_sha256:row.command_sha256,executed_sha256:row.command_sha256}]},
      };
      const evidence={request_id:value.request,sha256:value.digest,item,runner:{task_id:'synthetic-remote',version:observed.version,
        interface_sha256:pin,source_sha256:sourceHash}, rows:[{...row,before:base,entered:target,executing:variant==='actor'?base:target,
        restored:base,executed_sha256:row.command_sha256,...(variant==='missing observation'?{}:{observations:[
          {id:'file@1',resource:'fixture',complete:true,facts:variant==='business'?{...file,bytes:7}:file},
        ]})}]};
      return {...value,ownership:'owned',ownership_reason:null,rows:[{id:item,outcome:'good',log:'SYNTHETIC_END',sessions:{'8':'synthetic original\r\n'},observation:evidence}]};
    }});
    t.after(()=>c.close());
    const source=await c.kit.artifacts.ingest({bytes:Buffer.from('synthetic version evidence'), mediaType:'text/plain',
      origin:{upload:{session:'synthetic'}},author:{user:c.admin.id},provenanceType:'declared',visibility:{readers:[c.admin.id],admins:true,packs:[],shareable:false}});
    const proof={version:'1',evidence:['src:'+source.body.sha256]};
    await c.registry.update(c.admin,c.executor.id,{...c.executor.definition,
      premises:{result_ownership:proof,execution_contexts:proof},execution_precheck:{runtime:'/runner',services:'/services'},
      result:{execution_progress:'/partial',sessions:'/sessions',...c.executor.definition.result,ownership:{pointer:'/ownership',value:'owned',reason:'/ownership_reason'},request_id:'/request',
        log:'/log',closing_marker:'SYNTHETIC_END',execution_contexts:'/observation'}});
    const claim=c.detail.latest!.result.partitions.accepted[0].requirements[0].claims[0];
    Object.assign(claim.statement.data as object,{execution_contexts:{[item]:[requirement]},
      execution_runtime:{...expected,protocol:observed.protocol,bindings:[binding],services:[service]}});
    await c.freezeExecutor();
    const result=await c.service.dispatch(c.admin,c.run,c.executor.id);
    if (['old','file','unknown','source','service','wrong binding'].includes(variant)) {
      assert.equal(c.submitted.length,0);
      assert.equal(result.outcome,'not_dispatched');
      return;
    }
    assert.equal(c.submitted.length,1);
    const report=await c.kit.artifacts.source(c.owner,result.result!.slice(4));
    assert.ok(report?.bytes);
    const projection=Projection.parse(JSON.parse(new TextDecoder().decode(report.bytes)));
    const row=exportedJobRow(projection.rows[0]);
    if (variant==='interrupted' || variant==='wrong progress') {
      assert.equal(row.verdict,'inconc');
      assert.equal(row.execution_contexts?.checked,false);
      assert.equal(row.execution_contexts?.progress?.length,variant==='interrupted'?1:undefined);
      assert.equal(failed(row,new Set()),false);
      const assembly=assemble([item],[{job:projection.job,run:c.run,sha256:projection.sha256,items:[item],plan_run:'plan',rows:[row]}]);
      assert.equal(assembly.pass,null);
      assert.equal(deliveryEvidence(assembly,[item],[]).executed,variant==='interrupted'?1:0);
      return;
    }
    assert.equal(row.reported_verdict,'pass');
    assert.equal(row.execution_contexts?.observed,variant==='actor'?undefined:variant==='missing observation'?'inconc':variant==='business'?'fail':'pass');
    const sessionHash = sha256Hex('synthetic original\r\n');
    assert.equal(row.evidence?.sessions?.['8'],'src:'+sessionHash);
    const stored = await c.kit.artifacts.source(c.owner,sessionHash);
    assert.ok(stored?.bytes);
    assert.equal(new TextDecoder().decode(stored.bytes),'synthetic original\r\n');
    assert.equal(row.verdict,variant==='matched'?'pass':variant==='business'?'fail':'inconc');
  });
}
