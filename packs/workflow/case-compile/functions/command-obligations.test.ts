// What a plan owes for the commands it sends, in the words of both readers. Synthetic commands only; the catalog is that of testing/inverse-alternatives.ts.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {commandObligations,type Operation,type UndoneConfiguration,type UndoOfPlan} from './command-obligations.ts';
import type {PlanSlots,PlanStep} from './slots.ts';
import {undosOfPlanText} from './checks.ts';
import {ROOT,catalog,cleanup,policy} from '../testing/inverse-alternatives.ts';
import {saidToBoth} from '../testing/both-readers.ts';

type Line=string|{line:string;cleanup:true};
const native=(type:string,values?:string[])=>({name:'p',type,...(values?{values}:{}),native_type:{name:type.toUpperCase(),declaration:`src:${ROOT}/xml@1/x/arg`,grammar:'synthetic-tree@1'}});
/** The catalog with other signatures or more commands: each command with the parameter types of its signatures. */
function catalogWith(commands:Record<string,unknown[][]>,rules:Record<string,unknown>={}){
 const added=Object.entries(commands).map(([words,signatures])=>({words:words.split(' '),reference:`tree:${ROOT}/commands/${words.replaceAll(' ','/')}`,signatures:signatures.map((params,i)=>({id:String(i),reference:`src:${ROOT}/xml@1/x/${words.replaceAll(' ','_')}/${i}`,params}))}));
 return {...catalog,policy:{...policy,...rules},entries:[...catalog.entries.filter(entry=>!Object.hasOwn(commands,entry.words.join(' '))),...added]};
}
function gapsOf(lines:readonly Line[],raw:unknown=catalog,more:{texts?:string[];runner?:unknown;steps?:Partial<PlanStep>[];undos?:UndoOfPlan[];undone?:UndoneConfiguration[]}={}){
 const steps=lines.map((value,i)=>({object:'D',method:'m',args:[typeof value==='string'?value:value.line],keywords:{},...(typeof value==='string'?{}:{cleanup:true}),...more.steps?.[i]}));
 const operations:Operation[]=steps.flatMap((step,i)=>step.object==='D'&&step.args[0]?[{line:step.args[0],pointer:`/steps/${i}/args/0`,object:'D',cleanup:step.cleanup===true}]:[]);
 return commandObligations(operations,{bucket:'b',blocks:[],expects:[],replacements:[],steps} as PlanSlots,raw,more.texts??[],more.runner as never,undefined,more.undone,undefined,undefined,undefined,more.undos);
}
const POOL='demo pool add a 1',UNDO='no demo pool add a';

test('a command of the author that the plan leaves out is said to both readers',()=>{
 saidToBoth(gapsOf([],null,{texts:[POOL]}),['缺锁定目录，无法检查作者命令义务']);
 saidToBoth(gapsOf([],catalog,{texts:[POOL]}),['可以改参数，不可以删命令：/commands/demo/pool/add 作者 1 次、自动化用例 0 次，尚缺 1 次']);
 saidToBoth(gapsOf([],catalog,{texts:['demo pool add 一个池']}),['可以改参数，不可以删命令：作者写了命令 demo pool add（没有写出参数）1 次，自动化用例里这条命令 0 次，尚缺 1 次；换成别的命令不算']);
 const passed=gapsOf([POOL],{...catalog,missing:'目录读取失败'});assert.deepEqual([passed[0]!.message,passed[0]!.english],['目录读取失败','目录读取失败'],'the reason why the catalog is missing is passed on in the words it came in');
});

