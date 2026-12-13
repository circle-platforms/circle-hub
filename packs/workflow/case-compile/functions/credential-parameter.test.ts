import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkCommandsKnown} from './checks.ts';
import {policyOf} from './authoring-brief.ts';
import {policy,fixture,cleanup} from '../testing/authority-scope.ts';

// The product declares the parameters that hold a password or another secret (command_policy.credentials). A plan writes no value
// there: the command is not sent to a device, and the refusal names the position and the product's statement, not the value.
const SOURCE='the synthetic manual row of demo pool add: the second parameter is the passphrase of the pool';
type Catalog={policy:Record<string,unknown>};
function declared(lines:Parameters<typeof fixture>[0],parameter:number,prefix='/commands/demo/pool/add'){
 const value=fixture(lines);
 (value.input.subject.command_catalog as Catalog).policy={...policy,credentials:[{command_prefix:prefix,parameter,source:SOURCE}]};
 return value.input;
}
const PLAN=['demo pool add one 10',cleanup('no demo pool add one')];

test('a command written with a parameter the product declares as a credential is refused, with the position and without the value',()=>{
 const rows=checkCommandsKnown(declared(PLAN,1));
 const refused=rows.filter(row=>row.statement.includes('口令位'));
 assert.equal(refused.length,1,JSON.stringify(rows));
 assert.equal(refused[0].verdict,'fail');
 assert.match(refused[0].statement,/口令位不写进自动化用例：\/commands\/demo\/pool\/add 的第 2 个参数是产品声明的口令位（command_policy\.credentials；依据：the synthetic manual row of demo pool add: the second parameter is the passphrase of the pool），带这个参数的命令不发到设备。/);
 assert.doesNotMatch(refused[0].statement,/one 10/,'the value written is not repeated');
});

test('the same plan passes where the declaration names a parameter the command is not written with, another command, or nothing',()=>{
 for(const input of [declared(PLAN,5),declared(PLAN,1,'/commands/demo/poolish/add'),fixture(PLAN).input]){
  const rows=checkCommandsKnown(input);
  assert.ok(rows.every(row=>row.verdict==='pass'),JSON.stringify(rows));
 }
});

test('the writer\'s brief reads the declaration',()=>{
 assert.deepEqual(policyOf({...policy,credentials:[{command_prefix:'/commands/demo/pool/add',parameter:1,source:SOURCE}]})!.credentials,[{command_prefix:'/commands/demo/pool/add',parameter:1,source:SOURCE}]);
 assert.equal(policyOf(policy)!.credentials,undefined);
});
