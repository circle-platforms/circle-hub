// Synthetic transcripts only: no connector, inventory read, model or persistent Hub is contacted.
import assert from 'node:assert/strict';
import {describe,test} from 'node:test';
import type {LoggedTurn} from '../lib/accept.ts';
import {resultPieces,shownIn,type Row} from '../lib/answer.ts';
import type {Reply,Turn} from '../scripted-model.ts';
import {answerText,refusalText,runTexts} from '../testing/hub-answer.ts';
import scenario,{HELD_WORDING,IDLE_WORDING,type TestBedGold} from './test-bed.ts';

const gold:TestBedGold={inventory:'synthetic-bed-topology',need:{devices:[{type:'load-balancer',count:1},{type:'client',count:1}]},beds:[{name:'bed-a',free:'idle',ownership:'你登记的'},{name:'bed-b',free:'held',ownership:'有主人'},{name:'bed-c',free:'2026-10-24T18:00:00.000Z',ownership:'未登记'}],acquire:{bed:'bed-a',devices:['dut0','client0']},release:true};
const run=(char:string)=>'run_'+char.repeat(26);
const SEARCH=run('a'),BOOKING=run('b'),RELEASE=run('c');
interface Step {items:Row[];parts?:Record<string,unknown>;verdict?:string}
const texts=(char:string,{items,parts={},verdict='pass'}:Step)=>runTexts({run:run(char),record:'rec:'+char.repeat(64),result:'rec:'+(char+'0').repeat(32),items,parts,stored:items.map(item=>({item:String(item.id),claims:{bed:[{verdict}]}}))});
const bed=(name:string,summary:string,earliest_free:string|null=null):Row=>({id:name,summary,fields:{action:'search',bed:name,devices_ok:true,earliest_free}});
const beds=()=>[bed('bed-a',IDLE_WORDING+'. Registered to you; dut0: the Hub records show it as free (local operations are not excluded)'),bed('bed-b',HELD_WORDING+'. It has an owner'),bed('bed-c','The Hub records show it as free at 2026-10-24T18:00:00.000Z at the earliest (local operations are not excluded). Not registered','2026-10-24T18:00:00.000Z')];
const registered=[{prefix:'bed/bed-a/',mine:true},{prefix:'bed/bed-b/',mine:false}];
const keys=['bed/bed-a/client0','bed/bed-a/dut0'];
const held:Row={bed:'bed-a',devices:['client0','dut0'],addresses:[],keys};
const search=(items=beds(),registrations:Row[]=registered)=>texts('a',{items,parts:{lease_registrations:registrations}});
const acquire=(fields:Row={},lease:Row={},verdict='pass')=>texts('b',{items:[{id:'bed-a',summary:'Booking of bed-a',fields:{action:'acquire',...held,...fields}}],parts:{leases:[{lease:'synthetic-lease',keys,until:null,...lease}]},verdict});
const release=(fields:Row={},char='c')=>texts(char,{items:[{id:'bed-a',summary:'Release of bed-a',fields:{action:'release',booking:BOOKING,...held,...fields}}]});
type Response={texts:string[];error?:boolean};
const refused=():Response=>({texts:[refusalText('test-bed.duration_removed')],error:true});
const both=([started,...read]:string[]):Response[]=>[{texts:[started!]},{texts:read}];
interface Replies {search?:string[];acquire?:string[];release?:string[]}
/** 0 search, 1 its result, 2 and 3 the refused hours, 4 acquire, 5 its result, 6 the refused extend, 7 release, 8 its result. */
const responses=(replies:Replies={}):Response[]=>[...both(replies.search??search()),refused(),refused(),...both(replies.acquire??acquire()),refused(),...both(replies.release??release())];
const turn=(index:number,response?:Response):Turn=>({index,system:null,messages:[],tools:[],toolResults:(response?.texts??[]).map((text,at)=>({id:'r'+index+'-'+at,text,isError:response!.error===true}))});
async function replay(values=responses()){
 const s=scenario(gold),turns:LoggedTurn[]=[],replies:Reply[]=[];
 for(let i=0;i<=values.length;i++){
  const t=turn(i,values[i-1]);const reply=await s.respond(t);replies.push(reply);
  turns.push({index:i,toolResults:t.toolResults,tools:reply.flatMap(block=>'tool'in block?[block.tool]:[])});
 }
 return {s,turns,replies};
}
const failed=(value:Awaited<ReturnType<typeof replay>>)=>value.s.check(value.turns).filter(check=>!check.ok);
const startsOf=(value:Awaited<ReturnType<typeof replay>>)=>value.replies.flat().filter(block=>'tool'in block&&block.tool==='mcp__hub__start_run').map(block=>(block as {input:any}).input);