test('a cleanup that is missing, wrong or cannot be written is said to both readers',()=>{
 const {policy:_,...bare}=catalog;
 saidToBoth(gapsOf([POOL],bare),['缺锁定根的产品命令范围与撤销命令声明；下一步：产品包作者声明产品命令范围与撤销命令后，由管理员重新生成该构建的手册和命令树并再检查']);
 saidToBoth(gapsOf([POOL,cleanup(UNDO),'ls'],catalog,{steps:[{},{},{object:'host'}]}),['清理段必须是末尾连续步骤，执行步骤不能放在清理段之后']);
 saidToBoth(gapsOf([POOL,cleanup('')],catalog,{steps:[{},{restore_for:1}]}),['缺同设备、逆序且绑定该配置的捕获恢复守卫']);
 saidToBoth(gapsOf(['demo both on enable'],catalogWith({'demo both':[[native('enum',['on','off']),native('enum',['enable','disable'])]]})),['声明的枚举互逆不能在同一签名中得到唯一完整身份；下一步由产品包作者修正互逆声明或命令树后重核']);
 saidToBoth(gapsOf(['demo feature on']),['配置命令 /commands/demo/feature 缺同设备、逆序的清理操作（声明的枚举互逆：demo feature off）']);
 const own=(path:string,why:string,name='',received='')=>`产品没有给出配置命令 ${path} 的撤销命令：${why}。执行器的清理规则也没有写到它，所以撤销命令要由自动化用例给出：同一设备上、放在逆序位置的一条配置命令，锁定命令树能完整解析，${why.includes('写不成完整的命令')?`就是 ${why.split(' ')[1]}，参数写全，对象是这一行写到的，`:name&&`参数里有${name}，`}并且不是自动化用例里别的命令的撤销命令${received&&`；收到的是“${received}”`}`;
 saidToBoth(gapsOf(['demo lamp dim']),[own('/commands/demo/lamp/dim','产品没有为它声明唯一的撤销命令规则')]);
 saidToBoth(gapsOf(['demo lamp dim'],catalogWith({},{inverse_rules:[{source_prefix:'/commands/demo/lamp',inverse_prefix:'/commands/no/demo/lamp'}]})),[own('/commands/demo/lamp/dim','产品规则给出的撤销命令 /commands/no/demo/lamp/dim 不在锁定命令树里')]);
 saidToBoth(gapsOf([POOL]),['配置命令 /commands/demo/pool/add 缺同设备、逆序的清理操作 /commands/no/demo/pool/add（清理命令必须由锁定树完整解析）']);
 // Both undo commands are there, one before the other: only their order is wrong.
 const swapped=gapsOf([POOL,'demo feature on',cleanup('no demo pool add a'),cleanup('demo feature off')]);
 assert.deepEqual(swapped.map(gap=>gap.english),['the undo "demo feature off" of "demo feature on" is written, but not at its place: on one device, what was configured later is undone first',`the undo "no demo pool add a" of "${POOL}" is written, but not at its place: on one device, what was configured later is undone first`]);
 // One undo command is missing or one is too many, and the others stand in the right order: only that one is named.
 const FEATURE='配置命令 /commands/demo/feature 缺同设备、逆序的清理操作（声明的枚举互逆：demo feature off）',off=cleanup('demo feature off'),shut=cleanup('demo relay disable');
 saidToBoth(gapsOf([POOL,'demo feature on',cleanup(UNDO)]),[FEATURE]);
 saidToBoth(gapsOf([POOL,'demo feature on','demo relay enable',shut,cleanup(UNDO)]),[FEATURE]);
 for(const undos of [[shut,off,cleanup(UNDO)],[off,shut,cleanup(UNDO)],[off,cleanup(UNDO),shut]])saidToBoth(gapsOf([POOL,'demo feature on',...undos]),['清理段含没有对应执行命令的额外配置操作：“demo relay disable”不是本设备任何配置的声明撤销命令']);
 assert.deepEqual(gapsOf([POOL,'demo feature on','demo relay enable',cleanup(UNDO),off]).map(gap=>/ has no cleanup | is written, but not at its place/.exec(gap.english)?.[0]),[' has no cleanup ',' is written, but not at its place',' is written, but not at its place'],'one is missing, and the other two stand in the wrong order');
 saidToBoth(gapsOf([POOL,cleanup('no demo pool add b')]),['配置命令 /commands/demo/pool/add 在逆序位置的清理参数不等于声明的前导身份参数：no demo pool add a']);
 const open={inverse_rules:[{source_prefix:'/commands/demo/pool',inverse_prefix:'/commands/no/demo/pool'}]};
 const several=gapsOf([POOL,cleanup('no demo pool add b')],catalogWith({'no demo pool add':[[native('string')],[native('string'),native('int')]]},open));
 saidToBoth(several,['配置命令 /commands/demo/pool/add 在逆序位置的清理应是下面之一：no demo pool add a；no demo pool add a 1']);
 assert.match(several[0]!.english!,/ has to be one of: "no demo pool add a"; "no demo pool add a 1"$/);
 saidToBoth(gapsOf([POOL,cleanup('no demo pool add 5')],catalogWith({'no demo pool add':[[native('int')]]})),[own('/commands/demo/pool/add','产品规则给出的撤销命令 /commands/no/demo/pool/add 用这条命令的参数写不成完整的命令','“a”','no demo pool add 5')]);
});

