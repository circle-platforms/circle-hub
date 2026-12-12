import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex } from '../../hub/records/api.ts';
import { setup } from '../../hub/dispatch/testing/context.ts';
import { managedExecution, type ContextProvider } from '../../packs/system/automation-platform/runner/managed.ts';

const raw = 'observe example';
const base = { segment: null, identity: 'operator' };
const target = { segment: 'north', identity: 'reader' };
const step = { row: 4, object: 'seat', method: 'read', context: 'north-view', ...target, command_sha256: sha256Hex(raw) };

for (const variant of ['complete','missing','wrong actor','restore','wrong request','wrong row','different version','unregistered']) {
  test('A scoped operation needs the certified session and matching execution receipt: '+variant, async t=>{
    const commands:string[] = [], opened:string[] = [];
    let restored = 0, closed = 0;
    const provider:ContextProvider = {
      async open(object,method,context) {
        assert.deepEqual([object,method,context],[step.object,step.method,step.context]);
        opened.push(context);
        let entered = false;
        return {
          async observe() { return entered ? { ...target, identity:variant==='wrong actor'?'other':target.identity } : base; },
          async enter() { entered = true; },
          async execute(command) { commands.push(command); return {identity:target,executed_sha256:sha256Hex(command)}; },
          async restore() { restored++; if (variant!=='restore') entered=false; },
          async close() { closed++; },
        };
      },
    };
    const c=await setup({alter:async(name,value)=>{
      if(name!=='read_blob')return value;
      const item='synthetic-case';
      const session=managedExecution(provider,{item,request_id:String(value.request),sha256:String(value.digest)},[step],()=>({template:raw,rendered:raw}));
      await session.run(step.row);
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
    Object.assign(claim.statement.data as object,{execution_contexts:{'synthetic-case':[step]}});
    await c.freezeExecutor();
    const result=await c.service.dispatch(c.admin,c.run,c.executor.id);
    if (variant==='different version'||variant==='unregistered') {
      assert.equal(c.submitted.length,0);
      assert.equal(result.outcome,'not_dispatched');
      return;
    }
    assert.equal(c.submitted.length,1);
    assert.equal(opened.length,1);
    assert.deepEqual(commands, variant==='wrong actor'?[]:[raw]);
    assert.equal(restored,1);assert.equal(closed,1);
    const report=await c.kit.artifacts.source(c.owner,result.result!.slice(4));
    assert.ok(report?.bytes);
    const row = JSON.parse(new TextDecoder().decode(report.bytes)).rows[0];
    assert.equal(row.reported_verdict,'pass');
    assert.equal(row.verdict,variant==='complete'?'pass':'inconc');
    assert.equal(row.execution_contexts.checked,variant==='complete');
    assert.ok(row.execution_contexts.source);
  });
}