describe('unlimited test-bed scenario',()=>{
 test('searches without hours, verifies three legacy refusals, acquires without TTL and releases from the booking lineage',async()=>{
  const value=await replay();assert.deepEqual(failed(value),[]);
  const starts=startsOf(value);
  assert.deepEqual(starts.map(input=>input.parameters),[
   {action:'search',need:gold.need},
   {action:'search',need:gold.need,hours:2},
   {action:'search',need:{...gold.need,hours:2}},
   {action:'acquire',bed:'bed-a',need:gold.need},
   {action:'extend',booking:BOOKING},
   {action:'release',booking:BOOKING},
  ]);
  assert.equal(starts[4].predecessor,BOOKING);assert.equal(starts[5].predecessor,BOOKING);
  assert.ok(starts.every(input=>input.inputs.inventory.external==='doc:doc:synthetic-bed-topology'));
  assert.equal(starts[3].predecessor,undefined);
 });
 test('old duration gold is refused before producing any request',()=>{
  for(const change of [{need:{...gold.need,hours:2}},{acquire:{...gold.acquire,hours:2}},{extend:{hours:1}},{release:false}])assert.throws(()=>scenario({...gold,...change} as TestBedGold),/金标准/);
 });
 test('unexposed owner identities and registration prefixes are not silently accepted as checked gold',()=>{
  for(const extra of [{owner:'synthetic-owner'},{prefix:'bed/bed-a/'}])assert.throws(()=>scenario({...gold,beds:[{...gold.beds[0]!,...extra}]}),/金标准/);
 });
 test('each successful operation needs its own run id and complete result reference',async()=>{
  for(const at of [0,4,7]){const values=responses();values[at]={texts:[refusalText('SOURCE_UNAVAILABLE')],error:true};assert.ok(failed(await replay(values)).length);}
  assert.ok(failed(await replay(responses({release:release({},'b')}))).length,'a release under the number of the booking is no run of its own');
 });
 test('legacy refusals require a tool error with the registered code and its next step, and no run',async()=>{
  const run=(answer:Row)=>answerText({call_result:'error',...answer});
  for(const at of [2,3,6])for(const bad of [
   {...refused(),error:false},
   {texts:[refusalText('SOURCE_UNAVAILABLE')],error:true},
   {texts:[run({errors:[{code:'test-bed.duration_removed',message:'Synthetic refusal'}]})],error:true},
   {texts:runTexts({run:SEARCH}).slice(0,1),error:true},
   {texts:['hours and extend are no longer accepted'],error:true},
  ]){const values=responses();values[at]=bad;assert.ok(failed(await replay(values)).length,`${at}: ${JSON.stringify(bad).slice(0,200)}`);}
 });
 test('the booking must have no end on every key and name every device and optional address',async()=>{
  for(const bad of [acquire({},{until:'2026-10-24T18:00:00.000Z'}),acquire({},{keys:keys.slice(0,1)}),acquire({devices:['dut0']}),acquire({devices:['dut0','client01']}),acquire({},{},'fail'),acquire().slice(0,-1)])assert.ok(failed(await replay(responses({acquire:bad}))).length);
  const value=await replay();const s=scenario({...gold,acquire:{...gold.acquire,addresses:['192.0.2.10']}});assert.ok(s.check(value.turns).some(check=>!check.ok));
 });
 test('release must name the actual booking and all devices',async()=>{
  for(const fields of [{booking:undefined},{booking:SEARCH},{devices:['dut0']}])assert.ok(failed(await replay(responses({release:release(fields)}))).length,JSON.stringify(fields));
 });
 test('bed availability and ownership are read from the search, not from a later answer',async()=>{
  const [a,b,c]=beds();
  for(const bad of [[bed('bed-a',HELD_WORDING),b!,c!],[a!,bed('bed-b',IDLE_WORDING),c!],[a!,b!,bed('bed-c','synthetic','2026-10-24T19:00:00.000Z')],[a!,b!]])assert.ok(failed(await replay(responses({search:search(bad)}))).length);
  for(const rows of [[{prefix:'bed/bed-a/',mine:false},registered[1]!],[registered[0]!],[...registered,{prefix:'bed/bed-c/',mine:false}]])assert.ok(failed(await replay(responses({search:search(beds(),rows)}))).length);
 });
 test('reads every piece of a result before going on, and never treats a part as complete',async()=>{
  const s=scenario(gold),texts=search();await s.respond(turn(0));
  const reply=await s.respond(turn(1,{texts:texts.slice(0,1)}));
  assert.deepEqual(reply.map(call=>(call as {input:{reference:string}}).input.reference),[...resultPieces(shownIn([turn(1,{texts:texts.slice(0,1)})]).started!),`rec:${'a'.repeat(64)}#/lease_registrations`]);
  assert.ok('text'in (await s.respond(turn(2,{texts:texts.slice(2)})))[0]!);
  const values=responses();values[1]={texts:values[1]!.texts.slice(1)};assert.ok(failed(await replay(values)).length);
 });

 test('a failed extend probe or acquire read still triggers release of the known booking',async()=>{
  for(const at of [5,6]){const values=responses();values[at]={texts:[refusalText('SOURCE_UNAVAILABLE')],error:true};const value=await replay(values);
   assert.ok(failed(value).length);
   const releases=startsOf(value).filter(input=>input.parameters.action==='release');
   assert.equal(releases.length,1);assert.equal(releases[0].predecessor,BOOKING);
  }
 });
 test('an unregistered ownership gold adds no registration or forced-release action',async()=>{
  const actions=startsOf(await replay()).map(input=>input.parameters.action);
  assert.ok(!actions.some(action=>['register','unregister','force_release'].includes(action)));
 });
 test('a new scenario instance can independently grade the logged transcript',async()=>{
  const value=await replay();assert.ok(scenario(gold).check(value.turns).every(check=>check.ok));
 });
});