test('a removal under another name takes back the earlier command on the same object that has all its words, and what else is set on the object has an undo of its own',()=>{
 const both={inverse_alternatives:[['on','off']],inverse_rules:[{source_prefix:'/commands',inverse_prefix:'/commands/no'},{source_prefix:'/commands/no',inverse_prefix:'/commands'}]},one=[[native('string')]],two=[[native('string'),native('int')]];
 const raw=catalogWith({'demo box':one,'no demo box':one,'demo box colour':one,'demo key import':two,'demo key activate':two,'no demo key':two,'demo note':one,'demo speed fast':[[]],'demo speed slow':[[]],'no demo speed':[[]],'demo echo on':[[]],'demo echo off':[[]],'no demo echo':[[]]},both);
 const told=(...lines:Line[])=>{const undos:UndoOfPlan[]=[];assert.deepEqual(gapsOf(lines,raw,{undos}),[],lines.join(' | '));return undos.map(({line,undo})=>[line,undo]);};
 assert.deepEqual(told('demo key import a 1','demo key activate a 1','no demo key a 1'),[['demo key import a 1','no demo key a 1'],['demo key activate a 1','no demo key a 1']]);
 // Whether the colour of the box and its other key go with the box, no program can say.
 const onTheBox=['demo box a','demo key import a 1','demo key import a 2','no demo key a 2','demo box colour a'];
 assert.deepEqual(gapsOf([...onTheBox,cleanup('no demo box a')],raw).map(gap=>/^the product gives no undo command for (\S+): .* No rule of the executor clears it either, so the plan has to give one: /.exec(gap.english)?.[1]),['/commands/demo/box/colour','/commands/demo/key/import']);
 assert.deepEqual([told('demo speed fast','no demo speed'),told('demo echo off','no demo echo')],[[['demo speed fast','no demo speed']],[]],'without an object the words are all there is; and off has an undo of the product, which this plan does not need');
 for(const lines of [['no demo key a 1'],['demo note a','demo key import b 1','no demo key a 1'],['no demo key a 1','demo key import a 1'],['demo speed fast','no demo key a 1']])assert.match(gapsOf(lines,raw).map(gap=>gap.english).join(' | '),/(?:^| \| )the product gives no undo command for \/commands\/no\/demo\/key: /,lines.join(' | '));
});

