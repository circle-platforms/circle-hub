import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCommandsKnown,checkContractShape} from './checks.ts';
import {selectCommandCatalog} from './subject.ts';
import {inverseLine,inverseLines,readCommandPolicy} from './generated/skills/command-tools/command-check/command-policy.ts';
import {ROOT,policy,fixture,cleanup} from '../testing/authority-scope.ts';
import {caseGroup} from '../testing/frozen-run.ts';
import {runtimeDigest} from './runtime-contract.ts';
import {editSubjectDoc} from './test-support.ts';

const withoutInverse=(lines:Parameters<typeof fixture>[0])=>{
 const value=fixture(lines);const catalog=value.input.subject.command_catalog as {entries:Array<{words:string[]}>};
 catalog.entries=catalog.entries.filter(entry=>entry.words[0]!=='no');return value;
};

// Such a command was refused whatever the plan had, with the advice to report the gap: the way the manual sets up a secure host could not be written at all.
test('a command whose undo the locked tree lacks is refused until the plan gives one of its own, which is taken for the plan\'s and not for the product\'s',()=>{
 const line='demo pool add one 10',undo='demo poolish add one 1',given=(...lines:Parameters<typeof fixture>[0])=>editSubjectDoc(withoutInverse(lines).input,'contract',doc=>{doc.effects.effect_0.command_scope.push('/commands/demo/poolish');doc.contract_sha256=runtimeDigest(doc);});
 const rows=checkCommandsKnown(given(line)),row=rows.find(value=>value.statement.includes('/commands/no/demo/pool/add 不在锁定命令树里。')&&value.statement.includes('所以撤销命令要由自动化用例给出'));
 assert.ok(row,JSON.stringify(rows));assert.equal(row.verdict,'fail','the plan can mend it');
 const taken=given(line,cleanup(undo));
 assert.ok(checkCommandsKnown(taken).every(value=>value.verdict==='pass'),JSON.stringify(checkCommandsKnown(taken)));
 const [shape]=checkContractShape(taken);
 assert.deepEqual((shape!.data as {undos_of_plan?:unknown}).undos_of_plan,[{pointer:'/steps/0/args/0',object:'widget-seat',line,undo,undo_pointer:'/steps/1/args/0'}]);
 assert.ok(shape!.statement.includes(`；产品没有给出 1 条配置命令的撤销命令，用的是自动化用例自己给出的，程序没有检查它是否真的撤销了这条配置：widget-seat 的“${line}”用“${undo}”`),shape!.statement);
 // Where the product gives the undo, that one is asked for as before, and nothing of the kind is said.
 const [known]=checkContractShape(fixture([line,cleanup('no demo pool add one')]).input);
 assert.equal((known!.data as {undos_of_plan?:unknown}).undos_of_plan,undefined);assert.doesNotMatch(known!.statement,/产品没有给出/);
 for(const lines of [[line,cleanup(undo)],[line]] as const)assert.ok(checkCommandsKnown(editSubjectDoc(fixture([...lines]).input,'contract',doc=>{doc.effects.effect_0.command_scope.push('/commands/demo/poolish');doc.contract_sha256=runtimeDigest(doc);})).some(value=>value.statement.includes('缺同设备、逆序的清理操作 /commands/no/demo/pool/add')));
});

test('a cleanup left out of a plan is still the plan\'s to write when the tree has the inverse',()=>{
 const rows=checkCommandsKnown(fixture(['demo pool add one 10']).input);
 assert.ok(rows.some(value=>value.verdict==='fail'&&value.statement.includes('缺同设备、逆序的清理操作')),JSON.stringify(rows));
 assert.ok(!rows.some(value=>value.statement.includes('不在锁定命令树里')),JSON.stringify(rows));
});

test('the declared inverse is accepted as before',()=>{
 const rows=checkCommandsKnown(fixture(['demo pool add one 10',cleanup('no demo pool add one')]).input);
 assert.ok(rows.every(value=>value.verdict==='pass'),JSON.stringify(rows));
});

test('the rule\'s line is the most specific rule\'s words and the rest of the command as written',()=>{
 const rules=readCommandPolicy({schema:'command-policy@1',read_only:['/commands/show'],inverse_rules:[{source_prefix:'/commands',inverse_prefix:'/commands/no'},{source_prefix:'/commands/demo/sync/to',inverse_prefix:'/commands/demo/sync/undo/peer',leading_parameters:1}]})!;
 assert.equal(inverseLine(rules,'demo sync to all'),'demo sync undo peer all');
 assert.equal(inverseLine(rules,'demo pool add "one two" 10'),'no demo pool add "one two" 10');
 assert.equal(inverseLine(rules,'"demo" sync to all'),'no "demo" sync to all');
 assert.equal(inverseLine(rules,'demo "unbalanced'),null);
});

test('the selection reads each rule line with the plan, and as many of them as fit its limit',()=>{
 const rules=readCommandPolicy(policy)!;
 assert.deepEqual(inverseLines(rules,['demo pool add one 10']),['no demo pool add one 10']);
 assert.deepEqual(inverseLines(rules,['demo pool add one 10','no demo pool add one 10']),[],'a line the plan already sends is not read twice');
 assert.deepEqual(inverseLines(null,['demo pool add one 10']),[]);
 const many=Array.from({length:70},(_,index)=>`demo pool add n${index} ${index}`);
 assert.equal(inverseLines(rules,many).length,128-70);
 assert.equal(inverseLines(rules,many.slice(0,64)).length,64);
});

test('the catalog selection adds the rule lines to what the plan and the author send, and reads no more',()=>{
 const value=fixture(['demo pool add one 10']),cg=caseGroup({contract:value.contract});
 const raw={context:{root:ROOT,command_policy:policy,groups:[cg.group]},objects:cg.objects,item:{id:'case-1',group:'frozen',fields:{steps:[{text:'demo pool add omitted 20'}]}},slots:{plan:value.data}};
 const selected=selectCommandCatalog(raw) as {lines:string[]};
 assert.deepEqual([...selected.lines].sort(),['demo pool add omitted 20','demo pool add one 10','no demo pool add omitted 20','no demo pool add one 10'].sort());
});
