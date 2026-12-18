import { CheckOutcome } from '../../../../contracts/src/tables.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import project from './project.ts';
import { bedOutcomes } from './check-bed.ts';
import type { FrozenLeases } from './conclude.ts';

const manifest={schema:'test-bed-manifest@1',beds:[{name:'sample',devices:[{name:'client',type:'client',ipv4:['192.0.2.10/26'],ipv6:[]}],services:[],reserved:[]}]};
const now='2026-10-24T08:00:00.000Z';
const view=(mine=true):FrozenLeases=>({now,registrations:[{prefix:'bed/sample/',mine}],entries:[{key:'bed/sample/client',until:null,since:now,run:'run_synthetic',mine:false,holder:{user:'usr_synthetic',name:'合成持有人'},jobs:['synthetic-job']}]});
function run(parameters:Record<string,unknown>,leases:FrozenLeases={now,entries:[],registrations:[]},meta?:Record<string,unknown>){
  return project({inputs:[{slot:'inventory',model:manifest,...(meta?{meta}:{})}],parameters,context:{leases}});
}
const subject=(out:any)=>({items:out.items.map((row:any)=>({...row,location:'src:'+'a'.repeat(64)+'/json@1/'+row.location.selector})),context:{groups:out.groups}});

test('each ownership action projects and recomputes, then rejects a tampered conclusion',()=>{
  for(const action of ['register','unregister','force_release']){
    const out=run({action,bed:'sample',reason:'  合成用户原话  '},action==='register'?undefined:view()) as any;
    assert.ok(!out.error,JSON.stringify(out));
    assert.equal(out.lease_requests[0].op,action);
    if(action==='register')assert.equal(out.lease_requests[0].prefix,'bed/sample/');
    if(action==='force_release')assert.equal(out.lease_requests[0].reason,'  合成用户原话  ');
    const frozen=subject(out);
    assert.equal(bedOutcomes(frozen)[0]!.verdict,'pass');
    frozen.items[0].fields.conclusion='改过的结论';
    const mismatch=bedOutcomes(frozen)[0]!;
    assert.equal(mismatch.verdict,'fail');assert.equal(mismatch.code,`test-bed.${action}_mismatch`);
  }
});

test('refusals disclose the missing or conflicting fact and its correction',()=>{
  for(const [parameters,leases,code] of [
    [{action:'register',bed:'missing'},view(),'test-bed.unknown_bed'],
    [{action:'register',bed:'sample'},view(),'test-bed.already_owned'],
    [{action:'force_release',bed:'sample',reason:'合成原因'},view(false),'test-bed.not_owner'],
    [{action:'force_release',bed:'sample'},view(),'test-bed.reason_required'],
  ] as const){const out=run(parameters,leases) as any;assert.equal(out.error.code,code);assert.ok(out.error.fix);}
});

test('14-2: authorized non-owner member projects and recomputes force_release when granted by the Hub',()=>{
  const out=run({action:'force_release',bed:'sample',reason:'  同事要用  '},view(false),{force_release_prefixes:['bed/sample/']}) as any;
  assert.ok(!out.error,JSON.stringify(out));
  assert.equal(out.lease_requests[0].op,'force_release');
  assert.equal(bedOutcomes(subject(out))[0]!.verdict,'pass');
  const blocked=run({action:'unregister',bed:'sample',reason:'  非主人不能注销  '},view(false),{force_release_prefixes:['bed/sample/']}) as any;
  assert.equal(blocked.error.code,'test-bed.not_owner');
});

// The owner's ruling of 2026-11-30 replaces what this test asserted before (every occupied device was told with its run, its job and the instant with its
// seconds, and the holder's name for the owner and the administrator): a member sees who holds an environment and since when only where it is assigned to him or
// his team, which is where the Hub marks the holder on the row, and the number of a run or a job is in no sentence he reads.
test('default search and facts tell who holds a device and since when only where the Hub marks the holder, without inventing an end, and never a run or a job number',()=>{
  for(const action of ['search','facts'])for(const assigned of [true,false]){
    const leases=view();if(!assigned)delete leases.entries[0]!.holder;
    const out=run({action},leases) as any;assert.ok(!out.error);
    const text=JSON.stringify(out.items);
    assert.ok(!text.includes('run_synthetic')&&!text.includes('synthetic-job')&&!text.includes('T08:00:00'),'no number of a run or a job and no instant with its seconds: '+text);
    assert.equal(text.includes('合成持有人'),assigned,'the name of the holder');
    assert.equal(text.includes('自 2026-10-24 08:00（UTC）起'),assigned,'since when, to the minute and with its zone');
    assert.equal(text.includes('client 上有 1 个作业还没有终态'),assigned,'a job that still runs');
    assert.ok(text.includes('client：Hub 记录里被'),'the device is told to be taken either way');
    assert.equal(text.includes('谁占用、自何时起，只对分配了这套环境的用户说明'),!assigned,'a member who may not know is told why the rest is left out');
    assert.ok(!text.includes('ttl_seconds'));
    assert.equal(bedOutcomes(subject(out))[0]!.verdict,'pass');
  }
});