test('a closer rule of the product gives a thing its undo: that one takes back all that made it, and nothing else that begins with the same word is one',()=>{
 const one=[[native('string')]],rules={inverse_rules:[{source_prefix:'/commands',inverse_prefix:'/commands/no'},{source_prefix:'/commands/no',inverse_prefix:'/commands'},{source_prefix:'/commands/demo/host/make',inverse_prefix:'/commands/wipe/demo/host',leading_parameters:1}]};
 const raw=catalogWith({'demo host make':[[native('string'),native('string')]],'no demo host make':[[native('string')],[native('string'),native('string')]],'wipe demo host':one,'wipe demo vlan':[[]],'demo host level':one,'demo vlan':[[native('int')]],'no demo vlan':[[native('int')]]},rules),make='demo host make h v',wipe=cleanup('wipe demo host h');
 for(const [line,path] of [['wipe demo vlan','/commands/wipe/demo/vlan'],['wipe demo host other','/commands/wipe/demo/host']] as const)assert.deepEqual(gapsOf([line],raw).map(gap=>/^the product gives no undo command for (\S+): .* so the plan has to give one: /i.exec(gap.english)?.[1]),[path]);
 for(const lines of [[make,'wipe demo host h'],[make,wipe]])assert.deepEqual(gapsOf(lines,raw),[]);
 // To take the plan's own host away by its general name owes no undo that would make it again, and the undo of the closer rule stays: it removes what may be left.
 for(const removal of ['no demo host make h','no demo host make h v']){
  assert.deepEqual(gapsOf([make,removal,wipe],raw),[]);
  assert.deepEqual(gapsOf([make,'demo host level h',removal,wipe],raw).map(gap=>gap.english.startsWith('the product gives no undo command for /commands/demo/host/level: ')),[true],'what was set on the host is another matter');
  assert.deepEqual(gapsOf([make,removal],raw).map(gap=>gap.english.includes('/commands/wipe/demo/host')),[true],removal);
 }
 assert.ok(gapsOf([make,'no demo host make other',wipe],raw).length,'the host of another');
 // The undo names the host and not the command that made it: one takes back both, and shows that the host is gone.
 const twice=['demo host make h',make],two=catalogWith({'demo host make':[[native('string')],[native('string'),native('string')]],'no demo host make':[[native('string')],[native('string'),native('string')]],'wipe demo host':one},rules);
 for(const [lines,literals] of [[[...twice,'wipe demo host h'],[['h']]],[[...twice,'demo host make other','wipe demo host h',cleanup('wipe demo host other')],[['h'],['other']]]] as Array<[Line[],string[][]]>){
  const undone:UndoneConfiguration[]=[];assert.deepEqual([gapsOf(lines,two,{undone}),undone.map(row=>row.literals)],[[],literals],lines.join(' | '));
 }
});

