import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTestServer} from './testing.ts';
import {createTestHub} from './testing-real.ts';
import {openConsole} from '../../tests/acceptance/support/console.ts';
import {packPurpose,publishingKind} from './console/pack-display.ts';
import {PACK_KIND} from '../../contracts/generated/vocabulary.ts';
import type { PageContext } from './console/context.ts';
import {INTERACTION_SCRIPT} from './console/interaction.ts';

test('the connections page is one list a tab, each tab an address of its own, and members see their clients only',async t=>{
 const hub=await createTestServer();t.after(()=>hub.close());const user=await hub.createUser('合成目录读者');
 const admin=await openConsole(hub,hub.admin.token);
 const tabsOf=(body:string)=>[...(/<nav class="ch-seg" aria-label="连接内容" data-connection-tabs>([\s\S]*?)<\/nav>/.exec(body)?.[1]??'').matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)/g)].map(match=>[match[1],!!match[2],match[3].trim()]);
 const first=await admin.get('/console/connections');assert.equal(first.status,200,first.body);
 assert.deepEqual(tabsOf(first.body),[['/console/connections',true,'业务系统'],['/console/connections?tab=packs',false,'业务系统接入'],['/console/connections?tab=clients',false,'客户端'],['/console/connections?tab=environments',false,'运行环境'],['/console/components',false,'组件']]);
 // Decision 151: no directory of anchors down one long page, no diagram that repeats two of its lists, nothing planned.
 assert.doesNotMatch(first.body,/ch-page-toc|本页内容|已登记的连接关系|多终端协同|消息通知|ch-stats/);
 const lists={systems:'live-systems',packs:'live-system-sources',clients:'live-circles',environments:'live-environments'};
 for(const [tab,id] of Object.entries(lists)){
  const reply=await admin.get('/console/connections'+(tab==='systems'?'':'?tab='+tab));assert.equal(reply.status,200,tab);
  for(const [other,otherId] of Object.entries(lists))assert.equal(reply.body.includes(' id="'+otherId+'"'),other===tab,tab+' shows '+other);
  assert.deepEqual(tabsOf(reply.body).filter(row=>row[1]).map(row=>row[0]),['/console/connections'+(tab==='systems'?'':'?tab='+tab)],tab);
  assert.doesNotMatch(reply.body,/data-theme-switch/,'the theme is chosen in the settings');
 }
 assert.match((await admin.get('/console/connections?tab=packs')).body,/业务系统接入，再在连接页配置具体系统/);
 // The registry of environments is read only for the tab that shows it: the other lists do not wait for it.
 let executorReads=0;const dispatch=hub.deps.dispatch;
 hub.deps.dispatch={...(dispatch??{}),executors:async()=>{executorReads++;return [];}} as unknown as typeof hub.deps.dispatch;
 for(const tab of ['','?tab=packs','?tab=clients'])assert.equal((await admin.get('/console/connections'+tab)).status,200,tab);
 assert.equal(executorReads,0,'the lists of systems, of their packs and of clients read no environment');
 const environments=await admin.get('/console/connections?tab=environments');assert.equal(environments.status,200);assert.equal(executorReads,1);
 assert.match(environments.body,/<a href="\/console\/connections\?tab=environments" aria-current="page">运行环境 <span class="ch-count">0<\/span><\/a>/,'its number stands on its own tab');
 assert.doesNotMatch(first.body,/运行环境 <span class="ch-count">/,'and on no other, where it was not read');
 hub.deps.dispatch=dispatch;
 const member=await openConsole(hub,user.token);
 const memberHome=await member.get('/console/connections');assert.equal(memberHome.status,200);
 assert.deepEqual(tabsOf(memberHome.body),[['/console/connections',true,'客户端'],['/console/connections?tab=environments',false,'运行环境']]);
 assert.match(memberHome.body,/ id="live-circles"/);assert.doesNotMatch(memberHome.body,/ id="live-(?:systems|system-sources)"/);
 assert.match(memberHome.body,/业务系统的配置仅管理员可见/);assert.doesNotMatch(memberHome.body,/href="\/console\/operations\/system"/);
 const memberEnvironments=await member.get('/console/connections?tab=environments');assert.equal(memberEnvironments.status,200);
 assert.match(memberEnvironments.body,/ id="live-environments"/);
 assert.deepEqual(tabsOf(memberEnvironments.body).filter(row=>row[1]).map(row=>row[0]),['/console/connections?tab=environments']);
 assert.match(memberEnvironments.body,/只读就绪报告|尚无已分配的运行环境|只读报告未知/);
 assert.doesNotMatch(memberEnvironments.body,/ id="live-(?:systems|system-sources)"/);
 for(const path of ['/console/connections?tab=systems']){
  const mine=await member.get(path);assert.equal(mine.status,200,path);
  assert.match(mine.body,/ id="live-circles"/);assert.doesNotMatch(mine.body,/ id="live-(?:systems|system-sources)"/);
 }
 assert.doesNotThrow(()=>new Function(INTERACTION_SCRIPT));
});

test('personal publication explains the two supported purposes without exposing team system actions',async t=>{
 const hub=await createTestHub({repositoryPacks:false,stubs:false,mindmapSkill:false,workbookSkill:false,xmlSkill:false,htmlSkill:false});t.after(()=>hub.close());const owner=await hub.createUser('合成私人发布成员'),console=await openConsole(hub,owner.token),before=await hub.records.store.watermark!(),response=await console.get('/console/workflows/-/publish');assert.equal(response.status,200,response.body);assert.ok(response.body.includes(packPurpose('workflow')));assert.ok(response.body.includes(packPurpose('skill')));assert.match(response.body,/上传内容的类型由 pack.json 声明/);assert.doesNotMatch(response.body,/action="\/console\/admin\/do|href="\/console\/operations\/system/);assert.equal(await hub.records.store.watermark!(),before);assert.equal((await console.get('/console/packs/-/publish')).status,404);
});

test('workflow and publication pages explain purpose without changing declared manifest kind or access boundary',async t=>{
 const hub=await createTestServer();t.after(()=>hub.close());const console=await openConsole(hub,hub.admin.token);const list=await console.get('/console/workflows');assert.equal(list.status,200);assert.match(list.body,/要完成一项有验收要求的任务/);const skills=await console.get('/console/skills');assert.equal(skills.status,200);assert.match(skills.body,/要让客户端遵循一套通用做法/);assert.match(skills.body,/技能不设验收要求/);assert.equal((await console.get('/console/packs')).status,404);
 for(const kind of PACK_KIND){const response=await console.get('/console/operations/pack?kind='+kind);assert.equal(response.status,200,response.body);assert.ok(response.body.includes(packPurpose(kind)),kind);assert.ok(response.body.includes('action="/console/admin/do/pack-stage'+(kind==='workflow'?'':'?kind='+kind)+'"'));assert.match(response.body,/类型仍由 pack.json 声明并按原规则校验/);for(const target of ['workflow','skill','system'])assert.ok(response.body.includes('href="/console/operations/pack?kind='+target+'"'));assert.equal(publishingKind({url:new URL('http://example.invalid/?kind='+kind)} as PageContext),kind);}
});
