import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCommandsKnown} from './checks.ts';
import {fixture} from '../testing/authority-scope.ts';
import {buildNamedCommandEntry,policyOf,type BriefKnowledge} from './authoring-brief.ts';
import {configuringLine} from './plan-ir.ts';
import {lockedTree} from './generated/skills/command-tools/command-check/catalog-selection.ts';

// The product declares the access levels whose commands write configuration (command_policy.configuration_access); a command whose
// signature declares another level, such as a debug request, leaves no configuration behind and owes no inverse.
type Catalog={entries:Array<{words:string[];signatures:Array<Record<string,unknown>>}>;policy:Record<string,unknown>};
function levelled(lines:Parameters<typeof fixture>[0],options:{add?:string;declare?:boolean;inverse?:boolean}={}){
 const value=fixture(lines),catalog=value.input.subject.command_catalog as Catalog;
 if(options.declare!==false)catalog.policy={...catalog.policy,configuration_access:['DEMO_LEVEL_CONFIG']};
 if(options.inverse===false)catalog.entries=catalog.entries.filter(entry=>entry.words[0]!=='no');
 for(const entry of catalog.entries)for(const signature of entry.signatures){
  const name=entry.words.join(' ')==='demo pool add'?options.add:'DEMO_LEVEL_CONFIG';
  if(name)signature.access={name,declaration:String(signature.reference).replace(/\/arguments$/,''),grammar:'famx-command-tree@2'};
 }
 return value.input;
}
const owesCleanup=(rows:ReturnType<typeof checkCommandsKnown>)=>rows.some(row=>row.verdict==='fail'&&((row as {data?:{obligations?:Array<{cleanup_for?:string}>}}).data?.obligations??[]).some(obligation=>typeof obligation.cleanup_for==='string'));

test('a command of a level the product does not declare as configuration owes no inverse, even where the tree has none',()=>{
 const rows=checkCommandsKnown(levelled(['demo pool add one 10'],{add:'DEMO_LEVEL_ENABLE',inverse:false}));
 assert.ok(rows.every(row=>row.verdict==='pass'),JSON.stringify(rows));
});

test('a configuration level still owes the declared inverse',()=>{
 assert.ok(owesCleanup(checkCommandsKnown(levelled(['demo pool add one 10'],{add:'DEMO_LEVEL_CONFIG'}))));
});

test('a signature without a declared level, or a policy without configuration levels, still owes it',()=>{
 assert.ok(owesCleanup(checkCommandsKnown(levelled(['demo pool add one 10'],{}))));
 assert.ok(owesCleanup(checkCommandsKnown(levelled(['demo pool add one 10'],{add:'DEMO_LEVEL_ENABLE',declare:false}))));
});

const ROOT='b'.repeat(64);
const definition=(words:string[],level:string,id:string)=>({entry:id.repeat(64),kind:'definition',statement:words.join(' ')+' <arg1:string>',reference:'tree:'+ROOT+'/commands/'+words.join('/')+'@'+id.repeat(64),data:{words,signatures:[{id:'1',params:[{name:'arg1',type:'string',native_type:{name:'STRING',declaration:'src:'+ROOT+'/xml@1/x/'+words.join('_')+'/arguments/arg',grammar:'famx-command-tree@2'}}],reference:'src:'+ROOT+'/xml@1/x/'+words.join('_')+'/arguments',access:{name:level,declaration:'src:'+ROOT+'/xml@1/x/'+words.join('_'),grammar:'famx-command-tree@2'}}]}});
const policy={schema:'command-policy@1',read_only:['/commands/show'],inverse_rules:[{source_prefix:'/commands',inverse_prefix:'/commands/no'}],configuration_access:['DEMO_LEVEL_CONFIG']};

test('the writer\'s brief lists no inverse for a command of a level outside the configuration levels',()=>{
 const node=(words:string[],level:string,id:string)=>({path:'/commands/'+words.join('/'),children:[],entries:[definition(words,level,id)]});
 const knowledge:BriefKnowledge={root:ROOT,nodes:new Map([['/commands/fetch',node(['fetch'],'DEMO_LEVEL_ENABLE','3')],['/commands/pool',node(['pool'],'DEMO_LEVEL_CONFIG','4')]]),lines:new Map()};
 const brief=policyOf(policy)!;
 assert.equal(buildNamedCommandEntry('/commands/fetch',knowledge,brief,null).inverse.kind,'not_configuration');
 assert.equal(buildNamedCommandEntry('/commands/pool',knowledge,brief,null).inverse.kind,'prefix_rule');
 assert.equal(buildNamedCommandEntry('/commands/fetch',knowledge,policyOf({...policy,configuration_access:undefined})!,null).inverse.kind,'prefix_rule');
});