/** Commands of every kind that a removal could be taken for the undo of. "wipe demo host" takes a host away, by a rule of its own and in another name; the other undos are "no" before the name, or the other member of a pair. */
const mixed=()=>{
 // A bare number is no text here, as on a device that tells the two apart.
 const s=()=>native('string'),n=()=>native('int'),lexer={quote_chars:['"'],backslash_escape:false,quoted_native_types:['STRING'],unquoted_native_patterns:{STRING:{global:'^[A-Za-z0-9.:/_-]+$'}},untracked_unquoted_forbid_patterns:{STRING:['^[0-9]{1,10}$']}};
 const rules={lexer,inverse_alternatives:[['on','off']],inverse_rules:[{source_prefix:'/commands',inverse_prefix:'/commands/no'},{source_prefix:'/commands/no',inverse_prefix:'/commands'},{source_prefix:'/commands/demo/host/make',inverse_prefix:'/commands/wipe/demo/host',leading_parameters:1},{source_prefix:'/commands/demo/sync/to',inverse_prefix:'/commands/demo/sync/back',leading_parameters:1}]};
 const raw=catalogWith({'demo host make':[[s(),s()]],'wipe demo host':[[s()]],'demo auth key on':[[s()]],'demo auth key off':[[s()]],'demo import key':[[s(),s()]],'no demo key':[[s()]],'demo import cert':[[s()],[s(),n()]],'demo activate cert':[[s(),n()]],'no demo cert':[[s(),n()]],'demo role user':[[s(),s()]],'no demo role user':[[s(),s()]],
  'demo least':[[s(),n()]],'no demo least':[[s()]],'demo limit real':[[n(),s()]],'no demo limit real':[[s()]],'demo gate off':[[s()]],'demo gate on':[[s(),n()]],'demo clock off':[[]],'demo clock on':[[],[n()]],'demo proto':[[s(),s()]],'demo cipher':[[s(),s()]],'demo sync to':[[s()]],'demo sync increment to':[[s()]],'demo sync back':[[s()]],'demo host real':[[s(),s()]],'no demo other':[[s()]],'export demo cert':[[s(),n()]],'demo import mark':[[s(),{...n(),optional:true,default:'1'}]],'no demo mark':[[s(),n()]],'demo activate mark':[[s(),n()]],'demo entry':[[s(),s(),s()]],'no demo entry':[[s(),s(),{...s(),native_type:{...s().native_type,name:'XSTRING'}}],[s(),n()]],'demo import root':[[s(),s()]],'no demo root':[[s(),{...n(),optional:true}]],'demo clear box':[[s()]],'wipe demo box':[[s()]],'wipe demo all':[[]],'demo log host':[[s()],[s(),n()],[s(),n(),s()]],'no demo log host':[[s()],[s(),n()],[s(),n(),s()]],'no demo host real':[[s(),s()]],'demo host on':[[s()]],'demo host off':[[s()]],'demo limit':[[n()]],'no demo limit':[[s()]]},rules);
 return (lines:Line[],runner?:unknown)=>{const undos:UndoOfPlan[]=[],gaps=gapsOf(lines,raw,{undos,runner}).map(gap=>gap.english);return {gaps,told:undos.map(({line,undo})=>[line,undo])};};
};
test('a removal is taken for the undo of what it can have made, and for nothing else about the same name',()=>{
 const check=mixed(),missing=(path:string)=>new RegExp(`^the product gives no undo command for /commands/${path}: `);
 // A switch of a user is not what made the key of the user: it keeps its own undo.
 const keys=['demo auth key on u','demo import key u f','no demo key u'];
 assert.deepEqual(check(keys).gaps.map(gap=>gap.includes('"demo auth key off u"')),[true]);
 assert.deepEqual(check([...keys,cleanup('demo auth key off u')]),{gaps:[],told:[['demo import key u f','no demo key u']]});
 // Another index is another thing. One that only the removal says is the default of the other.
 for(const [first,right] of [['demo import cert v 1',true],['demo import cert v',true],['demo import cert v 2',false]] as const){const {gaps}=check([first,'no demo cert v 1']);assert.deepEqual([gaps.length>0,gaps.some(gap=>missing('no/demo/cert').test(gap))],[!right,!right],first);}
 assert.deepEqual(check(['demo import cert v 1','demo activate cert v 1','no demo cert v 1']).told,[['demo import cert v 1','no demo cert v 1'],['demo activate cert v 1','no demo cert v 1']]);
 // What stands between a setting and its undo is no part of the setting: the user and the host are those of the environment.
 for(const [lines,path] of [[['demo role user u r','no demo key u','no demo role user u r'],'no/demo/key'],[['demo least v 1','no demo cert v 1','no demo least v'],'no/demo/cert']] as const)assert.deepEqual(check([...lines]).gaps.map(gap=>missing(path).test(gap)),[true],lines.join(' | '));
 // The host of the plan is another matter, whatever put the certificate on it.
 assert.deepEqual(check(['demo host make h v','no demo cert h 1',cleanup('wipe demo host h')]),{gaps:[],told:[]});
 // "wipe demo host" takes any host of the plan away, whichever command made it. One that switches a host made none.
 const real='demo host real h r';
 for(const removal of ['wipe demo host h','no demo cert h 1'])assert.deepEqual([check([real,removal,cleanup('no demo host real h r')]),check([removal,real,cleanup('no demo host real h r')]).gaps.length,check(['demo host on h',removal,cleanup('demo host off h')]).gaps.length],[{gaps:[],told:[]},1,1],removal);
 // Where the product gives the undo, that one counts, and no removal of the same name with other arguments.
 for(const other of ['no demo entry a 4','no demo entry a b d'])assert.equal(check(['demo entry a b c',other]).gaps.length,2,other);
 // One removal takes back both, also where the lines do not say as much; by a number it takes one of two that say none.
 assert.deepEqual(check(['demo import mark m','demo activate mark m 1','no demo mark m 1']),{gaps:[],told:[['demo import mark m','no demo mark m 1'],['demo activate mark m 1','no demo mark m 1']]});
 assert.deepEqual([check(['demo import root a x','demo import root a y','no demo root a 2','no demo root a 1']).gaps,check(['demo import root a x','demo import root a y','no demo root a 2']).gaps.length,check(['demo import root a x','demo import root a y','no demo root a']).gaps],[[],1,[]]);
 // The declared undo of one command takes back another that has all the words of that one.
 for(const lines of [['demo sync to a','demo sync increment to a'],['demo sync increment to a','demo sync to a']])assert.deepEqual(check([...lines,'demo sync back a']),{gaps:[],told:[['demo sync increment to a','demo sync back a']]});
 assert.deepEqual(check(['demo sync increment to a','demo sync back a']),{gaps:[],told:[['demo sync increment to a','demo sync back a']]});
 assert.equal(check(['demo sync back a']).gaps.length,1);
});

