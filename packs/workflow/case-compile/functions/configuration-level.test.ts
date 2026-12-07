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
