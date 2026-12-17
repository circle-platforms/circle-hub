import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRecord, accepted } from '../../contracts/src/fixtures.ts';
import { uiLabelOf } from '../../contracts/generated/vocabulary.ts';
import type { ServerDeps } from './api.ts';
import type { PageContext } from './console/context.ts';
import { productPage, diffPage, runPage, runsPage } from './console/pages.ts';
import { everyTaskTab } from './console/testing-task-tabs.ts';
const root='a'.repeat(64),other='b'.repeat(64);
function context(deps:unknown,url:string):PageContext{return{deps:deps as ServerDeps,principal:{id:runRecord.runner,name:'合成用户',role:'user'},admin:false,url:new URL(url,'http://127.0.0.1'),userName:async()=> '合成用户',chrome:title=>({title,user:{name:'合成用户',role:'用户',admin:false},csrf:null})};}
const products={products:async()=>[{product:{id:'demo',title:'合成产品',names:['Demo']}}],readableProducts:async()=>new Set(['demo'])};
function next(body:string):string {const href=/href="([^"]+)"[^>]*>下一页/.exec(body)?.[1];assert.ok(href,body.slice(-600));return href.replaceAll('&amp;','&');}
test('an empty task list hides filters and zero counts, while an active filter remains clearable', async () => {
  const deps = { knowledge: {}, runs: { listRuns: async () => ({ items: [], next: null }) } };
  const empty = String((await runsPage(context(deps, '/console/runs'))).body);
  assert.match(empty, /还没有任务/);
  assert.doesNotMatch(empty, /name="pack"|按状态筛选/);
  for (const query of ['?pack=missing', '?state=delivered']) {
    const filtered = String((await runsPage(context(deps, `/console/runs${query}`))).body);
    assert.match(filtered, /按状态筛选/);
    assert.match(filtered, /没有符合筛选的任务/);
    assert.match(filtered, /<a [^>]*href="\/console\/runs(?:\?pack=missing)?"/);
  }
});
test('products page exposes the 501st build through a bounded cursor rather than truncating it',async()=>{
  const builds=Array.from({length:501},(_,i)=>({name:`rel_demo_10_6_${i}`,family:'Demo',line:'10.6',base:`rel_demo_10_6_${i}`,platform:null,built_at:null,released_at:null,root:null}));
  const deps={products,knowledge:{builds:async()=>builds}};
  const first=String((await productPage(context(deps,'/console/knowledge/product?id=demo'))).body);
  assert.ok(!first.includes('rel_demo_10_6_500'));
  const second=String((await productPage(context(deps,next(first)))).body);
  assert.ok(second.includes('rel_demo_10_6_500'));
  assert.ok(first.includes('分页')&&first.includes('501'));
});
test('diff cursor reaches every immutable path beyond 1000 and binds the requested roots',async()=>{
  const deps={products,knowledge:{rootInfo:async()=>[{product:'demo'}],diffRoots:async()=>({added:Array.from({length:1001},(_,i)=>`/synthetic/${i}`),removed:[],modified:[]})}};
  const first=String((await diffPage(context(deps,`/console/knowledge/diff?from=${root}&to=${other}`))).body);
  const second=String((await diffPage(context(deps,next(first)))).body);
  assert.ok(second.includes('path=%2Fsynthetic%2F1000"'));
  assert.ok(!second.includes('path=%2Fsynthetic%2F0"'));
  const swapped=new URL(next(first),'http://127.0.0.1');swapped.searchParams.set('from',other);swapped.searchParams.set('to',root);
  assert.equal((await diffPage(context(deps,swapped.href))).status,400);
});
test('run log pagination uses the stored cursor and historical missing exits remain explicit',async()=>{
  const old=structuredClone(accepted) as unknown as import('../../contracts/src/validation.ts').ValidationResult;
  for(const items of Object.values(old.partitions))for(const item of items)for(const r of item.requirements)for(const layer of r.layers){delete (layer as {exit?:unknown}).exit;}
  const seen:Array<Record<string,unknown>>=[];
  const deps={runs:{listRuns:async()=>({items:[],next:null}),getRun:async()=>({run:runRecord,latest:{record:'c'.repeat(64),result:old},production:{record:'c'.repeat(64),result:old},submissions:[]})},records:{callLog:{query:async(_by:unknown,query:Record<string,unknown>)=>{seen.push(query);return {items:[],next:query.cursor?null:'synthetic-next'};}}}};
  assert.ok((await everyTaskTab(`/console/runs/${runRecord.run}`,path=>runPage(context(deps,path),runRecord.run))).body.includes('下一步处理安排未记录'),'on an item opened beside the task');
  seen.length=0;
  const first=String((await runPage(context(deps,`/console/runs/${runRecord.run}?tab=process`),runRecord.run)).body);
  await runPage(context(deps,next(first)),runRecord.run);
  // The timeline reads the call log too; the paged queries are the ones that carry a cursor.
  const paged=seen.filter(query=>'cursor' in query);
  assert.equal(paged[1].cursor,'synthetic-next');
});