test('a removal and an undo by hand are about the thing itself, and not about what has its name or a word in common with it',()=>{
 const check=mixed(),refused=(lines:Line[])=>check(lines).gaps.map(gap=>/(?:gives no undo command for|command) (\/commands\/\S+?):? /.exec(gap)?.[1]);
 // Another kind of thing with the name of the host; a certificate that was only exported; the mark at the index that the tree gives where the command says none.
 assert.deepEqual(refused(['demo host make h v','no demo other h',cleanup('wipe demo host h')]),[],'the first word of both is the same, and more is not known');
 assert.deepEqual(refused(['export demo cert v 1','no demo cert v 1']),['/commands/no/demo/cert','/commands/export/demo/cert']);
 assert.deepEqual([refused(['demo import mark m','no demo mark m 1']),refused(['demo import mark m','no demo mark m 2']).length],[[],2]);
 // What takes something away is not set back by taking another thing away, and a command without arguments not by any command.
 assert.equal(refused(['wipe demo box g8',cleanup('wipe demo box g9')]).length,1);
 assert.deepEqual([refused(['wipe demo all',cleanup('demo proto a b')]),refused(['wipe demo all',cleanup('export demo cert v 1')]).length],[[],0]);
 // One removal does not undo another.
 assert.equal(refused(['no demo cert e 1',cleanup('no demo role user e r')]).length,1);
 // The undo that a command of the body has had already is not that of another command.
 assert.equal(refused(['demo host make h v','wipe demo host h','demo proto h a',cleanup('wipe demo host h')]).length,1);
 // Each form of an undo is one of them, also the third.
 for(const undo of ['demo log host a 5 b','demo log host a 5','demo log host a'])assert.deepEqual(refused(['no demo log host a 5 b',cleanup(undo)]),[],undo);
});

test('an undo by hand goes to the command that has to have one, and else to the one that is most like it',()=>{
 const check=mixed();
 // The plan made the host, so what it takes from it needs no undo, and the setting does; and of a command that the plan repeats, the last one.
 for(const lines of [['demo proto h a','no demo cert h 1'],['no demo cert h 1','demo proto h a']])assert.deepEqual(check(['demo host make h v',...lines,cleanup('demo proto h c'),cleanup('wipe demo host h')]),{gaps:[],told:[['demo proto h a','demo proto h c']]},lines.join(' | '));
 assert.deepEqual(check(['demo proto e a','demo proto e a','demo cipher e x',cleanup('demo cipher e y'),cleanup('demo proto e z')]),{gaps:[],told:[['demo cipher e x','demo cipher e y'],['demo proto e a','demo proto e z']]});
 assert.deepEqual(check(['demo proto e a','demo cipher e b',cleanup('demo proto e c')]).gaps.length,1,'one undo stands for one command');
});

test('an undo by hand of what the executor clears is taken, and stands for no other command',()=>{
 const check=mixed(),runner={source:'fixture/clear',sha256:'a'.repeat(64),pinned:true,objects:['D'],rules:[{prefixes:['demo import cert','demo activate cert'],line:7}]},certs=['demo import cert v 1','demo activate cert v 1'],off=cleanup('no demo cert v 1'),back=cleanup('demo proto v b');
 for(const lines of [certs,[...certs,off]])assert.deepEqual(check(lines,runner),{gaps:[],told:[]});
 for(const undos of [[off,back],[back,off],[back]])assert.deepEqual(check([...certs,'demo proto v a',...undos],runner),{gaps:[],told:[['demo proto v a','demo proto v b']]});
 assert.deepEqual(check([...certs,'demo proto v a',off],runner).gaps.map(gap=>gap.startsWith('the product gives no undo command for /commands/demo/proto: ')),[true]);
 // Where the executor clears only one of the two, the undo is that of the other.
 assert.deepEqual(check([...certs,off],{...runner,rules:[{prefixes:['demo import cert'],line:7}]}),{gaps:[],told:[['demo activate cert v 1','no demo cert v 1']]});
 assert.equal(check([...certs,cleanup('no demo cert v 2')],runner).gaps.length,1,'of another certificate');
 // An undo of another name is passed over as well, wherever it stands, and none is taken from the command that needs it.
 const other=cleanup('demo cipher v x');
 for(const undos of [[other],[other,off]])assert.deepEqual(check([...certs,...undos],runner),{gaps:[],told:[]});
 for(const undos of [[other,back],[back,other]])assert.deepEqual(check([...certs,'demo proto v a',...undos],runner),{gaps:[],told:[['demo proto v a','demo proto v b']]});
});