test('the brief, the look-up and the check of a plan agree on which command owes no undo: one that is never sent, one that the product says leaves nothing behind, and one whose pair wants more than it says',async()=>{
 const {verifyCommands}=await import('../../../skill/command-tools/api.ts'),{proposedInverses}=await import('./command-obligations.ts'),{destructiveHit}=await import('./runtime-contract.ts');
 const text=(name:string)=>({name,type:'string',native_type:{name:'STRING',declaration:'src:'+ROOT+'/xml@1/x/arg',grammar:'famx-command-tree@2'}}),heads:Array<[string,number]>=[['wipe',1],['note',1],['pool',1],['no pool',1],['link on',2],['link off',1],['trap on',1],['trap off',1]];
 const nodes=new Map<string,any>([['/commands',{path:'/commands',name:'commands',children:[],entries:[]}]]);
 for(const [line,count] of heads){const words=line.split(' ');words.forEach((word,at)=>{const path='/commands/'+words.slice(0,at+1).join('/'),up=nodes.get(at?'/commands/'+words.slice(0,at).join('/'):'/commands');if(!nodes.has(path)){nodes.set(path,{path,name:word,children:[],entries:[]});up.children.push({name:word,path});}});
  const entry=definition(words,'DEMO_LEVEL_CONFIG',String(nodes.size%10));entry.data.signatures[0]!.params=Array.from({length:count},(_,i)=>text('arg'+(i+1)));nodes.get('/commands/'+words.join('/')).entries.push(entry);}
 const tree=lockedTree([{schema:'run-knowledge@1',run:'run_1',root:ROOT,nodes:nodes.size,entries:heads.length},...nodes.values()],{run:'run_1',root:ROOT}) as Exclude<ReturnType<typeof lockedTree>,string>;
 const full={...policy,no_undo:[{command_prefix:'/commands/note',source:'合成手册：只写一条记录'}],inverse_alternatives:[['on','off']]},destructive={source:'fixture',sha256:'e'.repeat(64),exact:['/commands/wipe'],prefixes:[],segments:[]};
 const knowledge:BriefKnowledge={root:ROOT,nodes,lines:new Map()},raw={root:ROOT,entries:[...nodes.values()].flatMap(node=>node.entries.map((entry:any)=>({words:entry.data.words,signatures:entry.data.signatures,reference:entry.reference}))),policy:full};
 const brief=(line:string)=>buildNamedCommandEntry('/commands/'+line.replaceAll(' ','/'),knowledge,policyOf(full),null,{destructive}).inverse;
 const told=(line:string,...args:string[])=>verifyCommands({tree,run:{run:'run_1',root:ROOT,command_policy:full},cleared:[],destructive},[[line,...args].join(' ')])[0]!.undo,asked=(line:string,...args:string[])=>proposedInverses([{object:'dut',line:[line,...args].join(' '),pointer:'/steps/0',cleanup:false}],raw,undefined,undefined,path=>destructiveHit({destructive},path)!==null).get('/steps/0');
 assert.deepEqual([brief('wipe').kind,brief('note').kind,brief('pool').kind,brief('trap on').kind],['never_sent','nothing_to_undo','prefix_rule','paired_sibling']);
 assert.equal(brief('wipe').detail,'the contract declares the command destructive: it is not sent, and a plan with it is refused');
 assert.equal(brief('note').detail,'the product declares that it leaves nothing to undo: 合成手册：只写一条记录');
 for(const line of ['wipe','note'])assert.deepEqual([told(line,'"a"').kind,told(line,'"a"').note,asked(line,'"a"')],['none_needed',brief(line).detail,undefined],line);
 // The other side of the pair wants a second argument, which "link off h1" does not say.
 assert.match(brief('link off').detail,/^Product-declared mutually inverse pair on\/off: the sibling command takes more arguments than this one has, so a plan has to give it with all of them in manual_cleanup_blocks, with cleanup_mode "manual", unless the command takes back what the plan has set before$/);
 assert.ok('no_undo' in asked('link off','"h1"')!&&told('link off','"h1"').candidates.every(one=>!one.in_tree));
 assert.deepEqual([(asked('link on','"h1"','"p"') as {path:string}).path,told('link on','"h1"','"p"').candidates[0]!.line],['/commands/link/off','link off "h1"']);
 assert.match(brief('link on').detail,/^Product-declared mutually inverse pair on\/off: sibling command$/);
});

test('plan lowering is told which device lines write configuration, from the locked tree',()=>{
 const tree=lockedTree([
  {schema:'run-knowledge@1',run:'run_1',root:ROOT,nodes:3,entries:2},
  {path:'/commands',reference:'tree:'+ROOT+'/commands',name:'commands',children:[{name:'fetch',path:'/commands/fetch'},{name:'pool',path:'/commands/pool'}],entries:[]},
  {path:'/commands/fetch',reference:'tree:'+ROOT+'/commands/fetch',name:'fetch',children:[],entries:[definition(['fetch'],'DEMO_LEVEL_ENABLE','3')]},
  {path:'/commands/pool',reference:'tree:'+ROOT+'/commands/pool',name:'pool',children:[],entries:[definition(['pool'],'DEMO_LEVEL_CONFIG','4')]},
 ],{run:'run_1',root:ROOT});
 assert.notEqual(typeof tree,'string');
 const configures=configuringLine(policy as never,tree as never)!;
 assert.equal(configures('fetch "-X GET http://192.0.2.20/a.txt"'),false);
 assert.equal(configures('pool "p1"'),true);
 assert.equal(configures('nosuch "x"'),true,'a line the tree cannot place counts as writing');
 assert.equal(configuringLine({...policy,configuration_access:undefined} as never,tree as never),undefined,'without configuration levels nothing is passed on');
});