test('the tab of requests lists the tasks that wait, overdue ones first, within a bound, and reads no request of another run',async()=>{
  const late={...runRecord,run:'run_'+'1'.repeat(26)},request={record:'d'.repeat(64),run:runRecord.run,kind:'clarification',audience:runRecord.runner,due:'2099-01-01T00:00:00.000Z',missing:'合成未来事实',next_action:'管理员核对原请求',source:'e'.repeat(64),code:'awaiting_step',answered_by:null};
  const overdue={...request,record:'f'.repeat(64),run:late.run,due:'2026-10-22T01:00:00.000Z',missing:'合成逾期事实'};
  const asked:unknown[]=[],read:unknown[]=[];
  const deps=(requests:readonly {run:string}[],items:readonly unknown[])=>({knowledge:{},runs:{listRuns:async(_by:unknown,query:unknown)=>{asked.push(query);return {items,next:null};},listRequests:async(_by:unknown,run?:string)=>{read.push(run);return requests.filter(row=>row.run===run);}}});
  const page=async(requests:readonly {run:string}[],path='/console/runs?view=requests',items:readonly unknown[]=[runRecord,late])=>String((await runsPage(context(deps(requests,items),path))).body);
  const body=await page([request,overdue]);
  assert.deepEqual(asked.map(query=>(query as {requests?:boolean}).requests),[false],'the run listing is not asked for every request');
  assert.deepEqual(read.toSorted(),[runRecord.run,late.run].toSorted(),'a page reads the requests of its own tasks, never every request');
  assert.match(body,/2 个任务，共 2 条/);
  assert.ok(body.indexOf(`/console/runs/${late.run}?`)>0&&body.indexOf(`/console/runs/${late.run}?`)<body.indexOf(`/console/runs/${runRecord.run}?`),'the overdue one comes first');
  assert.equal(body.split('已逾期').length,2,'and only it is marked');
  assert.doesNotMatch(body,new RegExp(`${request.record}|>${request.audience}<`));
  const tasksView=await page([request,overdue],'/console/runs');
  assert.doesNotMatch(body,/合成逾期事实|合成未来事实/,'a request that names no check goes by its registered reason, not by the sentence it was asked in');
  assert.doesNotMatch(tasksView,/合成逾期事实|data-requests/,'the task list carries no request');
  assert.match(tasksView,/等待回应中的请求 <span class="ch-page-tabs-count">2<\/span>/,'the tab says how many wait');
  // The same thing asked 150 times is one line that says so; 150 different things are a bounded line.
  const same=await page(Array.from({length:150},(_,n)=>({...request,record:n.toString(16).padStart(64,'0')})));
  assert.equal(same.split(uiLabelOf('reason','awaiting_step')).length-1,1);assert.match(same,/150 条/);
  const checks=Array.from({length:150},(_,n)=>({...runRecord.requirements[0],key:`check_${n}`,name:`合成检查${n}`}));
  const many=await page(checks.map(({key},n)=>({...request,record:n.toString(16).padStart(64,'0'),requirement:key})),undefined,[{...runRecord,requirements:checks}]);
  assert.equal(many.split('合成检查').length-1,5);assert.match(many,/另有 145 项/);
});