test('an undo that the product names and that takes more or other arguments than the line is asked for, and is taken where the plan sends it whole',()=>{
 const check=mixed();
 for(const [line,undo,named] of [['demo limit real 3 r','no demo limit real r','/commands/no/demo/limit/real'],['demo gate off v','demo gate on v 1','/commands/demo/gate/on']] as const){
  assert.deepEqual(check([line]).gaps.map(gap=>gap.includes(`Accepted is a configuring command of the locked command tree on the same device that is ${named} with all its arguments`)),[true],`${line}: ${check([line]).gaps.join()}`);
  for(const plan of [[line,undo],[line,cleanup(undo)]])assert.deepEqual(check(plan),{gaps:[],told:[[line,undo]]},`${line} | ${undo}`);
  assert.equal(check([line,cleanup(undo.replace(/[rv](?= |$)/,'x'))]).gaps.length>0,true,'about another one');
 }
 // A value without a name fills no undo that the product names by one: the same command with another value sets it back.
 assert.deepEqual(check(['demo limit 5',cleanup('demo limit 7')]),{gaps:[],told:[['demo limit 5','demo limit 7']]});
 assert.deepEqual([[],[cleanup('no demo limit r')]].map(undo=>check(['demo limit 5',...undo]).gaps.map(gap=>gap.includes(' that is this command with another value and is the undo of no other command'))),[[true],[true]]);
 // Turned off and on again with a value, the switch is left on: each has its own undo, and the last one sent is on.
 assert.equal(check(['demo clock off','demo clock on 4']).gaps.length,2);assert.deepEqual(check(['demo clock off','demo clock on 4',cleanup('demo clock off'),cleanup('demo clock on')]).gaps,[]);
});

test('an undo that belongs to a command of its own as well stands in the plan once for each',()=>{
 const rules={inverse_rules:[{source_prefix:'/commands/demo/sync/to',inverse_prefix:'/commands/demo/sync/back',leading_parameters:1}]},one=[[native('string')]],raw=catalogWith({'demo sync to':one,'demo sync more':one,'demo sync back':one},rules),back=cleanup('demo sync back a');
 const undos:UndoOfPlan[]=[];assert.deepEqual([gapsOf(['demo sync to a','demo sync more a',back,back],raw,{undos}),undos.map(({line,undo})=>[line,undo])],[[],[['demo sync more a','demo sync back a']]]);
 assert.equal(gapsOf(['demo sync to a','demo sync more a',back],raw).length,1);
});

test('people read of an undo that the plan gives itself that nobody has checked it',()=>{
 const row=(line:string,undo:string):UndoOfPlan=>({pointer:'/steps/0/args/0',object:'D',line,undo,undo_pointer:'/steps/1/args/0'});
 assert.equal(undosOfPlanText([]),'');
 assert.equal(undosOfPlanText([row('u','v')]),'；产品没有给出 1 条配置命令的撤销命令，用的是自动化用例自己给出的，程序没有检查它是否真的撤销了这条配置：D 的“u”用“v”');
 const many=undosOfPlanText(Array.from({length:7},(_,n)=>row(`u${n}`,`v${n}`)));
 assert.deepEqual([(many.match(/”用“/g)??[]).length,many.endsWith(' 等 7 条')],[5,true],many);
});