test('the lines of a bed that is taken: a holder is told in full, a device without a marked holder only to be taken, a free device as it always was',()=>{
  const two={schema:'test-bed-manifest@1',beds:[{name:'sample',devices:[{name:'client',type:'client',ipv4:['192.0.2.10/26'],ipv6:[]},{name:'server',type:'server',ipv4:['192.0.2.11/26'],ipv6:[]},{name:'console',type:'console',ipv4:['192.0.2.12/26'],ipv6:[]}],services:[],reserved:[]}]};
  const leases:FrozenLeases={now,registrations:[{prefix:'bed/sample/',mine:false}],entries:[
    {key:'bed/sample/client',until:null,since:'2026-10-24T07:05:59.123Z',run:'run_one',mine:false,holder:{user:'usr_synthetic',name:'合成持有人'}},
    {key:'bed/sample/server',until:null,since:now,run:'run_two',mine:false},
  ]};
  const out=project({inputs:[{slot:'inventory',model:two}],parameters:{action:'facts'},context:{leases}}) as any;
  assert.deepEqual(out.items[0].fields.occupancy,[
    '有主人',
    'client：Hub 记录里被 合成持有人 占用，自 2026-10-24 07:05（UTC）起（未排除本地操作）',
    'console：Hub 记录里空闲（未排除本地操作）',
    'server：Hub 记录里被占用（未排除本地操作）',
    '谁占用、自何时起，只对分配了这套环境的用户说明',
  ]);
  assert.equal(bedOutcomes(subject(out))[0]!.verdict,'pass');
});

test('a holder whose start the Hub did not record is told so, and what is written does not depend on the zone of the machine that writes it',()=>{
  const leases=view();delete leases.entries[0]!.since;
  const out=run({action:'facts'},leases) as any;
  assert.ok(out.items[0].fields.occupancy.includes('client：Hub 记录里被 合成持有人 占用，起始时刻历史记录未提供，需重新创建运行读取（未排除本地操作）'),JSON.stringify(out.items[0].fields.occupancy));
  // The pack function runs with TZ fixed to UTC and its conclusion is checked again later: the minute is the UTC minute whatever zone the process has.
  const zone=process.env.TZ;
  try{
    const told:string[]=[];
    for(const tz of ['Asia/Tokyo','America/Los_Angeles','UTC']){process.env.TZ=tz;told.push(JSON.stringify((run({action:'search'},view()) as any).items));}
    assert.equal(new Set(told).size,1,'the same text in every zone');
    assert.ok(told[0]!.includes('自 2026-10-24 08:00（UTC）起'));
  }finally{if(zone===undefined)delete process.env.TZ;else process.env.TZ=zone;}
});

test('acquire has no duration and never allocates an address held without expiry',()=>{
  const leases=view();leases.entries.push({key:'bed/sample/ip/192.0.2.1',until:null});
  const out=run({action:'acquire',bed:'sample',need:{devices:[{type:'client',count:1}]},addresses:{segment:'192.0.2.0/26',count:1}},leases) as any;
  assert.ok(!out.error,JSON.stringify(out));
  assert.ok(!out.lease_requests[0].keys.includes('bed/sample/ip/192.0.2.1'));
  assert.equal(Object.hasOwn(out.lease_requests[0],'ttl_seconds'),false);
});

test('missing frozen input remains transitional with a missing fact and a bounded action',()=>{
  const outcome=bedOutcomes({})[0]!;
  assert.equal(outcome.verdict,'inconc');
  CheckOutcome.parse(outcome);
  assert.match(outcome.missing!, /冻结.*清单/);
  assert.ok(outcome.data?.missing_fact);
  const next=outcome.data?.next_action as Record<string,unknown>;
  for(const field of ['action','object','owner','deadline'])assert.ok(next[field]);
});