test('of a plan with very many commands it is said which undo was not looked up, and no undo is demanded that the tree does not have',()=>{
 const rules={inverse_rules:[{source_prefix:'/commands/demo',inverse_prefix:'/commands/no/demo'}]},raw=catalogWith({'demo host':[[native('string')]],'no demo host':[[native('string')]],'demo level':[[native('string')]]},rules);
 const hosts=(n:number)=>Array.from({length:n},(_,k)=>`demo host h${k}`),undone=(n:number)=>hosts(n).reverse().map(line=>cleanup(`no ${line}`));
 for(const n of [10,50])assert.deepEqual(gapsOf([...hosts(n),'demo level x',...undone(n)],raw).map(gap=>/^the product gives no undo command for (\S+): /.exec(gap.english)?.[1]),['/commands/demo/level'],`${n} hosts: their undos stand in the plan, so the one of the level has room`);
 const said=gapsOf([...hosts(118),'demo level x','demo level y'],raw).filter(gap=>gap.message.includes('/commands/no/demo/level')||gap.message.includes('/commands/demo/level'));
 assert.ok(said.length&&said.every(gap=>/^the plan and its author have so many different device commands that this check did not look up whether the tree has an undo for \/commands\/demo\/level: it takes 128 lines at most/.test(gap.english)),JSON.stringify(said));
});

test('a cleanup at the wrong place is said to both readers, and the English one names the other step by its pointer',()=>{
 const origins=[{origin:'/blocks/4/call'},{origin:'/blocks/5/call'},{origin:'/blocks/6/call'}];
 for(const [steps,at] of [[undefined,'/steps/0'],[origins,'/blocks/4/call']] as const){
  const late=gapsOf([POOL,cleanup(UNDO),cleanup(UNDO)],catalog,{steps:steps as never});
  saidToBoth(late,['清理步骤是第 1 步配置“demo pool add a 1”的撤销命令，但不在同一设备的逆序位置：同一设备上后执行的配置先清理']);
  assert.equal(late[0]!.english,`this cleanup undoes "demo pool add a 1" at ${at}, but not at its place in reverse order: on one device, what was configured later is cleaned up first`);
  const runner={source:'fixture/clear',sha256:'a'.repeat(64),pinned:true,objects:['D'],rules:[{prefixes:['demo switch'],clears:['clear demo all'],line:7}]};
  const cleared=gapsOf(['demo switch on','clear demo all','demo switch off'],catalogWith({'clear demo all':[[]]},{read_only:['/commands/clear']}),{runner,steps:steps as never});
  saidToBoth(cleared,['清除“clear demo all”之前必须先执行同设备的产品声明撤销命令“demo switch off”；第 1 步“demo switch on”仍未撤销']);
  assert.ok(cleared[0]!.english!.endsWith(`"demo switch on" at ${at} is not undone yet`),cleared[0]!.english);
 }
});

test('a cleanup that is not the plan\'s to write is said to both readers',()=>{
 const runner={source:'fixture/clear',sha256:'a'.repeat(64),pinned:true,objects:['D'],order:{rule_match:'first_hit',tail:['clear demo lamp'],before:[]},rules:[{prefixes:['demo pool'],line:null},{prefixes:['demo lamp'],clears:['clear demo lamp'],line:7}]};
 saidToBoth(gapsOf([cleanup('demo lamp dim')],catalog,{runner}),['清理段中的“demo lamp dim”不能放在撤销命令里：这一步由执行器在清理时做（规则 2，fixture/clear 第 7 行，前缀“demo lamp”，清理命令 “clear demo lamp”，在清理的末尾执行），若用例过程本身需要执行则写成普通步骤；这里删掉这步（草稿里是 manual_cleanup_blocks）']);
 saidToBoth(gapsOf([cleanup(UNDO)]),['清理段含没有对应执行命令的额外配置操作：“no demo pool add a”不是本设备任何配置的声明撤销命令']);
 saidToBoth(gapsOf([POOL,cleanup('no demo pool add b')],catalog,{runner}),['清理段含没有对应执行命令的额外配置操作：“no demo pool add b”不是本设备任何配置的声明撤销命令；本设备 1 条配置由执行器自己清理，不用写清理，删掉这步']);
});
